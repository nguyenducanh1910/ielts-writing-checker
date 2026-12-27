// Mock of the class management web app (Code.gs "WEB PORTAL API") for local development and
// Playwright. Same contract: {action, token, payload} -> {ok, data} | {ok: false, error}.
// Like the real one, it asks the Writing back end who the token belongs to (me.get).
import { callApi } from '../apps-script/src/api';
import type { MemoryServices } from '../apps-script/testing/memory';
import { CLASSROOM_VERSION } from '../src/versions';

type Json = Record<string, unknown>;
type Envelope =
  { ok: true; data: unknown } | { ok: false; error: { code: string; message: string } };

const DAY = 86400e3;
const CLASSES = [
  {
    id: 'c232',
    name: 'K232 5.5 TM - BTVN',
    section: 'Tối 2-4-6',
    link: 'https://classroom.google.com/c/c232',
    hasPenaltyFile: true,
  },
  {
    id: 'c230',
    name: 'K230 5.5 TC - BTVN',
    section: 'Tối 3-5-7',
    link: 'https://classroom.google.com/c/c230',
    hasPenaltyFile: true,
  },
];
const NAMES: Record<string, Array<[string, string]>> = {
  c232: [
    ['Nguyen Van An', 'demo.an@example.com'],
    ['Tran Thi Binh', 'demo.binh@example.com'],
    ['Hoàng Quang Vinh', 'vinh@example.com'],
    ['Đỗ Quang Minh', 'minh@example.com'],
    ['Lê Ngọc Ánh', 'anh@example.com'],
    ['Phạm Gia Huy', 'huy@example.com'],
    ['Trần Yến Nhi', 'nhi@example.com'],
    ['Vũ Thành Đạt', 'dat@example.com'],
  ],
  c230: [
    ['Nguyễn Hương Ly', 'ly@example.com'],
    ['Bùi Minh Châu', 'chau@example.com'],
    ['Đặng Khánh Linh', 'linh@example.com'],
    ['Phan Đức Long', 'long@example.com'],
    ['Mai Anh Thư', 'thu@example.com'],
  ],
};

interface Sub {
  id: string;
  className: string;
  title: string;
  skill: string;
  student: string;
  email: string;
  status: string;
  turnedInAt: string;
  dueAt: string;
  score: string;
  band: string;
  summary: string;
  feedbackFile: string;
  gradeStatus: string;
  gradeKind: string;
  gradedAt: string;
  approved: boolean;
  sentAt: string;
  files: string[];
  courseWorkId: string;
  courseId: string;
  assignmentLink: string;
}

interface Cw {
  id: string;
  title: string;
  courseId: string;
  className: string;
  dueAt: string;
  skills: string[];
  link: string;
}

function seed(now: number) {
  let rnd = 7;
  const r = () => (rnd = (rnd * 9301 + 49297) % 233280) / 233280;
  const iso = (t: number) => new Date(t).toISOString();
  const cws: Cw[] = [];
  const subs: Sub[] = [];
  const plan: Array<[string, number, string, string[]]> = [
    ['L21 RW', -9, 'c232', ['Reading (Academic)', 'Writing Task 2']],
    ['L22 LS', -6, 'c232', ['Listening', 'Speaking']],
    ['L23 RW', -2, 'c232', ['Reading (Academic)', 'Writing Task 1']],
    ['L24 LS', 3, 'c232', ['Listening', 'Speaking']],
    ['L17 RW', -5, 'c230', ['Reading (Academic)', 'Writing Task 2']],
    ['L18 LS', -1, 'c230', ['Listening', 'Speaking']],
    ['L19 RW', 4, 'c230', ['Reading (Academic)', 'Writing Task 2']],
  ];
  plan.forEach(([title, dueDays, courseId, skills], wi) => {
    const cls = CLASSES.find((c) => c.id === courseId)!;
    const due = now + dueDays * DAY;
    const cw: Cw = {
      id: `cw${wi + 1}`,
      title,
      courseId,
      className: cls.name,
      dueAt: iso(due),
      skills,
      link: `https://classroom.google.com/c/${courseId}/a/cw${wi + 1}`,
    };
    cws.push(cw);
    NAMES[courseId].forEach(([name, email], si) => {
      const open = dueDays > 0;
      const x = r();
      const status = open
        ? x < 0.45
          ? 'Đã nộp'
          : 'Chưa nộp'
        : x < 0.75
          ? 'Đã nộp'
          : x < 0.88
            ? 'Nộp muộn'
            : 'Chưa nộp';
      const turned =
        status !== 'Chưa nộp'
          ? iso(due - (status === 'Nộp muộn' ? -5 : 20) * 3600e3 + si * 60e3)
          : '';
      skills.forEach((skill) => {
        const s: Sub = {
          id: `${cw.id}-${si}#${skill}`,
          className: cls.name,
          title,
          skill,
          student: name,
          email,
          status,
          turnedInAt: turned,
          dueAt: cw.dueAt,
          score: '',
          band: '',
          summary: '',
          feedbackFile: '',
          gradeStatus: '',
          gradeKind: 'waiting',
          gradedAt: '',
          approved: false,
          sentAt: '',
          files: turned
            ? [`https://drive.google.com/file/d/${cw.id}${si}${skill.length}/view`]
            : [],
          courseWorkId: cw.id,
          courseId,
          assignmentLink: cw.link,
        };
        if (turned) {
          if (/^Reading|^Listening/.test(skill)) {
            const total = skill === 'Listening' ? 20 : 13;
            const c = Math.min(total, Math.round(total * (0.45 + r() * 0.55)));
            s.score = `${c}/${total}`;
            s.gradeStatus = 'Đã chấm';
            s.gradeKind = dueDays < 0 ? 'sent' : 'graded';
            s.sentAt = dueDays < 0 ? iso(due + 3600e3) : '';
          } else if (/^Writing/.test(skill)) {
            const done = dueDays < -4;
            s.gradeStatus = done ? 'Đã chấm trên web' : 'Đã gửi lên web Writing';
            s.gradeKind = done ? 'sent' : 'web';
            s.band = done ? String(5 + Math.round(r() * 3) / 2) : '';
            s.sentAt = done ? iso(due + 2 * DAY) : '';
            s.feedbackFile = `https://example.test/#/admin/score/mock-essay-${si}`;
          } else {
            const b = 5 + Math.round(r() * 4) / 2;
            const kind =
              si === 3 && title === 'L18 LS' ? 'error' : dueDays < -5 ? 'sent' : 'review';
            s.band = kind === 'error' ? '' : String(b);
            s.gradeKind = kind;
            s.gradeStatus =
              kind === 'error'
                ? 'Lỗi — cần kiểm tra tay: File "ghiam.amr" là ghi âm/video nhưng định dạng chưa đọc được. Nhờ HS đổi sang mp3/m4a và nộp lại.'
                : 'Đã chấm (AI) — chờ duyệt';
            s.summary =
              kind === 'error'
                ? ''
                : 'Em trả lời đủ ý, nói khá trôi chảy ở Part 1.\nĐiểm mạnh:\n- Phát âm rõ, ít ngập ngừng\nCần cải thiện:\n- Part 2 còn ngắn, cần thêm ví dụ\n- Lỗi thì quá khứ: "I go there last year" → "I went there last year"';
            s.sentAt = kind === 'sent' ? iso(due + DAY) : '';
            s.feedbackFile = kind === 'error' ? '' : 'https://docs.google.com/document/d/mock/edit';
          }
        }
        subs.push(s);
      });
    });
  });
  return { cws, subs };
}

