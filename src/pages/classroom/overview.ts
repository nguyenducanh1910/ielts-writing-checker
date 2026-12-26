// Lớp học › Tổng quan: what needs the teacher today, assignments around now, classes, recent activity.
import { api } from '../../api';
import { classroom } from '../../classroomApi';
import { type Child, h, replace } from '../../dom';
import { async, busy, empty, errorBox, link, notice } from '../../ui/components';
import { newClassesSection, refreshClassesButton } from './newClasses';
import type { QueueItem, QueueResponse } from '../admin/types';
import type { SourceCalibration } from '../../../shared/stats';
import type { AiAccuracy, AiStatus, Health, Overview, OverviewAssignment, TodoItem } from './types';
import { dueText, externalLink, pageHeader, progress, statTile, viDateTime } from './ui';

/** A timed assignment created on the Writing site (Công cụ Writing › Assignments). */
export interface WebAssignment {
  id: string;
  title: string;
  taskType: string;
  opensAt: string;
  closesAt: string;
  timeLimitMinutes: number | null;
  students: number;
  /** Classes the assignment was given to (names), when known. */
  classes?: string[];
  counts: Record<string, number>;
}

async function load() {
  const [ov, queue, web, cal] = await Promise.all([
    classroom<Overview>('overview'),
    api<QueueResponse>('admin.queue', {}).catch(() => null),
    api<WebAssignment[]>('admin.assignments.list').catch(() => [] as WebAssignment[]),
    api<{ sources: SourceCalibration[] }>('admin.calibration', {}).catch(() => null),
  ]);
  const waiting = queue ? queue.items.filter((x) => !x.scoredAt) : null;
  return { ov, writing: waiting, aiStuck: queue?.aiStuck ?? null, web, writingCal: geminiWriting(cal) };
}

const WEB_TASK: Record<string, string> = {
  task1_academic: 'Task 1 Academic',
  task1_general: 'Task 1 General',
  task2: 'Task 2',
};

/** Card for a timed Writing assignment from the Writing site, in the same shape as a Classroom one. */
export function webAssignmentCard(a: WebAssignment): HTMLElement {
  const n = (k: string) => a.counts[k] ?? 0;
  const done = n('submitted');
  const late = n('over_time');
  const missed = n('missed');
  const doing = n('in_progress');
  const notStarted = Math.max(0, a.students - done - late - missed - doing);
  const now = Date.now();
  const notOpen = Date.parse(a.opensAt) > now;
  const past = Date.parse(a.closesAt) < now;
  const task = WEB_TASK[a.taskType] ?? a.taskType;
  return h(
    'article',
    { class: 'cl-assign', 'data-testid': 'web-assignment' },
    h(
      'div',
      { class: 'cl-assign-head' },
      h(
        'div',
        null,
        h('h3', null, a.title),
        h(
          'p',
          { class: 'cl-muted' },
          `${a.classes?.length ? `${a.classes.join(', ')} · ` : ''}Web Writing · ${task}` +
            `${a.timeLimitMinutes ? ` · ${a.timeLimitMinutes} phút` : ''} · ` +
            (notOpen ? `mở ${viDateTime(a.opensAt)}` : `đóng ${viDateTime(a.closesAt)}`),
        ),
      ),
      h(
        'span',
        { class: `cl-due ${past ? 'cl-due-past' : 'cl-due-open'}` },
        notOpen ? 'Chưa mở' : dueText(a.closesAt),
      ),
    ),
    progress(
      [
        { value: done, tone: 'ok' },
        { value: late, tone: 'warn' },
      ],
      a.students,
      `${done + late}/${a.students} đã nộp`,
    ),
    h(
      'p',
      { class: 'cl-counts' },
      h('b', { class: 'cl-ok' }, String(done)),
      ' đã nộp · ',
      late ? [h('b', { class: 'cl-warn' }, String(late)), ' quá giờ · '] : null,
      doing ? [h('b', null, String(doing)), ' đang làm · '] : null,
      h('b', { class: notStarted ? 'cl-warn' : 'cl-muted' }, String(notStarted)),
      ' chưa làm',
      missed ? [' · ', h('b', { class: 'cl-danger' }, String(missed)), ' bỏ lỡ'] : null,
    ),
    h(
      'p',
      { class: 'cl-links' },
      link(`/admin/assignments/${encodeURIComponent(a.id)}`, 'Xem từng học viên'),
    ),
  );
}

