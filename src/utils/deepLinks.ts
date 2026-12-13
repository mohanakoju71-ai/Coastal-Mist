import type { CityWeather, TemperatureUnit } from '../data/sampleWeather';
import type { PinnedCompareCity } from '../data/multiCityCompare';
import type {
  RoutePlaceSuggestion,
  RouteTravelMode,
} from '../data/routeWeather';

export type ShareableAppView = 'weather' | 'air-quality' | 'route-planner';

export interface CityDeepLink {
  kind: 'city';
  view: 'weather' | 'air-quality';
  city: string;
  lat: number | null;
  lng: number | null;
  unit?: TemperatureUnit;
}

export interface CompareDeepLink {
  kind: 'compare';
  cities: PinnedCompareCity[];
  unit?: TemperatureUnit;
}

export interface RouteDeepLink {
  kind: 'route';
  origin: RoutePlaceSuggestion;
  destination: RoutePlaceSuggestion;
  mode: RouteTravelMode;
  unit?: TemperatureUnit;
}

export type ParsedDeepLink =
  | CityDeepLink
  | CompareDeepLink
  | RouteDeepLink
  | { kind: 'none' };

function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function parseUnitParam(raw: string | null): TemperatureUnit | undefined {
  if (raw === 'F' || raw === 'f') return 'F';
  if (raw === 'C' || raw === 'c') return 'C';
  return undefined;
}

function sanitizeLabel(raw: string, maxLen = 80): string {
  return raw.replace(/[|~]/g, ' ').trim().slice(0, maxLen);
}

function getBaseShareUrl(): URL {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  return url;
}

export function buildCityShareUrl(
  cityData: CityWeather,
  view: 'weather' | 'air-quality',
  unit: TemperatureUnit
): string {
  const url = getBaseShareUrl();
  url.searchParams.set('city', sanitizeLabel(cityData.city, 80));
  url.searchParams.set('lat', cityData.coordinates.lat.toFixed(4));
  url.searchParams.set('lng', cityData.coordinates.lng.toFixed(4));
  if (view === 'air-quality') {
    url.searchParams.set('view', 'air-quality');
  }
  url.searchParams.set('unit', unit);
  return url.toString();
}

export function buildCompareShareUrl(
  cities: PinnedCompareCity[],
  unit: TemperatureUnit
): string {
  const url = getBaseShareUrl();
  const encoded = cities
    .slice(0, 5)
    .map((c) => {
      const safeName = sanitizeLabel(c.name, 48).replace(/[:,]/g, ' ').trim();
      return `${safeName}:${c.lat.toFixed(3)}:${c.lng.toFixed(3)}`;
    })
    .join(',');
  url.searchParams.set('compare', encoded);
  url.searchParams.set('unit', unit);
  return url.toString();
}

export function buildRouteShareUrl(
  origin: RoutePlaceSuggestion,
  destination: RoutePlaceSuggestion,
  mode: RouteTravelMode,
  unit: TemperatureUnit
): string {
  const url = getBaseShareUrl();
  url.searchParams.set(
    'route',
    `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}~${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}`
  );
  url.searchParams.set('from', sanitizeLabel(origin.name, 64));
  url.searchParams.set('to', sanitizeLabel(destination.name, 64));
  url.searchParams.set('mode', mode);
  url.searchParams.set('unit', unit);
  return url.toString();
}

export function parseInitialDeepLink(search: string): ParsedDeepLink {
  try {
    const params = new URLSearchParams(search);
    const unit = parseUnitParam(params.get('unit'));

    // 1. Route Planner deep link: ?route=oLat,oLng~dLat,dLng&from=...&to=...&mode=driving
    const routeParam = params.get('route')?.trim();
    if (routeParam) {
      const parts = routeParam.split('~');
      if (parts.length === 2) {
        const [oLatStr, oLngStr] = parts[0].split(',');
        const [dLatStr, dLngStr] = parts[1].split(',');
        const oLat = Number(oLatStr);
        const oLng = Number(oLngStr);
        const dLat = Number(dLatStr);
        const dLng = Number(dLngStr);
        if (isValidLatLng(oLat, oLng) && isValidLatLng(dLat, dLng)) {
          const fromName =
            sanitizeLabel(params.get('from') || '', 64) || 'Origin';
          const toName =
            sanitizeLabel(params.get('to') || '', 64) || 'Destination';
          const rawMode = params.get('mode');
          const mode: RouteTravelMode =
            rawMode === 'cycling' || rawMode === 'walking'
              ? rawMode
              : 'driving';
          return {
            kind: 'route',
            origin: {
              id: `shared-o-${oLat.toFixed(3)}-${oLng.toFixed(3)}`,
              name: fromName,
              region: '',
              country: '',
              lat: oLat,
              lng: oLng,
            },
            destination: {
              id: `shared-d-${dLat.toFixed(3)}-${dLng.toFixed(3)}`,
              name: toName,
              region: '',
              country: '',
              lat: dLat,
              lng: dLng,
            },
            mode,
            unit,
          };
        }
      }
    }

    // 2. Multi-City Comparison deep link: ?compare=City:lat:lng,City2:lat:lng
    const compareParam = params.get('compare')?.trim();
    if (compareParam) {
      const cities: PinnedCompareCity[] = [];
      for (const token of compareParam.split(',').slice(0, 5)) {
        const segments = token.split(':');
        if (segments.length < 3) continue;
        const lng = Number(segments[segments.length - 1]);
        const lat = Number(segments[segments.length - 2]);
        const name = sanitizeLabel(
          segments.slice(0, segments.length - 2).join(':'),
          48
        );
        if (name && isValidLatLng(lat, lng)) {
          cities.push({
            id: `shared-${name.toLowerCase().replace(/\s+/g, '-')}-${lat.toFixed(2)}-${lng.toFixed(2)}`,
            name,
            region: '',
            country: '',
            lat,
            lng,
          });
        }
      }
      if (cities.length > 0) {
        return {
          kind: 'compare',
          cities,
          unit,
        };
      }
    }

    // 3. City / Air Quality deep link: ?city=Tokyo&lat=35.6762&lng=139.6503&view=air-quality
    const cityParam = sanitizeLabel(params.get('city') || '', 80);
    const latRaw = params.get('lat');
    const lngRaw = params.get('lng');
    const viewParam =
      params.get('view') === 'air-quality' ? 'air-quality' : 'weather';

    if (cityParam || (latRaw !== null && lngRaw !== null)) {
      const lat = latRaw !== null ? Number(latRaw) : NaN;
      const lng = lngRaw !== null ? Number(lngRaw) : NaN;
      const validCoords = isValidLatLng(lat, lng);
      return {
        kind: 'city',
        view: viewParam,
        city: cityParam || 'Shared Location',
        lat: validCoords ? lat : null,
        lng: validCoords ? lng : null,
        unit,
      };
    }

    return { kind: 'none' };
  } catch {
    return { kind: 'none' };
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea fallback (needed in some embedded iframes)
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
