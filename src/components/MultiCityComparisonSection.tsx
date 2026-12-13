import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  Clock,
  Copy,
  Download,
  ImageDown,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { CityWeather, TemperatureUnit } from '../data/sampleWeather';
import {
  describeWmoWeatherCode,
  formatPlaceSubtitle,
  type RoutePlaceSuggestion,
} from '../data/routeWeather';
import {
  DEFAULT_COMPARE_CITIES,
  MAX_COMPARE_CITIES,
  QUICK_ADD_COMPARE_CITIES,
  buildComparisonCsv,
  buildComparisonSummaryText,
  buildComparisonVerdict,
  computeComfortScore,
  convertTempValue,
  degreesToCompass,
  describeUsAqiBand,
  formatCityLocalClock,
  formatCompareTemp,
  formatCompareTempShort,
  formatCompareVisibility,
  formatCompareWind,
  formatDaylightDelta,
  formatDaylightDuration,
  formatSignedDelta,
  formatTimezoneDelta,
  type CompareMatrixCategory,
  type CompareWorkspaceTab,
  type ComparedCitySnapshot,
  type PinnedCompareCity,
  type SavedCompareGroup,
} from '../data/multiCityCompare';
import {
  fetchMultiCityComparison,
  searchRoutePlaces,
} from '../services/weatherApi';
import {
  buildCompareShareUrl,
  copyTextToClipboard,
} from '../utils/deepLinks';
import type { ShareCardPayload } from '../utils/shareCardCanvas';
import { MultiCityHourlyChart } from './MultiCityHourlyChart';
import { PWAInstallButton } from './PWAInstallButton';

interface MultiCityComparisonSectionProps {
  activeCity: CityWeather;
  unit: TemperatureUnit;
  onFocusCity: (lat: number, lng: number, cityName: string) => void;
  initialSharedCities?: PinnedCompareCity[] | null;
  onBack?: () => void;
  backLabel?: string;
  onExportCard?: (payload: ShareCardPayload) => void;
}

const COMPARE_CITIES_STORAGE_KEY = 'coastal-mist-compare-cities-v1';
const COMPARE_GROUPS_STORAGE_KEY = 'coastal-mist-compare-groups-v1';

function isSameLocation(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): boolean {
  return Math.abs(a.lat - b.lat) < 0.08 && Math.abs(a.lng - b.lng) < 0.08;
}

function loadPinnedCities(): PinnedCompareCity[] {
  try {
    const raw = window.localStorage.getItem(COMPARE_CITIES_STORAGE_KEY);
    if (raw === null) {
      return DEFAULT_COMPARE_CITIES;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return DEFAULT_COMPARE_CITIES;
    }
    return parsed
      .filter(
        (item): item is PinnedCompareCity =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.name === 'string' &&
          typeof item.lat === 'number' &&
          typeof item.lng === 'number' &&
          Number.isFinite(item.lat) &&
          Number.isFinite(item.lng)
      )
      .slice(0, MAX_COMPARE_CITIES);
  } catch {
    return DEFAULT_COMPARE_CITIES;
  }
}

function savePinnedCities(cities: PinnedCompareCity[]): void {
  try {
    window.localStorage.setItem(
      COMPARE_CITIES_STORAGE_KEY,
      JSON.stringify(cities)
    );
  } catch {
    // Ignore storage quota or private mode restrictions
  }
}

function loadSavedGroups(): SavedCompareGroup[] {
  try {
    const raw = window.localStorage.getItem(COMPARE_GROUPS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (g): g is SavedCompareGroup =>
          Boolean(g) &&
          typeof g.id === 'string' &&
          typeof g.label === 'string' &&
          Array.isArray(g.cities) &&
          g.cities.length > 0
      )
      .slice(0, 12);
  } catch {
    return [];
  }
}

function saveGroupsToStorage(groups: SavedCompareGroup[]): void {
  try {
    window.localStorage.setItem(
      COMPARE_GROUPS_STORAGE_KEY,
      JSON.stringify(groups)
    );
  } catch {
    // Ignore storage errors
  }
}

interface MatrixRowSpec {
  id: string;
  category: Exclude<CompareMatrixCategory, 'all'>;
  label: string;
  getValue: (c: ComparedCitySnapshot) => string;
  getNumeric?: (c: ComparedCitySnapshot) => number | null;
  prefer?: 'higher' | 'lower' | 'none';
  bestLabel?: string;
  getDelta?: (c: ComparedCitySnapshot, base: ComparedCitySnapshot) => string | null;
}

