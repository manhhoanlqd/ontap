import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import multer from 'multer';
import * as XLSX from 'xlsx';
import mammoth from 'mammoth';
import crypto from 'crypto';
import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai';

dotenv.config({ quiet: true });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BOOTSTRAPPED_TEACHER_EMAIL = 'manhhoancntt@gmail.com';
const MODEL_NAME = (process.env.GEMINI_MODEL || '').trim() || 'gemini-4-hydrogen';
const FALLBACK_MODEL_NAME = 'gemini-3.5-flash-lite';

// Load Firebase public config for ID token verification via Identity Toolkit & stateless admin lookup
let firebaseWebApiKey = (process.env.FIREBASE_WEB_API_KEY || '').trim();
let firebaseProjectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
let firestoreDatabaseId = (process.env.FIREBASE_DATABASE_ID || '').trim() || '(default)';
try {
  const candidatePaths = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(__dirname, '..', 'firebase-applet-config.json'),
    path.resolve(__dirname, 'firebase-applet-config.json'),
  ];
  const cfgPath = candidatePaths.find((p) => fs.existsSync(p));
  if (cfgPath) {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (!firebaseWebApiKey && typeof parsed.apiKey === 'string') {
      firebaseWebApiKey = parsed.apiKey;
    }
    if (!firebaseProjectId && typeof parsed.projectId === 'string') {
      firebaseProjectId = parsed.projectId;
    }
    if (
      (!process.env.FIREBASE_DATABASE_ID || !process.env.FIREBASE_DATABASE_ID.trim()) &&
      typeof parsed.firestoreDatabaseId === 'string' &&
      parsed.firestoreDatabaseId.trim()
    ) {
      firestoreDatabaseId = parsed.firestoreDatabaseId.trim();
    }
  }
} catch (err) {
  console.error('Failed to read firebase-applet-config.json:', err);
}

let cachedAiClient: GoogleGenAI | null = null;
function getAiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error(
      'Máy chủ chưa cấu hình GEMINI_API_KEY. Nếu bạn đang chạy trên Vercel, hãy vào Project Settings > Environment Variables để thêm GEMINI_API_KEY rồi Redeploy.',
    );
  }
  if (!cachedAiClient) {
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAiClient;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024, // 15MB
  },
});

// Runtime state for verified Google Sheets Apps Script URL (teacher-configured or env)
let runtimeAppsScriptUrl = '';
const runtimeAuthorizedTeacherUids = new Set<string>();

// Short-lived in-memory cache for verified Firebase ID tokens (5 min TTL)
interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  expiresAt: number;
}
const tokenCache = new Map<string, VerifiedUser>();

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedUser | null> {
  if (!idToken || !firebaseWebApiKey) return null;
  const cacheKey = crypto.createHash('sha256').update(idToken).digest('hex');
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseWebApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const u = data.users?.[0];
    if (!u?.localId || !u?.email) return null;
    const verified: VerifiedUser = {
      uid: u.localId,
      email: u.email,
      emailVerified: Boolean(u.emailVerified),
      expiresAt: Date.now() + 5 * 60 * 1000,
    };
    tokenCache.set(cacheKey, verified);
    return verified;
  } catch {
    return null;
  }
}

interface AuthedRequest extends express.Request {
  authUser?: VerifiedUser;
  authIdToken?: string;
}

async function requireAuth(
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction,
) {
  const customHeader = req.headers['x-firebase-auth'];
  let idToken = typeof customHeader === 'string' ? customHeader.trim() : '';
  if (!idToken) {
    const authHeader = req.headers.authorization || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match) idToken = match[1].trim();
  }
  if (!idToken) {
    res.status(401).json({ error: 'Vui lòng đăng nhập để sử dụng chức năng này.' });
    return;
  }
  const user = await verifyFirebaseIdToken(idToken);
  if (!user || !user.emailVerified) {
    res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ hoặc email chưa xác thực.' });
    return;
  }
  req.authUser = user;
  req.authIdToken = idToken;
  next();
}

function isServerTeacher(user: VerifiedUser, teacherClaimUid?: string): boolean {
  if (!user.emailVerified) return false;
  if (user.email.toLowerCase() === BOOTSTRAPPED_TEACHER_EMAIL.toLowerCase()) return true;
  if (runtimeAuthorizedTeacherUids.has(user.uid)) return true;
  if (teacherClaimUid && runtimeAuthorizedTeacherUids.has(teacherClaimUid)) return true;
  return false;
}

async function checkFirestoreAdminDoc(uid: string, idToken: string): Promise<boolean> {
  if (!firebaseProjectId || !idToken || !uid) return false;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseProjectId)}/databases/${encodeURIComponent(firestoreDatabaseId)}/documents/admins/${encodeURIComponent(uid)}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (resp.ok) {
      runtimeAuthorizedTeacherUids.add(uid);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function requireTeacher(
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction,
) {
  if (!req.authUser) {
    res.status(403).json({ error: 'Chức năng này chỉ dành cho tài khoản Giáo viên.' });
    return;
  }
  if (isServerTeacher(req.authUser)) {
    next();
    return;
  }
  // Stateless fallback for serverless environments (e.g. Vercel cold starts)
  if (req.authIdToken && (await checkFirestoreAdminDoc(req.authUser.uid, req.authIdToken))) {
    next();
    return;
  }
  res.status(403).json({ error: 'Chức năng này chỉ dành cho tài khoản Giáo viên.' });
}

// Strict SSRF allowlist for Google Apps Script URLs only
function validateAppsScriptUrl(rawUrl: string): { valid: boolean; url?: string; reason?: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'URL Google Apps Script không được để trống.' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return { valid: false, reason: 'URL kết nối bắt buộc phải sử dụng giao thức HTTPS.' };
    }
    const allowedHosts = ['script.google.com', 'script.googleusercontent.com'];
    if (!allowedHosts.includes(parsed.hostname)) {
      return {
        valid: false,
        reason: 'Chỉ chấp nhận URL triển khai Web App hợp lệ từ script.google.com.',
      };
    }
    if (!parsed.pathname.includes('/macros/s/')) {
      return {
        valid: false,
        reason: 'URL Apps Script Web App phải có dạng https://script.google.com/macros/s/.../exec',
      };
    }
    return { valid: true, url: parsed.toString() };
  } catch {
    return { valid: false, reason: 'Định dạng URL không hợp lệ.' };
  }
}

function getEffectiveAppsScriptUrl(): { url: string; source: 'env' | 'runtime' | 'none' } {
  const envUrl = (process.env.GOOGLE_SHEETS_WEBHOOK_URL || '').trim();
  if (envUrl && validateAppsScriptUrl(envUrl).valid) {
    return { url: envUrl, source: 'env' };
  }
  if (runtimeAppsScriptUrl && validateAppsScriptUrl(runtimeAppsScriptUrl).valid) {
    return { url: runtimeAppsScriptUrl, source: 'runtime' };
  }
  return { url: '', source: 'none' };
}

