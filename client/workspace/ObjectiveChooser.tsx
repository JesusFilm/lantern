import { Check, ChevronDown, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { PositionFocus } from "../../shared/focus.js";
import { lockPageScroll } from "./scrollLock.js";

export function ObjectiveChooser({ label, sections, value, onChange }: {
  label: string;
  sections: PositionFocus["sections"];
  value: number | "all";
  onChange: (value: number | "all") => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const el = dialog.current!;
    el.showModal();
    const unlock = lockPageScroll();
    return () => { el.close(); unlock(); };
  }, [open]);

  function dismiss() {
    dialog.current?.close();
    setOpen(false);
  }
  function choose(next: number | "all") {
    dismiss();
    onChange(next);
  }
  const count = sections.length;
  const numberLabel = (index: number) => `Objective ${index + 1} of ${count}`;
  const fullLabel = `Full document · all ${count} objectives`;
  return <div className="objective-chooser">
    <label id={id} htmlFor={id + "-trigger"}>{label} {value !== "all" && <span aria-hidden="true">· swipe to move</span>}</label>
    <button id={id + "-trigger"} type="button" className="objective-trigger" aria-haspopup="dialog"
      aria-labelledby={id + " " + id + "-value"} onClick={() => setOpen(true)}>
      <span id={id + "-value"}>{value === "all" ? fullLabel : numberLabel(value)}</span>
      <ChevronDown size={18} aria-hidden="true" />
    </button>
    {open && <dialog className="objective-picker" ref={dialog} aria-labelledby={id + "-title"}
      onCancel={event => { event.preventDefault(); dismiss(); }}>
      <div className="dialog-heading">
        <h2 id={id + "-title"}>Choose an objective</h2>
        <button type="button" className="dialog-close" aria-label="Close objective chooser" onClick={dismiss}><X size={22} /></button>
      </div>
      <div className="objective-options">
        {sections.map((section, i) => <button type="button" key={i} aria-current={value === i || undefined} onClick={() => choose(i)}>
          <strong>{numberLabel(i)} {value === i && <Check size={16} aria-hidden="true" />}</strong>
          {section.objective}
        </button>)}
        <button type="button" aria-current={value === "all" || undefined} onClick={() => choose("all")}>
          <strong>{fullLabel} {value === "all" && <Check size={16} aria-hidden="true" />}</strong>
        </button>
      </div>
    </dialog>}
  </div>;
}
