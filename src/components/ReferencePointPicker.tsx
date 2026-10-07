import { useEffect, useRef, useState } from 'react';
import { searchPlaces } from '../api/places';
import type { ReferencePoint } from '../api/types';
import { presetPlaces } from '../data/preset-places';

interface Props {
  value: ReferencePoint | null;
  onChange: (point: ReferencePoint | null) => void;
  disabled: boolean;
  error?: string;
}

export function ReferencePointPicker({ value, onChange, disabled, error }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ReferencePoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [searched, setSearched] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    if (value || !query.trim() || disabled) return;
    const controller = new AbortController();
    request.current = controller;
    const timer = setTimeout(() => {
      if (controller.signal.aborted) return;
      void searchPlaces(query, controller.signal)
        .then((points) => {
          if (!controller.signal.aborted) {
            setResults(points);
            setSearched(true);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setSearchError(true);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, value, disabled]);
  function stopSearch() {
    request.current?.abort();
    setResults([]);
    setLoading(false);
    setSearchError(false);
    setSearched(false);
  }
  function select(point: ReferencePoint) {
    stopSearch();
    setQuery(point.label);
    onChange({ lat: point.lat, lng: point.lng, label: point.label });
  }
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3">
      <legend className="mb-3 text-sm font-semibold">Reference Point</legend>
      <label htmlFor="place-search" className="sr-only">
        Search address or landmark
      </label>
      <input
        id="place-search"
        type="search"
        autoComplete="off"
        value={query}
        onChange={(event) => {
          stopSearch();
          setQuery(event.target.value);
          onChange(null);
          setLoading(Boolean(event.target.value.trim()));
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !value) event.preventDefault();
          if (event.key === 'Escape') stopSearch();
        }}
        placeholder="Search address or landmark"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? 'reference-error' : 'reference-hint'}
        className="min-h-12 w-full min-w-0 rounded-xl border border-line bg-field px-4 py-3 text-base placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 disabled:opacity-60 aria-invalid:border-danger-600"
      />
      <p id="reference-hint" className="text-sm text-muted">
        Choose a search result or a preset place below.
      </p>
      {error && (
        <p id="reference-error" role="alert" className="text-sm text-danger-600">
          {error}
        </p>
      )}
      <div role="status" aria-live="polite" className="text-sm text-muted">
        {loading && 'Searching places…'}
        {searchError && 'Could not search places. Try editing your search or choose a preset.'}
        {searched &&
          !loading &&
          results.length === 0 &&
          'No places found. Try another search or choose a preset.'}
      </div>
      {results.length > 0 && (
        <ul
          aria-label="Place suggestions"
          className="divide-y divide-line rounded-xl border border-line bg-surface"
        >
          {results.map((point) => (
            <li key={JSON.stringify(point)}>
              <button
                type="button"
                onClick={() => select(point)}
                className="min-h-12 w-full rounded-xl px-4 py-3 text-left text-sm break-words hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-800"
              >
                {point.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-2">
        <p className="text-sm font-semibold" id="preset-label">
          Or choose a preset
        </p>
        <div role="group" aria-labelledby="preset-label" className="flex flex-col gap-2">
          {presetPlaces.map((point) => (
            <button
              key={point.id}
              type="button"
              aria-pressed={
                value?.label === point.label && value.lat === point.lat && value.lng === point.lng
              }
              onClick={() => select(point)}
              className="min-h-12 rounded-xl border border-line px-3 py-2 text-left text-sm break-words hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 aria-pressed:border-brand-700 aria-pressed:bg-brand-100"
            >
              {point.label}
            </button>
          ))}
        </div>
      </div>
      {value && (
        <p
          role="status"
          className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm break-words"
        >
          <span className="font-semibold">Selected: </span>
          {value.label}
        </p>
      )}
      <p className="text-xs text-muted">
        Search data ©{' '}
        <a
          className="underline"
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
        >
          OpenStreetMap contributors
        </a>
      </p>
    </fieldset>
  );
}
