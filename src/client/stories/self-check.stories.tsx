import type { Meta, StoryObj } from '@storybook/react-vite';
import { BugDoctorStory } from './story-harness';
import { createDemoSnapshot, DEMO_REQ_ID } from '@/lib/fixtures';
import type { AppRoute } from '@/lib/route';

/**
 * Self-check prompt surfaces: global settings, project override states and the three bug-level
 * entry points. They mount the production dialog over the stateful mock API, so saving / restoring
 * / continuing can be exercised directly in Storybook.
 */
const meta: Meta = {
  title: '02 自检提示词',
  parameters: { fbdRoot: false },
};

export default meta;
type Story = StoryObj;

const wait = (ms = 80): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const board = (group: 'pending' | 'fixing' | 'acceptance'): Extract<AppRoute, { page: 'project' }> => ({
  page: 'project',
  projectId: 'proj-panda',
  tab: 'board',
  reqId: DEMO_REQ_ID,
  group,
});

export const GlobalSettings: Story = {
  name: '设置 · 全局自检提示词',
  render: () => <BugDoctorStory route={{ page: 'settings' }} />,
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[data-testid="settings-nav-self-check"]')?.click();
    await wait(450);
  },
};

export const ProjectInherited: Story = {
  name: '项目自检弹窗 · 继承全局',
  render: () => (
    <BugDoctorStory
      route={{ page: 'projects' }}
      initialDialog={{ kind: 'self-check', target: { kind: 'project', projectId: 'proj-data' } }}
    />
  ),
};

export const ProjectCustom: Story = {
  name: '项目自检弹窗 · 项目自定义',
  render: () => (
    <BugDoctorStory
      route={{ page: 'projects' }}
      initialDialog={{ kind: 'self-check', target: { kind: 'project', projectId: 'proj-panda' } }}
    />
  ),
};

export const ManualSelfCheck: Story = {
  name: '立即诊治 · 预填项目自检',
  render: () => (
    <BugDoctorStory
      route={board('pending')}
      initialDialog={{
        kind: 'self-check',
        target: { kind: 'manual', bugKey: 'proj-panda:7897944705' },
      }}
    />
  ),
};

export const ReworkSelfCheck: Story = {
  name: '返工 · 沿用上一次 Bug 自检提示词',
  render: () => (
    <BugDoctorStory
      route={board('acceptance')}
      initialDialog={{
        kind: 'self-check',
        target: {
          kind: 'rework',
          bugKey: 'proj-panda:7897944646',
          feedback: '第 2 页列头仍然错位；1024 宽度下右侧被截断。',
        },
      }}
    />
  ),
};

export const ContinueSelfCheck: Story = {
  name: '中断续修 · 预填上一次 Bug 自检提示词',
  render: () => {
    const snapshot = createDemoSnapshot();
    const bug = snapshot.bugs.find((item) => item.bugId === '7897944820');
    if (bug) {
      bug.status = 'interrupted';
      bug.acceptanceStatus = null;
      bug.acceptanceFeedback = null;
      bug.reason = '用户终止 · 本次 session 已取消';
      bug.statusDetail = bug.reason;
      bug.elapsedLabel = '已终止';
      bug.selfCheckPrompt = `${bug.selfCheckPrompt ?? snapshot.projects[0]?.selfCheckPrompt ?? ''}\n\n10. **本次重点**：回归 1366 宽度下顶部菜单换行。`;
    }
    return (
      <BugDoctorStory
        route={board('fixing')}
        snapshot={snapshot}
        initialDialog={{
          kind: 'self-check',
          target: { kind: 'continue', bugKey: 'proj-panda:7897944820', note: '继续完成被中断的修复' },
        }}
      />
    );
  },
};
