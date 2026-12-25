import type { Meta, StoryObj } from '@storybook/react-vite';
import { BugDoctorStory } from './story-harness';
import type { AppRoute } from '@/lib/route';
import { createDemoSnapshot } from '@/lib/fixtures';

/**
 * P1–P6: the real production `BugDoctorApp` at each deep link, over a fresh stateful
 * MockBugDoctorApi. Every story is interactive: mutate, accept/reject, switch tabs, etc.
 */
const meta: Meta = {
  title: '01 业务页面',
  parameters: {
    // App renders its own `.fbd-root`; the preview decorator only supplies the frame + theme.
    fbdRoot: false,
  },
};

export default meta;
type Story = StoryObj;

const board = (extra: Partial<Extract<AppRoute, { page: 'project' }>> = {}): AppRoute => ({
  page: 'project',
  projectId: 'proj-panda',
  tab: 'board',
  reqId: 'req-712374811',
  ...extra,
});

export const P1Projects: Story = {
  name: 'P1 项目列表',
  render: () => <BugDoctorStory route={{ page: 'projects' }} />,
};

export const P2Requirements: Story = {
  name: 'P2 需求与调度',
  render: () => <BugDoctorStory route={{ page: 'project', projectId: 'proj-panda', tab: 'requirements' }} />,
};

export const P3BoardAcceptance: Story = {
  name: 'P3 缺陷工作台（待验收）',
  render: () => <BugDoctorStory route={board({ group: 'acceptance' })} />,
};

export const P3bPendingFix: Story = {
  name: 'P3b 待修复',
  render: () => <BugDoctorStory route={board({ group: 'pending' })} />,
};

export const P4AcceptanceDrawer: Story = {
  name: 'P4 验收抽屉',
  render: () => (
    <BugDoctorStory
      route={board({
        group: 'acceptance',
        bugKey: 'proj-panda:7897944646',
      })}
    />
  ),
};

export const P5RunHistory: Story = {
  name: 'P5 运行历史',
  render: () => <BugDoctorStory route={{ page: 'project', projectId: 'proj-panda', tab: 'runs' }} />,
};

export const P6Settings: Story = {
  name: 'P6 设置',
  render: () => <BugDoctorStory route={{ page: 'settings' }} />,
};

/* ---- extra board groups: easy to reach from the group tabs, kept one-click here for review ---- */

export const P3BoardFixing: Story = {
  name: 'P3 缺陷工作台（修复中）',
  render: () => <BugDoctorStory route={board({ group: 'fixing' })} />,
};

export const P3BoardFixingInterrupted: Story = {
  name: 'P3 缺陷工作台（修复中 · 中断待继续）',
  render: () => {
    const snapshot = structuredClone(createDemoSnapshot());
    const bug = snapshot.bugs.find((b) => b.bugId === '7897944820');
    if (bug) {
      bug.status = 'interrupted';
      bug.acceptanceStatus = 'rejected';
      bug.acceptanceFeedback = '虚线颜色应该和 text-on-surface-secondary 一致';
      bug.reason = '用户终止 · 本次 session 已取消';
      bug.statusDetail = bug.reason;
      bug.elapsedLabel = '已终止';
    }
    return <BugDoctorStory route={board({ group: 'fixing' })} snapshot={snapshot} />;
  },
};

export const P3BoardAccepted: Story = {
  name: 'P3 缺陷工作台（已通过）',
  render: () => <BugDoctorStory route={board({ group: 'accepted' })} />,
};

export const P3BoardUnfixable: Story = {
  name: 'P3 缺陷工作台（无法修复）',
  render: () => <BugDoctorStory route={board({ group: 'unfixable' })} />,
};

export const P3BoardIgnored: Story = {
  name: 'P3 缺陷工作台（已忽略 / 已跳过）',
  render: () => <BugDoctorStory route={board({ group: 'ignored' })} />,
};
