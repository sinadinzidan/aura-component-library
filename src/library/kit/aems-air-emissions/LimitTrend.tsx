import { cx, formatNumber, niceTicks, toneLine } from '../tones';

export type TrendRun = { from: number; to: number };
export type TrendGap = TrendRun & {
  /** Why there is no measured value: "Calibration", "Fault". */
  reason: string;
  /** The gap is filled with substitute values. */
  substituted?: boolean;
};

type LimitTrendProps = {
  /** What the trend shows, in words. */
  label: string;
  /** One value per step; `null` where there is no data. */
  values: readonly (number | null)[];
  /** One label per step, for example times. */
  labels: readonly string[];
  unit: string;
  limit?: number | null;
  /** Name of the limit on its line: "1-hour limit". */
  limitLabel?: string;
  /** Steps above the limit, shaded with a hatch. */
  above?: readonly TrendRun[];
  /** Steps without valid measured data, shaded with dots, or with stripes once substituted. */
  gaps?: readonly TrendGap[];
  /** Step that is showing elsewhere on the screen. */
  cursor?: number;
  decimals?: number;
  /** Plot height in px. */
  height?: number;
  /** Show every nth label on the axis. */
  labelEvery?: number;
  className?: string;
};

const AXIS = 44;

const HATCH = (color: string): string => `repeating-linear-gradient(135deg, ${color} 0 1.5px, transparent 1.5px 6px)`;
const DOTS = (color: string): string => `radial-gradient(${color} 1px, transparent 1.4px) 0 0 / 6px 6px`;
const STRIPES = (color: string): string => `repeating-linear-gradient(90deg, ${color} 0 1.5px, transparent 1.5px 5px)`;

/**
 * A trend against a permit limit. Periods above the limit are hatched, periods without valid
 * data are dotted and substituted periods are striped, each named in the legend, so the three
 * read without colour. A cursor marks the step the rest of the screen is showing.
 */
export function LimitTrend({ label, values, labels, unit, limit = null, limitLabel = 'Limit', above = [], gaps = [], cursor, decimals = 0, height = 150, labelEvery = 6, className }: LimitTrendProps) {
  const count = values.length;
  const known = values.filter((value): value is number => value !== null);
  const top = Math.max(1e-9, ...known, limit ?? 0) * 1.12;
  const ticks = niceTicks(top, 3);
  const max = ticks[ticks.length - 1] ?? top;
  const tickDecimals = max < 10 ? Math.max(decimals, 1) : decimals;
  const x = (index: number): number => index + 0.5;
  const path = values
    .map((value, index) => (value === null ? '' : `${index === 0 || values[index - 1] === null ? 'M' : 'L'}${x(index)},${max - value}`))
    .filter(Boolean)
    .join(' ');
  const span = (run: TrendRun) => ({ left: `${(run.from / count) * 100}%`, width: `${((run.to - run.from + 1) / count) * 100}%` });
  const cursorValue = cursor === undefined ? null : (values[cursor] ?? null);
  const hasSubstitute = gaps.some((gap) => gap.substituted);
  const hasGap = gaps.some((gap) => !gap.substituted);
  const summary = `${label}. ${above.length === 0 ? 'No period above the limit' : `${above.length} ${above.length === 1 ? 'period' : 'periods'} above the limit`}${gaps.length > 0 ? `, ${gaps.length} without valid data` : ''}.`;

  return (
    <figure aria-label={summary} className={cx('flex min-w-0 flex-col gap-1.5', className)}>
      <div className="relative" style={{ height }}>
        {ticks.map((tick) => (
          <div key={tick} className="absolute inset-x-0 flex items-center" style={{ bottom: `${(tick / max) * 100}%`, height: 0 }}>
            <span className="shrink-0 pr-2 text-right text-xs text-(--kit-text-3) tabular-nums" style={{ width: AXIS }}>
              {formatNumber(tick, tickDecimals)}
            </span>
            <span className="h-px flex-1 bg-(--kit-rule)" style={{ opacity: tick === 0 ? 1 : 0.45 }} />
          </div>
        ))}
        <div className="absolute inset-y-0 right-0" style={{ left: AXIS }}>
          {above.map((run) => (
            <span key={`above-${run.from}`} data-run="above" className="absolute inset-y-0 border-x border-(--kit-line-critical)" style={{ ...span(run), background: HATCH(toneLine('critical')), opacity: 0.55 }} />
          ))}
          {gaps.map((gap) => (
            <span
              key={`gap-${gap.from}`}
              data-run={gap.substituted ? 'substituted' : 'gap'}
              title={`${gap.reason}${gap.substituted ? ', substituted' : ''}`}
              className="absolute inset-y-0 border-x border-dashed border-(--kit-rule-strong)"
              style={{ ...span(gap), background: gap.substituted ? STRIPES('var(--kit-rule)') : DOTS('var(--kit-text-3)') }}
            />
          ))}
          {limit !== null ? (
            <span className="absolute inset-x-0 border-t-2 border-dashed border-(--kit-line-critical)" style={{ bottom: `${(limit / max) * 100}%` }}>
              <span className="absolute right-0 bottom-0.5 bg-(--kit-halo) px-1 text-xs font-medium text-(--kit-text) tabular-nums">
                {limitLabel} {formatNumber(limit, tickDecimals)}
              </span>
            </span>
          ) : null}
          <svg aria-hidden="true" viewBox={`0 0 ${count} ${max}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
            <path d={path} fill="none" stroke="var(--kit-ink)" strokeWidth={1.75} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
          {cursor !== undefined ? (
            <span className="absolute inset-y-0 border-l border-(--kit-ink)" style={{ left: `${(x(cursor) / count) * 100}%` }}>
              {cursorValue !== null ? <span className="absolute -left-[4.5px] size-2 border border-(--kit-ink) bg-(--kit-halo)" style={{ bottom: `calc(${(cursorValue / max) * 100}% - 4px)` }} /> : null}
            </span>
          ) : null}
        </div>
      </div>
      <div aria-hidden="true" className="relative h-4 text-xs text-(--kit-text-3) tabular-nums" style={{ marginLeft: AXIS }}>
        {labels.map((text, index) =>
          index % labelEvery === 0 ? (
            <span key={text + index} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${(x(index) / count) * 100}%` }}>
              {text}
            </span>
          ) : null,
        )}
      </div>
      <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-(--kit-text-2)" style={{ paddingLeft: AXIS }}>
        <span>{unit}</span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-3 w-4 border border-(--kit-line-critical)" style={{ background: HATCH(toneLine('critical')) }} />
          Above limit
        </span>
        {hasGap ? (
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-4 border border-dashed border-(--kit-rule-strong)" style={{ background: DOTS('var(--kit-text-3)') }} />
            No valid data
          </span>
        ) : null}
        {hasSubstitute ? (
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-4 border border-dashed border-(--kit-rule-strong)" style={{ background: STRIPES('var(--kit-rule)') }} />
            Substituted
          </span>
        ) : null}
      </figcaption>
    </figure>
  );
}
