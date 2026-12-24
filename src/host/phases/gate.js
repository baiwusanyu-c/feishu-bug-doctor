/**
 * Stage 0 — project-level Trellis gate (FR-600 / D5).
 * A failing gate fails the whole run; every bug the run intended to fix is written as
 * not-completed with reason_code `trellis_missing`.
 */
export function buildGateError(result) {
  if (result?.ok) return null;
  const missing = Array.isArray(result?.missing) ? result.missing : [];
  const warnings = Array.isArray(result?.warnings) ? result.warnings : [];
  const parts = [...missing, ...warnings].filter(Boolean);
  return {
    code: 'trellis_missing',
    title: 'Trellis 门禁未通过',
    message: parts.length ? parts.join('；') : 'Trellis 门禁未通过（.trellis / 技能视图 / task.py / CLI 检查失败）',
    logPath: null,
  };
}

/**
 * @param {{trellis: object, project: object}} input
 * @returns {Promise<{ok:boolean, gateError: object|null, warnings: string[], detail: object|null}>}
 */
export async function runGate({ trellis, project }) {
  if (!trellis || typeof trellis.gate !== 'function') {
    const gateError = {
      code: 'trellis_missing',
      title: 'Trellis 门禁未通过',
      message: '未安装 Trellis 门禁探针（内部错误）',
      logPath: null,
    };
    return { ok: false, gateError, warnings: [], detail: null };
  }
  let result;
  try {
    result = await trellis.gate(project.path);
  } catch (error) {
    return {
      ok: false,
      gateError: {
        code: 'trellis_missing',
        title: 'Trellis 门禁未通过',
        message: `门禁检查异常：${error instanceof Error ? error.message : String(error)}`,
        logPath: null,
      },
      warnings: [],
      detail: null,
    };
  }
  if (result?.ok) return { ok: true, gateError: null, warnings: result.warnings ?? [], detail: result };
  return { ok: false, gateError: buildGateError(result), warnings: result?.warnings ?? [], detail: result };
}
