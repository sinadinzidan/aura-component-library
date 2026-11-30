import { IconAlertOctagon, IconAlertTriangle, IconBolt, IconCircleCheck, IconCircleMinus } from '@cognite/aura/icons';
import { useId } from 'react';
import type { ReactNode } from 'react';

import { cx, formatNumber, toneLine, type StatusTone, type Tone } from '../tones';

export type FlowNode = {
  id: string;
  /** Sources sit left of the bus, loads right of it. */
  side: 'source' | 'load';
  label: string;
  icon?: ReactNode;
  /** Size of the flow on the node's line, MW. */
  mw: number;
  /** `in` flows into the bus, `out` away from it; a battery charging is a source flowing `out`. */
  direction: 'in' | 'out' | 'none';
  /** The state as a word: "Running", "Standby", "Shed". */
  state: string;
  tone: StatusTone;
  /** Beside the state: "83 % of 32 MW", "62 % charged". */
  caption: string;
  /** 0–1 fill of the bar under the figure. */
  level: number;
  /** Colour of the node's line. */
  family: Tone;
};

export type FlowBus = {
  label: string;
  /** Second line above the bus: voltage, frequency. */
  caption?: string;
  tone?: StatusTone;
  /** Shown under the bus when it is not balanced: "Unserved 12.4 MW". */
  alarm?: string;
};

type PowerFlowProps = {
  /** What the diagram shows, for assistive technology. */
  label: string;
  nodes: readonly FlowNode[];
  bus: FlowBus;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** Move dashes along the lines in the direction of flow. Off unless asked for. */
  animate?: boolean;
  /** Drawing size in px. Text keeps its size; the lines take the room between the columns. */
  width?: number;
  height?: number;
  nodeWidth?: number;
  nodeHeight?: number;
  className?: string;
};

const STATE_ICON: Record<StatusTone, ReactNode> = {
  success: <IconCircleCheck />,
  warning: <IconAlertTriangle />,
  critical: <IconAlertOctagon />,
  info: <IconBolt />,
  neutral: <IconCircleMinus />,
};

/** Thickest single line and tallest stack on the bus, px. */
const MAX_LINE = 62;
const MAX_STACK = 230;
const STACK_GAP = 3;

type Placed = { node: FlowNode; top: number; thickness: number; slot: number };

function column(nodes: readonly FlowNode[], height: number, nodeHeight: number): { node: FlowNode; top: number }[] {
  const gap = nodes.length > 1 ? Math.min(36, (height - nodes.length * nodeHeight) / (nodes.length - 1)) : 0;
  const used = nodes.length * nodeHeight + (nodes.length - 1) * gap;
  const start = (height - used) / 2;
  return nodes.map((node, index) => ({ node, top: start + index * (nodeHeight + gap) }));
}

function stack(placed: readonly { node: FlowNode; top: number }[], scale: number, centre: number): Placed[] {
  const flowing = placed.filter((item) => item.node.mw > 0.05);
  const total = flowing.reduce((sum, item) => sum + item.node.mw * scale, 0) + Math.max(0, flowing.length - 1) * STACK_GAP;
  let cursor = centre - total / 2;
  return placed.map((item) => {
    const thickness = item.node.mw > 0.05 ? Math.max(2, item.node.mw * scale) : 0;
    const slot = cursor + thickness / 2;
    if (thickness > 0) cursor += thickness + STACK_GAP;
    return { ...item, thickness, slot };
  });
}

/** A band between (x0, y0) and (x1, y1), `thickness` px tall, leaving and arriving horizontally. */
function ribbon(x0: number, y0: number, x1: number, y1: number, thickness: number): string {
  const mid = (x0 + x1) / 2;
  const half = thickness / 2;
  return `M${x0},${y0 - half} C${mid},${y0 - half} ${mid},${y1 - half} ${x1},${y1 - half} L${x1},${y1 + half} C${mid},${y1 + half} ${mid},${y0 + half} ${x0},${y0 + half} Z`;
}

function centreLine(x0: number, y0: number, x1: number, y1: number): string {
  const mid = (x0 + x1) / 2;
  return `M${x0},${y0} C${mid},${y0} ${mid},${y1} ${x1},${y1}`;
}

/** Point and heading on the centre line at `t` (0 at the start, 1 at the end). */
function along(x0: number, y0: number, x1: number, y1: number, t: number): { x: number; y: number; angle: number } {
  const mid = (x0 + x1) / 2;
  const u = 1 - t;
  const x = u ** 3 * x0 + 3 * u * u * t * mid + 3 * u * t * t * mid + t ** 3 * x1;
  const y = u ** 3 * y0 + 3 * u * u * t * y0 + 3 * u * t * t * y1 + t ** 3 * y1;
  const dx = 3 * u * u * (mid - x0) + 3 * t * t * (x1 - mid);
  const dy = 6 * u * t * (y1 - y0);
  return { x, y, angle: (Math.atan2(dy, dx) * 180) / Math.PI };
}

