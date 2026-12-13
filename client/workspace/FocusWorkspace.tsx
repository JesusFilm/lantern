import { goalTargetDate } from "../../shared/focus.js";
import { GoalTargetDate } from "./GoalTargetDate.js";
import { formatFocusDate } from "../../shared/focusDate.js";
import { useEffect, useRef, useState } from "react";
import type { CoachRecord } from "../../shared/coach.js";
import type { SessionView } from "../../shared/access.js";
import type { PositionFocus } from "../../shared/focus.js";
import { useFocusRecord } from "../coach/useFocusRecord.js";
import { CoachWorkspace } from "../coach/CoachWorkspace.js";
import {
  useDraftFocusWorkflow,
  hasUnsavedInput,
  type EditTarget,
} from "./useDraftFocusWorkflow.js";
import { ObjectiveEditor, type AuthoringMethod } from "./ObjectiveEditor.js";
import { ObjectiveType } from "./ObjectiveType.js";
import { FocusWeeklyWork } from "./FocusWeeklyWork.js";
import { FocusProgress } from "./FocusProgress.js";
import { useFocusCreationMotion } from "./useFocusCreationMotion.js";
import { FocusHeading } from "./FocusHeading.js";
import { FocusObjectives } from "./FocusObjectives.js";
import { Dialog } from "./Dialog.js";
import { FocusMetadataFields } from "./FocusMetadataFields.js";
import { MissionBanner } from "./MissionBanner.js";
const removalPreviewLength = 120;
// Name what is about to be removed. Long wording is shortened for sight but
// stays complete for assistive technology.
function RemovalTarget({ text }: { text: string }) {
  const shortened = text.length > removalPreviewLength;
  const preview = shortened ? text.slice(0, removalPreviewLength).trimEnd() + "…" : text;
  return (
    <p className="removal-target">
      <span aria-hidden={shortened || undefined}>“{preview}”</span>
      {shortened && <span className="removal-full">“{text}”</span>}
    </p>
  );
}

