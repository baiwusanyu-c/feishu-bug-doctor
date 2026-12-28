import { useEffect, useReducer, useState } from 'react';
import type { ReactNode } from 'react';
import { CircleAlert, Copy, FolderOpen, FolderPlus, Link2, LoaderCircle, Search } from 'lucide-react';
import { ActionButton, TextButton } from './ActionButton';
import { AppInput } from './AppInput';
import { GlassSelect } from './liquid-glass/glass-select';
import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from './liquid-glass/glass-dialog';
import { toast } from '../toast';
import { useApp } from '../state/AppContext';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/messages';
import type { PickDirectory } from '../directory-picker';
import { SelfCheckPromptDialog } from './SelfCheckPromptDialog';
import type { DoctorLogResult, RemoteRequirement, Trigger, TriggerInput, TriggerMode, TriggerPreset } from '../types';
import { describeTrigger } from '../lib/format';

/**
 * Every dialog's cancel/close action uses the same 40px ActionButton as the primary action.
 * GlassDialogClose was 48px (h-12) while the other side was 40px, so the cancel looked taller.
 */
function DialogCancelButton({
  children,
  disabled = false,
  testId,
}: {
  children?: ReactNode;
  disabled?: boolean;
  testId: string;
}) {
  const { actions } = useApp();
  const { t } = useI18n();
  return (
    <ActionButton
      tone="clear"
      size="md"
      disabled={disabled}
      onClick={() => actions.closeDialog()}
      className="fbd-dialog-action"
      data-testid={testId}
    >
      {children ?? t('取消')}
    </ActionButton>
  );
}

/* ------------------------------------------------------------------ add project */

interface AddProjectState {
  path: string;
  picking: boolean;
  submitting: boolean;
  error: string | null;
}

type AddProjectAction =
  | { type: 'path'; value: string }
  | { type: 'pick-start' }
  | { type: 'pick-done'; value: string | null }
  | { type: 'pick-failed'; message: string }
  | { type: 'submit-start' }
  | { type: 'submit-done' }
  | { type: 'submit-failed'; message: string };

function addProjectReducer(state: AddProjectState, action: AddProjectAction): AddProjectState {
  switch (action.type) {
    case 'path':
      return { ...state, path: action.value, error: null };
    case 'pick-start':
      return { ...state, picking: true, error: null };
    case 'pick-done':
      return action.value === null
        ? { ...state, picking: false }
        : { ...state, picking: false, path: action.value, error: null };
    case 'pick-failed':
      return { ...state, picking: false, error: action.message };
    case 'submit-start':
      return { ...state, submitting: true, error: null };
    case 'submit-done':
      return { ...state, submitting: false };
    case 'submit-failed':
      return { ...state, submitting: false, error: action.message };
    default:
      return state;
  }
}

