import { currentGoalDay, requireGoalDate } from "./goal-targets.js";
import { legacyGoalDate } from "../shared/goal-wording.js";
import { goalTargetDate, validFocusVersion } from "../shared/focus.js";
import { logReviewRequest, logFocusConfirmation } from './request-logging.js';
import type { CoachAdmission } from "./coach-admission.js";
import { coachContextLimits } from "../shared/coach.js";
import { Router } from "express";
import type { Request } from "express";
import type { Pool } from "pg";
import { AccessError, membership } from "./membership.js";
import { focusStore, validateFocus } from "./focus.js";
import { reviewNote } from "./review-note.js";
import { coachStore } from "./coach-store.js";
import { coachTurn, providerAsk } from "./coach-turn.js";
import { readDirection } from "./direction.js";
import { CoachUnavailable, type CoachProvider } from "./coach-provider.js";
import { date, type CoachStage, validateCheckpoint } from "./coach-contract.js";

function savedCheckpoint(value: unknown, datesEnabled: boolean) {
  const checkpoint = validateCheckpoint(value);
  if (checkpoint.targetDate !== undefined && !datesEnabled) throw new AccessError(400, "Target date editing is unavailable.");
  if (checkpoint.entry === "goal-refinement") throw new AccessError(400, "A wording proposal cannot be saved as coaching progress.");
  return checkpoint;
}

