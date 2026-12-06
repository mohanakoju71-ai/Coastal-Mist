import type { CityWeather } from '../data/sampleWeather';

export type WeatherApiErrorCode =
  | 'EMPTY_QUERY'
  | 'CITY_NOT_FOUND'
  | 'QUOTA_EXCEEDED'
  | 'API_KEY_MISSING'
  | 'UPSTREAM_ERROR'
  | 'NETWORK_ERROR';

export class WeatherApiError extends Error {
  readonly code: WeatherApiErrorCode;

  constructor(code: WeatherApiErrorCode, message: string) {
    super(message);
    this.name = 'WeatherApiError';
    this.code = code;
  }
}

export interface MapsClientConfig {
  apiKey: string;
  configured: boolean;
}

export async function fetchMapsConfig(): Promise<MapsClientConfig> {
  const envKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  if (envKey) {
    return { apiKey: envKey, configured: true };
  }

  try {
    const response = await fetch('/api/maps-config');
    if (!response.ok) {
      return { apiKey: '', configured: false };
    }
    const data = (await response.json()) as Partial<MapsClientConfig>;
    const key = typeof data.apiKey === 'string' ? data.apiKey.trim() : '';
    return { apiKey: key, configured: Boolean(key) };
  } catch {
    return { apiKey: '', configured: false };
  }
}

async function handleWeatherResponse(response: Response): Promise<CityWeather> {
  let payload: Record<string, unknown> | null = null;
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = null;
  }

  if (
    response.status === 429 ||
    payload?.code === 'QUOTA_EXCEEDED' ||
    (payload?.error as { status?: string } | undefined)?.status ===
      'RESOURCE_EXHAUSTED'
  ) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    throw new WeatherApiError(
      'QUOTA_EXCEEDED',
      'Google Maps Platform quota reached.'
    );
  }

  if (!response.ok) {
    const code =
      typeof payload?.code === 'string'
        ? (payload.code as WeatherApiErrorCode)
        : response.status === 404
          ? 'CITY_NOT_FOUND'
          : 'UPSTREAM_ERROR';
    const message =
      typeof payload?.message === 'string'
        ? payload.message
        : 'Unable to load live weather data right now.';
    throw new WeatherApiError(code, message);
  }

  if (
    !payload ||
    typeof payload.city !== 'string' ||
    !Array.isArray(payload.forecast) ||
    payload.forecast.length === 0
  ) {
    throw new WeatherApiError(
      'UPSTREAM_ERROR',
      'Received an incomplete weather response. Please try again.'
    );
  }

  return payload as unknown as CityWeather;
}

