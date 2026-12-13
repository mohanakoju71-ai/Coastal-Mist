import type {
  DailyForecast,
  HourlyForecastPoint,
  TemperatureUnit,
} from './sampleWeather';
import type { AirQualityData } from '../services/weatherApi';

export type ReadinessId = 'run' | 'commute' | 'laundry' | 'golden-hour';
export type ReadinessStatus = 'great' | 'fair' | 'caution';

export interface ReadinessRecommendation {
  id: ReadinessId;
  title: string;
  status: ReadinessStatus;
  statusLabel: string;
  bestWindow: string;
  guidance: string;
}

interface ReadinessInput {
  activeDay: DailyForecast;
  hourly: HourlyForecastPoint[];
  sunrise: string;
  sunset: string;
  airQuality: AirQualityData | null;
  unit: TemperatureUnit;
}

function parseClockToMinutes(clock: string): number | null {
  if (!clock) return null;
  const match = clock
    .trim()
    .match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const period = match[3].toUpperCase();
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  if (period === 'PM' && hours !== 12) hours += 12;
  if (period === 'AM' && hours === 12) hours = 0;
  return hours * 60 + minutes;
}

function formatMinutesClock(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(normalized / 60);
  const mins = normalized % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(mins).padStart(2, '0')} ${period}`;
}

function formatHourShort(hour24: number): string {
  const normalized = ((hour24 % 24) + 24) % 24;
  if (normalized === 0) return '12 AM';
  if (normalized === 12) return '12 PM';
  return normalized < 12 ? `${normalized} AM` : `${normalized - 12} PM`;
}

function formatHourRange(startHour24: number, spanHours = 2): string {
  return `${formatHourShort(startHour24)} – ${formatHourShort(startHour24 + spanHours)}`;
}

function isStormPoint(point: HourlyForecastPoint): boolean {
  const text = `${point.emoji} ${point.emojiLabel}`.toLowerCase();
  return text.includes('⛈') || text.includes('thunder') || text.includes('storm');
}

function isRainPoint(point: HourlyForecastPoint): boolean {
  if (isStormPoint(point)) return true;
  const text = `${point.emoji} ${point.emojiLabel}`.toLowerCase();
  return (
    text.includes('🌧') ||
    text.includes('🌦') ||
    text.includes('rain') ||
    text.includes('shower') ||
    text.includes('drizzle') ||
    text.includes('sleet') ||
    text.includes('snow')
  );
}

function isClearOrSunnyPoint(point: HourlyForecastPoint): boolean {
  const text = `${point.emoji} ${point.emojiLabel}`.toLowerCase();
  return (
    text.includes('☀') ||
    text.includes('🌤') ||
    text.includes('clear') ||
    text.includes('sunny')
  );
}

function formatTempShort(tempC: number, unit: TemperatureUnit): string {
  const val = unit === 'F' ? Math.round((tempC * 9) / 5 + 32) : Math.round(tempC);
  return `${val}°${unit}`;
}

function evaluateOutdoorRun({
  activeDay,
  hourly,
  airQuality,
  unit,
}: ReadinessInput): ReadinessRecommendation {
  const usAqi = airQuality?.aqi ?? null;
  const uvNow = airQuality?.pollutants.uvIndex ?? null;

  // Consider realistic active hours (5 AM to 9 PM) from the loaded hourly timeline
  const candidateHours = hourly.filter((h) => h.hour24 >= 5 && h.hour24 <= 21);
  const pool = candidateHours.length > 0 ? candidateHours : hourly;

  let bestSlot = pool[0];
  let bestScore = -999;

  for (const point of pool) {
    let score = 100;
    // Ideal running comfort zone: 13°C–24°C
    if (point.tempC < 13) {
      score -= (13 - point.tempC) * 3.2;
    } else if (point.tempC > 24) {
      score -= (point.tempC - 24) * 4.4;
    }

    if (isStormPoint(point)) {
      score -= 70;
    } else if (isRainPoint(point)) {
      score -= 36;
    }

    // Penalize peak solar/UV midday hours (11 AM – 3 PM)
    if (point.hour24 >= 11 && point.hour24 <= 15) {
      score -= uvNow !== null && uvNow >= 7 ? 24 : 12;
    }

    // Prefer cooler morning/evening air
    if (
      (point.hour24 >= 6 && point.hour24 <= 8) ||
      (point.hour24 >= 17 && point.hour24 <= 19)
    ) {
      score += 8;
    }

    if (activeDay.windKmh >= 32) {
      score -= 14;
    } else if (activeDay.windKmh >= 22) {
      score -= 6;
    }

    if (score > bestScore) {
      bestScore = score;
      bestSlot = point;
    }
  }

  // Apply air quality cap if AQI is poor
  if (usAqi !== null) {
    if (usAqi > 150) {
      bestScore = Math.min(bestScore, 35);
    } else if (usAqi > 100) {
      bestScore = Math.min(bestScore, 62);
    }
  }

  const slotHour = bestSlot?.hour24 ?? 7;
  const bestWindow = formatHourRange(slotHour, 2);
  const tempLabel = formatTempShort(bestSlot?.tempC ?? activeDay.tempC, unit);

  if (usAqi !== null && usAqi > 150) {
    return {
      id: 'run',
      title: 'Outdoor Run',
      status: 'caution',
      statusLabel: 'Move Indoors',
      bestWindow: `AQI ${usAqi}`,
      guidance: `Unhealthy air quality (AQI ${usAqi}) — indoor cardio is safer today.`,
    };
  }

  if (bestScore >= 76) {
    return {
      id: 'run',
      title: 'Outdoor Run',
      status: 'great',
      statusLabel: 'Great',
      bestWindow,
      guidance: `Comfortable ${tempLabel} pace window with light winds${usAqi !== null ? ` and AQI ${usAqi}` : ''}.`,
    };
  }

  if (bestScore >= 52) {
    const heatNote =
      (bestSlot?.tempC ?? activeDay.tempC) >= 29
        ? 'Warm air — carry water and pace early.'
        : isRainPoint(bestSlot)
          ? 'Light showers possible — wear a breathable shell.'
          : usAqi !== null && usAqi > 100
            ? `Moderate-sensitive air (AQI ${usAqi}) — keep effort easy.`
            : `Mild ${tempLabel} window — good for a shorter run.`;
    return {
      id: 'run',
      title: 'Outdoor Run',
      status: 'fair',
      statusLabel: 'Fair',
      bestWindow,
      guidance: heatNote,
    };
  }

  return {
    id: 'run',
    title: 'Outdoor Run',
    status: 'caution',
    statusLabel: 'Caution',
    bestWindow,
    guidance:
      bestSlot && isStormPoint(bestSlot)
        ? 'Storm risk across the day — wait for skies to clear.'
        : `Challenging ${tempLabel} conditions — opt for a short or indoor session.`,
  };
}

function evaluateCommute({
  activeDay,
  hourly,
}: ReadinessInput): ReadinessRecommendation {
  const rainHours = hourly.filter(isRainPoint);
  const stormHours = hourly.filter(isStormPoint);
  const conditionLower = activeDay.condition.toLowerCase();
  const dayMentionsRain =
    conditionLower.includes('rain') ||
    conditionLower.includes('shower') ||
    conditionLower.includes('storm') ||
    conditionLower.includes('drizzle');

  if (stormHours.length > 0) {
    const first = stormHours[0].hour24;
    const last = stormHours[stormHours.length - 1].hour24;
    const span = Math.max(1, Math.min(4, last - first + 1));
    return {
      id: 'commute',
      title: 'Commute & Umbrella',
      status: 'caution',
      statusLabel: 'Storm Gear',
      bestWindow: `Peak ${formatHourRange(first, span)}`,
      guidance: 'Thunderstorm risk — pack waterproofs and allow extra transit time.',
    };
  }

  if (rainHours.length > 0 || dayMentionsRain) {
    const first = rainHours[0]?.hour24 ?? 15;
    const last = rainHours[rainHours.length - 1]?.hour24 ?? first + 1;
    const span = Math.max(1, Math.min(4, last - first + 1));
    return {
      id: 'commute',
      title: 'Commute & Umbrella',
      status: 'fair',
      statusLabel: 'Pack Umbrella',
      bestWindow: `Rain ${formatHourRange(first, span)}`,
      guidance:
        activeDay.windKmh >= 28
          ? 'Breezy showers expected — a rain jacket beats an umbrella.'
          : 'Passing showers expected — keep a compact umbrella handy.',
    };
  }

  if (activeDay.windKmh >= 34) {
    return {
      id: 'commute',
      title: 'Commute & Umbrella',
      status: 'fair',
      statusLabel: 'Breezy & Dry',
      bestWindow: 'No umbrella needed',
      guidance: `Dry roads all day, though ${Math.round(activeDay.windKmh)} km/h gusts may affect cycling.`,
    };
  }

  return {
    id: 'commute',
    title: 'Commute & Umbrella',
    status: 'great',
    statusLabel: 'Smooth & Dry',
    bestWindow: 'Dry all day',
    guidance: 'No rain expected — leave the umbrella at home.',
  };
}

function evaluateLaundry({
  activeDay,
  hourly,
}: ReadinessInput): ReadinessRecommendation {
  const daytimeHours = hourly.filter((h) => h.hour24 >= 8 && h.hour24 <= 17);
  const dryDaytime = daytimeHours.filter((h) => !isRainPoint(h));
  const rainCount = daytimeHours.length - dryDaytime.length;

  // Find longest contiguous dry daytime streak
  let bestStart = 10;
  let bestLen = 0;
  let curStart = 10;
  let curLen = 0;
  for (const point of daytimeHours) {
    if (!isRainPoint(point)) {
      if (curLen === 0) curStart = point.hour24;
      curLen += 1;
      if (curLen > bestLen) {
        bestLen = curLen;
        bestStart = curStart;
      }
    } else {
      curLen = 0;
    }
  }

  const windowSpan = Math.max(2, Math.min(5, bestLen || 4));
  const bestWindow = formatHourRange(bestStart, windowSpan);

  if (rainCount >= 3 || bestLen < 2) {
    return {
      id: 'laundry',
      title: 'Laundry Drying',
      status: 'caution',
      statusLabel: 'Dry Indoors',
      bestWindow: 'Rain risk today',
      guidance: 'Daytime showers likely — indoor rack or dryer is safest.',
    };
  }

  const dryingScore =
    (activeDay.tempMaxC >= 24 ? 35 : activeDay.tempMaxC >= 18 ? 22 : 10) +
    (activeDay.humidityPct <= 55 ? 35 : activeDay.humidityPct <= 72 ? 20 : 6) +
    (activeDay.windKmh >= 8 && activeDay.windKmh <= 28 ? 20 : 10) +
    (rainCount === 0 ? 15 : 0);

  if (dryingScore >= 75) {
    return {
      id: 'laundry',
      title: 'Laundry Drying',
      status: 'great',
      statusLabel: 'Fast Dry',
      bestWindow,
      guidance: `Warm breeze with ${activeDay.humidityPct}% humidity — clothes dry quickly outdoors.`,
    };
  }

  if (dryingScore >= 48) {
    return {
      id: 'laundry',
      title: 'Laundry Drying',
      status: 'fair',
      statusLabel: 'Moderate',
      bestWindow,
      guidance:
        activeDay.humidityPct > 72
          ? `Higher humidity (${activeDay.humidityPct}%) — hang early for full afternoon airflow.`
          : 'Steady outdoor drying — give heavier fabrics extra time.',
    };
  }

  return {
    id: 'laundry',
    title: 'Laundry Drying',
    status: 'caution',
    statusLabel: 'Slow Dry',
    bestWindow,
    guidance: `Cool or damp air (${activeDay.humidityPct}% humidity) — indoor drying will be faster.`,
  };
}

function evaluateGoldenHour({
  activeDay,
  hourly,
  sunrise,
  sunset,
}: ReadinessInput): ReadinessRecommendation {
  const sunriseMins = parseClockToMinutes(sunrise) ?? 6 * 60 + 15;
  const sunsetMins = parseClockToMinutes(sunset) ?? 18 * 60;

  const eveningStart = sunsetMins - 55;
  const eveningEnd = sunsetMins + 10;
  const morningStart = sunriseMins;
  const morningEnd = sunriseMins + 55;

  const sunsetHour = Math.floor(sunsetMins / 60);
  const sunriseHour = Math.floor(sunriseMins / 60);

  const eveningPoint =
    hourly.find((h) => h.hour24 === sunsetHour) ??
    hourly.find((h) => h.hour24 === sunsetHour - 1) ??
    null;
  const morningPoint =
    hourly.find((h) => h.hour24 === sunriseHour) ??
    hourly.find((h) => h.hour24 === sunriseHour + 1) ??
    null;

  const eveningRain = eveningPoint ? isRainPoint(eveningPoint) : false;
  const morningRain = morningPoint ? isRainPoint(morningPoint) : false;
  const eveningClear = eveningPoint ? isClearOrSunnyPoint(eveningPoint) : false;
  const morningClear = morningPoint ? isClearOrSunnyPoint(morningPoint) : false;

  // Prefer evening golden hour unless morning is clearly drier/clearer
  const pickMorning = (eveningRain && !morningRain) || (!eveningClear && morningClear && eveningRain);
  const chosenStart = pickMorning ? morningStart : eveningStart;
  const chosenEnd = pickMorning ? morningEnd : eveningEnd;
  const chosenPoint = pickMorning ? morningPoint : eveningPoint;
  const bestWindow = `${formatMinutesClock(chosenStart)} – ${formatMinutesClock(chosenEnd)}`;
  const slotName = pickMorning ? 'Morning light' : 'Evening light';

  if (chosenPoint && isStormPoint(chosenPoint)) {
    return {
      id: 'golden-hour',
      title: 'Golden Hour Photo',
      status: 'caution',
      statusLabel: 'Overcast / Wet',
      bestWindow,
      guidance: 'Heavy storm clouds likely to block low-angle sunlight.',
    };
  }

  if (chosenPoint && isRainPoint(chosenPoint)) {
    return {
      id: 'golden-hour',
      title: 'Golden Hour Photo',
      status: 'fair',
      statusLabel: 'Moody Skies',
      bestWindow,
      guidance: `${slotName} with showers — great for wet reflections if skies break.`,
    };
  }

  const condLower = activeDay.condition.toLowerCase();
  const isPartlyCloudy =
    condLower.includes('partly') || condLower.includes('scattered');
  const isClear =
    condLower.includes('clear') || condLower.includes('sunny');

  if (isPartlyCloudy || isClear || (chosenPoint && isClearOrSunnyPoint(chosenPoint))) {
    return {
      id: 'golden-hour',
      title: 'Golden Hour Photo',
      status: 'great',
      statusLabel: 'Crisp Glow',
      bestWindow,
      guidance: isPartlyCloudy
        ? `${slotName} with scattered clouds — rich warm horizon colors.`
        : `${slotName} under open skies — clean warm directional light.`,
    };
  }

  return {
    id: 'golden-hour',
    title: 'Golden Hour Photo',
    status: 'fair',
    statusLabel: 'Soft Diffused',
    bestWindow,
    guidance: `${slotName} diffused through clouds — even portrait lighting with low glare.`,
  };
}

export function computeTodayReadiness(
  input: ReadinessInput
): ReadinessRecommendation[] {
  return [
    evaluateOutdoorRun(input),
    evaluateCommute(input),
    evaluateLaundry(input),
    evaluateGoldenHour(input),
  ];
}
