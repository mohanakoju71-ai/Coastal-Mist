import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { CloudSun, Route, Wind } from 'lucide-react';
import {
  DEFAULT_CITY_ID,
  SAMPLE_CITIES,
  findCityByQuery,
  getActiveWeatherAlert,
  getHourlyForecast,
  getWeatherMood,
  type CityWeather,
  type SearchHistoryEntry,
  type TemperatureUnit,
} from './data/sampleWeather';
import {
  WeatherApiError,
  fetchAirQuality,
  fetchApproximateLocation,
  fetchLiveWeatherByCity,
  fetchLiveWeatherByCoords,
  fetchMapsConfig,
  type AirQualityData,
} from './services/weatherApi';
import type { RoutePlaceSuggestion } from './data/routeWeather';
import {
  checkWatchlistCities,
  fetchClimateContext,
  type ClimateContextData,
  type WatchlistLiveSnapshot,
} from './services/intelligenceApi';
import {
  dispatchWatchlistNotifications,
  evaluateAllWatchlist,
  loadWatchlistAutoCheck,
  loadWatchlistCities,
  saveWatchlistAutoCheck,
  saveWatchlistCities,
  type WatchlistCity,
} from './data/watchlistAlerts';
import type { ShareCardPayload } from './utils/shareCardCanvas';
import {
  buildCityShareUrl,
  copyTextToClipboard,
  parseInitialDeepLink,
} from './utils/deepLinks';
import { WeatherAlertBanner } from './components/WeatherAlertBanner';
import {
  SearchBar,
  type AppErrorState,
  type SavedCityEntry,
} from './components/SearchBar';
import { CurrentWeatherCard } from './components/CurrentWeatherCard';
import { HourlyForecastRow } from './components/HourlyForecastRow';
import { ForecastRow } from './components/ForecastRow';
import { AirQualitySection } from './components/AirQualitySection';
import {
  AirQualitySummaryCard,
  type AqiLoadStatus,
} from './components/AirQualitySummaryCard';
import { WeatherLocationMap } from './components/WeatherLocationMap';
import { WeatherSkeleton } from './components/WeatherSkeleton';
import { WeatherInsightsRow } from './components/WeatherInsightsRow';
import {
  RoutePlannerSection,
  type RouteTripHandoff,
} from './components/RoutePlannerSection';
import { MultiCityComparisonSection } from './components/MultiCityComparisonSection';
import { WatchlistAlertsSection } from './components/WatchlistAlertsSection';
import { ExportCardModal } from './components/ExportCardModal';
import { OfflineIndicator } from './components/OfflineIndicator';

type AppView =
  | 'weather'
  | 'air-quality'
  | 'route-planner'
  | 'compare'
  | 'alerts';

const SEARCH_HISTORY_KEY = 'coastal-mist-search-history-v1';
const SAVED_CITIES_STORAGE_KEY = 'coastal-mist-saved-cities-v1';
const UNIT_STORAGE_KEY = 'coastal-mist-unit-v1';
const LAST_CITY_STORAGE_KEY = 'coastal-mist-last-city-v1';
const OFFLINE_SNAPSHOT_KEY = 'coastal-mist-offline-snapshot-v1';
const MAX_HISTORY_ITEMS = 8;
const MAX_SAVED_CITIES = 12;
const MIN_SKELETON_MS = 450;

interface StoredLastCity {
  city: string;
  region: string;
  country: string;
  lat: number;
  lng: number;
}

interface OfflineForecastSnapshot {
  savedAtUtc: string;
  weather: CityWeather;
  airQuality: AirQualityData | null;
}

