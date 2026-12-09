import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  FileSpreadsheet,
  FolderKanban,
  GraduationCap,
  LogOut,
  Upload,
} from 'lucide-react';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import { Course, ExamAttempt, PracticeAttempt, UserProfile } from '../../types';
import { db, getAuthHeader, handleFirestoreError, OperationType } from '../../firebase';
import { MatrixUploaderWizard } from './MatrixUploaderWizard';
import { ContentManager } from './ContentManager';
import { ClassAnalyticsPanel } from './ClassAnalyticsPanel';
import { GoogleSheetsPanel } from './GoogleSheetsPanel';

const EMBLEM_IMG = '/src/assets/images/school_emblem_lqd_1796784706335.jpg';

type TeacherTab = 'matrix' | 'content' | 'analytics' | 'sheets';

interface TeacherPortalProps {
  profile: UserProfile;
  courses: Course[];
  onRefreshCourses: () => Promise<void>;
  onSwitchToStudent: () => void;
  onSignOut: () => Promise<void>;
}

export const TeacherPortal: React.FC<TeacherPortalProps> = ({
  profile,
  courses,
  onRefreshCourses,
  onSwitchToStudent,
  onSignOut,
}) => {
  const [tab, setTab] = useState<TeacherTab>(courses.length > 0 ? 'content' : 'matrix');
  const [selectedCourseId, setSelectedCourseId] = useState<string>(courses[0]?.id || '');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [practiceAttempts, setPracticeAttempts] = useState<PracticeAttempt[]>([]);
  const [examAttempts, setExamAttempts] = useState<ExamAttempt[]>([]);
  const [emblemErr, setEmblemErr] = useState(false);

  const loadAnalyticsData = async () => {
    try {
      const [uSnap, pSnap, eSnap, aSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(300))),
        getDocs(query(collection(db, 'practiceAttempts'), limit(500))),
        getDocs(query(collection(db, 'examAttempts'), limit(500))),
        getDocs(query(collection(db, 'admins'), limit(100))),
      ]);
      const uList = uSnap.docs.map((d) => d.data() as UserProfile);
      const pList = pSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PracticeAttempt, 'id'>) }));
      const eList = eSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ExamAttempt, 'id'>) }));
      pList.sort((a, b) => (b.completedAt?.toMillis?.() || 0) - (a.completedAt?.toMillis?.() || 0));
      eList.sort((a, b) => (b.completedAt?.toMillis?.() || 0) - (a.completedAt?.toMillis?.() || 0));
      setUsers(uList);
      setPracticeAttempts(pList);
      setExamAttempts(eList);

      // Sync authorized teacher UIDs to Express middleware
      const adminUids = aSnap.docs.map((d) => d.id);
      const headers = await getAuthHeader();
      void fetch('/api/admin/sync-teachers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ teacherUids: adminUids }),
      }).catch(() => {});
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'users');
    }
  };

  useEffect(() => {
    void loadAnalyticsData();
  }, []);

  useEffect(() => {
    if (!selectedCourseId && courses.length > 0) {
      setSelectedCourseId(courses[0].id);
    }
  }, [courses, selectedCourseId]);

  const sidebarItems: Array<{ id: TeacherTab; label: string; icon: React.ReactNode }> = [
    { id: 'matrix', label: 'Phân tích Ma trận', icon: <Upload className="w-4 h-4" /> },
    { id: 'content', label: 'Quản lý Nội dung & Đề', icon: <FolderKanban className="w-4 h-4" /> },
    { id: 'analytics', label: 'Thống kê Lớp & HS', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'sheets', label: 'Kết nối Google Sheets', icon: <FileSpreadsheet className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col lg:flex-row">
      {/* Left Sidebar (Desktop) */}
      <aside className="w-full lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col shrink-0">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-3">
          {!emblemErr ? (
            <img
              src={EMBLEM_IMG}
              alt="THCS Lê Quý Đôn"
              referrerPolicy="no-referrer"
              onError={() => setEmblemErr(true)}
              className="w-8 h-8 rounded-lg object-cover border border-slate-200"
            />
          ) : (
            <div className="w-8 h-8 rounded-lg bg-[#1D4ED8] text-white flex items-center justify-center text-xs font-bold">
              LQD
            </div>
          )}
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 truncate">Quản trị Giáo viên</p>
            <p className="text-xs text-slate-500 truncate">THCS Lê Quý Đôn</p>
          </div>
        </div>

        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
          {sidebarItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                tab === item.id
                  ? 'bg-blue-50 text-[#1D4ED8]'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </nav>

        <div className="mt-auto p-4 border-t border-slate-200 space-y-2 hidden lg:block">
          <div className="text-xs text-slate-500 mb-3">
            <p className="font-semibold text-slate-800 truncate">{profile.fullName}</p>
            <p className="truncate">{profile.email}</p>
          </div>
          <button
            onClick={onSwitchToStudent}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            <GraduationCap className="w-4 h-4" />
            Xem giao diện Học sinh
          </button>
          <button
            onClick={onSignOut}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Đăng xuất
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="text-sm text-slate-600 flex items-center gap-2 truncate">
            <BookOpen className="w-4 h-4 text-[#1D4ED8] shrink-0" />
            <span className="font-semibold text-slate-900 truncate">
              ÔN TẬP THÔNG MINH – THCS LÊ QUÝ ĐÔN
            </span>
            <span className="hidden sm:inline text-slate-300">/</span>
            <span className="hidden sm:inline truncate">
              {sidebarItems.find((i) => i.id === tab)?.label}
            </span>
          </div>

          <div className="flex items-center gap-2 lg:hidden shrink-0">
            <button
              onClick={onSwitchToStudent}
              className="px-3 py-1.5 bg-slate-900 text-white text-xs font-semibold rounded-lg"
            >
              Giao diện HS
            </button>
            <button
              onClick={onSignOut}
              className="px-3 py-1.5 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg"
            >
              Đăng xuất
            </button>
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto p-6 sm:p-8">
          {tab === 'matrix' && (
            <MatrixUploaderWizard
              profile={profile}
              onCourseCreated={async (newCourseId) => {
                await onRefreshCourses();
                setSelectedCourseId(newCourseId);
                setTab('content');
              }}
            />
          )}

          {tab === 'content' && (
            <ContentManager
              courses={courses}
              selectedCourseId={selectedCourseId}
              onSelectCourse={setSelectedCourseId}
              onCoursesChanged={onRefreshCourses}
            />
          )}

          {tab === 'analytics' && (
            <ClassAnalyticsPanel
              currentTeacherUid={profile.uid}
              users={users}
              courses={courses}
              practiceAttempts={practiceAttempts}
              examAttempts={examAttempts}
              onRefreshData={loadAnalyticsData}
            />
          )}

          {tab === 'sheets' && (
            <GoogleSheetsPanel
              teacherUid={profile.uid}
              users={users}
              courses={courses}
              practiceAttempts={practiceAttempts}
              examAttempts={examAttempts}
            />
          )}
        </main>
      </div>
    </div>
  );
};
