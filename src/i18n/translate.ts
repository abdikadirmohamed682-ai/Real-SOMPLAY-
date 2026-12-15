import type { DashboardLanguage } from './types';

export type MessageVars = Record<string, string | number | undefined | null>;

export function formatMessage(template: string, vars?: MessageVars): string {
  if (!vars) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    const val = vars[key];
    if (val === undefined || val === null) return match;
    return String(val);
  });
}

export function getDashboardLocale(_lang: DashboardLanguage): string {
  return 'en-US';
}

export function formatTimeAgo(
  isoString: string,
  lang: 'en' | 'so'
): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) {
    return lang === 'so' ? 'Hadda' : 'just now';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return lang === 'so' ? `${diffMin} daqiiqo kahor` : `${diffMin}m ago`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    return lang === 'so' ? `${diffHr} saac kahor` : `${diffHr}h ago`;
  }
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) {
    return lang === 'so' ? `${diffDay} maalmood kahor` : `${diffDay}d ago`;
  }
  return date.toLocaleDateString('en-US');
}
