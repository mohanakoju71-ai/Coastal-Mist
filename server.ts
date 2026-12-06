import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import { isIP } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const GMP_ATTRIBUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';

function getMapsApiKey(): string {
  return (
    process.env.GOOGLE_MAPS_API_KEY ||
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    ''
  ).trim();
}

interface QuotaErrorPayload {
  isQuota: boolean;
  status: number;
  message: string;
}

async function parseGoogleError(response: globalThis.Response): Promise<QuotaErrorPayload> {
  let message = `Upstream error (${response.status})`;
  let isQuota = response.status === 429;

  try {
    const body = (await response.json()) as {
      error?: { status?: string; message?: string };
    };
    if (body?.error?.status === 'RESOURCE_EXHAUSTED') {
      isQuota = true;
    }
    if (body?.error?.message) {
      message = body.error.message;
    }
  } catch {
    // Ignore JSON parse error on non-JSON upstream bodies
  }

  return { isQuota, status: response.status, message };
}

function mapWeatherTypeToEmoji(
  type: string | undefined,
  isDaytime = true
): { emoji: string; emojiLabel: string } {
  const normalized = (type || '').toUpperCase();

  if (
    normalized.includes('THUNDER') ||
    normalized.includes('STORM') ||
    normalized.includes('HAIL')
  ) {
    return { emoji: '⛈️', emojiLabel: 'Thunderstorm' };
  }

  if (
    normalized.includes('SNOW') ||
    normalized.includes('BLIZZARD') ||
    normalized.includes('SLEET') ||
    normalized.includes('ICE')
  ) {
    return { emoji: '❄️', emojiLabel: 'Snow' };
  }

  if (
    normalized.includes('RAIN') ||
    normalized.includes('SHOWER') ||
    normalized.includes('DRIZZLE')
  ) {
    return { emoji: '🌧️', emojiLabel: 'Rain showers' };
  }

  if (normalized.includes('WIND')) {
    return { emoji: '🌬️', emojiLabel: 'Windy' };
  }

  if (
    normalized === 'CLOUDY' ||
    normalized === 'OVERCAST' ||
    normalized.includes('FOG') ||
    normalized.includes('MIST') ||
    normalized.includes('HAZE')
  ) {
    return { emoji: '☁️', emojiLabel: 'Cloudy' };
  }

  if (
    normalized.includes('MOSTLY_CLOUDY') ||
    normalized.includes('PARTLY_CLOUDY')
  ) {
    return isDaytime
      ? { emoji: '⛅', emojiLabel: 'Partly cloudy' }
      : { emoji: '☁️', emojiLabel: 'Partly cloudy night' };
  }

  if (normalized.includes('MOSTLY_CLEAR') || normalized.includes('MOSTLY_SUNNY')) {
    return isDaytime
      ? { emoji: '🌤️', emojiLabel: 'Mostly sunny' }
      : { emoji: '🌙', emojiLabel: 'Mostly clear night' };
  }

  if (normalized === 'CLEAR' || normalized === 'SUNNY') {
    return isDaytime
      ? { emoji: '☀️', emojiLabel: 'Clear and sunny' }
      : { emoji: '🌙', emojiLabel: 'Clear night' };
  }

  return isDaytime
    ? { emoji: '⛅', emojiLabel: 'Partly cloudy' }
    : { emoji: '🌙', emojiLabel: 'Night sky' };
}

function formatClockInTimeZone(isoString: string | undefined, timeZone: string): string {
  if (!isoString) {
    return '—';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  try {
    return new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(date);
  }
}

function formatHourLabel(hour24: number): string {
  const normalized = ((hour24 % 24) + 24) % 24;
  if (normalized === 0) return '12 AM';
  if (normalized === 12) return '12 PM';
  if (normalized < 12) return `${normalized} AM`;
  return `${normalized - 12} PM`;
}

interface GeocodeComponent {
  longText?: string;
  shortText?: string;
  types?: string[];
}

interface GeocodeResult {
  placeId?: string;
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  postalAddress?: {
    locality?: string;
    administrativeArea?: string;
    regionCode?: string;
  };
  addressComponents?: GeocodeComponent[];
}

function extractLocationLabels(
  result: GeocodeResult | undefined,
  fallbackCity: string
): { city: string; region: string; country: string; placeId?: string } {
  const components = result?.addressComponents || [];
  const findComponent = (type: string) =>
    components.find((c) => c.types?.includes(type))?.longText;

  const city =
    result?.postalAddress?.locality ||
    findComponent('locality') ||
    findComponent('sublocality') ||
    findComponent('administrative_area_level_2') ||
    findComponent('administrative_area_level_1') ||
    fallbackCity;

  const region =
    findComponent('administrative_area_level_1') ||
    result?.postalAddress?.administrativeArea ||
    findComponent('administrative_area_level_2') ||
    '';

  const country =
    findComponent('country') ||
    result?.postalAddress?.regionCode ||
    '';

  return {
    city,
    region: region && region !== city ? region : country,
    country: region && region !== city ? country : '',
    placeId: result?.placeId,
  };
}

async function fetchGeocodeForward(query: string, apiKey: string) {
  const encodedAddress = encodeURIComponent(query);
  const url = `https://geocode.googleapis.com/v4/geocode/address/${encodedAddress}?languageCode=en`;

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask':
        'results.placeId,results.location,results.formattedAddress,results.addressComponents,results.postalAddress',
      'X-Goog-Maps-Solution-ID': GMP_ATTRIBUTION_ID,
    },
  });

  if (!response.ok) {
    throw await parseGoogleError(response);
  }

  const data = (await response.json()) as { results?: GeocodeResult[] };
  return data.results?.[0];
}

