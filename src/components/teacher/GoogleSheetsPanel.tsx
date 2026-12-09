import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Link2,
  Loader2,
  RefreshCw,
  Table2,
} from 'lucide-react';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { Course, ExamAttempt, PracticeAttempt, TeacherSettings, UserProfile } from '../../types';
import { db, getAuthHeader, handleFirestoreError, OperationType, safeParseJson } from '../../firebase';
import { GOOGLE_APPS_SCRIPT_CODE } from '../../utils/sheetsScriptTemplate';
import { buildFiveSheetReport } from '../../utils/excelExport';

interface GoogleSheetsPanelProps {
  teacherUid: string;
  users: UserProfile[];
  courses: Course[];
  practiceAttempts: PracticeAttempt[];
  examAttempts: ExamAttempt[];
}

export const GoogleSheetsPanel: React.FC<GoogleSheetsPanelProps> = ({
  teacherUid,
  users,
  courses,
  practiceAttempts,
  examAttempts,
}) => {
  const [appsScriptUrl, setAppsScriptUrl] = useState('');
  const [sheetName, setSheetName] = useState('Theo dõi Ôn tập – THCS Lê Quý Đôn');
  const [schoolName, setSchoolName] = useState('Trường THCS Lê Quý Đôn');
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(true);
  const [status, setStatus] = useState<'idle' | 'connected' | 'error'>('idle');
  const [statusMessage, setStatusMessage] = useState('Chưa kết nối Google Sheets. Vui lòng dán URL Apps Script và kiểm tra kết nối.');
  const [copied, setCopied] = useState(false);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    const loadSettings = async () => {
      try {
        const snap = await getDoc(doc(db, 'teacherSettings', 'googleSheets'));
        if (snap.exists()) {
          const data = snap.data() as TeacherSettings;
          setAppsScriptUrl(data.appsScriptUrl || '');
          setSheetName(data.sheetName || 'Theo dõi Ôn tập – THCS Lê Quý Đôn');
          setSchoolName(data.schoolName || 'Trường THCS Lê Quý Đôn');
          setAutoSyncEnabled(Boolean(data.autoSyncEnabled));
          setStatus(data.lastSyncStatus || 'idle');
          setStatusMessage(data.lastSyncMessage || 'Đã tải cấu hình đã lưu.');
          // Push saved URL into server runtime so student auto-sync is ready
          if (data.appsScriptUrl && data.autoSyncEnabled) {
            const headers = await getAuthHeader();
            void fetch('/api/sheets/configure', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...headers },
              body: JSON.stringify({ appsScriptUrl: data.appsScriptUrl }),
            }).catch(() => {});
          }
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, 'teacherSettings/googleSheets');
      }
    };
    void loadSettings();
  }, []);

  const persistSettings = async (
    nextStatus: 'idle' | 'connected' | 'error',
    nextMsg: string,
  ) => {
    try {
      await setDoc(doc(db, 'teacherSettings', 'googleSheets'), {
        appsScriptUrl: appsScriptUrl.trim().slice(0, 500),
        sheetName: sheetName.trim().slice(0, 200),
        schoolName: schoolName.trim().slice(0, 200),
        autoSyncEnabled,
        lastSyncStatus: nextStatus,
        lastSyncMessage: nextMsg.slice(0, 500),
        updatedBy: teacherUid,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'teacherSettings/googleSheets');
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    try {
      const headers = await getAuthHeader();
      const resp = await fetch('/api/sheets/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ appsScriptUrl: appsScriptUrl.trim() }),
      });
      const data = await safeParseJson<{ ok?: boolean; message?: string; error?: string }>(
        resp,
        'Kết nối Google Sheets thất bại.',
      );
      if (!resp.ok || !data.ok) {
        const errMsg = data.error || 'Kết nối Google Sheets thất bại.';
        setStatus('error');
        setStatusMessage(errMsg);
        await persistSettings('error', errMsg);
        return;
      }
      const okMsg = data.message || 'Kết nối thực tế tới Google Sheets thành công!';
      setStatus('connected');
      setStatusMessage(okMsg);
      await persistSettings('connected', okMsg);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Lỗi kết nối.';
      setStatus('error');
      setStatusMessage(errMsg);
      await persistSettings('error', errMsg);
    } finally {
      setTesting(false);
    }
  };

  const handleSyncAllSheets = async () => {
    setSyncing(true);
    try {
      const report = buildFiveSheetReport(
        users,
        practiceAttempts,
        examAttempts,
        courses[0]?.subject || 'Tất cả môn',
      );
      const headers = await getAuthHeader();
      const resp = await fetch('/api/sheets/sync-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          appsScriptUrl: appsScriptUrl.trim(),
          sheetsData: report,
        }),
      });
      const data = await safeParseJson<{ ok?: boolean; error?: string }>(
        resp,
        'Đồng bộ Google Sheets thất bại.',
      );
      if (!resp.ok || !data.ok) {
        const errMsg = data.error || 'Đồng bộ Google Sheets thất bại.';
        setStatus('error');
        setStatusMessage(errMsg);
        await persistSettings('error', errMsg);
        return;
      }
      const okMsg = `Đã đồng bộ thành công 5 trang tính lúc ${new Date().toLocaleTimeString('vi-VN')}.`;
      setStatus('connected');
      setStatusMessage(okMsg);
      await persistSettings('connected', okMsg);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Lỗi đồng bộ.';
      setStatus('error');
      setStatusMessage(errMsg);
    } finally {
      setSyncing(false);
    }
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_CODE);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Fallback ignored
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Kết nối Google Sheets theo dõi kết quả học sinh
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Tự động cập nhật 16 trường dữ liệu vào 5 trang tính (DANH_SACH_HOC_SINH, KET_QUA_LUYEN_TAP,
          KET_QUA_LUYEN_DE, TONG_HOP_LOP, THONG_KE_CHU_DE) qua Google Apps Script an toàn.
        </p>
      </div>

      {/* Real Connection Status Banner */}
      <div
        className={`p-4 rounded-xl border flex items-start gap-3 text-sm ${
          status === 'connected'
            ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
            : status === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-950'
              : 'bg-amber-50 border-amber-200 text-amber-950'
        }`}
      >
        {status === 'connected' ? (
          <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
        ) : (
          <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
        )}
        <div>
          <p className="font-bold">
            Trạng thái kết nối thực tế:{' '}
            {status === 'connected'
              ? 'ĐÃ KẾT NỐI'
              : status === 'error'
                ? 'LỖI KẾT NỐI'
                : 'CHƯA KẾT NỐI'}
          </p>
          <p className="mt-0.5">{statusMessage}</p>
        </div>
      </div>

      {/* Configuration Form */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <Link2 className="w-4 h-4 text-[#1D4ED8]" />
          Cấu hình đường dẫn Google Apps Script Web App
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              URL Triển khai Web App (bắt buộc dạng https://script.google.com/macros/s/.../exec)
            </label>
            <input
              type="url"
              value={appsScriptUrl}
              onChange={(e) => setAppsScriptUrl(e.target.value)}
              placeholder="https://script.google.com/macros/s/AKfycb.../exec"
              className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Tên file Google Sheet quản lý
            </label>
            <input
              type="text"
              value={sheetName}
              onChange={(e) => setSheetName(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Đơn vị trường học
            </label>
            <input
              type="text"
              value={schoolName}
              onChange={(e) => setSchoolName(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={autoSyncEnabled}
            onChange={(e) => setAutoSyncEnabled(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300"
          />
          Tự động đẩy kết quả lên Google Sheets ngay khi học sinh hoàn thành phiên luyện tập hoặc nộp đề
        </label>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="button"
            disabled={testing || !appsScriptUrl.trim()}
            onClick={handleTestConnection}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
          >
            {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            {testing ? 'Đang kiểm tra kết nối...' : 'Kiểm tra kết nối thực tế & Lưu'}
          </button>

          <button
            type="button"
            disabled={syncing || !appsScriptUrl.trim()}
            onClick={handleSyncAllSheets}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
          >
            {syncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            {syncing ? 'Đang đồng bộ 5 trang tính...' : 'Đồng bộ toàn bộ 5 trang tính ngay'}
          </button>
        </div>
      </div>

      {/* Step-by-step Instructions & Copyable Apps Script */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Table2 className="w-4 h-4 text-[#1D4ED8]" />
            Hướng dẫn cấu hình Google Sheet &amp; Mã Google Apps Script (5 trang tính)
          </h2>
          <button
            type="button"
            onClick={handleCopyCode}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 text-xs font-semibold text-slate-800 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[#059669]" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Đã sao chép mã Apps Script' : 'Sao chép mã Apps Script'}
          </button>
        </div>

        <ol className="list-decimal list-inside space-y-2 text-sm text-slate-700">
          <li>
            Tạo một bảng tính <strong>Google Sheets</strong> mới trên tài khoản Google của Giáo viên.
          </li>
          <li>
            Trên thanh menu của Google Sheets, chọn <strong>Tiện ích mở rộng (Extensions) → Apps Script</strong>.
          </li>
          <li>
            Xóa toàn bộ nội dung mặc định trong tệp <code className="font-mono text-xs">Code.gs</code>,
            dán đoạn mã bên dưới và nhấn <strong>Lưu (Ctrl+S)</strong>.
          </li>
          <li>
            Nhấn <strong>Triển khai (Deploy) → Tùy chọn triển khai mới (New deployment)</strong> →
            chọn loại <strong>Ứng dụng web (Web app)</strong>.
          </li>
          <li>
            Ở mục <em>Thực thi dưới dạng (Execute as)</em> chọn <strong>Tôi (Me)</strong>; mục{' '}
            <em>Ai có quyền truy cập (Who has access)</em> chọn <strong>Bất kỳ ai (Anyone)</strong>{' '}
            → nhấn <strong>Triển khai</strong> và cấp quyền cho tài khoản Google của bạn.
          </li>
          <li>
            Sao chép URL Web App (<code className="font-mono text-xs">https://script.google.com/macros/s/.../exec</code>),
            dán vào ô cấu hình phía trên và bấm <strong>Kiểm tra kết nối thực tế</strong>. Script sẽ
            tự động khởi tạo đầy đủ 5 trang tính và 16 cột dữ liệu chuẩn.
          </li>
        </ol>

        <pre className="p-4 bg-slate-900 text-slate-100 rounded-lg text-xs font-mono overflow-x-auto max-h-80">
          {GOOGLE_APPS_SCRIPT_CODE}
        </pre>
      </div>
    </div>
  );
};
