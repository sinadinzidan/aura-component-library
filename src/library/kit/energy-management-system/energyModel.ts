/**
 * The model behind the energy management system screen: one day of a site microgrid, hour by hour.
 *
 * Everything here is pure. `solveHour` balances one hour, `simulateDay` carries the battery's
 * state of charge through 24 hours, `planFor` searches for a better dispatch, `createEnergyReducer`
 * turns operator actions into state, and `deriveView` turns state into what a screen draws.
 *
 * Balance rule, true for every hour: supply = served load + export + battery charging, where
 * supply = gas turbines + wind + solar + battery discharge + grid import.
 */

export const SOURCE_IDS = ['gtg1', 'gtg2', 'wind', 'solar', 'battery', 'grid'] as const;
export type SourceId = (typeof SOURCE_IDS)[number];

export const LOAD_IDS = ['compression', 'pumps', 'utilities', 'cooling', 'accommodation'] as const;
export type LoadId = (typeof LOAD_IDS)[number];

export type NodeId = SourceId | LoadId;
export type GeneratorId = 'gtg1' | 'gtg2';
export type RenewableId = 'wind' | 'solar';
export type BatteryMode = 'charge' | 'hold' | 'discharge';
export type Objective = 'cost' | 'carbon' | 'resilience';
export type EnergyEvent = 'none' | 'gtg1-trip' | 'grid-outage';
export type ModelTone = 'neutral' | 'success' | 'warning' | 'critical' | 'info';

export const OBJECTIVES: readonly Objective[] = ['cost', 'carbon', 'resilience'];
export const BATTERY_MODES: readonly BatteryMode[] = ['charge', 'hold', 'discharge'];

export type PlantSpec = {
  /** Both gas turbine generators are the same machine. Costs in € and CO₂ in tonnes. */
  gtg: { min: number; max: number; costPerMwh: number; noLoadCost: number; co2PerMwh: number; noLoadCo2: number };
  wind: { rated: number };
  solar: { rated: number };
  /** Power in MW, energy in MWh, state of charge limits in percent. */
  battery: { power: number; energy: number; minSoc: number; maxSoc: number; startSoc: number };
  /** Export earns `exportFactor` of the price; import above the nomination pays `imbalanceFactor` times it. */
  grid: { importLimit: number; exportLimit: number; co2PerMwh: number; exportFactor: number; imbalanceFactor: number };
  /** What shedding a load removes (0–1 of its demand) and when it goes; `null` order = essential. */
  loads: Record<LoadId, { shedFraction: number; shedOrder: number | null }>;
};

export const DEFAULT_PLANT: PlantSpec = {
  gtg: { min: 12, max: 32, costPerMwh: 71, noLoadCost: 460, co2PerMwh: 0.5, noLoadCo2: 2.4 },
  wind: { rated: 16 },
  solar: { rated: 6 },
  battery: { power: 8, energy: 32, minSoc: 10, maxSoc: 95, startSoc: 55 },
  grid: { importLimit: 25, exportLimit: 15, co2PerMwh: 0.03, exportFactor: 0.9, imbalanceFactor: 1.3 },
  loads: {
    compression: { shedFraction: 0.5, shedOrder: 3 },
    pumps: { shedFraction: 1, shedOrder: 2 },
    utilities: { shedFraction: 0, shedOrder: null },
    cooling: { shedFraction: 0.7, shedOrder: 1 },
    accommodation: { shedFraction: 0, shedOrder: null },
  },
};

export type HourInput = {
  demand: Record<LoadId, number>;
  /** Available wind and solar power before any curtailment, MW. */
  wind: number;
  solar: number;
  /** Grid price, € per MWh. */
  price: number;
  /** The day-ahead schedule: what the battery and the grid tie do unless the operator overrides. */
  battery: { mode: BatteryMode; rate: number };
  /** Nominated exchange: positive imports, negative exports. */
  grid: number;
};

export type DayProfile = {
  plant: PlantSpec;
  /** Index of the live hour. Hours before it are recorded, hours after it are forecast. */
  nowHour: number;
  hours: readonly HourInput[];
};

/** The operator's settings. They act from the live hour onwards; recorded hours keep the live dispatch. */
export type Dispatch = {
  gtg1: boolean;
  gtg2: boolean;
  /** Percent of available output held back, 0–100. */
  windCurtail: number;
  solarCurtail: number;
  battery: BatteryMode | 'schedule';
  /** MW used when the battery is told to charge or discharge. */
  batteryRate: number;
  /** MW nominated on the grid tie (positive imports), or the day-ahead schedule. */
  grid: number | 'schedule';
  shed: readonly LoadId[];
};

export const LIVE_DISPATCH: Dispatch = {
  gtg1: true,
  gtg2: false,
  windCurtail: 0,
  solarCurtail: 0,
  battery: 'schedule',
  batteryRate: 4,
  grid: 'schedule',
  shed: [],
};

export type LoadResult = {
  /** What the load asks for when nothing is shed. */
  demand: number;
  served: number;
  shed: 'none' | 'manual' | 'auto';
  /** Demand that should have been met but was not. */
  unserved: number;
};

export type HourResult = {
  hour: number;
  forecast: boolean;
  gtg1: number;
  gtg2: number;
  gtgOnline: Record<GeneratorId, boolean>;
  gtgTripped: boolean;
  wind: number;
  solar: number;
  available: Record<RenewableId, number>;
  curtailed: Record<RenewableId, number>;
  /** Renewable output thrown away because nothing could take it. */
  spilled: number;
  discharge: number;
  charge: number;
  batteryMode: BatteryMode;
  /** The battery was forced to discharge by the automatic response to an event. */
  batteryAuto: boolean;
  socStart: number;
  socEnd: number;
  gridImport: number;
  gridExport: number;
  gridSetpoint: number;
  gridOut: boolean;
  loads: Record<LoadId, LoadResult>;
  /** Demand before shedding. */
  demand: number;
  served: number;
  /** Gas turbines + wind + solar. */
  generation: number;
  /** Generation + battery discharge + grid import. */
  supply: number;
  unserved: number;
  shedMw: number;
  cost: number;
  co2: number;
  /** kg CO₂ per MWh served. */
  co2Intensity: number;
  renewableShare: number;
  reserveMw: number;
  reserveMargin: number;
  /** Spare capacity after losing the worst single source; negative means load would be lost. */
  n1Margin: number;
  price: number;
};

