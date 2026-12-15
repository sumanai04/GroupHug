'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { computeCenter } from '@/lib/center';
import { MODES, MODE_ORDER, estimateMinutes } from '@/lib/estimate';
import {
  CATEGORY_LABEL,
  fetchVenuesNear,
  reverseName,
  searchPlaces,
  type PlaceResult,
} from '@/lib/photon';
import { runPool, planSummary, planTransit, transitCacheKey } from '@/lib/transitous';
import { scoreVenues } from '@/lib/scoring';
import type {
  Friend,
  LatLng,
  Objective,
  ScoredVenue,
  TransitPlan,
  TravelMode,
  Venue,
  VenueFilter,
  VenueOrder,
} from '@/lib/types';

const MapView = dynamic(() => import('@/components/MapView'), {
  ssr: false,
  loading: () => (
    <div className="grid h-full w-full place-items-center bg-paper-2 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
      Loading map…
    </div>
  ),
});

const DEMO_FRIENDS: Friend[] = [
  { id: 'demo-andi', name: 'Andi', label: 'Bekasi', lat: -6.2359, lng: 106.9993 },
  { id: 'demo-sari', name: 'Sari', label: 'Depok', lat: -6.4049, lng: 106.8171 },
  { id: 'demo-budi', name: 'Budi', label: 'Tangerang', lat: -6.1751, lng: 106.6307 },
  {
    id: 'demo-citra',
    name: 'Citra',
    label: 'Kebayoran Baru, Jakarta Selatan',
    lat: -6.244,
    lng: 106.799,
  },
  {
    id: 'demo-dimas',
    name: 'Dimas',
    label: 'Rawamangun, Jakarta Timur',
    lat: -6.196,
    lng: 106.886,
  },
];

const DEFAULT_BIAS: LatLng = { lat: -6.2, lng: 106.82 };
const TRANSIT_CONCURRENCY = 5;

const VENUE_FILTERS: Array<{ value: VenueFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'cafe', label: 'Cafe' },
  { value: 'restaurant', label: 'Restaurant' },
  { value: 'fast_food', label: 'Fast food' },
  { value: 'mall', label: 'Mall' },
  { value: 'park', label: 'Park' },
];

const FILTER_NOUN: Record<VenueFilter, string> = {
  all: 'spots',
  cafe: 'cafes',
  restaurant: 'restaurants',
  fast_food: 'fast food',
  mall: 'malls',
  park: 'parks',
};

