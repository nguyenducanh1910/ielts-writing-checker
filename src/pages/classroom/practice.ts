// Student › Luyện thêm: this week's practice made for this student only — redo the Reading /
// Listening questions they got wrong, answer 3 forecast Speaking questions out loud (recorded
// in the browser, scored by AI, at most 5 a day), and dictation (checked word by word).
import { classroom } from '../../classroomApi';
import { h, replace } from '../../dom';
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
  speaking?: Array<{ part: string; topic: string; question: string; teacher?: boolean }>;
  dictation?: Array<{ id: string; topic: string; band: string; words: number }>;
  /** 26/12: the speaking room and dictation are off unless the teacher turns them on. */
  showSpeaking?: boolean;
  showDictation?: boolean;
  speakingLeft?: number;
  speakingPerDay?: number;
}

interface SpeakResult {
  band: number;
  FC: number;
  LR: number;
  GRA: number;
  P: number;
  transcript: string;
  tips: string[];
  better: string;
  left: number;
}

interface DictResult {
  words: Array<{ word: string; ok: boolean }>;
  right: number;
  total: number;
  percent: number;
}

const band1 = (n: number) => (Number.isFinite(n) ? n.toFixed(1) : '–');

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

function pickMime(): string {
  const want = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
  const MR = (window as unknown as { MediaRecorder?: { isTypeSupported(t: string): boolean } })
    .MediaRecorder;
  return want.find((t) => MR?.isTypeSupported?.(t)) ?? '';
}

