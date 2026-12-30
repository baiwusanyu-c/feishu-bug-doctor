---
version: alpha
name: Bug 医生
description: 飞书项目缺陷夜间自动诊治 DSH 插件的 Liquid Glass 设计系统。冷色雾光、玻璃控件、平实数据面板；提供 light / dark 两套语义配色，外观跟随 DSH 的 light / dark / system 主题。
colors:
  background: '#edf3fc'
  surface: '#ffffff'
  surfaceMuted: '#eaf2fb'
  overlay: '#f9fcff'
  border: '#d8e3f2'
  borderStrong: '#bccede'
  text: '#0f1b2d'
  textSecondary: '#41526b'
  textCaption: '#64748d'
  primary: '#2d5cf2'
  onPrimary: '#ffffff'
  primaryHover: '#2148cf'
  success: '#079455'
  successSurface: '#ebfbf2'
  successBorder: '#a7e5c4'
  warning: '#b54708'
  warningSurface: '#fff7e6'
  warningBorder: '#f1d28f'
  error: '#b42318'
  errorSurface: '#fef0ee'
  errorBorder: '#f5c1ba'
  info: '#3049c7'
  infoSurface: '#edf3ff'
  infoBorder: '#b9ceff'
  neutralSurface: '#eef4fb'
  neutralBorder: '#dde7f4'
  codeSurface: '#edf4fd'
  codeText: '#20365a'
  focusRing: 'rgba(45, 92, 242, 0.24)'
  glassPanel: 'rgba(255, 255, 255, 0.58)'
  glassPanelStrong: 'rgba(255, 255, 255, 0.78)'
  glassBorder: 'rgba(255, 255, 255, 0.78)'
  glassInput: 'rgba(255, 255, 255, 0.52)'
  choiceSurface: 'rgba(255, 255, 255, 0.72)'
  choiceBorder: '#c7d5e8'
  darkBackground: '#0b1424'
  darkSurface: '#142238'
  darkSurfaceMuted: '#1d2d45'
  darkOverlay: '#1c2c44'
  darkBorder: '#334b67'
  darkBorderStrong: '#587797'
  darkText: '#f2f7ff'
  darkTextSecondary: '#c3d2e5'
  darkTextCaption: '#9fb3cc'
  darkPrimary: '#9bb9ff'
  darkOnPrimary: '#ffffff'
  darkSuccess: '#75e0a7'
  darkWarning: '#fec84b'
  darkError: '#fda29b'
  darkInfo: '#c1d4ff'
  darkGlassPanel: 'rgba(21, 36, 58, 0.88)'
  darkGlassPanelStrong: 'rgba(26, 42, 67, 0.97)'
  darkGlassBorder: 'rgba(170, 198, 237, 0.36)'
  darkGlassInput: '#0e192b'
  darkChoiceSurface: '#1d2d45'
  darkChoiceBorder: '#5b789b'
typography:
  pageTitle:
    fontFamily: 'Segoe UI, Microsoft YaHei, PingFang SC, system-ui, sans-serif'
    fontSize: 32px
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: -0.025em
  pageTitleCompact:
    fontFamily: 'Segoe UI, Microsoft YaHei, PingFang SC, system-ui, sans-serif'
    fontSize: 28px
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: -0.025em
  sectionTitle:
    fontFamily: 'Segoe UI, Microsoft YaHei, PingFang SC, system-ui, sans-serif'
    fontSize: 15px
    fontWeight: 600
    lineHeight: 1.35
  body:
    fontFamily: 'Segoe UI, Microsoft YaHei, PingFang SC, system-ui, sans-serif'
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: 'Segoe UI, Microsoft YaHei, PingFang SC, system-ui, sans-serif'
    fontSize: 11.5px
    fontWeight: 500
    lineHeight: 1.4
  caption:
    fontFamily: 'Segoe UI, Microsoft YaHei, PingFang SC, system-ui, sans-serif'
    fontSize: 11.5px
    fontWeight: 400
    lineHeight: 1.55
  mono:
    fontFamily: 'Cascadia Code, JetBrains Mono, Consolas, Courier New, monospace'
    fontSize: 11.5px
    fontWeight: 400
    lineHeight: 1.55
