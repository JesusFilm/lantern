// Keeps the page behind a modal dialog from scrolling. Locks overlap (a dialog
// can open over another), so the page is released only when the last one is.
let held = 0;
let restore: (() => void) | undefined;

export function lockPageScroll(): () => void {
  const root = document.documentElement;
  if (held++ === 0) {
    const { overflow, scrollbarGutter } = root.style;
    // Hiding the scrollbar would widen the page and shift the content.
    if (window.innerWidth > root.clientWidth) root.style.scrollbarGutter = "stable";
    root.style.overflow = "hidden";
    restore = () => {
      root.style.overflow = overflow;
      root.style.scrollbarGutter = scrollbarGutter;
    };
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--held === 0) {
      restore?.();
      restore = undefined;
    }
  };
}
