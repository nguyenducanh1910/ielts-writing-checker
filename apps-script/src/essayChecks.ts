// Warnings on essays the teacher should look at before a result goes out, and the per-essay
// "do not send automatically" switch (17/12/2026, K232 final test: essays uploaded under the wrong
// Task 2 topic or under another student's name).
//  - wrong_prompt: an essay the teacher uploaded fits another prompt of the same task type, used
//    within 3 days, clearly better than its own.
//  - same_as_other: the same text is in another student's essay.
//  - duplicate: the same student has this text twice.
//  - ai_off_topic: the AI's Task Response comment says the essay is off topic.
// Flagged and held essays are never sent automatically (autoSend.ts); the teacher sends them.
import { aiSaysOffTopic, betterPrompt, bodyKey } from '../../shared/topicCheck';
import type { Ctx, EssayRow } from './context';
import { bestDraft } from './autoSend';

export type FlagKind = 'wrong_prompt' | 'same_as_other' | 'duplicate' | 'ai_off_topic';
export interface EssayFlag {
  kind: FlagKind;
  text: string;
}

const HOLD_PREFIX = 'auto_send_hold:';
const DAY = 86400000;

export function isHeld(ctx: Ctx, essayId: string): boolean {
  const v = ctx.db.findOne('Settings', (s) => s.key === HOLD_PREFIX + essayId)?.value ?? '';
  return Boolean(String(v).trim());
}

export function setHold(ctx: Ctx, essayId: string, hold: boolean) {
  const key = HOLD_PREFIX + essayId;
  const value = hold ? ctx.nowIso : '';
  if (ctx.db.findOne('Settings', (s) => s.key === key)) {
    ctx.db.update('Settings', (s) => s.key === key, { value });
  } else if (hold) {
    ctx.db.insert('Settings', { key, value });
  }
}

const short = (s: string, n = 60) => {
  const t = String(s || '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

/** Warnings for the given essays (all live essays when omitted), by essay id. */
export function essayFlags(ctx: Ctx, only?: EssayRow[]): Map<string, EssayFlag[]> {
  const live = ctx.db.find('Essays', (e) => e.status !== 'draft' && !e.withdrawn_at);
  const targets = only ?? live;
  const users = new Map(ctx.db.all('Users').map((u) => [u.id, u.name]));
  const byKey = new Map<string, EssayRow[]>();
  for (const e of live) {
    const k = bodyKey(e.body);
    if (!k) continue;
    byKey.set(k, [...(byKey.get(k) ?? []), e]);
  }
  const out = new Map<string, EssayFlag[]>();
  for (const e of targets) {
    const flags: EssayFlag[] = [];
    const k = bodyKey(e.body);
    const same = k ? (byKey.get(k) ?? []).filter((x) => x.id !== e.id) : [];
    const others = [
      ...new Set(same.filter((x) => x.student_id !== e.student_id).map((x) => x.student_id)),
    ];
    if (others.length) {
      flags.push({
        kind: 'same_as_other',
        text: `Same text as ${others.map((id) => users.get(id) ?? '?').join(', ')}'s essay`,
      });
    }
    if (same.some((x) => x.student_id === e.student_id && x.task_type === e.task_type)) {
      flags.push({ kind: 'duplicate', text: 'Entered twice for this student' });
    }
    if (e.source === 'admin' && e.submitted_at) {
      const at = Date.parse(e.submitted_at);
      const prompts = [
        ...new Set(
          live
            .filter(
              (x) =>
                x.task_type === e.task_type &&
                x.submitted_at &&
                Math.abs(Date.parse(x.submitted_at) - at) <= 3 * DAY,
            )
            .map((x) => x.prompt),
        ),
      ].slice(0, 30);
      const better = betterPrompt(e.body, e.prompt, prompts);
      if (better) {
        flags.push({
          kind: 'wrong_prompt',
          text: `Probably the wrong prompt: the essay fits "${short(better.prompt)}"`,
        });
      }
    }
    if (e.status !== 'scored') {
      let comment: string;
      try {
        comment = String(bestDraft(ctx, e.id)?.draft.feedback?.task ?? '');
      } catch {
        comment = '';
      }
      if (aiSaysOffTopic(comment)) {
        flags.push({ kind: 'ai_off_topic', text: 'The AI says the essay is off topic' });
      }
    }
    if (flags.length) out.set(e.id, flags);
  }
  return out;
}
