# GroupHug

Find a fair meetup spot for a group: add where everyone lives, compute the fair center
(geometric median or minimax), snap it to real nearby venues, and rank them by commute time.

The app lives in [`src/frontend/`](./src/frontend/) — see its [`README.md`](./src/frontend/README.md)
for setup, architecture, and data sources.

Idea notes, API pricing research, and algorithm notes: [`IDEA.md`](./IDEA.md).

## Quick start

```bash
cd src/frontend
npm install
npm run dev
```

Open http://localhost:3000. No environment variables or API keys required.
