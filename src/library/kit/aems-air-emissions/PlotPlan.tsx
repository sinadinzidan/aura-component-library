import { IconAlertOctagon, IconAlertTriangle, IconCircleCheck, IconCircleMinus } from '@cognite/aura/icons';
import { useId } from 'react';
import type { ReactNode } from 'react';

import { cx, toneLine, type StatusTone } from '../tones';

export type PlumeIntensity = 'none' | 'trace' | 'low' | 'moderate' | 'high';

/** A process area on the plan: a rectangle from its south-west corner, or a round tank. */
export type PlanArea = { id: string; label?: string; x: number; y: number; width?: number; height?: number; radius?: number };

/** A line on the plan: the fence, the shore or a road. Coordinates in metres. */
export type PlanLine = { id: string; kind: 'fence' | 'shore' | 'road'; points: readonly (readonly [number, number])[]; label?: string };

export type PlanPoint = {
  id: string;
  /** Short name on the chip: "GT-1". */
  label: string;
  /** Full name for assistive technology. */
  name: string;
  symbol: 'stack' | 'flare' | 'vent';
  /** Position in metres from the plan origin; north is up. */
  x: number;
  y: number;
  /** The figure on the chip, with its unit. */
  value: string;
  state: string;
  tone: StatusTone;
  /** Which side of the symbol the chip sits on. */
  side?: 'left' | 'right' | 'top' | 'bottom';
  plume: { bearing: number; length: number; spread: number; intensity: PlumeIntensity };
};

export type PlanMarker = {
  id: string;
  kind: 'station' | 'receptor';
  label: string;
  x: number;
  y: number;
  value: string;
  state: string;
  tone: StatusTone;
  side?: 'left' | 'right' | 'top' | 'bottom';
  /** For a place beyond the sheet: how far it really is, shown with an arrow. */
  beyond?: string;
};

export type PlanWind = { dir: number; speed: number; stability: string };

type PlotPlanProps = {
  /** What the plan shows, for assistive technology. */
  label: string;
  /** Sheet size in px, px per metre, and where the plan origin sits on the sheet. */
  width: number;
  height: number;
  scale: number;
  origin: readonly [number, number];
  areas?: readonly PlanArea[];
  lines?: readonly PlanLine[];
  points: readonly PlanPoint[];
  markers?: readonly PlanMarker[];
  wind: PlanWind;
  /** Hours the wind blew from each of eight sectors, north first, clockwise. */
  rose?: readonly number[];
  /** Centre of the wind rose and left end of the scale bar, in px on the sheet. */
  rosePosition?: readonly [number, number];
  scalePosition?: readonly [number, number];
  /** Length of the scale bar in metres. */
  scaleBar?: number;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** Let dashes drift along the plume axes. Off unless asked for. */
  animate?: boolean;
  className?: string;
};

const STATE_ICON: Record<StatusTone, ReactNode> = {
  success: <IconCircleCheck />,
  warning: <IconAlertTriangle />,
  critical: <IconAlertOctagon />,
  info: <IconCircleCheck />,
  neutral: <IconCircleMinus />,
};

export const PLUME_WORDS: Record<Exclude<PlumeIntensity, 'none'>, string> = { trace: 'Trace', low: 'Low', moderate: 'Moderate', high: 'High' };

/** The hatch of one plume intensity: more ink per area the more is released. */
function PlumePattern({ id, intensity, color }: { id: string; intensity: PlumeIntensity; color: string }) {
  if (intensity === 'trace') {
    return (
      <pattern id={id} width={9} height={9} patternUnits="userSpaceOnUse">
        <circle cx={2} cy={2} r={0.9} fill={color} />
      </pattern>
    );
  }
  const step = intensity === 'low' ? 9 : 5;
  return (
    <pattern id={id} width={step} height={step} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1={0} y1={0} x2={0} y2={step} stroke={color} strokeWidth={intensity === 'low' ? 1 : 1.3} />
      {intensity === 'high' ? <line x1={0} y1={0} x2={step} y2={0} stroke={color} strokeWidth={1.3} /> : null}
    </pattern>
  );
}

/**
 * The legend of plume intensity: every class has its own hatch and its word, so the classes read
 * without colour.
 */
