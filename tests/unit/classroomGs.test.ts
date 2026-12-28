// Tests for the class system (classroom/Code.gs). The file is plain Apps Script, so it is
// loaded into a sandbox with small stand-ins for the Google services each test needs.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { CLASSROOM_VERSION } from '../../src/versions';

const SOURCE = readFileSync(new URL('../../classroom/Code.gs', import.meta.url), 'utf8');

type Sandbox = Record<string, any>;

/** Script Properties kept in memory. */
function memoryProps(initial: Record<string, string> = {}) {
  const data: Record<string, string> = { ...initial };
  return {
    data,
    service: {
      getScriptProperties: () => ({
        getProperty: (k: string) => (k in data ? data[k] : null),
        setProperty: (k: string, v: string) => {
          data[k] = v;
        },
        deleteProperty: (k: string) => {
          delete data[k];
        },
        getProperties: () => ({ ...data }),
      }),
    },
  };
}

function load(globals: Sandbox = {}): Sandbox {
  const ctx: Sandbox = {
    console: { log: () => undefined },
    Session: { getScriptTimeZone: () => 'Asia/Ho_Chi_Minh' },
    PropertiesService: memoryProps().service,
    ...globals,
  };
  vm.createContext(ctx);
  // Top-level `const`/`let` are not properties of the sandbox: expose what the tests use.
  vm.runInContext(
    `${SOURCE}
;this.AiEmptyErrorForTest = AiEmptyError; this.__ = { STATUS, PortalError, CLASSROOM_VERSION, QUICK_SYNC_MINUTES, RUNTIME_WARN_MIN, S, C, SH, PORTAL_TEACHER,
  setProvider: (p) => { AI_PROVIDER_ = p; }, provider: () => AI_PROVIDER_ };`,
    ctx,
  );
  return ctx;
}

