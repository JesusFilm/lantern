import { goalTargetDate } from "../../shared/focus.js";
import { useEffect, useRef, useState } from "react";
import type {
  DepartmentDirection,
  StrategicInitiative,
} from "../../shared/direction.js";
import type {
  FocusDraft,
  TargetMove,
  ObjectiveAlignmentChoice,
  ObjectiveKind,
  PositionFocus,
} from "../../shared/focus.js";
import { api } from "./api.js";

export type EditTarget =
  | { type: "create" }
  | { type: "metadata" }
  | { type: "objective"; section: number; adding?: boolean }
  | { type: "goal"; section: number; goal?: number; adding?: boolean }
  | { type: "remove-objective"; section: number }
  | { type: "remove-goal"; section: number; goal: number };

type Metadata = Pick<FocusDraft, "title" | "start" | "end">;
export type InitiativeReadiness =
  | { status: "loading" }
  | { status: "failed"; error: string }
  | { status: "ready"; choices: StrategicInitiative[] };

type PendingEdit = { key: number } & (
  | { type: "metadata"; source?: PositionFocus; values: Metadata }
  | {
      type: "objective";
      source: PositionFocus;
      section: number;
      adding?: boolean;
      text: string;
      kind: ObjectiveKind;
      goals: Array<{
        text: string;
        sourceGoal?: number;
        targetDate?: string | null;
        coaching?: { date: string; feedback?: string };
      }>;
      alignment: ObjectiveAlignmentChoice;
      initiatives: InitiativeReadiness;
    }
  | {
      type: "goal";
      source: PositionFocus;
      section: number;
      goal?: number;
      targetDate?: string | null;
      adding?: boolean;
      text: string;
    }
  | { type: "remove-objective"; source: PositionFocus; section: number }
  | {
      type: "remove-goal";
      source: PositionFocus;
      section: number;
      goal: number;
    }
);

export type ObjectiveEdit = Extract<PendingEdit, { type: "objective" }>;

/**
 * Whether a goal or metadata edit holds input that differs from what is saved. An objective
 * edit keeps its drafting state in the editor, which reports its own changes.
 */
export function hasUnsavedInput(edit: PendingEdit): boolean {
  if (edit.type === "metadata")
    return (["title", "start", "end"] as const).some(
      (field) => edit.values[field] !== (edit.source?.[field] ?? ""),
    );
  if (edit.type !== "goal") return false;
  const section = edit.source.sections[edit.section];
  const saved = edit.adding ? "" : (section?.goals[edit.goal!] ?? "");
  const savedDate =
    edit.targetDate === undefined
      ? undefined
      : edit.adding
        ? ""
        : goalTargetDate(section, edit.goal) === undefined ? "" : goalTargetDate(section, edit.goal);
  return edit.text !== saved || edit.targetDate !== savedDate;
}

export type EditChange =
  | {
      type: "objective-values";
      values: Partial<
        Pick<ObjectiveEdit, "text" | "kind" | "goals" | "alignment">
      >;
    }
  | { type: "metadata"; values: Partial<Metadata> }
  | { type: "target-date"; value: string | null }
  | { type: "text"; text: string }
  | { type: "kind"; kind: ObjectiveKind }
  | { type: "initiative"; id: string; checked: boolean }
  | { type: "other"; checked: boolean };

interface Reading {
  items: PositionFocus[];
  focus?: PositionFocus;
  justCreated?: boolean;
  direction?: DepartmentDirection;
  loading: boolean;
  error: string;
}

function withSavedFocus(items: PositionFocus[], saved: PositionFocus) {
  return [saved, ...items.filter(item => item.id !== saved.id)]
    .sort((a, b) => b.start.localeCompare(a.start));
}

function selectedId() {
  return new URLSearchParams(location.search).get("focus");
}

export function workspaceHistoryIndex(): number {
  // The browser's index also covers legacy/auth entries without our marker.
  return window.navigation?.currentEntry?.index ??
    history.state?.lanternHistoryIndex ?? 0;
}

