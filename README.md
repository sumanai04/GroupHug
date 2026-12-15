# GroupHug

Find a fair meetup spot for a group: add where everyone lives, compute the fair center
(geometric median or minimax), snap it to real nearby venues, and rank them by commute time.

The app lives in [`src/frontend/`](./src/frontend/) — see its [`README.md`](./src/frontend/README.md)
for setup, architecture, and data sources.

Idea notes, API pricing research, and algorithm notes: [`IDEA.md`](./IDEA.md).

## Screenshots

**Fair-center overview** — the demo group across Jabodetabek, the minimax center with its radius ring, and the plan controls (commuter mode, minimax / least total).

![GroupHug overview: friends around Jakarta, minimax fair center, and plan controls](Screenshots/Opera%20Snapshot_2026-12-15_110350_localhost.png)

**Place filter + nearest mall** — Mall filter with Nearest order, and the selected mall's real TransJakarta + KRL commute for each friend next to our own estimate.

![GroupHug mall filter: nearest malls to the fair center with real transit legs and estimates](Screenshots/Opera%20Snapshot_2026-12-15_110449_localhost.png)

## Quick start

```bash
cd src/frontend
npm install
npm run dev
```

Open http://localhost:3000. No environment variables or API keys required.
