// Admin queue, scoring page data, Claude drafts, external tool feedback.
import { aiQueueHealth } from '../aiScoring';
import { overallBand } from '../../../shared/band';
import { BATCH_MAX, parseClaudeReply } from '../../../shared/claude';
import {
  CRITERIA,
  diagramTypeLabel,
  essayTypeLabel,
  LIMITS,
  TASK_TYPE_LABELS,
  TASK_TYPES,
  type TaskType,
} from '../../../shared/constants';
import { placeExcerpts } from '../../../shared/excerpt';
import { essayFlags, isHeld, setHold } from '../essayChecks';
import { PROMPT_KEY_RE, promptKey, promptLabel } from '../../../shared/promptKey';
import { latestJobs } from '../aiScoring';
import { approveMany, previewOverall } from '../autoSend';
import { calibrationFor, isSample, setSample } from '../calibration';
import { essayLabel } from '../category';
import { ApiError, bool, type Ctx, type EssayRow, num, parseJson } from '../context';
import { clearDashboardCache } from '../dashboardCache';
import { MAX_CELL } from '../db';
import { archiveEssay } from '../drive';
import type { ActionDef } from '../router';
import type { Row } from '../schema';
import { Reader } from '../validate';
import { suspicionFor, suspicionStats } from './suspicion';
import { resultSent, writingPartner } from '../writingPair';
import {
  errorsView,
  essayDetail,
  resultActivity,
  rewriteRequestFor,
  rewriteView,
  scoreView,
} from '../views';

export type QueueStatus = 'new' | 'claude_pasted' | 'in_review' | 'drive_failed' | 'scored';

export function queueStatus(ctx: Ctx, essay: EssayRow): QueueStatus {
  if (essay.status === 'scored') return 'scored';
  if (essay.drive_sync_status === 'failed') return 'drive_failed';
  if (essay.status === 'in_review') return 'in_review';
  if (ctx.db.findOne('Drafts', (d) => d.essay_id === essay.id && d.kind === 'initial')) {
    return 'claude_pasted';
  }
  return 'new';
}

function loadEssay(ctx: Ctx, id: string): EssayRow {
  const essay = ctx.db.byId('Essays', id);
  if (!essay) throw new ApiError('not_found', 'Essay not found.');
  return essay;
}

/** Prompt keys of submitted essays, worked out once per request. */
function promptKeys(ctx: Ctx): Map<string, string> {
  const keys = new Map<string, string>();
  for (const e of ctx.db.find('Essays', (x) => x.status !== 'draft')) {
    keys.set(e.id, promptKey(e.prompt));
  }
  return keys;
}

