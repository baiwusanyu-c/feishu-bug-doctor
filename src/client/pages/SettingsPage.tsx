import { useState } from 'react';
import type { ReactNode } from 'react';
import {
  Bell,
  CheckCircle2,
  CircleAlert,
  Code2,
  Download,
  ExternalLink,
  FileCheck2,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Send,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { toast } from '../toast';
import { ActionButton, TextButton } from '../components/ActionButton';
import { Chip } from '../components/Chip';
import { AppInput } from '../components/AppInput';
import { PageHeader } from '../components/PageHeader';
import { Switch } from '../components/liquid-glass/controls/Switch';
import { SelfCheckPromptSettings } from '../components/SelfCheckPromptSettings';
import { useApp } from '../state/AppContext';
import { useI18n, type Translate } from '../i18n';
import type { MessageKey } from '../i18n/messages';
import type { CredentialKind, CredentialState, VerifyResult } from '../types';
import type { SettingsSection } from '../state/appReducer';
import { formatShortDate, formatSyncTime } from '../lib/format';
import { SECRET_MASK, scrollTopForSection, secretFieldValue } from '../lib/uiState';

const SECTION_META: Array<{ key: SettingsSection; label: MessageKey; icon: ReactNode; id: string }> = [
  { key: 'feishu', label: '飞书项目凭证', icon: <KeyRound size={15} aria-hidden />, id: 'fbd-settings-feishu' },
  { key: 'platform', label: '代码平台', icon: <Code2 size={15} aria-hidden />, id: 'fbd-settings-platform' },
  { key: 'notify', label: '飞书机器人通知', icon: <Bell size={15} aria-hidden />, id: 'fbd-settings-notify' },
  {
    key: 'defaults',
    label: '诊治默认值',
    icon: <SlidersHorizontal size={15} aria-hidden />,
    id: 'fbd-settings-defaults',
  },
  {
    key: 'self-check',
    label: '自检提示词',
    icon: <FileCheck2 size={15} aria-hidden />,
    id: 'fbd-settings-self-check',
  },
];

const DEFAULT_SECRET_FILE = 'C:\\Users\\chenzhihui\\.dsh\\credentials\\feishu.json';

function credentialLabel(cred: CredentialState, t: Translate): { label: string; tone: 'green' | 'amber' | 'neutral' } {
  if (!cred.configured) return { label: t('未配置'), tone: 'neutral' };
  if (cred.verifyStatus === 'connected') return { label: t('已连接'), tone: 'green' };
  if (cred.verifyStatus === 'failed') return { label: t('验证失败'), tone: 'amber' };
  return { label: t('credential.unverified'), tone: 'amber' };
}

function persistedResult(cred: CredentialState | undefined): VerifyResult | null {
  if (!cred?.verifyMessage) return null;
  return { ok: cred.verifyStatus === 'connected', message: cred.verifyMessage };
}

/**
 * Verification output lives in its own block below the action row. It never participates in the
 * button row's flex layout, so a message (or a long error) cannot push or resize buttons.
 */
function VerifyOutput({
  result,
  persisted,
  persistedPrefix,
  testId,
}: {
  result: VerifyResult | null;
  persisted?: VerifyResult | null;
  persistedPrefix?: string;
  testId: string;
}) {
  const shown = result ?? persisted ?? null;
  if (!shown?.message) return null;
  return (
    <div
      className={`fbd-verify-result ${shown.ok ? 'is-ok' : 'is-error'}`}
      role="status"
      aria-live="polite"
      data-testid={testId}
    >
      {shown.ok ? <CheckCircle2 size={13} aria-hidden /> : <CircleAlert size={13} aria-hidden />}
      <span>
        {!result && persistedPrefix ? persistedPrefix : ''}
        {shown.message}
      </span>
    </div>
  );
}

interface VerifyButtonProps {
  kind: 'feishu' | 'codeup' | 'github' | 'notify';
  label: string;
  projectId?: string;
  icon?: ReactNode;
  testId?: string;
  onResult: (result: VerifyResult) => void;
}

function VerifyButton({ kind, label, projectId, icon, testId, onResult }: VerifyButtonProps) {
  const { state, actions } = useApp();
  const busy = Boolean(state.busy[`verify:${kind}`]);
  return (
    <ActionButton
      tone="clear"
      size="sm"
      className="fbd-verify-btn"
      icon={icon}
      loading={busy}
      onClick={async () => {
        onResult(await actions.verify(kind, projectId));
      }}
      data-testid={testId}
    >
      {label}
    </ActionButton>
  );
}

function SecretField({
  kind,
  label,
  placeholder,
  wide = false,
  storageMode,
  filePath,
}: {
  kind: CredentialKind;
  label: string;
  placeholder: string;
  wide?: boolean;
  storageMode?: 'dsh' | 'file';
  filePath?: string | null;
}) {
  const { state, actions } = useApp();
  const { t } = useI18n();
  const cred = state.snapshot?.settings.credentials[kind];
  const [draft, setDraft] = useState('');
  const [justSaved, setJustSaved] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [editing, setEditing] = useState(false);
  if (!cred) return null;
  const saving = Boolean(state.busy[`credential:${kind}`]);
  const masked = Boolean(cred.configured) && !editing;
  const effectiveMode = storageMode ?? cred.storageMode;
  const effectivePath = effectiveMode === 'file' ? (filePath ?? cred.filePath ?? undefined) : undefined;
  const commit = async (): Promise<void> => {
    const value = draft.trim();
    if (!value) {
      setDraft('');
      setEditing(false);
      return;
    }
    const ok = await actions.saveCredential(kind, value, effectiveMode, effectivePath);
    if (ok) {
      setDraft('');
      setEditing(false);
      setJustSaved(true);
    }
  };
  const clear = async (): Promise<void> => {
    if (clearing) return;
    setClearing(true);
    try {
      const ok = await actions.clearCredential(kind);
      if (ok) {
        setJustSaved(false);
        setDraft('');
        setEditing(false);
      }
    } finally {
      setClearing(false);
    }
  };
  return (
    <div className="fbd-field-row">
      <div className="fbd-field-inline-label">
        <span className="field-label">{label}</span>
        {justSaved && (
          <span className="fbd-save-state">
            <CheckCircle2 size={11} aria-hidden /> {t('已保存')}
          </span>
        )}
      </div>
      <div className="field-inline">
        <AppInput
          aria-label={label}
          type="password"
          autoComplete="off"
          size="md"
          clearable={false}
          placeholder={masked ? '' : placeholder}
          value={secretFieldValue({ configured: cred.configured, editing, draft })}
          onFocus={() => {
            if (!editing) {
              setEditing(true);
              if (cred.configured) setDraft('');
            }
          }}
          onValueChange={(value) => {
            if (value === SECRET_MASK) return;
            setEditing(true);
            setDraft(value);
            setJustSaved(false);
          }}
          onBlur={() => {
            void commit();
          }}
          end={saving ? <LoaderCircle size={14} className="animate-spin" aria-hidden /> : undefined}
          className={wide ? '!w-full' : '!w-full'}
          data-testid={`secret-input-${kind}`}
        />
        {cred.configured && (
          <TextButton
            tone="muted"
            onClick={() => {
              void clear();
            }}
            disabled={clearing || saving}
            aria-label={t('清除{label}', { label })}
            data-testid={`clear-credential-${kind}`}
          >
            {t('清除')}
          </TextButton>
        )}
      </div>
    </div>
  );
}

function SettingTextField({
  label,
  value,
  placeholder,
  readOnly = false,
  testId,
  onSave,
}: {
  label: string;
  value: string;
  placeholder?: string;
  readOnly?: boolean;
  testId?: string;
  onSave?: (value: string) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(value);
  const [saved, setSaved] = useState(false);
  const commit = async (): Promise<void> => {
    if (!onSave) return;
    const next = draft.trim();
    if (next === value) return;
    const ok = await onSave(next);
    setSaved(ok);
    if (!ok) setDraft(value);
  };
  return (
    <div className="fbd-default-field">
      <label htmlFor={`fbd-setting-${testId ?? label}`}>{label}</label>
      <div className="fbd-input-full">
        <AppInput
          id={`fbd-setting-${testId ?? label}`}
          aria-label={label}
          size="md"
          value={draft}
          onValueChange={(next) => {
            setDraft(next);
            setSaved(false);
          }}
          onBlur={() => {
            void commit();
          }}
          placeholder={placeholder}
          readOnly={readOnly}
          clearable={false}
          start={readOnly ? <LockKeyhole size={14} aria-hidden /> : undefined}
          className="!w-full"
          data-testid={testId}
        />
      </div>
      {saved && <span className="field-note">{t('已保存')}</span>}
    </div>
  );
}

function SettingNumberField({
  label,
  value,
  min,
  max,
  hint,
  testId,
  onSave,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  hint: string;
  testId?: string;
  onSave: (value: number) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(String(value));
  const [saved, setSaved] = useState(false);
  const commit = async (): Promise<void> => {
    if (draft.trim() === String(value)) return;
    const parsed = Number(draft);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
      toast.error(t('{label}需要是 {min}–{max} 的整数', { label, min, max }));
      setDraft(String(value));
      return;
    }
    const ok = await onSave(parsed);
    setSaved(ok);
    if (!ok) setDraft(String(value));
  };
  return (
    <div className="fbd-default-field">
      <label htmlFor={`fbd-setting-${testId ?? label}`}>{label}</label>
      <div className="fbd-input-full">
        <AppInput
          id={`fbd-setting-${testId ?? label}`}
          aria-label={label}
          size="md"
          inputMode="numeric"
          value={draft}
          onValueChange={(next) => {
            setDraft(next.replace(/[^\d]/g, ''));
            setSaved(false);
          }}
          onBlur={() => {
            void commit();
          }}
          clearable={false}
          className="!w-full"
          data-testid={testId}
        />
      </div>
      <span className="field-note">
        {saved ? `${t('已保存')} · ` : ''}
        {hint}
      </span>
    </div>
  );
}

export function SettingsPage() {
  const { state, actions } = useApp();
  const { t, locale } = useI18n();
  const snapshot = state.snapshot;
  const [importResult, setImportResult] = useState<VerifyResult | null>(null);
  const [feishuResult, setFeishuResult] = useState<VerifyResult | null>(null);
  const [codeupResult, setCodeupResult] = useState<VerifyResult | null>(null);
  const [githubResult, setGithubResult] = useState<VerifyResult | null>(null);
  const [notifyResult, setNotifyResult] = useState<VerifyResult | null>(null);
  const [notifySaved, setNotifySaved] = useState(false);
  const [feishuMode, setFeishuMode] = useState<'dsh' | 'file' | null>(null);
  const [filePathDraft, setFilePathDraft] = useState('');
  if (!snapshot) return null;
  const settings = snapshot.settings;
  const feishu = settings.credentials.feishuMcpToken;
  const codeup = settings.credentials.codeupPat;
  const github = settings.credentials.githubPat;
  const webhook = settings.credentials.feishuBotWebhook;
  const secret = settings.credentials.feishuBotSecret;
  const effectiveFeishuMode = feishuMode ?? feishu.storageMode;
  const effectiveFilePath = filePathDraft || feishu.filePath || settings.secretFilePathDefault || DEFAULT_SECRET_FILE;
  const feishuProject = snapshot.projects.find((p) => p.platform === 'yunxiao');
  const githubProject = snapshot.projects.find((p) => p.platform === 'github');
  const feishuChip = credentialLabel(feishu, t);
  const codeupChip = credentialLabel(codeup, t);
  const githubChip = credentialLabel(github, t);
  const webhookChip = credentialLabel(webhook, t);
  const busySettings = Boolean(state.busy.settings);

  const goSection = (section: SettingsSection): void => {
    actions.setSettingsSection(section);
    const id = SECTION_META.find((item) => item.key === section)?.id;
    if (!id) return;
    const scroller = document.getElementById('fbd-scroll');
    const target = document.getElementById(id);
    if (!scroller || !target) return;
    // Scroll only the plugin's own scroll container. `scrollIntoView` also scrolls overflow-hidden
    // ancestors inside DSH (`.fbd-root`), which left the panel blank below and stuck until remount.
    const scrollerRect = scroller.getBoundingClientRect();
    const top = scrollTopForSection(
      { scrollTop: scroller.scrollTop, top: scrollerRect.top },
      target.getBoundingClientRect().top,
    );
    scroller.scrollTo({ top, behavior: 'smooth' });
  };

  const setStorageMode = async (next: 'dsh' | 'file'): Promise<void> => {
    setFeishuMode(next);
    if (!feishu.configured) return;
    const ok = await actions.saveCredential(
      'feishuMcpToken',
      '',
      next,
      next === 'file' ? effectiveFilePath : undefined,
    );
    if (!ok) setFeishuMode(feishu.storageMode);
  };

  return (
    <>
      <PageHeader context={t('设置')} title={t('设置')} subtitle={t('凭证只保存在本机，不回显。')} />

      <div className="settings-layout fbd-settings-layout">
        <aside className="setting-nav fbd-settings-nav" aria-label={t('设置导航')}>
          {SECTION_META.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-current={state.settingsSection === item.key ? 'true' : undefined}
              onClick={() => goSection(item.key)}
              data-testid={`settings-nav-${item.key}`}
            >
              {item.icon}
              {t(item.label)}
            </button>
          ))}
          <p className="sn-note">{t('凭证只保存在本机，不写入仓库。')}</p>
        </aside>

        <div className="settings-col fbd-settings-col">
          {/* ① 飞书项目凭证 */}
          <section
            id="fbd-settings-feishu"
            className="card settings-card fbd-settings-card"
            data-testid="settings-card-feishu"
          >
            <div className="sh">
              <div>
                <h3>
                  <span className="sh-ico">
                    <KeyRound size={14} aria-hidden />
                  </span>
                  {t('飞书项目凭证')}
                </h3>
                <p>{t('读取飞书项目需求、缺陷与附件。')}</p>
              </div>
              <Chip tone={feishuChip.tone} dot>
                {feishuChip.label}
              </Chip>
            </div>

            <SecretField
              kind="feishuMcpToken"
              label={t('MCP Token')}
              placeholder={t('粘贴飞书项目 MCP Token')}
              storageMode={effectiveFeishuMode}
              filePath={effectiveFeishuMode === 'file' ? effectiveFilePath : null}
            />

            <div className="fbd-field-row">
              <div className="field-label">{t('存放位置')}</div>
              <div className="radio-row fbd-radio-row" role="radiogroup" aria-label={t('MCP Token 存放位置')}>
                <label className="fbd-radio">
                  <input
                    type="radio"
                    name="feishu-storage-mode"
                    value="dsh"
                    checked={effectiveFeishuMode === 'dsh'}
                    onChange={() => {
                      void setStorageMode('dsh');
                    }}
                    data-testid="feishu-storage-dsh"
                  />
                  <span className="fbd-radio-dot" aria-hidden />
                  {t('DSH 凭据库（推荐）')}
                </label>
                <label className="fbd-radio">
                  <input
                    type="radio"
                    name="feishu-storage-mode"
                    value="file"
                    checked={effectiveFeishuMode === 'file'}
                    onChange={() => {
                      void setStorageMode('file');
                    }}
                    data-testid="feishu-storage-file"
                  />
                  <span className="fbd-radio-dot" aria-hidden />
                  {t('自定义文件')}
                </label>
              </div>
              {effectiveFeishuMode === 'file' && (
                <div className="fbd-field-inline">
                  <AppInput
                    aria-label={t('自定义凭证文件绝对路径')}
                    size="md"
                    value={filePathDraft || effectiveFilePath}
                    onValueChange={(value) => setFilePathDraft(value)}
                    onBlur={() => {
                      const next = (filePathDraft || effectiveFilePath).trim();
                      if (next && next !== (feishu.filePath ?? effectiveFilePath)) {
                        void actions.saveCredential('feishuMcpToken', '', 'file', next).then((ok) => {
                          if (!ok) setFilePathDraft('');
                        });
                      }
                    }}
                    placeholder={DEFAULT_SECRET_FILE}
                    clearable={false}
                    className="!w-full"
                    data-testid="feishu-file-path"
                  />
                  <span className="field-note">{t('自定义文件为明文，请自行保管。')}</span>
                </div>
              )}
              <div className="field-note">{t('修改后需重新验证。')}</div>
            </div>

            <div className="foot-line">
              <ActionButton
                tone="clear"
                size="sm"
                icon={<Download size={13} />}
                loading={Boolean(state.busy['verify:import-feishu-global'])}
                onClick={async () => {
                  const result = await actions.importFeishuGlobal();
                  setImportResult(result);
                }}
                data-testid="import-feishu-token"
              >
                {t('从全局 MCP 导入')}
              </ActionButton>
              <VerifyButton
                kind="feishu"
                label={t('验证连接')}
                icon={<ShieldCheck size={13} />}
                testId="verify-feishu"
                onResult={setFeishuResult}
              />
            </div>
            <div className="fbd-verify-stack fbd-verify-stack--end">
              <VerifyOutput result={importResult} testId="import-feishu-result" />
              <VerifyOutput
                result={feishuResult}
                persisted={persistedResult(feishu)}
                persistedPrefix={t('上次验证 {date} · ', {
                  date: feishu.verifiedAt ? formatShortDate(feishu.verifiedAt, true, undefined, locale) : '—',
                })}
                testId="feishu-verify-result"
              />
            </div>
          </section>

          {/* ② 代码平台 */}
          <section
            id="fbd-settings-platform"
            className="card settings-card fbd-settings-card"
            data-testid="settings-card-platform"
          >
            <div className="sh">
              <div>
                <h3>
                  <span className="sh-ico">
                    <Code2 size={14} aria-hidden />
                  </span>
                  {t('代码平台')}
                </h3>
                <p>{t('按 remote 主机名自动路由云效 / GitHub。')}</p>
              </div>
              <Chip tone="neutral">{t('API 凭据')}</Chip>
            </div>

            <div className="platform-grid fbd-platform-grid">
              <div className="platform-box fbd-platform-box">
                <div className="pb-title">
                  <span>{t('云效 Codeup')}</span>
                  <Chip tone={codeupChip.tone} dot>
                    {codeupChip.label}
                  </Chip>
                </div>
                <div className="pb-sub">{t('组织 {org} · PAT', { org: settings.codeupOrgHint ?? t('自动识别') })}</div>
                <SecretField kind="codeupPat" label={t('云效 PAT')} placeholder={t('粘贴云效个人访问令牌')} />
                <div className="pb-actions fbd-row-actions">
                  <VerifyButton
                    kind="codeup"
                    label={t('自检')}
                    projectId={feishuProject?.id}
                    testId="verify-codeup"
                    onResult={setCodeupResult}
                  />
                  <a
                    className="link"
                    style={{ fontSize: 11.5 }}
                    href="https://codeup.aliyun.com/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t('获取个人访问令牌')} <ExternalLink size={11} aria-hidden />
                  </a>
                </div>
                <div className="fbd-platform-result">
                  <VerifyOutput
                    result={codeupResult}
                    persisted={persistedResult(codeup)}
                    testId="codeup-verify-result"
                  />
                </div>
              </div>

              <div className="platform-box fbd-platform-box">
                <div className="pb-title">
                  <span>GitHub</span>
                  <Chip tone={githubChip.tone} dot>
                    {githubChip.label}
                  </Chip>
                </div>
                <div className="pb-sub">{settings.githubAccountHint ?? t('fine-grained PAT · 仅目标仓库')}</div>
                <SecretField kind="githubPat" label={t('GitHub PAT')} placeholder={t('粘贴 fine-grained PAT')} />
                <div className="pb-actions fbd-row-actions">
                  <VerifyButton
                    kind="github"
                    label={t('自检')}
                    projectId={githubProject?.id}
                    testId="verify-github"
                    onResult={setGithubResult}
                  />
                  <a
                    className="link"
                    style={{ fontSize: 11.5 }}
                    href="https://github.com/settings/tokens?type=beta"
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t('创建 fine-grained PAT')} <ExternalLink size={11} aria-hidden />
                  </a>
                </div>
                <div className="fbd-platform-result">
                  <VerifyOutput
                    result={githubResult}
                    persisted={persistedResult(github)}
                    testId="github-verify-result"
                  />
                </div>
              </div>
            </div>
            <div className="field-note" style={{ marginTop: 10 }}>
              {t('推送走本机 git 凭据；PAT 仅用于 MR / PR。')}
            </div>
          </section>

          {/* ③ 飞书机器人通知 */}
          <section
            id="fbd-settings-notify"
            className="card settings-card fbd-settings-card"
            data-testid="settings-card-notify"
          >
            <div className="sh">
              <div>
                <h3>
                  <span className="sh-ico">
                    <Bell size={14} aria-hidden />
                  </span>
                  {t('飞书机器人通知')}
                </h3>
                <p>{t('诊治结束后把摘要推到飞书群。')}</p>
              </div>
              <Chip tone={webhookChip.tone} dot>
                {webhook.configured ? t('已开启') : t('未配置')}
              </Chip>
            </div>

            <SecretField kind="feishuBotWebhook" label={t('Webhook')} placeholder={t('粘贴群机器人 Webhook URL')} />
            <SecretField kind="feishuBotSecret" label={t('签名密钥')} placeholder={t('可选：群机器人的签名密钥')} />

            <div className="fbd-field-row">
              <div className="radio-row fbd-radio-row" role="radiogroup" aria-label={t('测试消息格式')}>
                <label className="fbd-radio">
                  <input
                    type="radio"
                    name="notify-card-mode"
                    value="card"
                    checked={settings.notifyCard}
                    onChange={() => {
                      void actions.setSettings({ notifyCard: true }).then((ok) => setNotifySaved(ok));
                    }}
                    data-testid="notify-card"
                  />
                  <span className="fbd-radio-dot" aria-hidden />
                  {t('消息卡片')}
                </label>
                <label className="fbd-radio">
                  <input
                    type="radio"
                    name="notify-card-mode"
                    value="text"
                    checked={!settings.notifyCard}
                    onChange={() => {
                      void actions.setSettings({ notifyCard: false }).then((ok) => setNotifySaved(ok));
                    }}
                    data-testid="notify-text"
                  />
                  <span className="fbd-radio-dot" aria-hidden />
                  {t('纯文本')}
                </label>
                {notifySaved && (
                  <span className="fbd-save-state">
                    <CheckCircle2 size={11} aria-hidden /> {t('已保存')}
                  </span>
                )}
              </div>
            </div>

            <div className="foot-line" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="field-note" style={{ margin: 0 }}>
                {t('发送失败不影响诊治。')}
              </span>
              <VerifyButton
                kind="notify"
                label={t('发送测试消息')}
                icon={<Send size={13} />}
                testId="send-test-notify"
                onResult={setNotifyResult}
              />
            </div>
            <div className="fbd-verify-stack fbd-verify-stack--end">
              <VerifyOutput
                result={notifyResult}
                persisted={persistedResult(webhook)}
                persistedPrefix={
                  webhook.verifiedAt
                    ? t('上次验证 {date} · ', {
                        date: formatShortDate(webhook.verifiedAt, true, undefined, locale),
                      })
                    : undefined
                }
                testId="notify-verify-result"
              />
            </div>
            {secret.configured && <span className="sr-only">{t('签名密钥已配置')}</span>}
          </section>

          {/* ④ 诊治默认值 */}
          <section
            id="fbd-settings-defaults"
            className="card settings-card fbd-settings-card"
            data-testid="settings-card-defaults"
          >
            <div className="sh">
              <div>
                <h3>
                  <span className="sh-ico">
                    <Settings2 size={14} aria-hidden />
                  </span>
                  {t('诊治默认值')}
                </h3>
                <p>{t('修改即自动保存。')}</p>
              </div>
              <Chip tone="neutral">{t('即时生效')}</Chip>
            </div>
            <div className="defaults-grid fbd-defaults-grid">
              <SettingNumberField
                label={t('夜间并发上限')}
                value={settings.concurrency}
                min={1}
                max={20}
                hint={t('超出后排队。')}
                testId="settings-concurrency"
                onSave={(value) => actions.setSettings({ concurrency: value })}
              />
              <SettingNumberField
                label={t('自检最大轮次')}
                value={settings.selfCheckMaxRounds}
                min={1}
                max={10}
                hint={t('超限记 not-completed。')}
                testId="settings-self-check-rounds"
                onSave={(value) => actions.setSettings({ selfCheckMaxRounds: value })}
              />
              <SettingTextField
                label={t('.doctor-log 目录名')}
                value={settings.doctorLogDir}
                placeholder=".doctor-log"
                testId="settings-log-dir"
                onSave={(value) => actions.setSettings({ doctorLogDir: value })}
              />
              <SettingTextField label={t('数据目录')} value={settings.dataDir} readOnly testId="settings-data-dir" />
            </div>
            <div className="fbd-default-toggle" data-testid="setting-require-requirement-id">
              <Switch
                label={t('提交标题附带需求 ID')}
                description={t('关闭后，修复提交和验收合并提交都不再追加 [需求id] 后缀。')}
                size="sm"
                checked={settings.requireRequirementId !== false}
                disabled={busySettings}
                onChange={(next) => {
                  void actions.setSettings({ requireRequirementId: next });
                }}
              />
            </div>
            <div className="foot-line" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="field-note" style={{ margin: 0 }}>
                {t('运行中可随时手动终止。')}
              </span>
              <span className={`fbd-save-state${busySettings ? ' is-saving' : ''}`} data-testid="settings-save-state">
                {busySettings ? (
                  <>
                    <LoaderCircle size={11} className="animate-spin" aria-hidden /> {t('保存中…')}
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={11} aria-hidden /> {t('已保存')}
                    {settings.savedAt ? ` · ${formatSyncTime(settings.savedAt, locale)}` : ''}
                  </>
                )}
              </span>
            </div>
          </section>

          <SelfCheckPromptSettings />
        </div>
      </div>
    </>
  );
}
