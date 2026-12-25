import { useMemo, useState } from 'react';
import { Plus, Printer, Search, Trash2, X, Banknote, ShoppingCart, Calendar, Filter } from 'lucide-react';
import {
  type ExpenditureRecord,
  type PrintJobRecord,
  type PurchaseRecord,
  businessDay,
  formatMoney,
} from '../shared/domain';
import { api } from '../lib/api';

interface ExpendituresViewProps {
  expenditures: ExpenditureRecord[];
  purchases: PurchaseRecord[];
  divide100: boolean;
  onRefresh: () => Promise<void> | void;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const EXPENSE_CATEGORIES = [
  'تشغيلية',
  'مواد غذائية',
  'مشتريات مواد',
  'رواتب وسلف',
  'إيجار',
  'كهرباء وماء',
  'صيانة',
  'توصيل ومواصلات',
  'تعبئة وتغليف',
  'منظفات',
  'أخرى',
];

export function ExpendituresView({
  expenditures,
  purchases,
  divide100,
  onRefresh,
  onOpenPrintPreview,
  onNotify,
}: ExpendituresViewProps) {
  const today = businessDay();
  const [tab, setTab] = useState<'expenses' | 'purchases'>('expenses');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [addOpen, setAddOpen] = useState(false);
  const [expCategory, setExpCategory] = useState('تشغيلية');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(today);
  const [expNote, setExpNote] = useState('');
  const [saving, setSaving] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState<ExpenditureRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const allCategories = useMemo(() => {
    const set = new Set<string>(EXPENSE_CATEGORIES);
    for (const e of expenditures) {
      if (e.category) set.add(e.category);
    }
    return Array.from(set);
  }, [expenditures]);

  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenditures
      .filter((e) => {
        if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
        if (fromDate && e.date < fromDate) return false;
        if (toDate && e.date > toDate) return false;
        if (q) {
          const hay = `${e.category} ${e.note || ''} ${e.date}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (b.created_at || b.date).localeCompare(a.created_at || a.date));
  }, [expenditures, search, categoryFilter, fromDate, toDate]);

  const filteredPurchases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return purchases
      .filter((p) => {
        if (fromDate && p.date < fromDate) return false;
        if (toDate && p.date > toDate) return false;
        if (q) {
          const hay = `${p.material_name} ${p.supplier_name || ''} ${p.note || ''} ${p.date}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (b.created_at || b.date).localeCompare(a.created_at || a.date));
  }, [purchases, search, fromDate, toDate]);

  const kpis = useMemo(() => {
    const todayExp = expenditures
      .filter((e) => e.date === today)
      .reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const totalExp = filteredExpenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const todayPurch = purchases
      .filter((p) => p.date === today)
      .reduce((s, p) => s + (Number(p.total) || 0), 0);
    const totalPurch = filteredPurchases.reduce((s, p) => s + (Number(p.total) || 0), 0);
    return { todayExp, totalExp, todayPurch, totalPurch };
  }, [expenditures, purchases, filteredExpenses, filteredPurchases, today]);

  async function handleAddExpense() {
    const amt = Number(expAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      onNotify('يرجى إدخال مبلغ صحيح أكبر من صفر', 'err');
      return;
    }
    setSaving(true);
    try {
      await api.createExpenditure({
        category: expCategory,
        amount: amt,
        date: expDate || today,
        note: expNote.trim(),
      });
      setExpAmount('');
      setExpNote('');
      setExpDate(today);
      setAddOpen(false);
      await onRefresh();
      onNotify('تم تسجيل المصروف بنجاح', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حفظ المصروف', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteExpense() {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      await api.deleteExpenditure(confirmDelete.id);
      setConfirmDelete(null);
      await onRefresh();
      onNotify('تم حذف المصروف بنجاح', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حذف المصروف', 'err');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">الصادرات والمصروفات</h2>
          <p className="text-xs text-slate-500 mt-0.5">متابعة المصروفات التشغيلية وسجل المشتريات المباشرة</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                const isExp = tab === 'expenses';
                const res = await api.printDocument({
                  role: 'reports',
                  title: isExp ? 'كشف الصادرات والمصروفات' : 'كشف المشتريات المباشرة',
                  subtitle: fromDate || toDate ? `من ${fromDate || 'البداية'} إلى ${toDate || 'اليوم'}` : 'كل الفترات',
                  sections: [
                    isExp
                      ? {
                          heading: 'المصروفات',
                          columns: ['التاريخ', 'التصنيف', 'الوصف', 'المبلغ'],
                          rows: filteredExpenses.slice(0, 150).map((e) => [
                            e.date,
                            e.category,
                            e.note || '—',
                            formatMoney(e.amount, divide100),
                          ]),
                        }
                      : {
                          heading: 'المشتريات',
                          columns: ['التاريخ', 'المادة', 'الكمية', 'الإجمالي'],
                          rows: filteredPurchases.slice(0, 150).map((p) => [
                            p.date,
                            p.material_name,
                            `${p.qty} ${p.unit || ''}`,
                            formatMoney(p.total, divide100),
                          ]),
                        },
                  ],
                  totals: [
                    {
                      label: isExp ? 'إجمالي المصروفات' : 'إجمالي المشتريات',
                      value: formatMoney(isExp ? kpis.totalExp : kpis.totalPurch, divide100),
                      highlight: true,
                    },
                  ],
                });
                onOpenPrintPreview(res.job);
                onNotify(res.job.status === 'sent' ? 'تم إرسال الكشف للطابعة' : 'تم تجهيز الكشف للمعاينة', 'ok');
              } catch (err) {
                onNotify(err instanceof Error ? err.message : 'تعذّرت الطباعة', 'err');
              }
            }}
            className="h-10 px-4 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة الكشف</span>
          </button>
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="h-10 px-4 bg-[#102A43] hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>تسجيل مصروف</span>
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>مصروفات اليوم</span>
            <Banknote className="w-4 h-4 text-red-600" />
          </div>
          <div className="font-display text-xl font-bold text-red-700 tabular-nums mt-1.5">
            {formatMoney(kpis.todayExp, divide100)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>إجمالي المصروفات (المعروضة)</span>
            <Filter className="w-4 h-4 text-slate-500" />
          </div>
          <div className="font-display text-xl font-bold text-[#102A43] tabular-nums mt-1.5">
            {formatMoney(kpis.totalExp, divide100)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">{filteredExpenses.length} حركة</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>مشتريات اليوم</span>
            <ShoppingCart className="w-4 h-4 text-amber-600" />
          </div>
          <div className="font-display text-xl font-bold text-amber-700 tabular-nums mt-1.5">
            {formatMoney(kpis.todayPurch, divide100)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>إجمالي الصادرات المعروضة</span>
            <Calendar className="w-4 h-4 text-teal-600" />
          </div>
          <div className="font-display text-xl font-bold text-slate-900 tabular-nums mt-1.5">
            {formatMoney(kpis.totalExp + kpis.totalPurch, divide100)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">{filteredPurchases.length} عملية شراء</div>
        </div>
      </div>

      {/* Tabs + Filters */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setTab('expenses')}
              className={`h-9 px-4 rounded-lg text-xs font-bold transition-colors ${
                tab === 'expenses' ? 'bg-[#102A43] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              المصروفات ({expenditures.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('purchases')}
              className={`h-9 px-4 rounded-lg text-xs font-bold transition-colors ${
                tab === 'purchases' ? 'bg-[#102A43] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              المشتريات المباشرة ({purchases.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث في البيان أو التصنيف..."
                className="h-9 pr-9 pl-3 border border-slate-300 rounded-xl text-xs w-52"
              />
            </div>
            {tab === 'expenses' && (
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-9 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
              >
                <option value="all">كل التصنيفات</option>
                {allCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-xl text-xs"
              title="من تاريخ"
            />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-xl text-xs"
              title="إلى تاريخ"
            />
            {(search || categoryFilter !== 'all' || fromDate || toDate) && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setCategoryFilter('all');
                  setFromDate('');
                  setToDate('');
                }}
                className="h-9 px-3 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 hover:bg-slate-100"
              >
                مسح
              </button>
            )}
          </div>
        </div>

        {/* Table */}
        {tab === 'expenses' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th className="py-3 px-3 font-bold">التاريخ</th>
                  <th className="py-3 px-3 font-bold">التصنيف</th>
                  <th className="py-3 px-3 font-bold">البيان / الملاحظة</th>
                  <th className="py-3 px-3 font-bold">الوردية</th>
                  <th className="py-3 px-3 font-bold">المبلغ</th>
                  <th className="py-3 px-3 font-bold text-center w-20">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredExpenses.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      لا توجد مصروفات مطابقة للتصفية الحالية
                    </td>
                  </tr>
                ) : (
                  filteredExpenses.map((e) => (
                    <tr key={e.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-3 font-mono text-slate-600 whitespace-nowrap">{e.date}</td>
                      <td className="py-3 px-3 font-bold text-slate-800 whitespace-nowrap">{e.category}</td>
                      <td className="py-3 px-3 text-slate-700">{e.note || '—'}</td>
                      <td className="py-3 px-3 text-slate-500 whitespace-nowrap">{e.cashier_key || 'إدارة'}</td>
                      <td className="py-3 px-3 font-mono font-bold text-red-700 tabular-nums whitespace-nowrap">
                        {formatMoney(e.amount, divide100)}
                      </td>
                      <td className="py-3 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(e)}
                          className="w-8 h-8 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 inline-flex items-center justify-center"
                          title="حذف المصروف"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th className="py-3 px-3 font-bold">التاريخ</th>
                  <th className="py-3 px-3 font-bold">المادة</th>
                  <th className="py-3 px-3 font-bold">الكمية</th>
                  <th className="py-3 px-3 font-bold">كلفة الوحدة</th>
                  <th className="py-3 px-3 font-bold">الإجمالي</th>
                  <th className="py-3 px-3 font-bold">المورد</th>
                  <th className="py-3 px-3 font-bold">ملاحظة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredPurchases.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-400">
                      لا توجد مشتريات مسجّلة حتى الآن
                    </td>
                  </tr>
                ) : (
                  filteredPurchases.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-3 font-mono text-slate-600 whitespace-nowrap">{p.date}</td>
                      <td className="py-3 px-3 font-bold text-slate-900">{p.material_name}</td>
                      <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap">
                        {p.qty} {p.unit}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap">
                        {p.unit_cost > 0 ? formatMoney(p.unit_cost, divide100) : '—'}
                      </td>
                      <td className="py-3 px-3 font-mono font-bold text-amber-700 tabular-nums whitespace-nowrap">
                        {p.total > 0 ? formatMoney(p.total, divide100) : '—'}
                      </td>
                      <td className="py-3 px-3 text-slate-700">{p.supplier_name || '—'}</td>
                      <td className="py-3 px-3 text-slate-500">{p.note || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add Expense Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#102A43] text-white">
              <h3 className="text-sm font-bold">تسجيل مصروف جديد</h3>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">التصنيف</label>
                <select
                  value={expCategory}
                  onChange={(e) => setExpCategory(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
                >
                  {EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">المبلغ (ل.س)</label>
                  <input
                    type="number"
                    min={1}
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    placeholder="0"
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">التاريخ</label>
                  <input
                    type="date"
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">البيان / الملاحظة</label>
                <textarea
                  rows={3}
                  value={expNote}
                  onChange={(e) => setExpNote(e.target.value)}
                  placeholder="تفاصيل المصروف..."
                  className="w-full p-3 border border-slate-300 rounded-xl text-xs resize-none"
                />
              </div>
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleAddExpense}
                  className="flex-1 h-10 bg-[#102A43] hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold"
                >
                  {saving ? 'جارٍ الحفظ...' : 'حفظ المصروف'}
                </button>
                <button
                  type="button"
                  onClick={() => setAddOpen(false)}
                  className="h-10 px-4 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-50"
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirm Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">تأكيد حذف المصروف</h3>
            <p className="text-xs text-slate-600">
              هل تريد حذف مصروف <span className="font-bold">{confirmDelete.category}</span> بقيمة{' '}
              <span className="font-mono font-bold text-red-700">{formatMoney(confirmDelete.amount, divide100)}</span>؟
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={handleDeleteExpense}
                className="flex-1 h-10 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold"
              >
                {deleting ? 'جارٍ الحذف...' : 'حذف نهائي'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="h-10 px-4 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold"
              >
                تراجع
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
