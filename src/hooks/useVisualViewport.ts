import { useEffect, useRef } from 'react';
import { computeVisualViewportMetrics } from '../lib/viewportMetrics';
import { isTextEntryElement, scrollFocusedFieldIntoView } from '../lib/mobileFormNavigation';
import { installTouchZoomLock } from '../lib/zoomLock';

export function useVisualViewport(): void {
  const baselineHeightRef = useRef<number>(typeof window !== 'undefined' ? window.innerHeight : 844);
  const lastOrientationKeyRef = useRef<string>(
    typeof window !== 'undefined' && window.innerWidth > window.innerHeight ? 'landscape' : 'portrait'
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const root = document.documentElement;
    let settleTimerA: number | null = null;
    let settleTimerB: number | null = null;

    const clearSettleTimers = () => {
      if (settleTimerA !== null) {
        window.clearTimeout(settleTimerA);
        settleTimerA = null;
      }
      if (settleTimerB !== null) {
        window.clearTimeout(settleTimerB);
        settleTimerB = null;
      }
    };

    const syncViewportMetrics = () => {
      const vv = window.visualViewport;
      const layoutWidth = root.clientWidth || window.innerWidth;
      const layoutHeight = root.clientHeight || window.innerHeight;
      const viewportWidth = vv ? vv.width : window.innerWidth;
      const viewportHeight = vv ? vv.height : window.innerHeight;
      const offsetTop = vv ? vv.offsetTop : 0;
      const offsetLeft = vv ? vv.offsetLeft : 0;

      const orientationKey = layoutWidth > layoutHeight ? 'landscape' : 'portrait';
      if (orientationKey !== lastOrientationKeyRef.current) {
        lastOrientationKeyRef.current = orientationKey;
        baselineHeightRef.current = Math.max(layoutHeight, viewportHeight);
      }

      const active = document.activeElement;
      const isInputFocused = isTextEntryElement(active);

      if (!isInputFocused) {
        baselineHeightRef.current = Math.max(baselineHeightRef.current, layoutHeight, viewportHeight);
      } else if (viewportHeight > baselineHeightRef.current) {
        baselineHeightRef.current = viewportHeight;
      }

      const metrics = computeVisualViewportMetrics({
        layoutWidth,
        layoutHeight,
        viewportWidth,
        viewportHeight,
        offsetTop,
        offsetLeft,
        baselineHeight: baselineHeightRef.current,
        isInputFocused,
      });

      root.style.setProperty('--vvw', `${metrics.visualWidth}px`);
      root.style.setProperty('--vvh', `${metrics.visualHeight}px`);
      root.style.setProperty('--vv-offset-top', `${metrics.offsetTop}px`);
      root.style.setProperty('--keyboard-inset', `${metrics.keyboardInset}px`);
      root.dataset.keyboardOpen = metrics.isKeyboardOpen ? 'true' : 'false';
    };

    const scheduleFocusScroll = (target: HTMLElement) => {
      clearSettleTimers();
      settleTimerA = window.setTimeout(() => {
        syncViewportMetrics();
        if (document.activeElement === target) {
          scrollFocusedFieldIntoView(target);
        }
      }, 60);
      settleTimerB = window.setTimeout(() => {
        syncViewportMetrics();
        if (document.activeElement === target) {
          scrollFocusedFieldIntoView(target);
        }
      }, 280);
    };

    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      syncViewportMetrics();
      if (target && isTextEntryElement(target)) {
        scheduleFocusScroll(target);
      }
    };

    const handleFocusOut = () => {
      clearSettleTimers();
      window.setTimeout(() => {
        syncViewportMetrics();
      }, 80);
    };

    const handleViewportChange = () => {
      syncViewportMetrics();
      const active = document.activeElement;
      if (active instanceof HTMLElement && isTextEntryElement(active)) {
        scrollFocusedFieldIntoView(active);
      }
    };

    syncViewportMetrics();

    const uninstallZoomLock = installTouchZoomLock();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', handleViewportChange);
    vv?.addEventListener('scroll', syncViewportMetrics);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('orientationchange', handleViewportChange);
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);

    return () => {
      clearSettleTimers();
      uninstallZoomLock();
      vv?.removeEventListener('resize', handleViewportChange);
      vv?.removeEventListener('scroll', syncViewportMetrics);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('orientationchange', handleViewportChange);
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
    };
  }, []);
}