async function fetchGeocodeReverse(lat: number, lng: number, apiKey: string) {
  const url = new URL('https://geocode.googleapis.com/v4/geocode/location');
  url.searchParams.append('location.latitude', String(lat));
  url.searchParams.append('location.longitude', String(lng));
  url.searchParams.append('languageCode', 'en');

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask':
        'results.placeId,results.formattedAddress,results.addressComponents,results.postalAddress',
      'X-Goog-Maps-Solution-ID': GMP_ATTRIBUTION_ID,
    },
  });

  if (!response.ok) {
    throw await parseGoogleError(response);
  }

  const data = (await response.json()) as { results?: GeocodeResult[] };
  return data.results?.[0];
}

async function fetchWeatherJson(url: URL) {
  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      'X-Goog-Maps-Solution-ID': GMP_ATTRIBUTION_ID,
    },
  });

  if (!response.ok) {
    throw await parseGoogleError(response);
  }

  return response.json();
}

async function fetchFullWeatherForCoords(
  lat: number,
  lng: number,
  labels: { city: string; region: string; country: string; placeId?: string },
  apiKey: string
) {
  const currentUrl = new URL(
    'https://weather.googleapis.com/v1/currentConditions:lookup'
  );
  currentUrl.searchParams.append('key', apiKey);
  currentUrl.searchParams.append('location.latitude', String(lat));
  currentUrl.searchParams.append('location.longitude', String(lng));
  currentUrl.searchParams.append('unitsSystem', 'METRIC');

  const hoursUrl = new URL(
    'https://weather.googleapis.com/v1/forecast/hours:lookup'
  );
  hoursUrl.searchParams.append('key', apiKey);
  hoursUrl.searchParams.append('location.latitude', String(lat));
  hoursUrl.searchParams.append('location.longitude', String(lng));
  hoursUrl.searchParams.append('hours', '24');
  hoursUrl.searchParams.append('pageSize', '24');
  hoursUrl.searchParams.append('unitsSystem', 'METRIC');

  const daysUrl = new URL(
    'https://weather.googleapis.com/v1/forecast/days:lookup'
  );
  daysUrl.searchParams.append('key', apiKey);
  daysUrl.searchParams.append('location.latitude', String(lat));
  daysUrl.searchParams.append('location.longitude', String(lng));
  daysUrl.searchParams.append('days', '7');
  daysUrl.searchParams.append('pageSize', '7');
  daysUrl.searchParams.append('unitsSystem', 'METRIC');

  const alertsUrl = new URL(
    'https://weather.googleapis.com/v1/publicAlerts:lookup'
  );
  alertsUrl.searchParams.append('key', apiKey);
  alertsUrl.searchParams.append('location.latitude', String(lat));
  alertsUrl.searchParams.append('location.longitude', String(lng));
  alertsUrl.searchParams.append('languageCode', 'en');

  const [currentData, hoursData, daysFirstPage, alertsData] = await Promise.all([
    fetchWeatherJson(currentUrl) as Promise<Record<string, any>>,
    fetchWeatherJson(hoursUrl) as Promise<Record<string, any>>,
    fetchWeatherJson(daysUrl) as Promise<Record<string, any>>,
    fetchWeatherJson(alertsUrl).catch((err) => {
      if (err && typeof err === 'object' && 'isQuota' in err && err.isQuota) {
        throw err;
      }
      return { weatherAlerts: [] };
    }) as Promise<Record<string, any>>,
  ]);

  const rawForecastDays: Array<Record<string, any>> = Array.isArray(
    daysFirstPage?.forecastDays
  )
    ? [...daysFirstPage.forecastDays]
    : [];

  if (rawForecastDays.length < 7 && daysFirstPage?.nextPageToken) {
    const nextDaysUrl = new URL(daysUrl.toString());
    nextDaysUrl.searchParams.append('pageToken', daysFirstPage.nextPageToken);
    try {
      const nextPage = (await fetchWeatherJson(nextDaysUrl)) as Record<string, any>;
      if (Array.isArray(nextPage?.forecastDays)) {
        rawForecastDays.push(...nextPage.forecastDays);
      }
    } catch {
      // Keep the first page of days if second page token fails
    }
  }

  const timeZoneId: string =
    currentData?.timeZone?.id ||
    daysFirstPage?.timeZone?.id ||
    hoursData?.timeZone?.id ||
    'UTC';

  const firstDay = rawForecastDays[0];
  const sunrise = formatClockInTimeZone(
    firstDay?.sunEvents?.sunriseTime,
    timeZoneId
  );
  const sunset = formatClockInTimeZone(
    firstDay?.sunEvents?.sunsetTime,
    timeZoneId
  );

  const currentTempC = Math.round(
    currentData?.temperature?.degrees ??
      firstDay?.maxTemperature?.degrees ??
      22
  );
  const currentFeelsLikeC = Math.round(
    currentData?.feelsLikeTemperature?.degrees ?? currentTempC
  );
  const currentWindKmh = Math.round(currentData?.wind?.speed?.value ?? 10);
  const currentHumidityPct = Math.round(currentData?.relativeHumidity ?? 55);
  const currentConditionText: string =
    currentData?.weatherCondition?.description?.text || 'Clear';
  const currentIsDaytime: boolean = currentData?.isDaytime ?? true;
  const currentIcon = mapWeatherTypeToEmoji(
    currentData?.weatherCondition?.type,
    currentIsDaytime
  );

  const citySlug = labels.city
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const forecast = rawForecastDays.slice(0, 7).map((dayItem, index) => {
    const displayDate = dayItem?.displayDate;
    const dateObj =
      displayDate?.year && displayDate?.month && displayDate?.day
        ? new Date(
            Date.UTC(displayDate.year, displayDate.month - 1, displayDate.day, 12)
          )
        : new Date(Date.now() + index * 86_400_000);

    const dayFull = new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      timeZone: 'UTC',
    }).format(dateObj);
    const dayShort =
      index === 0
        ? 'Today'
        : new Intl.DateTimeFormat('en-US', {
            weekday: 'short',
            timeZone: 'UTC',
          }).format(dateObj);
    const dateLabel = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(dateObj);

    const daytime = dayItem?.daytimeForecast || {};
    const maxC = Math.round(dayItem?.maxTemperature?.degrees ?? currentTempC + 2);
    const minC = Math.round(dayItem?.minTemperature?.degrees ?? currentTempC - 4);
    const feelsC = Math.round(
      dayItem?.feelsLikeMaxTemperature?.degrees ??
        (index === 0 ? currentFeelsLikeC : maxC)
    );
    const windKmh = Math.round(
      index === 0 ? currentWindKmh : daytime?.wind?.speed?.value ?? 12
    );
    const humidityPct = Math.round(
      index === 0 ? currentHumidityPct : daytime?.relativeHumidity ?? 60
    );
    const conditionText: string =
      index === 0
        ? currentConditionText
        : daytime?.weatherCondition?.description?.text || 'Partly Cloudy';
    const icon =
      index === 0
        ? currentIcon
        : mapWeatherTypeToEmoji(daytime?.weatherCondition?.type, true);

    const precipPct = daytime?.precipitation?.probability?.percent ?? 0;
    const summary =
      index === 0
        ? `${currentConditionText} right now in ${labels.city} with ${currentHumidityPct}% humidity and winds at ${currentWindKmh} km/h.`
        : precipPct >= 30
          ? `${conditionText} expected with a ${precipPct}% chance of precipitation and highs near ${maxC}°C.`
          : `${conditionText} expected through the day with winds around ${windKmh} km/h and mild evening air.`;

    return {
      id: `${citySlug || 'loc'}-day-${index}`,
      dayShort,
      dayFull,
      dateLabel,
      emoji: icon.emoji,
      emojiLabel: icon.emojiLabel,
      condition: conditionText,
      summary,
      tempC: index === 0 ? currentTempC : Math.round((maxC + minC) / 2 + 1),
      tempMaxC: maxC,
      tempMinC: minC,
      feelsLikeC: feelsC,
      windKmh,
      humidityPct,
    };
  });

  const rawHours: Array<Record<string, any>> = Array.isArray(
    hoursData?.forecastHours
  )
    ? hoursData.forecastHours
    : [];

  const hourly = rawHours.slice(0, 24).map((hourItem, index) => {
    const hour24 = Number(hourItem?.displayDateTime?.hours ?? index % 24);
    const isDaytime = hourItem?.isDaytime ?? (hour24 >= 6 && hour24 < 19);
    const icon = mapWeatherTypeToEmoji(
      hourItem?.weatherCondition?.type,
      isDaytime
    );

    return {
      id: `${citySlug || 'loc'}-hr-${index}-${hour24}`,
      hour24,
      timeLabel: index === 0 ? 'Now' : formatHourLabel(hour24),
      isCurrentHour: index === 0,
      emoji: icon.emoji,
      emojiLabel: icon.emojiLabel,
      tempC: Math.round(hourItem?.temperature?.degrees ?? currentTempC),
    };
  });

  const rawAlerts: Array<Record<string, any>> = Array.isArray(
    alertsData?.weatherAlerts
  )
    ? alertsData.weatherAlerts
    : [];

  let alert = undefined;
  const firstAlert = rawAlerts[0];
  if (firstAlert) {
    const rawSeverity = String(firstAlert.severity || '').toUpperCase();
    const severity =
      rawSeverity === 'EXTREME' || rawSeverity === 'SEVERE'
        ? 'Warning'
        : rawSeverity === 'MODERATE'
          ? 'Watch'
          : 'Advisory';

    const guidanceList: string[] = [];
    if (Array.isArray(firstAlert.instruction)) {
      for (const item of firstAlert.instruction) {
        if (typeof item === 'string' && item.trim()) {
          guidanceList.push(item.trim());
        }
      }
    }
    if (Array.isArray(firstAlert.safetyRecommendations)) {
      for (const rec of firstAlert.safetyRecommendations) {
        const line = [rec?.directive, rec?.subtext].filter(Boolean).join(' ');
        if (line.trim()) {
          guidanceList.push(line.trim());
        }
      }
    }
    if (guidanceList.length === 0) {
      guidanceList.push(
        'Follow updates from your local weather authority and plan outdoor travel cautiously.'
      );
    }

    const effectiveUntil = firstAlert.expirationTime
      ? formatClockInTimeZone(firstAlert.expirationTime, timeZoneId)
      : 'Further notice';

    alert = {
      id: String(firstAlert.alertId || `${citySlug}-live-alert`),
      severity,
      title: String(firstAlert.alertTitle?.text || 'Active Weather Alert'),
      issuedBy: String(
        firstAlert.dataSource?.name ||
          firstAlert.dataSource?.publisher ||
          'Regional Weather Authority'
      ),
      authorityUri:
        typeof firstAlert.dataSource?.authorityUri === 'string'
          ? firstAlert.dataSource.authorityUri
          : undefined,
      effectiveUntil,
      summary: String(
        firstAlert.description ||
          `Active ${severity.toLowerCase()} issued for ${firstAlert.areaName || labels.city}.`
      ).slice(0, 280),
      guidance: guidanceList.slice(0, 4),
    };
  }

  return {
    id: labels.placeId || `live-${lat.toFixed(3)}-${lng.toFixed(3)}`,
    city: labels.city,
    region: labels.region,
    country: labels.country,
    coordinates: { lat, lng },
    sunrise,
    sunset,
    source: 'live',
    alert,
    forecast,
    hourly,
  };
}

