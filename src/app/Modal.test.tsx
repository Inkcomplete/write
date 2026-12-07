// The dialogs' focus trap (final review I2): Tab and Shift+Tab reach every control in a dialog,
// links and other focusable elements included, and never leave it.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import Modal from './Modal';

afterEach(cleanup);

describe('Modal', () => {
  it('Tab reaches a link before the first button, and Shift+Tab comes back to it', async () => {
    const user = userEvent.setup();
    render(
      <Modal labelledBy="t" onClose={() => {}} initialFocus="#field">
        <h2 id="t">Scene card</h2>
        <a href="#/p/x/s/y">Open in Write</a>
        <button type="button">Close</button>
        <input id="field" aria-label="Field" />
      </Modal>,
    );
    expect(screen.getByLabelText('Field')).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('link', { name: 'Open in Write' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    expect(screen.getByLabelText('Field')).toHaveFocus();
  });

  it('a dialog of links and one button: Tab goes through the links and comes round', async () => {
    const user = userEvent.setup();
    render(
      <Modal labelledBy="t" onClose={() => {}}>
        <h2 id="t">Where it is used</h2>
        <ul>
          <li>
            <a href="#/p/x/s/a">First scene</a>
          </li>
          <li>
            <a href="#/p/x/s/b">Second scene</a>
          </li>
        </ul>
        <button type="button">Close</button>
      </Modal>,
    );
    // Focus still starts on the first control, as before links counted.
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('link', { name: 'First scene' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('link', { name: 'Second scene' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('link', { name: 'Second scene' })).toHaveFocus();
  });

  it('a summary, an element with a tabindex and an editable area are in the cycle too', async () => {
    const user = userEvent.setup();
    render(
      <Modal labelledBy="t" onClose={() => {}}>
        <h2 id="t">Dialog</h2>
        <button type="button">Close</button>
        <details>
          <summary>More</summary>
        </details>
        <div tabIndex={0}>Box</div>
        <div contentEditable suppressContentEditableWarning aria-label="Editable">
          Text
        </div>
      </Modal>,
    );
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByLabelText('Editable')).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab();
    expect(screen.getByText('More')).toHaveFocus();
  });
});
