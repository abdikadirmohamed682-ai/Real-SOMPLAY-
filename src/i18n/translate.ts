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

export function getDashboardLocale(lang: DashboardLanguage): string {
  if (lang === 'ar') return 'ar-EG';
  if (lang === 'so') return 'so-SO';
  return 'en-US';
}

export function formatTimeAgo(
  isoString: string,
  lang: 'en' | 'so' | 'ar'
): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) {
    if (lang === 'ar') return 'الآن';
    if (lang === 'so') return 'Hadda';
    return 'just now';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    if (lang === 'ar') return `منذ ${diffMin} د`;
    if (lang === 'so') return `${diffMin} daqiiqo kahor`;
    return `${diffMin}m ago`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    if (lang === 'ar') return `منذ ${diffHr} س`;
    if (lang === 'so') return `${diffHr} saac kahor`;
    return `${diffHr}h ago`;
  }
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) {
    if (lang === 'ar') return `منذ ${diffDay} ي`;
    if (lang === 'so') return `${diffDay} maalmood kahor`;
    return `${diffDay}d ago`;
  }
  return date.toLocaleDateString(
    lang === 'ar' ? 'ar-EG' : lang === 'so' ? 'en-US' : 'en-US'
  );
}
