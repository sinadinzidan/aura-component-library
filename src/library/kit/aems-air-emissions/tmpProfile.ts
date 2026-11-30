import { createRandom, makeValues } from '../../../catalog/data/series';
import { HOURS, POLLUTANT_IDS, pointSeries, type AnalyserStatus, type PointData, type PointKind, type PointSpec, type PollutantId, type SiteProfile, type Stability, type Wind } from './emissionModel';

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

export function aemsProfile(): SiteProfile {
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

  const direction = makeValues({ seed: 761, points: span, base: 248, amplitude: 34, noise: 9, cycles: 1.5, decimals: 0 });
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
