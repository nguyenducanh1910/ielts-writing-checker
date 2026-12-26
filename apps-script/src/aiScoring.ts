// Automatic scoring, free: "Bắt đầu chấm" runs the rest of the teacher's workflow after the
// Claude draft was pasted (Claude.ai Project, one copy + one paste for up to 5 essays).
//  1. Gemini (API, free key) scores the essay independently, with the same instructions, the
//     band descriptors, the error categories and 3–5 of the teacher's calibration samples of
//     the same kind.
//  2. Gemini reconciles its result with Claude's draft, allowing for each tool's recorded bias.
//  3. The scoring page loads the reconciled result into the form.
// Nothing is sent to the student: the teacher reviews the form and submits it as before; the
// sent result then becomes a calibration sample by itself (handlers/scoring.ts).
// Gemini takes a minute or two, so the calls run without the script lock; results are written
// under the lock at the end.
import {
  addUsage,
  adjustmentText,
  BACKUP_AIS,
  type BackupAi,
  type AiImage,
  type AiReply,
  type AiUsage,
  buildGeminiReconcilePrompt,
  buildSystemPrompt,
  CALIBRATE_MIN_BIAS,
  CALIBRATE_MIN_SAMPLES,
  calibrateScores,
  backupAiHeaders,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_SAMPLES_PER_PROMPT,
  draftAsText,
  GEMINI_FALLBACK_MODEL,
  geminiReconcileText,
  geminiRequestBody,
  MAX_RUBRIC,
  MAX_SAMPLES_PER_PROMPT,
  NO_USAGE,
  openAiRequestBody,
  readGeminiResponse,
  readOpenAiResponse,
  type ScoreAdjustment,
  selectSamples,
  type ToolBias,
} from '../../shared/aiScoring';
import { overallBand } from '../../shared/band';
import {
  buildClaudePrompt,
  type ClaudeDraft,
  parseClaudeReply,
  parseReconcileReply,
} from '../../shared/claude';
import {
  CRITERIA,
  criterionLabel,
  diagramTypeLabel,
  essayTypeLabel,
  TASK_TYPE_LABELS,
  type TaskType,
} from '../../shared/constants';
import { countWords } from '../../shared/wordCount';
import { escapeHtml } from '../../shared/escape';
import { activeSampleIds, calibrationFor } from './calibration';
import {
  adminTimezone,
  ApiError,
  createCtx,
  type Ctx,
  type EssayRow,
  num,
  parseJson,
} from './context';
import { MAX_CELL } from './db';
import { recurringErrors } from './handlers/admin';
import { categoryExport, formatSamples } from './handlers/claudeSetup';
import type { ActionDef } from './router';
import type { HttpRequest, Services } from './services';
import { Reader } from './validate';
import { scoreView } from './views';

const geminiUrl = (model: string) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

/** Background runs stop taking new essays after this long (Apps Script stops at 6 minutes). */
const JOB_BUDGET_MS = 3.5 * 60 * 1000;
/**
 * At most this many essays per run, then the next run a minute later (26/12). Grading 24 essays in a
 * few minutes (~15–36k tokens each) went over Gemini's per-minute limit: on 25/12 21 of 49 essays fell
 * back to the lighter model or Cohere. Spreading them out keeps the main model.
 */
export const JOBS_PER_RUN = 3;
/** A job still "running" after this long was cut off: it is tried again. */
const STALE_MS = 10 * 60 * 1000;
export const QUEUE_MAX = 50;

// ---------- Settings ----------

function setting(ctx: Ctx, key: string, fallback: string): string {
  const v = ctx.db.findOne('Settings', (s) => s.key === key)?.value ?? '';
  return v.trim() ? v : fallback;
}

function putSetting(ctx: Ctx, key: string, value: string) {
  if (ctx.db.findOne('Settings', (s) => s.key === key)) {
    ctx.db.update('Settings', (s) => s.key === key, { value });
  } else {
    ctx.db.insert('Settings', { key, value });
  }
}

export function aiConfig(ctx: Ctx) {
  const n = Number(setting(ctx, 'ai_samples', String(DEFAULT_SAMPLES_PER_PROMPT)));
  return {
    geminiModel: setting(ctx, 'ai_gemini_model', DEFAULT_GEMINI_MODEL).trim(),
    rubric: setting(ctx, 'ai_rubric', ''),
    samplesPerPrompt: Number.isInteger(n) && n >= 0 ? Math.min(n, MAX_SAMPLES_PER_PROMPT) : 4,
    hasGeminiKey: Boolean(ctx.svc.props.GEMINI_API_KEY),
    /** Essays from Google Classroom get a Gemini draft as soon as they arrive. */
    autoDraft: setting(ctx, 'ai_auto_draft', 'on') !== 'off',
    /** Move Gemini's own draft by its recorded bias against the teacher's final scores. */
    calibrate: setting(ctx, 'ai_calibrate', 'on') !== 'off',
    /** Results not sent by the teacher after this many hours are sent automatically (0 = off). */
    autoSendHours: (() => {
      const n = Number(setting(ctx, 'auto_send_hours', '24'));
      return Number.isFinite(n) && n >= 0 ? Math.min(n, 720) : 24;
    })(),
  };
}

function jobsReady(svc: Services): boolean {
  return Boolean(svc.spreadsheet.getSheetByName('AiJobs'));
}

// ---------- Requests ----------

function geminiRequest(svc: Services, model: string, body: string): HttpRequest {
  return {
    url: geminiUrl(model),
    headers: { 'x-goog-api-key': svc.props.GEMINI_API_KEY ?? '' },
    body,
  };
}

/** One request, tried a second time when the API is overloaded or rate limited. */
function callOnce(svc: Services, req: HttpRequest, read: typeof readGeminiResponse): AiReply {
  let reply = read(...one(svc, req));
  if (!reply.ok && reply.retry) reply = read(...one(svc, req));
  return reply;
}

