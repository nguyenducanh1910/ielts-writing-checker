// Lớp học › Bài nộp: review AI-graded Speaking, fix "cần kiểm tra tay" rows, see who has not submitted.
import { classroom } from '../../classroomApi';
import { h, replace } from '../../dom';
import { navigate, type RouteContext } from '../../router';
import {
  async,
  busy,
  confirmDialog,
  empty,
  errorBox,
  field,
  link,
  loading,
  notice,
  selectEl,
  toast,
} from '../../ui/components';
import { zipStore } from '../../ui/feedbackReport';
import type { Submission, SubmissionFile, SubmissionList, SubmissionView } from './types';
import { externalLink, gradeBadge, pageHeader, skillShort, submitBadge, viDateTime, webBadge } from './ui';

const VIEWS: Array<[SubmissionView, string]> = [
  ['review', 'Chờ duyệt'],
  ['error', 'Cần kiểm tra tay'],
  ['incomplete', 'HS nộp thiếu'],
  ['approved', 'Đã duyệt'],
  ['web', 'Writing trên web'],
  ['missing', 'Chưa nộp'],
  ['all', 'Tất cả'],
];

const FILTER_KEYS = ['courseId', 'courseWorkId', 'skill', 'q'] as const;

function withQuery(base: Record<string, string>, patch: Record<string, string>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...base, ...patch })) if (v) q.set(k, v);
  const s = q.toString();
  return `/lop/bai-nop${s ? `?${s}` : ''}`;
}

/** A link stored as "<writing site>#/admin/score/<id>" opens inside this site. */
function writingScoreLink(url: string): HTMLElement | null {
  const m = /#(\/admin\/score\/[\w-]+)/.exec(url);
  if (m) return link(m[1], 'Chấm bài Writing →', { class: 'btn btn-primary btn-small' });
  return url ? externalLink(url, 'Mở file nhận xét ↗', 'btn btn-small') : null;
}

function fileList(sub: Submission): HTMLElement {
  const box = h('div', { class: 'cl-files' }, loading('Đang đọc danh sách file…'));
  classroom<{ files: SubmissionFile[] }>('submissions.files', { id: sub.id }).then(
    ({ files }) =>
      replace(
        box,
        files.length
          ? h(
              'ul',
              { class: 'cl-file-list' },
              ...files.map((f) =>
                h(
                  'li',
                  { class: `cl-file cl-file-${f.kind}` },
                  h('span', { class: 'cl-file-icon', 'aria-hidden': 'true' }, ICON[f.kind] ?? '📄'),
                  externalLink(f.url, f.name),
                  f.size
                    ? h('span', { class: 'cl-muted' }, ` · ${(f.size / 1e6).toFixed(1)} MB`)
                    : null,
                  f.kind === 'audio' ? h('span', { class: 'badge badge-info' }, 'Ghi âm') : null,
                ),
              ),
            )
          : h('p', { class: 'cl-muted' }, 'Học sinh không đính kèm file nào.'),
      ),
    (err) => replace(box, errorBox(err)),
  );
  return box;
}

const ICON: Record<string, string> = {
  audio: '🎧',
  video: '🎬',
  image: '🖼️',
  doc: '📄',
  error: '⚠️',
};

/** The AI feedback document (transcript, criteria, corrections) shown inline, loaded on open. */
function aiDraft(sub: Submission): HTMLElement {
  const body = h('div');
  let loaded = false;
  const box = h(
    'details',
    { class: 'cl-ai-draft' },
    h('summary', null, 'Xem bản nháp chi tiết của AI (transcript, 4 tiêu chí, lỗi cần sửa)'),
    body,
  );
  box.addEventListener('toggle', () => {
    if (!box.open || loaded) return;
    loaded = true;
    replace(body, loading('Đang đọc file nhận xét…'));
    classroom<{ text: string }>('submissions.feedback', { id: sub.id }).then(
      (r) => replace(body, h('div', { class: 'cl-pre cl-ai-text' }, r.text || '(File trống)')),
      (err) => {
        loaded = false;
        replace(body, errorBox(err));
      },
    );
  });
  return box;
}

