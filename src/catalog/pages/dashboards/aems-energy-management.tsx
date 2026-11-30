import { Button } from '@cognite/aura/components/button';
import {
  SegmentedControl,
  SegmentedControlButton,
  SegmentedControlList,
} from '@cognite/aura/components/segmented-control';
import { Switch } from '@cognite/aura/components/switch';
import {
  IconAlertOctagon,
  IconAlertTriangle,
  IconArrowBackUp,
  IconArrowDownRight,
  IconArrowUpRight,
  IconBattery3,
  IconBolt,
  IconChevronLeft,
  IconChevronRight,
  IconCircleCheck,
  IconCircleMinus,
  IconDroplet,
  IconEngine,
  IconFlame,
  IconHome,
  IconMinus,
  IconPlug,
  IconPlus,
  IconRefresh,
  IconShieldCheck,
  IconSnowflake,
  IconSun,
  IconTool,
  IconWind,
} from '@cognite/aura/icons';
import { useMemo, useReducer, useState } from 'react';
import type { Dispatch as ReactDispatch, ReactNode } from 'react';

import { DispatchTimeline, type TimelineHour, type TimelineSeries } from '../../../library/kit/aems-energy-management/DispatchTimeline';
import {
  DEFAULT_PLANT,
  LIVE_DISPATCH,
  LOAD_IDS,
  OBJECTIVES,
  SOURCE_IDS,
  createEnergyReducer,
  deriveView,
  formatMw,
  hourLabel,
  initialEnergyState,
  objectiveName,
  shedSequence,
  simulateDay,
  type BatteryMode,
  type DayProfile,
  type EnergyAction,
  type EnergyEvent,
  type EnergyState,
  type EnergyView,
  type HourInput,
  type HourResult,
  type ModelTone,
  type NodeId,
  type NodeView,
  type Objective,
  type ResponseStep,
} from '../../../library/kit/aems-energy-management/energyModel';
import { PowerFlow, type FlowNode } from '../../../library/kit/aems-energy-management/PowerFlow';
import { AppFrame, type AppFrameNavItem } from '../../../library/kit/AppFrame';
import { Bars } from '../../../library/kit/Bars';
import { Canvas } from '../../../library/kit/Canvas';
import { DataTable, type DataTableColumn } from '../../../library/kit/DataTable';
import { Delta } from '../../../library/kit/Delta';
import { IconChip } from '../../../library/kit/IconChip';
import { ListRow } from '../../../library/kit/ListRow';
import { Panel } from '../../../library/kit/Panel';
import { RingGauge } from '../../../library/kit/RingGauge';
import { StatusPill } from '../../../library/kit/StatusPill';
import { TagId } from '../../../library/kit/TagId';
import { formatNumber, toneLine, type Tone } from '../../../library/kit/tones';
import { TrendLine } from '../../../library/kit/TrendLine';
import { LookScope } from '../../../library/looks/LookScope';
import { makeValues } from '../../data/series';
import { definePage } from '../../types';

import source from './aems-energy-management.tsx?raw';

/** The live hour: earlier hours are recorded, later ones forecast. */
const AEMS_NOW = 14;

/** Day-ahead grid price per hour, € per MWh. */
const AEMS_PRICES = [36, 34, 33, 33, 35, 41, 58, 82, 94, 88, 74, 66, 61, 60, 64, 72, 86, 108, 121, 116, 97, 76, 58, 44];

function aemsBatterySchedule(hour: number): { mode: BatteryMode; rate: number } {
  if (hour >= 1 && hour <= 4) return { mode: 'charge', rate: 3 };
  if (hour >= 11 && hour <= 12) return { mode: 'charge', rate: 2 };
  if (hour >= 17 && hour <= 20) return { mode: 'discharge', rate: 4 };
  return { mode: 'hold', rate: 0 };
}

/** One day of the Nordkapp site microgrid: demand per load, weather, prices and the day-ahead schedule. */
function aemsProfile(): DayProfile {
  const series = (seed: number, base: number, amplitude: number, noise: number, cycles = 1): number[] => makeValues({ seed, points: 24, base, amplitude, noise, cycles, min: 0 });
  const compression = series(401, 30, 1.2, 0.5);
  const pumps = series(402, 10, 1.4, 0.4, 2);
  const utilities = series(403, 6, 0.3, 0.15);
  const cooling = series(404, 6.6, -1.4, 0.25);
  const accommodation = series(405, 3, 0.5, 0.15, 2);
  const wind = makeValues({ seed: 406, points: 24, base: 8.5, amplitude: 4, noise: 1.3, cycles: 1.5, min: 1, max: 16 });
  const cloud = makeValues({ seed: 407, points: 24, base: 0.85, noise: 0.12, min: 0.5, max: 1, decimals: 2 });
  const hours: HourInput[] = AEMS_PRICES.map((price, hour) => {
    const demand = { compression: compression[hour], pumps: pumps[hour], utilities: utilities[hour], cooling: cooling[hour], accommodation: accommodation[hour] };
    const solar = Math.round(Math.max(0, Math.sin(((hour - 4.5) / 15) * Math.PI)) * 5.8 * cloud[hour] * 10) / 10;
    const battery = aemsBatterySchedule(hour);
    const total = demand.compression + demand.pumps + demand.utilities + demand.cooling + demand.accommodation;
    const flow = battery.mode === 'charge' ? battery.rate : battery.mode === 'discharge' ? -battery.rate : 0;
    // The nomination keeps GTG-1 near its best point: harder when power is dear, easier when it is cheap.
    const target = price >= 85 ? 31 : price <= 45 ? 21 : 26;
    const grid = Math.min(22, Math.max(-10, Math.round(total + flow - wind[hour] - solar - target)));
    return { demand, wind: wind[hour], solar, price, battery, grid };
  });
  return { plant: DEFAULT_PLANT, nowHour: AEMS_NOW, hours };
}

const AEMS_PROFILE = aemsProfile();
const AEMS_REDUCE = createEnergyReducer(AEMS_PROFILE);
const AEMS_HOURS = AEMS_PROFILE.hours.map((_, hour) => hourLabel(hour));

type AemsDispatch = ReactDispatch<EnergyAction>;

/** One model instance: state, the view derived from it and the dispatcher. `seed` replays actions first. */
function useAems(seed: readonly EnergyAction[] = []): { state: EnergyState; view: EnergyView; act: AemsDispatch } {
  const [state, act] = useReducer(AEMS_REDUCE, seed, (actions) => actions.reduce(AEMS_REDUCE, initialEnergyState(AEMS_PROFILE)));
  const view = useMemo(() => deriveView(AEMS_PROFILE, state), [state]);
  return { state, view, act };
}

type AemsMeta = { label: string; name: string; tag: string; icon: ReactNode; family: Tone };

const AEMS_META: Record<NodeId, AemsMeta> = {
  gtg1: { label: 'GTG-1', name: 'Gas turbine generator 1', tag: '80-GT-1001', icon: <IconFlame />, family: 'purple' },
  gtg2: { label: 'GTG-2', name: 'Gas turbine generator 2', tag: '80-GT-1002', icon: <IconFlame />, family: 'pink' },
  wind: { label: 'Wind', name: 'Wind park feeder', tag: '82-WT-2001', icon: <IconWind />, family: 'teal' },
  solar: { label: 'Solar', name: 'Rooftop and yard solar', tag: '82-PV-2101', icon: <IconSun />, family: 'amber' },
  battery: { label: 'Battery', name: 'Battery storage', tag: '83-ES-3001', icon: <IconBattery3 />, family: 'green' },
  grid: { label: 'Grid tie', name: '132 kV grid connection', tag: '84-GC-4001', icon: <IconPlug />, family: 'blue' },
  compression: { label: 'Compression', name: 'Compression trains A and B', tag: '23-KA-9101', icon: <IconEngine />, family: 'sky' },
  pumps: { label: 'Export pumps', name: 'Condensate export pumps', tag: '21-PA-3301', icon: <IconDroplet />, family: 'sky' },
  utilities: { label: 'Utilities', name: 'Utilities and instrument air', tag: '63-UT-1100', icon: <IconTool />, family: 'sky' },
  cooling: { label: 'Cooling', name: 'Cooling medium and fans', tag: '40-HX-2400', icon: <IconSnowflake />, family: 'sky' },
  accommodation: { label: 'Accommodation', name: 'Accommodation and offices', tag: '90-AC-0100', icon: <IconHome />, family: 'sky' },
};

/** The event inside a sentence: "Response to a grid outage". */
const AEMS_EVENT_PHRASE: Record<EnergyEvent, string> = { none: 'no event', 'gtg1-trip': 'a GTG-1 trip', 'grid-outage': 'a grid outage' };

