import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { AppearanceProvider, type AppearancePreference } from '@/appearance';
import { HeaderExternalLinks } from '@/components/HeaderExternalLinks';
import { ThemeMenu } from '@/components/ThemeMenu';
import { createDemoSnapshot, DEMO_BUG_KEY, DEMO_PROJECT_ID, DEMO_REQ_ID } from '@/lib/fixtures';
import { BugDoctorStory } from './story-harness';

/**
 * Covers the 2026-12-28 UI follow-up that previously had no Storybook surface:
 *  - the shared GitHub/X header links next to the theme menu;
 *  - the anchored theme menu (it needs an AppearanceProvider; without one it returns null);
 *  - a timeline detail over 500 code points so the collapsed summary and expand toggle are visible;
 *  - the accepted-board cleanup entry points (bulk confirmation and the accepted drawer).
 */
const meta: Meta = {
  title: '08 页头、主题、时间线与清理',
};
export default meta;
type Story = StoryObj;

const wait = (ms = 80): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function HeaderActionsBoard() {
  const [preference, setPreference] = useState<AppearancePreference>('system');
  const scheme = preference === 'dark' ? 'dark' : 'light';
  return (
    <AppearanceProvider value={{ preference, scheme, setPreference }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: 24 }}>
        <ThemeMenu />
        <HeaderExternalLinks />
      </div>
    </AppearanceProvider>
  );
}

export const HeaderActions: Story = {
  name: '页头操作区 · 主题菜单 + GitHub / X',
  render: () => <HeaderActionsBoard />,
};

export const ThemeMenuOpen: Story = {
  name: '主题菜单 · anchored 展开与选中态',
  render: () => <HeaderActionsBoard />,
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[data-testid="theme-menu-trigger"]')?.click();
    await wait(450);
  },
};

export const TimelineLongDetail: Story = {
  name: '时间线 · 超过 500 字折叠，展开看全部',
  parameters: { fbdRoot: false },
  render: () => {
    const snapshot = structuredClone(createDemoSnapshot());
    const bug = snapshot.bugs.find((item) => item.bugKey === DEMO_BUG_KEY);
    const phase = bug?.phases[0];
    if (phase) {
      phase.detail = [
        '自检补充记录：核对 1440 / 1024 / 390 宽度下的表格列宽、导出分页与空态。'.repeat(14),
        '折叠时这段文字不应出现在 DOM 中；展开后可以看到完整结尾。',
      ].join('\n\n');
    }
    return (
      <BugDoctorStory
        route={{
          page: 'project',
          projectId: DEMO_PROJECT_ID,
          tab: 'board',
          reqId: DEMO_REQ_ID,
          group: 'acceptance',
          bugKey: DEMO_BUG_KEY,
        }}
        snapshot={snapshot}
      />
    );
  },
};

export const AcceptedBulkCleanup: Story = {
  name: '已通过 · 批量清理入口与确认',
  parameters: { fbdRoot: false },
  render: () => (
    <BugDoctorStory
      route={{
        page: 'project',
        projectId: DEMO_PROJECT_ID,
        tab: 'board',
        reqId: DEMO_REQ_ID,
        group: 'accepted',
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[data-testid="cleanup-all-worktrees"]')?.click();
    await wait(400);
  },
};

export const AcceptedDrawerCleanup: Story = {
  name: '已通过抽屉 · 清理按钮与说明同排',
  parameters: { fbdRoot: false },
  render: () => (
    <BugDoctorStory
      route={{
        page: 'project',
        projectId: DEMO_PROJECT_ID,
        tab: 'board',
        reqId: DEMO_REQ_ID,
        group: 'accepted',
        bugKey: 'proj-panda:7897944701',
      }}
    />
  ),
};