/** Tải phiếu nhận xét về máy (PDF: đúng bản học sinh nhận; Word: bản để chỉnh). */
function downloadButtons(sub: Submission): HTMLElement {
  const make = (format: 'pdf' | 'docx', label: string) => {
    const b = h('button', { type: 'button', class: 'btn btn-small', 'data-testid': 'download-' + format }, label);
    b.addEventListener(
      'click',
      () =>
        void busy(b, 'Đang tạo file…', async () => {
          try {
            const r = await classroom<{ name: string; mime: string; data: string }>(
              'submissions.download',
              { id: sub.id, format },
            );
            const bytes = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0));
            const url = URL.createObjectURL(new Blob([bytes], { type: r.mime }));
            const a = h('a', { href: url, download: r.name });
            document.body.append(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
          } catch (err) {
            toast(err instanceof Error ? err.message : 'Lỗi', 'error');
          }
        }),
    );
    return b;
  };
  return h(
    'div',
    { class: 'actions cl-download' },
    h('span', { class: 'cl-muted' }, 'Tải phiếu nhận xét:'),
    make('pdf', 'PDF (bản học sinh nhận)'),
    make('docx', 'Word (để chỉnh sửa)'),
  );
}

/**
 * 26/12: chấm mù — thầy nghe bài và nhập band trước khi thấy band AI; band thầy nhập lưu ở sheet "Chấm mù"
 * để đo độ lệch thật của AI (thầy duyệt không sửa thì band thầy = band AI, số đo cũ luôn 100% khớp).
 */
function blindBox(sub: Submission, onChange: (s: Submission) => void): HTMLElement {
  const band = h('input', { type: 'number', name: 'blind-band', min: '1', max: '9', step: '0.5' });
  const btn = h('button', { type: 'button', class: 'btn btn-primary' }, 'Lưu band & xem kết quả AI');
  const skip = h('button', { type: 'button', class: 'btn' }, 'Bỏ qua');
  const send = (b: HTMLButtonElement, payload: { band?: string; skip?: boolean }) =>
    void busy(b, 'Đang lưu…', async () => {
      try {
        const r = await classroom<{ message: string }>('blind.save', { id: sub.id, ...payload });
        toast(r.message);
        onChange({ ...sub, blind: false });
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Lỗi', 'error');
      }
    });
  btn.addEventListener('click', () => send(btn, { band: band.value }));
  skip.addEventListener('click', () => send(skip, { skip: true }));
  return h(
    'div',
    { class: 'cl-blind', 'data-testid': 'blind' },
    notice(
      'info',
      'Bài chấm mù tuần này: thầy nghe bài, nhập band của thầy trước, rồi mới xem band và nhận xét của AI. Dùng để đo AI chấm lệch bao nhiêu. Không muốn chấm thì bấm "Bỏ qua", bài đó không tính vào số đo.',
    ),
    field({ label: 'Band của thầy', control: band, hint: 'Bước 0.5' }),
    h('div', { class: 'actions' }, btn, skip),
  );
}

