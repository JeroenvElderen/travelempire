# TravelEmpire — original game, local saves

The original TravelEmpire application, map integration, artwork, fleet simulation and rules are restored from `archive/travelempire-v1`. No gameplay data is sent to a database. Company, fleet, finances, settings and other saved state use the existing browser-local save keys. Exploration and large local records use IndexedDB. Browser storage is tied to the site origin and browser profile; clearing site data removes those saves. The original save keys are intentionally unchanged.

## Run or deploy

```sh
npm ci
npm run dev
npm run build
npm test
```

Set `VITE_MAPTILER_KEY` in the build environment for the original MapTiler map, search and geocoding. The original Cloudflare Workers static asset configuration is retained. No server, Supabase project, authentication service or database binding is needed.

## Real roads and optional world datasets

Map imagery and routable roads are separate. The old road/POI/mobility/ferry data files were stored outside Git and are not present in the archive. Existing compressed road caches and desktop parsed caches are reused locally where available. A real OpenStreetMap Athens extract (1,012 drivable segments) is bundled. When a selected headquarters has no nearby loaded roads, the game attempts one bounded OpenStreetMap regional extract, caches it on-device, and uses the original graph and simulation. The public APIs may be unavailable or rate-limited; they are not used for automatic nationwide downloads. No fabricated road grid is bundled.

For full nationwide exploration and original services, restore the compatible geographic packages from a backup or regenerate them from OSM extracts. Serve them as **read-only public static files**, either with the app or using an optional static file host configured through `VITE_WORLD_DATA_BASE_URL`. This is not a game-state server. Serve gzip packages as raw gzip bytes, not HTTP gzip content-encoded JSONL. Configure CORS for remote assets.

Data layout:
- `roads/tiles-manifest.json` (format `travelempire-road-tiles-v2-levels`, tileSize 0.1) plus `roads/tiles/<file>.jsonl.gz`. The bundled historical manifest is a cache-recovery index, not a claim that the listed packages are included. For fully bundled road packages, put the actual inventory in `roads/local-tiles-manifest.json`.
- `mobility/tiles-manifest.json` (format `travelempire-mobility-v1`) plus `mobility/tiles/<file>.jsonl.gz`.
- `stations/manifest.json`, `rest-stops/manifest.json`, `collector-suppliers/manifest.json`, with their `tiles/<key>.json`.
- `ferries/GRC.json`.

Missing POI, ferry and mobility packages remain unavailable rather than being fabricated. Original vehicle rules and ferry/mobility subsystems are retained. The archived branch contains the historical data pipeline and database-dependent deployment documentation; those paths are not part of local-only gameplay.

Map and road data © OpenStreetMap contributors, ODbL 1.0: https://www.openstreetmap.org/copyright
