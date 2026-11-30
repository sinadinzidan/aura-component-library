/**
 * The model behind the air emission monitoring screen (AEMS): emission points with their
 * analysers, 24 hours of hourly data, wind, permit limits, exceedance events and annual caps.
 *
 * Everything here is pure. `pointSeries` turns raw analyser data into compliance values,
 * `deriveEvents` finds exceedances, `createEmissionReducer` turns operator actions into state and
 * `deriveView` turns state into what a screen draws.
 *
 * Rules:
 * - Concentrations are normalised to the reference oxygen of the point:
 *   corrected = measured × (20.9 − reference O₂) / (20.9 − measured O₂).
 * - Mass rate (kg/h) = corrected concentration (mg/Nm³) × normalised flow (Nm³/h) × load × 10⁻⁶.
 * - Only valid hours count. A calibration, maintenance or fault hour is invalid until it is
 *   substituted, and a substituted hour is flagged and never counts towards availability.
 * - Each averaging period is judged against its own limit: instant 2 × ELV, 1-hour 1.25 × ELV,
 *   24-hour the ELV itself, and the rolling 12-month mass against the annual mass limit.
 */

export const POLLUTANT_IDS = ['nox', 'so2', 'co', 'co2', 'pm', 'voc', 'ch4'] as const;
export type PollutantId = (typeof POLLUTANT_IDS)[number];

export const AVERAGING_IDS = ['instant', 'hour', 'day', 'year'] as const;
export type AveragingId = (typeof AVERAGING_IDS)[number];

export type PointKind = 'turbine' | 'flare' | 'heater' | 'vent' | 'engine';
export type AnalyserStatus = 'valid' | 'calibration' | 'maintenance' | 'fault';
export type Stability = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
export type EventStatus = 'open' | 'acknowledged' | 'reported';
export type ModelTone = 'neutral' | 'success' | 'warning' | 'critical' | 'info';
export type PlumeClass = 'none' | 'trace' | 'low' | 'moderate' | 'high';

/** Hours on screen. Series hold twice as many so a 24-hour average exists for every hour shown. */
export const HOURS = 24;
const SPAN = HOURS * 2;
const AIR_O2 = 20.9;
/** Hours a regulator notification is due after an exceedance starts. */
export const NOTIFY_WITHIN = 24;
/** Zero and span drift above this many percent of span needs a calibration. */
export const DRIFT_LIMIT = 2;

export const LIMIT_FACTOR: Record<Exclude<AveragingId, 'year'>, number> = { instant: 2, hour: 1.25, day: 1 };

export type PollutantSpec = {
  label: string;
  name: string;
  /** Display units: CO₂ is shown a thousand times coarser than the rest. */
  concUnit: string;
  rateUnit: string;
  massUnit: string;
  /** Internal mg/Nm³, kg/h and tonnes are multiplied by this for display. */
  scale: number;
  /** 100-year global warming potential, for CO₂ equivalents. */
  gwp: number;
  /** Ambient air guideline at ground level, µg/m³; `null` where none applies. */
  ambient: number | null;
  /** Background at the fence line, µg/m³. */
  background: number;
  /** Mass rate, kg/h, at which a plume is drawn at full intensity. */
  plumeRef: number;
};

export const POLLUTANTS: Record<PollutantId, PollutantSpec> = {
  nox: { label: 'NOₓ', name: 'Nitrogen oxides', concUnit: 'mg/Nm³', rateUnit: 'kg/h', massUnit: 't', scale: 1, gwp: 0, ambient: 200, background: 9, plumeRef: 24 },
  so2: { label: 'SO₂', name: 'Sulphur dioxide', concUnit: 'mg/Nm³', rateUnit: 'kg/h', massUnit: 't', scale: 1, gwp: 0, ambient: 350, background: 3, plumeRef: 8 },
  co: { label: 'CO', name: 'Carbon monoxide', concUnit: 'mg/Nm³', rateUnit: 'kg/h', massUnit: 't', scale: 1, gwp: 0, ambient: 10000, background: 180, plumeRef: 40 },
  co2: { label: 'CO₂', name: 'Carbon dioxide', concUnit: 'g/Nm³', rateUnit: 't/h', massUnit: 'kt', scale: 0.001, gwp: 1, ambient: null, background: 0, plumeRef: 30000 },
  pm: { label: 'PM', name: 'Particulate matter', concUnit: 'mg/Nm³', rateUnit: 'kg/h', massUnit: 't', scale: 1, gwp: 0, ambient: 50, background: 6, plumeRef: 2 },
  voc: { label: 'VOC', name: 'Volatile organic compounds', concUnit: 'mg/Nm³', rateUnit: 'kg/h', massUnit: 't', scale: 1, gwp: 0, ambient: 1000, background: 12, plumeRef: 12 },
  ch4: { label: 'CH₄', name: 'Methane', concUnit: 'mg/Nm³', rateUnit: 'kg/h', massUnit: 't', scale: 1, gwp: 28, ambient: null, background: 0, plumeRef: 20 },
};

export const AVERAGING_NAMES: Record<AveragingId, string> = { instant: 'Instant', hour: '1-hour average', day: '24-hour average', year: 'Rolling 12-month mass' };
export const STATUS_NAMES: Record<AnalyserStatus, string> = { valid: 'Valid', calibration: 'Calibration', maintenance: 'Maintenance', fault: 'Fault' };

