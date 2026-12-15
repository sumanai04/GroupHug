# GroupHug — Idea & Research Notes

> Status: **discussion only** — nothing built yet.
> Date: 2026-12-15

**Decisions so far**

- Flow: compute geometric center → snap to candidate venues → rank by (estimated) travel time.
- Budget: **free only — no paid APIs, no credit card.**
- Core fairness algorithm: **our own code**, client-side, deterministic.

## 1. The idea

A web app where a group inputs where everyone lives (address / area / pinned point on a map),
and the app finds a fair "center" for everyone to meet — so no single friend gets stuck with a
long trip.

Rough user flow:

1. Add friends and their home areas (search address or click on map).
2. See everyone on a map.
3. Compute a fair meetup point / area.
4. Suggest actual places to meet near that point (cafe, restaurant, mall, park, …), with
   each person's estimated travel time.
5. Send everyone directions / share the result.

Working title: **GroupHug**.

---

## 2. What does "center" mean? (the core design decision)

"Center" is ambiguous. Options, from simplest to fairest:

| Method | What it optimizes | Pros | Cons |
|---|---|---|---|
| **Centroid** (average lat/lng) | Sum of squared distances | Trivial to compute | Pulled around by outliers; can land in a river, highway, forest, or sea |
| **Geometric median** (Weiszfeld) | Sum of distances (total travel) | Robust to outliers; still simple pure math | Still straight-line; could be an un-usable location |
| **Minimax / smallest enclosing circle** | Worst-case distance | "No one travels more than X" — intuitively fair | Can ignore that most people are clustered |
| **Travel-time fairness** (using routing) | Actual drive/motorcycle/walk time | Truly answers "not a hassle for everyone" | Needs routing API; heavier + costlier; depends on traffic mode |

Practical takeaway:

- Compute a cheap geometric point first (geometric median or minimax) to get the general area.
- Because the geometric center is often not a real place, **snap it to candidate venues** near
  that area, then rank those by actual travel time per person (if routing is available).
- Let the user choose the fairness goal: **"minimize the longest trip"** (minimax) or
  **"minimize total travel"** (geometric median / sum of travel times).
- Consider per-person transport mode (car / motorbike / walking / public transit) — in Indonesia
  especially, motorbike vs car vs walking can change the fair point a lot.
- Handle outliers: if one friend lives in another city, show a warning rather than silently
  dragging the meetup point halfway across the country.

Extra real-world factors worth considering later:

- Center might be on water / toll road / inaccessible → always snap to a searchable place.
- Venue filters: coffee shop, restaurant, mall, park, cinema, etc.
- Opening hours / ratings / price level (richer on Google Places; thinner on OSM/Geoapify).
- Isochrone view: show the area everyone can reach within, say, 30 minutes, and find where
  those areas overlap.
- Shareability: encoded URL (state in the link, no backend) vs. realtime "friends add
  themselves" link (needs a backend/DB).

---

## 3. Google Maps API — do you have to pay?

**Short answer: not necessarily, for a small app. You can stay inside Google's free monthly
limits, but you must enable a billing account (credit card) for a production key. For
prototyping there is a no-billing "Maps Demo Key". There are also genuinely free/no-card
alternatives (Geoapify free plan, OpenStreetMap stack).**

### 3.1 How Google billing works now (as of 2026)

Since **March 2025** Google replaced the old `$200/month` credit with **free monthly calls per
SKU**:

- **Essentials** SKUs: **10,000 free events / month** per SKU
- **Pro** SKUs: **5,000 free events / month** per SKU
- **Enterprise** SKUs: **1,000 free events / month** per SKU
- (Map Tiles API 2D / Street View tiles: 100,000 free / month)

Free caps are **per SKU**, not a shared pool. After the cap you pay per 1,000 events (global
USD pricing list; Indonesia is not in the separate India price list).

### 3.2 Relevant SKUs for GroupHug