const EPSILON = 1e-6;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const round1 = (value: number): number => Math.round(value * 10) / 10;

/** Loads in the order the automatic load shedding takes them. */
export function shedSequence(plant: PlantSpec): LoadId[] {
  return LOAD_IDS.filter((id) => plant.loads[id].shedOrder !== null).sort(
    (a, b) => (plant.loads[a].shedOrder ?? 0) - (plant.loads[b].shedOrder ?? 0),
  );
}

/** Loads in the order a shortfall reaches them: sheddable first, essentials last. */
function shortfallSequence(plant: PlantSpec): LoadId[] {
  return [...shedSequence(plant), ...LOAD_IDS.filter((id) => plant.loads[id].shedOrder === null)];
}

type AutoResponse = { battery: boolean; shed: readonly LoadId[] };

function settle(plant: PlantSpec, input: HourInput, dispatch: Dispatch, event: EnergyEvent, socStart: number, hour: number, forecast: boolean, auto: AutoResponse): HourResult {
  // 1. What the loads ask for.
  const shedState = (id: LoadId): LoadResult['shed'] => (plant.loads[id].shedFraction === 0 ? 'none' : dispatch.shed.includes(id) ? 'manual' : auto.shed.includes(id) ? 'auto' : 'none');
  const requested = (id: LoadId): number => input.demand[id] * (shedState(id) === 'none' ? 1 : 1 - plant.loads[id].shedFraction);
  const demand = LOAD_IDS.reduce((sum, id) => sum + input.demand[id], 0);
  const requestedTotal = LOAD_IDS.reduce((sum, id) => sum + requested(id), 0);

  // 2. Renewables after operator curtailment.
  let wind = input.wind * (1 - clamp(dispatch.windCurtail, 0, 100) / 100);
  let solar = input.solar * (1 - clamp(dispatch.solarCurtail, 0, 100) / 100);
  const curtailed = { wind: input.wind - wind, solar: input.solar - solar };

  // 3. Battery, limited by its rating and by the energy it holds or can still take in one hour.
  const { battery } = plant;
  const canDischarge = Math.min(battery.power, Math.max(0, ((socStart - battery.minSoc) / 100) * battery.energy));
  const canCharge = Math.min(battery.power, Math.max(0, ((battery.maxSoc - socStart) / 100) * battery.energy));
  const scheduled = dispatch.battery === 'schedule';
  const batteryMode: BatteryMode = auto.battery ? 'discharge' : scheduled ? input.battery.mode : dispatch.battery === 'schedule' ? 'hold' : dispatch.battery;
  const rate = auto.battery ? battery.power : scheduled ? input.battery.rate : dispatch.batteryRate;
  let discharge = batteryMode === 'discharge' ? Math.min(rate, canDischarge) : 0;
  const charge = batteryMode === 'charge' ? Math.min(rate, canCharge) : 0;

  // 4. Grid tie: a nomination inside the limits; nothing during an outage.
  const gridOut = event === 'grid-outage';
  const importLimit = gridOut ? 0 : plant.grid.importLimit;
  const exportLimit = gridOut ? 0 : plant.grid.exportLimit;
  const gridSetpoint = clamp(dispatch.grid === 'schedule' ? input.grid : dispatch.grid, -exportLimit, importLimit);

  // 5. Gas turbines swing: they take what is left, between minimum stable load and maximum.
  const gtgTripped = event === 'gtg1-trip';
  const gtgOnline = { gtg1: dispatch.gtg1 && !gtgTripped, gtg2: dispatch.gtg2 };
  const online = Number(gtgOnline.gtg1) + Number(gtgOnline.gtg2);
  const residual = requestedTotal + charge - wind - solar - discharge - gridSetpoint;
  let gas = clamp(residual, online * plant.gtg.min, online * plant.gtg.max);
  let shortfall = Math.max(0, residual - gas);
  let surplus = Math.max(0, gas - residual);

  // 6. A shortfall draws more grid import up to the limit; what is left is unserved.
  let grid = gridSetpoint;
  const extraImport = Math.min(shortfall, importLimit - grid);
  grid += extraImport;
  shortfall -= extraImport;

  // 7. A surplus is exported, then renewables are spilled, then the battery and turbines back off.
  const extraExport = Math.min(surplus, grid + exportLimit);
  grid -= extraExport;
  surplus -= extraExport;
  const spilled = Math.min(surplus, wind + solar);
  if (spilled > EPSILON) {
    const share = wind / (wind + solar);
    wind -= spilled * share;
    solar -= spilled * (1 - share);
    surplus -= spilled;
  }
  const lessDischarge = Math.min(surplus, discharge);
  discharge -= lessDischarge;
  surplus -= lessDischarge;
  gas = Math.max(0, gas - surplus);

  // 8. Unserved load lands on the loads in shedding order.
  let unservedLeft = shortfall < EPSILON ? 0 : shortfall;
  const unservedBy: Partial<Record<LoadId, number>> = {};
  for (const id of shortfallSequence(plant)) {
    const taken = Math.min(unservedLeft, requested(id));
    unservedBy[id] = taken;
    unservedLeft -= taken;
  }
  const loadResult = (id: LoadId): LoadResult => {
    const missing = unservedBy[id] ?? 0;
    return { demand: input.demand[id], served: requested(id) - missing, shed: shedState(id), unserved: missing };
  };
  const loads: Record<LoadId, LoadResult> = {
    compression: loadResult('compression'),
    pumps: loadResult('pumps'),
    utilities: loadResult('utilities'),
    cooling: loadResult('cooling'),
    accommodation: loadResult('accommodation'),
  };

  const unserved = shortfall < EPSILON ? 0 : shortfall;
  const served = requestedTotal - unserved;
  const gtg1 = gtgOnline.gtg1 ? gas / online : 0;
  const gtg2 = gtgOnline.gtg2 ? gas / online : 0;
  const gridImport = Math.max(0, grid);
  const gridExport = Math.max(0, -grid);
  const generation = gas + wind + solar;
  const supply = generation + discharge + gridImport;

  // 9. Money, carbon and margins.
  const unplanned = Math.max(0, gridImport - Math.max(0, gridSetpoint));
  const cost =
    online * plant.gtg.noLoadCost +
    gas * plant.gtg.costPerMwh +
    (gridImport - unplanned) * input.price +
    unplanned * input.price * plant.grid.imbalanceFactor -
    gridExport * input.price * plant.grid.exportFactor;
  const co2 = online * plant.gtg.noLoadCo2 + gas * plant.gtg.co2PerMwh + gridImport * plant.grid.co2PerMwh;
  const batteryHeadroom = Math.max(0, canDischarge - discharge);
  const reserveMw = online * plant.gtg.max - gas + batteryHeadroom + (importLimit - gridImport);
  const renewables = wind + solar;
  const lossCases: number[] = [online * plant.gtg.max + canDischarge + renewables - requestedTotal];
  if (online > 0) lossCases.push((online - 1) * plant.gtg.max + canDischarge + importLimit + renewables - requestedTotal);

  return {
    hour,
    forecast,
    gtg1,
    gtg2,
    gtgOnline,
    gtgTripped,
    wind,
    solar,
    available: { wind: input.wind, solar: input.solar },
    curtailed,
    spilled,
    discharge,
    charge,
    batteryMode: discharge > EPSILON ? 'discharge' : charge > EPSILON ? 'charge' : 'hold',
    batteryAuto: auto.battery,
    socStart,
    socEnd: clamp(socStart + ((charge - discharge) / battery.energy) * 100, 0, 100),
    gridImport,
    gridExport,
    gridSetpoint,
    gridOut,
    loads,
    demand,
    served,
    generation,
    supply,
    unserved,
    shedMw: demand - requestedTotal,
    cost,
    co2,
    co2Intensity: served > EPSILON ? (co2 * 1000) / served : 0,
    renewableShare: supply > EPSILON ? (renewables / supply) * 100 : 0,
    reserveMw,
    reserveMargin: served > EPSILON ? (reserveMw / served) * 100 : 0,
    n1Margin: Math.min(...lossCases),
    price: input.price,
  };
}