function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `f-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

function localInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

function nextSaturdayAt10(): Date {
  const d = new Date();
  const day = d.getDay();
  let delta = (6 - day + 7) % 7;
  if (delta === 0 && d.getHours() >= 10) delta = 7;
  d.setDate(d.getDate() + delta);
  d.setHours(10, 0, 0, 0);
  return d;
}

export default function HomePage() {
  const [friends, setFriends] = useState<Friend[]>(DEMO_FRIENDS);
  const [mode, setMode] = useState<TravelMode>('transit');
  const [objective, setObjective] = useState<Objective>('minimax');
  const [meetupTime, setMeetupTime] = useState('');
  const [pickMode, setPickMode] = useState(false);

  // Friends search / add controls
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PlaceResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [geoBusy, setGeoBusy] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const nameCounterRef = useRef(DEMO_FRIENDS.length);

  // Venues around center
  const [venues, setVenues] = useState<Venue[]>([]);
  const [radiusKm, setRadiusKm] = useState<number | null>(null);
  const [venuesLoading, setVenuesLoading] = useState(false);
  const [venuesError, setVenuesError] = useState<string | null>(null);
  const [venueFilter, setVenueFilter] = useState<VenueFilter>('all');
  const [venueOrder, setVenueOrder] = useState<VenueOrder>('fair');

  // Transit results
  const [transitResults, setTransitResults] = useState<Record<string, TransitPlan | null>>({});
  const transitResultsRef = useRef<Record<string, TransitPlan | null>>({});
  transitResultsRef.current = transitResults;
  const inFlightRef = useRef<Set<string>>(new Set());
  const transitRunRef = useRef(0);
  const [transitProgress, setTransitProgress] = useState<{ done: number; total: number } | null>(
    null,
  );

  // Selection (null = follow the top-ranked spot as schedules arrive)
  const [pickedVenueId, setPickedVenueId] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ lat: number; lng: number; nonce: number } | null>(
    null,
  );

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Default meetup time on the client only (avoids SSR hydration mismatch).
  useEffect(() => {
    setMeetupTime(localInputValue(nextSaturdayAt10()));
  }, []);

  const meetupIso = useMemo(() => {
    const d = new Date(meetupTime || localInputValue(nextSaturdayAt10()));
    return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
  }, [meetupTime]);

  const center = useMemo(
    () => computeCenter(friends, objective),
    [friends, objective],
  );
  const centerRef = useRef<LatLng | null>(center);
  centerRef.current = center;
  const centerKey = center ? `${center.lat.toFixed(4)},${center.lng.toFixed(4)}` : '';

  // Fetch venues whenever the center, friend count or place filter changes.
  useEffect(() => {
    if (!centerKey || friends.length === 0) {
      setVenues([]);
      setRadiusKm(null);
      setVenuesError(null);
      setVenuesLoading(false);
      return;
    }
    const ctrl = new AbortController();
    let active = true;
    setVenuesLoading(true);
    setVenuesError(null);
    setVenues([]);
    setRadiusKm(null);
    const timer = setTimeout(async () => {
      try {
        const c = centerRef.current;
        if (!c) return;
        const res = await fetchVenuesNear(c, venueFilter, ctrl.signal);
        if (!active) return;
        setVenues(res.venues);
        setRadiusKm(res.radiusKm);
      } catch (err) {
        if (!active || (err as Error).name === 'AbortError') return;
        setVenuesError('Could not load nearby places. Check your connection and try again.');
        setVenues([]);
        setRadiusKm(null);
      } finally {
        if (active) setVenuesLoading(false);
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [centerKey, friends.length, venueFilter]);

  // Places autocomplete.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearchLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setSearchLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await searchPlaces(q, centerRef.current ?? DEFAULT_BIAS, ctrl.signal);
        if (!ctrl.signal.aborted) setSearchResults(res);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') setSearchResults([]);
      } finally {
        if (!ctrl.signal.aborted) setSearchLoading(false);
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query]);

  const transitLookup = useCallback(
    (key: string) => transitResults[key] ?? null,
    [transitResults],
  );

  const scoredVenues = useMemo(
    () =>
      scoreVenues(
        venues,
        friends,
        mode,
        objective,
        meetupIso,
        mode === 'transit' ? transitLookup : undefined,
      ),
    [venues, friends, mode, objective, meetupIso, transitLookup],
  );

  const orderedVenues = useMemo(() => {
    if (venueOrder === 'nearest') {
      return [...scoredVenues].sort((a, b) => a.venue.distanceKm - b.venue.distanceKm);
    }
    return scoredVenues;
  }, [scoredVenues, venueOrder]);

  const displayVenues = useMemo(() => orderedVenues.slice(0, 5), [orderedVenues]);

  // A spot the user picked stays selected; otherwise follow the ranking as schedules arrive.
  const selectedVenueId =
    pickedVenueId && displayVenues.some((s) => s.venue.id === pickedVenueId)
      ? pickedVenueId
      : (displayVenues[0]?.venue.id ?? null);

  const selectedScore: ScoredVenue | null =
    displayVenues.find((s) => s.venue.id === selectedVenueId) ?? displayVenues[0] ?? null;

  const hasEstimates =
    selectedScore?.times.some((t) => t.source === 'estimate') ?? false;

  // Real transit schedules for the selected spot only (commuter mode, lazy + cached).
  useEffect(() => {
    if (mode !== 'transit' || friends.length === 0 || !selectedVenueId) {
      setTransitProgress(null);
      return;
    }
    const target = venues.find((v) => v.id === selectedVenueId);
    if (!target) {
      setTransitProgress(null);
      return;
    }
    const missing: Array<{ key: string; from: LatLng; to: LatLng }> = [];
    for (const f of friends) {
      const from: LatLng = { lat: f.lat, lng: f.lng };
      const to: LatLng = { lat: target.lat, lng: target.lng };
      const key = transitCacheKey(from, to, meetupIso);
      if (key in transitResultsRef.current || inFlightRef.current.has(key)) continue;
      missing.push({ key, from, to });
    }
    if (missing.length === 0) {
      setTransitProgress(null);
      return;
    }

    const runId = ++transitRunRef.current;
    const ctrl = new AbortController();
    const inFlight = inFlightRef.current;
    const keys = missing.map((m) => m.key);
    keys.forEach((k) => inFlight.add(k));
    let done = 0;
    setTransitProgress({ done: 0, total: missing.length });

    const tasks = missing.map((m) => async () => {
      let plan: TransitPlan | null = null;
      let aborted = false;
      try {
        plan = await planTransit(m.from, m.to, meetupIso, ctrl.signal);
      } catch (err) {
        if ((err as Error).name === 'AbortError') aborted = true;
        plan = null;
      } finally {
        inFlight.delete(m.key);
      }
      if (aborted || ctrl.signal.aborted || !mountedRef.current) return;
      setTransitResults((prev) => {
        const next = { ...prev, [m.key]: plan };
        transitResultsRef.current = next;
        return next;
      });
      done += 1;
      if (transitRunRef.current === runId) {
        setTransitProgress({ done, total: missing.length });
      }
    });

    runPool(tasks, TRANSIT_CONCURRENCY, ctrl.signal)
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') console.warn('Transit pool error', err);
      })
      .finally(() => {
        if (mountedRef.current && transitRunRef.current === runId) {
          setTransitProgress(null);
        }
      });

    return () => {
      ctrl.abort();
      keys.forEach((k) => inFlight.delete(k));
    };
  }, [mode, meetupIso, selectedVenueId, venues, friends]);

  const outlierNote = useMemo(() => {
    if (!selectedScore || friends.length < 3) return null;
    const { max, avg, times } = selectedScore;
    if (max >= 25 && max > avg * 1.8) {
      const worst = [...times].sort((a, b) => b.minutes - a.minutes)[0];
      const f = friends.find((fr) => fr.id === worst?.friendId);
      return `${f?.name ?? 'One friend'} is much farther out (${max}′ worst trip vs ${Math.round(
        avg,
      )}′ average). Consider whether they should be in the group.`;
    }
    return null;
  }, [selectedScore, friends]);

  const addFriendAt = useCallback(
    (pos: LatLng, initialLabel: string, nameOverride?: string) => {
      const id = uid();
      const name = nameOverride ?? `Friend ${++nameCounterRef.current}`;
      setFriends((prev) => [
        ...prev,
        { id, name, lat: pos.lat, lng: pos.lng, label: initialLabel },
      ]);
      reverseName(pos.lat, pos.lng).then((label) => {
        if (!mountedRef.current) return;
        setFriends((prev) => prev.map((f) => (f.id === id ? { ...f, label } : f)));
      });
      return id;
    },
    [],
  );

  const handleMapPick = useCallback(
    (pos: LatLng) => {
      addFriendAt(pos, 'Pinned location');
      setPickMode(false);
    },
    [addFriendAt],
  );

  const handleAddPlace = (place: PlaceResult) => {
    addFriendAt({ lat: place.lat, lng: place.lng }, place.label || place.name);
    setQuery('');
    setSearchResults([]);
    setPickMode(false);
  };

  const handleRemove = (id: string) => {
    setFriends((prev) => prev.filter((f) => f.id !== id));
  };

  const handleResetDemo = () => {
    setFriends(DEMO_FRIENDS.map((f) => ({ ...f })));
    setPickedVenueId(null);
  };

  const handleFilterChange = (next: VenueFilter) => {
    setVenueFilter(next);
    // Picking a specific place type defaults to "nearest to the center".
    setVenueOrder(next === 'all' ? 'fair' : 'nearest');
    setPickedVenueId(null);
  };

  const handleOrderChange = (next: VenueOrder) => {
    setVenueOrder(next);
    setPickedVenueId(null);
  };

  const handleMyLocation = () => {
    if (!navigator.geolocation) {
      setGeoError('Geolocation is not available in this browser.');
      return;
    }
    setGeoBusy(true);
    setGeoError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeoBusy(false);
        addFriendAt({ lat: pos.coords.latitude, lng: pos.coords.longitude }, 'My location');
      },
      (err) => {
        setGeoBusy(false);
        setGeoError(
          err.code === err.PERMISSION_DENIED
            ? 'Location permission was denied — drop a pin instead.'
            : 'Could not get your location — drop a pin instead.',
        );
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  };

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <header className="border-b border-line bg-paper">
        <div className="flex h-14 items-center justify-between gap-4 px-4 sm:px-5">
          <div className="flex items-center gap-2.5">
            <Logo />
            <h1 className="text-[19px] font-semibold leading-none tracking-tight">GroupHug</h1>
          </div>
          <div className="hidden items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-muted sm:flex">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-accent" />
            Meet in the middle · local prototype
          </div>
        </div>
      </header>

      <div className="grid flex-1 lg:grid-cols-[420px_minmax(0,1fr)]">
        <aside className="order-2 border-t border-line bg-paper lg:order-1 lg:h-[calc(100vh-56px)] lg:overflow-y-auto lg:border-r lg:border-t-0">
          {/* 01 — Friends */}
          <section className="border-b border-line px-5 py-5">
            <SectionHead
              index="01"
              title="Friends"
              right={
                <div className="flex items-center gap-3 font-mono text-[10px] uppercase tracking-[0.1em] text-muted">
                  <button
                    type="button"
                    onClick={handleResetDemo}
                    className="underline-offset-2 hover:text-ink hover:underline"
                  >
                    Demo
                  </button>
                  <button
                    type="button"
                    onClick={() => setFriends([])}
                    className="underline-offset-2 hover:text-ink hover:underline"
                  >
                    Clear
                  </button>
                </div>
              }
            />

            {friends.length === 0 ? (
              <div className="mt-3 border border-dashed border-line px-4 py-5 text-sm text-muted">
                No friends yet. Search an area, pick on the map, or{' '}
                <button
                  type="button"
                  onClick={handleResetDemo}
                  className="text-ink underline underline-offset-2"
                >
                  load the demo group
                </button>
                .
              </div>
            ) : (
              <ul className="mt-3">
                {friends.map((f, i) => (
                  <li
                    key={f.id}
                    className="flex items-center gap-3 border-b border-line/60 py-2 last:border-b-0"
                  >
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink font-mono text-[11px] text-paper">
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium leading-tight">{f.name}</p>
                      <p className="truncate text-[11px] leading-tight text-muted">
                        {f.label ?? 'Pinned location'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemove(f.id)}
                      aria-label={`Remove ${f.name}`}
                      className="px-1 text-lg leading-none text-muted transition-colors hover:text-accent-ink"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="relative mt-3">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search area, street, landmark…"
                aria-label="Search area or address"
                className="w-full border border-line bg-paper px-3 py-2 text-sm placeholder:text-faint focus:border-ink focus:outline-none"
              />
              {query.trim().length >= 2 && (
                <ul className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-y-auto border border-line bg-paper">
                  {searchResults.map((r) => (
                    <li key={r.id} className="border-b border-line/60 last:border-b-0">
                      <button
                        type="button"
                        onClick={() => handleAddPlace(r)}
                        className="block w-full px-3 py-2 text-left transition-colors hover:bg-paper-2"
                      >
                        <span className="block truncate text-sm leading-tight">{r.name}</span>
                        {r.label && (
                          <span className="mt-0.5 block truncate text-[11px] leading-tight text-muted">
                            {r.label}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                  {searchLoading && searchResults.length === 0 && (
                    <li className="px-3 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
                      Searching…
                    </li>
                  )}
                  {!searchLoading && searchResults.length === 0 && (
                    <li className="px-3 py-2 text-[12px] text-muted">
                      No matches — try a landmark or drop a pin.
                    </li>
                  )}
                </ul>
              )}
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setPickMode((v) => !v)}
                className={clsx(
                  'border px-3 py-1.5 text-[12px] transition-colors',
                  pickMode
                    ? 'border-ink bg-ink text-paper'
                    : 'border-line hover:border-ink',
                )}
              >
                {pickMode ? 'Click the map…' : 'Pick on map'}
              </button>
              <button
                type="button"
                onClick={handleMyLocation}
                disabled={geoBusy}
                className="border border-line px-3 py-1.5 text-[12px] transition-colors hover:border-ink disabled:cursor-wait disabled:text-muted"
              >
                {geoBusy ? 'Locating…' : 'Use my location'}
              </button>
            </div>
            {geoError && <p className="mt-2 text-[12px] text-accent-ink">{geoError}</p>}
          </section>

          {/* 02 — Plan */}
          <section className="border-b border-line px-5 py-5">
            <SectionHead index="02" title="Plan" />

            <div className="mt-3">
              <div className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                Travel mode
              </div>
              <div className="grid grid-cols-4 border border-line bg-paper-2 p-0.5">
                {MODE_ORDER.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={clsx(
                      'px-1 py-1.5 text-[12px] leading-none transition-colors',
                      mode === m ? 'bg-ink text-paper' : 'text-muted hover:text-ink',
                    )}
                  >
                    {MODES[m].label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] leading-snug text-muted">
                {mode === 'transit'
                  ? 'Spots are ranked by our own estimate. Click a spot to fetch real TransJakarta + KRL schedules (via Transitous) for it and compare.'
                  : `Own estimate: ${MODES[mode].speedKmh} km/h · ×${MODES[mode].detour} road detour · +${MODES[mode].waitMin} min.`}
              </p>
            </div>

            <div className="mt-4">
              <div className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                Fairness goal
              </div>
              <div className="grid grid-cols-2 border border-line bg-paper-2 p-0.5">
                <button
                  type="button"
                  onClick={() => setObjective('minimax')}
                  className={clsx(
                    'px-2 py-1.5 text-[12px] leading-none transition-colors',
                    objective === 'minimax' ? 'bg-ink text-paper' : 'text-muted hover:text-ink',
                  )}
                >
                  Minimax
                </button>
                <button
                  type="button"
                  onClick={() => setObjective('total')}
                  className={clsx(
                    'px-2 py-1.5 text-[12px] leading-none transition-colors',
                    objective === 'total' ? 'bg-ink text-paper' : 'text-muted hover:text-ink',
                  )}
                >
                  Least total
                </button>
              </div>
              <p className="mt-1.5 text-[11px] leading-snug text-muted">
                {objective === 'minimax'
                  ? 'Nobody travels more than X — smallest enclosing circle.'
                  : 'Lowest total travel — geometric median (Weiszfeld).'}
              </p>
            </div>

            {mode === 'transit' && (
              <div className="mt-4">
                <label
                  htmlFor="meetup-time"
                  className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.14em] text-muted"
                >
                  Meetup time
                </label>
                <input
                  id="meetup-time"
                  type="datetime-local"
                  value={meetupTime}
                  onChange={(e) => setMeetupTime(e.target.value)}
                  className="w-full border border-line bg-paper px-2.5 py-2 font-mono text-[12px] focus:border-ink focus:outline-none"
                />
              </div>
            )}
          </section>

          {/* 03 — Result */}
          <section className="border-b border-line px-5 py-5">
            <SectionHead
              index="03"
              title="Result"
              right={
                center ? (
                  <span className="font-mono text-[10px] tracking-normal text-muted">
                    {center.lat.toFixed(4)}, {center.lng.toFixed(4)}
                  </span>
                ) : null
              }
            />
            {selectedScore ? (
              <>
                <div className="mt-3 grid grid-cols-3 divide-x divide-line border border-line">
                  <Metric label="Worst trip" value={`${selectedScore.max}′`} />
                  <Metric label="Average" value={`${Math.round(selectedScore.avg)}′`} />
                  <Metric label="Spread" value={`${selectedScore.spread}′`} />
                </div>
                <p className="mt-2 text-[11px] leading-snug text-muted">
                  Selected spot:{' '}
                  <span className="text-ink">{selectedScore.venue.name}</span>.{' '}
                  {transitProgress
                    ? `Checking real schedules… ${transitProgress.done}/${transitProgress.total}`
                    : mode === 'transit'
                      ? hasEstimates
                        ? 'Some trips are estimates (pending or no schedule found).'
                        : 'Based on real Transitous schedules for the selected spot.'
                      : 'Based on our own straight-line estimator.'}
                </p>
                {outlierNote && (
                  <p className="mt-2 border-l-2 border-accent pl-2 text-[11px] leading-snug text-accent-ink">
                    {outlierNote}
                  </p>
                )}
              </>
            ) : (
              <p className="mt-3 text-sm text-muted">
                Add at least one friend to compute the fair center.
              </p>
            )}
          </section>

          {/* 04 — Meetup spots */}
          <section className="px-5 py-5">
            <SectionHead
              index="04"
              title="Meetup spots"
              right={
                <span className="font-mono text-[10px] tracking-normal text-muted">
                  {venuesLoading
                    ? 'snapping…'
                    : displayVenues.length > 0
                      ? `${displayVenues.length} ${FILTER_NOUN[venueFilter]} · ${
                          venueOrder === 'nearest' ? 'nearest' : 'fairest'
                        }`
                      : ''}
                </span>
              }
            />

            <div className="mt-3">
              <div className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                Place type
              </div>
              <div className="flex flex-wrap gap-1.5">
                {VENUE_FILTERS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    onClick={() => handleFilterChange(f.value)}
                    aria-pressed={venueFilter === f.value}
                    className={clsx(
                      'border px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.08em] transition-colors',
                      venueFilter === f.value
                        ? 'border-ink bg-ink text-paper'
                        : 'border-line text-muted hover:border-ink hover:text-ink',
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-2.5 flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                Order
              </span>
              <div className="inline-grid grid-cols-2 border border-line bg-paper-2 p-0.5">
                <button
                  type="button"
                  onClick={() => handleOrderChange('nearest')}
                  aria-pressed={venueOrder === 'nearest'}
                  className={clsx(
                    'px-2 py-1 text-[11px] leading-none transition-colors',
                    venueOrder === 'nearest' ? 'bg-ink text-paper' : 'text-muted hover:text-ink',
                  )}
                >
                  Nearest
                </button>
                <button
                  type="button"
                  onClick={() => handleOrderChange('fair')}
                  aria-pressed={venueOrder === 'fair'}
                  className={clsx(
                    'px-2 py-1 text-[11px] leading-none transition-colors',
                    venueOrder === 'fair' ? 'bg-ink text-paper' : 'text-muted hover:text-ink',
                  )}
                >
                  Fairest
                </button>
              </div>
            </div>
            <p className="mt-1.5 text-[11px] leading-snug text-muted">
              {venueOrder === 'nearest'
                ? 'Sorted by distance from the fair center.'
                : `Sorted by your fairness goal (${objective === 'minimax' ? 'worst trip' : 'total travel'}), using our estimate.`}
            </p>

            {venuesError && <p className="mt-3 text-[12px] text-accent-ink">{venuesError}</p>}

            {!venuesLoading && !venuesError && displayVenues.length === 0 && friends.length > 0 && (
              <p className="mt-3 text-[12px] leading-snug text-muted">
                {venueFilter === 'all'
                  ? 'No spots found near this center. Try moving a friend or changing the fairness goal.'
                  : `No ${FILTER_NOUN[venueFilter]} found near this center${radiusKm ? ` (searched up to ${radiusKm} km)` : ''}. Try another place type, moving a friend, or switching the fairness goal.`}
              </p>
            )}

            {venuesLoading && displayVenues.length === 0 && (
              <p className="mt-3 text-[12px] text-muted">
                Snapping the center to real places nearby…
              </p>
            )}

            <ol className="mt-3 space-y-2">
              {displayVenues.map((s, i) => {
                const selected = s.venue.id === selectedVenueId;
                return (
                  <li
                    key={s.venue.id}
                    className={clsx(
                      'border bg-paper transition-colors',
                      selected ? 'border-ink' : 'border-line hover:border-ink/40',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setPickedVenueId(s.venue.id);
                        setFocusTarget({ lat: s.venue.lat, lng: s.venue.lng, nonce: Date.now() });
                      }}
                      aria-expanded={selected}
                      className="flex w-full items-start gap-3 px-3 py-2.5 text-left"
                    >
                      <span
                        className={clsx(
                          'mt-0.5 grid h-5 w-5 shrink-0 place-items-center border font-mono text-[10px]',
                          selected
                            ? 'border-ink bg-ink text-paper'
                            : 'border-line text-muted',
                        )}
                      >
                        {i + 1}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium leading-tight">
                          {s.venue.name}
                        </span>
                        <span className="mt-0.5 block font-mono text-[10px] uppercase tracking-[0.1em] text-muted">
                          {CATEGORY_LABEL[s.venue.category]} · {s.venue.distanceKm.toFixed(2)} km
                          from center
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block font-mono text-[13px] leading-none">
                          {s.max}′
                        </span>
                        <span className="mt-1 block font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
                          worst
                          {s.times.every((t) => t.source === 'transit')
                            ? ' · real'
                            : s.times.some((t) => t.source === 'transit')
                              ? ' · mixed'
                              : ''}
                        </span>
                      </span>
                    </button>

                    {selected && (
                      <div className="border-t border-line px-3 pb-3 pt-2.5">
                        <ul className="space-y-2">
                          {s.times.map((t) => {
                            const friend = friends.find((f) => f.id === t.friendId);
                            if (!friend) return null;
                            const idx = friends.findIndex((f) => f.id === t.friendId);
                            const travelMode = MODES[mode].gmaps;
                            const url = `https://www.google.com/maps/dir/?api=1&origin=${friend.lat.toFixed(
                              6,
                            )},${friend.lng.toFixed(6)}&destination=${s.venue.lat.toFixed(
                              6,
                            )},${s.venue.lng.toFixed(6)}&travelmode=${travelMode}`;
                            return (
                              <li key={t.friendId} className="flex items-start gap-2">
                                <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-paper-2 font-mono text-[9px] text-ink">
                                  {idx + 1}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-baseline justify-between gap-2">
                                    <span className="truncate text-[12px]">{friend.name}</span>
                                    <span className="shrink-0 font-mono text-[11px]">
                                      {t.minutes}′{' '}
                                      <span className="text-faint">
                                        {t.source === 'transit' ? 'transit' : 'est.'}
                                      </span>
                                      {t.source === 'transit' && (
                                        <span className="text-faint">
                                          {' '}
                                          · est. {estimateMinutes(friend, s.venue, mode)}′
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                  {t.plan && (
                                    <p className="mt-0.5 font-mono text-[10px] leading-snug text-muted">
                                      {planSummary(t.plan)}
                                    </p>
                                  )}
                                </div>
                                <a
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={`Open directions from ${friend.name} in Google Maps`}
                                  className="shrink-0 px-1 font-mono text-[11px] text-muted underline-offset-2 hover:text-ink hover:underline"
                                >
                                  ↗
                                </a>
                              </li>
                            );
                          })}
                        </ul>
                        {mode === 'transit' && s.times.some((t) => t.source === 'estimate') && (
                          <p className="mt-2 text-[10px] leading-snug text-faint">
                            Some trips are rough estimates (schedule pending or no transit route
                            found).
                          </p>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>

          <footer className="border-t border-line px-5 py-4 text-[10px] leading-relaxed text-muted">
            <p>
              Zero API keys. Center = {objective === 'minimax' ? 'minimax circle' : 'geometric median'}
              ; times from our own estimator
              {mode === 'transit'
                ? ' + real Transitous schedules for the selected spot (TransJakarta + KRL)'
                : ''}
              . Times are estimates — verify before you go.
            </p>
            <p className="mt-1.5">
              Map data ©{' '}
              <a
                href="https://www.openstreetmap.org/copyright"
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-2 hover:text-ink"
              >
                OpenStreetMap
              </a>{' '}
              contributors · Tiles{' '}
              <a
                href="https://openfreemap.org"
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-2 hover:text-ink"
              >
                OpenFreeMap
              </a>{' '}
              · Search{' '}
              <a
                href="https://photon.komoot.io"
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-2 hover:text-ink"
              >
                Photon
              </a>{' '}
              · Transit{' '}
              <a
                href="https://transitous.org/sources/"
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-2 hover:text-ink"
              >
                Transitous sources
              </a>
              . Local prototype — non-commercial.
            </p>
          </footer>
        </aside>

        <section className="relative order-1 h-[46vh] bg-paper-2 lg:order-2 lg:h-[calc(100vh-56px)]">
          <MapView
            friends={friends}
            center={center}
            venueScores={displayVenues}
            selectedVenueId={selectedVenueId}
            onSelectVenue={setPickedVenueId}
            pickMode={pickMode}
            onMapPick={handleMapPick}
            radiusKm={radiusKm}
            focusTarget={focusTarget}
          />

          <div className="pointer-events-none absolute left-3 top-3 z-10 flex max-w-[calc(100%-72px)] flex-col items-start gap-2">
            {pickMode && (
              <div className="pointer-events-auto flex items-center gap-2 border border-ink bg-paper px-3 py-1.5 text-[11px]">
                Pick mode — click the map to add a friend
                <button
                  type="button"
                  onClick={() => setPickMode(false)}
                  className="font-mono underline underline-offset-2"
                >
                  cancel
                </button>
              </div>
            )}
            {venuesLoading && (
              <div className="border border-line bg-paper px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
                Snapping center to places…
              </div>
            )}
            {venuesError && (
              <div className="border border-accent-ink bg-paper px-3 py-1.5 text-[11px] text-accent-ink">
                {venuesError}
              </div>
            )}
            {mode === 'transit' && transitProgress && (
              <div className="border border-line bg-paper px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
                Checking schedules {transitProgress.done}/{transitProgress.total}
              </div>
            )}
            {mode === 'transit' &&
              !transitProgress &&
              displayVenues.some((s) => s.times.some((t) => t.source === 'transit')) && (
                <div className="border border-line bg-paper px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-ok">
                  Transit schedules loaded
                </div>
              )}
          </div>
        </section>
      </div>
    </div>
  );
}

function SectionHead({
  index,
  title,
  right,
}: {
  index: string;
  title: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="flex items-baseline gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
        <span className="text-faint">{index}</span>
        {title}
      </h2>
      {right}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-3 py-2.5">
      <div className="font-mono text-[9px] uppercase tracking-[0.12em] text-muted">{label}</div>
      <div className="mt-1 font-mono text-[22px] leading-none tracking-tight">{value}</div>
    </div>
  );
}

function Logo() {
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true" className="shrink-0">
      <circle cx="4.5" cy="6.5" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="4.5" cy="19.5" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="21.5" cy="13" r="2.4" fill="var(--accent)" />
      <path
        d="M6.5 7.6 14.5 11.6 M6.5 18.4 14.5 14.4"
        stroke="currentColor"
        strokeWidth="1.2"
        fill="none"
        strokeDasharray="2 2"
      />
      <path d="M16.5 12.7 19 13" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}
