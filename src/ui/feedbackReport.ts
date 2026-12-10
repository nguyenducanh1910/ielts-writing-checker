// The detailed feedback form of one essay as a file the teacher can keep or print:
// a Word document (.docx, built here without a library) or a PDF (the browser's print
// dialog, "Save as PDF"). Same content in both: scores, comments, the essay with the
// errors marked and numbered, and the list of errors with corrections.
import {
  CRITERIA,
  criterionLabel,
  TASK_TYPE_LABELS,
  type Criterion,
  type TaskType,
} from '../../shared/constants';
import { formatBand } from './format';
import {
  buildUpgrade,
  circled,
  segParagraphs,
  UPGRADE_COLORS,
  type UpgradeData,
  type UpSeg,
} from '../../shared/upgrade';

export interface ReportData {
  studentName: string;
  className?: string;
  title?: string;
  taskType: TaskType;
  prompt?: string;
  submittedAt?: string | null;
  wordCount?: number;
  body: string;
  overall: number;
  criteria: Record<Criterion, number>;
  feedback: Record<Criterion, string>;
  generalComment: string;
  errors: Array<{
    category: string;
    excerpt: string;
    start: number | null;
    end: number | null;
    correction: string;
    note: string;
    criterion?: string | null;
  }>;
  rewriteNote?: string;
  /** "Bài nâng cấp" improvements and band. */
  upgrade?: UpgradeData | null;
  rewriteDueAt?: string | null;
}

// ---- Content model ---------------------------------------------------------------------------

interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  mark?: boolean;
  sup?: boolean;
  strike?: boolean;
  color?: string;
}
type Block =
  | { kind: 'title' | 'h2' | 'h3'; text: string }
  | { kind: 'p' | 'bullet' | 'hint'; runs: Run[] }
  | { kind: 'table'; rows: string[][] };

const dateText = (iso: string | null | undefined) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
};

