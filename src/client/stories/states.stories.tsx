import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { BellRing, LoaderCircle, Play, ShieldCheck, TriangleAlert } from 'lucide-react';
import { AcceptForm } from '@/components/AcceptForm';
import { ActionButton } from '@/components/ActionButton';
import { Chip } from '@/components/Chip';
import { AppInput } from '@/components/AppInput';
import { GlassSelect } from '@/components/liquid-glass/glass-select';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';
import { GlassToaster } from '@/components/liquid-glass/glass-toast';
import { toast } from '@/toast';
import { Switch } from '@/components/liquid-glass/controls/Switch';
import { DEMO_BUG_KEY, createDemoSnapshot } from '@/lib/fixtures';
import { REASON_CODES, bugChip, bugSubChip, isBugTitleStruck, reasonCodeLabel } from '@/lib/format';
import type { Bug } from '@/types';

/**
 * P7 — state board: the chip / reason_code / acceptance radio / banner vocabulary.
 * Chips and banners use the flat semantic styles; the acceptance area is the real AcceptForm
 * (GlassTabs conclusion + one submit) wired to mock handlers so both choices can be exercised here.
 */
function StateBoard() {
  const snapshot = createDemoSnapshot();
  const baseBug: Bug = snapshot.bugs.find((b) => b.bugKey === DEMO_BUG_KEY) ?? snapshot.bugs[0];

  const chipCases: Array<{ key: string; bug: Bug }> = [
    { key: 'queued', bug: { ...baseBug, status: 'queued', acceptanceStatus: null, ignored: false } },
    { key: 'fixing', bug: { ...baseBug, status: 'fixing', acceptanceStatus: null, ignored: false } },
    { key: 'self_check', bug: { ...baseBug, status: 'self_check', acceptanceStatus: null, ignored: false } },
    { key: 'discovered', bug: { ...baseBug, status: 'discovered', acceptanceStatus: null, ignored: false } },
    { key: 'completed（待验收）', bug: { ...baseBug, status: 'completed', acceptanceStatus: null, ignored: false } },
    {
      key: 'completed + accepted',
      bug: { ...baseBug, status: 'completed', acceptanceStatus: 'accepted', ignored: false },
    },
    {
      key: 'fixing + rejected（返工）',
      bug: { ...baseBug, status: 'fixing', acceptanceStatus: 'rejected', ignored: false, reworkCount: 2 },
    },
    {
      key: 'not_completed（无法修复）',
      bug: {
        ...baseBug,
        status: 'not_completed',
        acceptanceStatus: null,
        ignored: false,
        reasonCode: 'cannot_reproduce',
      },
    },
    {
      key: 'skipped_by_matrix',
      bug: { ...baseBug, status: 'skipped_by_matrix', acceptanceStatus: null, ignored: false, matrixRule: 2 },
    },
    { key: 'ignored', bug: { ...baseBug, status: 'completed', acceptanceStatus: null, ignored: true } },
    { key: 'interrupted', bug: { ...baseBug, status: 'interrupted', acceptanceStatus: null, ignored: false } },
  ];

  const ignored = chipCases.find((c) => c.key === 'ignored')!.bug;
  const [lastSubmit, setLastSubmit] = useState('尚未提交');

  return (
    <div className="fbd-scroll">
      <main className="main">
        <div className="content fbd-sb-stack">
          <header className="page-head" style={{ marginBottom: 0 }}>
            <div>
              <div className="eyebrow">P7 · 状态与组件</div>
              <h1 className="page-title">状态板</h1>
              <p className="page-sub">一套语义色贯穿全端；chip、reason_code 与 .doctor-log 字段一一对应。</p>
            </div>
            <Chip tone="outline">设计系统</Chip>
          </header>

          <div className="fbd-sb-panel">
            <h2>状态 chip 语义（全端统一，前端与 .doctor-log 字段一一对应）</h2>
            <div className="fbd-sb-chip-grid">
              {chipCases.map(({ key, bug }) => {
                const chip = bugChip(bug);
                const sub = bugSubChip(bug);
                return (
                  <div className="fbd-sb-chip-cell" key={key}>
                    <div className="fbd-sb-row" style={{ gap: 6 }}>
                      <Chip tone={chip.tone} dot={chip.tone === 'amber'}>
                        {chip.label}
                      </Chip>
                      {sub && <Chip tone={sub.tone}>{sub.label}</Chip>}
                    </div>
                    <span className="fbd-sb-code">{key}</span>
                    {bug.reworkCount > 0 && <span className="fbd-sb-code">reworkCount = {bug.reworkCount}</span>}
                  </div>
                );
              })}
            </div>
            <p className="fbd-sb-note">
              已忽略的标题加删除线：
              <span style={{ textDecoration: isBugTitleStruck(ignored) ? 'line-through' : 'none' }}>
                {ignored.title}
              </span>
              {' · '}
              待验收是主视觉焦点（amber），其余语义色：成功=绿、告警/待验收=黄、失败=红、进行中=蓝、中性=灰、中断=橙。
            </p>
          </div>

          <div className="fbd-sb-panel">
            <h2>reason_code 中文表</h2>
            <div className="fbd-sb-chip-grid">
              {REASON_CODES.map((code) => (
                <div className="fbd-sb-chip-cell" key={code}>
                  <Chip tone="outline">{reasonCodeLabel(code)}</Chip>
                  <span className="fbd-sb-code">{code}</span>
                </div>
              ))}
            </div>
            <p className="fbd-sb-note">
              无法修复 / 已中断的副标显示 reason_code 的中文标签；已跳过的副标显示「矩阵 #规则号」。
            </p>
          </div>

          <div className="fbd-sb-grid-2">
            <div className="fbd-sb-panel">
              <h3>验收 GlassTabs（真实 AcceptForm，可操作）</h3>
              <AcceptForm
                onAccept={async () => {
                  setLastSubmit('onAccept() → true（模拟验收通过）');
                  return true;
                }}
                onReject={async (feedback) => {
                  setLastSubmit(`onReject(${JSON.stringify(feedback)}) → true（模拟返工）`);
                  return true;
                }}
              />
              <p className="fbd-sb-note">
                最近一次提交：{lastSubmit}。选「验收通过」直接可提交；选「验收不通过」必须填反馈，提交按钮才可用。
              </p>
            </div>

            <div className="fbd-sb-col">
              <div className="fbd-sb-panel">
                <h3>异常横幅</h3>
                <div className="fbd-sb-banner-label">错误横幅 · 门禁失败（P3）</div>
                <div className="fbd-sb-banner-frame">
                  <div className="fbd-error-banner" role="alert">
                    <TriangleAlert size={16} aria-hidden />
                    <div className="fbd-banner-text">
                      <strong>门禁未通过 · 单元测试失败（gate_failed）</strong>
                      <span>
                        pnpm run gate:commit 退出码 1：tests/unit/format.test.ts 有 2 个失败。本轮未生成验收分支。
                      </span>{' '}
                      <button type="button" className="link fbd-plain-btn">
                        查看本轮日志 →
                      </button>
                    </div>
                  </div>
                </div>
                <div className="fbd-sb-banner-label">告警横幅 · Trellis 未初始化（P2）</div>
                <div className="fbd-sb-banner-frame">
                  <div className="fbd-warn-banner" role="alert">
                    <TriangleAlert size={16} aria-hidden />
                    <div className="fbd-banner-text">
                      <strong>调度已停用：项目缺少 Trellis 生成视图</strong>
                      <div>
                        未找到 <code>.trellis/skills/trellis-start</code>，夜间诊治会被门禁拦截。{' '}
                        <button type="button" className="link fbd-plain-btn">
                          查看修复指引 →
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="fbd-sb-banner-label">错误横幅 · 飞书 Token 失效（P1）</div>
                <div className="fbd-sb-banner-frame">
                  <div className="fbd-error-banner" role="alert">
                    <TriangleAlert size={15} aria-hidden />
                    <div className="fbd-banner-text">
                      <strong>飞书 Token 可能已过期</strong>
                      <span>飞书项目 MCP 返回 401：Token 可能已过期。请到设置重新粘贴或从全局 MCP 导入。</span>{' '}
                      <button type="button" className="link fbd-plain-btn">
                        去设置 →
                      </button>
                    </div>
                  </div>
                </div>
                <div className="fbd-sb-banner-label">错误横幅 · 实时数据连接中断（AppShell）</div>
                <div className="fbd-sb-banner-frame">
                  <div className="fbd-error-banner" role="alert">
                    <TriangleAlert size={15} aria-hidden />
                    <div className="fbd-banner-text">
                      <strong>实时数据连接中断</strong>
                      <span>Host connection closed · 当前展示的是最近一次快照，界面仍可继续操作。</span>{' '}
                      <button type="button" className="link fbd-plain-btn">
                        重新连接 →
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

/**
 * The interactive states of the kit on a plain board: buttons (primary / clear / danger / success /
 * loading / disabled), tabs, input, select, switches, and a toast.
 */
function InteractionStatesBoard() {
  const [tab, setTab] = useState<'requirements' | 'board' | 'runs'>('board');
  const [query, setQuery] = useState('分页');
  const [branch, setBranch] = useState('main');
  const [notify, setNotify] = useState(true);
  const [ignored, setIgnored] = useState(false);
  const [loading, setLoading] = useState(false);

  return (
    <div className="fbd-scroll">
      <main className="main">
        <div className="content fbd-sb-stack">
          <header className="page-head" style={{ marginBottom: 0 }}>
            <div>
              <div className="eyebrow">P7 · 组件交互态</div>
              <h1 className="page-title">组件交互态</h1>
              <p className="page-sub">GlassButton / GlassTabs / GlassInput / GlassSelect / Switch 的状态与反馈。</p>
            </div>
            <Chip tone="brand" dot>
              Live
            </Chip>
          </header>

          <div className="fbd-sb-grid-2">
            <div className="fbd-sb-panel">
              <h3>ActionButton（GlassButton 语义封装）</h3>
              <div className="fbd-sb-row">
                <ActionButton tone="primary" size="md" icon={<Play size={15} aria-hidden />}>
                  立即诊治
                </ActionButton>
                <ActionButton tone="clear" size="md">
                  查看日志
                </ActionButton>
                <ActionButton tone="danger" size="md">
                  终止诊治
                </ActionButton>
                <ActionButton tone="success" size="md" icon={<ShieldCheck size={15} aria-hidden />}>
                  验证连接
                </ActionButton>
              </div>
              <div className="fbd-sb-row">
                <ActionButton
                  tone="primary"
                  size="sm"
                  loading={loading}
                  icon={<LoaderCircle size={13} aria-hidden />}
                  onClick={() => {
                    setLoading(true);
                    window.setTimeout(() => setLoading(false), 1400);
                  }}
                >
                  {loading ? '刷新中…' : '点击进入 loading'}
                </ActionButton>
                <ActionButton tone="clear" size="sm" disabled>
                  禁用态
                </ActionButton>
                <ActionButton tone="clear" size="sm" icon={<BellRing size={13} aria-hidden />}>
                  发送测试消息
                </ActionButton>
              </div>
              <p className="fbd-sb-note">
                主=material tinted + 品牌 bg；次=clear。loading 时禁用并显示旋转图标；禁用态透明度降级。
              </p>
            </div>

            <div className="fbd-sb-panel">
              <h3>GlassTabs</h3>
              <GlassTabs
                aria-label="P7 示例：项目页主导航"
                options={[
                  { value: 'requirements', label: '需求与调度' },
                  { value: 'board', label: '缺陷工作台' },
                  { value: 'runs', label: '运行历史' },
                ]}
                value={tab}
                onValueChange={setTab}
                size="md"
              />
              <p className="fbd-sb-note">
                当前 tab：<code className="fbd-sb-code">{tab}</code> · 切换时透镜会移动到选中项。
              </p>
              <div className="fbd-sb-divider" />
              <h3>GlassInput</h3>
              <AppInput
                aria-label="P7 示例：搜索"
                placeholder="搜索标题 / bug id / 分支"
                value={query}
                onValueChange={setQuery}
                clearable
                clearLabel="清空搜索"
                className="!w-full"
              />
              <p className="fbd-sb-note">当前值：{query || '（空）'} · clearable 会在有值时把清除按钮捏成一颗水滴。</p>
            </div>

            <div className="fbd-sb-panel">
              <h3>GlassSelect</h3>
              <GlassSelect
                label="开发主分支"
                options={[
                  { value: 'main', label: 'main' },
                  { value: 'feature/data-panel-2', label: 'feature/data-panel-2' },
                  { value: 'feature/mobile-adapt', label: 'feature/mobile-adapt' },
                  { value: 'release/v1.4', label: 'release/v1.4' },
                ]}
                value={branch}
                onValueChange={(next) => setBranch(next ?? 'main')}
                className="!w-full"
              />
              <p className="fbd-sb-note">
                当前分支：<code className="fbd-sb-code">{branch}</code> · 点开看 popup 与选项；整行高度 48px（lg）。
              </p>
            </div>

            <div className="fbd-sb-panel">
              <h3>Switch</h3>
              <Switch
                checked={notify}
                onChange={setNotify}
                label="通知：飞书群机器人"
                description="任务结束后发送摘要卡片"
                size="md"
              />
              <Switch
                checked={ignored}
                onChange={setIgnored}
                label="忽略：分页第 2 页列头错位"
                description="忽略后飞书状态变化会自动解除"
                size="sm"
              />
              <p className="fbd-sb-note">
                通知开关：{notify ? '开' : '关'} · 忽略开关：{ignored ? '已忽略' : '未忽略'}。
              </p>
              <div className="fbd-sb-row">
                <ActionButton
                  tone="clear"
                  size="sm"
                  icon={<BellRing size={13} aria-hidden />}
                  onClick={() => {
                    toast.success('已保存', { description: '设置已写入 .doctor-log / config（模拟）' });
                  }}
                >
                  触发成功 toast
                </ActionButton>
                <ActionButton
                  tone="danger"
                  size="sm"
                  onClick={() => {
                    toast.error('验证失败', { description: 'Trellis 未初始化：缺少 .trellis/skills/trellis-start' });
                  }}
                >
                  触发错误 toast
                </ActionButton>
              </div>
            </div>
          </div>
        </div>
      </main>
      <GlassToaster toaster={toast} title="通知" />
    </div>
  );
}

const meta: Meta = {
  title: '02 状态与组件',
};

export default meta;
type Story = StoryObj;

export const P7StateBoard: Story = {
  name: 'P7 状态板 · chips / reason_code / 验收 radio / 异常横幅',
  render: () => <StateBoard />,
};

export const P7InteractionStates: Story = {
  name: 'P7 组件交互态',
  render: () => <InteractionStatesBoard />,
};
