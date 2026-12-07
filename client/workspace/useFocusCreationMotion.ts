import { useEffectEvent, useLayoutEffect, useRef } from "react";
import type { PositionFocus } from "../../shared/focus.js";

const reducedMotion = "(prefers-reduced-motion: reduce)";
const settle = { duration: 380, easing: "cubic-bezier(.22,.7,.2,1)" };

export function useFocusCreationMotion(
  inserting: PositionFocus | undefined,
  openId: string | undefined,
  openCreated: (focus: PositionFocus) => void,
) {
  const rowRef = useRef<HTMLTableRowElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const origin = useRef<{ id: string; rect?: DOMRect; fontSize?: number }>(undefined);
  const open = useEffectEvent(openCreated);

  useLayoutEffect(() => {
    if (!inserting) return;
    const row = rowRef.current;
    const title = row?.querySelector("button");
    const preference = matchMedia(reducedMotion);
    const finish = () => {
      origin.current = { id: inserting.id };
      if (title && !preference.matches && !document.hidden) {
        origin.current.rect = title.getBoundingClientRect();
        origin.current.fontSize = parseFloat(getComputedStyle(title).fontSize);
      }
      open(inserting);
    };
    if (!row || !title || preference.matches || document.hidden) {
      finish();
      return;
    }

    row.parentElement?.style.setProperty("--row-height", row.getBoundingClientRect().height + "px");
    row.scrollIntoView({ block: "nearest", behavior: "instant" });
    const timer = window.setTimeout(finish, 630);
    preference.addEventListener("change", finish);
    document.addEventListener("visibilitychange", finish);
    return () => {
      window.clearTimeout(timer);
      preference.removeEventListener("change", finish);
      document.removeEventListener("visibilitychange", finish);
    };
  }, [inserting]);

  useLayoutEffect(() => {
    const from = origin.current;
    const heading = headingRef.current;
    if (!heading || !from || from.id !== openId) return;
    origin.current = undefined;
    heading.focus({ preventScroll: true });
    if (!from.rect || !from.fontSize || matchMedia(reducedMotion).matches) return;

    const to = heading.getBoundingClientRect();
    const scale = from.fontSize / parseFloat(getComputedStyle(heading).fontSize);
    const x = from.rect.left - to.left;
    const y = from.rect.top - to.top;
    heading.animate([
      { transformOrigin: "top left", transform: `translate(${x}px, ${y}px) scale(${scale})` },
      { transformOrigin: "top left", transform: "none" },
    ], settle);
    // Let the heading pass through the period's position before the dates appear.
    heading.nextElementSibling?.animate(
      [{ opacity: 0 }, { offset: 0.55, opacity: 0 }, { opacity: 1 }],
      settle,
    );
    const header = heading.closest("header, .phone-focus-heading");
    for (let body = header?.nextElementSibling; body; body = body.nextElementSibling) {
      body.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], settle);
    }
  }, [openId]);

  return { rowRef, headingRef };
}
