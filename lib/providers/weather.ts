import { fetchJSON } from "@/lib/http";

export interface WeatherSnapshot {
  time: string;
  temperatureC: number;
  apparentC: number;
  humidity: number;
  precipitationMm: number;
  windKph: number;
  windGustKph: number;
  windDirDeg: number;
  cloudCover: number;
  isDay: boolean;
  weatherCode: number;
  conditionText: string;
  daily: {
    date: string;
    maxC: number;
    minC: number;
    precipMm: number;
    precipProb: number | null;
    sunrise: string;
    sunset: string;
    weatherCode: number;
    conditionText: string;
  }[];
}

// WMO weather interpretation codes -> human text.
const WMO: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Depositing rime fog",
  51: "Light drizzle",
  53: "Moderate drizzle",
  55: "Dense drizzle",
  56: "Light freezing drizzle",
  57: "Dense freezing drizzle",
  61: "Slight rain",
  63: "Moderate rain",
  65: "Heavy rain",
  66: "Light freezing rain",
  67: "Heavy freezing rain",
  71: "Slight snow",
  73: "Moderate snow",
  75: "Heavy snow",
  77: "Snow grains",
  80: "Slight rain showers",
  81: "Moderate rain showers",
  82: "Violent rain showers",
  85: "Slight snow showers",
  86: "Heavy snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm with slight hail",
  99: "Thunderstorm with heavy hail",
};

export function describeWeatherCode(code: number): string {
  return WMO[code] ?? "Unknown conditions";
}

interface OpenMeteoForecast {
  current: {
    time: string;
    temperature_2m: number;
    apparent_temperature: number;
    relative_humidity_2m: number;
    precipitation: number;
    wind_speed_10m: number;
    wind_gusts_10m: number;
    wind_direction_10m: number;
    cloud_cover: number;
    is_day: number;
    weather_code: number;
  };
  daily: {
    time: string[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_sum: number[];
    precipitation_probability_max: (number | null)[];
    sunrise: string[];
    sunset: string[];
    weather_code: number[];
  };
}

export async function getWeather(
  latitude: number,
  longitude: number,
): Promise<WeatherSnapshot> {
  const url =
    "https://api.open-meteo.com/v1/forecast?" +
    new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: [
        "temperature_2m",
        "apparent_temperature",
        "relative_humidity_2m",
        "precipitation",
        "wind_speed_10m",
        "wind_gusts_10m",
        "wind_direction_10m",
        "cloud_cover",
        "is_day",
        "weather_code",
      ].join(","),
      daily: [
        "temperature_2m_max",
        "temperature_2m_min",
        "precipitation_sum",
        "precipitation_probability_max",
        "sunrise",
        "sunset",
        "weather_code",
      ].join(","),
      wind_speed_unit: "kmh",
      timezone: "auto",
      forecast_days: "3",
    });

  const data = await fetchJSON<OpenMeteoForecast>(url);
  const c = data.current;

  return {
    time: c.time,
    temperatureC: c.temperature_2m,
    apparentC: c.apparent_temperature,
    humidity: c.relative_humidity_2m,
    precipitationMm: c.precipitation,
    windKph: c.wind_speed_10m,
    windGustKph: c.wind_gusts_10m,
    windDirDeg: c.wind_direction_10m,
    cloudCover: c.cloud_cover,
    isDay: c.is_day === 1,
    weatherCode: c.weather_code,
    conditionText: describeWeatherCode(c.weather_code),
    daily: data.daily.time.map((date, i) => ({
      date,
      maxC: data.daily.temperature_2m_max[i],
      minC: data.daily.temperature_2m_min[i],
      precipMm: data.daily.precipitation_sum[i],
      precipProb: data.daily.precipitation_probability_max[i],
      sunrise: data.daily.sunrise[i],
      sunset: data.daily.sunset[i],
      weatherCode: data.daily.weather_code[i],
      conditionText: describeWeatherCode(data.daily.weather_code[i]),
    })),
  };
}
