// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  FEEDBACK_ATTACHMENT_LIMITS,
  attachmentPathFor,
  normalizeFeedbackAttachments,
  resolveStoredAttachments,
  sanitizeAttachmentName,
  saveFeedbackAttachments,
  storedAttachmentMetadata,
} from '../../src/host/feedback-attachments.js';
import { buildLogDoc } from '../../src/host/docbuilder.js';
import { DshFixSessionDriver } from '../../src/host/phases/fix-session.js';
import { createTestHost, makeDefect, makeTempDir, waitUntil } from './helpers.js';

function makeAttachment(overrides = {}) {
  const { data: rawData, dataBase64, ...rest } = overrides;
  const data = rawData ?? 'attachment-bytes';
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
  return {
    name: 'shot.png',
    mediaType: 'image/png',
    kind: 'image',
    size: buffer.length,
    dataBase64: dataBase64 ?? buffer.toString('base64'),
    ...rest,
  };
}

async function hostWithFixedBug(bugId = '9301') {
  const h = await createTestHost();
  h.feishu.defects = [makeDefect(bugId)];
  await h.service.refreshPending(h.requirement.id);
  const bugKey = `${h.project.id}:${bugId}`;
  await h.service.startManualFix(bugKey);
  await h.service.runner.waitForIdle();
  return { h, bugKey };
}

