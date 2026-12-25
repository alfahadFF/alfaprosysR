import { useState } from 'react';
import { CheckCircle2, Download, MonitorSmartphone, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  className?: string;
  onFallbackHint?: () => void;
}

export function PWAInstallButton({ compact = false, className = '', onFallbackHint }: PWAInstallButtonProps) {
  const { isInstalled, hasNativePrompt, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    if (compact) return null;
    return (
      <div className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
        <CheckCircle2 className="w-4 h-4" />
        <span>التطبيق مثبّت على الجهاز</span>
      </div>
    );
  }

  const handleClick = async () => {
    if (hasNativePrompt) {
      await install();
      return;
    }
    if (onFallbackHint) {
      onFallbackHint();
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        title="تثبيت اختصار النظام على سطح المكتب"
        className={
          className ||
          (compact
            ? 'h-9 px-2.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-colors'
            : 'h-10 px-4 rounded-xl bg-[#102A43] hover:bg-[#1a3a5c] text-white text-xs font-bold inline-flex items-center gap-2 whitespace-nowrap transition-colors')
        }
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>{compact ? 'اختصار سطح المكتب' : 'تثبيت اختصار النظام (PWA)'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-[90] bg-slate-900/60 flex items-center justify-center p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <MonitorSmartphone className="w-5 h-5 text-sky-700" />
                <h3 className="font-bold text-slate-900 text-sm">إنشاء اختصار للنظام على سطح المكتب</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="space-y-2 text-xs text-slate-700 leading-relaxed">
                <p className="font-bold text-slate-900">على أجهزة iPhone / iPad:</p>
                <ol className="list-decimal pr-5 space-y-1.5">
                  <li className="flex items-center gap-1">
                    <span>اضغط زر المشاركة</span>
                    <Share className="w-3.5 h-3.5 text-sky-700 inline" />
                    <span>في أسفل المتصفح.</span>
                  </li>
                  <li>اختر «إضافة إلى الشاشة الرئيسية» (Add to Home Screen).</li>
                  <li>اضغط «إضافة» وسيظهر اختصار النظام مباشرة.</li>
                </ol>
              </div>
            ) : (
              <div className="space-y-2.5 text-xs text-slate-700 leading-relaxed">
                <p className="font-bold text-slate-900">على كمبيوتر Windows (Chrome أو Edge):</p>
                <ol className="list-decimal pr-5 space-y-1.5">
                  <li>افتح قائمة المتصفح (النقاط الثلاث أعلى الشاشة).</li>
                  <li>اختر «حفظ ومشاركة» أو «التطبيقات» ثم «تثبيت عالم الفواكه».</li>
                  <li>أو استخدم أداة Windows المباشرة من شاشة «الإعدادات» لإنشاء أيقونة سطح مكتب بضغطة واحدة.</li>
                </ol>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full h-10 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold"
            >
              حسناً
            </button>
          </div>
        </div>
      )}
    </>
  );
}
