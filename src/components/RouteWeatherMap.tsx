import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  ChevronDown,
  ChevronUp,
  CloudRain,
  Crosshair,
  Maximize2,
  Minimize2,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCw,
} from 'lucide-react';
import { formatTempCompact, type TemperatureUnit } from '../data/sampleWeather';
import {
  getSeverityColorHex,
  type EvaluatedCheckpoint,
  type RouteHazardSeverity,
  type RoutePlaceSuggestion,
} from '../data/routeWeather';
import {
  fetchLatestRadarFrame,
  NASA_LAYER_MAX_NATIVE_ZOOM,
  type RadarFrame,
  type WeatherOverlayMode,
} from '../services/weatherApi';

export type RouteBasemapId = 'street' | 'osm' | 'light' | 'topo';
export type RouteMapPickMode = 'inspect' | 'origin' | 'destination';
type RadarLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

interface BasemapLayerSpec {
  url: string;
  maxZoom: number;
  attribution: string;
  opacity?: number;
}

interface BasemapPreset {
  id: RouteBasemapId;
  label: string;
  fullName: string;
  layers: BasemapLayerSpec[];
}

const BASEMAP_STORAGE_KEY = 'coastal-mist-route-basemap-v1';
const TILE_ERROR_FALLBACK_THRESHOLD = 4;
const RADAR_STALE_MS = 6 * 60 * 1000;
const RADAR_PLAYBACK_INTERVAL_MS = 650;

