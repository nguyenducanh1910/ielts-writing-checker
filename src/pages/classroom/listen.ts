// Student › Listening heard once (27/12). The teacher ticked "Audio nghe 1 lần" when assigning: the
// Classroom post has no mp3, only a link here. The audio plays once like the real test (no pause, no
// rewind); after a lost connection or a reload it carries on from where it stopped. Once the student
// has submitted the Google Form, the audio opens with full controls for practice.
import { classroom } from '../../classroomApi';
import { h, replace } from '../../dom';
import type { RouteContext } from '../../router';
import { async, notice } from '../../ui/components';
import { pageHeader } from './ui';

export interface ListenInfo {
  title: string;
  className: string;
  dueAt: string;
  form: string;
  audio: Array<{ name: string; size: number; mime: string }>;
  state: { i: number; t: number; started: boolean; ended: boolean; unlocked: boolean };
}

const HEARTBEAT_MS = 8000;

const clock = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Download one audio file in parts (the server never hands out a Drive link). */
async function fetchAudio(
  token: string,
  i: number,
  mime: string,
  onPart: (done: number, total: number) => void,
): Promise<Blob> {
  const parts: BlobPart[] = [];
  let total = 1;
  for (let part = 0; part < total; part++) {
    let got: { data: string; parts: number } | null = null;
    for (let attempt = 0; !got; attempt++) {
      try {
        got = await classroom<{ data: string; parts: number }>('me.listen.chunk', { token, i, part });
      } catch (err) {
        if (attempt >= 2) throw err;
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
    total = got.parts;
    parts.push(Uint8Array.from(atob(got.data), (c) => c.charCodeAt(0)));
    onPart(part + 1, total);
  }
  return new Blob(parts, { type: mime || 'audio/mpeg' });
}

function localKey(token: string) {
  return `ielts.listen.${token}`;
}
function readLocal(token: string): { i: number; t: number } | null {
  try {
    const v = JSON.parse(localStorage.getItem(localKey(token)) ?? 'null') as { i: number; t: number } | null;
    return v && typeof v.i === 'number' && typeof v.t === 'number' ? v : null;
  } catch {
    return null;
  }
}
function writeLocal(token: string, i: number, t: number) {
  try {
    localStorage.setItem(localKey(token), JSON.stringify({ i, t }));
  } catch {
    /* private mode: the server copy is enough */
  }
}

function formButton(d: ListenInfo) {
  return d.form
    ? h(
        'a',
        { class: 'btn', href: d.form, target: '_blank', rel: 'noopener' },
        'Mở Google Form làm bài (tab mới)',
      )
    : null;
}

/** Practice mode: every file with normal controls. */
function practiceView(token: string, d: ListenInfo): HTMLElement {
  return h(
    'div',
    null,
    notice('success', 'Em đã nộp bài. Giờ em nghe lại bao nhiêu lần cũng được, tua và chỉnh tốc độ thoải mái.'),
    h(
      'ol',
      { class: 'pr-list' },
      ...d.audio.map((a, i) => {
        const audio = h('audio', { controls: true, preload: 'none', class: 'ls-audio' }) as HTMLAudioElement;
        audio.hidden = true;
        const load = h('button', { type: 'button', class: 'btn btn-small' }, 'Tải để nghe');
        const speed = h(
          'select',
          { 'aria-label': 'Tốc độ' },
          ...['0.75', '1', '1.25'].map((v) => h('option', { value: v, selected: v === '1' }, `${v}×`)),
        ) as HTMLSelectElement;
        speed.addEventListener('change', () => (audio.playbackRate = Number(speed.value)));
        load.addEventListener('click', () => {
          load.disabled = true;
          void fetchAudio(token, i, a.mime, (n, t) => (load.textContent = `Đang tải ${Math.round((n / t) * 100)}%…`))
            .then((blob) => {
              audio.src = URL.createObjectURL(blob);
              audio.hidden = false;
              load.remove();
            })
            .catch((err: unknown) => {
              load.disabled = false;
              load.textContent = err instanceof Error ? `Lỗi: ${err.message} — thử lại` : 'Thử lại';
            });
        });
        return h('li', null, h('b', null, a.name), ' ', speed, h('div', null, load, audio));
      }),
    ),
  );
}

/** Test mode: one pass, no pause, no rewind; resumes from the saved spot. */
function testView(token: string, d: ListenInfo, reload: () => void): HTMLElement {
  const box = h('div', { class: 'ls-test' });
  const local = readLocal(token);
  const server = d.state;
  let i = server.i;
  let t = server.t;
  if (local && (local.i > i || (local.i === i && local.t > t))) ({ i, t } = local);
  if (i >= d.audio.length) i = d.audio.length - 1;

  if (server.ended) {
    replace(
      box,
      notice(
        'info',
        'Em đã nghe xong lượt làm bài. Nộp Google Form xong, bấm nút bên dưới để mở audio luyện nghe lại.',
      ),
      h(
        'div',
        { class: 'actions' },
        formButton(d),
        h('button', { type: 'button', class: 'btn btn-primary', onclick: reload }, 'Em đã nộp Form — mở audio'),
      ),
    );
    return box;
  }

  const blobs: Blob[] = [];
  const status = h('p', { class: 'cl-muted', 'aria-live': 'polite' }, 'Đang tải audio…');
  const start = h(
    'button',
    { type: 'button', class: 'btn btn-primary', disabled: true },
    server.started || t > 0 ? `Nghe tiếp từ ${clock(t)}${d.audio.length > 1 ? ` (file ${i + 1})` : ''}` : 'Bắt đầu nghe',
  ) as HTMLButtonElement;
  const audio = h('audio', { preload: 'auto' }) as HTMLAudioElement;
  const bar = h('progress', { max: '100', value: '0', class: 'ls-bar' }) as HTMLProgressElement;
  const time = h('span', { class: 'ls-time' }, '');
  const resume = h('button', { type: 'button', class: 'btn' }, 'Tiếp tục nghe') as HTMLButtonElement;
  resume.hidden = true;
  const playing = h('div', { class: 'ls-playing' }, h('p', null, h('b', null, 'Đang phát')), bar, ' ', time, ' ', resume);
  playing.hidden = true;

  let reached = t; // furthest point heard in the current file
  let finished = false;
  let lastBeat = 0;
  const beat = (ended = false, force = false) => {
    writeLocal(token, i, reached);
    if (!force && !ended && Date.now() - lastBeat < HEARTBEAT_MS) return;
    lastBeat = Date.now();
    void classroom('me.listen.progress', { token, i, t: reached, ended }).catch(() => undefined);
  };
  const playFile = (n: number, at: number) => {
    i = n;
    reached = at;
    audio.src = URL.createObjectURL(blobs[n]);
    audio.currentTime = at;
    void audio.play().catch(() => (resume.hidden = false));
  };
  audio.addEventListener('loadedmetadata', () => {
    if (audio.currentTime < reached) audio.currentTime = reached;
  });
  audio.addEventListener('timeupdate', () => {
    if (audio.currentTime > reached) reached = audio.currentTime;
    const dur = audio.duration || 0;
    bar.value = dur ? (audio.currentTime / dur) * 100 : 0;
    time.textContent = `${d.audio.length > 1 ? `File ${i + 1}/${d.audio.length} · ` : ''}${clock(audio.currentTime)} / ${clock(dur)}`;
    beat();
  });
  // No rewinding (media keys, lock-screen controls)
  audio.addEventListener('seeking', () => {
    if (audio.currentTime < reached - 1) audio.currentTime = reached;
  });
  audio.addEventListener('pause', () => {
    if (!finished && !audio.ended) {
      resume.hidden = false;
      beat(false, true);
    }
  });
  audio.addEventListener('play', () => (resume.hidden = true));
  resume.addEventListener('click', () => void audio.play());
  audio.addEventListener('ended', () => {
    if (i + 1 < blobs.length) return playFile(i + 1, 0);
    finished = true;
    reached = audio.duration || reached;
    beat(true);
    window.removeEventListener('beforeunload', warn);
    try {
      localStorage.removeItem(localKey(token));
    } catch {
      /* ignore */
    }
    replace(
      box,
      notice('success', 'Hết audio. Em hoàn thành và bấm "Gửi" trên Google Form, rồi bấm nút bên dưới để mở audio luyện nghe lại.'),
      h(
        'div',
        { class: 'actions' },
        formButton(d),
        h('button', { type: 'button', class: 'btn btn-primary', onclick: reload }, 'Em đã nộp Form — mở audio'),
      ),
    );
  });
  const warn = (e: BeforeUnloadEvent) => {
    beat(false, true);
    e.preventDefault();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && !finished) beat(false, true);
  });

  start.addEventListener('click', () => {
    start.remove();
    playing.hidden = false;
    window.addEventListener('beforeunload', warn);
    beat(false, true);
    playFile(i, t);
  });

  replace(
    box,
    notice(
      'warning',
      'Audio chỉ phát 1 lần, không dừng, không tua (như thi thật). Mở sẵn đề và Google Form ở tab khác rồi mới bấm "Bắt đầu nghe". Lỡ mất mạng hoặc tải lại trang thì mở lại link này, audio nghe tiếp từ chỗ đang dừng.',
    ),
    h('div', { class: 'actions' }, formButton(d)),
    status,
    start,
    playing,
    audio,
  );

  void (async () => {
    try {
      const sizes = d.audio.map((a) => a.size || 1);
      const all = sizes.reduce((a, b) => a + b, 0);
      let before = 0;
      for (let n = 0; n < d.audio.length; n++) {
        blobs[n] = await fetchAudio(token, n, d.audio[n].mime, (k, total) => {
          status.textContent = `Đang tải audio ${Math.round(((before + (sizes[n] * k) / total) / all) * 100)}%…`;
        });
        before += sizes[n];
      }
      status.textContent = 'Audio đã sẵn sàng.';
      start.disabled = false;
    } catch (err) {
      replace(
        status,
        notice('error', `Không tải được audio: ${err instanceof Error ? err.message : 'lỗi'}. Tải lại trang để thử lại.`),
      );
    }
  })();
  return box;
}

export function studentListenPage(ctx: RouteContext): Node {
  const token = ctx.params.token ?? '';
  return h(
    'section',
    { class: 'container' },
    async(
      () => classroom<ListenInfo>('me.listen.get', { token }),
      (d, reload) =>
        h(
          'div',
          null,
          pageHeader(`Listening · ${d.title}`, d.className),
          d.state.unlocked ? practiceView(token, d) : testView(token, d, reload),
        ),
      'Đang mở bài nghe…',
    ),
  );
}
