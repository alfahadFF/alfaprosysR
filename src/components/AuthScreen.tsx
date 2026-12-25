import { useState, type FormEvent } from 'react';
import { Lock, ShieldCheck, UserCheck } from 'lucide-react';
import type { UserRole } from '../shared/domain';
import { api, setAuthToken } from '../lib/api';
import { BrandMark } from './BrandMark';

interface AuthScreenProps {
  configured: boolean;
  cashierShiftLabel: string;
  onAuthenticated: (role: UserRole) => void;
}

export function AuthScreen({ configured, cashierShiftLabel, onAuthenticated }: AuthScreenProps) {
  const [role, setRole] = useState<UserRole>('cashier');
  const [pin, setPin] = useState('');
  const [managerPin, setManagerPin] = useState('');
  const [cashierPin, setCashierPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.login(role, pin);
      setAuthToken(res.token);
      onAuthenticated(res.role);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تسجيل الدخول');
    } finally {
      setLoading(false);
    }
  }

  async function handleSetup(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.setupPins(managerPin, cashierPin);
      setAuthToken(res.token);
      onAuthenticated(res.role);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حفظ رموز الدخول');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-8">
        <div className="flex items-center gap-4 pb-6 mb-6 border-b border-slate-100">
          <BrandMark className="w-12 h-12 shrink-0" />
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 leading-tight">عالم الفواكه</h1>
            <p className="text-xs text-slate-500 mt-0.5">alfaprosys · نقطة البيع والإدارة المحلية</p>
          </div>
        </div>

        {!configured ? (
          <form onSubmit={handleSetup} className="space-y-4">
            <div className="bg-sky-50 border border-sky-200 rounded-xl p-3 text-xs text-sky-900 leading-relaxed">
              الإعداد الأولي للنظام: يرجى تعيين رمز دخول الإدارة ورمز دخول الكاشير (4 إلى 8 أرقام). تُحفظ الرموز مشفّرة داخل قاعدة البيانات المحلية.
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1.5">رمز الإدارة</label>
              <input
                type="password"
                inputMode="numeric"
                required
                minLength={4}
                maxLength={8}
                value={managerPin}
                onChange={(e) => setManagerPin(e.target.value.replace(/\D/g, ''))}
                placeholder="مثال: 9999"
                className="w-full h-11 px-4 border border-slate-300 rounded-xl text-center font-mono text-lg tracking-widest focus:outline-none focus:border-sky-600"
              />
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1.5">رمز الكاشير</label>
              <input
                type="password"
                inputMode="numeric"
                required
                minLength={4}
                maxLength={8}
                value={cashierPin}
                onChange={(e) => setCashierPin(e.target.value.replace(/\D/g, ''))}
                placeholder="مثال: 1111"
                className="w-full h-11 px-4 border border-slate-300 rounded-xl text-center font-mono text-lg tracking-widest focus:outline-none focus:border-sky-600"
              />
            </div>

            {error && (
              <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl px-3 py-2 font-bold">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full h-11 bg-[#102A43] hover:bg-slate-800 text-white font-bold rounded-xl transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{loading ? 'جارٍ الحفظ...' : 'اعتماد الرموز وبدء التشغيل'}</span>
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="space-y-5">
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setRole('cashier');
                  setError('');
                }}
                className={`h-10 rounded-lg text-sm font-bold transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  role === 'cashier' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserCheck className="w-4 h-4" />
                <span>الكاشير</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRole('manager');
                  setError('');
                }}
                className={`h-10 rounded-lg text-sm font-bold transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  role === 'manager' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ShieldCheck className="w-4 h-4" />
                <span>الإدارة</span>
              </button>
            </div>

            {role === 'cashier' && (
              <div className="text-center text-xs text-slate-500">
                الوردية الزمنية الحالية: <span className="font-bold text-slate-800">{cashierShiftLabel}</span>
              </div>
            )}

            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1.5">رمز الدخول (PIN)</label>
              <input
                type="password"
                inputMode="numeric"
                required
                autoFocus
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                placeholder="••••"
                className="w-full h-12 px-4 border border-slate-300 rounded-xl text-center font-mono text-2xl tracking-[0.4em] focus:outline-none focus:border-sky-600"
              />
            </div>

            {error && (
              <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl px-3 py-2 font-bold">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full h-11 bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold rounded-xl transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4" />
              <span>{loading ? 'جارٍ التحقق...' : 'دخول إلى النظام'}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