const app = express();
app.use(express.json());

app.get('/api/maps-config', (_req: Request, res: Response) => {
  const apiKey = getMapsApiKey();
  res.json({
    apiKey,
    configured: Boolean(apiKey),
  });
});

app.get('/api/weather/by-city', async (req: Request, res: Response) => {
  const query = String(req.query.q || '').trim();
  if (!query) {
    res.status(400).json({
      code: 'EMPTY_QUERY',
      message: 'Please enter a city name to search.',
    });
    return;
  }

  const apiKey = getMapsApiKey();
  if (!apiKey) {
    res.status(503).json({
      code: 'API_KEY_MISSING',
      message: 'Live weather service is not configured yet.',
    });
    return;
  }

  try {
    const geocodeMatch = await fetchGeocodeForward(query, apiKey);
    const lat = geocodeMatch?.location?.latitude;
    const lng = geocodeMatch?.location?.longitude;

    if (typeof lat !== 'number' || typeof lng !== 'number') {
      res.status(404).json({
        code: 'CITY_NOT_FOUND',
        message: `We couldn't find a city matching "${query}". Check the spelling or try a nearby city.`,
      });
      return;
    }

    const labels = extractLocationLabels(geocodeMatch, query);
    const weatherPayload = await fetchFullWeatherForCoords(
      lat,
      lng,
      labels,
      apiKey
    );

    res.json(weatherPayload);
  } catch (err: unknown) {
    const quotaErr = err as Partial<QuotaErrorPayload>;
    if (quotaErr?.isQuota) {
      res.status(429).json({
        code: 'QUOTA_EXCEEDED',
        message: 'Google Maps Platform quota reached.',
      });
      return;
    }

    res.status(503).json({
      code: 'UPSTREAM_ERROR',
      message:
        'Live weather data is temporarily unavailable. Please try again in a moment.',
    });
  }
});

