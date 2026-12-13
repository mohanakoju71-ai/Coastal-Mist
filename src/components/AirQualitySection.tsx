import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ImageDown,
  Maximize2,
  Minimize2,
  RotateCw,
  Share2,
} from 'lucide-react';
import {
  AIR_QUALITY_LEVELS,
  formatPollutantCode,
  getAirQualityLevel,
} from '../data/airQualityLevels';
import type { AirQualityData } from '../services/weatherApi';
import type { AqiLoadStatus } from './AirQualitySummaryCard';
import { PWAInstallButton } from './PWAInstallButton';

interface AirQualitySectionProps {
  city: string;
  region: string;
  country: string;
  coordinates: {
    lat: number;
    lng: number;
  };
  data: AirQualityData | null;
  status: AqiLoadStatus;
  errorMessage: string | null;
  onRetry: () => void;
  onShareLink?: () => Promise<boolean> | boolean | void;
  onExportCard?: () => void;
  onOpenCompare?: () => void;
}

type AqiMapZoom = 11 | 7;

interface PollutantMetricItem {
  id: string;
  label: string;
  value: number | null;
  unit: string;
}

export function AirQualitySection({
  city,
  region,
  country,
  coordinates,
  data,
  status,
  errorMessage,
  onRetry,
  onShareLink,
  onExportCard,
  onOpenCompare,
}: AirQualitySectionProps) {
  const [isGuideExpanded, setIsGuideExpanded] = useState<boolean>(false);
  const [mapZoom, setMapZoom] = useState<AqiMapZoom>(11);
  const [isMapFullscreen, setIsMapFullscreen] = useState<boolean>(false);
  const [linkCopied, setLinkCopied] = useState<boolean>(false);

  const hourlyScrollRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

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

  useEffect(() => {
    if (!isMapFullscreen) {
      return;
    }

    document.body.classList.add('map-fullscreen-open');

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsMapFullscreen(false);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.classList.remove('map-fullscreen-open');
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMapFullscreen]);

  function scrollHourlyRow(direction: -1 | 1) {
    const container = hourlyScrollRef.current;
    if (!container) {
      return;
    }
    const offset = Math.max(container.clientWidth * 0.72, 240);
    container.scrollBy({
      left: direction * offset,
      behavior: 'smooth',
    });
  }

  const locationSubtitle = [region, country].filter(Boolean).join(', ');
  const activeLevel = data ? getAirQualityLevel(data.aqi) : null;
  const dominantLabel = formatPollutantCode(data?.station?.dominantPollutant);

  const pollutantMetrics: PollutantMetricItem[] = data
    ? [
        { id: 'pm25', label: 'PM2.5', value: data.pollutants.pm25, unit: 'µg/m³' },
        { id: 'pm10', label: 'PM10', value: data.pollutants.pm10, unit: 'µg/m³' },
        { id: 'o3', label: 'O₃ Ozone', value: data.pollutants.o3, unit: 'µg/m³' },
        { id: 'no2', label: 'NO₂', value: data.pollutants.no2, unit: 'µg/m³' },
        { id: 'so2', label: 'SO₂', value: data.pollutants.so2, unit: 'µg/m³' },
        { id: 'co', label: 'CO', value: data.pollutants.co, unit: 'µg/m³' },
        { id: 'uv', label: 'UV Index', value: data.pollutants.uvIndex, unit: '' },
      ]
    : [];

  const aqicnMapUrl = `https://aqicn.org/maplet/world/?lat=${coordinates.lat.toFixed(
    4
  )}&lng=${coordinates.lng.toFixed(4)}&zoom=${mapZoom}`;

  return (
    <section
      className="aqi-section"
      aria-labelledby="air-quality-heading"
    >
      <div className="aqi-section-header weather-reveal">
        <div className="aqi-heading-group">
          <h2 id="air-quality-heading" className="aqi-heading">
            Air Quality
          </h2>
          <p className="aqi-meta">
            <span>{city}</span>
            {locationSubtitle && (
              <>
                <span aria-hidden="true">·</span>
                <span>{locationSubtitle}</span>
              </>
            )}
            {data && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {data.source === 'waqi+open-meteo'
                    ? 'WAQI Station + Open-Meteo'
                    : 'Open-Meteo Air Quality'}
                </span>
              </>
            )}
            {data?.updatedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span className="aqi-updated-time">Updated {data.updatedAt}</span>
              </>
            )}
          </p>
        </div>

        <div className="aqi-header-actions">
          {onShareLink && (
            <button
              type="button"
              className={
                linkCopied
                  ? 'inline-action-btn inline-action-btn--copied'
                  : 'inline-action-btn'
              }
              onClick={() => void handleShareClick()}
              aria-label={`Copy shareable air quality link for ${city}`}
              title={`Copy shareable air quality link for ${city}`}
            >
              {linkCopied ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                <Share2 size={14} aria-hidden="true" />
              )}
              <span>{linkCopied ? 'Link Copied' : 'Share'}</span>
            </button>
          )}
          {data && onExportCard && (
            <button
              type="button"
              className="inline-action-btn"
              onClick={onExportCard}
              aria-label={`Export PNG air quality card for ${city}`}
              title="Preview and download a shareable PNG air quality card"
            >
              <ImageDown size={14} aria-hidden="true" />
              <span>Export Card</span>
            </button>
          )}
          <PWAInstallButton />
          <button
            type="button"
            className="aqi-guide-toggle"
            aria-expanded={isGuideExpanded}
            aria-controls="aqi-level-guide-panel"
            onClick={() => setIsGuideExpanded((open) => !open)}
          >
            <span>{isGuideExpanded ? 'Hide AQI Guide' : 'AQI Level Guide'}</span>
            {isGuideExpanded ? (
              <ChevronUp size={16} aria-hidden="true" />
            ) : (
              <ChevronDown size={16} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Main Air Quality Card */}
      <article className="aqi-card weather-reveal" aria-label={`Air quality for ${city}`}>
        {status === 'loading' && !data ? (
          <div className="aqi-skeleton" aria-busy="true" role="status">
            <span className="sr-only">Loading air quality for {city}</span>
            <div className="aqi-skeleton-top">
              <span className="skeleton-block aqi-skeleton-score" />
              <div className="aqi-skeleton-copy">
                <span className="skeleton-block aqi-skeleton-level" />
                <span className="skeleton-block aqi-skeleton-line" />
                <span className="skeleton-block aqi-skeleton-line aqi-skeleton-line--short" />
              </div>
            </div>
            <hr className="current-divider" />
            <div className="aqi-pollutants-grid">
              {Array.from({ length: 7 }).map((_, index) => (
                <div key={index} className="metric-item">
                  <span className="skeleton-block skeleton-metric-label" />
                  <span className="skeleton-block skeleton-metric-value" />
                </div>
              ))}
            </div>
          </div>
        ) : status === 'error' && !data ? (
          <div className="aqi-error-state" role="status">
            <div className="aqi-error-copy">
              <p className="aqi-error-title">Unable to load air quality data</p>
              <p className="aqi-error-detail">
                {errorMessage ||
                  'The air quality service is temporarily unavailable.'}
              </p>
            </div>
            <button
              type="button"
              className="aqi-retry-btn"
              onClick={onRetry}
            >
              <RotateCw size={15} aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : data && activeLevel ? (
          <>
            <div className="aqi-hero">
              <div
                className={`aqi-score-block aqi-band--${activeLevel.id}`}
              >
                <div className="aqi-score-row">
                  <span
                    className="aqi-score-value"
                    aria-label={`Air Quality Index ${data.aqi}`}
                  >
                    {data.aqi}
                  </span>
                  <div className="aqi-score-labels">
                    <span className="aqi-scale-caption">US AQI</span>
                    <span className="aqi-level-name">{activeLevel.level}</span>
                  </div>
                </div>

                <div className="aqi-level-bar" aria-hidden="true" />

                <p className="aqi-submeta">
                  {data.europeanAqi !== null && (
                    <span>EU AQI {data.europeanAqi}</span>
                  )}
                  {dominantLabel && (
                    <>
                      {data.europeanAqi !== null && (
                        <span aria-hidden="true">·</span>
                      )}
                      <span>Dominant: {dominantLabel}</span>
                    </>
                  )}
                  {data.station && (
                    <>
                      {(data.europeanAqi !== null || dominantLabel) && (
                        <span aria-hidden="true">·</span>
                      )}
                      {data.station.url ? (
                        <a
                          href={data.station.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="aqi-inline-link"
                        >
                          {data.station.name}
                        </a>
                      ) : (
                        <span>{data.station.name}</span>
                      )}
                    </>
                  )}
                </p>
              </div>

              <div className="aqi-guidance-grid">
                <div className="aqi-guidance-item">
                  <h3 className="aqi-guidance-heading">Health Implications</h3>
                  <p className="aqi-guidance-text">
                    {activeLevel.implications}
                  </p>
                </div>
                <div className="aqi-guidance-item">
                  <h3 className="aqi-guidance-heading">
                    Cautionary Statement (PM2.5)
                  </h3>
                  <p className="aqi-guidance-text">{activeLevel.cautionary}</p>
                </div>
              </div>
            </div>

            <hr className="current-divider" />

            {/* Pollutant Concentrations, UV Index & Compare Cities Launch */}
            <div className="metrics-with-action metrics-with-action--aqi">
              <div
                className="aqi-pollutants-grid"
                aria-label="Pollutant concentrations and UV index"
              >
                {pollutantMetrics.map((metric) => (
                  <div key={metric.id} className="metric-item">
                    <span className="metric-label">{metric.label}</span>
                    <span className="metric-value">
                      {metric.value !== null
                        ? metric.unit
                          ? `${metric.value} ${metric.unit}`
                          : String(metric.value)
                        : '—'}
                    </span>
                  </div>
                ))}
              </div>

              {onOpenCompare && (
                <div className="metrics-action-slot">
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
                </div>
              )}
            </div>

            {/* 24-Hour AQI Forecast Strip */}
            {data.hourly.length > 0 && (
              <>
                <hr className="current-divider" />
                <div className="aqi-hourly-block">
                  <div className="aqi-hourly-header">
                    <div className="aqi-hourly-heading-group">
                      <h3 className="aqi-subheading">24-Hour AQI Forecast</h3>
                      <p className="aqi-hourly-meta">
                        Hourly US AQI trend for {city}
                      </p>
                    </div>
                    <div
                      className="hourly-scroll-controls"
                      aria-label="Scroll hourly AQI forecast"
                    >
                      <button
                        type="button"
                        className="hourly-scroll-btn"
                        onClick={() => scrollHourlyRow(-1)}
                        aria-label="Scroll hourly AQI left"
                      >
                        <ChevronLeft size={18} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="hourly-scroll-btn"
                        onClick={() => scrollHourlyRow(1)}
                        aria-label="Scroll hourly AQI right"
                      >
                        <ChevronRight size={18} aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div
                    ref={hourlyScrollRef}
                    className="aqi-hourly-row"
                    role="list"
                    aria-label={`Next 24 hours AQI forecast for ${city}`}
                  >
                    {data.hourly.map((slot) => {
                      const slotLevel = getAirQualityLevel(slot.aqi);
                      return (
                        <div
                          key={slot.id}
                          role="listitem"
                          className={`aqi-hourly-card aqi-band--${slotLevel.id}${
                            slot.isCurrentHour ? ' aqi-hourly-card--now' : ''
                          }`}
                        >
                          <span className="hourly-time">{slot.timeLabel}</span>
                          <span className="aqi-hourly-value">{slot.aqi}</span>
                          <span className="aqi-hourly-band-bar" aria-hidden="true" />
                          <span className="aqi-hourly-label">
                            {slotLevel.shortLabel}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {/* Official WAQI Station Attributions (when present) */}
            {data.station && data.station.attributions.length > 0 && (
              <p className="aqi-attributions">
                <span>Monitoring data:</span>
                {data.station.attributions.map((attr, idx) => (
                  <span key={`${attr.name}-${idx}`} className="aqi-attr-item">
                    {idx > 0 && <span aria-hidden="true">·</span>}
                    {attr.url ? (
                      <a
                        href={attr.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="aqi-inline-link"
                      >
                        {attr.name}
                      </a>
                    ) : (
                      <span>{attr.name}</span>
                    )}
                  </span>
                ))}
              </p>
            )}
          </>
        ) : null}

        {/* Expandable 6-Level US EPA / WAQI Reference Scale */}
        {isGuideExpanded && (
          <div id="aqi-level-guide-panel" className="aqi-guide-panel">
            <hr className="current-divider" />
            <div className="aqi-guide-header">
              <h3 className="aqi-subheading">About the Air Quality Levels</h3>
              <p className="aqi-hourly-meta">
                US EPA / World Air Quality Index scale
                {activeLevel ? ` · Current level: ${activeLevel.level}` : ''}
              </p>
            </div>
            <div className="aqi-guide-table-wrap">
              <table className="aqi-guide-table">
                <thead>
                  <tr>
                    <th scope="col">AQI</th>
                    <th scope="col">Air Pollution Level</th>
                    <th scope="col">Health Implications</th>
                    <th scope="col">Cautionary Statement (PM2.5)</th>
                  </tr>
                </thead>
                <tbody>
                  {AIR_QUALITY_LEVELS.map((band) => {
                    const isCurrent = activeLevel?.id === band.id;
                    return (
                      <tr
                        key={band.id}
                        className={`aqi-guide-row aqi-band--${band.id}${
                          isCurrent ? ' aqi-guide-row--active' : ''
                        }`}
                        aria-current={isCurrent ? 'true' : undefined}
                      >
                        <td className="aqi-guide-range">{band.rangeLabel}</td>
                        <td className="aqi-guide-level">
                          <span
                            className="aqi-guide-swatch"
                            aria-hidden="true"
                          />
                          <span>{band.level}</span>
                        </td>
                        <td>{band.implications}</td>
                        <td>{band.cautionary}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </article>

      {/* Embedded Real-Time Air Quality Map (aqicn.org/maplet/) */}
      <div
        className={`aqi-map-card${
          isMapFullscreen ? ' aqi-map-card--fullscreen' : ' weather-reveal'
        }`}
        role={isMapFullscreen ? 'dialog' : undefined}
        aria-modal={isMapFullscreen ? true : undefined}
        aria-label={
          isMapFullscreen ? `Full-screen air quality map for ${city}` : undefined
        }
      >
        <div className="aqi-map-header">
          <div className="aqi-map-title-group">
            <h3 className="aqi-subheading">Live Air Quality Map</h3>
            <p className="aqi-hourly-meta">
              <span>Nearby ground stations around {city}</span>
              <span aria-hidden="true">·</span>
              <span className="map-coords">
                {coordinates.lat.toFixed(3)}°, {coordinates.lng.toFixed(3)}°
              </span>
            </p>
          </div>

          <div className="aqi-map-header-actions">
            <div
              className="aqi-map-zoom-group"
              role="group"
              aria-label="Air quality map zoom view"
            >
              <button
                type="button"
                className={`aqi-map-zoom-btn${
                  mapZoom === 11 ? ' aqi-map-zoom-btn--active' : ''
                }`}
                aria-pressed={mapZoom === 11}
                onClick={() => setMapZoom(11)}
              >
                City
              </button>
              <button
                type="button"
                className={`aqi-map-zoom-btn${
                  mapZoom === 7 ? ' aqi-map-zoom-btn--active' : ''
                }`}
                aria-pressed={mapZoom === 7}
                onClick={() => setMapZoom(7)}
              >
                Region
              </button>
            </div>

            {isMapFullscreen && (
              <button
                type="button"
                className="aqi-map-exit-btn"
                onClick={() => setIsMapFullscreen(false)}
                aria-label="Exit full-screen air quality map"
              >
                <Minimize2 size={15} strokeWidth={2.15} aria-hidden="true" />
                <span>Exit</span>
              </button>
            )}
          </div>
        </div>

        <div className="aqi-map-frame">
          <button
            type="button"
            className={`aqi-map-overlay-fs-btn${
              isMapFullscreen ? ' aqi-map-overlay-fs-btn--active' : ''
            }`}
            aria-pressed={isMapFullscreen}
            aria-label={
              isMapFullscreen
                ? 'Exit full-screen air quality map'
                : 'Expand air quality map to full screen'
            }
            title={
              isMapFullscreen
                ? 'Exit full screen (Esc)'
                : 'Expand map to full screen'
            }
            onClick={() => setIsMapFullscreen((open) => !open)}
          >
            {isMapFullscreen ? (
              <Minimize2 size={15} strokeWidth={2.25} aria-hidden="true" />
            ) : (
              <Maximize2 size={15} strokeWidth={2.25} aria-hidden="true" />
            )}
          </button>

          <iframe
            key={aqicnMapUrl}
            src={aqicnMapUrl}
            className="aqi-map-iframe"
            loading="lazy"
            allow="fullscreen *"
            allowFullScreen
            title={`Real-time air quality map for ${city}`}
          />
        </div>

        <div className="aqi-map-footer">
          <span>
            Real-time air quality map by the{' '}
            <a
              href="https://aqicn.org/map/"
              target="_blank"
              rel="noopener noreferrer"
              className="aqi-inline-link"
            >
              World Air Quality Index Project
            </a>
            {' · '}
            <a
              href={`https://aqicn.org/map/world/#@g/${coordinates.lat.toFixed(
                4
              )}/${coordinates.lng.toFixed(4)}/${mapZoom}z`}
              target="_blank"
              rel="noopener noreferrer"
              className="aqi-inline-link"
            >
              Open on aqicn.org
            </a>
            {' · '}Station detail links open in a new tab.
          </span>
        </div>
      </div>
    </section>
  );
}
