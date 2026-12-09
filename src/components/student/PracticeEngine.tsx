import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Lightbulb,
  RefreshCw,
  RotateCcw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  Course,
  DIFFICULTY_LABELS,
  FORMAT_LABELS,
  Question,
} from '../../types';
import { getAuthHeader, safeParseJson } from '../../firebase';
import { MathText } from '../MathText';
import {
  extractChoiceLetter,
  formatDurationVietnamese,
  gradeObjectiveAnswer,
  parseTrueFalseArray,
} from '../../utils/grading';

interface PracticeEngineProps {
  course: Course;
  title: string;
  subtitle: string;
  topicId: string;
  topicName: string;
  problemTypeId: string;
  problemTypeName: string;
  difficultyLabel: string;
  questions: Question[];
  answersVisible: boolean;
  onExit: () => void;
  onReviewTopic?: (topicId: string) => void;
  onFinishSession: (summary: {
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
  }) => Promise<void>;
}

interface EssayFeedback {
  suggestedScore: number;
  isSubstantiallyCorrect: boolean;
  feedback: string;
  improvementTip: string;
}

export const PracticeEngine: React.FC<PracticeEngineProps> = ({
  course,
  title,
  subtitle,
  topicId,
  topicName,
  problemTypeId,
  problemTypeName,
  difficultyLabel,
  questions: initialQuestions,
  answersVisible,
  onExit,
  onReviewTopic,
  onFinishSession,
}) => {
  const [queue, setQueue] = useState<Question[]>(initialQuestions);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState('');
  const [tfAnswers, setTfAnswers] = useState<string[]>(['', '', '', '']);
  const [checked, setChecked] = useState(false);
  const [isCorrect, setIsCorrect] = useState(false);
  const [earnedPts, setEarnedPts] = useState(0);
  const [essayFeedback, setEssayFeedback] = useState<EssayFeedback | null>(null);
  const [gradingEssay, setGradingEssay] = useState(false);
  const [generatingSimilar, setGeneratingSimilar] = useState(false);
  const [similarError, setSimilarError] = useState('');
  const [sessionFinished, setSessionFinished] = useState(false);
  const [savingResult, setSavingResult] = useState(false);

  const [resultsMap, setResultsMap] = useState<Record<string, { correct: boolean; points: number; maxPoints: number }>>({});
  const startTimeRef = useRef<number>(Date.now());
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    setQueue(initialQuestions);
    setIndex(0);
    setAnswer('');
    setTfAnswers(['', '', '', '']);
    setChecked(false);
    setEssayFeedback(null);
    setSessionFinished(false);
    setResultsMap({});
    startTimeRef.current = Date.now();
  }, [initialQuestions]);

  const current = queue[index];

  const resetQuestionInput = () => {
    setAnswer('');
    setTfAnswers(['', '', '', '']);
    setChecked(false);
    setIsCorrect(false);
    setEarnedPts(0);
    setEssayFeedback(null);
    setSimilarError('');
  };

  const handleCheck = async () => {
    if (!current) return;
    const rawAns = current.questionFormat === 'true_false' ? tfAnswers.join(',') : answer;
    if (!rawAns.replace(/,/g, '').trim()) return;

    if (current.questionFormat === 'essay') {
      setGradingEssay(true);
      try {
        const headers = await getAuthHeader();
        const resp = await fetch('/api/ai/grade-essay', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            prompt: current.prompt,
            correctAnswer: current.correctAnswer,
            stepByStepSolution: current.stepByStepSolution,
            studentAnswer: rawAns,
            maxPoints: current.points || 1,
          }),
        });
        const data = await safeParseJson<EssayFeedback & { error?: string }>(
          resp,
          'Không thể chấm gợi ý bài tự luận.',
        );
        if (resp.ok && typeof data.suggestedScore === 'number') {
          setEssayFeedback(data);
          setIsCorrect(Boolean(data.isSubstantiallyCorrect));
          setEarnedPts(data.suggestedScore);
          setResultsMap((prev) => ({
            ...prev,
            [current.id]: {
              correct: Boolean(data.isSubstantiallyCorrect),
              points: data.suggestedScore,
              maxPoints: current.points || 1,
            },
          }));
        } else {
          setIsCorrect(false);
          setEarnedPts(0);
          setResultsMap((prev) => ({
            ...prev,
            [current.id]: { correct: false, points: 0, maxPoints: current.points || 1 },
          }));
        }
      } catch {
        setIsCorrect(false);
        setEarnedPts(0);
      } finally {
        setGradingEssay(false);
        setChecked(true);
      }
      return;
    }

    const grade = gradeObjectiveAnswer(
      current.questionFormat,
      rawAns,
      current.correctAnswer,
      current.points || 1,
      current.options || [],
    );
    setIsCorrect(grade.isCorrect);
    setEarnedPts(grade.earnedPoints);
    setChecked(true);
    setResultsMap((prev) => ({
      ...prev,
      [current.id]: {
        correct: grade.isCorrect,
        points: grade.earnedPoints,
        maxPoints: grade.maxPoints,
      },
    }));
  };

  const handleGenerateSimilar = async () => {
    if (!current) return;
    setGeneratingSimilar(true);
    setSimilarError('');
    try {
      const headers = await getAuthHeader();
      const resp = await fetch('/api/ai/generate-similar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          courseMeta: {
            subject: course.subject,
            grade: course.grade,
            textbookSeries: course.textbookSeries,
          },
          originalQuestion: current,
        }),
      });
      const data = await safeParseJson<{
        question?: {
          prompt: string;
          options?: string[];
          correctAnswer: string;
          stepByStepSolution: string;
          whyCorrect: string;
          commonMistakeAnalysis: string;
          keyTakeaway: string;
        };
        error?: string;
      }>(resp, 'Không thể tạo câu hỏi tương tự.');
      if (!resp.ok || !data.question) {
        throw new Error(data.error || 'Không thể tạo câu hỏi tương tự.');
      }
      const newQ: Question = {
        ...current,
        id: `sim_${Date.now()}`,
        prompt: data.question.prompt,
        options: Array.isArray(data.question.options) ? data.question.options : [],
        correctAnswer: data.question.correctAnswer,
        stepByStepSolution: data.question.stepByStepSolution,
        whyCorrect: data.question.whyCorrect,
        commonMistakeAnalysis: data.question.commonMistakeAnalysis,
        keyTakeaway: data.question.keyTakeaway,
      };
      const updated = [...queue];
      updated.splice(index + 1, 0, newQ);
      setQueue(updated);
      setIndex(index + 1);
      resetQuestionInput();
    } catch (err) {
      setSimilarError(err instanceof Error ? err.message : 'Lỗi tạo câu tương tự.');
    } finally {
      setGeneratingSimilar(false);
    }
  };

  const handleNextOrFinish = async () => {
    if (index + 1 < queue.length) {
      setIndex(index + 1);
      resetQuestionInput();
      return;
    }

    const durationSeconds = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
    setElapsedSeconds(durationSeconds);
    const totalQuestions = queue.length;
    const entries = queue.map((q) => ({
      id: q.id,
      res: resultsMap[q.id] || { correct: false, points: 0, maxPoints: q.points || 1 },
    }));
    const correctCount = entries.filter((e) => e.res.correct).length;
    const wrongIds = entries.filter((e) => !e.res.correct).map((e) => e.id);
    const wrongCount = totalQuestions - correctCount;
    const accuracyPercent = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;
    const earnedTotal = entries.reduce((s, e) => s + e.res.points, 0);
    const maxTotal = entries.reduce((s, e) => s + e.res.maxPoints, 0) || 1;
    const score = Number(((earnedTotal / maxTotal) * 10).toFixed(2));
    const pointsEarned = correctCount * 15 + (accuracyPercent >= 80 ? 25 : 10);

    setSavingResult(true);
    try {
      await onFinishSession({
        topicId,
        topicName,
        problemTypeId,
        problemTypeName,
        difficulty: difficultyLabel,
        totalQuestions,
        correctCount,
        wrongCount,
        accuracyPercent,
        score,
        pointsEarned,
        durationSeconds,
        wrongQuestionIds: wrongIds.slice(0, 100),
      });
    } finally {
      setSavingResult(false);
      setSessionFinished(true);
    }
  };

  const handleRetryWrong = () => {
    const wrongQs = queue.filter((q) => !resultsMap[q.id]?.correct);
    if (wrongQs.length === 0) return;
    setQueue(wrongQs);
    setIndex(0);
    setResultsMap({});
    setSessionFinished(false);
    startTimeRef.current = Date.now();
    resetQuestionInput();
  };

  if (queue.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
        <p className="text-slate-700 font-medium mb-4">
          Chưa có câu hỏi nào khớp với bộ lọc hiện tại.
        </p>
        <button
          onClick={onExit}
          className="px-4 py-2 bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg hover:bg-blue-800 cursor-pointer"
        >
          Quay lại
        </button>
      </div>
    );
  }

  if (sessionFinished) {
    const total = queue.length;
    const correctCount = queue.filter((q) => resultsMap[q.id]?.correct).length;
    const wrongCount = total - correctCount;
    const accuracy = Math.round((correctCount / total) * 100);
    const earnedPtsSum = queue.reduce((s, q) => s + (resultsMap[q.id]?.points || 0), 0);
    const maxPtsSum = queue.reduce((s, q) => s + (resultsMap[q.id]?.maxPoints || q.points || 1), 0) || 1;
    const score10 = Number(((earnedPtsSum / maxPtsSum) * 10).toFixed(2));

    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-3xl mx-auto">
        <div className="flex items-center gap-3 text-[#059669] mb-2">
          <CheckCircle2 className="w-6 h-6" />
          <span className="text-sm font-semibold">Hoàn thành phiên luyện tập</span>
        </div>
        <h2 className="text-2xl font-bold text-slate-900 mb-1">{title}</h2>
        <p className="text-sm text-slate-500 mb-6">
          {subtitle} · Thời gian: {formatDurationVietnamese(elapsedSeconds)}
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-5 border-y border-slate-200 mb-6">
          <div>
            <p className="text-xs text-slate-500 mb-1">Số câu đúng</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#059669]">
              {correctCount}/{total}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 mb-1">Tỷ lệ chính xác</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">{accuracy}%</p>
          </div>
          <div>
            <p className="text-xs text-slate-500 mb-1">Điểm quy đổi</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#1D4ED8]">{score10}/10</p>
          </div>
          <div>
            <p className="text-xs text-slate-500 mb-1">Điểm tích lũy</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-amber-600">
              +{correctCount * 15 + (accuracy >= 80 ? 25 : 10)}
            </p>
          </div>
        </div>

        <p className="text-sm text-slate-700 leading-relaxed mb-6">
          {accuracy >= 85
            ? 'Rất xuất sắc! Em đã nắm vững phương pháp của dạng bài này. Hãy tiếp tục chinh phục các dạng bài nâng cao hoặc chuyển sang phần Luyện đề.'
            : accuracy >= 60
              ? 'Kết quả khá tốt! Em nên làm lại các câu còn sai để khắc phục hoàn toàn những lỗi nhỏ và củng cố kiến thức.'
              : 'Em cần ôn lại phần Kiến thức cơ bản và các bước giải mẫu của dạng bài này, sau đó luyện lại những câu vừa làm sai nhé.'}
        </p>

        <div className="flex flex-wrap items-center gap-3">
          {wrongCount > 0 && (
            <button
              onClick={handleRetryWrong}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg hover:bg-blue-800 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Làm lại {wrongCount} câu đã sai
            </button>
          )}
          <button
            onClick={() => {
              setQueue(initialQuestions);
              setIndex(0);
              setResultsMap({});
              setSessionFinished(false);
              startTimeRef.current = Date.now();
              resetQuestionInput();
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-300 text-slate-800 text-sm font-semibold rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            Luyện lại toàn bộ
          </button>
          {onReviewTopic && topicId && (
            <button
              onClick={() => onReviewTopic(topicId)}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-300 text-slate-800 text-sm font-semibold rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <BookOpen className="w-4 h-4" />
              Ôn lại kiến thức chủ đề
            </button>
          )}
          <button
            onClick={onExit}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-slate-600 text-sm font-medium hover:text-slate-900 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Quay lại danh sách
          </button>
        </div>
      </div>
    );
  }

  const tfExpected = current.questionFormat === 'true_false' ? parseTrueFalseArray(current.correctAnswer) : [];

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Top Progress Header */}
      <div className="flex items-center justify-between gap-4">
        <button
          onClick={onExit}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Thoát phiên luyện tập
        </button>
        <div className="text-xs text-slate-500 font-mono tabular-nums">
          Câu {index + 1} / {queue.length}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
        <div
          className="h-full bg-[#1D4ED8] transition-all duration-200"
          style={{ width: `${((index + (checked ? 1 : 0)) / queue.length) * 100}%` }}
        />
      </div>

      {/* Question Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pb-4 mb-5 border-b border-slate-100">
          <span>
            {title} · {DIFFICULTY_LABELS[current.difficulty]} · {FORMAT_LABELS[current.questionFormat]}
          </span>
          <span className="font-mono tabular-nums">{current.points} điểm</span>
        </div>

        <div className="text-base sm:text-lg font-medium text-slate-900 leading-relaxed mb-6">
          <MathText text={current.prompt} />
        </div>

        {/* Answer Inputs by Format */}
        {current.questionFormat === 'multiple_choice' && (
          <div className="space-y-3">
            {(current.options || []).map((opt, idx) => {
              const letter = ['A', 'B', 'C', 'D'][idx] || String(idx + 1);
              const selected = extractChoiceLetter(answer) === letter;
              const expectedLetter = extractChoiceLetter(current.correctAnswer);
              const isOptionRight = checked && answersVisible && letter === expectedLetter;
              const isOptionWrong = checked && answersVisible && selected && letter !== expectedLetter;

              let style = 'border-slate-200 hover:border-blue-400 bg-white text-slate-800';
              if (isOptionRight) style = 'border-emerald-500 bg-emerald-50 text-emerald-950';
              else if (isOptionWrong) style = 'border-rose-400 bg-rose-50 text-rose-950';
              else if (selected) style = 'border-[#1D4ED8] bg-blue-50 text-blue-950';

              return (
                <button
                  key={idx}
                  type="button"
                  disabled={checked}
                  onClick={() => setAnswer(letter)}
                  className={`w-full text-left px-4 py-3.5 rounded-lg border text-sm sm:text-base transition-colors flex items-start gap-3 cursor-pointer disabled:cursor-default ${style}`}
                >
                  <span className="font-mono font-semibold shrink-0">{letter}.</span>
                  <span className="flex-1">
                    <MathText text={opt.replace(/^[A-Da-d][\.\):]\s*/, '')} />
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {current.questionFormat === 'true_false' && (
          <div className="space-y-3">
            {(current.options || []).slice(0, 4).map((stmt, idx) => (
              <div
                key={idx}
                className="p-4 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="text-sm text-slate-800 flex-1">
                  <MathText text={stmt} />
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {(['Đ', 'S'] as const).map((choice) => {
                    const active = tfAnswers[idx] === choice;
                    const showRight = checked && answersVisible && tfExpected[idx] === choice;
                    return (
                      <button
                        key={choice}
                        type="button"
                        disabled={checked}
                        onClick={() => {
                          const next = [...tfAnswers];
                          next[idx] = choice;
                          setTfAnswers(next);
                        }}
                        className={`px-3.5 py-1.5 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                          showRight
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : active
                              ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {choice === 'Đ' ? 'Đúng' : 'Sai'}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {current.questionFormat === 'short_answer' && (
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">
              Nhập đáp số của em:
            </label>
            <input
              type="text"
              disabled={checked}
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              placeholder="Ví dụ: 15, -3/2, 90 độ..."
              className="w-full px-4 py-3 text-base font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50"
            />
          </div>
        )}

        {current.questionFormat === 'essay' && (
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">
              Trình bày các bước giải của em:
            </label>
            <textarea
              rows={5}
              disabled={checked}
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              placeholder="Ghi rõ các bước lập luận, công thức và kết luận..."
              className="w-full px-4 py-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50"
            />
          </div>
        )}

        {/* Action Button Before Check */}
        {!checked && (
          <div className="mt-6 flex items-center justify-between gap-4">
            <span className="text-xs text-slate-500">
              Chọn hoặc nhập câu trả lời để xem giải thích chi tiết từng bước.
            </span>
            <button
              type="button"
              onClick={handleCheck}
              disabled={
                gradingEssay ||
                (current.questionFormat === 'true_false'
                  ? tfAnswers.some((v) => !v)
                  : !answer.trim())
              }
              className="px-5 py-2.5 bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {gradingEssay ? 'Đang chấm gợi ý...' : 'Kiểm tra đáp án'}
            </button>
          </div>
        )}

        {/* Detailed Pedagogical Feedback After Check */}
        {checked && (
          <div className="mt-6 pt-6 border-t border-slate-200 space-y-4">
            <div
              className={`p-4 rounded-lg border flex items-start gap-3 ${
                isCorrect
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {isCorrect ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
              )}
              <div className="text-sm">
                <p className="font-bold">
                  {isCorrect
                    ? `Chính xác! (+${earnedPts}/${current.points || 1} điểm)`
                    : `Chưa chính xác (${earnedPts}/${current.points || 1} điểm) — Hãy xem kỹ hướng dẫn bên dưới để hiểu bản chất.`}
                </p>
                {answersVisible && (
                  <p className="mt-1">
                    Đáp án đúng:{' '}
                    <strong className="font-mono">
                      <MathText text={current.correctAnswer} />
                    </strong>
                  </p>
                )}
              </div>
            </div>

            {essayFeedback && (
              <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg text-sm text-slate-800 space-y-1">
                <p className="font-semibold text-blue-900">
                  Nhận xét bài tự luận (Điểm tham khảo: {essayFeedback.suggestedScore}/{current.points || 1})
                </p>
                <p>{essayFeedback.feedback}</p>
                <p className="text-slate-600">
                  <strong>Gợi ý hoàn thiện:</strong> {essayFeedback.improvementTip}
                </p>
              </div>
            )}

            {answersVisible ? (
              <div className="space-y-4 text-sm text-slate-700">
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                  <h4 className="font-bold text-slate-900 mb-1.5">Hướng dẫn giải từng bước</h4>
                  <div className="leading-relaxed">
                    <MathText text={current.stepByStepSolution} />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 bg-white border border-slate-200 rounded-lg">
                    <h4 className="font-bold text-slate-900 mb-1 flex items-center gap-1.5">
                      <Lightbulb className="w-4 h-4 text-[#1D4ED8]" />
                      Vì sao đáp án này đúng?
                    </h4>
                    <div className="text-slate-600 leading-relaxed">
                      <MathText text={current.whyCorrect} />
                    </div>
                  </div>

                  <div className="p-4 bg-white border border-slate-200 rounded-lg">
                    <h4 className="font-bold text-slate-900 mb-1 flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4 text-amber-600" />
                      Lỗi sai thường gặp
                    </h4>
                    <div className="text-slate-600 leading-relaxed">
                      <MathText text={current.commonMistakeAnalysis} />
                    </div>
                  </div>
                </div>

                <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-lg">
                  <h4 className="font-bold text-blue-950 mb-1">Kiến thức cần ghi nhớ &amp; ôn lại</h4>
                  <div className="text-blue-900 leading-relaxed">
                    <MathText text={current.keyTakeaway} />
                  </div>
                  {!isCorrect && onReviewTopic && current.topicId && (
                    <button
                      type="button"
                      onClick={() => onReviewTopic(current.topicId)}
                      className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      Mở lại lý thuyết chủ đề "{topicName}"
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-900">
                Giáo viên hiện đang tạm ẩn đáp án chi tiết của học phần này. Em hãy hoàn thành toàn
                bộ phiên luyện tập để hệ thống ghi nhận kết quả.
              </div>
            )}

            {similarError && (
              <p className="text-xs text-rose-600">{similarError}</p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <div className="flex flex-wrap items-center gap-2">
                {!isCorrect && (
                  <button
                    type="button"
                    onClick={resetQuestionInput}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    Thử làm lại
                  </button>
                )}
                <button
                  type="button"
                  disabled={generatingSimilar}
                  onClick={handleGenerateSimilar}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-blue-300 bg-blue-50 text-[#1D4ED8] text-sm font-semibold rounded-lg hover:bg-blue-100 disabled:opacity-50 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  {generatingSimilar ? 'Đang tạo câu tương tự...' : 'Luyện câu tương tự'}
                </button>
              </div>

              <button
                type="button"
                disabled={savingResult}
                onClick={handleNextOrFinish}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
              >
                {index + 1 < queue.length ? 'Câu tiếp theo' : savingResult ? 'Đang lưu...' : 'Hoàn thành & Xem tổng kết'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
