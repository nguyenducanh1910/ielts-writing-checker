# Sổ tay phát triển (đọc trước khi sửa)

Người dùng là **Thầy Đức Anh** (`nguyenducanh1910202@gmail.com`), giáo viên IELTS (2–5 lớp), chủ hệ thống. Claude là
co-developer. Xưng "em", gọi "thầy", trả lời bằng tiếng Việt, giải thích bằng lời thường, không dùng thuật ngữ kỹ
thuật khi không cần. Với việc gấp (lỗi đang chặn giao bài, bài bị tồn), thầy thường chọn "đưa lên ngay" dù đang giờ
cao điểm: hỏi một câu ngắn kèm lựa chọn, đừng tự quyết.

Nguồn gốc: web Writing là bản sao đổi thương hiệu của IELTS Writing Scoring by Harper (xem `DECISIONS.md`). Hệ thống
Lớp học do Claude viết đầu tháng 11/2026 theo yêu cầu của thầy: theo dõi nộp bài, chấm Reading/Listening, chấm
Writing/Speaking bằng AI, nhắc học sinh; học sinh nộp file ghi âm, ảnh/PDF, Google Docs, Google Forms; chạy bằng
Google Apps Script. Kết quả không ghi ngược vào Classroom được (Google chỉ cho script sửa điểm bài do script tạo),
nên lưu ở Sheet và gửi email. Đến 02/12/2026, các phiên trước không có quyền đẩy thẳng lên GitHub nên tải từng thư
mục qua trang GitHub (vì vậy lịch sử commit chia theo thư mục); từ 02/12 Claude đẩy trực tiếp được.

Tài liệu chi tiết: `README.md` (cài đặt, cấu trúc), `DECISIONS.md` (lý do của từng lựa chọn),
`classroom/HUONG_DAN.md` (hướng dẫn cho giáo viên, nhật ký cập nhật), `docs/TRIEN_KHAI_TU_DONG.md` (triển khai
tự động), `SPEC.md` (đặc tả gốc).

## Hai hệ thống, một trang web

| Phần                                                         | Mã                  | Dữ liệu                                                                                                                          |
| ------------------------------------------------------------ | ------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Trang web (GitHub Pages)                                     | `src/`, `shared/`   | `nguyenducanh1910.github.io/ielts-writing-checker` (admin: `#/admin`, Lớp học: `#/lop`)                                          |
| Web Writing (Apps Script, TypeScript, đóng gói bằng esbuild) | `apps-script/`      | Sheet "IELTS Writing Checker Data" (`11pvehTCuSS2IoEIvolifJxglknrjopeN8G8htp2O30Q`), project Apps Script "IELTS Writing Checker" |
| Lớp học (Apps Script gắn với Sheet, một file)                | `classroom/Code.gs` | Sheet "IELTS Classroom Checker" (`1qMS9IhF95hS8KeV2BXEnA2vVpai46RH-E7pnF-Kbw8k`)                                                 |

Web Writing: học sinh nộp bài, Gemini chấm nháp, thầy duyệt; bài không duyệt tự gửi sau `auto_send_hours` (12h).
Lớp học: đồng bộ Google Classroom, chấm Reading/Listening theo Google Form, đẩy Writing sang web Writing, Gemini
chấm Speaking, nhắc nộp, file phạt, báo cáo sáng, email ôn tập Chủ nhật, sao lưu hằng tuần.

## Quy tắc triển khai

- **Đẩy lên `main` là chạy thật.** `deploy.yml` (lint, test, build, GitHub Pages) chạy với mọi push;
  `deploy-gas.yml` chạy khi `apps-script/**` hoặc `classroom/**` đổi và đẩy lên Apps Script bằng clasp
  (secret `CLASPRC_JSON`).
- **Không đẩy trong khung 17h–23h (giờ Việt Nam)**, giờ học sinh nộp bài nhiều nhất, trừ khi thầy bảo đẩy ngay.
- **Trước khi đẩy:** `npm run lint`, `npm test`, `npm run build`; sửa giao diện thì chạy thêm `npm run e2e` (nếu
  Playwright báo thiếu trình duyệt mà không tải được, trỏ `/opt/pw-browsers/chromium_headless_shell-<bản cần>` sang bản
  đã có sẵn).