export function MultiCityComparisonSection({
  activeCity,
  unit,
  onFocusCity,
  initialSharedCities = null,
  onBack,
  backLabel = 'Back to Weather',
  onExportCard,
}: MultiCityComparisonSectionProps) {
  const [pinnedCities, setPinnedCities] = useState<PinnedCompareCity[]>(() =>
    initialSharedCities && initialSharedCities.length > 0
      ? initialSharedCities.slice(0, MAX_COMPARE_CITIES)
      : loadPinnedCities()
  );
  const [savedGroups, setSavedGroups] =
    useState<SavedCompareGroup[]>(loadSavedGroups);
  const [snapshots, setSnapshots] = useState<ComparedCitySnapshot[]>([]);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>(
    () => (pinnedCities.length > 0 ? 'loading' : 'idle')
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [baselineCityId, setBaselineCityId] = useState<string>(
    () => pinnedCities[0]?.id ?? ''
  );
  const [diffMode, setDiffMode] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<CompareWorkspaceTab>('charts');
  const [matrixCategory, setMatrixCategory] =
    useState<CompareMatrixCategory>('all');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Inline city search autocomplete state
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [suggestions, setSuggestions] = useState<RoutePlaceSuggestion[]>([]);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [showSuggestions, setShowSuggestions] = useState<boolean>(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState<number>(-1);

  // Save Group inline form state
  const [showSaveGroupForm, setShowSaveGroupForm] = useState<boolean>(false);
  const [groupLabelInput, setGroupLabelInput] = useState<string>('');
  const [copiedNotice, setCopiedNotice] = useState<boolean>(false);
  const [linkCopied, setLinkCopied] = useState<boolean>(false);

  const fetchAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const shareTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (shareTimerRef.current !== null) {
        window.clearTimeout(shareTimerRef.current);
      }
    };
  }, []);

  async function handleShareCompareLink() {
    if (pinnedCities.length === 0) return;
    const url = buildCompareShareUrl(pinnedCities, unit);
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setLinkCopied(true);
      if (shareTimerRef.current !== null) {
        window.clearTimeout(shareTimerRef.current);
      }
      shareTimerRef.current = window.setTimeout(() => {
        setLinkCopied(false);
      }, 2200);
    }
  }

  // Keep live city local clocks ticking once per minute
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Persist pinned cities
  useEffect(() => {
    savePinnedCities(pinnedCities);
    setBaselineCityId((prev) => {
      if (pinnedCities.some((c) => c.id === prev)) {
        return prev;
      }
      return pinnedCities[0]?.id ?? '';
    });
  }, [pinnedCities]);

  // Close search dropdown on outside click
  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (
        searchBoxRef.current &&
        !searchBoxRef.current.contains(event.target as Node)
      ) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const loadComparison = useCallback(async (citiesToLoad: PinnedCompareCity[]) => {
    fetchAbortRef.current?.abort();

    if (citiesToLoad.length === 0) {
      setSnapshots([]);
      setStatus('idle');
      setErrorMessage(null);
      return;
    }

    const controller = new AbortController();
    fetchAbortRef.current = controller;
    setStatus('loading');
    setErrorMessage(null);

    try {
      const response = await fetchMultiCityComparison(
        citiesToLoad,
        controller.signal
      );
      if (controller.signal.aborted) return;
      setSnapshots(response.cities);
      setStatus('ready');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      if (!controller.signal.aborted) {
        setStatus('error');
        setErrorMessage(
          err instanceof Error && err.message
            ? err.message
            : 'Unable to load multi-city comparison data right now.'
        );
      }
    }
  }, []);

  useEffect(() => {
    void loadComparison(pinnedCities);
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [pinnedCities, loadComparison]);

  // Debounced Open-Meteo city search
  useEffect(() => {
    const trimmed = searchQuery.trim();
    searchAbortRef.current?.abort();

    if (trimmed.length < 2) {
      setSuggestions([]);
      setIsSearching(false);
      setActiveSuggestionIdx(-1);
      return;
    }

    const controller = new AbortController();
    searchAbortRef.current = controller;
    setIsSearching(true);

    const timer = window.setTimeout(() => {
      searchRoutePlaces(trimmed, controller.signal)
        .then((results) => {
          if (!controller.signal.aborted) {
            setSuggestions(results);
            setIsSearching(false);
            setActiveSuggestionIdx(-1);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSuggestions([]);
            setIsSearching(false);
          }
        });
    }, 260);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  const isAtCapacity = pinnedCities.length >= MAX_COMPARE_CITIES;

  const isActiveCityPinned = useMemo(
    () =>
      pinnedCities.some((city) =>
        isSameLocation(city, activeCity.coordinates)
      ),
    [pinnedCities, activeCity.coordinates]
  );

  const addCity = useCallback((candidate: PinnedCompareCity) => {
    setPinnedCities((prev) => {
      if (prev.length >= MAX_COMPARE_CITIES) {
        return prev;
      }
      if (prev.some((item) => isSameLocation(item, candidate))) {
        return prev;
      }
      return [...prev, candidate];
    });
    setSearchQuery('');
    setSuggestions([]);
    setShowSuggestions(false);
    setActiveSuggestionIdx(-1);
  }, []);

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const isDropdownVisible =
      showSuggestions && searchQuery.trim().length >= 2 && !isAtCapacity;
    if (!isDropdownVisible || suggestions.length === 0) {
      if (event.key === 'Escape' && showSuggestions) {
        setShowSuggestions(false);
        setActiveSuggestionIdx(-1);
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveSuggestionIdx((prev) =>
        prev < suggestions.length - 1 ? prev + 1 : 0
      );
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveSuggestionIdx((prev) =>
        prev > 0 ? prev - 1 : suggestions.length - 1
      );
    } else if (
      event.key === 'Enter' &&
      activeSuggestionIdx >= 0 &&
      suggestions[activeSuggestionIdx]
    ) {
      event.preventDefault();
      const chosen = suggestions[activeSuggestionIdx];
      const alreadyPinned = pinnedCities.some((p) => isSameLocation(p, chosen));
      if (!alreadyPinned) {
        handleSelectSuggestion(chosen);
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setShowSuggestions(false);
      setActiveSuggestionIdx(-1);
    }
  };

  const handleAddActiveCity = () => {
    addCity({
      id: `cmp-${activeCity.city.toLowerCase().replace(/\s+/g, '-')}-${activeCity.coordinates.lat.toFixed(2)}`,
      name: activeCity.city,
      region: activeCity.region,
      country: activeCity.country,
      lat: activeCity.coordinates.lat,
      lng: activeCity.coordinates.lng,
    });
  };

  const handleSelectSuggestion = (place: RoutePlaceSuggestion) => {
    addCity({
      id: `cmp-${place.id}`,
      name: place.name,
      region: place.region,
      country: place.country,
      lat: place.lat,
      lng: place.lng,
    });
  };

  const handleRemoveCity = (cityId: string) => {
    setPinnedCities((prev) => prev.filter((item) => item.id !== cityId));
  };

  const handleClearAll = () => {
    setPinnedCities([]);
  };

  const handleSaveGroupSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const label = groupLabelInput.trim();
    if (!label || pinnedCities.length === 0) return;

    const nextGroup: SavedCompareGroup = {
      id: `grp-${Date.now()}`,
      label: label.slice(0, 40),
      cities: pinnedCities,
      createdAt: Date.now(),
    };
    setSavedGroups((prev) => {
      const updated = [nextGroup, ...prev].slice(0, 12);
      saveGroupsToStorage(updated);
      return updated;
    });
    setGroupLabelInput('');
    setShowSaveGroupForm(false);
  };

  const handleLoadGroup = (group: SavedCompareGroup) => {
    setPinnedCities(group.cities.slice(0, MAX_COMPARE_CITIES));
  };

  const handleDeleteGroup = (groupId: string) => {
    setSavedGroups((prev) => {
      const updated = prev.filter((g) => g.id !== groupId);
      saveGroupsToStorage(updated);
      return updated;
    });
  };

  const handleCopySummary = async () => {
    if (snapshots.length === 0) return;
    const text = buildComparisonSummaryText(snapshots, unit, nowMs);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedNotice(true);
      window.setTimeout(() => setCopiedNotice(false), 2200);
    } catch {
      // Fallback if clipboard API blocked in sandboxed iframe
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', 'true');
      area.className = 'sr-only';
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand('copy');
        setCopiedNotice(true);
        window.setTimeout(() => setCopiedNotice(false), 2200);
      } finally {
        document.body.removeChild(area);
      }
    }
  };

  const handleExportCsv = () => {
    if (snapshots.length === 0) return;
    const csv = buildComparisonCsv(snapshots, unit, nowMs);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `coastal-mist-comparison-${snapshots.length}-cities.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const baselineCity = useMemo(
    () =>
      snapshots.find((c) => c.id === baselineCityId) ?? snapshots[0] ?? null,
    [snapshots, baselineCityId]
  );

  const verdict = useMemo(
    () => buildComparisonVerdict(snapshots),
    [snapshots]
  );

  const availableQuickAdds = useMemo(
    () =>
      QUICK_ADD_COMPARE_CITIES.filter(
        (preset) => !pinnedCities.some((pinned) => isSameLocation(pinned, preset))
      ).slice(0, 5),
    [pinnedCities]
  );

  // Global 5-day min/max temp across all compared cities for aligned range bars
  const forecastRangeBounds = useMemo(() => {
    let minC = Infinity;
    let maxC = -Infinity;
    for (const city of snapshots) {
      for (const day of city.daily5) {
        if (day.tempMinC < minC) minC = day.tempMinC;
        if (day.tempMaxC > maxC) maxC = day.tempMaxC;
      }
    }
    if (!Number.isFinite(minC) || !Number.isFinite(maxC)) {
      return { minC: 10, maxC: 35 };
    }
    if (maxC - minC < 2) {
      return { minC: minC - 1, maxC: maxC + 1 };
    }
    return { minC, maxC };
  }, [snapshots]);

  const matrixRows: MatrixRowSpec[] = useMemo(() => {
    const tempSuffix = `°${unit}`;
    const windSuffix = unit === 'F' ? ' mph' : ' km/h';

    return [
      {
        id: 'current-temp',
        category: 'comfort',
        label: 'Current Temperature',
        getValue: (c) => formatCompareTemp(c.current.tempC, unit),
        getNumeric: (c) => convertTempValue(c.current.tempC, unit),
        prefer: 'none',
        getDelta: (c, base) =>
          formatSignedDelta(
            convertTempValue(c.current.tempC, unit) -
              convertTempValue(base.current.tempC, unit),
            tempSuffix
          ),
      },
      {
        id: 'feels-like',
        category: 'comfort',
        label: 'Feels Like',
        getValue: (c) => formatCompareTemp(c.current.feelsLikeC, unit),
        getNumeric: (c) => convertTempValue(c.current.feelsLikeC, unit),
        prefer: 'none',
        getDelta: (c, base) =>
          formatSignedDelta(
            convertTempValue(c.current.feelsLikeC, unit) -
              convertTempValue(base.current.feelsLikeC, unit),
            tempSuffix
          ),
      },
      {
        id: 'today-high-low',
        category: 'comfort',
        label: 'Today High / Low',
        getValue: (c) =>
          `${formatCompareTempShort(c.today.tempMaxC, unit)} / ${formatCompareTempShort(c.today.tempMinC, unit)}`,
        getDelta: (c, base) =>
          `${formatSignedDelta(
            convertTempValue(c.today.tempMaxC, unit) -
              convertTempValue(base.today.tempMaxC, unit),
            '°'
          )} high`,
      },
      {
        id: 'diurnal-swing',
        category: 'comfort',
        label: 'Daily Temp Swing',
        getValue: (c) => {
          const swing =
            convertTempValue(c.today.tempMaxC, unit) -
            convertTempValue(c.today.tempMinC, unit);
          return `${Math.round(swing)}°${unit}`;
        },
        getNumeric: (c) => c.today.tempMaxC - c.today.tempMinC,
        prefer: 'lower',
        bestLabel: 'Steadiest',
      },
      {
        id: 'dew-point',
        category: 'comfort',
        label: 'Dew Point',
        getValue: (c) =>
          c.current.dewPointC !== null
            ? formatCompareTemp(c.current.dewPointC, unit)
            : '—',
        getNumeric: (c) => c.current.dewPointC,
        prefer: 'none',
        getDelta: (c, base) =>
          c.current.dewPointC !== null && base.current.dewPointC !== null
            ? formatSignedDelta(
                convertTempValue(c.current.dewPointC, unit) -
                  convertTempValue(base.current.dewPointC, unit),
                tempSuffix
              )
            : null,
      },
      {
        id: 'comfort-score',
        category: 'comfort',
        label: 'Comfort Score',
        getValue: (c) => {
          const res = computeComfortScore(c);
          return `${res.score} / 100 · ${res.label}`;
        },
        getNumeric: (c) => computeComfortScore(c).score,
        prefer: 'higher',
        bestLabel: 'Best',
        getDelta: (c, base) =>
          formatSignedDelta(
            computeComfortScore(c).score - computeComfortScore(base).score,
            ' pts'
          ),
      },
      {
        id: 'rain-prob',
        category: 'rain',
        label: 'Rain Chance (24h Peak)',
        getValue: (c) => `${c.today.precipProbMax}%`,
        getNumeric: (c) => c.today.precipProbMax,
        prefer: 'lower',
        bestLabel: 'Driest',
        getDelta: (c, base) =>
          formatSignedDelta(c.today.precipProbMax - base.today.precipProbMax, '%'),
      },
      {
        id: 'rain-sum',
        category: 'rain',
        label: 'Daily Rain Volume',
        getValue: (c) => `${c.today.precipSumMm.toFixed(1)} mm`,
        getNumeric: (c) => c.today.precipSumMm,
        prefer: 'lower',
        bestLabel: 'Lowest',
        getDelta: (c, base) =>
          formatSignedDelta(c.today.precipSumMm - base.today.precipSumMm, ' mm', 1),
      },
      {
        id: 'humidity',
        category: 'rain',
        label: 'Humidity',
        getValue: (c) => `${c.current.humidityPct}%`,
        getNumeric: (c) => c.current.humidityPct,
        prefer: 'none',
        getDelta: (c, base) =>
          formatSignedDelta(c.current.humidityPct - base.current.humidityPct, '%'),
      },
      {
        id: 'cloud-cover',
        category: 'rain',
        label: 'Cloud Cover',
        getValue: (c) => `${c.current.cloudCoverPct}%`,
        getNumeric: (c) => c.current.cloudCoverPct,
        prefer: 'lower',
        bestLabel: 'Clearest',
        getDelta: (c, base) =>
          formatSignedDelta(c.current.cloudCoverPct - base.current.cloudCoverPct, '%'),
      },
      {
        id: 'visibility',
        category: 'rain',
        label: 'Visibility',
        getValue: (c) => formatCompareVisibility(c.current.visibilityKm, unit),
        getNumeric: (c) => c.current.visibilityKm,
        prefer: 'higher',
        bestLabel: 'Clearest',
      },
      {
        id: 'wind-speed',
        category: 'wind',
        label: 'Wind Speed',
        getValue: (c) => formatCompareWind(c.current.windKmh, unit),
        getNumeric: (c) => c.current.windKmh,
        prefer: 'lower',
        bestLabel: 'Calmest',
        getDelta: (c, base) => {
          const cur =
            unit === 'F' ? c.current.windKmh * 0.621371 : c.current.windKmh;
          const bVal =
            unit === 'F'
              ? base.current.windKmh * 0.621371
              : base.current.windKmh;
          return formatSignedDelta(cur - bVal, windSuffix);
        },
      },
      {
        id: 'wind-gusts',
        category: 'wind',
        label: 'Wind Gusts',
        getValue: (c) => formatCompareWind(c.current.windGustsKmh, unit),
        getNumeric: (c) => c.current.windGustsKmh,
        prefer: 'lower',
        bestLabel: 'Calmest',
      },
      {
        id: 'wind-direction',
        category: 'wind',
        label: 'Wind Direction',
        getValue: (c) =>
          `${degreesToCompass(c.current.windDirDeg)} (${c.current.windDirDeg}°)`,
      },
      {
        id: 'pressure',
        category: 'wind',
        label: 'Surface Pressure',
        getValue: (c) =>
          c.current.pressureHpa !== null ? `${c.current.pressureHpa} hPa` : '—',
        getDelta: (c, base) =>
          c.current.pressureHpa !== null && base.current.pressureHpa !== null
            ? formatSignedDelta(
                c.current.pressureHpa - base.current.pressureHpa,
                ' hPa'
              )
            : null,
      },
      {
        id: 'local-time',
        category: 'sun',
        label: 'Local Time',
        getValue: (c) =>
          `${formatCityLocalClock(c.utcOffsetSeconds, nowMs)} ${c.timezoneAbbr}`,
        getDelta: (c, base) =>
          formatTimezoneDelta(c.utcOffsetSeconds, base.utcOffsetSeconds),
      },
      {
        id: 'sunrise',
        category: 'sun',
        label: 'Sunrise',
        getValue: (c) => c.today.sunriseLabel,
      },
      {
        id: 'sunset',
        category: 'sun',
        label: 'Sunset',
        getValue: (c) => c.today.sunsetLabel,
      },
      {
        id: 'daylight',
        category: 'sun',
        label: 'Daylight Length',
        getValue: (c) => formatDaylightDuration(c.today.daylightSeconds),
        getNumeric: (c) => c.today.daylightSeconds,
        prefer: 'higher',
        bestLabel: 'Longest',
        getDelta: (c, base) =>
          c.today.daylightSeconds !== null && base.today.daylightSeconds !== null
            ? formatDaylightDelta(
                c.today.daylightSeconds - base.today.daylightSeconds
              )
            : null,
      },
      {
        id: 'uv-index',
        category: 'sun',
        label: 'UV Index (Now / Peak)',
        getValue: (c) =>
          `${c.current.uvIndex !== null ? c.current.uvIndex.toFixed(1) : '—'} / ${c.today.uvMax.toFixed(1)}`,
        getNumeric: (c) => c.today.uvMax,
        prefer: 'lower',
        bestLabel: 'Lowest UV',
      },
      {
        id: 'us-aqi',
        category: 'aqi',
        label: 'US Air Quality (AQI)',
        getValue: (c) =>
          c.airQuality.usAqi !== null
            ? `${c.airQuality.usAqi} · ${describeUsAqiBand(c.airQuality.usAqi)}`
            : '—',
        getNumeric: (c) => c.airQuality.usAqi,
        prefer: 'lower',
        bestLabel: 'Cleanest',
        getDelta: (c, base) =>
          c.airQuality.usAqi !== null && base.airQuality.usAqi !== null
            ? formatSignedDelta(c.airQuality.usAqi - base.airQuality.usAqi, ' AQI')
            : null,
      },
      {
        id: 'eu-aqi',
        category: 'aqi',
        label: 'European AQI',
        getValue: (c) =>
          c.airQuality.europeanAqi !== null ? `${c.airQuality.europeanAqi}` : '—',
        getNumeric: (c) => c.airQuality.europeanAqi,
        prefer: 'lower',
        bestLabel: 'Cleanest',
      },
      {
        id: 'pm25',
        category: 'aqi',
        label: 'PM2.5 Fine Particles',
        getValue: (c) =>
          c.airQuality.pm25 !== null ? `${c.airQuality.pm25} µg/m³` : '—',
        getNumeric: (c) => c.airQuality.pm25,
        prefer: 'lower',
        bestLabel: 'Lowest',
      },
      {
        id: 'pm10',
        category: 'aqi',
        label: 'PM10 Coarse Particles',
        getValue: (c) =>
          c.airQuality.pm10 !== null ? `${c.airQuality.pm10} µg/m³` : '—',
        getNumeric: (c) => c.airQuality.pm10,
        prefer: 'lower',
        bestLabel: 'Lowest',
      },
      {
        id: 'ozone',
        category: 'aqi',
        label: 'Ground-Level Ozone (O₃)',
        getValue: (c) =>
          c.airQuality.ozone !== null ? `${c.airQuality.ozone} µg/m³` : '—',
        getNumeric: (c) => c.airQuality.ozone,
        prefer: 'lower',
        bestLabel: 'Lowest',
      },
      {
        id: 'no2',
        category: 'aqi',
        label: 'Nitrogen Dioxide (NO₂)',
        getValue: (c) =>
          c.airQuality.no2 !== null ? `${c.airQuality.no2} µg/m³` : '—',
        getNumeric: (c) => c.airQuality.no2,
        prefer: 'lower',
        bestLabel: 'Lowest',
      },
    ];
  }, [unit, nowMs]);

  const filteredMatrixRows = useMemo(
    () =>
      matrixCategory === 'all'
        ? matrixRows
        : matrixRows.filter((row) => row.category === matrixCategory),
    [matrixRows, matrixCategory]
  );

  const matrixCategories: Array<{ id: CompareMatrixCategory; label: string }> = [
    { id: 'all', label: `All (${matrixRows.length})` },
    { id: 'comfort', label: 'Comfort' },
    { id: 'rain', label: 'Rain & Sky' },
    { id: 'wind', label: 'Wind & Pressure' },
    { id: 'sun', label: 'Sun & Time' },
    { id: 'aqi', label: 'Air Quality' },
  ];

  return (
    <section
      className="compare-section"
      aria-labelledby="multi-city-compare-heading"
    >
      {onBack && (
        <div className="compare-view-topbar weather-reveal">
          <button
            type="button"
            className="compare-back-btn"
            onClick={onBack}
            aria-label={backLabel}
          >
            <ArrowLeft size={15} aria-hidden="true" />
            <span>{backLabel}</span>
          </button>
          <PWAInstallButton />
        </div>
      )}

      <div className="compare-surface weather-reveal">
        {/* Header & Search Controls */}
        <div className="compare-header">
          <div className="compare-header-copy">
            {onBack ? (
              <h1 id="multi-city-compare-heading" className="compare-title">
                Multi-City Comparison
              </h1>
            ) : (
              <h2 id="multi-city-compare-heading" className="compare-title">
                Multi-City Comparison
              </h2>
            )}
            <p className="compare-subtitle" aria-live="polite">
              {pinnedCities.length} of {MAX_COMPARE_CITIES} cities pinned · Saved locally · Live Open-Meteo weather &amp; air quality
              {status === 'loading' && snapshots.length > 0 && (
                <span className="compare-updating-note"> · Updating…</span>
              )}
            </p>
          </div>

          <div className="compare-header-controls">
            {!isActiveCityPinned && !isAtCapacity && (
              <button
                type="button"
                className="compare-action-btn compare-action-btn--primary"
                onClick={handleAddActiveCity}
              >
                <Plus size={15} aria-hidden="true" />
                <span>Add {activeCity.city}</span>
              </button>
            )}

            <div className="compare-search-wrap" ref={searchBoxRef}>
              <Search
                size={15}
                className="compare-search-icon"
                aria-hidden="true"
              />
              <input
                type="text"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={
                  showSuggestions &&
                  searchQuery.trim().length >= 2 &&
                  !isAtCapacity
                }
                aria-controls="compare-city-suggestions"
                aria-activedescendant={
                  activeSuggestionIdx >= 0 && suggestions[activeSuggestionIdx]
                    ? `compare-opt-${suggestions[activeSuggestionIdx].id}`
                    : undefined
                }
                value={searchQuery}
                disabled={isAtCapacity}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setShowSuggestions(true);
                }}
                onFocus={() => setShowSuggestions(true)}
                onKeyDown={handleSearchKeyDown}
                placeholder={
                  isAtCapacity
                    ? 'Limit reached (5 / 5)'
                    : 'Add any city worldwide…'
                }
                aria-label="Search for a city to add to comparison"
                className="compare-search-input"
              />

              {showSuggestions &&
                searchQuery.trim().length >= 2 &&
                !isAtCapacity && (
                  <div
                    id="compare-city-suggestions"
                    className="compare-suggestions"
                    role="listbox"
                    aria-label="Matching cities"
                  >
                    {isSearching ? (
                      <div className="compare-suggestion-empty">
                        Searching cities…
                      </div>
                    ) : suggestions.length === 0 ? (
                      <div className="compare-suggestion-empty">
                        No matching cities found.
                      </div>
                    ) : (
                      suggestions.map((place, index) => {
                        const alreadyPinned = pinnedCities.some((p) =>
                          isSameLocation(p, place)
                        );
                        return (
                          <button
                            key={place.id}
                            id={`compare-opt-${place.id}`}
                            type="button"
                            role="option"
                            aria-selected={index === activeSuggestionIdx}
                            disabled={alreadyPinned}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleSelectSuggestion(place)}
                            className={
                              index === activeSuggestionIdx
                                ? 'compare-suggestion-item compare-suggestion-item--active'
                                : 'compare-suggestion-item'
                            }
                          >
                            <span className="compare-suggestion-name">
                              {place.name}
                            </span>
                            <span className="compare-suggestion-meta">
                              {alreadyPinned
                                ? 'Already pinned'
                                : formatPlaceSubtitle(place)}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
            </div>
          </div>
        </div>

        {/* Utility Bar: Saved Sets, Baseline Diff Mode, Export & Actions */}
        <div className="compare-utility-bar">
          <div className="compare-utility-group">
            {snapshots.length >= 2 && (
              <>
                <label className="compare-baseline-select-wrap">
                  <span className="compare-utility-label">Baseline:</span>
                  <select
                    value={baselineCity?.id ?? ''}
                    onChange={(e) => setBaselineCityId(e.target.value)}
                    aria-label="Select baseline comparison city"
                    className="compare-select"
                  >
                    {snapshots.map((city) => (
                      <option key={city.id} value={city.id}>
                        {city.name}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  aria-pressed={diffMode}
                  onClick={() => setDiffMode((prev) => !prev)}
                  className={
                    diffMode
                      ? 'compare-action-btn compare-action-btn--active'
                      : 'compare-action-btn'
                  }
                  title="Show ± differences relative to the selected baseline city"
                >
                  <span>{diffMode ? '±Δ Diffs On' : '±Δ Diffs Off'}</span>
                </button>
              </>
            )}

            {pinnedCities.length > 0 && !showSaveGroupForm && (
              <button
                type="button"
                className="compare-action-btn"
                onClick={() => setShowSaveGroupForm(true)}
              >
                <Bookmark size={14} aria-hidden="true" />
                <span>Save Set</span>
              </button>
            )}

            {showSaveGroupForm && (
              <form
                onSubmit={handleSaveGroupSubmit}
                className="compare-save-group-form"
              >
                <input
                  type="text"
                  value={groupLabelInput}
                  onChange={(e) => setGroupLabelInput(e.target.value)}
                  placeholder="Set name (e.g. Weekend Trip)"
                  maxLength={40}
                  aria-label="Comparison set name"
                  className="compare-save-group-input"
                  autoFocus
                />
                <button
                  type="submit"
                  className="compare-action-btn compare-action-btn--primary"
                >
                  Save
                </button>
                <button
                  type="button"
                  className="compare-icon-btn"
                  aria-label="Cancel saving set"
                  onClick={() => {
                    setShowSaveGroupForm(false);
                    setGroupLabelInput('');
                  }}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </form>
            )}
          </div>

          <div className="compare-utility-group">
            {pinnedCities.length > 0 && (
              <button
                type="button"
                className={
                  linkCopied
                    ? 'compare-action-btn inline-action-btn--copied'
                    : 'compare-action-btn'
                }
                onClick={() => void handleShareCompareLink()}
                aria-label="Copy shareable link for this city comparison"
                title="Copy shareable link for these compared cities"
              >
                {linkCopied ? (
                  <Check size={14} aria-hidden="true" />
                ) : (
                  <Share2 size={14} aria-hidden="true" />
                )}
                <span>{linkCopied ? 'Link Copied' : 'Share Link'}</span>
              </button>
            )}

            {snapshots.length > 0 && onExportCard && (
              <button
                type="button"
                className="compare-action-btn"
                onClick={() =>
                  onExportCard({
                    kind: 'compare',
                    snapshots,
                    unit,
                  })
                }
                aria-label="Export shareable PNG summary card for this comparison"
                title="Preview and download a shareable PNG comparison card"
              >
                <ImageDown size={14} aria-hidden="true" />
                <span>Export Card</span>
              </button>
            )}

            {snapshots.length > 0 && (
              <>
                <button
                  type="button"
                  className="compare-action-btn"
                  onClick={() => void handleCopySummary()}
                >
                  {copiedNotice ? (
                    <Check size={14} aria-hidden="true" />
                  ) : (
                    <Copy size={14} aria-hidden="true" />
                  )}
                  <span>{copiedNotice ? 'Copied' : 'Copy Summary'}</span>
                </button>

                <button
                  type="button"
                  className="compare-action-btn"
                  onClick={handleExportCsv}
                >
                  <Download size={14} aria-hidden="true" />
                  <span>Export CSV</span>
                </button>

                <button
                  type="button"
                  className="compare-icon-btn"
                  onClick={() => void loadComparison(pinnedCities)}
                  aria-label="Refresh comparison weather"
                  title="Refresh live comparison data"
                >
                  <RefreshCw size={14} aria-hidden="true" />
                </button>
              </>
            )}

            {pinnedCities.length > 0 && (
              <button
                type="button"
                className="compare-action-btn compare-action-btn--ghost"
                onClick={handleClearAll}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        {/* Saved Comparison Sets Row */}
        {savedGroups.length > 0 && (
          <div className="compare-saved-groups" aria-label="Saved comparison sets">
            <span className="compare-utility-label">Saved Sets:</span>
            <div className="compare-saved-groups-list">
              {savedGroups.map((group) => (
                <div key={group.id} className="compare-saved-group-item">
                  <button
                    type="button"
                    onClick={() => handleLoadGroup(group)}
                    className="compare-saved-group-load"
                    title={`Load ${group.cities.map((c) => c.name).join(', ')}`}
                  >
                    <span>{group.label}</span>
                    <span className="compare-saved-group-count">
                      ({group.cities.length})
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteGroup(group.id)}
                    aria-label={`Delete saved set ${group.label}`}
                    className="compare-saved-group-delete"
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Quick Add Strip */}
        {!isAtCapacity && availableQuickAdds.length > 0 && (
          <div className="compare-quick-adds">
            <span className="compare-utility-label">Quick add:</span>
            <div className="compare-quick-adds-list">
              {availableQuickAdds.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => addCity(preset)}
                  className="compare-quick-btn"
                >
                  <Plus size={12} aria-hidden="true" />
                  <span>{preset.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Empty State */}
        {pinnedCities.length === 0 ? (
          <div className="compare-empty-state">
            <p className="compare-empty-title">No cities pinned for comparison yet</p>
            <p className="compare-empty-body">
              Search any city above or pick a starter board below to compare live weather, 24-hour curves, 5-day forecasts, daylight, and air quality side by side.
            </p>
            <div className="compare-empty-actions">
              <button
                type="button"
                className="compare-action-btn compare-action-btn--primary"
                onClick={() => setPinnedCities(DEFAULT_COMPARE_CITIES)}
              >
                Compare Vijayawada &amp; Bengaluru
              </button>
              <button
                type="button"
                className="compare-action-btn"
                onClick={() =>
                  setPinnedCities([
                    QUICK_ADD_COMPARE_CITIES[0],
                    QUICK_ADD_COMPARE_CITIES[5],
                    QUICK_ADD_COMPARE_CITIES[6],
                  ])
                }
              >
                Compare Global Timezones (Vijayawada · London · Tokyo)
              </button>
              <button
                type="button"
                className="compare-action-btn"
                onClick={handleAddActiveCity}
              >
                <Plus size={14} aria-hidden="true" />
                <span>Add {activeCity.city}</span>
              </button>
            </div>
          </div>
        ) : status === 'error' ? (
          <div className="compare-error-state" role="alert">
            <p className="compare-error-text">
              {errorMessage ?? 'Unable to load comparison data right now.'}
            </p>
            <button
              type="button"
              className="compare-action-btn compare-action-btn--primary"
              onClick={() => void loadComparison(pinnedCities)}
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : status === 'loading' && snapshots.length === 0 ? (
          <div className="compare-loading-skeleton" aria-busy="true">
            <div className="compare-cards-grid">
              {pinnedCities.map((city) => (
                <div key={city.id} className="compare-city-card compare-city-card--skeleton">
                  <div className="skeleton-block compare-skel-line-md" />
                  <div className="skeleton-block compare-skel-line-lg" />
                  <div className="skeleton-block compare-skel-line-sm" />
                </div>
              ))}
            </div>
            <div className="skeleton-block compare-skel-chart" />
          </div>
        ) : (
          <>
            {/* Winner Verdict Strip */}
            {snapshots.length >= 2 && verdict.bestOverall && (
              <div className="compare-verdict-strip" aria-label="Comparison highlights">
                <span className="compare-verdict-lead">
                  <Sparkles size={14} aria-hidden="true" />
                  <span>Comparison Verdict</span>
                </span>
                <div className="compare-verdict-items">
                  <span>
                    <strong>Best Overall:</strong> {verdict.bestOverall.city.name} ({verdict.bestOverall.score}/100)
                  </span>
                  {verdict.warmest && verdict.coolest && (
                    <span>
                      <strong>Warmest:</strong> {verdict.warmest.name} ({formatCompareTemp(verdict.warmest.current.tempC, unit)}) ·{' '}
                      <strong>Coolest:</strong> {verdict.coolest.name} ({formatCompareTemp(verdict.coolest.current.tempC, unit)}
                      {verdict.tempSpreadC >= 1
                        ? ` · ${Math.round(
                            convertTempValue(verdict.warmest.current.tempC, unit) -
                              convertTempValue(verdict.coolest.current.tempC, unit)
                          )}° spread`
                        : ''}
                      )
                    </span>
                  )}
                  {verdict.cleanestAir && verdict.cleanestAir.airQuality.usAqi !== null && (
                    <span>
                      <strong>Cleanest Air:</strong> {verdict.cleanestAir.name} ({verdict.cleanestAir.airQuality.usAqi} US AQI)
                    </span>
                  )}
                  {verdict.driest && (
                    <span>
                      <strong>Driest:</strong> {verdict.driest.name} ({verdict.driest.today.precipProbMax}% rain)
                    </span>
                  )}
                  {verdict.longestDaylight && (
                    <span>
                      <strong>Longest Daylight:</strong> {verdict.longestDaylight.name} ({formatDaylightDuration(verdict.longestDaylight.today.daylightSeconds)})
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* City Summary Strip */}
            <div className="compare-cards-grid">
              {snapshots.map((city, idx) => {
                const cond = describeWmoWeatherCode(city.current.weatherCode);
                const comfort = computeComfortScore(city);
                const isBase = baselineCity?.id === city.id;
                const localClock = formatCityLocalClock(city.utcOffsetSeconds, nowMs);
                const tzDiff =
                  baselineCity && !isBase
                    ? formatTimezoneDelta(
                        city.utcOffsetSeconds,
                        baselineCity.utcOffsetSeconds
                      )
                    : null;

                const tempDiffText =
                  diffMode && baselineCity && !isBase
                    ? formatSignedDelta(
                        convertTempValue(city.current.tempC, unit) -
                          convertTempValue(baselineCity.current.tempC, unit),
                        `°${unit}`
                      )
                    : null;

                const callouts: string[] = [];
                if (snapshots.length >= 2) {
                  if (verdict.bestOverall?.city.id === city.id) {
                    callouts.push('Best Overall');
                  }
                  if (verdict.warmest?.id === city.id && verdict.tempSpreadC >= 1) {
                    callouts.push('Warmest');
                  } else if (
                    verdict.coolest?.id === city.id &&
                    verdict.tempSpreadC >= 1
                  ) {
                    callouts.push('Coolest');
                  }
                  if (verdict.cleanestAir?.id === city.id) {
                    callouts.push('Cleanest Air');
                  }
                }

                return (
                  <article key={city.id} className="compare-city-card">
                    <div className="compare-card-top">
                      <div className="compare-card-identity">
                        <span
                          className={`compare-series-swatch compare-series-bg-${idx % 5}`}
                          aria-hidden="true"
                        />
                        <div className="compare-card-names">
                          <h3 className="compare-card-city">{city.name}</h3>
                          <p className="compare-card-region">
                            {[city.region, city.country].filter(Boolean).join(', ') ||
                              'Global Location'}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemoveCity(city.id)}
                        aria-label={`Remove ${city.name} from comparison`}
                        className="compare-card-remove"
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    </div>

                    <div className="compare-card-clock">
                      <Clock size={12} aria-hidden="true" />
                      <span>
                        {localClock} {city.timezoneAbbr} · {city.isDay ? 'Day' : 'Night'}
                      </span>
                      {tzDiff && tzDiff !== 'Same time' && (
                        <span className="compare-delta-inline">{tzDiff}</span>
                      )}
                    </div>

                    <div className="compare-card-reading">
                      <span className="compare-card-emoji" aria-hidden="true">
                        {cond.emoji}
                      </span>
                      <span className="compare-card-temp">
                        {formatCompareTemp(city.current.tempC, unit)}
                      </span>
                      <div className="compare-card-subreading">
                        <span>{cond.condition}</span>
                        <span>
                          H {formatCompareTempShort(city.today.tempMaxC, unit)} · L{' '}
                          {formatCompareTempShort(city.today.tempMinC, unit)}
                          {tempDiffText ? ` · ${tempDiffText} vs base` : ''}
                        </span>
                      </div>
                    </div>

                    <div className="compare-card-meta-line">
                      <span>
                        Comfort <strong>{comfort.score}/100</strong> ({comfort.label})
                      </span>
                      {city.airQuality.usAqi !== null && (
                        <span>
                          AQI <strong>{city.airQuality.usAqi}</strong>
                        </span>
                      )}
                    </div>

                    {callouts.length > 0 && (
                      <p className="compare-card-callouts">
                        {callouts.join(' · ')}
                      </p>
                    )}

                    <div className="compare-card-actions">
                      {snapshots.length >= 2 && (
                        <button
                          type="button"
                          onClick={() => setBaselineCityId(city.id)}
                          disabled={isBase}
                          className={
                            isBase
                              ? 'compare-card-btn compare-card-btn--base'
                              : 'compare-card-btn'
                          }
                        >
                          {isBase ? 'Baseline' : 'Set Base'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onFocusCity(city.lat, city.lng, city.name)}
                        className="compare-card-btn compare-card-btn--focus"
                      >
                        <MapPin size={13} aria-hidden="true" />
                        <span>Dashboard &amp; Map</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Workspace Deep-Dive Tabs */}
            <div
              className="compare-workspace-tabs"
              role="tablist"
              aria-label="Comparison detail views"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'charts'}
                onClick={() => setActiveTab('charts')}
                className={
                  activeTab === 'charts'
                    ? 'compare-tab-btn compare-tab-btn--active'
                    : 'compare-tab-btn'
                }
              >
                24h Interactive Charts
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'forecast'}
                onClick={() => setActiveTab('forecast')}
                className={
                  activeTab === 'forecast'
                    ? 'compare-tab-btn compare-tab-btn--active'
                    : 'compare-tab-btn'
                }
              >
                5-Day Forecast
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'matrix'}
                onClick={() => setActiveTab('matrix')}
                className={
                  activeTab === 'matrix'
                    ? 'compare-tab-btn compare-tab-btn--active'
                    : 'compare-tab-btn'
                }
              >
                Full Metrics &amp; AQI ({matrixRows.length})
              </button>
            </div>

            {/* Tab 1: 4-Metric Interactive 24h Overlay SVG */}
            {activeTab === 'charts' && (
              <MultiCityHourlyChart
                cities={snapshots}
                baselineCityId={baselineCity?.id ?? ''}
                diffMode={diffMode && snapshots.length >= 2}
                unit={unit}
              />
            )}

            {/* Tab 2: 5-Day Side-by-Side Forecast Grid */}
            {activeTab === 'forecast' && (
              <div className="compare-forecast-panel">
                <div className="compare-table-scroll">
                  <table className="compare-table compare-forecast-table">
                    <thead>
                      <tr>
                        <th scope="col">Day</th>
                        {snapshots.map((city, idx) => (
                          <th key={city.id} scope="col">
                            <span className="compare-th-city">
                              <span
                                className={`compare-series-swatch compare-series-bg-${idx % 5}`}
                                aria-hidden="true"
                              />
                              <span>{city.name}</span>
                            </span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {[0, 1, 2, 3, 4].map((dayIdx) => {
                        const refDay = snapshots[0]?.daily5[dayIdx];
                        if (!refDay) return null;

                        // Pick driest / mildest city for this day
                        let bestDayCityId: string | null = null;
                        if (snapshots.length >= 2) {
                          let bestScore = -Infinity;
                          for (const c of snapshots) {
                            const d = c.daily5[dayIdx];
                            if (!d) continue;
                            const avgTemp = (d.tempMaxC + d.tempMinC) / 2;
                            const dayScore =
                              100 -
                              d.precipProbMax * 0.6 -
                              Math.abs(avgTemp - 22) * 2;
                            if (dayScore > bestScore) {
                              bestScore = dayScore;
                              bestDayCityId = c.id;
                            }
                          }
                        }

                        const totalSpan = Math.max(
                          1,
                          forecastRangeBounds.maxC - forecastRangeBounds.minC
                        );

                        return (
                          <tr key={refDay.dateIso || dayIdx}>
                            <th scope="row" className="compare-day-col">
                              <span className="compare-day-short">
                                {refDay.dayShort}
                              </span>
                              <span className="compare-day-date">
                                {refDay.dateLabel}
                              </span>
                            </th>

                            {snapshots.map((city, idx) => {
                              const d = city.daily5[dayIdx];
                              if (!d) {
                                return <td key={city.id}>—</td>;
                              }
                              const cond = describeWmoWeatherCode(d.weatherCode);
                              const startPct =
                                ((d.tempMinC - forecastRangeBounds.minC) /
                                  totalSpan) *
                                100;
                              const widthPct = Math.max(
                                10,
                                ((d.tempMaxC - d.tempMinC) / totalSpan) * 100
                              );
                              const isBestDay = bestDayCityId === city.id;

                              return (
                                <td
                                  key={city.id}
                                  className={
                                    isBestDay
                                      ? 'compare-day-cell compare-day-cell--best'
                                      : 'compare-day-cell'
                                  }
                                >
                                  <div className="compare-day-top">
                                    <span aria-hidden="true">{cond.emoji}</span>
                                    <span className="compare-day-cond">
                                      {cond.condition}
                                    </span>
                                  </div>

                                  <div className="compare-day-bar-row">
                                    <span className="compare-day-low">
                                      {formatCompareTempShort(d.tempMinC, unit)}
                                    </span>
                                    <svg
                                      viewBox="0 0 100 8"
                                      className="compare-range-svg"
                                      aria-hidden="true"
                                    >
                                      <rect
                                        x="0"
                                        y="1"
                                        width="100"
                                        height="6"
                                        rx="3"
                                        className="compare-range-track"
                                      />
                                      <rect
                                        x={Math.max(0, Math.min(90, startPct))}
                                        y="1"
                                        width={Math.min(
                                          100 - Math.max(0, Math.min(90, startPct)),
                                          widthPct
                                        )}
                                        height="6"
                                        rx="3"
                                        className={`compare-series-fill-${idx % 5}`}
                                      />
                                    </svg>
                                    <span className="compare-day-high">
                                      {formatCompareTempShort(d.tempMaxC, unit)}
                                    </span>
                                  </div>

                                  <div className="compare-day-meta">
                                    <span>
                                      Rain {d.precipProbMax}%
                                      {d.precipSumMm > 0
                                        ? ` · ${d.precipSumMm} mm`
                                        : ''}
                                    </span>
                                    {isBestDay && (
                                      <span className="compare-standout-text">
                                        Best Day
                                      </span>
                                    )}
                                  </div>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Tab 3: Full 26-Metric Categorized Weather, Sun & Air Quality Matrix */}
            {activeTab === 'matrix' && (
              <div className="compare-matrix-panel">
                <div
                  className="compare-category-bar"
                  role="tablist"
                  aria-label="Filter metrics by category"
                >
                  {matrixCategories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      role="tab"
                      aria-selected={matrixCategory === cat.id}
                      onClick={() => setMatrixCategory(cat.id)}
                      className={
                        matrixCategory === cat.id
                          ? 'compare-metric-btn compare-metric-btn--active'
                          : 'compare-metric-btn'
                      }
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>

                <div className="compare-table-scroll">
                  <table className="compare-table compare-matrix-table">
                    <thead>
                      <tr>
                        <th scope="col">Metric</th>
                        {snapshots.map((city, idx) => (
                          <th key={city.id} scope="col">
                            <span className="compare-th-city">
                              <span
                                className={`compare-series-swatch compare-series-bg-${idx % 5}`}
                                aria-hidden="true"
                              />
                              <span>{city.name}</span>
                              {baselineCity?.id === city.id &&
                                snapshots.length >= 2 && (
                                  <span className="compare-th-base">Base</span>
                                )}
                            </span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMatrixRows.map((row) => {
                        // Determine standout city for this row if applicable
                        let winnerVal: number | null = null;
                        if (
                          snapshots.length >= 2 &&
                          row.getNumeric &&
                          row.prefer &&
                          row.prefer !== 'none'
                        ) {
                          const nums = snapshots
                            .map((c) => row.getNumeric?.(c) ?? null)
                            .filter((n): n is number => n !== null && Number.isFinite(n));
                          if (nums.length >= 2) {
                            const minN = Math.min(...nums);
                            const maxN = Math.max(...nums);
                            if (maxN - minN > 0.001) {
                              winnerVal = row.prefer === 'higher' ? maxN : minN;
                            }
                          }
                        }

                        return (
                          <tr key={row.id}>
                            <th scope="row" className="compare-matrix-label">
                              {row.label}
                            </th>
                            {snapshots.map((city) => {
                              const numVal = row.getNumeric?.(city) ?? null;
                              const isWinner =
                                winnerVal !== null &&
                                numVal !== null &&
                                Math.abs(numVal - winnerVal) < 0.001;
                              const isBase = baselineCity?.id === city.id;
                              const deltaStr =
                                diffMode &&
                                baselineCity &&
                                !isBase &&
                                row.getDelta
                                  ? row.getDelta(city, baselineCity)
                                  : null;

                              return (
                                <td
                                  key={city.id}
                                  className={
                                    isWinner
                                      ? 'compare-matrix-cell compare-matrix-cell--best'
                                      : 'compare-matrix-cell'
                                  }
                                >
                                  <span className="compare-matrix-value">
                                    {row.getValue(city)}
                                  </span>
                                  {isWinner && row.bestLabel && (
                                    <span className="compare-standout-text">
                                      · {row.bestLabel}
                                    </span>
                                  )}
                                  {deltaStr && deltaStr !== 'Same time' && (
                                    <span className="compare-delta-inline">
                                      {deltaStr}
                                    </span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