/**
 * A power-flow diagram: sources on the left, loads on the right, one bus between them. Every
 * line is as thick as the megawatts it carries and labelled with them, an arrow shows which way
 * the power runs, and each node is a button that says its figure and its state in words.
 */
export function PowerFlow({ label, nodes, bus, selectedId, onSelect, animate = false, width = 796, height = 500, nodeWidth = 224, nodeHeight = 74, className }: PowerFlowProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const sources = column(nodes.filter((node) => node.side === 'source'), height, nodeHeight);
  const loads = column(nodes.filter((node) => node.side === 'load'), height, nodeHeight);
  const total = (items: readonly { node: FlowNode }[]): number => items.reduce((sum, item) => sum + item.node.mw, 0);
  const largest = Math.max(1, ...nodes.map((node) => node.mw));
  const scale = Math.min(MAX_LINE / largest, MAX_STACK / Math.max(1, total(sources), total(loads)));
  const centreY = height / 2;
  const centreX = width / 2;
  const busHalf = 9;
  const left = stack(sources, scale, centreY);
  const right = stack(loads, scale, centreY);
  const extent = (items: readonly Placed[]): number => items.reduce((sum, item) => sum + item.thickness, 0) + Math.max(0, items.filter((item) => item.thickness > 0).length - 1) * STACK_GAP;
  const busHeight = Math.max(extent(left), extent(right), 48) + 36;
  const busTone = bus.tone ?? 'neutral';

  const lines = [
    ...left.map((item) => ({ ...item, x0: nodeWidth, x1: centreX - busHalf, forward: item.node.direction !== 'out' })),
    ...right.map((item) => ({ ...item, x0: width - nodeWidth, x1: centreX + busHalf, forward: false })),
  ].map((item) => ({ ...item, y0: item.top + nodeHeight / 2, y1: item.thickness > 0 ? item.slot : centreY }));

  return (
    <div role="group" aria-label={label} className={cx('relative shrink-0', className)} style={{ width, height }}>
      <svg aria-hidden="true" width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="absolute inset-0 overflow-visible">
        <defs>
          {lines.map((line) => {
            const color = toneLine(line.node.family);
            const atNode = line.node.side === 'source' ? '0%' : '100%';
            const atBus = line.node.side === 'source' ? '100%' : '0%';
            return (
              <linearGradient key={line.node.id} id={`${uid}-${line.node.id}`} x1="0%" x2="100%" y1="0%" y2="0%">
                <stop offset={atNode} stopColor={color} stopOpacity={0.82} />
                <stop offset={atBus} stopColor={color} stopOpacity={0.34} />
              </linearGradient>
            );
          })}
        </defs>
        {lines.map((line) => {
          const { node, x0, y0, x1, y1, thickness } = line;
          const selected = node.id === selectedId;
          if (thickness === 0) {
            return <path key={node.id} d={centreLine(x0, y0, x1, y1)} fill="none" stroke="var(--kit-rule-strong)" strokeWidth={1.5} strokeDasharray="3 6" strokeLinecap="round" />;
          }
          // Lines are drawn from the node to the bus. Power runs that way for a source that feeds
          // the bus, and the other way for a load, a charging battery or an exporting grid tie.
          const towardsBus = line.forward;
          const arrows = [0.4, 0.6].map((t) => along(x0, y0, x1, y1, t));
          const inside = thickness >= 22;
          const outwards = node.side === 'source' ? 1 : -1;
          return (
            <g key={node.id} data-flow={node.id} data-direction={node.direction}>
              <path d={ribbon(x0, y0, x1, y1, thickness)} fill={`url(#${uid}-${node.id})`} stroke={toneLine(node.family)} strokeOpacity={selected ? 0.95 : 0.4} strokeWidth={selected ? 1.5 : 1} />
              {arrows.map((arrow, index) => (
                <path
                  key={index}
                  d="M-4,-5 L2,0 L-4,5"
                  transform={`translate(${arrow.x},${arrow.y}) rotate(${arrow.angle + (towardsBus ? 0 : 180)})`}
                  fill="none"
                  stroke="var(--kit-text)"
                  strokeOpacity={0.92}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}
              {animate ? (
                <path d={centreLine(x0, y0, x1, y1)} fill="none" stroke="var(--kit-text)" strokeOpacity={0.55} strokeWidth={Math.min(3, thickness)} strokeDasharray="2 16" strokeLinecap="round">
                  <animate attributeName="stroke-dashoffset" from={towardsBus ? 18 : 0} to={towardsBus ? 0 : 18} dur="0.9s" repeatCount="indefinite" />
                </path>
              ) : null}
              <text
                x={x0 + outwards * 12}
                y={inside ? y0 + 4.5 : y0 - thickness / 2 - 6}
                textAnchor={node.side === 'source' ? 'start' : 'end'}
                fontSize={13}
                fontWeight={600}
                fill="var(--kit-text)"
                stroke="var(--kit-halo)"
                strokeWidth={3}
                strokeOpacity={0.7}
                paintOrder="stroke"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {formatNumber(node.mw, 1)} MW
              </text>
            </g>
          );
        })}
        <rect
          x={centreX - busHalf}
          y={centreY - busHeight / 2}
          width={busHalf * 2}
          height={busHeight}
          rx={busHalf}
          fill={busTone === 'neutral' || busTone === 'success' ? 'var(--kit-text)' : toneLine(busTone)}
          fillOpacity={0.92}
          style={{ filter: `drop-shadow(0 0 10px ${busTone === 'neutral' || busTone === 'success' ? 'var(--kit-line-accent)' : toneLine(busTone)})` }}
        />
      </svg>

      <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 rounded-lg bg-(--kit-halo)/60 px-2 py-0.5 text-center whitespace-nowrap" style={{ bottom: centreY + busHeight / 2 + 8 }}>
        <p className="text-sm font-semibold">{bus.label}</p>
        {bus.caption ? <p className="text-xs text-(--kit-text-2) tabular-nums">{bus.caption}</p> : null}
      </div>
      {bus.alarm ? (
        <p
          data-tone={busTone}
          className="absolute left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-(--t-line) bg-(--kit-halo) px-3 py-1 text-sm font-semibold whitespace-nowrap text-(--t-ink) [&>svg]:size-4"
          style={{ top: centreY + busHeight / 2 + 10 }}
        >
          <IconAlertOctagon aria-hidden="true" />
          {bus.alarm}
        </p>
      ) : null}

      {[...sources, ...loads].map(({ node, top }) => {
        const selected = node.id === selectedId;
        const flow = node.direction === 'none' ? 'no flow' : node.side === 'load' ? 'from the bus' : node.direction === 'in' ? 'into the bus' : 'from the bus';
        return (
          <button
            key={node.id}
            type="button"
            aria-pressed={selected}
            aria-label={`${node.label}: ${formatNumber(node.mw, 1)} MW ${flow}, ${node.state}`}
            data-node={node.id}
            onClick={() => onSelect?.(node.id)}
            className={cx(
              'absolute flex cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border px-3 pt-2 pb-2.5 text-left backdrop-blur-xl transition-colors outline-none focus-visible:ring-2 focus-visible:ring-(--kit-text)',
              selected ? 'border-(--kit-text) bg-(--kit-rule)' : 'border-(--kit-rule) bg-(--kit-surface) hover:border-(--kit-rule-strong)',
            )}
            style={{ top, width: nodeWidth, height: nodeHeight, ...(node.side === 'source' ? { left: 0 } : { right: 0 }) }}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 text-sm font-semibold whitespace-nowrap">
                <span aria-hidden="true" className="flex [&>svg]:size-4" style={{ color: toneLine(node.family) }}>
                  {node.icon}
                </span>
                {node.label}
              </span>
              <span className="text-xl leading-6 font-semibold tracking-tight whitespace-nowrap tabular-nums">
                {formatNumber(node.mw, 1)}
                <span className="ml-1 text-xs font-medium tracking-normal text-(--kit-text-2)">MW</span>
              </span>
            </span>
            <span className="flex items-center justify-between gap-2 text-xs">
              <span data-tone={node.tone} className="flex items-center gap-1 font-medium whitespace-nowrap text-(--t-ink) [&>svg]:size-3.5">
                <span aria-hidden="true" className="flex [&>svg]:size-3.5">
                  {STATE_ICON[node.tone]}
                </span>
                {node.state}
              </span>
              <span className="whitespace-nowrap text-(--kit-text-2) tabular-nums">{node.caption}</span>
            </span>
            <span aria-hidden="true" className="block h-1 overflow-hidden rounded-full bg-(--kit-track)">
              <span className="block h-full rounded-full" style={{ width: `${Math.min(1, Math.max(0, node.level)) * 100}%`, background: toneLine(node.family) }} />
            </span>
          </button>
        );
      })}
    </div>
  );
}
