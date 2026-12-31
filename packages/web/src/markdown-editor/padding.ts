/** The scroll padding of the page, which ProseMirror does not know, and at least 5 px. */
export const pagePadding = (): Record<"top" | "right" | "bottom" | "left", number> => {
  const { scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(document.documentElement);
  const px = (padding: string): number => Math.max(5, Number.parseFloat(padding) || 0);
  return { top: px(scrollPaddingTop), right: 5, bottom: px(scrollPaddingBottom), left: 5 };
};
