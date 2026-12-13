import { describe, expect, it } from 'vitest';
import { recoveryDelays, waitForSavedAnswer } from '../AnswerRecovery';

describe('recoveryDelays', () => {
  it('grows to the cap within the total wait', () => {
    const delays = recoveryDelays(2_000, 15_000, 60_000);
    expect(delays.slice(0, 3)).toEqual([2_000, 3_000, 4_500]);
    expect(Math.max(...delays)).toBe(15_000);
    expect(delays.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(60_000);
  });
});

describe('waitForSavedAnswer', () => {
  const noSleep = () => Promise.resolve();

  it('returns the conversation once the answer is saved', async () => {
    const replies = [undefined, { last: 'old' }, { last: 'new' }];
    const slept: number[] = [];
    const saved = await waitForSavedAnswer(
      async () => replies.shift(),
      (c) => c.last === 'new',
      { delays: [1, 2, 3, 4], sleep: async (ms) => void slept.push(ms) }
    );
    expect(saved).toEqual({ last: 'new' });
    expect(slept).toEqual([1, 2, 3]);
  });

  it('keeps checking after a failed request', async () => {
    let calls = 0;
    const saved = await waitForSavedAnswer(
      async () => {
        calls += 1;
        if (calls === 1) {
          throw new Error('404');
        }
        return { ok: true };
      },
      (c) => c.ok,
      { delays: [1, 1], sleep: noSleep }
    );
    expect(saved).toEqual({ ok: true });
  });

  it('gives up after the last delay', async () => {
    const saved = await waitForSavedAnswer(
      async () => ({ last: 'old' }),
      (c) => c.last === 'new',
      { delays: [1, 1, 1], sleep: noSleep }
    );
    expect(saved).toBeUndefined();
  });

  it('stops at once when the session is no longer valid', async () => {
    let calls = 0;
    const saved = await waitForSavedAnswer(
      async () => {
        calls += 1;
        throw Object.assign(new Error('401'), { response: { status: 401 } });
      },
      () => true,
      { delays: [1, 1, 1], sleep: noSleep }
    );
    expect(saved).toBeUndefined();
    expect(calls).toBe(1);
  });
});