function detail(sub: Submission, onChange: (s: Submission) => void): HTMLElement {
  const panel = h('div', { class: 'cl-detail' });
  const editable = !sub.sentAt && ['review', 'approved', 'graded'].includes(sub.gradeKind);
  const isAI = /^Speaking|^Writing/.test(sub.skill) && sub.gradeKind !== 'web';

  if (sub.gradeKind === 'error' || sub.gradeKind === 'skipped') {
    panel.append(notice(sub.gradeKind === 'error' ? 'error' : 'info', sub.gradeStatus));
  }
  if (sub.status && /Chưa/.test(sub.status)) {
    panel.append(h('p', { class: 'cl-muted' }, 'Học sinh chưa nộp bài này.'));
  }
  if (sub.turnedInAt) {
    panel.append(h('h4', null, 'File học sinh nộp'), fileList(sub));
  }
  if (sub.gradeKind === 'web') {
    panel.append(
      notice(
        /AI lỗi/.test(sub.gradeStatus) ? 'error' : 'info',
        /AI đã chấm/.test(sub.gradeStatus)
          ? 'AI đã chấm xong bản nháp. Bài chờ thầy xem và gửi ở trang Chấm Writing (hoặc tự gửi sau 12 giờ); điểm sẽ tự về đây.'
          : /AI lỗi/.test(sub.gradeStatus)
            ? 'AI chấm bài này bị lỗi. Hệ thống tự thử lại trong vòng 1 giờ; bấm "Chấm ngay bài tập này" để thử lại luôn.'
            : 'Bài Writing này được chấm trên web Writing. Điểm sẽ tự về đây sau khi bạn gửi kết quả trên web.',
      ),
      h('p', null, writingScoreLink(sub.feedbackFile)),
    );
    return panel;
  }

  if (sub.blind) {
    panel.append(blindBox(sub, onChange));
    return panel;
  }

  const band = h('input', {
    type: 'number',
    name: 'band',
    min: '0',
    max: '9',
    step: '0.5',
    value: sub.band,
    disabled: !editable || !isAI,
  });
  const summary = h('textarea', { name: 'summary', rows: '6', disabled: !editable }, sub.summary);
  const scoreBox = h(
    'div',
    { class: 'cl-score-row' },
    sub.score
      ? h('div', { class: 'cl-score' }, h('span', null, 'Điểm'), h('strong', null, sub.score))
      : null,
    isAI || sub.band
      ? field({
          label: 'Band',
          control: band,
          hint: editable && isAI ? 'Sửa nếu AI chấm lệch (bước 0.5)' : undefined,
        })
      : null,
  );
  panel.append(
    h('h4', null, 'Kết quả'),
    scoreBox,
    field({
      label: 'Nhận xét tóm tắt (gửi cho học sinh)',
      control: summary,
      hint: editable ? 'Dòng bắt đầu bằng "-" sẽ thành gạch đầu dòng trong email.' : undefined,
    }),
    sub.feedbackFile && !/#\/admin\/score/.test(sub.feedbackFile)
      ? h('p', null, externalLink(sub.feedbackFile, 'Mở file nhận xét chi tiết (AI) ↗'))
      : '',
    isAI && /^https:\/\/docs\.google\.com\//.test(sub.feedbackFile) ? aiDraft(sub) : '',
    isAI && /^https:\/\/docs\.google\.com\//.test(sub.feedbackFile) ? downloadButtons(sub) : '',
  );

  const actions = h('div', { class: 'actions' });
  const save = async (extra: Record<string, unknown>, btn: HTMLButtonElement, text: string) => {
    await busy(btn, text, async () => {
      try {
        const payload: Record<string, unknown> = { id: sub.id, summary: summary.value, ...extra };
        if (isAI) payload.band = band.value;
        const res = await classroom<{ message: string; row: Submission }>(
          'submissions.update',
          payload,
        );
        toast(res.message);
        onChange(res.row);
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Lỗi', 'error');
      }
    });
  };
  if (editable) {
    const bSave = h('button', { type: 'button', class: 'btn' }, 'Lưu');
    bSave.addEventListener('click', () => void save({}, bSave, 'Đang lưu…'));
    const bSend = h('button', { type: 'button', class: 'btn btn-primary' }, 'Duyệt & gửi ngay');
    bSend.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Gửi kết quả cho học sinh?',
        message: `${sub.student} sẽ nhận email kết quả ${sub.title} – ${sub.skill}. Sau khi gửi không sửa được nữa.`,
        confirmLabel: 'Gửi ngay',
        cancelLabel: 'Huỷ',
      });
      if (ok) void save({ approve: true, sendNow: true }, bSend, 'Đang gửi…');
    });
    actions.append(bSave);
    if (!sub.approved) {
      const bApprove = h('button', { type: 'button', class: 'btn' }, 'Duyệt (gửi ở lần chạy tới)');
      bApprove.addEventListener('click', () => void save({ approve: true }, bApprove, 'Đang lưu…'));
      actions.append(bApprove);
    } else {
      const bUn = h('button', { type: 'button', class: 'btn' }, 'Bỏ duyệt');
      bUn.addEventListener('click', () => void save({ approve: false }, bUn, 'Đang lưu…'));
      actions.append(bUn);
    }
    actions.append(bSend);
  }
  if (
    !sub.sentAt &&
    ['error', 'skipped', 'review', 'graded'].includes(sub.gradeKind) &&
    sub.turnedInAt
  ) {
    const bRe = h('button', { type: 'button', class: 'btn' }, 'Chấm lại');
    bRe.addEventListener(
      'click',
      () =>
        void busy(bRe, 'Đang xử lý…', async () => {
          try {
            const r = await classroom<{ message: string }>('submissions.regrade', { id: sub.id });
            toast(r.message);
            onChange({ ...sub, gradeKind: 'waiting', gradeStatus: 'Chờ chấm' });
          } catch (err) {
            toast(err instanceof Error ? err.message : 'Lỗi', 'error');
          }
        }),
    );
    actions.append(bRe);
  }
  if (sub.sentAt)
    actions.append(
      h('p', { class: 'cl-muted' }, `Đã gửi cho học sinh lúc ${viDateTime(sub.sentAt)}.`),
    );
  panel.append(actions);
  return panel;
}