export function FocusWorkspace({
  member,
  canConfirm,
  onGuide,
  startDraft = false,
  onStartDraftHandled,
  coachAvailable = false,
  session,
}: {
  member: { id: string; name: string };
  canConfirm: boolean;
  onGuide: () => void;
  // The member chose Start my draft in the Guide.
  startDraft?: boolean;
  onStartDraftHandled?: () => void;
  coachAvailable?: boolean;
  session: SessionView;
  departmentId: string;
}) {
  const {
    items,
    focus,
    direction,
    loading,
    error,
    edit,
    reload,
    select,
    begin,
    change,
    cancel,
    save,
    retryInitiatives,
    acceptConfirmed,
    startDraft: createDraft,
    inserting,
    justCreated,
    openCreated,
    starting,
    startError,
  } = useDraftFocusWorkflow(session.features.includes("smart-goal-target-date"));
  const { rowRef, headingRef } = useFocusCreationMotion(inserting, focus?.id, openCreated);
  const listItems = inserting ? [inserting, ...items.filter(item => item.id !== inserting.id)] : items;
  const {
    record,
    error: recordError,
    refresh: refreshRecord,
    accept: acceptRecord,
  } = useFocusRecord(focus?.id, focus?.version);
  const [method, setMethod] = useState<AuthoringMethod>("manual"),
    [reviewing, setReviewing] = useState(false);
  useEffect(() => setReviewing(false), [focus?.id]);
  // The objective editor keeps its drafting state itself and reports whether it holds changes.
  const objectiveChanged = useRef(false);
  const openEdit = useRef(edit);
  openEdit.current = edit;
  function newFocus() {
    if (session.features.includes("focus-draft-defaults")) void createDraft();
    else begin({ type: "create" });
  }
  useEffect(() => {
    if (!startDraft || loading) return;
    newFocus();
    onStartDraftHandled?.();
  }, [startDraft, loading]);
  useEffect(() => {
    const unsaved = () => {
      const open = openEdit.current;
      return !!open && (open.type === "objective" ? objectiveChanged.current : hasUnsavedInput(open));
    };
    const leave = (e: BeforeUnloadEvent) => {
      if (unsaved()) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const nav = (e: Event) => {
      if (unsaved() && !window.confirm("Leave without saving your changes?"))
        e.preventDefault();
    };
    window.addEventListener("beforeunload", leave);
    window.addEventListener("lantern-coach-leave", nav);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("lantern-coach-leave", nav);
    };
  }, []);
  function start(
    target: EditTarget,
    chosen?: AuthoringMethod,
    source?: PositionFocus,
  ) {
    setMethod(
      chosen ??
        (target.type === "objective" && target.adding && coachAvailable
          ? "choose"
          : "manual"),
    );
    begin(target, source);
  }
  const saveEdit = async () => {
    const result = await save();
    if (result) void refreshRecord();
  };
  if (edit?.type === "objective")
    return (
      <ObjectiveEditor
        key={edit.key}
        edit={edit}
        initialMethod={method}
        datedGoals={session.features.includes("smart-goal-target-date")}
        available={coachAvailable}
        ideasAvailable={session.features.includes("objective-ideas") && coachAvailable}
        redesigned={session.features.includes("coach-redesign")}
        onChange={change}
        onDirtyChange={(dirty) => { objectiveChanged.current = dirty; }}
        onSave={saveEdit}
        onCancel={cancel}
        onRetryInitiatives={retryInitiatives}
      />
    );
  function reviewChanged(updated?: CoachRecord) {
    if (!updated) {
      void refreshRecord();
      return;
    }
    // A poll adds eligibility information only when the document or its request history advances.
    if (!record || updated.focus.version > record.focus.version ||
        (updated.focus.version === record.focus.version && updated.requests.length > record.requests.length)) {
      acceptRecord(updated);
    }
  }
  function leaveReview() {
    return window.dispatchEvent(new Event("lantern-coach-leave", { cancelable: true }));
  }
  const hasObjectives = !!focus?.sections.length;
  const latestRequestedVersion = record?.requests.at(-1)?.document.version ?? focus?.latestRequestedVersion;
  const newerVersionAvailable = !!record && !!focus && record.focus.version > focus.version;
  const hasReviewHistory = latestRequestedVersion != null ||
    !!record?.notes.some(note => !note.deletedAt);
  return (
    <>
      {startError && <p role="alert">{startError}</p>}
      {error && (
        <p role="alert">
          {error} <button onClick={() => void reload()}>Try again</button>
        </p>
      )}
      {loading ? (
        <p role="status">Loading position focuses…</p>
      ) : focus ? (
        <>
          <FocusHeading
            key={"heading-" + focus.id}
            focus={{ ...focus, latestRequestedVersion }}
            headingRef={headingRef}
            justCreated={justCreated}
            member={member}
            onBack={() => { if (leaveReview()) select(); }}
            onMetadata={reviewing ? undefined : () => begin({ type: "metadata" })}
            onConfirmed={canConfirm && record?.focus.version === focus.version && latestRequestedVersion === focus.version ? acceptConfirmed : undefined}
          />
          {newerVersionAvailable && <p role="status">
            A newer version of this focus is available.{" "}
            <button onClick={() => { if (leaveReview()) void reload(); }}>Reload focus</button>
          </p>}
          {!reviewing && focus.status === "draft" && (hasObjectives || hasReviewHistory) && <div className="focus-review-actions"
            role="group" aria-label="Draft actions" aria-busy={!record && !recordError}>
            <button onClick={() => setReviewing(true)}>
              Review & discussion
            </button>
            {hasObjectives && <button onClick={() => start({ type: "objective", section: focus.sections.length, adding: true })}>+ Add objective</button>}
            {!newerVersionAvailable && record?.requests.length ? (
              <span className="muted">
                {record.requests.at(-1)?.document.version === focus.version
                  ? "Review requested"
                  : "Changes not sent"}
                {record.notes.some(
                  (n) =>
                    n.authorId !== member.id &&
                    !n.deletedAt &&
                    !record.readIds.includes(n.id),
                )
                  ? " · New notes"
                  : ""}
              </span>
            ) : null}
            {!newerVersionAvailable && !!record?.requests.length && latestRequestedVersion !== focus.version && (
              <p className="focus-review-guidance">You have changed this focus since sending it for review. Open Review &amp; discussion and send the latest saved version before it can be confirmed.</p>
            )}
          </div>}
          {recordError && (
            <p role="alert">
              {recordError}{" "}
              <button onClick={() => void refreshRecord()}>Refresh</button>
            </p>
          )}
          {reviewing && focus.status === "draft" && <CoachWorkspace session={session} focusId={focus.id} displayedVersion={focus.version}
            onChanged={reviewChanged} />}
          {focus.status === "confirmed" ? <FocusProgress weeklyLinksEnabled={session.features.includes("weekly-focus-links")} key={focus.id} focus={focus} enabled={session.features.includes("focus-progress")}><FocusObjectives focus={focus} />
            {record && (record.requests.length ?
              <CoachWorkspace key={focus.id} session={session} focusId={focus.id} confirmedView onChanged={() => void refreshRecord()} /> :
              <section className="cp-notes"><h2>Notes</h2><p className="cp-muted">No notes yet.</p></section>)}
          </FocusProgress> : <><FocusObjectives
            key={"reader-" + focus.id}
            focus={focus}
            onEdit={reviewing ? undefined : (target) => start(target)}
            onCoach={
              !reviewing && coachAvailable ? (target) => start(target, "guided") : undefined
            }
          />{session.features.includes("weekly-focus-links") && <FocusWeeklyWork key={focus.id} focusId={focus.id} />}</>}
        </>
      ) : (
        <div className="focus-overview">
          <header>
            <div>
              <h1>Position focuses</h1>
            </div>
            <button
              className={items.length ? "primary" : undefined}
              onClick={newFocus} disabled={starting}
            >
              New position focus
            </button>
          </header>
          {direction && (
            <MissionBanner
              mission={direction.mission}
              image={direction.missionImage}
            />
          )}
          {items.length ? (
            <table className="focus-list">
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Period</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {listItems.map((x) => (
                  <tr key={x.id} ref={x === inserting ? rowRef : undefined}
                    className={x === inserting ? "focus-list-created" : undefined}>
                    <td>
                      <button className="link" onClick={() => select(x.id)}>
                        {x.title}
                      </button>
                    </td>
                    <td>
                      {formatFocusDate(x.start)} – {formatFocusDate(x.end)}
                    </td>
                    <td>
                      <button onClick={() => select(x.id)}>Open</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="empty-base">
              <h2>Your first position focus</h2>
              <p>
                Start with a small draft, then talk it through with your career
                lead.
              </p>
              <p>
                The Guide explains the process and shows what a useful objective
                and SMART goals can look like.
              </p>
              <div className="empty-base-actions">
                <button
                  className="primary"
                  onClick={newFocus} disabled={starting}
                >
                  Start my draft
                </button>
                <button onClick={onGuide}>Read the Guide</button>
              </div>
              <p className="muted">
                An incomplete draft is a useful starting point.
              </p>
            </div>
          )}
        </div>
      )}
      {edit && edit.type !== "metadata" && (
        <Dialog
          key={edit.key}
          title={
            edit.type === "goal"
              ? edit.adding
                ? "Add SMART goal"
                : "Edit SMART goal"
              : "Remove this " +
                (edit.type === "remove-goal"
                  ? "goal"
                  : "objective and its goals") +
                "?"
          }
          saveLabel={edit.type.startsWith("remove") ? "Remove" : "Save changes"}
          destructive={edit.type.startsWith("remove")}
          onClose={cancel}
          onSave={saveEdit}
        >
          {edit.type === "goal" ? (
            <div className="focus-writing manual-authoring">
              <div className="goal-parent">
                <ObjectiveType
                  kind={edit.source.sections[edit.section]!.kind}
                />
                <p>{edit.source.sections[edit.section]!.objective}</p>
              </div>
              <div className="field">
                <label htmlFor="edit-text">SMART goal</label>
                <textarea
                  id="edit-text"
                  name="text"
                  required
                  maxLength={10000}
                  autoFocus
                  value={edit.text}
                  onChange={(e) =>
                    change({ type: "text", text: e.target.value })
                  }
                />
              </div>
              {edit.targetDate !== undefined && (
                <GoalTargetDate id="goal-target-date" value={edit.targetDate} start={edit.source.start} end={edit.source.end}
                  required={!!edit.adding || edit.text.trim() !== edit.source.sections[edit.section]?.goals[edit.goal!] || goalTargetDate(edit.source.sections[edit.section], edit.goal) !== undefined}
                  saved={goalTargetDate(edit.source.sections[edit.section], edit.goal)}
                  onChange={value => change({ type: "target-date", value })} />
              )}
            </div>
          ) : (
            <>
              <p className="muted">Position focus: {edit.source.title}</p>
              <RemovalTarget
                text={
                  edit.type === "remove-goal"
                    ? edit.source.sections[edit.section]!.goals[edit.goal]!
                    : edit.source.sections[edit.section]!.objective
                }
              />
              <p>This removes the content from your saved position focus.</p>
            </>
          )}
        </Dialog>
      )}
      {edit?.type === "metadata" && (
        <Dialog
          key={edit.key}
          title={edit.source ? "Edit title & dates" : "New position focus"}
          onClose={cancel}
          onSave={saveEdit}
        >
          {edit.source && (
            <p className="muted">Position focus: {edit.source.title}</p>
          )}
          <FocusMetadataFields
            values={edit.values}
            savedEnd={edit.source?.end}
            onChange={(values) => change({ type: "metadata", values })}
          />
        </Dialog>
      )}
    </>
  );
}