function one(svc: Services, req: HttpRequest): [number, string] {
  try {
    const [res] = svc.http.fetchAll([req]);
    return [res.status, res.text];
  } catch (err) {
    svc.log(`Gemini request failed: ${(err as Error)?.stack ?? String(err)}`);
    throw new ApiError('conflict', fetchFailure(err));
  }
}

/** Apps Script could not send the request at all (usually a missing permission). */
export function fetchFailure(err: unknown): string {
  const text = String((err as Error)?.message ?? err);
  if (/permission|quyền|authoriz|cấp phép|script\.external_request/i.test(text))
    return 'Apps Script chưa được cấp quyền kết nối ra ngoài (Gemini). Mở dự án Apps Script của web Writing, chọn hàm setup, bấm Chạy và bấm “Cho phép” khi Google hỏi quyền; sau đó triển khai lại “Phiên bản mới”.';
  return `Không gửi được yêu cầu tới Gemini: ${text.slice(0, 300)}`;
}

/** Backup AIs with a key, in order, with the model set in Settings (or the default). */
export function backupAis(ctx: Ctx): Array<BackupAi & { model: string }> {
  return BACKUP_AIS.filter((b) => Boolean(ctx.svc.props[b.keyProp])).map((b) => ({
    ...b,
    model: setting(ctx, `ai_backup_model_${b.id}`, b.defaultModel).trim() || b.defaultModel,
  }));
}

/**
 * Gemini could not score (overloaded, quota, bad JSON): the backup AIs try in turn, each once (with one
 * "resend the JSON" when the reply does not parse). The first readable draft wins.
 */
export function scoreWithBackups(
  svc: Services,
  backups: Array<BackupAi & { model: string }>,
  system: string,
  firstTurn: { role: 'user'; text: string; image: AiImage | null },
  failures: string[],
): { name: string; model: string; text: string; draft: ClaudeDraft; usage: AiUsage } | null {
  // With a chart image, the AIs that can read it go first (Groq's image model before the others).
  const ordered = firstTurn.image
    ? [
        ...backups.filter((b) => b.vision || b.visionModel),
        ...backups.filter((b) => !b.vision && !b.visionModel),
      ]
    : backups;
  for (const b0 of ordered) {
    const useVision = Boolean(firstTurn.image && !b0.vision && b0.visionModel);
    const b = useVision ? { ...b0, model: b0.visionModel!, vision: true } : b0;
    const read = readOpenAiResponse(b.name);
    const req = (turns: Parameters<typeof openAiRequestBody>[0]['turns']): HttpRequest => ({
      url: b.url,
      headers: backupAiHeaders(b, svc.props[b.keyProp] ?? ''),
      body: openAiRequestBody({ model: b.model, system, turns, vision: b.vision }),
    });
    let reply: AiReply;
    try {
      reply = callOnce(svc, req([firstTurn]), read);
    } catch (err) {
      failures.push(`${b.name}: ${(err as Error).message}`);
      continue;
    }
    if (!reply.ok) {
      failures.push(reply.message);
      continue;
    }
    let usage = reply.usage;
    let text = reply.text;
    let parsed = parseClaudeReply(text);
    if (!parsed.ok) {
      const fix = callOnce(
        svc,
        req([
          firstTurn,
          { role: 'model', text: text.slice(0, 20000) },
          { role: 'user', text: FIX_JSON },
        ]),
        read,
      );
      if (fix.ok) {
        usage = addUsage(usage, fix.usage);
        const again = parseClaudeReply(fix.text);
        if (again.ok) {
          parsed = again;
          text = fix.text;
        }
      }
    }
    if (parsed.ok) return { name: b.name, model: b.model, text, draft: parsed.value, usage };
    failures.push(`${b.name}: trả lời sai định dạng (${parsed.errors[0] ?? ''})`);
  }
  return null;
}

// ---------- Preparing one essay ----------

interface Prepared {
  essay: EssayRow;
  taskType: TaskType;
  system: string;
  prompt: string;
  image: AiImage | null;
  sampleIds: string[];
  claudeBias: ToolBias;
  geminiBias: ToolBias;
}

function prepare(ctx: Ctx, essay: EssayRow): Prepared {
  const cfg = aiConfig(ctx);
  const taskType = essay.task_type as TaskType;
  const ids = activeSampleIds(ctx);
  const candidates = ctx.db
    .find('Essays', (e) => ids.has(e.id) && e.status === 'scored')
    .map((e) => ({
      id: e.id,
      taskType: e.task_type,
      subtype: taskType === 'task1_academic' ? e.diagram_type : e.essay_type,
      topicId: e.topic_id,
      overall: num(ctx.db.findOne('Scores', (s) => s.essay_id === e.id)?.overall ?? '') ?? null,
      scoredAt: e.scored_at,
    }));
  const sampleIds = selectSamples(
    candidates,
    {
      id: essay.id,
      taskType: essay.task_type,
      subtype: taskType === 'task1_academic' ? essay.diagram_type : essay.essay_type,
      topicId: essay.topic_id,
    },
    cfg.samplesPerPrompt,
  );
  const sampleEssays = sampleIds
    .map((id) => ctx.db.byId('Essays', id))
    .filter((e): e is EssayRow => Boolean(e && scoreView(ctx, e.id)));
  const system = buildSystemPrompt({
    rubric: cfg.rubric,
    categories: categoryExport(ctx),
    samples: formatSamples(ctx, sampleEssays),
  });
  const prompt = buildClaudePrompt({
    taskType,
    prompt: essay.prompt,
    topic: ctx.db.byId('Topics', essay.topic_id)?.label ?? '',
    diagramType: diagramTypeLabel(essay.diagram_type),
    essayType: essayTypeLabel(essay.essay_type),
    wordCount: countWords(essay.body),
    body: essay.body,
    recurringErrors: recurringErrors(ctx, essay.student_id, essay.id),
  });
  let image: AiImage | null = null;
  if (taskType === 'task1_academic' && essay.image_file_id) {
    const f = ctx.svc.drive.readFile(essay.image_file_id);
    image = { mimeType: f.mimeType, base64: f.base64 };
  }
  const cal = calibrationFor(ctx, essay.task_type);
  const biasOf = (name: string): ToolBias => {
    const src = sourceByName(ctx, name);
    const c = src ? cal.find((x) => x.sourceId === src.id) : undefined;
    return { bias: (c?.bias ?? {}) as Record<string, number | null>, samples: c?.samples ?? 0 };
  };
  return {
    essay,
    taskType,
    system,
    prompt,
    image,
    sampleIds: sampleEssays.map((e) => e.id),
    claudeBias: biasOf('claude'),
    geminiBias: biasOf('gemini'),
  };
}

