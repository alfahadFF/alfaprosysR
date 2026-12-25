import { useMemo, useState } from 'react';
import { Printer, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  type CashierSession,
  type ContractRecord,
  type InvoiceRecord,
  type PrintJobRecord,
  type ShiftHistoryEntry,
  businessDay,
  formatMoney,
  formatNum,
  invoiceAccounting,
  invoiceIsFree,
} from '../shared/domain';
import { api } from '../lib/api';

interface OwnerShieldViewProps {
  invoices: InvoiceRecord[];
  session: CashierSession;
  shiftsHistory: ShiftHistoryEntry[];
  contracts: ContractRecord[];
  divide100: boolean;
  onRefresh: () => Promise<void> | void;
  onBackDashboard: () => void;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

type ShieldRange = 'today' | 'week' | 'all';
type EventKind = 'cancel' | 'discount' | 'blind' | 'manualDeferred' | 'unpaid';

interface ShieldEvent {
  id: string;
  kind: EventKind;
  date: string;
  time: string;
  who: string;
  value: number;
  detail: string;
}

const KIND_META: Record<EventKind, { icon: string; label: string }> = {
  cancel: { icon: '🔴', label: 'إلغاء فاتورة' },
  discount: { icon: '✂️', label: 'خصم' },
  blind: { icon: '🔒', label: 'جرد وردية ناقص' },
  manualDeferred: { icon: '📒', label: 'آجل يدوي (بلا عقد)' },
  unpaid: { icon: '⏳', label: 'فاتورة غير محصلة' },
};

function weekStartMonday(todayStr: string): string {
  const m = todayStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const anchor = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
  const day = anchor.getDay();
  const diff = day === 0 ? 6 : day - 1;
  anchor.setDate(anchor.getDate() - diff);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${anchor.getFullYear()}-${p(anchor.getMonth() + 1)}-${p(anchor.getDate())}`;
}

function getSeverity(value: number): { label: string; icon: string; badgeCls: string; rowCls: string; isHigh: boolean } {
  if (value >= 200000) {
    return {
      label: 'عالي',
      icon: '🔴',
      badgeCls: 'bg-red-100 text-red-800 border-red-200',
      rowCls: 'bg-red-50/40',
      isHigh: true,
    };
  }
  if (value >= 50000) {
    return {
      label: 'متوسط',
      icon: '🟠',
      badgeCls: 'bg-amber-100 text-amber-800 border-amber-200',
      rowCls: 'bg-amber-50/30',
      isHigh: false,
    };
  }
  return {
    label: 'ملاحظة',
    icon: '🟡',
    badgeCls: 'bg-yellow-50 text-yellow-800 border-yellow-200',
    rowCls: '',
    isHigh: false,
  };
}

function invoiceDay(inv: InvoiceRecord): string {
  const created = String(inv.created_at || '').trim();
  if (created && !/^\d{4}-\d{2}-\d{2}$/.test(created)) return businessDay(created);
  return businessDay(inv.date || created);
}

export function OwnerShieldView({
  invoices,
  session,
  shiftsHistory,
  contracts,
  divide100,
  onRefresh,
  onBackDashboard,
  onOpenPrintPreview,
  onNotify,
}: OwnerShieldViewProps) {
  const [range, setRange] = useState<ShieldRange>('week');
  const [kindFilter, setKindFilter] = useState<'all' | EventKind>('all');
  const [refreshing, setRefreshing] = useState(false);

  const today = businessDay();
  const wStart = useMemo(() => weekStartMonday(today), [today]);

  const inRange = (rawDate: string): boolean => {
    if (range === 'all') return true;
    const d = businessDay(rawDate);
    if (range === 'today') return d === today;
    return d >= wStart && d <= today;
  };

  const contractClientNames = useMemo(() => {
    const set = new Set<string>();
    for (const c of contracts) {
      if (c.status === 'active' && c.client_name) {
        set.add(c.client_name.trim().toLowerCase());
      }
    }
    return set;
  }, [contracts]);

  const allEvents = useMemo<ShieldEvent[]>(() => {
    const ev: ShieldEvent[] = [];

    for (const inv of invoices) {
      const d = invoiceDay(inv);
      if (!inRange(d)) continue;
      const free = invoiceIsFree(inv);
      const acc = invoiceAccounting(inv);
      const discountSum = (Number(inv.discount) || 0) + (Number(inv.courtesy_discount) || 0);

      // 1) Cancellation
      if (inv.status === 'cancelled' && !free) {
        ev.push({
          id: `cancel_${inv.id}`,
          kind: 'cancel',
          date: d,
          time: inv.time || '',
          who: inv.cashier || '—',
          value: Number(inv.total) || 0,
          detail: `فاتورة #${inv.no} — السبب: ${inv.cancel_reason || 'غير مذكور'}`,
        });
      }

      // 2) Discounts on non-cancelled, non-free invoices
      if (inv.status !== 'cancelled' && !free && discountSum > 0) {
        const courtesy = Number(inv.courtesy_discount) || 0;
        const baseDisc = Number(inv.discount) || 0;
        ev.push({
          id: `disc_${inv.id}`,
          kind: 'discount',
          date: d,
          time: inv.time || '',
          who: inv.cashier || '—',
          value: discountSum,
          detail: `فاتورة #${inv.no} (${formatNum((Number(inv.total) || 0) + discountSum, divide100)} قبل الخصم)${
            courtesy > 0 ? ` · مجاملة يدوية ${formatNum(courtesy, divide100)} ل.س` : ''
          }${baseDisc > 0 ? ` · خصم ${formatNum(baseDisc, divide100)} ل.س` : ''}`,
        });
      }

      // 3) Manual deferred (no active contract link)
      if (inv.pay_type === 'deferred' && !free && inv.status !== 'cancelled' && !inv.is_online) {
        const cName = String(inv.customer_name || '').trim().toLowerCase();
        const linked = inv.type === 'contract' || (cName && contractClientNames.has(cName));
        if (!linked) {
          ev.push({
            id: `def_${inv.id}`,
            kind: 'manualDeferred',
            date: d,
            time: inv.time || '',
            who: inv.cashier || '—',
            value: Number(inv.total) || 0,
            detail: `فاتورة #${inv.no} — على ذمة «${inv.customer_name || 'بلا اسم'}» بلا عقد`,
          });
        }
      }

      // 4) Unpaid non-deferred invoices
      if (inv.status !== 'cancelled' && !free && inv.pay_type !== 'deferred' && acc.unpaidAmount > 0) {
        ev.push({
          id: `unpaid_${inv.id}`,
          kind: 'unpaid',
          date: d,
          time: inv.time || '',
          who: inv.cashier || '—',
          value: acc.unpaidAmount,
          detail: `فاتورة #${inv.no} — غير محصلة؛ وردية الإصدار: ${inv.shift_kind || inv.cashier_key || 'غير محددة'}`,
        });
      }
    }

    // 5) Blind shift close shortages (history + session.last_close deduplicated)
    const seenBlind = new Set<string>();
    const blindRows: Array<{ id: string; date: string; time: string; cashier: string; diff: number; sales?: number }> = [];

    for (const sh of shiftsHistory) {
      const d = businessDay(sh.date || sh.created_at || '');
      if (Number(sh.difference) < 0 && inRange(d)) {
        blindRows.push({
          id: sh.id || `${d}|${sh.cashier}|${sh.closed_at}|${sh.difference}`,
          date: d,
          time: sh.closed_at || '',
          cashier: sh.cashier || '—',
          diff: Number(sh.difference),
          sales: sh.sales_total,
        });
      }
    }

    const lc = session.last_close;
    if (lc && Number(lc.diff) < 0 && inRange(today)) {
      const alreadyExists = blindRows.some(
        (r) => Math.abs(r.diff - Number(lc.diff)) < 0.01 && r.date === today
      );
      if (!alreadyExists) {
        blindRows.push({
          id: `last_${today}_${lc.at}_${lc.diff}`,
          date: today,
          time: lc.at || '',
          cashier: session.cashier_name || '—',
          diff: Number(lc.diff),
          sales: lc.cashSales,
        });
      }
    }

    for (const row of blindRows) {
      if (seenBlind.has(row.id)) continue;
      seenBlind.add(row.id);
      const shortage = Math.abs(row.diff);
      ev.push({
        id: `blind_${row.id}`,
        kind: 'blind',
        date: row.date,
        time: row.time,
        who: row.cashier,
        value: shortage,
        detail: `الجرد أقل من المتوقع بـ ${formatMoney(shortage, divide100)}${
          row.sales != null ? ` · مبيعات نقدية ${formatMoney(row.sales, divide100)}` : ''
        }`,
      });
    }

    return ev.sort((a, b) => b.value - a.value);
  }, [invoices, shiftsHistory, session, contractClientNames, range, today, wStart, divide100]);

  const filteredEvents = useMemo(
    () => (kindFilter === 'all' ? allEvents : allEvents.filter((e) => e.kind === kindFilter)),
    [allEvents, kindFilter]
  );

  const snapshot = useMemo(() => {
    const active = invoices.filter((i) => i.status !== 'cancelled' && inRange(invoiceDay(i)));
    let sales = 0;
    let collected = 0;
    let unpaidCount = 0;
    let unpaidValue = 0;
    for (const inv of active) {
      const acc = invoiceAccounting(inv);
      sales += acc.total;
      collected += acc.paidAmount;
      if (!acc.free && acc.unpaidAmount > 0) {
        unpaidCount += 1;
        unpaidValue += acc.unpaidAmount;
      }
    }
    const shiftsCount = shiftsHistory.filter((sh) => inRange(sh.date || sh.created_at || '')).length;
    return { count: active.length, sales, collected, unpaidCount, unpaidValue, shiftsCount };
  }, [invoices, shiftsHistory, range, today, wStart]);

  const kpis = useMemo(() => {
    const cancels = allEvents.filter((e) => e.kind === 'cancel');
    const discounts = allEvents.filter((e) => e.kind === 'discount');
    const highCount = allEvents.filter((e) => getSeverity(e.value).isHigh).length;
    const totalVal = filteredEvents.reduce((s, e) => s + e.value, 0);
    return {
      totalEvents: allEvents.length,
      highCount,
      totalVal,
      cancelCount: cancels.length,
      cancelValue: cancels.reduce((s, e) => s + e.value, 0),
      discountCount: discounts.length,
      discountValue: discounts.reduce((s, e) => s + e.value, 0),
    };
  }, [allEvents, filteredEvents]);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-display text-2xl font-bold text-slate-900">🛡️ درع المالك</h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            رصد مركزي للإلغاءات والخصومات والجرد الناقص والآجل اليدوي والفواتير غير المحصلة
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await api.printDocument({
                  role: 'reports',
                  title: 'تقرير درع المالك الرقابي',
                  subtitle: range === 'today' ? `يوم العمل ${today}` : range === 'week' ? `من ${wStart} إلى ${today}` : 'كل الفترات',
                  meta: [
                    { label: 'عدد الأحداث', value: String(filteredEvents.length) },
                    { label: 'عالية الخطورة', value: String(kpis.highCount) },
                    { label: 'إجمالي المبيعات', value: formatMoney(snapshot.sales, divide100) },
                  ],
                  sections: [
                    {
                      heading: 'الأحداث المرصودة',
                      columns: ['النوع', 'التاريخ', 'الجهة', 'القيمة'],
                      rows: filteredEvents.slice(0, 100).map((e) => [
                        KIND_META[e.kind].label,
                        e.date,
                        e.who || '—',
                        formatMoney(e.value, divide100),
                      ]),
                    },
                  ],
                  totals: [
                    { label: 'إجمالي الإلغاءات', value: `${kpis.cancelCount} (${formatMoney(kpis.cancelValue, divide100)})` },
                    { label: 'إجمالي الخصومات', value: `${kpis.discountCount} (${formatMoney(kpis.discountValue, divide100)})` },
                    { label: 'مجموع القيم المرصودة', value: formatMoney(kpis.totalVal, divide100), highlight: true },
                  ],
                });
                onOpenPrintPreview(res.job);
                onNotify(res.job.status === 'sent' ? 'تم إرسال التقرير للطابعة' : 'تم تجهيز تقرير درع المالك', 'ok');
              } catch (err) {
                onNotify(err instanceof Error ? err.message : 'تعذّرت الطباعة', 'err');
              }
            }}
            className="h-10 px-4 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة التقرير</span>
          </button>
          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefresh}
            className="h-10 px-4 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-2 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>تحديث صريح</span>
          </button>
          <button
            type="button"
            onClick={onBackDashboard}
            className="h-10 px-4 bg-[#102A43] hover:bg-slate-800 text-white rounded-xl text-xs font-bold"
          >
            لوحة الإدارة
          </button>
        </div>
      </div>

      {/* Range Selector */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ['today', 'يوم العمل'],
            ['week', 'هذا الأسبوع'],
            ['all', 'كل الفترات'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setRange(key);
              setKindFilter('all');
            }}
            className={`h-9 px-4 rounded-xl text-xs font-bold transition-colors ${
              range === key
                ? 'bg-[#102A43] text-white'
                : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          className={`rounded-2xl p-4 border ${
            kpis.highCount > 0 ? 'bg-red-50 border-red-200' : 'bg-emerald-50 border-emerald-200'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-bold text-slate-700">
            <span>أحداث مرصودة</span>
            {kpis.highCount > 0 ? (
              <ShieldAlert className="w-4 h-4 text-red-700" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
            )}
          </div>
          <div className={`font-display text-2xl font-bold tabular-nums mt-1 ${kpis.highCount > 0 ? 'text-red-800' : 'text-emerald-800'}`}>
            {kpis.totalEvents}
          </div>
          <div className="text-[11px] text-slate-600 mt-0.5 tabular-nums">{kpis.highCount} عالي الخطورة</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">القيمة الإجمالية</div>
          <div className="font-display text-xl font-bold text-[#102A43] tabular-nums mt-1">
            {formatMoney(kpis.totalVal, divide100)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">في الفترة المحددة</div>
        </div>

        <div className="bg-white border border-amber-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">إلغاءات</div>
          <div className="font-display text-2xl font-bold text-amber-800 tabular-nums mt-1">{kpis.cancelCount}</div>
          <div className="text-[11px] text-slate-600 mt-0.5 tabular-nums">{formatMoney(kpis.cancelValue, divide100)}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">خصومات</div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">{kpis.discountCount}</div>
          <div className="text-[11px] text-slate-600 mt-0.5 tabular-nums">{formatMoney(kpis.discountValue, divide100)}</div>
        </div>
      </div>

      {/* Operational Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3 text-center">
          <div className="font-mono text-base font-bold text-[#102A43] tabular-nums">{formatNum(snapshot.count)}</div>
          <div className="text-[11px] text-slate-500">فاتورة صادرة</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3 text-center">
          <div className="font-mono text-base font-bold text-[#102A43] tabular-nums">{formatNum(snapshot.sales, divide100)}</div>
          <div className="text-[11px] text-slate-500">إجمالي المبيعات</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3 text-center">
          <div className="font-mono text-base font-bold text-emerald-700 tabular-nums">{formatNum(snapshot.collected, divide100)}</div>
          <div className="text-[11px] text-slate-500">تحصيل مسجّل</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3 text-center">
          <div className="font-mono text-base font-bold text-amber-700 tabular-nums">{formatNum(snapshot.unpaidValue, divide100)}</div>
          <div className="text-[11px] text-slate-500">{snapshot.unpaidCount} غير محصلة</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3 text-center">
          <div className="font-mono text-base font-bold text-slate-800 tabular-nums">{formatNum(snapshot.shiftsCount)}</div>
          <div className="text-[11px] text-slate-500">ورديات مغلقة</div>
        </div>
      </div>

      {/* Filter Chips */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setKindFilter('all')}
          className={`h-8 px-3 rounded-lg text-xs font-bold ${
            kindFilter === 'all' ? 'bg-[#102A43] text-white' : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
          }`}
        >
          الكل ({allEvents.length})
        </button>
        {(Object.keys(KIND_META) as EventKind[]).map((k) => {
          const count = allEvents.filter((e) => e.kind === k).length;
          return (
            <button
              key={k}
              type="button"
              onClick={() => setKindFilter(k)}
              className={`h-8 px-3 rounded-lg text-xs font-bold ${
                kindFilter === k ? 'bg-[#102A43] text-white' : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {KIND_META[k].icon} {KIND_META[k].label} ({count})
            </button>
          );
        })}
      </div>

      {/* Events Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        {filteredEvents.length === 0 ? (
          <div className="py-12 text-center text-sm font-bold text-emerald-700">
            🛡️ لا أحداث مشبوهة في هذه الفترة — كل شيء تحت السيطرة
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th className="py-3 px-3 font-bold">الخطورة</th>
                  <th className="py-3 px-3 font-bold">النوع</th>
                  <th className="py-3 px-3 font-bold">التفصيل</th>
                  <th className="py-3 px-3 font-bold">الموظف</th>
                  <th className="py-3 px-3 font-bold">التاريخ</th>
                  <th className="py-3 px-3 font-bold">القيمة (ل.س)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEvents.map((ev) => {
                  const sev = getSeverity(ev.value);
                  const kd = KIND_META[ev.kind];
                  return (
                    <tr key={ev.id} className={`hover:bg-slate-50 ${sev.rowCls}`}>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-lg border text-[11px] font-bold ${sev.badgeCls}`}>
                          {sev.icon} {sev.label}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-bold text-slate-800 whitespace-nowrap">
                        {kd.icon} {kd.label}
                      </td>
                      <td className="py-3 px-3 text-slate-700">{ev.detail}</td>
                      <td className="py-3 px-3 text-slate-700 whitespace-nowrap">{ev.who}</td>
                      <td className="py-3 px-3 font-mono text-slate-500 whitespace-nowrap">
                        {ev.date}
                        {ev.time ? <div className="text-[10px]">{ev.time}</div> : null}
                      </td>
                      <td className="py-3 px-3 font-mono font-bold text-[#102A43] tabular-nums whitespace-nowrap">
                        {formatNum(ev.value, divide100)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
