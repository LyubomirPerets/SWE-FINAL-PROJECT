import { useState } from 'react';

/**
 * Caps a long list at `limit` items with a "Show all" link under it, so one busy account or
 * log doesn't run on for thousands of pixels.
 */
export function useShowMore<T>(items: readonly T[], limit: number, noun: string) {
  const [all, setAll] = useState(false);
  const capped = !all && items.length > limit;
  const shown = capped ? items.slice(0, limit) : items;
  const toggle =
    items.length > limit ? (
      <button type="button" className="btn btn-link show-more" onClick={() => setAll((a) => !a)}>
        {all ? `Show fewer ${noun}` : `Show all ${items.length} ${noun}`}
      </button>
    ) : null;
  return { shown, toggle };
}
