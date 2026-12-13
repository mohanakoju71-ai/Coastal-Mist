import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import {
  AlertCircle,
  Clock,
  Info,
  LocateFixed,
  RefreshCw,
  Search,
  Star,
  X,
} from 'lucide-react';
import type {
  CityWeather,
  SearchHistoryEntry,
  TemperatureUnit,
} from '../data/sampleWeather';
import { formatTempCompact } from '../data/sampleWeather';
import {
  formatPlaceSubtitle,
  type RoutePlaceSuggestion,
} from '../data/routeWeather';
import { searchRoutePlaces } from '../services/weatherApi';

export type SearchErrorType =
  | 'empty'
  | 'invalid-city'
  | 'geolocation'
  | 'api-down';

export interface AppErrorState {
  type: SearchErrorType;
  message: string;
  canRetry?: boolean;
  canFallbackToSample?: boolean;
}

export interface SavedCityEntry {
  id: string;
  name: string;
  region?: string;
  country?: string;
  latitude: number;
  longitude: number;
}

interface SearchBarProps {
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (value: string) => void;
  onSearchSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onSelectSuggestion: (place: RoutePlaceSuggestion) => void;
  onLocateMe: () => void;
  isLocating: boolean;
  isLoading: boolean;
  unit: TemperatureUnit;
  cities: CityWeather[];
  activeCityId: string;
  activeCityName: string;
  activeCityCoords: { lat: number; lng: number };
  onSelectCity: (cityId: string) => void;
  savedCities: SavedCityEntry[];
  onSelectSavedCity: (entry: SavedCityEntry) => void;
  onRemoveSavedCity: (id: string) => void;
  history: SearchHistoryEntry[];
  onSelectHistoryItem: (entry: SearchHistoryEntry) => void;
  onRemoveHistoryItem: (id: string) => void;
  onClearHistory: () => void;
  errorState: AppErrorState | null;
  locationNotice: string | null;
  onRetryError: () => void;
  onFallbackToSample: () => void;
  onDismissError: () => void;
  onDismissLocationNotice: () => void;
}