describe('class system code (classroom/Code.gs)', () => {
  it('declares the same version the web site expects', () => {
    expect(load().__.CLASSROOM_VERSION).toBe(CLASSROOM_VERSION);
  });

  it('notices a run stopped half-way and warns when no run has finished for 2 hours', () => {
    const props = memoryProps();
    const mails: any[] = [];
    const gs = load({
      PropertiesService: props.service,
      Utilities: { formatDate: (d: Date) => d.toISOString().slice(11, 16) },
      MailApp: { sendEmail: (m: any) => mails.push(m) },
    });
    const logs: string[][] = [];
    gs.log_ = (e: string, d: string) => logs.push([e, d]);
    gs.addRuntime_ = () => undefined;
    gs.getConfig_ = () => ({ reportEmail: 't@example.com' });
    // A normal run: marked finished
    gs.trackRun_(() => 1, 'hourlyJob');
    expect(props.data.RUN_ACTIVE_hourlyJob).toBeUndefined();
    expect(props.data.RUN_OK_hourlyJob).toBeTruthy();
    expect(gs.runHealth_()).toMatchObject({ stale: false, crash: null });
    // A run that died (out of memory) leaves its "started" mark and the step it was on
    props.data.RUN_ACTIVE_hourlyJob = JSON.stringify({
      at: new Date(Date.now() - 20 * 60000).toISOString(),
      step: 'chấm Hà Thu — L27 LS — Speaking: đọc file "a.mp4" (40MB)',
    });
    gs.trackRun_(() => 1, 'hourlyJob');
    expect(logs.find((l) => l[0] === 'Lượt chạy bị dừng')![1]).toContain('đọc file "a.mp4" (40MB)');
    expect(gs.runHealth_().crash.msg).toContain('Lượt chạy mỗi giờ');
    // A run that throws is not counted as finished
    const before = props.data.RUN_OK_hourlyJob;
    expect(() =>
      gs.trackRun_(() => {
        throw new Error('x');
      }, 'hourlyJob'),
    ).toThrow();
    expect(props.data.RUN_OK_hourlyJob).toBe(before);
    // No finished run for 3 hours: one alert email, not repeated within 6 hours
    props.data.RUN_OK_hourlyJob = new Date(Date.now() - 3 * 3600e3).toISOString();
    expect(gs.runHealth_().stale).toBe(true);
    gs.watchdogJob();
    gs.watchdogJob();
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toContain('đang dừng chạy tự động');
    expect(mails[0].body).toContain('a.mp4');
    // Back to normal: the alert can be sent again next time
    props.data.RUN_OK_hourlyJob = new Date().toISOString();
    expect(gs.watchdogJob()).toBe('ok');
    expect(props.data.WATCHDOG_ALERT_AT).toBeUndefined();
  });

  it('grades at the set times of day and catches up a missed one', () => {
    const props = memoryProps();
    const triggers: any[] = [];
    const vn = (d: Date) => new Date(d.getTime() + 7 * 3600e3).toISOString();
    const gs = load({
      PropertiesService: props.service,
      Utilities: {
        formatDate: (d: Date, _tz: string, f: string) =>
          f === 'XXX' ? '+07:00' : vn(d).slice(0, 10) + 'T',
      },
      ScriptApp: {
        getProjectTriggers: () => triggers,
        deleteTrigger: (t: any) => triggers.splice(triggers.indexOf(t), 1),
        newTrigger: (h: string) => ({
          timeBased: () => ({
            at: (d: Date) => ({
              create: () => triggers.push({ getHandlerFunction: () => h, at: d }),
            }),
          }),
        }),
      },
    });
    const now = Date.now();
    const next = gs.nextGradeSlotMs_(now);
    expect(next).toBeGreaterThan(now);
    expect(next - now).toBeLessThanOrEqual(24 * 3600e3);
    expect(['12:30', '16:40', '18:15', '22:15']).toContain(vn(new Date(next)).slice(11, 16));
    expect(gs.lastGradeSlotMs_(now)).toBeLessThanOrEqual(now);
    // One trigger for the next slot, not duplicated
    gs.ensureGradeSlotTrigger_();
    gs.ensureGradeSlotTrigger_();
    expect(triggers).toHaveLength(1);
    expect(triggers[0].at.getTime()).toBe(next);
    // A trigger whose time passed long ago without running is replaced
    props.data.NEXT_GRADE_AT = String(now - 3600e3);
    gs.ensureGradeSlotTrigger_();
    expect(triggers).toHaveLength(1);
    expect(Number(props.data.NEXT_GRADE_AT)).toBe(next);
    // A slot passed an hour ago with no grading after it: the hourly run grades instead
    gs.lastGradeSlotMs_ = () => now - 3600e3;
    props.data.GRADE_OK_AT = new Date(now - 3 * 3600e3).toISOString();
    expect(gs.gradeSlotMissed_()).toBe(true);
    props.data.GRADE_OK_AT = new Date(now - 30 * 60000).toISOString();
    expect(gs.gradeSlotMissed_()).toBe(false);
  });

  it('reads AI answers with extra text around the JSON', () => {
    const gs = load();
    expect(gs.tryParseJson_('{"a":1}')).toEqual({ a: 1 });
    expect(gs.tryParseJson_('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(gs.tryParseJson_('{"a":1}\n\nSome notes after the JSON.')).toEqual({ a: 1 });
    expect(gs.tryParseJson_('not json at all')).toBeUndefined();
  });

  it('tells Vietnamese feedback from English feedback', () => {
    const gs = load();
    const vi = {
      summary: 'Bài nói khá trôi chảy, em cần mở rộng ý và dùng thêm từ nối.',
      criteria: { FC: { comment: 'Em nói tự nhiên nhưng còn ngập ngừng ở phần 3.' } },
    };
    const en = {
      summary: 'The answer is fluent but the ideas need more development.',
      criteria: { FC: { comment: 'Natural delivery with some hesitation in part 3.' } },
    };
    expect(gs.looksVietnamese_(vi)).toBe(true);
    expect(gs.looksVietnamese_(en)).toBe(false);
  });

  it('works out the hand-in status from Classroom data', () => {
    const gs = load();
    const S = gs.__.STATUS;
    const due = new Date('2026-11-06T11:00:00Z');
    const before = new Date('2026-11-06T10:00:00Z');
    const after = new Date('2026-11-06T12:00:00Z');
    expect(gs.statusOf_({ state: 'TURNED_IN' }, before, due, after)).toBe(S.ON_TIME);
    expect(gs.statusOf_({ state: 'TURNED_IN' }, after, due, after)).toBe(S.LATE);
    expect(gs.statusOf_({ state: 'RETURNED' }, before, due, after)).toBe(S.RETURNED);
    expect(gs.statusOf_({ state: 'CREATED' }, null, due, before)).toBe(S.NOT_YET);
    expect(gs.statusOf_({ state: 'CREATED' }, null, due, after)).toBe(S.MISSING);
  });

  it('uses 23:59 Vietnam time when an assignment has a due date but no time', () => {
    const gs = load();
    const d = gs.dueDate_({ dueDate: { year: 2026, month: 11, day: 6 } });
    expect(d.toISOString()).toBe('2026-11-06T16:59:00.000Z');
  });

  it('rounds the average band like IELTS', () => {
    const gs = load();
    expect(gs.roundIelts_(6.125)).toBe(6);
    expect(gs.roundIelts_(6.25)).toBe(6.5);
    expect(gs.roundIelts_(6.75)).toBe(7);
  });

  it('logs a quick update only when something changed', () => {
    const logs: string[] = [];
    const gs = load({
      Utilities: { formatDate: () => '10' },
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
    });
    let a = 'Cập nhật nhanh 4 lớp, 9 bài tập, 120 lượt nộp (0 mới).';
    let b = 'Chấm: 0 bài R/L, 0 lượt AI';
    gs.syncAll_ = () => a;
    gs.gradeAll_ = () => b;
    gs.ensureGradeSlotTrigger_ = () => '';
    gs.log_ = (title: string, text: string) => logs.push(`${title}: ${text}`);
    gs.quickSyncJob();
    expect(logs).toHaveLength(0);
    a = 'Cập nhật nhanh 4 lớp, 9 bài tập, 120 lượt nộp (0 mới, 3 đổi trạng thái).';
    gs.quickSyncJob();
    a = 'Cập nhật nhanh 4 lớp, 9 bài tập, 120 lượt nộp (0 mới).';
    b = 'Chấm: 2 bài R/L, 0 lượt AI';
    gs.quickSyncJob();
    expect(logs).toHaveLength(2);
  });

  it('skips the quick update at night', () => {
    let synced = false;
    const gs = load({ Utilities: { formatDate: () => '3' } });
    gs.syncAll_ = () => {
      synced = true;
      return '';
    };
    gs.quickSyncJob();
    expect(synced).toBe(false);
  });

  it('scores with Groq from a Whisper transcript, trying the second model when the first is busy', () => {
    const calls: string[] = [];
    const gs = load({
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k: string) => (k === 'GROQ_API_KEY' ? 'k' : null),
        }),
      },
      Utilities: { newBlob: () => ({}), base64Decode: (x: string) => x },
      UrlFetchApp: {
        fetch: (url: string, opts: any) => {
          if (url.includes('transcriptions')) {
            calls.push('whisper');
            return { getResponseCode: () => 200, getContentText: () => 'I like reading books.' };
          }
          const body = JSON.parse(opts.payload);
          calls.push(body.model);
          if (body.model === 'openai/gpt-oss-120b') {
            return { getResponseCode: () => 503, getContentText: () => 'busy' };
          }
          expect(body.messages[0].content).toContain('I like reading books.');
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({ choices: [{ message: { content: '{"overall_band":6}' } }] }),
          };
        },
      },
    });
    const res = gs.callGroq_([
      { text: 'Grade this.' },
      { inline_data: { mime_type: 'audio/mp4', data: 'AAA' } },
    ]);
    expect(res).toEqual({ overall_band: 6 });
    expect(gs.__.provider()).toBe('groq');
    expect(calls).toEqual(['whisper', 'openai/gpt-oss-120b', 'llama-3.3-70b-versatile']);
    // Images and PDFs are left for Gemini.
    expect(
      gs.callGroq_([{ text: 'a' }, { inline_data: { mime_type: 'application/pdf', data: 'x' } }]),
    ).toBeUndefined();
  });

  it('adds up the time automatic runs take and warns the teacher once', () => {
    const props = memoryProps();
    const mails: string[] = [];
    const logs: string[] = [];
    const gs = load({
      PropertiesService: props.service,
      Utilities: { formatDate: () => '20261107' },
      MailApp: { sendEmail: (m: { subject: string }) => mails.push(m.subject) },
    });
    gs.getConfig_ = () => ({ reportEmail: 'teacher@example.com' });
    gs.log_ = (title: string) => logs.push(title);
    gs.addRuntime_(30 * 60000);
    expect(gs.runtimeTodayMs_()).toBe(30 * 60000);
    expect(mails).toHaveLength(0);
    gs.addRuntime_(45 * 60000);
    gs.addRuntime_(60000);
    expect(mails).toHaveLength(1);
    expect(logs).toEqual(['Sắp hết thời gian chạy']);
  });

  it('stops the quick update when the day is almost used up', () => {
    const props = memoryProps({ RT_10: String(80 * 60000) });
    let synced = false;
    const gs = load({
      PropertiesService: props.service,
      Utilities: { formatDate: () => '10' },
    });
    gs.syncAll_ = () => {
      synced = true;
      return '';
    };
    gs.quickSyncJob();
    expect(synced).toBe(false);
  });

  it('reads the per-option analysis of a Listening teacher file (no "Giải thích" heading)', () => {
    const gs = load();
    // Paragraphs as read from "L Teacher.docx" (L21): every table cell is its own paragraph.
    const row = (...cells: string[]) => cells;
    const paras = [
      '2. LISTENING',
      '2.1. Đáp án',
      ...row('Câu', 'Đáp án', 'Mức độ', 'Ghi chú'),
      ...row('1', 'A', 'Dễ', 'Câu 1–2: A, C – theo thứ tự bất kỳ'),
      '2.2. Transcript',
      ...row('— Questions 1 and 2 —'),
      ...row('TOM', 'In the city, rent is so high (A).'),
      '2.3. Phân tích từng phương án',
      'Đáp án đúng = phương án mà CẢ HAI người cùng đồng ý (handout L21).',
      'Questions 1–2: Which TWO reasons for moving to the countryside do both students think are the most important? → A, C',
      ...row('Phương án', 'KQ', 'Phân tích', 'Signpost'),
      ...row(
        'A',
        'lower housing costs',
        '✓',
        'Tom: “rent is so high” – Hannah: “I agree with that”.',
        'I agree with that',
      ),
      ...row(
        'B',
        'a healthier environment',
        '✗',
        'Hannah: “I’m not really convinced”.',
        'I’m not really convinced',
      ),
      'Questions 3–4: Which TWO problems of rural life do the students agree to mention? → B, D',
      ...row('Phương án', 'KQ', 'Phân tích', 'Signpost'),
      ...row(
        'B',
        'poor public transport',
        '✓',
        'Tom: “only two or three buses a day”.',
        'Yes, I agree',
      ),
      ...row(
        'D',
        'a lack of job opportunities',
        '✓',
        'Tom đổi ý: “But actually, you’re right”.',
        'But actually…',
      ),
      '2.4. Cụm Agree / Disagree của handout L21 xuất hiện trong bài',
      ...row('Loại', 'Cụm từ xuất hiện trong audio'),
      '2.5. Độ khó và độ phân hoá',
      ...row('Câu', 'Đáp án', 'Mức độ', 'p', 'D', 'Phân hoá', 'Lỗi dự kiến'),
      ...row('1', 'A', 'Dễ', '0.70', '0.30', 'Tốt', 'Không nhận ra paraphrase'),
      ...row('2', 'C', 'Trung bình', '0.58', '0.40', 'Rất tốt', 'Không nhận ra paraphrase'),
    ];
    const ex = gs.parseExplanations_(paras);
    expect(Object.keys(ex).sort()).toEqual(['1', '2', '3', '4']);
    expect(ex[1].text).toContain('Cặp câu 1–2: đáp án A, C (thứ tự bất kỳ)');
    expect(ex[1].text).toContain('A. lower housing costs ✓ — Tom: “rent is so high”');
    expect(ex[2].text).toContain('B. a healthier environment ✗');
    expect(ex[4].text).toContain('D. a lack of job opportunities ✓');
    expect(ex[4].text).not.toContain('Cụm từ xuất hiện'); // stops at the next numbered section
    expect(ex[1]).toMatchObject({ level: 'Dễ', p: '0.70', d: '0.30' });
  });

  it('still prefers a "Giải thích chi tiết" section when there is one', () => {
    const gs = load();
    const ex = gs.parseExplanations_([
      '3. Phân tích từng phương án',
      'Câu 1. Ignored question',
      '4. GIẢI THÍCH CHI TIẾT',
      'Câu 2. Where is the library?',
      'Giải thích: next to the bank.',
    ]);
    expect(Object.keys(ex)).toEqual(['2']);
    expect(ex[2].text).toContain('Giải thích: next to the bank.');
  });

  it("finds Teacher's Book sections under different headings", () => {
    const gs = load();
    const find = (kind: string, ...paras: string[]) => gs.tbSection_(paras, kind);
    expect(find('expl', 'Intro', '3. GIẢI THÍCH CHI TIẾT')).toBe(1);
    expect(find('expl', 'III. Lời giải chi tiết')).toBe(0);
    expect(find('expl', 'Phần 4: Đáp án và giải thích')).toBe(0);
    expect(find('expl', '2.3. Phân tích từng phương án')).toBe(0);
    expect(find('expl', '4.Answer explanations')).toBe(0);
    expect(find('expl', 'Phân tích', 'Đáp án đúng = phương án mà cả hai đồng ý')).toBe(-1);
    // "Giải thích chi tiết" wins over "Phân tích từng phương án" wherever they are.
    expect(find('expl', '2. Phân tích từng phương án', '3. Giải thích chi tiết')).toBe(1);
    expect(find('diff', '2.5. Độ khó và độ phân hoá')).toBe(0);
    expect(find('diff', '5. Mức độ khó')).toBe(0);
    expect(find('scale', '2.6. Thang đánh giá và phân loại lỗi')).toBe(0);
    expect(find('scale', '6. Thang điểm')).toBe(0);
    // A long sentence that only mentions the word is not a heading.
    expect(
      find(
        'expl',
        'Giải thích chi tiết cho từng câu nằm ở cuối tài liệu này, giáo viên xem trước khi chữa bài.',
      ),
    ).toBe(-1);
  });

  it("lists which Teacher's Book sections were found", () => {
    const gs = load();
    const report = gs.teacherBookReport_(
      'L Teacher.docx',
      ['2.1. Đáp án', '2.3. Phân tích từng phương án', '2.6. Thang đánh giá'],
      { 1: 'A' },
    );
    expect(report).toContain('đáp án ✓');
    expect(report).toContain('giải thích ✓ ("2.3. Phân tích từng phương án")');
    expect(report).toContain('độ khó ✗ (cần mục "Độ khó và độ phân hoá")');
    expect(report).toContain('thang đánh giá ✓');
  });

  it('counts only browser errors from the web version that is live now', () => {
    const gs = load();
    const built = '2026-11-07T03:00:00.000Z';
    const E = 'Lỗi trình duyệt';
    const rows = [
      [new Date('2026-11-06T08:05:00Z'), E, 'render #/essays/x: e.errors.map'], // before the fix, no tag
      [new Date('2026-11-07T04:00:00Z'), E, 'render #/a: boom\nBản web: 2026-11-06T14:46:40.004Z'], // old tab
      [new Date('2026-11-07T05:00:00Z'), E, 'render #/b: boom\nBản web: ' + built], // current
      [new Date('2026-11-07T05:30:00Z'), E, 'render #/c: boom'], // after the release, no tag
      [new Date('2026-11-07T05:40:00Z'), 'Chạy tự động', 'ok'],
    ];
    const r = gs.currentClientErrors_(rows, built);
    expect(r.current.map((x: any[]) => x[2].split(':')[0])).toEqual(['render #/b', 'render #/c']);
    expect(r.old).toBe(2);
    // Without version.json every error counts.
    expect(gs.currentClientErrors_(rows, undefined).current).toHaveLength(4);
  });

  it('takes only the letter from answers like "B (climate change)"', () => {
    const gs = load();
    expect(gs.normalizeKeyText_('B (climate change)')).toBe('B');
    expect(gs.normalizeKeyText_('iv (Paragraph C)')).toBe('iv');
    expect(gs.normalizeKeyText_('Hartley (chấp nhận: HARTLEY)')).toBe('Hartley|HARTLEY');
    expect(gs.normalizeKeyText_('(the) river')).toBe('(the) river');
    expect(gs.normalizeKeyText_('two hours / 2 hours')).toBe('two hours|2 hours');
    expect(gs.normalizeKeyText_('week')).toBe('week');
    expect(gs.matchAnswer_('B', gs.normalizeKeyText_('B (climate change)'))).toBe(true);
  });

  it('drops Vietnamese teacher notes from answer cells and splits "·" alternatives', () => {
    const gs = load();
    expect(gs.normalizeKeyText_('three · 3 · three times')).toBe('three|3|three times');
    expect(gs.normalizeKeyText_('Saturday (viết hoa hay thường đều được; sai: Thursday)')).toBe(
      'Saturday',
    );
    expect(
      gs.normalizeKeyText_('Hollis (phải đúng chính tả H-O-L-L-I-S; Marcus Hollis cũng chấp nhận)'),
    ).toBe('Hollis|Marcus Hollis');
    expect(gs.normalizeKeyText_('normal routine · routine (tuỳ GV) · sai: baseline')).toBe(
      'normal routine',
    );
    expect(
      gs.normalizeKeyText_('pressure (sai: heart rate / blood pressure – vượt ONE WORD)'),
    ).toBe('pressure');
    expect(gs.normalizeKeyText_('(a) water bottle')).toBe('(a) water bottle');
  });

  it('splits "A, B theo thứ tự bất kỳ" + "(xem câu trên)" into one letter per question', () => {
    const gs = load();
    const k = gs.spreadChoiceKeys_({
      6: 'Hollis',
      7: 'A, B theo thứ tự bất kỳ',
      8: '(xem câu trên)',
      9: 'C & E (in any order)',
      10: '',
      11: 'D',
    });
    expect(k).toEqual({ 6: 'Hollis', 7: 'A', 8: 'B', 9: 'C', 10: 'E', 11: 'D' });
  });

  it('splits a pair written on both questions: "A, C (either order)" at 14 and 15', () => {
    const gs = load();
    const k = gs.spreadChoiceKeys_({
      14: 'A, C (either order)',
      15: 'A, C (either order)',
      27: 'A, D (either order)',
      28: 'D, A (either order)',
      29: 'B and D – any order',
      30: 'B, D theo thứ tự tùy ý',
      31: 'E, F',
      32: 'A',
    });
    expect(k).toEqual({ 14: 'A', 15: 'C', 27: 'A', 28: 'D', 29: 'B', 30: 'D', 31: 'E', 32: 'A' });
  });

  it('reads a Listening teacher book with a "2b. Giải thích chi tiết" table (L teacher.docx)', () => {
    const gs = load();
    const row = (n: number, acc: string, ev: string, trap: string, lv: string) => [
      String(n),
      acc,
      ev,
      trap,
      lv,
    ];
    const paras = [
      '2. Đáp án',
      'Câu',
      'Section 1',
      'Câu',
      'Section 2',
      '1',
      'three times / 3 times',
      '11',
      'pressure',
      '2',
      'Saturday',
      '12',
      'A',
      'Quy đổi band tham khảo:',
      '39–40',
      '9.0',
      '2b. Giải thích chi tiết từng câu',
      'Cột Bằng chứng trích nguyên câu trong audio.',
      'SECTION 1 (Questions 1–10)',
      'Câu',
      'Đáp án chấp nhận',
      'Bằng chứng trong audio',
      'Bẫy / lưu ý',
      'Mức độ',
      ...row(1, 'three · 3 · three times', '“…three times a week.”', 'twice = cũ', 'Dễ'),
      ...row(2, 'Saturday (sai: Thursday)', '“…on Saturday morning.”', 'Thursday full', 'Dễ'),
      'SECTION 2 (Questions 11–20)',
      'Câu',
      'Đáp án chấp nhận',
      'Bằng chứng trong audio',
      'Bẫy / lưu ý',
      'Mức độ',
      ...row(11, 'pressure (sai: heart rate)', '“…blood pressure.”', 'ONE WORD', 'Khó'),
      ...row(12, 'A, D theo thứ tự bất kỳ', 'A: “…”', 'B bị phủ định', 'Trung bình'),
      '3. Hướng dẫn tạo audio',
    ];
    // The answer table stops at "2b.": the explanation table does not overwrite it
    expect(gs.parseKeyTable_(paras)).toEqual({
      1: 'three times|3 times',
      2: 'Saturday',
      11: 'pressure',
      12: 'A',
    });
    expect(gs.tbSection_(paras, 'expl')).toBe(16);
    const ex = gs.parseExplanations_(paras);
    expect(Object.keys(ex).sort()).toEqual(['1', '11', '12', '2']);
    expect(ex[1].level).toBe('Dễ');
    expect(ex[1].accept).toBe('three · 3 · three times');
    expect(ex[1].text).toContain('Bằng chứng trong audio: “…three times a week.”');
    expect(ex[11].text).toContain('Bẫy / lưu ý: ONE WORD');
    expect(ex[11].level).toBe('Khó');
  });

  it('reads the essay under "TASK 2 Answer" even without the dash (Phong, K230)', () => {
    const gs = load();
    // Paragraphs of "Phong Chu - Writing.docx": the student's line has no dash, the template's
    // "(continued)" line further down still has it.
    const essay = [
      'Nowadays, more and more people choose to work from home and communicate with their',
      'colleagues online instead of going to the office . Although this trend has some disadvantages',
      'I believe that the advantages are greater',
      'In conclusion , although working from home can lead to distractions but i believe its',
      'advantages outweigh its disadvantages because it save time and money and provides greats',
      'flexibility',
    ];
    const w = gs.parseWriting_([
      'WRITING TASK 2',
      'You should spend about 40 minutes on this task.',
      'Nowadays, more and more people work from home. Do the advantages outweigh the disadvantages?',
      'Write at least 250 words.',
      'TASK 2 Answer',
      ...essay,
      'TASK 2 – Answer (continued)',
      'Word count: ............',
    ]);
    expect(w.hasMarkers).toBe(true);
    expect(w.task2Answer).toBe(essay.join('\n'));
    expect(w.task2Prompt).toContain('Do the advantages outweigh');
    for (const mark of ['TASK 2 – Answer', 'Task 2: Answer', 'TASK 2 - Answer', 'TASK2 Answer']) {
      expect(gs.parseWriting_([mark, 'My essay text.']).task2Answer).toBe('My essay text.');
    }
    // Task 1 and Task 2 in one file stay apart.
    const both = gs.parseWriting_([
      'TASK 1 Answer',
      'Chart text.',
      'TASK 2 – Answer',
      'Essay text.',
    ]);
    expect([both.task1Answer, both.task2Answer]).toEqual(['Chart text.', 'Essay text.']);
    // The marker stuck to the next text in one paragraph (page break deleted): still found.
    const stuck = gs.parseWriting_([
      'WRITING TASK 2',
      'Many people today eat too much fast food. What problems can this cause?',
      'Write at least 250 words.',
      'TASK 2 – AnswerTASK 2 – Answer (continued)',
      'It is generally believed that many people eat too much fast food.',
      'In conclusion, this issue can be solved.',
      'Word count: ............',
    ]);
    expect(stuck.task2Answer).toBe(
      'It is generally believed that many people eat too much fast food.\nIn conclusion, this issue can be solved.',
    );
    expect(gs.parseWriting_(['TASK 2 – AnswerMy essay starts here.']).task2Answer).toBe(
      'My essay starts here.',
    );
  });

  it('accepts a practice file with Introduction / Overview labels instead of "TASK 1 – Answer"', () => {
    const gs = load();
    const file = [
      'WRITING TASK 1', // cover page
      'Write ONLY the Introduction and the Overview (about 50–70 words in total).',
      'WRITING TASK 1',
      'You should spend about 10 minutes on this task.',
      'The chart below shows the percentage of people who used different types of transport in 1960, 1980 and 2000.',
      'Summarise the information by selecting and reporting the main features.',
      'Write ONLY the Introduction and the Overview.',
      'Introduction',
      'Overview',
      'Word count: ............',
    ];
    const t = gs.parseWriting_(file);
    expect(t.hasMarkers).toBe(true);
    expect(t.mark1).toBe(false);
    expect(t.task1Prompt).toBe(
      'The chart below shows the percentage of people who used different types of transport in 1960, 1980 and 2000.\n' +
        'Summarise the information by selecting and reporting the main features.\n' +
        'Write ONLY the Introduction and the Overview.',
    );
    const s = gs.parseWriting_([
      ...file.slice(0, 8),
      'The bar chart compares how people travelled to work in 1960, 1980 and 2000.',
      'Overview',
      'Overall, car use rose sharply while walking fell.',
      'Word count: 25',
    ]);
    expect(s.task1Above).toBe(
      'The bar chart compares how people travelled to work in 1960, 1980 and 2000.\n' +
        'Overall, car use rose sharply while walking fell.',
    );
    // A prompt with no answer line and no answer area is still refused
    expect(gs.parseWriting_(file.slice(0, 7)).hasMarkers).toBe(false);
  });

  it('reads "WRITING TASK 2 – Answer" answer lines (Writing S.docx, Lesson 30)', () => {
    const gs = load();
    // Paragraphs of the teacher's file, empty lines left out as Word does not keep them as text
    const file = [
      'IELTS WRITING – PRACTICE TEST',
      'Level: Band 5.5 – 6.0   |   Lesson 30: Review – Writing Task 2 (Argumentative essay)',
      'WRITING TASK 2',
      'TIME   40 MINUTES',
      'INSTRUCTIONS TO CANDIDATES',
      'Write your answer on the lined pages. Write at least 250 words.',
      'INFORMATION FOR CANDIDATES',
      'Task 2 contributes twice as much as Task 1 to the Writing score in the real test.',
      'WRITING TASK 2',
      'You should spend about 40 minutes on this task.',
      'Write about the following topic:',
      'Many people think that playing games on mobile phones, tablets and other portable devices is bad for the players themselves and for the society they live in.',
      'Do you agree or disagree?',
      'Give reasons for your answer and include any relevant examples from your own knowledge or experience.',
      'Write at least 250 words.',
      'WRITING TASK 2 – Answer',
    ];
    const tail = ['WRITING TASK 2 – Answer (continued)', 'Number of words:'];
    const blank = gs.parseWriting_(file.concat(tail));
    expect(blank.hasMarkers).toBe(true);
    expect(blank.mark2).toBe(true);
    expect(blank.task2Prompt).toContain('Many people think that playing games');
    expect(blank.task2Prompt).toContain('Do you agree or disagree?');
    expect(blank.task2Prompt).not.toMatch(/Answer/);
    // Nothing written: the "Number of words:" line is not an essay
    expect(blank.task2Answer).toBe('');
    const done = gs.parseWriting_(
      file.concat(
        ['Mobile games are popular among teenagers.', 'However, they can be harmful.'],
        tail.slice(0, 1),
        ['In conclusion, moderation is key.', 'Number of words: 260'],
      ),
    );
    expect(done.task2Answer).toContain('Mobile games are popular among teenagers.');
    expect(done.task2Answer).toContain('In conclusion, moderation is key.');
    expect(done.task2Answer).not.toMatch(/continued|Number of words/);
    // A heading "WRITING TASK 2" alone is still a prompt heading, not an answer line
    expect(
      gs.parseWriting_(['WRITING TASK 2', 'Topic?', 'Write at least 250 words.']).hasMarkers,
    ).toBe(false);
  });

  it('takes the essay written above the answer line when the answer part is empty (Nhi Thảo, K232)', () => {
    const gs = load();
    const essay =
      'Nowadays, some people think that modern lifestyles are more beneficial for future generations than traditional ways of life. ' +
      'From my point of view, I agree with this statement because new trends help young people develop themselves and build better social connections.';
    const paras = [
      'WRITING TASK 2',
      'You should spend about 40 minutes on this task.',
      'Write about the following topic:',
      'Following new trends, rather than preserving old traditions, will benefit future generations more.To what extent do you agree or disagree?',
      'Give reasons for your answer and include any relevant examples from your own knowledge or experience.',
      'Write at least 250 words.',
      essay,
      'In conclusion, I strongly believe that following new trends is more benefit for future generations.',
      'TASK 2 – Answer',
      'TASK 2 – Answer (continued)',
      'Word count: ............',
    ];
    const w = gs.parseWriting_(paras);
    expect(w.task2Answer).toBe('');
    expect(w.task2Above).toContain('modern lifestyles');
    expect(w.task2Above).toContain('In conclusion');
    // The prompt sent to the AI no longer carries the student's essay.
    expect(w.task2Prompt).toContain('To what extent do you agree or disagree?');
    expect(w.task2Prompt).not.toContain('modern lifestyles');
    // Usual case: nothing between the instructions and the answer line.
    const usual = gs.parseWriting_([
      'WRITING TASK 2',
      'Topic?',
      'Write at least 250 words.',
      'TASK 2 – Answer',
      'Essay.',
    ]);
    expect([usual.task2Prompt, usual.task2Above, usual.task2Answer]).toEqual([
      'Topic?',
      '',
      'Essay.',
    ]);
  });

  it('lists students by class with tidy names, old classes apart, without the teacher (27/12)', () => {
    const gs = load({ Session: { getEffectiveUser: () => ({ getEmail: () => 'teacher@x.com' }) } });
    expect(gs.displayStudentName_('31.Dương Văn Tiến')).toBe('Dương Văn Tiến');
    expect(gs.displayStudentName_('Khuê Minh\\')).toBe('Khuê Minh');
    expect(gs.displayStudentName_('trung kiên')).toBe('Trung Kiên');
    const S = gs.__.S;
    const row = (
      cls: string,
      cid: string,
      name: string,
      email: string,
      st: string,
      band: unknown = '',
    ) => {
      const r: unknown[] = new Array(40).fill('');
      r[S['Lớp']] = cls;
      r[S['Course ID']] = cid;
      r[S['Học sinh']] = name;
      r[S['Email']] = email;
      r[S['Trạng thái']] = st;
      r[S['Band']] = band;
      r[S['Kỹ năng']] = 'Speaking';
      return r;
    };
    gs.pCourses_ = () => [{ id: 'k230', name: 'K230' }];
    gs.getConfig_ = () => ({ reportEmail: 'teacher@x.com' });
    gs.subHistory_ = () => [
      row('K230', 'k230', 'trung kiên', 'kien@x.com', 'Đã nộp', 6),
      row('K230', 'k230', 'trung kiên', 'kien@x.com', 'Thiếu (quá hạn)'),
      row('K230', 'k230', 'Đức Anh Nguyễn', 'teacher@x.com', 'Đã nộp'),
      row('IELTS 9', 'old', 'trang phan thu', 'thu@x.com', 'Đã nộp'),
      row('IELTS 9', 'old', 'trung kiên', 'kien@x.com', 'Đã nộp'),
    ];
    const r = gs.portalStudentList_();
    expect(r.classes).toEqual([
      { name: 'K230', active: true, students: 1 },
      { name: 'IELTS 9', active: false, students: 2 },
    ]);
    const kien = r.students.find((x: any) => x.className === 'K230');
    expect(kien).toMatchObject({ name: 'Trung Kiên', done: 1, total: 2, missing: 1, lastBand: 6 });
    expect(r.students.some((x: any) => x.email === 'teacher@x.com')).toBe(false);
    expect(r.students.filter((x: any) => x.email === 'kien@x.com')).toHaveLength(2);
  });

  it('gives the teacher a student’s whole history: Classroom, archive and web-only Writing (28/12)', () => {
    const props = memoryProps();
    const gs = load({ PropertiesService: props.service });
    const S = gs.__.S;
    const row = (
      id: string,
      skill: string,
      st: string,
      score = '',
      band: unknown = '',
      file = '',
      gs_ = '',
    ) => {
      const r: unknown[] = new Array(23).fill('');
      Object.entries({
        'Submission ID': id,
        'Kỹ năng': skill,
        'Trạng thái': st,
        Điểm: score,
        Band: band,
        'File nhận xét': file,
        'Trạng thái chấm': gs_,
        Email: 'an@x.com',
        'Học sinh': 'An',
        Lớp: 'K230',
        'Bài tập': 'L30',
      }).forEach(([k, v]) => (r[S[k]] = v));
      return r;
    };
    gs.pIso_ = (d: unknown) => (d ? String(d) : '');
    gs.loadKeyInfo_ = () => ({});
    gs.readTable_ = () => ({ rows: [] });
    gs.getConfig_ = () => ({ writingAppUrl: 'https://w/' });
    gs.writingConn_ = () => ({ url: 'u', secret: 's' });
    gs.blindHidden_ = () => ({ spk: true });
    gs.subHistory_ = () => [
      row('w', 'Writing Task 2', 'Đã nộp', 'TR 6', 6, 'https://w/#/admin/score/e1'),
      row('r', 'Reading (Academic)', 'Thiếu (quá hạn)', '30/40', 7),
      row('m', 'Listening', 'Thiếu (quá hạn)'),
      row('spk', 'Speaking', 'Đã nộp', '', 6.5, '', 'Đã chấm (AI) — chờ duyệt'),
    ];
    const essay = {
      taskType: 'task2',
      topic: 'Education',
      submittedAt: '2026-12-25T01:00:00Z',
      testDate: '2026-12-21',
      source: 'admin',
    };
    gs.callWritingApi_ = () => ({
      essays: [
        { id: 'e1', ...essay },
        { id: 'e2', ...essay, score: { c1: 6, c2: 6, c3: 6, c4: 5.5, overall: 6, comment: 'ok' } },
      ],
    });
    const d = gs.studentProgress_('an@x.com', false);
    const by = Object.fromEntries(d.history.map((x: any) => [x.id, x]));
    expect(Object.keys(by).sort()).toEqual(['e2', 'm', 'r', 'spk', 'w']); // e1 is already the Classroom row
    expect(by.e2).toMatchObject({
      band: '6',
      turnedInAt: '2026-12-21',
      originLabel: 'Bài thầy tải lên web',
    });
    expect(by.r).toMatchObject({ state: 'noturnin', score: '30/40', band: '7' });
    expect(by.m.state).toBe('missing');
    expect(by.spk).toMatchObject({ blind: true, band: '', summary: '' });
    expect(d.points.some((p: any) => p.skill === 'Speaking')).toBe(false);
    expect(d.bySkill.Writing.count).toBe(2);
    // The web being down is said, not hidden; students never get this list.
    gs.callWritingApi_ = () => {
      throw new Error('hỏng');
    };
    const down = gs.studentProgress_('an@x.com', false);
    expect(down.webError).toContain('hỏng');
    expect(down.history).toHaveLength(4);
    expect(gs.studentProgress_('an@x.com', true).history ?? null).toBeNull();
  });

  it('shows two accounts of one student as one person and hides test accounts (28/12)', () => {
    const gs = load({ Session: { getEffectiveUser: () => ({ getEmail: () => 't@x.com' }) } });
    const S = gs.__.S;
    const row = (email: string, name: string, cw: string, st: string, band: unknown = '') => {
      const r: unknown[] = new Array(23).fill('');
      r[S['Lớp']] = 'K230';
      r[S['Email']] = email;
      r[S['Học sinh']] = name;
      r[S['CourseWork ID']] = cw;
      r[S['Kỹ năng']] = 'Reading';
      r[S['Trạng thái']] = st;
      r[S['Band']] = band;
      r[S['Submission ID']] = email + cw;
      return r;
    };
    const miss = 'Thiếu (quá hạn)';
    const rows = [
      row('old@x.com', 'Nguyễn Ly', 'c1', 'Đã nộp', 7),
      row('new@x.com', 'Ly Nguyễn', 'c1', miss),
      row('old@x.com', 'Nguyễn Ly', 'c2', miss),
      row('new@x.com', 'Ly Nguyễn', 'c2', 'Đã nộp', 6),
      row('old@x.com', 'Nguyễn Ly', 'c3', miss),
      row('new@x.com', 'Ly Nguyễn', 'c3', miss),
      row('old@x.com', 'Nguyễn Ly', 'c4', miss),
      row('test@x.com', 'Thử', 'c1', miss),
    ];
    gs.pCourses_ = () => [];
    gs.blindHidden_ = () => ({});
    gs.subHistory_ = () => rows;
    gs.getConfig_ = () => ({
      mergeAccounts: 'Old@x.com = new@x.com; ',
      hideAccounts: 'test@x.com',
    });
    const { students, classes } = gs.portalStudentList_();
    expect(students).toHaveLength(1);
    expect(classes[0].students).toBe(1);
    expect(students[0]).toMatchObject({
      email: 'new@x.com',
      name: 'Ly Nguyễn',
      done: 2,
      total: 4,
      missing: 2,
    });
    expect(rows[0]![S['Email']]).toBe('old@x.com'); // sheet rows are not changed
    gs.loadKeyInfo_ = () => ({});
    gs.readTable_ = () => ({ rows: [] });
    gs.pIso_ = () => '';
    const asked: string[] = [];
    gs.writingConn_ = () => ({});
    gs.callWritingApi_ = (_c: unknown, _a: string, p: any) => (asked.push(p.email), { essays: [] });
    const p = gs.studentProgress_('old@x.com', false);
    expect(p).toMatchObject({ email: 'new@x.com', name: 'Ly Nguyễn' });
    expect(p.history).toHaveLength(4);
    expect(asked).toEqual(['new@x.com', 'old@x.com']);
    // The student's own page stays per account.
    expect(gs.studentProgress_('old@x.com', true).email).toBe('old@x.com');
  });

  it('turns scores Google Sheets stored as dates back into right/total (28/12)', () => {
    const wrote: unknown[] = [];
    const cells = [['28/40'], [null as unknown], [''], ['05/10/2026'], ['Đạt · 59 từ']];
    const range = (row: number) => ({
      setNumberFormat: (f: string) => wrote.push(f),
      // Like Google Sheets: once the column is text, a date cell reads as "07/08/2026".
      getValues: () => (wrote.push('read'), cells),
      setValue: (v: string) => wrote.push([row, v]),
    });
    const gs = load({});
    cells[1] = [vm.runInContext('new Date(2026, 7, 7)', gs)];
    const r: unknown[] = new Array(23).fill('');
    r[gs.__.S['Điểm']] = cells[1][0];
    expect(gs.fixScoreDate_(r)[gs.__.S['Điểm']]).toBe('7/8');
    gs.sheet_ = () => ({ getLastRow: () => 6, getMaxRows: () => 100, getRange: range });
    expect(gs.healScoreColumn_()).toBe(2);
    expect(wrote).toEqual(['read', '@', [3, '7/8'], [5, '5/10']]);
  });

  it('plays Listening audio once on the web, then opens it after the Form is submitted (27/12)', () => {
    const props = memoryProps();
    const cache: Record<string, string> = {};
    let submitted = false;
    const gs = load({
      PropertiesService: props.service,
      CacheService: {
        getScriptCache: () => ({
          get: (k: string) => cache[k] ?? null,
          put: (k: string, v: string) => (cache[k] = v),
        }),
      },
      Utilities: {
        computeDigest: (_a: unknown, s: string) => Array.from(s).map((c) => c.charCodeAt(0)),
        base64EncodeWebSafe: (b: number[]) => b.join('').replace(/\D/g, 'x') + 'abcdefghijkl',
        base64Encode: (b: number[]) => `b64:${b.length}`,
      },
      DigestAlgorithm: {},
      DriveApp: { getFileById: () => ({ getSize: () => 9 * 1024 * 1024 }) },
      FormApp: {
        openByUrl: () => ({
          getResponses: () => (submitted ? [{ getRespondentEmail: () => 'an@x.com' }] : []),
        }),
      },
      ScriptApp: { getOAuthToken: () => 't' },
      UrlFetchApp: {
        fetch: (_u: string, o: any) => {
          const [a, b] = o.headers.Range.replace('bytes=', '').split('-').map(Number);
          return { getResponseCode: () => 206, getContent: () => new Array(b - a + 1).fill(0) };
        },
      },
    });
    gs.Utilities.DigestAlgorithm = { SHA_256: 1 };
    // Assigning: audio is not attached, it is kept for the web page.
    const plan: any = {
      attach: [
        { id: 'pdf', name: 'Listening.pdf', mode: 'VIEW' },
        { id: 'a2', name: 'Listening Part 2.mp3', mode: 'VIEW', audio: true, mime: 'audio/mpeg' },
        { id: 'a1', name: 'Listening Part 1.mp3', mode: 'VIEW', audio: true, mime: 'audio/mpeg' },
      ],
      warnings: [],
      summaryParts: [],
    };
    gs.planListenOnce_(plan);
    expect(plan.attach.map((a: any) => a.id)).toEqual(['pdf']);
    expect(plan.listenAudio.map((a: any) => a.id)).toEqual(['a1', 'a2']);
    expect(() => gs.planListenOnce_({ attach: [], warnings: [], summaryParts: [] })).toThrow(
      /chưa có file nghe/,
    );
    const text = gs.assignDescription_({
      due: null,
      skills: ['L'],
      rl: [{ k: 'L', name: 'Listening', total: 40 }],
      session: 'L30',
      className: 'K230',
      listenAudio: plan.listenAudio,
    });
    expect(text).toContain('CHỈ PHÁT 1 LẦN');

    const token = 'abcdef1234567890abcd';
    const S = gs.__.S;
    const C = gs.__.C;
    const cw: unknown[] = new Array(40).fill('');
    cw[C['CourseWork ID']] = 'cw1';
    cw[C['Tiêu đề']] = 'L30 L';
    cw[C['Dữ liệu bài (JSON)']] = JSON.stringify({
      forms: { L: 'https://docs.google.com/forms/d/x/edit' },
      listenOnce: { token, form: 'https://forms/x', audio: plan.listenAudio },
    });
    const sub: unknown[] = new Array(40).fill('');
    sub[S['CourseWork ID']] = 'cw1';
    sub[S['Email']] = 'an@x.com';
    gs.readTable_ = (name: string) => ({ rows: name === gs.__.SH.CW ? [cw] : [sub] });
    const an = { email: 'an@x.com' };
    expect(() => gs.listenGet_({ token }, { email: 'other@x.com' })).toThrow(/không thuộc lớp/);
    let d = gs.listenGet_({ token }, an);
    expect(d.audio.map((a: any) => a.name)).toEqual(['Listening Part 1', 'Listening Part 2']);
    expect(d.state).toMatchObject({ started: false, ended: false, unlocked: false });
    // 9 MB file in 4 MB parts
    expect(gs.listenChunk_({ token, i: 0, part: 2 }, an)).toMatchObject({
      parts: 3,
      data: 'b64:1048576',
    });
    // Progress only moves forward.
    gs.listenProgress_({ token, i: 0, t: 120 }, an);
    gs.listenProgress_({ token, i: 0, t: 30 }, an);
    expect(gs.listenGet_({ token }, an).state).toMatchObject({ i: 0, t: 120, started: true });
    gs.listenProgress_({ token, i: 1, t: 400, ended: true }, an);
    expect(() => gs.listenChunk_({ token, i: 0, part: 0 }, an)).toThrow(/Nộp Form xong/);
    // Form submitted: the audio opens.
    submitted = true;
    d = gs.listenGet_({ token }, an);
    expect(d.state.unlocked).toBe(true);
    expect(gs.listenChunk_({ token, i: 1, part: 0 }, an).parts).toBe(3);
  });

  it('picks 3 Speaking results a week for blind grading and measures the AI on them (26/12)', () => {
    const props = memoryProps();
    const appended: unknown[][] = [];
    const sheet = {
      getLastRow: () => appended.length + 1,
      appendRow: (r: unknown[]) => appended.push(r),
      getRange: (_r: number, _c: number, n: number) => ({
        getValues: () => appended.slice(0, n),
        setValues: () => undefined,
      }),
    };
    const gs = load({
      PropertiesService: props.service,
      SpreadsheetApp: { getActive: () => ({ getSheetByName: () => sheet }) },
      Utilities: { formatDate: () => '2026-52' },
    });
    gs.initTable_ = () => sheet;
    const view = (id: string, skill = 'Speaking', kind = 'review') => ({
      id,
      skill,
      gradeKind: kind,
      sentAt: '',
      band: '6',
    });
    const views = [
      view('a'),
      view('b'),
      view('c'),
      view('d'),
      view('w', 'Writing'),
      view('s', 'Speaking', 'sent'),
    ];
    const st = gs.blindWeek_(views);
    expect(st.ids).toHaveLength(3);
    expect(st.ids.every((id: string) => 'abcd'.includes(id))).toBe(true);
    // Same week: same picks.
    expect(gs.blindWeek_(views).ids).toEqual(st.ids);
    // A pick approved before blind grading is replaced.
    const left = views.filter((v) => v.id !== st.ids[0]);
    const st2 = gs.blindWeek_(left);
    expect(st2.ids).toHaveLength(3);
    expect(st2.ids).not.toContain(st.ids[0]);

    const S = gs.__.S;
    const row: unknown[] = new Array(40).fill('');
    row[S['Submission ID']] = st2.ids[0];
    row[S['Band']] = 6.5;
    row[S['Học sinh']] = 'An';
    gs.pFindSub_ = () => ({ r: row });
    expect(() => gs.portalBlindSave_({ id: st2.ids[0], band: '6.3' })).toThrow(/bước 0.5/);
    const res = gs.portalBlindSave_({ id: st2.ids[0], band: '6' });
    expect(res.message).toContain('cao hơn thầy 0.5');
    expect(() => gs.portalBlindSave_({ id: st2.ids[0], band: '6' })).toThrow(/chấm mù bài này rồi/);
    appended[0][1] = vm.runInContext('new Date()', gs);
    const acc = gs.blindAccuracy_();
    expect(acc).toMatchObject({ n: 1, bias: 0.5, within: 100, exact: 0 });
  });

  it('lists students who left work incomplete for over 3 days in the morning report (26/12)', () => {
    const gs = load();
    const S = gs.__.S;
    const row = (name: string, daysAgo: number) => {
      const r: unknown[] = new Array(40).fill('');
      r[S['Học sinh']] = name;
      r[S['Bài tập']] = 'L30 RW';
      r[S['Kỹ năng']] = 'Writing';
      r[S['Trạng thái chấm']] = 'Bỏ qua: HS chưa viết Task 2';
      r[S['Chấm lúc']] = vm.runInContext(`new Date(Date.now() - ${daysAgo} * 86400e3)`, gs);
      return r;
    };
    const t = gs.todoLists_([row('An', 1), row('Bình', 4), row('Chi', 20)], { remindMaxDays: 7 });
    expect(t.incompleteOld.map((x: any) => x.student)).toEqual(['Bình']);
    const html = gs.todoEmailSection_(t);
    expect(html).toContain('Nộp thiếu quá 3 ngày');
    expect(html).toContain('Bình — L30 RW · Writing (4 ngày)');
  });

  it('re-checks Writing skipped as empty once per new version', () => {
    const props = memoryProps();
    const cells: Array<[number, unknown[]]> = [];
    const gs = load({ PropertiesService: props.service });
    gs.healScoreColumn_ = () => 0;
    const S = gs.__.S;
    const row = (status: string, sent = '') => {
      const r: unknown[] = new Array(40).fill('');
      r[S['Trạng thái chấm']] = status;
      r[S['Đã gửi lúc']] = sent;
      return r;
    };
    const rows = [
      row('Bỏ qua: HS chưa viết Task 2 (phần dưới dòng "TASK 2 – Answer" trống)'),
      row(
        'Lỗi: không thấy dòng "TASK 2 – Answer" trong file Word của HS (có thể đã bị xoá) — cần kiểm tra tay',
      ),
      row('Bỏ qua: HS chưa viết Task 2 (phần dưới dòng "TASK 2 – Answer" trống)', 'sent'),
      row('Đã chấm'),
      row('Lỗi: AI không trả kết quả'),
    ];
    gs.readTable_ = () => ({
      rows,
      sh: { getRange: (i: number) => ({ setValues: (v: unknown[][]) => cells.push([i, v[0]]) }) },
    });
    expect(gs.recheckWritingSkips_()).toBe(
      'Chấm lại 1 bài Writing trước đó không đọc được phần bài làm | Chấm lại 1 bài trước đó bị lỗi "AI không trả kết quả"',
    );
    // "HS chưa viết Task" is no longer re-queued on every new version (recheckIncompleteFiles_ waits for a file change)
    expect(cells).toEqual([
      [3, ['Chờ chấm', '']],
      [6, ['Chờ chấm', '']],
    ]);
    expect(gs.recheckWritingSkips_()).toBe(''); // once per version
  });

  it('tries another Gemini model when one answers with no text, then waits instead of failing', () => {
    const models: string[] = [];
    let blank = 2;
    const gs = load({
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k: string) => (k === 'GEMINI_API_KEY' ? 'k' : null),
          deleteProperty: () => undefined,
        }),
      },
      UrlFetchApp: {
        fetch: (url: string) => {
          models.push(decodeURIComponent(url.split('/models/')[1].split(':')[0]));
          const cand =
            blank-- > 0
              ? { finishReason: 'OTHER', content: { parts: [] } }
              : { content: { parts: [{ text: '{"overall_band":6}' }] } };
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({ candidates: [cand] }),
          };
        },
      },
    });
    gs.callBackupAi_ = () => undefined;
    expect(gs.callGemini_([{ text: 'x' }], { model: 'gemini-flash-latest' })).toEqual({
      overall_band: 6,
    });
    expect(models).toEqual(['gemini-flash-latest', 'gemini-3.8-flash', 'gemini-flash-lite-latest']);
    // Every model blank: a waiting error, not a permanent one
    blank = 99;
    expect(() => gs.callGemini_([{ text: 'x' }], { model: 'gemini-flash-latest' })).toThrow(
      /AI không trả kết quả \(dừng: OTHER\), sẽ chấm lại lần sau/,
    );
    expect(
      gs.aiEmptyTries_('Chờ: AI không trả kết quả (dừng: OTHER), sẽ chấm lại lần sau [lần 2/3]'),
    ).toBe(2);
    expect(gs.aiEmptyTries_('Chờ: Gemini quá tải, sẽ chấm lại lần sau')).toBe(0);
  });

  it('keeps the 8 newest backups of each kind', () => {
    const trashed: string[] = [];
    const file = (name: string, day: number) => ({
      getName: () => name,
      getDateCreated: () => new Date(2026, 0, day),
      setTrashed: () => trashed.push(name),
    });
    const files = [
      ...Array.from({ length: 10 }, (_, i) => file(`Sao lưu ${i} · Lớp học · Sheet`, i + 1)),
      ...Array.from({ length: 9 }, (_, i) => file(`Sao lưu ${i} · Dữ liệu web Writing`, i + 1)),
      file('Ghi chú của thầy', 1),
    ];
    const folder = {
      getFiles: () => {
        let i = 0;
        return { hasNext: () => i < files.length, next: () => files[i++] };
      },
    };
    const gs = load();
    expect(gs.pruneBackups_(folder)).toBe(3);
    expect(trashed.sort()).toEqual([
      'Sao lưu 0 · Dữ liệu web Writing',
      'Sao lưu 0 · Lớp học · Sheet',
      'Sao lưu 1 · Lớp học · Sheet',
    ]);
  });

  it('reads TASK 2 – Answer when soft line breaks (<w:br/> / Shift+Enter) keep everything in one paragraph (Thành Khôi, IELTS 11)', () => {
    const gs = load();
    const xml =
      '<w:document><w:body>' +
      '<w:p><w:r><w:t>WRITING TASK 2</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>In many countries, people are consuming more sugar-based drinks. Why is this the case? What measures can be taken?</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>Write at least 250 words.</w:t><w:br w:type="textWrapping"/><w:t>TASK 2 – Answer</w:t><w:br/>' +
      '<w:t>Consuming sugar-based drinks is becoming increasingly popular in many nations.</w:t><w:br/><w:br/>' +
      '<w:t>In conclusion, raising taxes and educating consumers can curb sugary drink intake.</w:t><w:br/>' +
      '<w:t>Word count: ............</w:t></w:r></w:p>' +
      '</w:body></w:document>';
    const paras = gs.docxXmlToParagraphs_(xml);
    expect(paras).toHaveLength(3); // Word still has 3 <w:p> nodes (Teacher's Book tables rely on this)
    const w = gs.parseWriting_(paras);
    expect(w.hasMarkers).toBe(true);
    expect(w.task2Prompt).toContain('sugar-based drinks');
    expect(w.task2Prompt).not.toContain('Consuming sugar-based drinks');
    expect(w.task2Answer).toBe(
      'Consuming sugar-based drinks is becoming increasingly popular in many nations.\n' +
        'In conclusion, raising taxes and educating consumers can curb sugary drink intake.',
    );
    // Google Docs soft line breaks (\u000b) are split in the same way.
    const gdoc = gs.parseWriting_([
      'Write at least 250 words.\u000bTASK 2 – Answer\u000bMy essay.',
    ]);
    expect([gdoc.hasMarkers, gdoc.task2Answer]).toEqual([true, 'My essay.']);
  });

  it('grades a submission explicitly queued as "Chờ chấm" even if the student later unsubmitted on Classroom', () => {
    const gs = load();
    const S = gs.__.S;
    const STATUS = gs.__.STATUS;
    const makeRow = (status: string, turned: unknown, gradeStatus: string, fileIds = '') => {
      const r: unknown[] = new Array(30).fill('');
      r[S['Trạng thái']] = status;
      r[S['Nộp lúc']] = turned;
      r[S['Trạng thái chấm']] = gradeStatus;
      r[S['File IDs']] = fileIds;
      return r;
    };
    // Reclaimed after turning in on time, then queued by recheckWritingSkips_ or teacher "Chấm lại".
    expect(
      gs.needsGrading_(makeRow(STATUS.MISSING, new Date('2026-11-07T06:34:00Z'), 'Chờ chấm')),
    ).toBe(true);
    // Once graded/skipped, it must not loop on subsequent runs.
    expect(
      gs.needsGrading_(
        makeRow(STATUS.MISSING, new Date('2026-11-07T06:34:00Z'), 'Đã gửi lên web — chờ chấm'),
      ),
    ).toBe(false);
    // Unsubmitted row with no turn-in and no file is never graded.
    expect(gs.needsGrading_(makeRow(STATUS.MISSING, '', 'Chờ chấm', ''))).toBe(false);
  });

  it('cuts automatic trigger runtime: 15-min quickSync, skips right after sync, skips unchanged Sheet writes and completed Forms', () => {
    const props = memoryProps({ LAST_SYNC_MS: String(Date.now() - 2 * 60000) });
    let synced = false;
    const gs = load({
      PropertiesService: props.service,
      Utilities: { formatDate: () => '10' },
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
    });
    expect(gs.__.QUICK_SYNC_MINUTES).toBe(15);
    gs.syncAll_ = () => {
      synced = true;
      return '';
    };
    gs.quickSyncJob();
    expect(synced).toBe(false); // skipped because syncAll_ ran 2 minutes ago

    // Dirty check in writeCols_: skips setValues when unchanged, writes when changed.
    let writes = 0;
    const d = new Date('2026-11-07T06:34:00Z');
    const t = {
      rows: [['IELTS 11', new Date(d.getTime()), 'Đã nộp']],
      orig: [['IELTS 11', new Date(d.getTime()), 'Đã nộp']],
      sh: { getRange: () => ({ setValues: () => writes++ }) },
    };
    gs.writeCols_(t, 0, 2);
    expect(writes).toBe(0);
    t.rows[0][2] = 'Đã trả bài';
    gs.writeCols_(t, 0, 2);
    expect(writes).toBe(1);
    gs.writeCols_(t, 0, 2);
    expect(writes).toBe(1);

    // writeGrade_ skips redundant writes when "Chờ: chưa thấy câu trả lời..." repeats.
    const S = gs.__.S;
    const subRow: unknown[] = new Array(30).fill('');
    subRow[S['Trạng thái chấm']] = 'Chờ: chưa thấy câu trả lời trên Form của HS này';
    let gradeWrites = 0;
    const subT = {
      rows: [subRow],
      sh: { getRange: () => ({ setValues: () => gradeWrites++ }) },
    };
    gs.writeGrade_(subT, 0, {
      status: 'Chờ: chưa thấy câu trả lời trên Form của HS này',
      waiting: true,
    });
    expect(gradeWrites).toBe(0);

    // sendRLResults_ does not open FormApp when all graded students already have Đã gửi lúc.
    let formOpens = 0;
    gs.getFormResponses_ = () => {
      formOpens++;
      return {};
    };
    const sentRow: unknown[] = new Array(30).fill('');
    sentRow[S['CourseWork ID']] = 'cw1';
    sentRow[S['Kỹ năng']] = 'Reading (Academic)';
    sentRow[S['Email']] = 'hs@example.com';
    sentRow[S['Trạng thái chấm']] = 'Đã chấm';
    sentRow[S['Đã gửi lúc']] = new Date();
    const cw: unknown[] = new Array(20).fill('');
    cw[11] = 'cw1'; // CourseWork ID
    gs.sendRLResults_(
      { rows: [sentRow], sh: {} },
      { cw, skill: 'Reading (Academic)', formUrl: 'https://docs.google.com/forms/d/x/edit' },
      {},
      {},
      {},
      { sent: 0, waitQuota: 0 },
    );
    expect(formOpens).toBe(0);
  });

  it('skips an R/L part whose submissions have not changed since the last look', () => {
    const gs = load();
    const { S, C } = gs.__;
    const cw: unknown[] = new Array(25).fill('');
    cw[C['CourseWork ID']] = 'cw1';
    cw[C['Tiêu đề']] = 'L29 LS';
    cw[C['Kỹ năng']] = 'Listening';
    cw[C['Chấm tự động']] = true;
    // A Date of the script's own realm (instanceof Date is checked)
    cw[C['Hạn nộp']] = vm.runInContext(`new Date(${Date.now() - 5 * 3600e3})`, gs);
    cw[C['Mã đáp án']] = 'K1';
    cw[C['Form URL']] = 'https://docs.google.com/forms/d/x/edit';
    cw[C['Dữ liệu bài (JSON)']] = JSON.stringify({ info: { L: true } });
    const sub: unknown[] = new Array(25).fill('');
    sub[S['CourseWork ID']] = 'cw1';
    sub[S['Kỹ năng']] = 'Listening';
    sub[S['Email']] = 'hs@example.com';
    sub[S['Trạng thái']] = 'Đã nộp';
    sub[S['Trạng thái chấm']] = 'Đã chấm';
    const cwT = { rows: [cw], sh: { getRange: () => ({ setValue: () => undefined }) } };
    const subT = { rows: [sub], sh: {} };
    gs.ensureConfigRows_ = () => undefined;
    gs.getConfig_ = () => ({ autoSendRL: true, itemAnalysis: true, rlDelayH: 0, days: 14 });
    gs.readTable_ = (name: string) => (name === gs.__.SH.CW ? cwT : subT);
    gs.loadAnswerKeys_ = () => ({ K1: { 1: ['a'] } });
    gs.loadBands_ = () => ({});
    gs.loadKeyInfo_ = () => ({});
    gs.timeUp_ = () => false;
    let looks = 0;
    gs.sendRLResults_ = () => {
      looks++;
    };
    gs.analyzeItems_ = () => '';
    gs.rlAfterDeadline_({});
    expect(looks).toBe(1);
    // Nothing changed: the Form is not opened again
    gs.rlAfterDeadline_({});
    expect(looks).toBe(1);
    // A new submission: looked at again
    const sub2 = sub.slice();
    sub2[S['Email']] = 'hs2@example.com';
    subT.rows.push(sub2);
    gs.rlAfterDeadline_({});
    expect(looks).toBe(2);
    // After RL_RECHECK_MS it is looked at again even without changes
    const d = JSON.parse(String(cw[C['Dữ liệu bài (JSON)']]));
    d.rlCheck.L.at -= 7 * 3600e3;
    cw[C['Dữ liệu bài (JSON)']] = JSON.stringify(d);
    gs.rlAfterDeadline_({});
    expect(looks).toBe(3);
    // The teacher's "analyse now" always runs
    gs.rlAfterDeadline_({ analyzeNow: true });
  });

  it('retries a Google Classroom page after a temporary error, but not a permission error', () => {
    const waits: number[] = [];
    const gs = load({ Utilities: { sleep: (ms: number) => waits.push(ms) } });
    let calls = 0;
    const out = gs.listAll_((tok?: string) => {
      calls++;
      if (calls === 1)
        throw new Error(
          'API call to classroom.courses.students.list failed with error: Internal error encountered.',
        );
      return tok ? { students: [{ id: 2 }] } : { students: [{ id: 1 }], nextPageToken: 'p2' };
    }, 'students');
    expect(out.map((x: { id: number }) => x.id)).toEqual([1, 2]);
    expect(calls).toBe(3);
    expect(waits).toEqual([2000]);
    expect(() =>
      gs.listAll_(() => {
        throw new Error('The caller does not have permission');
      }, 'students'),
    ).toThrow(/permission/);
    expect(waits).toEqual([2000]);
    // Still failing after 3 tries: the error is reported
    expect(() =>
      gs.listAll_(() => {
        throw new Error('Service unavailable');
      }, 'students'),
    ).toThrow(/unavailable/);
    expect(waits).toEqual([2000, 2000, 6000]);
  });

  it('a Speaking feedback file has no word count and calls the error column "Câu nói"', () => {
    const paras: string[] = [];
    const tables: string[][][] = [];
    const el = () => ({ setHeading: () => el(), setItalic: () => el(), setFontSize: () => el() });
    const cell = {
      setBackgroundColor: () => cell,
      editAsText: () => ({ setBold: () => undefined }),
    };
    const body = {
      appendParagraph: (t: string) => {
        paras.push(t);
        return el();
      },
      appendListItem: () => el(),
      appendTable: (rows: string[][]) => {
        tables.push(rows);
        return { getRow: () => ({ getNumCells: () => rows[0]!.length, getCell: () => cell }) };
      },
    };
    const gs = load({
      DocumentApp: {
        ParagraphHeading: { TITLE: 'T', HEADING2: 'H2' },
        create: () => ({
          getId: () => 'd1',
          getBody: () => body,
          saveAndClose: () => undefined,
          getUrl: () => 'u',
        }),
      },
      DriveApp: {
        getFolderById: () => ({}),
        getFileById: () => ({ moveTo: () => undefined }),
      },
    });
    const { S } = gs.__;
    const r: unknown[] = new Array(25).fill('');
    r[S['Lớp']] = 'IELTS 9';
    r[S['Bài tập']] = 'L29 LS';
    r[S['Học sinh']] = 'Hương';
    const res = {
      word_count: 2185,
      summary: 'Good.',
      criteria: { FC: { band: 5.5, comment: 'ok' } },
      errors: [
        { original: 'I not have', correction: "I haven't", type: 'Grammar', explanation: 'x' },
      ],
      transcript: 'I not have…',
    };
    gs.writeFeedbackDoc_(r, 'Speaking', ['FC'], res, 5.5, { lang: 'Tiếng Việt', folderId: 'f' });
    expect(paras[1]).toBe('Speaking — Band tổng: 5.5');
    expect(tables[1]![0]).toEqual(['Câu nói', 'Sửa thành', 'Giải thích']);
    expect(paras).toContain('Bài nói (bản chép lời)');
    // Writing keeps the word count and "Bài viết"
    paras.length = 0;
    tables.length = 0;
    gs.writeFeedbackDoc_(r, 'Writing Task 2', ['TR'], { ...res, word_count: 260 }, 6, {
      lang: 'Tiếng Việt',
      folderId: 'f',
    });
    expect(paras[1]).toContain('Số từ: 260');
    expect(tables[1]![0]![0]).toBe('Bài viết');
  });

  it('detailed Speaking report: sub-criteria bands, inline-corrected scripts, PDF + email at send time', () => {
    const data = JSON.parse(
      readFileSync(new URL('./fixtures-speaking-report.json', import.meta.url), 'utf8'),
    );
    const files: Record<string, string> = {};
    const props = memoryProps();
    const gs = load({
      PropertiesService: props.service,
      Utilities: {
        formatDate: () => '08/12/2026',
        newBlob: (html: string) => ({
          getAs: () => ({
            html,
            setName(n: string) {
              (this as any).name = n;
              return this;
            },
          }),
        }),
      },
      MimeType: { HTML: 'text/html', PDF: 'application/pdf', PLAIN_TEXT: 'text/plain' },
      DriveApp: {
        getFolderById: () => ({
          createFile: (_name: string, content: string) => {
            files.f1 = content;
            return { getId: () => 'f1' };
          },
        }),
        getFileById: (id: string) => ({
          getBlob: () => ({ getDataAsString: () => files[id] }),
          setContent: (c: string) => (files[id] = c),
        }),
      },
    });
    const { S } = gs.__;
    // Criterion = average of its sub-criteria, rounded down to 0.5
    const d = gs.applySubBands_(JSON.parse(JSON.stringify(data)));
    expect(
      Object.fromEntries(Object.entries(d.criteria).map(([k, v]: any) => [k, v.band])),
    ).toEqual({
      FC: 5.5,
      LR: 5.5,
      GRA: 5,
      P: 5,
    });
    expect(gs.floorHalf_(7.25)).toBe(7);
    // Inline corrections
    const parts = gs.parseMarkedScript_(
      "No, [[I have=>|F:]] [[I not have=>I haven't|G: Phủ định.]].",
    );
    expect(parts.map((p: any) => p.type ?? 'text')).toEqual(['text', 'F', 'text', 'G', 'text']);
    expect(gs.plainScript_("No, [[I have=>|F:]] [[I not have=>I haven't|G: x]].")).toBe(
      'No, I not have.',
    );
    // Saved at grading, used at send time with the band the teacher approved
    const r: unknown[] = new Array(25).fill('');
    r[S['Học sinh']] = 'Nguyễn Minh Hương';
    r[S['Lớp']] = 'IELTS 9';
    r[S['Bài tập']] = 'L29 LS';
    r[S['Kỹ năng']] = 'Speaking';
    r[S['Submission ID']] = 'sub1';
    r[S['Band']] = 5.5;
    gs.saveSpeakingData_(r, d, { folderId: 'x' });
    const mail = gs.speakingMail_(r, { teacherName: 'Thầy Đức Anh' });
    expect(mail.subject).toBe('[Kết quả] L29 LS – Speaking: Band 5.5');
    expect(mail.html).toContain('Ngắt nghỉ');
    expect(mail.html).toContain('Nên luyện trước:</b> Ngữ pháp — <b>Độ chính xác (4.5)</b>');
    expect(mail.html).toContain('Cải thiện câu này');
    expect(mail.pdf.name).toBe('Phieu nhan xet Speaking - L29 LS.pdf');
    const report = mail.pdf.html as string;
    expect(report).toContain('Bài nói của em — chữa trực tiếp');
    expect(report).toContain('am mostly interested in');
    expect(report).toContain('Bản đồ điểm từng câu');
    expect(report).toContain('Tỉ lệ phát âm sai');
    expect(mail.text).toContain('Độ đa dạng và chính xác ngữ pháp: 5.0');
    // The summary the teacher edited goes into the PDF
    r[S['Nhận xét tóm tắt']] = 'Thầy sửa: em cần giữ âm cuối.';
    expect(gs.speakingMail_(r, { teacherName: 'T' }).pdf.html).toContain(
      'Thầy sửa: em cần giữ âm cuối.',
    );
    // Download before sending: PDF = the designed report the student receives
    gs.pFindSub_ = () => ({ r });
    gs.getConfig_ = () => ({ teacherName: 'T' });
    gs.Utilities.base64Encode = (b: string) => 'B64:' + b.length;
    const pdfMail = gs.speakingMail_(r, { teacherName: 'T' }).pdf;
    pdfMail.getBytes = () => 'abc';
    const realMail = gs.speakingMail_;
    gs.speakingMail_ = () => ({ pdf: pdfMail });
    const dl = gs.portalFeedbackDownload_({ id: 'sub1', format: 'pdf' });
    expect(dl).toEqual({
      name: 'Nhan xet L29 LS - Speaking - Nguyen Minh Huong.pdf',
      mime: 'application/pdf',
      data: 'B64:3',
    });
    gs.speakingMail_ = realMail;
    // Feedback links come as /d/<id>/edit or open?id=<id>
    r[S['File nhận xét']] = 'https://docs.google.com/open?id=1vZy8LGJQd7k1lTxowf9sf7KNIHZfKzVPQ';
    expect(gs.feedbackDocId_(r)).toBe('1vZy8LGJQd7k1lTxowf9sf7KNIHZfKzVPQ');
    r[S['File nhận xét']] = 'https://docs.google.com/document/d/1abcDEF_ghij-klm/edit';
    expect(gs.feedbackDocId_(r)).toBe('1abcDEF_ghij-klm');
    // No saved data (old-style result): the old email is used
    r[S['Submission ID']] = 'other';
    expect(gs.speakingMail_(r, { teacherName: 'T' })).toBeNull();
  });

  it('tells a student at once what is missing from a submission (one email per hand-in)', () => {
    const props = memoryProps();
    const mails: any[] = [];
    let quota = 90;
    const gs = load({
      PropertiesService: props.service,
      MailApp: { sendEmail: (m: any) => mails.push(m), getRemainingDailyQuota: () => quota },
    });
    gs.log_ = () => undefined;
    const { S, C, STATUS } = gs.__;
    const at = (iso: string) => vm.runInContext(`new Date(${JSON.stringify(iso)})`, gs);
    const soon = new Date(Date.now() + 86400e3).toISOString();
    const row = (id: string, extra: Record<string, unknown> = {}) => {
      const r: unknown[] = new Array(25).fill('');
      r[S['Submission ID']] = id;
      r[S['Email']] = 'hs@example.com';
      r[S['Học sinh']] = 'Lan';
      r[S['Lớp']] = 'IELTS 9';
      r[S['Bài tập']] = 'L30 Full test';
      r[S['Hạn nộp']] = at(soon);
      r[S['Nộp lúc']] = at(new Date(Date.now() - 3600e3).toISOString());
      r[S['Trạng thái']] = STATUS.ON_TIME;
      Object.entries(extra).forEach(([k, v]) => (r[S[k]] = v));
      return r;
    };
    const cw: unknown[] = new Array(30).fill('');
    cw[C['Link']] = 'https://classroom.google.com/c/x';
    const cfg = { teacherName: 'Thầy Đức Anh', notifyIncomplete: true };
    // Both Writing tasks empty: one email naming both
    const r1 = row('s1');
    let n: Record<string, unknown> = {};
    gs.queueNotice_(n, r1, cw, 'missingTask', 1);
    gs.queueNotice_(n, r1, cw, 'missingTask', 2);
    expect(gs.sendNotices_(n, cfg)).toBe(1);
    expect(mails[0].subject).toBe('Bài nộp còn thiếu: L30 Full test');
    expect(mails[0].htmlBody).toContain('còn thiếu <b>Task 1 và Task 2</b>');
    expect(mails[0].htmlBody).toContain('Huỷ nộp');
    // Same hand-in again: no second email
    n = {};
    gs.queueNotice_(n, r1, cw, 'missingTask', 2);
    expect(gs.sendNotices_(n, cfg)).toBe(0);
    // Handed in again (new time), still missing: told again
    r1[S['Nộp lúc']] = at(new Date().toISOString());
    n = {};
    gs.queueNotice_(n, r1, cw, 'missingTask', 2);
    expect(gs.sendNotices_(n, cfg)).toBe(1);
    expect(mails[1].htmlBody).toContain('còn thiếu <b>Task 2</b>');
    // Turned in on Classroom but no Form answers: wait 30 minutes first
    expect(gs.rlNoticeKind_(row('s2'), { waiting: true })).toBe('noForm');
    expect(
      gs.rlNoticeKind_(row('s2', { 'Nộp lúc': at(new Date(Date.now() - 600e3).toISOString()) }), {
        waiting: true,
      }),
    ).toBe('');
    // Form done but not turned in
    expect(
      gs.rlNoticeKind_(row('s3', { 'Nộp lúc': '', 'Trạng thái': STATUS.NOT_YET }), {
        status: 'Đã chấm',
      }),
    ).toBe('notTurnedIn');
    expect(gs.rlNoticeKind_(row('s4'), { status: 'Đã chấm' })).toBe('');
    n = {};
    const r3 = row('s3', { 'Nộp lúc': '', 'Trạng thái': STATUS.NOT_YET });
    gs.queueNotice_(n, r3, cw, 'notTurnedIn', 'Listening');
    gs.sendNotices_(n, cfg);
    expect(mails[2].subject).toBe('Nhớ bấm Nộp bài: L30 Full test');
    expect(mails[2].htmlBody).toContain('Form <b>Listening</b>');
    // Long overdue, or the email quota running low: nothing sent
    n = {};
    gs.queueNotice_(
      n,
      row('s5', { 'Hạn nộp': at(new Date(Date.now() - 5 * 86400e3).toISOString()) }),
      cw,
      'noForm',
      'Reading',
    );
    expect(gs.sendNotices_(n, cfg)).toBe(0);
    quota = 10;
    n = {};
    gs.queueNotice_(n, row('s6'), cw, 'noAudio', 'Speaking');
    expect(gs.sendNotices_(n, cfg)).toBe(0);
    // Switched off in Cấu hình
    quota = 90;
    expect(gs.sendNotices_(n, { notifyIncomplete: false })).toBe(0);
    expect(gs.sendNotices_(n, cfg)).toBe(1);
    expect(mails[3].htmlBody).toContain('chưa có file ghi âm');
  });

  it('starts an AI grading only while at least 2.5 minutes of the run remain', () => {
    const gs = load();
    expect(gs.noTimeForAi_()).toBe(false);
    vm.runInContext('Date.now = () => RUN_START + 3.6 * 60 * 1000;', gs);
    expect(gs.noTimeForAi_()).toBe(true);
    expect(gs.timeUp_()).toBe(false);
  });

  it('gives students click-by-click steps in the assignment description', () => {
    const gs = load({ Utilities: { formatDate: () => '20:00 10/12/2026' } });
    const text = gs.assignDescription_({
      due: vm.runInContext('new Date()', gs),
      skills: ['R', 'W', 'S'],
      rl: [{ k: 'R', name: 'Reading', total: 40 }],
      session: 'L28',
      className: 'K230',
      writingFile: 'Writing.docx',
      components: ['Reading', 'Writing Task 2', 'Speaking'],
    });
    expect(text).toContain('bấm "Gửi" (Submit)');
    expect(text).toContain('bấm vào file "Writing.docx" có tên của em');
    expect(text).toContain('"Mở bằng Google Tài liệu" (Open with Google Docs)');
    expect(text).toContain('có chữ .DOCX màu xanh');
    expect(text).toContain('NGAY DƯỚI dòng "TASK 2 – Answer"');
    expect(text).toContain('"+ Thêm hoặc tạo" (Add or create) → "Tệp" (File)');
    expect(text).toContain('bấm nút xanh "Nộp bài" (Turn in)');
    expect(text).toContain('vẫn tính là CHƯA NỘP');
  });

  it('writes a Nhật ký line when a run fails, in plain words', () => {
    const gs = load({ Utilities: { formatDate: () => '20:07' } });
    const logs: string[][] = [];
    gs.log_ = (e: string, d: string) => logs.push([e, d]);
    gs.addRuntime_ = () => undefined;
    expect(() =>
      gs.trackRun_(() => {
        throw new Error(
          'Lệnh gọi API tới classroom.courses.courseWork.list không thực hiện được với lỗi: The service is currently unavailable.',
        );
      }, 'hourlyJob'),
    ).toThrow(/unavailable/);
    // The same message is a temporary error: Classroom calls are retried
    expect(
      vm.runInContext(
        "TRANSIENT_RE_.test('API call to classroom.courses.courseWork.list failed with error: The service is currently unavailable.')",
        gs,
      ),
    ).toBe(true);
    expect(logs[0][0]).toBe('Lượt chạy lỗi');
    expect(logs[0][1]).toMatch(
      /^Lượt chạy mỗi giờ không chạy xong sau \d+s: Google Classroom tạm thời không phản hồi/,
    );
  });

  it('measures how far the AI Speaking band is from the band the teacher confirmed', () => {
    const gs = load({ Utilities: { formatDate: () => '05/12' } });
    const at = vm.runInContext('new Date(Date.now() - 5 * 86400e3)', gs);
    const old = vm.runInContext('new Date(Date.now() - 90 * 86400e3)', gs);
    const spk = (ai: number, final: number | '', when = at, auto: boolean | '' = '') => [
      'id',
      'IELTS 9',
      'L29 LS',
      'Lan',
      at,
      5,
      5,
      5,
      5,
      ai,
      final,
      't',
      true,
      when,
      auto,
    ];
    gs.spkTable_ = () => ({
      rows: [
        spk(6, 5), // AI 1 band higher
        spk(5.5, 5.5),
        spk(5, 5.5), // AI lower
        spk(6, 6),
        spk(5, ''), // not confirmed yet
        spk(7, 5, old), // too old
        spk(6, 6, at, true), // approved by the system
      ],
    });
    const acc = gs.aiAccuracy_();
    expect(acc.speaking).toMatchObject({
      n: 4,
      bias: 0.13,
      within: 75,
      exact: 50,
      higher: 1,
      lower: 1,
      auto: 1,
    });
    expect(acc.speaking.gaps).toEqual([
      { student: 'Lan', title: 'L29 LS', ai: 6, final: 5, at: '05/12' },
    ]);
  });

  it('the Speaking prompt carries the 10 sub-criteria scoring guide', () => {
    const gs = load();
    expect(gs.SPEAKING_SUB_GUIDE_ ?? vm.runInContext('SPEAKING_SUB_GUIDE_', gs)).toContain(
      'micro_pauses',
    );
    const shape = gs.speakingReportShape_();
    expect(Object.keys(shape.sub)).toHaveLength(10);
  });

  it('reads Google Form answers once, then only the new responses', () => {
    const store: Record<string, string> = {};
    const item = (id: number, title: string) => ({
      getId: () => id,
      getTitle: () => title,
      getType: () => 'TEXT',
    });
    const items = [item(1, 'Họ tên'), item(2, '1. Question one'), item(3, '2. Question two')];
    const resp = (email: string, t: number, a1: string, a2: string) => ({
      getRespondentEmail: () => email,
      getTimestamp: () => new Date(t),
      getItemResponses: () => [
        { getItem: () => items[1], getResponse: () => a1 },
        { getItem: () => items[2], getResponse: () => a2 },
      ],
      getGradableItemResponses: () => [],
    });
    let all = [resp('a@x', 1000, 'river', 'B')];
    const calls: Array<number | null> = [];
    const gs = load({
      FormApp: {
        ItemType: {
          MULTIPLE_CHOICE: 'MC',
          CHECKBOX: 'CB',
          LIST: 'L',
          TEXT: 'TEXT',
          PARAGRAPH_TEXT: 'P',
        },
        openByUrl: () => ({
          getItems: () => items,
          isQuiz: () => false,
          getResponses: (since?: Date) => {
            calls.push(since ? since.getTime() : null);
            return since ? all.filter((r) => r.getTimestamp().getTime() >= since.getTime()) : all;
          },
        }),
      },
      CacheService: {
        getScriptCache: () => ({
          get: (k: string) => store[k] ?? null,
          put: (k: string, v: string) => {
            store[k] = v;
          },
        }),
      },
      Utilities: {
        DigestAlgorithm: { MD5: 'MD5' },
        computeDigest: () => [1, 2, 3],
        base64EncodeWebSafe: () => 'key',
      },
    });
    const first = gs.getFormResponses_('https://docs.google.com/forms/d/x/edit', {});
    expect(first['a@x'].answers).toEqual({ 1: 'river', 2: 'B' });
    all = [...all, resp('b@x', 2000, 'lake', 'C')];
    const second = gs.getFormResponses_('https://docs.google.com/forms/d/x/edit', {});
    expect(calls).toEqual([null, 1001]); // the second run asks only for responses after the first
    expect(second['a@x'].answers).toEqual({ 1: 'river', 2: 'B' });
    expect(second['b@x'].answers).toEqual({ 1: 'lake', 2: 'C' });
    expect(second['a@x'].ts.getTime()).toBe(1000); // a Date again (used to mark late work)
  });

  it('reads which part of a Writing task to practise', () => {
    const gs = load();
    expect(gs.parseWritingParts_('Task 1: Introduction + Overview; Task 2: Body 1')).toEqual({
      1: 'intro_overview',
      2: 'body1',
    });
    expect(gs.parseWritingParts_('Task 1: intro_overview; Task 2: ')).toEqual({
      1: 'intro_overview',
    });
    expect(gs.parseWritingParts_('')).toEqual({});
    expect(gs.writingPartId_(2, 'Mở bài + kết bài')).toBe('intro_conclusion');
    expect(gs.writingPartId_(2, 'Body 1 và Body 2')).toBe('bodies');
    expect(gs.writingPartId_(2, 'Dàn ý')).toBe('outline');
    expect(gs.writingPartId_(1, 'Overview')).toBe('overview');
    expect(gs.writingPartId_(1, 'Cả bài')).toBe('');
  });

  it('gives practice-part feedback without an IELTS band', () => {
    const gs = load();
    const S = gs.__.S;
    const C = gs.__.C;
    const cw = new Array(40).fill('');
    cw[C['Dữ liệu bài (JSON)']] = JSON.stringify({
      components: ['Writing Task 2'],
      writing: { task2Prompt: 'Some people think…', parts: { 2: 'intro' } },
    });
    const intro =
      'Nowadays many people believe that cities offer a better life than villages. I partly agree with this view because jobs are easier to find, but life in the countryside is healthier.';
    gs.writingEssay_ = () => ({ text: intro });
    gs.getTaskParts_ = () => ({ parts: [{ text: 'Some people think…' }] });
    gs.writePartFeedbackDoc_ = () => 'doc';
    gs.looksVietnamese_ = () => true;
    let prompt = '';
    gs.callGemini_ = (parts: any[]) => {
      prompt = parts[0].text;
      return {
        verdict: 'Gần đạt',
        checks: [{ criterion: 'Thesis', result: 'Gần đạt', comment: 'Quan điểm chưa rõ' }],
        summary: 'Mở bài khá tốt.',
      };
    };
    const r = new Array(40).fill('');
    r[S['File IDs']] = 'f1';
    const res = gs.gradeAI_(r, cw, 'Writing Task 2', { lang: 'Tiếng Việt' }, {});
    expect(prompt).toContain('ONLY this part');
    expect(prompt).toContain('"Introduction"');
    expect(prompt).toContain('Do NOT give an IELTS band');
    expect(res.band).toBe('');
    expect(res.score).toBe('Gần đạt · 31 từ (hơi ngắn)');
    expect(res.summary).toMatch(/^Luyện Introduction: Gần đạt/);
    expect(res.status).toBe('Đã chấm (AI) — chờ duyệt');
    // A practice part is not sent to the Writing web
    expect(gs.writingPartOf_(cw, 'Writing Task 2').label).toBe('Introduction');
    expect(gs.writingPartOf_(cw, 'Writing Task 1')).toBeNull();
  });

  describe('sentence practice ("Viết câu")', () => {
    const para = (t: string, list = false) =>
      `<w:p>${list ? '<w:pPr><w:numPr/></w:pPr>' : ''}<w:r><w:t>${t}</w:t></w:r></w:p>`;
    const dots = '…'.repeat(40);
    const SHEET = [
      'Họ và tên:',
      'WRITING TASK 1',
      'PART 1. Describing trends',
      'Write ONE COMPLETE SENTENCE for each period.',
      'Example: 2018–2023 → The number of visitors increased.',
      '1. From 2018 to 2019',
      dots,
      '2. From 2019 to 2020',
      dots,
      'PART 2. Making comparisons',
      '1. Bus – Train',
      dots,
      '2. Car – Bus',
      dots,
    ];
    const lines = (a: string[]) => a.map((t) => ({ t, list: false }));
    const fill = (answers: Record<number, string>) => SHEET.map((l, i) => answers[i] ?? l);

    it('is chosen by id or by name', () => {
      const gs = load();
      expect(gs.parseWritingParts_('Task 1: sent_trend; Task 2: sent_join')).toEqual({
        1: 'sent_trend',
        2: 'sent_join',
      });
      expect(gs.writingPartId_(1, 'Viết câu so sánh')).toBe('sent_compare');
      expect(gs.writingPartId_(1, 'Viết câu')).toBe('sent_mixed');
      expect(gs.writingPartId_(1, 'Viết câu – xu hướng + so sánh')).toBe('sent_mixed');
    });

    it('finds the numbered items, not the example or the part headings', () => {
      const gs = load();
      const t = gs.sentenceTask_(lines(SHEET), 1);
      expect(t.items.map((x: any) => [x.label, x.prompt])).toEqual(
        [
          ['Câu 1', 'From 2018 to 2019'],
          ['Câu 2', 'From 2019 to 2020'],
          ['2.1', 'Bus – Train'],
          ['2.2', 'Car – Bus'],
        ].map(([l, p]) => [l.replace('Câu ', '1.'), p]),
      );
      expect(gs.sentenceTask_(lines(SHEET), 2)).toBeNull();
    });

    it('reads Word automatic numbering and fill-in sentences', () => {
      const gs = load();
      const xml =
        '<w:body>' +
        para('Combine the sentences') +
        para('They are busy. They have less time.', true) +
        '<w:p/>' +
        para('Trust is important, but ______.', true) +
        '<w:p/></w:body>';
      const ls = gs.docxXmlToLines_(xml);
      const t = gs.sentenceTask_(gs.docLines_({ lines: ls }), 2);
      expect(t.items).toHaveLength(1); // a sheet with dotted blanks keeps the dotted items
      expect(t.items[0].prompt).toBe('Trust is important, but ____');
      const plain = gs.sentenceTask_(
        gs.docLines_({ lines: ls.slice(0, 3).concat(ls.slice(1, 3)) }),
        2,
      );
      expect(plain.items.map((x: any) => x.num)).toEqual([1, 2]);
      const a = gs.sentenceAnswers_(
        t,
        [...lines(['Combine the sentences', 'They are busy. They have less time.'])].concat(
          lines(['Trust is important, but it takes time to build.']),
        ),
        2,
      );
      expect(a.answers).toEqual(['Trust is important, but it takes time to build.']);
    });

    it('separates the student sentences from the sheet', () => {
      const gs = load();
      const t = gs.sentenceTask_(lines(SHEET), 1);
      const blank = gs.sentenceAnswers_(t, lines(SHEET), 1);
      expect(blank.isTemplate).toBe(true);
      expect(blank.text).toBe('');
      const a = gs.sentenceAnswers_(
        t,
        lines(
          fill({
            0: 'Họ và tên: Nam',
            6: '→ Visitors increased sharply from 40 to 55 thousand.',
            7: '2. From 2019 to 2020: The number fell slightly.',
            8: '',
            11: `${dots} The number of bus users was higher.`,
          }),
        ),
        1,
      );
      expect(a.answers).toEqual([
        'Visitors increased sharply from 40 to 55 thousand.',
        'The number fell slightly.',
        'The number of bus users was higher.',
        '',
      ]);
      expect(a.extra).toBe('');
      // another file, not the sheet
      expect(gs.sentenceAnswers_(t, lines(['Visitors increased.']), 1).isTemplate).toBe(false);
    });

    it('adds up 0.2 per part, gives blanks 0 and no band', () => {
      const gs = load();
      const S = gs.__.S;
      const C = gs.__.C;
      const t = gs.sentenceTask_(lines(SHEET), 1);
      const cw = new Array(40).fill('');
      cw[C['Dữ liệu bài (JSON)']] = JSON.stringify({
        components: ['Writing Task 1'],
        writing: {
          task1Prompt: t.text,
          parts: { 1: 'sent_mixed' },
          sentences: { 1: { items: t.items, keys: t.keys } },
        },
      });
      const done = fill({
        6: 'Visitor increase from 40 to 55.',
        8: 'It fell in 2020.',
        11: 'Bus was higher.',
      });
      gs.DriveApp = { getFileById: () => ({ getMimeType: () => 'gdoc', getName: () => 'W' }) };
      gs.MimeType = { GOOGLE_DOCS: 'gdoc' };
      gs.readDocx_ = () => ({ lines: lines(done) });
      gs.getTaskParts_ = () => ({ parts: [{ text: 'sheet' }] });
      let doc: any = null;
      gs.writeSentenceDoc_ = (_r: any, _p: any, res: any) => ((doc = res), 'doc');
      const all = [true, true, true, true, true];
      const answer = {
        sentences: [
          {
            i: 1,
            kind: 'trend',
            answer: 'x',
            parts: [false, false, true, true, false],
            notes: ['a', 'b', '', '', 'c'],
          },
          { i: 2, kind: 'trend', answer: 'x', parts: all },
          { i: 3, kind: 'compare', answer: 'x', parts: [true, true, true, false, true] },
          { i: 4, kind: 'compare', answer: '', parts: all, sample: 'S' },
        ],
        summary: 'Khá tốt.',
      };
      let prompt = '';
      gs.callGemini_ = (parts: any[]) => ((prompt = parts.map((p) => p.text).join('\n')), answer);
      const r = new Array(40).fill('');
      r[S['File IDs']] = 'f1';
      const res = gs.gradeAI_(r, cw, 'Writing Task 1', { lang: 'Tiếng Việt' }, {});
      expect(prompt).toContain('STUDENT: It fell in 2020.');
      expect(prompt).toContain('never give an IELTS band');
      expect(res.score).toBe('2.2/4 điểm');
      expect(res.band).toBe('');
      expect(res.summary).toContain('chưa viết: 2.2');
      expect(res.status).toBe('Đã chấm (AI) — chờ duyệt');
      expect(doc.rows[3].ok).toEqual([false, false, false, false, false]);
      // an incomplete AI answer is tried again, never scored
      gs.callGemini_ = () => ({ sentences: answer.sentences.slice(0, 2) });
      expect(() => gs.gradeAI_(r, cw, 'Writing Task 1', { lang: 'Tiếng Việt' }, {})).toThrow(
        /chưa chấm đủ/,
      );
      // untouched sheet: reported as missing, no AI call
      gs.readDocx_ = () => ({ lines: lines(SHEET) });
      expect(gs.gradeAI_(r, cw, 'Writing Task 1', { lang: 'Tiếng Việt' }, {}).resubmit).toBe(
        'missingTask',
      );
    });

    it('plans the assignment without a "TASK 1 – Answer" line', () => {
      const gs = load({ MimeType: { GOOGLE_DOCS: 'gdoc' } });
      const chart = (name: string) => {
        const b: any = { getBytes: () => new Array(7000), getName: () => name };
        b.setContentType = () => b;
        b.setName = () => b;
        return b;
      };
      gs.readDocx_ = () => ({
        paras: SHEET,
        lines: lines(SHEET),
        media: [chart('image1.png'), chart('image2.png')],
        tables: [],
      });
      let n = 0;
      gs.assetsFolder_ = () => ({ createFile: () => ({ getId: () => `img-${++n}` }) });
      const make = (text: string) => ({
        session: 'L7',
        folder: {},
        attach: [],
        warnings: [],
        summaryParts: [],
        components: [],
        writingPartsText: text,
      });
      const file = [
        {
          skill: 'W',
          teacher: false,
          mime: 'gdoc',
          file: { getId: () => 'd1' },
          name: 'Writing.docx',
        },
      ];
      const plan: any = make('Task 1: sent_mixed');
      gs.planWriting_(plan, file);
      expect(plan.components).toEqual(['Writing Task 1']);
      expect(plan.warnings).toEqual([]);
      expect(plan.writing.sentences[1].items).toHaveLength(4);
      expect([plan.writing.task1ImageId, ...plan.writing.task1Images].sort()).toEqual([
        'img-1',
        'img-2',
      ]);
      expect(plan.summaryParts.join('\n')).toContain('4 câu, chấm 1 điểm/câu');
      expect(() => gs.planWriting_(make(''), file)).toThrow(/TASK 1 – Answer/);
      expect(() => gs.planWriting_(make('Task 2: sent_join'), file)).toThrow(/đánh số/);
    });
  });

  it('reads each sheet once per run until something writes to it', () => {
    let reads = 0;
    const sheet = {
      getLastRow: () => 3,
      getRange: () => ({
        getValues: () => {
          reads++;
          return [
            ['a', 1],
            ['b', 2],
          ];
        },
        setValue: () => undefined,
      }),
    };
    const gs = load({
      SpreadsheetApp: { getActive: () => ({ getSheetByName: () => sheet }) },
    });
    vm.runInContext('TABLE_MEMO_ = {};', gs);
    const t1 = gs.readTable_('X', ['h1', 'h2']);
    const t2 = gs.readTable_('X', ['h1', 'h2']);
    expect(t2).toBe(t1);
    expect(reads).toBe(1);
    t1.sh.getRange(2, 1).setValue('z'); // a write through the table: read again next time
    const t3 = gs.readTable_('X', ['h1', 'h2']);
    expect(t3).not.toBe(t1);
    expect(reads).toBe(2);
    vm.runInContext('TABLE_MEMO_ = null;', gs); // web requests: no memory
    gs.readTable_('X', ['h1', 'h2']);
    gs.readTable_('X', ['h1', 'h2']);
    expect(reads).toBe(4);
  });

  it('fills the penalty files only when submissions changed', () => {
    const props = memoryProps();
    const gs = load({
      PropertiesService: props.service,
      Utilities: {
        DigestAlgorithm: { MD5: 'MD5' },
        Charset: { UTF_8: 'UTF8' },
        computeDigest: (_a: string, text: string) => [...text].map((c) => c.charCodeAt(0) % 256),
        base64Encode: (b: number[]) => Buffer.from(b).toString('base64'),
      },
    });
    const S = gs.__.S;
    const row = (status: string) => {
      const r = new Array(40).fill('');
      r[S['Submission ID']] = 's1';
      r[S['Trạng thái']] = status;
      return r;
    };
    let rows = [row('Chưa nộp')];
    gs.readTable_ = (name: string) => ({ rows: /Nộp/.test(name) ? rows : [] });
    const first = gs.penaltyChange_(false);
    expect(first.changed).toBe(true);
    props.data.PENALTY_SIG = first.sig;
    expect(gs.penaltyChange_(false).changed).toBe(false);
    expect(gs.penaltyChange_(true).changed).toBe(true); // 2 a.m.
    rows = [row('Đã nộp')];
    expect(gs.penaltyChange_(false).changed).toBe(true);
  });

  it('moves finished old submissions to the archive sheet, never open ones', () => {
    const gs = load();
    const S = gs.__.S;
    const day = 86400e3;
    const mk = (id: string, dueDaysAgo: number, status: string, sent = false) => {
      const r = new Array(40).fill('');
      r[S['Submission ID']] = id;
      r[S['Hạn nộp']] = vm.runInContext(`new Date(${Date.now() - dueDaysAgo * day})`, gs);
      r[S['Trạng thái chấm']] = status;
      r[S['Đã gửi lúc']] = sent ? 'x' : '';
      return r;
    };
    const rows = [
      mk('old-done', 90, 'Đã chấm', true),
      mk('old-review', 90, 'Đã chấm (AI) — chờ duyệt'),
      mk('new', 5, 'Đã chấm', true),
    ];
    const writes: Array<[string, number, unknown]> = [];
    const fake = (name: string) => ({
      getLastRow: () => 0,
      getRange: (r: number, _c: number, n: number) => ({
        setValues: (v: unknown[][]) =>
          writes.push([name, r, v.map((x: any) => x[S['Submission ID']])]),
        clearContent: () => writes.push([name, r, `clear ${n}`]),
      }),
    });
    const archive = fake('archive');
    const sub = fake('sub');
    gs.getConfig_ = () => ({ days: 45 });
    gs.styleHeader_ = () => undefined;
    gs.readTable_ = () => ({ rows, sh: sub, rawSh: sub });
    gs.SpreadsheetApp = { getActive: () => ({ getSheetByName: () => archive }) };
    vm.runInContext('SpreadsheetApp = this.SpreadsheetApp;', gs);
    expect(gs.archiveOldSubmissions_()).toMatch(/^Chuyển 1 bài cũ/);
    expect(writes).toEqual([
      ['archive', 1, ['Submission ID']], // the header row of a new archive sheet
      ['archive', 1, ['old-done']],
      ['sub', 2, ['old-review', 'new']],
      ['sub', 4, 'clear 1'],
    ]);
  });

  it('counts Writing and Speaking waiting for review separately on the overview', () => {
    const gs = load({ SpreadsheetApp: { getActive: () => ({ getUrl: () => 'https://sheet' }) } });
    const S = gs.__.S;
    const mk = (skill: string, status: string, approved = false) => {
      const r = new Array(40).fill('');
      r[S['Submission ID']] = skill + status;
      r[S['Kỹ năng']] = skill;
      r[S['Trạng thái chấm']] = status;
      r[S['Duyệt gửi']] = approved;
      return r;
    };
    const subs = [
      mk('Speaking', 'Đã chấm (AI) — chờ duyệt'),
      mk('Speaking', 'Đã chấm (AI) — chờ duyệt'),
      mk('Writing Task 1', 'Đã chấm (AI) — chờ duyệt'), // Introduction/Overview practice: Đạt / Gần đạt / Không đạt
      mk('Writing Task 2', 'Đã chấm (AI) — chờ duyệt', true), // approved: not waiting any more
      mk('Writing Task 2', 'Đã gửi lên web Writing — chờ chấm'),
      mk('Reading', 'Đã chấm'),
    ];
    gs.getConfig_ = () => ({ teacherName: 'Thầy' });
    gs.pCourses_ = () => [];
    gs.readTable_ = (name: string) => ({ rows: name === gs.__.SH.SUB ? subs : [] });
    gs.sheet_ = () => ({ getLastRow: () => 1 });
    gs.lastHealth_ = () => null;
    gs.runtimeTodayMs_ = () => 0;
    gs.pNewCourses_ = () => [];
    gs.runHealth_ = () => null;
    gs.aiStatus_ = () => null;
    gs.todoLists_ = () => ({ manual: [], formPending: [] });
    const todo = gs.portalOverview_().todo;
    expect(todo).toMatchObject({
      review: 3,
      reviewSpeaking: 2,
      reviewWriting: 1,
      approved: 1,
      web: 1,
    });
  });

  it('leaves the penalty file to the next run when the 2 a.m. run is close to 6 minutes, then catches up', () => {
    const props = memoryProps();
    let hour = 2;
    const gs = load({
      PropertiesService: props.service,
      Utilities: { formatDate: () => String(hour) },
    });
    // A clock the stubs move forward: grading at 2 a.m. takes 5 minutes, like on 03/12
    vm.runInContext('globalThis.__now = 1e12; Date.now = () => globalThis.__now;', gs);
    const spend = (ms: number) => vm.runInContext(`globalThis.__now += ${ms}`, gs);
    const done: string[] = [];
    const logs: Array<[string, string]> = [];
    Object.assign(gs, {
      ensureQuickSyncTrigger_: () => '',
      ensureWatchdogTrigger_: () => '',
      ensureAiWorkerTrigger_: () => '',
      ensureGradeSlotTrigger_: () => '',
      withLock_: (fn: () => unknown) => fn(),
      setRunStep_: () => undefined,
      runtimeTodayMs_: () => 0,
      deepSyncDue_: () => true,
      detectNewCourses_: () => '',
      syncAll_: () => {
        spend(60000);
        return 'Đồng bộ';
      },
      syncNewStudents_: () => '',
      backfillSpeakingSamples_: () => '',
      backupJob_: () => '',
      archiveOldSubmissions_: () => '',
      recheckWritingSkips_: () => '',
      gradeSlotMissed_: () => false,
      gradeAll_: () => {
        spend(240000);
        return 'Chấm';
      },
      syncWritingScores_: () => '',
      tagWritingEssays_: () => '',
      getConfig_: () => ({ autoSend: false, penaltyOn: true }),
      rlAfterDeadline_: () => {
        done.push('rl');
        return 'R/L';
      },
      penaltyChange_: (force: boolean) => ({ sig: 'sig', changed: force }),
      fillPenaltySheets_: () => {
        done.push('penalty');
        return { summary: 'File phạt: điền 3 ô' };
      },
      log_: (event: string, detail: string) => logs.push([event, detail]),
    });
    gs.hourlyJob_();
    // 5 minutes used: both side jobs wait for the next run instead of being cut off by Google
    expect(done).toEqual([]);
    expect(logs.at(-1)![1]).toContain('Gần hết 6 phút: để kết quả R/L, file phạt sang lượt sau');
    expect(props.data.DEFERRED_STEPS).toBe('rl,penalty');
    // The 3 a.m. run (otherwise only the weekly backup) does them
    hour = 3;
    gs.hourlyJob_();
    expect(done).toEqual(['rl', 'penalty']);
    expect(logs.at(-1)![1]).toContain('Chạy bù việc lượt trước để lại');
    expect(props.data.DEFERRED_STEPS).toBeUndefined();
    expect(props.data.PENALTY_SIG).toBe('sig');
    // A quiet night run with nothing owed logs nothing
    const n = logs.length;
    gs.hourlyJob_();
    expect(logs.length).toBe(n);
    // A normal 2 a.m. run with time to spare does everything itself
    hour = 2;
    done.length = 0;
    gs.gradeAll_ = () => 'Chấm';
    gs.hourlyJob_();
    expect(done).toEqual(['rl', 'penalty']);
    expect(props.data.DEFERRED_STEPS).toBeUndefined();
  });

  it('"Chấm ngay" grades only the filtered assignment, without waiting for a grading slot', () => {
    const gs = load({
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
    });
    const calls: unknown[] = [];
    gs.syncAll_ = () => 'Đồng bộ';
    gs.gradeAll_ = (o: unknown) => {
      calls.push(o);
      return 'Chấm: 3 bài R/L';
    };
    gs.log_ = () => undefined;
    gs.retryWebAi_ = () => '';
    gs.syncWritingScores_ = () => '';
    expect(gs.__.PORTAL_TEACHER['sync.now']({ courseWorkId: '893840020590' }).message).toBe(
      'Đồng bộ Chấm: 3 bài R/L',
    );
    gs.__.PORTAL_TEACHER['sync.now']({});
    expect(calls).toEqual([{ courseWorkId: '893840020590' }, { quick: true }]);
    // Writing goes to the web: the answer says the AI grades it there and the teacher then looks at it
    gs.gradeAll_ = () => 'Chấm: 0 bài R/L, 0 lượt AI, 2 bài Writing gửi lên web';
    gs.retryWebAi_ = () => 'Nhờ AI chấm lại 1 bài Writing bị lỗi.';
    const msg = gs.__.PORTAL_TEACHER['sync.now']({ courseWorkId: '893840020590' }).message;
    expect(msg).toContain('Nhờ AI chấm lại 1 bài Writing bị lỗi.');
    expect(msg).toContain('chờ thầy xem ở trang Chấm Writing');
  });

  it('says where the AI is with a Writing essay waiting on the web', () => {
    const gs = load();
    const st = (e: object) => gs.webWaitStatus_(e);
    expect(st({ status: 'pending', ai: 'done' })).toBe(
      'Đã gửi lên web — AI đã chấm, chờ thầy xem ở Chấm Writing',
    );
    expect(st({ status: 'pending', ai: 'running' })).toBe('Đã gửi lên web — AI đang chấm');
    expect(st({ status: 'pending', ai: 'failed' })).toBe(
      'Đã gửi lên web — AI lỗi, hệ thống sẽ thử lại',
    );
    expect(st({ status: 'pending' })).toBe('Đã gửi lên web — chờ chấm'); // older web Writing
    expect(st({ status: 'in_review', ai: 'done' })).toBe('Đã gửi lên web — thầy đang chấm');
    // Still a Writing-on-the-web row, never mistaken for a Speaking result waiting for approval
    for (const ai of ['done', 'running', 'failed', ''])
      expect(gs.pGradeKind_(st({ status: 'pending', ai }), null)).toBe('web');
  });

  it('backup AIs after Groq: Cohere, then OpenRouter', () => {
    const props = memoryProps({ COHERE_API_KEY: 'co_key', OPENROUTER_API_KEY: 'or_key' });
    const asked: string[] = [];
    let cohereCode = 402;
    const gs = load({
      PropertiesService: props.service,
      UrlFetchApp: {
        fetch: (url: string, opts: { payload: string; headers: Record<string, string> }) => {
          asked.push(new URL(url).host);
          const ok = (json: unknown) => ({
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({ choices: [{ message: { content: JSON.stringify(json) } }] }),
          });
          if (url.includes('cohere'))
            return cohereCode === 200
              ? ok({ by: 'cohere' })
              : {
                  getResponseCode: () => cohereCode,
                  getContentText: () => '{"message":"no plan"}',
                };
          expect(opts.headers.Authorization).toBe('Bearer or_key');
          return ok({ by: 'openrouter' });
        },
      },
    });
    gs.AI_PROVIDER_ = 'gemini';
    // No backup AI reads images: a handwritten page is left for Gemini
    const img = { inline_data: { mime_type: 'image/jpeg', data: 'AAAA' } };
    expect(gs.callBackupAi_([{ text: 'Grade.' }, img])).toBeUndefined();
    expect(asked).toEqual([]);
    // Cohere refuses (402): OpenRouter scores
    expect(gs.callBackupAi_([{ text: 'Grade.' }])).toEqual({ by: 'openrouter' });
    expect(asked).toEqual(['api.cohere.ai', 'openrouter.ai']);
    expect(gs.aiProviderName_(vm.runInContext('AI_PROVIDER_', gs))).toBe('OpenRouter');
    // Cohere refused once in this run: not asked again
    asked.length = 0;
    gs.callBackupAi_([{ text: 'Grade.' }]);
    expect(asked).toEqual(['openrouter.ai']);
    // A recording without a Groq key (no transcript): they cannot grade it
    asked.length = 0;
    expect(
      gs.callBackupAi_([
        { text: 'Grade.' },
        { inline_data: { mime_type: 'audio/mpeg', data: 'AA' } },
      ]),
    ).toBeUndefined();
    expect(asked).toEqual([]);
    expect(gs.aiProviderName_('gemini')).toBe('');
    expect(gs.aiProviderName_('groq')).toBe('Groq');
    cohereCode = 200;
  });

  it('approves AI results still waiting for review after 24 hours', () => {
    const props = memoryProps({ AUTO_APPROVE_SINCE: String(Date.now() - 100 * 3600e3) });
    const gs = load({ PropertiesService: props.service });
    const S = gs.__.S;
    const hour = 3600e3;
    const mk = (id: string, hoursAgo: number, status: string, approved = false) => {
      const r = new Array(40).fill('');
      r[S['Submission ID']] = id;
      r[S['Email']] = id + '@x.com';
      r[S['Trạng thái chấm']] = status;
      r[S['Chấm lúc']] = vm.runInContext(`new Date(${Date.now() - hoursAgo * hour})`, gs);
      r[S['Duyệt gửi']] = approved;
      r[S['Band']] = 5.5;
      return r;
    };
    const noBand = mk('noband', 30, 'Đã chấm (AI) — chờ duyệt');
    noBand[S['Band']] = ''; // AI result without a band: the teacher looks first (17/12)
    const rows = [
      mk('old', 30, 'Đã chấm (AI) — chờ duyệt'),
      noBand,
      mk('fresh', 3, 'Đã chấm (AI) — chờ duyệt'),
      mk('check', 30, 'Lỗi — cần kiểm tra tay: file hỏng'),
      mk('done', 30, 'Đã chấm (AI) — chờ duyệt', true),
      mk('backlog', 200, 'Đã chấm (AI) — chờ duyệt'), // graded before the rule was switched on
    ];
    const set: string[] = [];
    const sh = {
      getRange: (row: number) => ({ setValue: () => set.push(rows[row - 2]![S['Submission ID']]) }),
    };
    gs.ensureConfigRows_ = () => undefined;
    gs.readTable_ = () => ({ rows, sh, rawSh: sh });
    gs.getConfig_ = () => ({ autoApproveH: 24 });
    expect(gs.autoApproveOverdue_()).toBe('Tự duyệt 1 bài chờ duyệt quá 24 giờ');
    expect(set).toEqual(['old']);
    expect(rows[0]![S['Duyệt gửi']]).toBe(true);
    gs.getConfig_ = () => ({ autoApproveH: 0 });
    expect(gs.autoApproveOverdue_()).toBe('');
  });

  it('tells the Writing app the class and assignment of each essay, only when they change', () => {
    const props = memoryProps({ WRITING_SECRET: 's' });
    const gs = load({
      PropertiesService: props.service,
      Utilities: {
        DigestAlgorithm: { MD5: 'MD5' },
        computeDigest: (_a: string, text: string) => [...text].map((c) => c.charCodeAt(0) % 256),
        base64Encode: (b: number[]) => Buffer.from(b).toString('base64'),
      },
    });
    const S = gs.__.S;
    const mk = (id: string, cls: string, title: string, cw: string) => {
      const r = new Array(40).fill('');
      r[S['File nhận xét']] = id ? 'https://x/#/admin/score/' + id : '';
      r[S['Lớp']] = cls;
      r[S['Bài tập']] = title;
      r[S['CourseWork ID']] = cw;
      return r;
    };
    const rows = [
      mk('essay-1', 'K230', 'Buổi 5', 'cw5'),
      mk('essay-2', 'K230', 'Buổi 6', 'cw6'),
      mk('', 'K230', 'Speaking', 'cw7'),
    ];
    const calls: any[] = [];
    gs.subHistory_ = () => rows;
    gs.callWritingApi_ = (_c: unknown, action: string, payload: any) => {
      calls.push([
        action,
        payload.items.map((x: any) => [x.essayId, x.classLabel, x.assignment, x.courseworkId]),
      ]);
      return { added: payload.items.length, updated: 0 };
    };
    expect(gs.tagWritingEssays_()).toBe('Web Writing: gắn lớp/bài tập cho 2 bài');
    expect(calls).toEqual([
      [
        'portal.essays.tag',
        [
          ['essay-1', 'K230', 'Buổi 5', 'cw5'],
          ['essay-2', 'K230', 'Buổi 6', 'cw6'],
        ],
      ],
    ]);
    expect(gs.tagWritingEssays_()).toBe(''); // nothing changed: not sent again
    expect(calls).toHaveLength(1);
    rows.push(mk('essay-3', 'K231', 'Buổi 1', 'cw1'));
    gs.tagWritingEssays_();
    expect(calls).toHaveLength(2);
  });

  it('converts Listening / Reading raw scores with the standard IELTS table', () => {
    const props = memoryProps({ BAND_TABLE_VER: 'old' });
    const gs = load({ PropertiesService: props.service });
    const written: unknown[][] = [];
    const sheet = {
      getLastRow: () => 50,
      getRange: () => ({
        clearContent: () => undefined,
        setValues: (v: unknown[][]) => written.push(...v),
      }),
      getDataRange: () => ({ getValues: () => [['Kỹ năng', 'Từ', 'Đến', 'Band'], ...written] }),
    };
    gs.sheet_ = () => sheet;
    gs.log_ = () => undefined;
    const bands = gs.loadBands_();
    expect(props.data.BAND_TABLE_VER).not.toBe('old'); // the sheet was rewritten
    const band = (skill: string, n: number) => gs.toBand_(bands, skill, n, 40).band;
    // The teacher's table (Listening and Reading Academic are the same)
    const lr: Array<[number, number, number]> = [
      [39, 40, 9],
      [37, 38, 8.5],
      [35, 36, 8],
      [33, 34, 7.5],
      [30, 32, 7],
      [27, 29, 6.5],
      [23, 26, 6],
      [20, 22, 5.5],
      [16, 19, 5],
      [13, 15, 4.5],
      [10, 12, 4],
      [7, 9, 3.5],
      [5, 6, 3],
      [3, 4, 2.5],
    ];
    const gt: Array<[number, number, number]> = [
      [40, 40, 9],
      [39, 39, 8.5],
      [37, 38, 8],
      [36, 36, 7.5],
      [34, 35, 7],
      [32, 33, 6.5],
      [30, 31, 6],
      [27, 29, 5.5],
      [23, 26, 5],
      [19, 22, 4.5],
      [15, 18, 4],
      [12, 14, 3.5],
      [9, 11, 3],
      [6, 8, 2.5],
    ];
    for (const [a, b, bd] of lr)
      for (let n = a; n <= b; n++) {
        expect(band('Listening', n), `Listening ${n}`).toBe(bd);
        expect(band('Reading (Academic)', n), `Reading ${n}`).toBe(bd);
      }
    for (const [a, b, bd] of gt)
      for (let n = a; n <= b; n++) expect(band('Reading (General)', n), `General ${n}`).toBe(bd);
    // A test that is not out of 40 is scaled: 30/35 -> 34/40 -> 7.5
    expect(gs.toBand_(bands, 'Listening', 30, 35)).toEqual({ band: 7.5, scaled: true });
    // Written once only
    const before = written.length;
    gs.loadBands_();
    expect(written.length).toBe(before);
  });

  it('finds an essay written under the question when the instruction line was cut short', () => {
    const gs = load();
    const essay = [
      'It is generally believed that living in urban areas is better than living in rural ones.',
      'In conclusion, the benefits of living in a city are more significant.',
    ];
    const w = gs.parseWriting_([
      'WRITING TASK 2',
      'You should spend about 40 minutes on this task.',
      'Some people think that living in a city is better than living in the countryside.',
      'Do you agree or disagree with this opinion?',
      'Write at least 250 ', // the student deleted "words." and started writing below
      ...essay,
      'TASK 2 – Answer (continued)',
      'Word count: ............',
    ]);
    expect(w.task2Answer).toBe('');
    expect(w.task2Above).toBe(essay.join('\n'));
    expect(w.task2Prompt).toContain('Do you agree or disagree');
    expect(w.task2Prompt).not.toContain('urban areas');
  });

  it('reads a Task 1 with two charts written under each chart (no "TASK 1 – Answer" line)', () => {
    const gs = load();
    const w = gs.parseWriting_([
      'WRITING TASK 1 – CHART 1',
      'You should spend about 10 minutes on this task.',
      'The charts below show the use of water for agricultural products in Australia in 2004.',
      'Write ONLY the Introduction and the Overview.  (Chỉ viết mở bài và đoạn tổng quan.)',
      'Introduction',
      'The charts illustrate the use of water in Australia in 2004.',
      'Overview',
      'Overall, livestock used the most water.',
      'WRITING TASK 1 – CHART 2',
      'You should spend about 10 minutes on this task.',
      'The graph below illustrates the sales of five products across four seasons.',
      'Write ONLY the Introduction and the Overview.',
      'Introduction',
      'The graph shows the sales of five products.',
      'Overview',
      'WRITING TASK 2',
      'Many people use the Internet to get medical advice. Why is this?',
      'Write at least 250 words.',
      'TASK 2 – Answer',
      'It is generally believed that many people search online.',
      'TASK 2 – Answer (continued)',
      'Word count: ............',
    ]);
    expect(w.mark1).toBe(false);
    expect(w.task1Above).toBe(
      '[WRITING TASK 1 – CHART 1]\nThe charts illustrate the use of water in Australia in 2004.\nOverall, livestock used the most water.' +
        '\n\n[WRITING TASK 1 – CHART 2]\nThe graph shows the sales of five products.',
    );
    expect(w.task1Prompt).toContain('WRITING TASK 1 – CHART 2');
    expect(w.task1Prompt).toContain('sales of five products across four seasons');
    expect(w.task1Prompt).not.toContain('livestock used');
    expect(w.task2Answer).toBe('It is generally believed that many people search online.');
  });

  it('accepts a Task 1 whose chart is a Word table: makes an image and gives the AI the numbers', () => {
    const built: any[] = [];
    const dataTable = () => {
      const d: any = { cols: [] as string[], rows: [] as string[][] };
      d.addColumn = (_t: unknown, h: string) => (d.cols.push(h), d);
      d.addRow = (r: string[]) => (d.rows.push(r), d);
      d.build = () => d;
      return d;
    };
    const chartBuilder: any = {};
    chartBuilder.setDataTable = (d: any) => (built.push(d), chartBuilder);
    chartBuilder.setDimensions = () => chartBuilder;
    chartBuilder.setOption = () => chartBuilder;
    chartBuilder.build = () => ({ getAs: () => ({ setName: (n: string) => ({ name: n }) }) });
    const gs = load({
      Charts: {
        newDataTable: dataTable,
        newTableChart: () => chartBuilder,
        ColumnType: { STRING: 'string' },
      },
    });
    const xml =
      '<w:body><w:p><w:r><w:t>WRITING TASK 1</w:t></w:r></w:p>' +
      '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Country</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Food /</w:t></w:r></w:p><w:p><w:r><w:t>Drinks</w:t></w:r></w:p></w:tc></w:tr>' +
      '<w:tr><w:tc><w:p><w:r><w:t>Ireland</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>28.91%</w:t></w:r></w:p></w:tc></w:tr>' +
      '<w:tr><w:tc><w:p><w:r><w:t>Italy</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>16.36%</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body>';
    const tables = gs.docxXmlToTables_(xml);
    expect(tables).toEqual([
      [
        ['Country', 'Food / Drinks'],
        ['Ireland', '28.91%'],
        ['Italy', '16.36%'],
      ],
    ]);
    const paras = [
      'WRITING TASK 1', // cover page
      'Write at least 150 words.',
      'WRITING TASK 1',
      'You should spend about 20 minutes on this task.',
      'The table below gives information on consumer spending in 2002.',
      'Summarise the information by selecting and reporting the main features.',
      'Write at least 150 words.',
      'Percentage of national consumer expenditure – 2002',
      'Country',
      'Food /',
      'Drinks',
      'Ireland',
      '28.91%',
      'Italy',
      '16.36%',
      'TASK 1 – Answer',
      'TASK 1 – Answer (continued)',
    ];
    gs.readDocx_ = () => ({ paras, media: [], tables });
    gs.assetsFolder_ = () => ({ createFile: () => ({ getId: () => 'img-1' }) });
    const plan: any = {
      session: 'L30',
      folder: {},
      attach: [],
      warnings: [],
      summaryParts: [],
      components: [],
      writingPartsText: '',
    };
    gs.planWriting_(plan, [
      {
        skill: 'W',
        teacher: false,
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        file: { getId: () => 'doc-1' },
        name: 'Writing.docx',
      },
    ]);
    expect(plan.warnings).toEqual([]);
    expect(plan.writing.task1ImageId).toBe('img-1');
    expect(built[0].cols).toEqual(['Country', 'Food / Drinks']);
    expect(plan.writing.task1Prompt).toBe(
      'The table below gives information on consumer spending in 2002.\n' +
        'Summarise the information by selecting and reporting the main features.\n' +
        'Percentage of national consumer expenditure – 2002\n\n' +
        'Table data:\nCountry | Food / Drinks\nIreland | 28.91%\nItaly | 16.36%',
    );
  });

  it('uploads a recording over 14MB to the Gemini Files API instead of skipping it', () => {
    const props = memoryProps({ GEMINI_API_KEY: 'k' });
    const calls: Array<[string, any]> = [];
    const blob = {
      getBytes: () => {
        throw new Error('read into memory');
      },
    };
    const gs = load({
      PropertiesService: props.service,
      Utilities: { base64Encode: () => 'b64', sleep: () => undefined },
      UrlFetchApp: {
        fetch: (url: string, opt: any) => {
          calls.push([url, opt]);
          if (/upload\/v1beta\/files$/.test(url))
            return {
              getResponseCode: () => 200,
              getHeaders: () => ({ 'x-goog-upload-url': 'https://up/1' }),
              getContentText: () => '{}',
            };
          if (url === 'https://up/1')
            return {
              getResponseCode: () => 200,
              getContentText: () =>
                JSON.stringify({
                  file: { name: 'files/abc', uri: 'https://g/files/abc', state: 'PROCESSING' },
                }),
            };
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({ name: 'files/abc', uri: 'https://g/files/abc', state: 'ACTIVE' }),
          };
        },
      },
      DriveApp: {
        getFileById: (id: string) => ({
          getMimeType: () => 'audio/x-m4a',
          getName: () => id + '.m4a',
          getSize: () => (id === 'big' ? 20e6 : 60e6),
          // A big recording is sent as a Blob, never read into a byte array (out of memory)
          getBlob: () => blob,
        }),
      },
      MimeType: { GOOGLE_DOCS: 'gdoc' },
    });
    const res = gs.collectFileParts_('big,huge', '', { audioOnly: true });
    expect(res.parts.map((p: any) => p.file_data?.file_uri ?? p.text)).toEqual([
      '[File: big.m4a]',
      'https://g/files/abc',
    ]);
    expect(res.notes).toEqual(['File "huge.m4a" quá lớn (60MB) để chấm tự động.']);
    expect(calls[0]![1].headers['X-Goog-Upload-Command']).toBe('start');
    expect(calls[1]![1].headers['X-Goog-Upload-Command']).toBe('upload, finalize');
    expect(calls[1]![1].payload).toBe(blob);
    expect(calls[0]![1].headers['X-Goog-Upload-Header-Content-Length']).toBe('20000000');
    // A file whose upload stopped the run twice (no error to catch) is skipped, not retried forever
    props.service.getScriptProperties().setProperty('GEMINI_UP_TRY_big', '2');
    expect(gs.collectFileParts_('big', '', { audioOnly: true }).notes).toEqual([
      'File "big.m4a" quá lớn (20MB) để chấm tự động (đã thử tải lên 2 lần không được).',
    ]);
    // Backup AIs cannot read an uploaded file: they do not grade it instead of Gemini
    expect(gs.callBackupAi_(res.parts)).toBeUndefined();
  });

  it('Groq reads a handwritten page with its vision model when Gemini cannot', () => {
    const props = memoryProps({ GROQ_API_KEY: 'gsk_x' });
    const sent: any[] = [];
    const gs = load({
      PropertiesService: props.service,
      UrlFetchApp: {
        fetch: (_url: string, opts: { payload: string }) => {
          sent.push(JSON.parse(opts.payload));
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({ choices: [{ message: { content: '{"band": 6}' } }] }),
          };
        },
      },
    });
    const img = { inline_data: { mime_type: 'image/jpeg', data: 'AAAA' } };
    expect(gs.callGroq_([{ text: 'Grade this page.' }, img])).toEqual({ band: 6 });
    expect(sent[0].model).toBe('qwen/qwen3.8-27b');
    expect(sent[0].messages[0].content).toEqual([
      { type: 'text', text: 'Grade this page.' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
    ]);
    // Too many pages for one request: left for Gemini
    expect(gs.callGroq_([{ text: 'x' }, img, img, img, img])).toBeUndefined();
    // A PDF is still not read
    expect(
      gs.callGroq_([{ text: 'x' }, { inline_data: { mime_type: 'application/pdf', data: 'AA' } }]),
    ).toBeUndefined();
    expect(sent).toHaveLength(1);
  });

  it('a backup AI that redirects is asked again by POST at the new address', () => {
    const props = memoryProps({ OPENROUTER_API_KEY: 'or_key' });
    const calls: { url: string; method: string; body: string }[] = [];
    const gs = load({
      PropertiesService: props.service,
      UrlFetchApp: {
        fetch: (
          url: string,
          opts: { method: string; payload: string; followRedirects: boolean },
        ) => {
          calls.push({ url, method: opts.method, body: opts.payload });
          expect(opts.followRedirects).toBe(false);
          if (url.endsWith('/api/v1/chat/completions'))
            return {
              getResponseCode: () => 307,
              getHeaders: () => ({ Location: '/v2/chat/completions' }),
              getContentText: () => '',
            };
          return {
            getResponseCode: () => 200,
            getHeaders: () => ({}),
            getContentText: () =>
              JSON.stringify({ choices: [{ message: { content: '{"ok": true}' } }] }),
          };
        },
      },
    });
    expect(gs.callBackupAi_([{ text: 'Grade.' }])).toEqual({ ok: true });
    expect(calls.map((c) => c.url)).toEqual([
      'https://openrouter.ai/api/v1/chat/completions',
      'https://openrouter.ai/v2/chat/completions',
    ]);
    expect(calls[1].method).toBe('post');
    expect(calls[1].body).toBe(calls[0].body);
  });

  it('reads answer boxes named after the part ("WRITING TASK 1 – Introduction" / "– Overview")', () => {
    const gs = load();
    const file = [
      'IELTS WRITING – PRACTICE TEST',
      'WRITING TASK 1',
      'TIME   10 MINUTES',
      'Write the Introduction and the Overview only.',
      'WRITING TASK 1',
      'You should spend about 10 minutes on this task.',
      'The plans below show the ground floor of a job centre now, and how it will look after redevelopment.',
      'Summarise the information by selecting and reporting the main features, and make comparisons where relevant.',
      'Write the INTRODUCTION and the OVERVIEW only (about 70–100 words).',
      'WRITING TASK 1 – Introduction',
      'WRITING TASK 1 – Overview',
      'Number of words:',
    ];
    const w = gs.parseWriting_(file);
    expect(w.hasMarkers).toBe(true);
    expect(w.has1).toBe(true);
    expect(w.has2).toBe(false);
    expect(w.task1Prompt).toContain('job centre');
    expect(w.task1Prompt).toContain('Write the INTRODUCTION and the OVERVIEW only');
    expect(w.task1Prompt).not.toContain('Introduction\n');
    expect(w.task1Answer).toBe('');
    // A student's copy: the text under each box is the answer, without the box names
    const done = gs.parseWriting_(
      file
        .slice(0, 9)
        .concat([
          'WRITING TASK 1 – Introduction',
          'The plans illustrate the ground floor of a job centre now and after redevelopment.',
          'WRITING TASK 1 – Overview',
          'Overall, the centre will become more open.',
          'Number of words: 30',
        ]),
    );
    expect(done.task1Answer).toBe(
      'The plans illustrate the ground floor of a job centre now and after redevelopment.\nOverall, the centre will become more open.',
    );
    // "Write the X only" in the prompt marks a part practice
    expect(gs.writingPartId_(1, 'INTRODUCTION and the OVERVIEW')).toBe('intro_overview');
  });

  it('reads an answer page headed only "WRITING TASK 1" (repeated after the task page)', () => {
    const gs = load();
    const file = [
      'IELTS WRITING – PRACTICE TEST',
      'WRITING TASK 1',
      'TIME   20 MINUTES',
      'Write at least 150 words.',
      'WRITING TASK 1',
      'You should spend about 20 minutes on this task.',
      'The plans below show the ground floor of a job centre now, and how it will look after redevelopment.',
      'Summarise the information by selecting and reporting the main features, and make comparisons where relevant.',
      'Write at least 150 words.',
      'WRITING TASK 1',
      'Number of words:',
    ];
    const w = gs.parseWriting_(file);
    expect(w.hasMarkers).toBe(true);
    expect(w.has1).toBe(true);
    expect(w.task1Prompt).toContain('job centre');
    expect(w.task1Answer).toBe('');
    const done = gs.parseWriting_(
      file
        .slice(0, 10)
        .concat([
          'The plans show a job centre.',
          'Overall, it becomes larger.',
          'Number of words: 9',
        ]),
    );
    expect(done.task1Answer).toBe('The plans show a job centre.\nOverall, it becomes larger.');
    // Full test: both answer pages headed "WRITING TASK 1" / "WRITING TASK 2"
    const full = gs.parseWriting_([
      'WRITING TASK 1',
      'You should spend about 20 minutes on this task.',
      'The chart shows sales.',
      'WRITING TASK 2',
      'You should spend about 40 minutes on this task.',
      'Some people think cities are better.',
      'WRITING TASK 1',
      'Sales rose.',
      'WRITING TASK 2',
      'Cities are better.',
    ]);
    expect(full.task1Prompt).toContain('The chart shows sales.');
    expect(full.task2Prompt).toContain('cities are better');
    expect(full.task1Answer).toBe('Sales rose.');
    expect(full.task2Answer).toBe('Cities are better.');
    // A file with only the task page (no answer page) still asks for a marker
    expect(gs.parseWriting_(file.slice(0, 9)).hasMarkers).toBe(false);
  });

  it('offers mixed homework types (Listening + Writing, Reading + Speaking …)', () => {
    const gs = load();
    gs.pCourses_ = () => [];
    const opt = gs.portalAssignOptions_();
    for (const t of [
      'Reading + Writing',
      'Listening + Speaking',
      'Listening + Writing',
      'Reading + Speaking',
      'Reading + Listening',
      'Writing + Speaking',
    ])
      expect(opt.types).toContain(t);
    // The Writing parts box shows for every type with Writing
    expect(opt.writingTypes).toEqual(
      expect.arrayContaining([
        'Listening + Writing',
        'Writing + Speaking',
        'Reading + Writing',
        'Writing',
      ]),
    );
    expect(opt.writingTypes).not.toContain('Reading + Speaking');
    // An old Classroom row without saved parts still splits into its parts
    expect(gs.componentsOf_(['', '', 'Listening + Writing'])).toEqual([
      'Listening',
      'Writing Task 1',
      'Writing Task 2',
    ]);
  });

  it('reads Writing scores from the web app instead of opening its whole sheet', () => {
    const gs = load();
    const S = gs.__.S;
    const r = new Array(40).fill('');
    r[S['Trạng thái chấm']] = 'Đã gửi lên web — chờ chấm';
    r[S['File nhận xét']] = 'https://x/#/admin/score/essay-1';
    const written: unknown[][] = [];
    gs.readTable_ = () => ({
      rows: [r],
      sh: {
        getRange: () => ({
          setValues: (v: unknown[][]) => written.push(v[0]),
          setValue: () => undefined,
        }),
      },
    });
    gs.writingConn_ = () => ({ url: 'u', secret: 's', sheetId: 'db' });
    const calls: string[] = [];
    gs.callWritingApi_ = (_c: unknown, action: string, p: any) => {
      calls.push(action + ':' + p.ids.join(','));
      return {
        essays: [
          {
            id: 'essay-1',
            status: 'scored',
            taskType: 'task2',
            withdrawn: false,
            sentAt: '2026-11-20T10:00:00Z',
            score: { c1: 6, c2: 6.5, c3: 6, c4: 6, overall: 6, comment: 'Good' },
          },
        ],
      };
    };
    gs.SpreadsheetApp = {
      openById: () => {
        throw new Error('should not open the sheet');
      },
    };
    vm.runInContext('SpreadsheetApp = this.SpreadsheetApp;', gs);
    gs.syncWritingScores_();
    expect(calls).toEqual(['portal.essays.status:essay-1']);
    expect(r[S['Band']]).toBe(6);
    expect(r[S['Trạng thái chấm']]).toBe('Đã chấm trên web — web đã gửi email');
  });

  it('does not call Gemini again for 18 minutes after it was overloaded', () => {
    const props = memoryProps({ GEMINI_API_KEY: 'k' });
    let fetches = 0;
    const gs = load({
      PropertiesService: props.service,
      UrlFetchApp: {
        fetch: () => {
          fetches++;
          return { getResponseCode: () => 503, getContentText: () => 'busy' };
        },
      },
      Utilities: { sleep: () => undefined },
    });
    gs.callBackupAi_ = () => undefined;
    expect(() => gs.callGemini_([{ text: 'x' }], { model: 'gemini-flash-latest' })).toThrow(
      /quá tải/,
    );
    const first = fetches;
    expect(Number(props.data.GEMINI_DOWN_UNTIL)).toBeGreaterThan(Date.now());
    const again = load({
      PropertiesService: props.service,
      UrlFetchApp: {
        fetch: () => {
          fetches++;
          return { getResponseCode: () => 503, getContentText: () => 'busy' };
        },
      },
    });
    again.callBackupAi_ = () => undefined;
    expect(() => again.callGemini_([{ text: 'x' }], { model: 'gemini-flash-latest' })).toThrow(
      /quá tải/,
    );
    expect(fetches).toBe(first); // the next run did not try the models again
  });

  it('opens old Google Forms only in the full run, not every hour', () => {
    const gs = load();
    const { S, C, STATUS } = gs.__;
    const day = 86400e3;
    const cwRow = (id: string, dueDaysAgo: number) => {
      const w = new Array(40).fill('');
      w[C['CourseWork ID']] = id;
      w[C['Chấm tự động']] = true;
      w[C['Kỹ năng']] = 'Reading (Academic)';
      // a Date of the sandbox (the code checks `instanceof Date`)
      w[C['Hạn nộp']] = vm.runInContext(`new Date(${Date.now() - dueDaysAgo * day})`, gs);
      return w;
    };
    const sub = (cw: string, status: string, turned: boolean) => {
      const r = new Array(40).fill('');
      r[S['CourseWork ID']] = cw;
      r[S['Kỹ năng']] = 'Reading (Academic)';
      r[S['Trạng thái chấm']] = status;
      r[S['Trạng thái']] = turned ? STATUS.ON_TIME : STATUS.MISSING;
      r[S['Nộp lúc']] = turned ? new Date(Date.now() - 20 * day) : '';
      return r;
    };
    const tables: Record<string, any> = {
      cw: { rows: [cwRow('old', 20), cwRow('new', 1)] },
      sub: {
        rows: [
          sub('old', 'Chờ: chưa thấy câu trả lời trên Form của HS này', true),
          sub('old', '', false),
          sub('new', '', false),
        ],
        sh: { getRange: () => ({ setValues: () => undefined }) },
      },
    };
    gs.readTable_ = (name: string) => (/Nộp/.test(name) ? tables.sub : tables.cw);
    gs.getConfig_ = () => ({ maxAi: 5, aiSleep: 0 });
    gs.loadAnswerKeys_ = () => ({});
    gs.loadBands_ = () => ({});
    gs.rlSource_ = () => ({ formUrl: 'https://docs.google.com/forms/d/x/edit' });
    const graded: string[] = [];
    gs.gradeRL_ = (r: unknown[]) => {
      graded.push(String(r[S['CourseWork ID']]));
      return { skip: true };
    };
    gs.gradeAll_({ quick: true });
    expect(graded).toEqual([]); // not turned in: the hourly run looks at the Form
    gs.gradeAll_({ light: true });
    expect(graded).toEqual(['new']);
    graded.length = 0;
    gs.gradeAll_({});
    expect(graded).toEqual(['old', 'old', 'new']);
  });

  it('writes grades in blocks of neighbouring rows', () => {
    const gs = load();
    const S = gs.__.S;
    const writes: Array<[number, number]> = [];
    const mk = () => new Array(30).fill('');
    const t: any = {
      rows: [mk(), mk(), mk(), mk(), mk()],
      sh: {
        getRange: (row: number, _c: number, n: number) => ({
          setValues: (v: unknown[][]) => {
            expect(v).toHaveLength(n);
            writes.push([row, n]);
          },
        }),
      },
      gradeBuf: {},
    };
    gs.writeGrade_(t, 0, { status: 'Đã chấm' });
    gs.writeGrade_(t, 1, { status: 'Đã chấm' });
    gs.writeGrade_(t, 3, { status: 'Đã chấm' });
    expect(writes).toEqual([]); // buffered
    expect(gs.flushGrades_(t)).toBe(3);
    expect(writes).toEqual([
      [2, 2],
      [5, 1],
    ]);
    expect(t.rows[3][S['Trạng thái chấm']]).toBe('Đã chấm');
    expect(gs.flushGrades_(t)).toBe(0);
  });

  it('reports the slow steps of an automatic run', () => {
    const gs = load();
    gs.__now = 1000;
    vm.runInContext('Date.now = () => this.__now;', gs); // the sandbox has its own Date
    const tm = gs.stepTimer_();
    tm('đồng bộ', () => {
      gs.__now += 30000;
    });
    tm('chấm', () => {
      gs.__now += 500;
    });
    expect(tm.report()).toBe('⏱ 31s (đồng bộ 30s)');
  });

  it('runs the full sync every 6 hours and at 2 a.m.', () => {
    const props = memoryProps();
    const gs = load({ PropertiesService: props.service });
    expect(gs.deepSyncDue_(10)).toBe(true); // never ran
    props.data.LAST_DEEP_SYNC_MS = String(Date.now() - 3600e3);
    expect(gs.deepSyncDue_(10)).toBe(false);
    expect(gs.deepSyncDue_(2)).toBe(true);
    props.data.LAST_DEEP_SYNC_MS = String(Date.now() - 6 * 3600e3);
    expect(gs.deepSyncDue_(10)).toBe(true);
  });

  it('marks AI grades close to the student usual band as safe to approve in bulk', () => {
    const gs = load();
    const S = gs.__.S;
    const past = (email: string, band: number) => {
      const r = new Array(30).fill('');
      r[S['Email']] = email;
      r[S['Kỹ năng']] = 'Speaking';
      r[S['Band']] = band;
      r[S['Đã gửi lúc']] = new Date();
      return r;
    };
    const rows = [past('a@x', 5), past('a@x', 5.5), past('b@x', 6), past('b@x', 6), past('c@x', 6)];
    const v = (email: string, band: string, summary = '') => ({
      email,
      skill: 'Speaking',
      band,
      summary,
      gradeStatus: 'Đã chấm (AI) — chờ duyệt',
    });
    const views = [
      v('a@x', '5.5'),
      v('b@x', '7'),
      v('c@x', '6'),
      v('a@x', '5', '[Chấm từ bản chép lời …]'),
    ];
    gs.markConfident_(views, rows);
    expect(views.map((x: any) => [x.usualBand, x.confident])).toEqual([
      [5.3, true],
      [6, false],
      [undefined, false], // only 1 earlier result, no council
      [5.3, false], // graded from a transcript: always check by hand
    ]);
    // No history yet: the Speaking council agreeing is enough; a council that disagreed never is
    const agreed: Record<string, unknown> = {
      ...v('n@x', '6'),
      gradeStatus: 'Đã chấm (AI) — chờ duyệt · hội đồng AI thống nhất',
    };
    const split: Record<string, unknown> = {
      ...v('n@x', '6'),
      gradeStatus: 'Đã chấm (AI) — chờ duyệt · hội đồng AI lệch nhau, thầy nên xem',
    };
    gs.markConfident_([agreed, split], rows);
    expect([agreed.confident, split.confident]).toEqual([true, false]);
  });

  it('flags answer keys that look wrong in the assignment preview', () => {
    const gs = load();
    const choice = { type: 'choice', options: ['A', 'B', 'C'] };
    expect(gs.suspectKey_(choice, 'B')).toBe('');
    expect(gs.suspectKey_(choice, 'A, B theo thứ tự bất kỳ')).toMatch(/Không có trong lựa chọn/);
    expect(gs.suspectKey_({ type: 'text' }, 'Saturday (viết hoa)')).toMatch(/tiếng Việt/);
    expect(gs.suspectKey_({ type: 'text' }, '')).toBe('Chưa có đáp án');
    expect(gs.suspectKey_({ type: 'text' }, 'three times|3 times')).toBe('');
  });

  it('lists submissions waiting for a grade, oldest first', () => {
    const gs = load();
    const S = gs.__.S;
    const row = (id: string, status: string, hoursAgo: number, sent = '') => {
      const r = new Array(30).fill('');
      r[S['Submission ID']] = id;
      r[S['Trạng thái chấm']] = status;
      r[S['Nộp lúc']] = new Date(Date.now() - hoursAgo * 3600e3);
      r[S['Đã gửi lúc']] = sent;
      return r;
    };
    const list = gs.waitingList_([
      row('1', 'Chờ: Gemini quá tải, sẽ chấm lại lần sau', 30),
      row('2', 'Chờ chấm', 2),
      row('3', 'Đã chấm', 50),
      row('4', 'Chờ chấm', 40, 'sent'),
      row('5', 'Chờ: chưa thấy câu trả lời trên Form của HS này', 60), // the student's part
    ]);
    expect(list.map((w: any) => [w.id, w.hours])).toEqual([
      ['1', 30],
      ['2', 2],
    ]);
  });

  it('reads a Writing file with the prompts and answer lines interleaved', () => {
    const gs = load();
    const w = gs.parseWriting_([
      'WRITING TASK 1',
      'The chart below shows sales.',
      'Write at least 150 words.',
      'TASK 1 – Answer',
      'The bar chart compares sales in four shops over a year and shows clear growth overall.',
      'WRITING TASK 2',
      'Some people think cities are better than villages.',
      'Write at least 250 words.',
      'TASK 2 – Answer',
      'Many people move to cities because there are more jobs and better schools there.',
    ]);
    expect(w.task1Prompt).toBe('The chart below shows sales.');
    expect(w.task2Prompt).toBe('Some people think cities are better than villages.');
    expect(w.task1Answer).toMatch(/^The bar chart compares/);
    expect(w.task1Answer).not.toMatch(/WRITING TASK 2|villages/);
    expect(w.task2Answer).toMatch(/^Many people move/);
  });

  it('grades Speaking from a transcript when the AI cannot answer for the recording', () => {
    const gs = load({
      CacheService: { getScriptCache: () => ({ get: () => null, put: () => undefined }) },
    });
    const S = gs.__.S;
    const calls: string[] = [];
    gs.collectFileParts_ = () => ({
      parts: [{ inline_data: { mime_type: 'audio/mp4', data: 'x' } }],
      notes: [],
    });
    gs.getTaskParts_ = () => ({ parts: [{ text: 'Describe a place.' }] });
    gs.speakingCalibration_ = () => '';
    gs.writeFeedbackDoc_ = () => 'doc';
    gs.recordSpeakingAi_ = () => undefined;
    gs.looksVietnamese_ = () => true;
    gs.callGemini_ = (parts: any[]) => {
      const audio = parts.some((p) => p.inline_data);
      const text = parts.map((p) => p.text || '').join(' ');
      if (/Transcribe this IELTS Speaking/.test(text)) {
        calls.push('transcribe');
        return { transcript: 'I like my home town.' };
      }
      if (audio) {
        calls.push('grade-audio');
        throw new gs.AiEmptyErrorForTest('AI không trả kết quả (dừng: OTHER), sẽ chấm lại lần sau');
      }
      calls.push('grade-text');
      expect(text).toContain('I like my home town.');
      const c = { band: 5, comment: 'ok' };
      return { criteria: { FC: c, LR: c, GRA: c, P: c }, summary: 'Tốt.' };
    };
    const r = new Array(30).fill('');
    r[S['File IDs']] = 'f1';
    const res = gs.gradeAI_(r, [], 'Speaking', { lang: 'Tiếng Việt' }, {});
    expect(calls).toEqual(['grade-audio', 'transcribe', 'grade-text']);
    expect(res.band).toBe(5);
    expect(res.summary).toContain('Chấm từ bản chép lời');
  });

  it('counts on-time streaks, progress against the student herself, and weekly honours', () => {
    const gs = load({ Utilities: { formatDate: () => '13/12' } });
    const S = gs.__.S;
    const now = Date.UTC(2026, 11, 13);
    const D = (ms: number) => vm.runInContext(`new Date(${ms})`, gs);
    const day = 86400e3;
    let n = 0;
    const row = (o: {
      due: number;
      at?: number | null;
      skill?: string;
      band?: number;
      sent?: number;
      email?: string;
    }) => {
      const r = new Array(30).fill('');
      r[S['CourseWork ID']] = 'cw' + n++;
      r[S['Course ID']] = 'c1';
      r[S['Lớp']] = 'L29';
      r[S['Học sinh']] = o.email === 'b@x' ? 'Bình' : 'An';
      r[S['Email']] = o.email ?? 'a@x';
      r[S['Hạn nộp']] = D(now - o.due * day);
      r[S['Nộp lúc']] = o.at === null || o.at === undefined ? '' : D(now - o.at * day);
      r[S['Kỹ năng']] = o.skill ?? 'Reading';
      if (o.band !== undefined) {
        r[S['Band']] = o.band;
        r[S['Đã gửi lúc']] = D(now - (o.sent ?? o.due) * day);
      }
      return r;
    };
    const rows = [
      row({ due: 60, at: null }), // missed: resets
      row({ due: 50, at: 50.5, band: 5, sent: 49 }),
      row({ due: 45, at: 46, band: 5, sent: 40 }),
      row({ due: 20, at: 20.1, band: 6, sent: 19 }),
      row({ due: 10, at: 10.2, band: 6, sent: 9 }),
      row({ due: 5, at: 6 }),
      row({ due: -3, at: null }), // not due yet: ignored
    ];
    expect(gs.streakFromRows_(rows, now)).toEqual({ current: 5, best: 5, onTime: 5, total: 6 });
    const late = [...rows, row({ due: 1, at: 0.5 })]; // handed in after the deadline
    expect(gs.streakFromRows_(late, now).current).toBe(0);
    expect(gs.progressFromRows_(rows, now)).toEqual([
      { skill: 'Reading', before: 5, now: 6, change: 1 },
    ]);
    const honours = gs.weeklyHonours_([...rows, row({ due: 2, at: 3, email: 'b@x' })], now);
    expect(honours).toHaveLength(1);
    expect(honours[0].streak).toEqual([{ name: 'An', streak: 5 }]);
    expect(honours[0].text).toContain('An: 5 bài liền');
    expect(honours[0].text).toContain('An: Reading');
    expect(honours[0].text).not.toMatch(/\d\.\d/); // no bands in the announcement
  });

  it('collects up to 10 vocabulary cards per student, wrong words first, for the Sunday email', () => {
    const gs = load();
    const S = gs.__.S;
    const now = Date.UTC(2026, 11, 13);
    const r = new Array(30).fill('');
    r[S['Kỹ năng']] = 'Speaking';
    r[S['Email']] = 'A@x';
    r[S['Đã gửi lúc']] = vm.runInContext(`new Date(${now - 86400e3})`, gs);
    gs.loadSpeakingData_ = () => ({
      answers: [
        {
          script:
            'I [[very like=>really like|V: không dùng very với like]] it and [[go=>went|G: thì]] there.',
        },
      ],
    });
    gs.writingConn_ = () => ({ url: 'u', secret: 's' });
    gs.callWritingApi_ = (_c: unknown, action: string) => {
      expect(action).toBe('portal.vocab');
      return {
        students: {
          'a@x': [
            { wrong: 'good', right: 'beneficial', note: 'x', kind: 'up' },
            { wrong: 'make crime', right: 'commit crime', note: 'collocation', kind: 'error' },
            { wrong: 'x', right: 'really like', kind: 'error' }, // duplicate
            ...Array.from({ length: 12 }, (_, i) => ({
              wrong: 'w',
              right: 'word' + i,
              kind: 'up',
            })),
          ],
        },
      };
    };
    const v = gs.weeklyVocab_([r], now)['a@x'];
    expect(v).toHaveLength(10);
    expect(v.slice(0, 3).map((x: any) => x.right)).toEqual([
      'really like',
      'commit crime',
      'beneficial',
    ]);
    expect(v[0].from).toBe('Speaking');
    const mail = gs.weeklyReviewEmail_(
      { name: 'An', className: 'L29', errors: [] },
      [],
      {},
      {
        vocab: v,
        streak: { current: 5, best: 5 },
      },
    );
    expect(mail.subject).toBe('Ôn tập cuối tuần – 10 thẻ từ vựng');
    expect(mail.html).toContain('commit crime');
    expect(mail.html).toContain('5 bài liền');
    expect(mail.text).toContain('Thẻ từ vựng tuần này');
  });

  it('runs the Speaking council: fluency counts, a second AI, middle band when they disagree', () => {
    const gs = load();
    // 120 words over 60 s with 3 pauses over 1 s and 4 fillers
    const words: any[] = [];
    let t = 0;
    for (let i = 0; i < 124; i++) {
      const filler = i % 31 === 5;
      words.push({ word: filler ? 'um' : 'word', start: t, end: t + 0.3 });
      t += i % 40 === 39 ? 1.6 : 0.45;
    }
    const clip = { duration: 60, text: 'word word', words };
    const m = gs.fluencyMetrics_([clip]);
    expect(m).toMatchObject({ words: 120, fillers: 4, pauses: 3, wpm: 120 });
    expect(gs.metricFcBand_(m)).toBe(6);
    expect(gs.councilMid_([7, 5.5, 6])).toBe(6);
    expect(gs.councilMid_([7, 6])).toBe(6.5);

    gs.whisperTimed_ = () => clip;
    gs.callBackupAi_ = () => {
      gs.AI_PROVIDER_ = 'groq';
      return { FC: 6, LR: 5.5, GRA: 6.5, note: 'ok' };
    };
    const res = {
      criteria: { FC: { band: 7 }, LR: { band: 6 }, GRA: { band: 6.5 }, P: { band: 6 } },
    };
    const audio = [{ inline_data: { mime_type: 'audio/mpeg', data: 'AAAA' } }];
    const c = gs.speakingCouncil_(res, audio, [{ text: 'Q' }], { council: true });
    // 26/12: a 1-band gap takes the middle band but is not flagged for the teacher.
    expect(c.flagged).toBe(false);
    expect(res.criteria.FC.band).toBe(6); // 7 (Gemini), 6 (text AI), 6 (counts) -> 6
    expect(res.criteria.LR.band).toBe(6); // 6 vs 5.5: within 0.5, unchanged
    expect(res.criteria.P.band).toBe(6);
    expect(c.changed).toEqual(['FC 7→6']);
    expect(gs.councilLine_(c)).toContain('lệch ít');
    expect(gs.councilLine_(c)).not.toContain('thầy nên xem');
    // 1.5 bands apart: flagged.
    const res2 = {
      criteria: { FC: { band: 7.5 }, LR: { band: 6 }, GRA: { band: 6.5 }, P: { band: 6 } },
    };
    const c2 = gs.speakingCouncil_(res2, audio, [{ text: 'Q' }], { council: true });
    expect(c2.flagged).toBe(true);
    expect(gs.councilLine_(c2)).toContain('thầy nên xem');
    expect(gs.speakingCouncil_(res, audio, [], { council: false })).toBeNull();
  });

  it("builds each student's weekly practice: wrong R/L questions, forecast Speaking, dictation", () => {
    const props = memoryProps({ 'DICT_a@x': JSON.stringify({ d1: 80 }) });
    const cache: Record<string, string> = {};
    const gs = load({
      PropertiesService: props.service,
      CacheService: {
        getScriptCache: () => ({
          get: (k: string) => cache[k] ?? null,
          put: (k: string, v: string) => (cache[k] = v),
        }),
      },
      Utilities: {
        formatDate: () => '2026-51',
        computeDigest: (_a: unknown, str: string) => [...str].map((c) => c.charCodeAt(0)),
        DigestAlgorithm: { MD5: 'md5' },
      },
    });
    gs.studentProgress_ = () => ({
      matched: true,
      name: 'An',
      errors: [{ label: 'Paraphrase', count: 3 }],
      bySkill: { Reading: { average: 5 }, Listening: { average: 6 } },
      review: [
        {
          title: 'L28',
          skill: 'Reading',
          q: 3,
          given: 'TRUE',
          key: 'NOT GIVEN',
          err: 'Khác',
          explanation: 'Câu hỏi: The author agrees.\nGiải thích: ...',
        },
        {
          title: 'L28',
          skill: 'Reading',
          q: 5,
          given: 'A',
          key: 'C',
          err: 'Paraphrase',
          explanation: 'Câu hỏi: Which shop?\nBẫy: ...',
        },
      ],
    });
    gs.forecastQuestions_ = () => ({
      p1: [{ topic: 'Hometown', q: 'Where is your hometown?' }],
      p2: [{ topic: 'A trip', q: 'where / when / why' }],
      p3: [],
    });
    gs.readTable_ = () => ({ rows: [] });
    gs.teacherSpeakingFor_ = () => [];
    gs.dictationList_ = () => [
      { id: 'd1', topic: 'x', band: '5', words: 30 },
      { id: 'd2', topic: 'y', band: '5', words: 25 },
    ];
    // 26/12: the speaking room and dictation are hidden unless the teacher turns them on.
    gs.getConfig_ = () => ({ practiceSpeak: false, practiceDictation: false });
    const hidden = gs.practicePlan_('a@x');
    expect(hidden.showSpeaking).toBe(false);
    expect(hidden.speaking).toEqual([]);
    expect(hidden.dictation).toEqual([]);
    expect(hidden.redo).toHaveLength(2);
    gs.getConfig_ = () => ({ practiceSpeak: true, practiceDictation: true });
    const plan = gs.practicePlan_('a@x');
    expect(plan.weakest).toBe('Reading');
    expect(plan.redo.map((x: any) => x.q)).toEqual([5, 3]); // most frequent error first
    expect(plan.redo[0].question).toBe('Which shop?');
    expect(plan.redo[0].explanation).not.toContain('Câu hỏi');
    expect(plan.speaking.map((x: any) => x.part)).toEqual(['Part 1', 'Part 2']);
    expect(plan.dictation.map((x: any) => x.id)).toEqual(['d2']); // d1 already done
    expect(plan.speakingLeft).toBe(5);
    expect(gs.isPracticeWork_({ title: 'Luyện thêm theo điểm yếu – Tuần 51' })).toBe(true);
    expect(gs.isPracticeWork_({ title: 'L29 Reading' })).toBe(false);
  });

  it('checks dictation word by word without AI', () => {
    const gs = load();
    const r = gs.dictationDiff_(
      'The museum opens at nine, on Monday.',
      'the museum open at nine on monday',
    );
    expect(r.total).toBe(7);
    expect(r.right).toBe(6);
    expect(r.words.filter((w: any) => !w.ok).map((w: any) => w.word)).toEqual(['opens']);
  });

  it("posts one practice assignment per class on Monday and reuses last week's topic", () => {
    const props = memoryProps({ PRACTICE_CW_c1: 'old' });
    const created: any[] = [];
    const gs = load({
      PropertiesService: props.service,
      Utilities: {
        formatDate: (_d: Date, _tz: string, f: string) => (f === 'u' ? '1' : '2026-51'),
      },
      Classroom: {
        Courses: {
          CourseWork: {
            get: () => ({ topicId: 'T9' }),
            create: (body: any, id: string) => {
              created.push([id, body]);
              return { id: 'new-' + id };
            },
          },
        },
      },
    });
    gs.ensureBankSheets_ = () => undefined;
    gs.pCourses_ = () => [
      { id: 'c1', name: 'L29' },
      { id: 'c2', name: 'L30' },
    ];
    const msg = gs.postWeeklyPractice_({ weeklyPractice: true, writingAppUrl: 'https://x/' });
    expect(created).toHaveLength(2);
    expect(created[0][1]).toMatchObject({
      topicId: 'T9',
      title: 'Luyện thêm theo điểm yếu – Tuần 51',
    });
    expect(created[0][1].dueDate).toBeUndefined();
    expect(created[1][1].topicId).toBeUndefined();
    expect(created[0][1].materials[0].link.url).toBe('https://x/#/lop-cua-em/luyen-them');
    expect(msg).toContain('chưa có chủ đề');
    expect(props.data.PRACTICE_CW_c2).toBe('new-c2');
    expect(gs.postWeeklyPractice_({ weeklyPractice: true, writingAppUrl: 'https://x/' })).toBe(''); // once a week
  });

  it('splits a Speaking test file into practice questions and filters teacher questions by class and dates', () => {
    const gs = load();
    const text = [
      'IELTS SPEAKING – L29',
      'Part 1',
      'Do you work or study?',
      '2. What do you like about your hometown?',
      'Part 2',
      'Describe a book you read recently.',
      'You should say:',
      'what it was about',
      'and explain why you liked it.',
      'Part 3',
      'Why do young people read less nowadays?',
    ].join('\n');
    const qs = gs.speakingQuestionsFromText_(text);
    expect(qs.map((q: any) => q.part)).toEqual(['Part 1', 'Part 1', 'Part 2', 'Part 3']);
    expect(qs[1].question).toBe('What do you like about your hometown?');
    expect(qs[2].question).toContain('Describe a book you read recently.\nYou should say:');
    expect(qs[2].question).toContain('and explain why you liked it.');

    const now = Date.UTC(2026, 11, 11);
    gs.spqRows_ = () => [
      { id: 'a', className: 'L29', part: 'Part 1', question: 'A?', from: now - 1, to: now + 1 },
      { id: 'b', className: 'Tất cả', part: 'Part 3', question: 'B?', from: null, to: null },
      { id: 'c', className: 'L30', part: 'Part 1', question: 'C?', from: null, to: null },
      { id: 'd', className: 'L29', part: 'Part 1', question: 'D?', from: null, to: now - 10 },
    ];
    expect(gs.teacherSpeakingFor_(['L29'], now).map((q: any) => q.id)).toEqual(['a', 'b']);
  });

  it('shows every teacher question (Part order) plus the 3 weekly forecast questions', () => {
    const gs = load({
      PropertiesService: memoryProps({}).service,
      CacheService: { getScriptCache: () => ({ get: () => null, put: () => undefined }) },
      Utilities: {
        formatDate: () => '2026-51',
        computeDigest: (_a: unknown, str: string) => [...str].map((c) => c.charCodeAt(0)),
        DigestAlgorithm: { MD5: 'md5' },
      },
    });
    gs.studentProgress_ = () => ({
      matched: true,
      name: 'An',
      errors: [],
      bySkill: {},
      review: [],
    });
    gs.readTable_ = () => ({ rows: [] });
    gs.dictationList_ = () => [];
    gs.forecastQuestions_ = () => ({
      p1: [{ topic: 'Home', q: 'F1?' }],
      p2: [{ topic: 'Trip', q: 'F2' }],
      p3: [{ topic: 'Travel', q: 'F3?' }],
    });
    const mine = [
      ...Array.from({ length: 5 }, (_, i) => ({
        part: 'Part 1',
        question: `P1-${i}?`,
        source: 'Bài L29',
      })),
      { part: 'Part 3', question: 'P3-0?', source: 'Bài L29' },
      { part: 'Part 2', question: 'Describe…', source: 'Bài L29' },
      ...Array.from({ length: 3 }, (_, i) => ({
        part: 'Part 3',
        question: `P3-${i + 1}?`,
        source: 'Bài L29',
      })),
    ];
    gs.teacherSpeakingFor_ = () => mine;
    gs.getConfig_ = () => ({ practiceSpeak: true, practiceDictation: true });
    const sp = gs.practicePlan_('a@x').speaking;
    expect(sp).toHaveLength(13);
    expect(sp.slice(0, 10).map((x: any) => x.question)).toEqual([
      'P1-0?',
      'P1-1?',
      'P1-2?',
      'P1-3?',
      'P1-4?',
      'Describe…',
      'P3-0?',
      'P3-1?',
      'P3-2?',
      'P3-3?',
    ]);
    expect(sp.slice(10).map((x: any) => x.question)).toEqual(['F1?', 'F2', 'F3?']);
  });

  it('keeps "student did not write a task" out of the manual-check list and re-grades when the file changes', () => {
    const gs = load();
    expect(
      gs.pGradeKind_('Bỏ qua: HS chưa viết Task 2 (phần dưới dòng "TASK 2 – Answer" trống)', []),
    ).toBe('incomplete');
    expect(gs.pGradeKind_('Lỗi — cần kiểm tra tay: File quá lớn', [])).toBe('error');
    const S = gs.__.S;
    const now = Date.now();
    const D = (ms: number) => vm.runInContext(`new Date(${ms})`, gs);
    const row = (file: string, gradedAgo: number, dueAgoDays: number) => {
      const r = new Array(30).fill('');
      r[S['Trạng thái chấm']] = 'Bỏ qua: HS chưa viết Task 1 (phần bài làm dưới đề trống)';
      r[S['Chấm lúc']] = D(now - gradedAgo);
      r[S['Hạn nộp']] = D(now - dueAgoDays * 86400e3);
      r[S['File IDs']] = file;
      return r;
    };
    const writes: any[] = [];
    const rows = [row('edited', 3600e3, 1), row('same', 3600e3, 1), row('old', 3600e3, 30)];
    gs.readTable_ = () => ({
      rows,
      sh: { getRange: (i: number) => ({ setValues: (v: any) => writes.push([i, v]) }) },
    });
    gs.DriveApp = {
      getFileById: (id: string) => ({
        getLastUpdated: () => D(id === 'same' ? now - 7200e3 : now - 60e3),
      }),
    };
    vm.runInContext('DriveApp = this.DriveApp', gs);
    expect(gs.recheckIncompleteFiles_()).toBe('Chấm lại 1 bài nộp thiếu vì HS đã sửa file');
    expect(writes).toEqual([[2, [['Chờ chấm', '']]]]);
  });

  it('accepts answers with choices inside brackets, several optional parts, 7:45 times; ignores trap notes', () => {
    const gs = load();
    const ok = (given: string, key: string) => gs.matchAnswer_(given, key);
    expect(ok('postcard', '(a|their) postcard')).toBe(true);
    expect(ok('their postcard', '(a|their) postcard')).toBe(true);
    expect(ok('a postcard', '(a|their) postcard')).toBe(true);
    expect(ok('OLD BARN', '(the) (old) barn')).toBe(true);
    expect(ok('the barn', '(the) (old) barn')).toBe(true);
    expect(ok('7:45', '7.45|quarter to eight')).toBe(true);
    expect(ok('quarter to eight', '7.45|quarter to eight')).toBe(true);
    expect(ok('5:30', '5.30|half past five')).toBe(true);
    expect(ok('student', 'off-peak|off-peak (membership) – sai: standard|student')).toBe(false);
    expect(
      ok('off-peak membership', 'off-peak|off-peak (membership) – sai: standard|student'),
    ).toBe(true);
    expect(ok('20', '34 (pounds)|34 – sai: 42|20')).toBe(false);
    expect(ok('34', '34 (pounds)|34 – sai: 42|20')).toBe(true);
    expect(ok('location', 'place|location – sai: time')).toBe(true);
    expect(ok('time', 'place|location – sai: time')).toBe(false);
    expect(ok('BS74QG', 'BS7 4QG')).toBe(false); // thầy chưa quyết: giữ như cũ
    expect(ok('barn yard', '(the) (old) barn')).toBe(false);
  });

  it('grades a "choose ONE of the topics" Task 2 only against the topic the student chose', () => {
    const gs = load();
    const prompt = [
      'You should spend about 40 minutes on this task.',
      'Choose ONE of the topics below and write an essay.',
      'Topic 1',
      'Entertainment such as electronic games on portable devices is harmful for individuals and the society they live in. Do you agree or disagree?',
      'Topic 2',
      'Most people today communicate through mobile phones and computers, reducing face-to-face interactions. Do the advantages outweigh the disadvantages?',
      'Give reasons for your answer and include any relevant examples from your own knowledge or experience.',
      'Write at least 250 words.',
      'Topic chosen (circle): 1 2',
    ].join('\n');
    const t = gs.splitTopicChoices_(prompt);
    expect(t.items.map((x: any) => x.n)).toEqual([1, 2]);
    expect(t.items[1].text).toMatch(/^Most people today communicate/);

    expect(gs.topicChoiceFromParas_(['Topic chosen (circle): 1 2'])).toBeNull();
    expect(gs.topicChoiceFromParas_(['Topic chosen (circle): 2'])).toBe(2);
    expect(gs.topicChoiceFromParas_(['Topic chosen: Topic 1'])).toBe(1);

    const byLine = gs.pickChosenTopic_(prompt, { text: 'anything', choice: 2 });
    expect(byLine.n).toBe(2);
    expect(byLine.prompt).toContain('face-to-face interactions');
    expect(byLine.prompt).not.toContain('electronic games');
    expect(byLine.prompt).toContain('Write at least 250 words.');
    expect(byLine.prompt).not.toMatch(/Choose ONE|Topic chosen/);

    const essay =
      'Nowadays many young people play electronic games on their phones and portable devices for hours. I agree that this kind of entertainment is harmful for individuals and for society because games are addictive.';
    const byContent = gs.pickChosenTopic_(prompt, { text: essay, choice: null });
    expect(byContent.n).toBe(1);
    expect(byContent.note).toBe('HS chọn Topic 1 (theo nội dung bài viết)');

    const unclear = gs.pickChosenTopic_(prompt, {
      text: 'I think it is a good thing in general.',
      choice: null,
    });
    expect(unclear.n).toBe(0);
    expect(unclear.prompt).toMatch(/choose ONE of the following topics/);
    expect(
      gs.pickChosenTopic_('Some people think... Discuss both views.', { text: 'x' }),
    ).toBeNull();
  });

  it('skips the Speaking council for a submission whose last run died in the council step', () => {
    const props = memoryProps({ COUNCIL_TRY_sub9: '1' });
    const gs = load({ PropertiesService: props.service });
    let whisper = 0;
    gs.whisperTimed_ = () => {
      whisper++;
      return null;
    };
    const res = {
      criteria: { FC: { band: 7 }, LR: { band: 6 }, GRA: { band: 6 }, P: { band: 6 } },
    };
    const audio = [{ inline_data: { mime_type: 'audio/mpeg', data: 'AAAA' } }];
    expect(gs.speakingCouncil_(res, audio, [], { council: true }, 'sub9')).toBeNull();
    expect(whisper).toBe(0); // skipped, marker cleared
    expect(props.data.COUNCIL_TRY_sub9).toBeUndefined();
    gs.speakingCouncil_(res, audio, [], { council: true }, 'sub9');
    expect(whisper).toBe(1); // next time it runs again
    expect(props.data.COUNCIL_TRY_sub9).toBeUndefined(); // cleared after a run that finished
  });
});