| What GroupHug needs | Google SKU | Tier | Free / month | After free cap |
|---|---|---|---|---|
| Interactive map display | **Dynamic Maps** (Maps JavaScript API) — billed per map load | Essentials | 10,000 loads | $7 / 1,000 |
| Simple embedded map (iframe) | **Embed API** | Essentials | **Unlimited** | $0 |
| Address → coordinates | **Geocoding** | Essentials | 10,000 | $5 / 1,000 |
| Address search autocomplete | **Autocomplete Requests** | Essentials | 10,000 | $2.83 / 1,000 |
| Place details (name, address, etc.) | **Place Details Essentials** | Essentials | 10,000 | $5 / 1,000 |
| Search venues near a point | **Places Nearby Search Pro / Text Search Pro** | Pro | 5,000 | **$32 / 1,000** |
| Route/time for one person | **Routes: Compute Routes Essentials** | Essentials | 10,000 requests | $5 / 1,000 |
| Time matrix: people × candidate venues | **Routes: Compute Route Matrix Essentials** — billed **per element** (origin × destination) | Essentials | 10,000 elements | $5 / 1,000 elements |
| "Open directions in Google Maps" link | Google Maps URL deep link (`google.com/maps/dir/...`) | — | **Free** | — |

### 3.3 Rough cost math (Google)

Example session: 5 friends, 1 map load, 5 address geocodes, 1 venue search, 5 people × 10
candidate venues = 50 matrix elements.

- 10,000 map loads/month → **10,000 sessions** free (assuming one load per session)
- 10,000 geocodes/month → **2,000 sessions** free (5 per session)
- 5,000 Places Pro searches/month → **5,000 sessions** free (1 per session)
- 10,000 matrix elements/month → **200 sessions** free (50 per session)

Beyond that, the matrix is the sharp edge: 1,000 sessions/month × 50 elements = 50,000
elements → 40,000 billable → **~$200/month**. 1,000 venue searches would be 1,000 × $32/1,000
≈ **$32** (if over the 5k cap). Meanwhile 10,000 extra map loads cost $70.

**Ways to control cost / usage:**

- Set per-API daily quota limits and billing budget alerts in Google Cloud.
- Restrict the API key (HTTP referrer + only the APIs you use).
- Cache geocoding results (same addresses repeated).
- Debounce/throttle autocomplete; use session tokens properly.
- Don't run routing on every candidate: prefilter to top ~5 venues, or only route after the
  user asks.
- For a hobby app under a few thousand sessions/month, Google can realistically be **$0** —
  but the card is on file and a bug/loop could bill you, so caps matter.

### 3.4 Maps Demo Key (prototyping, no billing)

- Free, no billing account, personal Google account (`@gmail.com`) required.
- **100 requests/day per supported API**.
- Supports Maps JavaScript API, Places API (New), Geocoding API v4, Compute Routes, Weather.
- **Testing/prototyping only — not for production.** Good for building and validating the idea
  before choosing a provider or enabling billing.

### 3.5 Gotchas with Google

- A **billing account with a card is required** for a production API key, even if you stay
  inside the free tier.
- "Dynamic Maps" is billed **per map load** — React re-mounts / page navigations can create
  extra loads if you're careless.
- "Places Nearby/Text Search Pro" is the expensive SKU ($32 / 1,000, only 5,000 free). Don't
  call it on every keystroke or every recompute.
- In a pure static/browser app the API key is visible to users. Google keys can be restricted
  by HTTP referrer + API, so that's the minimum. For stricter protection, put calls behind a
  small serverless function.

---

## 4. Free / alternative map stacks

### 4.1 Geoapify (free plan — strong candidate)

- **Free: 3,000 credits/day (~90,000/month)**, 5 requests/sec, **no credit card**, commercial
  use allowed with attribution.
- One provider covers maps, geocoding + autocomplete, routing, route matrix, isochrones, and places.
- Credit costs (free-plan-relevant):
  - Geocoding / reverse geocoding / address autocomplete: **1 credit** per request
  - Places search: **1 credit** for ≤20 places
  - Routing: 1 credit per waypoint pair (`waypoints − 1`)
  - Route Matrix: `max(sources, targets) × min(sources, targets, 10)` credits
    → 5 people × 7 venues = **35 credits**
  - Map tiles: 0.25 credit/tile (4 tiles = 1 credit); ~14 tiles per map view ≈ **3.5 credits**
  - Isochrones: 1 credit per 5 minutes (free plan capped at 15 min / 10 km isodistance)
- Free plan supports isochrones up to 15 min — fits a "where can everyone reach in 15 min?" feature.
- Rate limit 5 req/s; free plan limits are "soft" (they contact you if consistently over).

