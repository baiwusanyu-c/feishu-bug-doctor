import { useState } from 'react';
import { useI18n } from '../i18n';

const KNOWN_LABELS = ['现象', '根因', '改法', '影响面', '自测', '验证', '风险'];

function splitFixSummary(summary: string): {
  lead: string[];
  items: Array<{ label: string; text: string }>;
  rest: string[];
} {
  const lines = summary
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const lead: string[] = [];
  const items: Array<{ label: string; text: string }> = [];
  const rest: string[] = [];
  for (const line of lines) {
    const match = /^([^\s：:]{2,5})[\s：:]+(.+)$/.exec(line);
    if (match && KNOWN_LABELS.includes(match[1] ?? '')) {
      items.push({ label: match[1] ?? '', text: match[2] ?? '' });
    } else if (items.length === 0 && lead.length < 2 && !/[：:]/.test(line)) {
      lead.push(line);
    } else if (items.length === 0) {
      lead.push(line);
    } else {
      rest.push(line);
    }
  }
  return { lead, items, rest };
}

/** Human-readable fix summary — same source as the MR/PR description body (doctor_report.fixSummary). */
export function FixSummary({ summary }: { summary: string }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(true);
  const { lead, items, rest } = splitFixSummary(summary);
  return (
    <div className="fix-note fbd-fix-note" data-testid="fix-summary">
      <div id="fbd-fix-summary-body">
        {lead.map((paragraph, index) => (
          <p className="lead" key={index}>
            {paragraph}
          </p>
        ))}
        {expanded && (
          <>
            {items.length > 0 && (
              <ul>
                {items.map((item) => (
                  <li key={item.label}>
                    <b>{item.label}</b> {item.text}
                  </li>
                ))}
              </ul>
            )}
            {rest.map((paragraph, index) => (
              <p className="lead" key={`rest-${index}`}>
                {paragraph}
              </p>
            ))}
          </>
        )}
      </div>
      <button
        type="button"
        className="toggle link fbd-plain-btn"
        aria-expanded={expanded}
        aria-controls="fbd-fix-summary-body"
        onClick={() => setExpanded((value) => !value)}
      >
        {expanded ? t('收起说明 ▴') : t('展开说明 ▾')}
      </button>
    </div>
  );
}
