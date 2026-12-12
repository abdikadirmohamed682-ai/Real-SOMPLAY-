const INTERNAL_CROP_STAGE_SELECTOR = '[data-internal-crop-stage="true"]';
const INTERACTIVE_TAP_SELECTOR =
  'button, a, input, textarea, select, label, [role="button"], [tabindex], [contenteditable="true"]';

const DOUBLE_TAP_WINDOW_MS = 300;
const DOUBLE_TAP_MAX_DISTANCE_PX = 28;
const SCROLL_MOVE_THRESHOLD_PX = 10;

export interface DoubleTapCheckParams {
  nowMs: number;
  lastTapMs: number;
  clientX: number;
  clientY: number;
  lastTapX: number;
  lastTapY: number;
  touchMoved: boolean;
  activeTouchCount: number;
  changedTouchCount: number;
  target: EventTarget | null;
  hasSelectedText?: boolean;
}

export function isTouchCapableDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    'ontouchstart' in window ||
    (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0)
  );
}

export function isInsideInternalCropStage(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) {
    return false;
  }
  return Boolean(target.closest(INTERNAL_CROP_STAGE_SELECTOR));
}

export function isInteractiveTapTarget(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) {
    return false;
  }
  return Boolean(target.closest(INTERACTIVE_TAP_SELECTOR));
}

export function shouldPreventMultiTouchZoom(
  touchCount: number,
  target: EventTarget | null
): boolean {
  return touchCount > 1 && !isInsideInternalCropStage(target);
}

export function shouldPreventDoubleTapZoom(
  params: DoubleTapCheckParams
): boolean {
  if (
    params.activeTouchCount !== 0 ||
    params.changedTouchCount !== 1 ||
    params.touchMoved ||
    params.hasSelectedText
  ) {
    return false;
  }

  const deltaMs = params.nowMs - params.lastTapMs;
  if (deltaMs <= 0 || deltaMs > DOUBLE_TAP_WINDOW_MS) {
    return false;
  }

  const distance = Math.hypot(
    params.clientX - params.lastTapX,
    params.clientY - params.lastTapY
  );
  if (distance > DOUBLE_TAP_MAX_DISTANCE_PX) {
    return false;
  }

  if (
    isInsideInternalCropStage(params.target) ||
    isInteractiveTapTarget(params.target)
  ) {
    return false;
  }

  return true;
}

export function installTouchZoomLock(): () => void {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !isTouchCapableDevice()
  ) {
    return () => {};
  }

  let touchStartPoint: { x: number; y: number } | null = null;
  let touchMoved = false;
  let lastTap: { time: number; x: number; y: number } | null = null;

  const handleTouchStart = (event: TouchEvent) => {
    if (shouldPreventMultiTouchZoom(event.touches.length, event.target)) {
      touchStartPoint = null;
      touchMoved = true;
      if (event.cancelable) {
        event.preventDefault();
      }
      return;
    }

    if (event.touches.length === 1) {
      const touch = event.touches[0];
      touchStartPoint = { x: touch.clientX, y: touch.clientY };
      touchMoved = false;
    }
  };

  const handleTouchMove = (event: TouchEvent) => {
    if (shouldPreventMultiTouchZoom(event.touches.length, event.target)) {
      touchMoved = true;
      if (event.cancelable) {
        event.preventDefault();
      }
      return;
    }

    if (event.touches.length === 1 && touchStartPoint && !touchMoved) {
      const touch = event.touches[0];
      if (
        Math.hypot(
          touch.clientX - touchStartPoint.x,
          touch.clientY - touchStartPoint.y
        ) > SCROLL_MOVE_THRESHOLD_PX
      ) {
        touchMoved = true;
      }
    }
  };

  const handleTouchEnd = (event: TouchEvent) => {
    const touch = event.changedTouches[0];
    const nowMs = Date.now();
    const hasSelectedText =
      typeof window.getSelection === 'function' &&
      Boolean(window.getSelection()?.toString());

    if (
      touch &&
      lastTap &&
      shouldPreventDoubleTapZoom({
        nowMs,
        lastTapMs: lastTap.time,
        clientX: touch.clientX,
        clientY: touch.clientY,
        lastTapX: lastTap.x,
        lastTapY: lastTap.y,
        touchMoved,
        activeTouchCount: event.touches.length,
        changedTouchCount: event.changedTouches.length,
        target: event.target,
        hasSelectedText,
      })
    ) {
      if (event.cancelable) {
        event.preventDefault();
      }
      lastTap = null;
    } else if (
      touch &&
      !touchMoved &&
      event.touches.length === 0 &&
      event.changedTouches.length === 1 &&
      !isInteractiveTapTarget(event.target)
    ) {
      lastTap = { time: nowMs, x: touch.clientX, y: touch.clientY };
    } else if (touchMoved) {
      lastTap = null;
    }

    if (event.touches.length === 0) {
      touchStartPoint = null;
      touchMoved = false;
    }
  };

  const handleTouchCancel = () => {
    touchStartPoint = null;
    touchMoved = false;
  };

  const handleWebKitGesture = (event: Event) => {
    if (event.cancelable) {
      event.preventDefault();
    }
  };

  document.addEventListener('touchstart', handleTouchStart, {
    passive: false,
    capture: true,
  });
  document.addEventListener('touchmove', handleTouchMove, {
    passive: false,
    capture: true,
  });
  document.addEventListener('touchend', handleTouchEnd, {
    passive: false,
    capture: true,
  });
  document.addEventListener('touchcancel', handleTouchCancel, {
    passive: true,
    capture: true,
  });
  document.addEventListener('gesturestart', handleWebKitGesture, {
    passive: false,
    capture: true,
  });
  document.addEventListener('gesturechange', handleWebKitGesture, {
    passive: false,
    capture: true,
  });
  document.addEventListener('gestureend', handleWebKitGesture, {
    passive: false,
    capture: true,
  });

  return () => {
    document.removeEventListener('touchstart', handleTouchStart, true);
    document.removeEventListener('touchmove', handleTouchMove, true);
    document.removeEventListener('touchend', handleTouchEnd, true);
    document.removeEventListener('touchcancel', handleTouchCancel, true);
    document.removeEventListener('gesturestart', handleWebKitGesture, true);
    document.removeEventListener('gesturechange', handleWebKitGesture, true);
    document.removeEventListener('gestureend', handleWebKitGesture, true);
  };
}
