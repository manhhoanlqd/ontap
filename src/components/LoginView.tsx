import React, { useState } from 'react';
import { BookOpenCheck, CheckCircle2, GraduationCap, LogIn, ShieldCheck } from 'lucide-react';
import { User } from 'firebase/auth';

const HERO_IMG = '/src/assets/images/hero_study_desk_1796784706345.jpg';
const EMBLEM_IMG = '/src/assets/images/school_emblem_lqd_1796784706335.jpg';

interface LoginViewProps {
  onGoogleSignIn: () => Promise<void>;
  signingIn: boolean;
  authError: string;
}

export const LoginView: React.FC<LoginViewProps> = ({ onGoogleSignIn, signingIn, authError }) => {
  const [heroError, setHeroError] = useState(false);
  const [emblemError, setEmblemError] = useState(false);

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="bg-white border-b border-slate-200 px-6 lg:px-10 py-4 flex items-center justify-between gap-8">
        <div className="flex items-center gap-3 shrink-0">
          {!emblemError ? (
            <img
              src={EMBLEM_IMG}
              alt="Biểu trưng Trường THCS Lê Quý Đôn"
              referrerPolicy="no-referrer"
              onError={() => setEmblemError(true)}
              className="w-9 h-9 rounded-lg object-cover border border-slate-200"
            />
          ) : (
            <div className="w-9 h-9 rounded-lg bg-[#1D4ED8] text-white flex items-center justify-center font-bold text-sm">
              LQD
            </div>
          )}
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            ÔN TẬP THÔNG MINH – THCS LÊ QUÝ ĐÔN
          </span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <span className="whitespace-nowrap shrink-0">Bản đồ kiến thức</span>
          <span className="whitespace-nowrap shrink-0">Luyện theo dạng bài</span>
          <span className="whitespace-nowrap shrink-0">Đề chuẩn ma trận</span>
          <span className="whitespace-nowrap shrink-0">Quản trị giáo viên</span>
        </nav>

        <button
          onClick={onGoogleSignIn}
          disabled={signingIn}
          className="inline-flex items-center gap-2 px-4 py-2 bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
        >
          <LogIn className="w-4 h-4" />
          {signingIn ? 'Đang đăng nhập...' : 'Đăng nhập Google'}
        </button>
      </header>

      {/* Main 2-Column Academic Hero */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-6 lg:px-10 py-12 lg:py-16 flex flex-col justify-center">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-sm font-semibold text-[#1D4ED8] mb-3">
              Hệ thống tự học &amp; khảo thí theo Chương trình GDPT 2018
            </p>
            <h1 className="text-3xl lg:text-4xl font-extrabold tracking-tight text-slate-900 leading-tight mb-4">
              Học đúng trọng tâm – Luyện đúng dạng bài – Tự tin chinh phục điểm cao!
            </h1>
            <p className="text-base text-slate-600 leading-relaxed mb-8">
              Ứng dụng hỗ trợ đầy đủ mọi môn học, mọi khối lớp và tất cả các bộ sách giáo khoa phổ
              thông Việt Nam. Giáo viên tải ma trận đề kiểm tra để tự động hệ thống hóa kiến thức,
              ngân hàng bài tập và bộ đề kiểm tra thử; học sinh tự luyện thông minh và theo dõi tiến
              bộ theo thời gian thực.
            </p>

            <div className="space-y-3 mb-8 text-sm text-slate-700">
              <div className="flex items-start gap-3">
                <BookOpenCheck className="w-5 h-5 text-[#1D4ED8] shrink-0 mt-0.5" />
                <span>
                  <strong className="font-semibold text-slate-900">Học sinh:</strong> Học bản đồ kiến
                  thức, luyện chi tiết từng dạng bài, làm tối thiểu 5 đề chuẩn ma trận và xem lời
                  giải từng bước.
                </span>
              </div>
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-[#059669] shrink-0 mt-0.5" />
                <span>
                  <strong className="font-semibold text-slate-900">Giáo viên:</strong> Phân tích ma
                  trận Excel/Word/PDF/Ảnh, duyệt đáp án, quản lý lớp và đồng bộ tự động 5 trang tính
                  Google Sheets.
                </span>
              </div>
            </div>

            {authError && (
              <div className="mb-5 p-3.5 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-700">
                {authError}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4">
              <button
                onClick={onGoogleSignIn}
                disabled={signingIn}
                className="inline-flex items-center justify-center gap-2.5 px-6 py-3 bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg hover:bg-blue-800 transition-colors disabled:opacity-60 cursor-pointer"
              >
                <GraduationCap className="w-5 h-5" />
                {signingIn ? 'Đang kết nối Google...' : 'Bắt đầu với tài khoản Google'}
              </button>
              <span className="text-xs text-slate-500">
                Phân quyền tự động Giáo viên &amp; Học sinh · Bảo mật dữ liệu cá nhân
              </span>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-full min-h-[300px] rounded-xl overflow-hidden border border-slate-200 bg-white">
              {!heroError ? (
                <img
                  src={HERO_IMG}
                  alt="Góc học tập ôn luyện thông minh của học sinh Trường THCS Lê Quý Đôn"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroError(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full bg-slate-100 flex flex-col items-center justify-center p-8 text-center">
                  <GraduationCap className="w-14 h-14 text-[#1D4ED8] mb-3" />
                  <p className="text-base font-bold text-slate-900">
                    ÔN TẬP THÔNG MINH – THCS LÊ QUÝ ĐÔN
                  </p>
                  <p className="text-sm text-slate-500 mt-1">
                    Học đúng trọng tâm – Luyện đúng dạng bài
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};

interface OnboardingFormProps {
  user: User;
  isTeacherAccount: boolean;
  onComplete: (data: { fullName: string; className: string; studentCode: string }) => Promise<void>;
  saving: boolean;
  error: string;
}

export const OnboardingForm: React.FC<OnboardingFormProps> = ({
  user,
  isTeacherAccount,
  onComplete,
  saving,
  error,
}) => {
  const [fullName, setFullName] = useState(user.displayName || '');
  const [className, setClassName] = useState(isTeacherAccount ? 'Giáo viên bộ môn' : '8A1');
  const [studentCode, setStudentCode] = useState(() => {
    const suffix = (user.uid || '0000').slice(-4).toUpperCase();
    return isTeacherAccount ? `GV-${suffix}` : `LQD-${suffix}`;
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !className.trim() || !studentCode.trim()) return;
    await onComplete({
      fullName: fullName.trim(),
      className: className.trim(),
      studentCode: studentCode.trim().toUpperCase(),
    });
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8">
        <div className="flex items-center gap-3 mb-6">
          <CheckCircle2 className="w-6 h-6 text-[#1D4ED8]" />
          <div>
            <h2 className="text-xl font-bold text-slate-900">Hoàn tất hồ sơ học tập</h2>
            <p className="text-xs text-slate-500">
              {isTeacherAccount ? 'Tài khoản Giáo viên quản trị' : 'Tài khoản Học sinh THCS Lê Quý Đôn'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1.5">
              Họ và tên đầy đủ
            </label>
            <input
              type="text"
              required
              maxLength={120}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Ví dụ: Nguyễn Minh Anh"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1.5">
              {isTeacherAccount ? 'Tổ chuyên môn / Bộ môn phụ trách' : 'Lớp học'}
            </label>
            <input
              type="text"
              required
              maxLength={40}
              value={className}
              onChange={(e) => setClassName(e.target.value)}
              placeholder={isTeacherAccount ? 'Ví dụ: Tổ Toán - Tin' : 'Ví dụ: 6A1, 7A2, 8A1, 9A3'}
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1.5">
              {isTeacherAccount ? 'Mã giáo viên' : 'Mã định danh học sinh'}
            </label>
            <input
              type="text"
              required
              maxLength={40}
              value={studentCode}
              onChange={(e) => setStudentCode(e.target.value)}
              placeholder="Ví dụ: LQD-8A1-01"
              className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
            <p className="text-xs text-slate-500 mt-1">
              Mã định danh dùng để đồng bộ chính xác kết quả của bạn và tránh nhầm lẫn dữ liệu.
            </p>
          </div>

          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full py-2.5 px-4 bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg hover:bg-blue-800 transition-colors disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Đang lưu hồ sơ...' : 'Lưu hồ sơ & Vào ứng dụng'}
          </button>
        </form>
      </div>
    </div>
  );
};
