import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Search,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Course, ExamAttempt, PracticeAttempt, UserProfile } from '../../types';
import { buildFiveSheetReport, downloadFiveSheetExcel } from '../../utils/excelExport';
import { BOOTSTRAPPED_TEACHER_EMAIL, db, handleFirestoreError, OperationType } from '../../firebase';

interface ClassAnalyticsPanelProps {
  currentTeacherUid: string;
  users: UserProfile[];
  courses: Course[];
  practiceAttempts: PracticeAttempt[];
  examAttempts: ExamAttempt[];
  onRefreshData: () => Promise<void>;
}

export const ClassAnalyticsPanel: React.FC<ClassAnalyticsPanelProps> = ({
  currentTeacherUid,
  users,
  courses,
  practiceAttempts,
  examAttempts,
  onRefreshData,
}) => {
  const [selectedClass, setSelectedClass] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedStudentUid, setSelectedStudentUid] = useState<string | null>(null);
  const [roleFeedback, setRoleFeedback] = useState('');

  const students = useMemo(() => users.filter((u) => u.role === 'student'), [users]);
  const classNames = useMemo(
    () => Array.from(new Set(students.map((s) => s.className).filter(Boolean))).sort(),
    [students],
  );

  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      if (selectedClass !== 'all' && s.className !== selectedClass) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        return (
          s.fullName.toLowerCase().includes(q) ||
          s.studentCode.toLowerCase().includes(q) ||
          s.className.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [students, selectedClass, searchTerm]);

  const studentStats = useMemo(() => {
    return filteredStudents.map((st) => {
      const pLogs = practiceAttempts.filter((a) => a.studentUid === st.uid);
      const eLogs = examAttempts.filter((a) => a.studentUid === st.uid);
      const totalQ =
        pLogs.reduce((s, a) => s + a.totalQuestions, 0) +
        eLogs.reduce((s, a) => s + a.totalQuestions, 0);
      const correctQ =
        pLogs.reduce((s, a) => s + a.correctCount, 0) +
        eLogs.reduce((s, a) => s + a.correctCount, 0);
      const acc = totalQ > 0 ? Math.round((correctQ / totalQ) * 100) : 0;
      const avgExam =
        eLogs.length > 0
          ? Number((eLogs.reduce((s, e) => s + e.score, 0) / eLogs.length).toFixed(2))
          : null;
      const participated = pLogs.length > 0 || eLogs.length > 0;
      const needsHelp = participated && acc < 50;
      return {
        student: st,
        practiceCount: pLogs.length,
        examCount: eLogs.length,
        totalQ,
        correctQ,
        wrongQ: Math.max(0, totalQ - correctQ),
        accuracy: acc,
        avgExam,
        participated,
        needsHelp,
        pLogs,
        eLogs,
      };
    });
  }, [filteredStudents, practiceAttempts, examAttempts]);

  const classKpis = useMemo(() => {
    const total = studentStats.length;
    const participated = studentStats.filter((s) => s.participated).length;
    const notParticipated = total - participated;
    const belowTarget = studentStats.filter((s) => s.needsHelp).length;
    const activeOnes = studentStats.filter((s) => s.totalQ > 0);
    const avgAcc =
      activeOnes.length > 0
        ? Math.round(activeOnes.reduce((s, a) => s + a.accuracy, 0) / activeOnes.length)
        : 0;
    return { total, participated, notParticipated, belowTarget, avgAcc };
  }, [studentStats]);

  // Topic weakness chart across class
  const topicStats = useMemo(() => {
    const allowedUids = new Set(filteredStudents.map((s) => s.uid));
    const map = new Map<string, { name: string; correct: number; total: number }>();
    practiceAttempts
      .filter((a) => allowedUids.has(a.studentUid))
      .forEach((a) => {
        const key = a.topicName || 'Tổng hợp';
        const cur = map.get(key) || { name: key, correct: 0, total: 0 };
        cur.correct += a.correctCount;
        cur.total += a.totalQuestions;
        map.set(key, cur);
      });
    examAttempts
      .filter((e) => allowedUids.has(e.studentUid))
      .forEach((e) => {
        (e.topicBreakdown || []).forEach((tb) => {
          const cur = map.get(tb.topicName) || { name: tb.topicName, correct: 0, total: 0 };
          cur.correct += tb.correct;
          cur.total += tb.total;
          map.set(tb.topicName, cur);
        });
      });
    return Array.from(map.values())
      .map((item) => ({
        ...item,
        accuracy: item.total > 0 ? Math.round((item.correct / item.total) * 100) : 0,
      }))
      .sort((a, b) => a.accuracy - b.accuracy);
  }, [filteredStudents, practiceAttempts, examAttempts]);

  const handleExportExcel = () => {
    const report = buildFiveSheetReport(
      filteredStudents,
      practiceAttempts,
      examAttempts,
      courses[0]?.subject || 'Tất cả môn',
    );
    downloadFiveSheetExcel(report);
  };

  const handleToggleTeacherRole = async (u: UserProfile) => {
    if (u.email.toLowerCase() === BOOTSTRAPPED_TEACHER_EMAIL.toLowerCase()) {
      setRoleFeedback('Không thể thay đổi quyền của tài khoản Quản trị chính.');
      return;
    }
    const promoting = u.role !== 'teacher';
    try {
      if (promoting) {
        await setDoc(doc(db, 'admins', u.uid), {
          uid: u.uid,
          email: u.email,
          displayName: u.fullName,
          addedBy: currentTeacherUid,
          createdAt: serverTimestamp(),
        });
      } else {
        await deleteDoc(doc(db, 'admins', u.uid));
      }
      await updateDoc(doc(db, 'users', u.uid), {
        role: promoting ? 'teacher' : 'student',
        updatedAt: serverTimestamp(),
      });
      await onRefreshData();
      setRoleFeedback(
        promoting
          ? `Đã cấp quyền Giáo viên cho ${u.fullName}.`
          : `Đã chuyển ${u.fullName} về vai trò Học sinh.`,
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${u.uid}`);
    }
  };

  const selectedDetail = studentStats.find((s) => s.student.uid === selectedStudentUid) || null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Thống kê Lớp học &amp; Quản lý Học sinh</h1>
          <p className="text-sm text-slate-600 mt-1">
            Theo dõi sát kết quả từng học sinh, phát hiện chủ đề còn yếu và xuất báo cáo Excel 5 trang tính.
          </p>
        </div>

        <button
          onClick={handleExportExcel}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-emerald-700 cursor-pointer"
        >
          <Download className="w-4 h-4" />
          Xuất báo cáo Excel (5 trang tính)
        </button>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <label className="text-xs font-semibold text-slate-600">Lọc theo lớp:</label>
          <select
            value={selectedClass}
            onChange={(e) => setSelectedClass(e.target.value)}
            className="text-sm border border-slate-300 rounded-lg px-3 py-1.5 bg-white"
          >
            <option value="all">Tất cả các lớp ({students.length} HS)</option>
            {classNames.map((cls) => (
              <option key={cls} value={cls}>
                Lớp {cls}
              </option>
            ))}
          </select>
        </div>

        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Tìm theo tên hoặc mã học sinh..."
            className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-lg"
          />
        </div>
      </div>

      {/* 5 Class KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Tổng số học sinh</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">{classKpis.total}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Đã tham gia ôn tập</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#059669] mt-1">{classKpis.participated}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Chưa tham gia</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-amber-600 mt-1">{classKpis.notParticipated}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Chưa đạt (&lt;50%)</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-rose-700 mt-1">{classKpis.belowTarget}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Chính xác TB lớp</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#1D4ED8] mt-1">{classKpis.avgAcc}%</p>
        </div>
      </div>

      {/* Weak Topics Detection Chart */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            Phân tích tỷ lệ chính xác theo Chủ đề (Phát hiện chủ đề học sinh còn yếu)
          </h2>
        </div>
        {topicStats.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center">
            Chưa có lượt làm bài nào của học sinh để phân tích chủ đề.
          </p>
        ) : (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topicStats}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="accuracy" name="Tỷ lệ chính xác (%)" fill="#1D4ED8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Detailed Student Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-[#1D4ED8]" />
            Danh sách kết quả học sinh ({studentStats.length})
          </h2>
        </div>
        {studentStats.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">
            Chưa có học sinh nào đăng nhập. Gửi đường dẫn ứng dụng cho học sinh để bắt đầu theo dõi.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Mã HS</th>
                  <th className="text-left px-4 py-3 font-semibold">Họ và tên</th>
                  <th className="text-left px-3 py-3 font-semibold">Lớp</th>
                  <th className="text-right px-3 py-3 font-semibold">Số câu làm</th>
                  <th className="text-right px-3 py-3 font-semibold">Chính xác</th>
                  <th className="text-right px-3 py-3 font-semibold">Lượt luyện</th>
                  <th className="text-right px-3 py-3 font-semibold">Số đề</th>
                  <th className="text-right px-3 py-3 font-semibold">Điểm đề TB</th>
                  <th className="text-left px-4 py-3 font-semibold">Trạng thái</th>
                  <th className="text-right px-4 py-3 font-semibold">Chi tiết</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {studentStats.map((row) => (
                  <tr key={row.student.uid} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-xs text-slate-700">{row.student.studentCode}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{row.student.fullName}</td>
                    <td className="px-3 py-3 text-slate-600">{row.student.className}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">{row.totalQ}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold">
                      {row.participated ? `${row.accuracy}%` : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">{row.practiceCount}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">{row.examCount}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums font-bold text-[#1D4ED8]">
                      {row.avgExam !== null ? row.avgExam : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold">
                      {!row.participated ? (
                        <span className="text-amber-700">Chưa tham gia</span>
                      ) : row.needsHelp ? (
                        <span className="text-rose-700">Chưa đạt (&lt;50%)</span>
                      ) : (
                        <span className="text-[#059669]">Đạt yêu cầu</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() =>
                          setSelectedStudentUid(
                            selectedStudentUid === row.student.uid ? null : row.student.uid,
                          )
                        }
                        className="text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                      >
                        {selectedStudentUid === row.student.uid ? 'Đóng' : 'Xem tiến bộ'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Selected Student Progress Detail */}
      {selectedDetail && (
        <div className="bg-white border border-blue-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Hồ sơ chi tiết: {selectedDetail.student.fullName} ({selectedDetail.student.studentCode})
              </h3>
              <p className="text-xs text-slate-500">
                Lớp {selectedDetail.student.className} · Email: {selectedDetail.student.email}
              </p>
            </div>
            <button
              onClick={() => setSelectedStudentUid(null)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              Đóng hồ sơ
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
            <div>
              <p className="font-semibold text-slate-800 mb-2">
                Lịch sử luyện tập gần nhất ({selectedDetail.pLogs.length})
              </p>
              {selectedDetail.pLogs.length === 0 ? (
                <p className="text-xs text-slate-500">Chưa có phiên luyện tập.</p>
              ) : (
                <ul className="space-y-1.5 text-xs">
                  {selectedDetail.pLogs.slice(0, 8).map((p) => (
                    <li key={p.id} className="p-2.5 bg-slate-50 rounded-lg flex justify-between gap-2">
                      <span className="truncate">{p.topicName} — {p.problemTypeName}</span>
                      <span className="font-mono font-semibold shrink-0">
                        {p.correctCount}/{p.totalQuestions} ({p.accuracyPercent}%)
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <p className="font-semibold text-slate-800 mb-2">
                Kết quả các đề đã làm ({selectedDetail.eLogs.length})
              </p>
              {selectedDetail.eLogs.length === 0 ? (
                <p className="text-xs text-slate-500">Chưa hoàn thành đề ôn tập nào.</p>
              ) : (
                <ul className="space-y-1.5 text-xs">
                  {selectedDetail.eLogs.slice(0, 8).map((e) => (
                    <li key={e.id} className="p-2.5 bg-slate-50 rounded-lg flex justify-between gap-2">
                      <span className="truncate">
                        {e.examTitle} ({e.mode === 'mock_test' ? 'Thi thử' : 'Luyện tập'})
                      </span>
                      <span className="font-mono font-bold text-[#1D4ED8] shrink-0">
                        {e.score}/{e.maxScore}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Teacher Account Role Delegation */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-[#1D4ED8]" />
            Phân quyền tài khoản Giáo viên &amp; Học sinh
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Khi giáo viên đồng nghiệp đăng nhập bằng Google lần đầu, quản trị viên có thể cấp quyền
            Giáo viên ngay tại đây.
          </p>
        </div>

        {roleFeedback && (
          <p className="text-xs font-semibold text-[#1D4ED8]">{roleFeedback}</p>
        )}

        <div className="divide-y divide-slate-100 text-sm">
          {users.map((u) => (
            <div key={u.uid} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-slate-900">
                  {u.fullName}{' '}
                  <span className="text-xs font-normal text-slate-500">({u.email})</span>
                </p>
                <p className="text-xs text-slate-500">
                  Vai trò hiện tại: <strong>{u.role === 'teacher' ? 'Giáo viên' : 'Học sinh'}</strong> · Lớp/Tổ: {u.className}
                </p>
              </div>
              {u.email.toLowerCase() !== BOOTSTRAPPED_TEACHER_EMAIL.toLowerCase() && (
                <button
                  onClick={() => handleToggleTeacherRole(u)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {u.role === 'teacher' ? 'Thu hồi quyền GV' : 'Cấp quyền Giáo viên'}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
