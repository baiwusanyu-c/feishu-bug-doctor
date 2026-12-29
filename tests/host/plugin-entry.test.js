// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ tick: vi.fn(async () => {}) }));

vi.mock('../../src/host/service.js', () => ({
  BugDoctorService: class {
    constructor() {
      this.config = { tickIntervalMs: 60_000, watchHeartbeatMs: 15_000 };
      this.reportStore = {};
      this.logger = null;
    }

    init() {
      return Promise.resolve();
    }

    tick() {
      return mocks.tick();
    }

    dispose() {}
  },
}));

import { apply, inject } from '../../index.js';

describe('DSH 0.4 host entry', () => {
  it('declares the DSH 0.4 service keys', () => {
    expect(inject).toEqual(['connection', 'credentials', 'std:timer']);
  });

  it('schedules ticks through std:timer and cleans the interval on unload', async () => {
    mocks.tick.mockClear();
    const stop = vi.fn();
    const interval = vi.fn(() => stop);
    const get = vi.fn((name) => (name === 'std:timer' ? { interval } : undefined));
    const disposers = [];
    const ctx = {
      connection: { fetch: { register: vi.fn(() => () => {}) } },
      credentials: {},
      effect: vi.fn((callback) => {
        const disposer = callback();
        if (typeof disposer === 'function') disposers.push(disposer);
      }),
      get,
      inject: vi.fn(),
    };

    apply(ctx, {});

    expect(get).toHaveBeenCalledWith('std:timer');
    expect(get).not.toHaveBeenCalledWith('timer');
    expect(interval).toHaveBeenCalledTimes(1);
    expect(interval.mock.calls[0][1]).toBe(60_000);

    interval.mock.calls[0][0]();
    await Promise.resolve();
    expect(mocks.tick).toHaveBeenCalledTimes(1);

    for (const disposer of disposers) disposer();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
