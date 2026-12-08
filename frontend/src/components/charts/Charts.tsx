// Small, dependency-free charts for the insights pages: a column chart over time, a ranked
// bar list, a two-part segmented bar and stat tiles. Every chart has a table view, so no
// value is only reachable by hovering. Colours come from charts.css (--viz-*).
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import './charts.css';

/** The rendered width of an element, kept up to date as it resizes. */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** A round axis maximum and its tick step: 0 / 25K / 50K / 75K / 100K. */
function niceScale(max: number, ticks = 4) {
  if (max <= 0) return { top: ticks, step: 1 };
  const rough = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rough)!;
  return { top: step * Math.ceil(max / step), step };
}

/** A column with a 4px rounded top and a square foot on the baseline. */
function columnPath(x: number, y: number, w: number, h: number) {
  if (h <= 0) return '';
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

export interface ColumnPoint {
  /** Axis label, e.g. "Nov 9". */
  short: string;
  /** Tooltip and table label, e.g. "Mon, Nov 9". */
  long: string;
  value: number;
  /** An extra line for the tooltip and table, e.g. "4 jobs completed". */
  note?: string;
}

/**
 * Columns over time, one series. Hover or arrow keys move a readout across the columns;
 * the table view below lists every value.
 */
export function ColumnChart({
  points,
  format,
  axisFormat = format,
  label,
  valueLabel,
  noteLabel,
  height = 220,
}: {
  points: ColumnPoint[];
  format: (v: number) => string;
  /** Tick labels; gets the axis top too, so one axis keeps one style. */
  axisFormat?: (v: number, top: number) => string;
  /** What the chart shows, for screen readers and the table caption. */
  label: string;
  /** Column heading for the value in the table view. */
  valueLabel: string;
  noteLabel?: string;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(0, ...points.map((p) => p.value));
  const { top, step } = niceScale(max);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const left = Math.max(...ticks.map((t) => axisFormat(t, top).length)) * 7 + 12;
  const right = 4;
  const plotTop = 10;
  const bottom = 26;
  const plotW = Math.max(0, width - left - right);
  const plotH = height - plotTop - bottom;
  const band = points.length ? plotW / points.length : 0;
  const barW = Math.max(2, Math.min(24, band * 0.62));
  const y = (v: number) => plotTop + plotH - (top ? (v / top) * plotH : 0);
  // Label every k-th column so axis labels never collide.
  const every = Math.max(1, Math.ceil((points.length * 52) / Math.max(plotW, 1)));
  const shown = active === null ? null : points[active];

  function pointAt(clientX: number, el: Element) {
    const x = clientX - el.getBoundingClientRect().left - left;
    return Math.min(points.length - 1, Math.max(0, Math.floor(x / band)));
  }

  return (
    <div className="viz">
      <div
        ref={ref}
        className="viz-plot"
        style={{ height }}
        tabIndex={0}
        role="group"
        aria-label={`${label}. Use the arrow keys to read each value.`}
        onPointerMove={(e) => points.length && setActive(pointAt(e.clientX, e.currentTarget))}
        onPointerLeave={() => setActive(null)}
        onBlur={() => setActive(null)}
        onFocus={() => setActive((a) => a ?? points.length - 1)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          const d = e.key === 'ArrowLeft' ? -1 : 1;
          setActive((a) => Math.min(points.length - 1, Math.max(0, (a ?? points.length) + d)));
        }}
      >
        {width > 0 && (
          <svg width={width} height={height} aria-hidden="true">
            {ticks.map((t) => (
              <g key={t}>
                <line
                  className={t === 0 ? 'viz-baseline' : 'viz-grid'}
                  x1={left}
                  x2={width - right}
                  y1={Math.round(y(t)) + 0.5}
                  y2={Math.round(y(t)) + 0.5}
                />
                <text className="viz-tick" x={left - 8} y={y(t)} textAnchor="end" dy="0.32em">
                  {axisFormat(t, top)}
                </text>
              </g>
            ))}
            {points.map((p, i) => {
              const cx = left + band * i + band / 2;
              const h = plotTop + plotH - y(p.value);
              return (
                <g key={i}>
                  {active === i && (
                    <rect
                      className="viz-band"
                      x={left + band * i}
                      y={plotTop}
                      width={band}
                      height={plotH}
                    />
                  )}
                  <path
                    className={`viz-col${active === i ? ' is-active' : ''}`}
                    d={columnPath(cx - barW / 2, y(p.value), barW, h)}
                  />
                  {i % every === 0 && (
                    <text className="viz-tick" x={cx} y={height - 8} textAnchor="middle">
                      {p.short}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
        {shown && active !== null && (
          <div
            className="viz-tooltip"
            role="status"
            style={{
              left: Math.min(
                Math.max(left + band * active + band / 2, 70),
                Math.max(width - 70, 70),
              ),
              top: Math.max(0, y(shown.value) - 8),
            }}
          >
            <strong>{format(shown.value)}</strong>
            <span>{shown.long}</span>
            {shown.note && <span>{shown.note}</span>}
          </div>
        )}
      </div>
      <TableView caption={label}>
        <thead>
          <tr>
            <th scope="col">Period</th>
            <th scope="col">{valueLabel}</th>
            {noteLabel && <th scope="col">{noteLabel}</th>}
          </tr>
        </thead>
        <tbody>
          {points.map((p, i) => (
            <tr key={i}>
              <th scope="row">{p.long}</th>
              <td>{format(p.value)}</td>
              {noteLabel && <td>{p.note}</td>}
            </tr>
          ))}
        </tbody>
      </TableView>
    </div>
  );
}

/** A collapsed table of a chart's values: the way to read it without hovering. */
export function TableView({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <details className="viz-table">
      <summary>Show as table</summary>
      <div className="viz-table-scroll">
        <table>
          <caption className="sr-only">{caption}</caption>
          {children}
        </table>
      </div>
    </details>
  );
}

export interface BarItem {
  key: string | number;
  label: ReactNode;
  value: number;
  /** Extra detail under the label, e.g. "4 upcoming". */
  detail?: ReactNode;
}

/**
 * Horizontal bars ranked by value, each labelled with its one number at the tip.
 * Every value is printed, so there's no tooltip to hunt for.
 */
export function BarList({
  items,
  format,
  label,
}: {
  items: BarItem[];
  format: (v: number) => string;
  label: string;
}) {
  const max = Math.max(0, ...items.map((i) => i.value));
  return (
    <ul className="viz-bars" aria-label={label}>
      {items.map((item) => (
        <li key={item.key}>
          <span className="viz-bars-label">
            {item.label}
            {item.detail && <small>{item.detail}</small>}
          </span>
          <span className="viz-bars-track">
            <span
              className="viz-bars-fill"
              style={{ width: max ? `${(item.value / max) * 100}%` : 0 }}
            />
            <span className="viz-bars-value">{format(item.value)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export interface Part {
  label: string;
  value: number;
  /** A --viz-* class suffix: 'good' or 'neutral'. */
  tone: 'good' | 'neutral';
}

/** One whole split into parts (won vs lost): shares printed inside, names in the legend. */
export function SegmentedBar({ parts, label }: { parts: Part[]; label: string }) {
  const total = parts.reduce((n, p) => n + p.value, 0);
  if (total === 0) return <p className="muted">Nothing closed in this period.</p>;
  const description = parts
    .map((p) => `${p.label}: ${p.value} (${Math.round((p.value / total) * 100)}%)`)
    .join(', ');
  return (
    <div className="viz-seg-wrap">
      <div className="viz-seg" role="img" aria-label={`${label}. ${description}`}>
        {parts
          .filter((p) => p.value > 0)
          .map((p) => {
            const share = p.value / total;
            return (
              <span
                key={p.label}
                className={`viz-seg-part viz-${p.tone}`}
                style={{ flexGrow: share }}
                title={`${p.label}: ${p.value}`}
              >
                {share >= 0.14 && `${Math.round(share * 100)}%`}
              </span>
            );
          })}
      </div>
      <ul className="viz-legend">
        {parts.map((p) => (
          <li key={p.label}>
            <span className={`viz-swatch viz-${p.tone}`} aria-hidden="true" />
            {p.label} <b>{p.value}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Change against the previous period, coloured by whether that direction is good. */
export function Delta({
  current,
  previous,
  vs,
  upIsGood = true,
}: {
  current: number;
  previous: number;
  vs: string;
  upIsGood?: boolean;
}) {
  if (previous <= 0) return null;
  const change = (current - previous) / previous;
  const rounded = Math.round(change * 100);
  if (rounded === 0) return <span className="viz-delta">No change vs {vs}</span>;
  const up = rounded > 0;
  const tone = up === upIsGood ? 'is-good' : 'is-bad';
  return (
    <span className={`viz-delta ${tone}`}>
      <span aria-hidden="true">{up ? '▲' : '▼'}</span>
      <span className="sr-only">{up ? 'Up' : 'Down'}</span> {Math.abs(rounded)}% vs {vs}
    </span>
  );
}

/** One number with its label and, optionally, a change or a line of context. */
export function StatTile({
  label,
  value,
  children,
}: {
  label: string;
  value: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="viz-tile">
      <span className="viz-tile-label">{label}</span>
      <strong className="viz-tile-value">{value}</strong>
      {children && <span className="viz-tile-note">{children}</span>}
    </div>
  );
}