rounded:
  pill: 999px
  card: 12px
  dialog: 38px
  row: 11px
  chip: 6px
  control: 12px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 36px
components:
  actionPrimary:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.onPrimary}'
    rounded: '{rounded.pill}'
    height: 40px
    typography: label
  panelCard:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.text}'
    borderColor: '{colors.border}'
    rounded: '{rounded.card}'
    padding: 16px
  glassSelect:
    backgroundColor: '{colors.glassInput}'
    textColor: '{colors.text}'
    rounded: '{rounded.pill}'
    height: 48px
    typography: body
  choiceRow:
    backgroundColor: '{colors.choiceSurface}'
    borderColor: '{colors.choiceBorder}'
    textColor: '{colors.text}'
    rounded: '{rounded.row}'
    padding: 9px
  dialog:
    backgroundColor: '{colors.glassPanelStrong}'
    textColor: '{colors.text}'
    rounded: '{rounded.dialog}'
    padding: 22px
---

# Bug 医生 — Design System

## Overview

Bug 医生是一个运行在 DeepSeek Harness Web GUI 中的插件：它把飞书项目里的待处理缺陷在夜间自动诊治，第二天早上由人验收。界面只服务这一件事：**夜间自动化，早晨五分钟验收**。所以信息层级先于装饰：待验收的结果最先被看见，状态、分支、提交与验收下一步始终可扫读。

视觉方向是「清晨的玻璃诊疗台」：冷色雾光铺底，**可操作的控件是 Liquid Glass（半透玻璃、折射、高光边、spring 动效）**，**数据面板保持平实清楚**——不把整页做成水晶宫。主色是冷蓝 `{colors.primary}`（暗色下提亮为 `{colors.darkPrimary}`），语义状态只使用下面的一组成功/警告/错误/中性色。

这份文件是 UI 改动和 code review 的契约：**新代码只引用 `--dsw-alias-*`（宿主别名）或 `--fbd-*`（插件语义 token），不要把亮色或暗色的字面颜色写进组件**。

### 外观模式 / Theme contract

- 插件跟随 **DSH 的主题服务（`ctx.theme`）**：`preference` 只可能是 `light`、`dark` 或 `system`（也兼容第三方注册的主题 id）；`system` 由宿主的 `prefers-color-scheme` 监听解析。插件不再保存第二份主题状态。
- 页面右上角的 `[主题图标 + 当前模式]` 菜单调用同一个 `ctx.theme.setTheme()`，与 **DSH 设置 → 通用 → 外观** 共享偏好，两处保持同步。独立预览（`pnpm dev`）用 `?theme=light|dark|system` 与 localStorage 复现同一套行为；Storybook 用 `Theme` 工具栏。
- **调色板的真相是 `body[data-ds-dark-theme]`**：这是 DSH `theme-presenter` 切换的宿主属性。`.fbd-root` 与 `.fbd-scope`（弹窗、下拉、toast 等 portal 也带这个类）都声明自己的 token 域，所以离开 `.fbd-root` 的玻璃浮层也能继承。
- **Liquid Glass v4 只读 `[data-theme]`（或 `html.dark`），不读 DSH 的 `body[data-ds-dark-theme]`**。`appearance.tsx` 的 `useDocumentTheme()` / `syncDocumentTheme()` 把 `ctx.theme` 解析后的 `scheme` 同步到 `<html data-theme data-appearance style.colorScheme>`，卸载时恢复原值；`.fbd-root` 同时带 `data-theme` / `data-appearance`。因此 DSH、独立预览与 Storybook 的暗色玻璃都走同一套官方判定，不再需要改 vendored 的 engine/controls。Tailwind 的 `dark:` variant 同时匹配 `body[data-ds-dark-theme]`、`[data-theme="dark"]` 与 `[data-appearance="dark"]`。
- 主题切换不能只改根背景：`dark:` 工具类（通过 `@custom-variant dark`）、`--dsw-alias-*` token、玻璃 WebGL 材质、portal 浮层与原生 `color-scheme` 要同步生效。

