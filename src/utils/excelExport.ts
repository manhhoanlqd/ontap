import * as XLSX from 'xlsx';
import { ExamAttempt, PracticeAttempt, UserProfile } from '../types';

export interface FiveSheetReport {
  DANH_SACH_HOC_SINH: (string | number)[][];
  KET_QUA_LUYEN_TAP: (string | number)[][];
  KET_QUA_LUYEN_DE: (string | number)[][];
  TONG_HOP_LOP: (string | number)[][];
  THONG_KE_CHU_DE: (string | number)[][];
}

function formatTs(ts: unknown): string {
  if (!ts) return '';
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().toLocaleString('vi-VN');
  }
  return String(ts);
}

export function buildFiveSheetReport(
  students: UserProfile[],
  practiceAttempts: PracticeAttempt[],
  examAttempts: ExamAttempt[],
  activeSubjectLabel = 'Tất cả môn',
): FiveSheetReport {
  const onlyStudents = students.filter((s) => s.role === 'student');

  // 1. DANH_SACH_HOC_SINH (16 required columns from Section VI)
  const studentRows: (string | number)[][] = onlyStudents.map((st) => {
    const pLogs = practiceAttempts.filter((a) => a.studentUid === st.uid);
    const eLogs = examAttempts.filter((a) => a.studentUid === st.uid);
    const topicsSet = new Set(pLogs.map((a) => a.topicName).filter(Boolean));
    const typesSet = new Set(pLogs.map((a) => a.problemTypeName).filter(Boolean));
    const subjectsSet = new Set([
      ...pLogs.map((a) => a.subject),
      ...eLogs.map((a) => a.subject),
    ].filter(Boolean));

    const totalQ =
      pLogs.reduce((s, a) => s + a.totalQuestions, 0) +
      eLogs.reduce((s, a) => s + a.totalQuestions, 0);
    const totalCorrect =
      pLogs.reduce((s, a) => s + a.correctCount, 0) +
      eLogs.reduce((s, a) => s + a.correctCount, 0);
    const totalWrong = Math.max(0, totalQ - totalCorrect);
    const acc = totalQ > 0 ? Number(((totalCorrect / totalQ) * 100).toFixed(1)) : 0;

    const avgScore =
      eLogs.length > 0
        ? Number((eLogs.reduce((s, e) => s + e.score, 0) / eLogs.length).toFixed(2))
        : pLogs.length > 0
          ? Number((pLogs.reduce((s, p) => s + p.score, 0) / pLogs.length).toFixed(2))
          : 0;

    const examScoreSummary = eLogs
      .map((e) => `${e.examTitle}: ${e.score}/${e.maxScore}`)
      .join(' | ');

    const totalMinutes = Number(
      (
        (pLogs.reduce((s, a) => s + a.durationSeconds, 0) +
          eLogs.reduce((s, a) => s + a.durationSeconds, 0)) /
        60
      ).toFixed(1),
    );

    const allDates = [
      ...pLogs.map((a) => formatTs(a.completedAt)),
      ...eLogs.map((a) => formatTs(a.completedAt)),
    ].filter(Boolean);
    const latestActivity = allDates[0] || 'Chưa tham gia';

    return [
      st.studentCode,
      st.fullName,
      st.className,
      subjectsSet.size > 0 ? Array.from(subjectsSet).join(', ') : activeSubjectLabel,
      Array.from(topicsSet).join('; ') || 'Chưa luyện',
      Array.from(typesSet).join('; ') || 'Chưa hoàn thành',
      totalQ,
      totalCorrect,
      totalWrong,
      acc,
      avgScore,
      pLogs.length,
      eLogs.length,
      examScoreSummary || 'Chưa làm đề',
      totalMinutes,
      latestActivity,
    ];
  });

  // 2. KET_QUA_LUYEN_TAP
  const practiceRows: (string | number)[][] = practiceAttempts.map((a) => [
    formatTs(a.completedAt),
    a.studentCode,
    a.studentName,
    a.className,
    a.subject,
    a.topicName,
    a.problemTypeName,
    a.difficulty,
    a.totalQuestions,
    a.correctCount,
    a.wrongCount,
    a.accuracyPercent,
    a.score,
    a.durationSeconds,
  ]);

  // 3. KET_QUA_LUYEN_DE
  const examRows: (string | number)[][] = examAttempts.map((e) => [
    formatTs(e.completedAt),
    e.studentCode,
    e.studentName,
    e.className,
    e.subject,
    e.examTitle,
    e.mode === 'mock_test' ? 'Kiểm tra thử' : 'Luyện tập',
    e.totalQuestions,
    e.correctCount,
    e.wrongCount,
    e.accuracyPercent,
    e.score,
    e.maxScore,
    e.durationSeconds,
  ]);

  // 4. TONG_HOP_LOP
  const classMap = new Map<string, UserProfile[]>();
  for (const st of onlyStudents) {
    const cls = st.className || 'Chưa phân lớp';
    const arr = classMap.get(cls) || [];
    arr.push(st);
    classMap.set(cls, arr);
  }
  const classRows: (string | number)[][] = Array.from(classMap.entries()).map(([cls, list]) => {
    const uids = new Set(list.map((s) => s.uid));
    const clsPractice = practiceAttempts.filter((a) => uids.has(a.studentUid));
    const clsExams = examAttempts.filter((a) => uids.has(a.studentUid));
    const participatedUids = new Set([
      ...clsPractice.map((a) => a.studentUid),
      ...clsExams.map((a) => a.studentUid),
    ]);
    let belowTarget = 0;
    let accSum = 0;
    let accCount = 0;
    for (const st of list) {
      const pL = clsPractice.filter((a) => a.studentUid === st.uid);
      const eL = clsExams.filter((a) => a.studentUid === st.uid);
      const q = pL.reduce((s, a) => s + a.totalQuestions, 0) + eL.reduce((s, a) => s + a.totalQuestions, 0);
      const c = pL.reduce((s, a) => s + a.correctCount, 0) + eL.reduce((s, a) => s + a.correctCount, 0);
      if (q > 0) {
        const rate = (c / q) * 100;
        accSum += rate;
        accCount++;
        if (rate < 50) belowTarget++;
      }
    }
    const avgMock =
      clsExams.length > 0
        ? Number((clsExams.reduce((s, e) => s + e.score, 0) / clsExams.length).toFixed(2))
        : 0;
    return [
      cls,
      list.length,
      participatedUids.size,
      list.length - participatedUids.size,
      belowTarget,
      accCount > 0 ? Number((accSum / accCount).toFixed(1)) : 0,
      avgMock,
      clsPractice.length,
      clsExams.length,
    ];
  });

  // 5. THONG_KE_CHU_DE
  const topicAgg = new Map<string, { subject: string; topic: string; sessions: number; totalQ: number; correctQ: number }>();
  for (const a of practiceAttempts) {
    const key = `${a.subject}__${a.topicName}`;
    const cur = topicAgg.get(key) || {
      subject: a.subject,
      topic: a.topicName || 'Tổng hợp',
      sessions: 0,
      totalQ: 0,
      correctQ: 0,
    };
    cur.sessions += 1;
    cur.totalQ += a.totalQuestions;
    cur.correctQ += a.correctCount;
    topicAgg.set(key, cur);
  }
  for (const e of examAttempts) {
    for (const tb of e.topicBreakdown || []) {
      const key = `${e.subject}__${tb.topicName}`;
      const cur = topicAgg.get(key) || {
        subject: e.subject,
        topic: tb.topicName,
        sessions: 0,
        totalQ: 0,
        correctQ: 0,
      };
      cur.sessions += 1;
      cur.totalQ += tb.total;
      cur.correctQ += tb.correct;
      topicAgg.set(key, cur);
    }
  }
  const topicRows: (string | number)[][] = Array.from(topicAgg.values()).map((t) => {
    const acc = t.totalQ > 0 ? Number(((t.correctQ / t.totalQ) * 100).toFixed(1)) : 0;
    const label = acc >= 80 ? 'Đã vững' : acc >= 55 ? 'Cần củng cố' : 'Còn yếu — cần ôn lại';
    return [t.subject, t.topic, t.sessions, t.totalQ, t.correctQ, acc, label];
  });

  return {
    DANH_SACH_HOC_SINH: studentRows,
    KET_QUA_LUYEN_TAP: practiceRows,
    KET_QUA_LUYEN_DE: examRows,
    TONG_HOP_LOP: classRows,
    THONG_KE_CHU_DE: topicRows,
  };
}

