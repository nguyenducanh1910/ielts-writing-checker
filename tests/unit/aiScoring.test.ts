import { describe, expect, it } from 'vitest';
import {
  backupAis,
  JOBS_PER_RUN,
  runAiJobs,
  scoreWithBackups,
} from '../../apps-script/src/aiScoring';
import { createCtx } from '../../apps-script/src/context';
import type { HttpRequest } from '../../apps-script/src/services';
import {
  adjustmentText,
  buildGeminiReconcilePrompt,
  calibrateScores,
  geminiReconcileText,
  selectSamples,
} from '../../shared/aiScoring';
import { createTestApp } from '../helpers';

const BODY =
  'Nowadays many people thinks that technology is good. In my opinion the society benefit from it. ' +
  'word '.repeat(240);
const KEY = 'AIzaTestKey_0123456789abcdef';

function result(scores: Record<string, number>, comment = 'g') {
  return {
    scores,
    feedback: { task: 'a', coherence: 'b', lexical: 'c', grammar: 'd' },
    general_comment: comment,
    suggested_topic: 'Technology',
    errors: [
      {
        excerpt: 'people thinks',
        category: 'Subject-verb agreement',
        correction: 'people think',
        note: '',
      },
    ],
  };
}

function gemini(json: unknown, status = 200) {
  return {
    status,
    text: JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(json) }] } }],
      usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 },
    }),
  };
}

const turns = (r: HttpRequest) => (JSON.parse(r.body).contents as unknown[]).length;

function prepare() {
  const app = createTestApp();
  const config = app.call('config.get');
  const topic = config.topics.find((t: any) => t.label === 'Technology').id;
  const student = app.login('demo.binh@example.com');
  const admin = app.login('admin@example.com');
  const draft = {
    taskType: 'task2',
    topicId: topic,
    essayType: 'discussion',
    prompt: 'Discuss.',
    body: BODY,
  };
  const d = app.call('essays.saveDraft', draft, student);
  app.call('essays.submit', { id: d.id, ...draft }, student);
  const essayId = d.id as string;
  const pasteClaude = () =>
    app.call(
      'admin.saveClaudeDraft',
      {
        essayId,
        rawText: JSON.stringify(
          result({ task: 6, coherence: 6, lexical: 6, grammar: 5.5 }, 'claude'),
        ),
      },
      admin,
    );
  app.svc.http.handler = (r) =>
    turns(r) === 1
      ? gemini(result({ task: 7, coherence: 6.5, lexical: 7, grammar: 6.5 }, 'gemini'))
      : gemini({
          notes: '1. Lệch Lexical. 2. Không. 3. Lexical 6.5.',
          result: result({ task: 6.5, coherence: 6, lexical: 6.5, grammar: 6 }, 'reconciled'),
        });
  return { app, admin, essayId, topic, pasteClaude };
}

