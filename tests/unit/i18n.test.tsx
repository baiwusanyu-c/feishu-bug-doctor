import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BugDoctorApp } from '../../src/client/App';
import {
  createDemoSnapshot,
  DEMO_PROJECT_ID,
  DEMO_REQ_ID,
  DEMO_TRIGGERS,
  DEMO_NOW,
} from '../../src/client/lib/fixtures';
import { MockBugDoctorApi } from '../../src/client/lib/mockApi';
import { describeTrigger, friendlyNextRun, runSummaryTitle } from '../../src/client/lib/format';
import { createTranslator, normalizeUiLocale, translatePlural } from '../../src/client/i18n';
import { en, pluralForms, zh } from '../../src/client/i18n/messages';

function placeholders(value: string): string {
  return [...value.matchAll(/\{(\w+)\}/g)]
    .map((match) => match[1])
    .sort()
    .join(',');
}

describe('i18n dictionaries', () => {
  it('have matching placeholders in both language columns', () => {
    for (const [key, value] of Object.entries(en)) {
      expect(placeholders(value), key).toBe(placeholders(key));
    }
  });

  it('have matching placeholders in English plural forms', () => {
    for (const [key, forms] of Object.entries(pluralForms)) {
      if (!forms) continue;
      expect(placeholders(forms.one), `${key} (one)`).toBe(placeholders(key));
      expect(placeholders(forms.other), `${key} (other)`).toBe(placeholders(key));
    }
  });

  it('keeps the Chinese registry complete, including context-specific labels', () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
    expect(zh['credential.unverified']).toBe('待验证');
    expect(createTranslator('zh')('credential.unverified')).toBe('待验证');
  });

  it('normalizes DSH language tags to the two shipped UI locales', () => {
    expect(normalizeUiLocale('zh')).toBe('zh');
    expect(normalizeUiLocale('zh-CN')).toBe('zh');
    expect(normalizeUiLocale('en')).toBe('en');
    expect(normalizeUiLocale('en-GB')).toBe('en');
    expect(normalizeUiLocale('ja')).toBe('en');
  });

  it('formats English trigger copy and plural counts', () => {
    expect(describeTrigger(DEMO_TRIGGERS[0]!, 'en')).toEqual({
      title: 'Daily at 01:00',
      subtitle: 'Asia/Shanghai · custom cron',
    });
    expect(describeTrigger(DEMO_TRIGGERS[1]!, 'en').title).toBe('Every Tue & Thu at 01:00');
    expect(
      describeTrigger({ ...DEMO_TRIGGERS[0]!, label: 'My nightly run', description: 'Only on weekdays' }, 'en'),
    ).toEqual({ title: 'My nightly run', subtitle: 'Only on weekdays' });
    expect(friendlyNextRun(DEMO_TRIGGERS[0]!, DEMO_NOW, 'en')).toBe('Tomorrow at 01:00');
    expect(translatePlural('en', '{count} 个项目', 1)).toBe('1 project');
    expect(translatePlural('en', '{count} 个项目', 2)).toBe('2 projects');
    expect(translatePlural('zh', '{count} 个项目', 2)).toBe('2 个项目');
    expect(createTranslator('en')('Bug 医生')).toBe('Bug doctor');
  });

  it('localizes run summary copy', () => {
    const snapshot = createDemoSnapshot();
    expect(runSummaryTitle(snapshot.runs[0]!, 'en')).toBe('5 fixed, 3 awaiting your review');
  });
});

describe('language switching', () => {
  it('switches the whole page without a reload and reports the new preference', async () => {
    const snapshot = createDemoSnapshot();
    const api = new MockBugDoctorApi(snapshot);
    const onLocaleChange = vi.fn();
    render(
      <BugDoctorApp
        api={api}
        initialSnapshot={snapshot}
        initialRoute={{ page: 'projects' }}
        onLocaleChange={onLocaleChange}
        syncHash={false}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Bug 医生', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '切换为英文' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('language-switch'));

    expect(await screen.findByRole('heading', { name: 'Bug doctor', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Fixes overnight. You review in the morning.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByText(/Last sync/)).toBeInTheDocument();
    expect(onLocaleChange).toHaveBeenCalledWith('en');
  });

  it('renders settings and the bug board in English from a controlled locale', async () => {
    const snapshot = createDemoSnapshot();
    const api = new MockBugDoctorApi(snapshot);
    const view = render(
      <BugDoctorApp
        api={api}
        initialSnapshot={snapshot}
        initialRoute={{ page: 'settings' }}
        locale="en"
        syncHash={false}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Settings', level: 1 })).toBeInTheDocument();
    expect(screen.getByTestId('settings-card-feishu')).toHaveTextContent('Feishu Project token');
    expect(screen.getByTestId('settings-card-notify')).toHaveTextContent('Feishu bot notifications');
    expect(screen.getByTestId('settings-card-defaults')).toHaveTextContent('Concurrent fixes');

    view.unmount();
    render(
      <BugDoctorApp
        api={new MockBugDoctorApi(snapshot)}
        initialSnapshot={snapshot}
        initialRoute={{
          page: 'project',
          projectId: DEMO_PROJECT_ID,
          tab: 'board',
          reqId: DEMO_REQ_ID,
          group: 'pending',
        }}
        locale="en"
        syncHash={false}
      />,
    );
    expect(await screen.findByRole('heading', { name: 'Bug board', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Pending fixes/ })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Fix now' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Refresh pending' })).toBeInTheDocument();
  });

  it('follows a changed controlled locale, like the DSH locale snapshot does', () => {
    const snapshot = createDemoSnapshot();
    const props = {
      api: new MockBugDoctorApi(snapshot),
      initialSnapshot: snapshot,
      initialRoute: { page: 'projects' as const },
      syncHash: false,
    };
    const view = render(<BugDoctorApp {...props} locale="zh" />);
    expect(screen.getByRole('heading', { name: 'Bug 医生', level: 1 })).toBeInTheDocument();

    view.rerender(<BugDoctorApp {...props} locale="en" />);
    expect(screen.getByRole('heading', { name: 'Bug doctor', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Fixes overnight. You review in the morning.')).toBeInTheDocument();
  });
});
