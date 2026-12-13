import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react';
import { Sun, Sunrise, Sunset } from 'lucide-react';
import {
  convertTemp,
  formatTemp,
  formatTempCompact,
  type HourlyForecastPoint,
  type TemperatureUnit,
} from '../data/sampleWeather';

interface WeatherInsightsRowProps {
  hourly: HourlyForecastPoint[];
  dayLabel: string;
  isToday: boolean;
  sunrise: string;
  sunset: string;
  timeZoneId?: string;
  utcOffsetSeconds?: number;
  unit: TemperatureUnit;
}

interface ChartPoint {
  x: number;
  y: number;
  index: number;
  point: HourlyForecastPoint;
  displayTemp: number;
}

const CHART_WIDTH = 560;
const CHART_HEIGHT = 216;
const PAD_LEFT = 42;
const PAD_RIGHT = 18;
const PAD_TOP = 28;
const PAD_BOTTOM = 32;
const PLOT_WIDTH = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_HEIGHT = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

function buildSmoothSplinePath(points: ChartPoint[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;

  const parts: string[] = [
    `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`,
  ];

  // Catmull-Rom to Cubic Bézier conversion with gentle tension (0.2) to avoid overshooting peaks
  const tension = 0.2;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) * tension;
    const cp1y = p1.y + (p2.y - p0.y) * tension;
    const cp2x = p2.x - (p3.x - p1.x) * tension;
    const cp2y = p2.y - (p3.y - p1.y) * tension;

    parts.push(
      `C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`
    );
  }

  return parts.join(' ');
}

function parseClockMinutes(clockStr: string): number | null {
  const match = clockStr.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) {
    return null;
  }
  let hours = Number(match[1]) % 12;
  const minutes = Number(match[2]);
  const period = match[3].toUpperCase();
  if (period === 'PM') {
    hours += 12;
  }
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) {
    return null;
  }
  return hours * 60 + minutes;
}

