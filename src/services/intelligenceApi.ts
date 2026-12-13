export interface ClimateYearPoint {
  year: number;
  meanC: number;
  highC: number;
  lowC: number;
}

export interface ClimateContextData {
  yearsSampled: number;
  startYear: number;
  endYear: number;
  normalMeanC: number;
  normalHighC: number;
  normalLowC: number;
  recordHighC: number;
  recordLowC: number;
  todayMeanC: number;
  deltaC: number;
  highDeltaC: number;
  anomalyBand: 'much-warmer' | 'warmer' | 'normal' | 'cooler' | 'much-cooler';
  rankNote: string;
  percentilePosition: number;
  yearlySeries?: ClimateYearPoint[];
  practicalTip?: string;
}

export interface WatchlistLiveSnapshot {
  id: string;
  tempC: number;
  feelsLikeC: number;
  weatherCode: number;
  windKmh: number;
  maxTemp24hC: number;
  minTemp24hC: number;
  peakRainProb24h: number;
  peakWind24hKmh: number;
  peakUv24h: number;
  usAqi: number | null;
  pm25: number | null;
}

export interface WatchlistCheckResponse {
  snapshots: Record<string, WatchlistLiveSnapshot>;
  checkedAtUtc: string;
}

export async function fetchClimateContext(params: {
  lat: number;
  lng: number;
  dateIso?: string;
  tempMaxC?: number;
  tempMinC?: number;
  tempCurrentC?: number;
  signal?: AbortSignal;
}): Promise<ClimateContextData> {
  const query = new URLSearchParams({
    lat: params.lat.toFixed(4),
    lng: params.lng.toFixed(4),
  });
  if (params.dateIso) query.set('date', params.dateIso);
  if (typeof params.tempMaxC === 'number' && Number.isFinite(params.tempMaxC)) {
    query.set('tempMax', params.tempMaxC.toFixed(1));
  }
  if (typeof params.tempMinC === 'number' && Number.isFinite(params.tempMinC)) {
    query.set('tempMin', params.tempMinC.toFixed(1));
  }
  if (
    typeof params.tempCurrentC === 'number' &&
    Number.isFinite(params.tempCurrentC)
  ) {
    query.set('tempCurrent', params.tempCurrentC.toFixed(1));
  }

  const res = await fetch(`/api/climate-context?${query.toString()}`, {
    signal: params.signal,
    headers: { Accept: 'application/json' },
  });

  if (!res.ok) {
    throw new Error(`Climate context failed (${res.status})`);
  }

  return (await res.json()) as ClimateContextData;
}

export async function checkWatchlistCities(
  cities: Array<{ id: string; name: string; lat: number; lng: number }>,
  signal?: AbortSignal
): Promise<WatchlistCheckResponse> {
  if (cities.length === 0) {
    return { snapshots: {}, checkedAtUtc: new Date().toISOString() };
  }

  const res = await fetch('/api/watchlist/check', {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ cities }),
  });

  if (!res.ok) {
    throw new Error(`Watchlist check failed (${res.status})`);
  }

  return (await res.json()) as WatchlistCheckResponse;
}
