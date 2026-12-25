import { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  X,
  ArrowLeftRight,
  ArrowDownCircle,
  ArrowUpCircle,
  ClipboardCheck,
  AlertTriangle,
  Warehouse,
  Printer,
} from 'lucide-react';
import {
  type InventoryLogEntry,
  type InventoryMaterial,
  type PrintJobRecord,
  WAREHOUSE_CATEGORIES,
  formatMoney,
  isWarehouseMaterial,
} from '../shared/domain';
import { api } from '../lib/api';

interface WarehouseViewProps {
  materials: InventoryMaterial[];
  logs: InventoryLogEntry[];
  divide100: boolean;
  onUpdated: (materials: InventoryMaterial[], logs: InventoryLogEntry[]) => void;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

type WhCategory = (typeof WAREHOUSE_CATEGORIES)[number];

function stripWarehousePrefix(cat: string): string {
  return String(cat || '').replace(/^مستودع\s*-\s*/, '').trim();
}

export function WarehouseView({
  materials,
  logs,
  divide100,
  onUpdated,
  onOpenPrintPreview,
  onNotify,
}: WarehouseViewProps) {
  const [tab, setTab] = useState<'items' | 'logs'>('items');
  const [catFilter, setCatFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  // Add item modal
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<WhCategory>(WAREHOUSE_CATEGORIES[0]);
  const [newUnit, setNewUnit] = useState('كغ');
  const [newQty, setNewQty] = useState('');
  const [newMinQty, setNewMinQty] = useState('0');
  const [newCost, setNewCost] = useState('0');
  const [savingAdd, setSavingAdd] = useState(false);

  // Move modal (in/out/stocktake)
  const [moveTarget, setMoveTarget] = useState<InventoryMaterial | null>(null);
  const [moveType, setMoveType] = useState<'in' | 'out' | 'stocktake'>('in');
  const [moveQty, setMoveQty] = useState('');
  const [moveNote, setMoveNote] = useState('');
  const [savingMove, setSavingMove] = useState(false);

  // Quick transfer to restaurant modal
  const [transferTarget, setTransferTarget] = useState<InventoryMaterial | null>(null);
  const [transferQty, setTransferQty] = useState('');
  const [transferNote, setTransferNote] = useState('');
  const [savingTransfer, setSavingTransfer] = useState(false);

  const whMaterials = useMemo(() => materials.filter((m) => isWarehouseMaterial(m)), [materials]);
  const whIds = useMemo(() => new Set(whMaterials.map((m) => m.id)), [whMaterials]);
  const whNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const m of whMaterials) map[m.id] = m.name;
    return map;
  }, [whMaterials]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return whMaterials.filter((m) => {
      const cleanCat = stripWarehousePrefix(m.category);
      if (catFilter !== 'all' && cleanCat !== catFilter) return false;
      if (q) {
        const hay = `${m.name} ${cleanCat} ${m.unit}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [whMaterials, catFilter, search]);

  const whLogs = useMemo(() => {
    return logs.filter((l) => (l.material_id && whIds.has(l.material_id)) || l.type === 'transfer');
  }, [logs, whIds]);

  const kpis = useMemo(() => {
    const totalCount = whMaterials.length;
    const lowStock = whMaterials.filter((m) => m.min_qty > 0 && m.qty <= m.min_qty).length;
    const totalValue = whMaterials.reduce((s, m) => s + Math.max(0, m.qty) * Math.max(0, m.cost_per_unit || 0), 0);
    return { totalCount, lowStock, totalValue };
  }, [whMaterials]);

  async function handleAddItem() {
    if (!newName.trim()) {
      onNotify('أدخل اسم المادة', 'err');
      return;
    }
    setSavingAdd(true);
    try {
      const res = await api.createWarehouseItem({
        name: newName.trim(),
        category: newCategory,
        unit: newUnit.trim() || 'كغ',
        qty: Number(newQty) || 0,
        min_qty: Number(newMinQty) || 0,
        cost_per_unit: Number(newCost) || 0,
      });
      onUpdated(res.materials, res.logs);
      setNewName('');
      setNewQty('');
      setNewMinQty('0');
      setNewCost('0');
      setAddOpen(false);
      onNotify('تمت إضافة المادة للمستودع', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر إضافة المادة', 'err');
    } finally {
      setSavingAdd(false);
    }
  }

  async function handleMove() {
    if (!moveTarget) return;
    const qty = Number(moveQty);
    if (!Number.isFinite(qty) || qty < 0 || (moveType !== 'stocktake' && qty <= 0)) {
      onNotify('أدخل كمية صحيحة', 'err');
      return;
    }
    setSavingMove(true);
    try {
      const res = await api.moveInventory({
        material_id: moveTarget.id,
        type: moveType,
        qty,
        note: moveNote.trim() || undefined,
      });
      onUpdated(res.materials, res.logs);
      setMoveTarget(null);
      setMoveQty('');
      setMoveNote('');
      onNotify('تم تسجيل حركة المستودع بنجاح', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تسجيل الحركة', 'err');
    } finally {
      setSavingMove(false);
    }
  }

  async function handleTransfer() {
    if (!transferTarget) return;
    const qty = Number(transferQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      onNotify('أدخل كمية ترحيل صحيحة', 'err');
      return;
    }
    setSavingTransfer(true);
    try {
      const cleanCat = stripWarehousePrefix(transferTarget.category);
      const validCat = (WAREHOUSE_CATEGORIES as readonly string[]).includes(cleanCat)
        ? cleanCat
        : 'أخرى';
      const res = await api.inputTransfer({
        source_id: transferTarget.id,
        target_category: validCat,
        qty,
        note: transferNote.trim() || undefined,
      });
      onUpdated(res.materials, res.logs);
      setTransferTarget(null);
      setTransferQty('');
      setTransferNote('');
      onNotify('تم الترحيل إلى مخزون المطعم بنجاح', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تنفيذ الترحيل', 'err');
    } finally {
      setSavingTransfer(false);
    }
  }

  function moveTypeLabel(type: InventoryLogEntry['type']) {
    switch (type) {
      case 'in':
        return 'إدخال';
      case 'out':
        return 'إخراج';
      case 'stocktake':
        return 'جرد';
      case 'transfer':
        return 'ترحيل للمطعم';
      default:
        return type;
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">المستودع الرئيسي</h2>
          <p className="text-xs text-slate-500 mt-0.5">مواد المستودع الأساسي المرتبط بالترحيل لمخزون المطعم</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await api.printDocument({
                  role: 'reports',
                  title: tab === 'items' ? 'جرد المستودع الرئيسي' : 'سجل حركات المستودع',
                  sections: [
                    tab === 'items'
                      ? {
                          heading: 'أرصدة المواد',
                          columns: ['المادة', 'التصنيف', 'الكمية', 'الحالة'],
                          rows: filteredItems.map((m) => [
                            m.name,
                            stripWarehousePrefix(m.category),
                            `${m.qty} ${m.unit}`,
                            m.min_qty > 0 && m.qty <= m.min_qty ? 'منخفض' : 'جيد',
                          ]),
                        }
                      : {
                          heading: 'آخر الحركات',
                          columns: ['التاريخ', 'المادة', 'النوع', 'الكمية'],
                          rows: whLogs.slice(0, 120).map((l) => [
                            l.date,
                            (l.material_id && whNameMap[l.material_id]) || '—',
                            moveTypeLabel(l.type),
                            String(l.qty),
                          ]),
                        },
                  ],
                  totals: [
                    { label: 'إجمالي المواد', value: String(kpis.totalCount) },
                    { label: 'مواد منخفضة', value: String(kpis.lowStock) },
                    { label: 'قيمة المستودع التقديرية', value: formatMoney(kpis.totalValue, divide100), highlight: true },
                  ],
                });
                onOpenPrintPreview(res.job);
                onNotify(res.job.status === 'sent' ? 'تم إرسال الجرد للطابعة' : 'تم تجهيز جرد المستودع', 'ok');
              } catch (err) {
                onNotify(err instanceof Error ? err.message : 'تعذّرت الطباعة', 'err');
              }
            }}
            className="h-10 px-4 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة الجرد</span>
          </button>
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="h-10 px-4 bg-[#102A43] hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة مادة للمستودع</span>
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>إجمالي مواد المستودع</span>
            <Warehouse className="w-4 h-4 text-[#102A43]" />
          </div>
          <div className="font-display text-2xl font-bold text-[#102A43] tabular-nums mt-1">{kpis.totalCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>مواد قاربت على النفاد</span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <div className="font-display text-2xl font-bold text-amber-700 tabular-nums mt-1">{kpis.lowStock}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">القيمة التقديرية للمخزون</div>
          <div className="font-display text-2xl font-bold text-emerald-700 tabular-nums mt-1">
            {formatMoney(kpis.totalValue, divide100)}
          </div>
        </div>
      </div>

      {/* Main Panel */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setTab('items')}
              className={`h-9 px-4 rounded-lg text-xs font-bold ${
                tab === 'items' ? 'bg-[#102A43] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              مواد المستودع ({whMaterials.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('logs')}
              className={`h-9 px-4 rounded-lg text-xs font-bold ${
                tab === 'logs' ? 'bg-[#102A43] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              سجل الحركات ({whLogs.length})
            </button>
          </div>

          {tab === 'items' && (
            <div className="relative min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث عن مادة في المستودع..."
                className="w-full h-9 pr-9 pl-3 border border-slate-300 rounded-xl text-xs"
              />
            </div>
          )}
        </div>

        {tab === 'items' && (
          <>
            {/* Strictly the 6 warehouse categories */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setCatFilter('all')}
                className={`h-8 px-3 rounded-lg text-xs font-bold ${
                  catFilter === 'all' ? 'bg-[#102A43] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                الكل ({whMaterials.length})
              </button>
              {WAREHOUSE_CATEGORIES.map((cat) => {
                const count = whMaterials.filter((m) => stripWarehousePrefix(m.category) === cat).length;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCatFilter(cat)}
                    className={`h-8 px-3 rounded-lg text-xs font-bold ${
                      catFilter === cat ? 'bg-[#102A43] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {cat} ({count})
                  </button>
                );
              })}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <th className="py-3 px-3 font-bold">المادة</th>
                    <th className="py-3 px-3 font-bold">التصنيف</th>
                    <th className="py-3 px-3 font-bold">الرصيد</th>
                    <th className="py-3 px-3 font-bold">حد التنبيه</th>
                    <th className="py-3 px-3 font-bold">كلفة الوحدة</th>
                    <th className="py-3 px-3 font-bold text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        لا توجد مواد في المستودع ضمن هذا التصنيف
                      </td>
                    </tr>
                  ) : (
                    filteredItems.map((m) => {
                      const low = m.min_qty > 0 && m.qty <= m.min_qty;
                      return (
                        <tr key={m.id} className="hover:bg-slate-50/80">
                          <td className="py-3 px-3 font-bold text-slate-900">
                            {m.name}
                            {low && (
                              <span className="mr-2 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">
                                منخفض
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-slate-600">{stripWarehousePrefix(m.category)}</td>
                          <td className={`py-3 px-3 font-mono font-bold tabular-nums ${low ? 'text-amber-700' : 'text-[#102A43]'}`}>
                            {m.qty} {m.unit}
                          </td>
                          <td className="py-3 px-3 font-mono text-slate-500 tabular-nums">
                            {m.min_qty} {m.unit}
                          </td>
                          <td className="py-3 px-3 font-mono text-slate-700 tabular-nums">
                            {m.cost_per_unit > 0 ? formatMoney(m.cost_per_unit, divide100) : '—'}
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setMoveTarget(m);
                                  setMoveType('in');
                                  setMoveQty('');
                                  setMoveNote('');
                                }}
                                className="h-7 px-2 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 text-[11px] font-bold flex items-center gap-1"
                              >
                                <ArrowDownCircle className="w-3.5 h-3.5" />
                                <span>إدخال</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setMoveTarget(m);
                                  setMoveType('out');
                                  setMoveQty('');
                                  setMoveNote('');
                                }}
                                className="h-7 px-2 rounded-lg bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 text-[11px] font-bold flex items-center gap-1"
                              >
                                <ArrowUpCircle className="w-3.5 h-3.5" />
                                <span>إخراج</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setMoveTarget(m);
                                  setMoveType('stocktake');
                                  setMoveQty(String(m.qty));
                                  setMoveNote('');
                                }}
                                className="h-7 px-2 rounded-lg bg-slate-100 text-slate-700 border border-slate-300 hover:bg-slate-200 text-[11px] font-bold flex items-center gap-1"
                              >
                                <ClipboardCheck className="w-3.5 h-3.5" />
                                <span>جرد</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setTransferTarget(m);
                                  setTransferQty('');
                                  setTransferNote('');
                                }}
                                className="h-7 px-2.5 rounded-lg bg-teal-700 text-white hover:bg-teal-800 text-[11px] font-bold flex items-center gap-1"
                              >
                                <ArrowLeftRight className="w-3.5 h-3.5" />
                                <span>ترحيل</span>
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
          </>
        )}

        {tab === 'logs' && (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th className="py-3 px-3 font-bold">التاريخ</th>
                  <th className="py-3 px-3 font-bold">المادة</th>
                  <th className="py-3 px-3 font-bold">النوع</th>
                  <th className="py-3 px-3 font-bold">الكمية</th>
                  <th className="py-3 px-3 font-bold">ملاحظة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {whLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-400">
                      لا توجد حركات مسجّلة حتى الآن
                    </td>
                  </tr>
                ) : (
                  whLogs.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">{l.date}</td>
                      <td className="py-2.5 px-3 font-bold text-slate-900">
                        {l.material_id ? whNameMap[l.material_id] || l.material_id : '—'}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-slate-700">{moveTypeLabel(l.type)}</td>
                      <td className="py-2.5 px-3 font-mono tabular-nums">{l.qty}</td>
                      <td className="py-2.5 px-3 text-slate-500">{l.note || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add Warehouse Material Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#102A43] text-white">
              <h3 className="text-sm font-bold">إضافة مادة للمستودع الرئيسي</h3>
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
                <label className="block text-xs font-bold text-slate-700 mb-1.5">اسم المادة</label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="مثال: زيت نباتي"
                  className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">التصنيف</label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as WhCategory)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
                  >
                    {WAREHOUSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">الوحدة</label>
                  <input
                    type="text"
                    value={newUnit}
                    onChange={(e) => setNewUnit(e.target.value)}
                    placeholder="كغ / لتر / علبة"
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">الرصيد الابتدائي</label>
                  <input
                    type="number"
                    min={0}
                    value={newQty}
                    onChange={(e) => setNewQty(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">حد التنبيه</label>
                  <input
                    type="number"
                    min={0}
                    value={newMinQty}
                    onChange={(e) => setNewMinQty(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">كلفة الوحدة</label>
                  <input
                    type="number"
                    min={0}
                    value={newCost}
                    onChange={(e) => setNewCost(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingAdd}
                  onClick={handleAddItem}
                  className="flex-1 h-10 bg-[#102A43] hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold"
                >
                  {savingAdd ? 'جارٍ الحفظ...' : 'إضافة للمستودع'}
                </button>
                <button
                  type="button"
                  onClick={() => setAddOpen(false)}
                  className="h-10 px-4 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold"
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Move Modal */}
      {moveTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#102A43] text-white">
              <h3 className="text-sm font-bold">
                {moveType === 'in' ? 'إدخال للمستودع' : moveType === 'out' ? 'إخراج من المستودع' : 'جرد رصيد'}
              </h3>
              <button
                type="button"
                onClick={() => setMoveTarget(null)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="text-xs bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="font-bold text-slate-900">{moveTarget.name}</div>
                <div className="text-slate-500 mt-0.5 tabular-nums">
                  الرصيد الحالي: {moveTarget.qty} {moveTarget.unit}
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  {moveType === 'stocktake' ? 'الرصيد الفعلي الجديد' : 'الكمية'} ({moveTarget.unit})
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={moveQty}
                  onChange={(e) => setMoveQty(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">ملاحظة</label>
                <input
                  type="text"
                  value={moveNote}
                  onChange={(e) => setMoveNote(e.target.value)}
                  placeholder="سبب الحركة..."
                  className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingMove}
                  onClick={handleMove}
                  className="flex-1 h-10 bg-[#102A43] hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold"
                >
                  {savingMove ? 'جارٍ التسجيل...' : 'تأكيد'}
                </button>
                <button
                  type="button"
                  onClick={() => setMoveTarget(null)}
                  className="h-10 px-4 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold"
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Quick Transfer Modal */}
      {transferTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-teal-800 text-white">
              <h3 className="text-sm font-bold">ترحيل إلى مخزون المطعم</h3>
              <button
                type="button"
                onClick={() => setTransferTarget(null)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="text-xs bg-teal-50 border border-teal-200 rounded-xl p-3">
                <div className="font-bold text-teal-950">{transferTarget.name}</div>
                <div className="text-teal-800 mt-0.5 tabular-nums">
                  التصنيف: {stripWarehousePrefix(transferTarget.category)} · المتاح: {transferTarget.qty} {transferTarget.unit}
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">الكمية المراد ترحيلها ({transferTarget.unit})</label>
                <input
                  type="number"
                  min={0.01}
                  step="any"
                  value={transferQty}
                  onChange={(e) => setTransferQty(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">ملاحظة (اختياري)</label>
                <input
                  type="text"
                  value={transferNote}
                  onChange={(e) => setTransferNote(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingTransfer}
                  onClick={handleTransfer}
                  className="flex-1 h-10 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold"
                >
                  {savingTransfer ? 'جارٍ الترحيل...' : 'تنفيذ الترحيل'}
                </button>
                <button
                  type="button"
                  onClick={() => setTransferTarget(null)}
                  className="h-10 px-4 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold"
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
