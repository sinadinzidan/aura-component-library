import { IconAlertTriangle } from '@cognite/aura/icons';
import type { KeyboardEvent, PointerEvent } from 'react';

import { Legend } from '../Legend';
import { cx, formatNumber, niceTicks, toneLine, type Tone } from '../tones';

export type TimelineSeries = { id: string; label: string; tone: Tone };

export type TimelineHour = {
  /** Name of the step on the axis and in the slider's value text: "14:00". */
  label: string;
  /** Stacked value per series id. */
  values: Readonly<Record<string, number>>;
  /** The line drawn over the stack, for example demand. */
  line: number;
  /** Words for a problem in this step, shown as a marker over its column: "4.2 MW unserved". */
  alarm?: string;
};

type DispatchTimelineProps = {
  /** What the timeline shows, in words; also the name of the slider. */
  label: string;
  series: readonly TimelineSeries[];
  hours: readonly TimelineHour[];
  /** Name of the line in the legend: "Demand". */
  lineLabel: string;
  /** Index of the step that is showing. */
  value: number;
  /** Index of the live step: steps after it are forecast and drawn lighter. */
  now: number;
  onChange: (index: number) => void;
  unit?: string;
  /** Plot height in px. */
  height?: number;
  /** Show every nth label on the axis. */
  labelEvery?: number;
  className?: string;
};

const AXIS = 40;

/**
 * A dispatch timeline: one stacked column per hour, a stepped line over them, a marker at the
 * live hour and lighter columns for the forecast after it. The whole plot is one slider: click
 * or drag to scrub, or use the arrow keys, Page Up, Page Down, Home and End.
 */
export function DispatchTimeline({ label, series, hours, lineLabel, value, now, onChange, unit = 'MW', height = 120, labelEvery = 2, className }: DispatchTimelineProps) {
  const count = hours.length;
  const top = Math.max(1, ...hours.map((hour) => Math.max(hour.line, series.reduce((sum, item) => sum + (hour.values[item.id] ?? 0), 0))));
  const ticks = niceTicks(top, 3);
  const max = ticks[ticks.length - 1] ?? top;
  const clampIndex = (index: number): number => Math.min(count - 1, Math.max(0, index));
  const move = (index: number): void => {
    const next = clampIndex(index);
    if (next !== value) onChange(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const steps: Record<string, number> = { ArrowLeft: value - 1, ArrowDown: value - 1, ArrowRight: value + 1, ArrowUp: value + 1, PageDown: value - 6, PageUp: value + 6, Home: 0, End: count - 1 };
    const next = steps[event.key];
    if (next === undefined) return;
    event.preventDefault();
    move(next);
  };

  const scrub = (event: PointerEvent<HTMLDivElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    move(Math.floor(((event.clientX - box.left) / box.width) * count));
  };

  const linePath = hours.map((hour, index) => `${index === 0 ? 'M' : 'L'}${index},${max - hour.line} L${index + 1},${max - hour.line}`).join(' ');
  const current = hours[clampIndex(value)];
  const kind = value < now ? 'recorded' : value === now ? 'now' : 'forecast';
  const columns = { gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` };

  return (
    <div className={cx('flex min-w-0 flex-col gap-2', className)}>
      <div className="relative" style={{ height }}>
        {ticks.map((tick) => (
          <div key={tick} className="absolute inset-x-0 flex items-center" style={{ bottom: `${(tick / max) * 100}%`, height: 0 }}>
            <span className="shrink-0 pr-2 text-right text-xs text-(--kit-text-3) tabular-nums" style={{ width: AXIS }}>
              {formatNumber(tick)}
            </span>
            <span className="h-px flex-1 bg-(--kit-rule)" />
          </div>
        ))}
        <div className="absolute inset-y-0 right-0 grid" style={{ left: AXIS, ...columns }}>
          {hours.map((hour, index) => (
            <div key={hour.label} data-hour={index} className={cx('relative flex flex-col-reverse px-[3px]', index === value && 'rounded-md bg-(--kit-rule) ring-1 ring-(--kit-text)')} style={{ opacity: index > now && index !== value ? 0.5 : 1 }}>
              {series.map((item) => {
                const amount = hour.values[item.id] ?? 0;
                return amount > 0 ? <span key={item.id} className="block w-full first:rounded-b-sm" style={{ height: `${(amount / max) * 100}%`, background: toneLine(item.tone) }} /> : null;
              })}
              {hour.alarm ? (
                <span title={hour.alarm} data-tone="critical" className="absolute inset-x-0 -top-1 flex justify-center text-(--t-ink) [&>svg]:size-4">
                  <IconAlertTriangle aria-label={`${hour.label}: ${hour.alarm}`} />
                </span>
              ) : null}
            </div>
          ))}
        </div>
        <svg aria-hidden="true" viewBox={`0 0 ${count} ${max}`} preserveAspectRatio="none" className="pointer-events-none absolute inset-y-0 right-0 h-full overflow-visible" style={{ left: AXIS, width: `calc(100% - ${AXIS}px)` }}>
          <path d={linePath} fill="none" stroke="var(--kit-line-neutral)" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0" style={{ left: AXIS }}>
          <span className="absolute -top-1 -bottom-1 border-l border-dashed border-(--kit-text)" style={{ left: `${((now + 1) / count) * 100}%` }} />
        </div>
        <div
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={count - 1}
          aria-valuenow={value}
          aria-valuetext={`${current.label}, ${kind}`}
          aria-orientation="horizontal"
          onKeyDown={onKeyDown}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture?.(event.pointerId);
            scrub(event);
          }}
          onPointerMove={(event) => {
            if (event.buttons === 1) scrub(event);
          }}
          className="absolute inset-y-0 right-0 cursor-ew-resize touch-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-(--kit-text)"
          style={{ left: AXIS }}
        />
      </div>
      <div aria-hidden="true" className="grid text-center text-xs tabular-nums" style={{ marginLeft: AXIS, ...columns }}>
        {hours.map((hour, index) => (
          <span key={hour.label} className={cx('whitespace-nowrap', index === value ? 'font-semibold text-(--kit-text)' : 'text-(--kit-text-3)')}>
            {index === value || (index % labelEvery === 0 && Math.abs(index - value) > 1) ? hour.label.slice(0, 2) : ''}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1" style={{ paddingLeft: AXIS }}>
        <Legend items={[...series.map((item) => ({ label: item.label, tone: item.tone })), { label: `${lineLabel}, ${unit}`, tone: 'neutral', mark: 'line' }]} />
        <p className="text-xs text-(--kit-text-2)">Recorded up to the dashed line, forecast after it</p>
      </div>
    </div>
  );
}
