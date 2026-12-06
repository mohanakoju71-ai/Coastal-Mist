import { ArrowRight, RotateCw, Wind } from 'lucide-react';
import { getAirQualityLevel } from '../data/airQualityLevels';
import type { AirQualityData } from '../services/weatherApi';

export type AqiLoadStatus = 'loading' | 'ready' | 'error';

interface AirQualitySummaryCardProps {
  city: string;
  data: AirQualityData | null;
  status: AqiLoadStatus;
  errorMessage: string | null;
  onRetry: () => void;
  onOpenAirQuality: () => void;
}

export function AirQualitySummaryCard({
  city,
  data,
  status,
  errorMessage,
  onRetry,
  onOpenAirQuality,
}: AirQualitySummaryCardProps) {
  const activeLevel = data ? getAirQualityLevel(data.aqi) : null;

  return (
    <section
      className="aqi-summary-section weather-reveal"
      aria-labelledby="aqi-summary-heading"
    >
      <div className="aqi-summary-card">
        <div className="aqi-summary-lead">
          <div className="aqi-summary-heading-row">
            <Wind size={18} className="aqi-summary-icon" aria-hidden="true" />
            <h2 id="aqi-summary-heading" className="aqi-summary-heading">
              Air Quality
            </h2>
          </div>

          {status === 'loading' && !data ? (
            <div className="aqi-summary-skeleton" role="status" aria-busy="true">
              <span className="sr-only">Loading air quality summary for {city}</span>
              <span className="skeleton-block aqi-summary-skeleton-score" />
              <span className="skeleton-block aqi-summary-skeleton-meta" />
            </div>
          ) : status === 'error' && !data ? (
            <p className="aqi-summary-fallback-copy" role="status">
              {errorMessage || 'Air quality reading is temporarily unavailable.'}
            </p>
          ) : data && activeLevel ? (
            <div
              className={`aqi-summary-reading aqi-band--${activeLevel.id}`}
            >
              <span
                className="aqi-summary-score"
                aria-label={`US Air Quality Index ${data.aqi}`}
              >
                {data.aqi}
              </span>
              <span className="aqi-summary-swatch" aria-hidden="true" />
              <span className="aqi-summary-level">{activeLevel.level}</span>
              <span className="aqi-summary-meta">
                <span>US AQI</span>
                {data.pollutants.pm25 !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>PM2.5 {data.pollutants.pm25} µg/m³</span>
                  </>
                )}
                {data.europeanAqi !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>EU AQI {data.europeanAqi}</span>
                  </>
                )}
              </span>
            </div>
          ) : null}
        </div>

        <div className="aqi-summary-actions">
          {status === 'error' && !data && (
            <button
              type="button"
              className="aqi-summary-retry-btn"
              onClick={onRetry}
            >
              <RotateCw size={14} aria-hidden="true" />
              <span>Retry</span>
            </button>
          )}
          <button
            type="button"
            className="aqi-summary-open-btn"
            onClick={onOpenAirQuality}
          >
            <span>Open Air Quality &amp; Map</span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