/** Classroom and Writing-site assignments in one list, ordered by deadline. */
function mergedCards(
  cls: OverviewAssignment[],
  web: WebAssignment[],
  newestFirst: boolean,
): HTMLElement[] {
  const items = [
    ...cls.map((a) => ({ due: Date.parse(a.dueAt), node: () => assignmentCard(a) })),
    ...web.map((a) => ({ due: Date.parse(a.closesAt), node: () => webAssignmentCard(a) })),
  ].sort((x, y) => (newestFirst ? y.due - x.due : x.due - y.due));
  return items.map((x) => x.node());
}

function assignmentCard(a: OverviewAssignment): HTMLElement {
  const submitted = a.onTime + a.late;
  const past = Date.parse(a.dueAt) < Date.now();
  const missingBox = a.missingNames.length
    ? h(
        'details',
        { class: 'cl-missing' },
        h('summary', null, `${a.missingNames.length} HS chưa nộp`),
        h('p', null, a.missingNames.join(', ')),
      )
    : h('p', { class: 'cl-muted' }, 'Tất cả đã nộp.');
  return h(
    'article',
    { class: 'cl-assign' },
    h(
      'div',
      { class: 'cl-assign-head' },
      h(
        'div',
        null,
        h('h3', null, a.title),
        h('p', { class: 'cl-muted' }, `${a.className} · hạn ${viDateTime(a.dueAt)}`),
      ),
      h('span', { class: `cl-due ${past ? 'cl-due-past' : 'cl-due-open'}` }, dueText(a.dueAt)),
    ),
    progress(
      [
        { value: a.onTime, tone: 'ok' },
        { value: a.late, tone: 'warn' },
      ],
      a.total,
      `${submitted}/${a.total} đã nộp`,
    ),
    h(
      'p',
      { class: 'cl-counts' },
      h('b', { class: 'cl-ok' }, String(a.onTime)),
      ' đúng hạn · ',
      h('b', { class: 'cl-warn' }, String(a.late)),
      ' muộn · ',
      h('b', { class: a.missing ? 'cl-danger' : 'cl-muted' }, String(a.missing)),
      ' chưa nộp',
    ),
    missingBox,
    h(
      'p',
      { class: 'cl-links' },
      link(`/lop/bai-nop?view=all&courseWorkId=${encodeURIComponent(a.id)}`, 'Xem bài nộp'),
      a.link ? externalLink(a.link, 'Mở trên Classroom ↗') : null,
    ),
  );
}

/** "Hệ thống": result of the daily health check, with a button to run it now. */
function runtimeLine(rt: Overview['runtime']): Child {
  if (!rt) return null;
  const high = rt.usedMin >= rt.warnMin;
  return h(
    'p',
    { class: high ? 'cl-danger' : 'cl-muted', 'data-testid': 'runtime' },
    `Chạy tự động hôm nay: khoảng ${rt.usedMin}/${rt.limitMin} phút`,
    high ? ' — đã tạm dừng lượt cập nhật nhanh tới hết ngày.' : '.',
    ' ',
    rt.lastBackup
      ? `Sao lưu gần nhất: ${viDateTime(rt.lastBackup)}.`
      : 'Chưa sao lưu lần nào (tự sao lưu đêm Chủ nhật).',
  );
}

export function healthCard(
  initial: Health | null | undefined,
  runtime?: Overview['runtime'],
): HTMLElement {
  const body = h('div');
  const show = (x: Health | null | undefined) =>
    replace(
      body,
      !x
        ? h('p', { class: 'cl-muted' }, 'Chưa kiểm tra lần nào (tự chạy cùng báo cáo ngày).')
        : x.ok
          ? h(
              'p',
              { class: 'cl-ok' },
              `✓ Mọi thứ bình thường · kiểm tra ${viDateTime(x.checkedAt)}`,
            )
          : [
              h(
                'p',
                { class: 'cl-danger' },
                h('b', null, `Cần xử lý · kiểm tra ${viDateTime(x.checkedAt)}`),
              ),
              h('ul', { class: 'cl-health-list' }, ...x.problems.map((p) => h('li', null, p))),
            ],
      x?.notes.length ? h('p', { class: 'cl-muted' }, x.notes.join(' ')) : null,
    );
  show(initial);
  const btn = h('button', { type: 'button', class: 'btn btn-small' }, 'Kiểm tra ngay');
  btn.addEventListener('click', () =>
    busy(btn, 'Đang kiểm tra…', async () => {
      try {
        show(await classroom<Health>('system.health'));
      } catch (err) {
        replace(body, errorBox(err));
      }
    }),
  );
  return h(
    'div',
    { class: 'cl-health', 'data-testid': 'health' },
    h('h2', null, 'Hệ thống'),
    body,
    runtimeLine(runtime),
    btn,
  );
}

