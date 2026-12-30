import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { FileText, Image as ImageIcon, Paperclip, X } from 'lucide-react';
import { GlassButton } from './liquid-glass/glass-button';
import { useI18n } from '../i18n';
import {
  checkFeedbackFiles,
  createPendingFeedbackFile,
  formatAttachmentSize,
  kindOf,
  mediaTypeOf,
  releasePendingFeedbackFile,
  MAX_FEEDBACK_FILES,
  type FeedbackFilesError,
  type PendingFeedbackFile,
} from '../lib/feedbackAttachments';

export interface FeedbackDraft {
  text: string;
  setText: (value: string) => void;
  attachments: PendingFeedbackFile[];
  files: File[];
  addFiles: (files: File[] | FileList | null | undefined) => void;
  removeAttachment: (id: string) => void;
  clear: () => void;
  error: string | null;
  canSubmit: boolean;
}

/**
 * Shared draft state for the review-rejection and supplement-note composers.
 * Files stay as browser File objects until submission; the API layer reads them as base64.
 */
export function useFeedbackDraft(initialText = ''): FeedbackDraft {
  const { t } = useI18n();
  const [text, setTextState] = useState(initialText);
  const [attachments, setAttachments] = useState<PendingFeedbackFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const attachmentsRef = useRef<PendingFeedbackFile[]>([]);

  useEffect(
    () => () => {
      for (const attachment of attachmentsRef.current) releasePendingFeedbackFile(attachment);
    },
    [],
  );

  const errorText = useCallback(
    (failure: FeedbackFilesError): string => {
      if (failure.code === 'empty') return t('空文件不能作为附件');
      if (failure.code === 'too_many') return t('最多添加 {count} 个附件', { count: failure.limit });
      if (failure.code === 'too_large') {
        return t('单个附件不能超过 {size}', { size: `${failure.limitMb}MB` });
      }
      return t('附件总大小不能超过 {size}', { size: `${failure.limitMb}MB` });
    },
    [t],
  );

  const addFiles = useCallback(
    (input: File[] | FileList | null | undefined) => {
      const incoming = Array.from(input ?? []);
      if (!incoming.length) return;
      const current = attachmentsRef.current;
      const checked = checkFeedbackFiles(
        current.map((item) => item.file),
        incoming,
      );
      setError(checked.error ? errorText(checked.error) : null);
      if (!checked.accepted.length) return;
      const next = [...current, ...checked.accepted.map(createPendingFeedbackFile)];
      attachmentsRef.current = next;
      setAttachments(next);
    },
    [errorText],
  );

  const removeAttachment = useCallback((id: string) => {
    const current = attachmentsRef.current;
    const removed = current.find((item) => item.id === id);
    if (removed) releasePendingFeedbackFile(removed);
    const next = current.filter((item) => item.id !== id);
    attachmentsRef.current = next;
    setAttachments(next);
    setError(null);
  }, []);

  const clear = useCallback(() => {
    for (const attachment of attachmentsRef.current) releasePendingFeedbackFile(attachment);
    attachmentsRef.current = [];
    setAttachments([]);
    setTextState('');
    setError(null);
  }, []);

  const setText = useCallback((value: string) => {
    setTextState(value);
    setError(null);
  }, []);

  return {
    text,
    setText,
    attachments,
    files: attachments.map((item) => item.file),
    addFiles,
    removeAttachment,
    clear,
    error,
    canSubmit: text.trim().length > 0 || attachments.length > 0,
  };
}

function pastedFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files = Array.from(data.files ?? []);
  if (files.length) return files;
  const collected: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file) collected.push(file);
  }
  return collected;
}

function hasFileDrag(data: DataTransfer | null): boolean {
  if (!data) return false;
  return Array.from(data.types ?? []).includes('Files');
}

