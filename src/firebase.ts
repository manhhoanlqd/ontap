import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const BOOTSTRAPPED_TEACHER_EMAIL = 'manhhoancntt@gmail.com';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function signOutUser() {
  return signOut(auth);
}

export async function getAuthHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return {};
  const token = await user.getIdToken();
  return { 'X-Firebase-Auth': token };
}

export async function safeParseJson<T = Record<string, unknown>>(
  resp: Response,
  fallbackError = 'Máy chủ trả về phản hồi không hợp lệ.',
): Promise<T> {
  const raw = await resp.text();
  const trimmed = raw.trim();
  if (resp.status === 413) {
    throw new Error(
      'Tổng dung lượng tệp tải lên vượt quá giới hạn máy chủ (tối đa ~4MB trên Vercel). Vui lòng nén nhỏ tệp hoặc dán nội dung ma trận trực tiếp.',
    );
  }
  if (!trimmed) {
    throw new Error(`${fallbackError} (HTTP ${resp.status})`);
  }
  if (trimmed.startsWith('<')) {
    if (resp.status === 200) {
      throw new Error(
        'Máy chủ API (/api) chưa được kích hoạt trên tên miền này (nhận phản hồi HTML thay vì JSON). Hãy đảm bảo bạn đã đẩy mã mới nhất (gồm api/index.ts và vercel.json) và cấu hình GEMINI_API_KEY trên Vercel rồi Redeploy.',
      );
    }
    throw new Error(
      `Kết nối máy chủ bị gián đoạn hoặc quá thời gian chờ (HTTP ${resp.status}). Vui lòng tải lại trang và thử lại.`,
    );
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    if (trimmed.includes('FUNCTION_INVOCATION_TIMEOUT') || resp.status === 504) {
      throw new Error(
        'Yêu cầu xử lý AI vượt quá thời gian chờ của máy chủ (HTTP 504). Vui lòng giảm bớt số tệp đính kèm nặng hoặc thử lại.',
      );
    }
    if (trimmed.includes('FUNCTION_INVOCATION_FAILED')) {
      throw new Error(
        'Máy chủ API trên Vercel gặp lỗi khởi chạy (FUNCTION_INVOCATION_FAILED - HTTP 500). Vui lòng cập nhật mã nguồn mới nhất rồi Redeploy trên Vercel.',
      );
    }
    const snippet = trimmed.replace(/\s+/g, ' ').slice(0, 160);
    throw new Error(`${fallbackError} (HTTP ${resp.status}${snippet ? `: ${snippet}` : ''})`);
  }
}

export function sanitizeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}