describe('automatic scoring (free: pasted Claude draft + Gemini)', () => {
  it('asks Gemini to resend when its first reply is cut off, then scores normally', () => {
    const { app, admin, essayId, pasteClaude } = prepare();
    app.call('admin.ai.saveSettings', { geminiKey: KEY }, admin);
    pasteClaude();
    const good = app.svc.http.handler;
    let calls = 0;
    app.svc.http.handler = (r) => {
      calls++;
      if (calls === 1) {
        const cut = JSON.stringify(result({ task: 7, coherence: 7, lexical: 7, grammar: 7 })).slice(
          0,
          60,
        );
        return {
          status: 200,
          text: JSON.stringify({ candidates: [{ content: { parts: [{ text: cut }] } }] }),
        };
      }
      // the resend request has 3 turns, like the reconcile one: answer with a valid draft first
      if (calls === 2)
        return gemini(result({ task: 7, coherence: 6.5, lexical: 7, grammar: 6.5 }, 'gemini'));
      return good(r);
    };
    const res = app.call('admin.ai.score', { essayId }, admin);
    expect(res.gemini).toMatchObject({ overall: 7 });
    expect(res.reconciled.generalComment).toBe('reconciled');
  });

  it('backup AIs score in turn when Gemini is overloaded (Groq, Cohere…), and say so', () => {
    const { app, admin, essayId } = prepare();
    // Keys and models are saved from Settings and never shown again
    const s = app.call(
      'admin.ai.saveSettings',
      {
        geminiKey: KEY,
        key_groq: 'gsk_0123456789abcdefgh',
        key_cohere: 'cohere_key_0123456789ab',
      },
      admin,
    );
    expect(s.backups.map((b: any) => [b.id, b.hasKey])).toEqual([
      ['groq', true],
      ['cohere', true],
      ['openrouter', false],
      ['cerebras', false],
    ]);
    expect(JSON.stringify(s)).not.toContain('cohere_key_0123456789ab');
    const asked: string[] = [];
    const openAi = (json: unknown) => ({
      status: 200,
      text: JSON.stringify({
        choices: [{ message: { content: JSON.stringify(json) } }],
        usage: { prompt_tokens: 900, completion_tokens: 300 },
      }),
    });
    app.svc.http.handler = (r) => {
      const host = new URL(r.url).host;
      asked.push(host);
      if (host.includes('googleapis'))
        return { status: 503, text: '{"error":{"message":"high demand"}}' };
      if (host.includes('groq')) return { status: 429, text: '{"error":{"message":"rate"}}' };
      // Cohere: a cut reply first, then the resent JSON
      const body = JSON.parse(r.body);
      expect(body.response_format).toEqual({ type: 'json_object' });
      expect(r.headers.Authorization).toBe('Bearer cohere_key_0123456789ab');
      return body.messages.length > 2
        ? openAi(result({ task: 6, coherence: 6, lexical: 6.5, grammar: 6 }, 'cohere'))
        : {
            status: 200,
            text: JSON.stringify({ choices: [{ message: { content: '{"scores": {' } }] }),
          };
    };
    const res = app.call('admin.ai.score', { essayId }, admin);
    expect(asked.some((h) => h.includes('groq'))).toBe(true);
    expect(res.aiDraft.generalComment).toBe('cohere');
    expect(res.gemini.model).toBe('Cohere · command-a-03-2025');
    expect(res.warnings.join(' ')).toMatch(/AI dự phòng Cohere/);
    // Not counted as Gemini's own score (bias statistics), job step names the backup
    const job = app.db().findOne('AiJobs', (j) => j.essay_id === essayId && j.status === 'done');
    expect(job?.step).toBe('backup:cohere');
    // Nothing works: the error names the backups too
    app.svc.http.handler = () => ({ status: 503, text: '{"error":{"message":"down"}}' });
    const fail = app.raw('admin.ai.score', { essayId }, admin);
    expect(fail.ok).toBe(false);
    expect(JSON.stringify(fail)).toContain('AI dự phòng cũng lỗi');
    // The connection test covers the backups
    app.svc.http.handler = (r) =>
      r.url.includes('googleapis') ? gemini({ ok: true }) : openAi({ ok: true });
    const t = app.call('admin.ai.test', {}, admin);
    expect(t.backups.map((b: any) => [b.name, b.ok])).toEqual([
      ['Groq', true],
      ['Cohere', true],
    ]);
    // A model name can be changed, and cleared back to the default
    expect(
      app.call('admin.ai.saveSettings', { model_groq: 'llama-3.3-70b-versatile' }, admin).backups[0]
        .model,
    ).toBe('llama-3.3-70b-versatile');
    expect(app.call('admin.ai.saveSettings', { model_groq: '' }, admin).backups[0].model).toBe(
      'openai/gpt-oss-120b',
    );
    expect(app.call('admin.ai.saveSettings', { clear_cohere: true }, admin).backups[1].hasKey).toBe(
      false,
    );
  });

  it("an essay with a chart image goes first to Groq's image model, which gets the picture", () => {
    const { app, admin } = prepare();
    app.call(
      'admin.ai.saveSettings',
      { key_groq: 'gsk_0123456789abcdefgh', key_cohere: 'cohere_key_0123456789ab' },
      admin,
    );
    const bodies: any[] = [];
    app.svc.http.handler = (r) => {
      bodies.push({ host: new URL(r.url).host, body: JSON.parse(r.body) });
      return {
        status: 200,
        text: JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify(result({ task: 6, coherence: 6, lexical: 6, grammar: 6 })),
              },
            },
          ],
        }),
      };
    };
    const backups = backupAis(createCtx(app.svc));
    const image = { mimeType: 'image/png', base64: 'AAAA' };
    const res = scoreWithBackups(
      app.svc,
      backups,
      'sys',
      { role: 'user', text: 'Grade.', image },
      [],
    );
    expect(res?.model).toBe('qwen/qwen3.8-27b');
    expect(bodies[0].host).toBe('api.groq.com');
    expect(bodies[0].body.messages[1].content[0].image_url.url).toBe('data:image/png;base64,AAAA');
    // Without an image: Groq's usual model, text only
    bodies.length = 0;
    const plain = scoreWithBackups(
      app.svc,
      backups,
      'sys',
      { role: 'user', text: 'Grade.', image: null },
      [],
    );
    expect(plain?.model).toBe('openai/gpt-oss-120b');
    expect(typeof bodies[0].body.messages[1].content).toBe('string');
  });

  it('explains a missing UrlFetch permission instead of a generic server error', () => {
    const { app, admin } = prepare();
    app.call('admin.ai.saveSettings', { geminiKey: KEY }, admin);
    app.svc.http.handler = () => {
      throw new Error('You do not have permission to call UrlFetchApp.fetchAll.');
    };
    const r = app.call('admin.ai.test', {}, admin);
    expect(r.gemini.ok).toBe(false);
    expect(r.gemini.message).toContain('cấp quyền');
  });

  it('accepts keys with dots or pasted line breaks and names a bad key field', () => {
    const { app, admin } = prepare();
    const bad = app.raw('admin.ai.saveSettings', { geminiKey: 'short key!' }, admin);
    expect(bad).toMatchObject({ ok: false, error: { fields: { geminiKey: expect.any(String) } } });
    const s = app.call(
      'admin.ai.saveSettings',
      { geminiKey: ' AQ.Ab8RN6Kx_test-0123\n456789abcdef ' },
      admin,
    );
    expect(s).toMatchObject({ hasGeminiKey: true });
  });

  it('needs the Gemini key; scores alone without a Claude draft, reconciles with one', () => {
    const { app, admin, essayId, pasteClaude } = prepare();
    expect(app.raw('admin.ai.score', { essayId }, admin)).toMatchObject({
      ok: false,
      error: { code: 'conflict', message: expect.stringContaining('khoá Gemini') },
    });
    const s = app.call('admin.ai.saveSettings', { geminiKey: KEY }, admin);
    expect(s).toMatchObject({ hasGeminiKey: true, geminiModel: 'gemini-flash-latest' });
    expect(JSON.stringify(s)).not.toContain(KEY);
    // Without a Claude draft Gemini scores alone; its draft is what the form loads.
    const solo = app.call('admin.ai.score', { essayId }, admin);
    expect(solo.claudeDraft).toBeNull();
    expect(solo.reconciled).toBeNull();
    expect(solo.aiDraft.scores).toEqual({ task: 7, coherence: 6.5, lexical: 7, grammar: 6.5 });
    expect(app.call('admin.essay', { id: essayId }, admin).aiDraft.parsed.scores.task).toBe(7);
    app.svc.http.requests.length = 0;
    pasteClaude();
    const res = app.call('admin.ai.score', { essayId }, admin);
    expect(res.reconciled.scores).toEqual({ task: 6.5, coherence: 6, lexical: 6.5, grammar: 6 });
    expect(res.reconciled.generalComment).toBe('reconciled');
    expect(res.gemini).toMatchObject({ overall: 7, model: 'gemini-flash-latest' });
    // Gemini saw the essay first, then its own answer and the reconcile prompt with Claude's draft.
    const [first, second] = app.svc.http.requests;
    expect(first.headers['x-goog-api-key']).toBe(KEY);
    expect(first.url).toContain('gemini-flash-latest:generateContent');
    expect(turns(second)).toBe(3);
    expect(second.body).toContain('Examiner A (Claude)');
    // Stored like the manual workflow: Gemini result + reconcile notes the page can load.
    const sf = app.db().find('SourceFeedback', (x) => x.essay_id === essayId);
    const gem = app.db().findOne('FeedbackSources', (x) => x.name === 'Gemini')!;
    expect(sf.find((x) => x.source_id === gem.id)).toMatchObject({
      criterion_1: '7',
      overall: '7',
    });
    const page = app.call('admin.essay', { id: essayId }, admin);
    expect(page.reconcile.rawText).toContain('```json');
    expect(page.essay.status).not.toBe('scored'); // nothing sent to the student
  });

  it("moves Gemini's own draft by its recorded bias, keeping the raw scores", () => {
    const { app, admin, essayId } = prepare();
    app.call('admin.ai.saveSettings', { geminiKey: KEY }, admin);
    // 8 scored Task 2 essays where Gemini gave Grammar half a band more than the teacher.
    const db = app.db();
    const gem = db.findOne('FeedbackSources', (x) => x.name === 'Gemini')!;
    for (let i = 0; i < 8; i++) {
      const id = `past-${i}`;
      db.insert('Essays', { id, status: 'scored', task_type: 'task2', scored_at: '2026-11-01' });
      db.insert('Scores', {
        essay_id: id,
        criterion_1: 7,
        criterion_2: 6.5,
        criterion_3: 7,
        criterion_4: 6,
        overall: 6.5,
      });
      db.insert('SourceFeedback', {
        id: `f-${i}`,
        essay_id: id,
        source_id: gem.id,
        criterion_1: 7,
        criterion_2: 6.5,
        criterion_3: 7,
        criterion_4: 6.5,
      });
    }
    app.svc.cache.clear(); // sending a score clears the cached statistics; here rows are written directly
    const settings = app.call('admin.ai.settings', {}, admin);
    expect(settings.calibrate).toBe(true);
    expect(settings.accuracy).toEqual([
      expect.objectContaining({
        taskType: 'task2',
        samples: 8,
        bias: expect.objectContaining({ task: 0, grammar: 0.5 }),
      }),
    ]);
    // Gemini answers Grammar 6.5: the draft says 6.0, the stored Gemini result stays 6.5.
    const solo = app.call('admin.ai.score', { essayId }, admin);
    expect(solo.aiDraft.scores).toEqual({ task: 7, coherence: 6.5, lexical: 7, grammar: 6 });
    expect(solo.aiDraft.calibration).toEqual([
      { criterion: 'grammar', from: 6.5, to: 6, bias: 0.5 },
    ]);
    expect(solo.warnings.join(' ')).toContain('Grammatical Range and Accuracy 6.5 → 6.0');
    expect(app.call('admin.essay', { id: essayId }, admin).aiDraft.parsed.scores.grammar).toBe(6);
    const sf = app
      .db()
      .findOne('SourceFeedback', (x) => x.essay_id === essayId && x.source_id === gem.id);
    expect(sf).toMatchObject({ criterion_4: '6.5' });
    // Switched off: the draft is Gemini's own scores.
    app.call('admin.ai.saveSettings', { calibrate: false }, admin);
    const plain = app.call('admin.ai.score', { essayId }, admin);
    expect(plain.aiDraft.scores.grammar).toBe(6.5);
    expect(plain.aiDraft.calibration).toBeUndefined();
  });

  it('falls back to the flash model when the chosen one is overloaded', () => {
    const { app, admin, essayId, pasteClaude } = prepare();
    app.call('admin.ai.saveSettings', { geminiKey: KEY }, admin);
    pasteClaude();
    const ok = app.svc.http.handler;
    app.svc.http.handler = (r) =>
      r.url.includes('gemini-flash-latest') ? { status: 503, text: '{}' } : ok(r);
    const res = app.call('admin.ai.score', { essayId }, admin);
    expect(res.gemini.model).toBe('gemini-flash-lite-latest');
    expect(res.warnings.join(' ')).toContain('quá tải');
  });

  it('scores queued essays in the background, with or without a Claude draft', () => {
    const { app, admin, essayId } = prepare();
    app.call('admin.ai.saveSettings', { geminiKey: KEY }, admin);
    expect(app.call('admin.ai.queue', { essayIds: [essayId] }, admin)).toMatchObject({
      queued: 1,
      noDraft: 0,
    });
    expect(app.svc.scheduled).toEqual(['aiJob']);
    expect(runAiJobs(app.svc)).toMatchObject({ done: 1, failed: 0, left: 0 });
    const item = app.call('admin.queue', {}, admin).items.find((i: any) => i.id === essayId);
    expect(item.ai.status).toBe('done');
  });

  it('grades at most a few essays per run and stops when Gemini rate-limits (26/12)', () => {
    const { app, admin, essayId } = prepare();
    app.call('admin.ai.saveSettings', { geminiKey: KEY }, admin);
    const ids = app.call('admin.queue', {}, admin).items.map((i: any) => i.id);
    // Queue the same essays twice over so there are more jobs than one run takes.
    const all = [essayId, ...ids.filter((x: string) => x !== essayId)];
    app.call('admin.ai.queue', { essayIds: all }, admin);
    const jobs = () => app.db().find('AiJobs', (j) => j.status === 'queued').length;
    const before = jobs();
    const extra = Math.max(0, JOBS_PER_RUN + 1 - before);
    for (let k = 0; k < extra; k++)
      createCtx(app.svc).db.insert('AiJobs', {
        id: 'extra' + k,
        essay_id: essayId,
        status: 'queued',
        step: '',
        error: '',
        warnings: '',
        usage_json: '',
        created_at: new Date(app.svc.now().getTime() + k).toISOString(),
        updated_at: app.svc.now().toISOString(),
      } as any);
    const res = runAiJobs(app.svc);
    expect(res.done).toBe(JOBS_PER_RUN);
    expect(res.left).toBeGreaterThan(0);
    expect(app.svc.scheduled).toContain('aiJob');
    // A 429 on the main model: the run stops after that essay.
    const ok = app.svc.http.handler;
    app.svc.http.handler = (r) =>
      r.url.includes('gemini-flash-latest') ? { status: 429, text: '{}' } : ok(r);
    expect(runAiJobs(app.svc).done).toBe(1);
  });

  it('counts a failed AI job only while its essay still waits for a score', () => {
    const { app, admin, essayId } = prepare();
    app.call('admin.ai.saveSettings', { geminiKey: KEY }, admin);
    app.call('admin.ai.queue', { essayIds: [essayId] }, admin);
    app.svc.http.handler = () => ({ status: 503, text: '{}' });
    expect(runAiJobs(app.svc)).toMatchObject({ failed: 1 });
    expect(app.call('admin.ai.settings', {}, admin).jobs.failed).toBe(1);
    // The teacher scored and sent it by hand: no longer an AI error
    createCtx(app.svc).db.update('Essays', (e) => e.id === essayId, { status: 'scored' });
    expect(app.call('admin.ai.settings', {}, admin).jobs.failed).toBe(0);
  });

  it('scores the essay handed in first, and warns when Gemini jobs wait over 3 hours', () => {
    const { app, admin, essayId } = prepare();
    app.call('admin.ai.saveSettings', { geminiKey: KEY }, admin);
    // An older essay queued after the new one goes first.
    const older = app.call('admin.queue', {}, admin).items.find((i: any) => i.id !== essayId).id;
    expect(app.call('admin.ai.queue', { essayIds: [essayId] }, admin).queued).toBe(1);
    expect(app.call('admin.ai.queue', { essayIds: [older] }, admin).queued).toBe(1);
    expect(app.call('admin.queue', {}, admin).aiStuck).toEqual({ stuck: 0, oldestHours: 0 });
    app.svc.advance(4 * 3600000);
    expect(app.call('admin.queue', {}, admin).aiStuck).toEqual({ stuck: 2, oldestHours: 4 });
    app.svc.props.PORTAL_SECRET = 's'.repeat(40);
    expect(app.call('portal.health', { secret: 's'.repeat(40) })).toMatchObject({
      aiStuck: { stuck: 2 },
      aiStuckHours: 3,
    });
    expect(app.raw('portal.health', { secret: 'x'.repeat(40) }).ok).toBe(false);
    const firstEssay: string[] = [];
    const ok = app.svc.http.handler;
    app.svc.http.handler = (r) => {
      if (!firstEssay.length) firstEssay.push(r.body);
      return ok(r);
    };
    const olderBody = app.db().byId('Essays', older)!.body.slice(0, 40);
    runAiJobs(app.svc);
    expect(firstEssay[0]).toContain(JSON.stringify(olderBody).slice(1, -1).slice(0, 30));
    expect(app.call('admin.queue', {}, admin).aiStuck.stuck).toBe(0);
  });

  it('a sent result becomes a calibration sample unless the teacher unticked it', () => {
    const { app, admin, essayId } = prepare();
    const score = {
      essayId,
      scores: { task: 6.5, coherence: 6, lexical: 6, grammar: 5.5 },
      feedback: { task: 'a', coherence: 'b', lexical: 'c', grammar: 'd' },
      generalComment: 'ok',
      topicId: prepare().topic,
      errors: [],
      rewrite: { required: false, dueDate: '', note: '' },
      submit: true,
      notifyAgain: false,
      requestId: 'r1',
    };
    score.topicId = app.call('admin.essay', { id: essayId }, admin).essay.topicId;
    app.call('admin.saveScore', score, admin);
    expect(app.call('admin.essay', { id: essayId }, admin).isSample).toBe(true);
    app.call('admin.setSample', { essayId, sample: false }, admin);
    app.call('admin.saveScore', { ...score, requestId: 'r2' }, admin);
    expect(app.call('admin.essay', { id: essayId }, admin).isSample).toBe(false);
  });
});