async function extractFileContentForAI(file: Express.Multer.File): Promise<{
  kind: 'text' | 'inline';
  text?: string;
  mimeType?: string;
  base64?: string;
  fileName: string;
}> {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = (file.mimetype || '').toLowerCase();

  if (ext === '.xlsx' || ext === '.xls' || mime.includes('spreadsheet') || mime.includes('excel')) {
    const workbook = XLSX.read(file.buffer, { type: 'buffer' });
    const sheetsText: string[] = [];
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false });
      sheetsText.push(`--- TRANG TÍNH: ${sheetName} ---\n${csv}`);
    }
    return {
      kind: 'text',
      text: sheetsText.join('\n\n').slice(0, 60000),
      fileName: file.originalname,
    };
  }

  if (ext === '.docx' || mime.includes('wordprocessingml')) {
    const result = await mammoth.extractRawText({ buffer: file.buffer });
    return {
      kind: 'text',
      text: (result.value || '').slice(0, 60000),
      fileName: file.originalname,
    };
  }

  if (ext === '.txt' || ext === '.csv' || ext === '.md' || mime.startsWith('text/')) {
    return {
      kind: 'text',
      text: file.buffer.toString('utf8').slice(0, 60000),
      fileName: file.originalname,
    };
  }

  if (
    ext === '.pdf' ||
    mime === 'application/pdf' ||
    mime.startsWith('image/') ||
    ['.png', '.jpg', '.jpeg', '.webp'].includes(ext)
  ) {
    const resolvedMime =
      ext === '.pdf'
        ? 'application/pdf'
        : ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : mime.startsWith('image/')
              ? mime
              : 'image/jpeg';
    return {
      kind: 'inline',
      mimeType: resolvedMime,
      base64: file.buffer.toString('base64'),
      fileName: file.originalname,
    };
  }

  throw new Error(
    `Định dạng tệp "${ext || mime}" chưa được hỗ trợ. Vui lòng tải Excel (.xlsx/.xls), Word (.docx), PDF (.pdf) hoặc Hình ảnh (.png/.jpg/.webp).`,
  );
}

function parseJsonResponse<T>(rawText: string | undefined, fallbackMsg: string): T {
  const cleaned = (rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) {
    throw new Error(fallbackMsg);
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    throw new Error(`${fallbackMsg} (Phản hồi không đúng chuẩn JSON)`);
  }
}

function isTransientGeminiError(err: unknown): boolean {
  const raw = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const status =
    (err as { status?: number; code?: number } | null)?.status ??
    (err as { code?: number } | null)?.code;
  if (status === 503 || status === 500 || status === 502 || status === 504) return true;
  return (
    raw.includes('503') ||
    raw.includes('unavailable') ||
    raw.includes('high demand') ||
    raw.includes('overloaded') ||
    raw.includes('deadline_exceeded') ||
    raw.includes('internal') ||
    raw.includes('econnreset') ||
    raw.includes('etimedout') ||
    raw.includes('fetch failed')
  );
}