- **Sửa `classroom/Code.gs`:** tăng `CLASSROOM_VERSION` ở đầu file **và** trong `src/versions.ts` cho giống nhau
  (có test kiểm tra). Dạng `YYYY-MM-DD.N`; commit ghi cùng mã phiên bản.
- **Sau khi đẩy:** xem GitHub Actions xanh, chờ lượt chạy kế tiếp rồi kiểm tra sheet _Nhật ký_ (hoặc lịch sử chạy
  Apps Script) thấy lượt đó hoàn thành, rồi mới báo thầy.
- **Sửa phần xử lý file** (ghi âm, video, ảnh): thử với file kích thước thật (vài chục MB), không chỉ file nhỏ.
- Hỏi thầy trước khi làm thay đổi lớn; nêu lựa chọn và đề xuất của mình.

## Lịch chạy của Lớp học (`classroom/Code.gs`)

- Chấm bài: `GRADE_SLOTS = ['12:30', '16:40', '18:15', '22:15']` + lượt 2h sáng (chọn theo giờ học 13h30–16h30,
  14h–16h, 18h–20h, 20h–22h và hạn nộp 18h).
- Cập nhật nhanh mỗi 15 phút (6h–24h) và lượt mỗi giờ: lấy bài nộp, gửi Writing lên web, gửi nhận xét đã duyệt.
- 7h: báo cáo cho thầy; 19h: nhắc học sinh chưa nộp; Chủ nhật 7h: email ôn tập; sao lưu mỗi tuần (giữ 8 bản).
- Lượt kiểm tra "hệ thống dừng chạy" mỗi giờ: quá 2 giờ không có lượt chạy tự động nào xong thì gửi email cảnh báo.
- Giới hạn của Google: khoảng 90 phút chạy tự động mỗi ngày, khoảng 100 email mỗi ngày. Giờ cao điểm trong mã:
  `PEAK_FROM_HOUR = 17, PEAK_TO_HOUR = 23`.

Thiết lập chỉnh được: sheet _Cấu hình_ (Lớp học) và tab _Settings_ / trang Chấm tự động (web Writing).

## Theo dõi và tìm lỗi

- Sheet _Nhật ký_ (Lớp học): mỗi lượt chạy ghi một dòng; "Lượt chạy bị dừng" nghĩa là lượt trước chết giữa chừng.
- Trang Tổng quan (`#/lop`): việc cần làm, khung Hệ thống, Tình trạng AI, hoạt động gần đây.
- Chân trang (khi giáo viên đăng nhập) ghi phiên bản; khung đỏ nếu web app chạy bản cũ.

## Sự cố đã gặp (để không lặp lại)

- **17/11–30/11:** hàng chờ Gemini kẹt vì một trigger hẹn giờ hỏng nằm lại; khoảng 40 bài không được chấm. Đã sửa
  (30/11, cùng `2026-11-30.1`): trigger quá 10 phút thì thay, lượt mỗi giờ làm lớp dự phòng, cảnh báo khi chờ quá 3 giờ.
- **30/11 20h – 01/12:** mọi lượt chấm của Lớp học chết vì hết bộ nhớ khi đọc file ghi âm/video lớn. Đã sửa
  (`2026-12-01.1`): file trên 7 MB gửi thẳng cho Gemini, file làm dừng 2 lần thì bỏ qua và ghi "cần chấm tay".
- **03/12 2h sáng:** lượt 2h (chấm + đồng bộ đầy đủ + file phạt) bị Google dừng ở 6 phút, tại bước file phạt; đêm
  trước đã mất 351s. Sửa (`2026-12-03.3`): quá `RUN_BUDGET_RL_MS` / `RUN_BUDGET_PENALTY_MS` thì để việc phụ sang
  lượt sau (`DEFERRED_STEPS`), lượt đêm 3h–5h làm bù.
- **09/12:** lượt nhanh 17h56 và lượt chấm 22h15 bị Google dừng ở 6 phút (22h15: Speaking chấm phiếu chi tiết lâu);
  lượt 20h06 chết vì Classroom "service is currently unavailable" không khớp `TRANSIENT_RE_`. Sửa `2026-12-09.9`,
  `2026-12-10.1`. Xem lịch sử chạy thật ở Apps Script → Thực thi (Nhật ký có thể ghi xong rồi lượt mới bị dừng).
