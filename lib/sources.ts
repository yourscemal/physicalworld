/**
 * Map a provider's full attribution string (e.g. "Open-Meteo Air Quality
 * (CAMS)") to a short brand name for display (e.g. "Open-Meteo"). The full
 * string stays in the data for tooltips/verification; this is purely cosmetic.
 */
const BRAND_RULES: [test: RegExp, brand: string][] = [
  [/open-?meteo/i, "Open-Meteo"],
  [/nasa|gibs|modis|eonet|firms/i, "NASA"],
  [/usgs/i, "USGS"],
  [/opensky/i, "OpenSky"],
  [/aisstream/i, "AISStream"],
  [/tomtom/i, "TomTom"],
  [/openstreetmap|overpass/i, "OpenStreetMap"],
];

export function brandName(source: string): string {
  for (const [test, brand] of BRAND_RULES) {
    if (test.test(source)) return brand;
  }
  // Fall back to the first segment before a separator.
  return source.split(/[/(]/)[0].trim();
}