function isModelNotFoundError(err: unknown): boolean {
  const raw = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const status =
    (err as { status?: number; code?: number } | null)?.status ??
    (err as { code?: number } | null)?.code;
  if (status === 404) return true;
  return (
    raw.includes('not_found') ||
    raw.includes('not found') ||
    raw.includes('not supported for generatecontent')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`DEADLINE_EXCEEDED: ${label} exceeded ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

let primaryCooldownUntil = 0;

async function generateContentWithRetry(
  params: GenerateContentParameters,
): Promise<GenerateContentResponse> {
  const ai = getAiClient();
  const isVercel = Boolean(process.env.VERCEL);
  const isPrimaryTarget = params.model === MODEL_NAME;
  const skipPrimary = isPrimaryTarget && Date.now() < primaryCooldownUntil;
  let lastError: unknown;

  const primaryTimeoutMs = isVercel ? 25_000 : 50_000;
  const fallbackTimeoutMs = isVercel ? 24_000 : 45_000;

  if (!skipPrimary) {
    const maxPrimaryAttempts = isVercel ? 1 : 2;
    for (let attempt = 1; attempt <= maxPrimaryAttempts; attempt++) {
      try {
        return await withTimeout(
          ai.models.generateContent(params),
          primaryTimeoutMs,
          `Gemini ${params.model}`,
        );
      } catch (err) {
        lastError = err;
        if (isModelNotFoundError(err)) {
          break;
        }
        if (!isTransientGeminiError(err)) {
          throw err;
        }
        if (attempt < maxPrimaryAttempts) {
          const delayMs = 1200 * attempt + Math.floor(Math.random() * 400);
          console.log(
            `[Gemini] Retrying ${params.model} (${attempt}/${maxPrimaryAttempts}) in ${delayMs}ms after transient upstream spike...`,
          );
          await sleep(delayMs);
        }
      }
    }

    if (isPrimaryTarget) {
      // Briefly route subsequent burst requests to fallback while primary cools down
      primaryCooldownUntil = Date.now() + 60_000;
    }
  }

  // Fallback to free-tier lite model on transient overload, timeout, or unavailable model alias
  if (params.model !== FALLBACK_MODEL_NAME) {
    if (!skipPrimary) {
      console.log(
        `[Gemini] Switching to ${FALLBACK_MODEL_NAME} due to slow/unavailable response on ${params.model}.`,
      );
      await sleep(isVercel ? 200 : 500);
    }
    const { thinkingConfig: _unusedThinkingConfig, ...restConfig } = params.config || {};
    const fallbackParams: GenerateContentParameters = {
      ...params,
      model: FALLBACK_MODEL_NAME,
      config: restConfig,
    };

    const maxFallbackAttempts = isVercel ? 1 : 2;
    for (let attempt = 1; attempt <= maxFallbackAttempts; attempt++) {
      try {
        return await withTimeout(
          ai.models.generateContent(fallbackParams),
          fallbackTimeoutMs,
          `Gemini ${FALLBACK_MODEL_NAME}`,
        );
      } catch (err) {
        lastError = err;
        if (!isTransientGeminiError(err) || attempt === maxFallbackAttempts) {
          throw err;
        }
        await sleep(1200);
      }
    }
  }

  throw lastError;
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 403,
      message:
        'Khóa GEMINI_API_KEY chưa hợp lệ hoặc thiếu quyền. Vui lòng kiểm tra lại biến GEMINI_API_KEY trong phần Settings > Environment Variables.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: 'Hệ thống AI tạm thời đạt giới hạn lượt gọi. Vui lòng thử lại sau ít phút.',
    };
  }
  if (
    raw.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    return {
      status: 503,
      message:
        'Máy chủ AI Google đang có lượng truy cập cao tạm thời (lỗi 503). Hệ thống đã tự động thử lại nhưng vẫn đang bận — vui lòng đợi khoảng 15–30 giây rồi bấm thử lại.',
    };
  }
  if (lower.includes('deadline_exceeded') || lower.includes('etimedout')) {
    return {
      status: 504,
      message:
        'Phản hồi AI chậm hơn dự kiến (quá thời gian chờ). Hệ thống đang tự động thử lại, hoặc bạn có thể bấm thử lại sau giây lát.',
    };
  }
  return {
    status: 500,
    message: raw || 'Đã xảy ra lỗi khi xử lý yêu cầu AI.',
  };
}

export const app = express();
app.use(express.json({ limit: '6mb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    hasGeminiKey: Boolean((process.env.GEMINI_API_KEY || '').trim()),
    hasFirebaseConfig: Boolean(firebaseWebApiKey),
    runtime: process.env.VERCEL ? 'vercel' : 'node',
  });
});

// Sync teacher UID allowlist from primary admin so additional teachers can call teacher AI endpoints
app.post('/api/admin/sync-teachers', requireAuth, requireTeacher, (req: AuthedRequest, res) => {
  const uids = Array.isArray(req.body?.teacherUids) ? req.body.teacherUids : [];
  runtimeAuthorizedTeacherUids.clear();
  for (const id of uids) {
    if (typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
      runtimeAuthorizedTeacherUids.add(id);
    }
  }
  res.json({ ok: true, count: runtimeAuthorizedTeacherUids.size });
});

const MAX_TEXTBOOK_FILES = 15;
const MAX_TOTAL_INLINE_BYTES = 35 * 1024 * 1024; // 35MB total for inline PDFs/images

const formatUploadError = (err: unknown): string => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return 'Có tệp tải lên vượt quá giới hạn 15MB/tệp. Vui lòng nén nhỏ tệp hoặc chia nhỏ tài liệu.';
    }
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
      return `Số lượng tệp Sách giáo khoa đối chiếu vượt quá giới hạn tối đa ${MAX_TEXTBOOK_FILES} tệp.`;
    }
  }
  return err instanceof Error ? `Lỗi tải tệp lên máy chủ: ${err.message}` : 'Không thể xử lý tệp tải lên.';
};

async function appendTextbookFilesToParts(
  textbookFiles: Express.Multer.File[],
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>,
): Promise<void> {
  if (textbookFiles.length === 0) return;

  const perTextFileBudget = Math.max(8000, Math.floor(80000 / textbookFiles.length));
  let totalInlineBytes = 0;

  for (let idx = 0; idx < textbookFiles.length; idx++) {
    const tbFile = textbookFiles[idx];
    const tbExtracted = await extractFileContentForAI(tbFile);
    const labelIdx = `${idx + 1}/${textbookFiles.length}`;

    if (tbExtracted.kind === 'text' && tbExtracted.text) {
      parts.push({
        text: `=== TÀI LIỆU SÁCH GIÁO KHOA ĐỐI CHIẾU [${labelIdx}] (${tbExtracted.fileName}) ===\n${tbExtracted.text.slice(0, perTextFileBudget)}`,
      });
    } else if (tbExtracted.kind === 'inline' && tbExtracted.mimeType && tbExtracted.base64) {
      totalInlineBytes += tbFile.size || 0;
      if (totalInlineBytes > MAX_TOTAL_INLINE_BYTES) {
        throw new Error(
          'Tổng dung lượng các tệp PDF/Hình ảnh sách giáo khoa vượt quá 35MB. Vui lòng giảm số trang ảnh hoặc nén nhẹ PDF rồi thử lại.',
        );
      }
      parts.push({
        inlineData: { mimeType: tbExtracted.mimeType, data: tbExtracted.base64 },
      });
      parts.push({
        text: `Tệp đính kèm [${labelIdx}] trên là tài liệu Sách giáo khoa tham chiếu (${tbExtracted.fileName}).`,
      });
    }
  }
}

// 1. ANALYZE UPLOADED EXAM MATRIX (Excel, Word, PDF, Image, or pasted text + multiple textbook files)
const matrixUploadMiddleware: express.RequestHandler = (req, res, next) => {
  upload.fields([
    { name: 'matrixFile', maxCount: 1 },
    { name: 'textbookFiles', maxCount: MAX_TEXTBOOK_FILES },
    { name: 'textbookFile', maxCount: MAX_TEXTBOOK_FILES },
  ])(req, res, (err: unknown) => {
    if (err) {
      res.status(400).json({ error: formatUploadError(err) });
      return;
    }
    next();
  });
};

const optionalCurriculumUploadMiddleware: express.RequestHandler = (req, res, next) => {
  if (!req.is('multipart/form-data')) {
    next();
    return;
  }
  upload.fields([
    { name: 'textbookFiles', maxCount: MAX_TEXTBOOK_FILES },
    { name: 'textbookFile', maxCount: MAX_TEXTBOOK_FILES },
  ])(req, res, (err: unknown) => {
    if (err) {
      res.status(400).json({ error: formatUploadError(err) });
      return;
    }
    next();
  });
};

app.post(
  '/api/ai/analyze-matrix',
  requireAuth,
  requireTeacher,
  matrixUploadMiddleware,
  async (req: AuthedRequest, res) => {
    try {
      if (!(process.env.GEMINI_API_KEY || '').trim()) {
        res.status(500).json({
          error:
            'Máy chủ chưa cấu hình GEMINI_API_KEY. Hãy thêm biến GEMINI_API_KEY trong Project Settings > Environment Variables trên Vercel rồi Redeploy.',
        });
        return;
      }

      const files = req.files as Record<string, Express.Multer.File[]> | undefined;
      const matrixFile = files?.matrixFile?.[0];
      const textbookFiles: Express.Multer.File[] = [
        ...(files?.textbookFiles || []),
        ...(files?.textbookFile || []),
      ];
      const matrixText = typeof req.body?.matrixText === 'string' ? req.body.matrixText.trim() : '';
      const textbookNotes = typeof req.body?.textbookNotes === 'string' ? req.body.textbookNotes.trim() : '';

      if (!matrixFile && !matrixText) {
        res.status(400).json({
          error: 'Vui lòng tải tệp Ma trận đề (Excel, Word, PDF, Hình ảnh) hoặc dán nội dung ma trận.',
        });
        return;
      }

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

      if (matrixFile) {
        const extracted = await extractFileContentForAI(matrixFile);
        if (extracted.kind === 'text' && extracted.text) {
          parts.push({
            text: `=== NỘI DUNG MA TRẬN ĐỀ KIỂM TRA (Tệp: ${extracted.fileName}) ===\n${extracted.text}`,
          });
        } else if (extracted.kind === 'inline' && extracted.mimeType && extracted.base64) {
          parts.push({
            inlineData: { mimeType: extracted.mimeType, data: extracted.base64 },
          });
          parts.push({
            text: `Tệp đính kèm trên là Ma trận / Bản đặc tả đề kiểm tra (${extracted.fileName}). Hãy đọc kỹ toàn bộ bảng, số liệu, yêu cầu cần đạt và tỷ trọng điểm.`,
          });
        }
      }

      if (matrixText) {
        parts.push({
          text: `=== NỘI DUNG MA TRẬN GIÁO VIÊN NHẬP / BỔ SUNG ===\n${matrixText.slice(0, 40000)}`,
        });
      }

      let hasTextbookAttachment = false;
      if (textbookFiles.length > 0) {
        hasTextbookAttachment = true;
        await appendTextbookFilesToParts(textbookFiles, parts);
      }
      if (textbookNotes) {
        hasTextbookAttachment = true;
        parts.push({
          text: `=== GHI CHÚ SÁCH GIÁO KHOA TỪ GIÁO VIÊN ===\n${textbookNotes.slice(0, 15000)}`,
        });
      }

      const textbookCrossCheckInstruction =
        textbookFiles.length > 0
          ? `3. Giáo viên đã đính kèm ${textbookFiles.length} tệp Sách giáo khoa đối chiếu (${textbookFiles.map((f) => f.originalname).join(', ')}). Hãy ĐỐI CHIẾU CHÉO tất cả các tệp SGK này với Ma trận đề kiểm tra để xác minh chính xác tên Bộ sách giáo khoa, tên chương/bài học, đơn vị kiến thức trọng tâm và yêu cầu cần đạt. Nếu phát hiện điểm chưa khớp giữa Ma trận và tài liệu SGK đính kèm, ghi rõ vào "teacherWarnings".`
          : `3. Nếu giáo viên CHƯA cung cấp tệp/ghi chú sách giáo khoa đối chiếu (hasTextbookAttachment=${hasTextbookAttachment}), hãy thêm một cảnh báo minh bạch trong "teacherWarnings" đề nghị giáo viên kiểm tra đối chiếu với SGK hoặc bổ sung trích đoạn SGK nếu cần.`;

      parts.push({
        text: `Hãy phân tích thật chính xác Ma trận đề kiểm tra trên theo Chương trình GDPT 2018 của Việt Nam.
NGUYÊN TẮC BẮT BUỘC:
1. Chỉ trích xuất thông tin CÓ THẬT trong ma trận (và tài liệu SGK đối chiếu nếu có). KHÔNG tự suy đoán nếu cả ma trận lẫn tài liệu đính kèm đều thiếu thông tin về Bộ sách giáo khoa (Kết nối tri thức / Chân trời sáng tạo / Cánh Diều), Phạm vi kiến thức, Khối lớp, Môn học, hoặc Thời gian làm bài.
2. Nếu thiếu bất kỳ thông tin nào (đặc biệt là textbookSeries hoặc knowledgeScope), ghi rõ tên trường còn thiếu vào mảng "missingFields" và viết lời nhắc cụ thể cho giáo viên vào "teacherWarnings", đồng thời để trống ("") trường bị thiếu thay vì tự bịa.
${textbookCrossCheckInstruction}
4. Xác định ĐẦY ĐỦ tất cả các dạng bài có trong ma trận trong "problemTypesPreview", không bỏ sót dạng nào.
5. Trả về JSON khớp tuyệt đối với schema.`,
      });

      const response = await generateContentWithRetry({
        model: MODEL_NAME,
        contents: { parts },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'Bạn là chuyên gia khảo thí và đánh giá năng lực học sinh phổ thông Việt Nam (CT GDPT 2018). Phân tích ma trận đề kiểm tra và đối chiếu sách giáo khoa chuẩn xác, trung thực, không bịa đặt thông tin còn thiếu.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              subject: {
                type: Type.STRING,
                description: 'Tên môn học (vd: Toán học, Khoa học tự nhiên, Ngữ văn...). Để rỗng nếu không rõ.',
              },
              grade: {
                type: Type.STRING,
                description: 'Khối lớp (vd: Lớp 6, Lớp 7, Lớp 8, Lớp 9...). Để rỗng nếu không rõ.',
              },
              textbookSeries: {
                type: Type.STRING,
                description: 'Bộ sách giáo khoa nếu ghi rõ trong ma trận hoặc tài liệu SGK đính kèm. Để rỗng nếu không rõ.',
              },
              examType: {
                type: Type.STRING,
                description: 'Loại bài kiểm tra (vd: Kiểm tra Giữa học kì I, Cuối học kì II...).',
              },
              durationMinutes: {
                type: Type.NUMBER,
                description: 'Thời gian làm bài (phút). Nếu không ghi, đặt 0.',
              },
              totalScore: { type: Type.NUMBER, description: 'Tổng điểm (thường là 10).' },
              knowledgeScope: {
                type: Type.STRING,
                description: 'Phạm vi kiến thức (các chương/bài học). Để rỗng nếu không rõ.',
              },
              chapters: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    chapterName: { type: Type.STRING },
                    topicTitle: { type: Type.STRING },
                    lessonNames: { type: Type.ARRAY, items: { type: Type.STRING } },
                    learningObjectives: { type: Type.ARRAY, items: { type: Type.STRING } },
                    coreUnits: { type: Type.ARRAY, items: { type: Type.STRING } },
                    weightPercent: { type: Type.NUMBER },
                  },
                  required: [
                    'chapterName',
                    'topicTitle',
                    'lessonNames',
                    'learningObjectives',
                    'coreUnits',
                    'weightPercent',
                  ],
                },
              },
              questionFormats: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    format: {
                      type: Type.STRING,
                      description: 'multiple_choice | true_false | short_answer | essay',
                    },
                    label: { type: Type.STRING },
                    count: { type: Type.NUMBER },
                    points: { type: Type.NUMBER },
                  },
                  required: ['format', 'label', 'count', 'points'],
                },
              },
              cognitiveLevels: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    level: {
                      type: Type.STRING,
                      description: 'nhan_biet | thong_hieu | van_dung | van_dung_cao',
                    },
                    label: { type: Type.STRING },
                    count: { type: Type.NUMBER },
                    percent: { type: Type.NUMBER },
                  },
                  required: ['level', 'label', 'count', 'percent'],
                },
              },
              problemTypesPreview: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    topicTitle: { type: Type.STRING },
                    cognitiveLevels: { type: Type.ARRAY, items: { type: Type.STRING } },
                    questionCountInMatrix: { type: Type.NUMBER },
                    scoreWeight: { type: Type.NUMBER },
                  },
                  required: [
                    'name',
                    'topicTitle',
                    'cognitiveLevels',
                    'questionCountInMatrix',
                    'scoreWeight',
                  ],
                },
              },
              missingFields: { type: Type.ARRAY, items: { type: Type.STRING } },
              teacherWarnings: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'subject',
              'grade',
              'textbookSeries',
              'examType',
              'durationMinutes',
              'totalScore',
              'knowledgeScope',
              'chapters',
              'questionFormats',
              'cognitiveLevels',
              'problemTypesPreview',
              'missingFields',
              'teacherWarnings',
            ],
          },
        },
      });

      const parsed = parseJsonResponse<Record<string, unknown>>(
        response.text,
        'Không thể phân tích kết quả ma trận từ AI.',
      );
      res.json({
        analysis: parsed,
        hasTextbookAttachment,
        textbookFileCount: textbookFiles.length,
        textbookFileNames: textbookFiles.map((f) => f.originalname),
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  },
);

// 2. GENERATE KNOWLEDGE MAP (TOPICS) & ALL PROBLEM TYPES (8 MANDATORY PARTS)
app.post(
  '/api/ai/generate-curriculum',
  requireAuth,
  requireTeacher,
  optionalCurriculumUploadMiddleware,
  async (req: AuthedRequest, res) => {
    try {
      let analysis = req.body?.analysis;
      if (typeof analysis === 'string') {
        try {
          analysis = JSON.parse(analysis);
        } catch {
          res.status(400).json({ error: 'Dữ liệu ma trận không hợp lệ.' });
          return;
        }
      }
      const textbookNotes = typeof req.body?.textbookNotes === 'string' ? req.body.textbookNotes : '';
      const files = req.files as Record<string, Express.Multer.File[]> | undefined;
      const textbookFiles: Express.Multer.File[] = [
        ...(files?.textbookFiles || []),
        ...(files?.textbookFile || []),
      ];

      if (!analysis || !analysis.subject || !analysis.grade) {
        res.status(400).json({ error: 'Thiếu dữ liệu ma trận đã xác nhận.' });
        return;
      }

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      if (textbookFiles.length > 0) {
        await appendTextbookFilesToParts(textbookFiles, parts);
      }

      const prompt = `Căn cứ vào Ma trận đề kiểm tra đã được giáo viên xác nhận dưới đây:
${JSON.stringify(analysis, null, 2)}

${textbookNotes ? `Tài liệu / ghi chú Sách giáo khoa giáo viên cung cấp:\n${String(textbookNotes).slice(0, 15000)}` : ''}
${textbookFiles.length > 0 ? `LƯU Ý ĐỐI CHIẾU SGK: Giáo viên đã đính kèm ${textbookFiles.length} tệp Sách giáo khoa (${textbookFiles.map((f) => f.originalname).join(', ')}). Hãy bám sát tuyệt đối thuật ngữ, ký hiệu, định nghĩa, công thức và ví dụ chuẩn trong các tệp SGK đính kèm trên.` : ''}

Hãy xây dựng đầy đủ và chuẩn xác:
1. "topics" (Bản đồ kiến thức ôn tập): tương ứng với các chương/chủ đề trong ma trận. Mỗi chủ đề gồm:
   - chapterName, title, lessonName, learningObjectives (mảng), coreKnowledge (tóm tắt ngắn gọn, súc tích, bám sát SGK), definitions (khái niệm/định nghĩa), formulasAndRules (công thức/quy tắc/tính chất, dùng cú pháp LaTeX trong $...$ nếu là môn Toán/KHTN), mustRemember (những kiến thức BẮT BUỘC học sinh phải nắm vững), commonMistakes (những lỗi học sinh hay mắc), examples (1-2 ví dụ minh họa có đề bài và lời giải chi tiết), weightPercent.
2. "problemTypes" (Thống kê ĐẦY ĐỦ tất cả các dạng bài có trong ma trận, KHÔNG BỎ SÓT dạng nào): Mỗi dạng bài BẮT BUỘC có đủ 8 phần:
   - topicTitle (khớp với title của topic tương ứng)
   - name (1. Tên dạng bài)
   - requiredKnowledge (2. Kiến thức cần sử dụng)
   - identificationSigns (3. Dấu hiệu nhận biết dạng bài)
   - solutionMethod (4. Phương pháp giải)
   - steps (5. Các bước thực hiện - mảng từng bước rõ ràng)
   - workedExample (6. Ví dụ minh họa có lời giải: { problem, solution })
   - commonMistakes (7. Những lỗi thường gặp - mảng)
   - answerCheckTips (8. Mẹo kiểm tra đáp án - mảng)
   - cognitiveLevels (mảng gồm các giá trị: nhan_biet, thong_hieu, van_dung, van_dung_cao)
   - questionCountInMatrix, scoreWeight.

NGUYÊN TẮC BẮT BUỘC: Bám sát bộ sách "${analysis.textbookSeries}", khối "${analysis.grade}", môn "${analysis.subject}", KHÔNG mở rộng lan man ngoài phạm vi kiểm tra. Ngôn ngữ trong sáng, dễ hiểu với học sinh.`;

      parts.push({ text: prompt });

      const response = await generateContentWithRetry({
        model: MODEL_NAME,
        contents: { parts },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'Bạn là chuyên gia biên soạn chương trình ôn tập phổ thông Việt Nam. Trình bày chính xác tuyệt đối về kiến thức khoa học, công thức, và bám sát sách giáo khoa.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              topics: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    chapterName: { type: Type.STRING },
                    title: { type: Type.STRING },
                    lessonName: { type: Type.STRING },
                    learningObjectives: { type: Type.ARRAY, items: { type: Type.STRING } },
                    coreKnowledge: { type: Type.STRING },
                    definitions: { type: Type.ARRAY, items: { type: Type.STRING } },
                    formulasAndRules: { type: Type.ARRAY, items: { type: Type.STRING } },
                    mustRemember: { type: Type.ARRAY, items: { type: Type.STRING } },
                    commonMistakes: { type: Type.ARRAY, items: { type: Type.STRING } },
                    examples: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          problem: { type: Type.STRING },
                          solution: { type: Type.STRING },
                        },
                        required: ['problem', 'solution'],
                      },
                    },
                    weightPercent: { type: Type.NUMBER },
                  },
                  required: [
                    'chapterName',
                    'title',
                    'lessonName',
                    'learningObjectives',
                    'coreKnowledge',
                    'definitions',
                    'formulasAndRules',
                    'mustRemember',
                    'commonMistakes',
                    'examples',
                    'weightPercent',
                  ],
                },
              },
              problemTypes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    topicTitle: { type: Type.STRING },
                    name: { type: Type.STRING },
                    requiredKnowledge: { type: Type.STRING },
                    identificationSigns: { type: Type.STRING },
                    solutionMethod: { type: Type.STRING },
                    steps: { type: Type.ARRAY, items: { type: Type.STRING } },
                    workedExample: {
                      type: Type.OBJECT,
                      properties: {
                        problem: { type: Type.STRING },
                        solution: { type: Type.STRING },
                      },
                      required: ['problem', 'solution'],
                    },
                    commonMistakes: { type: Type.ARRAY, items: { type: Type.STRING } },
                    answerCheckTips: { type: Type.ARRAY, items: { type: Type.STRING } },
                    cognitiveLevels: { type: Type.ARRAY, items: { type: Type.STRING } },
                    questionCountInMatrix: { type: Type.NUMBER },
                    scoreWeight: { type: Type.NUMBER },
                  },
                  required: [
                    'topicTitle',
                    'name',
                    'requiredKnowledge',
                    'identificationSigns',
                    'solutionMethod',
                    'steps',
                    'workedExample',
                    'commonMistakes',
                    'answerCheckTips',
                    'cognitiveLevels',
                    'questionCountInMatrix',
                    'scoreWeight',
                  ],
                },
              },
            },
            required: ['topics', 'problemTypes'],
          },
        },
      });

      const parsed = parseJsonResponse<{ topics: unknown[]; problemTypes: unknown[] }>(
        response.text,
        'Không thể tạo bản đồ kiến thức và dạng bài.',
      );
      res.json(parsed);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  },
);

// 3. GENERATE QUESTION BANK (Foundation per topic OR batched 5+5+5(+VDC) per Problem Type)
app.post('/api/ai/generate-questions', requireAuth, requireTeacher, async (req: AuthedRequest, res) => {
  try {
    const { courseMeta, mode, topic, problemType, includeAdvanced, difficultyBatch, count } =
      req.body || {};
    if (!courseMeta || !mode) {
      res.status(400).json({ error: 'Thiếu thông tin để tạo ngân hàng câu hỏi.' });
      return;
    }

    const difficultyLabelMap: Record<string, string> = {
      nhan_biet: 'Nhận biết / Cơ bản',
      thong_hieu: 'Thông hiểu',
      van_dung: 'Vận dụng',
      van_dung_cao: 'Vận dụng cao',
    };

    let taskInstructions = '';
    if (mode === 'foundation') {
      taskInstructions = `Tạo bộ 6 bài tập CỦNG CỐ KIẾN THỨC CƠ BẢN cho chủ đề "${topic?.title}" (${topic?.lessonName}):
- 2 câu Nhận biết (difficulty: "nhan_biet")
- 2 câu Thông hiểu (difficulty: "thong_hieu")
- 2 câu Vận dụng cơ bản (difficulty: "van_dung")
Kết hợp đa dạng hình thức (trắc nghiệm 4 lựa chọn, đúng/sai hoặc trả lời ngắn phù hợp môn ${courseMeta.subject}).`;
    } else if (
      typeof difficultyBatch === 'string' &&
      difficultyBatch in difficultyLabelMap
    ) {
      const targetCount = Math.min(8, Math.max(2, Number(count) || 5));
      taskInstructions = `Tạo ĐÚNG ${targetCount} bài tập mức độ ${difficultyLabelMap[difficultyBatch]} (tất cả đều có difficulty: "${difficultyBatch}") cho DẠNG BÀI "${problemType?.name}" thuộc chủ đề "${topic?.title}".
Các câu hỏi phải ĐA DẠNG ngữ cảnh, số liệu, hình thức (linh hoạt giữa multiple_choice, short_answer, true_false, essay phù hợp ma trận), KHÔNG lặp lại máy móc!`;
    } else {
      const advNote = includeAdvanced
        ? '\n- 3 bài tập Vận dụng cao (difficulty: "van_dung_cao")'
        : '';
      taskInstructions = `Tạo bộ bài tập chuyên sâu cho DẠNG BÀI "${problemType?.name}" thuộc chủ đề "${topic?.title}":
BẮT BUỘC TẠO ĐỦ:
- 5 bài tập Nhận biết / Cơ bản (difficulty: "nhan_biet")
- 5 bài tập Thông hiểu (difficulty: "thong_hieu")
- 5 bài tập Vận dụng (difficulty: "van_dung")${advNote}
Các câu hỏi phải ĐA DẠNG ngữ cảnh, số liệu, hình thức (ưu tiên đa dạng giữa multiple_choice, short_answer, true_false, essay phù hợp ma trận), KHÔNG lặp lại máy móc!`;
    }

    const prompt = `Môn học: ${courseMeta.subject} | Khối: ${courseMeta.grade} | Bộ sách: ${courseMeta.textbookSeries}
Phạm vi kiến thức: ${courseMeta.knowledgeScope}
${problemType ? `Phương pháp giải dạng bài: ${problemType.solutionMethod}` : ''}

${taskInstructions}

YÊU CẦU CHẤT LƯỢNG CHO MỖI BÀI TẬP:
1. Kiểm tra kỹ phép tính và tính đúng đắn khoa học trước khi xuất đáp án.
2. Quy chuẩn định dạng theo questionFormat:
   - "multiple_choice": đặt options là ["A. ...", "B. ...", "C. ...", "D. ..."] và correctAnswer chỉ là đúng 1 ký tự "A", "B", "C" hoặc "D".
   - "true_false": options có đúng 4 mệnh đề ["a) ...", "b) ...", "c) ...", "d) ..."], correctAnswer có dạng chuỗi 4 ký tự Đ/S phân cách bằng dấu phẩy ví dụ "Đ,S,Đ,S".
   - "short_answer": options là mảng rỗng [], correctAnswer là đáp số ngắn gọn chuẩn xác (vd: "12", "-3/2", "45 độ").
   - "essay": options là mảng rỗng [], correctAnswer là kết luận/đáp số chính của bài tự luận.
3. MỖI câu đều phải có đủ 6 phần SÚC TÍCH, DỄ HIỂU (mỗi mục 1–3 câu ngắn gọn, đi thẳng trọng tâm): prompt, correctAnswer, stepByStepSolution, whyCorrect, commonMistakeAnalysis, keyTakeaway.
4. Sử dụng LaTeX trong $...$ cho công thức Toán/Lý/Hóa nếu cần.`;

    const response = await generateContentWithRetry({
      model: MODEL_NAME,
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        systemInstruction:
          'Bạn là chuyên gia ra đề và biên soạn ngân hàng bài tập phổ thông Việt Nam. Trình bày ngắn gọn, chuẩn xác khoa học, tuyệt đối không tạo đáp án sai.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  difficulty: {
                    type: Type.STRING,
                    description: 'nhan_biet | thong_hieu | van_dung | van_dung_cao',
                  },
                  questionFormat: {
                    type: Type.STRING,
                    description: 'multiple_choice | true_false | short_answer | essay',
                  },
                  prompt: { type: Type.STRING },
                  options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  correctAnswer: { type: Type.STRING },
                  stepByStepSolution: { type: Type.STRING },
                  whyCorrect: { type: Type.STRING },
                  commonMistakeAnalysis: { type: Type.STRING },
                  keyTakeaway: { type: Type.STRING },
                  points: { type: Type.NUMBER },
                },
                required: [
                  'difficulty',
                  'questionFormat',
                  'prompt',
                  'options',
                  'correctAnswer',
                  'stepByStepSolution',
                  'whyCorrect',
                  'commonMistakeAnalysis',
                  'keyTakeaway',
                  'points',
                ],
              },
            },
          },
          required: ['questions'],
        },
      },
    });

    const parsed = parseJsonResponse<{ questions: unknown[] }>(
      response.text,
      'Không thể tạo ngân hàng câu hỏi.',
    );
    res.json(parsed);
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 4. GENERATE SIMILAR PRACTICE QUESTION (for students practicing weak items)
app.post('/api/ai/generate-similar', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { courseMeta, originalQuestion } = req.body || {};
    if (!originalQuestion?.prompt) {
      res.status(400).json({ error: 'Thiếu câu hỏi gốc để tạo câu tương tự.' });
      return;
    }

    const prompt = `Môn: ${courseMeta?.subject || ''} | Khối: ${courseMeta?.grade || ''} | Bộ sách: ${courseMeta?.textbookSeries || ''}
Câu hỏi gốc học sinh vừa làm:
- Hình thức: ${originalQuestion.questionFormat}
- Mức độ: ${originalQuestion.difficulty}
- Đề bài: ${originalQuestion.prompt}
- Đáp án gốc: ${originalQuestion.correctAnswer}

Hãy tạo MỘT câu hỏi tương tự mới (thay đổi số liệu/ngữ cảnh/đối tượng nhưng giữ nguyên dạng toán, mức độ nhận thức và hình thức câu hỏi "${originalQuestion.questionFormat}") để học sinh luyện lại ngay.
Quy chuẩn:
- Nếu multiple_choice: options ["A. ...", "B. ...", "C. ...", "D. ..."], correctAnswer chỉ là "A" | "B" | "C" | "D".
- Nếu true_false: options ["a) ...", "b) ...", "c) ...", "d) ..."], correctAnswer dạng "Đ,S,Đ,S".
- Nếu short_answer hoặc essay: options [].`;

    const response = await generateContentWithRetry({
      model: MODEL_NAME,
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            prompt: { type: Type.STRING },
            options: { type: Type.ARRAY, items: { type: Type.STRING } },
            correctAnswer: { type: Type.STRING },
            stepByStepSolution: { type: Type.STRING },
            whyCorrect: { type: Type.STRING },
            commonMistakeAnalysis: { type: Type.STRING },
            keyTakeaway: { type: Type.STRING },
          },
          required: [
            'prompt',
            'options',
            'correctAnswer',
            'stepByStepSolution',
            'whyCorrect',
            'commonMistakeAnalysis',
            'keyTakeaway',
          ],
        },
      },
    });

    const parsed = parseJsonResponse<Record<string, unknown>>(
      response.text,
      'Không thể tạo câu hỏi tương tự.',
    );
    res.json({ question: parsed });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 5. GENERATE MATRIX-ALIGNED COMPLETE EXAM (Exam 1..5+)
app.post('/api/ai/generate-exam', requireAuth, requireTeacher, async (req: AuthedRequest, res) => {
  try {
    const { courseMeta, matrixSummary, topics, problemTypes, examNumber } = req.body || {};
    if (!courseMeta || !matrixSummary) {
      res.status(400).json({ error: 'Thiếu thông tin ma trận để biên soạn đề ôn tập.' });
      return;
    }

    const num = Number(examNumber) || 1;
    const prompt = `Biên soạn ĐỀ ÔN TẬP SỐ ${num} hoàn chỉnh theo ĐÚNG MA TRẬN ĐỀ KIỂM TRA sau:
Môn: ${courseMeta.subject} | Khối: ${courseMeta.grade} | Bộ sách: ${courseMeta.textbookSeries}
Kỳ thi: ${courseMeta.examType} | Thời gian: ${courseMeta.durationMinutes} phút | Tổng điểm: ${courseMeta.totalScore} điểm
Phạm vi kiến thức: ${courseMeta.knowledgeScope}

Cơ cấu hình thức câu hỏi trong ma trận:
${JSON.stringify(matrixSummary.questionFormats, null, 2)}

Tỷ lệ mức độ nhận thức trong ma trận:
${JSON.stringify(matrixSummary.cognitiveLevels, null, 2)}

Danh sách chủ đề:
${JSON.stringify((topics || []).map((t: { id: string; title: string; weightPercent: number }) => ({ id: t.id, title: t.title, weightPercent: t.weightPercent })), null, 2)}

Danh sách dạng bài:
${JSON.stringify((problemTypes || []).map((p: { id: string; name: string; topicId: string; cognitiveLevels: string[] }) => ({ id: p.id, name: p.name, topicId: p.topicId, cognitiveLevels: p.cognitiveLevels })), null, 2)}

YÊU CẦU NGHIÊM NGẶT:
1. Đề số ${num} phải có nội dung câu hỏi MỚI, KHÔNG trùng lặp với các đề số khác (hãy dùng bộ dữ kiện/ngữ cảnh độc đáo cho Đề số ${num}).
2. Phải khớp ĐÚNG số lượng câu hỏi, ĐÚNG cơ cấu điểm (tổng points của tất cả câu hỏi = ${courseMeta.totalScore}), ĐÚNG tỷ lệ nhận thức và ĐÚNG các hình thức câu hỏi trong ma trận (multiple_choice, true_false, short_answer, essay). Không tự ý thay đổi cấu trúc!
3. Quy chuẩn đáp án:
   - multiple_choice: options ["A. ...", "B. ...", "C. ...", "D. ..."], correctAnswer chỉ là "A", "B", "C" hoặc "D".
   - true_false: options ["a) ...", "b) ...", "c) ...", "d) ..."], correctAnswer dạng "Đ,S,Đ,S".
   - short_answer: options [], correctAnswer là đáp số chính xác ngắn gọn.
   - essay: options [], correctAnswer là kết quả/ý chính chốt điểm, stepByStepSolution trình bày biểu điểm từng bước rõ ràng.
4. Gắn đúng topicId, topicName, problemTypeId từ danh sách trên cho từng câu hỏi.
5. Viết lời giải (stepByStepSolution, whyCorrect, commonMistakeAnalysis, keyTakeaway) súc tích, rõ ý trong 1–3 câu để học sinh dễ ôn tập.`;

    const response = await generateContentWithRetry({
      model: MODEL_NAME,
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        systemInstruction:
          'Bạn là chuyên gia ra đề kiểm tra định kỳ cấp THCS/THPT Việt Nam. Đề kiểm tra phải chính xác tuyệt đối về kiến thức, tổng điểm khớp thang điểm ma trận và lời giải súc tích, rõ ràng.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            description: { type: Type.STRING },
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  topicId: { type: Type.STRING },
                  topicName: { type: Type.STRING },
                  problemTypeId: { type: Type.STRING },
                  difficulty: {
                    type: Type.STRING,
                    description: 'nhan_biet | thong_hieu | van_dung | van_dung_cao',
                  },
                  questionFormat: {
                    type: Type.STRING,
                    description: 'multiple_choice | true_false | short_answer | essay',
                  },
                  prompt: { type: Type.STRING },
                  options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  correctAnswer: { type: Type.STRING },
                  stepByStepSolution: { type: Type.STRING },
                  whyCorrect: { type: Type.STRING },
                  commonMistakeAnalysis: { type: Type.STRING },
                  keyTakeaway: { type: Type.STRING },
                  points: { type: Type.NUMBER },
                },
                required: [
                  'topicId',
                  'topicName',
                  'problemTypeId',
                  'difficulty',
                  'questionFormat',
                  'prompt',
                  'options',
                  'correctAnswer',
                  'stepByStepSolution',
                  'whyCorrect',
                  'commonMistakeAnalysis',
                  'keyTakeaway',
                  'points',
                ],
              },
            },
          },
          required: ['title', 'description', 'questions'],
        },
      },
    });

    const parsed = parseJsonResponse<{
      title: string;
      description: string;
      questions: Array<Record<string, unknown>>;
    }>(response.text, `Không thể tạo Đề ôn tập số ${num}.`);
    res.json({ exam: parsed });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 6. ESSAY ANSWER CHECKER (Constructive rubric feedback for student essay answers)
app.post('/api/ai/grade-essay', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { prompt: qPrompt, correctAnswer, stepByStepSolution, studentAnswer, maxPoints } =
      req.body || {};
    if (!qPrompt || typeof studentAnswer !== 'string') {
      res.status(400).json({ error: 'Thiếu bài làm tự luận để chấm gợi ý.' });
      return;
    }

    const response = await generateContentWithRetry({
      model: MODEL_NAME,
      contents: `Đề bài tự luận (Điểm tối đa: ${maxPoints}): ${qPrompt}
Đáp án chuẩn: ${correctAnswer}
Hướng dẫn chấm từng bước: ${stepByStepSolution}
Bài làm của học sinh: ${studentAnswer.slice(0, 4000)}

Hãy nhận xét ngắn gọn, khích lệ và chính xác bài làm của học sinh so với đáp án chuẩn, chỉ ra bước đúng, bước thiếu/sai, và gợi ý điểm số trong khoảng từ 0 đến ${maxPoints}.`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            suggestedScore: { type: Type.NUMBER },
            isSubstantiallyCorrect: { type: Type.BOOLEAN },
            feedback: { type: Type.STRING },
            improvementTip: { type: Type.STRING },
          },
          required: ['suggestedScore', 'isSubstantiallyCorrect', 'feedback', 'improvementTip'],
        },
      },
    });

    const parsed = parseJsonResponse<{
      suggestedScore: number;
      isSubstantiallyCorrect: boolean;
      feedback: string;
      improvementTip: string;
    }>(response.text, 'Không thể đánh giá bài tự luận.');
    res.json(parsed);
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 7. GOOGLE SHEETS APPS SCRIPT INTEGRATION (SSRF-hardened, NEVER faked!)
app.get('/api/sheets/status', requireAuth, (_req, res) => {
  const eff = getEffectiveAppsScriptUrl();
  res.json({ configured: Boolean(eff.url), source: eff.source });
});

app.post('/api/sheets/configure', requireAuth, requireTeacher, (req: AuthedRequest, res) => {
  const rawUrl = typeof req.body?.appsScriptUrl === 'string' ? req.body.appsScriptUrl : '';
  if (!rawUrl.trim()) {
    runtimeAppsScriptUrl = '';
    res.json({ ok: true, configured: Boolean(getEffectiveAppsScriptUrl().url) });
    return;
  }
  const check = validateAppsScriptUrl(rawUrl);
  if (!check.valid || !check.url) {
    res.status(400).json({ error: check.reason });
    return;
  }
  runtimeAppsScriptUrl = check.url;
  res.json({ ok: true, configured: true });
});

app.post('/api/sheets/test', requireAuth, requireTeacher, async (req: AuthedRequest, res) => {
  const rawUrl =
    typeof req.body?.appsScriptUrl === 'string' && req.body.appsScriptUrl.trim()
      ? req.body.appsScriptUrl
      : getEffectiveAppsScriptUrl().url;
  const check = validateAppsScriptUrl(rawUrl);
  if (!check.valid || !check.url) {
    res.status(400).json({ ok: false, error: check.reason || 'Chưa cấu hình URL Apps Script.' });
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const resp = await fetch(check.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ping',
        school: 'THCS Lê Quý Đôn',
        timestamp: new Date().toISOString(),
      }),
      redirect: 'follow',
      signal: controller.signal,
    });
    clearTimeout(timer);

    const text = await resp.text();
    let jsonBody: Record<string, unknown> | null = null;
    try {
      jsonBody = JSON.parse(text) as Record<string, unknown>;
    } catch {
      jsonBody = null;
    }

    if (!resp.ok || !jsonBody || jsonBody.ok !== true) {
      res.status(502).json({
        ok: false,
        status: resp.status,
        error:
          (jsonBody?.error as string) ||
          'Apps Script không trả về xác nhận hợp lệ { "ok": true }. Hãy kiểm tra quyền truy cập Web App ("Ai cũng có quyền truy cập / Anyone") và dán đúng mã Apps Script mới nhất.',
      });
      return;
    }

    runtimeAppsScriptUrl = check.url;
    res.json({
      ok: true,
      message: (jsonBody.message as string) || 'Kết nối thành công với Google Sheets!',
      sheets: jsonBody.sheets || [],
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error:
        err instanceof Error
          ? `Không thể kết nối tới Google Apps Script: ${err.message}`
          : 'Lỗi mạng khi kiểm tra kết nối Google Sheets.',
    });
  }
});

// Push single student activity automatically after completing practice or exam
app.post('/api/sheets/push-activity', requireAuth, async (req: AuthedRequest, res) => {
  const eff = getEffectiveAppsScriptUrl();
  if (!eff.url) {
    res.json({ synced: false, reason: 'not_configured' });
    return;
  }

  const payload = req.body || {};
  // Force student identity consistency with authenticated caller
  const safePayload = {
    ...payload,
    action: payload.action === 'log_exam' ? 'log_exam' : 'log_practice',
    studentUid: req.authUser?.uid,
    syncedAt: new Date().toISOString(),
  };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const resp = await fetch(eff.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(safePayload),
      redirect: 'follow',
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) {
      res.status(502).json({ synced: false, error: `Google Sheets trả về mã lỗi ${resp.status}` });
      return;
    }
    const data = await resp.json().catch(() => ({ ok: false }));
    res.json({ synced: Boolean((data as { ok?: boolean }).ok), response: data });
  } catch (err) {
    res.status(502).json({
      synced: false,
      error: err instanceof Error ? err.message : 'Lỗi đồng bộ Google Sheets.',
    });
  }
});

// Full 5-sheet class synchronization initiated by Teacher
app.post('/api/sheets/sync-all', requireAuth, requireTeacher, async (req: AuthedRequest, res) => {
  const rawUrl =
    typeof req.body?.appsScriptUrl === 'string' && req.body.appsScriptUrl.trim()
      ? req.body.appsScriptUrl
      : getEffectiveAppsScriptUrl().url;
  const check = validateAppsScriptUrl(rawUrl);
  if (!check.valid || !check.url) {
    res.status(400).json({ ok: false, error: check.reason || 'Chưa cấu hình URL Apps Script.' });
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const resp = await fetch(check.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'sync_all',
        syncedAt: new Date().toISOString(),
        sheetsData: req.body?.sheetsData || {},
      }),
      redirect: 'follow',
      signal: controller.signal,
    });
    clearTimeout(timer);
    const data = await resp.json().catch(() => ({ ok: false }));
    if (!resp.ok || !(data as { ok?: boolean }).ok) {
      res.status(502).json({
        ok: false,
        error: (data as { error?: string }).error || `Google Sheets phản hồi lỗi (HTTP ${resp.status}).`,
      });
      return;
    }
    runtimeAppsScriptUrl = check.url;
    res.json({ ok: true, message: 'Đã đồng bộ toàn bộ 5 trang tính lên Google Sheets thành công!' });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Lỗi đồng bộ Google Sheets.',
    });
  }
});

// Ensure any unmatched /api/* route returns JSON instead of SPA HTML
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Không tìm thấy đường dẫn API yêu cầu.' });
});

// Global JSON error handler for API routes (prevents Express HTML error pages)
app.use(
  (
    err: unknown,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    if (req.path.startsWith('/api')) {
      const message = err instanceof Error ? err.message : 'Lỗi xử lý yêu cầu trên máy chủ.';
      res.status(500).json({ error: message });
      return;
    }
    next(err);
  },
);

export default app;
