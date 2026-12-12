export type FocusableFieldElement = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

const NON_TEXT_INPUT_TYPES = new Set([
  'hidden',
  'button',
  'submit',
  'reset',
  'image',
  'file',
  'checkbox',
  'radio',
  'range',
  'color',
]);

export function isTextEntryElement(el: Element | null): el is FocusableFieldElement {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') {
    const typed = el as HTMLTextAreaElement | HTMLSelectElement;
    if (typed.disabled) return false;
    if (tag === 'TEXTAREA' && (el as HTMLTextAreaElement).readOnly) return false;
    return true;
  }
  if (tag === 'INPUT') {
    const input = el as HTMLInputElement;
    if (input.disabled || input.readOnly) return false;
    const type = (input.type || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

export function isElementVisibleInDom(el: HTMLElement): boolean {
  if (el.hidden) return false;
  if (el.getClientRects().length === 0) return false;
  if (typeof window !== 'undefined' && window.getComputedStyle) {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
}

export function findNextControlInList<T>(items: readonly T[], current: T, direction: 1 | -1 = 1): T | null {
  const index = items.indexOf(current);
  if (index === -1) return null;
  const nextIndex = index + direction;
  if (nextIndex < 0 || nextIndex >= items.length) return null;
  return items[nextIndex] ?? null;
}

export function getScopeFormFields(scope: HTMLElement): FocusableFieldElement[] {
  const candidates = Array.from(scope.querySelectorAll('input, textarea, select'));
  return candidates.filter(
    (node): node is FocusableFieldElement => isTextEntryElement(node) && isElementVisibleInDom(node)
  );
}

export function findNearestScrollableAncestor(el: HTMLElement): HTMLElement | null {
  if (typeof window === 'undefined') return null;
  let parent: HTMLElement | null = el.parentElement;
  while (parent && parent !== document.body && parent !== document.documentElement) {
    const style = window.getComputedStyle(parent);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
      parent.scrollHeight > parent.clientHeight + 4
    ) {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
}

export function scrollFocusedFieldIntoView(el: HTMLElement | null | undefined): void {
  if (!el || typeof window === 'undefined') return;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return;

  const container = findNearestScrollableAncestor(el);
  if (container) {
    const containerRect = container.getBoundingClientRect();
    const topMargin = 16;
    const bottomMargin = 20;
    const visibleTop = containerRect.top + topMargin;
    const vvBottom = window.visualViewport
      ? window.visualViewport.offsetTop + window.visualViewport.height
      : window.innerHeight;
    const visibleBottom = Math.min(containerRect.bottom, vvBottom) - bottomMargin;

    if (rect.top < visibleTop) {
      const delta = rect.top - visibleTop;
      container.scrollTo({
        top: Math.max(0, container.scrollTop + delta),
        left: container.scrollLeft,
        behavior: 'smooth',
      });
    } else if (rect.bottom > visibleBottom && visibleBottom > visibleTop) {
      const delta = rect.bottom - visibleBottom;
      container.scrollTo({
        top: container.scrollTop + delta,
        left: container.scrollLeft,
        behavior: 'smooth',
      });
    }
    return;
  }

  const vvTop = window.visualViewport ? window.visualViewport.offsetTop : 0;
  const vvHeight = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  const stickyHeaderBuffer = 68;
  const bottomKeyboardBuffer = 24;
  const visibleTop = vvTop + stickyHeaderBuffer;
  const visibleBottom = vvTop + vvHeight - bottomKeyboardBuffer;

  if (rect.top < visibleTop) {
    const delta = rect.top - visibleTop;
    window.scrollTo({
      top: Math.max(0, window.scrollY + delta),
      left: window.scrollX,
      behavior: 'smooth',
    });
  } else if (rect.bottom > visibleBottom && visibleBottom > visibleTop) {
    const delta = rect.bottom - visibleBottom;
    window.scrollTo({
      top: Math.max(0, window.scrollY + delta),
      left: window.scrollX,
      behavior: 'smooth',
    });
  }
}

export function focusFieldAndScroll(el: HTMLElement | null | undefined): void {
  if (!el) return;
  try {
    el.focus({ preventScroll: true });
  } catch {
    el.focus();
  }
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => scrollFocusedFieldIntoView(el));
  } else {
    scrollFocusedFieldIntoView(el);
  }
}

export interface SequentialKeyDownOptions {
  scopeEl?: HTMLElement | null;
  nextTarget?: HTMLElement | null;
  onSubmitLast?: () => void;
}

export function handleSequentialFieldKeyDown(
  e: {
    key: string;
    shiftKey?: boolean;
    altKey?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    nativeEvent?: { isComposing?: boolean };
    currentTarget: EventTarget | null;
    target?: EventTarget | null;
    preventDefault: () => void;
  },
  options?: SequentialKeyDownOptions
): boolean {
  if (e.key !== 'Enter') return false;
  if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return false;
  if (e.nativeEvent?.isComposing) return false;

  const activeEl = (e.target instanceof HTMLElement ? e.target : e.currentTarget) as HTMLElement | null;
  if (!activeEl) return false;

  if (activeEl.tagName === 'TEXTAREA') {
    const enterAction = activeEl.dataset.enterAction;
    if (enterAction !== 'next' && enterAction !== 'send') {
      return false;
    }
  }

  if (activeEl.tagName === 'BUTTON') return false;

  if (options?.nextTarget && isElementVisibleInDom(options.nextTarget)) {
    e.preventDefault();
    focusFieldAndScroll(options.nextTarget);
    return true;
  }

  const scope =
    options?.scopeEl ||
    (activeEl as HTMLInputElement).form ||
    (activeEl.closest('form, [role="dialog"], [data-form-scope]') as HTMLElement | null);

  if (scope && isTextEntryElement(activeEl)) {
    const fields = getScopeFormFields(scope);
    const nextField = findNextControlInList(fields, activeEl, 1);
    if (nextField) {
      e.preventDefault();
      focusFieldAndScroll(nextField);
      return true;
    }
  }

  if (options?.onSubmitLast) {
    e.preventDefault();
    options.onSubmitLast();
    return true;
  }

  return false;
}
