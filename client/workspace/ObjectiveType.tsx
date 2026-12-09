import { useId, useRef, type CSSProperties } from "react";
import type { ObjectiveKind } from "../../shared/focus.js";
import { objectiveTypes } from "../../shared/objective-types.js";

export function TypeInfo({ kind }: { kind: ObjectiveKind }) {
  const id = useId();
  const tooltip = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pointer = useRef("");
  const openedByTouch = useRef(false);
  const show = () => tooltip.current?.showPopover();
  const hide = () => tooltip.current?.hidePopover();
  return (
    <span className="type-info" style={{ "--type-anchor": "--type-" + id } as CSSProperties}
      onPointerLeave={event => {
        if (event.pointerType === "mouse" && !openedByTouch.current && !trigger.current?.matches(":focus-visible")) hide();
      }}>
      <button
        ref={trigger}
        type="button"
        className="link"
        aria-label={"About " + objectiveTypes[kind].label}
        aria-describedby={id}
        popoverTarget={id}
        onPointerEnter={event => { if (event.pointerType === "mouse") show(); }}
        onPointerDown={event => { pointer.current = event.pointerType; }}
        onFocus={event => { if (event.currentTarget.matches(":focus-visible")) show(); }}
        onBlur={() => { if (!openedByTouch.current) hide(); }}
        onKeyDown={event => { if (event.key === "Tab") openedByTouch.current = false; }}
        onClick={event => {
          // WebKit can report a touch-generated click as a mouse click.
          if (event.detail > 0 && pointer.current === "touch") {
            event.preventDefault();
            if (openedByTouch.current) hide();
            else {
              show();
              openedByTouch.current = true;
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
        onBeforeToggle={event => { if (event.newState === "closed") openedByTouch.current = false; }}>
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
