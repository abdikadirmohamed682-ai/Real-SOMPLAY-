import React, { useEffect, useState } from 'react';

const MODAL_TRANSITION_MS = 180;

let activeScrollLockCount = 0;
let savedBodyOverflow: string | null = null;

function acquireBodyScrollLock() {
  if (typeof document === 'undefined') return;
  if (activeScrollLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  activeScrollLockCount += 1;
}

function releaseBodyScrollLock() {
  if (typeof document === 'undefined' || activeScrollLockCount === 0) return;
  activeScrollLockCount -= 1;
  if (activeScrollLockCount === 0) {
    document.body.style.overflow = savedBodyOverflow ?? '';
    savedBodyOverflow = null;
  }
}

interface CenteredOrderModalProps {
  open: boolean;
  onClose?: () => void;
  zIndexClass?: string;
  maxWidthClass?: string;
  backdropClassName?: string;
  panelClassName?: string;
  panelStyle?: React.CSSProperties;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  children: React.ReactNode;
}

export function CenteredOrderModal({
  open,
  onClose,
  zIndexClass = 'z-50',
  maxWidthClass = 'max-w-md',
  backdropClassName = 'bg-black/60 backdrop-blur-[1px]',
  panelClassName = '',
  panelStyle,
  closeOnBackdrop = true,
  closeOnEscape = true,
  ariaLabel,
  ariaLabelledBy,
  children,
}: CenteredOrderModalProps) {
  const [shouldRender, setShouldRender] = useState(open);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    if (!open) return;
    acquireBodyScrollLock();
    return () => {
      releaseBodyScrollLock();
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setShouldRender(true);
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setIsVisible(true);
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2) window.cancelAnimationFrame(raf2);
      };
    }

    setIsVisible(false);
    const timer = window.setTimeout(() => {
      setShouldRender(false);
    }, MODAL_TRANSITION_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open || !closeOnEscape || !onClose) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, closeOnEscape, onClose]);

  if (!shouldRender) return null;

  return (
    <div
      className={`fixed vv-overlay ${zIndexClass} flex items-center justify-center p-2.5 min-[360px]:p-3 sm:p-4`}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
    >
      <div
        aria-hidden="true"
        onClick={closeOnBackdrop && onClose ? onClose : undefined}
        className={`absolute inset-0 ${backdropClassName} transition-opacity duration-[180ms] ease-out ${
          isVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />

      <div
        style={panelStyle}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full ${maxWidthClass} bg-white rounded-2xl border border-black/[0.08] shadow-[0_24px_60px_rgba(0,0,0,0.18)] flex flex-col min-h-0 vv-modal-max-h overflow-hidden transition-[opacity,transform] duration-[180ms] ease-[cubic-bezier(0.16,1,0.3,1)] ${
          isVisible
            ? 'opacity-100 scale-100'
            : 'opacity-0 scale-95 pointer-events-none'
        } ${panelClassName}`}
      >
        {children}
      </div>
    </div>
  );
}
