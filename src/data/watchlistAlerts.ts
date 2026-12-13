import { formatTemp, formatWind, type TemperatureUnit } from './sampleWeather';
import type { WatchlistLiveSnapshot } from '../services/intelligenceApi';

export type WatchlistMetric =
  | 'aqi'
  | 'rain_prob'
  | 'temp_high'
  | 'temp_low'
  | 'wind_kmh'
  | 'uv';

export interface WatchlistRule {
  id: string;
  metric: WatchlistMetric;
  /** Stored in canonical metric units (°C for temps, % for rain, km/h for wind, US AQI, UV index) */
  threshold: number;
  enabled: boolean;
}

export interface WatchlistCity {
  id: string;
  name: string;
  region: string;
  country: string;
  lat: number;
  lng: number;
  rules: WatchlistRule[];
}

export interface EvaluatedWatchlistRule {
  rule: WatchlistRule;
  cityId: string;
  cityName: string;
  triggered: boolean;
  hasData: boolean;
  ruleLabel: string;
  currentDisplay: string;
  alertMessage: string;
}

export interface WatchlistMetricSpec {
  id: WatchlistMetric;
  label: string;
  operator: '>=' | '<=';
  defaultThreshold: number;
  min: number;
  max: number;
  step: number;
  unitLabel: (unit: TemperatureUnit) => string;
}

export const WATCHLIST_METRICS: WatchlistMetricSpec[] = [
  {
    id: 'aqi',
    label: 'Air Quality (US AQI)',
    operator: '>=',
    defaultThreshold: 100,
    min: 25,
    max: 400,
    step: 5,
    unitLabel: () => 'AQI',
  },
  {
    id: 'rain_prob',
    label: '24h Rain Chance',
    operator: '>=',
    defaultThreshold: 50,
    min: 10,
    max: 100,
    step: 5,
    unitLabel: () => '%',
  },
  {
    id: 'temp_high',
    label: '24h Peak Temp',
    operator: '>=',
    defaultThreshold: 36,
    min: -10,
    max: 52,
    step: 1,
    unitLabel: (unit) => (unit === 'F' ? '°F' : '°C'),
  },
  {
    id: 'temp_low',
    label: '24h Low Temp',
    operator: '<=',
    defaultThreshold: 10,
    min: -30,
    max: 35,
    step: 1,
    unitLabel: (unit) => (unit === 'F' ? '°F' : '°C'),
  },
  {
    id: 'wind_kmh',
    label: '24h Peak Wind',
    operator: '>=',
    defaultThreshold: 35,
    min: 10,
    max: 120,
    step: 5,
    unitLabel: (unit) => (unit === 'F' ? 'mph' : 'km/h'),
  },
  {
    id: 'uv',
    label: '24h Peak UV Index',
    operator: '>=',
    defaultThreshold: 8,
    min: 2,
    max: 13,
    step: 1,
    unitLabel: () => 'UV',
  },
];

export interface WatchlistRulePreset {
  id: string;
  label: string;
  metric: WatchlistMetric;
  threshold: number;
}

export const WATCHLIST_PRESETS: WatchlistRulePreset[] = [
  { id: 'preset-smog', label: 'Smog ≥ 100', metric: 'aqi', threshold: 100 },
  { id: 'preset-rain', label: 'Rain ≥ 50%', metric: 'rain_prob', threshold: 50 },
  { id: 'preset-heat', label: 'Heat ≥ 36°C', metric: 'temp_high', threshold: 36 },
  { id: 'preset-gust', label: 'Wind ≥ 35', metric: 'wind_kmh', threshold: 35 },
  { id: 'preset-uv', label: 'UV ≥ 8', metric: 'uv', threshold: 8 },
];

export const WATCHLIST_STORAGE_KEY = 'coastal-mist-watchlist-v1';
const WATCHLIST_AUTOCHECK_KEY = 'coastal-mist-watchlist-autocheck-v1';
const ALERT_COOLDOWN_KEY = 'coastal-mist-alert-cooldown-v1';
const ALERT_COOLDOWN_MS = 60 * 60 * 1000;
export const MAX_WATCHLIST_CITIES = 8;