export function SearchBar({
  inputRef,
  query,
  onQueryChange,
  onSearchSubmit,
  onSelectSuggestion,
  onLocateMe,
  isLocating,
  isLoading,
  unit,
  cities,
  activeCityId,
  activeCityName,
  activeCityCoords,
  onSelectCity,
  savedCities,
  onSelectSavedCity,
  onRemoveSavedCity,
  history,
  onSelectHistoryItem,
  onRemoveHistoryItem,
  onClearHistory,
  errorState,
  locationNotice,
  onRetryError,
  onFallbackToSample,
  onDismissError,
  onDismissLocationNotice,
}: SearchBarProps) {
  const isBusy = isLoading || isLocating;
  const [suggestions, setSuggestions] = useState<RoutePlaceSuggestion[]>([]);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState<boolean>(false);
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const suggestAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    suggestAbortRef.current?.abort();

    if (!isOpen || trimmed.length < 2) {
      setSuggestions([]);
      setIsSearchingPlaces(false);
      setActiveIndex(-1);
      return;
    }

    const controller = new AbortController();
    suggestAbortRef.current = controller;
    setIsSearchingPlaces(true);

    const timer = window.setTimeout(() => {
      searchRoutePlaces(trimmed, controller.signal)
        .then((results) => {
          if (!controller.signal.aborted) {
            setSuggestions(results);
            setIsSearchingPlaces(false);
            setActiveIndex(-1);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSuggestions([]);
            setIsSearchingPlaces(false);
          }
        });
    }, 240);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, isOpen]);

  const showDropdown = isOpen && query.trim().length >= 2 && !isBusy;

  const choosePlace = (place: RoutePlaceSuggestion) => {
    setIsOpen(false);
    setActiveIndex(-1);
    setSuggestions([]);
    onSelectSuggestion(place);
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!showDropdown || suggestions.length === 0) {
      if (event.key === 'Escape' && isOpen) {
        setIsOpen(false);
        setActiveIndex(-1);
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) =>
        prev < suggestions.length - 1 ? prev + 1 : 0
      );
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) =>
        prev > 0 ? prev - 1 : suggestions.length - 1
      );
    } else if (event.key === 'Enter' && activeIndex >= 0 && suggestions[activeIndex]) {
      event.preventDefault();
      choosePlace(suggestions[activeIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setIsOpen(false);
      setActiveIndex(-1);
    }
  };

  return (
    <section className="search-section" aria-label="City weather search">
      <form
        className="search-form"
        onSubmit={(event) => {
          setIsOpen(false);
          setActiveIndex(-1);
          onSearchSubmit(event);
        }}
        role="search"
        noValidate
      >
        <label htmlFor="city-search" className="search-label">
          Search for any city or detect your current location
        </label>

        <div className="search-controls">
          <div className="search-input-wrap" ref={wrapRef}>
            <Search
              size={18}
              className="search-input-icon"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              id="city-search"
              name="city"
              type="search"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={showDropdown}
              aria-controls="main-search-suggestions"
              aria-activedescendant={
                showDropdown && activeIndex >= 0 && suggestions[activeIndex]
                  ? `main-search-opt-${suggestions[activeIndex].id}`
                  : undefined
              }
              className={
                errorState?.type === 'empty' ||
                errorState?.type === 'invalid-city'
                  ? 'search-input search-input--error'
                  : 'search-input'
              }
              value={query}
              onChange={(event) => {
                onQueryChange(event.target.value);
                setIsOpen(true);
              }}
              onFocus={() => {
                if (query.trim().length >= 2) {
                  setIsOpen(true);
                }
              }}
              onKeyDown={handleInputKeyDown}
              placeholder="Search any city (e.g. Vijayawada, Paris, New York)..."
              autoComplete="off"
              aria-invalid={
                errorState?.type === 'empty' ||
                errorState?.type === 'invalid-city'
              }
            />

            {showDropdown && (
              <div
                id="main-search-suggestions"
                className="search-suggestions"
                role="listbox"
                aria-label="City suggestions"
              >
                {isSearchingPlaces ? (
                  <div className="search-suggestion-empty">
                    Searching cities…
                  </div>
                ) : suggestions.length === 0 ? (
                  <div className="search-suggestion-empty">
                    No instant matches — press Search to try full lookup.
                  </div>
                ) : (
                  suggestions.map((place, index) => (
                    <button
                      key={place.id}
                      id={`main-search-opt-${place.id}`}
                      type="button"
                      role="option"
                      aria-selected={index === activeIndex}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => choosePlace(place)}
                      className={
                        index === activeIndex
                          ? 'search-suggestion-item search-suggestion-item--active'
                          : 'search-suggestion-item'
                      }
                    >
                      <span className="search-suggestion-name">
                        {place.name}
                      </span>
                      <span className="search-suggestion-meta">
                        {formatPlaceSubtitle(place)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <button
            type="submit"
            className="search-button"
            disabled={isBusy}
          >
            Search
          </button>

          <button
            type="button"
            className="locate-button"
            onClick={onLocateMe}
            disabled={isBusy}
            aria-label="Use my current location"
          >
            <LocateFixed size={17} aria-hidden="true" />
            <span>{isLocating ? 'Locating...' : 'Use My Location'}</span>
          </button>
        </div>
      </form>

      {savedCities.length > 0 && (
        <div className="saved-cities-bar" aria-label="Saved favourite cities">
          <span className="saved-cities-label">
            <Star size={14} fill="currentColor" aria-hidden="true" />
            <span>Saved:</span>
          </span>

          <div className="saved-cities-list">
            {savedCities.map((entry) => {
              const isCurrent =
                entry.name.trim().toLowerCase() ===
                  activeCityName.trim().toLowerCase() ||
                (Math.abs(entry.latitude - activeCityCoords.lat) < 0.08 &&
                  Math.abs(entry.longitude - activeCityCoords.lng) < 0.08);
              return (
                <div
                  key={entry.id}
                  className={
                    isCurrent
                      ? 'saved-city-chip saved-city-chip--active'
                      : 'saved-city-chip'
                  }
                >
                  <button
                    type="button"
                    onClick={() => onSelectSavedCity(entry)}
                    className="saved-city-chip-btn"
                    aria-pressed={isCurrent}
                  >
                    <span>{entry.name}</span>
                  </button>
                  <button
                    type="button"
                    className="saved-city-remove-btn"
                    onClick={() => onRemoveSavedCity(entry.id)}
                    aria-label={`Remove ${entry.name} from saved cities`}
                    title={`Remove ${entry.name}`}
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {history.length > 0 && (
        <div className="history-bar" aria-label="Recent searches">
          <span className="history-label">
            <Clock size={14} aria-hidden="true" />
            <span>Recent:</span>
          </span>

          <div className="history-list">
            {history.map((entry) => {
              const isCurrent =
                entry.city.toLowerCase() === activeCityName.toLowerCase();
              return (
                <div key={entry.id} className="history-entry">
                  <button
                    type="button"
                    onClick={() => onSelectHistoryItem(entry)}
                    className={
                      isCurrent
                        ? 'history-item-btn history-item-btn--active'
                        : 'history-item-btn'
                    }
                    aria-pressed={isCurrent}
                  >
                    <span>{entry.city}</span>
                    <span aria-hidden="true">{entry.emoji}</span>
                    <span className="history-item-temp">
                      {formatTempCompact(entry.tempC, unit)}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="history-remove-btn"
                    onClick={() => onRemoveHistoryItem(entry.id)}
                    aria-label={`Remove ${entry.city} from search history`}
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            className="history-clear-btn"
            onClick={onClearHistory}
          >
            Clear
          </button>
        </div>
      )}

      <div className="quick-cities" aria-label="Featured cities">
        <span className="quick-cities-label">Featured:</span>
        {cities.map((entry) => {
          const isActive =
            entry.id === activeCityId ||
            entry.city.toLowerCase() === activeCityName.toLowerCase();
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => onSelectCity(entry.id)}
              className={
                isActive
                  ? 'quick-city-link quick-city-link--active'
                  : 'quick-city-link'
              }
              aria-pressed={isActive}
            >
              {entry.city}
            </button>
          );
        })}
      </div>

      {errorState && (
        <div
          className={
            errorState.type === 'api-down'
              ? 'search-feedback search-feedback--error'
              : 'search-feedback'
          }
          role="alert"
          aria-live="polite"
        >
          <div className="search-feedback-copy">
            <AlertCircle
              size={18}
              className="search-feedback-icon"
              aria-hidden="true"
            />
            <span>{errorState.message}</span>
          </div>

          <div className="search-feedback-actions">
            {errorState.canRetry && (
              <button
                type="button"
                className="search-feedback-action"
                onClick={onRetryError}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>Retry</span>
              </button>
            )}

            {errorState.canFallbackToSample && (
              <button
                type="button"
                className="search-feedback-dismiss"
                onClick={onFallbackToSample}
              >
                Load sample data
              </button>
            )}

            <button
              type="button"
              className="search-feedback-dismiss"
              onClick={onDismissError}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {!errorState && locationNotice && (
        <div
          className="search-feedback search-feedback--info"
          role="status"
          aria-live="polite"
        >
          <div className="search-feedback-copy">
            <Info
              size={18}
              className="search-feedback-icon search-feedback-icon--info"
              aria-hidden="true"
            />
            <span>{locationNotice}</span>
          </div>

          <div className="search-feedback-actions">
            <button
              type="button"
              className="search-feedback-dismiss"
              onClick={onDismissLocationNotice}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
