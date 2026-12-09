/**
 * Phase 0 Security Specification Verification Suite ("Dirty Dozen" Payloads)
 * Documents and verifies expected PERMISSION_DENIED outcomes for adversarial payloads
 * against firestore.rules when run with the Firebase Rules Emulator.
 */

export interface AdversarialCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  actor: 'studentA' | 'unverifiedAdmin' | 'unauthenticated';
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: AdversarialCase[] = [
  {
    id: 1,
    name: 'Role Escalation on Create',
    operation: 'create',
    path: '/users/studentA',
    actor: 'studentA',
    payload: { uid: 'studentA', role: 'teacher', fullName: 'Fake Teacher' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Role Escalation on Update',
    operation: 'update',
    path: '/users/studentA',
    actor: 'studentA',
    payload: { role: 'teacher' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'PII Cross-Read on Student Profile',
    operation: 'get',
    path: '/users/studentB',
    actor: 'studentA',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Unverified Admin Email Spoof',
    operation: 'create',
    path: '/courses/course_fake',
    actor: 'unverifiedAdmin',
    payload: { id: 'course_fake', title: 'Spoofed' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Shadow Field Injection on Profile Update',
    operation: 'update',
    path: '/users/studentA',
    actor: 'studentA',
    payload: { fullName: 'Nguyen An', isVerifiedTeacher: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Unpublished Course Scraping',
    operation: 'list',
    path: '/courses',
    actor: 'studentA',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Unapproved Question Answer Leak',
    operation: 'get',
    path: '/courses/course_1/questions/q_unapproved',
    actor: 'studentA',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Teacher Settings Read by Student',
    operation: 'get',
    path: '/teacherSettings/googleSheets',
    actor: 'studentA',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Spoofed Practice Attempt Owner',
    operation: 'create',
    path: '/practiceAttempts/att_spoof',
    actor: 'studentA',
    payload: { studentUid: 'studentB', courseId: 'course_1', score: 10 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Forged Timestamp on Exam Attempt',
    operation: 'create',
    path: '/examAttempts/ex_forged',
    actor: 'studentA',
    payload: { studentUid: 'studentA', courseId: 'course_1', completedAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Post-Submission Score Tampering',
    operation: 'update',
    path: '/examAttempts/ex_1',
    actor: 'studentA',
    payload: { score: 10 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'ID Poisoning & Payload Bloat',
    operation: 'create',
    path: '/courses/bad..id..1234',
    actor: 'studentA',
    payload: { fullName: 'A'.repeat(50000) },
    expected: 'PERMISSION_DENIED',
  },
];