describe('feedback-attachments — 校验、清洗与落盘', () => {
  it('sanitizeAttachmentName 去掉路径与非法字符，阻止路径穿越', () => {
    expect(sanitizeAttachmentName('..\\..\\evil.png')).toBe('evil.png');
    expect(sanitizeAttachmentName('/tmp/../a/shot 1.png')).toBe('shot 1.png');
    expect(sanitizeAttachmentName('a<b>c:d|e?f*.txt')).toBe('a_b_c_d_e_f_.txt');
    expect(sanitizeAttachmentName('..')).toBe('attachment');
    const long = sanitizeAttachmentName(`${'a'.repeat(300)}.png`);
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith('.png')).toBe(true);
  });

  it('normalizeFeedbackAttachments 兼容纯 base64 与 data URL，并按类型/扩展名校正 kind', () => {
    const png = Buffer.from('png').toString('base64');
    const [image] = normalizeFeedbackAttachments([
      { name: 'shot.png', mediaType: '', kind: 'file', size: 999, dataBase64: `data:image/png;base64,${png}` },
    ]);
    expect(image).toMatchObject({ name: 'shot.png', mediaType: 'image/png', kind: 'image', size: 3 });
    expect(image.data.toString()).toBe('png');

    const raw = Buffer.from('log').toString('base64');
    const [text] = normalizeFeedbackAttachments([
      { name: 'console.txt', mediaType: 'text/plain', kind: 'image', size: 3, dataBase64: raw },
    ]);
    expect(text).toMatchObject({ name: 'console.txt', mediaType: 'text/plain', kind: 'file', size: 3 });
  });

  it('校验数量与大小上限，并允许通过 limits 覆盖阈值', () => {
    expect(FEEDBACK_ATTACHMENT_LIMITS).toEqual({
      maxCount: 8,
      maxFileBytes: 25 * 1024 * 1024,
      maxTotalBytes: 50 * 1024 * 1024,
    });
    const one = makeAttachment({ data: 'x' });
    expect(() => normalizeFeedbackAttachments(Array.from({ length: 9 }, () => one))).toThrowError(/最多上传 8 个/);
    expect(() => normalizeFeedbackAttachments('nope')).toThrowError(/必须是数组/);
    expect(() =>
      normalizeFeedbackAttachments([{ name: 'empty.png', mediaType: 'image/png', kind: 'image', dataBase64: '' }]),
    ).toThrowError(/缺少内容/);
    expect(() =>
      normalizeFeedbackAttachments(
        [makeAttachment({ name: 'big.bin', mediaType: 'application/octet-stream', kind: 'file', data: '12345' })],
        { limits: { maxFileBytes: 4, maxTotalBytes: 100 } },
      ),
    ).toThrowError(/超过单文件 4 B 上限/);
    expect(() =>
      normalizeFeedbackAttachments(
        [
          makeAttachment({ data: '123' }),
          makeAttachment({ name: 'b.txt', mediaType: 'text/plain', kind: 'file', data: '456' }),
        ],
        { limits: { maxFileBytes: 100, maxTotalBytes: 5 } },
      ),
    ).toThrowError(/总大小 6 B（6 字节），超过单次 5 B 上限/);
  });

  it('saveFeedbackAttachments 写入 <dataDir>/feedback/<bugId>/<随机id>__<清洗文件名>，元数据不含路径和 base64', async () => {
    const dataDir = await makeTempDir('fbd-att-data-');
    const saved = await saveFeedbackAttachments({
      dataDir,
      bugId: '9301',
      attachments: [
        makeAttachment({ name: '..\\..\\截图 1.png', data: 'png-bytes' }),
        makeAttachment({ name: 'console.log', mediaType: 'text/plain', kind: 'file', data: 'log' }),
      ],
    });
    expect(saved.attachments).toHaveLength(2);
    expect(saved.metadata).toEqual([
      { id: expect.any(String), name: '截图 1.png', mediaType: 'image/png', kind: 'image', size: 9 },
      { id: expect.any(String), name: 'console.log', mediaType: 'text/plain', kind: 'file', size: 3 },
    ]);
    const dir = path.join(dataDir, 'feedback', '9301');
    for (let i = 0; i < saved.attachments.length; i += 1) {
      const item = saved.attachments[i];
      expect(path.dirname(item.path)).toBe(dir);
      expect(path.basename(item.path)).toBe(`${item.id}__${saved.metadata[i].name}`);
      expect(path.resolve(item.path).startsWith(`${path.resolve(dir)}${path.sep}`)).toBe(true);
    }
    expect(await fs.readFile(saved.attachments[0].path, 'utf8')).toBe('png-bytes');
    expect(JSON.stringify(saved.metadata)).not.toContain(dataDir);
    expect(JSON.stringify(saved.metadata)).not.toContain(Buffer.from('png-bytes').toString('base64'));

    // deterministic restore + missing detection
    expect(attachmentPathFor({ dataDir, bugId: '9301', attachment: saved.metadata[0] })).toBe(
      saved.attachments[0].path,
    );
    const resolved = resolveStoredAttachments({ dataDir, bugId: '9301', attachments: saved.metadata });
    expect(resolved.missing).toEqual([]);
    expect(resolved.existing.map((a) => a.path)).toEqual(saved.attachments.map((a) => a.path));
    await fs.unlink(saved.attachments[0].path);
    const afterDelete = resolveStoredAttachments({ dataDir, bugId: '9301', attachments: saved.metadata });
    expect(afterDelete.existing.map((a) => a.name)).toEqual(['console.log']);
    expect(afterDelete.missing.map((a) => a.name)).toEqual(['截图 1.png']);
  });

  it('storedAttachmentMetadata 只保留快照字段，docbuilder 持久化 snake_case 也不带路径/base64', () => {
    const acceptance = { id: 'a1', name: 'shot.png', mediaType: 'image/png', kind: 'image', size: 10 };
    const supplement = { id: 'a2', name: 'log.txt', mediaType: 'text/plain', kind: 'file', size: 4 };
    expect(
      storedAttachmentMetadata([{ ...acceptance, path: '/abs/secret.png', dataBase64: 'c2VjcmV0' }, null]),
    ).toEqual([acceptance]);
    const doc = buildLogDoc({
      bug: {
        bugId: '9301',
        acceptanceAttachments: [{ ...acceptance, path: '/abs/secret.png', dataBase64: 'c2VjcmV0' }],
        supplementAttachments: [supplement],
      },
      requirement: { workItemId: '712374811' },
      project: { path: 'D:/demo' },
      now: new Date('2026-12-30T00:00:00.000Z'),
    });
    expect(doc.acceptance_attachments).toEqual([acceptance]);
    expect(doc.supplement_attachments).toEqual([supplement]);
    expect(JSON.stringify(doc)).not.toContain('/abs/secret.png');
    expect(JSON.stringify(doc)).not.toContain('c2VjcmV0');
  });
});

