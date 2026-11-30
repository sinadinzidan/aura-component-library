import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { HourScrubber } from './HourScrubber';

const LABELS = Array.from({ length: 24 }, (_, hour) => `${String((14 + hour) % 24).padStart(2, '0')}:00`);

function renderScrubber(value = 23, onChange = vi.fn()) {
  const result = render(<HourScrubber label="Hour shown" labels={LABELS} value={value} onChange={onChange} marks={[5, 6, 21]} markLabel="exceedance" />);
  return { onChange, ...result };
}

describe(HourScrubber.name, () => {
  it('is one slider that says the hour', () => {
    renderScrubber(10);

    const slider = screen.getByRole('slider', { name: 'Hour shown' });
    expect(slider).toHaveAttribute('aria-valuenow', '10');
    expect(slider).toHaveAttribute('aria-valuemax', '23');
    expect(slider).toHaveAttribute('aria-valuetext', '00:00');
  });

  it('says when the hour carries an event', () => {
    renderScrubber(21);

    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuetext', '11:00, exceedance');
  });

  it('steps with the arrow keys and jumps with Page Down, Home and End', async () => {
    const { onChange } = renderScrubber(10);
    screen.getByRole('slider').focus();

    await userEvent.keyboard('{ArrowRight}');
    await userEvent.keyboard('{ArrowLeft}');
    await userEvent.keyboard('{PageDown}');
    await userEvent.keyboard('{Home}');
    await userEvent.keyboard('{End}');

    expect(onChange.mock.calls.map(([index]) => index)).toEqual([11, 9, 4, 0, 23]);
  });

  it('stays inside the day', async () => {
    const { onChange } = renderScrubber(23);
    screen.getByRole('slider').focus();

    await userEvent.keyboard('{ArrowRight}');

    expect(onChange).not.toHaveBeenCalled();
  });

  it('scrubs to the hour under the pointer', () => {
    const { onChange } = renderScrubber(23);
    const slider = screen.getByRole('slider');
    slider.getBoundingClientRect = () => new DOMRect(100, 0, 480, 32);

    fireEvent.pointerDown(slider, { clientX: 100 + 20 * 6 + 5, buttons: 1 });

    expect(onChange).toHaveBeenCalledWith(6);
  });

  it('marks the steps that carry an event', () => {
    const { container } = renderScrubber();

    expect(container.querySelectorAll('[data-step]')).toHaveLength(24);
    expect([...container.querySelectorAll('[data-marked]')].map((cell) => cell.getAttribute('data-step'))).toEqual(['5', '6', '21']);
    expect(container.querySelectorAll('[data-marked] svg')).toHaveLength(3);
  });
});