function navigate(id?: string) {
  const url = new URL(location.href);
  url.searchParams.delete("view");
  if (id) url.searchParams.set("focus", id);
  else url.searchParams.delete("focus");
  const index = workspaceHistoryIndex() + 1;
  history.pushState({ lanternHistoryIndex: index }, "", url);
  window.scrollTo(0, 0);
  return index;
}

function draftOf(source: PositionFocus): FocusDraft {
  return {
    title: source.title,
    start: source.start,
    end: source.end,
    sections: source.sections.map(({ goalTargetDates: _dates, ...section }) => ({
      ...section,
      goals: [...section.goals],
      ...(section.alignment
        ? {
            alignment: {
              other: section.alignment.other,
              initiatives: section.alignment.initiatives.map(({ id }) => ({
                id,
              })),
            },
          }
        : {}),
    })),
  };
}

// Project each dated source position through this pending edit. New rows have
// no source position, even when their wording matches a removed row.
function targetMoves(edit: PendingEdit): TargetMove[] | undefined {
  return edit.source?.sections.flatMap((section, sectionIndex) =>
    (section.goalTargetDates ?? []).map(({ goal }) => {
      const from: [number, number] = [sectionIndex, goal];
      let to: [number, number] | null = [...from];
      if (edit.type === "remove-objective") {
        if (sectionIndex === edit.section) to = null;
        if (sectionIndex > edit.section) to = [sectionIndex - 1, goal];
      } else if (edit.type === "remove-goal" && sectionIndex === edit.section) {
        if (goal === edit.goal) to = null;
        if (goal > edit.goal) to = [sectionIndex, goal - 1];
      } else if (edit.type === "objective" && !edit.adding && sectionIndex === edit.section) {
        const index = edit.goals.findIndex(row => row.sourceGoal === goal);
        to = index < 0 ? null : [sectionIndex, index];
      }
      return { from, to };
    })
  );
}

