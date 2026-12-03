// Chấm tự động (miễn phí): khoá Gemini API, model, số bài mẫu mỗi lần chấm, band descriptors.
// Claude vẫn chấm bản đầu qua Claude.ai Project (chép–dán); Gemini chấm độc lập và đối chiếu.
import { CALIBRATE_MIN_BIAS, CALIBRATE_MIN_SAMPLES } from '../../../shared/aiScoring';
import { CRITERIA, criterionLabel, type TaskType } from '../../../shared/constants';
import { api, ApiClientError } from '../../api';
import { h, replace } from '../../dom';
import { async, busy, errorBox, field, link, notice, page } from '../../ui/components';
import type { AiSettings } from './types';

export function aiSetupPage(): Node {
  return page(
    'Chấm tự động (Gemini)',
    async(
      () => api<AiSettings>('admin.ai.settings'),
      (data, reload) => {
        const key = h('input', {
          type: 'password',
          name: 'geminiKey',
          autocomplete: 'off',
          placeholder: data.hasGeminiKey ? 'Đã lưu — để trống nếu không đổi' : 'AIza…',
        });
        const model = h('input', { type: 'text', name: 'geminiModel', value: data.geminiModel });
        const samples = h('input', {
          type: 'number',
          name: 'samplesPerPrompt',
          min: '0',
          max: '8',
          value: String(data.samplesPerPrompt),
        });
        const autoDraft = h('input', { type: 'checkbox', name: 'autoDraft' });
        autoDraft.checked = data.autoDraft;
        const autoSend = h('input', {
          type: 'number',
          name: 'autoSendHours',
          min: '0',
          max: '720',
          value: String(data.autoSendHours ?? 24),
        });
        const calibrate = h('input', { type: 'checkbox', name: 'calibrate' });
        calibrate.checked = data.calibrate;
        const rubric = h('textarea', { name: 'rubric', rows: '10', maxlength: '45000' });
        rubric.value = data.rubric;
        // AI dự phòng: một ô khoá + một ô model cho mỗi AI
        const backups = (data.backups ?? []).map((b) => {
          const k = h('input', {
            type: 'password',
            name: `key_${b.id}`,
            autocomplete: 'off',
            placeholder: b.hasKey ? 'Đã lưu — để trống nếu không đổi' : 'Dán khoá vào đây',
          });
          const m = h('input', { type: 'text', name: `model_${b.id}`, value: b.model });
          const clear = h('input', { type: 'checkbox', name: `clear_${b.id}` });
          return { b, k, m, clear };
        });
        const status = h('div', { 'aria-live': 'polite' });
        const save = h('button', { type: 'button', class: 'btn btn-primary' }, 'Lưu cài đặt');
        save.addEventListener('click', () =>
          busy(save, 'Đang lưu…', async () => {
            try {
              const keyText = key.value.replace(/\s+/g, '');
              await api('admin.ai.saveSettings', {
                ...(keyText ? { geminiKey: keyText } : {}),
                geminiModel: model.value.trim(),
                samplesPerPrompt: Number(samples.value),
                autoDraft: autoDraft.checked,
                calibrate: calibrate.checked,
                autoSendHours: Math.max(0, Math.round(Number(autoSend.value) || 0)),
                rubric: rubric.value,
                ...Object.fromEntries(
                  backups.flatMap(({ b, k, m, clear }) => {
                    const kt = k.value.replace(/\s+/g, '');
                    return [
                      ...(kt ? [[`key_${b.id}`, kt]] : []),
                      ...(clear.checked ? [[`clear_${b.id}`, true]] : []),
                      [`model_${b.id}`, m.value.trim() === b.defaultModel ? '' : m.value.trim()],
                    ];
                  }),
                ),
              });
              key.value = '';
              reload();
            } catch (err) {
              replace(status, saveError(err));
            }
          }),
        );
        const test = h('button', { type: 'button', class: 'btn' }, 'Kiểm tra kết nối');
        test.addEventListener('click', () =>
          busy(test, 'Đang kiểm tra…', async () => {
            try {
              const r = await api<{
                gemini: { ok: boolean; message: string };
                backups?: Array<{ name: string; ok: boolean; message: string }>;
              }>('admin.ai.test');
              replace(
                status,
                notice(
                  r.gemini.ok ? 'success' : 'error',
                  r.gemini.message.startsWith('Gemini')
                    ? r.gemini.message
                    : `Gemini: ${r.gemini.message}`,
                ),
                ...(r.backups ?? []).map((x) =>
                  notice(
                    x.ok ? 'success' : 'error',
                    x.message.startsWith(x.name) ? x.message : `${x.name}: ${x.message}`,
                  ),
                ),
              );
            } catch (err) {
              replace(status, errorBox(err));
            }
          }),
        );
        const j = data.jobs;
        return [
          h(
            'ol',
            { class: 'card prose' },
            h(
              'li',
              null,
              'Chép bài sang Claude Project như cũ: “Copy for Claude” (từng bài) hoặc “Copy batch” (tối đa 5 bài Task 2), rồi dán câu trả lời của Claude về web.',
            ),
            h(
              'li',
              null,
              'Bấm “Bắt đầu chấm (Gemini)” trên trang chấm, hoặc “Gemini chấm & đối chiếu” trên hàng chờ cho nhiều bài: Gemini chấm độc lập rồi đối chiếu với bản của Claude, có tính độ lệch điểm của từng công cụ so với thầy.',
            ),
            h(
              'li',
              null,
              'Bài Writing từ Google Classroom: nếu bật “Tự chấm nháp bài mới”, Gemini chấm ngay khi bài vào hàng chờ; thầy mở trang chấm là thấy điểm và lỗi đã điền sẵn. Chưa dán bản Claude cũng chấm được (Gemini chấm một mình).',
            ),
            h(
              'li',
              null,
              data.autoSendHours > 0
                ? `Kết quả đối chiếu được điền sẵn vào form. Thầy duyệt, sửa rồi bấm gửi như bình thường. Bài thầy chưa gửi sau ${data.autoSendHours} giờ kể từ lúc học viên nộp sẽ được hệ thống tự gửi (dùng form thầy đã lưu nếu đủ 4 điểm, nếu không thì dùng bản AI chấm). Bài tự gửi không dùng làm bài mẫu; thầy vẫn mở ra sửa và gửi lại được.`
                : 'Kết quả đối chiếu được điền sẵn vào form. Thầy duyệt, sửa rồi bấm gửi như bình thường — hệ thống không tự gửi cho học viên.',
            ),
            h(
              'li',
              null,
              `Bài đã gửi điểm tự thành bài mẫu chuẩn (đang có ${data.sampleCount} bài). Mỗi lần chấm, Gemini dùng ${data.samplesPerPrompt} bài mẫu gần nhất cùng dạng. Bỏ tick “Use as calibration sample” để loại một bài.`,
            ),
          ),
          data.jobsReady
            ? null
            : notice(
                'warning',
                'Cần chạy hàm setup() một lần trong dự án Apps Script của web Writing (thêm bảng AiJobs và cột mới) rồi tải lại trang.',
              ),
          j.queued || j.running || j.failed
            ? notice(
                j.failed ? 'warning' : 'info',
                `Hàng chờ AI: ${j.queued} chờ, ${j.running} đang chấm, ${j.failed} lỗi.`,
              )
            : null,
          h(
            'div',
            { class: 'card' },
            field({
              label: data.hasGeminiKey ? 'Khoá Gemini API — đã lưu ✓' : 'Khoá Gemini API — chưa có',
              control: key,
              hint: 'Tạo miễn phí tại aistudio.google.com → Get API key. Khoá chỉ lưu trong Apps Script, không hiện lại trên web. Lưu ý: với khoá miễn phí, Google có thể dùng nội dung gửi lên để cải thiện sản phẩm.',
            }),
            field({
              label: 'Model Gemini',
              control: model,
              hint: 'Mặc định gemini-flash-latest (miễn phí, giống hệ thống Lớp học). Có thể thử gemini-pro-latest nếu khoá còn lượt miễn phí cho Pro. Khi model quá tải hoặc hết lượt, hệ thống tự thử gemini-flash-lite-latest.',
            }),
            backups.length
              ? h(
                  'fieldset',
                  { class: 'card' },
                  h(
                    'legend',
                    null,
                    'AI dự phòng (khi Gemini quá tải, hết lượt hoặc trả lời sai định dạng)',
                  ),
                  h(
                    'p',
                    { class: 'muted' },
                    'Gemini chấm trước. Khi Gemini không chấm được, các AI dưới đây lần lượt chấm thay, theo thứ tự từ trên xuống. AI nào chưa có khoá thì bỏ qua. Bản nháp vẫn chờ thầy duyệt như thường; cảnh báo trên trang chấm ghi rõ AI nào đã chấm. Khoá tạo miễn phí ở đường link bên cạnh, chỉ lưu trong Apps Script.',
                  ),
                  ...backups.map(({ b, k, m, clear }, i) =>
                    h(
                      'div',
                      { class: 'backup-ai' },
                      field({
                        label: `${i + 2}. ${b.name} — khoá ${b.hasKey ? 'đã lưu ✓' : 'chưa có'}`,
                        control: k,
                        hint:
                          `Lấy khoá miễn phí: ${b.keyUrl}` +
                          (b.keyHint ? ` — ${b.keyHint}` : '') +
                          (b.vision
                            ? ' · đọc được ảnh biểu đồ Task 1'
                            : ' · không đọc ảnh biểu đồ (chấm Task 1 theo đề và bài viết)'),
                      }),
                      field({
                        label: `Model ${b.name}`,
                        control: m,
                        hint: `Mặc định ${b.defaultModel}.`,
                      }),
                      b.hasKey
                        ? h('label', { class: 'checkbox' }, clear, ` Xoá khoá ${b.name}`)
                        : null,
                    ),
                  ),
                )
              : null,
            field({ label: 'Số bài mẫu mỗi lần chấm (0–8)', control: samples }),
            h(
              'label',
              { class: 'checkbox' },
              autoDraft,
              ' Tự chấm nháp bài mới từ Google Classroom (Gemini chấm ngay khi bài vào hàng chờ)',
            ),
            h(
              'label',
              { class: 'checkbox' },
              calibrate,
              ` Tự chỉnh điểm nháp theo độ lệch của Gemini so với thầy (từ ${CALIBRATE_MIN_SAMPLES} bài trở lên, tiêu chí lệch từ ${CALIBRATE_MIN_BIAS} band)`,
            ),
            field({
              label: 'Tự gửi kết quả sau (giờ)',
              control: autoSend,
              hint: 'Bài thầy chưa gửi sau số giờ này (tính từ lúc học viên nộp) được hệ thống tự gửi bản AI chấm. Nhập 0 để tắt.',
            }),
            field({
              label: 'Band descriptors / tài liệu chấm (không bắt buộc)',
              control: rubric,
              hint: 'Dán nội dung band descriptors bạn đang để trong Claude Project. Để trống: Gemini dùng band descriptors IELTS công khai.',
            }),
            h('div', { class: 'actions' }, save, test),
            status,
          ),
          accuracySection(data),
          h(
            'p',
            null,
            link('/admin/claude', 'Claude setup (Project instructions, bài mẫu để tải lên)'),
          ),
        ];
      },
      'Đang tải…',
    ),
  );
}

