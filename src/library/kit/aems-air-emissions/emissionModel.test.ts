import {
  HOURS,
  NO_SCENARIO,
  availability,
  correctO2,
  createEmissionReducer,
  deriveEvents,
  deriveView,
  effectiveStatus,
  eventStatus,
  formatConc,
  formatMass,
  formatRate,
  groundLevel,
  hourLabel,
  hoursToDeadline,
  initialEmissionState,
  plumeClass,
  plumeFor,
  pointSeries,
  scenarioFactors,
  type AnalyserStatus,
  type EmissionAction,
  type EmissionState,
  type PointData,
  type SiteProfile,
  type Wind,
} from './emissionModel';

describe('emissionModel', () => {
  describe(correctO2.name, () => {
    it('normalises a measured concentration to the reference oxygen', () => {
      // (20.9 − 15) / (20.9 − 12.9) = 0.7375
      expect(correctO2(80, 12.9, 15)).toBeCloseTo(59);
      expect(correctO2(80, 15, 15)).toBeCloseTo(80);
    });

    it('leaves a release without a reference oxygen as measured', () => {
      expect(correctO2(300, 20.9, null)).toBe(300);
    });
  });

  describe(pointSeries.name, () => {
    const profile = siteProfile();

    it('gives the 1-hour value, its limit and the matching mass rate', () => {
      const series = pointSeries(profile, 'stack', 'nox', 'hour');

      // 40 mg/Nm³ × 500 000 Nm³/h × 0.8 load × 10⁻⁶ = 16 kg/h
      expect(series.values[0]).toBeCloseTo(40);
      expect(series.rates[0]).toBeCloseTo(16);
      expect(series.limit).toBeCloseTo(62.5);
    });

    it('judges each averaging period against its own limit', () => {
      expect(pointSeries(profile, 'stack', 'nox', 'instant').limit).toBe(100);
      expect(pointSeries(profile, 'stack', 'nox', 'day').limit).toBe(50);
      expect(pointSeries(profile, 'stack', 'nox', 'year').limit).toBe(180);
    });

    it('uses the peak within the hour for the instant value', () => {
      expect(pointSeries(profile, 'stack', 'nox', 'instant').values[0]).toBeCloseTo(40 * 1.2);
    });

    it('averages the last 24 valid hours for the daily value', () => {
      const series = pointSeries(profile, 'stack', 'nox', 'day');

      // Hours 10 and 11 are at 80 and hour 4 is invalid: after both, (21 × 40 + 2 × 80) / 23
      expect(series.values[9]).toBeCloseTo(40);
      expect(series.values[11]).toBeCloseTo((21 * 40 + 2 * 80) / 23);
    });

    it('rolls the 12-month mass forward with every hour', () => {
      const series = pointSeries(profile, 'stack', 'nox', 'year');

      // 120 t a year is 13.7 kg/h; every hour at 16 kg/h adds the difference
      expect(series.values[0]).toBeCloseTo(120 + (16 - 120000 / 8760) / 1000);
      expect(series.values[23] ?? 0).toBeGreaterThan(series.values[0] ?? 0);
    });

    it('has no value in an invalid hour until it is substituted, and flags the substitute', () => {
      const plain = pointSeries(profile, 'stack', 'nox', 'hour');
      const filled = pointSeries(profile, 'stack', 'nox', 'hour', { calibrations: {}, substituted: ['stack'] });

      expect(plain.values[4]).toBeNull();
      expect(plain.substituted[4]).toBe(false);
      expect(filled.values[4]).toBeGreaterThan(39);
      expect(filled.substituted[4]).toBe(true);
      expect(filled.substituted[5]).toBe(false);
    });

    it('returns no limit for a pollutant the point does not emit', () => {
      const series = pointSeries(profile, 'vent', 'nox', 'hour');

      expect(series.limit).toBeNull();
      expect(series.values.every((value) => value === null)).toBe(true);
    });

    it('scales concentration and flow under a what-if', () => {
      const cut = pointSeries(profile, 'stack', 'nox', 'hour', undefined, { ...NO_SCENARIO, gtgCut: 25 });
      const sulphur = pointSeries(profile, 'stack', 'so2', 'hour', undefined, { ...NO_SCENARIO, lowSulphur: true });

      expect(cut.values[0]).toBeCloseTo(40);
      expect(cut.rates[0]).toBeCloseTo(12);
      expect(sulphur.values[0]).toBeCloseTo(2);
    });
  });

  describe(scenarioFactors.name, () => {
    it('only touches the sources a measure acts on', () => {
      const all = { gtgCut: 20, lowSulphur: true, flareRecovery: true };

      expect(scenarioFactors(all, 'turbine', 'nox')).toEqual({ conc: 1, flow: 0.8 });
      expect(scenarioFactors(all, 'heater', 'so2')).toEqual({ conc: 0.25, flow: 1 });
      expect(scenarioFactors(all, 'flare', 'so2').flow).toBeCloseTo(0.15);
      expect(scenarioFactors(all, 'vent', 'voc')).toEqual({ conc: 1, flow: 1 });
    });
  });

  describe('availability', () => {
    const profile = siteProfile();

    it('is the share of valid hours on screen', () => {
      expect(availability(profile, 'stack')).toBeCloseTo((23 / 24) * 100);
      expect(availability(profile, 'vent')).toBe(100);
    });

    it('falls when a calibration is started and does not recover with substitution', () => {
      const overrides = { calibrations: { stack: [20] }, substituted: ['stack'] };

      expect(effectiveStatus(profile, 'stack', overrides)[HOURS + 20]).toBe('calibration');
      expect(availability(profile, 'stack', overrides)).toBeCloseTo((22 / 24) * 100);
    });
  });

  describe(deriveEvents.name, () => {
    const profile = siteProfile();

    it('finds each run of hours above the 1-hour limit, oldest first', () => {
      const events = deriveEvents(profile);

      expect(events.map((event) => event.id)).toEqual(['stack:nox:10', 'vent:voc:22']);
      expect(events[0]).toMatchObject({ point: 'stack', pollutant: 'nox', start: 10, end: 11, hours: 2, limit: 62.5, ongoing: false });
      expect(events[0].percent).toBeCloseTo(128);
      expect(events[1]).toMatchObject({ start: 22, end: 23, ongoing: true });
    });

    it('does not count an hour the analyser was in calibration', () => {
      const events = deriveEvents(profile, { calibrations: { stack: [10] } });

      expect(events[0]).toMatchObject({ id: 'stack:nox:11', hours: 1 });
    });

    it('counts the notification deadline from the start of the event', () => {
      expect(hoursToDeadline({ start: 10 })).toBe(10);
      expect(hoursToDeadline({ start: 22 })).toBe(22);
    });

    it('reads the status of an event from its record', () => {
      expect(eventStatus(undefined)).toBe('open');
      expect(eventStatus({ cause: 'Process upset', notes: [], notified: false })).toBe('acknowledged');
      expect(eventStatus({ cause: 'Process upset', notes: [], notified: true })).toBe('reported');
    });
  });

  describe('dispersion', () => {
    const west: Wind = { dir: 270, speed: 5, stability: 'D' };

    it('sends the plume downwind, longer in stable air and wider in unstable air', () => {
      const neutral = plumeFor(west, 40, 10, 20);
      const stable = plumeFor({ ...west, stability: 'F' }, 40, 10, 20);
      const unstable = plumeFor({ ...west, stability: 'A' }, 40, 10, 20);

      expect(neutral.bearing).toBe(90);
      expect(stable.length).toBeGreaterThan(neutral.length);
      expect(unstable.length).toBeLessThan(neutral.length);
      expect(unstable.spread).toBeGreaterThan(stable.spread);
    });

    it('lengthens the plume with wind speed', () => {
      expect(plumeFor({ ...west, speed: 9 }, 40, 10, 20).length).toBeGreaterThan(plumeFor({ ...west, speed: 3 }, 40, 10, 20).length);
    });

    it('classes plume intensity by emission rate', () => {
      expect(plumeClass(0, 20)).toBe('none');
      expect(plumeClass(1, 20)).toBe('trace');
      expect(plumeClass(4, 20)).toBe('low');
      expect(plumeClass(10, 20)).toBe('moderate');
      expect(plumeClass(18, 20)).toBe('high');
      expect(plumeFor(west, 40, 18, 20).intensity).toBe('high');
    });

    it('predicts concentration downwind only, highest on the plume axis', () => {
      const releases = [{ x: 0, y: 0, height: 30, rate: 20 }];

      const onAxis = groundLevel(releases, west, 600, 0);

      expect(onAxis).toBeGreaterThan(0);
      expect(groundLevel(releases, west, -600, 0)).toBe(0);
      expect(groundLevel(releases, west, 600, 200)).toBeLessThan(onAxis);
      expect(groundLevel([{ ...releases[0], rate: 40 }], west, 600, 0)).toBeCloseTo(onAxis * 2);
    });
  });

  describe('reducer', () => {
    const profile = siteProfile();
    const reduce = createEmissionReducer(profile);
    const run = (actions: EmissionAction[], from: EmissionState = initialEmissionState(profile)): EmissionState => actions.reduce(reduce, from);

    it('starts on the latest hour with nothing acknowledged', () => {
      const state = initialEmissionState(profile);

      expect(state).toMatchObject({ pollutant: 'nox', averaging: 'hour', hour: 23, point: 'stack', event: null });
    });

    it('switches pollutant and averaging period and says so', () => {
      const state = run([{ type: 'setPollutant', pollutant: 'voc' }, { type: 'setAveraging', averaging: 'day' }]);

      expect(state).toMatchObject({ pollutant: 'voc', averaging: 'day' });
      expect(state.announcement).toBe('Judging against the 24-hour average limit.');
    });

    it('scrubs and steps the hour inside the day and reads out the wind', () => {
      expect(run([{ type: 'setHour', hour: 5 }]).hour).toBe(5);
      expect(run([{ type: 'setHour', hour: 99 }]).hour).toBe(23);
      expect(run([{ type: 'setHour', hour: 5 }, { type: 'stepHour', by: -1 }]).hour).toBe(4);
      expect(run([{ type: 'setHour', hour: 5 }]).announcement).toBe('Showing 19:00. Wind from 270° at 5.0 m/s, stability D.');
    });

    it('steps through exceedance events and brings the map and inspector to each', () => {
      const first = run([{ type: 'setHour', hour: 0 }, { type: 'stepEvent', by: 1 }]);
      expect(first).toMatchObject({ event: 'stack:nox:10', hour: 10, point: 'stack', pollutant: 'nox', averaging: 'hour' });

      const second = run([{ type: 'stepEvent', by: 1 }], first);
      expect(second).toMatchObject({ event: 'vent:voc:22', hour: 22, point: 'vent', pollutant: 'voc' });

      expect(run([{ type: 'stepEvent', by: 1 }], second).event).toBe('stack:nox:10');
      expect(run([{ type: 'stepEvent', by: -1 }], second).event).toBe('stack:nox:10');
    });

    it('selects a point and an event', () => {
      expect(run([{ type: 'selectPoint', point: 'vent' }])).toMatchObject({ point: 'vent', announcement: 'Tank vents selected.' });
      expect(run([{ type: 'selectEvent', event: 'vent:voc:22' }])).toMatchObject({ event: 'vent:voc:22', point: 'vent', pollutant: 'voc', hour: 22 });
      expect(run([{ type: 'selectEvent', event: 'nothing' }]).event).toBeNull();
    });

    it('moves an event from open to acknowledged to reported', () => {
      const id = 'stack:nox:10';
      const acknowledged = run([{ type: 'acknowledge', event: id, cause: 'Process upset' }]);
      expect(deriveView(profile, acknowledged).events[0]).toMatchObject({ status: 'acknowledged', cause: 'Process upset' });

      const noted = run([{ type: 'addNote', event: id, note: '  Burner trip on restart  ' }, { type: 'addNote', event: id, note: '   ' }], acknowledged);
      expect(deriveView(profile, noted).events[0].notes).toEqual(['Burner trip on restart']);

      const reported = run([{ type: 'notify', event: id }], noted);
      expect(deriveView(profile, reported).events[0].status).toBe('reported');
      expect(reported.announcement).toMatch(/Regulator notified .* 10 hours before the deadline/);
    });

    it('will not notify the regulator before the event has a cause', () => {
      const state = run([{ type: 'notify', event: 'stack:nox:10' }]);

      expect(deriveView(profile, state).events[0].status).toBe('open');
      expect(state.announcement).toMatch(/Acknowledge the exceedance/);
    });

    it('starts a calibration on the hour shown, which lowers availability', () => {
      const state = run([{ type: 'setHour', hour: 20 }, { type: 'startCalibration', point: 'stack' }]);

      expect(state.calibrations).toEqual({ stack: [20] });
      expect(state.announcement).toMatch(/19:00|10:00/);
      expect(state.announcement).toMatch(/availability is now 91\.7 %/);
      expect(deriveView(profile, state).selected).toMatchObject({ status: 'calibration', value: null, state: 'No data' });
      expect(run([{ type: 'startCalibration', point: 'stack' }], state).calibrations).toEqual({ stack: [20] });
    });

    it('refuses to calibrate a calculated point', () => {
      const state = run([{ type: 'startCalibration', point: 'vent' }]);

      expect(state.calibrations).toEqual({});
      expect(state.announcement).toMatch(/no analyser to calibrate/);
    });

    it('substitutes invalid hours once and only where there are any', () => {
      const state = run([{ type: 'substitute', point: 'stack' }]);
      expect(state.substituted).toEqual(['stack']);
      expect(state.announcement).toMatch(/^1 invalid hour at Turbine stack filled/);

      expect(run([{ type: 'substitute', point: 'vent' }]).substituted).toEqual([]);
    });

    it('composes a what-if as a draft, then applies, undoes and resets it', () => {
      const drafted = run([{ type: 'setDraft', draft: { gtgCut: 20 } }, { type: 'setDraft', draft: { lowSulphur: true } }]);
      expect(drafted.draft).toEqual({ gtgCut: 20, lowSulphur: true, flareRecovery: false });
      expect(drafted.scenario).toEqual(NO_SCENARIO);
      expect(deriveView(profile, drafted)).toMatchObject({ predicted: false, canApply: true, canUndo: false, canReset: true });

      const applied = run([{ type: 'applyScenario' }], drafted);
      expect(applied.scenario).toEqual(drafted.draft);
      expect(deriveView(profile, applied)).toMatchObject({ predicted: true, canApply: false, canUndo: true });

      const undone = run([{ type: 'undoScenario' }], applied);
      expect(undone).toMatchObject({ scenario: NO_SCENARIO, draft: NO_SCENARIO, history: [] });

      expect(run([{ type: 'resetScenario' }], applied)).toMatchObject({ scenario: NO_SCENARIO, draft: NO_SCENARIO, history: [] });
    });
  });

  describe(deriveView.name, () => {
    const profile = siteProfile();
    const reduce = createEmissionReducer(profile);
    const at = (...actions: EmissionAction[]) => deriveView(profile, actions.reduce(reduce, initialEmissionState(profile)));

    it('states concentration, rate, percent of limit, margin and hours above for every point', () => {
      const view = at({ type: 'setHour', hour: 10 });
      const stack = view.points[0];

      expect(stack.value).toBeCloseTo(80);
      expect(stack.rate).toBeCloseTo(32);
      expect(stack.percent).toBeCloseTo(128);
      expect(stack.margin).toBeCloseTo(-17.5);
      expect(stack.hoursAbove).toBe(2);
      expect(stack).toMatchObject({ state: 'Above limit', tone: 'critical', status: 'valid' });
      expect(view.points[1]).toMatchObject({ state: 'Not emitted', limit: null });
    });

    it('changes every figure with the pollutant', () => {
      const nox = at();
      const voc = at({ type: 'setPollutant', pollutant: 'voc' });

      expect(nox.points[1].value).toBeNull();
      expect(voc.points[1].value).toBeCloseTo(30000);
      expect(voc.points[1].state).toBe('Above limit');
      expect(voc.cap.pollutant).toBe('voc');
      expect(voc.headline.cap).toBe(60);
    });

    it('judges the same hour differently per averaging period', () => {
      const hour = at({ type: 'setHour', hour: 11 });
      const day = at({ type: 'setHour', hour: 11 }, { type: 'setAveraging', averaging: 'day' });
      const instant = at({ type: 'setHour', hour: 11 }, { type: 'setAveraging', averaging: 'instant' });

      expect(hour.selected.state).toBe('Above limit');
      expect(day.selected.state).toBe('Near limit');
      expect(instant.selected.percent).toBeCloseTo(96);
      expect(day.selected.hoursAbove).toBe(0);
    });

    it('follows the wind of the hour with plume and receptors', () => {
      const early = at({ type: 'setHour', hour: 3 });
      const late = at({ type: 'setHour', hour: 20 });

      expect(early.wind.dir).toBe(270);
      expect(late.wind.dir).toBe(180);
      expect(early.selected.plume.bearing).toBe(90);
      expect(late.selected.plume.bearing).toBe(0);
      // The east station is downwind in a west wind only.
      expect(early.stations[0].value).toBeGreaterThan(late.stations[0].value);
      expect(late.stations[0].value).toBeCloseTo(9);
    });

    it('counts wind hours per sector for the rose', () => {
      const view = at();

      expect(view.rose).toEqual([0, 0, 0, 0, 8, 0, 16, 0]);
    });

    it('gives the inspector the runs above the limit and the invalid runs', () => {
      const view = at();

      expect(view.inspector.above).toEqual([{ from: 10, to: 11 }]);
      expect(view.inspector.invalid).toEqual([{ from: 4, to: 4, status: 'maintenance', substituted: false }]);
      expect(view.inspector.lastCheck).toMatchObject({ hoursAgo: 30, withinLimit: true });
      expect(view.inspector.o2).toBeCloseTo(15);
    });

    it('resets the zero and span check when a calibration is started', () => {
      const view = at({ type: 'setHour', hour: 20 }, { type: 'startCalibration', point: 'stack' });

      expect(view.inspector.lastCheck).toMatchObject({ hoursAgo: 3, zero: 0.1, span: 0.2 });
      expect(view.inspector.invalid).toHaveLength(2);
    });

    it('lists events with status and deadline, and the hours they cover', () => {
      const view = at({ type: 'selectEvent', event: 'stack:nox:10' });

      expect(view.events).toHaveLength(2);
      expect(view.event).toMatchObject({ id: 'stack:nox:10', status: 'open', deadline: 10 });
      expect(view.eventHours).toEqual([10, 11, 22, 23]);
    });

    it('derives the headline from the points, the log and the caps', () => {
      const view = at();

      expect(view.headline).toMatchObject({ inCompliance: 1, judged: 1, openExceedances: 2, toDate: 100, cap: 200 });
      expect(view.headline.worst).toMatchObject({ point: 'stack' });
      expect(view.headline.availability).toBeCloseTo((23 / 24) * 100);
      // 24 h of CO₂ at 0.8 t/h, less one invalid hour that is estimated
      expect(view.headline.co2e).toBeGreaterThan(18);

      expect(at({ type: 'acknowledge', event: 'stack:nox:10', cause: 'Process upset' }).headline.openExceedances).toBe(1);
    });

    it('forecasts the year end from today and shows a drafted what-if beside it', () => {
      const plain = at();
      const drafted = at({ type: 'setDraft', draft: { gtgCut: 50 } });
      const applied = at({ type: 'setDraft', draft: { gtgCut: 50 } }, { type: 'applyScenario' });

      expect(plain.cap.forecast).toBeGreaterThan(plain.cap.toDate);
      expect(plain.cap.draftForecast).toBeCloseTo(plain.cap.forecast);
      expect(drafted.cap.forecast).toBeCloseTo(plain.cap.forecast);
      expect(drafted.cap.draftForecast - plain.cap.toDate).toBeCloseTo((plain.cap.forecast - plain.cap.toDate) / 2);
      expect(applied.cap.forecast).toBeCloseTo(drafted.cap.draftForecast);
      expect(applied.selected.rate).toBeCloseTo((plain.selected.rate ?? 0) / 2);
      expect(plain.capSeries.forecast).toHaveLength(12);
      expect(plain.capSeries.forecast[11]).toBeCloseTo(plain.cap.forecast);
    });

    it('keeps the exceedance log on measured data under a what-if', () => {
      expect(at({ type: 'setDraft', draft: { gtgCut: 50 } }, { type: 'applyScenario' }).events).toHaveLength(2);
    });
  });

  describe('formatting', () => {
    it('shows carbon dioxide a thousand times coarser than the other pollutants', () => {
      expect(formatConc('nox', 148.2)).toBe('148 mg/Nm³');
      expect(formatConc('co2', 62100)).toBe('62.1 g/Nm³');
      expect(formatRate('nox', 18.44)).toBe('18.4 kg/h');
      expect(formatRate('co2', 27300)).toBe('27.3 t/h');
      expect(formatMass('so2', 4.256)).toBe('4.26 t');
      expect(formatMass('co2', 184000)).toBe('184 kt');
      expect(formatConc('nox', null)).toBe('No data');
    });

    it('labels hours from the start of the data', () => {
      expect(hourLabel({ startHour: 14 }, 0)).toBe('14:00');
      expect(hourLabel({ startHour: 14 }, 23)).toBe('13:00');
    });
  });
});