app.get('/api/weather/by-coords', async (req: Request, res: Response) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const fallbackCity = String(req.query.city || '').trim() || 'Current Location';

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    res.status(400).json({
      code: 'INVALID_COORDS',
      message: 'Valid latitude and longitude coordinates are required.',
    });
    return;
  }

  const apiKey = getMapsApiKey();
  if (!apiKey) {
    res.status(503).json({
      code: 'API_KEY_MISSING',
      message: 'Live weather service is not configured yet.',
    });
    return;
  }

  try {
    let labels: { city: string; region: string; country: string; placeId?: string } =
      {
        city: fallbackCity,
        region: `${lat.toFixed(2)}°, ${lng.toFixed(2)}°`,
        country: '',
      };

    try {
      const reverseMatch = await fetchGeocodeReverse(lat, lng, apiKey);
      if (reverseMatch) {
        labels = extractLocationLabels(reverseMatch, fallbackCity);
      }
    } catch (geoErr: unknown) {
      const quotaErr = geoErr as Partial<QuotaErrorPayload>;
      if (quotaErr?.isQuota) {
        throw geoErr;
      }
      // Continue with coordinate fallback label if reverse geocoding returns no street match
    }

    const weatherPayload = await fetchFullWeatherForCoords(
      lat,
      lng,
      labels,
      apiKey
    );

    res.json(weatherPayload);
  } catch (err: unknown) {
    const quotaErr = err as Partial<QuotaErrorPayload>;
    if (quotaErr?.isQuota) {
      res.status(429).json({
        code: 'QUOTA_EXCEEDED',
        message: 'Google Maps Platform quota reached.',
      });
      return;
    }

    res.status(503).json({
      code: 'UPSTREAM_ERROR',
      message:
        'Unable to reach the live weather service for these coordinates right now.',
    });
  }
});

