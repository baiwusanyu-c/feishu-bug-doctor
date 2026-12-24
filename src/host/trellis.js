/**
 * Trellis gate / probe (FR-600, D5).
 *
 * Required for a run to pass the gate:
 *   - `<project>/.trellis/` directory exists
 *   - a generated `trellis-start` skill view is visible (`.dsh/skills/trellis-start` on this
 *     machine, or `.trellis/skills/trellis-start` / `.agents` / `.claude` views)
 *   - `.trellis/scripts/task.py --help` runs with python
 *   - `trellis --version` resolves (CLI installed)
 *
 * Version != 0.6.17 is a warning only. Missing `trellis-finish-work` is a warning (the gate's
 * hard requirements are the ones listed above, per FR-600 / the Host brief).
 *
 * Windows note: npm installs `trellis` as a `.cmd`/`.ps1` shim; child_process.execFile cannot
 * start those without a shell, so after trying `trellis` directly we resolve the Node entry
 * (`@mindfoldhq/trellis/bin/trellis.js`) and execute it with node — still array args, no shell.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';

const defaultExecFile = promisify(execFile);

export class TrellisProbe {
  constructor({
    execFileImpl = defaultExecFile,
    expectedVersion = '0.6.17',
    trellisExecutable = 'trellis',
    pythonExecutable = 'python',
    timeoutMs = 15_000,
    logger = null,
  } = {}) {
    this.exec = execFileImpl;
    this.expectedVersion = expectedVersion;
    this.trellisExecutable = trellisExecutable || 'trellis';
    this.pythonExecutable = pythonExecutable || 'python';
    this.timeoutMs = timeoutMs;
    this.logger = logger;
  }

  async _tryExec(file, args, { cwd, timeoutMs } = {}) {
    try {
      const result = await this.exec(file, args, {
        ...(cwd ? { cwd } : {}),
        windowsHide: true,
        timeout: timeoutMs ?? this.timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        encoding: 'utf8',
      });
      return { ok: true, stdout: String(result?.stdout ?? ''), stderr: String(result?.stderr ?? '') };
    } catch (error) {
      return {
        ok: false,
        stdout: String(error?.stdout ?? ''),
        stderr: String(error?.stderr ?? error?.message ?? ''),
        code: error?.code,
      };
    }
  }

  async _exists(target) {
    try {
      await fs.access(target);
      return true;
    } catch {
      return false;
    }
  }

  async _isDir(target) {
    try {
      const stat = await fs.stat(target);
      return stat.isDirectory();
    } catch {
      return false;
    }
  }

  _trellisVersionCandidates() {
    const attempts = [{ file: this.trellisExecutable, args: ['--version'] }];
    if (process.platform === 'win32') {
      const scripts = new Set();
      const appData = process.env.APPDATA;
      if (appData)
        scripts.add(path.join(appData, 'npm', 'node_modules', '@mindfoldhq', 'trellis', 'bin', 'trellis.js'));
      try {
        for (const line of String(process.env.PATH ?? '').split(path.delimiter)) {
          if (!line) continue;
          const candidate = path.join(line, 'node_modules', '@mindfoldhq', 'trellis', 'bin', 'trellis.js');
          if (fsSync.existsSync(candidate)) scripts.add(candidate);
        }
      } catch {
        /* ignore */
      }
      for (const script of scripts) {
        if (!fsSync.existsSync(script)) continue;
        attempts.push({ file: process.execPath, args: [script, '--version'] });
        attempts.push({ file: 'node', args: [script, '--version'] });
      }
    }
    return attempts;
  }

  async _runTrellisVersion() {
    for (const attempt of this._trellisVersionCandidates()) {
      const res = await this._tryExec(attempt.file, attempt.args, { timeoutMs: 20_000 });
      if (res.ok) return res;
    }
    return null;
  }

  async _checkTaskScript(projectPath) {
    const taskScript = path.join(projectPath, '.trellis', 'scripts', 'task.py');
    if (!(await this._exists(taskScript))) return { ok: false, reason: '未找到 .trellis/scripts/task.py' };
    const candidates = [...new Set([this.pythonExecutable, 'python', 'python3', 'py'].filter(Boolean))];
    let lastReason = '';
    for (const python of candidates) {
      const res = await this._tryExec(python, [taskScript, '--help'], { cwd: projectPath, timeoutMs: 25_000 });
      if (res.ok) return { ok: true, reason: '' };
      lastReason =
        String(res.stderr || res.stdout || '')
          .trim()
          .split('\n')
          .slice(-1)[0] ?? '';
    }
    return {
      ok: false,
      reason: `python ./.trellis/scripts/task.py --help 运行失败${lastReason ? `：${lastReason.slice(0, 160)}` : ''}`,
    };
  }

  /**
   * Full Trellis gate check. Never throws for a missing project / missing tooling.
   * @returns {Promise<{ok:boolean, version:string|null, versionMatches:boolean, warnings:string[], missing:string[], checks:object}>}
   */
  async probe(projectPath) {
    const root = path.resolve(String(projectPath ?? ''));
    const checks = {
      trellisDir: await this._isDir(path.join(root, '.trellis')),
      startSkill: false,
      finishSkill: false,
      taskHelp: false,
      cli: false,
    };
    const startCandidates = [
      '.dsh/skills/trellis-start',
      '.trellis/skills/trellis-start',
      '.agents/skills/trellis-start',
      '.claude/skills/trellis-start',
    ];
    const finishCandidates = [
      '.dsh/skills/trellis-finish-work',
      '.trellis/skills/trellis-finish-work',
      '.agents/skills/trellis-finish-work',
      '.claude/skills/trellis-finish-work',
    ];
    for (const rel of startCandidates) {
      if (await this._exists(path.join(root, rel))) {
        checks.startSkill = true;
        break;
      }
    }
    for (const rel of finishCandidates) {
      if (await this._exists(path.join(root, rel))) {
        checks.finishSkill = true;
        break;
      }
    }
    const task = await this._checkTaskScript(root);
    checks.taskHelp = task.ok;

    const missing = [];
    const warnings = [];
    if (!checks.trellisDir) missing.push('未找到 .trellis/ 目录（Trellis 尚未初始化）');
    if (!checks.startSkill)
      missing.push('未找到 trellis-start 技能视图（.dsh/skills/trellis-start 或 .trellis/skills/trellis-start）');
    if (!checks.taskHelp) missing.push(task.reason || '.trellis/scripts/task.py --help 不可运行');
    if (!checks.finishSkill) warnings.push('未找到 trellis-finish-work 技能视图（不拦截，但修复会话可能无法完成归档）');

    let version = null;
    const versionRes = await this._runTrellisVersion();
    if (versionRes) {
      checks.cli = true;
      const m = /(\d+\.\d+\.\d+)/.exec(`${versionRes.stdout}\n${versionRes.stderr}`);
      version = m ? m[1] : null;
      if (!version) warnings.push('trellis --version 输出中未识别到版本号（仅警告）');
      else if (version !== this.expectedVersion) {
        warnings.push(`Trellis CLI 版本为 ${version}，期望 ${this.expectedVersion}（仅警告，不拦截）`);
      }
    } else {
      missing.push('trellis CLI 不可用（trellis --version 执行失败）');
    }

    return {
      ok: missing.length === 0,
      version,
      versionMatches: version === this.expectedVersion,
      warnings,
      missing,
      checks,
    };
  }

  /** Alias used by the runner's gate phase. */
  async gate(projectPath) {
    return this.probe(projectPath);
  }
}

export function createTrellisProbe(options = {}) {
  return new TrellisProbe(options);
}
