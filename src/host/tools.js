/**
 * Optional DSH tool registration (`doctor_report`, `doctor_status`).
 *
 * `ctx.tools.register` exists on DSH 0.3.0-rc.4 (verified via cordis_inspect). Registration is
 * best-effort: the plugin stays fully functional without it (the prompt falls back to putting
 * the report in the final text and the runner always cross-checks git).
 */
import { buildDoctorReportTool, buildDoctorStatusTool } from './report.js';

/**
 * @param {object} scope  a Cordis context (the plugin ctx or an injected child ctx)
 * @param {import('./service.js').BugDoctorService} service
 * @returns {{registered: string[]}}
 */
export function registerDoctorTools(scope, service) {
  const tools = scope?.tools ?? (typeof scope?.get === 'function' ? scope.get('tools') : undefined);
  if (!tools || typeof tools.register !== 'function') return { registered: [] };
  const registered = [];
  const registerOne = (tool) => {
    try {
      const dispose = tools.register(tool);
      if (typeof scope.effect === 'function') {
        scope.effect(
          () => () => {
            try {
              dispose?.();
            } catch {
              /* already disposed */
            }
          },
          `feishu-bug-doctor: ${tool.name} tool`,
        );
      }
      registered.push(tool.name);
    } catch {
      /* a conflicting tool name must not break the plugin */
    }
  };
  registerOne(buildDoctorReportTool({ reportStore: service.reportStore }));
  registerOne(buildDoctorStatusTool({ service }));
  return { registered };
}
