import { describe, expect, it } from 'vitest';
import {
  citedSourceIds,
  endsInsideLiteral,
  isCitedSource,
  replaceCitations,
  withoutCitations,
} from '../CitationUtils';

const any = () => true;

describe('citations', () => {
  it('numbers the citations outside code', () => {
    const text = 'Fact [^a@1] and more [^b@2], again [^a@1].';
    const ids = citedSourceIds(text, any);
    expect(ids).toEqual(['a@1', 'b@2']);
    expect(
      replaceCitations(text, any, (id) => `[^${ids.indexOf(id) + 1}]`)
    ).toBe('Fact [^1] and more [^2], again [^1].');
  });

  it('leaves character classes in code and math alone', () => {
    const text = [
      'Use `[^,]` here [^s@1].',
      '```python',
      're.sub(r"[^a-z0-9]", "", s)',
      '```',
      '$$ x^{[^n]} $$',
    ].join('\n');
    expect(citedSourceIds(text, any)).toEqual(['s@1']);
    expect(withoutCitations(text, any)).toBe(text.replace('[^s@1]', ''));
  });

  it('keeps [^...] that names no related document', () => {
    const isSource = isCitedSource([{ sourceId: 'm1@t1@0' }], 'm1');
    const text = 'Cited [^t1@0], not [^a-z] in prose.';
    expect(citedSourceIds(text, isSource)).toEqual(['t1@0']);
    expect(withoutCitations(text, isSource)).toBe(
      'Cited , not [^a-z] in prose.'
    );
  });
});

describe('endsInsideLiteral', () => {
  it('is true at the end of code or math, also once closed', () => {
    expect(endsInsideLiteral('text\n\n```py\nx = 1\n```')).toBe(true);
    expect(endsInsideLiteral('text\n\n```py\nx = 1')).toBe(true);
    expect(endsInsideLiteral('see `code`')).toBe(true);
    expect(endsInsideLiteral('$$\nx^2\n$$\n')).toBe(true);
  });

  it('is false after text', () => {
    expect(endsInsideLiteral('```py\nx\n```\n\nDone.')).toBe(false);
    expect(endsInsideLiteral('Plain text')).toBe(false);
  });
});
