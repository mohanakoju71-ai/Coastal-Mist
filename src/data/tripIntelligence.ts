import {
  describeWmoWeatherCode,
  type EvaluatedRoutePlan,
  type RouteDestinationDailyDay,
  type RoutePlanData,
} from './routeWeather';
import { formatTemp, formatWind, type TemperatureUnit } from './sampleWeather';

export type TripActivityId =
  | 'road-trip'
  | 'picnic'
  | 'beach-cycling'
  | 'stargazing';

export type BestDayStatus = 'ideal' | 'good' | 'fair' | 'tough';

export interface TripActivityOption {
  id: TripActivityId;
  label: string;
  shortLabel: string;
  focusNote: string;
}

export const TRIP_ACTIVITIES: TripActivityOption[] = [
  {
    id: 'road-trip',
    label: 'Road Trip',
    shortLabel: 'Road Trip',
    focusNote: 'Dry pavement, clear visibility, mild crosswinds',
  },
  {
    id: 'picnic',
    label: 'Picnic & Outdoors',
    shortLabel: 'Picnic',
    focusNote: 'Comfortable warmth, low rain risk, light breeze',
  },
  {
    id: 'beach-cycling',
    label: 'Beach & Cycling',
    shortLabel: 'Beach / Bike',
    focusNote: 'Bright skies, manageable wind & UV, dry air',
  },
  {
    id: 'stargazing',
    label: 'Stargazing',
    shortLabel: 'Stargazing',
    focusNote: 'Clear night skies after sunset, zero storms',
  },
];

export interface BestDayFactors {
  rain: number;
  wind: number;
  comfort: number;
  sky: number;
}

export interface BestDayScore {
  dateIso: string;
  dayShort: string;
  dayFull: string;
  dateLabel: string;
  rank: number;
  score: number;
  status: BestDayStatus;
  statusLabel: string;
  emoji: string;
  condition: string;
  tempMaxC: number;
  tempMinC: number;
  precipProbMax: number;
  windMaxKmh: number;
  uvIndexMax: number;
  cloudCoverPct: number;
  bestWindowLabel: string;
  recommendedDepartureMs: number;
  factors: BestDayFactors;
  primaryReason: string;
  compactMetric: string;
}

export interface BestDayAnalysis {
  activity: TripActivityOption;
  destinationName: string;
  bestDay: BestDayScore | null;
  rankedDays: BestDayScore[];
  chronologicalDays: BestDayScore[];
}

export type TripLengthMode = 'day-trip' | 'overnight';

export type PackingCategory = 'wear' | 'pack';

export type PackingIconId =
  | 'layers'
  | 'sun'
  | 'rain'
  | 'wind'
  | 'cold'
  | 'heat'
  | 'visibility'
  | 'bike'
  | 'walk'
  | 'hydration';

export interface PackingChecklistItem {
  id: string;
  category: PackingCategory;
  icon: PackingIconId;
  title: string;
  detail: string;
  priority: number;
}

export interface RoutePackingPlan {
  headline: string;
  subline: string;
  items: PackingChecklistItem[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function formatDayLabels(
  dateIso: string,
  index: number
): { dayShort: string; dayFull: string; dateLabel: string } {
  const parsed = Date.parse(`${dateIso}T12:00:00Z`);
  if (Number.isNaN(parsed)) {
    return {
      dayShort: index === 0 ? 'Today' : `Day ${index + 1}`,
      dayFull: index === 0 ? 'Today' : `Day ${index + 1}`,
      dateLabel: dateIso,
    };
  }
  const date = new Date(parsed);
  const weekdayShort = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    timeZone: 'UTC',
  }).format(date);
  const weekdayFull = new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    timeZone: 'UTC',
  }).format(date);
  const dateLabel = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date);

  return {
    dayShort: index === 0 ? 'Today' : index === 1 ? 'Tomorrow' : weekdayShort,
    dayFull: index === 0 ? 'Today' : index === 1 ? 'Tomorrow' : weekdayFull,
    dateLabel,
  };
}

function formatLocalClockFromUtc(utcIso: string, offsetMinutes = 0): string {
  const ms = Date.parse(utcIso);
  if (Number.isNaN(ms)) return '';
  try {
    return new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(ms + offsetMinutes * 60 * 1000));
  } catch {
    return '';
  }
}