export function downloadFiveSheetExcel(report: FiveSheetReport, filenamePrefix = 'Bao_Cao_On_Tap_THCS_Le_Quy_Don') {
  const wb = XLSX.utils.book_new();
  const headers: Record<keyof FiveSheetReport, string[]> = {
    DANH_SACH_HOC_SINH: [
      'Mã học sinh', 'Họ và tên', 'Lớp', 'Môn học', 'Chủ đề đã luyện tập',
      'Dạng bài đã hoàn thành', 'Tổng số câu đã làm', 'Số câu đúng', 'Số câu sai',
      'Tỷ lệ chính xác (%)', 'Điểm số TB', 'Số lần luyện tập', 'Số đề đã hoàn thành',
      'Điểm từng đề', 'Thời gian học tập (phút)', 'Thời điểm hoạt động gần nhất',
    ],
    KET_QUA_LUYEN_TAP: [
      'Thời điểm', 'Mã học sinh', 'Họ và tên', 'Lớp', 'Môn học',
      'Chủ đề đã luyện tập', 'Dạng bài', 'Mức độ', 'Tổng số câu',
      'Số câu đúng', 'Số câu sai', 'Tỷ lệ chính xác (%)', 'Điểm số', 'Thời gian làm (giây)',
    ],
    KET_QUA_LUYEN_DE: [
      'Thời điểm', 'Mã học sinh', 'Họ và tên', 'Lớp', 'Môn học',
      'Tên đề ôn tập', 'Chế độ', 'Tổng số câu', 'Số câu đúng', 'Số câu sai',
      'Tỷ lệ chính xác (%)', 'Điểm số', 'Thang điểm', 'Thời gian làm (giây)',
    ],
    TONG_HOP_LOP: [
      'Lớp', 'Tổng số học sinh', 'Số HS đã tham gia', 'Số HS chưa tham gia',
      'Số HS chưa đạt (<50%)', 'Tỷ lệ chính xác TB (%)', 'Điểm kiểm tra thử TB',
      'Tổng lượt luyện tập', 'Tổng lượt làm đề',
    ],
    THONG_KE_CHU_DE: [
      'Môn học', 'Chủ đề', 'Số lượt luyện tập', 'Tổng số câu đã làm',
      'Số câu đúng', 'Tỷ lệ chính xác (%)', 'Đánh giá mức độ vững',
    ],
  };

  (Object.keys(headers) as Array<keyof FiveSheetReport>).forEach((sheetKey) => {
    const aoa = [headers[sheetKey], ...report[sheetKey]];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, sheetKey);
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `${filenamePrefix}_${dateTag}.xlsx`);
}
