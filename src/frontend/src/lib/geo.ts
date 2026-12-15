import type { LatLng } from './types';

const EARTH_KM = 6371.0088;
const KM_PER_DEG_LAT = 110.574;
const KM_PER_DEG_LNG_EQ = 111.32;

const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

/** Great-circle distance in kilometres. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Spherical centroid: average of 3D unit vectors (safe near poles / antimeridian). */
export function centroid(points: LatLng[]): LatLng {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const p of points) {
    const lat = toRad(p.lat);
    const lng = toRad(p.lng);
    x += Math.cos(lat) * Math.cos(lng);
    y += Math.cos(lat) * Math.sin(lng);
    z += Math.sin(lat);
  }
  const n = points.length || 1;
  x /= n;
  y /= n;
  z /= n;
  return {
    lat: toDeg(Math.atan2(z, Math.hypot(x, y))),
    lng: toDeg(Math.atan2(y, x)),
  };
}

export type XY = { x: number; y: number };

/** Local equirectangular projection to km relative to `origin`. Good for city/region scale. */
export function projectKm(p: LatLng, origin: LatLng): XY {
  const kmPerLng = KM_PER_DEG_LNG_EQ * Math.cos(toRad(origin.lat));
  return {
    x: (p.lng - origin.lng) * kmPerLng,
    y: (p.lat - origin.lat) * KM_PER_DEG_LAT,
  };
}

export function unprojectKm(p: XY, origin: LatLng): LatLng {
  const kmPerLng = KM_PER_DEG_LNG_EQ * Math.cos(toRad(origin.lat));
  return {
    lat: origin.lat + p.y / KM_PER_DEG_LAT,
    lng: origin.lng + p.x / kmPerLng,
  };
}

/** Midpoint on the local plane (fine for meetup-scale distances). */
export function midpoint(a: LatLng, b: LatLng): LatLng {
  const origin = centroid([a, b]);
  const pa = projectKm(a, origin);
  const pb = projectKm(b, origin);
  return unprojectKm({ x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 }, origin);
}
