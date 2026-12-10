// "Bài nâng cấp": the student's own essay kept as written, with every error crossed out and
// numbered, next to an upgraded copy of the same essay: the corrections put in place (dark
// green, same numbers) and a few band-raising improvements the AI suggested (purple italic).
// Colours are text colours only (no backgrounds): Google's PDF converter drops backgrounds.
import { isValidBand } from './band';
import { placeExcerpts } from './excerpt';

export const UPGRADE_COLORS = {
  error: 'B42318',
  fix: '1A7F37',
  up: '6B21A8',
} as const;

export const MAX_UPGRADES = 12;
export const UPGRADE_TEXT_MAX = 300;

/** An improvement placed on the essay text. */
export interface UpgradeItem {
  start: number;
  end: number;
  improved: string;
  note: string;
}

export interface UpgradeData {
  items: UpgradeItem[];
  /** Band the upgraded essay would reach (AI estimate, the teacher can change it). */
  band: number | null;
}

/** An improvement as the AI writes it (excerpt copied from the essay). */
export interface RawUpgrade {
  excerpt: string;
  improved: string;
  note: string;
}

export interface UpgradeError {
  start: number | null;
  end: number | null;
  excerpt: string;
  correction: string;
  /** grammar / lexical / coherence / task */
  criterion?: string | null;
}

export type SegKind = 'keep' | 'error' | 'fix' | 'up';
export interface UpSeg {
  text: string;
  kind: SegKind;
  /** Error number (as in the error list), for 'error' and 'fix'. */
  n?: number;
}

const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';
/** ① … ⑳, then (21), (22) … */
export function circled(n: number): string {
  return n >= 1 && n <= 20 ? CIRCLED[n - 1]! : `(${n})`;
}

const ADVICE_RE =
  /^(add|state|check|use|write|avoid|consider|include|explain|give|make|try|remove|delete|replace|mention|describe|develop|compare|support|clarify|thêm|nên|hãy|cần|bỏ|viết|dùng|kiểm tra|tránh|nêu|giải thích|so sánh|bổ sung)\b/i;
const VIETNAMESE_RE = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;

/**
 * True when the correction is replacement text that can go straight into the essay, false for
 * advice ("Add an example…", Vietnamese notes) and for long rewrites of task or coherence issues.
 */
export function isReplacement(e: Pick<UpgradeError, 'excerpt' | 'correction' | 'criterion'>) {
  const c = e.correction.trim();
  if (!c || c === '–' || c === '-') return false;
  if (VIETNAMESE_RE.test(c)) return false;
  if (ADVICE_RE.test(c) && !ADVICE_RE.test(e.excerpt.trim())) return false;
  if (
    (e.criterion === 'task' || e.criterion === 'coherence') &&
    c.length > e.excerpt.length * 2.5 + 20
  )
    return false;
  return true;
}

/** The AI's "upgrades" list, dropping anything malformed (never fails). */
export function parseRawUpgrades(v: unknown): RawUpgrade[] {
  if (!Array.isArray(v)) return [];
  const out: RawUpgrade[] = [];
  for (const x of v) {
    if (typeof x !== 'object' || x === null) continue;
    const o = x as Record<string, unknown>;
    const excerpt = typeof o.excerpt === 'string' ? o.excerpt : '';
    const improved = typeof o.improved === 'string' ? o.improved.trim() : '';
    const note = typeof o.note === 'string' ? o.note.trim() : '';
    if (!excerpt.trim() || !improved || excerpt.length > UPGRADE_TEXT_MAX) continue;
    if (improved.length > UPGRADE_TEXT_MAX || excerpt.trim() === improved) continue;
    out.push({ excerpt, improved, note: note.slice(0, UPGRADE_TEXT_MAX) });
    if (out.length >= MAX_UPGRADES) break;
  }
  return out;
}

export function parseUpgradeBand(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  return isValidBand(n) ? (n as number) : null;
}

