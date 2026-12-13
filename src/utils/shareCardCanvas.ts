import type {
  CityWeather,
  DailyForecast,
  TemperatureUnit,
} from '../data/sampleWeather';
import { formatTemp, formatWind } from '../data/sampleWeather';
import type { AirQualityData } from '../services/weatherApi';
import type { ClimateContextData } from '../services/intelligenceApi';
import type {
  EvaluatedRoutePlan,
  RoutePlanData,
} from '../data/routeWeather';
import { describeWmoWeatherCode, formatDuration } from '../data/routeWeather';
import {
  describeUsAqiBand,
  type ComparedCitySnapshot,
} from '../data/multiCityCompare';
import {
  formatPollutantCode,
  getAirQualityLevel,
} from '../data/airQualityLevels';
import { computeRoutePackingChecklist } from '../data/tripIntelligence';

export type ShareCardFormat = 'landscape' | 'square' | 'story';
export type ShareCardTheme = 'light' | 'dark';

export interface ShareCardRenderOptions {
  format?: ShareCardFormat;
  theme?: ShareCardTheme;
}

export type ShareCardPayload =
  | {
      kind: 'city';
      cityData: CityWeather;
      activeDay: DailyForecast;
      airQuality: AirQualityData | null;
      climateContext: ClimateContextData | null;
      unit: TemperatureUnit;
    }
  | {
      kind: 'aqi';
      city: string;
      region: string;
      country: string;
      data: AirQualityData;
    }
  | {
      kind: 'route';
      plan: RoutePlanData;
      evaluated: EvaluatedRoutePlan;
      unit: TemperatureUnit;
    }
  | {
      kind: 'compare';
      snapshots: ComparedCitySnapshot[];
      unit: TemperatureUnit;
    };

export interface RenderedShareCard {
  dataUrl: string;
  filename: string;
  title: string;
  subtitle: string;
  format: ShareCardFormat;
  theme: ShareCardTheme;
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
}

interface CardGeometry {
  w: number;
  h: number;
  outerPadX: number;
  outerPadY: number;
  innerPadX: number;
  radius: number;
  format: ShareCardFormat;
}

interface CardPalette {
  bgStops: [string, string, string];
  glowColor: string;
  cardBg: string;
  cardBorder: string;
  cardShadow: string;
  tileBg: string;
  tileActiveBg: string;
  tileBorder: string;
  tileActiveBorder: string;
  divider: string;
  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  accent: string;
  good: string;
  caution: string;
  warn: string;
  danger: string;
}

const FORMAT_SPECS: Record<ShareCardFormat, CardGeometry> = {
  landscape: {
    w: 1200,
    h: 675,
    outerPadX: 44,
    outerPadY: 40,
    innerPadX: 84,
    radius: 24,
    format: 'landscape',
  },
  square: {
    w: 1080,
    h: 1080,
    outerPadX: 46,
    outerPadY: 46,
    innerPadX: 88,
    radius: 28,
    format: 'square',
  },
  story: {
    w: 1080,
    h: 1920,
    outerPadX: 52,
    outerPadY: 64,
    innerPadX: 98,
    radius: 32,
    format: 'story',
  },
};

const PALETTES: Record<ShareCardTheme, CardPalette> = {
  light: {
    bgStops: ['#f4f9fc', '#eaf4f9', '#dfeef6'],
    glowColor: 'rgba(11, 114, 133, 0.11)',
    cardBg: '#ffffff',
    cardBorder: 'rgba(15, 23, 42, 0.09)',
    cardShadow: 'rgba(15, 23, 42, 0.08)',
    tileBg: '#f8fafc',
    tileActiveBg: '#eef7fa',
    tileBorder: 'rgba(15, 23, 42, 0.07)',
    tileActiveBorder: 'rgba(11, 114, 133, 0.28)',
    divider: 'rgba(15, 23, 42, 0.08)',
    inkPrimary: '#0f172a',
    inkSecondary: '#475569',
    inkMuted: '#64748b',
    accent: '#0b7285',
    good: '#15803d',
    caution: '#1b5e86',
    warn: '#b45309',
    danger: '#b91c1c',
  },
  dark: {
    bgStops: ['#07131f', '#0b1c2d', '#0f253a'],
    glowColor: 'rgba(56, 189, 248, 0.16)',
    cardBg: '#102133',
    cardBorder: 'rgba(148, 163, 184, 0.18)',
    cardShadow: 'rgba(2, 6, 23, 0.45)',
    tileBg: '#162c42',
    tileActiveBg: '#153750',
    tileBorder: 'rgba(148, 163, 184, 0.15)',
    tileActiveBorder: 'rgba(56, 189, 248, 0.44)',
    divider: 'rgba(148, 163, 184, 0.16)',
    inkPrimary: '#f1f5f9',
    inkSecondary: '#cbd5e1',
    inkMuted: '#94a3b8',
    accent: '#38bdf8',
    good: '#4ade80',
    caution: '#60a5fa',
    warn: '#fbbf24',
    danger: '#f87171',
  },
};

const FONT_SANS =
  '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let trimmed = text;
  while (trimmed.length > 3 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) {
        break;
      }
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  // Append ellipsis if truncated
  const consumedWords = lines.join(' ').split(/\s+/).filter(Boolean).length;
  if (consumedWords < words.length && lines.length > 0) {
    lines[lines.length - 1] = truncateText(
      ctx,
      `${lines[lines.length - 1]}…`,
      maxWidth
    );
  } else if (lines.length > 0) {
    lines[lines.length - 1] = truncateText(ctx, lines[lines.length - 1], maxWidth);
  }

  return lines;
}

