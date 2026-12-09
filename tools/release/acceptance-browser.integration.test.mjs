import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import express from 'express';
import { privilegeFixture } from '../../server/privilege-test-support.ts';
import { createCoachProvider } from '../../dist/server/coach-provider.js';
import { createApp } from '../../dist/server/app.js';
import { resolveFeatureConfig } from '../../dist/server/features.js';
import { migrate } from '../../dist/server/schema.js';
import { runAcceptanceBrowser } from './acceptance-browser.mjs';
import { withAcceptanceFixture } from './acceptance-fixture.mjs';

async function fixture(work, { rejectFocusSave = false, rejectImageSave = false, allowUnrequestedConfirmation = false, rejectSelfReview = false, beforeNoteSave, directionDelay = 0, focusDefaults = true, targetDates = false, dropTargetDate, coach, coachingFlags = '' } = {}) {
  const database = await privilegeFixture();
  const server = createServer();
  try {
    await migrate(database.migration, database.roles);
    let sessions, actors;
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const app = express();
    if (allowUnrequestedConfirmation) {
      app.post('/api/department/members/:memberId/focuses/:id/confirm', (request, response, next) => {
        if (request.params.memberId === actors.member.userId && request.headers.cookie === `lantern-session=${sessions.lead}`)
          response.status(200).json({ status: 'confirmed' });
        else next();
      });
    }
    if (rejectSelfReview) {
      app.post('/api/coach/focuses/:id/request', (request, response, next) => {
        if (request.headers.cookie === `lantern-session=${sessions.lead}`)
          response.status(503).json({ error: 'Synthetic self-review failure' });
        else next();
      });
    }
    if (beforeNoteSave) {
      app.post('/api/coach/focuses/:id/notes', async (_request, _response, next) => {
        await beforeNoteSave();
        next();
      });
    }
    if (directionDelay) app.get('/api/department/direction', async (_request, _response, next) => {
      await new Promise(resolve => setTimeout(resolve, directionDelay));
      next();
    });
    if (dropTargetDate) {
      app.get('/api/focuses/:id', (_request, response, next) => {
        const send = response.json.bind(response);
        response.json = focus => {
          for (const section of focus.sections ?? []) {
            if (section.goalTargetDates?.length) {
              dropTargetDate();
              delete section.goalTargetDates;
            }
          }
          return send(focus);
        };
        next();
      });
    }
    if (rejectFocusSave) {
      app.post(['/api/focuses', '/api/focuses/start'], (_request, response) => response.status(503).json({ error: `Private diagnostic ${sessions.member}` }));
    }
    if (rejectImageSave) {
      app.put('/api/department/direction', express.json(), (request, response, next) => {
        if (request.body.missionImage?.startsWith('data:')) response.status(503).json({ error: 'Synthetic image persistence failure' });
        else next();
      });
    }
    const flags = [coachingFlags, `focus-draft-defaults=${focusDefaults ? 'on' : 'off'}`, `smart-goal-target-date=${targetDates ? 'on' : 'off'}`].filter(Boolean);
    const features = resolveFeatureConfig({ LANTERN_FEATURES: flags.join(',') }, 'stage');
    app.use(createApp(database.runtime, { origin, coach, features }));
    app.use(express.static('dist/client'));
    server.on('request', app);
    await withAcceptanceFixture(database.migration, async fixture => {
      sessions = fixture.sessions;
      actors = fixture.actors;
      await work({ origin, ...fixture });
    });
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await database.close();
  }
}

test('deployed acceptance exercises built browser assets, persisted workflows and authorization through real PostgreSQL', { timeout: 120000 }, async () => {
  await fixture(async input => {
    const checks = await runAcceptanceBrowser(input);
    assert.deepEqual(checks, [
      'authenticated-identities',
      'department-direction',
      'mission-image',
      'focus-authoring-persistence',
      'authorization-isolation',
      'stale-and-forged-writes',
      'review-requests-and-notes', 'lead-confirmation-lock', 'coaching-disabled-manual',
      'account-and-guide',
      'browser-errors',
      'session-revocation',
    ]);
    for (const token of Object.values(input.sessions)) {
      const response = await fetch(input.origin + '/api/focuses', { headers: { Cookie: `lantern-session=${token}` } });
      assert.equal(response.status, 401, 'Each supplied session must be revoked after acceptance.');
      assert.ok(!JSON.stringify(checks).includes(token));
    }
  });
});

