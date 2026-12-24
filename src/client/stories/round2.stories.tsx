import type { Meta, StoryObj } from '@storybook/react-vite';
import { BugDoctorStory } from './story-harness';
import type { AppRoute } from '@/lib/route';

/**
 * Round-2 feedback:
 *  - add-requirement glass input with no white outer shell; compact branch picker;
 *  - status mappings use real liquid-glass selects;
 *  - manual pull is available from a requirement card;
 *  - masked password fields, trimmed settings copy, right-aligned verification results;
 *  - settings nav scrolls only the inner scroller (no blank page);
 *  - clickable text actions are brand blue.
 */
const meta: Meta = {
  title: '05 第二轮反馈/交互细节',
  parameters: { fbdRoot: false },
};
export default meta;
type Story = StoryObj;

const requirements: AppRoute = { page: 'project', projectId: 'proj-panda', tab: 'requirements' };
const settings: AppRoute = { page: 'settings' };
const wait = (ms = 80): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function scrollToTestId(canvas: HTMLElement, testId: string): void {
  const scroller = canvas.querySelector<HTMLElement>('#fbd-scroll');
  const target = canvas.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (!scroller || !target) return;
  scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16;
}

export const RequirementsAddBar: Story = {
  name: 'P2 · 需求输入框（无白色外壳）',
  render: () => <BugDoctorStory route={requirements} />,
  play: async ({ canvasElement }) => {
    scrollToTestId(canvasElement, 'add-requirement-bar');
    await wait(250);
  },
};

export const RequirementsBranchPicker: Story = {
  name: 'P2 · 开发主分支下拉（36px 触发 / 280px 列表）',
  render: () => <BugDoctorStory route={requirements} />,
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('.fbd-branch-select [role="combobox"]')?.click();
    await wait(450);
  },
};

export const RequirementsStatusMap: Story = {
  name: 'P2 · 状态名映射（液态玻璃下拉）',
  render: () => <BugDoctorStory route={requirements} />,
  play: async ({ canvasElement }) => {
    scrollToTestId(canvasElement, 'status-map');
    await wait(250);
    canvasElement.querySelector<HTMLElement>('.fbd-status-select [role="combobox"]')?.click();
    await wait(450);
  },
};

export const ManualPullPending: Story = {
  name: 'P2 → P3b · 手动拉取待处理并进入待修复池',
  render: () => <BugDoctorStory route={requirements} />,
  play: async ({ canvasElement }) => {
    const pull = canvasElement.querySelector<HTMLElement>('[data-testid="manual-pull-712374811"]');
    pull?.click();
    await wait(650);
  },
};

export const SettingsPasswordMask: Story = {
  name: 'P6 · 密码掩码 + 精简文案（无尾号）',
  render: () => <BugDoctorStory route={settings} />,
};

export const SettingsVerifyRightAligned: Story = {
  name: 'P6 · 验证结果靠按钮右侧对齐',
  render: () => <BugDoctorStory route={settings} />,
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[data-testid="verify-feishu"]')?.click();
    await wait(260);
  },
};

export const SettingsNavDefaults: Story = {
  name: 'P6 · 左侧「诊治默认值」只滚动内层，不出现空白长页',
  render: () => <BugDoctorStory route={settings} />,
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[data-testid="settings-nav-defaults"]')?.click();
    await wait(700);
  },
};

export const ProjectsBlueTextActions: Story = {
  name: 'P1 · 文字按钮全部品牌蓝（配置调度 / 进入工作台）',
  render: () => <BugDoctorStory route={{ page: 'projects' }} />,
};
