import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  FileCheck2,
  RotateCcw,
  Send,
  XCircle,
} from 'lucide-react';
import {
  Course,
  DIFFICULTY_LABELS,
  DifficultyBreakdownItem,
  DifficultyLevel,
  Exam,
  FORMAT_LABELS,
  TopicBreakdownItem,
} from '../../types';
import { MathText } from '../MathText';
import {
  extractChoiceLetter,
  formatDurationVietnamese,
  gradeObjectiveAnswer,
  parseTrueFalseArray,
} from '../../utils/grading';

interface ExamEngineProps {
  course: Course;
  exam: Exam;
  mode: 'practice' | 'mock_test';
  answersVisible: boolean;
  onExit: () => void;
  onCompleteExam: (result: {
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
    topicBreakdown: TopicBreakdownItem[];
    difficultyBreakdown: DifficultyBreakdownItem[];
    wrongQuestionIds: string[];
  }) => Promise<void>;
}

export const ExamEngine: React.FC<ExamEngineProps> = ({
  exam,
  mode,
  answersVisible,
  onExit,
  onCompleteExam,
}) => {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [tfState, setTfState] = useState<Record<string, string[]>>({});
  const [checkedInPractice, setCheckedInPractice] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [filterWrongOnly, setFilterWrongOnly] = useState(false);

  const totalSecondsAllowed = Math.max(300, (exam.durationMinutes || 45) * 60);
  const [remainingSeconds, setRemainingSeconds] = useState(totalSecondsAllowed);
  const startRef = useRef<number>(Date.now());
  const [finalDuration, setFinalDuration] = useState(0);

  const canRevealAnswers = answersVisible && exam.answersApproved;

  // Countdown timer for Mock Test mode
  useEffect(() => {
    if (mode !== 'mock_test' || submitted) return;
    const timer = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [mode, submitted]);

  // Auto-submit when mock timer hits 0
  useEffect(() => {
    if (mode === 'mock_test' && remainingSeconds === 0 && !submitted) {
      void handleSubmitExam();
    }
  }, [remainingSeconds, mode, submitted]);

  const getAnswerString = (qId: string, format: string) => {
    if (format === 'true_false') {
      return (tfState[qId] || ['', '', '', '']).join(',');
    }
    return answers[qId] || '';
  };

  const evaluation = useMemo(() => {
    const perQuestion = exam.questions.map((q) => {
      const studentAns = getAnswerString(q.id, q.questionFormat);
      const grade = gradeObjectiveAnswer(
        q.questionFormat,
        studentAns,
        q.correctAnswer,
        q.points,
        q.options,
      );
      return { q, studentAns, grade };
    });

    const totalQuestions = exam.questions.length;
    const correctCount = perQuestion.filter((item) => item.grade.isCorrect).length;
    const wrongCount = totalQuestions - correctCount;
    const score = Number(perQuestion.reduce((s, item) => s + item.grade.earnedPoints, 0).toFixed(2));
    const maxScore = Number(
      (perQuestion.reduce((s, item) => s + item.grade.maxPoints, 0) || exam.totalScore || 10).toFixed(2),
    );
    const accuracyPercent = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;

    // Topic breakdown
    const topicMap = new Map<string, TopicBreakdownItem>();
    for (const item of perQuestion) {
      const key = item.q.topicName || 'Tổng hợp';
      const cur = topicMap.get(key) || { topicName: key, correct: 0, total: 0, score: 0, maxScore: 0 };
      cur.total += 1;
      if (item.grade.isCorrect) cur.correct += 1;
      cur.score = Number((cur.score + item.grade.earnedPoints).toFixed(2));
      cur.maxScore = Number((cur.maxScore + item.grade.maxPoints).toFixed(2));
      topicMap.set(key, cur);
    }

    // Cognitive difficulty breakdown
    const diffMap = new Map<DifficultyLevel, DifficultyBreakdownItem>();
    for (const item of perQuestion) {
      const lvl = item.q.difficulty;
      const cur = diffMap.get(lvl) || { level: lvl, correct: 0, total: 0 };
      cur.total += 1;
      if (item.grade.isCorrect) cur.correct += 1;
      diffMap.set(lvl, cur);
    }

    const wrongQuestionIds = perQuestion.filter((i) => !i.grade.isCorrect).map((i) => i.q.id);

    return {
      perQuestion,
      totalQuestions,
      correctCount,
      wrongCount,
      score,
      maxScore,
      accuracyPercent,
      topicBreakdown: Array.from(topicMap.values()),
      difficultyBreakdown: Array.from(diffMap.values()),
      wrongQuestionIds,
    };
  }, [exam, answers, tfState]);

  const handleSubmitExam = async () => {
    if (submitted || saving) return;
    const dur = Math.max(1, Math.round((Date.now() - startRef.current) / 1000));
    setFinalDuration(dur);
    setSaving(true);
    try {
      await onCompleteExam({
        examId: exam.id,
        examTitle: exam.title,
        mode,
        totalQuestions: evaluation.totalQuestions,
        correctCount: evaluation.correctCount,
        wrongCount: evaluation.wrongCount,
        score: evaluation.score,
        maxScore: evaluation.maxScore,
        accuracyPercent: evaluation.accuracyPercent,
        durationSeconds: dur,
        topicBreakdown: evaluation.topicBreakdown,
        difficultyBreakdown: evaluation.difficultyBreakdown,
        wrongQuestionIds: evaluation.wrongQuestionIds.slice(0, 100),
      });
    } finally {
      setSaving(false);
      setSubmitted(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleRestart = () => {
    setAnswers({});
    setTfState({});
    setCheckedInPractice({});
    setSubmitted(false);
    setFilterWrongOnly(false);
    setRemainingSeconds(totalSecondsAllowed);
    startRef.current = Date.now();
  };

  const mins = Math.floor(remainingSeconds / 60);
  const secs = remainingSeconds % 60;
  const answeredCount = exam.questions.filter((q) => {
    const val = getAnswerString(q.id, q.questionFormat);
    return val.replace(/,/g, '').trim().length > 0;
  }).length;

  const displayedQuestions =
    submitted && filterWrongOnly
      ? evaluation.perQuestion.filter((item) => !item.grade.isCorrect)
      : evaluation.perQuestion;

  return (
    <div className="space-y-6">
      {/* Sticky Exam Control Bar */}
      <div className="sticky top-0 z-20 bg-white/95 backdrop-blur border border-slate-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onExit}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            Quay lại
          </button>
          <span className="text-slate-300">|</span>
          <div className="truncate">
            <p className="text-sm font-bold text-slate-900 truncate">{exam.title}</p>
            <p className="text-xs text-slate-500">
              {mode === 'mock_test' ? 'Chế độ 2: Kiểm tra thử' : 'Chế độ 1: Luyện tập'} · Đã làm{' '}
              <span className="font-mono tabular-nums font-semibold">
                {answeredCount}/{exam.questions.length}
              </span>{' '}
              câu
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          {mode === 'mock_test' && !submitted && (
            <div
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-mono tabular-nums text-sm font-semibold ${
                remainingSeconds <= 300
                  ? 'bg-rose-50 border-rose-300 text-rose-700'
                  : 'bg-slate-50 border-slate-200 text-slate-900'
              }`}
            >
              <Clock className="w-4 h-4" />
              {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
            </div>
          )}

          {!submitted ? (
            <button
              type="button"
              disabled={saving}
              onClick={handleSubmitExam}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Send className="w-4 h-4" />
              {saving ? 'Đang chấm & lưu...' : 'Nộp bài'}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRestart}
              className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-300 text-slate-800 text-sm font-semibold rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" />
              Làm lại đề này
            </button>
          )}
        </div>
      </div>

      {/* Post-Submission Result & Breakdown Analysis */}
      {submitted && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-[#1D4ED8] text-sm font-semibold mb-1">
                <FileCheck2 className="w-5 h-5" />
                Kết quả bài làm theo thang điểm ma trận
              </div>
              <h2 className="text-2xl font-bold text-slate-900">{exam.title}</h2>
              <p className="text-xs text-slate-500 mt-1">
                Thời gian làm bài: {formatDurationVietnamese(finalDuration)} · Lưu ý: Câu tự luận cần
                đối chiếu thêm với hướng dẫn chấm từng bước bên dưới.
              </p>
            </div>

            <div className="text-right">
              <p className="text-xs text-slate-500">Điểm chấm tự động</p>
              <p className="text-3xl font-extrabold font-mono tabular-nums text-[#1D4ED8]">
                {evaluation.score}
                <span className="text-base font-semibold text-slate-400">/{evaluation.maxScore}</span>
              </p>
              <p className="text-xs text-slate-600 mt-0.5 font-mono tabular-nums">
                Đúng {evaluation.correctCount}/{evaluation.totalQuestions} câu ({evaluation.accuracyPercent}%)
              </p>
            </div>
          </div>

          {/* Topic & Cognitive Level Breakdown Tables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-4 border-t border-slate-200">
            <div>
              <h3 className="text-sm font-bold text-slate-900 mb-3">
                Phân tích kết quả theo Chủ đề
              </h3>
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-slate-600 text-xs">
                    <tr>
                      <th className="text-left px-3.5 py-2.5 font-semibold">Chủ đề</th>
                      <th className="text-right px-3.5 py-2.5 font-semibold">Đúng</th>
                      <th className="text-right px-3.5 py-2.5 font-semibold">Điểm</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {evaluation.topicBreakdown.map((tb, i) => (
                      <tr key={i}>
                        <td className="px-3.5 py-2.5 text-slate-800">{tb.topicName}</td>
                        <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {tb.correct}/{tb.total}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {tb.score}/{tb.maxScore}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h3 className="text-sm font-bold text-slate-900 mb-3">
                Phân tích theo Mức độ nhận thức
              </h3>
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-slate-600 text-xs">
                    <tr>
                      <th className="text-left px-3.5 py-2.5 font-semibold">Mức độ</th>
                      <th className="text-right px-3.5 py-2.5 font-semibold">Số câu đúng</th>
                      <th className="text-right px-3.5 py-2.5 font-semibold">Tỷ lệ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {evaluation.difficultyBreakdown.map((dbItem, i) => {
                      const pct = dbItem.total > 0 ? Math.round((dbItem.correct / dbItem.total) * 100) : 0;
                      return (
                        <tr key={i}>
                          <td className="px-3.5 py-2.5 text-slate-800">
                            {DIFFICULTY_LABELS[dbItem.level] || dbItem.level}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-slate-700">
                            {dbItem.correct}/{dbItem.total}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {pct}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => setFilterWrongOnly(false)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                !filterWrongOnly
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              Xem toàn bộ ({evaluation.totalQuestions} câu)
            </button>
            <button
              type="button"
              onClick={() => setFilterWrongOnly(true)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                filterWrongOnly
                  ? 'bg-rose-700 text-white border-rose-700'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              Chỉ xem câu chưa đúng ({evaluation.wrongCount} câu)
            </button>
          </div>
        </div>
      )}

      {/* Question List */}
      <div className="space-y-5">
        {displayedQuestions.map(({ q, studentAns, grade }, idx) => {
          const questionNumber = exam.questions.findIndex((x) => x.id === q.id) + 1;
          const showFeedbackNow = submitted || (mode === 'practice' && checkedInPractice[q.id]);
          const tfGiven = tfState[q.id] || ['', '', '', ''];
          const tfExpected = q.questionFormat === 'true_false' ? parseTrueFalseArray(q.correctAnswer) : [];

          return (
            <div key={q.id || idx} className="bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pb-3 mb-4 border-b border-slate-100">
                <span>
                  <strong className="text-slate-900 font-semibold">Câu {questionNumber}</strong> ·{' '}
                  {q.topicName} · {DIFFICULTY_LABELS[q.difficulty]} · {FORMAT_LABELS[q.questionFormat]}
                </span>
                <span className="font-mono tabular-nums font-medium text-slate-700">
                  {q.points} điểm
                </span>
              </div>

              <div className="text-base text-slate-900 font-medium leading-relaxed mb-5">
                <MathText text={q.prompt} />
              </div>

              {/* Multiple Choice */}
              {q.questionFormat === 'multiple_choice' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(q.options || []).map((opt, oIdx) => {
                    const letter = ['A', 'B', 'C', 'D'][oIdx] || String(oIdx + 1);
                    const isPicked = extractChoiceLetter(studentAns) === letter;
                    const isRight = showFeedbackNow && canRevealAnswers && extractChoiceLetter(q.correctAnswer) === letter;
                    const isWrong = showFeedbackNow && canRevealAnswers && isPicked && !isRight;

                    let cls = 'border-slate-200 hover:border-blue-400 bg-white text-slate-800';
                    if (isRight) cls = 'border-emerald-500 bg-emerald-50 text-emerald-950';
                    else if (isWrong) cls = 'border-rose-400 bg-rose-50 text-rose-950';
                    else if (isPicked) cls = 'border-[#1D4ED8] bg-blue-50 text-blue-950';

                    return (
                      <button
                        key={oIdx}
                        type="button"
                        disabled={submitted}
                        onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: letter }))}
                        className={`text-left px-4 py-3 rounded-lg border text-sm flex items-start gap-2.5 transition-colors cursor-pointer disabled:cursor-default ${cls}`}
                      >
                        <span className="font-mono font-semibold shrink-0">{letter}.</span>
                        <span>
                          <MathText text={opt.replace(/^[A-Da-d][\.\):]\s*/, '')} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* True / False (4 statements) */}
              {q.questionFormat === 'true_false' && (
                <div className="space-y-2.5">
                  {(q.options || []).slice(0, 4).map((stmt, sIdx) => (
                    <div
                      key={sIdx}
                      className="p-3.5 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="text-sm text-slate-800">
                        <MathText text={stmt} />
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {(['Đ', 'S'] as const).map((val) => {
                          const active = tfGiven[sIdx] === val;
                          const isExpected = showFeedbackNow && canRevealAnswers && tfExpected[sIdx] === val;
                          return (
                            <button
                              key={val}
                              type="button"
                              disabled={submitted}
                              onClick={() => {
                                const next = [...tfGiven];
                                next[sIdx] = val;
                                setTfState((prev) => ({ ...prev, [q.id]: next }));
                              }}
                              className={`px-3 py-1.5 text-xs font-semibold rounded-md border cursor-pointer ${
                                isExpected
                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                  : active
                                    ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                                    : 'bg-white text-slate-700 border-slate-300'
                              }`}
                            >
                              {val === 'Đ' ? 'Đúng' : 'Sai'}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Short Answer */}
              {q.questionFormat === 'short_answer' && (
                <input
                  type="text"
                  disabled={submitted}
                  value={answers[q.id] || ''}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder="Nhập đáp số ngắn gọn..."
                  className="w-full sm:max-w-md px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50"
                />
              )}

              {/* Essay */}
              {q.questionFormat === 'essay' && (
                <textarea
                  rows={4}
                  disabled={submitted}
                  value={answers[q.id] || ''}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder="Trình bày lời giải tự luận chi tiết..."
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50"
                />
              )}

              {/* Practice Mode Per-Question Check Button */}
              {mode === 'practice' && !submitted && !checkedInPractice[q.id] && (
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    disabled={!studentAns.replace(/,/g, '').trim()}
                    onClick={() => setCheckedInPractice((prev) => ({ ...prev, [q.id]: true }))}
                    className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                  >
                    Kiểm tra &amp; Xem lời giải câu này
                  </button>
                </div>
              )}

              {/* Feedback & Step-by-Step Solution */}
              {showFeedbackNow && (
                <div className="mt-5 pt-4 border-t border-slate-200 space-y-3 text-sm">
                  <div
                    className={`p-3.5 rounded-lg border flex items-start gap-2.5 ${
                      q.questionFormat === 'essay'
                        ? 'bg-blue-50 border-blue-200 text-blue-900'
                        : grade.isCorrect
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    {q.questionFormat === 'essay' ? (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : grade.isCorrect ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="font-semibold">
                        {q.questionFormat === 'essay'
                          ? 'Câu tự luận — Đối chiếu bài làm với hướng dẫn giải chuẩn bên dưới'
                          : grade.isCorrect
                            ? `Chính xác (+${grade.earnedPoints}/${grade.maxPoints} điểm)`
                            : `Chưa chính xác (+${grade.earnedPoints}/${grade.maxPoints} điểm)`}
                      </p>
                      {canRevealAnswers && (
                        <p className="mt-0.5">
                          Đáp án chuẩn:{' '}
                          <strong className="font-mono">
                            <MathText text={q.correctAnswer} />
                          </strong>
                        </p>
                      )}
                    </div>
                  </div>

                  {canRevealAnswers ? (
                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-slate-700">
                      <p>
                        <strong className="text-slate-900">Hướng dẫn giải từng bước:</strong>{' '}
                        <MathText text={q.stepByStepSolution} />
                      </p>
                      {q.whyCorrect && (
                        <p>
                          <strong className="text-slate-900">Giải thích:</strong>{' '}
                          <MathText text={q.whyCorrect} />
                        </p>
                      )}
                      {q.commonMistakeAnalysis && (
                        <p>
                          <strong className="text-amber-800">Lỗi cần tránh:</strong>{' '}
                          <MathText text={q.commonMistakeAnalysis} />
                        </p>
                      )}
                      {q.keyTakeaway && (
                        <p>
                          <strong className="text-blue-900">Ghi nhớ:</strong>{' '}
                          <MathText text={q.keyTakeaway} />
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-amber-700">
                      Đáp án và lời giải chi tiết của đề này chưa được giáo viên công bố.
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
