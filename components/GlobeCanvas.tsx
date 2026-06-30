"use client";

import { useEffect, useRef } from "react";
import * as Cesium from "cesium";
import * as satellite from "satellite.js";
import "cesium/Build/Cesium/Widgets/widgets.css";

import type { MapFeature, MapFocus, Tone } from "@/lib/types";

// Cesium loads Workers/Assets at runtime from this path (copied into public/cesium).
if (typeof window !== "undefined") {
  (window as unknown as { CESIUM_BASE_URL: string }).CESIUM_BASE_URL = "/cesium";
}

const ESRI_IMAGERY =
  "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer";

const KIND_COLOR: Record<string, Cesium.Color> = {
  place: Cesium.Color.fromCssColorString("#4ade80"),
  flights: Cesium.Color.fromCssColorString("#22d3ee"),
  ships: Cesium.Color.fromCssColorString("#60a5fa"),
  satellite: Cesium.Color.fromCssColorString("#cbd5e1"),
  earthquake: Cesium.Color.fromCssColorString("#fb923c"),
  wildfire: Cesium.Color.fromCssColorString("#ef4444"),
  disaster: Cesium.Color.fromCssColorString("#fbbf24"),
  traffic: Cesium.Color.fromCssColorString("#f87171"),
  construction: Cesium.Color.fromCssColorString("#f59e0b"),
};

const TONE_COLOR: Partial<Record<Tone, Cesium.Color>> = {
  good: Cesium.Color.fromCssColorString("#4ade80"),
  moderate: Cesium.Color.fromCssColorString("#fde047"),
  warn: Cesium.Color.fromCssColorString("#fb923c"),
  bad: Cesium.Color.fromCssColorString("#ef4444"),
};

function colorFor(f: Extract<MapFeature, { type: "point" }>): Cesium.Color {
  return (f.tone && TONE_COLOR[f.tone]) || KIND_COLOR[f.kind] || Cesium.Color.WHITE;
}

/** Great-circle forward geodesic: where you end up from (lat,lon) on a bearing. */
function destinationPoint(latDeg: number, lonDeg: number, bearingDeg: number, distKm: number) {
  const R = 6371;
  const d = distKm / R;
  const brng = (bearingDeg * Math.PI) / 180;
  const lat1 = (latDeg * Math.PI) / 180;
  const lon1 = (lonDeg * Math.PI) / 180;
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng),
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2),
    );
  return {
    lat: (lat2 * 180) / Math.PI,
    lon: (((lon2 * 180) / Math.PI + 540) % 360) - 180,
  };
}

