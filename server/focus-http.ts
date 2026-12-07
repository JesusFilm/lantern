import { validateTimeZone } from "./week-date.js";
import { validFocusVersion } from "../shared/focus.js";
import { logFocusConfirmation } from './request-logging.js';
import { parseGoalCommand } from "./goal-targets.js";
import { featureEnabled, requireFeature, type FeatureConfig } from "./features.js";
import { progressRoutes,type ProgressDiagnostic } from "./progress-http.js";
import { memberFocusReader } from "./member-focuses.js";
import { Router } from "express";
import type { Request, Response } from "express";
import type { Pool } from "pg";
import { AccessError, membership } from "./membership.js";
import { focusStore, validateFocus } from "./focus.js";

export function focusRoutes(
  db: Pool,
  requireUser: (req: Request) => Promise<{ id: string; email: string }>,
  features: FeatureConfig,
  progressLog?: (event:ProgressDiagnostic)=>void,
  now?: () => Date,
) {
  const router = Router();
  router.use(progressRoutes(db, requireUser, features, progressLog));
  const focuses = focusStore(db, now);
  async function focusOwner(req: Request) {
    const user = await requireUser(req);
    const department = await membership(db, user.id);
    if (!department)
      throw new AccessError(403, "Active department membership is required.");
    return { user, department };
  }
  router.get("/api/focuses", async (req, res) => {
    const { user, department } = await focusOwner(req);
    res.json(await focuses.list(user.id, department.id));
  });
  router.get("/api/focuses/:id", async (req, res) => {
    const { user, department } = await focusOwner(req);
    res.json(await focuses.get(user.id, department.id, String(req.params.id)));
  });
  router.post("/api/focuses", async (req, res) => {
    const { user, department } = await focusOwner(req);
    res
      .status(201)
      .json(
        await focuses.create(user.id, department.id, validateFocus(req.body), undefined, featureEnabled(features, "smart-goal-target-date", user.email)),
      );
  });
  router.post("/api/focuses/start", async (req, res) => {
    const { user, department } = await focusOwner(req);
    requireFeature(features, "focus-draft-defaults", user.email);
    const { requestId, timeZone } = req.body ?? {};
    if (typeof requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId) ||
        Object.keys(req.body).some(key => key !== "requestId" && key !== "timeZone"))
      throw new AccessError(400, "Supply a draft request ID and time zone.");
    validateTimeZone(timeZone);
    res.json(await focuses.create(user.id, department.id, { requestId, timeZone }));
  });
  async function writeGoal(req: Request, res: Response) {
    const { user, department } = await focusOwner(req);
    requireFeature(features, "smart-goal-target-date", user.email);
    const goal = req.params.goal;
    const { version, command } = parseGoalCommand(req.body, String(req.params.section), goal === undefined ? undefined : String(goal));
    const saved = await focuses.writeGoal(user.id, department.id, String(req.params.id), version, command);
    res.status(goal === undefined ? 201 : 200).json(saved);
  }
  router.post("/api/focuses/:id/sections/:section/goals", writeGoal);
  router.patch("/api/focuses/:id/sections/:section/goals/:goal", writeGoal);
  router.put("/api/focuses/:id", async (req, res) => {
    const { user, department } = await focusOwner(req);
    res.json(
      await focuses.update(
        user.id,
        department.id,
        String(req.params.id),
        validateFocus(req.body, "update"),
        req.body.version, undefined, featureEnabled(features, "smart-goal-target-date", user.email),
      ),
    );
  });
  router.post("/api/department/members/:memberId/focuses/:id/confirm", async (req, res) => {
    const user = await requireUser(req);
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(key => key !== "version") ||
        !validFocusVersion(body.version))
      throw new AccessError(400, "Supply the current focus version to confirm it.");
    res.json(await focuses.confirm(user.id, String(req.params.memberId), String(req.params.id), body.version, () => logFocusConfirmation(req)));
  });
  const members = memberFocusReader(db);
  router.get("/api/department/members/:memberId/focuses", async (req, res) => {
    const user = await requireUser(req);
    res.json(await members.list(user.id, String(req.params.memberId)));
  });
  router.get(
    "/api/department/members/:memberId/focuses/:id",
    async (req, res) => {
      const user = await requireUser(req);
      res.json(
        await members.get(
          user.id,
          String(req.params.memberId),
          String(req.params.id),
        ),
      );
    },
  );
  return router;
}
