import { describe, expect, it } from 'vitest';
import { isModelActive, resolveModelId } from '../ModelSelection';

const OFFERED = ['claude-v5.5-opus', 'claude-v5.5-sonnet', 'gpt-6.2-sol'];

describe('resolveModelId', () => {
  it('takes the first candidate that is offered', () => {
    expect(
      resolveModelId(OFFERED, [
        null,
        'claude-v3-opus',
        'gpt-6.2-sol',
        'claude-v5.5-sonnet',
      ])
    ).toBe('gpt-6.2-sol');
  });

  it('falls back to the first offered model', () => {
    expect(resolveModelId(OFFERED, [undefined, 'claude-v3-opus'])).toBe(
      'claude-v5.5-opus'
    );
  });

  it('has no model before the models arrive', () => {
    expect(resolveModelId([], ['claude-v5.5-opus'])).toBeUndefined();
  });
});

describe('isModelActive', () => {
  it('offers models that the bot does not list', () => {
    expect(isModelActive(undefined, 'gpt-6.2-sol')).toBe(true);
    expect(isModelActive({}, 'gpt-6.2-sol')).toBe(true);
    expect(isModelActive({ gpt62Sol: false }, 'gpt-6.2-sol')).toBe(false);
    expect(isModelActive({ gpt62Sol: true }, 'gpt-6.2-sol')).toBe(true);
  });
});