Rough free usage: 3,000 credits/day. A session might cost ~1 (geocode) + ~3.5 (map view) +
35 (5×7 matrix) ≈ 40 credits → **~75 sessions/day**, or far more if you only route the top 2–3
venues / use straight-line prefilter.

### 4.2 OpenStreetMap stack (fully open source)

- **Map rendering:** Leaflet (simple) or MapLibre GL JS (vector, smoother). Both free/open source.
- **Tiles:** `tile.openstreetmap.org` is free for modest use with attribution, but has a usage
  policy — not meant for heavy production traffic. For production use a free-tier tile
  provider (Geoapify, MapTiler, Stadia…) or self-host.
- **Geocoding:** public Nominatim has a strict policy: **max 1 req/sec**, **no autocomplete**,
  required identifying User-Agent/Referer, cache results, attribution, no heavy/bulk use. Not
  suitable for a live address-autocomplete box. Self-host Nominatim or use a provider instead.
- **Routing:** OSRM (open source) — public demo server is demo-only; self-host OSRM/Valhalla
  or use a hosted provider (Geoapify, OpenRouteService, etc.). Effort/hosting cost goes up.
- **POIs / venues:** Overpass API (free, rate-limited, can be slow) or a provider's Places API.
- **Data quality:** OSM is decent for streets/areas in Indonesian cities, but POI details
  (hours, ratings, photos) are thinner than Google Maps.

### 4.3 Quick comparison

| Option | Cost for hobby scale | Card needed? | Data quality (Indonesia) | Setup effort |
|---|---|---|---|---|
| **Google Maps** | $0 within free caps; risk if caps exceeded | Yes (billing account) | Best (addresses, places, hours, traffic) | Low–medium |
| **Google Maps Demo Key** | Free (100 req/day/API) | No | Same | Low, **prototype only** |
| **Geoapify free** | Free 3,000 credits/day | No | Good (OSM-based + own data) | Low–medium |
| **OSM self-hosted stack** | Hosting only | No | Good streets, thinner POIs | High |
| **OSM public services** | Free | No | Good streets, thin POIs | Low, but policies forbid autocomplete / heavy use |

**My take:**

- If you want the "receipt-inator spirit" (no cost, no backend, deploy on Vercel, static
  export), **Geoapify free + Leaflet/MapLibre** is the most natural fit — one free key covers
  maps + geocoding + routing + places, no credit card, and nothing has to be self-hosted.
- If you want the most accurate place data / familiar UX in Indonesia and don't mind putting a
  card on file with tight quotas, **Google Maps** stays free at small scale; prototype first
  with the **Maps Demo Key**.
- Either way, **"Open directions in Google Maps" deep links are free** and require no API — a
  great way to hand off navigation to each friend.

---

## 5. Likely architecture (for later, mirroring receipt-inator)

- Next.js (App Router) + React + TypeScript + Tailwind CSS, static export, deploy on Vercel.
- Pure TypeScript geo/math module (haversine, geometric median via Weiszfeld, minimax center,
  fairness scoring) — deterministic and unit-testable, like the receipt parser.
- Map component with markers for each friend, computed center, candidate venues.
- State: no accounts; keep party state in `localStorage` and/or encode it into a share URL.
  (A "friends add their own location" link with realtime sync would need a small backend, e.g.
  Supabase/Firebase — consider only if wanted.)
- Privacy: locations are sensitive — keep computation client-side where possible, don't log
  addresses, no analytics on location data.
- API key exposure: in a static frontend app the key is public → restrict by HTTP referrer and
  API scopes; use env variables; never commit keys. Consider a tiny serverless proxy if abuse
  becomes a concern.

---

## 6. Open questions for the idea discussion

1. **What should "the answer" be?** Just a center point / area on the map, or a shortlist of
   real venues (cafes, restaurants, malls, parks) near the center?
2. **Straight-line or real travel time?** Geometric center only (fast, free, approximate), or
   actual drive/motorbike/walk times (fairer, needs routing API, more compute/cost)?
3. **Fairness goal:** minimize the *longest* trip (minimax), minimize *total* travel, or let
   the user toggle between both?
4. **Transport modes:** does everyone travel the same way, or per-person (car / motorbike /
   walking / transit)?
5. **Who inputs locations?** One person enters everyone's area, or each friend opens a shared
   link and adds their own (needs a backend or URL-based handoff)?