function AttachmentRail({
  attachments,
  disabled,
  onRemove,
  testId,
}: {
  attachments: PendingFeedbackFile[];
  disabled: boolean;
  onRemove: (id: string) => void;
  testId: string;
}) {
  const { t } = useI18n();
  if (!attachments.length) return null;
  return (
    <div
      className="fbd-attachment-rail"
      role="list"
      aria-label={t('本次反馈附件')}
      data-testid={`${testId}-attachment-list`}
    >
      {attachments.map((attachment) => {
        const removeLabel = t('移除附件 {name}', { name: attachment.name });
        const meta = `${attachment.kind === 'image' ? t('图片') : t('文件')} · ${formatAttachmentSize(attachment.size)}`;
        if (attachment.kind === 'image' && attachment.previewUrl) {
          return (
            <div
              key={attachment.id}
              className="fbd-attach-image"
              role="listitem"
              title={`${attachment.name} · ${meta}`}
              data-testid={`${testId}-attachment-item`}
            >
              <img src={attachment.previewUrl} alt={attachment.name} />
              <button
                type="button"
                className="fbd-attach-remove"
                aria-label={removeLabel}
                title={removeLabel}
                disabled={disabled}
                onClick={() => onRemove(attachment.id)}
              >
                <X size={12} aria-hidden />
              </button>
            </div>
          );
        }
        const Icon = attachment.kind === 'image' ? ImageIcon : FileText;
        return (
          <div
            key={attachment.id}
            className="fbd-attach-file"
            role="listitem"
            title={`${attachment.name} · ${meta}`}
            data-testid={`${testId}-attachment-item`}
          >
            <span className="fbd-attach-file-icon" aria-hidden>
              <Icon size={17} />
            </span>
            <span className="fbd-attach-file-body">
              <span className="fbd-attach-file-name">{attachment.name}</span>
              <span className="fbd-attach-file-meta">{meta}</span>
            </span>
            <button
              type="button"
              className="fbd-attach-remove fbd-attach-remove-file"
              aria-label={removeLabel}
              title={removeLabel}
              disabled={disabled}
              onClick={() => onRemove(attachment.id)}
            >
              <X size={12} aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export interface FeedbackComposerProps {
  draft: FeedbackDraft;
  /** Prefix for data-testid hooks: `${testId}-attach`, `-attachment-input`, `-attachment-item`… */
  testId: string;
  textareaTestId: string;
  label: string;
  placeholder: string;
  disabled?: boolean;
  /** Ctrl/Cmd+Enter from the textarea; the owning form runs its normal submit checks. */
  onSubmit?: () => void;
}

/**
 * Agent-style feedback box: plain text plus files from the native picker, paste or drag/drop.
 * The container is a plain panel (glass is for controls); attach uses the real GlassButton.
 */
export function FeedbackComposer({
  draft,
  testId,
  textareaTestId,
  label,
  placeholder,
  disabled = false,
  onSubmit,
}: FeedbackComposerProps) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [dragActive, setDragActive] = useState(false);
  const hintId = useId();
  const errorId = useId();
  const atLimit = draft.attachments.length >= MAX_FEEDBACK_FILES;
  const controlsDisabled = disabled || atLimit;

  const addFromInput = (files: FileList | null): void => {
    draft.addFiles(files);
    if (inputRef.current) inputRef.current.value = '';
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    if (disabled) return;
    const files = pastedFiles(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    draft.addFiles(files);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      onSubmit?.();
    }
  };

  const onDragEnter = (event: DragEvent<HTMLDivElement>): void => {
    if (disabled || !hasFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    setDragActive(true);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (disabled || !hasFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    setDragActive(false);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    if (!hasFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    setDragActive(false);
    if (disabled) return;
    draft.addFiles(Array.from(event.dataTransfer.files ?? []));
  };

  const describedBy = [hintId, draft.error ? errorId : null].filter(Boolean).join(' ');

  return (
    <div
      className={`feedback-box fbd-feedback-box fbd-composer${dragActive ? ' is-dragging' : ''}`}
      data-testid={`${testId}-composer`}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <label htmlFor={`${testId}-feedback-input`} className="fbd-composer-label">
        {label}
      </label>
      <AttachmentRail
        attachments={draft.attachments}
        disabled={disabled}
        onRemove={draft.removeAttachment}
        testId={testId}
      />
      <textarea
        ref={textareaRef}
        id={`${testId}-feedback-input`}
        className="fbd-composer-input"
        placeholder={placeholder}
        value={draft.text}
        onChange={(event) => draft.setText(event.target.value)}
        onPaste={onPaste}
        onKeyDown={onKeyDown}
        disabled={disabled}
        data-testid={textareaTestId}
        aria-describedby={describedBy}
        aria-invalid={draft.error ? true : undefined}
        rows={3}
      />
      <div className="fbd-composer-bar">
        <input
          ref={inputRef}
          type="file"
          multiple
          className="fbd-composer-file-input"
          tabIndex={-1}
          aria-hidden="true"
          disabled={disabled}
          data-testid={`${testId}-attachment-input`}
          onChange={(event) => addFromInput(event.target.files)}
        />
        <GlassButton
          size="sm"
          material="tinted"
          className="fbd-composer-attach"
          icon={<Paperclip size={14} aria-hidden />}
          aria-label={t('添加附件')}
          title={atLimit ? t('最多添加 {count} 个附件', { count: MAX_FEEDBACK_FILES }) : t('添加附件')}
          disabled={controlsDisabled}
          onClick={() => inputRef.current?.click()}
          data-testid={`${testId}-attach`}
        />
        <span className="fbd-composer-hint" id={hintId}>
          {t('支持粘贴或拖入图片、文件')}
        </span>
        {draft.attachments.length > 0 && (
          <span className="fbd-composer-count">{t('已添加 {count} 个附件', { count: draft.attachments.length })}</span>
        )}
        <span className="fbd-composer-shortcut">{t('Ctrl / ⌘ + Enter 提交')}</span>
      </div>
      {dragActive && (
        <div className="fbd-composer-drop" aria-hidden="true" data-testid={`${testId}-dropzone`}>
          {t('支持粘贴或拖入图片、文件')}
        </div>
      )}
      {draft.error && (
        <div className="fbd-composer-error" role="alert" id={errorId} data-testid={`${testId}-attachment-error`}>
          {draft.error}
        </div>
      )}
    </div>
  );
}

/** Compact read-only summary used by the rework confirmation dialog. */
export function PendingFilesSummary({ files }: { files?: File[] }) {
  const { t } = useI18n();
  if (!files || files.length === 0) return null;
  return (
    <ul className="fbd-pending-files" aria-label={t('本次反馈附件')}>
      {files.map((file, index) => {
        const kind = kindOf(file);
        const Icon = kind === 'image' ? ImageIcon : FileText;
        return (
          <li key={`${file.name}-${index}`} className="fbd-pending-file">
            <Icon size={13} aria-hidden />
            <span className="fbd-pending-file-name">{file.name || t('文件')}</span>
            <span className="fbd-pending-file-meta">
              {kind === 'image' ? t('图片') : t('文件')} · {formatAttachmentSize(file.size)}
            </span>
            <span className="sr-only">{mediaTypeOf(file)}</span>
          </li>
        );
      })}
    </ul>
  );
}

export default FeedbackComposer;