type SolveOptions = { socStart?: number; hour?: number; forecast?: boolean };

/**
 * Balances one hour. Without an event a shortfall beyond the grid limit stays unserved (an alarm
 * the operator must act on). During an event the plant's automatic response runs: the battery is
 * forced to discharge, then sheddable loads are dropped in order until the balance is restored.
 */
export function solveHour(plant: PlantSpec, input: HourInput, dispatch: Dispatch, event: EnergyEvent = 'none', options: SolveOptions = {}): HourResult {
  const { socStart = plant.battery.startSoc, hour = 0, forecast = false } = options;
  let auto: AutoResponse = { battery: false, shed: [] };
  let result = settle(plant, input, dispatch, event, socStart, hour, forecast, auto);
  if (event === 'none' || result.unserved === 0) return result;

  auto = { battery: true, shed: [] };
  result = settle(plant, input, dispatch, event, socStart, hour, forecast, auto);
  for (const id of shedSequence(plant)) {
    if (result.unserved === 0) break;
    if (dispatch.shed.includes(id)) continue;
    auto = { battery: true, shed: [...auto.shed, id] };
    result = settle(plant, input, dispatch, event, socStart, hour, forecast, auto);
  }
  return result;
}

/** All 24 hours: recorded hours with the live dispatch, the live hour and forecast with `dispatch`. */
export function simulateDay(profile: DayProfile, dispatch: Dispatch = LIVE_DISPATCH, event: EnergyEvent = 'none'): HourResult[] {
  let soc = profile.plant.battery.startSoc;
  return profile.hours.map((input, hour) => {
    const acts = hour >= profile.nowHour;
    const result = solveHour(profile.plant, input, acts ? dispatch : LIVE_DISPATCH, acts ? event : 'none', { socStart: soc, hour, forecast: hour > profile.nowHour });
    soc = result.socEnd;
    return result;
  });
}

/** Residual of the balance rule for one hour; zero when the hour is physically consistent. */
export function balanceError(result: HourResult): number {
  return result.supply - (result.served + result.gridExport + result.charge);
}

// ───────────────────────────── Optimiser ─────────────────────────────

export type PlanChange = { id: string; label: string; detail: string };

export type Plan = {
  objective: Objective;
  dispatch: Dispatch;
  changes: PlanChange[];
  /** Hour the per-hour figures refer to: the live hour, where the plan starts to act. */
  hour: number;
  /** Current minus planned, so a positive number is a saving. */
  hourSaving: { cost: number; co2: number };
  horizonSaving: { cost: number; co2: number };
  /** Planned minus current reserve at `hour`, MW. */
  reserveGain: number;
  /** Load the plan brings back at `hour`, MW: shed or unserved now, served after. */
  servedGain: number;
  unservedAfter: number;
};

