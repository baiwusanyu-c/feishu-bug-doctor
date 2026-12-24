import { GlassTabs } from './liquid-glass/glass-tabs';
import { useApp } from '../state/AppContext';
import type { Project, Snapshot } from '../types';
import type { ProjectTab } from '../lib/route';
import { countAwaitingAcceptance } from '../lib/format';

/**
 * Page-level tabs: GlassTabs (the real liquid-glass segmented control). Group filters inside
 * the board are a second, lighter control and stay plain buttons.
 */
export function ProjectTabs({
  project,
  snapshot,
  active,
}: {
  project: Project;
  snapshot: Snapshot;
  active: ProjectTab;
}) {
  const { actions } = useApp();
  const boardCount = countAwaitingAcceptance(snapshot, project.id);
  return (
    <nav className="fbd-page-tabs" aria-label="项目视图">
      <GlassTabs<ProjectTab>
        aria-label="项目视图"
        size="lg"
        value={active}
        onValueChange={(tab) => actions.openProjectTab(project.id, tab)}
        options={[
          { value: 'requirements', label: '需求与调度' },
          {
            value: 'board',
            label: (
              <span className="fbd-tab-label">
                缺陷工作台
                {boardCount > 0 && <span className="fbd-tab-count">{boardCount}</span>}
              </span>
            ),
          },
          { value: 'runs', label: '运行历史' },
        ]}
      />
    </nav>
  );
}
