import { Button } from '@cognite/aura/components/button';
import { CheckboxItem, CheckboxItemControl, CheckboxItemLabel } from '@cognite/aura/components/checkbox';
import { Input } from '@cognite/aura/components/input';
import {
  SegmentedControl,
  SegmentedControlButton,
  SegmentedControlList,
} from '@cognite/aura/components/segmented-control';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@cognite/aura/components/select';
import { Switch } from '@cognite/aura/components/switch';
import {
  IconAdjustments,
  IconAlertOctagon,
  IconAlertTriangle,
  IconArrowBackUp,
  IconChevronLeft,
  IconChevronRight,
  IconCircleCheck,
  IconCircleMinus,
  IconPlayerSkipBack,
  IconPlayerSkipForward,
  IconRefresh,
  IconSend,
  IconTool,
  IconWind,
} from '@cognite/aura/icons';
import { useMemo, useReducer, useState } from 'react';
import type { Dispatch as ReactDispatch, ReactNode } from 'react';

import { compassSector } from '../../../library/kit/aems-air-emissions/compass';
import {
  AVERAGING_IDS,
  AVERAGING_NAMES,
  CAUSES,
  DRIFT_LIMIT,
  HOURS,
  NOTIFY_WITHIN,
  POLLUTANT_IDS,
  POLLUTANTS,
  STATUS_NAMES,
  createEmissionReducer,
  deriveView,
  formatConc,
  formatMass,
  formatRate,
  formatValue,
  hourLabel,
  initialEmissionState,
  pointSeries,
  valueUnit,
  type AnalyserStatus,
  type AveragingId,
  type EmissionAction,
  type EmissionState,
  type EmissionView,
  type EventStatus,
  type EventView,
  type ModelTone,
  type PointData,
  type PointKind,
  type PointSpec,
  type PointView,
  type PollutantId,
  type SiteProfile,
  type Stability,
  type Wind,
} from '../../../library/kit/aems-air-emissions/emissionModel';
import { HourScrubber } from '../../../library/kit/aems-air-emissions/HourScrubber';
import { LimitTrend } from '../../../library/kit/aems-air-emissions/LimitTrend';
import { PlotPlan, PlumeLegend, type PlanArea, type PlanLine, type PlanMarker, type PlanPoint } from '../../../library/kit/aems-air-emissions/PlotPlan';
import { Canvas } from '../../../library/kit/Canvas';
import { DataTable, type DataTableColumn } from '../../../library/kit/DataTable';
import { Meter } from '../../../library/kit/Meter';
import { Panel } from '../../../library/kit/Panel';
import { RingGauge } from '../../../library/kit/RingGauge';
import { StatusPill } from '../../../library/kit/StatusPill';
import { TagId } from '../../../library/kit/TagId';
import { formatNumber } from '../../../library/kit/tones';
import { TrendLine } from '../../../library/kit/TrendLine';
import { LookScope } from '../../../library/looks/LookScope';
import { createRandom, makeValues } from '../../data/series';
import { definePage } from '../../types';

import source from './aems-air-emissions.tsx?raw';

/** Hour of day of the first hour on screen: the data ends at 14:00. */
const AEMS_START_HOUR = 14;

type AemsFactors = Partial<Record<PollutantId, readonly [base: number, elv: number]>>;
type AemsSource = { id: string; name: string; tag: string; kind: PointKind; x: number; y: number; height: number; refO2: number | null; o2: number; flow: number; method: 'cems' | 'calculated'; process: string; load: number; factors: AemsFactors };

const AEMS_TURBINE: AemsFactors = { nox: [34, 50], co: [22, 100], so2: [6.4, 10], pm: [1.1, 5], voc: [1.5, 10], ch4: [4, 20], co2: [62000, 80000] };
const AEMS_FLARE: AemsFactors = { nox: [120, 200], co: [520, 1000], so2: [60, 150], pm: [20, 50], voc: [210, 500], ch4: [380, 800], co2: [180000, 250000] };

const AEMS_SOURCES: AemsSource[] = [
  { id: 'gt1', name: 'Gas turbine 1 stack', tag: '80-GT-1001', kind: 'turbine', x: 120, y: 30, height: 45, refO2: 15, o2: 14.6, flow: 520000, method: 'cems', process: 'GT-1 load', load: 0.86, factors: AEMS_TURBINE },
  { id: 'gt2', name: 'Gas turbine 2 stack', tag: '80-GT-1002', kind: 'turbine', x: 235, y: 30, height: 45, refO2: 15, o2: 14.9, flow: 520000, method: 'cems', process: 'GT-2 load', load: 0.78, factors: { ...AEMS_TURBINE, nox: [41, 50], co: [31, 100] } },
  { id: 'hpFlare', name: 'HP flare', tag: '43-FL-0001', kind: 'flare', x: 430, y: 300, height: 80, refO2: null, o2: 20.9, flow: 30000, method: 'calculated', process: 'HP flare gas flow', load: 0.07, factors: AEMS_FLARE },
  { id: 'lpFlare', name: 'LP flare', tag: '43-FL-0002', kind: 'flare', x: 360, y: 410, height: 55, refO2: null, o2: 20.9, flow: 12000, method: 'calculated', process: 'LP flare gas flow', load: 0.1, factors: AEMS_FLARE },
  { id: 'heater', name: 'Fired heater', tag: '25-FH-2001', kind: 'heater', x: -205, y: 25, height: 30, refO2: 3, o2: 3.6, flow: 60000, method: 'cems', process: 'Heater duty', load: 0.82, factors: { nox: [72, 100], co: [35, 100], so2: [24, 35], pm: [1.5, 5], voc: [1, 10], ch4: [1.5, 10], co2: [165000, 200000] } },
  { id: 'hotOil', name: 'Hot-oil heater', tag: '41-FH-3001', kind: 'heater', x: -100, y: -35, height: 25, refO2: 3, o2: 4.1, flow: 38000, method: 'cems', process: 'Hot-oil duty', load: 0.74, factors: { nox: [61, 100], co: [48, 100], so2: [21, 35], pm: [2.1, 5], voc: [1.2, 10], ch4: [1.8, 10], co2: [165000, 200000] } },
  { id: 'glycol', name: 'Glycol regenerator vent', tag: '24-VT-1201', kind: 'vent', x: -255, y: 265, height: 12, refO2: null, o2: 20.9, flow: 900, method: 'calculated', process: 'Glycol circulation', load: 0.9, factors: { voc: [8200, 12000], ch4: [5200, 9000], co2: [300000, 400000] } },
  { id: 'tanks', name: 'Tank vents', tag: '21-TK-3300', kind: 'vent', x: -150, y: -255, height: 15, refO2: null, o2: 20.9, flow: 600, method: 'calculated', process: 'Tank breathing rate', load: 0.6, factors: { voc: [14500, 20000], ch4: [2100, 4000] } },
  { id: 'diesel', name: 'Diesel generator', tag: '80-DG-0001', kind: 'engine', x: 275, y: -55, height: 10, refO2: 15, o2: 13.2, flow: 9000, method: 'calculated', process: 'Generator load', load: 0, factors: { nox: [900, 1200], co: [250, 650], so2: [20, 60], pm: [25, 50], voc: [50, 150], co2: [70000, 90000] } },
];

/** Recorded upsets: a multiplier on load and on some pollutants for hours on screen (0–23). */
const AEMS_UPSETS: { point: string; from: number; to: number; load?: number; factor: Partial<Record<PollutantId, number>> }[] = [
  { point: 'gt1', from: 5, to: 6, factor: { nox: 2.05, co: 2.6 } },
  { point: 'hpFlare', from: 13, to: 14, load: 0.85, factor: { co: 2.7, voc: 3.4, nox: 1.3, so2: 1.5 } },
  { point: 'heater', from: 17, to: 17, factor: { co: 3.9 } },
  { point: 'gt2', from: 21, to: 23, factor: { nox: 1.75 } },
  { point: 'diesel', from: 9, to: 9, load: 0.7, factor: {} },
];

const AEMS_STATUS: Record<string, Partial<Record<number, AnalyserStatus>>> = {
  gt1: { 2: 'maintenance' },
  gt2: { 11: 'calibration' },
  hotOil: { 8: 'fault', 9: 'fault', 10: 'fault' },
};

const AEMS_CHECKS: Record<string, PointData['lastCheck']> = {
  gt1: { hoursAgo: 38, zero: 0.4, span: 0.9 },
  gt2: { hoursAgo: 12, zero: 0.2, span: 0.5 },
  heater: { hoursAgo: 61, zero: 0.8, span: 1.6 },
  hotOil: { hoursAgo: 158, zero: 1.4, span: 2.6 },
};

/** Share of the cap the year would end on at today's rates, before any measure. */
const AEMS_CAP_USE: Record<PollutantId, number> = { nox: 0.97, so2: 1.06, co: 0.71, co2: 0.93, pm: 0.58, voc: 0.88, ch4: 0.76 };
const AEMS_MONTHS_ELAPSED = 8;
const AEMS_DAYS_REMAINING = 110;

function aemsStability(hourOfDay: number, speed: number): Stability {
  if (hourOfDay >= 22 || hourOfDay < 6) return speed < 4 ? 'F' : 'E';
  if (hourOfDay >= 9 && hourOfDay < 16) return speed < 4 ? 'B' : 'C';
  return 'D';
}