/** Place the AI's improvements on the essay, skipping any that overlap an error or each other. */
export function placeUpgrades(
  body: string,
  raw: RawUpgrade[],
  taken: Array<{ start: number | null; end: number | null }> = [],
): UpgradeItem[] {
  const spans = placeExcerpts(
    body,
    raw.map((r) => r.excerpt),
  );
  const busy = taken.filter((t) => t.start !== null && t.end !== null) as Array<{
    start: number;
    end: number;
  }>;
  const out: UpgradeItem[] = [];
  raw.forEach((r, i) => {
    const s = spans[i];
    if (!s) return;
    if (busy.some((b) => s.start < b.end && b.start < s.end)) return;
    busy.push(s);
    out.push({ start: s.start, end: s.end, improved: r.improved, note: r.note });
  });
  return out.sort((a, b) => a.start - b.start);
}

/** Stored upgrade data (Scores.feedback_json "_upgrade"), cleaned against the essay. */
export function cleanUpgrade(v: unknown, bodyLength: number): UpgradeData | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const items: UpgradeItem[] = [];
  if (Array.isArray(o.items)) {
    for (const x of o.items) {
      if (typeof x !== 'object' || x === null) continue;
      const it = x as Record<string, unknown>;
      const start = Number(it.start);
      const end = Number(it.end);
      const improved = typeof it.improved === 'string' ? it.improved.trim() : '';
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > bodyLength)
        continue;
      if (end <= start || !improved || improved.length > UPGRADE_TEXT_MAX) continue;
      if (items.some((p) => start < p.end && p.start < end)) continue;
      const note = typeof it.note === 'string' ? it.note.trim().slice(0, UPGRADE_TEXT_MAX) : '';
      items.push({ start, end, improved, note });
      if (items.length >= MAX_UPGRADES) break;
    }
  }
  const band = parseUpgradeBand(o.band);
  if (!items.length && band === null) return null;
  return { items: items.sort((a, b) => a.start - b.start), band };
}

/** Errors in essay order (the order of the error list), numbered from 1, without overlaps. */
export function numberedErrors<T extends UpgradeError>(errors: T[]) {
  const sorted = [...errors].sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));
  const marks: Array<{ start: number; end: number; n: number; e: T }> = [];
  sorted.forEach((e, i) => {
    if (e.start === null || e.end === null || e.end <= e.start) return;
    const prev = marks[marks.length - 1];
    if (prev && e.start < prev.end) return;
    marks.push({ start: e.start, end: e.end, n: i + 1, e });
  });
  return marks;
}

function merge(segs: UpSeg[]): UpSeg[] {
  const out: UpSeg[] = [];
  for (const s of segs) {
    if (!s.text) continue;
    const last = out[out.length - 1];
    if (last && last.kind === 'keep' && s.kind === 'keep') last.text += s.text;
    else out.push({ ...s });
  }
  return out;
}

/**
 * The two versions as segments. original: the essay with every placed error marked 'error'.
 * upgraded: replacement corrections put in ('fix', same number), advice-type corrections left
 * as written (they stay in the error list only), and the improvements put in ('up').
 */
export function buildUpgrade(
  body: string,
  errors: UpgradeError[],
  upgrade: UpgradeData | null,
): { original: UpSeg[]; upgraded: UpSeg[]; fixes: number; ups: number } {
  const text = body.replace(/\r/g, ' ');
  const marks = numberedErrors(errors);
  const original: UpSeg[] = [];
  let at = 0;
  for (const m of marks) {
    original.push({ text: text.slice(at, m.start), kind: 'keep' });
    original.push({ text: text.slice(m.start, m.end), kind: 'error', n: m.n });
    at = m.end;
  }
  original.push({ text: text.slice(at), kind: 'keep' });

  type Edit = { start: number; end: number; seg: UpSeg };
  const edits: Edit[] = [];
  let fixes = 0;
  for (const m of marks) {
    if (!isReplacement(m.e)) continue;
    edits.push({
      start: m.start,
      end: m.end,
      seg: { text: m.e.correction.trim(), kind: 'fix', n: m.n },
    });
    fixes++;
  }
  let ups = 0;
  for (const u of upgrade?.items ?? []) {
    if (u.start < 0 || u.end > text.length) continue;
    if (edits.some((x) => u.start < x.end && x.start < u.end)) continue;
    edits.push({ start: u.start, end: u.end, seg: { text: u.improved, kind: 'up' } });
    ups++;
  }
  edits.sort((a, b) => a.start - b.start);
  const upgraded: UpSeg[] = [];
  at = 0;
  for (const x of edits) {
    upgraded.push({ text: text.slice(at, x.start), kind: 'keep' });
    // Keep the essay's capital letter at the start of a sentence.
    let t = x.seg.text;
    if (/[A-Z]/.test(text[x.start] ?? '') && /^[a-z]/.test(t)) t = t[0]!.toUpperCase() + t.slice(1);
    upgraded.push({ ...x.seg, text: t });
    at = x.end;
  }
  upgraded.push({ text: text.slice(at), kind: 'keep' });
  return { original: merge(original), upgraded: merge(upgraded), fixes, ups };
}

