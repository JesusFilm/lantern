import { historicalFocus } from "./coach-test-support.js";
import { resolveFeatureConfig } from "./features.js";
import { fixtureYear } from "./fixture-dates.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";

import { coachingFixture, checkpoint, draft } from "./coach-test-support.js";
test("coached save is atomic, versioned, owner-only, and survives reopening", async () => {
  const f = await coachingFixture();
  try {
    const saved = await f.request("member", "/api/coach/save", "POST", {
      draft,
      checkpoint,
    });
    assert.equal(saved.status, 200);
    const r = await saved.json();
    assert.equal(r.checkpoint.work, checkpoint.work);
    const reopened = await (
      await f.request("member", "/api/coach/focuses/" + r.focus.id)
    ).json();
    assert.equal(reopened.checkpoint.sourceVersion, 1);
    const lead = await (
      await f.request("lead", "/api/coach/focuses/" + r.focus.id)
    ).json();
    assert.equal(lead.checkpoint, null);
    assert.doesNotMatch(JSON.stringify(lead), /Private project/);
    assert.equal(
      (await f.request("peer", "/api/coach/focuses/" + r.focus.id)).status,
      404,
    );
    const invalid = await f.request("member", "/api/coach/save", "POST", {
      id: r.focus.id,
      version: 1,
      draft: { ...draft, title: "Must not save" },
      checkpoint: { ...checkpoint, step: 99 },
    });
    assert.equal(invalid.status, 400);
    assert.equal(
      (await (await f.request("member", "/api/focuses/" + r.focus.id)).json())
        .title,
      draft.title,
    );
    assert.equal(
      (
        await f.request("member", "/api/coach/save", "POST", {
          id: r.focus.id,
          version: 99,
          draft,
          checkpoint,
        })
      ).status,
      409,
    );
  } finally {
    await f.close();
  }
});

test("review requests freeze a version; notes are append-only, private to participants, and acknowledged explicitly", async () => {
  const f = await coachingFixture();
  try {
    const r = await (
        await f.request("member", "/api/coach/save", "POST", {
          draft,
          checkpoint,
        })
      ).json(),
      path = "/api/coach/focuses/" + r.focus.id;
    assert.equal(
      (await f.request("lead", path + "/request", "POST", { version: 1 }))
        .status,
      404,
    );
    const sent = await f.request("member", path + "/request", "POST", {
      version: 1,
      note: "Please review this first step.",
    });
    assert.equal(sent.status, 200);
    assert.equal((await sent.json()).requests[0].document.version, 1);
    const reply = await f.request("lead", path + "/notes", "POST", {
      version: 1,
      body: "Name who will review the logs.",
    });
    assert.equal(reply.status, 200);
    const n = (await reply.json()).notes.at(-1);
    assert.equal(
      (await f.request("member", path + "/notes/" + n.id, "DELETE")).status,
      403,
    );
    assert.equal(
      (
        await f.request("lead", path + "/notes/" + n.id, "PATCH", {
          body: "Edited",
        })
      ).status,
      404,
    );
    assert.equal((await f.request("outsider", path)).status, 404);
    assert.equal(
      (
        await f.request("peer", path + "/notes", "POST", {
          version: 1,
          body: "Intrusion",
        })
      ).status,
      404,
    );
    await f.request("member", path + "/read", "POST", { noteIds: [n.id] });
    const seen = await (await f.request("member", path)).json();
    assert.ok(seen.readIds.includes(n.id));
    const newer = await (
      await f.request("lead", path + "/notes", "POST", {
        version: 1,
        body: "Another thought",
      })
    ).json();
    assert.ok(!newer.readIds.includes(newer.notes.at(-1).id));
    await f.request("lead", path + "/notes/" + n.id, "DELETE");
    const removed = await (await f.request("member", path)).json();
    assert.equal(removed.notes.find((x: any) => x.id === n.id).body, "");
    assert.ok(removed.notes.find((x: any) => x.id === n.id).deletedAt);
    await f.request("member", "/api/coach/save", "POST", {
      id: r.focus.id,
      version: 1,
      draft: { ...draft, title: "Revised" },
      checkpoint: r.checkpoint,
    });
    const pending = await (await f.request("lead", path)).json();
    assert.equal(pending.requests[0].document.title, draft.title);
    assert.equal(pending.focus.title, "Revised");
    assert.equal(
      (
        await f.request(
          "lead",
          `/api/department/members/${f.ids.member}/focuses/${r.focus.id}/confirm`,
          "POST",
          { version: 2 },
        )
      ).status,
      409,
    );
    await f.request("member", path + "/request", "POST", { version: 2 });
    assert.equal(
      (await f.request("lead", path + "/confirm", "POST", { version: 2 }))
        .status,
      200,
    );
    const confirmed = await (await f.request("member", path)).json();
    assert.equal(confirmed.focus.status, "confirmed");
    assert.equal(confirmed.checkpoint, null);
    assert.equal(confirmed.requests.length, 2);
    for (const role of ["member", "lead"]) {
      assert.equal((await f.request(role, path + "/notes", "POST", { version: 2, body: "Late note" })).status, 409);
      const ownNote = confirmed.notes.find((note: any) => note.authorId === f.ids[role as "member" | "lead"] && !note.deletedAt);
      assert.ok(ownNote);
      assert.equal((await f.request(role, path + "/notes/" + ownNote.id, "DELETE")).status, 409);
    }
    assert.equal((await f.request("outsider", path + "/notes", "POST", { version: 2, body: "Intrusion" })).status, 404);
    const after = await (await f.request("member", path)).json();
    assert.deepEqual(after.notes, confirmed.notes);
    assert.equal(
      (
        await f.request("member", "/api/coach/save", "POST", {
          id: r.focus.id,
          version: 3,
          draft,
          checkpoint,
        })
      ).status,
      409,
    );
  } finally {
    await f.close();
  }
});

