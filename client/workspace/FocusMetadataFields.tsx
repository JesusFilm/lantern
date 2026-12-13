import { useEffect, useRef, useState } from "react";
import { blankTitleMessage, pastEndDateMessage } from "../../shared/focus.js";
import { localToday } from "../../shared/focusDate.js";

export interface FocusMetadataValues { title: string; start: string; end: string }

// Title and period fields of the New position focus / Edit title & dates dialog.
// Problems the browser cannot see (a title of only spaces) are reported through
// the form's own validation, so submit is blocked and the field takes focus.
export function FocusMetadataFields({ values, savedEnd, onChange }: {
  values: FocusMetadataValues;
  // The end date already saved on this focus; an unchanged past date stays valid.
  savedEnd?: string;
  onChange: (values: Partial<FocusMetadataValues>) => void;
}) {
  const title = useRef<HTMLInputElement>(null);
  const [titleAttempted, setTitleAttempted] = useState(false);
  const titleMessage = values.title.trim() ? "" : blankTitleMessage;
  useEffect(() => title.current?.setCustomValidity(titleMessage), [titleMessage]);
  const titleError = titleAttempted && titleMessage;
  const end = useRef<HTMLInputElement>(null);
  const [endAttempted, setEndAttempted] = useState(false);
  const endMessage = values.end && values.end !== savedEnd && values.end < localToday() ? pastEndDateMessage : "";
  useEffect(() => end.current?.setCustomValidity(endMessage), [endMessage]);
  const endError = endAttempted && endMessage;
  return (
    <>
      <label htmlFor="title">Document title</label>
      <input
        id="title"
        name="title"
        ref={title}
        required
        maxLength={200}
        value={values.title}
        aria-invalid={!!titleError}
        aria-describedby={titleError ? "title-error" : undefined}
        onInvalid={() => setTitleAttempted(true)}
        onChange={(event) => onChange({ title: event.target.value })}
      />
      {titleError && <p id="title-error" role="alert">{titleError}</p>}
      <div className="metadata">
        <div>
          <label htmlFor="start">Period starts</label>
          <input id="start" name="start" type="date" required value={values.start}
            onChange={(event) => onChange({ start: event.target.value })} />
        </div>
        <div>
          <label htmlFor="end">Period ends</label>
          <input id="end" name="end" type="date" required value={values.end} ref={end}
            aria-invalid={!!endError} aria-describedby={endError ? "end-error" : undefined}
            onInvalid={() => setEndAttempted(true)}
            onChange={(event) => onChange({ end: event.target.value })} />
          {endError && <p id="end-error" role="alert">{endError}</p>}
        </div>
      </div>
    </>
  );
}