## Colors

**亮色（默认）**：页面底 `{colors.background}`（冷雾蓝白），主面板 `{colors.surface}`，嵌套面 `{colors.surfaceMuted}`，浮层 `{colors.overlay}`。主文字 `{colors.text}`、次文字 `{colors.textSecondary}`、说明 `{colors.textCaption}`。边框 `{colors.border}` / `{colors.borderStrong}`。品牌与焦点是 `{colors.primary}`；主按钮上的文字 `{colors.onPrimary}`。

**暗色（`body[data-ds-dark-theme]`）**：不是把亮色反过来，而是把冷雾蓝的蓝调沉到墨蓝底 `{colors.darkBackground}`，面板 `{colors.darkSurface}` / `{colors.darkSurfaceMuted}`，边框 `{colors.darkBorder}` / `{colors.darkBorderStrong}`。正文 `{colors.darkText}`、次文字 `{colors.darkTextSecondary}`、说明 `{colors.darkTextCaption}`。品牌色提亮为 `{colors.darkPrimary}`，成功/警告/错误也分别提亮。

**暗色边界（2026-12-28 审批稿）**：暗色块同时写入 `--glass-tint: #1b2d48`，把所有 clear glass 固定在 dark tone，避免同一页混出 light tone 的输入框 / 按钮。可操作控件的边线统一用 `--fbd-glass-btn-border`（`#5c7a9e`，对卡片 3.60:1），强边框 `--dsw-alias-border-l2` 为 `#587797`（3.42:1）；说明文字 `#9fb3cc`（7.44:1）、静默文字 `#879ab4`（5.56:1）。主按钮 `--fbd-btn-primary-bg` 为 `#3157e3`（hover `#3b61e6`），危险按钮 `--fbd-danger-solid` 为 `#c43229`。这些值对暗色背景的对比度目标为正文 ≥ 4.5:1、控件边界与焦点 ≥ 3:1。亮色调色板不变。

**语义色**（两套模式的对应值都在 `src/client/styles/artideck-tokens.css`）：

| 语义     | 亮色前景 / 底 / 边                                               | 暗色前景                   |
| -------- | ---------------------------------------------------------------- | -------------------------- |
| 成功     | `--fbd-fg-success` / `--fbd-success-bg` / `--fbd-success-border` | 取同名 token，自动为暗色值 |
| 警告     | `--fbd-fg-warn` / `--fbd-warn-bg` / `--fbd-warn-border`          | 同上                       |
| 错误     | `--fbd-fg-error` / `--fbd-error-bg` / `--fbd-error-border`       | 同上                       |
| 信息     | `--fbd-fg-info` / `--fbd-info-bg` / `--fbd-info-border`          | 同上                       |
| 中性     | `--fbd-fg-neutral` / `--fbd-neutral-bg` / `--fbd-neutral-border` | 同上                       |
| 等待验收 | `--fbd-awaiting-bg` + `--fbd-warn-*`                             | 同上                       |

**Liquid Glass**：`src/client/components/liquid-glass/` 已逐字节升级到官方 **v4.0.7**（`hybrid` 为默认玻璃，`liquid` 清透、`frosted` 磨砂；GlassCard 默认 `frosted`，可通过 `surface="liquid"` 保留旧外观）。玻璃控件只通过官方 props / className / `--glass-tint` 调样式，不修改 vendored 源码。`--fbd-glass-panel`、`--fbd-glass-panel-strong`、`--fbd-glass-border`、`--fbd-glass-input`、`--fbd-glass-btn`、`--fbd-glass-btn-hover`、`--fbd-glass-drawer` 供非玻璃面板与 composer 使用。亮色偏冷白，暗色偏深蓝并降低高光；不要把白色 `rgba` 直接写进组件。背景雾光是 `--fbd-ambient-1/2/3` 三个低饱和 radial。