const AEMS_NODE_IDS: readonly NodeId[] = [...SOURCE_IDS, ...LOAD_IDS];

function isAemsNode(value: unknown): value is NodeId {
  return AEMS_NODE_IDS.some((id) => id === value);
}

function isAemsObjective(value: unknown): value is Objective {
  return OBJECTIVES.some((objective) => objective === value);
}

function isAemsBatteryMode(value: unknown): value is BatteryMode {
  return value === 'charge' || value === 'hold' || value === 'discharge';
}

function aemsNode(view: EnergyView, id: NodeId): NodeView {
  return view.nodes.find((node) => node.id === id) ?? view.nodes[0];
}

const AEMS_TONE_ICON: Record<ModelTone, ReactNode> = {
  success: <IconCircleCheck />,
  warning: <IconAlertTriangle />,
  critical: <IconAlertOctagon />,
  info: <IconBolt />,
  neutral: <IconCircleMinus />,
};

const aemsEuro = (value: number): string => `€${formatNumber(Math.abs(Math.round(value)))}`;
const aemsOne = (value: number): string => formatNumber(Math.abs(value) < 0.05 ? 0 : value, 1);
const aemsSigned = (value: number): string => `${value < -0.05 ? '−' : value > 0.05 ? '+' : ''}${aemsOne(Math.abs(value))}`;

/** Model nodes dressed for the diagram: a load that is shed or short takes its state's colour. */
function aemsFlowNodes(view: EnergyView): FlowNode[] {
  return view.nodes.map((node) => ({
    id: node.id,
    side: node.kind,
    label: AEMS_META[node.id].label,
    icon: AEMS_META[node.id].icon,
    mw: node.mw,
    direction: node.direction,
    state: node.state,
    tone: node.tone,
    caption: node.caption,
    level: node.level,
    family: node.kind === 'load' && node.tone !== 'success' ? node.tone : AEMS_META[node.id].family,
  }));
}

type AemsFlowProps = { view: EnergyView; selected: NodeId; act: AemsDispatch; animate?: boolean; width?: number; height?: number };

function AemsFlow({ view, selected, act, animate = false, width, height }: AemsFlowProps) {
  const { current } = view;
  return (
    <PowerFlow
      label={`Power flow at ${hourLabel(view.hour)}: sources into the main bus, the main bus out to the loads`}
      nodes={aemsFlowNodes(view)}
      bus={{
        label: 'Main bus',
        caption: `33 kV · ${formatMw(current.supply)}`,
        tone: current.unserved > 0 ? 'critical' : current.shedMw > 0 ? 'warning' : 'neutral',
        alarm: current.unserved > 0 ? `Unserved load ${formatMw(current.unserved)}` : undefined,
      }}
      selectedId={selected}
      onSelect={(id) => {
        if (isAemsNode(id)) act({ type: 'select', node: id });
      }}
      animate={animate}
      width={width}
      height={height}
    />
  );
}

function AemsFigure({ children }: { children: ReactNode }) {
  return <strong className="text-xl font-semibold whitespace-nowrap text-(--kit-text) tabular-nums">{children}</strong>;
}

/** The headline figures as a sentence: demand, generation, grid exchange, renewables, cost, carbon, reserve. */
function AemsHeadline({ view }: { view: EnergyView }) {
  const { headline } = view;
  const verb = view.kind === 'recorded' ? 'drew' : view.kind === 'live' ? 'draws' : 'will draw';
  const exchange = view.current.gridOut ? (
    <>
      the grid tie is <AemsFigure>open</AemsFigure>
    </>
  ) : headline.gridExchange < -0.05 ? (
    <>
      <AemsFigure>{aemsOne(-headline.gridExchange)} MW</AemsFigure> goes out to the grid
    </>
  ) : (
    <>
      the grid brings <AemsFigure>{aemsOne(headline.gridExchange)} MW</AemsFigure>
    </>
  );
  return (
    <p className="max-w-[62rem] text-base leading-8 text-(--kit-text-2)">
      At {hourLabel(view.hour)} the site {verb} <AemsFigure>{aemsOne(headline.demand)} MW</AemsFigure>. Generation on site gives <AemsFigure>{aemsOne(headline.generation)} MW</AemsFigure> and {exchange}.{' '}
      <AemsFigure>{formatNumber(headline.renewableShare)} %</AemsFigure> renewable, <AemsFigure>{aemsEuro(headline.cost)}</AemsFigure> per hour, <AemsFigure>{formatNumber(headline.co2Intensity)} kg</AemsFigure> CO₂ per MWh, reserve margin{' '}
      <AemsFigure>{formatNumber(headline.reserveMargin)} %</AemsFigure>.
      {headline.unserved > 0 ? (
        <span data-tone="critical" className="ml-2 inline-flex items-center gap-1 align-middle text-base font-semibold whitespace-nowrap text-(--t-ink) [&>svg]:size-4">
          <IconAlertOctagon aria-hidden="true" /> {formatMw(headline.unserved)} unserved
        </span>
      ) : null}
    </p>
  );
}

const AEMS_KIND: Record<EnergyView['kind'], { word: string; tone: Tone }> = {
  recorded: { word: 'Recorded', tone: 'neutral' },
  live: { word: 'Live', tone: 'success' },
  forecast: { word: 'Forecast', tone: 'info' },
};

function AemsKindPill({ view }: { view: EnergyView }) {
  const kind = AEMS_KIND[view.kind];
  return (
    <StatusPill tone={kind.tone} variant="soft">
      {kind.word} · {hourLabel(view.hour)}
    </StatusPill>
  );
}

function AemsWhatIf({ state, act, size = 'sm' }: { state: EnergyState; act: AemsDispatch; size?: 'sm' | 'lg' }) {
  const toggle = (event: EnergyEvent): void => act(state.event === event ? { type: 'clearEvent' } : { type: 'triggerEvent', event });
  return (
    <div role="group" aria-label="What-if events" className="flex items-center gap-2">
      <Button variant={state.event === 'gtg1-trip' ? 'destructive' : 'outline'} size={size} aria-pressed={state.event === 'gtg1-trip'} onClick={() => toggle('gtg1-trip')}>
        <IconFlame /> Trip GTG-1 now
      </Button>
      <Button variant={state.event === 'grid-outage' ? 'destructive' : 'outline'} size={size} aria-pressed={state.event === 'grid-outage'} onClick={() => toggle('grid-outage')}>
        <IconPlug /> Grid outage
      </Button>
    </div>
  );
}

/** State changes read out to assistive technology. */
function AemsLive({ state }: { state: EnergyState }) {
  return (
    <p role="status" aria-live="polite" className="sr-only">
      {state.announcement}
    </p>
  );
}

const AEMS_SERIES: TimelineSeries[] = SOURCE_IDS.map((id) => ({ id, label: AEMS_META[id].label, tone: AEMS_META[id].family }));

function aemsTimelineHours(day: readonly HourResult[]): TimelineHour[] {
  return day.map((hour) => ({
    label: hourLabel(hour.hour),
    values: { gtg1: hour.gtg1, gtg2: hour.gtg2, wind: hour.wind, solar: hour.solar, battery: hour.discharge, grid: hour.gridImport },
    line: hour.demand,
    alarm: hour.unserved > 0 ? `${formatMw(hour.unserved)} unserved` : undefined,
  }));
}

function AemsStepper({ view, act }: { view: EnergyView; act: AemsDispatch }) {
  return (
    <div className="flex items-center gap-2">
      <Button variant="outline" size="icon-sm" aria-label="Previous hour" disabled={view.hour === 0} onClick={() => act({ type: 'stepHour', by: -1 })}>
        <IconChevronLeft />
      </Button>
      <span className="w-12 text-center text-sm font-semibold tabular-nums">{hourLabel(view.hour)}</span>
      <Button variant="outline" size="icon-sm" aria-label="Next hour" disabled={view.hour === AEMS_HOURS.length - 1} onClick={() => act({ type: 'stepHour', by: 1 })}>
        <IconChevronRight />
      </Button>
      <Button variant="outline" size="sm" onClick={() => act({ type: 'setHour', hour: AEMS_NOW })}>
        Now
      </Button>
    </div>
  );
}

function AemsTimeline({ view, act, height = 96 }: { view: EnergyView; act: AemsDispatch; height?: number }) {
  return (
    <DispatchTimeline
      label="Hour shown, on the 24-hour dispatch timeline"
      series={AEMS_SERIES}
      hours={aemsTimelineHours(view.day)}
      lineLabel="Demand"
      value={view.hour}
      now={AEMS_NOW}
      onChange={(hour) => act({ type: 'setHour', hour })}
      height={height}
    />
  );
}

