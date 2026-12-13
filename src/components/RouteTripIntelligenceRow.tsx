import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Bike,
  CalendarCheck2,
  Car,
  Check,
  CloudRain,
  Copy,
  Droplets,
  Eye,
  Footprints,
  Plus,
  RotateCcw,
  Shirt,
  Snowflake,
  Sparkles,
  Sun,
  ThermometerSun,
  Trees,
  Umbrella,
  Wind,
  X,
} from 'lucide-react';
import type { EvaluatedRoutePlan, RoutePlanData } from '../data/routeWeather';
import { formatTemp, type TemperatureUnit } from '../data/sampleWeather';
import {
  TRIP_ACTIVITIES,
  computeBestDayToGo,
  computeRoutePackingChecklist,
  type PackingIconId,
  type TripActivityId,
  type TripLengthMode,
} from '../data/tripIntelligence';
import { copyTextToClipboard } from '../utils/deepLinks';

interface RouteTripIntelligenceRowProps {
  plan: RoutePlanData;
  evaluated: EvaluatedRoutePlan;
  unit: TemperatureUnit;
  onApplyDeparture?: (departureMs: number, label: string) => void;
}

interface CustomPackingItem {
  id: string;
  title: string;
}

interface StoredRoutePackingState {
  checkedIds: Record<string, boolean>;
  customItems: CustomPackingItem[];
  tripLength: TripLengthMode;
  updatedAt: number;
}

const PACKING_STORAGE_KEY = 'coastal-mist-packing-v1';
const MAX_PACKING_ROUTES = 12;

