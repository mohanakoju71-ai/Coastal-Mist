import type { TemperatureUnit } from './sampleWeather';
import { describeWmoWeatherCode } from './routeWeather';

export const MAX_COMPARE_CITIES = 5;

export const COMPARE_SERIES_COLORS = [
  '#0b7285', // Ocean Teal
  '#c26a0a', // Warm Amber
  '#4353a3', // Deep Slate Indigo
  '#2a7b5f', // Coastal Pine
  '#b5485d', // Terracotta Rose
] as const;

export interface PinnedCompareCity {
  id: string;
  name: string;
  region: string;
  country: string;
  lat: number;
  lng: number;
}

export interface SavedCompareGroup {
  id: string;
  label: string;
  cities: PinnedCompareCity[];
  createdAt: number;
}

export interface CompareHourlyPoint {
  offsetIndex: number;
  timeLabel: string;
  tempC: number;
  precipProbPct: number;
  windKmh: number;
  uvIndex: number;
}

export interface CompareDailyPoint {
  dateIso: string;
  dayShort: string;
  dateLabel: string;
  weatherCode: number;
  tempMaxC: number;
  tempMinC: number;
  precipProbMax: number;
  precipSumMm: number;
  windMaxKmh: number;
  uvMax: number;
}

export interface ComparedCitySnapshot {
  id: string;
  name: string;
  region: string;
  country: string;
  lat: number;
  lng: number;
  utcOffsetSeconds: number;
  timezoneAbbr: string;
  isDay: boolean;
  current: {
    tempC: number;
    feelsLikeC: number;
    dewPointC: number | null;
    humidityPct: number;
    precipMm: number;
    weatherCode: number;
    cloudCoverPct: number;
    pressureHpa: number | null;
    windKmh: number;
    windGustsKmh: number;
    windDirDeg: number;
    visibilityKm: number | null;
    uvIndex: number | null;
  };
  airQuality: {
    usAqi: number | null;
    europeanAqi: number | null;
    pm25: number | null;
    pm10: number | null;
    ozone: number | null;
    no2: number | null;
  };
  today: {
    tempMaxC: number;
    tempMinC: number;
    sunriseLabel: string;
    sunsetLabel: string;
    daylightSeconds: number | null;
    uvMax: number;
    precipProbMax: number;
    precipSumMm: number;
    windMaxKmh: number;
  };
  hourly24: CompareHourlyPoint[];
  daily5: CompareDailyPoint[];
}

export interface MultiCityComparisonResponse {
  cities: ComparedCitySnapshot[];
  fetchedAtUtc: string;
}

export type CompareChartMetric = 'temp' | 'precip' | 'wind' | 'uv';
export type CompareWorkspaceTab = 'charts' | 'forecast' | 'matrix';
export type CompareMatrixCategory = 'all' | 'comfort' | 'rain' | 'wind' | 'sun' | 'aqi';

export const DEFAULT_COMPARE_CITIES: PinnedCompareCity[] = [
  {
    id: 'cmp-vijayawada',
    name: 'Vijayawada',
    region: 'Andhra Pradesh',
    country: 'India',
    lat: 16.5062,
    lng: 80.648,
  },
  {
    id: 'cmp-bengaluru',
    name: 'Bengaluru',
    region: 'Karnataka',
    country: 'India',
    lat: 12.9716,
    lng: 77.5946,
  },
];

export const QUICK_ADD_COMPARE_CITIES: PinnedCompareCity[] = [
  {
    id: 'cmp-vijayawada',
    name: 'Vijayawada',
    region: 'Andhra Pradesh',
    country: 'India',
    lat: 16.5062,
    lng: 80.648,
  },
  {
    id: 'cmp-bengaluru',
    name: 'Bengaluru',
    region: 'Karnataka',
    country: 'India',
    lat: 12.9716,
    lng: 77.5946,
  },
  {
    id: 'cmp-mumbai',
    name: 'Mumbai',
    region: 'Maharashtra',
    country: 'India',
    lat: 19.076,
    lng: 72.8777,
  },
  {
    id: 'cmp-new-delhi',
    name: 'New Delhi',
    region: 'Delhi',
    country: 'India',
    lat: 28.6139,
    lng: 77.209,
  },
  {
    id: 'cmp-shimla',
    name: 'Shimla',
    region: 'Himachal Pradesh',
    country: 'India',
    lat: 31.1048,
    lng: 77.1734,
  },
  {
    id: 'cmp-london',
    name: 'London',
    region: 'England',
    country: 'United Kingdom',
    lat: 51.5072,
    lng: -0.1276,
  },
  {
    id: 'cmp-tokyo',
    name: 'Tokyo',
    region: 'Tokyo',
    country: 'Japan',
    lat: 35.6762,
    lng: 139.6503,
  },
  {
    id: 'cmp-new-york',
    name: 'New York',
    region: 'New York',
    country: 'United States',
    lat: 40.7128,
    lng: -74.006,
  },
];

