import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Bell,
  BellRing,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Footprints,
  History,
  ImageDown,
  Navigation,
  RefreshCw,
  Share2,
  Shirt,
  Star,
  Umbrella,
  X,
} from 'lucide-react';
import type {
  CityWeather,
  DailyForecast,
  HourlyForecastPoint,
  TemperatureUnit,
} from '../data/sampleWeather';
import { formatTemp, formatWind } from '../data/sampleWeather';
import {
  computeTodayReadiness,
  type ReadinessId,
} from '../data/readinessAdvisor';
import type { AirQualityData } from '../services/weatherApi';
import type { ClimateContextData } from '../services/intelligenceApi';
import type { EvaluatedWatchlistRule } from '../data/watchlistAlerts';
import { PWAInstallButton } from './PWAInstallButton';

interface CurrentWeatherCardProps {
  cityData: CityWeather;
  activeDay: DailyForecast;
  hourlyForecast: HourlyForecastPoint[];
  airQuality: AirQualityData | null;
  climateContext?: ClimateContextData | null;
  climateLoading?: boolean;
  isToday: boolean;
  unit: TemperatureUnit;
  onResetToToday: () => void;
  onRefresh?: () => void;
  onShareLink?: () => Promise<boolean> | boolean | void;
  onExportCard?: () => void;
  onOpenAlerts?: () => void;
  triggeredAlertsCount?: number;
  triggeredAlerts?: EvaluatedWatchlistRule[];
  onPlanTrip?: () => void;
  onOpenCompare?: () => void;
  isCitySaved?: boolean;
  onToggleSaveCity?: () => void;
  isRefreshing?: boolean;
}

function formatUpdatedClock(isoUtc: string | undefined): string | null {
  if (!isoUtc) return null;
  const parsed = Date.parse(isoUtc);
  if (Number.isNaN(parsed)) return null;
  try {
    return new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(parsed));
  } catch {
    return null;
  }
}

function formatClimateHeadline(
  climate: ClimateContextData,
  unit: TemperatureUnit
): string {
  const deltaVal =
    unit === 'F'
      ? Math.round(climate.deltaC * 1.8 * 10) / 10
      : climate.deltaC;
  const sign = deltaVal > 0 ? '+' : '';
  const unitLabel = unit === 'F' ? '°F' : '°C';

  if (Math.abs(climate.deltaC) <= 0.5) {
    return `${climate.rankNote} (10-yr norm ${formatTemp(climate.normalMeanC, unit)})`;
  }
  const direction = deltaVal > 0 ? 'warmer' : 'cooler';
  return `${sign}${deltaVal.toFixed(1)}${unitLabel} ${direction} than the ${climate.yearsSampled}-year average · ${climate.rankNote}`;
}

function renderReadinessIcon(id: ReadinessId) {
  switch (id) {
    case 'run':
      return <Footprints size={15} aria-hidden="true" />;
    case 'commute':
      return <Umbrella size={15} aria-hidden="true" />;
    case 'laundry':
      return <Shirt size={15} aria-hidden="true" />;
    case 'golden-hour':
      return <Camera size={15} aria-hidden="true" />;
  }
}