function AddProjectDialog({ prefill, pickDirectory }: { prefill?: string; pickDirectory?: PickDirectory }) {
  const { actions } = useApp();
  const { t } = useI18n();
  const [state, dispatch] = useReducer(addProjectReducer, {
    path: prefill ?? '',
    picking: false,
    submitting: false,
    error: null,
  });
  const busy = state.picking || state.submitting;
  const chooseFolder = async (): Promise<void> => {
    if (!pickDirectory || busy) return;
    dispatch({ type: 'pick-start' });
    try {
      const picked = await pickDirectory();
      dispatch({ type: 'pick-done', value: picked });
    } catch (error) {
      dispatch({ type: 'pick-failed', message: error instanceof Error ? error.message : String(error) });
    }
  };
  const submit = async (): Promise<void> => {
    if (busy) return;
    if (!state.path.trim()) {
      dispatch({
        type: 'submit-failed',
        message: t('请输入项目文件夹的绝对路径，或点击「选择文件夹…」。'),
      });
      return;
    }
    dispatch({ type: 'submit-start' });
    try {
      const probe = await actions.probeProject(state.path.trim());
      if (probe.existingProjectId) {
        dispatch({
          type: 'submit-failed',
          message: t('项目「{title}」已关联。', { title: probe.title }),
        });
        return;
      }
      const ok = await actions.addProject(probe.toplevel || state.path.trim());
      if (!ok) {
        dispatch({
          type: 'submit-failed',
          message: t('关联失败，请查看页面提示后重试。'),
        });
      } else dispatch({ type: 'submit-done' });
    } catch (error) {
      dispatch({ type: 'submit-failed', message: error instanceof Error ? error.message : String(error) });
    }
  };
  return (
    <GlassDialog
      open
      onOpenChange={(open) => {
        if (!open) actions.closeDialog();
      }}
    >
      <GlassDialogContent className="fbd-scope fbd-dialog" data-testid="add-project-dialog">
        <GlassDialogTitle>{t('关联本地项目')}</GlassDialogTitle>
        <GlassDialogDescription>
          {t(
            '选择本地项目文件夹后点「确定」，也可以直接粘贴绝对路径。会先只读体检 Git、Trellis 与代码平台，通过后直接关联，不会改动项目文件。',
          )}
        </GlassDialogDescription>
        <div className="fbd-dialog-form">
          <div className="fbd-dialog-field">
            <label htmlFor="fbd-project-path">{t('项目文件夹')}</label>
            <div className="fbd-path-row">
              <div className="fbd-path-input">
                <AppInput
                  id="fbd-project-path"
                  aria-label={t('项目文件夹绝对路径')}
                  placeholder="D:\chapanda-project\panda-claw-web"
                  size="md"
                  start={<FolderPlus size={15} aria-hidden />}
                  value={state.path}
                  onValueChange={(value) => dispatch({ type: 'path', value })}
                  clearable={false}
                  disabled={busy}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void submit();
                    }
                  }}
                  className="!w-full"
                  data-testid="add-project-path"
                />
              </div>
              {pickDirectory && (
                <ActionButton
                  tone="clear"
                  size="md"
                  icon={<FolderOpen size={15} />}
                  loading={state.picking}
                  disabled={state.submitting}
                  onClick={() => void chooseFolder()}
                  data-testid="choose-project-folder"
                >
                  {t('选择文件夹…')}
                </ActionButton>
              )}
            </div>
          </div>
          {state.error && (
            <div className="fbd-dialog-error" role="alert">
              {state.error}
            </div>
          )}
          {busy && (
            <div className="fbd-inline-note">
              <LoaderCircle size={14} className="animate-spin" aria-hidden />{' '}
              {state.picking ? t('正在打开系统文件夹选择器…') : t('正在体检并关联项目…')}
            </div>
          )}
        </div>
        <GlassDialogFooter>
          <ActionButton
            tone="clear"
            size="md"
            disabled={busy}
            onClick={actions.closeDialog}
            className="fbd-dialog-action"
            data-testid="cancel-add-project"
          >
            {t('取消')}
          </ActionButton>
          <ActionButton
            tone="primary"
            size="md"
            loading={state.submitting}
            disabled={busy || !state.path.trim()}
            onClick={() => void submit()}
            className="fbd-dialog-action"
            data-testid="confirm-add-project"
          >
            {t('确定')}
          </ActionButton>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

/* -------------------------------------------------------------- add requirement */