interface CachedRadarManifest {
  host: string;
  path: string;
  time: number;
  fetchedAt: number;
}

interface CachedRadarTile {
  buffer: Buffer;
  fetchedAt: number;
}

const RADAR_MANIFEST_TTL_MS = 5 * 60 * 1000;
const RADAR_TILE_TTL_MS = 10 * 60 * 1000;
const RADAR_TILE_CACHE_MAX = 250;
const RADAR_MAX_NATIVE_ZOOM = 7;
const DEFAULT_RADAR_HOST = 'https://tilecache.rainviewer.com';
const RADAR_PATH_PATTERN = /^\/v2\/radar\/[a-zA-Z0-9_-]+$/;

// 1x1 transparent PNG returned when an area has no active radar coverage tile
const TRANSPARENT_PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

let cachedRadarManifest: CachedRadarManifest | null = null;
const radarTileCache = new Map<string, CachedRadarTile>();

function isAllowedRadarHost(host: string): boolean {
  try {
    const parsed = new URL(host);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'tilecache.rainviewer.com' ||
        parsed.hostname.endsWith('.rainviewer.com'))
    );
  } catch {
    return false;
  }
}

async function getLatestRadarManifest(): Promise<CachedRadarManifest> {
  const now = Date.now();
  if (
    cachedRadarManifest &&
    now - cachedRadarManifest.fetchedAt < RADAR_MANIFEST_TTL_MS
  ) {
    return cachedRadarManifest;
  }

  const response = await fetch(
    'https://api.rainviewer.com/public/weather-maps.json',
    {
      headers: {
        Accept: 'application/json',
      },
    }
  );

  if (!response.ok) {
    throw new Error(`RainViewer manifest failed with status ${response.status}`);
  }

  const data = (await response.json()) as {
    host?: string;
    radar?: {
      past?: Array<{ time?: number; path?: string }>;
    };
  };

  const host =
    typeof data.host === 'string' && isAllowedRadarHost(data.host)
      ? data.host.replace(/\/+$/, '')
      : DEFAULT_RADAR_HOST;
  const pastFrames = Array.isArray(data.radar?.past) ? data.radar.past : [];
  const latestFrame = pastFrames[pastFrames.length - 1];

  if (
    !latestFrame ||
    typeof latestFrame.path !== 'string' ||
    !RADAR_PATH_PATTERN.test(latestFrame.path) ||
    typeof latestFrame.time !== 'number'
  ) {
    throw new Error('RainViewer manifest returned no valid radar frames');
  }

  cachedRadarManifest = {
    host,
    path: latestFrame.path,
    time: latestFrame.time,
    fetchedAt: now,
  };

  return cachedRadarManifest;
}

app.get('/api/radar/latest', async (_req: Request, res: Response) => {
  try {
    const manifest = await getLatestRadarManifest();
    res.setHeader('Cache-Control', 'public, max-age=180');
    res.json({
      path: manifest.path,
      time: manifest.time,
      maxNativeZoom: RADAR_MAX_NATIVE_ZOOM,
    });
  } catch {
    if (cachedRadarManifest) {
      res.json({
        path: cachedRadarManifest.path,
        time: cachedRadarManifest.time,
        maxNativeZoom: RADAR_MAX_NATIVE_ZOOM,
      });
      return;
    }

    res.status(503).json({
      code: 'RADAR_UNAVAILABLE',
      message: 'Live weather radar feed is temporarily unavailable.',
    });
  }
});

app.get('/api/radar/tile/:z/:x/:y', async (req: Request, res: Response) => {
  const z = Number(req.params.z);
  const x = Number(req.params.x);
  const y = Number(req.params.y);
  const radarPath = String(req.query.path || '').trim();

  if (
    !Number.isInteger(z) ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    z < 0 ||
    z > RADAR_MAX_NATIVE_ZOOM ||
    !RADAR_PATH_PATTERN.test(radarPath)
  ) {
    res.status(400).end();
    return;
  }

  const maxCoord = 1 << z;
  if (x < 0 || x >= maxCoord || y < 0 || y >= maxCoord) {
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(TRANSPARENT_PNG_1X1);
    return;
  }

  const cacheKey = `${radarPath}:${z}:${x}:${y}`;
  const now = Date.now();
  const cachedTile = radarTileCache.get(cacheKey);
  if (cachedTile && now - cachedTile.fetchedAt < RADAR_TILE_TTL_MS) {
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(cachedTile.buffer);
    return;
  }

  const host = cachedRadarManifest?.host || DEFAULT_RADAR_HOST;
  const tileUrl = `${host}${radarPath}/256/${z}/${x}/${y}/2/1_1.png`;

  try {
    const upstream = await fetch(tileUrl);
    if (upstream.status === 404 || upstream.status === 204) {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.send(TRANSPARENT_PNG_1X1);
      return;
    }

    if (!upstream.ok) {
      res.status(502).end();
      return;
    }

    const arrayBuffer = await upstream.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (radarTileCache.size >= RADAR_TILE_CACHE_MAX) {
      const oldestKey = radarTileCache.keys().next().value;
      if (oldestKey) {
        radarTileCache.delete(oldestKey);
      }
    }
    radarTileCache.set(cacheKey, { buffer, fetchedAt: now });

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(buffer);
  } catch {
    res.status(502).end();
  }
});

