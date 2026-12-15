export type LatLng = { lat: number; lng: number };

export type TravelMode = 'transit' | 'moto' | 'car' | 'walk';

export type Objective = 'minimax' | 'total';

export type Friend = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  label?: string;
};

export type VenueCategory = 'cafe' | 'restaurant' | 'fast_food' | 'mall' | 'park';

export type VenueFilter = 'all' | VenueCategory;

export type VenueOrder = 'fair' | 'nearest';

export type Venue = {
  id: string;
  name: string;
  category: VenueCategory;
  lat: number;
  lng: number;
  distanceKm: number;
};

export type TransitLeg = {
  mode: string;
  route?: string;
  from?: string;
  to?: string;
  minutes: number;
  agency?: string;
};

export type TransitPlan = {
  minutes: number;
  legs: TransitLeg[];
  depart?: string;
  arrive?: string;
  transfers?: number;
};

export type PersonTime = {
  friendId: string;
  minutes: number;
  source: 'estimate' | 'transit';
  plan?: TransitPlan;
};

export type ScoredVenue = {
  venue: Venue;
  times: PersonTime[];
  max: number;
  avg: number;
  sum: number;
  spread: number;
};
