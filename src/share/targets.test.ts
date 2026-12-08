import { describe, expect, it } from 'vitest';
import { LINK_TARGETS, ShareError, linkChoiceText } from './targets';

describe('link targets (step 11 T4; preflight B, F35)', () => {
  it('none yet: the dialog offers email only until Google Docs and OneDrive are added', () => {
    expect(LINK_TARGETS).toEqual([]);
  });

  it('ShareError carries its code and a message that is its own, and is an Error', () => {
    const e = new ShareError('too-large', 'Too large.');
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe('too-large');
    expect(e.message).toBe('Too large.');
    expect(e.name).toBe('ShareError');
  });

  it('the plan’s words for each link choice', () => {
    expect(linkChoiceText.gdocs).toEqual({
      label: 'As a Google Docs link',
      notSetUp: 'Google Docs links are not set up on this copy of Inkcomplete.',
    });
    expect(linkChoiceText.onedrive).toEqual({
      label: 'As a OneDrive link',
      notSetUp: 'OneDrive links are not set up on this copy of Inkcomplete.',
    });
  });
});
