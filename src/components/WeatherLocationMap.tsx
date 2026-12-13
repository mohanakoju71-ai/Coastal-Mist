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
  ChevronDown,
  ChevronUp,
  CloudRain,
  MapPin,
  Maximize2,
  Minimize2,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCw,
} from 'lucide-react';
import {
  fetchLatestRadarFrame,
  getMapLabelTileUrl,
  getWeatherOverlayMaxNativeZoom,
  getWeatherOverlayTileUrl,
  NASA_LAYER_MAX_NATIVE_ZOOM,
  type MapLabelTheme,
  type RadarFrame,
  type WeatherOverlayMode,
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
type RadarEchoStatus = 'checking' | 'echoes' | 'clear';

interface LayerOption {
  id: BaseMapLayer;
  label: string;
  title: string;
}

interface WeatherModeOption {
  id: WeatherOverlayMode;
  label: string;
  title: string;
}

const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];
const CITY_ZOOM = 12;
const REGION_ZOOM = 6;
const WORLD_ZOOM = 2;
const WORLD_CENTER = { lat: 18, lng: 15 };
const WORLD_RESTRICTION = {
  latLngBounds: {
    north: 84,
    south: -78,
    west: -180,
    east: 180,
  },
  strictBounds: false,
};
const MIN_ZOOM = 2;
const MAX_ZOOM = 18;
const TILE_SIZE = 256;
const RADAR_STALE_MS = 6 * 60 * 1000;
const RADAR_PLAYBACK_INTERVAL_MS = 650;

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