/** Gemini's row of the Writing site's calibration (the AI that drafts every score), if it has results. */
export function geminiWriting(cal: { sources: SourceCalibration[] } | null): SourceCalibration | null {
  const rows = (cal?.sources ?? []).filter((s) => s.samples > 0);
  return rows.find((s) => /gemini/i.test(s.name)) ?? rows.sort((a, b) => b.samples - a.samples)[0] ?? null;
}

const band1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

/** One line: how far the AI is from the teacher on average, in plain words. */
export function biasText(bias: number | null): string {
  if (bias === null) return '';
  if (Math.abs(bias) < 0.1) return 'AI chấm gần như bằng thầy';
  return `AI chấm ${bias > 0 ? 'cao' : 'thấp'} hơn thầy trung bình ${band1(Math.abs(bias))} band`;
}

/** Advice from the numbers: can the AI band be trusted as it is? */
export function trustText(bias: number | null, within: number | null, n: number): string {
  if (n < 10 || bias === null || within === null) return 'Cần ít nhất 10 bài thầy đã duyệt để đánh giá.';
  if (Math.abs(bias) < 0.25 && within >= 85)
    return 'AI chấm sát: thầy có thể duyệt nhanh những bài band AI gần band thường ngày của học sinh.';
  if (Math.abs(bias) >= 0.5)
    return `AI lệch rõ: nên xem kỹ band trước khi gửi (thường phải ${bias > 0 ? 'hạ' : 'nâng'} khoảng ${band1(Math.abs(bias))}).`;
  return 'AI khá sát nhưng còn lệch: tiếp tục xem band trước khi gửi.';
}

/** "Độ lệch AI so với thầy": Speaking from the Classroom system, Writing from the Writing site. */
export function accuracyBlock(acc: AiAccuracy | null | undefined, writing: SourceCalibration | null): HTMLElement | null {
  const sp = acc?.speaking;
  if (!sp && !writing) return null;
  const line = (label: string, n: number, bias: number | null, within: number | null, extra = '') =>
    h(
      'li',
      null,
      h('b', null, label),
      n
        ? ` (${n} bài): ${biasText(bias)}${within === null ? '' : ` · ${within}% lệch không quá 0.5 band`}${extra}.`
        : ': chưa có bài nào thầy đã duyệt.',
      n ? h('br') : null,
      n ? h('small', { class: 'cl-muted' }, trustText(bias, within, n)) : null,
    );
  return h(
    'div',
    { class: 'cl-accuracy', 'data-testid': 'ai-accuracy' },
    h('h3', null, 'Độ lệch AI so với band thầy chốt'),
    h(
      'ul',
      { class: 'cl-health-list' },
      sp
        ? line(
            `Speaking · ${acc!.days} ngày`,
            sp.n,
            sp.bias,
            sp.within,
            sp.n ? ` · thầy sửa ${sp.higher + sp.lower} bài (hạ ${sp.higher}, nâng ${sp.lower})` : '',
          )
        : null,
      acc?.blind
        ? h(
            'li',
            { 'data-testid': 'blind-accuracy' },
            h('b', null, `Speaking chấm mù · ${acc.days} ngày`),
            acc.blind.n
              ? ` (${acc.blind.n} bài): ${biasText(acc.blind.bias)}${acc.blind.within === null ? '' : ` · ${acc.blind.within}% lệch không quá 0.5 band`}.`
              : ': chưa có bài nào. Mỗi tuần trang Bài nộp chọn 3 bài Speaking để thầy chấm trước khi xem AI.',
            acc.blind.n ? h('br') : null,
            acc.blind.n
              ? h(
                  'small',
                  { class: 'cl-muted' },
                  'Số này đáng tin hơn dòng trên: thầy chấm trước khi thấy band AI. ',
                  trustText(acc.blind.bias, acc.blind.within, acc.blind.n),
                )
              : null,
          )
        : null,
      writing
        ? line(
            'Writing (web)',
            writing.counts.overall || writing.samples,
            writing.bias.overall,
            writing.within.overall === null ? null : Math.round(writing.within.overall * 100),
          )
        : null,
    ),
    sp && sp.gaps.length
      ? h(
          'details',
          null,
          h('summary', null, `Bài Speaking lệch từ 1 band (${sp.gaps.length})`),
          h(
            'ul',
            { class: 'cl-health-list' },
            ...sp.gaps.map((g) =>
              h('li', null, h('b', null, g.student), ` · ${g.title} · AI ${band1(g.ai)} → thầy ${band1(g.final)} · ${g.at}`),
            ),
          ),
        )
      : null,
    acc?.judges?.length
      ? h(
          'details',
          { 'data-testid': 'council-accuracy' },
          h('summary', null, 'Hội đồng chấm Speaking: từng AI so với thầy'),
          h(
            'ul',
            { class: 'cl-health-list' },
            ...acc.judges.map((j) =>
              h('li', null, h('b', null, j.name), ` (${j.n} bài): ${biasText(j.bias)} · ${j.within}% lệch không quá 0.5 band`),
            ),
          ),
        )
      : null,
    sp && sp.auto
      ? h('p', { class: 'cl-muted' }, `Không tính ${sp.auto} bài hệ thống tự duyệt (thầy chưa xem).`)
      : null,
    writing ? link('/admin/calibration', 'Chi tiết độ lệch Writing') : null,
  );
}