/** The Nordkapp site for the 48 hours to 14:00: nine emission points, their analysers, the wind and the caps. */
function aemsProfile(): SiteProfile {
  const span = HOURS * 2;
  const data: Record<string, PointData> = {};
  const points: PointSpec[] = AEMS_SOURCES.map((source, sourceIndex) => {
    const seed = 700 + sourceIndex * 20;
    const upsets = AEMS_UPSETS.filter((upset) => upset.point === source.id);
    const upsetAt = (index: number) => upsets.find((upset) => index - HOURS >= upset.from && index - HOURS <= upset.to);
    const steady = makeValues({ seed, points: span, base: source.load, amplitude: source.load * 0.06, noise: source.load * 0.03, cycles: 2, min: 0, max: 1, decimals: 3 });
    const load = steady.map((value, index) => upsetAt(index)?.load ?? value);
    const o2 = makeValues({ seed: seed + 1, points: span, base: source.o2, noise: source.refO2 === null ? 0 : 0.25, decimals: 2 });
    const random = createRandom(seed + 2);
    const peak = Array.from({ length: span }, () => Math.round((1.08 + random() * 0.3) * 100) / 100);
    const conc: PointData['conc'] = {};
    const limits: PointSpec['limits'] = {};
    const rolling12: PointData['rolling12'] = {};
    POLLUTANT_IDS.forEach((pollutant, pollutantIndex) => {
      const pair = source.factors[pollutant];
      if (!pair) return;
      const [base, elv] = pair;
      const wobble = makeValues({ seed: seed + 3 + pollutantIndex, points: span, base: 1, amplitude: 0.05, noise: 0.045, cycles: 3, decimals: 4 });
      // Stored as measured: the model corrects it back to the reference oxygen.
      conc[pollutant] = wobble.map((value, index) => {
        const corrected = load[index] === 0 ? 0 : base * value * (upsetAt(index)?.factor[pollutant] ?? 1);
        const measured = source.refO2 === null ? corrected : (corrected * (20.9 - o2[index])) / (20.9 - source.refO2);
        return Math.round(measured * 100) / 100;
      });
      const yearHours = source.kind === 'engine' ? 120 : 8760 * 0.92;
      limits[pollutant] = { elv, annual: Math.round(elv * source.flow * Math.max(source.load, 0.5) * yearHours * 1e-9 * 100) / 100 };
      rolling12[pollutant] = Math.round(base * source.flow * Math.max(source.load, source.kind === 'engine' ? 0.5 : 0) * yearHours * 1e-9 * 100) / 100;
    });
    const status = Array.from({ length: span }, (_, index): AnalyserStatus => AEMS_STATUS[source.id]?.[index - HOURS] ?? 'valid');
    data[source.id] = { load, o2, conc, peak, status, lastCheck: AEMS_CHECKS[source.id] ?? { hoursAgo: 0, zero: 0, span: 0 }, rolling12 };
    return { id: source.id, name: source.name, tag: source.tag, kind: source.kind, x: source.x, y: source.y, height: source.height, refO2: source.refO2, flow: source.flow, method: source.method, process: source.process, limits };
  });

  const direction = makeValues({ seed: 761, points: span, base: 322, amplitude: 30, noise: 8, cycles: 1.5, decimals: 0 });
  const speed = makeValues({ seed: 762, points: span, base: 5.6, amplitude: 2.2, noise: 0.7, cycles: 2, min: 1.5, max: 12 });
  const wind: Wind[] = direction.map((dir, index) => ({ dir: (dir + 360) % 360, speed: speed[index], stability: aemsStability((AEMS_START_HOUR + index) % 24, speed[index]) }));

  const base: SiteProfile = {
    points,
    data,
    wind,
    stations: [
      { id: 'aq-n', name: 'AQ-1 north fence', x: 40, y: 480 },
      { id: 'aq-e', name: 'AQ-2 east fence', x: 520, y: 60 },
      { id: 'aq-s', name: 'AQ-3 south fence', x: 60, y: -470 },
      { id: 'aq-w', name: 'AQ-4 west fence', x: -380, y: -20 },
    ],
    receptors: [
      { id: 'camp', name: 'Accommodation', x: 400, y: -360 },
      { id: 'village', name: 'Rypefjord village', x: 1500, y: -820 },
    ],
    annual: { nox: { cap: 1, monthly: [] }, so2: { cap: 1, monthly: [] }, co: { cap: 1, monthly: [] }, co2: { cap: 1, monthly: [] }, pm: { cap: 1, monthly: [] }, voc: { cap: 1, monthly: [] }, ch4: { cap: 1, monthly: [] } },
    daysRemaining: AEMS_DAYS_REMAINING,
    startHour: AEMS_START_HOUR,
  };

  // Year to date and cap follow from today's site rate, so the tracker agrees with the stacks.
  const annual = { ...base.annual };
  POLLUTANT_IDS.forEach((pollutant, index) => {
    const daily = points.reduce((sum, point) => sum + pointSeries(base, point.id, pollutant, 'hour', { calibrations: {}, substituted: [point.id] }).rates.reduce<number>((total, rate) => total + (rate ?? 0), 0), 0) / 1000;
    const season = makeValues({ seed: 780 + index, points: AEMS_MONTHS_ELAPSED, base: 1, amplitude: 0.06, noise: 0.04, decimals: 3 });
    let total = 0;
    const monthly = season.map((factor) => {
      total += daily * 30.4 * factor;
      return Math.round(total * 10) / 10;
    });
    annual[pollutant] = { cap: Math.round((total + daily * AEMS_DAYS_REMAINING) / AEMS_CAP_USE[pollutant]), monthly };
  });
  return { ...base, annual };
}

const AEMS_PROFILE = aemsProfile();
const AEMS_REDUCE = createEmissionReducer(AEMS_PROFILE);
const AEMS_HOURS = Array.from({ length: HOURS }, (_, hour) => hourLabel(AEMS_PROFILE, hour));
const AEMS_MONTHS = ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];

type AemsAct = ReactDispatch<EmissionAction>;
type AemsModel = { state: EmissionState; view: EmissionView; act: AemsAct };

/** One model instance: state, the view derived from it and the dispatcher. `seed` replays actions first. */
function useAems(seed: readonly EmissionAction[] = []): AemsModel {
  const [state, act] = useReducer(AEMS_REDUCE, seed, (actions) => actions.reduce(AEMS_REDUCE, initialEmissionState(AEMS_PROFILE, { point: 'gt2' })));
  const view = useMemo(() => deriveView(AEMS_PROFILE, state), [state]);
  return { state, view, act };
}

/** How each point is drawn: its short name, its symbol and where its chip sits. */
const AEMS_DRAW: Record<string, { label: string; symbol: PlanPoint['symbol']; side: NonNullable<PlanPoint['side']> }> = {
  gt1: { label: 'GT-1', symbol: 'stack', side: 'left' },
  gt2: { label: 'GT-2', symbol: 'stack', side: 'top' },
  hpFlare: { label: 'HP flare', symbol: 'flare', side: 'left' },
  lpFlare: { label: 'LP flare', symbol: 'flare', side: 'top' },
  heater: { label: 'Fired heater', symbol: 'stack', side: 'top' },
  hotOil: { label: 'Hot-oil heater', symbol: 'stack', side: 'bottom' },
  glycol: { label: 'Glycol vent', symbol: 'vent', side: 'top' },
  tanks: { label: 'Tank vents', symbol: 'vent', side: 'left' },
  diesel: { label: 'Diesel gen', symbol: 'stack', side: 'right' },
};

const AEMS_AREAS: PlanArea[] = [
  { id: 'inlet', label: 'Inlet and dehydration', x: -330, y: 180, width: 250, height: 250 },
  { id: 'compression', label: 'Gas compression', x: -50, y: 180, width: 310, height: 250 },
  { id: 'heat', label: 'Process heat', x: -330, y: -120, width: 300, height: 240 },
  { id: 'power', label: 'Power generation', x: 30, y: -120, width: 320, height: 240 },
  { id: 'storage', label: 'Storage', x: -330, y: -420, width: 370, height: 250 },
  { id: 'flare', label: 'Flare area', x: 310, y: 230, width: 160, height: 220 },
  { id: 'camp', x: 350, y: -400, width: 100, height: 70 },
  { id: 'tk1', x: -255, y: -335, radius: 42 },
  { id: 'tk2', x: -150, y: -255, radius: 46 },
  { id: 'tk3', x: -45, y: -340, radius: 42 },
];

const AEMS_LINES: PlanLine[] = [
  { id: 'fence', kind: 'fence', points: [[-360, -450], [-360, 470], [490, 470], [490, -450]] },
  { id: 'road', kind: 'road', points: [[490, -300], [530, -420], [560, -640], [640, -1100]] },
];

/** Where stations and receptors are drawn. The village is beyond the sheet, so it sits at the edge. */
const AEMS_PLACES: Record<string, { label: string; x?: number; y?: number; side: NonNullable<PlanMarker['side']>; beyond?: string }> = {
  'aq-n': { label: 'AQ-1', side: 'right' },
  'aq-e': { label: 'AQ-2', side: 'bottom' },
  'aq-s': { label: 'AQ-3', side: 'bottom' },
  'aq-w': { label: 'AQ-4', side: 'right' },
  camp: { label: 'Accommodation', side: 'bottom' },
  village: { label: 'Rypefjord village', x: 560, y: -640, side: 'left', beyond: '1.7 km south-east' },
};

function isAemsPollutant(value: unknown): value is PollutantId {
  return POLLUTANT_IDS.some((id) => id === value);
}

function isAemsAveraging(value: unknown): value is AveragingId {
  return AVERAGING_IDS.some((id) => id === value);
}

const AEMS_AVERAGING_SHORT: Record<AveragingId, string> = { instant: 'Instant', hour: '1 hour', day: '24 hours', year: '12 months' };

const AEMS_TONE_ICON: Record<ModelTone, ReactNode> = {
  success: <IconCircleCheck />,
  warning: <IconAlertTriangle />,
  critical: <IconAlertOctagon />,
  info: <IconAdjustments />,
  neutral: <IconCircleMinus />,
};

const AEMS_ANALYSER: Record<AnalyserStatus, { tone: ModelTone; icon: ReactNode }> = {
  valid: { tone: 'success', icon: <IconCircleCheck /> },
  calibration: { tone: 'info', icon: <IconAdjustments /> },
  maintenance: { tone: 'warning', icon: <IconTool /> },
  fault: { tone: 'critical', icon: <IconAlertOctagon /> },
};

const AEMS_EVENT_STATUS: Record<EventStatus, { word: string; tone: ModelTone; icon: ReactNode }> = {
  open: { word: 'Open', tone: 'critical', icon: <IconAlertOctagon /> },
  acknowledged: { word: 'Acknowledged', tone: 'warning', icon: <IconAlertTriangle /> },
  reported: { word: 'Reported', tone: 'success', icon: <IconCircleCheck /> },
};

function aemsPointName(id: string): string {
  return AEMS_PROFILE.points.find((point) => point.id === id)?.name ?? id;
}

const aemsPercent = (value: number | null): string => (value === null ? 'No data' : `${formatNumber(value, value < 10 ? 1 : 0)} %`);

/** A state as a word with its icon; colour only repeats it. */
function AemsState({ tone, children, className }: { tone: ModelTone; children: ReactNode; className?: string }) {
  return (
    <span data-tone={tone} className={`inline-flex items-center gap-1 font-medium whitespace-nowrap ${tone === 'success' || tone === 'neutral' ? 'text-(--kit-text-2)' : 'text-(--t-ink)'} [&>svg]:size-3.5 [&>svg]:shrink-0 ${className ?? ''}`}>
      {AEMS_TONE_ICON[tone]}
      {children}
    </span>
  );
}