/**
 * Two points for 48 hours. "stack" is a turbine with an analyser: NOₓ steady at 40 mg/Nm³ with
 * 80 in hours 10–11 on screen and one maintenance hour (4). "vent" is calculated: VOC only, above
 * its limit in the last two hours. West wind, turning south for the last eight hours.
 */
function siteProfile(): SiteProfile {
  const span = HOURS * 2;
  const flat = (value: number): number[] => Array.from({ length: span }, () => value);
  const onScreen = (value: number, change: Record<number, number>): number[] => flat(value).map((item, index) => change[index - HOURS] ?? item);
  const stack: PointData = {
    load: flat(0.8),
    o2: flat(15),
    conc: { nox: onScreen(40, { 10: 80, 11: 80 }), so2: flat(8), co2: flat(2000) },
    peak: flat(1.2),
    status: flat(0).map((_, index): AnalyserStatus => (index - HOURS === 4 ? 'maintenance' : 'valid')),
    lastCheck: { hoursAgo: 30, zero: 0.4, span: 0.8 },
    rolling12: { nox: 120, so2: 20, co2: 6000 },
  };
  const vent: PointData = {
    load: flat(1),
    o2: flat(20.9),
    conc: { voc: onScreen(10000, { 22: 30000, 23: 30000 }) },
    peak: flat(1),
    status: flat(0).map((): AnalyserStatus => 'valid'),
    lastCheck: { hoursAgo: 0, zero: 0, span: 0 },
    rolling12: { voc: 40 },
  };
  const cap = { cap: 200, monthly: [50, 100] };
  return {
    points: [
      { id: 'stack', name: 'Turbine stack', tag: '80-GT-1001', kind: 'turbine', x: 0, y: 0, height: 30, refO2: 15, flow: 500000, method: 'cems', process: 'GT load', limits: { nox: { elv: 50, annual: 180 }, so2: { elv: 10, annual: 40 }, co2: { elv: 5000, annual: 9000 } } },
      { id: 'vent', name: 'Tank vents', tag: '21-TK-3300', kind: 'vent', x: -200, y: 100, height: 10, refO2: null, flow: 500, method: 'calculated', process: 'Breathing rate', limits: { voc: { elv: 20000, annual: 60 } } },
    ],
    data: { stack, vent },
    wind: Array.from({ length: span }, (_, index): Wind => ({ dir: index - HOURS >= 16 ? 180 : 270, speed: 5, stability: 'D' })),
    stations: [{ id: 'east', name: 'East fence', x: 500, y: 0 }],
    receptors: [{ id: 'camp', name: 'Accommodation', x: 0, y: 600 }],
    annual: { nox: cap, so2: cap, co: cap, co2: { cap: 9000, monthly: [2000, 4000] }, pm: cap, voc: { cap: 60, monthly: [10, 20] }, ch4: cap },
    daysRemaining: 100,
    startHour: 14,
  };
}