6. **Where is this used?** Indonesia-focused, or worldwide? (Affects place data quality and
   language/formatting.)
7. **Cost stance:** totally free / no card (Geoapify or OSM), or fine with Google Maps free
   tier (billing account + quotas)? Prototype with Google Demo Key first?
8. **Venue details needed?** Just a point + directions, or also names, ratings, opening hours,
   filters?
9. **Stack:** same as receipt-inator (Next.js 14 static export, TS, Tailwind, Vercel)?
10. **Extra features wanted later?** e.g. "what-if" venue comparison, isochrone overlap map,
    outlier warnings, shareable result image, saved groups.

---

## 7. Follow-up discussion — free-only stack, own algorithm, scope

### 7.1 Indonesia-only vs global

**It doesn't change the algorithm** — the math is the same anywhere (haversine, geometric
median, minimax all work globally). What differs is **data and UX**:

- **Addresses.** Indonesian addresses are informal (RT/RW, gang, "dekat Indomaret", no street
  number). OSM/Photon/Geoapify autocomplete will miss many residential addresses; Google is
  better here. → Make **pin-on-map**, **paste a Google Maps link** (parse lat/lng from URL —
  free, no API), and **browser geolocation** first-class input methods next to address search.
- **POI / venue density.** OSM-based venues are decent in city centres/tourist areas (Jakarta,
  Bandung, Yogyakarta, Bali, …) but patchy in suburbs and smaller towns. → Always keep a
  fallback: show the computed meetup area + a free "search cafes near here" Google Maps link.
- **Transport modes.** Indonesia = motorbike-heavy; walking/transit matters less outside
  Jakarta. Free OSM routers mostly have car/bike/foot profiles (no live traffic). → Have a
  "motor" mode with its own speed assumption; treat all times as **estimates**.
- **Free routing has no live traffic.** Google/paid APIs do; free OSM engines don't. Fine for
  relative fairness, just don't promise exact ETA.
- **Global extras if ever needed:** i18n, antimeridian/pole handling (use 3D unit-vector math
  for centroid/midpoints), more testing, transit. Easy to keep the code global-capable and
  still launch Indonesia-first (Bahasa copy, motorbike default).

**Recommendation:** write globally correct math, launch with an Indonesia-first UX. Don't
restrict coordinates; do tune default speeds/detour factor for Indonesian city traffic.

### 7.2 Can it be 100% free (no paid API, no card)? — Yes

The paid layers are only tiles, geocoding, POI search, and routing. Each has a free option:

| Layer | Free option | Key / card? | Notes |
|---|---|---|---|
| Map rendering + tiles | **MapLibre GL JS** (open source) + **OpenFreeMap** vector tiles (`openfreemap.org`) | **No key, no card** | Public instance: no registration, no API key, no cookies, "no limits on map views or requests", commercial OK with OSM attribution, donation-funded, no SLA. Self-hostable. |
| Simpler map alternative | **Leaflet** + OSM raster tiles | No key | Very simple; OSM tile server is for modest use — for production prefer OpenFreeMap or a free-tier provider. |
| Address search / autocomplete | **Photon** public API (`photon.komoot.io`) | **No key** | Built for typeahead/autocomplete; fair use — heavy use gets throttled, self-host (open source) if it grows. |
| Geocoding alternatives | **Geoapify free** (3,000 credits/day, no card) · **LocationIQ free** (5,000 req/day, 2 req/s, link back; card rule unconfirmed) | Free key | Predictable daily quota; no billing attached to a free key, so no surprise charge. |
| Input without geocoding | Drop pin on map · paste Google Maps link (parse `@lat,lng` / `!3d…!4d…`) · browser geolocation | **None** | Perfect for informal Indonesian addresses; zero API calls. |
| Venue / POI search | **Overpass API** (OSM) | **No key** | Free queries like "cafes/restaurants/malls/parks within radius of point"; rate-limited, best-effort, can be slow; sparse in some areas. |
| Venue alternative | **Geoapify Places** (1 credit per ≤20 places) | Free key | Uses the same 3,000 credits/day. |
| Travel-time estimates | **Our own estimator** (haversine × detour factor ÷ speed) | **None** | Zero API, instant, good enough for relative fairness. |
| Real routing (optional) | **OpenRouteService** free key (daily quotas per endpoint — directions ~2,000/day, matrix ~500/day, check current limits) · **Geoapify Routing/Matrix** free credits | Free key, no card | No live traffic on free OSM engines. |
| Directions handoff | **Google Maps deep links** (`google.com/maps/dir/?api=1&destination=lat,lng`) | **None** | Free, familiar to every user. |
| Hosting | Vercel / Cloudflare Pages / Netlify static | Free tier | Same as receipt-inator. |

