import { fetchJSON } from "@/lib/http";

export interface AirQualitySnapshot {
  time: string;
  /** US EPA AQI (0-500). */
  usAqi: number | null;
  /** European AQI (0-100+). */
  europeanAqi: number | null;
  pm25: number | null;
  pm10: number | null;
  no2: number | null;
  o3: number | null;
  so2: number | null;
  co: number | null;
  /** UV index (0-11+). */
  uvIndex: number | null;
  category: string;
}

interface OpenMeteoAir {
  current: {
    time: string;
    us_aqi: number | null;
    european_aqi: number | null;
    pm2_5: number | null;
    pm10: number | null;
    nitrogen_dioxide: number | null;
    ozone: number | null;
    sulphur_dioxide: number | null;
    carbon_monoxide: number | null;
    uv_index: number | null;
  };
}

/** US EPA AQI band -> label. */
export function aqiCategory(usAqi: number | null): string {
  if (usAqi == null) return "Unknown";
  if (usAqi <= 50) return "Good";
  if (usAqi <= 100) return "Moderate";
  if (usAqi <= 150) return "Unhealthy for sensitive groups";
  if (usAqi <= 200) return "Unhealthy";
  if (usAqi <= 300) return "Very unhealthy";
  return "Hazardous";
}

export async function getAirQuality(
  latitude: number,
  longitude: number,
): Promise<AirQualitySnapshot> {
  const url =
    "https://air-quality-api.open-meteo.com/v1/air-quality?" +
    new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: [
        "us_aqi",
        "european_aqi",
        "pm2_5",
        "pm10",
        "nitrogen_dioxide",
        "ozone",
        "sulphur_dioxide",
        "carbon_monoxide",
        "uv_index",
      ].join(","),
      timezone: "auto",
    });

  const data = await fetchJSON<OpenMeteoAir>(url);
  const c = data.current;

  return {
    time: c.time,
    usAqi: c.us_aqi,
    europeanAqi: c.european_aqi,
    pm25: c.pm2_5,
    pm10: c.pm10,
    no2: c.nitrogen_dioxide,
    o3: c.ozone,
    so2: c.sulphur_dioxide,
    co: c.carbon_monoxide,
    uvIndex: c.uv_index,
    category: aqiCategory(c.us_aqi),
  };
}
