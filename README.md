# Event Explorer

Full-stack application that aggregates cultural events in the area. The app currently ingests data from:

- Štramberk city events calendar
- Kopřivnice city events calendar
- KINO Kopřivnice film program
- KDK Kopřivnice cultural programme
- Ženklava municipal events

## Project layout

- `backend/` — Node.js (Express) API with SQLite storage and scraping logic.
- `frontend/` — React + Vite single-page app that lists events with filtering and date pickers.

## Getting started

### Backend

```bash
cd backend
npm install
npm run dev # starts http://localhost:4000
```

The backend stores data in `backend/data/events.db`. The first start triggers a scrape of city calendars. You can refresh data manually via:

```bash
curl -X POST http://localhost:4000/api/events/scrape/stramberk
curl -X POST http://localhost:4000/api/events/scrape/koprivnice
curl -X POST http://localhost:4000/api/events/scrape/kino-koprivnice
curl -X POST http://localhost:4000/api/events/scrape/kdk-program
curl -X POST http://localhost:4000/api/events/scrape/zenklava
```

### Frontend

```bash
cd frontend
npm install
npm run dev # starts http://localhost:5173
```

During development the Vite dev server proxies `/api` requests to the backend. In production you can set `VITE_API_BASE_URL` to point at the API instance.

## Next steps

- Add additional data sources (Facebook events, AI search).
- Backfill automated tests around scraping, aggregation, and category assignment.
- Iterate on responsive UI polish (e.g. detail toggles, card layouts).
- Wire up scheduled cron-based scraping so the dataset stays fresh automatically.
