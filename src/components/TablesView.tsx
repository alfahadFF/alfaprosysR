import { Armchair, CheckCircle2, PlusCircle } from 'lucide-react';
import type { DiningTable } from '../shared/domain';
import { api } from '../lib/api';

interface TablesViewProps {
  tables: DiningTable[];
  onRefresh: () => void;
  onOpenOrderForTable: (tableName: string) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function TablesView({ tables, onRefresh, onOpenOrderForTable, onNotify }: TablesViewProps) {
  const zones = Array.from(new Set(tables.map((t) => t.zone)));

  async function setStatus(t: DiningTable, status: DiningTable['status']) {
    try {
      await api.updateTable(t.id, status, status === 'available' ? null : t.current_invoice_id);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تحديث الطاولة', 'err');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">خريطة الطاولات</h2>
          <p className="text-xs text-slate-500 mt-0.5">إدارة الصالة الرئيسية والتراس الخارجي وفتح الطلبات مباشرة</p>
        </div>
      </div>

      {zones.map((zone) => (
        <section key={zone} className="space-y-3">
          <h3 className="text-sm font-bold text-slate-700 border-b border-slate-200 pb-2">{zone}</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {tables
              .filter((t) => t.zone === zone)
              .map((t) => {
                const statusLabel =
                  t.status === 'available' ? 'متاحة' : t.status === 'occupied' ? 'مشغولة' : 'محجوزة';
                const borderColor =
                  t.status === 'available'
                    ? 'border-emerald-200 bg-white'
                    : t.status === 'occupied'
                      ? 'border-red-200 bg-red-50/40'
                      : 'border-amber-200 bg-amber-50/40';
                return (
                  <div key={t.id} className={`border rounded-2xl p-4 space-y-3 ${borderColor}`}>
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="font-display text-lg font-bold text-slate-900">{t.name}</div>
                        <div className="text-xs text-slate-500 mt-0.5">{t.seats} مقاعد · {statusLabel}</div>
                      </div>
                      <Armchair
                        className={`w-5 h-5 ${
                          t.status === 'available'
                            ? 'text-emerald-600'
                            : t.status === 'occupied'
                              ? 'text-red-600'
                              : 'text-amber-600'
                        }`}
                      />
                    </div>

                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenOrderForTable(t.name)}
                        className="flex-1 h-9 bg-[#0284C7] hover:bg-[#0369A1] text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1"
                      >
                        <PlusCircle className="w-3.5 h-3.5" />
                        <span>طلب جديد</span>
                      </button>
                      {t.status !== 'available' ? (
                        <button
                          type="button"
                          onClick={() => setStatus(t, 'available')}
                          className="h-9 px-3 bg-white border border-slate-300 hover:bg-emerald-50 text-emerald-700 rounded-lg text-xs font-bold flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>إخلاء</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setStatus(t, 'reserved')}
                          className="h-9 px-3 bg-white border border-slate-300 hover:bg-amber-50 text-amber-800 rounded-lg text-xs font-bold"
                        >
                          حجز
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        </section>
      ))}
    </div>
  );
}
