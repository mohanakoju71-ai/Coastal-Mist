import type { TemperatureUnit } from './sampleWeather';

export type RouteTravelMode = 'driving' | 'cycling' | 'walking';

export type RouteHazardSeverity = 'clear' | 'caution' | 'warning' | 'severe';

export interface RoutePlaceSuggestion {
  id: string;
  name: string;
  region: string;
  country: string;
  lat: number;
  lng: number;
}

export interface RouteCheckpointHourlySeries {
  timeUtc: string[];
  tempC: number[];
  feelsLikeC: number[];
  precipProb: number[];
  precipMm: number[];
  weatherCode: number[];
  windKmh: number[];
  windGustKmh: number[];
  visibilityKm: number[];
  uvIndex?: number[];
  cloudCoverPct?: number[];
}

export interface RouteDestinationDailyDay {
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

export interface RoutePlanCheckpoint {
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

export interface RoutePlanData {
  origin: RoutePlaceSuggestion;
  destination: RoutePlaceSuggestion;
  mode: RouteTravelMode;
  distanceKm: number;
  durationSec: number;
  durationEstimated: boolean;
  geometry: Array<[number, number]>;
  checkpoints: RoutePlanCheckpoint[];
  destinationDaily5?: RouteDestinationDailyDay[];
  routingProvider: string;
  generatedAtUtc: string;
}

export interface EvaluatedCheckpoint {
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
  etaMs: number;
  etaLabel: string;
  tempC: number;
  feelsLikeC: number;
  precipProb: number;
  precipMm: number;
  weatherCode: number;
  emoji: string;
  condition: string;
  windKmh: number;
  windGustKmh: number;
  visibilityKm: number;
  uvIndex: number;
  cloudCoverPct: number;
  severity: RouteHazardSeverity;
  severityLabel: string;
  hazardReasons: string[];
}

export interface RouteHazardItem {
  id: string;
  severity: Exclude<RouteHazardSeverity, 'clear'>;
  title: string;
  detail: string;
  checkpointId: string;
}

export interface DepartureWindowCandidate {
  offsetHours: number;
  departureMs: number;
  departureLabel: string;
  score: number;
  maxPrecipProb: number;
  maxWindKmh: number;
  worstSeverity: RouteHazardSeverity;
  summary: string;
}

export interface EvaluatedRoutePlan {
  departureMs: number;
  arrivalMs: number;
  checkpoints: EvaluatedCheckpoint[];
  hazards: RouteHazardItem[];
  overallSeverity: RouteHazardSeverity;
  overallHeadline: string;
  overallNote: string;
  minTempC: number;
  maxTempC: number;
  peakPrecipProb: number;
  peakWindKmh: number;
  bestWindow: DepartureWindowCandidate | null;
  candidateWindows: DepartureWindowCandidate[];
}

export interface SavedRouteEntry {
  id: string;
  origin: RoutePlaceSuggestion;
  destination: RoutePlaceSuggestion;
  mode: RouteTravelMode;
  savedAt: number;
}

export interface ExampleRoutePreset {
  id: string;
  label: string;
  origin: RoutePlaceSuggestion;
  destination: RoutePlaceSuggestion;
  mode: RouteTravelMode;
}

export const EXAMPLE_ROUTES: ExampleRoutePreset[] = [
  {
    id: 'vja-vzg',
    label: 'Vijayawada → Visakhapatnam',
    origin: {
      id: 'ex-vijayawada',
      name: 'Vijayawada',
      region: 'Andhra Pradesh',
      country: 'India',
      lat: 16.5062,
      lng: 80.648,
    },
    destination: {
      id: 'ex-visakhapatnam',
      name: 'Visakhapatnam',
      region: 'Andhra Pradesh',
      country: 'India',
      lat: 17.6868,
      lng: 83.2185,
    },
    mode: 'driving',
  },
  {
    id: 'blr-maa',
    label: 'Bengaluru → Chennai',
    origin: {
      id: 'ex-bengaluru',
      name: 'Bengaluru',
      region: 'Karnataka',
      country: 'India',
      lat: 12.9716,
      lng: 77.5946,
    },
    destination: {
      id: 'ex-chennai',
      name: 'Chennai',
      region: 'Tamil Nadu',
      country: 'India',
      lat: 13.0827,
      lng: 80.2707,
    },
    mode: 'driving',
  },
  {
    id: 'hyd-vja',
    label: 'Hyderabad → Vijayawada',
    origin: {
      id: 'ex-hyderabad',
      name: 'Hyderabad',
      region: 'Telangana',
      country: 'India',
      lat: 17.385,
      lng: 78.4867,
    },
    destination: {
      id: 'ex-vijayawada-2',
      name: 'Vijayawada',
      region: 'Andhra Pradesh',
      country: 'India',
      lat: 16.5062,
      lng: 80.648,
    },
    mode: 'driving',
  },
];

export function describeWmoWeatherCode(code: number): {
  emoji: string;
  condition: string;
} {
  if (code === 0) return { emoji: '☀️', condition: 'Clear Sky' };
  if (code === 1) return { emoji: '🌤️', condition: 'Mainly Clear' };
  if (code === 2) return { emoji: '⛅', condition: 'Partly Cloudy' };
  if (code === 3) return { emoji: '☁️', condition: 'Overcast' };
  if (code === 45 || code === 48) return { emoji: '🌫️', condition: 'Foggy' };
  if (code === 51 || code === 53 || code === 55) {
    return { emoji: '🌦️', condition: 'Light Drizzle' };
  }
  if (code === 56 || code === 57) {
    return { emoji: '🌧️', condition: 'Freezing Drizzle' };
  }
  if (code === 61 || code === 80) return { emoji: '🌧️', condition: 'Light Rain' };
  if (code === 63 || code === 81) return { emoji: '🌧️', condition: 'Moderate Rain' };
  if (code === 65 || code === 82) return { emoji: '⛈️', condition: 'Heavy Rain' };
  if (code === 66 || code === 67) return { emoji: '🌧️', condition: 'Freezing Rain' };
  if (code === 71 || code === 73 || code === 75 || code === 77 || code === 85 || code === 86) {
    return { emoji: '❄️', condition: 'Snowfall' };
  }
  if (code === 95) return { emoji: '⛈️', condition: 'Thunderstorm' };
  if (code === 96 || code === 99) {
    return { emoji: '⛈️', condition: 'Severe Thunderstorm' };
  }
  return { emoji: '⛅', condition: 'Variable Clouds' };
}

export function formatDistance(distanceKm: number, unit: TemperatureUnit): string {
  if (unit === 'F') {
    const miles = distanceKm * 0.621371;
    return miles >= 100 ? `${Math.round(miles)} mi` : `${miles.toFixed(1)} mi`;
  }
  return distanceKm >= 100
    ? `${Math.round(distanceKm)} km`
    : `${distanceKm.toFixed(1)} km`;
}

export function formatDuration(durationSec: number): string {
  const totalMinutes = Math.max(1, Math.round(durationSec / 60));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;

  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return `${mins} min`;
}

export function formatClockLabel(timestampMs: number, referenceMs?: number): string {
  const date = new Date(timestampMs);
  const timeStr = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);

