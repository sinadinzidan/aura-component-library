import { render, screen } from '@testing-library/react';

import { LimitTrend } from './LimitTrend';

const VALUES = [40, 42, null, 41, 80, 82, 44, 43];
const LABELS = ['14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00'];

describe(LimitTrend.name, () => {
  it('summarises the record for assistive technology', () => {
    render(<LimitTrend label="GT-1 NOₓ over 8 hours" values={VALUES} labels={LABELS} unit="mg/Nm³" limit={62.5} above={[{ from: 4, to: 5 }]} gaps={[{ from: 2, to: 2, reason: 'Calibration' }]} />);

    expect(screen.getByRole('figure', { name: 'GT-1 NOₓ over 8 hours. 1 period above the limit, 1 without valid data.' })).toBeInTheDocument();
  });

  it('says when nothing was above the limit', () => {
    render(<LimitTrend label="Trend" values={[1, 2]} labels={['a', 'b']} unit="t" limit={5} />);

    expect(screen.getByRole('figure', { name: 'Trend. No period above the limit.' })).toBeInTheDocument();
  });

  it('labels the limit line and shows the unit', () => {
    render(<LimitTrend label="Trend" values={VALUES} labels={LABELS} unit="mg/Nm³" limit={62.5} limitLabel="1-hour limit" decimals={1} />);

    expect(screen.getByText('1-hour limit 62.5')).toBeInTheDocument();
    expect(screen.getByText('mg/Nm³')).toBeInTheDocument();
  });

  it('shades the period above the limit over the steps it covers', () => {
    const { container } = render(<LimitTrend label="Trend" values={VALUES} labels={LABELS} unit="mg/Nm³" limit={62.5} above={[{ from: 4, to: 5 }]} />);
    const run = container.querySelector<HTMLElement>('[data-run="above"]');

    expect(run?.style.left).toBe('50%');
    expect(run?.style.width).toBe('25%');
    expect(screen.getByText('Above limit')).toBeInTheDocument();
  });

  it('tells a gap from a substituted period, each named in the legend', () => {
    const { container } = render(
      <LimitTrend
        label="Trend"
        values={VALUES}
        labels={LABELS}
        unit="mg/Nm³"
        limit={62.5}
        gaps={[
          { from: 2, to: 2, reason: 'Calibration' },
          { from: 6, to: 7, reason: 'Fault', substituted: true },
        ]}
      />,
    );

    expect(container.querySelectorAll('[data-run="gap"]')).toHaveLength(1);
    expect(container.querySelector('[data-run="substituted"]')).toHaveAttribute('title', 'Fault, substituted');
    expect(screen.getByText('No valid data')).toBeInTheDocument();
    expect(screen.getByText('Substituted')).toBeInTheDocument();
  });

  it('leaves the legend entries out when there is nothing to explain', () => {
    render(<LimitTrend label="Trend" values={[1, 2]} labels={['a', 'b']} unit="t" limit={5} />);

    expect(screen.queryByText('No valid data')).toBeNull();
    expect(screen.queryByText('Substituted')).toBeNull();
  });

  it('breaks the line where a value is missing', () => {
    const { container } = render(<LimitTrend label="Trend" values={VALUES} labels={LABELS} unit="mg/Nm³" limit={62.5} />);

    expect(container.querySelector('svg path')?.getAttribute('d')?.match(/M/g)).toHaveLength(2);
  });

  it('shows the chosen labels on the axis', () => {
    render(<LimitTrend label="Trend" values={VALUES} labels={LABELS} unit="mg/Nm³" labelEvery={4} />);

    expect(screen.getByText('14:00')).toBeInTheDocument();
    expect(screen.getByText('18:00')).toBeInTheDocument();
    expect(screen.queryByText('15:00')).toBeNull();
  });
});
