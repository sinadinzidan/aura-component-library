import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PlotPlan, PlumeLegend, type PlanMarker, type PlanPoint } from './PlotPlan';

const POINTS: PlanPoint[] = [
  { id: 'gt1', label: 'GT-1', name: 'Gas turbine 1 stack', symbol: 'stack', x: 0, y: 0, value: '32.0 mg/Nm³', state: 'Compliant', tone: 'success', plume: { bearing: 135, length: 400, spread: 12, intensity: 'moderate' } },
  { id: 'flare', label: 'HP flare', name: 'HP flare', symbol: 'flare', x: 300, y: 200, value: '838 mg/Nm³', state: 'Above limit', tone: 'critical', plume: { bearing: 135, length: 600, spread: 12, intensity: 'high' } },
  { id: 'tanks', label: 'Tank vents', name: 'Tank vents', symbol: 'vent', x: -200, y: -150, value: 'Not emitted', state: 'Not emitted', tone: 'neutral', plume: { bearing: 135, length: 300, spread: 12, intensity: 'none' } },
];

const MARKERS: PlanMarker[] = [
  { id: 'aq1', kind: 'station', label: 'AQ-1', x: 0, y: 400, value: '9.0 µg/m³', state: '4.5 %', tone: 'success' },
  { id: 'village', kind: 'receptor', label: 'Rypefjord village', x: 5000, y: -5000, value: '168 µg/m³', state: 'Elevated, 84 %', tone: 'warning', beyond: '1.7 km south-east' },
];

function renderPlan(props: Partial<Parameters<typeof PlotPlan>[0]> = {}) {
  return render(<PlotPlan label="Plot plan at 13:00" width={800} height={600} scale={0.5} origin={[400, 300]} points={POINTS} markers={MARKERS} wind={{ dir: 315, speed: 4.7, stability: 'C' }} rose={[2, 0, 0, 0, 0, 0, 6, 16]} {...props} />);
}

describe(PlotPlan.name, () => {
  it('names the plan and offers one button per emission point with its figure, state and plume', () => {
    renderPlan();

    expect(screen.getByRole('group', { name: 'Plot plan at 13:00' })).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Gas turbine 1 stack: 32.0 mg/Nm³, Compliant, moderate plume to SE' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'HP flare: 838 mg/Nm³, Above limit, high plume to SE' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tank vents: Not emitted, Not emitted, no plume' })).toBeInTheDocument();
  });

  it('marks the selected point and reports selection by pointer and by keyboard', async () => {
    const onSelect = vi.fn();
    renderPlan({ selectedId: 'flare', onSelect });

    expect(screen.getByRole('button', { name: /^HP flare/ })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: /^Tank vents/ }));
    expect(onSelect).toHaveBeenCalledWith('tanks');

    screen.getByRole('button', { name: /^Gas turbine 1/ }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onSelect).toHaveBeenLastCalledWith('gt1');
  });

  it('draws a plume for every point that releases, turned downwind', () => {
    const { container } = renderPlan();

    expect(container.querySelectorAll('[data-plume]')).toHaveLength(2);
    expect(container.querySelector('[data-plume="tanks"]')).toBeNull();
    expect(container.querySelector('[data-plume="gt1"]')).toHaveAttribute('transform', 'translate(400,300) rotate(45)');
    expect(container.querySelector('[data-plume="flare"]')).toHaveAttribute('data-intensity', 'high');
  });

  it('makes a plume as long as its reach at the scale of the plan', () => {
    const { container } = renderPlan();

    expect(container.querySelector('[data-plume="gt1"] path')?.getAttribute('d')).toMatch(/^M0,-2 L200,/);
    expect(container.querySelector('[data-plume="flare"] path')?.getAttribute('d')).toMatch(/^M0,-2 L300,/);
  });

  it('gives each plume intensity its own pattern', () => {
    const { container } = renderPlan();
    const fill = (id: string): string => container.querySelector(`[data-plume="${id}"] path`)?.getAttribute('fill') ?? '';

    expect(fill('gt1')).toMatch(/^url\(#.+-gt1\)$/);
    expect(container.querySelectorAll('pattern')).toHaveLength(3);
    // High is a cross-hatch: two lines per tile. Moderate has one.
    expect(container.querySelector('pattern[id$="-flare"]')?.querySelectorAll('line')).toHaveLength(2);
    expect(container.querySelector('pattern[id$="-gt1"]')?.querySelectorAll('line')).toHaveLength(1);
  });

  it('dimensions the plume of the selected point', () => {
    renderPlan({ selectedId: 'gt1' });

    expect(screen.getByText('Plume 400 m to SE')).toBeInTheDocument();
  });

  it('labels stations and receptors with reading and state, and keeps a far place on the sheet', () => {
    const { container } = renderPlan();

    expect(screen.getByText('AQ-1')).toBeInTheDocument();
    expect(screen.getByText('9.0 µg/m³')).toBeInTheDocument();
    expect(screen.getByText('Elevated, 84 %')).toBeInTheDocument();
    expect(screen.getByText(/1\.7 km south-east/)).toBeInTheDocument();
    expect(container.querySelector<HTMLElement>('[data-marker="village"]')?.style.left).toBe('784px');
  });

  it('states the wind in words and draws a scale bar', () => {
    renderPlan({ scaleBar: 200 });

    expect(screen.getByText('Wind from NW 315°')).toBeInTheDocument();
    expect(screen.getByText('4.7 m/s · stability C')).toBeInTheDocument();
    expect(screen.getByText('200 m')).toBeInTheDocument();
  });

  it('animates only when asked to', () => {
    const { container, rerender } = renderPlan();
    expect(container.querySelectorAll('animate')).toHaveLength(0);

    rerender(<PlotPlan label="Plan" width={800} height={600} scale={0.5} origin={[400, 300]} points={POINTS} wind={{ dir: 315, speed: 4.7, stability: 'C' }} animate />);

    expect(container.querySelectorAll('animate')).toHaveLength(2);
  });
});

describe(PlumeLegend.name, () => {
  it('names every intensity next to its hatch', () => {
    render(<PlumeLegend />);

    expect(screen.getByRole('list', { name: 'Plume intensity by emission rate' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Trace', 'Low', 'Moderate', 'High']);
  });
});
