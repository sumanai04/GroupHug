'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { unprojectKm } from '@/lib/geo';
import type { Friend, LatLng, ScoredVenue } from '@/lib/types';

const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';

type Props = {
  friends: Friend[];
  center: LatLng | null;
  venueScores: ScoredVenue[];
  selectedVenueId: string | null;
  onSelectVenue: (id: string) => void;
  pickMode: boolean;
  onMapPick: (pos: LatLng) => void;
  radiusKm: number | null;
  focusTarget: { lat: number; lng: number; nonce: number } | null;
};

type FeatureCollection = {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    properties: Record<string, never>;
    geometry: { type: 'Polygon'; coordinates: Array<Array<[number, number]>> };
  }>;
};

const EMPTY_FC: FeatureCollection = { type: 'FeatureCollection', features: [] };

function circleFeature(center: LatLng, radiusKm: number): FeatureCollection {
  const coords: Array<[number, number]> = [];
  const segments = 64;
  for (let i = 0; i <= segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    const p = unprojectKm(
      { x: Math.cos(angle) * radiusKm, y: Math.sin(angle) * radiusKm },
      center,
    );
    coords.push([p.lng, p.lat]);
  }
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates: [coords] },
      },
    ],
  };
}

export default function MapView({
  friends,
  center,
  venueScores,
  selectedVenueId,
  onSelectVenue,
  pickMode,
  onMapPick,
  radiusKm,
  focusTarget,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);

  const callbacksRef = useRef({ onSelectVenue, onMapPick });
  callbacksRef.current = { onSelectVenue, onMapPick };
  const pickRef = useRef(pickMode);
  pickRef.current = pickMode;

  const friendMarkersRef = useRef<maplibregl.Marker[]>([]);
  const venueMarkersRef = useRef<maplibregl.Marker[]>([]);
  const centerMarkerRef = useRef<maplibregl.Marker | null>(null);

  // Init map once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const map = new maplibregl.Map({
      container,
      style: STYLE_URL,
      center: [106.82, -6.24],
      zoom: 9,
      attributionControl: false,
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    mapRef.current = map;

    let cancelled = false;
    map.on('load', () => {
      if (cancelled) return;
      map.addSource('gh-radius', { type: 'geojson', data: EMPTY_FC as never });
      map.addLayer({
        id: 'gh-radius-fill',
        type: 'fill',
        source: 'gh-radius',
        paint: { 'fill-color': '#c8441f', 'fill-opacity': 0.05 },
      });
      map.addLayer({
        id: 'gh-radius-line',
        type: 'line',
        source: 'gh-radius',
        paint: {
          'line-color': '#c8441f',
          'line-opacity': 0.8,
          'line-width': 1.5,
          'line-dasharray': [2, 2],
        },
      });
      setReady(true);
    });

    map.on('click', (e) => {
      if (pickRef.current) {
        callbacksRef.current.onMapPick({ lat: e.lngLat.lat, lng: e.lngLat.lng });
      }
    });

    const ro = new ResizeObserver(() => map.resize());
    ro.observe(container);

    return () => {
      cancelled = true;
      ro.disconnect();
      friendMarkersRef.current.forEach((m) => m.remove());
      venueMarkersRef.current.forEach((m) => m.remove());
      centerMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, []);

  // Cursor in pick mode.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.getCanvas().style.cursor = pickMode ? 'crosshair' : '';
  }, [pickMode, ready]);

  const friendsKey = useMemo(
    () => friends.map((f) => `${f.id}:${f.lat.toFixed(5)},${f.lng.toFixed(5)}`).join('|'),
    [friends],
  );

  // Fit view when friends or center change.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const pts: LatLng[] = [...friends, ...(center ? [center] : [])];
    if (pts.length === 0) return;
    if (pts.length === 1) {
      map.easeTo({ center: [pts[0].lng, pts[0].lat], zoom: 12, duration: 500 });
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const p of pts) bounds.extend([p.lng, p.lat]);
    map.fitBounds(bounds, { padding: 72, maxZoom: 13, duration: 650 });
    // friendsKey stands in for friends identity; center is memoized upstream.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [friendsKey, center, ready]);

  // Friend markers.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    friendMarkersRef.current.forEach((m) => m.remove());
    friendMarkersRef.current = friends.map((f, i) => {
      const el = document.createElement('div');
      el.className = 'gh-marker gh-friend-marker';
      el.textContent = String(i + 1);
      el.title = `${f.name}${f.label ? ` — ${f.label}` : ''}`;
      return new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([f.lng, f.lat])
        .addTo(map);
    });
    return () => {
      friendMarkersRef.current.forEach((m) => m.remove());
      friendMarkersRef.current = [];
    };
  }, [friends, ready]);

  // Community venue markers (top 5).
  const topVenues = useMemo(() => venueScores.slice(0, 5), [venueScores]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    venueMarkersRef.current.forEach((m) => m.remove());
    venueMarkersRef.current = topVenues.map((s, i) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `gh-marker gh-venue-marker${
        s.venue.id === selectedVenueId ? ' is-selected' : ''
      }`;
      el.textContent = String(i + 1);
      el.title = `${s.venue.name} — worst trip ${s.max} min`;
      el.setAttribute('aria-label', `Select ${s.venue.name}`);
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        callbacksRef.current.onSelectVenue(s.venue.id);
      });
      return new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([s.venue.lng, s.venue.lat])
        .addTo(map);
    });

    // Venue pins cluster tightly around the center at regional zoom — show them once zoomed in.
    const updateVisibility = () => {
      const show = map.getZoom() >= 12;
      venueMarkersRef.current.forEach((m) => {
        m.getElement().style.display = show ? '' : 'none';
      });
    };
    updateVisibility();
    map.on('zoom', updateVisibility);

    return () => {
      map.off('zoom', updateVisibility);
      venueMarkersRef.current.forEach((m) => m.remove());
      venueMarkersRef.current = [];
    };
  }, [topVenues, selectedVenueId, ready]);

  // Fly to the venue when the user picks it from the list.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !focusTarget) return;
    map.flyTo({
      center: [focusTarget.lng, focusTarget.lat],
      zoom: Math.max(map.getZoom(), 14.5),
      duration: 700,
    });
  }, [focusTarget, ready]);

  // Center crosshair marker.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    centerMarkerRef.current?.remove();
    centerMarkerRef.current = null;
    if (!center) return;
    const el = document.createElement('div');
    el.className = 'gh-marker gh-center-marker';
    el.title = 'Fair center — snapped to nearby venues';
    centerMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'center' })
      .setLngLat([center.lng, center.lat])
      .addTo(map);
    return () => {
      centerMarkerRef.current?.remove();
      centerMarkerRef.current = null;
    };
  }, [center, ready]);

  // Radius ring around the center.
  const centerKey = center ? `${center.lat.toFixed(5)},${center.lng.toFixed(5)}` : '';

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const src = map.getSource('gh-radius') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    src.setData((center && radiusKm ? circleFeature(center, radiusKm) : EMPTY_FC) as never);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerKey, radiusKm, ready]);

  return <div ref={containerRef} className="h-full w-full" />;
}