// A small satellite glyph (body + two solar panels + antenna) drawn as an SVG
// data URI, so the markers read as satellites rather than dots/balloons.
const SAT_ICON =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <g stroke="#94a3b8" stroke-width="1" stroke-linejoin="round">
        <rect x="2.5" y="11.5" width="8" height="9" fill="#2563eb"/>
        <rect x="21.5" y="11.5" width="8" height="9" fill="#2563eb"/>
        <line x1="10.5" y1="16" x2="13" y2="16"/>
        <line x1="19" y1="16" x2="21.5" y2="16"/>
        <rect x="13" y="11" width="6" height="10" rx="1" fill="#e2e8f0"/>
        <line x1="16" y1="11" x2="16" y2="5.5"/>
      </g>
      <circle cx="16" cy="4.5" r="1.8" fill="#22d3ee"/>
    </svg>`,
  );

/**
 * Plot the real, currently-tracked satellites from CelesTrak and animate each
 * one at its true position using the SGP4 propagator (satellite.js) evaluated
 * at the live clock. Kept in a dedicated data source so the per-answer entity
 * clear never removes them. No synthetic orbits — every dot is a real object.
 */
async function loadLiveSatellites(
  viewer: Cesium.Viewer,
  onReady: (source: Cesium.CustomDataSource) => void,
  getVisible: () => boolean,
) {
  let records: { name: string; line1: string; line2: string }[] = [];
  try {
    const res = await fetch("/api/satellites");
    records = (await res.json()).satellites ?? [];
  } catch {
    return; // No satellites is fine; the globe still works.
  }
  if (viewer.isDestroyed() || records.length === 0) return;

  const source = new Cesium.CustomDataSource("live-satellites");
  viewer.dataSources.add(source);
  source.show = getVisible();
  onReady(source);

  for (const rec of records) {
    let satrec: satellite.SatRec;
    try {
      satrec = satellite.twoline2satrec(rec.line1, rec.line2);
    } catch {
      continue; // Skip any malformed TLE.
    }

    // Recompute at ~10 Hz (not every frame) — orbital motion is smooth at this
    // rate and SGP4 across ~120 satellites stays cheap.
    let cacheAt = 0;
    let cached: Cesium.Cartesian3 | undefined;

    source.entities.add({
      name: rec.name,
      description: `<p><strong>${rec.name}</strong></p><p>Live position propagated from CelesTrak TLE via SGP4.</p>`,
      position: new Cesium.CallbackPositionProperty(() => {
        const ms = Date.now();
        if (cached && ms - cacheAt < 100) return cached;
        cacheAt = ms;
        const now = new Date();
        const pv = satellite.propagate(satrec, now);
        const eci = pv?.position;
        if (!eci || typeof eci === "boolean") return cached;
        // ECI -> Earth-fixed (km) -> Cesium metres.
        const ecf = satellite.eciToEcf(eci, satellite.gstime(now));
        cached = new Cesium.Cartesian3(ecf.x * 1000, ecf.y * 1000, ecf.z * 1000);
        return cached;
      }, false),
      billboard: {
        image: SAT_ICON,
        width: 28,
        height: 28,
        // Grow when zoomed in, shrink (but stay visible) when zoomed out.
        scaleByDistance: new Cesium.NearFarScalar(1.0e6, 1.8, 5.0e7, 0.55),
      },
    });
  }
}

// A larger space-station glyph: central truss + two big solar wings, so the
// crewed stations read as stations rather than ordinary satellite dots.
const STATION_ICON =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
      <g stroke="#e2e8f0" stroke-width="1.2" stroke-linejoin="round">
        <rect x="1.5" y="13" width="11" height="14" rx="1" fill="#38bdf8"/>
        <rect x="27.5" y="13" width="11" height="14" rx="1" fill="#38bdf8"/>
        <line x1="12.5" y1="20" x2="16" y2="20"/>
        <line x1="24" y1="20" x2="27.5" y2="20"/>
        <rect x="16" y="15.5" width="8" height="9" rx="1.5" fill="#f1f5f9"/>
        <line x1="20" y1="15.5" x2="20" y2="9"/>
        <line x1="20" y1="24.5" x2="20" y2="31"/>
      </g>
      <circle cx="20" cy="7.5" r="2.2" fill="#facc15"/>
    </svg>`,
  );

/**
 * Plot every crewed space station currently in orbit (ISS, Tiangong) from live
 * CelesTrak elements, animated at its true position via SGP4. Kept in its own
 * data source with an always-on label so it survives the per-answer entity
 * clear and stays recognisable from any zoom.
 */
async function loadSpaceStations(
  viewer: Cesium.Viewer,
  onReady: (source: Cesium.CustomDataSource) => void,
  getVisible: () => boolean,
) {
  let stations: { name: string; label: string; operator: string; line1: string; line2: string }[] = [];
  try {
    const res = await fetch("/api/space-stations");
    stations = (await res.json()).stations ?? [];
  } catch {
    return; // Stations are a bonus layer; the globe works without them.
  }
  if (viewer.isDestroyed() || stations.length === 0) return;

  const source = new Cesium.CustomDataSource("space-stations");
  viewer.dataSources.add(source);
  source.show = getVisible();
  onReady(source);

  for (const st of stations) {
    let satrec: satellite.SatRec;
    try {
      satrec = satellite.twoline2satrec(st.line1, st.line2);
    } catch {
      continue;
    }

    let cacheAt = 0;
    let cached: Cesium.Cartesian3 | undefined;
    const positionOf = () => {
      const ms = Date.now();
      if (cached && ms - cacheAt < 100) return cached;
      cacheAt = ms;
      const now = new Date();
      const pv = satellite.propagate(satrec, now);
      const eci = pv?.position;
      if (!eci || typeof eci === "boolean") return cached;
      const ecf = satellite.eciToEcf(eci, satellite.gstime(now));
      cached = new Cesium.Cartesian3(ecf.x * 1000, ecf.y * 1000, ecf.z * 1000);
      return cached;
    };

    source.entities.add({
      name: st.label,
      description: `<p><strong>${st.label}</strong></p><p>${st.operator}</p><p>Live position propagated from CelesTrak TLE via SGP4.</p>`,
      position: new Cesium.CallbackPositionProperty(positionOf, false),
      billboard: {
        image: STATION_ICON,
        width: 40,
        height: 40,
        scaleByDistance: new Cesium.NearFarScalar(1.0e6, 1.7, 6.0e7, 0.7),
      },
      label: {
        text: st.label.split(" — ")[0],
        font: "600 13px Inter, sans-serif",
        fillColor: Cesium.Color.WHITE,
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString("#0a0e14").withAlpha(0.75),
        backgroundPadding: new Cesium.Cartesian2(6, 3),
        pixelOffset: new Cesium.Cartesian2(0, -26),
        scaleByDistance: new Cesium.NearFarScalar(1.0e6, 1.0, 6.0e7, 0.6),
      },
    });
  }
}

