export const GOOGLE_APPS_SCRIPT_CODE = `/**
 * ÔN TẬP THÔNG MINH – THCS LÊ QUÝ ĐÔN
 * Google Apps Script đồng bộ tự động 5 trang tính theo dõi kết quả học sinh:
 * 1. DANH_SACH_HOC_SINH
 * 2. KET_QUA_LUYEN_TAP
 * 3. KET_QUA_LUYEN_DE
 * 4. TONG_HOP_LOP
 * 5. THONG_KE_CHU_DE
 */

const SHEET_NAMES = {
  STUDENTS: 'DANH_SACH_HOC_SINH',
  PRACTICE: 'KET_QUA_LUYEN_TAP',
  EXAMS: 'KET_QUA_LUYEN_DE',
  CLASS_SUMMARY: 'TONG_HOP_LOP',
  TOPIC_STATS: 'THONG_KE_CHU_DE'
};

function ensureSheets_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const headers = {
    [SHEET_NAMES.STUDENTS]: [
      'Mã học sinh', 'Họ và tên', 'Lớp', 'Môn học', 'Chủ đề đã luyện tập',
      'Dạng bài đã hoàn thành', 'Tổng số câu đã làm', 'Số câu đúng', 'Số câu sai',
      'Tỷ lệ chính xác (%)', 'Điểm số TB', 'Số lần luyện tập', 'Số đề đã hoàn thành',
      'Điểm từng đề', 'Thời gian học tập (phút)', 'Thời điểm hoạt động gần nhất'
    ],
    [SHEET_NAMES.PRACTICE]: [
      'Thời điểm', 'Mã học sinh', 'Họ và tên', 'Lớp', 'Môn học',
      'Chủ đề đã luyện tập', 'Dạng bài', 'Mức độ', 'Tổng số câu',
      'Số câu đúng', 'Số câu sai', 'Tỷ lệ chính xác (%)', 'Điểm số',
      'Thời gian làm (giây)'
    ],
    [SHEET_NAMES.EXAMS]: [
      'Thời điểm', 'Mã học sinh', 'Họ và tên', 'Lớp', 'Môn học',
      'Tên đề ôn tập', 'Chế độ', 'Tổng số câu', 'Số câu đúng', 'Số câu sai',
      'Tỷ lệ chính xác (%)', 'Điểm số', 'Thang điểm', 'Thời gian làm (giây)'
    ],
    [SHEET_NAMES.CLASS_SUMMARY]: [
      'Lớp', 'Tổng số học sinh', 'Số HS đã tham gia', 'Số HS chưa tham gia',
      'Số HS chưa đạt (<50%)', 'Tỷ lệ chính xác TB (%)', 'Điểm kiểm tra thử TB',
      'Tổng lượt luyện tập', 'Tổng lượt làm đề'
    ],
    [SHEET_NAMES.TOPIC_STATS]: [
      'Môn học', 'Chủ đề', 'Số lượt luyện tập', 'Tổng số câu đã làm',
      'Số câu đúng', 'Tỷ lệ chính xác (%)', 'Đánh giá mức độ vững'
    ]
  };

  Object.keys(headers).forEach(function(name) {
    let sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
    }
    if (sh.getLastRow() === 0) {
      sh.appendRow(headers[name]);
      sh.getRange(1, 1, 1, headers[name].length)
        .setFontWeight('bold')
        .setBackground('#1D4ED8')
        .setFontColor('#FFFFFF');
      sh.setFrozenRows(1);
    }
  });
  return ss;
}

function writeSheetTable_(ss, name, rows) {
  const sh = ss.getSheetByName(name);
  if (!sh) return;
  const lastRow = sh.getLastRow();
  if (lastRow > 1) {
    sh.getRange(2, 1, lastRow - 1, sh.getLastColumn()).clearContent();
  }
  if (rows && rows.length > 0) {
    sh.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
  }
}

function doPost(e) {
  try {
    const ss = ensureSheets_();
    const body = JSON.parse(e.postData.contents || '{}');
    const action = body.action || 'ping';

    if (action === 'ping') {
      return ContentService.createTextOutput(JSON.stringify({
        ok: true,
        message: 'Đã kết nối thành công với bảng tính: ' + ss.getName(),
        sheets: Object.values(SHEET_NAMES)
      })).setMimeType(ContentService.MimeType.JSON);
    }

    if (action === 'log_practice') {
      const sh = ss.getSheetByName(SHEET_NAMES.PRACTICE);
      sh.appendRow([
        body.syncedAt || new Date().toISOString(),
        body.studentCode || '',
        body.studentName || '',
        body.className || '',
        body.subject || '',
        body.topicName || '',
        body.problemTypeName || '',
        body.difficulty || '',
        body.totalQuestions || 0,
        body.correctCount || 0,
        body.wrongCount || 0,
        body.accuracyPercent || 0,
        body.score || 0,
        body.durationSeconds || 0
      ]);
      return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
    }

    if (action === 'log_exam') {
      const sh = ss.getSheetByName(SHEET_NAMES.EXAMS);
      sh.appendRow([
        body.syncedAt || new Date().toISOString(),
        body.studentCode || '',
        body.studentName || '',
        body.className || '',
        body.subject || '',
        body.examTitle || '',
        body.mode === 'mock_test' ? 'Kiểm tra thử' : 'Luyện tập',
        body.totalQuestions || 0,
        body.correctCount || 0,
        body.wrongCount || 0,
        body.accuracyPercent || 0,
        body.score || 0,
        body.maxScore || 10,
        body.durationSeconds || 0
      ]);
      return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
    }

    if (action === 'sync_all' && body.sheetsData) {
      const d = body.sheetsData;
      writeSheetTable_(ss, SHEET_NAMES.STUDENTS, d.DANH_SACH_HOC_SINH || []);
      writeSheetTable_(ss, SHEET_NAMES.PRACTICE, d.KET_QUA_LUYEN_TAP || []);
      writeSheetTable_(ss, SHEET_NAMES.EXAMS, d.KET_QUA_LUYEN_DE || []);
      writeSheetTable_(ss, SHEET_NAMES.CLASS_SUMMARY, d.TONG_HOP_LOP || []);
      writeSheetTable_(ss, SHEET_NAMES.TOPIC_STATS, d.THONG_KE_CHU_DE || []);
      return ContentService.createTextOutput(JSON.stringify({
        ok: true,
        message: 'Đã cập nhật đầy đủ 5 trang tính.'
      })).setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService.createTextOutput(JSON.stringify({
      ok: false,
      error: 'Không nhận diện được hành động: ' + action
    })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      ok: false,
      error: String(err)
    })).setMimeType(ContentService.MimeType.JSON);
  }
}
`;