function sourceByName(ctx: Ctx, name: string) {
  return ctx.db.findOne('FeedbackSources', (s) => s.name.trim().toLowerCase() === name);
}

/** The newest pasted Claude draft of the essay (single or batch paste). */
function claudeDraftOf(ctx: Ctx, essayId: string): { raw: string; draft: ClaudeDraft } | null {
  const d = ctx.db
    .find('Drafts', (x) => x.essay_id === essayId && x.kind === 'initial')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (!d) return null;
  const parsed = parseJson<ClaudeDraft | null>(d.parsed_json, null);
  if (parsed?.scores) return { raw: d.raw_text, draft: parsed };
  const again = parseClaudeReply(d.raw_text);
  return again.ok ? { raw: d.raw_text, draft: again.value } : null;
}

export interface AiScoreResult {
  essayId: string;
  /** Null when Gemini scored alone (no Claude draft pasted): see aiDraft. */
  claudeDraft: ClaudeDraft | null;
  /** Gemini's own draft when there was no Claude draft to reconcile with (bias-adjusted). */
  aiDraft: (ClaudeDraft & { calibration?: ScoreAdjustment[] }) | null;
  reconciled: ClaudeDraft | null;
  reconcileText: string;
  gemini: { scores: Record<string, number>; overall: number; model: string } | null;
  samples: number;
  warnings: string[];
  usage: AiUsage;
}

export const NEED_CLAUDE_DRAFT =
  'Chưa có bản chấm của Claude: bấm "Copy for Claude" (hoặc Copy batch), dán vào Claude Project rồi dán kết quả về trước.';

/**
 * Gemini scores, then reconciles with the pasted Claude draft; stores the Gemini result and the
 * reconcile answer. Throws ApiError with a Vietnamese message when it cannot run.
 */
const FIX_JSON =
  'Your reply above is not a valid JSON object (it may be cut off). Send the complete answer again: one JSON object only, exactly in the required format, with every string closed and no text outside the JSON. Keep each feedback field short enough to finish.';

