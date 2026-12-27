// Progress: band over time per skill, recurring mistakes (from the Teacher's Book "expected
// error" of each wrong question) and recent wrong Reading/Listening answers to review.
// Students see their own (results already emailed); the teacher picks any student.
import { classroom } from '../../classroomApi';
import { h, replace } from '../../dom';
import { navigate } from '../../router';
import type { RouteContext } from '../../router';
import { COLORS, chartBox } from '../../ui/charts';
import { async, empty, field, notice } from '../../ui/components';
import type { Progress, ProgressPoint, StudentClass, StudentListItem } from './types';
import { studentHistory } from './history';
import { pageHeader, statTile, viDate } from './ui';

const SKILLS: ProgressPoint['skill'][] = ['Reading', 'Listening', 'Writing', 'Speaking'];
const SKILL_COLOR: Record<string, string> = {
  Reading: COLORS.palette[0],
  Listening: COLORS.palette[1],
  Writing: COLORS.palette[2],
  Speaking: COLORS.palette[3],
};

function signed(x: number): string {
  if (!x) return '±0';
  return `${x > 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}`;
}

/** One line per skill; x axis = assignments in date order. */
export function progressChart(points: ProgressPoint[]): HTMLElement {
  const labels: string[] = [];
  points.forEach((p) => {
    if (!labels.includes(p.title)) labels.push(p.title);
  });
  const present = SKILLS.filter((s) => points.some((p) => p.skill === s));
  return chartBox(
    {
      type: 'line',
      data: {
        labels,
        datasets: present.map((skill) => ({
          label: skill,
          data: labels.map(
            (t) => points.find((p) => p.title === t && p.skill === skill)?.band ?? null,
          ),
          borderColor: SKILL_COLOR[skill],
          backgroundColor: SKILL_COLOR[skill],
          spanGaps: true,
          tension: 0.2,
          pointRadius: 4,
        })),
      },
      options: { scales: { y: { min: 2, max: 9, ticks: { stepSize: 0.5 } } } },
    },
    `Band theo thời gian: ${present
      .map((s) => {
        const xs = points.filter((p) => p.skill === s);
        return `${s} ${xs.length} bài, gần nhất ${xs[xs.length - 1].band}`;
      })
      .join('; ')}.`,
    {
      headers: ['Ngày', 'Bài', 'Kỹ năng', 'Band', 'Điểm'],
      rows: points.map((p) => [viDate(p.at), p.title, p.skill, String(p.band), p.score || '–']),
    },
  );
}

function reviewList(d: Progress): HTMLElement {
  const items = d.review ?? [];
  if (!items.length) return empty('Không có câu sai nào trong 3 tuần gần đây. Tốt lắm!');
  const groups = new Map<string, typeof items>();
  items.forEach((x) => {
    const k = `${x.title} – ${x.skill}`;
    groups.set(k, [...(groups.get(k) ?? []), x]);
  });
  return h(
    'div',
    { class: 'cl-review', 'data-testid': 'review' },
    ...[...groups.entries()].map(([title, xs]) =>
      h(
        'div',
        { class: 'cl-review-group' },
        h('h3', null, title, h('span', { class: 'cl-muted' }, ` · ${viDate(xs[0].at)}`)),
        h(
          'ul',
          null,
          ...xs.map((x) => {
            const answer = h(
              'div',
              { class: 'cl-review-answer', hidden: true },
              h('p', null, 'Đáp án: ', h('b', { class: 'cl-ok' }, x.key)),
              x.err ? h('p', { class: 'cl-muted' }, `Lỗi hay gặp: ${x.err}`) : null,
              x.explanation ? h('p', { class: 'cl-pre' }, x.explanation) : null,
            );
            const show = h('button', { type: 'button', class: 'btn btn-small' }, 'Xem đáp án');
            show.addEventListener('click', () => {
              answer.hidden = !answer.hidden;
              show.textContent = answer.hidden ? 'Xem đáp án' : 'Ẩn đáp án';
            });
            return h(
              'li',
              { class: 'cl-review-item' },
              h(
                'div',
                { class: 'cl-review-head' },
                h('b', null, `Câu ${x.q}`),
                h('span', null, ' · em đã trả lời: '),
                h('span', { class: 'cl-danger' }, x.given || '(bỏ trống)'),
                show,
              ),
              answer,
            );
          }),
        ),
      ),
    ),
  );
}

