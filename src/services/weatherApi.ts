import type { CityWeather } from '../data/sampleWeather';
import type {
  RoutePlaceSuggestion,
  RoutePlanData,
  RouteTravelMode,
} from '../data/routeWeather';
import type {
  MultiCityComparisonResponse,
  PinnedCompareCity,
} from '../data/multiCityCompare';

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
  signal?: AbortSignal,
  extraLabels?: { region?: string; country?: string }
): Promise<CityWeather> {
  try {
    const params = new URLSearchParams({
      lat: String(lat),
      lng: String(lng),
    });
    if (fallbackCity) {
      params.set('city', fallbackCity);
    }
    if (extraLabels?.region) {
      params.set('region', extraLabels.region);
    }
    if (extraLabels?.country) {
      params.set('country', extraLabels.country);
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

export type WeatherOverlayMode =
  | 'live-radar'
  | 'global-rain'
  | 'clouds'
  | 'temp';

export type MapLabelTheme = 'light' | 'dark';

export interface RadarTimelinePoint {
  path: string;
  time: number;
}

export interface RadarFrame {
  path: string;
  time: number;
  maxNativeZoom: number;
  frames: RadarTimelinePoint[];
}

export const NASA_LAYER_MAX_NATIVE_ZOOM = 6;

export function getWeatherOverlayMaxNativeZoom(
  mode: WeatherOverlayMode,
  radarMaxNativeZoom = 7
): number {
  return mode === 'live-radar' ? radarMaxNativeZoom : NASA_LAYER_MAX_NATIVE_ZOOM;
}

export function getWeatherOverlayTileUrl(
  mode: WeatherOverlayMode,
  z: number,
  x: number,
  y: number,
  radarPath?: string
): string | null {
  if (mode === 'live-radar') {
    if (!radarPath) {
      return null;
    }
    return `/api/radar/tile/${z}/${x}/${y}?path=${encodeURIComponent(radarPath)}`;
  }
  return `/api/weather-layer/tile/${mode}/${z}/${x}/${y}`;
}

export function getMapLabelTileUrl(
  theme: MapLabelTheme,
  z: number,
  x: number,
  y: number
): string {
  return `/api/map-labels/tile/${theme}/${z}/${x}/${y}`;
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

  const rawFrames = Array.isArray(payload.frames) ? payload.frames : [];
  const frames: RadarTimelinePoint[] = rawFrames.filter(
    (item): item is RadarTimelinePoint =>
      Boolean(item) &&
      typeof item.path === 'string' &&
      typeof item.time === 'number'
  );

  return {
    path: payload.path,
    time: payload.time,
    maxNativeZoom: payload.maxNativeZoom,
    frames:
      frames.length > 0
        ? frames
        : [{ path: payload.path, time: payload.time }],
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

export interface RouteEndpointInput {
  query?: string;
  name?: string;
  region?: string;
  country?: string;
  lat?: number;
  lng?: number;
}

export async function searchRoutePlaces(
  query: string,
  signal?: AbortSignal
): Promise<RoutePlaceSuggestion[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) {
    return [];
  }

  const response = await fetch(
    `/api/route/geocode?q=${encodeURIComponent(trimmed)}`,
    { signal }
  );

  if (!response.ok) {
    return [];
  }

  const payload = (await response.json()) as {
    results?: RoutePlaceSuggestion[];
  };

  return Array.isArray(payload.results) ? payload.results : [];
}

export async function reverseGeocodeRoutePoint(
  lat: number,
  lng: number,
  signal?: AbortSignal
): Promise<RoutePlaceSuggestion | null> {
  try {
    const params = new URLSearchParams({
      lat: String(lat),
      lng: String(lng),
    });
    const response = await fetch(
      `/api/route/reverse-geocode?${params.toString()}`,
      { signal }
    );
    if (!response.ok) {
      return null;
    }
    const payload = (await response.json()) as {
      place?: RoutePlaceSuggestion;
    };
    if (
      payload.place &&
      typeof payload.place.name === 'string' &&
      typeof payload.place.lat === 'number' &&
      typeof payload.place.lng === 'number'
    ) {
      return payload.place;
    }
    return null;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return null;
  }
}

export async function fetchRouteWeatherPlan(
  params: {
    origin: RouteEndpointInput;
    destination: RouteEndpointInput;
    mode: RouteTravelMode;
  },
  signal?: AbortSignal
): Promise<RoutePlanData> {
  let response: Response;
  try {
    response = await fetch('/api/route/plan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new Error(
      'Could not reach the route planner server. Check your internet connection and retry.'
    );
  }

  let payload: Record<string, unknown> | null = null;
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const message =
      typeof payload?.message === 'string' && payload.message.trim()
        ? payload.message
        : 'Unable to calculate route weather right now. Please retry.';
    throw new Error(message);
  }

  if (
    !payload ||
    !Array.isArray(payload.geometry) ||
    !Array.isArray(payload.checkpoints) ||
    payload.checkpoints.length === 0
  ) {
    throw new Error('Received an incomplete route weather response.');
  }

  return payload as unknown as RoutePlanData;
}

export async function fetchMultiCityComparison(
  cities: PinnedCompareCity[],
  signal?: AbortSignal
): Promise<MultiCityComparisonResponse> {
  if (cities.length === 0) {
    return {
      cities: [],
      fetchedAtUtc: new Date().toISOString(),
    };
  }

  let response: Response;
  try {
    response = await fetch('/api/compare/weather', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ cities }),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new Error(
      'Could not reach the comparison server. Check your internet connection and retry.'
    );
  }

  let payload: Record<string, unknown> | null = null;
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const message =
      typeof payload?.message === 'string' && payload.message.trim()
        ? payload.message
        : 'Unable to load multi-city comparison data right now. Please retry.';
    throw new Error(message);
  }

  if (!payload || !Array.isArray(payload.cities)) {
    throw new Error('Received an incomplete comparison response.');
  }

  return payload as unknown as MultiCityComparisonResponse;
}