export function scoreEssayWithAi(svc: Services, essayId: string, jobId = ''): AiScoreResult {
  const ctx0 = createCtx(svc);
  const cfg = aiConfig(ctx0);
  if (!cfg.hasGeminiKey) {
    throw new ApiError('conflict', 'Chưa có khoá Gemini API: vào Cài đặt → Chấm tự động để nhập.');
  }
  const essay = ctx0.db.byId('Essays', essayId);
  if (!essay) throw new ApiError('not_found', 'Essay not found.');
  if (essay.status === 'draft')
    throw new ApiError('conflict', 'Bài nháp chưa nộp: chưa chấm được.');
  if (essay.status === 'scored') {
    throw new ApiError('conflict', 'Bài này đã gửi điểm cho học viên: không chấm tự động lại.');
  }
  if (essay.withdrawn_at) throw new ApiError('conflict', 'Bài này đã gỡ khỏi hàng chờ.');
  // Without a Claude draft Gemini scores alone and its draft goes into the form.
  const claude = claudeDraftOf(ctx0, essayId);
  const p = prepare(ctx0, essay);
  const warnings: string[] = [];
  let usage = NO_USAGE;

  // 1: Gemini scores on its own (fallback model once if overloaded / rate limited / unknown).
  const firstTurn = { role: 'user' as const, text: p.prompt, image: p.image };
  let model = cfg.geminiModel;
  const ask = (m: string, turns: Parameters<typeof geminiRequestBody>[0]['turns']) =>
    callOnce(
      svc,
      geminiRequest(svc, m, geminiRequestBody({ system: p.system, turns })),
      readGeminiResponse,
    );
  let reply = ask(model, [firstTurn]);
  if (!reply.ok && (reply.retry || reply.status === 404) && model !== GEMINI_FALLBACK_MODEL) {
    warnings.push(`${reply.message} — đã dùng ${GEMINI_FALLBACK_MODEL}.`);
    model = GEMINI_FALLBACK_MODEL;
    reply = ask(model, [firstTurn]);
  }
  const backups = backupAis(ctx0);
  if (!reply.ok && !backups.length) throw new ApiError('server_error', reply.message);
  if (reply.ok) usage = addUsage(usage, reply.usage);
  let parsed: ReturnType<typeof parseClaudeReply> = reply.ok
    ? parseClaudeReply(reply.text)
    : { ok: false, errors: [reply.message] };
  const geminiDown = !reply.ok;
  // Invalid JSON (often a reply cut short): ask once to resend it, then try the fallback model.
  if (!parsed.ok && !geminiDown && reply.ok) {
    svc.log(`Gemini JSON lỗi (${model}): ${parsed.errors.join(' ')} — ${reply.text.slice(0, 400)}`);
    const fix = ask(model, [
      firstTurn,
      { role: 'model', text: reply.text.slice(0, 20000) },
      { role: 'user', text: FIX_JSON },
    ]);
    if (fix.ok) {
      usage = addUsage(usage, fix.usage);
      const again = parseClaudeReply(fix.text);
      if (again.ok) {
        parsed = again;
        reply = fix;
      }
    }
  }
  if (!parsed.ok && !geminiDown && model !== GEMINI_FALLBACK_MODEL) {
    const alt = ask(GEMINI_FALLBACK_MODEL, [firstTurn]);
    if (alt.ok) {
      usage = addUsage(usage, alt.usage);
      const again = parseClaudeReply(alt.text);
      if (again.ok) {
        warnings.push(`${model} trả lời sai định dạng — đã dùng ${GEMINI_FALLBACK_MODEL}.`);
        model = GEMINI_FALLBACK_MODEL;
        parsed = again;
        reply = alt;
      }
    }
  }
  // Gemini could not score: the backup AIs (Groq, Cohere, OpenRouter, Cerebras) try in turn.
  let backup = '';
  if (!parsed.ok) {
    const why = geminiDown
      ? (parsed.errors[0] ?? 'Gemini lỗi')
      : `Gemini trả lời sai định dạng 3 lần (${parsed.errors[0] ?? ''})`;
    const failures: string[] = [];
    const b = backups.length ? scoreWithBackups(svc, backups, p.system, firstTurn, failures) : null;
    if (!b) {
      throw new ApiError(
        'server_error',
        `${why}.${failures.length ? ` AI dự phòng cũng lỗi: ${failures.join('; ')}.` : ''} Thầy bấm “Bắt đầu chấm (Gemini)” lại sau ít phút.`,
      );
    }
    warnings.push(
      `${why} — đã chấm bằng AI dự phòng ${b.name} (${b.model}); thầy xem kỹ hơn bài này.` +
        (failures.length ? ` (${failures.join('; ')})` : ''),
    );
    usage = addUsage(usage, b.usage);
    parsed = { ok: true, value: b.draft };
    reply = { ok: true, text: b.text, usage: b.usage };
    model = `${b.name} · ${b.model}`;
    backup = b.name;
  }
  if (!parsed.ok) throw new ApiError('server_error', 'Không đọc được bản chấm của AI.');
  if (!reply.ok) throw new ApiError('server_error', reply.message);
  const geminiDraft = parsed.value;
  const geminiRaw = reply.text;
  // Gemini alone: move its scores by the bias recorded for this task type (the raw scores are
  // what SourceFeedback keeps). With a Claude draft the reconcile prompt handles bias instead.
  const cal =
    !claude && cfg.calibrate && !backup
      ? calibrateScores(geminiDraft.scores, p.geminiBias)
      : { scores: geminiDraft.scores, changes: [] as ScoreAdjustment[] };
  if (cal.changes.length) {
    warnings.push(
      `Đã chỉnh điểm nháp theo độ lệch của Gemini so với thầy (${p.geminiBias.samples} bài): ` +
        cal.changes.map((a) => adjustmentText(a, p.taskType)).join('; '),
    );
  }
  const aiDraft: (ClaudeDraft & { calibration?: ScoreAdjustment[] }) | null = claude
    ? null
    : cal.changes.length
      ? {
          ...geminiDraft,
          scores: cal.scores,
          overall: overallBand(CRITERIA.map((c) => cal.scores[c])),
          calibration: cal.changes,
        }
      : geminiDraft;

  // 2: Gemini reconciles both (same conversation: it sees the essay and its own answer).
  let reconciled: ClaudeDraft | null = null;
  let reconcileText = '';
  const rPrompt = claude
    ? buildGeminiReconcilePrompt({
        taskType: p.taskType,
        claudeDraftJson: JSON.stringify(
          {
            scores: claude.draft.scores,
            feedback: claude.draft.feedback,
            general_comment: claude.draft.generalComment,
            suggested_topic: claude.draft.suggestedTopic,
            errors: claude.draft.errors,
          },
          null,
          2,
        ),
        geminiDraftJson: geminiRaw,
        claudeBias: p.claudeBias,
        geminiBias: p.geminiBias,
      })
    : '';
  // A backup AI's draft is not reconciled with Claude's (the form then uses Claude's draft).
  const r2 =
    claude && !backup
      ? ask(model, [firstTurn, { role: 'model', text: geminiRaw }, { role: 'user', text: rPrompt }])
      : null;
  if (claude && backup)
    warnings.push(`Không đối chiếu bản của ${backup} với Claude — form dùng bản chấm của Claude.`);
  if (!r2) {
    // Gemini alone: nothing to reconcile.
  } else if (!r2.ok) {
    warnings.push(`${r2.message} — chưa đối chiếu được, form dùng bản chấm của Claude.`);
  } else {
    usage = addUsage(usage, r2.usage);
    const out = geminiReconcileText(r2.text);
    const res = out ? parseReconcileReply(out.text) : null;
    if (out && res && res.ok) {
      reconcileText = `[Gemini API · ${model}]\n${out.text}`;
      reconciled = res.value;
    } else {
      warnings.push('Không đọc được kết quả đối chiếu của Gemini — form dùng bản chấm của Claude.');
    }
  }

  // Store under the lock, with fresh data.
  svc.lock.waitLock(30000);
  try {
    const ctx = createCtx(svc);
    const fresh = ctx.db.byId('Essays', essayId);
    if (!fresh || fresh.status === 'scored') {
      throw new ApiError(
        'conflict',
        'Bài đã được gửi điểm trong lúc AI đang chấm: không lưu kết quả AI.',
      );
    }
    const clip = (t: string) => (t.length < MAX_CELL ? t : t.slice(0, MAX_CELL - 100));
    // Only Gemini's own drafts count for Gemini's bias against the teacher
    const gSource = backup ? null : sourceByName(ctx, 'gemini');
    if (gSource) {
      const fields = {
        criterion_1: geminiDraft.scores.task,
        criterion_2: geminiDraft.scores.coherence,
        criterion_3: geminiDraft.scores.lexical,
        criterion_4: geminiDraft.scores.grammar,
        overall: overallBand(CRITERIA.map((c) => geminiDraft.scores[c])),
        feedback_text: clip(`[Gemini API · ${model}]\n\n${draftAsText(geminiDraft, p.taskType)}`),
      };
      const existing = ctx.db.findOne(
        'SourceFeedback',
        (x) => x.essay_id === essayId && x.source_id === gSource.id,
      );
      if (existing) ctx.db.update('SourceFeedback', (x) => x.id === existing.id, fields);
      else
        ctx.db.insert('SourceFeedback', {
          id: ctx.svc.uuid(),
          essay_id: essayId,
          source_id: gSource.id,
          created_at: ctx.nowIso,
          ...fields,
        });
    }
    if (aiDraft) {
      ctx.db.insert('Drafts', {
        id: ctx.svc.uuid(),
        essay_id: essayId,
        kind: 'ai',
        raw_text: clip(geminiRaw),
        parsed_json: JSON.stringify(aiDraft),
        created_at: ctx.nowIso,
      });
    }
    if (reconcileText) {
      ctx.db.insert('Drafts', {
        id: ctx.svc.uuid(),
        essay_id: essayId,
        kind: 'reconcile',
        raw_text: clip(reconcileText),
        parsed_json: '',
        created_at: ctx.nowIso,
      });
    }
    if (jobsReady(svc)) {
      const row = {
        status: 'done',
        step: reconciled ? 'reconciled' : backup ? `backup:${backup.toLowerCase()}` : 'gemini',
        error: '',
        warnings: warnings.join('\n'),
        usage_json: JSON.stringify(usage),
        updated_at: ctx.nowIso,
      };
      if (jobId) ctx.db.update('AiJobs', (j) => j.id === jobId, row);
      else
        ctx.db.insert('AiJobs', {
          id: ctx.svc.uuid(),
          essay_id: essayId,
          created_at: ctx.nowIso,
          ...row,
        });
    }
  } finally {
    svc.lock.releaseLock();
  }

  return {
    essayId,
    claudeDraft: claude ? claude.draft : null,
    aiDraft,
    reconciled,
    reconcileText,
    gemini: { scores: { ...geminiDraft.scores }, overall: geminiDraft.overall, model },
    samples: p.sampleIds.length,
    warnings,
    usage,
  };
}