export function CurrentWeatherCard({
  cityData,
  activeDay,
  hourlyForecast,
  airQuality,
  climateContext = null,
  climateLoading = false,
  isToday,
  unit,
  onResetToToday,
  onRefresh,
  onShareLink,
  onExportCard,
  onOpenAlerts,
  triggeredAlertsCount = 0,
  triggeredAlerts = [],
  onPlanTrip,
  onOpenCompare,
  isCitySaved = false,
  onToggleSaveCity,
  isRefreshing = false,
}: CurrentWeatherCardProps) {
  const [linkCopied, setLinkCopied] = useState(false);
  const [showClimateRange, setShowClimateRange] = useState(false);
  const [inspectedBarKey, setInspectedBarKey] = useState<string | null>(null);
  const [dismissedNoticeSig, setDismissedNoticeSig] = useState<string | null>(
    null
  );
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setShowClimateRange(false);
    setInspectedBarKey(null);
  }, [cityData.id, activeDay.id]);

  const triggeredNoticeSig = useMemo(
    () =>
      triggeredAlerts
        .map((item) => `${item.cityId}:${item.rule.id}:${item.rule.threshold}`)
        .join('|'),
    [triggeredAlerts]
  );

  const showQuietAlertNotice =
    triggeredAlerts.length > 0 && dismissedNoticeSig !== triggeredNoticeSig;

  const climateChart = useMemo(() => {
    if (!climateContext?.yearlySeries || climateContext.yearlySeries.length === 0) {
      return null;
    }
    const bars = [
      ...climateContext.yearlySeries.map((pt) => ({
        key: String(pt.year),
        shortLabel: `'${String(pt.year).slice(-2)}`,
        fullLabel: String(pt.year),
        meanC: pt.meanC,
        highC: pt.highC,
        lowC: pt.lowC,
        isToday: false,
      })),
      {
        key: 'today',
        shortLabel: isToday ? 'Now' : activeDay.dayShort.slice(0, 3),
        fullLabel: isToday ? 'Today' : `${activeDay.dayShort}, ${activeDay.dateLabel}`,
        meanC: climateContext.todayMeanC,
        highC: activeDay.tempMaxC,
        lowC: activeDay.tempMinC,
        isToday: true,
      },
    ];

    const values = [
      ...bars.map((b) => b.meanC),
      climateContext.normalMeanC,
    ];
    const minVal = Math.min(...values) - 1.5;
    const maxVal = Math.max(...values) + 1.5;
    const span = Math.max(2, maxVal - minVal);

    return { bars, minVal, maxVal, span };
  }, [climateContext, isToday, activeDay.dayShort, activeDay.dateLabel, activeDay.tempMaxC, activeDay.tempMinC]);

  const inspectedBar = useMemo(() => {
    if (!climateChart) return null;
    if (inspectedBarKey) {
      const match = climateChart.bars.find((b) => b.key === inspectedBarKey);
      if (match) return match;
    }
    return climateChart.bars[climateChart.bars.length - 1] ?? null;
  }, [climateChart, inspectedBarKey]);

  const locationLabel = [cityData.region, cityData.country]
    .filter(Boolean)
    .join(', ');
  const updatedLabel = formatUpdatedClock(cityData.fetchedAtUtc);

  const readinessItems = useMemo(
    () =>
      computeTodayReadiness({
        activeDay,
        hourly: hourlyForecast,
        sunrise: cityData.sunrise,
        sunset: cityData.sunset,
        airQuality: isToday ? airQuality : null,
        unit,
      }),
    [
      activeDay,
      hourlyForecast,
      cityData.sunrise,
      cityData.sunset,
      isToday,
      airQuality,
      unit,
    ]
  );

  async function handleShareClick() {
    if (!onShareLink) return;
    const ok = await onShareLink();
    if (ok !== false) {
      setLinkCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setLinkCopied(false);
      }, 2200);
    }
  }

  return (
    <section
      className="current-weather weather-reveal"
      aria-labelledby="current-city-heading"
    >
      {showQuietAlertNotice && triggeredAlerts[0] && (
        <div
          className="card-watchlist-notice"
          role="status"
          aria-live="polite"
        >
          <div className="card-watchlist-notice-copy">
            <AlertTriangle
              size={14}
              className="card-watchlist-notice-icon"
              aria-hidden="true"
            />
            <span>
              <strong>Watchlist Alert:</strong> {triggeredAlerts[0].cityName}{' '}
              {triggeredAlerts[0].ruleLabel} ({triggeredAlerts[0].currentDisplay})
              {triggeredAlerts.length > 1
                ? ` · +${triggeredAlerts.length - 1} more`
                : ''}
            </span>
          </div>
          <div className="card-watchlist-notice-actions">
            {onOpenAlerts && (
              <button
                type="button"
                className="card-watchlist-notice-link"
                onClick={onOpenAlerts}
              >
                View Alerts
              </button>
            )}
            <button
              type="button"
              className="card-watchlist-notice-dismiss"
              onClick={() => setDismissedNoticeSig(triggeredNoticeSig)}
              aria-label="Dismiss watchlist alert notice"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      <div className="current-weather-header">
        <div className="current-location-group">
          <div className="current-city-title-row">
            <h1 id="current-city-heading" className="city-name">
              {cityData.city}
            </h1>
            {onToggleSaveCity && (
              <button
                type="button"
                className={
                  isCitySaved
                    ? 'save-city-btn save-city-btn--saved'
                    : 'save-city-btn'
                }
                onClick={onToggleSaveCity}
                aria-pressed={isCitySaved}
                aria-label={
                  isCitySaved
                    ? `Remove ${cityData.city} from saved cities`
                    : `Save ${cityData.city} to favourite cities`
                }
                title={
                  isCitySaved
                    ? `${cityData.city} is saved — click to remove`
                    : `Save ${cityData.city} for one-click access`
                }
              >
                <Star
                  size={15}
                  aria-hidden="true"
                  fill={isCitySaved ? 'currentColor' : 'none'}
                />
                <span>{isCitySaved ? 'Saved' : 'Save city'}</span>
              </button>
            )}
          </div>
          <p className="current-meta">
            {locationLabel && (
              <>
                <span>{locationLabel}</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span>
              {activeDay.dayFull}, {activeDay.dateLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {isToday
                ? cityData.source === 'live'
                  ? 'Live Conditions'
                  : 'Current Conditions'
                : 'Forecast Preview'}
            </span>
            {updatedLabel && isToday && (
              <>
                <span aria-hidden="true">·</span>
                <span className="current-updated-time">
                  Updated {updatedLabel}
                </span>
              </>
            )}
          </p>
        </div>

        <div className="current-header-actions">
          {!isToday && (
            <button
              type="button"
              className="back-to-today-btn"
              onClick={onResetToToday}
            >
              Back to Today
            </button>
          )}
          {onShareLink && (
            <button
              type="button"
              className={
                linkCopied
                  ? 'inline-action-btn inline-action-btn--copied'
                  : 'inline-action-btn'
              }
              onClick={() => void handleShareClick()}
              aria-label={`Copy shareable weather link for ${cityData.city}`}
              title={`Copy shareable weather link for ${cityData.city}`}
            >
              {linkCopied ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                <Share2 size={14} aria-hidden="true" />
              )}
              <span>{linkCopied ? 'Link Copied' : 'Share'}</span>
            </button>
          )}
          {onExportCard && (
            <button
              type="button"
              className="inline-action-btn"
              onClick={onExportCard}
              aria-label={`Export PNG weather card for ${cityData.city}`}
              title="Preview and download a shareable PNG weather card"
            >
              <ImageDown size={14} aria-hidden="true" />
              <span>Export Card</span>
            </button>
          )}
          {onOpenAlerts && (
            <button
              type="button"
              className={
                triggeredAlertsCount > 0
                  ? 'inline-action-btn inline-action-btn--alert'
                  : 'inline-action-btn'
              }
              onClick={onOpenAlerts}
              aria-label="Open Personal Weather Watchlist and Threshold Alerts"
              title="Manage custom weather & AQI alerts for your watched cities"
            >
              {triggeredAlertsCount > 0 ? (
                <BellRing size={14} aria-hidden="true" />
              ) : (
                <Bell size={14} aria-hidden="true" />
              )}
              <span>
                {triggeredAlertsCount > 0
                  ? `Alerts (${triggeredAlertsCount})`
                  : 'Alerts'}
              </span>
            </button>
          )}
          <PWAInstallButton />
          {onRefresh && (
            <button
              type="button"
              className="current-refresh-btn"
              onClick={onRefresh}
              disabled={isRefreshing}
              aria-label={`Refresh live weather for ${cityData.city}`}
              title={`Refresh live weather for ${cityData.city}`}
            >
              <RefreshCw
                size={14}
                className={isRefreshing ? 'spin-icon' : undefined}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          )}
        </div>
      </div>

      <div className="current-hero">
        <div className="current-primary-reading">
          <span className="weather-icon-stage">
            <span
              className="weather-icon"
              role="img"
              aria-label={activeDay.emojiLabel}
            >
              {activeDay.emoji}
            </span>
          </span>

          <div className="current-temp-stack">
            <span className="current-temp">
              {formatTemp(activeDay.tempC, unit)}
            </span>
            <p className="weather-condition">{activeDay.condition}</p>
          </div>
        </div>

        <div className="current-hero-context">
          <p className="current-summary-note">{activeDay.summary}</p>

          {climateLoading && !climateContext && (
            <div className="climate-context-loading" aria-hidden="true">
              <span className="skeleton-block climate-context-skeleton" />
            </div>
          )}

          {climateContext && (
            <div className="climate-context-strip">
              <div className="climate-context-line">
                <History
                  size={14}
                  className={`climate-context-icon climate-context-icon--${climateContext.anomalyBand}`}
                  aria-hidden="true"
                />
                <span
                  className={`climate-context-text climate-context-text--${climateContext.anomalyBand}`}
                >
                  {formatClimateHeadline(climateContext, unit)}
                </span>
                <button
                  type="button"
                  className="climate-range-toggle"
                  onClick={() => setShowClimateRange((prev) => !prev)}
                  aria-expanded={showClimateRange}
                >
                  <span>{climateChart ? '10-yr chart' : '10-yr range'}</span>
                  {showClimateRange ? (
                    <ChevronUp size={13} aria-hidden="true" />
                  ) : (
                    <ChevronDown size={13} aria-hidden="true" />
                  )}
                </button>
              </div>

              {showClimateRange && (
                <div className="climate-range-detail">
                  {climateChart ? (
                    <div className="climate-chart-wrap">
                      <div className="climate-chart-readout">
                        <span className="climate-chart-readout-main">
                          {inspectedBar ? (
                            <>
                              <strong>{inspectedBar.fullLabel}</strong> · Avg{' '}
                              {formatTemp(inspectedBar.meanC, unit)} · High{' '}
                              {formatTemp(inspectedBar.highC, unit)} / Low{' '}
                              {formatTemp(inspectedBar.lowC, unit)}
                            </>
                          ) : (
                            <>
                              10-yr avg {formatTemp(climateContext.normalMeanC, unit)}
                            </>
                          )}
                        </span>
                        <span className="climate-chart-readout-norm">
                          10-yr norm {formatTemp(climateContext.normalMeanC, unit)} (
                          {climateContext.startYear}–{climateContext.endYear})
                        </span>
                      </div>

                      <svg
                        className="climate-chart-svg"
                        viewBox="0 0 440 104"
                        role="img"
                        aria-label={`10-year historical mean temperature comparison for this date from ${climateContext.startYear} to ${climateContext.endYear} compared with ${isToday ? 'today' : activeDay.dayFull}`}
                      >
                        {(() => {
                          const plotTop = 10;
                          const plotBottom = 78;
                          const plotHeight = plotBottom - plotTop;
                          const count = climateChart.bars.length;
                          const slotW = 424 / Math.max(1, count);
                          const barW = Math.min(26, slotW - 8);
                          const normY =
                            plotBottom -
                            ((climateContext.normalMeanC - climateChart.minVal) /
                              climateChart.span) *
                              plotHeight;

                          return (
                            <>
                              <line
                                x1={8}
                                x2={432}
                                y1={normY}
                                y2={normY}
                                className="climate-chart-norm-line"
                                strokeDasharray="4 3"
                              />
                              {climateChart.bars.map((bar, idx) => {
                                const x = 8 + idx * slotW + (slotW - barW) / 2;
                                const h = Math.max(
                                  6,
                                  ((bar.meanC - climateChart.minVal) /
                                    climateChart.span) *
                                    plotHeight
                                );
                                const y = plotBottom - h;
                                const isActive =
                                  inspectedBar?.key === bar.key;
                                return (
                                  <g
                                    key={bar.key}
                                    className="climate-chart-bar-group"
                                    tabIndex={0}
                                    role="button"
                                    aria-label={`${bar.fullLabel}: average ${formatTemp(bar.meanC, unit)}, high ${formatTemp(bar.highC, unit)}, low ${formatTemp(bar.lowC, unit)}`}
                                    onMouseEnter={() => setInspectedBarKey(bar.key)}
                                    onFocus={() => setInspectedBarKey(bar.key)}
                                    onClick={() => setInspectedBarKey(bar.key)}
                                  >
                                    <rect
                                      x={x - 3}
                                      y={plotTop}
                                      width={barW + 6}
                                      height={plotHeight + 22}
                                      fill="transparent"
                                    />
                                    <rect
                                      x={x}
                                      y={y}
                                      width={barW}
                                      height={h}
                                      rx={4}
                                      className={[
                                        'climate-chart-bar',
                                        bar.isToday
                                          ? `climate-chart-bar--today climate-chart-bar--${climateContext.anomalyBand}`
                                          : 'climate-chart-bar--history',
                                        isActive
                                          ? 'climate-chart-bar--active'
                                          : '',
                                      ]
                                        .filter(Boolean)
                                        .join(' ')}
                                    />
                                    <text
                                      x={x + barW / 2}
                                      y={95}
                                      textAnchor="middle"
                                      className={
                                        bar.isToday || isActive
                                          ? 'climate-chart-label climate-chart-label--active'
                                          : 'climate-chart-label'
                                      }
                                    >
                                      {bar.shortLabel}
                                    </text>
                                  </g>
                                );
                              })}
                            </>
                          );
                        })()}
                      </svg>

                      <div className="climate-range-labels">
                        <span>
                          10-yr record low {formatTemp(climateContext.recordLowC, unit)}
                        </span>
                        <span>
                          10-yr record high {formatTemp(climateContext.recordHighC, unit)}
                        </span>
                      </div>
                      {climateContext.practicalTip && (
                        <p className="climate-practical-tip">
                          {climateContext.practicalTip}
                        </p>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="climate-range-labels">
                        <span>
                          10-yr low {formatTemp(climateContext.recordLowC, unit)}
                        </span>
                        <span>
                          Normal avg {formatTemp(climateContext.normalMeanC, unit)}{' '}
                          ({climateContext.startYear}–{climateContext.endYear})
                        </span>
                        <span>
                          10-yr high {formatTemp(climateContext.recordHighC, unit)}
                        </span>
                      </div>
                      <div className="climate-range-track" aria-hidden="true">
                        <span
                          className="climate-range-norm-tick"
                          style={{
                            left: `${Math.max(
                              4,
                              Math.min(
                                96,
                                Math.round(
                                  ((climateContext.normalMeanC -
                                    climateContext.recordLowC) /
                                    Math.max(
                                      1,
                                      climateContext.recordHighC -
                                        climateContext.recordLowC
                                    )) *
                                    100
                                )
                              )
                            )}%`,
                          }}
                        />
                        <span
                          className={`climate-range-today-marker climate-range-today-marker--${climateContext.anomalyBand}`}
                          style={{ left: `${climateContext.percentilePosition}%` }}
                        />
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <hr className="current-divider" />

      <div className="metrics-with-action">
        <div className="current-metrics" aria-label="Weather details">
          <div className="metric-item">
            <span className="metric-label">Wind Speed</span>
            <span className="metric-value wind-speed">
              {formatWind(activeDay.windKmh, unit)}
            </span>
          </div>

          <div className="metric-item">
            <span className="metric-label">Humidity</span>
            <span className="metric-value humidity">
              {activeDay.humidityPct}%
            </span>
          </div>

          <div className="metric-item">
            <span className="metric-label">Feels Like</span>
            <span className="metric-value feels-like">
              {formatTemp(activeDay.feelsLikeC, unit)}
            </span>
          </div>

          <div className="metric-item">
            <span className="metric-label">High / Low</span>
            <span className="metric-value temp-range">
              {formatTemp(activeDay.tempMaxC, unit)} /{' '}
              {formatTemp(activeDay.tempMinC, unit)}
            </span>
          </div>

          <div className="metric-item">
            <span className="metric-label">Sunrise</span>
            <span className="metric-value sunrise-time">{cityData.sunrise}</span>
          </div>

          <div className="metric-item">
            <span className="metric-label">Sunset</span>
            <span className="metric-value sunset-time">{cityData.sunset}</span>
          </div>
        </div>

        {(onPlanTrip || onOpenCompare) && (
          <div className="metrics-action-slot">
            {onPlanTrip && (
              <button
                type="button"
                className="card-compare-launch-btn card-trip-launch-btn"
                onClick={onPlanTrip}
                aria-label={`Plan a trip to ${cityData.city} in Route Planner`}
                title={`Plan a route from your current location to ${cityData.city}`}
              >
                <Navigation size={15} aria-hidden="true" />
                <span>Plan Trip</span>
                <ChevronRight
                  size={14}
                  className="card-compare-chevron"
                  aria-hidden="true"
                />
              </button>
            )}
            {onOpenCompare && (
              <button
                type="button"
                className="card-compare-launch-btn"
                onClick={onOpenCompare}
                aria-label="Open Multi-City Comparison view"
                title="Compare weather and air quality across multiple cities"
              >
                <ArrowLeftRight size={15} aria-hidden="true" />
                <span>Compare Cities</span>
                <ChevronRight
                  size={14}
                  className="card-compare-chevron"
                  aria-hidden="true"
                />
              </button>
            )}
          </div>
        )}
      </div>

      <hr className="current-divider" />

      <div
        className="readiness-block"
        aria-labelledby="today-readiness-heading"
      >
        <div className="readiness-header">
          <h2 id="today-readiness-heading" className="readiness-heading">
            {isToday ? "Today's Readiness" : `${activeDay.dayFull}'s Readiness`}
          </h2>
          <span className="readiness-subnote">
            Activity windows from hourly forecast{isToday && airQuality ? ' & AQI' : ''}
          </span>
        </div>

        <div className="readiness-grid" role="list">
          {readinessItems.map((item) => (
            <div key={item.id} className="readiness-item" role="listitem">
              <div className="readiness-item-top">
                <span className="readiness-title-group">
                  <span className="readiness-icon">
                    {renderReadinessIcon(item.id)}
                  </span>
                  <span className="readiness-title">{item.title}</span>
                </span>
                <span
                  className={`readiness-status readiness-status--${item.status}`}
                >
                  {item.statusLabel}
                </span>
              </div>
              <span className="readiness-window">{item.bestWindow}</span>
              <p className="readiness-guidance">{item.guidance}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}