**Three viable free setups:**

- **A — fully keyless:** MapLibre + OpenFreeMap + Photon + Overpass + own algorithm +
  Google Maps links. Zero accounts, zero keys. Trade-off: donated/fair-use services, no SLA,
  must throttle + cache, and be ready to switch/self-host if it gets popular.
- **B — one free key (Geoapify):** maps + geocoding/autocomplete + routing/matrix + places all
  on 3,000 credits/day (~90k/month), no card, one provider. Simplest to build; remember map
  tiles cost 0.25 credit each and matrix 5×7 costs 35 credits — use sparingly.
- **C — hybrid (recommended):** MapLibre + OpenFreeMap tiles (keyless) + Geoapify free key
  for geocode/places (or Photon + Overpass fallback) + own algorithm + own time estimator,
  and call real routing only for the top few venue candidates. Put each provider behind a
  small interface so swapping is a config change, not a rewrite.

**Keyless/static reminders:** any key in a browser bundle is visible — fine only for free-tier
keys with caps, never for a card-backed paid key. Cache geocoding results, debounce
autocomplete, throttle Overpass/Photon, and respect attribution (OSM/Geoapify).

### 7.3 Own algorithm — yes, the whole core can be our code

The fairness math and estimated travel times are pure TypeScript — free, deterministic,
testable (same spirit as the receipt parser):

1. **Geodesic distance:** haversine (great-circle km). Handles anywhere on earth; wrap longitude
   difference for the antimeridian.
2. **Centroid:** convert each lat/lng to a 3D unit vector, average, normalize → back to lat/lng.
   (Plain lat/lng average breaks near poles/antimeridian; vector version is safe.)
3. **Geometric median (min total travel):** project to a local flat plane
   (`x = lng·cos(lat₀)`, `y = lat`, scaled to km), run **Weiszfeld's algorithm**:
   start at centroid, iterate `x ← Σ(pᵢ/dᵢ) / Σ(1/dᵢ)` until movement < ε (handle the
   degenerate "x lands exactly on a friend" case). Optional fixed weights per person.