function deriveFallbackDailyFromHourly(
  plan: RoutePlanData
): RouteDestinationDailyDay[] {
  const dest = plan.checkpoints[plan.checkpoints.length - 1];
  if (!dest || dest.hourly.timeUtc.length === 0) {
    return [];
  }

  const byDate = new Map<string, number[]>();
  dest.hourly.timeUtc.forEach((iso, idx) => {
    const key = iso.slice(0, 10);
    const list = byDate.get(key) ?? [];
    list.push(idx);
    byDate.set(key, list);
  });

  return Array.from(byDate.entries())
    .slice(0, 5)
    .map(([dateIso, indices]) => {
      let tempMaxC = -Infinity;
      let tempMinC = Infinity;
      let feelsLikeMaxC = -Infinity;
      let feelsLikeMinC = Infinity;
      let precipProbMax = 0;
      let precipSumMm = 0;
      let windMaxKmh = 0;
      let uvIndexMax = 0;
      let cloudSum = 0;
      let weatherCode = 0;

      for (const idx of indices) {
        const t = dest.hourly.tempC[idx] ?? 22;
        const fl = dest.hourly.feelsLikeC[idx] ?? t;
        const pp = dest.hourly.precipProb[idx] ?? 0;
        const pm = dest.hourly.precipMm[idx] ?? 0;
        const ws = dest.hourly.windKmh[idx] ?? 0;
        const uv = dest.hourly.uvIndex?.[idx] ?? 0;
        const cc = dest.hourly.cloudCoverPct?.[idx] ?? 25;
        const wc = dest.hourly.weatherCode[idx] ?? 0;

        if (t > tempMaxC) tempMaxC = t;
        if (t < tempMinC) tempMinC = t;
        if (fl > feelsLikeMaxC) feelsLikeMaxC = fl;
        if (fl < feelsLikeMinC) feelsLikeMinC = fl;
        if (pp > precipProbMax) precipProbMax = pp;
        precipSumMm += pm;
        if (ws > windMaxKmh) windMaxKmh = ws;
        if (uv > uvIndexMax) uvIndexMax = uv;
        cloudSum += cc;
        if (wc > weatherCode) weatherCode = wc;
      }

      const cloudCoverMeanPct = Math.round(cloudSum / Math.max(1, indices.length));
      return {
        dateIso,
        weatherCode,
        tempMaxC: Math.round(tempMaxC * 10) / 10,
        tempMinC: Math.round(tempMinC * 10) / 10,
        feelsLikeMaxC: Math.round(feelsLikeMaxC * 10) / 10,
        feelsLikeMinC: Math.round(feelsLikeMinC * 10) / 10,
        precipProbMax,
        precipSumMm: Math.round(precipSumMm * 10) / 10,
        windMaxKmh,
        uvIndexMax: Math.round(uvIndexMax * 10) / 10,
        cloudCoverMeanPct,
        eveningCloudCoverPct: cloudCoverMeanPct,
        sunriseUtc: `${dateIso}T06:00:00Z`,
        sunsetUtc: `${dateIso}T18:00:00Z`,
      };
    });
}

function scoreToStatus(score: number): {
  status: BestDayStatus;
  statusLabel: string;
} {
  if (score >= 80) return { status: 'ideal', statusLabel: 'Ideal' };
  if (score >= 64) return { status: 'good', statusLabel: 'Good' };
  if (score >= 46) return { status: 'fair', statusLabel: 'Fair' };
  return { status: 'tough', statusLabel: 'Tough' };
}

function buildRecommendedDepartureMs(
  dateIso: string,
  localHour: number,
  localMinute = 0,
  sunsetUtc?: string
): number {
  const now = Date.now();
  if (sunsetUtc) {
    const sunsetMs = Date.parse(sunsetUtc);
    if (!Number.isNaN(sunsetMs)) {
      const candidate = sunsetMs + 45 * 60 * 1000;
      return candidate < now ? now + 15 * 60 * 1000 : candidate;
    }
  }
  const parts = dateIso.split('-').map(Number);
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    const localDate = new Date(
      parts[0],
      parts[1] - 1,
      parts[2],
      localHour,
      localMinute,
      0,
      0
    );
    const ms = localDate.getTime();
    if (!Number.isNaN(ms)) {
      return ms < now ? now + 15 * 60 * 1000 : ms;
    }
  }
  return now + 15 * 60 * 1000;
}

