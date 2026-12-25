/**
 * Built-in scheduler (FR-501/502).
 *
 * `tick()` is called by the Host every 60s. For each enabled trigger:
 *   - no/expired nextFire => recompute
 *   - now >= nextFire => catch up ONLY the most recent missed occurrence (bounded by nextFire),
 *     consume it idempotently (consumedOccurrences[triggerId] ring), advance nextFire to the
 *     next occurrence after `now`, set lastRunAt, then call runner.startAutoRun.
 * Duplicate occurrences are skipped via consumedOccurrences. A later occurrence on the same
 * day is a new sweep: it still pulls the latest defect list and starts a new run
 * (`<workItemId>@<date>#auto-<n>` when the plain date key is already taken).
 */
import { catchUpOccurrence, nextFire as computeNextFire, formatLocalDate } from './util/rrule-lite.js';

export class Scheduler {
  constructor({ registry, runner, now = () => new Date(), timezone = 'Asia/Shanghai', logger = null } = {}) {
    this.registry = registry;
    this.runner = runner;
    this.now = now;
    this.timezone = timezone;
    this.logger = logger;
    this._ticking = false;
    this.lastTickAt = null;
    this.lastErrors = [];
  }

  _now() {
    const value = this.now();
    return value instanceof Date ? value : new Date(value);
  }

  /**
   * Run one scheduler pass. Never throws for a single bad trigger; errors are collected.
   * @returns {Promise<{evaluated:number, fired:Array<{triggerId:string, reqId:string, runKey:string|null, occurrence:string}>, errors:Array<{triggerId:string, message:string}>}>}
   */
  async tick() {
    if (this._ticking) return { evaluated: 0, fired: [], errors: [], skipped: true };
    this._ticking = true;
    const fired = [];
    const errors = [];
    let evaluated = 0;
    try {
      const at = this._now();
      this.lastTickAt = at.toISOString();
      const triggers = [...this.registry.state.triggers];
      for (const snapshot of triggers) {
        if (!snapshot.enabled) continue;
        evaluated += 1;
        try {
          const trigger = this.registry.state.triggers.find((t) => t.id === snapshot.id);
          if (!trigger || !trigger.enabled) continue;
          if (!trigger.nextFire) {
            const next = computeNextFire(trigger, at);
            await this._mutateTrigger(trigger.id, (t) => {
              t.nextFire = next;
            });
            continue;
          }
          const fireAt = new Date(trigger.nextFire);
          if (Number.isNaN(fireAt.getTime())) {
            const next = computeNextFire(trigger, at);
            await this._mutateTrigger(trigger.id, (t) => {
              t.nextFire = next;
            });
            continue;
          }
          if (fireAt.getTime() > at.getTime()) continue;

          const caught = catchUpOccurrence(trigger, at);
          if (!caught) {
            // Nothing due (e.g. UNTIL passed): clear nextFire.
            await this._mutateTrigger(trigger.id, (t) => {
              t.nextFire = null;
            });
            continue;
          }
          const occurrence = caught.occurrence;
          const occurrenceKey = `${trigger.id}@${occurrence.toISOString()}`;
          const consumed = this.registry.state.consumedOccurrences?.[trigger.id] ?? [];
          if (consumed.includes(occurrenceKey)) {
            await this._mutateTrigger(trigger.id, (t) => {
              t.nextFire = caught.nextFire;
            });
            continue;
          }
          const req = this.registry.state.requirements.find((r) => r.id === trigger.reqId);
          const timezone = trigger.timezone || this.timezone || 'Asia/Shanghai';
          const date = formatLocalDate(occurrence, timezone);
          let runKey = req ? `${req.workItemId}@${date}` : null;

          // Consume the occurrence BEFORE starting the run: a crash after this point must not
          // replay the same occurrence. Occurrence-level dedupe is the only gate here: an
          // earlier same-day run must not swallow a later occurrence (its defect list may have
          // changed in the meantime).
          await this._mutateTrigger(trigger.id, (t) => {
            t.nextFire = caught.nextFire;
            t.lastRunAt = occurrence.toISOString();
            const list = this.registry.state.consumedOccurrences?.[t.id] ?? [];
            this.registry.state.consumedOccurrences = {
              ...(this.registry.state.consumedOccurrences ?? {}),
              [t.id]: [...list, occurrenceKey].slice(-50),
            };
          });

          if (!req) continue;
          if (this.runner && typeof this.runner.startAutoRun === 'function') {
            const started = await this.runner.startAutoRun({
              reqId: req.id,
              triggerId: trigger.id,
              occurrenceAt: occurrence.toISOString(),
              date,
            });
            if (started && typeof started.runKey === 'string' && started.runKey) runKey = started.runKey;
          }
          fired.push({ triggerId: trigger.id, reqId: req.id, runKey, occurrence: occurrence.toISOString() });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          errors.push({ triggerId: snapshot.id, message });
          if (this.logger && typeof this.logger.warn === 'function')
            this.logger.warn(`[feishu-bug-doctor] trigger ${snapshot.id} tick failed: ${message}`);
        }
      }
    } finally {
      this._ticking = false;
      this.lastErrors = errors;
    }
    return { evaluated, fired, errors };
  }

  async _mutateTrigger(triggerId, mutator) {
    await this.registry.mutate((state) => {
      const trigger = state.triggers.find((t) => t.id === triggerId);
      if (!trigger) return;
      mutator(trigger);
    });
  }
}

export function createScheduler(options) {
  return new Scheduler(options);
}
