/**
 * ============================================================================
 *  IELTS CLASSROOM CHECKER  —  Google Apps Script (gắn vào 1 Google Sheet)
 * ============================================================================
 *  Chức năng:
 *   1. Giao bài: đọc thư mục Drive (đề Word/PDF, Teacher's Book, file nghe) -> tự tạo Google Form
 *      điền đáp án, lưu đáp án, đăng bài lên Classroom (sheet "Giao bài")
 *   2. Đồng bộ lớp, bài tập, tình trạng nộp bài từ Google Classroom về Sheet
 *   3. Chấm Reading/Listening theo đáp án (chấp nhận đáp án tương đương, đơn vị in sẵn…)
 *   4. Writing: đọc file Word HS nộp -> gửi vào hàng chờ của web IELTS Writing Checker, điểm tự về Sheet
 *   5. Speaking: Gemini chấm file ghi âm theo 4 tiêu chí IELTS
 *   6. Giáo viên duyệt -> gửi email kết quả; nhắc HS chưa nộp; báo cáo hằng ngày
 *
 *  Xem file HUONG_DAN.md để cài đặt.
 * ============================================================================
 */

// ---------------------------------------------------------------------------
// HẰNG SỐ
// ---------------------------------------------------------------------------
const SH = {
  CFG: 'Cấu hình',
  COURSES: 'Lớp học',
  CW: 'Bài tập',
  SUB: 'Nộp bài',
  KEY: 'Đáp án',
  BAND: 'Quy đổi band',
  OVERVIEW: 'Tổng quan',
  LOG: 'Nhật ký',
  ASSIGN: 'Giao bài',
  ITEM: 'Phân tích câu hỏi',
  PENMAP: 'Ghép tên HS',
  SPK: 'Mẫu Speaking',
  BLIND: 'Chấm mù',
};

// Sheet "Đáp án": 4 cột đầu là đáp án; các cột sau lấy từ Teacher's Book (giáo viên sửa được)
const KEY_HEADERS = ['Mã đáp án', 'Câu', 'Đáp án', 'Ghi chú', 'Giải thích (gửi HS)', 'Mức độ', 'p dự kiến', 'D dự kiến', 'Lỗi dự kiến'];

const ITEM_HEADERS = [
  'Lớp', 'Bài tập', 'Phần', 'Câu', 'Đáp án', 'Số HS làm', 'Đúng', 'Sai', 'p (độ khó)', 'Mức độ', 'D (phân hoá)', 'Độ phân hoá',
  'Dự kiến (Teacher\'s Book)', 'Câu trả lời sai hay gặp', 'Cần chú ý', 'Cập nhật', 'CourseWork ID',
];
const I = indexMap_(ITEM_HEADERS);

const SKILL_OTHER = 'Khác (chỉ theo dõi)';
const SKILLS = [
  'Reading (Academic)', 'Reading (General)', 'Listening',
  'Writing Task 1', 'Writing Task 2', 'Speaking',
  'Reading + Writing', 'Listening + Speaking', 'Listening + Writing', 'Reading + Speaking',
  'Reading + Listening', 'Writing + Speaking', 'Writing Task 1 + 2', SKILL_OTHER,
];

// Bài gộp -> các phần được chấm riêng (mỗi phần 1 dòng trong sheet "Nộp bài")
const SKILL_COMPONENTS = {
  'Reading + Writing': ['Reading (Academic)', 'Writing Task 1', 'Writing Task 2'],
  'Listening + Speaking': ['Listening', 'Speaking'],
  'Listening + Writing': ['Listening', 'Writing Task 1', 'Writing Task 2'],
  'Reading + Speaking': ['Reading (Academic)', 'Speaking'],
  'Reading + Listening': ['Reading (Academic)', 'Listening'],
  'Writing + Speaking': ['Writing Task 1', 'Writing Task 2', 'Speaking'],
  'Writing Task 1 + 2': ['Writing Task 1', 'Writing Task 2'],
};

const ASSIGN_TYPES = {
  'Reading + Writing': ['R', 'W'],
  'Listening + Speaking': ['L', 'S'],
  'Listening + Writing': ['L', 'W'],
  'Reading + Speaking': ['R', 'S'],
  'Reading + Listening': ['R', 'L'],
  'Writing + Speaking': ['W', 'S'],
  'Reading': ['R'], 'Listening': ['L'], 'Writing': ['W'], 'Speaking': ['S'],
};
/** Tên ngắn trên Classroom: "L27 LW" */
const ASSIGN_SHORT = {
  'Reading + Writing': 'RW', 'Listening + Speaking': 'LS', 'Listening + Writing': 'LW',
  'Reading + Speaking': 'RS', 'Reading + Listening': 'RL', 'Writing + Speaking': 'WS',
};
const ASSIGN_HEADERS = [
  'Lớp', 'Buổi', 'Loại bài', 'Link thư mục Drive', 'Hạn nộp', 'Ghi chú thêm cho HS', 'Đăng ngay', // giáo viên nhập
  'Trạng thái', 'Bài trên Classroom', 'Chi tiết', 'CourseWork ID',                                 // hệ thống
  'Phần Writing', // giáo viên nhập (để trống = viết cả bài); VD "Task 1: Introduction + Overview; Task 2: Body 1"
  'Audio nghe 1 lần', // 27/12: tick = audio Listening phát 1 lần trên web, nộp Form xong mới nghe lại được
];
const A = indexMap_(ASSIGN_HEADERS);

const COURSE_HEADERS = ['Theo dõi', 'Tên lớp', 'Phần/Ca', 'Số HS', 'Course ID', 'Link', 'Link file phạt', 'Trạng thái'];
/** Cột "Trạng thái" của sheet Lớp học: lớp mới tạo trên Classroom chờ giáo viên xác nhận trên web. */
const COURSE_STATE = { NEW: 'Mới — chờ xác nhận', ON: 'Đang theo dõi', IGNORED: 'Bỏ qua' };

// Ghép HS trên Classroom với tên trong file phạt của lớp
const PENMAP_HEADERS = ['Lớp', 'Email', 'Tên trên Classroom', 'Tên trong file phạt', 'Cách ghép'];

// Cột 2-5 (Kỹ năng .. Chấm tự động) và Form URL là cột giáo viên được sửa.
const CW_HEADERS = [
  'Lớp', 'Tiêu đề', 'Kỹ năng', 'Mã đáp án', 'Đề bài cho AI', 'Chấm tự động',
  'Hạn nộp', 'Tổng HS', 'Đã nộp', 'Nộp muộn', 'Chưa nộp', 'Link',
  'Course ID', 'CourseWork ID', 'Form URL', 'File đề (ID)', 'Tạo lúc',
  'Dạng bài Writing', 'Chủ đề Writing', // giáo viên sửa được — dùng khi gửi sang web chấm Writing
  'Dữ liệu bài (JSON)',                 // hệ thống: do "Giao bài" tạo (đáp án, Form, đề Writing/Speaking)
];

// Dạng bài theo web IELTS Writing Checker (nhãn hiển thị -> id)
const WRITING_TYPES = {
  task1_academic: { 'Dynamic': 'dynamic', 'Static': 'static', 'Process': 'process', 'Map': 'map', 'Mixed': 'mixed' },
  task2: { 'Agree or disagree': 'agree_disagree', 'Discussion': 'discussion', 'Pros & Cons': 'pros_cons', 'R.E.S': 'res', '2-part question': 'two_part' },
};
const WRITING_ENGINE_WEB = 'Web IELTS Writing Checker';
/** Phiên bản code này. Trang web (src/versions.ts) phải ghi đúng số này; tăng cả hai khi sửa Code.gs. */
const CLASSROOM_VERSION = '2026-12-28.4';
const DEFAULT_WRITING_API = 'https://script.google.com/macros/s/AKfycbzqAmX3yzhlRbtwwAjB9C-JUCRha1ZpEiO0ACOFFVg7i4S-ZsbcWKDeDytbgpU_Evw6/exec';
const DEFAULT_WRITING_APP = 'https://nguyenducanh1910.github.io/ielts-writing-checker/';

const SUB_HEADERS = [
  'Lớp', 'Bài tập', 'Kỹ năng', 'Học sinh', 'Email', 'Trạng thái', 'Nộp lúc', 'Hạn nộp', 'Bài làm', // 0-8 hệ thống
  'Điểm', 'Band', 'Nhận xét tóm tắt', 'File nhận xét', 'Trạng thái chấm', 'Chấm lúc',              // 9-14 chấm bài
  'Duyệt gửi', 'Đã gửi lúc', 'Nhắc lần cuối',                                                      // 15-17
  'Submission ID', 'Course ID', 'CourseWork ID', 'User ID', 'File IDs',                            // 18-22 hệ thống
];

const C = indexMap_(CW_HEADERS);   // C['Kỹ năng'] -> 2
const S = indexMap_(SUB_HEADERS);

const STATUS = {
  ON_TIME: 'Đã nộp',
  LATE: 'Nộp muộn',
  RETURNED: 'Đã trả bài',
  NOT_YET: 'Chưa nộp',
  MISSING: 'Thiếu (quá hạn)',
};

/** Sheet "Đề Speaking – Forecast (luyennoi)" (cập nhật mỗi thứ Bảy): câu hỏi cho phòng luyện nói. */
const FORECAST_SHEET_DEFAULT = '1aie6PLeT-vcLQI9eJymzp42etvNIzlHaPOg4eVGW2bk';

const CONFIG_DEFAULTS = [
  ['Số ngày theo dõi bài tập', 45, 'Chỉ đồng bộ bài tập tạo/hết hạn trong N ngày gần đây'],
  ['Chấm Writing bằng', WRITING_ENGINE_WEB, WRITING_ENGINE_WEB + ' hoặc Gemini AI'],
  ['Link web chấm Writing', DEFAULT_WRITING_APP, 'Trang web GitHub Pages của bạn'],
  ['Dùng Gemini chép bài viết tay', true, 'Khi HS nộp ảnh/PDF bài Writing viết tay: AI chép thành văn bản rồi mới gửi lên web'],
  ['Model Gemini', 'gemini-flash-latest', 'Có thể đổi sang gemini-2.5-pro hoặc model mới hơn'],
  ['Số bài AI chấm tối đa mỗi lần chạy', 15, 'Script tự chạy mỗi giờ, phần còn lại chấm ở lần sau'],
  ['Nghỉ giữa các lần gọi AI (giây)', 5, 'Tăng lên nếu hay bị lỗi 429 (vượt hạn mức miễn phí)'],
  ['Ngôn ngữ nhận xét', 'Tiếng Việt', 'Tiếng Việt hoặc English'],
  ['Tự gửi nhận xét khi đã tick "Duyệt gửi"', true, 'Bỏ tick nếu chỉ muốn gửi thủ công qua menu'],
  ['Tự duyệt bài chờ duyệt sau (giờ)', 24, 'Bài AI đã chấm (Speaking, Writing luyện từng phần…) mà giáo viên chưa duyệt sau N giờ kể từ lúc chấm sẽ tự được duyệt và gửi cho HS. Nhập 0 để tắt'],
  ['Tự gửi kết quả R/L sau hạn nộp', true, 'Hết hạn nộp: tự gửi mỗi HS điểm, các câu sai và giải thích từ Teacher\'s Book (không cần tick Duyệt gửi)'],
  ['Gửi kết quả R/L sau hạn (giờ)', 0, 'Chờ thêm N giờ sau hạn nộp mới gửi (VD 24 nếu muốn chữa trên lớp trước)'],
  ['Tự phân tích câu hỏi sau hạn nộp', true, 'Sheet "Phân tích câu hỏi": p, D, câu cần chữa kỹ; gửi email tóm tắt cho bạn'],
  ['Nhắc trước hạn (giờ)', 24, 'Nhắc HS chưa nộp khi còn ≤ N giờ đến hạn'],
  ['Nhắc khi quá hạn', true, ''],
  ['Số ngày nhắc tối đa sau hạn', 3, ''],
  ['Giờ gửi nhắc nhở hằng ngày', 19, '0-23'],
  ['Giờ gửi báo cáo cho giáo viên', 7, '0-23'],
  ['Tên giáo viên', '', 'Hiển thị trong email gửi học sinh'],
  ['Email nhận báo cáo', '', 'Để trống = email của bạn'],
  ['Thư mục lưu nhận xét (ID)', '', 'Tự tạo nếu để trống'],
  ['Tự điền file phạt', false, 'Sau hạn nộp: điền Done / Late / Missed 10k vào file phạt của lớp (link ở cột "Link file phạt", sheet Lớp học)'],
  ['Điền file phạt cho bài hết hạn trong (ngày)', 14, 'Chỉ điền bài có hạn nộp trong N ngày gần nhất'],
  ['Tạo tab tháng sau trong file phạt từ ngày', 25, 'Từ ngày này hằng tháng, tự nhân bản tab tháng hiện tại thành tab tháng sau (0 = tắt)'],
  ['Báo HS ngay khi bài thiếu phần', true, 'Email cho HS (mỗi lần nộp 1 email) khi bài thiếu Task, file trống, chưa có ghi âm, bấm Nộp mà chưa làm Form, hoặc làm Form mà chưa bấm Nộp'],
  ['Gửi email ôn tập cuối tuần', true, 'Chủ nhật (cùng giờ báo cáo): gửi mỗi HS các câu R/L làm sai trong 7 ngày qua kèm giải thích, chuỗi nộp đúng hạn và tối đa 10 thẻ từ vựng'],
  ['Giao bài Luyện thêm hằng tuần', true, 'Thứ Hai: mỗi lớp 1 bài "Luyện thêm theo điểm yếu" (không hạn, không chấm, không phạt), link tới trang luyện riêng của từng em'],
  ['Sheet forecast Speaking (ID)', FORECAST_SHEET_DEFAULT, 'Sheet "Đề Speaking – Forecast (luyennoi)": câu hỏi cho phòng luyện nói'],
  ['Luyện thêm: phòng luyện nói', false, 'Hiện mục "Luyện nói (AI chấm ngay)" ở trang Luyện thêm của HS. Tắt từ 26/12 vì tháng 12 gần như không có HS dùng (bật lại bất cứ lúc nào)'],
  ['Luyện thêm: chép chính tả', false, 'Hiện mục "Chép chính tả Listening" ở trang Luyện thêm của HS. Tắt từ 26/12 vì chưa có HS dùng'],
  ['Gộp tài khoản HS', '', 'HS có 2 tài khoản Classroom: ghi "email phụ = email chính", nhiều cặp cách nhau bằng dấu ;. Trang Học sinh hiện chung 1 người (sheet Nộp bài không đổi)'],
  ['Ẩn tài khoản thử', '', 'Email không hiện ở trang Học sinh (tài khoản thử của thầy), cách nhau bằng dấu ;'],
  ['Hội đồng chấm Speaking', true, 'Sau khi Gemini chấm: Groq Whisper đo độ trôi chảy + 1 AI chữ chấm FC/LR/GRA; lệch > 0,5 band thì lấy mức giữa; lệch từ 1,5 band mới đánh dấu "thầy nên xem" (cần khoá Groq)'],
];

const MAX_RUN_MS = 5 * 60 * 1000; // Apps Script giới hạn 6 phút / lần chạy
const RUN_START = Date.now();
function timeUp_() { return Date.now() - RUN_START > MAX_RUN_MS; }
// Một bài AI (nhất là Speaking chấm phiếu chi tiết) có thể mất 2–3 phút: chỉ bắt đầu khi lượt chạy còn ≥ 2,5 phút
const AI_START_LIMIT_MS = 3.5 * 60 * 1000;
function noTimeForAi_() { return Date.now() - RUN_START > AI_START_LIMIT_MS; }
/** Thời gian còn lại trước giới hạn 6 phút của Google (ms). */
function runLeftMs_() { return 6 * 60 * 1000 - (Date.now() - RUN_START); }

class PermanentError extends Error {}
class QuotaError extends Error {}
/** Gemini quá tải (503/500) sau khi đã thử model dự phòng: chờ lần chạy sau, không dừng cả lượt chấm. */
class OverloadError extends Error {}
class TransientError extends Error {}
/**
 * AI trả lời rỗng (không có nội dung, VD bị chặn hoặc dừng giữa chừng): thử lại ở các lần chạy sau,
 * tối đa AI_EMPTY_MAX_ lần rồi mới báo "Lỗi … cần kiểm tra tay".
 */
class AiEmptyError extends TransientError {}
const AI_EMPTY_MAX_ = 3;

// ---------------------------------------------------------------------------
// MENU
// ---------------------------------------------------------------------------
function onOpen() {
  SpreadsheetApp.getUi().createMenu('IELTS Checker')
    .addItem('1. Cài đặt lần đầu', 'setup')
    .addItem('2. Nhập Gemini API key', 'setApiKey')
    .addItem('3. Kết nối web chấm Writing', 'connectWritingSite')
    .addItem('4. Khoá AI dự phòng (Cohere, OpenRouter…)', 'setBackupAiKeys')
    .addSeparator()
    .addItem('Giao bài: kiểm tra trước (không đăng)', 'menuCheckAssign')
    .addItem('Giao bài: tạo Form & đăng lên Classroom', 'menuAssign')
    .addSeparator()
    .addItem('Đồng bộ lớp & bài nộp', 'menuSync')
    .addItem('Chấm bài (Reading/Listening + AI)', 'menuGrade')
    .addItem('Gửi nhận xét đã duyệt', 'menuSendFeedback')
    .addItem('Gửi kết quả R/L + phân tích (bài đã hết hạn)', 'menuAfterDeadline')
    .addItem('Phân tích câu hỏi ngay (chưa cần hết hạn)', 'menuAnalyzeNow')
    .addItem('File phạt: xem trước (không ghi)', 'menuPenaltyPreview')
    .addItem('File phạt: điền ngay', 'menuPenaltyFill')
    .addItem('File phạt: tạo tab tháng mới ngay', 'menuPenaltyTabs')
    .addItem('Gửi nhắc nhở ngay', 'menuRemind')
    .addItem('Gửi báo cáo cho tôi ngay', 'menuReport')
    .addSeparator()
    .addItem('Bật chạy tự động', 'installTriggers')
    .addItem('Tắt chạy tự động', 'removeTriggers')
    .addToUi();
}

function menuSync() { runMenu_('Đồng bộ', () => { refreshCourses_(); return syncAll_({ deep: true }); }); }
function menuGrade() { runMenu_('Chấm bài', () => [gradeAll_(), syncWritingScores_()].filter(String).join('\n')); }
function menuSendFeedback() { runMenu_('Gửi nhận xét', () => sendApprovedFeedback_()); }
function menuRemind() { runMenu_('Nhắc nhở', () => { syncAll_(); return sendReminders_(); }); }
function menuReport() { runMenu_('Báo cáo', () => sendTeacherReport_()); }
function menuAfterDeadline() { runMenu_('Kết quả R/L sau hạn', () => { syncAll_(); gradeAll_(); return rlAfterDeadline_({}); }); }
function menuPenaltyPreview() { runMenu_('Xem trước file phạt', () => fillPenaltySheets_(true).report); }
function menuPenaltyFill() { runMenu_('Điền file phạt', () => { syncAll_(); gradeAll_(); return fillPenaltySheets_(false).report; }); }
function menuPenaltyTabs() { runMenu_('Tạo tab tháng mới', () => ensurePenaltyMonthTabs_() || 'Các file phạt đã có đủ tab tháng.'); }
function menuAnalyzeNow() { runMenu_('Phân tích câu hỏi', () => rlAfterDeadline_({ analyzeNow: true })); }

function runMenu_(label, fn) {
  const ui = SpreadsheetApp.getUi();
  requireScopes_();
  try {
    const msg = withLock_(fn);
    ui.alert(label + ' xong', msg || 'Hoàn tất.', ui.ButtonSet.OK);
  } catch (e) {
    log_('LỖI ' + label, e.stack || e.message);
    ui.alert(label + ' gặp lỗi', e.message, ui.ButtonSet.OK);
  }
}

// ---------------------------------------------------------------------------
// CÁC JOB CHẠY TỰ ĐỘNG
// ---------------------------------------------------------------------------
// ---- Thời gian chạy tự động trong ngày (Gmail: ~90 phút/ngày cho mọi trình kích hoạt) ----
const RUNTIME_LIMIT_MIN = 90;
const RUNTIME_WARN_MIN = 70; // từ mức này: báo thầy + tạm dừng lượt cập nhật nhanh (lượt mỗi giờ vẫn chạy)
/**
 * Từ mức này (phút đã chạy trong ngày): lượt mỗi giờ chỉ làm việc chính (lấy bài, chấm, gửi Writing lên web,
 * lấy điểm, gửi nhận xét đã duyệt); việc phụ (file phạt, kết quả R/L, phân tích câu hỏi, sao lưu…) để lượt 2h sáng.
 * Ngoài giờ cao điểm, lượt cập nhật nhanh cũng dừng ở mức này để dành thời gian cho buổi tối.
 */
const RUNTIME_SAVE_MIN = 50;
/** Giờ cao điểm HS nộp bài: cập nhật nhanh 15 phút/lần; ngoài giờ này 30 phút/lần. */
const PEAK_FROM_HOUR = 17, PEAK_TO_HOUR = 23;
function isPeakHour_(hour) { return hour >= PEAK_FROM_HOUR && hour < PEAK_TO_HOUR; }

function runtimeKey_(d) { return 'RT_' + Utilities.formatDate(d || new Date(), Session.getScriptTimeZone(), 'yyyyMMdd'); }
function runtimeTodayMs_() { return Number(PropertiesService.getScriptProperties().getProperty(runtimeKey_()) || 0); }

/** Số lượt gọi Gemini thành công hôm nay (khoá RT_yyyyMMdd_AI, tự xoá sau 7 ngày cùng số liệu thời gian chạy). */
function countAiCall_() {
  try {
    const p = PropertiesService.getScriptProperties(), k = runtimeKey_() + '_AI';
    p.setProperty(k, String(Number(p.getProperty(k) || 0) + 1));
  } catch (e) { /* bỏ qua */ }
}
function noteAiProblem_(kind, msg) {
  try { PropertiesService.getScriptProperties().setProperty('AI_LAST_PROBLEM', JSON.stringify({ at: new Date().toISOString(), kind, msg: String(msg).slice(0, 300) })); } catch (e) { /* bỏ qua */ }
}

/**
 * Bài đang chờ chấm (AI chưa chấm được / chờ lượt sau), cũ nhất trước. stale = chờ quá 24 giờ.
 * Không tính bài HS nộp trên Classroom nhưng chưa làm Form (do HS, đã có trong "Việc cần làm").
 */
const WAIT_STALE_HOURS = 24;
function waitingList_(subs) {
  const now = Date.now();
  return subs.filter(r => {
    const st = String(r[S['Trạng thái chấm']] || '');
    return r[S['Submission ID']] && !r[S['Đã gửi lúc']] && r[S['Nộp lúc']] && /^Chờ/.test(st) && !/chưa thấy câu trả lời trên Form/.test(st);
  })
    .map(r => {
      const since = new Date(r[S['Nộp lúc']]).getTime();
      return {
        id: pStr_(r[S['Submission ID']]), student: pStr_(r[S['Học sinh']]), title: pStr_(r[S['Bài tập']]), skill: pStr_(r[S['Kỹ năng']]),
        className: pStr_(r[S['Lớp']]), status: pStr_(r[S['Trạng thái chấm']]), since: isNaN(since) ? '' : new Date(since).toISOString(),
        hours: isNaN(since) ? 0 : Math.floor((now - since) / 3600000),
      };
    })
    .sort((a, b) => b.hours - a.hours);
}

/** Tình trạng AI cho trang Tổng quan. */
function aiStatus_(subs) {
  const props = PropertiesService.getScriptProperties();
  let last = null;
  try { last = JSON.parse(props.getProperty('AI_LAST_PROBLEM') || 'null'); } catch (e) { last = null; }
  const waiting = waitingList_(subs);
  return {
    callsToday: Number(props.getProperty(runtimeKey_() + '_AI') || 0),
    downSince: props.getProperty('AI_DOWN_SINCE') || '',
    lastProblem: last,
    waiting: waiting.length,
    stale: waiting.filter(w => w.hours >= WAIT_STALE_HOURS).length,
    waitingItems: waiting.slice(0, 15),
    accuracy: (() => { try { return aiAccuracy_(); } catch (e) { return null; } })(),
  };
}

/** Chạy 1 lượt tự động và cộng thời gian chạy vào tổng của ngày. */
function trackRun_(fn, name) {
  const t0 = Date.now();
  name = name || (fn && fn.name ? String(fn.name).replace(/_$/, '') : 'job');
  try { runStart_(name); } catch (e) { /* bỏ qua */ }
  let ok = false;
  try { const r = fn(); ok = true; return r; } catch (e) {
    // Lượt chạy hỏng vì lỗi (VD Google Classroom tạm thời không phản hồi): ghi Nhật ký rồi báo lỗi như cũ
    try { log_('Lượt chạy lỗi', runErrorText_(name, e, Date.now() - t0)); } catch (e2) { /* bỏ qua */ }
    throw e;
  } finally {
    try { addRuntime_(Date.now() - t0); } catch (e) { /* bỏ qua */ }
    try { runEnd_(name, ok); } catch (e) { /* bỏ qua */ }
  }
}

// ---- Theo dõi lượt chạy: phát hiện lượt bị dừng giữa chừng (hết bộ nhớ/thời gian — Apps Script không báo lỗi
// cho code) và cảnh báo khi lâu không có lượt chạy mỗi giờ nào xong ----
let RUN_NAME_ = '';
let RUN_ROW_ = '';
/** Submission ID của bài AI đang chấm (ghi vào RUN_ACTIVE_ để biết bài nào làm lượt chạy bị dừng). */
let RUN_ROW_ID_ = '';
/** Bài làm lượt chạy bị Google dừng (quá 6 phút / hết bộ nhớ) chừng này lần thì bỏ qua, ghi "Cần kiểm tra tay"
 *  (24/12: 1 bài Speaking 20 file làm chết lượt 2h06, 12h30, 13h06 — mỗi lượt sau lại chấm nó đầu tiên). */
const ROW_KILL_MAX_ = 2;
/** Quá chừng này không có lượt mỗi giờ nào chạy xong: hệ thống coi như đang dừng và cảnh báo. */
const RUN_STALE_HOURS = 2;

function runStart_(name) {
  const p = PropertiesService.getScriptProperties();
  const key = 'RUN_ACTIVE_' + name;
  const prev = p.getProperty(key);
  if (prev) {
    // Lượt trước của cùng việc có ghi "bắt đầu" mà không có "xong" và đã quá giới hạn 6 phút: bị dừng giữa chừng
    let info = {};
    try { info = JSON.parse(prev); } catch (e) { /* bỏ qua */ }
    if (info.at && Date.now() - Date.parse(info.at) > 7 * 60000) {
      const msg = jobLabel_(name) + ' bắt đầu lúc ' + Utilities.formatDate(new Date(info.at), Session.getScriptTimeZone(), 'HH:mm dd/MM') +
        ' bị dừng giữa chừng (hết bộ nhớ hoặc quá 6 phút)' + (info.step ? ' — đang ở bước: ' + info.step : '') + '.';
      log_('Lượt chạy bị dừng', msg);
      p.setProperty('RUN_LAST_CRASH', JSON.stringify({ name, at: info.at, step: info.step || '', msg }));
      if (info.row) p.setProperty('ROW_KILL_' + info.row, String(rowKills_(info.row) + 1));
    }
  }
  RUN_NAME_ = name;
  RUN_ROW_ = '';
  p.setProperty(key, JSON.stringify({ at: new Date().toISOString(), step: '' }));
}

function runEnd_(name, ok) {
  const p = PropertiesService.getScriptProperties();
  p.deleteProperty('RUN_ACTIVE_' + name);
  if (ok) p.setProperty('RUN_OK_' + name, new Date().toISOString());
  if (RUN_NAME_ === name) RUN_NAME_ = '';
}

/** Ghi bước đang làm của lượt chạy hiện tại (để biết lượt bị dừng đang làm gì). Chỉ gọi ở bước tốn thời gian. */
function setRunStep_(step) {
  if (!RUN_NAME_) return;
  try {
    const p = PropertiesService.getScriptProperties();
    const key = 'RUN_ACTIVE_' + RUN_NAME_;
    let info = {};
    try { info = JSON.parse(p.getProperty(key) || '{}'); } catch (e) { /* bỏ qua */ }
    info.step = String(step).slice(0, 300);
    info.row = RUN_ROW_ID_ || '';
    p.setProperty(key, JSON.stringify(info));
  } catch (e) { /* bỏ qua */ }
}

/** Số lần bài này làm lượt chạy bị dừng giữa chừng. */
function rowKills_(subId) {
  return Number(PropertiesService.getScriptProperties().getProperty('ROW_KILL_' + subId) || 0);
}

/** Xong bài AI đang chấm: lượt bị dừng sau đó không đổ cho bài này. */
function clearRunRow_() {
  if (!RUN_ROW_ID_) return;
  RUN_ROW_ID_ = '';
  setRunStep_('xong bài AI, làm tiếp');
}

function runErrorText_(name, e, ms) {
  const msg = String((e && e.message) || e || '');
  const why = /maximum execution time|thời gian thực thi tối đa/i.test(msg)
    ? 'quá 6 phút, Google dừng lượt này'
    : /classroom/i.test(msg) && TRANSIENT_RE_.test(msg)
      ? 'Google Classroom tạm thời không phản hồi (lỗi phía Google), lượt sau sẽ chạy lại'
      : TRANSIENT_RE_.test(msg) ? 'lỗi tạm thời của Google, lượt sau sẽ chạy lại' : 'lỗi';
  return jobLabel_(name) + ' không chạy xong sau ' + Math.round(ms / 1000) + 's: ' + why + (RUN_ROW_ ? ' — đang làm: ' + RUN_ROW_ : '') + '. (' + msg.slice(0, 200) + ')';
}
function jobLabel_(name) {
  return { hourlyJob: 'Lượt chạy mỗi giờ', quickSyncJob: 'Lượt cập nhật nhanh', dailyReminderJob: 'Lượt nhắc nhở',
    dailyReportJob: 'Lượt báo cáo sáng', aiRetryJob: 'Lượt chấm lại AI', gradeSlotJob: 'Lượt chấm theo giờ', writingSyncJob: 'Lượt lấy điểm web Writing' }[name] || name;
}

/** Tình trạng chạy tự động: lần chạy mỗi giờ thành công gần nhất, lượt bị dừng gần nhất. */
function runHealth_() {
  const p = PropertiesService.getScriptProperties();
  const lastOk = p.getProperty('RUN_OK_hourlyJob') || '';
  let crash = null;
  try { crash = JSON.parse(p.getProperty('RUN_LAST_CRASH') || 'null'); } catch (e) { /* bỏ qua */ }
  const stale = !!lastOk && Date.now() - Date.parse(lastOk) > RUN_STALE_HOURS * 3600e3;
  // Lượt bị dừng trong 24 giờ qua (sau đó có thể đã chạy lại bình thường)
  const recentCrash = crash && Date.now() - Date.parse(crash.at) < 24 * 3600e3 ? crash : null;
  return { lastOk, stale, crash: recentCrash };
}

/** Mỗi giờ (trigger riêng, chạy rất nhanh): lâu không có lượt chạy nào xong thì email ngay cho giáo viên. */
function watchdogJob() {
  const h = runHealth_();
  const p = PropertiesService.getScriptProperties();
  if (!h.stale) { p.deleteProperty('WATCHDOG_ALERT_AT'); return 'ok'; }
  const sent = Number(p.getProperty('WATCHDOG_ALERT_AT') || 0);
  if (sent && Date.now() - sent < 6 * 3600e3) return 'đã báo';
  const tz = Session.getScriptTimeZone();
  const msg = 'Hệ thống lớp học chưa chạy xong lượt tự động nào từ ' + Utilities.formatDate(new Date(h.lastOk), tz, 'HH:mm dd/MM') +
    ' (quá ' + RUN_STALE_HOURS + ' giờ): bài nộp mới không được chấm, nhận xét không được gửi.' +
    (h.crash ? '\n\nLượt bị dừng gần nhất: ' + h.crash.msg : '') +
    '\n\nHãy chụp email này gửi người hỗ trợ kỹ thuật. Hệ thống sẽ nhắc lại sau 6 giờ nếu vẫn chưa chạy lại.';
  try {
    MailApp.sendEmail({ to: getConfig_().reportEmail, subject: '⚠ Hệ thống lớp học đang dừng chạy tự động', body: msg });
    p.setProperty('WATCHDOG_ALERT_AT', String(Date.now()));
  } catch (e) { /* bỏ qua */ }
  try { log_('Cảnh báo hệ thống dừng', msg); } catch (e) { /* bỏ qua */ }
  return msg;
}

/** Bật trigger watchdogJob nếu chưa có (bản cũ chưa có). */
function ensureWatchdogTrigger_() {
  if (ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'watchdogJob')) return '';
  ScriptApp.newTrigger('watchdogJob').timeBased().everyHours(1).create();
  return 'Đã bật kiểm tra hệ thống mỗi giờ';
}

function addRuntime_(ms) {
  const p = PropertiesService.getScriptProperties();
  const k = runtimeKey_();
  const total = Number(p.getProperty(k) || 0) + ms;
  p.setProperty(k, String(total));
  if (total >= RUNTIME_WARN_MIN * 60000 && !p.getProperty(k + '_WARNED')) {
    p.setProperty(k + '_WARNED', '1');
    const msg = 'Hôm nay hệ thống đã chạy tự động khoảng ' + Math.round(total / 60000) + ' phút (giới hạn của Google cho tài khoản Gmail khoảng ' + RUNTIME_LIMIT_MIN +
      ' phút/ngày). Hệ thống tạm dừng lượt cập nhật nhanh tới hết ngày; lượt đồng bộ mỗi giờ vẫn chạy. Nếu tình trạng này lặp lại, có thể bớt lớp theo dõi hoặc giảm số bài chấm AI mỗi giờ.';
    log_('Sắp hết thời gian chạy', msg);
    try { MailApp.sendEmail({ to: getConfig_().reportEmail, subject: '⚠ Hệ thống lớp học sắp hết thời gian chạy tự động hôm nay', body: msg }); } catch (e) { /* bỏ qua */ }
  }
}

/** Xoá số liệu thời gian chạy cũ hơn 7 ngày. */
function pruneRuntime_() {
  const p = PropertiesService.getScriptProperties();
  const keep = {};
  for (let i = 0; i < 7; i++) keep[runtimeKey_(new Date(Date.now() - i * 86400000))] = true;
  Object.keys(p.getProperties()).forEach(k => {
    if (/^RT_\d{8}/.test(k) && !keep[k.slice(0, 11)]) p.deleteProperty(k);
  });
  listenPrune_(p);
}

// ---- Sao lưu hằng tuần: chép sheet Lớp học + sheet dữ liệu web Writing vào thư mục Drive, giữ 8 bản gần nhất ----
const BACKUP_FOLDER_NAME = 'Sao lưu IELTS Classroom';
const BACKUP_KEEP = 8;

function backupFolder_() {
  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty('BACKUP_FOLDER_ID');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { /* tạo lại */ } }
  const it = DriveApp.getRootFolder().getFoldersByName(BACKUP_FOLDER_NAME);
  const folder = it.hasNext() ? it.next() : DriveApp.getRootFolder().createFolder(BACKUP_FOLDER_NAME);
  p.setProperty('BACKUP_FOLDER_ID', folder.getId());
  return folder;
}

/** Mỗi giờ gọi: chỉ sao lưu ban đêm (1–5h) và khi bản gần nhất đã cũ hơn 7 ngày. */
function backupJob_(force) {
  const p = PropertiesService.getScriptProperties();
  const last = Number(p.getProperty('LAST_BACKUP_MS') || 0);
  const hour = Number(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'H'));
  if (!force && (Date.now() - last < 7 * 86400000 - 3600000 || hour < 1 || hour > 5)) return '';
  const folder = backupFolder_();
  const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH.mm');
  const ss = SpreadsheetApp.getActive();
  const done = [];
  DriveApp.getFileById(ss.getId()).makeCopy('Sao lưu ' + stamp + ' · Lớp học · ' + ss.getName(), folder);
  done.push('sheet Lớp học');
  const conn = writingConn_();
  if (conn && conn.sheetId) {
    DriveApp.getFileById(conn.sheetId).makeCopy('Sao lưu ' + stamp + ' · Dữ liệu web Writing', folder);
    done.push('dữ liệu web Writing');
  }
  const removed = pruneBackups_(folder);
  p.setProperty('LAST_BACKUP_MS', String(Date.now()));
  return 'Sao lưu ' + done.join(' + ') + ' vào thư mục "' + BACKUP_FOLDER_NAME + '"' + (removed ? ' (chuyển ' + removed + ' bản cũ vào thùng rác)' : '');
}

/** Giữ BACKUP_KEEP bản mới nhất của mỗi loại; bản cũ hơn vào thùng rác (khôi phục được trong 30 ngày). */
function pruneBackups_(folder) {
  const groups = { 'Lớp học': [], 'Dữ liệu web Writing': [] };
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    const n = f.getName();
    if (n.indexOf('Sao lưu ') !== 0) continue;
    const k = n.indexOf('· Dữ liệu web Writing') >= 0 ? 'Dữ liệu web Writing' : n.indexOf('· Lớp học') >= 0 ? 'Lớp học' : '';
    if (k) groups[k].push(f);
  }
  let removed = 0;
  Object.keys(groups).forEach(k => {
    groups[k].sort((a, b) => b.getDateCreated() - a.getDateCreated()).slice(BACKUP_KEEP).forEach(f => { f.setTrashed(true); removed++; });
  });
  return removed;
}

/** Chạy từ trình chỉnh sửa: sao lưu ngay (không chờ tới đêm Chủ nhật). */
function saoLuuNgay() {
  const r = backupJob_(true);
  log_('Sao lưu', r);
  return r;
}

// Mỗi lượt nhanh vài giây (chỉ bài tập đang mở, danh sách HS lưu tạm 6 giờ) nên 15 phút/lần vẫn xa giới hạn 90 phút/ngày.
const QUICK_SYNC_MINUTES = 15;

/** Bật lượt cập nhật nhanh nếu chưa có (bản cũ chỉ có lượt mỗi giờ). */
function ensureQuickSyncTrigger_() {
  const props = PropertiesService.getScriptProperties();
  const mine = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'quickSyncJob');
  if (mine.length === 1 && props.getProperty('QUICK_SYNC_EVERY') === String(QUICK_SYNC_MINUTES)) return '';
  mine.forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('quickSyncJob').timeBased().everyMinutes(QUICK_SYNC_MINUTES).create();
  props.setProperty('QUICK_SYNC_EVERY', String(QUICK_SYNC_MINUTES));
  return 'Đã bật cập nhật nhanh mỗi ' + QUICK_SYNC_MINUTES + ' phút';
}

// ---- Khung giờ chấm: chấm R/L, Writing (trên Classroom), Speaking vào các giờ cố định, hợp với lịch dạy:
// trước buổi chiều, sau buổi chiều, ngay sau hạn nộp 18h, sau buổi tối (và lượt 2h sáng). Ngoài các giờ này
// hệ thống vẫn lấy bài nộp mỗi 15 phút/mỗi giờ và chuyển bài Writing sang web chấm (web có lịch riêng).
const GRADE_SLOTS = ['12:30', '16:40', '18:15', '22:15'];

/** Mốc thời gian (ms) của khung giờ "HH:mm" trong ngày cách hôm nay dayOffset ngày, theo múi giờ của script. */
function slotMs_(slot, dayOffset) {
  const tz = Session.getScriptTimeZone();
  const day = new Date(Date.now() + (dayOffset || 0) * 86400000);
  const iso = Utilities.formatDate(day, tz, "yyyy-MM-dd'T'") + slot + ':00' + Utilities.formatDate(day, tz, 'XXX');
  return Date.parse(iso);
}

/** Khung giờ chấm kế tiếp sau thời điểm fromMs. */
function nextGradeSlotMs_(fromMs) {
  for (let d = 0; d <= 2; d++) {
    const next = GRADE_SLOTS.map(x => slotMs_(x, d)).sort((a, b) => a - b).find(t => t > fromMs + 30000);
    if (next) return next;
  }
  return fromMs + 6 * 3600000;
}

/** Khung giờ chấm gần nhất đã qua (trong 24 giờ). */
function lastGradeSlotMs_(nowMs) {
  const all = [];
  for (let d = -1; d <= 0; d++) GRADE_SLOTS.forEach(x => all.push(slotMs_(x, d)));
  return all.filter(t => t <= nowMs).sort((a, b) => b - a)[0] || 0;
}

/** Một khung giờ chấm đã qua hơn 20 phút mà chưa có lượt chấm nào sau nó (trigger hẹn giờ không chạy). */
function gradeSlotMissed_() {
  const now = Date.now();
  const last = lastGradeSlotMs_(now);
  if (!last || now - last < 20 * 60000) return false;
  const ok = Date.parse(PropertiesService.getScriptProperties().getProperty('GRADE_OK_AT') || '') || 0;
  return ok < last;
}

/** Hẹn trigger chạy 1 lần cho khung giờ chấm kế tiếp (nếu chưa có, hoặc trigger cũ đã quá giờ mà không chạy). */
function ensureGradeSlotTrigger_() {
  const p = PropertiesService.getScriptProperties();
  const mine = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'gradeSlotJob');
  const at = Number(p.getProperty('NEXT_GRADE_AT') || 0);
  if (mine.length === 1 && at > Date.now() - 10 * 60000) return '';
  mine.forEach(t => ScriptApp.deleteTrigger(t));
  const next = nextGradeSlotMs_(Date.now());
  ScriptApp.newTrigger('gradeSlotJob').timeBased().at(new Date(next)).create();
  p.setProperty('NEXT_GRADE_AT', String(next));
  return '';
}

/** Lượt chấm theo khung giờ: lấy bài nộp mới rồi chấm tất cả (R/L, Writing, Speaking), gửi kết quả R/L sau hạn. */
function gradeSlotJob() { return trackRun_(gradeSlotJob_, 'gradeSlotJob'); }
function gradeSlotJob_() {
  const p = PropertiesService.getScriptProperties();
  p.deleteProperty('NEXT_GRADE_AT');
  try {
    withLock_(() => {
      TABLE_MEMO_ = {};
      const formCache = {};
      const tm = stepTimer_();
      const a = tm('đồng bộ', () => syncAll_({ activeOnly: true }));
      const rc = [safeStep_('Kiểm tra lại Writing', recheckWritingSkips_), safeStep_('Bài nộp thiếu', recheckIncompleteFiles_)].filter(String).join(' | ');
      const b = tm('chấm', () => gradeAll_({ formCache, light: true }));
      p.setProperty('GRADE_OK_AT', new Date().toISOString());
      const d = tm('kết quả R/L', () => safeStep_('Kết quả R/L', () => rlAfterDeadline_({ formCache })));
      log_('Lượt chấm theo giờ', [a, rc, b, d, tm.report()].filter(String).join(' | '));
    });
  } catch (e) {
    // Lượt khác đang giữ khoá: thử lại sau 5 phút
    ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'gradeSlotJob').forEach(t => ScriptApp.deleteTrigger(t));
    const retry = Date.now() + 5 * 60000;
    ScriptApp.newTrigger('gradeSlotJob').timeBased().at(new Date(retry)).create();
    p.setProperty('NEXT_GRADE_AT', String(retry));
    log_('Lượt chấm theo giờ', 'Hệ thống đang bận, chấm lại sau 5 phút (' + e.message + ')');
    return;
  }
  ensureGradeSlotTrigger_();
}

/** Mỗi 15 phút: lấy bài HS vừa nộp trên Classroom (chỉ bài tập đang mở) rồi chấm phần chấm được ngay. */
function quickSyncJob() { return trackRun_(quickSyncJob_, 'quickSyncJob'); }
function quickSyncJob_() {
  const hour = Number(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'H'));
  if (hour < 6) return; // đêm khuya: để lượt mỗi giờ lo, tiết kiệm thời gian chạy trong ngày
  const peak = isPeakHour_(hour);
  // Sắp hết thời gian chạy trong ngày: chỉ còn lượt mỗi giờ (ngoài giờ cao điểm dừng sớm hơn để dành cho buổi tối)
  if (runtimeTodayMs_() >= (peak ? RUNTIME_WARN_MIN : RUNTIME_SAVE_MIN) * 60000) return;
  const lastSync = Number(PropertiesService.getScriptProperties().getProperty('LAST_SYNC_MS') || 0);
  // Vừa đồng bộ (lượt mỗi giờ / cập nhật ngay / lượt nhanh trước): giờ cao điểm 15 phút/lần, ngoài giờ 30 phút/lần
  if (lastSync && Date.now() - lastSync < (peak ? 8 : 25) * 60000) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(2000)) return; // lượt khác đang chạy: lần sau
  TABLE_MEMO_ = {};
  try {
    const a = syncAll_({ activeOnly: true });
    const b = gradeAll_({ quick: true, webOnly: true });
    safeStep_('Lịch chấm', ensureGradeSlotTrigger_);
    const changed = /\((?!0 mới\))/.test(a) || /\d+ đổi trạng thái/.test(a);
    const graded = /[1-9]\d* bài R\/L|[1-9]\d* lượt AI|bài Writing gửi lên web|lỗi/.test(b);
    if (changed || graded) log_('Cập nhật nhanh', a + ' | ' + b);
  } catch (e) {
    log_('Lỗi cập nhật nhanh', e.stack || e.message);
  } finally {
    lock.releaseLock();
  }
}

/**
 * Nút "Cập nhật bài nộp ngay" (Tổng quan) và "Chấm ngay" (trang Bài nộp) trên web giáo viên: lấy bài nộp rồi chấm
 * luôn, không chờ khung giờ chấm. Có courseWorkId (đang lọc 1 bài tập): chỉ chấm bài tập đó, dò cả Form của HS
 * đã làm mà chưa bấm "Nộp" trên Classroom.
 */
function syncNow_(p) {
  const cwId = String((p && p.courseWorkId) || '');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { message: 'Hệ thống đang cập nhật — thử lại sau 1 phút.', busy: true };
  try {
    TABLE_MEMO_ = {};
    const a = syncAll_({ activeOnly: true });
    const b = cwId ? gradeAll_({ courseWorkId: cwId }) : gradeAll_({ quick: true });
    // Writing chấm trên web: AI lỗi thì nhờ chấm lại ngay, rồi lấy trạng thái mới (AI đang chấm / đã chấm, chờ thầy xem)
    const rw = cwId ? safeStep_('AI chấm lại Writing', () => retryWebAi_(cwId)) : '';
    TABLE_MEMO_ = {};
    const w = safeStep_('Điểm web Writing', syncWritingScores_);
    log_(cwId ? 'Chấm ngay' : 'Cập nhật ngay', [a, b, rw, w].filter(String).join(' | '));
    const web = /bài Writing gửi lên web/.test(b) || rw
      ? ' Bài Writing: AI trên web chấm trong 1–3 phút, sau đó chờ thầy xem ở trang Chấm Writing (hoặc tự gửi sau 12 giờ).'
      : '';
    return { message: [a, b, rw].filter(String).join(' ') + web };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Mỗi lượt chạy bị Google dừng ở 6 phút (không kịp ghi nhật ký). Lượt mỗi giờ đã chạy quá các mốc này thì để
 * việc phụ còn lại (kết quả R/L, file phạt) sang lượt sau, ghi vào DEFERRED_STEPS (03/12: lượt 2h sáng bị dừng
 * ở bước file phạt sau khi chấm + đồng bộ đầy đủ đã dùng gần hết 6 phút).
 */
const RUN_BUDGET_RL_MS = 180000, RUN_BUDGET_PENALTY_MS = 280000;
function deferStep_(step) {
  const p = PropertiesService.getScriptProperties();
  const cur = String(p.getProperty('DEFERRED_STEPS') || '').split(',').filter(String);
  if (cur.indexOf(step) < 0) cur.push(step);
  p.setProperty('DEFERRED_STEPS', cur.join(','));
}
function deferredSteps_() {
  return String(PropertiesService.getScriptProperties().getProperty('DEFERRED_STEPS') || '').split(',').filter(String);
}
/** Lượt đêm (1h, 3h–5h) chạy bù việc lượt trước phải bỏ dở vì hết thời gian. */
function runDeferredSteps_() {
  const steps = deferredSteps_();
  if (!steps.length) return '';
  PropertiesService.getScriptProperties().deleteProperty('DEFERRED_STEPS');
  const formCache = {};
  const tm = stepTimer_();
  const out = [];
  if (steps.indexOf('rl') >= 0) out.push(tm('kết quả R/L', () => safeStep_('Kết quả R/L', () => rlAfterDeadline_({ formCache }))));
  if (steps.indexOf('penalty') >= 0 && getConfig_().penaltyOn) {
    const pen = penaltyChange_(true);
    out.push(tm('file phạt', () => safeStep_('File phạt', () => fillPenaltySheets_(false, formCache).summary)));
    PropertiesService.getScriptProperties().setProperty('PENALTY_SIG', pen.sig);
  }
  return ['Chạy bù việc lượt trước để lại'].concat(out.filter(String), [tm.report()]).join(' | ');
}

function hourlyJob() { return trackRun_(hourlyJob_, 'hourlyJob'); }
function hourlyJob_() {
  const t0 = Date.now();
  safeStep_('Cập nhật nhanh', ensureQuickSyncTrigger_);
  safeStep_('Chấm AI riêng', ensureAiWorkerTrigger_);
  safeStep_('Kiểm tra hệ thống', ensureWatchdogTrigger_);
  safeStep_('Lịch chấm', ensureGradeSlotTrigger_);
  const hour = Number(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'H'));
  // Đêm khuya (1h–5h): chỉ kiểm tra sao lưu tuần và chạy đầy đủ 1 lượt lúc 2h sáng để tiết kiệm hạn mức 90 phút/ngày
  if (hour >= 1 && hour <= 5 && hour !== 2) {
    withLock_(() => {
      const bk = safeStep_('Sao lưu', () => backupJob_(false));
      if (bk) log_('Sao lưu', bk);
      if (deferredSteps_().length) { TABLE_MEMO_ = {}; log_('Chạy tự động', runDeferredSteps_()); }
    });
    return;
  }
  TABLE_MEMO_ = {};
  withLock_(() => {
    const formCache = {};
    const tm = stepTimer_();
    // Đã chạy nhiều trong ngày: chỉ làm việc chính, việc phụ để lượt 2h sáng (ngày mới, đủ thời gian)
    const save = hour !== 2 && runtimeTodayMs_() >= RUNTIME_SAVE_MIN * 60000;
    const deep = !save && deepSyncDue_(hour);
    const n = save ? '' : tm('lớp mới', () => safeStep_('Lớp mới', detectNewCourses_));
    const a = tm('đồng bộ', () => syncAll_({ deep }));
    if (deep) PropertiesService.getScriptProperties().setProperty('LAST_DEEP_SYNC_MS', String(Date.now()));
    const h = save ? '' : tm('HS mới', () => safeStep_('HS mới', syncNewStudents_));
    if (!save) tm('mẫu Speaking', () => safeStep_('Mẫu Speaking', backfillSpeakingSamples_));
    const bk = save ? '' : tm('sao lưu', () => safeStep_('Sao lưu', () => backupJob_(false)));
    if (bk) log_('Sao lưu', bk);
    const ar = hour === 2 ? tm('lưu trữ', () => safeStep_('Lưu trữ bài cũ', archiveOldSubmissions_)) : '';
    const rc = [safeStep_('Kiểm tra lại Writing', recheckWritingSkips_), safeStep_('Bài nộp thiếu', recheckIncompleteFiles_)].filter(String).join(' | ');
    // Chấm đầy đủ lúc 2h sáng, hoặc khi một khung giờ chấm bị lỡ (trigger không chạy); còn lại chỉ gửi Writing lên web
    const fullGrade = hour === 2 || gradeSlotMissed_();
    const b = tm('chấm', () => gradeAll_({ formCache, light: !deep, webOnly: !fullGrade }));
    if (fullGrade) PropertiesService.getScriptProperties().setProperty('GRADE_OK_AT', new Date().toISOString());
    const w = tm('điểm web Writing', () => syncWritingScores_());
    const wt = safeStep_('Gắn lớp cho web Writing', tagWritingEssays_);
    const aa = getConfig_().autoSend ? safeStep_('Tự duyệt', autoApproveOverdue_) : '';
    const c = getConfig_().autoSend ? tm('gửi nhận xét', () => sendApprovedFeedback_()) : '';
    // Việc lượt trước phải để lại vì hết thời gian: làm lượt này (file phạt thì điền lại toàn bộ)
    const owed = deferredSteps_();
    if (owed.length) PropertiesService.getScriptProperties().deleteProperty('DEFERRED_STEPS');
    const late = [];
    let d = '';
    if (!save || owed.indexOf('rl') >= 0) {
      if (Date.now() - t0 < RUN_BUDGET_RL_MS) d = tm('kết quả R/L', () => rlAfterDeadline_({ formCache }));
      else { deferStep_('rl'); late.push('kết quả R/L'); }
    }
    let p = '';
    if ((!save || owed.indexOf('penalty') >= 0) && getConfig_().penaltyOn) {
      // File phạt: chỉ mở khi bài nộp / điểm / hạn nộp có thay đổi từ lần điền trước (lúc 2h sáng luôn điền lại)
      const pen = penaltyChange_(hour === 2 || owed.indexOf('penalty') >= 0);
      if (pen.changed) {
        if (Date.now() - t0 < RUN_BUDGET_PENALTY_MS) {
          p = tm('file phạt', () => fillPenaltySheets_(false, formCache).summary);
          PropertiesService.getScriptProperties().setProperty('PENALTY_SIG', pen.sig);
        } else { deferStep_('penalty'); late.push('file phạt'); }
      }
    }
    if (late.length) d = [d, 'Gần hết 6 phút: để ' + late.join(', ') + ' sang lượt sau'].filter(String).join(' | ');
    log_('Chạy tự động', [n, a, h, ar, rc, b, w, wt, aa, c, d, p,
      save ? 'Tiết kiệm thời gian chạy: kết quả R/L, file phạt, sao lưu để lượt 2h sáng' : '', tm.report()].filter(String).join(' | '));
  });
}

/**
 * Lượt mỗi giờ chỉ lấy bài nộp của bài tập còn mở (hạn trong 7 ngày gần đây); bài cũ hơn được lấy
 * ở lượt đầy đủ mỗi 6 giờ và lúc 2h sáng. Bài cũ hầu như không đổi nên tiết kiệm nhiều thời gian chạy.
 */
const DEEP_SYNC_HOURS = 6;
function deepSyncDue_(hour) {
  if (hour === 2) return true;
  const last = Number(PropertiesService.getScriptProperties().getProperty('LAST_DEEP_SYNC_MS') || 0);
  return !last || Date.now() - last >= DEEP_SYNC_HOURS * 3600000 - 5 * 60000;
}

/** Đo thời gian từng bước của 1 lượt chạy: tm('nhãn', fn); tm.report() -> "⏱ 48s (đồng bộ 30s, chấm 12s)". */
function stepTimer_() {
  const t0 = Date.now(), parts = [];
  const tm = (label, fn) => {
    const s0 = Date.now();
    setRunStep_(label);
    try { return fn(); } finally { parts.push([label, Date.now() - s0]); }
  };
  tm.report = () => {
    const big = parts.filter(x => x[1] >= 2000).sort((a, b) => b[1] - a[1]);
    return '⏱ ' + Math.round((Date.now() - t0) / 1000) + 's' +
      (big.length ? ' (' + big.map(x => x[0] + ' ' + Math.round(x[1] / 1000) + 's').join(', ') + ')' : '');
  };
  return tm;
}

/**
 * File phạt có cần điền lại không: so "dấu vân tay" của các dòng bài nộp (trạng thái nộp, trạng thái chấm,
 * lúc nộp) và số bài đã hết hạn với lần điền trước. force: luôn điền (lượt 2h sáng).
 */
function penaltyChange_(force) {
  const now = Date.now();
  const subs = readTable_(SH.SUB, SUB_HEADERS).rows;
  const nDue = readTable_(SH.CW, CW_HEADERS).rows.filter(w => w[C['Hạn nộp']] instanceof Date && w[C['Hạn nộp']].getTime() <= now).length;
  const text = nDue + '\n' + subs.map(r => [r[S['Submission ID']], r[S['Trạng thái']], String(r[S['Trạng thái chấm']]).slice(0, 40),
    r[S['Nộp lúc']] instanceof Date ? r[S['Nộp lúc']].getTime() : r[S['Nộp lúc']]].join('|')).join('\n');
  const sig = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, text, Utilities.Charset.UTF_8));
  return { sig, changed: force || PropertiesService.getScriptProperties().getProperty('PENALTY_SIG') !== sig };
}

function dailyReminderJob() { return trackRun_(dailyReminderJob_, 'dailyReminderJob'); }
function dailyReminderJob_() {
  withLock_(() => { syncAll_(); log_('Nhắc nhở', sendReminders_()); });
}

function dailyReportJob() { return trackRun_(dailyReportJob_, 'dailyReportJob'); }
function dailyReportJob_() {
  withLock_(() => {
    const cfg = getConfig_();
    if (cfg.penaltyOn && cfg.penaltyTabDay > 0) { try { ensurePenaltyMonthTabs_(); } catch (e) { log_('Lỗi tạo tab tháng mới', e.message); } }
    log_('Báo cáo', sendTeacherReport_());
    try { pruneRuntime_(); } catch (e) { /* bỏ qua */ }
    try { const r = sendWeeklyReview_(cfg); if (r) log_('Ôn tập cuối tuần', r); } catch (e) { log_('Lỗi email ôn tập', e.message); }
    try { const r = postWeeklyPractice_(cfg); if (r) log_('Luyện thêm', r); } catch (e) { log_('Lỗi giao bài Luyện thêm', e.message); }
  });
}

function installTriggers() {
  removeTriggers(true);
  const cfg = getConfig_();
  const tz = Session.getScriptTimeZone();
  ScriptApp.newTrigger('hourlyJob').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('quickSyncJob').timeBased().everyMinutes(QUICK_SYNC_MINUTES).create();
  PropertiesService.getScriptProperties().setProperty('QUICK_SYNC_EVERY', String(QUICK_SYNC_MINUTES));
  ScriptApp.newTrigger('dailyReminderJob').timeBased().atHour(cfg.remindHour).everyDays(1).inTimezone(tz).create();
  ScriptApp.newTrigger('dailyReportJob').timeBased().atHour(cfg.reportHour).everyDays(1).inTimezone(tz).create();
  ScriptApp.newTrigger('watchdogJob').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('aiWorkerJob').timeBased().everyMinutes(AI_WORKER_MINUTES).create();
  PropertiesService.getScriptProperties().deleteProperty('NEXT_GRADE_AT');
  ensureGradeSlotTrigger_();
  SpreadsheetApp.getUi().alert('Đã bật chạy tự động:\n• Mỗi ' + QUICK_SYNC_MINUTES + ' phút (6h–24h): cập nhật bài HS vừa nộp, gửi bài Writing lên web\n• Chấm bài lúc ' + GRADE_SLOTS.join(', ') + ' và 2h sáng\n• Mỗi giờ: đồng bộ + gửi nhận xét đã duyệt + gửi kết quả R/L và phân tích câu hỏi khi hết hạn\n' +
    '• ' + cfg.remindHour + 'h hằng ngày: nhắc HS chưa nộp\n• ' + cfg.reportHour + 'h hằng ngày: báo cáo cho bạn');
}

function removeTriggers(silent) {
  const names = ['hourlyJob', 'quickSyncJob', 'dailyReminderJob', 'dailyReportJob', 'watchdogJob', 'gradeSlotJob'];
  ScriptApp.getProjectTriggers()
    .filter(t => names.indexOf(t.getHandlerFunction()) >= 0)
    .forEach(t => ScriptApp.deleteTrigger(t));
  if (silent !== true) SpreadsheetApp.getUi().alert('Đã tắt chạy tự động.');
}

/** Nếu lúc cấp quyền chưa tick đủ, Google sẽ hỏi lại các quyền còn thiếu. */
function requireScopes_() {
  if (typeof ScriptApp.requireAllScopes === 'function') ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
}

/** Chạy từ trình chỉnh sửa Apps Script để cấp lại quyền còn thiếu. */
function capLaiQuyen() {
  requireScopes_();
  return 'Đã đủ quyền';
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('Script đang chạy ở tiến trình khác, thử lại sau ít phút.');
  try { return fn(); } finally { lock.releaseLock(); }
}

// ---------------------------------------------------------------------------
// CÀI ĐẶT
// ---------------------------------------------------------------------------
function setup() {
  requireScopes_();
  const ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetTimeZone(Session.getScriptTimeZone());

  // Cấu hình
  const cfg = sheet_(SH.CFG);
  if (cfg.getLastRow() === 0) {
    const rows = [['Thiết lập', 'Giá trị', 'Ghi chú']].concat(CONFIG_DEFAULTS);
    cfg.getRange(1, 1, rows.length, 3).setValues(rows);
    styleHeader_(cfg, 3);
    cfg.setColumnWidth(1, 280).setColumnWidth(2, 200).setColumnWidth(3, 420);
  }
  ensureConfigRows_();

  initTable_(SH.COURSES, COURSE_HEADERS);
  initTable_(SH.CW, CW_HEADERS);
  ensureHeaders_(SH.CW, CW_HEADERS);
  initTable_(SH.SUB, SUB_HEADERS);
  initTable_(SH.KEY, KEY_HEADERS);
  ensureHeaders_(SH.KEY, KEY_HEADERS);
  initItemSheet_();
  initTable_(SH.BAND, ['Kỹ năng', 'Số câu đúng từ', 'Đến', 'Band']);
  initTable_(SH.OVERVIEW, ['Lớp', 'Học sinh', 'Email', 'Bài đã đến hạn', 'Đã nộp', 'Nộp muộn', 'Thiếu',
    'Tỉ lệ nộp', 'Band TB Reading', 'Band TB Listening', 'Band TB Writing', 'Band TB Speaking']);
  initTable_(SH.LOG, ['Thời gian', 'Sự kiện', 'Chi tiết']);
  initAssignSheet_();

  // Đáp án mẫu
  const key = sheet_(SH.KEY);
  if (key.getLastRow() === 1) {
    key.getRange(2, 1, 6, 4).setValues([
      ['MAU-R1', 1, 'TRUE', 'Chấp nhận T/True'],
      ['MAU-R1', 2, 'NOT GIVEN', 'Chấp nhận NG'],
      ['MAU-R1', 3, '(the) river', 'Từ trong ngoặc là không bắt buộc'],
      ['MAU-R1', 4, 'colour|color', 'Dấu | = nhiều đáp án đúng'],
      ['MAU-R1', 5, 'B,D', 'Chọn 2 đáp án, không phân biệt thứ tự'],
      ['MAU-R1', 6, '2,000', 'Chấp nhận 2000'],
    ]);
  }

  // Bảng quy đổi band chuẩn (thang 40 câu)
  const band = sheet_(SH.BAND);
  if (band.getLastRow() === 1) {
    const rows = [];
    DEFAULT_BANDS.forEach(([skill, table]) => table.forEach(([a, b, bd]) => rows.push([skill, a, b, bd])));
    band.getRange(2, 1, rows.length, 4).setValues(rows);
  }

  // Định dạng sheet Nộp bài
  const sub = sheet_(SH.SUB);
  sub.getRange('G:H').setNumberFormat('dd/MM/yyyy HH:mm');
  sub.getRange('O:O').setNumberFormat('dd/MM/yyyy HH:mm');
  sub.getRange('Q:R').setNumberFormat('dd/MM/yyyy HH:mm');
  sub.hideColumns(S['Submission ID'] + 1, 5);
  sub.setColumnWidth(S['Nhận xét tóm tắt'] + 1, 380);
  const statusCol = sub.getRange(2, S['Trạng thái'] + 1, sub.getMaxRows() - 1, 1);
  const colorRule = (text, color) => SpreadsheetApp.newConditionalFormatRule()
    .whenTextEqualTo(text).setBackground(color).setRanges([statusCol]).build();
  sub.setConditionalFormatRules([
    colorRule(STATUS.ON_TIME, '#d9ead3'), colorRule(STATUS.RETURNED, '#d0e0e3'),
    colorRule(STATUS.LATE, '#fce5cd'), colorRule(STATUS.MISSING, '#f4cccc'),
  ]);

  // Định dạng sheet Bài tập
  const cw = sheet_(SH.CW);
  cw.getRange('G:G').setNumberFormat('dd/MM/yyyy HH:mm');
  cw.getRange('Q:Q').setNumberFormat('dd/MM/yyyy HH:mm');
  cw.hideColumns(C['Course ID'] + 1, 2);
  cw.hideColumns(C['File đề (ID)'] + 1, 2);
  cw.hideColumns(C['Dữ liệu bài (JSON)'] + 1);
  cw.setColumnWidth(C['Đề bài cho AI'] + 1, 320);

  ss.getSheets().forEach(s => { if (s.getName() === 'Sheet1' || s.getName() === 'Trang tính1') { if (s.getLastRow() === 0) ss.deleteSheet(s); } });

  const n = refreshCourses_().total;
  initAssignSheet_(); // cập nhật danh sách lớp cho cột "Lớp"
  SpreadsheetApp.getUi().alert('Cài đặt xong!',
    'Tìm thấy ' + n + ' lớp trên Google Classroom (sheet "Lớp học").\n\n' +
    'Tiếp theo:\n1. Bỏ tick các lớp không muốn theo dõi\n2. Menu IELTS Checker > 2. Nhập Gemini API key (để chấm Speaking)\n' +
    '3. Menu IELTS Checker > Đồng bộ lớp & bài nộp\n4. Kiểm tra cột "Kỹ năng" / "Mã đáp án" trong sheet "Bài tập"\n' +
    '5. Menu IELTS Checker > Bật chạy tự động', SpreadsheetApp.getUi().ButtonSet.OK);
}

function setApiKey() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Gemini API key', 'Lấy key miễn phí tại https://aistudio.google.com/apikey rồi dán vào đây:', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const key = r.getResponseText().trim();
  if (!key) return;
  PropertiesService.getScriptProperties().setProperty('GEMINI_API_KEY', key);
  ui.alert('Đã lưu API key (lưu trong Script Properties, không hiện trên Sheet).');
}

function getConfig_() {
  const vals = sheet_(SH.CFG).getDataRange().getValues();
  const m = {};
  vals.slice(1).forEach(r => { m[String(r[0]).trim()] = r[1]; });
  const num = (k, d) => (m[k] === '' || m[k] === undefined || isNaN(Number(m[k]))) ? d : Number(m[k]);
  const bool = (k, d) => (m[k] === '' || m[k] === undefined) ? d : (m[k] === true || String(m[k]).toUpperCase() === 'TRUE');
  return {
    days: num('Số ngày theo dõi bài tập', 45),
    model: String(m['Model Gemini'] || 'gemini-flash-latest').trim(),
    maxAi: num('Số bài AI chấm tối đa mỗi lần chạy', 15),
    aiSleep: num('Nghỉ giữa các lần gọi AI (giây)', 5),
    lang: String(m['Ngôn ngữ nhận xét'] || 'Tiếng Việt'),
    autoSend: bool('Tự gửi nhận xét khi đã tick "Duyệt gửi"', true),
    autoApproveH: num('Tự duyệt bài chờ duyệt sau (giờ)', 24),
    autoSendRL: bool('Tự gửi kết quả R/L sau hạn nộp', true),
    rlDelayH: num('Gửi kết quả R/L sau hạn (giờ)', 0),
    itemAnalysis: bool('Tự phân tích câu hỏi sau hạn nộp', true),
    remindBeforeH: num('Nhắc trước hạn (giờ)', 24),
    remindOverdue: bool('Nhắc khi quá hạn', true),
    remindMaxDays: num('Số ngày nhắc tối đa sau hạn', 3),
    remindHour: num('Giờ gửi nhắc nhở hằng ngày', 19),
    reportHour: num('Giờ gửi báo cáo cho giáo viên', 7),
    teacherName: String(m['Tên giáo viên'] || ''),
    reportEmail: String(m['Email nhận báo cáo'] || '') || Session.getEffectiveUser().getEmail(),
    folderId: String(m['Thư mục lưu nhận xét (ID)'] || ''),
    writingViaWeb: String(m['Chấm Writing bằng'] === undefined ? WRITING_ENGINE_WEB : m['Chấm Writing bằng']).toLowerCase().indexOf('web') >= 0,
    writingAppUrl: String(m['Link web chấm Writing'] || DEFAULT_WRITING_APP).replace(/#.*$/, '').replace(/\/?$/, '/'),
    ocrHandwriting: bool('Dùng Gemini chép bài viết tay', true),
    penaltyOn: bool('Tự điền file phạt', false),
    penaltyDays: num('Điền file phạt cho bài hết hạn trong (ngày)', 14),
    penaltyTabDay: num('Tạo tab tháng sau trong file phạt từ ngày', 25),
    weeklyReview: bool('Gửi email ôn tập cuối tuần', true),
    council: bool('Hội đồng chấm Speaking', true),
    weeklyPractice: bool('Giao bài Luyện thêm hằng tuần', true),
    mergeAccounts: String(m['Gộp tài khoản HS'] || ''),
    hideAccounts: String(m['Ẩn tài khoản thử'] || ''),
    practiceSpeak: bool('Luyện thêm: phòng luyện nói', false),
    practiceDictation: bool('Luyện thêm: chép chính tả', false),
    forecastSheet: String(m['Sheet forecast Speaking (ID)'] || FORECAST_SHEET_DEFAULT).trim(),
    notifyIncomplete: bool('Báo HS ngay khi bài thiếu phần', true),
  };
}

/** Thêm các dòng cấu hình mới (khi cập nhật code) mà không đụng giá trị cũ. */
function ensureConfigRows_() {
  const sh = sheet_(SH.CFG);
  const have = sh.getDataRange().getValues().map(r => String(r[0]).trim());
  const missing = CONFIG_DEFAULTS.filter(r => have.indexOf(r[0]) < 0);
  if (missing.length) sh.getRange(sh.getLastRow() + 1, 1, missing.length, 3).setValues(missing);
}

/** Bổ sung tiêu đề cột mới vào cuối bảng (khi cập nhật code). */
function ensureHeaders_(name, headers) {
  const sh = sheet_(name);
  const cur = sh.getRange(1, 1, 1, headers.length).getValues()[0];
  if (cur.some((v, i) => v !== headers[i])) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    styleHeader_(sh, headers.length);
  }
}

function setConfigValue_(key, value) {
  const sh = sheet_(SH.CFG);
  const vals = sh.getDataRange().getValues();
  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][0]).trim() === key) { sh.getRange(i + 1, 2).setValue(value); return; }
  }
}

// ---------------------------------------------------------------------------
// ĐỒNG BỘ GOOGLE CLASSROOM
// ---------------------------------------------------------------------------
/**
 * Cập nhật sheet Lớp học từ Google Classroom. Lần cài đặt đầu (sheet trống): theo dõi mọi lớp.
 * Sau đó lớp mới được thêm với Theo dõi = FALSE, Trạng thái "Mới — chờ xác nhận" để giáo viên xác nhận trên web.
 * Trả về { total, added: [tên lớp mới] }.
 */
function refreshCourses_() {
  ensureHeaders_(SH.COURSES, COURSE_HEADERS);
  const t = readTable_(SH.COURSES, COURSE_HEADERS);
  const first = !t.rows.length;
  const idx = indexBy_(t.rows, COURSE_HEADERS.indexOf('Course ID'));
  const courses = listAll_(tok => Classroom.Courses.list({ teacherId: 'me', courseStates: ['ACTIVE'], pageSize: 100, pageToken: tok }), 'courses');
  const newRows = [];
  courses.forEach(c => {
    const i = idx[c.id];
    if (i === undefined) {
      let n = '';
      if (!first) try { n = listAll_(tok => Classroom.Courses.Students.list(c.id, { pageSize: 100, pageToken: tok }), 'students').length; } catch (e) { /* để trống */ }
      newRows.push([first, c.name, c.section || '', n, c.id, c.alternateLink, '', first ? COURSE_STATE.ON : COURSE_STATE.NEW]);
    } else { t.rows[i][1] = c.name; t.rows[i][2] = c.section || ''; t.rows[i][5] = c.alternateLink; }
  });
  if (t.rows.length) t.sh.getRange(2, 2, t.rows.length, 5).setValues(t.rows.map(r => r.slice(1, 6)));
  if (newRows.length) {
    const start = t.sh.getLastRow() + 1;
    t.sh.getRange(start, 1, newRows.length, COURSE_HEADERS.length).setValues(newRows);
    t.sh.getRange(start, 1, newRows.length, 1).insertCheckboxes();
    t.sh.getRange(start, 1, newRows.length, 1).setValues(newRows.map(r => [r[0]]));
  }
  return { total: courses.length, added: first ? [] : newRows.map(r => String(r[1])) };
}

/** Chạy 1 bước của job tự động; lỗi chỉ ghi Nhật ký, không làm hỏng các bước khác. */
function safeStep_(label, fn) {
  try { return fn() || ''; } catch (e) { log_('Lỗi ' + label, e.stack || e.message); return label + ': lỗi ' + e.message; }
}

/** Mỗi giờ: tìm lớp mới trên Classroom; có lớp mới thì báo giáo viên (email + thẻ trên trang Tổng quan). */
function detectNewCourses_() {
  const r = refreshCourses_();
  if (!r.added.length) return '';
  const cfg = getConfig_();
  const msg = 'Lớp mới trên Classroom: ' + r.added.join(', ');
  log_('Lớp mới', msg + ' — chờ xác nhận trên trang Tổng quan');
  try {
    const body = emHeader_('IELTS Classroom Portal', 'Có lớp mới trên Google Classroom', '') +
      emRow_('<b>' + r.added.map(esc_).join('</b>, <b>') + '</b>') +
      emRow_('Hệ thống chưa theo dõi lớp này. Mở trang <b>Tổng quan</b> và bấm <b>Bắt đầu theo dõi</b> để tự động hoá giống các lớp khác ' +
        '(đồng bộ bài nộp, chấm bài, tạo file phạt, thêm lớp vào web Writing), hoặc <b>Bỏ qua</b> nếu không phải lớp của bạn.') +
      emRow_(emButton_(cfg.writingAppUrl + '#/lop', 'Mở IELTS Classroom Portal'), '18px 28px 26px');
    MailApp.sendEmail({ to: cfg.reportEmail, subject: 'Lớp mới trên Google Classroom: ' + r.added.join(', '), htmlBody: emShell_(body, msg) });
  } catch (e) { /* hết hạn mức email: vẫn có thẻ trên web */ }
  return msg;
}

/** Mốc "bắt đầu theo dõi" của lớp (ms); 0 = tự chấm mọi bài (giáo viên bỏ chọn "chỉ tính bài từ hôm nay"). */
function trackFromMs_(sprops, courseId) {
  const v = sprops['TRACK_FROM_' + courseId];
  if (!v || v === '0') return 0;
  const t = new Date(v).getTime();
  return isNaN(t) ? 0 : t;
}

/**
 * Mỗi lớp 1 lần: đặt mốc theo dõi cho lớp chưa có (lấy giờ "Lớp mới" trong Nhật ký, nếu không có thì
 * ngày hệ thống bắt đầu chạy) rồi tắt "Chấm tự động" cho bài giao trước mốc đó.
 * Giáo viên tick lại tay một bài cũ thì hệ thống không tắt lại.
 */
function oldWorkOff_(courses, cwT, sprops) {
  const p = PropertiesService.getScriptProperties();
  let logRows = null;
  courses.forEach(course => {
    if (sprops['OLD_OFF_' + course.id]) return;
    if (!sprops['TRACK_FROM_' + course.id]) {
      if (!logRows) {
        try { logRows = sheet_(SH.LOG).getDataRange().getValues().slice(1); } catch (e) { logRows = []; }
      }
      const added = logRows.filter(r => r[1] === 'Lớp mới' && String(r[2]).indexOf('"' + course.name + '"') >= 0)[0];
      const first = logRows.filter(r => r[0] instanceof Date)[0];
      const at = added && added[0] instanceof Date ? added[0] : first ? first[0] : new Date();
      sprops['TRACK_FROM_' + course.id] = at.toISOString();
      p.setProperty('TRACK_FROM_' + course.id, at.toISOString());
    }
    const from = trackFromMs_(sprops, course.id);
    let n = 0;
    if (from) {
      cwT.rows.forEach((r, i) => {
        if (String(r[C['Course ID']]) !== course.id || r[C['Chấm tự động']] !== true) return;
        const created = r[C['Tạo lúc']] instanceof Date ? r[C['Tạo lúc']].getTime() : NaN;
        if (!(created < from)) return;
        r[C['Chấm tự động']] = false;
        cwT.sh.getRange(i + 2, C['Chấm tự động'] + 1).setValue(false);
        n++;
      });
    }
    sprops['OLD_OFF_' + course.id] = '1';
    p.setProperty('OLD_OFF_' + course.id, '1');
    if (n) log_('Bài cũ', 'Lớp "' + course.name + '": tắt "Chấm tự động" cho ' + n + ' bài giao trước ' +
      Utilities.formatDate(new Date(from), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm') +
      ' (chỉ theo dõi nộp bài). Muốn chấm lại bài nào thì tick lại ô "Chấm tự động" của bài đó.');
  });
}

/**
 * opts.activeOnly: chỉ bài tập đang mở (hạn nộp từ 3 ngày trước trở đi, hoặc giao trong 14 ngày nếu không có hạn) — dùng cho cập nhật nhanh.
 * opts.deep: lấy bài nộp của mọi bài tập. Không có (lượt mỗi giờ): bài tập hết hạn quá 7 ngày chỉ cập nhật thông tin bài, không lấy lại bài nộp.
 */
function syncAll_(opts) {
  opts = opts || {};
  ensureConfigRows_();
  ensureHeaders_(SH.CW, CW_HEADERS);
  const cfg = getConfig_();
  const courseT = readTable_(SH.COURSES, COURSE_HEADERS);
  if (!courseT.rows.length) refreshCourses_();
  const courses = readTable_(SH.COURSES, COURSE_HEADERS).rows
    .map((r, i) => ({ track: r[0] === true, name: r[1], id: String(r[4]), row: i }))
    .filter(c => c.track && c.id);

  const cwT = readTable_(SH.CW, CW_HEADERS);
  const subT = readTable_(SH.SUB, SUB_HEADERS);
  const cwIdx = indexBy_(cwT.rows, C['CourseWork ID']);
  const subIdx = indexBy_(subT.rows, S['Submission ID']);
  const newCw = [], newSub = [];
  const since = Date.now() - cfg.days * 86400000;
  const now = new Date();
  let nWork = 0, nSub = 0, nChanged = 0, nStale = 0;

  const courseSh = sheet_(SH.COURSES);
  const allCourseRows = readTable_(SH.COURSES, COURSE_HEADERS).rows;
  const sprops = PropertiesService.getScriptProperties().getProperties();
  if (!opts.activeOnly) oldWorkOff_(courses, cwT, sprops);
  const cache = CacheService.getScriptCache();

  courses.forEach(course => {
    // Danh sách HS: lượt cập nhật nhanh dùng bản lưu tạm (6 giờ); lượt mỗi giờ luôn lấy mới
    let students = null;
    const stKey = 'st_' + course.id;
    if (opts.activeOnly) { try { students = JSON.parse(cache.get(stKey) || 'null'); } catch (e) { students = null; } }
    if (!students) {
      students = {};
      listAll_(tok => Classroom.Courses.Students.list(course.id, { pageSize: 100, pageToken: tok }), 'students')
        .forEach(st => {
          students[st.userId] = {
            name: (st.profile && st.profile.name && st.profile.name.fullName) || st.userId,
            email: (st.profile && st.profile.emailAddress) || '',
          };
        });
      try { cache.put(stKey, JSON.stringify(students), 21600); } catch (e) { /* lớp quá lớn: không lưu tạm */ }
    }
    const rowIdx = allCourseRows.findIndex(r => String(r[4]) === course.id);
    if (rowIdx >= 0 && !opts.activeOnly) courseSh.getRange(rowIdx + 2, 4).setValue(Object.keys(students).length);

    const works = listAll_(tok => Classroom.Courses.CourseWork.list(course.id, { pageSize: 100, pageToken: tok }), 'courseWork')
      .filter(w => !isPracticeWork_(w)) // bài Luyện thêm tự động: không theo dõi nộp, không nhắc, không phạt
      .filter(w => {
        const due = dueDate_(w);
        const created = new Date(w.creationTime).getTime();
        if (opts.activeOnly && !(due ? due.getTime() >= Date.now() - 3 * 86400000 : created >= Date.now() - 14 * 86400000)) return false;
        return created >= since || (due && due.getTime() >= since);
      });

    works.forEach(w => {
      nWork++;
      const due = dueDate_(w);
      const mats = parseMaterials_(w.materials);
      let cwRow;
      if (cwIdx[w.id] !== undefined) {
        cwRow = cwT.rows[cwIdx[w.id]];
      } else {
        const skill = detectSkill_(w.title + ' ' + (w.description || ''));
        cwRow = new Array(CW_HEADERS.length).fill('');
        cwRow[C['Kỹ năng']] = skill;
        cwRow[C['Đề bài cho AI']] = (w.description || '').slice(0, 4000);
        // Chỉ tự chấm bài giao từ ngày lớp được thêm vào hệ thống; bài cũ hơn chỉ theo dõi nộp bài
        const from = trackFromMs_(sprops, course.id);
        const old = from && new Date(w.creationTime).getTime() < from;
        cwRow[C['Chấm tự động']] = skill !== SKILL_OTHER && !old;
        newCw.push(cwRow);
        cwIdx[w.id] = -1; // đánh dấu đã thêm
      }
      cwRow[C['Lớp']] = course.name;
      cwRow[C['Tiêu đề']] = w.title;
      cwRow[C['Hạn nộp']] = due || '';
      cwRow[C['Link']] = w.alternateLink;
      cwRow[C['Course ID']] = course.id;
      cwRow[C['CourseWork ID']] = w.id;
      if (!cwRow[C['Form URL']] && mats.formUrl) cwRow[C['Form URL']] = mats.formUrl;
      cwRow[C['File đề (ID)']] = mats.fileIds.join(',');
      cwRow[C['Tạo lúc']] = new Date(w.creationTime);
      const wType = writingTaskType_(cwRow[C['Kỹ năng']]);
      if (wType && !cwRow[C['Dạng bài Writing']]) {
        cwRow[C['Dạng bài Writing']] = writingTypeLabel_(wType, detectWritingType_(wType, cwRow[C['Đề bài cho AI']] || w.title));
      }
      const comps = componentsOf_(cwRow);
      if (comps.indexOf('Writing Task 2') >= 0 && !cwRow[C['Chủ đề Writing']]) cwRow[C['Chủ đề Writing']] = 'Other';

      // Lượt mỗi giờ (không phải lượt đầy đủ): bài đã hết hạn lâu, đã có trong sheet thì không lấy lại bài nộp
      const recent = due ? due.getTime() >= Date.now() - 7 * 86400000 : new Date(w.creationTime).getTime() >= Date.now() - 21 * 86400000;
      if (!opts.activeOnly && !opts.deep && !recent && cwIdx[w.id] >= 0) { nStale++; return; }

      let cOn = 0, cLate = 0, cMiss = 0;
      const subs = listAll_(tok => Classroom.Courses.CourseWork.StudentSubmissions.list(course.id, w.id, { pageSize: 100, pageToken: tok }), 'studentSubmissions');
      subs.forEach(s => {
        const st = students[s.userId];
        if (!st) return; // không còn trong lớp
        nSub++;
        const turnedAt = turnedInAt_(s);
        const status = statusOf_(s, turnedAt, due, now);
        if (status === STATUS.ON_TIME || (status === STATUS.RETURNED && turnedAt && !(due && turnedAt > due))) cOn++;
        else if (status === STATUS.LATE || (status === STATUS.RETURNED && turnedAt)) cLate++;
        else cMiss++;
        const work = submissionWork_(s);

        // Bài gộp (VD Reading + Writing): mỗi phần 1 dòng, ID = submissionId#phần
        comps.forEach(comp => {
          const rowId = comps.length > 1 ? s.id + '#' + comp : s.id;
          let r;
          if (subIdx[rowId] !== undefined && subIdx[rowId] >= 0) r = subT.rows[subIdx[rowId]];
          else if (subIdx[rowId] === undefined && isArchived_(rowId, due)) return; // đã chuyển sang Lưu trữ
          else if (subIdx[rowId] === undefined) {
            r = new Array(SUB_HEADERS.length).fill('');
            r[S['Duyệt gửi']] = false;
            newSub.push(r);
            subIdx[rowId] = -1 - newSub.length; // đánh dấu đã thêm
          } else return;
          r[S['Lớp']] = course.name;
          r[S['Bài tập']] = w.title;
          r[S['Kỹ năng']] = comp;
          r[S['Học sinh']] = st.name;
          r[S['Email']] = st.email;
          if (r[S['Trạng thái']] && r[S['Trạng thái']] !== status) nChanged++;
          r[S['Trạng thái']] = status;
          r[S['Nộp lúc']] = turnedAt || '';
          r[S['Hạn nộp']] = due || '';
          r[S['Bài làm']] = work.display;
          r[S['Submission ID']] = rowId;
          r[S['Course ID']] = course.id;
          r[S['CourseWork ID']] = w.id;
          r[S['User ID']] = s.userId;
          r[S['File IDs']] = work.fileIds.join(',');
        });
      });
      cwRow[C['Tổng HS']] = cOn + cLate + cMiss;
      cwRow[C['Đã nộp']] = cOn;
      cwRow[C['Nộp muộn']] = cLate;
      cwRow[C['Chưa nộp']] = cMiss;
    });
  });

  // Ghi bài tập: chỉ ghi cột hệ thống, giữ nguyên cột giáo viên đã sửa
  writeCols_(cwT, 0, 1);
  writeCols_(cwT, C['Hạn nộp'], CW_HEADERS.length - 1);
  if (newCw.length) {
    const start = cwT.sh.getLastRow() + 1;
    cwT.sh.getRange(start, 1, newCw.length, CW_HEADERS.length).setValues(newCw);
    cwT.sh.getRange(start, C['Chấm tự động'] + 1, newCw.length, 1).insertCheckboxes();
    cwT.sh.getRange(start, C['Chấm tự động'] + 1, newCw.length, 1).setValues(newCw.map(r => [r[C['Chấm tự động']]]));
  }
  const skillRule = SpreadsheetApp.newDataValidation().requireValueInList(SKILLS, true).build();
  if (cwT.sh.getLastRow() > 1 && (!opts.activeOnly || newCw.length)) {
    cwT.sh.getRange(2, C['Kỹ năng'] + 1, cwT.sh.getLastRow() - 1, 1).setDataValidation(skillRule);
    const typeLabels = Object.keys(WRITING_TYPES.task1_academic).concat(Object.keys(WRITING_TYPES.task2));
    cwT.sh.getRange(2, C['Dạng bài Writing'] + 1, cwT.sh.getLastRow() - 1, 1)
      .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(typeLabels, true).setAllowInvalid(true).build());
  }

  // Ghi bài nộp: cột 0-8 và 18-22
  writeCols_(subT, 0, 8);
  writeCols_(subT, S['Submission ID'], SUB_HEADERS.length - 1);
  if (newSub.length) {
    const start = subT.sh.getLastRow() + 1;
    subT.sh.getRange(start, 1, newSub.length, SUB_HEADERS.length).setValues(newSub);
    subT.sh.getRange(start, S['Duyệt gửi'] + 1, newSub.length, 1).insertCheckboxes();
  }

  // Sheet Tổng hợp (band trung bình, tỉ lệ nộp): tính lại khi có thay đổi hoặc ở lượt đầy đủ
  if (opts.deep || newSub.length || newCw.length || nChanged) buildOverview_();
  try { PropertiesService.getScriptProperties().setProperty('LAST_SYNC_MS', String(Date.now())); } catch (e) { /* bỏ qua */ }
  return (opts.activeOnly ? 'Cập nhật nhanh ' : 'Đồng bộ ') + courses.length + ' lớp, ' + nWork + ' bài tập, ' + nSub + ' lượt nộp (' + newSub.length + ' mới' +
    (nChanged ? ', ' + nChanged + ' đổi trạng thái' : '') + ')' + (nStale ? ', ' + nStale + ' bài cũ để lượt đầy đủ' : '') + '.';
}

function statusOf_(s, turnedAt, due, now) {
  if (s.state === 'TURNED_IN') return (due && turnedAt && turnedAt > due) || s.late ? STATUS.LATE : STATUS.ON_TIME;
  if (s.state === 'RETURNED') return STATUS.RETURNED;
  if (due && now > due) return STATUS.MISSING;
  return STATUS.NOT_YET;
}

function turnedInAt_(s) {
  let t = null;
  (s.submissionHistory || []).forEach(h => {
    if (h.stateHistory && h.stateHistory.state === 'TURNED_IN') t = h.stateHistory.stateTimestamp;
  });
  return t ? new Date(t) : null;
}

function dueDate_(w) {
  if (!w.dueDate || !w.dueDate.year) return null;
  const t = w.dueTime || {};
  // Classroom lưu giờ theo UTC; nếu không có giờ -> 23:59 giờ Việt Nam (16:59 UTC)
  const hasTime = t.hours !== undefined || t.minutes !== undefined;
  return new Date(Date.UTC(w.dueDate.year, w.dueDate.month - 1, w.dueDate.day,
    hasTime ? (t.hours || 0) : 16, hasTime ? (t.minutes || 0) : 59));
}

function parseMaterials_(materials) {
  const out = { formUrl: '', fileIds: [] };
  (materials || []).forEach(m => {
    if (m.form && m.form.formUrl && !out.formUrl) out.formUrl = m.form.formUrl;
    if (m.driveFile && m.driveFile.driveFile) out.fileIds.push(m.driveFile.driveFile.id);
  });
  return out;
}

/** Link bài làm không phải Google (OneDrive, Dropbox, Canva…): hệ thống không mở được, trả về tên miền. */
function externalLinks_(r) {
  const out = [];
  String(r[S['Bài làm']] || '').split('\n').forEach(l => {
    const m = String(l).trim().match(/^https?:\/\/([^/\s]+)/i);
    if (!m) return;
    const host = m[1].toLowerCase();
    if (/(^|\.)(google\.com|youtube\.com|youtu\.be|forms\.gle)$/.test(host)) return;
    if (out.indexOf(host) < 0) out.push(host);
  });
  return out;
}

/**
 * Báo HS ngay khi bài nộp thiếu phần (mỗi lần nộp 1 email, gộp mọi phần thiếu của bài đó):
 *  empty: file trống · external: link ngoài Google Drive · noFile: chưa đính kèm file Writing ·
 *  missingTask: thiếu Task n · noAudio: chưa có file ghi âm · noForm: bấm Nộp nhưng chưa có câu trả lời trên Form ·
 *  notTurnedIn: đã làm Form nhưng chưa bấm Nộp trên Classroom.
 * Không báo khi đã quá hạn hơn 3 ngày, hoặc khi hạn mức email hôm nay còn ít (để dành cho email kết quả, nhắc nhở).
 */
const NOTICE_GRACE_MS_ = 30 * 60000;   // bấm Nộp trước khi làm Form: chờ 30 phút mới báo
const NOTICE_MIN_QUOTA_ = 30;
function rlNoticeKind_(r, result) {
  const turned = r[S['Nộp lúc']];
  if (result.waiting && turned) {
    const t = new Date(turned).getTime();
    return !isNaN(t) && Date.now() - t >= NOTICE_GRACE_MS_ ? 'noForm' : '';
  }
  if (!turned && !result.waiting && /^Đã chấm/.test(String(result.status || '')) &&
      [STATUS.NOT_YET, STATUS.MISSING].indexOf(r[S['Trạng thái']]) >= 0) return 'notTurnedIn';
  return '';
}
function queueNotice_(notices, r, cw, kind, detail) {
  const id = String(r[S['Submission ID']] || '');
  if (!id || !String(r[S['Email']] || '').trim()) return;
  const n = notices[id] || (notices[id] = { r, cw, kinds: {} });
  (n.kinds[kind] = n.kinds[kind] || []).push(String(detail || ''));
}
function sendNotices_(notices, cfg) {
  const ids = Object.keys(notices);
  if (!ids.length || cfg.notifyIncomplete === false) return 0;
  const props = PropertiesService.getScriptProperties();
  let sent = 0, lowQuota = false;
  ids.forEach(id => {
    const n = notices[id], r = n.r;
    try {
      const due = r[S['Hạn nộp']];
      if (due instanceof Date && Date.now() - due.getTime() > 3 * 86400e3) return;
      const turned = r[S['Nộp lúc']] ? String(new Date(r[S['Nộp lúc']]).getTime()) : '';
      const key = 'NOTICE_' + id.slice(0, 80);
      let prev = null;
      try { prev = JSON.parse(props.getProperty(key) || 'null'); } catch (e) { prev = null; }
      const done = prev && prev.at === turned ? prev.kinds : [];
      if (props.getProperty('RESUBMIT_' + id.slice(0, 80))) done.push('empty', 'external'); // nhắc theo cách cũ (trước 12/2026)
      const kinds = Object.keys(n.kinds).filter(k => done.indexOf(k) < 0);
      if (!kinds.length) return;
      if (MailApp.getRemainingDailyQuota() < NOTICE_MIN_QUOTA_) { lowQuota = true; return; }
      const mail = noticeEmail_(r, n.cw, kinds, n.kinds, cfg);
      MailApp.sendEmail({ to: String(r[S['Email']]).trim(), subject: mail.subject, htmlBody: mail.html, name: cfg.teacherName || undefined });
      props.setProperty(key, JSON.stringify({ at: turned, kinds: done.concat(kinds) }));
      sent++;
    } catch (e) { log_('Lỗi báo HS bài thiếu phần', (r[S['Học sinh']] || '') + ': ' + e.message); }
  });
  if (lowQuota) log_('Chưa báo HS bài thiếu phần', 'Hạn mức email hôm nay còn dưới ' + NOTICE_MIN_QUOTA_ + ': để dành cho email kết quả và nhắc nhở.');
  return sent;
}
function noticeEmail_(r, cw, kinds, details, cfg) {
  const title = String(r[S['Bài tập']] || '').trim();
  const uniq = a => a.filter((x, i) => x && a.indexOf(x) === i);
  const parts = k => uniq(details[k] || []).map(x => String(x).replace(/^(\d)$/, 'Task $1'));
  const formSkill = k => uniq(parts(k).map(x => (x.match(/Reading|Listening/) || [''])[0])).join(' và ') || 'Reading/Listening';
  const email = String(r[S['Email']] || '').trim();
  const why = [], how = [];
  const fix = 'Em mở lại bài trên Google Classroom, bấm <b>Huỷ nộp</b>, bổ sung vào đúng file rồi bấm <b>Nộp</b> lại nhé.';
  if (kinds.indexOf('empty') >= 0) why.push('File bài làm em nộp đang <b>trống</b> (chưa có nội dung).');
  if (kinds.indexOf('external') >= 0) {
    why.push('Em nộp <b>link ngoài Google Drive</b> (VD OneDrive), hệ thống không mở được.');
    how.push('Em mở lại bài trên Google Classroom, bấm <b>Huỷ nộp</b>, tải file lên trực tiếp bằng nút <b>Thêm hoặc tạo → Tệp</b> (hoặc chọn từ Google Drive) rồi bấm <b>Nộp</b> lại nhé.');
  }
  if (kinds.indexOf('noFile') >= 0) why.push('Em đã bấm Nộp nhưng <b>chưa đính kèm file bài Writing</b>.');
  if (kinds.indexOf('missingTask') >= 0) {
    const tasks = parts('missingTask');
    why.push('Bài Writing của em còn thiếu <b>' + tasks.join(' và ') + '</b>: phần bài làm của ' + (tasks.length > 1 ? 'các Task này' : 'Task này') + ' trong file đang trống.');
  }
  if (kinds.indexOf('noAudio') >= 0) why.push('Em đã bấm Nộp nhưng <b>chưa có file ghi âm</b> bài nói (mp3/m4a).');
  if (why.length && how.length === 0) how.push(fix);
  if (kinds.indexOf('tooManyFiles') >= 0) {
    // 24/12: HS nộp 12–20 file (mỗi câu 1 file). Không bắt nộp lại: bài vẫn được chấm (từ bản chép lời)
    why.push('Bài nói em nộp gồm <b>' + esc_(parts('tooManyFiles')[0] || 'nhiều') + ' file</b> (mỗi câu một file). Bài lần này vẫn được chấm.');
    how.push('Từ bài sau, em ghi <b>mỗi Part thành 1 file</b> (Part 1, Part 2, Part 3 — tối đa 3 file) để thầy/cô nghe và chấm phần Phát âm chính xác hơn nhé.');
  }
  if (kinds.indexOf('noForm') >= 0) {
    why.push('Em đã bấm Nộp trên Classroom nhưng thầy/cô <b>chưa thấy bài làm của em trên Google Form ' + esc_(formSkill('noForm')) + '</b>. Có thể em chưa bấm <b>Gửi</b> ở cuối Form, hoặc làm Form bằng một tài khoản Google khác.');
    how.push('Em mở Form trong bài tập, làm và bấm <b>Gửi</b> bằng đúng tài khoản <b>' + esc_(email) + '</b> nhé.');
  }
  if (kinds.indexOf('notTurnedIn') >= 0) {
    why.push('Em đã làm Form <b>' + esc_(formSkill('notTurnedIn')) + '</b> rồi nhưng <b>chưa bấm Nộp</b> trên Classroom, nên bài vẫn đang tính là chưa nộp.');
    how.push('Em mở bài trên Google Classroom và bấm <b>Nộp</b> (Turn in) nhé.');
  }
  if (kinds.indexOf('missingTask') >= 0) how.push('Nếu em cố ý chỉ làm một phần thì bỏ qua email này; thầy/cô vẫn chấm phần em đã làm.');
  const only = k => kinds.length === 1 && kinds[0] === k;
  const head = only('notTurnedIn') ? 'Nhớ bấm Nộp bài' : only('tooManyFiles') ? 'Lưu ý cách nộp bài nói' : 'Bài nộp còn thiếu';
  const body = emHeader_(head, esc_(title), esc_(String(r[S['Lớp']] || ''))) +
    emRow_('Chào ' + esc_(String(r[S['Học sinh']] || 'em')) + ',') +
    why.map(x => emRow_(x)).join('') + how.map(x => emRow_(x)).join('') +
    emRow_(emButton_(String((cw && cw[C['Link']]) || 'https://classroom.google.com'), 'Mở bài trên Classroom'), '18px 28px 0') +
    emSign_(cfg.teacherName || 'Thầy/cô', 'Cảm ơn em!');
  const subject = head + ': ' + title;
  return { subject, html: emShell_(body, subject) };
}

function submissionWork_(s) {
  const links = [], fileIds = [];
  if (s.shortAnswerSubmission && s.shortAnswerSubmission.answer) links.push('Trả lời: ' + s.shortAnswerSubmission.answer);
  if (s.multipleChoiceSubmission && s.multipleChoiceSubmission.answer) links.push('Trả lời: ' + s.multipleChoiceSubmission.answer);
  const atts = (s.assignmentSubmission && s.assignmentSubmission.attachments) || [];
  atts.forEach(a => {
    if (a.driveFile) { fileIds.push(a.driveFile.id); links.push(a.driveFile.alternateLink); }
    else if (a.link) {
      links.push(a.link.url);
      // HS dán link Google Drive thay vì đính kèm: vẫn lấy file (nếu thầy/cô có quyền xem)
      const m = /(?:drive|docs)\.google\.com/.test(a.link.url) && String(a.link.url).match(/(?:\/d\/|[?&]id=)([\w-]{25,})/);
      if (m) fileIds.push(m[1]);
    }
    else if (a.youTubeVideo) links.push(a.youTubeVideo.alternateLink);
    else if (a.form) links.push(a.form.formUrl);
  });
  return { display: links.join('\n').slice(0, 2000), fileIds };
}

function detectSkill_(text) {
  const t = String(text).toLowerCase();
  if (/listening|\bnghe\b/.test(t)) return 'Listening';
  if (/reading|\bđọc\b/.test(t)) return /general|\bgt\b/.test(t) ? 'Reading (General)' : 'Reading (Academic)';
  if (/speaking|\bnói\b/.test(t)) return 'Speaking';
  if (/task\s*1/.test(t) && /writing|task|viết/.test(t)) return 'Writing Task 1';
  if (/writing|task\s*2|essay|\bviết\b/.test(t)) return 'Writing Task 2';
  return SKILL_OTHER;
}

// ---------------------------------------------------------------------------
// CHẤM BÀI
// ---------------------------------------------------------------------------
/**
 * opts.quick: bỏ qua bài AI đang "Chờ:" (để lượt thử lại 20 phút / mỗi giờ lo), tránh gọi AI dồn dập.
 * opts.webOnly: chỉ gửi bài Writing lên web chấm (ngoài khung giờ chấm, xem GRADE_SLOTS).
 */
function gradeAll_(opts) {
  opts = opts || {};
  const cfg = getConfig_();
  const cwT = readTable_(SH.CW, CW_HEADERS);
  const subT = readTable_(SH.SUB, SUB_HEADERS);
  const cwById = {};
  cwT.rows.forEach(r => { cwById[String(r[C['CourseWork ID']])] = r; });
  const keys = loadAnswerKeys_();
  const bands = loadBands_();
  const formCache = opts.formCache || {}, taskCache = {}, webCtx = {};
  let nRL = 0, nAI = 0, nWeb = 0, nErr = 0, stoppedByQuota = false, aiDown = false, nWait = 0, nLater = 0;
  const notices = {}; // báo HS bài thiếu phần: gom theo bài nộp, gửi 1 email sau khi chấm xong
  subT.gradeBuf = {};
  try {
  for (let i = 0; i < subT.rows.length; i++) {
    clearRunRow_(); // bài AI trước kết thúc bằng "continue" (quá tải, chờ…): không đổ lỗi cho nó nữa
    if (timeUp_()) break;
    // Bài chấm bằng AI tốn thời gian và lượt gọi: ghi ngay các dòng đang chờ để không mất nếu lượt chạy bị ngắt
    if (Object.keys(subT.gradeBuf).length >= 25) flushGrades_(subT);
    const r = subT.rows[i];
    if (opts.courseWorkId && String(r[S['CourseWork ID']]) !== String(opts.courseWorkId)) continue; // nút "Chấm ngay" 1 bài tập
    const cw = cwById[String(r[S['CourseWork ID']])];
    if (!cw || cw[C['Chấm tự động']] !== true) continue;

    const skill = String(r[S['Kỹ năng']] || cw[C['Kỹ năng']]); // phần (component) của dòng này
    const isRL = /^Reading|^Listening/.test(skill);
    if (isRL && r[S['Đã gửi lúc']]) continue; // đã gửi kết quả (kèm đáp án) cho HS: không chấm lại
    const isWeb = /^Writing/.test(skill) && cfg.writingViaWeb && !writingPartOf_(cw, skill);
    const isAI = !isWeb && /^Writing|^Speaking/.test(skill);
    if (!isRL && !isAI && !isWeb) continue;
    // Ngoài khung giờ chấm: chỉ chuyển bài Writing lên web (web có lịch chấm riêng), không chấm R/L, Speaking
    if (opts.webOnly && !isWeb) continue;
    if (opts.aiOnly && !isAI) continue; // lượt chấm AI riêng (aiWorkerJob): chỉ Speaking / Writing chấm trên Classroom
    RUN_ROW_ = r[S['Học sinh']] + ' — ' + r[S['Bài tập']] + ' — ' + skill;
    // R/L làm trên Form: chấm ngay khi có câu trả lời, kể cả khi HS chưa bấm "Nộp" trên Classroom.
    // Lượt cập nhật nhanh và lượt mỗi giờ (opts.light) chỉ mở Form của bài đang mở / vừa hết hạn (≤ 2 ngày);
    // bài cũ hơn (HS chưa làm Form) để lượt đầy đủ mỗi 6 giờ dò — mở Form là bước tốn thời gian nhất.
    const rlForm = isRL && rlSource_(cw, skill).formUrl;
    const due = cw[C['Hạn nộp']];
    const narrow = opts.quick || opts.light;
    const rlQuick = !narrow || !(due instanceof Date) || due.getTime() >= Date.now() - 2 * 86400e3;
    const gs = String(r[S['Trạng thái chấm']] || '');
    // Dò Form của HS chưa bấm "Nộp" trên Classroom (có thể đã làm Form): chỉ lượt mỗi giờ, không phải
    // mỗi lượt cập nhật nhanh 15 phút (mở Form tốn thời gian chạy); bài đã nộp vẫn chấm ngay ở lượt nhanh.
    const pollForm = rlForm && notGradedYet_(r) && rlQuick && !(opts.quick && !r[S['Nộp lúc']]);
    if (!needsGrading_(r) && !pollForm) continue;
    if (narrow && rlForm && !rlQuick && /^Chờ:/.test(gs)) continue;
    if ((isAI || isWeb) && nAI >= cfg.maxAi) continue;
    if ((isAI || isWeb) && noTimeForAi_()) { nLater++; continue; } // để lượt sau, tránh bị Google dừng ở 6 phút
    if (isAI || isWeb) {
      const subId = String(r[S['Submission ID']] || '');
      const kills = subId ? rowKills_(subId) : 0;
      if (kills >= ROW_KILL_MAX_) {
        nErr++;
        writeGrade_(subT, i, { status: 'Cần kiểm tra tay: lượt chạy bị dừng ' + kills + ' lần khi chấm bài này (nhiều file / file ghi âm lớn, AI chấm quá 6 phút). Bấm "Chấm lại" để thử lần nữa hoặc chấm tay.', stamp: true });
        continue;
      }
      // Speaking nhiều file (VD 12–20 file ghi âm từng câu): Gemini chấm mất vài phút. Lượt mỗi giờ đã tốn thời gian đồng bộ
      // trước khi tới đây nên không đủ 6 phút -> để lượt chấm riêng (aiRetryJob, không đồng bộ) chạy sau 1 phút (24/12)
      if (isAI && /^Speaking/.test(skill) && heavyRow_(r) && runLeftMs_() < HEAVY_MIN_LEFT_MS_) {
        const at = scheduleAiRetry_(1);
        writeGrade_(subT, i, { status: 'Chờ: bài nhiều file ghi âm, chấm ở lượt riêng' + (at ? ' lúc ' + at : '') });
        nLater++;
        continue;
      }
      RUN_ROW_ID_ = subId;
      setRunStep_((isWeb ? 'gửi Writing lên web: ' : 'chấm AI: ') + RUN_ROW_); // lượt bị dừng sẽ ghi bước này
    }
    if (opts.quick && (isAI || isWeb) && /^Chờ:/.test(gs)) continue;
    if ((stoppedByQuota || aiDown) && (isAI || (isRL && !rlForm))) { if (aiDown && isAI) nWait++; continue; } // phần cần AI để lần sau, phần khác chấm tiếp

    let result;
    try {
      if (isRL) {
        result = gradeRL_(r, cw, skill, keys, bands, formCache, cfg);
        if (result.usedAI) { nAI++; Utilities.sleep(cfg.aiSleep * 1000); }
        if (!result.skip && !result.waiting) nRL++; // chỉ đếm bài thực sự chấm được điểm
      } else if (isWeb) {
        result = sendToWritingSite_(r, cw, skill, cfg, webCtx);
        if (/^Đã gửi lên web/.test(result.status)) nWeb++;
        if (result.usedAI) { nAI++; Utilities.sleep(cfg.aiSleep * 1000); }
      } else {
        result = gradeAI_(r, cw, skill, cfg, taskCache);
        if (!result.noAI) { nAI++; Utilities.sleep(cfg.aiSleep * 1000); }
        // Nộp mỗi câu 1 file: nhắc HS lần sau gộp mỗi Part 1 file (1 lần cho mỗi bài nộp)
        if (!result.noAI && !result.resubmit && /^Speaking/.test(skill) && heavyRow_(r)) {
          result.resubmit = 'tooManyFiles';
          result.missingTask = String(String(r[S['File IDs']] || '').split(/[,\s]+/).filter(String).length);
        }
      }
    } catch (e) {
      if (e instanceof QuotaError) { if (!stoppedByQuota) { log_('Hết hạn mức AI', e.message); noteAiProblem_('Hết hạn mức', e.message); } stoppedByQuota = true; continue; }
      if (e instanceof OverloadError) {
        if (!aiDown) { log_('AI quá tải', e.message); noteAiProblem_('Quá tải', e.message); }
        aiDown = true; nWait++;
        writeGrade_(subT, i, { status: 'Chờ: Gemini quá tải, sẽ chấm lại lần sau' });
        continue;
      }
      if (e instanceof AiEmptyError) {
        // Đếm số lần AI trả lời rỗng cho bài này; quá AI_EMPTY_MAX_ lần thì báo GV kiểm tra tay
        const tries = aiEmptyTries_(r[S['Trạng thái chấm']]) + 1;
        if (tries < AI_EMPTY_MAX_) {
          writeGrade_(subT, i, { status: 'Chờ: ' + String(e.message).slice(0, 180) + ' [lần ' + tries + '/' + AI_EMPTY_MAX_ + ']' });
          continue;
        }
      } else if (e instanceof TransientError) { writeGrade_(subT, i, { status: 'Chờ: ' + String(e.message).slice(0, 200) }); continue; }
      nErr++;
      result = { status: 'Lỗi: ' + String(e.message).replace(/, sẽ chấm lại lần sau$/, ' sau ' + AI_EMPTY_MAX_ + ' lần thử').slice(0, 200), stamp: true };
      if (!(e instanceof PermanentError) && !(e instanceof AiEmptyError)) log_('Lỗi chấm ' + r[S['Học sinh']] + ' - ' + r[S['Bài tập']], e.stack || e.message);
    }
    clearRunRow_();
    if (result.skip) continue; // chưa có gì để chấm (không ghi gì)
    writeGrade_(subT, i, result);
    if (result.usedAI || (!result.noAI && !isRL)) flushGrades_(subT);
    const notice = result.resubmit || (isRL ? rlNoticeKind_(r, result) : '');
    if (notice) queueNotice_(notices, r, cw, notice, result.missingTask || skill);
  }
  } finally {
    clearRunRow_();
    flushGrades_(subT);
    subT.gradeBuf = null;
  }
  try {
    const props = PropertiesService.getScriptProperties();
    const pending = countPendingAi_(subT, cwById, cfg);
    if (pending > Number(props.getProperty('AI_PENDING') || 0)) props.deleteProperty('AI_WORKER_REST_UNTIL'); // có bài mới
    props.setProperty('AI_PENDING', String(pending));
  } catch (e) { /* bỏ qua */ }
  const nNotice = sendNotices_(notices, cfg);
  const retryAt = aiDown ? scheduleAiRetry_() : '';
  return 'Chấm: ' + nRL + ' bài R/L, ' + nAI + ' lượt AI' + (nWeb ? ', ' + nWeb + ' bài Writing gửi lên web' : '') + (nErr ? ', ' + nErr + ' lỗi (xem cột Trạng thái chấm)' : '') +
    (nNotice ? ', báo ' + nNotice + ' HS bài thiếu phần' : '') +
    (nLater ? ', để ' + nLater + ' bài AI/Writing sang lượt sau (không đủ thời gian chạy)' : '') +
    (stoppedByQuota ? ' — phần cần AI tạm dừng vì hết hạn mức Gemini, sẽ tiếp tục lần sau' : '') +
    (aiDown ? ' — Gemini quá tải: ' + nWait + ' bài chờ, ' + (retryAt ? 'thử lại lúc ' + retryAt : 'thử lại lần sau') + ', các bài khác vẫn chấm' : '');
}

/** Số bài Speaking / Writing (chấm trên Classroom) còn chờ AI chấm: lượt chấm AI riêng chỉ chạy khi > 0. */
function countPendingAi_(subT, cwById, cfg) {
  let n = 0;
  subT.rows.forEach(r => {
    const cw = cwById[String(r[S['CourseWork ID']])];
    if (!cw || cw[C['Chấm tự động']] !== true) return;
    const skill = String(r[S['Kỹ năng']] || cw[C['Kỹ năng']]);
    if (!/^Writing|^Speaking/.test(skill)) return;
    if (/^Writing/.test(skill) && cfg.writingViaWeb && !writingPartOf_(cw, skill)) return; // web Writing tự chấm
    if (needsGrading_(r)) n++;
  });
  return n;
}

// ---- Lượt chấm AI riêng (24/12, thầy duyệt): mỗi 10 phút 6h–24h chấm bài Speaking / Writing chờ AI ngay từ đầu lượt
// (không đồng bộ lớp, không chấm R/L) nên đủ thời gian; không có bài chờ (AI_PENDING = 0) thì thoát ngay, gần như không
// tốn hạn mức 90 phút/ngày. Gemini quá tải: lượt sau tự thử lại; chờ quá 2 giờ thì Whisper + AI dự phòng chấm.
const AI_WORKER_MINUTES = 10;

function ensureAiWorkerTrigger_() {
  const props = PropertiesService.getScriptProperties();
  const mine = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'aiWorkerJob');
  if (mine.length === 1 && props.getProperty('AI_WORKER_EVERY') === String(AI_WORKER_MINUTES)) return '';
  mine.forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('aiWorkerJob').timeBased().everyMinutes(AI_WORKER_MINUTES).create();
  props.setProperty('AI_WORKER_EVERY', String(AI_WORKER_MINUTES));
  return 'Đã bật lượt chấm AI mỗi ' + AI_WORKER_MINUTES + ' phút';
}

function aiWorkerJob() {
  const p = PropertiesService.getScriptProperties();
  if (Number(p.getProperty('AI_PENDING') || 0) <= 0) return; // không có bài chờ
  if (Date.now() < Number(p.getProperty('AI_WORKER_REST_UNTIL') || 0)) return; // lượt trước không chấm được gì: nghỉ
  return trackRun_(aiWorkerJob_, 'aiWorkerJob');
}
function aiWorkerJob_() {
  const hour = Number(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'H'));
  if (hour < 6) return; // đêm: lượt 2h sáng lo
  if (runtimeTodayMs_() >= (isPeakHour_(hour) ? RUNTIME_WARN_MIN : RUNTIME_SAVE_MIN) * 60000) return; // để dành hạn mức
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(2000)) return; // lượt khác đang chạy: 10 phút nữa thử lại
  TABLE_MEMO_ = {};
  try {
    const b = gradeAll_({ aiOnly: true, light: true });
    if (/[1-9]\d* lượt AI|lỗi|quá tải|hết hạn mức/.test(b)) log_('Chấm AI', b);
    // Còn bài chờ mà lượt này không chấm được bài nào (Gemini quá tải, hết hạn mức…): nghỉ 30 phút để đỡ tốn hạn mức;
    // có bài nộp mới thì lượt đồng bộ xoá mốc nghỉ
    if (!/[1-9]\d* lượt AI/.test(b)) PropertiesService.getScriptProperties().setProperty('AI_WORKER_REST_UNTIL', String(Date.now() + 30 * 60000));
  } catch (e) {
    log_('Lỗi chấm AI', e.stack || e.message);
  } finally {
    lock.releaseLock();
  }
}

/** Bài cần chấm: đã nộp, và (chưa chấm | đang "Chờ" | nộp lại sau lần chấm trước); hoặc được đặt "Chờ chấm" để chấm lại. */
function needsGrading_(r) {
  const st = r[S['Trạng thái']];
  const turned = r[S['Nộp lúc']];
  const gs = String(r[S['Trạng thái chấm']] || '');
  if (gs === 'Chờ chấm' && (turned || r[S['File IDs']])) return true;
  if (!turned || [STATUS.ON_TIME, STATUS.LATE, STATUS.RETURNED].indexOf(st) < 0) return false;
  if (!gs || gs.indexOf('Chờ') === 0) return true;
  const at = r[S['Chấm lúc']];
  return at instanceof Date && new Date(turned) > at && st !== STATUS.RETURNED;
}

function notGradedYet_(r) {
  const gs = String(r[S['Trạng thái chấm']] || '');
  return !gs || gs.indexOf('Chờ') === 0;
}

/** Dữ liệu do "Giao bài" lưu cho bài tập (đáp án, Form, đề Writing/Speaking, các phần). */
function cwData_(cw) {
  try { return JSON.parse(String(cw[C['Dữ liệu bài (JSON)']] || '') || '{}'); } catch (e) { return {}; }
}

/** Các phần được chấm riêng của 1 bài tập. */
function componentsOf_(cw) {
  const d = cwData_(cw);
  if (d.components && d.components.length) return d.components;
  const skill = String(cw[C['Kỹ năng']] || '');
  return SKILL_COMPONENTS[skill] || [skill || SKILL_OTHER];
}

/** Mã đáp án + Form của phần Reading hoặc Listening. */
function rlSource_(cw, skill) {
  const d = cwData_(cw);
  const k = /^Listening/.test(skill) ? 'L' : 'R';
  return {
    keyCode: String((d.keys && d.keys[k]) || cw[C['Mã đáp án']] || '').trim(),
    formUrl: String((d.forms && d.forms[k]) || cw[C['Form URL']] || '').trim(),
  };
}

function writeGrade_(t, i, res) {
  const r = t.rows[i];
  const prev = r.slice(S['Điểm'], S['Chấm lúc'] + 1);
  const set = (k, v) => { if (v !== undefined) r[S[k]] = v; };
  set('Điểm', res.score);
  set('Band', res.band);
  set('Nhận xét tóm tắt', res.summary);
  set('File nhận xét', res.docUrl);
  set('Trạng thái chấm', res.status);
  if (res.stamp) r[S['Chấm lúc']] = new Date();
  const next = r.slice(S['Điểm'], S['Chấm lúc'] + 1);
  if (!res.stamp && next.every((v, idx) => cellSame_(v, prev[idx]))) return;
  // Ghi theo lô: gom các dòng đã đổi, ghi 1 lần cho mỗi đoạn dòng liền nhau (flushGrades_)
  if (t.gradeBuf) { t.gradeBuf[i] = true; return; }
  rawSheet_(t).getRange(i + 2, S['Điểm'] + 1, 1, 6).setValues([next]);
}

/** Ghi các dòng điểm đang chờ trong t.gradeBuf (mỗi đoạn dòng liền nhau 1 lần ghi). Trả về số dòng đã ghi. */
function flushGrades_(t) {
  if (!t.gradeBuf) return 0;
  const idx = Object.keys(t.gradeBuf).map(Number).sort((a, b) => a - b);
  t.gradeBuf = {};
  let k = 0;
  while (k < idx.length) {
    let j = k;
    while (j + 1 < idx.length && idx[j + 1] === idx[j] + 1) j++;
    rawSheet_(t).getRange(idx[k] + 2, S['Điểm'] + 1, j - k + 1, 6)
      .setValues(idx.slice(k, j + 1).map(i => t.rows[i].slice(S['Điểm'], S['Chấm lúc'] + 1)));
    k = j + 1;
  }
  return idx.length;
}

// ---- Reading / Listening ---------------------------------------------------
function gradeRL_(r, cw, skill, keys, bands, formCache, cfg) {
  const src = rlSource_(cw, skill);
  const code = src.keyCode;
  const key = code ? keys[code] : null;
  if (code && !key) throw new PermanentError('Không thấy mã đáp án "' + code + '" trong sheet Đáp án');
  const email = String(r[S['Email']]).toLowerCase();
  let answers = null, usedAI = false;

  const formUrl = src.formUrl;
  if (formUrl) {
    const fr = getFormResponses_(formUrl, formCache);
    const resp = fr[email];
    if (!resp) {
      // HS chưa nộp bài: im lặng chờ. Đã nộp mà chưa có câu trả lời Form: báo để giáo viên biết
      return r[S['Nộp lúc']] ? { status: 'Chờ: chưa thấy câu trả lời trên Form của HS này', waiting: true } : { skip: true };
    }
    if (!key) {
      if (!resp.max) throw new PermanentError('Form không phải dạng Quiz và chưa có Mã đáp án');
      const b = toBand_(bands, skill, resp.score, resp.max);
      return {
        score: resp.score + '/' + resp.max, band: b.band,
        summary: 'Điểm theo đáp án trên Google Form' + (b.scaled ? ' (band quy đổi theo tỉ lệ /40)' : ''),
        status: 'Đã chấm', stamp: true,
      };
    }
    answers = resp.answers;
  } else {
    if (!key) return { skip: true }; // không có đáp án và không có Form: chỉ theo dõi nộp bài
    answers = extractAnswersAI_(r, Object.keys(key), cfg);
    usedAI = true;
  }

  const res = scoreAnswers_(answers, key);
  return rlGradeResult_(res, toBand_(bands, skill, res.correct, res.total), usedAI);
}

/**
 * Câu trả lời trên Google Form theo email: { email: { answers, score, max, ts } }.
 * Đọc Form là bước tốn thời gian chạy nhất, nên:
 *  - mỗi phản hồi đọc tất cả câu trả lời 1 lần (getItemResponses), không hỏi từng câu;
 *  - kết quả nhớ 6 giờ (CacheService); lần sau chỉ đọc các phản hồi mới/sửa sau lần trước (getResponses(từ lúc)).
 */
function getFormResponses_(formUrl, cache) {
  const id = formUrl;
  if (cache[id]) return cache[id];
  let form;
  try { form = FormApp.openByUrl(formUrl); }
  catch (e) { throw new PermanentError('Không mở được Form. Dán link chỉnh sửa (…/edit) của Form vào cột "Form URL" trong sheet Bài tập'); }
  const QTYPES = [FormApp.ItemType.MULTIPLE_CHOICE, FormApp.ItemType.CHECKBOX, FormApp.ItemType.LIST,
    FormApp.ItemType.TEXT, FormApp.ItemType.PARAGRAPH_TEXT];
  const items = form.getItems().filter(it => QTYPES.indexOf(it.getType()) >= 0);
  const nums = numberItems_(items.map(it => it.getTitle()));
  const numById = {};
  items.forEach((it, k) => { if (nums[k] !== null) numById[String(it.getId())] = nums[k]; });
  const sig = items.map(it => it.getId()).join(',');

  // Bản đã đọc trước đó (cùng danh sách câu hỏi): chỉ đọc thêm phản hồi mới
  const store = CacheService.getScriptCache();
  const ck = 'fr_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, formUrl));
  let saved = null;
  try { saved = JSON.parse(store.get(ck) || 'null'); } catch (e) { saved = null; }
  if (saved && saved.sig !== sig) saved = null;
  const isQuiz = saved ? saved.isQuiz : form.isQuiz();
  let max = saved ? saved.max : 0;
  if (!saved && isQuiz) items.forEach(it => { max += itemPoints_(it); });

  const out = {};
  if (saved) Object.keys(saved.out).forEach(e => { const x = saved.out[e]; out[e] = { answers: x.answers, score: x.score, max, ts: x.ts ? new Date(x.ts) : null }; });
  let last = saved ? saved.last : 0;
  const fresh = saved && last ? form.getResponses(new Date(last + 1)) : form.getResponses();
  fresh.forEach(resp => {
    const email = String(resp.getRespondentEmail() || '').toLowerCase();
    const ts = typeof resp.getTimestamp === 'function' ? resp.getTimestamp() : null;
    if (ts && ts.getTime() > last) last = ts.getTime();
    if (!email) return;
    const answers = {};
    Object.keys(numById).forEach(k => { answers[numById[k]] = ''; });
    let score = 0;
    resp.getItemResponses().forEach(ir => {
      const n = numById[String(ir.getItem().getId())];
      if (n === undefined) return;
      let a = ir.getResponse();
      if (Array.isArray(a)) a = a.join(',');
      answers[n] = a;
    });
    if (isQuiz) resp.getGradableItemResponses().forEach(g => { score += Number(g.getScore()) || 0; });
    out[email] = { answers, score, max, ts }; // phản hồi sau ghi đè phản hồi trước
  });
  try {
    const json = JSON.stringify({ sig, isQuiz, max, last, out });
    if (json.length < 95000) store.put(ck, json, 21600);
  } catch (e) { /* Form lớn: không nhớ */ }
  cache[id] = out;
  return out;
}

function itemPoints_(it) {
  try {
    switch (it.getType()) {
      case FormApp.ItemType.MULTIPLE_CHOICE: return it.asMultipleChoiceItem().getPoints();
      case FormApp.ItemType.CHECKBOX: return it.asCheckboxItem().getPoints();
      case FormApp.ItemType.LIST: return it.asListItem().getPoints();
      case FormApp.ItemType.TEXT: return it.asTextItem().getPoints();
      case FormApp.ItemType.PARAGRAPH_TEXT: return it.asParagraphTextItem().getPoints();
    }
  } catch (e) { /* ignore */ }
  return 0;
}

/**
 * Đánh số câu hỏi trên Form. Nếu tiêu đề có số ở đầu ("1.", "Q12", "Question 3") thì dùng số đó,
 * câu không có số (Họ tên, Lớp…) bị bỏ qua. Nếu không, đánh số tuần tự, bỏ qua câu hỏi thông tin cá nhân.
 */
function numberItems_(titles) {
  const re = /^\s*(?:q(?:uestion)?\.?\s*|câu\s*)?(\d{1,3})\b/i;
  const parsed = titles.map(t => { const m = String(t).match(re); return m ? Number(m[1]) : null; });
  const withNum = parsed.filter(n => n !== null).length;
  if (withNum && withNum >= titles.length / 2) return parsed.map(n => (n === null ? null : String(n)));
  const info = /(họ.*tên|tên|name|email|lớp|class|mã\s*số|student\s*id|sđt|phone)/i;
  let k = 0;
  return titles.map(t => (info.test(String(t)) ? null : String(++k)));
}

function extractAnswersAI_(r, qnums, cfg) {
  const content = collectFileParts_(String(r[S['File IDs']] || ''), r[S['Bài làm']]);
  if (!content.parts.length) throw new PermanentError('Không có file/đáp án để chấm. ' + content.notes.join(' '));
  const prompt = 'You are reading a student\'s answer sheet for an IELTS Reading/Listening exercise. ' +
    'Extract exactly what the student wrote for each of these question numbers: ' + qnums.join(', ') + '. ' +
    'Do NOT correct spelling. If a question is unanswered or illegible, use "". ' +
    'Return JSON only: {"answers": {"1": "...", "2": "..."}}';
  const json = callGemini_([{ text: prompt }].concat(content.parts), cfg);
  return (json && json.answers) || {};
}

// ---- So khớp đáp án --------------------------------------------------------
function loadAnswerKeys_() {
  const vals = sheet_(SH.KEY).getDataRange().getValues().slice(1);
  const keys = {};
  vals.forEach(r => {
    const code = String(r[0]).trim(), q = String(r[1]).trim();
    if (!code || !q || r[2] === '') return;
    (keys[code] = keys[code] || {})[q] = String(r[2]);
    const m = String(r[3] || '').match(/Cặp:\s*([\d,\s-]+)/);
    if (m && !keys[code]._pairs) Object.defineProperty(keys[code], '_pairs', { value: parsePairs_(m[1]), enumerable: false });
  });
  return keys;
}

/** "1-2,3-4" -> [[1,2],[3,4]] */
function parsePairs_(s) {
  return String(s).split(',').map(x => x.split('-').map(Number)).filter(x => x.length === 2 && x[0] && x[1] >= x[0])
    .map(x => { const out = []; for (let q = x[0]; q <= x[1]; q++) out.push(q); return out; });
}

/**
 * Câu "Choose TWO letters" theo cặp: HS ghi đúng chữ nhưng khác thứ tự vẫn được điểm.
 * Sắp lại câu trả lời trong mỗi cặp cho khớp đáp án (VD đáp án 1=C, 2=D; HS ghi 1=D, 2=C -> 1=C, 2=D).
 * HS ghi cả 2 chữ vào 1 ô ("C,D") và bỏ trống ô kia cũng được tách ra.
 */
function alignPairs_(answers, key) {
  const pairs = key && key._pairs;
  if (!pairs || !pairs.length) return answers;
  const out = Object.assign({}, answers);
  const letters = v => String(v === undefined || v === null ? '' : v).toUpperCase().split(/[\s,;&\/]+|\bAND\b/).filter(x => /^[A-L]$/.test(x));
  pairs.forEach(qs => {
    let given = [];
    qs.forEach(q => { given = given.concat(letters(out[q])); });
    given = given.filter((x, i) => given.indexOf(x) === i).slice(0, qs.length);
    if (!given.length) return;
    const rest = given.slice();
    const res = {};
    qs.forEach(q => {
      const i = rest.findIndex(x => matchAnswer_(x, key[q]));
      if (i >= 0) { res[q] = rest[i]; rest.splice(i, 1); }
    });
    qs.forEach(q => { if (res[q] === undefined) res[q] = rest.length ? rest.shift() : ''; out[q] = res[q]; });
  });
  return out;
}

function scoreAnswers_(answers, key) {
  answers = alignPairs_(answers || {}, key);
  const wrong = [];
  let correct = 0;
  const qs = Object.keys(key).sort((a, b) => Number(a) - Number(b));
  qs.forEach(q => {
    const given = answers[q] !== undefined ? String(answers[q]) : '';
    if (matchAnswer_(given, key[q])) correct++;
    else wrong.push({ q, given, expected: key[q] });
  });
  return { correct, total: qs.length, wrong };
}

const ANSWER_SYNONYMS = {
  't': 'true', 'true': 'true', 'đúng': 'true',
  'f': 'false', 'false': 'false', 'sai': 'false',
  'ng': 'not given', 'not given': 'not given', 'notgiven': 'not given', 'not-given': 'not given',
  'y': 'yes', 'yes': 'yes', 'n': 'no', 'no': 'no',
};

function normAnswer_(s) {
  let x = String(s === null || s === undefined ? '' : s).toLowerCase()
    .replace(/[‘’\u0060]/g, "'").replace(/[“”]/g, '"')
    .replace(/(\d),(?=\d{3}\b)/g, '$1')        // 2,000 -> 2000
    .replace(/\s+/g, ' ').trim()
    .replace(/^["']+|["']+$/g, '')
    .replace(/[.;:!]+$/, '').trim();
  if (ANSWER_SYNONYMS[x]) x = ANSWER_SYNONYMS[x];
  return x;
}

function letterSet_(s) {
  const x = normAnswer_(s);
  if (!/^[a-z](\s*(,|&|and|\s)\s*[a-z])+$/.test(x)) return null;
  return x.replace(/and/g, ',').split(/[\s,&]+/).filter(String).sort().join(',');
}

/**
 * Mọi cách viết đúng của một ô đáp án.
 * - "a|b": nhiều đáp án; dấu | trong ngoặc là lựa chọn của riêng phần đó: "(a|their) postcard" → a postcard,
 *   their postcard, postcard.
 * - Mỗi phần trong ngoặc là tuỳ chọn, kể cả nhiều phần: "(the) (old) barn" → the old barn, old barn, the barn, barn.
 * - Ghi chú sau "– sai: …" / "- wrong: …" (bẫy) không phải đáp án, bỏ đi.
 */
const ANSWER_NOTE_RE_ = /\s*[–—-]+\s*(sai|bẫy|wrong|not|distractors?|trap)\s*:.*$/i;
function splitTop_(s, sep) {
  const out = [];
  let depth = 0, cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    if (c === sep && depth === 0) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}
function expandOptional_(alt) {
  let forms = [''];
  const re = /\(([^()]*)\)|[^()]+/g;
  let m;
  while ((m = re.exec(alt))) {
    const choices = m[1] !== undefined ? m[1].split('|').concat(['']) : [m[0]];
    const next = [];
    forms.forEach(f => choices.forEach(c => { if (next.length < 64) next.push(f + ' ' + c + ' '); }));
    forms = next;
  }
  return forms;
}
function expandVariants_(expected) {
  const out = [];
  const text = String(expected).replace(ANSWER_NOTE_RE_, '');
  splitTop_(text, '|').forEach(alt => {
    expandOptional_(alt).forEach(v => {
      const n = normAnswer_(v);
      if (n && out.indexOf(n) < 0) out.push(n);
    });
  });
  return out;
}
/** Giờ: 7:45 = 7.45 (IDP chấp nhận cả hai). */
function normTime_(s) { return String(s).replace(/\b(\d{1,2})\s*[:.]\s*(\d{2})\b/g, '$1.$2'); }

// Từ/đơn vị thường in sẵn trong đề (p.m., £, weeks, Building…): HS viết thêm vẫn được chấp nhận
const PRINTED_WORDS = /(^|\s)(a|an|the|p\.?\s?m\.?|a\.?\s?m\.?|pounds?|dollars?|euros?|pence|weeks?|days?|months?|years?|minutes?|mins?|hours?|building|street|road|room|per cent|percent)(?=\s|$)/g;
function stripPrinted_(s) {
  return String(s).replace(/[£$€%]/g, ' ').replace(PRINTED_WORDS, ' ').replace(/\s+/g, ' ').trim();
}

function matchAnswer_(given, expected) {
  const g = normAnswer_(given);
  if (!g) return false;
  const gSet = letterSet_(given);
  const gDigits = g.replace(/\D/g, '');
  const variants = expandVariants_(expected);
  for (let i = 0; i < variants.length; i++) {
    const v = variants[i];
    if (g === v) return true;
    if (g.replace(/-/g, ' ') === v.replace(/-/g, ' ')) return true;
    if (normTime_(g) === normTime_(v)) return true;
    const vSet = letterSet_(v);
    if (gSet && vSet && gSet === vSet) return true;
    // Số điện thoại / mã số: chỉ so chữ số (0161 4960 738 = 0161 496 0738)
    if (/^[\d\s().+-]{5,}$/.test(v) && gDigits.length >= 5 && /^[\d\s().+-]+$/.test(g) && gDigits === v.replace(/\D/g, '')) return true;
    // Viết thêm từ/đơn vị đã in sẵn: "7.15 pm" = 7.15, "10 weeks" = 10, "Science Building" = Science, "a colleague" = colleague
    const gs = stripPrinted_(g), vs = stripPrinted_(v);
    // (chỉ khi HS viết NHIỀU hơn đáp án, không chấp nhận viết thiếu: "two" ≠ "two hours")
    if (vs && gs === vs && g.split(' ').length >= v.split(' ').length) return true;
  }
  return false;
}

// ---- Quy đổi band ----------------------------------------------------------
const DEFAULT_BANDS = [
  ['Listening', [[39, 40, 9], [37, 38, 8.5], [35, 36, 8], [33, 34, 7.5], [30, 32, 7], [27, 29, 6.5], [23, 26, 6],
    [20, 22, 5.5], [16, 19, 5], [13, 15, 4.5], [10, 12, 4], [7, 9, 3.5], [5, 6, 3], [3, 4, 2.5], [0, 2, 0]]],
  ['Reading (Academic)', [[39, 40, 9], [37, 38, 8.5], [35, 36, 8], [33, 34, 7.5], [30, 32, 7], [27, 29, 6.5], [23, 26, 6],
    [20, 22, 5.5], [16, 19, 5], [13, 15, 4.5], [10, 12, 4], [7, 9, 3.5], [5, 6, 3], [3, 4, 2.5], [0, 2, 0]]],
  ['Reading (General)', [[40, 40, 9], [39, 39, 8.5], [37, 38, 8], [36, 36, 7.5], [34, 35, 7], [32, 33, 6.5], [30, 31, 6],
    [27, 29, 5.5], [23, 26, 5], [19, 22, 4.5], [15, 18, 4], [12, 14, 3.5], [9, 11, 3], [6, 8, 2.5], [0, 5, 0]]],
];
/** Đổi phiên bản này khi sửa DEFAULT_BANDS: sheet "Quy đổi band" được ghi lại theo bảng mới (1 lần). */
const BAND_TABLE_VER = '2026-11-26';

/** Ghi bảng quy đổi chuẩn mới vào sheet "Quy đổi band" (1 lần cho mỗi BAND_TABLE_VER). */
function ensureBandTable_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('BAND_TABLE_VER') === BAND_TABLE_VER) return false;
  const sh = sheet_(SH.BAND);
  const rows = [];
  DEFAULT_BANDS.forEach(([skill, table]) => table.forEach(([a, b, bd]) => rows.push([skill, a, b, bd])));
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 4).clearContent();
  sh.getRange(2, 1, rows.length, 4).setValues(rows);
  props.setProperty('BAND_TABLE_VER', BAND_TABLE_VER);
  log_('Quy đổi band', 'Đã cập nhật bảng quy đổi Listening/Reading theo bảng chuẩn mới (' + BAND_TABLE_VER + ')');
  return true;
}

function loadBands_() {
  try { ensureBandTable_(); } catch (e) { /* vẫn đọc bảng hiện có */ }
  const vals = sheet_(SH.BAND).getDataRange().getValues().slice(1);
  const t = {};
  vals.forEach(r => { if (r[0] !== '') (t[r[0]] = t[r[0]] || []).push([Number(r[1]), Number(r[2]), r[3]]); });
  return t;
}

function toBand_(bands, skill, correct, total) {
  if (!total) return { band: '', scaled: false };
  const scaled = total !== 40;
  const raw = scaled ? Math.round(correct * 40 / total) : correct;
  const table = bands[skill] || [];
  for (let i = 0; i < table.length; i++) {
    if (raw >= table[i][0] && raw <= table[i][1]) return { band: table[i][2], scaled };
  }
  return { band: '', scaled };
}

// ---- Writing / Speaking bằng AI --------------------------------------------
function gradeAI_(r, cw, skill, cfg, taskCache) {
  const isSpeaking = skill === 'Speaking';
  let content, heavyTr = '';
  if (isSpeaking && heavyRow_(r)) {
    // Nhiều file ghi âm: Gemini nghe cả bài quá 6 phút (24/12) -> chép lời bằng Whisper, AI chấm từ bản chép lời
    heavyTr = whisperFileTranscript_(String(r[S['File IDs']] || ''));
    if (!heavyTr) throw new AiEmptyError('Không chép lời được các file ghi âm (bài nhiều file), sẽ thử lại lần sau');
    content = { parts: [{ text: heavyTr }], notes: [] };
  } else if (isSpeaking) {
    content = collectFileParts_(String(r[S['File IDs']] || ''), '', { audioOnly: true });
    if (!content.parts.length) {
      // Có file nhưng không đọc được (định dạng lạ, quá lớn, không có quyền): để thầy/cô xem tay, không tính là không làm
      if (content.notes.length) return { status: 'Lỗi — cần kiểm tra tay: ' + content.notes.join(' ') + ' Nhờ HS đổi sang mp3/m4a và nộp lại.', stamp: true, noAI: true };
      const ext = externalLinks_(r);
      if (ext.length) return { status: 'Lỗi — cần kiểm tra tay: HS nộp link ngoài Google Drive (' + ext.join(', ') + '), hệ thống không nghe được. Đã nhắc HS nộp lại file ghi âm.', stamp: true, noAI: true, resubmit: 'external' };
      return { status: 'Bỏ qua: chưa có file ghi âm (mp3/m4a/wav…).', stamp: true, noAI: true, resubmit: 'noAudio' };
    }
  } else {
    const essay = writingEssay_(r, cw, skill, cfg, false);
    if (essay.text) content = { parts: [{ text: essay.text }], notes: [], sentences: essay.sentences };
    else if (essay.stop) return { status: essay.stop, stamp: true, noAI: true, resubmit: essay.resubmit, missingTask: essay.missingTask };
    else content = collectFileParts_(String(r[S['File IDs']] || ''), r[S['Bài làm']]);
  }
  if (!content.parts.length) {
    const ext = externalLinks_(r);
    if (ext.length) return { status: 'Lỗi — cần kiểm tra tay: HS nộp link ngoài Google Drive (' + ext.join(', ') + '), hệ thống không mở được. Đã nhắc HS nộp lại.', stamp: true, noAI: true, resubmit: 'external' };
    return { status: 'Bỏ qua: không có file bài làm đọc được. ' + content.notes.join(' '), stamp: true, noAI: true };
  }
  const task = getTaskParts_(cw, skill, taskCache);
  const part = isSpeaking ? null : writingPartOf_(cw, skill);
  if (part && part.sentences) return gradeSentences_(r, skill, part, task, content, cfg, sentencesOf_(cw, part.task));
  if (part) return gradeWritingPart_(r, skill, part, task, content, cfg);
  const crit = isSpeaking ? ['FC', 'LR', 'GRA', 'P'] : [skill === 'Writing Task 1' ? 'TA' : 'TR', 'CC', 'LR', 'GRA'];

  const prompt = [
    'You are a senior, certified IELTS examiner. Assess the student\'s IELTS ' + skill + ' response strictly according to the official IELTS public band descriptors.',
    isSpeaking
      ? 'The response is an audio/video recording (or transcript). Transcribe it first, then assess Fluency & Coherence (FC), Lexical Resource (LR), Grammatical Range & Accuracy (GRA), Pronunciation (P). Pronunciation judged from audio only; if there is no audio, estimate P conservatively and say so.'
      : 'If the response is handwritten (image/PDF), transcribe it exactly first. Count the words. Assess ' +
        (skill === 'Writing Task 1' ? 'Task Achievement (TA)' : 'Task Response (TR)') +
        ', Coherence & Cohesion (CC), Lexical Resource (LR), Grammatical Range & Accuracy (GRA). Apply the under-length guidance (' +
        (skill === 'Writing Task 1' ? '150' : '250') + ' words).',
    'Be calibrated like a real examiner: do not inflate scores. Bands are 0-9 in 0.5 steps.',
    isSpeaking ? SPEAKING_SPREAD_ + speakingCalibration_(r) : '',
    'Write all comments, explanations, strengths, improvements and summary in ' + cfg.lang + '. Keep "original", "correction" and "transcript" in English.',
    isSpeaking ? SPEAKING_SUB_GUIDE_ + '\n' + SPEAKING_REPORT_RULES_ + '\nNotes, comments, explanations, titles, details and rules in ' + cfg.lang +
      '; "script", "said", "upgraded", "wrong", "right", "original", "correction" and examples in English.' : '',
    heavyTr ? 'NOTE: only a transcript is available (no audio; one recording per question, in order). Estimate Pronunciation (P) conservatively from the transcript and say so in its comment.' : '',
    'Return JSON only, with this exact shape:',
    isSpeaking ? JSON.stringify(speakingReportShape_()) : JSON.stringify({
      transcript: 'full text of the student response',
      word_count: 0,
      criteria: crit.reduce((o, c) => { o[c] = { band: 6.0, comment: '...' }; return o; }, {}),
      overall_band: 6.0,
      strengths: ['...'],
      errors: [{ original: '...', correction: '...', type: 'Grammar|Vocabulary|Coherence|Task|Pronunciation', explanation: '...' }],
      improvements: ['...'],
      model_answer_paragraph: 'a short improved version of one weak paragraph/answer (English)',
      summary: '2-3 sentences overall feedback',
    }),
    isSpeaking ? '' : 'List at most 15 of the most important errors.',
    'When a criterion comment quotes the student as an example of a problem, quote only words that really contain that problem (never a correct sentence), and say what is wrong in it.' +
      (isSpeaking ? ' Quote what the student said, not written text.' : ''),
    '--- TASK / QUESTION ---',
  ].join('\n');

  const parts = [{ text: prompt }].concat(task.parts.length ? task.parts : [{ text: '(Không có đề bài — hãy suy luận đề từ bài làm.)' }])
    .concat([{ text: '--- STUDENT RESPONSE ---' }]).concat(content.parts);

  AI_PROVIDER_ = 'gemini';
  let res, fromTranscript = false;
  try {
    res = callGemini_(parts, cfg);
    if (heavyTr) {
      fromTranscript = true;
      if (!res.transcript) res.transcript = heavyTr;
    }
  } catch (e) {
    // AI không trả lời được với file ghi âm: bước 1 chép lời (nhớ 6 giờ), bước 2 chấm từ bản chép lời.
    // Gemini quá tải / hết hạn mức (17/12, đêm chấm Final Test K232): chép lời bằng Whisper (Groq), AI dự phòng chấm
    const geminiOut = e instanceof OverloadError || e instanceof QuotaError;
    if (!(isSpeaking && (e instanceof AiEmptyError || geminiOut))) throw e;
    // Gemini quá tải thường chỉ ít lâu: chờ Gemini nghe được file (P chính xác) tới 2 giờ sau khi nộp, rồi mới chấm
    // từ bản chép lời (lượt chấm AI riêng thử lại mỗi 10 phút)
    if (geminiOut && !heavyTr && Date.now() - new Date(r[S['Nộp lúc']] || Date.now()).getTime() < GEMINI_WAIT_MS_) throw e;
    const tr = heavyTr || (geminiOut ? '' : speakingTranscript_(r, content.parts, cfg)) || whisperTranscript_(content.parts);
    if (!tr) throw e;
    const textParts = [{ text: prompt + '\nNOTE: only a transcript is available (no audio). Estimate Pronunciation (P) conservatively from the transcript and say so in its comment.' }]
      .concat(task.parts.length ? task.parts : [{ text: '(Không có đề bài — hãy suy luận đề từ bài làm.)' }])
      .concat([{ text: '--- STUDENT RESPONSE (TRANSCRIPT) ---\n' + tr }]);
    res = callGemini_(textParts, cfg);
    if (!res.transcript) res.transcript = tr;
    fromTranscript = true;
  }
  let provider = AI_PROVIDER_;
  // Nhận xét phải đúng ngôn ngữ trong Cấu hình (model dự phòng đôi khi viết tiếng Anh): hỏi lại 1 lần
  if (/Việt/i.test(String(cfg.lang)) && !looksVietnamese_(res)) {
    try {
      const again = callGemini_([{ text: 'QUAN TRỌNG: viết toàn bộ "comment", "strengths", "explanation", "improvements" và "summary" bằng TIẾNG VIỆT (giữ "original", "correction", "transcript" bằng tiếng Anh).' }].concat(parts), cfg);
      if (looksVietnamese_(again)) { res = again; provider = AI_PROVIDER_; }
    } catch (e) { /* giữ bản đầu */ }
  }
  const detailed = isSpeaking && isDetailedSpeaking_(res);
  if (detailed) {
    applySubBands_(res);
    if (!res.transcript) res.transcript = res.answers.map(a => plainScript_(a.script)).join('\n');
    res.fromTranscript = fromTranscript;
  }
  // Hội đồng chấm: chỉ khi Gemini đã nghe được file ghi âm (không chạy với bài chấm từ bản chép lời/AI dự phòng)
  let council = null;
  if (isSpeaking && provider === 'gemini' && !fromTranscript) {
    try {
      setRunStep_('hội đồng chấm: ' + RUN_ROW_);
      council = speakingCouncil_(res, content.parts.filter(p => p.inline_data && /^audio\//i.test(p.inline_data.mime_type)), task.parts, cfg, String(r[S['Submission ID']] || ''));
      if (council) { res.council = council; bumpUsage_(council.flagged ? 'councilFlagged' : 'councilAgreed'); }
    } catch (e) { console.log('Hội đồng chấm lỗi: ' + e.message); council = null; }
  }
  const critBands = crit.map(c => res.criteria && res.criteria[c] ? Number(res.criteria[c].band) : NaN);
  const overall = critBands.every(b => !isNaN(b)) ? roundIelts_(critBands.reduce((a, b) => a + b, 0) / 4) : Number(res.overall_band) || '';
  const critStr = crit.map((c, k) => c + ' ' + (isNaN(critBands[k]) ? '?' : critBands[k])).join(', ');
  // Kết quả không có band (AI trả sai dạng): không ghi "Đã chấm", chấm lại ở lượt sau (tối đa AI_EMPTY_MAX_ lần)
  if (overall === '') throw new AiEmptyError('AI trả kết quả thiếu điểm, sẽ chấm lại lần sau');
  if (fromTranscript) res.summary = '[Chấm từ bản chép lời — điểm Phát âm (P) chỉ là ước lượng, nên nghe lại file ghi âm.] ' + (res.summary || '');
  const docUrl = writeFeedbackDoc_(r, skill, crit, res, overall, cfg);
  if (isSpeaking) { try { recordSpeakingAi_(r, critBands, overall, res.transcript, council); } catch (e) { /* bỏ qua */ } }
  if (detailed) {
    res.overall = overall;
    try { saveSpeakingData_(r, res, cfg); } catch (e) { log_('Lỗi lưu dữ liệu phiếu Speaking', e.stack || e.message); }
  }

  return {
    score: isSpeaking ? '' : (res.word_count ? res.word_count + ' từ' : ''),
    band: overall,
    summary: 'Band ' + overall + ' (' + critStr + '). ' + (res.summary || ''),
    docUrl,
    status: (aiProviderName_(provider) ? 'Đã chấm (AI · ' + aiProviderName_(provider) + ') — chờ duyệt' : 'Đã chấm (AI) — chờ duyệt') +
      (council ? (council.flagged ? ' · hội đồng AI lệch nhau, thầy nên xem' : ' · hội đồng AI thống nhất') : ''),
    stamp: true,
  };
}

function roundIelts_(x) { return Math.floor(x * 2 + 0.5) / 2; }

// ---------------------------------------------------------------------------
// PHIẾU NHẬN XÉT SPEAKING CHI TIẾT (09/12/2026, thầy duyệt mẫu v4 — cách 1: PDF dựng lúc gửi)
//  - AI chấm 10 tiêu chí thành phần; điểm tiêu chí = trung bình tiêu chí thành phần, làm tròn xuống 0.5
//  - Từng câu trả lời: band + 4 tiêu chí + bài nói chữa trực tiếp ([[sai=>đúng|G: giải thích]])
//  - Dữ liệu lưu file JSON trong thư mục nhận xét; lúc gửi dựng phiếu PDF + email từ dữ liệu và band thầy duyệt
// ---------------------------------------------------------------------------
const SPK_SUBS_ = {
  FC: [['pauses', 'Ngắt nghỉ', 'Pauses'], ['micro_pauses', 'Ngập ngừng', 'Micro-pauses'],
    ['linkers', 'Phương tiện liên kết', 'Linkers'], ['development', 'Phát triển ý', 'Topic development']],
  LR: [['lex_range', 'Độ đa dạng từ vựng', 'Range'], ['less_common', 'Từ vựng ít phổ biến', 'Less common words']],
  GRA: [['gram_range', 'Độ đa dạng cấu trúc', 'Range'], ['accuracy', 'Độ chính xác', 'Accuracy']],
  P: [['mispronunciation', 'Tỉ lệ phát âm sai', 'Mispronunciation rate'], ['endings', 'Âm cuối', 'Endings']],
};
const SPK_CRIT_VI_ = {
  FC: ['Độ trôi chảy và mạch lạc', 'Fluency & Coherence', 'Trôi chảy', '🗣️'],
  LR: ['Vốn từ vựng', 'Lexical Resource', 'Từ vựng', '📚'],
  GRA: ['Độ đa dạng và chính xác ngữ pháp', 'Grammatical Range & Accuracy', 'Ngữ pháp', '🧩'],
  P: ['Phát âm', 'Pronunciation', 'Phát âm', '🎧'],
};

const SPEAKING_SUB_GUIDE_ = [
  'SCORING: score each of the 10 sub-criteria below on the IELTS scale (4.0–9.0 in 0.5 steps) using these anchors (from the public band descriptors). Do NOT give the 4 criterion bands yourself: they are the average of their sub-criteria.',
  'Fluency & Coherence:',
  '- pauses (long silent pauses, searching for words): 5 = keeps going only with slow speech/long pauses; 6 = willing to speak at length, occasional long pauses; 7 = speaks at length without noticeable effort, pauses mostly to think about content; 8 = rare, content-related only.',
  '- micro_pauses (fillers uh/um, repeated words, false starts, self-corrections): 5 = in most sentences; 6 = frequent but do not block meaning; 7 = some; 8 = occasional. Count them.',
  '- linkers (connectives and discourse markers): 5 = overuses a few (so, because, and) or uses wrong ones; 6 = a range, not always appropriate; 7 = flexible range used appropriately; 8 = skilful.',
  '- development (extending and organising answers): 5 = short or repetitive answers, limited extension; 6 = extends answers, some loss of coherence; 7 = develops topics coherently with reasons and examples; 8 = fully and appropriately.',
  'Lexical Resource:',
  '- lex_range: 5 = enough for familiar topics, little flexibility, repeats words; 6 = wide enough to talk at length, meaning clear despite some wrong choices, paraphrases mostly successful; 7 = discusses a variety of topics flexibly; 8 = wide and precise.',
  '- less_common (less common/idiomatic words, collocation): 5 = almost none, word-choice errors; 6 = some attempts, mixed success; 7 = some less common and idiomatic items with awareness of collocation, some inaccuracy; 8 = skilful, rare slips.',
  'Grammatical Range & Accuracy:',
  '- gram_range: 5 = mostly simple sentences, few complex; 6 = mix of simple and complex, limited flexibility; 7 = a range of complex structures used with some flexibility; 8 = wide range.',
  '- accuracy: 5 = basic sentences fairly accurate, complex ones usually contain errors; 6 = frequent errors in complex structures, rarely affecting meaning; 7 = many error-free sentences, some errors persist; 8 = most sentences error-free.',
  'Pronunciation:',
  '- mispronunciation (share of words mispronounced or unclear): 5 = some words unrecognisable, listener strain; 6 = generally understood, some words unclear; 7 = easy to understand, few words mispronounced; 8 = easy throughout.',
  '- endings (final consonants, -s/-ed endings, linking): 5 = frequently dropped; 6 = often dropped in fast speech; 7 = mostly kept; 8 = consistently kept.',
  'Be calibrated like a real examiner and do not inflate. If you only have a transcript (no audio), estimate pauses, micro_pauses, mispronunciation and endings conservatively and say so in their notes.',
].join('\n');

const SPEAKING_REPORT_RULES_ = [
  'Write a detailed, practical report for a Vietnamese learner, like a good private tutor. Quote the student\'s own words.',
  '"answers": EVERY question the student answered, in order. For each: "part" ("Part 1"/"Part 2"/"Part 3"), the question, the band of that answer and its 4 criterion bands (fc, lr, gra, p), and "script" = the student\'s answer exactly as spoken, with every error marked inline as [[wrong=>right|T: short explanation]] where T is G (grammar), V (vocabulary/word choice/collocation) or P (word mispronounced: wrong = what was heard, right = the intended word). Mark fillers, repeated words and false starts to delete as [[words=>|F:]]. Keep all other words exactly as spoken; do not mark correct language.',
  '"priorities": exactly 3 changes that would raise the band most, most important first; prefer repeated mistakes or habits; "count" = how many times it happens; "sub" = the sub-criterion it belongs to (one of the 10 names in Vietnamese: Ngắt nghỉ, Ngập ngừng, Phương tiện liên kết, Phát triển ý, Độ đa dạng từ vựng, Từ vựng ít phổ biến, Độ đa dạng cấu trúc, Độ chính xác, Tỉ lệ phát âm sai, Âm cuối); "wrong"/"right" = an example from the student\'s answer.',
  '"improve": the 3 weakest answers: the question, "said" = a verbatim excerpt (at most 50 words), "upgraded" = the same answer about one band higher, keeping the student\'s ideas, natural for speaking (at most 70 words).',
  '"errors": only mistakes the student repeats (count ≥ 2), at most 8, with a one-sentence "rule". "vocabulary": up to 5 overused or too simple words with better alternatives and an example built from the student\'s content. "pronunciation": up to 5 words with IPA and a short note; "intonation_tip": one tip with an example sentence. "practice": exactly 3 short tasks (about 15 minutes in total) that target the priorities.',
  'Each sub-criterion "note" = one short sentence with evidence (quote or count). Each criterion "comment" = one short sentence.',
].join('\n');

function speakingReportShape_() {
  const sub = {};
  Object.keys(SPK_SUBS_).forEach(c => SPK_SUBS_[c].forEach(s => { sub[s[0]] = { band: 6.0, note: '...' }; }));
  return {
    sub,
    criteria: { FC: { comment: '...' }, LR: { comment: '...' }, GRA: { comment: '...' }, P: { comment: '...' } },
    summary: '2-3 sentences overall feedback',
    strengths: ['...'],
    priorities: [{ title: '...', count: 0, sub: 'Độ chính xác', wrong: '...', right: '...', detail: '...' }],
    answers: [{ part: 'Part 1', question: '...', band: 6.0, fc: 6.0, lr: 6.0, gra: 6.0, p: 6.0, script: 'I [[am interesting in=>am interested in|G: feelings use -ed]] music …' }],
    improve: [{ part: 'Part 3', question: '...', band: 5.5, said: '...', upgraded: '...' }],
    errors: [{ original: '...', correction: '...', type: 'Grammar|Vocabulary', rule: '...', count: 2 }],
    vocabulary: [{ used: '...', count: 1, better: '...', example: '...' }],
    pronunciation: [{ word: '...', ipa: '/.../', note: '...' }],
    intonation_tip: '...',
    practice: ['...', '...', '...'],
    transcript: 'full text of the student response',
  };
}

/** Kết quả AI có đủ phần chấm chi tiết (AI dự phòng đôi khi chỉ trả dạng cũ). */
function isDetailedSpeaking_(res) {
  return !!res && res.sub && typeof res.sub === 'object' && Array.isArray(res.answers) && res.answers.length > 0;
}

function floorHalf_(x) { return Math.floor(x * 2 + 1e-9) / 2; }
function bandNum_(x) { const n = Number(x); return isNaN(n) ? NaN : Math.max(0, Math.min(9, Math.round(n * 2) / 2)); }

/** Điểm 4 tiêu chí = trung bình tiêu chí thành phần, làm tròn xuống 0.5 (như mẫu thầy gửi: 7.5/6.5/7.5/6.5 → 7.0). */
// ---- Hội đồng chấm Speaking (10/12): Gemini nghe audio + Groq Whisper đo độ trôi chảy + 1 AI chữ ----
// Gemini chấm đủ 4 tiêu chí như cũ. Whisper chép lời kèm mốc thời gian từng từ → đếm số từ/phút,
// khoảng lặng > 1 giây, từ đệm (phép đếm, không phải AI đoán). Một AI chữ khác (Groq/Cohere/OpenRouter)
// chấm FC/LR/GRA trên bản chép lời. Lệch > 0,5 band: lấy mức giữa và đánh dấu "thầy nên xem".
// Phát âm (P) chỉ Gemini nghe được nên giữ điểm Gemini.
const COUNCIL_GAP = 0.5;
// 26/12: chỉ gắn cờ "thầy nên xem" khi các AI lệch nhau từ 1,5 band. Lệch 1 band (thường gặp: AI chấm từ bản
// chép lời cao hơn Gemini ~0,4) vẫn lấy mức giữa nhưng không gắn cờ. Tháng 12: 13 bài gắn cờ / 7 bài thống nhất,
// K230 Final 9/12 bài bị gắn cờ, cờ thành nhiễu.
const COUNCIL_FLAG_GAP = 1.5;
// 16/12 2h sáng: lượt chạy bị Google dừng đúng ở bước hội đồng (lượt đầy đủ, ít thời gian còn lại) → nới ngưỡng,
// kiểm tra lại giờ trước AI chữ, và bài nào đã làm lượt chạy chết ở bước hội đồng thì lần sau chỉ Gemini chấm.
const COUNCIL_MIN_LEFT_MS = 150 * 1000; // còn ít hơn 150 giây trong lượt chạy: bỏ qua hội đồng
const COUNCIL_JUDGE_MIN_LEFT_MS = 75 * 1000; // còn ít hơn 75 giây sau Whisper: bỏ AI chữ, chỉ dùng số đo
const COUNCIL_MAX_B64 = 6 * 1024 * 1024; // ~4,5 MB file ghi âm (file lớn hơn: chỉ Gemini, tránh hết bộ nhớ)
const FILLER_RE_ = /^(u+h+|u+m+|e+r+|e+r+m+|a+h+|h+m+|m+h*m+)$/i;

/** Whisper (Groq) chép lời kèm mốc thời gian từng từ. null nếu không dùng được. */
function whisperTimed_(part) {
  const key = PropertiesService.getScriptProperties().getProperty('GROQ_API_KEY');
  if (!key || GROQ_DOWN_ || !part || !part.inline_data) return null;
  if (String(part.inline_data.data || '').length > COUNCIL_MAX_B64) return null;
  const mime = String(part.inline_data.mime_type).toLowerCase();
  return whisperBlob_(Utilities.newBlob(Utilities.base64Decode(part.inline_data.data), mime, 'recording.' + (GROQ_AUDIO_EXT_[mime] || 'mp3')), key);
}

/** Gửi 1 file ghi âm (Blob) cho Groq Whisper; null nếu lỗi. */
function whisperBlob_(blob, key) {
  key = key || PropertiesService.getScriptProperties().getProperty('GROQ_API_KEY');
  if (!key || GROQ_DOWN_) return null;
  if (runLeftMs_() < AI_CALL_MIN_LEFT_MS_) return null; // sắp hết 6 phút: không gọi thêm (24/12)
  const resp = UrlFetchApp.fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'post', headers: { Authorization: 'Bearer ' + key },
    payload: { file: blob, model: 'whisper-large-v3', language: 'en', response_format: 'verbose_json', 'timestamp_granularities[]': 'word', temperature: '0',
      prompt: 'Umm, let me think, uh... I mean, like, hmm, so, er, yeah.' },
    muteHttpExceptions: true,
  });
  if (resp.getResponseCode() !== 200) {
    console.log('Whisper (hội đồng) ' + resp.getResponseCode() + ': ' + resp.getContentText().slice(0, 200));
    if (resp.getResponseCode() === 401 || resp.getResponseCode() === 403) GROQ_DOWN_ = true;
    if (resp.getResponseCode() === 429) WHISPER_LIMITED_ = true;
    return null;
  }
  try { return JSON.parse(resp.getContentText()); } catch (e) { return null; }
}

/**
 * Bài Speaking nhiều file (VD mỗi câu 1 file): chép lời từng file bằng Whisper, đọc file nào gửi file đó (không gom
 * cả bài vào bộ nhớ, không tải lên Gemini). '' nếu thiếu khoá Groq hoặc có file không chép được (24/12, thầy chọn).
 */
function whisperFileTranscript_(fileIdsStr) {
  const ids = String(fileIdsStr || '').split(/[,\s]+/).filter(String);
  const texts = [];
  for (let i = 0; i < ids.length; i++) {
    let f;
    try { f = DriveApp.getFileById(ids[i]); } catch (e) { continue; }
    const name = f.getName();
    const gm = geminiMime_(f.getMimeType(), name);
    if (!gm || !/^audio\//.test(gm)) continue; // ảnh chụp, file Word… của phần khác
    if (f.getSize() > 24e6) return ''; // giới hạn của Groq: để thầy chấm tay
    // Bản chép lời từng file nhớ 6 giờ: bài nhiều file chép dần qua nhiều lượt, không làm lại từ đầu
    const ck = 'wft_' + ids[i] + '_' + f.getLastUpdated().getTime();
    let text = null;
    try { text = CacheService.getScriptCache().get(ck); } catch (e) { /* chép lại */ }
    if (text === null) {
      if (runLeftMs_() < AI_CALL_MIN_LEFT_MS_) throw new TransientError('Lượt chạy sắp hết thời gian, chép lời tiếp ở lượt sau (' + i + '/' + ids.length + ' file)');
      setRunStep_('chép lời Whisper "' + name + '" (' + (i + 1) + '/' + ids.length + '): ' + RUN_ROW_);
      const ext = String(name).split('.').pop().toLowerCase();
      const blob = f.getBlob().setName('recording.' + (GROQ_AUDIO_EXT_[gm] || ext || 'mp3'));
      const j = whisperBlob_(blob);
      // Groq giới hạn số giây ghi âm mỗi giờ (bài 20 file dùng gần hết): chờ lượt sau, không tính là lỗi (25/12, Phương)
      if (!j && WHISPER_LIMITED_) throw new TransientError('Whisper đang giới hạn lượt dùng, chép lời tiếp ở lượt sau (' + i + '/' + ids.length + ' file)');
      if (!j) return '';
      text = String(j.text || '').trim();
      try { CacheService.getScriptCache().put(ck, text.slice(0, 90000), 21600); } catch (e) { /* bỏ qua */ }
    }
    texts.push('[Recording ' + (texts.length + 1) + ': ' + name + '] ' + text);
  }
  return texts.join('\n');
}

/** Bản chép lời Whisper của mọi file ghi âm (theo thứ tự nộp); '' nếu không chép được file nào. */
function whisperTranscript_(parts) {
  const audio = (parts || []).filter(p => p && p.inline_data && /^audio\//i.test(p.inline_data.mime_type));
  if (!audio.length) return '';
  const texts = [];
  for (let i = 0; i < audio.length; i++) {
    setRunStep_('chép lời Whisper ' + (i + 1) + '/' + audio.length + ': ' + RUN_ROW_);
    const j = whisperTimed_(audio[i]);
    if (!j) return ''; // thiếu một file thì bản chép lời không đủ để chấm
    texts.push('[Recording ' + (i + 1) + '] ' + String(j.text || '').trim());
  }
  return texts.join('\n');
}

/** Chỉ số trôi chảy từ các từ có mốc thời gian (nhiều file ghi âm: cộng dồn). */
function fluencyMetrics_(clips) {
  let words = 0, fillers = 0, pauses = 0, longPauses = 0, dur = 0;
  const texts = [];
  clips.forEach(c => {
    const ws = (c.words || []).filter(w => w && typeof w.start === 'number');
    dur += Number(c.duration) || (ws.length ? ws[ws.length - 1].end : 0);
    texts.push(String(c.text || '').trim());
    ws.forEach((w, i) => {
      const bare = String(w.word || '').replace(/[^a-z]/gi, '');
      if (FILLER_RE_.test(bare)) fillers++; else if (bare) words++;
      if (i > 0) { const gap = w.start - ws[i - 1].end; if (gap > 1) pauses++; if (gap > 2.5) longPauses++; }
    });
  });
  const min = dur / 60;
  if (min < 0.25 || words < 20) return null;
  return {
    minutes: Math.round(min * 10) / 10, words, wpm: Math.round(words / min), fillers, fillersPerMin: Math.round(fillers / min * 10) / 10,
    pauses, pausesPerMin: Math.round(pauses / min * 10) / 10, longPauses, transcript: texts.join('\n'),
  };
}

/** Band FC ước lượng từ phép đếm (thô, chỉ là 1 phiếu trong hội đồng). */
function metricFcBand_(m) {
  if (!m) return NaN;
  let b = m.wpm < 70 ? 4.5 : m.wpm < 90 ? 5 : m.wpm < 110 ? 5.5 : m.wpm < 130 ? 6 : m.wpm < 150 ? 6.5 : 7;
  if (m.pausesPerMin > 6) b -= 1; else if (m.pausesPerMin > 4) b -= 0.5;
  if (m.fillersPerMin > 8) b -= 0.5;
  if (m.longPauses >= 3 && m.minutes < 4) b -= 0.5;
  return Math.max(4, Math.min(8, b));
}

/** Mức giữa: trung vị (3 phiếu) hoặc trung bình làm tròn xuống 0,5 (2 phiếu). */
function councilMid_(vals) {
  const v = vals.filter(x => !isNaN(x)).sort((a, b) => a - b);
  if (!v.length) return NaN;
  if (v.length % 2) return v[(v.length - 1) / 2];
  return floorHalf_((v[v.length / 2 - 1] + v[v.length / 2]) / 2);
}

/** AI chữ (không phải Gemini) chấm FC/LR/GRA trên bản chép lời. */
function councilTextJudge_(transcript, m, taskText) {
  const parts = [{ text: [
    'You are a certified IELTS Speaking examiner. You only have an automatic transcript of the student\'s recording and measured fluency numbers (no audio).',
    'Score Fluency & Coherence (FC), Lexical Resource (LR) and Grammatical Range & Accuracy (GRA) strictly by the public IELTS band descriptors, 0-9 in 0.5 steps. Do not inflate.',
    'Fluency measurements: ' + m.wpm + ' words per minute, ' + m.pausesPerMin + ' pauses over 1 second per minute, ' + m.fillersPerMin + ' fillers (uh/um) per minute, ' + m.minutes + ' minutes of speech.',
    'Return JSON only: {"FC": 6.0, "LR": 6.0, "GRA": 6.0, "note": "one short sentence in Vietnamese"}',
    '--- QUESTIONS ---', String(taskText || '').slice(0, 3000),
    '--- TRANSCRIPT ---', String(transcript).slice(0, 12000),
  ].join('\n') }];
  const saved = AI_PROVIDER_;
  try {
    const res = callBackupAi_(parts);
    if (!res) return null;
    const b = k => bandNum_(res[k] !== undefined ? res[k] : (res.criteria && res.criteria[k] && res.criteria[k].band));
    const out = { FC: b('FC'), LR: b('LR'), GRA: b('GRA'), note: String(res.note || '').slice(0, 300), by: aiProviderName_(AI_PROVIDER_) || AI_PROVIDER_ };
    return ['FC', 'LR', 'GRA'].some(k => !isNaN(out[k])) ? out : null;
  } finally { AI_PROVIDER_ = saved; }
}

/**
 * Chạy hội đồng trên kết quả của Gemini (sửa res.criteria khi các AI lệch nhau). Trả về tóm tắt để
 * ghi vào Trạng thái chấm và sheet Mẫu Speaking; null khi không chạy được (thiếu khoá, file lớn, hết giờ).
 */
function speakingCouncil_(res, audioParts, taskParts, cfg, rowId) {
  if (!cfg.council || !audioParts.length) return null;
  if (runLeftMs_() < COUNCIL_MIN_LEFT_MS) return null;
  // Lần trước bài này làm lượt chạy chết ở bước hội đồng: lần này bỏ qua hội đồng
  const tryKey = rowId ? 'COUNCIL_TRY_' + rowId : '';
  const props = tryKey ? PropertiesService.getScriptProperties() : null;
  if (tryKey && props.getProperty(tryKey)) { props.deleteProperty(tryKey); return null; }
  if (tryKey) props.setProperty(tryKey, '1');
  try { return speakingCouncilRun_(res, audioParts, taskParts); }
  finally { if (tryKey) props.deleteProperty(tryKey); }
}

function speakingCouncilRun_(res, audioParts, taskParts) {
  const clips = [];
  for (let i = 0; i < audioParts.length; i++) {
    const c = whisperTimed_(audioParts[i]);
    if (!c) return null;
    clips.push(c);
  }
  const m = fluencyMetrics_(clips);
  if (!m) return null;
  const taskText = (taskParts || []).map(p => p.text || '').join('\n');
  const judge = runLeftMs_() >= COUNCIL_JUDGE_MIN_LEFT_MS ? councilTextJudge_(m.transcript, m, taskText) : null;
  const gem = {};
  ['FC', 'LR', 'GRA', 'P'].forEach(k => { gem[k] = bandNum_(res.criteria && res.criteria[k] && res.criteria[k].band); });
  const metricFC = metricFcBand_(m);
  const changed = [];
  let maxGap = 0;
  ['FC', 'LR', 'GRA'].forEach(k => {
    const votes = [gem[k], judge ? judge[k] : NaN].concat(k === 'FC' ? [metricFC] : []);
    const others = votes.slice(1).filter(x => !isNaN(x));
    if (isNaN(gem[k]) || !others.length) return;
    others.forEach(x => { maxGap = Math.max(maxGap, Math.abs(x - gem[k])); });
    if (others.some(x => Math.abs(x - gem[k]) > COUNCIL_GAP)) {
      const mid = councilMid_(votes);
      if (!isNaN(mid) && mid !== gem[k]) {
        res.criteria[k].band = mid;
        changed.push(k + ' ' + gem[k] + '→' + mid);
      } else changed.push(k + ' (lệch, giữ ' + gem[k] + ')');
    }
  });
  return { gemini: gem, judge, metrics: { wpm: m.wpm, pausesPerMin: m.pausesPerMin, fillersPerMin: m.fillersPerMin, minutes: m.minutes, words: m.words },
    metricFC, changed, maxGap, flagged: maxGap >= COUNCIL_FLAG_GAP };
}

/** Dòng ngắn cho thầy (Trạng thái chấm / ô xem bài): số đo + điểm từng AI. */
function councilLine_(c) {
  if (!c) return '';
  const j = c.judge;
  return 'Hội đồng: ' + c.metrics.wpm + ' từ/phút, ' + c.metrics.pausesPerMin + ' lần ngừng >1s/phút, ' + c.metrics.fillersPerMin + ' từ đệm/phút' +
    ' · Gemini FC ' + c.gemini.FC + ' LR ' + c.gemini.LR + ' GRA ' + c.gemini.GRA +
    (j ? ' · ' + j.by + ' FC ' + j.FC + ' LR ' + j.LR + ' GRA ' + j.GRA : '') +
    (isNaN(c.metricFC) ? '' : ' · số đo FC ≈ ' + c.metricFC) +
    (c.flagged ? ' · lệch từ 1,5 band: ' + c.changed.join(', ') + ' (đã lấy mức giữa, thầy nên xem)'
      : c.changed.length ? ' · lệch ít (' + c.changed.join(', ') + ', đã lấy mức giữa)' : ' · các AI khớp nhau');
}

function applySubBands_(res) {
  res.criteria = res.criteria || {};
  Object.keys(SPK_SUBS_).forEach(c => {
    const v = SPK_SUBS_[c].map(s => bandNum_((res.sub[s[0]] || {}).band)).filter(n => !isNaN(n));
    // AI dự phòng đôi khi trả "FC": "nhận xét…" (chữ) thay vì { comment }: gán band vào chữ thì mất (17/12: bài
    // Vương, Trường SPEAKING FINAL TEST K232 có nhận xét mà không có band)
    const cur = res.criteria[c];
    res.criteria[c] = typeof cur === 'string' ? { comment: cur } : (cur && typeof cur === 'object' ? cur : {});
    if (v.length) res.criteria[c].band = floorHalf_(v.reduce((a, b) => a + b, 0) / v.length);
  });
  return res;
}

/** [[sai=>đúng|G: giải thích]] -> [{ text } | { wrong, right, type, note }] */
function parseMarkedScript_(s) {
  const out = [], re = /\[\[([\s\S]*?)=>([\s\S]*?)\|\s*([GVPF])\s*:?\s*([\s\S]*?)\]\]/g;
  let last = 0, m;
  s = String(s || '');
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ text: s.slice(last, m.index) });
    out.push({ wrong: m[1].trim(), right: m[2].trim(), type: m[3], note: m[4].trim() });
    last = re.lastIndex;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}
function plainScript_(s) {
  return parseMarkedScript_(s).map(p => p.text !== undefined ? p.text : p.type === 'F' ? '' : p.wrong).join('').replace(/\s{2,}/g, ' ').trim();
}

// ---- Lưu / đọc dữ liệu phiếu (file JSON trong thư mục nhận xét) ----
function spkDataKey_(r) { return 'SPKD_' + String(r[S['Submission ID']] || ''); }
function saveSpeakingData_(r, data, cfg) {
  if (!r[S['Submission ID']]) return;
  const props = PropertiesService.getScriptProperties();
  const json = JSON.stringify(data);
  const old = props.getProperty(spkDataKey_(r));
  try {
    if (old) { DriveApp.getFileById(old).setContent(json); return; }
  } catch (e) { /* tạo file mới */ }
  const f = feedbackFolder_(cfg).createFile('speaking-data-' + r[S['Submission ID']] + '.json', json, MimeType.PLAIN_TEXT);
  props.setProperty(spkDataKey_(r), f.getId());
}
function loadSpeakingData_(r) {
  if (String(r[S['Kỹ năng']]) !== 'Speaking' || !r[S['Submission ID']]) return null;
  const id = PropertiesService.getScriptProperties().getProperty(spkDataKey_(r));
  if (!id) return null;
  try {
    const d = JSON.parse(DriveApp.getFileById(id).getBlob().getDataAsString());
    if (!isDetailedSpeaking_(d)) return null;
    return repairSpeakingData_(d);
  }
  catch (e) { return null; }
}

/** Dữ liệu lưu trước bản 2026-12-17.1 có tiêu chí dạng chữ, không có band: tính lại band từ tiêu chí thành phần. */
function repairSpeakingData_(d) {
  const crit = Object.keys(SPK_SUBS_);
  if (crit.every(c => d.criteria && d.criteria[c] && typeof d.criteria[c] === 'object' && !isNaN(bandNum_(d.criteria[c].band)))) return d;
  applySubBands_(d);
  const b = crit.map(c => bandNum_((d.criteria[c] || {}).band));
  if ((d.overall === '' || d.overall === undefined || d.overall === null) && b.every(x => !isNaN(x))) d.overall = roundIelts_(b.reduce((a, x) => a + x, 0) / 4);
  return d;
}

// ---- Dựng HTML (dùng chung cho phiếu PDF và email) ----
const SR_ = { p: '#0f766e', pd: '#0b4f4a', mint: '#e8f7f3', coral: '#f2674a', amb: '#f3a712', ok: '#16a34a', off: '#e3ebe8', ink: '#16232a', mut: '#5f6f73',
  g: '#e0533a', v: '#7c3aed', pr: '#d97706', font: 'Arial,Helvetica,sans-serif', serif: 'Georgia,\'Times New Roman\',serif' };
function srTone_(v, ref) { return v < ref ? SR_.amb : v > ref ? SR_.ok : SR_.p; }
function srBand_(v) { return isNaN(Number(v)) || v === '' ? '–' : Number(v).toFixed(1); }
let SR_PDF_ = false; // bộ chuyển PDF của Google bỏ màu nền của <span>: trong phiếu PDF, điểm là chữ màu
function srBadge_(v, ref, size) {
  const n = Number(v);
  const c = isNaN(n) ? SR_.mut : srTone_(n, ref);
  if (SR_PDF_) return '<b style="color:' + c + ';font-size:' + ((size || 12) + 2) + 'px">' + srBand_(v) + '</b>';
  return '<span style="display:inline-block;min-width:30px;text-align:center;background-color:' + c + ';border:1px solid ' + c +
    ';color:#ffffff;font-weight:bold;font-size:' + (size || 12) + 'px;border-radius:20px;padding:2px 8px">' + srBand_(v) + '</span>';
}
function srBar_(v, ref, w) {
  const n = Number(v), pct = isNaN(n) ? 0 : Math.max(2, Math.min(100, Math.round((n - 4) / 5 * 100)));
  return '<table role="presentation" cellpadding="0" cellspacing="0" width="' + w + '" style="border-collapse:collapse"><tr>' +
    '<td width="' + pct + '%" bgcolor="' + srTone_(n, ref) + '" style="height:8px;background-color:' + srTone_(n, ref) + ';font-size:0;line-height:0">&nbsp;</td>' +
    '<td bgcolor="' + SR_.off + '" style="height:8px;background-color:' + SR_.off + ';font-size:0;line-height:0">&nbsp;</td></tr></table>';
}
function srX_(s) { return '<span style="color:' + SR_.coral + ';text-decoration:line-through">' + esc_(s) + '</span>'; }
function srY_(s) { return '<b style="color:' + SR_.ok + '">' + esc_(s) + '</b>'; }
function srCount_(n) { return Number(n) > 1 ? ' <span style="background-color:' + SR_.coral + ';color:#ffffff;border-radius:20px;font-size:11px;padding:1px 7px">' + Number(n) + ' lần</span>' : ''; }
function srH2_(t, sub) {
  return '<div style="font-family:' + SR_.serif + ';font-size:20px;color:' + SR_.pd + ';margin:24px 0 4px">' + t + '</div>' +
    (sub ? '<div style="font-size:12.5px;color:' + SR_.mut + ';margin-bottom:6px">' + sub + '</div>' : '');
}

function srHero_(m, emoji) {
  const b = Number(m.band), next = isNaN(b) ? '' : Math.min(9, b + 0.5);
  const pos = isNaN(b) ? 0 : Math.round((b - 4) / 5 * 100), tpos = next ? Math.round((next - 4) / 5 * 100) : pos;
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="' + SR_.pd + '" style="background-color:' + SR_.pd + '"><tr><td bgcolor="' + SR_.pd + '" style="background-color:' + SR_.pd + ';padding:22px 24px 18px">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>' +
    '<td width="104" valign="middle"><div style="width:92px;height:92px;border-radius:46px;background-color:#ffffff;text-align:center;line-height:92px;font-family:' + SR_.serif +
    ';font-size:36px;font-weight:bold;color:' + SR_.pd + ';border:6px solid #2bb3a3">' + esc_(srBand_(m.band)) + '</div></td>' +
    '<td valign="middle" style="padding-left:12px;color:#ffffff;font-family:' + SR_.font + '"><div style="font-size:11px;letter-spacing:3px;color:#9ee6dc">KẾT QUẢ IELTS SPEAKING</div>' +
    '<div style="font-family:' + SR_.serif + ';font-size:24px;line-height:1.2;margin:2px 0;color:#ffffff">' + esc_(m.student) + '</div>' +
    '<div style="font-size:13px;color:#cdeee8">' + esc_(m.title + ' · ' + m.cls + (m.date ? ' · ' + m.date : '')) + '</div></td></tr></table>' +
    (next ? '<div style="margin-top:16px;font-size:12px;color:#cdeee8;font-family:' + SR_.font + '">Hành trình band của em</div>' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px"><tr>' +
      '<td width="' + pos + '%" bgcolor="#2bb3a3" style="height:10px;background-color:#2bb3a3;font-size:0;line-height:0">&nbsp;</td>' +
      '<td width="' + Math.max(1, tpos - pos) + '%" bgcolor="' + SR_.amb + '" style="height:10px;background-color:' + SR_.amb + ';font-size:0;line-height:0">&nbsp;</td>' +
      '<td bgcolor="#1f6b64" style="height:10px;background-color:#1f6b64;font-size:0;line-height:0">&nbsp;</td></tr></table>' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:11px;color:#9ee6dc;margin-top:4px;font-family:' + SR_.font + '"><tr><td>4.0</td>' +
      '<td align="center" style="color:#ffffff">● Hiện tại <b>' + srBand_(b) + '</b> &nbsp;&nbsp; ⚑ Mục tiêu <b style="color:' + SR_.amb + '">' + next.toFixed(1) + '</b></td><td align="right">9.0</td></tr></table>' : '') +
    '</td></tr></table>';
}

function srCritCards_(d, overall, emoji, barW) {
  const card = c => {
    const x = SPK_CRIT_VI_[c], cb = (d.criteria[c] || {}).band;
    const rows = SPK_SUBS_[c].map(s => {
      const v = bandNum_((d.sub[s[0]] || {}).band);
      return '<tr><td style="font-size:12px;color:' + SR_.mut + ';padding:3px 6px 3px 0">' + s[1] + '</td><td style="padding:3px 4px">' + srBar_(v, cb, barW) +
        '</td><td style="font-size:11.5px;font-weight:bold;color:' + srTone_(v, cb) + ';padding:3px 0" align="right">' + srBand_(v) + '</td></tr>';
    }).join('');
    return '<td width="50%" valign="top" style="padding:6px"><div style="background-color:#ffffff;border:1px solid #dbe7e3;border-radius:14px;padding:12px 14px">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>' + (emoji ? '<td style="font-size:20px;width:30px">' + x[3] + '</td>' : '') +
      '<td><div style="font-size:13.5px;font-weight:bold;color:' + SR_.pd + ';line-height:1.25">' + x[0] + '</div><div style="font-size:10.5px;color:' + SR_.mut + '">' + x[1] + '</div></td>' +
      '<td align="right" valign="top">' + srBadge_(cb, overall, 14) + '</td></tr></table>' +
      '<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:8px">' + rows + '</table></div></td>';
  };
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>' + card('FC') + card('LR') + '</tr><tr>' + card('GRA') + card('P') + '</tr></table>';
}

/** Tiêu chí thành phần thấp nhất (1–2 mục bằng điểm thấp nhất). */
function srWeakest_(d) {
  const all = [];
  Object.keys(SPK_SUBS_).forEach(c => SPK_SUBS_[c].forEach(s => {
    const v = bandNum_((d.sub[s[0]] || {}).band);
    if (!isNaN(v)) all.push({ crit: SPK_CRIT_VI_[c][2], name: s[1], v });
  }));
  if (!all.length) return [];
  const min = Math.min.apply(null, all.map(x => x.v));
  return all.filter(x => x.v === min).slice(0, 2);
}
function srFocus_(d) {
  const w = srWeakest_(d);
  if (!w.length) return '';
  return '<div style="background-color:#fff4e0;border:1px dashed ' + SR_.amb + ';border-radius:14px;padding:12px 16px;font-size:14px;line-height:1.5">' +
    '<b>Nên luyện trước:</b> ' + w.map(x => x.crit + ' — <b>' + x.name + ' (' + x.v.toFixed(1) + ')</b>').join(' và ') + '.</div>';
}
function srQuests_(d) {
  return (d.priorities || []).slice(0, 3).map((p, k) =>
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0"><tr>' +
    '<td width="40" valign="top"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="32" height="32" align="center" bgcolor="' + SR_.p + '" style="width:32px;height:32px;border-radius:16px;background-color:' + SR_.p + ';color:#ffffff;font-weight:bold;font-size:15px">' + (k + 1) + '</td></tr></table></td>' +
    '<td bgcolor="' + SR_.mint + '" style="background-color:' + SR_.mint + ';border-radius:12px;padding:10px 14px;font-size:14px;line-height:1.55"><b style="color:' + SR_.pd + '">' + esc_(p.title) + '</b>' + srCount_(p.count) +
    (p.sub ? '<div style="font-size:11px;color:' + SR_.mut + '">' + esc_(p.sub) + '</div>' : '') +
    (p.wrong ? '<div style="margin-top:4px">' + srX_(p.wrong) + ' → ' + srY_(p.right) + '</div>' : '') +
    (p.detail ? '<div style="margin-top:3px;font-size:13px">' + esc_(p.detail) + '</div>' : '') + '</td></tr></table>').join('');
}
function srChat_(a, overall) {
  return '<div style="font-size:12px;color:' + SR_.mut + ';margin:12px 0 6px">' + esc_(a.part || '') + (a.band !== undefined ? ' · ' + srBadge_(a.band, overall, 11) : '') + ' · <i>' + esc_(a.question || '') + '</i></div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="12%"></td><td bgcolor="#f1f3f2" style="background-color:#f1f3f2;border-radius:16px 16px 16px 4px;padding:10px 14px;font-size:13.5px;line-height:1.55">' +
    '<div style="font-size:11px;color:' + SR_.mut + ';margin-bottom:2px">Em đã nói</div>"' + esc_(a.said || '') + '"</td></tr></table>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px"><tr><td bgcolor="' + SR_.p + '" style="background-color:' + SR_.p + ';color:#ffffff;border-radius:16px 16px 4px 16px;padding:10px 14px;font-size:13.5px;line-height:1.55">' +
    '<div style="font-size:11px;color:#9ee6dc;margin-bottom:2px">Nói thế này hay hơn</div>"' + esc_(a.upgraded || '') + '"</td><td width="12%"></td></tr></table>';
}
const SR_TYPES_ = { G: ['Ngữ pháp', SR_.g], V: ['Từ vựng', SR_.v], P: ['Phát âm', SR_.pr] };
function srScriptCard_(a, overall) {
  const notes = [];
  const body = parseMarkedScript_(a.script).map(p => {
    if (p.text !== undefined) return esc_(p.text);
    if (p.type === 'F') return '<span style="color:#9aa3a5;text-decoration:line-through;background-color:#f1f3f3">' + esc_(p.wrong) + '</span>';
    const t = SR_TYPES_[p.type] || SR_TYPES_.G;
    notes.push([t, p]);
    return '<span style="color:' + t[1] + ';text-decoration:line-through">' + esc_(p.wrong) + '</span> ' +
      (p.right ? '<span style="background-color:#e3f6ea;color:#11663a;font-weight:bold">' + esc_(p.right) + '</span>' : '') +
      '<sup style="color:' + t[1] + ';font-weight:bold;font-size:9px">' + notes.length + '</sup>';
  }).join('');
  const nl = notes.map((x, i) => '<tr><td style="width:18px;vertical-align:top;color:' + x[0][1] + ';font-weight:bold;font-size:10.5px">' + (i + 1) + '</td>' +
    '<td style="font-size:11px;padding-bottom:2px"><span style="color:' + x[0][1] + ';font-weight:bold">' + x[0][0] + '</span> · <span style="text-decoration:line-through;color:#9aa3a5">' + esc_(x[1].wrong) +
    '</span> → <b style="color:#11663a">' + esc_(x[1].right) + '</b>' + (x[1].note ? ' — <span style="color:' + SR_.mut + '">' + esc_(x[1].note) + '</span>' : '') + '</td></tr>').join('');
  const crit = ['fc', 'lr', 'gra', 'p'].map((k, i) => ['Trôi chảy', 'Từ vựng', 'Ngữ pháp', 'Phát âm'][i] + ' ' + srBand_(a[k])).join(' · ');
  return '<div style="background-color:#ffffff;border:1px solid #dbe7e3;border-radius:14px;padding:12px 14px;margin:10px 0;page-break-inside:avoid">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td><span style="font-size:10.5px;font-weight:bold;color:' + SR_.mut + ';letter-spacing:1px">' + esc_(String(a.part || '').toUpperCase()) + '</span>' +
    '<div style="font-size:13px;font-weight:bold;color:' + SR_.pd + '">' + esc_(a.question || '') + '</div><div style="font-size:10.5px;color:' + SR_.mut + '">' + crit + '</div></td>' +
    '<td align="right" valign="top">' + srBadge_(a.band, overall, 12) + '</td></tr></table>' +
    '<div style="font-size:12.5px;line-height:1.9;margin:8px 0 6px;padding:8px 10px;background-color:#fafcfb;border-left:3px solid #cfe3dd">' + body + '</div>' +
    (nl ? '<table role="presentation" cellpadding="0" cellspacing="0" width="100%">' + nl + '</table>' : '') + '</div>';
}
function srHeat_(v, overall) {
  const n = Number(v), low = n < overall, high = n > overall;
  const bg = isNaN(n) ? '#f1f3f3' : low ? '#fde7c3' : high ? '#c9f0d8' : '#cdeee8';
  return '<td bgcolor="' + bg + '" style="text-align:center;background-color:' + bg + ';color:' + (low ? '#8a5a00' : high ? '#11663a' : SR_.pd) +
    ';font-weight:bold;border:2px solid #ffffff;padding:6px 0;font-size:12px">' + srBand_(v) + '</td>';
}

/** Phiếu nhận xét Speaking (HTML để chuyển thành PDF). m = { student, cls, title, date, band } */
function speakingReportHtml_(d, m) {
  SR_PDF_ = true;
  try { return srPdfFix_(speakingReportHtmlInner_(d, m)); } finally { SR_PDF_ = false; }
}
// Bộ chuyển PDF của Google bỏ mọi màu nền nhưng giữ viền: thanh điểm vẽ bằng viền trên, chữ trắng đổi sang màu đậm.
function srPdfFix_(html) {
  return html
    .replace(/style="height:(\d+)px;background-color:(#[0-9a-fA-F]{6});/g, (_, h, c) => 'style="height:' + h + 'px;border-top:' + h + 'px solid ' + c + ';background-color:' + c + ';')
    .replace(/background-color:(#[0-9a-fA-F]{6});color:#ffffff;border-radius:(\d+)px/g, (_, c, r) => 'background-color:' + c + ';border:2px solid ' + c + ';color:' + c + ';border-radius:' + r + 'px')
    .replace(/color:#ffffff/g, 'color:' + SR_.pd);
}
function speakingReportHtmlInner_(d, m) {
  const ov = Number(m.band);
  const cell = 'padding:7px 8px;border-bottom:1px solid #edf2f0;font-size:12px';
  const subs = Object.keys(SPK_SUBS_).map(c => {
    const cb = (d.criteria[c] || {}).band;
    return '<div style="margin-top:12px;font-size:14px;font-weight:bold;color:' + SR_.pd + '">' + SPK_CRIT_VI_[c][0] + ' · ' + srBand_(cb) +
      ' <span style="font-weight:normal;font-size:11px;color:' + SR_.mut + '">' + SPK_CRIT_VI_[c][1] + '</span></div>' +
      (d.criteria[c] && d.criteria[c].comment ? '<div style="font-size:12px;color:' + SR_.ink + ';margin:2px 0 2px">' + esc_(d.criteria[c].comment) + '</div>' : '') +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">' + SPK_SUBS_[c].map(s => {
        const x = d.sub[s[0]] || {}, v = bandNum_(x.band);
        return '<tr><td style="padding:6px 0;width:150px;font-size:12.5px"><b>' + s[1] + '</b><div style="font-size:10px;color:' + SR_.mut + '">' + s[2] + '</div></td>' +
          '<td style="padding:6px 8px;width:160px">' + srBar_(v, cb, 150) + '</td><td style="padding:6px 4px;width:44px">' + srBadge_(v, cb, 11) + '</td>' +
          '<td style="padding:6px 0;font-size:11.5px;color:' + SR_.mut + '">' + esc_(x.note || '') + '</td></tr>';
      }).join('') + '</table>';
  }).join('');
  const ans = d.answers || [];
  const heat = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#ffffff"><tr style="font-size:10.5px;color:' + SR_.mut + '"><td style="padding:6px 8px">Câu hỏi</td>' +
    ['Band', 'Trôi chảy', 'Từ vựng', 'Ngữ pháp', 'Phát âm'].map(h => '<td align="center" style="width:58px">' + h + '</td>').join('') + '</tr>' +
    ans.map(a => '<tr><td style="padding:6px 8px;font-size:11.5px;border-bottom:1px solid #edf2f0"><span style="color:' + SR_.mut + ';font-weight:bold">' + esc_(String(a.part || '').replace(/Part\s*/i, 'P')) + '</span> &nbsp;' + esc_(a.question || '') + '</td>' +
      srHeat_(a.band, ov) + srHeat_(a.fc, ov) + srHeat_(a.lr, ov) + srHeat_(a.gra, ov) + srHeat_(a.p, ov) + '</tr>').join('') + '</table>';
  const legend = '<div style="font-size:11.5px;color:' + SR_.mut + ';margin-bottom:4px"><span style="color:' + SR_.g + ';text-decoration:line-through">gạch đỏ</span> lỗi ngữ pháp · ' +
    '<span style="color:' + SR_.v + ';text-decoration:line-through">gạch tím</span> lỗi từ vựng · <span style="color:' + SR_.pr + ';text-decoration:line-through">gạch cam</span> phát âm · ' +
    '<span style="background-color:#e3f6ea;color:#11663a;font-weight:bold">nền xanh</span> cách sửa · <span style="color:#9aa3a5;text-decoration:line-through;background-color:#f1f3f3">gạch xám</span> lặp từ / ngập ngừng nên bỏ</div>';
  const errs = (d.errors || []).slice(0, 8);
  const grp = t => '<tr><td colspan="3" bgcolor="' + SR_.mint + '" style="padding:6px 8px;background-color:' + SR_.mint + ';font-size:11px;letter-spacing:1px;color:' + SR_.pd + ';font-weight:bold">' + t + '</td></tr>';
  const erow = e => '<tr><td style="' + cell + '">' + srX_(e.original) + srCount_(e.count) + '</td><td style="' + cell + '">' + srY_(e.correction) + '</td><td style="' + cell + ';color:' + SR_.mut + '">' + esc_(e.rule || e.explanation || '') + '</td></tr>';
  const isV = e => /vocab|từ vựng/i.test(String(e.type || ''));
  const errTable = errs.length ? srH2_('Lỗi lặp lại nhiều lần') + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#ffffff">' +
    '<tr style="font-size:10.5px;color:' + SR_.mut + '"><td style="padding:6px 8px;width:32%">Em nói</td><td style="padding:6px 8px;width:30%">Nên nói</td><td style="padding:6px 8px">Quy tắc</td></tr>' +
    (errs.some(e => !isV(e)) ? grp('NGỮ PHÁP') + errs.filter(e => !isV(e)).map(erow).join('') : '') +
    (errs.some(isV) ? grp('TỪ VỰNG') + errs.filter(isV).map(erow).join('') : '') + '</table>' : '';
  const voc = (d.vocabulary || []).slice(0, 5);
  const vocTable = voc.length ? srH2_('Từ vựng lên level') + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#ffffff">' + voc.map(v =>
    '<tr><td style="' + cell + ';width:30%">' + esc_(v.used) + srCount_(v.count) + '</td><td style="' + cell + ';width:30%">→ ' + srY_(v.better) + '</td><td style="' + cell + ';color:' + SR_.mut + '"><i>' + esc_(v.example || '') + '</i></td></tr>').join('') + '</table>' : '';
  const pron = (d.pronunciation || []).slice(0, 5);
  const pronBlock = pron.length || d.intonation_tip ? srH2_('Luyện phát âm', 'Đọc to từng từ, chú ý phần được nhắc.') +
    pron.map(p => '<span style="display:inline-block;background-color:#ffffff;border:1px solid #cfe3dd;border-radius:20px;padding:4px 10px;margin:3px 4px 3px 0;font-size:12.5px"><b>' + esc_(p.word) + '</b> ' + esc_(p.ipa || '') +
      (p.note ? ' <span style="color:' + SR_.mut + '">— ' + esc_(p.note) + '</span>' : '') + '</span>').join('') +
    (d.intonation_tip ? '<div style="font-size:12.5px;margin-top:6px"><b>Ngữ điệu:</b> ' + esc_(d.intonation_tip) + '</div>' : '') : '';
  const prac = (d.practice || []).slice(0, 4);
  const pracBlock = prac.length ? srH2_('Bài luyện 15 phút trước buổi sau') + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;line-height:1.5">' +
    prac.map(p => '<tr><td width="26" valign="top" style="font-size:15px">☐</td><td style="padding-bottom:6px">' + esc_(p) + '</td></tr>').join('') + '</table>' : '';
  return '<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><style>@page{size:A4;margin:12mm} body{margin:0;font-family:' + SR_.font + ';color:' + SR_.ink + '}</style></head><body>' +
    srHero_(m, false) +
    '<div style="padding:14px 10px 0">' + srCritCards_(d, ov, false, 110) + '</div>' +
    '<div style="padding:10px 16px 0">' + srFocus_(d) + '</div>' +
    '<div style="padding:0 16px">' + (d.summary ? '<div style="font-size:13px;line-height:1.6;margin-top:14px;white-space:pre-line">' + esc_(d.summary) + '</div>' : '') +
    srH2_('Điểm từng tiêu chí thành phần', 'Thang 4–9 · <span style="color:' + SR_.amb + '">■</span> nên luyện · <span style="color:' + SR_.p + '">■</span> đạt · <span style="color:' + SR_.ok + '">■</span> điểm mạnh') + subs +
    ((d.priorities || []).length ? srH2_('3 việc ưu tiên' + (ov ? ' để lên band ' + Math.min(9, ov + 0.5).toFixed(1) : '')) + srQuests_(d) : '') +
    (ans.length ? srH2_('Bản đồ điểm từng câu', 'Ô vàng: câu cần luyện lại · ô xanh lá: câu làm tốt') + heat : '') +
    (ans.length ? srH2_('Bài nói của em — chữa trực tiếp', 'Đọc lại từng câu trả lời: lỗi được gạch và sửa ngay trong câu, số nhỏ dẫn tới giải thích bên dưới.') + legend + ans.map(a => srScriptCard_(a, ov)).join('') : '') +
    ((d.improve || []).length ? srH2_('Cải thiện câu này', 'Các câu điểm thấp nhất, nói lại cho hay hơn mà vẫn giữ ý của em.') + d.improve.slice(0, 3).map(a => srChat_(a, ov)).join('') : '') +
    errTable + vocTable + pronBlock + pracBlock +
    '<div style="padding:18px 0 10px;font-size:11px;color:' + SR_.mut + '">' + (d.fromTranscript ? 'Chấm từ bản chép lời: Ngắt nghỉ, Ngập ngừng, Phát âm chỉ là ước lượng. ' : '') +
    'Nhận xét được hỗ trợ bởi AI và đã được giáo viên xem lại.</div></div></body></html>';
}

/** Email kết quả Speaking theo thiết kế mới. */
function speakingEmailHtml_(d, m, teacher, hasPdf) {
  const ov = Number(m.band), next = isNaN(ov) ? '' : Math.min(9, ov + 0.5).toFixed(1);
  const first = String(m.student).trim().split(/\s+/).pop();
  const worst = (d.improve || [])[0];
  return '<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
    '<body style="margin:0;background-color:#eef4f2;font-family:' + SR_.font + ';color:' + SR_.ink + '"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 10px">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;background-color:#f7fbfa;border-radius:16px;border:1px solid #d6e6e1;overflow:hidden">' +
    '<tr><td>' + srHero_(m, true) + '</td></tr>' +
    '<tr><td style="padding:18px 24px 4px;font-size:15px;line-height:1.6">Chào <b>' + esc_(first) + '</b> 👋<br>' + esc_(teacher) + ' đã nghe hết bài nói của em. Đây là kết quả' +
    ((d.priorities || []).length ? ' và <b>' + Math.min(3, d.priorities.length) + ' việc</b> giúp em lên band <b>' + next + '</b> nhanh nhất' : '') + '.</td></tr>' +
    '<tr><td style="padding:8px 18px 0">' + srCritCards_(d, ov, true, 100) + '</td></tr>' +
    '<tr><td style="padding:10px 24px 0">' + srFocus_(d).replace('<b>Nên luyện trước:</b>', '🎯 <b>Nên luyện trước:</b>') + '</td></tr>' +
    ((d.priorities || []).length ? '<tr><td style="padding:0 24px">' + srH2_('🚀 ' + Math.min(3, d.priorities.length) + ' việc ưu tiên') + srQuests_(d) + '</td></tr>' : '') +
    (worst ? '<tr><td style="padding:0 24px">' + srH2_('🔁 Cải thiện câu này', 'Câu điểm thấp nhất của em, nói lại cho hay hơn mà vẫn giữ ý.') + srChat_(worst, ov) + '</td></tr>' : '') +
    (hasPdf ? '<tr><td style="padding:22px 24px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border:1px solid #d6e6e1;border-radius:14px"><tr>' +
      '<td style="font-size:26px;width:44px;padding:12px 0 12px 14px">📎</td><td style="padding:12px 14px 12px 6px;font-size:13.5px;line-height:1.55"><b>Phiếu nhận xét đầy đủ (PDF đính kèm)</b><br>' +
      '<span style="color:' + SR_.mut + '">Bài nói của em được chữa trực tiếp · điểm từng câu · 10 tiêu chí thành phần · từ vựng · phát âm · bài luyện 15 phút</span></td></tr></table></td></tr>' : '') +
    '<tr><td style="padding:22px 24px 26px;font-size:15px;line-height:1.6">Em đang đi đúng hướng rồi — tập trung vào các việc trên' + (next ? ', buổi sau thầy chờ con số ' + next + ' nhé!' : ' nhé!') + ' 💪<br>' +
    '<span style="font-family:' + SR_.serif + ';font-size:18px;color:' + SR_.pd + '">' + esc_(teacher) + '</span></td></tr>' +
    '</table><div style="font-size:12px;color:' + SR_.mut + ';margin-top:10px">Email tự động từ hệ thống bài tập lớp ' + esc_(m.cls) + '.</div></td></tr></table></body></html>';
}

function speakingMeta_(r, band) {
  const sent = r[S['Chấm lúc']] instanceof Date ? r[S['Chấm lúc']] : new Date();
  return { student: String(r[S['Học sinh']]), cls: String(r[S['Lớp']]), title: String(r[S['Bài tập']]).trim(),
    date: Utilities.formatDate(sent, Session.getScriptTimeZone(), 'dd/MM/yyyy'), band: band !== '' && band !== null && band !== undefined ? Number(band) : NaN };
}

/** Email + phiếu PDF cho bài Speaking có dữ liệu chấm chi tiết; null nếu không có (dùng email cũ). */
function speakingMail_(r, cfg) {
  const d = loadSpeakingData_(r);
  if (!d) return null;
  const edited = String(r[S['Nhận xét tóm tắt']] || '').trim();
  if (edited) d.summary = edited; // nhận xét tóm tắt thầy sửa ở trang Bài nộp
  const teacher = cfg.teacherName || 'Thầy/cô';
  const band = r[S['Band']] !== '' && r[S['Band']] !== null ? r[S['Band']] : d.overall;
  const m = speakingMeta_(r, band);
  let pdf = null;
  try {
    pdf = Utilities.newBlob(speakingReportHtml_(d, m), MimeType.HTML, 'report.html').getAs(MimeType.PDF)
      .setName('Phieu nhan xet Speaking - ' + m.title + '.pdf');
  } catch (e) { log_('Lỗi dựng phiếu PDF Speaking', (e.stack || e.message) + ' — gửi kèm file nhận xét Google Doc'); }
  const subject = '[Kết quả] ' + m.title + ' – Speaking' + (isNaN(m.band) ? '' : ': Band ' + srBand_(m.band));
  const text = ['Chào ' + m.student + ',', '', teacher + ' gửi em kết quả bài ' + m.title + ' – Speaking (' + m.cls + ').', 'Band: ' + srBand_(m.band)]
    .concat(Object.keys(SPK_SUBS_).map(c => '- ' + SPK_CRIT_VI_[c][0] + ': ' + srBand_((d.criteria[c] || {}).band)))
    .concat((d.priorities || []).length ? ['', 'Việc ưu tiên:'].concat(d.priorities.slice(0, 3).map((p, k) => (k + 1) + '. ' + p.title)) : [])
    .concat(['', 'Phiếu nhận xét đầy đủ trong file PDF đính kèm.', '', 'Cố gắng lên nhé!', teacher]).join('\n');
  return { subject, html: speakingEmailHtml_(d, m, teacher, !!pdf), text, pdf };
}

/** Chạy từ trình chỉnh sửa: dựng phiếu PDF Speaking mẫu (dữ liệu minh hoạ) vào thư mục nhận xét để xem thử bố cục sau khi Google chuyển HTML sang PDF. */
function xemThuPhieuSpeaking() {
  const d = applySubBands_(JSON.parse(SPEAKING_SAMPLE_JSON_));
  const m = { student: 'Học sinh mẫu', cls: 'Lớp mẫu', title: 'Bài mẫu', date: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy'), band: 5.5 };
  const pdf = Utilities.newBlob(speakingReportHtml_(d, m), MimeType.HTML, 'report.html').getAs(MimeType.PDF).setName('Xem thu phieu Speaking.pdf');
  const f = feedbackFolder_(getConfig_()).createFile(pdf);
  console.log('Phiếu mẫu: ' + f.getUrl());
  return f.getUrl();
}
const SPEAKING_SAMPLE_JSON_ = "{\"sub\": {\"pauses\": {\"band\": 6, \"note\": \"Ít khoảng dừng dài; Part 2 nói liền mạch gần 2 phút.\"}, \"micro_pauses\": {\"band\": 5, \"note\": \"Hay lặp từ khi nghĩ: \\\"experience experience\\\", \\\"in in in\\\" (khoảng 15 lần).\"}, \"linkers\": {\"band\": 5, \"note\": \"\\\"Out of result\\\" (sai) lặp 7 lần; chủ yếu so / because.\"}, \"development\": {\"band\": 6, \"note\": \"Có lý do và ví dụ ở hầu hết câu Part 3.\"}, \"lex_range\": {\"band\": 6, \"note\": \"Đủ từ cho mạng xã hội, văn hoá, môi trường.\"}, \"less_common\": {\"band\": 5, \"note\": \"Ít collocation; \\\"interesting\\\" lặp 9 lần.\"}, \"gram_range\": {\"band\": 5.5, \"note\": \"Có câu phức với because / when / if.\"}, \"accuracy\": {\"band\": 4.5, \"note\": \"Lỗi chia động từ, số nhiều, -ed/-ing lặp lại.\"}, \"mispronunciation\": {\"band\": 5.5, \"note\": \"Đa số từ rõ; vài từ thành từ khác (realise → release).\"}, \"endings\": {\"band\": 4.5, \"note\": \"Hay mất /s/, /t/, /d/: helps, videos, watched.\"}}, \"criteria\": {\"FC\": {\"comment\": \"Nói được dài, đủ ý; còn lặp từ nhiều.\"}, \"LR\": {\"comment\": \"Từ theo chủ đề tốt; lặp từ đơn giản.\"}, \"GRA\": {\"comment\": \"Có câu phức; lỗi cơ bản lặp lại.\"}, \"P\": {\"comment\": \"Nghe hiểu được; hay mất âm cuối.\"}}, \"summary\": \"Em trả lời đủ ý và nói được dài; để lên 6.0 cần sửa các lỗi ngữ pháp cơ bản lặp lại và giữ âm cuối.\", \"strengths\": [\"Trả lời đủ ý, có lý do và ví dụ.\"], \"priorities\": [{\"title\": \"\\\"Out of result\\\" → \\\"As a result\\\"\", \"count\": 7, \"sub\": \"Phương tiện liên kết\", \"wrong\": \"Out of result\", \"right\": \"As a result\"}, {\"title\": \"Chia động từ với chủ ngữ số ít\", \"count\": 6, \"sub\": \"Độ chính xác\", \"wrong\": \"It also help\", \"right\": \"It also helps\"}, {\"title\": \"Giữ âm cuối /s/, /t/, /d/\", \"count\": 0, \"sub\": \"Âm cuối\", \"detail\": \"Đọc rõ: helps · videos · watched · talked.\"}], \"answers\": [{\"part\": \"Part 1\", \"question\": \"What kind of news are you most interested in? Why?\", \"band\": 5, \"fc\": 5.5, \"lr\": 5, \"gra\": 4.5, \"p\": 5, \"script\": \"I [[am not interesting in=>am mostly interested in|G: Cảm xúc của người dùng -ed.]] entertainment and [[education new=>educational news|V: news luôn có -s; education → educational.]]. This is because I enjoy learning about famous people, new trends, and interesting things [[happened happening=>happening|G: Mệnh đề rút gọn chủ động: V-ing.]] around the world.\"}, {\"part\": \"Part 1\", \"question\": \"Have you ever tried to spend a whole day without your phone?\", \"band\": 5.5, \"fc\": 5.5, \"lr\": 5.5, \"gra\": 5, \"p\": 5.5, \"script\": \"No, [[I have=>|F:]] [[I not have=>I haven't|G: Phủ định hiện tại hoàn thành: haven't.]]. I think it would be difficult because I use my phone for studying and keeping in touch with my friends.\"}, {\"part\": \"Part 3\", \"question\": \"What problems can tourists have if they don't know the local customs?\", \"band\": 5, \"fc\": 5, \"lr\": 5.5, \"gra\": 4.5, \"p\": 5, \"script\": \"[[Tourist=>Tourists|G: Danh từ đếm được số nhiều.]] may have some [[problem=>problems|G: some + danh từ số nhiều.]] if they don't know the local custom. So visitor may [[accident=>accidentally|G: Bổ nghĩa cho động từ: trạng từ.]] behave in [[in in=>|F:]] [[polite=>an impolite|V: Nghĩa ngược.]] way. [[Out of result=>As a result|V: Cụm cố định chỉ kết quả.]], tourists may make local people feel uncomfortable.\"}], \"improve\": [{\"part\": \"Part 3\", \"question\": \"What problems can tourists have if they don't know the local customs?\", \"band\": 5, \"said\": \"So visitor may accident behave in in in polite way. Out of result, tourist may make local people feel uncomfortable.\", \"upgraded\": \"Tourists might accidentally behave in an impolite way — for example, wearing shoes inside a Japanese home. As a result, local people may feel uncomfortable.\"}], \"errors\": [{\"original\": \"It also help · the video show\", \"correction\": \"helps · shows\", \"type\": \"Grammar\", \"rule\": \"Chủ ngữ số ít → động từ thêm -s.\", \"count\": 6}, {\"original\": \"Out of result\", \"correction\": \"As a result\", \"type\": \"Vocabulary\", \"rule\": \"Cụm cố định chỉ kết quả.\", \"count\": 7}], \"vocabulary\": [{\"used\": \"interesting\", \"count\": 9, \"better\": \"fascinating · eye-opening\", \"example\": \"It was an eye-opening piece of news.\"}], \"pronunciation\": [{\"word\": \"helps\", \"ipa\": \"/helps/\", \"note\": \"giữ /s/\"}, {\"word\": \"realise\", \"ipa\": \"/ˈrɪə.laɪz/\", \"note\": \"khác release\"}], \"intonation_tip\": \"Nhấn từ khoá: \\\"I think travelling is the best way…\\\", hạ giọng cuối câu.\", \"practice\": [\"Ghi âm lại 3 câu ở mục Cải thiện câu này.\", \"Nói 5 câu chủ ngữ số ít + động từ thêm -s.\", \"Viết 3 câu bắt đầu bằng As a result và đọc to.\"]}";

// ---- File Google Doc để thầy xem khi duyệt (bản gọn của phiếu) ----
function richPara_(body, segs) {
  const parts = segs.filter(x => x && x.t !== undefined && x.t !== null && String(x.t) !== '');
  const p = body.appendParagraph(parts.map(x => String(x.t)).join('') || ' ');
  const tx = p.editAsText();
  let at = 0;
  parts.forEach(x => {
    const n = String(x.t).length;
    if (x.b) tx.setBold(at, at + n - 1, true);
    if (x.i) tx.setItalic(at, at + n - 1, true);
    if (x.s) tx.setStrikethrough(at, at + n - 1, true);
    if (x.c) tx.setForegroundColor(at, at + n - 1, x.c);
    at += n;
  });
  return p;
}
function writeSpeakingReviewDoc_(body, r, d, overall) {
  const H2 = DocumentApp.ParagraphHeading.HEADING2;
  body.appendParagraph('[' + r[S['Lớp']] + '] ' + r[S['Bài tập']] + ' - ' + r[S['Học sinh']]).setHeading(DocumentApp.ParagraphHeading.TITLE);
  body.appendParagraph('Speaking — Band tổng: ' + overall).setHeading(H2);
  if (d.summary) body.appendParagraph(String(d.summary));
  const rows = [['Tiêu chí', 'Band', 'Tiêu chí thành phần']];
  Object.keys(SPK_SUBS_).forEach(c => rows.push([SPK_CRIT_VI_[c][0], srBand_((d.criteria[c] || {}).band),
    SPK_SUBS_[c].map(s => s[1] + ' ' + srBand_(bandNum_((d.sub[s[0]] || {}).band)) + ((d.sub[s[0]] || {}).note ? ' — ' + d.sub[s[0]].note : '')).join('\n')]));
  styleDocTable_(body.appendTable(rows));
  if ((d.priorities || []).length) {
    body.appendParagraph('Việc ưu tiên').setHeading(H2);
    d.priorities.slice(0, 3).forEach((p, k) => richPara_(body, [{ t: (k + 1) + '. ' + p.title + (Number(p.count) > 1 ? ' (' + p.count + ' lần)' : ''), b: true },
      { t: p.wrong ? '  ' + p.wrong : '', s: true, c: SR_.coral }, { t: p.wrong ? ' → ' : '' }, { t: p.right || '', b: true, c: SR_.ok }]));
  }
  body.appendParagraph('Bài nói — chữa trực tiếp').setHeading(H2);
  (d.answers || []).forEach(a => {
    richPara_(body, [{ t: (a.part ? a.part + ' · ' : '') + (a.question || ''), b: true, c: SR_.pd },
      { t: '   Band ' + srBand_(a.band) + ' (FC ' + srBand_(a.fc) + ', LR ' + srBand_(a.lr) + ', GRA ' + srBand_(a.gra) + ', P ' + srBand_(a.p) + ')', c: SR_.mut }]);
    richPara_(body, parseMarkedScript_(a.script).reduce((acc, p) => {
      if (p.text !== undefined) acc.push({ t: p.text });
      else if (p.type === 'F') acc.push({ t: p.wrong, s: true, c: '#9aa3a5' });
      else acc.push({ t: p.wrong, s: true, c: (SR_TYPES_[p.type] || SR_TYPES_.G)[1] }, { t: p.right ? ' ' + p.right : '', b: true, c: SR_.ok },
        { t: p.note ? ' [' + p.note + ']' : '', i: true, c: SR_.mut });
      return acc;
    }, []));
  });
  if ((d.improve || []).length) {
    body.appendParagraph('Cải thiện câu này').setHeading(H2);
    d.improve.slice(0, 3).forEach(a => {
      richPara_(body, [{ t: (a.part ? a.part + ' · ' : '') + (a.question || ''), b: true }]);
      richPara_(body, [{ t: 'Em nói: ', c: SR_.mut }, { t: a.said || '', i: true }]);
      richPara_(body, [{ t: 'Nâng cấp: ', c: SR_.mut }, { t: a.upgraded || '', c: SR_.ok }]);
    });
  }
  body.appendParagraph('Học sinh nhận phiếu PDF thiết kế đầy đủ (từ vựng, phát âm, bài luyện) kèm email khi thầy duyệt gửi.').setItalic(true).editAsText().setFontSize(9);
}

// ---- Hiệu chỉnh chấm Speaking: bài thầy đã duyệt làm mẫu + độ lệch AI so với thầy ----
const SPK_HEADERS = ['Submission ID', 'Lớp', 'Bài tập', 'Học sinh', 'Chấm lúc', 'AI FC', 'AI LR', 'AI GRA', 'AI P', 'AI Band', 'Band thầy', 'Bản chép lời', 'Dùng làm mẫu', 'Duyệt lúc',
  'Tự duyệt', 'Hội đồng']; // Tự duyệt: hệ thống tự duyệt (thầy không xem) — không tính độ lệch, không làm bài mẫu
const K_ = indexMap_(SPK_HEADERS);
const SPEAKING_SPREAD_ =
  'Differentiate between candidates: use the whole band range that the evidence supports (e.g. 4.0, 4.5, 5.5, 6.5), not a default Band 5. ' +
  'Score each criterion separately; the four bands do not have to be equal. Base Pronunciation on what you hear (stress, intonation, individual sounds, intelligibility). ' +
  'In every criterion comment quote at least one short piece of evidence from the transcript.';

function spkTable_() {
  const sh = initTable_(SH.SPK, SPK_HEADERS);
  const n = SPK_HEADERS.length;
  if (sh.getMaxColumns() < n) sh.insertColumnsAfter(sh.getMaxColumns(), n - sh.getMaxColumns());
  if (String(sh.getRange(1, n).getValue()) !== SPK_HEADERS[n - 1]) { sh.getRange(1, n).setValue(SPK_HEADERS[n - 1]); styleHeader_(sh, n); }
  return readTable_(SH.SPK, SPK_HEADERS);
}

/** Lưu kết quả AI của 1 bài Speaking (bản chép lời + điểm từng tiêu chí). */
function recordSpeakingAi_(r, bands, overall, transcript, council) {
  const t = spkTable_();
  const id = String(r[S['Submission ID']]);
  // Hội đồng: điểm riêng của từng AI (để đo AI nào sát band thầy hơn)
  const cj = council ? JSON.stringify({ g: council.gemini, j: council.judge ? { by: council.judge.by, FC: council.judge.FC, LR: council.judge.LR, GRA: council.judge.GRA } : null, m: council.metricFC, wpm: council.metrics.wpm }) : '';
  const row = [id, r[S['Lớp']], r[S['Bài tập']], r[S['Học sinh']], new Date(),
    bands[0], bands[1], bands[2], bands[3], overall, '', String(transcript || '').slice(0, 3000), true, '', '', cj];
  const i = t.rows.findIndex(x => String(x[K_['Submission ID']]) === id);
  if (i >= 0) {
    row[K_['Dùng làm mẫu']] = t.rows[i][K_['Dùng làm mẫu']] === false ? false : true;
    t.sh.getRange(i + 2, 1, 1, SPK_HEADERS.length).setValues([row]);
  } else {
    t.sh.appendRow(row);
    t.sh.getRange(t.sh.getLastRow(), K_['Dùng làm mẫu'] + 1).insertCheckboxes().setValue(true);
  }
}

/** Thầy duyệt gửi bài Speaking: band cuối cùng của thầy thành bài mẫu cho các lần chấm sau. */
function recordSpeakingFinal_(r, auto) {
  const band = Number(r[S['Band']]);
  if (r[S['Band']] === '' || isNaN(band)) return;
  const t = spkTable_();
  const id = String(r[S['Submission ID']]);
  const i = t.rows.findIndex(x => String(x[K_['Submission ID']]) === id);
  if (i < 0) return;
  t.sh.getRange(i + 2, K_['Band thầy'] + 1, 1, 1).setValue(band);
  t.sh.getRange(i + 2, K_['Duyệt lúc'] + 1).setValue(new Date());
  t.sh.getRange(i + 2, K_['Tự duyệt'] + 1).setValue(auto ? true : '');
}

/**
 * Độ lệch band AI so với band thầy chốt (bài Speaking thầy đã duyệt, bỏ bài hệ thống tự duyệt), trong DAYS ngày.
 * bias = AI − thầy (dương: AI chấm cao hơn thầy).
 */
const AI_ACC_DAYS_ = 60;
function aiAccuracy_() {
  let t;
  try { t = spkTable_(); } catch (e) { return null; }
  const since = Date.now() - AI_ACC_DAYS_ * 86400e3;
  const rows = t.rows.filter(x => x[K_['Tự duyệt']] !== true && x[K_['Band thầy']] !== '' && x[K_['AI Band']] !== '' &&
    !isNaN(Number(x[K_['Band thầy']])) && !isNaN(Number(x[K_['AI Band']])) &&
    x[K_['Duyệt lúc']] instanceof Date && x[K_['Duyệt lúc']].getTime() >= since);
  const auto = t.rows.filter(x => x[K_['Tự duyệt']] === true && x[K_['Duyệt lúc']] instanceof Date && x[K_['Duyệt lúc']].getTime() >= since).length;
  const d = rows.map(x => Number(x[K_['AI Band']]) - Number(x[K_['Band thầy']]));
  const share = f => d.length ? Math.round(d.filter(f).length / d.length * 100) : null;
  const tz = Session.getScriptTimeZone();
  return {
    days: AI_ACC_DAYS_,
    blind: (() => { try { return blindAccuracy_(); } catch (e) { return null; } })(),
    judges: councilAccuracy_(rows),
    speaking: {
      n: d.length,
      bias: d.length ? Math.round(d.reduce((a, b) => a + b, 0) / d.length * 100) / 100 : null,
      within: share(x => Math.abs(x) <= 0.5),
      exact: share(x => x === 0),
      higher: d.filter(x => x > 0).length,
      lower: d.filter(x => x < 0).length,
      auto,
      gaps: rows.map((x, k) => ({ x, diff: d[k] })).filter(g => Math.abs(g.diff) >= 1)
        .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || b.x[K_['Duyệt lúc']] - a.x[K_['Duyệt lúc']]).slice(0, 5)
        .map(g => ({ student: pStr_(g.x[K_['Học sinh']]), title: pStr_(g.x[K_['Bài tập']]), ai: Number(g.x[K_['AI Band']]),
          final: Number(g.x[K_['Band thầy']]), at: Utilities.formatDate(g.x[K_['Duyệt lúc']], tz, 'dd/MM') })),
    },
  };
}

// ---- Chấm mù (26/12) ----
// Độ lệch AI ở trên đo band thầy SAU KHI thấy band AI: thầy duyệt không sửa thì band thầy = band AI (tháng 12:
// 100% khớp trên 128 bài, con số vô nghĩa). Mỗi tuần hệ thống chọn ngẫu nhiên BLIND_PER_WEEK_ bài Speaking
// đang chờ duyệt; trang Bài nộp giấu band và nhận xét AI của các bài này cho đến khi thầy nhập band của mình.
const BLIND_PER_WEEK_ = 3;
const BLIND_HEADERS = ['Tuần', 'Chấm lúc', 'Submission ID', 'Lớp', 'Học sinh', 'Bài tập', 'Kỹ năng', 'Band thầy (chấm mù)', 'Band AI'];
const BL_ = indexMap_(BLIND_HEADERS);
function blindKey_() { return 'BLIND_' + weekKey_(); }
/** Các bài chấm mù của tuần: { ids: [...], done: { id: true } }. Bổ sung cho đủ từ các bài đang chờ duyệt. */
function blindWeek_(views) {
  const props = PropertiesService.getScriptProperties();
  let st;
  try { st = JSON.parse(props.getProperty(blindKey_()) || 'null'); } catch (e) { st = null; }
  st = st && Array.isArray(st.ids) ? st : { ids: [], done: {} };
  st.done = st.done || {};
  const pending = {};
  views.forEach(v => { if (v.gradeKind === 'review' && !v.sentAt && /^Speaking/.test(v.skill) && v.band !== '') pending[v.id] = true; });
  // Bài đã chọn mà thầy duyệt/gửi trước khi chấm mù: bỏ, chọn bài khác
  const keep = st.ids.filter(id => st.done[id] || pending[id]);
  let changed = keep.length !== st.ids.length;
  const pool = Object.keys(pending).filter(id => keep.indexOf(id) < 0);
  while (keep.length < BLIND_PER_WEEK_ && pool.length) {
    keep.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
    changed = true;
  }
  st.ids = keep;
  if (changed) props.setProperty(blindKey_(), JSON.stringify(st));
  return st;
}
/** Các bài chấm mù tuần này thầy chưa nhập band: { id: true } — mọi trang của thầy phải giấu band và nhận xét AI. */
function blindHidden_() {
  const out = {};
  try {
    const st = JSON.parse(PropertiesService.getScriptProperties().getProperty(blindKey_()) || 'null');
    ((st && st.ids) || []).forEach(id => { if (!(st.done || {})[id]) out[id] = true; });
  } catch (e) { /* không có danh sách */ }
  return out;
}
/** Thầy nhập band chấm mù cho 1 bài: ghi sheet "Chấm mù", mở band AI. */
function portalBlindSave_(p) {
  const band = Number(p.band);
  if (!(band >= 0 && band <= 9) || Math.round(band * 2) !== band * 2) throw new PortalError('bad_request', 'Band từ 0 đến 9, bước 0.5.');
  const { r } = pFindSub_(p.id);
  const id = String(r[S['Submission ID']]);
  const props = PropertiesService.getScriptProperties();
  let st;
  try { st = JSON.parse(props.getProperty(blindKey_()) || 'null'); } catch (e) { st = null; }
  if (!st || (st.ids || []).indexOf(id) < 0) throw new PortalError('bad_request', 'Bài này không nằm trong danh sách chấm mù tuần này.');
  st.done = st.done || {};
  if (st.done[id]) throw new PortalError('bad_request', 'Thầy đã chấm mù bài này rồi.');
  const ai = r[S['Band']] === '' ? '' : Number(r[S['Band']]);
  const sh = initTable_(SH.BLIND, BLIND_HEADERS);
  sh.appendRow([weekKey_(), new Date(), id, r[S['Lớp']], r[S['Học sinh']], r[S['Bài tập']], r[S['Kỹ năng']], band, ai]);
  st.done[id] = true;
  props.setProperty(blindKey_(), JSON.stringify(st));
  const diff = ai === '' ? null : Math.round((ai - band) * 10) / 10;
  return { ai, band, message: ai === '' ? 'Đã lưu.' : 'Đã lưu. AI chấm ' + ai + (diff === 0 ? ' (khớp với thầy).' : ' (' + (diff > 0 ? 'cao' : 'thấp') + ' hơn thầy ' + Math.abs(diff) + ').') };
}
/** Độ lệch AI − thầy trên các bài chấm mù trong AI_ACC_DAYS_ ngày. */
function blindAccuracy_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(SH.BLIND);
  if (!sh || sh.getLastRow() < 2) return { n: 0, bias: null, within: null, exact: null, recent: [] };
  const since = Date.now() - AI_ACC_DAYS_ * 86400e3;
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, BLIND_HEADERS.length).getValues()
    .filter(x => x[BL_['Chấm lúc']] instanceof Date && x[BL_['Chấm lúc']].getTime() >= since &&
      x[BL_['Band AI']] !== '' && !isNaN(Number(x[BL_['Band AI']])) && !isNaN(Number(x[BL_['Band thầy (chấm mù)']])));
  const d = rows.map(x => Number(x[BL_['Band AI']]) - Number(x[BL_['Band thầy (chấm mù)']]));
  const share = f => d.length ? Math.round(d.filter(f).length / d.length * 100) : null;
  const tz = Session.getScriptTimeZone();
  return {
    n: d.length,
    bias: d.length ? Math.round(d.reduce((a, b) => a + b, 0) / d.length * 100) / 100 : null,
    within: share(x => Math.abs(x) <= 0.5),
    exact: share(x => x === 0),
    recent: rows.slice(-5).reverse().map(x => ({ student: pStr_(x[BL_['Học sinh']]), title: pStr_(x[BL_['Bài tập']]),
      teacher: Number(x[BL_['Band thầy (chấm mù)']]), ai: Number(x[BL_['Band AI']]), at: Utilities.formatDate(x[BL_['Chấm lúc']], tz, 'dd/MM') })),
  };
}

/** Độ lệch riêng của từng AI trong hội đồng so với band thầy (bài có cột "Hội đồng"). */
function councilAccuracy_(rows) {
  const acc = {};
  const add = (name, ai, teacher) => {
    if (isNaN(ai)) return;
    const a = acc[name] = acc[name] || [];
    a.push(ai - teacher);
  };
  const avg4 = xs => xs.every(x => !isNaN(x)) ? roundIelts_(xs.reduce((s2, x) => s2 + x, 0) / 4) : NaN;
  rows.forEach(x => {
    let c;
    try { c = JSON.parse(String(x[K_['Hội đồng']] || '')); } catch (e) { return; }
    if (!c || !c.g) return;
    const teacher = Number(x[K_['Band thầy']]);
    const g = c.g;
    add('Gemini (một mình)', avg4([g.FC, g.LR, g.GRA, g.P].map(Number)), teacher);
    if (c.j) add((c.j.by || 'AI chữ') + ' (bản chép lời)', avg4([c.j.FC, c.j.LR, c.j.GRA, g.P].map(Number)), teacher);
    add('Hội đồng (điểm đã gộp)', Number(x[K_['AI Band']]), teacher);
  });
  return Object.keys(acc).map(name => {
    const d = acc[name];
    return { name, n: d.length, bias: Math.round(d.reduce((a, b) => a + b, 0) / d.length * 100) / 100,
      within: Math.round(d.filter(v => Math.abs(v) <= 0.5).length / d.length * 100) };
  });
}

/** Bài mẫu (band thầy đã duyệt, nhiều mức band khác nhau) + độ lệch trung bình AI so với thầy. */
function speakingCalibration_(r) {
  let t;
  try { t = spkTable_(); } catch (e) { return ''; }
  const id = String(r[S['Submission ID']]);
  const done = t.rows.filter(x => x[K_['Dùng làm mẫu']] !== false && x[K_['Tự duyệt']] !== true && x[K_['Band thầy']] !== '' && !isNaN(Number(x[K_['Band thầy']])) &&
    String(x[K_['Submission ID']]) !== id && String(x[K_['Bản chép lời']]).length > 80)
    .sort((a, b) => (b[K_['Duyệt lúc']] || 0) - (a[K_['Duyệt lúc']] || 0));
  if (!done.length) return '';
  // Chọn tối đa 4 bài, ưu tiên các mức band khác nhau
  const picked = [], bands = {};
  done.forEach(x => { const b = Number(x[K_['Band thầy']]); if (picked.length < 4 && !bands[b]) { bands[b] = true; picked.push(x); } });
  done.forEach(x => { if (picked.length < 4 && picked.indexOf(x) < 0) picked.push(x); });
  const diffs = done.slice(0, 30).filter(x => !isNaN(Number(x[K_['AI Band']])) && x[K_['AI Band']] !== '')
    .map(x => Number(x[K_['Band thầy']]) - Number(x[K_['AI Band']]));
  const bias = diffs.length >= 3 ? diffs.reduce((a, b) => a + b, 0) / diffs.length : 0;
  const lines = ['', 'CALIBRATION — responses from this class whose final band was confirmed by the teacher (use them to anchor your scale):'];
  picked.forEach((x, k) => {
    lines.push('Sample ' + (k + 1) + ' — teacher band ' + Number(x[K_['Band thầy']]) +
      (x[K_['AI Band']] !== '' ? ' (AI first estimate ' + Number(x[K_['AI Band']]) + ')' : '') + ':');
    lines.push('"' + String(x[K_['Bản chép lời']]).slice(0, 700) + '"');
  });
  if (Math.abs(bias) >= 0.25) {
    lines.push('On the last ' + diffs.length + ' responses the teacher\'s final band was on average ' + (bias > 0 ? '+' : '') +
      (Math.round(bias * 10) / 10) + ' compared with the AI estimate: correct for this tendency.');
  }
  return lines.join('\n');
}

/**
 * 1 lần: đưa các bài Speaking AI đã chấm trước bản cập nhật vào sheet "Mẫu Speaking"
 * (bản chép lời lấy từ file nhận xét; band thầy = band đã gửi cho HS).
 */
function backfillSpeakingSamples_() {
  const p = PropertiesService.getScriptProperties();
  if (p.getProperty('SPK_BACKFILL_DONE')) return '';
  const t = spkTable_();
  const have = {};
  t.rows.forEach(x => { have[String(x[K_['Submission ID']])] = true; });
  const subs = readTable_(SH.SUB, SUB_HEADERS).rows;
  const out = [];
  subs.forEach(r => {
    if (timeUp_()) return;
    if (String(r[S['Kỹ năng']]) !== 'Speaking' || have[String(r[S['Submission ID']])]) return;
    const sum = String(r[S['Nhận xét tóm tắt']] || '');
    const m = sum.match(/^Band ([\d.]+) \(FC ([\d.?]+), LR ([\d.?]+), GRA ([\d.?]+), P ([\d.?]+)\)/);
    const d = String(r[S['File nhận xét']] || '').match(/[?&]id=([\w-]+)|\/d\/([\w-]+)/);
    if (!m || !d) return;
    let transcript = '';
    try {
      const text = DocumentApp.openById(d[1] || d[2]).getBody().getText();
      const k = text.search(/Bài làm \(bản chép lại\)|Your response \(transcript\)/);
      if (k >= 0) transcript = text.slice(k).split('\n').slice(1).join(' ').trim();
    } catch (e) { return; }
    if (transcript.length < 80) return;
    const num = v => (v === '?' ? '' : Number(v));
    const sent = r[S['Đã gửi lúc']] instanceof Date;
    out.push([String(r[S['Submission ID']]), r[S['Lớp']], r[S['Bài tập']], r[S['Học sinh']], r[S['Chấm lúc']] || '',
      num(m[2]), num(m[3]), num(m[4]), num(m[5]), Number(m[1]),
      sent && r[S['Band']] !== '' ? Number(r[S['Band']]) : '', transcript.slice(0, 3000), true, sent ? r[S['Đã gửi lúc']] : '']);
  });
  if (timeUp_()) return 'Mẫu Speaking: đang nạp bài cũ, chạy tiếp lần sau';
  if (out.length) {
    const start = t.sh.getLastRow() + 1;
    t.sh.getRange(start, 1, out.length, SPK_HEADERS.length).setValues(out);
    t.sh.getRange(start, K_['Dùng làm mẫu'] + 1, out.length, 1).insertCheckboxes().setValues(out.map(() => [true]));
  }
  p.setProperty('SPK_BACKFILL_DONE', new Date().toISOString());
  return out.length ? 'Mẫu Speaking: nạp ' + out.length + ' bài đã chấm trước đây' : '';
}

/** Nhận xét có phải tiếng Việt không (đếm chữ có dấu tiếng Việt). */
function looksVietnamese_(res) {
  if (!res || typeof res !== 'object') return true;
  const crit = res.criteria && typeof res.criteria === 'object' ? Object.keys(res.criteria).map(k => (res.criteria[k] || {}).comment || '') : [];
  const text = [res.summary || ''].concat(crit).join(' ');
  const letters = (text.match(/[a-zà-ỹ]/gi) || []).length;
  if (letters < 40) return true;
  const vi = (text.match(/[ăâđêôơưàảãáạằẳẵắặầẩẫấậèẻẽéẹềểễếệìỉĩíịòỏõóọồổỗốộờởỡớợùủũúụừửữứựỳỷỹýỵ]/gi) || []).length;
  return vi / letters >= 0.04;
}

// ---- AI dự phòng: Groq, Cohere, OpenRouter khi mọi model Gemini quá tải / hết lượt ----
let AI_PROVIDER_ = 'gemini';

// ---- AI dự phòng 1: Groq (miễn phí) — Whisper chép lời ghi âm + model chữ chấm theo bản chép lời ----
let GROQ_DOWN_ = false;
let WHISPER_LIMITED_ = false; // Groq Whisper báo 429 (giới hạn số giây ghi âm mỗi giờ) trong lượt này
const GROQ_MODELS_ = ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile'];
const GROQ_AUDIO_EXT_ = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/aac': 'm4a', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/ogg': 'ogg', 'audio/webm': 'webm', 'audio/flac': 'flac', 'audio/x-flac': 'flac' };

/** Chép lời 1 file ghi âm bằng Whisper của Groq. undefined nếu lỗi. */
function groqTranscribe_(key, part) {
  const mime = String(part.inline_data.mime_type).toLowerCase();
  const ext = GROQ_AUDIO_EXT_[mime] || 'mp3';
  const blob = Utilities.newBlob(Utilities.base64Decode(part.inline_data.data), mime, 'recording.' + ext);
  const resp = UrlFetchApp.fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'post', headers: { Authorization: 'Bearer ' + key },
    payload: { file: blob, model: 'whisper-large-v3', language: 'en', response_format: 'text', temperature: '0' },
    muteHttpExceptions: true,
  });
  const code = resp.getResponseCode();
  if (code !== 200) {
    console.log('Groq Whisper ' + code + ': ' + resp.getContentText().slice(0, 300));
    if (code === 401 || code === 403) GROQ_DOWN_ = true;
    return undefined;
  }
  return resp.getContentText().trim();
}

/** undefined: không dùng được Groq (chưa có khoá, có ảnh/PDF, lỗi…). */
/** Model đọc ảnh của Groq (dùng chung khoá Groq; xem console.groq.com/docs/vision). */
const GROQ_VISION_MODEL_ = 'qwen/qwen3.8-27b';
const GROQ_VISION_MAX_IMAGES_ = 3;
const GROQ_VISION_MAX_B64_ = 4 * 1024 * 1024;

function callGroq_(parts) {
  const key = PropertiesService.getScriptProperties().getProperty('GROQ_API_KEY');
  if (!key || GROQ_DOWN_) return undefined;
  const texts = [];
  const images = [];
  let audio = false;
  try {
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.text !== undefined) { texts.push(String(p.text)); continue; }
      if (p.inline_data && /^image\/(jpeg|png|webp|gif)$/i.test(p.inline_data.mime_type)) {
        images.push(p.inline_data);
        continue;
      }
      if (p.inline_data && /^audio\//.test(p.inline_data.mime_type)) {
        const t = groqTranscribe_(key, p);
        if (t === undefined) return undefined;
        texts.push('[TRANSCRIPT of the student\'s recording, made automatically by Whisper]\n' + (t || '(empty — no speech detected)'));
        audio = true;
        continue;
      }
      return undefined; // PDF, video: Groq không đọc được ở đây
    }
    // Ảnh (bài viết tay, biểu đồ): model đọc ảnh của Groq, tối đa 3 ảnh và khoảng 4 MB mỗi lần gửi
    if (images.length) {
      const size = images.reduce((n, im) => n + String(im.data).length, 0);
      if (images.length > GROQ_VISION_MAX_IMAGES_ || size > GROQ_VISION_MAX_B64_) return undefined;
    }
    if (audio) texts.unshift('NOTE: You cannot hear the recording; you only have an automatic transcript. Copy it into "transcript". Judge Pronunciation cautiously from the transcript (unclear or garbled words suggest pronunciation problems) and say in the Pronunciation comment that it was judged from the transcript.');
    const models = images.length ? [GROQ_VISION_MODEL_] : GROQ_MODELS_;
    const content = images.length
      ? [{ type: 'text', text: texts.join('\n\n') }].concat(images.map(im =>
        ({ type: 'image_url', image_url: { url: 'data:' + im.mime_type + ';base64,' + im.data } })))
      : texts.join('\n\n');
    for (let mi = 0; mi < models.length; mi++) {
      const model = models[mi];
      const resp = UrlFetchApp.fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + key },
        payload: JSON.stringify({ model, temperature: 0.2, response_format: { type: 'json_object' }, messages: [{ role: 'user', content }] }),
        muteHttpExceptions: true,
      });
      const code = resp.getResponseCode();
      const body = resp.getContentText();
      if (code !== 200) {
        console.log('Groq ' + code + ' (' + model + '): ' + body.slice(0, 300));
        if (code === 401 || code === 403) { GROQ_DOWN_ = true; return undefined; }
        continue; // 429 / 5xx / model không có: thử model sau
      }
      const data = JSON.parse(body);
      const msg = data.choices && data.choices[0] && data.choices[0].message;
      const parsed = tryParseJson_(msg && typeof msg.content === 'string' ? msg.content : '');
      if (parsed !== undefined) { AI_PROVIDER_ = 'groq'; return parsed; }
      console.log('Groq (' + model + ') trả lời sai định dạng JSON');
    }
    return undefined;
  } catch (e) {
    console.log('Groq lỗi: ' + e.message);
    return undefined;
  }
}

// ---- AI dự phòng (03/12): Cohere, OpenRouter — API chuẩn OpenAI, không cần thẻ ngân hàng ----
// Không nghe được ghi âm: dùng bản chép lời Whisper của Groq (cần khoá Groq). Ảnh: chỉ Groq đọc (GROQ_VISION_MODEL_).
// GitHub Models đã gỡ (04/12): từ máy chủ Google chỉ nhận về "OK", yêu cầu không tới được GitHub.
const OPENAI_COMPAT_AIS_ = [
  { id: 'cohere', name: 'Cohere', prop: 'COHERE_API_KEY', model: 'command-a-03-2025', vision: false,
    url: 'https://api.cohere.ai/compatibility/v1/chat/completions', keyUrl: 'https://dashboard.cohere.com/api-keys' },
  { id: 'openrouter', name: 'OpenRouter', prop: 'OPENROUTER_API_KEY', model: 'openrouter/free', vision: false,
    url: 'https://openrouter.ai/api/v1/chat/completions', keyUrl: 'https://openrouter.ai/keys' },
];
const COMPAT_DOWN_ = {};
const TRANSCRIPT_MEMO_ = new Map(); // phần ghi âm -> bản chép lời Whisper (trong 1 lượt chạy)

/** Bản chép lời (Whisper của Groq) cho 1 phần ghi âm; undefined nếu không có khoá Groq hoặc lỗi. */
function transcriptFor_(part) {
  if (TRANSCRIPT_MEMO_.has(part)) return TRANSCRIPT_MEMO_.get(part);
  const key = PropertiesService.getScriptProperties().getProperty('GROQ_API_KEY');
  if (!key) return undefined;
  let t;
  try { t = groqTranscribe_(key, part); } catch (e) { t = undefined; }
  TRANSCRIPT_MEMO_.set(part, t);
  return t;
}

/** undefined: AI này không dùng được (chưa có khoá, không đọc được file, lỗi…). */
function callOpenAiCompat_(ai, parts) {
  const key = PropertiesService.getScriptProperties().getProperty(ai.prop);
  if (!key || COMPAT_DOWN_[ai.id]) return undefined;
  const content = [];
  let audio = false;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.text !== undefined) { content.push({ type: 'text', text: String(p.text) }); continue; }
    const mime = p.inline_data ? String(p.inline_data.mime_type).toLowerCase() : '';
    if (/^audio\//.test(mime)) {
      const t = transcriptFor_(p);
      if (t === undefined) return undefined;
      content.push({ type: 'text', text: '[TRANSCRIPT of the student\'s recording, made automatically by Whisper]\n' + (t || '(empty — no speech detected)') });
      audio = true;
      continue;
    }
    if (/^image\//.test(mime) && ai.vision) {
      content.push({ type: 'image_url', image_url: { url: 'data:' + mime + ';base64,' + p.inline_data.data } });
      continue;
    }
    return undefined; // PDF, video, ảnh với AI không đọc ảnh
  }
  if (audio) content.unshift({ type: 'text', text: 'NOTE: You cannot hear the recording; you only have an automatic transcript. Copy it into "transcript". Judge Pronunciation cautiously from the transcript and say in the Pronunciation comment that it was judged from the transcript.' });
  const textOnly = content.every(c => c.type === 'text');
  try {
    const req = {
      method: 'post', contentType: 'application/json',
      headers: Object.assign({ Authorization: 'Bearer ' + key }, ai.headers || {}),
      payload: JSON.stringify({
        model: ai.model, temperature: 0.2, response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: textOnly ? content.map(c => c.text).join('\n\n') : content }],
      }),
      muteHttpExceptions: true, followRedirects: false,
    };
    let resp = UrlFetchApp.fetch(ai.url, req);
    // Chuyển hướng: Google tự đi tiếp bằng GET (mất bài), nên gửi lại POST đến địa chỉ mới
    for (let hop = 0; hop < 3 && resp.getResponseCode() >= 300 && resp.getResponseCode() < 400; hop++) {
      const h = resp.getHeaders ? resp.getHeaders() : {};
      const loc = h.Location || h.location;
      if (!loc) break;
      console.log(ai.name + ' chuyển hướng ' + resp.getResponseCode() + ' → ' + loc);
      resp = UrlFetchApp.fetch(/^https?:/.test(loc) ? loc : ai.url.replace(/^(https?:\/\/[^/]+).*$/, '$1') + loc, req);
    }
    const code = resp.getResponseCode();
    const body = resp.getContentText();
    if (code !== 200) {
      console.log(ai.name + ' ' + code + ' (' + ai.model + '): ' + body.slice(0, 300));
      if (code === 401 || code === 402 || code === 403 || code === 429 || code >= 500) COMPAT_DOWN_[ai.id] = true;
      return undefined;
    }
    let data;
    try { data = JSON.parse(body); } catch (e) {
      console.log(ai.name + ' trả lời không phải JSON (' + ai.model + '): ' + body.slice(0, 300));
      return undefined;
    }
    const msg = data.choices && data.choices[0] && data.choices[0].message;
    const text = msg ? (typeof msg.content === 'string' ? msg.content : (msg.content || []).map(c => c.text || '').join('')) : '';
    const parsed = tryParseJson_(text);
    if (parsed !== undefined) AI_PROVIDER_ = ai.id;
    else console.log(ai.name + ' trả lời sai định dạng JSON');
    return parsed;
  } catch (e) {
    console.log(ai.name + ' lỗi: ' + e.message);
    return undefined;
  }
}

/** Tên AI để ghi trong "Trạng thái chấm" (Đã chấm (AI · Groq) — chờ duyệt). */
function aiProviderName_(id) {
  if (id === 'groq') return 'Groq';
  const a = OPENAI_COMPAT_AIS_.filter(x => x.id === id)[0];
  return a ? a.name : '';
}

/** Khi Gemini không chấm được: thử Groq, Cohere rồi OpenRouter. */
function callBackupAi_(parts) {
  // File lớn đã tải lên Gemini (file_data): AI dự phòng không đọc được, không chấm thay
  if (parts.some(p => p && p.file_data)) return undefined;
  if (runLeftMs_() < AI_CALL_MIN_LEFT_MS_) return undefined; // sắp hết 6 phút (24/12)
  const g = callGroq_(parts);
  if (g !== undefined) return g;
  for (let i = 0; i < OPENAI_COMPAT_AIS_.length; i++) {
    if (runLeftMs_() < AI_CALL_MIN_LEFT_MS_) return undefined;
    const r = callOpenAiCompat_(OPENAI_COMPAT_AIS_[i], parts);
    if (r !== undefined) return r;
  }
  return undefined;
}

/** Menu: lưu khoá các AI dự phòng (Cohere, OpenRouter, Groq) rồi thử kết nối. */
function setBackupAiKeys() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  const list = OPENAI_COMPAT_AIS_.concat([{ name: 'Groq', prop: 'GROQ_API_KEY', keyUrl: 'https://console.groq.com/keys' }]);
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const has = Boolean(props.getProperty(a.prop));
    const r = ui.prompt('Khoá ' + a.name + (has ? ' (đã có — để trống nếu không đổi)' : ''),
      'Lấy khoá miễn phí tại ' + a.keyUrl +
      '\nDán khoá vào đây (để trống để bỏ qua):', ui.ButtonSet.OK_CANCEL);
    if (r.getSelectedButton() !== ui.Button.OK) return;
    const key = r.getResponseText().replace(/\s+/g, '');
    if (key) props.setProperty(a.prop, key);
  }
  ui.alert(kiemTraAiDuPhong());
}

/** Menu / trình chỉnh sửa: thử từng AI dự phòng có khoá bằng 1 lượt gọi nhỏ. */
function kiemTraAiDuPhong() {
  const lines = [];
  GROQ_DOWN_ = false;
  if (PropertiesService.getScriptProperties().getProperty('GROQ_API_KEY'))
    lines.push('Groq: ' + (callGroq_([{ text: 'Return JSON {"ok": true}.' }]) !== undefined ? 'dùng được ✓' : 'lỗi (khoá sai hoặc hết lượt)'));
  OPENAI_COMPAT_AIS_.forEach(a => {
    if (!PropertiesService.getScriptProperties().getProperty(a.prop)) { lines.push(a.name + ': chưa có khoá'); return; }
    COMPAT_DOWN_[a.id] = false;
    lines.push(a.name + ': ' + (callOpenAiCompat_(a, [{ text: 'Return JSON {"ok": true}.' }]) !== undefined ? 'dùng được ✓' : 'lỗi (khoá sai, hết lượt hoặc tài khoản chưa bật gói) — xem Nhật ký thực thi'));
  });
  const msg = 'AI dự phòng (khi Gemini không chấm được):\n' + lines.join('\n');
  console.log(msg);
  return msg;
}

/** Chạy từ trình chỉnh sửa: thử khoá Groq bằng 1 lượt gọi nhỏ. */
function kiemTraGroq() {
  GROQ_DOWN_ = false;
  const res = callGroq_([{ text: 'Return JSON {"ok": true}.' }]);
  const msg = res === undefined ? 'Groq chưa dùng được (chưa có khoá GROQ_API_KEY, khoá sai hoặc hết lượt) — xem Nhật ký thực thi.' : 'Groq dùng được: ' + JSON.stringify(res);
  console.log(msg);
  return msg;
}

function getTaskParts_(cw, skill, cache) {
  const id = String(cw[C['CourseWork ID']]) + '|' + skill;
  if (cache[id]) return cache[id];
  const parts = [];
  // Bài do "Giao bài" tạo: đề đã đọc sẵn từ file Word
  const d = cwData_(cw);
  if (/^Writing/.test(skill) && d.writing) {
    const p = writingPromptFor_(cw, skill);
    if (p) parts.push({ text: p });
    if (skill === 'Writing Task 1' && d.writing.task1ImageId) {
      try {
        const img = DriveApp.getFileById(d.writing.task1ImageId);
        parts.push({ inline_data: { mime_type: img.getMimeType(), data: Utilities.base64Encode(img.getBlob().getBytes()) } });
      } catch (e) { /* bỏ qua */ }
      (d.writing.task1Images || []).forEach(x => {
        try {
          const img = DriveApp.getFileById(x);
          parts.push({ inline_data: { mime_type: img.getMimeType(), data: Utilities.base64Encode(img.getBlob().getBytes()) } });
        } catch (e) { /* bỏ qua */ }
      });
    }
    cache[id] = { parts };
    return cache[id];
  }
  if (skill === 'Speaking' && d.speakingPrompt) {
    cache[id] = { parts: [{ text: d.speakingPrompt }] };
    return cache[id];
  }
  const desc = String(cw[C['Đề bài cho AI']] || '').trim();
  if (desc) parts.push({ text: desc });
  const ids = String(cw[C['File đề (ID)']] || '').split(',').filter(String);
  ids.slice(0, 3).forEach(fid => {
    try {
      const f = DriveApp.getFileById(fid);
      const mime = f.getMimeType();
      if (mime === MimeType.GOOGLE_DOCS) parts.push({ text: DocumentApp.openById(fid).getBody().getText().slice(0, 8000) });
      else if (/^image\/|application\/pdf/.test(mime) && f.getSize() < 8e6) {
        parts.push({ inline_data: { mime_type: mime, data: Utilities.base64Encode(f.getBlob().getBytes()) } });
      }
    } catch (e) { /* bỏ qua tài liệu không mở được */ }
  });
  cache[id] = { parts };
  return cache[id];
}

/** Đọc bài làm của HS: Google Docs -> text; ảnh/PDF/audio/video -> gửi trực tiếp cho Gemini. */
function collectFileParts_(fileIdsCsv, displayText, opts) {
  opts = opts || {};
  const parts = [], notes = [];
  const short = String(displayText || '').split('\n').filter(l => l.indexOf('Trả lời: ') === 0).map(l => l.slice(9));
  if (short.length) parts.push({ text: short.join('\n') });
  let total = 0;
  fileIdsCsv.split(',').filter(String).forEach(id => {
    let f;
    try { f = DriveApp.getFileById(id); } catch (e) { notes.push('Không mở được 1 file (thiếu quyền?).'); return; }
    const mime = f.getMimeType();
    const name = f.getName();
    if (opts.audioOnly) {
      const gm = geminiMime_(mime, name);
      if (!gm || !/^(audio|video)\//.test(gm)) { // Speaking: bỏ qua ảnh chụp điểm, file Word…
        const ext = String(name).split('.').pop().toLowerCase();
        if (/^(audio|video)\//.test(mime) || /^(amr|3ga|wma|caf|m4b|mpga|mkv|avi|wmv)$/.test(ext))
          notes.push('File "' + name + '" là ghi âm/video nhưng định dạng chưa đọc được.');
        return;
      }
    }
    if (mime === MimeType.GOOGLE_DOCS) {
      parts.push({ text: '[File: ' + name + ']\n' + DocumentApp.openById(id).getBody().getText() });
      return;
    }
    if (mime === 'text/plain') { parts.push({ text: f.getBlob().getDataAsString() }); return; }
    const gm = geminiMime_(mime, name);
    if (!gm) { notes.push('File "' + name + '" (' + mime + ') chưa hỗ trợ — yêu cầu HS nộp Google Docs/ảnh/PDF/mp3.'); return; }
    const size = f.getSize();
    if (size > 2e6) setRunStep_('chấm ' + (RUN_ROW_ || 'bài') + ': đọc file "' + name + '" (' + Math.round(size / 1e6) + 'MB)');
    if (total + size > GEMINI_INLINE_MAX_) {
      // File lớn (ghi âm dài, video…): tải lên Gemini Files API rồi gửi đường dẫn thay vì nhúng cả file.
      // Lần chạy bị dừng giữa chừng (hết bộ nhớ/thời gian) không bắt được lỗi: đếm số lần thử để 1 file
      // không chặn mãi các lượt chạy sau.
      const props = PropertiesService.getScriptProperties();
      const tryKey = 'GEMINI_UP_TRY_' + id;
      const tries = Number(props.getProperty(tryKey) || 0);
      if (size <= GEMINI_CHUNKED_MAX_ && tries < 2) {
        props.setProperty(tryKey, String(tries + 1));
        try {
          // > 45MB: UrlFetch không gửi được cả file một lần → đọc và gửi từng phần 16MB
          const uri = size <= GEMINI_UPLOAD_MAX_ ? uploadGeminiFile_(f.getBlob(), gm, name, size)
            : uploadGeminiFileChunked_(id, gm, name, size);
          props.deleteProperty(tryKey);
          parts.push({ text: '[File: ' + name + ']' });
          parts.push({ file_data: { mime_type: gm, file_uri: uri } });
          return;
        } catch (e) { console.log('Tải file lên Gemini lỗi: ' + e.message); }
      }
      notes.push('File "' + name + '" quá lớn (' + Math.round(size / 1e6) + 'MB) để chấm tự động' +
        (tries >= 2 ? ' (đã thử tải lên 2 lần không được)' : '') + '.');
      return;
    }
    total += size;
    parts.push({ text: '[File: ' + name + ']' });
    parts.push({ inline_data: { mime_type: gm, data: Utilities.base64Encode(f.getBlob().getBytes()) } });
  });
  return { parts, notes };
}

/** File lớn hơn mức nhúng trực tiếp: tải lên Gemini Files API (UrlFetchApp gửi tối đa ~50MB mỗi lần). */
const GEMINI_UPLOAD_MAX_ = 45e6;
const GEMINI_CHUNKED_MAX_ = 400e6; // file lớn hơn: thời gian tải vượt 1 lượt chạy
const GEMINI_CHUNK_ = 16 * 1024 * 1024; // bội số của 8 MiB (Gemini yêu cầu mỗi phần trừ phần cuối)

// File ghi âm/video > 45MB (VD 59MB, 24/12): đọc từng đoạn từ Drive (Range) và gửi từng phần lên Gemini.
// Mỗi đoạn giữ ở dạng Blob (không đổi thành mảng byte) để không hết bộ nhớ.
function uploadGeminiFileChunked_(fileId, mime, name, size) {
  const key = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('Chưa có Gemini API key');
  const start = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/upload/v1beta/files', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: {
      'x-goog-api-key': key, 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(size), 'X-Goog-Upload-Header-Content-Type': mime,
    },
    payload: JSON.stringify({ file: { display_name: String(name).slice(0, 100) } }),
  });
  const h = start.getHeaders() || {};
  const urlKey = Object.keys(h).find(k => k.toLowerCase() === 'x-goog-upload-url');
  const url = urlKey ? h[urlKey] : '';
  if (!url) throw new Error('Gemini không mở được phiên tải file (' + start.getResponseCode() + ')');
  const token = ScriptApp.getOAuthToken();
  const driveUrl = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) + '?alt=media&supportsAllDrives=true';
  let up = null;
  for (let off = 0; off < size; off += GEMINI_CHUNK_) {
    const end = Math.min(size, off + GEMINI_CHUNK_) - 1;
    setRunStep_('chấm ' + (RUN_ROW_ || 'bài') + ': tải "' + name + '" lên Gemini ' + Math.round(end / 1e6) + '/' + Math.round(size / 1e6) + 'MB');
    const part = withRetry_(() => {
      const res = UrlFetchApp.fetch(driveUrl, { headers: { Authorization: 'Bearer ' + token, Range: 'bytes=' + off + '-' + end }, muteHttpExceptions: true });
      if (res.getResponseCode() !== 206 && res.getResponseCode() !== 200) throw new Error('Drive đọc file lỗi ' + res.getResponseCode());
      return res.getBlob();
    });
    const last = end === size - 1;
    up = UrlFetchApp.fetch(url, {
      method: 'post', contentType: mime, muteHttpExceptions: true, payload: part,
      headers: { 'X-Goog-Upload-Offset': String(off), 'X-Goog-Upload-Command': last ? 'upload, finalize' : 'upload' },
    });
    if (up.getResponseCode() !== 200) throw new Error('Gemini nhận file lỗi ' + up.getResponseCode() + ': ' + up.getContentText().slice(0, 200));
  }
  let file = JSON.parse(up.getContentText()).file || {};
  for (let k = 0; k < 10 && file.state === 'PROCESSING'; k++) {
    Utilities.sleep(3000);
    const g = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/' + file.name, {
      headers: { 'x-goog-api-key': key }, muteHttpExceptions: true,
    });
    if (g.getResponseCode() === 200) file = JSON.parse(g.getContentText());
  }
  if (!file.uri || file.state === 'FAILED' || file.state === 'PROCESSING') throw new Error('Gemini chưa xử lý xong file (' + (file.state || '?') + ')');
  return file.uri;
}
/** Nhúng trực tiếp (base64) tối đa chừng này mỗi bài; file lớn hơn đi qua Files API (tránh hết bộ nhớ). */
const GEMINI_INLINE_MAX_ = 7e6;
function uploadGeminiFile_(blob, mime, name, size) {
  const key = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('Chưa có Gemini API key');
  // Gửi thẳng Blob, không đọc ra mảng byte: file 40MB đọc thành mảng làm Apps Script hết bộ nhớ
  // (lượt chạy dừng hẳn, mọi bài khác cũng không được chấm).
  const length = size || blob.getBytes().length;
  // Bước 1: mở phiên tải lên (resumable), lấy đường dẫn tải
  const start = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/upload/v1beta/files', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: {
      'x-goog-api-key': key, 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(length), 'X-Goog-Upload-Header-Content-Type': mime,
    },
    payload: JSON.stringify({ file: { display_name: String(name).slice(0, 100) } }),
  });
  const h = start.getHeaders();
  const urlKey = Object.keys(h || {}).find(k => k.toLowerCase() === 'x-goog-upload-url');
  const url = urlKey ? h[urlKey] : '';
  if (!url) throw new Error('Gemini không mở được phiên tải file (' + start.getResponseCode() + ')');
  // Bước 2: gửi cả file
  const up = UrlFetchApp.fetch(url, {
    method: 'post', contentType: mime, muteHttpExceptions: true, payload: blob,
    headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' },
  });
  if (up.getResponseCode() !== 200) throw new Error('Gemini nhận file lỗi ' + up.getResponseCode() + ': ' + up.getContentText().slice(0, 200));
  let file = JSON.parse(up.getContentText()).file || {};
  // Bước 3: chờ Gemini xử lý xong (ghi âm thường xong ngay, video có thể vài giây)
  for (let k = 0; k < 10 && file.state === 'PROCESSING'; k++) {
    Utilities.sleep(3000);
    const g = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/' + file.name, {
      headers: { 'x-goog-api-key': key }, muteHttpExceptions: true,
    });
    if (g.getResponseCode() === 200) file = JSON.parse(g.getContentText());
  }
  if (!file.uri || file.state === 'FAILED' || file.state === 'PROCESSING') throw new Error('Gemini chưa xử lý xong file (' + (file.state || '?') + ')');
  return file.uri;
}

function geminiMime_(mime, name) {
  const ext = String(name).split('.').pop().toLowerCase();
  if (/^image\/(png|jpeg|jpg|webp|heic|heif)$/.test(mime)) return mime === 'image/jpg' ? 'image/jpeg' : mime;
  if (mime === 'application/pdf') return mime;
  if (mime === 'audio/mpeg' || ext === 'mp3') return 'audio/mp3';
  if (/wav/.test(mime) || ext === 'wav') return 'audio/wav';
  if (/m4a|mp4a/.test(mime) || ext === 'm4a') return 'audio/mp4';
  if (/aac/.test(mime) || ext === 'aac') return 'audio/aac';
  if (/ogg|opus/.test(mime) || ext === 'ogg' || ext === 'opus') return 'audio/ogg';
  if (/flac/.test(mime) || ext === 'flac') return 'audio/flac';
  if (/aiff/.test(mime) || ext === 'aif' || ext === 'aiff') return 'audio/aiff';
  if (mime === 'audio/3gpp' || ext === '3gp') return 'video/3gpp'; // máy Android cũ ghi âm ra .3gp
  if (/webm/.test(mime) || ext === 'webm') return 'video/webm';
  if (/^video\/(mp4|quicktime|mpeg|3gpp)/.test(mime)) return mime;
  return null;
}

/** Model dự phòng khi model chính quá tải / không có. */
/**
 * Thứ tự model thử khi gọi Gemini: model trong Cấu hình rồi các model miễn phí khác.
 * Quá tải (503) là theo từng model, nên thử nhiều model thì ít khi phải chờ.
 */
const GEMINI_CALL_MIN_LEFT_MS_ = 130 * 1000; // 1 lần gọi Gemini có thể mất tới ~1–1,5 phút, còn ghi phiếu nhận xét
const AI_CALL_MIN_LEFT_MS_ = 75 * 1000; // Whisper / AI dự phòng
const GEMINI_MODELS_ = ['gemini-flash-latest', 'gemini-3.8-flash', 'gemini-flash-lite-latest'];
function geminiModels_(model) {
  const out = [];
  [model].concat(GEMINI_MODELS_).forEach(m => { if (m && out.indexOf(m) < 0) out.push(m); });
  return out;
}
function geminiFallback_(model) { return geminiModels_(model)[1]; }
let GEMINI_DOWN_ = false; // trong 1 lượt chạy: mọi model đều quá tải thì không gọi tiếp (đỡ chờ)
let AI_RETRY_RUN_ = false; // lượt chấm lại sau 20 phút: luôn thử gọi Gemini
let GEMINI_QUOTA_ = false;
const GEMINI_SKIP_ = {};  // trong 1 lượt chạy: model hết lượt (429) hoặc không có (404) thì bỏ qua

function callGemini_(parts, cfg) {
  const key = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!key) throw new PermanentError('Chưa nhập Gemini API key (menu IELTS Checker > 2)');
  // Lượt trước vừa thấy Gemini quá tải (mọi model): không thử lại từ đầu trong 18 phút, chờ lượt chấm lại
  if (!GEMINI_DOWN_ && !AI_RETRY_RUN_) {
    const until = Number(PropertiesService.getScriptProperties().getProperty('GEMINI_DOWN_UNTIL') || 0);
    if (until > Date.now()) GEMINI_DOWN_ = true;
  }
  if (runLeftMs_() < GEMINI_CALL_MIN_LEFT_MS_) throw new TransientError('Lượt chạy sắp hết thời gian, chấm tiếp ở lượt sau');
  if (GEMINI_DOWN_ || GEMINI_QUOTA_) {
    const m = callBackupAi_(parts);
    if (m !== undefined) return m;
  }
  if (GEMINI_DOWN_) throw new OverloadError('Gemini đang quá tải — chờ lần thử lại');
  if (GEMINI_QUOTA_) throw new QuotaError('Gemini hết hạn mức — chờ lần chạy sau');
  const payload = {
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
  };
  const models = geminiModels_(cfg.model);
  let last = '', overloaded = false, badJson = false, empty = '';
  for (let mi = 0; mi < models.length; mi++) {
    if (GEMINI_SKIP_[models[mi]]) continue;
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(models[mi]) + ':generateContent';
    for (let attempt = 0; attempt < 2; attempt++) {
      // 24/12: bài Speaking (Nhi Trần) gọi Gemini nhiều lần (model chậm, thử model khác) làm lượt chạy quá 6 phút
      // và bị Google ngắt 2 lần. Không bắt đầu lần gọi mới khi lượt chạy sắp hết giờ: để bài sang lượt sau.
      if (runLeftMs_() < GEMINI_CALL_MIN_LEFT_MS_) throw new TransientError('Lượt chạy sắp hết thời gian, chấm tiếp ở lượt sau');
      const resp = UrlFetchApp.fetch(url, {
        method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key },
        payload: JSON.stringify(payload), muteHttpExceptions: true,
      });
      const code = resp.getResponseCode();
      const body = resp.getContentText();
      if (code === 200) {
        const data = JSON.parse(body);
        const cand = data.candidates && data.candidates[0];
        const text = cand && cand.content && cand.content.parts
          ? cand.content.parts.filter(p => p.text && !p.thought).map(p => p.text).join('') : '';
        if (!text) {
          // Câu trả lời rỗng (bị chặn, dừng giữa chừng…): thường chỉ xảy ra với 1 model, thử model khác
          empty = aiEmptyReason_(data, cand);
          last = 'Gemini (' + models[mi] + ') không trả nội dung: ' + empty;
          console.log(last + ' ' + body.slice(0, 500));
          break;
        }
        try { PropertiesService.getScriptProperties().deleteProperty('AI_DOWN_SINCE'); PropertiesService.getScriptProperties().deleteProperty('GEMINI_DOWN_UNTIL'); } catch (e) { /* bỏ qua */ }
        countAiCall_();
        const parsed = tryParseJson_(text);
        if (parsed !== undefined) return parsed;
        badJson = true;
        last = 'Gemini (' + models[mi] + ') trả lời sai định dạng JSON';
        console.log(last + ': ' + text.slice(0, 500));
        break; // thử model khác
      }
      last = 'Gemini ' + code + ' (' + models[mi] + '): ' + body.slice(0, 300);
      if (code === 429 || code === 404) { GEMINI_SKIP_[models[mi]] = code; break; } // hết lượt / không có: thử model khác
      if (code >= 500) {
        if (attempt === 0) { Utilities.sleep(5000); continue; }
        overloaded = true;
        break; // thử model khác
      }
      let msg = body;
      try { msg = JSON.parse(body).error.message; } catch (e) { /* giữ nguyên */ }
      throw new PermanentError('Gemini ' + code + ': ' + String(msg).slice(0, 300));
    }
  }
  if (runLeftMs_() < AI_CALL_MIN_LEFT_MS_) throw new TransientError('Lượt chạy sắp hết thời gian, chấm tiếp ở lượt sau');
  const viaBackup = callBackupAi_(parts);
  if (viaBackup !== undefined) return viaBackup;
  if (badJson && !overloaded) throw new TransientError('AI trả lời sai định dạng, sẽ chấm lại lần sau');
  if (empty && !overloaded) throw new AiEmptyError('AI không trả kết quả (' + empty + '), sẽ chấm lại lần sau');
  if (!overloaded) {
    GEMINI_QUOTA_ = true;
    throw new QuotaError('Các model Gemini đều hết lượt miễn phí hoặc không dùng được (' + models.join(', ') + '). ' + last.slice(0, 200));
  }
  GEMINI_DOWN_ = true;
  try {
    const p = PropertiesService.getScriptProperties();
    p.setProperty('GEMINI_DOWN_UNTIL', String(Date.now() + 18 * 60000));
    if (!p.getProperty('AI_DOWN_SINCE')) p.setProperty('AI_DOWN_SINCE', new Date().toISOString());
  } catch (e) { /* bỏ qua */ }
  throw new OverloadError('Gemini quá tải (đã thử ' + models.filter(m => GEMINI_SKIP_[m] !== 404).join(', ') + ') — sẽ thử lại sau 20 phút. ' + last.slice(0, 200));
}

/**
 * Bản chép lời bài nói (bước 1 của chấm Speaking 2 bước), nhớ 6 giờ theo file ghi âm để lần chấm lại
 * không phải gửi file lần nữa. Trả về '' nếu không chép được.
 */
function speakingTranscript_(r, audioParts, cfg) {
  const key = 'tr_' + String(r[S['File IDs']] || '').replace(/[^\w-]/g, '').slice(0, 200);
  const cache = CacheService.getScriptCache();
  try { const hit = cache.get(key); if (hit) return hit; } catch (e) { /* chép lại */ }
  let text = '';
  try {
    const json = callGemini_([{ text: 'Transcribe this IELTS Speaking recording exactly as spoken (keep the student\'s mistakes, ' +
      'mark long pauses as "..."). Return JSON only: {"transcript": "..."}' }].concat(audioParts), cfg);
    text = String((json && json.transcript) || '').trim();
  } catch (e) { return ''; }
  if (text) { try { cache.put(key, text.slice(0, 90000), 21600); } catch (e) { /* bỏ qua */ } }
  return text;
}

/** Lý do Gemini trả lời rỗng, bằng tiếng Việt: "bị chặn: SAFETY", "dừng: MAX_TOKENS"… */
function aiEmptyReason_(data, cand) {
  const pf = data && data.promptFeedback;
  if (pf && pf.blockReason) return 'bị chặn: ' + pf.blockReason;
  if (!cand) return 'không có câu trả lời';
  if (cand.finishReason && cand.finishReason !== 'STOP') return 'dừng: ' + cand.finishReason;
  return 'câu trả lời trống';
}

/** Gemini quá tải: hẹn 1 lượt chấm lại sau 20 phút (không đợi lượt chạy mỗi giờ). */
/** Gemini quá tải: bài Speaking chờ Gemini chừng này (từ lúc nộp) rồi mới chấm từ bản chép lời. */
const GEMINI_WAIT_MS_ = 2 * 3600 * 1000;
/** Bài có chừng này file trở lên là "nhiều file" (Speaking ghi âm từng câu). */
const HEAVY_FILES_ = 8;
/** Bài nhiều file chỉ bắt đầu chấm khi lượt chạy còn ít nhất chừng này thời gian. */
const HEAVY_MIN_LEFT_MS_ = 5 * 60 * 1000;
function heavyRow_(r) {
  return String(r[S['File IDs']] || '').split(/[,\s]+/).filter(String).length >= HEAVY_FILES_;
}

function scheduleAiRetry_(minutes) {
  const mins = minutes || 20;
  try {
    const p = PropertiesService.getScriptProperties();
    if (ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'aiRetryJob')) return p.getProperty('AI_RETRY_AT') || '';
    ScriptApp.newTrigger('aiRetryJob').timeBased().after(mins * 60 * 1000).create();
    const at = Utilities.formatDate(new Date(Date.now() + mins * 60 * 1000), Session.getScriptTimeZone(), 'HH:mm');
    p.setProperty('AI_RETRY_AT', at);
    return at;
  } catch (e) { return ''; }
}

/** Lượt chấm lại khi Gemini quá tải (chỉ chấm, không đồng bộ lại lớp). */
function aiRetryJob() { return trackRun_(aiRetryJob_, 'aiRetryJob'); }
function aiRetryJob_() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'aiRetryJob').forEach(t => ScriptApp.deleteTrigger(t));
  try {
    withLock_(() => {
      AI_RETRY_RUN_ = true;
      TABLE_MEMO_ = {};
      const b = gradeAll_({ light: true });
      const w = syncWritingScores_();
      log_('Chấm lại (AI quá tải)', [b, w].filter(String).join(' | '));
    });
  } catch (e) {
    scheduleAiRetry_(); // đang có lượt chạy khác: hẹn lại
  }
}

/** JSON trong câu trả lời của AI; undefined nếu không đọc được. */
function tryParseJson_(text) {
  const t = String(text).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const cands = [t];
  const first = firstJsonValue_(t);
  if (first) cands.push(first);
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) cands.push(t.slice(a, b + 1));
  for (let i = 0; i < cands.length; i++) {
    const forms = [cands[i], repairJson_(cands[i])];
    for (let j = 0; j < forms.length; j++) {
      try {
        let v = JSON.parse(forms[j]);
        if (Array.isArray(v) && v.length && typeof v[0] === 'object') v = v[0];
        if (v && typeof v === 'object') return v;
      } catch (e) { /* thử dạng khác */ }
    }
  }
  return undefined;
}

/** Khối {...} hoàn chỉnh đầu tiên (AI đôi khi viết thêm chữ hoặc khối thứ hai phía sau). */
function firstJsonValue_(t) {
  const start = t.indexOf('{');
  if (start < 0) return '';
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < t.length; i++) {
    const ch = t[i];
    if (inStr) {
      if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') { depth--; if (depth === 0) return t.slice(start, i + 1); }
  }
  return '';
}

/** Sửa lỗi hay gặp: xuống dòng/tab nằm trong chuỗi, dấu phẩy thừa trước } hoặc ]. */
function repairJson_(t) {
  let out = '', inStr = false, esc = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      else if (ch === '\n') { out += '\\n'; continue; }
      else if (ch === '\r') continue;
      else if (ch === '\t') { out += '\\t'; continue; }
    } else if (ch === '"') inStr = true;
    out += ch;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

function parseJsonLoose_(text) {
  const v = tryParseJson_(text);
  if (v === undefined) throw new PermanentError('AI trả về dữ liệu không hợp lệ');
  return v;
}

// ---- File nhận xét (Google Docs) -------------------------------------------
function feedbackFolder_(cfg) {
  if (cfg.folderId) { try { return DriveApp.getFolderById(cfg.folderId); } catch (e) { /* tạo mới */ } }
  const folder = DriveApp.createFolder('IELTS Checker - Nhận xét bài làm');
  setConfigValue_('Thư mục lưu nhận xét (ID)', folder.getId());
  cfg.folderId = folder.getId();
  return folder;
}

function writeFeedbackDoc_(r, skill, crit, res, overall, cfg) {
  const title = '[' + r[S['Lớp']] + '] ' + r[S['Bài tập']] + ' - ' + r[S['Học sinh']];
  let doc;
  const oldUrl = String(r[S['File nhận xét']] || '');
  const m = oldUrl.match(/\/d\/([\w-]+)/);
  if (m) { try { doc = DocumentApp.openById(m[1]); doc.getBody().clear(); } catch (e) { doc = null; } }
  if (!doc) {
    doc = DocumentApp.create(title);
    DriveApp.getFileById(doc.getId()).moveTo(feedbackFolder_(cfg));
  }
  if (/^Speaking/.test(skill) && isDetailedSpeaking_(res)) {
    writeSpeakingReviewDoc_(doc.getBody(), r, res, overall);
    doc.saveAndClose();
    return doc.getUrl();
  }
  const vi = /việt/i.test(cfg.lang);
  const L = vi
    ? { overall: 'Band tổng', crit: 'Tiêu chí', cmt: 'Nhận xét', str: 'Điểm mạnh', err: 'Lỗi cần sửa', orig: 'Bài viết', fix: 'Sửa thành', why: 'Giải thích', imp: 'Cách cải thiện', model: 'Đoạn mẫu tham khảo', tr: 'Bài làm (bản chép lại)', wc: 'Số từ', note: 'Nhận xét được hỗ trợ bởi AI và đã được giáo viên xem lại.' }
    : { overall: 'Overall band', crit: 'Criterion', cmt: 'Comment', str: 'Strengths', err: 'Errors to fix', orig: 'Original', fix: 'Correction', why: 'Explanation', imp: 'How to improve', model: 'Model paragraph', tr: 'Your response (transcript)', wc: 'Word count', note: 'AI-assisted feedback, reviewed by your teacher.' };
  // Speaking: không có số từ; bảng lỗi ghi "Câu nói" thay cho "Bài viết" (09/12)
  if (/^Speaking/.test(skill)) {
    if (vi) { L.orig = 'Câu nói'; L.tr = 'Bài nói (bản chép lời)'; } else { L.orig = 'What you said'; L.tr = 'Your answer (transcript)'; }
  }
  const NAMES = { TR: 'Task Response', TA: 'Task Achievement', CC: 'Coherence & Cohesion', LR: 'Lexical Resource', GRA: 'Grammatical Range & Accuracy', FC: 'Fluency & Coherence', P: 'Pronunciation' };

  const body = doc.getBody();
  body.appendParagraph(title).setHeading(DocumentApp.ParagraphHeading.TITLE);
  body.appendParagraph(skill + ' — ' + L.overall + ': ' + overall + (res.word_count && !/^Speaking/.test(skill) ? '   |   ' + L.wc + ': ' + res.word_count : ''))
    .setHeading(DocumentApp.ParagraphHeading.HEADING2);
  if (res.summary) body.appendParagraph(res.summary);

  const critRows = [[L.crit, 'Band', L.cmt]];
  crit.forEach(c => { const x = (res.criteria || {})[c] || {}; critRows.push([NAMES[c] || c, String(x.band === undefined ? '' : x.band), String(x.comment || '')]); });
  styleDocTable_(body.appendTable(critRows));

  if ((res.strengths || []).length) {
    body.appendParagraph(L.str).setHeading(DocumentApp.ParagraphHeading.HEADING2);
    res.strengths.forEach(s => body.appendListItem(String(s)));
  }
  if ((res.errors || []).length) {
    body.appendParagraph(L.err).setHeading(DocumentApp.ParagraphHeading.HEADING2);
    const rows = [[L.orig, L.fix, L.why]];
    res.errors.forEach(e => rows.push([String(e.original || ''), String(e.correction || ''), (e.type ? '[' + e.type + '] ' : '') + String(e.explanation || '')]));
    styleDocTable_(body.appendTable(rows));
  }
  if ((res.improvements || []).length) {
    body.appendParagraph(L.imp).setHeading(DocumentApp.ParagraphHeading.HEADING2);
    res.improvements.forEach(s => body.appendListItem(String(s)));
  }
  if (res.model_answer_paragraph) {
    body.appendParagraph(L.model).setHeading(DocumentApp.ParagraphHeading.HEADING2);
    body.appendParagraph(String(res.model_answer_paragraph)).setItalic(true);
  }
  if (res.transcript) {
    body.appendParagraph(L.tr).setHeading(DocumentApp.ParagraphHeading.HEADING2);
    body.appendParagraph(String(res.transcript)).setItalic(false);
  }
  body.appendParagraph(L.note).setItalic(true).setFontSize(9);
  doc.saveAndClose();
  return doc.getUrl();
}

function styleDocTable_(table) {
  const head = table.getRow(0);
  for (let i = 0; i < head.getNumCells(); i++) head.getCell(i).setBackgroundColor('#e8eaf6').editAsText().setBold(true);
}

// ---------------------------------------------------------------------------
// TÍCH HỢP WEB "IELTS WRITING CHECKER" (nguyenducanh1910.github.io/ielts-writing-checker)
//  - Bài Writing nộp trên Classroom -> gửi vào hàng chờ chấm của web (action portal.essays.import)
//  - Giáo viên chấm trên web như bình thường, web tự gửi email kết quả cho học sinh
//  - Script đọc điểm từ Sheet dữ liệu của web về sheet "Nộp bài"
// ---------------------------------------------------------------------------
function connectWritingSite() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  const p = props.getProperties();

  let r = ui.prompt('Kết nối web chấm Writing (1/2)',
    'Link Web app (Apps Script) của web chấm Writing, kết thúc bằng /exec.\nĐể trống để dùng:\n' + (p.WRITING_API_URL || DEFAULT_WRITING_API),
    ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const url = r.getResponseText().trim() || p.WRITING_API_URL || DEFAULT_WRITING_API;
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) {
    ui.alert('Link không đúng dạng https://script.google.com/macros/s/…/exec'); return;
  }

  r = ui.prompt('Kết nối web chấm Writing (2/2)',
    'Link hoặc ID của Google Sheet dữ liệu web Writing (Script Property SHEET_ID trong project Apps Script của web).' +
    (p.WRITING_SHEET_ID ? '\nĐể trống để giữ: ' + p.WRITING_SHEET_ID : ''), ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  let sheetId = r.getResponseText().trim() || p.WRITING_SHEET_ID || '';
  const m = sheetId.match(/\/d\/([\w-]+)/);
  if (m) sheetId = m[1];

  const secret = p.WRITING_SECRET || (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  props.setProperties({ WRITING_API_URL: url, WRITING_SHEET_ID: sheetId, WRITING_SECRET: secret });
  ensureConfigRows_();

  // Kiểm tra kết nối
  let sheetMsg;
  try {
    sheetMsg = SpreadsheetApp.openById(sheetId).getSheetByName('Essays') ? '✔ Đọc được Sheet dữ liệu web Writing'
      : '✘ Sheet này không có tab "Essays" — kiểm tra lại SHEET_ID';
  } catch (e) { sheetMsg = '✘ Không mở được Sheet dữ liệu (sai ID hoặc khác tài khoản Google)'; }
  let secretOk = false, apiMsg;
  try {
    const res = rawWritingCall_(url, { action: 'portal.essays.import', payload: { secret } });
    if (res.ok === false && res.error && res.error.code === 'bad_request') { secretOk = true; apiMsg = '✔ Web Writing đã chấp nhận mã kết nối'; }
    else if (res.ok === false && res.error && res.error.code === 'forbidden') apiMsg = '✘ Web Writing CHƯA có mã kết nối — làm theo hướng dẫn bên dưới';
    else apiMsg = '? Web trả lời bất thường: ' + JSON.stringify(res).slice(0, 200);
  } catch (e) { apiMsg = '✘ Không gọi được web Writing: ' + e.message; }

  const html = HtmlService.createHtmlOutput(
    '<div style="font-family:Arial;font-size:14px;line-height:1.5">' +
    '<p>' + esc_(sheetMsg) + '<br>' + esc_(apiMsg) + '</p>' +
    (secretOk ? '<p>Hoàn tất! Bài Writing trên Classroom sẽ tự vào hàng chờ chấm của web.</p>' :
      '<p><b>Việc cần làm 1 lần</b> trong project Apps Script của <b>web chấm Writing</b>:</p><ol>' +
      '<li>Mở project → <b>Cài đặt dự án</b> (bánh răng) → <b>Thuộc tính tập lệnh</b> → Thêm thuộc tính</li>' +
      '<li>Tên: <code>PORTAL_SECRET</code> &nbsp; Giá trị: mã bên dưới → Lưu</li>' +
      '<li>Quay lại đây chạy lại menu <b>3. Kết nối web chấm Writing</b> (bấm OK 2 lần) để kiểm tra</li></ol>') +
    '<p>Mã kết nối (giữ bí mật):</p><input style="width:100%;font-family:monospace;padding:6px" readonly onclick="this.select()" value="' + esc_(secret) + '">' +
    '</div>').setWidth(560).setHeight(secretOk ? 260 : 380);
  ui.showModalDialog(html, 'Kết nối web chấm Writing');
}

function writingConn_() {
  const p = PropertiesService.getScriptProperties().getProperties();
  if (!p.WRITING_SECRET) return null;
  return { url: p.WRITING_API_URL || DEFAULT_WRITING_API, secret: p.WRITING_SECRET, sheetId: p.WRITING_SHEET_ID || '' };
}

function rawWritingCall_(url, body) {
  let resp;
  try {
    resp = UrlFetchApp.fetch(url, {
      method: 'post', contentType: 'text/plain;charset=utf-8', payload: JSON.stringify(body),
      muteHttpExceptions: true, followRedirects: true,
    });
  } catch (e) { throw new TransientError('không kết nối được web Writing (' + e.message + ')'); }
  const text = resp.getContentText();
  try { return JSON.parse(text); } catch (e) {
    throw new TransientError('web Writing trả về HTTP ' + resp.getResponseCode() + ' (kiểm tra bản triển khai Web app)');
  }
}

function callWritingApi_(conn, action, payload) {
  payload.secret = conn.secret;
  const res = rawWritingCall_(conn.url, { action, payload });
  if (res.ok) return res.data;
  const err = res.error || {};
  if (err.code === 'forbidden') throw new PermanentError('Web Writing từ chối mã kết nối — chạy menu "3. Kết nối web chấm Writing"');
  if (err.code === 'bad_request') {
    const fields = err.fields ? ' ' + Object.keys(err.fields).map(k => k + ': ' + err.fields[k]).join('; ') : '';
    throw new PermanentError('Web Writing báo lỗi: ' + err.message + fields);
  }
  throw new TransientError('web Writing: ' + (err.message || 'lỗi không rõ'));
}

function sendToWritingSite_(r, cw, skill, cfg, webCtx) {
  const conn = writingConn_();
  if (!conn) throw new PermanentError('Chưa kết nối web chấm Writing (menu IELTS Checker > 3)');
  const taskType = writingTaskType_(skill);
  const email = String(r[S['Email']] || '').trim().toLowerCase();
  if (!email) throw new PermanentError('Học sinh không có email trên Classroom');
  let prompt = writingPromptFor_(cw, skill);
  if (prompt.length < 10) throw new PermanentError('Thiếu đề bài: dán đề vào cột "Đề bài cho AI" trong sheet Bài tập');

  const essay = writingEssay_(r, cw, skill, cfg, true);
  if (!essay.text) return { status: essay.stop || ('Bỏ qua: ' + essay.note), stamp: true, resubmit: essay.resubmit, missingTask: essay.missingTask };

  // Đề cho HS chọn 1 trong nhiều Topic: chỉ chấm theo đề HS chọn
  const picked = pickChosenTopic_(prompt, essay);
  if (picked) prompt = picked.prompt;

  const rawTurned = r[S['Nộp lúc']] ? new Date(r[S['Nộp lúc']]) : null;
  const turned = rawTurned && !isNaN(rawTurned.getTime()) ? rawTurned : new Date();
  const payload = {
    // Mỗi lần nộp (kể cả nộp lại) là 1 bài trên web; gửi lại cùng lần nộp sẽ không bị trùng
    submissionId: ('cr-' + r[S['Submission ID']] + '-' + Math.floor(turned.getTime() / 1000)).slice(0, 64),
    studentEmail: email,
    studentName: String(r[S['Học sinh']] || email).slice(0, 80),
    taskType,
    prompt: prompt.slice(0, 4000),
    body: essay.text.slice(0, 20000),
    mode: 'practice',
    submittedAt: turned.toISOString(),
  };
  if (taskType === 'task1_academic') {
    payload.diagramType = writingTypeId_(taskType, cw[C['Dạng bài Writing']]) || detectWritingType_(taskType, prompt);
    payload.image = taskImageForWeb_(cw, webCtx);
    if (!payload.image) throw new PermanentError('Writing Task 1 cần ảnh biểu đồ PNG/JPG (≤ 5 MB) đính kèm trong bài tập trên Classroom');
  } else {
    payload.topicId = topicIdForWeb_(conn, webCtx, cw[C['Chủ đề Writing']]);
    // Nhiều Topic cho chọn: dạng bài theo đề HS chọn (dạng ghi ở sheet Bài tập là của cả bài tập)
    payload.essayType = (picked && picked.n ? detectWritingType_(taskType, prompt) : '') ||
      writingTypeId_(taskType, cw[C['Dạng bài Writing']]) || detectWritingType_(taskType, prompt);
  }
  const data = callWritingApi_(conn, 'portal.essays.import', payload);
  const notes = [essay.usedAI ? 'Bài viết tay — AI đã chép lại thành văn bản, nên đối chiếu bản gốc khi chấm.' : (essay.note || ''), picked ? picked.note : ''].filter(String);
  return {
    score: '', band: '',
    summary: notes.join(' · '),
    docUrl: cfg.writingAppUrl + '#/admin/score/' + data.essayId,
    status: 'Đã gửi lên web — chờ chấm',
    stamp: true,
    usedAI: essay.usedAI,
  };
}

// ---- Đề cho HS chọn 1 trong nhiều Topic (16/12) ----
// "Choose ONE of the topics below… Topic 1 … Topic 2 … Topic chosen (circle): 1 2".
// Chọn đề theo thứ tự: số HS ghi ở dòng "Topic chosen" → so từ khoá bài viết với từng đề → để AI tự xác định.
const TOPIC_STOP_ = { that: 1, this: 1, with: 1, they: 1, their: 1, them: 1, there: 1, what: 1, which: 1, have: 1, from: 1, more: 1, most: 1, some: 1,
  such: 1, than: 1, then: 1, these: 1, those: 1, will: 1, would: 1, should: 1, could: 1, about: 1, other: 1, people: 1, today: 1, agree: 1, disagree: 1,
  extent: 1, advantages: 1, disadvantages: 1, outweigh: 1, discuss: 1, both: 1, views: 1, give: 1, your: 1, opinion: 1, does: 1, many: 1, also: 1, very: 1 };

/** Tách đề nhiều Topic: {head, tail, items:[{n, text}]} hoặc null (đề thường). */
function splitTopicChoices_(prompt) {
  const lines = String(prompt || '').split('\n').map(l => l.trim()).filter(Boolean);
  const heads = [];
  lines.forEach((l, i) => { const m = l.match(/^(?:topic|đề)\s*([1-9])\s*[:.)\-–]?\s*(.*)$/i); if (m) heads.push({ i, n: Number(m[1]), rest: m[2] }); });
  if (heads.length < 2) return null;
  const isTail = l => /^(give reasons|write at least|topic chosen|you should write)/i.test(l);
  const items = heads.map((h, k) => {
    const end = k + 1 < heads.length ? heads[k + 1].i : lines.length;
    const body = [h.rest].concat(lines.slice(h.i + 1, end)).filter(l => l && !isTail(l));
    return { n: h.n, text: body.join(' ').trim() };
  }).filter(x => x.text);
  if (items.length < 2) return null;
  const last = heads[heads.length - 1].i;
  return {
    head: lines.slice(0, heads[0].i).filter(l => !/choose one|chọn (1|một)/i.test(l)),
    tail: lines.slice(last + 1).filter(l => isTail(l) && !/^topic chosen/i.test(l)),
    items,
  };
}

/** Số đề HS ghi ở dòng "Topic chosen: 2" (còn cả "1 2" như đề gốc → không biết). */
function topicChoiceFromParas_(paras) {
  const line = (paras || []).map(String).filter(l => /topic\s*chosen|đề\s*(đã\s*)?chọn/i.test(l))[0];
  if (!line) return null;
  const after = line.replace(/^.*?(topic\s*chosen|chọn)[^:]*:?/i, '').replace(/\(circle\)/i, '');
  const nums = (after.match(/[1-9]/g) || []).filter((x, i, a) => a.indexOf(x) === i);
  return nums.length === 1 ? Number(nums[0]) : null;
}

function topicWords_(s) {
  const out = {};
  String(s).toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/)
    .filter(w => w.length >= 4 && !TOPIC_STOP_[w]).forEach(w => { out[w.replace(/(ies|es|s)$/, '')] = 1; });
  return out;
}

/** Đề HS chọn → {n, prompt, note}; không xác định được → prompt dặn AI tự xác định. null nếu đề thường. */
function pickChosenTopic_(prompt, essay) {
  const t = splitTopicChoices_(prompt);
  if (!t) return null;
  const build = item => t.head.concat([item.text], t.tail).join('\n');
  let item = essay.choice ? t.items.filter(x => x.n === essay.choice)[0] : null;
  let how = 'HS ghi ở dòng "Topic chosen"';
  if (!item) {
    const ew = topicWords_(essay.text);
    const scored = t.items.map(x => {
      const tw = Object.keys(topicWords_(x.text));
      return { x, score: tw.length ? tw.filter(w => ew[w]).length / tw.length : 0 };
    }).sort((a, b) => b.score - a.score);
    if (scored[0].score >= 0.25 && scored[0].score - scored[1].score >= 0.15) { item = scored[0].x; how = 'theo nội dung bài viết'; }
  }
  if (item) return { n: item.n, prompt: build(item), note: 'HS chọn Topic ' + item.n + ' (' + how + ')' };
  return {
    n: 0,
    prompt: ['The student was asked to choose ONE of the following topics. Identify the topic the essay answers and assess it ONLY against that topic; do not penalise the student for not answering the other topic(s).']
      .concat(t.head, t.items.map(x => 'Topic ' + x.n + ': ' + x.text), t.tail).join('\n'),
    note: 'Đề cho chọn 1 trong ' + t.items.length + ' Topic: chưa rõ HS chọn đề nào, AI tự xác định khi chấm',
  };
}

/** Đề Writing của 1 phần: từ file Word (Giao bài) hoặc cột "Đề bài cho AI". */
function writingPromptFor_(cw, skill) {
  const w = cwData_(cw).writing || {};
  const p = skill === 'Writing Task 1' ? w.task1Prompt : skill === 'Writing Task 2' ? w.task2Prompt : '';
  return String(p || cw[C['Đề bài cho AI']] || '').trim();
}

/**
 * Lấy bài viết của 1 Task từ bài nộp.
 *  - File Word / Google Docs theo mẫu (có dòng "TASK 1 – Answer"/"TASK 2 – Answer"): lấy đúng phần của Task đó
 *  - Bài cũ không theo mẫu: lấy toàn bộ văn bản; ảnh/PDF viết tay -> Gemini chép lại (nếu cho phép)
 * Trả về {text} hoặc {stop: 'trạng thái'} (dừng, không chấm) hoặc {text:'', note}.
 */
function writingEssay_(r, cw, skill, cfg, allowOcr) {
  const task = skill === 'Writing Task 1' ? 1 : 2;
  const templated = !!cwData_(cw).writing || componentsOf_(cw).length > 1;
  const texts = String(r[S['Bài làm']] || '').split('\n').filter(l => l.indexOf('Trả lời: ') === 0).map(l => l.slice(9));
  const media = [];
  let sawMarkers = false, sawDoc = false, sawMark = false;
  const others = []; // file Word/Docs không theo mẫu (HS tự tạo file mới)
  const sentPart = writingPartOf_(cw, skill);
  const sent = sentPart && sentPart.sentences ? sentencesOf_(cw, task) : null;
  const emptyDocs = []; // file Word/Docs HS nộp nhưng trống
  const ids = String(r[S['File IDs']] || '').split(',').filter(String);
  for (let k = 0; k < ids.length; k++) {
    let f;
    try { f = DriveApp.getFileById(ids[k]); } catch (e) { continue; }
    const mime = f.getMimeType();
    if (mime === MimeType.GOOGLE_DOCS || mime === DOCX_MIME) {
      sawDoc = true;
      if (sent) {
        // Bài "Viết câu": HS viết ngay dưới từng yêu cầu -> so với file đề để tách câu của HS
        const lines = docLines_(readDocx_(f));
        const a = sentenceAnswers_(sent, lines, task);
        if (a.isTemplate) {
          sawMarkers = true;
          if (countWords_(a.text) >= 4) return { text: a.text, sentences: a };
          continue;
        }
        const own = lines.map(l => l.t).join('\n').trim();
        if (own) others.push({ name: f.getName(), text: own });
        else emptyDocs.push(f.getName());
        texts.push(own);
        continue;
      }
      const paras = readDocxParas_(f);
      const w = parseWriting_(paras);
      if (w.hasMarkers) {
        sawMarkers = true;
        const ans = task === 1 ? w.task1Answer : w.task2Answer;
        if (ans && countWords_(ans) >= (writingPartOf_(cw, skill) ? 8 : 20)) return { text: ans, choice: topicChoiceFromParas_(paras) };
        // Phần dưới dòng mốc trống nhưng HS viết bài phía trên (ngay dưới đề)
        const above = task === 1 ? w.task1Above : w.task2Above;
        // Đề không có dòng mốc cho Task này (VD Task 1 nhiều biểu đồ, viết ngay dưới mỗi đề): bài nằm dưới dòng hướng dẫn
        const hasMark = task === 1 ? w.mark1 : w.mark2;
        if (hasMark) sawMark = true;
        if (countWords_(above) >= (writingPartOf_(cw, skill) || !hasMark ? 8 : 50)) {
          const choice = topicChoiceFromParas_(paras);
          return hasMark ? { text: above, note: 'HS viết bài phía trên dòng "TASK ' + task + ' – Answer"', choice } : { text: above, choice };
        }
        continue;
      }
      texts.push(paras.join('\n'));
      if (paras.join(' ').trim()) others.push({ name: f.getName(), text: paras.join('\n').trim() });
      else emptyDocs.push(f.getName());
    } else if (mime === 'text/plain') texts.push(f.getBlob().getDataAsString());
    else if (/^image\/(png|jpeg|webp|heic|heif)$|application\/pdf/.test(mime) && f.getSize() < 14e6) {
      media.push({ inline_data: { mime_type: mime, data: Utilities.base64Encode(f.getBlob().getBytes()) } });
    }
  }
  if (sawMarkers) {
    // File mẫu còn trống ở Task này nhưng HS nộp bài ở chỗ khác
    const otherText = others.map(o => o.text).join('\n\n');
    const names = others.map(o => '"' + o.name + '"').join(', ');
    if (countWords_(otherText) >= (sent ? 10 : 50)) {
      if (componentsOf_(cw).filter(c => /^Writing/.test(c)).length <= 1) return { text: otherText, note: 'HS viết ở file khác: ' + names };
      return { text: '', stop: 'Lỗi — cần kiểm tra tay: file Writing mẫu còn trống ở Task ' + task + ', HS nộp bài ở file khác (' + names + ')' };
    }
    if (media.length) return { text: '', stop: 'Lỗi — cần kiểm tra tay: file Writing mẫu còn trống ở Task ' + task + ', HS nộp kèm ảnh/PDF (có thể là bài viết tay)' };
    return { text: '', stop: 'Bỏ qua: HS chưa viết Task ' + task + ' (phần ' + (sawMark ? 'dưới dòng "TASK ' + task + ' – Answer"' : 'bài làm dưới đề') + ' trống)', resubmit: 'missingTask', missingTask: task };
  }
  if (templated && sawDoc && !(sent && texts.some(String))) {
    return { text: '', stop: 'Lỗi: không thấy dòng "TASK ' + task + ' – Answer" trong file Word của HS (có thể đã bị xoá) — cần kiểm tra tay' };
  }
  if (templated && !sawDoc && !media.length) return { text: '', stop: 'Bỏ qua: HS chưa nộp file Writing', resubmit: externalLinks_(r).length ? 'external' : 'noFile' };
  const text = texts.join('\n\n').replace(/\r/g, '').trim();
  if (text) return { text, usedAI: false };
  if (!allowOcr) return { text: '', note: '' };
  if (!media.length) {
    const ext = externalLinks_(r);
    if (ext.length) return { text: '', stop: 'Lỗi — cần kiểm tra tay: HS nộp link ngoài Google Drive (' + ext.join(', ') + '), hệ thống không mở được. Đã nhắc HS nộp lại.', resubmit: 'external' };
    if (emptyDocs.length) return { text: '', stop: 'Bỏ qua: file bài làm trống (' + emptyDocs.join(', ') + '). Đã nhắc HS nộp lại.', resubmit: 'empty' };
    return { text: '', note: 'không có bài làm đọc được (cần Google Docs, ảnh hoặc PDF)' };
  }
  if (!cfg.ocrHandwriting) return { text: '', note: 'bài nộp dạng ảnh/PDF — bật "Dùng Gemini chép bài viết tay" trong Cấu hình hoặc yêu cầu HS nộp Google Docs' };
  const json = callGemini_([{
    text: 'Transcribe the student\'s handwritten/printed IELTS essay in these files exactly as written, ' +
      'keeping paragraph breaks and the student\'s own spelling and grammar mistakes (do NOT correct anything). ' +
      'Do not include the task question. Return JSON only: {"text": "..."}',
  }].concat(media), cfg);
  return { text: String((json && json.text) || '').trim(), usedAI: true, note: 'AI không đọc được chữ trong ảnh' };
}

function taskImageForWeb_(cw, webCtx) {
  const id = String(cw[C['CourseWork ID']]);
  webCtx.images = webCtx.images || {};
  if (webCtx.images[id] !== undefined) return webCtx.images[id];
  let img = null;
  const fromDoc = (cwData_(cw).writing || {}).task1ImageId; // ảnh biểu đồ lấy từ file Word đề Writing
  [fromDoc].concat(String(cw[C['File đề (ID)']] || '').split(',')).filter(String).some(fid => {
    try {
      const f = DriveApp.getFileById(fid);
      const mime = f.getMimeType();
      if ((mime === 'image/png' || mime === 'image/jpeg') && f.getSize() <= 5 * 1024 * 1024) {
        img = { base64: Utilities.base64Encode(f.getBlob().getBytes()), mimeType: mime, name: f.getName().slice(0, 120) };
        return true;
      }
    } catch (e) { /* bỏ qua */ }
    return false;
  });
  webCtx.images[id] = img;
  return img;
}

function topicIdForWeb_(conn, webCtx, label) {
  if (!webCtx.topics) {
    if (!conn.sheetId) throw new PermanentError('Cần ID Sheet dữ liệu web Writing để lấy danh sách chủ đề (menu 3)');
    webCtx.topics = {};
    readDbTab_(SpreadsheetApp.openById(conn.sheetId), 'Topics').forEach(t => {
      if (t.id) webCtx.topics[String(t.label).trim().toLowerCase()] = t.id;
    });
  }
  const want = String(label || 'Other').trim().toLowerCase();
  const id = webCtx.topics[want] || webCtx.topics['other'];
  if (!id) throw new PermanentError('Không thấy chủ đề "' + label + '" trên web Writing (trang Lists)');
  return id;
}

// ---- Bài luyện từng phần (chỉ viết Introduction, Overview, 1 đoạn Body…) ------------------------
/**
 * Các phần có thể giao. words: độ dài hợp lý [tối thiểu, tối đa]; checks: tiêu chí AI kiểm tra (Đạt / Gần đạt / Chưa đạt).
 * Bài từng phần không chấm band IELTS, không gửi lên web chấm Writing; AI nhận xét theo tiêu chí của phần đó,
 * giáo viên duyệt rồi gửi như bài Speaking.
 */
const WRITING_PARTS = {
  1: {
    intro: { label: 'Introduction', words: [20, 50], checks: [
      'Paraphrase đề bằng từ/cấu trúc của mình (không chép nguyên câu đề)',
      'Nêu đúng loại biểu đồ, đối tượng, đơn vị, địa điểm và thời gian',
      'Không đưa số liệu chi tiết hay nhận xét xu hướng vào mở bài'] },
    overview: { label: 'Overview', words: [20, 60], checks: [
      'Có câu mở đầu bằng từ báo hiệu (Overall, In general…)',
      'Nêu 2 đặc điểm/xu hướng nổi bật nhất (xu hướng chung, cao nhất/thấp nhất, thay đổi lớn nhất)',
      'Không có số liệu cụ thể', 'Đặc điểm nêu ra đúng với biểu đồ'] },
    intro_overview: { label: 'Introduction + Overview', words: [45, 100], checks: [
      'Introduction paraphrase đề, nêu đúng đối tượng/đơn vị/thời gian, không chép nguyên đề',
      'Overview nêu 2 đặc điểm/xu hướng nổi bật nhất, không có số liệu cụ thể',
      'Hai phần tách rõ (2 đoạn), không lặp ý'] },
    body1: { label: 'Body 1', words: [50, 100], checks: [
      'Có câu chủ đề cho biết đoạn nói về nhóm số liệu nào',
      'Chọn và nhóm số liệu hợp lý, có so sánh (không liệt kê từng con số)',
      'Số liệu trích dẫn chính xác so với biểu đồ, có đơn vị',
      'Từ vựng mô tả xu hướng/so sánh đa dạng, không đưa ý kiến cá nhân'] },
    bodies: { label: 'Body 1 + Body 2', words: [90, 170], checks: [
      'Chia 2 đoạn theo nhóm số liệu hợp lý, mỗi đoạn có câu chủ đề',
      'Có so sánh, số liệu chọn lọc và chính xác so với biểu đồ, có đơn vị',
      'Từ vựng mô tả xu hướng/so sánh đa dạng, liên kết giữa các câu mạch lạc',
      'Không lặp lại overview, không đưa ý kiến cá nhân'] },
    // Viết câu (lớp 3.5–4.5): mỗi yêu cầu đánh số viết 1 câu, chấm từng câu theo rubric TATA (gradeSentences_)
    sent_trend: { label: 'Viết câu – mô tả xu hướng', words: [8, 30], checks: [], sentences: 'trend' },
    sent_compare: { label: 'Viết câu – so sánh số liệu', words: [8, 30], checks: [], sentences: 'compare' },
    sent_mixed: { label: 'Viết câu – xu hướng + so sánh', words: [8, 30], checks: [], sentences: 'mixed' },
  },
  2: {
    intro: { label: 'Introduction', words: [35, 75], checks: [
      'Paraphrase chủ đề của đề bằng từ/cấu trúc của mình (không chép nguyên câu đề)',
      'Thesis statement trả lời đúng câu hỏi của dạng đề (agree/disagree, discuss both views, advantages/disadvantages, causes/solutions…)',
      'Quan điểm rõ ràng; có thể nêu hướng triển khai của bài', 'Không đi vào lý do chi tiết hay ví dụ'] },
    body1: { label: 'Body 1', words: [80, 140], checks: [
      'Câu chủ đề rõ ràng, gắn với thesis/câu hỏi của đề',
      'Có giải thích để phát triển ý (vì sao, dẫn tới điều gì)',
      'Có ví dụ cụ thể, liên quan', 'Đoạn chỉ tập trung 1 ý chính, liên kết câu mạch lạc'] },
    bodies: { label: 'Body 1 + Body 2', words: [160, 260], checks: [
      'Mỗi đoạn có câu chủ đề rõ ràng, gắn với thesis/câu hỏi của đề',
      'Ý được giải thích và có ví dụ cụ thể',
      'Hai đoạn không trùng ý; cách triển khai đúng dạng đề (VD discuss: mỗi đoạn 1 quan điểm)',
      'Từ nối và liên kết giữa các câu, các đoạn mạch lạc'] },
    conclusion: { label: 'Conclusion', words: [25, 65], checks: [
      'Mở đầu bằng từ báo hiệu kết luận (In conclusion, To conclude…)',
      'Nhắc lại quan điểm, nhất quán với mở bài và thân bài', 'Tóm tắt các ý chính, không thêm ý hoặc ví dụ mới'] },
    intro_conclusion: { label: 'Introduction + Conclusion', words: [60, 130], checks: [
      'Introduction paraphrase đề và có thesis trả lời đúng câu hỏi',
      'Conclusion nhắc lại quan điểm và tóm tắt ý chính, không thêm ý mới',
      'Quan điểm ở hai đoạn nhất quán, không chép lại nguyên câu của nhau'] },
    outline: { label: 'Dàn ý (outline)', words: [20, 220], checks: [
      'Xác định đúng dạng đề và có quan điểm/hướng trả lời rõ ràng',
      'Có đủ ý chính cho các đoạn thân bài, mỗi ý liên quan trực tiếp tới đề',
      'Mỗi ý có lý do hoặc ví dụ đi kèm', 'Các ý không trùng nhau, sắp xếp hợp lý'] },
    sent_join: { label: 'Viết câu – câu ghép, câu phức', words: [8, 35], checks: [], sentences: 'join' },
  },
};

/** "Task 1: Introduction + Overview; Task 2: Body 1" / "T1=intro_overview;T2=" -> { 1: 'intro_overview', 2: 'body1' }. */
function parseWritingParts_(text) {
  const out = {};
  String(text || '').split(/[;\n]+/).forEach(seg => {
    const m = seg.match(/^\s*(?:task|t)\s*([12])\s*[:=]\s*(.*)$/i);
    if (!m) return;
    const id = writingPartId_(Number(m[1]), m[2]);
    if (id) out[m[1]] = id;
  });
  return out;
}

/** Mã phần từ mã hoặc tên gọi ("intro_overview", "Introduction + Overview", "intro & overview", "Body 1"…). '' = cả bài. */
function writingPartId_(task, text) {
  const t = String(text || '').toLowerCase().normalize('NFC').trim();
  const list = WRITING_PARTS[task] || {};
  if (!t || /^(cả bài|full|whole|toàn bài|-)$/.test(t)) return '';
  if (list[t]) return t;
  const has = re => re.test(t);
  if (has(/\bcâu\b|sentence/)) {
    if (task === 2) return 'sent_join';
    const trend = has(/xu hướng|trend/), comp = has(/so sánh|compar/);
    return trend === comp ? 'sent_mixed' : trend ? 'sent_trend' : 'sent_compare';
  }
  const intro = has(/intro|mở bài/), over = has(/overview|tổng quan/), concl = has(/conclu|kết bài|kết luận/);
  const body = has(/body|thân bài/), two = has(/body\s*1\s*(\+|&|và|and|,)\s*(body\s*)?2|bodies|2 đoạn|hai đoạn|thân bài 1\s*(\+|và)\s*2/);
  if (task === 1) {
    if (intro && over) return 'intro_overview';
    if (body) return two ? 'bodies' : 'body1';
    if (over) return 'overview';
    if (intro) return 'intro';
  } else {
    if (has(/outline|dàn ý|ý tưởng|brainstorm/)) return 'outline';
    if (intro && concl) return 'intro_conclusion';
    if (body) return two ? 'bodies' : 'body1';
    if (concl) return 'conclusion';
    if (intro) return 'intro';
  }
  return '';
}

/** "Introduction (khoảng 20–50 từ)" / "Viết câu – … (mỗi yêu cầu 1 câu)" */
function partNote_(n, id) {
  const d = WRITING_PARTS[n][id];
  return d.label + (d.sentences ? ' (mỗi yêu cầu 1 câu)' : ' (khoảng ' + d.words.join('–') + ' từ)');
}

/** Phần luyện của 1 Task trong bài tập ({ id, label, words, checks }), hoặc null nếu viết cả bài. */
function writingPartOf_(cw, skill) {
  const w = cwData_(cw).writing || {};
  const task = skill === 'Writing Task 1' ? 1 : skill === 'Writing Task 2' ? 2 : 0;
  const id = task && w.parts ? w.parts[task] : '';
  const def = id && WRITING_PARTS[task][id];
  return def ? Object.assign({ id, task }, def) : null;
}

/** Chấm bài luyện từng phần: nhận xét theo tiêu chí của phần đó, không cho band IELTS. */
function gradeWritingPart_(r, skill, part, task, content, cfg) {
  // Task 1 nhiều biểu đồ (mỗi biểu đồ 1 phần "[WRITING TASK 1 – CHART n]"): độ dài hợp lý nhân theo số biểu đồ
  const charts = (content.parts.map(x => x.text || '').join('\n').match(/^\[WRITING TASK\s*1\b[^\]]*\]$/gim) || []).length;
  if (charts > 1) part = Object.assign({}, part, { words: part.words.map(x => x * charts), label: part.label + ' (' + charts + ' biểu đồ, mỗi biểu đồ 1 phần)' });
  const words = countWords_(content.parts.map(x => x.text || '').join(' '));
  const prompt = [
    'You are an experienced IELTS Writing teacher. The student was asked to write ONLY this part of an IELTS ' + skill + ' answer: "' + part.label + '".',
    'Do NOT give an IELTS band and do NOT penalise the response for not being a full essay. Judge it only as a ' + part.label + '.',
    'A suitable length for this part is about ' + part.words[0] + '–' + part.words[1] + ' words' + (words ? '; the student wrote ' + words + ' words.' : ' (count the words of the handwritten text yourself).'),
    'Check each of these criteria and mark it "Đạt", "Gần đạt" or "Chưa đạt" with a short, specific comment quoting the student where useful:',
    part.checks.map((c, i) => (i + 1) + '. ' + c).join('\n'),
    'Also list the most important grammar/vocabulary errors in the student text (at most 10).',
    'verdict: "Đạt" if all criteria are Đạt or at most one is Gần đạt; "Chưa đạt" if any criterion is Chưa đạt or the text is far off the task; otherwise "Gần đạt".',
    'model_answer_paragraph: rewrite the student\'s ' + part.label + ' into a good version at about band 6.5–7, keeping the student\'s ideas (English).',
    'Write all comments, strengths, explanations, improvements and summary in ' + cfg.lang + '. Keep "original", "correction" and "model_answer_paragraph" in English.',
    'Return JSON only, with this exact shape:',
    JSON.stringify({
      verdict: 'Đạt|Gần đạt|Chưa đạt',
      checks: part.checks.map(c => ({ criterion: c, result: 'Đạt|Gần đạt|Chưa đạt', comment: '...' })),
      strengths: ['...'],
      errors: [{ original: '...', correction: '...', type: 'Grammar|Vocabulary|Coherence|Task', explanation: '...' }],
      improvements: ['...'],
      model_answer_paragraph: '...',
      summary: '2-3 sentences overall feedback',
    }),
    '--- TASK / QUESTION ---',
  ].join('\n');
  const parts = [{ text: prompt }].concat(task.parts.length ? task.parts : [{ text: '(Không có đề bài — hãy suy luận đề từ bài làm.)' }])
    .concat([{ text: '--- STUDENT RESPONSE (' + part.label + ') ---' }]).concat(content.parts);
  AI_PROVIDER_ = 'gemini';
  let res = callGemini_(parts, cfg);
  if (/Việt/i.test(String(cfg.lang)) && !looksVietnamese_(res)) {
    try {
      const again = callGemini_([{ text: 'QUAN TRỌNG: viết toàn bộ "comment", "strengths", "explanation", "improvements" và "summary" bằng TIẾNG VIỆT.' }].concat(parts), cfg);
      if (looksVietnamese_(again)) res = again;
    } catch (e) { /* giữ bản đầu */ }
  }
  const verdict = /^(Đạt|Gần đạt|Chưa đạt)$/.test(String(res.verdict)) ? String(res.verdict) : 'Gần đạt';
  const checks = (res.checks || []).map(c => ({ criterion: String(c.criterion || ''), result: String(c.result || ''), comment: String(c.comment || '') }));
  const docUrl = writePartFeedbackDoc_(r, skill, part, Object.assign({}, res, { verdict, checks, word_count: words }), cfg);
  // Bài viết tay (ảnh/PDF) không đếm được số từ ở đây
  const lenNote = !words ? '' : words < part.words[0] ? ' (hơi ngắn)' : words > part.words[1] * 1.3 ? ' (hơi dài)' : '';
  return {
    score: verdict + (words ? ' · ' + words + ' từ' + lenNote : ''),
    band: '',
    summary: 'Luyện ' + part.label + ': ' + verdict + '. ' + checks.map(c => c.result + ' – ' + c.criterion).join('; ').slice(0, 600) +
      (res.summary ? '\n' + res.summary : ''),
    docUrl,
    status: aiProviderName_(AI_PROVIDER_) ? 'Đã chấm (AI · ' + aiProviderName_(AI_PROVIDER_) + ') — chờ duyệt' : 'Đã chấm (AI) — chờ duyệt',
    stamp: true,
  };
}

function writePartFeedbackDoc_(r, skill, part, res, cfg) {
  const title = '[' + r[S['Lớp']] + '] ' + r[S['Bài tập']] + ' - ' + r[S['Học sinh']];
  let doc;
  const m = String(r[S['File nhận xét']] || '').match(/\/d\/([\w-]+)/);
  if (m) { try { doc = DocumentApp.openById(m[1]); doc.getBody().clear(); } catch (e) { doc = null; } }
  if (!doc) {
    doc = DocumentApp.create(title);
    DriveApp.getFileById(doc.getId()).moveTo(feedbackFolder_(cfg));
  }
  const body = doc.getBody();
  body.appendParagraph(title).setHeading(DocumentApp.ParagraphHeading.TITLE);
  body.appendParagraph(skill + ' — luyện ' + part.label + ': ' + res.verdict + '   |   Số từ: ' + res.word_count +
    ' (nên khoảng ' + part.words[0] + '–' + part.words[1] + ')').setHeading(DocumentApp.ParagraphHeading.HEADING2);
  if (res.summary) body.appendParagraph(String(res.summary));
  const rows = [['Tiêu chí', 'Kết quả', 'Nhận xét']];
  res.checks.forEach(c => rows.push([c.criterion, c.result, c.comment]));
  if (rows.length > 1) styleDocTable_(body.appendTable(rows));
  if ((res.strengths || []).length) {
    body.appendParagraph('Điểm mạnh').setHeading(DocumentApp.ParagraphHeading.HEADING2);
    res.strengths.forEach(x => body.appendListItem(String(x)));
  }
  if ((res.errors || []).length) {
    body.appendParagraph('Lỗi cần sửa').setHeading(DocumentApp.ParagraphHeading.HEADING2);
    const er = [['Bài viết', 'Sửa thành', 'Giải thích']];
    res.errors.forEach(e => er.push([String(e.original || ''), String(e.correction || ''), (e.type ? '[' + e.type + '] ' : '') + String(e.explanation || '')]));
    styleDocTable_(body.appendTable(er));
  }
  if ((res.improvements || []).length) {
    body.appendParagraph('Cách cải thiện').setHeading(DocumentApp.ParagraphHeading.HEADING2);
    res.improvements.forEach(x => body.appendListItem(String(x)));
  }
  if (res.model_answer_paragraph) {
    body.appendParagraph('Bài mẫu tham khảo (' + part.label + ')').setHeading(DocumentApp.ParagraphHeading.HEADING2);
    body.appendParagraph(String(res.model_answer_paragraph)).setItalic(true);
  }
  body.appendParagraph('Nhận xét được hỗ trợ bởi AI và đã được giáo viên xem lại.').setItalic(true).setFontSize(9);
  doc.saveAndClose();
  return doc.getUrl();
}

// ---- Bài "Viết câu" (lớp 3.5–4.5): mỗi yêu cầu đánh số viết 1 câu --------------------------------
/** 5 phần của 1 câu, mỗi phần 0,2 điểm. trend = rubric TATA; compare / join là bản đổi cho hợp dạng câu (thầy duyệt 28/12). */
const SENTENCE_PARTS_ = {
  trend: ['Chủ ngữ', 'Động từ', 'Giới từ, mạo từ', 'Số liệu', 'Thời gian'],
  compare: ['Chủ ngữ 1', 'Động từ be', 'Trạng từ + so sánh', 'than + Chủ ngữ 2', 'Thời gian'],
  join: ['Mệnh đề 1', 'Từ nối', 'Mệnh đề 2', 'Dấu câu', 'Ngữ pháp, chính tả'],
};
const SENTENCE_GUIDE_ = {
  trend: 'trend = a sentence describing a change over time. Parts in order: (1) Subject: names WHAT is measured, not just the country or item ("The number of cars produced in A", not "A"); (2) Verb: right verb or noun of change, tense, agreement, adverb/adjective form, and the direction and size of the change match the chart; (3) Prepositions and articles (from…to, by, in, at, a/an/the); (4) Data: figures and units match the chart; (5) Time. Accepted structures: "Subject + V + adv" and "There was a/an + adj + N + in + subject".',
  compare: 'compare = a sentence comparing data. Parts in order: (1) First subject, naming the data ("The number of…", "The figure for…"); (2) Verb "be": present, right tense and agreement; (3) Adverb of degree + comparative/superlative form (significantly/slightly higher, lower, the highest), and it must be TRUE according to the chart; (4) "than" + second subject comparable with the first ("than that of…"); for superlatives this part is the group compared; (5) Time.',
  join: 'join = one compound or complex sentence. Parts in order: (1) First clause complete (subject + verb) and keeps the given idea; (2) Conjunction fits the logical relation (for, and, nor, but, or, yet, so, because, although, when, if…); (3) Second clause complete and makes sense; (4) Punctuation (comma before a coordinating conjunction, comma after a fronted subordinate clause, full stop, no comma splice); (5) Grammar and spelling.',
};

/** Đoạn văn của file (có cả đoạn trống, tách xuống dòng mềm). */
function docLines_(doc) {
  const src = doc.lines || (doc.paras || []).map(t => ({ t, list: false }));
  return src.reduce((acc, l) => acc.concat(String(l.t || '').split(/[\r\n\u000b]+/).map((t, k) => ({ t: t.trim(), list: !!l.list && k === 0 }))), []);
}
const SENT_DOTS_ = /(?:[._…‥]\s?){4,}|…{2,}|_{2,}/;
/** Bỏ dòng chấm "………", gạch dưới, mũi tên đầu dòng. */
function sentClean_(s) {
  return String(s || '').normalize('NFC').replace(new RegExp(SENT_DOTS_.source, 'g'), ' ').replace(/^[\s→⇒➔➜>=•●▪*]+/, '').replace(/\s+/g, ' ').trim();
}
/** "1. From 2018…" -> { n: 1, rest: 'From 2018…' }; không nhận "7.45", "10–17". */
function sentNum_(s) {
  const m = String(s || '').trim().match(/^(?:(?:câu|question|sentence)\s*)?(\d{1,2})\s*[.):](?!\d)\s*(.*)$/i);
  return m ? { n: Number(m[1]), rest: m[2] } : null;
}
function sentKey_(s) {
  const n = sentNum_(sentClean_(s));
  return sentClean_(n ? n.rest : s).toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s*[.,:;?!]+$/, '').trim();
}

/** Phần của 1 Task trong file: từ dòng "(WRITING) TASK n" tới Task kia; file không có tiêu đề Task nào -> cả file. */
function sentenceRegion_(lines, task, scoreOf) {
  const head = n => new RegExp('^(?:IELTS\\s+)?(?:WRITING\\s*[–—:-]?\\s*)?TASK\\s*' + n + '\\b', 'i');
  const starts = lines.map((l, i) => (head(task).test(l.t) ? i : -1)).filter(i => i >= 0);
  const other = lines.findIndex(l => head(3 - task).test(l.t));
  if (!starts.length) return other >= 0 ? null : { lines, whole: true };
  // Trang bìa có thể cũng ghi "WRITING TASK 1": lấy phần có nhiều yêu cầu nhất
  let best = null;
  starts.forEach(i => {
    let e = lines.findIndex((l, k) => k > i && head(3 - task).test(l.t));
    if (e < 0) e = lines.length;
    const part = lines.slice(i, e), score = scoreOf(part);
    if (!best || score > best.score) best = { lines: part, whole: false, score };
  });
  return best;
}

/** Các yêu cầu đánh số trong đề: [{ label, num, prompt, key, fill }]. fill: câu cho sẵn một phần, HS điền tiếp. */
function sentenceItems_(lines) {
  const stop = lines.findIndex(l => /^(ĐÁP ÁN|ANSWER KEY|TÓM TẮT BÀI HỌC|SAMPLE ANSWERS?)\b/i.test(l.t));
  const L = stop >= 0 ? lines.slice(0, stop) : lines;
  const isPart = t => /^(PART|PHẦN|SECTION|EXERCISE|BÀI TẬP|BÀI)\s*\d/i.test(t);
  const isEx = t => /^(ví dụ|example|e\.g|mẫu)/i.test(sentClean_(sentNum_(t) ? sentNum_(t).rest : t));
  const cands = [];
  L.forEach((l, i) => {
    const num = sentNum_(sentClean_(l.t)) || sentNum_(l.t);
    if (!l.t || isPart(l.t) || isEx(l.t) || !(num || l.list)) return;
    const c = { i, num: num ? num.n : 0, dots: SENT_DOTS_.test(l.t), gap: false, more: [] };
    c.fill = c.dots && !!sentKey_(l.t);
    const more = [];
    for (let k = i + 1; k < L.length && more.length <= 3; k++) {
      const x = L[k];
      if (!x.t) { c.gap = true; break; }
      if (!sentClean_(x.t)) { c.dots = true; break; }
      if (sentNum_(x.t) || x.list || isPart(x.t)) break;
      more.push(x.t);
    }
    if (!c.fill && (c.dots || c.gap) && more.length <= 3) c.more = more;
    cands.push(c);
  });
  let kept = cands;
  const dots = cands.filter(c => c.dots), gaps = cands.filter(c => c.gap);
  if (dots.length) kept = dots;
  else if (gaps.length >= 2 && gaps.length * 2 >= cands.length) kept = gaps;
  let group = 1, last = 0, prev = -1;
  const items = kept.map(c => {
    const cut = prev >= 0 && L.slice(prev + 1, c.i).some(l => isPart(l.t));
    if (cut || (c.num && c.num <= last)) { group++; last = 0; }
    const num = c.num || last + 1;
    last = num; prev = c.i;
    const t = L[c.i].t, n = sentNum_(sentClean_(t));
    const shown = c.fill ? t.replace(new RegExp(SENT_DOTS_.source, 'g'), '____').replace(/^\s*\d{1,2}\s*[.):]\s*/, '') : sentClean_(n ? n.rest : t);
    return { group, num, prompt: [shown].concat(c.more.map(sentClean_)).join(' ').trim().slice(0, 500), key: sentKey_(t),
      fill: c.fill, pre: c.fill ? sentKey_(t.split(SENT_DOTS_)[0]) : '' };
  });
  return items.slice(0, 40).map(x => ({ label: group > 1 ? x.group + '.' + x.num : 'Câu ' + x.num, num: x.num, prompt: x.prompt, key: x.key, fill: x.fill, pre: x.pre }));
}

/** Đọc đề "Viết câu" của 1 Task: yêu cầu, các dòng có sẵn trong đề (để tách phần HS viết thêm), đề cho AI. */
function sentenceTask_(lines, task) {
  const reg = sentenceRegion_(lines, task, part => sentenceItems_(part).length);
  if (!reg) return null;
  const items = sentenceItems_(reg.lines);
  if (!items.length) return null;
  const keys = [];
  reg.lines.forEach(l => { const k = sentKey_(l.t); if (k && keys.indexOf(k) < 0) keys.push(k); });
  return { items, keys, whole: reg.whole, text: reg.lines.map(l => l.t).filter(sentClean_).join('\n').slice(0, 6000) };
}

function sentencesOf_(cw, task) {
  const s = ((cwData_(cw).writing || {}).sentences || {})[task];
  return s && s.items && s.items.length ? s : null;
}

/** So file của HS với đề -> câu HS viết cho từng yêu cầu. extra: phần không biết thuộc câu nào (AI tự ghép). */
function sentenceAnswers_(sent, lines, task) {
  const items = sent.items, known = {};
  sent.keys.forEach(k => { known[k] = true; });
  const hits = part => part.filter(l => { const k = sentKey_(l.t); return k && known[k]; }).length;
  const reg = sentenceRegion_(lines, task, hits) || { lines };
  const L = reg.lines.filter(l => l.t);
  const exact = items.map(it => it.key && L.some(l => sentKey_(l.t) === it.key));
  const starts = (k, p) => p.length >= 3 && k.length > p.length && k.indexOf(p) === 0 && /[^\p{L}\p{N}]/u.test(k.charAt(p.length));
  // Từ vị trí hiện tại đi tới trước, rồi mới quay lại đầu (đề có 2 yêu cầu giống nhau)
  const find = (cur, ok) => {
    for (let k = 1; k <= items.length; k++) { const i = (cur + k + items.length) % items.length; if (ok(items[i], i)) return i; }
    return -1;
  };
  const words = s => String(s).split(/[^\p{L}\p{N}]+/u).filter(String);
  const near = (a, b) => { const x = words(a), y = words(b); return x.length > 2 && x.filter(w => y.indexOf(w) >= 0).length / Math.max(x.length, y.length) >= 0.75; };
  const ans = items.map(() => []), extra = [], used = {};
  let cur = -1;
  L.forEach(l => {
    const key = sentKey_(l.t), clean = sentClean_(l.t), num = sentNum_(clean);
    if (!key) {
      if (num) { const i = find(cur, it => !it.key && it.num === num.n); if (i >= 0) cur = i; }
      return;
    }
    let i = find(cur, it => it.key === key);
    if (i >= 0) { cur = i; used[i] = true; return; }
    if (known[key]) return; // dòng có sẵn trong đề
    // HS viết tiếp ngay trên dòng yêu cầu, hoặc điền vào chỗ trống
    const len = it => (it.fill ? it.pre : it.key).length;
    const can = items.map((it, k) => ({ it, k })).filter(x => !exact[x.k] && !used[x.k] && (x.it.fill ? starts(key, x.it.pre) : x.it.key && starts(key, x.it.key))).sort((a, b) => len(b.it) - len(a.it) || a.k - b.k)[0];
    if (can) {
      cur = can.k; used[cur] = true;
      const body = num ? num.rest : clean;
      ans[cur].push(can.it.fill ? body : body.slice(can.it.key.length).replace(/^[\s.,:;?!→>=–-]+/, ''));
      return;
    }
    if (num) {
      i = find(cur, it => !it.key && it.num === num.n);
      if (i >= 0) { cur = i; ans[i].push(num.rest); return; }
    }
    // HS sửa nhầm dòng đề, hoặc viết đè lên yêu cầu: AI tự xem đây có phải bài làm không
    i = find(cur, (it, k) => it.key && !exact[k] && !used[k] && near(it.key, key));
    if (i >= 0) { cur = i; used[i] = true; }
    if (cur >= 0) ans[cur].push(num ? num.rest : clean); else extra.push(clean);
  });
  const answers = ans.map(a => a.join(' ').trim());
  return { isTemplate: hits(reg.lines) >= Math.max(1, sent.keys.length * 0.3), answers, extra: extra.join('\n').trim(),
    text: items.map((it, k) => (answers[k] ? it.label + ': ' + answers[k] : '')).concat(extra).filter(String).join('\n') };
}

/** Chấm bài "Viết câu": AI xét từng phần của câu đúng/sai, điểm do hệ thống cộng (mỗi phần 0,2). Không cho band. */
function gradeSentences_(r, skill, part, task, content, cfg, sent) {
  if (!sent) return { status: 'Lỗi — cần kiểm tra tay: bài "Viết câu" không có danh sách yêu cầu (giao lại bài)', stamp: true, noAI: true };
  const items = sent.items, got = content.sentences;
  const media = got ? [] : content.parts.filter(p => p.inline_data);
  const loose = got ? got.extra : content.parts.map(p => p.text || '').join('\n').trim();
  const kinds = part.sentences === 'mixed' ? ['trend', 'compare'] : [part.sentences];
  const prompt = [
    'You are an experienced, encouraging IELTS teacher marking SENTENCE-WRITING practice of a beginner class (band 3.5–4.5).',
    'Each numbered item asks for ONE complete English sentence' + (skill === 'Writing Task 1' ? ' about the chart/table' : '') + '. It is not an essay: never give an IELTS band.',
    'Mark every sentence on exactly 5 parts, each simply right (true) or wrong (false):',
    kinds.map(k => '- ' + SENTENCE_GUIDE_[k]).join('\n'),
    kinds.length > 1 ? 'Set "kind" of each item to "trend" or "compare" according to what the item asks for.' : 'Set "kind" to "' + kinds[0] + '" for every item.',
    'Rules: one mistake is counted in ONE part only (the best fitting one). If a part is not needed for the item (no figures or time requested or shown, a sentence completed from a given beginning), mark it true. A spelling slip counts in the part where the word is.',
    skill === 'Writing Task 1' ? 'Check every figure and direction against the chart/table; accept reasonable readings of a chart without exact labels. If no chart or table is given, do not judge figures as wrong.' : '',
    'Accept any correct sentence, not only the structure you would choose. Do not mark correct English as wrong. If the student only repeats the instruction, treat the item as blank ("answer": "").',
    'For each item: "answer" = the student sentence copied exactly (including mistakes); "note" of each wrong part = very short explanation in ' + cfg.lang + '; "corrected" = the student sentence with minimal corrections ("" if it is already correct or blank); "sample" = one simple, fully correct model sentence for this item, using the basic structure taught at this level.',
    'Write "note", "summary", "strengths" and "improvements" in ' + cfg.lang + ' (simple words, no English grammar jargon without a gloss).',
    'Return JSON only, with this exact shape and one entry per item, in order, "i" from 1 to ' + items.length + ':',
    JSON.stringify({ sentences: [{ i: 1, kind: kinds.join('|'), answer: '...', parts: [true, false, true, true, true], notes: ['', '...', '', '', ''], corrected: '...', sample: '...' }],
      summary: '2-3 sentences', strengths: ['...'], improvements: ['the 1-3 most repeated mistakes and how to fix them'] }),
    '--- EXERCISE SHEET (with chart/table) ---',
  ].filter(String).join('\n');
  const list = items.map((it, k) => 'ITEM ' + (k + 1) + ' (' + it.label + '): ' + (it.prompt || '(see the exercise sheet)') + '\nSTUDENT: ' + ((got && got.answers[k]) || '(blank)')).join('\n');
  const parts = [{ text: prompt }].concat(task.parts)
    .concat([{ text: '--- ITEMS AND STUDENT SENTENCES ---\n' + list + (loose ? '\n--- STUDENT TEXT NOT YET MATCHED TO AN ITEM (match it by number or meaning) ---\n' + loose : '') +
      (media.length ? '\n--- THE STUDENT ANSWERS ARE IN THE ATTACHED IMAGE/PDF ---' : '') }]).concat(media);
  AI_PROVIDER_ = 'gemini';
  const res = callGemini_(parts, cfg);
  const byI = {};
  ((res && res.sentences) || []).forEach(x => { if (x && x.i) byI[Number(x.i)] = x; });
  const rows = items.map((it, k) => {
    const x = byI[k + 1], mine = (got && got.answers[k]) || '';
    const blankSure = got && !mine && !loose;
    if (!x || (!blankSure && (!Array.isArray(x.parts) || x.parts.length !== 5))) throw new AiEmptyError('AI chưa chấm đủ các câu (' + it.label + '), sẽ thử lại lần sau');
    const kind = kinds.indexOf(x.kind) >= 0 ? x.kind : kinds[0];
    const answer = blankSure ? '' : mine || String(x.answer || '').trim();
    const blank = !answer || (!String(x.answer || '').trim() && !(x.parts || []).some(v => v === true));
    const ok = blank ? [false, false, false, false, false] : x.parts.map(v => v === true || v === 'true');
    return { label: it.label, prompt: it.prompt, kind, answer: blank ? '' : answer, ok, points: ok.filter(Boolean).length,
      notes: ok.map((v, j) => (v || blank ? '' : String((x.notes || [])[j] || ''))), corrected: String(x.corrected || ''), sample: String(x.sample || '') };
  });
  // Cộng theo số phần (nguyên) rồi mới chia để không lệch số lẻ
  const total = rows.reduce((n, x) => n + x.points, 0) / 5;
  const score = total + '/' + rows.length + ' điểm';
  const blanks = rows.filter(x => !x.answer).map(x => x.label);
  const docUrl = writeSentenceDoc_(r, part, { rows, score, summary: res.summary, strengths: res.strengths || [], improvements: res.improvements || [] }, cfg);
  return {
    score, band: '',
    summary: part.label + ': ' + score + ' (' + rows.filter(x => x.points === 5).length + '/' + rows.length + ' câu đúng hoàn toàn' +
      (blanks.length ? '; chưa viết: ' + blanks.join(', ') : '') + ').' + (res.summary ? '\n' + res.summary : ''),
    docUrl,
    status: aiProviderName_(AI_PROVIDER_) ? 'Đã chấm (AI · ' + aiProviderName_(AI_PROVIDER_) + ') — chờ duyệt' : 'Đã chấm (AI) — chờ duyệt',
    stamp: true,
  };
}

function writeSentenceDoc_(r, part, res, cfg) {
  const title = '[' + r[S['Lớp']] + '] ' + r[S['Bài tập']] + ' - ' + r[S['Học sinh']];
  let doc;
  const id = feedbackDocId_(r);
  if (id) { try { doc = DocumentApp.openById(id); doc.getBody().clear(); } catch (e) { doc = null; } }
  if (!doc) {
    doc = DocumentApp.create(title);
    DriveApp.getFileById(doc.getId()).moveTo(feedbackFolder_(cfg));
  }
  const body = doc.getBody(), H = DocumentApp.ParagraphHeading;
  // Đoạn mới thừa hưởng kiểu chữ của đoạn trước: luôn đặt lại đậm / nghiêng
  const para = (text, bold, italic) => body.appendParagraph(text).setHeading(H.NORMAL).setBold(!!bold).setItalic(!!italic);
  const head = (text, h) => body.appendParagraph(text).setBold(false).setItalic(false).setHeading(h);
  const item = text => body.appendListItem(text).setBold(false).setItalic(false);
  head(title, H.TITLE);
  head(part.label + ': ' + res.score, H.HEADING2);
  if (res.summary) para(String(res.summary));
  para('Mỗi câu 1 điểm, gồm 5 phần, mỗi phần 0.2 điểm.');
  Object.keys(SENTENCE_PARTS_).forEach(kind => {
    const rows = res.rows.filter(x => x.kind === kind);
    if (!rows.length) return;
    styleDocTable_(body.appendTable([['Câu'].concat(SENTENCE_PARTS_[kind], ['Điểm'])].concat(rows.map(x =>
      [x.label].concat(x.ok.map(v => (v ? '✓' : '✗')), [String(x.points / 5)])))));
    para('');
  });
  res.rows.forEach(x => {
    head(x.label + ' (' + x.points / 5 + ' điểm)' + (x.prompt ? ': ' + x.prompt : ''), H.HEADING3);
    para('Em viết: ' + (x.answer || '(chưa viết)'));
    x.ok.forEach((v, j) => { if (!v && x.answer) item(SENTENCE_PARTS_[x.kind][j] + ': ' + (x.notes[j] || 'chưa đúng')); });
    if (x.answer && x.points < 5 && x.corrected) para('Sửa lại: ' + x.corrected, true);
    if (x.sample) para('Câu mẫu: ' + x.sample, false, true);
  });
  [['Điểm mạnh', res.strengths], ['Cần luyện thêm', res.improvements]].forEach(([h, list]) => {
    if (!list.length) return;
    head(h, H.HEADING2);
    list.forEach(x => item(String(x)));
  });
  body.appendParagraph('Nhận xét được hỗ trợ bởi AI và đã được giáo viên xem lại.').setHeading(H.NORMAL).setBold(false).setItalic(true).setFontSize(9);
  doc.saveAndClose();
  return doc.getUrl();
}

function writingTaskType_(skill) {
  if (skill === 'Writing Task 1') return 'task1_academic';
  if (skill === 'Writing Task 2') return 'task2';
  return '';
}

/** Nhận cả dạng gộp "Static; Pros & Cons" (bài có cả Task 1 và Task 2): lấy nhãn hợp với Task. */
function writingTypeId_(taskType, label) {
  const map = WRITING_TYPES[taskType] || {};
  const ids = Object.keys(map).map(k => map[k]);
  const parts = String(label || '').split(';').map(x => x.trim()).filter(String);
  for (let i = 0; i < parts.length; i++) {
    if (map[parts[i]]) return map[parts[i]];
    if (ids.indexOf(parts[i]) >= 0) return parts[i];
  }
  return '';
}

function writingTypeLabel_(taskType, id) {
  const map = WRITING_TYPES[taskType] || {};
  return Object.keys(map).filter(k => map[k] === id)[0] || '';
}

/** Đoán dạng bài từ đề (giáo viên sửa lại ở cột "Dạng bài Writing" nếu cần). */
function detectWritingType_(taskType, prompt) {
  const t = String(prompt || '').toLowerCase();
  if (taskType === 'task1_academic') {
    if (/process|stages?|how .* (is|are) (made|produced|manufactured)|life ?cycle/.test(t)) return 'process';
    if (/\bmaps?\b|\bplans?\b|layout|floor plan/.test(t)) return 'map';
    if (/(chart|graph|table|diagram)s?\b.*\band\b.*\b(chart|graph|table|diagram)s?\b/.test(t)) return 'mixed';
    if (/(19|20)\d\d\D+(19|20)\d\d|over (a|the) period|changes?\b|trend/.test(t)) return 'dynamic';
    return 'static';
  }
  if (/discuss both|both (these )?views|both sides/.test(t)) return 'discussion';
  if (/advantages?.*disadvantages?|benefits?.*drawbacks?|outweigh/.test(t)) return 'pros_cons';
  if (/agree or disagree|to what extent|do you agree/.test(t)) return 'agree_disagree';
  if (/(causes?|reasons?|problems?|effects?|why)\b.*\b(solutions?|solve|measures|tackle|done|address)/.test(t)) return 'res';
  if ((t.match(/\?/g) || []).length >= 2) return 'two_part';
  return 'agree_disagree';
}

/** Đọc điểm đã chấm trên web Writing về sheet "Nộp bài". */
/**
 * Web Writing vừa gửi điểm: lấy điểm về ngay (không đợi lượt chạy mỗi giờ).
 * Hệ thống đang bận (lượt chạy khác giữ khoá) thì hẹn lấy lại sau 1 phút.
 */
function writingScoresNow_() {
  const lock = LockService.getScriptLock();
  if (lock.tryLock(5000)) {
    try { return { message: syncWritingScores_() || 'Không có điểm mới.' }; }
    finally { lock.releaseLock(); }
  }
  scheduleWritingSync_();
  return { message: 'Hệ thống đang bận — sẽ lấy điểm sau khoảng 1 phút.', scheduled: true };
}

function scheduleWritingSync_() {
  try {
    if (ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'writingSyncJob')) return;
    ScriptApp.newTrigger('writingSyncJob').timeBased().after(60 * 1000).create();
  } catch (e) { /* lượt chạy mỗi giờ vẫn lấy điểm */ }
}

/** Lượt lấy điểm Writing được hẹn khi hệ thống đang bận. */
function writingSyncJob() { return trackRun_(writingSyncJob_, 'writingSyncJob'); }
function writingSyncJob_() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'writingSyncJob').forEach(t => ScriptApp.deleteTrigger(t));
  try {
    withLock_(() => { const w = syncWritingScores_(); if (w) log_('Lấy điểm Writing', w); });
  } catch (e) { scheduleWritingSync_(); }
}

/**
 * Cho web chấm Writing biết mỗi bài thuộc lớp nào, bài tập nào trên Classroom (mục "Lớp học" ở hàng chờ
 * chấm). Chỉ gửi khi danh sách thay đổi (so dấu vân tay với lần gửi trước).
 */
function tagWritingEssays_() {
  const conn = writingConn_();
  if (!conn) return '';
  const seen = {};
  const items = [];
  subHistory_().forEach(r => {
    const id = (String(r[S['File nhận xét']] || '').match(/score\/([\w-]+)/) || [])[1];
    if (!id || seen[id]) return;
    seen[id] = true;
    items.push({
      essayId: id,
      classLabel: String(r[S['Lớp']] || '').slice(0, 200),
      assignment: String(r[S['Bài tập']] || '').slice(0, 300),
      courseworkId: String(r[S['CourseWork ID']] || '').slice(0, 64),
    });
  });
  if (!items.length) return '';
  const sig = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(items)));
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('WRITING_TAG_SIG') === sig) return '';
  let added = 0, updated = 0;
  for (let k = 0; k < items.length; k += 1000) {
    const d = callWritingApi_(conn, 'portal.essays.tag', { items: items.slice(k, k + 1000) });
    added += d.added || 0; updated += d.updated || 0;
  }
  props.setProperty('WRITING_TAG_SIG', sig);
  return added || updated ? 'Web Writing: gắn lớp/bài tập cho ' + (added + updated) + ' bài' : '';
}

/**
 * Trạng thái bài Writing đang chờ trên web, theo bước của AI (web Writing bản mới có e.ai):
 * AI chấm xong bản nháp thì chỉ còn chờ thầy duyệt ở trang Chấm Writing (hoặc tự gửi sau 12 giờ).
 * Giữ đầu "Đã gửi lên web" (pGradeKind_, syncWritingScores_ dò theo đó) và tránh cụm "chờ duyệt" (là bài Speaking).
 */
function webWaitStatus_(e) {
  if (e.status === 'in_review') return 'Đã gửi lên web — thầy đang chấm';
  if (e.ai === 'done') return 'Đã gửi lên web — AI đã chấm, chờ thầy xem ở Chấm Writing';
  if (e.ai === 'running') return 'Đã gửi lên web — AI đang chấm';
  if (e.ai === 'failed') return 'Đã gửi lên web — AI lỗi, hệ thống sẽ thử lại';
  return 'Đã gửi lên web — chờ chấm';
}

/** Nút "Chấm ngay" 1 bài tập: nhờ web Writing cho Gemini chấm lại ngay các bài Writing của bài tập đó bị lỗi. */
function retryWebAi_(cwId) {
  const conn = writingConn_();
  if (!conn) return '';
  const ids = readTable_(SH.SUB, SUB_HEADERS).rows
    .filter(r => String(r[S['CourseWork ID']]) === cwId && /^Đã gửi lên web/.test(String(r[S['Trạng thái chấm']])))
    .map(r => (String(r[S['File nhận xét']] || '').match(/score\/([\w-]+)/) || [])[1]).filter(Boolean);
  if (!ids.length) return '';
  try {
    const q = callWritingApi_(conn, 'portal.ai.retry', { ids: ids.slice(0, 300) }).queued || 0;
    return q ? 'Nhờ AI chấm lại ' + q + ' bài Writing bị lỗi.' : '';
  } catch (e) { return ''; } // web Writing bản cũ chưa có thao tác này
}

function syncWritingScores_() {
  const conn = writingConn_();
  if (!conn) return '';
  const t = readTable_(SH.SUB, SUB_HEADERS);
  const pending = [];
  t.rows.forEach((r, i) => {
    const gs = String(r[S['Trạng thái chấm']]);
    // Bài đã gỡ khỏi hàng chờ vẫn theo dõi: thầy đưa lại vào hàng chờ thì dòng trở về "chờ chấm"
    if (gs.indexOf('Đã gửi lên web') === 0 || gs.indexOf('email chưa gửi') >= 0 || gs.indexOf('Bỏ qua: đã gỡ khỏi hàng chờ web Writing') === 0) pending.push(i);
  });
  if (!pending.length) return '';
  const essays = {}, scores = {}, sentAt = {};
  // Hỏi web Writing đúng các bài đang chờ (nhanh); web chưa có thao tác này thì đọc cả Sheet dữ liệu như cũ
  const ids = pending.map(i => (String(t.rows[i][S['File nhận xét']] || '').match(/score\/([\w-]+)/) || [])[1]).filter(Boolean);
  let viaApi = false;
  try {
    for (let k = 0; k < ids.length; k += 300) {
      const data = callWritingApi_(conn, 'portal.essays.status', { ids: ids.slice(k, k + 300) });
      (data.essays || []).forEach(e => {
        essays[e.id] = { id: e.id, status: e.status, task_type: e.taskType, withdrawn_at: e.withdrawn ? 'yes' : '', ai: e.ai || '' };
        if (e.score) scores[e.id] = { criterion_1: e.score.c1, criterion_2: e.score.c2, criterion_3: e.score.c3, criterion_4: e.score.c4, overall: e.score.overall, general_comment: e.score.comment };
        if (e.sentAt) sentAt[e.id] = e.sentAt;
      });
    }
    viaApi = true;
  } catch (e) { /* đọc Sheet dữ liệu */ }
  if (!viaApi) {
    if (!conn.sheetId) return '';
    let db;
    try { db = SpreadsheetApp.openById(conn.sheetId); }
    catch (e) { log_('Lỗi đọc web Writing', e.message); return 'Không mở được Sheet dữ liệu web Writing'; }
    readDbTab_(db, 'Essays').forEach(e => { essays[e.id] = e; });
    readDbTab_(db, 'Scores').forEach(s => { scores[s.essay_id] = s; });
    readDbTab_(db, 'EmailEvents').forEach(ev => {
      if ((ev.type === 'result' || ev.type === 'result_resent') && ev.status === 'sent') sentAt[ev.essay_id] = ev.created_at;
    });
  }

  let n = 0;
  pending.forEach(i => {
    const r = t.rows[i];
    const m = String(r[S['File nhận xét']] || '').match(/score\/([\w-]+)/);
    const e = m && essays[m[1]];
    if (!e) return;
    const id = m[1];
    if (e.withdrawn_at && e.status !== 'scored') {
      const st = 'Bỏ qua: đã gỡ khỏi hàng chờ web Writing (không chấm)';
      if (r[S['Trạng thái chấm']] !== st) t.sh.getRange(i + 2, S['Trạng thái chấm'] + 1).setValue(st);
      return;
    }
    if (e.status !== 'scored' || !scores[id]) {
      const st = webWaitStatus_(e);
      if (r[S['Trạng thái chấm']] !== st) t.sh.getRange(i + 2, S['Trạng thái chấm'] + 1).setValue(st);
      return;
    }
    const s = scores[id];
    const sent = sentAt[id];
    r[S['Điểm']] = (e.task_type === 'task1_academic' ? 'TA ' : 'TR ') + s.criterion_1 + ' · CC ' + s.criterion_2 +
      ' · LR ' + s.criterion_3 + ' · GRA ' + s.criterion_4;
    r[S['Band']] = isNaN(Number(s.overall)) ? s.overall : Number(s.overall);
    r[S['Nhận xét tóm tắt']] = String(s.general_comment || '').slice(0, 1500);
    r[S['Trạng thái chấm']] = sent ? 'Đã chấm trên web — web đã gửi email' : 'Đã chấm trên web — email chưa gửi';
    t.sh.getRange(i + 2, S['Điểm'] + 1, 1, 5).setValues([r.slice(S['Điểm'], S['Trạng thái chấm'] + 1)]);
    if (sent && !r[S['Đã gửi lúc']]) t.sh.getRange(i + 2, S['Đã gửi lúc'] + 1).setValue(new Date(sent));
    n++;
  });
  return n ? 'Cập nhật ' + n + ' điểm Writing từ web.' : '';
}

function readDbTab_(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  const v = sh.getDataRange().getDisplayValues();
  const h = v[0];
  return v.slice(1).map(row => { const o = {}; h.forEach((k, i) => { o[k] = row[i]; }); return o; });
}

// ---------------------------------------------------------------------------
// GIAO BÀI TỰ ĐỘNG TỪ THƯ MỤC DRIVE
//  Mỗi dòng sheet "Giao bài" = 1 bài tập. Thư mục Drive chứa:
//   - Đề Reading/Listening (Word hoặc Google Docs; nên kèm bản PDF cho HS), file nghe mp3
//   - Teacher's Book (tên có "Teacher" hoặc "ĐÁP ÁN"): có "BẢNG ĐÁP ÁN" — KHÔNG bao giờ đăng cho HS
//   - Đề Writing (Word, có dòng "TASK 1 – Answer"/"TASK 2 – Answer"), đề Speaking
//  Hệ thống: đọc đề -> tạo Google Form điền đáp án -> lưu đáp án -> đăng bài lên Classroom.
// ---------------------------------------------------------------------------
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const SKILL_NAMES = { R: 'Reading', L: 'Listening', W: 'Writing', S: 'Speaking' };

function menuCheckAssign() { runMenu_('Kiểm tra giao bài', () => processAssignRows_(true)); }
function menuAssign() {
  const ui = SpreadsheetApp.getUi();
  const ok = ui.alert('Tạo & giao bài',
    'Tạo Google Form và đăng bài lên Classroom cho các dòng CHƯA GIAO trong sheet "Giao bài"?', ui.ButtonSet.OK_CANCEL);
  if (ok !== ui.Button.OK) return;
  runMenu_('Giao bài', () => processAssignRows_(false));
}

function initAssignSheet_() {
  const sh = initTable_(SH.ASSIGN, ASSIGN_HEADERS);
  ensureHeaders_(SH.ASSIGN, ASSIGN_HEADERS);
  const n = Math.min(300, sh.getMaxRows() - 1);
  const list = vals => SpreadsheetApp.newDataValidation().requireValueInList(vals, true).build();
  const classNames = readTable_(SH.COURSES, COURSE_HEADERS).rows.filter(r => r[0] === true).map(r => String(r[1])).filter(String);
  if (classNames.length) sh.getRange(2, A['Lớp'] + 1, n, 1).setDataValidation(list(classNames));
  sh.getRange(2, A['Loại bài'] + 1, n, 1).setDataValidation(list(Object.keys(ASSIGN_TYPES)));
  sh.getRange(2, A['Hạn nộp'] + 1, n, 1).setNumberFormat('dd/MM/yyyy HH:mm');
  const pub = sh.getRange(2, A['Đăng ngay'] + 1, n, 1);
  if (!pub.getDataValidation()) pub.insertCheckboxes();
  const once = sh.getRange(2, A['Audio nghe 1 lần'] + 1, n, 1);
  if (!once.getDataValidation()) once.insertCheckboxes();
  sh.getRange(1, A['Audio nghe 1 lần'] + 1).setNote('Tick: không đính kèm file nghe trên Classroom. HS nghe trên web 1 lần (không dừng, không tua) rồi làm Form; nộp Form xong mới nghe lại được.');
  sh.setColumnWidth(A['Link thư mục Drive'] + 1, 260).setColumnWidth(A['Trạng thái'] + 1, 260).setColumnWidth(A['Chi tiết'] + 1, 420);
  sh.getRange(1, A['Buổi'] + 1).setNote('Tên buổi, VD: L19. Tiêu đề bài trên Classroom = Buổi + loại (VD "L19 RW").');
  sh.getRange(1, A['Link thư mục Drive'] + 1).setNote('Thư mục chứa đề Word/PDF, file nghe, Teacher\'s Book (đáp án). Tên file cần có chữ Reading / Listening / Writing / Speaking.');
  sh.getRange(1, A['Đăng ngay'] + 1).setNote('Tick: đăng ngay cho HS. Bỏ tick: tạo bản nháp trên Classroom để bạn xem lại rồi tự bấm Giao.');
  sh.getRange(1, A['Trạng thái'] + 1).setNote('Xoá ô này để giao lại dòng đó (VD sau khi sửa lỗi).');
  sh.getRange(1, A['Phần Writing'] + 1).setNote('Bài luyện từng phần (để trống = viết cả bài). VD: "Task 1: Introduction + Overview; Task 2: Body 1". ' +
    'Task 1: ' + Object.keys(WRITING_PARTS[1]).map(k => WRITING_PARTS[1][k].label).join(' / ') + '. Task 2: ' + Object.keys(WRITING_PARTS[2]).map(k => WRITING_PARTS[2][k].label).join(' / ') + '.');
  return sh;
}

function processAssignRows_(dryRun, onlyRow) {
  initAssignSheet_();
  const t = readTable_(SH.ASSIGN, ASSIGN_HEADERS);
  const courses = {};
  readTable_(SH.COURSES, COURSE_HEADERS).rows.forEach(r => { if (r[4]) courses[String(r[1]).trim()] = String(r[4]); });
  const out = [];
  t.rows.forEach((row, i) => {
    if (timeUp_()) return;
    if (onlyRow && i + 2 !== onlyRow) return; // web portal: chỉ xử lý dòng vừa thêm
    if (!row[A['Lớp']] && !row[A['Link thư mục Drive']]) return;
    if (/^Đã giao/.test(String(row[A['Trạng thái']] || ''))) return;
    const write = (status, detail, link, cwId) => t.sh.getRange(i + 2, A['Trạng thái'] + 1, 1, 4)
      .setValues([[status, link || '', String(detail || '').slice(0, 5000), cwId || '']]);
    const label = (row[A['Buổi']] || 'Dòng ' + (i + 2)) + ' – ' + row[A['Lớp']];
    try {
      const plan = buildAssignPlan_(row, courses);
      if (dryRun) {
        write('Kiểm tra OK — chưa giao', plan.summary);
        out.push('✔ ' + label + ': ' + plan.summary);
        return;
      }
      const res = createAssignment_(plan);
      write(plan.publish ? 'Đã giao' : 'Đã giao (bản nháp — vào Classroom bấm Giao)', plan.summary, res.link, res.courseWorkId);
      out.push('✔ ' + label + ': đã giao');
    } catch (e) {
      write('Lỗi: ' + e.message, '');
      out.push('✘ ' + label + ': ' + e.message);
      if (!(e instanceof PermanentError)) log_('Lỗi giao bài ' + label, e.stack || e.message);
    }
  });
  return out.length ? out.join('\n') : 'Không có dòng nào cần xử lý trong sheet "Giao bài".';
}

// ---- Lập kế hoạch: đọc thư mục, phân tích đề, kiểm tra đáp án (chưa tạo gì) --------
function buildAssignPlan_(row, courses) {
  const className = String(row[A['Lớp']] || '').trim();
  const courseId = courses[className];
  if (!courseId) throw new PermanentError('Không thấy lớp "' + className + '" trong sheet Lớp học');
  const session = String(row[A['Buổi']] || '').trim();
  if (!session) throw new PermanentError('Thiếu tên buổi (VD: L19)');
  const type = String(row[A['Loại bài']] || '').trim();
  const skills = ASSIGN_TYPES[type];
  if (!skills) throw new PermanentError('Chọn "Loại bài" trong danh sách');
  const folderId = driveIdFromUrl_(row[A['Link thư mục Drive']]);
  if (!folderId) throw new PermanentError('Thiếu link thư mục Drive');
  let folder;
  try { folder = DriveApp.getFolderById(folderId); } catch (e) { throw new PermanentError('Không mở được thư mục Drive (link sai hoặc không có quyền)'); }
  const due = row[A['Hạn nộp']] instanceof Date ? row[A['Hạn nộp']] : null;
  if (due && due.getTime() < Date.now()) throw new PermanentError('Hạn nộp đã qua');

  const files = [];
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (f.isTrashed()) continue;
    const name = String(f.getName()).normalize('NFC');
    if (/^_/.test(name)) continue; // file hệ thống tự tạo
    const mime = f.getMimeType();
    if (mime === MimeType.GOOGLE_FORMS) continue; // Form tạo từ lần trước
    files.push({ file: f, name, mime, skill: fileSkill_(name, mime), teacher: isTeacherFile_(name) });
  }
  if (!files.length) throw new PermanentError('Thư mục trống');

  const plan = {
    className, courseId, session, type, skills, folder, due,
    publish: row[A['Đăng ngay']] === true,
    listenOnce: row[A['Audio nghe 1 lần']] === true && skills.indexOf('L') >= 0,
    note: String(row[A['Ghi chú thêm cho HS']] || '').trim(),
    writingPartsText: String(row[A['Phần Writing']] || '').trim(),
    rl: [], writing: null, speakingPrompt: '', components: [], attach: [], warnings: [], summaryParts: [],
  };
  const rlSkills = skills.filter(k => k === 'R' || k === 'L');
  // Teacher's Book không ghi kỹ năng trong tên (VD "teacher.docx"): đọc tiêu đề trong file
  files.filter(x => x.teacher && !x.skill && isDocLike_(x.mime)).forEach(x => {
    try { x.skill = skillFromText_(readDocx_(x.file).paras.slice(0, 25).join('\n')); } catch (e) { /* đọc lỗi: để trống */ }
  });
  // Vẫn không rõ: gán cho kỹ năng R/L duy nhất của bài
  files.filter(x => x.teacher && !x.skill).forEach(x => { if (rlSkills.length === 1) x.skill = rlSkills[0]; });

  skills.forEach(k => {
    if (k === 'R' || k === 'L') planRL_(plan, k, files);
    else if (k === 'W') planWriting_(plan, files);
    else planSpeaking_(plan, files);
  });
  // File chung không ghi kỹ năng (hướng dẫn, ảnh…) -> đính kèm xem
  files.filter(x => !x.skill && !x.teacher).forEach(x => plan.attach.push({ id: x.file.getId(), name: x.name, mode: 'VIEW' }));
  files.filter(x => x.skill && skills.indexOf(x.skill) < 0 && !x.teacher)
    .forEach(x => plan.warnings.push('Bỏ qua "' + x.name + '" (không thuộc loại bài ' + type + ')'));
  if (plan.listenOnce) planListenOnce_(plan);
  if (plan.attach.length > 18) throw new PermanentError('Quá nhiều file đính kèm (' + plan.attach.length + ', Classroom tối đa 20)');

  plan.summary = plan.summaryParts.join(' | ') + (plan.warnings.length ? ' | Lưu ý: ' + plan.warnings.join('; ') : '');
  return plan;
}

function planRL_(plan, k, files) {
  const name = SKILL_NAMES[k];
  const mine = files.filter(x => x.skill === k);
  const teacher = mine.filter(x => x.teacher && isDocLike_(x.mime));
  const exams = mine.filter(x => !x.teacher && isDocLike_(x.mime));
  const pdfs = mine.filter(x => !x.teacher && x.mime === MimeType.PDF);
  if (!exams.length && !teacher.length) throw new PermanentError('Thiếu file đề ' + name + ' (Word/Google Docs, tên có chữ "' + name + '")');

  // Đề: file Word của HS; nếu không có thì lấy phần "ĐỀ THI" trong Teacher's Book
  let parsed, examFrom;
  if (exams.length) { parsed = parseRLExam_(readDocx_(exams[0].file).paras); examFrom = exams[0].name; }
  const teacherParas = teacher.length ? readDocx_(teacher[0].file).paras : null;
  if (!parsed || !parsed.total) {
    if (!teacherParas) throw new PermanentError('Không đọc được số câu ' + name + ' (đề cần có dòng kiểu "Questions 1–10")');
    const st = teacherParas.findIndex(p => /ĐỀ THI|QUESTION PAPER/i.test(p));
    parsed = parseRLExam_(teacherParas.slice(Math.max(0, st)));
    examFrom = teacher[0].name;
  }
  if (!parsed.total) throw new PermanentError('Không đọc được số câu ' + name + ' (đề cần có dòng kiểu "Questions 1–10")');

  // Đáp án: "BẢNG ĐÁP ÁN" trong Teacher's Book, hoặc phần "ĐÁP ÁN" cuối file đề
  let key = teacherParas ? parseKeyTable_(teacherParas) : {};
  if (!Object.keys(key).length) key = parsed.key;
  key = spreadChoiceKeys_(key);
  if (!Object.keys(key).length) {
    throw new PermanentError('Chưa có đáp án ' + name + ': thêm Teacher\'s Book (có "BẢNG ĐÁP ÁN") hoặc file "' + name + ' - ĐÁP ÁN" vào thư mục');
  }
  const missing = [], extra = [];
  for (let q = 1; q <= parsed.total; q++) if (!key[q]) missing.push(q);
  Object.keys(key).forEach(q => { if (Number(q) > parsed.total) extra.push(q); });
  if (missing.length) throw new PermanentError(name + ': đề có ' + parsed.total + ' câu nhưng thiếu đáp án câu ' + missing.join(', '));
  if (extra.length) throw new PermanentError(name + ': có đáp án câu ' + extra.join(', ') + ' nhưng đề chỉ có ' + parsed.total + ' câu');
  if (parsed.declared && parsed.declared !== parsed.total) plan.warnings.push(name + ': đề ghi ' + parsed.declared + ' câu nhưng đọc được ' + parsed.total);
  // Đáp án dạng chọn phải nằm trong các lựa chọn của Form
  parsed.questions.forEach(q => {
    if (q.type !== 'choice') return;
    const ok = String(key[q.n]).split('|').some(a => q.options.some(o => matchAnswer_(a, o)));
    if (!ok) plan.warnings.push(name + ' câu ' + q.n + ': đáp án "' + key[q.n] + '" không có trong lựa chọn ' + q.options.join('/'));
  });

  // Tài liệu cho HS: ưu tiên PDF; đề Word chỉ đính kèm khi không có PDF và không chứa đáp án
  if (pdfs.length) pdfs.forEach(x => plan.attach.push({ id: x.file.getId(), name: x.name, mode: 'VIEW' }));
  else if (exams.length) {
    if (parsed.hasKey) throw new PermanentError('File đề ' + name + ' có phần ĐÁP ÁN — tách đáp án ra file riêng hoặc thêm bản PDF đề cho HS');
    exams.forEach(x => plan.attach.push({ id: x.file.getId(), name: x.name, mode: 'VIEW', toPdf: true }));
    plan.summaryParts.push(name + ': sẽ tự tạo bản PDF đề cho HS từ "' + exams[0].name + '"');
  } else throw new PermanentError('Thiếu file đề ' + name + ' cho HS (Word hoặc PDF, không phải Teacher\'s Book)');
  mine.filter(x => !x.teacher && !isDocLike_(x.mime) && x.mime !== MimeType.PDF)
    .forEach(x => plan.attach.push({ id: x.file.getId(), name: x.name, mode: 'VIEW', audio: k === 'L' && /^audio\/|^video\//.test(x.mime), mime: x.mime })); // audio, ảnh…
  if (k === 'L' && !mine.some(x => /^audio\/|^video\//.test(x.mime))) plan.warnings.push('Listening: chưa có file nghe (mp3) trong thư mục');

  // Giải thích từng câu + thang đánh giá trong Teacher's Book (để gửi kết quả cho HS sau hạn nộp)
  const info = teacherParas ? parseExplanations_(teacherParas) : {};
  const scale = teacherParas ? parseScale_(teacherParas) : [];
  const nExpl = Object.keys(info).filter(q => info[q].text && Number(q) <= parsed.total).length;
  // Cột "Đáp án chấp nhận" của bảng giải thích: thêm các cách viết khác được chấp nhận (câu điền từ)
  let nAcc = 0;
  parsed.questions.forEach(q => {
    const acc = info[q.n] && info[q.n].accept;
    if (!acc || q.type === 'choice' || !key[q.n] || /^[A-L](\W|$)/.test(String(key[q.n]))) return;
    const have = String(key[q.n]).split('|');
    normalizeKeyText_(acc).split('|').forEach(a => {
      if (a && !/^[A-L]$/.test(a) && !have.some(h => matchAnswer_(a, h))) { have.push(a); nAcc++; }
    });
    key[q.n] = have.join('|');
  });
  if (nAcc) plan.summaryParts.push(name + ': thêm ' + nAcc + ' cách viết được chấp nhận từ cột "Đáp án chấp nhận" của bản GV');
  if (teacherParas && nExpl < parsed.total) {
    plan.warnings.push(name + ': có giải thích ' + nExpl + '/' + parsed.total + ' câu' + (nExpl ? '' : ' (không thấy mục "Giải thích chi tiết" hay "Phân tích từng phương án" trong bản giáo viên)'));
  }
  if (teacherParas) plan.summaryParts.push(name + ': ' + teacherBookReport_(teacher[0].name, teacherParas, parseKeyTable_(teacherParas)));

  plan.rl.push({ k, name, total: parsed.total, groups: parsed.groups, questions: parsed.questions, key, info, scale });
  plan.components.push(k === 'R' ? 'Reading (Academic)' : 'Listening');
  plan.summaryParts.push(name + ': ' + parsed.total + ' câu, đủ đáp án (' +
    parsed.groups.map(g => g.a + '–' + g.b + ' ' + g.label).join('; ') + ')' +
    (nExpl ? ', giải thích ' + nExpl + '/' + parsed.total + ' câu' : '') +
    (scale.length ? ', thang đánh giá ' + scale.map(x => x[2]).join('/') : '') + ' — đề đọc từ "' + examFrom + '"');
}

function planWriting_(plan, files) {
  const mine = files.filter(x => x.skill === 'W' && !x.teacher);
  let docs = mine.filter(x => isDocLike_(x.mime));
  if (!docs.length) throw new PermanentError('Thiếu file Word đề Writing (tên có chữ "Writing")');
  // Thư mục có nhiều file mang chữ "Writing" (đề + "Chữa bài Writing L30", "Hướng dẫn viết bài"…): file đề là file
  // có dòng "TASK n – Answer" để HS viết bài; các file còn lại đính kèm để xem (18/12: lấy nhầm file chữa bài)
  const want = parseWritingParts_(plan.writingPartsText);
  const sentWant = Object.keys(want).filter(n => WRITING_PARTS[n][want[n]].sentences);
  const pick = pickWritingDoc_(docs, sentWant);
  if (!pick && sentWant.length) {
    throw new PermanentError('Bài "Viết câu": không thấy yêu cầu nào được đánh số trong file Writing (cần 1. … 2. … 3. …, để dòng trống dưới mỗi yêu cầu cho HS viết)');
  }
  if (!pick) {
    throw new PermanentError('File Writing cần có dòng "TASK 1 – Answer" / "TASK 2 – Answer" để HS viết bài bên dưới' +
      (docs.length > 1 ? ' (đã đọc ' + docs.length + ' file có chữ Writing/viết: ' + docs.map(x => '"' + x.name + '"').join(', ') + ' — không file nào có dòng này)' : ''));
  }
  const doc = pick.doc, w = pick.w, sent = pick.sent || {};
  sentWant.forEach(n => {
    if (sent[n] || !w['has' + n]) return;
    throw new PermanentError('Bài "Viết câu" Task ' + n + ': không thấy yêu cầu nào được đánh số trong "' + pick.item.name + '" (cần 1. … 2. … 3. … dưới dòng "WRITING TASK ' + n + '")');
  });
  if (docs.length > 1) {
    plan.summaryParts.push('Writing: đề lấy từ "' + pick.item.name + '"; ' + docs.filter(x => x !== pick.item).map(x => '"' + x.name + '"').join(', ') + ' đính kèm để HS xem');
  }
  docs = [pick.item].concat(docs.filter(x => x !== pick.item));
  const data = { task1Prompt: '', task2Prompt: '', task1ImageId: '' };
  const types = [];
  if (w.has1) {
    if (w.task1Prompt.length < 10) throw new PermanentError('Không đọc được đề Writing Task 1 (cần dòng "WRITING TASK 1" trước đề)');
    data.task1Prompt = w.task1Prompt;
    const imgs = doc.media.filter(b => b.getBytes().length <= 5 * 1024 * 1024);
    // Bài viết câu có thể có nhiều biểu đồ; bỏ logo/biểu tượng nhỏ
    const charts = sent[1] ? imgs.filter(b => b.getBytes().length >= 6000) : [];
    const img = charts[0] || imgs[0];
    if (charts.length > 1) {
      data.task1Images = charts.slice(1, 5).map((b, k) => {
        const png = /png$/i.test(b.getName());
        return assetsFolder_(plan.folder).createFile(b.setContentType(png ? 'image/png' : 'image/jpeg').setName('_' + plan.session + ' Task 1 chart ' + (k + 2) + (png ? '.png' : '.jpg'))).getId();
      });
    }
    // Task 1 dạng bảng số liệu (bảng Word, không có ảnh): lấy bảng lớn nhất làm "biểu đồ"
    const isData = t => { const all = [].concat.apply([], t); return t.length >= 2 && all.filter(c => /\d/.test(c)).length >= Math.max(2, all.length / 4); };
    const table = (doc.tables || []).filter(isData).sort((a, b) => b.length * b[0].length - a.length * a[0].length)[0];
    if (sent[1] && table) data.task1Prompt += '\n\nTable data:\n' + tableText_(table);
    if (img) {
      const ext = /png$/i.test(img.getName()) ? 'png' : 'jpg';
      img.setContentType(ext === 'png' ? 'image/png' : 'image/jpeg').setName('_' + plan.session + ' Task 1 chart.' + ext);
      data.task1ImageId = assetsFolder_(plan.folder).createFile(img).getId();
    } else if (table && sent[1]) {
      plan.summaryParts.push('Writing Task 1: số liệu lấy từ bảng trong đề (' + table.length + ' hàng)');
    } else if (table) {
      // Đề cho AI: bỏ các dòng rời rạc của bảng, thêm bảng theo hàng (rõ cột, rõ số)
      const cellTexts = [].concat.apply([], table).filter(String);
      data.task1Prompt = data.task1Prompt.split('\n').filter(l => { const x = l.trim(); return !x || !cellTexts.some(c => c.indexOf(x) >= 0); }).join('\n').trim() +
        '\n\nTable data:\n' + tableText_(table);
      try {
        data.task1ImageId = assetsFolder_(plan.folder).createFile(tableImage_(table, '_' + plan.session + ' Task 1 table')).getId();
        plan.summaryParts.push('Writing Task 1: biểu đồ dạng bảng (' + table.length + ' hàng) — đã tạo ảnh bảng để chấm');
      } catch (e) {
        plan.warnings.push('Writing Task 1: không tạo được ảnh từ bảng số liệu (' + e.message + ') — AI vẫn đọc số liệu bảng trong đề');
      }
    } else plan.warnings.push('Writing Task 1: không thấy ảnh biểu đồ hay bảng số liệu trong file Word');
    types.push(writingTypeLabel_('task1_academic', detectWritingType_('task1_academic', w.task1Prompt)));
    plan.components.push('Writing Task 1');
  }
  if (w.has2) {
    if (w.task2Prompt.length < 10) throw new PermanentError('Không đọc được đề Writing Task 2 (cần dòng "WRITING TASK 2" trước đề)');
    data.task2Prompt = w.task2Prompt;
    types.push(writingTypeLabel_('task2', detectWritingType_('task2', w.task2Prompt)));
    plan.components.push('Writing Task 2');
  }
  // Bài luyện từng phần: cột "Phần Writing" (trang Giao bài) hoặc dòng "Phần cần viết: …" ngay dưới đề trong file Word
  const parts = want;
  [[1, w.has1, data.task1Prompt], [2, w.has2, data.task2Prompt]].forEach(([n, has, prompt]) => {
    if (!has || parts[n]) return;
    const line = String(prompt || '').split('\n').map(x => x.match(/^(?:phần cần viết|chỉ viết|part to write|write only)\s*:?\s*(.+)$/i) ||
      x.match(/^write (?:the )?(.+?)\s+only\b/i)).filter(Boolean)[0];
    const id = line ? writingPartId_(n, line[1]) : '';
    if (id && !WRITING_PARTS[n][id].sentences) parts[n] = id; // "viết câu" chỉ chọn ở trang Giao bài
  });
  Object.keys(parts).forEach(n => {
    if (!(Number(n) === 1 ? w.has1 : w.has2)) { delete parts[n]; return; }
    types.push('Task ' + n + ' luyện: ' + WRITING_PARTS[n][parts[n]].label);
  });
  if (Object.keys(parts).length) {
    data.parts = parts;
    const ids = Object.keys(parts), isSent = n => !!WRITING_PARTS[n][parts[n]].sentences;
    const normal = ids.filter(n => !isSent(n));
    if (normal.length) {
      plan.summaryParts.push('Writing luyện từng phần: ' + normal.map(n => 'Task ' + n + ' – ' + partNote_(n, parts[n])).join('; ') +
        ' — AI nhận xét theo tiêu chí của phần, không cho band, không gửi lên web chấm Writing');
    }
    ids.filter(isSent).forEach(n => {
      data.sentences = data.sentences || {};
      data.sentences[n] = { items: sent[n].items, keys: sent[n].keys };
      plan.summaryParts.push('Writing Task ' + n + ' – ' + WRITING_PARTS[n][parts[n]].label + ': ' + sent[n].items.length + ' câu, chấm 1 điểm/câu theo 5 phần × 0,2, không cho band. Các yêu cầu đọc được: ' +
        sent[n].items.map(x => x.label + ' ' + (x.prompt || '(chỉ có số)').slice(0, 70)).join(' | '));
    });
  }
  plan.writing = data;
  plan.writingTypes = types.join('; ');
  plan.writingFile = docs[0].name;
  plan.attach.push({ id: docs[0].file.getId(), name: docs[0].name, mode: 'STUDENT_COPY' });
  mine.filter(x => x !== docs[0]).forEach(x => plan.attach.push({ id: x.file.getId(), name: x.name, mode: 'VIEW' }));
  plan.summaryParts.push('Writing: ' + [w.has1 ? 'Task 1' + (data.task1ImageId ? ' (có ảnh)' : '') : '', w.has2 ? 'Task 2' : ''].filter(String).join(' + ') +
    ' — dạng: ' + plan.writingTypes + ' — mỗi HS 1 bản file Word riêng');
}

/** Trong các file Word có chữ Writing: file đề (có dòng "TASK n – Answer"), ưu tiên file có đề bài và không phải bài
 *  mẫu / chữa bài / hướng dẫn. null nếu không file nào có dòng viết bài. */
function pickWritingDoc_(docs, sentWant) {
  const NOT_PAPER = /chữa|chua bai|mẫu|\bmau\b|sample|model|hướng dẫn|huong dan|guide|key|tham khảo/i;
  const found = [];
  docs.forEach((item, i) => {
    let doc;
    try { doc = readDocx_(item.file); } catch (e) { return; }
    const w = parseWriting_(doc.paras);
    const sent = {};
    (sentWant || []).forEach(n => {
      const x = sentenceTask_(docLines_(doc), Number(n));
      if (x && !(x.whole && sent[3 - n])) sent[n] = x;
    });
    if (!w.hasMarkers && !Object.keys(sent).length) return;
    // Đề viết câu không cần dòng "TASK n – Answer": phần đọc được theo yêu cầu đánh số
    if (!w.hasMarkers) { w.has1 = !!sent[1]; w.has2 = !!sent[2]; }
    Object.keys(sent).forEach(n => { w['has' + n] = true; w['task' + n + 'Prompt'] = sent[n].text; });
    const score = (Object.keys(sent).length ? 3 : 0) + (NOT_PAPER.test(String(item.name).normalize('NFC')) ? 0 : 4) +
      ((w.has1 && w.task1Prompt.length >= 10) || (w.has2 && w.task2Prompt.length >= 10) ? 2 : 0) - i / 100;
    found.push({ item, doc, w, score, sent });
  });
  found.sort((a, b) => b.score - a.score);
  return found[0] || null;
}

function planSpeaking_(plan, files) {
  const mine = files.filter(x => x.skill === 'S' && !x.teacher);
  const doc = mine.filter(x => isDocLike_(x.mime))[0];
  if (doc) plan.speakingPrompt = readDocx_(doc.file).paras.join('\n').slice(0, 6000);
  if (!plan.speakingPrompt) plan.warnings.push('Speaking: không có file Word đề — AI sẽ tự suy ra câu hỏi từ bài ghi âm');
  mine.forEach(x => plan.attach.push({ id: x.file.getId(), name: x.name, mode: 'VIEW' }));
  plan.components.push('Speaking');
  plan.summaryParts.push('Speaking: chấm từ file ghi âm' + (doc ? ' — đề: "' + doc.name + '"' : ''));
}

// ---- Tạo thật: Form, đáp án, bài tập Classroom ---------------------------------
function createAssignment_(plan) {
  const created = [];
  try {
    const keys = {}, forms = {}, scales = {}, info = {};
    const links = [];
    plan.rl.forEach(item => {
      const f = createRLForm_(plan, item);
      created.push(f.id);
      const code = plan.className + '|' + plan.session + '|' + item.k;
      const pairs = item.groups.filter(g => g.pair).map(g => g.a + '-' + g.b);
      saveAnswerKey_(code, item.key, 'Giao bài ' + plan.session + (pairs.length ? ' | Cặp: ' + pairs.join(',') : ''), item.info);
      keys[item.k] = code;
      if (item.scale && item.scale.length) scales[item.k] = item.scale;
      info[item.k] = 'ok';
      forms[item.k] = f.editUrl;
      links.push({ link: { url: f.publishedUrl, title: f.title } });
    });

    // Đề Word không có bản PDF: tự chuyển sang PDF (lỗi thì đính kèm file Word như cũ)
    plan.attach.forEach(a => {
      if (!a.toPdf) return;
      try { const pdf = docToPdf_(DriveApp.getFileById(a.id), assetsFolder_(plan.folder)); created.push(pdf.getId()); a.id = pdf.getId(); }
      catch (e) { console.warn('Không tạo được PDF từ ' + a.name + ': ' + e); }
    });

    // Audio nghe 1 lần: thay file nghe bằng link tới trang nghe trên web (đặt đầu danh sách)
    let listenOnce = null;
    if (plan.listenAudio) {
      const token = Utilities.getUuid().replace(/-/g, '').slice(0, 20);
      const lForm = plan.rl.filter(x => x.k === 'L')[0];
      listenOnce = { token, audio: plan.listenAudio, form: (links[plan.rl.indexOf(lForm)] || { link: {} }).link.url || '' };
      links.unshift({ link: { url: getConfig_().writingAppUrl + '#/lop-cua-em/nghe/' + token, title: LISTEN_LINK_TITLE_ } });
    }
    const short = ASSIGN_SHORT[plan.type] || plan.type;
    const body = {
      title: plan.session + ' ' + short,
      description: assignDescription_(plan),
      workType: 'ASSIGNMENT',
      state: plan.publish ? 'PUBLISHED' : 'DRAFT',
      materials: plan.attach.map(a => ({ driveFile: { driveFile: { id: a.id }, shareMode: a.mode } })).concat(links),
    };
    if (plan.due) {
      body.dueDate = { year: plan.due.getUTCFullYear(), month: plan.due.getUTCMonth() + 1, day: plan.due.getUTCDate() };
      body.dueTime = { hours: plan.due.getUTCHours(), minutes: plan.due.getUTCMinutes() };
    }
    const cw = Classroom.Courses.CourseWork.create(body, plan.courseId);

    // Ghi bài vào sheet "Bài tập" kèm dữ liệu chấm
    const comps = plan.components;
    const skillLabel = plan.type === 'Reading' ? 'Reading (Academic)' : plan.type === 'Writing'
      ? (comps.length > 1 ? 'Writing Task 1 + 2' : comps[0]) : plan.type;
    const data = { components: comps, keys, forms, scales, info, writing: plan.writing, speakingPrompt: plan.speakingPrompt, session: plan.session };
    if (listenOnce) data.listenOnce = listenOnce;
    const row = new Array(CW_HEADERS.length).fill('');
    row[C['Lớp']] = plan.className;
    row[C['Tiêu đề']] = cw.title;
    row[C['Kỹ năng']] = skillLabel;
    row[C['Chấm tự động']] = true;
    row[C['Hạn nộp']] = plan.due || '';
    row[C['Link']] = cw.alternateLink || '';
    row[C['Course ID']] = plan.courseId;
    row[C['CourseWork ID']] = cw.id;
    row[C['Tạo lúc']] = new Date();
    row[C['Dạng bài Writing']] = plan.writingTypes || '';
    row[C['Chủ đề Writing']] = comps.indexOf('Writing Task 2') >= 0 ? 'Other' : '';
    row[C['Đề bài cho AI']] = [plan.writing && plan.writing.task1Prompt, plan.writing && plan.writing.task2Prompt, plan.speakingPrompt]
      .filter(Boolean).join('\n\n').slice(0, 4000);
    row[C['Dữ liệu bài (JSON)']] = JSON.stringify(data);
    ensureHeaders_(SH.CW, CW_HEADERS);
    const sh = sheet_(SH.CW);
    const at = sh.getLastRow() + 1;
    sh.getRange(at, 1, 1, CW_HEADERS.length).setValues([row]);
    sh.getRange(at, C['Chấm tự động'] + 1).insertCheckboxes().setValue(true);
    return { link: cw.alternateLink || '', courseWorkId: cw.id };
  } catch (e) {
    created.forEach(id => { try { DriveApp.getFileById(id).setTrashed(true); } catch (x) { /* bỏ qua */ } });
    throw e;
  }
}

function createRLForm_(plan, item) {
  const title = plan.session + ' ' + item.name + ' – ' + plan.className;
  const form = FormApp.create(title);
  form.setDescription('Điền đáp án cho từng câu (không phân biệt chữ hoa/thường). ' +
    'Đăng nhập đúng tài khoản Google đang dùng trên Classroom. Có thể sửa câu trả lời trước hạn nộp.');
  try { form.setEmailCollectionType(FormApp.EmailCollectionType.VERIFIED); } catch (e) { form.setCollectEmail(true); }
  try { form.setLimitOneResponsePerUser(true); } catch (e) { /* tài khoản không hỗ trợ */ }
  form.setAllowResponseEdits(true);
  form.setShowLinkToRespondAgain(false);
  form.setConfirmationMessage('Đã nhận đáp án! Nhớ quay lại Google Classroom bấm "Nộp bài" khi làm xong tất cả các phần.');
  let lastGroup = null;
  item.questions.forEach(q => {
    const g = item.groups.filter(x => q.n >= x.a && q.n <= x.b)[0];
    if (g && g !== lastGroup) {
      form.addSectionHeaderItem().setTitle('Questions ' + g.a + '–' + g.b)
        .setHelpText(g.pair ? g.label + ': mỗi câu chọn 1 chữ, 2 câu không chọn trùng nhau. Đúng chữ là được điểm, không cần đúng thứ tự.' : g.label);
      lastGroup = g;
    }
    const t = 'Câu ' + q.n;
    if (q.type === 'choice' && q.options.length <= 4) form.addMultipleChoiceItem().setTitle(t).setChoiceValues(q.options);
    else if (q.type === 'choice') form.addListItem().setTitle(t).setChoiceValues(q.options);
    else form.addTextItem().setTitle(t);
  });
  try { if (typeof form.setPublished === 'function') form.setPublished(true); } catch (e) { /* bản Forms cũ */ }
  DriveApp.getFileById(form.getId()).moveTo(assetsFolder_(plan.folder));
  return { id: form.getId(), editUrl: form.getEditUrl(), publishedUrl: form.getPublishedUrl(), title };
}

/**
 * Hướng dẫn trong mô tả bài tập (Classroom): từng bước bấm, ghi cả tên nút tiếng Việt và tiếng Anh
 * (máy học sinh có thể để Classroom tiếng Anh). 10/12: nhiều HS không biết mở file Writing / nộp ghi âm / bấm Nộp.
 */
function assignDescription_(plan) {
  const tz = Session.getScriptTimeZone();
  const lines = [];
  if (plan.due) lines.push('Hạn nộp: ' + Utilities.formatDate(plan.due, tz, 'HH:mm dd/MM/yyyy'), '');
  let n = 0;
  plan.skills.forEach(k => {
    n++;
    if (k === 'R' || k === 'L') {
      const item = plan.rl.filter(x => x.k === k)[0];
      lines.push(n + '. ' + item.name.toUpperCase() + ' (' + item.total + ' câu)');
      if (k === 'L' && plan.listenAudio) {
        lines.push('- Bấm link "' + LISTEN_LINK_TITLE_ + '" bên dưới, đăng nhập web bằng tài khoản của em. Audio CHỈ PHÁT 1 LẦN, không dừng, không tua (như thi thật). Mở sẵn đề và Form rồi mới bấm "Bắt đầu nghe".');
        lines.push('- Lỡ mất mạng hoặc tải lại trang: mở lại link, audio nghe tiếp từ chỗ đang dừng.');
        lines.push('- Nộp Form xong, mở lại link đó để nghe lại audio bao nhiêu lần cũng được.');
      } else lines.push(k === 'L' ? '- Nghe file audio đính kèm (nên nghe 1 lần như thi thật), làm bài trên đề.' : '- Đọc đề trong file đính kèm và làm bài.');
      lines.push('- Bấm vào Google Form "' + plan.session + ' ' + item.name + ' – ' + plan.className + '" (đính kèm bên dưới), điền đáp án, kéo xuống cuối Form bấm "Gửi" (Submit).');
      lines.push('- Làm Form bằng đúng tài khoản Google em dùng để vào Classroom, nếu không thầy/cô sẽ không thấy bài của em.');
    } else if (k === 'W') {
      const wp = (plan.writing && plan.writing.parts) || {};
      const sentT = Object.keys(wp).filter(t => WRITING_PARTS[t][wp[t]].sentences);
      const marks = plan.components.filter(c => /^Writing/.test(c) && sentT.indexOf(c.slice(-1)) < 0).map(c => '"TASK ' + c.slice(-1) + ' – Answer"').join(' và ');
      lines.push(n + '. WRITING (viết thẳng vào file có tên của em, không tạo file mới)');
      lines.push('- Bước 1: Ở khung "Bài tập của bạn" (Your work) bên phải (trên điện thoại: kéo xuống dưới), bấm vào file "' + plan.writingFile + '" có tên của em.');
      lines.push('- Bước 2: Bấm nút "Mở bằng Google Tài liệu" (Open with Google Docs) ở phía trên file.');
      lines.push('- Bước 3: Nhìn cạnh tên file: có chữ .DOCX màu xanh là em đang mở đúng file. Không thấy chữ .DOCX thì đóng tab, mở lại từ Classroom.');
      if (sentT.length) lines.push('- Bước 4: Task ' + sentT.join(' và ') + ' là bài VIẾT CÂU: với mỗi yêu cầu đánh số (1, 2, 3…), em viết MỘT câu hoàn chỉnh NGAY DƯỚI yêu cầu đó. Không cần viết cả đoạn hay cả bài. KHÔNG xoá đề và các số thứ tự.');
      if (marks) lines.push('- ' + (sentT.length ? 'Phần còn lại' : 'Bước 4') + ': Viết bài NGAY DƯỚI dòng ' + marks + '. KHÔNG xoá các dòng tiêu đề này.');
      lines.push('- Bước 5: Google tự lưu bài (thấy chữ "Đã lưu vào Drive"). Không cần tải file về, không cần đính kèm lại. Đóng tab và quay lại Classroom.');
      lines.push('- Không chụp ảnh bài, không nộp file khác.');
      Object.keys(wp).filter(t => sentT.indexOf(t) < 0).forEach(t => lines.push('- Task ' + t + ': em CHỈ CẦN VIẾT phần ' + WRITING_PARTS[t][wp[t]].label.toUpperCase() +
        ' (khoảng ' + WRITING_PARTS[t][wp[t]].words.join('–') + ' từ), không cần viết cả bài.'));
    } else {
      lines.push(n + '. SPEAKING');
      lines.push('- Bước 1: Ghi âm câu trả lời bằng app ghi âm của điện thoại, lưu dạng mp3 hoặc m4a (tối đa khoảng 10 phút). Chỉ ghi âm, không quay video.');
      lines.push('- Mỗi Part ghi thành 1 file (Part 1, Part 2, Part 3: tối đa 3 file). Không ghi mỗi câu một file.');
      lines.push('- Bước 2: Ở khung "Bài tập của bạn" (Your work), bấm "+ Thêm hoặc tạo" (Add or create) → "Tệp" (File) → chọn file ghi âm → bấm "Tải lên" (Upload).');
      lines.push('- Bước 3: Thấy file ghi âm hiện trong khung "Bài tập của bạn" là được. Không dán link Google Drive. Tên file đặt thế nào cũng được.');
    }
    lines.push('');
  });
  lines.push('NỘP BÀI (bắt buộc):');
  lines.push('- Làm xong TẤT CẢ các phần, bấm nút xanh "Nộp bài" (Turn in), rồi bấm "Nộp bài" (Turn in) lần nữa để xác nhận.');
  lines.push('- Trạng thái đổi thành "Đã nộp" (Turned in) là xong. Làm Form hoặc viết bài xong mà chưa bấm Nộp bài thì bài vẫn tính là CHƯA NỘP.');
  lines.push('- Muốn sửa bài sau khi đã nộp: bấm "Huỷ nộp bài" (Unsubmit), sửa xong bấm "Nộp bài" lại.');
  if (plan.note) lines.push('', plan.note);
  return lines.join('\n');
}

function saveAnswerKey_(code, key, note, info) {
  ensureHeaders_(SH.KEY, KEY_HEADERS);
  const sh = sheet_(SH.KEY);
  sh.getRange('C:C').setNumberFormat('@'); // giữ nguyên đáp án dạng chữ (VD 7.15, 1/2)
  const vals = sh.getDataRange().getValues();
  for (let i = vals.length - 1; i >= 1; i--) if (String(vals[i][0]) === code) sh.deleteRow(i + 1);
  const rows = Object.keys(key).sort((a, b) => Number(a) - Number(b))
    .map(q => [code, Number(q), String(key[q]), note || ''].concat(infoCells_(info && info[q])));
  if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, KEY_HEADERS.length).setValues(rows);
}

/** 5 cột "Giải thích … Lỗi dự kiến" của sheet Đáp án. */
function infoCells_(x) {
  if (!x) return ['', '', '', '', ''];
  const num = v => { const n = Number(String(v || '').replace(',', '.')); return v === '' || v === undefined || isNaN(n) ? '' : n; };
  return [x.text || '', x.level || '', num(x.p), num(x.d), x.err || ''];
}

/** Đọc phần giải thích trong sheet Đáp án: { mã: { câu: {text, level, p, d, err} } }. */
function loadKeyInfo_() {
  const sh = sheet_(SH.KEY);
  const last = sh.getLastRow();
  const out = {};
  if (last < 2 || sh.getLastColumn() < 5) return out;
  sh.getRange(2, 1, last - 1, KEY_HEADERS.length).getValues().forEach(r => {
    const code = String(r[0]).trim(), q = String(r[1]).trim();
    if (!code || !q) return;
    (out[code] = out[code] || {})[q] = { text: String(r[4] || ''), level: String(r[5] || ''), p: r[6], d: r[7], err: String(r[8] || '') };
  });
  return out;
}

/** Thư mục con "_IELTS Checker" trong thư mục bài: chứa Form, ảnh biểu đồ (không đăng cho HS). */
function assetsFolder_(folder) {
  const it = folder.getFoldersByName('_IELTS Checker');
  return it.hasNext() ? it.next() : folder.createFolder('_IELTS Checker');
}

function driveIdFromUrl_(s) {
  const v = String(s || '').trim();
  const m = v.match(/\/folders\/([\w-]{10,})/) || v.match(/[?&]id=([\w-]{10,})/) || v.match(/^([\w-]{20,})$/);
  return m ? m[1] : '';
}

/** Word/Google Docs -> file PDF trong thư mục đích (bản Google Docs tạm được xoá ngay). */
function docToPdf_(file, folder) {
  const pdfName = String(file.getName()).replace(/\.docx?$/i, '') + '.pdf';
  if (file.getMimeType() === MimeType.GOOGLE_DOCS) return folder.createFile(file.getAs(MimeType.PDF).setName(pdfName));
  const res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + file.getId() + '/copy?fields=id', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    payload: JSON.stringify({ name: '_tmp ' + file.getName(), mimeType: MimeType.GOOGLE_DOCS, parents: [folder.getId()] }),
  });
  if (res.getResponseCode() !== 200) throw new Error('Drive copy ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  const tmp = DriveApp.getFileById(JSON.parse(res.getContentText()).id);
  try { return folder.createFile(tmp.getAs(MimeType.PDF).setName(pdfName)); }
  finally { tmp.setTrashed(true); }
}

function isDocLike_(mime) { return mime === DOCX_MIME || mime === MimeType.GOOGLE_DOCS; }

function fileSkill_(name, mime) {
  const n = String(name).toLowerCase();
  if (/reading|\bđọc\b/.test(n)) return 'R';
  if (/listening|\bnghe\b/.test(n)) return 'L';
  if (/writing|\bviết\b/.test(n)) return 'W';
  if (/speaking|\bnói\b/.test(n)) return 'S';
  if (/^audio\//.test(mime || '')) return 'L';
  return '';
}

/** Kỹ năng ghi ở tiêu đề Teacher's Book: "IELTS LISTENING – …" -> 'L' */
function skillFromText_(text) {
  const t = String(text);
  const m = t.match(/IELTS\s+(READING|LISTENING|WRITING|SPEAKING)\b/i) || t.match(/\b(READING|LISTENING|WRITING|SPEAKING)\b/);
  return m ? { READING: 'R', LISTENING: 'L', WRITING: 'W', SPEAKING: 'S' }[m[1].toUpperCase()] : '';
}

function isTeacherFile_(name) {
  return /teacher|đáp án|dap an|answer[\s_-]*key|transcript|giáo viên|giao vien/i.test(String(name).normalize('NFC'));
}

function countWords_(s) { return String(s || '').trim().split(/\s+/).filter(String).length; }

// ---- Đọc file Word (.docx) và Google Docs --------------------------------------
function readDocx_(fileOrId) {
  const f = typeof fileOrId === 'string' ? DriveApp.getFileById(fileOrId) : fileOrId;
  if (f.getMimeType() === MimeType.GOOGLE_DOCS) {
    // Google Docs (VD HS mở file Word bằng Docs rồi lưu): đọc trực tiếp từng đoạn
    const body = DocumentApp.openById(f.getId()).getBody();
    const paras = body.getParagraphs().map(p => String(p.getText()).replace(/[  ]+/g, ' ').trim()).filter(String);
    let media = [];
    try { media = body.getImages().map(im => im.getBlob()); } catch (e) { /* không có ảnh */ }
    let tables = [];
    try {
      tables = body.getTables().map(t => {
        const rows = [];
        for (let i = 0; i < t.getNumRows(); i++) {
          const r = t.getRow(i), cells = [];
          for (let j = 0; j < r.getNumCells(); j++) cells.push(String(r.getCell(j).getText()).replace(/\s+/g, ' ').trim());
          rows.push(cells);
        }
        return rows;
      });
    } catch (e) { /* không có bảng */ }
    const lines = body.getParagraphs().map(p => ({ t: String(p.getText()).replace(/[  ]+/g, ' ').trim(), list: String(p.getType()) === 'LIST_ITEM' }));
    return { paras, media, tables, lines };
  }
  const blob = f.getBlob();
  let entries;
  try { entries = Utilities.unzip(blob.setContentType('application/zip')); }
  catch (e) { throw new PermanentError('"' + f.getName() + '" không phải file .docx hợp lệ (file .doc cũ: mở Word và lưu lại thành .docx)'); }
  const docXml = entries.filter(b => /document\.xml$/.test(b.getName()) && !/glossary/i.test(b.getName()))[0];
  if (!docXml) throw new PermanentError('"' + f.getName() + '" không có nội dung Word đọc được');
  const xml = docXml.getDataAsString('UTF-8');
  return {
    paras: docxXmlToParagraphs_(xml),
    media: entries.filter(b => /\.(png|jpe?g)$/i.test(b.getName()) && !/thumbnail/i.test(b.getName())),
    tables: docxXmlToTables_(xml),
    lines: docxXmlToLines_(xml),
  };
}

/** Các bảng trong XML Word -> [[ô của hàng 1], [ô của hàng 2], …] (bảng lồng nhau: lấy chữ của cả ô). */
function docxXmlToTables_(xml) {
  const out = [];
  String(xml).split(/<w:tbl>/).slice(1).forEach(chunk => {
    const tbl = chunk.split(/<\/w:tbl>/)[0];
    const rows = tbl.split(/<w:tr[ >]/).slice(1).map(tr => tr.split(/<w:tc>/).slice(1).map(tc =>
      docxXmlToParagraphs_('<w:body>' + tc).join(' ').replace(/\s+/g, ' ').trim()));
    if (rows.length) out.push(rows.filter(r => r.some(String)));
  });
  return out.filter(t => t.length);
}

/** Bảng số liệu -> ảnh PNG (Charts TableChart), dùng làm "ảnh biểu đồ" cho Task 1 dạng bảng. */
function tableImage_(rows, title) {
  const width = Math.max.apply(null, rows.map(r => r.length));
  const norm = rows.map(r => r.concat(new Array(width - r.length).fill('')));
  const dt = Charts.newDataTable();
  norm[0].forEach((h, j) => dt.addColumn(Charts.ColumnType.STRING, h || ' ' + (j + 1)));
  norm.slice(1).forEach(r => dt.addRow(r));
  const chart = Charts.newTableChart().setDataTable(dt.build())
    .setDimensions(Math.min(1400, 160 * width), Math.min(1200, 60 + 34 * norm.length))
    .setOption('allowHtml', false).setOption('sort', 'disable').build();
  return chart.getAs('image/png').setName(String(title || 'table') + '.png');
}

/** Bảng -> văn bản cho AI: "Country | Food | …" mỗi hàng 1 dòng. */
function tableText_(rows) {
  return rows.map(r => r.join(' | ')).join('\n');
}

/**
 * Chỉ lấy đoạn văn của file Word/Docs, nhớ theo (ID, lần sửa cuối): cùng lượt chạy và 6 giờ trong CacheService.
 * Bài Writing 2 Task đọc cùng 1 file 2 lần; file không đổi thì các lượt sau không phải tải lại.
 */
const DOCX_MEMO_ = {};
function readDocxParas_(f) {
  let key = '';
  try { key = 'dx_' + f.getId() + '_' + f.getLastUpdated().getTime(); } catch (e) { return readDocx_(f).paras; }
  if (DOCX_MEMO_[key]) return DOCX_MEMO_[key];
  const cache = CacheService.getScriptCache();
  try { const hit = cache.get(key); if (hit) return (DOCX_MEMO_[key] = JSON.parse(hit)); } catch (e) { /* đọc lại */ }
  const paras = readDocx_(f).paras;
  DOCX_MEMO_[key] = paras;
  try { const json = JSON.stringify(paras); if (json.length < 90000) cache.put(key, json, 21600); } catch (e) { /* file lớn: không lưu */ }
  return paras;
}

/** Chữ của 1 đoạn văn trong XML Word (giữ dấu tab, xuống dòng). */
function docxParaText_(p) {
  return p
    .replace(/<w:tab\/>/g, '\u0001\t\u0002').replace(/<w:br[^>]*\/>/g, '\u0001\n\u0002')
    .replace(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g, '\u0001$1\u0002')
    .replace(/[^\u0001\u0002]*?(?:\u0001([^\u0002]*)\u0002|$)/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/[  ]+/g, ' ').trim();
}
/** XML của Word -> danh sách đoạn văn (bỏ đoạn trống). */
function docxXmlToParagraphs_(xml) {
  const body = String(xml).replace(/^[\s\S]*?<w:body>/, '');
  return body.split(/<\/w:p>/).map(docxParaText_).filter(String);
}
/** Như trên nhưng giữ đoạn trống và đánh dấu đoạn thuộc danh sách tự đánh số của Word (số không nằm trong chữ). */
function docxXmlToLines_(xml) {
  const body = String(xml).replace(/^[\s\S]*?<w:body>/, '').replace(/<w:p(?:\s[^>]*)?\/>/g, '</w:p>');
  return body.split(/<\/w:p>/).slice(0, -1).map(p => ({ t: docxParaText_(p), list: /<w:numPr[\s>/]/.test(p) && !/<w:numId w:val="0"/.test(p) }));
}

// ---- Phân tích đề Reading / Listening ------------------------------------------
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii', 'xiii', 'xiv', 'xv'];

function parseRLExam_(paras) {
  const keyIdx = paras.findIndex(p => /^\s*(ĐÁP ÁN|DAP AN|ANSWER KEY)\s*:?\s*$/i.test(p));
  const exam = keyIdx >= 0 ? paras.slice(0, keyIdx) : paras;
  const ranges = [];
  exam.forEach((p, i) => {
    const re = /Questions?\s+(\d{1,2})\s*(?:[–—-]|and|to)\s*(\d{1,2})/gi;
    let m;
    while ((m = re.exec(p))) {
      const a = Number(m[1]), b = Number(m[2]);
      if (b < a || b - a > 40) continue;
      // Dòng nhóm câu: "Questions 1–6", "SECTION 1 Questions…", "PART 3 Questions 21–30" / "P A R T 3 Questions…"
      // (phần không chia nhóm nhỏ: nhóm cả phần; phần có nhóm nhỏ thì nhóm nhỏ được giữ, xem dưới)
      ranges.push({ a, b, i, heading: /^\s*((SECTION|P\s*A\s*R\s*T)\s*\d+\s+)?Questions?\s+\d/i.test(p) });
    }
    // "Question 40" (1 câu, không có khoảng)
    const one = p.match(/^\s*Question\s+(\d{1,2})\s*$/i);
    if (one) ranges.push({ a: Number(one[1]), b: Number(one[1]), i, heading: true });
  });
  const declared = Number((exam.join('\n').match(/There are (\d{1,2}) questions/i) || [])[1]) || null;
  const maxQ = ranges.reduce((m, r) => Math.max(m, r.b), 0);
  const groups = [];
  ranges.filter(r => r.heading).sort((x, y) => (x.b - x.a) - (y.b - y.a)).forEach(r => {
    if (groups.some(g => !(r.b < g.a || r.a > g.b))) return; // giữ nhóm nhỏ nhất
    const t = detectQType_(exam.slice(r.i, r.i + 6).join(' '));
    // "Questions 1 and 2 – Choose TWO letters": 2 câu là 1 cặp, đáp án theo thứ tự bất kỳ
    const pair = t.pick && r.b - r.a + 1 === t.pick;
    groups.push({ a: r.a, b: r.b, type: pair || !t.pick ? t.type : 'text', label: pair || !t.pick ? t.label : 'Chọn nhiều chữ cái (VD: B,D)',
      options: pair || !t.pick ? t.options : [], pair });
  });
  groups.sort((x, y) => x.a - y.a);
  const total = maxQ;
  const questions = [];
  for (let q = 1; q <= total; q++) {
    const g = groups.filter(x => q >= x.a && q <= x.b)[0];
    questions.push({ n: q, type: g ? g.type : 'text', options: g ? g.options : [] });
  }
  const key = {};
  if (keyIdx >= 0) {
    paras.slice(keyIdx + 1).forEach(p => p.split(/\t|\n/).forEach(seg => {
      const m = seg.match(/^\s*(\d{1,2})\s*[.):-]?\s+(.+?)\s*$/);
      if (m) key[m[1]] = normalizeKeyText_(m[2]);
    }));
  }
  return { total, declared, groups, questions, key, hasKey: keyIdx >= 0 };
}

function letterRange_(a, b) {
  const out = [];
  for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) out.push(String.fromCharCode(c));
  return out;
}

function detectQType_(text) {
  const s = String(text);
  if (/TRUE.*FALSE.*NOT\s*GIVEN/.test(s)) return { type: 'choice', label: 'TRUE/FALSE/NOT GIVEN', options: ['TRUE', 'FALSE', 'NOT GIVEN'] };
  if (/YES.*\bNO.*NOT\s*GIVEN/.test(s)) return { type: 'choice', label: 'YES/NO/NOT GIVEN', options: ['YES', 'NO', 'NOT GIVEN'] };
  let m = s.match(/\b(i)\s*[–—-]\s*(x{0,1}i{0,3}v?i{0,3}x?)\b/);
  if (/heading/i.test(s) && m && ROMAN.indexOf(m[2]) > 0) {
    return { type: 'choice', label: 'Headings i–' + m[2], options: ROMAN.slice(0, ROMAN.indexOf(m[2]) + 1) };
  }
  const multi = s.match(/\b(TWO|THREE)\s+letters?/i);
  if (multi) {
    const pick = /three/i.test(multi[1]) ? 3 : 2;
    const r = s.match(/\b(A)\s*[–—-]\s*([C-L])\b/);
    if (r) return { type: 'choice', pick, label: 'Chọn ' + pick + ' chữ cái A–' + r[2] + ' (thứ tự bất kỳ)', options: letterRange_('A', r[2]) };
    return { type: 'text', pick, label: 'Chọn ' + pick + ' chữ cái (VD: B,D)', options: [] };
  }
  m = s.match(/\b(A)\s*[–—-]\s*([B-L])\b/);
  if (m) return { type: 'choice', label: 'Chọn chữ A–' + m[2], options: letterRange_('A', m[2]) };
  m = s.match(/\bA,\s*B(?:,\s*C)?(?:,\s*D)?(?:,\s*E)?\s*or\s*([C-G])\b/);
  if (m) return { type: 'choice', label: 'Chọn A–' + m[1], options: letterRange_('A', m[1]) };
  const w = s.match(/((NO MORE THAN\s+)?(ONE|TWO|THREE)\s+WORDS?(\s+AND\/OR\s+A\s+NUMBER)?)/i);
  return { type: 'text', label: w ? 'Điền ' + w[1] : 'Điền đáp án', options: [] };
}

/**
 * Đọc "BẢNG ĐÁP ÁN" trong Teacher's Book. Hỗ trợ:
 *  - bảng 2 cột Câu | Đáp án (có thể 2 cặp cột song song)
 *  - bảng nhiều cột Câu | Đáp án | Chấp nhận | Mức độ | Bẫy… (đọc theo hàng; cột "Chấp nhận" thành đáp án thay thế)
 *  - dòng "1. answer" / "1 answer"
 */
function parseKeyTable_(paras) {
  const P = paras.map(x => String(x).trim());
  const start = P.findIndex(p => /^(\d+(\.\d+)*\.?\s*)?(BẢNG ĐÁP ÁN|ĐÁP ÁN|ANSWER KEY)\s*:?\s*$/i.test(p));
  if (start < 0) return {};
  // Hết bảng: mục tiếp theo ("3. …", "2b. Giải thích…", "Độ khó…") hoặc phần ghi chú
  const END = /^(\d+[a-z]?(\.\d+)*\.?\s+[A-ZĐÀ-Ỹ]|Chấm|Quy tắc|Lưu ý|Ghi chú\s*:|Thống kê)/;
  const isSection = p => p.length <= 90 && ['expl', 'diff', 'scale'].some(k => TB_SECTIONS[k].some(re => re.test(p.replace(TB_NUM, ''))));
  const isNum = p => /^\d{1,2}$/.test(p);
  const isHdr = p => p.length <= 30 && !/\d/.test(p) && !/[.:;!?]$/.test(p);
  // Tiêu đề bảng: các ô ngắn ngay sau (hoặc chứa) dòng "Đáp án"
  let i = start + 1;
  // Bỏ qua đoạn hướng dẫn ngay dưới tiêu đề (VD trong file mẫu Teacher's Book)
  for (let k = 0; k < 3 && i < P.length && P[i].length > 30 && !/^\d{1,2}\s/.test(P[i]); k++) i++;
  const hdr = [];
  if (/^(Đáp án|Answer)s?$/i.test(P[start]) && /^(Câu|Question|Q|No\.?)$/i.test(P[start - 1] || '')) hdr.push(P[start - 1], P[start]);
  while (i < P.length && !isNum(P[i]) && isHdr(P[i]) && hdr.length < 10) hdr.push(P[i++]);
  const ansCol = hdr.findIndex(h => /^(Đáp án|Answer)s?$/i.test(h));
  const accCol = hdr.findIndex(h => /^(Chấp nhận|Accept(ed)?|Also accept|Đáp án khác)/i.test(h));
  const multi = ansCol >= 0 && hdr.filter(h => /^(Câu|Question|Q|Đáp án|Answers?)$/i.test(h)).length === 2 && hdr.length > 2;
  const key = {};

  if (multi) {
    // Bảng nhiều cột: mỗi hàng bắt đầu bằng ô số câu; chỉ đọc ô Đáp án (+ ô Chấp nhận ngay sau)
    let last = 0;
    for (; i < P.length; i++) {
      const p = P[i];
      if (!isNum(p) && (END.test(p) || isSection(p))) break;
      if (!isNum(p)) continue;
      const n = Number(p);
      if (n <= last || (last && n > last + 15) || n > 80 || key[n]) continue;
      const ans = P[i + 1];
      if (!ans || (isNum(ans) && Number(ans) === n + 1)) continue; // ô đáp án trống (đáp án dạng số như "70" vẫn nhận)
      let alts = normalizeKeyText_(ans).split('|');
      if (accCol === ansCol + 1 && P[i + 2] && !isNum(P[i + 2])) alts = alts.concat(acceptCell_(P[i + 2]));
      key[n] = alts.filter((x, j) => x && alts.indexOf(x) === j).join('|');
      last = n;
      i += 1;
    }
    return key;
  }

  let pending = null;
  for (; i < P.length; i++) {
    const p = P[i];
    if (!isNum(p) && (END.test(p) || isSection(p))) break; // hết bảng
    if (/^(Câu|Đáp án|Question|Answer)s?$/i.test(p)) continue;
    if (isNum(p) && pending === null) { pending = p; continue; }
    // Bảng đáp án đầu tiên được giữ (bảng giải thích phía sau có thể ghi lại đáp án kèm chú thích)
    if (pending !== null) { if (!key[pending]) key[pending] = normalizeKeyText_(p); pending = null; continue; }
    p.split(/\t|\n/).forEach(seg => {
      const m = seg.match(/^\s*(\d{1,2})\s*[.):-]?\s+([^\/\s].*?)\s*$/);
      if (m && !key[m[1]]) key[m[1]] = normalizeKeyText_(m[2]);
    });
  }
  return key;
}

/** Ô "Chấp nhận": "70 / seventy (hoặc 70°C)" -> [70, seventy, 70°C]; "supermarkets (phải có “s”)" -> [supermarkets] */
function acceptCell_(s) {
  let t = String(s).trim();
  const extra = [];
  t = t.replace(/\(([^)]*)\)/g, (all, inner) => {
    const m = inner.match(/^\s*(?:hoặc|or|also|chấp nhận|accept(?:ed)?)\s*:?\s*(.+)$/i);
    if (m) extra.push.apply(extra, m[1].split(/\s*\/\s*|\s*;\s*|\s+(?:hoặc|or)\s+/i));
    return ' ';
  });
  return t.split(/\s*\/\s*|\s*;\s*|\s+(?:hoặc|or)\s+/i).concat(extra)
    .map(x => x.replace(/[“”"]/g, '').trim()).filter(x => x && x.length <= 60 && !/^(không|phải|cả hai|both)/i.test(x));
}

/**
 * Một ô đáp án -> "đáp án|đáp án khác". VD:
 *  "Hartley (chấp nhận: HARTLEY)" -> "Hartley|HARTLEY"; "two hours / 2 hours" -> "two hours|2 hours";
 *  "B (climate change)" -> "B"; "three · 3 · three times" -> "three|3|three times";
 *  "Saturday (viết hoa hay thường đều được; sai: Thursday)" -> "Saturday" (ghi chú tiếng Việt cho GV bỏ đi);
 *  "Hollis (phải đúng chính tả; Marcus Hollis cũng chấp nhận)" -> "Hollis|Marcus Hollis";
 *  "normal routine · routine (tuỳ GV) · sai: baseline" -> "normal routine" (phương án "tuỳ GV" để GV tự xét).
 *  Ngoặc không phải ghi chú, VD "(a) water bottle", giữ nguyên = phần không bắt buộc.
 */
function normalizeKeyText_(s) {
  const alts = [];
  String(s).trim().split(/\s+[·•]\s+/).forEach(seg => {
    if (/^\s*(sai|wrong|not)\s*:/i.test(seg) || /\(\s*tu[ỳỳ]\s+GV\s*\)/i.test(seg)) return;
    const extra = [];
    let main = seg.replace(/\(([^)]*)\)/g, (all, inner) => {
      const acc = inner.match(/^\s*(?:chấp nhận|accept(?:ed)?|also)\s*:?\s*(.+)$/i);
      if (acc) { extra.push.apply(extra, acc[1].split(/\s+\/\s+|\s*;\s*|\s*\|\s*/)); return ' '; }
      if (/[:;→]|[à-ỹđ]/i.test(inner)) {
        inner.split(/\s*;\s*/).forEach(part => {
          const m = part.match(/^\s*(.+?)\s+cũng (?:được )?chấp nhận\s*\.?$/i);
          if (m) extra.push(m[1]);
        });
        return ' ';
      }
      return all;
    }).replace(/\s+/g, ' ').trim();
    // "B (climate change)" / "iv (Paragraph C)": chữ cái hoặc số La Mã kèm chú thích cho GV -> chỉ lấy chữ cái
    const gloss = main.match(/^([A-L]|[ivx]{1,4})\s*\([^)]*\)\s*$/);
    if (gloss) main = gloss[1];
    main.split(/\s+\/\s+|\s*\|\s*/).concat(extra).forEach(x => alts.push(x.trim()));
  });
  return alts.filter((x, i) => x && alts.indexOf(x) === i).join('|');
}

/**
 * Cặp câu chọn 2 chữ cái ghi chung: câu 7 "A, B theo thứ tự bất kỳ", câu 8 "(xem câu trên)" hoặc trống
 * -> câu 7 "A", câu 8 "B". Câu đã có đáp án riêng thì giữ nguyên.
 */
function spreadChoiceKeys_(key) {
  const out = Object.assign({}, key);
  const SEE = /^\(?\s*(xem câu trên|như trên|xem trên|see above|as above)\s*\)?\.?$/i;
  // "A, C (either order)" / "A and C – in any order" / "A, C theo thứ tự bất kỳ" -> ['A', 'C']; không phải cặp chữ cái -> null
  const pair = v => {
    const t = String(v || '').replace(/[,;(\[–—-]?\s*(?:theo\s+)?(?:thứ tự bất kỳ|thứ tự tuỳ ý|thứ tự tùy ý|không cần theo thứ tự|(?:in\s+)?(?:any|either)\s+order)\s*[)\]]?\.?\s*$/i, '').trim();
    if (!/^[A-L](\s*(,|&|\/|và|and|or)\s*[A-L])+$/i.test(t)) return null;
    return t.split(/\s*(?:,|&|\/|\bvà\b|\band\b|\bor\b)\s*/i).map(x => x.toUpperCase());
  };
  Object.keys(out).map(Number).sort((a, b) => a - b).forEach(n => {
    const letters = pair(out[n]);
    if (!letters) return;
    out[n] = letters[0];
    for (let j = 1; j < letters.length; j++) {
      const v = String(out[n + j] || '').trim();
      // Câu sau trống / "xem câu trên" / ghi lại đúng cặp đó ("A, C (either order)" ở cả câu 14 và 15)
      const same = pair(v);
      if (!v || SEE.test(v) || (same && same.slice().sort().join() === letters.slice().sort().join())) out[n + j] = letters[j];
    }
  });
  return out;
}

/**
 * Tìm tiêu đề một mục của Teacher's Book. Chấp nhận nhiều cách đặt tên (đánh số "2.3.", "III.",
 * "Phần 3:" hoặc không đánh số); tiêu đề là một dòng ngắn. Mỗi loại thử lần lượt từng mẫu, mẫu
 * đầu được ưu tiên (VD có cả "Giải thích chi tiết" và "Phân tích từng phương án" thì lấy mục đầu).
 * Trả về vị trí dòng tiêu đề, -1 nếu không có.
 */
const TB_SECTIONS = {
  expl: [
    /^(GIẢI THÍCH|LỜI GIẢI|CHỮA (BÀI )?CHI TIẾT|(ĐÁP ÁN\s*(VÀ|&|\+)\s*)GIẢI THÍCH|(ANSWER|DETAILED)\s+EXPLANATIONS?)/i,
    /^PHÂN TÍCH\s+(TỪNG\s+|CÁC\s+|CHI TIẾT\s+)?(PHƯƠNG ÁN|ĐÁP ÁN|CÂU|LỰA CHỌN)|^(ANSWER|OPTION)\s+ANALYSIS/i,
  ],
  diff: [/^(ĐỘ KHÓ|MỨC ĐỘ KHÓ|PHÂN TÍCH ĐỘ KHÓ|DIFFICULTY)/i],
  scale: [/^(THANG ĐÁNH GIÁ|THANG ĐIỂM|THANG PHÂN LOẠI|PHÂN LOẠI (HỌC SINH|HỌC VIÊN|KẾT QUẢ)|(SCORE|MARKING|BAND)\s+(SCALE|BANDS?))/i],
};
const TB_NUM = /^(?:(?:Phần|Mục|Part|Section)\s+)?(?:(?:\d+[a-z]?|[IVX]{1,4})(?:\.\d+)*[.):]?\s+|(?:\d+\.)+\d*\s*)?/i;
function tbSection_(paras, kind) {
  const P = paras.map(p => String(p).normalize('NFC').replace(/\s+/g, ' ').trim());
  const heads = P.map(p => (p.length <= 90 ? p.replace(TB_NUM, '') : ''));
  for (const re of TB_SECTIONS[kind]) {
    const i = heads.findIndex(h => h && re.test(h));
    if (i >= 0) return i;
  }
  return -1;
}

/** Bản GV có những mục nào: "bản GV "X": đáp án ✓ · giải thích ✓ ("2.3. Phân tích…") · độ khó ✗ (cần mục "Độ khó…") …" */
function teacherBookReport_(fileName, paras, key) {
  const P = paras.map(p => String(p).replace(/\s+/g, ' ').trim());
  const item = (label, i, need) => label + (i >= 0 ? ' ✓ ("' + P[i].slice(0, 50) + '")' : ' ✗ (cần mục ' + need + ')');
  return 'bản GV "' + fileName + '": ' + [
    'đáp án ' + (Object.keys(key || {}).length ? '✓' : '✗ (dùng đáp án cuối file đề)'),
    item('giải thích', tbSection_(paras, 'expl'), '"Giải thích chi tiết" hoặc "Phân tích từng phương án"'),
    item('độ khó', tbSection_(paras, 'diff'), '"Độ khó và độ phân hoá"'),
    item('thang đánh giá', tbSection_(paras, 'scale'), '"Thang đánh giá"'),
  ].join(' · ');
}

/**
 * Đọc mục "Giải thích chi tiết" của Teacher's Book. Hỗ trợ 2 kiểu:
 *  - Bảng theo 4 bước: "Câu 1 → D | Mức độ: Dễ • p ≈ 0.70 • D ≈ 0.30 • Lỗi dự kiến: …" rồi các dòng
 *    "Câu hỏi" / "B2 – Keywords" / "B3 – Vị trí" / "Paraphrase" / "B4 – Chốt đáp án" / "Bẫy / lỗi hay gặp"
 *  - Dạng đoạn: "Câu 1. <câu hỏi>" rồi "Đáp án: … | Vị trí: …", "Dẫn chứng: …", "Script: …", "Giải thích: …"
 * Trả về { câu: { text, level, p, d, err } }; text là các dòng "Nhãn: nội dung" (gửi cho HS).
 */
function parseExplanations_(paras) {
  const out = {};
  // Mục "Giải thích chi tiết"; nếu không có thì mục "Phân tích từng phương án / đáp án" (bản GV Listening)
  const st = tbSection_(paras, 'expl');
  if (st < 0) return out;
  const LABEL = /^(Câu hỏi|B\d\s*[–—-].{1,30}|Bước\s*\d.{0,30}|Keywords?|Paraphrase|Vị trí|Dẫn chứng|Script|Transcript|Giải thích|Chốt đáp án|Bẫy.{0,30}|Lưu ý|Mẹo)$/i;
  let cur = null, label = null, grp = null, tbl = null;
  const clean = x => String(x).replace(/\s+/g, ' ').trim();
  // Dạng "Questions 1–2: … → C, D" + bảng từng phương án (A | nội dung | ✓/✗ | phân tích | signpost)
  const flushGroup = () => {
    if (!grp) return;
    const lines = [];
    if (grp.q) lines.push('Câu hỏi: ' + grp.q);
    lines.push('Cặp câu ' + grp.a + '–' + grp.b + ': đáp án ' + grp.ans.replace(/\s*[,&]\s*/g, ', ') + ' (thứ tự bất kỳ)');
    grp.opts.forEach(o => {
      const mi = o.cells.findIndex(c => /^[✓✔✗✘xX]$/.test(c));
      const text = (mi > 0 ? o.cells.slice(0, mi) : o.cells.slice(0, 1)).join(' ');
      const mark = mi >= 0 ? o.cells[mi].replace(/[✔]/, '✓').replace(/[✘xX]/, '✗') : '';
      const rest = mi >= 0 ? o.cells.slice(mi + 1) : o.cells.slice(1);
      lines.push(o.L + '. ' + text + (mark ? ' ' + mark : '') + (rest[0] ? ' — ' + rest[0] : '') + (rest[1] ? ' (tín hiệu: ' + rest.slice(1).join('; ') + ')' : ''));
    });
    for (let q = grp.a; q <= grp.b; q++) if (!out[q]) out[q] = { lines: lines.slice(), level: '', p: '', d: '', err: '' };
    grp = null;
  };
  const meta = (x, t) => {
    let m = t.match(/Mức độ\s*:\s*([^•|]+)/i); if (m) x.level = m[1].trim();
    m = t.match(/(?:^|[\s•|])p\s*[≈=~]\s*([\d.,]+)/); if (m) x.p = m[1];
    m = t.match(/(?:^|[\s•|])D\s*[≈=~]\s*([\d.,]+)/); if (m) x.d = m[1];
    m = t.match(/Lỗi dự kiến\s*:\s*([^•|]+)/i); if (m) x.err = m[1].trim();
  };
  for (let i = st + 1; i < paras.length; i++) {
    const p = String(paras[i]).replace(/\s+/g, ' ').trim();
    if (!p) continue;
    if (/^\d+\.(\d+\.?)*\s+\S/.test(p)) break; // mục tiếp theo của Teacher's Book (VD "4. Độ khó…")
    if (/^(READING\s+)?PASSAGE\s+\d|^SECTION\s+\d|^PART\s+\d/i.test(p)) { flushGroup(); cur = null; label = null; tbl = null; continue; }
    const gq = p.match(/^Questions?\s+(\d{1,2})\s*(?:[–—-]|and|to)\s*(\d{1,2})\s*[:.]?\s*(.*?)\s*(?:→|->)\s*([A-L](?:\s*[,&]\s*[A-L])+)\s*$/i);
    if (gq) { flushGroup(); grp = { a: Number(gq[1]), b: Number(gq[2]), q: gq[3], ans: gq[4], opts: [] }; cur = null; label = null; continue; }
    // Dạng bảng: Câu | Đáp án chấp nhận | Bằng chứng trong audio | Bẫy / lưu ý | Mức độ (mỗi hàng 1 câu)
    if (/^(Câu|Question|Q|No\.?)$/i.test(p)) {
      const hdr = [p];
      let j = i + 1;
      while (j < paras.length && hdr.length < 8) {
        const h = clean(paras[j]);
        if (!h || /^\d{1,2}$/.test(h) || h.length > 40 || /[.:;!?]$/.test(h)) break;
        hdr.push(h); j++;
      }
      if (hdr.length >= 3 && j < paras.length && /^\d{1,2}$/.test(clean(paras[j]))) {
        flushGroup(); tbl = hdr; cur = null; label = null; i = j - 1; continue;
      }
    }
    if (tbl && /^\d{1,2}$/.test(p)) {
      const x = out[p] = out[p] || { lines: [], level: '', p: '', d: '', err: '' };
      const ansCol = tbl.findIndex(h => /^(Đáp án|Answers?)/i.test(h));
      const levelCol = tbl.findIndex(h => /^(Mức độ|Độ khó|Level|Difficulty)$/i.test(h));
      for (let c = 1; c < tbl.length && i + 1 < paras.length; c++) {
        const h = tbl[c], v = clean(paras[i + 1]);
        // Ô trống (VD câu 18 dùng chung giải thích với câu 17) không có trong danh sách đoạn: hàng ngắn hơn tiêu đề.
        // Gặp số câu kế tiếp sau cột đáp án -> hết hàng; gặp mức độ (Dễ/TB/Khó) ở cột khác -> ghi vào cột mức độ (21/12)
        if (c > Math.max(1, ansCol) && /^\d{1,2}$/.test(v) && Number(v) === Number(p) + 1) break;
        i++;
        if (!v) continue;
        if (levelCol > c && /^(Dễ|TB|Trung bình|Khó|Rất khó|Easy|Medium|Hard)$/i.test(v)) { x.level = v; c = levelCol; continue; }
        if (/^(Mức độ|Độ khó|Level|Difficulty)$/i.test(h)) { x.level = v; continue; }
        if (/chấp nhận|accept/i.test(h)) x.accept = v;
        if (/^(Đáp án|Answers?)$/i.test(h) || /^\(?\s*(xem câu trên|see above)/i.test(v)) continue;
        x.lines.push(h + ': ' + v);
      }
      continue;
    }
    if (grp) {
      if (/^[A-L]$/.test(p)) grp.opts.push({ L: p, cells: [] });
      else if (!/^(Phương án|KQ|Kết quả|Phân tích|Signpost|Tín hiệu|Options?)$/i.test(p) && grp.opts.length) grp.opts[grp.opts.length - 1].cells.push(p);
      continue;
    }
    const m = p.match(/^Câu\s+(\d{1,2})\s*(→|->|\.|:|–|-)\s*(.*)$/);
    if (m) {
      cur = out[m[1]] = { lines: [], level: '', p: '', d: '', err: '' };
      label = null;
      if (m[2] === '→' || m[2] === '->') meta(cur, m[3]);
      else if (m[3]) cur.lines.push('Câu hỏi: ' + m[3]);
      continue;
    }
    if (!cur) continue;
    if (label !== null && !LABEL.test(p)) { cur.lines.push(label + ': ' + p); label = null; continue; }
    // Nhãn cột trái của bảng: ngắn, không có dấu ":" và không kết thúc bằng dấu câu
    if (LABEL.test(p) || (p.length <= 28 && p.indexOf(':') < 0 && !/[.?!”"…)]$/.test(p) && /^[A-ZĐÀ-Ỹ]/.test(p) && p.split(' ').length <= 5)) {
      label = p; continue;
    }
    meta(cur, p);
    // Bỏ phần "Đáp án: …" / "Mức độ: …" (HS đã thấy đáp án ở chỗ khác)
    const parts = p.split(/\s+\|\s+/).filter(x => !/^(Đáp án|Mức độ)\s*:/i.test(x.trim()));
    if (parts.length) cur.lines.push(parts.join(' | '));
  }
  flushGroup();
  Object.keys(out).forEach(q => { out[q].text = out[q].lines.join('\n'); delete out[q].lines; });
  // Mức độ / p / D / lỗi dự kiến từ bảng "Độ khó và độ phân hoá" (nếu phần giải thích không ghi)
  const diff = parseDifficulty_(paras);
  Object.keys(diff).forEach(q => {
    const x = out[q] = out[q] || { text: '', level: '', p: '', d: '', err: '' };
    ['level', 'p', 'd', 'err'].forEach(f => { if (!x[f] && diff[q][f]) x[f] = diff[q][f]; });
  });
  return out;
}

/** Bảng "Độ khó và độ phân hoá": Câu | Đáp án | Mức độ | p | D | Phân hoá | Lỗi dự kiến -> { câu: {level, p, d, err} } */
function parseDifficulty_(paras) {
  const P = paras.map(x => String(x).replace(/\s+/g, ' ').trim()).filter(String);
  const st = tbSection_(P, 'diff');
  if (st < 0) return {};
  let i = st + 1;
  while (i < P.length && !/^(Câu|Question|Q)$/i.test(P[i]) && i < st + 6) i++;
  const hdr = [];
  while (i < P.length && !/^\d{1,2}$/.test(P[i]) && P[i].length <= 30 && hdr.length < 10) hdr.push(P[i++]);
  const col = re => hdr.findIndex(h => re.test(h));
  const cP = col(/^p( dự kiến)?$/), cD = col(/^D( dự kiến)?$/), cL = col(/^Mức độ$/i), cE = col(/^Lỗi dự kiến/i);
  if (cP < 0 && cD < 0) return {};
  const out = {};
  let last = 0;
  while (i < P.length) {
    if (!/^\d{1,2}$/.test(P[i]) || Number(P[i]) !== last + 1) break;
    const n = last = Number(P[i++]);
    const cells = [];
    while (i < P.length && !(cells.length && /^\d{1,2}$/.test(P[i]) && Number(P[i]) === n + 1) && cells.length < hdr.length - 1) cells.push(P[i++]);
    const get = c => (c > 0 && cells[c - 1] !== undefined ? cells[c - 1] : '');
    const num = v => (/^\d*[.,]\d+$|^[01]$/.test(v) ? v : '');
    out[n] = { level: get(cL), p: num(get(cP)), d: num(get(cD)), err: get(cE) };
  }
  return out;
}

/** Mục "Thang đánh giá" (VD 11 – 13: Vững …) -> [[từ, đến, mức, gợi ý cho GV], …] */
function parseScale_(paras) {
  const st = tbSection_(paras, 'scale');
  if (st < 0) return [];
  const out = [];
  for (let i = st + 1; i < paras.length; i++) {
    const p = String(paras[i]).trim();
    if (/^\d+\.(\d+\.?)*\s+\S/.test(p)) break;
    const m = p.match(/^(\d{1,2})\s*[–—-]\s*(\d{1,2})$/);
    if (!m) continue;
    const isRange = x => /^\d{1,2}\s*[–—-]\s*\d{1,2}$/.test(String(x || '').trim());
    const label = isRange(paras[i + 1]) ? '' : String(paras[i + 1] || '').trim();
    const tip = isRange(paras[i + 2]) || /^\d+\.(\d+\.?)*\s+\S/.test(String(paras[i + 2] || '')) ? '' : String(paras[i + 2] || '').trim();
    if (label) out.push([Number(m[1]), Number(m[2]), label, tip]);
  }
  return out.sort((a, b) => b[1] - a[1]);
}

/** Mức thành thạo theo thang của Teacher's Book (quy đổi tỉ lệ nếu số câu khác thang). */
function scaleLevel_(scale, correct, total) {
  if (!scale || !scale.length || !total) return null;
  const max = scale.reduce((m, x) => Math.max(m, x[1]), 0);
  const s = max === total ? correct : Math.round(correct * max / total);
  for (let i = 0; i < scale.length; i++) {
    if (s >= scale[i][0] && s <= scale[i][1]) return { label: scale[i][2], tip: scale[i][3], range: scale[i][0] + '–' + scale[i][1] + (max === total ? '' : '/' + max) };
  }
  return null;
}

// ---- Phân tích file Writing ----------------------------------------------------
// Dòng mốc chỗ HS viết bài: "TASK 2 – Answer", cũng nhận "WRITING TASK 2 – Answer" (đề Lesson 30, 03/12)
const ANSWER_MARK_ = { 1: /^(?:WRITING\s+)?TASK\s*1\s*(?:[–—:-]\s*)?Answer\b/i, 2: /^(?:WRITING\s+)?TASK\s*2\s*(?:[–—:-]\s*)?Answer\b/i };
/** Tiêu đề đề bài "WRITING TASK n" (không phải dòng mốc "WRITING TASK n – Answer"). */
const TASK_HEAD_ = n => new RegExp('^WRITING TASK\\s*' + n + '\\b(?!\\s*(?:[–—:-]\\s*)?Answer\\b)', 'i');
function parseWriting_(paras) {
  // Xuống dòng mềm (Shift+Enter: <w:br/> trong Word, \u000b trong Google Docs) nằm chung 1 <w:p>: tách thành dòng riêng để nhận đúng dòng mốc.
  paras = (paras || []).reduce((acc, p) => acc.concat(String(p).split(/[\r\n\u000b]+/).map(s => s.trim()).filter(String)), []);
  // Dòng mốc bị dính với chữ phía sau trong cùng 1 đoạn (HS xoá ngắt trang/xuống dòng):
  // "TASK 2 – AnswerTASK 2 – Answer (continued)", "TASK 2 – AnswerIt is generally…" -> tách thành dòng riêng
  paras = paras.reduce((acc, p) => {
    let rest = p;
    for (let k = 0; k < 5; k++) {
      const m = rest.match(/^((?:WRITING\s+)?TASK\s*[12]\s*(?:[–—:-]\s*)?Answer(?:\s*\(continued\))?)\s*(.*)$/i);
      if (!m || !m[2] || /^s\b/i.test(m[2])) break;
      acc.push(m[1]);
      rest = m[2].trim();
    }
    if (rest) acc.push(rest);
    return acc;
  }, []);
  // Đề luyện từng phần có ô viết đặt tên theo phần thay cho dòng mốc: "WRITING TASK 1 – Introduction",
  // "WRITING TASK 1 – Overview"… -> dòng mốc "TASK n – Answer" (trước ô đầu tiên) + nhãn "Introduction"/"Overview"
  const PART_MARK = /^(?:WRITING\s+)?TASK\s*([12])\s*[–—:-]\s*(Introduction|Overview|Body(?:\s*(?:paragraph)?\s*\d)?|Conclusion)\s*:?$/i;
  paras = paras.reduce((acc, p) => {
    const m = p.match(PART_MARK);
    if (!m) { acc.push(p); return acc; }
    if (!acc.some(x => ANSWER_MARK_[m[1]].test(x))) acc.push('TASK ' + m[1] + ' – Answer');
    acc.push(m[2]);
    return acc;
  }, []);
  // Trang viết bài chỉ có tiêu đề "WRITING TASK n" (lặp lại sau trang đề, không có "– Answer"): khi chưa có
  // dòng mốc của task đó, tiêu đề cuối cùng thành dòng mốc nếu một tiêu đề trước nó có đề bài ("You should spend…")
  // mà phần dưới tiêu đề cuối thì không có.
  ['1', '2'].forEach(n => {
    if (paras.some(p => ANSWER_MARK_[n].test(p))) return;
    const heads = paras.map((p, i) => (TASK_HEAD_(n).test(p) ? i : -1)).filter(i => i >= 0);
    if (heads.length < 2) return;
    const anyHead = TASK_HEAD_('[12]');
    const section = i => {
      const out = [];
      for (let j = i + 1; j < paras.length && !anyHead.test(paras[j]); j++) out.push(paras[j]);
      return out.join('\n');
    };
    const PROMPT = /You should spend|Write at least|Summari[sz]e the information/i;
    const last = heads[heads.length - 1];
    if (PROMPT.test(section(last))) return;
    if (!heads.slice(0, -1).some(i => PROMPT.test(section(i)))) return;
    paras[last] = 'TASK ' + n + ' – Answer';
  });
  const idx = re => paras.findIndex(p => re.test(p));
  const t1 = idx(TASK_HEAD_(1)), t2 = idx(TASK_HEAD_(2));
  // Dòng mốc "TASK 2 – Answer"; HS hay sửa thành "TASK 2 Answer" / "Task 2: Answer" (lấy dòng mốc đầu tiên,
  // các dòng "(continued)" phía sau được bỏ khi ghép bài)
  const a1 = idx(ANSWER_MARK_[1]), a2 = idx(ANSWER_MARK_[2]);
  const clean = arr => arr.filter(p => !/^((?:WRITING\s+)?TASK\s*[12]\s*(?:[–—:-]\s*)?Answer|Word count|Number of words|Số từ\s*:|You should spend|Write at least|Write about the following)/i.test(p) &&
    !/^[-_.…\s]+$/.test(p) && !/^\d{1,2}$/.test(p));
  const slice = (s, e) => (s < 0 ? [] : paras.slice(s + 1, e < 0 ? undefined : e));
    const end = (s, cands) => cands.filter(x => x > s).sort((x, y) => x - y)[0];
  // Đề của 1 Task (từ "WRITING TASK n" tới Task sau / dòng mốc đầu tiên). Có HS viết bài ngay dưới dòng
  // "Write at least … words" (phía trên dòng mốc): phần đó tách khỏi đề, trả về riêng (task*Above).
  // Dòng hướng dẫn cuối của đề: "Write at least 250 words." (HS hay xoá mất chữ "words." khi viết ngay bên dưới),
  // hoặc đề luyện từng phần "Write ONLY the Introduction and the Overview."
  const INSTR = /^(Write at least \d+\b|Write only\b)/i;
  // Nhãn HS/đề để sẵn trước mỗi đoạn (không phải bài viết)
  const LABEL = /^(Introduction|Overview|Body(\s*(paragraph)?\s*\d)?|Conclusion|Mở bài|Tổng quan|Thân bài(\s*\d)?|Kết bài)\s*:?$/i;
  const region = (t, stop) => {
    const all = slice(t, t < 0 ? -1 : (stop || -1));
    // Một Task có thể gồm nhiều biểu đồ: "WRITING TASK 1 – CHART 1", "WRITING TASK 1 – CHART 2"… mỗi phần có đề và bài riêng
    let heads = [-1].concat(all.map((p, i) => (TASK_HEAD_('[12]').test(p) ? i : -1)).filter(i => i >= 0));
    // Trang bìa cũng có dòng "WRITING TASK 1" giống tiêu đề đề bài: chỉ giữ phần cuối cùng mang cùng tiêu đề
    const headText = h => String(h >= 0 ? all[h] : (t >= 0 ? paras[t] : '')).replace(/\s+/g, ' ').trim().toLowerCase();
    heads = heads.filter((h, k) => !heads.slice(k + 1).some(x => headText(x) === headText(h)));
    const prompts = [], aboves = [];
    let area = false;
    heads.forEach((h, k) => {
      const sec = all.slice(h + 1, k + 1 < heads.length ? heads[k + 1] : all.length);
      const title = h >= 0 ? all[h] : (t >= 0 ? paras[t] : '');
      let li = sec.map(p => INSTR.test(String(p).trim())).lastIndexOf(true);
      // Ngay sau dòng hướng dẫn có thể là tên bảng / ô của bảng số liệu (đề Task 1 dạng bảng): vẫn thuộc đề
      if (li >= 0) {
        const dataLike = p => { const n = (String(p).match(/\S+/g) || []).length; return n <= 4 || (n < 12 && /\d/.test(p) && !/[.!?]$/.test(String(p).trim())); };
        const areaLine = p => LABEL.test(String(p).trim()) || /^(Word count|Number of words)\b/i.test(String(p).trim());
        while (li + 1 < sec.length && dataLike(sec[li + 1]) && !areaLine(sec[li + 1]) && !ANSWER_MARK_[1].test(sec[li + 1]) && !ANSWER_MARK_[2].test(sec[li + 1])) li++;
        // Đề không có dòng "TASK n – Answer" nhưng có chỗ để HS viết ngay dưới đề (nhãn Introduction/Overview…, dòng Word count)
        if (sec.slice(li + 1).some(areaLine)) area = true;
      }
      const prompt = clean(li < 0 ? sec : sec.slice(0, li + 1)).join('\n').trim();
      if (prompt) prompts.push((heads.length > 1 && title ? title + '\n' : '') + prompt);
      const ans = li < 0 ? [] : clean(sec.slice(li + 1)).filter(p => !LABEL.test(String(p).trim()));
      if (ans.length) aboves.push((heads.length > 1 && title ? '[' + title + ']\n' : '') + ans.join('\n'));
    });
    return { prompt: prompts.join('\n\n').trim(), above: aboves.join('\n\n').trim(), area };
  };
  // Hỗ trợ cả 2 bố cục: đề 1, đề 2 rồi 2 dòng mốc; hoặc xen kẽ đề 1, mốc 1, đề 2, mốc 2
  const r1 = region(t1, end(t1, [t2, a1, a2])), r2 = region(t2, end(t2, [a1, a2]));
  return {
    // Có dòng mốc, hoặc có chỗ viết bài ngay dưới đề (đề luyện từng phần: Introduction / Overview)
    hasMarkers: a1 >= 0 || a2 >= 0 || r1.area || r2.area,
    mark1: a1 >= 0,
    mark2: a2 >= 0,
    has1: a1 >= 0 || t1 >= 0,
    has2: a2 >= 0 || t2 >= 0,
    task1Prompt: r1.prompt,
    task2Prompt: r2.prompt,
    task1Above: r1.above,
    task2Above: r2.above,
    task1Answer: a1 < 0 ? '' : clean(slice(a1, end(a1, [a2, t2]) || -1)).filter(p => !LABEL.test(p)).join('\n').trim(),
    task2Answer: a2 < 0 ? '' : clean(slice(a2, end(a2, [a1, t1]) || -1)).filter(p => !LABEL.test(p)).join('\n').trim(),
  };
}

// ---------------------------------------------------------------------------
// SAU HẠN NỘP: GỬI KẾT QUẢ READING/LISTENING + PHÂN TÍCH CÂU HỎI
// ---------------------------------------------------------------------------
/**
 * Với mỗi phần Reading/Listening đã hết hạn nộp (+ số giờ chờ trong Cấu hình):
 *  1. Gửi mỗi HS 1 email: điểm, mức độ, các câu sai kèm giải thích từ Teacher's Book (không cần tick Duyệt gửi)
 *  2. Phân tích câu hỏi của cả lớp (p, D theo nhóm 27%) vào sheet "Phân tích câu hỏi", gửi tóm tắt cho giáo viên
 * opts.analyzeNow: chỉ phân tích, không cần chờ hết hạn, không gửi email nào.
 */
// ---- Lưu trữ bài cũ ----------------------------------------------------------------------------
/**
 * Bài có hạn nộp quá (Số ngày theo dõi + 15) ngày và không còn việc gì (đã gửi kết quả / đã chấm / bỏ qua…)
 * được chuyển sang sheet "Lưu trữ nộp bài" (cùng cột). Sheet "Nộp bài" gọn lại nên mọi bước đọc/ghi nhanh hơn;
 * trang Học sinh, Bảng điểm và band trung bình vẫn đọc cả bài lưu trữ. Chạy ở lượt 2h sáng.
 */
const SH_ARCHIVE = 'Lưu trữ nộp bài';
function archiveCutoffMs_() { return Date.now() - (Math.max(getConfig_().days || 45, 45) + 15) * 86400000; }
function archiveOldSubmissions_() {
  const cutoff = archiveCutoffMs_();
  const t = readTable_(SH.SUB, SUB_HEADERS);
  const keep = [], move = [];
  t.rows.forEach(r => {
    const due = r[S['Hạn nộp']];
    const gs = String(r[S['Trạng thái chấm']] || '');
    const open = !r[S['Đã gửi lúc']] && /^Chờ|chờ duyệt|^Đã gửi lên web|email chưa gửi/.test(gs);
    if (move.length < 800 && due instanceof Date && due.getTime() < cutoff && !open) move.push(r); else keep.push(r);
  });
  if (!move.length) return '';
  const ss = SpreadsheetApp.getActive();
  const ar = ss.getSheetByName(SH_ARCHIVE) || ss.insertSheet(SH_ARCHIVE);
  if (ar.getLastRow() === 0) { ar.getRange(1, 1, 1, SUB_HEADERS.length).setValues([SUB_HEADERS]); styleHeader_(ar, SUB_HEADERS.length); }
  // Thứ tự ghi an toàn: chép sang lưu trữ trước, rồi ghi lại phần giữ, cuối cùng xoá đuôi (dừng giữa chừng chỉ có thể trùng, không mất)
  ar.getRange(ar.getLastRow() + 1, 1, move.length, SUB_HEADERS.length).setValues(move);
  const sh = rawSheet_(t);
  if (keep.length) sh.getRange(2, 1, keep.length, SUB_HEADERS.length).setValues(keep);
  sh.getRange(keep.length + 2, 1, move.length, SUB_HEADERS.length).clearContent();
  if (TABLE_MEMO_) delete TABLE_MEMO_[SH.SUB];
  return 'Chuyển ' + move.length + ' bài cũ sang sheet "' + SH_ARCHIVE + '"';
}
/** Các dòng đã lưu trữ (chỉ đọc). */
/** Dòng này đã nằm trong Lưu trữ? (chỉ đọc cột ID của Lưu trữ khi gặp bài tập cũ, 1 lần mỗi lượt) */
let ARCHIVED_IDS_ = null;
function isArchived_(rowId, due) {
  if (!(due instanceof Date) || due.getTime() >= Date.now() - 45 * 86400000) return false;
  if (!ARCHIVED_IDS_) {
    ARCHIVED_IDS_ = {};
    const sh = SpreadsheetApp.getActive().getSheetByName(SH_ARCHIVE);
    if (sh && sh.getLastRow() > 1) sh.getRange(2, S['Submission ID'] + 1, sh.getLastRow() - 1, 1).getValues().forEach(v => { ARCHIVED_IDS_[String(v[0])] = true; });
  }
  return !!ARCHIVED_IDS_[rowId];
}
function archiveRows_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(SH_ARCHIVE);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, SUB_HEADERS.length).getValues().map(fixScoreDate_);
}
/** Bài nộp đang theo dõi + bài lưu trữ, để xem lịch sử (chỉ đọc, không dùng chỉ số dòng để ghi). */
function subHistory_() { return readTable_(SH.SUB, SUB_HEADERS).rows.concat(archiveRows_()); }

function rlAfterDeadline_(opts) {
  opts = opts || {};
  ensureConfigRows_(); // hiện các thiết lập mới trong sheet Cấu hình (không cần chạy lại Cài đặt)
  const cfg = getConfig_();
  if (!opts.analyzeNow && !cfg.autoSendRL && !cfg.itemAnalysis) return '';
  const cwT = readTable_(SH.CW, CW_HEADERS);
  const subT = readTable_(SH.SUB, SUB_HEADERS);
  const keys = loadAnswerKeys_();
  const bands = loadBands_();
  let info = null;
  const formCache = opts.formCache || {};
  const now = Date.now();
  const st = { sent: 0, waitQuota: 0, analyzed: [], notes: [] };

  for (let ci = 0; ci < cwT.rows.length; ci++) {
    if (timeUp_()) break;
    const cw = cwT.rows[ci];
    if (cw[C['Chấm tự động']] !== true) continue;
    const due = cw[C['Hạn nộp']];
    if (!opts.analyzeNow) {
      if (!(due instanceof Date) || now < due.getTime() + cfg.rlDelayH * 3600e3) continue;
      if (now - due.getTime() > cfg.days * 86400e3) continue;
    }
    const comps = componentsOf_(cw).filter(s => /^Reading|^Listening/.test(s));
    for (let j = 0; j < comps.length; j++) {
      const skill = comps[j];
      const k = /^Listening/.test(skill) ? 'L' : 'R';
      const src = rlSource_(cw, skill);
      if (!src.keyCode || !keys[src.keyCode]) continue;
      // Bài giao trước khi có tính năng này: đọc lại Teacher's Book trong thư mục bài (1 lần)
      if (!(cwData_(cw).info || {})[k]) { backfillTeacherInfo_(cwT, ci, k, src.keyCode); info = null; }
      if (!info) info = loadKeyInfo_();
      const ctx = {
        cw, skill, k, key: keys[src.keyCode], info: info[src.keyCode] || {},
        scale: (cwData_(cw).scales || {})[k] || [], formUrl: src.formUrl,
      };
      // Không có gì đổi trong bài nộp của phần này kể từ lần xem trước: khỏi mở lại Form (mỗi lần mở mất vài
      // chục giây; 08/12 bước này mất 150–220s mỗi lượt dù không có gì để gửi). Vẫn xem lại sau RL_RECHECK_MS.
      const fp = rlFingerprint_(subT, cw, skill);
      const chk = (cwData_(cw).rlCheck || {})[k];
      if (!opts.analyzeNow && chk && chk.fp === fp && now - chk.at < RL_RECHECK_MS) continue;
      try {
        if (cfg.autoSendRL && !opts.analyzeNow) sendRLResults_(subT, ctx, bands, formCache, cfg, st);
        if ((cfg.itemAnalysis || opts.analyzeNow) && src.formUrl) {
          const a = analyzeItems_(cwT, ci, ctx, subT, formCache, cfg, !opts.analyzeNow);
          if (a) st.analyzed.push(a);
        }
        if (!timeUp_()) {
          const d = cwData_(cwT.rows[ci]);
          d.rlCheck = d.rlCheck || {};
          d.rlCheck[k] = { fp: rlFingerprint_(subT, cwT.rows[ci], skill), at: Date.now() };
          saveCwData_(cwT, ci, d);
        }
      } catch (e) {
        log_('Lỗi gửi kết quả/phân tích ' + cw[C['Tiêu đề']] + ' - ' + skill, e.stack || e.message);
        st.notes.push(cw[C['Tiêu đề']] + ' – ' + skill + ': ' + e.message);
      }
    }
  }
  const parts = [];
  if (st.sent) parts.push('Đã gửi kết quả R/L cho ' + st.sent + ' HS');
  if (st.waitQuota) parts.push(st.waitQuota + ' email chờ ngày mai (hết hạn mức Gmail)');
  if (st.analyzed.length) parts.push('Phân tích câu hỏi: ' + st.analyzed.join('; '));
  if (st.notes.length) parts.push('Lỗi: ' + st.notes.join('; '));
  if (opts.analyzeNow && !st.analyzed.length) parts.push('Chưa có bài nào để phân tích (cần bài có Form + đáp án và có HS đã làm).');
  return parts.join('\n');
}

/** Sau bao lâu thì xem lại một phần R/L dù bài nộp không đổi (HS có thể sửa câu trả lời trên Form). */
const RL_RECHECK_MS = 6 * 3600e3;

/** Dấu vết bài nộp của một phần R/L: đổi khi có HS nộp, chấm, gửi kết quả hoặc đổi trạng thái. */
function rlFingerprint_(subT, cw, skill) {
  const cwId = String(cw[C['CourseWork ID']]);
  const parts = [];
  subT.rows.forEach(r => {
    if (String(r[S['CourseWork ID']]) !== cwId || String(r[S['Kỹ năng']]) !== skill) return;
    const t = r[S['Nộp lúc']];
    parts.push([r[S['Email']], r[S['Trạng thái']], t instanceof Date ? t.getTime() : t,
      r[S['Trạng thái chấm']], r[S['Đã gửi lúc']] ? 1 : 0].join('|'));
  });
  const str = parts.sort().join('\n');
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return parts.length + ':' + (h >>> 0).toString(36);
}

/** Gửi email kết quả cho HS đã làm phần R/L này và chưa được gửi. */
function sendRLResults_(subT, ctx, bands, formCache, cfg, st) {
  const cwId = String(ctx.cw[C['CourseWork ID']]);
  const pending = [];
  for (let i = 0; i < subT.rows.length; i++) {
    const r = subT.rows[i];
    if (String(r[S['CourseWork ID']]) !== cwId || String(r[S['Kỹ năng']]) !== ctx.skill) continue;
    if (r[S['Đã gửi lúc']] || !r[S['Email']] || String(r[S['Trạng thái chấm']]) !== 'Đã chấm') continue;
    pending.push(i);
  }
  if (!pending.length) return;
  const fr = ctx.formUrl ? getFormResponses_(ctx.formUrl, formCache) : null;
  for (let p = 0; p < pending.length; p++) {
    if (timeUp_()) return;
    const i = pending[p], r = subT.rows[i];
    let answers = null;
    if (fr) {
      const resp = fr[String(r[S['Email']]).toLowerCase()];
      if (!resp) continue;
      answers = resp.answers;
      // Chấm lại theo câu trả lời mới nhất trên Form (HS có thể đã sửa sau lần chấm trước)
      const res = scoreAnswers_(answers, ctx.key);
      const b = toBand_(bands, ctx.skill, res.correct, res.total);
      writeGrade_(subT, i, rlGradeResult_(res, b, false));
    }
    if (MailApp.getRemainingDailyQuota() < 3) { st.waitQuota++; continue; }
    const mail = rlResultEmail_(r, ctx, answers, cfg);
    MailApp.sendEmail({ to: r[S['Email']], subject: mail.subject, body: mail.text, htmlBody: mail.html, name: cfg.teacherName || undefined });
    r[S['Duyệt gửi']] = true;
    r[S['Đã gửi lúc']] = new Date();
    subT.sh.getRange(i + 2, S['Duyệt gửi'] + 1, 1, 2).setValues([[true, r[S['Đã gửi lúc']]]]);
    st.sent++;
  }
}

/** Kết quả chấm R/L để ghi vào sheet Nộp bài. */
function rlGradeResult_(res, b, usedAI) {
  const wrong = res.wrong.slice(0, 25).map(w => 'Câu ' + w.q + ': "' + (w.given || '—') + '" → ' + w.expected).join('; ');
  return {
    score: res.correct + '/' + res.total, band: b.band,
    summary: (res.wrong.length ? 'Sai ' + res.wrong.length + ' câu. ' + wrong : 'Đúng tất cả!') +
      (b.scaled ? ' (band quy đổi theo tỉ lệ /40)' : '') + (usedAI ? ' [AI đọc đáp án từ file — nên kiểm tra lại]' : ''),
    status: 'Đã chấm', stamp: true, usedAI,
  };
}

/** "Hartley|HARTLEY" -> "Hartley (chấp nhận: HARTLEY)" */
function displayKey_(k) {
  const alts = String(k).split('|').map(x => x.trim()).filter(String);
  return alts[0] + (alts.length > 1 ? ' (chấp nhận: ' + alts.slice(1).join(' / ') + ')' : '');
}

// Bảng màu giống web IELTS Writing Checker (xanh pastel + xanh đậm)
const EM = {
  bg: '#f3f6f4', surface: '#ffffff', brand: '#cdebd8', onBrand: '#1b4332', primary: '#2d6a4f', soft: '#f1faf4',
  border: '#cfe8d8', text: '#1c1917', muted: '#57534e', success: '#065f46', successSoft: '#ecfdf5',
  danger: '#991b1b', dangerSoft: '#fef2f2', warning: '#78350f', warningSoft: '#fffbeb', grey: '#e7e5e4',
  font: 'Arial,Helvetica,sans-serif', serif: 'Georgia,\'Times New Roman\',serif',
};

// ---- Khung email dùng chung (bảng màu EM) ----
function emPill_(txt, fg, bg) {
  return '<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:' + bg + ';color:' + fg +
    ';font-size:13px;font-weight:bold;font-family:' + EM.font + ';white-space:nowrap">' + txt + '</span>';
}
/** Dải đầu email: nhãn nhỏ, tiêu đề chữ có chân, dòng phụ (đã esc sẵn). */
function emHeader_(kicker, title, sub) {
  return '<tr><td style="background:' + EM.brand + ';padding:22px 28px;border-radius:12px 12px 0 0">' +
    '<div style="font-family:' + EM.font + ';font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:' + EM.onBrand + ';opacity:.8">' + kicker + '</div>' +
    '<div style="font-family:' + EM.serif + ';font-size:24px;line-height:1.3;color:' + EM.onBrand + ';margin-top:4px">' + title + '</div>' +
    (sub ? '<div style="font-family:' + EM.font + ';font-size:13px;color:' + EM.onBrand + ';margin-top:2px">' + sub + '</div>' : '') + '</td></tr>';
}
/** 1 dòng nội dung có lề chuẩn. */
function emRow_(inner, pad) {
  return '<tr><td style="padding:' + (pad || '16px 28px 0') + ';font-family:' + EM.font + ';font-size:15px;line-height:1.6;color:' + EM.text + '">' + inner + '</td></tr>';
}
function emH2_(txt) {
  return '<tr><td style="padding:22px 28px 4px;font-family:' + EM.serif + ';font-size:19px;color:' + EM.onBrand + '">' + txt + '</td></tr>';
}
/** Hộp ghi chú: kind = 'info' | 'warn' | 'danger' | 'ok'. */
function emBox_(inner, kind) {
  const c = { info: [EM.onBrand, EM.soft, EM.primary], warn: [EM.warning, EM.warningSoft, '#d97706'], danger: [EM.danger, EM.dangerSoft, EM.danger], ok: [EM.success, EM.successSoft, EM.success] }[kind || 'info'];
  return '<div style="background:' + c[1] + ';border-left:4px solid ' + c[2] + ';border-radius:0 8px 8px 0;padding:12px 14px;font-family:' + EM.font +
    ';font-size:13px;line-height:1.6;color:' + c[0] + '">' + inner + '</div>';
}
/** Thẻ viền xanh nhạt. */
function emCard_(inner, bg) {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ' + EM.border + ';border-radius:12px' +
    (bg ? ';background:' + bg : '') + '"><tr><td style="padding:14px 16px">' + inner + '</td></tr></table>';
}
function emButton_(href, label) {
  return '<a href="' + esc_(href) + '" style="display:inline-block;background:' + EM.primary + ';color:#ffffff;text-decoration:none;font-family:' + EM.font +
    ';font-size:14px;font-weight:bold;padding:10px 18px;border-radius:8px">' + label + '</a>';
}
/** Các ô số liệu: [{ v, label, color }] */
function emStats_(items) {
  const w = Math.floor(100 / items.length);
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' + items.map(x =>
    '<td width="' + w + '%" style="padding:4px" valign="top"><div style="background:' + EM.soft + ';border:1px solid ' + EM.border + ';border-radius:10px;padding:12px 10px;text-align:center">' +
    '<div style="font-family:' + EM.serif + ';font-size:26px;line-height:1.1;font-weight:bold;color:' + (x.color || EM.primary) + '">' + x.v + '</div>' +
    '<div style="font-family:' + EM.font + ';font-size:12px;color:' + EM.muted + ';margin-top:4px">' + x.label + '</div></div></td>').join('') + '</tr></table>';
}
function emSign_(teacher, line) {
  return '<tr><td style="padding:22px 28px 26px;font-family:' + EM.font + ';font-size:15px;line-height:1.6;color:' + EM.text + '">' + (line || 'Cố gắng lên nhé!') + '<br>' +
    '<span style="font-family:' + EM.serif + ';font-size:17px;color:' + EM.onBrand + '">' + esc_(teacher) + '</span></td></tr>';
}
/** Bọc nội dung thành email HTML hoàn chỉnh. */
function emShell_(body, preheader, footer, width) {
  return '<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
    '<body style="margin:0;padding:0;background:' + EM.bg + '"><div style="display:none;max-height:0;overflow:hidden;opacity:0">' + esc_(preheader || '') + '</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:' + EM.bg + '"><tr><td align="center" style="padding:20px 10px">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:' + (width || 600) + 'px;background:' + EM.surface + ';border-radius:12px;border:1px solid ' + EM.border + '">' +
    body + '</table>' +
    (footer ? '<div style="font-family:' + EM.font + ';font-size:12px;color:' + EM.muted + ';margin-top:12px">' + footer + '</div>' : '') +
    '</td></tr></table></body></html>';
}
/** Văn bản nhiều dòng -> HTML: dòng bắt đầu bằng -, •, * thành gạch đầu dòng. */
function emText_(s) {
  const lines = String(s || '').split('\n'), out = [];
  let list = [];
  const flush = () => { if (list.length) { out.push('<ul style="margin:6px 0 6px 18px;padding:0">' + list.join('') + '</ul>'); list = []; } };
  lines.forEach(l => {
    const t = l.trim();
    if (!t) { flush(); return; }
    const m = t.match(/^[-•*]\s+(.*)$/);
    if (m) list.push('<li style="margin:2px 0">' + esc_(m[1]) + '</li>');
    else { flush(); out.push('<div style="margin:4px 0">' + esc_(t) + '</div>'); }
  });
  flush();
  return out.join('');
}

/** Email kết quả chung (Speaking, Writing chấm bằng AI, bài không có đáp án). Trả về { subject, html, text }. */
function feedbackEmail_(r, cfg, hasPdf) {
  const teacher = cfg.teacherName || 'Thầy/cô';
  const student = String(r[S['Học sinh']]), title = String(r[S['Bài tập']]).trim(), skill = String(r[S['Kỹ năng']]), cls = String(r[S['Lớp']]);
  const band = r[S['Band']] !== '' && r[S['Band']] !== null ? String(r[S['Band']]) : '';
  const score = String(r[S['Điểm']] || '');
  const summary = String(r[S['Nhận xét tóm tắt']] || '');
  let body = emHeader_('Kết quả ' + esc_(skill), esc_(title), esc_(cls));
  body += emRow_('Chào <b>' + esc_(student) + '</b>,<br>' + esc_(teacher) + ' gửi em kết quả bài <b>' + esc_(title) + ' – ' + esc_(skill) + '</b>.', '24px 28px 8px');
  if (band || score) {
    const big = band ? 'Band ' + band : score;
    body += emRow_(emCard_('<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
      '<td style="font-family:' + EM.serif + ';font-size:40px;line-height:1;color:' + EM.primary + ';font-weight:bold">' + esc_(big) + '</td>' +
      '<td align="right" valign="middle" style="font-family:' + EM.font + ';font-size:13px;color:' + EM.muted + '">' +
      (band && score ? 'Điểm: <b style="color:' + EM.text + '">' + esc_(score) + '</b>' : '') + '</td></tr></table>', EM.soft), '8px 28px 4px');
  }
  if (summary.trim()) {
    body += emH2_('Nhận xét');
    body += emRow_('<div style="font-size:14px;line-height:1.65">' + emText_(summary) + '</div>', '4px 28px 0');
  }
  if (hasPdf) body += emRow_(emBox_('<b>Nhận xét chi tiết</b> nằm trong file PDF đính kèm. Em đọc kỹ từng góp ý và sửa lại bài nhé.'), '18px 28px 0');
  body += emSign_(teacher);
  const html = emShell_(body, (band ? 'Band ' + band : score) + ' – ' + title + ' ' + skill, 'Email tự động từ hệ thống bài tập lớp ' + esc_(cls) + '.');
  const text = ['Chào ' + student + ',', '', teacher + ' gửi em kết quả bài ' + title + ' – ' + skill + ' (' + cls + ').'];
  if (score) text.push('Điểm: ' + score);
  if (band) text.push('Band: ' + band);
  if (summary.trim()) text.push('', summary);
  if (hasPdf) text.push('', 'Nhận xét chi tiết trong file PDF đính kèm.');
  text.push('', 'Cố gắng lên nhé!', teacher);
  return { subject: '[Kết quả] ' + title + ' – ' + skill + (band ? ': Band ' + band : score ? ': ' + score : ''), html, text: text.join('\n') };
}

/** Email nhắc nộp bài. g = { name, items: [{ r, kind, link }] }. Trả về { subject, html, text }. */
function reminderEmail_(g, cfg, tz, now) {
  const teacher = cfg.teacherName || 'Thầy/cô';
  const n = g.items.length, late = g.items.filter(x => x.kind === 'late').length;
  const items = g.items.slice().sort((a, b) => a.r[S['Hạn nộp']] - b.r[S['Hạn nộp']]);
  const left = due => {
    const h = Math.max(0, (due.getTime() - now) / 3600e3);
    return h < 1 ? 'còn dưới 1 giờ' : h < 48 ? 'còn ' + Math.floor(h) + ' giờ' : 'còn ' + Math.floor(h / 24) + ' ngày';
  };
  let body = emHeader_('Nhắc nộp bài', 'Em còn ' + n + ' bài chưa nộp', late ? '<b>' + late + '</b> bài đã quá hạn' : 'Sắp đến hạn nộp');
  body += emRow_('Chào <b>' + esc_(g.name) + '</b>,<br>Trên Google Classroom em còn ' + (n > 1 ? 'các bài' : 'bài') + ' sau chưa nộp:', '24px 28px 4px');
  items.forEach(x => {
    const due = x.r[S['Hạn nộp']];
    const tag = x.kind === 'late' ? emPill_('Đã quá hạn', EM.danger, EM.dangerSoft) : emPill_(left(due), EM.warning, EM.warningSoft);
    const formNote = x.state && x.state.formDone
      ? '<div style="font-family:' + EM.font + ';font-size:13px;color:' + EM.danger + ';margin-top:6px"><b>Em đã làm bài trên Form nhưng chưa bấm "Nộp bài" trên Classroom</b> — bài vẫn đang tính là chưa nộp.</div>' : '';
    body += emRow_(emCard_('<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
      '<td valign="top"><div style="font-family:' + EM.serif + ';font-size:17px;font-weight:bold;color:' + EM.onBrand + '">' +
      (x.link ? '<a href="' + esc_(x.link) + '" style="color:' + EM.onBrand + ';text-decoration:none">' + esc_(x.r[S['Bài tập']]) + '</a>' : esc_(x.r[S['Bài tập']])) + '</div>' +
      '<div style="font-family:' + EM.font + ';font-size:13px;color:' + EM.muted + ';margin-top:2px">' + esc_(x.r[S['Lớp']]) + ' · hạn ' + Utilities.formatDate(due, tz, 'HH:mm dd/MM') + '</div></td>' +
      '<td align="right" valign="top">' + tag + '</td></tr></table>' + formNote, x.kind === 'late' ? EM.dangerSoft : ''), '10px 28px 0');
  });
  body += emRow_(emBox_('Làm xong em nhớ bấm <b>Nộp bài (Turn in)</b> trên Classroom. Bài chỉ được tính là đã nộp khi có trạng thái <i>Đã nộp</i>.'), '18px 28px 0');
  body += emRow_(emButton_(items.length === 1 && items[0].link ? items[0].link : 'https://classroom.google.com', 'Mở Google Classroom'), '18px 28px 0');
  body += emSign_(teacher, 'Cố lên nhé!');
  const html = emShell_(body, 'Em còn ' + n + ' bài chưa nộp' + (late ? ' (' + late + ' bài đã quá hạn)' : ''), 'Email tự động từ hệ thống bài tập IELTS.');
  const text = ['Chào ' + g.name + ',', '', 'Em còn bài tập chưa nộp trên Google Classroom:'];
  items.forEach(x => text.push('- ' + x.r[S['Bài tập']] + ' (' + x.r[S['Lớp']] + ') – hạn ' + Utilities.formatDate(x.r[S['Hạn nộp']], tz, 'HH:mm dd/MM') +
    (x.kind === 'late' ? ' (đã quá hạn)' : '') + (x.state && x.state.formDone ? ' — em đã làm Form nhưng CHƯA bấm Nộp trên Classroom' : '')));
  text.push('', 'Làm xong em nhớ bấm Nộp bài (Turn in) nhé.', '', teacher);
  return { subject: '[Nhắc nộp bài] ' + (late ? n + ' bài cần nộp, ' + late + ' bài đã quá hạn' : n + ' bài tập IELTS cần hoàn thành'), html, text: text.join('\n') };
}

/** Báo cáo ngày cho giáo viên. Trả về { subject, html }. */
function teacherReportEmail_(cfg, tz, recent, subs, pending, webPending, errors, health, todo) {
  const date = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy');
  const sheetUrl = SpreadsheetApp.getActive().getUrl();
  let body = emHeader_('Báo cáo ngày', esc_(date), 'IELTS Classroom Portal');
  if (health && !health.ok) {
    body += emRow_(emBox_('<b>Hệ thống cần bạn xử lý:</b><ul style="margin:6px 0 0 18px;padding:0">' +
      health.problems.map(x => '<li style="margin:2px 0">' + esc_(x) + '</li>').join('') + '</ul>', 'danger'), '20px 24px 0');
  }
  body += emRow_(emStats_([
    { v: pending, label: 'bài AI chấm<br>chờ bạn duyệt', color: pending ? EM.warning : EM.primary },
    { v: webPending, label: 'bài Writing<br>chờ chấm trên web', color: webPending ? EM.warning : EM.primary },
    { v: errors, label: 'bài<br>chấm lỗi', color: errors ? EM.danger : EM.primary },
  ]), '20px 24px 0');
  body += emRow_((cfg.writingAppUrl ? emButton_(cfg.writingAppUrl + '#/lop', 'Mở IELTS Classroom Portal') + ' &nbsp; ' : '') + '<a href="' + esc_(sheetUrl) + '" style="font-family:' + EM.font + ';font-size:14px;color:' + EM.primary + ';font-weight:bold">Mở Google Sheet →</a>' + (webPending && cfg.writingAppUrl ? ' &nbsp; <a href="' + esc_(cfg.writingAppUrl + '#/admin') +
    '" style="font-family:' + EM.font + ';font-size:14px;color:' + EM.primary + ';font-weight:bold">Mở hàng chờ chấm Writing →</a>' : ''), '16px 28px 0');
  if (todo) body += todoEmailSection_(todo);
  body += emH2_('Bài tập có hạn trong ±7 ngày');
  if (!recent.length) body += emRow_('<span style="color:' + EM.muted + ';font-size:14px">Không có bài tập nào.</span>', '4px 28px 0');
  const now = Date.now();
  recent.forEach(w => {
    const missing = subs.filter(s => s[S['CourseWork ID']] === w[C['CourseWork ID']] &&
      [STATUS.NOT_YET, STATUS.MISSING].indexOf(s[S['Trạng thái']]) >= 0).map(s => s[S['Học sinh']])
      .filter((x, k, arr) => arr.indexOf(x) === k);
    const past = w[C['Hạn nộp']].getTime() <= now;
    const tag = past ? emPill_('Đã hết hạn', EM.muted, EM.grey) : emPill_('Đang mở', EM.success, EM.successSoft);
    const num = (v, lbl, col) => '<span style="font-weight:bold;color:' + col + '">' + v + '</span> ' + lbl;
    body += emRow_(emCard_('<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
      '<td valign="top"><div style="font-family:' + EM.serif + ';font-size:16px;font-weight:bold;color:' + EM.onBrand + '">' +
      (w[C['Link']] ? '<a href="' + esc_(w[C['Link']]) + '" style="color:' + EM.onBrand + ';text-decoration:none">' + esc_(w[C['Tiêu đề']]) + '</a>' : esc_(w[C['Tiêu đề']])) + '</div>' +
      '<div style="font-family:' + EM.font + ';font-size:12px;color:' + EM.muted + ';margin-top:2px">' + esc_(w[C['Lớp']]) + ' · hạn ' +
      Utilities.formatDate(w[C['Hạn nộp']], tz, 'dd/MM HH:mm') + '</div></td><td align="right" valign="top">' + tag + '</td></tr></table>' +
      '<div style="font-family:' + EM.font + ';font-size:13px;color:' + EM.text + ';margin-top:8px">' +
      num(w[C['Đã nộp']], 'đã nộp', EM.success) + ' &nbsp;·&nbsp; ' + num(w[C['Nộp muộn']], 'muộn', EM.warning) + ' &nbsp;·&nbsp; ' +
      num(w[C['Chưa nộp']], 'chưa nộp', Number(w[C['Chưa nộp']]) ? EM.danger : EM.muted) + '</div>' +
      (missing.length ? '<div style="font-family:' + EM.font + ';font-size:13px;color:' + EM.muted + ';margin-top:6px;line-height:1.5">Chưa nộp: <span style="color:' + EM.text + '">' +
        esc_(missing.join(', ')) + '</span></div>' : '')), '10px 28px 0');
  });
  body += '<tr><td style="padding:0 0 24px"></td></tr>';
  return { subject: '[IELTS Classroom Portal] Báo cáo ngày ' + Utilities.formatDate(new Date(), tz, 'dd/MM'), html: emShell_(body, pending + ' bài chờ duyệt · ' + webPending + ' chờ chấm Writing · ' + errors + ' lỗi', 'Báo cáo tự động lúc ' + Utilities.formatDate(new Date(), tz, 'HH:mm dd/MM') + '.') };
}

/** Mục "Việc cần làm hôm nay" trong email báo cáo sáng (rỗng nếu không có việc gì). */
function todoEmailSection_(todo) {
  const groups = [
    ['Chờ bạn duyệt (AI đã chấm)', todo.review, x => x.student + ' — ' + x.title + ' · ' + x.skill],
    ['Writing chờ chấm trên web', todo.web, x => x.student + ' — ' + x.title],
    ['Cần xem tay', todo.manual, x => x.student + ' — ' + x.title + ' · ' + x.skill + ': ' + x.status.replace(/^(Lỗi[^:]*:|Bỏ qua:)\s*/, '').slice(0, 90)],
    ['Đã làm Form nhưng chưa bấm Nộp (đã nhắc HS)', todo.formPending, x => x.student + ' — ' + x.title],
    ['Nộp thiếu quá ' + INCOMPLETE_REPORT_DAYS + ' ngày chưa sửa (đã báo HS, thầy nhắc trên lớp)', todo.incompleteOld || [],
      x => x.student + ' — ' + x.title + ' · ' + x.skill + ' (' + x.days + ' ngày)'],
  ].filter(g => g[1].length);
  if (!groups.length) return emH2_('Việc cần làm hôm nay') + emRow_('<span style="color:' + EM.success + ';font-size:14px">Không có việc gì cần xử lý.</span>', '4px 28px 0');
  let html = emH2_('Việc cần làm hôm nay');
  groups.forEach(g => {
    const list = g[1].slice(0, 12).map(x => '<li style="margin:2px 0">' + esc_(g[2](x)) + '</li>').join('') +
      (g[1].length > 12 ? '<li style="margin:2px 0;color:' + EM.muted + '">… và ' + (g[1].length - 12) + ' bài khác</li>' : '');
    html += emRow_('<div style="font-family:' + EM.font + ';font-size:14px;font-weight:bold;color:' + EM.text + '">' + esc_(g[0]) + ' (' + g[1].length + ')</div>' +
      '<ul style="font-family:' + EM.font + ';font-size:13px;color:' + EM.text + ';margin:4px 0 0 18px;padding:0;line-height:1.5">' + list + '</ul>', '10px 28px 0');
  });
  return html;
}

/** Email kết quả R/L cho 1 HS: điểm, mức độ, bảng đúng/sai từng câu, các câu sai + giải thích. Trả về { subject, html, text }. */
function rlResultEmail_(r, ctx, answers, cfg) {
  const teacher = cfg.teacherName || 'Thầy/cô';
  const name = SKILL_NAMES[ctx.k];
  const student = String(r[S['Học sinh']]);
  const title = String(r[S['Bài tập']]).trim();
  const cls = String(r[S['Lớp']]);
  let res = null, correct = null, total = Object.keys(ctx.key).length;
  if (answers) { res = scoreAnswers_(answers, ctx.key); correct = res.correct; total = res.total; }
  else {
    const m = String(r[S['Điểm']]).match(/^(\d+)\s*\/\s*(\d+)/);
    if (m) { correct = Number(m[1]); total = Number(m[2]); }
  }
  const scoreTxt = correct !== null ? correct + '/' + total : String(r[S['Điểm']]);
  const lvl = correct === null ? null : scaleLevel_(ctx.scale, correct, total);
  const lvlIdx = lvl ? ctx.scale.map(x => x[2]).indexOf(lvl.label) : -1;
  const lvlColor = [[EM.success, EM.successSoft], [EM.primary, EM.soft], [EM.warning, EM.warningSoft], [EM.danger, EM.dangerSoft]][Math.min(Math.max(lvlIdx, 0), 3)];
  const pill = emPill_;
  const wrong = res ? res.wrong : null;
  const blank = wrong ? wrong.filter(w => !String(w.given).trim()).length : 0;
  const pct = correct !== null && total ? Math.round(correct * 100 / total) : 0;

  // Phần đầu + điểm
  let body = '';
  body += emHeader_('Kết quả ' + esc_(name), esc_(title), esc_(cls));
  body += '<tr><td style="padding:24px 28px 8px;font-family:' + EM.font + ';font-size:15px;line-height:1.6;color:' + EM.text + '">' +
    'Chào <b>' + esc_(student) + '</b>,<br>' + esc_(teacher) + ' gửi em kết quả phần <b>' + esc_(name) + '</b> của bài <b>' + esc_(title) + '</b>.</td></tr>';
  body += '<tr><td style="padding:8px 28px 4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:' + EM.soft +
    ';border:1px solid ' + EM.border + ';border-radius:12px"><tr><td style="padding:18px 20px">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td style="font-family:' + EM.serif + ';font-size:44px;line-height:1;color:' + EM.primary + ';font-weight:bold">' + esc_(scoreTxt) +
    '<span style="font-family:' + EM.font + ';font-size:14px;color:' + EM.muted + ';font-weight:normal"> câu đúng</span></td>' +
    '<td align="right" valign="middle">' + (lvl ? pill(esc_(lvl.label), lvlColor[0], '#ffffff') +
      '<div style="font-family:' + EM.font + ';font-size:12px;color:' + EM.muted + ';margin-top:6px">mức ' + esc_(lvl.range) + ' câu</div>'
      : (r[S['Band']] !== '' ? pill('Band ' + esc_(r[S['Band']]), EM.primary, '#ffffff') +
        '<div style="font-family:' + EM.font + ';font-size:12px;color:' + EM.muted + ';margin-top:6px">quy đổi tham khảo</div>' : '')) + '</td>' +
    '</tr></table>';
  if (correct !== null) {
    body += '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:14px"><tr>' +
      (pct > 0 ? '<td width="' + pct + '%" style="background:' + EM.primary + ';height:8px;border-radius:4px 0 0 4px;font-size:0;line-height:0">&nbsp;</td>' : '') +
      (pct < 100 ? '<td style="background:' + EM.grey + ';height:8px;border-radius:0 4px 4px 0;font-size:0;line-height:0">&nbsp;</td>' : '') + '</tr></table>';
  }
  if (wrong) {
    body += '<div style="font-family:' + EM.font + ';font-size:13px;color:' + EM.muted + ';margin-top:10px">' +
      '<span style="color:' + EM.success + ';font-weight:bold">' + correct + ' đúng</span> &nbsp;·&nbsp; ' +
      '<span style="color:' + (wrong.length - blank ? EM.danger : EM.muted) + ';font-weight:bold">' + (wrong.length - blank) + ' sai</span>' +
      (blank ? ' &nbsp;·&nbsp; <span style="font-weight:bold">' + blank + ' bỏ trống</span>' : '') + '</div>';
  }
  body += '</td></tr></table></td></tr>';

  // Bảng đúng/sai từng câu
  if (res) {
    const wrongSet = {};
    res.wrong.forEach(w => { wrongSet[w.q] = w; });
    const qs = Object.keys(ctx.key).sort((a, b) => Number(a) - Number(b));
    let cells = '', grid = '';
    qs.forEach((q, i) => {
      const w = wrongSet[q];
      const bg = !w ? EM.successSoft : String(w.given).trim() ? EM.dangerSoft : EM.grey;
      const fg = !w ? EM.success : String(w.given).trim() ? EM.danger : EM.muted;
      const mark = !w ? '&#10003;' : String(w.given).trim() ? '&#10007;' : '&ndash;';
      cells += '<td align="center" style="padding:3px"><div style="background:' + bg + ';color:' + fg + ';border-radius:8px;padding:6px 0;font-family:' + EM.font +
        ';font-size:12px;line-height:1.3"><b>' + esc_(q) + '</b><br>' + mark + '</div></td>';
      if ((i + 1) % 7 === 0 || i === qs.length - 1) {
        for (let k = (i + 1) % 7 ? (i + 1) % 7 : 7; k < 7; k++) cells += '<td style="padding:3px"></td>';
        grid += '<tr>' + cells + '</tr>'; cells = '';
      }
    });
    body += '<tr><td style="padding:16px 28px 0"><div style="font-family:' + EM.font + ';font-size:13px;font-weight:bold;color:' + EM.onBrand +
      ';margin-bottom:6px">Bài làm của em</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed">' + grid + '</table></td></tr>';
  }

  // Các câu sai + giải thích
  if (wrong && !wrong.length) {
    body += '<tr><td style="padding:18px 28px 0"><div style="background:' + EM.successSoft + ';border-radius:12px;padding:16px 18px;font-family:' + EM.font +
      ';font-size:15px;color:' + EM.success + '"><b>Em làm đúng tất cả các câu. Rất tốt!</b><br><span style="font-size:13px">Giữ phong độ này ở bài sau nhé.</span></div></td></tr>';
  } else if (wrong) {
    body += '<tr><td style="padding:22px 28px 4px;font-family:' + EM.serif + ';font-size:19px;color:' + EM.onBrand + '">Các câu cần xem lại (' + wrong.length + ')</td></tr>';
    wrong.forEach(w => {
      const isBlank = !String(w.given).trim();
      const ex = ctx.info[w.q] && ctx.info[w.q].text ? String(ctx.info[w.q].text) : '';
      let rows = '';
      ex.split('\n').filter(String).forEach(line => {
        const k = line.indexOf(': ');
        const label = k > 0 && k < 40 ? line.slice(0, k) : '';
        const val = label ? line.slice(k + 2) : line;
        if (/^Bẫy/i.test(label)) {
          rows += '<tr><td style="padding:10px 0 0"><div style="background:' + EM.warningSoft + ';border-radius:8px;padding:10px 12px;font-family:' + EM.font +
            ';font-size:13px;line-height:1.55;color:' + EM.warning + '"><b>' + esc_(label) + '</b><br>' + esc_(val) + '</div></td></tr>';
        } else {
          rows += '<tr><td style="padding:8px 0 0;font-family:' + EM.font + '">' + (label ? '<div style="font-size:11px;letter-spacing:.5px;text-transform:uppercase;color:' +
            EM.primary + ';font-weight:bold">' + esc_(label) + '</div>' : '') + '<div style="font-size:14px;line-height:1.55;color:' + EM.text + '">' + esc_(val) + '</div></td></tr>';
        }
      });
      if (!rows) rows = '<tr><td style="padding:6px 0 0;font-family:' + EM.font + ';font-size:13px;color:' + EM.muted + '">Câu này sẽ được chữa trên lớp.</td></tr>';
      body += '<tr><td style="padding:10px 28px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ' + EM.border +
        ';border-radius:12px"><tr><td style="padding:14px 16px">' +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
        '<td style="font-family:' + EM.serif + ';font-size:17px;color:' + EM.onBrand + ';font-weight:bold">Câu ' + esc_(w.q) + '</td>' +
        '<td align="right">' + pill(isBlank ? 'Bỏ trống' : 'Em chọn: ' + esc_(w.given), isBlank ? EM.muted : EM.danger, isBlank ? EM.grey : EM.dangerSoft) + ' ' +
        pill('Đáp án: ' + esc_(displayKey_(w.expected)), EM.success, EM.successSoft) + '</td></tr></table>' +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:6px">' + rows + '</table>' +
        '</td></tr></table></td></tr>';
    });
    body += '<tr><td style="padding:18px 28px 0"><div style="background:' + EM.soft + ';border-left:4px solid ' + EM.primary + ';border-radius:0 8px 8px 0;padding:12px 14px;font-family:' +
      EM.font + ';font-size:13px;line-height:1.6;color:' + EM.onBrand + '"><b>Cách xem lại bài hiệu quả</b><br>1. Mở lại đề, tìm đúng đoạn ở dòng <i>Vị trí</i>.<br>' +
      '2. Gạch chân cặp từ ở dòng <i>Paraphrase</i>.<br>3. Đọc phần <i>Bẫy</i> để biết vì sao mình chọn nhầm.</div></td></tr>';
  } else {
    body += '<tr><td style="padding:16px 28px 0;font-family:' + EM.font + ';font-size:14px;color:' + EM.text + '">' + esc_(r[S['Nhận xét tóm tắt']]) + '</td></tr>';
  }

  // Lời chào + chân email
  body += emSign_(teacher);
  const preheader = 'Em được ' + scoreTxt + (lvl ? ' – mức ' + lvl.label : '') + (wrong && wrong.length ? '. Xem giải thích ' + wrong.length + ' câu cần xem lại.' : '.');
  const html = emShell_(body, preheader, 'Email tự động từ hệ thống bài tập lớp ' + esc_(cls) + '.');

  // Bản chữ thường (cho ứng dụng email không hiển thị HTML)
  const text = ['Chào ' + student + ',', '', teacher + ' gửi em kết quả phần ' + name + ' bài ' + title + ' (' + cls + ').',
    'Điểm: ' + scoreTxt + (lvl ? ' – mức ' + lvl.label : '')];
  if (wrong && wrong.length) {
    text.push('', 'Các câu cần xem lại:');
    wrong.forEach(w => {
      text.push('', 'Câu ' + w.q + ' – Em trả lời: ' + (String(w.given).trim() || '(bỏ trống)') + ' · Đáp án: ' + displayKey_(w.expected));
      const ex = ctx.info[w.q] && ctx.info[w.q].text;
      if (ex) text.push(ex);
    });
  } else if (wrong) text.push('', 'Em làm đúng tất cả các câu. Rất tốt!');
  text.push('', 'Cố gắng lên nhé!', teacher);

  return {
    subject: '[Kết quả] ' + title + ' – ' + name + ': ' + scoreTxt + (lvl ? ' (' + lvl.label + ')' : ''),
    html, text: text.join('\n'),
  };
}

/** Thông tin để gửi kết quả R/L (dùng chung cho gửi sau hạn và gửi khi tick Duyệt gửi). */
function rlContext_(cw, skill, keys, info) {
  const src = rlSource_(cw, skill);
  if (!src.keyCode || !keys[src.keyCode]) return null;
  const k = /^Listening/.test(skill) ? 'L' : 'R';
  return { cw, skill, k, key: keys[src.keyCode], info: info[src.keyCode] || {}, scale: (cwData_(cw).scales || {})[k] || [], formUrl: src.formUrl };
}

/** Ghi lại dữ liệu JSON của bài tập. */
function saveCwData_(cwT, ci, data) {
  const v = JSON.stringify(data);
  cwT.rows[ci][C['Dữ liệu bài (JSON)']] = v;
  cwT.sh.getRange(ci + 2, C['Dữ liệu bài (JSON)'] + 1).setValue(v);
}

/** Bài đã giao trước bản cập nhật: tìm Teacher's Book trong thư mục bài (sheet Giao bài) để lấy giải thích. */
function backfillTeacherInfo_(cwT, ci, k, code) {
  const cw = cwT.rows[ci];
  const data = cwData_(cw);
  data.info = data.info || {};
  data.info[k] = 'none';
  try {
    const cwId = String(cw[C['CourseWork ID']]);
    const rows = readTable_(SH.ASSIGN, ASSIGN_HEADERS).rows.filter(r => String(r[A['CourseWork ID']]) === cwId);
    const folderId = rows.length ? driveIdFromUrl_(rows[0][A['Link thư mục Drive']]) : '';
    if (folderId) {
      const cands = [];
      const it = DriveApp.getFolderById(folderId).getFiles();
      while (it.hasNext()) {
        const f = it.next();
        const fname = String(f.getName()).normalize('NFC');
        if (f.isTrashed() || !isTeacherFile_(fname) || !isDocLike_(f.getMimeType())) continue;
        const sk = fileSkill_(fname, f.getMimeType());
        if (sk === k) cands.unshift(f); else if (!sk) cands.push(f);
      }
      if (cands.length) {
        const paras = readDocx_(cands[0]).paras;
        const ex = parseExplanations_(paras);
        const scale = parseScale_(paras);
        fillKeyInfo_(code, ex);
        if (scale.length) { data.scales = data.scales || {}; data.scales[k] = scale; }
        data.info[k] = 'ok';
        log_('Đọc giải thích từ Teacher\'s Book', cw[C['Tiêu đề']] + ' – ' + SKILL_NAMES[k] + ': ' + Object.keys(ex).length + ' câu');
      }
    }
  } catch (e) {
    log_('Không đọc được Teacher\'s Book', cw[C['Tiêu đề']] + ': ' + e.message);
  }
  saveCwData_(cwT, ci, data);
}

/** Điền giải thích vào các dòng đáp án còn trống (không ghi đè chỗ giáo viên đã sửa). */
function fillKeyInfo_(code, ex) {
  ensureHeaders_(SH.KEY, KEY_HEADERS);
  const sh = sheet_(SH.KEY);
  const last = sh.getLastRow();
  if (last < 2) return;
  const rg = sh.getRange(2, 1, last - 1, KEY_HEADERS.length);
  const vals = rg.getValues();
  let changed = false;
  vals.forEach(r => {
    if (String(r[0]).trim() !== code || String(r[4]).trim()) return;
    const x = ex[String(r[1]).trim()];
    if (!x) return;
    const cells = infoCells_(x);
    for (let c = 0; c < 5; c++) r[4 + c] = cells[c];
    changed = true;
  });
  if (changed) rg.setValues(vals);
}

// ---- Phân tích câu hỏi (Teacher's Book mục 7) --------------------------------
function pLabel_(p) { return p >= 0.65 ? 'Dễ' : p >= 0.45 ? 'Trung bình' : 'Khó'; }
function dLabel_(d) { return d >= 0.40 ? 'Rất tốt' : d >= 0.30 ? 'Tốt' : d >= 0.20 ? 'Chấp nhận' : 'Kém'; }
function round2_(x) { return Math.round(x * 100) / 100; }

/**
 * Tính p, D từng câu từ câu trả lời trên Form của HS trong lớp.
 * students: [{ name, answers: {câu: trả lời} }]. Trả về { n, g, avg, total, items: [...], students }.
 */
function itemStats_(students, key) {
  const qs = Object.keys(key).sort((a, b) => Number(a) - Number(b));
  students.forEach(s => {
    s.answers = alignPairs_(s.answers || {}, key);
    s.ok = {}; s.total = 0;
    qs.forEach(q => {
      const g = s.answers[q] !== undefined && s.answers[q] !== null ? String(s.answers[q]).trim() : '';
      s.ok[q] = matchAnswer_(g, key[q]);
      if (s.ok[q]) s.total++;
    });
  });
  const n = students.length;
  // Nhóm G (điểm cao) / Y (điểm thấp): 27% mỗi nhóm; lớp dưới 20 HS: chia đôi lớp
  const g = n < 20 ? Math.floor(n / 2) : Math.round(n * 0.27);
  const sorted = students.slice().sort((a, b) => b.total - a.total);
  const G = sorted.slice(0, g), Y = g ? sorted.slice(n - g) : [];
  const items = qs.map(q => {
    const right = students.filter(s => s.ok[q]).length;
    const p = n ? right / n : 0;
    const d = g ? (G.filter(s => s.ok[q]).length - Y.filter(s => s.ok[q]).length) / g : null;
    const dist = {};
    students.forEach(s => {
      if (s.ok[q]) return;
      const raw = s.answers[q] !== undefined && s.answers[q] !== null ? String(s.answers[q]).trim() : '';
      const k = raw ? raw.toLowerCase().replace(/\s+/g, ' ') : '(bỏ trống)';
      dist[k] = dist[k] || { label: raw ? (raw.length <= 4 || /^(true|false|not given|yes|no)$/i.test(raw) ? raw.toUpperCase() : raw) : '(bỏ trống)', n: 0 };
      dist[k].n++;
    });
    const common = Object.keys(dist).map(k => dist[k]).sort((a, b) => b.n - a.n).slice(0, 4).map(x => x.label + ' (' + x.n + ')').join(', ');
    const flags = [];
    if (p < 0.30) flags.push('Chữa kỹ trên lớp (p < 0.30)');
    // D chỉ đáng tin khi mỗi nhóm ≥ 3 HS; câu gần như cả lớp đều đúng (p ≥ 0.90) thì D thấp là bình thường
    if (d !== null && g >= 3 && (d < 0 || (d < 0.20 && p < 0.90))) flags.push('Xem lại câu hỏi/đáp án (D ' + (d < 0 ? 'âm' : '< 0.20') + ')');
    return { q, right, wrong: n - right, p, d, common, flags };
  });
  const avg = n ? students.reduce((a, s) => a + s.total, 0) / n : 0;
  return { n, g, avg, total: qs.length, items, students };
}

/** Phân tích 1 phần R/L, ghi vào sheet "Phân tích câu hỏi"; lần đầu sau hạn nộp gửi email cho giáo viên. */
function analyzeItems_(cwT, ci, ctx, subT, formCache, cfg, afterDeadline) {
  const cw = cwT.rows[ci];
  const cwId = String(cw[C['CourseWork ID']]);
  const data = cwData_(cw);
  data.analysis = data.analysis || {};
  const prev = data.analysis[ctx.k] || {};
  const cwRows = subT.rows.filter(r => String(r[S['CourseWork ID']]) === cwId && String(r[S['Kỹ năng']]) === ctx.skill && r[S['Email']]);
  if (afterDeadline && prev.emailed && cwRows.length && cwRows.every(r => r[S['Đã gửi lúc']])) return '';
  const fr = getFormResponses_(ctx.formUrl, formCache);
  const seen = {}, students = [];
  let roster = 0;
  cwRows.forEach(r => {
    const e = String(r[S['Email']] || '').toLowerCase();
    if (!e || seen[e]) return;
    seen[e] = true; roster++;
    if (fr[e]) students.push({ name: String(r[S['Học sinh']]), email: e, answers: fr[e].answers });
  });
  if (!students.length) return '';
  const a = itemStats_(students, ctx.key);
  const sig = students.map(s => s.email + ':' + Object.keys(s.ok).filter(q => s.ok[q]).join(',')).sort().join('|');
  const needMail = afterDeadline && !prev.emailed;
  if (prev.sig === sig && !needMail) return '';

  writeItemRows_(cw, ctx, a, roster);
  data.analysis[ctx.k] = { sig, emailed: !!(prev.emailed || needMail), n: a.n };
  saveCwData_(cwT, ci, data);
  if (needMail && MailApp.getRemainingDailyQuota() >= 1) {
    MailApp.sendEmail({
      to: cfg.reportEmail,
      subject: '[IELTS Classroom Portal] Phân tích câu hỏi ' + cw[C['Tiêu đề']] + ' – ' + SKILL_NAMES[ctx.k] + ' (' + cw[C['Lớp']] + ')',
      htmlBody: itemReportHtml_(cw, ctx, a, roster),
    });
  }
  return cw[C['Tiêu đề']] + ' – ' + SKILL_NAMES[ctx.k] + ' (' + a.n + ' HS)';
}

function levelDistribution_(a, ctx) {
  const order = [], cnt = {};
  if (ctx.scale.length) ctx.scale.forEach(x => { order.push(x[2]); cnt[x[2]] = 0; });
  a.students.forEach(s => {
    const lv = scaleLevel_(ctx.scale, s.total, a.total);
    const k = lv ? lv.label : s.total + ' câu';
    if (!(k in cnt)) { order.push(k); cnt[k] = 0; }
    cnt[k]++;
  });
  return order.filter(k => cnt[k] || ctx.scale.length).map(k => k + ': ' + cnt[k]).join(' · ');
}

function initItemSheet_() {
  const sh = initTable_(SH.ITEM, ITEM_HEADERS);
  ensureHeaders_(SH.ITEM, ITEM_HEADERS);
  sh.getRange(1, I['Đáp án'] + 1, sh.getMaxRows(), 1).setNumberFormat('@');
  sh.getRange(1, I['p (độ khó)'] + 1, sh.getMaxRows(), 1).setNumberFormat('0.00');
  sh.getRange(1, I['D (phân hoá)'] + 1, sh.getMaxRows(), 1).setNumberFormat('0.00');
  sh.getRange(1, I['Cập nhật'] + 1, sh.getMaxRows(), 1).setNumberFormat('dd/MM/yyyy HH:mm');
  sh.hideColumns(I['CourseWork ID'] + 1);
  sh.setColumnWidth(I['Dự kiến (Teacher\'s Book)'] + 1, 220).setColumnWidth(I['Câu trả lời sai hay gặp'] + 1, 220)
    .setColumnWidth(I['Cần chú ý'] + 1, 260);
  const all = sh.getRange(2, 1, sh.getMaxRows() - 1, ITEM_HEADERS.length);
  const col = c => String.fromCharCode(65 + c);
  sh.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$' + col(I['Câu']) + '2="Cả lớp"')
      .setBackground('#e8eaf6').setBold(true).setRanges([all]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=LEN($' + col(I['Cần chú ý']) + '2)>0')
      .setBackground('#fff2cc').setRanges([all]).build(),
  ]);
  return sh;
}

function writeItemRows_(cw, ctx, a, roster) {
  const sh = sheet_(SH.ITEM).getLastRow() === 0 ? initItemSheet_() : sheet_(SH.ITEM);
  const cwId = String(cw[C['CourseWork ID']]);
  const last = sh.getLastRow();
  // Xoá kết quả cũ của bài/phần này (từ dưới lên)
  if (last > 1) {
    const vals = sh.getRange(2, 1, last - 1, ITEM_HEADERS.length).getValues();
    for (let i = vals.length - 1; i >= 0; i--) {
      if (String(vals[i][I['CourseWork ID']]) === cwId && String(vals[i][I['Phần']]) === ctx.skill) sh.deleteRow(i + 2);
    }
  }
  const now = new Date();
  const base = () => { const r = new Array(ITEM_HEADERS.length).fill(''); r[I['Lớp']] = cw[C['Lớp']]; r[I['Bài tập']] = cw[C['Tiêu đề']]; r[I['Phần']] = ctx.skill; r[I['Cập nhật']] = now; r[I['CourseWork ID']] = cwId; return r; };
  const review = a.items.filter(x => x.p < 0.30).map(x => x.q);
  const check = a.items.filter(x => x.flags.some(f => /^Xem lại/.test(f))).map(x => x.q);
  const sum = base();
  sum[I['Câu']] = 'Cả lớp';
  sum[I['Đáp án']] = 'Điểm TB ' + round2_(a.avg) + '/' + a.total;
  sum[I['Số HS làm']] = a.n;
  sum[I['Sai']] = roster - a.n ? (roster - a.n) + ' HS chưa làm' : '';
  sum[I['Dự kiến (Teacher\'s Book)']] = a.g ? 'Nhóm G/Y: ' + a.g + ' HS mỗi nhóm' + (a.n < 20 ? ' (lớp < 20 HS: chia đôi)' : ' (27%)') : 'Cần ≥ 2 HS để tính D';
  sum[I['Câu trả lời sai hay gặp']] = levelDistribution_(a, ctx);
  sum[I['Cần chú ý']] = [review.length ? 'Chữa kỹ: câu ' + review.join(', ') : '', check.length ? 'Xem lại: câu ' + check.join(', ') : ''].filter(String).join(' · ');
  const rows = [sum];
  a.items.forEach(x => {
    const r = base();
    const inf = ctx.info[x.q] || {};
    r[I['Câu']] = Number(x.q);
    r[I['Đáp án']] = displayKey_(ctx.key[x.q]);
    r[I['Số HS làm']] = a.n;
    r[I['Đúng']] = x.right;
    r[I['Sai']] = x.wrong;
    r[I['p (độ khó)']] = round2_(x.p);
    r[I['Mức độ']] = pLabel_(x.p);
    r[I['D (phân hoá)']] = x.d === null ? '' : round2_(x.d);
    r[I['Độ phân hoá']] = x.d === null ? '' : dLabel_(x.d);
    r[I['Dự kiến (Teacher\'s Book)']] = [inf.level, inf.p !== '' && inf.p !== undefined ? 'p≈' + inf.p : '', inf.d !== '' && inf.d !== undefined ? 'D≈' + inf.d : '', inf.err ? 'Lỗi dự kiến: ' + inf.err : '']
      .filter(String).join(' · ');
    r[I['Câu trả lời sai hay gặp']] = x.common;
    r[I['Cần chú ý']] = x.flags.join('; ');
    rows.push(r);
  });
  const start = sh.getLastRow() + 1;
  sh.getRange(start, I['Đáp án'] + 1, rows.length, 1).setNumberFormat('@'); // giữ nguyên đáp án dạng chữ (VD 2,000)
  sh.getRange(start, 1, rows.length, ITEM_HEADERS.length).setValues(rows);
  sh.getRange(start, I['p (độ khó)'] + 1, rows.length, 1).setNumberFormat('0.00');
  sh.getRange(start, I['D (phân hoá)'] + 1, rows.length, 1).setNumberFormat('0.00');
  sh.getRange(start, I['Cập nhật'] + 1, rows.length, 1).setNumberFormat('dd/MM/yyyy HH:mm');
}

function itemReportHtml_(cw, ctx, a, roster) {
  const f2 = x => (x === null ? '—' : round2_(x).toFixed(2));
  const review = a.items.filter(x => x.p < 0.30), check = a.items.filter(x => x.flags.some(f => /^Xem lại/.test(f)));
  const worst = a.items.filter(x => x.wrong > 0).sort((x, y) => y.wrong - x.wrong).slice(0, 5);
  const qChips = (list, fg, bg, extra) => list.length ? list.map(x => emPill_('Câu ' + esc_(x.q) + (extra ? ' · ' + extra(x) : ''), fg, bg)).join(' ') :
    '<span style="color:' + EM.muted + '">không có</span>';
  const pc = p => p === null ? EM.muted : p < 0.45 ? EM.danger : p < 0.65 ? EM.warning : EM.success;
  const dc = d => d === null ? EM.muted : d < 0.20 ? EM.danger : d < 0.30 ? EM.warning : EM.success;
  let body = emHeader_('Phân tích câu hỏi', esc_(cw[C['Tiêu đề']]) + ' – ' + SKILL_NAMES[ctx.k], esc_(cw[C['Lớp']]));
  body += emRow_(emStats_([
    { v: a.n + '<span style="font-size:15px;color:' + EM.muted + '">/' + roster + '</span>', label: 'HS đã làm' },
    { v: round2_(a.avg) + '<span style="font-size:15px;color:' + EM.muted + '">/' + a.total + '</span>', label: 'điểm trung bình' },
    { v: a.g || '—', label: 'HS mỗi nhóm G/Y' + (a.g ? (a.n < 20 ? ' (chia đôi)' : ' (27%)') : '') },
  ]), '20px 24px 0');
  body += emRow_('<div style="font-size:13px;color:' + EM.muted + '">Phân bố: <span style="color:' + EM.text + '">' + esc_(levelDistribution_(a, ctx)) + '</span></div>' +
    (a.g < 3 ? '<div style="font-size:12px;color:' + EM.muted + ';margin-top:4px"><i>Mỗi nhóm dưới 3 HS nên D chỉ để tham khảo, không dùng để đánh dấu câu.</i></div>' : ''), '10px 28px 0');
  body += emRow_(emBox_('<b>Cần chữa kỹ trên lớp</b> (p &lt; 0.30)<div style="margin-top:6px">' + qChips(review, EM.danger, '#ffffff') + '</div>', 'danger'), '16px 28px 0');
  body += emRow_(emBox_('<b>Nên xem lại câu hỏi / đáp án</b> (D thấp hoặc âm)<div style="margin-top:6px">' + qChips(check, EM.warning, '#ffffff', x => 'D ' + f2(x.d)) + '</div>', 'warn'), '10px 28px 0');
  body += emRow_(emBox_('<b>Nhiều HS sai nhất</b><div style="margin-top:6px">' + qChips(worst, EM.onBrand, '#ffffff', x => x.wrong + ' sai') + '</div>'), '10px 28px 0');

  const th = 'style="padding:8px 6px;text-align:left;font-size:11px;letter-spacing:.4px;text-transform:uppercase;color:' + EM.onBrand + ';background:' + EM.brand + '"';
  let tbl = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:' + EM.font + ';font-size:13px;color:' + EM.text + '">' +
    '<tr><th ' + th + '>Câu</th><th ' + th + '>Đáp án</th><th ' + th + '>Đúng/Sai</th><th ' + th + '>p</th><th ' + th + '>D</th><th ' + th + '>Dự kiến</th><th ' + th + '>Sai hay gặp</th><th ' + th + '>Chú ý</th></tr>';
  a.items.forEach(x => {
    const inf = ctx.info[x.q] || {};
    const exp = [inf.p !== '' && inf.p !== undefined ? 'p≈' + inf.p : '', inf.d !== '' && inf.d !== undefined ? 'D≈' + inf.d : ''].filter(String).join(' ');
    const td = 'style="padding:7px 6px;border-bottom:1px solid ' + EM.border + ';vertical-align:top"';
    tbl += '<tr' + (x.flags.length ? ' style="background:' + EM.warningSoft + '"' : '') + '><td ' + td + '><b>' + esc_(x.q) + '</b></td><td ' + td + '>' + esc_(displayKey_(ctx.key[x.q])) +
      '</td><td ' + td + '><span style="color:' + EM.success + '">' + x.right + '</span>/<span style="color:' + (x.wrong ? EM.danger : EM.muted) + '">' + x.wrong + '</span></td>' +
      '<td ' + td + '><b style="color:' + pc(x.p) + '">' + f2(x.p) + '</b><br><span style="font-size:11px;color:' + EM.muted + '">' + pLabel_(x.p) + '</span></td>' +
      '<td ' + td + '><b style="color:' + dc(x.d) + '">' + f2(x.d) + '</b>' + (x.d === null ? '' : '<br><span style="font-size:11px;color:' + EM.muted + '">' + dLabel_(x.d) + '</span>') + '</td>' +
      '<td ' + td + '><span style="color:' + EM.muted + '">' + esc_(exp) + '</span></td><td ' + td + '>' + esc_(x.common) + '</td>' +
      '<td ' + td + '>' + (x.flags.length ? '<b style="color:' + EM.warning + '">' + esc_(x.flags.join('; ')) + '</b>' : '') + '</td></tr>';
  });
  tbl += '</table>';
  body += emH2_('Chi tiết từng câu');
  body += emRow_('<div style="overflow-x:auto">' + tbl + '</div>', '6px 20px 0');
  body += emRow_('<div style="font-size:12px;line-height:1.6;color:' + EM.muted + '"><b>p</b> = số HS đúng ÷ số HS làm (≥ 0.65 Dễ · 0.45–0.64 Trung bình · &lt; 0.45 Khó).<br>' +
    '<b>D</b> = (đúng nhóm G − đúng nhóm Y) ÷ số HS mỗi nhóm (≥ 0.40 Rất tốt · 0.30–0.39 Tốt · 0.20–0.29 Chấp nhận · &lt; 0.20 Kém).</div>', '14px 28px 0');
  body += emRow_(emButton_(SpreadsheetApp.getActive().getUrl(), 'Mở sheet "Phân tích câu hỏi"'), '18px 28px 26px');
  return emShell_(body, a.n + '/' + roster + ' HS · TB ' + round2_(a.avg) + '/' + a.total + ' · ' + review.length + ' câu cần chữa kỹ', 'Báo cáo tự động sau hạn nộp.', 720);
}

// ---------------------------------------------------------------------------
// FILE PHẠT CỦA LỚP (Done / Late / Missed 10k)
//  Mỗi lớp có 1 file phạt riêng (link ở cột "Link file phạt", sheet Lớp học). Trong file, khối BTVN có:
//   dòng "Tuần …" · dòng buổi "L22 R + W" · dòng kỹ năng Reading/Writing/… · dòng "TT | Họ và tên | ngày" · các dòng HS
//   · dòng "TỔNG HỢP YÊU THƯƠNG" (danh sách bị phạt theo tuần).
//  Sau hạn nộp, hệ thống điền ô còn trống của từng HS × kỹ năng. Không bao giờ ghi đè ô giáo viên đã chọn.
// ---------------------------------------------------------------------------
const PEN = { DONE: 'Done', LATE: 'Late', MISSED: 'Missed 10k', FINE: 10 };
const PEN_SKILL = { R: 'reading', L: 'listening', W: 'writing', S: 'speaking' };
const PEN_SUM_TEMPLATE = /^-\s*Tổng yêu thương tuần:\s*-\s*Danh sách yêu thương:\s*$/i;

/** "Hoàng Quang Vinh" -> ["hoang","quang","vinh"] (bỏ dấu, số, ký tự lạ) */
function nameTokens_(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase()
    .replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(String);
}

/**
 * Ghép HS trên Classroom ({email, name}) với tên trong file phạt.
 * Ưu tiên: ghép tay đã có trong sheet "Ghép tên HS" -> email trong tab "Danh sách Pairs" -> tên (mọi chữ trong tên Classroom đều có trong tên file phạt, và chỉ khớp 1 người).
 */
function matchPenaltyNames_(roster, sheetNames, pairEmails, manual) {
  const key = n => nameTokens_(n).join(' ');
  const byKey = {};
  sheetNames.forEach(n => { byKey[key(n)] = n; });
  const out = {};
  const claims = {};
  roster.forEach(st => {
    const e = st.email.toLowerCase();
    if (manual[e] !== undefined) { out[e] = { name: manual[e], how: 'giữ nguyên (đã có)' }; return; }
    const pn = pairEmails[e];
    if (pn && byKey[key(pn)]) { out[e] = { name: byKey[key(pn)], how: 'email (Danh sách Pairs)' }; return; }
    const tk = nameTokens_(st.name);
    const cands = tk.length ? sheetNames.filter(n => { const sn = nameTokens_(n); return tk.every(t => sn.indexOf(t) >= 0); }) : [];
    if (cands.length === 1) { out[e] = { name: cands[0], how: 'tên' }; (claims[cands[0]] = claims[cands[0]] || []).push(e); }
    else out[e] = { name: '', how: cands.length ? 'nhiều tên giống: ' + cands.join(' / ') + ' — chọn tay' : 'không tìm thấy trong file phạt' };
  });
  // 2 tài khoản Classroom cùng khớp 1 tên -> không đoán, để giáo viên chọn
  const taken = {};
  Object.keys(out).forEach(e => { if (out[e].name && !/^tên$/.test(out[e].how)) taken[out[e].name] = true; });
  Object.keys(claims).forEach(n => {
    if (claims[n].length > 1 || taken[n]) claims[n].forEach(e => { out[e] = { name: '', how: 'trùng tên "' + n + '" với tài khoản khác — chọn tay' }; });
  });
  return out;
}

/** Đọc các khối BTVN trong file phạt. */
function readPenaltyBook_(ss) {
  const tabs = [], pairEmails = {}, names = {};
  ss.getSheets().forEach(sh => {
    const v = sh.getDataRange().getDisplayValues();
    const tab = { sh, name: sh.getName(), v, blocks: [] };
    if (/pair/i.test(sh.getName())) {
      // Danh sách Pairs: cột Name + Email (nếu có)
      const h = v.findIndex(r => r.some(c => /^name$/i.test(String(c).trim())));
      if (h >= 0) {
        const ni = v[h].findIndex(c => /^name$/i.test(String(c).trim())), ei = v[h].findIndex(c => /^e-?mail$/i.test(String(c).trim()));
        if (ei >= 0) v.slice(h + 1).forEach(r => { if (r[ei] && r[ni]) pairEmails[String(r[ei]).trim().toLowerCase()] = String(r[ni]).trim(); });
      }
      return;
    }
    for (let r = 2; r < v.length; r++) {
      const nc = v[r].findIndex(c => /^họ và tên$/i.test(String(c).trim()));
      if (nc < 0) continue;
      const sessRow = v[r - 2] || [], skillRow = v[r - 1] || [], weekRow = v[r - 3] || [];
      const sessions = [];
      for (let c = nc + 1; c < sessRow.length; c++) {
        const m = String(sessRow[c]).trim().match(/^L\s*(\d+)(?!\d)/i);
        if (!m) continue;
        const cols = [];
        for (let j = c; j < skillRow.length && (j === c || !String(sessRow[j]).trim()); j++) {
          const sk = String(skillRow[j]).trim().toLowerCase();
          if (!/^(reading|listening|writing|speaking)$/.test(sk)) break;
          cols.push({ col: j, skill: sk });
        }
        if (cols.length) sessions.push({ num: Number(m[1]), label: String(sessRow[c]).trim(), col: c, cols });
      }
      if (!sessions.length) continue;
      const students = [];
      let rr = r + 1;
      for (; rr < v.length; rr++) {
        const nm = String(v[rr][nc] || '').trim();
        if (!nm || /^tổng/i.test(nm)) break;
        students.push({ row: rr, name: nm });
        names[nm] = true;
      }
      let sumRow = -1;
      for (let k = rr; k < Math.min(v.length, rr + 6); k++) if (/TỔNG HỢP YÊU THƯƠNG/i.test(String(v[k][nc]))) { sumRow = k; break; }
      const weekStarts = [];
      weekRow.forEach((c, j) => { if (j > nc && /tuần/i.test(String(c))) weekStarts.push(j); });
      tab.blocks.push({ nameRow: r, nameCol: nc, sessions, students, sumRow, weekStarts });
    }
    tabs.push(tab);
  });
  return { tabs, pairEmails, sheetNames: Object.keys(names) };
}

/** Tìm khối + cột của buổi (VD 22) trong file phạt; ưu tiên tab của tháng hạn nộp (VD "T10"). */
function findPenaltySession_(book, num, due) {
  const month = due instanceof Date ? due.getMonth() + 1 : 0;
  const cands = [];
  book.tabs.forEach(tab => tab.blocks.forEach(b => b.sessions.forEach(s => { if (s.num === num) cands.push({ tab, block: b, sess: s }); })));
  if (!cands.length) return null;
  const re = new RegExp('T0?' + month + '(?!\\d)', 'i');
  return cands.filter(x => month && re.test(x.tab.name))[0] || cands[0];
}

/** Kết quả từng kỹ năng của 1 HS trong 1 bài: Done / Late / Missed 10k, hoặc '' (chưa đủ thông tin, để giáo viên xem). */
function penaltyValues_(cw, rows, formCache) {
  const due = cw[C['Hạn nộp']];
  const lateAt = t => t instanceof Date && due instanceof Date && t.getTime() > due.getTime() + 60000;
  const r0 = rows[0];
  const st = r0[S['Trạng thái']];
  const turnedAt = r0[S['Nộp lúc']] instanceof Date ? r0[S['Nộp lúc']] : null;
  const turned = [STATUS.ON_TIME, STATUS.LATE, STATUS.RETURNED].indexOf(st) >= 0;
  const whole = turned ? (st === STATUS.LATE || lateAt(turnedAt) ? PEN.LATE : PEN.DONE) : PEN.MISSED;
  const d = cwData_(cw);
  if (!d.components) return { all: whole }; // bài giao tay trước đây: chỉ biết HS có bấm Nộp hay không

  const res = {};
  const add = (k, v) => { (res[k] = res[k] || []).push(v); };
  rows.forEach(r => {
    const comp = String(r[S['Kỹ năng']]);
    const gs = String(r[S['Trạng thái chấm']] || '');
    if (/^Reading|^Listening/.test(comp)) {
      const k = /^Listening/.test(comp) ? 'L' : 'R';
      const src = rlSource_(cw, comp);
      if (src.formUrl) {
        let resp = null;
        try { resp = getFormResponses_(src.formUrl, formCache)[String(r[S['Email']]).toLowerCase()]; } catch (e) { /* Form lỗi */ }
        add(k, resp ? (lateAt(resp.ts) ? PEN.LATE : PEN.DONE) : PEN.MISSED);
      } else add(k, whole);
    } else if (/^Writing|^Speaking/.test(comp)) {
      const k = /^Writing/.test(comp) ? 'W' : 'S';
      if (!turned) add(k, PEN.MISSED);
      else if (/^Bỏ qua/.test(gs)) add(k, PEN.MISSED);        // nộp nhưng bỏ trống phần này / không có ghi âm
      else if (!gs || /^Lỗi/.test(gs)) add(k, '');            // chưa chấm xong hoặc cần xem tay
      else add(k, whole);
    }
  });
  const out = {};
  Object.keys(res).forEach(k => {
    const a = res[k];
    out[k] = a.indexOf('') >= 0 ? '' : a.indexOf(PEN.MISSED) >= 0 ? PEN.MISSED : a.indexOf(PEN.LATE) >= 0 ? PEN.LATE : PEN.DONE;
  });
  return out;
}

function a1_(row0, col0) {
  let c = col0 + 1, s = '';
  while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); }
  return s + (row0 + 1);
}

/**
 * Điền file phạt cho các bài đã hết hạn. dryRun: chỉ báo sẽ điền gì.
 * Trả về { summary (1 dòng cho Nhật ký), report (chi tiết) }.
 */
function fillPenaltySheets_(dryRun, sharedFormCache) {
  const cfg = getConfig_();
  if (!dryRun && !sharedFormCache) safeStep_('HS mới', syncNewStudents_); // HS mới vào lớp: thêm vào file phạt trước khi ghép tên
  ensureHeaders_(SH.COURSES, COURSE_HEADERS);
  const courses = readTable_(SH.COURSES, COURSE_HEADERS).rows.filter(r => r[0] === true && r[C_LINKPEN_()]);
  if (!courses.length) return { summary: '', report: 'Chưa có lớp nào có "Link file phạt" (sheet Lớp học).' };
  const cwT = readTable_(SH.CW, CW_HEADERS);
  const subT = readTable_(SH.SUB, SUB_HEADERS);
  const mapT = initTable_(SH.PENMAP, PENMAP_HEADERS);
  const mapRows = readTable_(SH.PENMAP, PENMAP_HEADERS).rows;
  const now = Date.now();
  const formCache = sharedFormCache || {};
  const lines = [], problems = [];
  let nWrite = 0;
  const props = PropertiesService.getScriptProperties();

  courses.forEach(course => {
    const courseId = String(course[4]), className = String(course[1]);
    const ssId = (String(course[C_LINKPEN_()]).match(/\/d\/([\w-]+)/) || [])[1] || String(course[C_LINKPEN_()]).trim();
    let ss;
    try { ss = SpreadsheetApp.openById(ssId); } catch (e) { problems.push(className + ': không mở được file phạt (' + e.message + ')'); return; }
    const book = readPenaltyBook_(ss);

    // Ghép tên HS (giữ các ô giáo viên đã điền tay trong sheet "Ghép tên HS")
    const roster = {}, manual = {};
    subT.rows.forEach(r => { if (String(r[S['Course ID']]) === courseId && r[S['Email']]) roster[String(r[S['Email']]).toLowerCase()] = String(r[S['Học sinh']]); });
    mapRows.forEach(r => { if (String(r[0]) === className && r[1] && String(r[3]).trim()) manual[String(r[1]).toLowerCase()] = String(r[3]).trim(); });
    const match = matchPenaltyNames_(Object.keys(roster).map(e => ({ email: e, name: roster[e] })), book.sheetNames, book.pairEmails, manual);
    writePenaltyMap_(mapT, className, roster, match, dryRun);

    // Các bài đã hết hạn trong N ngày
    cwT.rows.forEach((cw, ci) => {
      if (String(cw[C['Course ID']]) !== courseId) return;
      const due = cw[C['Hạn nộp']];
      if (!(due instanceof Date) || due.getTime() > now || now - due.getTime() > cfg.penaltyDays * 86400e3) return;
      const m = String(cw[C['Tiêu đề']]).match(/^\s*L\s*(\d+)/i);
      if (!m) return;
      const found = findPenaltySession_(book, Number(m[1]), due);
      if (!found) { problems.push(className + ' ' + String(cw[C['Tiêu đề']]).trim() + ': file phạt chưa có cột buổi L' + m[1]); return; }
      const { tab, block, sess } = found;
      const byEmail = {};
      subT.rows.forEach(r => { if (String(r[S['CourseWork ID']]) === String(cw[C['CourseWork ID']])) (byEmail[String(r[S['Email']]).toLowerCase()] = byEmail[String(r[S['Email']]).toLowerCase()] || []).push(r); });
      const data = cwData_(cw);
      const prev = data.penalty || {};
      const written = Object.assign({}, prev);
      let nThis = 0, blank = 0;
      Object.keys(byEmail).forEach(email => {
        const who = match[email];
        if (!who || !who.name) return;
        const stRow = block.students.filter(x => x.name === who.name)[0];
        if (!stRow) return;
        const vals = penaltyValues_(cw, byEmail[email], formCache);
        sess.cols.forEach(col => {
          const k = Object.keys(PEN_SKILL).filter(x => PEN_SKILL[x] === col.skill)[0];
          const want = vals.all !== undefined ? vals.all : vals[k];
          if (want === undefined) return;               // kỹ năng không có trong bài
          if (want === '') { blank++; return; }
          const key = email + '|' + col.skill;
          const cur = String(tab.v[stRow.row][col.col] || '').trim();
          if (cur === want) { written[key] = want; return; }
          if (cur && cur !== prev[key]) return;         // giáo viên đã chọn: giữ nguyên
          lines.push((dryRun ? '[xem trước] ' : '') + className + ' · ' + tab.name + '!' + a1_(stRow.row, col.col) + ' · ' + sess.label + ' ' +
            col.skill + ' · ' + who.name + ': ' + (cur ? '"' + cur + '" → ' : '') + want);
          if (!dryRun) tab.sh.getRange(stRow.row + 1, col.col + 1).setValue(want);
          tab.v[stRow.row][col.col] = want;
          written[key] = want;
          nThis++;
        });
      });
      if (blank) problems.push(className + ' ' + String(cw[C['Tiêu đề']]).trim() + ': ' + blank + ' ô chưa điền vì bài chưa chấm xong hoặc cần xem tay');
      nWrite += nThis;
      if (!dryRun && nThis) { data.penalty = written; saveCwData_(cwT, ci, data); }
      if (nThis) updatePenaltySummary_(tab, block, sess.col, dryRun, props, ssId, lines);
    });
  });
  const summary = nWrite ? (dryRun ? 'Xem trước: ' : '') + 'File phạt: điền ' + nWrite + ' ô' : '';
  const report = (lines.length ? lines.join('\n') : 'Không có ô nào cần điền.') + (problems.length ? '\n\nLưu ý:\n- ' + problems.join('\n- ') : '');
  if (!dryRun && (nWrite || problems.length)) log_('File phạt', report);
  return { summary, report };
}

// ---- Tự tạo tab tháng mới trong file phạt ------------------------------------
/** "Tuần 2-7/11" (thứ Hai – thứ Bảy) */
function weekLabel_(mon) {
  const sat = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 5);
  return sat.getMonth() === mon.getMonth()
    ? 'Tuần ' + mon.getDate() + '-' + sat.getDate() + '/' + (mon.getMonth() + 1)
    : 'Tuần ' + mon.getDate() + '/' + (mon.getMonth() + 1) + '-' + sat.getDate() + '/' + (sat.getMonth() + 1);
}

/** Các tuần (thứ Hai) của tháng (month: 0-11); tuần thuộc tháng có ngày thứ Bảy của tuần đó. */
function mondaysOf_(year, month) {
  const out = [];
  for (let d = new Date(year, month, -5); ; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const sat = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 5);
    if (sat.getFullYear() * 12 + sat.getMonth() > year * 12 + month) break;
    if (d.getDay() === 1 && sat.getMonth() === month) out.push(d);
  }
  return out;
}

/** Loại buổi (RW / LS) từ tiêu đề bài trên Classroom, VD "L24 RW" -> RW. */
function sessionTypeFromTitle_(title) {
  const t = String(title).toUpperCase();
  if (/\bRW\b|R\s*\+\s*W|READING/.test(t)) return 'RW';
  if (/\bLS\b|L\s*\+\s*S|LISTENING/.test(t)) return 'LS';
  return '';
}

/**
 * Tab mới cho tháng (month 0-11): nhân bản tab BTVN của tháng trước, xoá dữ liệu cũ của khối BTVN,
 * điền nhãn tuần và tên buổi dự kiến (Lxx R + W / Lxx L + S, nối tiếp buổi cuối của tháng trước).
 */
function createPenaltyMonthTab_(ss, book, year, month, cwTitles) {
  const N = month + 1;
  const reN = new RegExp('T0?' + N + '(?!\\d)', 'i');
  const withBlock = book.tabs.filter(t => t.blocks.length);
  if (withBlock.some(t => reN.test(t.name))) return '';
  const P = month === 0 ? 12 : month;
  const reP = new RegExp('T0?' + P + '(?!\\d)', 'i');
  const src = withBlock.filter(t => reP.test(t.name))[0];
  if (!src) return 'chưa có tab T' + P + ' để nhân bản';
  const newName = src.name.replace(/T0?\d{1,2}(?!\d)/i, 'T' + N);
  if (ss.getSheetByName(newName)) return '';

  const sh = src.sh.copyTo(ss).setName(newName);
  try { ss.setActiveSheet(sh); ss.moveActiveSheet(1); } catch (e) { /* để cuối cũng được */ }

  const notes = [];
  src.blocks.forEach(b => {
    // Tên buổi dự kiến: nối tiếp buổi lớn nhất của tháng trước, xen kẽ R + W / L + S (ưu tiên loại theo bài đã giao trên Classroom)
    const maxS = b.sessions.reduce((m, s) => (s.num > m.num ? s : m), b.sessions[0]);
    const prevType = maxS.cols[0].skill === 'reading' || maxS.cols[0].skill === 'writing' ? 'RW' : 'LS';
    const r = resetPenaltyBlock_(sh, src.v, b, year, month, { prevNum: maxS.num, prevType, cwTitles });
    notes.push('buổi dự kiến: ' + r.labels.join(', '));
    notes.push.apply(notes, r.notes);
  });
  return 'đã tạo tab "' + newName + '" (' + notes.join('; ') + ')';
}

/** Cột đầu của mỗi buổi trong khối (ô kỹ năng Reading/Listening ở dòng ngay trên "Họ và tên"). */
function penaltySlots_(v, b) {
  const skillRow = v[b.nameRow - 1] || [];
  const slots = [];
  let last = -1;
  for (let c = b.nameCol + 1; c < skillRow.length; c++) {
    const sk = String(skillRow[c]).trim().toLowerCase();
    if (/^(reading|listening|writing|speaking)$/.test(sk)) last = c;
    if (sk === 'reading' || sk === 'listening') slots.push(c);
  }
  return { slots, last, skillRow };
}

/**
 * Xoá dữ liệu cũ của 1 khối BTVN (tên buổi, ngày, Done/Missed, nhãn tuần, ô tổng hợp) rồi điền nhãn tuần của tháng
 * và tên buổi nối tiếp o.prevNum (o.prevType = loại buổi trước đó 'RW'/'LS').
 * o.fromDate: bỏ trống tên buổi của các tuần đã qua (lớp mới bắt đầu giữa tháng).
 */
function resetPenaltyBlock_(sh, v, b, year, month, o) {
  const ps = penaltySlots_(v, b);
  const first = ps.slots.length ? Math.min(ps.slots[0], b.sessions.length ? b.sessions[0].col : ps.slots[0]) : b.sessions[0].col;
  const last = Math.max(ps.last, b.sessions.reduce((m, s) => Math.max(m, s.cols[s.cols.length - 1].col), first));
  const width = last - first + 1;
  // Xoá dữ liệu cũ: tên buổi, ngày, Done/Missed của HS, nhãn tuần
  sh.getRange(b.nameRow - 1, first + 1, 1, width).clearContent();               // dòng tên buổi
  sh.getRange(b.nameRow + 1, first + 1, 1, width).clearContent();               // dòng ngày
  if (b.students.length) sh.getRange(b.students[0].row + 1, first + 1, b.students.length, width).clearContent();
  if (b.nameRow >= 3) sh.getRange(b.nameRow - 2, first + 1, 1, width).clearContent(); // dòng "Tuần …"

  const notes = [];
  const weeks = mondaysOf_(year, month);
  b.weekStarts.forEach((c, i) => {
    if (weeks[i]) sh.getRange(b.nameRow - 2, c + 1).setValue(weekLabel_(weeks[i]));
    if (b.sumRow >= 0) sh.getRange(b.sumRow + 1, c + 1).setValue('- Tổng yêu thương tuần: \n- Danh sách yêu thương:\n');
  });
  if (weeks.length > b.weekStarts.length) notes.push('tháng có ' + weeks.length + ' tuần, tab chỉ có ' + b.weekStarts.length + ' khung tuần (' + weekLabel_(weeks[weeks.length - 1]) + ' chưa có chỗ)');

  const today = o.fromDate ? new Date(o.fromDate.getFullYear(), o.fromDate.getMonth(), o.fromDate.getDate()) : null;
  const bounds = b.weekStarts.length ? b.weekStarts.concat([last + 1]) : [first, last + 1];
  let num = o.prevNum, type = o.prevType;
  const labels = [];
  for (let w = 0; w + 1 < bounds.length; w++) {
    const wk = weeks[w];
    if (today && wk && new Date(wk.getFullYear(), wk.getMonth(), wk.getDate() + 5) < today) continue; // tuần đã qua
    ps.slots.filter(c => c >= bounds[w] && c < bounds[w + 1]).forEach(c => {
      num++;
      const toggle = type === 'RW' ? 'LS' : 'RW';
      type = o.cwTitles && o.cwTitles[num] ? (sessionTypeFromTitle_(o.cwTitles[num]) || toggle) : toggle;
      const label = 'L' + num + (type === 'RW' ? ' R + W' : ' L + S');
      sh.getRange(b.nameRow - 1, c + 1).setValue(label);
      if (/^(writing|speaking)$/i.test(String(ps.skillRow[c + 1] || '').trim())) {
        sh.getRange(b.nameRow, c + 1, 1, 2).setValues([type === 'RW' ? ['Reading', 'Writing'] : ['Listening', 'Speaking']]);
      } else sh.getRange(b.nameRow, c + 1).setValue(type === 'RW' ? 'Reading' : 'Listening');
      labels.push(label);
    });
  }
  return { labels, notes };
}

/** Đảm bảo file phạt có tab của tháng này; từ ngày N trong tháng thì tạo luôn tab tháng sau. */
function ensurePenaltyMonthTabs_(now) {
  const cfg = getConfig_();
  now = now || new Date();
  ensureHeaders_(SH.COURSES, COURSE_HEADERS);
  const courses = readTable_(SH.COURSES, COURSE_HEADERS).rows.filter(r => r[0] === true && r[C_LINKPEN_()]);
  const cwRows = readTable_(SH.CW, CW_HEADERS).rows;
  const out = [];
  courses.forEach(course => {
    const className = String(course[1]), courseId = String(course[4]);
    const ssId = (String(course[C_LINKPEN_()]).match(/\/d\/([\w-]+)/) || [])[1] || String(course[C_LINKPEN_()]).trim();
    let ss;
    try { ss = SpreadsheetApp.openById(ssId); } catch (e) { out.push(className + ': không mở được file phạt'); return; }
    const cwTitles = {};
    cwRows.forEach(r => {
      if (String(r[C['Course ID']]) !== courseId) return;
      const m = String(r[C['Tiêu đề']]).match(/^\s*L\s*(\d+)/i);
      if (m) cwTitles[Number(m[1])] = String(r[C['Tiêu đề']]);
    });
    const months = [[now.getFullYear(), now.getMonth()]];
    if (now.getDate() >= cfg.penaltyTabDay) months.push(now.getMonth() === 11 ? [now.getFullYear() + 1, 0] : [now.getFullYear(), now.getMonth() + 1]);
    months.forEach(([y, m]) => {
      const msg = createPenaltyMonthTab_(ss, readPenaltyBook_(ss), y, m, cwTitles);
      if (msg) out.push(className + ': ' + msg);
    });
  });
  if (out.length) log_('Tab tháng mới (file phạt)', out.join('\n'));
  return out.join('\n');
}

/** Cột "Link file phạt" trong sheet Lớp học. */
function C_LINKPEN_() { return COURSE_HEADERS.indexOf('Link file phạt'); }

/** noAdd: chỉ cập nhật dòng đã có (xem trước không ghi HS mới, để bước "HS mới" còn nhận ra họ). */
function writePenaltyMap_(sh, className, roster, match, noAdd) {
  const t = readTable_(SH.PENMAP, PENMAP_HEADERS);
  const idx = {};
  t.rows.forEach((r, i) => { if (String(r[0]) === className) idx[String(r[1]).toLowerCase()] = i; });
  const add = [];
  Object.keys(roster).forEach(e => {
    const m = match[e] || { name: '', how: '' };
    if (idx[e] !== undefined) {
      const r = t.rows[idx[e]];
      if (!String(r[3]).trim() && (r[3] !== m.name || r[4] !== m.how)) sh.getRange(idx[e] + 2, 4, 1, 2).setValues([[m.name, m.how]]);
    } else if (!noAdd) add.push([className, e, roster[e], m.name, m.how]);
  });
  if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, PENMAP_HEADERS.length).setValues(add);
}

/** Viết lại ô "TỔNG HỢP YÊU THƯƠNG" của tuần chứa buổi vừa điền (chỉ khi ô đang trống/mẫu hoặc do hệ thống viết). */
function updatePenaltySummary_(tab, block, sessCol, dryRun, props, ssId, lines) {
  if (block.sumRow < 0 || !block.weekStarts.length) return;
  const ws = block.weekStarts.filter(c => c <= sessCol).pop();
  if (ws === undefined) return;
  const next = block.weekStarts.filter(c => c > ws)[0];
  const lastCol = block.sessions.reduce((m, s) => Math.max(m, s.cols[s.cols.length - 1].col), ws);
  const we = next !== undefined ? next - 1 : lastCol;
  const fines = [];
  let total = 0;
  block.students.forEach(st => {
    let n = 0;
    for (let c = ws; c <= we; c++) if (String(tab.v[st.row][c]).trim() === PEN.MISSED) n++;
    if (n) { fines.push(st.name + ' - ' + n * PEN.FINE + 'k'); total += n * PEN.FINE; }
  });
  const text = '- Tổng yêu thương tuần: ' + total + 'k\n- Danh sách yêu thương:\n' + fines.join('\n');
  const cur = String(tab.v[block.sumRow][ws] || '');
  const pkey = 'PENSUM|' + ssId + '|' + tab.name + '|' + block.sumRow + '|' + ws;
  const mine = props.getProperty(pkey);
  if (cur === text) return;
  if (!(PEN_SUM_TEMPLATE.test(cur.replace(/\s+/g, ' ').trim()) || !cur.trim() || cur === mine)) return; // giáo viên tự viết: giữ nguyên
  lines.push((dryRun ? '[xem trước] ' : '') + tab.name + '!' + a1_(block.sumRow, ws) + ' · Tổng hợp tuần: ' + total + 'k (' + fines.length + ' HS)');
  if (dryRun) return;
  tab.sh.getRange(block.sumRow + 1, ws + 1).setValue(text);
  tab.v[block.sumRow][ws] = text;
  props.setProperty(pkey, text);
}

// ---------------------------------------------------------------------------
// LỚP MỚI: TỰ TẠO FILE PHẠT, THÊM HỌC SINH MỚI, THÊM LỚP VÀO WEB WRITING
// ---------------------------------------------------------------------------
function ssIdFrom_(link) {
  const s = String(link || '').trim();
  return (s.match(/\/d\/([\w-]+)/) || [])[1] || s;
}

/** "K233 5.5 TC - BTVN" -> "K233 TC" (giống tên file phạt các lớp cũ: "Check BTVN - K232 TM"). */
function shortClassCode_(name) {
  const base = String(name || '').replace(/\s*-\s*BTVN\s*$/i, '').trim();
  const short = base.split(/\s+/).filter(t => !/^\d+([.,]\d+)?$/.test(t)).join(' ');
  return short || base;
}

/** Tên lớp trên web Writing: tên lớp Classroom bỏ đuôi " - BTVN". */
function writingClassLabel_(name) {
  return String(name || '').replace(/\s*-\s*BTVN\s*$/i, '').trim().slice(0, 80) || String(name).slice(0, 80);
}

/** Tên HS trên Classroom -> tên ghi vào file phạt (bỏ số thứ tự ở đầu, VD "31.Dương Văn Tiến"). */
function cleanStudentName_(name) {
  return String(name || '').replace(/^[\d\s.)\-_]+(?=\S)/, '').replace(/\s+/g, ' ').trim();
}

/** Danh sách HS của lớp trên Classroom: [{ email, name }] (theo tên). */
function classroomRoster_(courseId) {
  const out = [];
  listAll_(tok => Classroom.Courses.Students.list(courseId, { pageSize: 100, pageToken: tok }), 'students').forEach(st => {
    const email = String((st.profile && st.profile.emailAddress) || '').trim().toLowerCase();
    const name = (st.profile && st.profile.name && st.profile.name.fullName) || '';
    if (email) out.push({ email, name: cleanStudentName_(name) || email });
  });
  return out.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

/**
 * Tài khoản không phải học sinh thật (tài khoản thử của giáo viên…): email của bạn, hoặc email đã có trong sheet
 * "Ghép tên HS" ở lớp khác nhưng chưa bao giờ ghép được với 1 tên trong file phạt.
 */
function nonStudentEmails_(mapRows, exceptClass) {
  const seen = {}, real = {};
  mapRows.forEach(r => {
    const e = String(r[1] || '').trim().toLowerCase();
    if (!e || String(r[0]) === exceptClass) return;
    seen[e] = true;
    const n = String(r[3] || '').trim();
    if (n && !/^\(bỏ qua\)$/i.test(n)) real[e] = true;
  });
  const out = {};
  Object.keys(seen).forEach(e => { if (!real[e]) out[e] = true; });
  try { out[Session.getEffectiveUser().getEmail().toLowerCase()] = true; } catch (e) { /* bỏ qua */ }
  return out;
}

/**
 * Đổi số dòng HS của 1 khối BTVN thành n: thêm/xoá dòng ở giữa khối (giữ dòng đầu và dòng cuối để công thức
 * kiểu =COUNTIF(C31:F45, …) tự co giãn), dòng thêm mới chép định dạng + danh sách chọn (Done/Late/Missed) của dòng đầu.
 * Trả về số dòng (1-based) của HS đầu tiên.
 */
function resizePenaltyBlock_(sh, b, n) {
  const m = b.students.length;
  if (!m) throw new PermanentError('khối BTVN không có dòng học sinh nào để làm mẫu');
  const firstRow = b.students[0].row + 1;
  if (n > m) {
    const after = m >= 2 ? b.students[m - 2].row + 1 : firstRow;
    sh.insertRowsAfter(after, n - m);
    const cols = sh.getMaxColumns();
    const src = sh.getRange(firstRow, 1, 1, cols), dst = sh.getRange(after + 1, 1, n - m, cols);
    src.copyTo(dst, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    src.copyTo(dst, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
  } else if (n < m) {
    sh.deleteRows(m >= 2 ? b.students[1].row + 1 : firstRow, m - n);
  }
  return firstRow;
}

/** Cột STT/TT bên trái cột "Họ và tên" (nếu có). */
function penaltyTtCol_(v, b) {
  const c = b.nameCol - 1;
  return c >= 0 && /^s?tt$/i.test(String((v[b.nameRow] || [])[c] || '').trim()) ? c : -1;
}

/** Tab "Danh sách Pairs": xoá dữ liệu lớp mẫu, ghi Name + Email của lớp mới (cột Pair/SĐT để trống cho giáo viên). */
function resetPairsTab_(sh, students, fromCode, toCode) {
  const v = sh.getDataRange().getDisplayValues();
  const h = v.findIndex(r => r.some(c => /^name$/i.test(String(c).trim())));
  if (h < 0) return;
  const ni = v[h].findIndex(c => /^name$/i.test(String(c).trim())), ei = v[h].findIndex(c => /^e-?mail$/i.test(String(c).trim()));
  const width = v[h].length;
  const lastRow = Math.max(sh.getLastRow(), h + 2);
  if (lastRow > h + 1) {
    const data = sh.getRange(h + 2, 1, lastRow - h - 1, width);
    data.breakApart();
    data.clearContent();
  }
  if (students.length) {
    const rows = students.map(st => { const r = new Array(width).fill(''); r[ni] = st.name; if (ei >= 0) r[ei] = st.email; return r; });
    sh.getRange(h + 2, 1, rows.length, width).setValues(rows);
  }
  if (fromCode && toCode) {
    for (let r = 0; r < h; r++) v[r].forEach((c, j) => {
      if (String(c).indexOf(fromCode) >= 0) sh.getRange(r + 1, j + 1).setValue(String(c).split(fromCode).join(toCode));
    });
  }
}

/**
 * Tạo file phạt cho lớp mới bằng cách nhân bản file phạt của lớp mẫu:
 *  - giữ tab BTVN của tháng này (đổi tên theo tháng) + tab Danh sách Pairs, xoá các tab tháng khác;
 *  - xoá phần nằm trên khối BTVN (bài tập thêm của HS lớp mẫu);
 *  - thay danh sách HS bằng HS trên Classroom, xoá dữ liệu cũ, điền tên buổi từ opts.startLesson (opts.startType 'RW'/'LS');
 *  - chia sẻ giống file mẫu.
 * Trả về { url, name, message }.
 */
function createClassPenaltyFile_(course, templateLink, students, opts) {
  const now = opts.now || new Date();
  const tplFile = DriveApp.getFileById(ssIdFrom_(templateLink));
  const parents = tplFile.getParents();
  const folder = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  const code = shortClassCode_(course.name);
  const tplCode = String(tplFile.getName()).replace(/^.*?-\s*/, '').trim();
  const file = tplFile.makeCopy('Check BTVN - ' + code, folder);
  const notes = [];
  try { file.setSharing(tplFile.getSharingAccess(), tplFile.getSharingPermission()); } catch (e) { /* tài khoản không cho đổi chia sẻ */ }
  try {
    const owner = (tplFile.getOwner() && tplFile.getOwner().getEmail() || '').toLowerCase();
    const editors = tplFile.getEditors().map(u => u.getEmail()).filter(e => e && e.toLowerCase() !== owner);
    if (editors.length) { file.addEditors(editors); notes.push('chia sẻ quyền sửa cho ' + editors.length + ' người như file mẫu'); }
  } catch (e) { /* bỏ qua */ }

  const ss = SpreadsheetApp.openById(file.getId());
  let book = readPenaltyBook_(ss);
  const withBlock = book.tabs.filter(t => t.blocks.length);
  if (!withBlock.length) throw new PermanentError('File phạt mẫu không có khối BTVN (dòng "Họ và tên" + các buổi Lxx)');
  const N = now.getMonth() + 1;
  const reN = new RegExp('T0?' + N + '(?!\\d)', 'i');
  const keep = withBlock.filter(t => reN.test(t.name))[0] || withBlock[0];
  // Xoá các tab theo tháng khác (dữ liệu của lớp mẫu), giữ tab Pairs và các tab không theo tháng
  ss.getSheets().forEach(sh => {
    const name = sh.getName();
    if (name === keep.name || /pair/i.test(name)) return;
    if (/T0?\d{1,2}(?!\d)/i.test(name) || book.tabs.some(t => t.name === name && t.blocks.length)) ss.deleteSheet(sh);
  });
  const tabName = /T0?\d{1,2}(?!\d)/i.test(keep.name) ? keep.name.replace(/T0?\d{1,2}(?!\d)/i, 'T' + N) : keep.name;
  if (tabName !== keep.name) keep.sh.setName(tabName);
  // Phần nằm trên khối BTVN đầu tiên (bảng bài tập thêm của HS lớp mẫu)
  const top = keep.blocks[0].nameRow - 3;
  if (top > 0) { keep.sh.deleteRows(1, top); notes.push('bỏ phần bài tập thêm của lớp mẫu phía trên bảng BTVN'); }

  // Danh sách HS: đổi số dòng (khối dưới trước để không lệch dòng), rồi ghi STT + tên
  const n = Math.max(students.length, 1);
  let tab = readPenaltyBook_(ss).tabs.filter(t => t.name === tabName)[0];
  tab.blocks.slice().sort((a, b) => b.nameRow - a.nameRow).forEach(b => {
    const ttCol = penaltyTtCol_(tab.v, b);
    const firstRow = resizePenaltyBlock_(tab.sh, b, n);
    tab.sh.getRange(firstRow, b.nameCol + 1, n, 1).setValues(students.length ? students.map(s => [s.name]) : [['(chưa có HS)']]);
    if (ttCol >= 0) tab.sh.getRange(firstRow, ttCol + 1, n, 1).setValues(Array.from({ length: n }, (_, i) => [i + 1]));
  });
  SpreadsheetApp.flush();

  // Tên buổi + nhãn tuần + xoá dữ liệu cũ; link Classroom ở ô đầu dòng "Tuần"
  tab = readPenaltyBook_(ss).tabs.filter(t => t.name === tabName)[0];
  const startType = opts.startType === 'LS' ? 'LS' : 'RW';
  const labels = [];
  tab.blocks.forEach(b => {
    const r = resetPenaltyBlock_(tab.sh, tab.v, b, now.getFullYear(), now.getMonth(),
      { prevNum: opts.startLesson - 1, prevType: startType === 'RW' ? 'LS' : 'RW', cwTitles: opts.cwTitles || {}, fromDate: now });
    labels.push.apply(labels, r.labels);
    notes.push.apply(notes, r.notes);
    const wr = b.nameRow - 3;
    if (wr >= 0) (tab.v[wr] || []).slice(0, b.nameCol + 1).forEach((c, j) => {
      if (/classroom\.google\.com/.test(String(c))) tab.sh.getRange(wr + 1, j + 1).setValue(String(c).replace(/https?:\/\/classroom\.google\.com\S*/g, course.link));
    });
  });
  const pairs = ss.getSheets().filter(sh => /pair/i.test(sh.getName()))[0];
  if (pairs) resetPairsTab_(pairs, students, tplCode, code);
  try { ss.setActiveSheet(tab.sh); ss.moveActiveSheet(1); } catch (e) { /* bỏ qua */ }
  return {
    url: ss.getUrl(), name: file.getName(),
    message: 'Đã tạo file phạt "' + file.getName() + '" (' + students.length + ' HS, tab "' + tabName + '"' +
      (labels.length ? ', buổi: ' + labels.join(', ') : '') + (notes.length ? '; ' + notes.join('; ') : '') + ')',
  };
}

/**
 * Thêm HS mới vào file phạt: 1 dòng trong mỗi khối BTVN của tab tháng này và tháng sau (nếu đã có), và 1 dòng ở tab Pairs.
 * Dòng mới chèn trước HS cuối khối (để công thức tổng tự mở rộng), rồi đánh lại STT.
 */
function addStudentsToPenaltyBook_(ss, book, students, now) {
  const months = [now.getMonth() + 1, now.getMonth() === 11 ? 1 : now.getMonth() + 2];
  const withBlock = book.tabs.filter(t => t.blocks.length);
  let tabs = withBlock.filter(t => months.some(m => new RegExp('T0?' + m + '(?!\\d)', 'i').test(t.name)));
  if (!tabs.length) tabs = withBlock.slice(0, 1);
  const k = students.length;
  tabs.forEach(tab => {
    tab.blocks.slice().sort((a, b) => b.nameRow - a.nameRow).forEach(b => {
      const m = b.students.length;
      if (!m) return;
      const ttCol = penaltyTtCol_(tab.v, b);
      const after = m >= 2 ? b.students[m - 2].row + 1 : b.students[0].row + 1;
      tab.sh.insertRowsAfter(after, k);
      const cols = tab.sh.getMaxColumns();
      const src = tab.sh.getRange(b.students[0].row + 1, 1, 1, cols), dst = tab.sh.getRange(after + 1, 1, k, cols);
      src.copyTo(dst, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      src.copyTo(dst, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
      tab.sh.getRange(after + 1, b.nameCol + 1, k, 1).setValues(students.map(s => [s.name]));
      if (ttCol >= 0) tab.sh.getRange(b.students[0].row + 1, ttCol + 1, m + k, 1).setValues(Array.from({ length: m + k }, (_, i) => [i + 1]));
    });
  });
  const pairs = book.tabs.filter(t => /pair/i.test(t.name))[0] || null;
  const pairSh = pairs ? pairs.sh : ss.getSheets().filter(sh => /pair/i.test(sh.getName()))[0];
  if (pairSh) {
    const v = pairSh.getDataRange().getDisplayValues();
    const h = v.findIndex(r => r.some(c => /^name$/i.test(String(c).trim())));
    if (h >= 0) {
      const ni = v[h].findIndex(c => /^name$/i.test(String(c).trim())), ei = v[h].findIndex(c => /^e-?mail$/i.test(String(c).trim()));
      let last = h;
      for (let r = h + 1; r < v.length; r++) if (v[r].some(c => String(c).trim())) last = r;
      students.forEach((st, i) => {
        pairSh.getRange(last + 2 + i, ni + 1).setValue(st.name);
        if (ei >= 0) pairSh.getRange(last + 2 + i, ei + 1).setValue(st.email);
      });
    }
  }
  return tabs.map(t => t.name);
}

/**
 * Mỗi giờ: HS mới vào lớp đang theo dõi (lần đầu xuất hiện trong bài nộp) ->
 *  - file phạt: nếu chưa có tên trong file thì thêm dòng (tab tháng này + tháng sau + Pairs) và ghi vào "Ghép tên HS";
 *  - web Writing: thêm vào lớp tương ứng (nếu lớp đã được thêm vào web Writing).
 * Chỉ áp dụng cho lớp đã có sẵn dữ liệu "Ghép tên HS" (để không thêm nhầm HS cũ chưa ghép được tên).
 */
function syncNewStudents_() {
  ensureHeaders_(SH.COURSES, COURSE_HEADERS);
  const courses = readTable_(SH.COURSES, COURSE_HEADERS).rows.filter(r => r[0] === true && r[4]);
  if (!courses.length) return '';
  const subRows = readTable_(SH.SUB, SUB_HEADERS).rows;
  const mapSh = initTable_(SH.PENMAP, PENMAP_HEADERS);
  const mapRows = readTable_(SH.PENMAP, PENMAP_HEADERS).rows;
  const props = PropertiesService.getScriptProperties();
  const now = new Date();
  const out = [];
  courses.forEach(course => {
    const courseId = String(course[4]), className = String(course[1]);
    const roster = {};
    subRows.forEach(r => { if (String(r[S['Course ID']]) === courseId && r[S['Email']]) roster[String(r[S['Email']]).trim().toLowerCase()] = String(r[S['Học sinh']]); });
    const skip = nonStudentEmails_(mapRows, className);

    if (course[C_LINKPEN_()]) {
      const known = {};
      let any = false;
      mapRows.forEach(r => { if (String(r[0]) === className) { any = true; known[String(r[1]).trim().toLowerCase()] = true; } });
      const newcomers = any ? Object.keys(roster).filter(e => !known[e] && !skip[e]) : [];
      if (newcomers.length) {
        let ss;
        try { ss = SpreadsheetApp.openById(ssIdFrom_(course[C_LINKPEN_()])); } catch (e) { out.push(className + ': không mở được file phạt'); return; }
        const book = readPenaltyBook_(ss);
        const match = matchPenaltyNames_(newcomers.map(e => ({ email: e, name: roster[e] })), book.sheetNames, book.pairEmails, {});
        const toAdd = newcomers.filter(e => !match[e].name && /không tìm thấy/.test(match[e].how))
          .map(e => ({ email: e, name: cleanStudentName_(roster[e]) || e }));
        if (toAdd.length) {
          const tabs = addStudentsToPenaltyBook_(ss, book, toAdd, now);
          toAdd.forEach(st => { match[st.email] = { name: st.name, how: 'HS mới — đã thêm vào file phạt' }; });
          out.push(className + ': thêm ' + toAdd.map(s => s.name).join(', ') + ' vào file phạt (' + tabs.join(', ') + ')');
        }
        const sub = {};
        newcomers.forEach(e => { sub[e] = roster[e]; });
        writePenaltyMap_(mapSh, className, sub, match);
      }
    }

    const label = props.getProperty('WRCLASS_' + courseId);
    if (label) {
      const list = Object.keys(roster).filter(e => !skip[e]).sort();
      const hash = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, label + '|' + list.join(',')));
      if (list.length && props.getProperty('WRCLASS_H_' + courseId) !== hash) {
        try {
          const r = ensureWritingClass_(label, list.map(e => ({ email: e, name: cleanStudentName_(roster[e]) || e })));
          props.setProperty('WRCLASS_H_' + courseId, hash);
          if (r.added) out.push(className + ': thêm ' + r.added + ' HS vào lớp "' + r.label + '" trên web Writing');
        } catch (e) { out.push(className + ': chưa thêm được HS vào web Writing (' + e.message + ')'); }
      }
    }
  });
  if (out.length) log_('HS mới', out.join('\n'));
  return out.length ? out.length + ' cập nhật HS mới' : '';
}

/** Web Writing: tạo lớp (hoặc dùng lớp cùng tên) và xếp HS chưa có lớp vào đó. */
function ensureWritingClass_(label, students) {
  const conn = writingConn_();
  if (!conn) throw new PermanentError('chưa kết nối web chấm Writing (menu IELTS Checker > 3)');
  return callWritingApi_(conn, 'portal.classes.ensure', { label, students: students.slice(0, 200) });
}

// ---- Web: lớp mới chờ xác nhận ----
function pNewCourses_() {
  ensureHeaders_(SH.COURSES, COURSE_HEADERS);
  const st = COURSE_HEADERS.indexOf('Trạng thái');
  return readTable_(SH.COURSES, COURSE_HEADERS).rows
    .filter(r => r[4] && r[0] !== true && String(r[st]) === COURSE_STATE.NEW)
    .map(r => ({ id: String(r[4]), name: String(r[1]), section: String(r[2] || ''), link: String(r[5] || ''), students: Number(r[3]) || 0 }));
}

function pCourseRow_(courseId) {
  const t = readTable_(SH.COURSES, COURSE_HEADERS);
  const i = t.rows.findIndex(r => String(r[4]) === String(courseId || ''));
  if (i < 0) throw new PortalError('not_found', 'Không tìm thấy lớp này trong sheet Lớp học.');
  return { t, i, row: t.rows[i] };
}

/** Kiểm tra lớp Classroom: tìm lớp mới ngay (không chờ job mỗi giờ). */
function portalRefreshCourses_() {
  const r = refreshCourses_();
  return { added: r.added, newClasses: pNewCourses_() };
}

/**
 * Bắt đầu theo dõi 1 lớp mới: { courseId, createPenalty, templateCourseId, startLesson, startType ('RW'|'LS'), addToWriting }.
 */
function portalTrackCourse_(p) {
  const { t, i, row } = pCourseRow_(p.courseId);
  const course = { id: String(row[4]), name: String(row[1]), link: String(row[5] || '') };
  const lines = [];
  let penaltyLink = String(row[C_LINKPEN_()] || '');
  const needRoster = p.createPenalty || p.addToWriting;
  const mapRows = readTable_(SH.PENMAP, PENMAP_HEADERS).rows;
  const skip = nonStudentEmails_(mapRows, course.name);
  const roster = needRoster ? classroomRoster_(course.id) : [];
  const students = roster.filter(s => !skip[s.email]);
  const skipped = roster.filter(s => skip[s.email]);

  if (p.createPenalty && !penaltyLink) {
    const tpl = t.rows.filter(r => String(r[4]) === String(p.templateCourseId || '') && r[C_LINKPEN_()])[0];
    if (!tpl) throw new PortalError('bad_request', 'Chọn lớp mẫu đã có file phạt.');
    const startLesson = Math.floor(Number(p.startLesson));
    if (!(startLesson >= 1 && startLesson <= 300)) throw new PortalError('bad_request', 'Buổi bắt đầu phải là số từ 1 đến 300.');
    const res = createClassPenaltyFile_(course, tpl[C_LINKPEN_()], students, { startLesson, startType: p.startType === 'LS' ? 'LS' : 'RW' });
    penaltyLink = res.url;
    t.sh.getRange(i + 2, C_LINKPEN_() + 1).setValue(penaltyLink);
    // "Ghép tên HS": tên trong file = tên Classroom; tài khoản không phải HS ghi sẵn để không bị thêm vào file sau này
    const mapSh = initTable_(SH.PENMAP, PENMAP_HEADERS);
    const names = {}, match = {};
    students.forEach(s => { names[s.email] = s.name; match[s.email] = { name: s.name, how: 'tên (file tự tạo)' }; });
    skipped.forEach(s => { names[s.email] = s.name; match[s.email] = { name: '', how: 'không phải HS (tài khoản thử?) — không đưa vào file phạt' }; });
    writePenaltyMap_(mapSh, course.name, names, match);
    lines.push(res.message);
  } else if (p.createPenalty) lines.push('Lớp đã có file phạt — giữ nguyên.');

  if (p.addToWriting) {
    const label = writingClassLabel_(course.name);
    try {
      const r = ensureWritingClass_(label, students.map(s => ({ email: s.email, name: s.name })));
      PropertiesService.getScriptProperties().setProperty('WRCLASS_' + course.id, label);
      lines.push('Web Writing: ' + (r.created ? 'đã tạo lớp "' : 'dùng lớp có sẵn "') + r.label + '", xếp ' + r.added + ' HS vào lớp' +
        (r.keptInOtherClass ? ' (' + r.keptInOtherClass + ' HS đang ở lớp khác, giữ nguyên)' : ''));
    } catch (e) {
      PropertiesService.getScriptProperties().setProperty('WRCLASS_' + course.id, label); // job mỗi giờ sẽ thử lại
      lines.push('Web Writing: chưa thêm được lớp (' + e.message + ') — hệ thống sẽ tự thử lại mỗi giờ.');
    }
  }
  if (skipped.length) lines.push('Không tính là HS: ' + skipped.map(s => s.email).join(', '));

  if (p.fromToday !== false) {
    PropertiesService.getScriptProperties().setProperty('TRACK_FROM_' + course.id, new Date().toISOString());
    lines.push('Bài giao trước hôm nay chỉ được theo dõi nộp bài, không tự chấm và không gửi lên web Writing.');
  } else {
    PropertiesService.getScriptProperties().setProperty('TRACK_FROM_' + course.id, '0');
  }
  t.sh.getRange(i + 2, 1).setValue(true);
  t.sh.getRange(i + 2, COURSE_HEADERS.indexOf('Trạng thái') + 1).setValue(COURSE_STATE.ON);
  if (roster.length) t.sh.getRange(i + 2, 4).setValue(roster.length);
  lines.unshift('Đã bắt đầu theo dõi "' + course.name + '". Bài tập và bài nộp sẽ được đồng bộ ở lần chạy tự động tiếp theo (tối đa 1 giờ).');
  log_('Lớp mới', lines.join('\n'));
  return { message: lines.join('\n'), penaltyLink };
}

function portalIgnoreCourse_(p) {
  const { t, i } = pCourseRow_(p.courseId);
  t.sh.getRange(i + 2, 1).setValue(false);
  t.sh.getRange(i + 2, COURSE_HEADERS.indexOf('Trạng thái') + 1).setValue(COURSE_STATE.IGNORED);
  return { ignored: true };
}

// ---------------------------------------------------------------------------
// GỬI NHẬN XÉT ĐÃ DUYỆT
// ---------------------------------------------------------------------------
/**
 * Bài AI đã chấm "chờ duyệt" mà giáo viên chưa duyệt sau N giờ (cấu hình "Tự duyệt bài chờ duyệt sau (giờ)",
 * mặc định 24, 0 = tắt) kể từ lúc chấm: tự tick "Duyệt gửi" để lượt gửi nhận xét gửi cho HS.
 * Chỉ áp dụng cho bài chấm sau lần chạy đầu tiên của tính năng (AUTO_APPROVE_SINCE).
 */
function autoApproveOverdue_() {
  ensureConfigRows_();
  const hours = Number(getConfig_().autoApproveH);
  if (!(hours > 0)) return '';
  const cutoff = Date.now() - hours * 3600000;
  // Chỉ bài chấm sau khi bật tính năng: bài tồn đọng cũ không bị gửi hàng loạt
  const props = PropertiesService.getScriptProperties();
  let since = Number(props.getProperty('AUTO_APPROVE_SINCE') || 0);
  if (!since) { since = Date.now(); props.setProperty('AUTO_APPROVE_SINCE', String(since)); }
  const t = readTable_(SH.SUB, SUB_HEADERS);
  const rows = [];
  t.rows.forEach((r, i) => {
    if (r[S['Duyệt gửi']] === true || r[S['Đã gửi lúc']] || !r[S['Email']]) return;
    if (!/chờ duyệt/.test(String(r[S['Trạng thái chấm']] || ''))) return;
    // Bài AI chấm mà không có band (kết quả lỗi): thầy xem, không tự gửi (17/12: bài Vương bị tự gửi khi thiếu band)
    if (r[S['Band']] === '' || r[S['Band']] === null || r[S['Band']] === undefined) return;
    const at = r[S['Chấm lúc']];
    const ms = at instanceof Date ? at.getTime() : Date.parse(at);
    if (!ms || isNaN(ms) || ms > cutoff || ms < since) return;
    rows.push(i);
  });
  if (!rows.length) return '';
  const sh = rawSheet_(t);
  rows.forEach(i => { t.rows[i][S['Duyệt gửi']] = true; sh.getRange(i + 2, S['Duyệt gửi'] + 1).setValue(true); });
  // Nhớ bài hệ thống tự duyệt: band chưa được thầy xem, không tính vào độ lệch AI / bài mẫu
  let autoIds = {};
  try { autoIds = JSON.parse(props.getProperty('AUTO_APPROVED_IDS') || '{}'); } catch (e) { autoIds = {}; }
  rows.forEach(i => { autoIds[String(t.rows[i][S['Submission ID']])] = true; });
  props.setProperty('AUTO_APPROVED_IDS', JSON.stringify(autoIds));
  return 'Tự duyệt ' + rows.length + ' bài chờ duyệt quá ' + hours + ' giờ';
}

function sendApprovedFeedback_() {
  const cfg = getConfig_();
  let autoIds = {};
  try { autoIds = JSON.parse(PropertiesService.getScriptProperties().getProperty('AUTO_APPROVED_IDS') || '{}'); } catch (e) { autoIds = {}; }
  const t = readTable_(SH.SUB, SUB_HEADERS);
  let sent = 0, skipped = 0;
  let cwById = null, keys = null, info = null;
  const formCache = {};
  for (let i = 0; i < t.rows.length; i++) {
    const r = t.rows[i];
    if (r[S['Duyệt gửi']] !== true || r[S['Đã gửi lúc']] || !r[S['Email']]) continue;
    if (/web/i.test(String(r[S['Trạng thái chấm']]))) continue; // web chấm Writing tự gửi email kết quả
    if (MailApp.getRemainingDailyQuota() < 1) { skipped++; continue; }
    if (timeUp_()) break;
    // Reading/Listening có đáp án: gửi bản đầy đủ (câu sai + giải thích)
    if (/^Reading|^Listening/.test(String(r[S['Kỹ năng']])) && String(r[S['Trạng thái chấm']]) === 'Đã chấm') {
      if (!cwById) {
        cwById = {};
        readTable_(SH.CW, CW_HEADERS).rows.forEach(w => { cwById[String(w[C['CourseWork ID']])] = w; });
        keys = loadAnswerKeys_(); info = loadKeyInfo_();
      }
      const w = cwById[String(r[S['CourseWork ID']])];
      const ctx = w ? rlContext_(w, String(r[S['Kỹ năng']]), keys, info) : null;
      if (ctx) {
        let answers = null;
        if (ctx.formUrl) {
          const resp = getFormResponses_(ctx.formUrl, formCache)[String(r[S['Email']]).toLowerCase()];
          answers = resp ? resp.answers : null;
        }
        const mail = rlResultEmail_(r, ctx, answers, cfg);
        MailApp.sendEmail({ to: r[S['Email']], subject: mail.subject, body: mail.text, htmlBody: mail.html, name: cfg.teacherName || undefined });
        t.sh.getRange(i + 2, S['Đã gửi lúc'] + 1).setValue(new Date());
        sent++;
        continue;
      }
    }
    const attachments = [];
    const docId = feedbackDocId_(r);
    if (docId) {
      try { attachments.push(DriveApp.getFileById(docId).getAs(MimeType.PDF).setName('Nhan xet - ' + r[S['Bài tập']] + '.pdf')); }
      catch (e) { /* gửi không đính kèm */ }
    }
    if (String(r[S['Kỹ năng']]) === 'Speaking') { try { recordSpeakingFinal_(r, autoIds[String(r[S['Submission ID']])] === true); } catch (e) { /* bỏ qua */ } }
    let mail = String(r[S['Kỹ năng']]) === 'Speaking' ? speakingMail_(r, cfg) : null;
    if (mail && mail.pdf) attachments.splice(0, attachments.length, mail.pdf);
    if (!mail) mail = feedbackEmail_(r, cfg, attachments.length > 0);
    MailApp.sendEmail({
      to: r[S['Email']], subject: mail.subject, body: mail.text, htmlBody: mail.html,
      attachments, name: cfg.teacherName || undefined,
    });
    t.sh.getRange(i + 2, S['Đã gửi lúc'] + 1).setValue(new Date());
    delete autoIds[String(r[S['Submission ID']])];
    sent++;
  }
  try { PropertiesService.getScriptProperties().setProperty('AUTO_APPROVED_IDS', JSON.stringify(autoIds)); } catch (e) { /* bỏ qua */ }
  return sent || skipped ? 'Đã gửi ' + sent + ' nhận xét' + (skipped ? ', ' + skipped + ' chờ vì hết hạn mức email hôm nay' : '') + '.' : '';
}

// ---------------------------------------------------------------------------
// NHẮC NHỞ & BÁO CÁO
// ---------------------------------------------------------------------------
function sendReminders_() {
  const cfg = getConfig_();
  const tz = Session.getScriptTimeZone();
  const t = readTable_(SH.SUB, SUB_HEADERS);
  const now = Date.now();
  const today = Utilities.formatDate(new Date(), tz, 'yyyyMMdd');
  const byEmail = {};
  const cwLinks = {};
  readTable_(SH.CW, CW_HEADERS).rows.forEach(w => { cwLinks[String(w[C['CourseWork ID']])] = String(w[C['Link']] || ''); });
  t.rows.forEach((r, i) => {
    const st = r[S['Trạng thái']];
    const due = r[S['Hạn nộp']];
    if (!r[S['Email']] || !(due instanceof Date) || [STATUS.NOT_YET, STATUS.MISSING].indexOf(st) < 0) return;
    const last = r[S['Nhắc lần cuối']];
    if (last instanceof Date && Utilities.formatDate(last, tz, 'yyyyMMdd') === today) return;
    const diff = due.getTime() - now;
    let kind = null;
    if (diff > 0 && diff <= cfg.remindBeforeH * 3600e3) kind = 'soon';
    else if (diff <= 0 && cfg.remindOverdue && -diff <= cfg.remindMaxDays * 86400e3) kind = 'late';
    if (!kind) return;
    const e = String(r[S['Email']]);
    const g = byEmail[e] = byEmail[e] || { name: r[S['Học sinh']], items: [], rows: [], seen: {} };
    g.rows.push(i);
    const cwId = String(r[S['CourseWork ID']]);
    const formDone = /^Đã chấm/.test(String(r[S['Trạng thái chấm']] || '')) && /^Reading|^Listening/.test(String(r[S['Kỹ năng']]));
    if (!g.seen[cwId]) { g.seen[cwId] = { formDone }; g.items.push({ i, r, kind, link: cwLinks[cwId] || '', state: g.seen[cwId] }); } // bài gộp: nhắc 1 lần
    else if (formDone) g.seen[cwId].formDone = true;
  });

  let sent = 0, skipped = 0;
  const stamp = new Date();
  Object.keys(byEmail).forEach(email => {
    if (MailApp.getRemainingDailyQuota() < 1) { skipped++; return; }
    const g = byEmail[email];
    const mail = reminderEmail_(g, cfg, tz, now);
    MailApp.sendEmail({ to: email, subject: mail.subject, body: mail.text, htmlBody: mail.html, name: cfg.teacherName || undefined });
    g.rows.forEach(i => t.sh.getRange(i + 2, S['Nhắc lần cuối'] + 1).setValue(stamp));
    sent++;
  });
  return 'Đã gửi nhắc nhở cho ' + sent + ' học sinh' + (skipped ? ', ' + skipped + ' chưa gửi được vì hết hạn mức email' : '') + '.';
}

// ---- Kiểm tra sức khoẻ hệ thống (chạy cùng báo cáo ngày; giáo viên bấm "Kiểm tra ngay" trên Tổng quan) ----
/**
 * - Trang web cần bản nào (version.json trên GitHub Pages) và 2 web app đang chạy bản nào
 * - Web Writing có trả lời không
 * - Lỗi trình duyệt / lỗi portal trong 24 giờ qua (sheet Nhật ký)
 * - Trigger tự động còn không
 * Lưu kết quả vào Script Properties (HEALTH_LAST) để trang Tổng quan hiện lại.
 */
function healthCheck_() {
  const cfg = getConfig_();
  const problems = [], notes = [];
  let expected = null;
  try {
    const r = UrlFetchApp.fetch(cfg.writingAppUrl + 'version.json?t=' + Date.now(), { muteHttpExceptions: true, followRedirects: true });
    if (r.getResponseCode() === 200) expected = JSON.parse(r.getContentText());
    else notes.push('Không đọc được version.json của trang web (HTTP ' + r.getResponseCode() + ').');
  } catch (e) { notes.push('Không đọc được version.json của trang web: ' + e.message); }

  let writingVersion = null;
  try {
    const p = PropertiesService.getScriptProperties();
    const res = rawWritingCall_(p.getProperty('WRITING_API_URL') || DEFAULT_WRITING_API, { action: 'config.get' });
    if (res && res.ok) writingVersion = String((res.data && res.data.serverVersion) || 'cũ (chưa báo phiên bản)');
    else problems.push('Web app Writing trả lỗi: ' + ((res && res.error && res.error.message) || 'không rõ'));
  } catch (e) { problems.push('Không gọi được web app Writing: ' + e.message); }

  if (expected && writingVersion && expected.backend && writingVersion !== expected.backend) {
    problems.push('Web app Writing đang chạy bản ' + writingVersion + ', trang web cần bản ' + expected.backend +
      ' → mở dự án "IELTS Writing Checker" > Triển khai > Quản lý tùy chọn triển khai > bút chì > Phiên bản mới > Triển khai.');
  }
  if (expected && expected.classroom && expected.classroom !== CLASSROOM_VERSION) {
    problems.push('Code của hệ thống Lớp học là bản ' + CLASSROOM_VERSION + ', trang web cần bản ' + expected.classroom + '.');
  }

  // Lỗi trong 24 giờ qua
  try {
    const sh = sheet_(SH.LOG), last = sh.getLastRow();
    if (last > 1) {
      const since = Date.now() - 86400e3;
      const rows = sh.getRange(Math.max(2, last - 499), 1, Math.min(500, last - 1), 3).getValues()
        .filter(r => r[0] instanceof Date && r[0].getTime() >= since);
      const ce = currentClientErrors_(rows, expected && expected.builtAt);
      const client = ce.current, portal = rows.filter(r => r[1] === LOG_PORTAL_ERROR);
      if (ce.old) notes.push(ce.old + ' lỗi trang web trong 24 giờ qua thuộc bản web cũ (đã có bản mới) nên không tính.');
      if (client.length) problems.push(client.length + ' lỗi hiển thị trên trang web trong 24 giờ qua (sheet Nhật ký, dòng "' + LOG_CLIENT_ERROR + '"). Gần nhất: ' + String(client[client.length - 1][2]).split('\n')[0].slice(0, 200));
      if (portal.length) problems.push(portal.length + ' lỗi máy chủ Lớp học trong 24 giờ qua (sheet Nhật ký, dòng "' + LOG_PORTAL_ERROR + '"). Gần nhất: ' + String(portal[portal.length - 1][2]).split('\n')[0].slice(0, 200));
    }
  } catch (e) { notes.push('Không đọc được sheet Nhật ký: ' + e.message); }

  const down = PropertiesService.getScriptProperties().getProperty('AI_DOWN_SINCE');
  if (down && Date.now() - new Date(down).getTime() > 3 * 3600e3) {
    problems.push('Gemini quá tải liên tục từ ' + Utilities.formatDate(new Date(down), Session.getScriptTimeZone(), 'HH:mm dd/MM') +
      ': bài Speaking và bài viết tay đang chờ (các bài khác vẫn chấm). Có thể đổi "Model Gemini" trong Cấu hình sang gemini-flash-lite-latest.');
  }
  // Hàng chờ Gemini của web Writing: bài chờ chấm quá 3 giờ là hàng chờ bị kẹt (bài sẽ không được tự gửi sau 24 giờ)
  try {
    const conn = writingConn_();
    if (conn) {
      const wh = callWritingApi_(conn, 'portal.health', {});
      const st = (wh && wh.aiStuck) || {};
      if (st.stuck) problems.push(st.stuck + ' bài Writing chờ Gemini chấm quá ' + (wh.aiStuckHours || 3) + ' giờ (lâu nhất ' + st.oldestHours +
        ' giờ). Hệ thống tự thử lại mỗi giờ; nếu còn kéo dài, vào Công cụ Writing → Chấm tự động kiểm tra khoá Gemini và hạn mức, hoặc chấm tay / Duyệt nhanh.');
    }
  } catch (e) { notes.push('Không kiểm tra được hàng chờ Gemini của web Writing: ' + e.message); }

  const rh = runHealth_();
  if (rh.stale) problems.push('Chưa có lượt chạy tự động nào xong từ ' + Utilities.formatDate(new Date(rh.lastOk), Session.getScriptTimeZone(), 'HH:mm dd/MM') +
    ': bài mới không được chấm.' + (rh.crash ? ' ' + rh.crash.msg : ''));
  else if (rh.crash) problems.push(rh.crash.msg);

  const fns = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction());
  if (fns.indexOf('hourlyJob') < 0) problems.push('Không thấy trigger chạy mỗi giờ (hourlyJob): bài nộp sẽ không được chấm tự động. Menu IELTS Checker > Bật tự động.');

  const out = { checkedAt: new Date().toISOString(), ok: !problems.length, problems, notes, versions: { site: expected, writing: writingVersion, classroom: CLASSROOM_VERSION } };
  try { PropertiesService.getScriptProperties().setProperty('HEALTH_LAST', JSON.stringify(out).slice(0, 8000)); } catch (e) { /* bỏ qua */ }
  return out;
}

function lastHealth_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('HEALTH_LAST') || 'null'); } catch (e) { return null; }
}

/**
 * Việc cần làm hôm nay (trang Tổng quan + email báo cáo sáng):
 * review: Speaking/bài AI chấm chờ duyệt · web: Writing chờ chấm trên web · manual: cần xem tay
 * formPending: HS đã làm Form R/L nhưng chưa bấm Nộp trên Classroom (bài chưa quá hạn quá N ngày).
 */
const INCOMPLETE_REPORT_DAYS = 3;
function todoLists_(subs, cfg) {
  const now = Date.now();
  const out = { review: [], web: [], manual: [], formPending: [], incompleteOld: [] };
  const seenForm = {};
  subs.forEach(r => {
    const gs = String(r[S['Trạng thái chấm']] || '');
    const item = { student: pStr_(r[S['Học sinh']]), title: pStr_(r[S['Bài tập']]), className: pStr_(r[S['Lớp']]), skill: pStr_(r[S['Kỹ năng']]), id: pStr_(r[S['Submission ID']]), status: gs.slice(0, 160) };
    const kind = pGradeKind_(gs, r);
    if (kind === 'review') out.review.push(item);
    else if (kind === 'web') out.web.push(item);
    else if (kind === 'error') out.manual.push(item);
    else if (kind === 'incomplete') {
      // 26/12: HS nộp thiếu (đã được báo) mà quá 3 ngày chưa sửa file: thầy nhắc trực tiếp trên lớp
      const at = r[S['Chấm lúc']];
      const days = at instanceof Date ? (now - at.getTime()) / 86400e3 : 0;
      if (days >= INCOMPLETE_REPORT_DAYS && days <= 14) out.incompleteOld.push(Object.assign(item, { days: Math.floor(days) }));
    }
    const st = r[S['Trạng thái']];
    const due = r[S['Hạn nộp']];
    if ([STATUS.NOT_YET, STATUS.MISSING].indexOf(st) >= 0 && /^Đã chấm/.test(gs) && /^Reading|^Listening/.test(item.skill) &&
        due instanceof Date && now - due.getTime() <= cfg.remindMaxDays * 86400e3) {
      const k = r[S['Email']] + '|' + r[S['CourseWork ID']];
      if (!seenForm[k]) { seenForm[k] = true; out.formPending.push(Object.assign(item, { dueAt: pIso_(due) })); }
    }
  });
  return out;
}

function sendTeacherReport_() {
  const cfg = getConfig_();
  const tz = Session.getScriptTimeZone();
  const cw = readTable_(SH.CW, CW_HEADERS).rows;
  const subs = readTable_(SH.SUB, SUB_HEADERS).rows;
  const now = Date.now();
  const recent = cw.filter(r => r[C['Hạn nộp']] instanceof Date && Math.abs(r[C['Hạn nộp']].getTime() - now) <= 7 * 86400e3)
    .sort((a, b) => a[C['Hạn nộp']] - b[C['Hạn nộp']]);
  const pending = subs.filter(r => /chờ duyệt/.test(String(r[S['Trạng thái chấm']])) && r[S['Duyệt gửi']] !== true).length;
  const errors = subs.filter(r => String(r[S['Trạng thái chấm']]).indexOf('Lỗi') === 0).length;
  const webPending = subs.filter(r => String(r[S['Trạng thái chấm']]).indexOf('Đã gửi lên web') === 0).length;

  let health = null;
  try { health = healthCheck_(); } catch (e) { health = { ok: false, problems: ['Không chạy được bước kiểm tra hệ thống: ' + e.message], notes: [] }; }
  // Bài chờ chấm quá 24 giờ (AI lỗi kéo dài, hết hạn mức…): báo trong email để thầy/cô xử lý
  const stale = waitingList_(subs).filter(w => w.hours >= WAIT_STALE_HOURS);
  if (stale.length && health) {
    health.ok = false;
    health.problems = (health.problems || []).concat([stale.length + ' bài chờ chấm quá ' + WAIT_STALE_HOURS + ' giờ: ' +
      stale.slice(0, 8).map(w => w.student + ' (' + w.title + ' · ' + w.skill + ', ' + w.hours + ' giờ — ' + w.status.slice(0, 80) + ')').join('; ') +
      (stale.length > 8 ? '; …' : '') + '. Mở trang Bài nộp để chấm tay hoặc bấm "Chấm lại".']);
  }
  const mail = teacherReportEmail_(cfg, tz, recent, subs, pending, webPending, errors, health, todoLists_(subs, cfg));
  MailApp.sendEmail({ to: cfg.reportEmail, subject: (health && !health.ok ? '⚠ ' : '') + mail.subject, htmlBody: mail.html });
  return 'Đã gửi báo cáo tới ' + cfg.reportEmail;
}

function buildOverview_() {
  const subs = subHistory_();
  const now = new Date();
  const map = {};
  const counted = {};
  subs.forEach(r => {
    const k = r[S['Course ID']] + '|' + r[S['User ID']];
    const o = map[k] = map[k] || { cls: r[S['Lớp']], name: r[S['Học sinh']], email: r[S['Email']], due: 0, on: 0, late: 0, miss: 0, b: { R: [], L: [], W: [], S: [] } };
    const st = r[S['Trạng thái']];
    const due = r[S['Hạn nộp']];
    const submitted = !!r[S['Nộp lúc']];
    const once = k + '|' + r[S['CourseWork ID']]; // bài gộp nhiều phần: chỉ đếm 1 lần
    const first = !counted[once];
    counted[once] = true;
    if (first && due instanceof Date && due <= now) {
      o.due++;
      if (!submitted) o.miss++;
    }
    if (first && submitted) { if (st === STATUS.LATE || (due instanceof Date && r[S['Nộp lúc']] > due)) o.late++; else o.on++; }
    const band = Number(r[S['Band']]);
    if (r[S['Band']] !== '' && !isNaN(band)) {
      const sk = String(r[S['Kỹ năng']]).charAt(0);
      if (o.b[sk]) o.b[sk].push(band);
    }
  });
  const avg = a => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length * 10) / 10 : '');
  const rows = Object.keys(map).map(k => {
    const o = map[k];
    const rate = o.due ? (o.due - o.miss) / o.due : '';
    return [o.cls, o.name, o.email, o.due, o.on, o.late, o.miss, rate, avg(o.b.R), avg(o.b.L), avg(o.b.W), avg(o.b.S)];
  }).sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])));
  const sh = sheet_(SH.OVERVIEW);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 12).clearContent();
  if (rows.length) {
    sh.getRange(2, 1, rows.length, 12).setValues(rows);
    sh.getRange(2, 8, rows.length, 1).setNumberFormat('0%');
  }
}

// ---------------------------------------------------------------------------
// TIỆN ÍCH
// ---------------------------------------------------------------------------
function indexMap_(headers) { const m = {}; headers.forEach((h, i) => { m[h] = i; }); return m; }

function sheet_(name) {
  if (TABLE_MEMO_) delete TABLE_MEMO_[name]; // có thể sắp ghi trực tiếp: đọc lại bảng ở lần sau
  const ss = SpreadsheetApp.getActive();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function initTable_(name, headers) {
  const sh = sheet_(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    styleHeader_(sh, headers.length);
  }
  return sh;
}

function styleHeader_(sh, n) {
  sh.getRange(1, 1, 1, n).setFontWeight('bold').setBackground('#3949ab').setFontColor('#ffffff');
  sh.setFrozenRows(1);
}

function cellSame_(a, b) {
  if (a === b) return true;
  if (a && b && typeof a.getTime === 'function' && typeof b.getTime === 'function') return a.getTime() === b.getTime();
  return false;
}

/**
 * Bảng đã đọc trong lượt chạy tự động hiện tại (null: không nhớ, VD trang web gọi). Mỗi bảng chỉ đọc 1 lần;
 * bất kỳ lần ghi nào qua t.sh / sheet_() đều xoá bản nhớ của bảng đó, lần đọc sau đọc lại từ sheet.
 * writeGrade_/flushGrades_/writeCols_ ghi qua t.rawSh vì đã cập nhật t.rows cùng lúc (bản nhớ vẫn đúng).
 */
let TABLE_MEMO_ = null;
/** Google Sheet tự hiểu điểm "7/8" thành ngày 07/08 (mọi bài có tổng ≤ 12 câu): đổi lại thành điểm "đúng/tổng". */
function fixScoreDate_(r) {
  r[S['Điểm']] = scoreFromDate_(r[S['Điểm']]);
  return r;
}
/** Ô ngày, hoặc chữ "07/08/2026" (ô ngày đã bị đổi sang định dạng chữ) → "7/8"; giá trị khác giữ nguyên. */
function scoreFromDate_(v) {
  if (v instanceof Date) return v.getDate() + '/' + (v.getMonth() + 1);
  const m = typeof v === 'string' && v.match(/^(\d{1,2})\/(\d{1,2})\/20\d\d$/);
  return m ? Number(m[1]) + '/' + Number(m[2]) : v;
}
/** Đặt cột Điểm là chữ và ghi lại các ô đã thành ngày (1 lần mỗi bản mới). */
function healScoreColumn_() {
  const sh = sheet_(SH.SUB);
  const last = sh.getLastRow();
  const col = S['Điểm'] + 1;
  // Đọc TRƯỚC khi đổi định dạng: đổi sang chữ rồi mới đọc thì ô ngày thành chữ "07/08/2026" (lỗi bản 2026-12-28.2)
  const vals = last < 2 ? [] : sh.getRange(2, col, last - 1, 1).getValues();
  sh.getRange(1, col, sh.getMaxRows(), 1).setNumberFormat('@');
  let n = 0;
  vals.forEach((v, i) => {
    const fixed = scoreFromDate_(v[0]);
    if (fixed === v[0]) return;
    sh.getRange(i + 2, col).setValue(fixed);
    n++;
  });
  return n;
}
function readTable_(name, headers) {
  const memo = TABLE_MEMO_;
  if (memo && memo[name] && memo[name].headers.length === headers.length) return memo[name];
  const raw = sheet_(name);
  const last = raw.getLastRow();
  const rows = last > 1 ? raw.getRange(2, 1, last - 1, headers.length).getValues() : [];
  if (name === SH.SUB) rows.forEach(fixScoreDate_);
  const t = { sh: raw, rawSh: raw, rows, orig: rows.map(r => r.slice()), headers };
  if (memo && typeof Proxy === 'function') {
    try {
      t.sh = new Proxy(raw, {
        get(target, prop) {
          const v = target[prop];
          if (typeof v !== 'function') return v;
          return function () {
            if (TABLE_MEMO_) delete TABLE_MEMO_[name];
            return v.apply(target, arguments);
          };
        },
      });
      memo[name] = t;
    } catch (e) { t.sh = raw; }
  }
  return t;
}
const rawSheet_ = t => t.rawSh || t.sh;

function writeCols_(t, c0, c1) {
  if (!t.rows.length) return;
  if (t.orig && t.orig.length === t.rows.length) {
    let dirty = false;
    outer: for (let i = 0; i < t.rows.length; i++) {
      for (let c = c0; c <= c1; c++) {
        if (!cellSame_(t.rows[i][c], t.orig[i][c])) { dirty = true; break outer; }
      }
    }
    if (!dirty) return;
  }
  rawSheet_(t).getRange(2, c0 + 1, t.rows.length, c1 - c0 + 1).setValues(t.rows.map(r => r.slice(c0, c1 + 1)));
  if (t.orig && t.orig.length === t.rows.length) {
    for (let i = 0; i < t.rows.length; i++) {
      for (let c = c0; c <= c1; c++) t.orig[i][c] = t.rows[i][c];
    }
  }
}

function indexBy_(rows, col) {
  const m = {};
  rows.forEach((r, i) => { if (r[col] !== '') m[String(r[col])] = i; });
  return m;
}

/** Lỗi tạm thời của Google (máy chủ bận, quá tải, hết thời gian chờ): thử lại sau vài giây là được. */
const TRANSIENT_RE_ = /internal error|backend error|service (is )?(currently )?unavailable|currently unavailable|temporarily|try again|timed? ?out|deadline exceeded|rate limit|quota exceeded for quota metric|too many requests|\b(429|500|502|503|504)\b|empty response|address unavailable/i;

/** Gọi fn; gặp lỗi tạm thời thì đợi rồi thử lại (tối đa 3 lần). Lỗi khác (thiếu quyền, không tìm thấy…) báo ngay. */
function withRetry_(fn, waits) {
  waits = waits || [2000, 6000];
  for (let attempt = 0; ; attempt++) {
    try { return fn(); }
    catch (e) {
      if (attempt >= waits.length || !TRANSIENT_RE_.test(String(e && e.message || e))) throw e;
      Utilities.sleep(waits[attempt]);
    }
  }
}

function listAll_(fetchPage, key) {
  let out = [], token;
  do {
    const tok = token;
    const res = withRetry_(() => fetchPage(tok)) || {};
    out = out.concat(res[key] || []);
    token = res.nextPageToken;
  } while (token);
  return out;
}

function esc_(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function log_(event, detail) {
  try {
    const sh = sheet_(SH.LOG);
    sh.appendRow([new Date(), event, String(detail || '').slice(0, 5000)]);
    if (sh.getLastRow() > 1000) sh.deleteRows(2, 200);
  } catch (e) { console.error(e); }
}

/** Chạy từ trình chỉnh sửa Apps Script: kiểm tra Gemini API key bằng 1 lượt gọi nhỏ. */
function kiemTraGemini() {
  const cfg = getConfig_();
  const res = callGemini_([{ text: 'Reply with JSON only: {"ok": true}' }], cfg);
  const msg = 'Gemini OK — model ' + cfg.model + ' trả lời: ' + JSON.stringify(res);
  console.log(msg);
  return msg;
}

/** Chạy từ trình chỉnh sửa Apps Script: xem trước sẽ điền gì vào file phạt (không ghi gì vào file phạt). */
function xemTruocFilePhat() {
  const r = fillPenaltySheets_(true);
  const parts = r.report.split('\n\nLưu ý:\n');
  const lines = parts[0].split('\n');
  const count = re => lines.filter(l => re.test(l)).length;
  console.log('Sẽ điền ' + count(/: (Done|Late|Missed 10k)$/) + ' ô: Done ' + count(/: Done$/) + ', Late ' + count(/: Late$/) +
    ', Missed 10k ' + count(/: Missed 10k$/) + '\nTổng hợp tuần:\n' + lines.filter(l => /Tổng hợp tuần/.test(l)).join('\n') +
    '\nMissed:\n' + lines.filter(l => /Missed 10k$/.test(l)).join('\n'));
  console.log('Lưu ý:\n' + (parts[1] || 'không có'));
  return r.summary;
}

/** Chạy từ trình chỉnh sửa Apps Script: điền file phạt ngay (giống menu "File phạt: điền ngay"). */
function dienFilePhat() {
  const r = fillPenaltySheets_(false);
  console.log(r.summary || 'Không có ô nào cần điền');
  console.log(r.report.split('\n').filter(l => /Tổng hợp tuần|Lưu ý|^- /.test(l)).join('\n'));
  return r.summary;
}

/** Chạy từ trình chỉnh sửa Apps Script: tạo tab tháng mới trong file phạt ngay. */
function taoTabThangMoi() {
  const r = ensurePenaltyMonthTabs_();
  console.log(r || 'Các file phạt đã có đủ tab tháng.');
  return r;
}

// ---------------------------------------------------------------------------
// WEB PORTAL API (khu "Lớp học" trên web Writing)
//  Web Writing gửi {action, token, payload}. token là phiên đăng nhập của web Writing:
//  hệ thống hỏi lại web Writing (me.get) để biết ai đang đăng nhập — không bao giờ tin vai trò/email do trình duyệt gửi.
//  Giáo viên (role admin trên web Writing): xem/sửa mọi thứ. Học sinh: chỉ dữ liệu có email của chính mình.
//  Triển khai: Triển khai > Bản triển khai mới > Ứng dụng web · Thực thi: Tôi · Ai có quyền: Bất kỳ ai.
// ---------------------------------------------------------------------------
class PortalError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function doGet() { return portalJson_({ ok: true, data: { service: 'ielts-classroom', version: CLASSROOM_VERSION } }); }

function doPost(e) {
  let body;
  try { body = JSON.parse((e && e.postData && e.postData.contents) || ''); } catch (err) { body = null; }
  if (!body || typeof body.action !== 'string') return portalJson_({ ok: false, error: { code: 'bad_request', message: 'Yêu cầu không hợp lệ.' } });
  return portalJson_(portalHandle_(body.action, String(body.token || ''), body.payload || {}));
}

function portalJson_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

const PORTAL_TEACHER = {
  'writing.scoresNow': () => writingScoresNow_(),
  'sync.now': p => syncNow_(p),
  'overview': p => portalOverview_(p),
  'submissions.list': p => portalSubmissions_(p),
  'submissions.update': p => portalLocked_(() => portalUpdateSubmission_(p)),
  'submissions.regrade': p => portalLocked_(() => portalRegrade_(p)),
  'submissions.files': p => portalFiles_(p),
  'submissions.feedback': p => portalFeedbackText_(p),
  'submissions.download': p => portalFeedbackDownload_(p),
  'submissions.approveMany': p => portalLocked_(() => portalApproveMany_(p)),
  'blind.save': p => portalLocked_(() => portalBlindSave_(p)),
  'submissions.sendApproved': () => portalLocked_(() => ({ message: sendApprovedFeedback_() || 'Không có nhận xét nào chờ gửi.' })),
  'assign.options': () => portalAssignOptions_(),
  'assign.list': () => portalAssignList_(),
  'assign.check': p => portalAssign_(p, true),
  'assign.create': p => portalLocked_(() => portalAssign_(p, false)),
  'assign.upload': p => portalUploadAudio_(p),
  'speakprompts.list': () => portalSpeakPrompts_(),
  'speakprompts.save': p => portalSpeakPromptsSave_(p),
  'speakprompts.delete': p => portalSpeakPromptsDelete_(p),
  'usage.summary': () => usageSummary_(),
  'usage.ping': p => { if (/^[a-zA-Z]{3,30}$/.test(String(p.key))) bumpUsage_(String(p.key)); return { ok: true }; },
  'results.items': p => portalItems_(p),
  'results.scores': p => portalScores_(p),
  'penalty.class': p => portalPenaltyClass_(p),
  'system.health': () => healthCheck_(),
  'student.list': () => portalStudentList_(),
  'student.progress': p => studentProgress_(String(p.email || '').trim().toLowerCase(), false),
  'student.practice': p => practicePlan_(String(p.email || '').trim().toLowerCase()),
  'class.refresh': () => portalLocked_(() => portalRefreshCourses_()),
  'class.track': p => portalLocked_(() => portalTrackCourse_(p)),
  'class.ignore': p => portalLocked_(() => portalIgnoreCourse_(p)),
};
const PORTAL_STUDENT = {
  'me.classroom': (p, user) => portalStudent_(user),
  'me.progress': (p, user) => studentProgress_(user.email, true),
  'me.practice': (p, user) => { bumpUsage_('practiceViews'); return practicePlan_(user.email); },
  'me.speak': (p, user) => { const r = speakRoomGrade_(p, user); bumpUsage_(p.teacher ? 'speakTeacherQ' : 'speakForecastQ'); return r; },
  'me.dictation.audio': p => dictationAudio_(p),
  'me.dictation.check': (p, user) => { bumpUsage_('dictationChecks'); return dictationCheck_(p, user); },
  'me.listen.get': (p, user) => listenGet_(p, user),
  'me.listen.chunk': (p, user) => listenChunk_(p, user),
  'me.listen.progress': (p, user) => listenProgress_(p, user),
};
/** Không cần đăng nhập: phiên bản (trang web so với bản nó cần) và lỗi trình duyệt (ghi Nhật ký). */
const PORTAL_PUBLIC = {
  'system.version': () => ({ version: CLASSROOM_VERSION }),
  'client.error': p => portalClientError_(p),
};

/** Lỗi JavaScript trên trang web -> sheet Nhật ký (tối đa 30 lỗi/giờ để không bị spam). */
function portalClientError_(p) {
  const cache = CacheService.getScriptCache();
  const k = 'cerr_' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMddHH');
  const n = Number(cache.get(k) || 0);
  if (n >= 30) return { logged: false };
  cache.put(k, String(n + 1), 3600);
  const s = v => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ');
  log_(LOG_CLIENT_ERROR, (s(p.where).slice(0, 60) + ' ' + s(p.path).slice(0, 200) + ': ' + s(p.message).slice(0, 300) + '\n' + s(p.stack).slice(0, 1500)).trim() +
    (p.site ? '\n' + CLIENT_BUILD_TAG + s(p.site).slice(0, 40) : ''));
  return { logged: true };
}
const LOG_CLIENT_ERROR = 'Lỗi trình duyệt';
const CLIENT_BUILD_TAG = 'Bản web: ';

/**
 * Lỗi trình duyệt nào còn đáng báo: chỉ lỗi của bản web đang chạy (builtAt trong version.json).
 * Lỗi ghi kèm bản web cũ, hoặc không ghi bản web mà xảy ra trước khi bản hiện tại lên, đã được
 * sửa bằng bản mới (hoặc HS đang mở trang cũ, tải lại là hết) nên chỉ đếm riêng để ghi chú.
 * rows: [[thời gian (Date), sự kiện, chi tiết], …] -> { current: [...], old: số lỗi bỏ qua }
 */
function currentClientErrors_(rows, builtAt) {
  const built = builtAt ? new Date(builtAt).getTime() : NaN;
  const current = [];
  let old = 0;
  rows.forEach(r => {
    if (r[1] !== LOG_CLIENT_ERROR) return;
    if (isNaN(built)) { current.push(r); return; }
    const m = String(r[2]).match(new RegExp(CLIENT_BUILD_TAG + '(\\S+)'));
    const isCurrent = m ? m[1] === builtAt : r[0].getTime() >= built;
    if (isCurrent) current.push(r); else old++;
  });
  return { current, old };
}
const LOG_PORTAL_ERROR = 'Lỗi web portal';

/** Xử lý 1 yêu cầu từ web. Tách riêng khỏi doPost để kiểm thử được. */
function portalHandle_(action, token, payload) {
  try {
    if (PORTAL_PUBLIC[action]) return { ok: true, data: PORTAL_PUBLIC[action](payload || {}) };
    if (!PORTAL_TEACHER[action] && !PORTAL_STUDENT[action]) throw new PortalError('bad_request', 'Không có thao tác "' + String(action).slice(0, 40) + '".');
    const user = portalUser_(token);
    if (PORTAL_TEACHER[action]) {
      if (user.role !== 'admin') throw new PortalError('forbidden', 'Chỉ giáo viên được dùng mục này.');
      return { ok: true, data: PORTAL_TEACHER[action](payload, user) };
    }
    return { ok: true, data: PORTAL_STUDENT[action](payload, user) };
  } catch (err) {
    if (err instanceof PortalError) return { ok: false, error: { code: err.code, message: err.message } };
    if (err instanceof PermanentError) return { ok: false, error: { code: 'bad_request', message: err.message } };
    log_(LOG_PORTAL_ERROR, action + ': ' + (err.stack || err.message));
    return { ok: false, error: { code: 'server_error', message: 'Có lỗi ở hệ thống Classroom: ' + err.message } };
  }
}

/** Ai đang đăng nhập web Writing? Hỏi web Writing bằng token; nhớ 5 phút. */
function portalUser_(token) {
  if (!token || token.length > 128) throw new PortalError('unauthenticated', 'Vui lòng đăng nhập lại.');
  const cache = CacheService.getScriptCache();
  const key = 'pu_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token)).slice(0, 40);
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  const p = PropertiesService.getScriptProperties();
  const res = rawWritingCall_(p.getProperty('WRITING_API_URL') || DEFAULT_WRITING_API, { action: 'me.get', token });
  if (!res || !res.ok) {
    if (res && res.error && res.error.code === 'unauthenticated') throw new PortalError('unauthenticated', 'Vui lòng đăng nhập lại.');
    throw new PortalError('server_error', 'Không kiểm tra được đăng nhập với web Writing.');
  }
  const u = res.data || {};
  const user = { email: String(u.email || '').trim().toLowerCase(), name: String(u.name || ''), role: u.role === 'admin' ? 'admin' : 'student' };
  if (!user.email) throw new PortalError('unauthenticated', 'Vui lòng đăng nhập lại.');
  cache.put(key, JSON.stringify(user), 300);
  return user;
}

function portalLocked_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(8000)) throw new PortalError('busy', 'Hệ thống đang chạy tác vụ tự động (đồng bộ, chấm bài…). Thử lại sau 1–2 phút.');
  try { return fn(); } finally { lock.releaseLock(); }
}

// ---- tiện ích ----
const pIso_ = d => (d instanceof Date && !isNaN(d) ? d.toISOString() : '');
const pStr_ = v => (v === null || v === undefined ? '' : String(v));
function pDriveLinks_(ids) {
  return String(ids || '').split(',').filter(String).map(id => 'https://drive.google.com/file/d/' + id + '/view');
}
function pCourses_() {
  ensureHeaders_(SH.COURSES, COURSE_HEADERS);
  return readTable_(SH.COURSES, COURSE_HEADERS).rows
    .filter(r => r[0] === true && r[4])
    .map(r => ({ id: String(r[4]), name: String(r[1]), section: String(r[2] || ''), link: String(r[5] || ''), penaltyLink: String(r[C_LINKPEN_()] || '') }));
}
/** Nhóm trạng thái chấm cho giao diện. */
function pGradeKind_(gs, r) {
  gs = String(gs || '');
  if (r && r[S['Đã gửi lúc']]) return 'sent';
  // HS nộp file nhưng chưa viết một Task / phần: không phải lỗi hệ thống — HS đã được báo, tự chấm lại khi HS sửa file
  if (/^Bỏ qua: HS chưa viết/.test(gs)) return 'incomplete';
  if (/^Lỗi/.test(gs) || /cần kiểm tra/i.test(gs)) return 'error';
  if (/chờ duyệt/.test(gs)) return r && r[S['Duyệt gửi']] === true ? 'approved' : 'review';
  if (/^Đã gửi lên web/.test(gs)) return 'web';
  if (/^Bỏ qua/.test(gs)) return 'skipped';
  if (/^Đã chấm/.test(gs)) return 'graded';
  if (!gs || /^Chờ/.test(gs)) return 'waiting';
  return 'other';
}
function pSubView_(r, cwLinks) {
  return {
    id: pStr_(r[S['Submission ID']]),
    className: pStr_(r[S['Lớp']]), title: pStr_(r[S['Bài tập']]), skill: pStr_(r[S['Kỹ năng']]),
    student: pStr_(r[S['Học sinh']]), email: pStr_(r[S['Email']]),
    status: pStr_(r[S['Trạng thái']]), turnedInAt: pIso_(r[S['Nộp lúc']]), dueAt: pIso_(r[S['Hạn nộp']]),
    score: pStr_(r[S['Điểm']]), band: pStr_(r[S['Band']]), summary: pStr_(r[S['Nhận xét tóm tắt']]),
    feedbackFile: pStr_(r[S['File nhận xét']]), gradeStatus: pStr_(r[S['Trạng thái chấm']]), gradeKind: pGradeKind_(r[S['Trạng thái chấm']], r),
    gradedAt: pIso_(r[S['Chấm lúc']]), approved: r[S['Duyệt gửi']] === true, sentAt: pIso_(r[S['Đã gửi lúc']]),
    files: pDriveLinks_(r[S['File IDs']]), courseWorkId: pStr_(r[S['CourseWork ID']]), courseId: pStr_(r[S['Course ID']]),
    assignmentLink: (cwLinks && cwLinks[pStr_(r[S['CourseWork ID']])]) || '',
  };
}
function pCwLinks_(cwRows) {
  const m = {};
  cwRows.forEach(w => { m[String(w[C['CourseWork ID']])] = String(w[C['Link']] || ''); });
  return m;
}

// ---- Tổng quan ----
function portalOverview_() {
  const cfg = getConfig_();
  const courses = pCourses_();
  const cw = readTable_(SH.CW, CW_HEADERS).rows;
  const subs = readTable_(SH.SUB, SUB_HEADERS).rows;
  const now = Date.now();
  // review = tổng; reviewWriting: bài Writing AI chấm (luyện từng phần: Đạt/Gần đạt/Không đạt) · reviewSpeaking: phần còn lại
  const todo = { review: 0, reviewSpeaking: 0, reviewWriting: 0, approved: 0, error: 0, web: 0, incomplete: 0 };
  const students = {};
  subs.forEach(r => {
    const k = pGradeKind_(r[S['Trạng thái chấm']], r);
    if (todo[k] !== undefined) todo[k]++;
    if (k === 'review') { if (/^Writing/.test(String(r[S['Kỹ năng']] || ''))) todo.reviewWriting++; else todo.reviewSpeaking++; }
    if (r[S['Email']]) (students[String(r[S['Course ID']])] = students[String(r[S['Course ID']])] || {})[String(r[S['Email']]).toLowerCase()] = true;
  });
  const assignments = cw.filter(w => w[C['Hạn nộp']] instanceof Date && w[C['Hạn nộp']].getTime() > now - 7 * 86400e3 && w[C['Hạn nộp']].getTime() < now + 14 * 86400e3)
    .sort((a, b) => a[C['Hạn nộp']] - b[C['Hạn nộp']])
    .map(w => {
      const id = String(w[C['CourseWork ID']]);
      const missing = {};
      subs.forEach(s => { if (String(s[S['CourseWork ID']]) === id && [STATUS.NOT_YET, STATUS.MISSING].indexOf(s[S['Trạng thái']]) >= 0) missing[String(s[S['Học sinh']])] = true; });
      return {
        id, title: pStr_(w[C['Tiêu đề']]), className: pStr_(w[C['Lớp']]), courseId: pStr_(w[C['Course ID']]), dueAt: pIso_(w[C['Hạn nộp']]),
        total: Number(w[C['Tổng HS']]) || 0, onTime: Number(w[C['Đã nộp']]) || 0, late: Number(w[C['Nộp muộn']]) || 0, missing: Number(w[C['Chưa nộp']]) || 0,
        missingNames: Object.keys(missing), link: pStr_(w[C['Link']]), skills: componentsOf_(w),
      };
    });
  let log = [];
  try {
    const sh = sheet_(SH.LOG), last = sh.getLastRow();
    if (last > 1) log = sh.getRange(Math.max(2, last - 7), 1, Math.min(8, last - 1), 3).getValues().reverse()
      .map(r => ({ at: pIso_(r[0]), event: pStr_(r[1]), detail: pStr_(r[2]).slice(0, 300) }));
  } catch (e) { /* bỏ qua */ }
  return {
    teacherName: cfg.teacherName,
    sheetUrl: SpreadsheetApp.getActive().getUrl(),
    classes: courses.map(c => ({ id: c.id, name: c.name, section: c.section, link: c.link, students: Object.keys(students[c.id] || {}).length, hasPenaltyFile: !!c.penaltyLink })),
    todo, assignments, log, health: lastHealth_(), version: CLASSROOM_VERSION,
    runtime: { usedMin: Math.round(runtimeTodayMs_() / 60000), limitMin: RUNTIME_LIMIT_MIN, warnMin: RUNTIME_WARN_MIN,
      lastBackup: PropertiesService.getScriptProperties().getProperty('LAST_BACKUP_MS') ? new Date(Number(PropertiesService.getScriptProperties().getProperty('LAST_BACKUP_MS'))).toISOString() : '' },
    newClasses: pNewCourses_(),
    aiDownSince: PropertiesService.getScriptProperties().getProperty('AI_DOWN_SINCE') || '',
    runHealth: runHealth_(),
    ai: aiStatus_(subs),
    todoItems: (function () { const tl = todoLists_(subs, cfg); return { manual: tl.manual.slice(0, 30), formPending: tl.formPending.slice(0, 30) }; })(),
    templates: courses.filter(c => c.penaltyLink).map(c => ({ id: c.id, name: c.name })),
    honours: (function () { try { return honoursCached_(); } catch (e) { return null; } })(),
  };
}

// ---- Bài nộp ----
const PORTAL_VIEWS = {
  review: v => v.gradeKind === 'review',
  approved: v => v.gradeKind === 'approved',
  error: v => v.gradeKind === 'error',
  incomplete: v => v.gradeKind === 'incomplete',
  web: v => v.gradeKind === 'web',
  missing: v => v.status === STATUS.NOT_YET || v.status === STATUS.MISSING,
  all: () => true,
};
function portalSubmissions_(p) {
  const view = PORTAL_VIEWS[p.view] ? p.view : 'review';
  const cw = readTable_(SH.CW, CW_HEADERS).rows;
  const links = pCwLinks_(cw);
  const raw = readTable_(SH.SUB, SUB_HEADERS).rows;
  let rows = raw.filter(r => r[S['Submission ID']]).map(r => pSubView_(r, links));
  let blind = null;
  try { blind = blindWeek_(rows); } catch (e) { blind = null; }
  if (blind) rows.forEach(v => { if (blind.ids.indexOf(v.id) >= 0 && !blind.done[v.id] && v.gradeKind === 'review') v.blind = true; });
  if (p.courseId) rows = rows.filter(v => v.courseId === String(p.courseId));
  if (p.courseWorkId) rows = rows.filter(v => v.courseWorkId === String(p.courseWorkId));
  if (p.skill) rows = rows.filter(v => v.skill.indexOf(String(p.skill)) === 0);
  if (p.q) { const q = String(p.q).toLowerCase(); rows = rows.filter(v => (v.student + ' ' + v.email + ' ' + v.title).toLowerCase().indexOf(q) >= 0); }
  const counts = {};
  Object.keys(PORTAL_VIEWS).forEach(k => { counts[k] = rows.filter(PORTAL_VIEWS[k]).length; });
  rows = rows.filter(PORTAL_VIEWS[view]).sort((a, b) => (b.turnedInAt || b.dueAt).localeCompare(a.turnedInAt || a.dueAt));
  if (view === 'review') markConfident_(rows, raw.concat(archiveRows_()));
  const assignments = cw.filter(w => !p.courseId || String(w[C['Course ID']]) === String(p.courseId))
    .sort((a, b) => (b[C['Hạn nộp']] || 0) - (a[C['Hạn nộp']] || 0)).slice(0, 40)
    .map(w => ({ id: pStr_(w[C['CourseWork ID']]), title: pStr_(w[C['Tiêu đề']]), className: pStr_(w[C['Lớp']]) }));
  // Bài chấm mù: không vào "Chọn N bài AI chấm chắc tay"
  rows.forEach(v => { if (v.blind) v.confident = false; });
  const blindInfo = blind ? { total: blind.ids.length, done: blind.ids.filter(id => blind.done[id]).length } : null;
  return { view, counts, total: rows.length, rows: rows.slice(0, 300), classes: pCourses_().map(c => ({ id: c.id, name: c.name })), assignments, blind: blindInfo };
}

/**
 * Bài AI chấm "chắc chắn": band lệch không quá 0.5 so với band trung bình các bài cùng kỹ năng
 * của học sinh đó đã được duyệt/gửi trước đây (cần ít nhất 2 bài cũ); chưa đủ bài cũ thì hội đồng AI thống nhất.
 * Bài có cờ (kiểm tra tay, chấm từ bản chép lời, hội đồng lệch) không bao giờ "chắc chắn". Thêm v.usualBand, v.confident.
 */
const CONFIDENT_GAP = 0.5;
function markConfident_(views, allRows) {
  const hist = {};
  allRows.forEach(r => {
    const b = Number(r[S['Band']]);
    if (r[S['Band']] === '' || isNaN(b) || !(r[S['Đã gửi lúc']] || r[S['Duyệt gửi']] === true)) return;
    const k = String(r[S['Email']]).toLowerCase() + '|' + String(r[S['Kỹ năng']]).split(' ')[0];
    (hist[k] = hist[k] || []).push(b);
  });
  views.forEach(v => {
    const b = Number(v.band);
    if (v.band === '' || isNaN(b)) return;
    // Bài cần thầy xem: kiểm tra tay, chấm từ bản chép lời (P ước lượng), hội đồng AI lệch nhau
    const flagged = /kiểm tra|Chấm từ bản chép lời|lệch nhau/i.test(v.summary + ' ' + v.gradeStatus);
    const past = hist[String(v.email).toLowerCase() + '|' + String(v.skill).split(' ')[0]] || [];
    if (past.length >= 2) {
      const recent = past.slice(-4);
      const avg = recent.reduce((x, y) => x + y, 0) / recent.length;
      v.usualBand = Math.round(avg * 10) / 10;
      v.confident = Math.abs(b - avg) <= CONFIDENT_GAP && !flagged;
    } else {
      // Chưa đủ bài cũ: hội đồng chấm Speaking (Gemini + chỉ số trôi chảy + AI chữ) thống nhất cũng là chắc tay (24/12)
      v.confident = /hội đồng AI thống nhất/.test(String(v.gradeStatus)) && !flagged;
    }
  });
}

function pFindSub_(id) {
  const t = readTable_(SH.SUB, SUB_HEADERS);
  const i = t.rows.findIndex(r => String(r[S['Submission ID']]) === String(id || ''));
  if (i < 0) throw new PortalError('not_found', 'Không tìm thấy bài nộp này (có thể đã bị xoá khỏi sheet).');
  return { t, i, r: t.rows[i] };
}

function portalUpdateSubmission_(p) {
  const { t, i, r } = pFindSub_(p.id);
  if (r[S['Đã gửi lúc']]) throw new PortalError('bad_request', 'Bài này đã gửi kết quả cho học sinh, không sửa được nữa.');
  const row = i + 2;
  if (p.band !== undefined) {
    const b = String(p.band).trim();
    if (b && !(Number(b) >= 0 && Number(b) <= 9 && Number(b) * 2 === Math.round(Number(b) * 2))) throw new PortalError('bad_request', 'Band phải từ 0 đến 9, bước 0.5.');
    r[S['Band']] = b === '' ? '' : Number(b);
    t.sh.getRange(row, S['Band'] + 1).setValue(r[S['Band']]);
  }
  if (p.summary !== undefined) {
    r[S['Nhận xét tóm tắt']] = String(p.summary).slice(0, 5000);
    t.sh.getRange(row, S['Nhận xét tóm tắt'] + 1).setValue(r[S['Nhận xét tóm tắt']]);
  }
  if (p.approve !== undefined) {
    if (p.approve === true && !/chờ duyệt|^Đã chấm/.test(String(r[S['Trạng thái chấm']] || ''))) throw new PortalError('bad_request', 'Chỉ duyệt được bài đã chấm xong.');
    r[S['Duyệt gửi']] = p.approve === true;
    t.sh.getRange(row, S['Duyệt gửi'] + 1).setValue(r[S['Duyệt gửi']]);
  }
  if (p.approve !== undefined || p.band !== undefined) unmarkAutoApproved_([String(r[S['Submission ID']])]); // thầy đã xem bài này
  let message = 'Đã lưu.';
  if (p.approve === true && p.sendNow === true) message = sendApprovedFeedback_() || 'Đã duyệt. Email sẽ gửi ở lần chạy tự động kế tiếp.';
  const fresh = pFindSub_(p.id).r;
  return { message, row: pSubView_(fresh, pCwLinks_(readTable_(SH.CW, CW_HEADERS).rows)) };
}

function unmarkAutoApproved_(ids) {
  try {
    const props = PropertiesService.getScriptProperties();
    const autoIds = JSON.parse(props.getProperty('AUTO_APPROVED_IDS') || '{}');
    let changed = false;
    ids.forEach(id => { if (autoIds[id]) { delete autoIds[id]; changed = true; } });
    if (changed) props.setProperty('AUTO_APPROVED_IDS', JSON.stringify(autoIds));
  } catch (e) { /* bỏ qua */ }
}

/** Tên + loại của các file HS nộp (để biết file nào là ghi âm). */
function portalFiles_(p) {
  const { r } = pFindSub_(p.id);
  return {
    files: String(r[S['File IDs']] || '').split(',').filter(String).slice(0, 20).map(id => {
      try {
        const f = DriveApp.getFileById(id);
        const mime = f.getMimeType();
        return { id, name: f.getName(), mime, kind: /^audio\//.test(mime) || /\.(mp3|m4a|wav|aac|ogg|opus|flac|3gp)$/i.test(f.getName()) ? 'audio' : /^video\//.test(mime) ? 'video' : /^image\//.test(mime) ? 'image' : 'doc', size: f.getSize(), url: 'https://drive.google.com/file/d/' + id + '/view' };
      } catch (e) { return { id, name: '(không mở được file)', mime: '', kind: 'error', size: 0, url: 'https://drive.google.com/file/d/' + id + '/view' }; }
    }),
  };
}

/** Nội dung file nhận xét AI (Google Docs) để giáo viên đọc ngay trên trang Bài nộp. */
function portalFeedbackText_(p) {
  const { r } = pFindSub_(p.id);
  const id = feedbackDocId_(r);
  if (!id) throw new PortalError('not_found', 'Bài này chưa có file nhận xét.');
  let text;
  try { text = DocumentApp.openById(id).getBody().getText(); } catch (e) { throw new PortalError('bad_request', 'Không mở được file nhận xét (có thể đã bị xoá).'); }
  // Hội đồng chấm Speaking: chỉ thầy thấy (không có trong phiếu gửi học sinh)
  let council = '';
  try { const d = loadSpeakingData_(r); if (d && d.council) council = councilLine_(d.council) + '\n\n'; } catch (e) { /* bỏ qua */ }
  return { text: (council + String(text)).replace(/\n{3,}/g, '\n\n').slice(0, 30000) };
}

/** Tải phiếu nhận xét về máy trước khi gửi: pdf = đúng phiếu học sinh nhận (Speaking chi tiết: phiếu thiết kế, có band
 *  và nhận xét tóm tắt thầy đã sửa); docx = file Word từ bản Google Doc để thầy chỉnh tiếp. */
function portalFeedbackDownload_(p) {
  const { r } = pFindSub_(p.id);
  const fmt = p.format === 'docx' ? 'docx' : 'pdf';
  const base = safeFileName_('Nhan xet ' + String(r[S['Bài tập']]).trim() + ' - ' + String(r[S['Kỹ năng']]) + ' - ' + String(r[S['Học sinh']]));
  let blob = null;
  if (fmt === 'pdf' && String(r[S['Kỹ năng']]) === 'Speaking') {
    const mail = speakingMail_(r, getConfig_());
    if (mail && mail.pdf) blob = mail.pdf;
  }
  if (!blob) {
    const id = feedbackDocId_(r);
    if (!id) throw new PortalError('not_found', 'Bài này chưa có file nhận xét.');
    if (fmt === 'pdf') {
      try { blob = DriveApp.getFileById(id).getAs(MimeType.PDF); } catch (e) { throw new PortalError('bad_request', 'Không mở được file nhận xét (có thể đã bị xoá).'); }
    } else {
      const res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + id + '/export?mimeType=' + encodeURIComponent(DOCX_MIME), {
        muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      });
      if (res.getResponseCode() !== 200) throw new PortalError('bad_request', 'Không tạo được file Word (' + res.getResponseCode() + '). Thử tải PDF.');
      blob = res.getBlob();
    }
  }
  return { name: base + '.' + fmt, mime: fmt === 'pdf' ? MimeType.PDF : DOCX_MIME, data: Utilities.base64Encode(blob.getBytes()) };
}
// Tên file không dấu: một số trình duyệt bỏ tên có dấu khi tải và đặt thành "download".
/** Mã file Google Doc nhận xét: link dạng /d/<id>/… hoặc open?id=<id>. */
function feedbackDocId_(r) {
  const url = pStr_(r[S['File nhận xét']]);
  return (url.match(/\/d\/([\w-]{10,})/) || url.match(/[?&]id=([\w-]{10,})/) || [])[1] || '';
}
function safeFileName_(s) { return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120); }

/** Duyệt nhiều bài "chờ duyệt" một lần; sendNow: gửi email ngay. */
function portalApproveMany_(p) {
  const ids = (Array.isArray(p.ids) ? p.ids : []).map(String).slice(0, 200);
  if (!ids.length) throw new PortalError('bad_request', 'Chưa chọn bài nào.');
  const t = readTable_(SH.SUB, SUB_HEADERS);
  let n = 0, skipped = 0;
  t.rows.forEach((r, i) => {
    if (ids.indexOf(String(r[S['Submission ID']])) < 0) return;
    if (r[S['Đã gửi lúc']] || !/chờ duyệt|^Đã chấm/.test(String(r[S['Trạng thái chấm']] || ''))) { skipped++; return; }
    if (r[S['Duyệt gửi']] !== true) t.sh.getRange(i + 2, S['Duyệt gửi'] + 1).setValue(true);
    unmarkAutoApproved_([String(r[S['Submission ID']])]);
    n++;
  });
  let message = 'Đã duyệt ' + n + ' bài' + (skipped ? ' (bỏ qua ' + skipped + ' bài đã gửi hoặc chưa chấm xong)' : '') + '.';
  if (p.sendNow === true && n) message += ' ' + (sendApprovedFeedback_() || 'Email sẽ gửi ở lần chạy tự động kế tiếp.');
  else if (n) message += ' Email sẽ gửi ở lần chạy tự động kế tiếp (trong vòng 1 giờ).';
  return { message, approved: n, skipped };
}

/**
 * Một lần sau mỗi bản code mới: bài Writing bị bỏ qua vì không đọc được phần bài làm trong file mẫu
 * (VD HS sửa dòng "TASK 2 – Answer" thành "TASK 2 Answer") được chấm lại — cách đọc file có thể đã tốt hơn.
 * Bài vẫn trống thì lần chấm sau lại ghi "Bỏ qua" như cũ.
 */
/** Số lần AI đã trả lời rỗng, đọc từ trạng thái "Chờ: AI không trả kết quả … [lần 2/3]". */
function aiEmptyTries_(status) {
  const m = String(status || '').match(/^Chờ: AI không trả kết quả.*\[lần (\d+)\/\d+\]$/);
  return m ? Number(m[1]) : 0;
}

/**
 * Bài "HS chưa viết Task n" (nộp thiếu): mỗi lượt xem file bài làm có được sửa sau lần chấm không
 * (HS huỷ nộp, viết thêm, nộp lại; hoặc thầy dán bài vào file). Có sửa → chấm lại. Chỉ bài hạn trong 14 ngày qua.
 */
const INCOMPLETE_RECHECK_DAYS = 14;
function recheckIncompleteFiles_() {
  const t = readTable_(SH.SUB, SUB_HEADERS);
  const now = Date.now();
  let n = 0, looked = 0;
  t.rows.forEach((r, i) => {
    if (looked >= 40 || r[S['Đã gửi lúc']]) return;
    if (!/^Bỏ qua: HS chưa viết/.test(String(r[S['Trạng thái chấm']] || ''))) return;
    const due = r[S['Hạn nộp']], at = r[S['Chấm lúc']];
    if (!(at instanceof Date) || (due instanceof Date && now - due.getTime() > INCOMPLETE_RECHECK_DAYS * 86400e3)) return;
    const ids = String(r[S['File IDs']] || '').split(/[,\s]+/).filter(Boolean);
    looked++;
    const changed = ids.some(id => { try { return DriveApp.getFileById(id).getLastUpdated().getTime() > at.getTime() + 60e3; } catch (e) { return false; } });
    if (changed) { t.sh.getRange(i + 2, S['Trạng thái chấm'] + 1, 1, 2).setValues([['Chờ chấm', '']]); n++; }
  });
  return n ? 'Chấm lại ' + n + ' bài nộp thiếu vì HS đã sửa file' : '';
}

function recheckWritingSkips_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('WRITING_RECHECK_VER') === CLASSROOM_VERSION) return '';
  try { healScoreColumn_(); } catch (e) { log_('Sửa cột Điểm', 'Không ghi lại được điểm bị đổi thành ngày: ' + e.message); }
  const t = readTable_(SH.SUB, SUB_HEADERS);
  let n = 0, nAi = 0;
  t.rows.forEach((r, i) => {
    if (r[S['Đã gửi lúc']]) return;
    const st = String(r[S['Trạng thái chấm']] || '');
    const writing = /^Lỗi: không thấy dòng "TASK/.test(st); // "HS chưa viết Task": recheckIncompleteFiles_ lo (chỉ khi file đổi)
    // Bài lỗi "AI không trả kết quả" (bản cũ báo lỗi ngay từ lần đầu): cho chấm lại
    const aiEmpty = /^Lỗi: AI không trả kết quả$|^Lỗi: AI không trả kết quả \(\{/.test(st);
    // Ghi âm quá lớn (>14MB): giờ tải được lên Gemini, chấm lại
    const bigFile = /^Lỗi — cần kiểm tra tay: File ".*" quá lớn/.test(st);
    // Bài bị chuyển "Cần kiểm tra tay" vì lượt chạy bị ngắt khi chấm: bản mới thử lại (xoá bộ đếm)
    const killed = /^Cần kiểm tra tay: lượt chạy bị dừng/.test(st);
    if (killed) props.deleteProperty('ROW_KILL_' + String(r[S['Submission ID']] || ''));
    if (writing || aiEmpty || bigFile || killed) {
      t.sh.getRange(i + 2, S['Trạng thái chấm'] + 1, 1, 2).setValues([['Chờ chấm', '']]);
      if (writing) n++; else nAi++;
    }
  });
  props.setProperty('WRITING_RECHECK_VER', CLASSROOM_VERSION);
  return [n ? 'Chấm lại ' + n + ' bài Writing trước đó không đọc được phần bài làm' : '',
    nAi ? 'Chấm lại ' + nAi + ' bài trước đó bị lỗi "AI không trả kết quả"' : ''].filter(String).join(' | ');
}

function portalRegrade_(p) {
  const { t, i, r } = pFindSub_(p.id);
  if (r[S['Đã gửi lúc']]) throw new PortalError('bad_request', 'Bài này đã gửi kết quả cho học sinh.');
  t.sh.getRange(i + 2, S['Trạng thái chấm'] + 1, 1, 2).setValues([['Chờ chấm', '']]);
  PropertiesService.getScriptProperties().deleteProperty('ROW_KILL_' + String(p.id)); // thầy cho thử lại
  return { message: 'Hệ thống sẽ chấm lại bài này ở lần chạy tự động kế tiếp (trong vòng 1 giờ).' };
}

// ---- Giao bài ----
function portalAssignOptions_() {
  const partList = n => Object.keys(WRITING_PARTS[n]).map(id => ({ id, label: WRITING_PARTS[n][id].label, words: WRITING_PARTS[n][id].words.join('–'), sentence: !!WRITING_PARTS[n][id].sentences }));
  return {
    classes: pCourses_().map(c => ({ id: c.id, name: c.name })), types: Object.keys(ASSIGN_TYPES), timeZone: Session.getScriptTimeZone(),
    writingParts: { 1: partList(1), 2: partList(2) },
    writingTypes: Object.keys(ASSIGN_TYPES).filter(t => ASSIGN_TYPES[t].indexOf('W') >= 0),
    listeningTypes: Object.keys(ASSIGN_TYPES).filter(t => ASSIGN_TYPES[t].indexOf('L') >= 0),
  };
}

function portalAssignList_() {
  initAssignSheet_();
  const t = readTable_(SH.ASSIGN, ASSIGN_HEADERS);
  return {
    rows: t.rows.map((r, i) => ({ row: i + 2, r })).filter(x => x.r[A['Lớp']] || x.r[A['Link thư mục Drive']]).reverse().slice(0, 40).map(x => ({
      row: x.row, className: pStr_(x.r[A['Lớp']]), session: pStr_(x.r[A['Buổi']]), type: pStr_(x.r[A['Loại bài']]),
      folder: pStr_(x.r[A['Link thư mục Drive']]), dueAt: pIso_(x.r[A['Hạn nộp']]), publish: x.r[A['Đăng ngay']] === true,
      status: pStr_(x.r[A['Trạng thái']]), link: pStr_(x.r[A['Bài trên Classroom']]), detail: pStr_(x.r[A['Chi tiết']]).slice(0, 1500),
    })),
  };
}

/** "2026-11-10T18:00" (giờ của script) -> Date */
function pParseLocal_(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
}

function portalAssign_(p, dryRun) {
  const courses = {};
  pCourses_().forEach(c => { courses[c.name.trim()] = c.id; });
  const className = String(p.className || '').trim();
  const row = new Array(ASSIGN_HEADERS.length).fill('');
  row[A['Lớp']] = className;
  row[A['Buổi']] = String(p.session || '').trim().slice(0, 40);
  row[A['Loại bài']] = String(p.type || '');
  row[A['Link thư mục Drive']] = String(p.folder || '').trim();
  row[A['Hạn nộp']] = pParseLocal_(p.dueAt) || '';
  row[A['Ghi chú thêm cho HS']] = String(p.note || '').slice(0, 2000);
  row[A['Đăng ngay']] = p.publish === true;
  row[A['Audio nghe 1 lần']] = p.listenOnce === true;
  const wp = p.writingParts || {};
  row[A['Phần Writing']] = ['1', '2'].filter(n => wp[n] && WRITING_PARTS[n][wp[n]]).map(n => 'Task ' + n + ': ' + wp[n]).join('; ');
  if (!row[A['Hạn nộp']]) throw new PortalError('bad_request', 'Chọn hạn nộp.');
  const plan = buildAssignPlan_(row, courses); // báo lỗi rõ ràng nếu thiếu file, sai đáp án…
  if (dryRun) return { ok: true, summary: plan.summary, warnings: plan.warnings || [], preview: assignPreview_(plan), folderId: driveIdFromUrl_(row[A['Link thư mục Drive']]) };
  initAssignSheet_();
  const sh = sheet_(SH.ASSIGN);
  const at = sh.getLastRow() + 1;
  sh.getRange(at, 1, 1, ASSIGN_HEADERS.length).setValues([row]);
  processAssignRows_(false, at);
  const r = sh.getRange(at, 1, 1, ASSIGN_HEADERS.length).getValues()[0];
  const status = pStr_(r[A['Trạng thái']]);
  if (/^Lỗi/.test(status)) throw new PortalError('bad_request', status);
  // Cho luyện trước trên phòng luyện nói: câu hỏi của bài Speaking hiện cho lớp tới hạn nộp
  let practiceNote = '';
  if (p.speakPractice !== false && plan.skills.indexOf('S') >= 0 && plan.speakingPrompt) {
    try {
      const qs = speakingQuestionsFromText_(plan.speakingPrompt);
      const n = spqAdd_(qs.map(q => ({ className, part: q.part, question: q.question, to: row[A['Hạn nộp']].getTime(), source: 'Bài ' + (row[A['Buổi']] || row[A['Loại bài']]) })));
      if (n) { practiceNote = '\nPhòng luyện nói: ' + n + ' câu hỏi của bài này hiện cho lớp tới hạn nộp.'; bumpUsage_('assignPrompts', n); }
    } catch (e) { practiceNote = '\nPhòng luyện nói: không tách được câu hỏi (' + e.message + ').'; }
  }
  return { ok: true, status, link: pStr_(r[A['Bài trên Classroom']]), summary: pStr_(r[A['Chi tiết']]) + practiceNote };
}

/** Xem trước những gì sẽ tạo: từng câu trên Google Form + đáp án + có giải thích chưa; file đính kèm. */
function assignPreview_(plan) {
  return {
    parts: plan.rl.map(item => ({
      name: item.name,
      total: item.total,
      groups: item.groups.map(g => ({ a: g.a, b: g.b, label: g.label, pair: !!g.pair })),
      questions: item.questions.map(q => {
        const info = item.info && item.info[q.n];
        return {
          n: q.n, type: q.type, options: q.options || [], key: displayKey_(item.key[q.n] || ''),
          explained: !!(info && info.text), level: (info && info.level) || '', err: (info && info.err) || '',
          suspect: suspectKey_(q, item.key[q.n]),
        };
      }),
      scale: (item.scale || []).map(x => x[0] + '–' + x[1] + ': ' + x[2]),
    })),
    attachments: plan.attach.map(a => ({ name: a.name, mode: a.mode === 'STUDENT_COPY' ? 'Mỗi HS 1 bản' : a.toPdf ? 'Xem (tự chuyển PDF)' : 'Xem' }))
      .concat((plan.listenAudio || []).map(a => ({ name: a.name, mode: 'Nghe 1 lần trên web (không đính kèm)' }))),
    writing: plan.writingTypes || '',
    speaking: plan.skills.indexOf('S') >= 0 ? (plan.speakingPrompt ? 'Có đề Speaking cho AI' : 'Không có file đề Speaking') : '',
    missingAudio: plan.skills.indexOf('L') >= 0 && (plan.warnings || []).some(w => /chưa có file nghe/i.test(w)),
  };
}

/** Đáp án trông không ổn (để tô đỏ trong bảng xem trước): trống, không có trong lựa chọn, còn chữ tiếng Việt / quá dài. */
function suspectKey_(q, key) {
  const k = String(key || '').trim();
  if (!k) return 'Chưa có đáp án';
  if (q.type === 'choice' && !k.split('|').some(a => (q.options || []).some(o => matchAnswer_(a, o)))) return 'Không có trong lựa chọn ' + (q.options || []).join('/');
  if (/[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i.test(k)) return 'Còn chữ tiếng Việt (ghi chú cho GV?)';
  if (k.split('|').some(a => a.split(/\s+/).length > 6)) return 'Đáp án dài bất thường';
  return '';
}

// ---- Audio nghe 1 lần (27/12) ----
// Bài Listening tick "Audio nghe 1 lần": Classroom không đính kèm file nghe, chỉ có link tới trang web
// #/lop-cua-em/nghe/<token>. HS đăng nhập web, audio phát 1 lần như thi thật (không dừng, không tua); rớt mạng /
// tải lại trang thì nghe tiếp từ chỗ dừng. Nộp Form (có câu trả lời mang email HS) xong thì audio mở hẳn để luyện.
// File nghe gửi qua từng phần (LISTEN_CHUNK_) từ Drive, không chia sẻ link Drive cho HS.
const LISTEN_LINK_TITLE_ = 'Nghe audio Listening (chỉ 1 lần)';
const LISTEN_CHUNK_ = 4 * 1024 * 1024;
const LISTEN_KEEP_DAYS_ = 45;

function planListenOnce_(plan) {
  const audio = plan.attach.filter(a => a.audio);
  if (!audio.length) throw new PermanentError('Đã chọn "Audio nghe 1 lần" nhưng thư mục chưa có file nghe Listening (mp3)');
  plan.attach = plan.attach.filter(a => !a.audio);
  plan.listenAudio = audio.map(a => {
    let size = 0;
    try { size = DriveApp.getFileById(a.id).getSize(); } catch (e) { /* để 0 */ }
    return { id: a.id, name: a.name, mime: /^video\//.test(a.mime) ? 'audio/mp4' : a.mime || 'audio/mpeg', size };
  }).sort((x, y) => x.name.localeCompare(y.name, 'vi', { numeric: true }));
  plan.warnings = (plan.warnings || []).filter(w => !/chưa có file nghe/i.test(w));
  plan.summaryParts.push('Listening: audio nghe 1 lần trên web (' + plan.listenAudio.length + ' file, không đính kèm trên Classroom)');
}

/** Bài tập có token nghe 1 lần: { w, data, cwId } (nhớ 10 phút). */
function listenFind_(token) {
  token = String(token || '');
  if (!/^[a-f0-9]{12,40}$/.test(token)) throw new PortalError('not_found', 'Link nghe không đúng.');
  const cache = CacheService.getScriptCache();
  const hit = cache.get('lsn_cw_' + token);
  if (hit) return JSON.parse(hit);
  const w = readTable_(SH.CW, CW_HEADERS).rows.filter(r => String(r[C['Dữ liệu bài (JSON)']] || '').indexOf(token) >= 0)[0];
  if (!w) throw new PortalError('not_found', 'Không tìm thấy bài nghe này (bài có thể đã bị xoá).');
  let data = {};
  try { data = JSON.parse(w[C['Dữ liệu bài (JSON)']]); } catch (e) { /* để trống */ }
  if (!data.listenOnce || data.listenOnce.token !== token) throw new PortalError('not_found', 'Không tìm thấy bài nghe này.');
  const out = {
    cwId: pStr_(w[C['CourseWork ID']]), courseId: pStr_(w[C['Course ID']]), title: pStr_(w[C['Tiêu đề']]), className: pStr_(w[C['Lớp']]),
    dueAt: pIso_(w[C['Hạn nộp']]), listen: data.listenOnce, formEdit: (data.forms || {}).L || '',
  };
  cache.put('lsn_cw_' + token, JSON.stringify(out), 600);
  return out;
}

/** HS có trong lớp của bài không (dòng Nộp bài, hoặc danh sách lớp trên Classroom). Nhớ 10 phút. */
function listenAllowed_(info, email) {
  const cache = CacheService.getScriptCache();
  const key = 'lsn_ok_' + info.cwId + '_' + listenHash_(email);
  if (cache.get(key)) return;
  let ok = readTable_(SH.SUB, SUB_HEADERS).rows.some(r => String(r[S['CourseWork ID']]) === info.cwId && String(r[S['Email']]).trim().toLowerCase() === email);
  if (!ok && info.courseId) { try { ok = classroomRoster_(info.courseId).some(x => x.email === email); } catch (e) { ok = false; } }
  if (!ok) throw new PortalError('forbidden', 'Bài này không thuộc lớp của em (' + email + '). Em đăng nhập web bằng đúng email dùng trên Classroom nhé.');
  cache.put(key, '1', 600);
}
function listenHash_(email) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, email)).slice(0, 12);
}
function listenKey_(token, email) { return 'LSN_' + token + '_' + listenHash_(email); }
function listenState_(token, email) {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(listenKey_(token, email)) || 'null') || {}; } catch (e) { return {}; }
}
function listenSave_(token, email, st) {
  st.at = Date.now();
  PropertiesService.getScriptProperties().setProperty(listenKey_(token, email), JSON.stringify(st));
}
/** Đã nộp Form Listening chưa (câu trả lời mang email HS). */
function listenSubmitted_(info, email) {
  if (!info.formEdit) return false;
  try {
    return FormApp.openByUrl(info.formEdit).getResponses().some(r => String(r.getRespondentEmail() || '').trim().toLowerCase() === email);
  } catch (e) { return false; }
}

function listenGet_(p, user) {
  const info = listenFind_(p.token);
  const email = user.email;
  listenAllowed_(info, email);
  const st = listenState_(info.listen.token, email);
  if (!st.unlocked && listenSubmitted_(info, email)) { st.unlocked = true; st.unlockedAt = Date.now(); listenSave_(info.listen.token, email, st); }
  return {
    title: info.title, className: info.className, dueAt: info.dueAt, form: info.listen.form,
    audio: info.listen.audio.map(a => ({ name: a.name.replace(/\.[a-z0-9]{2,4}$/i, ''), size: a.size, mime: a.mime })),
    state: { i: Number(st.i) || 0, t: Number(st.t) || 0, started: !!st.started, ended: !!st.ended, unlocked: !!st.unlocked },
  };
}

function listenChunk_(p, user) {
  const info = listenFind_(p.token);
  listenAllowed_(info, user.email);
  const st = listenState_(info.listen.token, user.email);
  if (st.ended && !st.unlocked) throw new PortalError('forbidden', 'Em đã nghe xong lượt làm bài. Nộp Form xong thì audio mở lại để luyện nghe.');
  const a = info.listen.audio[Number(p.i) || 0];
  if (!a) throw new PortalError('not_found', 'Không có file nghe này.');
  const part = Math.max(0, Math.floor(Number(p.part) || 0));
  const from = part * LISTEN_CHUNK_;
  const size = a.size || DriveApp.getFileById(a.id).getSize();
  if (from >= size) throw new PortalError('bad_request', 'Hết file.');
  const to = Math.min(size, from + LISTEN_CHUNK_) - 1;
  const res = withRetry_(() => {
    const r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(a.id) + '?alt=media&supportsAllDrives=true', {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), Range: 'bytes=' + from + '-' + to }, muteHttpExceptions: true,
    });
    if (r.getResponseCode() !== 206 && r.getResponseCode() !== 200) throw new TransientError('Drive ' + r.getResponseCode());
    return r;
  });
  let bytes = res.getContent();
  if (res.getResponseCode() === 200 && bytes.length > to - from + 1) bytes = bytes.slice(from, to + 1); // Drive bỏ qua Range
  return { data: Utilities.base64Encode(bytes), size, parts: Math.ceil(size / LISTEN_CHUNK_) };
}

/** Lưu chỗ đang nghe (chỉ tiến, không lùi): { i: file, t: giây, ended }. */
function listenProgress_(p, user) {
  const info = listenFind_(p.token);
  listenAllowed_(info, user.email);
  const token = info.listen.token;
  const st = listenState_(token, user.email);
  if (st.unlocked) return { ok: true };
  const i = Math.max(0, Math.floor(Number(p.i) || 0)), t = Math.max(0, Number(p.t) || 0);
  if (!st.started) st.started = Date.now();
  if (i > (st.i || 0) || (i === (st.i || 0) && t > (st.t || 0))) { st.i = i; st.t = Math.round(t * 10) / 10; }
  if (p.ended === true) st.ended = Date.now();
  listenSave_(token, user.email, st);
  return { ok: true };
}

/** Xoá trạng thái nghe cũ hơn LISTEN_KEEP_DAYS_ ngày. */
function listenPrune_(props) {
  const all = props.getProperties();
  const old = Date.now() - LISTEN_KEEP_DAYS_ * 86400e3;
  Object.keys(all).forEach(k => {
    if (!/^LSN_/.test(k)) return;
    let at = 0;
    try { at = JSON.parse(all[k]).at || 0; } catch (e) { at = 0; }
    if (at < old) props.deleteProperty(k);
  });
}

/** Tải file nghe (mp3/m4a…) từ trang Giao bài lên thư mục đề. Tối đa 25 MB. */
function portalUploadAudio_(p) {
  const id = driveIdFromUrl_(p.folder);
  if (!id) throw new PortalError('bad_request', 'Thiếu link thư mục Drive.');
  const name = String(p.name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim().slice(0, 120);
  const mime = String(p.mime || '');
  if (!name || !/^audio\//.test(mime) && !/\.(mp3|m4a|wav|aac|ogg)$/i.test(name)) throw new PortalError('bad_request', 'Chỉ tải được file âm thanh (mp3, m4a, wav…).');
  const data = String(p.data || '');
  if (!data || data.length > 34 * 1024 * 1024) throw new PortalError('bad_request', 'File trống hoặc lớn hơn 25 MB. Hãy tải trực tiếp lên Google Drive.');
  let folder;
  try { folder = DriveApp.getFolderById(id); } catch (e) { throw new PortalError('bad_request', 'Không mở được thư mục Drive (link sai hoặc không có quyền).'); }
  // Tên có chữ "Listening" để hệ thống nhận ra là file nghe của phần Listening
  const finalName = /listening|nghe/i.test(name) ? name : 'Listening - ' + name;
  const f = folder.createFile(Utilities.newBlob(Utilities.base64Decode(data), /^audio\//.test(mime) ? mime : 'audio/mpeg', finalName));
  log_('Tải file nghe', finalName + ' → ' + folder.getName());
  return { name: f.getName(), size: f.getSize(), url: f.getUrl() };
}

// ---- Kết quả ----
function portalItems_(p) {
  const t = readTable_(SH.ITEM, ITEM_HEADERS);
  const groups = {}, order = [];
  t.rows.forEach(r => {
    const id = pStr_(r[I['CourseWork ID']]) + '|' + pStr_(r[I['Phần']]);
    if (!groups[id]) { groups[id] = { key: id, courseWorkId: pStr_(r[I['CourseWork ID']]), className: pStr_(r[I['Lớp']]), title: pStr_(r[I['Bài tập']]), part: pStr_(r[I['Phần']]), updatedAt: '', summary: null, items: [] }; order.push(id); }
    const g = groups[id];
    if (/^Cả lớp$/i.test(pStr_(r[I['Câu']]))) {
      g.summary = { average: pStr_(r[I['Đáp án']]).replace(/^Điểm TB\s*/, ''), students: Number(r[I['Số HS làm']]) || 0, notDone: pStr_(r[I['Sai']]), note: pStr_(r[I['Cần chú ý']]), distribution: pStr_(r[I['Câu trả lời sai hay gặp']]), groups: pStr_(r[I["Dự kiến (Teacher's Book)"]]) };
      return;
    }
    const num = v => (v === '' || v === null || isNaN(Number(v)) ? null : Number(v));
    g.items.push({
      q: pStr_(r[I['Câu']]), key: pStr_(r[I['Đáp án']]), n: Number(r[I['Số HS làm']]) || 0, right: Number(r[I['Đúng']]) || 0, wrong: Number(r[I['Sai']]) || 0,
      p: num(r[I['p (độ khó)']]), pLabel: pStr_(r[I['Mức độ']]), d: num(r[I['D (phân hoá)']]), dLabel: pStr_(r[I['Độ phân hoá']]),
      expected: pStr_(r[I["Dự kiến (Teacher's Book)"]]), common: pStr_(r[I['Câu trả lời sai hay gặp']]), flags: pStr_(r[I['Cần chú ý']]),
    });
    if (r[I['Cập nhật']] instanceof Date) g.updatedAt = pIso_(r[I['Cập nhật']]);
  });
  const list = order.map(k => groups[k]).reverse();
  const selected = p.key ? list.filter(g => g.key === p.key)[0] || null : list[0] || null;
  return { list: list.map(g => ({ key: g.key, className: g.className, title: g.title, part: g.part, updatedAt: g.updatedAt })), selected };
}

function portalScores_(p) {
  const courses = pCourses_();
  const courseId = String(p.courseId || (courses[0] && courses[0].id) || '');
  const cw = readTable_(SH.CW, CW_HEADERS).rows.filter(w => String(w[C['Course ID']]) === courseId && w[C['Hạn nộp']] instanceof Date)
    .sort((a, b) => b[C['Hạn nộp']] - a[C['Hạn nộp']]).slice(0, Math.min(Number(p.limit) || 8, 20)).reverse();
  const ids = {};
  cw.forEach(w => { ids[String(w[C['CourseWork ID']])] = true; });
  const students = {};
  subHistory_().forEach(r => {
    if (String(r[S['Course ID']]) !== courseId || !ids[String(r[S['CourseWork ID']])]) return;
    const e = String(r[S['Email']]).toLowerCase();
    const st = students[e] = students[e] || { email: e, name: pStr_(r[S['Học sinh']]), cells: {} };
    (st.cells[String(r[S['CourseWork ID']])] = st.cells[String(r[S['CourseWork ID']])] || []).push({
      skill: pStr_(r[S['Kỹ năng']]), status: pStr_(r[S['Trạng thái']]), score: pStr_(r[S['Điểm']]), band: pStr_(r[S['Band']]),
      gradeKind: pGradeKind_(r[S['Trạng thái chấm']], r), id: pStr_(r[S['Submission ID']]),
    });
  });
  return {
    courseId, classes: courses.map(c => ({ id: c.id, name: c.name })),
    assignments: cw.map(w => ({ id: pStr_(w[C['CourseWork ID']]), title: pStr_(w[C['Tiêu đề']]), dueAt: pIso_(w[C['Hạn nộp']]) })),
    students: Object.keys(students).map(k => students[k]).sort((a, b) => a.name.localeCompare(b.name, 'vi')),
  };
}

// ---- Phạt (đọc thẳng file phạt của lớp: đúng cả các ô giáo viên tự sửa) ----
function pPenaltyBook_(course) {
  const ssId = (String(course.penaltyLink).match(/\/d\/([\w-]+)/) || [])[1] || String(course.penaltyLink).trim();
  const cache = CacheService.getScriptCache();
  const ck = 'pen_' + ssId;
  const hit = cache.get(ck);
  if (hit) return JSON.parse(hit);
  let ss;
  try { ss = SpreadsheetApp.openById(ssId); } catch (e) { throw new PortalError('bad_request', 'Không mở được file phạt của lớp ' + course.name + '.'); }
  const book = readPenaltyBook_(ss);
  const tabs = book.tabs.filter(t => t.blocks.length).map(t => ({
    name: t.name,
    blocks: t.blocks.map(b => {
      const weekOf = col => { const ws = b.weekStarts.filter(c => c <= col).pop(); return ws === undefined ? '' : String(t.v[b.nameRow - 3][ws]).trim(); };
      return {
        sessions: b.sessions.map(s => ({ label: s.label, week: weekOf(s.col), cols: s.cols.map(c => ({ col: c.col, skill: c.skill })) })),
        students: b.students.map(st => ({ name: st.name, values: b.sessions.reduce((o, s) => { s.cols.forEach(c => { o[c.col] = String(t.v[st.row][c.col] || '').trim(); }); return o; }, {}) })),
      };
    }),
  }));
  const out = { tabs, url: ss.getUrl() };
  try { cache.put(ck, JSON.stringify(out), 300); } catch (e) { /* quá lớn để nhớ: đọc lại lần sau */ }
  return out;
}

/** Chọn tab của tháng (VD "T11"); không có thì tab cuối. */
function pPenaltyTab_(book, month) {
  const re = new RegExp('T0?' + month + '(?!\\d)', 'i');
  return book.tabs.filter(t => re.test(t.name))[0] || book.tabs[book.tabs.length - 1] || null;
}

function pPenaltyRows_(tab) {
  // Gộp các khối của tab thành: danh sách cột (buổi × kỹ năng, kèm tuần) + từng HS
  const columns = [], students = {};
  tab.blocks.forEach(b => {
    b.sessions.forEach(s => s.cols.forEach(c => columns.push({ key: b.sessions.indexOf(s) + ':' + c.col + ':' + tab.blocks.indexOf(b), session: s.label, week: s.week, skill: c.skill, col: c.col, block: tab.blocks.indexOf(b) })));
    b.students.forEach(st => { (students[st.name] = students[st.name] || {})[tab.blocks.indexOf(b)] = st.values; });
  });
  const rows = Object.keys(students).map(name => {
    const values = columns.map(c => (students[name][c.block] || {})[c.col] || '');
    const weeks = {};
    columns.forEach((c, i) => { if (values[i] === PEN.MISSED) weeks[c.week] = (weeks[c.week] || 0) + PEN.FINE; });
    return { name, values, fine: Object.keys(weeks).reduce((s, w) => s + weeks[w], 0), weeks };
  });
  return { columns: columns.map(c => ({ session: c.session, week: c.week, skill: c.skill })), rows };
}

function portalPenaltyClass_(p) {
  const courses = pCourses_().filter(c => c.penaltyLink);
  if (!courses.length) return { classes: [], message: 'Chưa có lớp nào có "Link file phạt" (sheet Lớp học).' };
  const course = courses.filter(c => c.id === String(p.courseId || ''))[0] || courses[0];
  const book = pPenaltyBook_(course);
  const month = Number(p.month) || new Date().getMonth() + 1;
  const tab = pPenaltyTab_(book, month);
  if (!tab) return { classes: courses.map(c => ({ id: c.id, name: c.name })), courseId: course.id, message: 'File phạt chưa có tab nào đúng mẫu.' };
  const data = pPenaltyRows_(tab);
  return {
    classes: courses.map(c => ({ id: c.id, name: c.name })), courseId: course.id, tab: tab.name, tabs: book.tabs.map(t => t.name), url: book.url,
    columns: data.columns, rows: data.rows.sort((a, b) => b.fine - a.fine || a.name.localeCompare(b.name, 'vi')),
    total: data.rows.reduce((s, r) => s + r.fine, 0), fineUnit: PEN.FINE,
  };
}

// ---- Tiến bộ & ôn câu sai (HS xem của mình; giáo viên xem từng HS) ----
/** 'Sai 2 câu. Câu 3: "glu" → glue; Câu 7: "—" → B (band…)' -> [{q, given, expected}] */
function parseWrongList_(summary) {
  const out = [];
  const re = /Câu (\d{1,3}): "(.*?)" → (.*?)(?=; Câu \d{1,3}: "| \(band quy đổi| \[AI |$)/g;
  let m;
  while ((m = re.exec(String(summary || '')))) out.push({ q: m[1], given: m[2] === '—' ? '' : m[2], expected: m[3].trim() });
  return out;
}

/** Cấu hình "Gộp tài khoản HS" / "Ẩn tài khoản thử": { main: { emailPhụ: emailChính }, hide: { email: true } }. */
function accountAliases_() {
  const cfg = getConfig_();
  const main = {}, hide = {};
  String(cfg.mergeAccounts || '').split(/[;\n]+/).forEach(x => {
    const p = x.split('=').map(v => v.trim().toLowerCase());
    if (p.length === 2 && /@/.test(p[0]) && /@/.test(p[1]) && p[0] !== p[1]) main[p[0]] = p[1];
  });
  String(cfg.hideAccounts || '').split(/[;,\s]+/).forEach(x => { if (/@/.test(x)) hide[x.toLowerCase()] = true; });
  return { main, hide };
}
/**
 * Gộp dòng của tài khoản phụ vào tài khoản chính (bản sao, không sửa dòng gốc của sheet). Cùng bài + kỹ năng ở cả 2
 * tài khoản: bỏ dòng "không nộp" nếu tài khoản kia đã làm; cả 2 đều không nộp thì giữ 1; cả 2 đều nộp thì giữ cả 2.
 */
function mergeAccountRows_(rows, main) {
  if (!Object.keys(main).length) return rows;
  const mail = r => String(r[S['Email']] || '').trim().toLowerCase();
  const isMain = {}, name = {};
  Object.keys(main).forEach(e => { isMain[main[e]] = true; });
  rows.forEach(r => { const e = mail(r); if (isMain[e] && !name[e]) name[e] = r[S['Học sinh']]; });
  const done = r => [STATUS.ON_TIME, STATUS.LATE, STATUS.RETURNED].indexOf(pStr_(r[S['Trạng thái']])) >= 0 || pStr_(r[S['Điểm']]) !== '' || pStr_(r[S['Band']]) !== '';
  const key = (r, e) => [e, r[S['CourseWork ID']], r[S['Kỹ năng']]].join('|');
  const has = {}, kept = {};
  rows.forEach(r => {
    const e = main[mail(r)] || mail(r);
    if (!isMain[e]) return;
    const k = key(r, e);
    if (done(r)) has[k] = 'done';
    else if (!has[k] && !main[mail(r)]) has[k] = 'main'; // chưa làm: ưu tiên giữ dòng của tài khoản chính
  });
  return rows.filter(r => {
    const e = main[mail(r)] || mail(r);
    if (!isMain[e] || done(r)) return true;
    const k = key(r, e);
    if (has[k] === 'done' || (has[k] === 'main' && main[mail(r)]) || kept[k]) return false;
    kept[k] = true;
    return true;
  }).map(r => {
    const e = main[mail(r)];
    if (!e) return r;
    const c = r.slice();
    c[S['Email']] = e;
    if (name[e]) c[S['Học sinh']] = name[e];
    return c;
  });
}

/** Tên hiển thị gọn: bỏ số thứ tự / ký tự thừa, viết hoa chữ đầu mỗi từ (tên trên Classroom không đổi). */
function displayStudentName_(name) {
  const t = cleanStudentName_(String(name || '').replace(/[\\/|_*]+/g, ' ')).replace(/[.,;:\-]+$/, '').trim();
  return t.split(' ').map(w => w ? w.charAt(0).toLocaleUpperCase('vi') + w.slice(1) : w).join(' ');
}

/**
 * 27/12: trang Học sinh chọn lớp trước. Mỗi HS × lớp 1 dòng kèm số bài, band gần nhất, bài nộp thiếu / chưa nộp quá
 * hạn; lớp đang theo dõi (sheet Lớp học) trước, lớp cũ (chỉ còn trong lưu trữ) gom riêng; bỏ tài khoản của thầy.
 */
function portalStudentList_() {
  const alias = accountAliases_();
  const active = {};
  pCourses_().forEach(c => { active[c.id] = c.name; });
  const skip = {};
  try { skip[Session.getEffectiveUser().getEmail().toLowerCase()] = true; } catch (e) { /* bỏ qua */ }
  try { const r = String(getConfig_().reportEmail || '').trim().toLowerCase(); if (r) skip[r] = true; } catch (e) { /* bỏ qua */ }
  Object.keys(alias.hide).forEach(e => { skip[e] = true; });
  const now = Date.now();
  const blind = blindHidden_();
  const by = {}, classes = {};
  mergeAccountRows_(subHistory_(), alias.main).forEach(r => {
    const e = String(r[S['Email']] || '').trim().toLowerCase();
    if (!e || skip[e]) return;
    const cls = pStr_(r[S['Lớp']]) || '(không rõ lớp)';
    const cid = pStr_(r[S['Course ID']]);
    const key = e + '|' + cls;
    const c = classes[cls] || (classes[cls] = { name: cls, active: !!active[cid], students: 0 });
    if (active[cid]) c.active = true;
    let x = by[key];
    if (!x) {
      x = by[key] = { email: e, name: displayStudentName_(r[S['Học sinh']]) || e, className: cls,
        done: 0, total: 0, incomplete: 0, missing: 0, lastBand: '', lastSkill: '', lastAt: 0 };
      c.students++;
    }
    x.total++;
    const st = pStr_(r[S['Trạng thái']]);
    // Làm Form / có điểm mà quên bấm Nộp trên Classroom: tính là đã làm, không tính quá hạn
    const turned = st === STATUS.ON_TIME || st === STATUS.LATE || st === STATUS.RETURNED || pStr_(r[S['Điểm']]) !== '' || pStr_(r[S['Band']]) !== '';
    if (turned) x.done++;
    const due = r[S['Hạn nộp']] instanceof Date ? r[S['Hạn nộp']].getTime() : 0;
    if (!turned && (st === STATUS.MISSING || (due && due < now))) x.missing++;
    if (pGradeKind_(r[S['Trạng thái chấm']], r) === 'incomplete') x.incomplete++;
    const band = blind[pStr_(r[S['Submission ID']])] ? '' : r[S['Band']]; // bài đang chờ chấm mù: không lộ band AI
    const at = r[S['Nộp lúc']] instanceof Date ? r[S['Nộp lúc']].getTime() : due;
    if (band !== '' && band !== null && !isNaN(Number(band)) && at >= x.lastAt) {
      x.lastAt = at; x.lastBand = Number(band); x.lastSkill = pStr_(r[S['Kỹ năng']]).split(/\s|\(/)[0];
    }
  });
  const students = Object.keys(by).map(k => { const x = by[k]; delete x.lastAt; return x; })
    .sort((a, b) => a.className.localeCompare(b.className, 'vi') || a.name.localeCompare(b.name, 'vi'));
  const list = Object.keys(classes).map(k => classes[k])
    .sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name, 'vi', { numeric: true }));
  return { classes: list, students };
}

/**
 * Band theo thời gian (R/L/W/S), lỗi hay lặp lại (theo "Lỗi dự kiến" trong Teacher's Book của các câu sai)
 * và danh sách câu sai gần đây để ôn. sentOnly: HS chỉ thấy kết quả đã gửi qua email.
 */
function studentProgress_(email, sentOnly) {
  if (!email) throw new PortalError('bad_request', 'Chọn học sinh.');
  // Trang của thầy: gộp các tài khoản của cùng một HS. Trang HS và email (sentOnly) giữ theo từng tài khoản.
  const main = sentOnly ? {} : accountAliases_().main;
  email = main[email] || email;
  const emails = [email].concat(Object.keys(main).filter(e => main[e] === email));
  const mine = subHistory_().filter(r => emails.indexOf(String(r[S['Email']]).trim().toLowerCase()) >= 0);
  const subs = emails.length > 1 ? mergeAccountRows_(mine, main) : mine;
  if (!subs.length) return { matched: false, email };
  const cwById = {};
  readTable_(SH.CW, CW_HEADERS).rows.forEach(w => { cwById[String(w[C['CourseWork ID']])] = w; });
  const info = loadKeyInfo_();
  const now = Date.now();
  const hidden = {};
  if (!sentOnly) {
    const b = blindHidden_();
    subs.forEach(r => { const id = pStr_(r[S['Submission ID']]); if (b[id] && pGradeKind_(r[S['Trạng thái chấm']], r) === 'review') hidden[id] = true; });
  }
  const points = [], review = [], errCount = {};
  let wrongTotal = 0, answered = 0;
  subs.forEach(r => {
    const sent = !!r[S['Đã gửi lúc']];
    if (sentOnly && !sent) return;
    const skill = pStr_(r[S['Kỹ năng']]);
    const k = /^Reading/.test(skill) ? 'R' : /^Listening/.test(skill) ? 'L' : /^Writing/.test(skill) ? 'W' : /^Speaking/.test(skill) ? 'S' : '';
    const when = r[S['Hạn nộp']] instanceof Date ? r[S['Hạn nộp']] : r[S['Nộp lúc']] instanceof Date ? r[S['Nộp lúc']] : null;
    const band = Number(r[S['Band']]);
    if (k && r[S['Band']] !== '' && !isNaN(band) && !hidden[pStr_(r[S['Submission ID']])]) {
      points.push({ at: pIso_(when), title: pStr_(r[S['Bài tập']]), skill: SKILL_NAMES[k], band, score: pStr_(r[S['Điểm']]) });
    }
    if ((k === 'R' || k === 'L') && /^\d+\/\d+$/.test(pStr_(r[S['Điểm']]))) {
      const total = Number(pStr_(r[S['Điểm']]).split('/')[1]);
      answered += total;
      const wrong = parseWrongList_(r[S['Nhận xét tóm tắt']]);
      wrongTotal += wrong.length;
      const w = cwById[String(r[S['CourseWork ID']])];
      const code = w ? rlSource_(w, skill).keyCode : '';
      const qi = info[code] || {};
      const recent = when && now - when.getTime() <= 21 * 86400e3;
      wrong.forEach(x => {
        const inf = qi[x.q] || {};
        if (inf.err) errCount[inf.err] = (errCount[inf.err] || 0) + 1;
        if (recent) review.push({
          courseWorkId: pStr_(r[S['CourseWork ID']]), title: pStr_(r[S['Bài tập']]), skill: SKILL_NAMES[k], q: Number(x.q),
          given: x.given, key: displayKey_(x.expected), err: inf.err || '', explanation: String(inf.text || '').slice(0, 2000), at: pIso_(when),
        });
      });
    }
  });
  // Trang của thầy: lịch sử đầy đủ (Classroom + lưu trữ + bài chỉ có trên web Writing)
  let history = null, webError = '';
  if (!sentOnly) {
    history = subs.map(r => historyItem_(r, cwById, hidden));
    const web = webHistory_(emails, mine);
    webError = web.error;
    web.items.forEach(x => {
      history.push(x);
      if (x.band !== '') points.push({ at: x.dueAt || x.turnedInAt, title: x.title, skill: 'Writing', band: Number(x.band), score: x.score });
    });
    history.sort((a, b) => (b.dueAt || b.turnedInAt || '').localeCompare(a.dueAt || a.turnedInAt || '') || a.title.localeCompare(b.title, 'vi') || a.skill.localeCompare(b.skill));
  }
  points.sort((a, b) => (a.at || '').localeCompare(b.at || ''));
  const bySkill = {};
  ['Reading', 'Listening', 'Writing', 'Speaking'].forEach(sk => {
    const xs = points.filter(p => p.skill === sk);
    if (!xs.length) return;
    const avg = xs.reduce((s2, p) => s2 + p.band, 0) / xs.length;
    bySkill[sk] = { count: xs.length, latest: xs[xs.length - 1].band, average: Math.round(avg * 10) / 10, change: xs.length > 1 ? xs[xs.length - 1].band - xs[0].band : 0 };
  });
  const errors = Object.keys(errCount).map(label => ({ label, count: errCount[label] })).sort((a, b) => b.count - a.count).slice(0, 6);
  review.sort((a, b) => (b.at || '').localeCompare(a.at || '') || a.q - b.q);
  return {
    matched: true, email, name: pStr_(subs[0][S['Học sinh']]), className: pStr_(subs[0][S['Lớp']]),
    points, bySkill, errors, wrongTotal, answered, review: review.slice(0, 60), history, webError,
  };
}

/** 28/12: 1 dòng lịch sử của HS (trang Học sinh của thầy). state: ontime | late | noturnin | missing | notyet. */
function historyItem_(r, cwById, hidden) {
  const id = pStr_(r[S['Submission ID']]);
  const st = pStr_(r[S['Trạng thái']]);
  const blind = !!hidden[id];
  const score = blind ? '' : pStr_(r[S['Điểm']]), band = blind ? '' : pStr_(r[S['Band']]);
  const w = cwById[pStr_(r[S['CourseWork ID']])];
  const due = r[S['Hạn nộp']];
  const state = st === STATUS.LATE ? 'late' : st === STATUS.ON_TIME || st === STATUS.RETURNED ? 'ontime'
    : score || band ? 'noturnin' : st === STATUS.MISSING || (due instanceof Date && due.getTime() < Date.now()) ? 'missing' : 'notyet';
  return {
    id, origin: 'classroom', className: pStr_(r[S['Lớp']]), title: pStr_(r[S['Bài tập']]), skill: pStr_(r[S['Kỹ năng']]),
    state, turnedInAt: pIso_(r[S['Nộp lúc']]), dueAt: pIso_(due), score, band, blind,
    summary: blind ? '' : pStr_(r[S['Nhận xét tóm tắt']]), feedbackFile: blind ? '' : pStr_(r[S['File nhận xét']]),
    gradeStatus: pStr_(r[S['Trạng thái chấm']]), sentAt: pIso_(r[S['Đã gửi lúc']]),
    files: pDriveLinks_(r[S['File IDs']]), assignmentLink: w ? pStr_(w[C['Link']]) : '',
  };
}

/** Bài Writing chỉ có trên web (bài hẹn giờ, bài thầy tải lên, bản nộp trước): bỏ các bài đã có dòng trên Classroom. */
function webHistory_(emails, subs) {
  let conn = null;
  try { conn = writingConn_(); } catch (e) { conn = null; }
  if (!conn) return { items: [], error: '' };
  let essays;
  try { essays = [].concat.apply([], emails.map(email => callWritingApi_(conn, 'portal.student.essays', { email }).essays || [])); }
  catch (e) { return { items: [], error: 'Chưa lấy được bài Writing làm trên web: ' + e.message }; }
  const linked = {};
  subs.forEach(r => { const m = String(r[S['File nhận xét']] || '').match(/score\/([\w-]+)/); if (m) linked[m[1]] = true; });
  const base = getConfig_().writingAppUrl;
  return {
    error: '',
    items: essays.filter(e => !linked[e.id]).map(e => {
      const t1 = e.taskType === 'task1_academic';
      const skill = t1 ? 'Writing Task 1' : 'Writing Task 2';
      const s = e.score;
      const kind = /^portal:cr-/.test(e.source) ? 'Bản nộp trước (đã nộp lại)' : e.source === 'admin' ? 'Bài thầy tải lên web' : e.assignment ? 'Bài hẹn giờ trên web' : 'Bài làm trên web';
      return {
        id: e.id, origin: 'web', originLabel: kind, className: 'Web Writing',
        title: (e.assignment || skill + (e.topic ? ' · ' + e.topic : '')) + (e.rewrite ? ' (viết lại)' : ''), skill,
        state: 'ontime', turnedInAt: e.testDate && e.source === 'admin' ? e.testDate : e.submittedAt, dueAt: e.dueAt || '',
        score: s ? (t1 ? 'TA ' : 'TR ') + s.c1 + ' · CC ' + s.c2 + ' · LR ' + s.c3 + ' · GRA ' + s.c4 : '', band: s ? String(s.overall) : '', blind: false,
        summary: s ? s.comment : '', feedbackFile: base ? base + '#/admin/score/' + e.id : '',
        gradeStatus: s ? 'Đã chấm trên web Writing' : 'Chờ chấm trên web Writing', sentAt: e.sentAt || '', files: [], assignmentLink: '',
      };
    }),
  };
}

// ---- Thẻ từ vựng hằng tuần (gửi chung email Chủ nhật) ----
// Ưu tiên từ em dùng sai (Speaking: lỗi Từ vựng trong phiếu chi tiết; Writing: lỗi Lexical trên web),
// rồi đến cụm từ nâng band của bài nâng cấp. Tối đa 10 thẻ/em/tuần, không trùng.
const VOCAB_MAX = 10;
const VOCAB_DAYS = 7;

function weeklyVocab_(subs, now) {
  now = now || Date.now();
  const out = {};
  const add = (email, it) => {
    email = String(email || '').trim().toLowerCase();
    const right = String(it.right || '').trim();
    if (!email || !right || right.length > 80) return;
    const list = out[email] = out[email] || [];
    if (list.some(x => x.right.toLowerCase() === right.toLowerCase())) return;
    list.push({ wrong: String(it.wrong || '').trim().slice(0, 80), right, note: String(it.note || '').trim().slice(0, 160), kind: it.kind === 'up' ? 'up' : 'error', from: it.from });
  };
  subs.filter(r => String(r[S['Kỹ năng']]) === 'Speaking' && r[S['Đã gửi lúc']] instanceof Date && now - r[S['Đã gửi lúc']].getTime() <= VOCAB_DAYS * 86400e3)
    .slice(0, 80).forEach(r => {
      const d = loadSpeakingData_(r);
      if (!d) return;
      d.answers.forEach(a => parseMarkedScript_(a.script).forEach(p => {
        if (p.type === 'V') add(r[S['Email']], { wrong: p.wrong, right: p.right, note: p.note, kind: 'error', from: 'Speaking' });
      }));
    });
  try {
    const conn = writingConn_();
    if (conn) {
      const d = callWritingApi_(conn, 'portal.vocab', { days: VOCAB_DAYS });
      Object.keys(d.students || {}).forEach(e => (d.students[e] || []).forEach(it => add(e, Object.assign({}, it, { from: 'Writing' }))));
    }
  } catch (e) { log_('Thẻ từ vựng', 'Không lấy được từ vựng Writing: ' + e.message); }
  Object.keys(out).forEach(e => {
    out[e] = out[e].filter(x => x.kind === 'error').concat(out[e].filter(x => x.kind === 'up')).slice(0, VOCAB_MAX);
  });
  return out;
}

function vocabCardsHtml_(items) {
  if (!items || !items.length) return '';
  let html = emH2_('Thẻ từ vựng tuần này (' + items.length + ')');
  html += emRow_('<div style="font-family:' + EM.font + ';font-size:13px;color:' + EM.muted + '">Học thuộc cách dùng đúng; tuần sau thử dùng lại trong bài nói/bài viết.</div>', '0 28px 4px');
  items.forEach((x, i) => {
    const body = '<div style="font-family:' + EM.font + ';font-size:14px;color:' + EM.text + ';line-height:1.6"><b>' + (i + 1) + '. <span style="color:' + EM.success + '">' + esc_(x.right) + '</span></b>' +
      (x.wrong ? '<br><span style="color:' + EM.muted + '">' + (x.kind === 'up' ? 'Thay cho: ' : 'Em đã viết/nói: ') + '</span><span style="color:' + (x.kind === 'up' ? EM.muted : EM.danger) + ';' + (x.kind === 'up' ? '' : 'text-decoration:line-through') + '">' + esc_(x.wrong) + '</span>' : '') +
      (x.note ? '<br><span style="color:' + EM.muted + ';font-size:13px">' + esc_(x.note) + '</span>' : '') +
      '<span style="color:' + EM.muted + ';font-size:12px"> · ' + esc_(x.from || '') + '</span></div>';
    html += emRow_(emCard_(body), '6px 28px 0');
  });
  return html;
}

/** Chủ nhật: email mỗi HS các câu R/L làm sai trong 7 ngày qua (mỗi tuần 1 lần). */
function sendWeeklyReview_(cfg) {
  if (!cfg.weeklyReview) return '';
  const tz = Session.getScriptTimeZone();
  if (Utilities.formatDate(new Date(), tz, 'u') !== '7') return ''; // 7 = Chủ nhật
  const props = PropertiesService.getScriptProperties();
  const week = Utilities.formatDate(new Date(), tz, 'YYYY-ww');
  if (props.getProperty('REVIEW_WEEK') === week) return '';
  const now = Date.now();
  const subs = readTable_(SH.SUB, SUB_HEADERS).rows;
  const emails = {}, rowsBy = {}, rlWrong = {};
  subs.forEach(r => {
    const em = String(r[S['Email']]).trim().toLowerCase();
    if (!em) return;
    (rowsBy[em] = rowsBy[em] || []).push(r);
    const sentAt = r[S['Đã gửi lúc']];
    if (sentAt instanceof Date && now - sentAt.getTime() <= 7 * 86400e3 && /^(Reading|Listening)/.test(String(r[S['Kỹ năng']])) && /Câu \d/.test(String(r[S['Nhận xét tóm tắt']])))
      emails[em] = rlWrong[em] = true;
  });
  let vocab = {};
  try { vocab = weeklyVocab_(subs, now); } catch (e) { log_('Thẻ từ vựng', 'Lỗi: ' + e.message); }
  Object.keys(vocab).forEach(em => { if (vocab[em].length && rowsBy[em]) emails[em] = true; });
  const list = Object.keys(emails).filter(String);
  if (!list.length) { props.setProperty('REVIEW_WEEK', week); return 'Không có HS nào cần ôn.'; }
  if (MailApp.getRemainingDailyQuota() < list.length + 10) return 'Bỏ qua email ôn tập: không đủ hạn mức gửi email hôm nay.';
  let sent = 0, cards = 0;
  list.forEach(email => {
    const r0 = rowsBy[email][0];
    const pr = rlWrong[email] ? studentProgress_(email, true) : { name: pStr_(r0[S['Học sinh']]), className: pStr_(r0[S['Lớp']]), review: [], errors: [] };
    const items = (pr.review || []).filter(x => x.at && now - Date.parse(x.at) <= 8 * 86400e3);
    const words = vocab[email] || [];
    if (!items.length && !words.length) return;
    const mail = weeklyReviewEmail_(pr, items, cfg, { vocab: words, streak: streakFromRows_(rowsBy[email] || [], now) });
    MailApp.sendEmail({ to: email, subject: mail.subject, body: mail.text, htmlBody: mail.html, name: cfg.teacherName || undefined });
    sent++;
    cards += words.length;
  });
  props.setProperty('REVIEW_WEEK', week);
  if (cards) bumpUsage_('vocabCards', cards);
  return 'Đã gửi email ôn tập cho ' + sent + ' học sinh' + (cards ? ' (kèm ' + cards + ' thẻ từ vựng)' : '') + '.';
}

function weeklyReviewEmail_(pr, items, cfg, extra) {
  extra = extra || {};
  const words = extra.vocab || [], st = extra.streak;
  const teacher = cfg.teacherName || 'Thầy/cô';
  let body = emHeader_('Ôn tập cuối tuần', esc_(pr.name), esc_(pr.className));
  body += emRow_('Chào <b>' + esc_(pr.name) + '</b>,<br>' + (items.length ? 'Đây là ' + items.length + ' câu em làm sai trong tuần này. Đọc lại giải thích và thử tự trả lời trước khi xem đáp án nhé.' : 'Đây là các từ em nên ôn lại trong tuần này.'), '24px 28px 8px');
  if (st && st.current >= 2) body += emRow_(emBox_('<b>Chuỗi nộp bài đúng hạn:</b> ' + st.current + ' bài liền' + (st.best > st.current ? ' (kỷ lục của em: ' + st.best + ')' : ' – kỷ lục của em!') + '. Giữ vững nhé!', 'ok'), '8px 28px 0');
  if (pr.errors && pr.errors.length) {
    body += emRow_(emBox_('<b>Lỗi em hay gặp:</b> ' + pr.errors.slice(0, 3).map(e => esc_(e.label) + ' (' + e.count + ' câu)').join(' · '), 'warn'), '8px 28px 0');
  }
  const byTitle = {};
  items.slice(0, 30).forEach(x => { (byTitle[x.title + ' – ' + x.skill] = byTitle[x.title + ' – ' + x.skill] || []).push(x); });
  Object.keys(byTitle).forEach(t => {
    body += emH2_(esc_(t));
    byTitle[t].forEach(x => {
      const expl = String(x.explanation || '').split('\n').filter(l => !/^Cặp câu|^Câu hỏi:/.test(l)).slice(0, 4).join('<br>');
      body += emRow_(emCard_('<div style="font-family:' + EM.font + ';font-size:14px;color:' + EM.text + ';line-height:1.6"><b>Câu ' + x.q + '</b> · em trả lời: <span style="color:' + EM.danger + '">' + esc_(x.given || '(bỏ trống)') + '</span> → đáp án: <b style="color:' + EM.success + '">' + esc_(x.key) + '</b>' +
        (x.err ? '<br><span style="color:' + EM.muted + '">Lỗi: ' + esc_(x.err) + '</span>' : '') +
        (expl ? '<div style="margin-top:6px;color:' + EM.muted + ';font-size:13px">' + esc_(expl).replace(/&lt;br&gt;/g, '<br>') + '</div>' : '') + '</div>'), '8px 28px 0');
    });
  });
  body += vocabCardsHtml_(words);
  // 26/12: trang Luyện thêm gộp vào email này (ít HS tự mở trang): nút làm lại câu sai ngay trên web
  if (cfg.writingAppUrl && items.length) body += emRow_(emButton_(cfg.writingAppUrl + '#/lop-cua-em/luyen-them', 'Làm lại các câu sai này') +
    ' &nbsp; <a href="' + esc_(cfg.writingAppUrl + '#/lop-cua-em/tien-bo') + '" style="font-family:' + EM.font + ';font-size:14px;color:' + EM.primary + ';font-weight:bold">Xem tiến bộ của em →</a>', '18px 28px 0');
  else if (cfg.writingAppUrl) body += emRow_(emButton_(cfg.writingAppUrl + '#/lop-cua-em/tien-bo', 'Xem tiến bộ của em'), '18px 28px 0');
  body += emSign_(teacher, 'Cố lên nhé!');
  const text = ['Chào ' + pr.name + ',', ''].concat(items.length ? ['Các câu em làm sai trong tuần:'] : [], items.slice(0, 30).map(x => x.title + ' – ' + x.skill + ' câu ' + x.q + ': em trả lời "' + (x.given || '—') + '" → đáp án ' + x.key),
    words.length ? ['', 'Thẻ từ vựng tuần này:'].concat(words.map((x, i) => (i + 1) + '. ' + x.right + (x.wrong ? ' (thay cho: ' + x.wrong + ')' : '') + (x.note ? ' – ' + x.note : ''))) : [], ['', teacher]);
  const what = [items.length ? items.length + ' câu cần xem lại' : '', words.length ? words.length + ' thẻ từ vựng' : ''].filter(String).join(' + ');
  return { subject: 'Ôn tập cuối tuần – ' + what, html: emShell_(body, what + ' tuần này', 'Email tự động từ hệ thống bài tập lớp ' + esc_(pr.className) + '.'), text: text.join('\n') };
}

// ---- Chuỗi nộp đúng hạn & vinh danh tiến bộ ----
// Chỉ khen chuỗi nộp đúng hạn và tiến bộ so với CHÍNH em đó (4 tuần gần đây so với 4 tuần trước),
// không công bố điểm. Thầy xem danh sách ở Tổng quan, tự dán lên Bảng tin Classroom (không cần quyền mới).
const HONOUR_MIN_STREAK = 4;
const HONOUR_MIN_GAIN = 0.5;
const PROGRESS_WINDOW_MS = 28 * 86400e3;
const HONOUR_SKILLS = ['Reading', 'Listening', 'Writing', 'Speaking'];

/** Dòng Nộp bài của một HS → chuỗi bài nộp đúng hạn liên tiếp (mỗi bài tập tính 1 lần). */
function streakFromRows_(rows, now) {
  const byCw = {};
  rows.forEach(r => { const id = String(r[S['CourseWork ID']]); if (id && !byCw[id]) byCw[id] = r; });
  const list = Object.keys(byCw).map(id => byCw[id]).filter(r => r[S['Hạn nộp']] instanceof Date)
    .map(r => ({ due: r[S['Hạn nộp']].getTime(), at: r[S['Nộp lúc']] instanceof Date ? r[S['Nộp lúc']].getTime() : null }))
    .filter(x => x.due < now || x.at !== null)
    .sort((a, b) => a.due - b.due);
  let current = 0, best = 0, onTime = 0;
  list.forEach(x => {
    if (x.at !== null && x.at <= x.due + 60e3) { current++; onTime++; if (current > best) best = current; }
    else if (x.due < now) current = 0;
  });
  return { current, best, onTime, total: list.length };
}

/** Band trung bình 4 tuần gần đây so với 4 tuần trước đó, theo kỹ năng (cần ≥ 2 bài mỗi bên). */
function progressFromRows_(rows, now) {
  const out = [];
  const avg = xs => Math.round(xs.reduce((s, p) => s + p.band, 0) / xs.length * 10) / 10;
  HONOUR_SKILLS.forEach(sk => {
    const pts = rows.filter(r => String(r[S['Kỹ năng']]).indexOf(sk) === 0 && r[S['Đã gửi lúc']] instanceof Date &&
      String(r[S['Band']]).trim() !== '' && !isNaN(Number(r[S['Band']])))
      .map(r => ({ at: r[S['Đã gửi lúc']].getTime(), band: Number(r[S['Band']]) }));
    const recent = pts.filter(p => now - p.at <= PROGRESS_WINDOW_MS);
    const before = pts.filter(p => now - p.at > PROGRESS_WINDOW_MS && now - p.at <= 2 * PROGRESS_WINDOW_MS);
    if (recent.length < 2 || before.length < 2) return;
    const a = avg(before), b = avg(recent);
    out.push({ skill: sk, before: a, now: b, change: Math.round((b - a) * 10) / 10 });
  });
  return out;
}

/** Danh sách vinh danh theo lớp (mỗi HS tính trong từng lớp em học). */
function weeklyHonours_(subs, now) {
  now = now || Date.now();
  const by = {};
  subs.forEach(r => {
    const e = String(r[S['Email']] || '').trim().toLowerCase();
    if (e) (by[e + '|' + r[S['Course ID']]] = by[e + '|' + r[S['Course ID']]] || []).push(r);
  });
  const classes = {};
  Object.keys(by).forEach(k => {
    const rows = by[k];
    const name = pStr_(rows[0][S['Học sinh']]), cls = pStr_(rows[0][S['Lớp']]);
    const st = streakFromRows_(rows, now);
    const gains = progressFromRows_(rows, now).filter(p => p.change >= HONOUR_MIN_GAIN);
    if (st.current < HONOUR_MIN_STREAK && !gains.length) return;
    const c = classes[cls] = classes[cls] || { className: cls, streak: [], progress: [] };
    if (st.current >= HONOUR_MIN_STREAK) c.streak.push({ name, streak: st.current });
    if (gains.length) c.progress.push({ name, skills: gains });
  });
  return Object.keys(classes).sort().map(k => {
    const c = classes[k];
    c.streak.sort((a, b) => b.streak - a.streak || a.name.localeCompare(b.name));
    c.progress.sort((a, b) => a.name.localeCompare(b.name));
    c.text = honourText_(c, now);
    return c;
  });
}

/** Thông báo để thầy dán lên Bảng tin: tên + chuỗi bài, kỹ năng tiến bộ; không có điểm. */
function honourText_(c, now) {
  const day = Utilities.formatDate(new Date(now || Date.now()), Session.getScriptTimeZone(), 'dd/MM');
  const lines = ['Vinh danh tuần ' + day + ' – lớp ' + c.className];
  if (c.streak.length) lines.push('', 'Nộp bài đúng hạn liên tục:', ...c.streak.map(x => '• ' + x.name + ': ' + x.streak + ' bài liền'));
  if (c.progress.length) lines.push('', 'Tiến bộ rõ so với chính mình 4 tuần trước:', ...c.progress.map(x => '• ' + x.name + ': ' + x.skills.map(g => g.skill).join(', ')));
  lines.push('', 'Cả lớp cố gắng giữ nhịp nhé!');
  return lines.join('\n');
}

/** Vinh danh cho Tổng quan (tính lại tối đa 6 giờ một lần). */
function honoursCached_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('HONOURS_V1');
  if (hit) { try { return JSON.parse(hit); } catch (e) { /* tính lại */ } }
  const out = { at: new Date().toISOString(), classes: weeklyHonours_(subHistory_()) };
  try { cache.put('HONOURS_V1', JSON.stringify(out), 6 * 3600); } catch (e) { /* quá lớn: bỏ qua cache */ }
  return out;
}

// ---- Luyện thêm theo điểm yếu (bài cá nhân hoá hằng tuần), phòng luyện nói, chép chính tả ----
// Mỗi tuần mỗi lớp 1 bài trên Classroom (không hạn nộp, không chấm điểm, không tính phạt, không nhắc nộp),
// chỉ có 1 link tới trang "Luyện thêm" trên web. Mỗi em mở link thấy bài riêng của mình:
//  - làm lại các câu Reading/Listening em sai trong 3 tuần qua (lỗi hay gặp nhất trước);
//  - 3 câu Speaking từ forecast (Part 1, 2, 3) ghi âm ngay trên web, AI chấm nhanh (tối đa 5 lượt/em/ngày);
//  - chép chính tả Listening (đoạn audio tự tạo trong sheet "Chép chính tả"), chấm bằng so từng từ, không dùng AI.
// Bài trên Classroom: tuần đầu thầy kéo bài vào chủ đề "Luyện thêm (tự động)" 1 lần; các tuần sau hệ thống tự
// đặt vào đúng chủ đề đó (lấy chủ đề của bài tuần trước) — không cần thêm quyền Classroom.
const PRACTICE_TITLE = 'Luyện thêm theo điểm yếu';
const SPEAK_ROOM_PER_DAY = 5;
const SPEAK_ROOM_TOTAL_PER_DAY = 80;
const SPEAK_ROOM_MAX_B64 = 6 * 1024 * 1024;
const DICT_HEADERS = ['Mã', 'Band', 'Chủ đề', 'File audio (Drive ID hoặc link)', 'Lời (transcript)', 'Dùng được', 'Ghi chú'];
const BANK_HEADERS = ['Mã', 'Kỹ năng', 'Dạng câu', 'Band', 'Chủ đề', 'Đoạn văn / đề (link hoặc chữ)', 'Câu hỏi', 'Đáp án', 'Giải thích', 'Nguồn', 'Dùng được'];

function isPracticeWork_(w) { return String((w && w.title) || '').indexOf(PRACTICE_TITLE) === 0; }

/** Tạo sheet "Ngân hàng đề" và "Chép chính tả" (chỉ tiêu đề cột) nếu chưa có. */
function ensureBankSheets_() {
  const ss = SpreadsheetApp.getActive();
  [['Ngân hàng đề', BANK_HEADERS], ['Chép chính tả', DICT_HEADERS]].forEach(x => {
    if (ss.getSheetByName(x[0])) return;
    const sh = ss.insertSheet(x[0]);
    sh.getRange(1, 1, 1, x[1].length).setValues([x[1]]);
    sh.setFrozenRows(1);
    styleHeader_(sh, x[1].length);
  });
}

function weekKey_(d) { return Utilities.formatDate(d || new Date(), Session.getScriptTimeZone(), 'YYYY-ww'); }
function hashNum_(s) {
  const b = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, String(s));
  return ((b[0] & 0xff) << 16 | (b[1] & 0xff) << 8 | (b[2] & 0xff)) >>> 0;
}

/** Câu hỏi forecast Speaking đang dùng (nhớ 6 giờ). */
function forecastQuestions_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('FORECAST_V1');
  if (hit) { try { return JSON.parse(hit); } catch (e) { /* đọc lại */ } }
  const id = String(getConfig_().forecastSheet || FORECAST_SHEET_DEFAULT);
  const out = { p1: [], p2: [], p3: [] };
  try {
    const ss = SpreadsheetApp.openById(id);
    [['Part 1', 'p1'], ['Part 2', 'p2'], ['Part 3', 'p3']].forEach(x => {
      const sh = ss.getSheetByName(x[0]);
      if (!sh || sh.getLastRow() < 2) return;
      const v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
      const hd = v[0].map(String);
      const col = re => hd.findIndex(h => re.test(h));
      const ct = col(/^Chủ đề/), cq = col(/^Câu hỏi/), cl = col(/^Còn trong/);
      v.slice(1).forEach(r => {
        if (cl >= 0 && r[cl] === false) return;
        const q = String(r[cq] || '').trim(), t = String(r[ct] || '').trim();
        if (q || t) out[x[1]].push({ topic: t.slice(0, 200), q: q.slice(0, 600) });
      });
    });
  } catch (e) { console.log('Không đọc được sheet forecast: ' + e.message); }
  try { cache.put('FORECAST_V1', JSON.stringify(out), 21600); } catch (e) { /* quá lớn */ }
  return out;
}

/** Bài luyện riêng của 1 HS cho tuần này. */
function practicePlan_(email) {
  const pr = studentProgress_(email, true);
  if (!pr.matched) return { matched: false, email };
  const week = weekKey_();
  // Reading/Listening: câu sai trong 3 tuần qua, ưu tiên lỗi em hay gặp nhất
  const order = {};
  (pr.errors || []).forEach((e, i) => { order[e.label] = i; });
  const redo = (pr.review || []).slice()
    .sort((a, b) => (order[a.err] === undefined ? 99 : order[a.err]) - (order[b.err] === undefined ? 99 : order[b.err]))
    .slice(0, 10)
    .map(x => {
      const lines = String(x.explanation || '').split('\n');
      const ql = lines.filter(l => /^Câu hỏi:/.test(l))[0] || '';
      return { title: x.title, skill: x.skill, q: x.q, question: ql.replace(/^Câu hỏi:\s*/, '').slice(0, 500), given: x.given, key: x.key, err: x.err,
        explanation: lines.filter(l => !/^Cặp câu|^Câu hỏi:/.test(l)).join('\n').slice(0, 1200) };
    });
  // Kỹ năng yếu nhất theo band trung bình
  const by = pr.bySkill || {};
  const weakest = Object.keys(by).filter(k => by[k] && by[k].average).sort((a, b) => by[a].average - by[b].average)[0] || '';
  // Speaking: 1 câu mỗi Part từ forecast, chọn theo tuần + email (cố định trong tuần)
  const fc = forecastQuestions_();
  const pick = (list, salt) => list.length ? list[hashNum_(email + week + salt) % list.length] : null;
  const now = Date.now();
  const myClasses = {};
  readTable_(SH.SUB, SUB_HEADERS).rows.forEach(r => { if (String(r[S['Email']]).trim().toLowerCase() === email) myClasses[pStr_(r[S['Lớp']])] = true; });
  const own = teacherSpeakingFor_(Object.keys(myClasses), now).slice(-SPQ_MAX_PER_STUDENT)
    .map((q, i) => ({ part: q.part, topic: q.source === 'Thầy tự ra đề' ? 'Đề thầy ra' : q.source, question: q.question, teacher: true, i }))
    .sort((a, b) => a.part.localeCompare(b.part) || a.i - b.i) // Part 1 → 2 → 3, giữ thứ tự thầy ra
    .map(q => { delete q.i; return q; });
  const forecast = [['Part 1', fc.p1], ['Part 2', fc.p2], ['Part 3', fc.p3]]
    .map((x, i) => { const q = pick(x[1], 'sp' + i); return q ? { part: x[0], topic: q.topic, question: q.q } : null; })
    .filter(Boolean);
  const speaking = own.concat(forecast); // đủ câu thầy ra (tối đa 20) + 3 câu forecast
  // Chép chính tả: 2 đoạn chưa làm
  const doneDict = JSON.parse(PropertiesService.getScriptProperties().getProperty('DICT_' + email) || '{}');
  const dict = dictationList_().filter(d => !doneDict[d.id]);
  const dictation = [pick(dict, 'd1'), pick(dict.filter(d => d !== pick(dict, 'd1')), 'd2')].filter(Boolean)
    .map(d => ({ id: d.id, topic: d.topic, band: d.band, words: d.words }));
  const left = SPEAK_ROOM_PER_DAY - speakRoomUsed_(email);
  // 26/12: phòng luyện nói và chép chính tả ẩn mặc định (tháng 12: 1 lượt nói, 0 lượt chép chính tả)
  const cfg = getConfig_();
  return {
    matched: true, email, name: pr.name, week, weakest,
    errors: (pr.errors || []).slice(0, 3), redo,
    speaking: cfg.practiceSpeak ? speaking : [], dictation: cfg.practiceDictation ? dictation : [],
    showSpeaking: cfg.practiceSpeak, showDictation: cfg.practiceDictation,
    speakingLeft: Math.max(0, left), speakingPerDay: SPEAK_ROOM_PER_DAY,
  };
}

// ---- Phòng luyện nói ----
function speakRoomKey_(email) { return 'sr_' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd') + '_' + email; }
function speakRoomUsed_(email) { return Number(CacheService.getScriptCache().get(speakRoomKey_(email)) || 0); }

/** HS ghi âm 1 câu trả lời trên web → AI chấm nhanh (band ước lượng + 3 góp ý). */
function speakRoomGrade_(p, user) {
  const email = user.email;
  const cache = CacheService.getScriptCache();
  const used = speakRoomUsed_(email);
  if (used >= SPEAK_ROOM_PER_DAY) throw new PortalError('bad_request', 'Hôm nay em đã dùng hết ' + SPEAK_ROOM_PER_DAY + ' lượt chấm. Mai em luyện tiếp nhé!');
  const totalKey = 'sr_total_' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd');
  if (Number(cache.get(totalKey) || 0) >= SPEAK_ROOM_TOTAL_PER_DAY) throw new PortalError('bad_request', 'Hôm nay phòng luyện đã hết lượt chấm chung của cả lớp. Mai em thử lại nhé!');
  if (PropertiesService.getScriptProperties().getProperty('AI_DOWN_SINCE')) throw new PortalError('bad_request', 'AI đang quá tải, hệ thống ưu tiên chấm bài chính. Em thử lại sau ít phút nhé.');
  const mime = String(p.mime || '').toLowerCase().split(';')[0];
  const data = String(p.audio || '');
  if (!/^audio\/(webm|ogg|mp4|mpeg|wav|x-m4a|aac)$/.test(mime) || !data) throw new PortalError('bad_request', 'Không đọc được file ghi âm.');
  if (data.length > SPEAK_ROOM_MAX_B64) throw new PortalError('bad_request', 'Bản ghi quá dài (tối đa khoảng 3 phút).');
  const question = String(p.question || '').slice(0, 800), part = String(p.part || '').slice(0, 20);
  const cfg = getConfig_();
  const prompt = [
    'You are a friendly but strict IELTS Speaking examiner. The student answered one ' + part + ' question. Listen to the recording.',
    'Estimate the band for this single answer (0-9 in 0.5 steps) and the four criteria FC, LR, GRA, P. Do not inflate.',
    'Give exactly 3 short, concrete tips in ' + cfg.lang + ' (quote the student\'s words), and a better version of the answer (English, about one band higher, at most 70 words, keep the student\'s ideas).',
    'Return JSON only: {"band": 6.0, "FC": 6.0, "LR": 6.0, "GRA": 6.0, "P": 6.0, "transcript": "...", "tips": ["...", "...", "..."], "better": "..."}',
    '--- QUESTION ---', question,
  ].join('\n');
  cache.put(speakRoomKey_(email), String(used + 1), 26 * 3600);
  cache.put(totalKey, String(Number(cache.get(totalKey) || 0) + 1), 26 * 3600);
  let res;
  try { res = callGemini_([{ text: prompt }, { inline_data: { mime_type: mime === 'audio/x-m4a' ? 'audio/mp4' : mime, data } }], cfg); }
  catch (e) { throw new PortalError('bad_request', 'AI chưa chấm được lúc này (' + e.message + '). Lượt này không bị trừ.'); }
  const n = k => bandNum_(res && res[k]);
  return {
    band: n('band'), FC: n('FC'), LR: n('LR'), GRA: n('GRA'), P: n('P'),
    transcript: String((res && res.transcript) || '').slice(0, 3000),
    tips: (Array.isArray(res && res.tips) ? res.tips : []).slice(0, 3).map(t => String(t).slice(0, 400)),
    better: String((res && res.better) || '').slice(0, 800),
    left: Math.max(0, SPEAK_ROOM_PER_DAY - used - 1),
  };
}

// ---- Chép chính tả ----
function dictationList_() {
  const sh = SpreadsheetApp.getActive().getSheetByName('Chép chính tả');
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, DICT_HEADERS.length).getValues()
    .filter(r => r[0] && r[3] && r[4] && r[5] !== false)
    .map(r => ({ id: String(r[0]), band: String(r[1]), topic: String(r[2]), file: String(r[3]), text: String(r[4]), words: String(r[4]).split(/\s+/).filter(Boolean).length }));
}
function dictationById_(id) {
  const d = dictationList_().filter(x => x.id === String(id))[0];
  if (!d) throw new PortalError('not_found', 'Không có đoạn chép chính tả này.');
  return d;
}
function dictationAudio_(p) {
  const d = dictationById_(p.id);
  const fid = (d.file.match(/[-\w]{25,}/) || [])[0];
  if (!fid) throw new PortalError('not_found', 'Đoạn này chưa có file audio.');
  const blob = DriveApp.getFileById(fid).getBlob();
  return { mime: blob.getContentType() || 'audio/mpeg', data: Utilities.base64Encode(blob.getBytes()) };
}

/** So từng từ (không phân biệt hoa thường, dấu câu): [{ word, ok, typed }] theo lời gốc. */
function dictationDiff_(original, typed) {
  const norm = w => String(w).toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9']/g, '');
  const a = String(original).split(/\s+/).filter(Boolean), b = String(typed).split(/\s+/).filter(Boolean);
  const A = a.map(norm), B = b.map(norm);
  const n = A.length, m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n) {
    if (j < m && A[i] === B[j]) { out.push({ word: a[i], ok: true }); i++; j++; }
    else if (j < m && L[i][j + 1] > L[i + 1][j]) j++;
    else { out.push({ word: a[i], ok: false }); i++; }
  }
  const right = out.filter(x => x.ok).length;
  return { words: out, right, total: n, percent: n ? Math.round(right / n * 100) : 0 };
}
function dictationCheck_(p, user) {
  const d = dictationById_(p.id);
  const res = dictationDiff_(d.text, String(p.text || '').slice(0, 5000));
  if (res.percent >= 50) {
    const props = PropertiesService.getScriptProperties();
    const done = JSON.parse(props.getProperty('DICT_' + user.email) || '{}');
    done[d.id] = res.percent;
    const keys = Object.keys(done);
    if (keys.length > 200) delete done[keys[0]];
    props.setProperty('DICT_' + user.email, JSON.stringify(done));
  }
  return res;
}

// ---- Bài trên Classroom mỗi tuần ----
/** Thứ Hai (lượt báo cáo sáng): mỗi lớp 1 bài "Luyện thêm theo điểm yếu – Tuần ww" với link trang Luyện thêm. */
function postWeeklyPractice_(cfg) {
  if (!cfg.weeklyPractice) return '';
  const tz = Session.getScriptTimeZone();
  if (Utilities.formatDate(new Date(), tz, 'u') !== '1') return ''; // 1 = thứ Hai
  const props = PropertiesService.getScriptProperties();
  const week = weekKey_();
  if (props.getProperty('PRACTICE_WEEK') === week) return '';
  ensureBankSheets_();
  const url = cfg.writingAppUrl + '#/lop-cua-em/luyen-them';
  const made = [];
  pCourses_().forEach(c => {
    try {
      const prevId = props.getProperty('PRACTICE_CW_' + c.id);
      let topicId = '';
      if (prevId) { try { topicId = Classroom.Courses.CourseWork.get(c.id, prevId).topicId || ''; } catch (e) { /* bài cũ đã xoá */ } }
      const body = {
        title: PRACTICE_TITLE + ' – Tuần ' + week.slice(5),
        description: 'Bài luyện RIÊNG cho từng em, theo các lỗi em hay gặp: làm lại câu Reading/Listening em sai, luyện nói 3 câu forecast (AI chấm ngay), chép chính tả.\n' +
          'Bấm link bên dưới, đăng nhập bằng đúng tài khoản Google em dùng trên Classroom.\nKhông bắt buộc nộp, không tính điểm, không tính phạt — làm càng nhiều càng tiến bộ nhanh.',
        workType: 'ASSIGNMENT', state: 'PUBLISHED',
        materials: [{ link: { url, title: 'Luyện thêm của em' } }],
      };
      if (topicId) body.topicId = topicId;
      const cw = Classroom.Courses.CourseWork.create(body, c.id);
      props.setProperty('PRACTICE_CW_' + c.id, cw.id);
      made.push(c.name + (topicId ? '' : ' (chưa có chủ đề)'));
    } catch (e) { log_('Luyện thêm', 'Không tạo được bài cho lớp ' + c.name + ': ' + e.message); }
  });
  props.setProperty('PRACTICE_WEEK', week);
  return made.length ? 'Đã giao bài Luyện thêm tuần ' + week.slice(5) + ' cho ' + made.join(', ') +
    (made.some(x => /chưa có chủ đề/.test(x)) ? '. Tuần đầu: thầy kéo bài vào chủ đề "Luyện thêm (tự động)", các tuần sau hệ thống tự đặt vào đó.' : '.') : '';
}

// ---- Đề luyện nói của thầy (10/12) ----
// Sheet "Đề luyện nói": câu hỏi thầy ra cho phòng luyện nói, theo lớp (hoặc "Tất cả") và khoảng ngày.
// Hai nguồn: (1) bài Speaking giao ở trang Giao bài (ô "Cho luyện trước trên web") — câu hỏi lấy từ file đề,
// hiện tới hạn nộp; (2) thầy tự ra đề ở mục "Đề luyện nói" trang Giao bài. HS thấy câu của thầy trước forecast.
const SPQ_SHEET = 'Đề luyện nói';
const SPQ_HEADERS = ['Mã', 'Lớp', 'Part', 'Câu hỏi', 'Từ ngày', 'Đến ngày', 'Nguồn', 'CourseWork ID', 'Tạo lúc'];
const SPQ_MAX_PER_STUDENT = 20;

function spqSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(SPQ_SHEET);
  if (!sh) {
    sh = ss.insertSheet(SPQ_SHEET);
    sh.getRange(1, 1, 1, SPQ_HEADERS.length).setValues([SPQ_HEADERS]);
    sh.setFrozenRows(1);
    styleHeader_(sh, SPQ_HEADERS.length);
  }
  return sh;
}

function spqRows_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(SPQ_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, SPQ_HEADERS.length).getValues()
    .filter(r => r[0] && String(r[3]).trim())
    .map(r => ({ id: String(r[0]), className: String(r[1]).trim(), part: String(r[2]).trim(), question: String(r[3]).trim(),
      from: r[4] instanceof Date ? r[4].getTime() : null, to: r[5] instanceof Date ? r[5].getTime() : null,
      source: String(r[6]), courseWorkId: String(r[7]) }));
}

/** Tách đề Speaking (đoạn văn file Word) thành từng câu: câu hỏi "?" và thẻ Part 2 "Describe… You should say…". */
function speakingQuestionsFromText_(text) {
  const lines = String(text || '').split('\n').map(l => l.replace(/^[\s•\-–*\d.)]+/, '').trim()).filter(Boolean);
  const out = [];
  let part = '', card = null;
  const flush = () => { if (card) { out.push({ part: 'Part 2', question: card.join('\n') }); card = null; } };
  lines.forEach(l => {
    const m = l.match(/^part\s*([123])\b/i);
    if (m) { flush(); part = 'Part ' + m[1]; const rest = l.replace(/^part\s*[123]\s*[:.\-–]?\s*/i, ''); if (rest.length < 60) return; l = rest; }
    if (/^(describe|talk about|tell me about)\b/i.test(l) && (part === 'Part 2' || !part)) { flush(); card = [l]; return; }
    if (card) {
      if (/^(you should say|and explain|explain|say)\b/i.test(l) || card.length < 6 && !/\?$/.test(l)) { card.push(l); return; }
      flush();
    }
    if (/\?$/.test(l) && l.length >= 8 && l.length <= 300) out.push({ part: part || 'Part 1', question: l });
  });
  flush();
  return out.slice(0, 40);
}

function spqAdd_(items) {
  if (!items.length) return 0;
  const sh = spqSheet_();
  const now = new Date();
  const rows = items.map((x, i) => ['Q' + now.getTime().toString(36) + i, x.className, x.part, String(x.question).slice(0, 1500),
    x.from ? new Date(x.from) : now, x.to ? new Date(x.to) : '', x.source || 'Thầy tự ra đề', x.courseWorkId || '', now]);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, SPQ_HEADERS.length).setValues(rows);
  return rows.length;
}

/** Câu thầy ra đang hiệu lực cho các lớp của HS. */
function teacherSpeakingFor_(classNames, now) {
  const set = {};
  classNames.forEach(c => { set[String(c).trim()] = true; });
  return spqRows_().filter(q => (q.className === 'Tất cả' || set[q.className]) && (!q.from || q.from <= now) && (!q.to || now <= q.to));
}

/** Trang Giao bài: danh sách đề luyện nói còn hiệu lực hoặc mới hết hạn (30 ngày). */
function portalSpeakPrompts_() {
  const now = Date.now();
  return { rows: spqRows_().filter(q => !q.to || now - q.to < 30 * 86400e3).reverse().slice(0, 200)
    .map(q => ({ id: q.id, className: q.className, part: q.part, question: q.question, from: q.from ? new Date(q.from).toISOString() : '', to: q.to ? new Date(q.to).toISOString() : '', source: q.source, active: (!q.from || q.from <= now) && (!q.to || now <= q.to) })) };
}

function portalSpeakPromptsSave_(p) {
  const className = String(p.className || '').trim();
  const part = /^Part [123]$/.test(String(p.part)) ? String(p.part) : 'Part 1';
  if (!className) throw new PortalError('bad_request', 'Chọn lớp.');
  const text = String(p.text || '').trim();
  if (!text) throw new PortalError('bad_request', 'Nhập ít nhất 1 câu hỏi.');
  const from = pParseLocal_(p.from) || new Date();
  const to = pParseLocal_(p.to) || null;
  if (to && to < from) throw new PortalError('bad_request', 'Ngày kết thúc phải sau ngày bắt đầu.');
  // Part 2: cả ô là 1 đề (đề + các ý gợi ý); Part 1/3: mỗi dòng 1 câu
  const qs = part === 'Part 2' ? [text] : text.split('\n').map(l => l.trim()).filter(Boolean);
  const n = spqAdd_(qs.slice(0, 30).map(q => ({ className, part, question: q, from: from.getTime(), to: to && to.getTime() })));
  bumpUsage_('teacherPrompts', n);
  return { added: n };
}

function portalSpeakPromptsDelete_(p) {
  const sh = SpreadsheetApp.getActive().getSheetByName(SPQ_SHEET);
  if (!sh || sh.getLastRow() < 2) return { deleted: 0 };
  const ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]));
  const i = ids.indexOf(String(p.id));
  if (i < 0) throw new PortalError('not_found', 'Không thấy câu hỏi này.');
  sh.deleteRow(i + 2);
  return { deleted: 1 };
}

// ---- Theo dõi mức dùng các tính năng mới (để đề xuất bỏ tính năng ít dùng) ----
function bumpUsage_(key, n) {
  try {
    const props = PropertiesService.getScriptProperties();
    const k = 'USAGE_' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMM');
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(3000)) return;
    try {
      const u = JSON.parse(props.getProperty(k) || '{}');
      u[key] = (u[key] || 0) + (n || 1);
      props.setProperty(k, JSON.stringify(u));
    } finally { lock.releaseLock(); }
  } catch (e) { /* không ảnh hưởng việc chính */ }
}

function usageSummary_() {
  const props = PropertiesService.getScriptProperties().getProperties();
  const months = {};
  Object.keys(props).filter(k => /^USAGE_\d{6}$/.test(k)).sort().forEach(k => {
    try { months[k.slice(6)] = JSON.parse(props[k]); } catch (e) { /* bỏ qua */ }
  });
  return { months };
}

// ---- Học sinh: chỉ dữ liệu của chính mình ----
function portalStudent_(user) {
  const email = user.email;
  const subs = subHistory_().filter(r => String(r[S['Email']]).trim().toLowerCase() === email);
  if (!subs.length) return { matched: false, email };
  const cwRows = readTable_(SH.CW, CW_HEADERS).rows;
  const cwById = {};
  cwRows.forEach(w => { cwById[String(w[C['CourseWork ID']])] = w; });
  const byCw = {}, order = [];
  subs.forEach(r => {
    const id = String(r[S['CourseWork ID']]);
    if (!byCw[id]) { byCw[id] = []; order.push(id); }
    byCw[id].push(r);
  });
  const now = Date.now();
  const assignments = order.map(id => {
    const rows = byCw[id], r0 = rows[0], w = cwById[id];
    const due = r0[S['Hạn nộp']];
    return {
      id, title: pStr_(r0[S['Bài tập']]), className: pStr_(r0[S['Lớp']]), dueAt: pIso_(due), status: pStr_(r0[S['Trạng thái']]),
      turnedInAt: pIso_(r0[S['Nộp lúc']]), link: w ? pStr_(w[C['Link']]) : '',
      overdue: due instanceof Date && due.getTime() < now && [STATUS.NOT_YET, STATUS.MISSING].indexOf(r0[S['Trạng thái']]) >= 0,
      parts: rows.map(r => {
        const sent = !!r[S['Đã gửi lúc']]; // chỉ hiện điểm/nhận xét HS đã nhận qua email
        const kind = pGradeKind_(r[S['Trạng thái chấm']], r);
        return {
          skill: pStr_(r[S['Kỹ năng']]),
          state: sent ? 'sent' : kind === 'skipped' ? 'skipped' : r[S['Nộp lúc']] ? 'grading' : 'todo',
          score: sent ? pStr_(r[S['Điểm']]) : '', band: sent ? pStr_(r[S['Band']]) : '',
          summary: sent ? pStr_(r[S['Nhận xét tóm tắt']]) : '', sentAt: pIso_(r[S['Đã gửi lúc']]),
          feedbackFile: sent && /^https:\/\/docs\.google\.com\//.test(pStr_(r[S['File nhận xét']])) ? pStr_(r[S['File nhận xét']]) : '',
          // Bài Writing đã gửi lên web: HS mở bài (và bài chữa khi có điểm) ngay trên web, cùng tài khoản
          essayId: (String(r[S['File nhận xét']] || '').match(/#\/admin\/score\/([\w-]+)/) || [])[1] || '',
        };
      }),
    };
  }).sort((a, b) => (b.dueAt || '').localeCompare(a.dueAt || ''));

  // Band trung bình theo kỹ năng (chỉ bài đã gửi kết quả)
  const bands = { Reading: [], Listening: [], Writing: [], Speaking: [] };
  assignments.forEach(a => a.parts.forEach(pt => {
    const k = Object.keys(bands).filter(x => pt.skill.indexOf(x) === 0)[0];
    if (k && pt.band !== '' && !isNaN(Number(pt.band))) bands[k].push(Number(pt.band));
  }));
  const avg = {};
  Object.keys(bands).forEach(k => { avg[k] = bands[k].length ? Math.round(bands[k].reduce((s, x) => s + x, 0) / bands[k].length * 10) / 10 : null; });
  const past = assignments.filter(a => a.dueAt && Date.parse(a.dueAt) < now);
  const done = past.filter(a => a.turnedInAt).length;

  // Phạt tháng này (theo tên của em trong file phạt)
  const penalty = [];
  const mapRows = readTable_(SH.PENMAP, PENMAP_HEADERS).rows;
  const classNames = {};
  subs.forEach(r => { classNames[String(r[S['Course ID']])] = String(r[S['Lớp']]); });
  pCourses_().filter(c => classNames[c.id] && c.penaltyLink).forEach(course => {
    const m = mapRows.filter(r => String(r[0]) === course.name && String(r[1]).toLowerCase() === email)[0];
    const name = m ? String(m[3] || '').trim() : '';
    if (!name || name === '(bỏ qua)') return;
    try {
      const book = pPenaltyBook_(course);
      const tab = pPenaltyTab_(book, new Date().getMonth() + 1);
      if (!tab) return;
      const data = pPenaltyRows_(tab);
      const me = data.rows.filter(r => r.name === name)[0];
      if (!me) return;
      penalty.push({
        className: course.name, tab: tab.name, fine: me.fine, weeks: me.weeks,
        items: data.columns.map((c, i) => ({ session: c.session, week: c.week, skill: c.skill, value: me.values[i] })).filter(x => x.value),
      });
    } catch (e) { /* file phạt lỗi: bỏ qua phần phạt */ }
  });

  return {
    matched: true, email, name: pStr_(subs[0][S['Học sinh']]),
    streak: streakFromRows_(subs, now), progress: progressFromRows_(subs, now),
    classes: Object.keys(classNames).map(id => classNames[id]),
    stats: { assignments: assignments.length, pastDue: past.length, submitted: done, pending: assignments.filter(a => !a.turnedInAt && !a.overdue).length, overdue: assignments.filter(a => a.overdue).length, bands: avg },
    assignments: assignments.slice(0, 60), penalty,
  };
}
