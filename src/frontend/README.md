# GroupHug — frontend prototype

Local prototype of GroupHug: add friends' home areas on a map, compute a fair meetup center,
snap it to real venues nearby, and compare estimated commute times.

**100% keyless and free.** No accounts, no backend, no API keys, no billing.

## Run locally

```bash
npm install
npm run dev
```

Open http://localhost:3000.

```bash
npm run build      # static export → out/ (serve it with any static file server, e.g. npx serve out)
npm run typecheck  # tsc --noEmit
npm run lint
```

## What the prototype does

1. **Friends** — preloaded with a demo group around Jabodetabek (Bekasi, Depok, Tangerang,
   Kebayoran Baru, Rawamangun). Add more by:
   - **Search** (address / landmark / area, with autocomplete),
   - **Pick on map** (click to drop a pin),
   - **Use my location** (browser geolocation).
2. **Fair center** — computed live in pure TypeScript:
   - **Minimax**: smallest enclosing circle (minimises the longest trip).
   - **Least total**: geometric median via Weiszfeld's algorithm.
3. **Snap-in + place filter** — nearby real venues (cafes, restaurants, fast food, malls, parks)
   are fetched around the computed center and deduped. Filter by **place type** (All, Cafe,
   Restaurant, Fast food, Mall, Park): picking a type defaults to **Nearest** ordering from the
   center (e.g. the nearest mall), and you can switch between **Nearest** and **Fairest**
   (fairness goal, by estimate) at any time. Each type searches its own radius (malls expand up
   to 25 km). Clicking a spot (or its pin) zooms to it and fetches its real transit schedule.
4. **Travel-time model**
   - **Commuter**: spots are ranked by our own estimate; the selected spot gets real transit
     schedules (TransJakarta + KRL) via Transitous (lazy, up to 5 requests; cached in memory +
     localStorage). Per-person legs are shown (e.g. `Walk 4′ → KRL B 12′ → Bus 6H 8′`) next to
     the own-estimate value for comparison.
   - **Motor / Car / Walk**: own estimator — `haversine × detour ÷ speed + fixed overhead`.
5. **Handoff** — per-person Google Maps directions deep links (free, no API key), plus
   meetup time picker for transit schedules.

## Architecture

```
src/app/page.tsx          state + layout (sidebar, result, spots)
src/components/MapView.tsx  MapLibre map, markers, center crosshair, radius ring
src/lib/geo.ts            haversine, spherical centroid, local km projection
src/lib/center.ts         Weiszfeld geometric median, exact smallest enclosing circle
src/lib/estimate.ts       mode constants + straight-line travel-time estimator
src/lib/photon.ts         Photon search/reverse + venue snapping (OSM places)
src/lib/transitous.ts     Transitous/MOTIS transit plans + cache + concurrency pool
src/lib/scoring.ts        per-venue times + minimax/total ranking
```

Stack: Next.js 14 (App Router, static export) · React 18 · TypeScript · Tailwind CSS 3 ·
MapLibre GL JS · self-hosted fonts (Space Grotesk + IBM Plex Mono) via Fontsource.

## Free data sources & policies

| Layer | Source | Notes |
|---|---|---|
| Map tiles | [OpenFreeMap](https://openfreemap.org) `styles/positron` | No key, no limits; OSM attribution required; no SLA |
| Search / venues | [Photon](https://photon.komoot.io) public instance | Fair use; throttle/cache; self-host if it grows |
| Transit schedules | [Transitous](https://transitous.org/api/) (MOTIS) | Free for **open-source, non-commercial, light use** (<720 `/plan` per 24h); send identifying Referer/User-Agent; attribute [sources](https://transitous.org/sources/) + OSM. Current Indonesia feeds: TransJakarta + KRL Commuter Line. Best-effort — may change/stop |
| Directions | Google Maps deep links | Free, no API |

> Before publishing a public deployment, add contact information to the site (Transitous
> usage policy asks browser clients to identify themselves via Referer + contact info) and
> keep the cache/light-use limits. A local prototype is fine for testing.

## Known limitations (prototype)

- Transit calls are made only for the currently selected venue (5 requests with 5 friends,
  cached in memory + localStorage); estimates rank the other venues until you click them.
  Transitous can take several seconds per request at times; estimates are shown immediately
  and real schedules replace them as they arrive.
- Free transit schedules have no live delays; times are schedule-based estimates (±).
- Motor/Car/Walk times are straight-line-based approximations; rivers/tolls can skew them.
- Suburb/rural OSM venue coverage may be sparse; Photon reverse radius expands 1.2 → 3 → 6 km.
- Transitous currently covers TransJakarta + KRL in Jakarta; MRT/LRT are not in the feed yet.
- No persistence / share links yet — state lives in the browser tab.
