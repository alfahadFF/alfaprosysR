import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  FileSpreadsheet,
  Printer,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  type CustomerRecord,
  type EmployeeRecord,
  type ExpenditureRecord,
  type InventoryLogEntry,
  type InventoryMaterial,
  type InvoiceRecord,
  type MenuItem,
  type PrintJobRecord,
  type PurchaseRecord,
  type ShiftHistoryEntry,
  businessDay,
  formatMoney,
  formatNum,
  invoiceAccounting,
  invoiceIsFree,
  isWarehouseMaterial,
} from '../shared/domain';
import { api } from '../lib/api';

interface ReportsViewProps {
  invoices: InvoiceRecord[];
  expenditures: ExpenditureRecord[];
  purchases: PurchaseRecord[];
  shiftsHistory: ShiftHistoryEntry[];
  employees: EmployeeRecord[];
  customers: CustomerRecord[];
  menuItems: MenuItem[];
  materials: InventoryMaterial[];
  inventoryLogs: InventoryLogEntry[];
  divide100: boolean;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

type PresetKey = 'today' | 'week' | 'month' | 'year' | 'custom';
type TabKey =
  | 'summary'
  | 'sales'
  | 'expenses'
  | 'items'
  | 'employees'
  | 'customers'
  | 'compare'
  | 'cats'
  | 'purchases'
  | 'consumption'
  | 'warehouse';

type CmpPreset = 'day' | 'sameDay' | 'week' | 'month' | 'custom';

const TAB_LABELS: Record<TabKey, string> = {
  summary: 'الملخص',
  sales: 'المبيعات',
  expenses: 'المصروفات',
  items: 'الأصناف',
  employees: 'الموظفون',
  customers: 'العملاء',
  compare: 'مقارنة الفترات',
  cats: 'التصنيفات',
  purchases: 'المشتريات',
  consumption: 'استهلاك المخزون',
  warehouse: 'المستودع والحركات',
};

const TAB_ORDER: TabKey[] = [
  'summary',
  'sales',
  'expenses',
  'items',
  'cats',
  'employees',
  'customers',
  'compare',
  'purchases',
  'consumption',
  'warehouse',
];

function parseDay(day: string): Date {
  const m = String(day || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
}

function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function fmtArDate(d: string): string {
  if (!d) return '—';
  const dt = parseDay(businessDay(d));
  return dt.toLocaleDateString('ar-EG-u-nu-latn', { year: 'numeric', month: 'short', day: 'numeric' });
}

function invoiceBusinessDay(inv: InvoiceRecord): string {
  const created = String(inv.created_at || '').trim();
  if (created && !/^\d{4}-\d{2}-\d{2}$/.test(created)) return businessDay(created);
  return businessDay(inv.date || created);
}

function isIssuedInvoice(inv: InvoiceRecord): boolean {
  return inv.status === 'printed' || inv.status === 'modified' || inv.status === 'cancelled';
}

function normalizeOrderType(t: InvoiceRecord['type']): 'table' | 'takeaway' | 'delivery' | 'online' {
  if (t === 'dinein') return 'table';
  if (t === 'delivery') return 'delivery';
  if (t === 'online') return 'online';
  return 'takeaway';
}

function normalizeShiftKind(inv: InvoiceRecord): 'cash1' | 'cash2' | 'cash3' | 'unknown' {
  const raw = String(inv.shift_kind || inv.cashier_key || '').toLowerCase();
  if (raw === 'cash1' || raw === 'cash2' || raw === 'cash3') return raw;
  return 'unknown';
}

function paidFactor(inv: InvoiceRecord): number {
  const acc = invoiceAccounting(inv);
  if (acc.cancelled) return 0;
  if (acc.free) return 1;
  if (acc.total <= 0) return 0;
  return Math.min(1, Math.max(0, acc.paidAmount / acc.total));
}

function calcPresetRange(preset: PresetKey, customFrom: string, customTo: string): { from: string; to: string } {
  const today = businessDay();
  const anchor = parseDay(today);
  if (preset === 'today') return { from: today, to: today };
  if (preset === 'week') {
    const day = anchor.getDay();
    const diff = day === 0 ? 6 : day - 1;
    const mon = new Date(anchor);
    mon.setDate(anchor.getDate() - diff);
    const sun = new Date(mon);
    sun.setDate(mon.getDate() + 6);
    return { from: ymd(mon), to: ymd(sun) };
  }
  if (preset === 'month') {
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
    return { from: ymd(first), to: ymd(last) };
  }
  if (preset === 'year') {
    return { from: `${anchor.getFullYear()}-01-01`, to: `${anchor.getFullYear()}-12-31` };
  }
  return { from: customFrom || today, to: customTo || today };
}

interface DayReportRow {
  date: string;
  sales_total: number;
  unpaid_total: number;
  invoices_count: number;
  paid_count: number;
  unpaid_count: number;
  cancelled_count: number;
  by_type: { table: number; takeaway: number; delivery: number; online: number };
  by_payment: { cash: number; card: number; transfer: number; deferred: number; partial: number };
  unpaid_by_payment: { deferred: number };
  by_shift: { cash1: number; cash2: number; cash3: number; unknown: number };
  expenditures: number;
  expense_count: number;
  cashiers: string[];
  shift_count: number;
  fallback_expense: boolean;
}

function buildReportRows(
  from: string,
  to: string,
  invoices: InvoiceRecord[],
  shiftsHistory: ShiftHistoryEntry[],
  expenditures: ExpenditureRecord[],
  sortDir: 'desc' | 'asc'
): DayReportRow[] {
  const byDay: Record<string, DayReportRow> = {};
  const shiftRowsByDay: Record<string, ShiftHistoryEntry[]> = {};
  const shiftKeysByDay: Record<string, Set<string>> = {};

  const inRange = (d: string) => Boolean(d) && (!from || d >= from) && (!to || d <= to);
  const ensure = (d: string): DayReportRow => {
    if (!byDay[d]) {
      byDay[d] = {
        date: d,
        sales_total: 0,
        unpaid_total: 0,
        invoices_count: 0,
        paid_count: 0,
        unpaid_count: 0,
        cancelled_count: 0,
        by_type: { table: 0, takeaway: 0, delivery: 0, online: 0 },
        by_payment: { cash: 0, card: 0, transfer: 0, deferred: 0, partial: 0 },
        unpaid_by_payment: { deferred: 0 },
        by_shift: { cash1: 0, cash2: 0, cash3: 0, unknown: 0 },
        expenditures: 0,
        expense_count: 0,
        cashiers: [],
        shift_count: 0,
        fallback_expense: false,
      };
    }
    return byDay[d];
  };

  // Index shifts (do NOT add shift sales on top of invoice sales!)
  for (const sh of shiftsHistory) {
    const d = businessDay(sh.date || sh.created_at || '');
    if (!inRange(d)) continue;
    const row = ensure(d);
    if (!shiftKeysByDay[d]) shiftKeysByDay[d] = new Set();
    const key = String(sh.shift_key || sh.id || `${sh.cashier_key || sh.cashier}:${d}`);
    if (shiftKeysByDay[d].has(key)) continue;
    shiftKeysByDay[d].add(key);
    row.shift_count += 1;
    (shiftRowsByDay[d] ||= []).push(sh);
    if (sh.cashier && !row.cashiers.includes(sh.cashier)) row.cashiers.push(sh.cashier);
  }

  // Primary source: issued invoices
  for (const inv of invoices) {
    const d = invoiceBusinessDay(inv);
    if (!inRange(d) || !isIssuedInvoice(inv)) continue;
    const row = ensure(d);
    const acc = invoiceAccounting(inv);
    row.invoices_count += 1;
    if (inv.cashier && !row.cashiers.includes(inv.cashier)) row.cashiers.push(inv.cashier);
    if (acc.cancelled) {
      row.cancelled_count += 1;
      continue;
    }
    const recognized = acc.paidAmount;
    const unpaid = acc.unpaidAmount;
    row.sales_total += recognized;
    row.unpaid_total += unpaid;
    if (recognized > 0) row.paid_count += 1;
    if (unpaid > 0) row.unpaid_count += 1;

    const tp = normalizeOrderType(inv.type);
    row.by_type[tp] += recognized;
    const sk = normalizeShiftKind(inv);
    row.by_shift[sk] += recognized;

    const payKey =
      inv.pay_type === 'card'
        ? 'card'
        : inv.pay_type === 'transfer'
          ? 'transfer'
          : inv.pay_type === 'deferred'
            ? 'deferred'
            : inv.pay_type === 'partial'
              ? 'partial'
              : 'cash';
    row.by_payment[payKey] += recognized;
    if (payKey === 'deferred' && unpaid > 0) {
      row.unpaid_by_payment.deferred += unpaid;
    }
  }

  // Safe fallback for historical days with closed shift record but no invoice rows
  for (const d of Object.keys(byDay)) {
    const row = byDay[d];
    const shs = shiftRowsByDay[d] || [];
    if (row.invoices_count > 0 || shs.length === 0) continue;
    for (const sh of shs) {
      const sales = Number(sh.sales_total) || 0;
      const rawKind = String(sh.shift_kind || sh.cashier_key || '').toLowerCase();
      const kind: 'cash1' | 'cash2' | 'cash3' | 'unknown' =
        rawKind === 'cash1' || rawKind === 'cash2' || rawKind === 'cash3' ? rawKind : 'unknown';
      row.by_shift[kind] += sales;
      row.sales_total += sales;
      row.invoices_count += Number(sh.invoices_count) || 0;
      row.cancelled_count += Number(sh.cancelled_count) || 0;
      if (sales > 0) row.paid_count += Number(sh.invoices_count) || 0;
      if (sh.by_type) {
        row.by_type.table += Number(sh.by_type.table) || 0;
        row.by_type.takeaway += Number(sh.by_type.takeaway) || 0;
        row.by_type.delivery += Number(sh.by_type.delivery) || 0;
        row.by_type.online += Number(sh.by_type.online) || 0;
      }
      if (sh.by_payment) {
        row.by_payment.cash += Number(sh.by_payment.cash) || 0;
        row.by_payment.deferred += Number(sh.by_payment.deferred) || 0;
        row.by_payment.partial += Number(sh.by_payment.partial) || 0;
      }
    }
  }

  // Expenditures from expenditures table (once only)
  const directExpDays = new Set<string>();
  for (const ex of expenditures) {
    const d = businessDay(ex.date || ex.created_at || '');
    if (!inRange(d)) continue;
    const row = ensure(d);
    directExpDays.add(d);
    row.expenditures += Number(ex.amount) || 0;
    row.expense_count += 1;
  }

  // Fallback legacy shift expenditures only if no direct expenditure rows exist for that day
  for (const d of Object.keys(byDay)) {
    if (directExpDays.has(d)) continue;
    const shs = shiftRowsByDay[d] || [];
    const fallback = shs.reduce((s, sh) => s + (Number(sh.expenditures) || 0), 0);
    if (fallback > 0) {
      byDay[d].expenditures = fallback;
      byDay[d].fallback_expense = true;
    }
  }

  return Object.keys(byDay)
    .sort((a, b) => (sortDir === 'desc' ? b.localeCompare(a) : a.localeCompare(b)))
    .map((d) => byDay[d]);
}

function DailyLineChart({
  data,
  from,
  to,
  divide100,
}: {
  data: DayReportRow[];
  from: string;
  to: string;
  divide100: boolean;
}) {
  const byDay: Record<string, number> = {};
  for (const r of data) byDay[r.date] = (byDay[r.date] || 0) + r.sales_total;

  const days: string[] = [];
  if (from && to && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
    const cursor = parseDay(from);
    const end = parseDay(to);
    while (cursor <= end && days.length < 370) {
      days.push(ymd(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
  } else {
    days.push(...Object.keys(byDay).sort());
  }

  if (!days.length) {
    return <div className="py-8 text-center text-xs text-slate-400">لا توجد بيانات مبيعات في هذه الفترة</div>;
  }

  const W = 620;
  const H = 170;
  const PAD = 44;
  const vals = days.map((d) => byDay[d] || 0);
  const maxV = Math.max(...vals, 1);
  const stepX = (W - PAD * 2) / Math.max(days.length - 1, 1);
  const xy = (v: number, i: number): [number, number] => [
    PAD + i * stepX,
    H - PAD - (v / maxV) * (H - PAD * 2),
  ];
  const pts = vals.map((v, i) => xy(v, i).join(',')).join(' ');
  const area = `${PAD},${H - PAD} ${pts} ${PAD + stepX * Math.max(days.length - 1, 0)},${H - PAD}`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-44">
      {[0, 0.5, 1].map((t) => {
        const y = H - PAD - t * (H - PAD * 2);
        return (
          <g key={t}>
            <line x1={PAD} y1={y} x2={W - PAD} y2={y} stroke="#e2e8f0" strokeDasharray="3" />
            <text x={PAD - 6} y={y + 3} textAnchor="end" fontSize="9" fill="#94a3b8">
              {formatNum(Math.round((maxV * t) / 1000), divide100)}k
            </text>
          </g>
        );
      })}
      <polygon points={area} fill="#102A43" fillOpacity="0.08" />
      <polyline points={pts} fill="none" stroke="#102A43" strokeWidth="2.5" strokeLinejoin="round" />
      {vals.map((v, i) => {
        const [x, y] = xy(v, i);
        const showLabel = days.length <= 12 || i % Math.ceil(days.length / 8) === 0 || i === days.length - 1;
        return (
          <g key={days[i]}>
            <circle cx={x} cy={y} r={3.5} fill="#102A43" stroke="#fff" strokeWidth={1.5}>
              <title>
                {fmtArDate(days[i])}: {formatMoney(v, divide100)}
              </title>
            </circle>
            {showLabel && (
              <text x={x} y={H - 12} textAnchor="middle" fontSize="9" fill="#64748b">
                {days[i].slice(5)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function DonutChart({
  segments,
  totalLabel,
}: {
  segments: Array<{ val: number; color: string; label: string }>;
  totalLabel: string;
}) {
  const total = segments.reduce((s, x) => s + x.val, 0) || 1;
  const R = 48;
  const CX = 60;
  const CY = 60;
  let offset = -Math.PI / 2;

  return (
    <div className="relative w-32 h-32 mx-auto">
      <svg viewBox="0 0 120 120" className="w-full h-full">
        <circle cx={CX} cy={CY} r={R} fill="none" stroke="#f1f5f9" strokeWidth={16} />
        {segments.map((seg) => {
          const frac = seg.val / total;
          if (frac < 0.005) return null;
          const angle = Math.min(frac * 2 * Math.PI, 2 * Math.PI - 0.001);
          const x1 = CX + R * Math.cos(offset);
          const y1 = CY + R * Math.sin(offset);
          offset += angle;
          const x2 = CX + R * Math.cos(offset);
          const y2 = CY + R * Math.sin(offset);
          const large = angle > Math.PI ? 1 : 0;
          return (
            <path
              key={seg.label}
              d={`M${x1.toFixed(2)},${y1.toFixed(2)} A${R},${R} 0 ${large},1 ${x2.toFixed(2)},${y2.toFixed(2)}`}
              fill="none"
              stroke={seg.color}
              strokeWidth={16}
            >
              <title>{seg.label}</title>
            </path>
          );
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
        <span className="font-mono text-[11px] font-bold text-[#102A43]">{totalLabel}</span>
        <span className="text-[9px] text-slate-400">الإجمالي</span>
      </div>
    </div>
  );
}

export function ReportsView({
  invoices,
  expenditures,
  purchases,
  shiftsHistory,
  employees,
  customers,
  menuItems,
  materials,
  inventoryLogs,
  divide100,
  onOpenPrintPreview,
  onNotify,
}: ReportsViewProps) {
  const today = businessDay();
  const [preset, setPreset] = useState<PresetKey>('today');
  const [customFrom, setCustomFrom] = useState(today);
  const [customTo, setCustomTo] = useState(today);
  const [activeTab, setActiveTab] = useState<TabKey>('summary');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [expandedCat, setExpandedCat] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);

  // Compare periods state
  const [cmpPreset, setCmpPreset] = useState<CmpPreset>('day');
  const [cmpAFrom, setCmpAFrom] = useState(today);
  const [cmpATo, setCmpATo] = useState(today);
  const [cmpBFrom, setCmpBFrom] = useState(today);
  const [cmpBTo, setCmpBTo] = useState(today);

  const range = useMemo(
    () => calcPresetRange(preset, customFrom, customTo),
    [preset, customFrom, customTo]
  );

  const inRange = (rawDate: string) => {
    const d = businessDay(rawDate);
    return Boolean(d) && (!range.from || d >= range.from) && (!range.to || d <= range.to);
  };

  const rows = useMemo(
    () => buildReportRows(range.from, range.to, invoices, shiftsHistory, expenditures, sortDir),
    [range.from, range.to, invoices, shiftsHistory, expenditures, sortDir]
  );

  const rangeInvoices = useMemo(
    () => invoices.filter((inv) => inRange(invoiceBusinessDay(inv))),
    [invoices, range.from, range.to]
  );

  const rangeExpenses = useMemo(
    () => expenditures.filter((ex) => inRange(ex.date || ex.created_at || '')),
    [expenditures, range.from, range.to]
  );

  const rangePurchases = useMemo(
    () => purchases.filter((p) => inRange(p.date || p.created_at || '')),
    [purchases, range.from, range.to]
  );

  const summary = useMemo(() => {
    const totalSales = rows.reduce((s, r) => s + r.sales_total, 0);
    const totalExp = rows.reduce((s, r) => s + r.expenditures, 0);
    const totalUnpaid = rows.reduce((s, r) => s + r.unpaid_total, 0);
    const unpaidDeferred = rows.reduce((s, r) => s + r.unpaid_by_payment.deferred, 0);
    const invCount = rows.reduce((s, r) => s + r.invoices_count, 0);
    const paidCount = rows.reduce((s, r) => s + r.paid_count, 0);
    const unpaidCount = rows.reduce((s, r) => s + r.unpaid_count, 0);
    const cancelled = rows.reduce((s, r) => s + r.cancelled_count, 0);
    const shiftCount = rows.reduce((s, r) => s + r.shift_count, 0);
    const byType = {
      table: rows.reduce((s, r) => s + r.by_type.table, 0),
      takeaway: rows.reduce((s, r) => s + r.by_type.takeaway, 0),
      delivery: rows.reduce((s, r) => s + r.by_type.delivery, 0),
      online: rows.reduce((s, r) => s + r.by_type.online, 0),
    };
    const byPay = {
      cash: rows.reduce((s, r) => s + r.by_payment.cash, 0),
      deferred: rows.reduce((s, r) => s + r.by_payment.deferred, 0),
      partial: rows.reduce((s, r) => s + r.by_payment.partial, 0),
      card: rows.reduce((s, r) => s + r.by_payment.card, 0),
      transfer: rows.reduce((s, r) => s + r.by_payment.transfer, 0),
    };
    const byShift = {
      cash1: rows.reduce((s, r) => s + r.by_shift.cash1, 0),
      cash2: rows.reduce((s, r) => s + r.by_shift.cash2, 0),
      cash3: rows.reduce((s, r) => s + r.by_shift.cash3, 0),
      unknown: rows.reduce((s, r) => s + r.by_shift.unknown, 0),
    };
    const netProfit = totalSales - totalExp;
    const avgInv = paidCount > 0 ? Math.round(totalSales / paidCount) : 0;
    return {
      totalSales,
      totalExp,
      totalUnpaid,
      unpaidDeferred,
      netProfit,
      invCount,
      paidCount,
      unpaidCount,
      cancelled,
      shiftCount,
      avgInv,
      byType,
      byPay,
      byShift,
    };
  }, [rows]);

  // 30-day curve (independent of filter preset, matching reports.js)
  const curve30 = useMemo(() => {
    const end = parseDay(today);
    const start = new Date(end);
    start.setDate(end.getDate() - 29);
    const startKey = ymd(start);
    const r30 = buildReportRows(startKey, today, invoices, shiftsHistory, expenditures, 'asc');
    const byDay: Record<string, number> = {};
    for (const r of r30) byDay[r.date] = r.sales_total;
    const days: string[] = [];
    const vals: number[] = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(end);
      d.setDate(end.getDate() - i);
      const k = ymd(d);
      days.push(k);
      vals.push(byDay[k] || 0);
    }
    const total = vals.reduce((a, b) => a + b, 0);
    const avg = Math.round(total / 30);
    const best = Math.max(...vals, 0);
    const bestIdx = vals.indexOf(best);
    const first15 = vals.slice(0, 15).reduce((a, b) => a + b, 0);
    const last15 = vals.slice(15).reduce((a, b) => a + b, 0);
    const trend = last15 > first15 * 1.05 ? 'صاعد' : last15 < first15 * 0.95 ? 'متراجع' : 'مستقر';
    return { days, vals, total, avg, best, bestDay: days[bestIdx] || today, trend, startKey };
  }, [today, invoices, shiftsHistory, expenditures]);

  // Items & Categories breakdown using accurate paidFactor
  const breakdown = useMemo(() => {
    const nameMap: Record<string, { name: string; cat: string }> = {};
    for (const it of menuItems) nameMap[it.id] = { name: it.name, cat: it.category_name || 'أخرى' };

    const itemsMap: Record<string, { id: string; name: string; category: string; orders: number; qty: number; revenue: number }> = {};
    const catsMap: Record<string, { name: string; orders: number; qty: number; revenue: number; items: Record<string, { name: string; orders: number; qty: number; revenue: number }> }> = {};

    for (const inv of rangeInvoices) {
      if (!isIssuedInvoice(inv)) continue;
      const free = invoiceIsFree(inv);
      const factor = paidFactor(inv);
      if (factor <= 0) continue;
      const seenCats = new Set<string>();
      const seenItems = new Set<string>();

      for (const li of inv.items || []) {
        if (li.is_service) continue;
        const id = String(li.item_id || li.id || li.name);
        const ref = nameMap[id];
        const name = String(li.name || ref?.name || id).trim();
        const cat = String(li.category_name || ref?.cat || 'أخرى').trim() || 'أخرى';
        const qty = Number(li.qty) || 1;
        const rev = free ? 0 : (Number(li.total) || (Number(li.price) || 0) * qty) * factor;

        if (!itemsMap[id]) itemsMap[id] = { id, name, category: cat, orders: 0, qty: 0, revenue: 0 };
        itemsMap[id].qty += qty;
        itemsMap[id].revenue += rev;
        seenItems.add(id);

        if (!catsMap[cat]) catsMap[cat] = { name: cat, orders: 0, qty: 0, revenue: 0, items: {} };
        catsMap[cat].qty += qty;
        catsMap[cat].revenue += rev;
        if (!catsMap[cat].items[id]) catsMap[cat].items[id] = { name, orders: 0, qty: 0, revenue: 0 };
        catsMap[cat].items[id].qty += qty;
        catsMap[cat].items[id].revenue += rev;
        seenCats.add(cat);
      }

      for (const id of seenItems) itemsMap[id].orders += 1;
      for (const cat of seenCats) {
        catsMap[cat].orders += 1;
        for (const id of seenItems) {
          if (catsMap[cat].items[id]) catsMap[cat].items[id].orders += 1;
        }
      }
    }

    const itemsList = Object.values(itemsMap).sort((a, b) => b.qty - a.qty || b.revenue - a.revenue);
    const catsList = Object.values(catsMap)
      .map((c) => ({
        ...c,
        itemsList: Object.values(c.items).sort((a, b) => b.revenue - a.revenue || b.qty - a.qty),
      }))
      .sort((a, b) => b.revenue - a.revenue);
    return { itemsList, catsList };
  }, [rangeInvoices, menuItems]);

  // Expenses breakdown by category
  const expensesByType = useMemo(() => {
    const map: Record<string, number> = {};
    for (const ex of rangeExpenses) {
      const k = ex.category || 'أخرى';
      map[k] = (map[k] || 0) + (Number(ex.amount) || 0);
    }
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }, [rangeExpenses]);

  // Employee performance (accurate per-invoice cashier attribution)
  const employeeStats = useMemo(() => {
    const byCashier: Record<string, { sales: number; invoices: number; shifts: number }> = {};
    for (const inv of rangeInvoices) {
      if (inv.status === 'cancelled') continue;
      const name = String(inv.cashier || '').trim();
      if (!name) continue;
      if (!byCashier[name]) byCashier[name] = { sales: 0, invoices: 0, shifts: 0 };
      byCashier[name].sales += invoiceAccounting(inv).paidAmount;
      byCashier[name].invoices += 1;
    }
    for (const sh of shiftsHistory) {
      if (!inRange(sh.date || sh.created_at || '')) continue;
      const name = String(sh.cashier || '').trim();
      if (!name) continue;
      if (!byCashier[name]) byCashier[name] = { sales: 0, invoices: 0, shifts: 0 };
      byCashier[name].shifts += 1;
    }

    return employees.map((emp) => {
      const logsInRange = (emp.logs || []).filter((l) => inRange(l.date || ''));
      const paid = logsInRange.filter((l) => l.type === 'salary').reduce((s, l) => s + l.amount, 0);
      const bonus = logsInRange.filter((l) => l.type === 'bonus').reduce((s, l) => s + l.amount, 0);
      const advance = logsInRange.filter((l) => l.type === 'advance').reduce((s, l) => s + l.amount, 0);
      const deduction = logsInRange.filter((l) => l.type === 'deduction').reduce((s, l) => s + l.amount, 0);
      const cs = byCashier[emp.name.trim()] || { sales: 0, invoices: 0, shifts: 0 };
      return { emp, paid, bonus, advance, deduction, ...cs };
    });
  }, [employees, rangeInvoices, shiftsHistory, range.from, range.to]);

  // Customer stats
  const customerStats = useMemo(() => {
    const map: Record<string, { count: number; total: number; deferred: number }> = {};
    for (const inv of rangeInvoices) {
      if (!inv.customer_id || inv.status === 'cancelled') continue;
      if (!map[inv.customer_id]) map[inv.customer_id] = { count: 0, total: 0, deferred: 0 };
      const acc = invoiceAccounting(inv);
      map[inv.customer_id].count += 1;
      map[inv.customer_id].total += acc.total;
      if (!acc.free && inv.pay_type === 'deferred') {
        map[inv.customer_id].deferred += acc.unpaidAmount;
      }
    }
    const list = customers.map((c) => ({
      c,
      st: map[c.id] || { count: 0, total: 0, deferred: 0 },
    }));
    const activeCount = Object.keys(map).length;
    const top = [...list].filter((x) => x.st.total > 0).sort((a, b) => b.st.total - a.st.total)[0] || null;
    return { list, activeCount, top };
  }, [customers, rangeInvoices]);

  // Compare periods computation
  const compareData = useMemo(() => {
    const anchor = parseDay(today);
    let rA = { from: today, to: today };
    let rB = { from: today, to: today };
    if (cmpPreset === 'day') {
      const prev = new Date(anchor);
      prev.setDate(anchor.getDate() - 1);
      rB = { from: ymd(prev), to: ymd(prev) };
    } else if (cmpPreset === 'sameDay') {
      const prev = new Date(anchor);
      prev.setDate(anchor.getDate() - 7);
      rB = { from: ymd(prev), to: ymd(prev) };
    } else if (cmpPreset === 'week') {
      const day = anchor.getDay();
      const diff = day === 0 ? 6 : day - 1;
      const mon = new Date(anchor);
      mon.setDate(anchor.getDate() - diff);
      const sun = new Date(mon);
      sun.setDate(mon.getDate() + 6);
      const pMon = new Date(mon);
      pMon.setDate(pMon.getDate() - 7);
      const pSun = new Date(sun);
      pSun.setDate(pSun.getDate() - 7);
      rA = { from: ymd(mon), to: ymd(sun) };
      rB = { from: ymd(pMon), to: ymd(pSun) };
    } else if (cmpPreset === 'month') {
      rA = { from: ymd(new Date(anchor.getFullYear(), anchor.getMonth(), 1)), to: ymd(new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)) };
      rB = { from: ymd(new Date(anchor.getFullYear(), anchor.getMonth() - 1, 1)), to: ymd(new Date(anchor.getFullYear(), anchor.getMonth(), 0)) };
    } else {
      rA = { from: cmpAFrom, to: cmpATo };
      rB = { from: cmpBFrom, to: cmpBTo };
    }

    const computePeriod = (r: { from: string; to: string }) => {
      const dayRows = buildReportRows(r.from, r.to, invoices, shiftsHistory, expenditures, 'desc');
      const sales = dayRows.reduce((s, x) => s + x.sales_total, 0);
      const count = dayRows.reduce((s, x) => s + x.invoices_count, 0);
      const paidCnt = dayRows.reduce((s, x) => s + x.paid_count, 0);
      const exps = dayRows.reduce((s, x) => s + x.expenditures, 0);
      const cash = dayRows.reduce((s, x) => s + x.by_payment.cash, 0);
      const deferred = dayRows.reduce((s, x) => s + x.unpaid_by_payment.deferred, 0);
      const table = dayRows.reduce((s, x) => s + x.by_type.table, 0);
      const takeaway = dayRows.reduce((s, x) => s + x.by_type.takeaway, 0);
      const delivery = dayRows.reduce((s, x) => s + x.by_type.delivery, 0);
      const agg: Record<string, { name: string; qty: number; rev: number }> = {};
      for (const inv of invoices) {
        const d = invoiceBusinessDay(inv);
        if (d < r.from || d > r.to || inv.status === 'cancelled') continue;
        const f = paidFactor(inv);
        const free = invoiceIsFree(inv);
        for (const li of inv.items || []) {
          if (li.is_service) continue;
          const k = li.name;
          if (!agg[k]) agg[k] = { name: li.name, qty: 0, rev: 0 };
          agg[k].qty += Number(li.qty) || 1;
          agg[k].rev += free ? 0 : (Number(li.total) || (Number(li.price) || 0) * (Number(li.qty) || 1)) * f;
        }
      }
      const topItems = Object.values(agg).sort((a, b) => b.qty - a.qty).slice(0, 5);
      return {
        range: r,
        sales,
        count,
        avg: paidCnt > 0 ? Math.round(sales / paidCnt) : 0,
        exps,
        net: sales - exps,
        cash,
        deferred,
        table,
        takeaway,
        delivery,
        topItems,
      };
    };

    return { A: computePeriod(rA), B: computePeriod(rB) };
  }, [cmpPreset, cmpAFrom, cmpATo, cmpBFrom, cmpBTo, today, invoices, shiftsHistory, expenditures]);

  // Inventory consumption (restaurant materials only)
  const consumptionRows = useMemo(() => {
    const restMats = materials.filter((m) => !isWarehouseMaterial(m) && m.trackable !== false);
    const out: Array<{ day: string; name: string; unit: string; inQty: number; autoOut: number; manualOut: number; stocktake: number | null; state: string }> = [];
    for (const m of restMats) {
      const mLogs = [...(m.log || []), ...inventoryLogs.filter((l) => l.material_id === m.id)];
      const seen = new Set<string>();
      const byDay: Record<string, InventoryLogEntry[]> = {};
      for (const l of mLogs) {
        if (seen.has(l.id)) continue;
        seen.add(l.id);
        const d = businessDay(l.date || l.created_at || '');
        if (!inRange(d)) continue;
        (byDay[d] ||= []).push(l);
      }
      for (const d of Object.keys(byDay)) {
        const list = byDay[d];
        const inQty = list.filter((l) => l.type === 'in' || l.type === 'transfer').reduce((s, l) => s + Math.abs(Number(l.qty) || 0), 0);
        const autoOut = list.filter((l) => l.auto && l.type === 'out').reduce((s, l) => s + Math.abs(Number(l.qty) || 0), 0);
        const manualOut = list.filter((l) => !l.auto && (l.type === 'out' || l.type === 'waste')).reduce((s, l) => s + Math.abs(Number(l.qty) || 0), 0);
        const st = list.find((l) => l.type === 'stocktake');
        out.push({
          day: d,
          name: m.name,
          unit: m.unit,
          inQty,
          autoOut,
          manualOut,
          stocktake: st ? Number(st.qty) : null,
          state: st ? 'مكتمل (جرد مثبت)' : autoOut > 0 ? 'استهلاك تلقائي' : 'حركة يدوية',
        });
      }
    }
    return out.sort((a, b) => (sortDir === 'desc' ? b.day.localeCompare(a.day) : a.day.localeCompare(b.day)));
  }, [materials, inventoryLogs, range.from, range.to, sortDir]);

  // Warehouse balances & movements
  const warehouseReport = useMemo(() => {
    const whMats = materials.filter((m) => isWarehouseMaterial(m));
    const whIds = new Set(whMats.map((m) => m.id));
    const whMap: Record<string, InventoryMaterial> = {};
    for (const m of whMats) whMap[m.id] = m;
    const logs = inventoryLogs
      .filter((l) => l.material_id && whIds.has(l.material_id) && inRange(l.date || l.created_at || ''))
      .sort((a, b) => (sortDir === 'desc' ? (b.date || '').localeCompare(a.date || '') : (a.date || '').localeCompare(b.date || '')));
    const qtyIn = logs.filter((l) => l.type === 'in').reduce((s, l) => s + Math.abs(Number(l.qty) || 0), 0);
    const qtyOut = logs.filter((l) => l.type === 'out' || l.type === 'transfer').reduce((s, l) => s + Math.abs(Number(l.qty) || 0), 0);
    return { whMats, whMap, logs, qtyIn, qtyOut };
  }, [materials, inventoryLogs, range.from, range.to, sortDir]);

  function exportExcel() {
    const wb = XLSX.utils.book_new();
    const wsData: Array<Array<string | number>> = [
      [`تقرير ${TAB_LABELS[activeTab]} — ${range.from} إلى ${range.to}`],
      [],
    ];
    if (activeTab === 'sales' || activeTab === 'summary') {
      wsData.push(['التاريخ', 'المبيعات المحصلة', 'عدد الفواتير', 'غير محصلة', 'ملغاة', 'المصروفات', 'الصافي']);
      for (const r of rows) {
        wsData.push([r.date, r.sales_total, r.invoices_count, r.unpaid_total, r.cancelled_count, r.expenditures, r.sales_total - r.expenditures]);
      }
    } else if (activeTab === 'expenses') {
      wsData.push(['التاريخ', 'التصنيف', 'الوصف', 'المبلغ']);
      for (const e of rangeExpenses) wsData.push([e.date, e.category, e.note || '', e.amount]);
    } else if (activeTab === 'items') {
      wsData.push(['الصنف', 'التصنيف', 'الطلبات', 'الكمية', 'الإيراد']);
      for (const i of breakdown.itemsList) wsData.push([i.name, i.category, i.orders, i.qty, Math.round(i.revenue)]);
    } else if (activeTab === 'cats') {
      wsData.push(['التصنيف', 'الطلبات', 'الكمية', 'الإيراد']);
      for (const c of breakdown.catsList) wsData.push([c.name, c.orders, c.qty, Math.round(c.revenue)]);
    } else if (activeTab === 'purchases') {
      wsData.push(['التاريخ', 'المادة', 'الكمية', 'الوحدة', 'كلفة الوحدة', 'الإجمالي', 'المورد']);
      for (const p of rangePurchases) wsData.push([p.date, p.material_name, p.qty, p.unit, p.unit_cost, p.total, p.supplier_name]);
    } else {
      wsData.push(['البيان', 'القيمة']);
      wsData.push(['إجمالي المبيعات', summary.totalSales]);
      wsData.push(['إجمالي المصروفات', summary.totalExp]);
      wsData.push(['الصافي', summary.netProfit]);
      wsData.push(['غير محصل', summary.totalUnpaid]);
    }
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    XLSX.utils.book_append_sheet(wb, ws, 'التقرير');
    XLSX.writeFile(wb, `report-${activeTab}-${range.from}_${range.to}.xlsx`);
    onNotify('تم تصدير ملف Excel بنجاح', 'ok');
  }

  function exportCsv() {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      ['التاريخ', 'المبيعات المحصلة', 'عدد الفواتير', 'غير محصل', 'ملغاة', 'المصروفات', 'الصافي'].map(esc).join(','),
      ...rows.map((r) => [r.date, r.sales_total, r.invoices_count, r.unpaid_total, r.cancelled_count, r.expenditures, r.sales_total - r.expenditures].map(esc).join(',')),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `report-${activeTab}-${range.from}_${range.to}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify('تم تصدير ملف CSV بنجاح', 'ok');
  }

  async function printZReport() {
    setPrinting(true);
    try {
      const res = await api.printZReport(null);
      onOpenPrintPreview(res.job);
      onNotify(res.job.status === 'sent' ? 'تم إرسال تقرير Z للطابعة الحرارية' : 'تم تجهيز تقرير Z للمعاينة', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر طباعة التقرير', 'err');
    } finally {
      setPrinting(false);
    }
  }

  async function printActiveReport() {
    setPrinting(true);
    try {
      const rangeLabel =
        range.from === range.to ? `يوم العمل ${range.from}` : `من ${range.from} إلى ${range.to}`;
      const sections: Array<{ heading?: string; columns?: string[]; rows?: string[][]; lines?: string[] }> = [];
      let totals: Array<{ label: string; value: string; highlight?: boolean }> = [
        { label: 'إجمالي المبيعات المحصلة', value: formatMoney(summary.totalSales, divide100), highlight: true },
        { label: 'إجمالي المصروفات', value: formatMoney(summary.totalExp, divide100) },
        { label: 'الصافي', value: formatMoney(summary.netProfit, divide100), highlight: true },
      ];

      if (activeTab === 'summary' || activeTab === 'sales') {
        sections.push({
          heading: 'تفاصيل الأيام',
          columns: ['التاريخ', 'المبيعات', 'الفواتير', 'المصروفات', 'الصافي'],
          rows: rows.slice(0, 120).map((r) => [
            r.date,
            formatNum(r.sales_total, divide100),
            String(r.invoices_count),
            formatNum(r.expenditures, divide100),
            formatNum(r.sales_total - r.expenditures, divide100),
          ]),
        });
        sections.push({
          heading: 'حسب طريقة الدفع',
          lines: [
            `نقدي: ${formatMoney(summary.byPay.cash, divide100)}`,
            `بطاقة: ${formatMoney(summary.byPay.card, divide100)}`,
            `حوالة: ${formatMoney(summary.byPay.transfer, divide100)}`,
            `آجل (محصل): ${formatMoney(summary.byPay.deferred, divide100)}`,
            `جزئي: ${formatMoney(summary.byPay.partial, divide100)}`,
            `غير محصل: ${formatMoney(summary.totalUnpaid, divide100)}`,
          ],
        });
        sections.push({
          heading: 'حسب نوع الطلب',
          lines: [
            `طاولة: ${formatMoney(summary.byType.table, divide100)}`,
            `سفري: ${formatMoney(summary.byType.takeaway, divide100)}`,
            `توصيل: ${formatMoney(summary.byType.delivery, divide100)}`,
            `أونلاين: ${formatMoney(summary.byType.online, divide100)}`,
          ],
        });
      } else if (activeTab === 'expenses') {
        sections.push({
          heading: 'ملخص حسب التصنيف',
          columns: ['التصنيف', 'المبلغ'],
          rows: expensesByType.map(([cat, amt]) => [cat, formatMoney(amt, divide100)]),
        });
        sections.push({
          heading: 'سجل المصروفات',
          columns: ['التاريخ', 'التصنيف', 'الوصف', 'المبلغ'],
          rows: rangeExpenses.slice(0, 150).map((e) => [
            e.date,
            e.category,
            e.note || '—',
            formatNum(e.amount, divide100),
          ]),
        });
        totals = [{ label: 'إجمالي المصروفات', value: formatMoney(summary.totalExp, divide100), highlight: true }];
      } else if (activeTab === 'items') {
        sections.push({
          heading: 'الأصناف المباعة',
          columns: ['الصنف', 'الطلبات', 'الكمية', 'الإيراد'],
          rows: breakdown.itemsList.slice(0, 180).map((i) => [
            i.name,
            String(i.orders),
            String(i.qty),
            formatNum(i.revenue, divide100),
          ]),
        });
      } else if (activeTab === 'cats') {
        sections.push({
          heading: 'التصنيفات المباعة',
          columns: ['التصنيف', 'الطلبات', 'الكمية', 'الإيراد'],
          rows: breakdown.catsList.map((c) => [c.name, String(c.orders), String(c.qty), formatNum(c.revenue, divide100)]),
        });
      } else if (activeTab === 'employees') {
        sections.push({
          heading: 'أداء ومالية الموظفين',
          columns: ['الموظف', 'المبيعات', 'رواتب', 'سلف/خصم'],
          rows: employeeStats.map((x) => [
            x.emp.name,
            formatNum(x.sales, divide100),
            formatNum(x.paid + x.bonus, divide100),
            formatNum(x.advance + x.deduction, divide100),
          ]),
        });
      } else if (activeTab === 'customers') {
        sections.push({
          heading: 'تقرير العملاء',
          columns: ['العميل', 'الفواتير', 'الإجمالي', 'آجل'],
          rows: customerStats.list.slice(0, 150).map((x) => [
            x.c.name,
            String(x.st.count),
            formatNum(x.st.total, divide100),
            formatNum(x.st.deferred, divide100),
          ]),
        });
        totals = [
          { label: 'العملاء النشطون', value: String(customerStats.activeCount) },
          { label: 'الأعلى إنفاقاً', value: customerStats.top ? customerStats.top.c.name : '—' },
        ];
      } else if (activeTab === 'compare') {
        sections.push({
          heading: 'مقارنة الفترتين (أ مقابل ب)',
          columns: ['البند', 'الفترة أ', 'الفترة ب'],
          rows: [
            ['المبيعات', formatMoney(compareData.A.sales, divide100), formatMoney(compareData.B.sales, divide100)],
            ['المصروفات', formatMoney(compareData.A.exps, divide100), formatMoney(compareData.B.exps, divide100)],
            ['الصافي', formatMoney(compareData.A.net, divide100), formatMoney(compareData.B.net, divide100)],
            ['عدد الفواتير', String(compareData.A.count), String(compareData.B.count)],
            ['نقدي', formatMoney(compareData.A.cash, divide100), formatMoney(compareData.B.cash, divide100)],
            ['آجل', formatMoney(compareData.A.deferred, divide100), formatMoney(compareData.B.deferred, divide100)],
          ],
        });
        totals = [];
      } else if (activeTab === 'purchases') {
        const totalPurch = rangePurchases.reduce((s, p) => s + (Number(p.total) || 0), 0);
        sections.push({
          heading: 'سجل المشتريات',
          columns: ['التاريخ', 'المادة', 'الكمية', 'الإجمالي'],
          rows: rangePurchases.slice(0, 150).map((p) => [
            p.date,
            p.material_name,
            `${p.qty} ${p.unit || ''}`,
            formatNum(p.total, divide100),
          ]),
        });
        totals = [{ label: 'إجمالي المشتريات', value: formatMoney(totalPurch, divide100), highlight: true }];
      } else if (activeTab === 'consumption') {
        sections.push({
          heading: 'استهلاك مخزون المطعم',
          columns: ['التاريخ', 'المادة', 'وارد', 'تلقائي', 'يدوي'],
          rows: consumptionRows.slice(0, 150).map((r) => [
            r.day,
            r.name,
            `${r.inQty}`,
            `${r.autoOut}`,
            `${r.manualOut}`,
          ]),
        });
        totals = [{ label: 'عدد السجلات', value: String(consumptionRows.length) }];
      } else if (activeTab === 'warehouse') {
        sections.push({
          heading: 'أرصدة المستودع',
          columns: ['المادة', 'الكمية', 'الوحدة'],
          rows: warehouseReport.whMats.map((m) => [m.name, String(m.qty), m.unit]),
        });
        totals = [
          { label: 'الوارد بالفترة', value: String(warehouseReport.qtyIn) },
          { label: 'الصادر / المرحّل', value: String(warehouseReport.qtyOut) },
        ];
      }

      const res = await api.printDocument({
        role: 'reports',
        title: `تقرير ${TAB_LABELS[activeTab]}`,
        subtitle: rangeLabel,
        meta: [
          { label: 'عدد الفواتير', value: String(summary.invCount) },
          { label: 'الملغاة', value: String(summary.cancelled) },
          { label: 'الورديات', value: String(summary.shiftCount) },
        ],
        sections,
        totals,
      });
      onOpenPrintPreview(res.job);
      onNotify(res.job.status === 'sent' ? 'تم إرسال التقرير للطابعة بنجاح' : 'تم تجهيز التقرير للمعاينة', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر طباعة التقرير', 'err');
    } finally {
      setPrinting(false);
    }
  }

  const renderDelta = (a: number, b: number, goodUp: boolean | null, money: boolean) => {
    const diff = a - b;
    const pct = b ? (diff / b) * 100 : null;
    const better = goodUp === null ? null : goodUp ? diff > 0 : diff < 0;
    const cls = better === null || diff === 0 ? 'text-slate-600' : better ? 'text-emerald-700' : 'text-red-700';
    const arrow = diff === 0 ? '=' : diff > 0 ? '▲' : '▼';
    return (
      <span className={`font-mono font-bold ${cls}`}>
        {arrow} {money ? formatMoney(Math.abs(diff), divide100) : formatNum(Math.abs(diff))}
        {pct != null && Number.isFinite(pct) ? ` (${diff > 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%)` : ''}
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">التقارير الشاملة</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {range.from === range.to
              ? `📅 يوم العمل ${fmtArDate(range.from)}`
              : `📅 من يوم العمل ${fmtArDate(range.from)} إلى يوم العمل ${fmtArDate(range.to)}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
            className="h-9 px-3 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1"
          >
            {sortDir === 'desc' ? <ArrowDown className="w-3.5 h-3.5" /> : <ArrowUp className="w-3.5 h-3.5" />}
            <span>{sortDir === 'desc' ? 'الأحدث أولاً' : 'الأقدم أولاً'}</span>
          </button>
          <button
            type="button"
            disabled={printing}
            onClick={printActiveReport}
            className="h-9 px-3 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة التقرير الحالي</span>
          </button>
          <button
            type="button"
            disabled={printing}
            onClick={printZReport}
            className="h-9 px-3 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة Z-Report</span>
          </button>
          <button
            type="button"
            onClick={exportExcel}
            className="h-9 px-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="h-9 px-3 bg-[#102A43] hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
          >
            <Download className="w-4 h-4" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* Date Presets */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['today', 'يوم العمل'],
              ['week', 'هذا الأسبوع'],
              ['month', 'هذا الشهر'],
              ['year', 'هذه السنة'],
              ['custom', 'مخصص'],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setPreset(k)}
              className={`h-8 px-3 rounded-lg text-xs font-bold ${
                preset === k ? 'bg-[#102A43] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
        {preset === 'custom' && (
          <div className="flex items-center gap-2 text-xs">
            <span className="font-bold text-slate-600">من:</span>
            <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="h-8 px-2 border border-slate-300 rounded-lg" />
            <span className="font-bold text-slate-600">إلى:</span>
            <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="h-8 px-2 border border-slate-300 rounded-lg" />
          </div>
        )}
      </div>

      {/* Exact 11 Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {TAB_ORDER.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setActiveTab(t)}
            className={`h-9 px-3.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
              activeTab === t
                ? 'bg-[#102A43] text-white shadow-sm'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            {TAB_LABELS[t]}
          </button>
        ))}
      </div>

      {/* TAB 1: SUMMARY */}
      {activeTab === 'summary' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
            <div className="bg-white border border-sky-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">إجمالي المبيعات (المحصلة)</div>
              <div className="font-display text-xl font-bold text-[#102A43] tabular-nums mt-1">
                {formatMoney(summary.totalSales, divide100)}
              </div>
            </div>
            <div className="bg-white border border-red-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">إجمالي المصروفات</div>
              <div className="font-display text-xl font-bold text-red-700 tabular-nums mt-1">
                {formatMoney(summary.totalExp, divide100)}
              </div>
            </div>
            <div className="bg-white border border-emerald-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">صافي الربح</div>
              <div className={`font-display text-xl font-bold tabular-nums mt-1 ${summary.netProfit >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                {formatMoney(summary.netProfit, divide100)}
              </div>
            </div>
            <div className="bg-white border border-amber-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">كل الفواتير المصدرة</div>
              <div className="font-display text-xl font-bold text-amber-800 tabular-nums mt-1">{formatNum(summary.invCount)}</div>
            </div>
            <div className="bg-red-50/60 border border-red-200 rounded-2xl p-4">
              <div className="text-xs text-red-700 font-bold">غير محصل — لا يدخل المبيعات</div>
              <div className="font-display text-xl font-bold text-red-800 tabular-nums mt-1">
                {formatMoney(summary.totalUnpaid, divide100)}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <h3 className="text-sm font-bold text-slate-900 mb-3">🕘 المبيعات حسب التوقيت</h3>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div className="bg-slate-50 rounded-xl p-3"><div className="text-slate-500">🟦 كاش 1 · 05:00–10:59</div><div className="font-mono font-bold text-[#102A43] mt-1">{formatMoney(summary.byShift.cash1, divide100)}</div></div>
              <div className="bg-slate-50 rounded-xl p-3"><div className="text-slate-500">🟨 كاش 2 · 11:00–17:59</div><div className="font-mono font-bold text-[#102A43] mt-1">{formatMoney(summary.byShift.cash2, divide100)}</div></div>
              <div className="bg-slate-50 rounded-xl p-3"><div className="text-slate-500">🟪 كاش 3 · 18:00–04:59</div><div className="font-mono font-bold text-[#102A43] mt-1">{formatMoney(summary.byShift.cash3, divide100)}</div></div>
              <div className="bg-slate-50 rounded-xl p-3"><div className="text-slate-500">غير محددة</div><div className="font-mono font-bold text-slate-700 mt-1">{formatMoney(summary.byShift.unknown, divide100)}</div></div>
              <div className="bg-[#102A43] text-white rounded-xl p-3"><div className="text-slate-300">الإجمالي الفعلي</div><div className="font-mono font-bold mt-1">{formatMoney(summary.totalSales, divide100)}</div></div>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-2">📈 المبيعات اليومية</h3>
              <DailyLineChart data={rows} from={range.from} to={range.to} divide100={divide100} />
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">📅 منحنى آخر 30 يوماً</h3>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700">الاتجاه: {curve30.trend}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div className="bg-slate-50 rounded-lg p-2"><div className="text-slate-500">إجمالي 30 يوم</div><div className="font-mono font-bold">{formatMoney(curve30.total, divide100)}</div></div>
                <div className="bg-slate-50 rounded-lg p-2"><div className="text-slate-500">المتوسط اليومي</div><div className="font-mono font-bold">{formatMoney(curve30.avg, divide100)}</div></div>
                <div className="bg-emerald-50 rounded-lg p-2"><div className="text-emerald-700">أفضل يوم</div><div className="font-mono font-bold text-emerald-800">{formatMoney(curve30.best, divide100)}</div></div>
                <div className="bg-slate-50 rounded-lg p-2"><div className="text-slate-500">بتاريخ</div><div className="font-bold">{fmtArDate(curve30.bestDay)}</div></div>
              </div>
              <DailyLineChart
                data={curve30.days.map((d, i) => ({
                  date: d,
                  sales_total: curve30.vals[i],
                  unpaid_total: 0,
                  invoices_count: 0,
                  paid_count: 0,
                  unpaid_count: 0,
                  cancelled_count: 0,
                  by_type: { table: 0, takeaway: 0, delivery: 0, online: 0 },
                  by_payment: { cash: 0, card: 0, transfer: 0, deferred: 0, partial: 0 },
                  unpaid_by_payment: { deferred: 0 },
                  by_shift: { cash1: 0, cash2: 0, cash3: 0, unknown: 0 },
                  expenditures: 0,
                  expense_count: 0,
                  cashiers: [],
                  shift_count: 0,
                  fallback_expense: false,
                }))}
                from={curve30.startKey}
                to={today}
                divide100={divide100}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">🍽️ توزيع نوع الطلب</h3>
              {(
                [
                  ['طاولة', summary.byType.table, '#102A43'],
                  ['سفري', summary.byType.takeaway, '#d97706'],
                  ['توصيل', summary.byType.delivery, '#0f766e'],
                  ['أونلاين', summary.byType.online, '#7c3aed'],
                ] as const
              ).map(([lbl, val, color]) => {
                const pct = summary.totalSales > 0 ? Math.round((val / summary.totalSales) * 100) : 0;
                return (
                  <div key={lbl} className="space-y-1 text-xs">
                    <div className="flex justify-between font-bold">
                      <span>{lbl}</span>
                      <span className="font-mono">{formatMoney(val, divide100)} ({pct}%)</span>
                    </div>
                    <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
                      <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: color }} />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">💳 طريقة الدفع (المحصّل)</h3>
              <div className="flex flex-wrap items-center gap-6">
                <DonutChart
                  totalLabel={formatNum(summary.totalSales, divide100)}
                  segments={[
                    { val: summary.byPay.cash, color: '#102A43', label: 'نقدي' },
                    { val: summary.byPay.deferred, color: '#d97706', label: 'آجل محصل' },
                    { val: summary.byPay.partial, color: '#0f766e', label: 'جزئي محصل' },
                    { val: summary.byPay.card + summary.byPay.transfer, color: '#7c3aed', label: 'بطاقة/حوالة' },
                  ]}
                />
                <div className="flex-1 space-y-2 text-xs min-w-[160px]">
                  <div className="flex justify-between"><span className="font-bold text-slate-700">نقدي</span><span className="font-mono font-bold">{formatMoney(summary.byPay.cash, divide100)}</span></div>
                  <div className="flex justify-between"><span className="font-bold text-amber-700">آجل محصل</span><span className="font-mono font-bold">{formatMoney(summary.byPay.deferred, divide100)}</span></div>
                  <div className="flex justify-between"><span className="font-bold text-teal-700">جزئي محصل</span><span className="font-mono font-bold">{formatMoney(summary.byPay.partial, divide100)}</span></div>
                  <div className="flex justify-between"><span className="font-bold text-purple-700">بطاقة / حوالة</span><span className="font-mono font-bold">{formatMoney(summary.byPay.card + summary.byPay.transfer, divide100)}</span></div>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <h3 className="text-sm font-bold text-slate-900 mb-3">📋 إحصاءات إضافية</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="bg-slate-50 rounded-xl p-3"><div className="text-slate-500">متوسط الفاتورة المحصلة</div><div className="font-mono font-bold mt-1">{formatMoney(summary.avgInv, divide100)}</div></div>
              <div className="bg-slate-50 rounded-xl p-3"><div className="text-slate-500">فواتير ملغاة</div><div className="font-mono font-bold text-red-700 mt-1">{summary.cancelled} ({summary.invCount > 0 ? Math.round((summary.cancelled / summary.invCount) * 100) : 0}%)</div></div>
              <div className="bg-slate-50 rounded-xl p-3"><div className="text-slate-500">عدد الورديات المغلقة</div><div className="font-mono font-bold mt-1">{summary.shiftCount}</div></div>
              <div className="bg-slate-50 rounded-xl p-3"><div className="text-slate-500">آجل متراكم غير محصل</div><div className="font-mono font-bold text-amber-700 mt-1">{formatMoney(summary.unpaidDeferred, divide100)}</div></div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SALES */}
      {activeTab === 'sales' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">🧾 تفاصيل المبيعات اليومية</h3>
            <span className="text-xs font-bold text-slate-600">
              الإجمالي المحصّل: {formatMoney(summary.totalSales, divide100)} — {summary.invCount} فاتورة
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-3 px-3 font-bold">التاريخ</th>
                  <th className="py-3 px-3 font-bold">المبيعات المحصلة</th>
                  <th className="py-3 px-3 font-bold">كل الفواتير</th>
                  <th className="py-3 px-3 font-bold">متوسط المحصل</th>
                  <th className="py-3 px-3 font-bold">غير محصلة</th>
                  <th className="py-3 px-3 font-bold">ملغاة</th>
                  <th className="py-3 px-3 font-bold">الكاشير</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.length === 0 ? (
                  <tr><td colSpan={7} className="py-10 text-center text-slate-400">لا توجد فواتير في هذه الفترة</td></tr>
                ) : (
                  rows.map((r) => (
                    <tr key={r.date} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-bold">{fmtArDate(r.date)}</td>
                      <td className="py-2.5 px-3 font-mono font-bold text-[#102A43]">{formatMoney(r.sales_total, divide100)}</td>
                      <td className="py-2.5 px-3 font-mono">{r.invoices_count}</td>
                      <td className="py-2.5 px-3 font-mono">{r.paid_count > 0 ? formatMoney(Math.round(r.sales_total / r.paid_count), divide100) : '—'}</td>
                      <td className="py-2.5 px-3 font-mono text-amber-700">{r.unpaid_count} · {formatMoney(r.unpaid_total, divide100)}</td>
                      <td className={`py-2.5 px-3 font-mono ${r.cancelled_count > 0 ? 'text-red-700 font-bold' : ''}`}>{r.cancelled_count}</td>
                      <td className="py-2.5 px-3 text-slate-600">{r.cashiers.join(' / ') || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: EXPENSES */}
      {activeTab === 'expenses' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">📊 المصروفات حسب النوع</h3>
            {expensesByType.length === 0 ? (
              <div className="text-xs text-slate-400 py-4 text-center">لا توجد مصروفات في هذه الفترة</div>
            ) : (
              expensesByType.map(([cat, amt]) => {
                const pct = summary.totalExp > 0 ? Math.round((amt / summary.totalExp) * 100) : 0;
                return (
                  <div key={cat} className="space-y-1 text-xs">
                    <div className="flex justify-between font-bold">
                      <span>{cat}</span>
                      <span className="font-mono text-red-700">{formatMoney(amt, divide100)} ({pct}%)</span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div className="h-full bg-red-600 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })
            )}
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5 overflow-x-auto">
            <h3 className="text-sm font-bold text-slate-900 mb-3">📋 سجل المصروفات ({rangeExpenses.length})</h3>
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr><th className="py-2.5 px-3">التاريخ</th><th className="py-2.5 px-3">النوع</th><th className="py-2.5 px-3">الوصف</th><th className="py-2.5 px-3">المبلغ</th><th className="py-2.5 px-3">الوردية</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rangeExpenses.map((ex) => (
                  <tr key={ex.id}>
                    <td className="py-2.5 px-3 font-mono">{ex.date}</td>
                    <td className="py-2.5 px-3 font-bold">{ex.category}</td>
                    <td className="py-2.5 px-3 text-slate-600">{ex.note || '—'}</td>
                    <td className="py-2.5 px-3 font-mono font-bold text-red-700">{formatMoney(ex.amount, divide100)}</td>
                    <td className="py-2.5 px-3 text-slate-500">{ex.cashier_key || 'إدارة'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: ITEMS */}
      {activeTab === 'items' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">🏆 ترتيب الأصناف حسب المبيعات المحصلة</h3>
            <span className="text-xs text-slate-500 font-bold">{breakdown.itemsList.length} صنف</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr><th className="py-2.5 px-3">#</th><th className="py-2.5 px-3">الصنف</th><th className="py-2.5 px-3">التصنيف</th><th className="py-2.5 px-3">الطلبات</th><th className="py-2.5 px-3">الكمية</th><th className="py-2.5 px-3">الإيراد المحصل</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {breakdown.itemsList.length === 0 ? (
                  <tr><td colSpan={6} className="py-10 text-center text-slate-400">لا توجد مبيعات أصناف في هذه الفترة</td></tr>
                ) : (
                  breakdown.itemsList.map((it, idx) => (
                    <tr key={it.id}>
                      <td className="py-2.5 px-3 font-mono text-slate-500">{idx + 1}</td>
                      <td className="py-2.5 px-3 font-bold text-slate-900">{it.name}</td>
                      <td className="py-2.5 px-3 text-slate-600">{it.category}</td>
                      <td className="py-2.5 px-3 font-mono">{it.orders}</td>
                      <td className="py-2.5 px-3 font-mono font-bold">{it.qty}</td>
                      <td className="py-2.5 px-3 font-mono font-bold text-[#102A43]">{formatMoney(it.revenue, divide100)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: CATEGORIES */}
      {activeTab === 'cats' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">🏷️ مبيعات التصنيفات (اضغط على أي تصنيف لعرض أصنافه)</h3>
          {breakdown.catsList.length === 0 ? (
            <div className="text-xs text-slate-400 py-8 text-center">لا توجد مبيعات في هذه الفترة</div>
          ) : (
            <div className="space-y-2">
              {breakdown.catsList.map((c) => {
                const open = expandedCat === c.name;
                return (
                  <div key={c.name} className="border border-slate-200 rounded-xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setExpandedCat(open ? null : c.name)}
                      className="w-full px-4 py-3 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-xs font-bold"
                    >
                      <span className="flex items-center gap-2 text-slate-900">
                        {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                        {c.name} ({c.orders} طلب · {c.qty} وحدة)
                      </span>
                      <span className="font-mono text-[#102A43]">{formatMoney(c.revenue, divide100)}</span>
                    </button>
                    {open && (
                      <div className="p-3 divide-y divide-slate-100 text-xs bg-white">
                        {c.itemsList.map((it) => (
                          <div key={it.name} className="py-1.5 flex items-center justify-between">
                            <span>{it.name} × {it.qty}</span>
                            <span className="font-mono font-bold">{formatMoney(it.revenue, divide100)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 6: EMPLOYEES */}
      {activeTab === 'employees' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 overflow-x-auto">
          <h3 className="text-sm font-bold text-slate-900 mb-3">👤 أداء وحسابات الموظفين</h3>
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr><th className="py-2.5 px-3">الاسم</th><th className="py-2.5 px-3">الدور</th><th className="py-2.5 px-3">الورديات</th><th className="py-2.5 px-3">الفواتير</th><th className="py-2.5 px-3">المبيعات</th><th className="py-2.5 px-3">راتب مدفوع</th><th className="py-2.5 px-3">سلف</th><th className="py-2.5 px-3">خصومات</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {employeeStats.length === 0 ? (
                <tr><td colSpan={8} className="py-10 text-center text-slate-400">لا يوجد موظفون مسجّلون</td></tr>
              ) : (
                employeeStats.map(({ emp, paid, advance, deduction, sales, invoices: invCnt, shifts }) => (
                  <tr key={emp.id}>
                    <td className="py-2.5 px-3 font-bold">{emp.name}</td>
                    <td className="py-2.5 px-3">{emp.role}</td>
                    <td className="py-2.5 px-3 font-mono">{shifts}</td>
                    <td className="py-2.5 px-3 font-mono">{invCnt}</td>
                    <td className="py-2.5 px-3 font-mono font-bold">{formatMoney(sales, divide100)}</td>
                    <td className="py-2.5 px-3 font-mono text-emerald-700">{formatMoney(paid, divide100)}</td>
                    <td className="py-2.5 px-3 font-mono text-amber-700">{formatMoney(advance, divide100)}</td>
                    <td className="py-2.5 px-3 font-mono text-red-700">{formatMoney(deduction, divide100)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 7: CUSTOMERS */}
      {activeTab === 'customers' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 overflow-x-auto">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">👥 تفاصيل العملاء في الفترة</h3>
            <span className="text-xs text-slate-600 font-bold">
              نشطون: {customerStats.activeCount} / {customers.length} {customerStats.top ? `· الأعلى: ${customerStats.top.c.name}` : ''}
            </span>
          </div>
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr><th className="py-2.5 px-3">الاسم</th><th className="py-2.5 px-3">الهاتف</th><th className="py-2.5 px-3">الطلبات</th><th className="py-2.5 px-3">الإجمالي</th><th className="py-2.5 px-3">آجل غير محصل</th><th className="py-2.5 px-3">الرصيد الكلي</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {customerStats.list.map(({ c, st }) => (
                <tr key={c.id}>
                  <td className="py-2.5 px-3 font-bold">{c.name}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-500">{c.phone || '—'}</td>
                  <td className="py-2.5 px-3 font-mono">{st.count}</td>
                  <td className="py-2.5 px-3 font-mono font-bold">{formatMoney(st.total, divide100)}</td>
                  <td className="py-2.5 px-3 font-mono text-amber-700">{formatMoney(st.deferred, divide100)}</td>
                  <td className="py-2.5 px-3 font-mono">{formatMoney(c.credit_balance || 0, divide100)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 8: COMPARE */}
      {activeTab === 'compare' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['day', 'يوم العمل ↔ السابق'],
                ['sameDay', 'يوم العمل ↔ الأسبوع الماضي'],
                ['week', 'هذا الأسبوع ↔ الماضي'],
                ['month', 'هذا الشهر ↔ الماضي'],
                ['custom', 'مخصص (فترتين)'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setCmpPreset(k)}
                className={`h-8 px-3 rounded-lg text-xs font-bold ${
                  cmpPreset === k ? 'bg-[#102A43] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          {cmpPreset === 'custom' && (
            <div className="flex flex-wrap items-center gap-3 text-xs bg-slate-50 p-3 rounded-xl">
              <span className="font-bold">الفترة أ:</span>
              <input type="date" value={cmpAFrom} onChange={(e) => setCmpAFrom(e.target.value)} className="h-8 px-2 border rounded-lg" />
              <input type="date" value={cmpATo} onChange={(e) => setCmpATo(e.target.value)} className="h-8 px-2 border rounded-lg" />
              <span className="font-bold mr-2">الفترة ب:</span>
              <input type="date" value={cmpBFrom} onChange={(e) => setCmpBFrom(e.target.value)} className="h-8 px-2 border rounded-lg" />
              <input type="date" value={cmpBTo} onChange={(e) => setCmpBTo(e.target.value)} className="h-8 px-2 border rounded-lg" />
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr><th className="py-3 px-3">المؤشر</th><th className="py-3 px-3">الفترة أ ({compareData.A.range.from})</th><th className="py-3 px-3">الفترة ب ({compareData.B.range.from})</th><th className="py-3 px-3">الفرق</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(
                  [
                    ['إجمالي المبيعات المحصلة', compareData.A.sales, compareData.B.sales, true, true],
                    ['عدد الفواتير', compareData.A.count, compareData.B.count, true, false],
                    ['متوسط الفاتورة', compareData.A.avg, compareData.B.avg, true, true],
                    ['إجمالي المصروفات', compareData.A.exps, compareData.B.exps, false, true],
                    ['صافي الربح', compareData.A.net, compareData.B.net, true, true],
                    ['تحصيل نقدي', compareData.A.cash, compareData.B.cash, true, true],
                    ['آجل غير محصل', compareData.A.deferred, compareData.B.deferred, false, true],
                    ['طاولة', compareData.A.table, compareData.B.table, null, true],
                    ['سفري', compareData.A.takeaway, compareData.B.takeaway, null, true],
                    ['توصيل', compareData.A.delivery, compareData.B.delivery, null, true],
                  ] as Array<[string, number, number, boolean | null, boolean]>
                ).map(([lbl, a, b, goodUp, money]) => (
                  <tr key={lbl}>
                    <td className="py-2.5 px-3 font-bold text-slate-800">{lbl}</td>
                    <td className="py-2.5 px-3 font-mono font-bold">{money ? formatMoney(a, divide100) : formatNum(a)}</td>
                    <td className="py-2.5 px-3 font-mono">{money ? formatMoney(b, divide100) : formatNum(b)}</td>
                    <td className="py-2.5 px-3">{renderDelta(a, b, goodUp, money)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 9: PURCHASES */}
      {activeTab === 'purchases' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 overflow-x-auto">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-slate-900">🛒 المشتريات في الفترة ({rangePurchases.length})</h3>
            <span className="font-mono font-bold text-amber-700 text-xs">
              الإجمالي: {formatMoney(rangePurchases.reduce((s, p) => s + (Number(p.total) || 0), 0), divide100)}
            </span>
          </div>
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr><th className="py-2.5 px-3">التاريخ</th><th className="py-2.5 px-3">المادة</th><th className="py-2.5 px-3">الكمية</th><th className="py-2.5 px-3">الكلفة</th><th className="py-2.5 px-3">الإجمالي</th><th className="py-2.5 px-3">المورد</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rangePurchases.length === 0 ? (
                <tr><td colSpan={6} className="py-10 text-center text-slate-400">لا توجد مشتريات في هذه الفترة</td></tr>
              ) : (
                rangePurchases.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 px-3 font-mono">{p.date}</td>
                    <td className="py-2.5 px-3 font-bold">{p.material_name}</td>
                    <td className="py-2.5 px-3 font-mono">{p.qty} {p.unit}</td>
                    <td className="py-2.5 px-3 font-mono">{p.unit_cost > 0 ? formatMoney(p.unit_cost, divide100) : '—'}</td>
                    <td className="py-2.5 px-3 font-mono font-bold text-amber-700">{p.total > 0 ? formatMoney(p.total, divide100) : '—'}</td>
                    <td className="py-2.5 px-3">{p.supplier_name || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 10: CONSUMPTION */}
      {activeTab === 'consumption' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 overflow-x-auto">
          <h3 className="text-sm font-bold text-slate-900 mb-3">📉 استهلاك المخزون اليومي (مواد المطعم)</h3>
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr><th className="py-2.5 px-3">التاريخ</th><th className="py-2.5 px-3">المادة</th><th className="py-2.5 px-3">وارد / مرحّل</th><th className="py-2.5 px-3">خصم تلقائي</th><th className="py-2.5 px-3">صرف يدوي</th><th className="py-2.5 px-3">الجرد</th><th className="py-2.5 px-3">الحالة</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {consumptionRows.length === 0 ? (
                <tr><td colSpan={7} className="py-10 text-center text-slate-400">لا توجد حركات استهلاك في هذه الفترة</td></tr>
              ) : (
                consumptionRows.map((r, i) => (
                  <tr key={`${r.day}_${r.name}_${i}`}>
                    <td className="py-2.5 px-3 font-mono">{r.day}</td>
                    <td className="py-2.5 px-3 font-bold">{r.name}</td>
                    <td className="py-2.5 px-3 font-mono text-emerald-700">{r.inQty} {r.unit}</td>
                    <td className="py-2.5 px-3 font-mono">{r.autoOut} {r.unit}</td>
                    <td className="py-2.5 px-3 font-mono text-red-700">{r.manualOut} {r.unit}</td>
                    <td className="py-2.5 px-3 font-mono">{r.stocktake == null ? '—' : `${r.stocktake} ${r.unit}`}</td>
                    <td className="py-2.5 px-3">{r.state}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 11: WAREHOUSE */}
      {activeTab === 'warehouse' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white border rounded-2xl p-4"><div className="text-xs text-slate-500">مواد المستودع</div><div className="font-display text-2xl font-bold mt-1">{warehouseReport.whMats.length}</div></div>
            <div className="bg-white border rounded-2xl p-4"><div className="text-xs text-slate-500">حركات في الفترة</div><div className="font-display text-2xl font-bold mt-1">{warehouseReport.logs.length}</div></div>
            <div className="bg-white border rounded-2xl p-4"><div className="text-xs text-slate-500">كميات مضافة</div><div className="font-display text-2xl font-bold text-emerald-700 mt-1">{formatNum(warehouseReport.qtyIn)}</div></div>
            <div className="bg-white border rounded-2xl p-4"><div className="text-xs text-slate-500">كميات محوّلة / مصروفة</div><div className="font-display text-2xl font-bold text-red-700 mt-1">{formatNum(warehouseReport.qtyOut)}</div></div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5 overflow-x-auto">
            <h3 className="text-sm font-bold text-slate-900 mb-3">📦 حركات المستودع في الفترة</h3>
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr><th className="py-2.5 px-3">التاريخ</th><th className="py-2.5 px-3">المادة</th><th className="py-2.5 px-3">النوع</th><th className="py-2.5 px-3">الكمية</th><th className="py-2.5 px-3">ملاحظة</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {warehouseReport.logs.length === 0 ? (
                  <tr><td colSpan={5} className="py-10 text-center text-slate-400">لا توجد حركات مستودع في هذه الفترة</td></tr>
                ) : (
                  warehouseReport.logs.map((l) => {
                    const mat = l.material_id ? warehouseReport.whMap[l.material_id] : undefined;
                    return (
                      <tr key={l.id}>
                        <td className="py-2.5 px-3 font-mono">{l.date}</td>
                        <td className="py-2.5 px-3 font-bold">{mat?.name || l.material_id || '—'}</td>
                        <td className="py-2.5 px-3">{l.type === 'in' ? 'إضافة' : l.type === 'transfer' ? 'ترحيل' : l.type === 'stocktake' ? 'جرد' : 'صرف'}</td>
                        <td className="py-2.5 px-3 font-mono font-bold">{l.qty} {mat?.unit || ''}</td>
                        <td className="py-2.5 px-3 text-slate-500">{l.note || '—'}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
