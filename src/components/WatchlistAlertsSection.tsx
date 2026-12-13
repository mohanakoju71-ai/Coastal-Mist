import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  BellOff,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatTemp,
  formatWind,
  type CityWeather,
  type TemperatureUnit,
} from '../data/sampleWeather';
import {
  describeWmoWeatherCode,
  formatPlaceSubtitle,
  type RoutePlaceSuggestion,
} from '../data/routeWeather';
import { searchRoutePlaces } from '../services/weatherApi';
import type { WatchlistLiveSnapshot } from '../services/intelligenceApi';
import {
  MAX_WATCHLIST_CITIES,
  WATCHLIST_METRICS,
  WATCHLIST_PRESETS,
  createDefaultRulesForCity,
  createRuleId,
  dispatchWatchlistNotifications,
  displayNumberToCanonical,
  evaluateAllWatchlist,
  thresholdToDisplayNumber,
  type WatchlistCity,
  type WatchlistMetric,
  type WatchlistRulePreset,
} from '../data/watchlistAlerts';

interface WatchlistAlertsSectionProps {
  activeCity: CityWeather;
  unit: TemperatureUnit;
  watchlist: WatchlistCity[];
  snapshots: Record<string, WatchlistLiveSnapshot>;
  checkedAtUtc: string | null;
  isChecking: boolean;
  checkError: string | null;
  autoCheckEnabled?: boolean;
  onToggleAutoCheck?: () => void;
  onUpdateWatchlist: (next: WatchlistCity[]) => void;
  onCheckNow: () => void;
  onBack: () => void;
  onFocusCity: (lat: number, lng: number, cityName: string) => void;
}

function isSameCoords(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): boolean {
  return Math.abs(a.lat - b.lat) < 0.08 && Math.abs(a.lng - b.lng) < 0.08;
}

function formatCheckedClock(isoUtc: string | null): string {
  if (!isoUtc) return 'Not checked yet';
  const ms = Date.parse(isoUtc);
  if (Number.isNaN(ms)) return 'Checked recently';
  try {
    return `Checked ${new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(ms))}`;
  } catch {
    return 'Checked recently';
  }
}

