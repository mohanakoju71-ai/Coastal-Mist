import { useCallback, useEffect, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  ControlPosition,
  Map as GoogleMap,
  MapControl,
  Pin,
  useMap,
  useMapsLibrary,
  type MapCameraChangedEvent,
  type MapMouseEvent,
} from '@vis.gl/react-google-maps';
import {
  CloudRain,
  MapPin,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCw,
} from 'lucide-react';
import {
  fetchLatestRadarFrame,
  type RadarFrame,
} from '../services/weatherApi';

interface WeatherLocationMapProps {
  apiKey: string;
  city: string;
  region: string;
  country: string;
  coordinates: {
    lat: number;
    lng: number;
  };
  onPickCoordinates: (lat: number, lng: number) => void;
}

type BaseMapLayer = 'roadmap' | 'hybrid' | 'terrain';
type RadarLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

interface LayerOption {
  id: BaseMapLayer;
  label: string;
  title: string;
}

const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];
const CITY_ZOOM = 12;
const REGION_ZOOM = 7;
const MIN_ZOOM = 3;
const MAX_ZOOM = 18;
const TILE_SIZE = 256;
const RADAR_STALE_MS = 10 * 60 * 1000;

const BASE_LAYER_OPTIONS: LayerOption[] = [
  {
    id: 'roadmap',
    label: 'Standard',
    title: 'Switch to standard street map',
  },
  {
    id: 'hybrid',
    label: 'Satellite',
    title: 'Switch to satellite imagery with city and road labels',
  },
  {
    id: 'terrain',
    label: 'Terrain',
    title: 'Switch to physical terrain elevation map',
  },
];

function formatRadarTimestamp(unixSeconds: number): string {
  try {
    return new Date(unixSeconds * 1000).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Live';
  }
}