interface AirQualityAttribution {
  name: string;
  url?: string;
}

interface AirQualityResponsePayload {
  aqi: number;
  europeanAqi: number | null;
  source: 'waqi+open-meteo' | 'open-meteo';
  updatedAt: string | null;
  station: {
    name: string;
    url?: string;
    dominantPollutant?: string;
    attributions: AirQualityAttribution[];
  } | null;
  pollutants: {
    pm25: number | null;
    pm10: number | null;
    o3: number | null;
    no2: number | null;
    so2: number | null;
    co: number | null;
    uvIndex: number | null;
  };
  hourly: Array<{
    id: string;
    timeLabel: string;
    isCurrentHour: boolean;
    aqi: number;
  }>;
}

interface CachedAirQualityEntry {
  payload: AirQualityResponsePayload;
  fetchedAt: number;
}

const AQI_CACHE_TTL_MS = 5 * 60 * 1000;
const AQI_CACHE_MAX = 100;
const airQualityCache = new Map<string, CachedAirQualityEntry>();

function getWaqiToken(): string {
  const token = (process.env.WAQI_API_TOKEN || '').trim();
  if (!token || token === 'MY_WAQI_API_TOKEN') {
    return '';
  }
  return token;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return null;
}

function roundOneDecimal(value: number | null): number | null {
  if (value === null) {
    return null;
  }
  return Math.round(value * 10) / 10;
}

function formatIsoHourLabel(isoLocalTime: string): string {
  const match = isoLocalTime.match(/T(\d{2}):/);
  if (!match) {
    return isoLocalTime;
  }
  const hour24 = Number(match[1]);
  if (!Number.isFinite(hour24)) {
    return isoLocalTime;
  }
  return formatHourLabel(hour24);
}

function formatReadableTimestamp(raw: string | undefined): string | null {
  if (!raw || typeof raw !== 'string') {
    return null;
  }
  const match = raw.match(/(\d{2}:\d{2})/);
  return match ? match[1] : null;
}

async function fetchOpenMeteoAirQuality(lat: number, lng: number) {
  const url = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lng));
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('forecast_days', '2');
  url.searchParams.set(
    'current',
    'us_aqi,european_aqi,pm2_5,pm10,ozone,nitrogen_dioxide,sulphur_dioxide,carbon_monoxide,uv_index'
  );
  url.searchParams.set('hourly', 'us_aqi,pm2_5,pm10');

  const response = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Open-Meteo AQI failed with status ${response.status}`);
  }

  return (await response.json()) as {
    current?: {
      time?: string;
      us_aqi?: number;
      european_aqi?: number;
      pm2_5?: number;
      pm10?: number;
      ozone?: number;
      nitrogen_dioxide?: number;
      sulphur_dioxide?: number;
      carbon_monoxide?: number;
      uv_index?: number;
    };
    hourly?: {
      time?: string[];
      us_aqi?: Array<number | null>;
    };
  };
}

async function fetchWaqiStationByCoords(
  lat: number,
  lng: number,
  token: string
) {
  const url = `https://api.waqi.info/feed/geo:${lat.toFixed(4)};${lng.toFixed(4)}/?token=${encodeURIComponent(token)}`;
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`WAQI feed failed with status ${response.status}`);
  }

  const body = (await response.json()) as {
    status?: string;
    data?: {
      aqi?: number | string;
      dominentpol?: string;
      city?: {
        name?: string;
        url?: string;
      };
      time?: {
        s?: string;
      };
      iaqi?: Record<string, { v?: number }>;
      attributions?: Array<{ name?: string; url?: string }>;
    };
  };

  if (body?.status !== 'ok' || !body.data) {
    return null;
  }

  const numericAqi =
    typeof body.data.aqi === 'number'
      ? body.data.aqi
      : typeof body.data.aqi === 'string' && /^\d+$/.test(body.data.aqi)
        ? Number(body.data.aqi)
        : null;

  if (numericAqi === null || !Number.isFinite(numericAqi)) {
    return null;
  }

  const attributions: AirQualityAttribution[] = Array.isArray(
    body.data.attributions
  )
    ? body.data.attributions
        .filter((item): item is { name: string; url?: string } =>
          Boolean(item && typeof item.name === 'string' && item.name.trim())
        )
        .map((item) => ({
          name: item.name.trim(),
          url:
            typeof item.url === 'string' && /^https?:\/\//i.test(item.url)
              ? item.url
              : undefined,
        }))
        .slice(0, 3)
    : [];

  return {
    aqi: Math.round(numericAqi),
    dominantPollutant:
      typeof body.data.dominentpol === 'string' && body.data.dominentpol.trim()
        ? body.data.dominentpol.trim()
        : undefined,
    stationName:
      typeof body.data.city?.name === 'string' && body.data.city.name.trim()
        ? body.data.city.name.trim()
        : 'Nearest WAQI Station',
    stationUrl:
      typeof body.data.city?.url === 'string' &&
      /^https?:\/\//i.test(body.data.city.url)
        ? body.data.city.url
        : undefined,
    updatedAt: formatReadableTimestamp(body.data.time?.s),
    iaqi: body.data.iaqi || {},
    attributions,
  };
}

