# TravelEmpire 2.0

A clean rebuild of TravelEmpire, starting with the map and road engine. **No Supabase, database credentials, accounts or old game services required.**

## Run locally

Requires Node.js 20+; no npm dependencies.

```sh
npm run dev
npm test
npm run build
```

Open http://localhost:5173. The static production files are in `dist/`.

## Phase 1 — playable road prototype

- Worldwide pan/zoom and location search; preset cities and latitude/longitude work without geocoding requests.
- Real OpenStreetMap roads from the outset: a bundled Athens extract with 1,020 road segments. Automatic explorers, connected routes, speeds, fuel, map layers, and time control. The map uses the original TravelEmpire vehicle PNGs, with all original car SVGs and vehicle graphics restored.
- On-demand road region loading from OpenStreetMap via Overpass, with a small-area OpenStreetMap XML fallback. Zoom into a region and select **Load real roads**; Additional loads add real directed edges to the graph, up to 12 regional extracts per local prototype save.
- OSM roads use explicit shared node IDs, one-way directions, basic motor access tags, speed limits, bridges and tunnels. Turn restrictions and full conditional access are not implemented yet.
- Vehicle simulation is independent from map rendering and uses elapsed simulation time. It runs while the game tab is active, not as an always-online backend.
- Local browser saving/export only. Settings also supports importing regional OSM XML or Overpass-compatible JSON files without a live road API. Live base imagery, optional online search and OSM imports require third-party services; the bundled Athens road simulation is self-contained.
- Company, Finance and Research are planned future modules, not yet functional economic systems. The displayed starting balance is illustrative.

## Next milestones

1. Production road data pipeline using licensed OpenStreetMap extracts, versioned geographic packages and object storage (no Supabase).
2. Region-aware routing, boundary stitching, turn restrictions, graph memory budgets, and durable regional saves.
3. Traffic, dispatch, demand, company creation and economy.
4. Cloud persistence/simulation after validating the browser foundation.

Road data and basemap © OpenStreetMap contributors (ODbL data). The third-party map and road services used in this prototype are not intended as production game infrastructure. Do not rely on the game for real-world navigation.