export function PlumeLegend({ className }: { className?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const classes = ['trace', 'low', 'moderate', 'high'] as const;
  return (
    <ul aria-label="Plume intensity by emission rate" className={cx('flex flex-wrap items-center gap-x-4 gap-y-1 text-xs', className)}>
      {classes.map((intensity) => (
        <li key={intensity} className="flex items-center gap-1.5">
          <svg aria-hidden="true" width={26} height={14} className="shrink-0">
            <defs>
              <PlumePattern id={`${uid}-${intensity}`} intensity={intensity} color="var(--kit-ink)" />
            </defs>
            <rect x={0.5} y={0.5} width={25} height={13} fill={`url(#${uid}-${intensity})`} stroke="var(--kit-ink)" strokeDasharray={intensity === 'trace' ? '3 2' : undefined} />
          </svg>
          {PLUME_WORDS[intensity]}
        </li>
      ))}
    </ul>
  );
}

const CHIP_SHIFT: Record<NonNullable<PlanPoint['side']>, string> = {
  right: 'translate(12px, -50%)',
  left: 'translate(calc(-100% - 12px), -50%)',
  top: 'translate(-50%, calc(-100% - 12px))',
  bottom: 'translate(-50%, 12px)',
};

const SECTORS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

/** The compass sector a bearing falls in: 251° is "W". */
export function compassSector(bearing: number): string {
  return SECTORS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];
}

/**
 * A site plot plan as a drawing: process areas, fence and shore, every emission point with a
 * plume blown downwind, monitoring stations and receptors with their readings, a wind rose and a
 * scale bar. Plume length and width follow wind and stability; the hatch follows emission rate.
 * Points are buttons that say their figure and state in words.
 */