export function convertTempValue(tempC: number, unit: TemperatureUnit): number {
  return unit === 'F' ? (tempC * 9) / 5 + 32 : tempC;
}

export function formatCompareTemp(tempC: number, unit: TemperatureUnit): string {
  return `${Math.round(convertTempValue(tempC, unit))}°${unit}`;
}

export function formatCompareTempShort(tempC: number, unit: TemperatureUnit): string {
  return `${Math.round(convertTempValue(tempC, unit))}°`;
}

export function formatCompareWind(windKmh: number, unit: TemperatureUnit): string {
  if (unit === 'F') {
    return `${Math.round(windKmh * 0.621371)} mph`;
  }
  return `${Math.round(windKmh)} km/h`;
}

export function formatCompareVisibility(
  visibilityKm: number | null,
  unit: TemperatureUnit
): string {
  if (visibilityKm === null) {
    return '—';
  }
  if (unit === 'F') {
    const miles = visibilityKm * 0.621371;
    return `${miles >= 10 ? Math.round(miles) : miles.toFixed(1)} mi`;
  }
  return `${visibilityKm >= 10 ? Math.round(visibilityKm) : visibilityKm.toFixed(1)} km`;
}

export function formatDaylightDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) {
    return '—';
  }
  const totalMins = Math.round(seconds / 60);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

export function degreesToCompass(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const normalized = ((deg % 360) + 360) % 360;
  return dirs[Math.round(normalized / 45) % 8];
}

export function formatCityLocalClock(
  utcOffsetSeconds: number,
  nowMs: number
): string {
  const shifted = new Date(nowMs + utcOffsetSeconds * 1000);
  const hour24 = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
}

export function formatTimezoneDelta(
  cityOffsetSec: number,
  baseOffsetSec: number
): string {
  const diffHours = (cityOffsetSec - baseOffsetSec) / 3600;
  if (Math.abs(diffHours) < 0.05) {
    return 'Same time';
  }
  const sign = diffHours > 0 ? '+' : '−';
  const abs = Math.abs(diffHours);
  const formatted = Number.isInteger(abs) ? String(abs) : abs.toFixed(1).replace(/\.0$/, '');
  return `${sign}${formatted}h`;
}

export function describeUsAqiBand(aqi: number | null): string {
  if (aqi === null) return 'N/A';
  if (aqi <= 50) return 'Good';
  if (aqi <= 100) return 'Moderate';
  if (aqi <= 150) return 'Sensitive';
  if (aqi <= 200) return 'Unhealthy';
  if (aqi <= 300) return 'Very Unhealthy';
  return 'Hazardous';
}

export function computeComfortScore(city: ComparedCitySnapshot): {
  score: number;
  label: string;
} {
  let score = 100;

  // Temperature proximity to 20..25°C ideal band
  const temp = city.current.tempC;
  if (temp < 20) {
    score -= Math.min(36, (20 - temp) * 1.8);
  } else if (temp > 25) {
    score -= Math.min(38, (temp - 25) * 2.2);
  }

  // Humidity comfort (35..65% ideal)
  const hum = city.current.humidityPct;
  if (hum < 35) {
    score -= Math.min(12, (35 - hum) * 0.35);
  } else if (hum > 65) {
    score -= Math.min(16, (hum - 65) * 0.45);
  }

  // Rain chance & active weather severity
  score -= Math.min(18, city.today.precipProbMax * 0.18);
  const code = city.current.weatherCode;
  if (code >= 95) {
    score -= 18;
  } else if (code >= 65 || (code >= 71 && code <= 86)) {
    score -= 10;
  } else if (code >= 51) {
    score -= 5;
  }

  // Wind penalty above 20 km/h
  if (city.current.windKmh > 20) {
    score -= Math.min(14, (city.current.windKmh - 20) * 0.45);
  }

  // Air quality penalty above 50 US AQI
  if (city.airQuality.usAqi !== null && city.airQuality.usAqi > 50) {
    score -= Math.min(24, (city.airQuality.usAqi - 50) * 0.16);
  }

  // High UV penalty above 8
  const uv = city.current.uvIndex ?? 0;
  if (uv > 8) {
    score -= Math.min(6, (uv - 8) * 1.5);
  }

  const finalScore = Math.round(Math.max(15, Math.min(100, score)));
  const label =
    finalScore >= 82
      ? 'Ideal'
      : finalScore >= 68
        ? 'Pleasant'
        : finalScore >= 52
          ? 'Fair'
          : 'Challenging';

  return { score: finalScore, label };
}