const UNSERVED_PENALTY = 100_000;
/** What a MWh left in the battery at midnight is worth to each objective. */
const STORED_VALUE = { cost: 60, carbon: 0.25 };

function horizon(day: readonly HourResult[], nowHour: number): HourResult[] {
  return day.slice(nowHour);
}

function score(objective: Objective, hours: readonly HourResult[], plant: PlantSpec): number {
  const last = hours[hours.length - 1];
  const stored = last ? (last.socEnd / 100) * plant.battery.energy : 0;
  const lost = hours.reduce((sum, hour) => sum + hour.unserved + hour.shedMw, 0);
  const cost = hours.reduce((sum, hour) => sum + hour.cost, 0);
  const co2 = hours.reduce((sum, hour) => sum + hour.co2, 0);
  if (objective === 'cost') return cost - stored * STORED_VALUE.cost + lost * UNSERVED_PENALTY;
  if (objective === 'carbon') return co2 - stored * STORED_VALUE.carbon + cost * 1e-6 + lost * UNSERVED_PENALTY;
  const worst = Math.min(...hours.map((hour) => hour.n1Margin));
  const mean = hours.reduce((sum, hour) => sum + hour.n1Margin, 0) / Math.max(hours.length, 1);
  // Among equally robust dispatches, prefer the one that leans least on the grid tie.
  const exchange = hours.reduce((sum, hour) => sum + hour.gridImport + hour.gridExport, 0);
  return -(worst * 100 + mean * 10) + exchange + cost * 1e-4 + lost * UNSERVED_PENALTY;
}

const PLAN_BATTERY: readonly Dispatch['battery'][] = ['schedule', 'hold', 'charge', 'discharge'];
const PLAN_GRID: readonly Dispatch['grid'][] = ['schedule', 0, 5, 10, 15, 20, 25, -5, -10];
const PLAN_RATE = 4;

function candidates(current: Dispatch): Dispatch[] {
  const list: Dispatch[] = [current];
  for (const gtg1 of [true, false]) {
    for (const gtg2 of [false, true]) {
      for (const battery of PLAN_BATTERY) {
        for (const grid of PLAN_GRID) {
          list.push({ gtg1, gtg2, windCurtail: 0, solarCurtail: 0, battery, batteryRate: battery === 'schedule' ? current.batteryRate : PLAN_RATE, grid, shed: [] });
        }
      }
    }
  }
  return list;
}

const GTG_NAME: Record<GeneratorId, string> = { gtg1: 'GTG-1', gtg2: 'GTG-2' };

export const LOAD_NAMES: Record<LoadId, string> = {
  compression: 'Compression trains',
  pumps: 'Export pumps',
  utilities: 'Utilities',
  cooling: 'Cooling',
  accommodation: 'Accommodation',
};

export const NODE_NAMES: Record<NodeId, string> = {
  gtg1: 'GTG-1',
  gtg2: 'GTG-2',
  wind: 'Wind',
  solar: 'Solar',
  battery: 'Battery',
  grid: 'Grid tie',
  ...LOAD_NAMES,
};

/** "12.3 MW" with one decimal. */
export function formatMw(value: number): string {
  return `${round1(Math.abs(value) < 0.05 ? 0 : value).toFixed(1)} MW`;
}

function gtgWord(result: HourResult, id: GeneratorId): string {
  if (id === 'gtg1' && result.gtgTripped) return 'tripped';
  return result.gtgOnline[id] ? formatMw(result[id]) : 'standby';
}

function batteryWord(result: HourResult): string {
  if (result.discharge > EPSILON) return `discharging ${formatMw(result.discharge)}`;
  if (result.charge > EPSILON) return `charging ${formatMw(result.charge)}`;
  return 'holding';
}

function gridWord(result: HourResult): string {
  if (result.gridOut) return 'outage';
  if (result.gridExport > EPSILON) return `export ${formatMw(result.gridExport)}`;
  return `import ${formatMw(result.gridImport)}`;
}

function describeChanges(from: Dispatch, to: Dispatch, before: HourResult, after: HourResult): PlanChange[] {
  const changes: PlanChange[] = [];
  for (const id of ['gtg1', 'gtg2'] as const) {
    if (from[id] === to[id]) continue;
    changes.push({ id, label: `${to[id] ? 'Start' : 'Stop'} ${GTG_NAME[id]}`, detail: `${gtgWord(before, id)} → ${gtgWord(after, id)}` });
  }
  if (from.battery !== to.battery || (to.battery !== 'schedule' && to.battery !== 'hold' && from.batteryRate !== to.batteryRate)) {
    const label =
      to.battery === 'schedule'
        ? 'Return battery to its schedule'
        : to.battery === 'hold'
          ? 'Hold battery'
          : `${to.battery === 'charge' ? 'Charge' : 'Discharge'} battery ${to.batteryRate} MW`;
    changes.push({ id: 'battery', label, detail: `${batteryWord(before)} → ${batteryWord(after)}` });
  }
  if (from.grid !== to.grid) {
    const label =
      to.grid === 'schedule'
        ? 'Return grid to the day-ahead nomination'
        : to.grid > 0
          ? `Set grid import to ${to.grid} MW`
          : to.grid < 0
            ? `Set grid export to ${-to.grid} MW`
            : 'Hold grid exchange at 0 MW';
    changes.push({ id: 'grid', label, detail: `${gridWord(before)} → ${gridWord(after)}` });
  }
  if (from.windCurtail !== to.windCurtail) changes.push({ id: 'wind', label: 'Release wind curtailment', detail: `${formatMw(before.wind)} → ${formatMw(after.wind)}` });
  if (from.solarCurtail !== to.solarCurtail) changes.push({ id: 'solar', label: 'Release solar curtailment', detail: `${formatMw(before.solar)} → ${formatMw(after.solar)}` });
  for (const id of from.shed) {
    if (!to.shed.includes(id)) changes.push({ id, label: `Restore ${LOAD_NAMES[id].toLowerCase()}`, detail: `${formatMw(before.loads[id].served)} → ${formatMw(after.loads[id].served)}` });
  }
  return changes;
}