function drawDivider(
  ctx: CanvasRenderingContext2D,
  geo: CardGeometry,
  pal: CardPalette,
  y: number
) {
  ctx.beginPath();
  ctx.moveTo(geo.innerPadX, y);
  ctx.lineTo(geo.w - geo.innerPadX, y);
  ctx.strokeStyle = pal.divider;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawCanvasBackdrop(
  ctx: CanvasRenderingContext2D,
  geo: CardGeometry,
  pal: CardPalette
) {
  const bgGrad = ctx.createLinearGradient(0, 0, geo.w, geo.h);
  bgGrad.addColorStop(0, pal.bgStops[0]);
  bgGrad.addColorStop(0.55, pal.bgStops[1]);
  bgGrad.addColorStop(1, pal.bgStops[2]);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, geo.w, geo.h);

  const glow = ctx.createRadialGradient(
    geo.w * 0.84,
    geo.h * 0.14,
    24,
    geo.w * 0.84,
    geo.h * 0.14,
    Math.max(geo.w, geo.h) * 0.48
  );
  glow.addColorStop(0, pal.glowColor);
  glow.addColorStop(1, 'rgba(11, 114, 133, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, geo.w, geo.h);

  ctx.save();
  ctx.shadowColor = pal.cardShadow;
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 14;
  drawRoundedRect(
    ctx,
    geo.outerPadX,
    geo.outerPadY,
    geo.w - geo.outerPadX * 2,
    geo.h - geo.outerPadY * 2,
    geo.radius
  );
  ctx.fillStyle = pal.cardBg;
  ctx.fill();
  ctx.restore();

  drawRoundedRect(
    ctx,
    geo.outerPadX,
    geo.outerPadY,
    geo.w - geo.outerPadX * 2,
    geo.h - geo.outerPadY * 2,
    geo.radius
  );
  ctx.strokeStyle = pal.cardBorder;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function drawCardFooter(
  ctx: CanvasRenderingContext2D,
  geo: CardGeometry,
  pal: CardPalette,
  leftNote: string
) {
  const footerY = geo.h - geo.outerPadY - 34;
  drawDivider(ctx, geo, pal, footerY - 24);

  const fontSize = geo.format === 'story' ? 18 : 16;
  ctx.font = `700 ${fontSize}px ${FONT_SANS}`;
  ctx.fillStyle = pal.accent;
  ctx.textAlign = 'left';
  ctx.fillText('Coastal Mist Weather', geo.innerPadX, footerY + 4);

  const brandW = ctx.measureText('Coastal Mist Weather').width;
  ctx.font = `400 ${fontSize - 1}px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkMuted;
  ctx.fillText(
    truncateText(ctx, `·  ${leftNote}`, geo.w - geo.innerPadX * 2 - brandW - 220),
    geo.innerPadX + brandW + 10,
    footerY + 4
  );

  const stamp = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date());

  ctx.textAlign = 'right';
  ctx.fillStyle = pal.inkMuted;
  ctx.fillText(stamp, geo.w - geo.innerPadX, footerY + 4);
  ctx.textAlign = 'left';
}

function aqiAccentColor(aqi: number, pal: CardPalette): string {
  if (aqi <= 50) return pal.good;
  if (aqi <= 100) return pal.accent;
  if (aqi <= 150) return pal.warn;
  return pal.danger;
}

function formatClimateDeltaLine(
  climate: ClimateContextData,
  unit: TemperatureUnit
): string {
  const deltaVal =
    unit === 'F'
      ? Math.round(climate.deltaC * 1.8 * 10) / 10
      : climate.deltaC;
  const sign = deltaVal > 0 ? '+' : '';
  const unitLabel = unit === 'F' ? '°F' : '°C';
  const verb =
    Math.abs(climate.deltaC) <= 0.5
      ? 'near'
      : deltaVal > 0
        ? 'warmer than'
        : 'cooler than';

  if (Math.abs(climate.deltaC) <= 0.5) {
    return `10-year climate context: ${climate.rankNote} (norm ${formatTemp(climate.normalMeanC, unit)})`;
  }
  return `10-year climate context: ${sign}${deltaVal.toFixed(1)}${unitLabel} ${verb} the ${climate.yearsSampled}-year average · ${climate.rankNote}`;
}

function renderCityCard(
  ctx: CanvasRenderingContext2D,
  geo: CardGeometry,
  pal: CardPalette,
  payload: Extract<ShareCardPayload, { kind: 'city' }>
) {
  const { cityData, activeDay, airQuality, climateContext, unit } = payload;
  const contentW = geo.w - geo.innerPadX * 2;
  const left = geo.innerPadX;

  const locationSub = [cityData.region, cityData.country]
    .filter(Boolean)
    .join(', ');
  const metaLine = [locationSub, `${activeDay.dayFull}, ${activeDay.dateLabel}`]
    .filter(Boolean)
    .join('  ·  ');

  const metrics = [
    { label: 'Feels Like', value: formatTemp(activeDay.feelsLikeC, unit) },
    {
      label: 'High / Low',
      value: `${formatTemp(activeDay.tempMaxC, unit)} / ${formatTemp(activeDay.tempMinC, unit)}`,
    },
    { label: 'Wind Speed', value: formatWind(activeDay.windKmh, unit) },
    { label: 'Humidity', value: `${activeDay.humidityPct}%` },
    { label: 'Sunrise', value: cityData.sunrise },
    { label: 'Sunset', value: cityData.sunset },
  ];

  const forecastDays = cityData.forecast.slice(0, 5);

  if (geo.format === 'landscape') {
    ctx.font = `700 44px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(truncateText(ctx, cityData.city, 680), left, 122);

    ctx.font = `500 18px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    ctx.fillText(truncateText(ctx, metaLine, 760), left, 154);

    if (airQuality) {
      ctx.textAlign = 'right';
      ctx.font = `600 14px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText('AIR QUALITY (US AQI)', geo.w - left, 108);

      ctx.font = `700 30px ${FONT_SANS}`;
      ctx.fillStyle = aqiAccentColor(airQuality.aqi, pal);
      ctx.fillText(
        `${airQuality.aqi} · ${describeUsAqiBand(airQuality.aqi)}`,
        geo.w - left,
        144
      );
      ctx.textAlign = 'left';
    }

    ctx.font = `600 66px ${FONT_SANS}`;
    ctx.fillText(activeDay.emoji, left, 260);

    ctx.font = `700 94px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(formatTemp(activeDay.tempC, unit), left + 94, 268);

    const tempWidth = ctx.measureText(formatTemp(activeDay.tempC, unit)).width;
    const condX = Math.max(left + 280, left + 114 + tempWidth);

    ctx.font = `600 28px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(truncateText(ctx, activeDay.condition, geo.w - condX - left), condX, 226);

    ctx.font = `400 18px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    ctx.fillText(truncateText(ctx, activeDay.summary, geo.w - condX - left), condX, 258);

    if (climateContext) {
      ctx.font = `600 16px ${FONT_SANS}`;
      ctx.fillStyle =
        climateContext.deltaC >= 1.5
          ? pal.warn
          : climateContext.deltaC <= -1.5
            ? pal.accent
            : pal.inkSecondary;
      ctx.fillText(
        truncateText(ctx, formatClimateDeltaLine(climateContext, unit), contentW),
        left,
        308
      );
    }

    drawDivider(ctx, geo, pal, 336);

    const compactMetrics = [
      metrics[0],
      metrics[1],
      metrics[2],
      metrics[3],
      { label: 'Sunrise / Sunset', value: `${cityData.sunrise} · ${cityData.sunset}` },
    ];
    const colW = contentW / compactMetrics.length;
    compactMetrics.forEach((m, idx) => {
      const x = left + idx * colW;
      ctx.font = `500 14px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText(m.label, x, 372);

      ctx.font = `600 22px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(truncateText(ctx, m.value, colW - 14), x, 404);
    });

    const stripY = 446;
    const gap = 14;
    const tileW =
      (contentW - gap * (forecastDays.length - 1)) / Math.max(1, forecastDays.length);

    forecastDays.forEach((day, idx) => {
      const x = left + idx * (tileW + gap);
      drawRoundedRect(ctx, x, stripY, tileW, 114, 14);
      ctx.fillStyle = idx === 0 ? pal.tileActiveBg : pal.tileBg;
      ctx.fill();
      ctx.strokeStyle = idx === 0 ? pal.tileActiveBorder : pal.tileBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = `600 15px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(`${day.dayShort} · ${day.dateLabel}`, x + 16, stripY + 30);

      ctx.font = `400 26px ${FONT_SANS}`;
      ctx.fillText(day.emoji, x + 16, stripY + 72);

      ctx.font = `700 20px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(
        `${formatTemp(day.tempMaxC, unit)} / ${formatTemp(day.tempMinC, unit)}`,
        x + 56,
        stripY + 69
      );

      ctx.font = `400 13px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText(truncateText(ctx, day.condition, tileW - 32), x + 16, stripY + 98);
    });

    drawCardFooter(ctx, geo, pal, 'Live Forecast Summary');
    return;
  }

  if (geo.format === 'square') {
    ctx.font = `700 48px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(truncateText(ctx, cityData.city, contentW - 220), left, 140);

    ctx.font = `500 20px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    ctx.fillText(truncateText(ctx, metaLine, contentW), left, 176);

    if (airQuality) {
      ctx.textAlign = 'right';
      ctx.font = `600 14px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText('US AQI', geo.w - left, 122);
      ctx.font = `700 32px ${FONT_SANS}`;
      ctx.fillStyle = aqiAccentColor(airQuality.aqi, pal);
      ctx.fillText(`${airQuality.aqi}`, geo.w - left, 158);
      ctx.textAlign = 'left';
    }

    // Hero block
    ctx.font = `600 84px ${FONT_SANS}`;
    ctx.fillText(activeDay.emoji, left, 316);
    ctx.font = `700 118px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(formatTemp(activeDay.tempC, unit), left + 114, 324);

    ctx.font = `600 30px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(truncateText(ctx, activeDay.condition, contentW), left, 384);

    ctx.font = `400 20px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    ctx.fillText(truncateText(ctx, activeDay.summary, contentW), left, 418);

    if (climateContext) {
      ctx.font = `600 18px ${FONT_SANS}`;
      ctx.fillStyle =
        climateContext.deltaC >= 1.5
          ? pal.warn
          : climateContext.deltaC <= -1.5
            ? pal.accent
            : pal.inkSecondary;
      ctx.fillText(
        truncateText(ctx, formatClimateDeltaLine(climateContext, unit), contentW),
        left,
        462
      );
    }

    drawDivider(ctx, geo, pal, 496);

    // 3x2 Metrics Grid
    const mCols = 3;
    const mGap = 16;
    const mTileW = (contentW - mGap * (mCols - 1)) / mCols;
    const mTileH = 88;
    metrics.forEach((m, idx) => {
      const col = idx % mCols;
      const row = Math.floor(idx / mCols);
      const x = left + col * (mTileW + mGap);
      const y = 524 + row * (mTileH + mGap);
      drawRoundedRect(ctx, x, y, mTileW, mTileH, 14);
      ctx.fillStyle = pal.tileBg;
      ctx.fill();
      ctx.strokeStyle = pal.tileBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = `500 15px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText(m.label, x + 18, y + 32);

      ctx.font = `700 24px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(truncateText(ctx, m.value, mTileW - 36), x + 18, y + 66);
    });

    // 5-day horizontal strip
    ctx.font = `600 15px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkMuted;
    ctx.fillText('5-DAY OUTLOOK', left, 760);

    const fGap = 14;
    const fW =
      (contentW - fGap * (forecastDays.length - 1)) / Math.max(1, forecastDays.length);
    forecastDays.forEach((day, idx) => {
      const x = left + idx * (fW + fGap);
      const y = 780;
      drawRoundedRect(ctx, x, y, fW, 170, 16);
      ctx.fillStyle = idx === 0 ? pal.tileActiveBg : pal.tileBg;
      ctx.fill();
      ctx.strokeStyle = idx === 0 ? pal.tileActiveBorder : pal.tileBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = `700 17px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(day.dayShort, x + 16, y + 34);
      ctx.font = `400 14px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText(day.dateLabel, x + 16, y + 56);

      ctx.font = `400 34px ${FONT_SANS}`;
      ctx.fillText(day.emoji, x + 16, y + 106);

      ctx.font = `700 20px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(
        `${formatTemp(day.tempMaxC, unit)} / ${formatTemp(day.tempMinC, unit)}`,
        x + 16,
        y + 148
      );
    });

    drawCardFooter(ctx, geo, pal, 'Live Forecast Summary');
    return;
  }

  // Story (9:16, 1080x1920)
  ctx.font = `700 20px ${FONT_SANS}`;
  ctx.fillStyle = pal.accent;
  ctx.fillText('DAILY WEATHER BRIEFING', left, 148);

  ctx.font = `700 62px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkPrimary;
  ctx.fillText(truncateText(ctx, cityData.city, contentW), left, 222);

  ctx.font = `500 24px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkSecondary;
  ctx.fillText(truncateText(ctx, metaLine, contentW), left, 266);

  // Giant Hero Reading
  ctx.font = `600 108px ${FONT_SANS}`;
  ctx.fillText(activeDay.emoji, left, 434);
  ctx.font = `700 152px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkPrimary;
  ctx.fillText(formatTemp(activeDay.tempC, unit), left + 142, 446);

  ctx.font = `600 38px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkPrimary;
  ctx.fillText(truncateText(ctx, activeDay.condition, contentW), left, 520);

  ctx.font = `400 24px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkSecondary;
  const summaryLines = wrapTextLines(ctx, activeDay.summary, contentW, 2);
  summaryLines.forEach((line, i) => {
    ctx.fillText(line, left, 566 + i * 34);
  });

  // Climate + AQI highlight strip
  let cursorY = 648;
  if (climateContext) {
    drawRoundedRect(ctx, left, cursorY, contentW, 92, 18);
    ctx.fillStyle = pal.tileActiveBg;
    ctx.fill();
    ctx.strokeStyle = pal.tileActiveBorder;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.font = `700 16px ${FONT_SANS}`;
    ctx.fillStyle = pal.accent;
    ctx.fillText('HISTORICAL CLIMATE CONTEXT', left + 24, cursorY + 34);

    ctx.font = `600 21px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(
      truncateText(
        ctx,
        formatClimateDeltaLine(climateContext, unit).replace('10-year climate context: ', ''),
        contentW - 48
      ),
      left + 24,
      cursorY + 68
    );
    cursorY += 116;
  }

  if (airQuality) {
    drawRoundedRect(ctx, left, cursorY, contentW, 84, 18);
    ctx.fillStyle = pal.tileBg;
    ctx.fill();
    ctx.strokeStyle = pal.tileBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = `600 18px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkMuted;
    ctx.fillText('AIR QUALITY (US AQI)', left + 24, cursorY + 50);

    ctx.textAlign = 'right';
    ctx.font = `700 30px ${FONT_SANS}`;
    ctx.fillStyle = aqiAccentColor(airQuality.aqi, pal);
    ctx.fillText(
      `${airQuality.aqi} · ${describeUsAqiBand(airQuality.aqi)}`,
      geo.w - left - 24,
      cursorY + 52
    );
    ctx.textAlign = 'left';
    cursorY += 108;
  }

  // 2x3 Metrics Grid
  const mCols = 2;
  const mGap = 18;
  const mTileW = (contentW - mGap) / mCols;
  const mTileH = 104;
  metrics.forEach((m, idx) => {
    const col = idx % mCols;
    const row = Math.floor(idx / mCols);
    const x = left + col * (mTileW + mGap);
    const y = cursorY + row * (mTileH + mGap);
    drawRoundedRect(ctx, x, y, mTileW, mTileH, 16);
    ctx.fillStyle = pal.tileBg;
    ctx.fill();
    ctx.strokeStyle = pal.tileBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = `500 18px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkMuted;
    ctx.fillText(m.label, x + 22, y + 38);

    ctx.font = `700 28px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(truncateText(ctx, m.value, mTileW - 44), x + 22, y + 78);
  });

  const forecastTop = cursorY + 3 * (mTileH + mGap) + 28;
  ctx.font = `700 18px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkMuted;
  ctx.fillText('5-DAY FORECAST', left, forecastTop);

  forecastDays.forEach((day, idx) => {
    const rowY = forecastTop + 20 + idx * 82;
    drawRoundedRect(ctx, left, rowY, contentW, 70, 14);
    ctx.fillStyle = idx === 0 ? pal.tileActiveBg : pal.tileBg;
    ctx.fill();
    ctx.strokeStyle = idx === 0 ? pal.tileActiveBorder : pal.tileBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = `700 22px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(`${day.dayShort}, ${day.dateLabel}`, left + 22, rowY + 43);

    ctx.font = `400 28px ${FONT_SANS}`;
    ctx.fillText(day.emoji, left + 300, rowY + 46);

    ctx.font = `500 20px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    ctx.fillText(truncateText(ctx, day.condition, 240), left + 356, rowY + 43);

    ctx.textAlign = 'right';
    ctx.font = `700 24px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(
      `${formatTemp(day.tempMaxC, unit)} / ${formatTemp(day.tempMinC, unit)}`,
      geo.w - left - 22,
      rowY + 44
    );
    ctx.textAlign = 'left';
  });

  drawCardFooter(ctx, geo, pal, 'Live Forecast Summary');
}

function renderAqiCard(
  ctx: CanvasRenderingContext2D,
  geo: CardGeometry,
  pal: CardPalette,
  payload: Extract<ShareCardPayload, { kind: 'aqi' }>
) {
  const { city, region, country, data } = payload;
  const left = geo.innerPadX;
  const contentW = geo.w - geo.innerPadX * 2;
  const level = getAirQualityLevel(data.aqi);
  const dominant = formatPollutantCode(data.station?.dominantPollutant);
  const scoreColor = aqiAccentColor(data.aqi, pal);

  const locationSub = [region, country].filter(Boolean).join(', ');
  const sourceLabel =
    data.source === 'waqi+open-meteo'
      ? 'WAQI Ground Station + Open-Meteo'
      : 'Open-Meteo Air Quality';

  const pollutants = [
    { label: 'PM2.5', value: data.pollutants.pm25 !== null ? `${data.pollutants.pm25} µg/m³` : '—' },
    { label: 'PM10', value: data.pollutants.pm10 !== null ? `${data.pollutants.pm10} µg/m³` : '—' },
    { label: 'O₃ Ozone', value: data.pollutants.o3 !== null ? `${data.pollutants.o3} µg/m³` : '—' },
    { label: 'NO₂', value: data.pollutants.no2 !== null ? `${data.pollutants.no2} µg/m³` : '—' },
    { label: 'SO₂', value: data.pollutants.so2 !== null ? `${data.pollutants.so2} µg/m³` : '—' },
    { label: 'CO', value: data.pollutants.co !== null ? `${data.pollutants.co} µg/m³` : '—' },
  ];

  const aqiRatio = Math.max(0.06, Math.min(1, data.aqi / 300));

  if (geo.format === 'landscape') {
    ctx.font = `600 15px ${FONT_SANS}`;
    ctx.fillStyle = pal.accent;
    ctx.fillText(`AIR QUALITY REPORT  ·  ${sourceLabel}`, left, 98);

    ctx.font = `700 44px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(truncateText(ctx, city, 680), left, 148);

    ctx.font = `500 18px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    ctx.fillText(
      truncateText(
        ctx,
        [locationSub, data.updatedAt ? `Updated ${data.updatedAt}` : '']
          .filter(Boolean)
          .join('  ·  '),
        760
      ),
      left,
      180
    );

    // Score block left, guidance right
    ctx.font = `700 96px ${FONT_SANS}`;
    ctx.fillStyle = scoreColor;
    ctx.fillText(String(data.aqi), left, 294);
    const scoreW = ctx.measureText(String(data.aqi)).width;

    ctx.font = `700 15px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkMuted;
    ctx.fillText('US AQI', left + scoreW + 20, 236);

    ctx.font = `700 28px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(truncateText(ctx, level.level, 280), left + scoreW + 20, 272);

    const subBits = [
      data.europeanAqi !== null ? `EU AQI ${data.europeanAqi}` : '',
      dominant ? `Dominant: ${dominant}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    ctx.font = `500 15px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    ctx.fillText(subBits || level.rangeLabel, left + scoreW + 20, 298);

    // Scale progress bar
    const barW = 360;
    drawRoundedRect(ctx, left, 318, barW, 10, 5);
    ctx.fillStyle = pal.tileBg;
    ctx.fill();
    drawRoundedRect(ctx, left, 318, Math.max(24, barW * aqiRatio), 10, 5);
    ctx.fillStyle = scoreColor;
    ctx.fill();

    // Right side health implications
    const guideX = left + 440;
    const guideW = geo.w - guideX - left;
    ctx.font = `700 14px ${FONT_SANS}`;
    ctx.fillStyle = pal.accent;
    ctx.fillText('HEALTH GUIDANCE', guideX, 232);

    ctx.font = `500 17px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    const impLines = wrapTextLines(ctx, level.implications, guideW, 2);
    impLines.forEach((line, i) => ctx.fillText(line, guideX, 260 + i * 25));

    ctx.font = `400 15px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    const cautLines = wrapTextLines(ctx, level.cautionary, guideW, 2);
    cautLines.forEach((line, i) => ctx.fillText(line, guideX, 318 + i * 22));

    drawDivider(ctx, geo, pal, 376);

    // 6 Pollutants Strip
    ctx.font = `600 14px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkMuted;
    ctx.fillText('POLLUTANT CONCENTRATIONS', left, 412);

    const gap = 14;
    const tileW = (contentW - gap * (pollutants.length - 1)) / pollutants.length;
    pollutants.forEach((p, idx) => {
      const x = left + idx * (tileW + gap);
      drawRoundedRect(ctx, x, 430, tileW, 118, 14);
      ctx.fillStyle = pal.tileBg;
      ctx.fill();
      ctx.strokeStyle = pal.tileBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = `600 15px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText(p.label, x + 16, 464);

      ctx.font = `700 22px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(truncateText(ctx, p.value, tileW - 32), x + 16, 512);
    });

    drawCardFooter(ctx, geo, pal, 'Air Quality & Pollutant Snapshot');
    return;
  }

  if (geo.format === 'square') {
    ctx.font = `700 17px ${FONT_SANS}`;
    ctx.fillStyle = pal.accent;
    ctx.fillText(`AIR QUALITY  ·  ${sourceLabel}`, left, 114);

    ctx.font = `700 50px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(truncateText(ctx, city, contentW), left, 174);

    ctx.font = `500 20px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    ctx.fillText(
      truncateText(
        ctx,
        [locationSub, data.updatedAt ? `Updated ${data.updatedAt}` : '']
          .filter(Boolean)
          .join('  ·  '),
        contentW
      ),
      left,
      210
    );

    ctx.font = `700 120px ${FONT_SANS}`;
    ctx.fillStyle = scoreColor;
    ctx.fillText(String(data.aqi), left, 356);
    const sw = ctx.measureText(String(data.aqi)).width;

    ctx.font = `700 17px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkMuted;
    ctx.fillText('US AQI INDEX', left + sw + 26, 286);

    ctx.font = `700 34px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(
      truncateText(ctx, level.level, contentW - sw - 26),
      left + sw + 26,
      332
    );

    const subBits = [
      data.europeanAqi !== null ? `EU AQI ${data.europeanAqi}` : '',
      dominant ? `Dominant: ${dominant}` : '',
    ]
      .filter(Boolean)
      .join('  ·  ');
    ctx.font = `500 18px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    ctx.fillText(subBits || level.rangeLabel, left + sw + 26, 366);

    drawRoundedRect(ctx, left, 396, contentW, 12, 6);
    ctx.fillStyle = pal.tileBg;
    ctx.fill();
    drawRoundedRect(ctx, left, 396, Math.max(36, contentW * aqiRatio), 12, 6);
    ctx.fillStyle = scoreColor;
    ctx.fill();

    // Guidance box
    drawRoundedRect(ctx, left, 434, contentW, 166, 18);
    ctx.fillStyle = pal.tileActiveBg;
    ctx.fill();
    ctx.strokeStyle = pal.tileActiveBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = `700 15px ${FONT_SANS}`;
    ctx.fillStyle = pal.accent;
    ctx.fillText('HEALTH IMPLICATIONS & ADVICE', left + 24, 468);

    ctx.font = `600 19px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    wrapTextLines(ctx, level.implications, contentW - 48, 2).forEach((line, i) =>
      ctx.fillText(line, left + 24, 502 + i * 28)
    );

    ctx.font = `400 17px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    wrapTextLines(ctx, level.cautionary, contentW - 48, 2).forEach((line, i) =>
      ctx.fillText(line, left + 24, 560 + i * 24)
    );

    // 3x2 Pollutants
    ctx.font = `700 15px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkMuted;
    ctx.fillText('POLLUTANT CONCENTRATIONS', left, 646);

    const cols = 3;
    const gap = 16;
    const tW = (contentW - gap * (cols - 1)) / cols;
    const tH = 124;
    pollutants.forEach((p, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = left + col * (tW + gap);
      const y = 668 + row * (tH + gap);
      drawRoundedRect(ctx, x, y, tW, tH, 16);
      ctx.fillStyle = pal.tileBg;
      ctx.fill();
      ctx.strokeStyle = pal.tileBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = `600 17px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText(p.label, x + 20, y + 40);

      ctx.font = `700 28px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(truncateText(ctx, p.value, tW - 40), x + 20, y + 90);
    });

    drawCardFooter(ctx, geo, pal, 'Air Quality Report');
    return;
  }

  // Story (9:16, 1080x1920)
  ctx.font = `700 20px ${FONT_SANS}`;
  ctx.fillStyle = pal.accent;
  ctx.fillText('LIVE AIR QUALITY REPORT', left, 148);

  ctx.font = `700 62px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkPrimary;
  ctx.fillText(truncateText(ctx, city, contentW), left, 224);

  ctx.font = `500 24px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkSecondary;
  ctx.fillText(
    truncateText(
      ctx,
      [locationSub, sourceLabel].filter(Boolean).join('  ·  '),
      contentW
    ),
    left,
    268
  );

  // Big AQI score
  ctx.font = `700 168px ${FONT_SANS}`;
  ctx.fillStyle = scoreColor;
  ctx.fillText(String(data.aqi), left, 476);

  ctx.font = `700 22px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkMuted;
  ctx.fillText('US AIR QUALITY INDEX', left, 526);

  ctx.font = `700 42px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkPrimary;
  ctx.fillText(truncateText(ctx, level.level, contentW), left, 582);

  const subBits = [
    data.europeanAqi !== null ? `EU AQI ${data.europeanAqi}` : '',
    dominant ? `Dominant: ${dominant}` : '',
    data.pollutants.uvIndex !== null ? `UV ${data.pollutants.uvIndex}` : '',
  ]
    .filter(Boolean)
    .join('  ·  ');
  ctx.font = `500 22px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkSecondary;
  ctx.fillText(subBits || level.rangeLabel, left, 626);

  drawRoundedRect(ctx, left, 660, contentW, 16, 8);
  ctx.fillStyle = pal.tileBg;
  ctx.fill();
  drawRoundedRect(ctx, left, 660, Math.max(44, contentW * aqiRatio), 16, 8);
  ctx.fillStyle = scoreColor;
  ctx.fill();

  // Health guidance panel
  drawRoundedRect(ctx, left, 714, contentW, 252, 22);
  ctx.fillStyle = pal.tileActiveBg;
  ctx.fill();
  ctx.strokeStyle = pal.tileActiveBorder;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.font = `700 18px ${FONT_SANS}`;
  ctx.fillStyle = pal.accent;
  ctx.fillText('HEALTH IMPLICATIONS', left + 28, 760);

  ctx.font = `600 24px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkPrimary;
  wrapTextLines(ctx, level.implications, contentW - 56, 3).forEach((line, i) =>
    ctx.fillText(line, left + 28, 804 + i * 34)
  );

  ctx.font = `400 20px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkSecondary;
  wrapTextLines(ctx, level.cautionary, contentW - 56, 2).forEach((line, i) =>
    ctx.fillText(line, left + 28, 908 + i * 30)
  );

  // 2x3 Pollutants Grid
  ctx.font = `700 18px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkMuted;
  ctx.fillText('POLLUTANT BREAKDOWN', left, 1024);

  const pCols = 2;
  const pGap = 20;
  const pW = (contentW - pGap) / pCols;
  const pH = 148;
  pollutants.forEach((p, idx) => {
    const col = idx % pCols;
    const row = Math.floor(idx / pCols);
    const x = left + col * (pW + pGap);
    const y = 1052 + row * (pH + pGap);
    drawRoundedRect(ctx, x, y, pW, pH, 18);
    ctx.fillStyle = pal.tileBg;
    ctx.fill();
    ctx.strokeStyle = pal.tileBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = `600 20px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkMuted;
    ctx.fillText(p.label, x + 24, y + 48);

    ctx.font = `700 36px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(truncateText(ctx, p.value, pW - 48), x + 24, y + 108);
  });

  // Mini 6-hour AQI forecast strip if available
  const hourlySlots = data.hourly.slice(0, 6);
  if (hourlySlots.length > 0) {
    const hTop = 1584;
    ctx.font = `700 18px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkMuted;
    ctx.fillText('UPCOMING HOURLY AQI', left, hTop);

    const hGap = 14;
    const hW = (contentW - hGap * (hourlySlots.length - 1)) / hourlySlots.length;
    hourlySlots.forEach((slot, idx) => {
      const x = left + idx * (hW + hGap);
      const y = hTop + 20;
      drawRoundedRect(ctx, x, y, hW, 132, 16);
      ctx.fillStyle = idx === 0 ? pal.tileActiveBg : pal.tileBg;
      ctx.fill();
      ctx.strokeStyle = idx === 0 ? pal.tileActiveBorder : pal.tileBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = `600 17px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText(slot.timeLabel, x + 14, y + 36);

      ctx.font = `700 34px ${FONT_SANS}`;
      ctx.fillStyle = aqiAccentColor(slot.aqi, pal);
      ctx.fillText(String(slot.aqi), x + 14, y + 84);

      ctx.font = `500 15px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkSecondary;
      ctx.fillText(
        truncateText(ctx, getAirQualityLevel(slot.aqi).shortLabel, hW - 28),
        x + 14,
        y + 114
      );
    });
  }

  drawCardFooter(ctx, geo, pal, 'Air Quality Report');
}

function renderRouteCard(
  ctx: CanvasRenderingContext2D,
  geo: CardGeometry,
  pal: CardPalette,
  payload: Extract<ShareCardPayload, { kind: 'route' }>
) {
  const { plan, evaluated, unit } = payload;
  const packing = computeRoutePackingChecklist(plan, evaluated, unit);
  const left = geo.innerPadX;
  const contentW = geo.w - geo.innerPadX * 2;

  const modeLabel =
    plan.mode === 'cycling'
      ? 'Cycling Route'
      : plan.mode === 'walking'
        ? 'Walking Route'
        : 'Driving Route';

  const severityColor =
    evaluated.overallSeverity === 'severe'
      ? pal.danger
      : evaluated.overallSeverity === 'warning'
        ? pal.warn
        : evaluated.overallSeverity === 'caution'
          ? pal.caution
          : pal.good;

  const stats = [
    {
      label: 'Temp Range',
      value: `${formatTemp(evaluated.minTempC, unit)} – ${formatTemp(evaluated.maxTempC, unit)}`,
    },
    { label: 'Peak Rain Risk', value: `${evaluated.peakPrecipProb}%` },
    { label: 'Peak Wind', value: formatWind(evaluated.peakWindKmh, unit) },
    {
      label: 'Best Window',
      value: evaluated.bestWindow
        ? evaluated.bestWindow.departureLabel
        : 'Current Departure',
    },
  ];

  const rawCps = evaluated.checkpoints;
  const pickedCps =
    rawCps.length <= 4
      ? rawCps
      : [
          rawCps[0],
          rawCps[Math.floor(rawCps.length / 3)],
          rawCps[Math.floor((rawCps.length * 2) / 3)],
          rawCps[rawCps.length - 1],
        ];

  const topPack = packing.items
    .slice(0, 3)
    .map((item) => item.title)
    .join('  ·  ');

  const titleLine = `${plan.origin.name} → ${plan.destination.name}`;

  if (geo.format === 'landscape') {
    ctx.font = `600 15px ${FONT_SANS}`;
    ctx.fillStyle = pal.accent;
    ctx.fillText(
      `${modeLabel}  ·  ${Math.round(plan.distanceKm)} km  ·  ${formatDuration(plan.durationSec)}`,
      left,
      98
    );

    ctx.font = `700 40px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(truncateText(ctx, titleLine, contentW), left, 148);

    ctx.font = `700 22px ${FONT_SANS}`;
    ctx.fillStyle = severityColor;
    ctx.fillText(truncateText(ctx, evaluated.overallHeadline, contentW), left, 194);

    ctx.font = `400 17px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    ctx.fillText(truncateText(ctx, evaluated.overallNote, contentW), left, 224);

    drawDivider(ctx, geo, pal, 252);

    const statColW = contentW / stats.length;
    stats.forEach((s, idx) => {
      const x = left + idx * statColW;
      ctx.font = `500 14px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText(s.label, x, 286);

      ctx.font = `700 22px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(truncateText(ctx, s.value, statColW - 16), x, 318);
    });

    const cpY = 352;
    const cpGap = 14;
    const cpW =
      (contentW - cpGap * (pickedCps.length - 1)) / Math.max(1, pickedCps.length);

    pickedCps.forEach((cp, idx) => {
      const x = left + idx * (cpW + cpGap);
      drawRoundedRect(ctx, x, cpY, cpW, 118, 14);
      ctx.fillStyle = pal.tileBg;
      ctx.fill();
      ctx.strokeStyle = pal.tileBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = `600 15px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(truncateText(ctx, cp.label, cpW - 28), x + 14, cpY + 28);

      ctx.font = `500 13px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText(
        `${cp.etaLabel} · ${Math.round(cp.distanceKmFromStart)} km`,
        x + 14,
        cpY + 48
      );

      ctx.font = `700 22px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(`${cp.emoji} ${formatTemp(cp.tempC, unit)}`, x + 14, cpY + 84);

      ctx.font = `500 13px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkSecondary;
      ctx.fillText(
        truncateText(ctx, `${cp.condition} · ${cp.precipProb}% rain`, cpW - 28),
        x + 14,
        cpY + 106
      );
    });

    ctx.font = `600 14px ${FONT_SANS}`;
    ctx.fillStyle = pal.accent;
    ctx.fillText('WEAR & PACK ESSENTIALS', left, 514);

    ctx.font = `500 17px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(truncateText(ctx, topPack, contentW), left, 542);

    drawCardFooter(ctx, geo, pal, 'Route Weather & Trip Plan');
    return;
  }

  if (geo.format === 'square') {
    ctx.font = `700 17px ${FONT_SANS}`;
    ctx.fillStyle = pal.accent;
    ctx.fillText(
      `${modeLabel}  ·  ${Math.round(plan.distanceKm)} km  ·  ${formatDuration(plan.durationSec)}`,
      left,
      118
    );

    ctx.font = `700 42px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(truncateText(ctx, titleLine, contentW), left, 174);

    ctx.font = `700 26px ${FONT_SANS}`;
    ctx.fillStyle = severityColor;
    ctx.fillText(truncateText(ctx, evaluated.overallHeadline, contentW), left, 224);

    ctx.font = `400 19px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    ctx.fillText(truncateText(ctx, evaluated.overallNote, contentW), left, 258);

    // 2x2 Stats
    const sGap = 16;
    const sW = (contentW - sGap) / 2;
    stats.forEach((s, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = left + col * (sW + sGap);
      const y = 290 + row * 94;
      drawRoundedRect(ctx, x, y, sW, 80, 14);
      ctx.fillStyle = pal.tileBg;
      ctx.fill();
      ctx.strokeStyle = pal.tileBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = `500 15px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText(s.label, x + 18, y + 30);

      ctx.font = `700 23px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(truncateText(ctx, s.value, sW - 36), x + 18, y + 62);
    });

    // 2x2 Checkpoints
    ctx.font = `700 15px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkMuted;
    ctx.fillText('KEY ROUTE CHECKPOINTS', left, 514);

    pickedCps.forEach((cp, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = left + col * (sW + sGap);
      const y = 534 + row * 144;
      drawRoundedRect(ctx, x, y, sW, 128, 16);
      ctx.fillStyle = pal.tileBg;
      ctx.fill();
      ctx.strokeStyle = pal.tileBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = `700 18px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(truncateText(ctx, cp.label, sW - 36), x + 18, y + 34);

      ctx.font = `500 14px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText(
        `${cp.etaLabel} · ${Math.round(cp.distanceKmFromStart)} km`,
        x + 18,
        y + 56
      );

      ctx.font = `700 26px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(`${cp.emoji} ${formatTemp(cp.tempC, unit)}`, x + 18, y + 94);

      ctx.font = `500 14px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkSecondary;
      ctx.fillText(
        truncateText(ctx, `${cp.condition} · ${cp.precipProb}% rain`, sW - 36),
        x + 18,
        y + 116
      );
    });

    // Wear & Pack block
    drawRoundedRect(ctx, left, 836, contentW, 112, 16);
    ctx.fillStyle = pal.tileActiveBg;
    ctx.fill();
    ctx.strokeStyle = pal.tileActiveBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = `700 15px ${FONT_SANS}`;
    ctx.fillStyle = pal.accent;
    ctx.fillText('WEAR & PACK ESSENTIALS', left + 20, 868);

    ctx.font = `500 18px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    wrapTextLines(ctx, topPack, contentW - 40, 2).forEach((line, i) =>
      ctx.fillText(line, left + 20, 900 + i * 26)
    );

    drawCardFooter(ctx, geo, pal, 'Route Weather Plan');
    return;
  }

  // Story (9:16)
  ctx.font = `700 20px ${FONT_SANS}`;
  ctx.fillStyle = pal.accent;
  ctx.fillText(
    `${modeLabel.toUpperCase()}  ·  ${Math.round(plan.distanceKm)} KM  ·  ${formatDuration(plan.durationSec)}`,
    left,
    148
  );

  ctx.font = `700 50px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkPrimary;
  wrapTextLines(ctx, titleLine, contentW, 2).forEach((line, i) =>
    ctx.fillText(line, left, 214 + i * 58)
  );

  ctx.font = `700 32px ${FONT_SANS}`;
  ctx.fillStyle = severityColor;
  ctx.fillText(truncateText(ctx, evaluated.overallHeadline, contentW), left, 344);

  ctx.font = `400 22px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkSecondary;
  wrapTextLines(ctx, evaluated.overallNote, contentW, 2).forEach((line, i) =>
    ctx.fillText(line, left, 386 + i * 32)
  );

  // 2x2 Stats
  const sGap = 18;
  const sW = (contentW - sGap) / 2;
  stats.forEach((s, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = left + col * (sW + sGap);
    const y = 468 + row * 124;
    drawRoundedRect(ctx, x, y, sW, 106, 18);
    ctx.fillStyle = pal.tileBg;
    ctx.fill();
    ctx.strokeStyle = pal.tileBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = `500 18px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkMuted;
    ctx.fillText(s.label, x + 22, y + 40);

    ctx.font = `700 28px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(truncateText(ctx, s.value, sW - 44), x + 22, y + 82);
  });

  // Vertical checkpoints
  ctx.font = `700 18px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkMuted;
  ctx.fillText('ROUTE CHECKPOINT TIMELINE', left, 764);

  pickedCps.forEach((cp, idx) => {
    const y = 788 + idx * 144;
    drawRoundedRect(ctx, left, y, contentW, 126, 18);
    ctx.fillStyle = pal.tileBg;
    ctx.fill();
    ctx.strokeStyle = pal.tileBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = `700 24px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(truncateText(ctx, cp.label, contentW - 220), left + 24, y + 44);

    ctx.font = `500 18px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkMuted;
    ctx.fillText(
      `${cp.etaLabel} · ${Math.round(cp.distanceKmFromStart)} km · ${cp.precipProb}% rain`,
      left + 24,
      y + 78
    );

    ctx.font = `500 18px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    ctx.fillText(truncateText(ctx, cp.condition, contentW - 220), left + 24, y + 106);

    ctx.textAlign = 'right';
    ctx.font = `700 38px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(`${cp.emoji} ${formatTemp(cp.tempC, unit)}`, geo.w - left - 24, y + 76);
    ctx.textAlign = 'left';
  });

  // Wear & Pack List
  const packY = 1392;
  drawRoundedRect(ctx, left, packY, contentW, 336, 22);
  ctx.fillStyle = pal.tileActiveBg;
  ctx.fill();
  ctx.strokeStyle = pal.tileActiveBorder;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.font = `700 18px ${FONT_SANS}`;
  ctx.fillStyle = pal.accent;
  ctx.fillText('WHAT TO WEAR & PACK', left + 28, packY + 46);

  packing.items.slice(0, 4).forEach((item, idx) => {
    const iy = packY + 96 + idx * 60;
    ctx.font = `700 22px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(
      truncateText(
        ctx,
        `${item.category === 'wear' ? '• Wear' : '• Pack'} — ${item.title}`,
        contentW - 56
      ),
      left + 28,
      iy
    );
  });

  drawCardFooter(ctx, geo, pal, 'Route Weather & Trip Plan');
}

