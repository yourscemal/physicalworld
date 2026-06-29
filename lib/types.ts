/**
 * Shared domain types for the orchestration layer.
 *
 * The API route geocodes a place, then runs an agentic Claude loop whose tools
 * pull from live data providers (Open-Meteo weather + air quality, NASA GIBS
 * satellite imagery). Claude synthesizes a natural-language answer plus a set of
 * structured "data cards" the UI renders.
 */

export interface GeoLocation {
  name: string;
  /** Full human-readable label, e.g. "Reykjavík, Capital Region, Iceland". */
  label: string;
  latitude: number;
  longitude: number;
  country?: string;
  admin1?: string;
  timezone?: string;
  /** Elevation in metres, when known. */
  elevation?: number;
}

export type CardKind =
  | "place"
  | "weather"
  | "air"
  | "satellite"
  | "flights"
  | "airspace"
  | "ships"
  | "traffic"
  | "vegetation"
  | "earthquake"
  | "disaster"
  | "wildfire"
  | "construction"
  | "compare"
  | "route"
  | "insight";

export type Tone = "good" | "moderate" | "warn" | "bad" | "neutral";

/** A single key/value metric rendered inside a card. */
export interface Metric {
  label: string;
  value: string;
  /** Optional qualitative status used for colour coding. */
  tone?: Tone;
  hint?: string;
}

/** A row in a list-style card (flights, earthquakes, disasters…). */
export interface CardItem {
  label: string;
  value?: string;
  sub?: string;
  tone?: Tone;
}

/** A captioned image, used by comparison cards (before/after). */
export interface CardImage {
  url: string;
  caption: string;
}

export interface DataCard {
  kind: CardKind;
  title: string;
  subtitle?: string;
  metrics?: Metric[];
  /** List rows for collection-style layers. */
  items?: CardItem[];
  /** For satellite/vegetation cards: a single fetchable image URL. */
  imageUrl?: string;
  /** For comparison cards: two or more captioned images. */
  images?: CardImage[];
  /** Free-form note shown under the body. */
  note?: string;
  /** Provider this card's data came from — rendered as a ✓ evidence stamp. */
  source?: string;
  /** ISO timestamp this data was fetched, shown as an "observed at" stamp. */
  observedAt?: string;
}

/** A pin plotted on the globe (aircraft, ship, quake, fire, event…). */
export interface MapPoint {
  type: "point";
  id: string;
  kind: CardKind;
  lat: number;
  lon: number;
  /** Height above ground in metres (e.g. aircraft altitude). */
  height?: number;
  label: string;
  description?: string;
  /** For earthquakes — scales the pin. */
  magnitude?: number;
  tone?: Tone;
  /** Ground speed in km/h — lets the globe dead-reckon live motion. */
  speedKmh?: number;
  /** Heading / course over ground in degrees (0 = N, 90 = E). */
  headingDeg?: number;
}

/** A satellite image draped over a ground rectangle on the globe. */
export interface MapOverlay {
  type: "overlay";
  id: string;
  kind: CardKind;
  west: number;
  south: number;
  east: number;
  north: number;
  imageUrl: string;
  label: string;
}

/** A poly-line drawn on the globe — e.g. a great-circle route between places. */
export interface MapLine {
  type: "line";
  id: string;
  kind: CardKind;
  /** Ordered [lon, lat] vertices the globe connects (clamped to the surface). */
  path: [number, number][];
  label: string;
  tone?: Tone;
}

export type MapFeature = MapPoint | MapOverlay | MapLine;

/** Where the camera should fly when an answer comes back. */
export interface MapFocus {
  lat: number;
  lon: number;
  label: string;
}

/** What the /api/ask endpoint returns to the client. */
export interface AskResult {
  /** Stable id for the persisted run, used to build a shareable /r/<id> link. */
  id?: string;
  question: string;
  location: GeoLocation | null;
  /** Every place anchored during the run (≥2 for cross-location/route answers). */
  locations?: GeoLocation[];
  /** Claude's synthesized natural-language answer (markdown-ish plain text). */
  answer: string;
  cards: DataCard[];
  /** Geo features for the globe to render. */
  features: MapFeature[];
  /** Camera target (resolved location), if any. */
  focus: MapFocus | null;
  /** Names of the live sources actually consulted, for attribution. */
  sources: string[];
  /** ISO timestamp the answer was produced. */
  observedAt: string;
}

export interface AskError {
  error: string;
}
