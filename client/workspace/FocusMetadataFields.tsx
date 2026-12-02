import { useEffect, useRef, useState } from "react";
import { blankTitleMessage } from "../../shared/focus.js";

export interface FocusMetadataValues { title: string; start: string; end: string }

// Title and period fields of the New position focus / Edit title & dates dialog.
// Problems the browser cannot see (a title of only spaces) are reported through
// the form's own validation, so submit is blocked and the field takes focus.
export function FocusMetadataFields({ values, onChange }: {
  values: FocusMetadataValues;
  onChange: (values: Partial<FocusMetadataValues>) => void;
}) {
  const title = useRef<HTMLInputElement>(null);
  const [titleAttempted, setTitleAttempted] = useState(false);
  const titleMessage = values.title.trim() ? "" : blankTitleMessage;
  useEffect(() => title.current?.setCustomValidity(titleMessage), [titleMessage]);
  const titleError = titleAttempted && titleMessage;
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
          <input id="end" name="end" type="date" required value={values.end}
            onChange={(event) => onChange({ end: event.target.value })} />
        </div>
      </div>
    </>
  );
}
