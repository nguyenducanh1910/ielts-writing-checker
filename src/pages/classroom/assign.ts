// Lớp học › Giao bài: the "Giao bài" sheet as a form. Check first, then create the Forms and post to Classroom.
import { classroom } from '../../classroomApi';
import { h, replace } from '../../dom';
import {
  async,
  badge,
  busy,
  confirmDialog,
  errorBox,
  field,
  notice,
  selectEl,
  toast,
} from '../../ui/components';
import { audioUpload, previewView } from './assignPreview';
import type { AssignCheck, AssignOptions, AssignRow } from './types';
import { externalLink, pageHeader, viDateTime } from './ui';

function statusBadge(status: string): HTMLElement {
  if (/^Đã giao \(bản nháp/.test(status)) return badge('Bản nháp trên Classroom', 'warning');
  if (/^Đã giao/.test(status)) return badge('Đã giao', 'success');
  if (/^Lỗi/.test(status)) return badge('Lỗi', 'danger');
  if (/^Kiểm tra OK/.test(status)) return badge('Đã kiểm tra, chưa giao', 'info');
  return badge(status || 'Chưa xử lý');
}

/** Next session label: "L24" -> "L25". */
function nextSession(rows: AssignRow[], className: string): string {
  const nums = rows
    .filter((r) => r.className === className)
    .map((r) => Number(/^L\s*(\d+)/i.exec(r.session)?.[1]))
    .filter((n) => Number.isFinite(n) && n > 0);
  return nums.length ? `L${Math.max(...nums) + 1}` : '';
}

function defaultDue(): string {
  const d = new Date(Date.now() + 3 * 86400e3);
  d.setHours(18, 0, 0, 0);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T18:00`;
}

function historyList(rows: AssignRow[]): HTMLElement {
  if (!rows.length) return h('p', { class: 'cl-muted' }, 'Chưa giao bài nào từ sheet "Giao bài".');
  return h(
    'ul',
    { class: 'cl-history' },
    ...rows.map((r) =>
      h(
        'li',
        null,
        h(
          'div',
          { class: 'cl-history-head' },
          h('b', null, `${r.session} · ${r.type}`),
          statusBadge(r.status),
        ),
        h('p', { class: 'cl-muted' }, `${r.className} · hạn ${viDateTime(r.dueAt)}`),
        /^Lỗi/.test(r.status)
          ? h('p', { class: 'cl-danger' }, r.status.replace(/^Lỗi:\s*/, ''))
          : null,
        h(
          'p',
          { class: 'cl-links' },
          r.link ? externalLink(r.link, 'Mở trên Classroom ↗') : null,
          r.folder ? externalLink(r.folder, 'Thư mục đề ↗') : null,
        ),
        r.detail
          ? h(
              'details',
              null,
              h('summary', null, 'Chi tiết'),
              h('pre', { class: 'cl-pre' }, r.detail),
            )
          : null,
      ),
    ),
  );
}

export function assignPage(): Node {
  return h(
    'section',
    { class: 'page cl-page' },
    async(
      () =>
        Promise.all([
          classroom<AssignOptions>('assign.options'),
          classroom<{ rows: AssignRow[] }>('assign.list'),
        ]),
      ([opt, list], reload) => {
        const cls = selectEl(
          'className',
          opt.classes.map((c) => ({ value: c.name, label: c.name })),
          opt.classes[0]?.name ?? '',
        );
        const session = h('input', {
          name: 'session',
          required: true,
          placeholder: 'VD: L25',
          value: nextSession(list.rows, cls.value),
        });
        cls.addEventListener('change', () => {
          session.value = nextSession(list.rows, cls.value);
        });
        const type = selectEl(
          'type',
          opt.types.map((t) => ({ value: t, label: t })),
          opt.types[0] ?? '',
        );
        const folder = h('input', {
          name: 'folder',
          type: 'url',
          required: true,
          placeholder: 'https://drive.google.com/drive/folders/…',
        });
        const due = h('input', {
          name: 'dueAt',
          type: 'datetime-local',
          required: true,
          value: defaultDue(),
        });
        const note = h('textarea', {
          name: 'note',
          rows: '3',
          placeholder: 'Không bắt buộc. Hiện ở cuối phần hướng dẫn trên Classroom.',
        });
        const publish = h('input', { type: 'checkbox', name: 'publish', checked: true });
        const listenOnce = h('input', { type: 'checkbox', name: 'listenOnce' }) as HTMLInputElement;
        const listenOnceBox = h(
          'label',
          { class: 'cl-check' },
          listenOnce,
          ' Listening: audio nghe 1 lần — không đính kèm file nghe trên Classroom; học sinh nghe trên web 1 lần (không dừng, không tua), nộp Form xong mới nghe lại được',
        );
        const speakPractice = h('input', {
          type: 'checkbox',
          name: 'speakPractice',
          checked: true,
        }) as HTMLInputElement;
        // Bài luyện từng phần Writing: chọn phần cần viết cho từng Task (để trống = cả bài)
        const partSel = (n: 1 | 2) =>
          selectEl(
            `writingPart${n}`,
            (opt.writingParts?.[n] ?? []).map((x) => ({
              value: x.id,
              label: x.sentence ? x.label : `${x.label} (${x.words} từ)`,
            })),
            '',
            'Cả bài',
          );
        const part1 = partSel(1);
        const part2 = partSel(2);
        const partsBox = h(
          'fieldset',
          { class: 'cl-parts', hidden: true },
          h('legend', null, 'Writing: luyện từng phần hoặc viết câu (không bắt buộc)'),
          h(
            'div',
            { class: 'grid-2' },
            field({ label: 'Task 1', control: part1 }),
            field({ label: 'Task 2', control: part2 }),
          ),
          h(
            'p',
            { class: 'hint' },
            '"Viết câu": trong file đề, đánh số từng yêu cầu (1. 2. 3.…) và để dòng trống bên dưới; học sinh viết một câu ngay dưới mỗi yêu cầu. Chấm 1 điểm mỗi câu, gồm 5 phần, mỗi phần 0,2. Bấm "Kiểm tra trước" để xem hệ thống đọc được những câu nào.',
          ),
          h(
            'p',
            { class: 'hint' },
            'Chọn một phần thì học sinh chỉ cần viết phần đó. AI nhận xét theo tiêu chí của phần (Đạt / Gần đạt / Chưa đạt), không cho band IELTS, không gửi lên web chấm Writing; bài vào mục "Chờ duyệt" như Speaking. Task nào không có trong file đề thì bỏ qua.',
          ),
        );
        const showParts = () => {
          partsBox.hidden =
            !opt.writingParts || !(opt.writingTypes ?? []).includes(type.value);
        };
        type.addEventListener('change', showParts);
        showParts();
        const showListen = () => {
          listenOnceBox.hidden = !(opt.listeningTypes ?? []).includes(type.value);
          if (listenOnceBox.hidden) listenOnce.checked = false;
        };
        type.addEventListener('change', showListen);
        showListen();
        const result = h('div', { class: 'cl-assign-result', 'aria-live': 'polite' });
        const payload = () => ({
          className: cls.value,
          session: session.value.trim(),
          type: type.value,
          folder: folder.value.trim(),
          dueAt: due.value,
          note: note.value,
          publish: publish.checked,
          speakPractice: speakPractice.checked,
          listenOnce: listenOnce.checked,
          writingParts: partsBox.hidden ? {} : { 1: part1.value, 2: part2.value },
        });
        const valid = () => {
          if (!session.value.trim()) return 'Nhập tên buổi (VD: L25).';
          if (!/drive\.google\.com/.test(folder.value))
            return 'Dán link thư mục Google Drive chứa đề.';
          if (!due.value) return 'Chọn hạn nộp.';
          return '';
        };
        const check = h('button', { type: 'button', class: 'btn' }, 'Kiểm tra trước');
        const create = h('button', { type: 'button', class: 'btn btn-primary' }, 'Giao bài');
        const runCheck = () => {
          const msg = valid();
          if (msg) return replace(result, notice('warning', msg));
          void busy(check, 'Đang đọc thư mục…', async () => {
            try {
              const r = await classroom<AssignCheck>('assign.check', payload());
              const warnings = r.warnings.filter(
                (w) => !(r.preview?.missingAudio && /chưa có file nghe/i.test(w)),
              );
              replace(
                result,
                notice(
                  warnings.length || r.preview?.missingAudio ? 'warning' : 'success',
                  h('b', null, 'Thư mục hợp lệ. '),
                  h('pre', { class: 'cl-pre' }, r.summary),
                  warnings.length ? h('ul', null, ...warnings.map((w) => h('li', null, w))) : null,
                  r.preview?.missingAudio ? audioUpload(folder.value.trim(), runCheck) : null,
                ),
                r.preview ? previewView(r.preview) : null,
              );
            } catch (err) {
              replace(result, errorBox(err));
            }
          });
        };
        check.addEventListener('click', runCheck);
        create.addEventListener('click', async () => {
          const msg = valid();
          if (msg) return replace(result, notice('warning', msg));
          const p = payload();
          const ok = await confirmDialog({
            title: `Giao ${p.session} ${p.type}?`,
            message: `Hệ thống sẽ tạo Google Form, lưu đáp án và ${p.publish ? 'đăng ngay cho học sinh' : 'tạo bản nháp trên Classroom'} lớp ${p.className}. Việc này mất khoảng 1–2 phút.`,
            confirmLabel: p.publish ? 'Giao ngay' : 'Tạo bản nháp',
            cancelLabel: 'Huỷ',
          });
          if (!ok) return;
          replace(
            result,
            notice('info', 'Đang tạo Form và đăng lên Classroom… Đừng đóng trang này.'),
          );
          await busy(create, 'Đang giao…', async () => {
            try {
              const r = await classroom<{ status: string; link: string; summary: string }>(
                'assign.create',
                p,
              );
              replace(
                result,
                notice(
                  'success',
                  h('b', null, r.status),
                  r.link ? h('p', null, externalLink(r.link, 'Mở bài trên Classroom ↗')) : null,
                  h('pre', { class: 'cl-pre' }, r.summary),
                ),
              );
              toast('Đã giao bài.');
              folder.value = '';
              setTimeout(reload, 1500);
            } catch (err) {
              replace(result, errorBox(err));
            }
          });
        });
        return [
          pageHeader(
            'Giao bài',
            'Thay cho sheet "Giao bài": chọn lớp, dán link thư mục đề, chọn hạn nộp.',
          ),
          h(
            'div',
            { class: 'cl-grid' },
            h(
              'form',
              { class: 'card cl-form', onsubmit: (e: Event) => e.preventDefault() },
              h(
                'div',
                { class: 'grid-2' },
                field({ label: 'Lớp', control: cls }),
                field({
                  label: 'Buổi',
                  control: session,
                  hint: 'Tiêu đề trên Classroom = Buổi + loại (VD "L25 RW").',
                }),
              ),
              h(
                'div',
                { class: 'grid-2' },
                field({ label: 'Loại bài', control: type }),
                field({ label: 'Hạn nộp', control: due, hint: `Giờ ${opt.timeZone}` }),
              ),
              field({
                label: 'Link thư mục Drive',
                control: folder,
                hint: "Thư mục chứa đề Word/PDF, file nghe, Teacher's Book. Tên file cần có chữ Reading / Listening / Writing / Speaking.",
              }),
              h(
                'p',
                { class: 'hint' },
                h(
                  'a',
                  { href: './templates/TeacherBook-mau.docx', download: 'TeacherBook-mau.docx' },
                  "Tải file mẫu Teacher's Book (Word)",
                ),
                ' — soạn theo mẫu này thì hệ thống đọc được đủ đáp án, giải thích, độ khó và thang đánh giá.',
                h('br'),
                h(
                  'a',
                  {
                    href: './templates/Writing-2-task-mau.docx',
                    download: 'Writing-2-task-mau.docx',
                  },
                  'Tải file mẫu đề Writing 2 Task (Word)',
                ),
                ' — giữ nguyên các dòng "WRITING TASK 1/2" và "TASK 1/2 – Answer"; bấm "Kiểm tra trước" để xem đáp án và đề hệ thống đọc được (đáp án nghi sai được tô đỏ).',
              ),
              partsBox,
              field({ label: 'Ghi chú thêm cho học sinh', control: note }),
              h(
                'label',
                { class: 'cl-check' },
                publish,
                ' Đăng ngay cho học sinh (bỏ chọn: tạo bản nháp để bạn xem lại trên Classroom)',
              ),
              listenOnceBox,
              h(
                'label',
                { class: 'cl-check' },
                speakPractice,
                ' Bài có Speaking: cho học sinh luyện trước các câu hỏi trong phòng luyện nói trên web (tới hạn nộp)',
              ),
              h('div', { class: 'actions' }, check, create),
              result,
            ),
            h('aside', null, h('h2', null, 'Đã giao gần đây'), historyList(list.rows)),
          ),
          speakPromptsSection(opt.classes.map((c) => c.name)),
        ];
      },
      'Đang tải…',
    ),
  );
}

interface SpeakPrompt {
  id: string;
  className: string;
  part: string;
  question: string;
  from: string;
  to: string;
  source: string;
  active: boolean;
}

const dmy = (iso: string) =>
  iso ? new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' }) : '';

/** "Đề luyện nói": the teacher's own questions for the Speaking practice room, by class and dates. */
function speakPromptsSection(classes: string[]): HTMLElement {
  const listBox = h('div', { 'aria-live': 'polite' });
  const loadList = async () => {
    try {
      const r = await classroom<{ rows: SpeakPrompt[] }>('speakprompts.list');
      replace(
        listBox,
        r.rows.length
          ? h(
              'table',
              { class: 'cl-table' },
              h(
                'thead',
                null,
                h('tr', null, ...['Lớp', 'Part', 'Câu hỏi', 'Thời gian', 'Nguồn', ''].map((t) => h('th', null, t))),
              ),
              h(
                'tbody',
                null,
                ...r.rows.map((q) => {
                  const del = h('button', { type: 'button', class: 'btn btn-small' }, 'Xoá');
                  del.addEventListener('click', async () => {
                    del.disabled = true;
                    try {
                      await classroom('speakprompts.delete', { id: q.id });
                      void loadList();
                    } catch (err) {
                      del.disabled = false;
                      toast(err instanceof Error ? err.message : 'Không xoá được.');
                    }
                  });
                  return h(
                    'tr',
                    { class: q.active ? '' : 'cl-muted' },
                    h('td', null, q.className),
                    h('td', null, q.part),
                    h('td', { class: 'cl-pre-line' }, q.question),
                    h('td', null, `${dmy(q.from)} → ${q.to ? dmy(q.to) : 'không hạn'}`),
                    h('td', null, q.source),
                    h('td', null, del),
                  );
                }),
              ),
            )
          : h('p', { class: 'hint' }, 'Chưa có câu hỏi nào. Học sinh đang luyện câu forecast.'),
      );
    } catch (err) {
      replace(listBox, errorBox(err));
    }
  };
  const cls = selectEl(
    'spClass',
    ['Tất cả', ...classes].map((c) => ({ value: c, label: c === 'Tất cả' ? 'Tất cả các lớp' : c })),
    'Tất cả',
  );
  const part = selectEl(
    'spPart',
    ['Part 1', 'Part 2', 'Part 3'].map((p) => ({ value: p, label: p })),
    'Part 1',
  );
  const today = new Date();
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const from = h('input', { type: 'date', name: 'spFrom', value: iso(today) }) as HTMLInputElement;
  const to = h('input', {
    type: 'date',
    name: 'spTo',
    value: iso(new Date(today.getTime() + 7 * 86400e3)),
  }) as HTMLInputElement;
  const text = h('textarea', {
    name: 'spText',
    rows: 5,
    placeholder:
      'Part 1 / Part 3: mỗi dòng 1 câu hỏi.\nPart 2: cả ô là 1 đề, VD:\nDescribe a place you visited recently.\nYou should say: where it is / when you went / what you did\nand explain why you liked it.',
  }) as HTMLTextAreaElement;
  const msg = h('div', { 'aria-live': 'polite' });
  const save = h('button', { type: 'button', class: 'btn btn-primary' }, 'Thêm vào phòng luyện nói');
  save.addEventListener('click', () => {
    if (!text.value.trim()) return replace(msg, notice('warning', 'Nhập câu hỏi.'));
    void busy(save, 'Đang lưu…', async () => {
      try {
        const r = await classroom<{ added: number }>('speakprompts.save', {
          className: cls.value,
          part: part.value,
          text: text.value,
          from: from.value ? `${from.value}T00:00` : '',
          to: to.value ? `${to.value}T23:59` : '',
        });
        text.value = '';
        replace(msg, notice('success', `Đã thêm ${r.added} câu cho ${cls.value === 'Tất cả' ? 'tất cả các lớp' : 'lớp ' + cls.value}.`));
        void loadList();
      } catch (err) {
        replace(msg, errorBox(err));
      }
    });
  });
  void loadList();
  return h(
    'section',
    { class: 'card cl-speak-prompts', dataset: { testid: 'speak-prompts' } },
    h('h2', null, 'Đề luyện nói (phòng luyện nói trên web)'),
    h(
      'p',
      { class: 'hint' },
      'Học sinh lớp được chọn thấy câu của thầy trước câu forecast, trong khoảng ngày đã chọn. Điểm ở phòng luyện chỉ để tham khảo; mỗi em tối đa 5 lượt chấm/ngày.',
    ),
    h(
      'div',
      { class: 'grid-2' },
      field({ label: 'Lớp', control: cls }),
      field({ label: 'Part', control: part }),
    ),
    h(
      'div',
      { class: 'grid-2' },
      field({ label: 'Từ ngày', control: from }),
      field({ label: 'Đến ngày (để trống: không hạn)', control: to }),
    ),
    field({ label: 'Câu hỏi', control: text }),
    h('div', { class: 'actions' }, save),
    msg,
    listBox,
  );
}
