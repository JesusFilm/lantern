import { type Ref, useState } from "react";
import type { PositionFocus } from "../../shared/focus.js";
import { FocusConfirmation } from "./FocusConfirmation.js";
import { usePhoneLayout } from "./usePhoneLayout.js";
const date = (value: string) => new Date(value + "T12:00:00").toLocaleDateString("en-NZ", {
  day: "numeric", month: "short", year: "numeric",
});

export function FocusHeading({ focus, headingRef, justCreated, member, onBack, onMetadata, onConfirmed }: {
  focus: PositionFocus;
  headingRef?: Ref<HTMLHeadingElement>;
  justCreated?: boolean;
  member: { id: string; name: string };
  onBack: () => void;
  onMetadata?: () => void;
  onConfirmed?: (focus: PositionFocus) => void;
}) {
  const phone = usePhoneLayout();
  const [details, setDetails] = useState(false);
  const period = <p className="muted">{date(focus.start)} – {date(focus.end)}</p>;
  const edit = focus.status === "draft" && onMetadata && <button onClick={onMetadata}>Edit title & dates</button>;
  const heading = <h1 ref={headingRef} aria-description={justCreated ? "Draft created" : undefined} tabIndex={justCreated ? -1 : undefined}>{focus.title}</h1>;
  const confirmation = <FocusConfirmation justCreated={justCreated} focus={focus} member={member} viewerId={member.id} onConfirmed={onConfirmed} />;
  return phone ? <div className="phone-focus-heading">
    <div className="focus-context-row">
      <button className="link back" onClick={onBack}>← Position focuses</button>
      <button className="link" aria-expanded={details} aria-controls="focus-details" onClick={() => setDetails(!details)}>
        {justCreated ? "Draft created" : focus.status === "draft" ? "Draft" : "Confirmed"} · details
      </button>
    </div>
    {heading}
    <div id="focus-details" hidden={!details}>
      {period}{edit}{confirmation}
    </div>
  </div> : <>
    <button className="link back" onClick={onBack}>← Position focuses</button>
    <header><div>{heading}{period}</div>{edit}</header>
    {confirmation}
  </>;
}