test("authenticated coaching validates input and provider output, uses fallback, and never exposes credentials", async () => {
  const { createCoachProvider } = await import("./coach-provider.js");
  let primaryCalls = 0,
    fallbackCalls = 0;
  const upstream = createServer((req, res) => {
    if (req.url === "/v1/messages") {
      primaryCalls++;
      res.writeHead(503).end("sensitive diagnostic");
    } else {
      fallbackCalls++;
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  objective: "Help engineers investigate failures",
                  title: "Useful logs",
                  initiativeIds: [],
                }),
              },
            },
          ],
        }),
      );
    }
  });
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  const a = upstream.address();
  assert.ok(a && typeof a !== "string");
  const url = `http://127.0.0.1:${a.port}`;
  const coach = createCoachProvider(
    {
      primary: { url, key: "private-primary", model: "coding" },
      fallback: { url, key: "private-fallback", model: "gemini" },
      timeoutMs: 500,
      cooldownMs: 1000,
    },
    () => {},
  );
  const f = await coachingFixture(coach);
  try {
    assert.equal(
      (
        await f.request("anonymous", "/api/coach/suggest", "POST", {
          stage: "objective",
          context: checkpoint,
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await f.request("member", "/api/coach/suggest", "POST", {
          stage: "hack",
          context: checkpoint,
        })
      ).status,
      400,
    );
    assert.equal(primaryCalls, 0);
    const result = await f.request("member", "/api/coach/suggest", "POST", {
      stage: "objective",
      context: checkpoint,
    });
    assert.equal(result.status, 200);
    assert.equal(
      (await result.json()).objective,
      "Help engineers investigate failures",
    );
    assert.equal(primaryCalls, 1);
    assert.equal(fallbackCalls, 1);
    const session = await (await f.request("member", "/api/session")).json();
    assert.equal(session.coachAvailable, true);
    assert.doesNotMatch(
      JSON.stringify(session),
      /private-primary|private-fallback/,
    );
    await f.admin.query(
      "UPDATE memberships SET deleted_at=now() WHERE user_id=$1",
      [f.ids.member],
    );
    assert.equal(
      (
        await f.request("member", "/api/coach/suggest", "POST", {
          stage: "objective",
          context: checkpoint,
        })
      ).status,
      403,
    );
  } finally {
    await f.close();
    upstream.closeAllConnections();
    await new Promise<void>((r) => upstream.close(() => r()));
  }
});

test("database failure rolls back both focus and checkpoint; confirmation cannot bypass an outdated request during rollout", async () => {
  const f = await coachingFixture();
  try {
    const r = await (
        await f.request("member", "/api/coach/save", "POST", {
          draft,
          checkpoint,
        })
      ).json(),
      path = "/api/coach/focuses/" + r.focus.id;
    await f.migration.query(
      "ALTER TABLE coach_checkpoints ADD CONSTRAINT synthetic_checkpoint_failure CHECK(document->>'work'<>'Reject this save')",
    );
    assert.equal(
      (
        await f.request("member", "/api/coach/save", "POST", {
          id: r.focus.id,
          version: 1,
          draft: { ...draft, title: "Should roll back" },
          checkpoint: { ...r.checkpoint, work: "Reject this save" },
        })
      ).status,
      503,
    );
    const intact = await (await f.request("member", path)).json();
    assert.equal(intact.focus.title, draft.title);
    assert.equal(intact.focus.version, 1);
    assert.equal(intact.checkpoint.work, checkpoint.work);
    await f.request("member", path + "/request", "POST", { version: 1 });
    await f.request("member", "/api/focuses/" + r.focus.id, "PUT", {
      ...draft,
      title: "New saved version",
      version: 1,
    });
    // The old release's confirmation SQL must also be rejected while replacing instances.
    await assert.rejects(
      f.runtime.query(
        "UPDATE position_focuses SET status='confirmed',confirmed_at=now(),confirmed_by=$2,version=version+1 WHERE id=$1",
        [r.focus.id, f.ids.lead],
      ),
      { code: "P0409" },
    );
  } finally {
    await f.close();
  }
});