function renderCompareCard(
  ctx: CanvasRenderingContext2D,
  geo: CardGeometry,
  pal: CardPalette,
  payload: Extract<ShareCardPayload, { kind: 'compare' }>
) {
  const { snapshots, unit } = payload;
  const shown = snapshots.slice(0, 4);
  const left = geo.innerPadX;
  const contentW = geo.w - geo.innerPadX * 2;

  const bestAqi = shown.reduce<number | null>((min, s) => {
    if (s.airQuality.usAqi === null) return min;
    return min === null ? s.airQuality.usAqi : Math.min(min, s.airQuality.usAqi);
  }, null);

  if (geo.format === 'landscape') {
    ctx.font = `700 40px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText('Multi-City Weather Comparison', left, 120);

    ctx.font = `500 18px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    ctx.fillText(`Comparing ${shown.map((s) => s.name).join(' · ')}`, left, 152);

    const gridY = 192;
    const gap = 18;
    const count = Math.max(1, shown.length);
    const colW = (contentW - gap * (count - 1)) / count;

    shown.forEach((city, idx) => {
      const x = left + idx * (colW + gap);
      drawRoundedRect(ctx, x, gridY, colW, 360, 16);
      ctx.fillStyle = pal.tileBg;
      ctx.fill();
      ctx.strokeStyle = pal.tileBorder;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.font = `700 24px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(truncateText(ctx, city.name, colW - 32), x + 18, gridY + 42);

      ctx.font = `400 14px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText(
        truncateText(ctx, city.country || city.region, colW - 32),
        x + 18,
        gridY + 66
      );

      const wmo = describeWmoWeatherCode(city.current.weatherCode);

      ctx.font = `700 46px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(
        `${wmo.emoji} ${formatTemp(city.current.tempC, unit)}`,
        x + 18,
        gridY + 132
      );

      ctx.font = `500 16px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkSecondary;
      ctx.fillText(truncateText(ctx, wmo.condition, colW - 32), x + 18, gridY + 164);

      const rows = [
        {
          label: 'High / Low',
          val: `${formatTemp(city.today.tempMaxC, unit)} / ${formatTemp(city.today.tempMinC, unit)}`,
        },
        { label: 'Feels Like', val: formatTemp(city.current.feelsLikeC, unit) },
        { label: 'Wind', val: formatWind(city.current.windKmh, unit) },
        { label: 'Rain Risk', val: `${city.today.precipProbMax}%` },
        {
          label: 'US AQI',
          val:
            city.airQuality.usAqi !== null
              ? `${city.airQuality.usAqi}${city.airQuality.usAqi === bestAqi && shown.length > 1 ? ' (Cleanest)' : ''}`
              : 'N/A',
        },
      ];

      rows.forEach((row, rIdx) => {
        const ry = gridY + 204 + rIdx * 30;
        ctx.font = `500 14px ${FONT_SANS}`;
        ctx.fillStyle = pal.inkMuted;
        ctx.textAlign = 'left';
        ctx.fillText(row.label, x + 18, ry);

        ctx.font = `600 14px ${FONT_SANS}`;
        ctx.fillStyle = pal.inkPrimary;
        ctx.textAlign = 'right';
        ctx.fillText(truncateText(ctx, row.val, colW * 0.56), x + colW - 18, ry);
        ctx.textAlign = 'left';
      });
    });

    drawCardFooter(ctx, geo, pal, 'Side-by-Side City Comparison');
    return;
  }

  if (geo.format === 'square') {
    ctx.font = `700 42px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText('Multi-City Comparison', left, 134);

    ctx.font = `500 19px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkSecondary;
    ctx.fillText(
      truncateText(ctx, shown.map((s) => s.name).join('  ·  '), contentW),
      left,
      170
    );

    const cols = shown.length <= 2 ? shown.length : 2;
    const gap = 18;
    const cardW = (contentW - gap * (cols - 1)) / Math.max(1, cols);
    const cardH = shown.length <= 2 ? 710 : 352;

    shown.forEach((city, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = left + col * (cardW + gap);
      const y = 212 + row * (cardH + gap);

      drawRoundedRect(ctx, x, y, cardW, cardH, 18);
      ctx.fillStyle = pal.tileBg;
      ctx.fill();
      ctx.strokeStyle = pal.tileBorder;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      const wmo = describeWmoWeatherCode(city.current.weatherCode);

      ctx.font = `700 28px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(truncateText(ctx, city.name, cardW - 40), x + 20, y + 46);

      ctx.font = `400 15px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText(
        truncateText(ctx, city.country || city.region, cardW - 40),
        x + 20,
        y + 72
      );

      ctx.font = `700 50px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(
        `${wmo.emoji} ${formatTemp(city.current.tempC, unit)}`,
        x + 20,
        y + 138
      );

      ctx.font = `500 16px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkSecondary;
      ctx.fillText(truncateText(ctx, wmo.condition, cardW - 40), x + 20, y + 170);

      const rows = [
        {
          label: 'High / Low',
          val: `${formatTemp(city.today.tempMaxC, unit)} / ${formatTemp(city.today.tempMinC, unit)}`,
        },
        { label: 'Rain Risk', val: `${city.today.precipProbMax}%` },
        { label: 'Wind', val: formatWind(city.current.windKmh, unit) },
        {
          label: 'US AQI',
          val:
            city.airQuality.usAqi !== null
              ? `${city.airQuality.usAqi}${city.airQuality.usAqi === bestAqi && shown.length > 1 ? ' ★' : ''}`
              : 'N/A',
        },
      ];

      rows.forEach((r, rIdx) => {
        const ry = y + 216 + rIdx * 32;
        ctx.font = `500 15px ${FONT_SANS}`;
        ctx.fillStyle = pal.inkMuted;
        ctx.fillText(r.label, x + 20, ry);
        ctx.font = `600 15px ${FONT_SANS}`;
        ctx.fillStyle = pal.inkPrimary;
        ctx.textAlign = 'right';
        ctx.fillText(r.val, x + cardW - 20, ry);
        ctx.textAlign = 'left';
      });
    });

    drawCardFooter(ctx, geo, pal, 'Side-by-Side Comparison');
    return;
  }

  // Story (9:16)
  ctx.font = `700 20px ${FONT_SANS}`;
  ctx.fillStyle = pal.accent;
  ctx.fillText('MULTI-CITY SNAPSHOT', left, 148);

  ctx.font = `700 54px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkPrimary;
  ctx.fillText('City Weather Compare', left, 218);

  ctx.font = `500 22px ${FONT_SANS}`;
  ctx.fillStyle = pal.inkSecondary;
  ctx.fillText(
    truncateText(ctx, shown.map((s) => s.name).join('  ·  '), contentW),
    left,
    260
  );

  const rowGap = 24;
  const rowH = Math.min(340, (1420 - rowGap * (shown.length - 1)) / Math.max(1, shown.length));

  shown.forEach((city, idx) => {
    const y = 312 + idx * (rowH + rowGap);
    drawRoundedRect(ctx, left, y, contentW, rowH, 22);
    ctx.fillStyle = pal.tileBg;
    ctx.fill();
    ctx.strokeStyle = pal.tileBorder;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    const wmo = describeWmoWeatherCode(city.current.weatherCode);

    ctx.font = `700 36px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(truncateText(ctx, city.name, contentW - 260), left + 28, y + 58);

    ctx.font = `500 20px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkMuted;
    ctx.fillText(
      truncateText(ctx, `${city.country || city.region} · ${wmo.condition}`, contentW - 260),
      left + 28,
      y + 94
    );

    ctx.textAlign = 'right';
    ctx.font = `700 60px ${FONT_SANS}`;
    ctx.fillStyle = pal.inkPrimary;
    ctx.fillText(`${wmo.emoji} ${formatTemp(city.current.tempC, unit)}`, geo.w - left - 28, y + 76);
    ctx.textAlign = 'left';

    const statsLineY = y + rowH - 54;
    const cols = [
      {
        label: 'High / Low',
        val: `${formatTemp(city.today.tempMaxC, unit)} / ${formatTemp(city.today.tempMinC, unit)}`,
      },
      { label: 'Rain', val: `${city.today.precipProbMax}%` },
      { label: 'Wind', val: formatWind(city.current.windKmh, unit) },
      {
        label: 'US AQI',
        val: city.airQuality.usAqi !== null ? String(city.airQuality.usAqi) : 'N/A',
      },
    ];
    const cw = (contentW - 56) / cols.length;
    cols.forEach((c, ci) => {
      const cx = left + 28 + ci * cw;
      ctx.font = `500 16px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkMuted;
      ctx.fillText(c.label, cx, statsLineY - 24);
      ctx.font = `700 24px ${FONT_SANS}`;
      ctx.fillStyle = pal.inkPrimary;
      ctx.fillText(c.val, cx, statsLineY + 10);
    });
  });

  drawCardFooter(ctx, geo, pal, 'Side-by-Side Comparison');
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function renderShareCardToCanvas(
  payload: ShareCardPayload,
  options: ShareCardRenderOptions = {}
): RenderedShareCard {
  const format: ShareCardFormat = options.format ?? 'landscape';
  const theme: ShareCardTheme = options.theme ?? 'light';
  const geo = FORMAT_SPECS[format];
  const pal = PALETTES[theme];
  const dpr = format === 'story' ? 1.5 : 2;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(geo.w * dpr);
  canvas.height = Math.round(geo.h * dpr);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  ctx.scale(dpr, dpr);
  drawCanvasBackdrop(ctx, geo, pal);

  const suffix = `${format}-${theme}`;
  let filename = `coastal-mist-weather-${suffix}.png`;
  let title = 'Coastal Mist Weather Card';
  const subtitle = 'High-resolution PNG tailored for WhatsApp, Slack, Stories, or group chats';

  if (payload.kind === 'city') {
    renderCityCard(ctx, geo, pal, payload);
    filename = `coastal-mist-${slugify(payload.cityData.city)}-${suffix}.png`;
    title = `${payload.cityData.city} Weather Card`;
  } else if (payload.kind === 'aqi') {
    renderAqiCard(ctx, geo, pal, payload);
    filename = `coastal-mist-${slugify(payload.city)}-aqi-${suffix}.png`;
    title = `${payload.city} Air Quality Card`;
  } else if (payload.kind === 'route') {
    renderRouteCard(ctx, geo, pal, payload);
    filename = `coastal-mist-${slugify(payload.plan.origin.name)}-to-${slugify(payload.plan.destination.name)}-${suffix}.png`;
    title = `${payload.plan.origin.name} → ${payload.plan.destination.name} Trip Card`;
  } else {
    renderCompareCard(ctx, geo, pal, payload);
    filename = `coastal-mist-city-comparison-${suffix}.png`;
    title = 'Multi-City Comparison Card';
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    filename,
    title,
    subtitle,
    format,
    theme,
    width: geo.w,
    height: geo.h,
    canvas,
  };
}
