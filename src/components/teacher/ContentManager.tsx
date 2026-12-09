import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Course,
  DIFFICULTY_LABELS,
  DifficultyLevel,
  Exam,
  FORMAT_LABELS,
  ProblemType,
  Question,
  QuestionFormat,
  Topic,
} from '../../types';
import { db, getAuthHeader, handleFirestoreError, OperationType, safeParseJson, sanitizeId } from '../../firebase';
import { MathText } from '../MathText';

interface ContentManagerProps {
  courses: Course[];
  selectedCourseId: string;
  onSelectCourse: (id: string) => void;
  onCoursesChanged: () => Promise<void>;
}

type ManagerSubTab = 'topics' | 'types' | 'questions' | 'exams';

export const ContentManager: React.FC<ContentManagerProps> = ({
  courses,
  selectedCourseId,
  onSelectCourse,
  onCoursesChanged,
}) => {
  const [subTab, setSubTab] = useState<ManagerSubTab>('topics');
  const [topics, setTopics] = useState<Topic[]>([]);
  const [problemTypes, setProblemTypes] = useState<ProblemType[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  // Quick add question form
  const [showAddQ, setShowAddQ] = useState(false);
  const [newQ, setNewQ] = useState({
    topicId: '',
    problemTypeId: '',
    difficulty: 'nhan_biet' as DifficultyLevel,
    questionFormat: 'multiple_choice' as QuestionFormat,
    prompt: '',
    optionsText: 'A. \nB. \nC. \nD. ',
    correctAnswer: 'A',
    stepByStepSolution: '',
    whyCorrect: '',
    commonMistakeAnalysis: '',
    keyTakeaway: '',
    points: 0.5,
  });

  const [addingExamAI, setAddingExamAI] = useState(false);

  // Course rename / metadata editing state
  const [editingCourseMeta, setEditingCourseMeta] = useState(false);
  const [courseForm, setCourseForm] = useState({
    title: '',
    subject: '',
    grade: '',
    examType: '',
    textbookSeries: '',
  });
  const [savingCourseMeta, setSavingCourseMeta] = useState(false);
  const [confirmDeleteCourse, setConfirmDeleteCourse] = useState(false);
  const [deletingCourse, setDeletingCourse] = useState(false);

  const course = courses.find((c) => c.id === selectedCourseId) || courses[0] || null;

  const loadCourseContent = async (cid: string) => {
    setLoading(true);
    try {
      const [tSnap, ptSnap, qSnap, exSnap] = await Promise.all([
        getDocs(query(collection(db, `courses/${cid}/topics`), orderBy('orderIndex', 'asc'), limit(50))),
        getDocs(query(collection(db, `courses/${cid}/problemTypes`), orderBy('orderIndex', 'asc'), limit(60))),
        getDocs(query(collection(db, `courses/${cid}/questions`), limit(300))),
        getDocs(query(collection(db, `courses/${cid}/exams`), limit(30))),
      ]);
      const tList = tSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Topic, 'id'>) }));
      const ptList = ptSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProblemType, 'id'>) }));
      const qList = qSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Question, 'id'>) }));
      const exList = exSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Exam, 'id'>) }))
        .sort((a, b) => a.examNumber - b.examNumber);

      setTopics(tList);
      setProblemTypes(ptList);
      setQuestions(qList);
      setExams(exList);
      if (tList[0] && !newQ.topicId) {
        setNewQ((prev) => ({
          ...prev,
          topicId: tList[0].id,
          problemTypeId: ptList[0]?.id || 'foundation',
        }));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, `courses/${cid}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (course?.id) {
      setEditingCourseMeta(false);
      setConfirmDeleteCourse(false);
      setCourseForm({
        title: course.title || '',
        subject: course.subject || '',
        grade: course.grade || '',
        examType: course.examType || '',
        textbookSeries: course.textbookSeries || '',
      });
      void loadCourseContent(course.id);
    }
  }, [course?.id]);

  const flash = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(''), 3500);
  };

  const toggleCourseFlag = async (field: 'published' | 'answersPublished') => {
    if (!course) return;
    try {
      await updateDoc(doc(db, 'courses', course.id), {
        [field]: !course[field],
        updatedAt: serverTimestamp(),
      });
      await onCoursesChanged();
      flash(
        field === 'published'
          ? !course.published
            ? 'Đã công bố học phần cho học sinh!'
            : 'Đã chuyển học phần về chế độ Bản nháp.'
          : !course.answersPublished
            ? 'Đã bật hiển thị đáp án & lời giải cho học sinh.'
            : 'Đã tạm ẩn đáp án khỏi học sinh.',
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `courses/${course.id}`);
    }
  };

  const handleSaveCourseMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!course) return;
    const cleanTitle = courseForm.title.trim();
    if (cleanTitle.length < 2) {
      flash('Tên học phần cần tối thiểu 2 ký tự.');
      return;
    }
    setSavingCourseMeta(true);
    try {
      await updateDoc(doc(db, 'courses', course.id), {
        title: cleanTitle.slice(0, 200),
        subject: (courseForm.subject.trim() || course.subject).slice(0, 100),
        grade: (courseForm.grade.trim() || course.grade).slice(0, 30),
        examType: (courseForm.examType.trim() || course.examType).slice(0, 100),
        textbookSeries: (courseForm.textbookSeries.trim() || course.textbookSeries).slice(0, 150),
        updatedAt: serverTimestamp(),
      });
      await onCoursesChanged();
      setEditingCourseMeta(false);
      flash(`Đã cập nhật tên học phần thành "${cleanTitle}".`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `courses/${course.id}`);
    } finally {
      setSavingCourseMeta(false);
    }
  };

  const handleDeleteCourse = async () => {
    if (!course) return;
    setDeletingCourse(true);
    try {
      await deleteDoc(doc(db, 'courses', course.id));
      setConfirmDeleteCourse(false);
      const nextCourse = courses.find((c) => c.id !== course.id);
      onSelectCourse(nextCourse?.id || '');
      await onCoursesChanged();
      flash(`Đã xóa học phần "${course.title}".`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `courses/${course.id}`);
    } finally {
      setDeletingCourse(false);
    }
  };

  const formatCourseOptionLabel = (c: Course) => {
    const titleLower = c.title.toLowerCase();
    const hasMetaInTitle =
      titleLower.includes(c.subject.toLowerCase()) && titleLower.includes(c.grade.toLowerCase());
    const base = hasMetaInTitle ? c.title : `${c.title} (${c.subject} · ${c.grade})`;
    return `${base} — ${c.published ? 'Đã công bố' : 'Bản nháp'}`;
  };

  const saveTopicEdits = async (t: Topic) => {
    if (!course) return;
    try {
      await updateDoc(doc(db, `courses/${course.id}/topics`, t.id), {
        title: t.title.slice(0, 250),
        coreKnowledge: t.coreKnowledge.slice(0, 8000),
        published: t.published,
        updatedAt: serverTimestamp(),
      });
      flash(`Đã lưu chỉnh sửa chủ đề "${t.title}".`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `courses/${course.id}/topics/${t.id}`);
    }
  };

  const saveTypeEdits = async (pt: ProblemType) => {
    if (!course) return;
    try {
      await updateDoc(doc(db, `courses/${course.id}/problemTypes`, pt.id), {
        name: pt.name.slice(0, 300),
        solutionMethod: pt.solutionMethod.slice(0, 3000),
        identificationSigns: pt.identificationSigns.slice(0, 2000),
        published: pt.published,
        updatedAt: serverTimestamp(),
      });
      flash(`Đã lưu chỉnh sửa dạng bài "${pt.name}".`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `courses/${course.id}/problemTypes/${pt.id}`);
    }
  };

  const toggleQuestionApproval = async (q: Question) => {
    if (!course) return;
    const nextApproved = !q.approved;
    try {
      await updateDoc(doc(db, `courses/${course.id}/questions`, q.id), {
        approved: nextApproved,
        updatedAt: serverTimestamp(),
      });
      setQuestions((prev) => prev.map((x) => (x.id === q.id ? { ...x, approved: nextApproved } : x)));
      flash(nextApproved ? 'Đã duyệt đáp án & lời giải câu hỏi.' : 'Đã thu hồi duyệt câu hỏi.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `courses/${course.id}/questions/${q.id}`);
    }
  };

  const deleteQuestionItem = async (qId: string) => {
    if (!course) return;
    try {
      await deleteDoc(doc(db, `courses/${course.id}/questions`, qId));
      setQuestions((prev) => prev.filter((x) => x.id !== qId));
      flash('Đã xóa câu hỏi khỏi ngân hàng.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `courses/${course.id}/questions/${qId}`);
    }
  };

  const handleAddManualQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!course || !newQ.prompt.trim()) return;
    const qId = sanitizeId('q');
    const options =
      newQ.questionFormat === 'multiple_choice' || newQ.questionFormat === 'true_false'
        ? newQ.optionsText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 8)
        : [];
    try {
      await setDoc(doc(db, `courses/${course.id}/questions`, qId), {
        courseId: course.id,
        topicId: newQ.topicId || topics[0]?.id || '',
        problemTypeId: newQ.problemTypeId || problemTypes[0]?.id || 'foundation',
        category: newQ.problemTypeId === 'foundation' ? 'foundation' : 'by_type',
        difficulty: newQ.difficulty,
        questionFormat: newQ.questionFormat,
        prompt: newQ.prompt.trim().slice(0, 4000),
        options,
        correctAnswer: newQ.correctAnswer.trim().slice(0, 2000),
        stepByStepSolution: newQ.stepByStepSolution.trim().slice(0, 5000),
        whyCorrect: newQ.whyCorrect.trim().slice(0, 2500),
        commonMistakeAnalysis: newQ.commonMistakeAnalysis.trim().slice(0, 2500),
        keyTakeaway: newQ.keyTakeaway.trim().slice(0, 1500),
        points: Math.min(20, Math.max(0.25, Number(newQ.points) || 0.5)),
        approved: true,
        published: true,
        updatedAt: serverTimestamp(),
      });
      setShowAddQ(false);
      setNewQ({ ...newQ, prompt: '', stepByStepSolution: '', whyCorrect: '', commonMistakeAnalysis: '', keyTakeaway: '' });
      await loadCourseContent(course.id);
      flash('Đã thêm câu hỏi mới vào ngân hàng bài tập.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `courses/${course.id}/questions/${qId}`);
    }
  };

  const handleGenerateExtraExam = async () => {
    if (!course) return;
    setAddingExamAI(true);
    try {
      const nextNum = (exams.reduce((m, e) => Math.max(m, e.examNumber), 0) || 0) + 1;
      const headers = await getAuthHeader();
      const resp = await fetch('/api/ai/generate-exam', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          courseMeta: {
            subject: course.subject,
            grade: course.grade,
            textbookSeries: course.textbookSeries,
            examType: course.examType,
            durationMinutes: course.durationMinutes,
            totalScore: course.totalScore,
            knowledgeScope: course.knowledgeScope,
          },
          matrixSummary: course.matrixSummary,
          topics,
          problemTypes,
          examNumber: nextNum,
        }),
      });
      const data = await safeParseJson<{ exam?: { title?: string; description?: string; questions?: Array<Record<string, unknown>> }; error?: string }>(
        resp,
        'Không thể sinh đề ôn tập mới.',
      );
      if (!resp.ok || !data.exam?.questions) {
        throw new Error(data.error || 'Không thể sinh đề ôn tập mới.');
      }

      const exId = sanitizeId(`exam_${nextNum}`);
      const qs = data.exam.questions.slice(0, 60).map((q: Record<string, unknown>, idx: number) => ({
        id: `eq_${nextNum}_${idx + 1}`,
        topicId: String(q.topicId || topics[0]?.id || ''),
        topicName: String(q.topicName || topics[0]?.title || course.subject),
        problemTypeId: String(q.problemTypeId || problemTypes[0]?.id || ''),
        difficulty: ['nhan_biet', 'thong_hieu', 'van_dung', 'van_dung_cao'].includes(String(q.difficulty))
          ? String(q.difficulty)
          : 'nhan_biet',
        questionFormat: ['multiple_choice', 'true_false', 'short_answer', 'essay'].includes(
          String(q.questionFormat),
        )
          ? String(q.questionFormat)
          : 'multiple_choice',
        prompt: String(q.prompt || ''),
        options: Array.isArray(q.options) ? q.options.map(String) : [],
        correctAnswer: String(q.correctAnswer || ''),
        stepByStepSolution: String(q.stepByStepSolution || ''),
        whyCorrect: String(q.whyCorrect || ''),
        commonMistakeAnalysis: String(q.commonMistakeAnalysis || ''),
        keyTakeaway: String(q.keyTakeaway || ''),
        points: Number(q.points) || 0.5,
      }));

      await setDoc(doc(db, `courses/${course.id}/exams`, exId), {
        courseId: course.id,
        examNumber: nextNum,
        title: String(data.exam.title || `Đề ôn tập số ${nextNum}`).slice(0, 250),
        description: String(data.exam.description || '').slice(0, 1000),
        durationMinutes: course.durationMinutes,
        totalScore: course.totalScore,
        structureSummary: {
          multipleChoiceCount: qs.filter((x: { questionFormat: string }) => x.questionFormat === 'multiple_choice').length,
          trueFalseCount: qs.filter((x: { questionFormat: string }) => x.questionFormat === 'true_false').length,
          shortAnswerCount: qs.filter((x: { questionFormat: string }) => x.questionFormat === 'short_answer').length,
          essayCount: qs.filter((x: { questionFormat: string }) => x.questionFormat === 'essay').length,
          nhanBietCount: qs.filter((x: { difficulty: string }) => x.difficulty === 'nhan_biet').length,
          thongHieuCount: qs.filter((x: { difficulty: string }) => x.difficulty === 'thong_hieu').length,
          vanDungCount: qs.filter((x: { difficulty: string }) => x.difficulty === 'van_dung').length,
          vanDungCaoCount: qs.filter((x: { difficulty: string }) => x.difficulty === 'van_dung_cao').length,
        },
        questions: qs,
        answersApproved: true,
        published: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await loadCourseContent(course.id);
      flash(`Đã biên soạn thêm Đề ôn tập số ${nextNum}!`);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Lỗi khi tạo đề mới.');
    } finally {
      setAddingExamAI(false);
    }
  };

  if (courses.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-slate-500">
        Chưa có học phần nào. Hãy tải Ma trận đề ở tab "Phân tích Ma trận" để khởi tạo học phần đầu tiên.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Course Control Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <label className="text-xs font-semibold text-slate-600 whitespace-nowrap">
              Học phần ({courses.length}):
            </label>
            <select
              value={course?.id || ''}
              onChange={(e) => onSelectCourse(e.target.value)}
              className="text-sm font-semibold text-slate-900 border border-slate-300 rounded-lg px-3 py-1.5 bg-white max-w-md"
            >
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {formatCourseOptionLabel(c)}
                </option>
              ))}
            </select>
            {course && (
              <button
                type="button"
                onClick={() => {
                  setCourseForm({
                    title: course.title || '',
                    subject: course.subject || '',
                    grade: course.grade || '',
                    examType: course.examType || '',
                    textbookSeries: course.textbookSeries || '',
                  });
                  setEditingCourseMeta((v) => !v);
                  setConfirmDeleteCourse(false);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                Đổi tên học phần
              </button>
            )}
          </div>

          {course && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => toggleCourseFlag('answersPublished')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                  course.answersPublished
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : 'bg-amber-50 border-amber-300 text-amber-800'
                }`}
              >
                {course.answersPublished ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                {course.answersPublished ? 'Đáp án: Đang công bố' : 'Đáp án: Đang ẩn'}
              </button>

              <button
                onClick={() => toggleCourseFlag('published')}
                className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg cursor-pointer ${
                  course.published
                    ? 'bg-[#059669] text-white hover:bg-emerald-700'
                    : 'bg-[#1D4ED8] text-white hover:bg-blue-800'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {course.published ? 'Đã phát hành cho HS (Bấm để ẩn)' : 'Duyệt & Công bố cho Học sinh'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteCourse((v) => !v);
                  setEditingCourseMeta(false);
                }}
                className="p-2 text-rose-600 border border-rose-200 bg-rose-50/70 hover:bg-rose-100 rounded-lg cursor-pointer"
                title="Xóa học phần này"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Inline Course Title & Metadata Editor */}
        {course && editingCourseMeta && (
          <form
            onSubmit={handleSaveCourseMeta}
            className="pt-4 border-t border-slate-200 bg-blue-50/40 -mx-5 -mb-5 px-5 pb-5 rounded-b-xl space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-800">
                Chỉnh sửa tên &amp; thông tin Học phần (mỗi ma trận đề là một học phần riêng)
              </p>
              <button
                type="button"
                onClick={() => setEditingCourseMeta(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-6">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tên học phần hiển thị *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={200}
                  value={courseForm.title}
                  onChange={(e) => setCourseForm({ ...courseForm, title: e.target.value })}
                  placeholder="VD: Ôn tập Giữa HK II – Tin học 6 (Kết nối tri thức)"
                  className="w-full px-3 py-2 text-sm font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Môn học</label>
                <input
                  type="text"
                  maxLength={100}
                  value={courseForm.subject}
                  onChange={(e) => setCourseForm({ ...courseForm, subject: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Khối lớp</label>
                <input
                  type="text"
                  maxLength={30}
                  value={courseForm.grade}
                  onChange={(e) => setCourseForm({ ...courseForm, grade: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div className="md:col-span-6">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Kỳ kiểm tra</label>
                <input
                  type="text"
                  maxLength={100}
                  value={courseForm.examType}
                  onChange={(e) => setCourseForm({ ...courseForm, examType: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div className="md:col-span-6">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Bộ sách giáo khoa</label>
                <input
                  type="text"
                  maxLength={150}
                  value={courseForm.textbookSeries}
                  onChange={(e) => setCourseForm({ ...courseForm, textbookSeries: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingCourseMeta(false)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingCourseMeta || courseForm.title.trim().length < 2}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#1D4ED8] text-white text-xs font-semibold rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
              >
                {savingCourseMeta ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                Lưu tên học phần
              </button>
            </div>
          </form>
        )}

        {/* Two-step inline course delete confirmation */}
        {course && confirmDeleteCourse && (
          <div className="pt-4 border-t border-rose-200 bg-rose-50/70 -mx-5 -mb-5 px-5 pb-4 rounded-b-xl flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs font-semibold text-rose-900">
              Xác nhận xóa học phần &ldquo;{course.title}&rdquo;? Hành động này sẽ gỡ học phần khỏi danh sách ôn tập.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteCourse(false)}
                className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deletingCourse}
                onClick={handleDeleteCourse}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-rose-700 text-white text-xs font-semibold rounded-lg hover:bg-rose-800 disabled:opacity-50 cursor-pointer"
              >
                {deletingCourse ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                Xác nhận xóa
              </button>
            </div>
          </div>
        )}
      </div>

      {statusMsg && (
        <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-sm font-medium text-blue-900">
          {statusMsg}
        </div>
      )}

      {/* Sub-Navigation */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        {[
          { id: 'topics' as const, label: `Kiến thức (${topics.length})` },
          { id: 'types' as const, label: `Dạng bài (${problemTypes.length})` },
          { id: 'questions' as const, label: `Ngân hàng câu hỏi (${questions.length})` },
          { id: 'exams' as const, label: `Đề ôn tập (${exams.length})` },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id)}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              subTab === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="p-10 text-center text-sm text-slate-500">Đang tải nội dung học phần...</div>
      ) : (
        <>
          {/* TOPICS EDITOR */}
          {subTab === 'topics' && (
            <div className="space-y-4">
              {topics.map((t, idx) => (
                <div key={t.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-500">
                      Chủ đề {idx + 1} · {t.chapterName} · Tỷ trọng {t.weightPercent}%
                    </span>
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={t.published}
                          onChange={(e) =>
                            setTopics((prev) =>
                              prev.map((x) => (x.id === t.id ? { ...x, published: e.target.checked } : x)),
                            )
                          }
                        />
                        Hiển thị cho HS
                      </label>
                      <button
                        onClick={() => saveTopicEdits(t)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#1D4ED8] text-white text-xs font-semibold rounded-lg hover:bg-blue-800 cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        Lưu
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={t.title}
                    onChange={(e) =>
                      setTopics((prev) =>
                        prev.map((x) => (x.id === t.id ? { ...x, title: e.target.value } : x)),
                      )
                    }
                    className="w-full px-3 py-2 text-sm font-bold border border-slate-300 rounded-lg"
                  />
                  <textarea
                    rows={4}
                    value={t.coreKnowledge}
                    onChange={(e) =>
                      setTopics((prev) =>
                        prev.map((x) => (x.id === t.id ? { ...x, coreKnowledge: e.target.value } : x)),
                      )
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              ))}
            </div>
          )}

          {/* PROBLEM TYPES EDITOR */}
          {subTab === 'types' && (
            <div className="space-y-4">
              {problemTypes.map((pt, idx) => (
                <div key={pt.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-500">
                      Dạng bài {idx + 1} · Ma trận: {pt.questionCountInMatrix} câu ({pt.scoreWeight} điểm)
                    </span>
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={pt.published}
                          onChange={(e) =>
                            setProblemTypes((prev) =>
                              prev.map((x) => (x.id === pt.id ? { ...x, published: e.target.checked } : x)),
                            )
                          }
                        />
                        Hiển thị cho HS
                      </label>
                      <button
                        onClick={() => saveTypeEdits(pt)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#1D4ED8] text-white text-xs font-semibold rounded-lg hover:bg-blue-800 cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        Lưu
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={pt.name}
                    onChange={(e) =>
                      setProblemTypes((prev) =>
                        prev.map((x) => (x.id === pt.id ? { ...x, name: e.target.value } : x)),
                      )
                    }
                    className="w-full px-3 py-2 text-sm font-bold border border-slate-300 rounded-lg"
                  />
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Dấu hiệu nhận biết</label>
                      <textarea
                        rows={3}
                        value={pt.identificationSigns}
                        onChange={(e) =>
                          setProblemTypes((prev) =>
                            prev.map((x) =>
                              x.id === pt.id ? { ...x, identificationSigns: e.target.value } : x,
                            ),
                          )
                        }
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Phương pháp giải</label>
                      <textarea
                        rows={3}
                        value={pt.solutionMethod}
                        onChange={(e) =>
                          setProblemTypes((prev) =>
                            prev.map((x) =>
                              x.id === pt.id ? { ...x, solutionMethod: e.target.value } : x,
                            ),
                          )
                        }
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* QUESTION BANK MANAGER */}
          {subTab === 'questions' && (
            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <p className="text-sm text-slate-600">
                  Học sinh chỉ thấy các câu hỏi đã được Giáo viên bấm <strong>Duyệt đáp án</strong>.
                </p>
                <button
                  onClick={() => setShowAddQ(!showAddQ)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#1D4ED8] text-white text-xs font-semibold rounded-lg hover:bg-blue-800 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Thêm câu hỏi mới
                </button>
              </div>

              {showAddQ && (
                <form
                  onSubmit={handleAddManualQuestion}
                  className="bg-white border border-blue-200 rounded-xl p-5 space-y-4"
                >
                  <h3 className="text-sm font-bold text-slate-900">Thêm câu hỏi mới vào ngân hàng</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <select
                      value={newQ.topicId}
                      onChange={(e) => setNewQ({ ...newQ, topicId: e.target.value })}
                      className="text-xs border border-slate-300 rounded-lg px-2.5 py-2"
                    >
                      {topics.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                    </select>
                    <select
                      value={newQ.problemTypeId}
                      onChange={(e) => setNewQ({ ...newQ, problemTypeId: e.target.value })}
                      className="text-xs border border-slate-300 rounded-lg px-2.5 py-2"
                    >
                      <option value="foundation">Bài tập củng cố cơ bản</option>
                      {problemTypes.map((pt) => (
                        <option key={pt.id} value={pt.id}>
                          {pt.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={newQ.difficulty}
                      onChange={(e) => setNewQ({ ...newQ, difficulty: e.target.value as DifficultyLevel })}
                      className="text-xs border border-slate-300 rounded-lg px-2.5 py-2"
                    >
                      <option value="nhan_biet">Nhận biết</option>
                      <option value="thong_hieu">Thông hiểu</option>
                      <option value="van_dung">Vận dụng</option>
                      <option value="van_dung_cao">Vận dụng cao</option>
                    </select>
                    <select
                      value={newQ.questionFormat}
                      onChange={(e) => setNewQ({ ...newQ, questionFormat: e.target.value as QuestionFormat })}
                      className="text-xs border border-slate-300 rounded-lg px-2.5 py-2"
                    >
                      <option value="multiple_choice">Trắc nghiệm 4 lựa chọn</option>
                      <option value="true_false">Đúng / Sai (4 ý)</option>
                      <option value="short_answer">Trả lời ngắn</option>
                      <option value="essay">Tự luận</option>
                    </select>
                  </div>

                  <textarea
                    required
                    rows={3}
                    value={newQ.prompt}
                    onChange={(e) => setNewQ({ ...newQ, prompt: e.target.value })}
                    placeholder="Nội dung đề bài (hỗ trợ LaTeX trong $...$)..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />

                  {(newQ.questionFormat === 'multiple_choice' || newQ.questionFormat === 'true_false') && (
                    <textarea
                      rows={4}
                      value={newQ.optionsText}
                      onChange={(e) => setNewQ({ ...newQ, optionsText: e.target.value })}
                      placeholder="Mỗi phương án hoặc mệnh đề trên 1 dòng..."
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                    />
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <input
                      required
                      type="text"
                      value={newQ.correctAnswer}
                      onChange={(e) => setNewQ({ ...newQ, correctAnswer: e.target.value })}
                      placeholder="Đáp án đúng (VD: A hoặc Đ,S,Đ,S hoặc 15)"
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      value={newQ.keyTakeaway}
                      onChange={(e) => setNewQ({ ...newQ, keyTakeaway: e.target.value })}
                      placeholder="Kiến thức cần ghi nhớ sau câu này"
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>

                  <textarea
                    rows={2}
                    value={newQ.stepByStepSolution}
                    onChange={(e) => setNewQ({ ...newQ, stepByStepSolution: e.target.value })}
                    placeholder="Hướng dẫn giải từng bước..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddQ(false)}
                      className="px-3.5 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-2 bg-[#1D4ED8] text-white text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      Lưu câu hỏi
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-3">
                {questions.map((q, i) => (
                  <div key={q.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span>
                        #{i + 1} · {DIFFICULTY_LABELS[q.difficulty]} · {FORMAT_LABELS[q.questionFormat]} ·{' '}
                        <strong className="font-mono text-slate-800">Đáp án: {q.correctAnswer}</strong>
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => toggleQuestionApproval(q)}
                          className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                            q.approved
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {q.approved ? 'Đã duyệt' : 'Chưa duyệt'}
                        </button>
                        <button
                          onClick={() => deleteQuestionItem(q.id)}
                          className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                          title="Xóa câu hỏi"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    <div className="text-sm font-medium text-slate-900">
                      <MathText text={q.prompt} />
                    </div>
                    <p className="text-xs text-slate-600">
                      <strong>Lời giải:</strong> <MathText text={q.stepByStepSolution} />
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* EXAMS MANAGER */}
          {subTab === 'exams' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-slate-600">
                  Mỗi học phần có tối thiểu 5 đề chuẩn ma trận. Giáo viên có thể tạo thêm đề mới bất cứ lúc nào.
                </p>
                <button
                  disabled={addingExamAI}
                  onClick={handleGenerateExtraExam}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#1D4ED8] text-white text-xs font-semibold rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                >
                  {addingExamAI ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  {addingExamAI ? 'Đang biên soạn đề mới...' : 'Tạo thêm 1 Đề ôn tập chuẩn ma trận'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {exams.map((ex) => (
                  <div key={ex.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span>
                        Đề số {ex.examNumber} · {ex.questions.length} câu · {ex.durationMinutes} phút
                      </span>
                      <span className="font-mono font-semibold text-slate-800">
                        {ex.totalScore} điểm
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-slate-900">{ex.title}</h3>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={async () => {
                            if (!course) return;
                            const nextVal = !ex.answersApproved;
                            await updateDoc(doc(db, `courses/${course.id}/exams`, ex.id), {
                              answersApproved: nextVal,
                              updatedAt: serverTimestamp(),
                            });
                            setExams((prev) =>
                              prev.map((x) => (x.id === ex.id ? { ...x, answersApproved: nextVal } : x)),
                            );
                          }}
                          className={`px-2.5 py-1 text-xs font-semibold rounded border cursor-pointer ${
                            ex.answersApproved
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-amber-50 border-amber-200 text-amber-800'
                          }`}
                        >
                          {ex.answersApproved ? 'Đáp án: Đã duyệt' : 'Đáp án: Chưa duyệt'}
                        </button>
                        <button
                          onClick={async () => {
                            if (!course) return;
                            const nextVal = !ex.published;
                            await updateDoc(doc(db, `courses/${course.id}/exams`, ex.id), {
                              published: nextVal,
                              updatedAt: serverTimestamp(),
                            });
                            setExams((prev) =>
                              prev.map((x) => (x.id === ex.id ? { ...x, published: nextVal } : x)),
                            );
                          }}
                          className={`px-2.5 py-1 text-xs font-semibold rounded border cursor-pointer ${
                            ex.published
                              ? 'bg-blue-50 border-blue-200 text-blue-800'
                              : 'bg-slate-100 border-slate-200 text-slate-600'
                          }`}
                        >
                          {ex.published ? 'Đang hiển thị' : 'Đang ẩn'}
                        </button>
                      </div>
                      <button
                        onClick={async () => {
                          if (!course) return;
                          await deleteDoc(doc(db, `courses/${course.id}/exams`, ex.id));
                          setExams((prev) => prev.filter((x) => x.id !== ex.id));
                        }}
                        className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                        title="Xóa đề"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