4. **Minimax center (min worst-case travel):** smallest enclosing circle on the local plane.
   With ≤20 friends, brute force is trivial and exact: test every circle defined by 1 point,
   every pair (diameter circle), every triple (circumcircle); keep the smallest containing
   all points (or use Welzl's randomized O(n) algorithm).
5. **Travel-time estimator (no routing API):** `time = haversine × detourFactor ÷ speed(mode)`
   — detourFactor ≈ 1.3–1.45 for urban road networks; speeds: motorbike ~25–35 km/h, car
   ~20–30 km/h in Jakarta-type traffic, walk ~4.5–5 km/h. Calibrate by sampling a few real
   routes (Google/Geoapify/OSRM) once; keep values in config. Different speed per person is
   supported naturally.
6. **Unified scoring / candidate search:** build candidate points = friend locations, geometric
   median, minimax center, pairwise midpoints, venue POIs nearby, plus a small grid around the
   centroid. Score each by:
   - **minimax:** `maxᵢ(timeᵢ)` (fairest worst case),
   - **total:** `Σ timeᵢ`,
   - show max, average, spread (`max − min`) per candidate.
   Pick the best for the chosen objective. With small candidate sets this is instant and easy
   to explain; weights per person (e.g. someone driving others, mobility needs) are a natural
   extension → weighted minimax = find smallest `r` where per-person radius circles `r·speedᵢ`
   intersect; weighted sum = weighted Weiszfeld.
7. **Venue snapping:** query POIs within a radius of the geometric center (Overpass or
   Geoapify Places), dedupe, then score each venue with the same objective above and show the
   top 3–5 with each friend's estimated time. This fixes the "center is in a river/highway"
   problem.
8. **Outlier detection:** flag a friend whose estimated time is, say, >2× the next worst, or
   who lives far outside the cluster; offer "ignore in center calculation" instead of silently
   dragging the point across the country.
9. **Approximate isochrone / reach circles:** radius = `timeLimit × speed ÷ detourFactor` —
   draw overlapping circles to visualise "everyone within ~30 min".
10. **Testing:** unit tests for symmetry, known coordinate fixtures, all points identical,
    two points (midpoint = minimax = median), antimeridian pairs; cross-check a few results
    against Geoapify/OSRM samples.

**What own code can't realistically replace:**

- **Real road routing + live traffic.** Self-hosted OSRM / Valhalla / GraphHopper are free
  *software* but need a server and OSM extract (cost = hosting, not API). Straight-line ×
  detour can misjudge places split by rivers/tolls — label times as estimates.
- **Address database / geocoding** (heavy to self-host) → use free Photon/Geoapify or pin-drop.
- **POI database** → Overpass/Geoapify free, or fallback to area + Google Maps link.

**Bottom line:** own the algorithm; use free/keyless layers around it. True turn-by-turn or
traffic-aware times are the only features that would ever require a paid API — and they're not
needed for a fair meetup point.

## 8. Commuter mode, algorithm validity, and snap-in mechanics

> User note: "commuter is still the main issue for this" — so public-transit fairness is the
> main use case. The geometry is easy; the commute-time model is what makes or breaks it.

### 8.1 How good is the algorithm, really?

Split it into two parts:

- **Geometry (centroid / geometric median / minimax / candidate scoring): effectively exact.**
  Weiszfeld converges to the true geometric median (objective is convex); smallest enclosing
  circle is exact; brute-force candidate scoring is exact over the candidate set. No
  statistical error — results depend only on the chosen objective and the input coordinates.
  - Different objectives can give different points: minimax = "no one travels more than X"
    (matches "not a hassle for anyone"); median = "minimum total travel". Show both / let
    the user toggle; with only 2–3 friends they often coincide.
- **Travel-time model: this is the approximation, and where "how good" is decided.**
  - Straight-line × detour ÷ speed is decent for relative **motorbike/car** comparisons —
    typical road-distance detour 1.2–1.5× in grid cities, worse around rivers/tolls/one-ways
    (Jakarta can exceed that).
  - It is **weak for public transit** — a 3 km straight line can be 8 minutes by KRL or
    45+ minutes by bus + transfer. So for commuter mode, do **not** rank by straight-line;
    use the commuter-aware model in 8.3 (stations + rail/bus line topology + waits/transfers),
    or real GTFS routing where allowed.

**Benchmark before trusting it (small, manual, free):**

1. Pick ~30–50 real origin→destination trips in the target city (Jakarta first): nearby,
   across rivers/tolls, along KRL lines, bus-only, with transfers; use a realistic meetup
   time (e.g. Saturday 10:00 and/or weekday rush hour).
2. Record reference times manually from Google Maps directions (transit / driving /
   motorbike) or Transitous — **manual validation is free**, no API needed.
3. Compare our model's predictions against references:
   - **MAE / MAPE** in minutes per trip.
   - **Spearman rank correlation** between our venue ranking and the real-time ranking.
   - **Regret:** extra minutes the worst-off person travels compared with the best candidate
     under real times (this is what users feel).
   - **Top-1 / Top-3 hit rate:** how often our chosen venue is also in the real top 3.
4. Rule of thumb to accept the model: top-3 hit rate ≳ 80% and minimax regret ≲ 5–10 min;
   otherwise calibrate speeds/detour/transfer penalties, add station graph, or call real
   routing for the final top candidates.
5. Also test objective agreement: how often geometric median vs minimax pick the same area,
   and how much worse the other objective is under real times.

### 8.2 Commuter-aware model (own code, free)

Decompose a commute for each friend → candidate venue:

```
commute_i = walk(origin_i → stop_a) × detour / walkSpeed
          + wait(headway_a / 2)
          + ride(stop_a → stop_b along network)        // network/graph distance, not straight line
          + transfers × transferPenalty
          + wait(headway_b / 2) ...
          + walk(stop_c → venue) × detour / walkSpeed
```

Starting assumptions (calibrate with the benchmark above):

- Walk: 4.5–5 km/h, ×1.3 detour.
- KRL Commuter Line: ~35–45 km/h average incl. stops; MRT/LRT ~35–40 km/h;
  TransJakarta/Mikrotrans ~15–20 km/h (traffic); wait ≈ headway/2 (KRL 10–20 min,
  MRT 5–10, TransJakarta 5–15 — use real headways from GTFS).
- Transfer penalty: 5–8 min each (walking between platforms + waiting).

**Data sources (free):**

- **TransJakarta** official GTFS: `https://gtfs.transjakarta.co.id/files/file_gtfs.zip`
  (also in Transitland atlas as `f-transjakarta~id`).
- **KRL Commuter Line** GTFS from `open-krl/pipeline` releases
  (`https://github.com/open-krl/pipeline/releases/latest/download/krl_gtfs_v1.zip`).
- **MRT / LRT + KRL** community GTFS: Opentransum open data
  (`https://opentransum.randspace0.com/open-data`) — verify freshness/licence.
- **Stations, routes, lines** also in OpenStreetMap (Overpass: `railway=station`,
  `station=subway`, route relations) if you prefer OSM over GTFS.

**Two implementation levels:**

- **A — Station-graph heuristic (own TypeScript, no server):** build a lightweight graph of
  stations/hubs and line adjacency (from GTFS or OSM relations, or a curated GeoJSON for
  Jabodetabek rail lines + major TransJakarta corridors); run Dijkstra/BFS over the graph
  with the ride speeds/penalties above. Candidate return = minimax commute. Totally
  client-side or precomputed JSON; explainable; good enough for relative ranking.
- **B — Real transit routing (free where allowed):**
  - **Transitous** (MOTIS-based, free community API): allowed for **open-source,
    non-commercial, light-use** projects (coordinate with them above **720 `/plan` requests
    per 24h**; send identifying `User-Agent`/`Referer`; attribute `transitous.org/sources`
    + OSM). Current Indonesia feeds (`feeds/id.json`): **TransJakarta** and
    **KRL Commuter Line** (no MRT/LRT yet). Best-effort, could stop — keep a fallback.
  - **Self-host MOTIS or OpenTripPlanner** with the GTFS feeds above: free software,
    runs on a small server/VPS (the only real cost), same API shape as Transitous.
  - Note: OpenRouteService's `public-transport` profile is **self-host only** — not offered
    on the free hosted API.
  - For final user verification, hand off to the free **Google Maps transit deep link**
    (`https://www.google.com/maps/dir/?api=1&origin=lat,lng&destination=lat,lng&travelmode=transit`).

**Scope for MVP:** static schedules + headway/wait estimates are fine for planning meetups
("±10 min"); don't promise live realtime. If a friend is transit-dependent, allow a per-person
mode = `transit`; minimax over **commute minutes** (not km) is the right fairness objective.

### 8.3 How snap-in works (center → real venue)

"Snap-in" = turning the abstract computed center `C` into real, usable place candidates:

1. **Query POIs around `C`** (start radius 1–1.5 km walking distance; parameterize by mode).
   - Overpass API (free, keyless):
     ```overpassql
     [out:json][timeout:25];
     (
       nwr["amenity"~"^(cafe|restaurant|fast_food|food_court)$"](around:1500,LAT,LNG);
       nwr["shop"="mall"](around:1500,LAT,LNG);
       nwr["leisure"="park"](around:1500,LAT,LNG);
     );
     out center tags;
     ```
     (`out center` gives a coordinate for ways/relations too.)
   - Geoapify Places (free key, 1 credit per ≤20 places):
     `https://api.geoapify.com/v2/places?categories=catering.cafe,catering.restaurant,commercial.shopping_mall,leisure.park&filter=circle:LNG,LAT,1500&limit=20&apiKey=KEY`
2. **Normalize + dedupe:** keep name, lat/lng, category, useful tags (opening_hours,
   website, cuisine); drop unnamed/private; merge duplicates within ~50 m with the same name.
3. **Score each candidate venue** using the same objective as the center: for each friend,
   estimate time → venue (straight-line for car/moto, station model for transit), compute
   `max` (minimax), `avg`/`sum`, and `spread`; add small tie-breakers (e.g. nearer to C,
   open at meetup time). Return top 3–5.
4. **Expand if too few results:** 1.5 km → 3 km → 5 km; if still empty (center in water,
   forest, rural) → snap to nearest station/road/settlement (Overpass `nwr(around:500,...)`
   or reverse geocode) and/or show the area + a free Google Maps "cafes near here" link.
5. **Commuter variant (snap to transit hub first, then venue):** find stations/hubs within
   ~3 km of `C` (Overpass `railway=station`, `station=subway`, `public_transport=station`,
   `highway=bus_stop`), score stations by minimax commute, then pick a venue within 300–500 m
   walking of the top station. Result: "Meet at Station X — coffee at Y".
6. **UI display:** center marker + radius ring + venue pins; venue card lists each friend's
   estimated time ("Andi 22 min · Budi 18 min · Citra 35 min"); clicking a candidate
   re-ranks; link out to Google Maps directions per person.
7. **Operational notes:** one Overpass query per computed center; cache by rounded
   center/geohash; throttle and keep radius modest (Overpass can take a few seconds and is
   rate-limited); request timeout + loading/empty states; Geoapify/Places as fallback.

## 9. Prototype (built)

A local prototype now lives in [`src/frontend/`](./src/frontend/) (see its README).
Implementation notes that differ slightly from the plan above:

- Own algorithm is implemented in pure TypeScript: spherical centroid, Weiszfeld geometric
  median, exact smallest enclosing circle (brute force 1/2/3-point circles), mode estimator.
- Snap-in uses **Photon reverse search with OSM category filters** (`radius` + `include`) as
  the primary keyless POI source (expands 1.2 → 3 → 6 km), instead of Overpass — public
  Overpass mirrors were unreliable from the sandbox and Photon is already needed for search.
- Commuter mode ranks spots by the own estimate and fetches **real Transitous schedules only
  for the selected spot** (5 requests per solve, concurrency 5, in-memory + localStorage
  cache, one retry on transient CORS/5xx). This avoids cascading re-ranks and keeps load
  light for Transitous; per-person real vs own-estimate minutes are shown side by side.
- Demo friends sit near KRL stations (Bekasi, Depok, Tangerang) because Transitous/MOTIS
  found no itinerary when a start point was ~2.5 km from the nearest station (no ojek/feeder
  access in the model).
- Place-type filter (All / Cafe / Restaurant / Fast food / Mall / Park) + ordering toggle
  (Nearest to center / Fairest). Picking a specific type defaults to nearest-first; mall search
  expands radius 3 → 8 → 15 → 25 km; Photon venue results cached 5 min per center+filter.

## 10. Sources / references

- Google Maps Platform pricing (core services): https://developers.google.com/maps/billing-and-pricing/pricing
- Google Maps Platform pricing overview (free monthly caps): https://developers.google.com/maps/billing-and-pricing/overview
- Google Maps demo key setup and quotas: https://developers.google.com/maps/billing-and-pricing/demo-key-setup
- Google Maps SKU details — Maps / Routes:
  https://developers.google.com/maps/billing-and-pricing/sku-details/maps ,
  https://developers.google.com/maps/billing-and-pricing/sku-details/routes
- Geoapify pricing: https://www.geoapify.com/pricing/ and pricing details:
  https://www.geoapify.com/pricing-details/
- OpenStreetMap Nominatim usage policy: https://operations.osmfoundation.org/policies/nominatim/
- OpenFreeMap (free vector map tiles, no key): https://openfreemap.org/ ,
  https://github.com/hyperknot/openfreemap
- Photon geocoder (open source, public demo): https://github.com/komoot/photon
- OpenRouteService free plan limits (community/plan docs — verify current limits):
  https://openrouteservice.org/plans/ ,
  https://ask.openrouteservice.org/t/pricing-plan-from-the-api/5806
- LocationIQ free tier: https://locationiq.com/pricing
- Transitous API + usage policy (open-source, non-commercial, light use):
  https://transitous.org/api/ · Indonesia feeds list:
  https://github.com/public-transport/transitous/blob/main/feeds/id.json
- KRL Commuter Line GTFS pipeline: https://github.com/open-krl/pipeline
- Opentransum Indonesian transit open data (TransJakarta, KRL/LRT/MRT GTFS):
  https://opentransum.randspace0.com/open-data
- TransJakarta GTFS (Transitland atlas): https://github.com/transitland/transitland-atlas/blob/master/feeds/transjakarta.co.id.dmfr.json
- MOTIS (open-source multimodal router behind Transitous): https://github.com/motis-project/motis
- OpenTripPlanner (open-source transit router): https://www.opentripplanner.org/
