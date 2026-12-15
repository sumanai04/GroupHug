import { haversineKm } from './geo';
import type { LatLng, Venue, VenueCategory, VenueFilter } from './types';

const PHOTON = 'https://photon.komoot.io';
const MAX_VENUES = 24;

const VENUE_RADII_KM: Record<VenueFilter, number[]> = {
  all: [1.2, 3, 6],
  cafe: [1.5, 4, 8],
  restaurant: [1.5, 4, 8],
  fast_food: [1.5, 4, 8],
  park: [1.5, 4, 8],
  mall: [3, 8, 15, 25],
};

const VENUE_INCLUDE: Record<VenueFilter, string> = {
  all: [
    'osm.amenity.cafe',
    'osm.amenity.restaurant',
    'osm.amenity.fast_food',
    'osm.shop.mall',
    'osm.leisure.park',
  ].join(','),
  cafe: 'osm.amenity.cafe',
  restaurant: 'osm.amenity.restaurant',
  fast_food: 'osm.amenity.fast_food',
  mall: 'osm.shop.mall',
  park: 'osm.leisure.park',
};

const venueCache = new Map<
  string,
  { at: number; venues: Venue[]; radiusKm: number }
>();
const VENUE_CACHE_TTL_MS = 5 * 60 * 1000;

export type PlaceResult = {
  id: string;
  name: string;
  label: string;
  lat: number;
  lng: number;
};

type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: Record<string, unknown>;
};

type PhotonResponse = { features?: PhotonFeature[] };

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

function featureName(p: Record<string, unknown>): string {
  return str(p.name) || [str(p.street), str(p.housenumber)].filter(Boolean).join(' ');
}