// ---------- Background queue ("Chấm tất cả bằng AI") ----------

function withLock<T>(svc: Services, fn: (ctx: Ctx) => T): T {
  svc.lock.waitLock(30000);
  try {
    return fn(createCtx(svc));
  } finally {
    svc.lock.releaseLock();
  }
}

/** The newest job of each essay. */
export function latestJobs(
  ctx: Ctx,
): Map<string, { status: string; error: string; updatedAt: string }> {
  const out = new Map<string, { status: string; error: string; updatedAt: string; at: string }>();
  if (!jobsReady(ctx.svc)) return out;
  for (const j of ctx.db.all('AiJobs')) {
    const prev = out.get(j.essay_id);
    if (!prev || j.created_at > prev.at) {
      out.set(j.essay_id, {
        status: j.status,
        error: j.error,
        updatedAt: j.updated_at,
        at: j.created_at,
      });
    }
  }
  return out;
}

function queueEssays(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  const ids = r.ids('essayIds', QUEUE_MAX);
  r.done();
  if (!jobsReady(ctx.svc)) {
    throw new ApiError(
      'conflict',
      'Cần chạy setup() một lần trong Apps Script (thêm bảng AiJobs).',
    );
  }
  if (!aiConfig(ctx).hasGeminiKey) {
    throw new ApiError('conflict', 'Chưa có khoá Gemini API: vào Cài đặt → Chấm tự động để nhập.');
  }
  const latest = latestJobs(ctx);
  let queued = 0;
  let skipped = 0;
  const noDraft = 0; // kept in the answer for older pages: Gemini now scores alone without a Claude draft
  for (const id of ids) {
    const e = ctx.db.byId('Essays', id);
    const st = latest.get(id)?.status;
    if (
      !e ||
      e.status === 'draft' ||
      e.status === 'scored' ||
      Boolean(e.withdrawn_at) ||
      st === 'queued' ||
      st === 'running'
    ) {
      skipped++;
      continue;
    }
    ctx.db.insert('AiJobs', {
      id: ctx.svc.uuid(),
      essay_id: id,
      status: 'queued',
      step: '',
      error: '',
      warnings: '',
      usage_json: '',
      created_at: ctx.nowIso,
      updated_at: ctx.nowIso,
    });
    queued++;
  }
  if (queued) ctx.svc.jobs.runSoon('aiJob');
  return { queued, skipped, noDraft };
}

/**
 * A new essay from Google Classroom: queue a Gemini draft (when the key is set and the
 * teacher has not turned it off), so the scoring form is filled in when the teacher opens it.
 */
export function queueAutoDraft(ctx: Ctx, essayId: string): boolean {
  if (!jobsReady(ctx.svc)) return false;
  const cfg = aiConfig(ctx);
  if (!cfg.hasGeminiKey || !cfg.autoDraft) return false;
  ctx.db.insert('AiJobs', {
    id: ctx.svc.uuid(),
    essay_id: essayId,
    status: 'queued',
    step: '',
    error: '',
    warnings: '',
    usage_json: '',
    created_at: ctx.nowIso,
    updated_at: ctx.nowIso,
  });
  ctx.svc.jobs.runSoon('aiJob');
  return true;
}

/** Waiting this long for Gemini means the queue is stuck (warning on the overview and in the report). */
export const AI_STUCK_HOURS = 3;

