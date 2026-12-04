import React, { useEffect } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';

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
  backdropClassName = 'bg-black/55',
  panelClassName = '',
  panelStyle,
  closeOnBackdrop = true,
  closeOnEscape = true,
  ariaLabel,
  ariaLabelledBy,
  children,
}: CenteredOrderModalProps) {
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

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {open && (
          <div
            className={`fixed inset-0 ${zIndexClass} flex items-center justify-center p-3 sm:p-4`}
            role="dialog"
            aria-modal="true"
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
          >
            <motion.div
              aria-hidden="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              onClick={closeOnBackdrop && onClose ? onClose : undefined}
              className={`absolute inset-0 ${backdropClassName}`}
            />

            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              style={panelStyle}
              onClick={(e) => e.stopPropagation()}
              className={`relative w-full ${maxWidthClass} bg-white rounded-2xl border border-black/[0.08] shadow-[0_24px_60px_rgba(0,0,0,0.18)] flex flex-col max-h-[90dvh] overflow-hidden ${panelClassName}`}
            >
              {children}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}