function loadPackingStore(): Record<string, StoredRoutePackingState> {
  try {
    const raw = window.localStorage.getItem(PACKING_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function savePackingForRoute(
  routeKey: string,
  state: Omit<StoredRoutePackingState, 'updatedAt'>
): void {
  try {
    const store = loadPackingStore();
    store[routeKey] = { ...state, updatedAt: Date.now() };
    const entries = Object.entries(store)
      .sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0))
      .slice(0, MAX_PACKING_ROUTES);
    window.localStorage.setItem(
      PACKING_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(entries))
    );
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function readPackingForRoute(routeKey: string): {
  checkedIds: Record<string, boolean>;
  customItems: CustomPackingItem[];
  tripLength: TripLengthMode;
} {
  const store = loadPackingStore();
  const entry = store[routeKey];
  if (!entry) {
    return { checkedIds: {}, customItems: [], tripLength: 'day-trip' };
  }
  return {
    checkedIds:
      entry.checkedIds && typeof entry.checkedIds === 'object'
        ? entry.checkedIds
        : {},
    customItems: Array.isArray(entry.customItems)
      ? entry.customItems.filter(
          (item): item is CustomPackingItem =>
            Boolean(item) &&
            typeof item.id === 'string' &&
            typeof item.title === 'string' &&
            item.title.trim().length > 0
        )
      : [],
    tripLength: entry.tripLength === 'overnight' ? 'overnight' : 'day-trip',
  };
}

function renderActivityIcon(id: TripActivityId) {
  switch (id) {
    case 'road-trip':
      return <Car size={14} aria-hidden="true" />;
    case 'picnic':
      return <Trees size={14} aria-hidden="true" />;
    case 'beach-cycling':
      return <Sun size={14} aria-hidden="true" />;
    case 'stargazing':
      return <Sparkles size={14} aria-hidden="true" />;
  }
}

function renderPackingIcon(icon: PackingIconId) {
  switch (icon) {
    case 'rain':
      return <Umbrella size={15} aria-hidden="true" />;
    case 'sun':
      return <Sun size={15} aria-hidden="true" />;
    case 'wind':
      return <Wind size={15} aria-hidden="true" />;
    case 'cold':
      return <Snowflake size={15} aria-hidden="true" />;
    case 'heat':
      return <ThermometerSun size={15} aria-hidden="true" />;
    case 'visibility':
      return <Eye size={15} aria-hidden="true" />;
    case 'bike':
      return <Bike size={15} aria-hidden="true" />;
    case 'walk':
      return <Footprints size={15} aria-hidden="true" />;
    case 'hydration':
      return <Droplets size={15} aria-hidden="true" />;
    case 'layers':
    default:
      return <Shirt size={15} aria-hidden="true" />;
  }
}

export function RouteTripIntelligenceRow({
  plan,
  evaluated,
  unit,
  onApplyDeparture,
}: RouteTripIntelligenceRowProps) {
  const routePackingKey = `${plan.origin.name.trim().toLowerCase()}->${plan.destination.name.trim().toLowerCase()}`;

  const [activity, setActivity] = useState<TripActivityId>(() =>
    plan.mode === 'cycling' ? 'beach-cycling' : 'road-trip'
  );
  const [selectedDayIso, setSelectedDayIso] = useState<string | null>(null);
  const [appliedDayIso, setAppliedDayIso] = useState<string | null>(null);

  const initialPacking = useMemo(
    () => readPackingForRoute(routePackingKey),
    [routePackingKey]
  );
  const [tripLength, setTripLength] = useState<TripLengthMode>(
    initialPacking.tripLength
  );
  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>(
    initialPacking.checkedIds
  );
  const [customItems, setCustomItems] = useState<CustomPackingItem[]>(
    initialPacking.customItems
  );
  const [customDraft, setCustomDraft] = useState('');
  const [listCopied, setListCopied] = useState(false);

  const copyTimerRef = useRef<number | null>(null);
  const appliedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (appliedTimerRef.current !== null)
        window.clearTimeout(appliedTimerRef.current);
    };
  }, []);

  // Reload persisted packing state when the origin->destination corridor changes
  useEffect(() => {
    const saved = readPackingForRoute(routePackingKey);
    setCheckedIds(saved.checkedIds);
    setCustomItems(saved.customItems);
    setTripLength(saved.tripLength);
    setSelectedDayIso(null);
    setAppliedDayIso(null);
  }, [routePackingKey]);

  // Persist packing edits per route corridor
  useEffect(() => {
    savePackingForRoute(routePackingKey, {
      checkedIds,
      customItems,
      tripLength,
    });
  }, [routePackingKey, checkedIds, customItems, tripLength]);

  const bestDayAnalysis = useMemo(
    () => computeBestDayToGo(plan, activity, unit),
    [plan, activity, unit]
  );

  const packingPlan = useMemo(
    () => computeRoutePackingChecklist(plan, evaluated, unit, tripLength),
    [plan, evaluated, unit, tripLength]
  );

  const focusedDay = useMemo(() => {
    if (selectedDayIso) {
      const match = bestDayAnalysis.rankedDays.find(
        (d) => d.dateIso === selectedDayIso
      );
      if (match) return match;
    }
    return bestDayAnalysis.bestDay;
  }, [bestDayAnalysis, selectedDayIso]);

  const totalChecklistCount = packingPlan.items.length + customItems.length;
  const packedCount =
    packingPlan.items.reduce(
      (sum, item) => (checkedIds[item.id] ? sum + 1 : sum),
      0
    ) +
    customItems.reduce(
      (sum, item) => (checkedIds[item.id] ? sum + 1 : sum),
      0
    );

  function togglePackingItem(id: string) {
    setCheckedIds((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  }

  function handleAddCustomItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = customDraft.trim().slice(0, 80);
    if (!trimmed) return;
    const nextItem: CustomPackingItem = {
      id: `custom-${Date.now().toString(36)}`,
      title: trimmed,
    };
    setCustomItems((prev) => [...prev, nextItem]);
    setCustomDraft('');
  }

  function handleRemoveCustomItem(id: string) {
    setCustomItems((prev) => prev.filter((item) => item.id !== id));
    setCheckedIds((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  async function handleCopyChecklist() {
    const header = `${plan.origin.name} → ${plan.destination.name} (${
      tripLength === 'overnight' ? 'Overnight' : 'Day Trip'
    }) — Wear & Pack Checklist`;
    const lines = [
      header,
      packingPlan.subline,
      '',
      ...packingPlan.items.map(
        (item) =>
          `[${checkedIds[item.id] ? 'x' : ' '}] ${
            item.category === 'wear' ? 'Wear' : 'Pack'
          }: ${item.title} — ${item.detail}`
      ),
      ...customItems.map(
        (item) => `[${checkedIds[item.id] ? 'x' : ' '}] Custom: ${item.title}`
      ),
    ];
    const ok = await copyTextToClipboard(lines.join('\n'));
    if (ok) {
      setListCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setListCopied(false), 2200);
    }
  }

  function handleApplyDayDeparture() {
    if (!focusedDay || !onApplyDeparture) return;
    onApplyDeparture(
      focusedDay.recommendedDepartureMs,
      `${focusedDay.dayFull}, ${focusedDay.dateLabel}`
    );
    setAppliedDayIso(focusedDay.dateIso);
    if (appliedTimerRef.current !== null)
      window.clearTimeout(appliedTimerRef.current);
    appliedTimerRef.current = window.setTimeout(
      () => setAppliedDayIso(null),
      2600
    );
  }

  return (
    <section
      className="route-intel-grid weather-reveal"
      aria-label="Trip planning intelligence"
    >
      {/* Left Card: Smart Best Day to Go (5-Day Optimizer) */}
      <article className="route-intel-card" aria-labelledby="best-day-heading">
        <div className="route-intel-header">
          <div className="route-intel-title-group">
            <h3 id="best-day-heading" className="route-intel-title">
              <CalendarCheck2 size={16} aria-hidden="true" />
              <span>Best Day to Go</span>
            </h3>
            <span className="route-intel-meta">
              5-day outlook for {bestDayAnalysis.destinationName}
            </span>
          </div>
        </div>

        <div
          className="best-day-tabs"
          role="tablist"
          aria-label="Select trip activity"
        >
          {TRIP_ACTIVITIES.map((opt) => {
            const active = opt.id === activity;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={
                  active ? 'best-day-tab best-day-tab--active' : 'best-day-tab'
                }
                onClick={() => {
                  setActivity(opt.id);
                  setSelectedDayIso(null);
                }}
              >
                {renderActivityIcon(opt.id)}
                <span>{opt.shortLabel}</span>
              </button>
            );
          })}
        </div>

        {focusedDay ? (
          <>
            <div className="best-day-hero">
              <div className="best-day-hero-top">
                <div className="best-day-hero-day">
                  <span className="best-day-rank">#{focusedDay.rank} pick</span>
                  <span className="best-day-sep" aria-hidden="true">
                    ·
                  </span>
                  <strong className="best-day-name">
                    {focusedDay.dayFull}, {focusedDay.dateLabel}
                  </strong>
                </div>
                <span
                  className={`best-day-status best-day-status--${focusedDay.status}`}
                >
                  {focusedDay.statusLabel} · {focusedDay.score}/100
                </span>
              </div>

              <div className="best-day-window-row">
                <span className="best-day-window-label">Ideal window:</span>
                <span className="best-day-window-value">
                  {focusedDay.bestWindowLabel}
                </span>
              </div>

              <p className="best-day-reason">{focusedDay.primaryReason}</p>

              <div className="best-day-hero-footer">
                <div
                  className="best-day-factors"
                  aria-label="Activity score breakdown"
                >
                  <span>Rain {focusedDay.factors.rain}</span>
                  <span aria-hidden="true">·</span>
                  <span>Wind {focusedDay.factors.wind}</span>
                  <span aria-hidden="true">·</span>
                  <span>Comfort {focusedDay.factors.comfort}</span>
                  <span aria-hidden="true">·</span>
                  <span>Sky {focusedDay.factors.sky}</span>
                </div>

                {onApplyDeparture && (
                  <button
                    type="button"
                    className={
                      appliedDayIso === focusedDay.dateIso
                        ? 'best-day-apply-btn best-day-apply-btn--done'
                        : 'best-day-apply-btn'
                    }
                    onClick={handleApplyDayDeparture}
                  >
                    {appliedDayIso === focusedDay.dateIso ? (
                      <>
                        <Check size={13} aria-hidden="true" />
                        <span>Departure Applied</span>
                      </>
                    ) : (
                      <>
                        <span>Plan for {focusedDay.dayShort}</span>
                        <ArrowRight size={13} aria-hidden="true" />
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            <div className="best-day-list" role="list">
              {bestDayAnalysis.rankedDays.map((day) => {
                const isSelected = focusedDay.dateIso === day.dateIso;
                return (
                  <button
                    key={day.dateIso}
                    type="button"
                    role="listitem"
                    className={
                      isSelected
                        ? 'best-day-row best-day-row--active'
                        : 'best-day-row'
                    }
                    onClick={() => setSelectedDayIso(day.dateIso)}
                  >
                    <span className="best-day-row-rank">#{day.rank}</span>
                    <span className="best-day-row-day">
                      <span className="best-day-row-emoji" aria-hidden="true">
                        {day.emoji}
                      </span>
                      <span className="best-day-row-name">{day.dayShort}</span>
                      <span className="best-day-row-date">{day.dateLabel}</span>
                    </span>
                    <span className="best-day-row-metric">
                      {day.compactMetric}
                    </span>
                    <span className="best-day-row-temps">
                      {formatTemp(day.tempMaxC, unit)} /{' '}
                      {formatTemp(day.tempMinC, unit)}
                    </span>
                    <span
                      className={`best-day-row-score best-day-status--${day.status}`}
                    >
                      {day.score}
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <p className="route-intel-empty">
            5-day destination outlook is unavailable for this route.
          </p>
        )}
      </article>

      {/* Right Card: What to Wear & Pack Checklist */}
      <article
        className="route-intel-card"
        aria-labelledby="wear-pack-heading"
      >
        <div className="route-intel-header">
          <div className="route-intel-title-group">
            <h3 id="wear-pack-heading" className="route-intel-title">
              <CloudRain size={16} aria-hidden="true" />
              <span>What to Wear &amp; Pack</span>
            </h3>
            <span className="route-intel-meta">
              {packingPlan.headline} · {packingPlan.subline}
            </span>
          </div>

          <div
            className="packing-mode-toggle"
            role="group"
            aria-label="Trip duration type"
          >
            <button
              type="button"
              aria-pressed={tripLength === 'day-trip'}
              className={
                tripLength === 'day-trip'
                  ? 'packing-mode-btn packing-mode-btn--active'
                  : 'packing-mode-btn'
              }
              onClick={() => setTripLength('day-trip')}
            >
              Day Trip
            </button>
            <button
              type="button"
              aria-pressed={tripLength === 'overnight'}
              className={
                tripLength === 'overnight'
                  ? 'packing-mode-btn packing-mode-btn--active'
                  : 'packing-mode-btn'
              }
              onClick={() => setTripLength('overnight')}
            >
              Overnight
            </button>
          </div>
        </div>

        <div className="packing-toolbar">
          <span className="packing-progress">
            {packedCount} / {totalChecklistCount} ready
          </span>
          <div className="packing-toolbar-actions">
            <button
              type="button"
              className={
                listCopied
                  ? 'packing-reset-btn packing-reset-btn--copied'
                  : 'packing-reset-btn'
              }
              onClick={() => void handleCopyChecklist()}
              title="Copy formatted checklist for WhatsApp or Notes"
            >
              {listCopied ? (
                <Check size={12} aria-hidden="true" />
              ) : (
                <Copy size={12} aria-hidden="true" />
              )}
              <span>{listCopied ? 'Copied' : 'Copy List'}</span>
            </button>
            {packedCount > 0 && (
              <button
                type="button"
                className="packing-reset-btn"
                onClick={() => setCheckedIds({})}
                aria-label="Reset packing checklist"
                title="Reset checked items"
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        <div className="packing-list" role="list">
          {packingPlan.items.map((item) => {
            const checked = Boolean(checkedIds[item.id]);
            return (
              <label
                key={item.id}
                role="listitem"
                className={
                  checked
                    ? 'packing-item packing-item--checked'
                    : 'packing-item'
                }
              >
                <input
                  type="checkbox"
                  className="packing-checkbox-input"
                  checked={checked}
                  onChange={() => togglePackingItem(item.id)}
                />
                <span className="packing-checkbox-box" aria-hidden="true">
                  {checked && <Check size={12} strokeWidth={3} />}
                </span>
                <span className="packing-icon">
                  {renderPackingIcon(item.icon)}
                </span>
                <span className="packing-text">
                  <span className="packing-title-line">
                    <span className="packing-item-title">{item.title}</span>
                    <span
                      className={
                        item.category === 'wear'
                          ? 'packing-tag packing-tag--wear'
                          : 'packing-tag packing-tag--pack'
                      }
                    >
                      {item.category === 'wear' ? 'Wear' : 'Pack'}
                    </span>
                  </span>
                  <span className="packing-item-detail">{item.detail}</span>
                </span>
              </label>
            );
          })}

          {customItems.map((item) => {
            const checked = Boolean(checkedIds[item.id]);
            return (
              <div
                key={item.id}
                role="listitem"
                className={
                  checked
                    ? 'packing-item packing-item--checked packing-item--custom'
                    : 'packing-item packing-item--custom'
                }
              >
                <label className="packing-custom-label">
                  <input
                    type="checkbox"
                    className="packing-checkbox-input"
                    checked={checked}
                    onChange={() => togglePackingItem(item.id)}
                  />
                  <span className="packing-checkbox-box" aria-hidden="true">
                    {checked && <Check size={12} strokeWidth={3} />}
                  </span>
                  <span className="packing-text">
                    <span className="packing-title-line">
                      <span className="packing-item-title">{item.title}</span>
                      <span className="packing-tag packing-tag--pack">
                        Personal
                      </span>
                    </span>
                  </span>
                </label>
                <button
                  type="button"
                  className="packing-custom-remove"
                  onClick={() => handleRemoveCustomItem(item.id)}
                  aria-label={`Remove custom item ${item.title}`}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>

        <form className="packing-custom-form" onSubmit={handleAddCustomItem}>
          <input
            type="text"
            className="packing-custom-input"
            value={customDraft}
            onChange={(e) => setCustomDraft(e.target.value)}
            placeholder="Add personal item (e.g. power bank, meds)…"
            maxLength={80}
            aria-label="Add custom packing item"
          />
          <button
            type="submit"
            className="packing-custom-add-btn"
            disabled={!customDraft.trim()}
          >
            <Plus size={14} aria-hidden="true" />
            <span>Add</span>
          </button>
        </form>
      </article>
    </section>
  );
}
