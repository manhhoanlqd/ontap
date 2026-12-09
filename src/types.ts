import { Timestamp } from 'firebase/firestore';

export type UserRole = 'student' | 'teacher';

export type DifficultyLevel = 'nhan_biet' | 'thong_hieu' | 'van_dung' | 'van_dung_cao';

export type QuestionFormat = 'multiple_choice' | 'true_false' | 'short_answer' | 'essay';

export interface UserProfile {
  uid: string;
  studentCode: string;
  fullName: string;
  className: string;
  email: string;
  role: UserRole;
  activeCourseId?: string;
  totalPoints: number;
  totalAttempted: number;
  totalCorrect: number;
  badges: string[];
  completedTopicIds: string[];
  completedProblemTypeIds: string[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface AdminRecord {
  uid: string;
  email: string;
  displayName: string;
  addedBy: string;
  createdAt: Timestamp;
}

export interface MatrixFormatSpec {
  format: QuestionFormat;
  label: string;
  count: number;
  points: number;
}

export interface MatrixCognitiveSpec {
  level: DifficultyLevel;
  label: string;
  count: number;
  percent: number;
}

export interface MatrixChapterPreview {
  chapterName: string;
  topicTitle: string;
  lessonNames: string[];
  learningObjectives: string[];
  coreUnits: string[];
  weightPercent: number;
}

export interface MatrixProblemTypePreview {
  name: string;
  topicTitle: string;
  cognitiveLevels: DifficultyLevel[];
  questionCountInMatrix: number;
  scoreWeight: number;
}

export interface MatrixAnalysisResult {
  subject: string;
  grade: string;
  textbookSeries: string;
  examType: string;
  durationMinutes: number;
  totalScore: number;
  knowledgeScope: string;
  chapters: MatrixChapterPreview[];
  questionFormats: MatrixFormatSpec[];
  cognitiveLevels: MatrixCognitiveSpec[];
  problemTypesPreview: MatrixProblemTypePreview[];
  missingFields: string[];
  teacherWarnings: string[];
  textbookVerifiedByTeacher?: boolean;
  textbookReferenceNotes?: string;
}

export interface Course {
  id: string;
  title: string;
  subject: string;
  grade: string;
  textbookSeries: string;
  examType: string;
  knowledgeScope: string;
  durationMinutes: number;
  totalScore: number;
  matrixSummary: MatrixAnalysisResult;
  published: boolean;
  answersPublished: boolean;
  createdBy: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface WorkedExample {
  problem: string;
  solution: string;
}

export interface Topic {
  id: string;
  courseId: string;
  orderIndex: number;
  chapterName: string;
  title: string;
  lessonName: string;
  learningObjectives: string[];
  coreKnowledge: string;
  definitions: string[];
  formulasAndRules: string[];
  mustRemember: string[];
  commonMistakes: string[];
  examples: WorkedExample[];
  weightPercent: number;
  published: boolean;
  updatedAt: Timestamp;
}

export interface ProblemType {
  id: string;
  courseId: string;
  topicId: string;
  orderIndex: number;
  name: string;
  requiredKnowledge: string;
  identificationSigns: string;
  solutionMethod: string;
  steps: string[];
  workedExample: WorkedExample;
  commonMistakes: string[];
  answerCheckTips: string[];
  cognitiveLevels: DifficultyLevel[];
  questionCountInMatrix: number;
  scoreWeight: number;
  published: boolean;
  updatedAt: Timestamp;
}

export interface Question {
  id: string;
  courseId: string;
  topicId: string;
  problemTypeId: string;
  category: 'foundation' | 'by_type';
  difficulty: DifficultyLevel;
  questionFormat: QuestionFormat;
  prompt: string;
  options: string[];
  correctAnswer: string;
  stepByStepSolution: string;
  whyCorrect: string;
  commonMistakeAnalysis: string;
  keyTakeaway: string;
  points: number;
  approved: boolean;
  published: boolean;
  updatedAt: Timestamp;
}

export interface ExamQuestionItem {
  id: string;
  topicId: string;
  topicName: string;
  problemTypeId: string;
  difficulty: DifficultyLevel;
  questionFormat: QuestionFormat;
  prompt: string;
  options: string[];
  correctAnswer: string;
  stepByStepSolution: string;
  whyCorrect: string;
  commonMistakeAnalysis: string;
  keyTakeaway: string;
  points: number;
}

export interface Exam {
  id: string;
  courseId: string;
  examNumber: number;
  title: string;
  description: string;
  durationMinutes: number;
  totalScore: number;
  structureSummary: {
    multipleChoiceCount: number;
    trueFalseCount: number;
    shortAnswerCount: number;
    essayCount: number;
    nhanBietCount: number;
    thongHieuCount: number;
    vanDungCount: number;
    vanDungCaoCount: number;
  };
  questions: ExamQuestionItem[];
  answersApproved: boolean;
  published: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface PracticeAttempt {
  id: string;
  studentUid: string;
  studentCode: string;
  studentName: string;
  className: string;
  courseId: string;
  subject: string;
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
  completedAt: Timestamp;
}

export interface TopicBreakdownItem {
  topicName: string;
  correct: number;
  total: number;
  score: number;
  maxScore: number;
}

export interface DifficultyBreakdownItem {
  level: DifficultyLevel;
  correct: number;
  total: number;
}

export interface ExamAttempt {
  id: string;
  studentUid: string;
  studentCode: string;
  studentName: string;
  className: string;
  courseId: string;
  subject: string;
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
  completedAt: Timestamp;
}

export interface TeacherSettings {
  appsScriptUrl: string;
  sheetName: string;
  schoolName: string;
  autoSyncEnabled: boolean;
  lastSyncStatus: 'idle' | 'connected' | 'error';
  lastSyncMessage: string;
  updatedBy: string;
  updatedAt: Timestamp;
}

export const DIFFICULTY_LABELS: Record<DifficultyLevel, string> = {
  nhan_biet: 'Nhận biết',
  thong_hieu: 'Thông hiểu',
  van_dung: 'Vận dụng',
  van_dung_cao: 'Vận dụng cao',
};

export const FORMAT_LABELS: Record<QuestionFormat, string> = {
  multiple_choice: 'Trắc nghiệm nhiều lựa chọn',
  true_false: 'Trắc nghiệm Đúng / Sai',
  short_answer: 'Trả lời ngắn',
  essay: 'Tự luận',
};

export const BADGE_CATALOG: Record<string, { title: string; description: string }> = {
  first_practice: {
    title: 'Khởi động vững vàng',
    description: 'Hoàn thành phiên luyện tập đầu tiên',
  },
  sharp_accuracy: {
    title: 'Chính xác trên 85%',
    description: 'Đạt tỷ lệ đúng từ 85% trở lên trong một bài luyện',
  },
  topic_explorer: {
    title: 'Làm chủ chủ đề',
    description: 'Hoàn thành ít nhất 3 chủ đề kiến thức trọng tâm',
  },
  mock_challenger: {
    title: 'Bản lĩnh phòng thi',
    description: 'Hoàn thành bài Kiểm tra thử đúng thời gian quy định',
  },
  high_scorer: {
    title: 'Chinh phục điểm giỏi',
    description: 'Đạt từ 8.5 điểm trở lên trong đề ôn tập',
  },
  dedicated_learner: {
    title: 'Chăm chỉ mỗi ngày',
    description: 'Tích lũy trên 500 điểm luyện tập',
  },
};
