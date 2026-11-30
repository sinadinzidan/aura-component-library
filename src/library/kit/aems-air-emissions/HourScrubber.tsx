import { IconAlertTriangle } from '@cognite/aura/icons';
import type { KeyboardEvent, PointerEvent } from 'react';

import { cx, toneLine } from '../tones';

type HourScrubberProps = {
  /** Name of the slider: "Hour shown". */
  label: string;
  /** One label per step: "14:00". */
  labels: readonly string[];
  /** Index of the step that is showing. */
  value: number;
  onChange: (index: number) => void;
  /** Steps that carry an event, hatched and marked with an icon. */
  marks?: readonly number[];
  /** What a mark means, for the value text and the caption: "exceedance". */
  markLabel?: string;
  /** Show every nth label under the track. */
  labelEvery?: number;
  className?: string;
};

/**
 * A time bar of equal steps that is one slider: click or drag to scrub, or use the arrow keys,
 * Page Up, Page Down, Home and End. Steps with an event are hatched and carry a warning icon.
 */
export function HourScrubber({ label, labels, value, onChange, marks = [], markLabel = 'event', labelEvery = 3, className }: HourScrubberProps) {
  const count = labels.length;
  const move = (index: number): void => {
    const next = Math.min(count - 1, Math.max(0, index));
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
  const columns = { gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` };

  return (
    <div className={cx('flex min-w-0 flex-col gap-1', className)}>
      <div className="relative h-8">
        <div aria-hidden="true" className="absolute inset-0 grid border border-(--kit-ink)" style={columns}>
          {labels.map((text, index) => {
            const marked = marks.includes(index);
            const current = index === value;
            return (
              <span
                key={text + index}
                data-step={index}
                data-marked={marked ? 'true' : undefined}
                className={cx('relative flex items-center justify-center border-l border-(--kit-rule) first:border-l-0', current && 'bg-(--kit-ink) text-(--kit-halo)')}
                style={marked && !current ? { background: `repeating-linear-gradient(135deg, ${toneLine('critical')} 0 1.5px, transparent 1.5px 5px)` } : undefined}
              >
                {marked ? <IconAlertTriangle className={cx('size-3.5', current ? '' : 'bg-(--kit-halo) text-(--kit-line-critical)')} /> : null}
              </span>
            );
          })}
        </div>
        <div
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={count - 1}
          aria-valuenow={value}
          aria-valuetext={`${labels[value] ?? ''}${marks.includes(value) ? `, ${markLabel}` : ''}`}
          aria-orientation="horizontal"
          onKeyDown={onKeyDown}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture?.(event.pointerId);
            scrub(event);
          }}
          onPointerMove={(event) => {
            if (event.buttons === 1) scrub(event);
          }}
          className="absolute inset-0 cursor-ew-resize touch-none outline-none focus-visible:ring-2 focus-visible:ring-(--kit-ink) focus-visible:ring-offset-2"
        />
      </div>
      <div aria-hidden="true" className="grid text-center text-xs tabular-nums" style={columns}>
        {labels.map((text, index) => (
          <span key={text + index} className={cx('whitespace-nowrap', index === value ? 'font-semibold text-(--kit-text)' : 'text-(--kit-text-3)')}>
            {index === value || (index % labelEvery === 0 && Math.abs(index - value) > 1) ? text.slice(0, 2) : ''}
          </span>
        ))}
      </div>
    </div>
  );
}
