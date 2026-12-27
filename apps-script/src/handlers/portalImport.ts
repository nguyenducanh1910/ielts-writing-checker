// IELTS Harper Portal, server to server:
// - portal.essays.import: essays written in the portal (the daily task and students' own
//   questions) join the normal queue and scoring flow, like an essay added by the teacher.
//   A retried request with the same submissionId returns the essay created the first time.
// - portal.signin: a one-time login link for a student signed in to the portal, so they open
//   Harper without logging in again. Never for an admin account.
// - portal.classes.ensure: a new Google Classroom class the teacher started tracking in the
//   portal. Creates the class (or reuses one with the same label) and puts its students in it
//   (only students without a class yet; never admins). Safe to repeat as students join.
//
// The portal's Apps Script sends the shared secret (Script Property PORTAL_SECRET here,
// HARPER_SECRET in the portal). Browsers never see it.
import { AI_STUCK_HOURS, aiQueueHealth, latestJobs, retryFailedAiJobs } from '../aiScoring';
import { LIMITS, TASK_TYPES, type TaskType } from '../../../shared/constants';
import { checkImage } from '../../../shared/image';
import { countWords } from '../../../shared/wordCount';
import { categoryColumns, readCategory } from '../category';
import { newToken, takeRate } from '../auth';
import { adminTimezone, ApiError, appUrl, bool, type Ctx } from '../context';
import { saveUploadedImage } from '../drive';
import type { ActionDef } from '../router';
import { SCHEMA } from '../schema';
import { Reader } from '../validate';
import { resultLocked, scoreView } from '../views';
import { queueAutoDraft } from '../aiScoring';
import { finalizeSubmission, MAX_PRACTICE_SECONDS } from './essays';