export type PointLimit = {
  /** Emission limit value for the 24-hour average, mg/Nm³ at reference O₂. */
  elv: number;
  /** Mass limit for any rolling 12 months, tonnes. */
  annual: number;
};

export type PointSpec = {
  id: string;
  name: string;
  tag: string;
  kind: PointKind;
  /** Position on the plot plan and release height, metres. North is up. */
  x: number;
  y: number;
  height: number;
  /** Oxygen the permit normalises to, percent; `null` for releases that are not corrected. */
  refO2: number | null;
  /** Normalised dry flue gas flow at full load, Nm³/h. */
  flow: number;
  /** `cems` has an analyser that can be calibrated; `calculated` is flow times emission factor. */
  method: 'cems' | 'calculated';
  /** The process figure the release follows: "GT-1 load", "Flare gas flow". */
  process: string;
  limits: Partial<Record<PollutantId, PointLimit>>;
};

export type PointData = {
  /** Process load, 0–1, per hour. All series are 48 hours long; the last 24 are on screen. */
  load: readonly number[];
  /** Measured oxygen, percent. */
  o2: readonly number[];
  /** Measured concentration per pollutant, mg/m³, before the oxygen correction. */
  conc: Partial<Record<PollutantId, readonly number[]>>;
  /** Highest short reading within each hour as a multiple of the hourly mean. */
  peak: readonly number[];
  status: readonly AnalyserStatus[];
  /** Last zero and span check: hours before the end of the data, and drift in percent of span. */
  lastCheck: { hoursAgo: number; zero: number; span: number };
  /** Mass over the 12 months before the data starts, tonnes. */
  rolling12: Partial<Record<PollutantId, number>>;
};

export type Wind = { dir: number; speed: number; stability: Stability };
export type MapPlace = { id: string; name: string; x: number; y: number };

export type SiteProfile = {
  points: readonly PointSpec[];
  data: Readonly<Record<string, PointData>>;
  /** 48 hours of wind: direction it blows from (degrees), speed (m/s) and stability class. */
  wind: readonly Wind[];
  stations: readonly MapPlace[];
  receptors: readonly MapPlace[];
  /** Site cap per pollutant in tonnes a year, and tonnes emitted to the end of each month so far. */
  annual: Record<PollutantId, { cap: number; monthly: readonly number[] }>;
  /** Days left in the year after today. */
  daysRemaining: number;
  /** Hour of day of the first hour on screen, for labels. */
  startHour: number;
};

export type Scenario = {
  /** Gas turbine load reduction, percent. */
  gtgCut: number;
  /** Fuel gas switched to low-sulphur supply. */
  lowSulphur: boolean;
  /** Flare gas routed to the recovery compressor. */
  flareRecovery: boolean;
};

export const NO_SCENARIO: Scenario = { gtgCut: 0, lowSulphur: false, flareRecovery: false };
const LOW_SULPHUR_FACTOR = 0.25;
const FLARE_RECOVERY_FACTOR = 0.15;

export const CAUSES = ['Start-up or shutdown', 'Process upset', 'Fuel gas quality', 'Burner or combustion fault', 'Flaring for safety', 'Analyser error'] as const;

export type EventRecord = { cause?: string; notes: readonly string[]; notified: boolean };

export type EmissionState = {
  pollutant: PollutantId;
  averaging: AveragingId;
  /** Hour on screen, 0 (24 hours ago) to 23 (the latest hour). */
  hour: number;
  point: string;
  event: string | null;
  events: Readonly<Record<string, EventRecord>>;
  /** Hours (0–23) an operator put a point's analyser into calibration. */
  calibrations: Readonly<Record<string, readonly number[]>>;
  /** Points whose invalid hours are filled with substitute values. */
  substituted: readonly string[];
  /** The what-if being composed, the one applied, and earlier applied ones for undo. */
  draft: Scenario;
  scenario: Scenario;
  history: readonly Scenario[];
  announcement: string;
};

export type EmissionAction =
  | { type: 'setPollutant'; pollutant: PollutantId }
  | { type: 'setAveraging'; averaging: AveragingId }
  | { type: 'setHour'; hour: number }
  | { type: 'stepHour'; by: number }
  | { type: 'stepEvent'; by: 1 | -1 }
  | { type: 'selectPoint'; point: string }
  | { type: 'selectEvent'; event: string }
  | { type: 'acknowledge'; event: string; cause: string }
  | { type: 'addNote'; event: string; note: string }
  | { type: 'notify'; event: string }
  | { type: 'startCalibration'; point: string }
  | { type: 'substitute'; point: string }
  | { type: 'setDraft'; draft: Partial<Scenario> }
  | { type: 'applyScenario' }
  | { type: 'undoScenario' }
  | { type: 'resetScenario' };

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const mean = (values: readonly number[]): number => (values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length);
const present = (value: number | null): value is number => value !== null;

/** "14:00" for an hour on screen. */
export function hourLabel(profile: Pick<SiteProfile, 'startHour'>, hour: number): string {
  return `${String((profile.startHour + hour) % 24).padStart(2, '0')}:00`;
}

/** Concentration normalised to the reference oxygen. Releases without a reference are left as measured. */
export function correctO2(measured: number, o2: number, refO2: number | null): number {
  if (refO2 === null) return measured;
  return (measured * (AIR_O2 - refO2)) / Math.max(0.5, AIR_O2 - o2);
}