/** **bold**, *italic*, [text](url) and `code` inside one line of Markdown -> runs. */
function inline(text: string): Run[] {
  const plain = text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/`([^`]*)`/g, '$1');
  const runs: Run[] = [];
  const re = /(\*\*|__)(.+?)\1|(\*|_)([^*_\s][^*_]*?)\3/g;
  let last = 0;
  for (const m of plain.matchAll(re)) {
    if (m.index! > last) runs.push({ text: plain.slice(last, m.index) });
    runs.push(m[2] !== undefined ? { text: m[2], bold: true } : { text: m[4]!, italic: true });
    last = m.index! + m[0].length;
  }
  if (last < plain.length) runs.push({ text: plain.slice(last) });
  return runs.length ? runs : [{ text: '' }];
}

/** Feedback written in Markdown -> paragraphs, small headings and bullet points. */
function markdownBlocks(md: string): Block[] {
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: 'p', runs: inline(para.join(' ')) });
    para = [];
  };
  for (const raw of md.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const bullet = /^(?:[-*+•]|\d+[.)])\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      out.push({ kind: 'p', runs: [{ text: heading[1]!, bold: true }] });
    } else if (bullet) {
      flush();
      out.push({ kind: 'bullet', runs: inline(bullet[1]!) });
    } else if (/^>\s?/.test(line)) {
      para.push(line.replace(/^>\s?/, ''));
    } else para.push(line);
  }
  flush();
  return out;
}

/** The errors in essay order, without overlaps, numbered as in the list. */
function placedErrors(d: ReportData) {
  const sorted = [...d.errors].sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));
  const marks: Array<{ start: number; end: number; n: number }> = [];
  sorted.forEach((e, i) => {
    if (e.start === null || e.end === null || e.end <= e.start) return;
    const prev = marks[marks.length - 1];
    if (prev && e.start < prev.end) return;
    marks.push({ start: e.start, end: e.end, n: i + 1 });
  });
  return { sorted, marks };
}

/** The essay, one block per paragraph, with the errors highlighted and numbered. */
function essayBlocks(d: ReportData): Block[] {
  const { marks } = placedErrors(d);
  const out: Block[] = [];
  let pos = 0;
  const body = d.body.replace(/\r/g, '');
  for (const line of body.split('\n')) {
    const from = pos;
    const to = pos + line.length;
    pos = to + 1;
    if (!line.trim()) continue;
    const runs: Run[] = [];
    let at = from;
    for (const m of marks) {
      if (m.end <= from || m.start >= to) continue;
      const s = Math.max(m.start, from);
      const e = Math.min(m.end, to);
      if (s > at) runs.push({ text: body.slice(at, s) });
      runs.push({ text: body.slice(s, e), mark: true });
      if (m.end <= to) runs.push({ text: String(m.n), sup: true, bold: true, color: 'B42318' });
      at = e;
    }
    if (at < to) runs.push({ text: body.slice(at, to) });
    out.push({ kind: 'p', runs });
  }
  return out;
}

export function reportBlocks(d: ReportData): Block[] {
  const blocks: Block[] = [];
  const task = TASK_TYPE_LABELS[d.taskType] ?? d.taskType;
  blocks.push({ kind: 'title', text: 'IELTS Writing – Detailed feedback' });
  const info: Run[] = [
    { text: 'Student: ', bold: true },
    { text: d.studentName + (d.className ? ` (${d.className})` : '') },
  ];
  blocks.push({ kind: 'p', runs: info });
  blocks.push({
    kind: 'p',
    runs: [
      { text: 'Task: ', bold: true },
      { text: task + (d.title ? ` · ${d.title}` : '') },
      ...(d.submittedAt
        ? [{ text: ' · Submitted: ', bold: true }, { text: dateText(d.submittedAt) }]
        : []),
      ...(d.wordCount ? [{ text: ' · Words: ', bold: true }, { text: String(d.wordCount) }] : []),
    ],
  });
  if (d.prompt?.trim()) {
    blocks.push({ kind: 'h3', text: 'Task' });
    for (const line of d.prompt.split('\n').filter((l) => l.trim()))
      blocks.push({ kind: 'p', runs: [{ text: line.trim(), italic: true }] });
  }

  blocks.push({ kind: 'h2', text: `Overall band: ${formatBand(d.overall)}` });
  blocks.push({
    kind: 'table',
    rows: [
      ['Criterion', 'Band'],
      ...CRITERIA.map((c) => [criterionLabel(c, d.taskType), formatBand(d.criteria[c])]),
      ['Overall', formatBand(d.overall)],
    ],
  });
  if (d.rewriteNote?.trim() || d.rewriteDueAt) {
    blocks.push({ kind: 'h3', text: 'Rewrite required' });
    if (d.rewriteNote?.trim()) blocks.push({ kind: 'p', runs: inline(d.rewriteNote.trim()) });
    if (d.rewriteDueAt)
      blocks.push({ kind: 'p', runs: [{ text: `Due: ${dateText(d.rewriteDueAt)}`, bold: true }] });
  }

  blocks.push({ kind: 'h2', text: 'General comment' });
  blocks.push(
    ...(d.generalComment.trim()
      ? markdownBlocks(d.generalComment)
      : [{ kind: 'hint' as const, runs: [{ text: 'No general comment.' }] }]),
  );
  blocks.push({ kind: 'h2', text: 'Feedback by criterion' });
  for (const c of CRITERIA) {
    blocks.push({
      kind: 'h3',
      text: `${criterionLabel(c, d.taskType)} – ${formatBand(d.criteria[c])}`,
    });
    blocks.push(
      ...(d.feedback[c]?.trim()
        ? markdownBlocks(d.feedback[c])
        : [{ kind: 'hint' as const, runs: [{ text: 'No feedback for this criterion.' }] }]),
    );
  }

  const { sorted } = placedErrors(d);
  blocks.push({ kind: 'h2', text: `Essay with marked errors (${sorted.length})` });
  blocks.push({
    kind: 'hint',
    runs: [{ text: 'Highlighted words are errors; the small number matches the list below.' }],
  });
  blocks.push(...essayBlocks(d));
  if (sorted.length) {
    blocks.push({ kind: 'h2', text: 'Errors and corrections' });
    sorted.forEach((e, i) => {
      blocks.push({
        kind: 'p',
        runs: [
          { text: `${i + 1}. `, bold: true },
          { text: e.category, bold: true },
          { text: ': “' },
          { text: e.excerpt, color: 'B42318' },
          { text: '” → ' },
          { text: e.correction || '–', bold: true, color: '1A7F37' },
        ],
      });
      if (e.note.trim()) blocks.push({ kind: 'hint', runs: inline(e.note.trim()) });
    });
  }
  blocks.push(...upgradeBlocks(d));
  return blocks;
}

const segRun = (s: UpSeg): Run[] => {
  const num = (color: string): Run[] =>
    s.n !== undefined ? [{ text: circled(s.n), sup: true, bold: true, color }] : [];
  switch (s.kind) {
    case 'error':
      return [
        { text: s.text, strike: true, color: UPGRADE_COLORS.error },
        ...num(UPGRADE_COLORS.error),
      ];
    case 'fix':
      return [{ text: s.text, bold: true, color: UPGRADE_COLORS.fix }, ...num(UPGRADE_COLORS.fix)];
    case 'up':
      return [{ text: s.text, italic: true, color: UPGRADE_COLORS.up }];
    default:
      return [{ text: s.text }];
  }
};

/** "Bài nâng cấp": the essay as written (errors crossed out) and the upgraded copy. */
function upgradeBlocks(d: ReportData): Block[] {
  const built = buildUpgrade(d.body, d.errors, d.upgrade ?? null);
  if (!built.fixes && !built.ups) return [];
  const paras = (segs: UpSeg[]): Block[] =>
    segParagraphs(segs).map((p) => ({ kind: 'p' as const, runs: p.flatMap(segRun) }));
  const out: Block[] = [{ kind: 'h2', text: 'Bài nâng cấp' }];
  out.push({
    kind: 'hint',
    runs: [
      { text: 'gạch đỏ', strike: true, color: UPGRADE_COLORS.error },
      { text: ' = lỗi (số khớp danh sách lỗi) · ' },
      { text: 'xanh lá đậm', bold: true, color: UPGRADE_COLORS.fix },
      { text: ' = chỗ đã sửa · ' },
      { text: 'tím nghiêng', italic: true, color: UPGRADE_COLORS.up },
      { text: ' = chỗ nâng band · chữ đen = giữ nguyên' },
    ],
  });
  out.push({ kind: 'h3', text: 'Bài của em (giữ nguyên)' }, ...paras(built.original));
  out.push({ kind: 'h3', text: 'Bài nâng cấp' }, ...paras(built.upgraded));
  const band = d.upgrade?.band;
  if (band !== null && band !== undefined)
    out.push({
      kind: 'p',
      runs: [
        {
          text: `Bản nâng cấp này ở khoảng band ${formatBand(band)} (bài của em: ${formatBand(d.overall)}).`,
          bold: true,
        },
      ],
    });
  const notes = (d.upgrade?.items ?? []).filter((u) => u.note);
  if (notes.length) {
    out.push({ kind: 'h3', text: 'Vì sao những chỗ tím giúp nâng band' });
    for (const u of notes)
      out.push({
        kind: 'bullet',
        runs: [
          { text: u.improved, italic: true, color: UPGRADE_COLORS.up },
          { text: `: ${u.note}` },
        ],
      });
  }
  return out;
}

// ---- Word (.docx) ----------------------------------------------------------------------------

const xmlEscape = (s: string) =>
  s
    // Characters Word does not accept in XML
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function wRun(r: Run, size = 22): string {
  const props = [
    '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>',
    r.bold ? '<w:b/>' : '',
    r.italic ? '<w:i/>' : '',
    r.color ? `<w:color w:val="${r.color}"/>` : '',
    `<w:sz w:val="${size}"/>`,
    r.mark ? '<w:highlight w:val="yellow"/>' : '',
    r.sup ? '<w:vertAlign w:val="superscript"/>' : '',
    r.strike ? '<w:strike/>' : '',
  ].join('');
  return `<w:r><w:rPr>${props}</w:rPr><w:t xml:space="preserve">${xmlEscape(r.text)}</w:t></w:r>`;
}

function wPara(
  runs: Run[],
  opts: { size?: number; before?: number; after?: number; indent?: number; keep?: boolean } = {},
) {
  const pPr = [
    opts.keep ? '<w:keepNext/>' : '',
    `<w:spacing w:before="${opts.before ?? 0}" w:after="${opts.after ?? 120}" w:line="276" w:lineRule="auto"/>`,
    opts.indent ? `<w:ind w:left="${opts.indent}" w:hanging="240"/>` : '',
  ].join('');
  return `<w:p><w:pPr>${pPr}</w:pPr>${runs.map((r) => wRun(r, opts.size)).join('')}</w:p>`;
}

function wTable(rows: string[][]): string {
  const border = (side: string) =>
    `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="9CB8A8"/>`;
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('');
  const widths = [6000, 1600];
  const body = rows
    .map(
      (row, i) =>
        `<w:tr>${row
          .map(
            (cell, j) =>
              `<w:tc><w:tcPr><w:tcW w:w="${widths[j] ?? 1600}" w:type="dxa"/>${
                i === 0 ? '<w:shd w:val="clear" w:color="auto" w:fill="DDEFE4"/>' : ''
              }</w:tcPr>${wPara([{ text: cell, bold: i === 0 || i === rows.length - 1 }], { after: 40 })}</w:tc>`,
          )
          .join('')}</w:tr>`,
    )
    .join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${borders}</w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths
    .map((w) => `<w:gridCol w:w="${w}"/>`)
    .join('')}</w:tblGrid>${body}</w:tbl>${wPara([{ text: '' }], { after: 0 })}`;
}