/** Prompts answered by two or more submitted essays, most answered first. */
function promptGroups(ctx: Ctx, keys: Map<string, string>, include: string) {
  const groups = new Map<string, { key: string; label: string; count: number }>();
  for (const e of ctx.db.find('Essays', (x) => x.status !== 'draft')) {
    const key = keys.get(e.id);
    if (!key) continue;
    const g = groups.get(key);
    if (g) g.count++;
    else groups.set(key, { key, label: promptLabel(e.prompt), count: 1 });
  }
  return [...groups.values()]
    .filter((g) => g.count >= 2 || g.key === include)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** Classroom class and assignment of each essay sent by the class system (by essay id). */
function portalLinks(ctx: Ctx): Map<string, Row<'PortalLinks'>> {
  if (!ctx.svc.spreadsheet.getSheetByName('PortalLinks')) return new Map();
  return new Map(ctx.db.all('PortalLinks').map((l) => [l.essay_id, l]));
}

/**
 * "Lớp học": each class with its assignments (newest first by latest submission), with how many
 * essays each has and how many still wait for a score.
 */
function portalClassList(ctx: Ctx, links: Map<string, Row<'PortalLinks'>>) {
  const classes = new Map<
    string,
    Map<
      string,
      { courseworkId: string; title: string; total: number; waiting: number; last: string }
    >
  >();
  for (const e of ctx.db.all('Essays')) {
    const l = links.get(e.id);
    if (!l || !l.class_label || !l.coursework_id || e.status === 'draft') continue;
    if (e.withdrawn_at && e.status !== 'scored') continue;
    const byCw = classes.get(l.class_label) ?? new Map();
    classes.set(l.class_label, byCw);
    const a = byCw.get(l.coursework_id) ?? {
      courseworkId: l.coursework_id,
      title: l.assignment || '(không tên)',
      total: 0,
      waiting: 0,
      last: '',
    };
    a.total++;
    if (e.status !== 'scored') a.waiting++;
    if (e.submitted_at > a.last) a.last = e.submitted_at;
    byCw.set(l.coursework_id, a);
  }
  return [...classes.entries()]
    .map(([label, byCw]) => ({
      label,
      assignments: [...byCw.values()]
        .sort((x, y) => y.last.localeCompare(x.last))
        .map(({ last: _last, ...a }) => a),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Overall band for the queue: the sent score, else what would be sent (saved form / AI result). */
function queueScore(
  ctx: Ctx,
  e: EssayRow,
  qs: string,
): { overall: number; source: 'final' | 'teacher' | 'ai' } | null {
  if (qs === 'scored') {
    const s = ctx.db.findOne('Scores', (x) => x.essay_id === e.id);
    const o = s ? num(s.overall) : null;
    return o === null ? null : { overall: o, source: 'final' };
  }
  try {
    return previewOverall(ctx, e);
  } catch {
    return null;
  }
}

function queue(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  const taskType = r.oneOf('taskType', TASK_TYPES, true);
  const studentId = r.id('studentId', true);
  const assignmentId = r.id('assignmentId', true);
  const status = r.oneOf(
    'status',
    ['new', 'claude_pasted', 'in_review', 'drive_failed', 'scored', 'all'] as const,
    true,
  );
  const prompt = r.str('promptKey', { max: 16, optional: true });
  if (prompt && !PROMPT_KEY_RE.test(prompt)) r.addError('promptKey', 'Invalid prompt');
  // "Lớp học": a Google Classroom class and one of its assignments (essays from the class system)
  const classLabel = r.str('classLabel', { max: 200, optional: true });
  const courseworkId = r.str('courseworkId', { max: 64, optional: true });
  r.done();
  const links = portalLinks(ctx);
  const linkOf = (id: string) => links.get(id);
  // One assignment: its whole history (waiting and scored) unless a status is chosen
  const effStatus = status || (courseworkId ? 'all' : '');
  const users = new Map(ctx.db.all('Users').map((u) => [u.id, u]));
  const assignments = new Map(ctx.db.all('Assignments').map((a) => [a.id, a]));
  const keys = promptKeys(ctx);
  const ai = latestJobs(ctx);
  const listed = ctx.db
    .find('Essays', (e) => {
      if (e.status === 'draft') return false;
      if (e.withdrawn_at && e.status !== 'scored') return false;
      if (effStatus !== 'scored' && effStatus !== 'all' && e.status === 'scored') return false;
      if (classLabel && linkOf(e.id)?.class_label !== classLabel) return false;
      if (courseworkId && linkOf(e.id)?.coursework_id !== courseworkId) return false;
      if (taskType && e.task_type !== taskType) return false;
      if (studentId && e.student_id !== studentId) return false;
      if (assignmentId && e.assignment_id !== assignmentId) return false;
      if (prompt && keys.get(e.id) !== prompt) return false;
      return true;
    })
    .map((e) => ({ essay: e, qs: queueStatus(ctx, e) }))
    .filter((x) => !effStatus || effStatus === 'all' || x.qs === effStatus);
  const flagged = essayFlags(
    ctx,
    listed.filter((x) => x.qs !== 'scored').map((x) => x.essay),
  );
  const items = listed.map(({ essay: e, qs }) => ({
    flags: (flagged.get(e.id) ?? []).map((f) => f.text),
    autoSendHeld: qs !== 'scored' && isHeld(ctx, e.id),
    id: e.id,
    studentId: e.student_id,
    studentName: users.get(e.student_id)?.name ?? '(deleted)',
    taskType: e.task_type,
    mode: e.mode,
    topic: essayLabel(ctx, e),
    submittedAt: e.submitted_at,
    scoredAt: e.scored_at || null,
    wordCount: num(e.word_count) ?? 0,
    queueStatus: qs,
    isRewrite: Boolean(e.parent_essay_id),
    uploadedByAdmin: e.source === 'admin',
    assignmentId: e.assignment_id || null,
    assignmentTitle: assignments.get(e.assignment_id)?.title ?? null,
    overTime: bool(e.over_time),
    pasteAttempts: num(e.paste_attempts) ?? 0,
    activity: qs === 'scored' ? resultActivity(ctx, e) : null,
    ai: ai.get(e.id) ?? null,
    score: queueScore(ctx, e, qs),
    classLabel: linkOf(e.id)?.class_label || null,
    classAssignment: linkOf(e.id)?.assignment || null,
  }));
  // Oldest first; recently scored essays newest first.
  items.sort((a, b) =>
    status === 'scored'
      ? (b.scoredAt ?? '').localeCompare(a.scoredAt ?? '')
      : a.submittedAt.localeCompare(b.submittedAt),
  );
  const emailQueued = ctx.db.find('EmailEvents', (e) => e.status === 'queued').length;
  const emailFailed = ctx.db.find(
    'EmailEvents',
    (e) =>
      e.status === 'failed' &&
      !ctx.db.findOne(
        'EmailEvents',
        (x) => x.idempotency_key === e.idempotency_key && x.status === 'sent',
      ),
  ).length;
  return {
    items,
    students: ctx.db
      .find('Users', (u) => u.role !== 'admin')
      .map((u) => ({ id: u.id, name: u.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    assignments: [...assignments.values()].map((a) => ({ id: a.id, title: a.title })),
    prompts: promptGroups(ctx, keys, prompt),
    portalClasses: portalClassList(ctx, links),
    emailQueued,
    emailFailed,
    aiStuck: aiQueueHealth(ctx),
  };
}

/** The student's most frequent error categories in the last 30 days (excluding this essay). */
export function recurringErrors(ctx: Ctx, studentId: string, excludeEssayId: string, days = 30) {
  const since = ctx.now.getTime() - days * 86400000;
  const recent = new Set(
    ctx.db
      .find(
        'Essays',
        (e) =>
          e.student_id === studentId &&
          e.id !== excludeEssayId &&
          e.status === 'scored' &&
          Date.parse(e.scored_at || e.submitted_at) >= since,
      )
      .map((e) => e.id),
  );
  const labels = new Map(ctx.db.all('ErrorCategories').map((c) => [c.id, c.label]));
  const counts = new Map<string, number>();
  for (const row of ctx.db.find('ErrorLog', (x) => recent.has(x.essay_id))) {
    const label = labels.get(row.category_id) ?? 'Uncategorised';
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category))
    .slice(0, 5);
}

function sourceFeedbackView(row: Row<'SourceFeedback'>) {
  return {
    id: row.id,
    sourceId: row.source_id,
    scores: {
      task: num(row.criterion_1),
      coherence: num(row.criterion_2),
      lexical: num(row.criterion_3),
      grammar: num(row.criterion_4),
    },
    overall: num(row.overall),
    feedbackText: row.feedback_text,
    createdAt: row.created_at,
  };
}

function latestDraft(ctx: Ctx, essayId: string, kind: 'initial' | 'reconcile' | 'ai') {
  const d = ctx.db
    .find('Drafts', (x) => x.essay_id === essayId && x.kind === kind)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return d
    ? {
        id: d.id,
        rawText: d.raw_text,
        parsed: parseJson(d.parsed_json, null),
        createdAt: d.created_at,
      }
    : null;
}

function writingPairView(ctx: Ctx, essay: EssayRow) {
  const other = writingPartner(ctx, essay);
  if (!other) return null;
  const score = other.status === 'scored' ? scoreView(ctx, other.id) : null;
  return {
    id: other.id,
    taskTypeLabel: TASK_TYPE_LABELS[other.task_type as TaskType] ?? other.task_type,
    status: other.status,
    overall: score ? score.overall : null,
    resultSent: resultSent(ctx, other.id),
  };
}

function adminEssay(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  const id = r.id('id');
  r.done();
  const essay = loadEssay(ctx, id);
  const student = ctx.db.byId('Users', essay.student_id);
  const parent = essay.parent_essay_id ? ctx.db.byId('Essays', essay.parent_essay_id) : undefined;
  const classLabel = student ? (ctx.db.byId('Classes', student.class)?.label ?? '') : '';
  const assignment = essay.assignment_id
    ? ctx.db.byId('Assignments', essay.assignment_id)
    : undefined;
  const rr = rewriteRequestFor(ctx, essay.id);
  return {
    // Admin sees the working score and errors even before Submit score.
    essay: {
      ...essayDetail(ctx, essay),
      score: scoreView(ctx, essay.id),
      errors: errorsView(ctx, essay.id),
      rewrite: rewriteView(ctx, rr),
      driveStatus: essay.drive_sync_status,
      driveFolderId: essay.drive_folder_id,
      flags:
        essay.status === 'scored'
          ? []
          : (essayFlags(ctx, [essay]).get(essay.id) ?? []).map((f) => f.text),
      autoSendHeld: essay.status !== 'scored' && isHeld(ctx, essay.id),
      queueStatus: queueStatus(ctx, essay),
      startedAt: essay.started_at || null,
      withdrawnAt: essay.withdrawn_at || null,
    },
    student: student
      ? { id: student.id, name: student.name, email: student.email, className: classLabel }
      : null,
    assignment: assignment ? { id: assignment.id, title: assignment.title } : null,
    /** Writing Task 1/2 handed in together on Classroom: the other task (one email for both). */
    writingPair: writingPairView(ctx, essay),
    parent: parent
      ? {
          id: parent.id,
          prompt: parent.prompt,
          body: parent.body,
          submittedAt: parent.submitted_at,
          score: scoreView(ctx, parent.id),
          errors: errorsView(ctx, parent.id),
        }
      : null,
    claudeDraft: latestDraft(ctx, essay.id, 'initial'),
    /** Gemini's own draft (essays scored by AI without a Claude draft). */
    aiDraft: latestDraft(ctx, essay.id, 'ai'),
    reconcile: latestDraft(ctx, essay.id, 'reconcile'),
    sourceFeedback: ctx.db
      .find('SourceFeedback', (x) => x.essay_id === essay.id)
      .map(sourceFeedbackView),
    sources: ctx.db
      .all('FeedbackSources')
      .map((s) => ({ id: s.id, name: s.name, active: bool(s.active) })),
    calibration: calibrationFor(ctx, essay.task_type),
    categories: ctx.db.all('ErrorCategories').map((c) => ({
      id: c.id,
      criterion: c.criterion,
      label: c.label,
      active: bool(c.active),
    })),
    topics: ctx.db.all('Topics').map((t) => ({ id: t.id, label: t.label, active: bool(t.active) })),
    recurringErrors: recurringErrors(ctx, essay.student_id, essay.id),
    isSample: isSample(ctx, essay.id),
    samePrompt: samePrompt(ctx, essay),
    /** "Mức nghi ngờ" (teacher only) and how often the teacher agreed with it. */
    suspicion: suspicionFor(ctx, essay),
    suspicionStats: suspicionStats(ctx),
    emailEvents: ctx.db
      .find('EmailEvents', (e) => e.essay_id === essay.id)
      .map((e) => ({
        id: e.id,
        type: e.type,
        status: e.status,
        error: e.error,
        createdAt: e.created_at,
        key: e.idempotency_key,
      })),
  };
}

function insertClaudeDraft(ctx: Ctx, essayId: string, rawText: string, parsedJson: string) {
  return ctx.db.insert('Drafts', {
    id: ctx.svc.uuid(),
    essay_id: essayId,
    kind: 'initial',
    raw_text: rawText,
    // The raw reply can always be parsed again, so drop the parsed copy if it would not fit a cell.
    parsed_json: parsedJson.length < MAX_CELL ? parsedJson : '',
    created_at: ctx.nowIso,
  });
}

function saveClaudeDraft(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  const essayId = r.id('essayId');
  const rawText = r.str('rawText', { max: LIMITS.rawText, trim: false });
  r.done();
  const essay = loadEssay(ctx, essayId);
  const parsed = parseClaudeReply(rawText);
  if (!parsed.ok) {
    throw new ApiError('bad_request', 'The Claude reply is not valid.', {
      rawText: parsed.errors.join(' '),
    });
  }
  const draft = insertClaudeDraft(ctx, essay.id, rawText, JSON.stringify(parsed.value));
  return { id: draft.id, createdAt: draft.created_at };
}

/** What "Copy batch for Claude" needs for each chosen essay, in one request. */
function batchPrompt(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  const essayIds = r.ids('essayIds', BATCH_MAX);
  r.done();
  if (essayIds.length === 0) throw new ApiError('bad_request', 'Choose at least one essay.');
  return {
    essays: essayIds.map((id) => {
      const essay = loadEssay(ctx, id);
      if (essay.status === 'draft') throw new ApiError('conflict', 'Drafts cannot be scored.');
      if (essay.withdrawn_at) throw new ApiError('conflict', 'Bài này đã gỡ khỏi hàng chờ.');
      if (essay.task_type !== 'task2') {
        throw new ApiError(
          'conflict',
          'Task 1 essays need their chart image: score them one by one.',
        );
      }
      return {
        essayId: essay.id,
        studentName: ctx.db.byId('Users', essay.student_id)?.name ?? '(deleted)',
        taskType: 'task2' as const,
        prompt: essay.prompt,
        topic: ctx.db.byId('Topics', essay.topic_id)?.label ?? '',
        essayType: essayTypeLabel(essay.essay_type),
        diagramType: diagramTypeLabel(essay.diagram_type),
        wordCount: num(essay.word_count) ?? 0,
        body: essay.body,
        recurringErrors: recurringErrors(ctx, essay.student_id, essay.id),
      };
    }),
  };
}

/** Save the Claude drafts from one batch answer. Every reply is checked before anything is saved. */
function saveClaudeDrafts(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  const rows = r.array('drafts', BATCH_MAX).map((raw, i) => {
    const d = new Reader(raw);
    const essayId = d.id('essayId');
    const rawText = d.str('rawText', { max: LIMITS.rawText, trim: false });
    r.absorb(`drafts[${i}]`, d);
    return { essayId, rawText };
  });
  if (rows.length === 0) r.addError('drafts', 'Required');
  if (new Set(rows.map((d) => d.essayId)).size !== rows.length)
    r.addError('drafts', 'Each essay may appear only once');
  r.done();
  const checked = rows.map((d) => {
    const essay = loadEssay(ctx, d.essayId);
    const parsed = parseClaudeReply(d.rawText);
    if (!parsed.ok) {
      throw new ApiError('bad_request', 'A Claude reply is not valid.', {
        [`drafts.${essay.id}`]: parsed.errors.join(' '),
      });
    }
    // Excerpts that are not in this essay's text suggest the answer belongs to another essay.
    const unplaced = placeExcerpts(
      essay.body,
      parsed.value.errors.map((e) => e.excerpt),
    ).filter((span) => !span).length;
    return {
      essay,
      rawText: d.rawText,
      parsedJson: JSON.stringify(parsed.value),
      errors: parsed.value.errors.length,
      unplaced,
    };
  });
  return {
    saved: checked.map((c) => ({
      essayId: c.essay.id,
      createdAt: insertClaudeDraft(ctx, c.essay.id, c.rawText, c.parsedJson).created_at,
      errors: c.errors,
      unplaced: c.unplaced,
    })),
  };
}

function saveReconcile(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  const essayId = r.id('essayId');
  const rawText = r.str('rawText', { max: LIMITS.rawText, trim: false });
  r.done();
  loadEssay(ctx, essayId);
  const draft = ctx.db.insert('Drafts', {
    id: ctx.svc.uuid(),
    essay_id: essayId,
    kind: 'reconcile',
    raw_text: rawText,
    parsed_json: '',
    created_at: ctx.nowIso,
  });
  return { id: draft.id, createdAt: draft.created_at };
}

function saveSourceFeedback(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  const essayId = r.id('essayId');
  const sourceId = r.id('sourceId');
  const scores = r.object('scores', true);
  const values = CRITERIA.map((c) => (scores ? scores.band(c, true) : null));
  if (scores) r.absorb('scores', scores);
  let overall = r.band('overall', true);
  const feedbackText = r.str('feedbackText', { max: LIMITS.rawText, optional: true, trim: false });
  r.done();
  const essay = loadEssay(ctx, essayId);
  if (!ctx.db.byId('FeedbackSources', sourceId)) throw new ApiError('not_found', 'Unknown source.');
  if (overall === null && values.every((v) => v !== null))
    overall = overallBand(values as number[]);
  const fields = {
    criterion_1: values[0] ?? '',
    criterion_2: values[1] ?? '',
    criterion_3: values[2] ?? '',
    criterion_4: values[3] ?? '',
    overall: overall ?? '',
    feedback_text: feedbackText,
  };
  const existing = ctx.db.findOne(
    'SourceFeedback',
    (x) => x.essay_id === essay.id && x.source_id === sourceId,
  );
  if (existing) {
    ctx.db.update('SourceFeedback', (x) => x.id === existing.id, fields);
  } else {
    ctx.db.insert('SourceFeedback', {
      id: ctx.svc.uuid(),
      essay_id: essay.id,
      source_id: sourceId,
      created_at: ctx.nowIso,
      ...fields,
    });
  }
  if (essay.status === 'scored') clearDashboardCache(ctx, essay.student_id);
  const row = ctx.db.findOne(
    'SourceFeedback',
    (x) => x.essay_id === essay.id && x.source_id === sourceId,
  )!;
  return sourceFeedbackView(row);
}

/** How many submitted essays (this one included) answer the same prompt. */
function samePrompt(ctx: Ctx, essay: EssayRow): { key: string; count: number } | null {
  const key = promptKey(essay.prompt);
  if (!key) return null;
  const count = ctx.db.find(
    'Essays',
    (e) => (e.status !== 'draft' || e.id === essay.id) && promptKey(e.prompt) === key,
  ).length;
  return { key, count };
}

/** Full text of up to READ_MAX essays for the Read all page, in the order asked for. */
export const READ_MAX = 20;

function readEssays(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  const ids = r.ids('ids', READ_MAX);
  r.done();
  const users = new Map(ctx.db.all('Users').map((u) => [u.id, u]));
  const classes = new Map(ctx.db.all('Classes').map((c) => [c.id, c.label]));
  const assignments = new Map(ctx.db.all('Assignments').map((a) => [a.id, a.title]));
  return {
    items: ids
      .map((id) => ctx.db.byId('Essays', id))
      .filter((e): e is EssayRow => Boolean(e) && e!.status !== 'draft')
      .map((e) => {
        const student = users.get(e.student_id);
        const qs = queueStatus(ctx, e);
        return {
          id: e.id,
          studentName: student?.name ?? '(deleted)',
          className: (student && classes.get(student.class)) || '',
          taskType: e.task_type,
          topic: essayLabel(ctx, e),
          prompt: e.prompt,
          body: e.body,
          wordCount: num(e.word_count) ?? 0,
          submittedAt: e.submitted_at,
          hasImage: Boolean(e.image_file_id),
          queueStatus: qs,
          overall: qs === 'scored' ? (scoreView(ctx, e.id)?.overall ?? null) : null,
          isRewrite: Boolean(e.parent_essay_id),
          assignmentTitle: assignments.get(e.assignment_id) ?? null,
        };
      }),
  };
}

function retryDrive(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  const essayId = r.id('essayId');
  r.done();
  const essay = loadEssay(ctx, essayId);
  if (essay.status === 'draft') throw new ApiError('conflict', 'Drafts are not copied to Drive.');
  return { driveStatus: archiveEssay(ctx, essay.id) };
}

function toggleSample(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  const essayId = r.id('essayId');
  const sample = r.bool('sample');
  r.done();
  loadEssay(ctx, essayId);
  setSample(ctx, essayId, sample ? 'manual' : 'excluded');
  return { sample };
}

/**
 * Take an essay out of the marking queue without scoring it (e.g. old homework sent by the class
 * system), or put it back. Scored essays cannot be withdrawn.
 */
function withdrawEssay(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  const essayId = r.id('essayId');
  const restore = r.has('restore') ? r.bool('restore') : false;
  r.done();
  const essay = loadEssay(ctx, essayId);
  if (essay.status === 'draft') throw new ApiError('conflict', 'Bài nháp chưa nộp.');
  if (essay.status === 'scored') throw new ApiError('conflict', 'Bài đã gửi điểm, không gỡ được.');
  const withdrawnAt = restore ? '' : ctx.now.toISOString();
  ctx.db.update('Essays', (e) => e.id === essay.id, { withdrawn_at: withdrawnAt });
  return { withdrawnAt: withdrawnAt || null };
}

/** Keep an essay's result from being sent automatically (the teacher sends it), or allow it again. */
function autoSendHold(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  const ids = r.has('essayIds')
    ? (Array.isArray(r.raw('essayIds')) ? (r.raw('essayIds') as unknown[]) : [])
        .map(String)
        .filter((x) => /^[\w-]{8,64}$/.test(x))
        .slice(0, 300)
    : [r.id('essayId')];
  const hold = r.bool('hold');
  r.done();
  let n = 0;
  for (const id of ids) {
    const essay = ctx.db.byId('Essays', id);
    if (!essay || essay.status === 'scored') continue;
    setHold(ctx, id, hold);
    n++;
  }
  return { changed: n, hold };
}

export const adminActions: Record<string, ActionDef> = {
  'admin.essays.autoSendHold': { write: true, handler: (ctx, p) => autoSendHold(ctx, p) },
  'admin.queue': { write: false, handler: (ctx, p) => queue(ctx, p) },
  'admin.approveMany': {
    write: true,
    handler: (ctx, p) => {
      const r = new Reader(p);
      const ids = r.ids('essayIds', 50);
      r.done();
      return approveMany(ctx, ids);
    },
  },
  'admin.essay': { write: false, handler: (ctx, p) => adminEssay(ctx, p) },
  'admin.readEssays': { write: false, handler: (ctx, p) => readEssays(ctx, p) },
  'admin.essayImage': {
    write: false,
    handler: (ctx, p) => {
      const r = new Reader(p);
      const id = r.id('essayId');
      r.done();
      const essay = loadEssay(ctx, id);
      if (!essay.image_file_id) throw new ApiError('not_found', 'This essay has no image.');
      const f = ctx.svc.drive.readFile(essay.image_file_id);
      return { mimeType: f.mimeType, base64: f.base64 };
    },
  },
  'admin.saveClaudeDraft': { write: true, handler: (ctx, p) => saveClaudeDraft(ctx, p) },
  'admin.batchPrompt': { write: false, handler: (ctx, p) => batchPrompt(ctx, p) },
  'admin.saveClaudeDrafts': { write: true, handler: (ctx, p) => saveClaudeDrafts(ctx, p) },
  'admin.saveReconcile': { write: true, handler: (ctx, p) => saveReconcile(ctx, p) },
  'admin.saveSourceFeedback': { write: true, handler: (ctx, p) => saveSourceFeedback(ctx, p) },
  'admin.retryDrive': { write: true, handler: (ctx, p) => retryDrive(ctx, p) },
  'admin.setSample': { write: true, handler: (ctx, p) => toggleSample(ctx, p) },
  'admin.essays.withdraw': { write: true, handler: (ctx, p) => withdrawEssay(ctx, p) },
};