/**
 * Detect the visitor's region from their IP and ring it on the globe: a steady
 * glow circle plus an expanding pulse, then ease the camera over to look at it.
 * Own data source, added once on load — never cleared by per-answer updates.
 */
async function loadHomeRing(viewer: Cesium.Viewer, shouldFly: boolean) {
  let geo: { latitude?: number; longitude?: number; country?: string; city?: string } | null = null;
  try {
    geo = await (await fetch("/api/whereami")).json();
  } catch {
    return; // No location is fine — the globe just keeps its default view.
  }
  if (viewer.isDestroyed() || !geo || geo.latitude == null || geo.longitude == null) return;

  const { latitude: lat, longitude: lon } = geo;
  const place = [geo.city, geo.country].filter(Boolean).join(", ");
  const accent = Cesium.Color.fromCssColorString("#38bdf8");

  const source = new Cesium.CustomDataSource("home-ring");
  viewer.dataSources.add(source);

  // Build a circle of [lon,lat] points around the location at a given radius.
  const circle = (radiusKm: number): number[] => {
    const pts: number[] = [];
    for (let b = 0; b <= 360; b += 6) {
      const p = destinationPoint(lat, lon, b, radiusKm);
      pts.push(p.lon, p.lat);
    }
    return pts;
  };

  // Steady glow ring marking the area.
  source.entities.add({
    name: place || "You are here",
    polyline: {
      positions: Cesium.Cartesian3.fromDegreesArray(circle(550)),
      width: 3,
      material: new Cesium.PolylineGlowMaterialProperty({
        glowPower: 0.3,
        color: accent.withAlpha(0.9),
      }),
      clampToGround: true,
    },
  });

  // Expanding, fading pulse ring (loops every ~3.5s).
  const PERIOD = 3500;
  const start = Date.now();
  const phase = () => ((Date.now() - start) % PERIOD) / PERIOD; // 0 → 1
  source.entities.add({
    polyline: {
      positions: new Cesium.CallbackProperty(
        () => Cesium.Cartesian3.fromDegreesArray(circle(120 + phase() * 900)),
        false,
      ),
      width: 2,
      material: new Cesium.PolylineGlowMaterialProperty({
        glowPower: 0.25,
        color: new Cesium.CallbackProperty(
          () => accent.withAlpha(0.7 * (1 - phase())),
          false,
        ) as unknown as Cesium.Color,
      }),
      // Not ground-clamped: the positions change every frame, and re-batching a
      // ground polyline that often is costly. At height 0 it hugs the surface.
      clampToGround: false,
    },
  });

  // Centre label for the detected region.
  if (place) {
    source.entities.add({
      position: Cesium.Cartesian3.fromDegrees(lon, lat),
      label: {
        text: place,
        font: "600 13px Inter, sans-serif",
        fillColor: Cesium.Color.WHITE,
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString("#0a0e14").withAlpha(0.7),
        backgroundPadding: new Cesium.Cartesian2(7, 4),
        pixelOffset: new Cesium.Cartesian2(0, -10),
        scaleByDistance: new Cesium.NearFarScalar(5.0e5, 1.0, 1.2e7, 0.0),
      },
    });
  }

  // Ease the camera over to frame the visitor's region, unless an answer is
  // already driving the camera (e.g. a shared /r/<id> link).
  if (shouldFly) {
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(lon, lat, 7_000_000),
      duration: 3.0,
    });
  }
}

interface LiveFlight {
  callsign: string;
  lat: number;
  lon: number;
  altM: number;
  speedKmh: number;
  headingDeg: number;
}