function scoreDayForActivity(
  day: RouteDestinationDailyDay,
  activity: TripActivityId,
  unit: TemperatureUnit
): {
  score: number;
  bestWindowLabel: string;
  recommendedDepartureMs: number;
  factors: BestDayFactors;
  primaryReason: string;
  compactMetric: string;
} {
  let score = 100;
  const isStorm = day.weatherCode >= 95;
  const isFog = day.weatherCode === 45 || day.weatherCode === 48;
  const isSnow =
    (day.weatherCode >= 71 && day.weatherCode <= 77) ||
    day.weatherCode === 85 ||
    day.weatherCode === 86;

  const rainFactor = clamp(
    Math.round(
      100 -
        day.precipProbMax * 0.85 -
        Math.min(20, day.precipSumMm * 3) -
        (isStorm ? 25 : 0)
    ),
    5,
    100
  );
  const windFactor = clamp(
    Math.round(100 - Math.max(0, day.windMaxKmh - 12) * 1.8),
    10,
    100
  );

  if (activity === 'road-trip') {
    if (isStorm) score -= 42;
    if (isSnow) score -= 35;
    if (isFog) score -= 18;
    score -= day.precipProbMax * 0.42;
    score -= Math.min(22, day.precipSumMm * 2.4);
    if (day.windMaxKmh > 25) score -= (day.windMaxKmh - 25) * 0.9;
    if (day.tempMaxC > 39) score -= (day.tempMaxC - 39) * 2.5;
    if (day.tempMinC < 1) score -= (1 - day.tempMinC) * 3;

    const finalScore = clamp(Math.round(score), 10, 99);
    const bestWindowLabel =
      day.tempMaxC >= 35
        ? '6:30 AM – 10:30 AM'
        : isFog
          ? '10:00 AM – 4:00 PM'
          : '8:00 AM – 2:00 PM';
    const recommendedDepartureMs = buildRecommendedDepartureMs(
      day.dateIso,
      day.tempMaxC >= 35 ? 6 : isFog ? 10 : 8,
      day.tempMaxC >= 35 ? 30 : 0
    );

    const comfortFactor = clamp(
      Math.round(
        100 -
          Math.max(0, day.tempMaxC - 33) * 4 -
          Math.max(0, 5 - day.tempMinC) * 4
      ),
      15,
      100
    );
    const skyFactor = clamp(
      Math.round(
        100 - day.cloudCoverMeanPct * 0.5 - (isFog ? 30 : 0) - (isStorm ? 25 : 0)
      ),
      10,
      100
    );

    let primaryReason: string;
    if (isStorm) {
      primaryReason = `Thunderstorm risk (${day.precipProbMax}% rain) — delay highway legs`;
    } else if (day.precipProbMax >= 55) {
      primaryReason = `Wet roads likely (${day.precipProbMax}% rain, ${day.precipSumMm.toFixed(1)} mm)`;
    } else if (day.windMaxKmh >= 36) {
      primaryReason = `Gusty crosswinds up to ${formatWind(day.windMaxKmh, unit)}`;
    } else if (day.precipProbMax <= 20 && day.windMaxKmh <= 24) {
      primaryReason = `Dry road stretch (${day.precipProbMax}% rain) with calm ${formatWind(day.windMaxKmh, unit)} winds`;
    } else {
      primaryReason = `Mostly clear driving · ${day.precipProbMax}% shower chance, ${formatWind(day.windMaxKmh, unit)} breeze`;
    }

    return {
      score: finalScore,
      bestWindowLabel,
      recommendedDepartureMs,
      factors: {
        rain: rainFactor,
        wind: windFactor,
        comfort: comfortFactor,
        sky: skyFactor,
      },
      primaryReason,
      compactMetric: `${day.precipProbMax}% rain · ${formatWind(day.windMaxKmh, unit)}`,
    };
  }

  if (activity === 'picnic') {
    if (isStorm) score -= 48;
    if (isSnow) score -= 42;
    score -= day.precipProbMax * 0.55;
    score -= Math.min(24, day.precipSumMm * 3);
    const comfortDiff = Math.abs(day.tempMaxC - 23);
    if (comfortDiff > 4) score -= (comfortDiff - 4) * 2.4;
    if (day.windMaxKmh > 18) score -= (day.windMaxKmh - 18) * 1.1;
    if (day.uvIndexMax >= 9) score -= (day.uvIndexMax - 8) * 3;

    const finalScore = clamp(Math.round(score), 10, 99);
    const bestWindowLabel =
      day.tempMaxC >= 32
        ? '7:30 AM – 10:30 AM or 4:30 PM – 6:30 PM'
        : day.tempMaxC <= 16
          ? '12:00 PM – 3:30 PM'
          : '10:00 AM – 2:30 PM';
    const recommendedDepartureMs = buildRecommendedDepartureMs(
      day.dateIso,
      day.tempMaxC >= 32 ? 7 : day.tempMaxC <= 16 ? 12 : 10,
      day.tempMaxC >= 32 ? 30 : 0
    );

    const comfortFactor = clamp(
      Math.round(100 - Math.max(0, comfortDiff - 3) * 4.2),
      10,
      100
    );
    const skyFactor = clamp(
      Math.round(100 - day.cloudCoverMeanPct * 0.55 - (isStorm ? 25 : 0)),
      15,
      100
    );

    let primaryReason: string;
    if (day.precipProbMax >= 55) {
      primaryReason = `High rain chance (${day.precipProbMax}%) may interrupt outdoor setup`;
    } else if (day.tempMaxC >= 35) {
      primaryReason = `Hot afternoon (${formatTemp(day.tempMaxC, unit)}) — pick shaded morning slot`;
    } else if (day.windMaxKmh >= 28) {
      primaryReason = `Breezy gusts (${formatWind(day.windMaxKmh, unit)}) for open blankets`;
    } else {
      primaryReason = `Comfortable ${formatTemp(day.tempMaxC, unit)} high, ${day.precipProbMax}% rain risk, light ${formatWind(day.windMaxKmh, unit)} breeze`;
    }

    return {
      score: finalScore,
      bestWindowLabel,
      recommendedDepartureMs,
      factors: {
        rain: rainFactor,
        wind: windFactor,
        comfort: comfortFactor,
        sky: skyFactor,
      },
      primaryReason,
      compactMetric: `${day.precipProbMax}% rain · High ${formatTemp(day.tempMaxC, unit)}`,
    };
  }

  if (activity === 'beach-cycling') {
    if (isStorm) score -= 50;
    if (isSnow) score -= 45;
    score -= day.precipProbMax * 0.52;
    score -= Math.min(20, day.precipSumMm * 2.5);
    const warmthDiff = Math.abs(day.tempMaxC - 26);
    if (warmthDiff > 5) score -= (warmthDiff - 5) * 2.1;
    if (day.windMaxKmh > 22) score -= (day.windMaxKmh - 22) * 1.35;
    if (day.cloudCoverMeanPct > 65) score -= (day.cloudCoverMeanPct - 65) * 0.35;
    if (day.uvIndexMax >= 10) score -= 8;

    const finalScore = clamp(Math.round(score), 10, 99);
    const bestWindowLabel =
      day.uvIndexMax >= 7 || day.tempMaxC >= 32
        ? '6:30 AM – 9:30 AM or 4:00 PM – 6:30 PM'
        : '9:00 AM – 1:00 PM';
    const recommendedDepartureMs = buildRecommendedDepartureMs(
      day.dateIso,
      day.uvIndexMax >= 7 || day.tempMaxC >= 32 ? 6 : 9,
      day.uvIndexMax >= 7 || day.tempMaxC >= 32 ? 30 : 0
    );

    const comfortFactor = clamp(
      Math.round(100 - Math.max(0, warmthDiff - 4) * 3.8 - (day.uvIndexMax >= 10 ? 10 : 0)),
      10,
      100
    );
    const skyFactor = clamp(
      Math.round(100 - day.cloudCoverMeanPct * 0.72),
      10,
      100
    );

    let primaryReason: string;
    if (day.precipProbMax >= 50) {
      primaryReason = `Showers likely (${day.precipProbMax}%) — slick lanes & choppy air`;
    } else if (day.windMaxKmh >= 28) {
      primaryReason = `Strong headwinds up to ${formatWind(day.windMaxKmh, unit)}`;
    } else if (day.uvIndexMax >= 8) {
      primaryReason = `Bright skies (${100 - day.cloudCoverMeanPct}% clear) · UV ${Math.round(day.uvIndexMax)}, ride early or late`;
    } else {
      primaryReason = `Bright ${formatTemp(day.tempMaxC, unit)} conditions with ${formatWind(day.windMaxKmh, unit)} breeze & UV ${Math.round(day.uvIndexMax)}`;
    }

    return {
      score: finalScore,
      bestWindowLabel,
      recommendedDepartureMs,
      factors: {
        rain: rainFactor,
        wind: windFactor,
        comfort: comfortFactor,
        sky: skyFactor,
      },
      primaryReason,
      compactMetric: `UV ${Math.round(day.uvIndexMax)} · ${formatWind(day.windMaxKmh, unit)}`,
    };
  }

  // Stargazing
  if (isStorm) score -= 50;
  if (isFog) score -= 28;
  score -= day.eveningCloudCoverPct * 0.72;
  score -= day.precipProbMax * 0.35;
  if (day.windMaxKmh > 30) score -= (day.windMaxKmh - 30) * 0.6;

  const finalScore = clamp(Math.round(score), 10, 99);
  const startClock = formatLocalClockFromUtc(day.sunsetUtc, 75);
  const endClock = formatLocalClockFromUtc(day.sunsetUtc, 240);
  const bestWindowLabel =
    startClock && endClock
      ? `${startClock} – ${endClock}`
      : '8:30 PM – 11:30 PM';
  const recommendedDepartureMs = buildRecommendedDepartureMs(
    day.dateIso,
    20,
    0,
    day.sunsetUtc
  );

  const comfortFactor = clamp(
    Math.round(100 - Math.max(0, 14 - day.tempMinC) * 3.5),
    20,
    100
  );
  const skyFactor = clamp(
    Math.round(100 - day.eveningCloudCoverPct - (isFog ? 25 : 0)),
    5,
    100
  );

  let primaryReason: string;
  if (day.eveningCloudCoverPct <= 20 && day.precipProbMax <= 20) {
    primaryReason = `Crisp night skies (${day.eveningCloudCoverPct}% cloud cover after sunset)`;
  } else if (day.eveningCloudCoverPct <= 45 && day.precipProbMax <= 35) {
    primaryReason = `Partly clear evening (${day.eveningCloudCoverPct}% clouds) with good stargazing breaks`;
  } else if (day.precipProbMax >= 55) {
    primaryReason = `Rain & thick cloud cover (${day.eveningCloudCoverPct}%) will block visibility`;
  } else {
    primaryReason = `Heavy evening clouds (${day.eveningCloudCoverPct}%) reduce star clarity`;
  }

  return {
    score: finalScore,
    bestWindowLabel,
    recommendedDepartureMs,
    factors: {
      rain: rainFactor,
      wind: windFactor,
      comfort: comfortFactor,
      sky: skyFactor,
    },
    primaryReason,
    compactMetric: `${day.eveningCloudCoverPct}% night clouds`,
  };
}