function itemAnalysis() {
  const keys = [
    'vi',
    'iii',
    'viii',
    'ii',
    'v',
    'TRUE',
    'NOT GIVEN',
    'FALSE',
    'C',
    'A',
    'canals',
    'trade',
    'harbour',
  ];
  const ps = [0.89, 0.94, 0.28, 0.83, 0.61, 0.78, 0.22, 0.61, 0.89, 0.72, 0.5, 0.67, 0.33];
  const ds = [0.33, 0.11, 0.5, 0.11, 0.56, 0.22, -0.11, 0.33, 0.0, 0.33, 0.44, 0.22, 0.56];
  return {
    key: 'cw3|Reading (Academic)',
    courseWorkId: 'cw3',
    className: 'K232 5.5 TM - BTVN',
    title: 'L23 RW',
    part: 'Reading (Academic)',
    updatedAt: new Date(Date.now() - 2 * DAY + 3600e3).toISOString(),
    summary: {
      average: '8.9/13',
      students: 7,
      notDone: '1 HS chưa làm',
      note: 'Chữa kỹ: câu 3, 7 · Xem lại: câu 7',
      distribution: 'Vững: 3 · Đạt: 3 · Cần ôn lại: 1',
      groups: 'Nhóm G/Y: 3 HS mỗi nhóm (lớp < 20 HS: chia đôi)',
    },
    items: keys.map((k, i) => {
      const n = 7,
        right = Math.round(ps[i] * n);
      const p = right / n,
        d = ds[i];
      const flags = [
        p < 0.3 ? 'Chữa kỹ (p < 0.30)' : '',
        d < 0 ? 'Xem lại câu hỏi/đáp án (D < 0)' : '',
      ]
        .filter(Boolean)
        .join('; ');
      return {
        q: String(i + 1),
        key: k,
        n,
        right,
        wrong: n - right,
        p: Math.round(p * 100) / 100,
        pLabel: p >= 0.65 ? 'Dễ' : p >= 0.45 ? 'Trung bình' : 'Khó',
        d,
        dLabel: d >= 0.4 ? 'Rất tốt' : d >= 0.3 ? 'Tốt' : d >= 0.2 ? 'Chấp nhận' : 'Kém',
        expected: `p≈${(0.4 + (i % 5) / 10).toFixed(2)} D≈0.4${i % 3}`,
        common: n - right ? `${['A', 'B', 'iv', 'TRUE'][i % 4]} (${n - right})` : '',
        flags,
      };
    }),
  };
}

function penalty(courseId: string, subs: Sub[]) {
  const cols: Array<{ session: string; week: string; skill: string }> = [];
  const weeks = ['Tuần 2-7/11', 'Tuần 9-14/11'];
  const sess =
    courseId === 'c232'
      ? [
          ['L23', 'R + W'],
          ['L24', 'L + S'],
          ['L25', 'R + W'],
          ['L26', 'L + S'],
        ]
      : [
          ['L18', 'L + S'],
          ['L19', 'R + W'],
          ['L20', 'L + S'],
        ];
  sess.forEach(([s, t], i) => {
    const [a, b] = t === 'R + W' ? ['reading', 'writing'] : ['listening', 'speaking'];
    cols.push(
      { session: s, week: weeks[Math.floor(i / 2)] ?? weeks[1], skill: a },
      { session: s, week: weeks[Math.floor(i / 2)] ?? weeks[1], skill: b },
    );
  });
  const names = NAMES[courseId].map(([n]) => n);
  const rows = names.map((name, ni) => {
    const values = cols.map((_c, ci) =>
      ci >= 4 ? '' : (ni + ci) % 7 === 0 ? 'Missed 10k' : (ni + ci) % 5 === 0 ? 'Late' : 'Done',
    );
    const w: Record<string, number> = {};
    cols.forEach((c, i) => {
      if (values[i] === 'Missed 10k') w[c.week] = (w[c.week] ?? 0) + 10;
    });
    return { name, values, fine: Object.values(w).reduce((s, x) => s + x, 0), weeks: w };
  });
  void subs;
  return { cols, rows };
}