describe('Speaking result whose criteria came back as text (17/12)', () => {
  it('still gets bands from the sub-criteria, also for data saved before the fix', () => {
    const gs = load();
    const sub = {
      pauses: { band: 6 },
      micro_pauses: { band: 5.5 },
      linkers: { band: 6 },
      development: { band: 6 },
      lex_range: { band: 5.5 },
      less_common: { band: 5 },
      gram_range: { band: 6 },
      accuracy: { band: 5.5 },
      mispronunciation: { band: 5.5 },
      endings: { band: 5.5 },
    };
    const res = gs.applySubBands_({
      sub,
      criteria: { FC: 'nói dài', LR: 'từ cơ bản', GRA: 'x', P: 'y' },
    });
    expect(res.criteria.FC).toEqual({ comment: 'nói dài', band: 5.5 });
    expect(res.criteria.LR.band).toBe(5);
    const old = gs.repairSpeakingData_({
      sub,
      criteria: { FC: 'a', LR: 'b', GRA: 'c', P: 'd' },
      answers: [{}],
      overall: '',
    });
    expect([
      old.criteria.FC.band,
      old.criteria.LR.band,
      old.criteria.GRA.band,
      old.criteria.P.band,
    ]).toEqual([5.5, 5, 5.5, 5.5]);
    expect(old.overall).toBe(5.5);
  });
});

