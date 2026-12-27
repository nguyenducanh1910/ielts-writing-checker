// Teacher › Học sinh › one student (28/12): every assignment with when it was handed in, the score,
// the band and the feedback, newest first. Rows open to show the comment and the links.
import { h, replace } from '../../dom';
import { badge, empty, field, notice, selectEl } from '../../ui/components';
import type { HistoryItem } from './types';
import { externalLink, statTile, viDate, viDateTime } from './ui';

const STATE: Record<HistoryItem['state'], [string, 'success' | 'warning' | 'danger' | 'info']> = {
  ontime: ['Đã nộp', 'success'],
  late: ['Nộp muộn', 'warning'],
  noturnin: ['Đã làm, quên bấm Nộp', 'warning'],
  missing: ['Không nộp', 'danger'],
  notyet: ['Chưa đến hạn', 'info'],
};

export const isDone = (x: HistoryItem) => x.state !== 'missing' && x.state !== 'notyet';

/** What to show when there is no score yet. */
export function noScoreText(x: HistoryItem): string {
  if (x.blind) return 'Chờ thầy chấm mù';
  if (!isDone(x)) return '—';
  if (/^Khác/.test(x.skill)) return 'Không chấm điểm';
  return x.gradeStatus || 'Không có điểm (trước khi có hệ thống chấm)';
}

function detailRow(x: HistoryItem, cols: number): HTMLElement {
  const links = [
    x.feedbackFile ? externalLink(x.feedbackFile, x.origin === 'web' ? 'Bài chấm trên web' : 'File nhận xét') : null,
    ...x.files.map((f, i) => externalLink(f, `Bài làm${x.files.length > 1 ? ` ${i + 1}` : ''}`)),
    x.assignmentLink ? externalLink(x.assignmentLink, 'Mở trên Classroom') : null,
  ].filter((l): l is HTMLAnchorElement => l !== null);
  return h(
    'tr',
    { class: 'cl-hist-detail', hidden: true },
    h(
      'td',
      { colspan: String(cols) },
      x.score && x.band ? h('p', null, h('b', null, 'Điểm: '), x.score) : null,
      x.summary ? h('p', { class: 'cl-pre' }, x.summary) : null,
      x.gradeStatus ? h('p', { class: 'cl-muted cl-small' }, `Trạng thái chấm: ${x.gradeStatus}`) : null,
      links.length ? h('div', { class: 'cl-hist-links' }, ...links) : null,
      !x.summary && !x.gradeStatus && !links.length
        ? h('p', { class: 'cl-muted' }, 'Không có thêm thông tin cho bài này.')
        : null,
    ),
  );
}

export function studentHistory(items: HistoryItem[], webError = ''): HTMLElement {
  const due = items.filter((x) => x.state !== 'notyet');
  const count = (s: HistoryItem['state']) => items.filter((x) => x.state === s).length;
  const manyClasses =
    new Set(items.filter((x) => x.origin === 'classroom').map((x) => x.className)).size > 1;
  const cols = 6;

  const skill = selectEl(
    'skill',
    ['Reading', 'Listening', 'Writing', 'Speaking']
      .filter((s) => items.some((x) => x.skill.startsWith(s)))
      .map((s) => ({ value: s, label: s })),
    '',
    'Tất cả kỹ năng',
  );
  const state = selectEl(
    'state',
    (Object.keys(STATE) as Array<HistoryItem['state']>)
      .filter((s) => count(s))
      .map((s) => ({ value: s, label: `${STATE[s][0]} (${count(s)})` })),
    '',
    'Tất cả trạng thái',
  );
  const area = h('div', { 'aria-live': 'polite' });

  const show = () => {
    const rows = items.filter(
      (x) =>
        (!skill.value || x.skill.startsWith(skill.value)) && (!state.value || x.state === state.value),
    );
    if (!rows.length) {
      replace(area, empty('Không có bài nào khớp bộ lọc.'));
      return;
    }
    replace(
      area,
      h('p', { class: 'cl-muted cl-small' }, `Đang hiện ${rows.length}/${items.length} bài, mới nhất ở trên.`),
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'cl-table cl-history' },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              ...['Bài tập', 'Hạn nộp', 'Nộp bài', 'Điểm', 'Band', ''].map((t) =>
                h('th', { scope: 'col' }, t || h('span', { class: 'sr-only' }, 'Chi tiết')),
              ),
            ),
          ),
          h(
            'tbody',
            null,
            ...rows.flatMap((x) => {
              const detail = detailRow(x, cols);
              const more = h(
                'button',
                {
                  type: 'button',
                  class: 'btn btn-small',
                  'aria-expanded': 'false',
                  'aria-label': `Chi tiết ${x.title} ${x.skill}`,
                },
                'Chi tiết',
              );
              more.addEventListener('click', () => {
                detail.hidden = !detail.hidden;
                more.setAttribute('aria-expanded', String(!detail.hidden));
                more.textContent = detail.hidden ? 'Chi tiết' : 'Đóng';
              });
              const has = Boolean(x.score || x.band);
              const [label, tone] = STATE[x.state];
              return [
                h(
                  'tr',
                  null,
                  h(
                    'th',
                    { scope: 'row' },
                    h('b', null, x.title),
                    h(
                      'div',
                      { class: 'cl-muted cl-small' },
                      [x.skill, x.originLabel, manyClasses && x.origin === 'classroom' ? x.className : '']
                        .filter(Boolean)
                        .join(' · '),
                    ),
                  ),
                  h('td', null, x.dueAt ? viDate(x.dueAt) : '—'),
                  h(
                    'td',
                    null,
                    badge(label, tone),
                    x.turnedInAt
                      ? h(
                          'div',
                          { class: 'cl-muted cl-small' },
                          /^\d{4}-\d\d-\d\d$/.test(x.turnedInAt) ? viDate(x.turnedInAt) : viDateTime(x.turnedInAt),
                        )
                      : null,
                  ),
                  h(
                    'td',
                    null,
                    has ? x.score || '—' : h('span', { class: 'cl-muted cl-small' }, noScoreText(x)),
                    has && !x.sentAt ? h('div', { class: 'cl-muted cl-small' }, 'Chưa gửi cho HS') : null,
                  ),
                  h('td', null, x.band ? h('span', { class: 'cl-band' }, x.band) : '—'),
                  h('td', null, more),
                ),
                detail,
              ];
            }),
          ),
        ),
      ),
    );
  };
  skill.addEventListener('change', show);
  state.addEventListener('change', show);
  show();

  return h(
    'div',
    { 'data-testid': 'history' },
    h('h2', null, `Lịch sử làm bài (${items.length})`),
    webError ? notice('warning', `${webError}. Các bài còn lại vẫn đủ; tải lại trang để thử lại.`) : null,
    h(
      'div',
      { class: 'cl-stats' },
      statTile({
        value: `${items.filter(isDone).length}/${due.length}`,
        label: 'Đã làm',
        hint: 'trên số bài đã đến hạn hoặc đã nộp',
      }),
      statTile({ value: String(count('late')), label: 'Nộp muộn', tone: count('late') ? 'warn' : '' }),
      statTile({ value: String(count('missing')), label: 'Không nộp', tone: count('missing') ? 'warn' : '' }),
      statTile({ value: String(items.filter((x) => x.score || x.band).length), label: 'Bài có điểm' }),
    ),
    h(
      'div',
      { class: 'cl-hist-filters' },
      field({ label: 'Kỹ năng', control: skill }),
      field({ label: 'Trạng thái', control: state }),
    ),
    area,
  );
}