type AemsBarPart = { id: string; label: string; value: number; color: string; hatched?: boolean };

function AemsBar({ label, parts, total }: { label: string; parts: readonly AemsBarPart[]; total: number }) {
  return (
    <div className="grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-2">
      <span className="text-xs text-(--kit-text-2)">{label}</span>
      <span role="img" aria-label={`${label}: ${parts.filter((part) => part.value > 0.05).map((part) => `${part.label} ${formatMw(part.value)}`).join(', ')}`} className="flex h-2.5 gap-px overflow-hidden rounded-full bg-(--kit-track)">
        {parts.map((part) =>
          part.value > 0.05 ? (
            <span
              key={part.id}
              className="h-full"
              style={{
                width: `${(part.value / total) * 100}%`,
                background: part.hatched ? `repeating-linear-gradient(135deg, ${part.color} 0 3px, transparent 3px 6px)` : part.color,
              }}
            />
          ) : null,
        )}
      </span>
    </div>
  );
}

/** Supply against use for the hour, as an equation and two bars that are the same length when balanced. */
function AemsBalance({ view }: { view: EnergyView }) {
  const { current } = view;
  const total = Math.max(current.supply, current.served + current.gridExport + current.charge + current.unserved, 1);
  const supply: AemsBarPart[] = [
    { id: 'gtg1', label: 'GTG-1', value: current.gtg1, color: toneLine('purple') },
    { id: 'gtg2', label: 'GTG-2', value: current.gtg2, color: toneLine('pink') },
    { id: 'wind', label: 'Wind', value: current.wind, color: toneLine('teal') },
    { id: 'solar', label: 'Solar', value: current.solar, color: toneLine('amber') },
    { id: 'battery', label: 'Battery', value: current.discharge, color: toneLine('green') },
    { id: 'grid', label: 'Grid import', value: current.gridImport, color: toneLine('blue') },
  ];
  const use: AemsBarPart[] = [
    { id: 'load', label: 'Load served', value: current.served, color: toneLine('sky') },
    { id: 'export', label: 'Export', value: current.gridExport, color: toneLine('blue') },
    { id: 'charge', label: 'Charging', value: current.charge, color: toneLine('green') },
    { id: 'unserved', label: 'Unserved', value: current.unserved, color: toneLine('critical'), hatched: true },
  ];
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-8">
      <div>
        <p className="text-xs text-(--kit-text-2)">Balance at {hourLabel(view.hour)}</p>
        <p className="text-sm leading-6 whitespace-nowrap text-(--kit-text-2) tabular-nums">
          <strong className="text-base font-semibold text-(--kit-text)">{aemsOne(current.supply)} MW</strong> supply = {aemsOne(current.served)} load + {aemsOne(current.gridExport)} export + {aemsOne(current.charge)} charging
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <AemsBar label="Supply" parts={supply} total={total} />
        <AemsBar label="Use" parts={use} total={total} />
      </div>
    </div>
  );
}

function AemsStepIcon({ tone }: { tone: ModelTone }) {
  return (
    <span aria-hidden="true" data-tone={tone} className="flex shrink-0 text-(--t-ink) [&>svg]:size-4">
      {AEMS_TONE_ICON[tone]}
    </span>
  );
}

/** The automatic response to the what-if event, in order, as a strip. Details are read out, not shown. */
function AemsResponseStrip({ state, steps, act }: { state: EnergyState; steps: readonly ResponseStep[]; act: AemsDispatch }) {
  const name = AEMS_EVENT_PHRASE[state.event];
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
      <p className="text-sm font-semibold whitespace-nowrap">Response to {name}</p>
      <ol aria-label={`System response to ${name}, in order`} className="contents">
        {steps.map((step, index) => (
          <li key={step.id} className="flex items-center gap-1.5 rounded-full border border-(--kit-rule) bg-(--kit-well) py-0.5 pr-2.5 pl-1.5 text-sm whitespace-nowrap">
            <AemsStepIcon tone={step.tone} />
            <span className="font-medium">
              <span className="text-(--kit-text-3) tabular-nums">{index + 1} </span>
              {step.label}
            </span>
            <span className="sr-only">: {step.detail}</span>
          </li>
        ))}
      </ol>
      <Button variant="outline" size="sm" className="ml-auto" onClick={() => act({ type: 'clearEvent' })}>
        Clear event
      </Button>
    </div>
  );
}