**选择与焦点**（本次主题整理新增的语义 token）：`--fbd-choice-bg` / `--fbd-choice-border` / `--fbd-choice-shadow` 用于「可勾选的列表行」；`--fbd-focus-line`、`--fbd-focus-halo`、`--fbd-focus-hover`、`--fbd-focus-soft`、`--fbd-focus-weak`、`--fbd-focus-lift`、`--fbd-focus-glow` 按亮/暗分别取值，统一输入、Select、选项和 radio 的 halo；`--fbd-link-hover`、`--fbd-chip-orange-fg/bg/border`、`--fbd-progress-from`、`--fbd-danger-solid` 同理。

**Token 命名**：`--dsw-alias-*` 是与 DSH 宿主同名的别名（bg-base、bg-layer-1/2、bg-overlay、border-l1/l2、brand-primary、label-primary/secondary/caption、state-*），只允许在 `.fbd-root` / `.fbd-scope` 内覆盖；`--fbd-*` 是插件自己的语义（glass、chip、focus、choice、home、shadow 等）。`--fbd-mono` 是唯一等宽字体栈。

## Typography

页面 H1 用 `{typography.pageTitle}`（32px / 700 / -0.025em），窄屏（≤760px）降为 `{typography.pageTitleCompact}`（28px）。区块标题 `{typography.sectionTitle}`（15px / 600）；正文与表格 `{typography.body}`（13px，行高 1.5）；字段标签 `{typography.label}`（11.5px / 500）；辅助说明 `{typography.caption}`（11.5px，次要色或 caption 色）；路径、分支、ID、计数用 `{typography.mono}`，数字加 `font-variant-numeric: tabular-nums`。

字体栈：`Segoe UI → Microsoft YaHei → PingFang SC → system-ui → sans-serif`（Windows 优先）。中文必须保证 UTF-8 无乱码。正文层级最多三级，级别靠字号/重量/颜色区分，不靠斜体或全大写。

## Layout

内容容器最大宽 **1120px** 居中；页面左右留白 36px（≤1080px 为 22px，窄屏 18px）。页面结构统一为：`PageHeader`（面包屑胶囊 → H1 → 副标题/meta → 操作区：主题菜单、语言、GitHub、X、页面动作）→ 页签 → 内容。五个顶层页头（首页 hero 与四个内页 PageHeader）共用 `HeaderExternalLinks`；首页 `.fbd-home-top` 常开 flex-wrap，宽度不足时动作组整体换行；≤760px 主题 / 语言 / GitHub / X 一行，设置 / 关联项目下一行。**一行只用一个控件高度**：工具栏 40px（GlassButton md / 主题菜单），含 GlassSelect / GlassInput 的行 48px（lg），列表内小操作 32px（sm）；不要用 `h-*` / `scale-*` 硬改玻璃控件高度。相邻玻璃按钮间距 ≥8px，相关的一组用 `GlassButtonGroup`。

间距刻度是 4 / 8 / 12 / 16 / 24 / 36 的 4px 网格；卡片 padding 16–18px；卡片圆角 `{rounded.card}`；弹窗 `{rounded.dialog}`。布局在 1440、1024 与 390px 宽都能用，390px 不出现横向滚动；页头操作区可以换行。设置页为左侧分区导航 + 右侧 2 列字段网格，窄屏折叠为一列。

## Elevation & Depth

- **平实面板**：`--fbd-shadow` 一层大柔阴影 + 1px 内高光，`--fbd-shadow-pop` 用于真的浮在上面的一层；不要给每张卡套 `GlassCard`。
- **玻璃控件**：来自 `src/client/components/liquid-glass/` 的真实组件（WebGL 折射 + 高光边 + spring）。`GlassCard` 只用于汇总条；`GlassDialog` 用于模态；`GlassSelect` 用于选择；`GlassDropdownMenu` 用于行尾菜单与主题菜单。不要手写一套 CSS 玻璃仿品，也不要覆盖组件引擎内部。
- **背景**：`.fbd-root` 上 3 个 ambient radial（`--fbd-ambient-1/2/3`）+ `--dsw-alias-bg-base`。光晕只在背景，不与文字抢对比度。
- **焦点**：`--fbd-focus-line` + `--fbd-focus-halo` 的一圈软 halo；`--fbd-focus-ring` 是 3px 外环。禁止去掉键盘焦点。不能把焦点做成浏览器蓝色直角框。