export function documentXml(d: ReportData): string {
  const body = reportBlocks(d)
    .map((b) => {
      switch (b.kind) {
        case 'title':
          return wPara([{ text: b.text, bold: true, color: '1F4D36' }], { size: 32, after: 200 });
        case 'h2':
          return wPara([{ text: b.text, bold: true, color: '1F4D36' }], {
            size: 26,
            before: 240,
            after: 100,
            keep: true,
          });
        case 'h3':
          return wPara([{ text: b.text, bold: true }], {
            size: 23,
            before: 160,
            after: 60,
            keep: true,
          });
        case 'bullet':
          return wPara([{ text: '• ' }, ...b.runs], { indent: 360 });
        case 'hint':
          return wPara(
            b.runs.map((r) => ({ ...r, italic: true, color: r.color ?? '5B6B62' })),
            {
              size: 20,
            },
          );
        case 'table':
          return wTable(b.rows);
        default:
          return wPara(b.runs);
      }
    })
    .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    body +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>' +
    '</w:body></w:document>'
  );
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A ZIP archive with the files stored uncompressed (Word opens these normally). */
export function zipStore(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // stored
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, f.data.length, true);
    cd.setUint32(24, f.data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function buildDocx(d: ReportData): Uint8Array {
  const enc = new TextEncoder();
  return zipStore([
    {
      name: '[Content_Types].xml',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
    },
    {
      name: '_rels/.rels',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      ),
    },
    { name: 'word/document.xml', data: enc.encode(documentXml(d)) },
  ]);
}