function featureLabel(p: Record<string, unknown>, name: string): string {
  const parts = [
    [str(p.street), str(p.housenumber)].filter(Boolean).join(' '),
    str(p.district),
    str(p.city),
    str(p.state),
    str(p.country),
  ].filter(Boolean);
  const unique = parts.filter((part, i) => part !== name && parts.indexOf(part) === i);
  return unique.join(', ');
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Photon request failed (${res.status})`);
  return (await res.json()) as T;
}

/** Address / place search (autocomplete) via Photon. Keyless. */
export async function searchPlaces(
  query: string,
  bias: LatLng | null,
  signal?: AbortSignal,
): Promise<PlaceResult[]> {
  const params = new URLSearchParams({ q: query, limit: '7' });
  if (bias) {
    params.set('lat', bias.lat.toFixed(4));
    params.set('lon', bias.lng.toFixed(4));
    params.set('zoom', '11');
    params.set('location_bias_scale', '0.6');
  }
  const data = await getJson<PhotonResponse>(`${PHOTON}/api/?${params}`, signal);
  return (data.features ?? [])
    .map((f, i) => {
      const p = f.properties ?? {};
      const coords = f.geometry?.coordinates;
      if (!coords) return null;
      const name = featureName(p) || 'Unnamed place';
      const label = featureLabel(p, name);
      const osmType = str(p.osm_type).toLowerCase();
      const osmId = p.osm_id;
      return {
        id: osmType && osmId ? `${osmType}${osmId}` : `place-${coords[1]}-${coords[0]}-${i}`,
        name,
        label,
        lat: coords[1],
        lng: coords[0],
      } satisfies PlaceResult;
    })
    .filter((x): x is PlaceResult => x !== null);
}

/** Short human label for a dropped pin (reverse geocode). Fails soft to "Pinned location". */
export async function reverseName(lat: number, lng: number, signal?: AbortSignal): Promise<string> {
  try {
    const data = await getJson<PhotonResponse>(
      `${PHOTON}/reverse?lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}&limit=1`,
      signal,
    );
    const p = data.features?.[0]?.properties;
    if (!p) return 'Pinned location';
    const name = featureName(p);
    const locality = str(p.district) || str(p.city) || str(p.state);
    if (name && locality && name !== locality) return `${name}, ${locality}`;
    return name || locality || str(p.country) || 'Pinned location';
  } catch {
    return 'Pinned location';
  }
}

function categoryOf(p: Record<string, unknown>): VenueCategory | null {
  const key = str(p.osm_key);
  const value = str(p.osm_value);
  if (key === 'amenity' && value === 'cafe') return 'cafe';
  if (key === 'amenity' && value === 'restaurant') return 'restaurant';
  if (key === 'amenity' && value === 'fast_food') return 'fast_food';
  if (key === 'shop' && value === 'mall') return 'mall';
  if (key === 'leisure' && value === 'park') return 'park';
  return null;
}

export const CATEGORY_LABEL: Record<VenueCategory, string> = {
  cafe: 'Cafe',
  restaurant: 'Restaurant',
  fast_food: 'Fast food',
  mall: 'Mall',
  park: 'Park',
};

const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Find real venues around a point by snapping the abstract center to nearby OSM places.
 * Uses Photon reverse search with category filters (keyless). Expands radius if sparse
 * (malls get a wider search). Results are sorted by distance from the center and cached.
 */
export async function fetchVenuesNear(
  center: LatLng,
  filter: VenueFilter = 'all',
  signal?: AbortSignal,
): Promise<{ venues: Venue[]; radiusKm: number }> {
  const cacheKey = `${center.lat.toFixed(4)},${center.lng.toFixed(4)},${filter}`;
  const cached = venueCache.get(cacheKey);
  if (cached && Date.now() - cached.at < VENUE_CACHE_TTL_MS) {
    return { venues: cached.venues, radiusKm: cached.radiusKm };
  }

  const radii = VENUE_RADII_KM[filter];
  for (let i = 0; i < radii.length; i++) {
    const radiusKm = radii[i];
    const params = new URLSearchParams({
      lat: center.lat.toFixed(6),
      lon: center.lng.toFixed(6),
      radius: String(radiusKm),
      limit: '50',
      include: VENUE_INCLUDE[filter],
    });
    const data = await getJson<PhotonResponse>(`${PHOTON}/reverse?${params}`, signal);

    const raw = (data.features ?? [])
      .map((f) => {
        const p = f.properties ?? {};
        const coords = f.geometry?.coordinates;
        if (!coords) return null;
        const name = str(p.name);
        const category = categoryOf(p);
        if (!name || !category) return null;
        const lat = coords[1];
        const lng = coords[0];
        const distanceKm = haversineKm(center, { lat, lng });
        if (distanceKm > radiusKm * 1.05) return null;
        const osmType = str(p.osm_type).toLowerCase();
        const osmId = p.osm_id;
        const id = osmType && osmId ? `osm-${osmType}-${osmId}` : `v-${lat.toFixed(5)}-${lng.toFixed(5)}`;
        return { id, name, category, lat, lng, distanceKm } satisfies Venue;
      })
      .filter((v): v is Venue => v !== null)
      .sort((a, b) => a.distanceKm - b.distanceKm);

    const deduped: Venue[] = [];
    const seenKeys = new Set<string>();
    for (const v of raw) {
      const n = normName(v.name);
      const duplicate = deduped.some((d) => {
        const dn = normName(d.name);
        if (dn === n) return true;
        const close = haversineKm(v, d) < 0.12;
        return close && (dn.includes(n) || n.includes(dn));
      });
      if (duplicate) continue;
      const idKey = v.id;
      if (seenKeys.has(idKey)) continue;
      seenKeys.add(idKey);
      deduped.push(v);
      if (deduped.length >= MAX_VENUES) break;
    }

    if (deduped.length >= 5 || i === radii.length - 1) {
      const result = { venues: deduped, radiusKm };
      venueCache.set(cacheKey, { at: Date.now(), ...result });
      return result;
    }
  }
  return { venues: [], radiusKm: radii[radii.length - 1] };
}
