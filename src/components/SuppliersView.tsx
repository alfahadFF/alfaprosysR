import { useMemo, useState } from 'react';
import { Plus, Printer, Search, Trash2, Edit3, X, Truck, Phone } from 'lucide-react';
import { type PrintJobRecord, type PurchaseRecord, type SupplierRecord, formatMoney } from '../shared/domain';
import { api } from '../lib/api';

interface SuppliersViewProps {
  suppliers: SupplierRecord[];
  purchases: PurchaseRecord[];
  divide100: boolean;
  onSuppliersChange: (suppliers: SupplierRecord[]) => void;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function SuppliersView({
  suppliers,
  purchases,
  divide100,
  onSuppliersChange,
  onOpenPrintPreview,
  onNotify,
}: SuppliersViewProps) {
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierRecord | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [materials, setMaterials] = useState('');
  const [prevBalance, setPrevBalance] = useState('0');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<SupplierRecord | null>(null);

  const purchasesBySupplier = useMemo(() => {
    const map: Record<string, { count: number; total: number }> = {};
    for (const p of purchases) {
      const key = String(p.supplier_name || '').trim().toLowerCase();
      if (!key) continue;
      if (!map[key]) map[key] = { count: 0, total: 0 };
      map[key].count += 1;
      map[key].total += Number(p.total) || 0;
    }
    return map;
  }, [purchases]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (!q) return true;
      const hay = `${s.name} ${s.phone || ''} ${s.materials || ''} ${s.category || ''} ${s.notes || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [suppliers, search]);

  const kpis = useMemo(() => {
    const totalPrev = suppliers.reduce((sum, s) => sum + (Number(s.previous_balance) || 0), 0);
    const totalLinkedPurchases = purchases.reduce((sum, p) => sum + (Number(p.total) || 0), 0);
    return { count: suppliers.length, totalPrev, totalLinkedPurchases };
  }, [suppliers, purchases]);

  function openAdd() {
    setEditing(null);
    setName('');
    setPhone('');
    setMaterials('');
    setPrevBalance('0');
    setNotes('');
    setModalOpen(true);
  }

  function openEdit(s: SupplierRecord) {
    setEditing(s);
    setName(s.name);
    setPhone(s.phone || '');
    setMaterials(s.materials || '');
    setPrevBalance(String(s.previous_balance ?? 0));
    setNotes(s.notes || '');
    setModalOpen(true);
  }

  async function handleSave() {
    if (!name.trim()) {
      onNotify('أدخل اسم المورد', 'err');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        phone: phone.trim(),
        materials: materials.trim(),
        previous_balance: Number(prevBalance) || 0,
        notes: notes.trim(),
      };
      if (editing) {
        const res = await api.updateSupplier(editing.id, payload);
        onSuppliersChange(res.suppliers);
        onNotify('تم تحديث بيانات المورد', 'ok');
      } else {
        const res = await api.createSupplier(payload);
        onSuppliersChange(res.suppliers);
        onNotify('تمت إضافة المورد بنجاح', 'ok');
      }
      setModalOpen(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حفظ المورد', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!confirmDelete) return;
    try {
      const res = await api.deleteSupplier(confirmDelete.id);
      onSuppliersChange(res.suppliers);
      setConfirmDelete(null);
      onNotify('تم حذف المورد', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حذف المورد', 'err');
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">الموردون</h2>
          <p className="text-xs text-slate-500 mt-0.5">إدارة الموردين والمواد والأرصدة السابقة والمشتريات المرتبطة</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await api.printDocument({
                  role: 'reports',
                  title: 'كشف الموردين والأرصدة',
                  sections: [
                    {
                      heading: 'الموردون المسجلون',
                      columns: ['المورد', 'الهاتف', 'المشتريات', 'رصيد سابق'],
                      rows: filtered.map((s) => {
                        const p = purchasesBySupplier[s.name.trim().toLowerCase()] || { count: 0, total: 0 };
                        return [
                          s.name,
                          s.phone || '—',
                          formatMoney(p.total, divide100),
                          formatMoney(s.previous_balance, divide100),
                        ];
                      }),
                    },
                  ],
                  totals: [
                    { label: 'عدد الموردين', value: String(kpis.count) },
                    { label: 'إجمالي الأرصدة السابقة', value: formatMoney(kpis.totalPrev, divide100) },
                    { label: 'إجمالي المشتريات', value: formatMoney(kpis.totalLinkedPurchases, divide100), highlight: true },
                  ],
                });
                onOpenPrintPreview(res.job);
                onNotify(res.job.status === 'sent' ? 'تم إرسال الكشف للطابعة' : 'تم تجهيز كشف الموردين', 'ok');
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
            <span>إضافة مورد</span>
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>عدد الموردين</span>
            <Truck className="w-4 h-4 text-[#102A43]" />
          </div>
          <div className="font-display text-2xl font-bold text-[#102A43] tabular-nums mt-1">{kpis.count}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">الأرصدة السابقة</div>
          <div className="font-display text-2xl font-bold text-amber-700 tabular-nums mt-1">
            {formatMoney(kpis.totalPrev, divide100)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">إجمالي المشتريات المسجّلة</div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {formatMoney(kpis.totalLinkedPurchases, divide100)}
          </div>
        </div>
      </div>

      {/* Search + Table */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
        <div className="relative max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث باسم المورد أو المواد أو الهاتف..."
            className="w-full h-9 pr-9 pl-3 border border-slate-300 rounded-xl text-xs"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <th className="py-3 px-3 font-bold">المورد</th>
                <th className="py-3 px-3 font-bold">الهاتف</th>
                <th className="py-3 px-3 font-bold">المواد المورّدة</th>
                <th className="py-3 px-3 font-bold">الرصيد السابق</th>
                <th className="py-3 px-3 font-bold">المشتريات المرتبطة</th>
                <th className="py-3 px-3 font-bold">ملاحظات</th>
                <th className="py-3 px-3 font-bold text-center w-24">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    لا يوجد موردون مسجّلون
                  </td>
                </tr>
              ) : (
                filtered.map((s) => {
                  const stats = purchasesBySupplier[s.name.trim().toLowerCase()] || { count: 0, total: 0 };
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-3 font-bold text-slate-900">{s.name}</td>
                      <td className="py-3 px-3 font-mono text-slate-600 whitespace-nowrap">
                        {s.phone ? (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="w-3 h-3 text-slate-400" />
                            {s.phone}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-700">{s.materials || s.category || '—'}</td>
                      <td className="py-3 px-3 font-mono font-bold text-amber-700 tabular-nums whitespace-nowrap">
                        {formatMoney(s.previous_balance || 0, divide100)}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className="font-mono font-bold text-[#102A43] tabular-nums">
                          {formatMoney(stats.total, divide100)}
                        </span>
                        <span className="text-[11px] text-slate-500 mr-1">({stats.count})</span>
                      </td>
                      <td className="py-3 px-3 text-slate-500">{s.notes || '—'}</td>
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(s)}
                            className="w-7 h-7 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(s)}
                            className="w-7 h-7 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 inline-flex items-center justify-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#102A43] text-white">
              <h3 className="text-sm font-bold">{editing ? 'تعديل بيانات المورد' : 'إضافة مورد جديد'}</h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">اسم المورد</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">رقم الهاتف</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الرصيد السابق (ل.س)</label>
                  <input
                    type="number"
                    value={prevBalance}
                    onChange={(e) => setPrevBalance(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">المواد المورّدة</label>
                <input
                  type="text"
                  value={materials}
                  onChange={(e) => setMaterials(e.target.value)}
                  placeholder="مثال: زيوت، بهارات، تعبئة وتغليف..."
                  className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">ملاحظات</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full p-3 border border-slate-300 rounded-xl text-xs resize-none"
                />
              </div>
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSave}
                  className="flex-1 h-10 bg-[#102A43] hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold"
                >
                  {saving ? 'جارٍ الحفظ...' : 'حفظ'}
                </button>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-10 px-4 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold"
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirm */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">تأكيد حذف المورد</h3>
            <p className="text-xs text-slate-600">
              هل تريد حذف المورد <span className="font-bold">{confirmDelete.name}</span>؟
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