function formatMinutesAsClock(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hours24 = Math.floor(normalized / 60);
  const mins = normalized % 60;
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(mins).padStart(2, '0')} ${period}`;
}

function formatDurationMinutes(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
}

// Quadratic Bézier evaluation for the Daylight Sun Arc
const ARC_START_X = 36;
const ARC_END_X = 324;
const ARC_HORIZON_Y = 132;
const ARC_CONTROL_X = 180;
const ARC_CONTROL_Y = -20;

function evalSunArcPoint(t: number): { x: number; y: number } {
  const clamped = Math.max(0, Math.min(1, t));
  const u = 1 - clamped;
  const x =
    u * u * ARC_START_X +
    2 * u * clamped * ARC_CONTROL_X +
    clamped * clamped * ARC_END_X;
  const y =
    u * u * ARC_HORIZON_Y +
    2 * u * clamped * ARC_CONTROL_Y +
    clamped * clamped * ARC_HORIZON_Y;
  return { x, y };
}

function buildSunArcSegmentPath(tStart: number, tEnd: number, steps = 28): string {
  const s = Math.max(0, Math.min(1, tStart));
  const e = Math.max(s, Math.min(1, tEnd));
  if (e - s < 0.001) return '';

  const commands: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = s + ((e - s) * i) / steps;
    const pt = evalSunArcPoint(t);
    commands.push(
      `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`
    );
  }
  return commands.join(' ');
}

function TempCurveCard({
  hourly,
  dayLabel,
  isToday,
  unit,
}: {
  hourly: HourlyForecastPoint[];
  dayLabel: string;
  isToday: boolean;
  unit: TemperatureUnit;
}) {
  const gradientId = useId();
  const [activeIndex, setActiveIndex] = useState<number>(0);

  // Reset inspected slot to the first hour whenever city or selected day changes
  const firstId = hourly[0]?.id ?? '';
  useEffect(() => {
    setActiveIndex(0);
  }, [firstId]);

  const curveGeometry = useMemo(() => {
    if (hourly.length === 0) {
      return null;
    }

    const displayTemps = hourly.map((pt) => convertTemp(pt.tempC, unit));
    let minVal = Math.min(...displayTemps);
    let maxVal = Math.max(...displayTemps);

    let minIdx = 0;
    let maxIdx = 0;
    displayTemps.forEach((val, idx) => {
      if (val < displayTemps[minIdx]) minIdx = idx;
      if (val > displayTemps[maxIdx]) maxIdx = idx;
    });

    // Guarantee comfortable vertical headroom even on flat temperature days
    const span = maxVal - minVal;
    const pad = Math.max(2, Math.ceil(span * 0.22));
    const domainMin = minVal - pad;
    const domainMax = maxVal + pad;
    const domainSpan = Math.max(1, domainMax - domainMin);

    const points: ChartPoint[] = hourly.map((pt, idx) => {
      const ratioX = hourly.length > 1 ? idx / (hourly.length - 1) : 0.5;
      const displayTemp = displayTemps[idx];
      const ratioY = (displayTemp - domainMin) / domainSpan;
      return {
        x: PAD_LEFT + ratioX * PLOT_WIDTH,
        y: PAD_TOP + (1 - ratioY) * PLOT_HEIGHT,
        index: idx,
        point: pt,
        displayTemp,
      };
    });

    const linePath = buildSmoothSplinePath(points);
    const baselineY = PAD_TOP + PLOT_HEIGHT;
    const firstPt = points[0];
    const lastPt = points[points.length - 1];
    const areaPath = `${linePath} L ${lastPt.x.toFixed(1)} ${baselineY.toFixed(1)} L ${firstPt.x.toFixed(1)} ${baselineY.toFixed(1)} Z`;

    const midTemp = Math.round((minVal + maxVal) / 2);
    const gridLevels = [maxVal, midTemp, minVal]
      .filter((val, idx, arr) => arr.indexOf(val) === idx)
      .map((val) => ({
        value: val,
        y: PAD_TOP + (1 - (val - domainMin) / domainSpan) * PLOT_HEIGHT,
      }));

    const xTicks = points.filter(
      (_, idx) => idx === 0 || idx % 4 === 0 || idx === points.length - 1
    );

    return {
      points,
      linePath,
      areaPath,
      gridLevels,
      xTicks,
      minIdx,
      maxIdx,
      minTempC: hourly[minIdx].tempC,
      maxTempC: hourly[maxIdx].tempC,
      baselineY,
    };
  }, [hourly, unit]);

  if (!curveGeometry || curveGeometry.points.length === 0) {
    return null;
  }

  const safeIndex = Math.max(
    0,
    Math.min(curveGeometry.points.length - 1, activeIndex)
  );
  const selected = curveGeometry.points[safeIndex];
  const baselineTemp = curveGeometry.points[0].displayTemp;
  const delta = selected.displayTemp - baselineTemp;
  const deltaLabel =
    safeIndex === 0
      ? isToday
        ? 'Current hour'
        : 'Start of day'
      : delta === 0
        ? `Same as ${curveGeometry.points[0].point.timeLabel}`
        : `${delta > 0 ? '+' : ''}${delta}° vs ${curveGeometry.points[0].point.timeLabel}`;

  const highPt = curveGeometry.points[curveGeometry.maxIdx];
  const lowPt = curveGeometry.points[curveGeometry.minIdx];

  function handleChartKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!curveGeometry) return;
    const lastIdx = curveGeometry.points.length - 1;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      setActiveIndex((prev) => Math.min(lastIdx, prev + 1));
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setActiveIndex((prev) => Math.max(0, prev - 1));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActiveIndex(lastIdx);
    }
  }

  const slotWidth =
    curveGeometry.points.length > 1
      ? PLOT_WIDTH / (curveGeometry.points.length - 1)
      : PLOT_WIDTH;

  return (
    <article
      className="insight-card weather-reveal"
      aria-labelledby="temp-curve-heading"
    >
      <div className="insight-card-header">
        <div className="insight-heading-group">
          <h2 id="temp-curve-heading" className="insight-heading">
            24-Hour Temperature Curve
          </h2>
          <p className="insight-meta">
            <span>{dayLabel}</span>
            <span aria-hidden="true">·</span>
            <span>
              High {formatTempCompact(curveGeometry.maxTempC, unit)} / Low{' '}
              {formatTempCompact(curveGeometry.minTempC, unit)}
            </span>
          </p>
        </div>

        <div className="temp-curve-readout" aria-live="polite">
          <div className="temp-curve-readout-primary">
            <span
              className="temp-curve-readout-emoji"
              role="img"
              aria-label={selected.point.emojiLabel}
            >
              {selected.point.emoji}
            </span>
            <span className="temp-curve-readout-temp">
              {formatTemp(selected.point.tempC, unit)}
            </span>
          </div>
          <span className="temp-curve-readout-detail">
            {selected.point.timeLabel} · {selected.point.emojiLabel} ·{' '}
            {deltaLabel}
          </span>
        </div>
      </div>

      <div
        className="temp-curve-stage"
        tabIndex={0}
        role="slider"
        aria-label="Inspect hourly temperature along the 24-hour curve"
        aria-valuemin={0}
        aria-valuemax={curveGeometry.points.length - 1}
        aria-valuenow={safeIndex}
        aria-valuetext={`${selected.point.timeLabel}, ${formatTemp(selected.point.tempC, unit)}, ${selected.point.emojiLabel}`}
        onKeyDown={handleChartKeyDown}
      >
        <svg
          className="temp-curve-svg"
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          role="img"
          aria-label={`24-hour temperature curve for ${dayLabel}`}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Horizontal reference gridlines & Y-axis labels */}
          {curveGeometry.gridLevels.map((level) => (
            <g key={level.value}>
              <line
                x1={PAD_LEFT}
                y1={level.y}
                x2={CHART_WIDTH - PAD_RIGHT}
                y2={level.y}
                className="temp-curve-gridline"
              />
              <text
                x={PAD_LEFT - 10}
                y={level.y + 4}
                textAnchor="end"
                className="temp-curve-axis-label"
              >
                {level.value}°
              </text>
            </g>
          ))}

          {/* Area fill & smooth Bézier spline */}
          <path d={curveGeometry.areaPath} fill={`url(#${gradientId})`} />
          <path d={curveGeometry.linePath} className="temp-curve-line" />

          {/* Vertical scrubber guideline for selected hour */}
          <line
            x1={selected.x}
            y1={PAD_TOP - 4}
            x2={selected.x}
            y2={curveGeometry.baselineY}
            className="temp-curve-scrubber"
          />

          {/* Peak High & Low quiet markers */}
          {highPt.index !== safeIndex && (
            <g>
              <circle
                cx={highPt.x}
                cy={highPt.y}
                r="3.5"
                className="temp-curve-extreme-dot temp-curve-extreme-dot--high"
              />
              <text
                x={Math.min(
                  CHART_WIDTH - PAD_RIGHT - 18,
                  Math.max(PAD_LEFT + 18, highPt.x)
                )}
                y={Math.max(14, highPt.y - 9)}
                textAnchor="middle"
                className="temp-curve-extreme-label"
              >
                High {highPt.displayTemp}°
              </text>
            </g>
          )}

          {lowPt.index !== highPt.index && lowPt.index !== safeIndex && (
            <g>
              <circle
                cx={lowPt.x}
                cy={lowPt.y}
                r="3.5"
                className="temp-curve-extreme-dot temp-curve-extreme-dot--low"
              />
              <text
                x={Math.min(
                  CHART_WIDTH - PAD_RIGHT - 18,
                  Math.max(PAD_LEFT + 18, lowPt.x)
                )}
                y={Math.min(curveGeometry.baselineY - 4, lowPt.y + 16)}
                textAnchor="middle"
                className="temp-curve-extreme-label"
              >
                Low {lowPt.displayTemp}°
              </text>
            </g>
          )}

          {/* Active hour point highlight */}
          <circle
            cx={selected.x}
            cy={selected.y}
            r="9"
            className="temp-curve-active-halo"
          />
          <circle
            cx={selected.x}
            cy={selected.y}
            r="4.75"
            className="temp-curve-active-dot"
          />

          {/* X-axis time ticks */}
          {curveGeometry.xTicks.map((tick) => (
            <text
              key={tick.point.id}
              x={tick.x}
              y={CHART_HEIGHT - 8}
              textAnchor={
                tick.index === 0
                  ? 'start'
                  : tick.index === curveGeometry.points.length - 1
                    ? 'end'
                    : 'middle'
              }
              className={
                tick.index === safeIndex
                  ? 'temp-curve-axis-label temp-curve-axis-label--active'
                  : 'temp-curve-axis-label'
              }
            >
              {tick.point.timeLabel}
            </text>
          ))}

          {/* 24 invisible full-height hit columns for smooth hover and tap */}
          {curveGeometry.points.map((pt) => {
            const xStart = Math.max(PAD_LEFT, pt.x - slotWidth / 2);
            const xEnd = Math.min(CHART_WIDTH - PAD_RIGHT, pt.x + slotWidth / 2);
            return (
              <rect
                key={`hit-${pt.point.id}`}
                x={xStart}
                y={0}
                width={Math.max(8, xEnd - xStart)}
                height={CHART_HEIGHT}
                fill="transparent"
                className="temp-curve-hit-zone"
                onMouseEnter={() => setActiveIndex(pt.index)}
                onClick={() => setActiveIndex(pt.index)}
              />
            );
          })}
        </svg>
      </div>

      <p className="insight-footer-hint">
        Hover, tap, or use left/right arrow keys to inspect each hour.
      </p>
    </article>
  );
}

