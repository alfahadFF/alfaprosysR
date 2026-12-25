import { Fragment, useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Trash2,
  Edit3,
  X,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  FileSignature,
  Printer,
} from 'lucide-react';
import {
  type ContractInstallment,
  type ContractItem,
  type ContractRecord,
  type PrintJobRecord,
  businessDay,
  formatMoney,
} from '../shared/domain';
import { api } from '../lib/api';

interface ContractsViewProps {
  contracts: ContractRecord[];
  divide100: boolean;
  onContractsChange: (contracts: ContractRecord[]) => void;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const TYPE_LABELS: Record<ContractRecord['type'], string> = {
  daily: 'يومي',
  weekly: 'أسبوعي',
  monthly: 'شهري',
  custom: 'مخصص',
};

const STATUS_LABELS: Record<ContractRecord['status'], string> = {
  active: 'نشط',
  paused: 'معلّق',
  expired: 'منتهي',
  cancelled: 'ملغى',
};

const STATUS_CLASSES: Record<ContractRecord['status'], string> = {
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  paused: 'bg-amber-50 text-amber-800 border-amber-200',
  expired: 'bg-slate-100 text-slate-600 border-slate-300',
  cancelled: 'bg-red-50 text-red-700 border-red-200',
};

export function ContractsView({
  contracts,
  divide100,
  onContractsChange,
  onOpenPrintPreview,
  onNotify,
}: ContractsViewProps) {
  const today = businessDay();
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Add/Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ContractRecord | null>(null);
  const [clientName, setClientName] = useState('');
  const [phone, setPhone] = useState('');
  const [type, setType] = useState<ContractRecord['type']>('monthly');
  const [status, setStatus] = useState<ContractRecord['status']>('active');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState('');
  const [totalValue, setTotalValue] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<ContractItem[]>([]);
  const [installments, setInstallments] = useState<ContractInstallment[]>([]);
  const [saving, setSaving] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState<ContractRecord | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contracts.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (q) {
        const hay = `${c.client_name} ${c.phone || ''} ${c.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [contracts, statusFilter, search]);

  const kpis = useMemo(() => {
    const active = contracts.filter((c) => c.status === 'active').length;
    const totalVal = contracts.reduce((s, c) => s + (Number(c.total_value) || 0), 0);
    let pending = 0;
    let overdue = 0;
    for (const c of contracts) {
      if (c.status === 'cancelled') continue;
      for (const inst of c.installments || []) {
        if (!inst.paid) {
          pending += Number(inst.amount) || 0;
          if (inst.due_date && inst.due_date < today) overdue += 1;
        }
      }
    }
    return { active, totalVal, pending, overdue };
  }, [contracts, today]);

  function openAdd() {
    setEditing(null);
    setClientName('');
    setPhone('');
    setType('monthly');
    setStatus('active');
    setStartDate(today);
    setEndDate('');
    setTotalValue('');
    setNotes('');
    setItems([]);
    setInstallments([]);
    setModalOpen(true);
  }

  function openEdit(c: ContractRecord) {
    setEditing(c);
    setClientName(c.client_name);
    setPhone(c.phone || '');
    setType(c.type);
    setStatus(c.status);
    setStartDate(c.start_date || today);
    setEndDate(c.end_date || '');
    setTotalValue(String(c.total_value ?? 0));
    setNotes(c.notes || '');
    setItems(c.items ? [...c.items] : []);
    setInstallments(c.installments ? [...c.installments] : []);
    setModalOpen(true);
  }

  function addItemRow() {
    setItems((prev) => [
      ...prev,
      { id: `ci_${Date.now()}_${prev.length}`, name: '', qty: 1, price: 0 },
    ]);
  }

  function addInstallmentRow() {
    setInstallments((prev) => [
      ...prev,
      {
        id: `in_${Date.now()}_${prev.length}`,
        title: `قسط ${prev.length + 1}`,
        amount: 0,
        due_date: startDate || today,
        paid: false,
      },
    ]);
  }

  async function handleSave() {
    if (!clientName.trim()) {
      onNotify('أدخل اسم العميل / الجهة المتعاقدة', 'err');
      return;
    }
    const cleanItems = items.filter((i) => i.name.trim());
    const cleanInsts = installments.filter((i) => Number(i.amount) > 0);
    const itemsSum = cleanItems.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.price) || 0), 0);
    const val = Number(totalValue) || itemsSum;
    setSaving(true);
    try {
      const payload = {
        client_name: clientName.trim(),
        phone: phone.trim(),
        type,
        status,
        start_date: startDate || today,
        end_date: endDate,
        total_value: val,
        notes: notes.trim(),
        items: cleanItems,
        installments: cleanInsts,
      };
      if (editing) {
        const res = await api.updateContract(editing.id, payload);
        onContractsChange(res.contracts);
        onNotify('تم تحديث العقد بنجاح', 'ok');
      } else {
        const res = await api.createContract(payload);
        onContractsChange(res.contracts);
        onNotify('تم إنشاء العقد بنجاح', 'ok');
      }
      setModalOpen(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حفظ العقد', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function handlePayInstallment(contractId: string, instId: string) {
    try {
      const res = await api.payContractInstallment(contractId, instId);
      onContractsChange(res.contracts);
      onNotify('تم تحصيل القسط بنجاح', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تحصيل القسط', 'err');
    }
  }

  async function handleDelete() {
    if (!confirmDelete) return;
    try {
      const res = await api.deleteContract(confirmDelete.id);
      onContractsChange(res.contracts);
      setConfirmDelete(null);
      onNotify('تم حذف العقد', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حذف العقد', 'err');
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">العقود والاتفاقيات</h2>
          <p className="text-xs text-slate-500 mt-0.5">عقود التوريد والاشتراكات وجدول الأقساط والدفعات</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await api.printDocument({
                  role: 'reports',
                  title: 'كشف العقود والأقساط',
                  subtitle: `بتاريخ ${today}`,
                  sections: [
                    {
                      heading: 'ملخص العقود',
                      columns: ['العميل', 'النوع', 'الحالة', 'القيمة'],
                      rows: filtered.map((c) => [
                        c.client_name,
                        TYPE_LABELS[c.type],
                        STATUS_LABELS[c.status],
                        formatMoney(c.total_value, divide100),
                      ]),
                    },
                    ...filtered
                      .filter((c) => (c.installments || []).length > 0)
                      .slice(0, 20)
                      .map((c) => ({
                        heading: `أقساط ${c.client_name}`,
                        columns: ['القسط', 'الاستحقاق', 'المبلغ', 'الحالة'],
                        rows: (c.installments || []).map((inst) => [
                          inst.title,
                          inst.due_date || '—',
                          formatMoney(inst.amount, divide100),
                          inst.paid ? 'مدفوع' : 'مستحق',
                        ]),
                      })),
                  ],
                  totals: [
                    { label: 'العقود النشطة', value: String(kpis.active) },
                    { label: 'القيمة الإجمالية', value: formatMoney(kpis.totalVal, divide100), highlight: true },
                    { label: 'الأقساط المستحقة', value: formatMoney(kpis.pending, divide100) },
                  ],
                });
                onOpenPrintPreview(res.job);
                onNotify(res.job.status === 'sent' ? 'تم إرسال الكشف للطابعة' : 'تم تجهيز كشف العقود', 'ok');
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
            onClick={openAdd}
            className="h-10 px-4 bg-[#102A43] hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة عقد</span>
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>العقود النشطة</span>
            <FileSignature className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="font-display text-2xl font-bold text-emerald-700 tabular-nums mt-1">{kpis.active}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">القيمة الإجمالية</div>
          <div className="font-display text-xl font-bold text-[#102A43] tabular-nums mt-1">
            {formatMoney(kpis.totalVal, divide100)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">أقساط مستحقة غير مدفوعة</div>
          <div className="font-display text-xl font-bold text-amber-700 tabular-nums mt-1">
            {formatMoney(kpis.pending, divide100)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">أقساط متأخرة عن الموعد</div>
          <div className="font-display text-2xl font-bold text-red-700 tabular-nums mt-1">{kpis.overdue}</div>
        </div>
      </div>

      {/* Filters + Table */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(['all', 'active', 'paused', 'expired', 'cancelled'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`h-8 px-3 rounded-lg text-xs font-bold ${
                  statusFilter === st ? 'bg-[#102A43] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {st === 'all' ? 'الكل' : STATUS_LABELS[st]}
              </button>
            ))}
          </div>
          <div className="relative min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم الجهة أو الهاتف..."
              className="w-full h-9 pr-9 pl-3 border border-slate-300 rounded-xl text-xs"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <th className="py-3 px-3 font-bold">الجهة / العميل</th>
                <th className="py-3 px-3 font-bold">النوع</th>
                <th className="py-3 px-3 font-bold">الفترة</th>
                <th className="py-3 px-3 font-bold">القيمة</th>
                <th className="py-3 px-3 font-bold">الأقساط</th>
                <th className="py-3 px-3 font-bold">الحالة</th>
                <th className="py-3 px-3 font-bold text-center w-24">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    لا توجد عقود مسجّلة
                  </td>
                </tr>
              ) : (
                filtered.map((c) => {
                  const isOpen = expandedId === c.id;
                  const paidCount = (c.installments || []).filter((i) => i.paid).length;
                  const totalInsts = (c.installments || []).length;
                  return (
                    <Fragment key={c.id}>
                      <tr className="hover:bg-slate-50/80">
                        <td className="py-3 px-3">
                          <button
                            type="button"
                            onClick={() => setExpandedId(isOpen ? null : c.id)}
                            className="font-bold text-slate-900 flex items-center gap-1.5"
                          >
                            {isOpen ? (
                              <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                            )}
                            <span>{c.client_name}</span>
                          </button>
                          {c.phone && <div className="text-[11px] font-mono text-slate-500 mr-5">{c.phone}</div>}
                        </td>
                        <td className="py-3 px-3 font-bold text-slate-700">{TYPE_LABELS[c.type]}</td>
                        <td className="py-3 px-3 font-mono text-slate-600 whitespace-nowrap">
                          {c.start_date || '—'} {c.end_date ? `→ ${c.end_date}` : ''}
                        </td>
                        <td className="py-3 px-3 font-mono font-bold text-[#102A43] tabular-nums whitespace-nowrap">
                          {formatMoney(c.total_value, divide100)}
                        </td>
                        <td className="py-3 px-3 text-slate-600 tabular-nums whitespace-nowrap">
                          {totalInsts > 0 ? `${paidCount} / ${totalInsts} مدفوع` : 'بدون أقساط'}
                        </td>
                        <td className="py-3 px-3">
                          <span className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border ${STATUS_CLASSES[c.status]}`}>
                            {STATUS_LABELS[c.status]}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEdit(c)}
                              className="w-7 h-7 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(c)}
                              className="w-7 h-7 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 inline-flex items-center justify-center"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isOpen && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={7} className="p-4">
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                              <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
                                <div className="text-xs font-bold text-slate-800">بنود العقد</div>
                                {(c.items || []).length === 0 ? (
                                  <div className="text-xs text-slate-400">لا توجد بنود محددة</div>
                                ) : (
                                  <div className="divide-y divide-slate-100 text-xs">
                                    {c.items.map((it) => (
                                      <div key={it.id} className="py-1.5 flex items-center justify-between">
                                        <span className="font-bold text-slate-800">
                                          {it.name} × {it.qty}
                                        </span>
                                        <span className="font-mono text-slate-700 tabular-nums">
                                          {formatMoney(it.qty * it.price, divide100)}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {c.notes && (
                                  <div className="text-[11px] text-slate-500 pt-2 border-t border-slate-100">
                                    ملاحظات: {c.notes}
                                  </div>
                                )}
                              </div>

                              <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
                                <div className="text-xs font-bold text-slate-800">جدول الأقساط</div>
                                {(c.installments || []).length === 0 ? (
                                  <div className="text-xs text-slate-400">لا توجد أقساط مجدولة</div>
                                ) : (
                                  <div className="divide-y divide-slate-100 text-xs">
                                    {c.installments.map((inst) => {
                                      const overdue = !inst.paid && inst.due_date && inst.due_date < today;
                                      return (
                                        <div key={inst.id} className="py-2 flex items-center justify-between gap-2">
                                          <div>
                                            <div className="font-bold text-slate-800">{inst.title}</div>
                                            <div className={`text-[11px] font-mono ${overdue ? 'text-red-600 font-bold' : 'text-slate-500'}`}>
                                              الاستحقاق: {inst.due_date || '—'} {overdue ? '(متأخر)' : ''}
                                            </div>
                                          </div>
                                          <div className="flex items-center gap-2">
                                            <span className="font-mono font-bold text-[#102A43] tabular-nums">
                                              {formatMoney(inst.amount, divide100)}
                                            </span>
                                            {inst.paid ? (
                                              <span className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold inline-flex items-center gap-1">
                                                <CheckCircle2 className="w-3 h-3" />
                                                مدفوع
                                              </span>
                                            ) : (
                                              <button
                                                type="button"
                                                onClick={() => handlePayInstallment(c.id, inst.id)}
                                                className="h-7 px-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold"
                                              >
                                                تحصيل
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Contract Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#102A43] text-white shrink-0">
              <h3 className="text-sm font-bold">{editing ? 'تعديل العقد' : 'إضافة عقد جديد'}</h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">اسم الجهة / العميل</label>
                  <input
                    type="text"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الهاتف</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">نوع العقد</label>
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value as ContractRecord['type'])}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
                  >
                    {(['daily', 'weekly', 'monthly', 'custom'] as const).map((t) => (
                      <option key={t} value={t}>
                        {TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الحالة</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as ContractRecord['status'])}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
                  >
                    {(['active', 'paused', 'expired', 'cancelled'] as const).map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">تاريخ البدء</label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full h-10 px-2 border border-slate-300 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">تاريخ الانتهاء</label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full h-10 px-2 border border-slate-300 rounded-xl text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">القيمة الإجمالية (ل.س)</label>
                  <input
                    type="number"
                    min={0}
                    value={totalValue}
                    onChange={(e) => setTotalValue(e.target.value)}
                    placeholder="تُحسب من البنود إذا تُركت فارغة"
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">ملاحظات</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
                  />
                </div>
              </div>

              {/* Items editor */}
              <div className="border border-slate-200 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">بنود العقد</span>
                  <button
                    type="button"
                    onClick={addItemRow}
                    className="text-xs font-bold text-[#102A43] hover:underline"
                  >
                    + إضافة بند
                  </button>
                </div>
                {items.map((it, idx) => (
                  <div key={it.id} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={it.name}
                      onChange={(e) =>
                        setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r)))
                      }
                      placeholder="اسم الصنف / الخدمة"
                      className="col-span-6 h-9 px-2.5 border border-slate-300 rounded-lg text-xs"
                    />
                    <input
                      type="number"
                      min={1}
                      value={it.qty}
                      onChange={(e) =>
                        setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, qty: Number(e.target.value) || 0 } : r)))
                      }
                      placeholder="الكمية"
                      className="col-span-2 h-9 px-2 border border-slate-300 rounded-lg text-xs font-mono"
                    />
                    <input
                      type="number"
                      min={0}
                      value={it.price}
                      onChange={(e) =>
                        setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, price: Number(e.target.value) || 0 } : r)))
                      }
                      placeholder="السعر"
                      className="col-span-3 h-9 px-2 border border-slate-300 rounded-lg text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 text-red-500 hover:text-red-700 flex justify-center"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Installments editor */}
              <div className="border border-slate-200 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">جدول الأقساط</span>
                  <button
                    type="button"
                    onClick={addInstallmentRow}
                    className="text-xs font-bold text-[#102A43] hover:underline"
                  >
                    + إضافة قسط
                  </button>
                </div>
                {installments.map((inst, idx) => (
                  <div key={inst.id} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={inst.title}
                      onChange={(e) =>
                        setInstallments((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, title: e.target.value } : r))
                        )
                      }
                      placeholder="عنوان القسط"
                      className="col-span-5 h-9 px-2.5 border border-slate-300 rounded-lg text-xs"
                    />
                    <input
                      type="number"
                      min={0}
                      value={inst.amount}
                      onChange={(e) =>
                        setInstallments((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, amount: Number(e.target.value) || 0 } : r))
                        )
                      }
                      placeholder="المبلغ"
                      className="col-span-3 h-9 px-2 border border-slate-300 rounded-lg text-xs font-mono"
                    />
                    <input
                      type="date"
                      value={inst.due_date}
                      onChange={(e) =>
                        setInstallments((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, due_date: e.target.value } : r))
                        )
                      }
                      className="col-span-3 h-9 px-2 border border-slate-300 rounded-lg text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setInstallments((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 text-red-500 hover:text-red-700 flex justify-center"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
            <div className="p-4 border-t border-slate-200 flex items-center gap-2 shrink-0 bg-slate-50">
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                className="flex-1 h-10 bg-[#102A43] hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold"
              >
                {saving ? 'جارٍ الحفظ...' : 'حفظ العقد'}
              </button>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="h-10 px-4 border border-slate-300 bg-white text-slate-700 rounded-xl text-xs font-bold"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirm */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">تأكيد حذف العقد</h3>
            <p className="text-xs text-slate-600">
              هل تريد حذف عقد <span className="font-bold">{confirmDelete.client_name}</span>؟
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDelete}
                className="flex-1 h-10 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold"
              >
                حذف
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