function card(sub: Submission, selected?: Set<string>, onSelect?: () => void): HTMLElement {
  const el = h('article', { class: 'cl-sub' });
  const pick =
    selected && sub.gradeKind === 'review' && !sub.sentAt
      ? h('input', {
          type: 'checkbox',
          class: 'cl-sub-pick',
          'aria-label': `Chọn bài của ${sub.student}`,
          checked: selected.has(sub.id),
        })
      : null;
  pick?.addEventListener('change', () => {
    if (pick.checked) selected!.add(sub.id);
    else selected!.delete(sub.id);
    onSelect?.();
  });
  const render = (s: Submission, open: boolean) => {
    const panelId = `sub-${s.id.replace(/[^\w-]/g, '_')}`;
    const toggle = h(
      'button',
      {
        type: 'button',
        class: 'cl-sub-head',
        'aria-expanded': String(open),
        'aria-controls': panelId,
      },
      h(
        'span',
        { class: 'cl-sub-who' },
        h('b', null, s.student),
        h('span', { class: 'cl-muted' }, `${s.title} · ${skillShort(s.skill)} · ${s.className}`),
      ),
      h(
        'span',
        { class: 'cl-sub-meta' },
        s.blind
          ? h('span', { class: 'cl-band cl-band-blind' }, 'Chấm mù')
          : s.band
          ? h('span', { class: 'cl-band' }, `Band ${s.band}`)
          : s.score
            ? h('span', { class: 'cl-band' }, s.score)
            : null,
        s.usualBand !== undefined && s.gradeKind === 'review' && !s.blind
          ? h(
              'span',
              {
                class: `cl-usual${s.confident ? ' is-ok' : ' is-off'}`,
                title: s.confident
                  ? 'Band AI gần với band thường ngày của học sinh: có thể duyệt nhanh'
                  : 'Band AI lệch nhiều so với band thường ngày: nên xem kỹ',
              },
              `thường ~${s.usualBand}`,
            )
          : null,
        submitBadge(s.status),
        s.turnedInAt ? (s.gradeKind === 'web' ? webBadge(s.gradeStatus) : gradeBadge(s.gradeKind)) : null,
        h(
          'span',
          { class: 'cl-muted cl-time' },
          s.turnedInAt ? viDateTime(s.turnedInAt) : `hạn ${viDateTime(s.dueAt)}`,
        ),
      ),
    );
    const body = h('div', { id: panelId, hidden: !open });
    if (open) body.append(detail(s, (next) => render(next, true)));
    toggle.addEventListener('click', () => render(s, !open));
    replace(el, pick ? h('div', { class: 'cl-sub-row' }, pick, toggle) : toggle, body);
  };
  render(sub, false);
  return el;
}

