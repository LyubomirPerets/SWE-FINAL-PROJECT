import { useRef } from 'react';
import type { Pagination as PaginationState } from '../hooks/usePagination';
import './pagination.css';

type Props = {
  pagination: PaginationState;
  /** What the list holds, plural: "leads", "jobs". */
  noun: string;
};

/** Page numbers to show: always the first, last and the current page's neighbors. */
function pageNumbers(page: number, pageCount: number): (number | 'gap')[] {
  const wanted = new Set([1, pageCount, page - 1, page, page + 1]);
  const numbers = [...wanted].filter((n) => n >= 1 && n <= pageCount).sort((a, b) => a - b);
  const out: (number | 'gap')[] = [];
  for (const n of numbers) {
    const last = out[out.length - 1];
    if (typeof last === 'number' && n - last === 2) out.push(n - 1);
    else if (typeof last === 'number' && n - last > 2) out.push('gap');
    out.push(n);
  }
  return out;
}

/** Previous / numbered / next controls under a list. Renders nothing for a single page. */
export function Pagination({ pagination, noun }: Props) {
  const { page, pageCount, setPage, start, pageItems, total } = pagination;
  const nav = useRef<HTMLElement>(null);
  if (pageCount <= 1) return null;

  function go(next: number) {
    setPage(next);
    // Bring the top of the list back into view when the controls were reached by scrolling.
    const list = nav.current?.previousElementSibling;
    if (list && list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: 'start' });
  }

  return (
    <nav className="pagination" aria-label={`Pages of ${noun}`} ref={nav}>
      <p className="pagination-range" aria-live="polite">
        Showing {start + 1}–{start + pageItems.length} of {total} {noun}
      </p>
      <div className="pagination-controls">
        <button className="btn" disabled={page === 1} onClick={() => go(page - 1)}>
          <span aria-hidden="true">←</span> Previous
        </button>
        {pageNumbers(page, pageCount).map((n, i) =>
          n === 'gap' ? (
            <span key={`gap-${i}`} className="pagination-gap" aria-hidden="true">
              …
            </span>
          ) : (
            <button
              key={n}
              className="btn pagination-page"
              aria-current={n === page ? 'page' : undefined}
              aria-label={`Page ${n}`}
              onClick={() => go(n)}
            >
              {n}
            </button>
          ),
        )}
        <button className="btn" disabled={page === pageCount} onClick={() => go(page + 1)}>
          Next <span aria-hidden="true">→</span>
        </button>
      </div>
    </nav>
  );
}