  if (!referenceMs) {
    return timeStr;
  }

  const refDate = new Date(referenceMs);
  const sameDay =
    date.getFullYear() === refDate.getFullYear() &&
    date.getMonth() === refDate.getMonth() &&
    date.getDate() === refDate.getDate();

  if (sameDay) {
    return timeStr;
  }

  const dayStr = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
  }).format(date);
  return `${dayStr} ${timeStr}`;
}

export function toLocalDateTimeInputValue(timestampMs: number): string {
  const date = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatPlaceSubtitle(place: RoutePlaceSuggestion): string {
  return [place.region, place.country].filter(Boolean).join(', ');
}

const SEVERITY_RANK: Record<RouteHazardSeverity, number> = {
  clear: 0,
  caution: 1,
  warning: 2,
  severe: 3,
};

function severityToLabel(severity: RouteHazardSeverity): string {
  switch (severity) {
    case 'severe':
      return 'Severe Hazard';
    case 'warning':
      return 'Weather Warning';
    case 'caution':
      return 'Use Caution';
    default:
      return 'Clear';
  }
}

export function getSeverityColorHex(severity: RouteHazardSeverity): string {
  switch (severity) {
    case 'severe':
      return '#b91c1c';
    case 'warning':
      return '#c26a0a';
    case 'caution':
      return '#1b5e86';
    default:
      return '#0b7285';
  }
}

function findClosestHourlyIndex(timeUtc: string[], targetMs: number): number {
  if (timeUtc.length === 0) {
    return 0;
  }

  let bestIndex = 0;
  let bestDiff = Infinity;

  for (let i = 0; i < timeUtc.length; i += 1) {
    const parsed = Date.parse(timeUtc[i]);
    if (Number.isNaN(parsed)) {
      continue;
    }
    const diff = Math.abs(parsed - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIndex = i;
    }
  }

  return bestIndex;
}

function classifyCheckpointWeather(input: {
  weatherCode: number;
  precipProb: number;
  precipMm: number;
  windKmh: number;
  windGustKmh: number;
  visibilityKm: number;
  tempC: number;
  mode: RouteTravelMode;
}): { severity: RouteHazardSeverity; reasons: string[]; penaltyScore: number } {
  const reasons: string[] = [];
  let severity: RouteHazardSeverity = 'clear';
  let penaltyScore = 0;

  const raise = (next: RouteHazardSeverity) => {
    if (SEVERITY_RANK[next] > SEVERITY_RANK[severity]) {
      severity = next;
    }
  };

  // Thunderstorms & hail
  if (input.weatherCode >= 95) {
    raise('severe');
    reasons.push('Thunderstorm activity along this segment');
    penaltyScore += 95;
  }

  // Freezing rain / snow
  if (
    input.weatherCode === 56 ||
    input.weatherCode === 57 ||
    input.weatherCode === 66 ||
    input.weatherCode === 67
  ) {
    raise('severe');
    reasons.push('Freezing rain risk — slick road surfaces');
    penaltyScore += 90;
  } else if (
    (input.weatherCode >= 71 && input.weatherCode <= 77) ||
    input.weatherCode === 85 ||
    input.weatherCode === 86
  ) {
    raise('warning');
    reasons.push('Snowfall expected along this leg');
    penaltyScore += 65;
  }

  // Heavy vs light precipitation
  if (input.precipMm >= 4 || input.weatherCode === 65 || input.weatherCode === 82) {
    raise('warning');
    reasons.push(`Heavy rain (${input.precipMm.toFixed(1)} mm/h)`);
    penaltyScore += 55 + input.precipMm * 4;
  } else if (input.precipMm >= 0.6 || input.precipProb >= 60) {
    raise(input.mode === 'driving' ? 'caution' : 'warning');
    reasons.push(`Rain likely (${input.precipProb}% chance)`);
    penaltyScore += 28 + input.precipProb * 0.25;
  } else if (input.precipProb >= 35) {
    raise('caution');
    reasons.push(`Passing showers possible (${input.precipProb}%)`);
    penaltyScore += 14 + input.precipProb * 0.15;
  } else {
    penaltyScore += input.precipProb * 0.1;
  }

  // Wind & gusts (stricter thresholds for cyclists)
  const severeWind = input.mode === 'cycling' ? 40 : 58;
  const warnWind = input.mode === 'cycling' ? 28 : 42;
  const cautionWind = input.mode === 'cycling' ? 20 : 30;
  const peakWind = Math.max(input.windKmh, input.windGustKmh);

  if (peakWind >= severeWind) {
    raise('severe');
    reasons.push(`Strong wind gusts up to ${peakWind} km/h`);
    penaltyScore += 55;
  } else if (peakWind >= warnWind) {
    raise('warning');
    reasons.push(`Gusty crosswinds (${peakWind} km/h)`);
    penaltyScore += 30;
  } else if (peakWind >= cautionWind) {
    raise('caution');
    reasons.push(`Breezy winds (${peakWind} km/h)`);
    penaltyScore += 12;
  }

  // Low visibility / fog
  if (input.visibilityKm <= 1.2 || input.weatherCode === 45 || input.weatherCode === 48) {
    raise(input.visibilityKm <= 0.6 ? 'warning' : 'caution');
    reasons.push(`Reduced visibility (${input.visibilityKm.toFixed(1)} km)`);
    penaltyScore += input.visibilityKm <= 0.6 ? 40 : 18;
  }

  // Extreme heat / freezing
  if (input.tempC >= 40) {
    raise(input.mode === 'driving' ? 'caution' : 'warning');
    reasons.push(`Extreme heat (${Math.round(input.tempC)}°C)`);
    penaltyScore += 22;
  } else if (input.tempC <= 1) {
    raise('caution');
    reasons.push(`Near-freezing air (${Math.round(input.tempC)}°C)`);
    penaltyScore += 20;
  }

  return { severity, reasons, penaltyScore };
}

function evaluateCheckpointsAtDeparture(
  plan: RoutePlanData,
  departureMs: number
): {
  checkpoints: EvaluatedCheckpoint[];
  totalScore: number;
  worstSeverity: RouteHazardSeverity;
  maxPrecipProb: number;
  maxWindKmh: number;
} {
  let totalScore = 0;
  let worstSeverity: RouteHazardSeverity = 'clear';
  let maxPrecipProb = 0;
  let maxWindKmh = 0;

  const checkpoints: EvaluatedCheckpoint[] = plan.checkpoints.map((cp) => {
    const etaMs = departureMs + cp.elapsedSec * 1000;
    const slotIdx = findClosestHourlyIndex(cp.hourly.timeUtc, etaMs);

    const tempC = cp.hourly.tempC[slotIdx] ?? 22;
    const feelsLikeC = cp.hourly.feelsLikeC[slotIdx] ?? tempC;
    const precipProb = cp.hourly.precipProb[slotIdx] ?? 0;
    const precipMm = cp.hourly.precipMm[slotIdx] ?? 0;
    const weatherCode = cp.hourly.weatherCode[slotIdx] ?? 0;
    const windKmh = cp.hourly.windKmh[slotIdx] ?? 0;
    const windGustKmh = cp.hourly.windGustKmh[slotIdx] ?? windKmh;
    const visibilityKm = cp.hourly.visibilityKm[slotIdx] ?? 10;
    const uvIndex = cp.hourly.uvIndex?.[slotIdx] ?? 0;
    const cloudCoverPct = cp.hourly.cloudCoverPct?.[slotIdx] ?? 25;

    const { emoji, condition } = describeWmoWeatherCode(weatherCode);
    const classification = classifyCheckpointWeather({
      weatherCode,
      precipProb,
      precipMm,
      windKmh,
      windGustKmh,
      visibilityKm,
      tempC,
      mode: plan.mode,
    });

    totalScore += classification.penaltyScore;
    if (SEVERITY_RANK[classification.severity] > SEVERITY_RANK[worstSeverity]) {
      worstSeverity = classification.severity;
    }
    if (precipProb > maxPrecipProb) {
      maxPrecipProb = precipProb;
    }
    const localPeakWind = Math.max(windKmh, windGustKmh);
    if (localPeakWind > maxWindKmh) {
      maxWindKmh = localPeakWind;
    }

    return {
      id: cp.id,
      index: cp.index,
      label: cp.label,
      isOrigin: cp.isOrigin,
      isDestination: cp.isDestination,
      lat: cp.lat,
      lng: cp.lng,
      distanceKmFromStart: cp.distanceKmFromStart,
      elapsedSec: cp.elapsedSec,
      geometryIndex: cp.geometryIndex,
      etaMs,
      etaLabel: formatClockLabel(etaMs, departureMs),
      tempC,
      feelsLikeC,
      precipProb,
      precipMm,
      weatherCode,
      emoji,
      condition,
      windKmh,
      windGustKmh,
      visibilityKm,
      uvIndex,
      cloudCoverPct,
      severity: classification.severity,
      severityLabel: severityToLabel(classification.severity),
      hazardReasons: classification.reasons,
    };
  });

  return {
    checkpoints,
    totalScore,
    worstSeverity,
    maxPrecipProb,
    maxWindKmh,
  };
}

export function evaluateRoutePlan(
  plan: RoutePlanData,
  departureMs: number,
  nowReferenceMs = Date.now()
): EvaluatedRoutePlan {
  const primary = evaluateCheckpointsAtDeparture(plan, departureMs);
  const arrivalMs = departureMs + plan.durationSec * 1000;

  let minTempC = Infinity;
  let maxTempC = -Infinity;
  const hazards: RouteHazardItem[] = [];

  for (const cp of primary.checkpoints) {
    if (cp.tempC < minTempC) minTempC = cp.tempC;
    if (cp.tempC > maxTempC) maxTempC = cp.tempC;

    if (cp.severity !== 'clear' && cp.hazardReasons.length > 0) {
      hazards.push({
        id: `haz-${cp.id}`,
        severity: cp.severity,
        title: `${cp.label} · ${cp.etaLabel}`,
        detail: cp.hazardReasons.join(' · '),
        checkpointId: cp.id,
      });
    }
  }

  if (!Number.isFinite(minTempC)) minTempC = 20;
  if (!Number.isFinite(maxTempC)) maxTempC = 20;

  let overallHeadline = 'Clear Route Conditions';
  let overallNote =
    'Dry skies and comfortable travel weather expected from departure through arrival.';

  if (primary.worstSeverity === 'severe') {
    overallHeadline = 'Severe Weather Along Route';
    overallNote =
      'Storms, high gusts, or hazardous road weather detected. Consider delaying departure to a calmer window.';
  } else if (primary.worstSeverity === 'warning') {
    overallHeadline = 'Weather Warning on Route';
    overallNote =
      'Heavy rain, gusty winds, or low visibility expected along part of this journey.';
  } else if (primary.worstSeverity === 'caution') {
    overallHeadline = 'Mixed Conditions — Use Caution';
    overallNote =
      'Passing showers, breezes, or light haze expected along sections of the route.';
  }

  // Score candidate departure windows over the next 24h (every 2 hours) using already-fetched UTC hourly series
  const baseHourMs = Math.ceil(nowReferenceMs / (60 * 60 * 1000)) * (60 * 60 * 1000);
  const candidateWindows: DepartureWindowCandidate[] = [];

  for (let offsetHours = 0; offsetHours <= 24; offsetHours += 2) {
    const candidateMs =
      offsetHours === 0 ? nowReferenceMs : baseHourMs + offsetHours * 3600 * 1000;
    const evaluation = evaluateCheckpointsAtDeparture(plan, candidateMs);

    const summary =
      evaluation.worstSeverity === 'clear'
        ? `Dry · peak ${evaluation.maxPrecipProb}% rain`
        : `${severityToLabel(evaluation.worstSeverity)} · peak ${evaluation.maxPrecipProb}% rain`;

    candidateWindows.push({
      offsetHours,
      departureMs: candidateMs,
      departureLabel:
        offsetHours === 0
          ? 'Leave Now'
          : formatClockLabel(candidateMs, nowReferenceMs),
      score: Math.round(evaluation.totalScore),
      maxPrecipProb: evaluation.maxPrecipProb,
      maxWindKmh: evaluation.maxWindKmh,
      worstSeverity: evaluation.worstSeverity,
      summary,
    });
  }

  const sortedWindows = [...candidateWindows].sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    return a.offsetHours - b.offsetHours;
  });

  const bestWindow = sortedWindows[0] ?? null;

  return {
    departureMs,
    arrivalMs,
    checkpoints: primary.checkpoints,
    hazards,
    overallSeverity: primary.worstSeverity,
    overallHeadline,
    overallNote,
    minTempC,
    maxTempC,
    peakPrecipProb: primary.maxPrecipProb,
    peakWindKmh: primary.maxWindKmh,
    bestWindow,
    candidateWindows,
  };
}
