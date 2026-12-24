import { useState } from 'react';
import { BugDoctorApp } from '@/App';
import { MockBugDoctorApi } from '@/lib/mockApi';
import { createDemoSnapshot } from '@/lib/fixtures';
import type { AppRoute } from '@/lib/route';
import type { Snapshot } from '@/types';
import type { AppState, DialogState } from '@/state/appReducer';
import type { PickDirectory } from '@/directory-picker';

export interface BugDoctorStoryProps {
  /** Deep link the app opens on. Hash routing is off: the story owns the initial state. */
  route: AppRoute;
  /** Defaults to the full fixtures seed; pass an edited clone for empty/error states. */
  snapshot?: Snapshot;
  /** Optional initial board group (applied once after the first snapshot). */
  initialGroup?: AppState['group'] | null;
  /** Open a dialog on first paint for dialog-specific stories. */
  initialDialog?: DialogState | null;
  /** Deterministic stand-in for the native DSH folder chooser. */
  pickDirectory?: PickDirectory;
}

/**
 * Mounts the real production `BugDoctorApp` over a fresh stateful `MockBugDoctorApi`.
 * Every mount gets its own API instance, so accept / reject / ignore / trigger edits in one story
 * never leak into another. The story stays interactive because all 35 methods are implemented.
 */
const defaultPickDirectory: PickDirectory = async () => 'D:\\chapanda-project\\picked-project';

export function BugDoctorStory({
  route,
  snapshot,
  initialGroup,
  initialDialog,
  pickDirectory = defaultPickDirectory,
}: BugDoctorStoryProps) {
  const [instance] = useState(() => {
    const initial = snapshot ?? createDemoSnapshot();
    return { snapshot: initial, api: new MockBugDoctorApi(initial) };
  });

  return (
    <BugDoctorApp
      api={instance.api}
      initialSnapshot={instance.snapshot}
      initialRoute={route}
      initialGroup={initialGroup ?? null}
      initialDialog={initialDialog ?? null}
      pickDirectory={pickDirectory}
      syncHash={false}
    />
  );
}
