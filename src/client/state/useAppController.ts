import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import { toast } from '@/toast';
import {
  type Bug,
  type BugDoctorApi,
  BugDoctorApiError,
  type Project,
  type ProjectProbe,
  type Requirement,
  type RunSummary,
  type SaveCredentialInput,
  type SettingsPatch,
  type SettingsView,
  type Snapshot,
  type Trigger,
  type TriggerInput,
  type UpdateRequirementInput,
  type VerifyResult,
} from '../types';
import { currentHash, parseRoute, routeToHash, type AppRoute, type ProjectTab } from '../lib/route';
import { useI18n } from '../i18n';
import {
  activeRequirementId,
  activeTimeBucket,
  appReducer,
  createInitialState,
  findBugInState,
  type AppAction,
  type AppState,
  type ConfirmAction,
  type DialogState,
  type SettingsSection,
} from './appReducer';
import {
  bugChip,
  describeTrigger,
  formatShortDate,
  formatSyncTime,
  isRequirementBound,
  latestRunForRequirement,
  platformShort,
  resolveRequirement,
  runSummaryTitle,
  timeBucketOf,
} from '../lib/format';

export interface UseAppControllerOptions {
  initialSnapshot?: Snapshot | null;
  initialRoute?: AppRoute;
  initialGroup?: AppState['group'] | null;
  initialDialog?: DialogState | null;
  /** Tests and Storybook turn hash routing off so they fully own initial state. */
  syncHash?: boolean;
}

export interface AppActions {
  navigate(route: AppRoute): void;
  goProjects(): void;
  goSettings(section?: SettingsSection): void;
  openProject(projectId: string): void;
  openProjectTab(projectId: string, tab: ProjectTab): void;
  openBoard(reqId: string, opts?: { runKey?: string | null; group?: AppState['group']; bugKey?: string }): void;
  openRun(run: RunSummary): void;
  selectRequirement(reqId: string): void;
  selectTimeBucket(reqId: string, bucket: string | null): void;
  setGroup(group: AppState['group']): void;
  setSearch(search: string): void;
  openBug(bugKey: string): void;
  closeBug(): void;
  closeDialog(): void;
  setSettingsSection(section: SettingsSection): void;

  refreshPending(reqId: string, force?: boolean): Promise<void>;
  startManualFix(bugKey: string, note?: string, selfCheckPrompt?: string): Promise<boolean>;
  acceptBug(bugKey: string): Promise<boolean>;
  retryTransition(bugKey: string): Promise<boolean>;
  rejectBug(bugKey: string, feedback: string, selfCheckPrompt?: string, files?: File[]): Promise<boolean>;
  addSupplement(bugKey: string, note: string, selfCheckPrompt?: string, files?: File[]): Promise<boolean>;
  setIgnore(bugKey: string, on: boolean): Promise<boolean>;
  updateRequirementBranch(id: string, branch: string): Promise<boolean>;
  refreshProjectBranches(projectId: string, opts?: { silent?: boolean; force?: boolean }): Promise<boolean>;
  toggleTrigger(id: string, on: boolean): Promise<boolean>;
  removeProject(id: string): Promise<boolean>;
  removeRequirement(id: string): Promise<boolean>;
  deleteTrigger(id: string): Promise<boolean>;
  importRequirement(projectId: string, raw: string): Promise<Requirement | null>;
  importRemoteRequirements(projectId: string, workItemIds: string[]): Promise<number>;
  probeProject(path: string): Promise<ProjectProbe>;
  addProject(path: string, title?: string): Promise<boolean>;
  updateStatusMapping(projectId: string, mapping: Project['statusMapping']): Promise<boolean>;

  requestAbort(bugKey: string): void;
  requestCleanup(bugKey: string): void;
  requestCleanupAll(bugKeys: string[]): void;
  requestRemoveProject(id: string): void;
  requestRemoveRequirement(id: string): void;
  requestDeleteTrigger(id: string): void;
  confirmDialogAction(): Promise<void>;

  upsertTrigger(reqId: string, trigger: TriggerInput & { id?: string }): Promise<Trigger>;
  openTriggerDialog(reqId: string, trigger?: Trigger): void;
  openAddRequirement(projectId: string): void;
  openLoadRequirements(projectId: string): void;
  openAddProject(prefill?: string): void;
  openLog(projectId: string, relPath: string, title: string): void;
  openInfo(title: string, message: string): void;
  openProjectSelfCheck(projectId: string): void;
  requestManualFix(bugKey: string): void;
  requestRework(bugKey: string, feedback: string, files?: File[]): Promise<boolean>;
  requestContinueFix(bugKey: string, note: string): Promise<boolean>;
  submitSelfCheckDialog(prompt: string): Promise<boolean>;
  restoreProjectSelfCheck(projectId: string): Promise<boolean>;
  saveGlobalSelfCheckPrompt(prompt: string | null): Promise<SettingsView | null>;