/** "Tình trạng AI": lượt gọi Gemini hôm nay, sự cố gần nhất, bài đang chờ chấm (chờ quá 24 giờ tô đỏ). */
export function aiCard(
  ai: AiStatus | undefined,
  writingCal: SourceCalibration | null = null,
): HTMLElement | null {
  if (!ai) return null;
  const problemRecent =
    ai.lastProblem && Date.now() - Date.parse(ai.lastProblem.at) < 24 * 3600e3 ? ai.lastProblem : null;
  return h(
    'div',
    { class: 'cl-health', 'data-testid': 'ai-status' },
    h('h2', null, 'Tình trạng AI'),
    h(
      'p',
      { class: ai.downSince || ai.stale ? 'cl-danger' : 'cl-ok' },
      ai.downSince
        ? `Gemini đang quá tải từ ${viDateTime(ai.downSince)} — hệ thống tự thử lại.`
        : ai.stale
          ? `${ai.stale} bài chờ chấm quá 24 giờ.`
          : '✓ AI chấm bình thường.',
    ),
    h(
      'p',
      { class: 'cl-muted' },
      `Hôm nay: ${ai.callsToday} lượt gọi Gemini · ${ai.waiting} bài đang chờ chấm.`,
    ),
    problemRecent
      ? h(
          'p',
          { class: 'cl-muted' },
          `Sự cố gần nhất (${viDateTime(problemRecent.at)}): ${problemRecent.kind} — ${problemRecent.msg.slice(0, 160)}`,
        )
      : null,
    ai.waitingItems.length
      ? h(
          'ul',
          { class: 'cl-health-list' },
          ...ai.waitingItems.slice(0, 6).map((w) =>
            h(
              'li',
              { class: w.hours >= 24 ? 'cl-danger' : '' },
              h('b', null, w.student),
              ` · ${w.title} · ${w.skill} · chờ ${w.hours} giờ`,
              h('br'),
              h('small', { class: 'cl-muted' }, w.status.slice(0, 120)),
            ),
          ),
        )
      : null,
    ai.waiting ? link('/lop/bai-nop?view=all', 'Xem bài nộp') : null,
    accuracyBlock(ai.accuracy, writingCal),
  );
}

export function overviewPage(): Node {
  return h(
    'section',
    { class: 'page cl-page' },
    async(
      load,
      ({ ov, writing, aiStuck, web, writingCal }, reload) =>
        overviewContent(ov, writing, reload, aiStuck, web, writingCal),
      'Đang tải dữ liệu lớp học…',
    ),
  );
}

