import { ObjectiveChooser } from "./ObjectiveChooser.js";
import { useEffect, useRef, useState } from "react";
import type { PositionFocus } from "../../shared/focus.js";
import type { EditTarget } from "./useDraftFocusWorkflow.js";
import { FocusObjective } from "./FocusDocument.js";
import { useSwipeNavigation } from "./useSwipeNavigation.js";
import { usePhoneLayout } from "./usePhoneLayout.js";
/** Reading state belongs to this document; edits still use original section indices. */
export function FocusObjectives({
  focus,
  onEdit,
  onCoach,
}: {
  focus: PositionFocus;
  onEdit?: (target: EditTarget) => void;
  onCoach?: (target: EditTarget) => void;
}) {
  const compact = usePhoneLayout();
  const [index, setIndex] = useState(0);
  const [all, setAll] = useState(false);
  const count = focus.sections.length;
  const active = Math.min(index, Math.max(0, count - 1));
  const heading = useRef<HTMLHeadingElement>(null);
  const previousCount = useRef(count);
  const interacted = useRef(false);
  function move(next: number) {
    interacted.current = true;
    setAll(false);
    setIndex(Math.max(0, Math.min(next, count - 1)));
  }
  useEffect(() => {
    if (count > previousCount.current) move(count - 1);
    else if (count < previousCount.current) move(active);
    previousCount.current = count;
  }, [count]);
  useEffect(() => {
    if (compact && interacted.current && !all) {
      heading.current?.focus({ preventScroll: true });
      heading.current
        ?.closest(".focus-objectives")
        ?.scrollIntoView({ block: "start" });
    }
  }, [active, all, compact, count]);
  const swipe = useSwipeNavigation(
    compact && !all && count > 1,
    () => move(active - 1),
    () => move(active + 1),
  );
  return (
    <div
      className={
        "focus-objectives focus-document" +
        (compact && count > 1 && !all ? " is-paged" : "")
      }
      {...swipe}
    >
      {compact && count > 1 && (
        <ObjectiveChooser label="Read objectives" sections={focus.sections} value={all ? "all" : active}
          onChange={next => next === "all" ? setAll(true) : move(next)} />
      )}
      {focus.sections.length ? (
        focus.sections.map((_, i) => (
          <FocusObjective
            key={i}
            focus={focus}
            index={i}
            hidden={compact && !all && i !== active}
            headingRef={i === active ? heading : undefined}
            onEdit={onEdit}
            onGuide={onCoach}
          />
        ))
      ) : (
        <div className="empty-base">
          <h2 ref={heading} tabIndex={-1}>
            A blank position focus
          </h2>
          {focus.status === "draft" && onEdit && <><p>Add your first objective when you’re ready.</p>
          <button
            className="primary"
            onClick={() =>
              onEdit({ type: "objective", section: 0, adding: true })
            }
          >
            Add objective
          </button></>}
        </div>
      )}
      {compact && count > 1 && !all && (
        <div
          className="objective-pager"
          role="navigation"
          aria-label="Objective navigation"
        >
          <button
            aria-label="Previous objective"
            disabled={active === 0}
            onClick={() => move(active - 1)}
          >
            ← Previous
          </button>
          <span role="status">
            {active + 1} / {count}
          </span>
          <button
            aria-label="Next objective"
            disabled={active === count - 1}
            onClick={() => move(active + 1)}
          >
            Next →
          </button>
        </div>
      )}
    </div>
  );
}