## Shapes

- 玻璃按钮、GlassSelect、输入框、开关轨道：**胶囊**（`{rounded.pill}`）。
- 卡片：12px；列表选择行 11px；chip 6px；弹窗 38px（GlassDialog 的按钮也匹配这个圆角家族）。
- 状态 chip 是有语义色的圆角短标签，另有 dot 变体；不要用 GlassBadge 装长中文状态。
- 头像、图标用 `lucide-react`（线性、1.5–1.9 描边）；纯图标按钮必须有 `aria-label`。

## Components

- **页头外链（`HeaderExternalLinks`）**：GitHub → `https://github.com/baiwusanyu-c/feishu-bug-doctor`，X → `https://x.com/baiwusanyu`；只用图标（GitHub 18px / X 16px）的 40×40 GlassButton asChild 外链，`aria-label` + `title`，`target="_blank"` + `rel="noreferrer"`，就在语言之后、当前页动作之前。
- **GlassSelect（`GlassSelect`）**：`label` 自带可见标签（不再用外部 `<label htmlFor>` / `triggerId`，v4 的 trigger 不透传这些 hook）；48px 主表单尺寸，状态映射里的紧凑选择器为 32px、开发主分支选择器为 36px。触发器和选项列表共享同一个 `GlassPopup` 的折射和 spring。**触发规则弹窗的「规则类型」必须和状态名映射使用同一个 GlassSelect**，不要再出现原生 `<select>`。缺陷工作台的时间段筛选直接使用官方 `GlassSelect` 的 `search`（`搜索时间段`）与 `empty`，不再维护手写虚拟列表克隆。选项 hover/selected 使用品牌色文字 + `--fbd-brand-bg`，焦点用 `--fbd-focus-line` halo。
- **弹出层**：`GlassDialog` 的遮罩只读 token；`GlassDialog` 的玻璃底色来自库的 `--glass-tint`。`GlassDropdownMenu` 的触发器和菜单分别 popup；主题菜单的三个选项是 `role="menuitemradio"` + `aria-checked`，选中行用 `--fbd-brand-bg`。主题菜单用 anchored 展开（不写 `over="center"`），`collisionPadding` 为 12；打开时 trigger 留在原处，展开态的品牌环用 `::after` 绘制（GlassLayer 的 `[data-glass-ready]` 会清掉 host 的 border / box-shadow）。GitHub / X 两个页头外链**不绘制 hover 环**，只保留玻璃自身边缘与键盘 Tab 的焦点环。
- **缺陷分组与验收结论（`GlassTabs`）**：工作台的 6 个分组筛选是官方 `GlassTabs`（`size="md"` 32px，与搜索框、清理按钮同高），放在 `.fbd-group-tabs-scroll` 内横向滚动，窄屏不撑破页面；「你的验收」的通过/不通过是官方 `GlassTabs`（`size="lg"` 40px、`surface="liquid"`，选中态为清晰的白色/深灰药丸），下方显示当前结论说明。两者都是 UI SDK radiogroup（`role="radio"` + `aria-checked`，方向键可切换），测试按可访问名称查询，不再依赖自绘 `.gtab` / `.fbd-accept-choice` 和隐藏原生 radio。
- **验收/补充反馈 Composer（`FeedbackComposer`）**：行业 agent 输入框形态的**普通面板**（玻璃留给控件）：官方 `GlassButton` 回形针按钮 + 原生多行 textarea + 附件预览条。支持资源管理器选文件、Ctrl/⌘+V 粘贴图片/文件、拖入文件、逐个移除、附件 only 提交；单次 ≤8 个、单文件 ≤25MB、总计 ≤50MB，超限在面板内用 `role="alert"` 给出中文/英文错误。`Ctrl/⌘+Enter` 走表单同一条校验与提交路径。面板用 `--fbd-glass-input` / `--fbd-glass-btn-border` 与 `--fbd-focus-ring` 的圆角 halo；焦点态画在整个 composer 上（textarea 自身无边框、无方形 outline）。图片缩略图 64px、文件卡 240×64px，对齐 DSH 官方 composer 的几何尺寸。
- **选择列表行（`.fbd-import-item`）**：可勾选的等待导入需求行必须有可辨识的边界：`--fbd-choice-bg` 底、`--fbd-choice-border` 1px 边、`--fbd-choice-shadow` 内高光。选中时切到品牌边 + `--fbd-brand-bg`；每行内是 18px、6px 圆角的原生 checkbox（用 token 着色 + SVG 勾），禁用行降低透明度但不丢选中状态。
- **按钮**：`ActionButton` 包装真正的 `GlassButton`。主色 `tone="primary"`、危险 `tone="danger"` 用 tinted material；`clear` 用于次要操作。`fbd-gbtn-danger` 的底色取 `--fbd-danger-solid`。最小 32px 高，文本永远不换行。插件没有引入 Tailwind preflight，所以 `overrides.css` 的 scoped reset 必须把原生 `<button>` 的 `appearance` / `background-color` / `background-image` 清掉——官方 `GlassTabs` 的未选中项是原生 `<button>`，否则会在亮/暗模式露出浏览器 `buttonface` 灰底并让选中态失去对比。
- **芯片**：Chip 语义色见 `--fbd-*-fg/bg/border`；待验收用黄、通过用绿、无法修复用红、已忽略用中性灰。
- **设置页**：默认值 2 列；「提交标题附带需求 ID」是真实的 `Switch`（`role=switch`）—— 开启时修复提交 / 返工提交必须形如 `fix(<scope>): <描述>[<需求id>]`（runner 会校验并在必要时 amend）；关闭时不再要求、不追加 `[需求id]` 后缀，也不改写已有提交。验收合并提交同理。默认开启，兼容旧行为。
- **数据密度**：行高约 56px 的卡片行，13/14px 正文，分组吸顶，图标 13–15px；`全部`、`搜索`、`筛选` 使用 48px 玻璃控件行。

