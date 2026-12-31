// Student › Luyện thêm: this week's practice made for this student only — redo the Reading /
// Listening questions they got wrong. (The speaking room and dictation were removed on 31/12.)
import { classroom } from '../../classroomApi';
import { h } from '../../dom';
import { async, empty, notice } from '../../ui/components';
import { pageHeader } from './ui';

export interface PracticePlan {
  matched: boolean;
  email: string;
  name?: string;
  week?: string;
  weakest?: string;
  errors?: Array<{ label: string; count: number }>;
  redo?: Array<{
    title: string;
    skill: string;
    q: number;
    question: string;
    given: string;
    key: string;
    err: string;
    explanation: string;
  }>;
}

function redoCard(x: NonNullable<PracticePlan['redo']>[number]): HTMLElement {
  const answer = h(
    'div',
    { class: 'pr-answer', hidden: true },
    h('p', null, 'Lần trước em chọn: ', h('s', null, x.given || '(bỏ trống)'), ' → đáp án: ', h('b', null, x.key)),
    x.explanation ? h('pre', { class: 'pr-expl' }, x.explanation) : null,
  );
  const show = h('button', { type: 'button', class: 'btn btn-small' }, 'Xem đáp án');
  show.addEventListener('click', () => {
    answer.hidden = !answer.hidden;
    show.textContent = answer.hidden ? 'Xem đáp án' : 'Ẩn đáp án';
  });
  return h(
    'li',
    { class: 'pr-card' },
    h('div', { class: 'cl-muted' }, `${x.title} · ${x.skill} · câu ${x.q}${x.err ? ` · ${x.err}` : ''}`),
    h('p', null, x.question || 'Mở lại đề bài trên Classroom và làm lại câu này.'),
    h('p', { class: 'cl-muted' }, 'Tự trả lời lại trước, rồi mới bấm xem đáp án.'),
    show,
    answer,
  );
}

export function practiceContent(d: PracticePlan): HTMLElement[] {
  if (!d.matched)
    return [
      pageHeader('Luyện thêm', ''),
      notice('warning', 'Chưa tìm thấy bài tập của em. Hãy đăng nhập bằng đúng email em dùng trên Google Classroom.'),
    ];
  const errs = (d.errors ?? []).map((e) => `${e.label} (${e.count})`).join(', ');
  return [
    pageHeader('Luyện thêm của em', `Tuần ${(d.week ?? '').slice(5)} · bài riêng cho ${d.name ?? 'em'}`),
    h(
      'p',
      null,
      d.weakest ? `Kỹ năng em cần ưu tiên: ${d.weakest}. ` : '',
      errs ? `Lỗi em hay gặp: ${errs}.` : '',
    ),
    h('h2', null, `Làm lại câu em sai (${d.redo?.length ?? 0})`),
    d.redo?.length
      ? h('ol', { class: 'pr-list' }, ...d.redo.map(redoCard))
      : empty('3 tuần qua em không sai câu Reading/Listening nào đã có kết quả. Tốt lắm!'),
  ];
}

export function studentPracticePage(): Node {
  return async(
    () => classroom<PracticePlan>('me.practice'),
    (d) => h('div', { class: 'cl-page' }, ...practiceContent(d)),
    'Đang chuẩn bị bài luyện của em…',
  );
}