/** "Việc cần làm hôm nay": what the stat tiles cannot show by name. */
function todoSection(ov: Overview, writing: QueueItem[]): Child {
  const manual = ov.todoItems?.manual ?? [];
  const form = ov.todoItems?.formPending ?? [];
  if (!manual.length && !form.length && !writing.length) return null;
  const essayLine = (x: QueueItem) =>
    h(
      'li',
      null,
      link(`/admin/score/${x.id}`, x.studentName),
      ` — ${x.assignmentTitle ?? x.topic}`,
      h('span', { class: 'muted' }, ` · nộp ${viDateTime(x.submittedAt)}`),
    );
  const line = (x: TodoItem, detail: string, view: string) =>
    h(
      'li',
      null,
      link(`/lop/bai-nop?view=${view}&q=${encodeURIComponent(x.student)}`, x.student),
      ` — ${x.title} · ${x.className}`,
      detail ? h('span', { class: 'muted' }, ` · ${detail}`) : null,
    );
  const reason = (s: string) => s.replace(/^(Lỗi[^:]*:|Bỏ qua:)\s*/, '').slice(0, 120);
  return h(
    'section',
    { class: 'card', 'aria-labelledby': 'todo-heading' },
    h('h2', { id: 'todo-heading' }, 'Việc cần làm hôm nay'),
    writing.length
      ? [
          h('h3', null, `Writing chờ chấm (${writing.length})`),
          h('ul', null, ...writing.slice(0, 15).map(essayLine)),
          writing.length > 15 ? h('p', null, link('/admin', 'Xem cả hàng chờ →')) : null,
        ]
      : null,
    manual.length
      ? [
          h('h3', null, `Cần xem tay (${manual.length})`),
          h('ul', null, ...manual.map((x) => line(x, `${x.skill}: ${reason(x.status)}`, 'error'))),
        ]
      : null,
    form.length
      ? [
          h('h3', null, `Đã làm Form nhưng chưa bấm Nộp (${form.length})`),
          h('p', { class: 'muted' }, 'Hệ thống đã nhắc các em trong email nhắc nộp bài lúc 19h.'),
          h('ul', null, ...form.map((x) => line(x, x.skill, 'missing'))),
        ]
      : null,
  );
}

/** Fetch what students just turned in on Classroom (the system also does it every 10 minutes). */
function syncNowButton(reload: () => void): HTMLElement {
  const status = h('span', { class: 'cl-muted', 'aria-live': 'polite' });
  const btn = h('button', { type: 'button', class: 'btn' }, 'Cập nhật bài nộp ngay');
  btn.addEventListener('click', () =>
    busy(btn, 'Đang cập nhật…', async () => {
      try {
        const r = await classroom<{ message: string; busy?: boolean }>('sync.now');
        if (r.busy) replace(status, ` ${r.message}`);
        else reload();
      } catch (err) {
        replace(status, errorBox(err));
      }
    }),
  );
  return h('span', null, btn, status);
}