export function WatchlistAlertsSection({
  activeCity,
  unit,
  watchlist,
  snapshots,
  checkedAtUtc,
  isChecking,
  checkError,
  autoCheckEnabled = false,
  onToggleAutoCheck,
  onUpdateWatchlist,
  onCheckNow,
  onBack,
  onFocusCity,
}: WatchlistAlertsSectionProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<RoutePlaceSuggestion[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const [addingRuleForCityId, setAddingRuleForCityId] = useState<string | null>(
    null
  );
  const [draftMetric, setDraftMetric] = useState<WatchlistMetric>('aqi');
  const [draftThreshold, setDraftThreshold] = useState<string>('100');

  const [editingRuleKey, setEditingRuleKey] = useState<string | null>(null);
  const [editingThresholdVal, setEditingThresholdVal] = useState<string>('');

  const [notifPermission, setNotifPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [notifStatusMsg, setNotifStatusMsg] = useState<string | null>(null);

  const searchAbortRef = useRef<AbortController | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  const isAtCapacity = watchlist.length >= MAX_WATCHLIST_CITIES;
  const isActiveCityWatched = watchlist.some((item) =>
    isSameCoords(item, activeCity.coordinates)
  );

  const evaluation = useMemo(
    () => evaluateAllWatchlist(watchlist, snapshots, unit),
    [watchlist, snapshots, unit]
  );

  const calmCityCount = watchlist.filter((city) => {
    const evals = evaluation.byCityId[city.id] ?? [];
    return evals.every((e) => !e.triggered);
  }).length;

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

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!showSuggestions || trimmed.length < 2 || isAtCapacity) {
      setSuggestions([]);
      setIsSearching(false);
      return;
    }

    const timer = window.setTimeout(() => {
      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;
      setIsSearching(true);

      searchRoutePlaces(trimmed, controller.signal)
        .then((results) => {
          if (!controller.signal.aborted) {
            setSuggestions(results);
            setIsSearching(false);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSuggestions([]);
            setIsSearching(false);
          }
        });
    }, 240);

    return () => window.clearTimeout(timer);
  }, [searchQuery, showSuggestions, isAtCapacity]);

  function handleAddActiveCity() {
    if (isActiveCityWatched || isAtCapacity) return;
    const newCity: WatchlistCity = {
      id: `watch-${activeCity.coordinates.lat.toFixed(3)}-${activeCity.coordinates.lng.toFixed(3)}`,
      name: activeCity.city,
      region: activeCity.region,
      country: activeCity.country,
      lat: activeCity.coordinates.lat,
      lng: activeCity.coordinates.lng,
      rules: createDefaultRulesForCity(),
    };
    onUpdateWatchlist([newCity, ...watchlist]);
  }

  function handleAddSearchedCity(place: RoutePlaceSuggestion) {
    if (isAtCapacity) return;
    if (watchlist.some((item) => isSameCoords(item, place))) {
      setSearchQuery('');
      setShowSuggestions(false);
      return;
    }
    const newCity: WatchlistCity = {
      id: `watch-${place.lat.toFixed(3)}-${place.lng.toFixed(3)}`,
      name: place.name,
      region: place.region,
      country: place.country,
      lat: place.lat,
      lng: place.lng,
      rules: createDefaultRulesForCity(),
    };
    onUpdateWatchlist([...watchlist, newCity]);
    setSearchQuery('');
    setSuggestions([]);
    setShowSuggestions(false);
  }

  function handleRemoveCity(cityId: string) {
    onUpdateWatchlist(watchlist.filter((c) => c.id !== cityId));
    if (addingRuleForCityId === cityId) {
      setAddingRuleForCityId(null);
    }
  }

  function handleToggleRule(cityId: string, ruleId: string) {
    onUpdateWatchlist(
      watchlist.map((city) =>
        city.id !== cityId
          ? city
          : {
              ...city,
              rules: city.rules.map((r) =>
                r.id === ruleId ? { ...r, enabled: !r.enabled } : r
              ),
            }
      )
    );
  }

  function handleDeleteRule(cityId: string, ruleId: string) {
    onUpdateWatchlist(
      watchlist.map((city) =>
        city.id !== cityId
          ? city
          : {
              ...city,
              rules: city.rules.filter((r) => r.id !== ruleId),
            }
      )
    );
  }

  function openAddRuleForm(cityId: string) {
    setAddingRuleForCityId(cityId);
    setDraftMetric('aqi');
    setDraftThreshold('100');
  }

  function handleMetricSelect(metric: WatchlistMetric) {
    setDraftMetric(metric);
    const spec = WATCHLIST_METRICS.find((m) => m.id === metric);
    if (spec) {
      setDraftThreshold(
        String(thresholdToDisplayNumber(metric, spec.defaultThreshold, unit))
      );
    }
  }

  function handleSubmitRule(cityId: string) {
    const parsed = Number(draftThreshold);
    if (!Number.isFinite(parsed)) return;
    const canonical = displayNumberToCanonical(draftMetric, parsed, unit);
    const nextRule = {
      id: createRuleId(),
      metric: draftMetric,
      threshold: canonical,
      enabled: true,
    };
    onUpdateWatchlist(
      watchlist.map((city) =>
        city.id !== cityId
          ? city
          : { ...city, rules: [...city.rules, nextRule] }
      )
    );
    setAddingRuleForCityId(null);
  }

  function handleApplyPreset(cityId: string, preset: WatchlistRulePreset) {
    onUpdateWatchlist(
      watchlist.map((city) => {
        if (city.id !== cityId) return city;
        const alreadyExists = city.rules.some(
          (r) =>
            r.metric === preset.metric &&
            Math.abs(r.threshold - preset.threshold) < 0.5
        );
        if (alreadyExists) return city;
        return {
          ...city,
          rules: [
            ...city.rules,
            {
              id: createRuleId(),
              metric: preset.metric,
              threshold: preset.threshold,
              enabled: true,
            },
          ],
        };
      })
    );
  }

  function startInlineEdit(
    cityId: string,
    ruleId: string,
    metric: WatchlistMetric,
    canonicalThreshold: number
  ) {
    setEditingRuleKey(`${cityId}:${ruleId}`);
    setEditingThresholdVal(
      String(thresholdToDisplayNumber(metric, canonicalThreshold, unit))
    );
  }

  function commitInlineEdit(
    cityId: string,
    ruleId: string,
    metric: WatchlistMetric
  ) {
    const parsed = Number(editingThresholdVal);
    if (!Number.isFinite(parsed)) {
      setEditingRuleKey(null);
      return;
    }
    const canonical = displayNumberToCanonical(metric, parsed, unit);
    onUpdateWatchlist(
      watchlist.map((city) =>
        city.id !== cityId
          ? city
          : {
              ...city,
              rules: city.rules.map((r) =>
                r.id === ruleId ? { ...r, threshold: canonical } : r
              ),
            }
      )
    );
    setEditingRuleKey(null);
  }

  async function handleEnableNotifications() {
    setNotifStatusMsg(null);
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotifPermission('unsupported');
      setNotifStatusMsg(
        'Browser notifications are unsupported here — in-app threshold status remains live.'
      );
      return;
    }

    try {
      const result = await Notification.requestPermission();
      setNotifPermission(result);
      if (result === 'granted') {
        const sent = await dispatchWatchlistNotifications(
          [],
          'Coastal Mist Alerts Enabled'
        );
        setNotifStatusMsg(
          sent > 0
            ? 'Browser alerts enabled — a confirmation notification was sent.'
            : 'Browser alerts enabled for triggered watchlist thresholds.'
        );
      } else if (result === 'denied') {
        setNotifStatusMsg(
          'Notifications are blocked by browser settings. In-app digest alerts continue working normally.'
        );
      }
    } catch {
      setNotifStatusMsg(
        'Notification permission was blocked inside this preview frame. Open in a standalone tab or installed PWA to receive desktop notifications.'
      );
    }
  }

  async function handleSendTestNotification() {
    setNotifStatusMsg(null);
    const sent = await dispatchWatchlistNotifications(
      [],
      'Coastal Mist · Test Threshold Alert'
    );
    setNotifStatusMsg(
      sent > 0
        ? 'Test notification sent!'
        : 'Browser blocked notification delivery in this frame — in-app alerts remain active.'
    );
  }

  const activeMetricSpec =
    WATCHLIST_METRICS.find((m) => m.id === draftMetric) ?? WATCHLIST_METRICS[0];

  return (
    <section
      className="watchlist-section"
      aria-labelledby="watchlist-alerts-heading"
    >
      <div className="compare-back-bar weather-reveal">
        <button type="button" className="compare-back-btn" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden="true" />
          <span>Back to Weather</span>
        </button>
      </div>

      <div className="watchlist-header weather-reveal">
        <div className="watchlist-heading-group">
          <h1 id="watchlist-alerts-heading" className="watchlist-title">
            Personal Weather Watchlist &amp; Alerts
          </h1>
          <p className="watchlist-subtitle">
            Monitor custom air quality, rain, heat, wind, and UV thresholds
            across your saved cities with instant digest checks and PWA alerts.
          </p>
        </div>

        <div className="watchlist-header-actions">
          {notifPermission === 'granted' ? (
            <button
              type="button"
              className="inline-action-btn"
              onClick={() => void handleSendTestNotification()}
            >
              <BellRing size={14} aria-hidden="true" />
              <span>Test Alert</span>
            </button>
          ) : (
            <button
              type="button"
              className="inline-action-btn"
              onClick={() => void handleEnableNotifications()}
            >
              {notifPermission === 'denied' ? (
                <BellOff size={14} aria-hidden="true" />
              ) : (
                <Bell size={14} aria-hidden="true" />
              )}
              <span>
                {notifPermission === 'denied'
                  ? 'Alerts Blocked'
                  : 'Enable Browser Alerts'}
              </span>
            </button>
          )}

          {onToggleAutoCheck && (
            <button
              type="button"
              className={
                autoCheckEnabled
                  ? 'inline-action-btn inline-action-btn--copied'
                  : 'inline-action-btn'
              }
              aria-pressed={autoCheckEnabled}
              onClick={onToggleAutoCheck}
              title="Automatically re-check watchlist thresholds every 15 minutes while open"
            >
              <Clock size={14} aria-hidden="true" />
              <span>Auto-check 15m: {autoCheckEnabled ? 'On' : 'Off'}</span>
            </button>
          )}

          <button
            type="button"
            className="current-refresh-btn"
            onClick={onCheckNow}
            disabled={isChecking || watchlist.length === 0}
          >
            <RefreshCw
              size={14}
              className={isChecking ? 'spin-icon' : undefined}
              aria-hidden="true"
            />
            <span>{isChecking ? 'Checking…' : 'Check Now'}</span>
          </button>
        </div>
      </div>

      {notifStatusMsg && (
        <div className="search-feedback search-feedback--info" role="status">
          <div className="search-feedback-copy">
            <Bell size={16} className="search-feedback-icon search-feedback-icon--info" aria-hidden="true" />
            <span>{notifStatusMsg}</span>
          </div>
          <button
            type="button"
            className="search-feedback-dismiss"
            onClick={() => setNotifStatusMsg(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {checkError && (
        <div className="search-feedback search-feedback--error" role="alert">
          <div className="search-feedback-copy">
            <AlertTriangle size={16} className="search-feedback-icon" aria-hidden="true" />
            <span>{checkError}</span>
          </div>
          <button
            type="button"
            className="search-feedback-action"
            onClick={onCheckNow}
          >
            Retry
          </button>
        </div>
      )}

      {/* Daily Status Digest + Quick Add Controls */}
      <div className="watchlist-control-card weather-reveal">
        <div className="watchlist-digest-row">
          <div className="watchlist-digest-summary">
            {watchlist.length === 0 ? (
              <span className="watchlist-digest-headline">
                No cities watched yet
              </span>
            ) : evaluation.triggeredRules.length > 0 ? (
              <span className="watchlist-digest-headline watchlist-digest-headline--alert">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>
                  {evaluation.triggeredRules.length}{' '}
                  {evaluation.triggeredRules.length === 1
                    ? 'threshold triggered'
                    : 'thresholds triggered'}{' '}
                  across {watchlist.length}{' '}
                  {watchlist.length === 1 ? 'city' : 'cities'}
                </span>
              </span>
            ) : (
              <span className="watchlist-digest-headline watchlist-digest-headline--calm">
                <CheckCircle2 size={16} aria-hidden="true" />
                <span>
                  All {calmCityCount} watched{' '}
                  {calmCityCount === 1 ? 'city is' : 'cities are'} within your
                  comfort thresholds
                </span>
              </span>
            )}
            <span className="watchlist-digest-meta">
              {formatCheckedClock(checkedAtUtc)} · {watchlist.length} /{' '}
              {MAX_WATCHLIST_CITIES} cities
            </span>
          </div>

          <div className="watchlist-add-controls">
            <button
              type="button"
              className="watchlist-add-active-btn"
              onClick={handleAddActiveCity}
              disabled={isActiveCityWatched || isAtCapacity}
            >
              <Plus size={14} aria-hidden="true" />
              <span>
                {isActiveCityWatched
                  ? `Watching ${activeCity.city}`
                  : `Watch ${activeCity.city}`}
              </span>
            </button>

            <div className="compare-search-wrap" ref={searchBoxRef}>
              <Search
                size={15}
                className="compare-search-icon"
                aria-hidden="true"
              />
              <input
                type="text"
                className="compare-search-input"
                value={searchQuery}
                disabled={isAtCapacity}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setShowSuggestions(true);
                }}
                onFocus={() => setShowSuggestions(true)}
                placeholder={
                  isAtCapacity
                    ? 'Limit reached (8 / 8)'
                    : 'Add any city to watchlist…'
                }
                aria-label="Search for a city to add to weather watchlist"
              />

              {showSuggestions &&
                searchQuery.trim().length >= 2 &&
                !isAtCapacity && (
                  <div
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
                      suggestions.map((place) => {
                        const alreadyAdded = watchlist.some((item) =>
                          isSameCoords(item, place)
                        );
                        return (
                          <button
                            key={place.id}
                            type="button"
                            role="option"
                            disabled={alreadyAdded}
                            className="compare-suggestion-item"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleAddSearchedCity(place)}
                          >
                            <span className="compare-suggestion-name">
                              {place.name}
                            </span>
                            <span className="compare-suggestion-meta">
                              {alreadyAdded
                                ? 'Already watched'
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
      </div>

      {/* Empty State or Watched Cities List */}
      {watchlist.length === 0 ? (
        <div className="watchlist-empty-card weather-reveal">
          <Bell size={28} className="watchlist-empty-icon" aria-hidden="true" />
          <h2 className="watchlist-empty-title">
            Turn Coastal Mist into a daily weather watch
          </h2>
          <p className="watchlist-empty-copy">
            Add your home city, workplace, or upcoming trip destination and set
            rules like “Alert if AQI ≥ 100”, “Rain ≥ 50%”, or “Temp ≥ 38°C”.
          </p>
          <button
            type="button"
            className="export-action-primary"
            onClick={handleAddActiveCity}
          >
            <Plus size={15} aria-hidden="true" />
            <span>Start Watching {activeCity.city}</span>
          </button>
        </div>
      ) : (
        <div className="watchlist-cities-grid">
          {watchlist.map((city) => {
            const snap = snapshots[city.id];
            const ruleResults = evaluation.byCityId[city.id] ?? [];
            const triggeredCount = ruleResults.filter((r) => r.triggered).length;
            const wmo = snap ? describeWmoWeatherCode(snap.weatherCode) : null;
            const locationSub = [city.region, city.country]
              .filter(Boolean)
              .join(', ');

            return (
              <article
                key={city.id}
                className={
                  triggeredCount > 0
                    ? 'watchlist-city-card watchlist-city-card--triggered'
                    : 'watchlist-city-card'
                }
              >
                <div className="watchlist-city-top">
                  <div className="watchlist-city-identity">
                    <div className="watchlist-city-title-row">
                      <h2 className="watchlist-city-name">{city.name}</h2>
                      <span
                        className={
                          triggeredCount > 0
                            ? 'watchlist-city-state watchlist-city-state--alert'
                            : 'watchlist-city-state watchlist-city-state--calm'
                        }
                      >
                        {triggeredCount > 0
                          ? `${triggeredCount} triggered`
                          : 'Calm'}
                      </span>
                    </div>
                    <p className="watchlist-city-meta">
                      {locationSub && (
                        <>
                          <span>{locationSub}</span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      {snap && wmo ? (
                        <span>
                          {wmo.emoji} {formatTemp(snap.tempC, unit)}{' '}
                          {wmo.condition} · 24h Rain {snap.peakRainProb24h}% ·
                          Wind {formatWind(snap.peakWind24hKmh, unit)} ·{' '}
                          {snap.usAqi !== null
                            ? `AQI ${snap.usAqi}`
                            : 'AQI N/A'}
                        </span>
                      ) : (
                        <span>Loading live readings…</span>
                      )}
                    </p>
                  </div>

                  <div className="watchlist-city-actions">
                    <button
                      type="button"
                      className="watchlist-icon-link"
                      onClick={() => onFocusCity(city.lat, city.lng, city.name)}
                      title={`Open full weather forecast for ${city.name}`}
                    >
                      <ExternalLink size={14} aria-hidden="true" />
                      <span>Forecast</span>
                    </button>
                    <button
                      type="button"
                      className="watchlist-icon-danger"
                      onClick={() => handleRemoveCity(city.id)}
                      aria-label={`Remove ${city.name} from watchlist`}
                      title={`Remove ${city.name}`}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <hr className="current-divider" />

                <div className="watchlist-rules-list" role="list">
                  {ruleResults.length === 0 ? (
                    <p className="watchlist-no-rules">
                      No rules yet — add a threshold below to monitor {city.name}.
                    </p>
                  ) : (
                    ruleResults.map((res) => {
                      const rowEditKey = `${city.id}:${res.rule.id}`;
                      const isEditing = editingRuleKey === rowEditKey;
                      const metricSpec =
                        WATCHLIST_METRICS.find((m) => m.id === res.rule.metric) ??
                        WATCHLIST_METRICS[0];
                      return (
                        <div
                          key={res.rule.id}
                          role="listitem"
                          className={
                            res.triggered
                              ? 'watchlist-rule-row watchlist-rule-row--triggered'
                              : !res.rule.enabled
                                ? 'watchlist-rule-row watchlist-rule-row--paused'
                                : 'watchlist-rule-row'
                          }
                        >
                          <div className="watchlist-rule-copy">
                            <span
                              className={
                                res.triggered
                                  ? 'watchlist-rule-status watchlist-rule-status--triggered'
                                  : res.rule.enabled
                                    ? 'watchlist-rule-status watchlist-rule-status--calm'
                                    : 'watchlist-rule-status watchlist-rule-status--paused'
                              }
                            >
                              {res.triggered
                                ? 'Triggered'
                                : res.rule.enabled
                                  ? 'Normal'
                                  : 'Paused'}
                            </span>

                            {isEditing ? (
                              <form
                                className="watchlist-inline-edit"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  commitInlineEdit(
                                    city.id,
                                    res.rule.id,
                                    res.rule.metric
                                  );
                                }}
                              >
                                <span className="watchlist-inline-metric">
                                  {metricSpec.label} {metricSpec.operator}
                                </span>
                                <input
                                  type="number"
                                  className="watchlist-inline-input"
                                  value={editingThresholdVal}
                                  step={metricSpec.step}
                                  onChange={(e) =>
                                    setEditingThresholdVal(e.target.value)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                      setEditingRuleKey(null);
                                    }
                                  }}
                                  autoFocus
                                  aria-label={`Edit threshold for ${metricSpec.label}`}
                                />
                                <span className="watchlist-threshold-unit">
                                  {metricSpec.unitLabel(unit)}
                                </span>
                                <button
                                  type="submit"
                                  className="watchlist-inline-save"
                                  aria-label="Save threshold"
                                >
                                  <Check size={13} aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  className="watchlist-inline-cancel"
                                  onClick={() => setEditingRuleKey(null)}
                                  aria-label="Cancel threshold edit"
                                >
                                  <X size={13} aria-hidden="true" />
                                </button>
                              </form>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="watchlist-rule-label-btn"
                                  onClick={() =>
                                    startInlineEdit(
                                      city.id,
                                      res.rule.id,
                                      res.rule.metric,
                                      res.rule.threshold
                                    )
                                  }
                                  title="Click to edit threshold value"
                                >
                                  <span>{res.ruleLabel}</span>
                                  <Pencil
                                    size={11}
                                    className="watchlist-rule-edit-icon"
                                    aria-hidden="true"
                                  />
                                </button>
                                <span
                                  className="watchlist-rule-sep"
                                  aria-hidden="true"
                                >
                                  ·
                                </span>
                                <span className="watchlist-rule-current">
                                  {res.currentDisplay}
                                </span>
                              </>
                            )}
                          </div>

                          <div className="watchlist-rule-controls">
                            <button
                              type="button"
                              className="watchlist-rule-toggle"
                              onClick={() =>
                                handleToggleRule(city.id, res.rule.id)
                              }
                            >
                              {res.rule.enabled ? 'Pause' : 'Resume'}
                            </button>
                            <button
                              type="button"
                              className="watchlist-rule-delete"
                              onClick={() =>
                                handleDeleteRule(city.id, res.rule.id)
                              }
                              aria-label={`Delete rule ${res.ruleLabel}`}
                            >
                              <Trash2 size={13} aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {addingRuleForCityId === city.id ? (
                  <form
                    className="watchlist-rule-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleSubmitRule(city.id);
                    }}
                  >
                    <select
                      className="watchlist-select"
                      value={draftMetric}
                      onChange={(e) =>
                        handleMetricSelect(e.target.value as WatchlistMetric)
                      }
                      aria-label="Alert metric"
                    >
                      {WATCHLIST_METRICS.map((spec) => (
                        <option key={spec.id} value={spec.id}>
                          {spec.label} ({spec.operator})
                        </option>
                      ))}
                    </select>

                    <div className="watchlist-threshold-wrap">
                      <input
                        type="number"
                        className="watchlist-threshold-input"
                        value={draftThreshold}
                        onChange={(e) => setDraftThreshold(e.target.value)}
                        step={activeMetricSpec.step}
                        required
                        aria-label="Threshold value"
                      />
                      <span className="watchlist-threshold-unit">
                        {activeMetricSpec.unitLabel(unit)}
                      </span>
                    </div>

                    <div className="watchlist-form-actions">
                      <button type="submit" className="watchlist-save-btn">
                        Add Rule
                      </button>
                      <button
                        type="button"
                        className="watchlist-cancel-btn"
                        onClick={() => setAddingRuleForCityId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="watchlist-card-footer">
                    <div className="watchlist-presets-row">
                      <span className="watchlist-presets-label">Quick add:</span>
                      {WATCHLIST_PRESETS.map((preset) => {
                        const exists = city.rules.some(
                          (r) =>
                            r.metric === preset.metric &&
                            Math.abs(r.threshold - preset.threshold) < 0.5
                        );
                        const presetDisplay =
                          preset.metric === 'temp_high'
                            ? `Heat ≥ ${formatTemp(preset.threshold, unit)}`
                            : preset.metric === 'wind_kmh'
                              ? `Wind ≥ ${formatWind(preset.threshold, unit)}`
                              : preset.label;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            className="watchlist-preset-btn"
                            disabled={exists}
                            onClick={() => handleApplyPreset(city.id, preset)}
                            title={
                              exists
                                ? 'Rule already added'
                                : `Add ${presetDisplay} alert`
                            }
                          >
                            <Plus size={11} aria-hidden="true" />
                            <span>{presetDisplay}</span>
                          </button>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      className="watchlist-add-rule-btn"
                      onClick={() => openAddRuleForm(city.id)}
                    >
                      <Plus size={14} aria-hidden="true" />
                      <span>Custom Rule</span>
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
