// "Mức nghi ngờ" 0–100%: how likely it is that an essay was copied or written by AI, for the
// teacher only (students never see it). Three sources, always with the reasons:
//  1. overlap with other students' essays on the same prompt (5-word phrases in common);
//  2. a sudden change from the student's own earlier essays (band, error rate, word length);
//  3. the AI scorers' own estimate, with the lowest weight: AI detectors often mistake the
//     writing of English learners for AI text.

export interface SuspicionPeer {
  name: string;
  body: string;
}

export interface SuspicionHistory {
  /** Overall band of each earlier scored essay of the same task type. */
  bands: number[];
  /** Tagged errors per 100 words in each earlier essay. */
  errorRates: number[];
  /** Average word length (letters) of each earlier essay. */
  wordLengths: number[];
}

export interface SuspicionInput {
  body: string;
  peers: SuspicionPeer[];
  history: SuspicionHistory;
  /** Overall band of this essay (AI draft or the teacher's form). */
  band: number | null;
  /** Errors per 100 words in this essay (AI draft or the teacher's form). */
  errorRate: number | null;
  /** The AI scorers' estimates (0–100) that the text was AI-written or copied. */
  aiEstimates: number[];
}

export interface SuspicionReason {
  source: 'overlap' | 'history' | 'ai';
  points: number;
  text: string;
}

export interface SuspicionResult {
  score: number;
  reasons: SuspicionReason[];
}

const WEIGHTS = { overlap: 60, history: 30, ai: 15 } as const;
const NGRAM = 5;

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’']/g, "'")
    .split(/[^a-z0-9']+/)
    .filter(Boolean);
}

/** The set of 5-word phrases of a text. */
export function phrases(text: string, n = NGRAM): Set<string> {
  const w = words(text);
  const out = new Set<string>();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(' '));
  return out;
}

/** Share of the shorter text's 5-word phrases that also occur in the other text (0–1). */
export function overlap(a: Set<string>, b: Set<string>): number {
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  if (small.size < 10) return 0;
  let common = 0;
  for (const p of small) if (big.has(p)) common++;
  return common / small.size;
}

export function averageWordLength(text: string): number {
  const w = words(text).filter((x) => /[a-z]/.test(x));
  return w.length ? w.reduce((s, x) => s + x.replace(/[^a-z]/g, '').length, 0) / w.length : 0;
}

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const pct = (x: number) => `${Math.round(x * 100)}%`;

export function suspicion(input: SuspicionInput): SuspicionResult {
  const reasons: SuspicionReason[] = [];
  const mine = phrases(input.body);

  // 1. Overlap with classmates (same prompt).
  let best: { name: string; share: number } | null = null;
  for (const p of input.peers) {
    const share = overlap(mine, phrases(p.body));
    if (!best || share > best.share) best = { name: p.name, share };
  }
  if (best && best.share >= 0.12) {
    const points = Math.round(Math.min(1, best.share / 0.6) * WEIGHTS.overlap);
    reasons.push({
      source: 'overlap',
      points,
      text: `Trùng ${pct(best.share)} cụm 5 từ với bài của ${best.name}`,
    });
  }

  // 2. Sudden change from the student's own earlier essays (needs at least 2 of them).
  const h = input.history;
  let historyPoints = 0;
  const historyText: string[] = [];
  if (h.bands.length >= 2 && input.band !== null) {
    const jump = input.band - mean(h.bands);
    if (jump >= 1.5) {
      historyPoints += jump >= 2 ? 15 : 10;
      historyText.push(`band cao hơn trung bình các bài trước của em ${jump.toFixed(1)}`);
    }
  }
  if (h.errorRates.length >= 2 && input.errorRate !== null) {
    const before = mean(h.errorRates);
    if (before >= 3 && input.errorRate <= before * 0.3) {
      historyPoints += 10;
      historyText.push(
        `lỗi giảm đột ngột (${input.errorRate.toFixed(1)} so với ${before.toFixed(1)} lỗi/100 từ)`,
      );
    }
  }
  if (h.wordLengths.length >= 2) {
    const now = averageWordLength(input.body);
    const before = mean(h.wordLengths);
    if (now - before >= 0.6) {
      historyPoints += 5;
      historyText.push(
        `từ dài/khó hơn hẳn (${now.toFixed(1)} so với ${before.toFixed(1)} chữ cái/từ)`,
      );
    }
  }
  if (historyPoints) {
    reasons.push({
      source: 'history',
      points: Math.min(WEIGHTS.history, historyPoints),
      text: `Khác hẳn các bài trước: ${historyText.join('; ')}`,
    });
  }

  // 3. The AI scorers' estimate (lowest weight).
  const est = input.aiEstimates.filter((x) => Number.isFinite(x) && x >= 0 && x <= 100);
  if (est.length) {
    const avg = mean(est);
    const points = Math.round((avg / 100) * WEIGHTS.ai);
    if (points >= 3)
      reasons.push({
        source: 'ai',
        points,
        text: `AI chấm bài ước lượng ${Math.round(avg)}% khả năng do AI viết (dễ đoán nhầm với người học, chỉ để tham khảo)`,
      });
  }

  const score = Math.min(
    100,
    reasons.reduce((s, r) => s + r.points, 0),
  );
  return { score, reasons: reasons.sort((a, b) => b.points - a.points) };
}
