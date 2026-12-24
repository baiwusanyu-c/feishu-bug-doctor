import type { Meta, StoryObj } from '@storybook/react-vite';
import { BugDoctorStory } from './story-harness';
import type { AppRoute } from '@/lib/route';

/**
 * Round-4 feedback:
 *  - board requirement/run pickers and run-history filters use the same liquid-glass select as
 *    the status mapping select;
 *  - right-side verification results hang from the right (icon on the right, text ends at the
 *    button's right edge);
 *  - redundant footer copy is gone (projects / requirements / settings).
 */
const meta: Meta = {
  title: '07 第四轮反馈/玻璃选择器与结果对齐',
  parameters: { fbdRoot: false },
};
export default meta;
type Story = StoryObj;

const board: AppRoute = { page: 'project', projectId: 'proj-panda', tab: 'board' };
const runs: AppRoute = { page: 'project', projectId: 'proj-panda', tab: 'runs' };
const settings: AppRoute = { page: 'settings' };
const wait = (ms = 80): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const BoardGlassPickers: Story = {
  name: 'P3 · 需求 / 轮次（液态玻璃下拉）',
  render: () => <BugDoctorStory route={board} />,
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[data-testid="requirement-picker"] [role="combobox"]')?.click();
    await wait(450);
  },
};

export const RunsGlassFilters: Story = {
  name: 'P5 · 触发筛选（液态玻璃下拉）',
  render: () => <BugDoctorStory route={runs} />,
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[data-testid="trigger-filter"] [role="combobox"]')?.click();
    await wait(450);
  },
};

export const SettingsResultHangsRight: Story = {
  name: 'P6 · 验证结果从右侧按钮垂下（图标靠右）',
  render: () => <BugDoctorStory route={settings} />,
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[data-testid="verify-feishu"]')?.click();
    await wait(500);
  },
};
