import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import { createServer as createHttpServer } from 'node:http';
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
    timeZoneId,
    fetchedAtUtc: new Date().toISOString(),
    source: 'live',
    alert,
    forecast,
    hourly,
  };
}

function mapWmoCodeToDisplay(
  code: number,
  isDaytime = true
): { emoji: string; emojiLabel: string; condition: string; summary: string } {
  if (code === 0) {
    return {
      emoji: isDaytime ? '☀️' : '🌙',
      emojiLabel: isDaytime ? 'Clear sky' : 'Clear night',
      condition: isDaytime ? 'Clear & Sunny' : 'Clear Sky',
      summary: 'Calm, clear skies with comfortable visibility throughout the period.',
    };
  }
  if (code === 1) {
    return {
      emoji: isDaytime ? '🌤️' : '🌙',
      emojiLabel: 'Mainly clear',
      condition: 'Mainly Clear',
      summary: 'Bright conditions with only a few passing high clouds.',
    };
  }
  if (code === 2) {
    return {
      emoji: '⛅',
      emojiLabel: 'Partly cloudy',
      condition: 'Partly Cloudy',
      summary: 'A gentle mix of sunshine and scattered cloud cover.',
    };
  }
  if (code === 3) {
    return {
      emoji: '☁️',
      emojiLabel: 'Overcast',
      condition: 'Overcast',
      summary: 'Steady cloud cover keeping sunlight diffused through the day.',
    };
  }
  if (code === 45 || code === 48) {
    return {
      emoji: '🌫️',
      emojiLabel: 'Foggy',
      condition: 'Fog & Mist',
      summary: 'Low mist or fog reducing visibility across open areas.',
    };
  }
  if (code === 51 || code === 53 || code === 55 || code === 56 || code === 57) {
    return {
      emoji: '🌦️',
      emojiLabel: 'Drizzle',
      condition: 'Light Drizzle',
      summary: 'Intermittent light drizzle with damp surfaces expected.',
    };
  }
  if (code === 61 || code === 63 || code === 80 || code === 81) {
    return {
      emoji: '🌧️',
      emojiLabel: 'Rain showers',
      condition: code === 61 || code === 80 ? 'Light Rain' : 'Moderate Rain',
      summary: 'Passing rain showers expected; carry light rain protection.',
    };
  }
  if (code === 65 || code === 66 || code === 67 || code === 82) {
    return {
      emoji: '⛈️',
      emojiLabel: 'Heavy rain',
      condition: 'Heavy Rain',
      summary: 'Heavier rainfall bursts with slick roads and reduced visibility.',
    };
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return {
      emoji: '❄️',
      emojiLabel: 'Snowfall',
      condition: 'Snowfall',
      summary: 'Wintry snow showers and chilly outdoor air.',
    };
  }
  if (code >= 95) {
    return {
      emoji: '⛈️',
      emojiLabel: 'Thunderstorm',
      condition: 'Thunderstorm',
      summary: 'Thunderstorm activity with brief heavy rain and gusty winds.',
    };
  }
  return {
    emoji: '⛅',
    emojiLabel: 'Partly cloudy',
    condition: 'Partly Cloudy',
    summary: 'Mild conditions with variable sky cover.',
  };
}

async function fetchOpenMeteoFullWeatherForCoords(
  lat: number,
  lng: number,
  labels: { city: string; region: string; country: string; placeId?: string }
) {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', lat.toFixed(4));
  url.searchParams.set('longitude', lng.toFixed(4));
  url.searchParams.set(
    'current',
    'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day'
  );
  url.searchParams.set('hourly', 'temperature_2m,weather_code,is_day');
  url.searchParams.set(
    'daily',
    'weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,wind_speed_10m_max,relative_humidity_2m_mean,sunrise,sunset'
  );
  url.searchParams.set('forecast_days', '7');
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('wind_speed_unit', 'kmh');

  const response = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) {
    throw new Error(`Open-Meteo weather fallback failed (${response.status})`);
  }

  const data = (await response.json()) as {
    timezone?: string;
    utc_offset_seconds?: number;
    current?: {
      time?: string;
      temperature_2m?: number;
      apparent_temperature?: number;
      relative_humidity_2m?: number;
      weather_code?: number;
      wind_speed_10m?: number;
      is_day?: number;
    };
    hourly?: {
      time?: string[];
      temperature_2m?: Array<number | null>;
      weather_code?: Array<number | null>;
      is_day?: Array<number | null>;
    };
    daily?: {
      time?: string[];
      weather_code?: Array<number | null>;
      temperature_2m_max?: Array<number | null>;
      temperature_2m_min?: Array<number | null>;
      apparent_temperature_max?: Array<number | null>;
      wind_speed_10m_max?: Array<number | null>;
      relative_humidity_2m_mean?: Array<number | null>;
      sunrise?: Array<string | null>;
      sunset?: Array<string | null>;
    };
  };

  const cur = data.current ?? {};
  const dy = data.daily ?? {};
  const hr = data.hourly ?? {};

  const currentTempC = Math.round(
    typeof cur.temperature_2m === 'number' && Number.isFinite(cur.temperature_2m)
      ? cur.temperature_2m
      : 24
  );
  const currentFeelsLikeC = Math.round(
    typeof cur.apparent_temperature === 'number' &&
      Number.isFinite(cur.apparent_temperature)
      ? cur.apparent_temperature
      : currentTempC
  );
  const currentWindKmh = Math.round(
    typeof cur.wind_speed_10m === 'number' && Number.isFinite(cur.wind_speed_10m)
      ? Math.max(0, cur.wind_speed_10m)
      : 10
  );
  const currentHumidityPct = Math.round(
    typeof cur.relative_humidity_2m === 'number' &&
      Number.isFinite(cur.relative_humidity_2m)
      ? Math.min(100, Math.max(0, cur.relative_humidity_2m))
      : 60
  );
  const currentCode =
    typeof cur.weather_code === 'number' && Number.isFinite(cur.weather_code)
      ? Math.round(cur.weather_code)
      : 2;
  const currentIsDay = cur.is_day === undefined ? true : Boolean(cur.is_day);

  const citySlug = labels.city
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const dailyTimes = Array.isArray(dy.time) ? dy.time : [];
  const forecast = dailyTimes.slice(0, 7).map((isoDate, index) => {
    const parts = String(isoDate || '').split('-').map(Number);
    const dt =
      parts.length === 3 && parts.every(Number.isFinite)
        ? new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
        : new Date();
    const dayShort =
      index === 0
        ? 'Today'
        : new Intl.DateTimeFormat('en-US', {
            weekday: 'short',
            timeZone: 'UTC',
          }).format(dt);
    const dayFull = new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      timeZone: 'UTC',
    }).format(dt);
    const dateLabel = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(dt);

    const maxC = Math.round(
      typeof dy.temperature_2m_max?.[index] === 'number'
        ? (dy.temperature_2m_max[index] as number)
        : currentTempC + 2
    );
    const minC = Math.round(
      typeof dy.temperature_2m_min?.[index] === 'number'
        ? (dy.temperature_2m_min[index] as number)
        : currentTempC - 4
    );
    const code =
      index === 0
        ? currentCode
        : typeof dy.weather_code?.[index] === 'number'
          ? Math.round(dy.weather_code[index] as number)
          : 2;
    const display = mapWmoCodeToDisplay(code, index === 0 ? currentIsDay : true);

    return {
      id: `${citySlug || 'loc'}-om-day-${index}`,
      dayShort,
      dayFull,
      dateLabel,
      emoji: display.emoji,
      emojiLabel: display.emojiLabel,
      condition: display.condition,
      summary: display.summary,
      tempC: index === 0 ? currentTempC : maxC,
      tempMaxC: maxC,
      tempMinC: minC,
      feelsLikeC:
        index === 0
          ? currentFeelsLikeC
          : Math.round(
              typeof dy.apparent_temperature_max?.[index] === 'number'
                ? (dy.apparent_temperature_max[index] as number)
                : maxC
            ),
      windKmh:
        index === 0
          ? currentWindKmh
          : Math.round(
              typeof dy.wind_speed_10m_max?.[index] === 'number'
                ? Math.max(0, dy.wind_speed_10m_max[index] as number)
                : currentWindKmh
            ),
      humidityPct:
        index === 0
          ? currentHumidityPct
          : Math.round(
              typeof dy.relative_humidity_2m_mean?.[index] === 'number'
                ? Math.min(100, Math.max(0, dy.relative_humidity_2m_mean[index] as number))
                : currentHumidityPct
            ),
    };
  });

  const hourlyTimes = Array.isArray(hr.time) ? hr.time : [];
  const curPrefix =
    typeof cur.time === 'string' && cur.time.length >= 13
      ? cur.time.slice(0, 13)
      : '';
  let startHourIdx = 0;
  if (curPrefix && hourlyTimes.length > 0) {
    const found = hourlyTimes.findIndex(
      (t) => typeof t === 'string' && t.startsWith(curPrefix)
    );
    if (found >= 0) {
      startHourIdx = found;
    }
  }

  const hourly = [];
  const hourCount = Math.min(24, Math.max(0, hourlyTimes.length - startHourIdx));
  for (let h = 0; h < hourCount; h += 1) {
    const idx = startHourIdx + h;
    const iso = hourlyTimes[idx] ?? '';
    const match = iso.match(/T(\d{2}):/);
    const hour24 = match ? Number(match[1]) : h % 24;
    const isDayHr =
      hr.is_day?.[idx] !== null && hr.is_day?.[idx] !== undefined
        ? Boolean(hr.is_day[idx])
        : hour24 >= 6 && hour24 < 19;
    const code =
      typeof hr.weather_code?.[idx] === 'number'
        ? Math.round(hr.weather_code[idx] as number)
        : currentCode;
    const display = mapWmoCodeToDisplay(code, isDayHr);

    hourly.push({
      id: `${citySlug || 'loc'}-om-hr-${h}-${hour24}`,
      hour24,
      timeLabel: h === 0 ? 'Now' : formatHourLabel(hour24),
      isCurrentHour: h === 0,
      emoji: display.emoji,
      emojiLabel: display.emojiLabel,
      tempC: Math.round(
        typeof hr.temperature_2m?.[idx] === 'number'
          ? (hr.temperature_2m[idx] as number)
          : currentTempC
      ),
    });
  }

  const sunrise = formatIsoClock12h(dy.sunrise?.[0]);
  const sunset = formatIsoClock12h(dy.sunset?.[0]);

  return {
    id: labels.placeId || `live-${lat.toFixed(3)}-${lng.toFixed(3)}`,
    city: labels.city,
    region: labels.region,
    country: labels.country,
    coordinates: { lat, lng },
    sunrise: sunrise === '--' ? '6:15 AM' : sunrise,
    sunset: sunset === '--' ? '6:00 PM' : sunset,
    timeZoneId:
      typeof data.timezone === 'string' && data.timezone.trim()
        ? data.timezone.trim()
        : undefined,
    utcOffsetSeconds:
      typeof data.utc_offset_seconds === 'number' &&
      Number.isFinite(data.utc_offset_seconds)
        ? data.utc_offset_seconds
        : undefined,
    fetchedAtUtc: new Date().toISOString(),
    source: 'live' as const,
    forecast,
    hourly,
  };
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json());

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'coastal-mist-weather',
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/maps-config', (_req: Request, res: Response) => {
  const apiKey = getMapsApiKey();
  res.json({
    apiKey,
    configured: Boolean(apiKey),
  });
});

app.get('/api/weather/by-city', async (req: Request, res: Response) => {
  const query = String(req.query.q || '').trim().slice(0, 120);
  if (!query) {
    res.status(400).json({
      code: 'EMPTY_QUERY',
      message: 'Please enter a city name to search.',
    });
    return;
  }

  const apiKey = getMapsApiKey();

  if (apiKey) {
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
      return;
    } catch {
      // Seamlessly fall back to keyless Open-Meteo below
    }
  }

  try {
    const matches = await searchOpenMeteoPlaces(query, 1);
    if (matches.length === 0) {
      res.status(404).json({
        code: 'CITY_NOT_FOUND',
        message: `We couldn't find a city matching "${query}". Check the spelling or try a nearby city.`,
      });
      return;
    }
    const best = matches[0];
    const fallbackPayload = await fetchOpenMeteoFullWeatherForCoords(
      best.lat,
      best.lng,
      {
        city: best.name,
        region: best.region,
        country: best.country,
        placeId: best.id,
      }
    );
    res.json(fallbackPayload);
  } catch {
    res.status(503).json({
      code: 'UPSTREAM_ERROR',
      message:
        'Live weather data is temporarily unavailable. Please try again in a moment.',
    });
  }
});