test("a checkpoint cannot point outside the focus being saved", async () => {
  const f = await coachingFixture();
  try {
    const result = await f.request("member", "/api/coach/save", "POST", {
      draft,
      checkpoint: { ...checkpoint, sectionIndex: 5 },
    });
    assert.equal(result.status, 400);
    assert.equal(
      (await (await f.request("member", "/api/focuses")).json()).length,
      0,
    );
  } finally {
    await f.close();
  }
});

test("empty suggested actions are unusable and trigger OpenRouter fallback", async () => {
  const { createCoachProvider } = await import("./coach-provider.js");
  let fallbackCalls = 0;
  const upstream = createServer((req, res) => {
    if (req.url === "/v1/messages")
      res.end(
        JSON.stringify({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                actions: ["", " "],
                suggestedDate: "2026-11-30",
              }),
            },
          ],
        }),
      );
    else {
      fallbackCalls++;
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  actions: [
                    "Review logs with engineers",
                    "Try clearer error messages",
                  ],
                  suggestedDate: "2026-11-30",
                }),
              },
            },
          ],
        }),
      );
    }
  });
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  const a = upstream.address();
  assert.ok(a && typeof a !== "string");
  const url = `http://127.0.0.1:${a.port}`;
  const f = await coachingFixture(
    createCoachProvider(
      {
        primary: { url, key: "x", model: "coding" },
        fallback: { url, key: "y", model: "gemini" },
        timeoutMs: 1000,
        cooldownMs: 1000,
      },
      () => {},
    ),
  );
  try {
    const response = await f.request("member", "/api/coach/suggest", "POST", {
      stage: "actions",
      context: checkpoint,
    });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).actions, [
      "Review logs with engineers",
      "Try clearer error messages",
    ]);
    assert.equal(fallbackCalls, 1);
  } finally {
    await f.close();
    upstream.closeAllConnections();
    await new Promise<void>((r) => upstream.close(() => r()));
  }
});

