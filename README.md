# 🌍 PhysicalWorld

**Google the physical world.** Type a natural-language question about any place on
Earth and get a real-time, Claude-interpreted answer drawn from live satellite
imagery, weather, and air-quality data.

> _"Is it a good day for a run in Seoul right now?"_ →
> Claude geocodes Seoul, pulls current weather + AQI + UV, weighs them, and gives
> you a verdict with the numbers behind it.

## Stack

The architecture mirrors how production web apps are built:

- **CesiumJS 3D globe** — a fullscreen interactive WebGL globe (keyless Esri
  satellite imagery; optional Cesium Ion token adds photorealistic terrain).
  Every answer returns geo features that the globe **flies to** and renders as
  live pins (flights, ships, quakes, fires, events…) or draped satellite
  overlays (true-colour, NDVI, change comparison), with the answer card floating
  on top.
- **Next.js 14 (App Router) + TypeScript** — server components for the shell, a
  client island for the interactive globe.
- **API route as orchestrator** (`app/api/ask`) — validates input with **Zod**,
  runs the agent, returns structured JSON.
- **Agentic Claude loop** (`lib/agent.ts`) — Claude is given the full toolset and
  decides which live sources to consult per question, calling several in
  parallel, then synthesizes the answer.
- **Layer registry** (`lib/layers/*`) — every data source is a self-contained
  module bundling its Claude tool definition, fetch logic, and UI card. Adding a
  source is one line in `registry.ts` plus its module. This is what makes a dozen
  layers manageable.
- **Tailwind CSS** for the UI.

```
app/
  api/ask/route.ts     # orchestration endpoint (Zod-validated)
  page.tsx             # landing + console (server component)
components/
  Explorer.tsx         # client shell: globe + floating search + answer card
  GlobeCanvas.tsx      # CesiumJS globe: fly-to, pins, image overlays
  DataCards.tsx        # renders metric / list / image cards
scripts/
  copy-cesium.mjs      # copies Cesium runtime assets to public/cesium (pre dev/build)
lib/
  agent.ts             # Claude tool-use loop, registry-driven
  geo.ts               # haversine, distance/bearing helpers
  http.ts              # fetch w/ timeout
  types.ts             # shared domain types
  layers/
    registry.ts        # assembles all layers -> tools + dispatch
    core.ts            # geocode, weather, air quality, satellite
    motion.ts          # flights, ships, traffic
    space.ts           # satellites overhead, track a satellite/station
    earth.ts           # vegetation/NDVI, earthquakes, disasters, wildfires, construction
    change.ts          # historical before/after comparison
  providers/           # low-level API clients (weather, air, geocode, GIBS)
```

## Live data layers

| Layer | Source | Key? |
| --- | --- | :-: |
| Place / geocoding | Open-Meteo Geocoding | — |
| Weather + 3-day forecast | Open-Meteo | — |
| Air quality / UV | Open-Meteo (CAMS) | — |
| Satellite true-colour | NASA GIBS / MODIS | — |
| Vegetation / crop health (NDVI) | NASA GIBS / MODIS | — |
| Live flights overhead | OpenSky Network | — |
| Satellites overhead / track a satellite | CelesTrak (SGP4) | — |
| Space stations (ISS, Tiangong) | CelesTrak (SGP4) | — |
| Visitor-location ring | IP geolocation (ipwho.is) | — |
| Earthquakes | USGS | — |
| Disasters & floods | NASA EONET | — |
| Wildfires | NASA EONET (+ FIRMS hotspots) | optional |
| Construction zones | OpenStreetMap (Overpass) | — |
| Historical change (before/after) | NASA GIBS dated imagery | — |
| Road traffic congestion | TomTom | optional |
| Ship / vessel positions (AIS) | AISStream | optional |

Everything works **keyless** except traffic, ships, and FIRMS hotspot counts,
which need a free key and degrade gracefully when unset (the answer says so and
uses whatever else is available). Only **Claude** is strictly required.

See `.env.example` for the optional keys.

## Run it

```bash
npm install
echo "ANTHROPIC_API_KEY=sk-ant-..." > .env.local
npm run dev          # http://localhost:3000
```

Other scripts: `npm run build`, `npm start`, `npm run typecheck`.
