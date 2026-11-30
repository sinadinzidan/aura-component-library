import {
  DEFAULT_PLANT,
  LIVE_DISPATCH,
  LOAD_IDS,
  OBJECTIVES,
  balanceError,
  createEnergyReducer,
  deriveView,
  eventResponse,
  initialEnergyState,
  planFor,
  shedSequence,
  simulateDay,
  solveHour,
  type DayProfile,
  type Dispatch,
  type EnergyAction,
  type EnergyState,
  type HourInput,
} from './energyModel';

describe('energyModel', () => {
  describe(solveHour.name, () => {
    it('lets the running turbine take what wind, solar and the grid nomination leave', () => {
      const result = solveHour(DEFAULT_PLANT, hourInput(), LIVE_DISPATCH);

      // 56 demand − 8 wind − 4 solar − 18 nominated import = 26 MW
      expect(result.gtg1).toBeCloseTo(26);
      expect(result.gtg2).toBe(0);
      expect(result.gridImport).toBeCloseTo(18);
      expect(result.unserved).toBe(0);
    });

    it('splits the load evenly between two running turbines', () => {
      const result = solveHour(DEFAULT_PLANT, hourInput(), { ...LIVE_DISPATCH, gtg2: true, grid: 0 });

      expect(result.gtg1).toBeCloseTo(22);
      expect(result.gtg2).toBeCloseTo(22);
    });

    it('draws extra grid import when the turbine is at its maximum', () => {
      const result = solveHour(DEFAULT_PLANT, hourInput(), { ...LIVE_DISPATCH, grid: 5 });

      expect(result.gtg1).toBe(DEFAULT_PLANT.gtg.max);
      expect(result.gridImport).toBeCloseTo(12);
      expect(result.unserved).toBe(0);
    });

    it('reports unserved load once import reaches its limit, starting with the first load to shed', () => {
      const result = solveHour(DEFAULT_PLANT, hourInput(), { ...LIVE_DISPATCH, gtg1: false });

      // 56 − 12 renewables − 25 import limit = 19 MW short
      expect(result.gridImport).toBe(DEFAULT_PLANT.grid.importLimit);
      expect(result.unserved).toBeCloseTo(19);
      expect(result.loads.cooling.served).toBe(0);
      expect(result.loads.utilities.unserved).toBe(0);
    });

    it('exports a surplus, then spills renewables when export is at its limit', () => {
      const input = hourInput({ wind: 16, solar: 6, demand: { compression: 10, pumps: 2, utilities: 4, cooling: 2, accommodation: 2 } });

      const result = solveHour(DEFAULT_PLANT, input, { ...LIVE_DISPATCH, grid: 0 });

      // 12 minimum + 22 renewables − 20 demand = 14 MW surplus, inside the 15 MW export limit
      expect(result.gtg1).toBe(DEFAULT_PLANT.gtg.min);
      expect(result.gridExport).toBeCloseTo(14);
      expect(result.spilled).toBe(0);

      const islanded = solveHour(DEFAULT_PLANT, input, { ...LIVE_DISPATCH, grid: 0 }, 'grid-outage');
      expect(islanded.gridExport).toBe(0);
      expect(islanded.spilled).toBeCloseTo(14);
    });

    it('holds back curtailed wind and removes the shed part of a load', () => {
      const result = solveHour(DEFAULT_PLANT, hourInput(), { ...LIVE_DISPATCH, windCurtail: 50, shed: ['cooling'] });

      expect(result.wind).toBeCloseTo(4);
      expect(result.curtailed.wind).toBeCloseTo(4);
      expect(result.loads.cooling.served).toBeCloseTo(2.1);
      expect(result.loads.cooling.shed).toBe('manual');
    });

    it('never sheds an essential load', () => {
      const result = solveHour(DEFAULT_PLANT, hourInput(), { ...LIVE_DISPATCH, shed: ['utilities'] });

      expect(result.loads.utilities.served).toBe(6);
      expect(result.loads.utilities.shed).toBe('none');
    });

    it('limits the battery by its rating and by the energy it holds', () => {
      const dispatch: Dispatch = { ...LIVE_DISPATCH, battery: 'discharge', batteryRate: 20 };

      expect(solveHour(DEFAULT_PLANT, hourInput(), dispatch, 'none', { socStart: 80 }).discharge).toBe(DEFAULT_PLANT.battery.power);
      // 5 % above the floor of a 32 MWh battery is 1.6 MWh
      expect(solveHour(DEFAULT_PLANT, hourInput(), dispatch, 'none', { socStart: 15 }).discharge).toBeCloseTo(1.6);
      expect(solveHour(DEFAULT_PLANT, hourInput(), { ...dispatch, battery: 'charge' }, 'none', { socStart: 95 }).charge).toBe(0);
    });

    it('moves the state of charge with the energy that flowed', () => {
      const result = solveHour(DEFAULT_PLANT, hourInput(), { ...LIVE_DISPATCH, battery: 'charge', batteryRate: 4 }, 'none', { socStart: 50 });

      expect(result.socEnd).toBeCloseTo(62.5);
    });

    it('charges unplanned import at the imbalance price', () => {
      const planned = solveHour(DEFAULT_PLANT, hourInput(), { ...LIVE_DISPATCH, grid: 12 });
      const unplanned = solveHour(DEFAULT_PLANT, hourInput(), { ...LIVE_DISPATCH, grid: 5 });

      expect(planned.gridImport).toBeCloseTo(unplanned.gridImport);
      expect(unplanned.cost - planned.cost).toBeCloseTo(7 * 60 * 0.3);
    });

    it('answers a turbine trip with the battery first and then sheds loads in order', () => {
      const result = solveHour(DEFAULT_PLANT, hourInput(), LIVE_DISPATCH, 'gtg1-trip');

      expect(result.gtg1).toBe(0);
      expect(result.batteryAuto).toBe(true);
      expect(result.discharge).toBe(DEFAULT_PLANT.battery.power);
      expect(result.loads.cooling.shed).toBe('auto');
      expect(result.loads.pumps.shed).toBe('auto');
      expect(result.loads.compression.shed).toBe('none');
      expect(result.unserved).toBe(0);
    });
  });

  describe('balance', () => {
    it('keeps supply equal to served load plus export plus charging in every hour of every dispatch', () => {
      const profile = dayProfile();
      const dispatches: Dispatch[] = [];
      for (const gtg1 of [true, false]) {
        for (const gtg2 of [true, false]) {
          for (const battery of ['schedule', 'charge', 'hold', 'discharge'] as const) {
            for (const grid of ['schedule', -15, 0, 25] as const) {
              dispatches.push({ gtg1, gtg2, windCurtail: gtg2 ? 50 : 0, solarCurtail: 0, battery, batteryRate: 6, grid, shed: gtg1 ? [] : ['pumps'] });
            }
          }
        }
      }

      for (const dispatch of dispatches) {
        for (const event of ['none', 'gtg1-trip', 'grid-outage'] as const) {
          for (const hour of simulateDay(profile, dispatch, event)) {
            expect(Math.abs(balanceError(hour))).toBeLessThan(1e-6);
            expect(hour.served + hour.unserved + hour.shedMw).toBeCloseTo(hour.demand);
            expect(hour.gridImport).toBeLessThanOrEqual(DEFAULT_PLANT.grid.importLimit + 1e-9);
            expect(hour.gridExport).toBeLessThanOrEqual(DEFAULT_PLANT.grid.exportLimit + 1e-9);
            expect(hour.socEnd).toBeGreaterThanOrEqual(DEFAULT_PLANT.battery.minSoc - 1e-9);
            expect(hour.socEnd).toBeLessThanOrEqual(DEFAULT_PLANT.battery.maxSoc + 1e-9);
          }
        }
      }
    });
  });

  describe(simulateDay.name, () => {
    it('carries the state of charge from hour to hour', () => {
      const day = simulateDay(dayProfile());

      expect(day).toHaveLength(24);
      expect(day[3].socStart).toBe(day[2].socEnd);
      expect(day[2].socEnd).toBeGreaterThan(day[0].socEnd);
    });

    it('applies the operator dispatch from the live hour only', () => {
      const day = simulateDay(dayProfile(), { ...LIVE_DISPATCH, gtg2: true });

      expect(day[11].gtg2).toBe(0);
      expect(day[12].gtg2).toBeGreaterThan(0);
      expect(day[11].forecast).toBe(false);
      expect(day[13].forecast).toBe(true);
    });
  });

  describe(planFor.name, () => {
    it('recommends starting the second turbine for maximum resilience', () => {
      const plan = planFor(dayProfile(), { objective: 'resilience', dispatch: LIVE_DISPATCH, event: 'none' });

      expect(plan.dispatch.gtg2).toBe(true);
      expect(plan.changes.map((change) => change.label)).toContain('Start GTG-2');
      expect(plan.reserveGain).toBeGreaterThan(0);
    });

    it('cuts carbon for the lowest carbon objective and cost for the lowest cost objective', () => {
      const profile = dayProfile();

      const carbon = planFor(profile, { objective: 'carbon', dispatch: LIVE_DISPATCH, event: 'none' });
      const cost = planFor(profile, { objective: 'cost', dispatch: LIVE_DISPATCH, event: 'none' });

      expect(carbon.horizonSaving.co2).toBeGreaterThan(0);
      expect(cost.horizonSaving.cost).toBeGreaterThanOrEqual(0);
      expect(carbon.horizonSaving.co2).toBeGreaterThanOrEqual(cost.horizonSaving.co2);
    });

    it('has nothing left to change once its own plan is applied', () => {
      const profile = dayProfile();
      for (const objective of OBJECTIVES) {
        const plan = planFor(profile, { objective, dispatch: LIVE_DISPATCH, event: 'none' });

        const again = planFor(profile, { objective, dispatch: plan.dispatch, event: 'none' });

        expect(again.changes).toEqual([]);
        expect(again.hourSaving.cost).toBeCloseTo(0);
      }
    });

    it('brings shed load back after an event', () => {
      const plan = planFor(dayProfile(), { objective: 'cost', dispatch: LIVE_DISPATCH, event: 'grid-outage' });

      expect(plan.dispatch.gtg2).toBe(true);
      expect(plan.servedGain).toBeGreaterThan(0);
      expect(plan.unservedAfter).toBe(0);
    });

    it('reports its per-hour figures for the live hour, where it starts to act', () => {
      expect(planFor(dayProfile(), { objective: 'cost', dispatch: LIVE_DISPATCH, event: 'none' }).hour).toBe(12);
    });
  });

  describe(eventResponse.name, () => {
    it('is empty without an event', () => {
      expect(eventResponse(dayProfile(), LIVE_DISPATCH, 'none', 12)).toEqual([]);
    });

    it('lists the cause, the missing spinning reserve, battery, shedding in order and the result', () => {
      const steps = eventResponse(dayProfile(), LIVE_DISPATCH, 'gtg1-trip', 12).map((step) => step.id);

      expect(steps[0]).toBe('cause');
      expect(steps).toContain('reserve');
      expect(steps.indexOf('battery')).toBeLessThan(steps.indexOf('shed-cooling'));
      expect(steps.indexOf('shed-cooling')).toBeLessThan(steps.indexOf('shed-pumps'));
      expect(steps[steps.length - 1]).toBe('result');
    });

    it('shows the second turbine picking up load when it is spinning', () => {
      const steps = eventResponse(dayProfile(), { ...LIVE_DISPATCH, gtg2: true }, 'gtg1-trip', 12);

      expect(steps.find((step) => step.id === 'gtg2')?.label).toMatch(/^GTG-2 picks up/);
      expect(steps.some((step) => step.id.startsWith('shed-'))).toBe(false);
    });
  });

  describe('reducer', () => {
    const profile = dayProfile();
    const reduce = createEnergyReducer(profile);
    const run = (actions: EnergyAction[], from: EnergyState = initialEnergyState(profile)): EnergyState => actions.reduce(reduce, from);

    it('starts at the live hour with the live dispatch', () => {
      const state = initialEnergyState(profile);

      expect(state.hour).toBe(12);
      expect(state.dispatch).toEqual(LIVE_DISPATCH);
      expect(deriveView(profile, state).modified).toBe(false);
    });

    it('scrubs and steps the hour inside the day', () => {
      expect(run([{ type: 'setHour', hour: 20 }]).hour).toBe(20);
      expect(run([{ type: 'setHour', hour: 99 }]).hour).toBe(23);
      expect(run([{ type: 'stepHour', by: -1 }]).hour).toBe(11);
      expect(run([{ type: 'setHour', hour: 0 }, { type: 'stepHour', by: -1 }]).hour).toBe(0);
      expect(run([{ type: 'setHour', hour: 18 }]).announcement).toBe('Showing 18:00, forecast.');
    });

    it('trips and starts a generator and says what happened', () => {
      const state = run([{ type: 'toggleGenerator', id: 'gtg2' }]);

      expect(state.dispatch.gtg2).toBe(true);
      expect(state.announcement).toMatch(/^GTG-2 started\. At 12:00: generation/);
      expect(run([{ type: 'toggleGenerator', id: 'gtg2' }], state).dispatch.gtg2).toBe(false);
    });

    it('brings the view to the live hour when a control is used on a recorded hour', () => {
      expect(run([{ type: 'setHour', hour: 4 }, { type: 'setBattery', mode: 'discharge' }]).hour).toBe(12);
    });

    it('sets curtailment, battery mode and rate, grid nomination and shedding', () => {
      const state = run([
        { type: 'setCurtailment', id: 'wind', percent: 50 },
        { type: 'setCurtailment', id: 'solar', percent: 100 },
        { type: 'setBattery', mode: 'charge' },
        { type: 'setBatteryRate', rate: 99 },
        { type: 'setGrid', value: 40 },
        { type: 'toggleShed', id: 'pumps' },
      ]);

      expect(state.dispatch).toEqual({ ...LIVE_DISPATCH, windCurtail: 50, solarCurtail: 100, battery: 'charge', batteryRate: 8, grid: 25, shed: ['pumps'] });
      expect(run([{ type: 'toggleShed', id: 'pumps' }], state).dispatch.shed).toEqual([]);
    });

    it('refuses to shed an essential load', () => {
      const state = run([{ type: 'toggleShed', id: 'accommodation' }]);

      expect(state.dispatch.shed).toEqual([]);
      expect(state.announcement).toMatch(/essential load/);
    });

    it('applies the plan, undoes it and resets to live', () => {
      const applied = run([{ type: 'setObjective', objective: 'resilience' }, { type: 'applyPlan' }]);
      expect(applied.dispatch.gtg2).toBe(true);
      expect(applied.announcement).toMatch(/^Maximum resilience plan applied: Start GTG-2/);
      expect(deriveView(profile, applied).plan.changes).toEqual([]);

      const undone = run([{ type: 'undo' }], applied);
      expect(undone.dispatch).toEqual(LIVE_DISPATCH);
      expect(deriveView(profile, undone).canUndo).toBe(false);

      const reset = run([{ type: 'triggerEvent', event: 'grid-outage' }, { type: 'setHour', hour: 20 }, { type: 'reset' }], applied);
      expect(reset).toMatchObject({ hour: 12, dispatch: LIVE_DISPATCH, event: 'none', history: [] });
    });

    it('triggers and clears a what-if event, and blocks starting a tripped generator', () => {
      const tripped = run([{ type: 'triggerEvent', event: 'gtg1-trip' }]);
      expect(tripped.event).toBe('gtg1-trip');
      expect(deriveView(profile, tripped).response.length).toBeGreaterThan(2);

      const blocked = run([{ type: 'toggleGenerator', id: 'gtg1' }], tripped);
      expect(blocked.dispatch.gtg1).toBe(true);
      expect(blocked.announcement).toMatch(/Clear the event/);

      expect(run([{ type: 'clearEvent' }], tripped).event).toBe('none');
      expect(run([{ type: 'undo' }], tripped).event).toBe('none');
    });
  });

  describe(deriveView.name, () => {
    const profile = dayProfile();
    const reduce = createEnergyReducer(profile);

    it('derives the headline from the viewed hour', () => {
      const view = deriveView(profile, initialEnergyState(profile));

      expect(view.kind).toBe('live');
      expect(view.headline.demand).toBeCloseTo(56);
      expect(view.headline.generation).toBeCloseTo(view.current.gtg1 + view.current.wind + view.current.solar);
      expect(view.headline.gridExchange).toBeCloseTo(view.current.gridImport);
      expect(view.headline.renewableShare).toBeCloseTo((12 / 56) * 100);
      expect(view.headline.reserveMargin).toBeGreaterThan(0);
    });

    it('describes every node with a state word, a flow and a day trend', () => {
      const view = deriveView(profile, initialEnergyState(profile));

      expect(view.nodes.map((node) => node.id)).toEqual(['gtg1', 'gtg2', 'wind', 'solar', 'battery', 'grid', ...LOAD_IDS]);
      expect(view.nodes.every((node) => node.trend.length === 24 && node.state.length > 0)).toBe(true);
      expect(view.nodes.find((node) => node.id === 'gtg2')).toMatchObject({ state: 'Standby', direction: 'none', mw: 0 });
      expect(view.nodes.find((node) => node.id === 'grid')).toMatchObject({ state: 'Importing', direction: 'in' });
    });

    it('recomputes flows, cost and state of charge when the hour changes', () => {
      const now = deriveView(profile, initialEnergyState(profile));
      const evening = deriveView(profile, reduce(initialEnergyState(profile), { type: 'setHour', hour: 19 }));

      expect(evening.kind).toBe('forecast');
      expect(evening.current.discharge).toBeGreaterThan(0);
      expect(evening.current.socEnd).toBeLessThan(now.current.socEnd);
      expect(evening.headline.cost).not.toBeCloseTo(now.headline.cost);
      expect(evening.nodes.find((node) => node.id === 'battery')?.state).toBe('Discharging');
    });

    it('raises the unserved-load alarm state when the only turbine is tripped by hand', () => {
      const view = deriveView(profile, reduce(initialEnergyState(profile), { type: 'toggleGenerator', id: 'gtg1' }));

      expect(view.headline.unserved).toBeGreaterThan(0);
      expect(view.nodes.find((node) => node.id === 'grid')?.state).toBe('Import at limit');
      expect(view.nodes.find((node) => node.id === 'cooling')).toMatchObject({ state: 'Under-supplied', tone: 'critical' });
      expect(view.modified).toBe(true);
    });

    it('marks an outage on the grid tie and automatic shedding on the loads', () => {
      const view = deriveView(profile, reduce(initialEnergyState(profile), { type: 'triggerEvent', event: 'grid-outage' }));

      expect(view.nodes.find((node) => node.id === 'grid')).toMatchObject({ state: 'Outage', tone: 'critical', mw: 0 });
      expect(view.nodes.find((node) => node.id === 'cooling')?.state).toBe('Auto shed');
      expect(view.nodes.find((node) => node.id === 'battery')?.state).toBe('Auto discharge');
    });
  });

  it('sheds cooling first, then export pumps, then compression', () => {
    expect(shedSequence(DEFAULT_PLANT)).toEqual(['cooling', 'pumps', 'compression']);
  });
});

function hourInput(overrides: Partial<HourInput> = {}): HourInput {
  return {
    demand: { compression: 30, pumps: 10, utilities: 6, cooling: 7, accommodation: 3 },
    wind: 8,
    solar: 4,
    price: 60,
    battery: { mode: 'hold', rate: 0 },
    grid: 18,
    ...overrides,
  };
}

/** A flat day that is live at 12:00: charge 3 MW in hours 1–3, discharge 4 MW in hours 18–20. */
function dayProfile(): DayProfile {
  const hours = Array.from({ length: 24 }, (_, hour) =>
    hourInput({
      price: hour >= 17 && hour <= 20 ? 110 : 60,
      battery: hour >= 1 && hour <= 3 ? { mode: 'charge', rate: 3 } : hour >= 18 && hour <= 20 ? { mode: 'discharge', rate: 4 } : { mode: 'hold', rate: 0 },
    }),
  );
  return { plant: DEFAULT_PLANT, nowHour: 12, hours };
}