export function computeBestDayToGo(
  plan: RoutePlanData,
  activityId: TripActivityId,
  unit: TemperatureUnit
): BestDayAnalysis {
  const activity =
    TRIP_ACTIVITIES.find((item) => item.id === activityId) ??
    TRIP_ACTIVITIES[0];

  const sourceDays =
    plan.destinationDaily5 && plan.destinationDaily5.length > 0
      ? plan.destinationDaily5
      : deriveFallbackDailyFromHourly(plan);

  const scored = sourceDays.map((day, index) => {
    const labels = formatDayLabels(day.dateIso, index);
    const { emoji, condition } = describeWmoWeatherCode(day.weatherCode);
    const evaluated = scoreDayForActivity(day, activityId, unit);
    const statusInfo = scoreToStatus(evaluated.score);

    return {
      dateIso: day.dateIso,
      dayShort: labels.dayShort,
      dayFull: labels.dayFull,
      dateLabel: labels.dateLabel,
      rank: index + 1,
      score: evaluated.score,
      status: statusInfo.status,
      statusLabel: statusInfo.statusLabel,
      emoji,
      condition,
      tempMaxC: day.tempMaxC,
      tempMinC: day.tempMinC,
      precipProbMax: day.precipProbMax,
      windMaxKmh: day.windMaxKmh,
      uvIndexMax: day.uvIndexMax,
      cloudCoverPct:
        activityId === 'stargazing'
          ? day.eveningCloudCoverPct
          : day.cloudCoverMeanPct,
      bestWindowLabel: evaluated.bestWindowLabel,
      recommendedDepartureMs: evaluated.recommendedDepartureMs,
      factors: evaluated.factors,
      primaryReason: evaluated.primaryReason,
      compactMetric: evaluated.compactMetric,
    };
  });

  const ranked = [...scored]
    .sort((a, b) => b.score - a.score)
    .map((entry, idx) => ({ ...entry, rank: idx + 1 }));

  const rankMap = new Map(ranked.map((entry) => [entry.dateIso, entry.rank]));
  const chronologicalDays = scored.map((entry) => ({
    ...entry,
    rank: rankMap.get(entry.dateIso) ?? entry.rank,
  }));

  return {
    activity,
    destinationName: plan.destination.name,
    bestDay: ranked[0] ?? null,
    rankedDays: ranked,
    chronologicalDays,
  };
}