- **16/12 2h sáng:** lượt đầy đủ 2h bị Google dừng ở bước hội đồng chấm Speaking (Whisper + AI chữ sau khi Gemini đã
  chấm). Sửa `2026-12-16.2`: `COUNCIL_MIN_LEFT_MS` 150s, `COUNCIL_JUDGE_MIN_LEFT_MS` 75s trước AI chữ, file ghi âm
  > ~4,5 MB bỏ hội đồng, `COUNCIL_TRY_<submission>`: bài làm lượt chạy chết ở bước hội đồng thì lần sau chỉ Gemini chấm.
- **24/12 2h06 – 14h49:** 1 bài Speaking (Ly Nguyễn, K230 L32 LS, 20 file, ghi âm phải tải lên Gemini) làm chết lượt 2h06,
  12h30, 13h06; mỗi lượt sau lại chấm nó đầu tiên → cảnh báo "hệ thống dừng". Sửa `2026-12-24.1`: `RUN_ROW_ID_` ghi bài AI
  đang chấm vào `RUN_ACTIVE_`, lượt bị dừng → `ROW_KILL_<submission>` +1; đủ `ROW_KILL_MAX_` (2) lần → "Cần kiểm tra tay",
  bỏ qua; "Chấm lại" (`portalRegrade_`) xoá bộ đếm. `2026-12-24.2`: Speaking ≥ `HEAVY_FILES_` (8) file chỉ bắt đầu chấm khi còn ≥ 5 phút
  (`HEAVY_MIN_LEFT_MS_`); không đủ thì "Chờ: … chấm ở lượt riêng" + `scheduleAiRetry_(1)` (aiRetryJob không đồng bộ, chấm ngay).
  `2026-12-24.3` (thầy chọn): Speaking nhiều file không gửi ghi âm cho Gemini nữa — `whisperFileTranscript_` chép lời từng
  file (đọc từng file, `whisperBlob_`), AI chấm từ bản chép lời (`fromTranscript`, P ước lượng).
  `2026-12-24.4` (thầy duyệt 24/12): lượt chấm AI riêng `aiWorkerJob` mỗi `AI_WORKER_MINUTES` (10) phút 6h–24h
  (`gradeAll_({ aiOnly })`, không đồng bộ/R-L; `AI_PENDING` do `countPendingAi_` đặt cuối mỗi `gradeAll_`, = 0 thì thoát
  ngay; lượt không chấm được bài nào → `AI_WORKER_REST_UNTIL` nghỉ 30 phút, có bài mới thì xoá); Gemini quá tải: Speaking
  chờ Gemini tới `GEMINI_WAIT_MS_` (2 giờ từ lúc nộp) rồi mới chấm từ bản chép lời; hướng dẫn giao bài Speaking "mỗi Part
  1 file"; HS nộp ≥ 8 file → email nhắc `tooManyFiles` (vẫn chấm); "Chọn N bài AI chấm chắc tay" (`markConfident_`: hoặc
  hội đồng AI thống nhất khi chưa đủ bài cũ; bài có cờ không bao giờ được chọn).
  `2026-12-24.5`: ghi âm > 45MB (Minh Đức Tran, 59MB) tải lên Gemini từng phần 16 MiB (`uploadGeminiFileChunked_`: Drive
  `alt=media` + `Range`, giữ Blob; tối đa `GEMINI_CHUNKED_MAX_` 400MB); bài "quá lớn" tự xếp chấm lại khi đổi bản (`recheckWritingSkips_`).
  `2026-12-24.6`: lượt aiWorker 22:32 và 22:42 bị ngắt khi chấm Speaking Nhi Trần (file 3MB; Gemini gọi nhiều lần/chậm):
  `callGemini_` không bắt đầu lần gọi mới khi `runLeftMs_()` < `GEMINI_CALL_MIN_LEFT_MS_` (100s) → `TransientError` (bài
  sang lượt sau); `recheckWritingSkips_` xếp chấm lại bài "Cần kiểm tra tay: lượt chạy bị dừng" và xoá `ROW_KILL_`.
  `2026-12-24.7`: lượt 23:02 vẫn bị ngắt (Phong Chu) → chặn cả Whisper (`whisperBlob_`) và AI dự phòng (`callBackupAi_`,
  cuối `callGemini_`) khi còn < `AI_CALL_MIN_LEFT_MS_` (75s); Gemini cần ≥ 130s; `whisperFileTranscript_` nhớ bản chép
  lời từng file 6 giờ (`wft_<id>_<sửa lúc>`), hết giờ thì `TransientError` và chép tiếp ở lượt sau.
  `2026-12-25.1`: Phương (12 file) "Không chép lời được [lần 1/3]" sau khi bài Ly 20 file dùng hạn mức Whisper: Groq 429
  → `WHISPER_LIMITED_`, `whisperFileTranscript_` ném `TransientError` (chờ lượt sau, không tính lần lỗi).