function overviewContent(
  ov: Overview,
  writing: QueueItem[] | null,
  reload: () => void,
  aiStuck: QueueResponse['aiStuck'] | null = null,
  web: WebAssignment[] = [],
  writingCal: SourceCalibration | null = null,
): Child[] {
  const writingQueue = writing ? writing.length : null;
  const today = new Date().toLocaleDateString('vi-VN', {
    weekday: 'long',
    day: 'numeric',
    month: 'numeric',
    timeZone: 'Asia/Ho_Chi_Minh',
  });
  const t = ov.todo;
  const upcoming = ov.assignments.filter((a) => Date.parse(a.dueAt) >= Date.now());
  const recent = ov.assignments.filter((a) => Date.parse(a.dueAt) < Date.now()).reverse();
  // Timed assignments on the Writing site: same windows as Classroom (next 14 days / last 7 days)
  const now = Date.now();
  const webUpcoming = web.filter((a) => {
    const c = Date.parse(a.closesAt);
    return c >= now && c - now <= 14 * 864e5;
  });
  const webRecent = web.filter((a) => {
    const c = Date.parse(a.closesAt);
    return c < now && now - c <= 7 * 864e5;
  });
  // Older back ends send only the total: count it all as Speaking then.
  const reviewWriting = t.reviewWriting ?? 0;
  const reviewSpeaking = t.reviewSpeaking ?? t.review - reviewWriting;
  return [
    pageHeader(
      ov.teacherName ? `Chào ${ov.teacherName}` : 'Tổng quan',
      today.charAt(0).toUpperCase() + today.slice(1),
      link('/lop/giao-bai', 'Giao bài mới', { class: 'btn btn-primary' }),
      syncNowButton(reload),
      externalLink(ov.sheetUrl, 'Mở Google Sheet ↗', 'btn'),
    ),
    ov.runHealth?.stale
      ? notice(
          'error',
          h('strong', null, 'Hệ thống đang dừng chạy tự động. '),
          `Chưa có lượt chạy nào xong từ ${viDateTime(ov.runHealth.lastOk)}: bài nộp mới không được chấm, nhận xét không được gửi. Hãy chụp màn hình này gửi người hỗ trợ kỹ thuật.`,
          ov.runHealth.crash ? h('p', null, ov.runHealth.crash.msg) : null,
        )
      : ov.runHealth?.crash
        ? notice('warning', `Lưu ý: ${ov.runHealth.crash.msg} Các lượt sau đã chạy lại bình thường.`)
        : null,
    ov.aiDownSince && Date.now() - Date.parse(ov.aiDownSince) > 3 * 3600e3
      ? notice(
          'warning',
          `Gemini quá tải từ ${viDateTime(ov.aiDownSince)}: bài Speaking và bài viết tay đang chờ chấm (các bài khác vẫn chấm bình thường). Hệ thống tự thử lại mỗi giờ; có thể đổi "Model Gemini" trong sheet Cấu hình sang gemini-flash-lite-latest.`,
        )
      : null,
    aiStuck && aiStuck.stuck
      ? notice(
          'error',
          `${aiStuck.stuck} bài Writing chờ Gemini chấm quá 3 giờ (lâu nhất ${aiStuck.oldestHours} giờ). Hệ thống tự thử lại mỗi giờ; nếu cảnh báo còn đến hôm sau, mở Công cụ Writing → Chấm tự động để kiểm tra khoá Gemini và hạn mức, hoặc chấm tay / Duyệt nhanh trong hàng chờ.`,
        )
      : null,
    newClassesSection(ov.newClasses, ov.templates),
    todoSection(ov, writing ?? []),
    h(
      'div',
      { class: 'cl-stats' },
      statTile({
        value: reviewSpeaking,
        label: 'Speaking chờ duyệt',
        href: '/lop/bai-nop?view=review&skill=Speaking',
        tone: reviewSpeaking ? 'warn' : 'ok',
      }),
      statTile({
        value: reviewWriting,
        label: 'Writing chờ duyệt',
        href: '/lop/bai-nop?view=review&skill=Writing',
        tone: reviewWriting ? 'warn' : 'ok',
      }),
      statTile({
        value: writingQueue ?? '–',
        label: 'Writing chờ chấm',
        href: '/admin',
        tone: writingQueue ? 'warn' : 'ok',
      }),
      statTile({
        value: t.error,
        label: 'Cần kiểm tra tay',
        href: '/lop/bai-nop?view=error',
        tone: t.error ? 'danger' : 'ok',
      }),
      t.incomplete
        ? statTile({
            value: t.incomplete,
            label: 'HS nộp thiếu',
            href: '/lop/bai-nop?view=incomplete',
            hint: 'Đã báo HS; HS sửa file thì tự chấm lại',
          })
        : null,
      statTile({
        value: t.approved,
        label: 'Đã duyệt, chờ gửi',
        href: '/lop/bai-nop?view=approved',
        hint: t.approved ? 'Tự gửi trong vòng 1 giờ' : undefined,
      }),
    ),
    h(
      'div',
      { class: 'cl-grid' },
      h(
        'div',
        null,
        h('h2', null, 'Sắp đến hạn'),
        upcoming.length || webUpcoming.length
          ? h('div', { class: 'cl-assign-list' }, ...mergedCards(upcoming, webUpcoming, false))
          : empty(
              'Không có bài nào đến hạn trong 14 ngày tới.',
              link('/lop/giao-bai', 'Giao bài mới'),
            ),
        h('h2', null, 'Vừa hết hạn (7 ngày)'),
        recent.length || webRecent.length
          ? h('div', { class: 'cl-assign-list' }, ...mergedCards(recent, webRecent, true))
          : empty('Không có bài nào hết hạn trong 7 ngày qua.'),
      ),
      h(
        'aside',
        null,
        healthCard(ov.health, ov.runtime),
        aiCard(ov.ai, writingCal),
        ov.honours === undefined ? null : honoursCard(ov.honours),
        h('h2', null, 'Lớp của bạn'),
        refreshClassesButton(reload),
        h(
          'ul',
          { class: 'cl-class-list' },
          ...ov.classes.map((c) =>
            h(
              'li',
              null,
              h(
                'div',
                null,
                h('b', null, c.name),
                h('span', { class: 'cl-muted' }, ` · ${c.students ?? 0} HS`),
              ),
              h(
                'div',
                { class: 'cl-links' },
                link(`/lop/ket-qua?tab=scores&courseId=${encodeURIComponent(c.id)}`, 'Bảng điểm'),
                c.hasPenaltyFile
                  ? link(`/lop/ket-qua?tab=penalty&courseId=${encodeURIComponent(c.id)}`, 'Phạt')
                  : null,
                c.link ? externalLink(c.link, 'Classroom ↗') : null,
              ),
            ),
          ),
        ),
        h('h2', null, 'Hoạt động gần đây'),
        ov.log.length
          ? h(
              'ol',
              { class: 'cl-log' },
              ...ov.log.map((l) =>
                h(
                  'li',
                  null,
                  h('span', { class: 'cl-muted' }, viDateTime(l.at)),
                  h('b', null, l.event),
                  l.detail ? h('span', { class: 'cl-log-detail' }, l.detail) : null,
                ),
              ),
            )
          : h('p', { class: 'cl-muted' }, 'Chưa có hoạt động.'),
      ),
    ),
  ];
}