export function progressView(d: Progress, teacher = false): HTMLElement {
  if (!d.matched || !d.points) {
    return notice(
      'info',
      teacher
        ? `Chưa có kết quả nào của ${d.email}.`
        : 'Chưa có kết quả nào. Điểm sẽ hiện sau khi thầy/cô gửi kết quả qua email.',
    );
  }
  const by = d.bySkill ?? {};
  const tiles = SKILLS.filter((s) => by[s]).map((s) =>
    statTile({
      value: by[s].latest.toFixed(1),
      label: `${s} gần nhất`,
      hint: `TB ${by[s].average.toFixed(1)} · ${by[s].count} bài · ${signed(by[s].change)} so với bài đầu`,
      tone: by[s].change > 0 ? 'ok' : by[s].change < 0 ? 'warn' : '',
    }),
  );
  const acc =
    d.answered && d.answered > 0
      ? Math.round(((d.answered - (d.wrongTotal ?? 0)) / d.answered) * 100)
      : null;
  return h(
    'div',
    { class: 'cl-progress-view' },
    h(
      'div',
      { class: 'cl-stats' },
      ...tiles,
      acc !== null ? statTile({ value: `${acc}%`, label: 'Đúng (Reading + Listening)' }) : null,
    ),
    teacher && d.history ? studentHistory(d.history, d.webError) : null,
    h('h2', null, 'Band theo thời gian'),
    Array.isArray(d.points) && d.points.length ? progressChart(d.points) : empty('Chưa có band nào.'),
    h('h2', null, 'Lỗi hay lặp lại'),
    Array.isArray(d.errors) && d.errors.length
      ? h(
          'ul',
          { class: 'cl-err-bars' },
          ...d.errors.map((e) =>
            h(
              'li',
              null,
              h('span', { class: 'cl-err-label' }, e.label),
              h(
                'span',
                { class: 'cl-err-bar' },
                h('span', {
                  style: `width:${Math.round((e.count / Math.max(1, d.errors![0].count)) * 100)}%`,
                }),
              ),
              h('b', null, `${e.count} câu`),
            ),
          ),
        )
      : h(
          'p',
          { class: 'cl-muted' },
          'Chưa đủ dữ liệu (cần Teacher\'s Book có cột "Lỗi dự kiến" cho các câu).',
        ),
    h('h2', null, teacher ? 'Câu sai gần đây (3 tuần)' : 'Ôn lại câu sai (3 tuần gần đây)'),
    teacher
      ? null
      : h(
          'p',
          { class: 'cl-muted cl-small' },
          'Thử tự trả lời lại trước, rồi bấm "Xem đáp án" để kiểm tra.',
        ),
    reviewList(d),
  );
}

export function studentProgressPage(): Node {
  return h(
    'section',
    { class: 'page cl-page' },
    async(
      () => classroom<Progress>('me.progress'),
      (d) => [
        pageHeader('Tiến bộ & ôn tập', d.name ? `${d.name} · ${d.className ?? ''}` : undefined),
        progressView(d),
      ],
      'Đang tải…',
    ),
  );
}

const fold = (x: string) =>
  x
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();

/**
 * 27/12: chọn lớp trước (lớp đang theo dõi, lớp cũ gom riêng), bảng học sinh của lớp, ô tìm tên ở mọi lớp.
 * Bấm một em để xem tiến bộ chi tiết.
 */
function studentTable(rows: StudentListItem[], showClass: boolean, open: (s: StudentListItem) => void) {
  if (!rows.length) return empty('Không có học sinh nào.');
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { class: 'cl-table cl-students' },
      h(
        'thead',
        null,
        h(
          'tr',
          null,
          ...['Học sinh', ...(showClass ? ['Lớp'] : []), 'Đã nộp', 'Nộp thiếu', 'Quá hạn', 'Band gần nhất'].map(
            (t) => h('th', { scope: 'col' }, t),
          ),
        ),
      ),
      h(
        'tbody',
        null,
        ...rows.map((s) => {
          const link = h('a', { href: '#', class: 'cl-student-link' }, s.name);
          link.addEventListener('click', (e) => {
            e.preventDefault();
            open(s);
          });
          return h(
            'tr',
            null,
            h('th', { scope: 'row' }, link, h('div', { class: 'cl-muted cl-small' }, s.email)),
            showClass ? h('td', null, s.className) : null,
            h('td', null, s.total ? `${s.done ?? 0}/${s.total}` : '—'),
            h('td', null, s.incomplete ? h('span', { class: 'cl-chip cl-warn' }, String(s.incomplete)) : '—'),
            h('td', null, s.missing ? h('span', { class: 'cl-chip cl-bad' }, String(s.missing)) : '—'),
            h(
              'td',
              null,
              s.lastBand === '' || s.lastBand === undefined ? '—' : `${s.lastBand}${s.lastSkill ? ` · ${s.lastSkill}` : ''}`,
            ),
          );
        }),
      ),
    ),
  );
}