/** The same response as a numbered list with the detail of every step. */
function AemsResponseList({ steps }: { steps: readonly ResponseStep[] }) {
  return (
    <ol className="flex flex-col">
      {steps.map((step, index) => (
        <li key={step.id} className="grid grid-cols-[1.5rem_auto_minmax(0,1fr)] items-start gap-x-2 border-b border-(--kit-rule) py-2 last:border-b-0">
          <span className="pt-px text-sm text-(--kit-text-3) tabular-nums">{index + 1}</span>
          <span className="pt-0.5">
            <AemsStepIcon tone={step.tone} />
          </span>
          <span>
            <span className="block text-sm font-semibold">{step.label}</span>
            <span className="block text-xs text-(--kit-text-2) tabular-nums">{step.detail}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function AemsFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-(--kit-text-3)">{label}</dt>
      <dd className="text-sm font-medium whitespace-nowrap tabular-nums">{value}</dd>
    </div>
  );
}

function aemsFacts(id: NodeId, current: HourResult): { label: string; value: string }[] {
  const { gtg, battery, grid, loads } = DEFAULT_PLANT;
  if (id === 'gtg1' || id === 'gtg2') {
    return [
      { label: 'Minimum stable', value: `${gtg.min} MW` },
      { label: 'Maximum', value: `${gtg.max} MW` },
      { label: 'Marginal cost', value: `€${gtg.costPerMwh}/MWh` },
    ];
  }
  if (id === 'wind' || id === 'solar') {
    return [
      { label: 'Rated', value: `${DEFAULT_PLANT[id].rated} MW` },
      { label: 'Available', value: formatMw(current.available[id]) },
      { label: 'Held back', value: formatMw(current.curtailed[id]) },
    ];
  }
  if (id === 'battery') {
    return [
      { label: 'Power', value: `${battery.power} MW` },
      { label: 'Energy', value: `${battery.energy} MWh` },
      { label: 'Charge window', value: `${battery.minSoc}–${battery.maxSoc} %` },
    ];
  }
  if (id === 'grid') {
    return [
      { label: 'Import limit', value: `${grid.importLimit} MW` },
      { label: 'Export limit', value: `${grid.exportLimit} MW` },
      { label: 'Price', value: `€${current.price}/MWh` },
    ];
  }
  const order = loads[id].shedOrder;
  return [
    { label: 'Demand', value: formatMw(current.loads[id].demand) },
    { label: 'Sheddable', value: `${Math.round(loads[id].shedFraction * 100)} %` },
    { label: 'Shedding order', value: order === null ? 'Never' : `${order} of ${shedSequence(DEFAULT_PLANT).length}` },
  ];
}

function AemsControlLabel({ children }: { children: ReactNode }) {
  return <p className="text-xs text-(--kit-text-2)">{children}</p>;
}

type AemsControlsProps = { state: EnergyState; view: EnergyView; act: AemsDispatch; size?: 'sm' | 'lg' };

/** The controls of the selected node: trip or start, curtail, battery mode and rate, nomination, shed or restore. */
function AemsControls({ state, view, act, size = 'sm' }: AemsControlsProps) {
  const id = state.selected;
  const { current } = view;
  const { dispatch } = state;
  const note = view.kind === 'recorded' ? `Recorded hour: a control acts from ${hourLabel(AEMS_NOW)} and takes the view there.` : null;
  const icon = size === 'lg' ? 'icon-lg' : 'icon-sm';

  if (id === 'gtg1' || id === 'gtg2') {
    const tripped = id === 'gtg1' && state.event === 'gtg1-trip';
    const running = dispatch[id];
    return (
      <div className="flex flex-col gap-2">
        <Button variant={running ? 'destructive' : 'default'} size={size} disabled={tripped} className="w-full" onClick={() => act({ type: 'toggleGenerator', id })}>
          {running ? `Trip ${AEMS_META[id].label}` : `Start ${AEMS_META[id].label}`}
        </Button>
        <AemsControlLabel>
          {tripped
            ? 'Tripped by the what-if event. Clear the event to start it.'
            : running
              ? `A trip moves ${formatMw(current[id])} to the other sources.`
              : (note ?? (LIVE_DISPATCH[id] ? 'Tripped by the operator. A start puts it back on the bus.' : 'On hot standby. It takes its share of the load once started.'))}
        </AemsControlLabel>
      </div>
    );
  }

  if (id === 'wind' || id === 'solar') {
    const percent = id === 'wind' ? dispatch.windCurtail : dispatch.solarCurtail;
    return (
      <div className="flex flex-col gap-2">
        <AemsControlLabel>Curtailment, share of available output held back</AemsControlLabel>
        <SegmentedControl value={String(percent)} onValueChange={(next) => act({ type: 'setCurtailment', id, percent: Number(next) || 0 })}>
          <SegmentedControlList size={size === 'lg' ? 'default' : 'small'} aria-label={`${AEMS_META[id].label} curtailment`} className="w-full">
            <SegmentedControlButton value="0">None</SegmentedControlButton>
            <SegmentedControlButton value="25">25 %</SegmentedControlButton>
            <SegmentedControlButton value="50">50 %</SegmentedControlButton>
            <SegmentedControlButton value="100">All</SegmentedControlButton>
          </SegmentedControlList>
        </SegmentedControl>
        {note ? <AemsControlLabel>{note}</AemsControlLabel> : null}
      </div>
    );
  }

  if (id === 'battery') {
    const scheduled = dispatch.battery === 'schedule';
    return (
      <div className="flex flex-col gap-2">
        <AemsControlLabel>{current.batteryAuto ? 'Forced to discharge by the automatic response' : scheduled ? 'Mode, following the day-ahead schedule' : 'Mode, set by the operator'}</AemsControlLabel>
        <SegmentedControl
          value={scheduled ? current.batteryMode : dispatch.battery}
          onValueChange={(next) => {
            if (isAemsBatteryMode(next)) act({ type: 'setBattery', mode: next });
          }}
        >
          <SegmentedControlList size={size === 'lg' ? 'default' : 'small'} aria-label="Battery mode" className="w-full">
            <SegmentedControlButton value="charge">Charge</SegmentedControlButton>
            <SegmentedControlButton value="hold">Hold</SegmentedControlButton>
            <SegmentedControlButton value="discharge">Discharge</SegmentedControlButton>
          </SegmentedControlList>
        </SegmentedControl>
        <div className="flex items-center justify-between gap-2">
          <AemsControlLabel>Rate when charging or discharging</AemsControlLabel>
          <div className="flex items-center gap-1.5">
            <Button variant="outline" size={icon} aria-label="Lower battery rate" disabled={dispatch.batteryRate <= 1} onClick={() => act({ type: 'setBatteryRate', rate: dispatch.batteryRate - 1 })}>
              <IconMinus />
            </Button>
            <span className="w-12 text-center text-sm font-semibold tabular-nums">{dispatch.batteryRate} MW</span>
            <Button variant="outline" size={icon} aria-label="Raise battery rate" disabled={dispatch.batteryRate >= DEFAULT_PLANT.battery.power} onClick={() => act({ type: 'setBatteryRate', rate: dispatch.batteryRate + 1 })}>
              <IconPlus />
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (id === 'grid') {
    const setpoint = Math.round(current.gridSetpoint);
    const out = state.event === 'grid-outage';
    return (
      <div className="flex flex-col gap-2">
        <AemsControlLabel>{out ? 'The tie is open in the what-if event. Clear the event to nominate.' : dispatch.grid === 'schedule' ? 'Nomination, from the day-ahead schedule' : 'Nomination, set by the operator'}</AemsControlLabel>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Button variant="outline" size={icon} aria-label="Nominate 5 MW less import" disabled={out || setpoint <= -DEFAULT_PLANT.grid.exportLimit} onClick={() => act({ type: 'setGrid', value: setpoint - 5 })}>
              <IconMinus />
            </Button>
            <span className="w-24 text-center text-sm font-semibold whitespace-nowrap tabular-nums">{setpoint < 0 ? `Export ${-setpoint} MW` : `Import ${setpoint} MW`}</span>
            <Button variant="outline" size={icon} aria-label="Nominate 5 MW more import" disabled={out || setpoint >= DEFAULT_PLANT.grid.importLimit} onClick={() => act({ type: 'setGrid', value: setpoint + 5 })}>
              <IconPlus />
            </Button>
          </div>
          <Button variant="ghost" size={size} disabled={out || dispatch.grid === 'schedule'} onClick={() => act({ type: 'setGrid', value: 'schedule' })}>
            Day-ahead
          </Button>
        </div>
      </div>
    );
  }

  const spec = DEFAULT_PLANT.loads[id];
  const load = current.loads[id];
  if (spec.shedOrder === null) {
    return (
      <p className="flex items-start gap-2 text-sm text-(--kit-text-2) [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0">
        <IconShieldCheck aria-hidden="true" /> Essential load. It is never shed, and a shortfall reaches it last.
      </p>
    );
  }
  const shed = dispatch.shed.includes(id);
  return (
    <div className="flex flex-col gap-2">
      <Button variant={shed ? 'default' : 'outline'} size={size} className="w-full" onClick={() => act({ type: 'toggleShed', id })}>
        {shed ? `Restore ${AEMS_META[id].label.toLowerCase()}` : `Shed ${AEMS_META[id].label.toLowerCase()}`}
      </Button>
      <AemsControlLabel>
        {load.shed === 'auto'
          ? 'Shed by the automatic response. It returns when the balance allows.'
          : shed
            ? `${formatMw(load.demand - load.served)} is off. Restoring puts it back on the bus.`
            : (note ?? `Shedding removes ${formatMw(load.demand * spec.shedFraction)}, ${Math.round(spec.shedFraction * 100)} % of its demand.`)}
      </AemsControlLabel>
    </div>
  );
}

/** Trend of the selected node over the day with its limits, and a cursor on the hour shown. */
function AemsTrend({ view, id, height = 136 }: { view: EnergyView; id: NodeId; height?: number }) {
  const meta = AEMS_META[id];
  const node = aemsNode(view, id);
  if (id === 'battery') {
    return (
      <TrendLine
        label="Battery state of charge over the day, with the hour shown marked"
        series={[{ id: 'soc', label: 'State of charge', values: view.day.map((hour) => Math.round(hour.socEnd)), tone: meta.family }]}
        labels={AEMS_HOURS}
        unit="%"
        decimals={0}
        limits={[
          { value: DEFAULT_PLANT.battery.maxSoc, label: 'Full', tone: 'neutral' },
          { value: DEFAULT_PLANT.battery.minSoc, label: 'Empty', tone: 'warning' },
        ]}
        yDomain={[0, 100]}
        cursor={view.hour}
        highlightLast={false}
        showLegend={false}
        height={height}
      />
    );
  }
  const generator = id === 'gtg1' || id === 'gtg2';
  const limit = id === 'grid' ? DEFAULT_PLANT.grid.importLimit : node.kind === 'load' ? null : node.capacity;
  return (
    <TrendLine
      label={`${meta.name}, megawatts over the day, with the hour shown marked`}
      series={[{ id: 'mw', label: meta.label, values: node.trend, tone: meta.family }]}
      labels={AEMS_HOURS}
      unit="MW"
      decimals={0}
      limits={[...(limit === null ? [] : [{ value: limit, label: 'Max', tone: 'neutral' as const }]), ...(generator ? [{ value: DEFAULT_PLANT.gtg.min, label: 'Min', tone: 'warning' as const }] : [])]}
      cursor={view.hour}
      highlightLast={false}
      showLegend={false}
      height={height}
    />
  );
}

/** The inspector of the selected node: figure, state, day trend with limits, capacity facts and controls. */
function AemsInspector({ state, view, act, className }: { state: EnergyState; view: EnergyView; act: AemsDispatch; className?: string }) {
  const id = state.selected;
  const meta = AEMS_META[id];
  const node = aemsNode(view, id);
  return (
    <Panel
      className={className}
      padding="tight"
      title={meta.name}
      subtitle={meta.tag}
      icon={<IconChip tone={meta.family}>{meta.icon}</IconChip>}
    >
      <div className="flex flex-1 flex-col gap-3">
        <div className="flex items-end justify-between gap-3">
          <p className="text-4xl leading-none font-semibold tracking-tight tabular-nums">
            {aemsOne(node.mw)} <span className="text-base font-medium tracking-normal text-(--kit-text-2)">MW</span>
          </p>
          <div className="flex flex-col items-end gap-1">
            <StatusPill tone={node.tone} icon={AEMS_TONE_ICON[node.tone]}>
              {node.state}
            </StatusPill>
            <p className="text-right text-xs text-(--kit-text-2) tabular-nums">{node.caption}</p>
          </div>
        </div>
        <AemsTrend view={view} id={id} />
        <dl className="grid grid-cols-3 gap-3 border-y border-(--kit-rule) py-2">
          {aemsFacts(id, view.current).map((fact) => (
            <AemsFact key={fact.label} label={fact.label} value={fact.value} />
          ))}
        </dl>
        <AemsControls state={state} view={view} act={act} />
      </div>
    </Panel>
  );
}

function AemsSaving({ label, value, unit, more, less }: { label: string; value: string; unit: string; more: boolean; less: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-(--kit-text-2)">{label}</p>
      <p className="flex items-baseline gap-1 text-2xl leading-7 font-semibold tracking-tight whitespace-nowrap tabular-nums">
        {value}
        <span className="text-xs font-medium tracking-normal text-(--kit-text-2)">{unit}</span>
      </p>
      <p data-tone={more ? 'warning' : 'success'} className="flex items-center gap-1 text-xs font-medium text-(--t-ink) [&>svg]:size-3.5">
        {more ? <IconArrowUpRight aria-hidden="true" /> : <IconArrowDownRight aria-hidden="true" />}
        {more ? 'more per hour' : less}
      </p>
    </div>
  );
}

function AemsObjectiveSwitch({ state, act }: { state: EnergyState; act: AemsDispatch }) {
  return (
    <SegmentedControl
      value={state.objective}
      onValueChange={(next) => {
        if (isAemsObjective(next)) act({ type: 'setObjective', objective: next });
      }}
    >
      <SegmentedControlList size="small" aria-label="Optimiser objective" className="w-full">
        <SegmentedControlButton value="cost" aria-label="Lowest cost">
          Cost
        </SegmentedControlButton>
        <SegmentedControlButton value="carbon" aria-label="Lowest carbon">
          Carbon
        </SegmentedControlButton>
        <SegmentedControlButton value="resilience" aria-label="Maximum resilience">
          Resilience
        </SegmentedControlButton>
      </SegmentedControlList>
    </SegmentedControl>
  );
}

function AemsPlanChanges({ view }: { view: EnergyView }) {
  const { plan } = view;
  if (plan.changes.length === 0) {
    return (
      <p className="flex items-start gap-2 text-sm text-(--kit-text-2) [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0">
        <IconCircleCheck aria-hidden="true" /> The current dispatch already matches this plan. Nothing to apply.
      </p>
    );
  }
  return (
    <ol aria-label="Recommended changes" className="flex flex-col">
      {plan.changes.map((change, index) => (
        <li key={change.id} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 border-b border-(--kit-rule) py-1.5 last:border-b-0">
          <span className="text-sm text-(--kit-text-3) tabular-nums">{index + 1}</span>
          <span>
            <span className="block text-sm font-semibold">{change.label}</span>
            <span className="block text-xs text-(--kit-text-2) tabular-nums">{change.detail}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function AemsPlanActions({ state, view, act }: { state: EnergyState; view: EnergyView; act: AemsDispatch }) {
  const steps = state.history.length;
  return (
    <div className="flex flex-col gap-2">
      <Button size="sm" className="w-full" disabled={view.plan.changes.length === 0} onClick={() => act({ type: 'applyPlan' })}>
        Apply plan
      </Button>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" size="sm" disabled={!view.canUndo} onClick={() => act({ type: 'undo' })}>
          <IconArrowBackUp /> Undo
        </Button>
        <Button variant="outline" size="sm" disabled={!view.modified && view.hour === AEMS_NOW} onClick={() => act({ type: 'reset' })}>
          <IconRefresh /> Reset to live
        </Button>
      </div>
      <p className="text-xs text-(--kit-text-2)">{view.modified ? `What-if dispatch, ${steps} ${steps === 1 ? 'change' : 'changes'} to undo.` : 'Live dispatch. Nothing to undo or reset.'}</p>
    </div>
  );
}

/** The optimiser: objective, the recommended dispatch as a diff, what it saves, and apply, undo, reset. */
function AemsOptimiser({ state, view, act, className }: { state: EnergyState; view: EnergyView; act: AemsDispatch; className?: string }) {
  const { plan } = view;
  const none = plan.changes.length === 0;
  return (
    <Panel className={className} padding="tight" title="Optimiser" subtitle={`${objectiveName(state.objective)}, ${hourLabel(AEMS_NOW)} to midnight`} tone="accent">
      <div className="flex flex-1 flex-col gap-2.5">
        <AemsObjectiveSwitch state={state} act={act} />
        <AemsPlanChanges view={view} />
        {none ? (
          <dl className="grid grid-cols-3 gap-3 border-y border-(--kit-rule) py-2">
            <AemsFact label={`Cost at ${hourLabel(plan.hour)}`} value={`${aemsEuro(view.day[plan.hour].cost)}/h`} />
            <AemsFact label="Emissions" value={`${aemsOne(view.day[plan.hour].co2)} t/h`} />
            <AemsFact label="Worst single loss" value={`${aemsSigned(view.day[plan.hour].n1Margin)} MW`} />
          </dl>
        ) : (
          <div>
            <div className="grid grid-cols-2 gap-3">
              <AemsSaving label={`Cost at ${hourLabel(plan.hour)}`} value={aemsEuro(plan.hourSaving.cost)} unit="/h" more={plan.hourSaving.cost < -0.5} less="saved per hour" />
              <AemsSaving label="Emissions" value={aemsOne(Math.abs(plan.hourSaving.co2))} unit="t CO₂/h" more={plan.hourSaving.co2 < -0.05} less="less per hour" />
            </div>
            <p className="mt-1.5 text-xs leading-[1.125rem] text-(--kit-text-2) tabular-nums">
              By midnight: {aemsEuro(plan.horizonSaving.cost)} {plan.horizonSaving.cost < 0 ? 'more' : 'saved'}, {aemsOne(Math.abs(plan.horizonSaving.co2))} t CO₂ {plan.horizonSaving.co2 < 0 ? 'more' : 'less'}. {Math.abs(plan.reserveGain) > 0.05 ? `Reserve ${plan.reserveGain < 0 ? 'down' : 'up'} ${formatMw(Math.abs(plan.reserveGain))}. ` : ''}
              {plan.servedGain > 0.05 ? `${formatMw(plan.servedGain)} of load restored.` : ''}
            </p>
          </div>
        )}
        <div className="mt-auto">
          <AemsPlanActions state={state} view={view} act={act} />
        </div>
      </div>
    </Panel>
  );
}

function AemsEnergyManagementSignature() {
  const { state, view, act } = useAems();
  const [animate, setAnimate] = useState(false);
  return (
    <LookScope look="glass">
      <Canvas padding="none" className="flex h-[1010px] flex-col gap-3 p-4">
        <AemsLive state={state} />
        <header className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <IconChip tone="accent" size="sm">
                <IconBolt />
              </IconChip>
              <p className="text-lg font-semibold tracking-tight">AEMS</p>
              <p className="text-sm text-(--kit-text-2)">Nordkapp gas plant · site microgrid</p>
              <AemsKindPill view={view} />
              {view.modified ? (
                <StatusPill tone="warning" icon={<IconAlertTriangle />}>
                  What-if dispatch
                </StatusPill>
              ) : null}
            </div>
            <div className="flex items-center gap-4">
              <Switch label="Animate flow" checked={animate} onCheckedChange={setAnimate} />
              <AemsWhatIf state={state} act={act} />
            </div>
          </div>
          <AemsHeadline view={view} />
        </header>
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_328px] gap-3">
          <div className="flex min-w-0 flex-col gap-3">
            <AemsFlow view={view} selected={state.selected} act={act} animate={animate} width={780} height={500} />
            <Panel variant="floating" padding="tight" tone={state.event === 'none' ? 'neutral' : view.current.unserved > 0 ? 'critical' : 'warning'} className="h-auto min-h-[84px] shrink-0">
              <div className="flex flex-1 flex-col justify-center">{state.event === 'none' ? <AemsBalance view={view} /> : <AemsResponseStrip state={state} steps={view.response} act={act} />}</div>
            </Panel>
            <Panel padding="tight" title="24-hour dispatch" subtitle="Supply by source against demand. Drag, click or use the arrow keys." actions={<AemsStepper view={view} act={act} />} className="min-h-0 flex-1">
              <AemsTimeline view={view} act={act} height={112} />
            </Panel>
          </div>
          <aside aria-label="Inspector and optimiser" className="flex min-h-0 flex-col gap-3">
            <AemsInspector state={state} view={view} act={act} className="h-auto shrink-0" />
            <AemsOptimiser state={state} view={view} act={act} className="min-h-0 flex-1" />
          </aside>
        </div>
      </Canvas>
    </LookScope>
  );
}

const AEMS_NAV: AppFrameNavItem[] = [
  { id: 'flow', label: 'Live flow' },
  { id: 'plan', label: 'Day-ahead plan' },
  { id: 'events', label: 'Events', badge: '2' },
  { id: 'reports', label: 'Reports' },
];

type AemsPlanRow = { hour: number; current: HourResult; planned: HourResult };

function aemsBatteryCell(hour: HourResult): string {
  if (hour.discharge > 0.05) return `Out ${aemsOne(hour.discharge)}`;
  if (hour.charge > 0.05) return `In ${aemsOne(hour.charge)}`;
  return 'Hold';
}

function aemsGridCell(hour: HourResult): string {
  if (hour.gridOut) return 'Open';
  return hour.gridExport > 0.05 ? `Export ${aemsOne(hour.gridExport)}` : `Import ${aemsOne(hour.gridImport)}`;
}

function aemsGtgCell(hour: HourResult, id: 'gtg1' | 'gtg2'): string {
  if (id === 'gtg1' && hour.gtgTripped) return 'Tripped';
  return hour.gtgOnline[id] ? aemsOne(hour[id]) : 'Standby';
}

const AEMS_PLAN_COLUMNS: DataTableColumn<AemsPlanRow>[] = [
  { id: 'hour', header: 'Hour', cell: (row) => (row.hour === AEMS_NOW ? `${hourLabel(row.hour)} now` : hourLabel(row.hour)), nowrap: true },
  { id: 'gtg1', header: 'GTG-1', cell: (row) => aemsGtgCell(row.planned, 'gtg1'), numeric: true, nowrap: true },
  { id: 'gtg2', header: 'GTG-2', cell: (row) => aemsGtgCell(row.planned, 'gtg2'), numeric: true, nowrap: true },
  { id: 'battery', header: 'Battery', cell: (row) => aemsBatteryCell(row.planned), numeric: true, nowrap: true },
  { id: 'grid', header: 'Grid', cell: (row) => aemsGridCell(row.planned), numeric: true, nowrap: true },
  { id: 'cost', header: '€ per hour', cell: (row) => formatNumber(Math.round(row.planned.cost)), numeric: true },
  { id: 'co2', header: 't CO₂', cell: (row) => aemsOne(row.planned.co2), numeric: true },
  {
    id: 'delta',
    header: 'Against current',
    cell: (row) => (Math.abs(row.planned.cost - row.current.cost) < 0.5 ? <span className="text-(--kit-text-3)">Same</span> : <Delta value={row.planned.cost - row.current.cost} decimals={0} unit=" €" good="down" />),
    numeric: true,
    nowrap: true,
  },
];

function AemsEnergyManagementDayAhead() {
  const { state, view, act } = useAems([{ type: 'setObjective', objective: 'resilience' }, { type: 'setHour', hour: 18 }]);
  const { plan } = view;
  const plannedDay = useMemo(() => simulateDay(AEMS_PROFILE, plan.dispatch, state.event), [plan.dispatch, state.event]);
  const rows: AemsPlanRow[] = view.day.slice(AEMS_NOW).map((current) => ({ hour: current.hour, current, planned: plannedDay[current.hour] }));
  const hour = Math.max(state.hour, AEMS_NOW);
  const selected = rows.find((row) => row.hour === hour) ?? rows[0];
  const supply = (result: HourResult): number[] => [result.gtg1, result.gtg2, result.wind, result.solar, result.discharge, result.gridImport].map((value) => Math.round(value * 10) / 10);
  const none = plan.changes.length === 0;
  return (
    <LookScope look="glass" className="h-[860px]">
      <AppFrame
        variant="topbar"
        fill
        brand={{ name: 'AEMS', detail: 'Nordkapp microgrid', mark: <IconBolt /> }}
        nav={AEMS_NAV}
        current="plan"
        tools={<AemsKindPill view={view} />}
        title="Day-ahead plan review"
        subtitle={
          none
            ? `${objectiveName(state.objective)}: the current dispatch already matches the plan from ${hourLabel(AEMS_NOW)} to midnight.`
            : `${objectiveName(state.objective)} from ${hourLabel(AEMS_NOW)} to midnight: ${plan.changes.map((change) => change.label).join('; ')}.`
        }
        actions={
          <div className="w-64">
            <AemsObjectiveSwitch state={state} act={act} />
          </div>
        }
        canvasClassName="flex flex-col"
      >
        <AemsLive state={state} />
        <div className="grid min-h-0 flex-1 grid-cols-12 gap-4">
          <Panel
            className="col-span-8"
            padding="none"
            title="Planned dispatch, hour by hour"
            subtitle="MW per source under the plan. Select an hour to compare it."
            footer={
              <div className="flex w-full items-center justify-between gap-3">
                <span className="tabular-nums">
                  By midnight: {aemsEuro(plan.horizonSaving.cost)} {plan.horizonSaving.cost < 0 ? 'more' : 'saved'}, {aemsOne(Math.abs(plan.horizonSaving.co2))} t CO₂ {plan.horizonSaving.co2 < 0 ? 'more' : 'less'}
                </span>
                <span className="flex items-center gap-2">
                  <Button variant="outline" size="sm" disabled={!view.canUndo} onClick={() => act({ type: 'undo' })}>
                    <IconArrowBackUp /> Undo
                  </Button>
                  <Button size="sm" disabled={none} onClick={() => act({ type: 'applyPlan' })}>
                    {none ? 'Plan applied' : 'Apply plan'}
                  </Button>
                </span>
              </div>
            }
          >
            <DataTable
              label="Planned dispatch per hour from now to midnight"
              columns={AEMS_PLAN_COLUMNS}
              rows={rows}
              rowKey={(row) => String(row.hour)}
              rowTone={(row) => (row.planned.unserved > 0 ? 'critical' : row.planned.n1Margin < 0 ? 'warning' : undefined)}
              onRowClick={(row) => act({ type: 'setHour', hour: row.hour })}
              selectedKey={String(selected.hour)}
              density="comfortable"
              flush
            />
          </Panel>
          <div className="col-span-4 flex min-h-0 flex-col gap-4">
            <Panel title="Cost per hour" subtitle="Plan against the current dispatch" className="min-h-0 flex-1">
              <TrendLine
                label="Cost per hour from now to midnight, plan against the current dispatch, with the selected hour marked"
                series={[
                  { id: 'plan', label: 'Plan', values: rows.map((row) => Math.round(row.planned.cost)), tone: 'accent' },
                  { id: 'current', label: 'Current dispatch', values: rows.map((row) => Math.round(row.current.cost)), tone: 'neutral', dashed: true },
                ]}
                labels={rows.map((row) => hourLabel(row.hour))}
                unit="€/h"
                decimals={0}
                cursor={selected.hour - AEMS_NOW}
                highlightLast={false}
                height={210}
              />
            </Panel>
            <Panel title={`Supply at ${hourLabel(selected.hour)}`} subtitle={`Spare after the worst single loss: ${aemsSigned(selected.planned.n1Margin)} MW planned, ${aemsSigned(selected.current.n1Margin)} MW now`} className="min-h-0 flex-1">
              <Bars
                label={`Supply by source at ${hourLabel(selected.hour)}, plan against the current dispatch`}
                categories={SOURCE_IDS.map((id) => AEMS_META[id].label)}
                series={[
                  { id: 'current', label: 'Current dispatch', values: supply(selected.current), tone: 'neutral' },
                  { id: 'plan', label: 'Plan', values: supply(selected.planned), tone: 'accent' },
                ]}
                unit="MW"
                decimals={0}
                height={200}
              />
            </Panel>
          </div>
        </div>
      </AppFrame>
    </LookScope>
  );
}

function AemsNodeRow({ node, selected, act }: { node: NodeView; selected: boolean; act: AemsDispatch }) {
  const meta = AEMS_META[node.id];
  return (
    <ListRow
      leading={
        <IconChip tone={meta.family} size="sm">
          {meta.icon}
        </IconChip>
      }
      title={meta.label}
      meta={
        <span data-tone={node.tone} className="flex items-center gap-1 text-(--t-ink) [&>svg]:size-3.5">
          {AEMS_TONE_ICON[node.tone]} {node.state}
        </span>
      }
      trailing={<span className="text-lg font-semibold tabular-nums">{aemsOne(node.mw)} MW</span>}
      tone={node.tone === 'success' || node.tone === 'info' ? 'neutral' : node.tone}
      selected={selected}
      onClick={() => act({ type: 'select', node: node.id })}
    />
  );
}

function AemsEnergyManagementTablet() {
  const { state, view, act } = useAems([{ type: 'triggerEvent', event: 'grid-outage' }, { type: 'select', node: 'gtg2' }]);
  const { current, headline } = view;
  const meta = AEMS_META[state.selected];
  const tone: Tone = headline.unserved > 0 ? 'critical' : current.shedMw > 0 ? 'warning' : 'accent';
  return (
    <LookScope look="glass" className="mx-auto w-full max-w-[780px]">
      <Canvas className="flex flex-col gap-4 rounded-[32px]">
        <AemsLive state={state} />
        <header className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-(--kit-text-2)">AEMS · operator tablet</p>
            <p className="text-2xl font-semibold tracking-tight">{current.gridOut ? 'Islanded from the grid' : headline.unserved > 0 ? 'Load is unserved' : 'Microgrid in balance'}</p>
          </div>
          <AemsStepper view={view} act={act} />
        </header>
        <Panel tone={tone}>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-6">
            <div>
              <p className="text-5xl leading-none font-semibold tracking-tight tabular-nums">
                {aemsOne(headline.served)} <span className="text-xl font-medium tracking-normal text-(--kit-text-2)">of {aemsOne(headline.demand)} MW served</span>
              </p>
              <p className="mt-3 text-base text-(--kit-text-2) tabular-nums">
                {current.shedMw > 0.05 ? `${formatMw(current.shedMw)} is shed. ` : 'Nothing is shed. '}
                {headline.unserved > 0 ? `${formatMw(headline.unserved)} is unserved. ` : ''}
                {aemsEuro(headline.cost)} per hour, {formatNumber(headline.co2Intensity)} kg CO₂ per MWh.
              </p>
            </div>
            <div className="flex gap-5">
              <RingGauge label="Reserve margin" value={Math.min(100, headline.reserveMargin)} size={96} tone={headline.reserveMargin < 15 ? 'warning' : 'success'} />
              <RingGauge label="Renewable" value={headline.renewableShare} size={96} tone="teal" />
              <RingGauge label="Battery" value={current.socEnd} size={96} tone="green" />
            </div>
          </div>
        </Panel>
        <Panel title="What if" subtitle="Rehearse a failure. Nothing is sent to the plant." actions={<AemsWhatIf state={state} act={act} />} tone={state.event === 'none' ? 'neutral' : 'warning'}>
          {state.event === 'none' ? <p className="text-sm text-(--kit-text-2)">Pick an event to see the spinning reserve, the battery and the load shedding respond in order.</p> : <AemsResponseList steps={view.response} />}
        </Panel>
        <div className="grid grid-cols-2 gap-4">
          <Panel title="Sources" subtitle={`${formatMw(current.supply)} into the bus`} padding="tight">
            <div className="flex flex-col gap-1">
              {view.nodes
                .filter((node) => node.kind === 'source')
                .map((node) => (
                  <AemsNodeRow key={node.id} node={node} selected={node.id === state.selected} act={act} />
                ))}
            </div>
          </Panel>
          <div className="flex flex-col gap-4">
            <Panel title="Loads" subtitle={`${formatMw(current.served)} out of the bus`} padding="tight">
              <div className="flex flex-col gap-1">
                {view.nodes
                  .filter((node) => node.kind === 'load')
                  .map((node) => (
                    <AemsNodeRow key={node.id} node={node} selected={node.id === state.selected} act={act} />
                  ))}
              </div>
            </Panel>
          </div>
        </div>
        <Panel title={meta.name} subtitle={`${meta.tag} · ${aemsNode(view, state.selected).state}`} icon={<IconChip tone={meta.family}>{meta.icon}</IconChip>} tone="accent">
          <AemsControls state={state} view={view} act={act} size="lg" />
        </Panel>
      </Canvas>
    </LookScope>
  );
}

function AemsEnergyManagementFlow() {
  const { state, view, act } = useAems([{ type: 'setHour', hour: 19 }, { type: 'select', node: 'wind' }]);
  const [animate, setAnimate] = useState(false);
  return (
    <LookScope look="glass">
      <Canvas className="flex flex-col items-center gap-4">
        <AemsLive state={state} />
        <div className="flex w-full items-center justify-between gap-4">
          <p className="text-sm text-(--kit-text-2)">
            Forecast for {hourLabel(view.hour)}: the battery discharges into the evening peak. <TagId>{AEMS_META[state.selected].tag}</TagId> is selected.
          </p>
          <Switch label="Animate flow" checked={animate} onCheckedChange={setAnimate} />
        </div>
        <AemsFlow view={view} selected={state.selected} act={act} animate={animate} width={860} height={500} />
      </Canvas>
    </LookScope>
  );
}

function AemsEnergyManagementTimeline() {
  const { state, view, act } = useAems([{ type: 'toggleGenerator', id: 'gtg1' }, { type: 'setHour', hour: 17 }]);
  return (
    <LookScope look="glass" className="w-full">
      <Canvas className="h-[380px]">
        <AemsLive state={state} />
        <Panel title="24-hour dispatch" subtitle="GTG-1 tripped by hand at 14:00: the forecast runs short" actions={<AemsStepper view={view} act={act} />}>
          <AemsTimeline view={view} act={act} height={170} />
        </Panel>
      </Canvas>
    </LookScope>
  );
}

function AemsEnergyManagementBalance() {
  const { view } = useAems([{ type: 'setBattery', mode: 'charge' }, { type: 'setGrid', value: -5 }, { type: 'toggleGenerator', id: 'gtg2' }]);
  const { current } = view;
  return (
    <LookScope look="glass" className="w-full">
      <Canvas className="flex h-[380px] flex-col justify-center">
        <Panel title="Balance" subtitle={`${hourLabel(view.hour)}, exporting and charging`} className="h-auto">
          <div className="flex flex-col gap-4">
            <p className="text-4xl leading-none font-semibold tracking-tight tabular-nums">
              {aemsOne(current.supply)} <span className="text-base font-medium tracking-normal text-(--kit-text-2)">MW in and out</span>
            </p>
            <dl className="grid grid-cols-3 gap-3 border-y border-(--kit-rule) py-2.5">
              <AemsFact label="Load served" value={formatMw(current.served)} />
              <AemsFact label="Export" value={formatMw(current.gridExport)} />
              <AemsFact label="Charging" value={formatMw(current.charge)} />
            </dl>
            <AemsBar
              label="Supply"
              total={current.supply}
              parts={[
                { id: 'gas', label: 'Gas turbines', value: current.gtg1 + current.gtg2, color: toneLine('purple') },
                { id: 'wind', label: 'Wind', value: current.wind, color: toneLine('teal') },
                { id: 'solar', label: 'Solar', value: current.solar, color: toneLine('amber') },
              ]}
            />
            <AemsBar
              label="Use"
              total={current.supply}
              parts={[
                { id: 'load', label: 'Load served', value: current.served, color: toneLine('sky') },
                { id: 'export', label: 'Export', value: current.gridExport, color: toneLine('blue') },
                { id: 'charge', label: 'Charging', value: current.charge, color: toneLine('green') },
              ]}
            />
          </div>
        </Panel>
      </Canvas>
    </LookScope>
  );
}

function AemsEnergyManagementInspector() {
  const { state, view, act } = useAems([{ type: 'select', node: 'gtg1' }]);
  return (
    <LookScope look="glass" className="w-full">
      <Canvas className="h-[560px]">
        <AemsLive state={state} />
        <AemsInspector state={state} view={view} act={act} />
      </Canvas>
    </LookScope>
  );
}

function AemsEnergyManagementOptimiser() {
  const { state, view, act } = useAems([{ type: 'setObjective', objective: 'carbon' }]);
  return (
    <LookScope look="glass" className="w-full">
      <Canvas className="h-[560px]">
        <AemsLive state={state} />
        <AemsOptimiser state={state} view={view} act={act} />
      </Canvas>
    </LookScope>
  );
}

function AemsEnergyManagementResponse() {
  const { state, view, act } = useAems([{ type: 'triggerEvent', event: 'gtg1-trip' }]);
  return (
    <LookScope look="glass" className="w-full">
      <Canvas className="h-[560px]">
        <AemsLive state={state} />
        <Panel
          title={state.event === 'none' ? 'What if' : `Response to ${AEMS_EVENT_PHRASE[state.event]}`}
          subtitle="In the order the plant acts"
          tone={state.event === 'none' ? 'neutral' : 'warning'}
          footer={<AemsWhatIf state={state} act={act} />}
        >
          {state.event === 'none' ? <p className="text-sm text-(--kit-text-2)">No event is active. Trip GTG-1 or open the grid tie to rehearse the response.</p> : <AemsResponseList steps={view.response} />}
        </Panel>
      </Canvas>
    </LookScope>
  );
}

function AemsEnergyManagementHeadline() {
  const { state, view, act } = useAems([{ type: 'setHour', hour: 3 }]);
  return (
    <LookScope look="glass" className="w-full">
      <Canvas className="flex h-[360px] flex-col justify-center gap-4">
        <AemsLive state={state} />
        <div className="flex items-center justify-between gap-3">
          <AemsKindPill view={view} />
          <AemsStepper view={view} act={act} />
        </div>
        <AemsHeadline view={view} />
      </Canvas>
    </LookScope>
  );
}

const AEMS_STATE_WORDS: { tone: ModelTone; words: string; meaning: string }[] = [
  { tone: 'success', words: 'Running, Generating, Served', meaning: 'Doing its job inside its limits' },
  { tone: 'info', words: 'Charging, Discharging, Importing, Exporting', meaning: 'Power is moving on purpose' },
  { tone: 'neutral', words: 'Standby, Holding, Idle, No sun', meaning: 'Available, carrying nothing' },
  { tone: 'warning', words: 'At maximum, Curtailed, Shed, Auto shed, Import at limit', meaning: 'A limit or an intervention is in play' },
  { tone: 'critical', words: 'Tripped, Outage, Under-supplied', meaning: 'Capacity or load has been lost' },
];

function AemsEnergyManagementStates() {
  return (
    <LookScope look="glass" className="w-full">
      <Canvas className="h-[360px]">
        <Panel title="State words" subtitle="Every node says its state as a word with an icon; colour only repeats it">
          <ul className="flex flex-col">
            {AEMS_STATE_WORDS.map((entry) => (
              <li key={entry.tone} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 border-b border-(--kit-rule) py-2 last:border-b-0">
                <span className="pt-0.5">
                  <AemsStepIcon tone={entry.tone} />
                </span>
                <span>
                  <span className="block text-sm font-semibold">{entry.words}</span>
                  <span className="block text-xs text-(--kit-text-2)">{entry.meaning}</span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      </Canvas>
    </LookScope>
  );
}

export default definePage({
  id: 'aems-energy-management',
  title: 'AEMS energy management',
  summary:
    'An advanced energy management system for a site microgrid: a live power-flow diagram from gas turbines, wind, solar, battery and grid through the main bus to the loads, a 24-hour dispatch timeline to scrub, an inspector with controls for every node, and an optimiser that proposes, applies and undoes a dispatch. One tested model drives every figure.',
  guidance: {
    use: [
      'For the control room or energy desk of a site that runs its own generation beside a grid connection.',
      'Let one model compute every flow, so a trip, a curtailment or a plan keeps supply equal to load plus export plus charging.',
      'Say every state in words with an icon, and announce each change; line thickness and labels both carry megawatts.',
      'Keep what-if events and operator overrides visibly different from live operation, with undo and reset in reach.',
    ],
    avoid: [
      'A row of KPI tiles over a chart: the flow is the picture, the figures belong in a sentence.',
      'Flow animation that is on by default, or that is the only way to read direction.',
      'Controls that change a number on screen without rebalancing the rest of the system.',
      'Showing forecast hours in the same weight as recorded ones.',
    ],
  },
  source,
  sections: [
    {
      id: 'dashboard',
      title: 'Dashboard',
      description: 'Scrub the timeline, select a node to inspect and control it, switch the optimiser objective and apply its plan, or rehearse a trip or a grid outage.',
      specimens: [
        {
          id: 'AemsEnergyManagementSignature',
          title: 'Live energy-flow canvas',
          note: 'Pick it as the main screen of an energy management system: the flow diagram leads, the timeline is docked below and the optimiser sits in a rail.',
          origin: 'custom',
          size: 'full',
          align: 'stretch',
          bleed: true,
          uses: [
            'kit/aems-energy-management/energyModel.ts',
            'kit/aems-energy-management/PowerFlow.tsx',
            'kit/aems-energy-management/DispatchTimeline.tsx',
            'kit/Panel.tsx',
            'kit/TrendLine.tsx',
            'kit/StatusPill.tsx',
            'looks/LookScope.tsx',
          ],
          Component: AemsEnergyManagementSignature,
        },
      ],
    },
    {
      id: 'variations',
      title: 'Other screens',
      description: 'The same model behind a planning desk and behind a tablet in the field.',
      specimens: [
        {
          id: 'AemsEnergyManagementDayAhead',
          title: 'Day-ahead plan review',
          note: 'Pick it for the planner who approves a dispatch: the plan as a table per hour, its cost against the current dispatch, and the selected hour compared source by source.',
          origin: 'custom',
          size: 'full',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-energy-management/energyModel.ts', 'kit/AppFrame.tsx', 'kit/DataTable.tsx', 'kit/TrendLine.tsx', 'kit/Bars.tsx', 'kit/Delta.tsx', 'looks/LookScope.tsx'],
          Component: AemsEnergyManagementDayAhead,
        },
        {
          id: 'AemsEnergyManagementTablet',
          title: 'Operator tablet',
          note: 'Pick it for an operator on a tablet during an upset: what is served, the response in order, and large controls for the node in hand.',
          origin: 'custom',
          size: 'full',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-energy-management/energyModel.ts', 'kit/Panel.tsx', 'kit/RingGauge.tsx', 'kit/ListRow.tsx', 'kit/IconChip.tsx', 'looks/LookScope.tsx'],
          Component: AemsEnergyManagementTablet,
        },
      ],
    },
    {
      id: 'parts',
      title: 'Parts',
      description: 'The panels of the screen on their own, each on its own copy of the model.',
      specimens: [
        {
          id: 'AemsEnergyManagementFlow',
          title: 'Power-flow diagram',
          note: 'Pick it wherever sources, a bus and loads must be read at once; the switch moves dashes along the lines.',
          origin: 'custom',
          size: 'full',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-energy-management/PowerFlow.tsx', 'kit/aems-energy-management/energyModel.ts', 'looks/LookScope.tsx'],
          Component: AemsEnergyManagementFlow,
        },
        {
          id: 'AemsEnergyManagementTimeline',
          title: 'Dispatch timeline',
          note: 'Pick it to scrub a day of dispatch: stacked supply per hour, demand as a line, and a marker on every hour that runs short.',
          origin: 'custom',
          size: 'lg',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-energy-management/DispatchTimeline.tsx', 'kit/Panel.tsx', 'looks/LookScope.tsx'],
          Component: AemsEnergyManagementTimeline,
        },
        {
          id: 'AemsEnergyManagementBalance',
          title: 'Balance bars',
          note: 'Pick it to prove the hour adds up: supply and use as two bars of equal length.',
          origin: 'custom',
          size: 'sm',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-energy-management/energyModel.ts', 'kit/Panel.tsx', 'looks/LookScope.tsx'],
          Component: AemsEnergyManagementBalance,
        },
        {
          id: 'AemsEnergyManagementInspector',
          title: 'Node inspector',
          note: 'Pick it for the detail of one source or load: its figure, day trend with limits, capacity and its control.',
          origin: 'custom',
          size: 'sm',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-energy-management/energyModel.ts', 'kit/Panel.tsx', 'kit/TrendLine.tsx', 'kit/StatusPill.tsx', 'looks/LookScope.tsx'],
          Component: AemsEnergyManagementInspector,
        },
        {
          id: 'AemsEnergyManagementOptimiser',
          title: 'Optimiser rail',
          note: 'Pick it to offer a recommended dispatch as a diff with its savings, and to apply, undo or reset it.',
          origin: 'custom',
          size: 'sm',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-energy-management/energyModel.ts', 'kit/Panel.tsx', 'looks/LookScope.tsx'],
          Component: AemsEnergyManagementOptimiser,
        },
        {
          id: 'AemsEnergyManagementResponse',
          title: 'Event response',
          note: 'Pick it to rehearse a failure: the cause, the reserve, the battery and the shedding order, step by step.',
          origin: 'custom',
          size: 'sm',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-energy-management/energyModel.ts', 'kit/Panel.tsx', 'looks/LookScope.tsx'],
          Component: AemsEnergyManagementResponse,
        },
        {
          id: 'AemsEnergyManagementHeadline',
          title: 'Headline sentence',
          note: 'Pick it instead of KPI tiles when seven figures should read as one statement about the hour.',
          origin: 'custom',
          size: 'md',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-energy-management/energyModel.ts', 'kit/StatusPill.tsx', 'looks/LookScope.tsx'],
          Component: AemsEnergyManagementHeadline,
        },
        {
          id: 'AemsEnergyManagementStates',
          title: 'State vocabulary',
          note: 'Pick it as the legend of the diagram: which words a node can say and what each tone means.',
          origin: 'custom',
          size: 'md',
          align: 'stretch',
          bleed: true,
          uses: ['kit/Panel.tsx', 'looks/LookScope.tsx'],
          Component: AemsEnergyManagementStates,
        },
      ],
    },
  ],
});