describe('BugDoctorService — reject/addSupplement 反馈附件', () => {
  it('reject 允许纯附件：落盘、快照元数据可见、提示词含清单，完成后清理 acceptanceAttachments', async () => {
    const { h, bugKey } = await hostWithFixedBug('9301');
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    h.driver.state.blocker = async () => {
      await gate;
    };
    const attachment = makeAttachment({
      name: 'screenshot.png',
      mediaType: 'image/png',
      kind: 'image',
      data: 'png-bytes',
    });
    const rejected = await h.service.reject(bugKey, '', undefined, [attachment]);

    expect(rejected.acceptanceStatus).toBe('rejected');
    expect(rejected.acceptanceFeedback).toBeNull();
    expect(rejected.acceptanceAttachments).toEqual([
      { id: expect.any(String), name: 'screenshot.png', mediaType: 'image/png', kind: 'image', size: 9 },
    ]);
    const meta = rejected.acceptanceAttachments[0];
    const expectedPath = path.join(h.dataDir, 'feedback', '9301', `${meta.id}__screenshot.png`);
    expect(await fs.readFile(expectedPath, 'utf8')).toBe('png-bytes');

    const snapBug = h.service.getSnapshot().bugs.find((b) => b.bugKey === bugKey);
    expect(snapBug.acceptanceAttachments).toEqual(rejected.acceptanceAttachments);
    expect(JSON.stringify(snapBug)).not.toContain('png-bytes');
    expect(JSON.stringify(snapBug)).not.toContain(h.dataDir);
    expect(JSON.stringify(rejected)).not.toContain(h.dataDir);
    expect(JSON.stringify(rejected)).not.toContain(Buffer.from('png-bytes').toString('base64'));

    await waitUntil(() => h.driver.state.calls.length === 2);
    const reworkCall = h.driver.state.calls.at(-1);
    expect(reworkCall.mode).toBe('rework');
    expect(reworkCall.attachments).toEqual([
      { id: meta.id, name: 'screenshot.png', mediaType: 'image/png', kind: 'image', size: 9, path: expectedPath },
    ]);
    expect(reworkCall.prompt).toContain('## 验收反馈附件');
    expect(reworkCall.prompt).toContain('详见下方「验收反馈附件」');
    expect(reworkCall.prompt).not.toContain('未提供说明');
    expect(reworkCall.prompt).toContain('screenshot.png');
    expect(reworkCall.prompt).toContain('image/png');
    expect(reworkCall.prompt).toContain('9 B');

    const log = await h.service.logstore.findLatest(h.repoDir, '9301');
    expect(log.doc.acceptance_attachments).toEqual(rejected.acceptanceAttachments);
    expect(log.doc.acceptance_feedback).toBeNull();
    expect(JSON.stringify(log.doc)).not.toContain(h.dataDir);

    release();
    await h.service.runner.waitForIdle();
    const done = await h.service.getBug(bugKey);
    expect(done.status).toBe('completed');
    expect(done.acceptanceAttachments).toEqual([]);
    expect(done.acceptanceFeedback).toBeNull();
  });

  it('reject 文本+附件：data URL 媒体类型、kind 校正，prompt 同时含文字与附件清单', async () => {
    const { h, bugKey } = await hostWithFixedBug('9302');
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    h.driver.state.blocker = async () => {
      await gate;
    };
    const urlAttachment = {
      name: '截图.png',
      mediaType: '',
      kind: 'file',
      size: 3,
      dataBase64: `data:image/png;base64,${Buffer.from('img').toString('base64')}`,
    };
    const logAttachment = makeAttachment({
      name: 'console.txt',
      mediaType: 'text/plain',
      kind: 'image',
      data: 'logs',
    });
    const rejected = await h.service.reject(bugKey, '右侧仍被裁掉', undefined, [urlAttachment, logAttachment]);
    expect(rejected.acceptanceFeedback).toBe('右侧仍被裁掉');
    expect(rejected.acceptanceAttachments).toEqual([
      { id: expect.any(String), name: '截图.png', mediaType: 'image/png', kind: 'image', size: 3 },
      { id: expect.any(String), name: 'console.txt', mediaType: 'text/plain', kind: 'file', size: 4 },
    ]);

    await waitUntil(() => h.driver.state.calls.length === 2);
    const reworkCall = h.driver.state.calls.at(-1);
    expect(reworkCall.prompt).toContain('右侧仍被裁掉');
    expect(reworkCall.prompt).toContain('## 验收反馈附件');
    expect(reworkCall.prompt).toContain('`截图.png`（类型：image/png，大小：3 B）');
    expect(reworkCall.prompt).toContain('`console.txt`（类型：text/plain，大小：4 B）');
    expect(reworkCall.attachments.map((a) => a.name)).toEqual(['截图.png', 'console.txt']);

    release();
    await h.service.runner.waitForIdle();
  });

  it('addSupplement 允许纯附件（无文字）：元数据、日志与 prompt 正确，完成保留 supplementAttachments', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9303')];
    await h.service.refreshPending(h.requirement.id);
    const bugKey = `${h.project.id}:9303`;
    h.driver.setScript({ outcome: 'not_completed', reasonCode: 'cannot_reproduce', reason: '未复现' });
    await h.service.startManualFix(bugKey);
    await h.service.runner.waitForIdle();
    expect((await h.service.getBug(bugKey)).status).toBe('not_completed');

    h.driver.setScript({});
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    h.driver.state.blocker = async () => {
      await gate;
    };
    const supplemented = await h.service.addSupplement(bugKey, '', undefined, [
      makeAttachment({ name: 'trace.zip', mediaType: 'application/zip', kind: 'file', data: 'zip-data' }),
    ]);
    expect(supplemented.supplementNote).toBeNull();
    expect(supplemented.supplementAttachments).toEqual([
      { id: expect.any(String), name: 'trace.zip', mediaType: 'application/zip', kind: 'file', size: 8 },
    ]);
    expect(supplemented.acceptanceAttachments).toEqual([]);

    await waitUntil(() => h.driver.state.calls.length === 2);
    const reworkCall = h.driver.state.calls.at(-1);
    expect(reworkCall.attachments.map((a) => a.name)).toEqual(['trace.zip']);
    expect(reworkCall.prompt).toContain('## 验收反馈附件');
    expect(reworkCall.prompt).toContain('详见下方「验收反馈附件」');
    expect(reworkCall.prompt).toContain('trace.zip');
    expect(reworkCall.prompt).toContain('application/zip');
    const midLog = await h.service.logstore.findLatest(h.repoDir, '9303');
    expect(midLog.doc.status).toBe('not_completed');
    expect(midLog.doc.supplement_note).toBeNull();
    expect(midLog.doc.supplement_attachments).toEqual(supplemented.supplementAttachments);

    release();
    await h.service.runner.waitForIdle();
    const done = await h.service.getBug(bugKey);
    expect(done.status).toBe('completed');
    expect(done.supplementAttachments).toEqual(supplemented.supplementAttachments);
  });

  it('文字与附件都为空时报 invalid_args；invoke 把第 4 个参数传给 reject/addSupplement', async () => {
    const { h, bugKey } = await hostWithFixedBug('9304');
    await expect(h.service.reject(bugKey, '  ', undefined, [])).rejects.toMatchObject({
      code: 'invalid_args',
      message: expect.stringContaining('验收反馈'),
    });
    await expect(h.service.reject(bugKey, '', undefined, 'not-array')).rejects.toMatchObject({
      code: 'invalid_args',
      message: expect.stringContaining('数组'),
    });

    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    h.driver.state.blocker = async () => {
      await gate;
    };
    const invoked = await h.service.invoke('reject', [
      bugKey,
      '',
      undefined,
      [makeAttachment({ name: 'invoke.png', data: 'invoke-bytes' })],
    ]);
    expect(invoked.acceptanceStatus).toBe('rejected');
    expect(invoked.acceptanceAttachments).toHaveLength(1);
    await waitUntil(() => h.driver.state.calls.length === 2);
    expect(h.driver.state.calls.at(-1).attachments.map((a) => a.name)).toEqual(['invoke.png']);
    release();
    await h.service.runner.waitForIdle();

    const h2 = await createTestHost();
    h2.feishu.defects = [makeDefect('9305')];
    await h2.service.refreshPending(h2.requirement.id);
    const bugKey2 = `${h2.project.id}:9305`;
    h2.driver.setScript({ outcome: 'not_completed', reasonCode: 'cannot_reproduce', reason: 'x' });
    await h2.service.startManualFix(bugKey2);
    await h2.service.runner.waitForIdle();
    h2.driver.setScript({});
    let release2;
    const gate2 = new Promise((resolve) => {
      release2 = resolve;
    });
    h2.driver.state.blocker = async () => {
      await gate2;
    };
    await expect(h2.service.invoke('addSupplement', [bugKey2, '', undefined, []])).rejects.toMatchObject({
      code: 'invalid_args',
      message: expect.stringContaining('补充说明'),
    });
    const supplemented = await h2.service.invoke('addSupplement', [
      bugKey2,
      '',
      undefined,
      [makeAttachment({ name: 'invoke2.txt', mediaType: 'text/plain', kind: 'file', data: 'abc' })],
    ]);
    expect(supplemented.supplementAttachments).toHaveLength(1);
    await waitUntil(() => h2.driver.state.calls.length === 2);
    expect(h2.driver.state.calls.at(-1).attachments.map((a) => a.name)).toEqual(['invoke2.txt']);
    release2();
    await h2.service.runner.waitForIdle();
  });

  it('runner 把附件发送方式记入 bug.phases（原生转发 N 个 / 本地路径兜底 N 个）', async () => {
    const { h, bugKey } = await hostWithFixedBug('9306');
    h.driver.setScript({
      delivery: {
        mode: 'mixed',
        total: 2,
        nativeCount: 1,
        fallbackCount: 1,
        native: ['shot.png'],
        fallback: ['console.log'],
      },
    });
    await h.service.reject(bugKey, '看图', undefined, [
      makeAttachment({ name: 'shot.png', data: 'img' }),
      makeAttachment({ name: 'console.log', mediaType: 'text/plain', kind: 'file', data: 'log' }),
    ]);
    await h.service.runner.waitForIdle();

    const bug = await h.service.getBug(bugKey);
    const phase = bug.phases.find((p) => p.title === '反馈附件部分原生转发');
    expect(phase).toBeTruthy();
    expect(phase.detail).toBe('原生转发 1 个 / 本地路径兜底 1 个');
    expect(phase.tone).toBe('warn');
  });
});

