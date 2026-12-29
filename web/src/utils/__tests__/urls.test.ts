import { describe, expect, it } from 'vitest';
import { extractUrls, linkLabels, uniqueUrls } from '../urls';

describe('link list', () => {
  it('takes both halves of a link shown as itself', () => {
    expect(extractUrls('[https://a.example.test/x](https://a.example.test/x)')).toEqual(['https://a.example.test/x', 'https://a.example.test/x']);
  });

  it('a line in a file is no link, a host and port is', () => {
    expect(extractUrls('src/utils/foo.ts:42 foo.test.tsx:7:1 box.example.test:8080/x')).toEqual(['box.example.test:8080/x']);
  });

  it('drops repeats and the link already offered', () => {
    expect(uniqueUrls(['https://a.example.test', 'https://a.example.test/', 'https://b.example.test/x', 'localhost:3000'], ['http://localhost:3000']))
      .toEqual(['https://a.example.test', 'https://b.example.test/x']);
  });

  it('shows enough to tell links on one site apart', () => {
    expect(linkLabels(['https://www.a.example.test/', 'https://a.example.test/one'])).toEqual(['a.example.test', 'a.example.test/one']);
    const long = (id: string) => `https://site.example.test/projects/${id}/settings/members/invitations/pending`;
    for (const urls of [
      [long('alpha'), long('bravo')],
      ['http://a.example.test/x', 'https://a.example.test/x'],
      [`https://a.example.test/${'x'.repeat(80)}1${'y'.repeat(80)}`, `https://a.example.test/${'x'.repeat(80)}2${'y'.repeat(80)}`],
    ]) {
      const labels = linkLabels(urls);
      expect(new Set(labels).size).toBe(urls.length);
      expect(Math.max(...labels.map((l) => l.length))).toBeLessThanOrEqual(44);
    }
    expect(linkLabels([long('alpha'), long('bravo')])[1]).toContain('bravo');
  });
});