function AddRequirementDialog({ projectId }: { projectId: string }) {
  const { state, actions } = useApp();
  const { t } = useI18n();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const requireRequirementId = state.snapshot?.settings.requireRequirementId !== false;
  const submit = async (): Promise<void> => {
    if (!value.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    const req = await actions.importRequirement(projectId, value.trim());
    setSubmitting(false);
    if (req) actions.closeDialog();
    else setError(t('没有识别到需求 ID，或该需求已经关联。'));
  };
  return (
    <GlassDialog
      open
      onOpenChange={(open) => {
        if (!open) actions.closeDialog();
      }}
    >
      <GlassDialogContent className="fbd-scope fbd-dialog" data-testid="add-requirement-dialog">
        <GlassDialogTitle>{t('添加关联需求')}</GlassDialogTitle>
        <GlassDialogDescription>
          {requireRequirementId
            ? t(
                '粘贴飞书项目需求链接，或直接输入需求 ID。提交标题的 [需求id]、MR/PR 目标分支（开发主分支）都会取自这里。',
              )
            : t('粘贴飞书项目需求链接，或直接输入需求 ID。MR/PR 目标分支（开发主分支）会取自这里。')}
        </GlassDialogDescription>
        <div className="fbd-dialog-form">
          <div className="fbd-dialog-field">
            <label htmlFor="fbd-requirement-raw">{t('飞书需求链接或需求 ID')}</label>
            <AppInput
              id="fbd-requirement-raw"
              aria-label={t('飞书需求链接或需求 ID')}
              size="md"
              start={<Link2 size={15} aria-hidden />}
              placeholder={t('https://project.feishu.cn/... 或 712374966')}
              value={value}
              onValueChange={(next) => {
                setValue(next);
                setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void submit();
                }
              }}
              clearable={false}
              className="!w-full"
              data-testid="add-requirement-raw"
            />
          </div>
          {error && (
            <div className="fbd-dialog-error" role="alert">
              {error}
            </div>
          )}
        </div>
        <GlassDialogFooter>
          <DialogCancelButton testId="cancel-add-requirement" />
          <ActionButton
            tone="primary"
            size="md"
            loading={submitting}
            disabled={!value.trim()}
            onClick={submit}
            className="fbd-dialog-action"
            data-testid="confirm-add-requirement"
          >
            {t('添加需求')}
          </ActionButton>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

/* ---------------------------------------------------------- load my requirements */

function LoadRequirementsDialog({ projectId }: { projectId: string }) {
  const { state, actions, api } = useApp();
  const { t, tp } = useI18n();
  const [items, setItems] = useState<RemoteRequirement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const loading = Boolean(state.busy[`import-remote:${projectId}`]);
  useEffect(() => {
    let alive = true;
    api
      .loadMyRequirements(projectId)
      .then((list) => {
        if (alive) setItems(list);
      })
      .catch((reason: unknown) => {
        if (alive) setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      alive = false;
    };
  }, [api, projectId]);
  const selectable = (items ?? []).filter((item) => !item.alreadyImported);
  const selectedIds = selectable.filter((item) => selected[item.workItemId]).map((item) => item.workItemId);
  const submit = async (): Promise<void> => {
    if (selectedIds.length === 0) return;
    const count = await actions.importRemoteRequirements(projectId, selectedIds);
    if (count > 0) actions.closeDialog();
  };
  return (
    <GlassDialog
      open
      onOpenChange={(open) => {
        if (!open) actions.closeDialog();
      }}
    >
      <GlassDialogContent className="fbd-scope fbd-dialog fbd-dialog-wide" data-testid="load-requirements-dialog">
        <GlassDialogTitle>{t('从飞书加载我的需求')}</GlassDialogTitle>
        <GlassDialogDescription>
          {t('来自「我参与的需求 / 待办」；已关联的需求会自动禁用。导入后仍然可以在需求卡片上改开发主分支。')}
        </GlassDialogDescription>
        <div className="fbd-dialog-form">
          {items === null && !error && (
            <div className="fbd-inline-note">
              <LoaderCircle size={14} className="animate-spin" aria-hidden /> {t('正在从飞书加载我参与的需求…')}
            </div>
          )}
          {error && (
            <div className="fbd-dialog-error" role="alert">
              {t('加载失败：{error}', { error })}
            </div>
          )}
          {items !== null && items.length === 0 && (
            <div className="fbd-inline-note">
              <CircleAlert size={14} aria-hidden />{' '}
              {t('没有找到我参与的需求；请确认飞书项目凭证有效、且当前账号有需求权限。')}
            </div>
          )}
          {items !== null && items.length > 0 && (
            <div className="fbd-import-list" role="group" aria-label={t('可导入的飞书需求')}>
              {items.map((item) => {
                const disabled = Boolean(item.alreadyImported);
                const checked = disabled || Boolean(selected[item.workItemId]);
                return (
                  <label key={item.workItemId} className="fbd-import-item" data-disabled={disabled || undefined}>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={(event) =>
                        setSelected((before) => ({ ...before, [item.workItemId]: event.target.checked }))
                      }
                      data-testid={`import-item-${item.workItemId}`}
                    />
                    <span>
                      <span className="fbd-import-title">
                        #{item.workItemId} · {item.title}
                      </span>
                      <span className="fbd-import-sub">
                        {item.status} · {item.alreadyImported ? t('已关联，无需重复导入') : t('点击勾选导入')}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
        <GlassDialogFooter>
          <DialogCancelButton testId="cancel-load-requirements" />
          <ActionButton
            tone="primary"
            size="md"
            loading={loading}
            disabled={selectedIds.length === 0 || loading}
            onClick={submit}
            className="fbd-dialog-action"
            data-testid="confirm-import-requirements"
          >
            {selectedIds.length > 0 ? tp('导入 {count} 个需求', selectedIds.length) : t('导入 需求')}
          </ActionButton>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

/* --------------------------------------------------------------- trigger dialog */

type TriggerKind = 'daily' | 'weekly' | 'monday' | 'custom-cron' | 'custom-rrule';

const TRIGGER_KINDS: Array<{
  value: TriggerKind;
  label: MessageKey;
  mode: TriggerMode;
  preset: TriggerPreset | null;
  expr: string;
}> = [
  {
    value: 'daily',
    label: '每天 01:00（cron）',
    mode: 'cron',
    preset: 'daily',
    expr: '0 1 * * *',
  },
  {
    value: 'weekly',
    label: '每周二、四 01:00（RRULE）',
    mode: 'rrule',
    preset: 'weekly',
    expr: 'FREQ=WEEKLY;BYDAY=TU,TH;BYHOUR=1;BYMINUTE=0',
  },
  {
    value: 'monday',
    label: '每周一 09:00（cron）',
    mode: 'cron',
    preset: null,
    expr: '0 9 * * 1',
  },
  { value: 'custom-cron', label: '自定义 cron', mode: 'cron', preset: null, expr: '' },
  { value: 'custom-rrule', label: '自定义 RRULE', mode: 'rrule', preset: null, expr: '' },
];

function triggerKindOf(trigger?: Trigger): TriggerKind {
  if (!trigger) return 'daily';
  if (trigger.mode === 'cron' && trigger.expr.replace(/\s+/g, ' ') === '0 1 * * *') return 'daily';
  if (trigger.mode === 'rrule' && trigger.expr.toUpperCase().includes('BYDAY=TU,TH')) return 'weekly';
  if (trigger.mode === 'cron' && trigger.expr.replace(/\s+/g, ' ') === '0 9 * * 1') return 'monday';
  return trigger.mode === 'rrule' ? 'custom-rrule' : 'custom-cron';
}

interface TriggerFormState {
  kind: TriggerKind;
  expr: string;
  error: string | null;
  submitting: boolean;
}

type TriggerFormAction =
  | { type: 'kind'; kind: TriggerKind; expr: string }
  | { type: 'expr'; expr: string }
  | { type: 'submit' }
  | { type: 'failed'; message: string }
  | { type: 'done' };

function triggerFormReducer(state: TriggerFormState, action: TriggerFormAction): TriggerFormState {
  switch (action.type) {
    case 'kind':
      return { ...state, kind: action.kind, expr: action.expr, error: null };
    case 'expr':
      return { ...state, expr: action.expr, error: null };
    case 'submit':
      return { ...state, submitting: true, error: null };
    case 'failed':
      return { ...state, submitting: false, error: action.message };
    case 'done':
      return { ...state, submitting: false, error: null };
    default:
      return state;
  }
}

function TriggerDialog({ reqId, trigger }: { reqId: string; trigger?: Trigger }) {
  const { actions } = useApp();
  const { t, locale } = useI18n();
  const kind = triggerKindOf(trigger);
  const initialExpr = trigger?.expr ?? TRIGGER_KINDS.find((item) => item.value === kind)?.expr ?? '';
  const [state, dispatch] = useReducer(triggerFormReducer, { kind, expr: initialExpr, error: null, submitting: false });
  const kindMeta = TRIGGER_KINDS.find((item) => item.value === state.kind) ?? TRIGGER_KINDS[0]!;
  const isCustom = state.kind === 'custom-cron' || state.kind === 'custom-rrule';
  const expr = isCustom ? state.expr.trim() : kindMeta.expr;
  const submit = async (): Promise<void> => {
    if (!expr) {
      dispatch({ type: 'failed', message: t('请填写表达式。') });
      return;
    }
    dispatch({ type: 'submit' });
    try {
      const input: TriggerInput & { id?: string } = {
        ...(trigger?.id ? { id: trigger.id } : {}),
        mode: kindMeta.mode,
        preset: kindMeta.preset,
        expr,
        timezone: 'Asia/Shanghai',
        enabled: trigger?.enabled ?? true,
      };
      await actions.upsertTrigger(reqId, input);
      dispatch({ type: 'done' });
    } catch (error) {
      dispatch({ type: 'failed', message: error instanceof Error ? error.message : String(error) });
    }
  };
  const preview = describeTrigger(
    {
      id: '',
      reqId,
      mode: kindMeta.mode,
      preset: kindMeta.preset,
      expr,
      timezone: 'Asia/Shanghai',
      enabled: true,
    },
    locale,
  );
  return (
    <GlassDialog
      open
      onOpenChange={(open) => {
        if (!open) actions.closeDialog();
      }}
    >
      <GlassDialogContent className="fbd-scope fbd-dialog" data-testid="trigger-dialog">
        <GlassDialogTitle>{trigger ? t('编辑触发规则') : t('添加触发规则')}</GlassDialogTitle>
        <GlassDialogDescription>
          {t('错过的触发只补最近一次；按需补跑，不重复补历史。时区固定为 Asia/Shanghai。')}
        </GlassDialogDescription>
        <div className="fbd-dialog-form">
          <div className="fbd-dialog-field fbd-dialog-select">
            <label htmlFor="fbd-trigger-kind">{t('规则类型')}</label>
            <GlassSelect
              label={t('规则类型')}
              triggerId="fbd-trigger-kind"
              triggerTestId="trigger-kind"
              value={state.kind}
              options={TRIGGER_KINDS.map((item) => ({ value: item.value, label: t(item.label) }))}
              onValueChange={(next) => {
                if (!next) return;
                const meta = TRIGGER_KINDS.find((item) => item.value === next);
                dispatch({ type: 'kind', kind: next as TriggerKind, expr: meta?.expr ?? '' });
              }}
              className="!w-full"
            />
          </div>
          {isCustom ? (
            <div className="fbd-dialog-field">
              <label htmlFor="fbd-trigger-expr">
                {state.kind === 'custom-cron' ? t('cron 表达式（5 段）') : t('RRULE 表达式')}
              </label>
              <AppInput
                id="fbd-trigger-expr"
                aria-label={t('触发表达式')}
                size="md"
                value={state.expr}
                onValueChange={(next) => dispatch({ type: 'expr', expr: next })}
                placeholder={state.kind === 'custom-cron' ? '0 1 * * *' : 'FREQ=WEEKLY;BYDAY=TU,TH;BYHOUR=1;BYMINUTE=0'}
                clearable={false}
                className="!w-full"
                data-testid="trigger-expr"
              />
            </div>
          ) : (
            <div className="fbd-inline-note">
              <span className="mono">{kindMeta.expr}</span> · {kindMeta.mode === 'rrule' ? 'RRULE' : 'cron'}{' '}
              {t('表达式由预设生成')}
            </div>
          )}
          {expr && (
            <div className="fbd-preview-line">
              {t('预览：')} <b>{preview.title}</b> <span className="caption">· {preview.subtitle}</span>
            </div>
          )}
          <div className="fbd-dialog-error" role="alert" aria-live="polite">
            {state.error}
          </div>
        </div>
        <GlassDialogFooter>
          <DialogCancelButton testId="cancel-trigger" disabled={state.submitting} />
          <ActionButton
            tone="primary"
            size="md"
            loading={state.submitting}
            disabled={state.submitting || !expr}
            onClick={submit}
            className="fbd-dialog-action"
            data-testid="save-trigger"
          >
            {trigger ? t('保存规则') : t('添加规则')}
          </ActionButton>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

/* ------------------------------------------------------------------ confirm dialog */

function ConfirmDialog() {
  const { state, actions } = useApp();
  const [submitting, setSubmitting] = useState(false);
  const dialog = state.dialog;
  if (!dialog || dialog.kind !== 'confirm') return null;
  const confirm = async (): Promise<void> => {
    if (submitting) return;
    setSubmitting(true);
    await actions.confirmDialogAction();
    setSubmitting(false);
  };
  const danger = dialog.tone === 'danger';
  return (
    <GlassDialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) actions.closeDialog();
      }}
    >
      <GlassDialogContent className="fbd-scope fbd-dialog" data-testid="confirm-dialog">
        <GlassDialogTitle>{dialog.title}</GlassDialogTitle>
        <GlassDialogDescription>{dialog.description}</GlassDialogDescription>
        <GlassDialogFooter>
          <DialogCancelButton testId="cancel-confirm" disabled={submitting} />
          <ActionButton
            tone={danger ? 'danger' : 'primary'}
            size="md"
            loading={submitting}
            onClick={confirm}
            className="fbd-dialog-action"
            data-testid="confirm-dialog-action"
          >
            {dialog.confirmLabel}
          </ActionButton>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

/* --------------------------------------------------------------------- log dialog */

function LogDialog({ projectId, relPath, title }: { projectId: string; relPath: string; title: string }) {
  const { api, actions } = useApp();
  const { t, tp } = useI18n();
  const [result, setResult] = useState<DoctorLogResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .readDoctorLog(projectId, relPath)
      .then((value) => {
        if (alive) setResult(value);
      })
      .catch((reason: unknown) => {
        if (alive) setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      alive = false;
    };
  }, [api, projectId, relPath]);
  return (
    <GlassDialog
      open
      onOpenChange={(open) => {
        if (!open) actions.closeDialog();
      }}
    >
      <GlassDialogContent className="fbd-scope fbd-dialog fbd-dialog-wide" data-testid="log-dialog">
        <GlassDialogTitle>{title}</GlassDialogTitle>
        <GlassDialogDescription>
          <span className="mono">{relPath}</span> · {t('只读原文。验收结果以 .doctor-log 为唯一事实源。')}
        </GlassDialogDescription>
        <div className="fbd-dialog-form">
          {!result && !error && (
            <div className="fbd-inline-note">
              <LoaderCircle size={14} className="animate-spin" aria-hidden /> {t('正在读取日志…')}
            </div>
          )}
          {error && (
            <div className="fbd-dialog-error" role="alert">
              {t('读取失败：{error}。如果日志目录还没生成，可以先完成一次诊治，或到 git/MR 中重建视图。', { error })}
            </div>
          )}
          {result && (
            <>
              {result.entries && result.entries.length > 0 && (
                <div className="fbd-inline-note">
                  <Search size={13} aria-hidden />{' '}
                  {tp('目录下共有 {count} 个文件；点击下方按钮可查看第一份记录。', result.entries.length)}
                </div>
              )}
              <pre className="fbd-json-viewer" data-testid="doctor-log-json">
                {result.content}
              </pre>
            </>
          )}
        </div>
        <GlassDialogFooter>
          {result && (
            <TextButton
              tone="muted"
              onClick={() => {
                void navigator.clipboard?.writeText(result.content).then(
                  () => toast.success(t('日志原文已复制')),
                  () => toast.error(t('复制失败，请手动选择文本')),
                );
              }}
            >
              <Copy size={13} aria-hidden /> {t('复制原文')}
            </TextButton>
          )}
          <DialogCancelButton testId="close-log-dialog">{t('关闭')}</DialogCancelButton>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

/* -------------------------------------------------------------------- info dialog */

function InfoDialog({ title, message }: { title: string; message: string }) {
  const { actions } = useApp();
  const { t } = useI18n();
  return (
    <GlassDialog
      open
      onOpenChange={(open) => {
        if (!open) actions.closeDialog();
      }}
    >
      <GlassDialogContent className="fbd-scope fbd-dialog" data-testid="info-dialog">
        <GlassDialogTitle>{title}</GlassDialogTitle>
        <GlassDialogDescription>{message}</GlassDialogDescription>
        <GlassDialogFooter>
          <ActionButton
            tone="primary"
            size="md"
            className="fbd-dialog-action"
            onClick={() => actions.closeDialog()}
            data-testid="info-dialog-ok"
          >
            {t('知道了')}
          </ActionButton>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

export function DialogHost({ pickDirectory }: { pickDirectory?: PickDirectory }) {
  const { state } = useApp();
  const dialog = state.dialog;
  if (!dialog) return null;
  switch (dialog.kind) {
    case 'add-project':
      return <AddProjectDialog prefill={dialog.prefill} pickDirectory={pickDirectory} />;
    case 'add-requirement':
      return <AddRequirementDialog projectId={dialog.projectId} />;
    case 'load-requirements':
      return <LoadRequirementsDialog projectId={dialog.projectId} />;
    case 'trigger':
      return <TriggerDialog reqId={dialog.reqId} trigger={dialog.trigger} />;
    case 'confirm':
      return <ConfirmDialog />;
    case 'log':
      return <LogDialog projectId={dialog.projectId} relPath={dialog.relPath} title={dialog.title} />;
    case 'info':
      return <InfoDialog title={dialog.title} message={dialog.message} />;
    case 'self-check':
      return <SelfCheckPromptDialog key={JSON.stringify(dialog.target)} target={dialog.target} />;
    default:
      return null;
  }
}