function MapCameraSync({
  coordinates,
  isFullscreen,
}: {
  coordinates: { lat: number; lng: number };
  isFullscreen: boolean;
}) {
  const map = useMap();

  useEffect(() => {
    if (!map) {
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      map.panTo(coordinates);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [map, coordinates.lat, coordinates.lng, isFullscreen]);

  return null;
}

function WeatherRadarOverlay({
  enabled,
  frame,
  opacity,
}: {
  enabled: boolean;
  frame: RadarFrame | null;
  opacity: number;
}) {
  const map = useMap();
  const coreLibrary = useMapsLibrary('core');
  const activeTilesRef = useRef<Set<HTMLCanvasElement>>(new Set());
  const opacityRef = useRef<number>(opacity);

  useEffect(() => {
    opacityRef.current = opacity;
    const opacityValue = String(opacity);
    activeTilesRef.current.forEach((canvas) => {
      canvas.style.opacity = opacityValue;
    });
  }, [opacity]);

  useEffect(() => {
    if (!map || !coreLibrary || !enabled || !frame) {
      return;
    }

    const tilePromises: Record<string, Promise<HTMLImageElement | null>> = {};
    const maxNativeZoom = frame.maxNativeZoom;
    const encodedPath = encodeURIComponent(frame.path);

    function loadNativeTile(
      z: number,
      x: number,
      y: number
    ): Promise<HTMLImageElement | null> {
      const key = `${z}/${x}/${y}`;
      if (!tilePromises[key]) {
        tilePromises[key] = new Promise((resolve) => {
          const img = new Image();
          img.decoding = 'async';
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = `/api/radar/tile/${z}/${x}/${y}?path=${encodedPath}`;
        });
      }
      return tilePromises[key];
    }

    type OverlayMapType = NonNullable<
      Parameters<typeof map.overlayMapTypes.push>[0]
    >;

    const radarMapType: OverlayMapType = {
      name: 'Weather Radar',
      alt: 'Live precipitation weather radar overlay',
      minZoom: 0,
      maxZoom: MAX_ZOOM,
      tileSize: new coreLibrary.Size(TILE_SIZE, TILE_SIZE),
      projection: null,
      radius: 6378137,
      getTile(
        coord: { x: number; y: number } | null,
        zoom: number,
        ownerDocument: Document | null
      ): HTMLElement {
        const doc = ownerDocument ?? document;
        const canvas = doc.createElement('canvas');
        canvas.width = TILE_SIZE;
        canvas.height = TILE_SIZE;
        canvas.className = 'radar-tile-canvas';
        canvas.style.opacity = String(opacityRef.current);

        const numTiles = 1 << zoom;
        if (!coord || coord.y < 0 || coord.y >= numTiles || zoom < 0) {
          return canvas;
        }

        const wrappedX = ((coord.x % numTiles) + numTiles) % numTiles;
        const nativeZoom = Math.min(zoom, maxNativeZoom);
        const zoomDiff = zoom - nativeZoom;
        const scale = 1 << zoomDiff;
        const srcX = Math.floor(wrappedX / scale);
        const srcY = Math.floor(coord.y / scale);
        const subX = wrappedX - srcX * scale;
        const subY = coord.y - srcY * scale;

        activeTilesRef.current.add(canvas);

        void loadNativeTile(nativeZoom, srcX, srcY).then((img) => {
          if (!img || !activeTilesRef.current.has(canvas)) {
            return;
          }
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            return;
          }
          ctx.clearRect(0, 0, TILE_SIZE, TILE_SIZE);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';

          if (zoomDiff === 0) {
            ctx.drawImage(img, 0, 0, TILE_SIZE, TILE_SIZE);
          } else {
            const cropSize = img.naturalWidth / scale;
            ctx.drawImage(
              img,
              subX * cropSize,
              subY * cropSize,
              cropSize,
              cropSize,
              0,
              0,
              TILE_SIZE,
              TILE_SIZE
            );
          }
        });

        return canvas;
      },
      releaseTile(tile: Element | null) {
        if (tile instanceof HTMLCanvasElement) {
          activeTilesRef.current.delete(tile);
        }
      },
    };

    map.overlayMapTypes.push(radarMapType);

    return () => {
      activeTilesRef.current.clear();
      const overlays = map.overlayMapTypes;
      for (let i = overlays.getLength() - 1; i >= 0; i -= 1) {
        if (overlays.getAt(i) === radarMapType) {
          overlays.removeAt(i);
        }
      }
    };
  }, [map, coreLibrary, enabled, frame]);

  return null;
}

function MapLayerController({
  baseLayer,
  onBaseLayerChange,
  radarEnabled,
  radarStatus,
  onToggleRadar,
}: {
  baseLayer: BaseMapLayer;
  onBaseLayerChange: (layer: BaseMapLayer) => void;
  radarEnabled: boolean;
  radarStatus: RadarLoadStatus;
  onToggleRadar: () => void;
}) {
  return (
    <MapControl position={ControlPosition.TOP_LEFT}>
      <div
        className="map-layer-overlay"
        role="group"
        aria-label="Map layer controls"
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <div
          className="map-layer-group"
          role="group"
          aria-label="Base map type"
        >
          {BASE_LAYER_OPTIONS.map((option) => {
            const isActive = baseLayer === option.id;
            return (
              <button
                key={option.id}
                type="button"
                className={`map-layer-btn${
                  isActive ? ' map-layer-btn--active' : ''
                }`}
                aria-pressed={isActive}
                onClick={() => onBaseLayerChange(option.id)}
                title={option.title}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        <span className="map-zoom-divider" aria-hidden="true" />

        <button
          type="button"
          className={`map-radar-toggle${
            radarEnabled ? ' map-radar-toggle--active' : ''
          }`}
          aria-pressed={radarEnabled}
          onClick={onToggleRadar}
          title={
            radarEnabled
              ? 'Hide live precipitation radar overlay'
              : 'Show live precipitation radar overlay'
          }
        >
          <CloudRain size={15} strokeWidth={2.1} aria-hidden="true" />
          <span>
            {radarEnabled && radarStatus === 'loading' ? 'Radar…' : 'Radar'}
          </span>
        </button>
      </div>
    </MapControl>
  );
}

function MapRadarLegendControl({
  radarStatus,
  radarFrame,
  radarError,
  radarOpacity,
  onOpacityChange,
  onRetry,
}: {
  radarStatus: RadarLoadStatus;
  radarFrame: RadarFrame | null;
  radarError: string | null;
  radarOpacity: number;
  onOpacityChange: (nextOpacity: number) => void;
  onRetry: () => void;
}) {
  const opacityPercent = Math.round(radarOpacity * 100);

  return (
    <MapControl position={ControlPosition.LEFT_BOTTOM}>
      <div
        className="map-radar-panel weather-reveal"
        role="region"
        aria-label="Weather radar legend and opacity controls"
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
      >
        {radarStatus === 'error' && !radarFrame ? (
          <div className="map-radar-error" role="status">
            <span className="map-radar-error-text">
              {radarError || 'Radar feed temporarily unavailable.'}
            </span>
            <button
              type="button"
              className="map-radar-retry-btn"
              onClick={onRetry}
            >
              <RotateCw size={13} aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : radarStatus === 'loading' && !radarFrame ? (
          <div className="map-radar-loading" role="status">
            Loading live precipitation radar…
          </div>
        ) : (
          <>
            <div className="map-radar-header">
              <div className="map-radar-title-group">
                <span className="map-radar-title">Precipitation</span>
                {radarFrame && (
                  <>
                    <span className="map-radar-sep" aria-hidden="true">
                      ·
                    </span>
                    <span className="map-radar-time">
                      {formatRadarTimestamp(radarFrame.time)}
                    </span>
                  </>
                )}
              </div>

              <label
                className="map-radar-opacity"
                htmlFor="weather-radar-opacity"
              >
                <span className="map-radar-opacity-label">Opacity</span>
                <input
                  id="weather-radar-opacity"
                  type="range"
                  className="map-radar-slider"
                  min={20}
                  max={90}
                  step={5}
                  value={opacityPercent}
                  aria-label="Weather radar opacity"
                  onChange={(event) =>
                    onOpacityChange(Number(event.target.value) / 100)
                  }
                />
                <span className="map-radar-opacity-value">
                  {opacityPercent}%
                </span>
              </label>
            </div>

            <div className="map-radar-legend">
              <div className="map-radar-scale-bar" aria-hidden="true" />
              <div className="map-radar-scale-labels">
                <span>Light</span>
                <span>Moderate</span>
                <span>Heavy</span>
                <span>Storm</span>
              </div>
            </div>
          </>
        )}
      </div>
    </MapControl>
  );
}

function MapZoomController({
  city,
  coordinates,
  zoom,
  isFullscreen,
  onZoomUpdate,
  onToggleFullscreen,
}: {
  city: string;
  coordinates: { lat: number; lng: number };
  zoom: number;
  isFullscreen: boolean;
  onZoomUpdate: (nextZoom: number) => void;
  onToggleFullscreen: () => void;
}) {
  const map = useMap();

  function applyZoom(targetZoom: number, recenter: boolean) {
    if (!map) {
      return;
    }
    const clampedZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, targetZoom));
    if (recenter) {
      map.panTo(coordinates);
    }
    map.setZoom(clampedZoom);
    onZoomUpdate(clampedZoom);
  }

  function handleStepZoom(delta: number) {
    const baseZoom = map?.getZoom() ?? zoom;
    applyZoom(Math.round(baseZoom) + delta, false);
  }

  const isCityView = zoom >= 11;
  const isRegionView = zoom <= 8;

  return (
    <MapControl position={ControlPosition.TOP_RIGHT}>
      <div
        className="map-zoom-overlay"
        role="group"
        aria-label={`Zoom and view controls for ${city} map`}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <div className="map-zoom-presets" role="group" aria-label="Zoom presets">
          <button
            type="button"
            className={`map-zoom-preset-btn${
              isCityView ? ' map-zoom-preset-btn--active' : ''
            }`}
            aria-pressed={isCityView}
            onClick={() => applyZoom(CITY_ZOOM, true)}
            title={`Zoom into ${city} (level ${CITY_ZOOM})`}
          >
            City
          </button>
          <button
            type="button"
            className={`map-zoom-preset-btn${
              isRegionView ? ' map-zoom-preset-btn--active' : ''
            }`}
            aria-pressed={isRegionView}
            onClick={() => applyZoom(REGION_ZOOM, true)}
            title={`Zoom out to surrounding region (level ${REGION_ZOOM})`}
          >
            Region
          </button>
        </div>

        <span className="map-zoom-divider" aria-hidden="true" />

        <div className="map-zoom-actions">
          <div className="map-zoom-stepper" role="group" aria-label="Step zoom">
            <button
              type="button"
              className="map-zoom-step-btn"
              onClick={() => handleStepZoom(1)}
              disabled={zoom >= MAX_ZOOM}
              aria-label="Zoom in"
              title="Zoom in"
            >
              <Plus size={16} strokeWidth={2.25} aria-hidden="true" />
            </button>
            <span
              className="map-zoom-level"
              aria-live="polite"
              aria-label={`Zoom level ${zoom}`}
            >
              {zoom}×
            </span>
            <button
              type="button"
              className="map-zoom-step-btn"
              onClick={() => handleStepZoom(-1)}
              disabled={zoom <= MIN_ZOOM}
              aria-label="Zoom out"
              title="Zoom out"
            >
              <Minus size={16} strokeWidth={2.25} aria-hidden="true" />
            </button>
          </div>

          <span className="map-zoom-inline-divider" aria-hidden="true" />

          <button
            type="button"
            className={`map-fullscreen-btn${
              isFullscreen ? ' map-fullscreen-btn--active' : ''
            }`}
            aria-pressed={isFullscreen}
            aria-label={
              isFullscreen ? 'Exit fullscreen map' : 'Expand map to fullscreen'
            }
            title={
              isFullscreen ? 'Exit fullscreen (Esc)' : 'Expand map to fullscreen'
            }
            onClick={onToggleFullscreen}
          >
            {isFullscreen ? (
              <Minimize2 size={15} strokeWidth={2.15} aria-hidden="true" />
            ) : (
              <Maximize2 size={15} strokeWidth={2.15} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </MapControl>
  );
}

export function WeatherLocationMap({
  apiKey,
  city,
  region,
  country,
  coordinates,
  onPickCoordinates,
}: WeatherLocationMapProps) {
  const [zoom, setZoom] = useState<number>(CITY_ZOOM);
  const [baseLayer, setBaseLayer] = useState<BaseMapLayer>('roadmap');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [radarEnabled, setRadarEnabled] = useState<boolean>(false);
  const [radarOpacity, setRadarOpacity] = useState<number>(0.65);
  const [radarFrame, setRadarFrame] = useState<RadarFrame | null>(null);
  const [radarFetchedAt, setRadarFetchedAt] = useState<number>(0);
  const [radarStatus, setRadarStatus] = useState<RadarLoadStatus>('idle');
  const [radarError, setRadarError] = useState<string | null>(null);

  const locationSubtitle = [region, country].filter(Boolean).join(', ');

  useEffect(() => {
    if (!isFullscreen) {
      return;
    }

    document.body.classList.add('map-fullscreen-open');

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsFullscreen(false);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.classList.remove('map-fullscreen-open');
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isFullscreen]);

  const loadRadarFrame = useCallback(async () => {
    setRadarStatus('loading');
    setRadarError(null);
    try {
      const nextFrame = await fetchLatestRadarFrame();
      setRadarFrame(nextFrame);
      setRadarFetchedAt(Date.now());
      setRadarStatus('ready');
    } catch (err) {
      setRadarStatus('error');
      setRadarError(
        err instanceof Error && err.message
          ? err.message
          : 'Radar feed temporarily unavailable.'
      );
    }
  }, []);

  function handleToggleRadar() {
    if (radarEnabled) {
      setRadarEnabled(false);
      return;
    }

    setRadarEnabled(true);
    const isStale =
      !radarFrame || Date.now() - radarFetchedAt > RADAR_STALE_MS;
    if (isStale || radarStatus === 'error') {
      void loadRadarFrame();
    }
  }

  function handleMapClick(event: MapMouseEvent) {
    const latLng = event.detail.latLng;
    if (!latLng) {
      return;
    }
    onPickCoordinates(latLng.lat, latLng.lng);
  }

  function handleZoomChanged(event: MapCameraChangedEvent) {
    const nextZoom = event.detail.zoom;
    if (typeof nextZoom === 'number' && !Number.isNaN(nextZoom)) {
      setZoom(Math.round(nextZoom));
    }
  }

  return (
    <section
      className="map-section"
      aria-labelledby="location-map-heading"
    >
      <div className="map-header weather-reveal">
        <div className="map-heading-group">
          <h2 id="location-map-heading" className="map-heading">
            Location Map
          </h2>
          <p className="map-meta">
            <span>{city}</span>
            {locationSubtitle && (
              <>
                <span aria-hidden="true">·</span>
                <span>{locationSubtitle}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="map-coords">
              {coordinates.lat.toFixed(3)}°, {coordinates.lng.toFixed(3)}°
            </span>
          </p>
        </div>

        <p className="map-hint">Click anywhere on the map to check weather</p>
      </div>

      <div
        className={`weather-map-card${
          isFullscreen
            ? ' weather-map-card--fullscreen'
            : ' weather-reveal'
        }`}
        role={isFullscreen ? 'dialog' : undefined}
        aria-modal={isFullscreen ? true : undefined}
        aria-label={isFullscreen ? `Expanded location map for ${city}` : undefined}
      >
        {isFullscreen && (
          <div className="map-fullscreen-header">
            <div className="map-fullscreen-info">
              <span className="map-fullscreen-city">{city}</span>
              {locationSubtitle && (
                <>
                  <span className="map-fullscreen-sep" aria-hidden="true">
                    ·
                  </span>
                  <span className="map-fullscreen-region">
                    {locationSubtitle}
                  </span>
                </>
              )}
              <span className="map-fullscreen-sep" aria-hidden="true">
                ·
              </span>
              <span className="map-coords map-fullscreen-coords">
                {coordinates.lat.toFixed(3)}°, {coordinates.lng.toFixed(3)}°
              </span>
            </div>

            <div className="map-fullscreen-trailing">
              <span className="map-fullscreen-hint">
                Click anywhere on the map to check weather
              </span>
              <button
                type="button"
                className="map-fullscreen-exit-btn"
                onClick={() => setIsFullscreen(false)}
                aria-label="Exit fullscreen map"
              >
                <Minimize2 size={15} strokeWidth={2.15} aria-hidden="true" />
                <span>Exit</span>
              </button>
            </div>
          </div>
        )}

        {apiKey ? (
          <div className="weather-map-frame">
            <APIProvider apiKey={apiKey} libraries={['marker']} language="en">
              <GoogleMap
                mapId="DEMO_MAP_ID"
                mapTypeId={baseLayer}
                defaultCenter={coordinates}
                defaultZoom={CITY_ZOOM}
                gestureHandling="cooperative"
                zoomControl={false}
                streetViewControl={false}
                fullscreenControl={false}
                mapTypeControl={false}
                onClick={handleMapClick}
                onZoomChanged={handleZoomChanged}
                internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
              >
                <MapCameraSync
                  coordinates={coordinates}
                  isFullscreen={isFullscreen}
                />
                <WeatherRadarOverlay
                  enabled={radarEnabled}
                  frame={radarFrame}
                  opacity={radarOpacity}
                />
                <MapLayerController
                  baseLayer={baseLayer}
                  onBaseLayerChange={setBaseLayer}
                  radarEnabled={radarEnabled}
                  radarStatus={radarStatus}
                  onToggleRadar={handleToggleRadar}
                />
                <MapZoomController
                  city={city}
                  coordinates={coordinates}
                  zoom={zoom}
                  isFullscreen={isFullscreen}
                  onZoomUpdate={setZoom}
                  onToggleFullscreen={() =>
                    setIsFullscreen((previous) => !previous)
                  }
                />
                {radarEnabled && (
                  <MapRadarLegendControl
                    radarStatus={radarStatus}
                    radarFrame={radarFrame}
                    radarError={radarError}
                    radarOpacity={radarOpacity}
                    onOpacityChange={setRadarOpacity}
                    onRetry={() => void loadRadarFrame()}
                  />
                )}
                <AdvancedMarker
                  position={coordinates}
                  title={`${city} weather station`}
                >
                  <Pin
                    background="#0b7285"
                    borderColor="#095c6b"
                    glyphColor="#ffffff"
                  />
                </AdvancedMarker>
              </GoogleMap>
            </APIProvider>
          </div>
        ) : (
          <div className="weather-map-fallback" role="status">
            <MapPin size={22} aria-hidden="true" />
            <span>
              Map preview for {city} ({coordinates.lat.toFixed(2)}°,{' '}
              {coordinates.lng.toFixed(2)}°)
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