/** Gemini jobs queued or running for longer than AI_STUCK_HOURS. */
export function aiQueueHealth(ctx: Ctx): { stuck: number; oldestHours: number } {
  if (!jobsReady(ctx.svc)) return { stuck: 0, oldestHours: 0 };
  const now = ctx.now.getTime();
  const ages = ctx.db
    .find('AiJobs', (j) => j.status === 'queued' || j.status === 'running')
    .map((j) => (now - Date.parse(j.created_at)) / 3600000)
    .filter((h) => h >= AI_STUCK_HOURS);
  return { stuck: ages.length, oldestHours: Math.floor(Math.max(0, ...ages)) };
}

/** A failed Gemini job is tried again after this long (overload, quota and bad-JSON replies pass). */
export const AI_RETRY_AFTER_MS = 20 * 60000;
/** Failures in a row before an essay waits for the teacher (button "Bắt đầu chấm (Gemini)"). */
export const AI_RETRY_MAX = 3;
/** Failures that trying again cannot fix. */
const FINAL_FAILURE = /đã gửi điểm|đã gỡ|chưa nộp|Không tìm thấy/i;

/**
 * Hourly, and from the classroom "Chấm ngay" button: queue Gemini again for essays still waiting whose
 * last job failed for a passing reason (03/12: two essays stayed without an AI draft after
 * "Gemini trả lời sai định dạng 3 lần"; before, they were retried only 6 hours after the automatic send time).
 * `essayIds` limits it to some essays; `force` skips the waiting time.
 */
export function retryFailedAiJobs(
  ctx: Ctx,
  opts: { essayIds?: string[]; force?: boolean } = {},
): number {
  if (!jobsReady(ctx.svc) || !aiConfig(ctx).hasGeminiKey) return 0;
  const only = opts.essayIds ? new Set(opts.essayIds) : null;
  const byEssay = new Map<
    string,
    Array<{ status: string; error: string; created_at: string; updated_at: string }>
  >();
  for (const j of ctx.db.all('AiJobs')) {
    if (only && !only.has(j.essay_id)) continue;
    const list = byEssay.get(j.essay_id) ?? [];
    list.push(j);
    byEssay.set(j.essay_id, list);
  }
  const now = ctx.now.getTime();
  let queued = 0;
  for (const [essayId, jobs] of byEssay) {
    jobs.sort((a, b) => a.created_at.localeCompare(b.created_at));
    const last = jobs[jobs.length - 1]!;
    if (last.status !== 'failed' || FINAL_FAILURE.test(last.error)) continue;
    if (!opts.force && now - Date.parse(last.updated_at) < AI_RETRY_AFTER_MS) continue;
    let inARow = 0;
    for (let i = jobs.length - 1; i >= 0 && jobs[i]!.status === 'failed'; i--) inARow++;
    if (inARow >= AI_RETRY_MAX && !opts.force) continue;
    const e = ctx.db.byId('Essays', essayId);
    if (!e || e.withdrawn_at || (e.status !== 'pending' && e.status !== 'in_review')) continue;
    ctx.db.insert('AiJobs', {
      id: ctx.svc.uuid(),
      essay_id: essayId,
      status: 'queued',
      step: '',
      error: '',
      warnings: '',
      usage_json: '',
      created_at: ctx.nowIso,
      updated_at: ctx.nowIso,
    });
    queued++;
  }
  if (queued) ctx.svc.jobs.runSoon('aiJob');
  return queued;
}

/** Time-driven: score queued essays one by one; schedules itself again if some are left. */
export function runAiJobs(svc: Services) {
  const start = Date.now();
  let done = 0;
  let failed = 0;
  if (!jobsReady(svc)) return { done, failed, left: 0 };
  for (;;) {
    if (Date.now() - start > JOB_BUDGET_MS) break;
    if (done + failed >= JOBS_PER_RUN) break;
    const job = withLock(svc, (ctx) => {
      const nowMs = ctx.now.getTime();
      // Jobs cut off by the 6-minute limit go back to the queue.
      for (const j of ctx.db.find('AiJobs', (x) => x.status === 'running')) {
        if (nowMs - Date.parse(j.updated_at) > STALE_MS) {
          ctx.db.update('AiJobs', (x) => x.id === j.id, {
            status: 'queued',
            updated_at: ctx.nowIso,
          });
        }
      }
      // Essays handed in earliest first, so each gets a result before its 24-hour automatic send.
      const submitted = (essayId: string) => ctx.db.byId('Essays', essayId)?.submitted_at || '9999';
      const next = ctx.db
        .find('AiJobs', (x) => x.status === 'queued')
        .sort(
          (a, b) =>
            submitted(a.essay_id).localeCompare(submitted(b.essay_id)) ||
            a.created_at.localeCompare(b.created_at),
        )[0];
      if (next)
        ctx.db.update('AiJobs', (x) => x.id === next.id, {
          status: 'running',
          updated_at: ctx.nowIso,
        });
      return next ?? null;
    });
    if (!job) break;
    try {
      scoreEssayWithAi(svc, job.essay_id, job.id);
      done++;
      // Gemini said "rate limited": stop here and let the per-minute window pass (next run in ~1 min).
      const after = withLock(svc, (ctx) => ctx.db.byId('AiJobs', job.id));
      if (after && /giới hạn số lượt/.test(String(after.warnings ?? ''))) break;
    } catch (err) {
      failed++;
      const message = err instanceof ApiError ? err.message : `Lỗi: ${(err as Error).message}`;
      withLock(svc, (ctx) =>
        ctx.db.update('AiJobs', (x) => x.id === job.id, {
          status: 'failed',
          error: message.slice(0, 500),
          updated_at: ctx.nowIso,
        }),
      );
    }
  }
  const left = withLock(svc, (ctx) => ctx.db.find('AiJobs', (x) => x.status === 'queued').length);
  if (left) svc.jobs.runSoon('aiJob');
  return { done, failed, left };
}

// ---------- Settings page ----------