type PlanContext = { objective: Objective; dispatch: Dispatch; event: EnergyEvent };

/**
 * The best dispatch for the objective from the live hour to midnight, found by trying every
 * combination of generator, battery and grid settings, with the difference to the current one.
 */
export function planFor(profile: DayProfile, context: PlanContext): Plan {
  const { objective, dispatch, event } = context;
  const hour = profile.nowHour;
  const currentDay = simulateDay(profile, dispatch, event);
  const currentHours = horizon(currentDay, profile.nowHour);

  let best = { dispatch, day: currentDay, score: score(objective, currentHours, profile.plant) };
  for (const candidate of candidates(dispatch).slice(1)) {
    const day = simulateDay(profile, candidate, event);
    const value = score(objective, horizon(day, profile.nowHour), profile.plant);
    if (value < best.score - 1e-9) best = { dispatch: candidate, day, score: value };
  }

  const plannedHours = horizon(best.day, profile.nowHour);
  const sum = (hours: readonly HourResult[], key: 'cost' | 'co2'): number => hours.reduce((total, item) => total + item[key], 0);
  const before = currentDay[hour];
  const after = best.day[hour];
  return {
    objective,
    dispatch: best.dispatch,
    changes: describeChanges(dispatch, best.dispatch, before, after),
    hour,
    hourSaving: { cost: before.cost - after.cost, co2: before.co2 - after.co2 },
    horizonSaving: { cost: sum(currentHours, 'cost') - sum(plannedHours, 'cost'), co2: sum(currentHours, 'co2') - sum(plannedHours, 'co2') },
    reserveGain: after.reserveMw - before.reserveMw,
    servedGain: after.served - before.served,
    unservedAfter: after.unserved,
  };
}

// ───────────────────────────── Event response ─────────────────────────────

export type ResponseStep = { id: string; label: string; detail: string; tone: ModelTone };

const EVENT_NAMES: Record<EnergyEvent, string> = { none: 'No event', 'gtg1-trip': 'GTG-1 trip', 'grid-outage': 'Grid outage' };

export function eventName(event: EnergyEvent): string {
  return EVENT_NAMES[event];
}

/** What the plant does, in order, when the event hits at `hour`: reserve, battery, grid, shedding. */
export function eventResponse(profile: DayProfile, dispatch: Dispatch, event: EnergyEvent, hour: number): ResponseStep[] {
  if (event === 'none') return [];
  const before = simulateDay(profile, dispatch, 'none')[hour];
  const after = simulateDay(profile, dispatch, event)[hour];
  const steps: ResponseStep[] = [];

  if (event === 'gtg1-trip') {
    steps.push({ id: 'cause', label: 'GTG-1 trips', detail: before.gtg1 > EPSILON ? `${formatMw(before.gtg1)} of generation lost` : 'It was on standby: nothing lost', tone: 'critical' });
  } else {
    const lost = before.gridImport > EPSILON ? `${formatMw(before.gridImport)} of import lost` : before.gridExport > EPSILON ? `${formatMw(before.gridExport)} of export stranded` : 'No exchange at the time';
    steps.push({ id: 'cause', label: 'Grid tie opens', detail: `${lost}; the plant is islanded`, tone: 'critical' });
  }

  const survivors: GeneratorId[] = event === 'gtg1-trip' ? ['gtg2'] : ['gtg1', 'gtg2'];
  const spinning = survivors.filter((id) => after.gtgOnline[id]);
  if (spinning.length === 0) {
    steps.push({ id: 'reserve', label: 'No spinning reserve', detail: `${survivors.map((id) => GTG_NAME[id]).join(' and ')} on standby; a start takes 10 minutes`, tone: 'warning' });
  }
  const settling: ResponseStep[] = [];
  for (const id of spinning) {
    const delta = after[id] - before[id];
    if (delta > 0.05) steps.push({ id, label: `${GTG_NAME[id]} picks up ${formatMw(delta)}`, detail: `Spinning reserve, now at ${formatMw(after[id])}`, tone: 'info' });
    if (delta < -0.05) settling.push({ id, label: `${GTG_NAME[id]} settles at ${formatMw(after[id])}`, detail: `Shedding goes in whole blocks, so it backs off ${formatMw(-delta)}`, tone: 'info' });
  }
  const batteryDelta = after.discharge - after.charge - (before.discharge - before.charge);
  if (batteryDelta > 0.05) steps.push({ id: 'battery', label: `Battery discharges ${formatMw(after.discharge)}`, detail: `State of charge falls to ${Math.round(after.socEnd)} % within the hour`, tone: 'info' });
  if (!after.gridOut && after.gridImport - before.gridImport > 0.05) {
    steps.push({ id: 'grid', label: `Grid import rises to ${formatMw(after.gridImport)}`, detail: `Limit ${formatMw(profile.plant.grid.importLimit)}`, tone: after.gridImport >= profile.plant.grid.importLimit - 0.05 ? 'warning' : 'info' });
  }
  if (after.spilled > 0.05) steps.push({ id: 'spill', label: `Renewables spill ${formatMw(after.spilled)}`, detail: 'Nothing can take the surplus', tone: 'warning' });
  for (const id of shedSequence(profile.plant)) {
    if (after.loads[id].shed !== 'auto') continue;
    steps.push({ id: `shed-${id}`, label: `Shed ${LOAD_NAMES[id].toLowerCase()}`, detail: `${formatMw(after.loads[id].demand - after.loads[id].served)} dropped, step ${profile.plant.loads[id].shedOrder ?? 0} of the shedding order`, tone: 'warning' });
  }
  steps.push(...settling);
  steps.push(
    after.unserved > 0
      ? { id: 'result', label: `${formatMw(after.unserved)} still unserved`, detail: 'Nothing left to shed: start a generator or restore the grid', tone: 'critical' }
      : { id: 'result', label: 'Balance restored', detail: `${formatMw(after.served)} served, ${formatMw(after.reserveMw)} in reserve`, tone: 'success' },
  );
  return steps;
}

