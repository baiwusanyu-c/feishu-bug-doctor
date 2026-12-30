import { FileCheck2, FolderGit2, History, Info, Play, RotateCcw, Save, X } from 'lucide-react';
import { useId, useReducer } from 'react';
import type { ReactNode } from 'react';
import { ActionButton, TextButton } from './ActionButton';
import { Chip } from './Chip';
import { GlassDialog, GlassDialogContent, GlassDialogDescription, GlassDialogTitle } from './liquid-glass/glass-dialog';
import { findBugInState, type SelfCheckDialogTarget } from '../state/appReducer';
import { PendingFilesSummary } from './FeedbackComposer';
import { createPromptDraftState, isPromptDraftDirty, promptDraftReducer, promptStats } from '../state/promptDraft';
import { useApp } from '../state/AppContext';
import { useI18n } from '../i18n';
import type { Bug, Project, Snapshot } from '../types';
import { normalizeSelfCheckPrompt } from '../lib/selfCheckPrompt';

export interface SelfCheckDialogInfo {
  target: SelfCheckDialogTarget;
  project: Project;
  bug?: Bug;
  initialPrompt: string;
}

/**
 * Resolve the prompt that must be prefilled for each entry point.
 *
 * A fresh manual trigger starts from the effective project prompt. Rework and continue both restore
 * the bug's last saved snapshot, so an edit made in the previous round survives the next round.
 * Only bugs created before snapshots existed fall back to the project prompt.
 */
export function resolveSelfCheckDialogInfo(
  snapshot: Snapshot,
  target: SelfCheckDialogTarget,
): SelfCheckDialogInfo | null {
  if (target.kind === 'project') {
    const project = snapshot.projects.find((item) => item.id === target.projectId);
    if (!project) return null;
    return { target, project, initialPrompt: normalizeSelfCheckPrompt(project.selfCheckPrompt) };
  }
  const bug = findBugInState(snapshot, target.bugKey);
  if (!bug) return null;
  const project = snapshot.projects.find((item) => item.id === bug.projectId);
  if (!project) return null;
  const projectPrompt = normalizeSelfCheckPrompt(project.selfCheckPrompt);
  if (target.kind === 'manual') return { target, project, bug, initialPrompt: projectPrompt };
  const stored = normalizeSelfCheckPrompt(bug.selfCheckPrompt);
  return { target, project, bug, initialPrompt: stored || projectPrompt };
}

/** The dialog shell. It only resolves data; the body owns the event-driven draft reducer. */
export function SelfCheckPromptDialog({ target }: { target: SelfCheckDialogTarget }) {
  const { state } = useApp();
  if (!state.snapshot) return null;
  const info = resolveSelfCheckDialogInfo(state.snapshot, target);
  if (!info) return null;
  return <SelfCheckPromptDialogBody info={info} />;
}

function PromptHeading({
  mark,
  title,
  subtitle,
  side,
  kicker,
}: {
  mark: ReactNode;
  title: string;
  subtitle: ReactNode;
  side?: ReactNode;
  kicker?: ReactNode;
}) {
  return (
    <div className="fbd-selfcheck-head">
      <span className="fbd-selfcheck-mark" aria-hidden>
        {mark}
      </span>
      <div className="fbd-selfcheck-titleblock">
        {kicker}
        <GlassDialogTitle className="fbd-selfcheck-title">{title}</GlassDialogTitle>
        <GlassDialogDescription className="fbd-selfcheck-sub">{subtitle}</GlassDialogDescription>
      </div>
      {side}
    </div>
  );
}