  saveCredential(
    kind: SaveCredentialInput['kind'],
    value: string,
    mode: SaveCredentialInput['storageMode'],
    filePath?: string,
  ): Promise<boolean>;
  clearCredential(kind: SaveCredentialInput['kind']): Promise<boolean>;
  verify(kind: 'feishu' | 'codeup' | 'github' | 'notify', projectId?: string): Promise<VerifyResult>;
  importFeishuGlobal(): Promise<VerifyResult>;
  setSettings(patch: SettingsPatch): Promise<boolean>;
  loadRuns(): Promise<void>;
}

export interface AppController {
  state: AppState;
  dispatch: React.Dispatch<AppAction>;
  api: BugDoctorApi;
  actions: AppActions;
}

function messageOf(error: unknown): string {
  if (error instanceof BugDoctorApiError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

function isStale(error: unknown): boolean {
  return error instanceof BugDoctorApiError && (error.code === 'stale' || error.code === 'STALE');
}

/** Auto branch refreshes at most once per window per project; manual update always forces. */
const BRANCHES_REFRESH_TTL_MS = 15_000;
const BRANCHES_POLL_MS = 60_000;

type BranchRefreshOutcome = { ok: boolean; project?: Project; error?: unknown };

export function useAppController(api: BugDoctorApi, options: UseAppControllerOptions = {}): AppController {
  const { locale, t, tp } = useI18n();
  const { initialSnapshot = null, initialRoute, initialDialog = null, syncHash = true } = options;
  const resolvedRoute = initialRoute ?? (syncHash ? parseRoute(currentHash()) : { page: 'projects' as const });
  const [state, dispatch] = useReducer(
    appReducer,
    {
      route: resolvedRoute,
      snapshot: initialSnapshot,
      dialog: initialDialog,
    },
    createInitialState,
  );
  const stateRef = useRef(state);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const inflightRef = useRef(new Set<string>());
  const pendingInflightRef = useRef(new Map<string, Promise<void>>());
  const branchRefreshesRef = useRef(new Map<string, Promise<BranchRefreshOutcome>>());
  const branchLastRefreshRef = useRef(new Map<string, number>());
  const actionsRef = useRef<AppActions | null>(null);
  const initialGroupRef = useRef(options.initialGroup ?? null);

  // Initial deep-linked group (board?group=pending) is applied once after the first snapshot.
  useEffect(() => {
    if (!initialGroupRef.current) return;
    dispatch({ type: 'set-group', group: initialGroupRef.current });
    initialGroupRef.current = null;
  }, []);

  // One read-only snapshot subscription for the whole app. Cleanup aborts the transport;
  // the controller never issues a mutation from this effect, so StrictMode double-mounts are safe.
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const start = async (): Promise<void> => {
      try {
        await api.watchSnapshot(controller.signal, (frame) => {
          if (active) dispatch({ type: 'snapshot', frame });
        });
      } catch (error) {
        if (active && !controller.signal.aborted) {
          dispatch({ type: 'stream-error', message: messageOf(error) });
        }
      }
    };
    void start();
    return () => {
      active = false;
      controller.abort();
    };
  }, [api]);

  // Back/forward navigation maps URL hash → reducer route.
  useEffect(() => {
    if (!syncHash || typeof window === 'undefined') return;
    const onPop = (): void => dispatch({ type: 'navigate', route: parseRoute(window.location.hash) });
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('hashchange', onPop);
    };
  }, [syncHash]);

  const navigate = useCallback(
    (route: AppRoute): void => {
      dispatch({ type: 'navigate', route });
      if (syncHash && typeof window !== 'undefined') {
        const next = routeToHash(route);
        if (window.location.hash !== next) {
          window.history.pushState(null, '', next);
        }
      }
    },
    [syncHash],
  );

  const runBusy = useCallback(async <T>(key: string, task: () => Promise<T>): Promise<T | undefined> => {
    if (inflightRef.current.has(key)) return undefined;
    inflightRef.current.add(key);
    dispatch({ type: 'set-busy', key, busy: true });
    try {
      return await task();
    } finally {
      inflightRef.current.delete(key);
      dispatch({ type: 'set-busy', key, busy: false });
    }
  }, []);

  const actions = useMemo<AppActions>(() => {
    const navigateToBoard = (
      reqId: string,
      opts?: { runKey?: string | null; group?: AppState['group']; bugKey?: string },
    ): void => {
      const snap = stateRef.current.snapshot;
      // Unlinked requirements still keep their runs/bugs; resolve them from history so run-history
      // links open a readable board instead of silently doing nothing.
      const req = resolveRequirement(snap, reqId);
      if (!req) return;
      const route: AppRoute = {
        page: 'project',
        projectId: req.projectId,
        tab: 'board',
        reqId,
        ...(opts?.runKey ? { runKey: opts.runKey } : {}),
        ...(opts?.group ? { group: opts.group } : {}),
        ...(opts?.bugKey ? { bugKey: opts.bugKey } : {}),
      };
      dispatch({ type: 'navigate', route });
      if (opts?.bugKey) dispatch({ type: 'open-bug', bugKey: opts.bugKey });
      if (syncHash && typeof window !== 'undefined') {
        const next = routeToHash(route);
        if (window.location.hash !== next) window.history.pushState(null, '', next);
      }
    };

    const presentError = (error: unknown, fallback: string): void => {
      if (isStale(error)) {
        toast.info(t('列表已更新'), { description: t('数据刚刚被其他操作刷新，已为你重新读取。') });
        dispatch({ type: 'stale' });
        return;
      }
      toast.error(fallback, { description: messageOf(error) });
    };

    const describeAction = (
      action: ConfirmAction,
    ): { title: string; description: string; confirmLabel: string; tone?: 'danger' | 'default' } => {
      const snap = stateRef.current.snapshot;
      switch (action.type) {
        case 'removeProject': {
          const project = snap?.projects.find((p) => p.id === action.projectId);
          return {
            title: t('移出项目？'),
            description: t('只会删除插件里对「{title}」的关联记录；源码、日志和 worktree 都不会被删除。', {
              title: project?.title ?? t('该项目'),
            }),
            confirmLabel: t('确认移出'),
            tone: 'danger',
          };
        }
        case 'removeRequirement': {
          const req = snap?.requirements.find((r) => r.id === action.requirementId);
          return {
            title: t('解绑需求？'),
            description: t('解绑 #{id} {title} 后不再拉取新缺陷、也不会再触发调度；历史日志与已有分支保持不变。', {
              id: req?.workItemId ?? '',
              title: req?.title ?? '',
            }),
            confirmLabel: t('解绑需求'),
            tone: 'danger',
          };
        }
        case 'abortFix': {
          const bug = findBugInState(snap, action.bugKey);
          return {
            title: t('终止本次诊治？'),
            description: bug
              ? t(
                  '将取消 #{id}「{title}」的修复会话，未提交的改动留在 worktree 中。这个 bug 会标为「中断」，可稍后重试。',
                  { id: bug.bugId, title: bug.title },
                )
              : t('将取消该缺陷的修复会话，未提交的改动留在 worktree 中。这个 bug 会标为「中断」，可稍后重试。'),
            confirmLabel: t('终止诊治'),
            tone: 'danger',
          };
        }
        case 'cleanupWorktree': {
          const bug = findBugInState(snap, action.bugKey);
          return {
            title: t('清理 worktree？'),
            description: t(
              '将删除本地 worktree {path}，并删除本地与远端分支 fix/bug-{id}；MR 记录与日志保留。请确认 MR 已合并；操作不可撤销。',
              {
                path: bug?.worktree ?? '—',
                id: bug?.bugId ?? '',
              },
            ),
            confirmLabel: t('确认清理'),
            tone: 'danger',
          };
        }
        case 'cleanupAllWorktrees': {
          return {
            title: t('清理全部 worktree？'),
            description: t(
              '将清理 {count} 个已通过 bug 的本地 worktree、本地分支与远端 fix/bug-* 分支；MR 记录与日志保留。请确认相关 MR 已合并；操作不可撤销。',
              { count: action.bugKeys.length },
            ),
            confirmLabel: t('确认清理全部'),
            tone: 'danger',
          };
        }
        case 'deleteTrigger': {
          const trigger = snap?.triggers.find((t) => t.id === action.triggerId);
          return {
            title: t('删除这条触发规则？'),
            description: t('将删除「{name}」。已产生的运行记录与日志不会受影响。', {
              name: trigger ? describeTrigger(trigger, locale).title : '—',
            }),
            confirmLabel: t('删除规则'),
            tone: 'danger',
          };
        }
      }
    };

    const openConfirm = (action: ConfirmAction): void => {
      dispatch({ type: 'open-dialog', dialog: { kind: 'confirm', action, ...describeAction(action) } });
    };

    const simpleAction = async (key: string, task: () => Promise<void>, success: string): Promise<boolean> => {
      let ok = false;
      await runBusy(key, async () => {
        try {
          await task();
          ok = true;
          if (success) toast.success(success);
        } catch (error) {
          presentError(error, t('操作没有完成'));
        }
      });
      return ok;
    };

    const controller: AppActions = {
      navigate,
      goProjects: () => navigate({ page: 'projects' }),
      goSettings: (section) => {
        if (section) dispatch({ type: 'set-settings-section', section });
        navigate({ page: 'settings' });
      },
      openProject: (projectId) => {
        const snap = stateRef.current.snapshot;
        const hasRuns = snap?.runs.some((r) => r.projectId === projectId) ?? false;
        navigate({ page: 'project', projectId, tab: hasRuns ? 'board' : 'requirements' });
      },
      openProjectTab: (projectId, tab) => navigate({ page: 'project', projectId, tab }),
      openBoard: (reqId, opts) => navigateToBoard(reqId, opts),
      openRun: (run) => {
        const group: AppState['group'] = run.status === 'gate_failed' ? 'unfixable' : 'acceptance';
        navigateToBoard(run.requirementId, { runKey: run.runKey, group });
      },
      selectRequirement: (reqId) => {
        const snap = stateRef.current.snapshot;
        const req = resolveRequirement(snap, reqId);
        if (!req) return;
        dispatch({ type: 'select-requirement', projectId: req.projectId, reqId });
      },
      selectTimeBucket: (reqId, bucket) => dispatch({ type: 'select-time-bucket', reqId, bucket }),
      setGroup: (group) => dispatch({ type: 'set-group', group }),
      setSearch: (search) => dispatch({ type: 'set-search', search }),
      openBug: (bugKey) => dispatch({ type: 'open-bug', bugKey }),
      closeBug: () => dispatch({ type: 'close-bug' }),
      closeDialog: () => dispatch({ type: 'close-dialog' }),
      setSettingsSection: (section) => dispatch({ type: 'set-settings-section', section }),

      refreshPending: async (reqId, force = false) => {
        const existing = pendingInflightRef.current.get(reqId);
        if (existing) return existing;
        const status = stateRef.current.pendingRefresh[reqId]?.status;
        if (!force && (status === 'loading' || status === 'done')) return;
        dispatch({ type: 'pending-status', reqId, status: 'loading', error: null });
        const promise = (async (): Promise<void> => {
          try {
            const result = await api.refreshPending(reqId);
            dispatch({ type: 'pending-status', reqId, status: 'done', error: null });
            if (force) {
              toast.success(t('待处理池已刷新'), {
                description: tp('{count} 个尚未开始修复的 bug · 同步于 {time}', result.pending.length, {
                  time: formatSyncTime(result.syncedAt, locale),
                }),
              });
            }
          } catch (error) {
            const message = messageOf(error);
            dispatch({ type: 'pending-status', reqId, status: 'error', error: message });
            presentError(error, t('刷新待修复池失败'));
          } finally {
            pendingInflightRef.current.delete(reqId);
          }
        })();
        pendingInflightRef.current.set(reqId, promise);
        return promise;
      },

      startManualFix: async (bugKey, note, selfCheckPrompt) => {
        let ok = false;
        await runBusy(`fix:${bugKey}`, async () => {
          try {
            const before = findBugInState(stateRef.current.snapshot, bugKey);
            const result = await api.startManualFix(bugKey, note, selfCheckPrompt);
            ok = true;
            if (before && result.runKey) {
              dispatch({
                type: 'select-time-bucket',
                reqId: before.requirementId,
                bucket: timeBucketOf(new Date()),
              });
              dispatch({ type: 'set-group', group: 'fixing' });
              dispatch({ type: 'close-bug' });
            }
            toast.success(t('已开始诊治这个 bug'), {
              description: t('只修复这一个 bug，不启动整轮；进度会实时出现在「修复中」。'),
            });
          } catch (error) {
            presentError(error, t('无法启动手动诊治'));
          }
        });
        return ok;
      },

      acceptBug: async (bugKey) => {
        let ok = false;
        await runBusy(`accept:${bugKey}`, async () => {
          try {
            const result = await api.accept(bugKey);
            ok = true;
            if (result?.bug) dispatch({ type: 'apply-bug', bug: result.bug });
            toast.success(t('验收已提交：通过'), {
              description:
                result.transition?.message ?? t('已写回日志并流转飞书；请到 MR/PR 把该 bug 分支合入开发主分支。'),
            });
          } catch (error) {
            presentError(error, t('提交验收失败'));
          }
        });
        return ok;
      },

      retryTransition: async (bugKey) => {
        let ok = false;
        await runBusy(`accept:${bugKey}`, async () => {
          try {
            const result = await api.accept(bugKey);
            ok = true;
            if (result?.bug) dispatch({ type: 'apply-bug', bug: result.bug });
            toast.success(t('已重试飞书流转'), {
              description: result.transition?.message ?? t('本地日志与验收结果保持不变。'),
            });
          } catch (error) {
            presentError(error, t('重试流转失败'));
          }
        });
        return ok;
      },

      rejectBug: async (bugKey, feedback, selfCheckPrompt, files) => {
        let ok = false;
        await runBusy(`reject:${bugKey}`, async () => {
          try {
            const bug = await api.reject(bugKey, feedback, selfCheckPrompt, files);
            ok = true;
            if (bug.runKey) {
              dispatch({
                type: 'select-time-bucket',
                reqId: bug.requirementId,
                bucket: timeBucketOf(bug.updatedAt ?? new Date()),
              });
            }
            dispatch({ type: 'set-group', group: 'fixing' });
            dispatch({ type: 'close-bug' });
            toast.success(t('验收已提交：不通过'), {
              description: files?.length
                ? t('返工 ×{count}，已复用当前 worktree，并随反馈发送 {files} 个附件。', {
                    count: bug.reworkCount,
                    files: files.length,
                  })
                : t('返工 ×{count}，已复用当前 worktree 启动返工。', { count: bug.reworkCount }),
            });
          } catch (error) {
            presentError(error, t('提交验收失败'));
          }
        });
        return ok;
      },

      addSupplement: async (bugKey, note, selfCheckPrompt, files) => {
        let ok = false;
        await runBusy(`supplement:${bugKey}`, async () => {
          try {
            const bug = await api.addSupplement(bugKey, note, selfCheckPrompt, files);
            ok = true;
            if (bug.runKey) {
              dispatch({
                type: 'select-time-bucket',
                reqId: bug.requirementId,
                bucket: timeBucketOf(bug.updatedAt ?? new Date()),
              });
            }
            dispatch({ type: 'set-group', group: 'fixing' });
            dispatch({ type: 'close-bug' });
            toast.success(t('已保存补充说明并重试'), {
              description: files?.length
                ? t('复用原 worktree 与分支，并随反馈发送 {files} 个附件。', { files: files.length })
                : t('复用原 worktree 与分支，进入「修复中」。'),
            });
          } catch (error) {
            presentError(error, t('保存补充说明失败'));
          }
        });
        return ok;
      },

      setIgnore: async (bugKey, on) => {
        let ok = false;
        await runBusy(`ignore:${bugKey}`, async () => {
          try {
            const bug = await api.setIgnore(bugKey, on);
            ok = true;
            toast.success(on ? t('已忽略该缺陷') : t('已取消忽略'), {
              description: on
                ? t('夜间自动诊治会跳过它；飞书状态变化后会自动解除。')
                : t('已重新纳入诊治范围（{status}）。', { status: bugChip(bug, locale).label }),
            });
          } catch (error) {
            presentError(error, on ? t('忽略失败') : t('取消忽略失败'));
          }
        });
        return ok;
      },

      updateRequirementBranch: async (id, branch) => {
        let ok = false;
        await runBusy(`branch:${id}`, async () => {
          try {
            const req = await api.updateRequirement(id, { developmentBranch: branch } satisfies UpdateRequirementInput);
            ok = true;
            toast.success(t('开发主分支已更新'), {
              description: t('#{id} 之后的 worktree 与 MR/PR 都会指向 {branch}。', {
                id: req.workItemId,
                branch: req.developmentBranch,
              }),
            });
          } catch (error) {
            presentError(error, t('开发主分支未保存'));
          }
        });
        return ok;
      },

      refreshProjectBranches: async (projectId, opts = {}) => {
        const silent = opts.silent === true;
        const force = opts.force === true;
        let request = branchRefreshesRef.current.get(projectId);
        if (!request) {
          const last = branchLastRefreshRef.current.get(projectId) ?? 0;
          if (!force && Date.now() - last < BRANCHES_REFRESH_TTL_MS) return true;
          branchLastRefreshRef.current.set(projectId, Date.now());
          const pending = (async (): Promise<BranchRefreshOutcome> => {
            let outcome: BranchRefreshOutcome = { ok: false };
            await runBusy(`branches:${projectId}`, async () => {
              try {
                const project = await api.refreshProjectBranches(projectId);
                outcome = { ok: true, project };
              } catch (error) {
                outcome = { ok: false, error };
              }
            });
            return outcome;
          })();
          request = pending;
          branchRefreshesRef.current.set(projectId, pending);
          const clear = (): void => {
            if (branchRefreshesRef.current.get(projectId) === pending) branchRefreshesRef.current.delete(projectId);
          };
          void pending.then(clear, clear);
        }
        const outcome = await request;
        if (outcome.ok) {
          if (!silent && outcome.project) {
            toast.success(t('分支列表已更新'), {
              description: t('已同步 {count} 个远端分支。', { count: outcome.project.branches?.length ?? 0 }),
            });
          }
          return true;
        }
        if (!silent) presentError(outcome.error, t('刷新分支列表失败'));
        return false;
      },

      toggleTrigger: async (id, on) => {
        let ok = false;
        await runBusy(`trigger:${id}`, async () => {
          try {
            const trigger = await api.toggleTrigger(id, on);
            ok = true;
            toast.success(on ? t('触发规则已启用') : t('触发规则已暂停'), {
              description:
                on && trigger.nextFire
                  ? t('下次触发：{date}', {
                      date: formatShortDate(trigger.nextFire, true, 'Asia/Shanghai', locale),
                    })
                  : t('已暂停，不会再自动触发。'),
            });
          } catch (error) {
            presentError(error, t('切换触发规则失败'));
          }
        });
        return ok;
      },

      removeProject: (id) =>
        simpleAction(
          `remove-project:${id}`,
          async () => {
            await api.removeProject(id);
            navigate({ page: 'projects' });
          },
          t('项目已移出'),
        ),

      removeRequirement: (id) =>
        simpleAction(
          `remove-requirement:${id}`,
          async () => {
            await api.removeRequirement(id);
          },
          t('需求已解绑，历史日志不受影响'),
        ),

      deleteTrigger: (id) =>
        simpleAction(
          `delete-trigger:${id}`,
          async () => {
            await api.deleteTrigger(id);
          },
          t('触发规则已删除'),
        ),

      importRequirement: async (projectId, raw) => {
        let req: Requirement | null = null;
        await runBusy(`import-req:${projectId}`, async () => {
          try {
            req = await api.importRequirement(projectId, { url: raw, workItemId: raw });
            dispatch({ type: 'select-requirement', projectId, reqId: req.id });
            toast.success(t('需求已关联'), {
              description: t('#{id} {title} · 开发主分支 {branch}', {
                id: req.workItemId,
                title: req.title,
                branch: req.developmentBranch,
              }),
            });
          } catch (error) {
            presentError(error, t('添加需求失败'));
          }
        });
        return req;
      },

      importRemoteRequirements: async (projectId, workItemIds) => {
        let count = 0;
        await runBusy(`import-remote:${projectId}`, async () => {
          try {
            for (const workItemId of workItemIds) {
              // Sequential on purpose: one duplicate or bad id must not roll back earlier imports.
              try {
                await api.importRequirement(projectId, { workItemId });
                count += 1;
              } catch (error) {
                if (!(error instanceof BugDoctorApiError) || error.code !== 'duplicate') throw error;
              }
            }
            toast.success(t('已从飞书导入需求'), {
              description: tp('新关联 {count} 个需求，已有需求自动跳过。', count),
            });
          } catch (error) {
            presentError(error, t('从飞书导入需求失败'));
          }
        });
        return count;
      },

      probeProject: (path) => api.probeProject(path),

      addProject: async (path, title) => {
        let ok = false;
        await runBusy('add-project', async () => {
          try {
            const project = await api.addProject(path, title);
            ok = true;
            dispatch({ type: 'close-dialog' });
            toast.success(t('项目已关联'), {
              description: `${project.title} · ${platformShort(project.platform, locale)}`,
            });
            navigate({ page: 'project', projectId: project.id, tab: 'requirements' });
          } catch (error) {
            presentError(error, t('关联项目失败'));
          }
        });
        return ok;
      },

      updateStatusMapping: async (projectId, mapping) => {
        let ok = false;
        await runBusy(`status-map:${projectId}`, async () => {
          try {
            await api.updateProjectConfig(projectId, { statusMapping: mapping });
            ok = true;
            toast.success(t('状态名映射已保存'), {
              description: t('下一次验收流转会按新的目标状态名执行。'),
            });
          } catch (error) {
            presentError(error, t('状态名映射保存失败'));
          }
        });
        return ok;
      },

      requestAbort: (bugKey) => openConfirm({ type: 'abortFix', bugKey }),
      requestCleanup: (bugKey) => openConfirm({ type: 'cleanupWorktree', bugKey }),
      requestCleanupAll: (bugKeys) => {
        const keys = [...new Set(bugKeys.filter((key) => typeof key === 'string' && key))];
        if (keys.length === 0) return;
        openConfirm({ type: 'cleanupAllWorktrees', bugKeys: keys });
      },
      requestRemoveProject: (projectId) => openConfirm({ type: 'removeProject', projectId }),
      requestRemoveRequirement: (requirementId) => openConfirm({ type: 'removeRequirement', requirementId }),
      requestDeleteTrigger: (triggerId) => openConfirm({ type: 'deleteTrigger', triggerId }),

      confirmDialogAction: async () => {
        const dialog = stateRef.current.dialog;
        if (!dialog || dialog.kind !== 'confirm') return;
        const action = dialog.action;
        await runBusy(`confirm:${action.type}`, async () => {
          try {
            switch (action.type) {
              case 'removeProject':
                await api.removeProject(action.projectId);
                navigate({ page: 'projects' });
                toast.success(t('项目已移出'));
                break;
              case 'removeRequirement':
                await api.removeRequirement(action.requirementId);
                toast.success(t('需求已解绑'), { description: t('历史日志与已存在的分支保持不变。') });
                break;
              case 'abortFix':
                await api.abortFix(action.bugKey);
                toast.success(t('已终止本次诊治'), {
                  description: t('该 bug 标为「中断」，可稍后重试。'),
                });
                break;
              case 'cleanupWorktree': {
                const result = await api.cleanupWorktree(action.bugKey);
                if (result.ok) toast.success(t('worktree 已清理'), { description: result.message });
                else toast.error(t('暂时不能清理 worktree'), { description: result.message });
                break;
              }
              case 'cleanupAllWorktrees': {
                let ok = 0;
                const failures: { label: string; message: string }[] = [];
                for (const bugKey of action.bugKeys) {
                  try {
                    const result = await api.cleanupWorktree(bugKey);
                    if (result.ok) ok += 1;
                    else {
                      failures.push({
                        label: `#${bugKey.split(':').pop() ?? bugKey}`,
                        message: result.message,
                      });
                    }
                  } catch (error) {
                    failures.push({
                      label: `#${bugKey.split(':').pop() ?? bugKey}`,
                      message: messageOf(error),
                    });
                  }
                }
                if (failures.length === 0) {
                  toast.success(t('已清理 {count} 个 worktree', { count: ok }), {
                    description: t('本地与远端分支已删除，MR 记录与日志保留。'),
                  });
                } else {
                  const first = failures[0];
                  const reason = first ? `${first.label} ${first.message}` : t('操作没有完成');
                  const description = t('已清理 {ok} 个，{failed} 个失败：{reason}', {
                    ok,
                    failed: failures.length,
                    reason,
                  });
                  if (ok === 0) toast.error(t('没有清理任何 worktree'), { description });
                  else toast.error(t('部分 worktree 未清理'), { description });
                }
                break;
              }
              case 'deleteTrigger':
                await api.deleteTrigger(action.triggerId);
                toast.success(t('触发规则已删除'));
                break;
            }
            dispatch({ type: 'close-dialog' });
          } catch (error) {
            presentError(error, t('操作没有完成'));
          }
        });
      },

      upsertTrigger: async (reqId, trigger) => {
        const saved = await api.upsertTrigger(reqId, trigger);
        dispatch({ type: 'close-dialog' });
        toast.success(trigger.id ? t('触发规则已更新') : t('触发规则已添加'), {
          description: saved.nextFire
            ? t('下次触发：{date}', {
                date: formatShortDate(saved.nextFire, true, 'Asia/Shanghai', locale),
              })
            : t('规则当前为暂停状态。'),
        });
        return saved;
      },

      openTriggerDialog: (reqId, trigger) => {
        dispatch({ type: 'open-dialog', dialog: { kind: 'trigger', reqId, trigger } });
      },
      openAddRequirement: (projectId) => {
        dispatch({ type: 'open-dialog', dialog: { kind: 'add-requirement', projectId } });
      },
      openLoadRequirements: (projectId) => {
        dispatch({ type: 'open-dialog', dialog: { kind: 'load-requirements', projectId } });
      },
      openAddProject: (prefill) => {
        dispatch({ type: 'open-dialog', dialog: { kind: 'add-project', prefill } });
      },
      openLog: (projectId, relPath, title) => {
        dispatch({ type: 'open-dialog', dialog: { kind: 'log', projectId, relPath, title } });
      },
      openInfo: (title, message) => {
        dispatch({ type: 'open-dialog', dialog: { kind: 'info', title, message } });
      },
      openProjectSelfCheck: (projectId) => {
        dispatch({ type: 'open-dialog', dialog: { kind: 'self-check', target: { kind: 'project', projectId } } });
      },
      requestManualFix: (bugKey) => {
        dispatch({ type: 'open-dialog', dialog: { kind: 'self-check', target: { kind: 'manual', bugKey } } });
      },
      requestRework: async (bugKey, feedback, files) => {
        dispatch({
          type: 'open-dialog',
          dialog: {
            kind: 'self-check',
            target: { kind: 'rework', bugKey, feedback, ...(files?.length ? { files } : {}) },
          },
        });
        return true;
      },
      requestContinueFix: async (bugKey, note) => {
        dispatch({
          type: 'open-dialog',
          dialog: { kind: 'self-check', target: { kind: 'continue', bugKey, note } },
        });
        return true;
      },
      submitSelfCheckDialog: async (prompt) => {
        const dialog = stateRef.current.dialog;
        if (!dialog || dialog.kind !== 'self-check') return false;
        const target = dialog.target;
        const normalized = prompt.trim();
        if (!normalized) {
          toast.error(t('自检提示词不能为空。'));
          return false;
        }
        let ok = false;
        if (target.kind === 'project') {
          await runBusy(`self-check:project:${target.projectId}`, async () => {
            try {
              const project = await api.updateProjectConfig(target.projectId, { selfCheckPrompt: normalized });
              ok = true;
              toast.success(t('项目自检提示词已保存'), {
                description: t('只适用于 {project}。', { project: project.title }),
              });
            } catch (error) {
              presentError(error, t('项目自检提示词保存失败'));
            }
          });
        } else {
          const actionsNow = actionsRef.current;
          if (!actionsNow) return false;
          if (target.kind === 'manual') {
            ok = await actionsNow.startManualFix(target.bugKey, target.note ?? undefined, normalized);
          } else if (target.kind === 'rework') {
            ok = await actionsNow.rejectBug(target.bugKey, target.feedback, normalized, target.files);
          } else {
            ok = await actionsNow.addSupplement(target.bugKey, target.note, normalized);
          }
        }
        if (ok) dispatch({ type: 'close-dialog' });
        return ok;
      },
      restoreProjectSelfCheck: async (projectId) => {
        let ok = false;
        await runBusy(`self-check:restore:${projectId}`, async () => {
          try {
            const project = await api.updateProjectConfig(projectId, { selfCheckPrompt: null });
            ok = true;
            toast.success(t('已恢复继承全局'), {
              description: t('已删除 {project} 的项目自检提示词。', { project: project.title }),
            });
          } catch (error) {
            presentError(error, t('恢复继承全局失败'));
          }
        });
        return ok;
      },
      saveGlobalSelfCheckPrompt: async (prompt) => {
        let saved: SettingsView | null = null;
        await runBusy('settings', async () => {
          try {
            saved = await api.setSettings({ globalSelfCheckPrompt: prompt });
            toast.success(prompt === null ? t('已恢复内置默认') : t('全局自检提示词已保存'));
          } catch (error) {
            presentError(error, t('设置保存失败'));
          }
        });
        return saved;
      },

      saveCredential: async (kind, value, mode, filePath) => {
        let ok = false;
        await runBusy(`credential:${kind}`, async () => {
          try {
            await api.saveCredential(kind, value, mode, filePath);
            ok = true;
            toast.success(t('凭证已保存'), {
              description: t('敏感值不会回显，也不会写进插件配置；请点「验证连接」确认可用。'),
            });
          } catch (error) {
            presentError(error, t('凭证保存失败'));
          }
        });
        return ok;
      },

      clearCredential: async (kind) => {
        let ok = false;
        await runBusy(`credential:${kind}`, async () => {
          try {
            await api.clearCredential(kind);
            ok = true;
            toast.success(t('凭证已清除'));
          } catch (error) {
            presentError(error, t('清除凭证失败'));
          }
        });
        return ok;
      },

      verify: async (kind, projectId) => {
        const key = `verify:${kind}`;
        try {
          return await runBusy(key, async () => {
            let result: VerifyResult;
            if (kind === 'feishu') result = await api.verifyFeishu();
            else if (kind === 'codeup') result = await api.verifyCodeup(projectId);
            else if (kind === 'github') result = await api.verifyGithub(projectId);
            else result = await api.sendTestNotify();
            if (result.ok) toast.success(result.message);
            else toast.error(result.message);
            return result;
          }).then((r) => r ?? { ok: false, message: t('正在验证，请稍候…') });
        } catch (error) {
          const message = messageOf(error);
          toast.error(t('验证没有完成'), { description: message });
          return { ok: false, message };
        }
      },

      importFeishuGlobal: async () => {
        try {
          const result = await runBusy('verify:import-feishu-global', () => api.importFeishuTokenFromGlobal());
          const resolved = result ?? { ok: false, message: t('正在导入，请稍候…') };
          if (resolved.ok) toast.success(resolved.message);
          else toast.error(resolved.message);
          return resolved;
        } catch (error) {
          const message = messageOf(error);
          toast.error(t('导入全局 Token 失败'), { description: message });
          return { ok: false, message };
        }
      },

      setSettings: async (patch) => {
        let ok = false;
        await runBusy('settings', async () => {
          try {
            await api.setSettings(patch);
            ok = true;
          } catch (error) {
            presentError(error, t('设置保存失败'));
          }
        });
        return ok;
      },

      loadRuns: async () => {
        try {
          await api.listRuns({ projectId: stateRef.current.snapshot?.projects[0]?.id });
        } catch (error) {
          presentError(error, t('读取运行历史失败'));
        }
      },
    };

    return controller;
  }, [api, navigate, runBusy, syncHash, locale, t, tp]);

  useEffect(() => {
    actionsRef.current = actions;
  }, [actions]);

  // Auto-refresh the requirement-level pending pool when the workbench is entered (or its
  // requirement changes). The action dedupes in-flight work by requirement, so StrictMode's
  // mount→cleanup→mount cycle cannot issue two Feishu pulls.
  const activeReqId =
    state.route.page === 'project' && state.route.tab === 'board'
      ? activeRequirementId(state, state.route.projectId)
      : null;
  // Only bound requirements can be pulled from Feishu; historical ones are read-only.
  const boundReqId = activeReqId && isRequirementBound(state.snapshot, activeReqId) ? activeReqId : null;
  const requirementsProjectId =
    state.route.page === 'project' && state.route.tab === 'requirements' ? state.route.projectId : null;
  const hasSnapshot = state.snapshot !== null;
  useEffect(() => {
    if (!boundReqId || !hasSnapshot) return;
    const current = actionsRef.current;
    if (!current) return;
    void current.refreshPending(boundReqId);
  }, [boundReqId, hasSnapshot]);

  // Keep the development-branch picker in sync with origin while the requirements page is open:
  // refresh on entry, on window focus/visibility, and periodically. The action dedupes in-flight
  // requests and applies a short TTL, so StrictMode and rapid focus changes never storm git.
  useEffect(() => {
    if (!requirementsProjectId || !hasSnapshot) return;
    const refresh = (): void => {
      void actionsRef.current?.refreshProjectBranches(requirementsProjectId, { silent: true });
    };
    refresh();
    if (typeof window === 'undefined') return;
    window.addEventListener('focus', refresh);
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    const timer = window.setInterval(refresh, BRANCHES_POLL_MS);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(timer);
    };
  }, [requirementsProjectId, hasSnapshot]);

  return { state, dispatch, api, actions };
}

export { activeTimeBucket, latestRunForRequirement, runSummaryTitle };
export type { Bug, DialogState, SettingsSection, Snapshot, Trigger };
