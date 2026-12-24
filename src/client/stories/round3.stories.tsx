import type { Meta, StoryObj } from '@storybook/react-vite';
import { BugDoctorStory } from './story-harness';
import type { AppRoute } from '@/lib/route';

/**
 * Round-3 feedback:
 *  - trigger-row menu is visible (the old asChild trigger lost the glass anchor → inner list opacity 0);
 *  - requirement-card dead overflow menu removed; 移出项目 is a red tinted glass button;
 *  - confirm dialog actions are both 40px and red-tinted where destructive;
 *  - scheduler note is centered at the bottom; picker focus uses a rounded halo, not a square outline.
 */
const meta: Meta = {
  title: '06 第三轮反馈/弹层、销毁色与选择器',
  parameters: { fbdRoot: false },
};
export default meta;
type Story = StoryObj;

const requirements: AppRoute = { page: 'project', projectId: 'proj-panda', tab: 'requirements' };
const board: AppRoute = { page: 'project', projectId: 'proj-panda', tab: 'board' };
const runs: AppRoute = { page: 'project', projectId: 'proj-panda', tab: 'runs' };
const wait = (ms = 80): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const TriggerActionMenu: Story = {
  name: 'P2 · 触发规则菜单（编辑 / 删除，可见）',
  render: () => <BugDoctorStory route={requirements} />,
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('button[aria-label*="触发规则"][aria-label*="更多操作"]')?.click();
    await wait(450);
  },
};

export const RequirementCardNoMenu: Story = {
  name: 'P2 · 需求卡去掉失效的三点菜单 / 红色移出项目',
  render: () => <BugDoctorStory route={requirements} />,
};

export const RemoveProjectConfirm: Story = {
  name: 'P2 · 移出项目确认（红色液态玻璃 + 等大按钮）',
  render: () => <BugDoctorStory route={requirements} />,
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[data-testid="remove-project-button"]')?.click();
    await wait(400);
  },
};

export const RequirementsBottomClean: Story = {
  name: 'P2 · 底部不再堆叠多余说明文案',
  render: () => <BugDoctorStory route={requirements} />,
  play: async ({ canvasElement }) => {
    const scroller = canvasElement.querySelector<HTMLElement>('#fbd-scroll');
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    await wait(500);
  },
};

export const RunsFilterFocus: Story = {
  name: 'P5 · 触发/需求筛选（液态玻璃下拉，焦点光环）',
  render: () => <BugDoctorStory route={runs} />,
  play: async ({ canvasElement }) => {
    const select = canvasElement.querySelector<HTMLElement>('[data-testid="trigger-filter"] [role="combobox"]');
    select?.focus();
    await wait(350);
  },
};

export const BoardPickerFocus: Story = {
  name: 'P3 · 需求 / 轮次下拉（液态玻璃，焦点光环）',
  render: () => <BugDoctorStory route={board} />,
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[data-testid="requirement-picker"] [role="combobox"]')?.focus();
    await wait(350);
  },
};
