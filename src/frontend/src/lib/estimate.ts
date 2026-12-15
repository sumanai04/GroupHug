import { haversineKm } from './geo';
import type { LatLng, TravelMode } from './types';

export type ModeInfo = {
  label: string;
  short: string;
  /** Multiplier from straight-line distance to typical road distance. */
  detour: number;
  /** Typical door-to-door speed in km/h (incl. stops/traffic). */
  speedKmh: number;
  /** Fixed overhead per trip (waiting, parking, etc.). */
  waitMin: number;
  gmaps: 'transit' | 'driving' | 'walking';
};

export const MODES: Record<TravelMode, ModeInfo> = {
  transit: {
    label: 'Commuter',
    short: 'Transit',
    detour: 1.35,
    speedKmh: 17,
    waitMin: 8,
    gmaps: 'transit',
  },
  moto: {
    label: 'Motor',
    short: 'Motor',
    detour: 1.35,
    speedKmh: 28,
    waitMin: 2,
    gmaps: 'driving',
  },
  car: {
    label: 'Car',
    short: 'Car',
    detour: 1.4,
    speedKmh: 22,
    waitMin: 4,
    gmaps: 'driving',
  },
  walk: {
    label: 'Walk',
    short: 'Walk',
    detour: 1.25,
    speedKmh: 4.8,
    waitMin: 0,
    gmaps: 'walking',
  },
};

export const MODE_ORDER: TravelMode[] = ['transit', 'moto', 'car', 'walk'];

/** Own travel-time estimator: straight-line km × detour factor ÷ speed (+ fixed overhead). */
export function estimateMinutes(from: LatLng, to: LatLng, mode: TravelMode): number {
  const info = MODES[mode];
  const roadKm = haversineKm(from, to) * info.detour;
  const minutes = (roadKm / info.speedKmh) * 60 + info.waitMin;
  return Math.max(0, Math.round(minutes));
}
