import { ExamAttempt, PracticeAttempt, QuestionFormat, UserProfile } from '../types';

export function normalizeShortAnswer(input: string): string {
  return (input || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/,/g, '.')
    .replace(/[()]/g, '')
    .replace(/^x=/i, '');
}

export function extractChoiceLetter(value: string): string {
  const trimmed = (value || '').trim();
  const match = trimmed.match(/^([A-Da-d])[\.\):]?\b/);
  if (match) return match[1].toUpperCase();
  return trimmed.toUpperCase();
}

export function parseTrueFalseArray(value: string): string[] {
  const cleaned = (value || '')
    .toUpperCase()
    .replace(/ĐÚNG|DUNG|TRUE|T/g, 'Đ')
    .replace(/SAI|FALSE|F/g, 'S');
  const tokens = cleaned.match(/[ĐSD]/g) || [];
  return [0, 1, 2, 3].map((i) => {
    const ch = tokens[i] || '';
    if (ch === 'D' || ch === 'Đ') return 'Đ';
    if (ch === 'S') return 'S';
    return '';
  });
}

export interface GradeResult {
  isCorrect: boolean;
  earnedPoints: number;
  maxPoints: number;
  correctSubCount?: number;
}

export function gradeObjectiveAnswer(
  format: QuestionFormat,
  studentAnswer: string,
  correctAnswer: string,
  maxPoints: number,
  options: string[] = [],
): GradeResult {
  const pts = Number(maxPoints) > 0 ? Number(maxPoints) : 1;

  if (format === 'multiple_choice') {
    const expectedLetter = extractChoiceLetter(correctAnswer);
    const givenLetter = extractChoiceLetter(studentAnswer);
    const directMatch =
      givenLetter === expectedLetter ||
      (studentAnswer || '').trim().toLowerCase() === (correctAnswer || '').trim().toLowerCase();
    // Also check if correctAnswer matched full option text
    const expectedOptionIdx = options.findIndex(
      (opt) => opt.trim().toLowerCase() === correctAnswer.trim().toLowerCase(),
    );
    const letterByIdx = expectedOptionIdx >= 0 ? ['A', 'B', 'C', 'D'][expectedOptionIdx] : '';
    const isCorrect = Boolean(studentAnswer.trim()) && (directMatch || (letterByIdx !== '' && givenLetter === letterByIdx));
    return {
      isCorrect,
      earnedPoints: isCorrect ? pts : 0,
      maxPoints: pts,
    };
  }

  if (format === 'true_false') {
    const expected = parseTrueFalseArray(correctAnswer);
    const given = parseTrueFalseArray(studentAnswer);
    let matches = 0;
    for (let i = 0; i < 4; i++) {
      if (given[i] && expected[i] && given[i] === expected[i]) {
        matches++;
      }
    }
    // Vietnamese GDPT 2018 4-item True/False rubric: 1->10%, 2->25%, 3->50%, 4->100%
    const ratioMap: Record<number, number> = { 0: 0, 1: 0.1, 2: 0.25, 3: 0.5, 4: 1 };
    const ratio = ratioMap[matches] ?? 0;
    return {
      isCorrect: matches === 4,
      earnedPoints: Number((pts * ratio).toFixed(2)),
      maxPoints: pts,
      correctSubCount: matches,
    };
  }

  if (format === 'short_answer') {
    const normGiven = normalizeShortAnswer(studentAnswer);
    const normExpected = normalizeShortAnswer(correctAnswer);
    const isCorrect = Boolean(normGiven) && normGiven === normExpected;
    return {
      isCorrect,
      earnedPoints: isCorrect ? pts : 0,
      maxPoints: pts,
    };
  }

  // Essay defaults to self/AI-assisted scoring (not auto-zero unless blank)
  const hasAnswer = studentAnswer.trim().length > 0;
  return {
    isCorrect: false,
    earnedPoints: 0,
    maxPoints: pts,
    correctSubCount: hasAnswer ? 1 : 0,
  };
}

export function computeEarnedBadges(
  profile: UserProfile,
  practiceAttempts: PracticeAttempt[],
  examAttempts: ExamAttempt[],
  latestAccuracy?: number,
  latestExamScore?: number,
  latestWasMock?: boolean,
): string[] {
  const set = new Set<string>(profile.badges || []);
  if (practiceAttempts.length > 0 || profile.totalAttempted > 0) {
    set.add('first_practice');
  }
  if ((latestAccuracy ?? 0) >= 85 || practiceAttempts.some((a) => a.accuracyPercent >= 85)) {
    set.add('sharp_accuracy');
  }
  if ((profile.completedTopicIds || []).length >= 3) {
    set.add('topic_explorer');
  }
  if (latestWasMock || examAttempts.some((e) => e.mode === 'mock_test')) {
    set.add('mock_challenger');
  }
  if ((latestExamScore ?? 0) >= 8.5 || examAttempts.some((e) => e.maxScore > 0 && (e.score / e.maxScore) * 10 >= 8.5)) {
    set.add('high_scorer');
  }
  if ((profile.totalPoints || 0) >= 500) {
    set.add('dedicated_learner');
  }
  return Array.from(set).slice(0, 50);
}

export function formatDurationVietnamese(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins === 0) return `${rem} giây`;
  return `${mins} phút ${rem < 10 ? '0' : ''}${rem} giây`;
}
