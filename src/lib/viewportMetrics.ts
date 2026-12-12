export interface VisualViewportInput {
  layoutWidth: number;
  layoutHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  offsetTop: number;
  offsetLeft: number;
  baselineHeight?: number;
  isInputFocused?: boolean;
}

export interface VisualViewportMetrics {
  visualWidth: number;
  visualHeight: number;
  offsetTop: number;
  offsetLeft: number;
  keyboardInset: number;
  isKeyboardOpen: boolean;
}

export function computeVisualViewportMetrics(input: VisualViewportInput): VisualViewportMetrics {
  const safeLayoutWidth = Number.isFinite(input.layoutWidth) && input.layoutWidth > 0 ? input.layoutWidth : 390;
  const safeLayoutHeight = Number.isFinite(input.layoutHeight) && input.layoutHeight > 0 ? input.layoutHeight : 844;
  const safeViewportWidth =
    Number.isFinite(input.viewportWidth) && input.viewportWidth > 0 ? input.viewportWidth : safeLayoutWidth;
  const safeViewportHeight =
    Number.isFinite(input.viewportHeight) && input.viewportHeight > 0 ? input.viewportHeight : safeLayoutHeight;

  const visualWidth = Math.max(240, Math.round(safeViewportWidth));
  const visualHeight = Math.max(180, Math.round(safeViewportHeight));
  const offsetTop = Math.max(0, Math.round(Number.isFinite(input.offsetTop) ? input.offsetTop : 0));
  const offsetLeft = Math.max(0, Math.round(Number.isFinite(input.offsetLeft) ? input.offsetLeft : 0));

  const layoutDeltaInset = Math.max(0, Math.round(safeLayoutHeight - (visualHeight + offsetTop)));
  const baselineHeight =
    Number.isFinite(input.baselineHeight) && (input.baselineHeight ?? 0) > 0
      ? Math.round(input.baselineHeight!)
      : safeLayoutHeight;
  const baselineDeltaInset = input.isInputFocused
    ? Math.max(0, Math.round(baselineHeight - (visualHeight + offsetTop)))
    : 0;

  const keyboardInset = Math.max(layoutDeltaInset, baselineDeltaInset);
  const isKeyboardOpen =
    keyboardInset >= 120 || (Boolean(input.isInputFocused) && keyboardInset >= 90);

  return {
    visualWidth,
    visualHeight,
    offsetTop,
    offsetLeft,
    keyboardInset,
    isKeyboardOpen,
  };
}
