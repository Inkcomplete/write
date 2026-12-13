// The read-only text of an earlier version (History, the Trash): lists, struck and underlined text
// as the editor shows them (docs/superpowers/specs/2026-12-12-text-formatting-design.md, "Readers").
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { ReadOnlyBody, plainOf } from './VersionView';

const LIST = '<!-- list -->\n\n- alpha **beta**\n\n    1. gamma\n\n<!-- end list -->\n\n- delta ~~eps~~';

afterEach(() => cleanup());

describe('ReadOnlyBody', () => {
  it('shows a version’s lists, struck and underlined text', () => {
    const { container } = render(<ReadOnlyBody body={`${LIST} <u>zeta</u>`} script={false} />);
    const outer = screen.getAllByRole('list')[0]!;
    expect(outer.tagName).toBe('UL');
    const item = within(outer).getAllByRole('listitem')[0]!;
    expect(item).toHaveTextContent(/^alpha betagamma$/);
    expect(within(item).getByText('beta').closest('strong')).not.toBeNull();
    const inner = within(item).getByRole('list');
    expect(inner.tagName).toBe('OL');
    expect(within(inner).getByRole('listitem')).toHaveTextContent('gamma');
    // The dash paragraph after the end marker is a paragraph; the marker lines show nothing.
    const after = screen.getByText(/- delta/);
    expect(after.closest('p')).not.toBeNull();
    expect(after.closest('li')).toBeNull();
    expect(screen.getByText('eps').closest('s')).not.toBeNull();
    expect(screen.getByText('zeta').closest('u')).not.toBeNull();
    expect(container).not.toHaveTextContent('<!--');
  });

  it('a lone marker line shows as a line of text', () => {
    render(<ReadOnlyBody body={'<!-- list -->\n\nx'} script={false} />);
    expect(screen.getByText('<!-- list -->').closest('p')).not.toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('Copy the text copies each item as a line of its own', () => {
    expect(plainOf(LIST, false)).toBe('alpha beta\ngamma\n- delta eps');
  });
});
