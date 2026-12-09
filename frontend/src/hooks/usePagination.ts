import { useCallback, useMemo, useState } from 'react';

export const PAGE_SIZE = 25;

/**
 * Splits a list into pages on the client. Goes back to the first page whenever
 * `resetKey` changes (a new search or filter), and stays in range when the list
 * shrinks, so deleting the last row of the last page shows the page before it.
 */
export function usePagination<T>(items: readonly T[], resetKey = '', pageSize = PAGE_SIZE) {
  // The page remembers which filters it was chosen under, so new filters start at page 1.
  const [state, setState] = useState({ page: 1, key: resetKey });
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(state.key === resetKey ? state.page : 1, pageCount);
  if (state.key !== resetKey || state.page !== page) setState({ page, key: resetKey });

  const setPage = useCallback(
    (next: number) => setState({ page: next, key: resetKey }),
    [resetKey],
  );
  const start = (page - 1) * pageSize;
  const pageItems = useMemo(() => items.slice(start, start + pageSize), [items, start, pageSize]);

  return { page, pageCount, pageItems, setPage, start, pageSize, total: items.length };
}

export type Pagination = ReturnType<typeof usePagination>;