const hasDocFeedback = (s: Submission) => /^https:\/\/docs\.google\.com\//.test(s.feedbackFile);

/** Tên file trong zip: tên học sinh có dấu (zip ghi tên UTF-8), không có ký tự cấm. */
export function zipEntryName(s: Submission, used: Set<string>): string {
  const clean = (x: string) => x.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  const base = `${clean(s.student) || 'Hoc sinh'} - ${clean(s.skill)} - Nhận xét`;
  let name = `${base}.pdf`;
  for (let i = 2; used.has(name); i++) name = `${base} (${i}).pdf`;
  used.add(name);
  return name;
}

/**
 * 26/12: tải phiếu nhận xét PDF của mọi bài trong một bài tập, gộp thành 1 file .zip. Mỗi phiếu là một
 * lần gọi `submissions.download` (3 lần cùng lúc) nên không vướng giới hạn 6 phút của Google.
 */
function downloadAllButton(courseWorkId: string, title: string): HTMLElement {
  const b = h(
    'button',
    { type: 'button', class: 'btn', 'data-testid': 'download-all' },
    'Tải tất cả phiếu nhận xét (.zip)',
  );
  b.addEventListener('click', () => {
    void (async () => {
      const label = b.textContent ?? '';
      b.disabled = true;
      try {
        const all = await classroom<SubmissionList>('submissions.list', { view: 'all', courseWorkId });
        const subs = all.rows.filter(hasDocFeedback);
        if (!subs.length) {
          toast('Bài tập này chưa có bài nào có phiếu nhận xét.', 'error');
          return;
        }
        const files: Array<{ name: string; data: Uint8Array }> = [];
        const failed: string[] = [];
        const used = new Set<string>();
        let next = 0;
        let done = 0;
        const worker = async () => {
          while (next < subs.length) {
            const s = subs[next++];
            try {
              const r = await classroom<{ data: string }>('submissions.download', { id: s.id, format: 'pdf' });
              files.push({ name: zipEntryName(s, used), data: Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0)) });
            } catch {
              failed.push(s.student);
            }
            b.textContent = `Đang tạo ${++done}/${subs.length} phiếu…`;
          }
        };
        b.textContent = `Đang tạo 0/${subs.length} phiếu…`;
        await Promise.all([worker(), worker(), worker()]);
        if (!files.length) {
          toast('Không tạo được phiếu nào. Thử lại sau ít phút.', 'error');
          return;
        }
        files.sort((x, y) => x.name.localeCompare(y.name, 'vi'));
        const url = URL.createObjectURL(new Blob([zipStore(files) as BlobPart], { type: 'application/zip' }));
        const zipName = (title || 'Bai tap').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[\\/:*?"<>|]+/g, ' ').trim();
        const a = h('a', { href: url, download: `Nhan xet - ${zipName}.zip` });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        toast(
          `Đã tải ${files.length} phiếu.` + (failed.length ? ` Không tạo được: ${failed.join(', ')}.` : ''),
          failed.length ? 'error' : undefined,
        );
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Lỗi', 'error');
      } finally {
        b.disabled = false;
        b.textContent = label;
      }
    })();
  });
  return b;
}