const WEATHER_MODE_OPTIONS: Array<{
  id: WeatherOverlayMode;
  label: string;
  title: string;
}> = [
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

const BASEMAP_PRESETS: BasemapPreset[] = [
  {
    id: 'street',
    label: 'Street',
    fullName: 'Esri World Street',
    layers: [
      {
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
        maxZoom: 19,
        attribution:
          'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer">Esri</a>',
      },
    ],
  },
  {
    id: 'osm',
    label: 'OSM',
    fullName: 'OpenStreetMap',
    layers: [
      {
        url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        maxZoom: 19,
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
      },
    ],
  },
  {
    id: 'light',
    label: 'Light',
    fullName: 'Esri Light Gray',
    layers: [
      {
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        maxZoom: 16,
        attribution:
          'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer">Esri</a>',
      },
      {
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
        maxZoom: 16,
        attribution: '',
        opacity: 0.92,
      },
    ],
  },
  {
    id: 'topo',
    label: 'Topo',
    fullName: 'Esri World Topo',
    layers: [
      {
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
        maxZoom: 19,
        attribution:
          'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer">Esri</a>',
      },
    ],
  },
];

function loadStoredBasemap(): RouteBasemapId {
  try {
    const raw = window.localStorage.getItem(BASEMAP_STORAGE_KEY);
    if (raw === 'street' || raw === 'osm' || raw === 'light' || raw === 'topo') {
      return raw;
    }
  } catch {
    // Ignore storage access errors
  }
  return 'street';
}

function persistBasemap(id: RouteBasemapId): void {
  try {
    window.localStorage.setItem(BASEMAP_STORAGE_KEY, id);
  } catch {
    // Ignore storage access errors
  }
}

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

interface RouteWeatherMapProps {
  centerLat: number;
  centerLng: number;
  centerLabel: string;
  originName: string;
  destinationName: string;
  draftOrigin: RoutePlaceSuggestion | null;
  draftDestination: RoutePlaceSuggestion | null;
  geometry: Array<[number, number]>;
  checkpoints: EvaluatedCheckpoint[];
  selectedCheckpointId: string | null;
  unit: TemperatureUnit;
  routingProvider: string;
  hasRoute: boolean;
  isPlanning: boolean;
  pickMode: RouteMapPickMode;
  onPickModeChange: (mode: RouteMapPickMode) => void;
  onMapPickPoint: (
    lat: number,
    lng: number,
    target: 'origin' | 'destination'
  ) => void;
  onSelectCheckpoint: (checkpointId: string) => void;
}

const SEVERITY_PRIORITY: Record<RouteHazardSeverity, number> = {
  clear: 0,
  caution: 1,
  warning: 2,
  severe: 3,
};

function higherSeverity(
  a: RouteHazardSeverity,
  b: RouteHazardSeverity
): RouteHazardSeverity {
  return SEVERITY_PRIORITY[a] >= SEVERITY_PRIORITY[b] ? a : b;
}

function buildSafeMarkerElement(
  checkpoint: EvaluatedCheckpoint,
  unit: TemperatureUnit,
  isSelected: boolean
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = [
    'route-pin',
    `route-pin--${checkpoint.severity}`,
    isSelected ? 'route-pin--selected' : '',
    checkpoint.isOrigin ? 'route-pin--origin' : '',
    checkpoint.isDestination ? 'route-pin--destination' : '',
  ]
    .filter(Boolean)
    .join(' ');
  button.setAttribute(
    'aria-label',
    `${checkpoint.label}, ${checkpoint.etaLabel}, ${formatTempCompact(checkpoint.tempC, unit)}, ${checkpoint.condition}`
  );

  const emojiSpan = document.createElement('span');
  emojiSpan.className = 'route-pin-emoji';
  emojiSpan.setAttribute('aria-hidden', 'true');
  emojiSpan.textContent = checkpoint.emoji;

  const metaSpan = document.createElement('span');
  metaSpan.className = 'route-pin-meta';

  const tempSpan = document.createElement('span');
  tempSpan.className = 'route-pin-temp';
  tempSpan.textContent = formatTempCompact(checkpoint.tempC, unit);

  const etaSpan = document.createElement('span');
  etaSpan.className = 'route-pin-eta';
  etaSpan.textContent = checkpoint.isOrigin
    ? 'Start'
    : checkpoint.isDestination
      ? 'End'
      : checkpoint.etaLabel;

  metaSpan.appendChild(tempSpan);
  metaSpan.appendChild(etaSpan);

  button.appendChild(emojiSpan);
  button.appendChild(metaSpan);

  return button;
}

function buildDraftEndpointPin(
  role: 'origin' | 'destination',
  place: RoutePlaceSuggestion
): HTMLDivElement {
  const wrapper = document.createElement('div');
  wrapper.className =
    role === 'origin'
      ? 'route-draft-pin route-draft-pin--origin'
      : 'route-draft-pin route-draft-pin--destination';
  wrapper.setAttribute(
    'aria-label',
    `${role === 'origin' ? 'Origin' : 'Destination'}: ${place.name}`
  );

  const tagSpan = document.createElement('span');
  tagSpan.className = 'route-draft-pin-tag';
  tagSpan.textContent = role === 'origin' ? 'Start' : 'End';

  const nameSpan = document.createElement('span');
  nameSpan.className = 'route-draft-pin-name';
  nameSpan.textContent = place.name;

  wrapper.appendChild(tagSpan);
  wrapper.appendChild(nameSpan);

  return wrapper;
}

export function RouteWeatherMap({
  centerLat,
  centerLng,
  centerLabel,
  originName,
  destinationName,
  draftOrigin,
  draftDestination,
  geometry,
  checkpoints,
  selectedCheckpointId,
  unit,
  routingProvider,
  hasRoute,
  isPlanning,
  pickMode,
  onPickModeChange,
  onMapPickPoint,
  onSelectCheckpoint,
}: RouteWeatherMapProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [basemapId, setBasemapId] = useState<RouteBasemapId>(loadStoredBasemap);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);

  // Keyless 3-mode weather overlay state (0 Google Maps credits)
  const [radarEnabled, setRadarEnabled] = useState<boolean>(false);
  const [radarMode, setRadarMode] = useState<WeatherOverlayMode>('live-radar');
  const [radarOpacity, setRadarOpacity] = useState<number>(0.7);
  const [radarFrame, setRadarFrame] = useState<RadarFrame | null>(null);
  const [radarFrameIndex, setRadarFrameIndex] = useState<number>(0);
  const [isRadarPlaying, setIsRadarPlaying] = useState<boolean>(false);
  const [radarFetchedAt, setRadarFetchedAt] = useState<number>(0);
  const [radarStatus, setRadarStatus] = useState<RadarLoadStatus>('idle');
  const [radarError, setRadarError] = useState<string | null>(null);
  const [radarPanelCollapsed, setRadarPanelCollapsed] = useState<boolean>(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const baseLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const weatherLayerRef = useRef<L.TileLayer | null>(null);
  const globalRainCompanionRef = useRef<L.TileLayer | null>(null);
  const weatherLabelsLayerRef = useRef<L.TileLayer | null>(null);
  const routeLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const markerLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const routeBoundsRef = useRef<L.LatLngBounds | null>(null);
  const lastRouteSignatureRef = useRef<string>('');
  const lastDraftSignatureRef = useRef<string>('');
  const skipNextCheckpointPanRef = useRef<boolean>(false);
  const tileErrorCountRef = useRef<number>(0);
  const fallbackTriggeredRef = useRef<boolean>(false);

  const onSelectRef = useRef(onSelectCheckpoint);
  onSelectRef.current = onSelectCheckpoint;

  const pickModeRef = useRef<RouteMapPickMode>(pickMode);
  pickModeRef.current = pickMode;

  const onMapPickPointRef = useRef(onMapPickPoint);
  onMapPickPointRef.current = onMapPickPoint;

  const activeBasemap =
    BASEMAP_PRESETS.find((preset) => preset.id === basemapId) ??
    BASEMAP_PRESETS[0];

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
          : 'Live radar feed temporarily unavailable.'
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

  // 2-hour RainViewer animation loop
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

  const fitMapView = useCallback(() => {
    const map = mapInstanceRef.current;
    if (!map) {
      return;
    }

    const bounds = routeBoundsRef.current;
    if (bounds && bounds.isValid()) {
      map.fitBounds(bounds, {
        padding: [42, 42],
        maxZoom: 13,
        animate: true,
      });
      return;
    }

    if (draftOrigin && draftDestination) {
      const draftBounds = L.latLngBounds([
        [draftOrigin.lat, draftOrigin.lng],
        [draftDestination.lat, draftDestination.lng],
      ]);
      map.fitBounds(draftBounds, {
        padding: [56, 56],
        maxZoom: 12,
        animate: true,
      });
      return;
    }

    if (draftOrigin) {
      map.setView([draftOrigin.lat, draftOrigin.lng], 10, { animate: true });
      return;
    }

    if (draftDestination) {
      map.setView([draftDestination.lat, draftDestination.lng], 10, {
        animate: true,
      });
      return;
    }

    map.setView([centerLat, centerLng], 10, { animate: true });
  }, [centerLat, centerLng, draftOrigin, draftDestination]);

  // Initialize Leaflet map once + dedicated weatherOverlayPane (z-index 320)
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapInstanceRef.current) {
      return;
    }

    const map = L.map(container, {
      zoomControl: false,
      attributionControl: true,
      scrollWheelZoom: true,
      minZoom: 2,
      maxZoom: 19,
      worldCopyJump: false,
      maxBounds: [
        [-80, -180],
        [84, 180],
      ],
      maxBoundsViscosity: 0.9,
    });

    // Dedicated pane sits above basemap tiles (200) and below labels (360), route polyline (400) & ETA pins (600)
    // Multiply blending keeps dark city names, borders, and highway shields razor-sharp under rain/clouds
    const weatherPane = map.createPane('weatherOverlayPane');
    weatherPane.style.zIndex = '320';
    weatherPane.style.pointerEvents = 'none';
    weatherPane.style.mixBlendMode = 'multiply';

    // Crisp Country & City Labels pane sits directly above weather tiles (320) and below route line (400)
    const labelsPane = map.createPane('weatherLabelsPane');
    labelsPane.style.zIndex = '360';
    labelsPane.style.pointerEvents = 'none';

    baseLayerGroupRef.current = L.layerGroup().addTo(map);
    routeLayerGroupRef.current = L.layerGroup().addTo(map);
    markerLayerGroupRef.current = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;

    map.setView([centerLat, centerLng], 10);

    const handleMapClick = (event: L.LeafletMouseEvent) => {
      const currentMode = pickModeRef.current;
      if (currentMode === 'inspect') {
        return;
      }
      const lat = Math.round(event.latlng.lat * 10000) / 10000;
      const lng = Math.round(event.latlng.lng * 10000) / 10000;
      onMapPickPointRef.current(lat, lng, currentMode);
    };

    map.on('click', handleMapClick);

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      map.off('click', handleMapClick);
      map.remove();
      mapInstanceRef.current = null;
      baseLayerGroupRef.current = null;
      weatherLayerRef.current = null;
      globalRainCompanionRef.current = null;
      weatherLabelsLayerRef.current = null;
      routeLayerGroupRef.current = null;
      markerLayerGroupRef.current = null;
    };
  }, []);

  // Swap keyless basemap tile layers + automatic Esri <-> OSM tileerror fallback
  useEffect(() => {
    const map = mapInstanceRef.current;
    const baseGroup = baseLayerGroupRef.current;
    if (!map || !baseGroup) {
      return;
    }

    baseGroup.clearLayers();
    tileErrorCountRef.current = 0;

    const preset =
      BASEMAP_PRESETS.find((item) => item.id === basemapId) ??
      BASEMAP_PRESETS[0];

    preset.layers.forEach((spec, idx) => {
      const tileLayer = L.tileLayer(spec.url, {
        maxZoom: spec.maxZoom,
        attribution: spec.attribution,
        opacity: spec.opacity ?? 1,
        noWrap: true,
      });

      if (idx === 0) {
        tileLayer.on('tileerror', () => {
          tileErrorCountRef.current += 1;
          if (
            tileErrorCountRef.current >= TILE_ERROR_FALLBACK_THRESHOLD &&
            !fallbackTriggeredRef.current
          ) {
            fallbackTriggeredRef.current = true;
            const nextFallback: RouteBasemapId =
              basemapId === 'osm' ? 'street' : 'osm';
            const fallbackPreset = BASEMAP_PRESETS.find(
              (item) => item.id === nextFallback
            );
            setFallbackNotice(
              `${preset.fullName} tiles were slow or blocked — switched to ${fallbackPreset?.fullName ?? 'OpenStreetMap'}.`
            );
            setBasemapId(nextFallback);
          }
        });
      }

      tileLayer.addTo(baseGroup);
    });
  }, [basemapId]);

  const activeTimelinePoint =
    radarFrame && radarFrame.frames.length > 0
      ? radarFrame.frames[
          Math.min(radarFrame.frames.length - 1, Math.max(0, radarFrameIndex))
        ]
      : null;

  const activeRadarPath = activeTimelinePoint?.path ?? radarFrame?.path ?? null;

  // Mount crisp Country & City Labels above weather tiles (z-index 360) whenever Radar is active
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) {
      return;
    }

    if (!radarEnabled) {
      if (weatherLabelsLayerRef.current) {
        map.removeLayer(weatherLabelsLayerRef.current);
        weatherLabelsLayerRef.current = null;
      }
      return;
    }

    if (!weatherLabelsLayerRef.current) {
      const labelsLayer = L.tileLayer('/api/map-labels/tile/light/{z}/{x}/{y}', {
        pane: 'weatherLabelsPane',
        maxNativeZoom: 18,
        maxZoom: 19,
        minZoom: 2,
        noWrap: true,
        updateWhenIdle: false,
      });
      labelsLayer.addTo(map);
      weatherLabelsLayerRef.current = labelsLayer;
    }
  }, [radarEnabled]);

  // Mount worldwide NASA Global Rain companion beneath Live Radar so every country has coverage
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) {
      return;
    }

    const shouldMountCompanion = radarEnabled && radarMode === 'live-radar';
    if (!shouldMountCompanion) {
      if (globalRainCompanionRef.current) {
        map.removeLayer(globalRainCompanionRef.current);
        globalRainCompanionRef.current = null;
      }
      return;
    }

    if (!globalRainCompanionRef.current) {
      const companion = L.tileLayer(
        '/api/weather-layer/tile/global-rain/{z}/{x}/{y}',
        {
          pane: 'weatherOverlayPane',
          maxNativeZoom: NASA_LAYER_MAX_NATIVE_ZOOM,
          maxZoom: 19,
          minZoom: 2,
          noWrap: true,
          opacity: radarOpacity * 0.72,
          zIndex: 1,
          updateWhenIdle: false,
          keepBuffer: 2,
        }
      );
      companion.addTo(map);
      globalRainCompanionRef.current = companion;
    }
  }, [radarEnabled, radarMode]);

  // Mount & crossfade keyless weather overlay layer (Live Radar / NASA Global Rain / NASA Clouds / NASA Temp)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) {
      return;
    }

    const previousLayer = weatherLayerRef.current;

    if (!radarEnabled) {
      if (previousLayer) {
        map.removeLayer(previousLayer);
        weatherLayerRef.current = null;
      }
      return;
    }

    let tileUrlTemplate: string | null = null;
    let maxNativeZoom = NASA_LAYER_MAX_NATIVE_ZOOM;

    if (radarMode === 'live-radar') {
      if (activeRadarPath) {
        tileUrlTemplate = `/api/radar/tile/{z}/{x}/{y}?path=${encodeURIComponent(activeRadarPath)}`;
        maxNativeZoom = radarFrame?.maxNativeZoom ?? 7;
      }
    } else {
      tileUrlTemplate = `/api/weather-layer/tile/${radarMode}/{z}/{x}/{y}`;
      maxNativeZoom = NASA_LAYER_MAX_NATIVE_ZOOM;
    }

    if (!tileUrlTemplate) {
      if (previousLayer) {
        map.removeLayer(previousLayer);
        weatherLayerRef.current = null;
      }
      return;
    }

    const nextLayer = L.tileLayer(tileUrlTemplate, {
      pane: 'weatherOverlayPane',
      maxNativeZoom,
      maxZoom: 19,
      minZoom: 2,
      noWrap: true,
      opacity: radarOpacity,
      zIndex: 2,
      updateWhenIdle: false,
      keepBuffer: 2,
    });

    nextLayer.addTo(map);
    weatherLayerRef.current = nextLayer;

    let cleanupTimer: number | null = null;
    const removePrevious = () => {
      if (previousLayer && map.hasLayer(previousLayer)) {
        map.removeLayer(previousLayer);
      }
      if (cleanupTimer !== null) {
        window.clearTimeout(cleanupTimer);
        cleanupTimer = null;
      }
    };

    if (previousLayer) {
      nextLayer.once('load', removePrevious);
      cleanupTimer = window.setTimeout(removePrevious, 450);
    }

    return () => {
      if (cleanupTimer !== null) {
        window.clearTimeout(cleanupTimer);
      }
      if (previousLayer && map.hasLayer(previousLayer)) {
        map.removeLayer(previousLayer);
      }
    };
  }, [radarEnabled, radarMode, activeRadarPath, radarFrame?.maxNativeZoom]);

  // Update active weather layer opacity directly without re-fetching tiles
  useEffect(() => {
    weatherLayerRef.current?.setOpacity(radarOpacity);
    globalRainCompanionRef.current?.setOpacity(radarOpacity * 0.72);
  }, [radarOpacity]);

  // Render either plotted weather route + ETA pins OR draft Start/End pins
  useEffect(() => {
    const map = mapInstanceRef.current;
    const routeLayer = routeLayerGroupRef.current;
    const markerLayer = markerLayerGroupRef.current;

    if (!map || !routeLayer || !markerLayer) {
      return;
    }

    routeLayer.clearLayers();
    markerLayer.clearLayers();

    if (hasRoute && geometry.length >= 2 && checkpoints.length > 0) {
      // Subtle white halo beneath colored segments for crisp map contrast
      L.polyline(geometry, {
        color: '#ffffff',
        weight: 9,
        opacity: 0.9,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(routeLayer);

      // Render each leg between consecutive checkpoints colored by road-weather severity
      for (let i = 0; i < checkpoints.length - 1; i += 1) {
        const startCp = checkpoints[i];
        const endCp = checkpoints[i + 1];
        const startIdx = Math.max(
          0,
          Math.min(geometry.length - 1, startCp.geometryIndex)
        );
        const endIdx = Math.max(
          startIdx + 1,
          Math.min(geometry.length - 1, endCp.geometryIndex)
        );
        const slice = geometry.slice(startIdx, endIdx + 1);
        if (slice.length < 2) {
          continue;
        }

        const legSeverity = higherSeverity(startCp.severity, endCp.severity);
        L.polyline(slice, {
          color: getSeverityColorHex(legSeverity),
          weight: 5,
          opacity: 0.95,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(routeLayer);
      }

      // Place safe DOM checkpoint pins along the route
      for (const cp of checkpoints) {
        const isSelected = cp.id === selectedCheckpointId;
        const pinElement = buildSafeMarkerElement(cp, unit, isSelected);
        pinElement.addEventListener('click', (event) => {
          event.stopPropagation();
          onSelectRef.current(cp.id);
        });

        const divIcon = L.divIcon({
          className: 'route-pin-wrapper',
          html: pinElement,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });

        L.marker([cp.lat, cp.lng], {
          icon: divIcon,
          zIndexOffset: isSelected
            ? 600
            : cp.isOrigin || cp.isDestination
              ? 300
              : 100,
        }).addTo(markerLayer);
      }

      const bounds = L.latLngBounds(geometry);
      routeBoundsRef.current = bounds;

      const first = geometry[0];
      const last = geometry[geometry.length - 1];
      const signature = `${first[0]},${first[1]}->${last[0]},${last[1]}:${geometry.length}`;
      if (signature !== lastRouteSignatureRef.current) {
        lastRouteSignatureRef.current = signature;
        skipNextCheckpointPanRef.current = true;
        window.requestAnimationFrame(() => {
          map.invalidateSize({ animate: false });
          if (bounds.isValid()) {
            map.fitBounds(bounds, {
              padding: [42, 42],
              maxZoom: 13,
              animate: false,
            });
          }
        });
      }
      return;
    }

    // No active route yet: show live draft Origin & Destination pins on the map
    routeBoundsRef.current = null;
    lastRouteSignatureRef.current = '';

    if (draftOrigin && draftDestination) {
      L.polyline(
        [
          [draftOrigin.lat, draftOrigin.lng],
          [draftDestination.lat, draftDestination.lng],
        ],
        {
          color: '#0b7285',
          weight: 3,
          opacity: 0.65,
          dashArray: '7 7',
        }
      ).addTo(routeLayer);
    }

    if (draftOrigin) {
      const originEl = buildDraftEndpointPin('origin', draftOrigin);
      const originIcon = L.divIcon({
        className: 'route-pin-wrapper',
        html: originEl,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      L.marker([draftOrigin.lat, draftOrigin.lng], {
        icon: originIcon,
        zIndexOffset: 250,
      }).addTo(markerLayer);
    }

    if (draftDestination) {
      const destEl = buildDraftEndpointPin('destination', draftDestination);
      const destIcon = L.divIcon({
        className: 'route-pin-wrapper',
        html: destEl,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      L.marker([draftDestination.lat, draftDestination.lng], {
        icon: destIcon,
        zIndexOffset: 280,
      }).addTo(markerLayer);
    }

    const draftSig = `${draftOrigin ? `${draftOrigin.lat},${draftOrigin.lng}` : 'none'}|${draftDestination ? `${draftDestination.lat},${draftDestination.lng}` : 'none'}|${centerLat},${centerLng}`;
    if (draftSig !== lastDraftSignatureRef.current) {
      lastDraftSignatureRef.current = draftSig;
      window.requestAnimationFrame(() => {
        map.invalidateSize();
        if (draftOrigin && draftDestination) {
          const draftBounds = L.latLngBounds([
            [draftOrigin.lat, draftOrigin.lng],
            [draftDestination.lat, draftDestination.lng],
          ]);
          map.fitBounds(draftBounds, {
            padding: [56, 56],
            maxZoom: 12,
            animate: true,
          });
        } else if (draftOrigin) {
          map.setView([draftOrigin.lat, draftOrigin.lng], 10, { animate: false });
        } else if (draftDestination) {
          map.setView([draftDestination.lat, draftDestination.lng], 10, {
            animate: false,
          });
        } else {
          map.setView([centerLat, centerLng], 10, { animate: false });
        }
      });
    }
  }, [
    hasRoute,
    geometry,
    checkpoints,
    selectedCheckpointId,
    unit,
    draftOrigin,
    draftDestination,
    centerLat,
    centerLng,
  ]);

  // Smoothly pan to newly selected checkpoint when clicked in timeline
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !hasRoute || !selectedCheckpointId) {
      return;
    }
    if (skipNextCheckpointPanRef.current) {
      skipNextCheckpointPanRef.current = false;
      return;
    }
    const target = checkpoints.find((cp) => cp.id === selectedCheckpointId);
    if (!target) {
      return;
    }
    map.panTo([target.lat, target.lng], { animate: true, duration: 0.35 });
  }, [hasRoute, selectedCheckpointId, checkpoints]);

  // Handle fullscreen body lock, Esc shortcut, and Leaflet resize invalidation
  useEffect(() => {
    if (!isFullscreen) {
      return;
    }

    document.body.classList.add('map-fullscreen-open');

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsFullscreen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.classList.remove('map-fullscreen-open');
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isFullscreen]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) {
      return;
    }
    const timer = window.setTimeout(() => {
      map.invalidateSize();
      if (routeBoundsRef.current?.isValid()) {
        map.fitBounds(routeBoundsRef.current, {
          padding: [48, 48],
          maxZoom: 13,
          animate: false,
        });
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [isFullscreen]);

  const handleSelectBasemap = (nextId: RouteBasemapId) => {
    fallbackTriggeredRef.current = false;
    setFallbackNotice(null);
    setBasemapId(nextId);
    persistBasemap(nextId);
  };

  const handleToggleRadar = () => {
    if (radarEnabled) {
      setRadarEnabled(false);
      setIsRadarPlaying(false);
      return;
    }
    setRadarEnabled(true);
    const isStale =
      !radarFrame || Date.now() - radarFetchedAt > RADAR_STALE_MS;
    if (isStale || radarStatus === 'error') {
      void loadRadarFrame();
    }
  };

  const handleRadarModeChange = (nextMode: WeatherOverlayMode) => {
    setRadarMode(nextMode);
    if (nextMode !== 'live-radar') {
      setIsRadarPlaying(false);
    } else if (!radarFrame || Date.now() - radarFetchedAt > RADAR_STALE_MS) {
      void loadRadarFrame();
    }
  };

  const handleZoomIn = () => {
    mapInstanceRef.current?.zoomIn();
  };

  const handleZoomOut = () => {
    mapInstanceRef.current?.zoomOut();
  };

  const frames = radarFrame?.frames ?? [];
  const clampedFrameIdx =
    frames.length > 0
      ? Math.min(frames.length - 1, Math.max(0, radarFrameIndex))
      : 0;
  const isLatestFrame =
    frames.length > 0 && clampedFrameIdx === frames.length - 1;
  const opacityPercent = Math.round(radarOpacity * 100);
  const showRadarError =
    radarMode === 'live-radar' && radarStatus === 'error' && !radarFrame;
  const showRadarLoading =
    radarMode === 'live-radar' && radarStatus === 'loading' && !radarFrame;

  const mapTitle = hasRoute
    ? `${originName} to ${destinationName}`
    : draftOrigin
      ? `Route Map · Centered near ${draftOrigin.name}`
      : `Route Map · ${centerLabel}`;

  const mapSubtitle = isPlanning
    ? 'Calculating highway route and hourly ETA weather…'
    : pickMode === 'origin'
      ? 'Click anywhere on the map to place your Start pin'
      : pickMode === 'destination'
        ? 'Click anywhere on the map to place your Destination pin'
        : hasRoute
          ? 'Click any checkpoint pin to inspect ETA weather'
          : 'Switch to Set Start or Set End to drop pins directly on the map';

  return (
    <div
      className={
        isFullscreen
          ? 'route-map-card route-map-card--fullscreen'
          : 'route-map-card'
      }
    >
      <div className="route-map-header">
        <div className="route-map-title-group">
          <h3 className="route-map-title">{mapTitle}</h3>
          <p className="route-map-subtitle">{mapSubtitle}</p>
        </div>

        <div className="route-map-header-actions">
          <div
            className="route-pick-segmented"
            role="group"
            aria-label="Map click action"
          >
            <button
              type="button"
              className={
                pickMode === 'inspect'
                  ? 'route-pick-btn route-pick-btn--active'
                  : 'route-pick-btn'
              }
              aria-pressed={pickMode === 'inspect'}
              onClick={() => onPickModeChange('inspect')}
            >
              Inspect
            </button>
            <button
              type="button"
              className={
                pickMode === 'origin'
                  ? 'route-pick-btn route-pick-btn--active'
                  : 'route-pick-btn'
              }
              aria-pressed={pickMode === 'origin'}
              onClick={() => onPickModeChange('origin')}
            >
              Set Start
            </button>
            <button
              type="button"
              className={
                pickMode === 'destination'
                  ? 'route-pick-btn route-pick-btn--active'
                  : 'route-pick-btn'
              }
              aria-pressed={pickMode === 'destination'}
              onClick={() => onPickModeChange('destination')}
            >
              Set End
            </button>
          </div>

          {hasRoute && (
            <div
              className="route-map-legend"
              aria-label="Route weather severity colors"
            >
              <span className="route-legend-item">
                <span
                  className="route-legend-swatch route-legend-swatch--clear"
                  aria-hidden="true"
                />
                <span>Clear</span>
              </span>
              <span className="route-legend-item">
                <span
                  className="route-legend-swatch route-legend-swatch--caution"
                  aria-hidden="true"
                />
                <span>Caution</span>
              </span>
              <span className="route-legend-item">
                <span
                  className="route-legend-swatch route-legend-swatch--warning"
                  aria-hidden="true"
                />
                <span>Warning</span>
              </span>
              <span className="route-legend-item">
                <span
                  className="route-legend-swatch route-legend-swatch--severe"
                  aria-hidden="true"
                />
                <span>Severe</span>
              </span>
            </div>
          )}

          {isFullscreen && (
            <button
              type="button"
              className="route-map-exit-btn"
              onClick={() => setIsFullscreen(false)}
              aria-label="Exit fullscreen route map"
            >
              <Minimize2 size={15} aria-hidden="true" />
              <span>Exit</span>
            </button>
          )}
        </div>
      </div>

      <div
        className={
          pickMode === 'inspect'
            ? 'route-map-canvas-wrap'
            : 'route-map-canvas-wrap route-map-canvas-wrap--picking'
        }
      >
        <div
          ref={mapContainerRef}
          className="route-map-canvas"
          aria-label={
            hasRoute
              ? `Interactive weather route map from ${originName} to ${destinationName}`
              : `Interactive route map centered near ${draftOrigin?.name ?? centerLabel}`
          }
        />

        {/* Top-left Zoom / Fit / Fullscreen Controls */}
        <div
          className="route-map-controls"
          role="group"
          aria-label="Route map controls"
        >
          <button
            type="button"
            className="route-map-ctrl-btn"
            onClick={handleZoomIn}
            aria-label="Zoom in route map"
            title="Zoom in"
          >
            <Plus size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="route-map-ctrl-btn"
            onClick={handleZoomOut}
            aria-label="Zoom out route map"
            title="Zoom out"
          >
            <Minus size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="route-map-ctrl-btn"
            onClick={fitMapView}
            aria-label={
              hasRoute ? 'Fit entire route in view' : 'Recenter map on pins'
            }
            title={hasRoute ? 'Fit entire route' : 'Recenter map'}
          >
            <Crosshair size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={
              isFullscreen
                ? 'route-map-ctrl-btn route-map-ctrl-btn--active'
                : 'route-map-ctrl-btn'
            }
            onClick={() => setIsFullscreen((prev) => !prev)}
            aria-label={
              isFullscreen
                ? 'Exit fullscreen map'
                : 'Expand route map to full window'
            }
            aria-pressed={isFullscreen}
            title={isFullscreen ? 'Exit fullscreen (Esc)' : 'Full window map'}
          >
            {isFullscreen ? (
              <Minimize2 size={15} aria-hidden="true" />
            ) : (
              <Maximize2 size={15} aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Top-right Keyless Basemap Switcher + Radar Toggle */}
        <div
          className="route-map-top-right"
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <div
            className="route-basemap-switcher"
            role="group"
            aria-label="Route map basemap style"
          >
            {BASEMAP_PRESETS.map((preset) => {
              const isActive = preset.id === basemapId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={
                    isActive
                      ? 'route-basemap-btn route-basemap-btn--active'
                      : 'route-basemap-btn'
                  }
                  aria-pressed={isActive}
                  onClick={() => handleSelectBasemap(preset.id)}
                  title={`Switch to ${preset.fullName}`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className={
              radarEnabled
                ? 'route-radar-toggle-btn route-radar-toggle-btn--active'
                : 'route-radar-toggle-btn'
            }
            aria-pressed={radarEnabled}
            onClick={handleToggleRadar}
            title={
              radarEnabled
                ? 'Hide weather radar and satellite overlay'
                : 'Overlay live radar, NASA global rain, or cloud cover'
            }
          >
            <CloudRain size={15} strokeWidth={2.1} aria-hidden="true" />
            <span>
              {radarEnabled && radarStatus === 'loading' ? 'Radar…' : 'Radar'}
            </span>
          </button>
        </div>

        {/* Bottom-left 3-Mode Keyless Weather Overlay Control Panel */}
        {radarEnabled && (
          <div
            className={
              radarPanelCollapsed
                ? 'route-radar-panel map-radar-panel--collapsed weather-reveal'
                : 'route-radar-panel weather-reveal'
            }
            role="region"
            aria-label="Route map radar and satellite controls"
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
          >
            {radarPanelCollapsed ? (
              <div className="map-radar-collapsed-row">
                <span className="map-radar-collapsed-label">
                  {WEATHER_MODE_OPTIONS.find((opt) => opt.id === radarMode)
                    ?.label ?? 'Live Radar'}
                  {radarMode === 'live-radar' && activeTimelinePoint
                    ? ` · ${formatRadarTimestamp(activeTimelinePoint.time)}`
                    : ''}
                </span>
                <button
                  type="button"
                  className="map-radar-collapse-btn"
                  onClick={() => setRadarPanelCollapsed(false)}
                  aria-label="Expand route radar controls"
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
                    aria-label="Route weather overlay source"
                  >
                    {WEATHER_MODE_OPTIONS.map((option) => {
                      const isActive = radarMode === option.id;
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
                          onClick={() => handleRadarModeChange(option.id)}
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
                      htmlFor="route-radar-opacity"
                    >
                      <input
                        id="route-radar-opacity"
                        type="range"
                        className="map-radar-slider"
                        min={20}
                        max={90}
                        step={5}
                        value={opacityPercent}
                        aria-label="Route radar overlay opacity"
                        title={`Overlay opacity: ${opacityPercent}%`}
                        onChange={(event) =>
                          setRadarOpacity(Number(event.target.value) / 100)
                        }
                      />
                      <span className="map-radar-opacity-value">
                        {opacityPercent}%
                      </span>
                    </label>

                    <button
                      type="button"
                      className="map-radar-collapse-btn"
                      onClick={() => setRadarPanelCollapsed(true)}
                      aria-label="Minimize route radar controls"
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
                      onClick={() => void loadRadarFrame()}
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
                    {radarMode === 'live-radar' && frames.length > 0 && (
                      <div className="map-radar-playback">
                        <button
                          type="button"
                          className="map-radar-play-btn"
                          onClick={() => setIsRadarPlaying((prev) => !prev)}
                          aria-label={
                            isRadarPlaying
                              ? 'Pause 2-hour radar animation'
                              : 'Play 2-hour radar animation'
                          }
                        >
                          {isRadarPlaying ? (
                            <Pause size={12} aria-hidden="true" />
                          ) : (
                            <Play size={12} aria-hidden="true" />
                          )}
                          <span>{isRadarPlaying ? 'Pause' : 'Play 2h'}</span>
                        </button>

                        <input
                          type="range"
                          className="map-radar-timeline-slider"
                          min={0}
                          max={Math.max(0, frames.length - 1)}
                          step={1}
                          value={clampedFrameIdx}
                          aria-label="Route radar time frame"
                          onChange={(event) => {
                            setIsRadarPlaying(false);
                            setRadarFrameIndex(Number(event.target.value));
                          }}
                        />

                        <span className="map-radar-time">
                          {activeTimelinePoint
                            ? formatRadarTimestamp(activeTimelinePoint.time)
                            : 'Live'}
                          {isLatestFrame ? ' · Live' : ''}
                        </span>
                      </div>
                    )}

                    {radarMode === 'global-rain' && (
                      <div className="map-radar-meta-line">
                        NASA IMERG Satellite · All countries &amp; oceans
                      </div>
                    )}

                    {radarMode === 'clouds' && (
                      <div className="map-radar-meta-line">
                        NASA MODIS Satellite · Full-globe cloud cover
                      </div>
                    )}

                    {radarMode === 'temp' && (
                      <div className="map-radar-meta-line">
                        NASA AIRS Satellite · Global surface temperature (all countries)
                      </div>
                    )}

                    <div className="map-radar-legend">
                      <div
                        className={
                          radarMode === 'clouds'
                            ? 'map-radar-scale-bar map-radar-scale-bar--clouds'
                            : radarMode === 'temp'
                              ? 'map-radar-scale-bar map-radar-scale-bar--temp'
                              : 'map-radar-scale-bar'
                        }
                        aria-hidden="true"
                      />
                      <div className="map-radar-scale-labels">
                        {radarMode === 'clouds' ? (
                          <>
                            <span>Thin</span>
                            <span>Low</span>
                            <span>Mid</span>
                            <span>High Clouds</span>
                          </>
                        ) : radarMode === 'temp' ? (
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
                  </>
                )}
              </>
            )}
          </div>
        )}
      </div>

      <div className="route-map-footer">
        <span>
          {fallbackNotice
            ? fallbackNotice
            : hasRoute
              ? `Basemap: ${activeBasemap.fullName} · Routing via ${routingProvider} · Hourly weather via Open-Meteo (zero API key)`
              : `Basemap: ${activeBasemap.fullName} (zero API key) · Click the map to drop ${pickMode === 'origin' ? 'Start' : 'Destination'} pin`}
        </span>
      </div>
    </div>
  );
}