export function isScenarioActive(scenario: Scenario): boolean {
  return scenario.gtgCut > 0 || scenario.lowSulphur || scenario.flareRecovery;
}

function sameScenario(a: Scenario, b: Scenario): boolean {
  return a.gtgCut === b.gtgCut && a.lowSulphur === b.lowSulphur && a.flareRecovery === b.flareRecovery;
}

/** How a what-if changes one point: a factor on concentration and one on mass flow. */
export function scenarioFactors(scenario: Scenario, kind: PointKind, pollutant: PollutantId): { conc: number; flow: number } {
  const burnsFuelGas = kind === 'turbine' || kind === 'heater';
  return {
    conc: scenario.lowSulphur && burnsFuelGas && pollutant === 'so2' ? LOW_SULPHUR_FACTOR : 1,
    flow: (kind === 'turbine' ? 1 - clamp(scenario.gtgCut, 0, 100) / 100 : 1) * (kind === 'flare' && scenario.flareRecovery ? FLARE_RECOVERY_FACTOR : 1),
  };
}

type Overrides = Pick<EmissionState, 'calibrations' | 'substituted'>;
const NO_OVERRIDES: Overrides = { calibrations: {}, substituted: [] };

/** Analyser status per hour (48) once operator calibrations are laid over the recorded ones. */
export function effectiveStatus(profile: SiteProfile, point: string, overrides: Overrides = NO_OVERRIDES): AnalyserStatus[] {
  const calibrated = overrides.calibrations[point] ?? [];
  return profile.data[point].status.map((status, index) => (calibrated.includes(index - HOURS) ? 'calibration' : status));
}

export type Series = {
  /** Per hour on screen (24): the value judged against the limit, in mg/Nm³ or tonnes; `null` without data. */
  values: (number | null)[];
  /** Matching mass rate, kg/h. */
  rates: (number | null)[];
  limit: number | null;
  status: AnalyserStatus[];
  substituted: boolean[];
  /** Measured concentration and oxygen behind the latest corrected value, for the hour on screen. */
  measured: number[];
  o2: number[];
  load: number[];
};

/**
 * Everything about one point and pollutant for one averaging period over the 24 hours on screen.
 * A what-if scales concentration and flow; pass none to get the measured record.
 */
export function pointSeries(profile: SiteProfile, pointId: string, pollutant: PollutantId, averaging: AveragingId, overrides: Overrides = NO_OVERRIDES, scenario: Scenario = NO_SCENARIO): Series {
  const spec = profile.points.find((point) => point.id === pointId) ?? profile.points[0];
  const data = profile.data[spec.id];
  const raw = data.conc[pollutant];
  const limits = spec.limits[pollutant];
  const status = effectiveStatus(profile, spec.id, overrides);
  const fills = overrides.substituted.includes(spec.id);
  const window = <T,>(items: readonly T[]): T[] => items.slice(HOURS, SPAN);
  const blank: Series = { values: Array.from({ length: HOURS }, () => null), rates: Array.from({ length: HOURS }, () => null), limit: null, status: window(status), substituted: window(status).map(() => false), measured: window(data.o2).map(() => 0), o2: window(data.o2), load: window(data.load) };
  if (!raw || !limits) return blank;

  const factor = scenarioFactors(scenario, spec.kind, pollutant);
  const corrected = raw.map((value, index) => correctO2(value, data.o2[index], spec.refO2) * factor.conc);
  const valid = status.map((item) => item === 'valid');
  const substitute = mean(corrected.filter((_, index) => valid[index]));
  const hourly = corrected.map((value, index) => (valid[index] ? value : fills ? substitute : null));
  const flow = (index: number): number => spec.flow * data.load[index] * factor.flow * 1e-6;
  const hourlyRate = hourly.map((value, index) => (value === null ? null : value * flow(index)));
  const trailing = (items: readonly (number | null)[], index: number): number | null => {
    const kept = items.slice(index - HOURS + 1, index + 1).filter(present);
    // A daily average needs at least half of its hours.
    return kept.length >= HOURS / 2 ? mean(kept) : null;
  };

  const values: (number | null)[] = [];
  const rates: (number | null)[] = [];
  let mass = data.rolling12[pollutant] ?? 0;
  const typical = (mass * 1000) / 8760;
  for (let index = HOURS; index < SPAN; index += 1) {
    if (averaging === 'instant') {
      const measuredNow = valid[index];
      values.push(hourly[index] === null ? null : (hourly[index] ?? 0) * (measuredNow ? data.peak[index] : 1));
      rates.push(hourlyRate[index] === null ? null : (hourlyRate[index] ?? 0) * (measuredNow ? data.peak[index] : 1));
    } else if (averaging === 'hour') {
      values.push(hourly[index]);
      rates.push(hourlyRate[index]);
    } else if (averaging === 'day') {
      values.push(trailing(hourly, index));
      rates.push(trailing(hourlyRate, index));
    } else {
      // The 12-month window rolls: the newest hour comes in, a typical hour of last year drops out.
      mass += ((hourlyRate[index] ?? typical * factor.flow * factor.conc) - typical) / 1000;
      values.push(mass);
      rates.push((mass * 1000) / 8760);
    }
  }

  return {
    values,
    rates,
    limit: averaging === 'year' ? limits.annual : limits.elv * LIMIT_FACTOR[averaging],
    status: window(status),
    substituted: window(status).map((item) => fills && item !== 'valid'),
    measured: window(raw),
    o2: window(data.o2),
    load: window(data.load),
  };
}