export interface ComparisonVerdictSummary {
  bestOverall: { city: ComparedCitySnapshot; score: number } | null;
  warmest: ComparedCitySnapshot | null;
  coolest: ComparedCitySnapshot | null;
  tempSpreadC: number;
  cleanestAir: ComparedCitySnapshot | null;
  driest: ComparedCitySnapshot | null;
  calmestWind: ComparedCitySnapshot | null;
  longestDaylight: ComparedCitySnapshot | null;
}

export function buildComparisonVerdict(
  cities: ComparedCitySnapshot[]
): ComparisonVerdictSummary {
  if (cities.length === 0) {
    return {
      bestOverall: null,
      warmest: null,
      coolest: null,
      tempSpreadC: 0,
      cleanestAir: null,
      driest: null,
      calmestWind: null,
      longestDaylight: null,
    };
  }

  let bestOverall = { city: cities[0], score: computeComfortScore(cities[0]).score };
  let warmest = cities[0];
  let coolest = cities[0];
  let driest = cities[0];
  let calmestWind = cities[0];
  let cleanestAir: ComparedCitySnapshot | null =
    cities[0].airQuality.usAqi !== null ? cities[0] : null;
  let longestDaylight: ComparedCitySnapshot | null =
    cities[0].today.daylightSeconds !== null ? cities[0] : null;

  for (let i = 1; i < cities.length; i += 1) {
    const c = cities[i];
    const cScore = computeComfortScore(c).score;
    if (cScore > bestOverall.score) {
      bestOverall = { city: c, score: cScore };
    }
    if (c.current.tempC > warmest.current.tempC) {
      warmest = c;
    }
    if (c.current.tempC < coolest.current.tempC) {
      coolest = c;
    }
    if (c.today.precipProbMax < driest.today.precipProbMax) {
      driest = c;
    }
    if (c.current.windKmh < calmestWind.current.windKmh) {
      calmestWind = c;
    }
    if (
      c.airQuality.usAqi !== null &&
      (cleanestAir === null ||
        cleanestAir.airQuality.usAqi === null ||
        c.airQuality.usAqi < cleanestAir.airQuality.usAqi)
    ) {
      cleanestAir = c;
    }
    if (
      c.today.daylightSeconds !== null &&
      (longestDaylight === null ||
        longestDaylight.today.daylightSeconds === null ||
        c.today.daylightSeconds > longestDaylight.today.daylightSeconds)
    ) {
      longestDaylight = c;
    }
  }

  return {
    bestOverall,
    warmest,
    coolest,
    tempSpreadC: Math.round((warmest.current.tempC - coolest.current.tempC) * 10) / 10,
    cleanestAir,
    driest,
    calmestWind,
    longestDaylight,
  };
}

export function formatSignedDelta(
  diff: number,
  suffix = '',
  decimals = 0
): string {
  const rounded =
    decimals > 0
      ? Math.round(diff * Math.pow(10, decimals)) / Math.pow(10, decimals)
      : Math.round(diff);
  if (rounded === 0) {
    return '0' + suffix;
  }
  const sign = rounded > 0 ? '+' : '−';
  const absStr = decimals > 0 ? Math.abs(rounded).toFixed(decimals) : String(Math.abs(rounded));
  return `${sign}${absStr}${suffix}`;
}

export function formatDaylightDelta(diffSec: number): string {
  const diffMins = Math.round(diffSec / 60);
  if (diffMins === 0) return 'Same';
  const sign = diffMins > 0 ? '+' : '−';
  const absMins = Math.abs(diffMins);
  const h = Math.floor(absMins / 60);
  const m = absMins % 60;
  return h > 0 ? `${sign}${h}h ${m}m` : `${sign}${m}m`;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return '""';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '""';
  }
  let text = String(value);
  // Neutralize spreadsheet formula triggers in untrusted string cells
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