function resolveCityLocalMinutes(
  nowMs: number,
  timeZoneId: string | undefined,
  utcOffsetSeconds: number | undefined,
  currentCityHour24: number | null
): number {
  if (timeZoneId) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: timeZoneId,
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
      }).formatToParts(new Date(nowMs));
      const hourPart = Number(parts.find((p) => p.type === 'hour')?.value);
      const minPart = Number(parts.find((p) => p.type === 'minute')?.value);
      if (Number.isFinite(hourPart) && Number.isFinite(minPart)) {
        return (hourPart % 24) * 60 + minPart;
      }
    } catch {
      // Fall through to offset or browser clock
    }
  }

  if (typeof utcOffsetSeconds === 'number' && Number.isFinite(utcOffsetSeconds)) {
    const shifted = new Date(nowMs + utcOffsetSeconds * 1000);
    return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
  }

  const now = new Date(nowMs);
  return currentCityHour24 !== null
    ? currentCityHour24 * 60 + now.getMinutes()
    : now.getHours() * 60 + now.getMinutes();
}

function DaylightSunArcCard({
  sunrise,
  sunset,
  isToday,
  currentCityHour24,
  timeZoneId,
  utcOffsetSeconds,
}: {
  sunrise: string;
  sunset: string;
  isToday: boolean;
  currentCityHour24: number | null;
  timeZoneId?: string;
  utcOffsetSeconds?: number;
}) {
  const arcGlowId = useId();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!isToday) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [isToday]);

  const daylight = useMemo(() => {
    const sunriseMin = parseClockMinutes(sunrise);
    const sunsetMin = parseClockMinutes(sunset);

    if (
      sunriseMin === null ||
      sunsetMin === null ||
      sunsetMin <= sunriseMin
    ) {
      return null;
    }

    const totalDaylightMin = sunsetMin - sunriseMin;
    const solarNoonMin = sunriseMin + totalDaylightMin / 2;

    const goldenSpan = Math.min(50, Math.round(totalDaylightMin * 0.14));
    const morningGoldenEnd = sunriseMin + goldenSpan;
    const eveningGoldenStart = sunsetMin - goldenSpan;
    const goldenFraction = goldenSpan / totalDaylightMin;

    const cityNowMin = resolveCityLocalMinutes(
      nowMs,
      timeZoneId,
      utcOffsetSeconds,
      currentCityHour24
    );
    const cityLocalClock = formatMinutesAsClock(cityNowMin);

    let phase: 'day' | 'before-sunrise' | 'after-sunset' | 'preview' = 'preview';
    let progress = 0.5;
    let statusHeadline = 'Forecast day daylight';
    let statusSubtext = `Solar noon at ${formatMinutesAsClock(solarNoonMin)}`;

    if (isToday) {
      const rawProgress = (cityNowMin - sunriseMin) / totalDaylightMin;
      if (rawProgress < 0) {
        phase = 'before-sunrise';
        progress = 0;
        const minsUntilSunrise = sunriseMin - cityNowMin;
        statusHeadline = `Sunrise in ${formatDurationMinutes(minsUntilSunrise)}`;
        statusSubtext = `Local ${cityLocalClock} · Pre-dawn`;
      } else if (rawProgress > 1) {
        phase = 'after-sunset';
        progress = 1;
        const minsUntilNextSunrise = 1440 - cityNowMin + sunriseMin;
        statusHeadline = `After sunset · Next sunrise in ${formatDurationMinutes(minsUntilNextSunrise)}`;
        statusSubtext = `Local ${cityLocalClock} · Nighttime`;
      } else {
        phase = 'day';
        progress = rawProgress;
        const remainingMin = sunsetMin - cityNowMin;
        const pct = Math.round(progress * 100);
        statusHeadline = `${formatDurationMinutes(remainingMin)} of daylight remaining`;
        statusSubtext = `Local ${cityLocalClock} · ${pct}% elapsed`;
      }
    }

    return {
      totalDaylightLabel: formatDurationMinutes(totalDaylightMin),
      solarNoonLabel: formatMinutesAsClock(solarNoonMin),
      morningGoldenLabel: `${sunrise} – ${formatMinutesAsClock(morningGoldenEnd)}`,
      eveningGoldenLabel: `${formatMinutesAsClock(eveningGoldenStart)} – ${sunset}`,
      goldenFraction,
      phase,
      progress,
      statusHeadline,
      statusSubtext,
    };
  }, [sunrise, sunset, isToday, currentCityHour24, timeZoneId, utcOffsetSeconds, nowMs]);

  if (!daylight) {
    return (
      <article
        className="insight-card weather-reveal"
        aria-labelledby="sun-arc-heading"
      >
        <div className="insight-card-header">
          <div className="insight-heading-group">
            <h2 id="sun-arc-heading" className="insight-heading">
              Daylight &amp; Sun Arc
            </h2>
            <p className="insight-meta">
              Sunrise and sunset times are unavailable for this location.
            </p>
          </div>
        </div>
      </article>
    );
  }

  const fullArcPath = buildSunArcSegmentPath(0, 1, 40);
  const elapsedArcPath =
    daylight.phase === 'day'
      ? buildSunArcSegmentPath(0, daylight.progress, 32)
      : daylight.phase === 'after-sunset'
        ? fullArcPath
        : '';
  const morningGoldenPath = buildSunArcSegmentPath(0, daylight.goldenFraction, 12);
  const eveningGoldenPath = buildSunArcSegmentPath(
    1 - daylight.goldenFraction,
    1,
    12
  );

  const sunPoint =
    daylight.phase === 'before-sunrise'
      ? { x: ARC_START_X - 10, y: ARC_HORIZON_Y + 12 }
      : daylight.phase === 'after-sunset'
        ? { x: ARC_END_X + 10, y: ARC_HORIZON_Y + 12 }
        : evalSunArcPoint(daylight.progress);

  const noonPoint = evalSunArcPoint(0.5);

  return (
    <article
      className="insight-card weather-reveal"
      aria-labelledby="sun-arc-heading"
    >
      <div className="insight-card-header">
        <div className="insight-heading-group">
          <h2 id="sun-arc-heading" className="insight-heading">
            Daylight &amp; Sun Arc
          </h2>
          <p className="insight-meta">
            <span>{daylight.statusHeadline}</span>
          </p>
        </div>

        <div className="sun-arc-duration">
          <span className="sun-arc-duration-value">
            {daylight.totalDaylightLabel}
          </span>
          <span className="sun-arc-duration-label">Total daylight</span>
        </div>
      </div>

      <div className="sun-arc-stage">
        <svg
          className="sun-arc-svg"
          viewBox="0 0 360 170"
          role="img"
          aria-label={`Sun arc from sunrise at ${sunrise} to sunset at ${sunset}. ${daylight.statusHeadline}.`}
        >
          <defs>
            <linearGradient id={arcGlowId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#d9822b" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#d9822b" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Soft shaded sky dome under the daylight arc */}
          <path
            d={`${fullArcPath} L ${ARC_END_X} ${ARC_HORIZON_Y} L ${ARC_START_X} ${ARC_HORIZON_Y} Z`}
            fill={`url(#${arcGlowId})`}
          />

          {/* Horizon baseline */}
          <line
            x1="14"
            y1={ARC_HORIZON_Y}
            x2="346"
            y2={ARC_HORIZON_Y}
            className="sun-arc-horizon"
          />

          {/* Remaining / full sky track */}
          <path d={fullArcPath} className="sun-arc-track" />

          {/* Morning & Evening Golden Hour highlights */}
          <path d={morningGoldenPath} className="sun-arc-golden" />
          <path d={eveningGoldenPath} className="sun-arc-golden" />

          {/* Elapsed daylight path */}
          {elapsedArcPath && (
            <path d={elapsedArcPath} className="sun-arc-elapsed" />
          )}

          {/* Solar Noon tick */}
          <line
            x1={noonPoint.x}
            y1={noonPoint.y - 6}
            x2={noonPoint.x}
            y2={noonPoint.y + 6}
            className="sun-arc-noon-tick"
          />

          {/* Sunrise & Sunset horizon anchor dots */}
          <circle
            cx={ARC_START_X}
            cy={ARC_HORIZON_Y}
            r="4"
            className="sun-arc-anchor"
          />
          <circle
            cx={ARC_END_X}
            cy={ARC_HORIZON_Y}
            r="4"
            className="sun-arc-anchor"
          />

          {/* Live Sun (or Twilight / Noon preview) indicator */}
          {daylight.phase === 'day' || daylight.phase === 'preview' ? (
            <g>
              <circle
                cx={sunPoint.x}
                cy={sunPoint.y}
                r="13"
                className="sun-arc-sun-halo"
              />
              <circle
                cx={sunPoint.x}
                cy={sunPoint.y}
                r="6.5"
                className="sun-arc-sun-core"
              />
            </g>
          ) : (
            <g>
              <circle
                cx={sunPoint.x}
                cy={sunPoint.y}
                r="6"
                className="sun-arc-night-dot"
              />
            </g>
          )}

          {/* Horizon clock labels */}
          <text
            x={ARC_START_X}
            y={ARC_HORIZON_Y + 22}
            textAnchor="start"
            className="sun-arc-clock-label"
          >
            {sunrise}
          </text>
          <text
            x={ARC_CONTROL_X}
            y={ARC_HORIZON_Y + 22}
            textAnchor="middle"
            className="sun-arc-clock-sublabel"
          >
            Noon {daylight.solarNoonLabel}
          </text>
          <text
            x={ARC_END_X}
            y={ARC_HORIZON_Y + 22}
            textAnchor="end"
            className="sun-arc-clock-label"
          >
            {sunset}
          </text>
        </svg>
      </div>

      <div className="sun-arc-details" aria-label="Golden hour and solar details">
        <div className="sun-arc-detail-item">
          <span className="sun-arc-detail-label">
            <Sunrise size={13} aria-hidden="true" />
            <span>Morning Golden Hour</span>
          </span>
          <span className="sun-arc-detail-value">
            {daylight.morningGoldenLabel}
          </span>
        </div>

        <div className="sun-arc-detail-item">
          <span className="sun-arc-detail-label">
            <Sunset size={13} aria-hidden="true" />
            <span>Evening Golden Hour</span>
          </span>
          <span className="sun-arc-detail-value">
            {daylight.eveningGoldenLabel}
          </span>
        </div>

        <div className="sun-arc-detail-item">
          <span className="sun-arc-detail-label">
            <Sun size={13} aria-hidden="true" />
            <span>Progress</span>
          </span>
          <span className="sun-arc-detail-value">{daylight.statusSubtext}</span>
        </div>
      </div>
    </article>
  );
}

export function WeatherInsightsRow({
  hourly,
  dayLabel,
  isToday,
  sunrise,
  sunset,
  timeZoneId,
  utcOffsetSeconds,
  unit,
}: WeatherInsightsRowProps) {
  const currentCityHour24 =
    isToday && hourly[0]?.isCurrentHour ? hourly[0].hour24 : null;

  return (
    <section
      className="insights-grid"
      aria-label="24-hour temperature curve and daylight sun arc"
    >
      <TempCurveCard
        hourly={hourly}
        dayLabel={dayLabel}
        isToday={isToday}
        unit={unit}
      />
      <DaylightSunArcCard
        sunrise={sunrise}
        sunset={sunset}
        isToday={isToday}
        currentCityHour24={currentCityHour24}
        timeZoneId={timeZoneId}
        utcOffsetSeconds={utcOffsetSeconds}
      />
    </section>
  );
}
