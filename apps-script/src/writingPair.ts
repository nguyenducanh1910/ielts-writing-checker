// Writing Task 1 and Task 2 handed in together on Google Classroom arrive from the class system as
// two essays whose source is "portal:cr-<submission>#Writing Task <n>-<time>". They are marked as
// a pair: the first result email waits for the second, then one email carries both tasks and the
// overall Writing band (Task 2 counts double).
// A full test assigned in the app (Task 1 + Task 2) is saved as two assignments linked in Settings
// ("assignment_pair:<id>"): the student's two essays are paired the same way.
import { writingOverall } from '../../shared/band';
import type { Ctx, EssayRow } from './context';

const PAIR_RE = /^portal:(cr-.+)#Writing Task ([12])-\d+$/;

const PAIR_KEY = 'assignment_pair:';

/** The other assignment of a full test (Task 1 + Task 2), or ''. */
export function assignmentPairId(ctx: Ctx, assignmentId: string): string {
  if (!assignmentId) return '';
  return ctx.db.findOne('Settings', (s) => s.key === PAIR_KEY + assignmentId)?.value ?? '';
}

export function linkAssignments(ctx: Ctx, a: string, b: string) {
  ctx.db.insert('Settings', { key: PAIR_KEY + a, value: b });
  ctx.db.insert('Settings', { key: PAIR_KEY + b, value: a });
}

/** The other task of the same Classroom submission or full test (latest copy, not withdrawn), if any. */
export function writingPartner(ctx: Ctx, essay: EssayRow): EssayRow | undefined {
  const pairId = assignmentPairId(ctx, essay.assignment_id);
  if (pairId) {
    // Only a handed-in essay: a test the student never finishes does not hold back the other result
    return ctx.db.findOne(
      'Essays',
      (e) =>
        e.assignment_id === pairId &&
        e.student_id === essay.student_id &&
        e.status !== 'draft' &&
        !e.withdrawn_at,
    );
  }
  const m = PAIR_RE.exec(String(essay.source || ''));
  if (!m) return undefined;
  const prefix = `portal:${m[1]}#Writing Task ${m[2] === '1' ? '2' : '1'}-`;
  return ctx.db
    .find(
      'Essays',
      (e) =>
        e.id !== essay.id &&
        e.student_id === essay.student_id &&
        String(e.source || '').startsWith(prefix) &&
        !e.withdrawn_at,
    )
    .sort((a, b) => String(b.saved_at).localeCompare(String(a.saved_at)))[0];
}

/** Whether this essay's result email went out (on its own or together with its pair). */
export function resultSent(ctx: Ctx, essayId: string): boolean {
  return Boolean(
    ctx.db.findOne(
      'EmailEvents',
      (e) =>
        e.essay_id === essayId &&
        (e.type === 'result' || e.type === 'result_resent') &&
        e.status === 'sent',
    ),
  );
}

/** Overall Writing band from the two tasks, whichever of them `a` is. */
export function pairOverall(a: EssayRow, aBand: number, bBand: number): number {
  return a.task_type === 'task2' ? writingOverall(bBand, aBand) : writingOverall(aBand, bBand);
}