function settingsView(ctx: Ctx) {
  const cfg = aiConfig(ctx);
  const latest = latestJobs(ctx);
  const counts = { queued: 0, running: 0, done: 0, failed: 0 };
  for (const [essayId, j] of latest) {
    if (!(j.status in counts)) continue;
    // A failure only counts while the essay still waits for scoring: once the teacher has sent the
    // score (or withdrew the essay) it needs no AI any more (09/12: "33 lỗi" were all such essays).
    if (j.status === 'failed') {
      const e = ctx.db.byId('Essays', essayId);
      if (!e || e.withdrawn_at || (e.status !== 'pending' && e.status !== 'in_review')) continue;
    }
    counts[j.status as keyof typeof counts]++;
  }
  return {
    hasGeminiKey: cfg.hasGeminiKey,
    geminiModel: cfg.geminiModel,
    rubric: cfg.rubric,
    samplesPerPrompt: cfg.samplesPerPrompt,
    autoDraft: cfg.autoDraft,
    calibrate: cfg.calibrate,
    autoSendHours: cfg.autoSendHours,
    accuracy: geminiAccuracy(ctx),
    sampleCount: activeSampleIds(ctx).size,
    jobsReady: jobsReady(ctx.svc),
    jobs: counts,
    // Backup AIs, in the order they are tried when Gemini fails. Keys are never sent to the browser.
    backups: BACKUP_AIS.map((b) => ({
      id: b.id,
      name: b.name,
      keyUrl: b.keyUrl,
      hasKey: Boolean(ctx.svc.props[b.keyProp]),
      model: setting(ctx, `ai_backup_model_${b.id}`, '') || b.defaultModel,
      defaultModel: b.defaultModel,
      vision: b.vision || Boolean(b.visionModel),
      keyHint: b.keyHint ?? '',
    })),
  };
}

/**
 * How far Gemini's own scores have been from the teacher's final scores, per task type (the
 * numbers the draft adjustment uses). Only task types with at least one scored essay.
 */
function geminiAccuracy(ctx: Ctx) {
  const src = sourceByName(ctx, 'gemini');
  if (!src) return [];
  return (Object.keys(TASK_TYPE_LABELS) as TaskType[])
    .map((taskType) => {
      const c = calibrationFor(ctx, taskType).find((x) => x.sourceId === src.id);
      return {
        taskType,
        label: TASK_TYPE_LABELS[taskType],
        samples: c?.samples ?? 0,
        bias: c?.bias ?? {},
        within: c?.within ?? {},
      };
    })
    .filter((a) => a.samples > 0);
}

/**
 * Monday report to the teacher: per task type, how far Gemini's scores were from the teacher's
 * final scores (+ = Gemini higher) and whether drafts are adjusted automatically yet. Sent once a
 * week (setting ai_report_week); nothing is sent before any essay has both scores.
 */
export function weeklyAiReport(ctx: Ctx): 'sent' | 'skipped' {
  const tz = adminTimezone(ctx);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(
    ctx.now,
  );
  const week = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(ctx.now);
  if (weekday !== 'Mon' || setting(ctx, 'ai_report_week', '') === week) return 'skipped';
  const rows = geminiAccuracy(ctx);
  const admins = ctx.db.find('Users', (u) => u.role === 'admin' && Boolean(u.email));
  if (!rows.length || !admins.length) return 'skipped';
  const calibrate = aiConfig(ctx).calibrate;
  const lines: string[] = [];
  for (const r of rows) {
    const auto = calibrate && r.samples >= CALIBRATE_MIN_SAMPLES;
    lines.push(
      `${r.label} — ${r.samples} bài có cả điểm Gemini và điểm thầy. ` +
        (auto
          ? 'Bản nháp đang được tự hiệu chỉnh theo độ lệch dưới đây.'
          : `Cần ít nhất ${CALIBRATE_MIN_SAMPLES} bài để tự hiệu chỉnh${calibrate ? '' : ' (đang tắt trong Cài đặt AI)'}.`),
    );
    for (const c of CRITERIA) {
      const b = (r.bias as Record<string, number | undefined>)[c];
      if (typeof b !== 'number' || Number.isNaN(b)) continue;
      const within = (r.within as Record<string, number | undefined>)[c];
      const way =
        Math.abs(b) < CALIBRATE_MIN_BIAS
          ? 'sát điểm thầy'
          : `Gemini ${b > 0 ? 'cao hơn' : 'thấp hơn'} thầy ${Math.abs(b).toFixed(2)} band`;
      lines.push(
        `  • ${criterionLabel(c, r.taskType)}: ${way}` +
          (typeof within === 'number' ? ` (${Math.round(within * 100)}% bài lệch ≤ 0.5)` : ''),
      );
    }
  }
  const subject = 'Báo cáo tuần: Gemini chấm Writing lệch bao nhiêu so với thầy';
  const html =
    `<p>Độ lệch trung bình giữa điểm Gemini và điểm cuối cùng của thầy (dấu + là Gemini chấm cao hơn):</p><pre style="font-family:Arial,Helvetica,sans-serif;font-size:14px;white-space:pre-wrap">${escapeHtml(lines.join('\n'))}</pre>` +
    '<p>Xem chi tiết ở trang Cài đặt AI trên web chấm Writing.</p>';
  for (const a of admins) {
    ctx.svc.mail.send({ to: a.email, subject, text: lines.join('\n'), html });
  }
  putSetting(ctx, 'ai_report_week', week);
  return 'sent';
}

const MODEL_RE = /^[a-z0-9][a-z0-9.\-_]{2,60}$/;
const BACKUP_MODEL_RE = /^[\w][\w.\-/:]{1,79}$/;

