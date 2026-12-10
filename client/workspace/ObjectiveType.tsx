import { useId, useRef, type CSSProperties } from "react";
import type { ObjectiveKind } from "../../shared/focus.js";
import { objectiveTypes } from "../../shared/objective-types.js";

export function TypeInfo({ kind }: { kind: ObjectiveKind }) {
  const id = useId();
  const tooltip = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pointer = useRef("");
  // Native light dismissal owns a tapped popover until the reader closes it.
  // A mouse moving across another indicator on a hybrid device must not take it over.
  const touchPinned = () => tooltip.current?.hasAttribute("data-touch-pinned");
  const show = () => tooltip.current?.showPopover();
  const hide = () => tooltip.current?.hidePopover();
  return (
    <span className="type-info" style={{ "--type-anchor": "--type-" + id } as CSSProperties}
      onPointerLeave={event => {
        if (event.pointerType === "mouse" && !touchPinned() && !trigger.current?.matches(":focus-visible")) hide();
      }}>
      <button
        ref={trigger}
        type="button"
        className="link"
        aria-label={"About " + objectiveTypes[kind].label}
        aria-describedby={id}
        popoverTarget={id}
        onPointerEnter={event => {
          if (event.pointerType === "mouse" && !event.currentTarget.ownerDocument.querySelector(".type-explanation[data-touch-pinned]:popover-open")) show();
        }}
        onPointerDown={event => { pointer.current = event.pointerType; }}
        onFocus={event => { if (event.currentTarget.matches(":focus-visible")) show(); }}
        onBlur={() => { if (!touchPinned()) hide(); }}
        onKeyDown={event => { if (event.key === "Tab") tooltip.current?.removeAttribute("data-touch-pinned"); }}
        onClick={event => {
          // WebKit can report a touch-generated click as a mouse click.
          if (event.detail > 0 && pointer.current === "touch") {
            event.preventDefault();
            if (touchPinned()) hide();
            else {
              show();
              tooltip.current?.setAttribute("data-touch-pinned", "");
            }
          } else if (event.detail > 0 && pointer.current === "mouse") {
            event.preventDefault();
            show();
          }
        }}
      >
        ⓘ
      </button>
      <span ref={tooltip} id={id} role="tooltip" popover="auto" className="type-explanation"
        onBeforeToggle={event => { if (event.newState === "closed") tooltip.current?.removeAttribute("data-touch-pinned"); }}>
        {objectiveTypes[kind].description}
      </span>
    </span>
  );
}
export function ObjectiveType({ kind }: { kind: ObjectiveKind }) {
  return (
    <span className="objective-type">
      <span className="badge">{objectiveTypes[kind].label}</span>
      <TypeInfo kind={kind} />
    </span>
  );
}
export function ObjectiveTypeChoices({
  kind,
  onChange,
  recommended,
}: {
  kind?: ObjectiveKind;
  onChange: (kind: ObjectiveKind) => void;
  recommended?: ObjectiveKind;
}) {
  const id = useId();
  return (
    <fieldset className="objective-types">
      <legend>Objective type</legend>
      {(Object.keys(objectiveTypes) as ObjectiveKind[]).map((value) => (
        <div className="type-choice-row" key={value}>
          <label className="type-choice">
            <input
              type="radio"
              name={id}
              value={value}
              checked={kind === value}
              onChange={() => onChange(value)}
            />
            <span>{objectiveTypes[value].label}</span>
          </label>
          <TypeInfo kind={value} />
          {recommended === value && (
            <span className="muted">(recommended)</span>
          )}
        </div>
      ))}
    </fieldset>
  );
}