- **26/12 (`2026-12-26.1`, sau K230 Final):** web Writing `runAiJobs` tối đa `JOBS_PER_RUN` (3) bài/lượt, gặp cảnh báo "giới
  hạn số lượt" thì dừng (25/12: 21/49 bài rơi xuống model phụ); hội đồng Speaking gắn cờ khi lệch ≥ `COUNCIL_FLAG_GAP` (1,5)
  (`maxGap`), lệch ít vẫn lấy mức giữa; chấm mù `blindWeek_` (`BLIND_<tuần>`, 3 bài Speaking chờ duyệt, `v.blind` giấu band
  ở trang Bài nộp, `blind.save` → sheet "Chấm mù", `blindAccuracy_` → `ai.accuracy.blind`); Luyện thêm ẩn phòng nói + chép chính
  tả (`practiceSpeak`/`practiceDictation`, mặc định tắt), email Chủ nhật có nút tới Luyện thêm; báo cáo sáng `incompleteOld`
  (nộp thiếu ≥ `INCOMPLETE_REPORT_DAYS` 3 ngày); tải zip: Bài nộp `downloadAllButton` (PDF qua `submissions.download`, 3 lượt
  song song, chạy trong trình duyệt), Read all `feedbackZipButton` (Word, `src/pages/admin/bulkFeedback.ts`).
- **27/12 (`2026-12-27.1`):** Listening "Audio nghe 1 lần" (cột Giao bài `Audio nghe 1 lần`, `p.listenOnce`): `planListenOnce_` bỏ
  audio khỏi `plan.attach` → `plan.listenAudio`; `createAssignment_` thêm link `#/lop-cua-em/nghe/<token>` (`data.listenOnce`
  = {token, audio, form}); HS: `me.listen.get` (mở khoá khi Form có câu trả lời mang email HS, `listenSubmitted_`),
  `me.listen.chunk` (Drive `alt=media` + Range, `LISTEN_CHUNK_` 4 MB, chặn khi đã nghe xong mà chưa nộp),
  `me.listen.progress` (Script Property `LSN_<token>_<hash email>`, chỉ tiến; `listenPrune_` xoá sau 45 ngày);
  trang `src/pages/classroom/listen.ts` (thi thật: không controls, chặn tua lùi, lưu vị trí 8s/lần + localStorage).
- **27/12 (`2026-12-27.2`):** trang Học sinh (`teacherProgressPage`): `student.list` trả `classes` (đang theo dõi theo
  `pCourses_`, lớp cũ `active: false`) + mỗi HS × lớp 1 dòng (done/total/incomplete/missing/lastBand), bỏ email của thầy
  (`Session` + `reportEmail`), tên qua `displayStudentName_`; giao diện chọn lớp → bảng → `?lop=&email=`, ô tìm không dấu.
- **28/12 (`2026-12-28.1`):** `student.progress` (chỉ thầy) trả `history` = Classroom + lưu trữ (`historyItem_`) + bài Writing chỉ
  có trên web (`webHistory_` → `portal.student.essays`, action mới phải thêm vào `apps-script/src/authorize.ts`); lỗi web →
  `webError` hiện trên trang; `blindHidden_` giấu band bài chờ chấm mù; giao diện `src/pages/classroom/history.ts`.
  `2026-12-28.2`: điểm "7/8" bị Sheet đổi thành ngày (~50 ô L19–L26): `fixScoreDate_` khi đọc, `healScoreColumn_` ghi lại
  và đặt cột Điểm dạng chữ (chạy 1 lần mỗi bản mới, trong `recheckWritingSkips_`).
  `2026-12-28.3`: bản .2 đổi định dạng trước khi đọc nên ô ngày thành chữ "07/08/2026"; đọc trước, nhận cả dạng chữ
  (`scoreFromDate_`). HS có 2 tài khoản: Cấu hình "Gộp tài khoản HS" / "Ẩn tài khoản thử" (`accountAliases_`,
  `mergeAccountRows_`), chỉ áp dụng trang Học sinh của thầy; email để trong sheet, KHÔNG ghi vào mã (repo có thể công khai).
