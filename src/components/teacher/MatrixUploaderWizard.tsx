import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  DifficultyLevel,
  MatrixAnalysisResult,
  QuestionFormat,
  UserProfile,
} from '../../types';
import { db, getAuthHeader, handleFirestoreError, OperationType, safeParseJson, sanitizeId } from '../../firebase';
import { SAMPLE_MATRIX_TEXT_TOAN8 } from '../../utils/sheetsScriptTemplate';

interface MatrixUploaderWizardProps {
  profile: UserProfile;
  onCourseCreated: (courseId: string) => void;
}

export const MatrixUploaderWizard: React.FC<MatrixUploaderWizardProps> = ({
  profile,
  onCourseCreated,
}) => {
  const MAX_TEXTBOOK_FILES = 15;
  const [matrixFile, setMatrixFile] = useState<File | null>(null);
  const [textbookFiles, setTextbookFiles] = useState<File[]>([]);
  const [matrixText, setMatrixText] = useState('');
  const [textbookNotes, setTextbookNotes] = useState('');

  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState('');
  const [analysis, setAnalysis] = useState<MatrixAnalysisResult | null>(null);
  const [analyzedTextbookCount, setAnalyzedTextbookCount] = useState(0);
  const [courseTitle, setCourseTitle] = useState('');
  const [teacherConfirmedScope, setTeacherConfirmedScope] = useState(false);

  const [building, setBuilding] = useState(false);
  const [buildLogs, setBuildLogs] = useState<string[]>([]);
  const [buildError, setBuildError] = useState('');
  const [examCountToBuild, setExamCountToBuild] = useState(5);

  const handleAddTextbookFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList);
    setTextbookFiles((prev) => {
      const merged = [...prev];
      for (const file of incoming) {
        const isDuplicate = merged.some(
          (f) => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified,
        );
        if (!isDuplicate) {
          merged.push(file);
        }
      }
      if (merged.length > MAX_TEXTBOOK_FILES) {
        setAnalyzeError(`Chỉ hỗ trợ tối đa ${MAX_TEXTBOOK_FILES} tệp Sách giáo khoa đối chiếu cùng lúc.`);
        return merged.slice(0, MAX_TEXTBOOK_FILES);
      }
      setAnalyzeError('');
      return merged;
    });
  };

  const handleRemoveTextbookFile = (index: number) => {
    setTextbookFiles((prev) => prev.filter((_, idx) => idx !== index));
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes >= 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  };

  const handleAnalyze = async () => {
    if (!matrixFile && !matrixText.trim()) {
      setAnalyzeError('Vui lòng tải tệp Ma trận đề hoặc dán nội dung ma trận trước khi phân tích.');
      return;
    }
    setAnalyzing(true);
    setAnalyzeError('');
    setAnalysis(null);
    setAnalyzedTextbookCount(0);
    setTeacherConfirmedScope(false);

    try {
      const formData = new FormData();
      if (matrixFile) formData.append('matrixFile', matrixFile);
      for (const file of textbookFiles) {
        formData.append('textbookFiles', file);
      }
      if (matrixText.trim()) formData.append('matrixText', matrixText.trim());
      if (textbookNotes.trim()) formData.append('textbookNotes', textbookNotes.trim());

      const headers = await getAuthHeader();
      const resp = await fetch('/api/ai/analyze-matrix', {
        method: 'POST',
        headers,
        body: formData,
      });
      const data = await safeParseJson<{
        analysis?: MatrixAnalysisResult;
        hasTextbookAttachment?: boolean;
        textbookFileCount?: number;
        textbookFileNames?: string[];
        error?: string;
      }>(
        resp,
        'Không thể phân tích ma trận đề.',
      );
      if (!resp.ok || !data.analysis) {
        throw new Error(data.error || 'Không thể phân tích ma trận đề.');
      }

      const parsed = data.analysis as MatrixAnalysisResult;
      parsed.textbookVerifiedByTeacher = Boolean(data.hasTextbookAttachment);
      const attachedNamesSummary =
        textbookFiles.length > 0
          ? `Tài liệu SGK đối chiếu (${textbookFiles.length} tệp): ${textbookFiles.map((f) => f.name).join(', ')}`
          : '';
      parsed.textbookReferenceNotes = [textbookNotes.trim(), attachedNamesSummary]
        .filter(Boolean)
        .join('\n');
      setAnalyzedTextbookCount(data.textbookFileCount ?? textbookFiles.length);
      setAnalysis(parsed);
      setCourseTitle(
        [parsed.subject, parsed.grade, parsed.examType].filter(Boolean).join(' – ') ||
          'Học phần ôn tập mới',
      );
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : 'Lỗi khi phân tích ma trận.');
    } finally {
      setAnalyzing(false);
    }
  };

  const missingRequiredNow = (() => {
    if (!analysis) return [];
    const list: string[] = [];
    if (!analysis.subject?.trim()) list.push('Môn học');
    if (!analysis.grade?.trim()) list.push('Khối lớp');
    if (!analysis.textbookSeries?.trim()) list.push('Bộ sách giáo khoa');
    if (!analysis.knowledgeScope?.trim()) list.push('Phạm vi kiến thức');
    if (!analysis.durationMinutes || analysis.durationMinutes < 5) list.push('Thời gian làm bài (phút)');
    return list;
  })();

  const appendLog = (msg: string) => {
    setBuildLogs((prev) => [...prev, msg]);
  };

  const handleBuildFullCourse = async () => {
    if (!analysis) return;
    if (missingRequiredNow.length > 0) {
      setBuildError(`Vui lòng bổ sung đầy đủ thông tin còn thiếu: ${missingRequiredNow.join(', ')}.`);
      return;
    }
    if (!teacherConfirmedScope) {
      setBuildError('Vui lòng tích xác nhận giáo viên đã kiểm tra ma trận và phạm vi kiến thức.');
      return;
    }

    setBuilding(true);
    setBuildError('');
    setBuildLogs([]);

    const courseId = sanitizeId('course');
    const authHeaders = await getAuthHeader();

    try {
      appendLog('Bước 1/4: Đang khởi tạo học phần (trạng thái Bản nháp chờ giáo viên duyệt)...');
      const finalCourseTitle = (courseTitle.trim() || `${analysis.subject} ${analysis.grade}`).slice(0, 200);

      await setDoc(doc(db, 'courses', courseId), {
        id: courseId,
        title: finalCourseTitle,
        subject: analysis.subject.trim().slice(0, 100),
        grade: analysis.grade.trim().slice(0, 30),
        textbookSeries: analysis.textbookSeries.trim().slice(0, 150),
        examType: (analysis.examType || 'Ôn tập định kỳ').trim().slice(0, 100),
        knowledgeScope: analysis.knowledgeScope.trim().slice(0, 2000),
        durationMinutes: Math.min(240, Math.max(5, Number(analysis.durationMinutes) || 45)),
        totalScore: Math.min(100, Math.max(1, Number(analysis.totalScore) || 10)),
        matrixSummary: analysis,
        published: false,
        answersPublished: true,
        createdBy: profile.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      appendLog(
        textbookFiles.length > 0
          ? `Bước 2/4: Đang xây dựng Bản đồ kiến thức & Dạng bài (đối chiếu ${textbookFiles.length} tệp SGK)...`
          : 'Bước 2/4: Đang xây dựng Bản đồ kiến thức & Thống kê đầy đủ 8 mục cho mọi Dạng bài...',
      );
      let curResp: Response;
      if (textbookFiles.length > 0) {
        const curFormData = new FormData();
        curFormData.append('analysis', JSON.stringify(analysis));
        curFormData.append('textbookNotes', textbookNotes.trim());
        for (const file of textbookFiles) {
          curFormData.append('textbookFiles', file);
        }
        curResp = await fetch('/api/ai/generate-curriculum', {
          method: 'POST',
          headers: { ...authHeaders },
          body: curFormData,
        });
      } else {
        curResp = await fetch('/api/ai/generate-curriculum', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            analysis,
            textbookNotes: textbookNotes.trim(),
          }),
        });
      }
      const curData = await safeParseJson<{ topics?: Array<Record<string, unknown>>; problemTypes?: Array<Record<string, unknown>>; error?: string }>(
        curResp,
        'Lỗi sinh bản đồ kiến thức.',
      );
      if (!curResp.ok || !Array.isArray(curData.topics)) {
        throw new Error(curData.error || 'Lỗi sinh bản đồ kiến thức.');
      }

      const savedTopics: Array<{ id: string; title: string; lessonName: string; weightPercent: number }> = [];
      for (let i = 0; i < curData.topics.length; i++) {
        const t = curData.topics[i];
        const tId = sanitizeId('topic');
        await setDoc(doc(db, `courses/${courseId}/topics`, tId), {
          courseId,
          orderIndex: i,
          chapterName: String(t.chapterName || '').slice(0, 250),
          title: String(t.title || `Chủ đề ${i + 1}`).slice(0, 250),
          lessonName: String(t.lessonName || '').slice(0, 300),
          learningObjectives: Array.isArray(t.learningObjectives) ? t.learningObjectives.slice(0, 30).map(String) : [],
          coreKnowledge: String(t.coreKnowledge || '').slice(0, 8000),
          definitions: Array.isArray(t.definitions) ? t.definitions.slice(0, 40).map(String) : [],
          formulasAndRules: Array.isArray(t.formulasAndRules) ? t.formulasAndRules.slice(0, 40).map(String) : [],
          mustRemember: Array.isArray(t.mustRemember) ? t.mustRemember.slice(0, 30).map(String) : [],
          commonMistakes: Array.isArray(t.commonMistakes) ? t.commonMistakes.slice(0, 30).map(String) : [],
          examples: Array.isArray(t.examples)
            ? t.examples.slice(0, 15).map((ex: { problem?: string; solution?: string }) => ({
                problem: String(ex?.problem || ''),
                solution: String(ex?.solution || ''),
              }))
            : [],
          weightPercent: Math.min(100, Math.max(0, Number(t.weightPercent) || 0)),
          published: true,
          updatedAt: serverTimestamp(),
        });
        savedTopics.push({
          id: tId,
          title: String(t.title || `Chủ đề ${i + 1}`),
          lessonName: String(t.lessonName || ''),
          weightPercent: Number(t.weightPercent) || 0,
        });
      }

      const savedTypes: Array<{ id: string; name: string; topicId: string; solutionMethod: string; cognitiveLevels: string[] }> = [];
      const rawTypes = Array.isArray(curData.problemTypes) ? curData.problemTypes : [];
      for (let i = 0; i < rawTypes.length; i++) {
        const pt = rawTypes[i];
        const matchedTopic =
          savedTopics.find((st) => st.title.toLowerCase() === String(pt.topicTitle || '').toLowerCase()) ||
          savedTopics[i % Math.max(1, savedTopics.length)];
        const ptId = sanitizeId('ptype');
        const validLevels = (Array.isArray(pt.cognitiveLevels) ? pt.cognitiveLevels : ['nhan_biet', 'thong_hieu']).filter(
          (l: string) => ['nhan_biet', 'thong_hieu', 'van_dung', 'van_dung_cao'].includes(l),
        );
        await setDoc(doc(db, `courses/${courseId}/problemTypes`, ptId), {
          courseId,
          topicId: matchedTopic?.id || '',
          orderIndex: i,
          name: String(pt.name || `Dạng bài ${i + 1}`).slice(0, 300),
          requiredKnowledge: String(pt.requiredKnowledge || '').slice(0, 3000),
          identificationSigns: String(pt.identificationSigns || '').slice(0, 2000),
          solutionMethod: String(pt.solutionMethod || '').slice(0, 3000),
          steps: Array.isArray(pt.steps) ? pt.steps.slice(0, 20).map(String) : [],
          workedExample: {
            problem: String((pt.workedExample as { problem?: string } | undefined)?.problem || ''),
            solution: String((pt.workedExample as { solution?: string } | undefined)?.solution || ''),
          },
          commonMistakes: Array.isArray(pt.commonMistakes) ? pt.commonMistakes.slice(0, 20).map(String) : [],
          answerCheckTips: Array.isArray(pt.answerCheckTips) ? pt.answerCheckTips.slice(0, 20).map(String) : [],
          cognitiveLevels: validLevels.length > 0 ? validLevels : ['nhan_biet'],
          questionCountInMatrix: Math.min(100, Math.max(0, Number(pt.questionCountInMatrix) || 1)),
          scoreWeight: Math.min(100, Math.max(0, Number(pt.scoreWeight) || 1)),
          published: true,
          updatedAt: serverTimestamp(),
        });
        savedTypes.push({
          id: ptId,
          name: String(pt.name || `Dạng bài ${i + 1}`),
          topicId: matchedTopic?.id || '',
          solutionMethod: String(pt.solutionMethod || ''),
          cognitiveLevels: validLevels,
        });
      }

      appendLog(
        `Đã lưu ${savedTopics.length} chủ đề kiến thức và ${savedTypes.length} dạng bài trọng tâm.`,
      );

      // Step 3: Generate Foundation Questions per Topic & 5+5+5(+VDC) Questions per Problem Type
      const courseMeta = {
        subject: analysis.subject,
        grade: analysis.grade,
        textbookSeries: analysis.textbookSeries,
        examType: analysis.examType,
        durationMinutes: analysis.durationMinutes,
        totalScore: analysis.totalScore,
        knowledgeScope: analysis.knowledgeScope,
      };

      const saveGeneratedQuestions = async (
        items: Array<Record<string, unknown>>,
        tId: string,
        ptId: string,
        category: 'foundation' | 'by_type',
      ) => {
        const validDiffs: DifficultyLevel[] = ['nhan_biet', 'thong_hieu', 'van_dung', 'van_dung_cao'];
        const validFormats: QuestionFormat[] = ['multiple_choice', 'true_false', 'short_answer', 'essay'];
        for (const item of items) {
          const qId = sanitizeId('q');
          const diff = validDiffs.includes(item.difficulty as DifficultyLevel)
            ? (item.difficulty as DifficultyLevel)
            : 'nhan_biet';
          const fmt = validFormats.includes(item.questionFormat as QuestionFormat)
            ? (item.questionFormat as QuestionFormat)
            : 'multiple_choice';
          await setDoc(doc(db, `courses/${courseId}/questions`, qId), {
            courseId,
            topicId: tId,
            problemTypeId: ptId,
            category,
            difficulty: diff,
            questionFormat: fmt,
            prompt: String(item.prompt || '').slice(0, 4000),
            options: Array.isArray(item.options) ? item.options.slice(0, 8).map(String) : [],
            correctAnswer: String(item.correctAnswer || '').slice(0, 2000),
            stepByStepSolution: String(item.stepByStepSolution || '').slice(0, 5000),
            whyCorrect: String(item.whyCorrect || '').slice(0, 2500),
            commonMistakeAnalysis: String(item.commonMistakeAnalysis || '').slice(0, 2500),
            keyTakeaway: String(item.keyTakeaway || '').slice(0, 1500),
            points: Math.min(20, Math.max(0.25, Number(item.points) || 0.5)),
            approved: true,
            published: true,
            updatedAt: serverTimestamp(),
          });
        }
      };

      const postJsonWithRetry = async <T,>(
        url: string,
        payload: Record<string, unknown>,
        fallbackError: string,
        maxRetries = 2,
      ): Promise<T | null> => {
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          try {
            const freshHeaders = await getAuthHeader();
            const resp = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...freshHeaders },
              body: JSON.stringify(payload),
            });
            if ((resp.status === 502 || resp.status === 503 || resp.status === 504) && attempt < maxRetries) {
              await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
              continue;
            }
            const data = await safeParseJson<T & { error?: string }>(resp, fallbackError);
            if (!resp.ok) {
              if (attempt < maxRetries && resp.status >= 500) {
                await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
                continue;
              }
              throw new Error(data.error || fallbackError);
            }
            return data;
          } catch (err) {
            if (attempt < maxRetries) {
              await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
              continue;
            }
            const msg = err instanceof Error ? err.message : fallbackError;
            appendLog(`Cảnh báo: ${msg} (hệ thống tiếp tục phần tiếp theo...)`);
            return null;
          }
        }
        return null;
      };

      for (let i = 0; i < savedTopics.length; i++) {
        const t = savedTopics[i];
        appendLog(`Bước 3/4: Đang tạo bài tập củng cố cho Chủ đề ${i + 1}/${savedTopics.length}: ${t.title}...`);
        const qData = await postJsonWithRetry<{ questions?: Array<Record<string, unknown>> }>(
          '/api/ai/generate-questions',
          { courseMeta, mode: 'foundation', topic: t },
          `Không thể tạo bài tập củng cố cho chủ đề "${t.title}".`,
        );
        if (qData && Array.isArray(qData.questions) && qData.questions.length > 0) {
          await saveGeneratedQuestions(qData.questions, t.id, 'foundation', 'foundation');
        }
      }

      const matrixHasVDC = (analysis.cognitiveLevels || []).some(
        (c) => c.level === 'van_dung_cao' && (c.count > 0 || c.percent > 0),
      );

      for (let i = 0; i < savedTypes.length; i++) {
        const pt = savedTypes[i];
        const t = savedTopics.find((x) => x.id === pt.topicId) || savedTopics[0];
        const needVDC = matrixHasVDC && pt.cognitiveLevels.includes('van_dung_cao');
        const levelBatches: Array<{ level: DifficultyLevel; count: number; label: string }> = [
          { level: 'nhan_biet', count: 5, label: '5 Nhận biết' },
          { level: 'thong_hieu', count: 5, label: '5 Thông hiểu' },
          { level: 'van_dung', count: 5, label: '5 Vận dụng' },
        ];
        if (needVDC) {
          levelBatches.push({ level: 'van_dung_cao', count: 3, label: '3 Vận dụng cao' });
        }

        appendLog(
          `Đang tạo ngân hàng câu hỏi (5 NB + 5 TH + 5 VD${needVDC ? ' + 3 VDC' : ''}) cho Dạng ${i + 1}/${savedTypes.length}: ${pt.name}...`,
        );

        // Split into fast 3–5 question batches per difficulty to stay well below serverless timeouts
        for (const batch of levelBatches) {
          const qData = await postJsonWithRetry<{ questions?: Array<Record<string, unknown>> }>(
            '/api/ai/generate-questions',
            {
              courseMeta,
              mode: 'by_type',
              topic: t,
              problemType: pt,
              difficultyBatch: batch.level,
              count: batch.count,
            },
            `Không thể tạo nhóm ${batch.label} cho dạng "${pt.name}".`,
          );
          if (qData && Array.isArray(qData.questions) && qData.questions.length > 0) {
            await saveGeneratedQuestions(qData.questions, pt.topicId, pt.id, 'by_type');
          }
        }
      }

      // Step 4: Generate complete matrix-aligned practice exams
      const totalExams = Math.max(5, Math.min(10, examCountToBuild));
      for (let num = 1; num <= totalExams; num++) {
        appendLog(`Bước 4/4: Đang biên soạn Đề ôn tập số ${num}/${totalExams} chuẩn cấu trúc ma trận...`);
        const exData = await postJsonWithRetry<{
          exam?: { title?: string; description?: string; questions?: Array<Record<string, unknown>> };
        }>(
          '/api/ai/generate-exam',
          {
            courseMeta,
            matrixSummary: analysis,
            topics: savedTopics,
            problemTypes: savedTypes,
            examNumber: num,
          },
          `Không thể biên soạn Đề ôn tập số ${num}.`,
        );
        if (exData && exData.exam && Array.isArray(exData.exam.questions)) {
          const exId = sanitizeId(`exam_${num}`);
          const qs = exData.exam.questions.slice(0, 60).map((q: Record<string, unknown>, idx: number) => ({
            id: `eq_${num}_${idx + 1}`,
            topicId: String(q.topicId || savedTopics[0]?.id || ''),
            topicName: String(q.topicName || savedTopics[0]?.title || analysis.subject),
            problemTypeId: String(q.problemTypeId || savedTypes[0]?.id || ''),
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

          const structureSummary = {
            multipleChoiceCount: qs.filter((x: { questionFormat: string }) => x.questionFormat === 'multiple_choice').length,
            trueFalseCount: qs.filter((x: { questionFormat: string }) => x.questionFormat === 'true_false').length,
            shortAnswerCount: qs.filter((x: { questionFormat: string }) => x.questionFormat === 'short_answer').length,
            essayCount: qs.filter((x: { questionFormat: string }) => x.questionFormat === 'essay').length,
            nhanBietCount: qs.filter((x: { difficulty: string }) => x.difficulty === 'nhan_biet').length,
            thongHieuCount: qs.filter((x: { difficulty: string }) => x.difficulty === 'thong_hieu').length,
            vanDungCount: qs.filter((x: { difficulty: string }) => x.difficulty === 'van_dung').length,
            vanDungCaoCount: qs.filter((x: { difficulty: string }) => x.difficulty === 'van_dung_cao').length,
          };

          await setDoc(doc(db, `courses/${courseId}/exams`, exId), {
            courseId,
            examNumber: num,
            title: String(exData.exam.title || `Đề ôn tập số ${num} – ${analysis.subject} ${analysis.grade}`).slice(0, 250),
            description: String(
              exData.exam.description ||
                `Đề luyện chuẩn ma trận ${analysis.examType} (${analysis.durationMinutes} phút, thang điểm ${analysis.totalScore}).`,
            ).slice(0, 1000),
            durationMinutes: courseMeta.durationMinutes,
            totalScore: courseMeta.totalScore,
            structureSummary,
            questions: qs,
            answersApproved: true,
            published: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      appendLog('Hoàn tất xây dựng học phần! Chuyển sang màn hình Duyệt & Phát hành cho học sinh...');
      onCourseCreated(courseId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi trong quá trình xây dựng học phần.';
      setBuildError(msg);
      if (msg.includes('permission') || msg.includes('Missing or insufficient')) {
        handleFirestoreError(err, OperationType.WRITE, `courses/${courseId}`);
      }
    } finally {
      setBuilding(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Phân tích Ma trận &amp; Khởi tạo Học phần ôn tập
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Tải lên Ma trận đề kiểm tra (Excel, Word, PDF hoặc Hình ảnh). Hệ thống tự động trích xuất
          thông số để giáo viên kiểm tra, xác nhận và khởi tạo trọn bộ Bản đồ kiến thức, Dạng bài,
          Ngân hàng câu hỏi và tối thiểu 5 Đề ôn tập chuẩn ma trận.
        </p>
      </div>

      {/* Step 1: Upload Matrix & Optional Textbook Reference */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900">
            1. Tải Ma trận đề kiểm tra &amp; Tài liệu đối chiếu SGK
          </h2>
          <button
            type="button"
            onClick={() => setMatrixText(SAMPLE_MATRIX_TEXT_TOAN8)}
            className="text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
          >
            Nạp ma trận mẫu Toán 8 (KNTT) để thử nghiệm quy trình
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          <div className="border border-dashed border-slate-300 rounded-xl hover:border-blue-500 bg-slate-50/50 transition-colors">
            <label className="block p-5 cursor-pointer">
              <div className="flex items-start gap-3">
                <FileSpreadsheet className="w-6 h-6 text-[#1D4ED8] shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900">
                    Tệp Ma trận đề kiểm tra (Bắt buộc hoặc dán văn bản)
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Hỗ trợ: Excel (.xlsx, .xls), Word (.docx), PDF (.pdf), Hình ảnh (.png, .jpg)
                  </p>
                </div>
              </div>
              <input
                type="file"
                accept=".xlsx,.xls,.docx,.pdf,.png,.jpg,.jpeg,.webp,.txt,.csv"
                onChange={(e) => {
                  setMatrixFile(e.target.files?.[0] || null);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
            {matrixFile && (
              <div className="px-5 pb-4 pt-1 border-t border-slate-200/70 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#059669] truncate">
                  {matrixFile.name} ({formatFileSize(matrixFile.size)})
                </span>
                <button
                  type="button"
                  onClick={() => setMatrixFile(null)}
                  className="p-1 text-slate-400 hover:text-rose-600 rounded cursor-pointer shrink-0"
                  title="Bỏ tệp ma trận"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="border border-dashed border-slate-300 rounded-xl hover:border-blue-500 bg-slate-50/50 transition-colors">
            <label className="block p-5 cursor-pointer">
              <div className="flex items-start gap-3">
                <FileText className="w-6 h-6 text-slate-600 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900">
                    Tài liệu Sách giáo khoa đối chiếu (Khuyến nghị — chọn nhiều tệp)
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Chọn nhiều tệp cùng lúc hoặc thêm nhiều đợt (PDF, Word, Excel, Ảnh chụp trang SGK — tối đa {MAX_TEXTBOOK_FILES} tệp)
                  </p>
                  <span className="inline-flex items-center gap-1 mt-2 text-xs font-semibold text-[#1D4ED8]">
                    <Plus className="w-3.5 h-3.5" />
                    {textbookFiles.length > 0 ? 'Thêm tệp SGK đối chiếu' : 'Chọn một hoặc nhiều tệp SGK'}
                  </span>
                </div>
              </div>
              <input
                type="file"
                multiple
                accept=".xlsx,.xls,.docx,.pdf,.png,.jpg,.jpeg,.webp,.txt"
                onChange={(e) => {
                  handleAddTextbookFiles(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>

            {textbookFiles.length > 0 && (
              <div className="px-4 pb-4 pt-2.5 border-t border-slate-200/70 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#059669]">
                    Đã chọn {textbookFiles.length} tệp ({formatFileSize(textbookFiles.reduce((s, f) => s + f.size, 0))})
                  </span>
                  <button
                    type="button"
                    onClick={() => setTextbookFiles([])}
                    className="inline-flex items-center gap-1 text-slate-500 hover:text-rose-600 font-medium cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Xóa tất cả
                  </button>
                </div>
                <ul className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {textbookFiles.map((file, idx) => (
                    <li
                      key={`${file.name}-${file.size}-${file.lastModified}`}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs"
                    >
                      <span className="text-slate-700 truncate" title={file.name}>
                        <span className="font-mono text-slate-400 mr-1.5">{idx + 1}.</span>
                        {file.name}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-slate-400">{formatFileSize(file.size)}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveTextbookFile(idx)}
                          className="p-0.5 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
                          title="Xóa tệp này"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Hoặc dán trực tiếp nội dung Ma trận / Bản đặc tả đề kiểm tra:
            </label>
            <textarea
              rows={6}
              value={matrixText}
              onChange={(e) => setMatrixText(e.target.value)}
              placeholder="Dán bảng ma trận, danh sách chủ đề, số lượng câu hỏi theo mức độ NB/TH/VD/VDC và tỷ trọng điểm..."
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Ghi chú sách giáo khoa / Giới hạn kiến thức bổ sung (tùy chọn):
            </label>
            <textarea
              rows={6}
              value={textbookNotes}
              onChange={(e) => setTextbookNotes(e.target.value)}
              placeholder="Ví dụ: Chỉ kiểm tra đến hết Bài 8, không kiểm tra phần đọc thêm, lưu ý ký hiệu theo SGK Kết nối tri thức..."
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {analyzeError && (
          <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-700">
            {analyzeError}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={analyzing || building}
            onClick={handleAnalyze}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
          >
            {analyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            {analyzing ? 'Đang phân tích Ma trận...' : 'Phân tích Ma trận đề kiểm tra'}
          </button>
        </div>
      </div>

      {/* Step 2: Teacher Review & Confirmation of Parsed Matrix */}
      {analysis && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                2. Kết quả phân tích Ma trận — Giáo viên kiểm tra &amp; xác nhận
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Vui lòng rà soát chính xác Môn học, Khối lớp, Bộ sách giáo khoa, Phạm vi kiến thức và
                danh sách dạng bài trước khi khởi tạo hệ thống ôn tập.
              </p>
            </div>
            {analyzedTextbookCount > 0 && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-semibold text-emerald-800">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                Đã đối chiếu {analyzedTextbookCount} tệp SGK
              </div>
            )}
          </div>

          {/* Warnings & Missing Fields Guard (Sections II.1 & VIII) */}
          {(missingRequiredNow.length > 0 || (analysis.teacherWarnings || []).length > 0) && (
            <div className="p-4 bg-amber-50 border border-amber-300 rounded-lg space-y-2 text-sm text-amber-950">
              <div className="flex items-center gap-2 font-bold">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                Thông tin cần giáo viên bổ sung hoặc đối chiếu SGK:
              </div>
              {missingRequiredNow.length > 0 && (
                <p>
                  <strong>Thiếu trường bắt buộc:</strong> {missingRequiredNow.join(', ')} — Hệ thống
                  không tự suy đoán. Vui lòng điền trực tiếp vào các ô bên dưới.
                </p>
              )}
              {(analysis.teacherWarnings || []).map((w, i) => (
                <p key={i}>• {w}</p>
              ))}
            </div>
          )}

          {/* Editable Confirmed Metadata */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-3">
              <label className="block text-xs font-bold text-slate-800 mb-1">
                Tên Học phần mới hiển thị cho học sinh *
              </label>
              <input
                type="text"
                value={courseTitle}
                onChange={(e) => setCourseTitle(e.target.value)}
                placeholder="VD: Ôn tập Cuối HK I – Tin học 6 (Kết nối tri thức)"
                className="w-full px-3.5 py-2.5 text-sm font-semibold text-slate-900 border-2 border-blue-200 bg-blue-50/30 rounded-lg focus:outline-none focus:border-blue-600 focus:bg-white"
              />
              <p className="text-xs text-slate-500 mt-1">
                Mỗi ma trận đề tải lên sẽ được khởi tạo thành một Học phần ôn tập độc lập. Quản trị viên có thể đổi lại tên học phần bất cứ lúc nào sau khi tạo.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Môn học *</label>
              <input
                type="text"
                value={analysis.subject}
                onChange={(e) => setAnalysis({ ...analysis, subject: e.target.value })}
                placeholder="VD: Toán học, KHTN, Ngữ văn..."
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Khối lớp *</label>
              <input
                type="text"
                value={analysis.grade}
                onChange={(e) => setAnalysis({ ...analysis, grade: e.target.value })}
                placeholder="VD: Lớp 6, Lớp 7, Lớp 8, Lớp 9..."
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Bộ sách giáo khoa *
              </label>
              <input
                type="text"
                value={analysis.textbookSeries}
                onChange={(e) => setAnalysis({ ...analysis, textbookSeries: e.target.value })}
                placeholder="Kết nối tri thức / Chân trời sáng tạo / Cánh Diều..."
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kỳ kiểm tra</label>
              <input
                type="text"
                value={analysis.examType}
                onChange={(e) => setAnalysis({ ...analysis, examType: e.target.value })}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Thời gian làm bài (phút) *
              </label>
              <input
                type="number"
                min={5}
                max={240}
                value={analysis.durationMinutes || ''}
                onChange={(e) => setAnalysis({ ...analysis, durationMinutes: Number(e.target.value) })}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Thang điểm tối đa
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={analysis.totalScore || 10}
                onChange={(e) => setAnalysis({ ...analysis, totalScore: Number(e.target.value) })}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Phạm vi kiến thức (Các chương / bài học trong ma trận) *
              </label>
              <textarea
                rows={3}
                value={analysis.knowledgeScope}
                onChange={(e) => setAnalysis({ ...analysis, knowledgeScope: e.target.value })}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Summary Tables: Cognitive Levels & Question Formats */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-700">
                Cơ cấu hình thức câu hỏi trong ma trận
              </div>
              <table className="w-full text-sm">
                <thead className="text-xs text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="text-left px-4 py-2 font-medium">Hình thức</th>
                    <th className="text-right px-4 py-2 font-medium">Số câu</th>
                    <th className="text-right px-4 py-2 font-medium">Điểm</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(analysis.questionFormats || []).map((f, i) => (
                    <tr key={i}>
                      <td className="px-4 py-2 text-slate-800">{f.label}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">{f.count}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold">
                        {f.points}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-700">
                Phân bổ 4 mức độ nhận thức
              </div>
              <table className="w-full text-sm">
                <thead className="text-xs text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="text-left px-4 py-2 font-medium">Mức độ</th>
                    <th className="text-right px-4 py-2 font-medium">Số câu</th>
                    <th className="text-right px-4 py-2 font-medium">Tỷ lệ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(analysis.cognitiveLevels || []).map((c, i) => (
                    <tr key={i}>
                      <td className="px-4 py-2 text-slate-800">{c.label}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">{c.count}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold">
                        {c.percent}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Detected Problem Types Preview */}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-700">
              Danh sách các dạng bài phát hiện trong ma trận ({(analysis.problemTypesPreview || []).length} dạng — không bỏ sót)
            </div>
            <div className="divide-y divide-slate-100 text-sm">
              {(analysis.problemTypesPreview || []).map((pt, i) => (
                <div key={i} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-900">
                      Dạng {i + 1}: {pt.name}
                    </span>
                    <span className="text-xs text-slate-500 ml-2">({pt.topicTitle})</span>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-600">
                    {pt.questionCountInMatrix} câu · {pt.scoreWeight} điểm
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Exam Count & Confirmation Checkbox */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
            <div className="flex flex-wrap items-center gap-4">
              <label className="text-xs font-semibold text-slate-700">
                Số đề ôn tập chuẩn ma trận cần tạo (tối thiểu 5 đề):
              </label>
              <input
                type="number"
                min={5}
                max={10}
                value={examCountToBuild}
                onChange={(e) => setExamCountToBuild(Math.max(5, Number(e.target.value) || 5))}
                className="w-20 px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <label className="flex items-start gap-2.5 text-sm text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={teacherConfirmedScope}
                onChange={(e) => setTeacherConfirmedScope(e.target.checked)}
                className="mt-1 w-4 h-4 rounded border-slate-300 text-[#1D4ED8]"
              />
              <span>
                Tôi xác nhận đã kiểm tra Môn học, Khối lớp, Bộ sách giáo khoa, Phạm vi kiến thức và
                cơ cấu ma trận trên. Nội dung sinh ra sẽ ở trạng thái <strong>Bản nháp</strong> để
                tôi kiểm tra, chỉnh sửa và duyệt đáp án trước khi công bố cho học sinh.
              </span>
            </label>
          </div>

          {buildError && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-700">
              {buildError}
            </div>
          )}

          {buildLogs.length > 0 && (
            <div className="p-4 bg-slate-900 text-slate-100 rounded-lg text-xs font-mono space-y-1.5 max-h-56 overflow-y-auto">
              {buildLogs.map((log, i) => (
                <div key={i} className="flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{log}</span>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={building || missingRequiredNow.length > 0 || !teacherConfirmedScope}
              onClick={handleBuildFullCourse}
              className="inline-flex items-center gap-2 px-6 py-3 bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
            >
              {building ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {building
                ? 'Đang xây dựng toàn bộ hệ thống ôn tập...'
                : `Xác nhận & Khởi tạo Học phần (${examCountToBuild} đề ôn tập)`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
