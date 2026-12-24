import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { BugDoctorApp } from '@/App';
import type { AppRoute } from '@/lib/route';
import { createDemoSnapshot } from '@/lib/fixtures';
import { MockBugDoctorApi } from '@/lib/mockApi';
import type { BugDoctorApi, Snapshot, SnapshotFrame } from '@/types';
import { BugDoctorStory } from './story-harness';

/*
 * 03 空态与异常 — the state matrix (empty / loading / errors) with the real App.
 * The snapshots are derived from createDemoSnapshot(); the mock stays stateful so actions work.
 */

function emptySnapshot(): Snapshot {
  const base = createDemoSnapshot();
  return {
    ...base,
    rev: base.rev + 10,
    projects: [],
    requirements: [],
    triggers: [],
    runs: [],
    bugs: [],
    pendingPool: {},
    pendingSyncedAt: {},
    health: {},
  };
}

function noRequirementSnapshot(): Snapshot {
  const base = createDemoSnapshot();
  return {
    ...base,
    rev: base.rev + 10,
    requirements: [],
    triggers: [],
    runs: [],
    bugs: [],
    pendingPool: {},
    pendingSyncedAt: {},
    health: {},
  };
}

function emptyBoardSnapshot(): Snapshot {
  const base = createDemoSnapshot();
  return {
    ...base,
    rev: base.rev + 10,
    runs: [],
    bugs: [],
    pendingPool: {},
    pendingSyncedAt: {},
    health: {},
  };
}

/** Never emits a frame → AppShell stays in the SkeletonPage state. */
class LoadingMockApi extends MockBugDoctorApi {
  override watchSnapshot(signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
  }
}

/** First load fails: no snapshot, streamError set → "无法读取 Bug 医生的数据" EmptyState. */
class OfflineMockApi extends MockBugDoctorApi {
  override async watchSnapshot(): Promise<void> {
    throw new Error('Host 没有响应：fetch failed（模拟）');
  }
}

/** Emits the first snapshot, then rejects → keeps the snapshot and shows the reconnect banner. */
class StreamBrokenApi extends MockBugDoctorApi {
  override watchSnapshot(signal: AbortSignal, onFrame: (frame: SnapshotFrame) => void): Promise<void> {
    void super.watchSnapshot(signal, onFrame);
    return Promise.reject(new Error('Host 连接已断开（模拟）'));
  }
}

function DirectApp({
  createApi,
  route,
  snapshot,
}: {
  createApi: () => BugDoctorApi;
  route: AppRoute;
  snapshot?: Snapshot;
}) {
  const [api] = useState(createApi);
  return <BugDoctorApp api={api} initialSnapshot={snapshot} initialRoute={route} syncHash={false} />;
}

const meta: Meta = {
  title: '03 空态与异常',
  parameters: {
    fbdRoot: false,
  },
};

export default meta;
type Story = StoryObj;

export const EmptyProjects: Story = {
  name: '空态 · P1 还没有关联项目',
  render: () => <BugDoctorStory route={{ page: 'projects' }} snapshot={emptySnapshot()} />,
};

export const EmptyRequirements: Story = {
  name: '空态 · P2 项目还没有关联需求',
  render: () => (
    <BugDoctorStory
      route={{ page: 'project', projectId: 'proj-panda', tab: 'requirements' }}
      snapshot={noRequirementSnapshot()}
    />
  ),
};

export const EmptyBoard: Story = {
  name: '空态 · P3 还没有可验收的缺陷（无 run）',
  render: () => (
    <BugDoctorStory
      route={{ page: 'project', projectId: 'proj-panda', tab: 'board', reqId: 'req-712374811', group: 'acceptance' }}
      snapshot={emptyBoardSnapshot()}
    />
  ),
};

export const LoadingSkeleton: Story = {
  name: '加载中 · 骨架屏（无快照）',
  render: () => <DirectApp createApi={() => new LoadingMockApi()} route={{ page: 'projects' }} />,
};

export const HostUnreachable: Story = {
  name: '错误 · Host 无响应（首次加载失败）',
  render: () => <DirectApp createApi={() => new OfflineMockApi()} route={{ page: 'projects' }} />,
};

export const StreamInterrupted: Story = {
  name: '错误 · 实时连接中断（保留最近快照）',
  render: () => {
    const snapshot = createDemoSnapshot();
    return (
      <DirectApp createApi={() => new StreamBrokenApi(snapshot)} route={{ page: 'projects' }} snapshot={snapshot} />
    );
  },
};

export const FeishuTokenInvalid: Story = {
  name: '异常 · 飞书 Token 失效（P1 健康横幅）',
  render: () => {
    const snapshot = createDemoSnapshot();
    snapshot.health = {
      feishuTokenInvalid: true,
      message: '飞书项目 MCP 返回 401：Token 可能已过期。请到设置重新粘贴或从全局 MCP 导入。',
      updatedAt: snapshot.now,
    };
    return <BugDoctorStory route={{ page: 'projects' }} snapshot={snapshot} />;
  },
};

export const GateFailed: Story = {
  name: '异常 · 门禁失败（P3 gate_failed 轮次）',
  render: () => (
    <BugDoctorStory
      route={{
        page: 'project',
        projectId: 'proj-panda',
        tab: 'board',
        reqId: 'req-712374811',
        runKey: '712374811@2026-12-22',
        group: 'acceptance',
      }}
    />
  ),
};

export const TrellisMissing: Story = {
  name: '异常 · Trellis 未初始化（P2 调度停用）',
  render: () => <BugDoctorStory route={{ page: 'project', projectId: 'proj-web', tab: 'requirements' }} />,
};
