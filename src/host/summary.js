/**
 * Run summary builders for the Feishu group-bot notification (D10/D12, FR-901/902).
 * Pure functions — no I/O — so both the interactive card and the plain-text fallback are easy
 * to unit test. The webhook/secret are handled by `clients/feishu-bot.js`.
 */
import { labelForReasonCode } from './decide.js';

const TRIGGER_LABELS = { auto: '夜间自动', manual: '手动单 bug', rework: '验收返工' };

function esc(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(value, max = 120) {
  const text = esc(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function shortHash(hash) {
  return hash ? String(hash).slice(0, 8) : '';
}

function bugsForRun(run, bugs) {
  return (bugs ?? []).filter((b) => b && (b.runKey === run.runKey || !b.runKey));
}

/**
 * @returns {{card: object, text: string, title: string, tone: 'green'|'orange'|'red'|'blue'}}
 */
export function buildRunSummary({ run, bugs = [], requirement = null, project = null }) {
  const list = bugsForRun(run, bugs);
  const completed = list.filter((b) => b.status === 'completed');
  const notCompleted = list.filter((b) => b.status === 'not_completed' || b.status === 'interrupted');
  const accepted = list.filter((b) => b.acceptanceStatus === 'accepted');
  const workItemId = requirement?.workItemId ?? String(run.requirementId ?? '').replace(/^req-/, '');
  const date = run.date ?? '';
  const gateFailed = run.status === 'gate_failed';
  const title = gateFailed
    ? `Bug医生 ${date} ${workItemId} 门禁未通过`
    : `Bug医生 ${date} ${workItemId} ${run.trigger === 'manual' || run.trigger === 'rework' ? '完成' : '完成'}`;
  let tone = 'green';
  if (gateFailed || (notCompleted.length > 0 && completed.length === 0)) tone = 'red';
  else if (notCompleted.length > 0 || run.mergeSkipped?.length) tone = 'orange';
  if (run.status === 'failed' && tone === 'green') tone = 'red';

  const reasonGroups = new Map();
  for (const bug of notCompleted) {
    const label = labelForReasonCode(bug.reasonCode ?? 'other');
    if (!reasonGroups.has(label)) reasonGroups.set(label, []);
    reasonGroups.get(label).push(bug);
  }

  const lines = [];
  lines.push(`**需求**：#${workItemId} ${esc(requirement?.title ?? run.requirementTitle ?? '')}`.trim());
  if (project?.title) lines.push(`**项目**：${esc(project.title)} · 开发主分支 \`${esc(run.developmentBranch)}\``);
  lines.push(`**轮次**：\`${run.runKey}\` · ${TRIGGER_LABELS[run.trigger] ?? run.trigger} · ${run.status}`);
  lines.push(
    `**结果**：修复 ${completed.length} · 待验收 ${run.counts?.awaitingAcceptance ?? completed.length} · 未完成 ${notCompleted.length} · 跳过 ${run.counts?.skipped ?? run.skippedCount ?? 0} · 已通过 ${run.counts?.accepted ?? accepted.length}`,
  );

  const cardElements = [];
  cardElements.push({ tag: 'div', text: { tag: 'lark_md', content: lines.join('\n') } });

  if (gateFailed && run.gateError) {
    cardElements.push({
      tag: 'div',
      text: {
        tag: 'lark_md',
        content: `**⛔ 门禁拦截**：${esc(run.gateError.title ?? 'Trellis 门禁未通过')}\n${truncate(run.gateError.message, 400)}`,
      },
    });
  }

  if (completed.length) {
    const fixedLines = ['**✅ 已修复**'];
    for (const bug of completed.slice(0, 12)) {
      const mr = bug.mr?.url ? ` · [${esc(bug.mr.label ?? 'MR/PR')}](${bug.mr.url})` : ' · 无 MR 链接';
      fixedLines.push(`- #${bug.bugId} ${truncate(bug.title, 60)}${mr}`);
    }
    if (completed.length > 12) fixedLines.push(`- … 另有 ${completed.length - 12} 条`);
    cardElements.push({ tag: 'div', text: { tag: 'lark_md', content: fixedLines.join('\n') } });
  }

  if (notCompleted.length) {
    const failLines = ['**❌ 未完成（按原因分组）**'];
    for (const [label, group] of reasonGroups) {
      failLines.push(`- ${label} ×${group.length}`);
      for (const bug of group.slice(0, 3)) {
        failLines.push(
          `  - #${bug.bugId} ${truncate(bug.title, 50)}${bug.reason ? ` — ${truncate(bug.reason, 90)}` : ''}`,
        );
      }
    }
    cardElements.push({ tag: 'div', text: { tag: 'lark_md', content: failLines.join('\n') } });
  }

  const tailLines = [];
  tailLines.push(
    `**🧪 本地验收分支**：${run.acceptanceBranch ? `\`${esc(run.acceptanceBranch)}\`（仅本地，不 push）` : '未生成'}`,
  );
  if (run.mergeSkipped?.length)
    tailLines.push(`**⚠️ 未合入验收分支**：${run.mergeSkipped.map((id) => `#${esc(id)}`).join(' ')}`);
  tailLines.push(`**📁 日志目录**：\`${esc(run.logDir)}\``);
  if (run.note) tailLines.push(`**备注**：${truncate(run.note, 240)}`);
  cardElements.push({ tag: 'div', text: { tag: 'lark_md', content: tailLines.join('\n') } });
  cardElements.push({
    tag: 'note',
    elements: [{ tag: 'plain_text', content: '请打开 DSH「Bug 医生」逐个验收；验收不通过会自动带反馈返工。' }],
  });

  const card = {
    config: { wide_screen_mode: true },
    header: {
      template: tone === 'green' ? 'green' : tone === 'red' ? 'red' : tone === 'orange' ? 'orange' : 'blue',
      title: { tag: 'plain_text', content: title },
    },
    elements: cardElements,
  };

  // Plain-text fallback (same facts, no markdown links).
  const textLines = [title];
  for (const line of lines) textLines.push(line.replace(/\*\*/g, ''));
  if (gateFailed && run.gateError)
    textLines.push(`门禁拦截：${esc(run.gateError.title)} — ${truncate(run.gateError.message, 300)}`);
  if (completed.length) {
    textLines.push('已修复：');
    for (const bug of completed.slice(0, 12))
      textLines.push(`- #${bug.bugId} ${truncate(bug.title, 60)} ${bug.mr?.url ?? ''}`.trim());
  }
  if (notCompleted.length) {
    textLines.push('未完成：');
    for (const [label, group] of reasonGroups)
      textLines.push(`- ${label} ×${group.length}：${group.map((b) => `#${b.bugId}`).join(' ')}`);
  }
  textLines.push(`本地验收分支（仅本地）：${run.acceptanceBranch ?? '未生成'}`);
  textLines.push(`日志目录：${run.logDir}`);
  if (run.note) textLines.push(`备注：${truncate(run.note, 240)}`);
  textLines.push('请打开 DSH「Bug 医生」逐个验收。');

  return { card, text: textLines.join('\n'), title, tone };
}

/** Card used by the Settings "发送测试消息" button. */
export function buildTestNotify({ now = new Date(), notifyCard = true } = {}) {
  const at = now instanceof Date ? now : new Date(now);
  const timeText = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(at);
  const title = 'Bug医生 · 测试通知';
  const text = `Bug医生测试通知：通道已于 ${timeText} 打通，之后每轮诊治结束会把摘要发到本群。此消息不影响诊治结果。`;
  const card = {
    config: { wide_screen_mode: true },
    header: { template: 'blue', title: { tag: 'plain_text', content: title } },
    elements: [
      { tag: 'div', text: { tag: 'lark_md', content: `${text}\n\n**发送时间**：${timeText}` } },
      {
        tag: 'note',
        elements: [{ tag: 'plain_text', content: '仅发给设置页配置的群机器人；通知失败不会改变诊治结果。' }],
      },
    ],
  };
  return { card, text, title, kind: notifyCard ? 'card' : 'text' };
}

export { shortHash };