## Do's and Don'ts

**Do**

- 只使用语义 token（`--dsw-alias-*` / `--fbd-*`）与 CSS 变量；新增颜色先加进 `artideck-tokens.css` 的亮/暗两块，再在组件里引用。
- 让玻璃控件继续由 `liquid-glass` 组件渲染；通过 props / className / `--glass-tint` 调样式。主题变化由 `useDocumentTheme()` / `syncDocumentTheme()` 写到 `<html data-theme>`，并同步 `.fbd-root` 的 `data-theme` / `data-appearance`；不要重新引入 vendored 引擎补丁。
- 使用 `appearance`（来自 DSH 的 `ctx.theme`）和 `ThemeMenu` 共享主题偏好；不要在插件里另存一套 `localStorage` 主题（仅 `src/client/dev/main.tsx` 的独立预览例外）。
- 交互控件保留键盘焦点、`aria-label`、`aria-checked`、`role="switch"` 等 a11y 语义；弹窗由 `GlassDialog` 负责 focus trap 与 Esc。
- 数字对齐用 `tabular-nums`；本地化文案走 i18n（所有新文案同时补 `en` 与 `zh` 自动字典），中文写入用 UTF-8。

**Don't**

- 不要在组件/内联 style 里写死亮色或暗色的 hex；不要用 `!important` 去覆盖玻璃引擎的折射/阴影（只用它已有的 className 钩子）。
- 不要把原生 `<select>` 再带回来作为触发规则的下拉框；也不要把 GlassSelect 的可见值改成幽灵文本。
- 不要把 checkbox 做成和背景同色的隐形边框；不要移除 `--fbd-choice-border` 的可辨识对比。
- 不要在 `system` 模式下只监听一次 `prefers-color-scheme` 而不处理变化；不要把 `preference` 当 `active.colorScheme`（`system` 不是颜色）。
- 不要把主题状态从 `data-appearance` 的 Storybook 约定带进生产：生产只认 DSH 的 `body[data-ds-dark-theme]` 与其主题服务。