export function buildComparisonCsv(
  cities: ComparedCitySnapshot[],
  unit: TemperatureUnit,
  nowMs: number
): string {
  const headers = [
    'City',
    'Region',
    'Country',
    'Local Time',
    'Timezone',
    'Condition',
    `Current Temp (°${unit})`,
    `Feels Like (°${unit})`,
    `Today High (°${unit})`,
    `Today Low (°${unit})`,
    `Dew Point (°${unit})`,
    'Comfort Score (0-100)',
    'Rain Chance 24h (%)',
    'Rain Total (mm)',
    'Humidity (%)',
    'Cloud Cover (%)',
    `Visibility (${unit === 'F' ? 'mi' : 'km'})`,
    `Wind Speed (${unit === 'F' ? 'mph' : 'km/h'})`,
    `Wind Gusts (${unit === 'F' ? 'mph' : 'km/h'})`,
    'Wind Direction',
    'Pressure (hPa)',
    'Sunrise',
    'Sunset',
    'Daylight Duration',
    'UV Index (Now)',
    'UV Index (Peak)',
    'US AQI',
    'European AQI',
    'PM2.5 (µg/m³)',
    'PM10 (µg/m³)',
    'Ozone O3 (µg/m³)',
    'NO2 (µg/m³)',
  ];

  const rows = cities.map((c) => {
    const cond = describeWmoWeatherCode(c.current.weatherCode).condition;
    const comfort = computeComfortScore(c).score;
    const visVal =
      c.current.visibilityKm === null
        ? null
        : unit === 'F'
          ? Math.round(c.current.visibilityKm * 0.621371 * 10) / 10
          : c.current.visibilityKm;
    const windVal =
      unit === 'F' ? Math.round(c.current.windKmh * 0.621371) : c.current.windKmh;
    const gustVal =
      unit === 'F' ? Math.round(c.current.windGustsKmh * 0.621371) : c.current.windGustsKmh;

    return [
      c.name,
      c.region,
      c.country,
      formatCityLocalClock(c.utcOffsetSeconds, nowMs),
      c.timezoneAbbr,
      cond,
      Math.round(convertTempValue(c.current.tempC, unit)),
      Math.round(convertTempValue(c.current.feelsLikeC, unit)),
      Math.round(convertTempValue(c.today.tempMaxC, unit)),
      Math.round(convertTempValue(c.today.tempMinC, unit)),
      c.current.dewPointC !== null
        ? Math.round(convertTempValue(c.current.dewPointC, unit))
        : null,
      comfort,
      c.today.precipProbMax,
      c.today.precipSumMm,
      c.current.humidityPct,
      c.current.cloudCoverPct,
      visVal,
      windVal,
      gustVal,
      `${degreesToCompass(c.current.windDirDeg)} (${c.current.windDirDeg}°)`,
      c.current.pressureHpa,
      c.today.sunriseLabel,
      c.today.sunsetLabel,
      formatDaylightDuration(c.today.daylightSeconds),
      c.current.uvIndex,
      c.today.uvMax,
      c.airQuality.usAqi,
      c.airQuality.europeanAqi,
      c.airQuality.pm25,
      c.airQuality.pm10,
      c.airQuality.ozone,
      c.airQuality.no2,
    ].map(escapeCsvCell);
  });

  return [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export function buildComparisonSummaryText(
  cities: ComparedCitySnapshot[],
  unit: TemperatureUnit,
  nowMs: number
): string {
  const verdict = buildComparisonVerdict(cities);
  const lines: string[] = [
    `Coastal Mist Weather — Multi-City Comparison (${cities.length} cities)`,
    '',
  ];

  for (const c of cities) {
    const cond = describeWmoWeatherCode(c.current.weatherCode);
    const comfort = computeComfortScore(c);
    const localTime = formatCityLocalClock(c.utcOffsetSeconds, nowMs);
    const aqiPart =
      c.airQuality.usAqi !== null
        ? `AQI ${c.airQuality.usAqi} (${describeUsAqiBand(c.airQuality.usAqi)})`
        : 'AQI N/A';

    lines.push(
      `• ${c.name} (${localTime} ${c.timezoneAbbr}): ${formatCompareTemp(c.current.tempC, unit)} (${cond.condition}), H ${formatCompareTempShort(c.today.tempMaxC, unit)} / L ${formatCompareTempShort(c.today.tempMinC, unit)}, Rain ${c.today.precipProbMax}%, Wind ${formatCompareWind(c.current.windKmh, unit)}, ${aqiPart}, Comfort ${comfort.score}/100`
    );
  }

  if (verdict.bestOverall && cities.length >= 2) {
    lines.push('');
    lines.push(
      `Highlights: Best Overall: ${verdict.bestOverall.city.name} (${verdict.bestOverall.score}/100) · Warmest: ${verdict.warmest?.name ?? '—'} · Coolest: ${verdict.coolest?.name ?? '—'}${verdict.cleanestAir ? ` · Cleanest Air: ${verdict.cleanestAir.name} (${verdict.cleanestAir.airQuality.usAqi} US AQI)` : ''}`
    );
  }

  return lines.join('\n');
}
