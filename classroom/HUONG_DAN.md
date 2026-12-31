# IELTS Classroom Checker: Hướng dẫn sử dụng

Hệ thống chạy trong tài khoản Google của thầy/cô (Google Sheets + Apps Script). Writing được chấm trên web IELTS Writing Checker của thầy/cô; chỉ Speaking (và chép bài viết tay, nếu có) dùng Gemini API.

## Quy trình mỗi tuần

```
Thầy/cô                                  Hệ thống (tự động)
───────                                  ──────────────────
1. Bỏ đề vào 1 thư mục Drive       ──►  Đọc đề Word, Teacher's Book, file nghe
2. Điền 1 dòng sheet "Giao bài"    ──►  Tạo Google Form điền đáp án, lưu đáp án,
   + bấm menu "Giao bài"                 đăng bài lên Classroom (đề PDF, file Writing riêng cho từng HS)
                                         Mỗi giờ: lấy bài nộp, chấm Reading/Listening,
                                         gửi Writing lên web, Gemini chấm Speaking
3. Chấm Writing trên web như cũ    ──►  Điểm Writing tự về Sheet, web tự gửi email
4. (Không cần làm gì)              ──►  Hết hạn nộp: tự gửi mỗi HS kết quả R/L + giải thích câu sai,
                                         tự phân tích câu hỏi của cả lớp và gửi tóm tắt cho thầy/cô
5. Duyệt Speaking (tick ô)         ──►  Gửi email nhận xét Speaking cho HS
                                         19h: nhắc HS chưa nộp · 7h: báo cáo cho thầy/cô
```

---

## 1. Chuẩn bị thư mục bài

Mỗi bài tập là **1 thư mục trên Google Drive**, ví dụ `K230 / L19 RW`. Tên file phải có chữ **Reading / Listening / Writing / Speaking** để hệ thống biết file thuộc kỹ năng nào.

**Ví dụ buổi Reading + Writing (thư mục `L19 RW`):**

| File | Vai trò | Có đăng cho HS? |
|---|---|---|
| `Đề Reading 4.5-5.5.pdf` | Đề cho HS xem (khuyên dùng PDF) | Có |
| `Đề Reading 4.5-5.5.docx` | Để hệ thống đọc số câu và dạng câu | Chỉ khi không có bản PDF |
| `IELTS_Reading_Midterm_Teacher.docx` | **Đáp án** (có "BẢNG ĐÁP ÁN") | **Không bao giờ** |
| `Đề Writing 4.5-5.5.docx` | Đề Writing, HS viết bài vào chính file này | Có, mỗi HS 1 bản riêng |

**Ví dụ buổi Listening + Speaking (thư mục `L19 LS`):**

| File | Vai trò |
|---|---|
| `Đề Listening ... .pdf` / `.docx` | Đề Listening |
| `Listening L19.mp3` | File nghe, được đăng cho HS |
| `IELTS_Listening_Midterm_Teacher.docx` | Đáp án, **không** đăng |
| `Speaking cue card.docx` | Đề Speaking (AI dùng để biết HS đang trả lời câu nào) |

### Quy ước để hệ thống đọc đúng

