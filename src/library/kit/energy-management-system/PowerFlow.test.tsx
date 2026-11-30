import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PowerFlow, type FlowNode } from './PowerFlow';

const NODES: FlowNode[] = [
  { id: 'gtg1', side: 'source', label: 'GTG-1', mw: 26.4, direction: 'in', state: 'Running', tone: 'success', caption: '83 % of 32 MW', level: 0.83, family: 'purple' },
  { id: 'gtg2', side: 'source', label: 'GTG-2', mw: 0, direction: 'none', state: 'Standby', tone: 'neutral', caption: '32 MW ready', level: 0, family: 'pink' },
  { id: 'battery', side: 'source', label: 'Battery', mw: 3, direction: 'out', state: 'Charging', tone: 'info', caption: '62 % charged', level: 0.62, family: 'green' },
  { id: 'compression', side: 'load', label: 'Compression', mw: 20, direction: 'out', state: 'Served', tone: 'success', caption: 'Sheds 3rd', level: 1, family: 'sky' },
  { id: 'cooling', side: 'load', label: 'Cooling', mw: 3.4, direction: 'out', state: 'Shed', tone: 'warning', caption: 'of 7.0 MW', level: 0.5, family: 'warning' },
];

const BUS = { label: 'Main bus', caption: '33 kV' };

describe(PowerFlow.name, () => {
  it('names the diagram and offers one button per node with its megawatts, direction and state', () => {
    render(<PowerFlow label="Power flow at 14:00" nodes={NODES} bus={BUS} />);

    expect(screen.getByRole('group', { name: 'Power flow at 14:00' })).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(5);
    expect(screen.getByRole('button', { name: 'GTG-1: 26.4 MW into the bus, Running' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'GTG-2: 0.0 MW no flow, Standby' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Battery: 3.0 MW from the bus, Charging' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cooling: 3.4 MW from the bus, Shed' })).toBeInTheDocument();
  });

  it('shows the state of every node as a word', () => {
    render(<PowerFlow label="Flow" nodes={NODES} bus={BUS} />);

    for (const word of ['Running', 'Standby', 'Charging', 'Served', 'Shed']) expect(screen.getByText(word)).toBeInTheDocument();
  });

  it('marks the selected node and reports selection', async () => {
    const onSelect = vi.fn();
    render(<PowerFlow label="Flow" nodes={NODES} bus={BUS} selectedId="battery" onSelect={onSelect} />);

    expect(screen.getByRole('button', { name: /^Battery/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /^GTG-1/ })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(screen.getByRole('button', { name: /^Cooling/ }));
    expect(onSelect).toHaveBeenCalledWith('cooling');
  });

  it('selects with the keyboard', async () => {
    const onSelect = vi.fn();
    render(<PowerFlow label="Flow" nodes={NODES} bus={BUS} onSelect={onSelect} />);

    await userEvent.tab();
    await userEvent.keyboard('{Enter}');

    expect(onSelect).toHaveBeenCalledWith('gtg1');
  });

  it('draws a labelled line for every node that carries power and a dashed one for the rest', () => {
    const { container } = render(<PowerFlow label="Flow" nodes={NODES} bus={BUS} />);

    expect(container.querySelectorAll('[data-flow]')).toHaveLength(4);
    expect(container.querySelector('[data-flow="gtg1"] text')).toHaveTextContent('26.4 MW');
    expect(container.querySelector('[data-flow="battery"]')).toHaveAttribute('data-direction', 'out');
    expect(container.querySelector('[data-flow="gtg2"]')).toBeNull();
    expect(container.querySelectorAll('path[stroke-dasharray="3 6"]')).toHaveLength(1);
  });

  it('makes a line thicker the more megawatts it carries', () => {
    const { container } = render(<PowerFlow label="Flow" nodes={NODES} bus={BUS} />);
    const height = (id: string): number => {
      const path = container.querySelector(`[data-flow="${id}"] path`)?.getAttribute('d') ?? '';
      const [, top, bottom] = /^M[\d.]+,([\d.]+).* L[\d.]+,[\d.]+ C.* [\d.]+,([\d.]+) Z$/.exec(path) ?? [];
      return Number(bottom) - Number(top);
    };

    expect(height('gtg1')).toBeGreaterThan(height('compression'));
    expect(height('compression')).toBeGreaterThan(height('battery'));
    expect(height('gtg1') / height('compression')).toBeCloseTo(26.4 / 20, 1);
  });

  it('animates only when asked to', () => {
    const { container, rerender } = render(<PowerFlow label="Flow" nodes={NODES} bus={BUS} />);
    expect(container.querySelectorAll('animate')).toHaveLength(0);

    rerender(<PowerFlow label="Flow" nodes={NODES} bus={BUS} animate />);

    expect(container.querySelectorAll('animate')).toHaveLength(4);
  });

  it('shows the bus label and an alarm in words when the bus is short', () => {
    render(<PowerFlow label="Flow" nodes={NODES} bus={{ ...BUS, tone: 'critical', alarm: 'Unserved load 4.2 MW' }} />);

    expect(screen.getByText('Main bus')).toBeInTheDocument();
    expect(screen.getByText('33 kV')).toBeInTheDocument();
    expect(screen.getByText('Unserved load 4.2 MW')).toBeInTheDocument();
  });
});