- **28/12 (`2026-12-28.4`, thầy duyệt):** Writing "Viết câu" cho lớp 3.5–4.5: `WRITING_PARTS` có `sent_trend`/`sent_compare`/`sent_mixed`
  (Task 1), `sent_join` (Task 2), cờ `sentences`; đề đánh số, HS viết dưới từng yêu cầu (không cần dòng "TASK n – Answer"):
  `sentenceTask_` đọc yêu cầu từ `readDocx_().lines` (giữ đoạn trống + danh sách tự đánh số), lưu `writing.sentences[n]` = {items, keys};
  `sentenceAnswers_` so file HS với đề; `gradeSentences_`: AI trả 5 đúng/sai mỗi câu, mã cộng 0,2/phần, thiếu câu → `AiEmptyError`.
- **31/12 (`2026-12-31.1`, thầy chọn "bỏ hẳn" theo số liệu dùng tháng 12):** gỡ phòng luyện nói (`me.speak`), chép chính tả (`me.dictation.*`),
  đề luyện nói (`speakprompts.*`, `spq*`), thẻ Vinh danh (`weeklyHonours_`), nút Đúng/Không đúng ở Mức nghi ngờ (`SuspicionVerdicts`);
  các mô tả cũ của chúng ở "Đã làm gần đây" không còn đúng. Giữ `usage.summary`, thẻ từ vựng, hội đồng Speaking, Luyện thêm (làm lại câu sai).
  Web Writing: `sendForm` (autoSend.ts) quên truyền `upgrade` nên 169 bài tự gửi 10–31/12 không có Bài nâng cấp; đã sửa, bài cũ giữ nguyên.
  `2026-12-31.2`: chấm mù có "Bỏ qua" (`blind.save` `skip`, `st.done[id]='skip'`), band 0 không tính vào `blindAccuracy_`; `rlAfterDeadline_`
  xếp phần có thay đổi trước, phần chỉ xem lại sau, giới hạn `RL_STEP_NEW_MS` 150s / `RL_STEP_SAME_MS` 45s mỗi lượt, bài quá hạn > 7 ngày xem lại 24h/lần.
- Bài học: lỗi chết giữa chừng không để lại dòng nhật ký, nên phải có cảnh báo "lâu không chạy xong"
  (`2026-12-01.3`).

## Đã làm gần đây

