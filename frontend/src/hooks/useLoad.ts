import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { ApiError } from '../api/client';

/**
 * Loads data on mount and whenever `key` changes, aborting stale requests.
 * `data` is null while loading; `setData` lets callers apply local edits without a refetch.
 */
export function useLoad<T>(
  load: (signal: AbortSignal) => Promise<T>,
  key: string | number | boolean,
  fallbackError: string,
) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  // Always calls the latest `load` without making it an effect dependency.
  const run = useEffectEvent((signal: AbortSignal) => load(signal));

  useEffect(() => {
    const controller = new AbortController();
    run(controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setError(null);
        setErrorMessage('');
      },
      (err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof ApiError ? err : null);
        setErrorMessage(err instanceof ApiError ? err.message : fallbackError);
      },
    );
    return () => controller.abort();
  }, [key, reloadKey, fallbackError]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);
  return { data, setData, error, errorMessage, reload };
}