describe('BugDoctorService — fileUploads 注入', () => {
  it('优先使用 overrides.getFileUploads，否则从 ctx.get("fileUploads") 解析', async () => {
    const overrideUploads = { uploadStream: async () => ({ receiptId: 'r-override' }) };
    const h = await createTestHost({
      seedProject: false,
      overrides: { fixDriver: undefined, getFileUploads: () => overrideUploads },
    });
    expect(h.service.fixDriver).toBeInstanceOf(DshFixSessionDriver);
    expect(h.service.fixDriver.getFileUploads()).toBe(overrideUploads);

    const ctxUploads = { uploadStream: async () => ({ receiptId: 'r-ctx' }) };
    const h2 = await createTestHost({
      seedProject: false,
      ctx: { get: (name) => (name === 'fileUploads' ? ctxUploads : undefined) },
      overrides: { fixDriver: undefined },
    });
    expect(h2.service.fixDriver).toBeInstanceOf(DshFixSessionDriver);
    expect(h2.service.fixDriver.getFileUploads()).toBe(ctxUploads);
  });
});

describe('自动化返工 — 附件元数据还原与缺失忽略', () => {
  it('规则 5 自动返工从元数据还原暂存文件并转发给会话', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9311')];
    await h.service.runner.startAutoRun({ reqId: h.requirement.id });
    await h.service.runner.waitForIdle();
    const bugKey = `${h.project.id}:9311`;
    const meta = [{ id: 'abc123def456', name: 'shot.png', mediaType: 'image/png', kind: 'image', size: 9 }];
    const dir = path.join(h.dataDir, 'feedback', '9311');
    await fs.mkdir(dir, { recursive: true });
    const stagedPath = path.join(dir, 'abc123def456__shot.png');
    await fs.writeFile(stagedPath, 'img-bytes');
    await h.service.registry.mutate((state) => {
      const b = state.bugs.find((x) => x.bugKey === bugKey);
      b.acceptanceStatus = 'rejected';
      b.acceptanceFeedback = null;
      b.acceptanceAttachments = meta;
      b.status = 'completed';
      b.reworkCount = 1;
    });
    await h.service.logstore.updateLatest(h.repoDir, '9311', {
      acceptance_status: 'rejected',
      acceptance_feedback: null,
      acceptance_attachments: meta,
      rejected_at: new Date().toISOString(),
      rework_count: 1,
    });
    h.feishu.defects = [makeDefect('9311')];
    await h.service.runner.startAutoRun({
      reqId: h.requirement.id,
      occurrenceAt: new Date(Date.now() + 86_400_000).toISOString(),
      triggerId: 'manual-att-test',
    });
    await h.service.runner.waitForIdle();

    const reworkCall = h.driver.state.calls.find((c) => c.bug?.bugId === '9311' && c.mode === 'rework');
    expect(reworkCall).toBeTruthy();
    expect(reworkCall.attachments).toEqual([
      { id: 'abc123def456', name: 'shot.png', mediaType: 'image/png', kind: 'image', size: 9, path: stagedPath },
    ]);
    expect(reworkCall.prompt).toContain('## 验收反馈附件');
    expect(reworkCall.prompt).toContain('详见下方「验收反馈附件」');
    expect(reworkCall.prompt).toContain('shot.png');
    expect(reworkCall.prompt).toContain('image/png');
    const after = await h.service.getBug(bugKey);
    expect(after.status).toBe('completed');
    expect(after.acceptanceAttachments).toEqual([]);
  });

  it('暂存文件缺失时忽略附件并在 phase 说明，返工仍继续', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9312')];
    await h.service.runner.startAutoRun({ reqId: h.requirement.id });
    await h.service.runner.waitForIdle();
    const bugKey = `${h.project.id}:9312`;
    const meta = [{ id: 'deadbeef0001', name: 'gone.png', mediaType: 'image/png', kind: 'image', size: 9 }];
    await h.service.registry.mutate((state) => {
      const b = state.bugs.find((x) => x.bugKey === bugKey);
      b.acceptanceStatus = 'rejected';
      b.acceptanceFeedback = '看附件';
      b.acceptanceAttachments = meta;
      b.status = 'completed';
      b.reworkCount = 1;
    });
    await h.service.logstore.updateLatest(h.repoDir, '9312', {
      acceptance_status: 'rejected',
      acceptance_feedback: '看附件',
      acceptance_attachments: meta,
      rejected_at: new Date().toISOString(),
      rework_count: 1,
    });
    h.feishu.defects = [makeDefect('9312')];
    await h.service.runner.startAutoRun({
      reqId: h.requirement.id,
      occurrenceAt: new Date(Date.now() + 86_400_000).toISOString(),
      triggerId: 'manual-att-missing',
    });
    await h.service.runner.waitForIdle();

    const reworkCall = h.driver.state.calls.find((c) => c.bug?.bugId === '9312' && c.mode === 'rework');
    expect(reworkCall).toBeTruthy();
    expect(reworkCall.attachments).toEqual([]);
    expect(reworkCall.prompt).not.toContain('## 验收反馈附件');
    expect(reworkCall.prompt).toContain('看附件');
    const after = await h.service.getBug(bugKey);
    expect(after.status).toBe('completed');
    expect(after.phases.some((p) => p.title === '反馈附件暂存文件缺失')).toBe(true);
  });

  it('规则 6 自动返工：not_completed 且只有补充附件也能带附件返工', async () => {
    const h = await createTestHost();
    h.feishu.defects = [makeDefect('9313')];
    h.driver.setScript({ outcome: 'not_completed', reasonCode: 'cannot_reproduce', reason: '未复现' });
    await h.service.runner.startAutoRun({ reqId: h.requirement.id });
    await h.service.runner.waitForIdle();
    const bugKey = `${h.project.id}:9313`;
    expect((await h.service.getBug(bugKey)).status).toBe('not_completed');

    const meta = [{ id: 'aaaa1111bbbb', name: 'trace.txt', mediaType: 'text/plain', kind: 'file', size: 6 }];
    const dir = path.join(h.dataDir, 'feedback', '9313');
    await fs.mkdir(dir, { recursive: true });
    const stagedPath = path.join(dir, 'aaaa1111bbbb__trace.txt');
    await fs.writeFile(stagedPath, 'traces');
    await h.service.registry.mutate((state) => {
      const b = state.bugs.find((x) => x.bugKey === bugKey);
      b.supplementAttachments = meta;
    });
    await h.service.logstore.updateLatest(h.repoDir, '9313', {
      supplement_note: null,
      supplement_attachments: meta,
    });
    h.driver.setScript({});
    h.feishu.defects = [makeDefect('9313')];
    await h.service.runner.startAutoRun({
      reqId: h.requirement.id,
      occurrenceAt: new Date(Date.now() + 86_400_000).toISOString(),
      triggerId: 'manual-att-rule6',
    });
    await h.service.runner.waitForIdle();

    const reworkCall = h.driver.state.calls.find((c) => c.bug?.bugId === '9313' && c.mode === 'rework');
    expect(reworkCall).toBeTruthy();
    expect(reworkCall.attachments).toEqual([
      { id: 'aaaa1111bbbb', name: 'trace.txt', mediaType: 'text/plain', kind: 'file', size: 6, path: stagedPath },
    ]);
    expect(reworkCall.prompt).toContain('## 验收反馈附件');
    expect(reworkCall.prompt).toContain('trace.txt');
    const after = await h.service.getBug(bugKey);
    expect(after.status).toBe('completed');
    expect(after.supplementAttachments).toEqual(meta);
  });
});
