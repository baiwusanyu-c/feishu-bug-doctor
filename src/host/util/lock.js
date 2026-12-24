/**
 * Minimal async serialisation helpers (no dependencies).
 */

/** A tail-chained queue: tasks run strictly one after another; a failed task does not stall the queue. */
export function createSerialQueue() {
  let tail = Promise.resolve();
  /**
   * @template T
   * @param {() => Promise<T> | T} task
   * @returns {Promise<T>}
   */
  return function enqueue(task) {
    const run = tail.then(task, task);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

/** Retry an async action a fixed number of times. `attempts` includes the first try. */
export async function retryAsync(fn, { attempts = 3, delayMs = 0, onRetry } = {}) {
  let lastError;
  const total = Math.max(1, attempts);
  for (let i = 0; i < total; i += 1) {
    try {
      return await fn(i);
    } catch (error) {
      lastError = error;
      if (i < total - 1) {
        if (typeof onRetry === 'function') {
          try {
            onRetry(error, i + 1);
          } catch {
            /* best effort */
          }
        }
        if (delayMs > 0) await sleep(delayMs);
      }
    }
  }
  throw lastError;
}

/** A trivial mutex for a critical section. */
export function createMutex() {
  let tail = Promise.resolve();
  return function runExclusive(task) {
    const run = tail.then(task, task);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}
