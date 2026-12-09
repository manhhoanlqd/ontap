import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileText,
  Layers,
  LogOut,
  Play,
  RotateCcw,
  Shield,
  Target,
  TrendingUp,
} from 'lucide-react';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BADGE_CATALOG,
  Course,
  DIFFICULTY_LABELS,
  DifficultyLevel,
  Exam,
  ExamAttempt,
  PracticeAttempt,
  ProblemType,
  Question,
  Topic,
  UserProfile,
} from '../../types';
import { db, getAuthHeader, handleFirestoreError, OperationType } from '../../firebase';
import { MathText } from '../MathText';
import { PracticeEngine } from './PracticeEngine';
import { ExamEngine } from './ExamEngine';
import { computeEarnedBadges } from '../../utils/grading';

const EMBLEM_IMG = '/src/assets/images/school_emblem_lqd_1796784706335.jpg';

type StudentSection = 'home' | 'map' | 'knowledge' | 'types' | 'exams' | 'results';

interface StudentPortalProps {
  profile: UserProfile;
  isTeacher: boolean;
  courses: Course[];
  onProfileUpdated: (updated: UserProfile) => void;
  onSwitchToTeacher?: () => void;
  onSignOut: () => Promise<void>;
}

export const StudentPortal: React.FC<StudentPortalProps> = ({
  profile,
  isTeacher,
  courses,
  onProfileUpdated,
  onSwitchToTeacher,
  onSignOut,
}) => {
  const [section, setSection] = useState<StudentSection>('home');
  const [selectedCourseId, setSelectedCourseId] = useState<string>(
    profile.activeCourseId && courses.some((c) => c.id === profile.activeCourseId)
      ? profile.activeCourseId
      : courses[0]?.id || '',
  );

  const [topics, setTopics] = useState<Topic[]>([]);
  const [problemTypes, setProblemTypes] = useState<ProblemType[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [practiceAttempts, setPracticeAttempts] = useState<PracticeAttempt[]>([]);
  const [examAttempts, setExamAttempts] = useState<ExamAttempt[]>([]);
  const [loadingCourse, setLoadingCourse] = useState(false);

  const [activeTopicId, setActiveTopicId] = useState<string>('');
  const [selectedTypeId, setSelectedTypeId] = useState<string>('all');
  const [selectedDifficulty, setSelectedDifficulty] = useState<string>('all');
  const [emblemErr, setEmblemErr] = useState(false);

  // Active Practice or Exam Session
  const [practiceSession, setPracticeSession] = useState<{
    title: string;
    subtitle: string;
    topicId: string;
    topicName: string;
    problemTypeId: string;
    problemTypeName: string;
    difficultyLabel: string;
    questions: Question[];
  } | null>(null);

  const [examSession, setExamSession] = useState<{
    exam: Exam;
    mode: 'practice' | 'mock_test';
  } | null>(null);

  useEffect(() => {
    if (!selectedCourseId && courses.length > 0) {
      setSelectedCourseId(courses[0].id);
    }
  }, [courses, selectedCourseId]);

  const activeCourse = useMemo(
    () => courses.find((c) => c.id === selectedCourseId) || courses[0] || null,
    [courses, selectedCourseId],
  );

  // Load student's own attempts (strictly scoped by studentUid == profile.uid)
  useEffect(() => {
    let mounted = true;
    const loadAttempts = async () => {
      try {
        const pQuery = query(
          collection(db, 'practiceAttempts'),
          where('studentUid', '==', profile.uid),
          limit(100),
        );
        const eQuery = query(
          collection(db, 'examAttempts'),
          where('studentUid', '==', profile.uid),
          limit(100),
        );
        const [pSnap, eSnap] = await Promise.all([getDocs(pQuery), getDocs(eQuery)]);
        if (!mounted) return;
        const pList = pSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PracticeAttempt, 'id'>) }));
        const eList = eSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ExamAttempt, 'id'>) }));
        pList.sort((a, b) => (b.completedAt?.toMillis?.() || 0) - (a.completedAt?.toMillis?.() || 0));
        eList.sort((a, b) => (b.completedAt?.toMillis?.() || 0) - (a.completedAt?.toMillis?.() || 0));
        setPracticeAttempts(pList);
        setExamAttempts(eList);
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'practiceAttempts');
      }
    };
    void loadAttempts();
    return () => {
      mounted = false;
    };
  }, [profile.uid]);

  // Load active course subcollections
  useEffect(() => {
    if (!activeCourse) {
      setTopics([]);
      setProblemTypes([]);
      setQuestions([]);
      setExams([]);
      return;
    }
    let mounted = true;
    const loadCourseData = async () => {
      setLoadingCourse(true);
      try {
        const cid = activeCourse.id;
        const topicQ = isTeacher
          ? query(collection(db, `courses/${cid}/topics`), orderBy('orderIndex', 'asc'), limit(50))
          : query(
              collection(db, `courses/${cid}/topics`),
              where('published', '==', true),
              limit(50),
            );
        const typeQ = isTeacher
          ? query(collection(db, `courses/${cid}/problemTypes`), orderBy('orderIndex', 'asc'), limit(60))
          : query(
              collection(db, `courses/${cid}/problemTypes`),
              where('published', '==', true),
              limit(60),
            );
        const qQuery = isTeacher
          ? query(collection(db, `courses/${cid}/questions`), limit(300))
          : query(
              collection(db, `courses/${cid}/questions`),
              where('published', '==', true),
              where('approved', '==', true),
              limit(300),
            );
        const exQuery = isTeacher
          ? query(collection(db, `courses/${cid}/exams`), limit(30))
          : query(
              collection(db, `courses/${cid}/exams`),
              where('published', '==', true),
              limit(30),
            );

        const [tSnap, ptSnap, qSnap, exSnap] = await Promise.all([
          getDocs(topicQ),
          getDocs(typeQ),
          getDocs(qQuery),
          getDocs(exQuery),
        ]);
        if (!mounted) return;

        const tList = tSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Topic, 'id'>) }))
          .sort((a, b) => a.orderIndex - b.orderIndex);
        const ptList = ptSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ProblemType, 'id'>) }))
          .sort((a, b) => a.orderIndex - b.orderIndex);
        const qList = qSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Question, 'id'>) }));
        const exList = exSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Exam, 'id'>) }))
          .sort((a, b) => a.examNumber - b.examNumber);

        setTopics(tList);
        setProblemTypes(ptList);
        setQuestions(qList);
        setExams(exList);
        if (tList.length > 0) setActiveTopicId(tList[0].id);
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, `courses/${activeCourse.id}`);
      } finally {
        if (mounted) setLoadingCourse(false);
      }
    };
    void loadCourseData();
    return () => {
      mounted = false;
    };
  }, [activeCourse?.id, isTeacher]);

  const coursePracticeAttempts = useMemo(
    () => (activeCourse ? practiceAttempts.filter((a) => a.courseId === activeCourse.id) : practiceAttempts),
    [practiceAttempts, activeCourse],
  );
  const courseExamAttempts = useMemo(
    () => (activeCourse ? examAttempts.filter((a) => a.courseId === activeCourse.id) : examAttempts),
    [examAttempts, activeCourse],
  );

  // Compute student home KPIs from real persisted data
  const completedTopicsInCourse = useMemo(
    () => topics.filter((t) => (profile.completedTopicIds || []).includes(t.id)).length,
    [topics, profile.completedTopicIds],
  );
  const progressPercent = useMemo(() => {
    const totalUnits = topics.length + problemTypes.length;
    if (totalUnits === 0) return 0;
    const doneTopics = topics.filter((t) => (profile.completedTopicIds || []).includes(t.id)).length;
    const doneTypes = problemTypes.filter((pt) => (profile.completedProblemTypeIds || []).includes(pt.id)).length;
    return Math.min(100, Math.round(((doneTopics + doneTypes) / totalUnits) * 100));
  }, [topics, problemTypes, profile.completedTopicIds, profile.completedProblemTypeIds]);

  const accuracyRate = useMemo(() => {
    if (!profile.totalAttempted) return 0;
    return Math.round((profile.totalCorrect / profile.totalAttempted) * 100);
  }, [profile.totalAttempted, profile.totalCorrect]);

  // All wrong question IDs recorded in previous sessions for "Làm lại câu đã sai"
  const wrongQuestionIdSet = useMemo(() => {
    const set = new Set<string>();
    coursePracticeAttempts.forEach((a) => (a.wrongQuestionIds || []).forEach((id) => set.add(id)));
    return set;
  }, [coursePracticeAttempts]);

  // Topic mastery analytics for KHU VỰC 5
  const topicMastery = useMemo(() => {
    const map = new Map<string, { name: string; correct: number; total: number }>();
    coursePracticeAttempts.forEach((a) => {
      const key = a.topicName || 'Tổng hợp';
      const cur = map.get(key) || { name: key, correct: 0, total: 0 };
      cur.correct += a.correctCount;
      cur.total += a.totalQuestions;
      map.set(key, cur);
    });
    courseExamAttempts.forEach((e) => {
      (e.topicBreakdown || []).forEach((tb) => {
        const cur = map.get(tb.topicName) || { name: tb.topicName, correct: 0, total: 0 };
        cur.correct += tb.correct;
        cur.total += tb.total;
        map.set(tb.topicName, cur);
      });
    });
    return Array.from(map.values()).map((item) => ({
      ...item,
      accuracy: item.total > 0 ? Math.round((item.correct / item.total) * 100) : 0,
    }));
  }, [coursePracticeAttempts, courseExamAttempts]);

  const progressChartData = useMemo(() => {
    const combined = [
      ...coursePracticeAttempts.map((a) => ({
        ts: a.completedAt?.toMillis?.() || 0,
        label: a.topicName.slice(0, 14),
        score: a.score,
        accuracy: a.accuracyPercent,
      })),
      ...courseExamAttempts.map((e) => ({
        ts: e.completedAt?.toMillis?.() || 0,
        label: e.examTitle.slice(0, 14),
        score: e.maxScore > 0 ? Number(((e.score / e.maxScore) * 10).toFixed(2)) : e.score,
        accuracy: e.accuracyPercent,
      })),
    ].sort((a, b) => a.ts - b.ts);
    return combined.slice(-12).map((item, i) => ({
      lan: `Lần ${i + 1}`,
      diem: item.score,
      chinhXac: item.accuracy,
    }));
  }, [coursePracticeAttempts, courseExamAttempts]);

  const handleMarkTopicCompleted = async (topicId: string) => {
    const existing = new Set(profile.completedTopicIds || []);
    if (existing.has(topicId)) existing.delete(topicId);
    else existing.add(topicId);
    const updatedTopics = Array.from(existing).slice(0, 200);
    const tempProfile: UserProfile = {
      ...profile,
      completedTopicIds: updatedTopics,
    };
    const nextBadges = computeEarnedBadges(tempProfile, practiceAttempts, examAttempts);
    try {
      await updateDoc(doc(db, 'users', profile.uid), {
        completedTopicIds: updatedTopics,
        badges: nextBadges,
        updatedAt: serverTimestamp(),
      });
      onProfileUpdated({ ...tempProfile, badges: nextBadges });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${profile.uid}`);
    }
  };

  const handlePracticeComplete = async (summary: {
    topicId: string;
    topicName: string;
    problemTypeId: string;
    problemTypeName: string;
    difficulty: string;
    totalQuestions: number;
    correctCount: number;
    wrongCount: number;
    accuracyPercent: number;
    score: number;
    pointsEarned: number;
    durationSeconds: number;
    wrongQuestionIds: string[];
  }) => {
    if (!activeCourse) return;
    const attemptPayload = {
      studentUid: profile.uid,
      studentCode: profile.studentCode,
      studentName: profile.fullName,
      className: profile.className,
      courseId: activeCourse.id,
      subject: activeCourse.subject,
      topicId: summary.topicId,
      topicName: summary.topicName,
      problemTypeId: summary.problemTypeId,
      problemTypeName: summary.problemTypeName,
      difficulty: summary.difficulty,
      totalQuestions: summary.totalQuestions,
      correctCount: summary.correctCount,
      wrongCount: summary.wrongCount,
      accuracyPercent: summary.accuracyPercent,
      score: summary.score,
      pointsEarned: summary.pointsEarned,
      durationSeconds: summary.durationSeconds,
      wrongQuestionIds: summary.wrongQuestionIds,
      completedAt: serverTimestamp(),
    };

    try {
      const ref = await addDoc(collection(db, 'practiceAttempts'), attemptPayload);
      const nextAttempted = (profile.totalAttempted || 0) + summary.totalQuestions;
      const nextCorrect = (profile.totalCorrect || 0) + summary.correctCount;
      const nextPoints = (profile.totalPoints || 0) + summary.pointsEarned;
      const nextTypes = new Set(profile.completedProblemTypeIds || []);
      if (summary.problemTypeId && summary.accuracyPercent >= 60) {
        nextTypes.add(summary.problemTypeId);
      }
      const nextTopicIds = new Set(profile.completedTopicIds || []);
      if (summary.topicId && summary.accuracyPercent >= 70) {
        nextTopicIds.add(summary.topicId);
      }
      const tempProfile: UserProfile = {
        ...profile,
        totalPoints: nextPoints,
        totalAttempted: nextAttempted,
        totalCorrect: nextCorrect,
        completedProblemTypeIds: Array.from(nextTypes).slice(0, 300),
        completedTopicIds: Array.from(nextTopicIds).slice(0, 200),
      };
      const nextBadges = computeEarnedBadges(
        tempProfile,
        practiceAttempts,
        examAttempts,
        summary.accuracyPercent,
      );

      await updateDoc(doc(db, 'users', profile.uid), {
        totalPoints: nextPoints,
        totalAttempted: nextAttempted,
        totalCorrect: nextCorrect,
        completedProblemTypeIds: tempProfile.completedProblemTypeIds,
        completedTopicIds: tempProfile.completedTopicIds,
        badges: nextBadges,
        updatedAt: serverTimestamp(),
      });

      const localEntry = {
        ...attemptPayload,
        id: ref.id,
        completedAt: { toMillis: () => Date.now(), toDate: () => new Date() } as unknown as PracticeAttempt['completedAt'],
      };
      setPracticeAttempts((prev) => [localEntry, ...prev]);
      onProfileUpdated({ ...tempProfile, badges: nextBadges });

      // Automatically push to Google Sheets if teacher connected it
      const headers = await getAuthHeader();
      void fetch('/api/sheets/push-activity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          action: 'log_practice',
          ...attemptPayload,
        }),
      }).catch(() => {});
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'practiceAttempts');
    }
  };

  const handleExamComplete = async (result: {
    examId: string;
    examTitle: string;
    mode: 'practice' | 'mock_test';
    totalQuestions: number;
    correctCount: number;
    wrongCount: number;
    score: number;
    maxScore: number;
    accuracyPercent: number;
    durationSeconds: number;
    topicBreakdown: ExamAttempt['topicBreakdown'];
    difficultyBreakdown: ExamAttempt['difficultyBreakdown'];
    wrongQuestionIds: string[];
  }) => {
    if (!activeCourse) return;
    const payload = {
      studentUid: profile.uid,
      studentCode: profile.studentCode,
      studentName: profile.fullName,
      className: profile.className,
      courseId: activeCourse.id,
      subject: activeCourse.subject,
      examId: result.examId,
      examTitle: result.examTitle,
      mode: result.mode,
      totalQuestions: result.totalQuestions,
      correctCount: result.correctCount,
      wrongCount: result.wrongCount,
      score: result.score,
      maxScore: result.maxScore,
      accuracyPercent: result.accuracyPercent,
      durationSeconds: result.durationSeconds,
      topicBreakdown: result.topicBreakdown,
      difficultyBreakdown: result.difficultyBreakdown,
      wrongQuestionIds: result.wrongQuestionIds,
      completedAt: serverTimestamp(),
    };

    try {
      const ref = await addDoc(collection(db, 'examAttempts'), payload);
      const ptsGain = result.correctCount * 10 + (result.mode === 'mock_test' ? 40 : 20);
      const nextAttempted = (profile.totalAttempted || 0) + result.totalQuestions;
      const nextCorrect = (profile.totalCorrect || 0) + result.correctCount;
      const nextPoints = (profile.totalPoints || 0) + ptsGain;
      const scaled10 = result.maxScore > 0 ? (result.score / result.maxScore) * 10 : result.score;
      const tempProfile: UserProfile = {
        ...profile,
        totalPoints: nextPoints,
        totalAttempted: nextAttempted,
        totalCorrect: nextCorrect,
      };
      const nextBadges = computeEarnedBadges(
        tempProfile,
        practiceAttempts,
        examAttempts,
        result.accuracyPercent,
        scaled10,
        result.mode === 'mock_test',
      );

      await updateDoc(doc(db, 'users', profile.uid), {
        totalPoints: nextPoints,
        totalAttempted: nextAttempted,
        totalCorrect: nextCorrect,
        badges: nextBadges,
        updatedAt: serverTimestamp(),
      });

      const localEntry = {
        ...payload,
        id: ref.id,
        completedAt: { toMillis: () => Date.now(), toDate: () => new Date() } as unknown as ExamAttempt['completedAt'],
      };
      setExamAttempts((prev) => [localEntry, ...prev]);
      onProfileUpdated({ ...tempProfile, badges: nextBadges });

      const headers = await getAuthHeader();
      void fetch('/api/sheets/push-activity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          action: 'log_exam',
          ...payload,
        }),
      }).catch(() => {});
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'examAttempts');
    }
  };

  const activeTopic = topics.find((t) => t.id === activeTopicId) || topics[0] || null;

  const navItems: Array<{ id: StudentSection; label: string }> = [
    { id: 'home', label: 'Trang chủ' },
    { id: 'map', label: 'Bản đồ kiến thức' },
    { id: 'knowledge', label: 'Kiến thức cơ bản' },
    { id: 'types', label: 'Luyện dạng bài' },
    { id: 'exams', label: 'Luyện đề' },
    { id: 'results', label: 'Kết quả' },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 px-4 sm:px-8 py-3.5 flex items-center justify-between gap-6">
        <button
          onClick={() => {
            setPracticeSession(null);
            setExamSession(null);
            setSection('home');
          }}
          className="flex items-center gap-2.5 text-left shrink-0 cursor-pointer"
        >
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
          <span className="text-sm sm:text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            THCS Lê Quý Đôn
          </span>
        </button>

        <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-slate-600">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => {
                setPracticeSession(null);
                setExamSession(null);
                setSection(item.id);
              }}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                section === item.id && !practiceSession && !examSession
                  ? 'border-[#1D4ED8] text-[#1D4ED8] font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          {isTeacher && onSwitchToTeacher ? (
            <button
              onClick={onSwitchToTeacher}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              <Shield className="w-3.5 h-3.5" />
              Quản trị Giáo viên
            </button>
          ) : (
            <button
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Đăng xuất
            </button>
          )}
        </div>
      </header>

      {/* Mobile Navigation Bar */}
      <div className="lg:hidden bg-white border-b border-slate-200 px-4 py-2 overflow-x-auto flex items-center gap-2">
        {navItems.map((item) => (
          <button
            key={item.id}
            onClick={() => {
              setPracticeSession(null);
              setExamSession(null);
              setSection(item.id);
            }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
              section === item.id && !practiceSession && !examSession
                ? 'bg-[#1D4ED8] text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Course Selector Sub-Bar */}
      {courses.length > 0 && !practiceSession && !examSession && (
        <div className="bg-white border-b border-slate-200/80 px-4 sm:px-8 py-2.5">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <label className="text-xs font-semibold text-slate-500 whitespace-nowrap">
                Học phần ôn tập:
              </label>
              <select
                value={activeCourse?.id || ''}
                onChange={(e) => setSelectedCourseId(e.target.value)}
                className="text-sm font-semibold text-slate-900 bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {courses.map((c) => {
                  const titleLower = c.title.toLowerCase();
                  const hasMeta =
                    titleLower.includes(c.subject.toLowerCase()) &&
                    titleLower.includes(c.grade.toLowerCase());
                  const label = hasMeta ? c.title : `${c.title} (${c.subject} · ${c.grade})`;
                  return (
                    <option key={c.id} value={c.id}>
                      {label}
                    </option>
                  );
                })}
              </select>
            </div>
            {activeCourse && (
              <div className="text-xs text-slate-500 flex items-center gap-2">
                <span>{activeCourse.subject}</span>
                <span>·</span>
                <span>{activeCourse.grade}</span>
                <span>·</span>
                <span>{activeCourse.textbookSeries}</span>
                <span>·</span>
                <span>{activeCourse.examType}</span>
                <span>·</span>
                <span className="font-mono tabular-nums">{activeCourse.durationMinutes} phút</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Content Container */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-8 py-8">
        {courses.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-xl mx-auto">
            <BookOpen className="w-10 h-10 text-[#1D4ED8] mx-auto mb-3" />
            <h2 className="text-xl font-bold text-slate-900 mb-2">
              Chưa có học phần ôn tập nào được phát hành
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed mb-6">
              Giáo viên đang chuẩn bị ma trận đề kiểm tra, bản đồ kiến thức và ngân hàng bài tập. Khi
              giáo viên công bố học phần, nội dung sẽ xuất hiện ngay tại đây.
            </p>
            {isTeacher && onSwitchToTeacher && (
              <button
                onClick={onSwitchToTeacher}
                className="px-5 py-2.5 bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg hover:bg-blue-800 cursor-pointer"
              >
                Chuyển sang Quản trị Giáo viên để tải ma trận đề
              </button>
            )}
          </div>
        ) : practiceSession && activeCourse ? (
          <PracticeEngine
            course={activeCourse}
            title={practiceSession.title}
            subtitle={practiceSession.subtitle}
            topicId={practiceSession.topicId}
            topicName={practiceSession.topicName}
            problemTypeId={practiceSession.problemTypeId}
            problemTypeName={practiceSession.problemTypeName}
            difficultyLabel={practiceSession.difficultyLabel}
            questions={practiceSession.questions}
            answersVisible={activeCourse.answersPublished}
            onExit={() => setPracticeSession(null)}
            onReviewTopic={(tid) => {
              setPracticeSession(null);
              setActiveTopicId(tid);
              setSection('knowledge');
            }}
            onFinishSession={handlePracticeComplete}
          />
        ) : examSession && activeCourse ? (
          <ExamEngine
            course={activeCourse}
            exam={examSession.exam}
            mode={examSession.mode}
            answersVisible={activeCourse.answersPublished}
            onExit={() => setExamSession(null)}
            onCompleteExam={handleExamComplete}
          />
        ) : loadingCourse ? (
          <div className="space-y-4">
            <div className="h-28 bg-slate-200/70 rounded-xl animate-pulse" />
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="h-24 bg-slate-200/70 rounded-xl animate-pulse" />
              ))}
            </div>
          </div>
        ) : (
          <>
            {/* TRANG CHỦ HỌC SINH */}
            {section === 'home' && activeCourse && (
              <div className="space-y-7">
                <section className="bg-gradient-to-br from-[#0F2A5F] via-[#1D4ED8] to-[#1E40AF] border border-blue-700/60 rounded-2xl p-6 sm:p-8 text-white shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                  <div>
                    <p className="text-xs font-semibold text-sky-200 mb-2">
                      {activeCourse.subject} · {activeCourse.grade} · Lớp {profile.className} · Mã HS:{' '}
                      <span className="font-mono text-white">{profile.studentCode}</span>
                    </p>
                    <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight mb-2">
                      Xin chào, {profile.fullName}!
                    </h1>
                    <p className="text-sm text-blue-100 max-w-2xl leading-relaxed">
                      Học đúng trọng tâm – Luyện đúng dạng bài – Tự tin chinh phục điểm cao! Bộ sách:{' '}
                      <strong className="font-semibold text-white">{activeCourse.textbookSeries}</strong>.
                    </p>
                  </div>

                  <div className="w-full lg:w-72 shrink-0 bg-white/12 backdrop-blur-xs border border-white/25 rounded-xl p-4">
                    <div className="flex items-center justify-between text-xs font-semibold text-blue-100 mb-2">
                      <span>Tiến độ ôn tập học phần</span>
                      <span className="font-mono tabular-nums text-white font-bold">{progressPercent}%</span>
                    </div>
                    <div className="w-full h-2.5 bg-white/20 rounded-full overflow-hidden mb-3.5">
                      <div
                        className="h-full bg-emerald-400 rounded-full transition-all duration-300"
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                    <button
                      onClick={() => setSection('map')}
                      className="w-full py-2.5 px-4 bg-white text-[#1D4ED8] text-sm font-bold rounded-lg hover:bg-blue-50 transition-colors shadow-xs cursor-pointer"
                    >
                      Tiếp tục ôn tập ngay
                    </button>
                  </div>
                </section>

                {/* 4 KPI Strip */}
                <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-gradient-to-br from-blue-50 via-blue-50/70 to-white border-2 border-blue-200/90 rounded-2xl p-5 shadow-xs">
                    <div className="flex items-start justify-between gap-2 mb-3">
                      <p className="text-xs font-bold text-blue-900">Chủ đề cần hoàn thành</p>
                      <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                        <BookOpen className="w-4 h-4" />
                      </div>
                    </div>
                    <p className="text-3xl font-extrabold font-mono tabular-nums text-blue-950">
                      {completedTopicsInCourse}/{topics.length}
                    </p>
                    <p className="text-xs font-medium text-blue-800/85 mt-1.5">
                      {problemTypes.length} dạng bài trọng tâm
                    </p>
                  </div>

                  <div className="bg-gradient-to-br from-indigo-50 via-indigo-50/70 to-white border-2 border-indigo-200/90 rounded-2xl p-5 shadow-xs">
                    <div className="flex items-start justify-between gap-2 mb-3">
                      <p className="text-xs font-bold text-indigo-900">Số bài tập đã làm</p>
                      <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                        <CheckCircle2 className="w-4 h-4" />
                      </div>
                    </div>
                    <p className="text-3xl font-extrabold font-mono tabular-nums text-indigo-950">
                      {profile.totalAttempted || 0}
                    </p>
                    <p className="text-xs font-medium text-indigo-800/85 mt-1.5">
                      {courseExamAttempts.length} lượt luyện đề
                    </p>
                  </div>

                  <div className="bg-gradient-to-br from-emerald-50 via-emerald-50/70 to-white border-2 border-emerald-200/90 rounded-2xl p-5 shadow-xs">
                    <div className="flex items-start justify-between gap-2 mb-3">
                      <p className="text-xs font-bold text-emerald-900">Tỷ lệ trả lời đúng</p>
                      <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                        <TrendingUp className="w-4 h-4" />
                      </div>
                    </div>
                    <p className="text-3xl font-extrabold font-mono tabular-nums text-emerald-800">
                      {accuracyRate}%
                    </p>
                    <p className="text-xs font-medium text-emerald-800/85 mt-1.5">
                      {profile.totalCorrect || 0} câu chính xác
                    </p>
                  </div>

                  <div className="bg-gradient-to-br from-amber-50 via-amber-50/70 to-white border-2 border-amber-200/90 rounded-2xl p-5 shadow-xs">
                    <div className="flex items-start justify-between gap-2 mb-3">
                      <p className="text-xs font-bold text-amber-900">Điểm tích lũy</p>
                      <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs">
                        <Award className="w-4 h-4" />
                      </div>
                    </div>
                    <p className="text-3xl font-extrabold font-mono tabular-nums text-amber-900">
                      {profile.totalPoints || 0}
                    </p>
                    <p className="text-xs font-medium text-amber-800/85 mt-1.5">
                      {(profile.badges || []).length} huy hiệu đạt được
                    </p>
                  </div>
                </section>

                {/* Quick Access to the 4 Core Learning Modules */}
                <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  <button
                    onClick={() => setSection('map')}
                    className="group text-left bg-gradient-to-br from-sky-50 via-white to-blue-50/70 border-2 border-sky-200 hover:border-sky-400 rounded-2xl p-5 shadow-xs hover:shadow-md hover:-translate-y-0.5 transition-all duration-150 cursor-pointer flex flex-col justify-between"
                  >
                    <div>
                      <div className="w-11 h-11 rounded-xl bg-sky-600 text-white flex items-center justify-center shadow-xs mb-4">
                        <Layers className="w-5 h-5" />
                      </div>
                      <h3 className="text-base font-extrabold text-sky-950 mb-1.5">1. Bản đồ kiến thức</h3>
                      <p className="text-xs sm:text-[13px] text-slate-700 leading-relaxed">
                        Xem toàn cảnh {topics.length} chủ đề bám sát sách giáo khoa và tỷ trọng điểm.
                      </p>
                    </div>
                    <span className="mt-4 inline-flex items-center gap-1 text-xs font-bold text-sky-700 group-hover:translate-x-0.5 transition-transform">
                      Khám phá ngay
                      <ChevronRight className="w-3.5 h-3.5" />
                    </span>
                  </button>

                  <button
                    onClick={() => setSection('types')}
                    className="group text-left bg-gradient-to-br from-indigo-50 via-white to-violet-50/60 border-2 border-indigo-200 hover:border-indigo-400 rounded-2xl p-5 shadow-xs hover:shadow-md hover:-translate-y-0.5 transition-all duration-150 cursor-pointer flex flex-col justify-between"
                  >
                    <div>
                      <div className="w-11 h-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs mb-4">
                        <Target className="w-5 h-5" />
                      </div>
                      <h3 className="text-base font-extrabold text-indigo-950 mb-1.5">2. Luyện theo dạng bài</h3>
                      <p className="text-xs sm:text-[13px] text-slate-700 leading-relaxed">
                        Đủ {problemTypes.length} dạng bài trong ma trận kèm phương pháp giải và {questions.length} câu hỏi.
                      </p>
                    </div>
                    <span className="mt-4 inline-flex items-center gap-1 text-xs font-bold text-indigo-700 group-hover:translate-x-0.5 transition-transform">
                      Bắt đầu luyện tập
                      <ChevronRight className="w-3.5 h-3.5" />
                    </span>
                  </button>

                  <button
                    onClick={() => setSection('exams')}
                    className="group text-left bg-gradient-to-br from-amber-50 via-white to-orange-50/70 border-2 border-amber-200 hover:border-amber-400 rounded-2xl p-5 shadow-xs hover:shadow-md hover:-translate-y-0.5 transition-all duration-150 cursor-pointer flex flex-col justify-between"
                  >
                    <div>
                      <div className="w-11 h-11 rounded-xl bg-amber-600 text-white flex items-center justify-center shadow-xs mb-4">
                        <FileText className="w-5 h-5" />
                      </div>
                      <h3 className="text-base font-extrabold text-amber-950 mb-1.5">3. Luyện đề chuẩn ma trận</h3>
                      <p className="text-xs sm:text-[13px] text-slate-700 leading-relaxed">
                        {exams.length} đề ôn tập hoàn chỉnh với 2 chế độ: Luyện tập &amp; Kiểm tra thử tính giờ.
                      </p>
                    </div>
                    <span className="mt-4 inline-flex items-center gap-1 text-xs font-bold text-amber-800 group-hover:translate-x-0.5 transition-transform">
                      Vào phòng luyện đề
                      <ChevronRight className="w-3.5 h-3.5" />
                    </span>
                  </button>

                  <button
                    onClick={() => setSection('results')}
                    className="group text-left bg-gradient-to-br from-emerald-50 via-white to-teal-50/70 border-2 border-emerald-200 hover:border-emerald-400 rounded-2xl p-5 shadow-xs hover:shadow-md hover:-translate-y-0.5 transition-all duration-150 cursor-pointer flex flex-col justify-between"
                  >
                    <div>
                      <div className="w-11 h-11 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs mb-4">
                        <BarChart3 className="w-5 h-5" />
                      </div>
                      <h3 className="text-base font-extrabold text-emerald-950 mb-1.5">4. Kết quả &amp; Tiến bộ</h3>
                      <p className="text-xs sm:text-[13px] text-slate-700 leading-relaxed">
                        Biểu đồ điểm số, chủ đề đã vững và kiến thức cần ôn bổ sung ngay.
                      </p>
                    </div>
                    <span className="mt-4 inline-flex items-center gap-1 text-xs font-bold text-emerald-800 group-hover:translate-x-0.5 transition-transform">
                      Xem biểu đồ tiến bộ
                      <ChevronRight className="w-3.5 h-3.5" />
                    </span>
                  </button>
                </section>

                {/* Achievements & Badges Section */}
                <section className="bg-white border-2 border-slate-200/90 rounded-2xl p-6 shadow-xs">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <Award className="w-5 h-5 text-amber-600" />
                      Thành tích &amp; Huy hiệu học tập
                    </h2>
                    <span className="text-xs text-slate-600 font-semibold font-mono tabular-nums">
                      {(profile.badges || []).length}/{Object.keys(BADGE_CATALOG).length} huy hiệu
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {Object.entries(BADGE_CATALOG).map(([key, info]) => {
                      const unlocked = (profile.badges || []).includes(key);
                      return (
                        <div
                          key={key}
                          className={`p-4 rounded-xl border-2 flex items-start gap-3 transition-colors ${
                            unlocked
                              ? 'bg-gradient-to-br from-amber-50 to-yellow-50/70 border-amber-300 text-amber-950 shadow-xs'
                              : 'bg-slate-50/90 border-slate-200/90 text-slate-600'
                          }`}
                        >
                          <div
                            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                              unlocked ? 'bg-amber-500 text-white shadow-xs' : 'bg-slate-200 text-slate-500'
                            }`}
                          >
                            <Award className="w-4 h-4" />
                          </div>
                          <div>
                            <p className={`text-sm font-bold ${unlocked ? 'text-amber-950' : 'text-slate-800'}`}>
                              {info.title}
                            </p>
                            <p className={`text-xs mt-0.5 leading-relaxed ${unlocked ? 'text-amber-900/85' : 'text-slate-600'}`}>
                              {info.description}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
            )}

            {/* KHU VỰC 1: BẢN ĐỒ KIẾN THỨC */}
            {section === 'map' && activeCourse && (
              <div className="space-y-6">
                <div>
                  <h1 className="text-2xl font-bold text-slate-900">Bản đồ kiến thức trọng tâm</h1>
                  <p className="text-sm text-slate-600 mt-1">
                    Phạm vi kiểm tra: {activeCourse.knowledgeScope}
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {topics.map((topic, idx) => {
                    const isDone = (profile.completedTopicIds || []).includes(topic.id);
                    const relatedTypes = problemTypes.filter((pt) => pt.topicId === topic.id);
                    const relatedFoundationQs = questions.filter(
                      (q) => q.topicId === topic.id && q.category === 'foundation',
                    );

                    return (
                      <div
                        key={topic.id}
                        className={`rounded-2xl border-2 p-6 flex flex-col justify-between shadow-xs hover:shadow-md transition-all duration-150 ${
                          isDone
                            ? 'bg-gradient-to-br from-emerald-50/80 via-white to-teal-50/50 border-emerald-200 hover:border-emerald-400'
                            : 'bg-gradient-to-br from-sky-50/70 via-white to-indigo-50/40 border-sky-200 hover:border-blue-400'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 text-xs text-slate-600 mb-2">
                            <span className="font-medium">
                              Chủ đề {idx + 1} · {topic.chapterName} · Tỷ trọng{' '}
                              <strong className="font-mono tabular-nums text-slate-900">
                                {topic.weightPercent}%
                              </strong>
                            </span>
                            <span
                              className={`font-bold ${
                                isDone ? 'text-emerald-700' : 'text-sky-700'
                              }`}
                            >
                              {isDone ? 'Đã nắm vững' : 'Chưa hoàn thành'}
                            </span>
                          </div>

                          <h3 className="text-lg font-extrabold text-slate-900 mb-1">{topic.title}</h3>
                          <p className="text-xs font-medium text-slate-600 mb-3">{topic.lessonName}</p>

                          {topic.learningObjectives.length > 0 && (
                            <ul className="space-y-1.5 text-sm text-slate-700 mb-5">
                              {topic.learningObjectives.slice(0, 3).map((obj, i) => (
                                <li key={i} className="flex items-start gap-2">
                                  <span className="text-[#1D4ED8] font-bold mt-0.5">•</span>
                                  <span>{obj}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>

                        <div className="pt-4 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
                          <span className="text-xs font-medium text-slate-600">
                            {relatedTypes.length} dạng bài · {relatedFoundationQs.length} câu củng cố
                          </span>
                          <button
                            onClick={() => {
                              setActiveTopicId(topic.id);
                              setSection('knowledge');
                            }}
                            className="inline-flex items-center gap-1 text-sm font-bold text-[#1D4ED8] hover:text-blue-900 cursor-pointer"
                          >
                            Học chủ đề này
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* KHU VỰC 2: HỌC KIẾN THỨC CƠ BẢN */}
            {section === 'knowledge' && activeCourse && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Left Topic Selector */}
                <aside className="lg:col-span-4 space-y-2">
                  <h2 className="text-sm font-bold text-slate-900 px-1 mb-2">
                    Danh sách chủ đề ({topics.length})
                  </h2>
                  {topics.map((t, idx) => {
                    const active = activeTopic?.id === t.id;
                    const done = (profile.completedTopicIds || []).includes(t.id);
                    return (
                      <button
                        key={t.id}
                        onClick={() => setActiveTopicId(t.id)}
                        className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                          active
                            ? 'bg-blue-50 border-[#1D4ED8] text-blue-950'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 mb-0.5">
                          <span>Chủ đề {idx + 1}</span>
                          {done && <CheckCircle2 className="w-4 h-4 text-[#059669]" />}
                        </div>
                        <p className="text-sm font-semibold">{t.title}</p>
                      </button>
                    );
                  })}
                </aside>

                {/* Right Detailed Textbook Knowledge View */}
                <div className="lg:col-span-8">
                  {activeTopic ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
                      <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-200">
                        <div>
                          <p className="text-xs font-medium text-slate-500 mb-1">
                            {activeTopic.chapterName} · {activeTopic.lessonName}
                          </p>
                          <h1 className="text-2xl font-bold text-slate-900">{activeTopic.title}</h1>
                        </div>
                        <button
                          onClick={() => handleMarkTopicCompleted(activeTopic.id)}
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                            (profile.completedTopicIds || []).includes(activeTopic.id)
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          {(profile.completedTopicIds || []).includes(activeTopic.id)
                            ? 'Đã nắm vững chủ đề'
                            : 'Đánh dấu đã học xong'}
                        </button>
                      </div>

                      {/* Core Summary */}
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 mb-2">Kiến thức cơ bản</h3>
                        <div className="text-sm text-slate-700 leading-relaxed">
                          <MathText text={activeTopic.coreKnowledge} />
                        </div>
                      </div>

                      {/* Definitions */}
                      {activeTopic.definitions.length > 0 && (
                        <div>
                          <h3 className="text-sm font-bold text-slate-900 mb-2">
                            Khái niệm &amp; Định nghĩa trọng tâm
                          </h3>
                          <ul className="space-y-2 text-sm text-slate-700">
                            {activeTopic.definitions.map((def, i) => (
                              <li key={i} className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                                <MathText text={def} />
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* Formulas & Rules */}
                      {activeTopic.formulasAndRules.length > 0 && (
                        <div>
                          <h3 className="text-sm font-bold text-slate-900 mb-2">
                            Công thức, Quy tắc &amp; Tính chất
                          </h3>
                          <div className="grid grid-cols-1 gap-2.5">
                            {activeTopic.formulasAndRules.map((f, i) => (
                              <div
                                key={i}
                                className="p-3.5 bg-white border border-slate-200 rounded-lg text-sm text-slate-900"
                              >
                                <MathText text={f} />
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Must Remember (Highlighted Cleanly) */}
                      {activeTopic.mustRemember.length > 0 && (
                        <div className="p-5 bg-blue-50 border border-blue-200 rounded-xl">
                          <h3 className="text-sm font-bold text-blue-950 mb-2">
                            Kiến thức nhất định phải nắm vững
                          </h3>
                          <ul className="space-y-1.5 text-sm text-blue-900">
                            {activeTopic.mustRemember.map((item, i) => (
                              <li key={i} className="flex items-start gap-2">
                                <span className="font-bold">•</span>
                                <span>
                                  <MathText text={item} />
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* Common Mistakes */}
                      {activeTopic.commonMistakes.length > 0 && (
                        <div className="p-5 bg-amber-50 border border-amber-200 rounded-xl">
                          <h3 className="text-sm font-bold text-amber-950 mb-2">
                            Những lỗi học sinh thường mắc
                          </h3>
                          <ul className="space-y-1.5 text-sm text-amber-900">
                            {activeTopic.commonMistakes.map((m, i) => (
                              <li key={i} className="flex items-start gap-2">
                                <span className="font-bold">!</span>
                                <span>
                                  <MathText text={m} />
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* Worked Examples */}
                      {activeTopic.examples.length > 0 && (
                        <div>
                          <h3 className="text-sm font-bold text-slate-900 mb-3">Ví dụ minh họa</h3>
                          <div className="space-y-4">
                            {activeTopic.examples.map((ex, i) => (
                              <div key={i} className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-sm">
                                <p className="font-semibold text-slate-900">
                                  Ví dụ {i + 1}: <MathText text={ex.problem} />
                                </p>
                                <div className="text-slate-700 pt-2 border-t border-slate-200">
                                  <strong className="text-[#1D4ED8]">Lời giải: </strong>
                                  <MathText text={ex.solution} />
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Immediate Foundation Practice CTA */}
                      <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
                        <p className="text-sm text-slate-600">
                          Vận dụng ngay kiến thức vừa học với bộ bài tập củng cố cơ bản.
                        </p>
                        <button
                          onClick={() => {
                            const topicQs = questions.filter((q) => q.topicId === activeTopic.id);
                            const foundationQs = topicQs.filter((q) => q.category === 'foundation');
                            const list = foundationQs.length > 0 ? foundationQs : topicQs.slice(0, 8);
                            setPracticeSession({
                              title: `Củng cố kiến thức: ${activeTopic.title}`,
                              subtitle: activeTopic.lessonName,
                              topicId: activeTopic.id,
                              topicName: activeTopic.title,
                              problemTypeId: 'foundation',
                              problemTypeName: 'Bài tập củng cố cơ bản',
                              difficultyLabel: 'Cơ bản & Thông hiểu',
                              questions: list,
                            });
                          }}
                          className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg hover:bg-blue-800 cursor-pointer"
                        >
                          <Play className="w-4 h-4" />
                          Làm bài tập củng cố ngay
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-slate-500">
                      Chọn một chủ đề bên trái để xem nội dung ôn tập.
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* KHU VỰC 3: LUYỆN THEO DẠNG BÀI */}
            {section === 'types' && activeCourse && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <h1 className="text-2xl font-bold text-slate-900">
                      Luyện tập theo từng Dạng bài trong ma trận
                    </h1>
                    <p className="text-sm text-slate-600 mt-1">
                      Chọn dạng bài, mức độ khó hoặc làm lại các câu đã sai để hiểu sâu bản chất.
                    </p>
                  </div>

                  {wrongQuestionIdSet.size > 0 && (
                    <button
                      onClick={() => {
                        const wrongQs = questions.filter((q) => wrongQuestionIdSet.has(q.id));
                        if (wrongQs.length === 0) return;
                        setPracticeSession({
                          title: 'Ôn lại các câu đã làm sai',
                          subtitle: `${activeCourse.subject} · ${activeCourse.grade}`,
                          topicId: wrongQs[0].topicId,
                          topicName: 'Tổng hợp câu sai',
                          problemTypeId: 'review_wrong',
                          problemTypeName: 'Làm lại câu đã sai',
                          difficultyLabel: 'Tổng hợp',
                          questions: wrongQs,
                        });
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-rose-700 text-white text-xs font-semibold rounded-lg hover:bg-rose-800 cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                      Làm lại {wrongQuestionIdSet.size} câu đã sai
                    </button>
                  )}
                </div>

                {/* Smart Filters */}
                <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-2">
                    <label className="text-xs font-semibold text-slate-600">Lọc dạng bài:</label>
                    <select
                      value={selectedTypeId}
                      onChange={(e) => setSelectedTypeId(e.target.value)}
                      className="text-sm border border-slate-300 rounded-lg px-3 py-1.5 bg-white"
                    >
                      <option value="all">Tất cả dạng bài ({problemTypes.length})</option>
                      {problemTypes.map((pt, idx) => (
                        <option key={pt.id} value={pt.id}>
                          Dạng {idx + 1}: {pt.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <label className="text-xs font-semibold text-slate-600">Mức độ:</label>
                    <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                      {[
                        { id: 'all', label: 'Tất cả' },
                        { id: 'nhan_biet', label: 'Cơ bản (NB)' },
                        { id: 'thong_hieu', label: 'Thông hiểu' },
                        { id: 'van_dung', label: 'Vận dụng' },
                        { id: 'van_dung_cao', label: 'Vận dụng cao' },
                      ].map((lvl) => (
                        <button
                          key={lvl.id}
                          onClick={() => setSelectedDifficulty(lvl.id)}
                          className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                            selectedDifficulty === lvl.id
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {lvl.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Problem Types Detailed 8-Section Cards */}
                <div className="space-y-6">
                  {problemTypes
                    .filter((pt) => selectedTypeId === 'all' || pt.id === selectedTypeId)
                    .map((pt, idx) => {
                      const topicObj = topics.find((t) => t.id === pt.topicId);
                      const typeQs = questions.filter(
                        (q) =>
                          q.problemTypeId === pt.id &&
                          (selectedDifficulty === 'all' || q.difficulty === selectedDifficulty),
                      );
                      const nbCount = questions.filter((q) => q.problemTypeId === pt.id && q.difficulty === 'nhan_biet').length;
                      const thCount = questions.filter((q) => q.problemTypeId === pt.id && q.difficulty === 'thong_hieu').length;
                      const vdCount = questions.filter((q) => q.problemTypeId === pt.id && q.difficulty === 'van_dung').length;
                      const vdcCount = questions.filter((q) => q.problemTypeId === pt.id && q.difficulty === 'van_dung_cao').length;

                      return (
                        <div key={pt.id} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
                            <div>
                              <p className="text-xs text-slate-500 mb-1">
                                Dạng bài {idx + 1} · {topicObj?.title || 'Chủ đề chung'} · Ma trận:{' '}
                                <span className="font-mono tabular-nums">
                                  {pt.questionCountInMatrix} câu ({pt.scoreWeight} điểm)
                                </span>
                              </p>
                              <h2 className="text-lg font-bold text-slate-900">{pt.name}</h2>
                            </div>
                            <button
                              disabled={typeQs.length === 0}
                              onClick={() =>
                                setPracticeSession({
                                  title: pt.name,
                                  subtitle: `${topicObj?.title || ''} · ${selectedDifficulty === 'all' ? 'Tất cả mức độ' : DIFFICULTY_LABELS[selectedDifficulty as DifficultyLevel]}`,
                                  topicId: pt.topicId,
                                  topicName: topicObj?.title || activeCourse.subject,
                                  problemTypeId: pt.id,
                                  problemTypeName: pt.name,
                                  difficultyLabel:
                                    selectedDifficulty === 'all'
                                      ? 'Tổng hợp'
                                      : DIFFICULTY_LABELS[selectedDifficulty as DifficultyLevel],
                                  questions: typeQs,
                                })
                              }
                              className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg hover:bg-blue-800 disabled:opacity-40 cursor-pointer shrink-0"
                            >
                              <Play className="w-4 h-4" />
                              Luyện ngay ({typeQs.length} câu)
                            </button>
                          </div>

                          {/* All 8 Required Pedagogical Sections */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                            <div className="p-4 bg-sky-50/80 border border-sky-200 rounded-xl">
                              <p className="font-bold text-sky-950 mb-1.5">2. Kiến thức cần sử dụng</p>
                              <div className="text-slate-800 leading-relaxed">
                                <MathText text={pt.requiredKnowledge} />
                              </div>
                            </div>
                            <div className="p-4 bg-indigo-50/80 border border-indigo-200 rounded-xl">
                              <p className="font-bold text-indigo-950 mb-1.5">3. Dấu hiệu nhận biết dạng bài</p>
                              <div className="text-slate-800 leading-relaxed">
                                <MathText text={pt.identificationSigns} />
                              </div>
                            </div>
                            <div className="p-4 bg-teal-50/80 border border-teal-200 rounded-xl">
                              <p className="font-bold text-teal-950 mb-1.5">4. Phương pháp giải</p>
                              <div className="text-slate-800 leading-relaxed">
                                <MathText text={pt.solutionMethod} />
                              </div>
                            </div>
                            <div className="p-4 bg-slate-100/80 border border-slate-300/80 rounded-xl">
                              <p className="font-bold text-slate-900 mb-1.5">5. Các bước thực hiện</p>
                              <ol className="list-decimal list-inside space-y-1 text-slate-800 leading-relaxed">
                                {pt.steps.map((s, i) => (
                                  <li key={i}>
                                    <MathText text={s} />
                                  </li>
                                ))}
                              </ol>
                            </div>
                          </div>

                          {/* 6. Worked Example */}
                          {pt.workedExample?.problem && (
                            <div className="p-4 bg-blue-50/60 border border-blue-200 rounded-lg text-sm space-y-2">
                              <p className="font-bold text-blue-950">6. Ví dụ minh họa có lời giải</p>
                              <p className="text-slate-900 font-medium">
                                Đề bài: <MathText text={pt.workedExample.problem} />
                              </p>
                              <div className="text-slate-700 pt-2 border-t border-blue-200/70">
                                <strong className="text-[#1D4ED8]">Lời giải: </strong>
                                <MathText text={pt.workedExample.solution} />
                              </div>
                            </div>
                          )}

                          {/* 7 & 8: Common Mistakes & Answer Check Tips */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                            <div className="p-4 border border-amber-200 bg-amber-50/50 rounded-lg">
                              <p className="font-bold text-amber-950 mb-1.5">7. Những lỗi thường gặp</p>
                              <ul className="space-y-1 text-amber-900">
                                {pt.commonMistakes.map((m, i) => (
                                  <li key={i}>• <MathText text={m} /></li>
                                ))}
                              </ul>
                            </div>
                            <div className="p-4 border border-emerald-200 bg-emerald-50/50 rounded-lg">
                              <p className="font-bold text-emerald-950 mb-1.5">8. Mẹo kiểm tra đáp án</p>
                              <ul className="space-y-1 text-emerald-900">
                                {pt.answerCheckTips.map((tip, i) => (
                                  <li key={i}>• <MathText text={tip} /></li>
                                ))}
                              </ul>
                            </div>
                          </div>

                          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-3 pt-1 font-mono tabular-nums">
                            <span>Ngân hàng câu hỏi hiện có:</span>
                            <span>Cơ bản (NB): {nbCount}</span>
                            <span>·</span>
                            <span>Thông hiểu: {thCount}</span>
                            <span>·</span>
                            <span>Vận dụng: {vdCount}</span>
                            {vdcCount > 0 && (
                              <>
                                <span>·</span>
                                <span>Vận dụng cao: {vdcCount}</span>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {/* KHU VỰC 4: LUYỆN ĐỀ */}
            {section === 'exams' && activeCourse && (
              <div className="space-y-6">
                <div>
                  <h1 className="text-2xl font-bold text-slate-900">
                    Đề ôn tập chuẩn ma trận ({exams.length} đề)
                  </h1>
                  <p className="text-sm text-slate-600 mt-1">
                    Mỗi đề bám sát đúng phạm vi kiến thức, cơ cấu câu hỏi, tỷ lệ mức độ nhận thức và
                    thang điểm {activeCourse.totalScore} của ma trận.
                  </p>
                </div>

                {exams.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-slate-500">
                    Chưa có đề ôn tập nào được phát hành cho học phần này.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {exams.map((ex) => {
                      const attemptsForExam = courseExamAttempts.filter((a) => a.examId === ex.id);
                      const bestScore =
                        attemptsForExam.length > 0
                          ? Math.max(...attemptsForExam.map((a) => a.score))
                          : null;

                      return (
                        <div
                          key={ex.id}
                          className="bg-gradient-to-br from-blue-50/50 via-white to-indigo-50/50 border-2 border-blue-200/80 hover:border-blue-400 rounded-2xl p-6 shadow-xs hover:shadow-md transition-all duration-150 flex flex-col justify-between"
                        >
                          <div>
                            <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
                              <span>
                                Đề số {ex.examNumber} · {ex.questions.length} câu · {ex.durationMinutes} phút
                              </span>
                              <span className="font-mono tabular-nums font-semibold text-slate-800">
                                Thang điểm {ex.totalScore}
                              </span>
                            </div>
                            <h3 className="text-lg font-bold text-slate-900 mb-1.5">{ex.title}</h3>
                            <p className="text-sm text-slate-600 mb-4">{ex.description}</p>

                            <div className="text-xs text-slate-500 space-y-1 pb-4 mb-4 border-b border-slate-100 font-mono tabular-nums">
                              <p>
                                Cấu trúc: TN ({ex.structureSummary?.multipleChoiceCount || 0}) · Đ/S (
                                {ex.structureSummary?.trueFalseCount || 0}) · TL ngắn (
                                {ex.structureSummary?.shortAnswerCount || 0}) · Tự luận (
                                {ex.structureSummary?.essayCount || 0})
                              </p>
                              {bestScore !== null ? (
                                <p className="text-[#059669] font-semibold">
                                  Đã làm {attemptsForExam.length} lần · Điểm cao nhất: {bestScore}/{ex.totalScore}
                                </p>
                              ) : (
                                <p>Chưa làm đề này</p>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-3">
                            <button
                              onClick={() => setExamSession({ exam: ex, mode: 'practice' })}
                              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-white border border-slate-300 text-slate-800 text-xs sm:text-sm font-semibold rounded-lg hover:bg-slate-50 cursor-pointer"
                            >
                              <BookOpen className="w-4 h-4" />
                              Chế độ Luyện tập
                            </button>
                            <button
                              onClick={() => setExamSession({ exam: ex, mode: 'mock_test' })}
                              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold rounded-lg hover:bg-blue-800 cursor-pointer"
                            >
                              <Clock className="w-4 h-4" />
                              Kiểm tra thử
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* KHU VỰC 5: KẾT QUẢ HỌC TẬP */}
            {section === 'results' && activeCourse && (
              <div className="space-y-6">
                <div>
                  <h1 className="text-2xl font-bold text-slate-900">Kết quả &amp; Biểu đồ tiến bộ</h1>
                  <p className="text-sm text-slate-600 mt-1">
                    Theo dõi quá trình tự học cá nhân của {profile.fullName} (Mã HS: {profile.studentCode}).
                  </p>
                </div>

                {/* Progress & Topic Mastery Charts */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="bg-white border border-slate-200 rounded-xl p-6">
                    <h3 className="text-sm font-bold text-slate-900 mb-4 flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-[#1D4ED8]" />
                      Biểu đồ điểm số qua các lần luyện tập &amp; làm đề
                    </h3>
                    {progressChartData.length === 0 ? (
                      <p className="text-sm text-slate-500 py-12 text-center">
                        Hoàn thành phiên luyện tập hoặc đề ôn tập đầu tiên để xem biểu đồ tiến bộ.
                      </p>
                    ) : (
                      <div className="h-64">
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={progressChartData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                            <XAxis dataKey="lan" tick={{ fontSize: 12 }} />
                            <YAxis domain={[0, 10]} tick={{ fontSize: 12 }} />
                            <Tooltip />
                            <Line
                              type="monotone"
                              dataKey="diem"
                              name="Điểm (thang 10)"
                              stroke="#1D4ED8"
                              strokeWidth={2.5}
                              dot={{ r: 4 }}
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl p-6">
                    <h3 className="text-sm font-bold text-slate-900 mb-4">
                      Tỷ lệ chính xác theo từng Chủ đề (%)
                    </h3>
                    {topicMastery.length === 0 ? (
                      <p className="text-sm text-slate-500 py-12 text-center">
                        Chưa có dữ liệu luyện tập theo chủ đề.
                      </p>
                    ) : (
                      <div className="h-64">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={topicMastery}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                            <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                            <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                            <Tooltip />
                            <Bar dataKey="accuracy" name="Chính xác (%)" fill="#059669" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </div>
                </div>

                {/* Strong vs Weak Knowledge Breakdown */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="bg-gradient-to-br from-emerald-50/80 to-white border-2 border-emerald-200 rounded-2xl p-6 shadow-xs">
                    <h3 className="text-sm font-extrabold text-emerald-950 mb-3">
                      Kiến thức đã vững (≥ 75%)
                    </h3>
                    {topicMastery.filter((t) => t.accuracy >= 75).length === 0 ? (
                      <p className="text-sm text-emerald-900/75">Chưa có chủ đề đạt mốc từ 75% trở lên.</p>
                    ) : (
                      <ul className="space-y-2.5 text-sm">
                        {topicMastery
                          .filter((t) => t.accuracy >= 75)
                          .map((t, i) => (
                            <li key={i} className="flex items-center justify-between py-2 border-b border-emerald-200/70">
                              <span className="font-medium text-slate-900">{t.name}</span>
                              <span className="font-mono tabular-nums font-bold text-emerald-800">
                                {t.accuracy}% ({t.correct}/{t.total})
                              </span>
                            </li>
                          ))}
                      </ul>
                    )}
                  </div>

                  <div className="bg-gradient-to-br from-rose-50/80 to-white border-2 border-rose-200 rounded-2xl p-6 shadow-xs">
                    <h3 className="text-sm font-extrabold text-rose-950 mb-3">
                      Kiến thức cần cải thiện (&lt; 75%)
                    </h3>
                    {topicMastery.filter((t) => t.accuracy < 75).length === 0 ? (
                      <p className="text-sm text-rose-900/75">
                        {topicMastery.length > 0
                          ? 'Tuyệt vời! Hiện tại em không có chủ đề nào dưới 75%.'
                          : 'Chưa có dữ liệu đánh giá.'}
                      </p>
                    ) : (
                      <ul className="space-y-2.5 text-sm">
                        {topicMastery
                          .filter((t) => t.accuracy < 75)
                          .map((t, i) => (
                            <li key={i} className="flex items-center justify-between py-2 border-b border-rose-200/70">
                              <span className="font-medium text-slate-900">{t.name}</span>
                              <span className="font-mono tabular-nums font-bold text-rose-800">
                                {t.accuracy}% ({t.correct}/{t.total})
                              </span>
                            </li>
                          ))}
                      </ul>
                    )}
                  </div>
                </div>

                {/* Recent Exam Attempts History */}
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-200">
                    <h3 className="text-sm font-bold text-slate-900">Lịch sử làm đề gần đây</h3>
                  </div>
                  {courseExamAttempts.length === 0 ? (
                    <p className="p-6 text-sm text-slate-500">Em chưa hoàn thành đề ôn tập nào.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-slate-50 text-xs text-slate-600">
                          <tr>
                            <th className="text-left px-6 py-3 font-semibold">Tên đề</th>
                            <th className="text-left px-4 py-3 font-semibold">Chế độ</th>
                            <th className="text-right px-4 py-3 font-semibold">Số câu đúng</th>
                            <th className="text-right px-4 py-3 font-semibold">Điểm số</th>
                            <th className="text-right px-6 py-3 font-semibold">Chính xác</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {courseExamAttempts.map((e) => (
                            <tr key={e.id} className="hover:bg-slate-50">
                              <td className="px-6 py-3 font-medium text-slate-900">{e.examTitle}</td>
                              <td className="px-4 py-3 text-slate-600">
                                {e.mode === 'mock_test' ? 'Kiểm tra thử' : 'Luyện tập'}
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums">
                                {e.correctCount}/{e.totalQuestions}
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-[#1D4ED8]">
                                {e.score}/{e.maxScore}
                              </td>
                              <td className="px-6 py-3 text-right font-mono tabular-nums">
                                {e.accuracyPercent}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </main>

      <footer className="bg-white border-t border-slate-200 px-6 py-4 text-center text-xs text-slate-500">
        ÔN TẬP THÔNG MINH – THCS LÊ QUÝ ĐÔN · Học đúng trọng tâm – Luyện đúng dạng bài – Tự tin chinh phục điểm cao!
      </footer>
    </div>
  );
};