/** State changes read out to assistive technology. */
function AemsLive({ state }: { state: EmissionState }) {
  return (
    <p role="status" aria-live="polite" className="sr-only">
      {state.announcement}
    </p>
  );
}

function AemsFigure({ children }: { children: ReactNode }) {
  return <strong className="text-lg font-semibold whitespace-nowrap text-(--kit-text) tabular-nums">{children}</strong>;
}

/** The headline as a sentence: compliance, open exceedances, worst point, availability, CO₂e and year to date. */
function AemsHeadline({ state, view }: AemsModel) {
  const { headline } = view;
  const spec = POLLUTANTS[state.pollutant];
  return (
    <p className="text-sm leading-7 text-(--kit-text-2)">
      <AemsFigure>
        {headline.inCompliance} of {headline.judged}
      </AemsFigure>{' '}
      points comply for {spec.label} on the {AVERAGING_NAMES[state.averaging].toLowerCase()} at {hourLabel(AEMS_PROFILE, view.hour)}.{' '}
      <AemsFigure>{headline.openExceedances}</AemsFigure> {headline.openExceedances === 1 ? 'exceedance is' : 'exceedances are'} open
      {headline.worst ? (
        <>
          ; the worst point, {aemsPointName(headline.worst.point)}, is at <AemsFigure>{aemsPercent(headline.worst.percent)}</AemsFigure> of its limit
        </>
      ) : null}
      . Data availability <AemsFigure>{formatNumber(headline.availability, 1)} %</AemsFigure>, <AemsFigure>{formatNumber(headline.co2e)} t</AemsFigure> CO₂e in 24 hours,{' '}
      <AemsFigure>
        {formatMass(state.pollutant, headline.toDate, false)} of {formatMass(state.pollutant, headline.cap)}
      </AemsFigure>{' '}
      {spec.label} this permit year.
    </p>
  );
}

function aemsPointValue(state: EmissionState, point: PointView): string {
  if (point.limit === null) return 'Not emitted';
  if (point.load === 0) return 'Not running';
  return formatValue(state.pollutant, state.averaging, point.value);
}

type AemsPlanProps = AemsModel & { width: number; height: number; origin: readonly [number, number]; scale?: number; rose: readonly [number, number]; animate?: boolean };

/** The model drawn on the plot plan. */
function AemsPlan({ state, view, act, width, height, origin, scale = 0.5, rose, animate = false }: AemsPlanProps) {
  const points: PlanPoint[] = view.points.map((point) => ({
    id: point.id,
    label: AEMS_DRAW[point.id].label,
    name: point.spec.name,
    symbol: AEMS_DRAW[point.id].symbol,
    side: AEMS_DRAW[point.id].side,
    x: point.spec.x,
    y: point.spec.y,
    value: aemsPointValue(state, point),
    state: point.state,
    tone: point.tone,
    plume: point.plume,
  }));
  const unit = 'µg/m³';
  const markers: PlanMarker[] = [...view.stations.map((item) => ({ ...item, kind: 'station' as const })), ...view.receptors.map((item) => ({ ...item, kind: 'receptor' as const }))].map((item) => ({
    id: item.id,
    kind: item.kind,
    label: AEMS_PLACES[item.id].label,
    x: AEMS_PLACES[item.id].x ?? item.x,
    y: AEMS_PLACES[item.id].y ?? item.y,
    side: AEMS_PLACES[item.id].side,
    beyond: AEMS_PLACES[item.id].beyond,
    value: `${formatNumber(item.value, item.value < 100 ? 1 : 0)} ${unit}`,
    state: item.percent === null ? '' : item.tone === 'success' ? aemsPercent(item.percent) : `${item.state}, ${aemsPercent(item.percent)}`,
    tone: item.tone,
  }));
  return (
    <PlotPlan
      label={`Plot plan of the Nordkapp plant at ${hourLabel(AEMS_PROFILE, view.hour)}: ${POLLUTANTS[state.pollutant].name.toLowerCase()} from nine emission points, with plumes, fence-line stations and receptors`}
      width={width}
      height={height}
      scale={scale}
      origin={origin}
      areas={AEMS_AREAS}
      lines={AEMS_LINES}
      points={points}
      markers={markers}
      wind={view.wind}
      rose={view.rose}
      rosePosition={rose}
      scaleBar={200}
      selectedId={state.point}
      onSelect={(point) => act({ type: 'selectPoint', point })}
      animate={animate}
    />
  );
}