/** Weekly honours: the teacher copies the text and posts it on the class stream. */
export function honoursCard(honours: Overview['honours']): HTMLElement | null {
  const classes = honours?.classes ?? [];
  return h(
    'section',
    { class: 'cl-card cl-honours', dataset: { testid: 'honours' } },
    h('h2', null, 'Vinh danh tuần này'),
    h(
      'p',
      { class: 'cl-muted' },
      `Chuỗi nộp đúng hạn từ ${HONOUR_STREAK} bài liền, hoặc band tăng từ 0,5 so với chính em 4 tuần trước. Không ghi điểm. Thầy xem, sửa nếu cần rồi dán lên Bảng tin lớp.`,
    ),
    classes.length
      ? h(
          'div',
          null,
          ...classes.map((c) => {
            const area = h('textarea', { rows: 6, class: 'cl-honours-text' }) as HTMLTextAreaElement;
            area.value = c.text;
            const copy = h('button', { type: 'button', class: 'btn btn-small' }, 'Sao chép');
            copy.addEventListener('click', () => {
              void classroom('usage.ping', { key: 'honoursCopy' }).catch(() => undefined);
              void navigator.clipboard?.writeText(area.value).then(() => {
                copy.textContent = 'Đã chép';
                setTimeout(() => (copy.textContent = 'Sao chép'), 1500);
              });
            });
            return h(
              'details',
              null,
              h(
                'summary',
                null,
                h('b', null, c.className),
                ` · ${c.streak.length} chuỗi · ${c.progress.length} tiến bộ`,
              ),
              c.progress.length
                ? h(
                    'ul',
                    { class: 'cl-muted' },
                    ...c.progress.map((p) =>
                      h(
                        'li',
                        null,
                        `${p.name}: `,
                        p.skills
                          .map((g) => `${g.skill} ${g.before.toFixed(1)} → ${g.now.toFixed(1)}`)
                          .join(', '),
                      ),
                    ),
                  )
                : null,
              area,
              copy,
            );
          }),
        )
      : h('p', { class: 'cl-muted' }, 'Tuần này chưa có em nào đủ mức vinh danh.'),
  );
}
const HONOUR_STREAK = 4;
