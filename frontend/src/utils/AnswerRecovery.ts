/**
 * The connection closed before the answer ended. The server keeps generating
 * and saves the answer, so the page can wait for it instead of failing.
 */
export class ConnectionLostError extends Error {
  constructor() {
    super('The connection closed before the answer ended.');
    this.name = 'ConnectionLostError';
  }
}

// The longest answers take about two minutes (16K output tokens), and a
// WebSocket handler may run up to its 15-minute timeout; five minutes of
// waiting covers the answers seen so far without polling for long.
const FIRST_DELAY_MS = 2_000;
const MAX_DELAY_MS = 15_000;
const TOTAL_WAIT_MS = 5 * 60_000;

/** Waits between checks, growing up to a cap, within the total wait. */
export const recoveryDelays = (
  first = FIRST_DELAY_MS,
  max = MAX_DELAY_MS,
  total = TOTAL_WAIT_MS
): number[] => {
  const delays: number[] = [];
  let delay = first;
  for (let waited = 0; waited + delay <= total; waited += delay) {
    delays.push(delay);
    delay = Math.min(Math.round(delay * 1.5), max);
  }
  return delays;
};

/**
 * Check for the saved answer after each delay.
 *
 * @returns The saved conversation, or undefined if it did not come in time.
 */
export const waitForSavedAnswer = async <T>(
  fetch: () => Promise<T | undefined>,
  isSaved: (conversation: T) => boolean,
  {
    delays = recoveryDelays(),
    sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  }: { delays?: number[]; sleep?: (ms: number) => Promise<void> } = {}
): Promise<T | undefined> => {
  for (const delay of delays) {
    await sleep(delay);
    try {
      const conversation = await fetch();
      if (conversation !== undefined && isSaved(conversation)) {
        return conversation;
      }
    } catch {
      // Not saved yet (a new conversation is 404 until the answer ends), or
      // offline for a moment: check again.
    }
  }
  return undefined;
};
