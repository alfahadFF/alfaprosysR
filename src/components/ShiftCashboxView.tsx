import { useMemo, useState } from 'react';
import {
  Archive,
  ArrowRight,
  Banknote,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileBarChart2,
  Lock,
  Printer,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
  Unlock,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import {
  TIMED_CASHIERS,
  businessDay,
  formatMoney,
  formatNum,
  invoiceAccounting,
  invoiceIsFree,
  timedCashier,
  type CashierSession,
  type ExpenditureRecord,
  type InvoiceRecord,
  type PrintJobRecord,
  type ShiftCloseResult,
  type ShiftHistoryEntry,
  type TimedCashierKey,
  type UserRole,
} from '../shared/domain';
import { api } from '../lib/api';

interface ShiftCashboxViewProps {
  role: UserRole;
  invoices: InvoiceRecord[];
  session: CashierSession;
  history: ShiftHistoryEntry[];
  expenditures: ExpenditureRecord[];
  divide100: boolean;
  onSessionUpdated: (nextSession: CashierSession, nextHistory?: ShiftHistoryEntry[]) => void;
  onRefresh: () => void;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

type ShiftTab = 'current' | 'history' | 'zreport';

function fmtTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString('ar-SY', { hour: '2-digit', minute: '2-digit' });
}

function fmtDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toLocaleDateString('ar-SY')} · ${d.toLocaleTimeString('ar-SY', { hour: '2-digit', minute: '2-digit' })}`;
}

export function ShiftCashboxView({
  role,
  invoices,
  session,
  history,
  expenditures,
  divide100,
  onSessionUpdated,
  onRefresh,
  onOpenPrintPreview,
  onNotify,
}: ShiftCashboxViewProps) {
  const isManager = role === 'manager';
  const today = businessDay();

  const [tab, setTab] = useState<ShiftTab>('current');
  const [busy, setBusy] = useState(false);

  // Archive state
  const [archiveSearch, setArchiveSearch] = useState('');
  const [expandedShiftId, setExpandedShiftId] = useState<string | null>(null);
  const [selectedZShiftId, setSelectedZShiftId] = useState<string | null>(null);

  // Modals
  const [openCashboxModal, setOpenCashboxModal] = useState(false);
  const [openingCashInput, setOpeningCashInput] = useState(String(session.opening_cash || 0));
  const [closeCashboxConfirm, setCloseCashboxConfirm] = useState(false);

  const [closeShiftModal, setCloseShiftModal] = useState(false);
  const [countedCashInput, setCountedCashInput] = useState('');
  const [closeNotes, setCloseNotes] = useState('');
  const [managerBlindMode, setManagerBlindMode] = useState(false);
  const [closeResult, setCloseResult] = useState<ShiftCloseResult | null>(null);

  // Compute current day metrics
  const currentStats = useMemo(() => {
    const dayInvoices = invoices.filter((inv) => inv.date === today);
    const active = dayInvoices.filter((inv) => inv.status !== 'cancelled');
    const cancelled = dayInvoices.filter((inv) => inv.status === 'cancelled');
    const freeCount = active.filter((inv) => invoiceIsFree(inv)).length;

    let collectedTotal = 0;
    let totalOrdersValue = 0;
    let unpaidCount = 0;
    let unpaidTotal = 0;

    let cashSales = 0;
    let partialPaid = 0;
    let deferredTotal = 0;

    const byTiming: Record<TimedCashierKey, { count: number; total: number }> = {
      cash1: { count: 0, total: 0 },
      cash2: { count: 0, total: 0 },
      cash3: { count: 0, total: 0 },
    };

    const byType = {
      dinein: { count: 0, total: 0 },
      takeaway: { count: 0, total: 0 },
      delivery: { count: 0, total: 0 },
      online: { count: 0, total: 0 },
    };

    const categoriesMap = new Map<
      string,
      { name: string; qty: number; total: number; items: Map<string, { name: string; qty: number; total: number }> }
    >();

    for (const inv of active) {
      const acc = invoiceAccounting(inv);
      totalOrdersValue += acc.total;
      collectedTotal += acc.paidAmount;

      if (!acc.free) {
        if (acc.unpaidAmount > 0) {
          unpaidCount += 1;
          unpaidTotal += acc.unpaidAmount;
        }
        if (inv.pay_type === 'partial') {
          partialPaid += acc.paidAmount;
          deferredTotal += acc.unpaidAmount;
        } else if (inv.pay_type === 'deferred' || inv.payment_status === 'unpaid') {
          deferredTotal += acc.unpaidAmount;
        } else {
          cashSales += acc.paidAmount;
        }
      }

      const rawKey = inv.cashier_key;
      const tKey: TimedCashierKey =
        rawKey === 'cash1' || rawKey === 'cash2' || rawKey === 'cash3'
          ? rawKey
          : timedCashier(inv.created_at || inv.date).key;
      byTiming[tKey].count += 1;
      byTiming[tKey].total += acc.paidAmount;

      if (inv.type === 'dinein') {
        byType.dinein.count += 1;
        byType.dinein.total += acc.paidAmount;
      } else if (inv.type === 'delivery') {
        byType.delivery.count += 1;
        byType.delivery.total += acc.paidAmount;
      } else if (inv.type === 'online' || inv.is_online) {
        byType.online.count += 1;
        byType.online.total += acc.paidAmount;
      } else {
        byType.takeaway.count += 1;
        byType.takeaway.total += acc.paidAmount;
      }

      for (const line of inv.items || []) {
        const catName = String(line.category_name || (line.is_service ? 'خدمات' : 'أصناف أخرى')).trim();
        const itemName = String(line.name || 'صنف').trim();
        const qty = Number(line.qty) || 0;
        const lineTotal = acc.free ? 0 : Number(line.total) || 0;
        let catEntry = categoriesMap.get(catName);
        if (!catEntry) {
          catEntry = { name: catName, qty: 0, total: 0, items: new Map() };
          categoriesMap.set(catName, catEntry);
        }
        catEntry.qty += qty;
        catEntry.total += lineTotal;
        const prevItem = catEntry.items.get(itemName);
        if (prevItem) {
          prevItem.qty += qty;
          prevItem.total += lineTotal;
        } else {
          catEntry.items.set(itemName, { name: itemName, qty, total: lineTotal });
        }
      }
    }

    const todayExpenditures = expenditures.filter((e) => e.date === today);
    const expTotal = todayExpenditures.reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const openingCash = Number(session.opening_cash) || 0;
    const expectedCash = openingCash + cashSales + partialPaid - expTotal;

    const categories = [...categoriesMap.values()]
      .map((c) => ({
        name: c.name,
        qty: c.qty,
        total: c.total,
        items: [...c.items.values()].sort((a, b) => b.total - a.total || b.qty - a.qty),
      }))
      .sort((a, b) => b.total - a.total);

    return {
      dayInvoices,
      activeCount: active.length,
      cancelledCount: cancelled.length,
      freeCount,
      collectedTotal,
      totalOrdersValue,
      unpaidCount,
      unpaidTotal,
      cashSales,
      partialPaid,
      deferredTotal,
      byTiming,
      byType,
      todayExpenditures,
      expTotal,
      openingCash,
      expectedCash,
      categories,
    };
  }, [invoices, expenditures, session.opening_cash, today]);

  // Filtered archive
  const filteredHistory = useMemo(() => {
    const q = archiveSearch.trim().toLowerCase();
    const sorted = [...history].sort((a, b) => (b.closed_at || b.date).localeCompare(a.closed_at || a.date));
    if (!q) return sorted;
    return sorted.filter((h) =>
      [h.date, h.cashier, h.shift_kind, h.closed_by, h.notes].filter(Boolean).join(' ').toLowerCase().includes(q)
    );
  }, [history, archiveSearch]);

  // Selected Z-Report data (either archived shift or live current shift)
  const selectedArchivedShift = useMemo(
    () => (selectedZShiftId ? history.find((h) => h.id === selectedZShiftId) || null : null),
    [history, selectedZShiftId]
  );

  const archivedCategories = useMemo(() => {
    if (!selectedArchivedShift) return [];
    const targetDay = selectedArchivedShift.date;
    const dayInvoices = invoices.filter((inv) => inv.date === targetDay && inv.status !== 'cancelled');
    const map = new Map<
      string,
      { name: string; qty: number; total: number; items: Map<string, { name: string; qty: number; total: number }> }
    >();
    for (const inv of dayInvoices) {
      const free = invoiceIsFree(inv);
      for (const line of inv.items || []) {
        const catName = String(line.category_name || (line.is_service ? 'خدمات' : 'أصناف أخرى')).trim();
        const itemName = String(line.name || 'صنف').trim();
        const qty = Number(line.qty) || 0;
        const lineTotal = free ? 0 : Number(line.total) || 0;
        let c = map.get(catName);
        if (!c) {
          c = { name: catName, qty: 0, total: 0, items: new Map() };
          map.set(catName, c);
        }
        c.qty += qty;
        c.total += lineTotal;
        const prev = c.items.get(itemName);
        if (prev) {
          prev.qty += qty;
          prev.total += lineTotal;
        } else {
          c.items.set(itemName, { name: itemName, qty, total: lineTotal });
        }
      }
    }
    return [...map.values()]
      .map((c) => ({
        name: c.name,
        qty: c.qty,
        total: c.total,
        items: [...c.items.values()].sort((a, b) => b.total - a.total || b.qty - a.qty),
      }))
      .sort((a, b) => b.total - a.total);
  }, [invoices, selectedArchivedShift]);

  // Actions
  async function handleOpenShift() {
    setBusy(true);
    try {
      const res = await api.openShift();
      onSessionUpdated(res.session);
      onNotify('تم فتح الوردية بنجاح');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر فتح الوردية', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitOpenCashbox(e: React.FormEvent) {
    e.preventDefault();
    const raw = Number(openingCashInput);
    if (!Number.isFinite(raw) || raw < 0) {
      onNotify('يرجى إدخال مبلغ افتتاحي صحيح', 'err');
      return;
    }
    setBusy(true);
    try {
      const res = await api.openCashbox(raw);
      onSessionUpdated(res.session);
      setOpenCashboxModal(false);
      onNotify('تم فتح الصندوق بنجاح');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر فتح الصندوق', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmCloseCashbox() {
    setBusy(true);
    try {
      const res = await api.closeCashbox();
      onSessionUpdated(res.session);
      setCloseCashboxConfirm(false);
      onNotify('تم إغلاق الصندوق بنجاح');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر إغلاق الصندوق', 'err');
    } finally {
      setBusy(false);
    }
  }

  function openCloseShiftDialog() {
    setCountedCashInput('');
    setCloseNotes('');
    setManagerBlindMode(!isManager);
    setCloseShiftModal(true);
  }

  async function handleSubmitCloseShift(e: React.FormEvent) {
    e.preventDefault();
    const blind = !isManager || managerBlindMode;
    const hasCount = countedCashInput.trim() !== '';
    const counted = hasCount ? Number(countedCashInput) : undefined;

    if (blind && (!hasCount || !Number.isFinite(counted) || (counted ?? -1) < 0)) {
      onNotify('يرجى إدخال المبلغ الفعلي الموجود في الدرج', 'err');
      return;
    }
    if (hasCount && (!Number.isFinite(counted) || (counted ?? -1) < 0)) {
      onNotify('قيمة الكاش الفعلي غير صحيحة', 'err');
      return;
    }

    setBusy(true);
    try {
      const res = await api.closeShift({
        counted_cash: counted,
        notes: closeNotes.trim(),
        blind,
      });
      onSessionUpdated(res.session, res.history);
      setCloseShiftModal(false);
      setCloseResult(res.closeResult);
      onNotify('تم إغلاق الوردية وحفظها في الأرشيف');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر إغلاق الوردية', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handlePrintZReport() {
    setBusy(true);
    try {
      const res = await api.printZReport(selectedArchivedShift ? selectedArchivedShift.id : null);
      if (res.job.status === 'failed') {
        onNotify(res.job.error || 'تعذّرت طباعة تقرير Z-Report', 'err');
      } else if (res.job.status === 'preview_only') {
        onOpenPrintPreview(res.job);
      } else {
        onNotify(`تم إرسال Z-Report إلى الطابعة: ${res.job.printer_name}`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّرت طباعة Z-Report', 'err');
    } finally {
      setBusy(false);
    }
  }

  function diffBadge(diff: number) {
    if (Math.abs(diff) < 1) {
      return { text: 'مطابق تماماً', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    }
    if (diff > 0) {
      return {
        text: `زيادة +${formatMoney(diff, divide100)}`,
        cls: 'bg-sky-50 text-sky-700 border-sky-200',
      };
    }
    return {
      text: `نقص ${formatMoney(diff, divide100)}`,
      cls: 'bg-red-50 text-red-700 border-red-200',
    };
  }

  const openingPresets = divide100 ? [0, 50000, 100000, 200000] : [0, 50000, 100000, 200000];
  const hideExpectedForClose = !isManager || managerBlindMode;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 lg:p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-bold text-[#102A43]">الوردية والصندوق</h1>
          <p className="text-xs text-slate-500 mt-1">
            يوم العمل: <span className="font-bold text-slate-700 tabular-nums">{today}</span>
            {' · '}
            المستخدم:{' '}
            <span className="font-bold text-slate-700">
              {isManager ? 'الإدارة' : session.cashier_name || timedCashier().label}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 border ${
              session.shift_open
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-slate-100 text-slate-600 border-slate-200'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>{session.shift_open ? 'الوردية مفتوحة' : 'الوردية مغلقة'}</span>
          </span>

          <span
            className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 border ${
              session.cashbox_open
                ? 'bg-sky-50 text-sky-700 border-sky-200'
                : 'bg-slate-100 text-slate-600 border-slate-200'
            }`}
          >
            <Wallet className="w-3.5 h-3.5" />
            <span>{session.cashbox_open ? 'الصندوق مفتوح' : 'الصندوق مغلق'}</span>
          </span>

          <button
            type="button"
            onClick={onRefresh}
            className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200">
        {(
          [
            { key: 'current', label: 'الوردية الحالية', icon: CalendarClock },
            { key: 'history', label: `الأرشيف (${history.length})`, icon: Archive },
            { key: 'zreport', label: 'Z-Report', icon: FileBarChart2 },
          ] as Array<{ key: ShiftTab; label: string; icon: typeof Clock }>
        ).map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                setTab(t.key);
                if (t.key === 'zreport' && tab !== 'history') {
                  setSelectedZShiftId(null);
                }
              }}
              className={`h-11 px-4 text-sm font-bold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap ${
                active
                  ? 'border-[#102A43] text-[#102A43] bg-white rounded-t-xl'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: CURRENT SHIFT */}
      {tab === 'current' && (
        <div className="space-y-5">
          {/* Status Control Row */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Shift Control Card */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 flex items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                    session.shift_open ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {session.shift_open ? <Unlock className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
                </div>
                <div>
                  <div className="text-xs font-bold text-slate-500">حالة الوردية</div>
                  <div className="text-lg font-bold text-[#102A43] mt-0.5">
                    {session.shift_open ? 'وردية مفتوحة' : 'وردية مغلقة'}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    {session.shift_open
                      ? `فُتحت الساعة ${fmtTime(session.shift_opened_at)}`
                      : 'افتح الوردية للبدء بتسجيل العمليات'}
                  </div>
                </div>
              </div>

              {session.shift_open ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={openCloseShiftDialog}
                  className="h-10 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold whitespace-nowrap disabled:opacity-50"
                >
                  إغلاق الوردية
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleOpenShift}
                  className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap disabled:opacity-50"
                >
                  فتح الوردية
                </button>
              )}
            </div>

            {/* Cashbox Control Card */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 flex items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                    session.cashbox_open ? 'bg-sky-100 text-sky-700' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  <Banknote className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-xs font-bold text-slate-500">حالة الصندوق (الدرج)</div>
                  <div className="text-lg font-bold text-[#102A43] mt-0.5">
                    {session.cashbox_open ? 'صندوق مفتوح' : 'صندوق مغلق'}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    {session.cashbox_open
                      ? `رأس المال الافتتاحي: ${formatMoney(session.opening_cash, divide100)} · ${fmtTime(session.cashbox_opened_at)}`
                      : `آخر مبلغ افتتاحي: ${formatMoney(session.opening_cash, divide100)}`}
                  </div>
                </div>
              </div>

              {session.cashbox_open ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setCloseCashboxConfirm(true)}
                  className="h-10 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-bold whitespace-nowrap disabled:opacity-50"
                >
                  إغلاق الصندوق
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setOpeningCashInput(String(session.opening_cash || 0));
                    setOpenCashboxModal(true);
                  }}
                  className="h-10 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold whitespace-nowrap disabled:opacity-50"
                >
                  فتح الصندوق
                </button>
              )}
            </div>
          </div>

          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-bold text-slate-500">إجمالي المبيعات (المحصل)</div>
              <div className="text-2xl font-bold text-[#102A43] mt-1.5 tabular-nums">
                {formatMoney(currentStats.collectedTotal, divide100)}
              </div>
              <div className="text-xs text-slate-500 mt-1 tabular-nums">
                من إجمالي فواتير بقيمة {formatMoney(currentStats.totalOrdersValue, divide100)}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-bold text-slate-500">عدد الفواتير</div>
              <div className="text-2xl font-bold text-[#102A43] mt-1.5 tabular-nums">
                {currentStats.activeCount}
              </div>
              <div className="text-xs text-slate-500 mt-1 tabular-nums">
                ملغاة: {currentStats.cancelledCount} · غير محصلة: {currentStats.unpaidCount} · مجانية: {currentStats.freeCount}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-bold text-slate-500">الصادرات / المصروفات</div>
              <div className="text-2xl font-bold text-amber-700 mt-1.5 tabular-nums">
                {formatMoney(currentStats.expTotal, divide100)}
              </div>
              <div className="text-xs text-slate-500 mt-1 tabular-nums">
                {currentStats.todayExpenditures.length} حركة مصروف اليوم
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-bold text-slate-500">كاش الدرج المتوقع</div>
              {isManager ? (
                <>
                  <div className="text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">
                    {formatMoney(currentStats.expectedCash, divide100)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    أساس {formatNum(currentStats.openingCash, divide100)} + كاش{' '}
                    {formatNum(currentStats.cashSales + currentStats.partialPaid, divide100)} - مصروف{' '}
                    {formatNum(currentStats.expTotal, divide100)}
                  </div>
                </>
              ) : (
                <>
                  <div className="text-lg font-bold text-slate-600 mt-2 flex items-center gap-1.5">
                    <Lock className="w-4 h-4 text-slate-400" />
                    <span>مخفي (جرد أعمى)</span>
                  </div>
                  <div className="text-xs text-slate-400 mt-1">يظهر بعد إغلاق الوردية وإدخال الجرد</div>
                </>
              )}
            </div>
          </div>

          {/* Sales Breakdown */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5">
            <h2 className="text-sm font-bold text-[#102A43] mb-4">تفصيل المبيعات لليوم</h2>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* By Payment */}
              <div className="space-y-2.5">
                <div className="text-xs font-bold text-slate-500 pb-2 border-b border-slate-100">
                  حسب طريقة الدفع
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600 font-medium">كاش</span>
                  <span className="font-bold text-emerald-700 tabular-nums">
                    {formatMoney(currentStats.cashSales, divide100)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600 font-medium">جزئي (المدفوع)</span>
                  <span className="font-bold text-sky-700 tabular-nums">
                    {formatMoney(currentStats.partialPaid, divide100)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600 font-medium">غير محصل / آجل</span>
                  <span className="font-bold text-red-600 tabular-nums">
                    {formatMoney(currentStats.deferredTotal, divide100)}
                  </span>
                </div>
              </div>

              {/* By Timing */}
              <div className="space-y-2.5">
                <div className="text-xs font-bold text-slate-500 pb-2 border-b border-slate-100">
                  حسب التوقيت
                </div>
                {(['cash1', 'cash2', 'cash3'] as TimedCashierKey[]).map((key) => {
                  const cfg = TIMED_CASHIERS[key];
                  const data = currentStats.byTiming[key];
                  return (
                    <div key={key} className="flex items-center justify-between text-sm">
                      <span className="text-slate-600 font-medium">
                        {cfg.label}{' '}
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          ({cfg.from}–{cfg.to}) · {data.count} ف
                        </span>
                      </span>
                      <span className="font-bold text-[#102A43] tabular-nums">
                        {formatMoney(data.total, divide100)}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* By Type */}
              <div className="space-y-2.5">
                <div className="text-xs font-bold text-slate-500 pb-2 border-b border-slate-100">
                  حسب نوع الخدمة
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600 font-medium">
                    طاولة <span className="text-[11px] text-slate-400">({currentStats.byType.dinein.count})</span>
                  </span>
                  <span className="font-bold text-[#102A43] tabular-nums">
                    {formatMoney(currentStats.byType.dinein.total, divide100)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600 font-medium">
                    سفري <span className="text-[11px] text-slate-400">({currentStats.byType.takeaway.count})</span>
                  </span>
                  <span className="font-bold text-[#102A43] tabular-nums">
                    {formatMoney(currentStats.byType.takeaway.total, divide100)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600 font-medium">
                    توصيل <span className="text-[11px] text-slate-400">({currentStats.byType.delivery.count})</span>
                  </span>
                  <span className="font-bold text-[#102A43] tabular-nums">
                    {formatMoney(currentStats.byType.delivery.total, divide100)}
                  </span>
                </div>
                {currentStats.byType.online.count > 0 && (
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-slate-600 font-medium">
                      أونلاين <span className="text-[11px] text-slate-400">({currentStats.byType.online.count})</span>
                    </span>
                    <span className="font-bold text-[#102A43] tabular-nums">
                      {formatMoney(currentStats.byType.online.total, divide100)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Bottom Row: Cashier Info & Last Close Result */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#102A43]">
                <UserCheck className="w-4 h-4 text-sky-600" />
                <span>بيانات الجلسة الحالية</span>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-slate-500">الكاشير</div>
                  <div className="font-bold text-slate-800 mt-1">{session.cashier_name || timedCashier().label}</div>
                </div>
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-slate-500">الوردية</div>
                  <div className="font-bold text-slate-800 mt-1">{session.shift_kind || timedCashier().label}</div>
                </div>
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-slate-500">افتتاح الوردية</div>
                  <div className="font-bold text-slate-800 mt-1 tabular-nums">{fmtDateTime(session.shift_opened_at)}</div>
                </div>
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-slate-500">الرصيد الافتتاحي</div>
                  <div className="font-bold text-slate-800 mt-1 tabular-nums">
                    {formatMoney(session.opening_cash, divide100)}
                  </div>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-[#102A43]">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>نتيجة آخر إغلاق وجرد</span>
                </div>
                {session.last_close && (
                  <span
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${
                      diffBadge(session.last_close.diff).cls
                    }`}
                  >
                    {diffBadge(session.last_close.diff).text}
                  </span>
                )}
              </div>

              {session.last_close ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="bg-slate-50 rounded-xl p-2.5">
                    <div className="text-slate-500">الوقت</div>
                    <div className="font-bold text-slate-800 mt-0.5 tabular-nums">{fmtTime(session.last_close.at)}</div>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-2.5">
                    <div className="text-slate-500">المتوقع</div>
                    <div className="font-bold text-slate-800 mt-0.5 tabular-nums">
                      {formatMoney(session.last_close.expected, divide100)}
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-2.5">
                    <div className="text-slate-500">الفعلي (الجرد)</div>
                    <div className="font-bold text-[#102A43] mt-0.5 tabular-nums">
                      {formatMoney(session.last_close.counted, divide100)}
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-2.5">
                    <div className="text-slate-500">أساس الصندوق</div>
                    <div className="font-bold text-slate-700 mt-0.5 tabular-nums">
                      {formatMoney(session.last_close.base, divide100)}
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-2.5">
                    <div className="text-slate-500">مبيعات الكاش</div>
                    <div className="font-bold text-emerald-700 mt-0.5 tabular-nums">
                      {formatMoney(session.last_close.cashSales + session.last_close.partialPaid, divide100)}
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-2.5">
                    <div className="text-slate-500">المصروفات</div>
                    <div className="font-bold text-amber-700 mt-0.5 tabular-nums">
                      {formatMoney(session.last_close.exps, divide100)}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-slate-400 py-6 text-center">لم يتم تسجيل أي إغلاق وردية بعد</div>
              )}
            </div>
          </div>

          {/* Today's Expenditures */}
          {currentStats.todayExpenditures.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-bold text-[#102A43]">صادرات ومصروفات اليوم</h2>
                <span className="text-xs font-bold text-amber-700 tabular-nums">
                  الإجمالي: {formatMoney(currentStats.expTotal, divide100)}
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {currentStats.todayExpenditures.map((exp) => (
                  <div key={exp.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                    <div>
                      <div className="font-bold text-slate-800">{exp.category}</div>
                      {exp.note && <div className="text-xs text-slate-500">{exp.note}</div>}
                    </div>
                    <div className="text-left">
                      <div className="font-bold text-amber-700 tabular-nums">
                        {formatMoney(exp.amount, divide100)}
                      </div>
                      <div className="text-[11px] text-slate-400 tabular-nums">{fmtTime(exp.created_at)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: ARCHIVE */}
      {tab === 'history' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={archiveSearch}
                onChange={(e) => setArchiveSearch(e.target.value)}
                placeholder="بحث بالتاريخ، الكاشير، الملاحظات..."
                className="w-full h-10 pr-9 pl-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#102A43]"
              />
            </div>
            <div className="text-xs font-bold text-slate-500 tabular-nums">
              {filteredHistory.length} وردية مؤرشفة
            </div>
          </div>

          {filteredHistory.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-sm text-slate-500">
              لا توجد ورديات مؤرشفة مطابقة للبحث
            </div>
          ) : (
            <div className="space-y-3">
              {filteredHistory.map((h) => {
                const expanded = expandedShiftId === h.id;
                const badge = diffBadge(h.difference);
                return (
                  <div key={h.id} className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setExpandedShiftId(expanded ? null : h.id)}
                      className="w-full p-4 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50 text-right transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-slate-100 text-[#102A43] flex items-center justify-center shrink-0">
                          <Archive className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="text-sm font-bold text-[#102A43] tabular-nums">
                            {h.date} · {h.shift_kind || h.cashier}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            الكاشير: {h.cashier} · {h.invoices_count} فاتورة
                            {h.closed_by ? ` · أغلقها: ${h.closed_by}` : ''}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="text-left">
                          <div className="text-sm font-bold text-[#102A43] tabular-nums">
                            {formatMoney(h.sales_total, divide100)}
                          </div>
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            إغلاق: {fmtTime(h.closed_at)}
                          </div>
                        </div>
                        <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${badge.cls}`}>
                          {badge.text}
                        </span>
                        {expanded ? (
                          <ChevronUp className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                    </button>

                    {expanded && (
                      <div className="border-t border-slate-100 p-4 bg-slate-50/70 space-y-4">
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                          <div className="bg-white rounded-xl border border-slate-200 p-2.5">
                            <div className="text-slate-500">افتتاحي</div>
                            <div className="font-bold text-slate-800 mt-0.5 tabular-nums">
                              {formatMoney(h.opening_cash, divide100)}
                            </div>
                          </div>
                          <div className="bg-white rounded-xl border border-slate-200 p-2.5">
                            <div className="text-slate-500">المبيعات النقدية</div>
                            <div className="font-bold text-emerald-700 mt-0.5 tabular-nums">
                              {formatMoney((h.by_payment?.cash || 0) + (h.by_payment?.partial || 0), divide100)}
                            </div>
                          </div>
                          <div className="bg-white rounded-xl border border-slate-200 p-2.5">
                            <div className="text-slate-500">المصروفات</div>
                            <div className="font-bold text-amber-700 mt-0.5 tabular-nums">
                              {formatMoney(h.expenditures, divide100)}
                            </div>
                          </div>
                          <div className="bg-white rounded-xl border border-slate-200 p-2.5">
                            <div className="text-slate-500">المتوقع</div>
                            <div className="font-bold text-slate-800 mt-0.5 tabular-nums">
                              {formatMoney(h.expected_cash, divide100)}
                            </div>
                          </div>
                          <div className="bg-white rounded-xl border border-slate-200 p-2.5">
                            <div className="text-slate-500">الفعلي</div>
                            <div className="font-bold text-[#102A43] mt-0.5 tabular-nums">
                              {formatMoney(h.closing_cash, divide100)}
                            </div>
                          </div>
                          <div className="bg-white rounded-xl border border-slate-200 p-2.5">
                            <div className="text-slate-500">الفرق</div>
                            <div
                              className={`font-bold mt-0.5 tabular-nums ${
                                Math.abs(h.difference) < 1
                                  ? 'text-emerald-700'
                                  : h.difference > 0
                                    ? 'text-sky-700'
                                    : 'text-red-600'
                              }`}
                            >
                              {h.difference > 0 ? '+' : ''}
                              {formatMoney(h.difference, divide100)}
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                          <div className="bg-white rounded-xl border border-slate-200 p-3 flex flex-wrap gap-x-5 gap-y-2">
                            <span className="text-slate-500">
                              كاش: <strong className="text-slate-800">{formatMoney(h.by_payment?.cash || 0, divide100)}</strong>
                            </span>
                            <span className="text-slate-500">
                              جزئي: <strong className="text-slate-800">{formatMoney(h.by_payment?.partial || 0, divide100)}</strong>
                            </span>
                            <span className="text-slate-500">
                              آجل: <strong className="text-slate-800">{formatMoney(h.by_payment?.deferred || 0, divide100)}</strong>
                            </span>
                            <span className="text-slate-500">
                              ملغاة: <strong className="text-red-600">{h.cancelled_count}</strong>
                            </span>
                          </div>
                          <div className="bg-white rounded-xl border border-slate-200 p-3 flex flex-wrap gap-x-5 gap-y-2">
                            <span className="text-slate-500">
                              طاولة: <strong className="text-slate-800">{formatMoney(h.by_type?.table || 0, divide100)}</strong>
                            </span>
                            <span className="text-slate-500">
                              سفري: <strong className="text-slate-800">{formatMoney(h.by_type?.takeaway || 0, divide100)}</strong>
                            </span>
                            <span className="text-slate-500">
                              توصيل: <strong className="text-slate-800">{formatMoney(h.by_type?.delivery || 0, divide100)}</strong>
                            </span>
                          </div>
                        </div>

                        {h.notes && (
                          <div className="bg-white rounded-xl border border-slate-200 p-3 text-xs text-slate-700">
                            <span className="font-bold text-slate-500">ملاحظات: </span>
                            {h.notes}
                          </div>
                        )}

                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedZShiftId(h.id);
                              setTab('zreport');
                            }}
                            className="h-9 px-4 rounded-xl bg-[#102A43] hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5"
                          >
                            <FileBarChart2 className="w-3.5 h-3.5" />
                            <span>عرض Z-Report لهذه الوردية</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Z-REPORT */}
      {tab === 'zreport' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-2xl border border-slate-200 p-4">
            <div className="flex items-center gap-3">
              {selectedArchivedShift && (
                <button
                  type="button"
                  onClick={() => setSelectedZShiftId(null)}
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                  <span>عرض تقرير الوردية الحالية</span>
                </button>
              )}
              <div className="text-sm font-bold text-[#102A43]">
                {selectedArchivedShift
                  ? `Z-Report مؤرشف · ${selectedArchivedShift.date} (${selectedArchivedShift.shift_kind})`
                  : `Z-Report مباشر للوردية الحالية (${today})`}
              </div>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={handlePrintZReport}
              className="h-10 px-4 rounded-xl bg-[#102A43] hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-2 disabled:opacity-50"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة Z-Report</span>
            </button>
          </div>

          {/* Thermal Receipt Style Preview */}
          {(() => {
            const z = selectedArchivedShift;
            const zOpening = z ? z.opening_cash : currentStats.openingCash;
            const zCash = z ? z.by_payment?.cash || 0 : currentStats.cashSales;
            const zPartial = z ? z.by_payment?.partial || 0 : currentStats.partialPaid;
            const zDeferred = z ? z.by_payment?.deferred || 0 : currentStats.deferredTotal;
            const zExp = z ? z.expenditures : currentStats.expTotal;
            const zExpected = z ? z.expected_cash : currentStats.expectedCash;
            const zTotal = z ? z.sales_total : currentStats.collectedTotal;
            const zCount = z ? z.invoices_count : currentStats.activeCount;
            const zCancelled = z ? z.cancelled_count : currentStats.cancelledCount;
            const zCategories = z ? archivedCategories : currentStats.categories;

            return (
              <div className="max-w-md mx-auto bg-white border border-slate-300 rounded-xl shadow-sm p-5 space-y-4 text-xs">
                <div className="text-center border-b-2 border-dashed border-slate-300 pb-3 space-y-1">
                  <div className="text-lg font-extrabold text-[#102A43]">عالم الفواكه</div>
                  <div className="text-sm font-bold text-slate-700">تقرير إغلاق الوردية (Z-Report)</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    التاريخ: {z ? z.date : today} · الوردية: {z ? z.shift_kind : session.shift_kind || timedCashier().label}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    الكاشير: {z ? z.cashier : session.cashier_name || timedCashier().label}
                  </div>
                  {z && (
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      فتح: {fmtTime(z.opened_at)} · إغلاق: {fmtTime(z.closed_at)}
                    </div>
                  )}
                </div>

                {/* Cashbox Movement */}
                <div className="space-y-1.5 border-b border-dashed border-slate-300 pb-3">
                  <div className="font-bold text-[#102A43] mb-1">حركة الصندوق</div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">الرصيد الافتتاحي</span>
                    <span className="font-bold tabular-nums">{formatMoney(zOpening, divide100)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">مبيعات الكاش</span>
                    <span className="font-bold tabular-nums">{formatMoney(zCash, divide100)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">دفعات جزئية</span>
                    <span className="font-bold tabular-nums">{formatMoney(zPartial, divide100)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">المصروفات</span>
                    <span className="font-bold text-amber-700 tabular-nums">-{formatMoney(zExp, divide100)}</span>
                  </div>
                  {(isManager || Boolean(z)) && (
                    <div className="flex justify-between pt-1.5 border-t border-slate-200 font-bold text-[#102A43]">
                      <span>المتوقع في الدرج</span>
                      <span className="tabular-nums">{formatMoney(zExpected, divide100)}</span>
                    </div>
                  )}
                  {z && (
                    <>
                      <div className="flex justify-between font-bold">
                        <span>الفعلي (الجرد)</span>
                        <span className="tabular-nums">{formatMoney(z.closing_cash, divide100)}</span>
                      </div>
                      <div className="flex justify-between font-bold">
                        <span>الفرق</span>
                        <span
                          className={`tabular-nums ${
                            Math.abs(z.difference) < 1
                              ? 'text-emerald-700'
                              : z.difference > 0
                                ? 'text-sky-700'
                                : 'text-red-600'
                          }`}
                        >
                          {z.difference > 0 ? '+' : ''}
                          {formatMoney(z.difference, divide100)}
                        </span>
                      </div>
                    </>
                  )}
                </div>

                {/* Sales Summary */}
                <div className="space-y-1.5 border-b border-dashed border-slate-300 pb-3">
                  <div className="font-bold text-[#102A43] mb-1">ملخص المبيعات</div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">إجمالي المبيعات (المحصل)</span>
                    <span className="font-bold tabular-nums">{formatMoney(zTotal, divide100)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">عدد الفواتير الفعالة</span>
                    <span className="font-bold tabular-nums">{zCount}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">الفواتير الملغاة</span>
                    <span className="font-bold text-red-600 tabular-nums">{zCancelled}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">غير محصل / آجل</span>
                    <span className="font-bold text-red-600 tabular-nums">{formatMoney(zDeferred, divide100)}</span>
                  </div>
                </div>

                {/* Service Breakdown */}
                <div className="space-y-1.5 border-b border-dashed border-slate-300 pb-3">
                  <div className="font-bold text-[#102A43] mb-1">توزيع أنواع الخدمة</div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">طاولة</span>
                    <span className="font-bold tabular-nums">
                      {formatMoney(z ? z.by_type?.table || 0 : currentStats.byType.dinein.total, divide100)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">سفري</span>
                    <span className="font-bold tabular-nums">
                      {formatMoney(z ? z.by_type?.takeaway || 0 : currentStats.byType.takeaway.total, divide100)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">توصيل</span>
                    <span className="font-bold tabular-nums">
                      {formatMoney(z ? z.by_type?.delivery || 0 : currentStats.byType.delivery.total, divide100)}
                    </span>
                  </div>
                </div>

                {/* Items by Category */}
                <div className="space-y-2 border-b border-dashed border-slate-300 pb-3">
                  <div className="font-bold text-[#102A43]">الأصناف المباعة حسب التصنيف</div>
                  {zCategories.length === 0 ? (
                    <div className="text-slate-400 text-center py-2">لا توجد أصناف مسجلة</div>
                  ) : (
                    zCategories.map((cat) => (
                      <div key={cat.name} className="space-y-1">
                        <div className="flex justify-between bg-slate-100 px-2 py-1 rounded font-bold text-[#102A43]">
                          <span>
                            {cat.name} ({cat.qty})
                          </span>
                          <span className="tabular-nums">{formatMoney(cat.total, divide100)}</span>
                        </div>
                        <div className="pr-2 space-y-0.5">
                          {cat.items.map((it) => (
                            <div key={it.name} className="flex justify-between text-[11px] text-slate-600">
                              <span>
                                {it.name} × {it.qty}
                              </span>
                              <span className="tabular-nums">{formatNum(it.total, divide100)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* Signatures */}
                <div className="grid grid-cols-2 gap-6 pt-4 text-center text-[11px] text-slate-500">
                  <div>
                    <div className="border-b border-slate-400 h-8 mb-1" />
                    <span>توقيع الكاشير</span>
                  </div>
                  <div>
                    <div className="border-b border-slate-400 h-8 mb-1" />
                    <span>توقيع المدير</span>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* MODAL: Open Cashbox */}
      {openCashboxModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <form
            onSubmit={handleSubmitOpenCashbox}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#102A43]">فتح الصندوق</h3>
              <button
                type="button"
                onClick={() => setOpenCashboxModal(false)}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1.5">المبلغ الافتتاحي في الدرج</label>
              <input
                type="number"
                min="0"
                step="any"
                autoFocus
                value={openingCashInput}
                onChange={(e) => setOpeningCashInput(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-base font-bold tabular-nums focus:outline-none focus:border-[#102A43]"
              />
              <div className="flex flex-wrap gap-2 mt-2.5">
                {openingPresets.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setOpeningCashInput(String(p))}
                    className="h-8 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold tabular-nums"
                  >
                    {formatNum(p, divide100)}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setOpenCashboxModal(false)}
                className="h-10 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-10 px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold disabled:opacity-50"
              >
                تأكيد فتح الصندوق
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Close Cashbox Confirm */}
      {closeCashboxConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-bold text-[#102A43]">إغلاق الصندوق</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              هل تريد إغلاق الصندوق الآن؟ يمكنك إعادة فتحه في أي وقت أو إغلاق الوردية كاملة لجرد الدرج وحفظ التقرير.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCloseCashboxConfirm(false)}
                className="h-9 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmCloseCashbox}
                className="h-9 px-4 rounded-xl bg-[#102A43] hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-50"
              >
                نعم، أغلق الصندوق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Close Shift (Blind Close for Cashier / Summary Close for Manager) */}
      {closeShiftModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <form
            onSubmit={handleSubmitCloseShift}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#102A43]">
                {hideExpectedForClose ? 'إغلاق الوردية (جرد أعمى)' : 'إغلاق الوردية'}
              </h3>
              <button
                type="button"
                onClick={() => setCloseShiftModal(false)}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isManager && (
              <label className="flex items-center gap-2 text-xs font-bold text-slate-700 bg-slate-50 rounded-xl p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={managerBlindMode}
                  onChange={(e) => setManagerBlindMode(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>وضع الجرد الأعمى (إخفاء الكاش المتوقع حتى الحفظ)</span>
              </label>
            )}

            {!hideExpectedForClose && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">المبيعات المحصلة</span>
                  <span className="font-bold tabular-nums">{formatMoney(currentStats.collectedTotal, divide100)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">المصروفات</span>
                  <span className="font-bold text-amber-700 tabular-nums">
                    {formatMoney(currentStats.expTotal, divide100)}
                  </span>
                </div>
                <div className="flex justify-between pt-1.5 border-t border-slate-200 font-bold text-[#102A43]">
                  <span>كاش الدرج المتوقع</span>
                  <span className="tabular-nums">{formatMoney(currentStats.expectedCash, divide100)}</span>
                </div>
              </div>
            )}

            {hideExpectedForClose && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-800 leading-relaxed">
                أدخل المبلغ الفعلي الموجود حالياً داخل الدرج. سيُحسب الفرق ويُعرض لك فور تأكيد الإغلاق.
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1.5">
                المبلغ الفعلي في الدرج {hideExpectedForClose ? '*' : '(اختياري)'}
              </label>
              <input
                type="number"
                min="0"
                step="any"
                required={hideExpectedForClose}
                autoFocus
                value={countedCashInput}
                onChange={(e) => setCountedCashInput(e.target.value)}
                placeholder={hideExpectedForClose ? 'أدخل ناتج الجرد...' : String(currentStats.expectedCash)}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-base font-bold tabular-nums focus:outline-none focus:border-[#102A43]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1.5">ملاحظات الإغلاق (اختياري)</label>
              <textarea
                rows={2}
                value={closeNotes}
                onChange={(e) => setCloseNotes(e.target.value)}
                placeholder="مثال: تسليم العهدة للمدير..."
                className="w-full p-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#102A43]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCloseShiftModal(false)}
                className="h-10 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-10 px-5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50"
              >
                تأكيد إغلاق الوردية
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Blind Close Result */}
      {closeResult && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex flex-col items-center text-center gap-2">
              <div
                className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
                  Math.abs(closeResult.diff) < 1
                    ? 'bg-emerald-100 text-emerald-700'
                    : closeResult.diff > 0
                      ? 'bg-sky-100 text-sky-700'
                      : 'bg-red-100 text-red-700'
                }`}
              >
                {Math.abs(closeResult.diff) < 1 ? (
                  <CheckCircle2 className="w-6 h-6" />
                ) : closeResult.diff > 0 ? (
                  <TrendingUp className="w-6 h-6" />
                ) : (
                  <TrendingDown className="w-6 h-6" />
                )}
              </div>
              <h3 className="text-lg font-bold text-[#102A43]">نتيجة جرد الوردية</h3>
              <span className={`px-3 py-1 rounded-lg border text-xs font-bold ${diffBadge(closeResult.diff).cls}`}>
                {diffBadge(closeResult.diff).text}
              </span>
            </div>

            <div className="bg-slate-50 rounded-xl border border-slate-200 p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">الرصيد الافتتاحي</span>
                <span className="font-bold tabular-nums">{formatMoney(closeResult.base, divide100)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">مبيعات الكاش</span>
                <span className="font-bold tabular-nums">{formatMoney(closeResult.cashSales, divide100)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">دفعات جزئية</span>
                <span className="font-bold tabular-nums">{formatMoney(closeResult.partialPaid, divide100)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">المصروفات</span>
                <span className="font-bold text-amber-700 tabular-nums">-{formatMoney(closeResult.exps, divide100)}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200 text-sm font-bold">
                <span>المتوقع</span>
                <span className="tabular-nums">{formatMoney(closeResult.expected, divide100)}</span>
              </div>
              <div className="flex justify-between text-sm font-bold text-[#102A43]">
                <span>المعدود فعلياً</span>
                <span className="tabular-nums">{formatMoney(closeResult.counted, divide100)}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setCloseResult(null)}
              className="w-full h-10 rounded-xl bg-[#102A43] hover:bg-slate-800 text-white text-xs font-bold"
            >
              إغلاق
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
