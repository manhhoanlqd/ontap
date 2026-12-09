import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
  isPermissionError: boolean;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '', isPermissionError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    const raw = error?.message || 'Đã xảy ra lỗi không mong muốn.';
    const isPerm =
      raw.includes('Missing or insufficient permissions') ||
      raw.includes('permission-denied') ||
      raw.includes('operationType');
    return {
      hasError: true,
      message: raw,
      isPermissionError: isPerm,
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('App ErrorBoundary:', error, info);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-8">
          <div className="flex items-center gap-3 text-rose-700 mb-4">
            <AlertTriangle className="w-6 h-6 shrink-0" />
            <h2 className="text-lg font-bold">
              {this.state.isPermissionError
                ? 'Không đủ quyền truy cập dữ liệu'
                : 'Ứng dụng gặp sự cố hiển thị'}
            </h2>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed mb-6">
            {this.state.isPermissionError
              ? 'Tài khoản hiện tại không có quyền thực hiện thao tác này hoặc phiên đăng nhập đã hết hạn. Vui lòng tải lại trang hoặc đăng nhập lại.'
              : 'Đã có lỗi xảy ra trong quá trình tải dữ liệu. Bạn có thể tải lại trang để tiếp tục học tập.'}
          </p>
          <button
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg hover:bg-blue-800 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            Tải lại ứng dụng
          </button>
        </div>
      </div>
    );
  }
}