`2026-11-28.2` loại bài gộp: Reading + Writing (RW), Listening + Speaking (LS), Listening + Writing (LW), Reading +
Speaking (RS), Reading + Listening (RL), Writing + Speaking (WS); tên file trong thư mục phải có chữ Reading /
Listening / Writing / Speaking (ghi âm mẫu của bài RS phải có chữ Speaking) · `2026-11-28.3` Task 1 dạng bảng Word
(tạo ảnh bảng, đưa số liệu vào đề) · `2026-11-28.4` đề luyện Introduction/Overview · Giao full test Task 1 + Task 2 (2 bài liên kết, email gộp, band
tổng) · Tải form nhận xét Word/PDF ở màn xem trước · Tự gửi Writing sau 12h (trước là 24h) · Gemini chấm bài cũ
trước · `2026-12-01.3` theo dõi lượt chạy + chấm theo khung giờ · `2026-12-03.1` ô "Writing chờ duyệt" (bài luyện từng phần)
tách khỏi "Speaking chờ duyệt", lọc theo kỹ năng ở trang Bài nộp · `2026-12-03.2` nhận dòng mốc "WRITING TASK n –
Answer", bỏ dòng "Number of words" khỏi bài làm · `2026-12-03.4` nút "Chấm ngay" ở trang Bài nộp (`sync.now` với
`courseWorkId` chỉ chấm 1 bài tập) · `2026-12-03.5` Writing: trạng thái AI (`portal.essays.status` trả `ai`),
`retryFailedAiJobs` (20 phút, tối đa 3 lần; `portal.ai.retry` từ nút Chấm ngay), AI dự phòng `BACKUP_AIS` trong
`shared/aiScoring.ts` (Groq → Cohere → OpenRouter → Cerebras, API chuẩn OpenAI, khoá ở Script Properties nhập từ Cài đặt) ·
`2026-12-03.6` Lớp học: `callBackupAi_` = Groq → Cohere → OpenRouter (`OPENAI_COMPAT_AIS_`;
khoá nhập ở menu "4. Khoá AI dự phòng") · `2026-12-03.7` gỡ Mistral ở cả hai hệ thống (gói Free không còn API miễn phí);
`2026-12-04.1` gỡ GitHub Models ở cả hai hệ thống: gọi từ Apps Script luôn nhận
200 `text/plain` "OK" không có header của GitHub (bị chặn trước khi tới GitHub; không phải lỗi token, không phải
chuyển hướng), địa chỉ cũ `models.inference.ai.azure.com` đã mất DNS. `2026-12-06.1` đề luyện từng phần có ô viết
đặt tên theo phần ("WRITING TASK 1 – Introduction" / "– Overview") được nhận như dòng mốc; dòng "Write the X only" trong đề
tự đặt bài luyện từng phần. · Tổng quan (`#/lop`) hiện cả bài tập hẹn giờ của web Writing (`admin.assignments.list`,
thẻ "Web Writing" trong Sắp đến hạn / Vừa hết hạn, link `#/admin/assignments/:id`). · `2026-12-08.1` trang viết bài chỉ có tiêu đề "WRITING TASK n" lặp lại (không có
"– Answer") được nhận làm dòng mốc nếu tiêu đề trước có đề bài ("You should spend…"). · `2026-12-09.1` (1) kết quả R/L: phần nào bài
nộp không đổi (`rlFingerprint_`, lưu `rlCheck` trong Dữ liệu bài) thì không mở lại Form, xem lại sau `RL_RECHECK_MS` (6h);
(2) web Writing: số "lỗi" AI chỉ tính bài còn chờ chấm (33 lỗi cũ đều là bài đã gửi điểm); (3) `withRetry_` thử lại lỗi tạm
thời của Classroom trong `listAll_`; (7) thẻ Web Writing ở Tổng quan ghi tên lớp (`classes` trong `admin.assignments.list`);
(8) Groq đọc ảnh bằng `qwen/qwen3.8-27b` (`visionModel` / `GROQ_VISION_MODEL_`, ≤3 ảnh, ≤4 MB), bài có ảnh thử AI đọc ảnh trước. · `2026-12-09.2` file nhận xét Speaking: bỏ "Số từ", cột lỗi "Câu nói", mục "Bài nói (bản chép lời)";
prompt dặn AI chỉ trích câu thật sự có lỗi làm ví dụ. · `2026-12-09.3` phiếu Speaking chi tiết (mẫu v4 thầy duyệt, cách 1): AI chấm 10 tiêu
chí thành phần (`SPEAKING_SUB_GUIDE_`, `SPK_SUBS_`), điểm tiêu chí = trung bình thành phần làm tròn xuống 0.5 (`applySubBands_`); từng câu:
band + 4 tiêu chí + `script` chữa trực tiếp `[[sai=>đúng|G: …]]` (`parseMarkedScript_`); dữ liệu lưu file JSON (`saveSpeakingData_`,
Script Property `SPKD_<submission>`); lúc gửi `speakingMail_` dựng phiếu PDF từ HTML (`speakingReportHtml_` → `getAs(PDF)`) + email
`speakingEmailHtml_` theo band thầy duyệt; Google Doc là bản gọn để duyệt (`writeSpeakingReviewDoc_`). Kết quả AI dạng cũ → email/Doc cũ.
`xemThuPhieuSpeaking()` dựng phiếu mẫu để xem bản PDF thật của Google. `2026-12-09.4–.5`: bộ chuyển PDF của Google bỏ mọi màu nền (kể cả `bgcolor`) nhưng giữ viền, nên trong PDF (`SR_PDF_`, `srPdfFix_`) điểm là chữ màu, thanh điểm vẽ bằng viền, chữ trắng đổi màu đậm. `2026-12-09.6` nút "Tải phiếu nhận xét" PDF / Word ở trang Bài nộp (`submissions.download` → `portalFeedbackDownload_`; PDF Speaking chi tiết = phiếu thiết kế, còn lại = Doc xuất PDF; Word = Doc xuất qua Drive API; tên file không dấu vì Chrome bỏ tên có dấu khi tải blob); nhận xét tóm tắt thầy sửa thay `d.summary` trong phiếu. `2026-12-09.7` link file nhận xét có thể dạng `open?id=` (không chỉ `/d/`): dùng `feedbackDocId_` (sửa luôn ô "Xem bản nháp"). `2026-12-09.8` (5) độ lệch AI: `aiAccuracy_` từ sheet "Mẫu Speaking" (bias = AI − thầy, 60 ngày; bỏ bài tự duyệt: cột `Tự duyệt`, `AUTO_APPROVED_IDS`, `unmarkAutoApproved_`) → `ai.accuracy` ở Tổng quan, Writing lấy `admin.calibration` của web (nguồn Gemini); (6) báo HS bài thiếu phần: `queueNotice_` / `sendNotices_` / `noticeEmail_` thay `notifyResubmit_` (kinds empty, external, noFile, missingTask, noAudio, noForm sau 30 phút, notTurnedIn), Script Property `NOTICE_<submission>` = {at: Nộp lúc, kinds}, dừng khi quota email < 30; cấu hình "Báo HS ngay khi bài thiếu phần". `2026-12-09.9` chỉ bắt đầu chấm 1 bài AI khi lượt chạy còn ≥ 2,5 phút (`AI_START_LIMIT_MS` = 3,5 phút, `noTimeForAi_`); lượt 22h15 ngày 09/12 mất 355s/360s do Speaking chấm phiếu chi tiết lâu hơn. `2026-12-10.1` mức 2,5 phút áp dụng cả cho chuyển Writing lên web; `trackRun_` bắt lỗi → Nhật ký "Lượt chạy lỗi" (`runErrorText_`); bước đang làm (`setRunStep_`) ghi từng bài AI/Writing; `TRANSIENT_RE_` nhận "service is currently unavailable" (lượt 20h06 ngày 09/12 chết vì Classroom báo lỗi này mà không được thử lại). `2026-12-10.2` `assignDescription_` viết lại thành từng bước bấm (tên nút tiếng Việt + tiếng Anh; Writing: Mở bằng Google Tài liệu, kiểm tra nhãn .DOCX; Speaking: Thêm hoặc tạo → Tệp; mục NỘP BÀI bắt buộc); chỉ áp dụng bài giao mới. `2026-12-10.3` tám tính năng thầy duyệt 10/12: (2) bài nâng cấp Writing (`shared/upgrade.ts`; AI trả `upgrades`/`upgraded_band`, lưu `_upgrade` trong `Scores.feedback_json`; trang chấm sửa/bỏ gợi ý; email kết quả, trang bài làm, Word/PDF; chỉ màu chữ); (8) mức nghi ngờ (`shared/suspicion.ts`, `handlers/suspicion.ts`, AI trả `ai_likelihood`, tab `SuspicionVerdicts` tự tạo, `admin.suspicion.verdict`); (1) hội đồng chấm Speaking (`speakingCouncil_`: `whisperTimed_` verbose_json + `fluencyMetrics_`/`metricFcBand_`, `councilTextJudge_` qua `callBackupAi_`, lệch > 0,5 → `councilMid_`; cột "Hội đồng" ở Mẫu Speaking, `councilAccuracy_` → `ai.accuracy.judges`); (7) `streakFromRows_`/`progressFromRows_`/`weeklyHonours_` (thẻ Vinh danh ở Tổng quan, thầy tự dán lên Bảng tin — không thêm quyền Classroom); (5) `weeklyVocab_` (web `portal.vocab` + lỗi V Speaking) trong email Chủ nhật; (3)(4)(1b)(6) trang `#/lop-cua-em/luyen-them` (`me.practice`, `me.speak` 5 lượt/ngày, `me.dictation.*`), `postWeeklyPractice_` thứ Hai giao 1 bài/lớp (bị `isPracticeWork_` loại khỏi đồng bộ; chủ đề lấy theo bài tuần trước). Trang học sinh `#/lop-cua-em` đã có từ trước (bài tập, band, phạt), thêm chuỗi và tiến bộ. `2026-12-10.4` đề luyện nói của thầy: sheet "Đề luyện nói" (`spqAdd_`, `teacherSpeakingFor_`; `2026-12-11.1`: HS thấy đủ câu thầy ra, tối đa 20, xếp theo Part, cộng 3 câu forecast — thầy chọn), giao bài Speaking có `speakPractice` → `speakingQuestionsFromText_` hiện tới hạn nộp; mục "Đề luyện nói" ở Giao bài (`speakprompts.list/save/delete`); đếm mức dùng `bumpUsage_` → Script Property `USAGE_yyyyMM`, `usage.summary` (thầy muốn Claude theo dõi rồi đề xuất bỏ tính năng ít dùng). `2026-12-11.2` "Bỏ qua: HS chưa viết…" → kind `incomplete` ("HS nộp thiếu", không vào "Cần kiểm tra tay"); `recheckIncompleteFiles_` chấm lại khi file sửa sau "Chấm lúc" (hạn ≤ 14 ngày); `recheckWritingSkips_` không xếp lại các bài này mỗi bản mới nữa. `2026-12-15.1` `expandVariants_`: `splitTop_` (| ngoài ngoặc), `expandOptional_` (mọi phần trong ngoặc tuỳ chọn, | trong ngoặc là lựa chọn), bỏ ghi chú `ANSWER_NOTE_RE_` ("– sai: …"); `normTime_` 7:45 = 7.45. Thầy chọn không chấm lại bài đã gửi (chỉ áp dụng bài mới). `2026-12-16.1` đề "Choose ONE of the topics": `splitTopicChoices_`, `topicChoiceFromParas_` (dòng "Topic chosen"), `pickChosenTopic_` (số HS ghi → so từ khoá → dặn AI tự xác định) trong `sendToWritingSite_`: web chỉ nhận đề HS chọn, dạng bài theo đề đó. · 17/12 web Writing (sự cố K232 Final: bài thầy tải lên bị gắn nhầm đề Task 2 / nhầm tên HS / nhập 2 lần, AI chấm "lạc đề"): `shared/topicCheck.ts` + `apps-script/src/essayChecks.ts` — cảnh báo `wrong_prompt` (bài thầy tải hợp đề khác dùng trong ±3 ngày rõ hơn), `same_as_other`, `duplicate`, `ai_off_topic`; hiện ở hàng chờ và trang chấm; bài có cảnh báo hoặc bị giữ (`auto_send_hold:<essayId>` ở Settings, nút "Không tự gửi", ô khi tải bài, `admin.essays.autoSendHold`) không tự gửi; tải bài có đề "Topic 1/Topic 2" tự giữ đề HS chọn (`pickTopic`). `2026-12-17.1` Speaking: AI dự phòng (chấm từ bản chép lời khi Gemini quá tải) trả tiêu chí dạng chữ → mất band (bài Vương bị tự duyệt + gửi khi thiếu band): `applySubBands_` đổi chữ thành `{comment}`, kết quả không có band → `AiEmptyError` (chấm lại), `repairSpeakingData_` khi đọc dữ liệu cũ, `autoApproveOverdue_` bỏ bài thiếu band. `2026-12-17.2` Speaking khi Gemini quá tải/hết hạn mức: `whisperTranscript_` (Groq Whisper từng file) → AI dự phòng chấm từ bản chép lời (P ước lượng, ghi chú trong nhận xét); file lớn đã tải lên Gemini (file_data) vẫn phải chờ. `2026-12-18.1` Giao bài: thư mục có nhiều file mang chữ Writing/viết (đề + "Chữa bài Writing L30", "Hướng dẫn viết bài"): `pickWritingDoc_` chọn file có dòng "TASK n – Answer" (ưu tiên tên không phải chữa/mẫu/hướng dẫn, có đề bài) làm bản mỗi HS 1 bản, file còn lại đính kèm để xem; lỗi nêu tên mọi file đã đọc. `2026-12-21.1` Listening: `parseRLExam_` nhận dòng "PART n … Questions a–b" (phần không chia nhóm nhỏ, VD notes 21–30) và "Question 40" (1 câu); `parseExplanations_` bảng giải thích có ô trống (câu 18 dùng chung với 17) không làm lệch hàng: gặp số câu kế tiếp sau cột đáp án thì hết hàng, Dễ/TB/Khó vào cột mức độ.

## Việc còn mở

- Ngân hàng đề R/L tự soạn (phiên R&D) để bài Luyện thêm có câu mới cùng dạng, không chỉ làm lại câu sai.
- Đồng hồ 60 phút chung cho bài full test (hiện mỗi task một đồng hồ).
- Đề xuất 02/12, chờ thầy chọn: tóm tắt lỗi chung của lớp trước giờ học.
