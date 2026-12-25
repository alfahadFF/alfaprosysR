import { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Trash2,
  X,
  Check,
  Edit3,
  FolderPlus,
  Eye,
  EyeOff,
} from 'lucide-react';
import {
  type Category,
  type MenuItem,
  formatMoney,
  sortMenuItems,
} from '../shared/domain';
import { api } from '../lib/api';

interface MenuAdminViewProps {
  categories: Category[];
  items: MenuItem[];
  divide100: boolean;
  onCatalogChanged: (categories: Category[], items: MenuItem[]) => void;
  onReloadCatalog: () => Promise<void>;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function MenuAdminView({
  categories,
  items,
  divide100,
  onCatalogChanged,
  onReloadCatalog,
  onNotify,
}: MenuAdminViewProps) {
  const [selectedCatId, setSelectedCatId] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [availFilter, setAvailFilter] = useState<'all' | 'available' | 'hidden'>('all');

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editCostManual, setEditCostManual] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  // Add item modal
  const [addItemOpen, setAddItemOpen] = useState(false);
  const [newItemCat, setNewItemCat] = useState(categories[0]?.id || '');
  const [newItemName, setNewItemName] = useState('');
  const [newItemPrice, setNewItemPrice] = useState('');
  const [newItemUnit, setNewItemUnit] = useState('قطعة');
  const [newItemBarcode, setNewItemBarcode] = useState('');
  const [newItemWeight, setNewItemWeight] = useState(false);
  const [creatingItem, setCreatingItem] = useState(false);

