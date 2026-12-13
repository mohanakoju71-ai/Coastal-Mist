import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Bike,
  Car,
  Check,
  CheckCircle2,
  Clock,
  CloudRain,
  Compass,
  Droplets,
  Eye,
  Footprints,
  ImageDown,
  LocateFixed,
  MapPin,
  Navigation,
  RefreshCw,
  Share2,
  ShieldAlert,
  Wind,
  X,
} from 'lucide-react';
import {
  formatTemp,
  formatWind,
  type CityWeather,
  type TemperatureUnit,
} from '../data/sampleWeather';
import {
  EXAMPLE_ROUTES,
  evaluateRoutePlan,
  formatClockLabel,
  formatDistance,
  formatDuration,
  formatPlaceSubtitle,
  toLocalDateTimeInputValue,
  type RoutePlaceSuggestion,
  type RoutePlanData,
  type RouteTravelMode,
  type SavedRouteEntry,
} from '../data/routeWeather';
import {
  fetchApproximateLocation,
  fetchRouteWeatherPlan,
  reverseGeocodeRoutePoint,
  searchRoutePlaces,
} from '../services/weatherApi';
import {
  buildRouteShareUrl,
  copyTextToClipboard,
  type RouteDeepLink,
} from '../utils/deepLinks';
import type { ShareCardPayload } from '../utils/shareCardCanvas';
import { PWAInstallButton } from './PWAInstallButton';
import { RouteTripIntelligenceRow } from './RouteTripIntelligenceRow';
import {
  RouteWeatherMap,
  type RouteMapPickMode,
} from './RouteWeatherMap';

export interface RouteTripHandoff {
  destination: RoutePlaceSuggestion;
  nonce: number;
}

interface RoutePlannerSectionProps {
  activeCity: CityWeather;
  unit: TemperatureUnit;
  initialSharedRoute?: RouteDeepLink | null;
  tripHandoff?: RouteTripHandoff | null;
  onExportCard?: (payload: ShareCardPayload) => void;
}

const SAVED_ROUTES_KEY = 'coastal-mist-route-history-v1';
const MAX_SAVED_ROUTES = 6;

const TRAVEL_MODES: Array<{
  id: RouteTravelMode;
  label: string;
}> = [
  { id: 'driving', label: 'Driving' },
  { id: 'cycling', label: 'Cycling' },
  { id: 'walking', label: 'Walking' },
];

function loadSavedRoutes(): SavedRouteEntry[] {
  try {
    const raw = window.localStorage.getItem(SAVED_ROUTES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SavedRouteEntry =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          Boolean(item.origin?.name) &&
          typeof item.origin?.lat === 'number' &&
          Boolean(item.destination?.name) &&
          typeof item.destination?.lat === 'number'
      )
      .slice(0, MAX_SAVED_ROUTES);
  } catch {
    return [];
  }
}