/** Compares two strings in time that does not depend on where they first differ. */
function sameSecret(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

/** Reads and checks the shared secret first, before any other field. */
function checkSecret(ctx: Ctx, r: Reader) {
  const expected = ctx.svc.props.PORTAL_SECRET ?? '';
  const secret = r.str('secret', { max: 200 });
  if (expected.length < 32 || !sameSecret(secret, expected)) {
    throw new ApiError('forbidden', 'Not allowed.');
  }
}

/** The Harper student with this email; created when they have no account yet. */
function portalStudent(ctx: Ctx, email: string, name: string) {
  const student = ctx.db.findOne('Users', (u) => u.email.toLowerCase() === email);
  if (student && student.role === 'admin') {
    throw new ApiError('bad_request', 'This email belongs to an admin account.');
  }
  if (student) return student;
  // A portal student without a Harper account: create one (they can also log in to Harper
  // directly later with this email).
  return ctx.db.insert('Users', {
    id: ctx.svc.uuid(),
    name,
    email,
    class: '',
    role: 'student',
    target_band: '',
    exam_date: '',
    timezone: adminTimezone(ctx),
    consent_at: '',
    created_at: ctx.nowIso,
  });
}

/** One-time login links from the portal live 2 minutes (the browser opens them at once). */
export const PORTAL_SIGNIN_MINUTES = 2;
const PORTAL_SIGNINS_PER_HOUR = 60;
/** Paths inside Harper the link may open after logging in, e.g. /essays/abc-123. */
const NEXT_PATH = /^\/[A-Za-z0-9/_-]{0,100}$/;

function signIn(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  checkSecret(ctx, r);
  const email = r.email('studentEmail');
  const name = r.str('studentName', { max: LIMITS.name, min: 1 });
  const next = r.str('next', { max: 101, optional: true });
  if (next && !NEXT_PATH.test(next)) r.addError('next', 'Not a page of IELTS Harper.');
  r.done();
  const rateKey = `rl:portal-signin:${ctx.svc.sha256Hex(email).slice(0, 32)}`;
  if (!takeRate(ctx, rateKey, PORTAL_SIGNINS_PER_HOUR)) {
    throw new ApiError('limit', 'Too many logins from the portal. Please try again later.');
  }
  const student = portalStudent(ctx, email, name);
  const token = newToken(ctx);
  ctx.db.insert('LoginTokens', {
    token_hash: ctx.svc.sha256Hex(token),
    user_id: student.id,
    expires_at: new Date(ctx.now.getTime() + PORTAL_SIGNIN_MINUTES * 60000).toISOString(),
    used_at: '',
  });
  const query = `token=${encodeURIComponent(token)}${next ? `&next=${encodeURIComponent(next)}` : ''}`;
  return { url: appUrl(ctx, `/auth?${query}`) };
}

function importEssay(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  checkSecret(ctx, r);
  const submissionId = r.str('submissionId', { min: 8, max: 64 });
  const email = r.email('studentEmail');
  const name = r.str('studentName', { max: LIMITS.name, min: 1 });
  const taskType = r.oneOf('taskType', TASK_TYPES) as TaskType;
  const category = readCategory(ctx, r, taskType, { activeTopicsOnly: false });
  const prompt = r.str('prompt', { max: LIMITS.prompt, min: 10 });
  const body = r.str('body', { max: LIMITS.body, trim: false });
  const mode = r.oneOf('mode', ['practice', 'test'] as const) as 'practice' | 'test';
  const startedAt = r.isoTime('startedAt', true);
  // When the student submitted (a retried request can arrive later): used for test timing.
  const submittedAt = r.isoTime('submittedAt', true);
  const autoSubmitted = r.has('autoSubmitted') ? r.bool('autoSubmitted') : false;
  const pasteAttempts = r.int('pasteAttempts', { min: 0, max: 10000, optional: true }) ?? 0;
  // Practice: seconds spent writing, counted by the portal page (shown as Time spent).
  const timeSpent = r.int('timeSpentSeconds', {
    min: 0,
    max: MAX_PRACTICE_SECONDS,
    optional: true,
  });
  const imageR = r.object('image', true);
  let image: { base64: string; mimeType: string; name: string } | null = null;
  if (imageR) {
    image = {
      base64: imageR.str('base64', { max: 7_100_000 }),
      mimeType: imageR.str('mimeType', { max: 20 }),
      name: (imageR.str('name', { max: 120, optional: true }) || 'chart').replace(/[^\w .-]/g, '_'),
    };
    r.absorb('image', imageR);
    const problem = checkImage(image);
    if (problem) r.addError('image', problem);
  }
  if (taskType === 'task1_academic' && !image) {
    r.addError('image', 'Task 1 Academic needs the chart or diagram image.');
  }
  if (taskType === 'task2' && image) r.addError('image', 'Task 2 essays do not have an image');
  if (mode === 'test' && !startedAt) {
    r.addError('startedAt', 'Test mode needs the start time.');
  }
  r.done();

  const source = `portal:${submissionId}`;
  const existing = ctx.db.findOne('Essays', (e) => e.source === source);
  if (existing) return { essayId: existing.id, duplicate: true };

  const student = portalStudent(ctx, email, name);
  const essay = ctx.db.insert('Essays', {
    id: ctx.svc.uuid(),
    student_id: student.id,
    parent_essay_id: '',
    mode,
    assignment_id: '',
    started_at: mode === 'test' ? new Date(startedAt).toISOString() : '',
    time_used_seconds: mode === 'practice' && timeSpent ? timeSpent : '',
    auto_submitted: false,
    over_time: false,
    paste_attempts: pasteAttempts,
    task_type: taskType,
    ...categoryColumns(category),
    prompt,
    body,
    word_count: countWords(body),
    image_file_id: image ? saveUploadedImage(ctx, image) : '',
    status: 'draft',
    drive_folder_id: '',
    drive_sync_status: '',
    saved_at: ctx.nowIso,
    submitted_at: '',
    scored_at: '',
    test_date: '',
    source,
  });
  const submitted = finalizeSubmission(ctx, essay, {
    autoSubmitted,
    at: submittedAt || undefined,
  });
  const aiQueued = queueAutoDraft(ctx, submitted.id);
  return {
    essayId: submitted.id,
    duplicate: false,
    driveStatus: submitted.drive_sync_status,
    aiQueued,
  };
}

/** Students sent per call (a big class plus room for retries). */
const ENSURE_MAX_STUDENTS = 200;

function ensureClass(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  checkSecret(ctx, r);
  const label = r.str('label', { max: LIMITS.label, min: 1 });
  const list = r.array('students', ENSURE_MAX_STUDENTS);
  const students: Array<{ email: string; name: string }> = [];
  list.forEach((item, i) => {
    const sr = new Reader(item && typeof item === 'object' ? item : {});
    const email = sr.email('email');
    const name = sr.str('name', { max: LIMITS.name, min: 1 });
    r.absorb(`students.${i}`, sr);
    if (email && name) students.push({ email, name });
  });
  r.done();

  let cls = ctx.db.findOne('Classes', (c) => c.label.trim().toLowerCase() === label.toLowerCase());
  let created = false;
  if (!cls) {
    cls = ctx.db.insert('Classes', { id: ctx.svc.uuid(), label, active: true });
    created = true;
  } else if (!bool(cls.active)) {
    ctx.db.update('Classes', (c) => c.id === cls!.id, { active: true });
  }
  const classId = cls.id;
  let added = 0;
  let kept = 0;
  let skippedAdmins = 0;
  for (const st of students) {
    const user = ctx.db.findOne('Users', (u) => u.email.toLowerCase() === st.email);
    if (user && user.role === 'admin') {
      skippedAdmins++;
      continue;
    }
    if (!user) {
      ctx.db.insert('Users', {
        id: ctx.svc.uuid(),
        name: st.name,
        email: st.email,
        class: classId,
        role: 'student',
        target_band: '',
        exam_date: '',
        timezone: adminTimezone(ctx),
        consent_at: '',
        created_at: ctx.nowIso,
      });
      added++;
    } else if (!user.class || !ctx.db.byId('Classes', user.class)) {
      ctx.db.update('Users', (u) => u.id === user.id, { class: classId });
      added++;
    } else if (user.class !== classId) {
      kept++; // already in another class: the teacher decides
    }
  }
  return { classId, label: cls.label, created, added, keptInOtherClass: kept, skippedAdmins };
}

/**
 * Status, final score and result email of essays the class system sent here (by essay id), so it
 * can update its sheet without opening this app's whole database spreadsheet.
 */
/**
 * Words each student got wrong in Writing (Lexical Resource errors) and the AI's band-raising
 * phrases, from results the student has already received in the last `days` days. The class
 * system puts up to 10 of them in the Sunday email ("thẻ từ vựng").
 */
function vocabByStudent(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  checkSecret(ctx, r);
  const days = r.has('days') ? Math.min(31, Math.max(1, Number(r.raw('days')) || 7)) : 7;
  r.done();
  const since = new Date(Date.parse(ctx.nowIso) - days * 86400e3).toISOString();
  const lexical = new Set(
    ctx.db.find('ErrorCategories', (c) => c.criterion === 'lexical').map((c) => c.id),
  );
  const labels = new Map(ctx.db.all('ErrorCategories').map((c) => [c.id, c.label]));
  const essays = ctx.db.find(
    'Essays',
    (e) => e.status === 'scored' && e.scored_at >= since && !resultLocked(e),
  );
  const users = new Map(ctx.db.all('Users').map((u) => [u.id, u.email.toLowerCase()]));
  const out: Record<
    string,
    Array<{ wrong: string; right: string; note: string; kind: string; at: string }>
  > = {};
  const push = (email: string | undefined, item: (typeof out)[string][number]) => {
    if (!email) return;
    const list = (out[email] = out[email] ?? []);
    if (list.length < 20) list.push(item);
  };
  for (const e of essays) {
    const email = users.get(e.student_id);
    for (const x of ctx.db.find(
      'ErrorLog',
      (y) => y.essay_id === e.id && lexical.has(y.category_id),
    ))
      if (x.correction.trim() && x.correction.length <= 80)
        push(email, {
          wrong: x.excerpt.slice(0, 80),
          right: x.correction.trim(),
          note: x.note || labels.get(x.category_id) || '',
          kind: 'error',
          at: e.scored_at,
        });
    const up = scoreView(ctx, e.id)?.upgrade;
    for (const u of up?.items ?? [])
      if (u.improved.length <= 60)
        push(email, {
          wrong: e.body.slice(u.start, u.end).slice(0, 80),
          right: u.improved,
          note: u.note,
          kind: 'up',
          at: e.scored_at,
        });
  }
  return { days, students: out };
}

function essaysStatus(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  checkSecret(ctx, r);
  const ids = r.ids('ids', 300);
  r.done();
  const wanted = new Set(ids);
  const sent = new Map<string, string>();
  for (const e of ctx.db.find(
    'EmailEvents',
    (x) =>
      wanted.has(x.essay_id) &&
      (x.type === 'result' || x.type === 'result_resent') &&
      x.status === 'sent',
  ))
    if (!sent.has(e.essay_id) || e.created_at > (sent.get(e.essay_id) ?? ''))
      sent.set(e.essay_id, e.created_at);
  const scores = new Map(
    ctx.db.find('Scores', (s) => wanted.has(s.essay_id)).map((s) => [s.essay_id, s] as const),
  );
  // Where Gemini is with each essay, so the class system can say "AI đã chấm — chờ thầy duyệt"
  const jobs = latestJobs(ctx);
  const drafted = new Set(
    ctx.db
      .find('Drafts', (d) => wanted.has(d.essay_id) && (d.kind === 'ai' || d.kind === 'reconcile'))
      .map((d) => d.essay_id),
  );
  const aiState = (id: string): string => {
    const j = jobs.get(id);
    if (j && (j.status === 'queued' || j.status === 'running')) return 'running';
    if (j && j.status === 'failed') return drafted.has(id) ? 'done' : 'failed';
    return drafted.has(id) || j?.status === 'done' ? 'done' : '';
  };
  return {
    essays: ctx.db
      .find('Essays', (e) => wanted.has(e.id))
      .map((e) => {
        const s = scores.get(e.id);
        return {
          id: e.id,
          status: e.status,
          taskType: e.task_type,
          withdrawn: Boolean(e.withdrawn_at),
          sentAt: sent.get(e.id) ?? '',
          ai: aiState(e.id),
          score: s
            ? {
                c1: s.criterion_1,
                c2: s.criterion_2,
                c3: s.criterion_3,
                c4: s.criterion_4,
                overall: s.overall,
                comment: String(s.general_comment ?? '').slice(0, 1500),
              }
            : null,
        };
      }),
  };
}

/**
 * 28/12: every Writing essay of one student (by email), for the teacher's student page in the class
 * system: timed assignments and essays the teacher uploaded never pass through Google Classroom, so
 * their results exist only here. Essays removed from the queue before scoring are left out.
 */
function studentEssays(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  checkSecret(ctx, r);
  const email = r.str('email', { max: 200 }).trim().toLowerCase();
  r.done();
  const users = new Set(
    ctx.db.find('Users', (u) => u.email.trim().toLowerCase() === email).map((u) => u.id),
  );
  const essays = ctx.db.find(
    'Essays',
    (e) => users.has(e.student_id) && (e.status === 'scored' || !e.withdrawn_at),
  );
  const ids = new Set(essays.map((e) => e.id));
  const scores = new Map(
    ctx.db.find('Scores', (s) => ids.has(s.essay_id)).map((s) => [s.essay_id, s] as const),
  );
  const sent = new Map<string, string>();
  for (const x of ctx.db.find(
    'EmailEvents',
    (x) =>
      ids.has(x.essay_id) &&
      (x.type === 'result' || x.type === 'result_resent') &&
      x.status === 'sent',
  ))
    if (x.created_at > (sent.get(x.essay_id) ?? '')) sent.set(x.essay_id, x.created_at);
  const assignments = new Map(ctx.db.all('Assignments').map((a) => [a.id, a] as const));
  const topics = new Map(ctx.db.all('Topics').map((t) => [t.id, t.label] as const));
  return {
    essays: essays.map((e) => {
      const s = scores.get(e.id);
      const a = assignments.get(e.assignment_id);
      return {
        id: e.id,
        source: e.source,
        status: e.status,
        taskType: e.task_type,
        rewrite: Boolean(e.parent_essay_id),
        assignment: a?.title ?? '',
        dueAt: a?.closes_at ?? '',
        topic: topics.get(e.topic_id) ?? '',
        testDate: e.test_date,
        submittedAt: e.submitted_at,
        scoredAt: e.scored_at,
        sentAt: sent.get(e.id) ?? '',
        wordCount: Number(e.word_count) || 0,
        score: s
          ? {
              c1: s.criterion_1,
              c2: s.criterion_2,
              c3: s.criterion_3,
              c4: s.criterion_4,
              overall: s.overall,
              comment: String(s.general_comment ?? '').slice(0, 1500),
            }
          : null,
      };
    }),
  };
}

/** The PortalLinks tab, created with its header row when it does not exist yet. */
export function ensurePortalLinks(ctx: Ctx): boolean {
  const sp = ctx.svc.spreadsheet;
  if (sp.getSheetByName('PortalLinks')) return true;
  const sheet = sp.insertSheet('PortalLinks');
  const cols = [...SCHEMA.PortalLinks];
  sheet.getRange(1, 1, 1000, cols.length).setNumberFormat('@');
  sheet.getRange(1, 1, 1, cols.length).setValues([cols]);
  sheet.setFrozenRows(1);
  return true;
}

/**
 * The class system tells which Google Classroom class and assignment each essay belongs to
 * (sent again whenever its list changes). Only essays that exist here are kept.
 */
function tagEssays(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  checkSecret(ctx, r);
  const items = r.array('items', 2000).map((raw, i) => {
    const x = new Reader(raw);
    const v = {
      essayId: x.id('essayId'),
      classLabel: x.str('classLabel', { max: 200, optional: true }),
      assignment: x.str('assignment', { max: 300, optional: true }),
      courseworkId: x.str('courseworkId', { max: 64, optional: true }),
    };
    r.absorb(`items[${i}]`, x);
    return v;
  });
  r.done();
  ensurePortalLinks(ctx);
  const essays = new Set(ctx.db.all('Essays').map((e) => e.id));
  const have = new Map(ctx.db.all('PortalLinks').map((l) => [l.essay_id, l]));
  let added = 0;
  let updated = 0;
  for (const it of items) {
    if (!essays.has(it.essayId)) continue;
    const row = {
      class_label: it.classLabel,
      assignment: it.assignment,
      coursework_id: it.courseworkId,
    };
    const old = have.get(it.essayId);
    if (!old) {
      ctx.db.insert('PortalLinks', { essay_id: it.essayId, ...row, updated_at: ctx.nowIso });
      have.set(it.essayId, { essay_id: it.essayId, ...row, updated_at: ctx.nowIso });
      added++;
    } else if (
      old.class_label !== row.class_label ||
      old.assignment !== row.assignment ||
      old.coursework_id !== row.coursework_id
    ) {
      ctx.db.update('PortalLinks', (l) => l.essay_id === it.essayId, {
        ...row,
        updated_at: ctx.nowIso,
      });
      updated++;
    }
  }
  return { added, updated };
}

/** For the class system's morning report: is the Gemini queue moving? */
function health(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  checkSecret(ctx, r);
  r.done();
  return { aiStuck: aiQueueHealth(ctx), aiStuckHours: AI_STUCK_HOURS };
}

/** The class system's "Chấm ngay" button: try Gemini again now for these essays where it failed. */
function aiRetry(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  checkSecret(ctx, r);
  const ids = r.ids('ids', 300);
  r.done();
  return { queued: retryFailedAiJobs(ctx, { essayIds: ids, force: true }) };
}

export const portalImportActions: Record<string, ActionDef> = {
  'portal.ai.retry': { write: true, handler: (ctx, p) => aiRetry(ctx, p) },
  'portal.health': { write: false, handler: (ctx, p) => health(ctx, p) },
  'portal.essays.import': { write: true, handler: (ctx, p) => importEssay(ctx, p) },
  'portal.essays.status': { write: false, handler: (ctx, p) => essaysStatus(ctx, p) },
  'portal.student.essays': { write: false, handler: (ctx, p) => studentEssays(ctx, p) },
  'portal.vocab': { write: false, handler: (ctx, p) => vocabByStudent(ctx, p) },
  'portal.essays.tag': { write: true, handler: (ctx, p) => tagEssays(ctx, p) },
  'portal.signin': { write: true, handler: (ctx, p) => signIn(ctx, p) },
  'portal.classes.ensure': { write: true, handler: (ctx, p) => ensureClass(ctx, p) },
};