// Top-down aircraft silhouette (points "up" = north before rotation).
const PLANE_ICON =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
      <path d="M12 1.5 L13.4 11 L22 15.5 L22 17.5 L13.4 15 L13.4 20.5 L16 22.5 L16 23.5 L12 22 L8 23.5 L8 22.5 L10.6 20.5 L10.6 15 L2 17.5 L2 15.5 L10.6 11 Z"
        fill="#22d3ee" stroke="#0a0e14" stroke-width="0.6" stroke-linejoin="round"/>
    </svg>`,
  );

/**
 * Always-on live aircraft from OpenSky's global ADS-B feed. Each plane
 * dead-reckons along its real heading/speed between periodic refreshes, so it
 * moves continuously without polling the feed hard. Own data source so the
 * per-answer entity clear leaves it untouched.
 */
function startLivePlanes(
  viewer: Cesium.Viewer,
  onReady: (source: Cesium.CustomDataSource) => void,
  getVisible: () => boolean,
  getExcluded?: () => Set<string>,
): () => void {
  const source = new Cesium.CustomDataSource("live-planes");
  viewer.dataSources.add(source);
  source.show = getVisible();
  onReady(source);

  // Only fetch aircraft inside the current view, so we don't plot planes over
  // continents you aren't looking at. Returns null when the camera can't frame
  // a ground rectangle (e.g. looking off the edge of the globe).
  const viewBbox = () => {
    const rect = viewer.camera.computeViewRectangle(viewer.scene.globe.ellipsoid);
    if (!rect) return null;
    const west = Cesium.Math.toDegrees(rect.west);
    const east = Cesium.Math.toDegrees(rect.east);
    const south = Cesium.Math.toDegrees(rect.south);
    const north = Cesium.Math.toDegrees(rect.north);
    if (east <= west) return null; // crosses the antimeridian — skip the bbox
    return { lomin: `${west}`, lomax: `${east}`, lamin: `${south}`, lamax: `${north}` };
  };

  const refresh = async () => {
    // Don't poll a backgrounded tab — it just burns the OpenSky budget for a
    // view nobody is looking at.
    if (typeof document !== "undefined" && document.hidden) return;
    const bbox = viewBbox();
    const qs = bbox ? "?" + new URLSearchParams(bbox).toString() : "";
    let flights: LiveFlight[] = [];
    try {
      const res = await fetch(`/api/flights-live${qs}`);
      // On a rate-limit/back-off (502) the body is valid JSON with an empty
      // flights list — keep the planes already on the globe instead of wiping
      // them, since the next good fetch may be minutes (or hours) away.
      if (!res.ok) return;
      flights = (await res.json()).flights ?? [];
    } catch {
      return;
    }
    if (viewer.isDestroyed()) return;

    source.entities.removeAll();
    const startMs = Date.now();
    // Skip aircraft already pinned as a search result (e.g. a tracked flight),
    // so the same plane isn't drawn twice and drifting out of sync.
    const excluded = typeof getExcluded === "function" ? getExcluded() : new Set<string>();
    for (const f of flights) {
      if (excluded.has(f.callsign.toUpperCase())) continue;
      source.entities.add({
        name: f.callsign,
        description: `<p><strong>${f.callsign}</strong></p><p>${Math.round(f.speedKmh)} km/h · ${Math.round(f.altM)} m · live ADS-B (OpenSky)</p>`,
        position: new Cesium.CallbackPositionProperty(() => {
          const hrs = (Date.now() - startMs) / 3_600_000;
          const p = destinationPoint(f.lat, f.lon, f.headingDeg, f.speedKmh * hrs);
          return Cesium.Cartesian3.fromDegrees(p.lon, p.lat, f.altM);
        }, false),
        // Note: no disableDepthTestDistance here on purpose — we WANT the globe
        // to depth-occlude aircraft on its far side, so you only see planes
        // over the hemisphere you're actually looking at.
        billboard: {
          image: PLANE_ICON,
          width: 32,
          height: 32,
          rotation: Cesium.Math.toRadians(-f.headingDeg),
          // Grow when zoomed in, shrink (but stay visible) when zoomed out.
          scaleByDistance: new Cesium.NearFarScalar(1.0e5, 1.8, 1.0e7, 0.5),
        },
      });
    }
  };

  // Reload for the new area once the camera settles, and keep the current view
  // fresh on a gentle cadence in between. The server coalesces/caches these, so
  // a longer interval plus a slower settle debounce keeps OpenSky usage low
  // without the globe feeling stale.
  let moveTimer: ReturnType<typeof setTimeout> | undefined;
  const onMoveEnd = () => {
    clearTimeout(moveTimer);
    moveTimer = setTimeout(refresh, 800);
  };
  viewer.camera.moveEnd.addEventListener(onMoveEnd);

  // Catch up immediately when the user returns to a previously-hidden tab.
  const onVisible = () => {
    if (!document.hidden) void refresh();
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisible);
  }

  void refresh();
  const timer = setInterval(refresh, 30_000);

  return () => {
    clearInterval(timer);
    clearTimeout(moveTimer);
    viewer.camera.moveEnd.removeEventListener(onMoveEnd);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisible);
    }
  };
}

export interface LiveLayers {
  planes: boolean;
  satellites: boolean;
  stations: boolean;
}

export function GlobeCanvas({
  features,
  focus,
  nonce,
  layers,
}: {
  features: MapFeature[];
  focus: MapFocus | null;
  nonce: number;
  layers: LiveLayers;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const satSourceRef = useRef<Cesium.CustomDataSource | null>(null);
  const planeSourceRef = useRef<Cesium.CustomDataSource | null>(null);
  const stationSourceRef = useRef<Cesium.CustomDataSource | null>(null);

  // Keep the latest toggle values readable from the once-only viewer effect.
  const planesOnRef = useRef(layers.planes);
  const satsOnRef = useRef(layers.satellites);
  const stationsOnRef = useRef(layers.stations);
  planesOnRef.current = layers.planes;
  satsOnRef.current = layers.satellites;
  stationsOnRef.current = layers.stations;

  // Callsigns of flights already pinned as search results — the ambient plane
  // layer skips these so a tracked flight isn't also drawn (and drifting) as a
  // generic plane. Kept in a ref so the once-only viewer effect reads it live.
  const excludedCallsignsRef = useRef<Set<string>>(new Set());
  excludedCallsignsRef.current = new Set(
    features
      .filter((f): f is Extract<MapFeature, { type: "point" }> => f.type === "point" && f.kind === "flights")
      .map((f) => f.label.toUpperCase()),
  );

  // Create the viewer once.
  useEffect(() => {
    if (!containerRef.current || viewerRef.current) return;

    const ionToken = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN;
    if (ionToken) Cesium.Ion.defaultAccessToken = ionToken;

    const viewer = new Cesium.Viewer(containerRef.current, {
      baseLayer: false,
      animation: false,
      timeline: false,
      fullscreenButton: false,
      geocoder: false,
      homeButton: false,
      navigationHelpButton: false,
      sceneModePicker: false,
      baseLayerPicker: false,
      selectionIndicator: true,
      infoBox: true,
    });
    viewerRef.current = viewer;

    // Cosmetic: hide the default Cesium logo overlay, dim the atmosphere nicely.
    viewer.cesiumWidget.creditContainer.setAttribute("style", "display:none");
    viewer.scene.globe.enableLighting = true;
    if (viewer.scene.skyAtmosphere) viewer.scene.skyAtmosphere.show = true;

    // Standard-feeling zoom. Browsers deliver trackpad two-finger scroll as
    // `wheel` and pinch as ctrl+`wheel`; Cesium's built-in wheel zoom handles
    // these inconsistently (pinch feels inverted/dead). So we own the gesture:
    // remove WHEEL from Cesium's zoom triggers (keeping PINCH for touchscreens
    // and right-drag for mouse) and zoom the camera ourselves, matching every
    // map app — pinch-out / scroll-up = zoom in, pinch-in / scroll-down = out.
    const controller = viewer.scene.screenSpaceCameraController;
    controller.zoomEventTypes = [
      Cesium.CameraEventType.RIGHT_DRAG,
      Cesium.CameraEventType.PINCH,
    ];

    const canvas = viewer.canvas;
    const MIN_HEIGHT = 80; // metres above the surface; don't zoom through it
    const onWheel = (e: WheelEvent) => {
      // Stop the browser from page-zooming on pinch / scrolling the page.
      e.preventDefault();
      const camera = viewer.camera;
      const height = camera.positionCartographic.height;
      // Pinch (ctrlKey) sends small deltas; notch/scroll sends larger ones.
      // Scale the step to altitude so it feels even from orbit to street level.
      const intensity = e.ctrlKey ? 0.01 : 0.0016;
      const step = height * Math.min(Math.abs(e.deltaY) * intensity, 0.5);
      if (e.deltaY < 0) {
        camera.zoomIn(Math.min(step, Math.max(height - MIN_HEIGHT, 0)));
      } else {
        camera.zoomOut(step);
      }
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });

    // Keyless satellite basemap (Esri World Imagery). These callbacks may resolve
    // after the viewer is torn down (React Strict Mode mounts twice in dev), so
    // guard against the *captured* viewer being destroyed — not viewerRef, which
    // by then points at a different viewer.
    Cesium.ArcGisMapServerImageryProvider.fromUrl(ESRI_IMAGERY)
      .then((provider) => {
        if (!viewer.isDestroyed()) viewer.imageryLayers.addImageryProvider(provider);
      })
      .catch(() => {
        // Fallback to OpenStreetMap if Esri is unreachable.
        if (viewer.isDestroyed()) return;
        viewer.imageryLayers.addImageryProvider(
          new Cesium.OpenStreetMapImageryProvider({
            url: "https://tile.openstreetmap.org/",
          }),
        );
      });

    // Optional photorealistic terrain when an Ion token is provided.
    if (ionToken) {
      Cesium.createWorldTerrainAsync()
        .then((t) => {
          if (!viewer.isDestroyed()) viewer.terrainProvider = t;
        })
        .catch(() => undefined);
    }

    // Gentle starting view of the whole Earth.
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(10, 25, 24_000_000),
    });

    // Always-on, real satellites tracked live from CelesTrak orbital data.
    void loadLiveSatellites(
      viewer,
      (s) => (satSourceRef.current = s),
      () => satsOnRef.current,
    );

    // Every crewed space station currently in orbit (ISS, Tiangong), labelled.
    void loadSpaceStations(
      viewer,
      (s) => (stationSourceRef.current = s),
      () => stationsOnRef.current,
    );

    // Detect the visitor's region and ring it; only steer the camera there when
    // no answer is already in play (a shared /r link arrives with features).
    void loadHomeRing(viewer, features.length === 0);

    // Always-on live aircraft from OpenSky's global ADS-B feed.
    const stopPlanes = startLivePlanes(
      viewer,
      (s) => (planeSourceRef.current = s),
      () => planesOnRef.current,
      () => excludedCallsignsRef.current,
    );

    return () => {
      stopPlanes();
      canvas.removeEventListener("wheel", onWheel);
      satSourceRef.current = null;
      planeSourceRef.current = null;
      viewer.destroy();
      viewerRef.current = null;
    };
    // Mount-once: reads the initial `features` only to decide the home fly-to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Toggle live layers on/off without rebuilding them.
  useEffect(() => {
    if (satSourceRef.current) satSourceRef.current.show = layers.satellites;
  }, [layers.satellites]);
  useEffect(() => {
    if (planeSourceRef.current) planeSourceRef.current.show = layers.planes;
  }, [layers.planes]);
  useEffect(() => {
    if (stationSourceRef.current) stationSourceRef.current.show = layers.stations;
  }, [layers.stations]);

  // When a new answer pins flights, drop any ambient plane with the same
  // callsign right away so the duplicate disappears without waiting for the
  // next ambient refresh.
  useEffect(() => {
    const source = planeSourceRef.current;
    if (!source) return;
    const excluded = excludedCallsignsRef.current;
    if (excluded.size === 0) return;
    for (const e of [...source.entities.values]) {
      if (e.name && excluded.has(e.name.toUpperCase())) source.entities.remove(e);
    }
  }, [nonce]);

  // Render features + fly to them whenever a new answer arrives.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    viewer.entities.removeAll();

    // A single answer can include the same logical id more than once (e.g. two
    // compare_change calls both emit "compare-after"). Cesium throws on a
    // duplicate id, so guarantee uniqueness here instead of crashing the globe.
    const usedIds = new Set<string>();
    const uniqueId = (id: string) => {
      let candidate = id;
      let i = 2;
      while (usedIds.has(candidate)) candidate = `${id}-${i++}`;
      usedIds.add(candidate);
      return candidate;
    };

    for (const f of features) {
      if (f.type === "line") {
        const positions = Cesium.Cartesian3.fromDegreesArray(
          f.path.flat(),
        );
        viewer.entities.add({
          id: uniqueId(f.id),
          name: f.label,
          polyline: {
            positions,
            width: 3,
            material: new Cesium.PolylineGlowMaterialProperty({
              glowPower: 0.25,
              color: Cesium.Color.fromCssColorString("#38bdf8").withAlpha(0.9),
            }),
            clampToGround: false,
          },
        });
        continue;
      }
      if (f.type === "overlay") {
        viewer.entities.add({
          id: uniqueId(f.id),
          name: f.label,
          rectangle: {
            coordinates: Cesium.Rectangle.fromDegrees(f.west, f.south, f.east, f.north),
            material: new Cesium.ImageMaterialProperty({
              image: f.imageUrl,
              transparent: true,
            }),
          },
        });
        continue;
      }

      const color = colorFor(f);
      const hasHeight = f.height != null && f.height > 0;
      const size = f.magnitude != null ? 8 + f.magnitude * 3 : f.kind === "place" ? 14 : 10;

      // Dead-reckon live motion: aircraft/ships that report speed + heading
      // glide along their real course from the moment we plotted them, so the
      // globe feels alive between data refreshes. Everything else stays put.
      const moving = f.speedKmh != null && f.speedKmh > 0 && f.headingDeg != null;
      const startMs = Date.now();
      const liveLngLat = () => {
        const hrs = (Date.now() - startMs) / 3_600_000;
        return destinationPoint(f.lat, f.lon, f.headingDeg as number, (f.speedKmh as number) * hrs);
      };

      const position = moving
        ? new Cesium.CallbackPositionProperty(() => {
            const p = liveLngLat();
            return Cesium.Cartesian3.fromDegrees(p.lon, p.lat, f.height ?? 0);
          }, false)
        : Cesium.Cartesian3.fromDegrees(f.lon, f.lat, f.height ?? 0);

      const dropPositions = moving
        ? new Cesium.CallbackProperty(() => {
            const p = liveLngLat();
            return [
              Cesium.Cartesian3.fromDegrees(p.lon, p.lat, 0),
              Cesium.Cartesian3.fromDegrees(p.lon, p.lat, f.height as number),
            ];
          }, false)
        : [
            Cesium.Cartesian3.fromDegrees(f.lon, f.lat, 0),
            Cesium.Cartesian3.fromDegrees(f.lon, f.lat, f.height as number),
          ];

      // Flights use the plane glyph (matching the ambient layer); everything
      // else stays a coloured dot.
      const isPlane = f.kind === "flights";

      viewer.entities.add({
        id: uniqueId(f.id),
        name: f.label,
        description: `<p>${f.description ?? f.label}</p>`,
        position,
        point: isPlane
          ? undefined
          : {
              pixelSize: size,
              color,
              outlineColor: Cesium.Color.BLACK.withAlpha(0.5),
              outlineWidth: 1.5,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
        billboard: isPlane
          ? {
              image: PLANE_ICON,
              width: 34,
              height: 34,
              rotation:
                f.headingDeg != null ? Cesium.Math.toRadians(-f.headingDeg) : 0,
              scaleByDistance: new Cesium.NearFarScalar(1.0e5, 1.8, 1.0e7, 0.5),
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            }
          : undefined,
        label: {
          text: f.label,
          font: "600 12px Inter, sans-serif",
          fillColor: Cesium.Color.WHITE,
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString("#0a0e14").withAlpha(0.7),
          backgroundPadding: new Cesium.Cartesian2(6, 3),
          pixelOffset: new Cesium.Cartesian2(0, -18),
          scaleByDistance: new Cesium.NearFarScalar(1.0e2, 1.0, 5.0e6, 0.0),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        // Drop-line from cruising aircraft to the ground for depth cues.
        polyline: hasHeight
          ? {
              positions: dropPositions,
              width: 1,
              material: color.withAlpha(0.35),
            }
          : undefined,
      });
    }

    // Fly the camera to frame the new data.
    const flyTargets = viewer.entities.values;
    if (flyTargets.length > 0) {
      viewer
        .flyTo(flyTargets, {
          duration: 2.2,
          offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-45), 0),
        })
        .catch(() => undefined);
    } else if (focus) {
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(focus.lon, focus.lat, 300_000),
        duration: 2.0,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce]);

  return <div ref={containerRef} className="absolute inset-0 h-full w-full" />;
}