app.get('/api/air-quality', async (req: Request, res: Response) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    res.status(400).json({
      code: 'INVALID_COORDS',
      message: 'Valid latitude and longitude coordinates are required.',
    });
    return;
  }

  const waqiToken = getWaqiToken();
  const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)}:${waqiToken ? 'waqi' : 'om'}`;
  const now = Date.now();
  const cached = airQualityCache.get(cacheKey);
  if (cached && now - cached.fetchedAt < AQI_CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 'public, max-age=180');
    res.json(cached.payload);
    return;
  }

  const [openMeteoResult, waqiResult] = await Promise.allSettled([
    fetchOpenMeteoAirQuality(lat, lng),
    waqiToken ? fetchWaqiStationByCoords(lat, lng, waqiToken) : Promise.resolve(null),
  ]);

  const omData =
    openMeteoResult.status === 'fulfilled' ? openMeteoResult.value : null;
  const waqiData =
    waqiResult.status === 'fulfilled' ? waqiResult.value : null;

  if (!omData && !waqiData) {
    res.status(503).json({
      code: 'AQI_UNAVAILABLE',
      message:
        'Air quality data is temporarily unavailable. Please try again in a moment.',
    });
    return;
  }

  const current = omData?.current;
  const hourlyTimes = Array.isArray(omData?.hourly?.time)
    ? omData.hourly.time
    : [];
  const hourlyUsAqi = Array.isArray(omData?.hourly?.us_aqi)
    ? omData.hourly.us_aqi
    : [];

  let startIndex = 0;
  if (current?.time && hourlyTimes.length > 0) {
    const currentPrefix = current.time.slice(0, 13);
    const matchedIndex = hourlyTimes.findIndex((entry) =>
      entry.startsWith(currentPrefix)
    );
    if (matchedIndex >= 0) {
      startIndex = matchedIndex;
    }
  }

  const hourly: AirQualityResponsePayload['hourly'] = [];
  for (
    let i = startIndex;
    i < hourlyTimes.length && hourly.length < 24;
    i += 1
  ) {
    const rawVal = toFiniteNumber(hourlyUsAqi[i]);
    if (rawVal === null) {
      continue;
    }
    const isFirst = hourly.length === 0;
    hourly.push({
      id: `aqi-hr-${i}-${hourlyTimes[i]}`,
      timeLabel: isFirst ? 'Now' : formatIsoHourLabel(hourlyTimes[i]),
      isCurrentHour: isFirst,
      aqi: Math.round(rawVal),
    });
  }

  const openMeteoCurrentAqi = toFiniteNumber(current?.us_aqi);
  const headlineAqi =
    waqiData?.aqi ??
    (openMeteoCurrentAqi !== null
      ? Math.round(openMeteoCurrentAqi)
      : hourly[0]?.aqi ?? 0);

  const payload: AirQualityResponsePayload = {
    aqi: Math.max(0, headlineAqi),
    europeanAqi:
      toFiniteNumber(current?.european_aqi) !== null
        ? Math.round(current!.european_aqi!)
        : null,
    source: waqiData ? 'waqi+open-meteo' : 'open-meteo',
    updatedAt:
      waqiData?.updatedAt ?? formatReadableTimestamp(current?.time),
    station: waqiData
      ? {
          name: waqiData.stationName,
          url: waqiData.stationUrl,
          dominantPollutant: waqiData.dominantPollutant,
          attributions: waqiData.attributions,
        }
      : null,
    pollutants: {
      pm25: roundOneDecimal(
        toFiniteNumber(current?.pm2_5) ??
          toFiniteNumber(waqiData?.iaqi?.pm25?.v)
      ),
      pm10: roundOneDecimal(
        toFiniteNumber(current?.pm10) ??
          toFiniteNumber(waqiData?.iaqi?.pm10?.v)
      ),
      o3: roundOneDecimal(
        toFiniteNumber(current?.ozone) ??
          toFiniteNumber(waqiData?.iaqi?.o3?.v)
      ),
      no2: roundOneDecimal(
        toFiniteNumber(current?.nitrogen_dioxide) ??
          toFiniteNumber(waqiData?.iaqi?.no2?.v)
      ),
      so2: roundOneDecimal(
        toFiniteNumber(current?.sulphur_dioxide) ??
          toFiniteNumber(waqiData?.iaqi?.so2?.v)
      ),
      co: roundOneDecimal(
        toFiniteNumber(current?.carbon_monoxide) ??
          toFiniteNumber(waqiData?.iaqi?.co?.v)
      ),
      uvIndex: roundOneDecimal(toFiniteNumber(current?.uv_index)),
    },
    hourly,
  };

  if (airQualityCache.size >= AQI_CACHE_MAX) {
    const oldestKey = airQualityCache.keys().next().value;
    if (oldestKey) {
      airQualityCache.delete(oldestKey);
    }
  }
  airQualityCache.set(cacheKey, { payload, fetchedAt: now });

  res.setHeader('Cache-Control', 'public, max-age=180');
  res.json(payload);
});

interface ApproximateLocationPayload {
  lat: number;
  lng: number;
  city: string;
  region: string;
  country: string;
  source: 'ip';
}

interface CachedIpGeoEntry {
  payload: ApproximateLocationPayload;
  fetchedAt: number;
}

const IP_GEO_CACHE_TTL_MS = 5 * 60 * 1000;
const IP_GEO_CACHE_MAX = 100;
const ipGeoCache = new Map<string, CachedIpGeoEntry>();

function isPublicRoutableIp(rawIp: string): boolean {
  const ipVersion = isIP(rawIp);
  if (ipVersion === 0) {
    return false;
  }

  if (ipVersion === 4) {
    const octets = rawIp.split('.').map(Number);
    if (octets.length !== 4 || octets.some((part) => Number.isNaN(part))) {
      return false;
    }
    const [a, b] = octets;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    ) {
      return false;
    }
    return true;
  }

  const lower = rawIp.toLowerCase();
  if (
    lower === '::' ||
    lower === '::1' ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe8') ||
    lower.startsWith('fe9') ||
    lower.startsWith('fea') ||
    lower.startsWith('feb') ||
    lower.startsWith('ff')
  ) {
    return false;
  }

  return true;
}

function extractClientPublicIp(req: Request): string | null {
  const candidates: string[] = [];
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') {
    for (const part of forwarded.split(',')) {
      candidates.push(part.trim());
    }
  } else if (Array.isArray(forwarded)) {
    for (const entry of forwarded) {
      for (const part of entry.split(',')) {
        candidates.push(part.trim());
      }
    }
  }

  if (typeof req.socket?.remoteAddress === 'string') {
    candidates.push(req.socket.remoteAddress.trim());
  }

  for (const raw of candidates) {
    if (!raw) {
      continue;
    }
    const cleaned = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
    if (isPublicRoutableIp(cleaned)) {
      return cleaned;
    }
  }

  return null;
}

async function fetchIpLocationFromIpWhoIs(
  clientIp: string | null
): Promise<ApproximateLocationPayload | null> {
  const url = clientIp
    ? `https://ipwho.is/${encodeURIComponent(clientIp)}`
    : 'https://ipwho.is/';
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    return null;
  }
  const data = (await response.json()) as {
    success?: boolean;
    latitude?: number;
    longitude?: number;
    city?: string;
    region?: string;
    country?: string;
  };
  if (
    data.success === false ||
    typeof data.latitude !== 'number' ||
    typeof data.longitude !== 'number' ||
    !Number.isFinite(data.latitude) ||
    !Number.isFinite(data.longitude)
  ) {
    return null;
  }
  return {
    lat: data.latitude,
    lng: data.longitude,
    city:
      typeof data.city === 'string' && data.city.trim()
        ? data.city.trim()
        : 'Your Area',
    region: typeof data.region === 'string' ? data.region.trim() : '',
    country: typeof data.country === 'string' ? data.country.trim() : '',
    source: 'ip',
  };
}

