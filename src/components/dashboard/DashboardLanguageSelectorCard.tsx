import { Check, Languages } from 'lucide-react';
import { useDashboardI18n } from '../../context/LanguageContext';
import { DASHBOARD_LANGUAGE_OPTIONS } from '../../i18n/types';

interface DashboardLanguageSelectorCardProps {
  scope: 'admin' | 'employee';
}

export function DashboardLanguageSelectorCard({
  scope,
}: DashboardLanguageSelectorCardProps) {
  const { lang, setLang, td, dir } = useDashboardI18n(scope);

  return (
    <section
      dir={dir}
      className="bg-white rounded-2xl border border-black/[0.06] p-4 sm:p-5 space-y-4"
    >
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-[#D90429]/10 text-[#D90429] flex items-center justify-center shrink-0">
          <Languages className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="font-display text-sm sm:text-base font-bold text-[#111827]">
            {td('languageCardTitle')}
          </h2>
          <p className="text-xs text-[#6B7280] leading-relaxed">
            {scope === 'admin'
              ? td('languageCardSubtitleAdmin')
              : td('languageCardSubtitleEmployee')}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {DASHBOARD_LANGUAGE_OPTIONS.map((option) => {
          const selected = lang === option.value;
          const descKey =
            option.value === 'en'
              ? 'languageOptionEnglishDesc'
              : option.value === 'ar'
                ? 'languageOptionArabicDesc'
                : 'languageOptionSomaliDesc';

          return (
            <button
              key={option.value}
              type="button"
              onClick={() => setLang(option.value)}
              aria-pressed={selected}
              className={`rounded-xl border p-3.5 text-start transition-colors flex flex-col justify-between gap-2 min-h-[78px] ${
                selected
                  ? 'border-[#D90429] bg-[#FEF2F2]'
                  : 'border-black/[0.1] bg-[#FAFAFB] hover:bg-[#F3F4F6]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="font-display text-sm font-bold text-[#111827]">
                  {option.nativeLabel}
                </span>
                {selected && (
                  <span className="w-5 h-5 rounded-full bg-[#D90429] text-white flex items-center justify-center shrink-0">
                    <Check className="w-3 h-3" />
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#6B7280] leading-snug">
                {td(descKey)}
              </p>
            </button>
          );
        })}
      </div>

      <p className="text-[11px] text-[#6B7280]">
        {td('languageSavedDeviceHint')}
      </p>
    </section>
  );
}