function saveSettings(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  // Keys copied from AI Studio can carry spaces/line breaks; newer keys may contain dots.
  const geminiKey = r.str('geminiKey', { max: 400, optional: true }).replace(/\s+/g, '');
  const clearGemini = r.has('clearGeminiKey') ? r.bool('clearGeminiKey') : false;
  const geminiModel = r.str('geminiModel', { max: 64, optional: true });
  const rubric = r.str('rubric', { max: MAX_RUBRIC, optional: true, trim: false });
  const autoSendHours = r.int('autoSendHours', { min: 0, max: 720, optional: true });
  const samples = r.int('samplesPerPrompt', {
    min: 0,
    max: MAX_SAMPLES_PER_PROMPT,
    optional: true,
  });
  if (geminiKey && !/^[\w.-]{20,300}$/.test(geminiKey))
    r.addError(
      'geminiKey',
      'Khoá Gemini API không đúng dạng — hãy chép lại đúng khoá từ aistudio.google.com/apikey',
    );
  if (geminiModel && !MODEL_RE.test(geminiModel))
    r.addError('geminiModel', 'Tên model không hợp lệ (ví dụ: gemini-flash-latest)');
  // Backup AIs: key_<id> (new key), clear_<id> (remove it), model_<id> (empty: the default model)
  const backupEdits = BACKUP_AIS.map((b) => {
    const key = r.str(`key_${b.id}`, { max: 400, optional: true }).replace(/\s+/g, '');
    const clear = r.has(`clear_${b.id}`) ? r.bool(`clear_${b.id}`) : false;
    const model = r.str(`model_${b.id}`, { max: 80, optional: true });
    if (key && !/^[\w.:-]{16,300}$/.test(key))
      r.addError(
        `key_${b.id}`,
        `Khoá ${b.name} không đúng dạng — chép lại đúng khoá từ ${b.keyUrl}`,
      );
    if (model && !BACKUP_MODEL_RE.test(model))
      r.addError(`model_${b.id}`, `Tên model ${b.name} không hợp lệ (ví dụ: ${b.defaultModel})`);
    // Sent empty: back to the default model
    const hasModel = typeof payload === 'object' && payload !== null && `model_${b.id}` in payload;
    return { b, key, clear, model, hasModel };
  });
  r.done();
  for (const e of backupEdits) {
    if (e.key) ctx.svc.setSecret(e.b.keyProp, e.key);
    else if (e.clear) ctx.svc.setSecret(e.b.keyProp, '');
    if (e.hasModel) putSetting(ctx, `ai_backup_model_${e.b.id}`, e.model);
  }
  if (geminiKey) ctx.svc.setSecret('GEMINI_API_KEY', geminiKey);
  else if (clearGemini) ctx.svc.setSecret('GEMINI_API_KEY', '');
  if (r.has('geminiModel')) putSetting(ctx, 'ai_gemini_model', geminiModel);
  if (r.has('rubric')) putSetting(ctx, 'ai_rubric', rubric);
  if (r.has('autoDraft')) putSetting(ctx, 'ai_auto_draft', r.bool('autoDraft') ? 'on' : 'off');
  if (r.has('calibrate')) putSetting(ctx, 'ai_calibrate', r.bool('calibrate') ? 'on' : 'off');
  if (samples !== null && samples !== undefined) putSetting(ctx, 'ai_samples', String(samples));
  if (autoSendHours !== null && autoSendHours !== undefined)
    putSetting(ctx, 'auto_send_hours', String(autoSendHours));
  return settingsView(ctx);
}

/** A tiny request to Gemini, to check the key and the model name. */
function testConnection(ctx: Ctx) {
  const cfg = aiConfig(ctx);
  if (!cfg.hasGeminiKey)
    return {
      gemini: { ok: false, message: 'Chưa nhập khoá Gemini API' },
      backups: testBackups(ctx),
    };
  let res: { status: number; text: string };
  try {
    [res] = ctx.svc.http.fetchAll([
      geminiRequest(
        ctx.svc,
        cfg.geminiModel,
        JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Reply with OK.' }] }] }),
      ),
    ]);
  } catch (err) {
    ctx.svc.log(`Gemini test failed: ${(err as Error)?.stack ?? String(err)}`);
    return { gemini: { ok: false, message: fetchFailure(err) } };
  }
  const x = readGeminiResponse(res.status, res.text);
  return {
    gemini: x.ok
      ? { ok: true, message: `Kết nối được (${cfg.geminiModel})` }
      : { ok: false, message: x.message },
    backups: testBackups(ctx),
  };
}

/** One tiny request to each backup AI that has a key. */
function testBackups(ctx: Ctx): Array<{ id: string; name: string; ok: boolean; message: string }> {
  return backupAis(ctx).map((b) => {
    try {
      const [res] = ctx.svc.http.fetchAll([
        {
          url: b.url,
          headers: backupAiHeaders(b, ctx.svc.props[b.keyProp] ?? ''),
          body: openAiRequestBody({
            model: b.model,
            system: 'Reply with a JSON object.',
            turns: [{ role: 'user', text: 'Reply with {"ok": true}.' }],
            vision: false,
          }),
        },
      ]);
      const x = readOpenAiResponse(b.name)(res!.status, res!.text);
      return x.ok
        ? { id: b.id, name: b.name, ok: true, message: `Kết nối được (${b.model})` }
        : { id: b.id, name: b.name, ok: false, message: x.message };
    } catch (err) {
      return { id: b.id, name: b.name, ok: false, message: fetchFailure(err) };
    }
  });
}

function scoreOne(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  const essayId = r.id('essayId');
  r.done();
  return scoreEssayWithAi(ctx.svc, essayId);
}

export const aiActions: Record<string, ActionDef> = {
  'admin.ai.settings': { write: false, handler: (ctx) => settingsView(ctx) },
  'admin.ai.saveSettings': { write: true, handler: (ctx, p) => saveSettings(ctx, p) },
  'admin.ai.test': { write: false, handler: (ctx) => testConnection(ctx) },
  // No script lock while Gemini answers (a minute or two); results are written under the lock.
  'admin.ai.score': { write: false, handler: (ctx, p) => scoreOne(ctx, p) },
  'admin.ai.queue': { write: true, handler: (ctx, p) => queueEssays(ctx, p) },
};