/** Share of the 24 hours on screen with valid measured data, percent. Substituted hours do not count. */
export function availability(profile: SiteProfile, point: string, overrides: Overrides = NO_OVERRIDES): number {
  const status = effectiveStatus(profile, point, overrides).slice(HOURS);
  return (status.filter((item) => item === 'valid').length / HOURS) * 100;
}

// ───────────────────────────── Exceedance events ─────────────────────────────

export type EmissionEvent = {
  id: string;
  point: string;
  pollutant: PollutantId;
  /** First and last hour on screen above the 1-hour limit. */
  start: number;
  end: number;
  hours: number;
  /** Highest 1-hour value, its limit, and the value as a percentage of the limit. */
  peak: number;
  limit: number;
  percent: number;
  /** Still above the limit in the latest hour. */
  ongoing: boolean;
};

/** Runs of valid, measured hours above the 1-hour limit, oldest first. What-ifs never change them. */
export function deriveEvents(profile: SiteProfile, overrides: Pick<EmissionState, 'calibrations'> = { calibrations: {} }): EmissionEvent[] {
  const events: EmissionEvent[] = [];
  for (const spec of profile.points) {
    for (const pollutant of POLLUTANT_IDS) {
      const series = pointSeries(profile, spec.id, pollutant, 'hour', { calibrations: overrides.calibrations, substituted: [] });
      const { limit } = series;
      if (limit === null) continue;
      let start = -1;
      for (let hour = 0; hour <= HOURS; hour += 1) {
        const value = hour < HOURS ? series.values[hour] : null;
        const above = value !== null && value > limit;
        if (above && start === -1) start = hour;
        if (!above && start !== -1) {
          const peak = Math.max(...series.values.slice(start, hour).filter(present));
          events.push({ id: `${spec.id}:${pollutant}:${start}`, point: spec.id, pollutant, start, end: hour - 1, hours: hour - start, peak, limit, percent: (peak / limit) * 100, ongoing: hour === HOURS });
          start = -1;
        }
      }
    }
  }
  return events.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

export function eventStatus(record: EventRecord | undefined): EventStatus {
  if (record?.notified) return 'reported';
  return record?.cause ? 'acknowledged' : 'open';
}

/** Hours left to notify the regulator, counted from the start of the event to the end of the data. */
export function hoursToDeadline(event: Pick<EmissionEvent, 'start'>): number {
  return NOTIFY_WITHIN - (HOURS - event.start);
}

// ───────────────────────────── Dispersion ─────────────────────────────

/** Distance to the drawn edge of a plume in a 4 m/s wind from a 40 m stack, metres. */
const PLUME_LENGTH: Record<Stability, number> = { A: 200, B: 260, C: 340, D: 460, E: 600, F: 720 };
const PLUME_SPREAD: Record<Stability, number> = { A: 26, B: 21, C: 16, D: 12, E: 8, F: 6 };
/** Spread of the hourly mean plume with distance: σ = coefficient × distance^0.9 (y) or ^0.85 (z). */
const SIGMA: Record<Stability, { y: number; z: number }> = { A: { y: 0.44, z: 0.4 }, B: { y: 0.32, z: 0.3 }, C: { y: 0.22, z: 0.2 }, D: { y: 0.16, z: 0.14 }, E: { y: 0.12, z: 0.08 }, F: { y: 0.08, z: 0.05 } };

export type Plume = {
  /** Compass bearing the plume travels towards, degrees. */
  bearing: number;
  /** Length to the drawn edge, metres, and half of its opening angle, degrees. */
  length: number;
  spread: number;
  intensity: PlumeClass;
};

export function plumeClass(rate: number, reference: number): PlumeClass {
  const share = rate / reference;
  if (share < 0.005) return 'none';
  if (share < 0.08) return 'trace';
  if (share < 0.3) return 'low';
  return share < 0.8 ? 'moderate' : 'high';
}

/** The drawn plume of a release: downwind, longer in stable air and wind, wider in unstable air. */
export function plumeFor(wind: Wind, height: number, rate: number, reference: number): Plume {
  const reach = clamp(0.5 + wind.speed / 8, 0.6, 1.6) * (0.75 + Math.min(height, 80) / 160);
  return { bearing: (wind.dir + 180) % 360, length: PLUME_LENGTH[wind.stability] * reach, spread: PLUME_SPREAD[wind.stability], intensity: plumeClass(rate, reference) };
}

export type Release = { x: number; y: number; height: number; rate: number };

/** Ground-level concentration at a place from all releases, µg/m³: a Gaussian plume per release. */
export function groundLevel(releases: readonly Release[], wind: Wind, x: number, y: number): number {
  const towards = (((wind.dir + 180) % 360) * Math.PI) / 180;
  const ux = Math.sin(towards);
  const uy = Math.cos(towards);
  const speed = Math.max(1, wind.speed);
  const sigma = SIGMA[wind.stability];
  return releases.reduce((sum, release) => {
    const dx = x - release.x;
    const dy = y - release.y;
    const downwind = dx * ux + dy * uy;
    if (downwind <= 1 || release.rate <= 0) return sum;
    const crosswind = dx * uy - dy * ux;
    const sy = sigma.y * downwind ** 0.9;
    const sz = sigma.z * downwind ** 0.85;
    const gramsPerSecond = release.rate / 3.6;
    const centre = gramsPerSecond / (Math.PI * speed * sy * sz);
    return sum + centre * Math.exp(-(crosswind ** 2) / (2 * sy ** 2)) * Math.exp(-(release.height ** 2) / (2 * sz ** 2)) * 1e6;
  }, 0);
}

// ───────────────────────────── State ─────────────────────────────

export function initialEmissionState(profile: SiteProfile, start: Partial<Pick<EmissionState, 'pollutant' | 'averaging' | 'point'>> = {}): EmissionState {
  return {
    pollutant: start.pollutant ?? 'nox',
    averaging: start.averaging ?? 'hour',
    hour: HOURS - 1,
    point: start.point ?? profile.points[0].id,
    event: null,
    events: {},
    calibrations: {},
    substituted: [],
    draft: NO_SCENARIO,
    scenario: NO_SCENARIO,
    history: [],
    announcement: '',
  };
}

function scenarioWords(scenario: Scenario): string {
  const parts = [scenario.gtgCut > 0 ? `gas turbine load down ${scenario.gtgCut} %` : null, scenario.lowSulphur ? 'low-sulphur fuel gas' : null, scenario.flareRecovery ? 'flare gas to recovery' : null].filter((part): part is string => part !== null);
  return parts.length === 0 ? 'no measures' : parts.join(', ');
}

/** The reducer for one site. Events are re-derived from the data, so an action on an unknown event is ignored. */
export function createEmissionReducer(profile: SiteProfile): (state: EmissionState, action: EmissionAction) => EmissionState {
  const name = (point: string): string => profile.points.find((item) => item.id === point)?.name ?? point;
  const find = (state: EmissionState, id: string): EmissionEvent | undefined => deriveEvents(profile, state).find((event) => event.id === id);
  const describe = (event: EmissionEvent): string => `${POLLUTANTS[event.pollutant].label} exceedance at ${name(event.point)}, ${hourLabel(profile, event.start)}`;
  const record = (state: EmissionState, id: string): EventRecord => state.events[id] ?? { notes: [], notified: false };
  const open = (state: EmissionState, event: EmissionEvent, announcement: string): EmissionState => ({ ...state, event: event.id, point: event.point, pollutant: event.pollutant, averaging: 'hour', hour: event.start, announcement });

  return (state, action) => {
    switch (action.type) {
      case 'setPollutant':
        return action.pollutant === state.pollutant ? state : { ...state, pollutant: action.pollutant, announcement: `Showing ${POLLUTANTS[action.pollutant].name.toLowerCase()}.` };
      case 'setAveraging':
        return action.averaging === state.averaging ? state : { ...state, averaging: action.averaging, announcement: `Judging against the ${AVERAGING_NAMES[action.averaging].toLowerCase()} limit.` };
      case 'setHour':
      case 'stepHour': {
        const hour = clamp(Math.round(action.type === 'setHour' ? action.hour : state.hour + action.by), 0, HOURS - 1);
        if (hour === state.hour) return state;
        const wind = profile.wind[HOURS + hour];
        return { ...state, hour, announcement: `Showing ${hourLabel(profile, hour)}. Wind from ${Math.round(wind.dir)}° at ${wind.speed.toFixed(1)} m/s, stability ${wind.stability}.` };
      }
      case 'stepEvent': {
        const events = deriveEvents(profile, state);
        const current = events.findIndex((event) => event.id === state.event);
        const next = current === -1 ? (action.by === 1 ? events.find((event) => event.start > state.hour) ?? events[0] : [...events].reverse().find((event) => event.start < state.hour) ?? events[events.length - 1]) : events[(current + action.by + events.length) % events.length];
        return next ? open(state, next, `${describe(next)}: ${Math.round(next.percent)} % of the 1-hour limit.`) : { ...state, announcement: 'No exceedances in the last 24 hours.' };
      }
      case 'selectPoint':
        if (action.point === state.point || !profile.data[action.point]) return state;
        return { ...state, point: action.point, event: null, announcement: `${name(action.point)} selected.` };
      case 'selectEvent': {
        const event = find(state, action.event);
        return event ? open(state, event, `${describe(event)} selected: ${Math.round(event.percent)} % of the 1-hour limit.`) : state;
      }
      case 'acknowledge': {
        const event = find(state, action.event);
        if (!event || action.cause.trim() === '') return state;
        return { ...state, events: { ...state.events, [event.id]: { ...record(state, event.id), cause: action.cause } }, announcement: `${describe(event)} acknowledged. Cause: ${action.cause}.` };
      }
      case 'addNote': {
        const event = find(state, action.event);
        const note = action.note.trim();
        if (!event || note === '') return state;
        const previous = record(state, event.id);
        return { ...state, events: { ...state.events, [event.id]: { ...previous, notes: [...previous.notes, note] } }, announcement: `Note added to the ${describe(event)}.` };
      }
      case 'notify': {
        const event = find(state, action.event);
        if (!event) return state;
        const previous = record(state, event.id);
        if (previous.notified) return state;
        if (!previous.cause) return { ...state, announcement: 'Acknowledge the exceedance with a cause before notifying the regulator.' };
        const left = hoursToDeadline(event);
        return { ...state, events: { ...state.events, [event.id]: { ...previous, notified: true } }, announcement: `Regulator notified of the ${describe(event)}, ${left} ${left === 1 ? 'hour' : 'hours'} before the deadline.` };
      }
      case 'startCalibration': {
        const spec = profile.points.find((point) => point.id === action.point);
        if (!spec) return state;
        if (spec.method !== 'cems') return { ...state, announcement: `${spec.name} is calculated from flow and has no analyser to calibrate.` };
        const hours = state.calibrations[spec.id] ?? [];
        if (hours.includes(state.hour)) return { ...state, announcement: `${spec.name} is already in calibration at ${hourLabel(profile, state.hour)}.` };
        const calibrations = { ...state.calibrations, [spec.id]: [...hours, state.hour] };
        const share = availability(profile, spec.id, { calibrations, substituted: state.substituted });
        return { ...state, calibrations, announcement: `Calibration started on ${spec.name}. ${hourLabel(profile, state.hour)} is marked invalid; availability is now ${share.toFixed(1)} %.` };
      }
      case 'substitute': {
        const spec = profile.points.find((point) => point.id === action.point);
        if (!spec || state.substituted.includes(spec.id)) return state;
        const invalid = effectiveStatus(profile, spec.id, state).slice(HOURS).filter((item) => item !== 'valid').length;
        if (invalid === 0) return { ...state, announcement: `${spec.name} has no invalid hours to substitute.` };
        return { ...state, substituted: [...state.substituted, spec.id], announcement: `${invalid} invalid ${invalid === 1 ? 'hour' : 'hours'} at ${spec.name} filled with substitute values and flagged.` };
      }
      case 'setDraft': {
        const draft = { ...state.draft, ...action.draft, gtgCut: clamp(action.draft.gtgCut ?? state.draft.gtgCut, 0, 50) };
        return sameScenario(draft, state.draft) ? state : { ...state, draft, announcement: `What-if: ${scenarioWords(draft)}.` };
      }
      case 'applyScenario':
        if (sameScenario(state.draft, state.scenario)) return { ...state, announcement: 'The what-if is already applied.' };
        return { ...state, scenario: state.draft, history: [...state.history, state.scenario], announcement: `What-if applied: ${scenarioWords(state.draft)}. Rates, plumes and the forecast now show predicted values.` };
      case 'undoScenario': {
        const previous = state.history[state.history.length - 1];
        if (!previous) return { ...state, announcement: 'Nothing to undo.' };
        return { ...state, scenario: previous, draft: previous, history: state.history.slice(0, -1), announcement: `What-if undone: ${scenarioWords(previous)}.` };
      }
      case 'resetScenario':
        if (!isScenarioActive(state.scenario) && !isScenarioActive(state.draft) && state.history.length === 0) return state;
        return { ...state, scenario: NO_SCENARIO, draft: NO_SCENARIO, history: [], announcement: 'What-if reset. Showing measured values.' };
      default:
        return state;
    }
  };
}

// ───────────────────────────── View ─────────────────────────────

export type PointView = {
  id: string;
  spec: PointSpec;
  /** Value judged against the limit at the hour on screen, and the matching mass rate in kg/h. */
  value: number | null;
  rate: number | null;
  limit: number | null;
  /** Percent of the limit, the room left under it, and hours of the 24 above it. */
  percent: number | null;
  margin: number | null;
  hoursAbove: number;
  state: 'Compliant' | 'Near limit' | 'Above limit' | 'No data' | 'Not emitted';
  tone: ModelTone;
  status: AnalyserStatus;
  substituted: boolean;
  availability: number;
  load: number;
  plume: Plume;
};

export type PlaceView = MapPlace & {
  /** Predicted ground-level concentration including background, µg/m³. */
  value: number;
  /** Percent of the ambient guideline; `null` where the pollutant has none. */
  percent: number | null;
  tone: ModelTone;
  state: string;
};

export type EventView = EmissionEvent & {
  status: EventStatus;
  cause: string | null;
  notes: readonly string[];
  /** Hours left to notify; negative once the deadline has passed. */
  deadline: number;
};

export type CapView = {
  pollutant: PollutantId;
  cap: number;
  /** Tonnes so far this year, and at year end if today's rate holds, as applied and as drafted. */
  toDate: number;
  forecast: number;
  draftForecast: number;
  percent: number;
  forecastPercent: number;
  tone: ModelTone;
  state: string;
};

export type InspectorView = {
  series: Series;
  /** Runs of hours above the limit for the chosen averaging period: first and last hour. */
  above: { from: number; to: number }[];
  /** Runs of hours without valid measured data, with the reason. */
  invalid: { from: number; to: number; status: AnalyserStatus; substituted: boolean }[];
  lastCheck: { hoursAgo: number; zero: number; span: number; withinLimit: boolean };
  measured: number;
  o2: number;
};

export type Headline = {
  inCompliance: number;
  judged: number;
  openExceedances: number;
  worst: { point: string; percent: number } | null;
  availability: number;
  /** Tonnes of CO₂ equivalent over the 24 hours on screen. */
  co2e: number;
  toDate: number;
  cap: number;
};

export type EmissionView = {
  hour: number;
  wind: Wind;
  /** Hours of the 24 the wind blew from each of eight sectors, north first, clockwise. */
  rose: number[];
  points: PointView[];
  selected: PointView;
  inspector: InspectorView;
  stations: PlaceView[];
  receptors: PlaceView[];
  events: EventView[];
  event: EventView | null;
  /** Hours on screen with at least one exceedance. */
  eventHours: number[];
  caps: CapView[];
  cap: CapView;
  /** Cumulative tonnes per month: measured so far, then the forecast as applied and as drafted. */
  capSeries: { measured: number[]; forecast: number[]; draft: number[] };
  headline: Headline;
  predicted: boolean;
  canApply: boolean;
  canUndo: boolean;
  canReset: boolean;
};

function runs<T>(items: readonly T[], keep: (item: T) => boolean): { from: number; to: number }[] {
  const found: { from: number; to: number }[] = [];
  items.forEach((item, index) => {
    const last = found[found.length - 1];
    if (!keep(item)) return;
    if (last && last.to === index - 1) last.to = index;
    else found.push({ from: index, to: index });
  });
  return found;
}

function place(releases: readonly Release[], wind: Wind, pollutant: PollutantId, item: MapPlace): PlaceView {
  const spec = POLLUTANTS[pollutant];
  const value = spec.background + groundLevel(releases, wind, item.x, item.y);
  const percent = spec.ambient === null ? null : (value / spec.ambient) * 100;
  const tone: ModelTone = percent === null ? 'neutral' : percent >= 100 ? 'critical' : percent >= 50 ? 'warning' : 'success';
  return { ...item, value, percent, tone, state: percent === null ? 'No guideline' : percent >= 100 ? 'Above guideline' : percent >= 50 ? 'Elevated' : 'Normal' };
}

/** Tonnes a day at today's rates, summed over all points, under a what-if. */
function dailyMass(profile: SiteProfile, pollutant: PollutantId, overrides: Overrides, scenario: Scenario): number {
  return profile.points.reduce((sum, spec) => sum + pointSeries(profile, spec.id, pollutant, 'hour', { calibrations: overrides.calibrations, substituted: [spec.id] }, scenario).rates.reduce<number>((total, rate) => total + (rate ?? 0), 0), 0) / 1000;
}

/** Everything a screen draws for a state. */
export function deriveView(profile: SiteProfile, state: EmissionState): EmissionView {
  const { pollutant, averaging, hour } = state;
  const wind = profile.wind[HOURS + hour];
  const spec = POLLUTANTS[pollutant];

  const points: PointView[] = profile.points.map((point) => {
    const series = pointSeries(profile, point.id, pollutant, averaging, state, state.scenario);
    const value = series.values[hour];
    const rate = series.rates[hour];
    const { limit } = series;
    const percent = value === null || limit === null ? null : (value / limit) * 100;
    const emitted = limit !== null;
    const stateWord: PointView['state'] = !emitted ? 'Not emitted' : percent === null ? 'No data' : percent > 100 ? 'Above limit' : percent >= 80 ? 'Near limit' : 'Compliant';
    const tone: ModelTone = stateWord === 'Above limit' ? 'critical' : stateWord === 'Near limit' ? 'warning' : stateWord === 'Compliant' ? 'success' : 'neutral';
    return {
      id: point.id,
      spec: point,
      value,
      rate,
      limit,
      percent,
      margin: value === null || limit === null ? null : limit - value,
      hoursAbove: limit === null ? 0 : series.values.filter((item) => item !== null && item > limit).length,
      state: stateWord,
      tone,
      status: series.status[hour],
      substituted: series.substituted[hour],
      availability: availability(profile, point.id, state),
      load: series.load[hour],
      plume: plumeFor(wind, point.height, rate ?? 0, spec.plumeRef),
    };
  });

  const selected = points.find((point) => point.id === state.point) ?? points[0];
  const series = pointSeries(profile, selected.id, pollutant, averaging, state, state.scenario);
  const check = profile.data[selected.id].lastCheck;
  const calibrated = state.calibrations[selected.id] ?? [];
  const lastCalibration = calibrated.length > 0 ? Math.max(...calibrated) : null;
  const lastCheck = lastCalibration === null ? check : { hoursAgo: HOURS - 1 - lastCalibration, zero: 0.1, span: 0.2 };
  const inspector: InspectorView = {
    series,
    above: series.limit === null ? [] : runs(series.values, (value) => value !== null && series.limit !== null && value > series.limit),
    invalid: runs(series.status, (status) => status !== 'valid').map((run) => ({ ...run, status: series.status[run.from], substituted: series.substituted[run.from] })),
    lastCheck: { ...lastCheck, withinLimit: Math.max(Math.abs(lastCheck.zero), Math.abs(lastCheck.span)) <= DRIFT_LIMIT },
    measured: series.measured[hour],
    o2: series.o2[hour],
  };

  // Dispersion uses the hourly rate, whatever the averaging period on screen.
  const releases: Release[] = profile.points.map((point) => ({ x: point.x, y: point.y, height: point.height, rate: pointSeries(profile, point.id, pollutant, 'hour', { calibrations: state.calibrations, substituted: [point.id] }, state.scenario).rates[hour] ?? 0 }));

  const events: EventView[] = deriveEvents(profile, state).map((event) => {
    const saved = state.events[event.id];
    return { ...event, status: eventStatus(saved), cause: saved?.cause ?? null, notes: saved?.notes ?? [], deadline: hoursToDeadline(event) };
  });

  const month = profile.annual[pollutant].monthly.length;
  const capFor = (id: PollutantId): CapView => {
    const { cap, monthly } = profile.annual[id];
    const toDate = monthly[monthly.length - 1] ?? 0;
    const forecast = toDate + dailyMass(profile, id, state, state.scenario) * profile.daysRemaining;
    const draftForecast = toDate + dailyMass(profile, id, state, state.draft) * profile.daysRemaining;
    const forecastPercent = (forecast / cap) * 100;
    return { pollutant: id, cap, toDate, forecast, draftForecast, percent: (toDate / cap) * 100, forecastPercent, tone: forecastPercent > 100 ? 'critical' : forecastPercent >= 90 ? 'warning' : 'success', state: forecastPercent > 100 ? 'Over cap at year end' : forecastPercent >= 90 ? 'Close to cap' : 'Inside cap' };
  };
  const caps = POLLUTANT_IDS.map(capFor);
  const cap = caps.find((item) => item.pollutant === pollutant) ?? caps[0];
  const project = (end: number): number[] => Array.from({ length: 12 }, (_, index) => (index < month ? profile.annual[pollutant].monthly[index] : cap.toDate + ((end - cap.toDate) * (index - month + 1)) / (12 - month)));

  const judged = points.filter((point) => point.limit !== null);
  const worst = judged.filter((point) => point.percent !== null).sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0))[0];
  const monitored = profile.points.filter((point) => point.method === 'cems');
  const co2e = POLLUTANT_IDS.reduce((sum, id) => sum + (POLLUTANTS[id].gwp === 0 ? 0 : dailyMass(profile, id, state, NO_SCENARIO) * POLLUTANTS[id].gwp), 0);

  return {
    hour,
    wind,
    rose: Array.from({ length: 8 }, (_, sector) => profile.wind.slice(HOURS).filter((item) => Math.round(item.dir / 45) % 8 === sector).length),
    points,
    selected,
    inspector,
    stations: profile.stations.map((item) => place(releases, wind, pollutant, item)),
    receptors: profile.receptors.map((item) => place(releases, wind, pollutant, item)),
    events,
    event: events.find((event) => event.id === state.event) ?? null,
    eventHours: Array.from(new Set(events.flatMap((event) => Array.from({ length: event.hours }, (_, index) => event.start + index)))).sort((a, b) => a - b),
    caps,
    cap,
    capSeries: { measured: [...profile.annual[pollutant].monthly], forecast: project(cap.forecast), draft: project(cap.draftForecast) },
    headline: {
      inCompliance: judged.filter((point) => point.state !== 'Above limit').length,
      judged: judged.length,
      openExceedances: events.filter((event) => event.status === 'open').length,
      worst: worst && worst.percent !== null ? { point: worst.id, percent: worst.percent } : null,
      availability: mean(monitored.map((point) => availability(profile, point.id, state))),
      co2e,
      toDate: cap.toDate,
      cap: cap.cap,
    },
    predicted: isScenarioActive(state.scenario),
    canApply: !sameScenario(state.draft, state.scenario),
    canUndo: state.history.length > 0,
    canReset: isScenarioActive(state.scenario) || isScenarioActive(state.draft) || state.history.length > 0,
  };
}