const WEATHER_MODE_OPTIONS: WeatherModeOption[] = [
  {
    id: 'live-radar',
    label: 'Live Radar',
    title:
      'RainViewer 2-hour live Doppler radar backed by NASA worldwide rainfall across all countries',
  },
  {
    id: 'global-rain',
    label: 'Global Rain',
    title: 'NASA IMERG worldwide satellite precipitation (all continents & oceans)',
  },
  {
    id: 'clouds',
    label: 'Clouds',
    title: 'NASA MODIS full-globe satellite cloud cover',
  },
  {
    id: 'temp',
    label: 'Temp',
    title: 'NASA AIRS daily global surface air temperature (covers 100% of dry & wet countries)',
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

function canvasHasVisiblePixels(ctx: CanvasRenderingContext2D): boolean {
  try {
    const data = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
    // Fast strided alpha scan (every 8th pixel in x & y -> ~1024 samples, <0.2ms)
    for (let y = 0; y < TILE_SIZE; y += 8) {
      const rowOffset = y * TILE_SIZE * 4;
      for (let x = 0; x < TILE_SIZE; x += 8) {
        if (data[rowOffset + x * 4 + 3] > 12) {
          return true;
        }
      }
    }
    return false;
  } catch {
    return true;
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

function RadarAutoZoomSync({
  zoomRequestNonce,
  onZoomApplied,
}: {
  zoomRequestNonce: number;
  onZoomApplied: (nextZoom: number) => void;
}) {
  const map = useMap();

  useEffect(() => {
    if (!map || zoomRequestNonce === 0) {
      return;
    }
    const currentZoom = map.getZoom();
    if (typeof currentZoom === 'number' && currentZoom > 8) {
      map.setZoom(REGION_ZOOM);
      onZoomApplied(REGION_ZOOM);
    }
  }, [map, zoomRequestNonce, onZoomApplied]);

  return null;
}

interface ActiveTileRecord {
  canvas: HTMLCanvasElement;
  coordX: number;
  coordY: number;
  zoom: number;
  hasEchoes: boolean;
  loaded: boolean;
}

function WeatherRadarOverlay({
  enabled,
  mode,
  baseLayer,
  radarPath,
  maxNativeZoom,
  opacity,
  onEchoStatusChange,
}: {
  enabled: boolean;
  mode: WeatherOverlayMode;
  baseLayer: BaseMapLayer;
  radarPath: string | null;
  maxNativeZoom: number;
  opacity: number;
  onEchoStatusChange: (status: RadarEchoStatus) => void;
}) {
  const map = useMap();
  const coreLibrary = useMapsLibrary('core');

  const activeTilesRef = useRef<Map<HTMLCanvasElement, ActiveTileRecord>>(
    new Map()
  );
  const imageCacheRef = useRef<Map<string, Promise<HTMLImageElement | null>>>(
    new Map()
  );
  const opacityRef = useRef<number>(opacity);
  const modeRef = useRef<WeatherOverlayMode>(mode);
  const baseLayerRef = useRef<BaseMapLayer>(baseLayer);
  const radarPathRef = useRef<string | null>(radarPath);
  const maxNativeZoomRef = useRef<number>(maxNativeZoom);
  const renderGenerationRef = useRef<number>(0);
  const onEchoStatusChangeRef = useRef(onEchoStatusChange);
  onEchoStatusChangeRef.current = onEchoStatusChange;

  opacityRef.current = opacity;
  modeRef.current = mode;
  baseLayerRef.current = baseLayer;
  radarPathRef.current = radarPath;
  maxNativeZoomRef.current = maxNativeZoom;

  const loadTileImage = useCallback(
    (url: string): Promise<HTMLImageElement | null> => {
      const cache = imageCacheRef.current;
      const existing = cache.get(url);
      if (existing) {
        return existing;
      }

      if (cache.size > 500) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey) {
          cache.delete(oldestKey);
        }
      }

      const promise = new Promise<HTMLImageElement | null>((resolve) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = url;
      });

      cache.set(url, promise);
      return promise;
    },
    []
  );

  const recomputeEchoStatus = useCallback(() => {
    if (modeRef.current !== 'live-radar') {
      onEchoStatusChangeRef.current('echoes');
      return;
    }
    const tiles = Array.from(activeTilesRef.current.values());
    if (tiles.length === 0) {
      return;
    }
    if (tiles.some((tile) => tile.hasEchoes)) {
      onEchoStatusChangeRef.current('echoes');
      return;
    }
    if (tiles.every((tile) => tile.loaded)) {
      onEchoStatusChangeRef.current('clear');
    } else {
      onEchoStatusChangeRef.current('checking');
    }
  }, []);

  const drawCroppedTile = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      img: HTMLImageElement,
      zoom: number,
      wrappedX: number,
      coordY: number,
      layerMaxNativeZoom: number,
      alpha: number
    ) => {
      const nativeZoom = Math.min(zoom, layerMaxNativeZoom);
      const zoomDiff = zoom - nativeZoom;
      const scale = 1 << zoomDiff;
      const srcX = Math.floor(wrappedX / scale);
      const srcY = Math.floor(coordY / scale);
      const subX = wrappedX - srcX * scale;
      const subY = coordY - srcY * scale;

      ctx.save();
      ctx.globalAlpha = alpha;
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
      ctx.restore();
    },
    []
  );

  const drawTileRecord = useCallback(
    (record: ActiveTileRecord, generation: number) => {
      const currentMode = modeRef.current;
      const currentPath = radarPathRef.current;
      const currentMaxNative = maxNativeZoomRef.current;

      const numTiles = 1 << record.zoom;
      if (record.coordY < 0 || record.coordY >= numTiles || record.zoom < 0) {
        record.loaded = true;
        record.hasEchoes = false;
        return;
      }

      const wrappedX = ((record.coordX % numTiles) + numTiles) % numTiles;

      const buildLayerUrl = (
        layerMode: WeatherOverlayMode,
        layerMaxNative: number
      ) => {
        const nativeZoom = Math.min(record.zoom, layerMaxNative);
        const scale = 1 << (record.zoom - nativeZoom);
        const srcX = Math.floor(wrappedX / scale);
        const srcY = Math.floor(record.coordY / scale);
        return getWeatherOverlayTileUrl(
          layerMode,
          nativeZoom,
          srcX,
          srcY,
          layerMode === 'live-radar' ? (currentPath ?? undefined) : undefined
        );
      };

      // In Live Radar mode, composite NASA Global Rain underneath RainViewer Doppler
      // so every country on Earth (including India, Africa, Middle East & South America) has coverage
      if (currentMode === 'live-radar') {
        const dopplerUrl = buildLayerUrl('live-radar', currentMaxNative);
        const globalRainUrl = buildLayerUrl(
          'global-rain',
          NASA_LAYER_MAX_NATIVE_ZOOM
        );

        record.loaded = false;
        void Promise.all([
          globalRainUrl ? loadTileImage(globalRainUrl) : Promise.resolve(null),
          dopplerUrl ? loadTileImage(dopplerUrl) : Promise.resolve(null),
        ]).then(([globalRainImg, dopplerImg]) => {
          if (
            generation !== renderGenerationRef.current ||
            !activeTilesRef.current.has(record.canvas)
          ) {
            return;
          }
          const ctx = record.canvas.getContext('2d');
          if (!ctx) {
            return;
          }
          ctx.clearRect(0, 0, TILE_SIZE, TILE_SIZE);

          if (globalRainImg && globalRainImg.naturalWidth > 1) {
            drawCroppedTile(
              ctx,
              globalRainImg,
              record.zoom,
              wrappedX,
              record.coordY,
              NASA_LAYER_MAX_NATIVE_ZOOM,
              0.78
            );
          }

          if (dopplerImg && dopplerImg.naturalWidth > 1) {
            drawCroppedTile(
              ctx,
              dopplerImg,
              record.zoom,
              wrappedX,
              record.coordY,
              currentMaxNative,
              1.0
            );
          }

          record.loaded = true;
          record.hasEchoes = canvasHasVisiblePixels(ctx);
          recomputeEchoStatus();
        });
        return;
      }

      const tileUrl = buildLayerUrl(currentMode, currentMaxNative);

      if (!tileUrl) {
        const ctx = record.canvas.getContext('2d');
        ctx?.clearRect(0, 0, TILE_SIZE, TILE_SIZE);
        record.loaded = true;
        record.hasEchoes = false;
        return;
      }

      record.loaded = false;
      void loadTileImage(tileUrl).then((img) => {
        if (
          generation !== renderGenerationRef.current ||
          !activeTilesRef.current.has(record.canvas)
        ) {
          return;
        }
        const ctx = record.canvas.getContext('2d');
        if (!ctx) {
          return;
        }
        ctx.clearRect(0, 0, TILE_SIZE, TILE_SIZE);
        if (!img || img.naturalWidth <= 1) {
          record.loaded = true;
          record.hasEchoes = false;
          recomputeEchoStatus();
          return;
        }

        drawCroppedTile(
          ctx,
          img,
          record.zoom,
          wrappedX,
          record.coordY,
          currentMaxNative,
          1.0
        );

        record.loaded = true;
        record.hasEchoes = true;
        recomputeEchoStatus();
      });
    },
    [drawCroppedTile, loadTileImage, recomputeEchoStatus]
  );

  // Update opacity & multiply blend mode directly on active canvases (zero tile refetching)
  useEffect(() => {
    const opacityValue = String(opacity);
    const useMultiply = baseLayer !== 'hybrid';
    activeTilesRef.current.forEach((record) => {
      record.canvas.style.opacity = opacityValue;
      record.canvas.className = useMultiply
        ? 'radar-tile-canvas radar-tile-canvas--multiply'
        : 'radar-tile-canvas';
    });
  }, [opacity, baseLayer]);

  // Mount overlayMapType once when enabled; keep it mounted across frame & mode changes (zero flicker)
  useEffect(() => {
    if (!map || !coreLibrary || !enabled) {
      return;
    }

    type OverlayMapType = NonNullable<
      Parameters<typeof map.overlayMapTypes.push>[0]
    >;

    const radarMapType: OverlayMapType = {
      name: 'Weather Overlay',
      alt: 'Live precipitation radar and global satellite overlay',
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
        canvas.className =
          baseLayerRef.current !== 'hybrid'
            ? 'radar-tile-canvas radar-tile-canvas--multiply'
            : 'radar-tile-canvas';
        canvas.style.opacity = String(opacityRef.current);

        if (!coord) {
          return canvas;
        }

        const record: ActiveTileRecord = {
          canvas,
          coordX: coord.x,
          coordY: coord.y,
          zoom,
          hasEchoes: false,
          loaded: false,
        };
        activeTilesRef.current.set(canvas, record);
        drawTileRecord(record, renderGenerationRef.current);
        return canvas;
      },
      releaseTile(tile: Element | null) {
        if (tile instanceof HTMLCanvasElement) {
          activeTilesRef.current.delete(tile);
        }
      },
    };

    // Insert weather layer at index 0 so the Country & City Labels overlay always stays strictly above it
    map.overlayMapTypes.insertAt(0, radarMapType);

    return () => {
      renderGenerationRef.current += 1;
      activeTilesRef.current.clear();
      const overlays = map.overlayMapTypes;
      for (let i = overlays.getLength() - 1; i >= 0; i -= 1) {
        if (overlays.getAt(i) === radarMapType) {
          overlays.removeAt(i);
        }
      }
    };
  }, [map, coreLibrary, enabled, drawTileRecord]);

  // Redraw active tile canvases in-place when mode or animated radar frame changes
  useEffect(() => {
    if (!enabled) {
      return;
    }
    renderGenerationRef.current += 1;
    const generation = renderGenerationRef.current;
    if (mode === 'live-radar') {
      onEchoStatusChangeRef.current('checking');
    } else {
      onEchoStatusChangeRef.current('echoes');
    }

    activeTilesRef.current.forEach((record) => {
      drawTileRecord(record, generation);
    });
  }, [enabled, mode, radarPath, maxNativeZoom, drawTileRecord]);

  return null;
}