function SelfCheckPromptDialogBody({ info }: { info: SelfCheckDialogInfo }) {
  const { actions } = useApp();
  const { t } = useI18n();
  const target = info.target;
  const project = info.project;
  const bug = info.bug;
  const isProject = target.kind === 'project';
  const isCustomProject = project.selfCheckPromptIsCustom;
  const fieldId = useId();
  const [form, dispatch] = useReducer(promptDraftReducer, createPromptDraftState(info.initialPrompt));
  const normalized = normalizeSelfCheckPrompt(form.draft);
  const stats = promptStats(form.draft);
  const dirty = isPromptDraftDirty(form);
  const textareaSizeClass = isProject
    ? isCustomProject
      ? ' is-medium'
      : ''
    : target.kind === 'continue'
      ? ' is-tall'
      : ' is-bug';
  const canSubmit = normalized.length > 0 && !form.submitting && (!isProject || isCustomProject || dirty);
  const close = (): void => {
    if (!form.submitting) actions.closeDialog();
  };

  const submit = async (): Promise<void> => {
    if (!canSubmit) return;
    dispatch({ type: 'submit' });
    const ok = await actions.submitSelfCheckDialog(normalized);
    if (ok) dispatch({ type: 'saved', value: normalized });
    else dispatch({ type: 'failed' });
  };

  const restore = async (): Promise<void> => {
    if (form.submitting) return;
    dispatch({ type: 'submit' });
    const ok = await actions.restoreProjectSelfCheck(project.id);
    if (ok) actions.closeDialog();
    else dispatch({ type: 'failed' });
  };

  const closeButton = (
    <button
      type="button"
      className="fbd-selfcheck-close"
      aria-label={t('关闭')}
      onClick={close}
      disabled={form.submitting}
    >
      <X size={17} aria-hidden />
    </button>
  );

  const promptField = (
    <div className="fbd-selfcheck-field">
      <div className="fbd-selfcheck-fieldhead">
        <label htmlFor={fieldId}>{t('自检提示词')}</label>
        <span
          className={`fbd-selfcheck-hint${target.kind === 'project' ? '' : ' is-source'}`}
          data-testid="self-check-source"
        >
          {target.kind === 'project'
            ? isCustomProject
              ? t('只作用于这个项目')
              : t('默认加载全局当前值')
            : target.kind === 'manual'
              ? t('默认：项目自检 · 当前生效')
              : target.kind === 'rework'
                ? t('默认：上一次的 Bug 自检提示词')
                : t('预填上一次保存的 Bug 自检提示词')}
        </span>
      </div>
      <textarea
        id={fieldId}
        className={`fbd-selfcheck-textarea${textareaSizeClass}`}
        value={form.draft}
        onChange={(event) => dispatch({ type: 'edit', value: event.target.value })}
        aria-label={isProject ? t('项目自检提示词') : t('Bug 自检提示词')}
        aria-invalid={normalized.length === 0 ? true : undefined}
        spellCheck={false}
        disabled={form.submitting}
        data-testid="self-check-textarea"
      />
      {normalized.length === 0 ? (
        <div className="fbd-dialog-error" role="alert">
          {t('自检提示词不能为空。')}
        </div>
      ) : (
        <div className="fbd-selfcheck-meta">
          <span>Markdown</span>
          <span className="sep" aria-hidden />
          <span>{t('{lines} 行 · {chars} 字符', { lines: stats.lines, chars: stats.chars })}</span>
        </div>
      )}
    </div>
  );

  if (isProject) {
    const title = t('项目自检提示词');
    return (
      <GlassDialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <GlassDialogContent
          className="fbd-scope fbd-dialog fbd-selfcheck-dialog"
          tint={0.82}
          data-testid="project-self-check-dialog"
          data-self-check-kind="project"
        >
          <div className="fbd-selfcheck-scroll">
            <PromptHeading
              mark={<FileCheck2 size={19} aria-hidden />}
              title={title}
              subtitle={project.title}
              side={
                <div className="fbd-selfcheck-headside">
                  <Chip tone={isCustomProject ? 'blue' : 'neutral'} dot>
                    {isCustomProject ? t('项目自定义') : t('继承全局')}
                  </Chip>
                  {closeButton}
                </div>
              }
            />
            {promptField}
            <div className="fbd-selfcheck-note fbd-selfcheck-storage">
              <FolderGit2 size={13} aria-hidden />
              <span>
                {t('保存在项目根 .doctor/self-check.md · 不自动加入 .gitignore 或提交；是否纳入 Git 由你决定。')}
              </span>
            </div>
            <div className="fbd-selfcheck-footer">
              <div className="fbd-selfcheck-footer-left">
                {isCustomProject ? (
                  <>
                    <TextButton
                      tone="muted"
                      className="fbd-selfcheck-restore"
                      onClick={() => void restore()}
                      disabled={form.submitting}
                      data-testid="restore-project-self-check"
                    >
                      <RotateCcw size={13} aria-hidden />
                      {t('恢复继承全局')}
                    </TextButton>
                    <span className="fbd-selfcheck-footnote">{t('删除覆盖，之后跟随全局。')}</span>
                  </>
                ) : (
                  <span className="fbd-selfcheck-footnote">
                    {t('未改动则继续继承全局；修改并保存后才会形成项目自检。')}
                  </span>
                )}
              </div>
              <div className="fbd-selfcheck-actions">
                <ActionButton tone="clear" size="md" onClick={close} disabled={form.submitting}>
                  {t('取消')}
                </ActionButton>
                <ActionButton
                  tone="primary"
                  size="md"
                  icon={<Save size={13} aria-hidden />}
                  loading={form.submitting}
                  disabled={!canSubmit}
                  onClick={() => void submit()}
                  data-testid="save-project-self-check"
                >
                  {isCustomProject ? t('保存修改') : t('保存为项目自检')}
                </ActionButton>
              </div>
            </div>
          </div>
        </GlassDialogContent>
      </GlassDialog>
    );
  }

  if (!bug) return null;
  const isContinue = target.kind === 'continue';
  const isRework = target.kind === 'rework';
  const headingTitle = isContinue ? t('自检提示词') : isRework ? t('返工') : t('立即诊治');
  const actionLabel = isContinue ? t('继续修复') : isRework ? t('开始返工') : t('开始诊治');
  const actionIcon = isContinue ? (
    <History size={13} aria-hidden />
  ) : isRework ? (
    <RotateCcw size={13} aria-hidden />
  ) : (
    <Play size={13} aria-hidden />
  );
  const bugLine = (
    <>
      <span className="mono">#{bug.bugId}</span> · {bug.title}
    </>
  );
  return (
    <GlassDialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <GlassDialogContent
        className="fbd-scope fbd-dialog fbd-selfcheck-dialog"
        tint={0.82}
        data-testid="bug-self-check-dialog"
        data-self-check-kind={target.kind}
      >
        <div className="fbd-selfcheck-scroll">
          <PromptHeading
            mark={<FileCheck2 size={19} aria-hidden />}
            title={headingTitle}
            kicker={
              isContinue ? (
                <div className="fbd-selfcheck-kicker">
                  <History size={12} aria-hidden />
                  {t('继续修复 · 中断后')}
                </div>
              ) : undefined
            }
            subtitle={isContinue ? t('继续前确认；只影响这个 bug 的后续修复。') : bugLine}
            side={<div className="fbd-selfcheck-headside">{closeButton}</div>}
          />

          {isContinue ? (
            <>
              <p className="fbd-selfcheck-desc">
                {t('这次会接着中断前的进度继续。默认沿用上一次保存的这个 bug 自检提示词，可以改完再继续。')}
              </p>
              <div className="fbd-selfcheck-bugcontext">
                <span className="mono">#{bug.bugId}</span>
                <strong>{bug.title}</strong>
                <Chip tone="amber" dot>
                  {t('已中断')}
                </Chip>
                <span className="fbd-selfcheck-bugproject">{project.title}</span>
              </div>
              <div className="fbd-selfcheck-interrupted">
                <History size={13} aria-hidden />
                <span>{t('上次已中断 · worktree 与已有提交保留')}</span>
              </div>
              <div className="fbd-selfcheck-sourcebar">
                <History size={14} aria-hidden />
                <span className="fbd-selfcheck-source-label">{t('默认来源')}</span>
                <strong>{t('上一次保存的 Bug 自检快照')}</strong>
                <TextButton
                  tone="brand"
                  className="fbd-selfcheck-source-link"
                  onClick={() => dispatch({ type: 'replace', value: project.selfCheckPrompt })}
                  disabled={form.submitting}
                  data-testid="use-project-current-self-check"
                >
                  {t('改用项目当前值')}
                </TextButton>
              </div>
            </>
          ) : null}

          {isRework ? (
            <div className="fbd-selfcheck-feedback">
              <strong>{t('本轮验收反馈')}</strong>
              <span>{target.feedback || t('（仅附件）')}</span>
              <PendingFilesSummary files={target.files} />
            </div>
          ) : null}

          {promptField}

          {isContinue ? (
            <div className="fbd-selfcheck-note">
              <Info size={13} aria-hidden />
              <span>
                {t('项目和全局在中断期间改过，也不改变这里默认加载的快照。点「继续修复」才会用当前文本替换它。')}
              </span>
            </div>
          ) : (
            <div className="fbd-selfcheck-note">
              <Info size={13} aria-hidden />
              <span>
                {isRework
                  ? t('开始后更新 bug 快照，不改项目自检；下次返工或续修默认沿用这一次的值。')
                  : t('仅用于这个 bug 的本次修复；后续返工或中断续修会默认沿用此快照，不改项目自检。')}
              </span>
            </div>
          )}

          <div className="fbd-selfcheck-footer">
            <div className="fbd-selfcheck-actions">
              <ActionButton tone="clear" size="md" onClick={close} disabled={form.submitting}>
                {t('取消')}
              </ActionButton>
              <ActionButton
                tone="primary"
                size="md"
                icon={actionIcon}
                loading={form.submitting}
                disabled={!canSubmit}
                onClick={() => void submit()}
                data-testid="confirm-self-check"
              >
                {actionLabel}
              </ActionButton>
            </div>
          </div>
        </div>
      </GlassDialogContent>
    </GlassDialog>
  );
}