export function useDraftFocusWorkflow(datedGoalsEnabled: boolean) {
  const [reading, setReading] = useState<Reading>({
    items: [],
    loading: true,
    error: "",
  });
  const [edit, setEdit] = useState<PendingEdit>();
  const [inserting, setInserting] = useState<PositionFocus>();
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState("");
  const startRequest = useRef<{ id: string; busy: boolean } | undefined>(undefined);
  const readRevision = useRef(0);
  const creationRevision = useRef(0);
  const editRevision = useRef(0);
  const initiativeRevision = useRef(0);
  const historyIndex = useRef(workspaceHistoryIndex());
  const retainedEdit = useRef(edit);
  retainedEdit.current = edit;

  async function reload() {
    const revision = ++readRevision.current;
    const id = selectedId();
    setReading((old) => ({ ...old, loading: true, error: "" }));
    try {
      // Keep the authorized list available even when a URL points at a focus
      // that is no longer accessible after an account or membership change.
      let items: PositionFocus[];
      let creationsBeforeRead: number;
      do {
        creationsBeforeRead = creationRevision.current;
        items = await api<PositionFocus[]>("/api/focuses");
        if (revision !== readRevision.current) return;
      } while (creationsBeforeRead !== creationRevision.current);
      setReading((old) => ({ ...old, items }));
      const direction = await api<DepartmentDirection>(
        "/api/department/direction",
      );
      if (revision !== readRevision.current) return;
      setReading((old) => ({ ...old, direction }));
      const focus = id
        ? await api<PositionFocus>("/api/focuses/" + encodeURIComponent(id))
        : undefined;
      if (revision === readRevision.current)
        setReading(old => ({ items: old.items, direction, focus, loading: false, error: "" }));
    } catch (error) {
      if (revision === readRevision.current)
        setReading((old) => ({
          ...old,
          focus: undefined,
          loading: false,
          error: (error as Error).message,
        }));
    }
  }

  useEffect(() => {
    void reload();
    let restoring = false;
    const pop = (event: Event) => {
      const destination = workspaceHistoryIndex();
      if (restoring) {
        restoring = false;
        event.preventDefault();
        return;
      }
      // Editors retain their source during traversal inside Position focuses.
      // Guard when the destination would unmount an editor or review composer.
      // Menu navigation already asks before pushing its synthetic popstate.
      const { browser, keepsFocusWorkspace } = (event as CustomEvent<{
        browser: boolean; keepsFocusWorkspace: boolean;
      }>).detail;
      if (
        browser &&
        (!retainedEdit.current || !keepsFocusWorkspace) &&
        !window.dispatchEvent(new Event("lantern-coach-leave", { cancelable: true }))
      ) {
        event.preventDefault();
        restoring = true;
        history.go(historyIndex.current - destination);
        return;
      }
      // A menu navigation has already been confirmed: it leaves any open editor.
      if (!browser && retainedEdit.current) {
        ++editRevision.current;
        ++initiativeRevision.current;
        setEdit(undefined);
      }
      startRequest.current = undefined;
      setInserting(undefined);
      setStarting(false);
      setStartError("");
      historyIndex.current = destination;
      void reload();
    };
    window.addEventListener("lantern-focus-history", pop);
    return () => {
      startRequest.current = undefined;
      ++readRevision.current;
      ++editRevision.current;
      ++initiativeRevision.current;
      window.removeEventListener("lantern-focus-history", pop);
    };
  }, []);

  async function select(id?: string) {
    startRequest.current = undefined;
    setInserting(undefined);
    setStarting(false);
    setStartError("");
    historyIndex.current = navigate(id);
    const revision = ++readRevision.current;
    setReading((old) => ({
      ...old,
      focus: undefined,
      justCreated: false,
      loading: !!id,
      error: "",
    }));
    if (!id) return;
    try {
      const focus = await api<PositionFocus>(
        "/api/focuses/" + encodeURIComponent(id),
      );
      if (revision === readRevision.current)
        setReading((old) => ({ ...old, focus, loading: false }));
    } catch (error) {
      if (revision === readRevision.current)
        setReading((old) => ({
          ...old,
          loading: false,
          error: (error as Error).message,
        }));
    }
  }

  function acceptSaved(result: PositionFocus, justCreated = false) {
    ++readRevision.current;
    setReading((old) => ({
      ...old,
      focus: result,
      loading: false,
      error: "",
      justCreated,
      items: withSavedFocus(old.items, result),
    }));
    historyIndex.current = navigate(result.id);
  }

  async function startDraft() {
    const request = startRequest.current ??= { id: crypto.randomUUID(), busy: false };
    if (request.busy) return;
    request.busy = true;
    setStarting(true);
    setStartError("");
    try {
      const focus = await api<PositionFocus>("/api/focuses/start", "POST", {
        requestId: request.id,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      ++creationRevision.current;
      // Navigation cancels the reveal. The write still belongs in this workspace's list.
      setReading(old => old.items.some(item => item.id === focus.id)
        ? old
        : { ...old, items: withSavedFocus(old.items, focus) });
      if (startRequest.current !== request) return;
      setInserting(focus);
    } catch (error) {
      if (startRequest.current === request) {
        request.busy = false;
        setStarting(false);
        setStartError((error as Error).message + " Try starting your draft again.");
      }
    }
  }

  function openCreated(focus: PositionFocus) {
    if (!startRequest.current?.busy || focus !== inserting) return;
    startRequest.current = undefined;
    setInserting(undefined);
    setStarting(false);
    acceptSaved(focus, true);
  }

  function acceptConfirmed(result: PositionFocus) {
    setReading((old) => ({
      ...old,
      focus: old.focus?.id === result.id ? result : old.focus,
      items: old.items.map((item) => (item.id === result.id ? result : item)),
    }));
  }

  async function loadInitiatives(
    pending: Extract<PendingEdit, { type: "objective" }>,
  ) {
    const attempt = ++initiativeRevision.current;
    setEdit((current) =>
      current?.key === pending.key && current.type === "objective"
        ? { ...current, initiatives: { status: "loading" } }
        : current,
    );
    try {
      const direction = await api<DepartmentDirection>(
        "/api/department/direction",
      );
      if (
        attempt !== initiativeRevision.current ||
        pending.key !== editRevision.current
      )
        return;
      const retained = pending.adding
        ? undefined
        : pending.source.sections[pending.section]?.alignment;
      const choices = direction.initiatives.filter(
        (item) =>
          !item.archived ||
          retained?.initiatives.some((choice) => choice.id === item.id),
      );
      setEdit((current) =>
        current?.key === pending.key && current.type === "objective"
          ? { ...current, initiatives: { status: "ready", choices } }
          : current,
      );
    } catch (error) {
      if (
        attempt !== initiativeRevision.current ||
        pending.key !== editRevision.current
      )
        return;
      setEdit((current) =>
        current?.key === pending.key && current.type === "objective"
          ? {
              ...current,
              initiatives: {
                status: "failed",
                error: (error as Error).message,
              },
            }
          : current,
      );
    }
  }

  function begin(target: EditTarget, sourceOverride?: PositionFocus) {
    // Every operation, including removal and metadata, captures the same immutable
    // source/version. Reading a different focus never rebases this edit.
    const source =
      target.type === "create" ? undefined : (sourceOverride ?? reading.focus);
    if (target.type !== "create" && (!source || source.status !== "draft"))
      return;
    const key = ++editRevision.current;
    ++initiativeRevision.current;
    if (target.type === "metadata" || target.type === "create") {
      setEdit({
        key,
        type: "metadata",
        source,
        values: {
          title: source?.title ?? "",
          start: source?.start ?? "",
          end: source?.end ?? "",
        },
      });
    } else if (target.type === "objective") {
      const section = target.adding
        ? undefined
        : source!.sections[target.section]!;
      const pending: Extract<PendingEdit, { type: "objective" }> = {
        ...target,
        key,
        source: source!,
        text: section?.objective ?? "",
        kind: section?.kind ?? "normal",
        goals: section?.goals.map((text, sourceGoal) => ({ text, sourceGoal })) ?? [],
        alignment: {
          other: section?.alignment?.other ?? false,
          initiatives:
            section?.alignment?.initiatives.map(({ id }) => ({ id })) ?? [],
        },
        initiatives: { status: "loading" },
      };
      setEdit(pending);
      void loadInitiatives(pending);
    } else if (target.type === "goal") {
      setEdit({
        ...target,
        key,
        source: source!,
        targetDate: datedGoalsEnabled
          ? target.adding || goalTargetDate(source!.sections[target.section], target.goal) === undefined ? "" : goalTargetDate(source!.sections[target.section], target.goal)
          : undefined,
        text: target.adding
          ? ""
          : source!.sections[target.section]!.goals[target.goal!]!,
      });
    } else {
      setEdit({ ...target, key, source: source! });
    }
  }

  function change(intent: EditChange) {
    setEdit((current) => {
      if (!current) return current;
      if (intent.type === "objective-values" && current.type === "objective")
        return { ...current, ...intent.values };
      if (intent.type === "target-date" && current.type === "goal")
        return { ...current, targetDate: intent.value };
      if (intent.type === "metadata" && current.type === "metadata")
        return { ...current, values: { ...current.values, ...intent.values } };
      if (
        intent.type === "text" &&
        (current.type === "goal" || current.type === "objective")
      )
        return { ...current, text: intent.text };
      if (current.type !== "objective") return current;
      if (intent.type === "kind") return { ...current, kind: intent.kind };
      if (current.initiatives.status !== "ready") return current;
      if (intent.type === "other")
        return {
          ...current,
          alignment: { initiatives: [], other: intent.checked },
        };
      if (
        intent.type === "initiative" &&
        current.initiatives.choices.some((item) => item.id === intent.id)
      ) {
        const initiatives = current.alignment.initiatives.filter(
          (item) => item.id !== intent.id,
        );
        if (intent.checked) initiatives.push({ id: intent.id });
        return { ...current, alignment: { initiatives, other: false } };
      }
      return current;
    });
  }

  function cancel() {
    ++editRevision.current;
    ++initiativeRevision.current;
    setEdit(undefined);
  }

  async function writeEdit(pending: PendingEdit) {
    if (pending.type === "goal" && pending.targetDate !== undefined) {
      const text = pending.text.trim();
      if (!text) throw new Error("Enter some text before saving.");
      const path = "/api/focuses/" + encodeURIComponent(pending.source.id)
        + "/sections/" + pending.section + "/goals";
      return api<PositionFocus>(
        pending.adding ? path : path + "/" + pending.goal,
        pending.adding ? "POST" : "PATCH",
        { version: pending.source.version, text, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, targetDate: pending.targetDate === "" ? undefined : pending.targetDate },
      );
    }
    const draft = pending.source
      ? draftOf(pending.source)
      : { title: "", start: "", end: "", sections: [] };
    if (pending.type === "metadata") {
      Object.assign(draft, pending.values);
      if (draft.end < draft.start)
        throw new Error("The end date must be on or after the start date.");
    } else if (pending.type === "remove-objective") {
      draft.sections.splice(pending.section, 1);
    } else if (pending.type === "remove-goal") {
      draft.sections[pending.section]!.goals.splice(pending.goal, 1);
    } else {
      const text = pending.text.trim();
      if (!text) throw new Error("Enter some text before saving.");
      if (pending.type === "objective") {
        if (pending.initiatives.status !== "ready")
          throw new Error(
            "Wait for initiatives to load, or retry loading them before saving.",
          );
        if (datedGoalsEnabled) {
          const sectionIndex = pending.section;
          pending = { ...pending, goals: pending.goals.filter(row =>
            row.sourceGoal !== undefined || row.text.trim() || row.targetDate !== undefined && row.targetDate !== "") };
          draft.timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
          draft.goalDateChanges = pending.goals.flatMap((row, goal) =>
            row.targetDate !== undefined && row.targetDate !== "" ? [{ section:sectionIndex, goal, targetDate:row.targetDate }] : []);
        }
        if (pending.goals.some(({ text }) => !text.trim()))
          throw new Error(
            "Write or remove the empty SMART goal before saving.",
          );
        if (pending.adding)
          draft.sections.push({
            kind: pending.kind,
            objective: text,
            goals: pending.goals.map(({ text }) => text.trim()),
            alignment: pending.alignment,
          });
        else
          Object.assign(draft.sections[pending.section]!, {
            objective: text,
            kind: pending.kind,
            goals: pending.goals.map(({ text }) => text.trim()),
            alignment: pending.alignment,
          });
      } else if (pending.adding)
        draft.sections[pending.section]!.goals.push(text);
      else draft.sections[pending.section]!.goals[pending.goal!] = text;
    }
    const source = pending.source;
    const moves = targetMoves(pending);
    return api<PositionFocus>(
      "/api/focuses" + (source ? "/" + encodeURIComponent(source.id) : ""),
      source ? "PUT" : "POST",
      { ...draft, ...(moves?.length ? { targetMoves: moves } : {}), ...(source ? { version: source.version } : {}) },
    );
  }

  async function save() {
    const pending = edit;
    if (!pending) return;
    const result = await writeEdit(pending);
    if (pending.key !== editRevision.current) return;
    acceptSaved(result);
    cancel();
    return result;
  }

  function retryInitiatives() {
    if (edit?.type === "objective") void loadInitiatives(edit);
  }

  return {
    ...reading,
    inserting,
    openCreated,
    startDraft,
    starting,
    startError,
    edit,
    select,
    reload,
    begin,
    change,
    cancel,
    save,
    retryInitiatives,
    acceptConfirmed,
  };
}