export function createClassroomMock(getSvc: () => MemoryServices) {
  let state = seed(Date.now());
  // 27/12: Listening heard once — one short silent WAV, sent in two parts. The Form counts as submitted
  // when the page is opened again after the audio ended (the "Em đã nộp Form" button).
  const LISTEN_TOKEN = 'abcdef1234567890abcd';
  const wav = (() => {
    const n = 8000; // 1 second, 8 kHz, 8-bit mono
    const b = Buffer.alloc(44 + n, 128);
    b.write('RIFF', 0);
    b.writeUInt32LE(36 + n, 4);
    b.write('WAVEfmt ', 8);
    b.writeUInt32LE(16, 16);
    b.writeUInt16LE(1, 20);
    b.writeUInt16LE(1, 22);
    b.writeUInt32LE(8000, 24);
    b.writeUInt32LE(8000, 28);
    b.writeUInt16LE(1, 32);
    b.writeUInt16LE(8, 34);
    b.write('data', 36);
    b.writeUInt32LE(n, 40);
    return b;
  })();
  const listen = new Map<
    string,
    { i: number; t: number; started: boolean; ended: boolean; unlocked: boolean; seen: number }
  >();
  const listenMock = (action: string, p: Json, email: string) => {
    if (p.token !== LISTEN_TOKEN) fail('not_found', 'Link nghe không đúng.');
    const st = listen.get(email) ?? {
      i: 0,
      t: 0,
      started: false,
      ended: false,
      unlocked: false,
      seen: 0,
    };
    listen.set(email, st);
    if (action === 'me.listen.get') {
      if (st.ended && ++st.seen >= 1) st.unlocked = true;
      const state = {
        i: st.i,
        t: st.t,
        started: st.started,
        ended: st.ended,
        unlocked: st.unlocked,
      };
      return {
        title: 'L30 L',
        className: 'K230',
        dueAt: '',
        form: 'https://docs.google.com/forms/d/e/mock/viewform',
        audio: [{ name: 'Listening Part 1', size: wav.length, mime: 'audio/wav' }],
        state,
      };
    }
    if (action === 'me.listen.chunk') {
      if (st.ended && !st.unlocked) fail('forbidden', 'Em đã nghe xong lượt làm bài.');
      const half = Math.ceil(wav.length / 2);
      const part = Number(p.part) || 0;
      return {
        data: wav.subarray(part * half, (part + 1) * half).toString('base64'),
        size: wav.length,
        parts: 2,
      };
    }
    if (action === 'me.listen.progress') {
      st.started = true;
      const t = Number(p.t) || 0;
      if (t > st.t) st.t = t;
      if (p.ended === true) st.ended = true;
      return { ok: true };
    }
    return fail('bad_request', 'Không có thao tác.');
  };
  // 26/12: blind grading — the oldest Speaking result waiting for review, until the teacher scores it.
  const blindDone = new Set<string>();
  const blindId = () =>
    state.subs
      .filter((s) => s.gradeKind === 'review' && !s.sentAt && s.skill.startsWith('Speaking'))
      .sort((a, b) => (a.turnedInAt || '').localeCompare(b.turnedInAt || ''))
      .find((s) => !blindDone.has(s.id))?.id;
  const assignRows: Json[] = [
    {
      row: 3,
      className: 'K232 5.5 TM - BTVN',
      session: 'L24',
      type: 'Listening + Speaking',
      folder: 'https://drive.google.com/drive/folders/L24',
      dueAt: state.cws[3].dueAt,
      publish: true,
      status: 'Đã giao',
      link: state.cws[3].link,
      detail:
        'Listening: 20 câu, đủ đáp án\nSpeaking: chấm từ file ghi âm — đề: "Speaking cue card.docx"',
    },
    {
      row: 2,
      className: 'K232 5.5 TM - BTVN',
      session: 'L23',
      type: 'Reading + Writing',
      folder: 'https://drive.google.com/drive/folders/L23',
      dueAt: state.cws[2].dueAt,
      publish: true,
      status: 'Đã giao',
      link: state.cws[2].link,
      detail: 'Reading: 13 câu, đủ đáp án\nWriting: Task 1 (có ảnh biểu đồ)',
    },
  ];

  const who = (token: string) => {
    const res = callApi(getSvc(), JSON.stringify({ action: 'me.get', token }));
    if (!res.ok)
      throw Object.assign(new Error('Vui lòng đăng nhập lại.'), { code: 'unauthenticated' });
    const u = res.data as { email: string; role: string; name: string };
    return { email: u.email.toLowerCase(), role: u.role, name: u.name };
  };
  const fail = (code: string, message: string): never => {
    throw Object.assign(new Error(message), { code });
  };
  const counts = (rows: Sub[]) => ({
    review: rows.filter((s) => s.gradeKind === 'review').length,
    approved: rows.filter((s) => s.gradeKind === 'approved').length,
    error: rows.filter((s) => s.gradeKind === 'error').length,
    web: rows.filter((s) => s.gradeKind === 'web').length,
    missing: rows.filter((s) => /Chưa/.test(s.status)).length,
    all: rows.length,
  });
  const findSub = (id: unknown) =>
    state.subs.find((s) => s.id === id) ?? fail('not_found', 'Không tìm thấy bài nộp này.');

  // A class created on Google Classroom that the system does not track yet.
  let newClasses = [
    {
      id: 'c233',
      name: 'K233 6.0 TC - BTVN',
      section: 'Tối 4-6',
      link: 'https://classroom.google.com/c/c233',
      students: 12,
    },
  ];
  const tracked: Array<(typeof CLASSES)[number]> = [];

  const clientErrors: Json[] = [];
  const uploaded: string[] = [];
  const speakPrompts: Array<Record<string, unknown> & { id: string }> = [];
  const health = () => ({
    checkedAt: new Date().toISOString(),
    ok: clientErrors.length === 0,
    problems: clientErrors.length
      ? [`${clientErrors.length} lỗi hiển thị trên trang web trong 24 giờ qua.`]
      : [],
    notes: [],
    versions: { site: null, writing: 'dev', classroom: CLASSROOM_VERSION },
  });
  const publicActions: Record<string, (p: Json) => unknown> = {
    'system.version': () => ({ version: CLASSROOM_VERSION }),
    'client.error': (p) => {
      clientErrors.push(p);
      return { logged: true };
    },
  };

  const teacher: Record<string, (p: Json) => unknown> = {
    'system.health': () => health(),
    'writing.scoresNow': () => ({ message: 'Không có điểm mới.' }),
    'sync.now': (p) => ({
      message: p.courseWorkId
        ? 'Cập nhật nhanh 2 lớp, 3 bài tập, 40 lượt nộp (0 mới). Chấm: 2 bài R/L, 0 lượt AI'
        : 'Cập nhật nhanh 2 lớp, 3 bài tập, 40 lượt nộp (0 mới).',
    }),
    'student.list': () => ({
      classes: [
        ...CLASSES.map((c) => ({ name: c.name, active: true, students: NAMES[c.id].length })),
        { name: 'IELTS 9 (cũ)', active: false, students: 1 },
      ],
      students: [
        ...CLASSES.flatMap((c) =>
          NAMES[c.id].map(([name, email], i) => ({
            email,
            name,
            className: c.name,
            done: 3,
            total: 4,
            incomplete: i === 0 ? 1 : 0,
            missing: 1,
            lastBand: 6,
            lastSkill: 'Speaking',
          })),
        ),
        {
          email: 'old@example.com',
          name: 'Học Sinh Cũ',
          className: 'IELTS 9 (cũ)',
          done: 1,
          total: 1,
        },
      ],
    }),
    'student.progress': (p) => progress(String(p.email ?? ''), false),
    'class.refresh': () => ({ added: [], newClasses }),
    'class.ignore': (p) => {
      newClasses = newClasses.filter((c) => c.id !== p.courseId);
      return { ignored: true };
    },
    'class.track': (p) => {
      const c =
        newClasses.find((x) => x.id === p.courseId) ?? fail('not_found', 'Không tìm thấy lớp này.');
      const n = Number(p.startLesson);
      if (p.createPenalty && !(Number.isInteger(n) && n >= 1 && n <= 300))
        fail('bad_request', 'Buổi bắt đầu phải là số từ 1 đến 300.');
      newClasses = newClasses.filter((x) => x !== c);
      tracked.push({
        id: c.id,
        name: c.name,
        section: c.section,
        link: c.link,
        hasPenaltyFile: !!p.createPenalty,
      });
      const lines = [`Đã bắt đầu theo dõi "${c.name}".`];
      if (p.createPenalty)
        lines.push(
          `Đã tạo file phạt "Check BTVN - K233 TC" (${c.students} HS, buổi: L${n} ${p.startType === 'LS' ? 'L + S' : 'R + W'}, …)`,
        );
      if (p.addToWriting)
        lines.push(`Web Writing: đã tạo lớp "K233 6.0 TC", xếp ${c.students} HS vào lớp`);
      return {
        message: lines.join('\n'),
        penaltyLink: p.createPenalty
          ? 'https://docs.google.com/spreadsheets/d/new-penalty/edit'
          : '',
      };
    },
    overview: () => {
      const now = Date.now();
      return {
        health: health(),
        runtime: {
          usedMin: 23,
          limitMin: 90,
          warnMin: 70,
          lastBackup: new Date(now - 2 * 86400e3).toISOString(),
        },
        version: CLASSROOM_VERSION,
        teacherName: 'Thầy Đức Anh',
        sheetUrl: 'https://docs.google.com/spreadsheets/d/mock/edit',
        classes: [
          ...CLASSES.map((c) => ({ ...c, students: NAMES[c.id].length })),
          ...tracked.map((c) => ({ ...c, students: 12 })),
        ],
        newClasses,
        aiDownSince: '',
        ai: {
          callsToday: 12,
          downSince: '',
          lastProblem: null,
          waiting: 0,
          stale: 0,
          waitingItems: [],
          accuracy: {
            days: 60,
            speaking: {
              n: 24,
              bias: 0.31,
              within: 79,
              exact: 46,
              higher: 10,
              lower: 3,
              auto: 2,
              gaps: [
                { student: 'Hoàng Quang Vinh', title: 'L24 LS', ai: 6, final: 5, at: '05/12' },
              ],
            },
          },
        },
        templates: CLASSES.filter((c) => c.hasPenaltyFile).map((c) => ({ id: c.id, name: c.name })),
        todoItems: {
          manual: state.subs
            .filter((s) => /^Lỗi/.test(s.gradeStatus))
            .map((s) => ({
              id: s.id,
              student: s.student,
              title: s.title,
              className: s.className,
              skill: s.skill,
              status: s.gradeStatus,
            })),
          formPending: [],
        },
        todo: {
          review: counts(state.subs).review,
          reviewSpeaking: state.subs.filter(
            (s) => s.gradeKind === 'review' && !/^Writing/.test(s.skill),
          ).length,
          reviewWriting: state.subs.filter(
            (s) => s.gradeKind === 'review' && /^Writing/.test(s.skill),
          ).length,
          approved: counts(state.subs).approved,
          error: counts(state.subs).error,
          web: counts(state.subs).web,
        },
        assignments: state.cws
          .filter(
            (w) => Date.parse(w.dueAt) > now - 7 * DAY && Date.parse(w.dueAt) < now + 14 * DAY,
          )
          .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
          .map((w) => {
            const mine = state.subs.filter(
              (s) => s.courseWorkId === w.id && s.skill === w.skills[0],
            );
            return {
              id: w.id,
              title: w.title,
              className: w.className,
              courseId: w.courseId,
              dueAt: w.dueAt,
              total: mine.length,
              onTime: mine.filter((s) => s.status === 'Đã nộp').length,
              late: mine.filter((s) => s.status === 'Nộp muộn').length,
              missing: mine.filter((s) => s.status === 'Chưa nộp').length,
              missingNames: mine.filter((s) => s.status === 'Chưa nộp').map((s) => s.student),
              link: w.link,
              skills: w.skills,
            };
          }),
        log: [
          {
            at: new Date(now - 40 * 60e3).toISOString(),
            event: 'Chạy tự động',
            detail: 'Đồng bộ 7 bài, 54 bài nộp | Chấm 6 bài | File phạt: điền 12 ô',
          },
          {
            at: new Date(now - 5 * 3600e3).toISOString(),
            event: 'Báo cáo',
            detail: 'Đã gửi báo cáo tới thầy',
          },
          {
            at: new Date(now - 26 * 3600e3).toISOString(),
            event: 'Nhắc nhở',
            detail: 'Đã gửi nhắc nhở cho 4 học sinh.',
          },
        ],
      };
    },
    'submissions.list': (p) => {
      let rows = state.subs.slice();
      if (p.courseId) rows = rows.filter((s) => s.courseId === p.courseId);
      if (p.courseWorkId) rows = rows.filter((s) => s.courseWorkId === p.courseWorkId);
      if (p.skill) rows = rows.filter((s) => s.skill.startsWith(String(p.skill)));
      if (p.q)
        rows = rows.filter((s) =>
          `${s.student} ${s.email} ${s.title}`.toLowerCase().includes(String(p.q).toLowerCase()),
        );
      const c = counts(rows);
      const view = ['review', 'approved', 'error', 'web', 'missing', 'all'].includes(String(p.view))
        ? String(p.view)
        : 'review';
      const pick: Record<string, (s: Sub) => boolean> = {
        review: (s) => s.gradeKind === 'review',
        approved: (s) => s.gradeKind === 'approved',
        error: (s) => s.gradeKind === 'error',
        web: (s) => s.gradeKind === 'web',
        missing: (s) => /Chưa/.test(s.status),
        all: () => true,
      };
      rows = rows
        .filter(pick[view])
        .sort((a, b) => (b.turnedInAt || b.dueAt).localeCompare(a.turnedInAt || a.dueAt));
      const blind = blindDone.size ? [...blindDone][0] : blindId();
      rows = rows.map((s) =>
        s.id === blind && !blindDone.has(s.id) ? { ...s, blind: true, confident: false } : s,
      );
      return {
        blind: { total: 1, done: blindDone.size ? 1 : 0 },
        view,
        counts: c,
        total: rows.length,
        rows: rows.slice(0, 300),
        classes: CLASSES.map((x) => ({ id: x.id, name: x.name })),
        assignments: state.cws
          .filter((w) => !p.courseId || w.courseId === p.courseId)
          .map((w) => ({ id: w.id, title: w.title, className: w.className })),
      };
    },
    'submissions.files': (p) => {
      const s = findSub(p.id);
      return {
        files: s.files.map((url, i) => ({
          id: `f${i}`,
          url,
          size: /Speaking/.test(s.skill) ? 2_400_000 : 48_000,
          name: /Speaking/.test(s.skill)
            ? s.gradeKind === 'error'
              ? 'ghiam.amr'
              : `${s.student} - Speaking.m4a`
            : `${s.student} - ${s.skill}.docx`,
          mime: /Speaking/.test(s.skill) ? 'audio/mp4' : 'application/vnd.google-apps.document',
          kind: /Speaking/.test(s.skill) ? 'audio' : 'doc',
        })),
      };
    },
    'submissions.update': (p) => {
      const s = findSub(p.id);
      if (s.sentAt) fail('bad_request', 'Bài này đã gửi kết quả cho học sinh, không sửa được nữa.');
      if (p.band !== undefined) {
        const b = String(p.band).trim();
        if (b && !(Number(b) >= 0 && Number(b) <= 9 && Number(b) * 2 === Math.round(Number(b) * 2)))
          fail('bad_request', 'Band phải từ 0 đến 9, bước 0.5.');
        s.band = b;
      }
      if (p.summary !== undefined) s.summary = String(p.summary);
      if (p.approve !== undefined) {
        s.approved = p.approve === true;
        s.gradeKind = s.approved ? 'approved' : 'review';
      }
      let message = 'Đã lưu.';
      if (p.approve === true && p.sendNow === true) {
        s.sentAt = new Date().toISOString();
        s.gradeKind = 'sent';
        message = 'Đã gửi 1 nhận xét.';
      }
      return { message, row: s };
    },
    'submissions.feedback': (p) => {
      const s = findSub(p.id);
      if (!/^https:\/\/docs/.test(s.feedbackFile))
        fail('not_found', 'Bài này chưa có file nhận xét.');
      return {
        text: `NHẬN XÉT SPEAKING – ${s.student}\nOverall band: ${s.band}\n\nFC 6.0 · LR 5.5 · GRA 5.5 · P 6.0\n\nYour response (transcript)\nI usually recycle plastic bottles at home…`,
      };
    },
    'submissions.download': (p) => {
      const s = findSub(p.id);
      if (!/^https:\/\/docs/.test(s.feedbackFile))
        fail('not_found', 'Bài này chưa có file nhận xét.');
      const docx = p.format === 'docx';
      return {
        name: `Nhan xet ${s.title} - ${s.skill} - ${s.student}.${docx ? 'docx' : 'pdf'}`
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/đ/g, 'd')
          .replace(/Đ/g, 'D'),
        mime: docx
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'application/pdf',
        data: Buffer.from(docx ? 'PK fake docx' : '%PDF-1.4 fake').toString('base64'),
      };
    },
    'blind.save': (p) => {
      const s = findSub(p.id);
      const band = Number(p.band);
      if (!(band >= 0 && band <= 9) || Math.round(band * 2) !== band * 2)
        fail('bad_request', 'Band từ 0 đến 9, bước 0.5.');
      blindDone.add(s.id);
      return { ai: Number(s.band), band, message: `Đã lưu. AI chấm ${s.band}.` };
    },
    'submissions.approveMany': (p) => {
      const ids = Array.isArray(p.ids) ? p.ids.map(String) : [];
      if (!ids.length) fail('bad_request', 'Chưa chọn bài nào.');
      let n = 0;
      state.subs.forEach((s) => {
        if (!ids.includes(s.id) || s.gradeKind !== 'review' || s.sentAt) return;
        s.approved = true;
        s.gradeKind = p.sendNow === true ? 'sent' : 'approved';
        if (p.sendNow === true) s.sentAt = new Date().toISOString();
        n++;
      });
      return {
        message: `Đã duyệt ${n} bài.${p.sendNow === true ? ` Đã gửi ${n} nhận xét.` : ''}`,
        approved: n,
        skipped: ids.length - n,
      };
    },
    'submissions.regrade': (p) => {
      const s = findSub(p.id);
      s.gradeKind = 'waiting';
      s.gradeStatus = 'Chờ chấm';
      return {
        message: 'Hệ thống sẽ chấm lại bài này ở lần chạy tự động kế tiếp (trong vòng 1 giờ).',
      };
    },
    'submissions.sendApproved': () => {
      const list = state.subs.filter((s) => s.gradeKind === 'approved');
      list.forEach((s) => {
        s.gradeKind = 'sent';
        s.sentAt = new Date().toISOString();
      });
      return {
        message: list.length ? `Đã gửi ${list.length} nhận xét.` : 'Không có nhận xét nào chờ gửi.',
      };
    },
    'assign.options': () => ({
      classes: CLASSES.map((c) => ({ id: c.id, name: c.name })),
      types: [
        'Reading + Writing',
        'Listening + Speaking',
        'Reading',
        'Listening',
        'Writing',
        'Speaking',
      ],
      listeningTypes: ['Listening + Speaking', 'Listening'],
      timeZone: 'Asia/Ho_Chi_Minh',
    }),
    'assign.list': () => ({ rows: assignRows }),
    'assign.check': (p) => {
      if (!/drive\.google\.com/.test(String(p.folder)))
        fail('bad_request', 'Không mở được thư mục Drive (link sai hoặc không có quyền)');
      const listening = !String(p.type).startsWith('Reading');
      const missingAudio = listening && !uploaded.includes(String(p.folder));
      const questions = Array.from({ length: 8 }, (_, i) => ({
        n: i + 1,
        type: i < 6 ? 'text' : 'choice',
        options: i < 6 ? [] : ['A', 'B', 'C', 'D', 'E'],
        key: [
          'supermarkets',
          'colour (chấp nhận: color)',
          'glue',
          'flakes',
          '70',
          'local farmers',
          'B',
          'D',
        ][i],
        explained: i < 2 || i > 5,
        level: i === 5 ? 'Khó' : 'Trung bình',
        err: 'Mắc bẫy distractor',
      }));
      return {
        summary: String(p.type).startsWith('Reading')
          ? 'Reading: 13 câu, đủ đáp án (1–5 Headings; 6–8 TRUE/FALSE/NOT GIVEN; 9–10 MCQ; 11–13 Completion)\nWriting: Task 2'
          : 'Listening: 8 câu, đủ đáp án\nSpeaking: chấm từ file ghi âm',
        warnings: missingAudio ? ['Listening: chưa có file nghe (mp3) trong thư mục'] : [],
        preview: {
          parts: [
            {
              name: listening ? 'Listening' : 'Reading',
              total: 8,
              groups: [
                { a: 1, b: 6, label: 'Điền NO MORE THAN TWO WORDS AND/OR A NUMBER', pair: false },
                { a: 7, b: 8, label: 'Chọn 2 chữ cái A–E (thứ tự bất kỳ)', pair: true },
              ],
              questions,
              scale: ['7–8: Vững', '5–6: Đạt', '0–4: Cần ôn lại'],
            },
          ],
          attachments: [
            { name: `${listening ? 'Listening' : 'Reading'}.docx`, mode: 'Xem (tự chuyển PDF)' },
          ],
          writing: listening ? '' : 'Task 2: Opinion',
          speaking: listening ? 'Có đề Speaking cho AI' : '',
          missingAudio,
        },
      };
    },
    'speakprompts.list': () => ({ rows: [...speakPrompts].reverse() }),
    'speakprompts.save': (p) => {
      const part = String(p.part);
      const qs =
        part === 'Part 2'
          ? [String(p.text).trim()]
          : String(p.text)
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean);
      qs.forEach((q, i) =>
        speakPrompts.push({
          id: `Q${speakPrompts.length}${i}`,
          className: String(p.className),
          part,
          question: q,
          from: new Date().toISOString(),
          to: '',
          source: 'Thầy tự ra đề',
          active: true,
        }),
      );
      return { added: qs.length };
    },
    'speakprompts.delete': (p) => {
      const i = speakPrompts.findIndex((q) => q.id === p.id);
      if (i >= 0) speakPrompts.splice(i, 1);
      return { deleted: i >= 0 ? 1 : 0 };
    },
    'usage.ping': () => ({ ok: true }),
    'assign.upload': (p) => {
      if (!/^audio\//.test(String(p.mime))) fail('bad_request', 'Chỉ tải được file âm thanh.');
      uploaded.push(String(p.folder));
      return {
        name: `Listening - ${String(p.name)}`,
        size: 1000,
        url: 'https://drive.google.com/file/d/up/view',
      };
    },
    'assign.create': (p) => {
      const row = {
        row: assignRows.length + 2,
        className: p.className,
        session: p.session,
        type: p.type,
        folder: p.folder,
        dueAt: new Date(String(p.dueAt)).toISOString(),
        publish: p.publish,
        status: p.publish ? 'Đã giao' : 'Đã giao (bản nháp — vào Classroom bấm Giao)',
        link: 'https://classroom.google.com/c/mock/a/new',
        detail: 'Reading: 13 câu, đủ đáp án',
      };
      assignRows.unshift(row);
      return { ok: true, status: row.status, link: row.link, summary: row.detail };
    },
    'results.items': () => {
      const sel = itemAnalysis();
      return {
        list: [
          {
            key: sel.key,
            className: sel.className,
            title: sel.title,
            part: sel.part,
            updatedAt: sel.updatedAt,
          },
          {
            key: 'cw2|Listening',
            className: sel.className,
            title: 'L22 LS',
            part: 'Listening',
            updatedAt: sel.updatedAt,
          },
        ],
        selected: sel,
      };
    },
    'results.scores': (p) => {
      const courseId = String(p.courseId || 'c232');
      const cws = state.cws.filter((w) => w.courseId === courseId);
      return {
        courseId,
        classes: CLASSES.map((c) => ({ id: c.id, name: c.name })),
        assignments: cws.map((w) => ({ id: w.id, title: w.title, dueAt: w.dueAt })),
        students: NAMES[courseId].map(([name, email]) => ({
          email,
          name,
          cells: Object.fromEntries(
            cws.map((w) => [
              w.id,
              state.subs
                .filter((s) => s.courseWorkId === w.id && s.email === email)
                .map((s) => ({
                  skill: s.skill,
                  status: s.status,
                  score: s.score,
                  band: s.band,
                  gradeKind: s.gradeKind,
                  id: s.id,
                })),
            ]),
          ),
        })),
      };
    },
    'penalty.class': (p) => {
      const courseId = String(p.courseId || 'c232');
      const { cols, rows } = penalty(courseId, state.subs);
      return {
        classes: CLASSES.map((c) => ({ id: c.id, name: c.name })),
        courseId,
        tab: 'Extra homework T11',
        tabs: ['Extra homework T10', 'Extra homework T11'],
        url: 'https://docs.google.com/spreadsheets/d/pen/edit',
        columns: cols,
        rows: rows.sort((a, b) => b.fine - a.fine),
        total: rows.reduce((s, r) => s + r.fine, 0),
        fineUnit: 10,
      };
    },
  };

  const progress = (email: string, sentOnly: boolean) => {
    const mine = state.subs.filter((s) => s.email === email && (!sentOnly || s.sentAt));
    if (!mine.length) return { matched: false, email };
    const bandOf = (s: Sub) => {
      if (s.band) return Number(s.band);
      const m = /^(\d+)\/(\d+)$/.exec(s.score);
      return m ? Math.round((4 + (Number(m[1]) / Number(m[2])) * 4.5) * 2) / 2 : null;
    };
    const points = mine
      .filter((s) => bandOf(s) !== null)
      .map((s) => ({
        at: s.dueAt,
        title: s.title,
        skill: s.skill.replace(/ .*$/, ''),
        band: bandOf(s)!,
        score: s.score,
      }))
      .sort((a, b) => a.at.localeCompare(b.at));
    const bySkill: Record<string, unknown> = {};
    ['Reading', 'Listening', 'Writing', 'Speaking'].forEach((sk) => {
      const xs = points.filter((p) => p.skill === sk);
      if (!xs.length) return;
      bySkill[sk] = {
        count: xs.length,
        latest: xs[xs.length - 1].band,
        average: Math.round((xs.reduce((a, p) => a + p.band, 0) / xs.length) * 10) / 10,
        change: xs[xs.length - 1].band - xs[0].band,
      };
    });
    const rl = mine.filter((s) => /^(Reading|Listening)/.test(s.skill) && s.score);
    const review = rl.flatMap((s) => [
      {
        courseWorkId: s.courseWorkId,
        title: s.title,
        skill: s.skill.replace(/ .*$/, ''),
        q: 3,
        given: 'glu',
        key: 'glue (chấp nhận: the glue)',
        err: 'Sai chính tả',
        explanation: 'Giải thích: “…it also removes the glue that holds the labels on.”',
        at: s.dueAt,
      },
      {
        courseWorkId: s.courseWorkId,
        title: s.title,
        skill: s.skill.replace(/ .*$/, ''),
        q: 7,
        given: '',
        key: 'B',
        err: 'Không theo dõi việc đổi ý',
        explanation: 'Cặp câu 7–8: đáp án B, D (thứ tự bất kỳ)',
        at: s.dueAt,
      },
    ]);
    return {
      matched: true,
      email,
      name: mine[0].student,
      className: mine[0].className,
      points,
      bySkill,
      errors: rl.length
        ? [
            { label: 'Không theo dõi việc đổi ý', count: rl.length },
            { label: 'Sai chính tả', count: Math.max(1, rl.length - 1) },
          ]
        : [],
      history: sentOnly
        ? undefined
        : [
            ...mine.map((s) => ({
              id: s.id,
              origin: 'classroom',
              className: s.className,
              title: s.title,
              skill: s.skill,
              state: s.turnedInAt ? 'ontime' : 'missing',
              turnedInAt: s.turnedInAt,
              dueAt: s.dueAt,
              score: s.score,
              band: s.band,
              blind: false,
              summary: s.summary,
              feedbackFile: s.feedbackFile,
              gradeStatus: s.gradeStatus,
              sentAt: s.sentAt,
              files: s.files,
              assignmentLink: '',
            })),
            {
              id: 'web1',
              origin: 'web',
              originLabel: 'Bài thầy tải lên web',
              className: 'Web Writing',
              title: 'Writing Final',
              skill: 'Writing Task 2',
              state: 'ontime',
              turnedInAt: '2026-12-21',
              dueAt: '',
              score: 'TR 6 · CC 6 · LR 6 · GRA 5.5',
              band: '6',
              blind: false,
              summary: 'Bài viết rõ ý.',
              feedbackFile: 'https://example.com/#/admin/score/web1',
              gradeStatus: 'Đã chấm trên web Writing',
              sentAt: '',
              files: [],
              assignmentLink: '',
            },
          ],
      webError: '',
      wrongTotal: review.length,
      answered: rl.length * 10,
      review,
    };
  };

  const student = (email: string) => {
    const mine = state.subs.filter((s) => s.email === email);
    if (!mine.length) return { matched: false, email };
    const now = Date.now();
    const byCw = new Map<string, Sub[]>();
    mine.forEach((s) => byCw.set(s.courseWorkId, [...(byCw.get(s.courseWorkId) ?? []), s]));
    const assignments = [...byCw.values()]
      .map((rows) => {
        const r0 = rows[0];
        return {
          id: r0.courseWorkId,
          title: r0.title,
          className: r0.className,
          dueAt: r0.dueAt,
          status: r0.status,
          turnedInAt: r0.turnedInAt,
          link: r0.assignmentLink,
          overdue: Date.parse(r0.dueAt) < now && /Chưa/.test(r0.status),
          parts: rows.map((s) => ({
            skill: s.skill,
            state: s.sentAt ? 'sent' : s.turnedInAt ? 'grading' : 'todo',
            score: s.sentAt ? s.score : '',
            band: s.sentAt ? s.band : '',
            summary: s.sentAt ? s.summary : '',
            sentAt: s.sentAt,
            feedbackFile: s.sentAt && /^https:\/\/docs/.test(s.feedbackFile) ? s.feedbackFile : '',
            essayId: (/#\/admin\/score\/([\w-]+)/.exec(s.feedbackFile) ?? [])[1] ?? '',
          })),
        };
      })
      .sort((a, b) => b.dueAt.localeCompare(a.dueAt));
    const bands: Record<string, number[]> = {
      Reading: [],
      Listening: [],
      Writing: [],
      Speaking: [],
    };
    assignments.forEach((a) =>
      a.parts.forEach((pt) => {
        const k = Object.keys(bands).find((x) => pt.skill.startsWith(x));
        if (k && pt.band) bands[k].push(Number(pt.band));
      }),
    );
    const past = assignments.filter((a) => Date.parse(a.dueAt) < now);
    const cls = CLASSES.find((c) => c.name === mine[0].className)!;
    const pen = penalty(cls.id, state.subs);
    const me = pen.rows.find((r) => r.name === mine[0].student)!;
    return {
      matched: true,
      email,
      name: mine[0].student,
      classes: [cls.name],
      stats: {
        assignments: assignments.length,
        pastDue: past.length,
        submitted: past.filter((a) => a.turnedInAt).length,
        pending: assignments.filter((a) => !a.turnedInAt && !a.overdue).length,
        overdue: assignments.filter((a) => a.overdue).length,
        bands: Object.fromEntries(
          Object.entries(bands).map(([k, v]) => [
            k,
            v.length ? Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 10) / 10 : null,
          ]),
        ),
      },
      assignments,
      penalty: [
        {
          className: cls.name,
          tab: 'Extra homework T11',
          fine: me.fine,
          weeks: me.weeks,
          items: pen.cols.map((c, i) => ({ ...c, value: me.values[i] })).filter((x) => x.value),
        },
      ],
    };
  };

  return {
    reset() {
      state = seed(Date.now());
      blindDone.clear();
      listen.clear();
      clientErrors.length = 0;
      uploaded.length = 0;
    },
    clientErrors,
    handle(raw: string): Envelope {
      try {
        let body: Json;
        try {
          body = JSON.parse(raw) as Json;
        } catch {
          return fail('bad_request', 'Yêu cầu không hợp lệ.');
        }
        const action = String(body.action ?? '');
        const payload = (body.payload ?? {}) as Json;
        if (publicActions[action]) return { ok: true, data: publicActions[action](payload) };
        if (!teacher[action] && !action.startsWith('me.'))
          fail('bad_request', `Không có thao tác "${action}".`);
        const user = who(String(body.token ?? ''));
        if (action === 'me.classroom') return { ok: true, data: student(user.email) };
        if (action === 'me.progress') return { ok: true, data: progress(user.email, true) };
        if (action === 'me.practice') return { ok: true, data: practiceMock(user.email) };
        if (action.startsWith('me.listen.'))
          return { ok: true, data: listenMock(action, payload, user.email) };
        if (action === 'me.dictation.check')
          return {
            ok: true,
            data: {
              words: [
                { word: 'The', ok: true },
                { word: 'museum', ok: true },
                { word: 'opens', ok: false },
              ],
              right: 2,
              total: 3,
              percent: 67,
            },
          };
        if (action.startsWith('me.')) fail('bad_request', `Không có thao tác "${action}".`);
        if (user.role !== 'admin') fail('forbidden', 'Chỉ giáo viên được dùng mục này.');
        return { ok: true, data: teacher[action](payload) };
      } catch (err) {
        const e = err as Error & { code?: string };
        return { ok: false, error: { code: e.code ?? 'server_error', message: e.message } };
      }
    },
  };
}

/** "Luyện thêm" of a demo student (mock). */
function practiceMock(email: string) {
  return {
    matched: true,
    email,
    name: 'Demo An',
    week: '2026-51',
    weakest: 'Reading',
    errors: [{ label: 'Paraphrase', count: 3 }],
    redo: [
      {
        title: 'L28 Reading',
        skill: 'Reading',
        q: 5,
        question: 'Which shop opened first?',
        given: 'A',
        key: 'C',
        err: 'Paraphrase',
        explanation:
          'B2 – Keywords: opened first\nBẫy: đáp án A nói về năm mở rộng, không phải năm mở cửa.',
      },
    ],
    speaking: [
      { part: 'Part 1', topic: 'Hometown', question: 'Where is your hometown?' },
      {
        part: 'Part 2',
        topic: 'A trip you enjoyed',
        question: 'where you went / who with / why you enjoyed it',
      },
    ],
    dictation: [{ id: 'd1', topic: 'Museum opening hours', band: '5.0', words: 3 }],
    speakingLeft: 5,
    speakingPerDay: 5,
  };
}
