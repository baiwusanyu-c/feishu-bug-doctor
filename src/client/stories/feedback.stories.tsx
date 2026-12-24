import type { Meta, StoryObj } from '@storybook/react-vite';
import { BugDoctorStory } from './story-harness';
import type { AppRoute } from '@/lib/route';

/**
 * Round-1 feedback states:
 *  - add-project dialog: native folder picker entry + equal-sized 取消/确定 + single-step add;
 *  - verification output rows below fixed action rows (Feishu / Codeup / GitHub / notify);
 *  - text fields focus with no blue outline and no cast shadow.
 */
const meta: Meta = {
  title: '04 反馈修复/交互与布局',
  parameters: {
    fbdRoot: false,
  },
};
export default meta;
type Story = StoryObj;

const settings: AppRoute = { page: 'settings' };
const wait = (ms = 80): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function clickTestId(canvas: HTMLElement, testId: string): void {
  const el = canvas.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`missing [data-testid="${testId}"]`);
  el.click();
}

function scrollToTestId(canvas: HTMLElement, testId: string): void {
  const scroller = canvas.querySelector<HTMLElement>('#fbd-scroll');
  const target = canvas.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (!scroller || !target) return;
  scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16;
}

export const AddProjectDialog: Story = {
  name: '添加项目弹窗 · 系统文件夹选择器',
  render: () => <BugDoctorStory route={{ page: 'projects' }} initialDialog={{ kind: 'add-project', prefill: '' }} />,
};

export const AddProjectPicked: Story = {
  name: '添加项目弹窗 · 已通过选择文件夹填入路径',
  render: () => (
    <BugDoctorStory
      route={{ page: 'projects' }}
      initialDialog={{ kind: 'add-project', prefill: 'D:\\chapanda-project\\picked-project' }}
    />
  ),
};

export const SettingsVerificationLayout: Story = {
  name: '设置 · 验证结果固定在操作行下方',
  render: () => <BugDoctorStory route={settings} />,
  play: async ({ canvasElement }) => {
    clickTestId(canvasElement, 'verify-feishu');
    await wait(160);
    // Scroll only the plugin's own scroller (scrollIntoView also moves DSH's overflow-hidden root).
    scrollToTestId(canvasElement, 'settings-card-platform');
    await wait(100);
    clickTestId(canvasElement, 'verify-codeup');
    await wait(160);
    clickTestId(canvasElement, 'verify-github');
    await wait(160);
    scrollToTestId(canvasElement, 'settings-card-notify');
    await wait(100);
    clickTestId(canvasElement, 'send-test-notify');
    await wait(220);
  },
};

export const SettingsInputFocus: Story = {
  name: '设置 · 输入框聚焦（柔和光环 / 无蓝色方框 / 无重阴影）',
  render: () => <BugDoctorStory route={settings} />,
  play: async ({ canvasElement }) => {
    const input = canvasElement.querySelector<HTMLInputElement>('[data-testid="secret-input-feishuMcpToken"]');
    input?.focus();
    await wait(200);
  },
};