function persistSavedRoutes(entries: SavedRouteEntry[]): void {
  try {
    window.localStorage.setItem(SAVED_ROUTES_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function cityWeatherToPlace(city: CityWeather): RoutePlaceSuggestion {
  return {
    id: `active-${city.id}`,
    name: city.city,
    region: city.region,
    country: city.country,
    lat: city.coordinates.lat,
    lng: city.coordinates.lng,
  };
}

function formatPinCoordsLabel(lat: number, lng: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lngDir = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}°${latDir}, ${Math.abs(lng).toFixed(2)}°${lngDir}`;
}

function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function RoutePlannerSection({
  activeCity,
  unit,
  initialSharedRoute = null,
  tripHandoff = null,
  onExportCard,
}: RoutePlannerSectionProps) {
  const [originQuery, setOriginQuery] = useState<string>(
    () => initialSharedRoute?.origin.name ?? activeCity.city
  );
  const [originPlace, setOriginPlace] = useState<RoutePlaceSuggestion | null>(
    () => initialSharedRoute?.origin ?? cityWeatherToPlace(activeCity)
  );
  const [destinationQuery, setDestinationQuery] = useState<string>(
    () => initialSharedRoute?.destination.name ?? ''
  );
  const [destinationPlace, setDestinationPlace] =
    useState<RoutePlaceSuggestion | null>(
      () => initialSharedRoute?.destination ?? null
    );

  const [originSuggestions, setOriginSuggestions] = useState<
    RoutePlaceSuggestion[]
  >([]);
  const [destinationSuggestions, setDestinationSuggestions] = useState<
    RoutePlaceSuggestion[]
  >([]);
  const [focusedField, setFocusedField] = useState<
    'origin' | 'destination' | null
  >(null);

  const [mode, setMode] = useState<RouteTravelMode>(
    () => initialSharedRoute?.mode ?? 'driving'
  );
  const [departureMs, setDepartureMs] = useState<number>(() => Date.now());
  const [departureMode, setDepartureMode] = useState<'now' | 'custom'>('now');

  const [isPlanning, setIsPlanning] = useState<boolean>(false);
  const [isLocatingOrigin, setIsLocatingOrigin] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [locationNote, setLocationNote] = useState<string | null>(null);

  const [routePlan, setRoutePlan] = useState<RoutePlanData | null>(null);
  const [selectedCheckpointId, setSelectedCheckpointId] = useState<
    string | null
  >(null);
  const [pickMode, setPickMode] = useState<RouteMapPickMode>('destination');
  const [savedRoutes, setSavedRoutes] =
    useState<SavedRouteEntry[]>(loadSavedRoutes);
  const [linkCopied, setLinkCopied] = useState<boolean>(false);

  const planAbortRef = useRef<AbortController | null>(null);
  const originGeoAbortRef = useRef<AbortController | null>(null);
  const destGeoAbortRef = useRef<AbortController | null>(null);
  const ipGeoAbortRef = useRef<AbortController | null>(null);
  const pinReverseAbortRef = useRef<AbortController | null>(null);
  const checkpointRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const lastRequestRef = useRef<(() => void) | null>(null);
  const appliedSharedRouteRef = useRef<boolean>(false);
  const shareTimerRef = useRef<number | null>(null);
  const originInputRef = useRef<HTMLInputElement | null>(null);
  const handledTripNonceRef = useRef<number | null>(null);
  const handoffAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      planAbortRef.current?.abort();
      originGeoAbortRef.current?.abort();
      destGeoAbortRef.current?.abort();
      ipGeoAbortRef.current?.abort();
      pinReverseAbortRef.current?.abort();
      handoffAbortRef.current?.abort();
      if (shareTimerRef.current !== null) {
        window.clearTimeout(shareTimerRef.current);
      }
    };
  }, []);

  // Debounced Open-Meteo place autocomplete for Origin
  useEffect(() => {
    if (focusedField !== 'origin') {
      return;
    }
    const trimmed = originQuery.trim();
    if (trimmed.length < 2) {
      setOriginSuggestions([]);
      return;
    }

    const timer = window.setTimeout(() => {
      originGeoAbortRef.current?.abort();
      const controller = new AbortController();
      originGeoAbortRef.current = controller;

      searchRoutePlaces(trimmed, controller.signal)
        .then((results) => {
          if (!controller.signal.aborted) {
            setOriginSuggestions(results);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setOriginSuggestions([]);
          }
        });
    }, 240);

    return () => window.clearTimeout(timer);
  }, [originQuery, focusedField]);

  // Debounced Open-Meteo place autocomplete for Destination
  useEffect(() => {
    if (focusedField !== 'destination') {
      return;
    }
    const trimmed = destinationQuery.trim();
    if (trimmed.length < 2) {
      setDestinationSuggestions([]);
      return;
    }

    const timer = window.setTimeout(() => {
      destGeoAbortRef.current?.abort();
      const controller = new AbortController();
      destGeoAbortRef.current = controller;

      searchRoutePlaces(trimmed, controller.signal)
        .then((results) => {
          if (!controller.signal.aborted) {
            setDestinationSuggestions(results);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setDestinationSuggestions([]);
          }
        });
    }, 240);

    return () => window.clearTimeout(timer);
  }, [destinationQuery, focusedField]);

  const recordSavedRoute = useCallback((plan: RoutePlanData) => {
    const entry: SavedRouteEntry = {
      id: `${plan.origin.name.toLowerCase()}-${plan.destination.name.toLowerCase()}-${plan.mode}`,
      origin: plan.origin,
      destination: plan.destination,
      mode: plan.mode,
      savedAt: Date.now(),
    };

    setSavedRoutes((prev) => {
      const deduped = prev.filter((item) => item.id !== entry.id);
      const next = [entry, ...deduped].slice(0, MAX_SAVED_ROUTES);
      persistSavedRoutes(next);
      return next;
    });
  }, []);

  const executeRoutePlan = useCallback(
    async (params: {
      originInput: RoutePlaceSuggestion | { query: string };
      destinationInput: RoutePlaceSuggestion | { query: string };
      travelMode: RouteTravelMode;
    }) => {
      planAbortRef.current?.abort();
      const controller = new AbortController();
      planAbortRef.current = controller;

      setFocusedField(null);
      setOriginSuggestions([]);
      setDestinationSuggestions([]);
      setErrorMessage(null);
      setIsPlanning(true);

      lastRequestRef.current = () => {
        void executeRoutePlan(params);
      };

      try {
        const result = await fetchRouteWeatherPlan(
          {
            origin: params.originInput,
            destination: params.destinationInput,
            mode: params.travelMode,
          },
          controller.signal
        );

        if (controller.signal.aborted) {
          return;
        }

        setRoutePlan(result);
        setOriginPlace(result.origin);
        setOriginQuery(result.origin.name);
        setDestinationPlace(result.destination);
        setDestinationQuery(result.destination.name);
        setSelectedCheckpointId(result.checkpoints[0]?.id ?? null);
        setPickMode('inspect');
        if (departureMode === 'now') {
          setDepartureMs(Date.now());
        }
        recordSavedRoute(result);
        setIsPlanning(false);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setIsPlanning(false);
        setErrorMessage(
          err instanceof Error && err.message
            ? err.message
            : 'Unable to calculate weather along this route right now.'
        );
      }
    },
    [departureMode, recordSavedRoute]
  );

  // Auto-run route weather plan when opened via a ?route= deep link
  useEffect(() => {
    if (!initialSharedRoute || appliedSharedRouteRef.current) {
      return;
    }
    appliedSharedRouteRef.current = true;
    void executeRoutePlan({
      originInput: initialSharedRoute.origin,
      destinationInput: initialSharedRoute.destination,
      travelMode: initialSharedRoute.mode,
    });
  }, [executeRoutePlan, initialSharedRoute]);

  const shareableOrigin = routePlan?.origin ?? originPlace;
  const shareableDestination = routePlan?.destination ?? destinationPlace;

  async function handleShareRoute() {
    if (!shareableOrigin || !shareableDestination) return;
    const shareUrl = buildRouteShareUrl(
      shareableOrigin,
      shareableDestination,
      routePlan?.mode ?? mode,
      unit
    );
    const ok = await copyTextToClipboard(shareUrl);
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

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedOrigin = originQuery.trim();
    const trimmedDest = destinationQuery.trim();

    if (!trimmedOrigin) {
      setErrorMessage('Please enter an origin city or use your current location.');
      return;
    }
    if (!trimmedDest) {
      setErrorMessage('Please enter a destination city to plan route weather.');
      return;
    }

    const originInput =
      originPlace &&
      originPlace.name.toLowerCase() === trimmedOrigin.toLowerCase()
        ? originPlace
        : { query: trimmedOrigin };

    const destinationInput =
      destinationPlace &&
      destinationPlace.name.toLowerCase() === trimmedDest.toLowerCase()
        ? destinationPlace
        : { query: trimmedDest };

    void executeRoutePlan({
      originInput,
      destinationInput,
      travelMode: mode,
    });
  }

  function handleSwapEndpoints() {
    const nextOriginQuery = destinationQuery;
    const nextOriginPlace = destinationPlace;
    const nextDestQuery = originQuery;
    const nextDestPlace = originPlace;

    setOriginQuery(nextOriginQuery);
    setOriginPlace(nextOriginPlace);
    setDestinationQuery(nextDestQuery);
    setDestinationPlace(nextDestPlace);
    setErrorMessage(null);

    if (nextOriginPlace && nextDestPlace && routePlan) {
      void executeRoutePlan({
        originInput: nextOriginPlace,
        destinationInput: nextDestPlace,
        travelMode: mode,
      });
    }
  }

  function handleModeChange(nextMode: RouteTravelMode) {
    setMode(nextMode);
    if (routePlan && originPlace && destinationPlace) {
      void executeRoutePlan({
        originInput: originPlace,
        destinationInput: destinationPlace,
        travelMode: nextMode,
      });
    }
  }

  function handleUseActiveCity() {
    const place = cityWeatherToPlace(activeCity);
    setOriginPlace(place);
    setOriginQuery(place.name);
    setOriginSuggestions([]);
    setLocationNote(null);
    setErrorMessage(null);
  }

  async function fallbackOriginToIp(reason: string) {
    ipGeoAbortRef.current?.abort();
    const controller = new AbortController();
    ipGeoAbortRef.current = controller;

    try {
      const approx = await fetchApproximateLocation(controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      const place: RoutePlaceSuggestion = {
        id: `ip-${approx.lat.toFixed(3)}-${approx.lng.toFixed(3)}`,
        name: approx.city,
        region: approx.region,
        country: approx.country,
        lat: approx.lat,
        lng: approx.lng,
      };
      setOriginPlace(place);
      setOriginQuery(place.name);
      setLocationNote(
        `Origin set near ${place.name} using approximate network location (${reason}).`
      );
      setIsLocatingOrigin(false);
    } catch {
      if (!controller.signal.aborted) {
        setIsLocatingOrigin(false);
        setErrorMessage(
          'Could not detect your location automatically. Enter your starting city above.'
        );
      }
    }
  }

  function handleUseMyLocationOrigin() {
    setErrorMessage(null);
    setLocationNote(null);
    setIsLocatingOrigin(true);

    if (!('geolocation' in navigator)) {
      void fallbackOriginToIp('browser GPS unavailable');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setIsLocatingOrigin(false);
        const lat = Math.round(position.coords.latitude * 10000) / 10000;
        const lng = Math.round(position.coords.longitude * 10000) / 10000;
        const place: RoutePlaceSuggestion = {
          id: `gps-${lat}-${lng}`,
          name: 'My Current Location',
          region: `${lat.toFixed(2)}°, ${lng.toFixed(2)}°`,
          country: '',
          lat,
          lng,
        };
        setOriginPlace(place);
        setOriginQuery(place.name);
      },
      () => {
        void fallbackOriginToIp('exact browser GPS unavailable');
      },
      { enableHighAccuracy: false, timeout: 7000, maximumAge: 300000 }
    );
  }

  function handleRunPresetOrSaved(
    origin: RoutePlaceSuggestion,
    destination: RoutePlaceSuggestion,
    travelMode: RouteTravelMode
  ) {
    setOriginPlace(origin);
    setOriginQuery(origin.name);
    setDestinationPlace(destination);
    setDestinationQuery(destination.name);
    setMode(travelMode);
    void executeRoutePlan({
      originInput: origin,
      destinationInput: destination,
      travelMode,
    });
  }

  function handleRemoveSavedRoute(id: string) {
    setSavedRoutes((prev) => {
      const next = prev.filter((item) => item.id !== id);
      persistSavedRoutes(next);
      return next;
    });
  }

  function handleClearSavedRoutes() {
    setSavedRoutes([]);
    persistSavedRoutes([]);
  }

  function handleDepartureQuickPreset(offsetHours: number) {
    if (offsetHours === 0) {
      setDepartureMode('now');
      setDepartureMs(Date.now());
      return;
    }
    setDepartureMode('custom');
    setDepartureMs(Date.now() + offsetHours * 3600 * 1000);
  }

  function handleDepartureInputChange(rawValue: string) {
    const parsed = Date.parse(rawValue);
    if (!Number.isNaN(parsed)) {
      setDepartureMode('custom');
      setDepartureMs(parsed);
    }
  }

  const handleSelectCheckpoint = useCallback(
    (checkpointId: string, scrollIntoList = false) => {
      setSelectedCheckpointId(checkpointId);
      if (scrollIntoList) {
        const el = checkpointRefs.current[checkpointId];
        el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    },
    []
  );

  const handleMapPickPoint = useCallback(
    async (lat: number, lng: number, target: 'origin' | 'destination') => {
      pinReverseAbortRef.current?.abort();
      const controller = new AbortController();
      pinReverseAbortRef.current = controller;

      setFocusedField(null);
      setOriginSuggestions([]);
      setDestinationSuggestions([]);
      setErrorMessage(null);
      setLocationNote(null);

      const immediatePlace: RoutePlaceSuggestion = {
        id: `pin-${target}-${lat.toFixed(4)}-${lng.toFixed(4)}`,
        name: formatPinCoordsLabel(lat, lng),
        region: '',
        country: '',
        lat,
        lng,
      };

      if (target === 'origin') {
        setOriginPlace(immediatePlace);
        setOriginQuery(immediatePlace.name);
      } else {
        setDestinationPlace(immediatePlace);
        setDestinationQuery(immediatePlace.name);
      }

      const otherPlace = target === 'origin' ? destinationPlace : originPlace;
      const shouldPlanAfterResolve = Boolean(otherPlace);

      if (shouldPlanAfterResolve) {
        setIsPlanning(true);
      } else if (target === 'origin') {
        setPickMode('destination');
      } else {
        setPickMode('origin');
      }

      let resolvedPlace = immediatePlace;
      try {
        const lookedUp = await reverseGeocodeRoutePoint(
          lat,
          lng,
          controller.signal
        );
        if (controller.signal.aborted) {
          return;
        }
        if (lookedUp) {
          resolvedPlace = lookedUp;
          if (target === 'origin') {
            setOriginPlace(resolvedPlace);
            setOriginQuery(resolvedPlace.name);
          } else {
            setDestinationPlace(resolvedPlace);
            setDestinationQuery(resolvedPlace.name);
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }

      if (shouldPlanAfterResolve && otherPlace) {
        const nextOrigin = target === 'origin' ? resolvedPlace : otherPlace;
        const nextDestination =
          target === 'destination' ? resolvedPlace : otherPlace;
        void executeRoutePlan({
          originInput: nextOrigin,
          destinationInput: nextDestination,
          travelMode: mode,
        });
      }
    },
    [destinationPlace, executeRoutePlan, mode, originPlace]
  );

  const evaluated = useMemo(() => {
    if (!routePlan) {
      return null;
    }
    return evaluateRoutePlan(routePlan, departureMs);
  }, [routePlan, departureMs]);

  const minDepartureInput = toLocalDateTimeInputValue(Date.now() - 15 * 60 * 1000);
  const maxDepartureInput = toLocalDateTimeInputValue(
    Date.now() + 114 * 3600 * 1000
  );

  const handleApplyBestDayDeparture = useCallback(
    (targetMs: number, dayLabel: string) => {
      if (!routePlan) return;
      const times = routePlan.checkpoints[0]?.hourly.timeUtc ?? [];
      let clampedMs = targetMs;
      if (times.length > 0) {
        const firstMs = Date.parse(times[0]);
        const lastMs = Date.parse(times[times.length - 1]);
        const maxAllowed = lastMs - routePlan.durationSec * 1000;
        if (!Number.isNaN(firstMs) && !Number.isNaN(maxAllowed)) {
          clampedMs = Math.max(firstMs, Math.min(maxAllowed, targetMs));
        }
      }
      setDepartureMode('custom');
      setDepartureMs(clampedMs);
      setLocationNote(
        `Route departure updated to ${dayLabel} (${formatClockLabel(clampedMs)}) — checkpoints and map synced.`
      );
    },
    [routePlan]
  );

  const isBusy = isPlanning || isLocatingOrigin;

  // One-click "Plan Trip" handoff from Weather card
  useEffect(() => {
    if (!tripHandoff || handledTripNonceRef.current === tripHandoff.nonce) {
      return;
    }
    handledTripNonceRef.current = tripHandoff.nonce;
    const dest = tripHandoff.destination;

    handoffAbortRef.current?.abort();
    const controller = new AbortController();
    handoffAbortRef.current = controller;

    setDestinationPlace(dest);
    setDestinationQuery(dest.name);
    setDestinationSuggestions([]);
    setOriginSuggestions([]);
    setRoutePlan(null);
    setErrorMessage(null);
    setLocationNote(`Detecting your starting location for a trip to ${dest.name}...`);
    setIsLocatingOrigin(true);

    const finalizeDetectedOrigin = (
      originCandidate: RoutePlaceSuggestion,
      sourceNote?: string
    ) => {
      if (controller.signal.aborted) return;
      setIsLocatingOrigin(false);

      const distKm = haversineKm(
        originCandidate.lat,
        originCandidate.lng,
        dest.lat,
        dest.lng
      );

      if (distKm < 15) {
        setOriginPlace(null);
        setOriginQuery('');
        setPickMode('origin');
        setLocationNote(
          `You're already in ${dest.name} — enter a starting city above or drop an Origin pin on the map to plan this trip.`
        );
        window.setTimeout(() => {
          originInputRef.current?.focus();
        }, 60);
        return;
      }

      setOriginPlace(originCandidate);
      setOriginQuery(originCandidate.name);
      setLocationNote(sourceNote ?? null);
      void executeRoutePlan({
        originInput: originCandidate,
        destinationInput: dest,
        travelMode: mode,
      });
    };

    const resolveViaIpFallback = async () => {
      try {
        const approx = await fetchApproximateLocation(controller.signal);
        if (controller.signal.aborted) return;
        finalizeDetectedOrigin(
          {
            id: `ip-${approx.lat.toFixed(3)}-${approx.lng.toFixed(3)}`,
            name: approx.city,
            region: approx.region,
            country: approx.country,
            lat: approx.lat,
            lng: approx.lng,
          },
          `Origin set near ${approx.city} using approximate network location.`
        );
      } catch {
        if (controller.signal.aborted) return;
        setIsLocatingOrigin(false);
        setOriginPlace(null);
        setOriginQuery('');
        setPickMode('origin');
        setLocationNote(
          `Destination set to ${dest.name}. Enter your starting city above to plan this trip.`
        );
        window.setTimeout(() => {
          originInputRef.current?.focus();
        }, 60);
      }
    };

    if (!('geolocation' in navigator)) {
      void resolveViaIpFallback();
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (controller.signal.aborted) return;
        const lat = Math.round(position.coords.latitude * 10000) / 10000;
        const lng = Math.round(position.coords.longitude * 10000) / 10000;
        reverseGeocodeRoutePoint(lat, lng, controller.signal)
          .then((resolved) => {
            if (controller.signal.aborted) return;
            finalizeDetectedOrigin(
              resolved ?? {
                id: `gps-${lat}-${lng}`,
                name: 'My Current Location',
                region: `${lat.toFixed(2)}°, ${lng.toFixed(2)}°`,
                country: '',
                lat,
                lng,
              }
            );
          })
          .catch(() => {
            if (controller.signal.aborted) return;
            finalizeDetectedOrigin({
              id: `gps-${lat}-${lng}`,
              name: 'My Current Location',
              region: `${lat.toFixed(2)}°, ${lng.toFixed(2)}°`,
              country: '',
              lat,
              lng,
            });
          });
      },
      () => {
        void resolveViaIpFallback();
      },
      { enableHighAccuracy: false, timeout: 6000, maximumAge: 300000 }
    );
  }, [tripHandoff]);

  const canSuggestBetterDeparture = Boolean(
    evaluated?.bestWindow &&
      Math.abs(evaluated.bestWindow.departureMs - departureMs) > 30 * 60 * 1000 &&
      evaluated.hazards.length > 0
  );

  return (
    <section
      className="route-planner-section"
      aria-labelledby="route-planner-heading"
    >
      <div className="route-planner-header weather-reveal">
        <div className="route-planner-heading-group">
          <h1 id="route-planner-heading" className="route-planner-title">
            Weather-Along-Route Planner
          </h1>
          <p className="route-planner-subtitle">
            Forecast exact rain, wind, visibility, and temperature at every leg
            of your journey using keyless OSRM routing and Open-Meteo hourly
            weather.
          </p>
        </div>

        <div className="route-header-actions">
          {shareableOrigin && shareableDestination && (
            <button
              type="button"
              className={
                linkCopied
                  ? 'inline-action-btn inline-action-btn--copied'
                  : 'inline-action-btn'
              }
              onClick={() => void handleShareRoute()}
              aria-label={`Copy shareable route link from ${shareableOrigin.name} to ${shareableDestination.name}`}
              title={`Copy shareable route link (${shareableOrigin.name} → ${shareableDestination.name})`}
            >
              {linkCopied ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                <Share2 size={14} aria-hidden="true" />
              )}
              <span>{linkCopied ? 'Link Copied' : 'Share Route'}</span>
            </button>
          )}
          {!isPlanning && routePlan && evaluated && onExportCard && (
            <button
              type="button"
              className="inline-action-btn"
              onClick={() =>
                onExportCard({
                  kind: 'route',
                  plan: routePlan,
                  evaluated,
                  unit,
                })
              }
              aria-label="Export shareable PNG summary card for this route"
              title="Preview and download a shareable PNG summary card"
            >
              <ImageDown size={14} aria-hidden="true" />
              <span>Export Card</span>
            </button>
          )}
          <PWAInstallButton />
        </div>
      </div>

      {/* Route Planner Input Form */}
      <form
        className="route-form-card weather-reveal"
        onSubmit={handleFormSubmit}
        noValidate
      >
        <div className="route-endpoints-row">
          <div className="route-field-wrap">
            <label htmlFor="route-origin-input" className="route-field-label">
              Origin
            </label>
            <div className="route-input-box">
              <MapPin
                size={16}
                className="route-input-icon"
                aria-hidden="true"
              />
              <input
                ref={originInputRef}
                id="route-origin-input"
                type="text"
                className="route-text-input"
                value={originQuery}
                onChange={(e) => {
                  setOriginQuery(e.target.value);
                  setOriginPlace(null);
                  setErrorMessage(null);
                }}
                onFocus={() => setFocusedField('origin')}
                onBlur={() => {
                  window.setTimeout(() => {
                    setFocusedField((prev) => (prev === 'origin' ? null : prev));
                  }, 160);
                }}
                placeholder="Starting city (e.g. Vijayawada)"
                autoComplete="off"
                disabled={isPlanning}
              />
            </div>

            {focusedField === 'origin' && originSuggestions.length > 0 && (
              <ul
                className="route-suggestions-list"
                role="listbox"
                aria-label="Origin city suggestions"
              >
                {originSuggestions.map((place) => (
                  <li key={place.id}>
                    <button
                      type="button"
                      className="route-suggestion-btn"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setOriginPlace(place);
                        setOriginQuery(place.name);
                        setOriginSuggestions([]);
                        setFocusedField(null);
                      }}
                    >
                      <span className="route-suggestion-name">{place.name}</span>
                      {formatPlaceSubtitle(place) && (
                        <span className="route-suggestion-meta">
                          {formatPlaceSubtitle(place)}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="route-origin-helpers">
              <button
                type="button"
                className="route-inline-action"
                onClick={handleUseActiveCity}
                disabled={isBusy}
              >
                Use {activeCity.city}
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                className="route-inline-action"
                onClick={handleUseMyLocationOrigin}
                disabled={isBusy}
              >
                <LocateFixed size={13} aria-hidden="true" />
                <span>
                  {isLocatingOrigin ? 'Locating...' : 'Use My Location'}
                </span>
              </button>
            </div>
          </div>

          <button
            type="button"
            className="route-swap-btn"
            onClick={handleSwapEndpoints}
            disabled={isBusy}
            aria-label="Swap origin and destination"
            title="Swap origin and destination"
          >
            <ArrowLeftRight size={17} aria-hidden="true" />
          </button>

          <div className="route-field-wrap">
            <label
              htmlFor="route-destination-input"
              className="route-field-label"
            >
              Destination
            </label>
            <div className="route-input-box">
              <Navigation
                size={16}
                className="route-input-icon"
                aria-hidden="true"
              />
              <input
                id="route-destination-input"
                type="text"
                className="route-text-input"
                value={destinationQuery}
                onChange={(e) => {
                  setDestinationQuery(e.target.value);
                  setDestinationPlace(null);
                  setErrorMessage(null);
                }}
                onFocus={() => setFocusedField('destination')}
                onBlur={() => {
                  window.setTimeout(() => {
                    setFocusedField((prev) =>
                      prev === 'destination' ? null : prev
                    );
                  }, 160);
                }}
                placeholder="Destination city (e.g. Visakhapatnam)"
                autoComplete="off"
                disabled={isPlanning}
              />
            </div>

            {focusedField === 'destination' &&
              destinationSuggestions.length > 0 && (
                <ul
                  className="route-suggestions-list"
                  role="listbox"
                  aria-label="Destination city suggestions"
                >
                  {destinationSuggestions.map((place) => (
                    <li key={place.id}>
                      <button
                        type="button"
                        className="route-suggestion-btn"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setDestinationPlace(place);
                          setDestinationQuery(place.name);
                          setDestinationSuggestions([]);
                          setFocusedField(null);
                        }}
                      >
                        <span className="route-suggestion-name">
                          {place.name}
                        </span>
                        {formatPlaceSubtitle(place) && (
                          <span className="route-suggestion-meta">
                            {formatPlaceSubtitle(place)}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
          </div>
        </div>

        <div className="route-options-row">
          <div className="route-option-group">
            <span className="route-field-label">Travel Mode</span>
            <div
              className="route-mode-switch"
              role="group"
              aria-label="Travel mode"
            >
              {TRAVEL_MODES.map((item) => {
                const active = mode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={
                      active
                        ? 'route-mode-btn route-mode-btn--active'
                        : 'route-mode-btn'
                    }
                    aria-pressed={active}
                    onClick={() => handleModeChange(item.id)}
                    disabled={isPlanning}
                  >
                    {item.id === 'driving' ? (
                      <Car size={15} aria-hidden="true" />
                    ) : item.id === 'cycling' ? (
                      <Bike size={15} aria-hidden="true" />
                    ) : (
                      <Footprints size={15} aria-hidden="true" />
                    )}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="route-option-group route-departure-group">
            <label htmlFor="route-departure-input" className="route-field-label">
              Departure Time
            </label>
            <div className="route-departure-controls">
              <div
                className="route-departure-presets"
                role="group"
                aria-label="Quick departure presets"
              >
                <button
                  type="button"
                  className={
                    departureMode === 'now'
                      ? 'route-preset-btn route-preset-btn--active'
                      : 'route-preset-btn'
                  }
                  onClick={() => handleDepartureQuickPreset(0)}
                >
                  Now
                </button>
                <button
                  type="button"
                  className="route-preset-btn"
                  onClick={() => handleDepartureQuickPreset(2)}
                >
                  +2h
                </button>
                <button
                  type="button"
                  className="route-preset-btn"
                  onClick={() => handleDepartureQuickPreset(6)}
                >
                  +6h
                </button>
              </div>
              <input
                id="route-departure-input"
                type="datetime-local"
                className="route-datetime-input"
                value={toLocalDateTimeInputValue(departureMs)}
                min={minDepartureInput}
                max={maxDepartureInput}
                onChange={(e) => handleDepartureInputChange(e.target.value)}
              />
            </div>
          </div>

          <div className="route-submit-wrap">
            <button
              type="submit"
              className="route-submit-btn"
              disabled={isBusy}
            >
              <Compass size={16} aria-hidden="true" />
              <span>{isPlanning ? 'Planning...' : 'Plan Route Weather'}</span>
            </button>
          </div>
        </div>

        {/* Saved Recent Routes & Example Trips */}
        <div className="route-quick-bar">
          {savedRoutes.length > 0 && (
            <div className="route-quick-group" aria-label="Recent routes">
              <span className="route-quick-label">
                <Clock size={13} aria-hidden="true" />
                <span>Recent:</span>
              </span>
              <div className="route-quick-items">
                {savedRoutes.map((entry) => (
                  <div key={entry.id} className="route-saved-entry">
                    <button
                      type="button"
                      className="route-quick-link"
                      onClick={() =>
                        handleRunPresetOrSaved(
                          entry.origin,
                          entry.destination,
                          entry.mode
                        )
                      }
                      disabled={isPlanning}
                    >
                      {entry.origin.name} → {entry.destination.name}
                    </button>
                    <button
                      type="button"
                      className="route-saved-remove"
                      onClick={() => handleRemoveSavedRoute(entry.id)}
                      aria-label={`Remove ${entry.origin.name} to ${entry.destination.name}`}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="history-clear-btn"
                  onClick={handleClearSavedRoutes}
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          <div className="route-quick-group" aria-label="Example trips">
            <span className="route-quick-label">Examples:</span>
            <div className="route-quick-items">
              {EXAMPLE_ROUTES.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="route-quick-link"
                  onClick={() =>
                    handleRunPresetOrSaved(
                      preset.origin,
                      preset.destination,
                      preset.mode
                    )
                  }
                  disabled={isPlanning}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {errorMessage && (
          <div
            className="search-feedback search-feedback--error"
            role="alert"
            aria-live="polite"
          >
            <div className="search-feedback-copy">
              <AlertTriangle
                size={18}
                className="search-feedback-icon"
                aria-hidden="true"
              />
              <span>{errorMessage}</span>
            </div>
            <div className="search-feedback-actions">
              {lastRequestRef.current && (
                <button
                  type="button"
                  className="search-feedback-action"
                  onClick={() => lastRequestRef.current?.()}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  <span>Retry</span>
                </button>
              )}
              <button
                type="button"
                className="search-feedback-dismiss"
                onClick={() => setErrorMessage(null)}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {!errorMessage && locationNote && (
          <div
            className="search-feedback search-feedback--info"
            role="status"
            aria-live="polite"
          >
            <div className="search-feedback-copy">
              <LocateFixed
                size={16}
                className="search-feedback-icon search-feedback-icon--info"
                aria-hidden="true"
              />
              <span>{locationNote}</span>
            </div>
            <div className="search-feedback-actions">
              <button
                type="button"
                className="search-feedback-dismiss"
                onClick={() => setLocationNote(null)}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </form>

      {/* Summary Loading Skeleton (map stays live below) */}
      {isPlanning && (
        <div
          className="route-skeleton-stack"
          role="status"
          aria-live="polite"
          aria-busy="true"
        >
          <span className="sr-only">
            Calculating road route and checkpoint weather forecasts...
          </span>
          <div className="route-summary-card">
            <span className="skeleton-block skeleton-city" />
            <span className="skeleton-block skeleton-summary-line" />
            <div className="route-summary-metrics">
              {[0, 1, 2, 3, 4].map((slot) => (
                <div key={slot} className="metric-item">
                  <span className="skeleton-block skeleton-metric-label" />
                  <span className="skeleton-block skeleton-metric-value" />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Populated Route Summary & Best Departure Windows */}
      {!isPlanning && routePlan && evaluated && (
        <>
          {/* Trip Summary Strip */}
          <div className="route-summary-card weather-reveal">
            <div className="route-summary-top">
              <div className="route-summary-outlook">
                <div
                  className={`route-outlook-heading route-outlook-heading--${evaluated.overallSeverity}`}
                >
                  {evaluated.overallSeverity === 'clear' ? (
                    <CheckCircle2 size={20} aria-hidden="true" />
                  ) : evaluated.overallSeverity === 'severe' ? (
                    <ShieldAlert size={20} aria-hidden="true" />
                  ) : (
                    <AlertTriangle size={20} aria-hidden="true" />
                  )}
                  <h2>{evaluated.overallHeadline}</h2>
                </div>
                <p className="route-outlook-note">{evaluated.overallNote}</p>
              </div>

              <div className="route-summary-schedule">
                <span className="route-schedule-label">Schedule</span>
                <span className="route-schedule-value">
                  {formatClockLabel(evaluated.departureMs)} →{' '}
                  {formatClockLabel(evaluated.arrivalMs, evaluated.departureMs)}
                </span>
              </div>
            </div>

            <hr className="current-divider" />

            <div className="route-summary-metrics" aria-label="Trip summary metrics">
              <div className="metric-item">
                <span className="metric-label">Distance</span>
                <span className="metric-value">
                  {formatDistance(routePlan.distanceKm, unit)}
                </span>
              </div>
              <div className="metric-item">
                <span className="metric-label">
                  {routePlan.durationEstimated ? 'Est. Duration' : 'Duration'}
                </span>
                <span className="metric-value">
                  {formatDuration(routePlan.durationSec)}
                </span>
              </div>
              <div className="metric-item">
                <span className="metric-label">Temp Span</span>
                <span className="metric-value">
                  {formatTemp(evaluated.minTempC, unit)} –{' '}
                  {formatTemp(evaluated.maxTempC, unit)}
                </span>
              </div>
              <div className="metric-item">
                <span className="metric-label">Peak Rain Risk</span>
                <span className="metric-value">
                  {evaluated.peakPrecipProb}%
                </span>
              </div>
              <div className="metric-item">
                <span className="metric-label">Peak Wind</span>
                <span className="metric-value">
                  {formatWind(evaluated.peakWindKmh, unit)}
                </span>
              </div>
            </div>
          </div>

          {/* Hazard Warnings Callout (only shown when weather hazards exist) */}
          {evaluated.hazards.length > 0 && (
            <div
              className={
                evaluated.overallSeverity === 'severe'
                  ? 'route-hazards-card route-hazards-card--severe weather-reveal'
                  : 'route-hazards-card weather-reveal'
              }
              role="region"
              aria-label="Weather hazards along route"
            >
              <div className="route-hazards-header">
                <AlertTriangle size={18} aria-hidden="true" />
                <h3 className="route-hazards-title">
                  Route Weather Advisories ({evaluated.hazards.length})
                </h3>
              </div>
              <div className="route-hazards-list">
                {evaluated.hazards.map((hazard) => (
                  <button
                    key={hazard.id}
                    type="button"
                    className="route-hazard-row"
                    onClick={() =>
                      handleSelectCheckpoint(hazard.checkpointId, true)
                    }
                  >
                    <span className="route-hazard-loc">{hazard.title}</span>
                    <span className="route-hazard-detail">{hazard.detail}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Best Departure Window Bar */}
          {evaluated.bestWindow && (
            <div className="route-windows-card weather-reveal">
              <div className="route-windows-header">
                <div className="route-windows-copy">
                  <h3 className="route-windows-title">
                    Best Departure Window (Next 24 Hours)
                  </h3>
                  <p className="route-windows-subtitle">
                    Calmest forecast:{' '}
                    <strong>{evaluated.bestWindow.departureLabel}</strong> ·{' '}
                    {evaluated.bestWindow.summary} · peak wind{' '}
                    {formatWind(evaluated.bestWindow.maxWindKmh, unit)}
                  </p>
                </div>

                {canSuggestBetterDeparture && (
                  <button
                    type="button"
                    className="route-apply-best-btn"
                    onClick={() => {
                      setDepartureMode(
                        evaluated.bestWindow!.offsetHours === 0
                          ? 'now'
                          : 'custom'
                      );
                      setDepartureMs(evaluated.bestWindow!.departureMs);
                    }}
                  >
                    Apply {evaluated.bestWindow.departureLabel}
                  </button>
                )}
              </div>

              <div
                className="route-windows-strip"
                role="group"
                aria-label="Compare departure windows over the next 24 hours"
              >
                {evaluated.candidateWindows.slice(0, 7).map((win) => {
                  const isActive =
                    Math.abs(win.departureMs - departureMs) <= 45 * 60 * 1000;
                  const isBest =
                    win.offsetHours === evaluated.bestWindow?.offsetHours;
                  return (
                    <button
                      key={win.offsetHours}
                      type="button"
                      className={[
                        'route-window-slot',
                        `route-window-slot--${win.worstSeverity}`,
                        isActive ? 'route-window-slot--active' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      aria-pressed={isActive}
                      onClick={() => {
                        setDepartureMode(
                          win.offsetHours === 0 ? 'now' : 'custom'
                        );
                        setDepartureMs(win.departureMs);
                      }}
                    >
                      <span className="route-window-time">
                        {win.departureLabel}
                      </span>
                      <span className="route-window-rain">
                        <CloudRain size={12} aria-hidden="true" />
                        <span>{win.maxPrecipProb}%</span>
                      </span>
                      <span className="route-window-tag">
                        {isBest ? 'Best' : win.worstSeverity === 'clear' ? 'Clear' : win.worstSeverity}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Smart Best Day to Go + What to Wear & Pack (Route Planner Only) */}
          <RouteTripIntelligenceRow
            plan={routePlan}
            evaluated={evaluated}
            unit={unit}
            onApplyDeparture={handleApplyBestDayDeparture}
          />
        </>
      )}

      {/* Persistent Always-Visible Route Map + Context Side Panel */}
      <div className="route-split-layout">
        <RouteWeatherMap
          centerLat={activeCity.coordinates.lat}
          centerLng={activeCity.coordinates.lng}
          centerLabel={activeCity.city}
          originName={routePlan?.origin.name ?? originPlace?.name ?? activeCity.city}
          destinationName={
            routePlan?.destination.name ?? destinationPlace?.name ?? ''
          }
          draftOrigin={originPlace}
          draftDestination={destinationPlace}
          geometry={routePlan?.geometry ?? []}
          checkpoints={evaluated?.checkpoints ?? []}
          selectedCheckpointId={selectedCheckpointId}
          unit={unit}
          routingProvider={routePlan?.routingProvider ?? 'OSRM Public Router'}
          hasRoute={Boolean(!isPlanning && routePlan && evaluated)}
          isPlanning={isPlanning}
          pickMode={pickMode}
          onPickModeChange={setPickMode}
          onMapPickPoint={(lat, lng, target) => {
            void handleMapPickPoint(lat, lng, target);
          }}
          onSelectCheckpoint={(cpId) => handleSelectCheckpoint(cpId, true)}
        />

        {isPlanning ? (
          <div
            className="route-timeline-card"
            aria-label="Loading checkpoint weather timeline"
          >
            <div className="route-timeline-header">
              <h3 className="route-timeline-title">Route Checkpoints</h3>
              <p className="route-timeline-hint">
                Matching hourly weather forecasts to your ETA…
              </p>
            </div>
            {[0, 1, 2, 3, 4].map((slot) => (
              <div key={slot} className="route-checkpoint-skeleton">
                <span className="skeleton-block skeleton-heading" />
                <span className="skeleton-block skeleton-hint" />
              </div>
            ))}
          </div>
        ) : routePlan && evaluated ? (
          <div
            className="route-timeline-card"
            aria-label="Checkpoint weather timeline"
          >
            <div className="route-timeline-header">
              <h3 className="route-timeline-title">
                Route Checkpoints ({evaluated.checkpoints.length})
              </h3>
              <p className="route-timeline-hint">
                Weather matched to your ETA at each leg
              </p>
            </div>

            <div className="route-timeline-list" role="list">
              {evaluated.checkpoints.map((cp) => {
                const isSelected = cp.id === selectedCheckpointId;
                return (
                  <button
                    key={cp.id}
                    ref={(el) => {
                      checkpointRefs.current[cp.id] = el;
                    }}
                    type="button"
                    role="listitem"
                    aria-pressed={isSelected}
                    onClick={() => handleSelectCheckpoint(cp.id, false)}
                    className={[
                      'route-checkpoint-row',
                      `route-checkpoint-row--${cp.severity}`,
                      isSelected ? 'route-checkpoint-row--selected' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <div className="route-cp-top">
                      <div className="route-cp-title-wrap">
                        <span
                          className="route-cp-emoji"
                          role="img"
                          aria-label={cp.condition}
                        >
                          {cp.emoji}
                        </span>
                        <div className="route-cp-name-stack">
                          <span className="route-cp-name">{cp.label}</span>
                          <span className="route-cp-meta">
                            {cp.etaLabel} ·{' '}
                            {cp.isOrigin
                              ? 'Departure'
                              : `${formatDistance(cp.distanceKmFromStart, unit)} · +${formatDuration(cp.elapsedSec)}`}
                          </span>
                        </div>
                      </div>

                      <div className="route-cp-temp-col">
                        <span className="route-cp-temp">
                          {formatTemp(cp.tempC, unit)}
                        </span>
                        <span className="route-cp-condition">
                          {cp.condition}
                        </span>
                      </div>
                    </div>

                    <div className="route-cp-stats">
                      <span className="route-cp-stat">
                        <Droplets size={13} aria-hidden="true" />
                        <span>
                          {cp.precipProb}%
                          {cp.precipMm > 0 ? ` (${cp.precipMm} mm)` : ''}
                        </span>
                      </span>
                      <span className="route-cp-stat">
                        <Wind size={13} aria-hidden="true" />
                        <span>{formatWind(cp.windKmh, unit)}</span>
                      </span>
                      <span className="route-cp-stat">
                        <Eye size={13} aria-hidden="true" />
                        <span>
                          {unit === 'F'
                            ? `${(cp.visibilityKm * 0.621371).toFixed(1)} mi`
                            : `${cp.visibilityKm.toFixed(1)} km`}
                        </span>
                      </span>
                      <span
                        className={`route-cp-status route-cp-status--${cp.severity}`}
                      >
                        {cp.severityLabel}
                      </span>
                    </div>

                    {cp.hazardReasons.length > 0 && (
                      <p className="route-cp-warning-note">
                        {cp.hazardReasons.join(' · ')}
                      </p>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div
            className="route-quickstart-card weather-reveal"
            aria-label="Route quick start guide"
          >
            <div className="route-timeline-header">
              <h2 className="route-timeline-title">
                Click the map or pick a highway
              </h2>
              <p className="route-timeline-hint">
                Your active city is pinned as Start. Click anywhere on the map
                to set a Destination and forecast road weather for every leg.
              </p>
            </div>

            <div className="route-quickstart-body">
              <div className="route-quickstart-pins">
                <div className="route-quickstart-pin-row">
                  <span className="route-quickstart-pin-label">Start</span>
                  <span className="route-quickstart-pin-value">
                    {originPlace?.name ?? 'Click Set Start on map'}
                  </span>
                </div>
                <div className="route-quickstart-pin-row">
                  <span className="route-quickstart-pin-label">Destination</span>
                  <span className="route-quickstart-pin-value">
                    {destinationPlace?.name ?? 'Click anywhere on map'}
                  </span>
                </div>
              </div>

              <div className="route-quickstart-presets">
                <span className="route-quickstart-section-label">
                  Popular highways
                </span>
                <div className="route-quickstart-preset-list">
                  {EXAMPLE_ROUTES.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="route-empty-preset-btn"
                      onClick={() =>
                        handleRunPresetOrSaved(
                          preset.origin,
                          preset.destination,
                          preset.mode
                        )
                      }
                    >
                      <Compass size={15} aria-hidden="true" />
                      <span>{preset.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