// ───────────────────────────── State ─────────────────────────────

type Snapshot = { dispatch: Dispatch; event: EnergyEvent };

export type EnergyState = {
  hour: number;
  selected: NodeId;
  objective: Objective;
  dispatch: Dispatch;
  event: EnergyEvent;
  /** Earlier dispatches, newest last, for undo. */
  history: readonly Snapshot[];
  /** What changed last, in words, for a live region. */
  announcement: string;
};

export type EnergyAction =
  | { type: 'setHour'; hour: number }
  | { type: 'stepHour'; by: number }
  | { type: 'select'; node: NodeId }
  | { type: 'setObjective'; objective: Objective }
  | { type: 'toggleGenerator'; id: GeneratorId }
  | { type: 'setCurtailment'; id: RenewableId; percent: number }
  | { type: 'setBattery'; mode: BatteryMode }
  | { type: 'setBatteryRate'; rate: number }
  | { type: 'setGrid'; value: number | 'schedule' }
  | { type: 'toggleShed'; id: LoadId }
  | { type: 'applyPlan' }
  | { type: 'undo' }
  | { type: 'reset' }
  | { type: 'triggerEvent'; event: EnergyEvent }
  | { type: 'clearEvent' };

const HISTORY_LIMIT = 20;

export function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

export function initialEnergyState(profile: DayProfile, selected: NodeId = 'battery'): EnergyState {
  return { hour: profile.nowHour, selected, objective: 'cost', dispatch: LIVE_DISPATCH, event: 'none', history: [], announcement: '' };
}

function summarise(result: HourResult): string {
  const grid = result.gridOut ? 'grid tie open' : result.gridExport > EPSILON ? `grid export ${formatMw(result.gridExport)}` : `grid import ${formatMw(result.gridImport)}`;
  const tail = result.unserved > 0 ? `Alarm: ${formatMw(result.unserved)} unserved.` : `Reserve ${formatMw(result.reserveMw)}.`;
  return `At ${hourLabel(result.hour)}: generation ${formatMw(result.generation)}, ${grid}. ${tail}`;
}

const OBJECTIVE_NAMES: Record<Objective, string> = { cost: 'Lowest cost', carbon: 'Lowest carbon', resilience: 'Maximum resilience' };

export function objectiveName(objective: Objective): string {
  return OBJECTIVE_NAMES[objective];
}

/** The reducer for one day profile. Control actions act from the live hour and bring the view to it. */
export function createEnergyReducer(profile: DayProfile): (state: EnergyState, action: EnergyAction) => EnergyState {
  const lastHour = profile.hours.length - 1;

  const change = (state: EnergyState, what: string, next: Partial<Snapshot>): EnergyState => {
    const dispatch = next.dispatch ?? state.dispatch;
    const event = next.event ?? state.event;
    const hour = Math.max(state.hour, profile.nowHour);
    const result = simulateDay(profile, dispatch, event)[hour];
    return {
      ...state,
      hour,
      dispatch,
      event,
      history: [...state.history, { dispatch: state.dispatch, event: state.event }].slice(-HISTORY_LIMIT),
      announcement: `${what}. ${summarise(result)}`,
    };
  };

  return (state, action) => {
    switch (action.type) {
      case 'setHour':
      case 'stepHour': {
        const hour = clamp(Math.round(action.type === 'setHour' ? action.hour : state.hour + action.by), 0, lastHour);
        if (hour === state.hour) return state;
        const kind = hour < profile.nowHour ? 'recorded' : hour === profile.nowHour ? 'live' : 'forecast';
        return { ...state, hour, announcement: `Showing ${hourLabel(hour)}, ${kind}.` };
      }
      case 'select':
        return action.node === state.selected ? state : { ...state, selected: action.node, announcement: `${NODE_NAMES[action.node]} selected.` };
      case 'setObjective':
        return action.objective === state.objective ? state : { ...state, objective: action.objective, announcement: `Optimiser objective: ${OBJECTIVE_NAMES[action.objective]}.` };
      case 'toggleGenerator': {
        if (action.id === 'gtg1' && state.event === 'gtg1-trip') return { ...state, announcement: 'GTG-1 is tripped by the what-if event. Clear the event to start it.' };
        const running = state.dispatch[action.id];
        return change(state, `${GTG_NAME[action.id]} ${running ? 'tripped' : 'started'}`, { dispatch: { ...state.dispatch, [action.id]: !running } });
      }
      case 'setCurtailment': {
        const percent = clamp(action.percent, 0, 100);
        const name = action.id === 'wind' ? 'Wind' : 'Solar';
        const dispatch = action.id === 'wind' ? { ...state.dispatch, windCurtail: percent } : { ...state.dispatch, solarCurtail: percent };
        return change(state, percent === 0 ? `${name} curtailment released` : `${name} curtailed by ${percent} %`, { dispatch });
      }
      case 'setBattery':
        return change(state, `Battery set to ${action.mode}${action.mode === 'hold' ? '' : ` at ${state.dispatch.batteryRate} MW`}`, { dispatch: { ...state.dispatch, battery: action.mode } });
      case 'setBatteryRate': {
        const rate = clamp(action.rate, 1, profile.plant.battery.power);
        return change(state, `Battery rate set to ${rate} MW`, { dispatch: { ...state.dispatch, batteryRate: rate } });
      }
      case 'setGrid': {
        if (action.value === 'schedule') return change(state, 'Grid tie returned to the day-ahead nomination', { dispatch: { ...state.dispatch, grid: 'schedule' } });
        const value = clamp(action.value, -profile.plant.grid.exportLimit, profile.plant.grid.importLimit);
        return change(state, value < 0 ? `Grid export nominated at ${-value} MW` : `Grid import nominated at ${value} MW`, { dispatch: { ...state.dispatch, grid: value } });
      }
      case 'toggleShed': {
        if (profile.plant.loads[action.id].shedOrder === null) return { ...state, announcement: `${LOAD_NAMES[action.id]} is an essential load and cannot be shed.` };
        const shed = state.dispatch.shed.includes(action.id);
        const next = shed ? state.dispatch.shed.filter((id) => id !== action.id) : [...state.dispatch.shed, action.id];
        return change(state, `${LOAD_NAMES[action.id]} ${shed ? 'restored' : 'shed'}`, { dispatch: { ...state.dispatch, shed: next } });
      }
      case 'applyPlan': {
        const plan = planFor(profile, state);
        if (plan.changes.length === 0) return { ...state, announcement: 'The current dispatch already matches the plan.' };
        return change(state, `${OBJECTIVE_NAMES[state.objective]} plan applied: ${plan.changes.map((item) => item.label).join(', ')}`, { dispatch: plan.dispatch });
      }
      case 'undo': {
        const previous = state.history[state.history.length - 1];
        if (!previous) return { ...state, announcement: 'Nothing to undo.' };
        const hour = Math.max(state.hour, profile.nowHour);
        const result = simulateDay(profile, previous.dispatch, previous.event)[hour];
        return { ...state, hour, dispatch: previous.dispatch, event: previous.event, history: state.history.slice(0, -1), announcement: `Last change undone. ${summarise(result)}` };
      }
      case 'reset': {
        const result = simulateDay(profile)[profile.nowHour];
        return { ...state, hour: profile.nowHour, dispatch: LIVE_DISPATCH, event: 'none', history: [], announcement: `Reset to the live dispatch. ${summarise(result)}` };
      }
      case 'triggerEvent':
        if (action.event === 'none' || action.event === state.event) return state;
        return change(state, `What-if: ${EVENT_NAMES[action.event]}`, { event: action.event });
      case 'clearEvent':
        return state.event === 'none' ? state : change(state, `${EVENT_NAMES[state.event]} cleared`, { event: 'none' });
      default:
        return state;
    }
  };
}