test("private assistance progress preserves the draft, survives manual edits, and enforces owner/version/revision checks", async () => {
  const f = await coachingFixture();
  try {
    const saved = await (
      await f.request("member", "/api/focuses", "POST", draft)
    ).json();
    const path = "/api/coach/focuses/" + saved.id + "/progress";
    const body = {
      version: saved.version,
      checkpointRevision: 0,
      checkpoint: {
        ...checkpoint,
        entry: "objective",
        kind: "normal",
        adding: false,
      },
    };
    assert.equal((await f.request("member", path, "PUT", body)).status, 200);
    let r = await (
      await f.request("member", "/api/coach/focuses/" + saved.id)
    ).json();
    assert.deepEqual(r.focus, saved);
    assert.equal(r.checkpoint.entry, "objective");
    assert.equal(typeof r.checkpoint.revision, "string");
    const progressRevision = r.checkpoint.revision;
    assert.equal((await f.request("member", path, "PUT", body)).status, 409);
    for (const role of ["peer", "lead", "outsider"])
      assert.equal(
        (await f.request(role, path, "PUT", { ...body, checkpointRevision: progressRevision }))
          .status,
        404,
      );
    assert.equal(
      (await f.request("lead", "/api/coach/focuses/" + saved.id)).status,
      200,
    );
    assert.equal(
      (await (await f.request("lead", "/api/coach/focuses/" + saved.id)).json())
        .checkpoint,
      null,
    );
    assert.equal(
      (
        await f.request("member", path, "PUT", {
          ...body,
          checkpointRevision: progressRevision,
          checkpoint: { ...body.checkpoint, kind: "admin" },
        })
      ).status,
      400,
    );
    await f.request("member", "/api/focuses/" + saved.id, "PUT", {
      ...draft,
      title: "Updated elsewhere",
      version: saved.version,
    });
    r = await (
      await f.request("member", "/api/coach/focuses/" + saved.id)
    ).json();
    assert.equal(r.checkpoint.objective, checkpoint.objective);
    assert.equal(r.checkpoint.sourceVersion, saved.version);
    assert.equal(
      (
        await f.request("member", path, "PUT", {
          ...body,
          checkpointRevision: progressRevision,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await f.request("member", path, "DELETE", {
          version: r.focus.version,
          checkpointRevision: 0,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await f.request("member", path, "DELETE", {
          version: r.focus.version,
          checkpointRevision: progressRevision,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await (
          await f.request("member", "/api/coach/focuses/" + saved.id)
        ).json()
      ).checkpoint,
      null,
    );
  } finally {
    await f.close();
  }
});

test('deleted and recreated progress rejects the original session token', async()=>{
 const f=await coachingFixture();try{
  const focus=await(await f.request('member','/api/focuses','POST',draft)).json(),path='/api/coach/focuses/'+focus.id+'/progress';
  const payload={version:focus.version,checkpointRevision:0,checkpoint:{...checkpoint,entry:'objective'}};
  const first=await(await f.request('member',path,'PUT',payload)).json();
  assert.equal((await f.request('member',path,'DELETE',{version:focus.version,checkpointRevision:first.checkpoint.revision})).status,200);
  const second=await(await f.request('member',path,'PUT',{...payload,checkpoint:{...payload.checkpoint,work:'New working session'}})).json();
  assert.equal((await f.request('member',path,'PUT',{...payload,checkpointRevision:first.checkpoint.revision})).status,409);
  assert.equal((await f.request('member',path,'DELETE',{version:focus.version,checkpointRevision:first.checkpoint.revision})).status,409);
  const current=await(await f.request('member','/api/coach/focuses/'+focus.id)).json();assert.deepEqual(current.checkpoint,second.checkpoint);
 }finally{await f.close();}
});

test("legacy coached saves reject newer private progress and retain both document and checkpoint", async () => {
  const f = await coachingFixture();
  try {
    const initial = await (await f.request("member", "/api/coach/save", "POST", {
      draft, checkpoint,
    })).json();
    const path = "/api/coach/focuses/" + initial.focus.id;
    const progressResponse = await f.request("member", path + "/progress", "PUT", {
      version: initial.focus.version,
      checkpointRevision: initial.checkpoint.revision ?? 0,
      checkpoint: { ...initial.checkpoint, entry: "objective", work: "New private answers" },
    });
    assert.equal(progressResponse.status, 200);
    const progress = await progressResponse.json();
    for (const staleCheckpoint of [initial.checkpoint, checkpoint]) {
      const stale = await f.request("member", "/api/coach/save", "POST", {
        id: initial.focus.id,
        version: initial.focus.version,
        draft: { ...draft, title: "Must not replace the document" },
        checkpoint: staleCheckpoint,
      });
      assert.equal(stale.status, 409);
      assert.deepEqual(await (await f.request("member", path)).json(), progress);
    }
    const accepted = await f.request("member", "/api/coach/save", "POST", {
      id: initial.focus.id,
      version: initial.focus.version,
      draft: { ...draft, title: "Explicit replacement" },
      checkpoint: { ...progress.checkpoint, work: "Accepted private answers" },
    });
    assert.equal(accepted.status, 200);
    const saved = await accepted.json();
    assert.equal(saved.focus.title, "Explicit replacement");
    assert.equal(saved.checkpoint.work, "Accepted private answers");
    assert.notEqual(saved.checkpoint.revision, progress.checkpoint.revision);
    assert.equal((await f.request("member", path + "/progress", "DELETE", {
      version: saved.focus.version,
      checkpointRevision: progress.checkpoint.revision,
    })).status, 409);
  } finally {
    await f.close();
  }
});

test("legacy checkpoint creation and revision-less stored progress upgrade to fresh tokens", async () => {
  const f = await coachingFixture();
  try {
    const createdResponse = await f.request("member", "/api/coach/save", "POST", {
      draft, checkpoint,
    });
    assert.equal(createdResponse.status, 200);
    const created = await createdResponse.json();
    assert.match(created.checkpoint.revision, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const path = "/api/coach/focuses/" + created.focus.id;
    const replacedResponse = await f.request("member", "/api/coach/save", "POST", {
      id: created.focus.id,
      version: created.focus.version,
      draft,
      checkpoint: created.checkpoint,
    });
    assert.equal(replacedResponse.status, 200);
    const replaced = await replacedResponse.json();
    assert.notEqual(replaced.checkpoint.revision, created.checkpoint.revision);

    // Seed the persisted format from before checkpoint revisions existed.
    const legacyFocus = await (await f.request("member", "/api/focuses", "POST", draft)).json();
    await f.migration.query(
      "INSERT INTO coach_checkpoints(focus_id,document) VALUES($1,$2)",
      [legacyFocus.id, JSON.stringify({ ...checkpoint, sourceVersion: legacyFocus.version })],
    );
    const legacyPath = "/api/coach/focuses/" + legacyFocus.id;
    const legacy = await (await f.request("member", legacyPath)).json();
    assert.equal(legacy.checkpoint.revision, undefined);
    const upgradedResponse = await f.request("member", "/api/coach/save", "POST", {
      id: legacyFocus.id, version: legacyFocus.version, draft,
      checkpoint: legacy.checkpoint,
    });
    assert.equal(upgradedResponse.status, 200);
    const upgraded = await upgradedResponse.json();
    assert.equal(typeof upgraded.checkpoint.revision, "string");
    assert.notEqual(upgraded.checkpoint.revision, replaced.checkpoint.revision);
    assert.equal(upgraded.checkpoint.sourceVersion, upgraded.focus.version);
    assert.equal((await f.request("member", legacyPath + "/progress", "DELETE", {
      version: upgraded.focus.version, checkpointRevision: 0,
    })).status, 409);

    // Deletion must not let an old token recreate a consumed checkpoint.
    assert.equal((await f.request("member", path + "/progress", "DELETE", {
      version: replaced.focus.version, checkpointRevision: replaced.checkpoint.revision,
    })).status, 200);
    assert.equal((await f.request("member", "/api/coach/save", "POST", {
      id: replaced.focus.id, version: replaced.focus.version, draft,
      checkpoint: replaced.checkpoint,
    })).status, 409);
    const intact = await (await f.request("member", path)).json();
    assert.deepEqual(intact.focus, replaced.focus);
    assert.equal(intact.checkpoint, null);
  } finally {
    await f.close();
  }
});
test("the coach feature decides who is offered coaching and who may reach the model", async () => {
  const { resolveFeatureConfig } = await import("./features.js");
  let calls = 0;
  const coach = { suggest: async () => { calls += 1; throw new Error("The model is not reached in this test."); } } as unknown as import("./coach-provider.js").CoachProvider;
  const preview = resolveFeatureConfig({ LANTERN_FEATURES: "coach=preview", LANTERN_PREVIEW_EMAILS: "member@example.test" }, "production");
  const logged: string[] = [];
  const f = await coachingFixture(coach, preview, {logging:{async emit(name){logged.push(name);}}});
  try {
    const available = async (role: string) => (await (await f.request(role, "/api/session")).json()).coachAvailable;
    assert.equal(await available("member"), true);
    assert.equal(await available("peer"), false);
    assert.equal(await available("anonymous"), false);
    // The previewing member passes the gate and reaches input validation; a member outside the preview is refused.
    assert.equal((await f.request("member", "/api/coach/suggest", "POST", {})).status, 400);
    const refused = await f.request("peer", "/api/coach/suggest", "POST", {});
    assert.equal(refused.status, 503);
    assert.match((await refused.json()).error, /Coaching is unavailable/);
    assert.deepEqual(logged, []);
    assert.equal(calls, 0);
    // Review, notes and manual saves do not depend on the coach.
    assert.equal((await f.request("peer", "/api/coach/focuses")).status, 200);
  } finally {
    await f.close();
  }
  for (const features of [resolveFeatureConfig({ LANTERN_FEATURES: "coach=off" }, "stage"), undefined]) {
    const hidden = await coachingFixture(coach, features, { defaultFeatures: false });
    try {
      assert.equal((await (await hidden.request("member", "/api/session")).json()).coachAvailable, false);
      assert.equal((await hidden.request("member", "/api/coach/suggest", "POST", {})).status, 503);
    } finally {
      await hidden.close();
    }
  }
});

test('review records and lists identify the server-resolved owner even when member names match', async () => {
  const f=await coachingFixture();
  try {
    await f.admin.query("UPDATE users SET name='Same name' WHERE id=ANY($1::uuid[])",[[f.ids.member,f.ids.lead]]);
    for(const owner of ['member','lead'] as const) {
      const created=await f.request(owner,'/api/focuses','POST',draft);
      assert.equal(created.status,201);
      const focus=await created.json(),path=`/api/coach/focuses/${focus.id}`;
      const requested=await f.request(owner,path+'/request','POST',{version:1});
      assert.equal(requested.status,200);
      assert.equal((await requested.json()).memberId,f.ids[owner]);
      for(const actor of [owner,'lead']) {
        const record=await f.request(actor,path+`?memberId=${f.ids.peer}`);
        assert.equal(record.status,200);
        const data=await record.json();
        assert.equal(data.memberName,'Same name');
        assert.equal(data.memberId,f.ids[owner]);
      }
      const ownList=await (await f.request(owner,'/api/coach/focuses')).json();
      assert.equal(ownList.find((record:any)=>record.focus.id===focus.id).memberId,f.ids[owner]);
      assert.equal((await f.request('peer',path)).status,404);
      assert.equal((await f.request('outsider',path)).status,404);
    }
    const leadList=await (await f.request('lead','/api/coach/focuses?view=lead')).json();
    assert.deepEqual(leadList.map((record:any)=>record.memberId).sort(),[f.ids.lead,f.ids.member].sort());
  } finally {await f.close();}
});

test("mixed focus replacements retain dates by source position and update coaching progress atomically", async () => {
  const f = await coachingFixture();
  try {
    const save = (body: unknown) => f.request("member", "/api/coach/save", "POST", body);
    const created = await (await save({ draft, checkpoint })).json();
    const path = "/api/focuses/" + created.focus.id;
    const record = async () => (await f.request("member", "/api/coach/focuses/" + created.focus.id)).json();
    // This document predates duplicate-wording validation.
    const historical = { ...created.focus.sections[0], goals: [checkpoint.goal, "Same wording", "Same wording"],
      goalTargetDates: [{ goal: 1, targetDate: draft.start }, { goal: 2, targetDate: draft.end }] };
    await f.admin.query("UPDATE position_focuses SET version=3, sections=$2 WHERE id=$1",
      [created.focus.id, JSON.stringify([historical])]);
    const before = await record();
    assert.deepEqual(before.checkpoint, created.checkpoint);
    const plain = { ...draft, sections: [{ ...draft.sections[0], goals: [checkpoint.goal, "Same wording", "Same wording"] }] };
    const put = (version: number, replacement: object) => f.request("member", path, "PUT", { version, ...replacement });
    const title = await put(3, { ...plain, title: "Title only" });
    assert.equal(title.status, 200);
    assert.deepEqual((await title.json()).sections, before.focus.sections);
    const unchanged = await record();
    const edited = { ...plain, sections: [{ ...plain.sections[0], goals: ["Same wording", "Edited"] }] };
    const coachReplace = (replacement: object) => save({ id: created.focus.id, version: 4, draft: replacement, checkpoint: created.checkpoint });
    assert.equal((await coachReplace(edited)).status, 409);
    const moves = [{ from: [0, 2], to: [0, 0] }, { from: [0, 1], to: [0, 1] }];
    for (const targetMoves of [moves.slice(0, 1), [moves[0], moves[0]], [moves[0], { from: [0, 1], to: [0, 0] }],
      [moves[0], { from: [0, 0], to: [0, 1] }], [moves[0], { from: [0, 1], to: [1, 0] }]]) {
      assert.equal((await coachReplace({ ...edited, targetMoves })).status, 400);
    }
    assert.deepEqual(await record(), unchanged);
    const saved = await coachReplace({ ...edited, targetMoves: moves });
    assert.equal(saved.status, 200);
    const moved = await record();
    assert.equal(moved.checkpoint.sourceVersion, 5);
    assert.deepEqual(moved.focus.sections[0].goalTargetDates, [
      { goal: 0, targetDate: draft.end }, { goal: 1, targetDate: draft.start },
    ]);
    const shortened = await put(5, { ...edited, end: `${fixtureYear}-12-30`, sections: moved.focus.sections });
    assert.equal(shortened.status, 200);
    assert.deepEqual((await shortened.json()).sections, moved.focus.sections);
    const forged = [{ ...moved.focus.sections[0], goalTargetDates: [{ goal: 0, targetDate: draft.start }] }];
    assert.equal((await put(6, { ...edited, sections: forged })).status, 400);
    assert.equal((await save({ draft: { ...edited, sections: forged }, checkpoint })).status, 400);
    assert.equal((await f.request("member", "/api/focuses", "POST", { ...edited, sections: forged })).status, 400);
    const divided = await put(6, { ...edited, sections: [
      { ...edited.sections[0], goals: ["Same wording"] },
      { ...edited.sections[0], goals: ["Edited"] },
    ], targetMoves: [{ from: [0, 0], to: [0, 0] }, { from: [0, 1], to: [1, 0] }] });
    assert.equal(divided.status, 200);
    const removed = await put(7, { ...edited, sections: [{ ...edited.sections[0], goals: ["Edited"] }], targetMoves: [
      { from: [0, 0], to: null }, { from: [1, 0], to: [0, 0] },
    ] });
    assert.equal(removed.status, 200);
    const afterRemoval = await record();
    assert.deepEqual(afterRemoval.focus.sections[0].goalTargetDates, [{ goal: 0, targetDate: draft.start }]);
    const renamed = await save({ id: created.focus.id, version: 8, draft: {
      ...edited, title: "Coach title only", sections: [{ ...edited.sections[0], goals: ["Edited"] }],
    }, checkpoint: afterRemoval.checkpoint });
    assert.equal(renamed.status, 200);
    assert.deepEqual((await record()).focus.sections, afterRemoval.focus.sections);
  } finally { await f.close(); }
});

test("dated commands enforce ownership, version, local day and confirmed status", async () => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({LANTERN_FEATURES:"smart-goal-target-date=on,coach-redesign=off"}, "local"), { now: () => new Date("2026-10-01T12:00:00Z") });
  try {
    const create = async () => historicalFocus(f);
    const focus = await create();
    const path = "/api/focuses/" + focus.id;
    const goals = path + "/sections/0/goals";
    const input = { version: 1, text: "Same wording", targetDate: draft.start, timeZone:"UTC" };
    const write = (body: unknown, actor = "member", url = goals, method = "POST") => f.request(actor, url, method, body);
    for (const [role, status] of [["signed-out", 401], ["peer", 404], ["lead", 404], ["outsider", 404]] as const)
      assert.equal((await write(input, role)).status, status);
    assert.equal((await fetch(f.origin + goals, { method: "POST", headers: {
      Origin: "https://foreign.example", Cookie: "lantern-session=member", "Content-Type": "application/json",
    }, body: JSON.stringify(input) })).status, 403);
    for (const body of [{ ...input, start: draft.start }, { ...input, departmentId: f.ids.member },
      { ...input, version: 0 }, { ...input, text: " " }, { ...input, text: "a".repeat(10001) },
      { ...input, targetDate: "2026-09-30" },
      { ...input, targetDate: "2027-02-29" }, { ...input, targetDate: draft.start + "\n" }])
      assert.equal((await write(body)).status, 400);
    for (const section of ["1", "-1", "0.1", "none"])
      assert.equal((await write(input, "member", path + "/sections/" + section + "/goals")).status, 400);
    assert.deepEqual(await (await f.request("member", path)).json(), focus);
    const adds = await Promise.all([write(input), write(input)]);
    assert.deepEqual(adds.map(r => r.status).sort(), [201, 409]);
    const patch = (body: object) => write(body, "member", goals + "/1", "PATCH");
    for (const body of [{ version: 2 }, { version: 2, targetDate: "" }])
      assert.equal((await patch(body)).status, 400);
    assert.equal((await write({ version: 2, text: "Legacy" }, "member", goals + "/0", "PATCH")).status, 400);
    const edits = await Promise.all([patch({ version: 2, text: "By another day" }), patch({ version: 2, text: "By another day" })]);
    assert.deepEqual(edits.map(r => r.status).sort(), [200, 409]);
    const recordPath = "/api/coach/focuses/" + focus.id;
    const review = (version: number) => f.request("member", recordPath + "/request", "POST", { version });
    const confirm = (version: number) => f.request("lead", recordPath + "/confirm", "POST", { version });
    assert.equal((await review(3)).status, 200);
    const afterFocus = `${fixtureYear + 1}-01-01`;
    const changed = await patch({ version: 3, targetDate: afterFocus });
    assert.equal(changed.status, 200);
    const record = await (await f.request("lead", recordPath)).json();
    assert.equal(record.requests[0].document.sections[0].goalTargetDates[0].targetDate, draft.start);
    assert.equal(record.focus.sections[0].goalTargetDates[0].targetDate, afterFocus);
    assert.deepEqual(record.focus.sections[0].goals, [checkpoint.goal, "By another day"]);
    assert.equal((await confirm(4)).status, 409);
    assert.equal((await review(4)).status, 200);
    const race = await Promise.all([confirm(4), patch({ version: 4, targetDate: draft.start, timeZone:"UTC" })]);
    assert.deepEqual(race.map(r => r.status).sort(), [200, 409]);
    if (race[1].status === 200) {
      assert.equal((await review(5)).status, 200);
      assert.equal((await confirm(5)).status, 200);
    }
    const frozen = await (await f.request("member", path)).json();
    assert.equal((await patch({ version: frozen.version, text: "Late edit" })).status, 409);
    assert.deepEqual(await (await f.request("member", path)).json(), frozen);
    const full = await historicalFocus(f, {
      ...draft, sections: [{ ...draft.sections[0]!, goals: Array.from({ length: 100 }, (_, i) => `Existing goal ${i + 1}`) }],
    });
    assert.equal(full.sections[0].goals.length, 100);
    assert.equal((await write(input, "member", "/api/focuses/" + full.id + "/sections/0/goals")).status, 400);
    assert.deepEqual(await (await f.request("member", "/api/focuses/" + full.id)).json(), full);
    const second = await create();
    const secondPath = "/api/focuses/" + second.id;
    const periodRace = await Promise.all([
      write(input, "member", secondPath + "/sections/0/goals"),
      f.request("member", secondPath, "PUT", { ...draft, start: "2026-10-02", version: 1 }),
    ]);
    assert.ok(periodRace[0].status === 201 && periodRace[1].status === 409 ||
      periodRace[0].status === 409 && periodRace[1].status === 200);
    const winner = await (await f.request("member", secondPath)).json();
    assert.equal(winner.version, 2);
    assert.equal(winner.start, periodRace[0].status === 201 ? draft.start : "2026-10-02");
    assert.equal(winner.sections[0].goals.length, periodRace[0].status === 201 ? 2 : 1);
    await f.admin.query("UPDATE memberships SET deleted_at=now() WHERE user_id=$1", [f.ids.member]);
    assert.equal((await write(input)).status, 403);
  } finally { await f.close(); }
});

test("date writes follow preview membership while existing data survives flag changes", async () => {
  const { resolveFeatureConfig } = await import("./features.js");
  const config = resolveFeatureConfig({
    LANTERN_FEATURES: "smart-goal-target-date=preview", LANTERN_PREVIEW_EMAILS: "member@example.test",
  }, "production");
  const states = new Map(config.states);
  const f = await coachingFixture(undefined, { ...config, states });
  try {
    const focus = await historicalFocus(f);
    const path = "/api/focuses/" + focus.id;
    const goals = path + "/sections/0/goals";
    const body = { version: 1, text: "Preview goal", targetDate: draft.end };
    assert.equal((await f.request("member", goals, "POST", body)).status, 201);
    for (const [actor, expected] of [["member", true], ["peer", false]] as const) {
      const session = await (await f.request(actor, "/api/session")).json();
      assert.equal(session.features.includes("smart-goal-target-date"), expected);
    }
    const peer = await (await f.request("peer", "/api/focuses", "POST", draft)).json();
    assert.equal((await f.request("peer", "/api/focuses/" + peer.id + "/sections/0/goals", "POST", body)).status, 404);
    states.set("smart-goal-target-date", "off");
    assert.equal((await f.request("member", goals, "POST", { ...body, version: 2 })).status, 404);
    assert.equal((await f.request("member", goals + "/1", "PATCH", { version: 2, text: "New" })).status, 404);
    const reread = await (await f.request("member", path)).json();
    assert.deepEqual(reread.sections[0].goalTargetDates, [{ goal: 1, targetDate: draft.end }]);
    const replaced = await f.request("member", path, "PUT", { ...draft, title: "While off", version: 2,
      sections: [{ ...draft.sections[0], goals: [checkpoint.goal, body.text] }],
    });
    assert.equal(replaced.status, 200);
    assert.deepEqual((await replaced.json()).sections, reread.sections);
  } finally { await f.close(); }
});

test("dated goal writes retain archived initiative snapshots and refresh active snapshots", async () => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({LANTERN_FEATURES:"smart-goal-target-date=on"},"local"));
  try {
    const directionPath = "/api/department/direction";
    const configured = await f.request("lead", directionPath, "PUT", {
      version: 0, mission: "Support reliability", initiatives: [
        { name: "Historical", archived: false }, { name: "Active", archived: false },
      ],
    });
    assert.equal(configured.status, 200);
    const direction = await configured.json();
    const [historical, active] = direction.initiatives;
    const created = await f.request("member", "/api/focuses", "POST", { ...draft,
      goalDateChanges: [{section:0,goal:0,targetDate:null}],
      sections: [{ ...draft.sections[0], alignment: { initiatives: [{ id: historical.id }, { id: active.id }], other: false } }],
    });
    assert.equal(created.status, 201);
    const focus = await created.json();
    const renamed = await f.request("lead", directionPath, "PUT", {
      ...direction, initiatives: [{ ...historical, archived: true, name: "Archived" }, { ...active, name: "Active renamed" }],
    });
    assert.equal(renamed.status, 200);
    const path = "/api/focuses/" + focus.id;
    const added = await f.request("member", path + "/sections/0/goals", "POST", { version: 1, text: "Review deployment", targetDate: draft.end });
    assert.equal(added.status, 201);
    const reopened = await (await f.request("member", path)).json();
    assert.deepEqual(reopened.sections[0].alignment.initiatives, [
      { id: historical.id, name: "Historical" }, { id: active.id, name: "Active renamed" },
    ]);
  } finally { await f.close(); }
});