describe('Speaking when Gemini is overloaded (17/12)', () => {
  it('joins the Whisper transcripts of every recording, or gives up if one is missing', () => {
    const gs = load();
    const texts = ['I live in Hanoi.', 'I like football.'];
    let n = 0;
    gs.setRunStep_ = () => undefined;
    gs.whisperTimed_ = () => ({ text: texts[n++] });
    const audio = (i: number) => ({ inline_data: { mime_type: 'audio/wav', data: String(i) } });
    expect(gs.whisperTranscript_([{ text: 'q' }, audio(1), audio(2)])).toBe(
      '[Recording 1] I live in Hanoi.\n[Recording 2] I like football.',
    );
    gs.whisperTimed_ = () => null;
    expect(gs.whisperTranscript_([audio(1)])).toBe('');
    expect(gs.whisperTranscript_([{ text: 'no audio' }])).toBe('');
  });
});

describe('Writing paper among several "Writing" files in the folder (18/12)', () => {
  it('uses the file with the answer lines, not a model answer or a guide', () => {
    const gs = load();
    const paper = [
      'WRITING TASK 1',
      'You should spend about 20 minutes on this task.',
      'The graph below shows the number of enquiries received by an office.',
      'Write at least 150 words.',
      'WRITING TASK 1 – Answer',
      'WRITING TASK 2',
      'Write about the following topic:',
      'Many people say that playing video games on phones is bad. Do you agree or disagree?',
      'Write at least 250 words.',
      'WRITING TASK 2 – Answer',
    ];
    const model = [
      'Some people think that playing games is bad.',
      'Introduction',
      'It is argued that…',
      'Body 1',
      'Firstly…',
    ];
    const paras: Record<string, string[]> = {
      model,
      paper,
      guide: ['Hướng dẫn viết bài Dynamic', 'Bước 1: …'],
    };
    gs.readDocx_ = (f: string) => ({ paras: paras[f] });
    const docs = [
      { name: 'Chữa bài Writing L30.docx', file: 'model' },
      { name: 'Hướng dẫn viết bài Dynamic.docx', file: 'guide' },
      { name: 'Writing (1).docx', file: 'paper' },
    ];
    expect(gs.pickWritingDoc_(docs).item.name).toBe('Writing (1).docx');
    // A model answer that also has answer lines loses to the paper
    paras.model2 = paper;
    expect(
      gs.pickWritingDoc_([{ name: 'Bài mẫu Writing.docx', file: 'model2' }, docs[2]]).item.name,
    ).toBe('Writing (1).docx');
    expect(gs.pickWritingDoc_(docs.slice(0, 2))).toBeNull();
  });
});