export function coachRoutes(
  db: Pool,
  requireUser: (req: Request) => Promise<{ id: string; email: string }>,
  admission: CoachAdmission,
  provider?: CoachProvider,
  offered: (user: { email: string }) => boolean = () => true,
  redesigned: (user: { email: string }) => boolean = () => false,
  clock?: () => Date,
  goalRefinement: (user: {email:string}) => boolean = () => false,
  goalDates: (user: {email:string}) => boolean = () => false,
) {
  const router = Router(),
    store = coachStore(db);
  router.get("/api/coach/focuses", async (req, res) =>
    res.json(
      await store.list((await requireUser(req)).id, req.query.view === "lead"),
    ),
  );
  router.get("/api/coach/focuses/:id", async (req, res) =>
    res.json(
      await store.record((await requireUser(req)).id, String(req.params.id)),
    ),
  );
  router.post("/api/coach/save", async (req, res) => {
    const user = await requireUser(req);
    const actor = user.id,
      dept = await membership(db, actor);
    if (!dept)
      throw new AccessError(403, "Active department membership is required.");
    const body = req.body;
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).some(
        (k) => !["id", "version", "draft", "checkpoint"].includes(k),
      ) ||
      (body.id !== undefined &&
        (typeof body.id !== "string" ||
          !validFocusVersion(body.version)))
    )
      throw new AccessError(400, "Supply the saved draft version.");
    const draft = validateFocus(body.draft, body.id ? "coach-update" : "create"),
      checkpoint = savedCheckpoint(body.checkpoint, goalDates(user));
    const sectionIndex = checkpoint.sectionIndex ?? 0,
      goalIndex = checkpoint.goalIndex ?? 0;
    if (
      sectionIndex > draft.sections.length ||
      goalIndex > (draft.sections[sectionIndex]?.goals.length ?? 0)
    )
      throw new AccessError(400, "Choose an objective and goal in this draft.");
    const focus = body.id
      ? await focusStore(db, clock).update(
          actor,
          dept.id,
          body.id,
          draft,
          body.version,
          checkpoint, goalDates(user),
        )
      : await focusStore(db, clock).create(actor, dept.id, draft, checkpoint, goalDates(user));
    const saved = await store.record(actor, focus.id);
    if (saved.focus.version !== focus.version)
      throw new AccessError(
        409,
        "Your draft was saved, but changed in another window. Reopen it before editing again.",
      );
    res.json(saved);
  });
  const versionBody = (body: any, allowed: string[]) => {
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).some((k) => !allowed.includes(k)) ||
      !validFocusVersion(body.version)
    )
      throw new AccessError(400, "Supply the current version.");
  };
  for (const method of ["put", "delete"] as const)
    router[method]("/api/coach/focuses/:id/progress", async (req, res) => {
      const user = await requireUser(req);
      const actor = user.id;
      versionBody(
        req.body,
        method === "put"
          ? ["version", "checkpointRevision", "checkpoint"]
          : ["version", "checkpointRevision"],
      );
      if (
        req.body.checkpointRevision !== 0 && (typeof req.body.checkpointRevision !== "string" || !/^[0-9a-f-]{36}$/.test(req.body.checkpointRevision))
      )
        throw new AccessError(400, "Supply the saved coaching revision.");
      res.json(
        await store.progress(
          actor,
          String(req.params.id),
          req.body.version,
          req.body.checkpointRevision,
          method === "put"
            ? savedCheckpoint(req.body.checkpoint, goalDates(user))
            : undefined,
        ),
      );
    });
  const noteText = (text: unknown) => {
    const result = reviewNote.safeParse(text);
    if (!result.success)
      throw new AccessError(400, "Write a note of 1–4000 characters.");
    return result.data.trim();
  };
  router.post("/api/coach/focuses/:id/request", async (req, res) => {
    const actor = (await requireUser(req)).id;
    versionBody(req.body, ["version", "note"]);
    const note =
      req.body.note === undefined || req.body.note === ""
        ? undefined
        : noteText(req.body.note);
    res.json(
      await store.request(actor, String(req.params.id), req.body.version, note, () => logReviewRequest(req)),
    );
  });
  router.post("/api/coach/focuses/:id/notes", async (req, res) => {
    const actor = (await requireUser(req)).id;
    versionBody(req.body, ["version", "body"]);
    res.json(
      await store.addNote(
        actor,
        String(req.params.id),
        req.body.version,
        noteText(req.body.body),
      ),
    );
  });
  router.delete("/api/coach/focuses/:id/notes/:note", async (req, res) =>
    res.json(
      await store.removeNote(
        (await requireUser(req)).id,
        String(req.params.id),
        String(req.params.note),
      ),
    ),
  );
  router.post("/api/coach/focuses/:id/read", async (req, res) => {
    const actor = (await requireUser(req)).id;
    if (
      !req.body ||
      Object.keys(req.body).some((k) => k !== "noteIds") ||
      !Array.isArray(req.body.noteIds) ||
      req.body.noteIds.length > 500 ||
      req.body.noteIds.some(
        (id: unknown) => typeof id !== "string" || id.length > 36,
      )
    )
      throw new AccessError(400, "Supply the displayed notes.");
    res.json(
      await store.markRead(actor, String(req.params.id), req.body.noteIds),
    );
  });
  router.post("/api/coach/focuses/:id/confirm", async (req, res) => {
    const actor = (await requireUser(req)).id,
      id = String(req.params.id);
    versionBody(req.body, ["version"]);
    const access = await store.access(db, actor, id);
    await focusStore(db, clock).confirm(actor, access.owner, id, req.body.version, () => logFocusConfirmation(req));
    res.json(await store.record(actor, id));
  });
  router.post("/api/coach/suggest", async (req, res) => {
    const { signal } = req;
    const user = await requireUser(req),
      actor = user.id,
      department = await membership(db, actor);
    if (!department)
      throw new AccessError(403, "Active department membership is required.");
    if (!provider || !offered(user))
      throw new AccessError(
        503,
        "Coaching is unavailable. You can continue writing manually.", true,
      );
    const enhanced = redesigned(user);
    const body = req.body;
    if (body?.stage === "review" && !enhanced) throw new AccessError(404, "Not found.");
    if (
      !body ||
      Object.keys(body).some(
        (k) => !["stage", "context", "focusId", "version", "timeZone"].includes(k),
      ) ||
      !["clarify", "objective", "actions", "goal", ...(enhanced ? ["review"] : [])].includes(body.stage)
    )
      throw new AccessError(400, "Choose a valid coaching step.");
    const context = validateCheckpoint(body.context, enhanced ? coachContextLimits.answers : 3, enhanced ? coachContextLimits.characters : 32000),
      stage = body.stage as CoachStage;
    if (context.entry === "goal-refinement") {
      if (!enhanced || !goalRefinement(user)) throw new AccessError(404, "Not found.");
      if (stage !== "goal" || !context.goal.trim()) throw new AccessError(400, "Choose a goal to refine.");
    }
    if (context.targetDate !== undefined && !goalDates(user)) throw new AccessError(400, "Target date editing is unavailable.");
    let savedDate: string | null | undefined;
    if (body.focusId !== undefined) {
      if (
        typeof body.focusId !== "string" ||
        !Number.isSafeInteger(body.version)
      )
        throw new AccessError(400, "Supply the draft version.");
      const current = await focusStore(db, clock).get(
        actor,
        department.id,
        body.focusId,
      );
      if (current.status !== "draft" || current.version !== body.version)
        throw new AccessError(
          409,
          "This focus changed. Reopen your saved draft before coaching.",
        );
      if (context.entry === "goal-refinement" && context.sectionIndex !== undefined && context.goalIndex !== undefined) {
        const section = current.sections[context.sectionIndex];
        savedDate = goalTargetDate(section, context.goalIndex);
        // When date editing is hidden, retain the saved choice separately from the wording.
        if (!goalDates(user) && savedDate !== undefined) {
          context.targetDate = savedDate;
          context.date = savedDate ?? "";
        } else if (context.targetDate === undefined && savedDate === undefined) {
          savedDate = legacyGoalDate(section?.goals[context.goalIndex]);
        }
      }
    }
    if (stage === "goal" && context.targetDate !== null) {
      if (!date(context.date)) throw new AccessError(400, "Choose a valid target date.");
      const zone = body.timeZone === undefined && context.targetDate === undefined ? "UTC" : body.timeZone;
      requireGoalDate(context.date, savedDate, currentGoalDay(clock?.() ?? new Date(), zone));
    }
    if (signal.aborted) return;
    const release = admission.acquire(actor);
    try {
      const direction = await readDirection(db, actor);
      if (signal.aborted) return;
      const suggestion = await coachTurn({ ask: providerAsk(provider, direction, enhanced), direction, stage, context, enhanced, signal });
      if (signal.aborted) return;
      // Revoked sessions, membership removal and concurrent edits invalidate results.
      await requireUser(req);
      if ((await membership(db, actor))?.id !== department.id)
        throw new AccessError(403, "Active department membership is required.");
      if (body.focusId) {
        const current = await focusStore(db, clock).get(
          actor,
          department.id,
          body.focusId,
        );
        if (current.version !== body.version || current.status !== "draft")
          throw new AccessError(
            409,
            "This focus changed. Reopen your saved draft before coaching.",
          );
      }
      res.json(suggestion);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof AccessError) throw error;
      throw new AccessError(503, new CoachUnavailable().message);
    } finally {
      release();
    }
  });
  return router;
}