// ---- PDF (print) -----------------------------------------------------------------------------

const htmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function htmlRuns(runs: Run[]): string {
  return runs
    .map((r) => {
      let t = htmlEscape(r.text);
      if (r.sup) t = `<sup>${t}</sup>`;
      if (r.bold) t = `<strong>${t}</strong>`;
      if (r.italic) t = `<em>${t}</em>`;
      if (r.mark) t = `<mark>${t}</mark>`;
      if (r.strike) t = `<s>${t}</s>`;
      if (r.color) t = `<span style="color:#${r.color}">${t}</span>`;
      return t;
    })
    .join('');
}

export function reportHtml(d: ReportData, fileTitle: string): string {
  const parts: string[] = [];
  let list = false;
  for (const b of reportBlocks(d)) {
    if (b.kind !== 'bullet' && list) {
      parts.push('</ul>');
      list = false;
    }
    if (b.kind === 'title') parts.push(`<h1>${htmlEscape(b.text)}</h1>`);
    else if (b.kind === 'h2') parts.push(`<h2>${htmlEscape(b.text)}</h2>`);
    else if (b.kind === 'h3') parts.push(`<h3>${htmlEscape(b.text)}</h3>`);
    else if (b.kind === 'hint') parts.push(`<p class="hint">${htmlRuns(b.runs)}</p>`);
    else if (b.kind === 'bullet') {
      if (!list) parts.push('<ul>');
      list = true;
      parts.push(`<li>${htmlRuns(b.runs)}</li>`);
    } else if (b.kind === 'table')
      parts.push(
        `<table>${b.rows
          .map(
            (row, i) =>
              `<tr>${row
                .map((c) => (i === 0 ? `<th>${htmlEscape(c)}</th>` : `<td>${htmlEscape(c)}</td>`))
                .join('')}</tr>`,
          )
          .join('')}</table>`,
      );
    else if (b.kind === 'p') parts.push(`<p>${htmlRuns(b.runs)}</p>`);
  }
  if (list) parts.push('</ul>');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${htmlEscape(fileTitle)}</title><style>
@page { size: A4; margin: 18mm; }
body { font: 11pt/1.5 Arial, Helvetica, sans-serif; color: #1b2420; }
h1 { font-size: 17pt; color: #1f4d36; margin: 0 0 10pt; }
h2 { font-size: 13pt; color: #1f4d36; margin: 16pt 0 6pt; break-after: avoid; }
h3 { font-size: 11.5pt; margin: 10pt 0 4pt; break-after: avoid; }
p { margin: 0 0 6pt; }
.hint { color: #5b6b62; font-style: italic; font-size: 10pt; }
mark { background: #fff3a3; }
sup { font-size: 7.5pt; }
table { border-collapse: collapse; margin: 4pt 0 8pt; }
th, td { border: 1px solid #9cb8a8; padding: 3pt 10pt; text-align: left; }
th { background: #ddefe4; }
tr:last-child td { font-weight: bold; }
ul { margin: 0 0 6pt 18pt; padding: 0; }
</style></head><body>${parts.join('\n')}</body></html>`;
}

// ---- Download --------------------------------------------------------------------------------

export function reportFileName(d: ReportData): string {
  const task = d.taskType === 'task2' ? 'Task 2' : 'Task 1';
  const date = dateText(d.submittedAt ?? new Date().toISOString()).replace(/\//g, '-');
  return `Nhan xet Writing - ${d.studentName} - ${task} - ${date}`
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function downloadDocx(d: ReportData) {
  const blob = new Blob([buildDocx(d) as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${reportFileName(d)}.docx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Opens the browser's print dialog for the form; choose "Save as PDF" there. */
export function printPdf(d: ReportData) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  frame.srcdoc = reportHtml(d, reportFileName(d));
  frame.addEventListener('load', () => {
    const w = frame.contentWindow;
    if (!w) return;
    // The page title becomes the suggested PDF file name.
    const title = document.title;
    document.title = reportFileName(d);
    w.focus();
    w.print();
    document.title = title;
    setTimeout(() => frame.remove(), 60000);
  });
  // Inside an open <dialog> the frame must sit in the dialog to be printable in some browsers.
  (document.querySelector('dialog[open]') ?? document.body).appendChild(frame);
}