describe('Listening paper and teacher book read on 21/12', () => {
  it('takes a part with no sub-groups and a single "Question 40" as groups', () => {
    const gs = load();
    const ex = gs.parseRLExam_([
      'P A R T  2\t\tQuestions 11–20',
      'Questions 11–20',
      'Choose the correct letter, A, B or C.',
      'P A R T  3\t\tQuestions 21–30',
      'Complete the notes below.',
      'Write NO MORE THAN THREE WORDS for each answer.',
      'P A R T  4\t\tQuestions 31–40',
      'Questions 31–39',
      'Write NO MORE THAN TWO WORDS for each answer.',
      'Research in child psychology',
      'These aspects now regarded as being 31 ……',
      'Behaviour was studied in artificial contexts. Example: 32 ……',
      'Awareness that behaviour is influenced by 34 ……',
      'Question 40',
      'Choose the correct letter, A, B or C.',
    ]);
    expect(
      ex.groups.map((g: { a: number; b: number; label: string }) => `${g.a}-${g.b} ${g.label}`),
    ).toEqual([
      '11-20 Chọn A–C',
      '21-30 Điền NO MORE THAN THREE WORDS',
      '31-39 Điền NO MORE THAN TWO WORDS',
      '40-40 Chọn A–C',
    ]);
  });

  it('keeps table rows aligned when a cell is empty', () => {
    const gs = load();
    const info = gs.parseExplanations_([
      '3. Giải thích từng câu',
      'Câu',
      'Đáp án',
      'Bằng chứng (transcript)',
      'Bẫy / lưu ý',
      'Mức độ',
      '17',
      'B, D',
      'you receive a free flag … activity book',
      'flag + activity book',
      'TB',
      '18',
      'B, D',
      'you receive a free flag … activity book',
      'TB', // empty "Bẫy" cell
      '19',
      'A, D',
      'You can vote as often as you like',
      'no age limit',
      'Khó',
      '4. Độ khó ước tính theo part',
    ]);
    expect(Object.keys(info).sort()).toEqual(['17', '18', '19']);
    expect(info['18'].level).toBe('TB');
    expect(info['19'].level).toBe('Khó');
    expect(info['19'].text).toContain('vote as often');
  });
});

