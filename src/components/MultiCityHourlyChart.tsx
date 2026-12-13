import { useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { TemperatureUnit } from '../data/sampleWeather';
import {
  convertTempValue,
  formatSignedDelta,
  type CompareChartMetric,
  type ComparedCitySnapshot,
} from '../data/multiCityCompare';

interface MultiCityHourlyChartProps {
  cities: ComparedCitySnapshot[];
  baselineCityId: string;
  diffMode: boolean;
  unit: TemperatureUnit;
}

const CHART_WIDTH = 720;
const CHART_HEIGHT = 236;
const PAD_LEFT = 46;
const PAD_RIGHT = 20;
const PAD_TOP = 24;
const PAD_BOTTOM = 34;

interface Point2D {
  x: number;
  y: number;
}

function buildSmoothPath(points: Point2D[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  if (points.length === 2) {
    return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)} L ${points[1].x.toFixed(1)} ${points[1].y.toFixed(1)}`;
  }

  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function readHourlyMetric(
  city: ComparedCitySnapshot,
  hourIdx: number,
  metric: CompareChartMetric,
  unit: TemperatureUnit
): number {
  const pt = city.hourly24[hourIdx] ?? city.hourly24[0];
  if (!pt) return 0;
  switch (metric) {
    case 'temp':
      return Math.round(convertTempValue(pt.tempC, unit) * 10) / 10;
    case 'precip':
      return pt.precipProbPct;
    case 'wind':
      return unit === 'F' ? Math.round(pt.windKmh * 0.621371) : pt.windKmh;
    case 'uv':
      return pt.uvIndex;
  }
}

function formatMetricValue(
  value: number,
  metric: CompareChartMetric,
  unit: TemperatureUnit
): string {
  switch (metric) {
    case 'temp':
      return `${Math.round(value)}°${unit}`;
    case 'precip':
      return `${Math.round(value)}%`;
    case 'wind':
      return `${Math.round(value)} ${unit === 'F' ? 'mph' : 'km/h'}`;
    case 'uv':
      return value.toFixed(1);
  }
}

function formatMetricAxisTick(
  value: number,
  metric: CompareChartMetric,
  unit: TemperatureUnit
): string {
  switch (metric) {
    case 'temp':
      return `${Math.round(value)}°${unit}`;
    case 'precip':
      return `${Math.round(value)}%`;
    case 'wind':
      return `${Math.round(value)}`;
    case 'uv':
      return `${Math.round(value)}`;
  }
}

export function MultiCityHourlyChart({
  cities,
  baselineCityId,
  diffMode,
  unit,
}: MultiCityHourlyChartProps) {
  const [metric, setMetric] = useState<CompareChartMetric>('temp');
  const [selectedHour, setSelectedHour] = useState<number>(0);
  const [hiddenCityIds, setHiddenCityIds] = useState<string[]>([]);

  const hourCount = useMemo(() => {
    let maxLen = 0;
    for (const c of cities) {
      if (c.hourly24.length > maxLen) {
        maxLen = c.hourly24.length;
      }
    }
    return Math.max(1, maxLen);
  }, [cities]);

  const safeHour = Math.min(selectedHour, hourCount - 1);

  const visibleCityIndices = useMemo(() => {
    const indices = cities
      .map((city, idx) => ({ city, idx }))
      .filter(({ city }) => !hiddenCityIds.includes(city.id))
      .map(({ idx }) => idx);
    return indices.length > 0 ? indices : cities.map((_, idx) => idx);
  }, [cities, hiddenCityIds]);

  const toggleCityVisibility = (cityId: string) => {
    setHiddenCityIds((prev) => {
      if (prev.includes(cityId)) {
        return prev.filter((id) => id !== cityId);
      }
      const remaining = cities.filter(
        (c) => c.id !== cityId && !prev.includes(c.id)
      );
      if (remaining.length === 0) {
        return prev;
      }
      return [...prev, cityId];
    });
  };

  const plotW = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
  const plotH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

  const chartModel = useMemo(() => {
    let minVal = Infinity;
    let maxVal = -Infinity;

    for (const idx of visibleCityIndices) {
      const city = cities[idx];
      if (!city) continue;
      for (let h = 0; h < city.hourly24.length; h += 1) {
        const val = readHourlyMetric(city, h, metric, unit);
        if (val < minVal) minVal = val;
        if (val > maxVal) maxVal = val;
      }
    }

    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
      minVal = 0;
      maxVal = 10;
    }

    if (metric === 'precip') {
      minVal = 0;
      maxVal = Math.max(40, Math.ceil(maxVal / 20) * 20);
      if (maxVal > 100) maxVal = 100;
    } else if (metric === 'uv') {
      minVal = 0;
      maxVal = Math.max(4, Math.ceil(maxVal + 1));
    } else if (metric === 'wind') {
      minVal = 0;
      maxVal = Math.max(15, Math.ceil((maxVal + 4) / 5) * 5);
    } else {
      const span = Math.max(4, maxVal - minVal);
      const pad = Math.max(1.5, span * 0.14);
      minVal = Math.floor(minVal - pad);
      maxVal = Math.ceil(maxVal + pad);
    }

    const range = Math.max(1, maxVal - minVal);
    const xFor = (h: number) =>
      hourCount <= 1
        ? PAD_LEFT + plotW / 2
        : PAD_LEFT + (h / (hourCount - 1)) * plotW;
    const yFor = (val: number) =>
      PAD_TOP + (1 - (val - minVal) / range) * plotH;

    const series = visibleCityIndices
      .map((cityIdx) => {
        const city = cities[cityIdx];
        if (!city || city.hourly24.length === 0) return null;
        const points: Point2D[] = city.hourly24.map((_, h) => ({
          x: xFor(h),
          y: yFor(readHourlyMetric(city, h, metric, unit)),
        }));
        return {
          city,
          cityIdx,
          points,
          pathD: buildSmoothPath(points),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    const midVal = minVal + range / 2;
    const yTicks = [
      { value: maxVal, y: yFor(maxVal) },
      { value: midVal, y: yFor(midVal) },
      { value: minVal, y: yFor(minVal) },
    ];

    const xTickIndices: number[] = [];
    for (let h = 0; h < hourCount; h += 4) {
      xTickIndices.push(h);
    }
    if (xTickIndices[xTickIndices.length - 1] !== hourCount - 1) {
      xTickIndices.push(hourCount - 1);
    }

    return {
      series,
      yTicks,
      xTickIndices,
      xFor,
    };
  }, [cities, visibleCityIndices, metric, unit, hourCount, plotW, plotH]);

  const baselineCity =
    cities.find((c) => c.id === baselineCityId) ?? cities[0] ?? null;
  const baselineValAtHour = baselineCity
    ? readHourlyMetric(baselineCity, safeHour, metric, unit)
    : null;

  const handleSvgPointer = (event: MouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * CHART_WIDTH;
    const clamped = Math.max(PAD_LEFT, Math.min(CHART_WIDTH - PAD_RIGHT, svgX));
    const ratio = (clamped - PAD_LEFT) / plotW;
    const nextIdx = Math.round(ratio * (hourCount - 1));
    setSelectedHour(Math.max(0, Math.min(hourCount - 1, nextIdx)));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      setSelectedHour((prev) => Math.min(hourCount - 1, prev + 1));
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setSelectedHour((prev) => Math.max(0, prev - 1));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setSelectedHour(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setSelectedHour(hourCount - 1);
    }
  };

  const metricTabs: Array<{ id: CompareChartMetric; label: string }> = [
    { id: 'temp', label: `Temperature (°${unit})` },
    { id: 'precip', label: 'Rain Chance (%)' },
    { id: 'wind', label: `Wind (${unit === 'F' ? 'mph' : 'km/h'})` },
    { id: 'uv', label: 'UV Index' },
  ];

  const offsetHeading =
    safeHour === 0 ? 'Current Hour (Now)' : `In +${safeHour} ${safeHour === 1 ? 'hour' : 'hours'}`;

  return (
    <div className="compare-chart-panel">
      <div className="compare-chart-controls">
        <div
          className="compare-metric-switcher"
          role="tablist"
          aria-label="Select 24-hour chart metric"
        >
          {metricTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={metric === tab.id}
              onClick={() => setMetric(tab.id)}
              className={
                metric === tab.id
                  ? 'compare-metric-btn compare-metric-btn--active'
                  : 'compare-metric-btn'
              }
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="compare-legend-list" aria-label="Toggle city curves">
          {cities.map((city, idx) => {
            const isHidden = hiddenCityIds.includes(city.id);
            return (
              <button
                key={city.id}
                type="button"
                aria-pressed={!isHidden}
                onClick={() => toggleCityVisibility(city.id)}
                className={
                  isHidden
                    ? 'compare-legend-btn compare-legend-btn--muted'
                    : 'compare-legend-btn'
                }
                title={
                  isHidden
                    ? `Show ${city.name} on chart`
                    : `Hide ${city.name} on chart`
                }
              >
                <span
                  className={`compare-series-swatch compare-series-bg-${idx % 5}`}
                  aria-hidden="true"
                />
                <span>{city.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="compare-chart-inspector" aria-live="polite">
        <span className="compare-chart-inspector-time">{offsetHeading}</span>
        <div className="compare-chart-inspector-values">
          {chartModel.series.map(({ city, cityIdx }) => {
            const val = readHourlyMetric(city, safeHour, metric, unit);
            const pt = city.hourly24[safeHour];
            const isBase = baselineCity?.id === city.id;
            const deltaText =
              diffMode && !isBase && baselineValAtHour !== null
                ? formatSignedDelta(
                    val - baselineValAtHour,
                    metric === 'temp'
                      ? '°'
                      : metric === 'precip'
                        ? '%'
                        : metric === 'wind'
                          ? unit === 'F'
                            ? ' mph'
                            : ' km/h'
                          : '',
                    metric === 'uv' ? 1 : 0
                  )
                : null;

            return (
              <span key={city.id} className="compare-inspector-item">
                <span
                  className={`compare-series-swatch compare-series-bg-${cityIdx % 5}`}
                  aria-hidden="true"
                />
                <span className="compare-inspector-city">{city.name}</span>
                <strong className="compare-inspector-val">
                  {formatMetricValue(val, metric, unit)}
                </strong>
                {pt && (
                  <span className="compare-inspector-clock">({pt.timeLabel})</span>
                )}
                {deltaText && (
                  <span className="compare-delta-inline">{deltaText}</span>
                )}
              </span>
            );
          })}
        </div>
      </div>

      <div
        className="compare-svg-frame"
        tabIndex={0}
        role="slider"
        aria-label="24-hour multi-city comparison scrubber. Use left and right arrow keys to inspect hours."
        aria-valuemin={0}
        aria-valuemax={hourCount - 1}
        aria-valuenow={safeHour}
        aria-valuetext={offsetHeading}
        onKeyDown={handleKeyDown}
      >
        <svg
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          className="compare-svg"
          onMouseMove={handleSvgPointer}
          onClick={handleSvgPointer}
        >
          {chartModel.yTicks.map((tick, tIdx) => (
            <g key={tIdx}>
              <line
                x1={PAD_LEFT}
                y1={tick.y}
                x2={CHART_WIDTH - PAD_RIGHT}
                y2={tick.y}
                className="compare-grid-line"
              />
              <text
                x={PAD_LEFT - 8}
                y={tick.y + 4}
                textAnchor="end"
                className="compare-axis-label"
              >
                {formatMetricAxisTick(tick.value, metric, unit)}
              </text>
            </g>
          ))}

          {/* Active hour vertical guide */}
          <line
            x1={chartModel.xFor(safeHour)}
            y1={PAD_TOP - 4}
            x2={chartModel.xFor(safeHour)}
            y2={CHART_HEIGHT - PAD_BOTTOM}
            className="compare-scrubber-line"
          />

          {/* City curves */}
          {chartModel.series.map(({ city, cityIdx, pathD }) => (
            <path
              key={city.id}
              d={pathD}
              fill="none"
              className={`compare-curve-path compare-series-stroke-${cityIdx % 5}`}
            />
          ))}

          {/* Active dots at scrubbed hour */}
          {chartModel.series.map(({ city, cityIdx, points }) => {
            const pt = points[safeHour];
            if (!pt) return null;
            return (
              <circle
                key={`${city.id}-dot`}
                cx={pt.x}
                cy={pt.y}
                r={5}
                className={`compare-curve-dot compare-series-fill-${cityIdx % 5}`}
              />
            );
          })}

          {/* X-axis offset labels */}
          {chartModel.xTickIndices.map((h) => (
            <text
              key={h}
              x={chartModel.xFor(h)}
              y={CHART_HEIGHT - 10}
              textAnchor={
                h === 0 ? 'start' : h === hourCount - 1 ? 'end' : 'middle'
              }
              className={
                h === safeHour
                  ? 'compare-axis-label compare-axis-label--active'
                  : 'compare-axis-label'
              }
            >
              {h === 0 ? 'Now' : `+${h}h`}
            </text>
          ))}
        </svg>
      </div>

      <p className="compare-chart-footnote">
        Hover, tap, or use arrow keys to compare all pinned cities hour-by-hour from now through +23h. Click city names above to isolate specific curves.
      </p>
    </div>
  );
}
