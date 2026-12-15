import { estimateMinutes } from './estimate';
import { transitCacheKey } from './transitous';
import type {
  Friend,
  LatLng,
  Objective,
  PersonTime,
  ScoredVenue,
  TransitPlan,
  TravelMode,
  Venue,
} from './types';

export type TransitLookup = (key: string) => TransitPlan | null;

/**
 * Score each venue for every friend and rank them by the chosen objective.
 *
 * Ranking is always based on our own estimate so the list stays stable while real schedules
 * load (and a fetched schedule can never reshuffle the list under the user). When a real
 * transit plan is available for a venue, its minutes replace the estimate in the displayed
 * times/metrics so you can compare against the own estimate.
 */
export function scoreVenues(
  venues: Venue[],
  friends: Friend[],
  mode: TravelMode,
  objective: Objective,
  meetupIso: string,
  transitLookup?: TransitLookup,
): ScoredVenue[] {
  const sortable = venues.map((venue) => {
    const estimates = friends.map((friend) =>
      estimateMinutes({ lat: friend.lat, lng: friend.lng }, venue, mode),
    );

    const times: PersonTime[] = friends.map((friend, i) => {
      if (mode === 'transit' && transitLookup) {
        const plan = transitLookup(
          transitCacheKey({ lat: friend.lat, lng: friend.lng }, venue, meetupIso),
        );
        if (plan) {
          return { friendId: friend.id, minutes: plan.minutes, source: 'transit', plan };
        }
      }
      return { friendId: friend.id, minutes: estimates[i], source: 'estimate' };
    });

    const values = times.map((t) => t.minutes);
    const sum = values.reduce((a, b) => a + b, 0);
    const max = values.length ? Math.max(...values) : 0;
    const min = values.length ? Math.min(...values) : 0;
    const score: ScoredVenue = {
      venue,
      times,
      max,
      avg: values.length ? sum / values.length : 0,
      sum,
      spread: max - min,
    };

    const estSum = estimates.reduce((a, b) => a + b, 0);
    const estMax = estimates.length ? Math.max(...estimates) : 0;
    return { score, estSum, estMax };
  });

  sortable.sort((a, b) => {
    const primary = objective === 'minimax' ? a.estMax - b.estMax : a.estSum - b.estSum;
    if (Math.abs(primary) > 0.01) return primary;
    const secondary = a.estMax - b.estMax;
    if (Math.abs(secondary) > 0.01) return secondary;
    return a.score.venue.distanceKm - b.score.venue.distanceKm;
  });

  return sortable.map((s) => s.score);
}