describe('A submission that keeps killing the run (24/12)', () => {
  it('counts the kill against the row that was being graded', () => {
    const gs = load();
    const props = memoryProps();
    gs.PropertiesService = props.service;
    const sp = props.service.getScriptProperties();
    gs.log_ = () => undefined;
    gs.Utilities = { formatDate: () => '13:06 24/12' };
    gs.runStart_('hourly');
    vm.runInContext("RUN_ROW_ID_ = 'sub-1'", gs);
    gs.setRunStep_('chấm AI: Ly — L32 LS — Speaking');
    expect(JSON.parse(sp.getProperty('RUN_ACTIVE_hourly') ?? '{}').row).toBe('sub-1');
    // The run dies; the next run of the same job starts more than 7 minutes later
    const info = JSON.parse(sp.getProperty('RUN_ACTIVE_hourly') ?? '{}');
    info.at = new Date(Date.now() - 8 * 60000).toISOString();
    sp.setProperty('RUN_ACTIVE_hourly', JSON.stringify(info));
    gs.runStart_('hourly');
    expect(gs.rowKills_('sub-1')).toBe(1);
    // After a row finishes, a later death is not blamed on it
    vm.runInContext("RUN_ROW_ID_ = 'sub-1'", gs);
    gs.clearRunRow_();
    expect(JSON.parse(sp.getProperty('RUN_ACTIVE_hourly') ?? '{}').row).toBe('');
  });
});