export function PlotPlan({ label, width, height, scale, origin, areas = [], lines = [], points, markers = [], wind, rose = [], rosePosition = [70, 80], scalePosition, scaleBar = 200, selectedId, onSelect, animate = false, className }: PlotPlanProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const px = (x: number): number => origin[0] + x * scale;
  const py = (y: number): number => origin[1] - y * scale;
  const inside = (x: number, y: number): readonly [number, number] => [Math.min(width - 16, Math.max(16, px(x))), Math.min(height - 16, Math.max(16, py(y)))];
  const longest = Math.max(1, ...rose);
  const selected = points.find((point) => point.id === selectedId);
  const barAt = scalePosition ?? [rosePosition[0] - 40, rosePosition[1] + 104];
  const downwind = (wind.dir + 180) % 360;

  return (
    <div role="group" aria-label={label} className={cx('relative shrink-0 overflow-hidden', className)} style={{ width, height }}>
      <svg aria-hidden="true" width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="absolute inset-0">
        <defs>
          {points.map((point) => (
            <PlumePattern key={point.id} id={`${uid}-${point.id}`} intensity={point.plume.intensity} color={point.tone === 'critical' || point.tone === 'warning' ? toneLine(point.tone) : 'var(--kit-ink)'} />
          ))}
        </defs>

        {lines.map((line) => {
          const d = `M${line.points.map(([x, y]) => `${px(x)},${py(y)}`).join(' L')}${line.kind === 'fence' ? ' Z' : ''}`;
          const [fx, fy] = line.points[0];
          return (
            <g key={line.id}>
              <path d={d} fill="none" stroke="var(--kit-ink)" strokeOpacity={line.kind === 'road' ? 0.35 : 0.7} strokeWidth={line.kind === 'shore' ? 1.5 : 1} strokeDasharray={line.kind === 'fence' ? '10 4 2 4' : line.kind === 'road' ? '2 5' : undefined} />
              {line.label ? (
                <text x={px(fx) + 6} y={py(fy) - 6} fontSize={12} fill="var(--kit-text-3)">
                  {line.label}
                </text>
              ) : null}
            </g>
          );
        })}

        {areas.map((area) =>
          area.radius ? (
            <g key={area.id}>
              <circle cx={px(area.x)} cy={py(area.y)} r={area.radius * scale} fill="none" stroke="var(--kit-ink)" strokeOpacity={0.55} />
              <path d={`M${px(area.x) - 3},${py(area.y)} h6 M${px(area.x)},${py(area.y) - 3} v6`} stroke="var(--kit-ink)" strokeOpacity={0.55} />
            </g>
          ) : (
            <g key={area.id}>
              <rect x={px(area.x)} y={py(area.y + (area.height ?? 0))} width={(area.width ?? 0) * scale} height={(area.height ?? 0) * scale} fill="var(--kit-ink)" fillOpacity={0.035} stroke="var(--kit-ink)" strokeOpacity={0.55} />
              {area.label ? (
                <text x={px(area.x) + 6} y={py(area.y + (area.height ?? 0)) + 15} fontSize={12} fill="var(--kit-text-3)">
                  {area.label}
                </text>
              ) : null}
            </g>
          ),
        )}

        {points.map((point) => {
          const { plume } = point;
          if (plume.intensity === 'none') return null;
          const reach = plume.length * scale;
          const half = Math.tan((plume.spread * Math.PI) / 180) * reach;
          const color = point.tone === 'critical' || point.tone === 'warning' ? toneLine(point.tone) : 'var(--kit-ink)';
          const isSelected = point.id === selectedId;
          return (
            <g key={point.id} data-plume={point.id} data-intensity={plume.intensity} transform={`translate(${px(point.x)},${py(point.y)}) rotate(${plume.bearing - 90})`}>
              <path
                d={`M0,-2 L${reach},${-half} Q${reach + half * 0.7},0 ${reach},${half} L0,2 Z`}
                fill={`url(#${uid}-${point.id})`}
                stroke={color}
                strokeWidth={isSelected ? 1.75 : 1}
                strokeOpacity={isSelected ? 1 : 0.7}
                strokeDasharray={plume.intensity === 'trace' ? '4 3' : undefined}
              />
              {animate ? (
                <line x1={0} y1={0} x2={reach} y2={0} stroke={color} strokeWidth={1.5} strokeDasharray="3 13" strokeLinecap="round">
                  <animate attributeName="stroke-dashoffset" from={16} to={0} dur="1.4s" repeatCount="indefinite" />
                </line>
              ) : null}
            </g>
          );
        })}

        {selected && selected.plume.intensity !== 'none' ? (
          <g transform={`translate(${px(selected.x)},${py(selected.y)}) rotate(${selected.plume.bearing - 90})`}>
            <line x1={0} y1={0} x2={selected.plume.length * scale + 14} y2={0} stroke="var(--kit-ink)" strokeDasharray="8 3 2 3" />
            <path d={`M${selected.plume.length * scale},-5 v10`} stroke="var(--kit-ink)" />
          </g>
        ) : null}

        {points.map((point) => {
          const x = px(point.x);
          const y = py(point.y);
          const color = point.tone === 'critical' || point.tone === 'warning' ? toneLine(point.tone) : 'var(--kit-ink)';
          const ring = point.id === selectedId ? <circle cx={x} cy={y} r={11} fill="none" stroke="var(--kit-ink)" strokeWidth={1.5} /> : null;
          if (point.symbol === 'flare') {
            return (
              <g key={point.id}>
                {ring}
                <path d={`M${x},${y - 7} L${x + 6},${y + 5} L${x - 6},${y + 5} Z`} fill="var(--kit-halo)" stroke={color} strokeWidth={1.75} />
              </g>
            );
          }
          if (point.symbol === 'vent') {
            return (
              <g key={point.id}>
                {ring}
                <path d={`M${x},${y - 6} L${x + 6},${y} L${x},${y + 6} L${x - 6},${y} Z`} fill="var(--kit-halo)" stroke={color} strokeWidth={1.75} />
              </g>
            );
          }
          return (
            <g key={point.id}>
              {ring}
              <circle cx={x} cy={y} r={6} fill="var(--kit-halo)" stroke={color} strokeWidth={1.75} />
              <path d={`M${x - 6},${y} h12 M${x},${y - 6} v12`} stroke={color} strokeWidth={1} />
            </g>
          );
        })}

        {markers.map((marker) => {
          const [x, y] = inside(marker.x, marker.y);
          return marker.kind === 'station' ? (
            <g key={marker.id}>
              <rect x={x - 5} y={y - 5} width={10} height={10} fill="var(--kit-halo)" stroke="var(--kit-ink)" strokeWidth={1.5} />
              <circle cx={x} cy={y} r={1.5} fill="var(--kit-ink)" />
            </g>
          ) : (
            <path key={marker.id} d={`M${x - 6},${y + 5} v-7 l6,-5 l6,5 v7 Z`} fill="var(--kit-halo)" stroke="var(--kit-ink)" strokeWidth={1.5} />
          );
        })}

        <g transform={`translate(${rosePosition[0]},${rosePosition[1]})`}>
          <circle r={40} fill="var(--kit-halo)" fillOpacity={0.8} stroke="var(--kit-ink)" />
          <circle r={20} fill="none" stroke="var(--kit-ink)" strokeOpacity={0.35} />
          <path d="M-40,0 h80 M0,-40 v80" stroke="var(--kit-ink)" strokeOpacity={0.35} />
          {rose.map((hours, sector) =>
            hours > 0 ? <path key={sector} d={`M0,0 L${-6},${-(hours / longest) * 36} L${6},${-(hours / longest) * 36} Z`} transform={`rotate(${sector * 45})`} fill="var(--kit-ink)" fillOpacity={0.3} stroke="var(--kit-ink)" strokeOpacity={0.6} /> : null,
          )}
          <g transform={`rotate(${downwind})`}>
            <path d="M0,34 L0,-30 M-5,-22 L0,-32 L5,-22" fill="none" stroke="var(--kit-ink)" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" />
          </g>
          <text y={-46} textAnchor="middle" fontSize={12} fontWeight={600} fill="var(--kit-text)">
            N
          </text>
        </g>

        <g transform={`translate(${barAt[0]},${barAt[1]})`}>
          <path d={`M0,0 h${scaleBar * scale} M0,-5 v10 M${(scaleBar * scale) / 2},-3 v6 M${scaleBar * scale},-5 v10`} stroke="var(--kit-ink)" strokeWidth={1.5} />
          <text x={0} y={-9} fontSize={12} fill="var(--kit-text-2)">
            0
          </text>
          <text x={scaleBar * scale} y={-9} textAnchor="end" fontSize={12} fill="var(--kit-text-2)">
            {scaleBar} m
          </text>
        </g>
      </svg>

      <p className="absolute w-36 -translate-x-1/2 text-center text-xs leading-4 text-(--kit-text-2) tabular-nums" style={{ left: rosePosition[0], top: rosePosition[1] + 46 }}>
        <span className="block font-semibold text-(--kit-text)">
          Wind from {compassSector(wind.dir)} {Math.round(wind.dir)}°
        </span>
        {wind.speed.toFixed(1)} m/s · stability {wind.stability}
      </p>

      {selected && selected.plume.intensity !== 'none' ? (
        <p
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 border border-(--kit-ink) bg-(--kit-halo) px-1.5 py-0.5 text-xs font-medium whitespace-nowrap tabular-nums"
          style={{
            left: Math.min(width - 70, Math.max(70, px(selected.x) + Math.sin((selected.plume.bearing * Math.PI) / 180) * (selected.plume.length * scale + 30))),
            top: Math.min(height - 16, Math.max(16, py(selected.y) - Math.cos((selected.plume.bearing * Math.PI) / 180) * (selected.plume.length * scale + 30))),
          }}
        >
          Plume {Math.round(selected.plume.length / 10) * 10} m to {compassSector(selected.plume.bearing)}
        </p>
      ) : null}

      {markers.map((marker) => {
        const [x, y] = inside(marker.x, marker.y);
        return (
          <p key={marker.id} data-marker={marker.id} className="pointer-events-none absolute bg-(--kit-halo)/80 px-1 text-xs leading-4 whitespace-nowrap" style={{ left: x, top: y, transform: CHIP_SHIFT[marker.side ?? 'right'] }}>
            <span className="block font-medium">
              {marker.label}
              {marker.beyond ? <span className="font-normal text-(--kit-text-2)"> · {marker.beyond}</span> : null}
            </span>
            <span data-tone={marker.tone} className="flex items-center gap-1 tabular-nums">
              {marker.value}
              <span className={cx('flex items-center gap-0.5 [&>svg]:size-3.5', marker.tone === 'critical' || marker.tone === 'warning' ? 'font-medium text-(--t-ink)' : 'text-(--kit-text-2)')}>
                {marker.tone === 'critical' || marker.tone === 'warning' ? STATE_ICON[marker.tone] : null}
                {marker.state}
              </span>
            </span>
          </p>
        );
      })}

      {points.map((point) => {
        const isSelected = point.id === selectedId;
        const plume = point.plume.intensity === 'none' ? 'no plume' : `${PLUME_WORDS[point.plume.intensity].toLowerCase()} plume to ${compassSector(point.plume.bearing)}`;
        return (
          <button
            key={point.id}
            type="button"
            data-point={point.id}
            aria-pressed={isSelected}
            aria-label={`${point.name}: ${point.value}, ${point.state}, ${plume}`}
            onClick={() => onSelect?.(point.id)}
            className={cx(
              'absolute flex cursor-pointer flex-col border px-1.5 py-0.5 text-left text-xs leading-4 whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-(--kit-ink) focus-visible:ring-offset-1',
              isSelected ? 'border-(--kit-ink) bg-(--kit-ink) text-(--kit-halo)' : 'border-(--kit-ink) bg-(--kit-halo) hover:bg-(--kit-surface)',
            )}
            style={{ left: px(point.x), top: py(point.y), transform: CHIP_SHIFT[point.side ?? 'right'] }}
          >
            <span className="flex items-center gap-1 font-semibold">
              <span aria-hidden="true" data-tone={point.tone} className={cx('flex [&>svg]:size-3.5', isSelected ? '' : 'text-(--t-ink)')}>
                {STATE_ICON[point.tone]}
              </span>
              {point.label}
            </span>
            <span className="tabular-nums">{point.value}</span>
          </button>
        );
      })}
    </div>
  );
}