describe('Gemini bias adjustment', () => {
  const scores = { task: 7, coherence: 6.5, lexical: 6, grammar: 6.5 };
  it('needs enough essays and a clear bias, and rounds to half bands', () => {
    expect(calibrateScores(scores, { samples: 7, bias: { grammar: 1 } }).changes).toEqual([]);
    const r = calibrateScores(scores, {
      samples: 12,
      bias: { task: 0.2, coherence: -0.3, lexical: 0.26, grammar: 0.74, overall: 0.5 },
    });
    expect(r.scores).toEqual({ task: 7, coherence: 7, lexical: 5.5, grammar: 6 });
    expect(r.changes.map((c) => c.criterion)).toEqual(['coherence', 'lexical', 'grammar']);
    expect(
      calibrateScores({ ...scores, task: 9 }, { samples: 9, bias: { task: -0.6 } }).scores.task,
    ).toBe(9);
    expect(adjustmentText({ criterion: 'coherence', from: 6.5, to: 7, bias: -0.3 }, 'task2')).toBe(
      'Coherence and Cohesion 6.5 → 7.0 (Gemini thường thấp hơn thầy 0.30)',
    );
  });
});

describe('sample choice and Gemini reconcile parsing', () => {
  const c = (
    id: string,
    subtype: string,
    overall: number,
    scoredAt: string,
    taskType = 'task2',
  ) => ({
    id,
    taskType,
    subtype,
    topicId: 't',
    overall,
    scoredAt,
  });
  it('prefers the same essay type, spreads bands, never the essay itself', () => {
    const picked = selectSamples(
      [
        c('a', 'opinion', 6, '2026-10-01'),
        c('b', 'opinion', 6, '2026-10-05'),
        c('c', 'opinion', 7, '2026-10-02'),
        c('d', 'discussion', 5, '2026-10-09'),
        c('e', 'opinion', 6, '2026-10-09', 'task1_academic'),
        c('self', 'opinion', 8, '2026-10-10'),
      ],
      { id: 'self', taskType: 'task2', subtype: 'opinion', topicId: 't' },
      3,
    );
    expect(picked).toEqual(['b', 'c', 'd']);
  });
  it('turns Gemini JSON into notes + a json block, and the prompt carries both biases', () => {
    const out = geminiReconcileText(JSON.stringify({ notes: 'N', result: { a: 1 } }))!;
    expect(out.text).toBe('N\n\n```json\n{\n  "a": 1\n}\n```');
    expect(geminiReconcileText('not json')).toBeNull();
    const prompt = buildGeminiReconcilePrompt({
      taskType: 'task2',
      claudeDraftJson: '{}',
      geminiDraftJson: '{}',
      claudeBias: { bias: { overall: -0.25 }, samples: 12 },
      geminiBias: { bias: { overall: 0.75 }, samples: 9 },
    });
    expect(prompt).toContain('Claude (12 essays)');
    expect(prompt).toContain('overall +0.75');
  });
});