describe('Speaking with many recordings waits for its own grading run (24/12)', () => {
  it('counts the files of a submission', () => {
    const gs = load();
    const S = vm.runInContext('S', gs);
    const row = (ids: string) => {
      const r: unknown[] = [];
      r[S['File IDs']] = ids;
      return r;
    };
    expect(gs.heavyRow_(row(Array.from({ length: 12 }, (_, i) => 'f' + i).join(',')))).toBe(true);
    expect(gs.heavyRow_(row('a,b,c'))).toBe(false);
    expect(gs.heavyRow_(row(''))).toBe(false);
  });
});

describe('Speaking with many recordings is graded from a Whisper transcript (24/12)', () => {
  it('transcribes each audio file in order and skips other files', () => {
    const gs = load();
    gs.setRunStep_ = () => undefined;
    const files: Record<string, { name: string; mime: string; size: number }> = {
      a: { name: 't1p1.m4a', mime: 'audio/mp4', size: 3e6 },
      b: { name: 'answer sheet.jpg', mime: 'image/jpeg', size: 1e6 },
      c: { name: 't1p2.mp3', mime: 'audio/mpeg', size: 2e6 },
    };
    gs.DriveApp = {
      getFileById: (id: string) => ({
        getName: () => files[id].name,
        getMimeType: () => files[id].mime,
        getSize: () => files[id].size,
        getLastUpdated: () => new Date(0),
        getBlob: () => ({ setName: () => id }),
      }),
    };
    const said: Record<string, string> = { a: 'I live in Hanoi.', c: 'I like football.' };
    gs.whisperBlob_ = (blobId: string) => ({ text: said[blobId] });
    expect(gs.whisperFileTranscript_('a,b,c')).toBe(
      '[Recording 1: t1p1.m4a] I live in Hanoi.\n[Recording 2: t1p2.mp3] I like football.',
    );
    gs.whisperBlob_ = () => null;
    expect(gs.whisperFileTranscript_('a,c')).toBe('');
  });

  it('keeps each file transcript so a long set finishes over several runs, and stops before 6 minutes', () => {
    const store: Record<string, string> = {};
    const gs = load({
      CacheService: {
        getScriptCache: () => ({
          get: (k: string) => (k in store ? store[k] : null),
          put: (k: string, v: string) => (store[k] = v),
        }),
      },
    });
    gs.setRunStep_ = () => undefined;
    gs.DriveApp = {
      getFileById: (id: string) => ({
        getName: () => id + '.m4a',
        getMimeType: () => 'audio/mp4',
        getSize: () => 2e6,
        getLastUpdated: () => new Date(0),
        getBlob: () => ({ setName: () => id }),
      }),
    };
    let left = 300000;
    let calls = 0;
    gs.runLeftMs_ = () => left;
    gs.whisperBlob_ = (id: string) => {
      calls++;
      left -= 120000; // each file takes 2 minutes
      return { text: 'said ' + id };
    };
    expect(() => gs.whisperFileTranscript_('a,b,c')).toThrow(/chép lời tiếp ở lượt sau \(2\/3/);
    expect(calls).toBe(2);
    left = 300000; // next run: only the last file is sent
    expect(gs.whisperFileTranscript_('a,b,c')).toBe(
      '[Recording 1: a.m4a] said a\n[Recording 2: b.m4a] said b\n[Recording 3: c.m4a] said c',
    );
    expect(calls).toBe(3);
    // Groq 429 (giới hạn giây ghi âm mỗi giờ): chờ lượt sau thay vì báo không chép được
    gs.whisperBlob_ = () => {
      vm.runInContext('WHISPER_LIMITED_ = true', gs);
      return null;
    };
    expect(() => gs.whisperFileTranscript_('a,b,d')).toThrow(/Whisper đang giới hạn/);
  });
});

describe('AI grading run every 10 minutes (24/12)', () => {
  it('counts the Speaking / Classroom Writing work still waiting for AI', () => {
    const gs = load();
    const S = gs.__.S;
    const C = vm.runInContext('C', gs);
    const cw = new Array(40).fill('');
    cw[C['Chấm tự động']] = true;
    const row = (skill: string, status: string) => {
      const r = new Array(30).fill('');
      r[S['CourseWork ID']] = 'cw1';
      r[S['Kỹ năng']] = skill;
      r[S['Trạng thái']] = 'Đã nộp';
      r[S['Nộp lúc']] = new Date();
      r[S['Trạng thái chấm']] = status;
      return r;
    };
    const rows = [
      row('Speaking', ''),
      row('Speaking', 'Chờ: Gemini quá tải, sẽ chấm lại lần sau'),
      row('Speaking', 'Đã chấm (AI) — chờ duyệt'),
      row('Listening', ''),
      row('Writing Task 2', ''), // goes to web Writing, which grades it
    ];
    expect(gs.countPendingAi_({ rows }, { cw1: cw }, { writingViaWeb: true })).toBe(2);
  });

  it('does nothing when no AI work waits or after a run that graded nothing', () => {
    const gs = load();
    const props = memoryProps();
    gs.PropertiesService = props.service;
    const sp = props.service.getScriptProperties();
    let runs = 0;
    gs.trackRun_ = () => runs++;
    gs.aiWorkerJob();
    sp.setProperty('AI_PENDING', '3');
    sp.setProperty('AI_WORKER_REST_UNTIL', String(Date.now() + 60000));
    gs.aiWorkerJob();
    expect(runs).toBe(0);
    sp.deleteProperty('AI_WORKER_REST_UNTIL');
    gs.aiWorkerJob();
    expect(runs).toBe(1);
  });

  it('tells a student who sent one file per question how to submit next time', () => {
    const gs = load();
    const S = gs.__.S;
    const r = new Array(30).fill('');
    r[S['Bài tập']] = 'L32 LS';
    r[S['Học sinh']] = 'Ly';
    r[S['Email']] = 'ly@x';
    const m = gs.noticeEmail_(
      r,
      null,
      ['tooManyFiles'],
      { tooManyFiles: ['20'] },
      { teacherName: 'Thầy' },
    );
    expect(m.subject).toBe('Lưu ý cách nộp bài nói: L32 LS');
    expect(m.html).toContain('20 file');
    expect(m.html).toContain('mỗi Part thành 1 file');
  });
});

describe('recordings over 45MB go up to Gemini in parts (24/12)', () => {
  it('reads the Drive file in 16 MiB ranges and sends each part at its offset, finalizing the last', () => {
    const props = memoryProps();
    props.data.GEMINI_API_KEY = 'k';
    const calls: Array<{ url: string; o: Record<string, any> }> = [];
    const size = 59e6;
    const gs = load({
      PropertiesService: props.service,
      ScriptApp: { getOAuthToken: () => 'tok' },
      Utilities: { sleep: () => undefined },
      UrlFetchApp: {
        fetch: (url: string, o: Record<string, any> = {}) => {
          calls.push({ url, o });
          if (url.includes('/upload/v1beta/files'))
            return {
              getHeaders: () => ({ 'X-Goog-Upload-URL': 'https://up/1' }),
              getResponseCode: () => 200,
            };
          if (url.includes('drive/v3'))
            return { getResponseCode: () => 206, getBlob: () => ({ range: o.headers.Range }) };
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({ file: { uri: 'gs://f', state: 'ACTIVE' } }),
          };
        },
      },
    });
    Object.assign(gs, { setRunStep_: () => undefined });
    expect(gs.uploadGeminiFileChunked_('FID', 'audio/mp4', 'Recording (56).m4a', size)).toBe(
      'gs://f',
    );
    const drive = calls.filter((c) => c.url.includes('drive/v3'));
    const ups = calls.filter((c) => c.url === 'https://up/1');
    const C = 16 * 1024 * 1024;
    expect(drive.map((c) => c.o.headers.Range)).toEqual([
      `bytes=0-${C - 1}`,
      `bytes=${C}-${2 * C - 1}`,
      `bytes=${2 * C}-${3 * C - 1}`,
      `bytes=${3 * C}-${size - 1}`,
    ]);
    expect(drive[0].o.headers.Authorization).toBe('Bearer tok');
    expect(ups.map((c) => c.o.headers['X-Goog-Upload-Offset'])).toEqual([
      '0',
      String(C),
      String(2 * C),
      String(3 * C),
    ]);
    expect(ups.map((c) => c.o.headers['X-Goog-Upload-Command'])).toEqual([
      'upload',
      'upload',
      'upload',
      'upload, finalize',
    ]);
    expect(ups[1].o.payload).toEqual({ range: `bytes=${C}-${2 * C - 1}` });
  });
});

describe('Gemini calls stop before the 6-minute limit (24/12, Nhi Trần)', () => {
  it('does not start a new Gemini call when the run is nearly out of time', () => {
    const props = memoryProps();
    props.data.GEMINI_API_KEY = 'k';
    let fetched = 0;
    const gs = load({
      PropertiesService: props.service,
      UrlFetchApp: {
        fetch: () => {
          fetched++;
          return { getResponseCode: () => 200, getContentText: () => '{}' };
        },
      },
    });
    Object.assign(gs, { runLeftMs_: () => 60 * 1000, callBackupAi_: () => undefined });
    expect(() => gs.callGemini_([{ text: 'x' }], {})).toThrow(/sắp hết thời gian/);
    expect(fetched).toBe(0);
    expect(
      vm.runInContext(
        '(() => { try { callGemini_([{ text: "x" }], {}) } catch (e) { return e instanceof TransientError } })()',
        gs,
      ),
    ).toBe(true);
  });
});