async function fetchIpLocationFromGeoJs(
  clientIp: string | null
): Promise<ApproximateLocationPayload | null> {
  const url = clientIp
    ? `https://get.geojs.io/v1/ip/geo/${encodeURIComponent(clientIp)}.json`
    : 'https://get.geojs.io/v1/ip/geo.json';
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    return null;
  }
  const data = (await response.json()) as {
    latitude?: string | number;
    longitude?: string | number;
    city?: string;
    region?: string;
    country?: string;
  };
  const lat = Number(data.latitude);
  const lng = Number(data.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }
  return {
    lat,
    lng,
    city:
      typeof data.city === 'string' && data.city.trim()
        ? data.city.trim()
        : 'Your Area',
    region: typeof data.region === 'string' ? data.region.trim() : '',
    country: typeof data.country === 'string' ? data.country.trim() : '',
    source: 'ip',
  };
}

app.get('/api/geolocate-ip', async (req: Request, res: Response) => {
  const clientIp = extractClientPublicIp(req);
  const cacheKey = clientIp ?? 'default';
  const now = Date.now();
  const cached = ipGeoCache.get(cacheKey);
  if (cached && now - cached.fetchedAt < IP_GEO_CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 'private, max-age=180');
    res.json(cached.payload);
    return;
  }

  let location: ApproximateLocationPayload | null = null;
  try {
    location = await fetchIpLocationFromIpWhoIs(clientIp);
  } catch {
    location = null;
  }

  if (!location) {
    try {
      location = await fetchIpLocationFromGeoJs(clientIp);
    } catch {
      location = null;
    }
  }

  if (!location) {
    res.status(503).json({
      code: 'IP_GEO_UNAVAILABLE',
      message:
        'Could not estimate your approximate network location right now. Please search for your city above.',
    });
    return;
  }

  if (ipGeoCache.size >= IP_GEO_CACHE_MAX) {
    const oldestKey = ipGeoCache.keys().next().value;
    if (oldestKey) {
      ipGeoCache.delete(oldestKey);
    }
  }
  ipGeoCache.set(cacheKey, { payload: location, fetchedAt: now });

  res.setHeader('Cache-Control', 'private, max-age=180');
  res.json(location);
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