function loadOfflineSnapshot(): OfflineForecastSnapshot | null {
  try {
    const raw = window.localStorage.getItem(OFFLINE_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineForecastSnapshot> | null;
    if (
      !parsed ||
      typeof parsed.savedAtUtc !== 'string' ||
      !parsed.weather ||
      typeof parsed.weather.city !== 'string' ||
      !Array.isArray(parsed.weather.forecast) ||
      parsed.weather.forecast.length === 0 ||
      typeof parsed.weather.coordinates?.lat !== 'number' ||
      typeof parsed.weather.coordinates?.lng !== 'number'
    ) {
      return null;
    }
    return {
      savedAtUtc: parsed.savedAtUtc,
      weather: parsed.weather as CityWeather,
      airQuality:
        parsed.airQuality && typeof parsed.airQuality.aqi === 'number'
          ? (parsed.airQuality as AirQualityData)
          : null,
    };
  } catch {
    return null;
  }
}

function saveOfflineSnapshot(
  weather: CityWeather,
  airQuality?: AirQualityData | null
): string {
  const savedAtUtc = weather.fetchedAtUtc || new Date().toISOString();
  try {
    const existing = loadOfflineSnapshot();
    const sameCity =
      existing &&
      Math.abs(existing.weather.coordinates.lat - weather.coordinates.lat) <
        0.05 &&
      Math.abs(existing.weather.coordinates.lng - weather.coordinates.lng) <
        0.05;
    const payload: OfflineForecastSnapshot = {
      savedAtUtc,
      weather,
      airQuality:
        airQuality !== undefined
          ? airQuality
          : sameCity
            ? existing.airQuality
            : null,
    };
    window.localStorage.setItem(OFFLINE_SNAPSHOT_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private browsing errors
  }
  return savedAtUtc;
}

function loadStoredUnit(): TemperatureUnit {
  try {
    const raw = window.localStorage.getItem(UNIT_STORAGE_KEY);
    return raw === 'F' ? 'F' : 'C';
  } catch {
    return 'C';
  }
}

function saveStoredUnit(unit: TemperatureUnit): void {
  try {
    window.localStorage.setItem(UNIT_STORAGE_KEY, unit);
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function loadStoredLastCity(): StoredLastCity | null {
  try {
    const raw = window.localStorage.getItem(LAST_CITY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredLastCity> | null;
    if (
      !parsed ||
      typeof parsed.city !== 'string' ||
      !parsed.city.trim() ||
      typeof parsed.lat !== 'number' ||
      typeof parsed.lng !== 'number' ||
      !Number.isFinite(parsed.lat) ||
      !Number.isFinite(parsed.lng) ||
      parsed.lat < -90 ||
      parsed.lat > 90 ||
      parsed.lng < -180 ||
      parsed.lng > 180
    ) {
      return null;
    }
    return {
      city: parsed.city.trim().slice(0, 120),
      region: typeof parsed.region === 'string' ? parsed.region.trim().slice(0, 100) : '',
      country: typeof parsed.country === 'string' ? parsed.country.trim().slice(0, 100) : '',
      lat: parsed.lat,
      lng: parsed.lng,
    };
  } catch {
    return null;
  }
}

function saveStoredLastCity(cityData: CityWeather): void {
  try {
    const payload: StoredLastCity = {
      city: cityData.city,
      region: cityData.region,
      country: cityData.country,
      lat: cityData.coordinates.lat,
      lng: cityData.coordinates.lng,
    };
    window.localStorage.setItem(LAST_CITY_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors
  }
}

function loadStoredHistory(): SearchHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter(
        (item): item is SearchHistoryEntry =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.city === 'string' &&
          typeof item.lat === 'number' &&
          typeof item.lng === 'number' &&
          typeof item.tempC === 'number'
      )
      .slice(0, MAX_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

function saveStoredHistory(items: SearchHistoryEntry[]): void {
  try {
    window.localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function isSameSavedCity(
  a: { name: string; latitude: number; longitude: number },
  b: { name: string; latitude: number; longitude: number }
): boolean {
  const sameCoords =
    Math.abs(a.latitude - b.latitude) < 0.08 &&
    Math.abs(a.longitude - b.longitude) < 0.08;
  const sameName =
    a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
  return sameCoords || sameName;
}

function loadSavedCities(): SavedCityEntry[] {
  try {
    const raw = window.localStorage.getItem(SAVED_CITIES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const deduped: SavedCityEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const name =
        typeof item.name === 'string' ? item.name.trim().slice(0, 120) : '';
      const latitude =
        typeof item.latitude === 'number'
          ? item.latitude
          : typeof item.lat === 'number'
            ? item.lat
            : NaN;
      const longitude =
        typeof item.longitude === 'number'
          ? item.longitude
          : typeof item.lng === 'number'
            ? item.lng
            : NaN;
      if (
        !name ||
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180
      ) {
        continue;
      }
      const entry: SavedCityEntry = {
        id:
          typeof item.id === 'string' && item.id.trim()
            ? item.id.trim()
            : `saved-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${latitude.toFixed(2)}`,
        name,
        region:
          typeof item.region === 'string'
            ? item.region.trim().slice(0, 100)
            : undefined,
        country:
          typeof item.country === 'string'
            ? item.country.trim().slice(0, 100)
            : undefined,
        latitude,
        longitude,
      };
      if (!deduped.some((existing) => isSameSavedCity(existing, entry))) {
        deduped.push(entry);
      }
      if (deduped.length >= MAX_SAVED_CITIES) break;
    }
    return deduped;
  } catch {
    return [];
  }
}

function saveSavedCities(items: SavedCityEntry[]): void {
  try {
    window.localStorage.setItem(
      SAVED_CITIES_STORAGE_KEY,
      JSON.stringify(items.slice(0, MAX_SAVED_CITIES))
    );
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export default function App() {
  const defaultCity =
    SAMPLE_CITIES.find((entry) => entry.id === DEFAULT_CITY_ID) ??
    SAMPLE_CITIES[0];

  const initialDeepLink = useMemo(
    () =>
      parseInitialDeepLink(
        typeof window !== 'undefined' ? window.location.search : ''
      ),
    []
  );

  const initialSnapshot = useMemo(() => loadOfflineSnapshot(), []);

  const [activeView, setActiveView] = useState<AppView>(() => {
    if (initialDeepLink.kind === 'route') return 'route-planner';
    if (initialDeepLink.kind === 'compare') return 'compare';
    if (initialDeepLink.kind === 'city') return initialDeepLink.view;
    return 'weather';
  });
  const [compareReturnView, setCompareReturnView] = useState<
    'weather' | 'air-quality'
  >('weather');
  const [activeCity, setActiveCity] = useState<CityWeather>(
    () => initialSnapshot?.weather ?? defaultCity
  );
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(
    () => initialSnapshot?.savedAtUtc ?? null
  );
  const [pendingCityName, setPendingCityName] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isLocating, setIsLocating] = useState<boolean>(false);
  const [selectedDayIndex, setSelectedDayIndex] = useState<number>(0);
  const [unit, setUnit] = useState<TemperatureUnit>(() =>
    initialDeepLink.kind !== 'none' && initialDeepLink.unit
      ? initialDeepLink.unit
      : loadStoredUnit()
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [errorState, setErrorState] = useState<AppErrorState | null>(null);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);
  const [dismissedAlertId, setDismissedAlertId] = useState<string | null>(null);
  const [mapsApiKey, setMapsApiKey] = useState<string>('');
  const [quotaExceeded, setQuotaExceeded] = useState<boolean>(false);
  const [searchHistory, setSearchHistory] =
    useState<SearchHistoryEntry[]>(loadStoredHistory);
  const [savedCities, setSavedCities] =
    useState<SavedCityEntry[]>(loadSavedCities);
  const [airQualityData, setAirQualityData] = useState<AirQualityData | null>(
    () => initialSnapshot?.airQuality ?? null
  );
  const [airQualityStatus, setAirQualityStatus] = useState<AqiLoadStatus>(() =>
    initialSnapshot?.airQuality ? 'ready' : 'loading'
  );
  const [airQualityError, setAirQualityError] = useState<string | null>(null);
  const [climateContext, setClimateContext] =
    useState<ClimateContextData | null>(null);
  const [climateLoading, setClimateLoading] = useState<boolean>(false);
  const [pendingTripHandoff, setPendingTripHandoff] =
    useState<RouteTripHandoff | null>(null);
  const [exportCardPayload, setExportCardPayload] =
    useState<ShareCardPayload | null>(null);

  const [watchlist, setWatchlist] =
    useState<WatchlistCity[]>(loadWatchlistCities);
  const [watchlistSnapshots, setWatchlistSnapshots] = useState<
    Record<string, WatchlistLiveSnapshot>
  >({});
  const [watchlistCheckedAt, setWatchlistCheckedAt] = useState<string | null>(
    null
  );
  const [isCheckingWatchlist, setIsCheckingWatchlist] =
    useState<boolean>(false);
  const [watchlistError, setWatchlistError] = useState<string | null>(null);
  const [autoCheckEnabled, setAutoCheckEnabled] = useState<boolean>(
    loadWatchlistAutoCheck
  );

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const geoFallbackAbortRef = useRef<AbortController | null>(null);
  const airQualityAbortRef = useRef<AbortController | null>(null);
  const climateAbortRef = useRef<AbortController | null>(null);
  const watchlistAbortRef = useRef<AbortController | null>(null);
  const retryActionRef = useRef<(() => void) | null>(null);
  const fallbackCityRef = useRef<CityWeather | null>(null);
  const activeCityRef = useRef<CityWeather>(activeCity);

  useEffect(() => {
    activeCityRef.current = activeCity;
  }, [activeCity]);

  // Persist user's °C / °F preference across reloads
  useEffect(() => {
    saveStoredUnit(unit);
  }, [unit]);

  // Listen for Tier 1 & Tier 2 Google Maps Platform quota exhaustion events
  useEffect(() => {
    const handleQuotaExceeded = () => {
      setQuotaExceeded(true);
    };
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    };
  }, []);

  // Load client Maps API configuration and restore shared deep link or last viewed city
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    fetchMapsConfig().then((config) => {
      if (active && config.apiKey) {
        setMapsApiKey(config.apiKey);
      }
    });

    const loadInitialWeather = async (): Promise<CityWeather> => {
      if (initialDeepLink.kind === 'city') {
        if (initialDeepLink.lat !== null && initialDeepLink.lng !== null) {
          return fetchLiveWeatherByCoords(
            initialDeepLink.lat,
            initialDeepLink.lng,
            initialDeepLink.city,
            controller.signal
          );
        }
        return fetchLiveWeatherByCity(initialDeepLink.city, controller.signal);
      }

      const restored = loadStoredLastCity();
      const initialLat = restored?.lat ?? defaultCity.coordinates.lat;
      const initialLng = restored?.lng ?? defaultCity.coordinates.lng;
      const initialName = restored?.city ?? defaultCity.city;
      const extraLabels = restored
        ? { region: restored.region, country: restored.country }
        : { region: defaultCity.region, country: defaultCity.country };

      return fetchLiveWeatherByCoords(
        initialLat,
        initialLng,
        initialName,
        controller.signal,
        extraLabels
      );
    };

    loadInitialWeather()
      .then((liveWeather) => {
        if (active) {
          setActiveCity(liveWeather);
          saveStoredLastCity(liveWeather);
          const savedAt = saveOfflineSnapshot(liveWeather);
          setOfflineSavedAt(savedAt);
        }
      })
      .catch(() => {
        // Keep last cached offline snapshot (or calm default sample) silently when offline
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    defaultCity.city,
    defaultCity.region,
    defaultCity.country,
    defaultCity.coordinates.lat,
    defaultCity.coordinates.lng,
    initialDeepLink,
  ]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      geoFallbackAbortRef.current?.abort();
      airQualityAbortRef.current?.abort();
    };
  }, []);

  const loadAirQuality = useCallback(async () => {
    airQualityAbortRef.current?.abort();
    const controller = new AbortController();
    airQualityAbortRef.current = controller;

    const cached = loadOfflineSnapshot();
    const hasMatchingCachedAqi = Boolean(
      cached?.airQuality &&
        Math.abs(
          cached.weather.coordinates.lat - activeCity.coordinates.lat
        ) < 0.05 &&
        Math.abs(
          cached.weather.coordinates.lng - activeCity.coordinates.lng
        ) < 0.05
    );

    if (!hasMatchingCachedAqi) {
      setAirQualityData(null);
      setAirQualityStatus('loading');
    }
    setAirQualityError(null);

    try {
      const nextData = await fetchAirQuality(
        activeCity.coordinates.lat,
        activeCity.coordinates.lng,
        controller.signal
      );
      if (!controller.signal.aborted) {
        setAirQualityData(nextData);
        setAirQualityStatus('ready');
        const savedAt = saveOfflineSnapshot(activeCityRef.current, nextData);
        setOfflineSavedAt(savedAt);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      if (!controller.signal.aborted) {
        if (hasMatchingCachedAqi && cached?.airQuality) {
          setAirQualityData(cached.airQuality);
          setAirQualityStatus('ready');
          return;
        }
        setAirQualityStatus('error');
        setAirQualityError(
          err instanceof Error && err.message
            ? err.message
            : 'Air quality data is temporarily unavailable.'
        );
      }
    }
  }, [activeCity.coordinates.lat, activeCity.coordinates.lng]);

  useEffect(() => {
    void loadAirQuality();
    return () => {
      airQualityAbortRef.current?.abort();
    };
  }, [loadAirQuality]);

  const handleSwitchView = useCallback((nextView: AppView) => {
    setActiveView(nextView);
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  }, []);

  const handleOpenCompare = useCallback(
    (fromView: 'weather' | 'air-quality') => {
      setCompareReturnView(fromView);
      handleSwitchView('compare');
    },
    [handleSwitchView]
  );

  const recordSearchHistory = useCallback((cityWeather: CityWeather) => {
    const today = cityWeather.forecast[0];
    if (!today) {
      return;
    }

    const nextEntry: SearchHistoryEntry = {
      id: `${cityWeather.city.toLowerCase()}-${cityWeather.coordinates.lat.toFixed(2)}-${cityWeather.coordinates.lng.toFixed(2)}`,
      city: cityWeather.city,
      region: cityWeather.region,
      country: cityWeather.country,
      lat: cityWeather.coordinates.lat,
      lng: cityWeather.coordinates.lng,
      emoji: today.emoji,
      tempC: today.tempC,
      checkedAt: Date.now(),
    };

    setSearchHistory((prev) => {
      const deduped = prev.filter(
        (item) =>
          item.city.toLowerCase() !== nextEntry.city.toLowerCase() &&
          item.id !== nextEntry.id
      );
      const updated = [nextEntry, ...deduped].slice(0, MAX_HISTORY_ITEMS);
      saveStoredHistory(updated);
      return updated;
    });
  }, []);

  const runLiveRequest = useCallback(
    async (
      label: string,
      fetcher: (signal: AbortSignal) => Promise<CityWeather>,
      options?: {
        addToHistory?: boolean;
        fallbackSample?: CityWeather | null;
        retryFn?: () => void;
        clearSearch?: boolean;
        locationNotice?: (resolvedCity: string) => string;
      }
    ) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setErrorState(null);
      setLocationNotice(null);
      setDismissedAlertId(null);
      setPendingCityName(label);
      setIsLoading(true);
      retryActionRef.current = options?.retryFn ?? null;
      fallbackCityRef.current = options?.fallbackSample ?? null;

      const startedAt = Date.now();

      try {
        const result = await fetcher(controller.signal);
        const elapsed = Date.now() - startedAt;
        if (elapsed < MIN_SKELETON_MS) {
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, MIN_SKELETON_MS - elapsed);
          });
        }
        if (controller.signal.aborted) {
          return;
        }

        setActiveCity(result);
        saveStoredLastCity(result);
        const savedAt = saveOfflineSnapshot(result);
        setOfflineSavedAt(savedAt);
        setSelectedDayIndex(0);
        setPendingCityName(null);
        setIsLoading(false);

        if (options?.locationNotice) {
          setLocationNotice(options.locationNotice(result.city));
        }

        if (options?.clearSearch) {
          setSearchQuery('');
        } else {
          setSearchQuery(result.city);
        }

        if (options?.addToHistory) {
          recordSearchHistory(result);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }

        setPendingCityName(null);
        setIsLoading(false);

        if (err instanceof WeatherApiError) {
          if (err.code === 'CITY_NOT_FOUND') {
            setErrorState({
              type: 'invalid-city',
              message: err.message,
              canRetry: false,
              canFallbackToSample: false,
            });
            return;
          }

          if (err.code === 'EMPTY_QUERY') {
            setErrorState({
              type: 'empty',
              message: err.message,
            });
            return;
          }

          // If a built-in sample matches and user clicked a featured city, keep sample fallback ready
          const hasFallback = Boolean(options?.fallbackSample);
          setErrorState({
            type: 'api-down',
            message:
              err.code === 'QUOTA_EXCEEDED'
                ? 'Live weather quota reached. You can still browse built-in sample cities below.'
                : err.message,
            canRetry: err.code !== 'QUOTA_EXCEEDED',
            canFallbackToSample: hasFallback,
          });
          return;
        }

        setErrorState({
          type: 'api-down',
          message:
            'Something went wrong while fetching live weather data. Please retry.',
          canRetry: true,
          canFallbackToSample: Boolean(options?.fallbackSample),
        });
      }
    },
    [recordSearchHistory]
  );

  const loadCityBySearch = useCallback(
    (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      if (!trimmed) {
        setErrorState({
          type: 'empty',
          message: 'Please enter a city name before searching.',
        });
        searchInputRef.current?.focus();
        return;
      }

      const sampleMatch = findCityByQuery(trimmed) ?? null;

      void runLiveRequest(
        trimmed,
        (signal) => fetchLiveWeatherByCity(trimmed, signal),
        {
          addToHistory: true,
          fallbackSample: sampleMatch,
          retryFn: () => loadCityBySearch(trimmed),
          clearSearch: false,
        }
      );
    },
    [runLiveRequest]
  );

  const loadCityByCoords = useCallback(
    (
      lat: number,
      lng: number,
      label = 'Selected Location',
      options?: {
        addToHistory?: boolean;
        fallbackSample?: CityWeather | null;
        locationNotice?: (resolvedCity: string) => string;
        extraLabels?: { region?: string; country?: string };
      }
    ) => {
      void runLiveRequest(
        label,
        (signal) =>
          fetchLiveWeatherByCoords(
            lat,
            lng,
            label,
            signal,
            options?.extraLabels
          ),
        {
          addToHistory: options?.addToHistory ?? true,
          fallbackSample: options?.fallbackSample ?? null,
          retryFn: () => loadCityByCoords(lat, lng, label, options),
          clearSearch: true,
          locationNotice: options?.locationNotice,
        }
      );
    },
    [runLiveRequest]
  );

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    loadCityBySearch(searchQuery);
  }

  function handleSelectSearchSuggestion(place: RoutePlaceSuggestion) {
    const sampleMatch = findCityByQuery(place.name) ?? null;
    loadCityByCoords(place.lat, place.lng, place.name, {
      addToHistory: true,
      fallbackSample: sampleMatch,
      extraLabels: {
        region: place.region,
        country: place.country,
      },
    });
  }

  function handleRefreshActiveCity() {
    loadCityByCoords(
      activeCity.coordinates.lat,
      activeCity.coordinates.lng,
      activeCity.city,
      {
        addToHistory: false,
        fallbackSample: activeCity,
        extraLabels: {
          region: activeCity.region,
          country: activeCity.country,
        },
      }
    );
    void loadAirQuality();
  }

  function handleSelectFeaturedCity(cityId: string) {
    const sampleCity = SAMPLE_CITIES.find((entry) => entry.id === cityId);
    if (!sampleCity) {
      return;
    }

    loadCityByCoords(
      sampleCity.coordinates.lat,
      sampleCity.coordinates.lng,
      sampleCity.city,
      {
        addToHistory: true,
        fallbackSample: sampleCity,
      }
    );
  }

  function handleSelectHistoryItem(entry: SearchHistoryEntry) {
    const sampleMatch = findCityByQuery(entry.city) ?? null;
    loadCityByCoords(entry.lat, entry.lng, entry.city, {
      addToHistory: true,
      fallbackSample: sampleMatch,
    });
  }

  function handleRemoveHistoryItem(id: string) {
    setSearchHistory((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveStoredHistory(next);
      return next;
    });
  }

  function handleClearHistory() {
    setSearchHistory([]);
    saveStoredHistory([]);
  }

  const isActiveCitySaved = useMemo(
    () =>
      savedCities.some((entry) =>
        isSameSavedCity(entry, {
          name: activeCity.city,
          latitude: activeCity.coordinates.lat,
          longitude: activeCity.coordinates.lng,
        })
      ),
    [
      savedCities,
      activeCity.city,
      activeCity.coordinates.lat,
      activeCity.coordinates.lng,
    ]
  );

  function handleToggleSaveActiveCity() {
    const candidate: SavedCityEntry = {
      id: `saved-${activeCity.city.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${activeCity.coordinates.lat.toFixed(2)}-${activeCity.coordinates.lng.toFixed(2)}`,
      name: activeCity.city,
      region: activeCity.region || undefined,
      country: activeCity.country || undefined,
      latitude: activeCity.coordinates.lat,
      longitude: activeCity.coordinates.lng,
    };

    setSavedCities((prev) => {
      const exists = prev.some((item) => isSameSavedCity(item, candidate));
      const next = exists
        ? prev.filter((item) => !isSameSavedCity(item, candidate))
        : [candidate, ...prev].slice(0, MAX_SAVED_CITIES);
      saveSavedCities(next);
      return next;
    });
  }

  function handleSelectSavedCity(entry: SavedCityEntry) {
    const sampleMatch = findCityByQuery(entry.name) ?? null;
    loadCityByCoords(entry.latitude, entry.longitude, entry.name, {
      addToHistory: true,
      fallbackSample: sampleMatch,
      extraLabels: {
        region: entry.region,
        country: entry.country,
      },
    });
  }

  function handleRemoveSavedCity(id: string) {
    setSavedCities((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveSavedCities(next);
      return next;
    });
  }

  async function fallbackToApproximateLocation(reason: string) {
    geoFallbackAbortRef.current?.abort();
    const controller = new AbortController();
    geoFallbackAbortRef.current = controller;

    try {
      const approx = await fetchApproximateLocation(controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      setIsLocating(false);
      loadCityByCoords(approx.lat, approx.lng, approx.city, {
        addToHistory: true,
        fallbackSample: defaultCity,
        locationNotice: (resolvedCity) =>
          `Showing approximate weather near ${resolvedCity} using your network location (${reason}).`,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setIsLocating(false);
      const fallbackMessage =
        err instanceof Error && err.message
          ? err.message
          : 'Could not determine your location. Please search for a city manually.';
      setErrorState({
        type: 'geolocation',
        message: fallbackMessage,
        canRetry: true,
      });
      retryActionRef.current = handleLocateMe;
    }
  }

  function handleLocateMe() {
    setErrorState(null);
    setLocationNotice(null);
    setIsLocating(true);

    if (!('geolocation' in navigator)) {
      void fallbackToApproximateLocation('browser GPS is not supported');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setIsLocating(false);
        const { latitude, longitude } = position.coords;
        loadCityByCoords(latitude, longitude, 'Your Location', {
          addToHistory: true,
          fallbackSample: defaultCity,
        });
      },
      (geoError) => {
        const lowerMsg = (geoError.message || '').toLowerCase();
        let reason = 'browser GPS was unavailable';
        if (lowerMsg.includes('permissions policy')) {
          reason = 'exact GPS was blocked by the embedded preview frame';
        } else if (geoError.code === geoError.PERMISSION_DENIED) {
          reason = 'exact browser GPS access was unavailable';
        } else if (geoError.code === geoError.TIMEOUT) {
          reason = 'browser GPS lookup timed out';
        }

        void fallbackToApproximateLocation(reason);
      },
      {
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: 300000,
      }
    );
  }

  function handleFallbackToSample() {
    const sample = fallbackCityRef.current ?? defaultCity;
    setActiveCity(sample);
    saveStoredLastCity(sample);
    setSelectedDayIndex(0);
    setDismissedAlertId(null);
    setErrorState(null);
    setLocationNotice(null);
    recordSearchHistory(sample);
  }

  const handleShareCityView = useCallback(
    async (view: 'weather' | 'air-quality') => {
      const url = buildCityShareUrl(activeCity, view, unit);
      return copyTextToClipboard(url);
    },
    [activeCity, unit]
  );

  const activeDay =
    activeCity.forecast[selectedDayIndex] ?? activeCity.forecast[0];
  const isToday = selectedDayIndex === 0;
  const hourlyForecast =
    isToday && activeCity.hourly && activeCity.hourly.length > 0
      ? activeCity.hourly
      : getHourlyForecast(activeCity, activeDay, isToday);

  // Fetch 10-year Historical Climate Context in background for active city & day
  useEffect(() => {
    climateAbortRef.current?.abort();
    const controller = new AbortController();
    climateAbortRef.current = controller;

    const targetDate = new Date();
    targetDate.setUTCDate(targetDate.getUTCDate() + selectedDayIndex);
    const dateIso = targetDate.toISOString().slice(0, 10);

    setClimateLoading(true);
    fetchClimateContext({
      lat: activeCity.coordinates.lat,
      lng: activeCity.coordinates.lng,
      dateIso,
      tempMaxC: activeDay.tempMaxC,
      tempMinC: activeDay.tempMinC,
      tempCurrentC: activeDay.tempC,
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) {
          setClimateContext(data);
          setClimateLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setClimateContext(null);
          setClimateLoading(false);
        }
      });

    return () => controller.abort();
  }, [
    activeCity.coordinates.lat,
    activeCity.coordinates.lng,
    selectedDayIndex,
    activeDay.tempMaxC,
    activeDay.tempMinC,
    activeDay.tempC,
  ]);

  // Persist watchlist and check thresholds against free batched Open-Meteo proxy
  const runWatchlistCheck = useCallback(
    async (citiesToCheck: WatchlistCity[]) => {
      watchlistAbortRef.current?.abort();
      if (citiesToCheck.length === 0) {
        setWatchlistSnapshots({});
        setWatchlistError(null);
        setIsCheckingWatchlist(false);
        return;
      }

      const controller = new AbortController();
      watchlistAbortRef.current = controller;
      setIsCheckingWatchlist(true);
      setWatchlistError(null);

      try {
        const res = await checkWatchlistCities(
          citiesToCheck.map((c) => ({
            id: c.id,
            name: c.name,
            lat: c.lat,
            lng: c.lng,
          })),
          controller.signal
        );
        if (controller.signal.aborted) return;
        setWatchlistSnapshots(res.snapshots);
        setWatchlistCheckedAt(res.checkedAtUtc);
        setIsCheckingWatchlist(false);

        const evaluated = evaluateAllWatchlist(citiesToCheck, res.snapshots, unit);
        if (evaluated.triggeredRules.length > 0) {
          void dispatchWatchlistNotifications(evaluated.triggeredRules);
        }
      } catch {
        if (!controller.signal.aborted) {
          setIsCheckingWatchlist(false);
          setWatchlistError(
            'Could not refresh watchlist readings right now. Please retry.'
          );
        }
      }
    },
    [unit]
  );

  const watchlistCitySignature = watchlist
    .map((c) => `${c.id}:${c.lat.toFixed(2)},${c.lng.toFixed(2)}`)
    .join('|');

  useEffect(() => {
    saveWatchlistCities(watchlist);
  }, [watchlist]);

  useEffect(() => {
    saveWatchlistAutoCheck(autoCheckEnabled);
  }, [autoCheckEnabled]);

  useEffect(() => {
    void runWatchlistCheck(watchlist);
  }, [watchlistCitySignature, runWatchlistCheck]);

  // Optional 15-minute background watchlist refresh while app tab is open
  const watchlistRef = useRef<WatchlistCity[]>(watchlist);
  useEffect(() => {
    watchlistRef.current = watchlist;
  }, [watchlist]);

  useEffect(() => {
    if (!autoCheckEnabled || watchlist.length === 0) return;
    const intervalId = window.setInterval(() => {
      void runWatchlistCheck(watchlistRef.current);
    }, 15 * 60 * 1000);
    return () => window.clearInterval(intervalId);
  }, [autoCheckEnabled, watchlist.length, runWatchlistCheck]);

  const triggeredAlerts = useMemo(
    () =>
      evaluateAllWatchlist(watchlist, watchlistSnapshots, unit).triggeredRules,
    [watchlist, watchlistSnapshots, unit]
  );
  const triggeredAlertsCount = triggeredAlerts.length;

  const handlePlanTripToActiveCity = useCallback(() => {
    const dest: RoutePlaceSuggestion = {
      id: `city-${activeCity.id}`,
      name: activeCity.city,
      region: activeCity.region,
      country: activeCity.country,
      lat: activeCity.coordinates.lat,
      lng: activeCity.coordinates.lng,
    };
    setPendingTripHandoff({
      destination: dest,
      nonce: Date.now(),
    });
    setActiveView('route-planner');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [activeCity]);

  const activeAlert = getActiveWeatherAlert(activeCity);
  const showAlertBanner =
    !isLoading &&
    activeAlert !== null &&
    dismissedAlertId !== activeAlert.id;

  const weatherMood = getWeatherMood(activeDay);

  return (
    <div className="weather-shell" data-weather-mood={weatherMood}>
      {quotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      <header className="app-header">
        <div className="weather-container app-header-inner">
          <button
            type="button"
            className="brand-wordmark brand-wordmark-btn"
            onClick={() => handleSwitchView('weather')}
            aria-label="Coastal Mist Weather home"
          >
            Coastal Mist
          </button>

          <div className="app-header-actions">
            <button
              type="button"
              onClick={() => handleSwitchView('route-planner')}
              className="header-aqi-btn"
              aria-label="Open Route Planner"
              aria-current={activeView === 'route-planner' ? 'page' : undefined}
              title="Open Weather-Along-Route Planner"
            >
              <Route size={15} aria-hidden="true" />
              <span>ROUTE PLANNER</span>
            </button>

            <button
              type="button"
              onClick={() =>
                handleSwitchView(
                  activeView === 'weather' ? 'air-quality' : 'weather'
                )
              }
              className="header-aqi-btn header-view-toggle-btn"
              aria-label={
                activeView === 'weather'
                  ? 'Open Air Quality section'
                  : 'Switch to Weather dashboard'
              }
              title={
                activeView === 'weather'
                  ? 'Open Air Quality, 24-Hour AQI Forecast & Live Map'
                  : 'Switch to Weather dashboard'
              }
            >
              <span
                className={
                  activeView === 'weather'
                    ? 'header-toggle-layer'
                    : 'header-toggle-layer header-toggle-layer--hidden'
                }
                aria-hidden={activeView !== 'weather'}
              >
                <Wind size={15} aria-hidden="true" />
                <span>AIR QUALITY</span>
              </span>
              <span
                className={
                  activeView !== 'weather'
                    ? 'header-toggle-layer'
                    : 'header-toggle-layer header-toggle-layer--hidden'
                }
                aria-hidden={activeView === 'weather'}
              >
                <CloudSun size={15} aria-hidden="true" />
                <span>WEATHER</span>
              </span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={unit === 'F'}
              aria-label={
                unit === 'C'
                  ? 'Switch temperature unit to Fahrenheit'
                  : 'Switch temperature unit to Celsius'
              }
              title={
                unit === 'C'
                  ? 'Click anywhere to switch to Fahrenheit (°F)'
                  : 'Click anywhere to switch to Celsius (°C)'
              }
              onClick={() => setUnit((previous) => (previous === 'C' ? 'F' : 'C'))}
              className={
                unit === 'F' ? 'unit-toggle unit-toggle--f' : 'unit-toggle'
              }
            >
              <span className="unit-toggle-thumb" aria-hidden="true" />
              <span
                className={
                  unit === 'C'
                    ? 'unit-toggle-option unit-toggle-option--active'
                    : 'unit-toggle-option'
                }
              >
                °C
              </span>
              <span
                className={
                  unit === 'F'
                    ? 'unit-toggle-option unit-toggle-option--active'
                    : 'unit-toggle-option'
                }
              >
                °F
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="weather-container weather-main">
        {activeView === 'weather' && showAlertBanner && activeAlert && (
          <WeatherAlertBanner
            key={activeAlert.id}
            alert={activeAlert}
            onDismiss={() => setDismissedAlertId(activeAlert.id)}
          />
        )}

        {activeView !== 'route-planner' &&
          activeView !== 'compare' &&
          activeView !== 'alerts' && (
            <SearchBar
              inputRef={searchInputRef}
              query={searchQuery}
              onQueryChange={(value) => {
                setSearchQuery(value);
                if (errorState?.type === 'empty' || errorState?.type === 'invalid-city') {
                  setErrorState(null);
                }
              }}
              onSearchSubmit={handleSearchSubmit}
              onSelectSuggestion={handleSelectSearchSuggestion}
              onLocateMe={handleLocateMe}
              isLocating={isLocating}
              isLoading={isLoading}
              unit={unit}
              cities={SAMPLE_CITIES}
              activeCityId={activeCity.id}
              activeCityName={pendingCityName ?? activeCity.city}
              activeCityCoords={activeCity.coordinates}
              onSelectCity={handleSelectFeaturedCity}
              savedCities={savedCities}
              onSelectSavedCity={handleSelectSavedCity}
              onRemoveSavedCity={handleRemoveSavedCity}
              history={searchHistory}
              onSelectHistoryItem={handleSelectHistoryItem}
              onRemoveHistoryItem={handleRemoveHistoryItem}
              onClearHistory={handleClearHistory}
              errorState={errorState}
              locationNotice={locationNotice}
              onRetryError={() => retryActionRef.current?.()}
              onFallbackToSample={handleFallbackToSample}
              onDismissError={() => setErrorState(null)}
              onDismissLocationNotice={() => setLocationNotice(null)}
            />
          )}

        {activeView === 'route-planner' ? (
          <RoutePlannerSection
            activeCity={activeCity}
            unit={unit}
            initialSharedRoute={
              initialDeepLink.kind === 'route' ? initialDeepLink : null
            }
            tripHandoff={pendingTripHandoff}
            onExportCard={(payload) => setExportCardPayload(payload)}
          />
        ) : activeView === 'compare' ? (
          <MultiCityComparisonSection
            activeCity={activeCity}
            unit={unit}
            initialSharedCities={
              initialDeepLink.kind === 'compare'
                ? initialDeepLink.cities
                : null
            }
            onBack={() => handleSwitchView(compareReturnView)}
            backLabel={
              compareReturnView === 'air-quality'
                ? 'Back to Air Quality'
                : 'Back to Weather'
            }
            onFocusCity={(lat, lng, cityName) => {
              loadCityByCoords(lat, lng, cityName, {
                addToHistory: true,
              });
              handleSwitchView('weather');
            }}
            onExportCard={(payload) => setExportCardPayload(payload)}
          />
        ) : activeView === 'alerts' ? (
          <WatchlistAlertsSection
            activeCity={activeCity}
            unit={unit}
            watchlist={watchlist}
            snapshots={watchlistSnapshots}
            checkedAtUtc={watchlistCheckedAt}
            isChecking={isCheckingWatchlist}
            checkError={watchlistError}
            autoCheckEnabled={autoCheckEnabled}
            onToggleAutoCheck={() => setAutoCheckEnabled((prev) => !prev)}
            onUpdateWatchlist={setWatchlist}
            onCheckNow={() => void runWatchlistCheck(watchlist)}
            onBack={() => handleSwitchView('weather')}
            onFocusCity={(lat, lng, cityName) => {
              loadCityByCoords(lat, lng, cityName, {
                addToHistory: true,
              });
              handleSwitchView('weather');
            }}
          />
        ) : activeView === 'air-quality' ? (
          <AirQualitySection
            city={pendingCityName ?? activeCity.city}
            region={isLoading ? '' : activeCity.region}
            country={isLoading ? '' : activeCity.country}
            coordinates={activeCity.coordinates}
            data={isLoading ? null : airQualityData}
            status={isLoading ? 'loading' : airQualityStatus}
            errorMessage={isLoading ? null : airQualityError}
            onRetry={() => void loadAirQuality()}
            onShareLink={() => handleShareCityView('air-quality')}
            onExportCard={
              !isLoading && airQualityData
                ? () =>
                    setExportCardPayload({
                      kind: 'aqi',
                      city: activeCity.city,
                      region: activeCity.region,
                      country: activeCity.country,
                      data: airQualityData,
                    })
                : undefined
            }
            onOpenCompare={() => handleOpenCompare('air-quality')}
          />
        ) : isLoading ? (
          <WeatherSkeleton cityName={pendingCityName ?? undefined} />
        ) : (
          <>
            <CurrentWeatherCard
              cityData={activeCity}
              activeDay={activeDay}
              hourlyForecast={hourlyForecast}
              airQuality={airQualityData}
              climateContext={climateContext}
              climateLoading={climateLoading}
              isToday={isToday}
              unit={unit}
              onResetToToday={() => setSelectedDayIndex(0)}
              onRefresh={handleRefreshActiveCity}
              onShareLink={() => handleShareCityView('weather')}
              onExportCard={() =>
                setExportCardPayload({
                  kind: 'city',
                  cityData: activeCity,
                  activeDay,
                  airQuality: isToday ? airQualityData : null,
                  climateContext,
                  unit,
                })
              }
              onOpenAlerts={() => handleSwitchView('alerts')}
              triggeredAlertsCount={triggeredAlertsCount}
              triggeredAlerts={triggeredAlerts}
              onPlanTrip={handlePlanTripToActiveCity}
              onOpenCompare={() => handleOpenCompare('weather')}
              isCitySaved={isActiveCitySaved}
              onToggleSaveCity={handleToggleSaveActiveCity}
              isRefreshing={isLoading}
            />

            <HourlyForecastRow
              hourly={hourlyForecast}
              dayLabel={
                isToday
                  ? `Today, ${activeDay.dateLabel}`
                  : `${activeDay.dayFull}, ${activeDay.dateLabel}`
              }
              unit={unit}
            />

            <WeatherInsightsRow
              hourly={hourlyForecast}
              dayLabel={
                isToday
                  ? `Today, ${activeDay.dateLabel}`
                  : `${activeDay.dayFull}, ${activeDay.dateLabel}`
              }
              isToday={isToday}
              sunrise={activeCity.sunrise}
              sunset={activeCity.sunset}
              timeZoneId={activeCity.timeZoneId}
              utcOffsetSeconds={activeCity.utcOffsetSeconds}
              unit={unit}
            />

            <ForecastRow
              forecast={activeCity.forecast}
              selectedDayIndex={selectedDayIndex}
              unit={unit}
              onSelectDay={setSelectedDayIndex}
            />

            <AirQualitySummaryCard
              city={activeCity.city}
              data={airQualityData}
              status={airQualityStatus}
              errorMessage={airQualityError}
              onRetry={() => void loadAirQuality()}
              onOpenAirQuality={() => handleSwitchView('air-quality')}
            />

            <WeatherLocationMap
              apiKey={mapsApiKey}
              city={activeCity.city}
              region={activeCity.region}
              country={activeCity.country}
              coordinates={activeCity.coordinates}
              onPickCoordinates={(lat, lng) =>
                loadCityByCoords(lat, lng, 'Pinned Location', {
                  addToHistory: true,
                  fallbackSample: activeCity,
                })
              }
            />
          </>
        )}
      </main>

      <footer className="app-footer">
        <div className="weather-container app-footer-inner">
          <span>
            Weather &amp; maps via Google Maps Platform ·{' '}
            <a
              href="https://cloud.google.com/maps-platform/terms?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
              target="_blank"
              rel="noopener noreferrer"
              className="app-footer-link"
            >
              Terms of Service
            </a>{' '}
            · Air quality, comparison, route weather &amp; radar via Open-Meteo, OSRM, WAQI &amp; RainViewer
          </span>
          <span>Coastal Mist Weather</span>
        </div>
      </footer>

      <OfflineIndicator
        cachedCityName={activeCity.city}
        savedAtUtc={offlineSavedAt}
      />

      <ExportCardModal
        payload={exportCardPayload}
        onClose={() => setExportCardPayload(null)}
      />
    </div>
  );
}
