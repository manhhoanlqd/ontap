# Security Specification — ÔN TẬP THÔNG MINH – THCS LÊ QUÝ ĐÔN

## 1. Data Invariants
1. **Default Deny**: All unmatched paths are denied (`allow read, write: if false`).
2. **RBAC Isolation**: Teacher privileges are verified strictly via bootstrapped verified admin email (`manhhoancntt@gmail.com` with `email_verified == true`) or existence of `/admins/{uid}`. Students can never assign themselves `role: "teacher"` or edit `/admins`, `/courses`, or `/teacherSettings`.
3. **PII Privacy**: Student profiles (`/users/{uid}`), practice attempts (`/practiceAttempts/{id}`), and exam attempts (`/examAttempts/{id}`) are strictly isolated to the owning student (`studentUid == request.auth.uid`) or a verified teacher. Students cannot `list` other students' profiles or attempts.
4. **Publication & Approval Gate**: Students can only read `/courses/{courseId}` when `published == true`, subcollections when both the child doc and parent course are `published == true`, and `/questions/{qId}` only when `approved == true && published == true`.
5. **Immutable Audit Logs**: Practice and exam attempts enforce `studentUid == request.auth.uid`, `completedAt == request.time`, parent course existence via `exists(...)`, and deny student updates/deletes after submission.
6. **Path & Size Hardening**: Every single-doc path variable uses `isValidId()` (`^[a-zA-Z0-9_\-]+$`, `<= 128`), every string has a `.size()` bound, and every array has a `.size()` bound.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Role Escalation on Create**: Student creates `/users/{uid}` with `role: "teacher"`. -> `PERMISSION_DENIED`.
2. **Role Escalation on Update**: Student updates own `/users/{uid}` changing `role` from `"student"` to `"teacher"`. -> `PERMISSION_DENIED`.
3. **PII Cross-Read**: Student A attempts `get` on `/users/{studentB}` or `list` on `/users`. -> `PERMISSION_DENIED`.
4. **Unverified Admin Email Spoof**: Caller has `email: "manhhoancntt@gmail.com"` with `email_verified: false` attempting teacher write. -> `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection**: Student updates `/users/{uid}` adding extra field `isAdmin: true`. -> `PERMISSION_DENIED`.
6. **Unpublished Course Scraping**: Student queries `/courses` without `published == true` or reads an unpublished course. -> `PERMISSION_DENIED`.
7. **Unapproved Question Leak**: Student reads `/courses/{cid}/questions/{qid}` where `approved == false`. -> `PERMISSION_DENIED`.
8. **Teacher Settings Access**: Student attempts `get` or `list` on `/teacherSettings/googleSheets`. -> `PERMISSION_DENIED`.
9. **Spoofed Attempt Owner**: Student A creates `/practiceAttempts/{id}` with `studentUid: "studentB"`. -> `PERMISSION_DENIED`.
10. **Forged Timestamp**: Student creates `/examAttempts/{id}` with client-faked `completedAt` != `request.time`. -> `PERMISSION_DENIED`.
11. **Score Tampering**: Student attempts `update` on own `/examAttempts/{id}` to raise `score` from `5` to `10`. -> `PERMISSION_DENIED`.
12. **ID Poisoning & Payload Bloat**: Caller creates `/courses/../../../evil` or passes a 50KB `fullName` string. -> `PERMISSION_DENIED`.