// ───────────────────────────── View ─────────────────────────────

export type NodeView = {
  id: NodeId;
  kind: 'source' | 'load';
  name: string;
  /** Size of the flow on the node's line, MW. */
  mw: number;
  /** `in` flows into the main bus, `out` away from it. */
  direction: 'in' | 'out' | 'none';
  /** MW the node can carry at most. */
  capacity: number;
  state: string;
  tone: ModelTone;
  /** A second line under the figure: "of 32 MW", "62 % charged". */
  caption: string;
  /** 0–1 fill of the node's bar: loading for most, state of charge for the battery. */
  level: number;
  /** The node's MW for each hour of the day; negative when it flows the other way. */
  trend: number[];
};

export type Headline = {
  demand: number;
  served: number;
  generation: number;
  /** Positive imports, negative exports. */
  gridExchange: number;
  renewableShare: number;
  cost: number;
  co2Intensity: number;
  co2: number;
  reserveMargin: number;
  reserveMw: number;
  unserved: number;
};

export type EnergyView = {
  hour: number;
  kind: 'recorded' | 'live' | 'forecast';
  day: HourResult[];
  current: HourResult;
  headline: Headline;
  nodes: NodeView[];
  plan: Plan;
  response: ResponseStep[];
  canUndo: boolean;
  /** The dispatch or an event differs from live operation. */
  modified: boolean;
};

function sameDispatch(a: Dispatch, b: Dispatch): boolean {
  return (
    a.gtg1 === b.gtg1 &&
    a.gtg2 === b.gtg2 &&
    a.windCurtail === b.windCurtail &&
    a.solarCurtail === b.solarCurtail &&
    a.battery === b.battery &&
    a.batteryRate === b.batteryRate &&
    a.grid === b.grid &&
    a.shed.length === b.shed.length &&
    a.shed.every((id) => b.shed.includes(id))
  );
}

function generatorNode(id: GeneratorId, result: HourResult, day: readonly HourResult[], plant: PlantSpec): NodeView {
  const mw = result[id];
  const online = result.gtgOnline[id];
  // Off although the live dispatch runs it: tripped by the event or by the operator.
  const tripped = !online && LIVE_DISPATCH[id];
  const atMax = online && mw >= plant.gtg.max - 0.05;
  const belowMin = online && mw < plant.gtg.min - 0.05;
  return {
    id,
    kind: 'source',
    name: NODE_NAMES[id],
    mw,
    direction: mw > EPSILON ? 'in' : 'none',
    capacity: plant.gtg.max,
    state: tripped ? 'Tripped' : !online ? 'Standby' : atMax ? 'At maximum' : belowMin ? 'Below minimum' : 'Running',
    tone: tripped ? 'critical' : !online ? 'neutral' : atMax || belowMin ? 'warning' : 'success',
    caption: online ? `${Math.round((mw / plant.gtg.max) * 100)} % of ${plant.gtg.max} MW` : tripped ? 'Out of service' : `${plant.gtg.max} MW ready`,
    level: mw / plant.gtg.max,
    trend: day.map((hour) => round1(hour[id])),
  };
}