function blobToBase64(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

function speakCard(
  x: NonNullable<PracticePlan['speaking']>[number],
  left: { n: number },
  onLeft: () => void,
): HTMLElement {
  const out = h('div', { 'aria-live': 'polite' });
  const btn = h('button', { type: 'button', class: 'btn btn-primary btn-small' }, 'Bắt đầu ghi âm');
  let rec: MediaRecorder | null = null;
  let chunks: Blob[] = [];
  let timer = 0;
  const stop = () => rec?.state === 'recording' && rec.stop();
  btn.addEventListener('click', async () => {
    if (rec?.state === 'recording') return stop();
    if (left.n <= 0) {
      replace(out, notice('warning', 'Hôm nay em đã dùng hết lượt chấm. Mai em luyện tiếp nhé!'));
      return;
    }
    const mime = pickMime();
    if (!mime || !navigator.mediaDevices?.getUserMedia) {
      replace(out, notice('error', 'Trình duyệt này không ghi âm được. Em thử Chrome hoặc Safari mới nhé.'));
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      replace(out, notice('error', 'Em cần cho phép trang dùng micro để ghi âm.'));
      return;
    }
    chunks = [];
    rec = new MediaRecorder(stream, { mimeType: mime });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = async () => {
      clearTimeout(timer);
      stream.getTracks().forEach((t) => t.stop());
      btn.textContent = 'Ghi âm lại';
      btn.disabled = true;
      replace(out, h('p', { class: 'cl-muted' }, 'AI đang nghe và chấm… (khoảng 20–40 giây)'));
      try {
        const blob = new Blob(chunks, { type: mime.split(';')[0] });
        const res = await classroom<SpeakResult>('me.speak', {
          part: x.part,
          question: x.question,
          teacher: Boolean(x.teacher),
          mime: blob.type,
          audio: await blobToBase64(blob),
        });
        left.n = res.left;
        onLeft();
        replace(
          out,
          h(
            'div',
            { class: 'pr-result' },
            h(
              'p',
              null,
              h('b', null, `Band ước lượng ${band1(res.band)}`),
              ` (FC ${band1(res.FC)} · LR ${band1(res.LR)} · GRA ${band1(res.GRA)} · P ${band1(res.P)})`,
            ),
            res.tips.length ? h('ul', null, ...res.tips.map((t) => h('li', null, t))) : null,
            res.better ? h('p', null, h('b', null, 'Nói thế này hay hơn: '), h('i', null, res.better)) : null,
            res.transcript
              ? h('details', null, h('summary', null, 'AI nghe được'), h('p', null, res.transcript))
              : null,
            h('p', { class: 'cl-muted' }, 'Điểm ở phòng luyện chỉ để tham khảo, không vào bảng điểm.'),
          ),
        );
      } catch (err) {
        replace(out, notice('error', err instanceof Error ? err.message : 'Chưa chấm được.'));
      } finally {
        btn.disabled = false;
      }
    };
    rec.start();
    btn.textContent = 'Dừng và chấm';
    replace(out, h('p', { class: 'pr-rec' }, '● Đang ghi âm… (tối đa 3 phút)'));
    timer = window.setTimeout(stop, 180000);
  });
  return h(
    'li',
    { class: 'pr-card' },
    h(
      'div',
      { class: 'cl-muted' },
      x.teacher ? h('b', { class: 'pr-teacher' }, 'Đề thầy ra · ') : null,
      `${x.part} · ${x.topic}`,
    ),
    h('p', { class: 'pr-q' }, x.question || x.topic),
    btn,
    out,
  );
}

function dictCard(d: NonNullable<PracticePlan['dictation']>[number]): HTMLElement {
  const audio = h('audio', { controls: true, preload: 'none' }) as HTMLAudioElement;
  const load = h('button', { type: 'button', class: 'btn btn-small' }, 'Tải đoạn nghe');
  load.addEventListener('click', async () => {
    load.disabled = true;
    load.textContent = 'Đang tải…';
    try {
      const a = await classroom<{ mime: string; data: string }>('me.dictation.audio', { id: d.id });
      audio.src = `data:${a.mime};base64,${a.data}`;
      load.remove();
      void audio.play().catch(() => undefined);
    } catch (err) {
      load.disabled = false;
      load.textContent = 'Tải lại';
      replace(out, notice('error', err instanceof Error ? err.message : 'Không tải được.'));
    }
  });
  const text = h('textarea', { rows: 4, placeholder: 'Nghe rồi gõ lại đúng từng từ…' }) as HTMLTextAreaElement;
  const out = h('div', { 'aria-live': 'polite' });
  const check = h('button', { type: 'button', class: 'btn btn-primary btn-small' }, 'Chấm');
  check.addEventListener('click', async () => {
    if (!text.value.trim()) return;
    check.disabled = true;
    try {
      const r = await classroom<DictResult>('me.dictation.check', { id: d.id, text: text.value });
      replace(
        out,
        h('p', null, h('b', null, `Đúng ${r.right}/${r.total} từ (${r.percent}%)`)),
        h(
          'p',
          { class: 'pr-diff' },
          ...r.words.map((w) =>
            h('span', { class: w.ok ? '' : 'pr-miss' }, w.word + ' '),
          ),
        ),
        h('p', { class: 'cl-muted' }, 'Chữ đỏ là từ em nghe sai hoặc bỏ sót. Nghe lại đoạn đó vài lần nhé.'),
      );
    } catch (err) {
      replace(out, notice('error', err instanceof Error ? err.message : 'Chưa chấm được.'));
    } finally {
      check.disabled = false;
    }
  });
  return h(
    'li',
    { class: 'pr-card' },
    h('div', { class: 'cl-muted' }, `${d.topic} · band ${d.band} · ${d.words} từ`),
    load,
    audio,
    text,
    check,
    out,
  );
}

export function practiceContent(d: PracticePlan): HTMLElement[] {
  if (!d.matched)
    return [
      pageHeader('Luyện thêm', ''),
      notice('warning', 'Chưa tìm thấy bài tập của em. Hãy đăng nhập bằng đúng email em dùng trên Google Classroom.'),
    ];
  const left = { n: d.speakingLeft ?? 0 };
  const leftLine = h('p', { class: 'cl-muted' });
  const showLeft = () =>
    replace(leftLine, `Hôm nay em còn ${left.n}/${d.speakingPerDay ?? 5} lượt chấm nói.`);
  showLeft();
  const errs = (d.errors ?? []).map((e) => `${e.label} (${e.count})`).join(', ');
  return [
    pageHeader('Luyện thêm của em', `Tuần ${(d.week ?? '').slice(5)} · bài riêng cho ${d.name ?? 'em'}`),
    h(
      'p',
      null,
      d.weakest ? `Kỹ năng em cần ưu tiên: ${d.weakest}. ` : '',
      errs ? `Lỗi em hay gặp: ${errs}.` : '',
    ),
    h('h2', null, `1. Làm lại câu em sai (${d.redo?.length ?? 0})`),
    d.redo?.length
      ? h('ol', { class: 'pr-list' }, ...d.redo.map(redoCard))
      : empty('3 tuần qua em không sai câu Reading/Listening nào đã có kết quả. Tốt lắm!'),
    ...(d.showSpeaking === false
      ? []
      : [
          h('h2', null, '2. Luyện nói (AI chấm ngay)'),
          leftLine,
          d.speaking?.length
            ? h('ol', { class: 'pr-list' }, ...d.speaking.map((x) => speakCard(x, left, showLeft)))
            : empty('Chưa có câu hỏi forecast.'),
        ]),
    ...(d.showDictation === false
      ? []
      : [
          h('h2', null, `${d.showSpeaking === false ? 2 : 3}. Chép chính tả Listening`),
          d.dictation?.length
            ? h('ol', { class: 'pr-list' }, ...d.dictation.map(dictCard))
            : empty('Tuần này chưa có đoạn chép chính tả mới.'),
        ]),
  ];
}

export function studentPracticePage(): Node {
  return async(
    () => classroom<PracticePlan>('me.practice'),
    (d) => h('div', { class: 'cl-page' }, ...practiceContent(d)),
    'Đang chuẩn bị bài luyện của em…',
  );
}
