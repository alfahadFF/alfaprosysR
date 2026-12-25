import { CheckCircle2, ChefHat, Clock, Flame } from 'lucide-react';
import { type InvoiceRecord, orderTypeLabel } from '../shared/domain';
import { api } from '../lib/api';

interface KitchenViewProps {
  invoices: InvoiceRecord[];
  onRefresh: () => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function KitchenView({ invoices, onRefresh, onNotify }: KitchenViewProps) {
  const activeOrders = invoices.filter(
    (inv) => inv.status !== 'cancelled' && inv.kitchen_status !== 'served'
  );

  async function advance(inv: InvoiceRecord, next: 'preparing' | 'ready' | 'served') {
    try {
      await api.updateKitchenStatus(inv.id, next);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تحديث حالة الطلب', 'err');
    }
  }

  return (
    <div className="bg-[#0F172A] text-slate-100 rounded-2xl p-6 min-h-[calc(100vh-120px)] space-y-6">
      <div className="flex items-center justify-between border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <ChefHat className="w-7 h-7 text-sky-400" />
          <div>
            <h2 className="font-display text-2xl font-bold">شاشة المطبخ (KDS)</h2>
            <p className="text-xs text-slate-400">عرض عالي التباين للطلبات النشطة قيد التحضير</p>
          </div>
        </div>
        <div className="text-sm font-mono font-bold text-sky-300 tabular-nums">
          {activeOrders.length} طلب نشط
        </div>
      </div>

      {activeOrders.length === 0 ? (
        <div className="py-20 text-center text-slate-400">
          لا توجد طلبات قيد التحضير حالياً
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {activeOrders.map((inv) => {
            const kitchenItems = inv.items.filter((l) => !l.is_service);
            const status = inv.kitchen_status || 'pending';
            return (
              <div
                key={inv.id}
                className="bg-[#1E293B] border border-slate-700 rounded-2xl p-4 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between border-b border-slate-700 pb-3">
                  <div>
                    <div className="font-display text-2xl font-bold text-white tabular-nums">
                      #{inv.no}
                    </div>
                    <div className="text-xs text-slate-300 mt-0.5">
                      {orderTypeLabel(inv.type)}
                      {inv.table_no ? ` · ${inv.table_no}` : ''}
                    </div>
                  </div>
                  <div className="text-left">
                    <div className="text-xs font-mono text-slate-300">{inv.time}</div>
                    <div
                      className={`text-xs font-bold mt-1 ${
                        status === 'ready'
                          ? 'text-emerald-400'
                          : status === 'preparing'
                            ? 'text-amber-400'
                            : 'text-sky-400'
                      }`}
                    >
                      {status === 'ready' ? 'جاهز للتسليم' : status === 'preparing' ? 'قيد التحضير' : 'جديد'}
                    </div>
                  </div>
                </div>

                {inv.notes && (
                  <div className="bg-amber-500/15 border border-amber-500/30 text-amber-200 text-xs font-bold rounded-lg px-3 py-2">
                    ملاحظة الطلب: {inv.notes}
                  </div>
                )}

                <ul className="space-y-2 flex-1">
                  {kitchenItems.map((line, i) => (
                    <li key={`${line.id}_${i}`} className="flex items-start justify-between gap-2 text-sm border-b border-slate-700/60 pb-2 last:border-b-0">
                      <div>
                        <div className="font-bold text-white">{line.name}</div>
                        {line.note && <div className="text-xs text-amber-300 mt-0.5">↳ {line.note}</div>}
                      </div>
                      <span className="font-mono text-lg font-bold text-sky-300 tabular-nums shrink-0">
                        {line.qty % 1 === 0 ? line.qty : line.qty.toFixed(2)}
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-700">
                  <button
                    type="button"
                    onClick={() => advance(inv, 'preparing')}
                    className={`h-10 rounded-xl text-xs font-bold flex items-center justify-center gap-1 transition-colors ${
                      status === 'preparing' ? 'bg-amber-500 text-slate-950' : 'bg-slate-700 hover:bg-slate-600 text-white'
                    }`}
                  >
                    <Flame className="w-3.5 h-3.5" />
                    <span>تحضير</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => advance(inv, 'ready')}
                    className={`h-10 rounded-xl text-xs font-bold flex items-center justify-center gap-1 transition-colors ${
                      status === 'ready' ? 'bg-emerald-500 text-slate-950' : 'bg-slate-700 hover:bg-slate-600 text-white'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>جاهز</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => advance(inv, 'served')}
                    className="h-10 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white flex items-center justify-center gap-1 transition-colors"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>تسليم</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