function renewableNode(id: RenewableId, result: HourResult, day: readonly HourResult[], plant: PlantSpec): NodeView {
  const mw = result[id];
  const available = result.available[id];
  const held = result.curtailed[id];
  const spilling = result.spilled > 0.05 && mw < available - held - 0.05;
  const idle = available < 0.05;
  return {
    id,
    kind: 'source',
    name: NODE_NAMES[id],
    mw,
    direction: mw > EPSILON ? 'in' : 'none',
    capacity: plant[id].rated,
    state: idle ? (id === 'solar' ? 'No sun' : 'Calm') : held > 0.05 ? 'Curtailed' : spilling ? 'Spilling' : 'Generating',
    tone: idle ? 'neutral' : held > 0.05 || spilling ? 'warning' : 'success',
    caption: held > 0.05 || spilling ? `of ${formatMw(available)}` : `of ${plant[id].rated} MW rated`,
    level: mw / plant[id].rated,
    trend: day.map((hour) => round1(hour[id])),
  };
}

function batteryNode(result: HourResult, day: readonly HourResult[], plant: PlantSpec): NodeView {
  const charging = result.charge > EPSILON;
  const discharging = result.discharge > EPSILON;
  const empty = !discharging && result.socEnd <= plant.battery.minSoc + 0.5;
  const full = !charging && result.socEnd >= plant.battery.maxSoc - 0.5;
  return {
    id: 'battery',
    kind: 'source',
    name: NODE_NAMES.battery,
    mw: charging ? result.charge : result.discharge,
    direction: charging ? 'out' : discharging ? 'in' : 'none',
    capacity: plant.battery.power,
    state: discharging ? (result.batteryAuto ? 'Auto discharge' : 'Discharging') : charging ? 'Charging' : empty ? 'Empty' : full ? 'Full' : 'Holding',
    tone: empty ? 'warning' : result.batteryAuto ? 'warning' : discharging || charging ? 'info' : 'neutral',
    caption: `${Math.round(result.socEnd)} % charged`,
    level: result.socEnd / 100,
    trend: day.map((hour) => round1(hour.discharge - hour.charge)),
  };
}

function gridNode(result: HourResult, day: readonly HourResult[], plant: PlantSpec): NodeView {
  const exporting = result.gridExport > EPSILON;
  const importing = result.gridImport > EPSILON;
  const atLimit = importing && result.gridImport >= plant.grid.importLimit - 0.05;
  const limit = exporting ? plant.grid.exportLimit : plant.grid.importLimit;
  const mw = exporting ? result.gridExport : result.gridImport;
  return {
    id: 'grid',
    kind: 'source',
    name: NODE_NAMES.grid,
    mw,
    direction: exporting ? 'out' : importing ? 'in' : 'none',
    capacity: limit,
    state: result.gridOut ? 'Outage' : atLimit ? 'Import at limit' : exporting ? 'Exporting' : importing ? 'Importing' : 'Idle',
    tone: result.gridOut ? 'critical' : atLimit ? 'warning' : exporting || importing ? 'info' : 'neutral',
    caption: result.gridOut ? 'Breaker open' : `of ${limit} MW limit`,
    level: limit > 0 ? mw / limit : 0,
    trend: day.map((hour) => round1(hour.gridImport - hour.gridExport)),
  };
}

function loadNode(id: LoadId, result: HourResult, day: readonly HourResult[], plant: PlantSpec): NodeView {
  const load = result.loads[id];
  const essential = plant.loads[id].shedOrder === null;
  const short = load.unserved > 0.05;
  return {
    id,
    kind: 'load',
    name: NODE_NAMES[id],
    mw: load.served,
    direction: load.served > EPSILON ? 'out' : 'none',
    capacity: load.demand,
    state: short ? 'Under-supplied' : load.shed === 'manual' ? 'Shed' : load.shed === 'auto' ? 'Auto shed' : 'Served',
    tone: short ? 'critical' : load.shed !== 'none' ? 'warning' : 'success',
    caption: short || load.shed !== 'none' ? `of ${formatMw(load.demand)}` : essential ? 'Essential load' : `Sheds ${ordinal(plant.loads[id].shedOrder ?? 0)}`,
    level: load.demand > EPSILON ? load.served / load.demand : 0,
    trend: day.map((hour) => round1(hour.loads[id].served)),
  };
}

function ordinal(value: number): string {
  return value === 1 ? '1st' : value === 2 ? '2nd' : value === 3 ? '3rd' : `${value}th`;
}

/** Everything a screen draws for a state: the day, the viewed hour, node cards, headline, plan. */
export function deriveView(profile: DayProfile, state: EnergyState): EnergyView {
  const { plant } = profile;
  const day = simulateDay(profile, state.dispatch, state.event);
  const current = day[state.hour];
  const nodes: NodeView[] = [
    generatorNode('gtg1', current, day, plant),
    generatorNode('gtg2', current, day, plant),
    renewableNode('wind', current, day, plant),
    renewableNode('solar', current, day, plant),
    batteryNode(current, day, plant),
    gridNode(current, day, plant),
    ...LOAD_IDS.map((id) => loadNode(id, current, day, plant)),
  ];
  return {
    hour: state.hour,
    kind: state.hour < profile.nowHour ? 'recorded' : state.hour === profile.nowHour ? 'live' : 'forecast',
    day,
    current,
    headline: {
      demand: current.demand,
      served: current.served,
      generation: current.generation,
      gridExchange: current.gridImport - current.gridExport,
      renewableShare: current.renewableShare,
      cost: current.cost,
      co2Intensity: current.co2Intensity,
      co2: current.co2,
      reserveMargin: current.reserveMargin,
      reserveMw: current.reserveMw,
      unserved: current.unserved,
    },
    nodes,
    plan: planFor(profile, state),
    response: eventResponse(profile, state.dispatch, state.event, Math.max(state.hour, profile.nowHour)),
    canUndo: state.history.length > 0,
    modified: state.event !== 'none' || !sameDispatch(state.dispatch, LIVE_DISPATCH),
  };
}
