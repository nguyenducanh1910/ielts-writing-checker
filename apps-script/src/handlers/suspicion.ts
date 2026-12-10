// "Mức nghi ngờ" (copied or AI-written essays) on the teacher's scoring page, and the teacher's
// "Đúng / Không đúng" answers that measure how well it guesses. Students never see any of it.
import { overallBand } from '../../../shared/band';
import { CRITERIA } from '../../../shared/constants';
import { promptKey } from '../../../shared/promptKey';
import { averageWordLength, suspicion, type SuspicionResult } from '../../../shared/suspicion';
import { ApiError, type Ctx, type EssayRow, num, parseJson } from '../context';
import type { ActionDef } from '../router';
import { SCHEMA } from '../schema';
import { Reader } from '../validate';

const PEER_DAYS = 120;
const MAX_PEERS = 80;
const HISTORY = 6;
/** From this score the meter counts as "suspicious" when measuring how often it is right. */
export const SUSPICION_FLAG = 50;

function ensureVerdicts(ctx: Ctx): void {
  const sp = ctx.svc.spreadsheet;
  if (sp.getSheetByName('SuspicionVerdicts')) return;
  const sheet = sp.insertSheet('SuspicionVerdicts');
  const cols = [...SCHEMA.SuspicionVerdicts];
  sheet.getRange(1, 1, 1000, cols.length).setNumberFormat('@');
  sheet.getRange(1, 1, 1, cols.length).setValues([cols]);
  sheet.setFrozenRows(1);
}

type DraftLike = {
  scores?: Record<string, number>;
  errors?: unknown[];
  aiLikelihood?: number | null;
};

function drafts(ctx: Ctx, essayId: string): DraftLike[] {
  return ctx.db
    .find('Drafts', (d) => d.essay_id === essayId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((d) => parseJson<DraftLike | null>(d.parsed_json, null))
    .filter((d): d is DraftLike => Boolean(d));
}

function wordCount(e: EssayRow): number {
  return Number(e.word_count) || e.body.split(/\s+/).filter(Boolean).length || 1;
}

export function suspicionFor(
  ctx: Ctx,
  essay: EssayRow,
): (SuspicionResult & { verdict: string }) | null {
  if (!essay.body.trim() || essay.status === 'draft') return null;
  const users = new Map(ctx.db.all('Users').map((u) => [u.id, u.name]));
  const key = promptKey(essay.prompt);
  const since = new Date(Date.parse(ctx.nowIso) - PEER_DAYS * 86400e3).toISOString();
  const peers = key
    ? ctx.db
        .find(
          'Essays',
          (e) =>
            e.id !== essay.id &&
            e.student_id !== essay.student_id &&
            e.status !== 'draft' &&
            e.submitted_at >= since &&
            promptKey(e.prompt) === key,
        )
        .slice(0, MAX_PEERS)
        .map((e) => ({ name: users.get(e.student_id) ?? 'một bạn khác', body: e.body }))
    : [];

  const earlier = ctx.db
    .find(
      'Essays',
      (e) =>
        e.student_id === essay.student_id &&
        e.id !== essay.id &&
        e.status === 'scored' &&
        e.task_type === essay.task_type &&
        e.submitted_at < (essay.submitted_at || ctx.nowIso),
    )
    .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))
    .slice(0, HISTORY);
  const scores = new Map(
    ctx.db
      .find('Scores', (s) => earlier.some((e) => e.id === s.essay_id))
      .map((s) => [s.essay_id, num(s.overall)] as const),
  );
  const errorCount = (id: string) => ctx.db.find('ErrorLog', (x) => x.essay_id === id).length;
  const history = {
    bands: earlier.map((e) => scores.get(e.id)).filter((b): b is number => typeof b === 'number'),
    errorRates: earlier.map((e) => (errorCount(e.id) / wordCount(e)) * 100),
    wordLengths: earlier.map((e) => averageWordLength(e.body)),
  };

  // This essay: the teacher's form when saved, otherwise the newest AI result.
  const ds = drafts(ctx, essay.id);
  const s = ctx.db.findOne('Scores', (x) => x.essay_id === essay.id);
  let band: number | null = s ? num(s.overall) : null;
  let errors: number | null = s ? errorCount(essay.id) : null;
  const d = ds.find((x) => x.scores);
  if (band === null && d?.scores) {
    const vals = CRITERIA.map((c) => Number(d.scores![c]));
    band = vals.every((v) => Number.isFinite(v)) ? overallBand(vals) : null;
  }
  if (errors === null && d && Array.isArray(d.errors)) errors = d.errors.length;
  const result = suspicion({
    body: essay.body,
    peers,
    history,
    band,
    errorRate: errors === null ? null : (errors / wordCount(essay)) * 100,
    aiEstimates: ds
      .map((x) => x.aiLikelihood)
      .filter((x): x is number => typeof x === 'number')
      .slice(0, 2),
  });
  const v = ctx.svc.spreadsheet.getSheetByName('SuspicionVerdicts')
    ? ctx.db.findOne('SuspicionVerdicts', (x) => x.essay_id === essay.id)
    : undefined;
  return { ...result, verdict: v?.verdict ?? '' };
}

/** How often the meter was right, from the teacher's answers. */
export function suspicionStats(ctx: Ctx) {
  if (!ctx.svc.spreadsheet.getSheetByName('SuspicionVerdicts')) return { answered: 0, right: 0 };
  const all = ctx.db.all('SuspicionVerdicts').filter((v) => v.verdict);
  return { answered: all.length, right: all.filter((v) => v.verdict === 'right').length };
}

function setVerdict(ctx: Ctx, payload: unknown) {
  const r = new Reader(payload);
  const essayId = r.id('essayId');
  const verdict = r.has('verdict') ? r.oneOf('verdict', ['right', 'wrong'] as const) : '';
  r.done();
  const essay = ctx.db.byId('Essays', essayId);
  if (!essay) throw new ApiError('not_found', 'Essay not found.');
  ensureVerdicts(ctx);
  const score = String(suspicionFor(ctx, essay)?.score ?? '');
  if (ctx.db.findOne('SuspicionVerdicts', (x) => x.essay_id === essayId)) {
    ctx.db.update('SuspicionVerdicts', (x) => x.essay_id === essayId, {
      score,
      verdict,
      created_at: ctx.nowIso,
    });
  } else {
    ctx.db.insert('SuspicionVerdicts', {
      essay_id: essayId,
      score,
      verdict,
      created_at: ctx.nowIso,
    });
  }
  return { verdict, stats: suspicionStats(ctx) };
}

export const suspicionActions: Record<string, ActionDef> = {
  'admin.suspicion.verdict': { write: true, handler: (ctx, p) => setVerdict(ctx, p) },
};