/** The stack register: every emission point with its share of the limit, as one selectable list. */
function AemsRegister({ state, view, act }: AemsModel) {
  return (
    <ul aria-label="Stack register" className="flex flex-col">
      {view.points.map((point) => {
        const selected = point.id === state.point;
        const share = Math.min(100, Math.max(0, point.percent ?? 0));
        return (
          <li key={point.id} className="border-b border-(--kit-rule) last:border-b-0">
            <button
              type="button"
              aria-pressed={selected}
              aria-label={`${point.spec.name}: ${point.limit === null ? 'not emitted' : `${aemsPercent(point.percent)} of limit`}, ${point.state}`}
              onClick={() => act({ type: 'selectPoint', point: point.id })}
              className={`flex w-full cursor-pointer flex-col gap-1 px-3 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-(--kit-ink) focus-visible:ring-inset ${selected ? 'bg-(--kit-ink) text-(--kit-halo)' : 'hover:bg-(--kit-rule)'}`}
            >
              <span className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-semibold whitespace-nowrap">{AEMS_DRAW[point.id].label}</span>
                <span className="text-sm font-semibold tabular-nums">{point.limit === null ? '–' : aemsPercent(point.percent)}</span>
              </span>
              <span className="flex items-center justify-between gap-2 text-xs">
                {selected ? (
                  <span className="flex items-center gap-1 font-medium whitespace-nowrap [&>svg]:size-3.5">
                    {AEMS_TONE_ICON[point.tone]}
                    {point.state}
                  </span>
                ) : (
                  <AemsState tone={point.tone}>{point.state}</AemsState>
                )}
                {point.status !== 'valid' ? <span className="whitespace-nowrap">{STATUS_NAMES[point.status]}</span> : null}
              </span>
              <span aria-hidden="true" className={`relative block h-1.5 border ${selected ? 'border-(--kit-halo)' : 'border-(--kit-ink)'}`}>
                <span className={`block h-full ${selected ? 'bg-(--kit-halo)' : point.tone === 'critical' ? 'bg-(--kit-line-critical)' : point.tone === 'warning' ? 'bg-(--kit-line-warning)' : 'bg-(--kit-ink)'}`} style={{ width: `${share}%` }} />
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function AemsFact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-(--kit-text-3)">{label}</dt>
      <dd className="text-sm font-medium tabular-nums">{children}</dd>
    </div>
  );
}

function aemsAgo(hours: number): string {
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
}

/** Compliance of the selected point: both figures, share of limit, trend against the limit, analyser and its actions. */
function AemsStack({ state, view, act, trendHeight = 128 }: AemsModel & { trendHeight?: number }) {
  const point = view.selected;
  const { inspector } = view;
  const { spec } = point;
  const analyser = AEMS_ANALYSER[point.status];
  const calculated = spec.method === 'calculated';
  const invalidHours = inspector.series.status.filter((status) => status !== 'valid').length;
  const filled = state.substituted.includes(point.id);
  const calibrating = (state.calibrations[point.id] ?? []).includes(view.hour);
  const emitted = point.limit !== null;
  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-base leading-5 font-semibold">{spec.name}</p>
          <p className="text-xs text-(--kit-text-2)">
            <TagId>{spec.tag}</TagId> · {spec.height} m release · {view.predicted ? 'predicted with what-if' : calculated ? 'calculated' : 'measured'}
          </p>
        </div>
        <StatusPill tone={point.tone} icon={AEMS_TONE_ICON[point.tone]}>
          {point.state}
        </StatusPill>
      </div>

      {emitted ? (
        <>
          <div>
            <p className="flex flex-wrap items-baseline gap-x-3 tabular-nums">
              <span className="text-3xl leading-9 font-semibold tracking-tight">
                {formatValue(state.pollutant, state.averaging, point.value, false)} <span className="text-sm font-medium tracking-normal text-(--kit-text-2)">{point.value === null ? '' : valueUnit(state.pollutant, state.averaging)}</span>
              </span>
              <span className="text-lg font-semibold">
                {formatRate(state.pollutant, point.rate, false)} <span className="text-sm font-medium text-(--kit-text-2)">{point.rate === null ? '' : POLLUTANTS[state.pollutant].rateUnit}</span>
              </span>
            </p>
            <p className="text-xs leading-4 text-(--kit-text-2) tabular-nums">
              {POLLUTANTS[state.pollutant].label}, {AVERAGING_NAMES[state.averaging].toLowerCase()} at {hourLabel(AEMS_PROFILE, view.hour)}.{' '}
              {spec.refO2 === null ? 'Not corrected for oxygen.' : `Measured ${formatConc(state.pollutant, inspector.measured)} at ${inspector.o2.toFixed(1)} % O₂, normalised to ${spec.refO2} % O₂.`}
            </p>
          </div>
          <dl className="grid grid-cols-3 gap-3 border-y border-(--kit-rule) py-2">
            <AemsFact label="Of limit">{aemsPercent(point.percent)}</AemsFact>
            <AemsFact label={point.margin !== null && point.margin < 0 ? 'Over by' : 'Margin'}>{point.margin === null ? 'No data' : formatValue(state.pollutant, state.averaging, Math.abs(point.margin))}</AemsFact>
            <AemsFact label="Time above">{point.hoursAbove} h of 24</AemsFact>
          </dl>
          <LimitTrend
            label={`${spec.name}, ${POLLUTANTS[state.pollutant].label} ${AVERAGING_NAMES[state.averaging].toLowerCase()} over 24 hours against its limit`}
            values={inspector.series.values.map((value) => (value === null ? null : value * POLLUTANTS[state.pollutant].scale))}
            labels={AEMS_HOURS}
            unit={valueUnit(state.pollutant, state.averaging)}
            limit={inspector.series.limit === null ? null : inspector.series.limit * POLLUTANTS[state.pollutant].scale}
            limitLabel="Limit"
            above={inspector.above}
            gaps={inspector.invalid.map((gap) => ({ from: gap.from, to: gap.to, reason: STATUS_NAMES[gap.status], substituted: gap.substituted }))}
            cursor={view.hour}
            height={trendHeight}
          />
        </>
      ) : (
        <p className="border-y border-(--kit-rule) py-3 text-sm text-(--kit-text-2)">
          This point does not release {POLLUTANTS[state.pollutant].name.toLowerCase()}, so the permit sets no limit for it here. Pick another pollutant to see its record.
        </p>
      )}

      <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
        <AemsFact label={calculated ? 'Method' : 'Analyser'}>{calculated ? 'Flow × emission factor' : <AemsState tone={analyser.tone}>{STATUS_NAMES[point.status]}</AemsState>}</AemsFact>
        <AemsFact label="Data availability, 24 h">{formatNumber(point.availability, 1)} %</AemsFact>
        <AemsFact label="Zero and span check">{calculated ? 'Not applicable' : `${aemsAgo(inspector.lastCheck.hoursAgo)} · ${inspector.lastCheck.zero.toFixed(1)} / ${inspector.lastCheck.span.toFixed(1)} %`}</AemsFact>
        <AemsFact label="Drift">{calculated ? 'Not applicable' : <AemsState tone={inspector.lastCheck.withinLimit ? 'success' : 'warning'}>{inspector.lastCheck.withinLimit ? `Inside ${DRIFT_LIMIT} %` : `Over ${DRIFT_LIMIT} %`}</AemsState>}</AemsFact>
        <AemsFact label={spec.process}>{formatNumber(point.load * 100)} %</AemsFact>
        <AemsFact label="Invalid hours">{invalidHours === 0 ? 'None' : `${invalidHours}${filled ? ', substituted' : ''}`}</AemsFact>
      </dl>

      <div className="mt-auto flex flex-col gap-1.5">
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" size="sm" disabled={calculated || calibrating} onClick={() => act({ type: 'startCalibration', point: point.id })}>
            <IconAdjustments /> Start calibration
          </Button>
          <Button variant="outline" size="sm" disabled={invalidHours === 0 || filled} onClick={() => act({ type: 'substitute', point: point.id })}>
            Substitute data
          </Button>
        </div>
        <p className="text-xs leading-4 text-(--kit-text-2)">
          {calculated
            ? 'Calculated from flow: there is no analyser to calibrate.'
            : calibrating
              ? `In calibration at ${hourLabel(AEMS_PROFILE, view.hour)}: that hour is invalid.`
              : invalidHours === 0
                ? `A calibration marks ${hourLabel(AEMS_PROFILE, view.hour)} invalid. No invalid hours to substitute.`
                : filled
                  ? 'Invalid hours carry flagged substitute values. They do not count as available.'
                  : `A calibration marks ${hourLabel(AEMS_PROFILE, view.hour)} invalid. ${invalidHours} invalid ${invalidHours === 1 ? 'hour' : 'hours'} can be substituted.`}
        </p>
      </div>
    </div>
  );
}

function AemsEventStatus({ status }: { status: EventStatus }) {
  const entry = AEMS_EVENT_STATUS[status];
  return (
    <span data-tone={entry.tone} className="inline-flex items-center gap-1 font-medium whitespace-nowrap text-(--t-ink) [&>svg]:size-3.5">
      {entry.icon}
      {entry.word}
    </span>
  );
}

const AEMS_EVENT_COLUMNS: DataTableColumn<EventView>[] = [
  {
    id: 'event',
    header: 'Exceedance',
    cell: (event) => (
      <span className="block text-left">
        <span className="block font-medium">
          {AEMS_DRAW[event.point].label}, {POLLUTANTS[event.pollutant].label}
        </span>
        <span className="block text-xs font-normal tabular-nums opacity-80">
          {hourLabel(AEMS_PROFILE, event.start)} · {event.hours} h · peak {Math.round(event.percent)} %
        </span>
      </span>
    ),
  },
  { id: 'status', header: 'Status', cell: (event) => <AemsEventStatus status={event.status} />, nowrap: true },
];

const AEMS_CAUSE_ITEMS = CAUSES.map((cause) => ({ value: cause, label: cause }));

/** The actions on one exceedance: acknowledge with a cause, add a note, notify the regulator against the deadline. */
function AemsEventActions({ event, act }: { event: EventView; act: AemsAct }) {
  const [cause, setCause] = useState<string>(CAUSES[1]);
  const [note, setNote] = useState('');
  const field = `aems-note-${event.id.replace(/[^a-z0-9]/gi, '-')}`;
  const due = event.deadline;
  return (
    <div className="flex flex-col gap-2.5">
      <div>
        <p className="text-sm font-semibold">
          {POLLUTANTS[event.pollutant].label} at {aemsPointName(event.point)}
        </p>
        <p className="text-xs leading-4 text-(--kit-text-2) tabular-nums">
          {hourLabel(AEMS_PROFILE, event.start)} to {hourLabel(AEMS_PROFILE, event.end + 1)}, {event.hours} h
          {event.ongoing ? ', still above' : ''}. Peak {formatConc(event.pollutant, event.peak)} against a 1-hour limit of {formatConc(event.pollutant, event.limit)}.
        </p>
      </div>
      {event.status === 'open' ? (
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-(--kit-text-2)">Cause</p>
            <Select items={AEMS_CAUSE_ITEMS} value={cause} onValueChange={setCause}>
              <SelectTrigger aria-label="Cause of the exceedance" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {AEMS_CAUSE_ITEMS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button size="sm" onClick={() => act({ type: 'acknowledge', event: event.id, cause })}>
            Acknowledge
          </Button>
        </div>
      ) : (
        <p className="text-sm">
          <span className="text-(--kit-text-2)">Cause: </span>
          {event.cause}
        </p>
      )}
      {event.notes.length > 0 ? (
        <ul aria-label="Notes" className="flex flex-col gap-1 border-l-2 border-(--kit-ink) pl-2 text-sm">
          {event.notes.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      ) : null}
      <form
        className="flex items-center gap-2"
        onSubmit={(submit) => {
          submit.preventDefault();
          act({ type: 'addNote', event: event.id, note });
          setNote('');
        }}
      >
        <label htmlFor={field} className="sr-only">
          Note on the exceedance
        </label>
        <Input id={field} value={note} onChange={(change) => setNote(change.target.value)} placeholder="Add a note" className="min-w-0 flex-1" />
        <Button type="submit" variant="outline" size="sm" disabled={note.trim() === ''}>
          Add
        </Button>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-(--kit-rule) pt-2">
        <p className="text-xs leading-4 text-(--kit-text-2) tabular-nums">
          {event.status === 'reported' ? (
            <AemsState tone="success">Regulator notified, {due} h before the deadline</AemsState>
          ) : (
            <>
              Notify the regulator within {NOTIFY_WITHIN} h of the start.
              <br />
              <AemsState tone={due <= 6 ? 'critical' : 'warning'}>
                {due} h left
              </AemsState>
              {event.status === 'open' ? ' · acknowledge first' : ''}
            </>
          )}
        </p>
        {event.status === 'reported' ? null : (
          <Button variant={event.status === 'acknowledged' ? 'default' : 'outline'} size="sm" disabled={event.status !== 'acknowledged'} onClick={() => act({ type: 'notify', event: event.id })}>
            <IconSend /> Notify
          </Button>
        )}
      </div>
    </div>
  );
}

/** The exceedance log: a selectable table that drives the map and the inspector, with the actions of the selected event. */
function AemsEvents({ state, view, act }: AemsModel) {
  const counts = { open: 0, acknowledged: 0, reported: 0 };
  for (const event of view.events) counts[event.status] += 1;
  return (
    <div className="flex flex-1 flex-col gap-3">
      <p className="text-xs leading-4 text-(--kit-text-2) tabular-nums">
        {view.events.length} exceedances of a 1-hour limit in 24 hours: {counts.open} open, {counts.acknowledged} acknowledged, {counts.reported} reported. Select one to bring the plan to it.
      </p>
      <div className="-mx-4 border-y border-(--kit-rule)">
        <DataTable label="Exceedance log" columns={AEMS_EVENT_COLUMNS} rows={view.events} rowKey={(event) => event.id} rowTone={(event) => AEMS_EVENT_STATUS[event.status].tone} onRowClick={(event) => act({ type: 'selectEvent', event: event.id })} selectedKey={state.event} density="compact" flush />
      </div>
      {view.event ? <AemsEventActions key={view.event.id} event={view.event} act={act} /> : <p className="text-sm text-(--kit-text-2)">No event selected. Pick a row, or step through the events on the time bar.</p>}
    </div>
  );
}

function isAemsCut(value: unknown): value is '0' | '10' | '20' | '30' {
  return value === '0' || value === '10' || value === '20' || value === '30';
}

/** The annual cap tracker: cumulative tonnes against the cap with a forecast, and a what-if to bend it. */
function AemsCap({ state, view, act, chartHeight = 176 }: AemsModel & { chartHeight?: number }) {
  const { cap } = view;
  const spec = POLLUTANTS[state.pollutant];
  const scaled = (values: readonly number[]): number[] => values.map((value) => Math.round(value * spec.scale * 10) / 10);
  const drafted = view.canApply;
  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <p className="tabular-nums">
          <span className="text-3xl leading-9 font-semibold tracking-tight">{formatMass(state.pollutant, cap.toDate, false)}</span>{' '}
          <span className="text-sm text-(--kit-text-2)">
            of {formatMass(state.pollutant, cap.cap)} {spec.label} cap
          </span>
        </p>
        <StatusPill tone={cap.tone} icon={AEMS_TONE_ICON[cap.tone]}>
          {cap.state}
        </StatusPill>
      </div>
      <p className="-mt-2 text-xs leading-4 text-(--kit-text-2) tabular-nums">
        Year end at today's rate: {formatMass(state.pollutant, cap.forecast)}, {aemsPercent(cap.forecastPercent)} of the cap{view.predicted ? ' with the applied what-if' : ''}.
        {drafted ? ` With the draft: ${formatMass(state.pollutant, cap.draftForecast)}, ${aemsPercent((cap.draftForecast / cap.cap) * 100)}.` : ''}
      </p>
      <TrendLine
        label={`${spec.name}, cumulative mass this permit year against the annual cap, with the forecast to year end`}
        series={[
          { id: 'measured', label: 'Measured', values: scaled(view.capSeries.measured), tone: 'accent' },
          { id: 'forecast', label: 'Forecast', values: scaled(view.capSeries.forecast), tone: 'neutral', dashed: true },
          ...(drafted ? [{ id: 'draft', label: 'With draft', values: scaled(view.capSeries.draft), tone: 'info' as const, dashed: true }] : []),
        ]}
        labels={AEMS_MONTHS}
        unit={spec.massUnit}
        decimals={0}
        limits={[{ value: Math.round(cap.cap * spec.scale), label: 'Cap', tone: 'critical' }]}
        yDomain={[0, Math.ceil((Math.max(cap.cap, cap.forecast) * spec.scale * 1.1) / 10) * 10]}
        highlightLast={false}
        height={chartHeight}
      />
      <div className="flex flex-col gap-2 border-t border-(--kit-rule) pt-2.5">
        <p className="text-sm font-semibold">What if</p>
        <div className="flex flex-col gap-1">
          <p className="text-sm">Reduce gas turbine load</p>
          <SegmentedControl
            value={String(state.draft.gtgCut)}
            onValueChange={(next) => {
              if (isAemsCut(next)) act({ type: 'setDraft', draft: { gtgCut: Number(next) } });
            }}
          >
            <SegmentedControlList size="small" aria-label="Gas turbine load reduction" className="w-full">
              <SegmentedControlButton value="0">None</SegmentedControlButton>
              <SegmentedControlButton value="10">10 %</SegmentedControlButton>
              <SegmentedControlButton value="20">20 %</SegmentedControlButton>
              <SegmentedControlButton value="30">30 %</SegmentedControlButton>
            </SegmentedControlList>
          </SegmentedControl>
        </div>
        <Switch label="Switch fuel gas to low-sulphur supply" checked={state.draft.lowSulphur} onCheckedChange={(checked) => act({ type: 'setDraft', draft: { lowSulphur: checked } })} />
        <Switch label="Route flare gas to recovery" checked={state.draft.flareRecovery} onCheckedChange={(checked) => act({ type: 'setDraft', draft: { flareRecovery: checked } })} />
        <div className="grid grid-cols-3 gap-2">
          <Button size="sm" disabled={!view.canApply} onClick={() => act({ type: 'applyScenario' })}>
            Apply
          </Button>
          <Button variant="outline" size="sm" disabled={!view.canUndo} onClick={() => act({ type: 'undoScenario' })}>
            <IconArrowBackUp /> Undo
          </Button>
          <Button variant="outline" size="sm" disabled={!view.canReset} onClick={() => act({ type: 'resetScenario' })}>
            <IconRefresh /> Reset
          </Button>
        </div>
        <p className="text-xs leading-4 text-(--kit-text-2)">
          {view.predicted
            ? 'Applied: rates, plumes and receptors show predicted values. The exceedance log stays on measured data.'
            : drafted
              ? 'Draft only. Apply to see predicted rates and plumes on the plan.'
              : 'Nothing applied. Compose a measure, then apply it.'}
        </p>
      </div>
      <ul aria-label="Year-end forecast per pollutant" className="mt-auto grid grid-cols-7 border border-(--kit-ink) text-center">
        {view.caps.map((item) => (
          <li key={item.pollutant} className="border-l border-(--kit-rule) first:border-l-0">
            <button
              type="button"
              aria-pressed={item.pollutant === state.pollutant}
              aria-label={`${POLLUTANTS[item.pollutant].name}: forecast ${aemsPercent(item.forecastPercent)} of cap, ${item.state}`}
              onClick={() => act({ type: 'setPollutant', pollutant: item.pollutant })}
              className={`flex w-full cursor-pointer flex-col items-center py-1 outline-none focus-visible:ring-2 focus-visible:ring-(--kit-ink) focus-visible:ring-inset ${item.pollutant === state.pollutant ? 'bg-(--kit-ink) text-(--kit-halo)' : 'hover:bg-(--kit-rule)'}`}
            >
              <span className="text-xs">{POLLUTANTS[item.pollutant].label}</span>
              <span className="flex items-center gap-0.5 text-xs font-semibold tabular-nums [&>svg]:size-3">
                {item.tone === 'success' ? null : AEMS_TONE_ICON[item.tone]}
                {Math.round(item.forecastPercent)}%
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AemsPollutantSwitch({ state, act }: Pick<AemsModel, 'state' | 'act'>) {
  return (
    <SegmentedControl
      value={state.pollutant}
      onValueChange={(next) => {
        if (isAemsPollutant(next)) act({ type: 'setPollutant', pollutant: next });
      }}
    >
      <SegmentedControlList size="small" aria-label="Pollutant">
        {POLLUTANT_IDS.map((id) => (
          <SegmentedControlButton key={id} value={id} aria-label={POLLUTANTS[id].name}>
            {POLLUTANTS[id].label}
          </SegmentedControlButton>
        ))}
      </SegmentedControlList>
    </SegmentedControl>
  );
}

function AemsAveragingSwitch({ state, act }: Pick<AemsModel, 'state' | 'act'>) {
  return (
    <SegmentedControl
      value={state.averaging}
      onValueChange={(next) => {
        if (isAemsAveraging(next)) act({ type: 'setAveraging', averaging: next });
      }}
    >
      <SegmentedControlList size="small" aria-label="Averaging period">
        {AVERAGING_IDS.map((id) => (
          <SegmentedControlButton key={id} value={id} aria-label={AVERAGING_NAMES[id]}>
            {AEMS_AVERAGING_SHORT[id]}
          </SegmentedControlButton>
        ))}
      </SegmentedControlList>
    </SegmentedControl>
  );
}

function AemsBarLabel({ children }: { children: ReactNode }) {
  return <p className="mb-1 text-xs text-(--kit-text-2)">{children}</p>;
}

/** The time and averaging bar: pollutant, averaging period, the hour scrubber and steps between exceedances. */
function AemsTimeBar({ state, view, act }: AemsModel) {
  return (
    <div className="flex items-start gap-5">
      <div className="shrink-0">
        <AemsBarLabel>Pollutant</AemsBarLabel>
        <AemsPollutantSwitch state={state} act={act} />
      </div>
      <div className="shrink-0">
        <AemsBarLabel>Averaging, judged against its own limit</AemsBarLabel>
        <AemsAveragingSwitch state={state} act={act} />
      </div>
      <div className="min-w-0 flex-1">
        <AemsBarLabel>
          Last 24 hours · showing <strong className="font-semibold text-(--kit-text) tabular-nums">{hourLabel(AEMS_PROFILE, view.hour)}</strong> · hatched hours hold an exceedance
        </AemsBarLabel>
        <div className="flex items-start gap-1.5">
          <Button variant="outline" size="icon-sm" aria-label="Previous exceedance" onClick={() => act({ type: 'stepEvent', by: -1 })}>
            <IconPlayerSkipBack />
          </Button>
          <Button variant="outline" size="icon-sm" aria-label="Previous hour" disabled={view.hour === 0} onClick={() => act({ type: 'stepHour', by: -1 })}>
            <IconChevronLeft />
          </Button>
          <HourScrubber label="Hour shown" labels={AEMS_HOURS} value={view.hour} onChange={(hour) => act({ type: 'setHour', hour })} marks={view.eventHours} markLabel="exceedance" className="flex-1" />
          <Button variant="outline" size="icon-sm" aria-label="Next hour" disabled={view.hour === HOURS - 1} onClick={() => act({ type: 'stepHour', by: 1 })}>
            <IconChevronRight />
          </Button>
          <Button variant="outline" size="icon-sm" aria-label="Next exceedance" onClick={() => act({ type: 'stepEvent', by: 1 })}>
            <IconPlayerSkipForward />
          </Button>
        </div>
      </div>
    </div>
  );
}

type AemsTab = 'stack' | 'events' | 'cap';

function isAemsTab(value: unknown): value is AemsTab {
  return value === 'stack' || value === 'events' || value === 'cap';
}

/** The compliance inspector: the selected stack, the exceedance log or the annual cap. */
function AemsInspector({ model, tab, onTab }: { model: AemsModel; tab: AemsTab; onTab: (tab: AemsTab) => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <SegmentedControl
        value={tab}
        onValueChange={(next) => {
          if (isAemsTab(next)) onTab(next);
        }}
      >
        <SegmentedControlList size="small" aria-label="Compliance inspector" className="w-full">
          <SegmentedControlButton value="stack">Stack</SegmentedControlButton>
          <SegmentedControlButton value="events">Exceedances {model.view.events.length}</SegmentedControlButton>
          <SegmentedControlButton value="cap">Annual cap</SegmentedControlButton>
        </SegmentedControlList>
      </SegmentedControl>
      {tab === 'stack' ? <AemsStack {...model} /> : tab === 'events' ? <AemsEvents {...model} /> : <AemsCap {...model} />}
    </div>
  );
}

function AemsTitleCell({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`flex flex-col justify-center border-l border-(--kit-ink) px-3 py-1.5 ${className ?? ''}`}>
      <p className="text-xs text-(--kit-text-3)">{label}</p>
      <div className="text-sm font-semibold whitespace-nowrap">{children}</div>
    </div>
  );
}

function AemsAirEmissionsSignature() {
  const model = useAems();
  const { state, view, act } = model;
  const [tab, setTab] = useState<AemsTab>('stack');
  const [animate, setAnimate] = useState(false);
  const select = (action: EmissionAction): void => {
    act(action);
    if (action.type === 'selectPoint') setTab('stack');
    if (action.type === 'stepEvent') setTab('events');
  };
  const routed: AemsModel = { state, view, act: select };
  return (
    <LookScope look="blueprint">
      <Canvas padding="none" className="flex h-[1010px] flex-col">
        <AemsLive state={state} />
        <header className="m-4 mb-0 flex items-stretch border border-(--kit-ink) bg-(--kit-surface)">
          <div className="flex shrink-0 flex-col justify-center px-3 py-1.5">
            <p className="text-lg leading-6 font-semibold tracking-tight">AEMS</p>
            <p className="text-xs whitespace-nowrap text-(--kit-text-2)">Air emission monitoring</p>
            <p className="text-xs whitespace-nowrap text-(--kit-text-2)">Nordkapp gas plant</p>
          </div>
          <div className="flex min-w-0 flex-1 items-center border-l border-(--kit-ink) px-3 py-1">
            <AemsHeadline {...model} />
          </div>
          <AemsTitleCell label="Permit">NK-2024-117</AemsTitleCell>
          <AemsTitleCell label="Values">
            {view.predicted ? <AemsState tone="warning">Predicted, what-if</AemsState> : <AemsState tone="success">Measured</AemsState>}
          </AemsTitleCell>
          <div className="flex items-center border-l border-(--kit-ink) px-3">
            <Switch label="Animate plumes" checked={animate} onCheckedChange={setAnimate} />
          </div>
        </header>
        <div className="relative min-h-0 flex-1">
          <div className="absolute inset-0">
            <AemsPlan {...routed} width={1152} height={902} origin={[452, 302]} scale={0.58} rose={[306, 684]} animate={animate} />
          </div>
          <div className="absolute top-[706px] left-[400px] w-[376px] border border-(--kit-ink) bg-(--kit-halo) px-2 py-1 text-xs leading-4 text-(--kit-text-2)">
            <p className="mb-1">Plume hatch by emission rate; length and width by wind</p>
            <PlumeLegend />
            <p className="mt-1">Stations and receptors: µg/m³ at ground level, % of guideline</p>
          </div>
          <div className="absolute top-4 bottom-[116px] left-4 flex w-[212px]">
            <Panel variant="floating" padding="none" title="Stack register" subtitle="% of limit" className="flex-1">
              <AemsRegister {...routed} />
            </Panel>
          </div>
          <div className="absolute top-4 right-4 bottom-[116px] flex w-[344px]">
            <Panel variant="floating" title="Compliance inspector" className="flex-1">
              <AemsInspector model={routed} tab={tab} onTab={setTab} />
            </Panel>
          </div>
          <div className="absolute inset-x-4 bottom-4 flex h-[88px]">
            <Panel variant="floating" padding="tight" className="flex-1">
              <AemsTimeBar {...routed} />
            </Panel>
          </div>
        </div>
      </Canvas>
    </LookScope>
  );
}

/** The 24-hour average of every point and pollutant as a share of its limit, for the report. */
type AemsReportRow = { point: PointSpec; shares: Record<PollutantId, number | null>; availability: number; method: string };

function aemsReportRows(state: EmissionState): AemsReportRow[] {
  const views = POLLUTANT_IDS.map((pollutant) => deriveView(AEMS_PROFILE, { ...state, pollutant, averaging: 'day', hour: HOURS - 1 }));
  return AEMS_PROFILE.points.map((point, index) => {
    const share = (pollutant: PollutantId): number | null => views[POLLUTANT_IDS.indexOf(pollutant)].points[index].percent;
    return {
      point,
      shares: { nox: share('nox'), so2: share('so2'), co: share('co'), co2: share('co2'), pm: share('pm'), voc: share('voc'), ch4: share('ch4') },
      availability: views[0].points[index].availability,
      method: point.method === 'cems' ? 'Analyser' : 'Calculated',
    };
  });
}

function AemsShare({ value }: { value: number | null }) {
  if (value === null) return <span className="text-(--kit-text-3)">–</span>;
  if (value > 100) return <AemsState tone="critical">{Math.round(value)} %</AemsState>;
  if (value >= 80) return <AemsState tone="warning">{Math.round(value)} %</AemsState>;
  return <>{Math.round(value)} %</>;
}

const AEMS_REPORT_COLUMNS: DataTableColumn<AemsReportRow>[] = [
  { id: 'point', header: 'Emission point', cell: (row) => row.point.name, nowrap: true },
  ...POLLUTANT_IDS.map(
    (pollutant): DataTableColumn<AemsReportRow> => ({ id: pollutant, header: POLLUTANTS[pollutant].label, cell: (row) => <AemsShare value={row.shares[pollutant]} />, numeric: true, nowrap: true }),
  ),
  { id: 'availability', header: 'Availability', cell: (row) => (row.point.method === 'cems' ? `${formatNumber(row.availability, 1)} %` : 'Calculated'), numeric: true, nowrap: true },
];

function AemsAirEmissionsReport() {
  const model = useAems([{ type: 'acknowledge', event: 'gt1:nox:5', cause: 'Start-up or shutdown' }, { type: 'notify', event: 'gt1:nox:5' }, { type: 'acknowledge', event: 'heater:co:17', cause: 'Burner or combustion fault' }]);
  const { state, view, act } = model;
  const [confirmed, setConfirmed] = useState(false);
  const [signed, setSigned] = useState(false);
  const rows = useMemo(() => aemsReportRows(state), [state]);
  const open = view.events.filter((event) => event.status === 'open');
  const unreported = view.events.filter((event) => event.status !== 'reported');
  const ready = unreported.length === 0;
  const selected = view.event ?? unreported[0] ?? view.events[0];
  return (
    <LookScope look="editorial">
      <Canvas className="flex flex-col gap-8">
        <AemsLive state={state} />
        <header className="flex items-end justify-between gap-8 border-b-2 border-(--kit-rule-strong) pb-4">
          <div>
            <p className="text-sm text-(--kit-text-2)">Permit NK-2024-117 · Nordkapp gas plant · air emission monitoring system</p>
            <p className="text-4xl leading-tight font-semibold tracking-tight">Daily emissions report</p>
            <p className="text-base text-(--kit-text-2)">24 hours to 14:00, Thursday 12 March 2026</p>
          </div>
          <p className="max-w-sm text-right text-sm leading-6 text-(--kit-text-2)">
            <strong className="text-2xl font-semibold text-(--kit-text) tabular-nums">{view.events.length}</strong> exceedances of a 1-hour limit, <strong className="font-semibold text-(--kit-text) tabular-nums">{open.length}</strong> still open. Analyser availability{' '}
            <strong className="font-semibold text-(--kit-text) tabular-nums">{formatNumber(view.headline.availability, 1)} %</strong>. <strong className="font-semibold text-(--kit-text) tabular-nums">{formatNumber(view.headline.co2e)} t</strong> CO₂e released.
          </p>
        </header>

        <section aria-label="Period summary" className="flex flex-col gap-3">
          <div>
            <p className="text-xl font-semibold tracking-tight">Period summary</p>
            <p className="text-sm text-(--kit-text-2)">24-hour average as a share of the emission limit value, at reference oxygen. A dash means the point does not release the pollutant.</p>
          </div>
          <DataTable label="24-hour average per emission point and pollutant as a share of its limit" columns={AEMS_REPORT_COLUMNS} rows={rows} rowKey={(row) => row.point.id} density="default" />
        </section>

        <div className="grid grid-cols-12 gap-10">
          <section aria-label="Exceedances" className="col-span-7 flex flex-col gap-3">
            <div>
              <p className="text-xl font-semibold tracking-tight">Exceedances</p>
              <p className="text-sm text-(--kit-text-2)">Every event needs a cause and a notification before the report can be signed. Select one to act on it.</p>
            </div>
            <DataTable label="Exceedances in the period" columns={AEMS_EVENT_COLUMNS} rows={view.events} rowKey={(event) => event.id} onRowClick={(event) => act({ type: 'selectEvent', event: event.id })} selectedKey={selected?.id ?? null} density="default" />
            {selected ? <AemsEventActions key={selected.id} event={selected} act={act} /> : null}
          </section>
          <section aria-label="Sign-off" className="col-span-5 flex flex-col gap-3">
            <div>
              <p className="text-xl font-semibold tracking-tight">Sign-off</p>
              <p className="text-sm text-(--kit-text-2)">Environmental engineer on duty: Liv Wold.</p>
            </div>
            <ul className="flex flex-col text-sm">
              <li className="flex items-center justify-between gap-3 border-b border-(--kit-rule) py-2">
                Exceedances acknowledged
                <AemsState tone={open.length === 0 ? 'success' : 'critical'}>{open.length === 0 ? 'All' : `${open.length} open`}</AemsState>
              </li>
              <li className="flex items-center justify-between gap-3 border-b border-(--kit-rule) py-2">
                Regulator notified
                <AemsState tone={ready ? 'success' : 'warning'}>{ready ? 'All' : `${unreported.length} to report`}</AemsState>
              </li>
              <li className="flex items-center justify-between gap-3 border-b border-(--kit-rule) py-2">
                Analyser availability, 90 % required
                <AemsState tone={view.headline.availability >= 90 ? 'success' : 'warning'}>{formatNumber(view.headline.availability, 1)} %</AemsState>
              </li>
              <li className="flex items-center justify-between gap-3 border-b border-(--kit-rule) py-2">
                Invalid hours substituted
                <AemsState tone={state.substituted.length > 0 ? 'success' : 'neutral'}>{state.substituted.length > 0 ? `${state.substituted.length} analysers` : 'Not yet'}</AemsState>
              </li>
            </ul>
            <CheckboxItem>
              <CheckboxItemControl checked={confirmed} onCheckedChange={(checked) => setConfirmed(checked === true)} disabled={signed} />
              <CheckboxItemLabel>I confirm the figures are complete and correct.</CheckboxItemLabel>
            </CheckboxItem>
            <div className="flex items-center gap-3">
              <Button disabled={!ready || !confirmed || signed} onClick={() => setSigned(true)}>
                {signed ? 'Signed' : 'Sign and submit'}
              </Button>
              <p className="text-sm text-(--kit-text-2)">
                {signed ? 'Signed by Liv Wold at 14:10 and sent to the regulator.' : !ready ? `${unreported.length} ${unreported.length === 1 ? 'event still needs' : 'events still need'} a cause and a notification.` : !confirmed ? 'Tick the confirmation to sign.' : 'Ready to sign.'}
              </p>
            </div>
          </section>
        </div>
      </Canvas>
    </LookScope>
  );
}

const AEMS_STATUS_FILL: Record<AnalyserStatus, string> = {
  valid: 'var(--kit-ink)',
  calibration: 'repeating-linear-gradient(90deg, var(--kit-line-info) 0 2px, transparent 2px 5px)',
  maintenance: 'repeating-linear-gradient(135deg, var(--kit-line-warning) 0 2px, transparent 2px 5px)',
  fault: 'repeating-linear-gradient(45deg, var(--kit-line-critical) 0 2px, transparent 2px 4px), repeating-linear-gradient(135deg, var(--kit-line-critical) 0 2px, transparent 2px 4px)',
};

/** Analyser status hour by hour as a strip; each status has its own pattern. */
function AemsStatusStrip({ status, hour }: { status: readonly AnalyserStatus[]; hour: number }) {
  const invalid = status.filter((item) => item !== 'valid').length;
  return (
    <div>
      <div role="img" aria-label={`Analyser status over 24 hours: ${status.length - invalid} valid, ${invalid} invalid`} className="grid h-6 border border-(--kit-ink)" style={{ gridTemplateColumns: `repeat(${status.length}, minmax(0, 1fr))` }}>
        {status.map((item, index) => (
          <span key={index} className={`border-l border-(--kit-halo) first:border-l-0 ${index === hour ? 'outline-2 outline-offset-1 outline-(--kit-ink)' : ''}`} style={{ background: AEMS_STATUS_FILL[item], opacity: item === 'valid' ? 0.3 : 1 }} />
        ))}
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-(--kit-text-2)">
        {(['valid', 'calibration', 'maintenance', 'fault'] as const).map((item) => (
          <li key={item} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-4 border border-(--kit-ink)" style={{ background: AEMS_STATUS_FILL[item], opacity: item === 'valid' ? 0.3 : 1 }} />
            {STATUS_NAMES[item]}
          </li>
        ))}
      </ul>
    </div>
  );
}

function AemsAirEmissionsTablet() {
  const model = useAems([{ type: 'selectPoint', point: 'hotOil' }]);
  const { state, view, act } = model;
  const analysers = view.points.filter((point) => point.spec.method === 'cems');
  const point = view.selected;
  const { inspector } = view;
  const invalidHours = inspector.series.status.filter((status) => status !== 'valid').length;
  const filled = state.substituted.includes(point.id);
  const calibrating = (state.calibrations[point.id] ?? []).includes(view.hour);
  const worstDrift = Math.max(inspector.lastCheck.zero, inspector.lastCheck.span);
  return (
    <LookScope look="blueprint" className="mx-auto w-full max-w-[780px]">
      <Canvas className="flex flex-col gap-5">
        <AemsLive state={state} />
        <header className="flex items-center justify-between gap-4 border border-(--kit-ink) bg-(--kit-surface) px-4 py-2">
          <div>
            <p className="text-sm text-(--kit-text-2)">AEMS · analyser round · Jonas Nyberg, instrument technician</p>
            <p className="text-2xl font-semibold tracking-tight">Analyser checks</p>
          </div>
          <div className="text-right">
            <p className="text-sm text-(--kit-text-2)">Site availability</p>
            <p className="text-2xl font-semibold tabular-nums">{formatNumber(view.headline.availability, 1)} %</p>
          </div>
        </header>
        <ul aria-label="Analysers" className="grid grid-cols-2 gap-4">
          {analysers.map((item) => {
            const selected = item.id === point.id;
            const check = deriveView(AEMS_PROFILE, { ...state, point: item.id }).inspector.lastCheck;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => act({ type: 'selectPoint', point: item.id })}
                  className={`flex w-full cursor-pointer flex-col gap-1 border border-(--kit-ink) px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-(--kit-ink) focus-visible:ring-offset-2 ${selected ? 'bg-(--kit-ink) text-(--kit-halo)' : 'bg-(--kit-surface)'}`}
                >
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="text-lg font-semibold">{item.spec.name}</span>
                    <span className="text-lg font-semibold tabular-nums">{formatNumber(item.availability, 1)} %</span>
                  </span>
                  <span className="flex items-center justify-between gap-3 text-sm">
                    <span className="flex items-center gap-1.5 [&>svg]:size-4">
                      {AEMS_ANALYSER[item.status].icon}
                      {STATUS_NAMES[item.status]}
                    </span>
                    <span className="flex items-center gap-1.5 tabular-nums [&>svg]:size-4">
                      {check.withinLimit ? null : <IconAlertTriangle aria-hidden="true" />}
                      Checked {aemsAgo(check.hoursAgo)}
                      {check.withinLimit ? '' : ', drift high'}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <Panel title={point.spec.name} subtitle={point.spec.tag} actions={<AemsPollutantSwitch state={state} act={act} />}>
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-6">
            <RingGauge label="Availability, 24 h" value={point.availability} size={128} tone={point.availability >= 95 ? 'success' : point.availability >= 90 ? 'warning' : 'critical'} />
            <div className="flex flex-col gap-4">
              <p className="tabular-nums">
                <span className="text-4xl leading-none font-semibold tracking-tight">{formatConc(state.pollutant, point.value)}</span>
                <span className="ml-3 text-lg font-semibold">{formatRate(state.pollutant, point.rate)}</span>
                <span className="block pt-1 text-sm text-(--kit-text-2)">
                  {POLLUTANTS[state.pollutant].label} 1-hour average at {hourLabel(AEMS_PROFILE, view.hour)}, {inspector.o2.toFixed(1)} % O₂ measured, normalised to {point.spec.refO2 ?? 0} % O₂ · <AemsState tone={AEMS_ANALYSER[point.status].tone}>{STATUS_NAMES[point.status]}</AemsState>
                </span>
              </p>
              <div className="grid grid-cols-2 gap-6">
                <Meter label="Zero drift" value={inspector.lastCheck.zero} max={4} unit="% of span" decimals={1} high={DRIFT_LIMIT} tone={inspector.lastCheck.zero > DRIFT_LIMIT ? 'warning' : 'accent'} target={{ value: DRIFT_LIMIT, label: 'Limit', showValue: true }} />
                <Meter label="Span drift" value={inspector.lastCheck.span} max={4} unit="% of span" decimals={1} high={DRIFT_LIMIT} tone={inspector.lastCheck.span > DRIFT_LIMIT ? 'warning' : 'accent'} target={{ value: DRIFT_LIMIT, label: 'Limit', showValue: true }} />
              </div>
            </div>
          </div>
        </Panel>
        <Panel title="Data validity, last 24 hours" subtitle={`${invalidHours} invalid ${invalidHours === 1 ? 'hour' : 'hours'}${filled ? ', substituted' : ''}`} actions={<span className="px-3 text-sm tabular-nums">Showing {hourLabel(AEMS_PROFILE, view.hour)}</span>}>
          <div className="flex flex-col gap-4">
            <AemsStatusStrip status={inspector.series.status} hour={view.hour} />
            <HourScrubber label="Hour to check" labels={AEMS_HOURS} value={view.hour} onChange={(hour) => act({ type: 'setHour', hour })} marks={view.eventHours} markLabel="exceedance" />
          </div>
        </Panel>
        <Panel title="Check" subtitle={`Last zero and span check ${aemsAgo(inspector.lastCheck.hoursAgo)}; worst drift ${worstDrift.toFixed(1)} % against a ${DRIFT_LIMIT} % limit`} tone={inspector.lastCheck.withinLimit ? 'neutral' : 'warning'}>
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-4">
              <Button size="lg" disabled={calibrating} onClick={() => act({ type: 'startCalibration', point: point.id })}>
                <IconAdjustments /> Start calibration
              </Button>
              <Button variant="outline" size="lg" disabled={invalidHours === 0 || filled} onClick={() => act({ type: 'substitute', point: point.id })}>
                Substitute invalid hours
              </Button>
            </div>
            <p className="text-sm text-(--kit-text-2)">
              {calibrating ? `In calibration at ${hourLabel(AEMS_PROFILE, view.hour)}. ` : `A calibration marks ${hourLabel(AEMS_PROFILE, view.hour)} invalid and resets the drift. `}
              {invalidHours === 0 ? 'There are no invalid hours to substitute.' : filled ? 'Invalid hours carry flagged substitute values; they still do not count as available.' : `${invalidHours} invalid ${invalidHours === 1 ? 'hour' : 'hours'} can be filled with flagged substitute values.`}
            </p>
          </div>
        </Panel>
      </Canvas>
    </LookScope>
  );
}

function AemsAirEmissionsPlan() {
  const model = useAems([{ type: 'selectEvent', event: 'hpFlare:voc:13' }]);
  const [animate, setAnimate] = useState(false);
  return (
    <LookScope look="blueprint">
      <Canvas padding="none" className="relative h-[640px]">
        <AemsLive state={model.state} />
        <div className="absolute inset-0 flex justify-center">
          <AemsPlan {...model} width={1152} height={640} origin={[470, 300]} rose={[150, 110]} animate={animate} />
        </div>
        <div className="absolute top-4 right-4 flex w-[300px] flex-col gap-2 border border-(--kit-ink) bg-(--kit-halo) p-3">
          <p className="text-sm font-semibold">VOC during the HP flare event, {hourLabel(AEMS_PROFILE, model.view.hour)}</p>
          <AemsPollutantSwitch state={model.state} act={model.act} />
          <PlumeLegend />
          <Switch label="Animate plumes" checked={animate} onCheckedChange={setAnimate} />
        </div>
      </Canvas>
    </LookScope>
  );
}

function AemsAirEmissionsRegister() {
  const model = useAems([{ type: 'setAveraging', averaging: 'day' }]);
  return (
    <LookScope look="blueprint" className="w-full">
      <Canvas className="h-[660px]">
        <AemsLive state={model.state} />
        <Panel padding="none" title="Stack register" subtitle="24 h, % of limit">
          <AemsRegister {...model} />
        </Panel>
      </Canvas>
    </LookScope>
  );
}

function AemsAirEmissionsStack() {
  const model = useAems([{ type: 'selectPoint', point: 'hotOil' }, { type: 'substitute', point: 'hotOil' }]);
  return (
    <LookScope look="blueprint" className="w-full">
      <Canvas className="h-[660px]">
        <AemsLive state={model.state} />
        <Panel title="Stack compliance">
          <AemsStack {...model} />
        </Panel>
      </Canvas>
    </LookScope>
  );
}

function AemsAirEmissionsEvents() {
  const model = useAems([{ type: 'acknowledge', event: 'gt1:nox:5', cause: 'Start-up or shutdown' }, { type: 'notify', event: 'gt1:nox:5' }, { type: 'acknowledge', event: 'hpFlare:co:13', cause: 'Flaring for safety' }, { type: 'selectEvent', event: 'hpFlare:co:13' }]);
  return (
    <LookScope look="blueprint" className="w-full">
      <Canvas className="h-[660px]">
        <AemsLive state={model.state} />
        <Panel title="Exceedance log">
          <AemsEvents {...model} />
        </Panel>
      </Canvas>
    </LookScope>
  );
}

function AemsAirEmissionsCap() {
  const model = useAems([{ type: 'setPollutant', pollutant: 'so2' }, { type: 'setDraft', draft: { lowSulphur: true } }]);
  return (
    <LookScope look="blueprint" className="w-full">
      <Canvas className="h-[700px]">
        <AemsLive state={model.state} />
        <Panel title="Annual cap tracker" subtitle="Permit year July to June">
          <AemsCap {...model} chartHeight={220} />
        </Panel>
      </Canvas>
    </LookScope>
  );
}

function AemsAirEmissionsTrend() {
  const model = useAems([{ type: 'selectEvent', event: 'gt1:nox:5' }, { type: 'setHour', hour: 20 }, { type: 'startCalibration', point: 'gt1' }]);
  const { state, view } = model;
  const { inspector } = view;
  return (
    <LookScope look="blueprint" className="w-full">
      <Canvas className="h-[700px]">
        <AemsLive state={state} />
        <Panel title="Trend against limit" subtitle={`GT-1, NOₓ, ${AEMS_AVERAGING_SHORT[state.averaging].toLowerCase()}`}>
          <div className="flex flex-1 flex-col justify-between gap-4">
            <AemsAveragingSwitch state={state} act={model.act} />
            <LimitTrend
              label={`${view.selected.spec.name}, ${POLLUTANTS[state.pollutant].label} ${AVERAGING_NAMES[state.averaging].toLowerCase()} over 24 hours against its limit`}
              values={inspector.series.values}
              labels={AEMS_HOURS}
              unit={valueUnit(state.pollutant, state.averaging)}
              limit={inspector.series.limit}
              above={inspector.above}
              gaps={inspector.invalid.map((gap) => ({ from: gap.from, to: gap.to, reason: STATUS_NAMES[gap.status], substituted: gap.substituted }))}
              cursor={view.hour}
              height={270}
              labelEvery={3}
            />
            <dl className="grid grid-cols-4 gap-4 border-t border-(--kit-rule) pt-3">
              <AemsFact label="Of limit">{aemsPercent(view.selected.percent)}</AemsFact>
              <AemsFact label="Time above">{view.selected.hoursAbove} h of 24</AemsFact>
              <AemsFact label="Availability">{formatNumber(view.selected.availability, 1)} %</AemsFact>
              <AemsFact label="Invalid periods">{inspector.invalid.map((gap) => `${hourLabel(AEMS_PROFILE, gap.from)} ${STATUS_NAMES[gap.status].toLowerCase()}`).join(', ') || 'None'}</AemsFact>
            </dl>
          </div>
        </Panel>
      </Canvas>
    </LookScope>
  );
}

function AemsAirEmissionsTimeBar() {
  const model = useAems([{ type: 'setPollutant', pollutant: 'co' }, { type: 'stepEvent', by: -1 }, { type: 'stepEvent', by: -1 }]);
  const { state, view } = model;
  return (
    <LookScope look="blueprint" className="w-full">
      <Canvas className="flex flex-col gap-5">
        <AemsLive state={state} />
        <div className="border border-(--kit-ink) bg-(--kit-surface) px-4 py-2">
          <AemsHeadline {...model} />
        </div>
        <div className="flex">
          <Panel padding="tight" className="flex-1">
            <AemsTimeBar {...model} />
          </Panel>
        </div>
        <p className="flex items-center gap-2 text-sm text-(--kit-text-2) [&>svg]:size-4">
          <IconWind aria-hidden="true" />
          {hourLabel(AEMS_PROFILE, view.hour)}: wind from {compassSector(view.wind.dir)} {Math.round(view.wind.dir)}° at {view.wind.speed.toFixed(1)} m/s, stability {view.wind.stability}. {view.event ? `${POLLUTANTS[view.event.pollutant].label} at ${aemsPointName(view.event.point)}, ${Math.round(view.event.percent)} % of the 1-hour limit.` : 'No exceedance in this hour.'}
        </p>
      </Canvas>
    </LookScope>
  );
}

export default definePage({
  id: 'aems-air-emissions',
  title: 'AEMS air emission monitoring',
  summary:
    'An air emission monitoring system for the Nordkapp gas plant: a plot plan with every emission point and its wind-driven plume, fence-line stations and receptors, a stack register, a compliance inspector with the exceedance log and the annual cap, and a time and averaging bar. One tested model normalises to reference oxygen, judges every averaging period against its own limit and drives every figure.',
  guidance: {
    use: [
      'For the environmental engineer and the control room of a site with a permit to emit to air.',
      'State concentration at reference oxygen and mass rate together, and name the averaging period beside every share of a limit.',
      'Keep invalid, substituted and predicted values visibly different from valid measured ones.',
      'Give every state a word and an icon, and every plume intensity its own hatch, so nothing depends on colour.',
    ],
    avoid: [
      'A row of KPI tiles over a chart: the plan is the picture and the figures belong in one sentence.',
      'Judging an hourly value against a daily limit, or hiding which limit applies.',
      'Letting a what-if rewrite the exceedance log; predictions never change what was measured.',
      'Plume animation that is on by default or needed to read wind direction.',
    ],
  },
  source,
  sections: [
    {
      id: 'dashboard',
      title: 'Dashboard',
      description: 'Switch pollutant and averaging period, scrub the day or step through exceedances, select a stack on the plan or in the register, act on an exceedance, and bend the annual forecast with a what-if.',
      specimens: [
        {
          id: 'AemsAirEmissionsSignature',
          title: 'Plot plan with register and inspector',
          note: 'Pick it as the main screen of an emission monitoring system: the site plan leads, the register and inspector float over it and time sits in a bar below.',
          origin: 'custom',
          size: 'full',
          align: 'stretch',
          bleed: true,
          uses: [
            'kit/aems-air-emissions/emissionModel.ts',
            'kit/aems-air-emissions/PlotPlan.tsx',
            'kit/aems-air-emissions/LimitTrend.tsx',
            'kit/aems-air-emissions/HourScrubber.tsx',
            'kit/Panel.tsx',
            'kit/DataTable.tsx',
            'kit/TrendLine.tsx',
            'looks/LookScope.tsx',
          ],
          Component: AemsAirEmissionsSignature,
        },
      ],
    },
    {
      id: 'variations',
      title: 'Other screens',
      description: 'The same model behind the daily report to the regulator and behind the technician on an analyser round.',
      specimens: [
        {
          id: 'AemsAirEmissionsReport',
          title: 'Regulatory report',
          note: 'Pick it for the daily or monthly return: the period summary per point and pollutant, the exceedances with their causes, and a sign-off that waits for them.',
          origin: 'custom',
          size: 'full',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-air-emissions/emissionModel.ts', 'kit/DataTable.tsx', 'looks/LookScope.tsx'],
          Component: AemsAirEmissionsReport,
        },
        {
          id: 'AemsAirEmissionsTablet',
          title: 'Analyser round on a tablet',
          note: 'Pick it for the instrument technician at the analyser shelter: status, drift against its limit, validity hour by hour and the two actions that change it.',
          origin: 'custom',
          size: 'full',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-air-emissions/emissionModel.ts', 'kit/aems-air-emissions/HourScrubber.tsx', 'kit/Panel.tsx', 'kit/RingGauge.tsx', 'kit/Meter.tsx', 'looks/LookScope.tsx'],
          Component: AemsAirEmissionsTablet,
        },
      ],
    },
    {
      id: 'parts',
      title: 'Parts',
      description: 'The panels of the screen on their own, each on its own copy of the model.',
      specimens: [
        {
          id: 'AemsAirEmissionsPlan',
          title: 'Plot plan with plumes',
          note: 'Pick it wherever releases must be read on the ground: points, plumes by wind and stability, stations and receptors.',
          origin: 'custom',
          size: 'full',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-air-emissions/PlotPlan.tsx', 'kit/aems-air-emissions/emissionModel.ts', 'looks/LookScope.tsx'],
          Component: AemsAirEmissionsPlan,
        },
        {
          id: 'AemsAirEmissionsRegister',
          title: 'Stack register',
          note: 'Pick it as the index of emission points: each with its share of the limit, its state in words and its analyser status.',
          origin: 'custom',
          size: 'sm',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-air-emissions/emissionModel.ts', 'kit/Panel.tsx', 'looks/LookScope.tsx'],
          Component: AemsAirEmissionsRegister,
        },
        {
          id: 'AemsAirEmissionsStack',
          title: 'Stack compliance',
          note: 'Pick it for one point in depth: both figures, the trend against the limit, the analyser and its actions; here with a fault substituted.',
          origin: 'custom',
          size: 'sm',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-air-emissions/LimitTrend.tsx', 'kit/aems-air-emissions/emissionModel.ts', 'kit/Panel.tsx', 'looks/LookScope.tsx'],
          Component: AemsAirEmissionsStack,
        },
        {
          id: 'AemsAirEmissionsEvents',
          title: 'Exceedance log',
          note: 'Pick it to work through exceedances: open, acknowledged with a cause, reported to the regulator inside the deadline.',
          origin: 'custom',
          size: 'sm',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-air-emissions/emissionModel.ts', 'kit/DataTable.tsx', 'kit/Panel.tsx', 'looks/LookScope.tsx'],
          Component: AemsAirEmissionsEvents,
        },
        {
          id: 'AemsAirEmissionsCap',
          title: 'Annual cap tracker',
          note: 'Pick it to watch a yearly mass cap: tonnes to date, the forecast to year end and a what-if drafted beside it.',
          origin: 'custom',
          size: 'md',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-air-emissions/emissionModel.ts', 'kit/TrendLine.tsx', 'kit/Panel.tsx', 'looks/LookScope.tsx'],
          Component: AemsAirEmissionsCap,
        },
        {
          id: 'AemsAirEmissionsTrend',
          title: 'Trend against limit',
          note: 'Pick it to show a record with its gaps: hatched above the limit, dotted where the analyser gave no valid data.',
          origin: 'custom',
          size: 'md',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-air-emissions/LimitTrend.tsx', 'kit/aems-air-emissions/emissionModel.ts', 'kit/Panel.tsx', 'looks/LookScope.tsx'],
          Component: AemsAirEmissionsTrend,
        },
        {
          id: 'AemsAirEmissionsTimeBar',
          title: 'Headline and time bar',
          note: 'Pick it to set what the whole screen shows: pollutant, averaging period and hour, with steps between exceedances, under one sentence of figures instead of KPI tiles.',
          origin: 'custom',
          size: 'full',
          align: 'stretch',
          bleed: true,
          uses: ['kit/aems-air-emissions/HourScrubber.tsx', 'kit/aems-air-emissions/emissionModel.ts', 'kit/Panel.tsx', 'looks/LookScope.tsx'],
          Component: AemsAirEmissionsTimeBar,
        },
      ],
    },
  ],
});
