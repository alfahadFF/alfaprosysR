import { useMemo, useState } from 'react';
import { Search, Save, Calculator } from 'lucide-react';
import {
  type Category,
  type InventoryMaterial,
  type InvoiceRecord,
  type MenuItem,
  formatMoney,
} from '../shared/domain';
import { api } from '../lib/api';

interface CostsViewProps {
  categories: Category[];
  items: MenuItem[];
  materials: InventoryMaterial[];
  invoices: InvoiceRecord[];
  divide100: boolean;
  onReloadCatalog: () => Promise<void>;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

type EngClass = 'star' | 'plow' | 'puzzle' | 'dog' | 'none';

const ENG_LABELS: Record<EngClass, { label: string; cls: string }> = {
  star: { label: 'نجم ★', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  plow: { label: 'مبيعات عالية', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  puzzle: { label: 'ربح عالٍ', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  dog: { label: 'مراجعة', cls: 'bg-red-50 text-red-700 border-red-200' },
  none: { label: '—', cls: 'bg-slate-50 text-slate-500 border-slate-200' },
};

export function CostsView({
  categories,
  items,
  materials,
  invoices,
  divide100,
  onReloadCatalog,
  onNotify,
}: CostsViewProps) {
  const [catFilter, setCatFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [onlyNoCost, setOnlyNoCost] = useState(false);
  const [sortBy, setSortBy] = useState<'name' | 'margin_asc' | 'margin_desc' | 'sold_desc'>('margin_asc');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [modeInput, setModeInput] = useState<'auto' | 'manual'>('auto');
  const [saving, setSaving] = useState(false);

  // Reverse recipes from materials.recipe
  const recipeByItemId = useMemo(() => {
    const map: Record<string, Array<{ matName: string; unit: string; qty: number; costPerUnit: number; lineCost: number }>> = {};
    for (const m of materials) {
      const cpu = Number(m.cost_per_unit) || 0;
      for (const r of m.recipe || []) {
        if (!r.item_id) continue;
        if (!map[r.item_id]) map[r.item_id] = [];
        const q = Number(r.qty) || 0;
        map[r.item_id].push({
          matName: m.name,
          unit: m.unit,
          qty: q,
          costPerUnit: cpu,
          lineCost: q * cpu,
        });
      }
    }
    return map;
  }, [materials]);

  // Sold quantities from active non-cancelled invoices
  const soldByItemId = useMemo(() => {
    const map: Record<string, number> = {};
    for (const inv of invoices) {
      if (inv.status === 'cancelled') continue;
      for (const line of inv.items || []) {
        if (line.is_service || !line.item_id) continue;
        map[line.item_id] = (map[line.item_id] || 0) + (Number(line.qty) || 0);
      }
    }
    return map;
  }, [invoices]);

  const rows = useMemo(() => {
    const enriched = items.map((item) => {
      const recipeLines = recipeByItemId[item.id] || [];
      const recipeCost = recipeLines.reduce((s, l) => s + l.lineCost, 0);
      const manualCost = Number(item.cost_manual) || 0;
      const mode: 'auto' | 'manual' = item.cost_mode === 'manual' ? 'manual' : 'auto';
      const effectiveCost = mode === 'manual' ? manualCost : recipeCost > 0 ? recipeCost : manualCost;
      const price = Number(item.price) || 0;
      const profit = price - effectiveCost;
      const marginPct = price > 0 && effectiveCost > 0 ? (profit / price) * 100 : null;
      const soldQty = soldByItemId[item.id] || 0;
      return { item, recipeLines, recipeCost, manualCost, mode, effectiveCost, price, profit, marginPct, soldQty };
    });

    const withCost = enriched.filter((r) => r.effectiveCost > 0 && r.price > 0);
    const avgMargin =
      withCost.length > 0 ? withCost.reduce((s, r) => s + (r.marginPct || 0), 0) / withCost.length : 50;
    const avgSold =
      enriched.filter((r) => r.soldQty > 0).reduce((s, r) => s + r.soldQty, 0) /
      Math.max(1, enriched.filter((r) => r.soldQty > 0).length);

    return enriched.map((r) => {
      let eng: EngClass = 'none';
      if (r.effectiveCost > 0 && r.price > 0 && r.soldQty > 0) {
        const highMargin = (r.marginPct || 0) >= avgMargin;
        const highSold = r.soldQty >= avgSold;
        eng = highMargin && highSold ? 'star' : !highMargin && highSold ? 'plow' : highMargin && !highSold ? 'puzzle' : 'dog';
      }
      return { ...r, eng };
    });
  }, [items, recipeByItemId, soldByItemId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (catFilter !== 'all' && r.item.category_id !== catFilter) return false;
      if (onlyNoCost && r.effectiveCost > 0) return false;
      if (q && !`${r.item.name} ${r.item.category_name}`.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'name') return a.item.name.localeCompare(b.item.name, 'ar');
      if (sortBy === 'sold_desc') return b.soldQty - a.soldQty;
      if (sortBy === 'margin_desc') return (b.marginPct ?? -999) - (a.marginPct ?? -999);
      return (a.marginPct ?? 999) - (b.marginPct ?? 999);
    });
  }, [rows, catFilter, onlyNoCost, search, sortBy]);

  const selectedRow = useMemo(() => rows.find((r) => r.item.id === selectedId) || null, [rows, selectedId]);

  const kpis = useMemo(() => {
    const withCost = rows.filter((r) => r.effectiveCost > 0);
    const noCost = rows.length - withCost.length;
    const avgMargin =
      withCost.length > 0
        ? withCost.reduce((s, r) => s + (r.marginPct ?? 0), 0) / withCost.length
        : 0;
    const stars = rows.filter((r) => r.eng === 'star').length;
    return { withCost: withCost.length, noCost, avgMargin, stars };
  }, [rows]);

  function selectItem(item: MenuItem) {
    setSelectedId(item.id);
    setManualInput(String(item.cost_manual ?? 0));
    setModeInput(item.cost_mode === 'manual' ? 'manual' : 'auto');
  }

  async function saveCost() {
    if (!selectedRow) return;
    const val = Number(manualInput);
    if (!Number.isFinite(val) || val < 0) {
      onNotify('أدخل قيمة تكلفة صحيحة', 'err');
      return;
    }
    setSaving(true);
    try {
      await api.updateItem(selectedRow.item.id, {
        cost_manual: val,
        cost_mode: modeInput,
      });
      await onReloadCatalog();
      onNotify('تم حفظ إعدادات التكلفة للصنف', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حفظ التكلفة', 'err');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div>
        <h2 className="font-display text-2xl font-bold text-slate-900">التكاليف وهندسة المنيو</h2>
        <p className="text-xs text-slate-500 mt-0.5">مقارنة كلفة الوصفة مع الكلفة اليدوية وحساب هامش الربح لكل صنف</p>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">أصناف بتكلفة محسوبة</div>
          <div className="font-display text-2xl font-bold text-emerald-700 tabular-nums mt-1">{kpis.withCost}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">أصناف بدون تكلفة</div>
          <div className="font-display text-2xl font-bold text-amber-700 tabular-nums mt-1">{kpis.noCost}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">متوسط هامش الربح</div>
          <div className="font-display text-2xl font-bold text-[#102A43] tabular-nums mt-1">
            {kpis.avgMargin.toFixed(1)}%
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">الأصناف النجمة</div>
          <div className="font-display text-2xl font-bold text-sky-700 tabular-nums mt-1">{kpis.stars}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Table */}
        <div className="xl:col-span-2 bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث عن صنف..."
                className="w-full h-9 pr-9 pl-3 border border-slate-300 rounded-xl text-xs"
              />
            </div>
            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="h-9 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
            >
              <option value="all">كل التصنيفات</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="h-9 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
            >
              <option value="margin_asc">الأقل هامشاً</option>
              <option value="margin_desc">الأعلى هامشاً</option>
              <option value="sold_desc">الأكثر مبيعاً</option>
              <option value="name">الاسم</option>
            </select>
            <label className="h-9 px-3 border border-slate-200 rounded-xl flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyNoCost}
                onChange={(e) => setOnlyNoCost(e.target.checked)}
                className="accent-[#102A43]"
              />
              <span>بدون تكلفة</span>
            </label>
          </div>

          <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
            <table className="w-full text-right text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-3 px-3 font-bold">الصنف</th>
                  <th className="py-3 px-3 font-bold">السعر</th>
                  <th className="py-3 px-3 font-bold">الكلفة المعتمدة</th>
                  <th className="py-3 px-3 font-bold">الربح</th>
                  <th className="py-3 px-3 font-bold">الهامش</th>
                  <th className="py-3 px-3 font-bold">التصنيف الهندسي</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((r) => {
                  const selected = selectedId === r.item.id;
                  const badge = ENG_LABELS[r.eng];
                  return (
                    <tr
                      key={r.item.id}
                      onClick={() => selectItem(r.item)}
                      className={`cursor-pointer hover:bg-sky-50/50 ${selected ? 'bg-sky-50' : ''}`}
                    >
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900">{r.item.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {r.item.category_name} · بيع: {r.soldQty}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-[#102A43] tabular-nums whitespace-nowrap">
                        {formatMoney(r.price, divide100)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                        {r.effectiveCost > 0 ? (
                          <span>
                            {formatMoney(r.effectiveCost, divide100)}
                            <span className="text-[10px] text-slate-400 mr-1">
                              ({r.mode === 'manual' ? 'يدوي' : r.recipeCost > 0 ? 'وصفة' : 'يدوي'})
                            </span>
                          </span>
                        ) : (
                          <span className="text-amber-600">غير محددة</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold tabular-nums whitespace-nowrap">
                        <span className={r.effectiveCost > 0 ? (r.profit >= 0 ? 'text-emerald-700' : 'text-red-700') : 'text-slate-400'}>
                          {r.effectiveCost > 0 ? formatMoney(r.profit, divide100) : '—'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold tabular-nums whitespace-nowrap">
                        {r.marginPct !== null ? (
                          <span className={r.marginPct >= 40 ? 'text-emerald-700' : r.marginPct >= 20 ? 'text-amber-700' : 'text-red-700'}>
                            {r.marginPct.toFixed(1)}%
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Detail / Edit Panel */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 h-fit">
          <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
            <Calculator className="w-4 h-4 text-[#102A43]" />
            <span>تفاصيل تكلفة الصنف</span>
          </div>

          {!selectedRow ? (
            <div className="text-xs text-slate-400 py-10 text-center">
              اضغط على أي صنف من الجدول لعرض مكونات الوصفة وتعديل التكلفة
            </div>
          ) : (
            <div className="space-y-4">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="font-bold text-slate-900 text-sm">{selectedRow.item.name}</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  سعر البيع: <span className="font-mono font-bold text-[#102A43]">{formatMoney(selectedRow.price, divide100)}</span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-700">طريقة احتساب التكلفة</div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setModeInput('auto')}
                    className={`h-9 rounded-xl text-xs font-bold border ${
                      modeInput === 'auto'
                        ? 'bg-[#102A43] text-white border-[#102A43]'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    تلقائي (وصفة)
                  </button>
                  <button
                    type="button"
                    onClick={() => setModeInput('manual')}
                    className={`h-9 rounded-xl text-xs font-bold border ${
                      modeInput === 'manual'
                        ? 'bg-[#102A43] text-white border-[#102A43]'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    يدوي
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">التكلفة اليدوية (ل.س)</label>
                <input
                  type="number"
                  min={0}
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                />
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={saveCost}
                className="w-full h-10 bg-[#102A43] hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2"
              >
                <Save className="w-4 h-4" />
                <span>{saving ? 'جارٍ الحفظ...' : 'حفظ التكلفة'}</span>
              </button>

              <div className="border-t border-slate-200 pt-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                  <span>مكونات الوصفة من المخزون</span>
                  <span className="font-mono text-[#102A43]">
                    {formatMoney(selectedRow.recipeCost, divide100)}
                  </span>
                </div>
                {selectedRow.recipeLines.length === 0 ? (
                  <div className="text-[11px] text-slate-400">
                    لا توجد وصفة مربوطة بهذا الصنف في المخزون حالياً
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {selectedRow.recipeLines.map((rl, idx) => (
                      <div key={idx} className="py-1.5 flex items-center justify-between">
                        <span className="text-slate-700">
                          {rl.matName} ({rl.qty} {rl.unit})
                        </span>
                        <span className="font-mono font-bold text-slate-900">
                          {formatMoney(rl.lineCost, divide100)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