// ───────────────────────────── Formatting ─────────────────────────────

function figure(value: number): string {
  const size = Math.abs(value);
  const decimals = size >= 100 ? 0 : size >= 10 ? 1 : 2;
  return value.toLocaleString('en-GB', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** A concentration (internal mg/Nm³) in the pollutant's display unit: "148 mg/Nm³", "62.1 g/Nm³". */
export function formatConc(pollutant: PollutantId, value: number | null, withUnit = true): string {
  if (value === null) return 'No data';
  const spec = POLLUTANTS[pollutant];
  return withUnit ? `${figure(value * spec.scale)} ${spec.concUnit}` : figure(value * spec.scale);
}

/** A mass rate (internal kg/h) in the pollutant's display unit: "18.4 kg/h", "27.3 t/h". */
export function formatRate(pollutant: PollutantId, value: number | null, withUnit = true): string {
  if (value === null) return 'No data';
  const spec = POLLUTANTS[pollutant];
  return withUnit ? `${figure(value * spec.scale)} ${spec.rateUnit}` : figure(value * spec.scale);
}

/** A mass (internal tonnes) in the pollutant's display unit: "212 t", "184 kt". */
export function formatMass(pollutant: PollutantId, value: number | null, withUnit = true): string {
  if (value === null) return 'No data';
  const spec = POLLUTANTS[pollutant];
  return withUnit ? `${figure(value * spec.scale)} ${spec.massUnit}` : figure(value * spec.scale);
}

/** The judged value in the unit of the averaging period: a concentration, or a mass for 12 months. */
export function formatValue(pollutant: PollutantId, averaging: AveragingId, value: number | null, withUnit = true): string {
  return averaging === 'year' ? formatMass(pollutant, value, withUnit) : formatConc(pollutant, value, withUnit);
}

export function valueUnit(pollutant: PollutantId, averaging: AveragingId): string {
  return averaging === 'year' ? POLLUTANTS[pollutant].massUnit : POLLUTANTS[pollutant].concUnit;
}