  // Add / manage category modal
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatIcon, setNewCatIcon] = useState('🍽️');
  const [savingCat, setSavingCat] = useState(false);

  // Delete item confirm
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<MenuItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = items.filter((item) => {
      if (selectedCatId !== 'all' && item.category_id !== selectedCatId) return false;
      if (availFilter === 'available' && !item.is_available) return false;
      if (availFilter === 'hidden' && item.is_available) return false;
      if (q) {
        const hay = `${item.name} ${item.category_name} ${item.barcode || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortMenuItems(list);
  }, [items, selectedCatId, search, availFilter]);

  const counts = useMemo(() => {
    const total = items.length;
    const available = items.filter((i) => i.is_available).length;
    const hidden = total - available;
    const activeCats = categories.filter((c) => c.is_active).length;
    return { total, available, hidden, activeCats };
  }, [items, categories]);

  function startEdit(item: MenuItem) {
    setEditingId(item.id);
    setEditName(item.name);
    setEditPrice(String(item.price ?? 0));
    setEditCostManual(String(item.cost_manual ?? 0));
  }

  async function saveEdit(item: MenuItem) {
    const price = Number(editPrice);
    const cost = Number(editCostManual || 0);
    if (!editName.trim()) {
      onNotify('اسم الصنف مطلوب', 'err');
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      onNotify('أدخل سعراً صحيحاً', 'err');
      return;
    }
    setSavingId(item.id);
    try {
      await api.updateItem(item.id, {
        name: editName.trim(),
        price,
        cost_manual: Number.isFinite(cost) && cost >= 0 ? cost : 0,
      });
      setEditingId(null);
      await onReloadCatalog();
      onNotify('تم تحديث الصنف بنجاح', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تحديث الصنف', 'err');
    } finally {
      setSavingId(null);
    }
  }

  async function toggleAvailability(item: MenuItem) {
    setSavingId(item.id);
    try {
      await api.updateItem(item.id, { is_available: !item.is_available });
      await onReloadCatalog();
      onNotify(item.is_available ? 'تم إخفاء الصنف من البيع' : 'تم تفعيل الصنف للبيع', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تغيير الحالة', 'err');
    } finally {
      setSavingId(null);
    }
  }

  async function handleCreateItem() {
    const catId = newItemCat || categories[0]?.id;
    const price = Number(newItemPrice);
    if (!catId) {
      onNotify('اختر تصنيفاً أولاً', 'err');
      return;
    }
    if (!newItemName.trim()) {
      onNotify('أدخل اسم الصنف', 'err');
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      onNotify('أدخل سعراً صحيحاً', 'err');
      return;
    }
    setCreatingItem(true);
    try {
      await api.createItem({
        category_id: catId,
        name: newItemName.trim(),
        price,
        unit: newItemUnit.trim() || undefined,
        barcode: newItemBarcode.trim() || undefined,
        track_weight: newItemWeight,
      });
      setNewItemName('');
      setNewItemPrice('');
      setNewItemBarcode('');
      setNewItemWeight(false);
      setAddItemOpen(false);
      await onReloadCatalog();
      onNotify('تمت إضافة الصنف للمنيو', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر إضافة الصنف', 'err');
    } finally {
      setCreatingItem(false);
    }
  }

  async function handleDeleteItem() {
    if (!confirmDeleteItem) return;
    setDeleting(true);
    try {
      const res = await api.deleteItem(confirmDeleteItem.id);
      onCatalogChanged(res.categories, res.items);
      setConfirmDeleteItem(null);
      onNotify('تم حذف الصنف بنجاح', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حذف الصنف', 'err');
    } finally {
      setDeleting(false);
    }
  }

  async function handleCreateCategory() {
    if (!newCatName.trim()) {
      onNotify('أدخل اسم التصنيف', 'err');
      return;
    }
    setSavingCat(true);
    try {
      const res = await api.createCategory({ name: newCatName.trim(), icon: newCatIcon.trim() || '🍽️' });
      onCatalogChanged(res.categories, res.items);
      setNewCatName('');
      onNotify('تم إضافة التصنيف بنجاح', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر إضافة التصنيف', 'err');
    } finally {
      setSavingCat(false);
    }
  }

  async function toggleCategoryActive(cat: Category) {
    try {
      const res = await api.updateCategory(cat.id, { is_active: !cat.is_active });
      onCatalogChanged(res.categories, res.items);
      onNotify(cat.is_active ? 'تم إخفاء التصنيف' : 'تم تفعيل التصنيف', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تعديل التصنيف', 'err');
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">المنيو والأسعار</h2>
          <p className="text-xs text-slate-500 mt-0.5">إدارة التصنيفات والأصناف وأسعار البيع والتكاليف اليدوية</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCatModalOpen(true)}
            className="h-10 px-4 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <FolderPlus className="w-4 h-4" />
            <span>إدارة التصنيفات</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setNewItemCat(selectedCatId !== 'all' ? selectedCatId : categories[0]?.id || '');
              setAddItemOpen(true);
            }}
            className="h-10 px-4 bg-[#102A43] hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة صنف</span>
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">إجمالي الأصناف</div>
          <div className="font-display text-2xl font-bold text-[#102A43] tabular-nums mt-1">{counts.total}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">متاح للبيع</div>
          <div className="font-display text-2xl font-bold text-emerald-700 tabular-nums mt-1">{counts.available}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">موقوف / مخفي</div>
          <div className="font-display text-2xl font-bold text-amber-700 tabular-nums mt-1">{counts.hidden}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">التصنيفات النشطة</div>
          <div className="font-display text-2xl font-bold text-slate-800 tabular-nums mt-1">{counts.activeCats}</div>
        </div>
      </div>

      {/* Category Chips + Search */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedCatId('all')}
            className={`h-8 px-3 rounded-lg text-xs font-bold transition-colors ${
              selectedCatId === 'all'
                ? 'bg-[#102A43] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            الكل ({items.length})
          </button>
          {categories.map((cat) => {
            const count = items.filter((i) => i.category_id === cat.id).length;
            const active = selectedCatId === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCatId(cat.id)}
                className={`h-8 px-3 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 ${
                  active
                    ? 'bg-[#102A43] text-white'
                    : cat.is_active
                      ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      : 'bg-red-50 text-red-700 border border-red-200'
                }`}
              >
                <span>{cat.icon}</span>
                <span>{cat.name}</span>
                <span className="opacity-70">({count})</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم الصنف أو التصنيف أو الباركود..."
              className="w-full h-9 pr-9 pl-3 border border-slate-300 rounded-xl text-xs"
            />
          </div>
          <div className="flex items-center gap-2">
            <select
              value={availFilter}
              onChange={(e) => setAvailFilter(e.target.value as 'all' | 'available' | 'hidden')}
              className="h-9 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
            >
              <option value="all">كل الحالات</option>
              <option value="available">متاح فقط</option>
              <option value="hidden">مخفي فقط</option>
            </select>
            <span className="text-xs text-slate-500 font-bold tabular-nums">{filteredItems.length} صنف</span>
          </div>
        </div>

        {/* Items Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <th className="py-3 px-3 font-bold">الصنف</th>
                <th className="py-3 px-3 font-bold">التصنيف</th>
                <th className="py-3 px-3 font-bold">سعر البيع</th>
                <th className="py-3 px-3 font-bold">التكلفة اليدوية</th>
                <th className="py-3 px-3 font-bold">الحالة</th>
                <th className="py-3 px-3 font-bold text-center w-36">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    لا توجد أصناف مطابقة للبحث
                  </td>
                </tr>
              ) : (
                filteredItems.map((item) => {
                  const isEditing = editingId === item.id;
                  return (
                    <tr key={item.id} className={`hover:bg-slate-50/80 ${!item.is_available ? 'opacity-65' : ''}`}>
                      <td className="py-2.5 px-3">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="h-8 px-2.5 border border-sky-400 rounded-lg text-xs font-bold w-full max-w-xs"
                          />
                        ) : (
                          <div className="font-bold text-slate-900">{item.name}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{item.category_name}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {isEditing ? (
                          <input
                            type="number"
                            min={0}
                            value={editPrice}
                            onChange={(e) => setEditPrice(e.target.value)}
                            className="h-8 px-2 border border-sky-400 rounded-lg text-xs font-mono w-28"
                          />
                        ) : (
                          <span className="font-mono font-bold text-[#102A43] tabular-nums">
                            {formatMoney(item.price, divide100)}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {isEditing ? (
                          <input
                            type="number"
                            min={0}
                            value={editCostManual}
                            onChange={(e) => setEditCostManual(e.target.value)}
                            className="h-8 px-2 border border-sky-400 rounded-lg text-xs font-mono w-28"
                          />
                        ) : (
                          <span className="font-mono text-slate-600 tabular-nums">
                            {item.cost_manual ? formatMoney(item.cost_manual, divide100) : '—'}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={savingId === item.id}
                          onClick={() => toggleAvailability(item)}
                          className={`h-7 px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 ${
                            item.is_available
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                              : 'bg-slate-100 text-slate-600 border border-slate-300 hover:bg-slate-200'
                          }`}
                        >
                          {item.is_available ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                          <span>{item.is_available ? 'متاح' : 'مخفي'}</span>
                        </button>
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={savingId === item.id}
                              onClick={() => saveEdit(item)}
                              className="w-8 h-8 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 inline-flex items-center justify-center"
                              title="حفظ"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="w-8 h-8 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-100 inline-flex items-center justify-center"
                              title="إلغاء"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => startEdit(item)}
                              className="w-8 h-8 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center"
                              title="تعديل"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteItem(item)}
                              className="w-8 h-8 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 inline-flex items-center justify-center"
                              title="حذف"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Item Modal */}
      {addItemOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#102A43] text-white">
              <h3 className="text-sm font-bold">إضافة صنف جديد للمنيو</h3>
              <button
                type="button"
                onClick={() => setAddItemOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">التصنيف</label>
                <select
                  value={newItemCat}
                  onChange={(e) => setNewItemCat(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.icon} {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">اسم الصنف</label>
                <input
                  type="text"
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  placeholder="مثال: شاورما عربي دبل"
                  className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">السعر (ل.س)</label>
                  <input
                    type="number"
                    min={0}
                    value={newItemPrice}
                    onChange={(e) => setNewItemPrice(e.target.value)}
                    placeholder="0"
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">الوحدة</label>
                  <input
                    type="text"
                    value={newItemUnit}
                    onChange={(e) => setNewItemUnit(e.target.value)}
                    placeholder="قطعة / كيلو / وجبة"
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">باركود (اختياري)</label>
                  <input
                    type="text"
                    value={newItemBarcode}
                    onChange={(e) => setNewItemBarcode(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
                <label className="h-10 px-3 border border-slate-200 rounded-xl flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newItemWeight}
                    onChange={(e) => setNewItemWeight(e.target.checked)}
                    className="w-4 h-4 accent-[#102A43]"
                  />
                  <span>صنف بالوزن</span>
                </label>
              </div>
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={creatingItem}
                  onClick={handleCreateItem}
                  className="flex-1 h-10 bg-[#102A43] hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold"
                >
                  {creatingItem ? 'جارٍ الإضافة...' : 'إضافة الصنف'}
                </button>
                <button
                  type="button"
                  onClick={() => setAddItemOpen(false)}
                  className="h-10 px-4 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold"
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Manage Categories Modal */}
      {catModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#102A43] text-white">
              <h3 className="text-sm font-bold">إدارة تصنيفات المنيو</h3>
              <button
                type="button"
                onClick={() => setCatModalOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newCatIcon}
                  onChange={(e) => setNewCatIcon(e.target.value)}
                  className="w-14 h-10 text-center border border-slate-300 rounded-xl text-base"
                  placeholder="🍽️"
                />
                <input
                  type="text"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="اسم التصنيف الجديد..."
                  className="flex-1 h-10 px-3 border border-slate-300 rounded-xl text-xs"
                />
                <button
                  type="button"
                  disabled={savingCat}
                  onClick={handleCreateCategory}
                  className="h-10 px-4 bg-[#102A43] text-white rounded-xl text-xs font-bold hover:bg-slate-800 disabled:opacity-50"
                >
                  إضافة
                </button>
              </div>

              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {categories.map((cat) => (
                  <div key={cat.id} className="px-3 py-2.5 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 font-bold text-slate-800">
                      <span className="text-base">{cat.icon}</span>
                      <span>{cat.name}</span>
                      <span className="text-slate-400 font-normal">
                        ({items.filter((i) => i.category_id === cat.id).length} صنف)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleCategoryActive(cat)}
                      className={`h-7 px-3 rounded-lg font-bold ${
                        cat.is_active
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-red-50 text-red-700 border border-red-200'
                      }`}
                    >
                      {cat.is_active ? 'مفعّل' : 'مخفي'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Item Confirm */}
      {confirmDeleteItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">تأكيد حذف الصنف</h3>
            <p className="text-xs text-slate-600">
              هل تريد حذف الصنف <span className="font-bold">{confirmDeleteItem.name}</span> من المنيو؟
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={handleDeleteItem}
                className="flex-1 h-10 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold"
              >
                {deleting ? 'جارٍ الحذف...' : 'حذف نهائي'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteItem(null)}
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