export function loadWatchlistAutoCheck(): boolean {
  try {
    return window.localStorage.getItem(WATCHLIST_AUTOCHECK_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveWatchlistAutoCheck(enabled: boolean): void {
  try {
    window.localStorage.setItem(WATCHLIST_AUTOCHECK_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function createRuleId(): string {
  return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createDefaultRulesForCity(): WatchlistRule[] {
  return [
    { id: createRuleId(), metric: 'aqi', threshold: 100, enabled: true },
    { id: createRuleId(), metric: 'rain_prob', threshold: 50, enabled: true },
  ];
}

export function loadWatchlistCities(): WatchlistCity[] {
  try {
    const raw = window.localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is WatchlistCity =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.name === 'string' &&
          typeof item.lat === 'number' &&
          typeof item.lng === 'number' &&
          Array.isArray(item.rules)
      )
      .slice(0, MAX_WATCHLIST_CITIES);
  } catch {
    return [];
  }
}

export function saveWatchlistCities(cities: WatchlistCity[]): void {
  try {
    window.localStorage.setItem(
      WATCHLIST_STORAGE_KEY,
      JSON.stringify(cities.slice(0, MAX_WATCHLIST_CITIES))
    );
  } catch {
    // Ignore private browsing or quota errors
  }
}

export function thresholdToDisplayNumber(
  metric: WatchlistMetric,
  canonicalValue: number,
  unit: TemperatureUnit
): number {
  if ((metric === 'temp_high' || metric === 'temp_low') && unit === 'F') {
    return Math.round((canonicalValue * 9) / 5 + 32);
  }
  if (metric === 'wind_kmh' && unit === 'F') {
    return Math.round(canonicalValue * 0.621371);
  }
  return Math.round(canonicalValue * 10) / 10;
}

export function displayNumberToCanonical(
  metric: WatchlistMetric,
  displayValue: number,
  unit: TemperatureUnit
): number {
  if ((metric === 'temp_high' || metric === 'temp_low') && unit === 'F') {
    return Math.round((((displayValue - 32) * 5) / 9) * 10) / 10;
  }
  if (metric === 'wind_kmh' && unit === 'F') {
    return Math.round(displayValue / 0.621371);
  }
  return displayValue;
}

export function formatRuleConditionLabel(
  rule: WatchlistRule,
  unit: TemperatureUnit
): string {
  switch (rule.metric) {
    case 'aqi':
      return `AQI ≥ ${Math.round(rule.threshold)}`;
    case 'rain_prob':
      return `Rain ≥ ${Math.round(rule.threshold)}%`;
    case 'temp_high':
      return `Temp ≥ ${formatTemp(rule.threshold, unit)}`;
    case 'temp_low':
      return `Temp ≤ ${formatTemp(rule.threshold, unit)}`;
    case 'wind_kmh':
      return `Wind ≥ ${formatWind(rule.threshold, unit)}`;
    case 'uv':
      return `UV Index ≥ ${Math.round(rule.threshold)}`;
  }
}

export function evaluateWatchlistRule(
  city: WatchlistCity,
  rule: WatchlistRule,
  snapshot: WatchlistLiveSnapshot | undefined,
  unit: TemperatureUnit
): EvaluatedWatchlistRule {
  const ruleLabel = formatRuleConditionLabel(rule, unit);
  if (!snapshot) {
    return {
      rule,
      cityId: city.id,
      cityName: city.name,
      triggered: false,
      hasData: false,
      ruleLabel,
      currentDisplay: 'Checking…',
      alertMessage: '',
    };
  }

  let triggered = false;
  let hasData = true;
  let currentDisplay = '—';

  switch (rule.metric) {
    case 'aqi':
      if (snapshot.usAqi === null) {
        hasData = false;
        currentDisplay = 'AQI N/A';
      } else {
        currentDisplay = `Now ${snapshot.usAqi} AQI`;
        triggered = rule.enabled && snapshot.usAqi >= rule.threshold;
      }
      break;
    case 'rain_prob':
      currentDisplay = `Peak ${snapshot.peakRainProb24h}%`;
      triggered = rule.enabled && snapshot.peakRainProb24h >= rule.threshold;
      break;
    case 'temp_high':
      currentDisplay = `High ${formatTemp(snapshot.maxTemp24hC, unit)}`;
      triggered = rule.enabled && snapshot.maxTemp24hC >= rule.threshold;
      break;
    case 'temp_low':
      currentDisplay = `Low ${formatTemp(snapshot.minTemp24hC, unit)}`;
      triggered = rule.enabled && snapshot.minTemp24hC <= rule.threshold;
      break;
    case 'wind_kmh':
      currentDisplay = `Peak ${formatWind(snapshot.peakWind24hKmh, unit)}`;
      triggered = rule.enabled && snapshot.peakWind24hKmh >= rule.threshold;
      break;
    case 'uv':
      currentDisplay = `Peak UV ${Math.round(snapshot.peakUv24h)}`;
      triggered = rule.enabled && snapshot.peakUv24h >= rule.threshold;
      break;
  }

  return {
    rule,
    cityId: city.id,
    cityName: city.name,
    triggered,
    hasData,
    ruleLabel,
    currentDisplay,
    alertMessage: `${city.name}: ${ruleLabel} (${currentDisplay})`,
  };
}

export function evaluateAllWatchlist(
  cities: WatchlistCity[],
  snapshots: Record<string, WatchlistLiveSnapshot>,
  unit: TemperatureUnit
): {
  triggeredRules: EvaluatedWatchlistRule[];
  byCityId: Record<string, EvaluatedWatchlistRule[]>;
} {
  const triggeredRules: EvaluatedWatchlistRule[] = [];
  const byCityId: Record<string, EvaluatedWatchlistRule[]> = {};

  for (const city of cities) {
    const snap = snapshots[city.id];
    const results = city.rules.map((rule) =>
      evaluateWatchlistRule(city, rule, snap, unit)
    );
    byCityId[city.id] = results;
    for (const r of results) {
      if (r.triggered) {
        triggeredRules.push(r);
      }
    }
  }

  return { triggeredRules, byCityId };
}

function loadAlertCooldowns(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(ALERT_COOLDOWN_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveAlertCooldowns(map: Record<string, number>): void {
  try {
    window.localStorage.setItem(ALERT_COOLDOWN_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

export async function dispatchWatchlistNotifications(
  triggered: EvaluatedWatchlistRule[],
  forceTestTitle?: string
): Promise<number> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 0;
  }
  if (Notification.permission !== 'granted') {
    return 0;
  }

  const sendOne = async (title: string, body: string, tag: string) => {
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(title, {
            body,
            icon: '/pwa-192x192.png',
            tag,
          });
          return true;
        }
      }
      new Notification(title, {
        body,
        icon: '/pwa-192x192.png',
        tag,
      });
      return true;
    } catch {
      return false;
    }
  };

  if (forceTestTitle) {
    const ok = await sendOne(
      forceTestTitle,
      'Your Coastal Mist threshold alerts are active and ready.',
      `coastal-mist-test-${Date.now()}`
    );
    return ok ? 1 : 0;
  }

  const cooldowns = loadAlertCooldowns();
  const now = Date.now();
  let sentCount = 0;

  for (const item of triggered) {
    const key = `${item.cityId}:${item.rule.id}`;
    const lastSent = cooldowns[key] ?? 0;
    if (now - lastSent < ALERT_COOLDOWN_MS) {
      continue;
    }
    const ok = await sendOne(
      `Weather Alert · ${item.cityName}`,
      `${item.ruleLabel} triggered (${item.currentDisplay}).`,
      key
    );
    if (ok) {
      cooldowns[key] = now;
      sentCount += 1;
    }
  }

  if (sentCount > 0) {
    saveAlertCooldowns(cooldowns);
  }
  return sentCount;
}
