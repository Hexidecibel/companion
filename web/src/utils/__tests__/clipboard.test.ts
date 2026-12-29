import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyToClipboard } from '../clipboard';

const setClipboard = (writeText?: (t: string) => Promise<void>) =>
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: writeText && { writeText } });

afterEach(() => {
  setClipboard();
  delete (document as { execCommand?: unknown }).execCommand;
  document.body.innerHTML = '';
});

describe('copyToClipboard', () => {
  it('says whether it worked', async () => {
    setClipboard(async () => {});
    expect(await copyToClipboard('a')).toBe(true);

    setClipboard(async () => { throw new Error('denied'); });
    const exec = vi.fn(() => false);
    Object.assign(document, { execCommand: exec });
    expect(await copyToClipboard('a')).toBe(false);
    exec.mockReturnValue(true);
    expect(await copyToClipboard('a')).toBe(true);
    exec.mockImplementation(() => { throw new Error('no'); });
    expect(await copyToClipboard('a')).toBe(false);
  });

  it('the fallback opens no keyboard and gives focus and selection back', async () => {
    document.body.innerHTML = '<input id="i"><p>some text</p>';
    const input = document.getElementById('i')!;
    input.focus();
    let copied = '';
    Object.assign(document, { execCommand: () => {
      const ta = document.activeElement as HTMLTextAreaElement;
      expect(ta.readOnly).toBe(true);
      copied = ta.value.slice(ta.selectionStart, ta.selectionEnd);
      return true;
    } });
    expect(await copyToClipboard('one\ntwo')).toBe(true);
    expect(copied).toBe('one\ntwo');
    expect(document.activeElement).toBe(input);
    expect(document.querySelector('textarea')).toBeNull();
  });
});