test('deployed acceptance waits for the posted lead reply when saving a review note is slow', { timeout: 120000 }, async () => {
  let delayedSaves = 0;
  await fixture(async input => {
    const checks = await runAcceptanceBrowser(input);
    assert.ok(checks.includes('review-requests-and-notes'));
    assert.equal(delayedSaves, 1);
  }, {
    async beforeNoteSave() {
      delayedSaves++;
      await new Promise(resolve => setTimeout(resolve, 750));
    },
  });
});

test('deployed acceptance rejects a persisted goal whose response loses only the selected date', { timeout: 120000 }, async () => {
  let dropped = false;
  await fixture(async input => {
    await assert.rejects(runAcceptanceBrowser(input), { message: 'Staging acceptance failed [focus-authoring-persistence].' });
    assert.ok(dropped, 'The saved goal had a target date before fault injection.');
  }, { targetDates: true, dropTargetDate: () => { dropped = true; } });
});

test('deployed acceptance rejects a confirmation route that allows a focus without a review request', { timeout: 120000 }, async () => {
  await fixture(async input => {
    await assert.rejects(runAcceptanceBrowser(input), { message: 'Staging acceptance failed [review-requests-and-notes].' });
    for (const token of Object.values(input.sessions)) {
      const response = await fetch(input.origin + '/api/focuses', { headers: { Cookie: `lantern-session=${token}` } });
      assert.equal(response.status, 401, 'Sessions are revoked after detecting an unrequested confirmation.');
    }
  }, { allowUnrequestedConfirmation: true });
});

test('deployed acceptance requires the career lead self-review journey to work', { timeout: 120000 }, async () => {
  await fixture(async input => {
    await assert.rejects(runAcceptanceBrowser(input), { message: 'Staging acceptance failed [lead-confirmation-lock].' });
  }, { rejectSelfReview: true });
});

test('a deployed mission image persistence failure blocks acceptance', { timeout: 60000 }, async () => {
  await fixture(async input => {
    await assert.rejects(runAcceptanceBrowser(input), { message: 'Staging acceptance failed [mission-image].' });
  }, { rejectImageSave: true });
});

test('a failed deployed focus save blocks acceptance, hides private diagnostics and revokes sessions', { timeout: 60000 }, async () => {
  await fixture(async input => {
    await assert.rejects(runAcceptanceBrowser(input), error => {
      assert.equal(error.message, 'Staging acceptance failed [focus-authoring-persistence].');
      assert.equal(error.cause, undefined);
      for (const token of Object.values(input.sessions)) assert.ok(!String(error.stack).includes(token));
      return true;
    });
    for (const token of Object.values(input.sessions)) {
      const response = await fetch(input.origin + '/api/focuses', { headers: { Cookie: `lantern-session=${token}` } });
      assert.equal(response.status, 401, 'A failed journey must revoke every supplied session.');
    }
  }, { rejectFocusSave: true });
});

// Hosted latency must not make the runner submit an objective before its
// initiative choices have loaded through the real application boundary.
test('deployed acceptance uses the manual creation dialog with focus defaults off and waits for delayed initiatives', { timeout: 120000 }, async () => {
  await fixture(async input => {
    const checks = await runAcceptanceBrowser(input);
    assert.ok(checks.includes('focus-authoring-persistence'));
  }, { directionDelay: 750, targetDates: true, focusDefaults: false });
});