export async function fetchLiveWeatherByCity(
  query: string,
  signal?: AbortSignal
): Promise<CityWeather> {
  try {
    const url = `/api/weather/by-city?q=${encodeURIComponent(query.trim())}`;
    const response = await fetch(url, { signal });
    return await handleWeatherResponse(response);
  } catch (err) {
    if (err instanceof WeatherApiError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new WeatherApiError(
      'NETWORK_ERROR',
      'Could not reach the weather server. Check your internet connection and retry.'
    );
  }
}

export async function fetchLiveWeatherByCoords(
  lat: number,
  lng: number,
  fallbackCity?: string,
  signal?: AbortSignal
): Promise<CityWeather> {
  try {
    const params = new URLSearchParams({
      lat: String(lat),
      lng: String(lng),
    });
    if (fallbackCity) {
      params.set('city', fallbackCity);
    }
    const response = await fetch(`/api/weather/by-coords?${params.toString()}`, {
      signal,
    });
    return await handleWeatherResponse(response);
  } catch (err) {
    if (err instanceof WeatherApiError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new WeatherApiError(
      'NETWORK_ERROR',
      'Could not reach the weather server. Check your internet connection and retry.'
    );
  }
}

export interface RadarFrame {
  path: string;
  time: number;
  maxNativeZoom: number;
}

export async function fetchLatestRadarFrame(
  signal?: AbortSignal
): Promise<RadarFrame> {
  const response = await fetch('/api/radar/latest', { signal });
  if (!response.ok) {
    let message = 'Radar feed temporarily unavailable.';
    try {
      const data = (await response.json()) as { message?: string };
      if (typeof data.message === 'string' && data.message.trim()) {
        message = data.message;
      }
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(message);
  }

  const payload = (await response.json()) as Partial<RadarFrame>;
  if (
    typeof payload.path !== 'string' ||
    typeof payload.time !== 'number' ||
    typeof payload.maxNativeZoom !== 'number'
  ) {
    throw new Error('Received an incomplete radar frame response.');
  }

  return {
    path: payload.path,
    time: payload.time,
    maxNativeZoom: payload.maxNativeZoom,
  };
}

export interface AirQualityAttribution {
  name: string;
  url?: string;
}

export interface AirQualityStation {
  name: string;
  url?: string;
  dominantPollutant?: string;
  attributions: AirQualityAttribution[];
}

export interface AirQualityPollutants {
  pm25: number | null;
  pm10: number | null;
  o3: number | null;
  no2: number | null;
  so2: number | null;
  co: number | null;
  uvIndex: number | null;
}

export interface HourlyAqiPoint {
  id: string;
  timeLabel: string;
  isCurrentHour: boolean;
  aqi: number;
}

export interface AirQualityData {
  aqi: number;
  europeanAqi: number | null;
  source: 'waqi+open-meteo' | 'open-meteo';
  updatedAt: string | null;
  station: AirQualityStation | null;
  pollutants: AirQualityPollutants;
  hourly: HourlyAqiPoint[];
}

export async function fetchAirQuality(
  lat: number,
  lng: number,
  signal?: AbortSignal
): Promise<AirQualityData> {
  const params = new URLSearchParams({
    lat: String(lat),
    lng: String(lng),
  });

  let response: Response;
  try {
    response = await fetch(`/api/air-quality?${params.toString()}`, {
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new Error(
      'Could not reach the air quality service. Check your internet connection and retry.'
    );
  }

  if (!response.ok) {
    let message = 'Air quality data is temporarily unavailable.';
    try {
      const data = (await response.json()) as { message?: string };
      if (typeof data.message === 'string' && data.message.trim()) {
        message = data.message;
      }
    } catch {
      // Ignore non-JSON body
    }
    throw new Error(message);
  }

  const payload = (await response.json()) as Partial<AirQualityData>;
  if (typeof payload.aqi !== 'number' || !payload.pollutants) {
    throw new Error('Received an incomplete air quality response.');
  }

  return payload as AirQualityData;
}

export interface ApproximateLocation {
  lat: number;
  lng: number;
  city: string;
  region: string;
  country: string;
  source: 'ip';
}

export async function fetchApproximateLocation(
  signal?: AbortSignal
): Promise<ApproximateLocation> {
  let response: Response;
  try {
    response = await fetch('/api/geolocate-ip', { signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new Error(
      'Could not reach the location service. Check your internet connection or enter your city above.'
    );
  }

  if (!response.ok) {
    let message =
      'Could not estimate your location automatically. Please search for your city above.';
    try {
      const data = (await response.json()) as { message?: string };
      if (typeof data.message === 'string' && data.message.trim()) {
        message = data.message;
      }
    } catch {
      // Ignore non-JSON body
    }
    throw new Error(message);
  }

  const payload = (await response.json()) as Partial<ApproximateLocation>;
  if (
    typeof payload.lat !== 'number' ||
    typeof payload.lng !== 'number' ||
    !Number.isFinite(payload.lat) ||
    !Number.isFinite(payload.lng)
  ) {
    throw new Error('Received an invalid approximate location response.');
  }

  return {
    lat: payload.lat,
    lng: payload.lng,
    city:
      typeof payload.city === 'string' && payload.city.trim()
        ? payload.city.trim()
        : 'Your Area',
    region: typeof payload.region === 'string' ? payload.region : '',
    country: typeof payload.country === 'string' ? payload.country : '',
    source: 'ip',
  };
}

