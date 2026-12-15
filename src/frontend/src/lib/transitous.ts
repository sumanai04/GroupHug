import type { LatLng, TransitLeg, TransitPlan } from './types';

const API = 'https://api.transitous.org/api/v1/plan';
const cache = new Map<string, TransitPlan | null>();
const LS_PREFIX = 'grouphug:transit:v1:';

function readPersisted(key: string): TransitPlan | null | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = window.localStorage.getItem(LS_PREFIX + key);
    if (!raw) return undefined;
    return JSON.parse(raw) as TransitPlan;
  } catch {
    return undefined;
  }
}

function persist(key: string, plan: TransitPlan) {
  if (typeof window === 'undefined') return;
  try {
    const prefix = LS_PREFIX;
    // Keep the store small: drop everything if it grows past ~150 entries.
    let count = 0;
    for (let i = 0; i < window.localStorage.length; i++) {
      if (window.localStorage.key(i)?.startsWith(prefix)) count++;
    }
    if (count > 150) {
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const k = window.localStorage.key(i);
        if (k?.startsWith(prefix)) window.localStorage.removeItem(k);
      }
    }
    window.localStorage.setItem(prefix + key, JSON.stringify(plan));
  } catch {
    // Quota / privacy mode — memory cache still works.
  }
}

type MotisLeg = {
  mode?: string;
  duration?: number;
  routeShortName?: string;
  routeLongName?: string;
  agencyName?: string;
  from?: { name?: string };
  to?: { name?: string };
};

type MotisItinerary = {
  duration?: number;
  startTime?: string;
  endTime?: string;
  transfers?: number;
  legs?: MotisLeg[];
};

export function transitCacheKey(from: LatLng, to: LatLng, iso: string): string {
  return [
    from.lat.toFixed(5),
    from.lng.toFixed(5),
    to.lat.toFixed(5),
    to.lng.toFixed(5),
    iso,
  ].join('|');
}

/**
 * Real public-transport plan (TransJakarta + KRL schedules) from Transitous / MOTIS.
 * Free community service for open-source, non-commercial, light use. Browser fetch sends the
 * Referer automatically. Returns null when no itinerary is found or the service is unavailable.
 */
export async function planTransit(
  from: LatLng,
  to: LatLng,
  iso: string,
  signal?: AbortSignal,
): Promise<TransitPlan | null> {
  const key = transitCacheKey(from, to, iso);
  if (cache.has(key)) return cache.get(key) ?? null;
  const persisted = readPersisted(key);
  if (persisted) {
    cache.set(key, persisted);
    return persisted;
  }

  const params = new URLSearchParams({
    fromPlace: `${from.lat.toFixed(6)},${from.lng.toFixed(6)}`,
    toPlace: `${to.lat.toFixed(6)},${to.lng.toFixed(6)}`,
    time: iso,
    arriveBy: 'false',
  });

  let res: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await fetch(`${API}?${params}`, {
        signal,
        headers: { Accept: 'application/json' },
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      res = null;
    }
    if (res?.ok) break;
    // Transient network/CORS/5xx/429 hiccup: retry once after a short pause.
    const retryable = !res || res.status === 429 || res.status >= 500;
    if (attempt === 0 && retryable) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      continue;
    }
    console.warn(res ? `Transitous returned ${res.status}` : 'Transitous request failed');
    return null;
  }
  if (!res) return null;

  const data = (await res.json()) as { itineraries?: MotisItinerary[] };
  const it = data.itineraries?.[0];
  if (!it) {
    cache.set(key, null);
    return null;
  }

  const legs: TransitLeg[] = (it.legs ?? []).map((l) => ({
    mode: String(l.mode ?? ''),
    route: l.routeShortName || l.routeLongName || undefined,
    from: l.from?.name,
    to: l.to?.name,
    minutes: Math.max(1, Math.round((l.duration ?? 0) / 60)),
    agency: l.agencyName,
  }));

  const plan: TransitPlan = {
    minutes: Math.max(1, Math.round((it.duration ?? 0) / 60)),
    legs,
    depart: it.startTime,
    arrive: it.endTime,
    transfers: it.transfers,
  };
  cache.set(key, plan);
  persist(key, plan);
  return plan;
}

/** Run async tasks with bounded concurrency, preserving order. */
export async function runPool<T>(
  tasks: Array<() => Promise<T>>,
  limit: number,
  signal?: AbortSignal,
): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;

  async function worker() {
    while (next < tasks.length) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const i = next++;
      results[i] = await tasks[i]();
    }
  }

  const workers = Array.from({ length: Math.min(limit, tasks.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

export const LEG_LABELS: Record<string, string> = {
  WALK: 'Walk',
  BIKE: 'Bike',
  BUS: 'Bus',
  REGIONAL_RAIL: 'KRL',
  REGIONAL_BUS: 'Bus',
  SUBWAY: 'MRT',
  METRO: 'Metro',
  TRAM: 'LRT',
  FERRY: 'Ferry',
  LIGHT_RAIL: 'LRT',
  RAIL: 'Rail',
};

export function legLabel(leg: TransitLeg): string {
  const label = LEG_LABELS[leg.mode] ?? (leg.mode ? leg.mode.replace(/_/g, ' ').toLowerCase() : 'Ride');
  if (leg.mode === 'WALK') return `${label} ${leg.minutes}′`;
  return `${label}${leg.route ? ` ${leg.route}` : ''} ${leg.minutes}′`;
}

export function planSummary(plan: TransitPlan): string {
  return plan.legs.map(legLabel).join(' → ');
}