async function withProvider(work, { primaryFails = false, bothFail = false, budgetProbe = false, clarificationQuestions = 1, noIdeas = false, concernWithOutput = false, duplicateActions = false } = {}) {
  const calls = [];
  const upstream = createServer(async (request, response) => {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    const { stage, context } = JSON.parse(body.messages.at(-1).content);
    calls.push({ path: request.url, stage, context });
    if (bothFail || (primaryFails && request.url === '/primary/v1/messages')) {
      response.writeHead(503).end('{}'); return;
    }
    const base = noIdeas && stage === 'actions' ? { concern: 'Describe an action within your control.' }
      : budgetProbe && stage === 'actions' && calls.filter(c => c.stage === 'actions').length === 1
      ? { concern: 'Choose an action within your control.' }
      : budgetProbe && stage === 'goal' ? { question: 'What evidence will you record?', ready: false }
      : stage === 'clarify' && context.answers.length < clarificationQuestions
      ? { ready: false, question: 'Who benefits from this work?', options: ['Engineers'] }
      : stage === 'objective' || stage === 'clarify'
        ? { objective: 'Help engineers diagnose build failures', title: 'Synthetic diagnostics', initiativeIds: [] }
        : stage === 'actions'
          ? { actions: ['Review three failed builds', duplicateActions ? 'Review three failed builds' : 'Try clearer diagnostic messages'], suggestedDate: '2026-11-30' }
          : stage === 'review' ? { assessment: {
              purpose: { status: 'met', note: 'The contribution is clear.' },
              people: { status: 'met', note: 'Engineers benefit.' },
              alignment: { status: 'met', note: 'The work supports the mission.' },
            } }
          : { goal: 'Review three failed builds by the selected date and record diagnostic steps.' };
    // The coach often adds feedback alongside goal ideas or goal wording.
    const value = concernWithOutput && (stage === 'actions' || stage === 'goal') ? { ...base, concern: 'Check that this is within your control.' } : base;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(request.url.startsWith('/primary')
      ? { content: [{ type: 'text', text: JSON.stringify(value) }] }
      : { choices: [{ message: { content: JSON.stringify(value) }, finish_reason: 'stop' }] }));
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${upstream.address().port}`;
  try {
    await work(createCoachProvider({
      primary: { url: origin + '/primary', key: 'synthetic-primary', model: 'coding' },
      fallback: { url: origin + '/fallback', key: 'synthetic-fallback', model: 'gemini' },
      timeoutMs: 1000, cooldownMs: 60000,
    }, () => {}), calls);
  } finally {
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
  }
}

for (const [mode, coachingFlags] of [
  ['legacy', 'coach-redesign=off,objective-ideas=off'],
  ['legacy with objective suggestions', 'coach-redesign=off,objective-ideas=on'],
  ['redesigned', 'coach-redesign=on,objective-ideas=off'],
]) for (const primaryFails of [false, true]) {
  test(`deployed coaching journey saves and submits generated work (${primaryFails ? 'fallback' : 'primary'}, ${mode})`, { timeout: 120000 }, async () => {
    await withProvider(async (coach, calls) => {
      await fixture(async input => {
        const checks = await runAcceptanceBrowser(input);
        assert.ok(checks.includes('coaching-enabled-journey'));
        assert.ok(!checks.includes('coaching-disabled-manual'));
        assert.ok(calls.some(call => call.stage === 'goal'));
        const reviews = calls.map((call, index) => call.stage === 'review' ? index : -1).filter(index => index >= 0);
        if (mode === 'redesigned') {
          assert.ok(reviews.length > 0, 'The missing assessment is requested automatically.');
          assert.ok(reviews.every(index => index < calls.findIndex(call => call.stage === 'actions')), 'The final check makes no model call.');
        } else assert.equal(reviews.length, 0);
        assert.equal(calls.some(call => call.path.startsWith('/fallback')), primaryFails);
      }, { coach, coachingFlags });
    }, { primaryFails });
  });
}

test('turning coaching off with a configured provider submits a manual draft without inference', { timeout: 120000 }, async () => {
  await withProvider(async (coach, calls) => {
    await fixture(async input => {
      const checks = await runAcceptanceBrowser(input);
      assert.ok(checks.includes('coaching-disabled-manual'));
      assert.equal(calls.length, 0);
    }, { coach, coachingFlags: 'coach=off' });
  });
});

test('a provider outage blocks enabled coaching acceptance and revokes synthetic sessions', { timeout: 120000 }, async () => {
  await withProvider(async coach => {
    await fixture(async input => {
      await assert.rejects(runAcceptanceBrowser(input), { message: 'Staging acceptance failed [coaching-enabled-journey].' });
      for (const token of Object.values(input.sessions)) {
        const response = await fetch(input.origin + '/api/focuses', { headers: { Cookie: `lantern-session=${token}` } });
        assert.equal(response.status, 401);
      }
    }, { coach });
  }, { bothFail: true });
});


test('when the redesigned coach gives only feedback at the goal step, the journey writes the goal itself, within the ten-request cap', { timeout: 120000 }, async () => {
  await withProvider(async (coach, calls) => {
    await fixture(async input => {
      // Model quality must not block delivery: a member can switch to Write myself and keep the planned goal.
      const checks = await runAcceptanceBrowser(input);
      assert.ok(checks.includes('coaching-enabled-journey'));
      // The server shows a second goal question as feedback, so the runner's cap is not reached.
      assert.ok(calls.filter(call => call.stage !== 'review').length <= 10);
      assert.equal(calls.filter(call => call.stage === 'goal').length, 2);
      assert.equal(calls.filter(call => call.stage === 'actions').length, 2);
    }, { coach, coachingFlags: 'objective-ideas=off' });
  }, { budgetProbe: true });
});


test("deployed redesigned coaching drafts from the member's answers if clarification continues", { timeout: 120000 }, async () => {
  await withProvider(async (coach, calls) => {
    await fixture(async input => {
      const checks = await runAcceptanceBrowser(input);
      assert.ok(checks.includes('coaching-enabled-journey'));
      assert.equal(calls.filter(call => call.stage === 'clarify').length, 2);
      // After one answer the coach drafts from it instead of asking again.
      assert.equal(calls.filter(call => call.stage === 'objective').length, 1);
      assert.equal(calls.filter(call => call.stage !== 'review').length, 5);
      assert.equal(calls.filter(call => call.stage === 'review').length, 1);
    }, { coach, coachingFlags: 'objective-ideas=off' });
  }, { clarificationQuestions: 4 });
});

for (const coachingFlags of ['objective-ideas=off', 'objective-ideas=on']) {
  test(`when the redesigned coach offers no goal ideas after asking twice, the journey writes the goal itself (${coachingFlags})`, { timeout: 120000 }, async () => {
    await withProvider(async (coach, calls) => {
      await fixture(async input => {
        const checks = await runAcceptanceBrowser(input);
        assert.ok(checks.includes('coaching-enabled-journey'));
        // Two browser requests; the server asks once more whenever ideas come back empty.
        assert.equal(calls.filter(call => call.stage === 'actions').length, 4);
        assert.equal(calls.filter(call => call.stage === 'goal').length, 0);
      }, { coach, coachingFlags });
    }, { noIdeas: true });
  });
}

test('goal ideas and goal wording shown with coach feedback are used as normal', { timeout: 120000 }, async () => {
  await withProvider(async (coach, calls) => {
    await fixture(async input => {
      const checks = await runAcceptanceBrowser(input);
      assert.ok(checks.includes('coaching-enabled-journey'));
      assert.equal(calls.filter(call => call.stage === 'actions').length, 1);
      assert.equal(calls.filter(call => call.stage === 'goal').length, 1);
    }, { coach, coachingFlags: 'objective-ideas=off' });
  }, { concernWithOutput: true });
});

test('staging defaults submit a suggested action with the member-edited date through the objective ideas flow', { timeout: 120000 }, async () => {
  await withProvider(async (coach, calls) => {
    await fixture(async input => {
      const session = await fetch(input.origin + '/api/session', { headers: { Cookie: `lantern-session=${input.sessions.peer}` } });
      assert.equal(session.status, 200);
      const { features } = await session.json();
      assert.ok(features.includes('coach-redesign') && features.includes('objective-ideas'));
      const checks = await runAcceptanceBrowser(input);
      assert.ok(checks.includes('coaching-enabled-journey'));
      const goals = calls.filter(call => call.stage === 'goal');
      assert.equal(goals.length, 1);
      assert.equal(goals[0].context.action, 'Review three failed builds');
      assert.ok(goals[0].context.date > goals[0].context.start && goals[0].context.date < goals[0].context.end);
    }, { coach, targetDates: true });
  }, { concernWithOutput: true, duplicateActions: true });
});
