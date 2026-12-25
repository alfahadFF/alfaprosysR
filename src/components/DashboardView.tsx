import { useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  PlusCircle,
  Bell,
  Shield,
  X,
  ArrowLeft,
  Store,
  Printer,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  type CashierSession,
  type Category,
  type ContractRecord,
  type EmployeeRecord,
  type ExpenditureRecord,
  type InventoryMaterial,
  type InvoiceRecord,
  type MenuItem,
  type PrintJobRecord,
  type PurchaseRecord,
  businessDay,
  formatMoney,
  formatNum,
  invoiceAccounting,
  invoiceIsFree,
  isWarehouseMaterial,
  orderTypeLabel,
} from '../shared/domain';
import { api, type ReportSummaryResponse } from '../lib/api';
import { safeGetJson, safeSetJson } from '../lib/safeStorage';

interface DashboardViewProps {
  summary: ReportSummaryResponse | null;
  invoices: InvoiceRecord[];
  session: CashierSession;
  expenditures: ExpenditureRecord[];
  purchases: PurchaseRecord[];
  employees: EmployeeRecord[];
  categories: Category[];
  items: MenuItem[];
  materials: InventoryMaterial[];
  contracts: ContractRecord[];
  divide100: boolean;
  onRefresh: () => void;
  onNavigate: (viewKey: string) => void;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

interface AlertItem {
  key: string;
  sig: string;
  level: 'urgent' | 'warn' | 'info';
  title: string;
  detail: string;
  target: string;
}

const LS_DISMISS_KEY = 'alfaprosys_alerts_dismissed_v1';

function readDismissed(): Record<string, { sig: string; at: number }> {
  return safeGetJson<Record<string, { sig: string; at: number }>>(LS_DISMISS_KEY, {});
}

function saveDismissed(map: Record<string, { sig: string; at: number }>) {
  safeSetJson(LS_DISMISS_KEY, map);
}

function invoiceDayKey(inv: InvoiceRecord): string {
  const created = String(inv.created_at || '').trim();
  if (created && !/^\d{4}-\d{2}-\d{2}$/.test(created)) return businessDay(created);
  return businessDay(inv.date || created);
}

export function DashboardView({
  summary,
  invoices,
  session,
  expenditures,
  purchases,
  employees,
  categories,
  items,
  materials,
  contracts,
  divide100,
  onRefresh,
  onNavigate,
  onOpenPrintPreview,
  onNotify,
}: DashboardViewProps) {
  const [expCategory, setExpCategory] = useState('تشغيلية');
  const [expAmount, setExpAmount] = useState('');
  const [expNote, setExpNote] = useState('');
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [dismissVersion, setDismissVersion] = useState(0);

  const reportDay = summary?.day || businessDay();
  const dayDateLabel = useMemo(() => {
    const m = reportDay.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
    return 'يوم العمل ' + d.toLocaleDateString('ar-EG-u-nu-latn', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  }, [reportDay]);

  // Item cost helper (manual or reversed from inventory recipes)
  const itemCostMap = useMemo(() => {
    const recipeCost: Record<string, number> = {};
    for (const m of materials) {
      const cpu = Number(m.cost_per_unit) || 0;
      for (const r of m.recipe || []) {
        if (!r.item_id) continue;
        recipeCost[r.item_id] = (recipeCost[r.item_id] || 0) + cpu * (Number(r.qty) || 0);
      }
    }
    const map: Record<string, number> = {};
    for (const it of items) {
      if (it.cost_mode === 'manual' && Number(it.cost_manual) > 0) {
        map[it.id] = Number(it.cost_manual);
      } else {
        map[it.id] = recipeCost[it.id] || Number(it.cost_manual) || 0;
      }
    }
    return map;
  }, [items, materials]);

  // Exact manager.js metrics
  const metrics = useMemo(() => {
    const dayInvoices = invoices.filter((i) => invoiceDayKey(i) === reportDay);
    const open = dayInvoices.filter((i) => i.status === 'open' || i.status === 'pending');
    const closed = dayInvoices.filter((i) => i.status === 'printed' || i.status === 'modified');
    const totalSales = closed.reduce((s, i) => s + invoiceAccounting(i).paidAmount, 0);
    const openCash = Number(session.opening_cash) || 0;
    const dayPurchases = purchases
      .filter((p) => businessDay(p.date || p.created_at || '') === reportDay)
      .reduce((s, p) => s + (Number(p.total) || 0), 0);
    const dayExpenses = expenditures
      .filter((e) => businessDay(e.date || e.created_at || '') === reportDay)
      .reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const totalOut = dayPurchases + dayExpenses;
    const netCash = openCash + totalSales - totalOut;

    // Real vs estimated profit (50% cost coverage threshold from manager.js)
    let soldCost = 0;
    let soldLines = 0;
    let costedLines = 0;
    for (const inv of closed) {
      for (const line of inv.items || []) {
        if (line.is_service || line.is_free) continue;
        const c = itemCostMap[String(line.item_id || line.id)] || 0;
        const q = Number(line.qty) || 1;
        soldLines += 1;
        if (c > 0) {
          costedLines += 1;
          soldCost += c * q;
        }
      }
    }
    const coverage = soldLines > 0 ? costedLines / soldLines : 0;
    const hasCostData = soldCost > 0 && coverage >= 0.5;
    const profit = Math.round(hasCostData ? totalSales - soldCost : totalSales * 0.32);
    const marginPct = totalSales > 0 ? Math.round((profit / totalSales) * 100) : 0;

    // Top 3 categories
    const byCat: Record<string, { name: string; icon: string; rev: number }> = {};
    for (const ct of categories) {
      byCat[ct.id] = { name: ct.name, icon: ct.icon || '🏷️', rev: 0 };
    }
    const itemsById: Record<string, MenuItem> = {};
    for (const it of items) itemsById[it.id] = it;

    for (const inv of closed) {
      if (invoiceIsFree(inv)) continue;
      for (const li of inv.items || []) {
        if (li.is_service || li.is_free) continue;
        const it = itemsById[String(li.item_id || li.id)];
        const cid = it?.category_id || 'other';
        if (!byCat[cid]) byCat[cid] = { name: li.category_name || 'أخرى', icon: '🏷️', rev: 0 };
        byCat[cid].rev += Number(li.total) || (Number(li.price) || 0) * (Number(li.qty) || 1);
      }
    }
    const topCats = Object.values(byCat)
      .filter((x) => x.rev > 0)
      .sort((a, b) => b.rev - a.rev)
      .slice(0, 3);

    const lastInvoices = [...dayInvoices]
      .sort((a, b) => String(b.created_at || b.time || '').localeCompare(String(a.created_at || a.time || '')))
      .slice(0, 5);

    return {
      dayInvoices,
      openCount: open.length,
      closedCount: closed.length,
      totalSales,
      openCash,
      totalOut,
      dayExpenses,
      dayPurchases,
      netCash,
      soldCost,
      coverage,
      hasCostData,
      profit,
      marginPct,
      topCats,
      lastInvoices,
    };
  }, [invoices, reportDay, session.opening_cash, purchases, expenditures, itemCostMap, categories, items]);

  // Exact Alerts.js scanner
  const activeAlerts = useMemo<AlertItem[]>(() => {
    void dismissVersion;
    const out: AlertItem[] = [];
    const today = businessDay();
    const soonDate = businessDay(new Date(Date.now() + 2 * 864e5));

    // 1) Out of stock / low stock restaurant materials
    const restMats = materials.filter((m) => !isWarehouseMaterial(m) && m.trackable !== false);
    const outMats = restMats.filter((m) => m.qty <= 0);
    const lowMats = restMats.filter((m) => m.qty > 0 && m.min_qty > 0 && m.qty <= m.min_qty);
    if (outMats.length > 0) {
      out.push({
        key: 'inv:out',
        sig: String(outMats.length),
        level: 'urgent',
        title: `مواد نافدة من المخزون: ${outMats.length}`,
        detail: `${outMats.slice(0, 3).map((m) => m.name).join('، ')}${outMats.length > 3 ? ' وغيرها' : ''} — اطلبها اليوم`,
        target: 'inventory',
      });
    }
    if (lowMats.length > 0) {
      out.push({
        key: 'inv:low',
        sig: String(lowMats.length),
        level: 'warn',
        title: `مواد بلغت حد الطلب: ${lowMats.length}`,
        detail: `${lowMats.slice(0, 3).map((m) => m.name).join('، ')}${lowMats.length > 3 ? ' وغيرها' : ''}`,
        target: 'inventory',
      });
    }

    // 2) Overdue & upcoming contract installments
    for (const c of contracts) {
      if (c.status !== 'active') continue;
      for (const inst of c.installments || []) {
        if (inst.paid) continue;
        if (inst.due_date && inst.due_date < today) {
          out.push({
            key: `ci:${c.id}:${inst.id}`,
            sig: inst.due_date,
            level: 'urgent',
            title: `دفعة عقد متأخرة — ${c.client_name}`,
            detail: `استحقت بتاريخ ${inst.due_date} · ${formatMoney(inst.amount, divide100)}`,
            target: 'contracts',
          });
        } else if (inst.due_date && inst.due_date <= soonDate) {
          out.push({
            key: `ci:${c.id}:${inst.id}`,
            sig: inst.due_date,
            level: 'warn',
            title: `دفعة عقد تستحق قريباً — ${c.client_name}`,
            detail: `تستحق بتاريخ ${inst.due_date} · ${formatMoney(inst.amount, divide100)}`,
            target: 'contracts',
          });
        }
      }
    }

    // 3) Negative shift close diff (blind cashbox shortage)
    const lc = session.last_close;
    if (lc && Number(lc.diff) < 0) {
      out.push({
        key: 'cbox:diff',
        sig: String(Math.round(lc.diff)),
        level: Math.abs(lc.diff) >= 100000 ? 'urgent' : 'warn',
        title: `فرق صندوق عند إغلاق الوردية: نقص ${formatMoney(Math.abs(lc.diff), divide100)}`,
        detail: `الجرد الفعلي ${formatNum(lc.counted, divide100)} مقابل متوقع ${formatNum(lc.expected, divide100)}`,
        target: 'shield',
      });
    }

    // 4) Unpaid deferred invoices
    const deferred = invoices.filter(
      (i) => i.status !== 'cancelled' && !invoiceIsFree(i) && i.pay_type === 'deferred' && invoiceAccounting(i).unpaidAmount > 0
    );
    if (deferred.length > 0) {
      const sum = deferred.reduce((s, i) => s + invoiceAccounting(i).unpaidAmount, 0);
      out.push({
        key: 'defr',
        sig: String(deferred.length),
        level: 'info',
        title: `فواتير آجلة غير مسددة: ${deferred.length} فاتورة`,
        detail: `بإجمالي ${formatMoney(sum, divide100)}`,
        target: 'invoices',
      });
    }

    // 5) Items selling below cost
    const under = items.filter((it) => {
      const c = itemCostMap[it.id] || 0;
      return c > 0 && Number(it.price) < c;
    });
    if (under.length > 0) {
      out.push({
        key: 'negmargin',
        sig: String(under.length),
        level: 'info',
        title: `أصناف تُباع تحت التكلفة: ${under.length}`,
        detail: `${under.slice(0, 3).map((i) => i.name).join('، ')}${under.length > 3 ? ' وغيرها' : ''}`,
        target: 'costs',
      });
    }

    const order = { urgent: 0, warn: 1, info: 2 };
    const dismissed = readDismissed();
    return out
      .filter((a) => {
        const d = dismissed[a.key];
        return !d || d.sig !== a.sig;
      })
      .sort((a, b) => order[a.level] - order[b.level]);
  }, [materials, contracts, session.last_close, invoices, items, itemCostMap, divide100, dismissVersion]);

  const alertCounts = useMemo(() => {
    const urgent = activeAlerts.filter((a) => a.level === 'urgent').length;
    const warn = activeAlerts.filter((a) => a.level === 'warn').length;
    const info = activeAlerts.filter((a) => a.level === 'info').length;
    return { urgent, warn, info, total: activeAlerts.length };
  }, [activeAlerts]);

  function dismissAlert(a: AlertItem) {
    const map = readDismissed();
    map[a.key] = { sig: a.sig, at: Date.now() };
    saveDismissed(map);
    setDismissVersion((v) => v + 1);
  }

  function exportExcel() {
    const rows = metrics.dayInvoices.map((inv) => ({
      رقم_الفاتورة: inv.no,
      التاريخ: inv.date,
      الوقت: inv.time,
      النوع: orderTypeLabel(inv.type),
      الحالة: inv.status === 'cancelled' ? 'ملغاة' : 'مُصدرة',
      التحصيل: invoiceIsFree(inv) ? 'مجاني' : inv.payment_status === 'paid' ? 'مدفوعة' : 'غير مدفوعة',
      الكاشير: inv.cashier,
      العميل: inv.customer_name || '',
      الإجمالي: invoiceIsFree(inv) ? 0 : inv.total,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'الفواتير');
    XLSX.writeFile(wb, `alfaprosys_${reportDay}.xlsx`);
    onNotify('تم تصدير ملف Excel بنجاح', 'ok');
  }

  async function printSummary() {
    try {
      const res = await api.printDocument({
        role: 'reports',
        title: `ملخص الإدارة اليومي — ${reportDay}`,
        subtitle: dayDateLabel,
        meta: [
          { label: 'عدد الفواتير', value: String(metrics.closedCount) },
          { label: 'فواتير مفتوحة', value: String(metrics.openCount) },
          { label: 'التنبيهات النشطة', value: String(activeAlerts.length) },
        ],
        sections: [
          {
            heading: 'ملخص الصندوق والمبيعات',
            lines: [
              `افتتاح الصندوق: ${formatMoney(metrics.openCash, divide100)}`,
              `مبيعات اليوم: ${formatMoney(metrics.totalSales, divide100)}`,
              `المصروفات: ${formatMoney(metrics.dayExpenses, divide100)}`,
              `المشتريات: ${formatMoney(metrics.dayPurchases, divide100)}`,
              `المتوقع بالصندوق: ${formatMoney(metrics.netCash, divide100)}`,
              `${metrics.hasCostData ? 'الربح الفعلي' : 'الربح التقديري'}: ${formatMoney(metrics.profit, divide100)} (${metrics.marginPct}%)`,
            ],
          },
          ...(metrics.topCats.length
            ? [
                {
                  heading: 'أفضل التصنيفات مبيعاً',
                  columns: ['التصنيف', 'الإيراد'],
                  rows: metrics.topCats.map((c) => [c.name, formatMoney(c.rev, divide100)]),
                },
              ]
            : []),
          ...(metrics.lastInvoices.length
            ? [
                {
                  heading: 'آخر الفواتير',
                  columns: ['الرقم', 'النوع', 'الوقت', 'المبلغ'],
                  rows: metrics.lastInvoices.map((i) => [
                    `#${i.print_no || i.no}`,
                    orderTypeLabel(i.type),
                    i.time || '',
                    invoiceIsFree(i) ? 'مجاني' : formatMoney(i.total, divide100),
                  ]),
                },
              ]
            : []),
        ],
        totals: [
          { label: 'إجمالي المبيعات', value: formatMoney(metrics.totalSales, divide100), highlight: true },
          { label: 'الصافي المتوقع بالدرج', value: formatMoney(metrics.netCash, divide100), highlight: true },
        ],
      });
      onOpenPrintPreview(res.job);
      onNotify(res.job.status === 'sent' ? 'تم إرسال الملخص للطابعة بنجاح' : 'تم تجهيز الملخص للطباعة', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّرت طباعة الملخص', 'err');
    }
  }

  async function addExpense() {
    const amt = Number(expAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      onNotify('أدخل مبلغ مصروف صحيح', 'err');
      return;
    }
    try {
      await api.createExpenditure({ category: expCategory, amount: amt, note: expNote.trim() });
      setExpAmount('');
      setExpNote('');
      onRefresh();
      onNotify('تم تسجيل المصروف بنجاح', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تسجيل المصروف', 'err');
    }
  }

  const quickLinks = [
    { key: 'invoices', label: 'المبيعات', icon: '🧾' },
    { key: 'expenditures', label: 'الصادرات', icon: '💸' },
    { key: 'menu', label: 'المنيو والأسعار', icon: '🍔' },
    { key: 'employees', label: 'الموظفون', icon: '👤' },
    { key: 'customers', label: 'العملاء', icon: '👥' },
    { key: 'shift', label: 'الوردية والصندوق', icon: '🔒' },
    { key: 'reports', label: 'التقارير', icon: '📈' },
    { key: 'pos', label: 'شاشة الكاشير', icon: '🖥️' },
    { key: 'shield', label: 'درع المالك', icon: '🛡️' },
  ];

  const maxCatRev = metrics.topCats[0]?.rev || 1;

  return (
    <div className="space-y-5">
      {/* Header matching manager.js */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">📊 لوحة الإدارة</h2>
          <p className="text-xs font-bold text-slate-500 mt-0.5">{dayDateLabel}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('shield')}
            className="h-10 px-4 bg-gradient-to-l from-[#102A43] to-slate-800 hover:brightness-110 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm"
          >
            <Shield className="w-4 h-4 text-amber-300" />
            <span>🛡️ درع المالك</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('pos')}
            className="h-10 px-4 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <Store className="w-4 h-4" />
            <span>نقطة البيع</span>
          </button>
          <button
            type="button"
            onClick={printSummary}
            className="h-10 px-4 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة الملخص</span>
          </button>
          <button
            type="button"
            onClick={exportExcel}
            className="h-10 px-4 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>تصدير Excel</span>
          </button>
        </div>
      </div>

      {/* Main Stats Grid + Alerts Card */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* Alerts Card (matching Alerts.js) */}
        <button
          type="button"
          onClick={() => setAlertsOpen(true)}
          className={`text-right rounded-2xl p-4 border transition-all hover:shadow-md ${
            alertCounts.urgent > 0
              ? 'bg-red-50 border-red-300'
              : alertCounts.warn > 0
                ? 'bg-amber-50 border-amber-300'
                : alertCounts.info > 0
                  ? 'bg-yellow-50 border-yellow-300'
                  : 'bg-emerald-50 border-emerald-200'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-bold text-slate-700">
            <span>🔔 التنبيهات</span>
            <Bell className={`w-4 h-4 ${alertCounts.urgent > 0 ? 'text-red-600' : 'text-slate-500'}`} />
          </div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {alertCounts.total}
          </div>
          <div className="text-[11px] font-bold text-slate-600 mt-1">
            {alertCounts.total > 0
              ? [
                  alertCounts.urgent ? `🔴 ${alertCounts.urgent} عاجل` : '',
                  alertCounts.warn ? `🟠 ${alertCounts.warn} تحذير` : '',
                  alertCounts.info ? `🟡 ${alertCounts.info} متابعة` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')
              : '✓ لا شيء يحتاج تدخلك'}
          </div>
        </button>

        <div className="bg-white border border-sky-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">مبيعات يوم العمل</div>
          <div className="font-display text-2xl font-bold text-[#102A43] tabular-nums mt-1">
            {formatNum(metrics.totalSales, divide100)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">ل.س (محصّل)</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">عدد الفواتير</div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {metrics.closedCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">مطبوعة / معدّلة</div>
        </div>

        <div className="bg-white border border-amber-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">فواتير مفتوحة</div>
          <div className="font-display text-2xl font-bold text-amber-700 tabular-nums mt-1">
            {metrics.openCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">على الطاولات / معلقة</div>
        </div>

        <div className="bg-white border border-red-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">الصادرات</div>
          <div className="font-display text-2xl font-bold text-red-700 tabular-nums mt-1">
            {formatNum(metrics.totalOut, divide100)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">مصروفات + مشتريات</div>
        </div>

        <div className="bg-[#102A43] text-white rounded-2xl p-4 col-span-2 lg:col-span-2">
          <div className="text-xs text-sky-200">صافي الكاش المتوقع بالدرج</div>
          <div className="font-display text-2xl font-bold tabular-nums mt-1">
            {formatMoney(metrics.netCash, divide100)}
          </div>
          <div className="text-[11px] text-slate-300 mt-1 tabular-nums">
            {formatNum(metrics.openCash, divide100)} افتتاح + {formatNum(metrics.totalSales, divide100)} مبيعات −{' '}
            {formatNum(metrics.totalOut, divide100)} صادرات
          </div>
        </div>

        <div className="bg-white border border-emerald-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">{metrics.hasCostData ? 'الربح الفعلي' : 'ربح تقديري'}</div>
          <div className="font-display text-2xl font-bold text-emerald-700 tabular-nums mt-1">
            {formatNum(metrics.profit, divide100)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {metrics.hasCostData
              ? `هامش ${metrics.marginPct}% · تكلفة ${formatNum(Math.round(metrics.soldCost), divide100)}`
              : `~32% تقديري · تغطية ${Math.round(metrics.coverage * 100)}%`}
          </div>
        </div>
      </div>

      {/* Shift Status + Extra counts */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">الوردية</div>
          <div className="text-sm font-bold text-slate-900 mt-1">
            {session.shift_open ? '🟢 مفتوحة' : '🔴 مغلقة'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {session.shift_open ? `بدأت: ${session.shift_opened_at || ''}` : 'لم تُفتح'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">الموظفون</div>
          <div className="font-display text-xl font-bold text-slate-900 mt-1 tabular-nums">{employees.length}</div>
          <div className="text-[11px] text-slate-500">موظف</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">التصنيفات</div>
          <div className="font-display text-xl font-bold text-slate-900 mt-1 tabular-nums">{categories.length}</div>
          <div className="text-[11px] text-slate-500">في المنيو</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">الأصناف</div>
          <div className="font-display text-xl font-bold text-slate-900 mt-1 tabular-nums">{items.length}</div>
          <div className="text-[11px] text-slate-500">صنف نشط</div>
        </div>
      </div>

      {/* Quick Access Grid (including 🛡️ درع المالك) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <h3 className="text-sm font-bold text-slate-900">⚡ وصول سريع</h3>
        <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2.5">
          {quickLinks.map((ql) => (
            <button
              key={ql.key}
              type="button"
              onClick={() => onNavigate(ql.key)}
              className={`h-20 px-2 rounded-xl border transition-colors flex flex-col items-center justify-center gap-1.5 text-xs font-bold ${
                ql.key === 'shield'
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'border-slate-200 bg-slate-50/70 text-slate-800 hover:bg-[#102A43] hover:text-white hover:border-[#102A43]'
              }`}
            >
              <span className="text-xl leading-none">{ql.icon}</span>
              <span className="truncate max-w-full">{ql.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Top 3 Categories & Last 5 Invoices */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">🏷️ أكثر التصنيفات مبيعاً في يوم العمل</h3>
          {metrics.topCats.length === 0 ? (
            <div className="text-xs text-slate-400 py-6 text-center">لا توجد مبيعات مسجّلة اليوم بعد</div>
          ) : (
            <div className="space-y-3">
              {metrics.topCats.map((t, idx) => (
                <div key={t.name} className="space-y-1 text-xs">
                  <div className="flex items-center justify-between font-bold">
                    <span>
                      {idx + 1}. {t.icon} {t.name}
                    </span>
                    <span className="font-mono text-[#102A43] tabular-nums">{formatMoney(t.rev, divide100)}</span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#102A43] rounded-full"
                      style={{ width: `${Math.round((t.rev / maxCatRev) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">🧾 آخر الفواتير</h3>
            <button
              type="button"
              onClick={() => onNavigate('invoices')}
              className="text-xs font-bold text-sky-700 hover:underline flex items-center gap-1"
            >
              <span>عرض الكل</span>
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>
          {metrics.lastInvoices.length === 0 ? (
            <div className="text-xs text-slate-400 py-6 text-center">لا توجد فواتير اليوم بعد</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {metrics.lastInvoices.map((inv) => {
                const acc = invoiceAccounting(inv);
                return (
                  <div key={inv.id} className="py-2.5 flex items-center justify-between text-xs gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                        <span>#{inv.no}</span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px]">
                          {orderTypeLabel(inv.type)}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] ${
                            inv.status === 'cancelled'
                              ? 'bg-red-100 text-red-700'
                              : inv.status === 'open' || inv.status === 'pending'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {inv.status === 'cancelled' ? 'ملغاة' : inv.status === 'open' ? 'مفتوحة' : 'مطبوعة'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">
                        {inv.customer_name || inv.table_no || '—'} · {inv.time}
                      </div>
                    </div>
                    <div className="font-mono font-bold text-[#102A43] tabular-nums whitespace-nowrap">
                      {formatNum(acc.total, divide100)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Quick Expense */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <h3 className="text-sm font-bold text-slate-900">تسجيل مصروف سريع</h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <select
            value={expCategory}
            onChange={(e) => setExpCategory(e.target.value)}
            className="h-10 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
          >
            <option value="تشغيلية">تشغيلية</option>
            <option value="مواد">مشتريات مواد</option>
            <option value="رواتب">سلف ورواتب</option>
            <option value="صيانة">صيانة</option>
          </select>
          <input
            type="number"
            min={1}
            value={expAmount}
            onChange={(e) => setExpAmount(e.target.value)}
            placeholder="المبلغ (ل.س)"
            className="h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
          />
          <input
            type="text"
            value={expNote}
            onChange={(e) => setExpNote(e.target.value)}
            placeholder="بيان المصروف..."
            className="h-10 px-3 border border-slate-300 rounded-xl text-xs"
          />
          <button
            type="button"
            onClick={addExpense}
            className="h-10 bg-[#102A43] hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2"
          >
            <PlusCircle className="w-4 h-4" />
            <span>حفظ المصروف</span>
          </button>
        </div>
      </div>

      {/* Alerts Modal (matching Alerts.js tableHTML) */}
      {alertsOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#102A43] text-white shrink-0">
              <div>
                <h3 className="text-sm font-bold">🔔 جدول التنبيهات</h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  أحداث تتطلب قراراً — مرتبة بالخطورة، وتعود تلقائياً إذا تفاقم الوضع
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAlertsOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto">
              {activeAlerts.length === 0 ? (
                <div className="py-10 text-center text-sm font-bold text-emerald-700">
                  ✓ لا تنبيهات — كل شيء تحت السيطرة
                </div>
              ) : (
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3">المستوى</th>
                      <th className="py-2.5 px-3">التنبيه</th>
                      <th className="py-2.5 px-3">التفصيل</th>
                      <th className="py-2.5 px-3 text-center">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeAlerts.map((a) => (
                      <tr key={a.key}>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border ${
                              a.level === 'urgent'
                                ? 'bg-red-100 text-red-800 border-red-200'
                                : a.level === 'warn'
                                  ? 'bg-amber-100 text-amber-800 border-amber-200'
                                  : 'bg-yellow-50 text-yellow-800 border-yellow-200'
                            }`}
                          >
                            {a.level === 'urgent' ? '🔴 عاجل' : a.level === 'warn' ? '🟠 تحذير' : '🟡 متابعة'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-bold text-slate-900">{a.title}</td>
                        <td className="py-2.5 px-3 text-slate-600">{a.detail}</td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setAlertsOpen(false);
                                onNavigate(a.target);
                              }}
                              className="h-7 px-2.5 rounded-lg bg-[#102A43] text-white text-[11px] font-bold hover:bg-slate-800"
                            >
                              معالجة ↩
                            </button>
                            <button
                              type="button"
                              onClick={() => dismissAlert(a)}
                              className="h-7 px-2.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-[11px] font-bold hover:bg-emerald-100"
                            >
                              تمّت ✓
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
