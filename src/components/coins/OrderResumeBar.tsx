import { ArrowRight, ShoppingBag } from 'lucide-react';
import type { ActiveResumableOrder } from '../../hooks/useActiveResumableOrder';

interface OrderResumeBarProps {
  activeOrder: ActiveResumableOrder | null;
  hidden?: boolean;
  onResume: () => void;
}

export function OrderResumeBar({
  activeOrder,
  hidden = false,
  onResume,
}: OrderResumeBarProps) {
  if (!activeOrder || hidden) return null;

  return (
    <div
      className="somplay-hide-on-keyboard fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] md:bottom-5 left-3 right-3 md:left-20 lg:left-64 md:right-0 xl:right-80 z-30 pointer-events-none flex justify-center md:px-6"
      role="region"
      aria-label="Active order continuation"
    >
      <button
        type="button"
        onClick={onResume}
        aria-label={`Continue your order: ${activeOrder.statusLabel}`}
        className="w-full max-w-[632px] pointer-events-auto min-h-[46px] px-3 py-2 rounded-xl bg-white hover:bg-[#FFF9FA] active:scale-[0.995] border border-[#D90429]/25 hover:border-[#D90429]/45 shadow-[0_6px_20px_rgba(17,24,39,0.10)] flex items-center justify-between gap-2.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D90429]"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-7 h-7 rounded-lg bg-[#D90429] text-white flex items-center justify-center shrink-0">
            <ShoppingBag className="w-3.5 h-3.5" strokeWidth={2.2} />
          </span>

          <div className="min-w-0 flex items-center gap-1.5">
            <span className="font-display text-[13px] font-bold text-[#111827] whitespace-nowrap shrink-0">
              Continue your order
            </span>
            {activeOrder.statusLabel && (
              <>
                <span className="text-[#D1D5DB] shrink-0" aria-hidden="true">
                  ·
                </span>
                <span className="text-xs font-medium text-[#6B7280] truncate">
                  {activeOrder.statusLabel}
                </span>
              </>
            )}
          </div>
        </div>

        <ArrowRight
          className="w-4 h-4 text-[#D90429] shrink-0"
          strokeWidth={2.2}
        />
      </button>
    </div>
  );
}