export function computeRoutePackingChecklist(
  plan: RoutePlanData,
  evaluated: EvaluatedRoutePlan,
  unit: TemperatureUnit,
  tripLength: TripLengthMode = 'day-trip'
): RoutePackingPlan {
  const checkpoints = evaluated.checkpoints;
  const originCp = checkpoints[0];
  const destCp = checkpoints[checkpoints.length - 1];

  const minTempC = evaluated.minTempC;
  const maxTempC = evaluated.maxTempC;
  const tempSwingC = Math.max(0, maxTempC - minTempC);
  const originToDestDeltaC =
    originCp && destCp ? Math.round((destCp.tempC - originCp.tempC) * 10) / 10 : 0;

  let peakUv = 0;
  let peakUvLabel = '';
  let maxFeelsLikeC = -Infinity;
  let minFeelsLikeC = Infinity;
  let minVisibilityKm = Infinity;
  let lowVisLabel = '';

  for (const cp of checkpoints) {
    if (cp.uvIndex > peakUv) {
      peakUv = cp.uvIndex;
      peakUvLabel = cp.label;
    }
    if (cp.feelsLikeC > maxFeelsLikeC) maxFeelsLikeC = cp.feelsLikeC;
    if (cp.feelsLikeC < minFeelsLikeC) minFeelsLikeC = cp.feelsLikeC;
    if (cp.visibilityKm < minVisibilityKm) {
      minVisibilityKm = cp.visibilityKm;
      lowVisLabel = cp.label;
    }
  }

  // Also check destination today's UV max if trip arrives before noon / midday
  const destTodayUv = plan.destinationDaily5?.[0]?.uvIndexMax ?? 0;
  const effectivePeakUv = Math.max(peakUv, Math.round(destTodayUv * 0.85 * 10) / 10);

  const rainyCheckpoints = checkpoints.filter(
    (cp) => cp.precipProb >= 35 || cp.precipMm >= 0.4
  );
  const peakRainCp =
    rainyCheckpoints.length > 0
      ? [...rainyCheckpoints].sort(
          (a, b) => b.precipProb - a.precipProb || b.precipMm - a.precipMm
        )[0]
      : null;

  const items: PackingChecklistItem[] = [];

  // 1. Primary Outfit (Wear) — calibrated to temp range & feels-like
  if (minFeelsLikeC <= 7) {
    items.push({
      id: 'wear-thermal',
      category: 'wear',
      icon: 'cold',
      title: 'Insulated jacket & warm base layer',
      detail: `Chilly stretches down to ${formatTemp(minFeelsLikeC, unit)} feels-like along the route`,
      priority: 100,
    });
  } else if (minTempC <= 15 && maxTempC >= 24) {
    items.push({
      id: 'wear-layers-swing',
      category: 'wear',
      icon: 'layers',
      title: 'Breathable tee + removable light jacket',
      detail: `${Math.round(tempSwingC)}°C swing from ${formatTemp(minTempC, unit)} to ${formatTemp(maxTempC, unit)} en route`,
      priority: 98,
    });
  } else if (maxFeelsLikeC >= 33) {
    items.push({
      id: 'wear-heat',
      category: 'wear',
      icon: 'heat',
      title: 'Loose cotton / moisture-wicking outfit',
      detail: `Feels like ${formatTemp(maxFeelsLikeC, unit)} at peak warmth — avoid heavy dark fabrics`,
      priority: 96,
    });
  } else if (minTempC <= 17) {
    items.push({
      id: 'wear-sweater',
      category: 'wear',
      icon: 'layers',
      title: 'Light sweater or casual overshirt',
      detail: `Cool ${formatTemp(minTempC, unit)} to ${formatTemp(maxTempC, unit)} stretch between stops`,
      priority: 94,
    });
  } else {
    items.push({
      id: 'wear-breathable',
      category: 'wear',
      icon: 'layers',
      title: 'Comfortable breathable everyday layers',
      detail: `Steady ${formatTemp(minTempC, unit)}–${formatTemp(maxTempC, unit)} across ${plan.origin.name} → ${plan.destination.name}`,
      priority: 90,
    });
  }

  // 2. Multi-stop origin → destination temperature shift
  if (Math.abs(originToDestDeltaC) >= 5 && originCp && destCp) {
    const warmer = originToDestDeltaC > 0;
    items.push({
      id: 'wear-dest-shift',
      category: 'wear',
      icon: 'layers',
      title: warmer
        ? `Easy-peel outer layer for warmer ${plan.destination.name}`
        : `Extra warm layer for arrival in ${plan.destination.name}`,
      detail: `${plan.destination.name} is ${Math.abs(Math.round(originToDestDeltaC))}°C ${warmer ? 'warmer' : 'cooler'} than ${plan.origin.name} (${formatTemp(originCp.tempC, unit)} → ${formatTemp(destCp.tempC, unit)})`,
      priority: 93,
    });
  }

  // 3. Rain protection (Pack) with exact checkpoint & ETA
  if (peakRainCp) {
    const isHeavy =
      peakRainCp.precipMm >= 2.5 ||
      peakRainCp.precipProb >= 65 ||
      peakRainCp.weatherCode >= 95;
    items.push({
      id: 'pack-rain',
      category: 'pack',
      icon: 'rain',
      title: isHeavy
        ? 'Waterproof shell & quick-dry shoes'
        : 'Compact umbrella or packable rain shell',
      detail: `${peakRainCp.precipProb}% rain chance near ${peakRainCp.label} around ${peakRainCp.etaLabel}`,
      priority: 99,
    });
  }

  // 4. Sun & UV protection (Pack)
  if (effectivePeakUv >= 6) {
    items.push({
      id: 'pack-uv-high',
      category: 'pack',
      icon: 'sun',
      title: `SPF 30+ sunscreen & polarized sunglasses`,
      detail: `High UV index (${Math.round(effectivePeakUv)}) expected${peakUvLabel ? ` near ${peakUvLabel}` : ` in ${plan.destination.name}`}`,
      priority: 92,
    });
  } else if (effectivePeakUv >= 3) {
    items.push({
      id: 'pack-uv-mod',
      category: 'pack',
      icon: 'sun',
      title: 'Sunglasses & light sun protection',
      detail: `Moderate daytime UV (${Math.round(effectivePeakUv)}) along open stretches`,
      priority: 72,
    });
  }

  // 5. Wind / Gust gear
  if (evaluated.peakWindKmh >= 30 || (plan.mode === 'cycling' && evaluated.peakWindKmh >= 20)) {
    items.push({
      id: 'wear-wind',
      category: 'wear',
      icon: 'wind',
      title:
        plan.mode === 'cycling'
          ? 'Snug windproof cycling vest & eyewear'
          : 'Light windbreaker shell',
      detail: `Gusts up to ${formatWind(evaluated.peakWindKmh, unit)} along exposed sections`,
      priority: 86,
    });
  }

  // 6. Low visibility / fog safety
  if (minVisibilityKm <= 2.2) {
    items.push({
      id: 'pack-fog',
      category: 'pack',
      icon: 'visibility',
      title:
        plan.mode === 'driving'
          ? 'Anti-glare glasses & clean windshield cloth'
          : 'High-visibility reflective strip & light',
      detail: `Patchy mist / reduced visibility (${minVisibilityKm.toFixed(1)} km) near ${lowVisLabel}`,
      priority: 85,
    });
  }

  // 7. Hydration / Heat kit or Mode-specific essential
  if (maxFeelsLikeC >= 31 || plan.durationSec >= 7200) {
    items.push({
      id: 'pack-water',
      category: 'pack',
      icon: 'hydration',
      title:
        maxFeelsLikeC >= 33
          ? 'Chilled water bottle & electrolytes'
          : 'Refillable water bottle & light snacks',
      detail:
        maxFeelsLikeC >= 33
          ? `High heat load (${formatTemp(maxFeelsLikeC, unit)} feels-like) across the journey`
          : `${Math.round(plan.distanceKm)} km trip — keep hydration handy between stops`,
      priority: maxFeelsLikeC >= 33 ? 95 : 68,
    });
  }

  if (plan.mode === 'cycling') {
    items.push({
      id: 'pack-bike-kit',
      category: 'pack',
      icon: 'bike',
      title: 'Cycling gloves, helmet & front/rear lights',
      detail: 'Recommended for grip and visibility across changing road conditions',
      priority: 76,
    });
  } else if (plan.mode === 'walking') {
    items.push({
      id: 'wear-walk-shoes',
      category: 'wear',
      icon: 'walk',
      title: peakRainCp
        ? 'Grippy water-resistant walking shoes'
        : 'Cushioned breathable walking shoes',
      detail: `${plan.distanceKm.toFixed(1)} km route on foot`,
      priority: 78,
    });
  }

  // 8. Overnight stay adaptation (factors in destination night low)
  if (tripLength === 'overnight') {
    const nightLowC =
      plan.destinationDaily5?.[0]?.tempMinC ?? evaluated.minTempC;
    if (nightLowC <= 18 || maxTempC - nightLowC >= 6) {
      items.push({
        id: 'wear-overnight-layer',
        category: 'wear',
        icon: nightLowC <= 10 ? 'cold' : 'layers',
        title:
          nightLowC <= 10
            ? `Warm night jacket for ${plan.destination.name}`
            : `Evening hoodie or light knit for ${plan.destination.name}`,
        detail: `Overnight low dips to ${formatTemp(nightLowC, unit)} after sunset`,
        priority: 97,
      });
    }
    items.push({
      id: 'pack-overnight-essentials',
      category: 'pack',
      icon: 'layers',
      title: 'Overnight essentials, spare outfit & charger',
      detail: `Overnight stay in ${plan.destination.name} (low ${formatTemp(nightLowC, unit)})`,
      priority: 82,
    });
  }

  // Keep top 6 items for Day Trip, top 7 for Overnight (Wear first, then Pack)
  const maxItems = tripLength === 'overnight' ? 7 : 6;
  const selected = items
    .sort((a, b) => b.priority - a.priority)
    .slice(0, maxItems)
    .sort((a, b) => {
      if (a.category !== b.category) {
        return a.category === 'wear' ? -1 : 1;
      }
      return b.priority - a.priority;
    });

  const headline =
    peakRainCp && maxFeelsLikeC >= 31
      ? 'Warm & showery stretch'
      : peakRainCp
        ? 'Pack for passing rain'
        : maxFeelsLikeC >= 33
          ? 'Heat & sun-ready kit'
          : minTempC <= 12
            ? 'Cool-weather layers'
            : tempSwingC >= 7
              ? 'Layered for temp swings'
              : 'Light & easy conditions';

  const subline = `${formatTemp(minTempC, unit)}–${formatTemp(maxTempC, unit)} en route · ${evaluated.peakPrecipProb}% max rain · UV ${Math.round(effectivePeakUv)}`;

  return {
    headline,
    subline,
    items: selected,
  };
}