function MapLabelsOverlay({
  enabled,
  baseLayer,
}: {
  enabled: boolean;
  baseLayer: BaseMapLayer;
}) {
  const map = useMap();
  const coreLibrary = useMapsLibrary('core');

  const labelTheme: MapLabelTheme = baseLayer === 'hybrid' ? 'dark' : 'light';

  useEffect(() => {
    if (!map || !coreLibrary || !enabled) {
      return;
    }

    type OverlayMapType = NonNullable<
      Parameters<typeof map.overlayMapTypes.push>[0]
    >;

    const labelsMapType: OverlayMapType = {
      name: 'Country & City Labels',
      alt: 'Crisp country borders, country names, and major city labels above weather overlays',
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
        const img = doc.createElement('img');
        img.className = 'radar-label-tile';
        img.alt = '';
        img.decoding = 'async';

        if (!coord || zoom < 0) {
          return img;
        }
        const numTiles = 1 << zoom;
        if (coord.y < 0 || coord.y >= numTiles) {
          return img;
        }
        const wrappedX = ((coord.x % numTiles) + numTiles) % numTiles;
        img.src = getMapLabelTileUrl(labelTheme, zoom, wrappedX, coord.y);
        return img;
      },
      releaseTile() {
        // Browser manages detached <img> elements automatically
      },
    };

    // Push labels to the top of overlayMapTypes so country & city names stay sharp over all weather modes
    map.overlayMapTypes.push(labelsMapType);

    return () => {
      const overlays = map.overlayMapTypes;
      for (let i = overlays.getLength() - 1; i >= 0; i -= 1) {
        if (overlays.getAt(i) === labelsMapType) {
          overlays.removeAt(i);
        }
      }
    };
  }, [map, coreLibrary, enabled, labelTheme]);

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
              ? 'Hide weather radar and satellite overlay'
              : 'Show live weather radar, global rain, and clouds'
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
  mode,
  onModeChange,
  radarStatus,
  radarFrame,
  activeFrameIndex,
  onFrameIndexChange,
  isPlaying,
  onTogglePlay,
  radarError,
  radarOpacity,
  onOpacityChange,
  echoStatus,
  collapsed,
  onToggleCollapsed,
  onRetry,
}: {
  mode: WeatherOverlayMode;
  onModeChange: (nextMode: WeatherOverlayMode) => void;
  radarStatus: RadarLoadStatus;
  radarFrame: RadarFrame | null;
  activeFrameIndex: number;
  onFrameIndexChange: (nextIndex: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  radarError: string | null;
  radarOpacity: number;
  onOpacityChange: (nextOpacity: number) => void;
  echoStatus: RadarEchoStatus;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onRetry: () => void;
}) {
  const opacityPercent = Math.round(radarOpacity * 100);
  const frames = radarFrame?.frames ?? [];
  const clampedIdx =
    frames.length > 0
      ? Math.min(frames.length - 1, Math.max(0, activeFrameIndex))
      : 0;
  const activePoint = frames[clampedIdx] ?? null;
  const isLatestFrame = frames.length > 0 && clampedIdx === frames.length - 1;
  const showRadarError =
    mode === 'live-radar' && radarStatus === 'error' && !radarFrame;
  const showRadarLoading =
    mode === 'live-radar' && radarStatus === 'loading' && !radarFrame;
  const activeModeLabel =
    WEATHER_MODE_OPTIONS.find((opt) => opt.id === mode)?.label ?? 'Live Radar';

  return (
    <MapControl position={ControlPosition.LEFT_BOTTOM}>
      <div
        className={
          collapsed
            ? 'map-radar-panel map-radar-panel--collapsed weather-reveal'
            : 'map-radar-panel weather-reveal'
        }
        role="region"
        aria-label="Weather radar and satellite layer controls"
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
      >
        {collapsed ? (
          <div className="map-radar-collapsed-row">
            <span className="map-radar-collapsed-label">
              {activeModeLabel}
              {mode === 'live-radar' && activePoint
                ? ` · ${formatRadarTimestamp(activePoint.time)}`
                : ''}
            </span>
            <button
              type="button"
              className="map-radar-collapse-btn"
              onClick={onToggleCollapsed}
              aria-label="Expand radar controls"
              title="Expand radar controls"
            >
              <ChevronUp size={14} aria-hidden="true" />
              <span>Controls</span>
            </button>
          </div>
        ) : (
          <>
            <div className="map-radar-top-row">
              <div
                className="map-radar-mode-group"
                role="group"
                aria-label="Weather overlay source"
              >
                {WEATHER_MODE_OPTIONS.map((option) => {
                  const isActive = mode === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      className={
                        isActive
                          ? 'map-radar-mode-btn map-radar-mode-btn--active'
                          : 'map-radar-mode-btn'
                      }
                      aria-pressed={isActive}
                      onClick={() => onModeChange(option.id)}
                      title={option.title}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>

              <div className="map-radar-top-actions">
                <label
                  className="map-radar-opacity"
                  htmlFor="weather-radar-opacity"
                >
                  <input
                    id="weather-radar-opacity"
                    type="range"
                    className="map-radar-slider"
                    min={20}
                    max={90}
                    step={5}
                    value={opacityPercent}
                    aria-label="Weather overlay opacity"
                    title={`Overlay opacity: ${opacityPercent}%`}
                    onChange={(event) =>
                      onOpacityChange(Number(event.target.value) / 100)
                    }
                  />
                  <span className="map-radar-opacity-value">
                    {opacityPercent}%
                  </span>
                </label>

                <button
                  type="button"
                  className="map-radar-collapse-btn"
                  onClick={onToggleCollapsed}
                  aria-label="Minimize radar controls to see more of the map"
                  title="Minimize controls"
                >
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
              </div>
            </div>

            {showRadarError ? (
              <div className="map-radar-error" role="status">
                <span className="map-radar-error-text">
                  {radarError || 'Live radar feed temporarily unavailable.'}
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
            ) : showRadarLoading ? (
              <div className="map-radar-loading" role="status">
                Loading 2-hour live radar timeline…
              </div>
            ) : (
              <>
                {mode === 'live-radar' && frames.length > 0 && (
                  <div className="map-radar-playback">
                    <button
                      type="button"
                      className="map-radar-play-btn"
                      onClick={onTogglePlay}
                      aria-label={
                        isPlaying
                          ? 'Pause 2-hour radar animation'
                          : 'Play 2-hour radar animation'
                      }
                      title={isPlaying ? 'Pause loop' : 'Play 2-hour loop'}
                    >
                      {isPlaying ? (
                        <Pause size={12} aria-hidden="true" />
                      ) : (
                        <Play size={12} aria-hidden="true" />
                      )}
                      <span>{isPlaying ? 'Pause' : 'Play 2h'}</span>
                    </button>

                    <input
                      type="range"
                      className="map-radar-timeline-slider"
                      min={0}
                      max={Math.max(0, frames.length - 1)}
                      step={1}
                      value={clampedIdx}
                      aria-label="Radar time frame"
                      onChange={(event) =>
                        onFrameIndexChange(Number(event.target.value))
                      }
                    />

                    <span className="map-radar-time">
                      {activePoint
                        ? formatRadarTimestamp(activePoint.time)
                        : 'Live'}
                      {isLatestFrame ? ' · Live' : ''}
                    </span>
                  </div>
                )}

                {mode === 'global-rain' && (
                  <div className="map-radar-meta-line">
                    NASA IMERG Satellite · All countries &amp; oceans
                  </div>
                )}

                {mode === 'clouds' && (
                  <div className="map-radar-meta-line">
                    NASA MODIS Satellite · Full-globe cloud cover
                  </div>
                )}

                {mode === 'temp' && (
                  <div className="map-radar-meta-line">
                    NASA AIRS Satellite · Global surface temperature (all countries)
                  </div>
                )}

                <div className="map-radar-legend">
                  <div
                    className={
                      mode === 'clouds'
                        ? 'map-radar-scale-bar map-radar-scale-bar--clouds'
                        : mode === 'temp'
                          ? 'map-radar-scale-bar map-radar-scale-bar--temp'
                          : 'map-radar-scale-bar'
                    }
                    aria-hidden="true"
                  />
                  <div className="map-radar-scale-labels">
                    {mode === 'clouds' ? (
                      <>
                        <span>Thin</span>
                        <span>Low</span>
                        <span>Mid</span>
                        <span>High Clouds</span>
                      </>
                    ) : mode === 'temp' ? (
                      <>
                        <span>Freezing</span>
                        <span>Cool</span>
                        <span>Mild</span>
                        <span>Warm</span>
                        <span>Hot</span>
                      </>
                    ) : (
                      <>
                        <span>Light</span>
                        <span>Moderate</span>
                        <span>Heavy</span>
                        <span>Storm</span>
                      </>
                    )}
                  </div>
                </div>

                {mode === 'live-radar' && echoStatus === 'clear' && (
                  <div className="map-radar-clear-note" role="status">
                    <span>Clear skies in view ·</span>
                    <button
                      type="button"
                      className="map-radar-inline-link"
                      onClick={() => onModeChange('temp')}
                    >
                      Temp
                    </button>
                    <span aria-hidden="true">/</span>
                    <button
                      type="button"
                      className="map-radar-inline-link"
                      onClick={() => onModeChange('clouds')}
                    >
                      Clouds
                    </button>
                  </div>
                )}
              </>
            )}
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

  function applyZoom(
    targetZoom: number,
    recenterTarget?: { lat: number; lng: number } | null
  ) {
    if (!map) {
      return;
    }
    const clampedZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, targetZoom));
    if (recenterTarget) {
      map.panTo(recenterTarget);
    }
    map.setZoom(clampedZoom);
    onZoomUpdate(clampedZoom);
  }

  function handleStepZoom(delta: number) {
    const baseZoom = map?.getZoom() ?? zoom;
    applyZoom(Math.round(baseZoom) + delta, null);
  }

  const isCityView = zoom >= 10;
  const isRegionView = zoom >= 4 && zoom <= 9;
  const isWorldView = zoom <= 3;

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
            onClick={() => applyZoom(CITY_ZOOM, coordinates)}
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
            onClick={() => applyZoom(REGION_ZOOM, coordinates)}
            title={`Zoom out to surrounding region (level ${REGION_ZOOM})`}
          >
            Region
          </button>
          <button
            type="button"
            className={`map-zoom-preset-btn${
              isWorldView ? ' map-zoom-preset-btn--active' : ''
            }`}
            aria-pressed={isWorldView}
            onClick={() => applyZoom(WORLD_ZOOM, WORLD_CENTER)}
            title="View all countries across the entire world"
          >
            World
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
  const [radarMode, setRadarMode] = useState<WeatherOverlayMode>('live-radar');
  const [radarOpacity, setRadarOpacity] = useState<number>(0.7);
  const [radarFrame, setRadarFrame] = useState<RadarFrame | null>(null);
  const [radarFrameIndex, setRadarFrameIndex] = useState<number>(0);
  const [isRadarPlaying, setIsRadarPlaying] = useState<boolean>(false);
  const [radarFetchedAt, setRadarFetchedAt] = useState<number>(0);
  const [radarStatus, setRadarStatus] = useState<RadarLoadStatus>('idle');
  const [radarError, setRadarError] = useState<string | null>(null);
  const [echoStatus, setEchoStatus] = useState<RadarEchoStatus>('checking');
  const [radarPanelCollapsed, setRadarPanelCollapsed] = useState<boolean>(false);
  const [autoZoomNonce, setAutoZoomNonce] = useState<number>(0);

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
      setRadarFrameIndex(Math.max(0, nextFrame.frames.length - 1));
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

  // Auto-refresh RainViewer timeline every 6 minutes while Live Radar is active
  useEffect(() => {
    if (!radarEnabled || radarMode !== 'live-radar') {
      return;
    }
    const timer = window.setInterval(() => {
      void loadRadarFrame();
    }, RADAR_STALE_MS);
    return () => window.clearInterval(timer);
  }, [radarEnabled, radarMode, loadRadarFrame]);

  // 2-hour RainViewer playback loop
  useEffect(() => {
    const frameCount = radarFrame?.frames.length ?? 0;
    if (
      !radarEnabled ||
      radarMode !== 'live-radar' ||
      !isRadarPlaying ||
      frameCount <= 1
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setRadarFrameIndex((prev) => (prev + 1) % frameCount);
    }, RADAR_PLAYBACK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [radarEnabled, radarMode, isRadarPlaying, radarFrame]);

  function handleToggleRadar() {
    if (radarEnabled) {
      setRadarEnabled(false);
      setIsRadarPlaying(false);
      return;
    }

    setRadarEnabled(true);
    setAutoZoomNonce((n) => n + 1);
    const isStale =
      !radarFrame || Date.now() - radarFetchedAt > RADAR_STALE_MS;
    if (isStale || radarStatus === 'error') {
      void loadRadarFrame();
    }
  }

  function handleModeChange(nextMode: WeatherOverlayMode) {
    setRadarMode(nextMode);
    if (nextMode !== 'live-radar') {
      setIsRadarPlaying(false);
      setEchoStatus('echoes');
    } else if (!radarFrame || Date.now() - radarFetchedAt > RADAR_STALE_MS) {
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

  const activeTimelinePoint =
    radarFrame && radarFrame.frames.length > 0
      ? radarFrame.frames[
          Math.min(radarFrame.frames.length - 1, Math.max(0, radarFrameIndex))
        ]
      : null;

  const activeOverlayMaxNativeZoom = getWeatherOverlayMaxNativeZoom(
    radarMode,
    radarFrame?.maxNativeZoom ?? 7
  );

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
                minZoom={MIN_ZOOM}
                maxZoom={MAX_ZOOM}
                restriction={WORLD_RESTRICTION}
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
                <RadarAutoZoomSync
                  zoomRequestNonce={autoZoomNonce}
                  onZoomApplied={setZoom}
                />
                <WeatherRadarOverlay
                  enabled={radarEnabled}
                  mode={radarMode}
                  baseLayer={baseLayer}
                  radarPath={activeTimelinePoint?.path ?? radarFrame?.path ?? null}
                  maxNativeZoom={activeOverlayMaxNativeZoom}
                  opacity={radarOpacity}
                  onEchoStatusChange={setEchoStatus}
                />
                <MapLabelsOverlay
                  enabled={radarEnabled}
                  baseLayer={baseLayer}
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
                    mode={radarMode}
                    onModeChange={handleModeChange}
                    radarStatus={radarStatus}
                    radarFrame={radarFrame}
                    activeFrameIndex={radarFrameIndex}
                    onFrameIndexChange={(nextIdx) => {
                      setIsRadarPlaying(false);
                      setRadarFrameIndex(nextIdx);
                    }}
                    isPlaying={isRadarPlaying}
                    onTogglePlay={() => setIsRadarPlaying((prev) => !prev)}
                    radarError={radarError}
                    radarOpacity={radarOpacity}
                    onOpacityChange={setRadarOpacity}
                    echoStatus={echoStatus}
                    collapsed={radarPanelCollapsed}
                    onToggleCollapsed={() =>
                      setRadarPanelCollapsed((prev) => !prev)
                    }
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