/** Split segments into paragraphs (one array per non-empty line of the essay). */
export function segParagraphs(segs: UpSeg[]): UpSeg[][] {
  const paras: UpSeg[][] = [[]];
  for (const s of segs) {
    const parts = s.text.split('\n');
    parts.forEach((p, i) => {
      if (i > 0) paras.push([]);
      if (p) paras[paras.length - 1]!.push({ ...s, text: p });
    });
  }
  return paras.filter((p) => p.some((s) => s.text.trim()));
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** One segment as inline-styled HTML (email, PDF): colours, strike-through, italics only. */
export function segHtml(s: UpSeg): string {
  const t = esc(s.text);
  const num =
    s.n !== undefined
      ? `<sup style="color:#${s.kind === 'fix' ? UPGRADE_COLORS.fix : UPGRADE_COLORS.error};font-weight:bold">${circled(s.n)}</sup>`
      : '';
  switch (s.kind) {
    case 'error':
      return `<span style="color:#${UPGRADE_COLORS.error};text-decoration:line-through">${t}</span>${num}`;
    case 'fix':
      return `<b style="color:#${UPGRADE_COLORS.fix}">${t}</b>${num}`;
    case 'up':
      return `<i style="color:#${UPGRADE_COLORS.up}">${t}</i>`;
    default:
      return t;
  }
}

export function upgradeLegendHtml(): string {
  return (
    `<p style="font-size:13px;color:#374151;margin:6px 0">` +
    `<span style="color:#${UPGRADE_COLORS.error};text-decoration:line-through">gạch đỏ</span> = lỗi trong bài của em (số ①② khớp danh sách lỗi) · ` +
    `<b style="color:#${UPGRADE_COLORS.fix}">xanh lá đậm</b> = chỗ đã sửa lỗi · ` +
    `<i style="color:#${UPGRADE_COLORS.up}">tím nghiêng</i> = chỗ nâng band · chữ đen = giữ nguyên của em</p>`
  );
}

/** The two versions as HTML blocks with inline styles (for the result email). */
export function upgradeHtml(
  body: string,
  errors: UpgradeError[],
  upgrade: UpgradeData | null,
  opts: { overall?: number | null } = {},
): string {
  const { original, upgraded, fixes, ups } = buildUpgrade(body, errors, upgrade);
  if (!fixes && !ups) return '';
  const paras = (segs: UpSeg[]) =>
    segParagraphs(segs)
      .map((p) => `<p style="margin:0 0 10px;line-height:1.6">${p.map(segHtml).join('')}</p>`)
      .join('');
  const band =
    upgrade?.band !== null && upgrade?.band !== undefined
      ? `<p style="margin:6px 0;font-weight:bold">Bản nâng cấp này ở khoảng band ${upgrade.band.toFixed(1)}${
          opts.overall ? ` (bài của em: ${opts.overall.toFixed(1)})` : ''
        }.</p>`
      : '';
  return (
    `<h3 style="margin:18px 0 6px">Bài của em (giữ nguyên, đánh dấu lỗi)</h3>${paras(original)}` +
    `<h3 style="margin:18px 0 6px">Bài nâng cấp (bản AI viết lại từ bài của em)</h3>${paras(upgraded)}` +
    upgradeLegendHtml() +
    band
  );
}
