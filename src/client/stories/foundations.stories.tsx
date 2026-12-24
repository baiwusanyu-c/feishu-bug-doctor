import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { FolderOpen, GitBranch, Play, RefreshCw, Search, ShieldCheck, Stethoscope } from 'lucide-react';
import { ActionButton } from '@/components/ActionButton';
import { Chip } from '@/components/Chip';
import { GlassBadge } from '@/components/liquid-glass/glass-badge';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { AppInput } from '@/components/AppInput';
import { GlassSelect } from '@/components/liquid-glass/glass-select';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';
import { Switch } from '@/components/liquid-glass/controls/Switch';

/**
 * P0 — `00 材质与组件` 设计方向：Liquid Glass 的真实库组件 + 材质分配/尺寸纪律。
 * GlassButton / GlassTabs / GlassInput / GlassSelect / Switch / GlassCard / GlassBadge are the
 * real bilalgursen/liquid-glass components; every control on this board is live.
 */
function DesignDirectionBoard() {
  const [tab, setTab] = useState<'requirements' | 'board' | 'runs'>('board');
  const [branch, setBranch] = useState('main');
  const [query, setQuery] = useState('分页');
  const [autoFix, setAutoFix] = useState(true);
  const [loading, setLoading] = useState(false);

  return (
    <div className="fbd-scroll">
      <main className="main">
        <div className="content fbd-sb-stack">
          <section className="fbd-sb-hero" aria-labelledby="fbd-p0-title">
            <div className="fbd-sb-kicker">FEISHU BUG DOCTOR · VISUAL DIRECTION v1.2 · P0</div>
            <h1 id="fbd-p0-title">Liquid Glass · 清晨的玻璃诊疗台</h1>
            <p>
              冷色雾光打底的页面上，可操作的控件像被命中的玻璃透镜一样微微鼓起、有高光边；数据面板保持平实清楚，不把整页做成水晶宫。
              首页、工作台与抽屉仍以可扫读的数字与列表为主角——玻璃只出现在你会点、会选、会拖的控件上。
            </p>
            <div className="fbd-sb-hero-chips">
              <span className="fbd-sb-hero-chip">React 19</span>
              <span className="fbd-sb-hero-chip">bilalgursen/liquid-glass</span>
              <span className="fbd-sb-hero-chip">Tailwind CSS v4</span>
              <span className="fbd-sb-hero-chip">WebGL 折射 + spring</span>
            </div>
          </section>

          <div className="fbd-sb-grid-3">
            <div className="fbd-sb-panel">
              <h2>玻璃只给控件</h2>
              <p className="fbd-sb-note">
                用户会点、会选、会拖的控件才用玻璃；它们自己画 WebGL 折射与动效，不用 CSS 手写仿品。
              </p>
              <ul className="fbd-sb-list">
                <li>
                  <strong>GlassButton</strong> · 主操作 / 次操作 / 危险操作
                </li>
                <li>
                  <strong>GlassTabs</strong> · 页面主 tab（md 40px）
                </li>
                <li>
                  <strong>GlassInput</strong> · 搜索
                </li>
                <li>
                  <strong>GlassSelect</strong> · 开发主分支
                </li>
                <li>
                  <strong>Switch</strong> · 自动诊治 / 忽略
                </li>
              </ul>
            </div>
            <div className="fbd-sb-panel">
              <h2>面板保持平实</h2>
              <p className="fbd-sb-note">
                项目卡、需求卡、bug 列表行、设置 section、时间线与抽屉正文 = 宿主 token 的低对比磨砂面 + 1px 细边 +
                大柔阴影。
              </p>
              <ul className="fbd-sb-list">
                <li>不给每张卡套 GlassCard；整页只允许 P3 摘要条用一个 GlassCard。</li>
                <li>状态 chip 用平实语义色（见 P7），不用玻璃。</li>
                <li>验收 radio 用原生 input，不拿 Select/Menu 代替。</li>
              </ul>
            </div>
            <div className="fbd-sb-panel">
              <h2>背景与主题</h2>
              <p className="fbd-sb-note">
                页底是冷蓝/青/淡紫的 ambient radial 光晕，给 clear glass 有东西可折射；光晕只做背景，不与文字抢对比度。
              </p>
              <ul className="fbd-sb-list">
                <li>浅色：冷白底 + 蓝 / 青 / 淡紫低饱和雾光。</li>
                <li>深色：墨蓝底 + 同色相低明度光晕。</li>
                <li>主题用工具栏右侧的 Theme 切换（Light / Dark）。</li>
              </ul>
              <div className="fbd-sb-row">
                <Chip tone="brand" dot>
                  Liquid Glass
                </Chip>
                <Chip tone="neutral">DSH 主题 token</Chip>
              </div>
            </div>
          </div>

          <div className="fbd-sb-section-head">
            <h2>真实库组件 · 可交互沙盒</h2>
            <span className="fbd-sb-caption">下方每个控件都是真实组件，可直接点击、输入、切换</span>
          </div>

          <div className="fbd-sb-grid-2">
            <div className="fbd-sb-panel">
              <h3>GlassButton / ActionButton</h3>
              <div className="fbd-sb-row">
                <ActionButton tone="primary" size="md" icon={<Play size={15} aria-hidden />}>
                  立即诊治
                </ActionButton>
                <ActionButton tone="clear" size="md" icon={<FolderOpen size={15} aria-hidden />}>
                  查看日志
                </ActionButton>
                <ActionButton
                  tone="clear"
                  size="md"
                  loading={loading}
                  icon={<RefreshCw size={15} aria-hidden />}
                  onClick={() => {
                    setLoading(true);
                    window.setTimeout(() => setLoading(false), 1200);
                  }}
                >
                  {loading ? '刷新中…' : '刷新待处理'}
                </ActionButton>
              </div>
              <div className="fbd-sb-row">
                <ActionButton tone="danger" size="sm">
                  终止诊治
                </ActionButton>
                <ActionButton tone="success" size="sm" icon={<ShieldCheck size={14} aria-hidden />}>
                  验证连接
                </ActionButton>
                <ActionButton tone="clear" size="sm" disabled>
                  禁用态
                </ActionButton>
                <GlassButton material="tinted" size="sm" className="fbd-gbtn-primary bg-[#2d5cf2] text-white">
                  提交验收
                </GlassButton>
              </div>
              <p className="fbd-sb-note">
                一行只用一个 size：常规工具栏 40px（md），列表内操作 32px（sm），含 GlassSelect 的行用 48px（lg）。
                相邻玻璃按钮间距 ≥8px；相关的一组可用 GlassButtonGroup（同组不要混 size）。
              </p>
            </div>

            <div className="fbd-sb-panel">
              <h3>GlassTabs</h3>
              <GlassTabs
                aria-label="P0 示例：项目页主导航"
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
                选中的 tab 会有一枚移动的玻璃透镜。当前：<code className="fbd-sb-code">{tab}</code>
              </p>
              <div className="fbd-sb-divider" />
              <h3>GlassInput</h3>
              <AppInput
                aria-label="P0 示例：搜索缺陷"
                placeholder="搜索标题 / bug id / 分支"
                start={<Search size={14} aria-hidden />}
                clearable
                clearLabel="清空搜索"
                value={query}
                onValueChange={setQuery}
                className="!w-full"
              />
              <p className="fbd-sb-note">
                搜索框用 GlassInput（不用 GlassSearch：本插件没有多层级搜索）。输入值：{query || '（空）'}
              </p>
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
                需求卡上的「开发主分支」= GlassSelect（一屏 1–2 个，不铺满表单）。当前：
                <code className="fbd-sb-code">{branch}</code>
              </p>
              <div className="fbd-sb-divider" />
              <h3>Switch</h3>
              <Switch
                checked={autoFix}
                onChange={setAutoFix}
                label="夜间自动诊治"
                description="每天 01:00 拉取待处理缺陷"
                size="md"
              />
              <div className="fbd-sb-row">
                <Chip tone={autoFix ? 'green' : 'neutral'} dot>
                  {autoFix ? '自动触发已开启' : '自动触发已关闭'}
                </Chip>
                <span className="fbd-sb-caption">Switch 从 controls/Switch 导入</span>
              </div>
            </div>

            <div className="fbd-sb-panel">
              <h3>GlassCard · 仅 P3 摘要条</h3>
              <GlassCard material="clear" style={{ padding: '16px 18px', borderRadius: 20 }}>
                <div className="fbd-sb-row" style={{ justifyContent: 'space-between', gap: 18 }}>
                  <div>
                    <div className="fbd-sb-caption">本轮已修复</div>
                    <div style={{ fontSize: 24, fontWeight: 650, lineHeight: 1.2 }}>5 个已修复，3 个等你验收</div>
                    <div className="fbd-sb-caption">2026-12-23 · 01:00 自动 · 数据面板二期需求</div>
                  </div>
                  <div className="fbd-sb-row">
                    <Chip tone="amber" dot>
                      待验收 3
                    </Chip>
                    <Chip tone="green">已通过 2</Chip>
                  </div>
                </div>
              </GlassCard>
              <p className="fbd-sb-note">整页只在 P3 摘要条使用一个 GlassCard；其它卡片一律平实面板。</p>
              <div className="fbd-sb-row">
                <GlassBadge>BETA</GlassBadge>
                <GlassBadge dotColor="#2d5cf2">LIVE</GlassBadge>
                <span className="fbd-sb-caption">GlassBadge 只放一个短词，不装「待验收」这类状态串</span>
              </div>
              <div className="fbd-sb-row">
                <span className="chip chip-blue">待修复</span>
                <span className="chip chip-amber">待验收</span>
                <span className="chip chip-green">已通过</span>
                <span className="chip chip-red">无法修复</span>
                <span className="chip chip-neutral">已忽略</span>
                <Chip tone="orange">中断</Chip>
              </div>
              <p className="fbd-sb-note">上面是平实状态 chip 的语义色（P7 有完整状态板）；它们不用玻璃组件。</p>
            </div>
          </div>

          <div className="fbd-sb-panel">
            <h3>尺寸与间距纪律</h3>
            <ul className="fbd-sb-list">
              <li>
                一行只用一个 size：<strong>md = 40px</strong> 常规工具栏；<strong>lg = 48px</strong> 含 GlassSelect
                的行；<strong>sm = 32px</strong> 列表内操作。不要用 h-*/scale-* 硬改玻璃控件高度。
              </li>
              <li>相邻玻璃按钮间距 ≥8px；相关的一组用 GlassButtonGroup，同组内不要混多种 size。</li>
              <li>每块面板的标签在左、值在右；行距 / 内边距用 8 的倍数（8 / 12 / 16）。</li>
              <li>图标用 lucide-react；纯图标按钮必须有 aria-label；焦点环沿用宿主 / 库样式，不自定义去掉。</li>
              <li>
                动效：spring 由库自带，不再叠加 CSS 弹跳；遵循 prefers-reduced-motion；WebGL2 不可用时走组件 CSS
                fallback。
              </li>
            </ul>
          </div>

          <div className="fbd-sb-panel">
            <h3>宿主主题 token（--dsw-alias-*）</h3>
            <div className="fbd-sb-swatch-grid">
              {[
                ['--dsw-alias-bg-base', 'bg-base'],
                ['--dsw-alias-bg-layer-1', 'bg-layer-1'],
                ['--dsw-alias-bg-layer-2', 'bg-layer-2'],
                ['--dsw-alias-border-l1', 'border-l1'],
                ['--dsw-alias-border-l2', 'border-l2'],
                ['--dsw-alias-brand-primary', 'brand-primary'],
                ['--dsw-alias-label-primary', 'label-primary'],
                ['--dsw-alias-label-secondary', 'label-secondary'],
                ['--dsw-alias-state-success-primary', 'state-success'],
                ['--dsw-alias-state-warn-primary', 'state-warn'],
                ['--dsw-alias-state-error-primary', 'state-error'],
              ].map(([token, label]) => (
                <span key={token} className="fbd-sb-swatch">
                  <i style={{ background: `var(${token})` }} aria-hidden />
                  <span>
                    <code className="fbd-sb-code">{label}</code>
                    <br />
                    {token}
                  </span>
                </span>
              ))}
            </div>
            <p className="fbd-sb-note">
              全部颜色只引用 token；不要写死色值。明暗由 <code className="fbd-sb-code">body[data-ds-dark-theme]</code> /{' '}
              <code className="fbd-sb-code">data-appearance</code> 切换。
            </p>
          </div>

          <p className="fbd-sb-caption" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <Stethoscope size={13} aria-hidden /> P0 设计方向 · 真实库组件来自 src/client/components/liquid-glass；画板
            CSS 只是静态参照。
            <GitBranch size={13} aria-hidden /> 主题：工具栏 Theme → Light / Dark。
          </p>
        </div>
      </main>
    </div>
  );
}

const meta: Meta = {
  title: '00 材质与组件/P0 设计方向',
};

export default meta;
type Story = StoryObj;

export const DesignDirection: Story = {
  name: 'P0 材质与组件 · 设计方向',
  render: () => <DesignDirectionBoard />,
};
