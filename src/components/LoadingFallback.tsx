import { useCustomerI18n } from '../context/LanguageContext';

export function RouteLoadingFallback({ label }: { label?: string }) {
  const { t } = useCustomerI18n();
  return (
    <div
      className="flex-1 min-h-[45vh] w-full flex flex-col items-center justify-center gap-3 py-12 px-4"
      role="status"
      aria-live="polite"
    >
      <div
        className="w-7 h-7 rounded-full border-2 border-black/[0.08] border-t-[#D90429] animate-spin"
        aria-hidden="true"
      />
      <p className="text-xs font-medium text-[#6B7280]">
        {label ?? t('loadingSection')}
      </p>
    </div>
  );
}

export function TabSectionLoadingFallback() {
  return (
    <div
      className="flex-1 flex flex-col bg-white md:rounded-2xl md:border md:border-black/[0.06] md:my-4 px-3.5 py-4 sm:p-5 space-y-4 animate-pulse"
      role="status"
      aria-label="Loading section"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="h-5 w-36 rounded-lg bg-[#E5E7EB]" />
        <div className="h-8 w-24 rounded-xl bg-[#F3F4F6]" />
      </div>
      <div className="grid grid-cols-2 gap-3.5">
        <div className="h-36 rounded-2xl bg-[#F3F4F6]" />
        <div className="h-36 rounded-2xl bg-[#F3F4F6]" />
      </div>
    </div>
  );
}

export function ModalLoadingFallback() {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/25 flex items-center justify-center p-4"
      role="status"
      aria-label="Loading dialog"
    >
      <div className="w-12 h-12 rounded-2xl bg-white border border-black/[0.08] shadow-[0_12px_36px_rgba(0,0,0,0.14)] flex items-center justify-center">
        <div
          className="w-6 h-6 rounded-full border-2 border-black/[0.08] border-t-[#D90429] animate-spin"
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