interface KeylessReversePlace {
  name: string;
  region: string;
  country: string;
  isResolved: boolean;
}

interface CachedKeylessReverse {
  place: KeylessReversePlace;
  expiresAt: number;
}

const reverseGeocodeCache = new Map<string, CachedKeylessReverse>();
const REVERSE_GEOCODE_TTL_MS = 30 * 60 * 1000;
const REVERSE_GEOCODE_MAX_ENTRIES = 200;

const GENERIC_LOCATION_PLACEHOLDERS = new Set([
  '',
  'pinned location',
  'selected location',
  'your location',
  'current location',
  'shared location',
]);

function formatCoordPlaceLabel(lat: number, lng: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lngDir = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}°${latDir}, ${Math.abs(lng).toFixed(2)}°${lngDir}`;
}

async function reverseGeocodeCoordsKeyless(
  lat: number,
  lng: number
): Promise<KeylessReversePlace> {
  const roundedLat = Math.round(lat * 10000) / 10000;
  const roundedLng = Math.round(lng * 10000) / 10000;
  const cacheKey = `${roundedLat.toFixed(3)},${roundedLng.toFixed(3)}`;
  const now = Date.now();
  const cached = reverseGeocodeCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.place;
  }

  const fallback: KeylessReversePlace = {
    name: formatCoordPlaceLabel(roundedLat, roundedLng),
    region: '',
    country: '',
    isResolved: false,
  };

  const cacheAndReturn = (resolved: KeylessReversePlace): KeylessReversePlace => {
    if (reverseGeocodeCache.size >= REVERSE_GEOCODE_MAX_ENTRIES) {
      const oldestKey = reverseGeocodeCache.keys().next().value;
      if (oldestKey) {
        reverseGeocodeCache.delete(oldestKey);
      }
    }
    reverseGeocodeCache.set(cacheKey, {
      place: resolved,
      expiresAt: now + REVERSE_GEOCODE_TTL_MS,
    });
    return resolved;
  };

  // 1. Primary keyless reverse geocode via OpenStreetMap Nominatim
  try {
    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('lat', String(roundedLat));
    url.searchParams.set('lon', String(roundedLng));
    url.searchParams.set('zoom', '14');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('accept-language', 'en');

    const upstream = await fetch(url.toString(), {
      headers: {
        'User-Agent': 'CoastalMistWeather/1.0 (map-pin-lookup)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(3500),
    });

    if (upstream.ok) {
      const payload = (await upstream.json()) as {
        error?: unknown;
        name?: unknown;
        address?: Record<string, unknown>;
      };

      if (!payload.error) {
        const addr = payload.address ?? {};
        const pickStr = (...keys: string[]): string => {
          for (const key of keys) {
            const val = addr[key];
            if (typeof val === 'string' && val.trim().length > 0) {
              return val.trim().slice(0, 100);
            }
          }
          return '';
        };

        const locality =
          pickStr(
            'city',
            'town',
            'village',
            'hamlet',
            'suburb',
            'neighbourhood',
            'city_district',
            'municipality',
            'county',
            'state_district'
          ) ||
          (typeof payload.name === 'string' && payload.name.trim().length > 0
            ? payload.name.trim().slice(0, 100)
            : '') ||
          pickStr('state', 'region', 'province', 'country');

        const region = pickStr('state', 'region', 'province');
        const country = pickStr('country');

        if (locality) {
          return cacheAndReturn({
            name: locality,
            region: region && region !== locality ? region : '',
            country: country && country !== locality ? country : '',
            isResolved: true,
          });
        }
      }
    }
  } catch {
    // Fall through to keyless BigDataCloud reverse geocode below
  }

  // 2. Keyless backup via BigDataCloud (also resolves rural areas, lakes, and seas/oceans)
  try {
    const bdcUrl = new URL(
      'https://api.bigdatacloud.net/data/reverse-geocode-client'
    );
    bdcUrl.searchParams.set('latitude', String(roundedLat));
    bdcUrl.searchParams.set('longitude', String(roundedLng));
    bdcUrl.searchParams.set('localityLanguage', 'en');

    const bdcResp = await fetch(bdcUrl.toString(), {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(3000),
    });

    if (bdcResp.ok) {
      const bdc = (await bdcResp.json()) as {
        city?: unknown;
        locality?: unknown;
        principalSubdivision?: unknown;
        countryName?: unknown;
        localityInfo?: {
          informative?: Array<{ name?: unknown; order?: unknown }>;
        };
      };

      const clean = (v: unknown): string =>
        typeof v === 'string' ? v.trim().slice(0, 100) : '';

      const informativeName = Array.isArray(bdc.localityInfo?.informative)
        ? clean(
            bdc.localityInfo?.informative.find(
              (item) => typeof item?.name === 'string' && item.name.trim()
            )?.name
          )
        : '';

      const locality =
        clean(bdc.city) ||
        clean(bdc.locality) ||
        clean(bdc.principalSubdivision) ||
        clean(bdc.countryName) ||
        informativeName;

      const region = clean(bdc.principalSubdivision);
      const country = clean(bdc.countryName);

      if (locality) {
        return cacheAndReturn({
          name: locality,
          region: region && region !== locality ? region : '',
          country: country && country !== locality ? country : '',
          isResolved: true,
        });
      }
    }
  } catch {
    // Keep coordinate fallback if all reverse geocoders fail
  }

  return fallback;
}

app.get('/api/weather/by-coords', async (req: Request, res: Response) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const rawCity = String(req.query.city || '').trim().slice(0, 120);
  const fallbackCity = rawCity || 'Current Location';
  const fallbackRegion = String(req.query.region || '').trim().slice(0, 100);
  const fallbackCountry = String(req.query.country || '').trim().slice(0, 100);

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

  const isGenericFallback = GENERIC_LOCATION_PLACEHOLDERS.has(
    rawCity.toLowerCase()
  );

  let resolvedLabels: {
    city: string;
    region: string;
    country: string;
    placeId?: string;
  } = {
    city: isGenericFallback ? formatCoordPlaceLabel(lat, lng) : fallbackCity,
    region: fallbackRegion || `${lat.toFixed(2)}°, ${lng.toFixed(2)}°`,
    country: fallbackCountry,
  };

  let keylessResolved = false;

  // Always resolve pinned/generic coordinates via keyless reverse geocoding (0 Google Maps credits)
  if (isGenericFallback || (!fallbackRegion && !fallbackCountry)) {
    const keylessPlace = await reverseGeocodeCoordsKeyless(lat, lng);
    if (keylessPlace.isResolved) {
      keylessResolved = true;
      resolvedLabels = {
        city: isGenericFallback ? keylessPlace.name : fallbackCity,
        region:
          fallbackRegion ||
          keylessPlace.region ||
          (keylessPlace.country ? '' : `${lat.toFixed(2)}°, ${lng.toFixed(2)}°`),
        country: fallbackCountry || keylessPlace.country,
      };
    }
  }

  const apiKey = getMapsApiKey();
  if (apiKey) {
    try {
      // Only use Google reverse geocoding as a backup if keyless lookup found nothing
      if (isGenericFallback && !keylessResolved) {
        try {
          const reverseMatch = await fetchGeocodeReverse(lat, lng, apiKey);
          if (reverseMatch) {
            resolvedLabels = extractLocationLabels(
              reverseMatch,
              resolvedLabels.city
            );
          }
        } catch (geoErr: unknown) {
          const quotaErr = geoErr as Partial<QuotaErrorPayload>;
          if (quotaErr?.isQuota) {
            throw geoErr;
          }
        }
      }

      const weatherPayload = await fetchFullWeatherForCoords(
        lat,
        lng,
        resolvedLabels,
        apiKey
      );

      res.json(weatherPayload);
      return;
    } catch {
      // Seamlessly fall back to keyless Open-Meteo below while keeping resolvedLabels
    }
  }

  try {
    const fallbackPayload = await fetchOpenMeteoFullWeatherForCoords(
      lat,
      lng,
      resolvedLabels
    );
    res.json(fallbackPayload);
  } catch {
    res.status(503).json({
      code: 'UPSTREAM_ERROR',
      message:
        'Unable to reach the live weather service for these coordinates right now.',
    });
  }
});

interface RadarTimelinePoint {
  path: string;
  time: number;
}

interface CachedRadarManifest {
  host: string;
  path: string;
  time: number;
  frames: RadarTimelinePoint[];
  fetchedAt: number;
}

interface CachedRadarTile {
  buffer: Buffer;
  fetchedAt: number;
}

const RADAR_MANIFEST_TTL_MS = 3 * 60 * 1000;
const RADAR_TILE_TTL_MS = 10 * 60 * 1000;
const RADAR_TILE_CACHE_MAX = 300;
const RADAR_MAX_NATIVE_ZOOM = 7;
const NASA_LAYER_MAX_NATIVE_ZOOM = 6;
const NASA_LAYER_TILE_TTL_MS = 15 * 60 * 1000;
const NASA_LAYER_TILE_CACHE_MAX = 300;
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
  const validFrames: RadarTimelinePoint[] = pastFrames
    .filter(
      (frame): frame is { path: string; time: number } =>
        Boolean(frame) &&
        typeof frame.path === 'string' &&
        RADAR_PATH_PATTERN.test(frame.path) &&
        typeof frame.time === 'number' &&
        Number.isFinite(frame.time)
    )
    .slice(-13);

  const latestFrame = validFrames[validFrames.length - 1];

  if (!latestFrame) {
    throw new Error('RainViewer manifest returned no valid radar frames');
  }

  cachedRadarManifest = {
    host,
    path: latestFrame.path,
    time: latestFrame.time,
    frames: validFrames,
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
      frames: manifest.frames,
      maxNativeZoom: RADAR_MAX_NATIVE_ZOOM,
    });
  } catch {
    if (cachedRadarManifest) {
      res.json({
        path: cachedRadarManifest.path,
        time: cachedRadarManifest.time,
        frames: cachedRadarManifest.frames,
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

const NASA_GIBS_LAYERS: Record<
  string,
  {
    layerName: string;
    fallbackLayerName?: string;
    useCompletedMosaicDate?: boolean;
  }
> = {
  'global-rain': {
    layerName: 'IMERG_Precipitation_Rate',
    useCompletedMosaicDate: false,
  },
  clouds: {
    layerName: 'MODIS_Aqua_Cloud_Top_Height_Day',
    useCompletedMosaicDate: true,
  },
  temp: {
    layerName: 'AIRS_L3_Surface_Air_Temperature_Daily_Day',
    fallbackLayerName: 'MERRA2_2m_Air_Temperature_Monthly',
    useCompletedMosaicDate: false,
  },
};

const MAP_LABEL_SERVICES: Record<string, string> = {
  light:
    'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places_Alternate/MapServer/tile',
  dark: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile',
};

const MAP_LABEL_MAX_ZOOM = 18;
const MAP_LABEL_TILE_TTL_MS = 60 * 60 * 1000;
const MAP_LABEL_TILE_CACHE_MAX = 400;

function getCompletedGlobalMosaicDate(): string {
  // 36 hours behind UTC guarantees a 100% completed polar-orbiting global mosaic with zero swath gaps
  return new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const nasaLayerTileCache = new Map<string, CachedRadarTile>();
const mapLabelTileCache = new Map<string, CachedRadarTile>();

app.get(
  '/api/weather-layer/tile/:layer/:z/:x/:y',
  async (req: Request, res: Response) => {
    const layerKey = String(req.params.layer || '').trim();
    const layerConfig = NASA_GIBS_LAYERS[layerKey];
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y);

    if (
      !layerConfig ||
      !Number.isInteger(z) ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      z < 0 ||
      z > NASA_LAYER_MAX_NATIVE_ZOOM
    ) {
      res.status(400).end();
      return;
    }

    const maxCoord = 1 << z;
    if (x < 0 || x >= maxCoord || y < 0 || y >= maxCoord) {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=600');
      res.send(TRANSPARENT_PNG_1X1);
      return;
    }

    const timeSegment = layerConfig.useCompletedMosaicDate
      ? getCompletedGlobalMosaicDate()
      : 'default';
    const cacheKey = `${layerKey}:${timeSegment}:${z}:${x}:${y}`;
    const now = Date.now();
    const cached = nasaLayerTileCache.get(cacheKey);
    if (cached && now - cached.fetchedAt < NASA_LAYER_TILE_TTL_MS) {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=600');
      res.send(cached.buffer);
      return;
    }

    // NASA GIBS WMTS uses /{z}/{y}/{x}.png ordering
    const buildTileUrl = (layerName: string, dateSegment: string) =>
      `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${layerName}/default/${dateSegment}/GoogleMapsCompatible_Level6/${z}/${y}/${x}.png`;

    try {
      let upstream = await fetch(
        buildTileUrl(layerConfig.layerName, timeSegment),
        {
          signal: AbortSignal.timeout(7000),
        }
      );

      if (
        (upstream.status === 404 || upstream.status === 400) &&
        timeSegment !== 'default'
      ) {
        upstream = await fetch(buildTileUrl(layerConfig.layerName, 'default'), {
          signal: AbortSignal.timeout(7000),
        });
      }

      if (
        (!upstream.ok || upstream.status === 204) &&
        layerConfig.fallbackLayerName
      ) {
        upstream = await fetch(
          buildTileUrl(layerConfig.fallbackLayerName, 'default'),
          {
            signal: AbortSignal.timeout(7000),
          }
        );
      }

      if (upstream.status === 404 || upstream.status === 204) {
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.send(TRANSPARENT_PNG_1X1);
        return;
      }

      if (!upstream.ok) {
        res.status(502).end();
        return;
      }

      const arrayBuffer = await upstream.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      if (nasaLayerTileCache.size >= NASA_LAYER_TILE_CACHE_MAX) {
        const oldestKey = nasaLayerTileCache.keys().next().value;
        if (oldestKey) {
          nasaLayerTileCache.delete(oldestKey);
        }
      }
      nasaLayerTileCache.set(cacheKey, { buffer, fetchedAt: now });

      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=600');
      res.send(buffer);
    } catch {
      res.status(502).end();
    }
  }
);

app.get(
  '/api/map-labels/tile/:theme/:z/:x/:y',
  async (req: Request, res: Response) => {
    const theme = String(req.params.theme || '').trim();
    const serviceBase = MAP_LABEL_SERVICES[theme];
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y);

    if (
      !serviceBase ||
      !Number.isInteger(z) ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      z < 0 ||
      z > MAP_LABEL_MAX_ZOOM
    ) {
      res.status(400).end();
      return;
    }

    const maxCoord = 1 << z;
    if (x < 0 || x >= maxCoord || y < 0 || y >= maxCoord) {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(TRANSPARENT_PNG_1X1);
      return;
    }

    const cacheKey = `${theme}:${z}:${x}:${y}`;
    const now = Date.now();
    const cached = mapLabelTileCache.get(cacheKey);
    if (cached && now - cached.fetchedAt < MAP_LABEL_TILE_TTL_MS) {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(cached.buffer);
      return;
    }

    // ArcGIS REST tile endpoints use /{z}/{y}/{x} ordering
    const tileUrl = `${serviceBase}/${z}/${y}/${x}`;

    try {
      const upstream = await fetch(tileUrl, {
        signal: AbortSignal.timeout(7000),
      });

      if (upstream.status === 404 || upstream.status === 204) {
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=600');
        res.send(TRANSPARENT_PNG_1X1);
        return;
      }

      if (!upstream.ok) {
        res.status(502).end();
        return;
      }

      const arrayBuffer = await upstream.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      if (mapLabelTileCache.size >= MAP_LABEL_TILE_CACHE_MAX) {
        const oldestKey = mapLabelTileCache.keys().next().value;
        if (oldestKey) {
          mapLabelTileCache.delete(oldestKey);
        }
      }
      mapLabelTileCache.set(cacheKey, { buffer, fetchedAt: now });

      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buffer);
    } catch {
      res.status(502).end();
    }
  }
);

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

/* ==========================================================================
   Zero-Cost Weather-Along-Route Planner (OSRM + Open-Meteo, 0 API keys)
   ========================================================================== */

type RouteTravelMode = 'driving' | 'cycling' | 'walking';

interface RoutePlaceSuggestion {
  id: string;
  name: string;
  region: string;
  country: string;
  lat: number;
  lng: number;
}

interface RouteCheckpointHourlySeries {
  timeUtc: string[];
  tempC: number[];
  feelsLikeC: number[];
  precipProb: number[];
  precipMm: number[];
  weatherCode: number[];
  windKmh: number[];
  windGustKmh: number[];
  visibilityKm: number[];
  uvIndex: number[];
  cloudCoverPct: number[];
}

interface RouteDestinationDailyDay {
  dateIso: string;
  weatherCode: number;
  tempMaxC: number;
  tempMinC: number;
  feelsLikeMaxC: number;
  feelsLikeMinC: number;
  precipProbMax: number;
  precipSumMm: number;
  windMaxKmh: number;
  uvIndexMax: number;
  cloudCoverMeanPct: number;
  eveningCloudCoverPct: number;
  sunriseUtc: string;
  sunsetUtc: string;
}

interface RoutePlanCheckpoint {
  id: string;
  index: number;
  label: string;
  isOrigin: boolean;
  isDestination: boolean;
  lat: number;
  lng: number;
  distanceKmFromStart: number;
  elapsedSec: number;
  geometryIndex: number;
  hourly: RouteCheckpointHourlySeries;
}

interface RoutePlanPayload {
  origin: RoutePlaceSuggestion;
  destination: RoutePlaceSuggestion;
  mode: RouteTravelMode;
  distanceKm: number;
  durationSec: number;
  durationEstimated: boolean;
  geometry: Array<[number, number]>;
  checkpoints: RoutePlanCheckpoint[];
  destinationDaily5: RouteDestinationDailyDay[];
  routingProvider: string;
  generatedAtUtc: string;
}

const ROUTE_GEOCODE_CACHE_TTL_MS = 10 * 60 * 1000;
const ROUTE_GEOCODE_CACHE_MAX = 150;
const routeGeocodeCache = new Map<
  string,
  { results: RoutePlaceSuggestion[]; fetchedAt: number }
>();

const ROUTE_PLAN_CACHE_TTL_MS = 5 * 60 * 1000;
const ROUTE_PLAN_CACHE_MAX = 60;
const routePlanCache = new Map<
  string,
  { payload: RoutePlanPayload; fetchedAt: number }
>();

function isValidCoordPair(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function searchOpenMeteoPlaces(
  rawQuery: string,
  count = 6
): Promise<RoutePlaceSuggestion[]> {
  const trimmed = rawQuery.trim();
  if (trimmed.length < 2 || trimmed.length > 120) {
    return [];
  }

  const cacheKey = `${trimmed.toLowerCase()}:${count}`;
  const now = Date.now();
  const cached = routeGeocodeCache.get(cacheKey);
  if (cached && now - cached.fetchedAt < ROUTE_GEOCODE_CACHE_TTL_MS) {
    return cached.results;
  }

  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.searchParams.set('name', trimmed);
  url.searchParams.set('count', String(Math.min(Math.max(count, 1), 8)));
  url.searchParams.set('language', 'en');
  url.searchParams.set('format', 'json');

  const response = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(6000),
  });

  if (!response.ok) {
    throw new Error(`Open-Meteo geocoding failed (${response.status})`);
  }

  const data = (await response.json()) as {
    results?: Array<{
      id?: number;
      name?: string;
      admin1?: string;
      country?: string;
      latitude?: number;
      longitude?: number;
    }>;
  };

  const results: RoutePlaceSuggestion[] = Array.isArray(data.results)
    ? data.results
        .filter(
          (item) =>
            typeof item.name === 'string' &&
            item.name.trim().length > 0 &&
            isValidCoordPair(item.latitude, item.longitude)
        )
        .map((item, idx) => ({
          id: String(
            item.id ??
              `om-${item.latitude!.toFixed(3)}-${item.longitude!.toFixed(3)}-${idx}`
          ),
          name: item.name!.trim(),
          region: typeof item.admin1 === 'string' ? item.admin1.trim() : '',
          country: typeof item.country === 'string' ? item.country.trim() : '',
          lat: item.latitude!,
          lng: item.longitude!,
        }))
    : [];

  if (routeGeocodeCache.size >= ROUTE_GEOCODE_CACHE_MAX) {
    const oldestKey = routeGeocodeCache.keys().next().value;
    if (oldestKey) {
      routeGeocodeCache.delete(oldestKey);
    }
  }
  routeGeocodeCache.set(cacheKey, { results, fetchedAt: now });

  return results;
}

interface OsrmRouteResult {
  distanceMeters: number;
  durationSec: number;
  durationEstimated: boolean;
  coordsLatLng: Array<[number, number]>;
  provider: string;
}

async function fetchOsrmCandidate(
  baseUrl: string,
  origin: { lat: number; lng: number },
  dest: { lat: number; lng: number },
  providerLabel: string,
  fallbackSpeedKmh?: number
): Promise<OsrmRouteResult | null> {
  const coordPath = `${origin.lng.toFixed(5)},${origin.lat.toFixed(5)};${dest.lng.toFixed(5)},${dest.lat.toFixed(5)}`;
  const url = `${baseUrl}/${coordPath}?overview=full&geometries=geojson&steps=false`;

  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'CoastalMistWeather/1.0 (Weather-Along-Route Planner)',
    },
    signal: AbortSignal.timeout(9000),
  });

  if (!response.ok) {
    return null;
  }

  const body = (await response.json()) as {
    code?: string;
    routes?: Array<{
      distance?: number;
      duration?: number;
      geometry?: {
        type?: string;
        coordinates?: Array<[number, number]>;
      };
    }>;
  };

  if (body.code === 'NoRoute' || body.code === 'NoSegment') {
    throw new Error('NO_ROUTE');
  }

  const best = body.routes?.[0];
  const rawCoords = best?.geometry?.coordinates;
  if (
    !best ||
    typeof best.distance !== 'number' ||
    typeof best.duration !== 'number' ||
    !Array.isArray(rawCoords) ||
    rawCoords.length < 2
  ) {
    return null;
  }

  const coordsLatLng: Array<[number, number]> = [];
  for (const pair of rawCoords) {
    if (
      Array.isArray(pair) &&
      pair.length >= 2 &&
      isValidCoordPair(pair[1], pair[0])
    ) {
      coordsLatLng.push([pair[1], pair[0]]);
    }
  }

  if (coordsLatLng.length < 2) {
    return null;
  }

  const estimatedDurationSec = fallbackSpeedKmh
    ? Math.max(60, Math.round((best.distance / 1000 / fallbackSpeedKmh) * 3600))
    : Math.max(60, Math.round(best.duration));

  return {
    distanceMeters: best.distance,
    durationSec: estimatedDurationSec,
    durationEstimated: Boolean(fallbackSpeedKmh),
    coordsLatLng,
    provider: providerLabel,
  };
}

async function fetchPublicOsrmRoute(
  origin: { lat: number; lng: number },
  dest: { lat: number; lng: number },
  mode: RouteTravelMode
): Promise<OsrmRouteResult> {
  const attempts: Array<{
    baseUrl: string;
    label: string;
    fallbackSpeedKmh?: number;
  }> =
    mode === 'cycling'
      ? [
          {
            baseUrl: 'https://routing.openstreetmap.de/routed-bike/route/v1/driving',
            label: 'OpenStreetMap Cycling (OSRM)',
          },
          {
            baseUrl: 'https://router.project-osrm.org/route/v1/driving',
            label: 'OSRM Public Router (estimated cycling pace)',
            fallbackSpeedKmh: 18,
          },
        ]
      : mode === 'walking'
        ? [
            {
              baseUrl: 'https://routing.openstreetmap.de/routed-foot/route/v1/driving',
              label: 'OpenStreetMap Walking (OSRM)',
            },
            {
              baseUrl: 'https://router.project-osrm.org/route/v1/driving',
              label: 'OSRM Public Router (estimated walking pace)',
              fallbackSpeedKmh: 4.8,
            },
          ]
        : [
            {
              baseUrl: 'https://router.project-osrm.org/route/v1/driving',
              label: 'OSRM Public Router',
            },
            {
              baseUrl: 'https://routing.openstreetmap.de/routed-car/route/v1/driving',
              label: 'OpenStreetMap Driving (OSRM)',
            },
          ];

  let sawNoRoute = false;

  for (const candidate of attempts) {
    try {
      const result = await fetchOsrmCandidate(
        candidate.baseUrl,
        origin,
        dest,
        candidate.label,
        candidate.fallbackSpeedKmh
      );
      if (result) {
        return result;
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'NO_ROUTE') {
        sawNoRoute = true;
      }
    }
  }

  if (sawNoRoute) {
    throw new Error('NO_ROUTE');
  }

  throw new Error('ROUTING_UNAVAILABLE');
}

function sampleRouteCheckpoints(
  fullGeometry: Array<[number, number]>,
  totalDistanceMeters: number,
  totalDurationSec: number,
  originName: string,
  destinationName: string
): {
  simplifiedGeometry: Array<[number, number]>;
  sampledPoints: Array<{
    id: string;
    index: number;
    label: string;
    isOrigin: boolean;
    isDestination: boolean;
    lat: number;
    lng: number;
    distanceKmFromStart: number;
    elapsedSec: number;
    geometryIndex: number;
  }>;
} {
  const cumulativeMeters: number[] = [0];
  for (let i = 1; i < fullGeometry.length; i += 1) {
    const seg = haversineMeters(
      fullGeometry[i - 1][0],
      fullGeometry[i - 1][1],
      fullGeometry[i][0],
      fullGeometry[i][1]
    );
    cumulativeMeters.push(cumulativeMeters[i - 1] + seg);
  }

  const measuredTotal = Math.max(
    cumulativeMeters[cumulativeMeters.length - 1] || 1,
    1
  );
  const totalKm = Math.max(totalDistanceMeters, measuredTotal) / 1000;

  const checkpointCount =
    totalKm < 35 ? 4 : totalKm < 180 ? 5 : totalKm < 450 ? 6 : 7;

  const rawCheckpointGeomIndices: number[] = [];
  for (let k = 0; k < checkpointCount; k += 1) {
    if (k === 0) {
      rawCheckpointGeomIndices.push(0);
      continue;
    }
    if (k === checkpointCount - 1) {
      rawCheckpointGeomIndices.push(fullGeometry.length - 1);
      continue;
    }

    const targetMeters = (measuredTotal * k) / (checkpointCount - 1);
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < cumulativeMeters.length; i += 1) {
      const diff = Math.abs(cumulativeMeters[i] - targetMeters);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    rawCheckpointGeomIndices.push(bestIdx);
  }

  // Downsample long geometries to <= 420 points while guaranteeing all checkpoint indices are kept
  const maxPoints = 420;
  const keepIndices = new Set<number>(rawCheckpointGeomIndices);
  keepIndices.add(0);
  keepIndices.add(fullGeometry.length - 1);

  if (fullGeometry.length <= maxPoints) {
    for (let i = 0; i < fullGeometry.length; i += 1) {
      keepIndices.add(i);
    }
  } else {
    const stride = (fullGeometry.length - 1) / (maxPoints - 1);
    for (let i = 0; i < maxPoints; i += 1) {
      keepIndices.add(Math.min(fullGeometry.length - 1, Math.round(i * stride)));
    }
  }

  const sortedKeep = Array.from(keepIndices).sort((a, b) => a - b);
  const oldToNewIndex = new Map<number, number>();
  const simplifiedGeometry: Array<[number, number]> = sortedKeep.map(
    (oldIdx, newIdx) => {
      oldToNewIndex.set(oldIdx, newIdx);
      return [
        Math.round(fullGeometry[oldIdx][0] * 100000) / 100000,
        Math.round(fullGeometry[oldIdx][1] * 100000) / 100000,
      ];
    }
  );

  const sampledPoints = rawCheckpointGeomIndices.map((geomIdx, idx) => {
    const isOrigin = idx === 0;
    const isDestination = idx === rawCheckpointGeomIndices.length - 1;
    const fraction = cumulativeMeters[geomIdx] / measuredTotal;
    const distanceKmFromStart =
      Math.round((totalDistanceMeters / 1000) * fraction * 10) / 10;
    const elapsedSec = isOrigin
      ? 0
      : isDestination
        ? Math.round(totalDurationSec)
        : Math.round(totalDurationSec * fraction);

    const [lat, lng] = fullGeometry[geomIdx];
    const pct = Math.round(fraction * 100);
    const label = isOrigin
      ? originName
      : isDestination
        ? destinationName
        : `Checkpoint ${idx} · ${pct}% along route`;

    return {
      id: `cp-${idx}`,
      index: idx,
      label,
      isOrigin,
      isDestination,
      lat: Math.round(lat * 10000) / 10000,
      lng: Math.round(lng * 10000) / 10000,
      distanceKmFromStart,
      elapsedSec,
      geometryIndex: oldToNewIndex.get(geomIdx) ?? 0,
    };
  });

  return { simplifiedGeometry, sampledPoints };
}

interface RawOpenMeteoHourlyBlock {
  hourly?: {
    time?: string[];
    temperature_2m?: Array<number | null>;
    apparent_temperature?: Array<number | null>;
    precipitation_probability?: Array<number | null>;
    precipitation?: Array<number | null>;
    weather_code?: Array<number | null>;
    wind_speed_10m?: Array<number | null>;
    wind_gusts_10m?: Array<number | null>;
    visibility?: Array<number | null>;
    uv_index?: Array<number | null>;
    cloud_cover?: Array<number | null>;
  };
  daily?: {
    time?: string[];
    weather_code?: Array<number | null>;
    temperature_2m_max?: Array<number | null>;
    temperature_2m_min?: Array<number | null>;
    apparent_temperature_max?: Array<number | null>;
    apparent_temperature_min?: Array<number | null>;
    precipitation_probability_max?: Array<number | null>;
    precipitation_sum?: Array<number | null>;
    wind_speed_10m_max?: Array<number | null>;
    uv_index_max?: Array<number | null>;
    sunrise?: Array<string | null>;
    sunset?: Array<string | null>;
  };
}

function normalizeHourlySeries(
  block: RawOpenMeteoHourlyBlock | undefined
): RouteCheckpointHourlySeries {
  const h = block?.hourly;
  const times = Array.isArray(h?.time) ? h.time : [];

  const timeUtc: string[] = [];
  const tempC: number[] = [];
  const feelsLikeC: number[] = [];
  const precipProb: number[] = [];
  const precipMm: number[] = [];
  const weatherCode: number[] = [];
  const windKmh: number[] = [];
  const windGustKmh: number[] = [];
  const visibilityKm: number[] = [];
  const uvIndex: number[] = [];
  const cloudCoverPct: number[] = [];

  for (let i = 0; i < times.length; i += 1) {
    const rawTime = times[i];
    if (typeof rawTime !== 'string') {
      continue;
    }
    timeUtc.push(rawTime.endsWith('Z') ? rawTime : `${rawTime}Z`);
    const t = toFiniteNumber(h?.temperature_2m?.[i]) ?? 20;
    const fl = toFiniteNumber(h?.apparent_temperature?.[i]) ?? t;
    const pp = toFiniteNumber(h?.precipitation_probability?.[i]) ?? 0;
    const pm = toFiniteNumber(h?.precipitation?.[i]) ?? 0;
    const wc = toFiniteNumber(h?.weather_code?.[i]) ?? 0;
    const ws = toFiniteNumber(h?.wind_speed_10m?.[i]) ?? 0;
    const wg = toFiniteNumber(h?.wind_gusts_10m?.[i]) ?? ws;
    const visMeters = toFiniteNumber(h?.visibility?.[i]) ?? 10000;
    const uv = toFiniteNumber(h?.uv_index?.[i]) ?? 0;
    const cc = toFiniteNumber(h?.cloud_cover?.[i]) ?? 25;

    tempC.push(Math.round(t * 10) / 10);
    feelsLikeC.push(Math.round(fl * 10) / 10);
    precipProb.push(Math.max(0, Math.min(100, Math.round(pp))));
    precipMm.push(Math.max(0, Math.round(pm * 10) / 10));
    weatherCode.push(Math.round(wc));
    windKmh.push(Math.max(0, Math.round(ws)));
    windGustKmh.push(Math.max(0, Math.round(wg)));
    visibilityKm.push(Math.max(0.1, Math.round((visMeters / 1000) * 10) / 10));
    uvIndex.push(Math.max(0, Math.round(uv * 10) / 10));
    cloudCoverPct.push(Math.max(0, Math.min(100, Math.round(cc))));
  }

  return {
    timeUtc,
    tempC,
    feelsLikeC,
    precipProb,
    precipMm,
    weatherCode,
    windKmh,
    windGustKmh,
    visibilityKm,
    uvIndex,
    cloudCoverPct,
  };
}

function normalizeDestinationDaily5(
  block: RawOpenMeteoHourlyBlock | undefined,
  destHourly: RouteCheckpointHourlySeries
): RouteDestinationDailyDay[] {
  const d = block?.daily;
  const dates = Array.isArray(d?.time) ? d.time : [];
  const hourlyMs = destHourly.timeUtc.map((iso) => Date.parse(iso));
  const days: RouteDestinationDailyDay[] = [];

  for (let i = 0; i < Math.min(5, dates.length); i += 1) {
    const dateIso = dates[i];
    if (typeof dateIso !== 'string' || !dateIso) {
      continue;
    }
    const rawSunrise = d?.sunrise?.[i];
    const rawSunset = d?.sunset?.[i];
    const sunriseUtc =
      typeof rawSunrise === 'string' && rawSunrise
        ? rawSunrise.endsWith('Z')
          ? rawSunrise
          : `${rawSunrise}Z`
        : `${dateIso}T06:00:00Z`;
    const sunsetUtc =
      typeof rawSunset === 'string' && rawSunset
        ? rawSunset.endsWith('Z')
          ? rawSunset
          : `${rawSunset}Z`
        : `${dateIso}T18:00:00Z`;

    const sunriseMs = Date.parse(sunriseUtc);
    const sunsetMs = Date.parse(sunsetUtc);
    const dayStartMs = Number.isFinite(sunriseMs)
      ? sunriseMs
      : Date.parse(`${dateIso}T00:00:00Z`);
    const dayEndMs = Number.isFinite(sunsetMs)
      ? sunsetMs
      : dayStartMs + 12 * 3600 * 1000;
    const eveningStartMs = Number.isFinite(sunsetMs)
      ? sunsetMs + 30 * 60 * 1000
      : Date.parse(`${dateIso}T19:00:00Z`);
    const eveningEndMs = eveningStartMs + 4 * 3600 * 1000;

    let dayCloudSum = 0;
    let dayCloudCount = 0;
    let eveningCloudSum = 0;
    let eveningCloudCount = 0;

    for (let hIdx = 0; hIdx < hourlyMs.length; hIdx += 1) {
      const tMs = hourlyMs[hIdx];
      if (!Number.isFinite(tMs)) continue;
      const cc = destHourly.cloudCoverPct[hIdx] ?? 30;
      if (tMs >= dayStartMs && tMs <= dayEndMs) {
        dayCloudSum += cc;
        dayCloudCount += 1;
      }
      if (tMs >= eveningStartMs && tMs <= eveningEndMs) {
        eveningCloudSum += cc;
        eveningCloudCount += 1;
      }
    }

    const cloudCoverMeanPct =
      dayCloudCount > 0 ? Math.round(dayCloudSum / dayCloudCount) : 30;
    const eveningCloudCoverPct =
      eveningCloudCount > 0
        ? Math.round(eveningCloudSum / eveningCloudCount)
        : cloudCoverMeanPct;

    const tMax = toFiniteNumber(d?.temperature_2m_max?.[i]) ?? 26;
    const tMin = toFiniteNumber(d?.temperature_2m_min?.[i]) ?? Math.min(tMax - 6, 18);
    const flMax = toFiniteNumber(d?.apparent_temperature_max?.[i]) ?? tMax;
    const flMin = toFiniteNumber(d?.apparent_temperature_min?.[i]) ?? tMin;

    days.push({
      dateIso,
      weatherCode: Math.round(toFiniteNumber(d?.weather_code?.[i]) ?? 0),
      tempMaxC: Math.round(tMax * 10) / 10,
      tempMinC: Math.round(tMin * 10) / 10,
      feelsLikeMaxC: Math.round(flMax * 10) / 10,
      feelsLikeMinC: Math.round(flMin * 10) / 10,
      precipProbMax: Math.max(
        0,
        Math.min(100, Math.round(toFiniteNumber(d?.precipitation_probability_max?.[i]) ?? 0))
      ),
      precipSumMm: Math.max(
        0,
        Math.round((toFiniteNumber(d?.precipitation_sum?.[i]) ?? 0) * 10) / 10
      ),
      windMaxKmh: Math.max(
        0,
        Math.round(toFiniteNumber(d?.wind_speed_10m_max?.[i]) ?? 0)
      ),
      uvIndexMax: Math.max(
        0,
        Math.round((toFiniteNumber(d?.uv_index_max?.[i]) ?? 0) * 10) / 10
      ),
      cloudCoverMeanPct,
      eveningCloudCoverPct,
      sunriseUtc,
      sunsetUtc,
    });
  }

  return days;
}

async function fetchBatchedOpenMeteoWeather(
  points: Array<{ lat: number; lng: number }>
): Promise<{
  hourlySeriesList: RouteCheckpointHourlySeries[];
  destinationDaily5: RouteDestinationDailyDay[];
}> {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set(
    'latitude',
    points.map((pt) => pt.lat.toFixed(4)).join(',')
  );
  url.searchParams.set(
    'longitude',
    points.map((pt) => pt.lng.toFixed(4)).join(',')
  );
  url.searchParams.set(
    'hourly',
    'temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,visibility,uv_index,cloud_cover'
  );
  url.searchParams.set(
    'daily',
    'weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max,uv_index_max,sunrise,sunset'
  );
  url.searchParams.set('forecast_days', '5');
  url.searchParams.set('timezone', 'UTC');
  url.searchParams.set('wind_speed_unit', 'kmh');

  const response = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) {
    throw new Error(`Open-Meteo weather failed (${response.status})`);
  }

  const body = (await response.json()) as
    | RawOpenMeteoHourlyBlock
    | RawOpenMeteoHourlyBlock[];

  const blocks = Array.isArray(body) ? body : [body];
  const hourlySeriesList = points.map((_, idx) =>
    normalizeHourlySeries(blocks[idx] ?? blocks[0])
  );
  const destBlock = blocks[points.length - 1] ?? blocks[blocks.length - 1] ?? blocks[0];
  const destHourly =
    hourlySeriesList[hourlySeriesList.length - 1] ?? hourlySeriesList[0];
  const destinationDaily5 = normalizeDestinationDaily5(destBlock, destHourly);

  return { hourlySeriesList, destinationDaily5 };
}

app.get('/api/route/geocode', async (req: Request, res: Response) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2 || q.length > 120) {
    res.json({ results: [] });
    return;
  }

  try {
    const results = await searchOpenMeteoPlaces(q, 6);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ results });
  } catch {
    res.status(503).json({
      code: 'GEOCODE_UNAVAILABLE',
      message: 'Place lookup is temporarily unavailable. Please try again.',
    });
  }
});

app.get('/api/route/reverse-geocode', async (req: Request, res: Response) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);

  if (!isValidCoordPair(lat, lng)) {
    res.status(400).json({
      code: 'INVALID_COORDS',
      message: 'Valid latitude and longitude are required.',
    });
    return;
  }

  const roundedLat = Math.round(lat * 10000) / 10000;
  const roundedLng = Math.round(lng * 10000) / 10000;
  const resolved = await reverseGeocodeCoordsKeyless(roundedLat, roundedLng);

  const place: RoutePlaceSuggestion = {
    id: `pin-${roundedLat.toFixed(4)}-${roundedLng.toFixed(4)}`,
    name: resolved.name,
    region: resolved.region,
    country: resolved.country,
    lat: roundedLat,
    lng: roundedLng,
  };

  res.setHeader(
    'Cache-Control',
    resolved.isResolved ? 'public, max-age=600' : 'public, max-age=60'
  );
  res.json({ place });
});

interface IncomingRouteEndpoint {
  query?: unknown;
  name?: unknown;
  region?: unknown;
  country?: unknown;
  lat?: unknown;
  lng?: unknown;
}

async function resolveRouteEndpoint(
  raw: IncomingRouteEndpoint | undefined,
  roleLabel: 'origin' | 'destination'
): Promise<RoutePlaceSuggestion> {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`INVALID_${roleLabel.toUpperCase()}`);
  }

  if (
    typeof raw.lat === 'number' &&
    typeof raw.lng === 'number' &&
    isValidCoordPair(raw.lat, raw.lng)
  ) {
    const lat = raw.lat;
    const lng = raw.lng;
    const name =
      typeof raw.name === 'string' && raw.name.trim().length > 0
        ? raw.name.trim().slice(0, 120)
        : roleLabel === 'origin'
          ? 'Start Location'
          : 'Destination';
    return {
      id: `${roleLabel}-${lat.toFixed(4)}-${lng.toFixed(4)}`,
      name,
      region:
        typeof raw.region === 'string' ? raw.region.trim().slice(0, 100) : '',
      country:
        typeof raw.country === 'string' ? raw.country.trim().slice(0, 100) : '',
      lat,
      lng,
    };
  }

  const query =
    typeof raw.query === 'string'
      ? raw.query.trim()
      : typeof raw.name === 'string'
        ? raw.name.trim()
        : '';

  if (query.length < 2 || query.length > 120) {
    throw new Error(`INVALID_${roleLabel.toUpperCase()}`);
  }

  const matches = await searchOpenMeteoPlaces(query, 1);
  if (matches.length === 0) {
    const notFoundErr = new Error(
      `Could not find ${roleLabel} "${query}". Check the spelling or choose a city from the suggestions.`
    );
    notFoundErr.name = 'PlaceNotFoundError';
    throw notFoundErr;
  }

  return matches[0];
}

app.post('/api/route/plan', async (req: Request, res: Response) => {
  const body = (req.body || {}) as {
    origin?: IncomingRouteEndpoint;
    destination?: IncomingRouteEndpoint;
    mode?: unknown;
  };

  const rawMode = typeof body.mode === 'string' ? body.mode.trim() : 'driving';
  const mode: RouteTravelMode =
    rawMode === 'cycling' || rawMode === 'walking' ? rawMode : 'driving';

  let origin: RoutePlaceSuggestion;
  let destination: RoutePlaceSuggestion;
  try {
    [origin, destination] = await Promise.all([
      resolveRouteEndpoint(body.origin, 'origin'),
      resolveRouteEndpoint(body.destination, 'destination'),
    ]);
  } catch (err) {
    if (err instanceof Error && err.name === 'PlaceNotFoundError') {
      res.status(404).json({
        code: 'PLACE_NOT_FOUND',
        message: err.message,
      });
      return;
    }
    res.status(400).json({
      code: 'INVALID_ENDPOINT',
      message: 'Please provide both a valid origin and destination.',
    });
    return;
  }

  const straightMeters = haversineMeters(
    origin.lat,
    origin.lng,
    destination.lat,
    destination.lng
  );
  if (straightMeters < 200) {
    res.status(400).json({
      code: 'SAME_LOCATION',
      message:
        'Origin and destination are in the same location. Choose two different places to plan a route.',
    });
    return;
  }

  const cacheKey = `${origin.lat.toFixed(3)},${origin.lng.toFixed(3)}->${destination.lat.toFixed(3)},${destination.lng.toFixed(3)}:${mode}`;
  const now = Date.now();
  const cached = routePlanCache.get(cacheKey);
  if (cached && now - cached.fetchedAt < ROUTE_PLAN_CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 'public, max-age=180');
    res.json(cached.payload);
    return;
  }

  try {
    const route = await fetchPublicOsrmRoute(origin, destination, mode);
    const { simplifiedGeometry, sampledPoints } = sampleRouteCheckpoints(
      route.coordsLatLng,
      route.distanceMeters,
      route.durationSec,
      origin.name,
      destination.name
    );

    const { hourlySeriesList, destinationDaily5 } =
      await fetchBatchedOpenMeteoWeather(sampledPoints);

    const checkpoints: RoutePlanCheckpoint[] = sampledPoints.map(
      (pt, index) => ({
        ...pt,
        hourly: hourlySeriesList[index],
      })
    );

    const payload: RoutePlanPayload = {
      origin,
      destination,
      mode,
      distanceKm: Math.round((route.distanceMeters / 1000) * 10) / 10,
      durationSec: route.durationSec,
      durationEstimated: route.durationEstimated,
      geometry: simplifiedGeometry,
      checkpoints,
      destinationDaily5,
      routingProvider: route.provider,
      generatedAtUtc: new Date().toISOString(),
    };

    if (routePlanCache.size >= ROUTE_PLAN_CACHE_MAX) {
      const oldestKey = routePlanCache.keys().next().value;
      if (oldestKey) {
        routePlanCache.delete(oldestKey);
      }
    }
    routePlanCache.set(cacheKey, { payload, fetchedAt: now });

    res.setHeader('Cache-Control', 'public, max-age=180');
    res.json(payload);
  } catch (err) {
    if (err instanceof Error && err.message === 'NO_ROUTE') {
      res.status(422).json({
        code: 'NO_ROUTE',
        message:
          'No road route connects these two places. Try two locations connected by land roads.',
      });
      return;
    }

    res.status(503).json({
      code: 'ROUTE_PLAN_UNAVAILABLE',
      message:
        'Public routing or weather forecast service is temporarily busy. Please retry in a moment.',
    });
  }
});

interface CompareCityRequestItem {
  id?: unknown;
  name?: unknown;
  region?: unknown;
  country?: unknown;
  lat?: unknown;
  lng?: unknown;
}

interface ValidatedCompareCity {
  id: string;
  name: string;
  region: string;
  country: string;
  lat: number;
  lng: number;
}

interface RawCompareForecastBlock {
  utc_offset_seconds?: number;
  timezone_abbreviation?: string;
  current?: {
    time?: string;
    temperature_2m?: number;
    apparent_temperature?: number;
    relative_humidity_2m?: number;
    dew_point_2m?: number;
    precipitation?: number;
    weather_code?: number;
    cloud_cover?: number;
    surface_pressure?: number;
    wind_speed_10m?: number;
    wind_direction_10m?: number;
    wind_gusts_10m?: number;
    is_day?: number;
  };
  hourly?: {
    time?: string[];
    temperature_2m?: Array<number | null>;
    precipitation_probability?: Array<number | null>;
    wind_speed_10m?: Array<number | null>;
    uv_index?: Array<number | null>;
    visibility?: Array<number | null>;
  };
  daily?: {
    time?: string[];
    weather_code?: Array<number | null>;
    temperature_2m_max?: Array<number | null>;
    temperature_2m_min?: Array<number | null>;
    sunrise?: Array<string | null>;
    sunset?: Array<string | null>;
    daylight_duration?: Array<number | null>;
    uv_index_max?: Array<number | null>;
    precipitation_probability_max?: Array<number | null>;
    precipitation_sum?: Array<number | null>;
    wind_speed_10m_max?: Array<number | null>;
  };
}

interface RawCompareAqiBlock {
  current?: {
    us_aqi?: number | null;
    european_aqi?: number | null;
    pm2_5?: number | null;
    pm10?: number | null;
    ozone?: number | null;
    nitrogen_dioxide?: number | null;
    uv_index?: number | null;
  };
}

interface CompareApiCacheEntry {
  payload: unknown;
  fetchedAt: number;
}

const COMPARE_CACHE_TTL_MS = 5 * 60 * 1000;
const COMPARE_CACHE_MAX = 80;
const compareWeatherCache = new Map<string, CompareApiCacheEntry>();

function formatIsoClock12h(isoLocal: string | null | undefined): string {
  if (!isoLocal || typeof isoLocal !== 'string') {
    return '--';
  }
  const match = isoLocal.match(/T(\d{2}):(\d{2})/);
  if (!match) {
    return '--';
  }
  const hour24 = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isFinite(hour24) || !Number.isFinite(minute)) {
    return '--';
  }
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
}

function formatIsoDayMeta(
  isoDate: string | undefined,
  dayIndex: number
): { dayShort: string; dateLabel: string } {
  if (!isoDate || typeof isoDate !== 'string') {
    return { dayShort: dayIndex === 0 ? 'Today' : `Day ${dayIndex + 1}`, dateLabel: '' };
  }
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return { dayShort: dayIndex === 0 ? 'Today' : `Day ${dayIndex + 1}`, dateLabel: isoDate };
  }
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const weekday = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    timeZone: 'UTC',
  }).format(dt);
  const dateLabel = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
  return {
    dayShort: dayIndex === 0 ? 'Today' : weekday,
    dateLabel,
  };
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function finiteOrFallback(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

app.post('/api/compare/weather', async (req: Request, res: Response) => {
  const body = (req.body || {}) as { cities?: unknown };
  if (!Array.isArray(body.cities) || body.cities.length === 0) {
    res.status(400).json({
      code: 'INVALID_CITIES',
      message: 'Please select at least 1 city to compare.',
    });
    return;
  }

  if (body.cities.length > 5) {
    res.status(400).json({
      code: 'TOO_MANY_CITIES',
      message: 'You can compare up to 5 cities at a time.',
    });
    return;
  }

  const validated: ValidatedCompareCity[] = [];
  const seenCoords = new Set<string>();

  for (let i = 0; i < body.cities.length; i += 1) {
    const raw = body.cities[i] as CompareCityRequestItem | undefined;
    if (
      !raw ||
      typeof raw !== 'object' ||
      typeof raw.lat !== 'number' ||
      typeof raw.lng !== 'number' ||
      !isValidCoordPair(raw.lat, raw.lng)
    ) {
      res.status(400).json({
        code: 'INVALID_CITY_COORDS',
        message: 'Each compared city must include valid latitude and longitude coordinates.',
      });
      return;
    }

    const lat = raw.lat;
    const lng = raw.lng;
    const coordKey = `${lat.toFixed(3)},${lng.toFixed(3)}`;
    if (seenCoords.has(coordKey)) {
      continue;
    }
    seenCoords.add(coordKey);

    const name =
      typeof raw.name === 'string' && raw.name.trim().length > 0
        ? raw.name.trim().slice(0, 120)
        : `City ${i + 1}`;
    const region =
      typeof raw.region === 'string' ? raw.region.trim().slice(0, 100) : '';
    const country =
      typeof raw.country === 'string' ? raw.country.trim().slice(0, 100) : '';
    const id =
      typeof raw.id === 'string' && raw.id.trim().length > 0
        ? raw.id.trim().slice(0, 80)
        : `cmp-${coordKey}`;

    validated.push({ id, name, region, country, lat, lng });
  }

  if (validated.length === 0) {
    res.status(400).json({
      code: 'INVALID_CITIES',
      message: 'Please provide at least one valid city to compare.',
    });
    return;
  }

  const cacheKey = validated
    .map((c) => `${c.id}:${c.lat.toFixed(3)},${c.lng.toFixed(3)}`)
    .join('|');
  const now = Date.now();
  const cached = compareWeatherCache.get(cacheKey);
  if (cached && now - cached.fetchedAt < COMPARE_CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 'public, max-age=180');
    res.json(cached.payload);
    return;
  }

  const latParam = validated.map((c) => c.lat.toFixed(4)).join(',');
  const lngParam = validated.map((c) => c.lng.toFixed(4)).join(',');

  const forecastUrl = new URL('https://api.open-meteo.com/v1/forecast');
  forecastUrl.searchParams.set('latitude', latParam);
  forecastUrl.searchParams.set('longitude', lngParam);
  forecastUrl.searchParams.set(
    'current',
    'temperature_2m,apparent_temperature,relative_humidity_2m,dew_point_2m,precipitation,weather_code,cloud_cover,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day'
  );
  forecastUrl.searchParams.set(
    'hourly',
    'temperature_2m,precipitation_probability,wind_speed_10m,uv_index,visibility'
  );
  forecastUrl.searchParams.set(
    'daily',
    'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,daylight_duration,uv_index_max,precipitation_probability_max,precipitation_sum,wind_speed_10m_max'
  );
  forecastUrl.searchParams.set('forecast_days', '6');
  forecastUrl.searchParams.set('timezone', 'auto');
  forecastUrl.searchParams.set('wind_speed_unit', 'kmh');

  const aqiUrl = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
  aqiUrl.searchParams.set('latitude', latParam);
  aqiUrl.searchParams.set('longitude', lngParam);
  aqiUrl.searchParams.set(
    'current',
    'us_aqi,european_aqi,pm2_5,pm10,ozone,nitrogen_dioxide,uv_index'
  );
  aqiUrl.searchParams.set('timezone', 'auto');

  try {
    const [forecastResult, aqiResult] = await Promise.allSettled([
      fetch(forecastUrl.toString(), {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8500),
      }),
      fetch(aqiUrl.toString(), {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(7000),
      }),
    ]);

    if (
      forecastResult.status !== 'fulfilled' ||
      !forecastResult.value.ok
    ) {
      res.status(503).json({
        code: 'COMPARE_WEATHER_UNAVAILABLE',
        message: 'Live weather comparison service is temporarily busy. Please retry.',
      });
      return;
    }

    const rawForecastJson = (await forecastResult.value.json()) as
      | RawCompareForecastBlock
      | RawCompareForecastBlock[];
    const forecastBlocks = Array.isArray(rawForecastJson)
      ? rawForecastJson
      : [rawForecastJson];

    let aqiBlocks: RawCompareAqiBlock[] = [];
    if (aqiResult.status === 'fulfilled' && aqiResult.value.ok) {
      try {
        const rawAqiJson = (await aqiResult.value.json()) as
          | RawCompareAqiBlock
          | RawCompareAqiBlock[];
        aqiBlocks = Array.isArray(rawAqiJson) ? rawAqiJson : [rawAqiJson];
      } catch {
        aqiBlocks = [];
      }
    }

    const snapshots = validated.map((city, idx) => {
      const f = forecastBlocks[idx] ?? forecastBlocks[0] ?? {};
      const a = aqiBlocks[idx] ?? aqiBlocks[0] ?? {};

      const cur = f.current ?? {};
      const hr = f.hourly ?? {};
      const dy = f.daily ?? {};
      const aqCur = a.current ?? {};

      const hourlyTimes = Array.isArray(hr.time) ? hr.time : [];
      const currentHourPrefix =
        typeof cur.time === 'string' && cur.time.length >= 13
          ? cur.time.slice(0, 13)
          : '';
      let startHourIdx = 0;
      if (currentHourPrefix && hourlyTimes.length > 0) {
        const foundIdx = hourlyTimes.findIndex((t) =>
          typeof t === 'string' && t.startsWith(currentHourPrefix)
        );
        if (foundIdx >= 0) {
          startHourIdx = foundIdx;
        }
      }

      const hourly24 = [];
      const count = Math.min(24, Math.max(0, hourlyTimes.length - startHourIdx));
      for (let h = 0; h < count; h += 1) {
        const i = startHourIdx + h;
        const isoTime = hourlyTimes[i] ?? '';
        hourly24.push({
          offsetIndex: h,
          timeLabel: h === 0 ? 'Now' : formatIsoHourLabel(isoTime),
          tempC: Math.round(finiteOrFallback(hr.temperature_2m?.[i], finiteOrFallback(cur.temperature_2m, 22)) * 10) / 10,
          precipProbPct: Math.round(
            Math.min(100, Math.max(0, finiteOrFallback(hr.precipitation_probability?.[i], 0)))
          ),
          windKmh: Math.round(
            Math.max(0, finiteOrFallback(hr.wind_speed_10m?.[i], finiteOrFallback(cur.wind_speed_10m, 0)))
          ),
          uvIndex: Math.round(Math.max(0, finiteOrFallback(hr.uv_index?.[i], 0)) * 10) / 10,
        });
      }

      const rawVisibilityM = finiteOrNull(hr.visibility?.[startHourIdx]);
      const visibilityKm =
        rawVisibilityM !== null
          ? Math.round((Math.max(0, rawVisibilityM) / 1000) * 10) / 10
          : null;

      const currentUvRaw =
        finiteOrNull(aqCur.uv_index) ?? finiteOrNull(hr.uv_index?.[startHourIdx]);
      const currentUv =
        currentUvRaw !== null ? Math.round(Math.max(0, currentUvRaw) * 10) / 10 : null;

      const dailyTimes = Array.isArray(dy.time) ? dy.time : [];
      const daily5 = [];
      const dayCount = Math.min(5, dailyTimes.length);
      for (let d = 0; d < dayCount; d += 1) {
        const meta = formatIsoDayMeta(dailyTimes[d], d);
        daily5.push({
          dateIso: dailyTimes[d] ?? '',
          dayShort: meta.dayShort,
          dateLabel: meta.dateLabel,
          weatherCode: Math.round(finiteOrFallback(dy.weather_code?.[d], 0)),
          tempMaxC: Math.round(finiteOrFallback(dy.temperature_2m_max?.[d], finiteOrFallback(cur.temperature_2m, 25))),
          tempMinC: Math.round(finiteOrFallback(dy.temperature_2m_min?.[d], finiteOrFallback(cur.temperature_2m, 18))),
          precipProbMax: Math.round(
            Math.min(100, Math.max(0, finiteOrFallback(dy.precipitation_probability_max?.[d], 0)))
          ),
          precipSumMm:
            Math.round(Math.max(0, finiteOrFallback(dy.precipitation_sum?.[d], 0)) * 10) / 10,
          windMaxKmh: Math.round(Math.max(0, finiteOrFallback(dy.wind_speed_10m_max?.[d], 0))),
          uvMax: Math.round(Math.max(0, finiteOrFallback(dy.uv_index_max?.[d], 0)) * 10) / 10,
        });
      }

      const todayTempMax =
        daily5[0]?.tempMaxC ?? Math.round(finiteOrFallback(cur.temperature_2m, 25));
      const todayTempMin =
        daily5[0]?.tempMinC ?? Math.round(finiteOrFallback(cur.temperature_2m, 18));

      const usAqiRaw = finiteOrNull(aqCur.us_aqi);
      const euAqiRaw = finiteOrNull(aqCur.european_aqi);

      return {
        id: city.id,
        name: city.name,
        region: city.region,
        country: city.country,
        lat: city.lat,
        lng: city.lng,
        utcOffsetSeconds: finiteOrFallback(f.utc_offset_seconds, 0),
        timezoneAbbr:
          typeof f.timezone_abbreviation === 'string' &&
          f.timezone_abbreviation.trim().length > 0
            ? f.timezone_abbreviation.trim().slice(0, 16)
            : 'UTC',
        isDay: cur.is_day === undefined ? true : Boolean(cur.is_day),
        current: {
          tempC: Math.round(finiteOrFallback(cur.temperature_2m, 22) * 10) / 10,
          feelsLikeC: Math.round(
            finiteOrFallback(cur.apparent_temperature, finiteOrFallback(cur.temperature_2m, 22)) * 10
          ) / 10,
          dewPointC:
            finiteOrNull(cur.dew_point_2m) !== null
              ? Math.round((cur.dew_point_2m as number) * 10) / 10
              : null,
          humidityPct: Math.round(
            Math.min(100, Math.max(0, finiteOrFallback(cur.relative_humidity_2m, 55)))
          ),
          precipMm: Math.round(Math.max(0, finiteOrFallback(cur.precipitation, 0)) * 10) / 10,
          weatherCode: Math.round(finiteOrFallback(cur.weather_code, 0)),
          cloudCoverPct: Math.round(
            Math.min(100, Math.max(0, finiteOrFallback(cur.cloud_cover, 0)))
          ),
          pressureHpa:
            finiteOrNull(cur.surface_pressure) !== null
              ? Math.round(cur.surface_pressure as number)
              : null,
          windKmh: Math.round(Math.max(0, finiteOrFallback(cur.wind_speed_10m, 0))),
          windGustsKmh: Math.round(
            Math.max(0, finiteOrFallback(cur.wind_gusts_10m, finiteOrFallback(cur.wind_speed_10m, 0)))
          ),
          windDirDeg: Math.round(((finiteOrFallback(cur.wind_direction_10m, 0) % 360) + 360) % 360),
          visibilityKm,
          uvIndex: currentUv,
        },
        airQuality: {
          usAqi: usAqiRaw !== null ? Math.round(Math.max(0, usAqiRaw)) : null,
          europeanAqi: euAqiRaw !== null ? Math.round(Math.max(0, euAqiRaw)) : null,
          pm25: roundOneDecimal(finiteOrNull(aqCur.pm2_5)),
          pm10: roundOneDecimal(finiteOrNull(aqCur.pm10)),
          ozone: roundOneDecimal(finiteOrNull(aqCur.ozone)),
          no2: roundOneDecimal(finiteOrNull(aqCur.nitrogen_dioxide)),
        },
        today: {
          tempMaxC: todayTempMax,
          tempMinC: todayTempMin,
          sunriseLabel: formatIsoClock12h(dy.sunrise?.[0]),
          sunsetLabel: formatIsoClock12h(dy.sunset?.[0]),
          daylightSeconds:
            finiteOrNull(dy.daylight_duration?.[0]) !== null
              ? Math.round(Math.max(0, dy.daylight_duration?.[0] as number))
              : null,
          uvMax: daily5[0]?.uvMax ?? currentUv ?? 0,
          precipProbMax: daily5[0]?.precipProbMax ?? 0,
          precipSumMm: daily5[0]?.precipSumMm ?? 0,
          windMaxKmh: daily5[0]?.windMaxKmh ?? Math.round(finiteOrFallback(cur.wind_speed_10m, 0)),
        },
        hourly24,
        daily5,
      };
    });

    const payload = {
      cities: snapshots,
      fetchedAtUtc: new Date().toISOString(),
    };

    if (compareWeatherCache.size >= COMPARE_CACHE_MAX) {
      const oldestKey = compareWeatherCache.keys().next().value;
      if (oldestKey) {
        compareWeatherCache.delete(oldestKey);
      }
    }
    compareWeatherCache.set(cacheKey, { payload, fetchedAt: now });

    res.setHeader('Cache-Control', 'public, max-age=180');
    res.json(payload);
  } catch {
    res.status(503).json({
      code: 'COMPARE_WEATHER_UNAVAILABLE',
      message: 'Live weather comparison service is temporarily busy. Please retry.',
    });
  }
});

/* -------------------------------------------------------------------------- */
/*  Historical Climate Context (Open-Meteo Historical Archive, 24h cached)    */
/* -------------------------------------------------------------------------- */

interface ClimateArchiveRecord {
  startYear: number;
  endYear: number;
  times: string[];
  tMax: Array<number | null>;
  tMin: Array<number | null>;
  tMean: Array<number | null>;
  fetchedAt: number;
}

const CLIMATE_ARCHIVE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CLIMATE_ARCHIVE_CACHE_MAX = 80;
const climateArchiveCache = new Map<string, ClimateArchiveRecord>();

function dayOfYearFromParts(month: number, day: number): number {
  const daysBeforeMonth = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  const m = Math.max(1, Math.min(12, month));
  const d = Math.max(1, Math.min(31, day));
  return daysBeforeMonth[m - 1] + d;
}

function circularDayDiff(doyA: number, doyB: number): number {
  const raw = Math.abs(doyA - doyB);
  return Math.min(raw, 365 - raw);
}

async function fetchTenYearClimateArchive(
  lat: number,
  lng: number
): Promise<ClimateArchiveRecord> {
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const now = Date.now();
  const cached = climateArchiveCache.get(key);
  if (cached && now - cached.fetchedAt < CLIMATE_ARCHIVE_CACHE_TTL_MS) {
    return cached;
  }

  // Cap endYear at 2025 so 10 full completed historical years are always guaranteed in Open-Meteo Archive.
  const endYear = Math.min(new Date().getUTCFullYear() - 1, 2025);
  const startYear = endYear - 9;

  const url = new URL('https://archive-api.open-meteo.com/v1/archive');
  url.searchParams.set('latitude', lat.toFixed(4));
  url.searchParams.set('longitude', lng.toFixed(4));
  url.searchParams.set('start_date', `${startYear}-01-01`);
  url.searchParams.set('end_date', `${endYear}-12-31`);
  url.searchParams.set(
    'daily',
    'temperature_2m_max,temperature_2m_min,temperature_2m_mean'
  );
  url.searchParams.set('timezone', 'UTC');

  const response = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(9000),
  });

  if (!response.ok) {
    throw new Error(`Open-Meteo archive failed (${response.status})`);
  }

  const body = (await response.json()) as {
    daily?: {
      time?: string[];
      temperature_2m_max?: Array<number | null>;
      temperature_2m_min?: Array<number | null>;
      temperature_2m_mean?: Array<number | null>;
    };
  };

  const times = Array.isArray(body.daily?.time) ? body.daily.time : [];
  if (times.length < 365) {
    throw new Error('Incomplete historical archive response');
  }

  const record: ClimateArchiveRecord = {
    startYear,
    endYear,
    times,
    tMax: Array.isArray(body.daily?.temperature_2m_max)
      ? body.daily.temperature_2m_max
      : [],
    tMin: Array.isArray(body.daily?.temperature_2m_min)
      ? body.daily.temperature_2m_min
      : [],
    tMean: Array.isArray(body.daily?.temperature_2m_mean)
      ? body.daily.temperature_2m_mean
      : [],
    fetchedAt: now,
  };

  if (climateArchiveCache.size >= CLIMATE_ARCHIVE_CACHE_MAX) {
    const oldestKey = climateArchiveCache.keys().next().value;
    if (oldestKey) {
      climateArchiveCache.delete(oldestKey);
    }
  }
  climateArchiveCache.set(key, record);
  return record;
}

app.get('/api/climate-context', async (req: Request, res: Response) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!isValidCoordPair(lat, lng)) {
    res.status(400).json({
      code: 'INVALID_COORDS',
      message: 'Valid latitude and longitude are required.',
    });
    return;
  }

  const rawDate = String(req.query.date || '').trim();
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawDate);
  const nowDate = new Date();
  const targetMonth = dateMatch ? Number(dateMatch[2]) : nowDate.getUTCMonth() + 1;
  const targetDay = dateMatch ? Number(dateMatch[3]) : nowDate.getUTCDate();
  const targetDoy = dayOfYearFromParts(targetMonth, targetDay);

  const qTempMax = Number(req.query.tempMax);
  const qTempMin = Number(req.query.tempMin);
  const qTempCurrent = Number(req.query.tempCurrent);
  const hasMax = Number.isFinite(qTempMax);
  const hasMin = Number.isFinite(qTempMin);
  const hasCurrent = Number.isFinite(qTempCurrent);

  const todayMeanC =
    hasMax && hasMin
      ? (qTempMax + qTempMin) / 2
      : hasCurrent
        ? qTempCurrent
        : hasMax
          ? qTempMax
          : null;

  try {
    const archive = await fetchTenYearClimateArchive(lat, lng);

    const sampleHighs: number[] = [];
    const sampleLows: number[] = [];
    const sampleMeans: number[] = [];
    const perYearMeans = new Map<number, number[]>();
    const perYearHighs = new Map<number, number[]>();
    const perYearLows = new Map<number, number[]>();

    for (let i = 0; i < archive.times.length; i += 1) {
      const iso = archive.times[i];
      if (typeof iso !== 'string' || iso.length < 10) continue;
      const year = Number(iso.slice(0, 4));
      const month = Number(iso.slice(5, 7));
      const day = Number(iso.slice(8, 10));
      const doy = dayOfYearFromParts(month, day);

      if (circularDayDiff(doy, targetDoy) > 3) {
        continue;
      }

      const hi = toFiniteNumber(archive.tMax[i]);
      const lo = toFiniteNumber(archive.tMin[i]);
      const mn =
        toFiniteNumber(archive.tMean[i]) ??
        (hi !== null && lo !== null ? (hi + lo) / 2 : null);

      if (hi !== null) {
        sampleHighs.push(hi);
        const hList = perYearHighs.get(year) ?? [];
        hList.push(hi);
        perYearHighs.set(year, hList);
      }
      if (lo !== null) {
        sampleLows.push(lo);
        const lList = perYearLows.get(year) ?? [];
        lList.push(lo);
        perYearLows.set(year, lList);
      }
      if (mn !== null) {
        sampleMeans.push(mn);
        const list = perYearMeans.get(year) ?? [];
        list.push(mn);
        perYearMeans.set(year, list);
      }
    }

    if (sampleMeans.length === 0) {
      res.status(404).json({
        code: 'NO_CLIMATE_BASELINE',
        message: 'Historical climate baseline is unavailable for this location.',
      });
      return;
    }

    const avg = (arr: number[]) =>
      arr.reduce((sum, val) => sum + val, 0) / Math.max(1, arr.length);

    const normalMeanC = Math.round(avg(sampleMeans) * 10) / 10;
    const normalHighC =
      sampleHighs.length > 0
        ? Math.round(avg(sampleHighs) * 10) / 10
        : Math.round((normalMeanC + 4) * 10) / 10;
    const normalLowC =
      sampleLows.length > 0
        ? Math.round(avg(sampleLows) * 10) / 10
        : Math.round((normalMeanC - 4) * 10) / 10;

    const recordHighC =
      sampleHighs.length > 0
        ? Math.round(Math.max(...sampleHighs) * 10) / 10
        : normalHighC;
    const recordLowC =
      sampleLows.length > 0
        ? Math.round(Math.min(...sampleLows) * 10) / 10
        : normalLowC;

    const effectiveTodayMeanC =
      todayMeanC !== null ? Math.round(todayMeanC * 10) / 10 : normalMeanC;
    const deltaC = Math.round((effectiveTodayMeanC - normalMeanC) * 10) / 10;
    const highDeltaC = hasMax
      ? Math.round((qTempMax - normalHighC) * 10) / 10
      : deltaC;

    const yearlyAvgList = Array.from(perYearMeans.entries())
      .map(([year, vals]) => {
        const mean = avg(vals);
        const yHighs = perYearHighs.get(year);
        const yLows = perYearLows.get(year);
        return {
          year,
          mean,
          meanC: Math.round(mean * 10) / 10,
          highC:
            yHighs && yHighs.length > 0
              ? Math.round(avg(yHighs) * 10) / 10
              : Math.round((mean + 4) * 10) / 10,
          lowC:
            yLows && yLows.length > 0
              ? Math.round(avg(yLows) * 10) / 10
              : Math.round((mean - 4) * 10) / 10,
        };
      })
      .sort((a, b) => b.year - a.year);

    const yearlySeries = [...yearlyAvgList]
      .sort((a, b) => a.year - b.year)
      .map(({ year, meanC, highC, lowC }) => ({ year, meanC, highC, lowC }));

    const yearsSampled = yearlyAvgList.length || 10;
    const warmerThanAll =
      deltaC > 0.6 &&
      yearlyAvgList.length >= 5 &&
      yearlyAvgList.every((entry) => effectiveTodayMeanC > entry.mean + 0.15);
    const coolerThanAll =
      deltaC < -0.6 &&
      yearlyAvgList.length >= 5 &&
      yearlyAvgList.every((entry) => effectiveTodayMeanC < entry.mean - 0.15);

    let streakWarmYears = 0;
    for (const entry of yearlyAvgList) {
      if (effectiveTodayMeanC > entry.mean + 0.2) streakWarmYears += 1;
      else break;
    }

    let streakCoolYears = 0;
    for (const entry of yearlyAvgList) {
      if (effectiveTodayMeanC < entry.mean - 0.2) streakCoolYears += 1;
      else break;
    }

    let anomalyBand: 'much-warmer' | 'warmer' | 'normal' | 'cooler' | 'much-cooler' =
      'normal';
    if (deltaC >= 3.0) anomalyBand = 'much-warmer';
    else if (deltaC >= 0.8) anomalyBand = 'warmer';
    else if (deltaC <= -3.0) anomalyBand = 'much-cooler';
    else if (deltaC <= -0.8) anomalyBand = 'cooler';

    let rankNote: string;
    if (warmerThanAll) {
      rankNote = `Warmest for this date in ${yearsSampled}+ years`;
    } else if (coolerThanAll) {
      rankNote = `Coolest for this date in ${yearsSampled}+ years`;
    } else if (streakWarmYears >= 3 && deltaC >= 1.2) {
      rankNote = `Warmest for this date in ${streakWarmYears + 1} years`;
    } else if (streakCoolYears >= 3 && deltaC <= -1.2) {
      rankNote = `Coolest for this date in ${streakCoolYears + 1} years`;
    } else if (Math.abs(deltaC) <= 0.7) {
      rankNote = `Right on the ${yearsSampled}-year seasonal average`;
    } else if (deltaC > 0) {
      rankNote = `Above the ${yearsSampled}-year seasonal average`;
    } else {
      rankNote = `Below the ${yearsSampled}-year seasonal average`;
    }

    let practicalTip: string;
    if (anomalyBand === 'much-warmer') {
      practicalTip =
        effectiveTodayMeanC >= 26
          ? 'Unseasonably warm — dress lighter than usual and carry extra water.'
          : 'Unusually mild for this date — lighter layers than normal will feel comfortable.';
    } else if (anomalyBand === 'warmer') {
      practicalTip =
        'Slightly warmer than the 10-year norm — breathable daytime layers recommended.';
    } else if (anomalyBand === 'much-cooler') {
      practicalTip =
        'Significantly cooler than normal — add an extra warm layer for early and late hours.';
    } else if (anomalyBand === 'cooler') {
      practicalTip =
        'Cooler than typical for this date — bring a light jacket for morning and evening.';
    } else {
      practicalTip =
        'Right in line with typical seasonal weather for this date.';
    }

    const span = Math.max(1, recordHighC - recordLowC);
    const percentilePosition = Math.max(
      2,
      Math.min(98, Math.round(((effectiveTodayMeanC - recordLowC) / span) * 100))
    );

    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json({
      yearsSampled,
      startYear: archive.startYear,
      endYear: archive.endYear,
      normalMeanC,
      normalHighC,
      normalLowC,
      recordHighC,
      recordLowC,
      todayMeanC: effectiveTodayMeanC,
      deltaC,
      highDeltaC,
      anomalyBand,
      rankNote,
      percentilePosition,
      yearlySeries,
      practicalTip,
    });
  } catch {
    res.status(503).json({
      code: 'CLIMATE_ARCHIVE_UNAVAILABLE',
      message: 'Historical climate archive is temporarily busy.',
    });
  }
});

/* -------------------------------------------------------------------------- */
/*  Personal Weather Watchlist Batched Check (Open-Meteo Weather + AQI, 5m)   */
/* -------------------------------------------------------------------------- */

const WATCHLIST_CHECK_CACHE_TTL_MS = 5 * 60 * 1000;
const WATCHLIST_CHECK_CACHE_MAX = 60;
const watchlistCheckCache = new Map<
  string,
  {
    payload: {
      snapshots: Record<string, WatchlistLiveSnapshotPayload>;
      checkedAtUtc: string;
    };
    fetchedAt: number;
  }
>();

interface WatchlistLiveSnapshotPayload {
  id: string;
  tempC: number;
  feelsLikeC: number;
  weatherCode: number;
  windKmh: number;
  maxTemp24hC: number;
  minTemp24hC: number;
  peakRainProb24h: number;
  peakWind24hKmh: number;
  peakUv24h: number;
  usAqi: number | null;
  pm25: number | null;
}

app.post('/api/watchlist/check', async (req: Request, res: Response) => {
  const body = (req.body || {}) as {
    cities?: Array<{ id?: unknown; name?: unknown; lat?: unknown; lng?: unknown }>;
  };

  if (!Array.isArray(body.cities) || body.cities.length === 0) {
    res.json({ snapshots: {}, checkedAtUtc: new Date().toISOString() });
    return;
  }

  const validated = body.cities
    .slice(0, 8)
    .map((item) => {
      const id = typeof item.id === 'string' ? item.id.trim().slice(0, 80) : '';
      const lat = Number(item.lat);
      const lng = Number(item.lng);
      if (!id || !isValidCoordPair(lat, lng)) {
        return null;
      }
      return { id, lat, lng };
    })
    .filter((entry): entry is { id: string; lat: number; lng: number } => Boolean(entry));

  if (validated.length === 0) {
    res.status(400).json({
      code: 'INVALID_WATCHLIST_CITIES',
      message: 'Provide at least one valid city with coordinates.',
    });
    return;
  }

  const cacheKey = validated
    .map((c) => `${c.id}:${c.lat.toFixed(2)},${c.lng.toFixed(2)}`)
    .sort()
    .join('|');
  const now = Date.now();
  const cached = watchlistCheckCache.get(cacheKey);
  if (cached && now - cached.fetchedAt < WATCHLIST_CHECK_CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 'public, max-age=120');
    res.json(cached.payload);
    return;
  }

  try {
    const lats = validated.map((c) => c.lat.toFixed(4)).join(',');
    const lngs = validated.map((c) => c.lng.toFixed(4)).join(',');

    const weatherUrl = new URL('https://api.open-meteo.com/v1/forecast');
    weatherUrl.searchParams.set('latitude', lats);
    weatherUrl.searchParams.set('longitude', lngs);
    weatherUrl.searchParams.set(
      'current',
      'temperature_2m,apparent_temperature,weather_code,wind_speed_10m'
    );
    weatherUrl.searchParams.set(
      'hourly',
      'temperature_2m,precipitation_probability,wind_speed_10m,uv_index'
    );
    weatherUrl.searchParams.set('forecast_days', '2');
    weatherUrl.searchParams.set('timezone', 'UTC');
    weatherUrl.searchParams.set('wind_speed_unit', 'kmh');

    const aqUrl = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
    aqUrl.searchParams.set('latitude', lats);
    aqUrl.searchParams.set('longitude', lngs);
    aqUrl.searchParams.set('current', 'us_aqi,pm2_5');
    aqUrl.searchParams.set('timezone', 'UTC');

    const [weatherRes, aqRes] = await Promise.all([
      fetch(weatherUrl.toString(), {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      }),
      fetch(aqUrl.toString(), {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      }).catch(() => null),
    ]);

    if (!weatherRes.ok) {
      throw new Error(`Watchlist weather failed (${weatherRes.status})`);
    }

    const weatherBody = await weatherRes.json();
    const weatherBlocks = Array.isArray(weatherBody) ? weatherBody : [weatherBody];

    let aqBlocks: Array<{ current?: { us_aqi?: number | null; pm2_5?: number | null } }> = [];
    if (aqRes && aqRes.ok) {
      const aqBody = await aqRes.json();
      aqBlocks = Array.isArray(aqBody) ? aqBody : [aqBody];
    }

    const nowMs = Date.now();
    const next24hEndMs = nowMs + 24 * 3600 * 1000;
    const snapshots: Record<string, WatchlistLiveSnapshotPayload> = {};

    validated.forEach((city, idx) => {
      const wb = weatherBlocks[idx] ?? weatherBlocks[0] ?? {};
      const cur = wb.current ?? {};
      const h = wb.hourly ?? {};
      const times: string[] = Array.isArray(h.time) ? h.time : [];

      const curTemp = toFiniteNumber(cur.temperature_2m) ?? 22;
      const curFeels = toFiniteNumber(cur.apparent_temperature) ?? curTemp;
      const curCode = Math.round(toFiniteNumber(cur.weather_code) ?? 0);
      const curWind = Math.max(0, Math.round(toFiniteNumber(cur.wind_speed_10m) ?? 0));

      let maxTemp24hC = curTemp;
      let minTemp24hC = curTemp;
      let peakRainProb24h = 0;
      let peakWind24hKmh = curWind;
      let peakUv24h = 0;

      for (let hIdx = 0; hIdx < times.length; hIdx += 1) {
        const rawT = times[hIdx];
        if (typeof rawT !== 'string') continue;
        const tMs = Date.parse(rawT.endsWith('Z') ? rawT : `${rawT}Z`);
        if (Number.isNaN(tMs) || tMs < nowMs - 3600 * 1000 || tMs > next24hEndMs) {
          continue;
        }
        const ht = toFiniteNumber(h.temperature_2m?.[hIdx]);
        const hp = toFiniteNumber(h.precipitation_probability?.[hIdx]);
        const hw = toFiniteNumber(h.wind_speed_10m?.[hIdx]);
        const huv = toFiniteNumber(h.uv_index?.[hIdx]);

        if (ht !== null) {
          if (ht > maxTemp24hC) maxTemp24hC = ht;
          if (ht < minTemp24hC) minTemp24hC = ht;
        }
        if (hp !== null && hp > peakRainProb24h) peakRainProb24h = hp;
        if (hw !== null && hw > peakWind24hKmh) peakWind24hKmh = hw;
        if (huv !== null && huv > peakUv24h) peakUv24h = huv;
      }

      const aqb = aqBlocks[idx] ?? {};
      const rawAqi = toFiniteNumber(aqb.current?.us_aqi);
      const rawPm25 = toFiniteNumber(aqb.current?.pm2_5);

      snapshots[city.id] = {
        id: city.id,
        tempC: Math.round(curTemp * 10) / 10,
        feelsLikeC: Math.round(curFeels * 10) / 10,
        weatherCode: curCode,
        windKmh: curWind,
        maxTemp24hC: Math.round(maxTemp24hC * 10) / 10,
        minTemp24hC: Math.round(minTemp24hC * 10) / 10,
        peakRainProb24h: Math.max(0, Math.min(100, Math.round(peakRainProb24h))),
        peakWind24hKmh: Math.max(0, Math.round(peakWind24hKmh)),
        peakUv24h: Math.max(0, Math.round(peakUv24h * 10) / 10),
        usAqi: rawAqi !== null ? Math.max(0, Math.round(rawAqi)) : null,
        pm25: rawPm25 !== null ? Math.round(rawPm25 * 10) / 10 : null,
      };
    });

    const payload = {
      snapshots,
      checkedAtUtc: new Date().toISOString(),
    };

    if (watchlistCheckCache.size >= WATCHLIST_CHECK_CACHE_MAX) {
      const oldestKey = watchlistCheckCache.keys().next().value;
      if (oldestKey) {
        watchlistCheckCache.delete(oldestKey);
      }
    }
    watchlistCheckCache.set(cacheKey, { payload, fetchedAt: now });

    res.setHeader('Cache-Control', 'public, max-age=120');
    res.json(payload);
  } catch {
    res.status(503).json({
      code: 'WATCHLIST_CHECK_UNAVAILABLE',
      message: 'Watchlist weather check is temporarily busy. Please retry.',
    });
  }
});

async function startServer() {
  const httpServer = createHttpServer(app);

  if (process.env.NODE_ENV !== 'production') {
    // Evict any previously registered VitePWA dev service worker so browsers
    // immediately clear stale precached index.html and load Vite's live HTML.
    app.get('/dev-sw.js', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.send(
        `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
    await self.registration.unregister();
    const clients = await self.clients.matchAll({ type: 'window' });
    for (const client of clients) {
      client.navigate(client.url);
    }
  })());
});`
      );
    });

    app.get('/manifest.webmanifest', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.json({
        id: '/',
        name: 'Coastal Mist Weather',
        short_name: 'CoastalMist',
        description:
          'Live weather, daily readiness advisor, air quality, multi-city comparison, highway route weather, and keyless global radar.',
        theme_color: '#0b7285',
        background_color: '#f4f7f9',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      });
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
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

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
