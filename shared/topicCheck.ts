// Checks on an essay against its prompt, used when the teacher uploads essays by hand (17/12/2026:
// in the K232 final test some essays were entered under the other Task 2 topic, one student's essay
// was entered under another student's name, and the AI then marked one essay "off topic").
//  - splitTopicChoices / pickTopic: a prompt with "Topic 1 … Topic 2 …" (choose ONE): keep the topic
//    the essay answers (same rules as the class system's pickChosenTopic_ in classroom/Code.gs).
//  - promptFit / betterPrompt: how well the essay's words match a prompt; another prompt that fits
//    clearly better means the essay was probably entered under the wrong topic.
//  - bodyKey: the same essay entered twice (or under two students).
//  - aiSaysOffTopic: the AI's Task Response comment says the essay is off topic.

const STOP = new Set(
  (
    'that this with they their them there what which have from more most some such than then these ' +
    'those will would should could about other people today agree disagree extent advantages ' +
    'disadvantages outweigh discuss both views give your opinion does many also very reasons answer ' +
    'include relevant examples knowledge experience write least words believe think while into ' +
    'when where make made being been nowadays reduce reducing summarise summarize information ' +
    'selecting reporting main features comparisons below shows show'
  ).split(' '),
);

/** Content words of a text (lowercase, 4+ letters, simple plural endings removed, stop words out). */
export function topicWords(s: string): Set<string> {
  const out = new Set<string>();
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((w) => w.length >= 4 && !STOP.has(w))
    .forEach((w) => out.add(w.replace(/(ies|es|s)$/, '')));
  return out;
}

/** Share (0–1) of the prompt's content words that appear in the essay. */
export function promptFit(body: string, prompt: string): number {
  const pw = [...topicWords(prompt)];
  if (!pw.length) return 0;
  const bw = topicWords(body);
  return pw.filter((w) => bw.has(w)).length / pw.length;
}

/** Thresholds shared by pickTopic and betterPrompt (same as the class system). */
const MIN_FIT = 0.25;
const MIN_GAP = 0.15;

/**
 * Of other prompts given to the same group, the one the essay clearly fits better than its own
 * prompt; null when its own prompt fits as well (or nothing fits).
 */
export function betterPrompt(
  body: string,
  own: string,
  others: string[],
): { prompt: string; fit: number; ownFit: number } | null {
  const ownFit = promptFit(body, own);
  let best: { prompt: string; fit: number } | null = null;
  for (const p of others) {
    if (!p || p.trim() === own.trim()) continue;
    const fit = promptFit(body, p);
    if (!best || fit > best.fit) best = { prompt: p, fit };
  }
  if (!best || best.fit < MIN_FIT || best.fit - ownFit < MIN_GAP) return null;
  return { ...best, ownFit };
}

export interface TopicChoices {
  head: string[];
  tail: string[];
  items: Array<{ n: number; text: string }>;
}

/** "Topic 1: … Topic 2: …" (or "Đề 1 … Đề 2 …") in a prompt; null for an ordinary prompt. */
export function splitTopicChoices(prompt: string): TopicChoices | null {
  const lines = String(prompt || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const heads: Array<{ i: number; n: number; rest: string }> = [];
  lines.forEach((l, i) => {
    const m = l.match(/^(?:topic|đề)\s*([1-9])\s*[:.)\-–]?\s*(.*)$/i);
    if (m) heads.push({ i, n: Number(m[1]), rest: m[2] });
  });
  if (heads.length < 2) return null;
  const isTail = (l: string) =>
    /^(give reasons|write at least|topic chosen|you should write)/i.test(l);
  const items = heads
    .map((h, k) => {
      const end = k + 1 < heads.length ? heads[k + 1].i : lines.length;
      const body = [h.rest, ...lines.slice(h.i + 1, end)].filter((l) => l && !isTail(l));
      return { n: h.n, text: body.join(' ').trim() };
    })
    .filter((x) => x.text);
  if (items.length < 2) return null;
  const last = heads[heads.length - 1].i;
  return {
    head: lines.slice(0, heads[0].i).filter((l) => !/choose one|chọn (1|một)/i.test(l)),
    tail: lines.slice(last + 1).filter((l) => isTail(l) && !/^topic chosen/i.test(l)),
    items,
  };
}

/** Number written on a "Topic chosen: 2" line of the essay, if exactly one. */
export function topicChoiceFromText(body: string): number | null {
  const line = String(body || '')
    .split('\n')
    .find((l) => /topic\s*chosen|đề\s*(đã\s*)?chọn/i.test(l));
  if (!line) return null;
  const after = line.replace(/^.*?(topic\s*chosen|chọn)[^:]*:?/i, '').replace(/\(circle\)/i, '');
  const nums = [...new Set(after.match(/[1-9]/g) || [])];
  return nums.length === 1 ? Number(nums[0]) : null;
}

/**
 * For a "choose ONE topic" prompt: the prompt of the topic the essay answers (by the "Topic chosen"
 * line, else by its words), or a prompt telling the AI to identify the topic. null for an ordinary
 * prompt.
 */
export function pickTopic(
  body: string,
  prompt: string,
): { n: number; prompt: string; note: string } | null {
  const t = splitTopicChoices(prompt);
  if (!t) return null;
  const build = (text: string) => [...t.head, text, ...t.tail].join('\n');
  const chosen = topicChoiceFromText(body);
  let item = chosen ? t.items.find((x) => x.n === chosen) : undefined;
  let how = 'the "Topic chosen" line';
  if (!item) {
    const scored = t.items
      .map((x) => ({ x, fit: promptFit(body, x.text) }))
      .sort((a, b) => b.fit - a.fit);
    if (scored[0].fit >= MIN_FIT && scored[0].fit - scored[1].fit >= MIN_GAP) {
      item = scored[0].x;
      how = 'the words of the essay';
    }
  }
  if (item) return { n: item.n, prompt: build(item.text), note: `Topic ${item.n} (from ${how})` };
  return {
    n: 0,
    prompt: [
      'The student was asked to choose ONE of the following topics. Identify the topic the essay answers and assess it ONLY against that topic; do not penalise the student for not answering the other topic(s).',
      ...t.head,
      ...t.items.map((x) => `Topic ${x.n}: ${x.text}`),
      ...t.tail,
    ].join('\n'),
    note: 'Choose-one prompt: the topic was not clear, the AI identifies it',
  };
}

/** Key for spotting the same essay entered twice: letters and digits only, first 400. */
export function bodyKey(body: string): string {
  const k = String(body || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  return k.length >= 80 ? k.slice(0, 400) : '';
}

/** The AI's comment says the essay does not answer the prompt at all. */
export function aiSaysOffTopic(comment: string): boolean {
  return /lạc đề|sai đề|nhầm đề|không đúng đề|off[- ]topic|does not address the (prompt|question|topic)|unrelated to the (prompt|question|topic)/i.test(
    String(comment || ''),
  );
}
