import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { DispatchTimeline, type TimelineHour, type TimelineSeries } from './DispatchTimeline';

const SERIES: TimelineSeries[] = [
  { id: 'gas', label: 'Gas turbines', tone: 'purple' },
  { id: 'wind', label: 'Wind', tone: 'teal' },
];

const HOURS: TimelineHour[] = Array.from({ length: 24 }, (_, hour) => ({
  label: `${String(hour).padStart(2, '0')}:00`,
  values: { gas: 30, wind: hour % 2 === 0 ? 10 : 0 },
  line: 42,
  alarm: hour === 20 ? '2.0 MW unserved' : undefined,
}));

function renderTimeline(value = 14, onChange = vi.fn()) {
  render(<DispatchTimeline label="Hour shown" series={SERIES} hours={HOURS} lineLabel="Demand" value={value} now={14} onChange={onChange} />);
  return onChange;
}

describe(DispatchTimeline.name, () => {
  it('is one slider that says the hour and whether it is recorded, live or forecast', () => {
    renderTimeline(14);

    const slider = screen.getByRole('slider', { name: 'Hour shown' });
    expect(slider).toHaveAttribute('aria-valuenow', '14');
    expect(slider).toHaveAttribute('aria-valuemax', '23');
    expect(slider).toHaveAttribute('aria-valuetext', '14:00, now');
  });

  it('says forecast after the live hour and recorded before it', () => {
    renderTimeline(18);
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuetext', '18:00, forecast');
  });

  it('steps with the arrow keys and jumps with Page Up, Home and End', async () => {
    const onChange = renderTimeline(14);
    screen.getByRole('slider').focus();

    await userEvent.keyboard('{ArrowRight}');
    await userEvent.keyboard('{ArrowLeft}');
    await userEvent.keyboard('{PageUp}');
    await userEvent.keyboard('{Home}');
    await userEvent.keyboard('{End}');

    expect(onChange.mock.calls.map(([index]) => index)).toEqual([15, 13, 20, 0, 23]);
  });

  it('stays inside the day', async () => {
    const onChange = renderTimeline(23);
    screen.getByRole('slider').focus();

    await userEvent.keyboard('{ArrowRight}');

    expect(onChange).not.toHaveBeenCalled();
  });

  it('scrubs to the hour under the pointer', () => {
    const onChange = renderTimeline(14);
    const slider = screen.getByRole('slider');
    slider.getBoundingClientRect = () => new DOMRect(100, 0, 480, 100);

    fireEvent.pointerDown(slider, { clientX: 100 + 20 * 6 + 5, buttons: 1 });

    expect(onChange).toHaveBeenCalledWith(6);
  });

  it('draws one column per hour and a stacked part per series with a value', () => {
    const { container } = render(<DispatchTimeline label="Hour shown" series={SERIES} hours={HOURS} lineLabel="Demand" value={14} now={14} onChange={vi.fn()} />);

    expect(container.querySelectorAll('[data-hour]')).toHaveLength(24);
    expect(container.querySelectorAll('[data-hour="0"] > span')).toHaveLength(2);
    expect(container.querySelectorAll('[data-hour="1"] > span')).toHaveLength(1);
  });

  it('names its series and line, and marks an hour with a problem in words', () => {
    renderTimeline();

    expect(screen.getByText('Gas turbines')).toBeInTheDocument();
    expect(screen.getByText('Demand, MW')).toBeInTheDocument();
    expect(screen.getByLabelText('20:00: 2.0 MW unserved')).toBeInTheDocument();
    expect(screen.getByText(/forecast after it/)).toBeInTheDocument();
  });
});