export function submissionsPage(ctx: RouteContext): Node {
  const q = ctx.query;
  const view = (VIEWS.find(([v]) => v === q.get('view'))?.[0] ?? 'review') as SubmissionView;
  const filters: Record<string, string> = Object.fromEntries(
    FILTER_KEYS.map((k) => [k, q.get(k) ?? '']),
  );
  return h(
    'section',
    { class: 'page cl-page' },
    async(
      () => classroom<SubmissionList>('submissions.list', { view, ...filters }),
      (data, reload) => {
        // Chọn nhiều bài "Chờ duyệt" để duyệt (và gửi) một lần
        const selected = new Set<string>();
        const reviewable = data.rows.filter((r) => r.gradeKind === 'review' && !r.sentAt);
        const bulkCount = h('span', null, '0 bài được chọn');
        const bulkApprove = h(
          'button',
          { type: 'button', class: 'btn', disabled: true },
          'Duyệt các bài đã chọn',
        );
        const bulkSend = h(
          'button',
          { type: 'button', class: 'btn btn-primary', disabled: true },
          'Duyệt & gửi ngay',
        );
        const pickAll = h('input', { type: 'checkbox', 'aria-label': 'Chọn tất cả bài chờ duyệt' });
        // Bài AI chấm có band gần band thường ngày của học sinh (đủ 2 bài cũ): duyệt nhanh được
        const confident = reviewable.filter((r) => r.confident);
        const pickConfident = h(
          'button',
          {
            type: 'button',
            class: 'btn btn-small',
            hidden: !confident.length,
            title:
              'Chọn các bài AI chấm chắc tay: band lệch không quá 0.5 so với các bài trước của học sinh, hoặc hội đồng AI chấm thống nhất. Bài chấm từ bản chép lời, hội đồng lệch nhau hoặc cần kiểm tra tay không được chọn.',
          },
          `Chọn ${confident.length} bài AI chấm chắc tay`,
        );
        const refresh = () => {
          bulkCount.textContent = `${selected.size} bài được chọn`;
          bulkApprove.disabled = bulkSend.disabled = selected.size === 0;
          pickAll.checked = selected.size > 0 && selected.size === reviewable.length;
        };
        const list = h('div', { class: 'cl-sub-list' });
        const drawList = () =>
          replace(
            list,
            ...data.rows.map((r) => card(r, view === 'review' ? selected : undefined, refresh)),
            data.total > data.rows.length
              ? h(
                  'p',
                  { class: 'cl-muted' },
                  `Đang hiện ${data.rows.length}/${data.total} bài. Lọc theo lớp hoặc bài để xem thêm.`,
                )
              : null,
          );
        pickAll.addEventListener('change', () => {
          selected.clear();
          if (pickAll.checked) reviewable.forEach((r) => selected.add(r.id));
          drawList();
          refresh();
        });
        const bulk = async (sendNow: boolean, btn: HTMLButtonElement) => {
          if (sendNow) {
            const ok = await confirmDialog({
              title: `Gửi kết quả cho ${selected.size} học sinh?`,
              message:
                'Các bài được chọn sẽ được duyệt và gửi email ngay. Sau khi gửi không sửa được nữa.',
              confirmLabel: 'Duyệt & gửi',
              cancelLabel: 'Huỷ',
            });
            if (!ok) return;
          }
          await busy(btn, sendNow ? 'Đang gửi…' : 'Đang duyệt…', async () => {
            try {
              const r = await classroom<{ message: string }>('submissions.approveMany', {
                ids: [...selected],
                sendNow,
              });
              toast(r.message);
              reload();
            } catch (err) {
              toast(err instanceof Error ? err.message : 'Lỗi', 'error');
            }
          });
        };
        pickConfident.addEventListener('click', () => {
          selected.clear();
          confident.forEach((r) => selected.add(r.id));
          drawList();
          refresh();
        });
        bulkApprove.addEventListener('click', () => void bulk(false, bulkApprove));
        bulkSend.addEventListener('click', () => void bulk(true, bulkSend));
        const bulkBar =
          view === 'review' && reviewable.length
            ? h(
                'div',
                { class: 'cl-bulk', 'data-testid': 'bulk' },
                h('label', { class: 'cl-check' }, pickAll, ' Chọn tất cả'),
                pickConfident,
                bulkCount,
                bulkApprove,
                bulkSend,
              )
            : null;
        drawList();
        const sendAll = h(
          'button',
          { type: 'button', class: 'btn btn-primary', hidden: !data.counts.approved },
          `Gửi ${data.counts.approved} bài đã duyệt`,
        );
        sendAll.addEventListener(
          'click',
          () =>
            void busy(sendAll, 'Đang gửi…', async () => {
              try {
                const r = await classroom<{ message: string }>('submissions.sendApproved');
                toast(r.message);
                reload();
              } catch (err) {
                toast(err instanceof Error ? err.message : 'Lỗi', 'error');
              }
            }),
        );
        // Chấm ngay, không chờ khung giờ chấm: đang lọc 1 bài tập thì chỉ chấm bài tập đó
        const gradeNow = h(
          'button',
          { type: 'button', class: 'btn' },
          filters.courseWorkId ? 'Chấm ngay bài tập này' : 'Cập nhật & chấm ngay',
        );
        gradeNow.addEventListener(
          'click',
          () =>
            void busy(gradeNow, 'Đang chấm…', async () => {
              try {
                const r = await classroom<{ message: string; busy?: boolean }>(
                  'sync.now',
                  filters.courseWorkId ? { courseWorkId: filters.courseWorkId } : {},
                );
                toast(r.message, r.busy ? 'error' : undefined);
                if (!r.busy) reload();
              } catch (err) {
                toast(err instanceof Error ? err.message : 'Lỗi', 'error');
              }
            }),
        );
        const classSel = selectEl(
          'courseId',
          data.classes.map((c) => ({ value: c.id, label: c.name })),
          filters.courseId,
          'Tất cả lớp',
        );
        const cwSel = selectEl(
          'courseWorkId',
          data.assignments.map((a) => ({ value: a.id, label: `${a.title} · ${a.className}` })),
          filters.courseWorkId,
          'Tất cả bài',
        );
        const skillSel = selectEl(
          'skill',
          ['Reading', 'Listening', 'Writing', 'Speaking'].map((v) => ({ value: v, label: v })),
          filters.skill,
          'Tất cả kỹ năng',
        );
        const search = h('input', {
          type: 'search',
          name: 'q',
          value: filters.q,
          placeholder: 'Tên hoặc email HS',
        });
        const apply = () =>
          navigate(
            withQuery(
              { view },
              {
                courseId: classSel.value,
                courseWorkId: cwSel.value,
                skill: skillSel.value,
                q: search.value.trim(),
              },
            ),
          );
        classSel.addEventListener('change', apply);
        cwSel.addEventListener('change', apply);
        skillSel.addEventListener('change', apply);
        search.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') apply();
        });
        return [
          pageHeader(
            'Bài nộp',
            data.blind?.total
              ? `Duyệt Speaking và Writing, xử lý bài cần kiểm tra tay, xem ai chưa nộp. Chấm mù tuần này: ${data.blind.done}/${data.blind.total} bài.`
              : 'Duyệt Speaking và Writing, xử lý bài cần kiểm tra tay, xem ai chưa nộp.',
            gradeNow,
            sendAll,
            filters.courseWorkId
              ? downloadAllButton(
                  filters.courseWorkId,
                  data.assignments.find((a) => a.id === filters.courseWorkId)?.title ?? '',
                )
              : null,
          ),
          h(
            'nav',
            { class: 'cl-views', 'aria-label': 'Lọc bài nộp' },
            ...VIEWS.map(([v, label]) =>
              h(
                'a',
                {
                  href: `#${withQuery({ ...filters, view: v }, {})}`,
                  'aria-current': v === view ? 'page' : null,
                },
                label,
                h('span', { class: 'cl-count' }, String(data.counts[v] ?? 0)),
              ),
            ),
          ),
          h(
            'div',
            { class: 'filters' },
            field({ label: 'Lớp', control: classSel }),
            field({ label: 'Bài tập', control: cwSel }),
            field({ label: 'Kỹ năng', control: skillSel }),
            field({ label: 'Tìm học sinh', control: search }),
          ),
          bulkBar,
          data.rows.length
            ? list
            : empty(
                view === 'review'
                  ? 'Không có bài nào chờ duyệt.'
                  : 'Không có bài nào trong mục này.',
              ),
        ];
      },
      'Đang tải bài nộp…',
    ),
  );
}