export const SAMPLE_MATRIX_TEXT_TOAN8 = `MA TRẬN ĐỀ KIỂM TRA GIỮA HỌC KÌ I - NĂM HỌC 2025-2026
Trường THCS Lê Quý Đôn
Môn học: Toán học | Khối lớp: Lớp 8 | Bộ sách giáo khoa: Kết nối tri thức với cuộc sống
Thời gian làm bài: 90 phút | Tổng điểm: 10 điểm
Phạm vi kiến thức: Chương I - Đa thức (Bài 1 đến Bài 5: Đơn thức, Đa thức, Phép cộng và phép trừ đa thức, Phép nhân đa thức, Phép chia đa thức cho đơn thức); Chương II - Hằng đẳng thức đáng nhớ (Bài 6 đến Bài 8); Chương III - Tứ giác (Tứ giác, Hình thang cân, Hình bình hành).

CƠ CẤU CÂU HỎI VÀ TỶ TRỌNG ĐIỂM:
1. Trắc nghiệm nhiều lựa chọn (12 câu - 3.0 điểm, mỗi câu 0.25 điểm):
   - Chủ đề 1 (Đa thức nhiều biến): 4 câu (3 Nhận biết, 1 Thông hiểu)
   - Chủ đề 2 (Hằng đẳng thức đáng nhớ): 4 câu (2 Nhận biết, 2 Thông hiểu)
   - Chủ đề 3 (Tứ giác, Hình thang cân, Hình bình hành): 4 câu (3 Nhận biết, 1 Thông hiểu)
2. Trắc nghiệm Đúng / Sai (2 câu - 2.0 điểm, mỗi câu 4 ý a,b,c,d):
   - Câu 13: Phép tính với đa thức và giá trị biểu thức (Thông hiểu + Vận dụng)
   - Câu 14: Tính chất và dấu hiệu nhận biết Hình bình hành, Hình thang cân (Thông hiểu + Vận dụng)
3. Trả lời ngắn (4 câu - 2.0 điểm, mỗi câu 0.5 điểm):
   - Thu gọn và tính giá trị đa thức (Thông hiểu)
   - Khai triển và rút gọn dùng hằng đẳng thức (Thông hiểu)
   - Tính số đo góc trong tứ giác / hình thang cân (Vận dụng)
   - Tìm x bằng hằng đẳng thức (Vận dụng)
4. Tự luận (3 câu - 3.0 điểm):
   - Bài 1 (1.0 điểm): Thực hiện phép tính cộng, trừ, nhân đa thức và chia đa thức cho đơn thức (Thông hiểu - Vận dụng)
   - Bài 2 (1.5 điểm): Chứng minh tứ giác là hình bình hành / hình thang cân và tính chất đoạn thẳng, góc (Vận dụng)
   - Bài 3 (0.5 điểm): Tìm giá trị lớn nhất / nhỏ nhất của biểu thức đại số bằng hằng đẳng thức (Vận dụng cao)

TỶ LỆ MỨC ĐỘ NHẬN THỨC:
- Nhận biết: 30% (3.0 điểm)
- Thông hiểu: 35% (3.5 điểm)
- Vận dụng: 25% (2.5 điểm)
- Vận dụng cao: 10% (1.0 điểm)`;