const signed2 = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(2)}`;

/**
 * "Gemini lệch bao nhiêu so với thầy": per task type and criterion, the average of
 * (Gemini's own score − the teacher's final score), how often it was within half a band, and
 * whether the draft is adjusted for it.
 */
export function accuracySection(data: AiSettings): HTMLElement {
  const intro = h(
    'p',
    null,
    'Lệch = điểm Gemini tự chấm − điểm thầy gửi cho học viên. +0.40 nghĩa là Gemini thường chấm cao hơn thầy 0.4 band. ' +
      `Tính trên các bài đã gửi điểm có điểm Gemini; từ ${CALIBRATE_MIN_SAMPLES} bài, tiêu chí lệch từ ${CALIBRATE_MIN_BIAS} band được tự chỉnh khi Gemini chấm nháp một mình.`,
  );
  const body = data.accuracy.length
    ? data.accuracy.map((a) => {
        const enough = a.samples >= CALIBRATE_MIN_SAMPLES;
        return h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            null,
            h('caption', null, `${a.label} — ${a.samples} bài`),
            h(
              'thead',
              null,
              h(
                'tr',
                null,
                h('th', { scope: 'col' }, 'Tiêu chí'),
                h('th', { scope: 'col' }, 'Lệch trung bình'),
                h('th', { scope: 'col' }, 'Trong ±0.5 band'),
                h('th', { scope: 'col' }, 'Điểm nháp'),
              ),
            ),
            h(
              'tbody',
              null,
              ...CRITERIA.map((c) => {
                const b = a.bias[c];
                const w = a.within[c];
                const adjust =
                  data.calibrate &&
                  enough &&
                  typeof b === 'number' &&
                  Math.abs(b) >= CALIBRATE_MIN_BIAS;
                return h(
                  'tr',
                  null,
                  h('th', { scope: 'row' }, criterionLabel(c, a.taskType as TaskType)),
                  h('td', null, typeof b === 'number' ? signed2(b) : '–'),
                  h('td', null, typeof w === 'number' ? `${Math.round(w * 100)}%` : '–'),
                  h(
                    'td',
                    null,
                    adjust
                      ? `tự chỉnh ${signed2(-(b as number))}`
                      : enough
                        ? 'giữ nguyên'
                        : `chưa đủ ${CALIBRATE_MIN_SAMPLES} bài`,
                  ),
                );
              }),
            ),
          ),
        );
      })
    : [
        h(
          'p',
          null,
          'Chưa có bài nào vừa có điểm Gemini vừa đã gửi điểm cho học viên. Số liệu sẽ hiện sau khi thầy gửi điểm những bài Gemini đã chấm nháp.',
        ),
      ];
  return h(
    'section',
    { class: 'card', 'aria-labelledby': 'accuracy-heading' },
    h('h2', { id: 'accuracy-heading' }, 'Gemini lệch bao nhiêu so với thầy'),
    intro,
    ...body,
  );
}

const FIELD_LABELS: Record<string, string> = {
  geminiKey: 'Khoá Gemini API',
  geminiModel: 'Model Gemini',
  samplesPerPrompt: 'Số bài mẫu',
  rubric: 'Band descriptors',
};

/** Save failed: name the fields the server rejected instead of a generic message. */
function saveError(err: unknown): HTMLElement {
  if (err instanceof ApiClientError && Object.keys(err.fields).length > 0) {
    return notice(
      'error',
      h(
        'ul',
        null,
        ...Object.entries(err.fields).map(([k, msg]) =>
          h('li', null, `${FIELD_LABELS[k] ?? k}: ${msg}`),
        ),
      ),
    );
  }
  return errorBox(err);
}