export function teacherProgressPage(ctx: RouteContext): Node {
  const email = ctx.query.get('email') ?? '';
  const wantClass = ctx.query.get('lop') ?? '';
  const go = (cls: string, mail = '') => {
    const q = new URLSearchParams();
    if (cls) q.set('lop', cls);
    if (mail) q.set('email', mail);
    const qs = q.toString();
    navigate(qs ? `/lop/hoc-sinh?${qs}` : '/lop/hoc-sinh');
  };
  return h(
    'section',
    { class: 'page cl-page' },
    async(
      () => classroom<{ students: StudentListItem[]; classes?: StudentClass[] }>('student.list'),
      (list) => {
        const classes = list.classes ?? [];
        const current =
          classes.find((c) => c.name === wantClass)?.name ??
          (classes.find((c) => c.active) ?? classes[0])?.name ??
          '';
        if (email) {
          const who = list.students.find((s) => s.email === email && (!wantClass || s.className === wantClass));
          const back = h('a', { href: '#', class: 'cl-back' }, `← Danh sách lớp ${current}`);
          back.addEventListener('click', (e) => {
            e.preventDefault();
            go(current);
          });
          return [
            pageHeader(who?.name ?? 'Học sinh', who ? `${who.className} · ${who.email}` : email),
            h('p', null, back),
            async(
              () => classroom<Progress>('student.progress', { email }),
              (d) => progressView(d, true),
              'Đang tải…',
            ),
          ];
        }
        const chip = (c: StudentClass) =>
          h(
            'button',
            {
              type: 'button',
              class: `cl-class-btn${c.name === current ? ' is-active' : ''}`,
              'aria-pressed': c.name === current ? 'true' : 'false',
              onclick: () => go(c.name),
            },
            c.name,
            h('span', { class: 'cl-muted' }, ` · ${c.students}`),
          );
        const activeCls = classes.filter((c) => c.active);
        const oldCls = classes.filter((c) => !c.active);
        const oldBox = oldCls.length
          ? h(
              'details',
              { class: 'cl-old-classes', open: oldCls.some((c) => c.name === current) },
              h('summary', null, `Lớp cũ (${oldCls.length})`),
              h('div', { class: 'cl-class-row' }, ...oldCls.map(chip)),
            )
          : null;
        const open = (s: StudentListItem) => go(s.className, s.email);
        const area = h('div', { 'aria-live': 'polite' });
        const search = h('input', {
          type: 'search',
          name: 'q',
          placeholder: 'Tìm tên hoặc email ở mọi lớp…',
        }) as HTMLInputElement;
        const show = () => {
          const q = fold(search.value.trim());
          if (q) {
            const hits = list.students.filter((s) => fold(`${s.name} ${s.email}`).includes(q));
            replace(area, h('h2', null, `Kết quả tìm (${hits.length})`), studentTable(hits, true, open));
          } else {
            const rows = list.students.filter((s) => s.className === current);
            replace(area, h('h2', null, `${current} · ${rows.length} học sinh`), studentTable(rows, false, open));
          }
        };
        search.addEventListener('input', show);
        show();
        return [
          pageHeader('Học sinh', 'Chọn lớp, rồi bấm tên một em để xem tiến bộ (kể cả kết quả chưa gửi).'),
          h(
            'div',
            { class: 'card cl-form' },
            h('div', { class: 'cl-class-row', role: 'group', 'aria-label': 'Lớp' }, ...activeCls.map(chip)),
            oldBox,
            field({ label: 'Tìm học sinh', control: search }),
          ),
          area,
        ];
      },
      'Đang tải danh sách học sinh…',
    ),
  );
}