- **File đáp án:** tên file có chữ `Teacher`, `ĐÁP ÁN` hoặc `Answer key`. Những file này **không bao giờ** được đăng lên Classroom.
- **Đề Reading/Listening:** giữ các dòng tiêu đề chuẩn IELTS như `Questions 1–6`. Số câu mỗi buổi nhiều hay ít đều được, vì hệ thống tự đếm.
- **Bảng đáp án:** đặt dưới tiêu đề `BẢNG ĐÁP ÁN` (giống Teacher's Book hiện tại), hoặc một file riêng có dòng `ĐÁP ÁN` rồi mỗi câu 1 dòng:
  ```
  ĐÁP ÁN
  1. vi
  19. car parks
  21. two hours / 2 hours
  ```
  Đáp án đúng khác ghi theo dạng `Hartley (chấp nhận: HARTLEY)` hoặc ngăn cách bằng ` / `.
- **Đề Writing:** giữ các dòng `WRITING TASK 1`, `WRITING TASK 2` (trước đề) và `TASK 1 – Answer`, `TASK 2 – Answer` (chỗ HS viết bài). Ảnh biểu đồ Task 1 để ngay trong file Word. Buổi chỉ có Task 2 thì bỏ phần Task 1 đi.
- **File Word cũ (.doc):** mở bằng Word rồi lưu lại thành `.docx`.

---

## 2. Giao bài (sheet "Giao bài")

Điền mỗi bài 1 dòng:

| Cột | Ví dụ |
|---|---|
| Lớp | `K230 5.5 TC - BTVN` (chọn trong danh sách) |
| Buổi | `L19` (tiêu đề trên Classroom sẽ là `L19 RW`) |
| Loại bài | `Reading + Writing`, `Listening + Speaking`, hoặc 1 kỹ năng |
| Link thư mục Drive | dán link thư mục |
| Hạn nộp | `04/11/2026 20:00` |
| Ghi chú thêm cho HS | (tuỳ chọn) thêm vào cuối phần hướng dẫn |
| Đăng ngay | tick: đăng luôn cho HS · bỏ tick: tạo **bản nháp** trên Classroom để thầy/cô xem lại rồi tự bấm *Giao* |

Sau đó:
1. **IELTS Checker → Giao bài: kiểm tra trước (không đăng).** Cột *Chi tiết* sẽ cho biết hệ thống đọc được gì, ví dụ: *"Reading: 26 câu, đủ đáp án (1–6 Headings i–ix; 7–13 TRUE/FALSE/NOT GIVEN; …)"*. Nếu thiếu đáp án, lệch số câu hoặc thiếu file, cột *Trạng thái* sẽ báo lỗi rõ ràng.
2. **IELTS Checker → Giao bài: tạo Form & đăng lên Classroom.** Hệ thống sẽ:
   - Tạo 1 Google Form cho mỗi phần Reading/Listening (mỗi câu 1 ô; T/F/NG, A–G, i–ix hiện sẵn lựa chọn). Form thu email để biết HS nào trả lời.
   - Lưu đáp án vào sheet **Đáp án**.
   - Đăng bài lên Classroom kèm đề, file nghe, file Writing (mỗi HS 1 bản), link Form, hạn nộp và hướng dẫn từng bước cho HS.
3. Muốn giao lại một dòng (ví dụ sau khi sửa lỗi): xoá ô **Trạng thái** của dòng đó rồi chạy lại.

Form và ảnh biểu đồ được lưu trong thư mục con `_IELTS Checker` bên trong thư mục bài.

---

## 3. Học sinh làm bài

Phần mô tả bài trên Classroom tự ghi sẵn hướng dẫn:
- **Reading/Listening:** đọc/nghe đề, điền đáp án vào Google Form (đăng nhập đúng tài khoản Classroom).
- **Writing:** mở file Writing riêng của mình, viết **ngay dưới dòng "TASK 1 – Answer" / "TASK 2 – Answer"**, không xoá tiêu đề, không tạo file mới.
- **Speaking:** ghi âm bằng app ghi âm của điện thoại (mp3, m4a), đính kèm file vào bài, không dán link Drive, không quay video.
- **Tên file không quan trọng.** Hệ thống nhận bài theo nội dung: Writing là file có dòng "TASK – Answer", Speaking là file âm thanh.
- Làm xong bấm **Nộp bài**.

---

## 4. Xem kết quả (sheet "Nộp bài")

Bài gộp được tách thành nhiều dòng: một bài RW có 3 dòng mỗi HS (Reading, Writing Task 1, Writing Task 2), một bài LS có 2 dòng (Listening, Speaking).

| Trạng thái chấm | Nghĩa là | Thầy/cô cần làm |
|---|---|---|
| Đã chấm | R/L đã chấm theo đáp án (cột *Nhận xét tóm tắt* liệt kê câu sai) | Không cần làm gì: hết hạn nộp hệ thống tự gửi (muốn gửi sớm thì tick **Duyệt gửi**) |
| Đã gửi lên web — chờ chấm | Bài Writing đã vào hàng chờ của web | Chấm trên web (link trong cột *File nhận xét*) |
| Đã chấm trên web — web đã gửi email | Điểm Writing đã về Sheet | Không cần làm gì |
| Đã chấm (AI) — chờ duyệt | Gemini đã chấm Speaking, có file nhận xét chi tiết | Xem, sửa nếu cần, tick **Duyệt gửi** |
| Bỏ qua: … | HS chưa làm phần đó (VD bỏ trống Task 1, chưa có file ghi âm) | Không bắt buộc |
| Lỗi: … | VD HS xoá dòng "TASK 1 – Answer" | Kiểm tra tay; xoá ô *Trạng thái chấm* để chấm lại |
| Lỗi — cần kiểm tra tay: … | HS có nộp nhưng hệ thống không đọc được: viết Writing ở file khác (bài RW), nộp ảnh viết tay vào chỗ file mẫu, ghi âm định dạng lạ (.amr…), file quá lớn hoặc link Drive không mở được | Xem bài nộp; ô trong file phạt để trống cho thầy/cô tự điền |

Một vài điểm cần biết:
- Reading/Listening được chấm ngay khi HS gửi Form, kể cả khi HS quên bấm *Nộp* trên Classroom.
- Band R/L của đề ít hơn 40 câu được **quy đổi theo tỉ lệ /40**, chỉ để tham khảo.
- HS nộp lại thì hệ thống tự chấm lại.

### Quy tắc chấm Reading/Listening (theo Teacher's Book)
- Không phân biệt hoa/thường. `T`/`F`/`NG`/`Y`/`N` được hiểu là TRUE/FALSE/NOT GIVEN/YES/NO.
- Viết thêm từ hoặc đơn vị đã in sẵn vẫn đúng: `7.15 pm`, `10 weeks`, `£95`, `Science Building`, `a colleague`.
- Số điện thoại chỉ so các chữ số: `0161 4960 738` = `0161 496 0738`.
- **Sai chính tả = sai.** Viết thiếu cũng sai (`two` ≠ `two hours`), vượt số từ cũng sai (`at least two hours`).

---

## 5. Sau hạn nộp: kết quả cho HS và phân tích câu hỏi (tự động)

### Email kết quả cho từng HS
Khi hết hạn nộp (cộng thêm số giờ chờ trong *Cấu hình*, mặc định 0), mỗi HS đã làm Form nhận 1 email cho từng phần Reading/Listening:
- **Điểm** và **mức độ** theo *Thang đánh giá* của Teacher's Book (VD *Đạt (8–10 câu)*). Teacher's Book không có thang thì hiện band quy đổi để tham khảo.
- **Chỉ những câu em làm sai**: em trả lời gì, đáp án đúng, và phần *Giải thích chi tiết* của đúng câu đó (Câu hỏi, Keywords, Vị trí, Paraphrase, Chốt đáp án, Bẫy; hoặc Dẫn chứng, Script, Giải thích tuỳ Teacher's Book).
- Ngay trước khi gửi, hệ thống chấm lại theo câu trả lời **mới nhất** trên Form (phòng khi HS sửa bài trước hạn).
- Đã gửi rồi thì **không chấm lại và không gửi lại**. HS nộp muộn sẽ nhận email ở lần chạy kế tiếp.

Giải thích được lấy từ Teacher's Book lúc giao bài và lưu ở sheet **Đáp án** (cột *Giải thích (gửi HS)*). Thầy/cô có thể sửa trực tiếp ô đó trước hạn nộp. Bài đã giao trước bản cập nhật này (VD L24) sẽ tự được đọc lại Teacher's Book từ thư mục bài.

Hệ thống đọc được 2 kiểu Teacher's Book hiện có:
- Kiểu bảng 4 bước: dòng `Câu 1 → D | Mức độ: Dễ • p ≈ 0.70 • D ≈ 0.30 • Lỗi dự kiến: …` rồi các dòng *Câu hỏi / B2 – Keywords / B3 – Vị trí / Paraphrase / B4 – Chốt đáp án / Bẫy*.
- Kiểu đoạn: `Câu 1. …` rồi `Đáp án: … | Vị trí: …`, `Dẫn chứng: …`, `Script: …`, `Giải thích: …`.

Chỉ cần giữ tiêu đề mục *Giải thích chi tiết* và *Thang đánh giá* như hiện tại. Bước *Giao bài: kiểm tra trước* sẽ báo, ví dụ: *"giải thích 13/13 câu, thang đánh giá Vững/Đạt/Cần ôn lại/Cần hỗ trợ thêm"*.

### Phân tích câu hỏi của cả lớp (Teacher's Book mục 7)
Cùng lúc đó hệ thống tính từ câu trả lời trên Form và ghi vào sheet **Phân tích câu hỏi**, đồng thời gửi 1 email tóm tắt cho thầy/cô:
- Mỗi câu: số HS đúng/sai, **p** = số HS đúng ÷ số HS làm, **D** = (đúng nhóm G − đúng nhóm Y) ÷ số HS mỗi nhóm, so với p/D dự kiến trong Teacher's Book, và các **câu trả lời sai hay gặp** (VD *A (5), E (2)*) để biết HS mắc distractor nào.
- Nhóm G/Y: 27% điểm cao nhất / thấp nhất; lớp dưới 20 HS thì chia đôi lớp.
- **Cần chú ý** (dòng tô vàng): *Chữa kỹ trên lớp* khi p < 0.30; *Xem lại câu hỏi/đáp án* khi D âm hoặc D < 0.20. Để tránh báo nhầm, không đánh dấu theo D khi mỗi nhóm có dưới 3 HS hoặc khi gần như cả lớp làm đúng (p ≥ 0.90).
- Dòng **Cả lớp**: điểm trung bình, số HS chưa làm, phân bố mức độ (VD *Vững: 3 · Đạt: 10 · Cần ôn lại: 4 · Cần hỗ trợ thêm: 1*).
- HS nộp muộn thì bảng tự cập nhật (email tóm tắt chỉ gửi 1 lần).

Menu liên quan:
- **Phân tích câu hỏi ngay (chưa cần hết hạn)**: xem trước bảng phân tích, không gửi email nào.
- **Gửi kết quả R/L + phân tích (bài đã hết hạn)**: chạy ngay thay vì chờ lần chạy tự động mỗi giờ.

Thiết lập trong sheet *Cấu hình*: *Tự gửi kết quả R/L sau hạn nộp*, *Gửi kết quả R/L sau hạn (giờ)* (VD 24 nếu muốn chữa trên lớp trước rồi mới gửi), *Tự phân tích câu hỏi sau hạn nộp*.

### File phạt của lớp (tự điền Done / Late / Missed 10k)
Mỗi lớp dán link file phạt vào cột **Link file phạt** (sheet *Lớp học*). Sau hạn nộp, mỗi giờ hệ thống điền vào khối BTVN của file phạt:
- **Done**: làm đủ kỹ năng đó đúng hạn. **Late**: làm nhưng sau hạn (không phạt). **Missed 10k**: không làm kỹ năng đó.
- Bài giao bằng sheet *Giao bài* được xét **từng kỹ năng**: Reading/Listening = có điền Form; Writing = có viết dưới dòng "TASK – Answer"; Speaking = có file ghi âm. Bài giao tay trên Classroom chỉ xét HS có bấm *Nộp* hay không.
- **Không bao giờ ghi đè** ô thầy/cô đã chọn (VD *Review + Thi*). Ô Writing bị lỗi cần xem tay sẽ để trống.
- Ô **TỔNG HỢP YÊU THƯƠNG** của tuần được viết tự động nếu đang trống hoặc do hệ thống viết; ô thầy/cô tự gõ thì giữ nguyên.
- Hệ thống tìm cột theo tiêu đề buổi (VD `L22 R + W`), ưu tiên tab của tháng hạn nộp (VD *Extra homework T11*). **Nhớ tạo sẵn cột cho buổi mới** như hiện nay; nếu thiếu, sheet *Nhật ký* sẽ báo "file phạt chưa có cột buổi L…".
- Tên HS trên Classroom (VD "Vinh Hoang") được ghép với tên trong file phạt (VD "Hoàng Quang Vinh") theo email ở tab *Danh sách Pairs* hoặc theo tên. Kết quả ở sheet **Ghép tên HS**: ô nào trống thì thầy/cô điền tay tên đúng như trong file phạt.
- **Tab tháng mới tự tạo**: mỗi sáng (7h), nếu file phạt chưa có tab của tháng này, hệ thống nhân bản tab tháng trước (VD *Extra homework T10* → *Extra homework T11*). Từ ngày 25 (*Cấu hình* → *Tạo tab tháng sau trong file phạt từ ngày*), hệ thống tạo luôn tab tháng sau. Tab mới giữ danh sách HS, công thức và định dạng. Ô Done/Missed, ngày và ô tổng hợp được xoá trắng. Nhãn tuần (thứ Hai – thứ Bảy, tuần thuộc tháng có ngày thứ Bảy) và tên buổi dự kiến (nối tiếp buổi cuối, xen kẽ R + W / L + S) được điền sẵn. Thầy/cô chỉ cần sửa nếu lịch khác. Các khối khác trong tab (Extra homework, Final Retake…) và tab *Bài tập Web + Submission* không bị thay đổi.
- Menu: **File phạt: xem trước (không ghi)**, **File phạt: điền ngay**, **File phạt: tạo tab tháng mới ngay**. Bật/tắt ở *Cấu hình* → *Tự điền file phạt*.

---

## 6. Cài đặt / cập nhật

### Đã cài bản trước (cập nhật)
1. Mở Apps Script, dán đè **Code.gs** (và **appsscript.json** nếu có thay đổi), bấm **Lưu**.
2. Tải lại Sheet và chạy **IELTS Checker → 1. Cài đặt lần đầu**. Thao tác này chỉ thêm phần mới (sheet, cột, thiết lập mới), không xoá dữ liệu cũ. Nếu quên bước này, hệ thống vẫn tự thêm các phần mới khi chạy.
3. Google sẽ hỏi cấp quyền lại, vì script cần quyền **tạo bài tập trên Classroom**. Chọn *Nâng cao → Đi tới… → Cho phép*.
4. Chạy lại **Bật chạy tự động**.

Các bài tập cũ (giao tay trên Classroom) vẫn được theo dõi như trước. Hệ thống chỉ chấm R/L của bài cũ nếu thầy/cô nhập *Mã đáp án* cho bài đó.

### Cài mới từ đầu
1. Tạo Google Sheet mới (đúng tài khoản giáo viên Classroom) → **Tiện ích mở rộng → Apps Script**.
2. Dán **Code.gs**. Vào *Cài đặt dự án*, tick *Hiển thị tệp kê khai appsscript.json*, rồi dán **appsscript.json**. Bấm **Lưu**.
3. Tải lại Sheet và chạy **IELTS Checker → 1. Cài đặt lần đầu**, cấp quyền.
4. **2. Nhập Gemini API key** (lấy tại https://aistudio.google.com/apikey) để chấm Speaking.
5. **3. Kết nối web chấm Writing**: nhập ID Sheet dữ liệu của web, copy mã kết nối, dán vào Script Properties của project web với tên `PORTAL_SECRET`, rồi chạy lại menu 3 cho đến khi có 2 dấu ✔.
6. **Bật chạy tự động**.

---

## 7. Giới hạn & lưu ý

- **Gemini:** gói Gemini Pro (trả phí trên app) **không** áp dụng cho API key. API key lấy ở AI Studio có gói miễn phí, đủ cho khoảng 60 bài Speaking/tuần. Nếu bị giới hạn, hệ thống tự chấm tiếp ở lần chạy sau. Gói miễn phí có thể dùng dữ liệu để cải thiện AI; muốn bảo mật hơn thì bật thanh toán.
- **AI chấm Speaking chỉ mang tính tham khảo** (thường lệch khoảng ±0.5, nhất là Pronunciation), nên luôn cần thầy/cô duyệt.
- **Email:** Gmail thường gửi được khoảng 100 email/ngày. Nhắc nhở đã gộp thành 1 email/HS và 1 dòng cho mỗi bài. Email kết quả R/L là 1 email/HS/phần; nếu hết hạn mức, phần còn lại tự gửi vào hôm sau.
- **Form vẫn mở sau hạn nộp** để HS nộp muộn vẫn làm được. HS đã nhận kết quả (có đáp án) mà sửa Form thì điểm **không** thay đổi.
- **Listening làm ở nhà:** hệ thống không ngăn được HS nghe lại nhiều lần.
- **File ghi âm Speaking:** tối đa khoảng 14 MB (~10 phút mp3). Đọc được mp3, m4a, wav, aac, ogg/opus, flac, aiff, 3gp; video mp4/mov. Định dạng khác (VD .amr) sẽ báo *Lỗi — cần kiểm tra tay*, không tính là không làm.
- **Writing bài 1 Task:** nếu HS viết ở file mới thay vì file mẫu, hệ thống vẫn chấm file đó. Bài có cả Task 1 và Task 2 thì báo *Lỗi — cần kiểm tra tay* để thầy/cô xem.

## Gặp lỗi?

Xem cột **Trạng thái** (sheet Giao bài), **Trạng thái chấm** (sheet Nộp bài) hoặc sheet **Nhật ký**. Mỗi lỗi đều ghi rõ lý do và cách sửa.

---

## 8. Web portal "Lớp học" (trên web Writing)

Đăng nhập web Writing như thường lệ. Giáo viên thấy nút chuyển **Lớp học | Writing** trên thanh menu:

- **Tổng quan:** việc cần làm (Speaking chờ duyệt, Writing chờ chấm, bài cần kiểm tra tay), bài sắp đến hạn / vừa hết hạn, ai chưa nộp.
- **Bài nộp:** mở từng bài, nghe file ghi âm (mở trên Drive), sửa band và nhận xét, bấm **Duyệt & gửi ngay** hoặc **Chấm lại**.
- **Giao bài:** thay cho sheet "Giao bài": chọn lớp, dán link thư mục, chọn hạn, **Kiểm tra trước** rồi **Giao bài**.
- **Kết quả & phạt:** phân tích câu hỏi (p, D), bảng điểm lớp, file phạt tháng (đọc thẳng từ file phạt).

Học sinh có mục **Lớp học** riêng: bài cần làm, điểm đã được gửi, tiền phạt tháng này. Học sinh phải đăng nhập web bằng **đúng email dùng trên Google Classroom** và chỉ thấy dữ liệu của chính mình.

Kỹ thuật: hệ thống Classroom có bản triển khai **Ứng dụng web** ("Web portal Lớp học", Thực thi: Tôi, Ai có quyền: Bất kỳ ai). Web chỉ gửi phiên đăng nhập; hệ thống tự hỏi web Writing xem ai đang đăng nhập. Khi sửa code Apps Script, vào **Triển khai > Quản lý tùy chọn triển khai > Chỉnh sửa > Phiên bản mới** để web dùng code mới (giữ nguyên link).

## 9. Cập nhật 04/11: chống lỗi, giao bài, tiến bộ học sinh, duyệt hàng loạt

**Chống lỗi**
- Trang nào không hiển thị được sẽ báo lỗi kèm nút "Try again" (không quay vòng mãi). Lỗi được ghi vào sheet **Nhật ký** (dòng "Lỗi trình duyệt").
- Chân trang (khi giáo viên đăng nhập) ghi phiên bản: Web · Writing · Lớp học. Nếu một web app chạy bản cũ hơn trang web cần, đầu trang hiện **khung đỏ** kèm cách sửa: mở dự án Apps Script > Triển khai > Quản lý tùy chọn triển khai > bút chì > Phiên bản: **Phiên bản mới** > Triển khai.
- Mỗi sáng, cùng báo cáo ngày, hệ thống tự kiểm tra: phiên bản 2 web app, web Writing có trả lời không, lỗi trong 24 giờ qua, trigger tự động. Có vấn đề → tiêu đề email báo cáo có dấu ⚠ và mục "Hệ thống cần bạn xử lý". Trang Tổng quan có ô **Hệ thống** + nút "Kiểm tra ngay".
- Khi sửa Code.gs: tăng `CLASSROOM_VERSION` ở đầu file **và** `src/versions.ts` trên GitHub cho giống nhau.

**Giao bài**
- Link **Tải file mẫu Teacher's Book (Word)** ngay dưới ô thư mục. Soạn theo mẫu là hệ thống đọc đủ: Đáp án (cột Chấp nhận = đáp án thay thế), Giải thích chi tiết (kể cả dạng cặp "Choose TWO letters"), Độ khó và độ phân hoá, Thang đánh giá.
- "Kiểm tra trước" hiện bảng **Xem trước**: từng câu trên Google Form, đáp án, câu nào có giải thích, mức độ/lỗi dự kiến, file đính kèm cho HS.
- Thư mục Listening chưa có file nghe → hiện nút **Tải lên thư mục** (mp3/m4a ≤ 25 MB; file lớn hơn thì kéo thả thẳng vào Drive).
- Đề Word không có bản PDF → khi giao bài hệ thống tự tạo PDF cho HS (lỗi thì đính kèm file Word như cũ).

**Tiến bộ học sinh**
- Giáo viên: menu **Học sinh** → chọn HS → band theo thời gian (4 kỹ năng), lỗi hay lặp lại (lấy từ cột "Lỗi dự kiến" của Teacher's Book), câu sai 3 tuần gần đây.
- Học sinh: menu **Tiến bộ** → biểu đồ band + "Ôn lại câu sai" (tự trả lời rồi bấm Xem đáp án). HS chỉ thấy kết quả đã gửi qua email.
- Chủ nhật, cùng giờ báo cáo: mỗi HS có câu R/L làm sai trong tuần nhận **email ôn tập** (câu sai, đáp án, giải thích). Tắt ở sheet Cấu hình: "Gửi email ôn tập cuối tuần".

**Chấm**
- Bài nộp › Chờ duyệt: tick nhiều bài → **Duyệt các bài đã chọn** hoặc **Duyệt & gửi ngay**.
- Mở 1 bài Speaking → "Xem bản nháp chi tiết của AI" hiện transcript, 4 tiêu chí, lỗi cần sửa ngay trên trang (không cần mở Google Docs).

## 10. Lớp mới trên Google Classroom (tự động hoá như các lớp khác)

Khi thầy/cô tạo lớp mới trên Google Classroom, mỗi giờ hệ thống tự phát hiện, ghi vào sheet *Lớp học* với **Trạng thái = "Mới — chờ xác nhận"** (cột *Theo dõi* chưa tick) và gửi email báo. Lớp chưa được theo dõi cho tới khi thầy/cô xác nhận. Muốn kiểm tra ngay: trang **Tổng quan** → **Kiểm tra lớp mới**.

Trên trang **Tổng quan** có thẻ **Lớp mới trên Google Classroom**. Với mỗi lớp:

- **Tạo file phạt cho lớp**: chọn *Lớp mẫu* (lớp đã có file phạt), *Buổi đầu tiên* (VD 1 → L1) và *Buổi đầu là* R + W hay L + S. Hệ thống nhân bản file phạt của lớp mẫu thành **Check BTVN - &lt;mã lớp&gt;** cùng thư mục, cùng chia sẻ:
  - giữ tab BTVN của tháng này (định dạng, công thức, danh sách chọn Done/Late/Missed) và tab *Danh sách Pairs*; xoá các tab tháng khác và phần bài tập thêm của lớp mẫu;
  - danh sách HS lấy từ Classroom; tên buổi điền từ buổi đầu tiên, bỏ trống các tuần đã qua; link Classroom ở đầu khối đổi sang lớp mới;
  - tab *Danh sách Pairs* có sẵn Name + Email của HS (cột Pair, SĐT để thầy/cô điền).
- **Thêm lớp vào web Writing**: tạo lớp cùng tên trên web Writing và xếp HS (chưa có lớp) vào đó.
- Bấm **Bắt đầu theo dõi**: hệ thống tick *Theo dõi*, ghi link file phạt, rồi từ lần chạy tự động kế tiếp làm mọi việc như các lớp khác (đồng bộ bài, chấm, nhắc hạn, gửi kết quả, điền file phạt, tạo tab tháng mới). **Bỏ qua** nếu không phải lớp cần theo dõi.

**HS mới vào lớp giữa khoá** (mọi lớp đang theo dõi): khi HS xuất hiện lần đầu trong bài nộp, nếu chưa có tên trong file phạt, hệ thống tự thêm 1 dòng vào khối BTVN của tab tháng này (và tháng sau nếu đã có), đánh lại STT, thêm Name + Email vào *Danh sách Pairs*, ghi vào sheet *Ghép tên HS* (cách ghép "HS mới — đã thêm vào file phạt") và thêm HS vào lớp trên web Writing. Tài khoản không phải HS (email của thầy/cô, tài khoản thử chưa bao giờ ghép được tên ở lớp khác) không được thêm. Các HS đã có trong *Ghép tên HS* từ trước không bị thêm lại.

Cần triển khai **phiên bản mới** cho cả 2 web app (Lớp học và Writing) để dùng tính năng này.

## 11. Cập nhật 05/11: chấm Writing tự động (miễn phí) và chống lỗi Gemini

### Chấm Writing: Claude chép–dán 1 lần, còn lại tự động
1. **Claude (làm tay, miễn phí trong gói Claude.ai):** trên hàng chờ dùng **Copy batch for Claude** (tối đa 5 bài Task 2) hoặc **Copy for Claude** trên từng bài (Task 1 kèm ảnh), dán vào Claude Project, rồi dán câu trả lời về web.
2. **Gemini (tự động, khoá miễn phí):** bấm **Bắt đầu chấm (Gemini)** trên trang chấm, hoặc **Gemini chấm & đối chiếu N bài đã dán Claude** trên hàng chờ (chạy nền, khoảng 1–2 phút mỗi bài). Gemini chấm độc lập (dùng hướng dẫn, band descriptors, danh sách lỗi và 3–5 bài mẫu cùng dạng của thầy), rồi đối chiếu với bản của Claude, có tính độ lệch điểm của từng công cụ so với điểm cuối của thầy.
3. **Kết quả đối chiếu được điền sẵn vào form** (ghi chú đối chiếu mở sẵn phía trên form; kết quả Gemini ở tab Gemini). Thầy duyệt, sửa, bấm gửi như cũ — hệ thống không tự gửi cho học viên.
4. **Bài mẫu tự động:** bài đã gửi điểm tự thành bài mẫu chuẩn (calibration). Bỏ tick "Use as calibration sample" để loại; bài đã bỏ tick không bị thêm lại khi gửi lại điểm. Lần chấm sau Gemini tự dùng bộ mẫu mới; nút tải bài mẫu cho Claude Project vẫn ở trang Claude setup.

**Cài đặt 1 lần** (web → menu **Chấm tự động**): dán khoá Gemini API (tạo miễn phí ở aistudio.google.com), chọn model (mặc định gemini-flash-latest; tự chuyển sang gemini-flash-lite-latest khi quá tải), số bài mẫu mỗi lần, và (không bắt buộc) dán band descriptors đang để trong Claude Project. Bấm **Kiểm tra kết nối**.
Lưu ý: với khoá miễn phí, Google có thể dùng nội dung gửi lên để cải thiện sản phẩm.

**Việc cần làm 1 lần trong dự án Apps Script "IELTS Writing Checker"** (sau khi dán code mới): chạy hàm **setup** (thêm bảng AiJobs, cột "source" cho bài mẫu) và bấm **Cho phép** quyền "kết nối với dịch vụ bên ngoài" (để gọi Gemini); rồi Triển khai → Phiên bản mới.

### Hệ thống Lớp học
- **Gemini quá tải không còn chặn cả lượt chấm:** lỗi 503 → thử lại, rồi thử model nhẹ hơn (gemini-flash-lite-latest); vẫn lỗi thì chỉ bài cần AI chuyển "Chờ: Gemini quá tải", các bài khác (R/L, gửi Writing lên web) vẫn chấm. Quá tải liên tục hơn 3 giờ → cảnh báo trên Tổng quan và trong kiểm tra hệ thống.
- **Lớp mới:** tuỳ chọn "Chỉ tự chấm bài giao từ hôm nay" (bật sẵn) — bài cũ đã hết hạn chỉ theo dõi nộp bài, không gửi lên web Writing.
- **Nhật ký:** "Chấm: N bài R/L" chỉ đếm bài thật sự chấm (bài cũ không có đáp án/Form không còn được đếm).
- **Link ngoài Google Drive** (OneDrive, Canva…): ghi "Lỗi — cần kiểm tra tay", ô file phạt để trống cho thầy quyết (không tự tính Missed), và tự email nhắc HS nộp lại bằng file/Google Drive.
- **File bài làm trống:** ghi "Bỏ qua: file bài làm trống" và tự email nhắc HS nộp lại (mỗi bài nhắc 1 lần, không nhắc khi đã quá hạn hơn 3 ngày).

## 12. Cập nhật 03/12: ô "Writing chờ duyệt" trên trang Tổng quan

- Bài Writing luyện từng phần (Introduction, Overview, Body…) được AI đánh giá Đạt / Gần đạt / Không đạt giờ được đếm ở ô
  **Writing chờ duyệt**, không còn lẫn vào ô **Speaking chờ duyệt**. Bấm vào mỗi ô sẽ mở trang Bài nộp, mục Chờ duyệt,
  đã lọc sẵn đúng kỹ năng.
- Trang Bài nộp có thêm ô lọc **Kỹ năng** (Reading, Listening, Writing, Speaking).
- Bài viết full Task 1 / Task 2 vẫn ở ô **Writing chờ chấm** như cũ.

## 13. Cập nhật 03/12: nhận dòng "WRITING TASK 2 – Answer"

- File Writing có thể ghi dòng chỗ viết bài là `TASK 2 – Answer` hoặc `WRITING TASK 2 – Answer` (cả dòng "(continued)").
- Dòng `Number of words:` / `Word count:` ở cuối file không bị tính là bài làm: HS để trống vẫn được báo là chưa viết.

## 14. Cập nhật 03/12: lượt 2h sáng không còn bị dừng giữa chừng

- Lượt chạy mỗi giờ đã dùng quá 3 phút thì để việc gửi kết quả R/L sang lượt sau, quá khoảng 4 phút 40 giây thì để
  việc điền file phạt sang lượt sau, thay vì để Google dừng ở mốc 6 phút. Nhật ký ghi "Gần hết 6 phút: để … sang
  lượt sau".
- Lượt kế tiếp (kể cả lượt đêm 3h–5h) làm bù và ghi "Chạy bù việc lượt trước để lại".

## 15. Cập nhật 03/12: nút "Chấm ngay" ở trang Bài nộp

- Trang Bài nộp có nút **Cập nhật & chấm ngay**: lấy bài nộp mới từ Classroom rồi chấm luôn, không chờ khung giờ chấm.
- Khi đang lọc một bài tập, nút đổi thành **Chấm ngay bài tập này**: chỉ chấm bài tập đó, kể cả Form của HS đã làm mà
  chưa bấm "Nộp" trên Classroom. Bài Writing được chuyển lên web Writing để chấm như thường lệ.

## 16. Cập nhật 03/12: Writing rõ trạng thái AI, tự thử lại, 4 AI dự phòng

- Trang Bài nộp ghi rõ bài Writing đang ở bước nào: **AI đang chấm**, **AI đã chấm · chờ thầy xem** (chỉ còn chờ thầy
  duyệt ở trang Chấm Writing, hoặc tự gửi sau 12 giờ), **AI lỗi · sẽ thử lại**.
- AI chấm lỗi (quá tải, hết lượt, trả lời sai định dạng): web Writing tự thử lại sau 20 phút, tối đa 3 lần liền.
  Nút **Chấm ngay bài tập này** nhờ AI chấm lại ngay các bài lỗi của bài tập đó.
- **AI dự phòng** (web Writing → Cài đặt → Chấm tự động): khi Gemini không chấm được, lần lượt Groq, Cohere,
  OpenRouter, Cerebras chấm thay (AI nào chưa có khoá thì bỏ qua). Bản nháp vẫn chờ thầy duyệt; cảnh báo trên trang chấm ghi
  AI nào đã chấm. Bài do AI dự phòng chấm không tính vào thống kê "Gemini lệch
  bao nhiêu so với thầy".

## 17. Cập nhật 03/12: AI dự phòng cho Lớp học (Speaking, bài viết tay)

- Khi Gemini không chấm được, Lớp học lần lượt thử **Groq → Cohere → OpenRouter**. Trạng thái
  ghi rõ AI đã chấm, ví dụ "Đã chấm (AI · Cohere) — chờ duyệt".
- Nhập khoá: menu **IELTS Checker → 4. Khoá AI dự phòng** (lần lượt từng AI, để trống để bỏ qua); xong sẽ tự kiểm tra kết
  nối và báo AI nào dùng được.
- Cohere, OpenRouter không nghe được ghi âm: chấm Speaking từ bản chép lời Whisper của Groq (cần khoá
  Groq).

## 18. Gỡ Mistral, sửa GitHub Models (2026-12-03.7, .8)

- Bỏ Mistral khỏi danh sách AI dự phòng ở cả web Writing và Lớp học (gói Free của Mistral không còn dùng được miễn phí).
- GitHub Models: gửi thêm thông tin phiên bản mà GitHub yêu cầu; nếu GitHub trả lời lạ, Nhật ký thực thi ghi nguyên văn để dễ tìm lỗi.
- (.8) Khi máy chủ AI chuyển hướng sang địa chỉ khác, hệ thống gửi lại bài đầy đủ đến địa chỉ mới.

## 19. Gỡ GitHub Models (2026-12-04.1)

- GitHub Models không dùng được từ máy chủ Google (luôn nhận về chữ "OK" thay vì bài chấm), nên đã gỡ khỏi cả web Writing và Lớp học. AI dự phòng còn: Groq, Cohere, OpenRouter.
- Token GitHub đã tạo không còn dùng; thầy có thể xoá ở github.com/settings/personal-access-tokens.

## 20. Đề luyện từng phần đặt tên ô viết theo phần (2026-12-06.1)

- File Writing có ô viết tên "WRITING TASK 1 – Introduction", "WRITING TASK 1 – Overview" (thay cho "TASK 1 – Answer") giờ giao được bình thường.
- Đề có dòng "Write the Introduction and the Overview only" được tự nhận là bài luyện từng phần (AI nhận xét theo tiêu chí của phần, không cho band), không cần điền cột "Phần Writing".

## 21. Trang viết bài chỉ ghi "WRITING TASK 1" (2026-12-08.1)

- File Writing có trang viết bài mở đầu bằng tiêu đề "WRITING TASK 1" / "WRITING TASK 2" (lặp lại sau trang đề, không có chữ "Answer") giờ giao được bình thường. Các cách ghi đều được nhận: "TASK 1 – Answer", "WRITING TASK 1 – Answer", "WRITING TASK 1 – Introduction / Overview", hoặc tiêu đề "WRITING TASK 1" lặp lại ở trang viết bài.

## 22. Chạy nhanh hơn, ít lỗi hơn (2026-12-09.1)

- Gửi kết quả Reading/Listening: phần nào không có bài nộp mới thì hệ thống không mở lại Google Form (trước mỗi lượt mất 150–220 giây); vẫn xem lại sau mỗi 6 giờ phòng khi học sinh sửa câu trả lời trên Form.
- Google Classroom trục trặc tạm thời: hệ thống đợi vài giây rồi thử lại (tối đa 3 lần) thay vì bỏ lỡ cả lượt.
- Trang Chấm tự động (web Writing): số bài AI lỗi chỉ tính bài còn chờ chấm; bài thầy đã gửi điểm không tính nữa.
- Trang Tổng quan: thẻ bài tập của web Writing ghi tên lớp.
- AI dự phòng đọc ảnh: khi Gemini lỗi, Groq dùng model đọc ảnh (qwen/qwen3.8-27b, dùng chung khoá Groq) cho bài viết tay và Task 1 có biểu đồ (tối đa 3 ảnh mỗi bài).

## 23. File nhận xét Speaking gọn hơn (2026-12-09.2)

- Không ghi "Số từ" cho bài Speaking; bảng lỗi ghi cột "Câu nói" (thay "Bài viết"); mục cuối là "Bài nói (bản chép lời)".
- AI được dặn chỉ trích những câu thật sự có lỗi khi nêu ví dụ trong nhận xét từng tiêu chí.

## 24. Phiếu nhận xét Speaking chi tiết (2026-12-09.3)

- AI chấm 10 tiêu chí thành phần: Ngắt nghỉ, Ngập ngừng, Phương tiện liên kết, Phát triển ý (Trôi chảy); Độ đa dạng từ vựng, Từ vựng ít phổ biến (Từ vựng); Độ đa dạng cấu trúc, Độ chính xác (Ngữ pháp); Tỉ lệ phát âm sai, Âm cuối (Phát âm). Điểm mỗi tiêu chí = trung bình các tiêu chí thành phần, làm tròn xuống 0.5.
- Học sinh nhận email mới (band, 4 tiêu chí kèm thanh điểm, "Nên luyện trước", 3 việc ưu tiên, một câu "Cải thiện câu này") và phiếu PDF: điểm từng tiêu chí thành phần, bản đồ điểm từng câu, bài nói chữa trực tiếp từng câu, cải thiện câu, lỗi lặp lại, từ vựng, phát âm, bài luyện 15 phút.
- File Google Doc "nhận xét" là bản gọn để thầy xem khi duyệt; phiếu PDF dựng lúc gửi, dùng band thầy duyệt.
- Xem thử bố cục: trong trình chỉnh sửa Apps Script chạy hàm `xemThuPhieuSpeaking` — file "Xem thu phieu Speaking.pdf" xuất hiện trong thư mục nhận xét.

## 25. Tải phiếu nhận xét trước khi gửi (2026-12-09.6)

- Trang **Bài nộp** → mở một bài Speaking (hoặc Writing chấm trong Lớp học) → dòng **Tải phiếu nhận xét**:
  - **PDF (bản học sinh nhận)**: với Speaking chấm theo kiểu mới là đúng phiếu thiết kế sẽ đính kèm email, dùng band và nhận xét tóm tắt thầy đang để (bấm **Lưu** trước nếu vừa sửa). Bài kiểu cũ: bản PDF của file nhận xét Google Doc.
  - **Word (để chỉnh sửa)**: file Word từ bản Google Doc nhận xét (bản gọn để duyệt).
- Tên file không dấu, ví dụ `Nhan xet L29 LS - Speaking - Nguyen Minh Huong.pdf`.
- Nhận xét tóm tắt thầy sửa ở trang Bài nộp giờ cũng thay đoạn tóm tắt trong phiếu PDF Speaking.

## 26. Độ lệch AI so với thầy, báo HS bài thiếu phần (2026-12-09.8)

**Độ lệch AI** (trang Tổng quan → khung *Tình trạng AI* → *Độ lệch AI so với band thầy chốt*):
- Speaking (60 ngày gần nhất): mỗi lần thầy duyệt gửi một bài, hệ thống so band AI chấm với band thầy gửi đi. Hiện AI chấm cao hay thấp hơn thầy trung bình bao nhiêu, bao nhiêu % bài lệch không quá 0.5 band, thầy đã sửa band bao nhiêu bài, và danh sách bài lệch từ 1 band.
- Bài hệ thống **tự duyệt** (thầy chưa xem) không được tính, và cũng không dùng làm bài mẫu cho AI nữa (cột mới *Tự duyệt* trong sheet *Mẫu Speaking*).
- Writing: lấy từ web Writing (trang *Chi tiết độ lệch Writing*).
- Có kèm lời khuyên: AI sát thì có thể duyệt nhanh, AI lệch rõ thì nên xem kỹ band.

**Báo HS ngay khi bài thiếu phần** (Cấu hình → *Báo HS ngay khi bài thiếu phần*, mặc định bật). Học sinh nhận một email (mỗi lần nộp một email, gộp mọi phần thiếu) khi:
- bài Writing thiếu Task (VD full test chỉ có Task 1), file trống, hoặc bấm Nộp mà chưa đính kèm file;
- bài Speaking bấm Nộp mà chưa có file ghi âm;
- bài Reading/Listening bấm Nộp trên Classroom nhưng 30 phút sau vẫn chưa có bài trên Form (chưa bấm Gửi hoặc dùng tài khoản Google khác);
- đã làm Form nhưng chưa bấm Nộp trên Classroom (phát hiện ở lượt chạy mỗi giờ).

Không gửi khi bài đã quá hạn hơn 3 ngày, hoặc khi hạn mức email hôm nay còn dưới 30 (để dành cho email kết quả và nhắc nhở). Nhật ký ghi "báo N HS bài thiếu phần".

## 27. Tránh lượt chấm bị Google dừng (2026-12-09.9)

- Bài Speaking chấm theo phiếu chi tiết mất lâu hơn. Hệ thống chỉ bắt đầu chấm một bài bằng AI khi lượt chạy còn ít nhất 2,5 phút; không đủ thì để bài đó sang lượt sau (Nhật ký ghi "để N bài AI sang lượt sau"). Reading/Listening và việc chuyển Writing lên web không đổi.

## 28. Ghi lỗi lượt chạy vào Nhật ký (2026-12-10.1)

- Chuyển bài Writing lên web cũng chỉ bắt đầu khi lượt chạy còn ít nhất 2,5 phút (bài để lại sẽ chuyển ở lượt 15 phút sau).
- Lượt chạy hỏng vì lỗi (VD Google Classroom tạm thời không phản hồi) giờ có dòng "Lượt chạy lỗi" trong Nhật ký, ghi rõ lỗi phía Google hay lỗi khác. Trước đây những lượt này không để lại dòng nào.
- Lỗi "service is currently unavailable" của Classroom nay được thử lại tự động như các lỗi tạm thời khác.

## 29. Hướng dẫn nộp bài cho học sinh (2026-12-10.2)

- Mô tả bài tập khi **Giao bài** giờ hướng dẫn từng bước bấm, ghi tên nút cả tiếng Việt và tiếng Anh: mở file Writing bằng "Mở bằng Google Tài liệu" và kiểm tra chữ **.DOCX** cạnh tên file; đính kèm ghi âm bằng "Thêm hoặc tạo → Tệp"; bấm "Gửi" cuối Form bằng đúng tài khoản; mục **NỘP BÀI** nhắc bấm "Nộp bài" hai lần và cách "Huỷ nộp bài" để sửa.
- Chỉ áp dụng cho bài giao từ 10/12; bài đã giao giữ mô tả cũ.

## 30. Tám tính năng mới (2026-12-10.3)

- **Bài nâng cấp Writing (web Writing):** phiếu kết quả giữ nguyên bài của em, lỗi gạch đỏ đánh số ①②; bên cạnh là bài nâng cấp: chỗ sửa lỗi chữ xanh lá đậm (cùng số), chỗ nâng band chữ tím nghiêng, kèm "bản nâng cấp ở khoảng band X". Có trên trang bài làm, trong email kết quả (khi không khoá chờ luyện lỗi) và trong file Word/PDF. AI gợi ý các chỗ nâng band; ở trang chấm thầy sửa hoặc bấm "Bỏ" từng gợi ý và chọn band bản nâng cấp trước khi gửi. Lỗi dạng lời khuyên ("Add an example…") không thay vào bài, chỉ nằm trong danh sách lỗi.
- **Mức nghi ngờ chép bài / AI viết (web Writing, chỉ thầy thấy):** trên trang chấm, 0–100% kèm lý do: trùng cụm từ với bài bạn khác cùng đề, khác hẳn các bài trước của em (band tăng vọt, lỗi giảm đột ngột, từ khó hơn hẳn), và ước lượng của AI (trọng số thấp nhất vì hay đoán nhầm người học). Không trừ điểm, không báo học sinh. Nút **Đúng / Không đúng** để đo thước đo đoán chuẩn đến đâu.
- **Hội đồng chấm Speaking:** sau khi Gemini nghe và chấm, Groq Whisper chép lời kèm thời gian từng từ để đếm số từ/phút, số lần ngừng trên 1 giây, từ đệm; một AI chữ khác chấm FC/LR/GRA trên bản chép lời. Lệch quá 0,5 band thì lấy mức giữa và Trạng thái chấm ghi "hội đồng AI lệch nhau, thầy nên xem". Số đo và điểm từng AI hiện đầu phần "Xem nhận xét" (chỉ thầy thấy). Tổng quan → Độ lệch AI có thêm "từng AI so với thầy". Tắt ở Cấu hình: "Hội đồng chấm Speaking". Cần khoá Groq; file ghi âm trên 7 MB chỉ Gemini chấm.
- **Chuỗi nộp đúng hạn và vinh danh:** trang Lớp học của em có ô "Bài nộp đúng hạn liên tiếp (kỷ lục)" và dòng tiến bộ so với 4 tuần trước. Tổng quan có thẻ **Vinh danh tuần này** theo lớp (chuỗi từ 4 bài liền, hoặc band tăng từ 0,5 so với chính em): thầy xem, sửa rồi bấm **Sao chép** và dán lên Bảng tin lớp. Thông báo chỉ có tên, không có điểm.
- **Thẻ từ vựng:** email ôn tập Chủ nhật kèm tối đa 10 thẻ/em: ưu tiên từ em dùng sai (Speaking: lỗi Từ vựng trong phiếu chi tiết; Writing: lỗi Lexical trên web, chỉ bài em đã nhận kết quả), sau đó cụm từ nâng band; kèm dòng chuỗi nộp đúng hạn. Em không có câu R/L sai nhưng có thẻ từ vựng cũng nhận email.
- **Luyện thêm theo điểm yếu:** thứ Hai (lượt báo cáo 7h) mỗi lớp có 1 bài "Luyện thêm theo điểm yếu – Tuần N" trên Classroom: không hạn nộp, không chấm, không nhắc, không tính phạt, hệ thống không theo dõi nộp. Bài chỉ có link tới trang **Luyện thêm** riêng của từng em: làm lại câu Reading/Listening sai trong 3 tuần (lỗi hay gặp trước), **phòng luyện nói** 3 câu forecast (ghi âm ngay trên web, AI chấm band ước lượng + 3 góp ý + câu nói hay hơn; tối đa 5 lượt/em/ngày, 80 lượt/ngày cả lớp, tạm dừng khi Gemini quá tải để ưu tiên bài chính), và **chép chính tả** (so từng từ, không dùng AI). **Tuần đầu** thầy kéo bài vào một chủ đề "Luyện thêm (tự động)" trên Classroom; từ tuần sau hệ thống tự đặt vào chủ đề đó. Tắt ở Cấu hình: "Giao bài Luyện thêm hằng tuần".
- **Sheet mới:** "Ngân hàng đề" (để dành cho đề tự soạn) và "Chép chính tả" (Mã, Band, Chủ đề, File audio Drive, Lời, Dùng được). Đoạn chép chính tả là audio tự tạo (AI Studio), không dùng audio sách Cambridge.

## 31. Thầy tự ra đề cho phòng luyện nói (2026-12-10.4) — ĐÃ GỠ 31/12, xem mục 43

- **Giao bài Speaking:** ô "Bài có Speaking: cho học sinh luyện trước…" (bật sẵn). Câu hỏi trong file đề Speaking được tách ra (câu có dấu "?", thẻ Part 2 "Describe… You should say…") và hiện trong phòng luyện nói của lớp đó tới hạn nộp. Học sinh vẫn nộp bài chính trên Classroom như cũ.
- **Mục "Đề luyện nói"** cuối trang Giao bài: chọn lớp (hoặc tất cả), Part, khoảng ngày, gõ câu hỏi (Part 1/3: mỗi dòng 1 câu; Part 2: cả ô là 1 đề). Danh sách bên dưới có nút Xoá. Dữ liệu ở sheet "Đề luyện nói".
- Học sinh thấy đủ câu thầy ra trước (ghi "Đề thầy ra", xếp Part 1 → 2 → 3, tối đa 20 câu), sau đó thêm 3 câu forecast (mỗi Part 1 câu, đổi mỗi tuần). Sửa `2026-12-11.1` (trước giới hạn 6 câu, cắt mất Part 3).
- Hệ thống đếm mức dùng từng tính năng mới mỗi tháng (lượt mở Luyện thêm, lượt luyện nói, chép chính tả, thẻ từ vựng, hội đồng chấm, sao chép vinh danh…) để đề xuất bỏ phần ít dùng.

## 32. "HS nộp thiếu" tách khỏi "Cần kiểm tra tay" (2026-12-11.2)

- Bài HS nộp file nhưng chưa viết một Task / một phần (trạng thái "Bỏ qua: HS chưa viết Task n…") không còn tính là "Cần kiểm tra tay" mà vào ô riêng **HS nộp thiếu** (trang Tổng quan, bộ lọc ở trang Bài nộp). Đây là việc của HS, không phải lỗi hệ thống; HS đã nhận email "Bài nộp còn thiếu".
- Mỗi lượt chạy, hệ thống xem file bài làm của các bài này (hạn trong 14 ngày qua): nếu file được sửa sau lần chấm (HS huỷ nộp, viết thêm rồi nộp lại, hoặc thầy dán bài vào file) thì tự chấm lại.
- Các bài này không còn bị xếp lại hàng chờ mỗi lần có bản code mới (trước đây mỗi bản mới lại "Chấm lại 4 bài Writing…" vô ích).
- 6 bài ngày 11/12 đã kiểm tra từng file: đều thật sự trống phần đó (Khánh Ngọc L26 và Thùy Dung L29: phần Task 2 / Introduction–Overview trống; Huy và Nhi Thảo L31: chỉ viết Task 1; Vương L32: cả hai Task trống).

## 33. Sửa cách đọc đáp án Listening/Reading (2026-12-15.1)

Phát hiện từ báo cáo phân tích đề tuần 07–13/12. Từ bản này, bài chấm mới:
- "(a|their) postcard": dấu | trong ngoặc là lựa chọn của phần đó → nhận "postcard", "a postcard", "their postcard" (trước đây chấm sai "postcard").
- Nhiều phần trong ngoặc đều tuỳ chọn: "(the) (old) barn" nhận "old barn", "the barn", "barn"…
- Giờ "7:45" = "7.45" (IDP chấp nhận cả hai).
- Ghi chú bẫy trong ô đáp án ("– sai: standard|student") không còn bị hiểu là đáp án đúng.
- Mã bưu điện viết liền ("BS74QG") vẫn chưa nhận, chờ thầy quyết.
Thầy chọn không chấm lại bài đã gửi điểm; bản sửa chỉ áp dụng cho bài chấm từ 15/12.

## 34. Đề Writing cho học sinh chọn 1 trong nhiều Topic (2026-12-16.1)

Đề có dạng "Choose ONE of the topics below… Topic 1 … Topic 2 … Topic chosen (circle): 1 2":
- Hệ thống xác định đề HS chọn: (1) số HS ghi ở dòng "Topic chosen" (VD gõ "Topic chosen: 2" và xoá số còn lại); (2) nếu không ghi, so từ khoá bài viết với từng đề; (3) nếu vẫn không rõ, dặn AI tự xác định và chỉ chấm theo đề HS đã viết, không trừ điểm vì không viết đề kia.
- Web Writing chỉ nhận đề HS chọn: chấm, dạng bài (đồng ý/phản đối, ưu/nhược…) và phiếu kết quả đều theo đề đó. Ô Nhận xét tóm tắt ghi "HS chọn Topic n (cách xác định)".
- Nên dặn HS gõ số đề ở dòng "Topic chosen" (Word không khoanh tròn được).

## 35. Hội đồng chấm Speaking an toàn hơn (2026-12-16.2)

Lượt 2h sáng 16/12 bị Google dừng (quá 6 phút) ở bước hội đồng chấm một bài Speaking. Từ bản này: hội đồng chỉ chạy khi lượt còn ≥ 150 giây (AI thứ hai cần còn ≥ 75 giây), bỏ qua với file ghi âm lớn hơn khoảng 4,5 MB, và bài nào từng làm lượt chạy dừng ở bước hội đồng thì lần sau chỉ Gemini chấm (không lặp lại lỗi).

## 36. Chấm Speaking nhanh và không làm dừng hệ thống (2026-12-24.1 – .7)

- **Lượt chấm AI riêng mỗi 10 phút (6h–24h):** bài Speaking (và Writing chấm trên Classroom) được chấm trong khoảng 10–20
  phút sau khi nộp, không phải chờ khung giờ chấm. Không có bài chờ thì lượt này tự thoát ngay, gần như không tốn hạn mức.
- **Gemini quá tải:** hệ thống tự thử lại mỗi 10 phút. Bài chờ quá 2 giờ thì Whisper chép lời và AI dự phòng chấm
  (điểm Phát âm chỉ là ước lượng, phiếu ghi rõ).
- **Bài nộp nhiều file ghi âm** (từ 8 file, VD mỗi câu một file): chép lời từng file rồi chấm, học sinh nhận email nhắc lần
  sau "mỗi Part 1 file". Hướng dẫn trong bài giao mới đã ghi rõ "tối đa 3 file".
- **Bài làm lượt chạy bị ngắt 2 lần** được tự chuyển vào "Cần kiểm tra tay" để không chặn các bài khác; bấm "Chấm lại" để thử lại.
- **"Chọn N bài AI chấm chắc tay"** ở trang Bài nộp (mục Chờ duyệt): bài có band sát các bài trước của học sinh, hoặc hội
  đồng AI chấm thống nhất. Bài chấm từ bản chép lời, hội đồng lệch nhau hoặc cần kiểm tra tay không bao giờ được chọn.
- **File ghi âm rất lớn** (trên 45MB, tới 400MB) giờ được tải lên Gemini từng phần nên vẫn chấm tự động, không cần nhờ HS nộp lại.
- AI không bắt đầu lần chấm mới khi lượt chạy sắp hết 6 phút: bài được chấm ở lượt kế tiếp thay vì làm lượt chạy bị ngắt.
- Bài nhiều file ghi âm được chép lời dần qua nhiều lượt (mỗi lượt làm tiếp phần còn lại) thay vì phải xong trong 1 lượt.

## 37. Sáu cải tiến sau 2 bài Final K230 (2026-12-26.1)

- **Tải tất cả phiếu nhận xét một lần:** trang Bài nộp, chọn một bài tập ở ô "Bài tập", bấm "Tải tất cả phiếu nhận xét (.zip)".
  Mỗi phiếu là bản PDF học sinh nhận, tên file có tên học sinh. Với Writing chấm trên web: trang "Read all" (lọc trạng thái
  Scored, theo lớp/đề) có nút "Tải N phiếu nhận xét Word (.zip)".
- **Gemini bớt quá tải trên web Writing:** mỗi lượt chấm tối đa 3 bài rồi hẹn lượt sau sau 1 phút; Gemini báo hết lượt thì
  dừng ngay, không chuyển hàng loạt bài sang model phụ.
- **Hội đồng chấm Speaking bớt cờ thừa:** các AI lệch nhau 1 band vẫn lấy mức giữa nhưng không còn ghi "thầy nên xem";
  chỉ gắn cờ khi lệch từ 1,5 band.
- **Chấm mù mỗi tuần 3 bài Speaking:** trang Bài nộp chọn ngẫu nhiên 3 bài đang chờ duyệt, ghi "Chấm mù" thay cho band.
  Thầy nghe bài, nhập band của thầy rồi mới thấy band và nhận xét của AI. Kết quả lưu ở sheet "Chấm mù"; trang Tổng quan hiện
  dòng "Speaking chấm mù" là số đo độ lệch AI đáng tin nhất (dòng cũ luôn gần 100% vì thầy duyệt không sửa thì band thầy = band AI).
- **Trang Luyện thêm gọn hơn:** ẩn "Luyện nói (AI chấm ngay)" và "Chép chính tả" (tháng 12 gần như không ai dùng). Bật lại ở
  sheet Cấu hình: "Luyện thêm: phòng luyện nói", "Luyện thêm: chép chính tả". Email ôn tập Chủ nhật có nút "Làm lại các câu sai này".
- **Báo cáo sáng** thêm mục "Nộp thiếu quá 3 ngày chưa sửa": học sinh đã được báo mà chưa sửa file, thầy nhắc trên lớp.

## 38. Listening: audio nghe 1 lần (2026-12-27.1)

Ở trang Giao bài, bài có Listening có thêm ô **"Listening: audio nghe 1 lần"**. Khi tick:
- Bài trên Classroom **không đính kèm file nghe**, chỉ có link "Nghe audio Listening (chỉ 1 lần)" tới trang nghe trên web.
  Học sinh đăng nhập web bằng đúng email dùng trên Classroom (như khi nộp Writing).
- Audio phát **1 lần như thi thật**: bấm "Bắt đầu nghe" là phát liền, không có nút dừng, không tua lại. Nếu có nhiều file
  (Part 1–4) thì phát nối tiếp. Học sinh mở sẵn đề và Google Form ở tab khác rồi mới bấm nghe.
- Mất mạng hoặc tải lại trang: mở lại link, audio **nghe tiếp từ chỗ đang dừng** (không nghe lại phần đã qua).
- Học sinh **nộp Form xong** (Form ghi email) thì mở lại link là thấy audio đầy đủ: nghe lại, tua, chỉnh tốc độ thoải mái.
- File nghe không được chia sẻ link Drive cho học sinh; web tải audio từng phần (khoảng 30 giây cho file 30MB).
  Học sinh rành máy tính vẫn có thể tìm cách lưu file, nên đây là cách chặn được hầu hết, không tuyệt đối.
- Trên Google Sheet "Giao bài" cũng có cột "Audio nghe 1 lần" (tick) nếu thầy giao bằng sheet.

## 39. Trang Học sinh: chọn lớp trước (2026-12-27.2)

- Trên cùng là hàng nút các lớp đang theo dõi (kèm số học sinh). Lớp đã kết thúc gom trong mục "Lớp cũ".
- Chọn lớp → bảng học sinh của lớp: số bài đã nộp, số bài nộp thiếu, số bài quá hạn chưa nộp, band gần nhất.
  Bấm tên một em để xem tiến bộ chi tiết; "← Danh sách lớp" để quay lại.
- Ô "Tìm học sinh" tìm theo tên hoặc email ở mọi lớp (gõ không dấu cũng được).
- Tên hiển thị được làm gọn (bỏ số thứ tự "31.", ký tự thừa, viết hoa chữ đầu); tên trên Classroom không đổi.
  Tài khoản của thầy không còn nằm trong danh sách; em học 2 lớp thì có ở cả 2 lớp.

## 40. Lịch sử làm bài đầy đủ của từng học sinh (2026-12-28.1)

Trang Học sinh → bấm tên một em: trên cùng có **Lịch sử làm bài**, mỗi bài một dòng (mới nhất ở trên): hạn nộp, nộp lúc nào
(đúng hạn / muộn / không nộp / đã làm nhưng quên bấm Nộp), điểm, band. Bấm "Chi tiết" để xem nhận xét, file nhận xét, bài làm.

- Gồm bài trên Classroom, bài đã lưu trữ, và bài Writing chỉ có trên web (bài hẹn giờ, bài thầy tải lên như Final).
- Bài từ trước khi có hệ thống chấm chỉ có thông tin nộp, không có điểm.
- Bài đang chờ chấm mù không hiện band ở trang này cho đến khi thầy nhập band của mình.
- Bảng lớp: bài đã có điểm mà HS quên bấm Nộp được tính là đã làm, không tính quá hạn.

## 41. Gộp tài khoản của cùng một học sinh (2026-12-28.3)

Sheet *Cấu hình*: "Gộp tài khoản HS" ghi `email phụ = email chính` (nhiều cặp cách nhau bằng dấu `;`), "Ẩn tài khoản thử" ghi các
email không muốn hiện. Chỉ đổi cách hiện ở trang Học sinh; sheet Nộp bài, email và file phạt không đổi.

## 42. Bài Writing "Viết câu" cho lớp 3.5–4.5 (2026-12-28.4)

Trang Giao bài → chọn loại bài có Writing → khung **"Writing: luyện từng phần hoặc viết câu"**:

- Task 1: *Viết câu – mô tả xu hướng* / *so sánh số liệu* / *xu hướng + so sánh*. Task 2: *Viết câu – câu ghép, câu phức*.
- **File đề (Word):** có dòng "WRITING TASK 1" (hoặc 2), biểu đồ dạng ảnh hoặc bảng, các yêu cầu đánh số 1. 2. 3.… và dòng chấm
  "………" (hoặc dòng trống) dưới mỗi yêu cầu. Không cần dòng "TASK 1 – Answer". Câu ví dụ bắt đầu bằng "Example" hoặc "Ví dụ".
  Chia "PART 1", "PART 2" thì mỗi phần đánh số lại từ 1 được.
- Bấm **Kiểm tra trước**: hệ thống liệt kê các yêu cầu đọc được, thầy xem có đủ câu không rồi mới giao.
- Học sinh viết mỗi câu ngay dưới yêu cầu, trong file có tên mình.
- **Chấm:** 1 điểm/câu, 5 phần × 0,2. Xu hướng: Chủ ngữ, Động từ, Giới từ và mạo từ, Số liệu, Thời gian. So sánh: Chủ ngữ 1,
  be, Trạng từ + so sánh, than + Chủ ngữ 2, Thời gian. Câu ghép/phức: Mệnh đề 1, Từ nối, Mệnh đề 2, Dấu câu, Ngữ pháp và chính tả.
  Câu trống 0 điểm. AI xét từng phần đúng/sai, hệ thống tự cộng điểm (VD "8.4/10 điểm"), không cho band.
- File nhận xét: bảng điểm từng câu, rồi với mỗi câu có câu em viết, lỗi, câu sửa và câu mẫu. Bài vào "Chờ duyệt" như bài luyện từng phần.

## 43. Gỡ các tính năng ít dùng (2026-12-31.1)

Theo số liệu dùng tháng 12, thầy chọn bỏ hẳn: **phòng luyện nói**, **chép chính tả**, **đề luyện nói thầy tự ra** (cùng ô "cho học
sinh luyện trước" khi giao bài Speaking), thẻ **Vinh danh tuần này** ở Tổng quan, và hai nút **Đúng / Không đúng** ở "Mức nghi ngờ".
Mức nghi ngờ, chuỗi nộp đúng hạn và dòng tiến bộ của từng học sinh vẫn còn.

- Trang Luyện thêm chỉ còn phần làm lại các câu Reading/Listening đã sai.
- Sheet "Chép chính tả", "Đề luyện nói" và các dòng Cấu hình cũ ("Sheet forecast Speaking (ID)", "Luyện thêm: …") không còn tác dụng; thầy
  xoá lúc nào cũng được.
- **Bài nâng cấp Writing:** từ 31/12, kết quả tự gửi và Duyệt nhanh có kèm bài nâng cấp (trước đó bị bỏ sót).

## 44. Chấm mù có nút "Bỏ qua", kết quả R/L chia nhiều lượt (2026-12-31.2)

- **Chấm mù:** không muốn chấm bài nào thì bấm "Bỏ qua" để xem kết quả AI luôn; bài đó không tính vào số đo độ lệch. Band nhập từ 1 đến 9;
  ba bài đã nhập 0 ngày 27/12 không được tính nữa.
- **Kết quả Reading/Listening:** phần có học sinh mới nộp được làm trước; phần không đổi chỉ xem lại định kỳ và chia ra nhiều lượt
  (bài quá hạn hơn 7 ngày xem lại mỗi ngày một lần), để một lượt chạy không sát giới hạn 6 phút của Google.
