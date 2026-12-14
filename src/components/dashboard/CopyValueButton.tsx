import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useDashboardI18n } from '../../context/LanguageContext';

async function copyTextWithFallback(value: string): Promise<boolean> {
  if (!value) return false;
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback (common inside restricted iframes)
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function CopyValueButton({
  value,
  label = 'Copy',
  className = '',
}: {
  value: string | null | undefined;
  label?: string;
  className?: string;
}) {
  const { td } = useDashboardI18n();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const clean = value?.trim() ?? '';
  if (!clean) return null;

  const handleCopy = async () => {
    const ok = await copyTextWithFallback(clean);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={
        copied ? td('copiedAriaLabel', { label }) : td('copyAriaLabel', { label })
      }
      className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
        copied
          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
          : 'border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827]'
      } ${className}`}
    >
      {copied ? (
        <>
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span>{td('copiedBtnLabel')}</span>
        </>
      ) : (
        <>
          <Copy className="w-3.5 h-3.5 shrink-0" />
          <span>{td('copyBtnLabel')}</span>
        </>
      )}
    </button>
  );
}
