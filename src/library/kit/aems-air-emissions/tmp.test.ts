import { aemsProfile } from './tmpProfile';
import { deriveEvents, deriveView, initialEmissionState, POLLUTANT_IDS, createEmissionReducer } from './emissionModel';
it('dump', () => {
  const p = aemsProfile();
  console.log(deriveEvents(p).map((e) => `${e.id} ${e.hours}h peak ${e.peak.toFixed(0)} lim ${e.limit} ${e.percent.toFixed(0)}%`));
  for (const pol of POLLUTANT_IDS) {
    for (const avg of ['hour', 'day', 'year'] as const) {
      const v = deriveView(p, { ...initialEmissionState(p), pollutant: pol, averaging: avg });
      console.log(pol, avg, v.points.map((x) => `${x.id}:${x.value === null ? '-' : x.value.toFixed(1)}/${x.limit ?? '-'}(${x.percent?.toFixed(0)}%,r${x.rate?.toFixed(1)},${x.plume.intensity})`).join(' '));
      if (avg === 'hour') console.log('  places', [...v.stations, ...v.receptors].map((s) => `${s.id}:${s.value.toFixed(1)}(${s.percent?.toFixed(0)})`).join(' '), 'cap', v.cap.cap, v.cap.toDate.toFixed(0), v.cap.forecast.toFixed(0), v.cap.forecastPercent.toFixed(0), JSON.stringify(v.headline));
    }
  }
  const v = deriveView(p, initialEmissionState(p));
  console.log(v.wind, v.rose, v.points[0].plume, v.capSeries);
  const r = createEmissionReducer(p);
  const s2 = r({ ...initialEmissionState(p), pollutant: 'so2' }, { type: 'setDraft', draft: { lowSulphur: true, gtgCut: 10 } });
  const v2 = deriveView(p, s2); console.log('so2 draft', v2.cap.forecast.toFixed(0), v2.cap.draftForecast.toFixed(0), v2.cap.cap);
  const t0 = performance.now(); deriveView(p, s2); console.log('ms', performance.now() - t0);
});
