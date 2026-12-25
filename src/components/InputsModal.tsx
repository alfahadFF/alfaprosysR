import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import {
  isWarehouseMaterial,
  type ExpenditureRecord,
  type InventoryLogEntry,
  type InventoryMaterial,
  type UserRole,
} from '../shared/domain';
import { api } from '../lib/api';

type InputsTab = 'transfer' | 'purchase' | 'expense';
type PurchaseGroupKey = 'produce' | 'poultry' | 'oils' | 'bread' | 'eggs' | 'cleaning' | 'other';

interface PurchaseGroupDef {
  key: PurchaseGroupKey;
  label: string;
  icon: string;
  items: string[];
  units: string[];
  defaultUnit: string;
}

const PURCHASE_GROUPS: PurchaseGroupDef[] = [
  {
    key: 'produce',
    label: 'خضار وفواكه',
    icon: '🥬',
    items: [
      'ملفوف',
      'جزر',
      'بصل',
      'ليمون',
      'بندورة',
      'خيار',
      'خس',
      'فلفل حلو',
      'نعنع',
      'ثوم مقشر',
      'بطاطا مقشرة',
      'موز',
      'منغا',
      'برتقال',
      'افوكادو',
      'رمان',
      'فريز',
      'توت',
    ],
    units: ['كغ', 'قطعة', 'ربطة', 'صندوق'],
    defaultUnit: 'كغ',
  },
  {
    key: 'poultry',
    label: 'دواجن ولحوم',
    icon: '🍗',
    items: ['دجاج بروستد', 'دبوس', 'جناح', 'دجاج شاورما', 'شرحات', 'لحمة مفرومة', 'سودة'],
    units: ['قطعة', 'كغ', 'كرتونة'],
    defaultUnit: 'قطعة',
  },
  {
    key: 'oils',
    label: 'زيوت',
    icon: '🛢️',
    items: ['زيت صويا بالتنكة', 'زيت نباتي بالتنكة'],
    units: ['تنكة', 'كغ', 'لتر'],
    defaultUnit: 'تنكة',
  },
  {
    key: 'bread',
    label: 'خبز',
    icon: '🥖',
    items: ['خبز سياحي كبير', 'خبز سياحي صغير', 'خبز سمون', 'خبز برغر', 'خبز شراك'],
    units: ['ربطة', 'قطعة'],
    defaultUnit: 'ربطة',
  },
  {
    key: 'eggs',
    label: 'بيض',
    icon: '🥚',
    items: ['بيض بالكرتون'],
    units: ['كرتون', 'بيضة'],
    defaultUnit: 'كرتون',
  },
  {
    key: 'cleaning',
    label: 'منظفات',
    icon: '🧴',
    items: ['منظفات', 'جافيل', 'سائل جلي', 'معقم', 'مسحوق غسيل', 'مناديل'],
    units: ['قطعة', 'كرتونة', 'غالون', 'كغ', 'لتر'],
    defaultUnit: 'قطعة',
  },
  {
    key: 'other',
    label: 'مواد أخرى',
    icon: '📦',
    items: [],
    units: ['قطعة', 'كغ', 'ربطة', 'كرتونة', 'لتر'],
    defaultUnit: 'كغ',
  },
];

const EXPENSE_GROUPS = [
  { key: 'salary', label: 'رواتب وسلف', icon: '👤' },
  { key: 'bills', label: 'فواتير', icon: '📄' },
  { key: 'fuel', label: 'محروقات', icon: '⛽' },
  { key: 'petty', label: 'نثريات', icon: '🧾' },
] as const;

function normalizeText(value: string): string {
  return String(value || '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/[ًٌٍَُِّْـ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function fmtQty(value: number): string {
  const n = Number(value) || 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

function parseArabicNum(value: string): number {
  if (!value || !value.trim()) return NaN;
  const normalized = value
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[,،\s]/g, '');
  const n = Number(normalized);
  return Number.isFinite(n) ? n : NaN;
}

function computeConversion(group: PurchaseGroupKey, unit: string, qty: number) {
  const q = Number(qty) || 0;
  if (group === 'oils' && unit === 'تنكة') {
    return { qty: q * 16, unit: 'كغ', factor: 16, text: `${fmtQty(q)} تنكة = ${fmtQty(q * 16)} كغ` };
  }
  if (group === 'eggs' && unit === 'كرتون') {
    return { qty: q * 30, unit: 'بيضة', factor: 30, text: `${fmtQty(q)} كرتون = ${fmtQty(q * 30)} بيضة` };
  }
  return { qty: q, unit, factor: 1, text: `${fmtQty(q)} ${unit}` };
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((v) => {
    const k = normalizeText(v);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

interface InputsModalProps {
  open: boolean;
  role: UserRole;
  materials?: InventoryMaterial[];
  onClose: () => void;
  onInventoryUpdated?: (nextMaterials: InventoryMaterial[], nextLogs: InventoryLogEntry[]) => void;
  onExpendituresUpdated?: (nextExpenditures: ExpenditureRecord[]) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function InputsModal({
  open,
  role,
  materials: initialMaterials,
  onClose,
  onInventoryUpdated,
  onExpendituresUpdated,
  onNotify,
}: InputsModalProps) {
  const defaultTab: InputsTab = role === 'manager' ? 'transfer' : 'purchase';
  const [tab, setTab] = useState<InputsTab>(defaultTab);
  const [materials, setMaterials] = useState<InventoryMaterial[]>(initialMaterials || []);
  const [loadingMats, setLoadingMats] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [statusKind, setStatusKind] = useState<'' | 'ok' | 'warn'>('');

const TRANSFER_CATEGORIES = [
  'مواد غذائية',
  'زيوت',
  'بهارات وتوابل',
  'تعبئة وتغليف',
  'منظفات',
  'أخرى',
] as const;

  // Transfer state
  const [transferName, setTransferName] = useState('');
  const [transferCategory, setTransferCategory] = useState<string>(TRANSFER_CATEGORIES[0]);
  const [transferQty, setTransferQty] = useState('');
  const [transferNote, setTransferNote] = useState('');

  // Purchase state
  const [purchaseGroupKey, setPurchaseGroupKey] = useState<PurchaseGroupKey>('produce');
  const [purchaseItem, setPurchaseItem] = useState('');
  const [purchaseUnit, setPurchaseUnit] = useState('كغ');
  const [purchaseQty, setPurchaseQty] = useState('');
  const [purchaseWeight, setPurchaseWeight] = useState('');
  const [purchaseCustomCat, setPurchaseCustomCat] = useState('');
  const [purchaseNote, setPurchaseNote] = useState('');

  // Expense state
  const [expenseCategoryKey, setExpenseCategoryKey] = useState('petty');
  const [expenseManual, setExpenseManual] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseTitle, setExpenseTitle] = useState('');
  const [expenseNote, setExpenseNote] = useState('');

  useEffect(() => {
    if (!open) return;
    setTab(role === 'manager' ? 'transfer' : 'purchase');
    setStatusText('');
    setStatusKind('');
    setLoadingMats(true);
    api
      .getInventory()
      .then((res) => {
        setMaterials(res.materials);
      })
      .catch(() => {
        // fallback to passed initial materials
        if (initialMaterials) setMaterials(initialMaterials);
      })
      .finally(() => setLoadingMats(false));
  }, [open, role]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const warehouseRows = useMemo(() => materials.filter((m) => isWarehouseMaterial(m)), [materials]);
  const restaurantRows = useMemo(() => materials.filter((m) => !isWarehouseMaterial(m)), [materials]);

  const transferSourceNames = useMemo(() => uniqueStrings(warehouseRows.map((r) => r.name)), [warehouseRows]);

  const selectedWarehouseSource = useMemo(() => {
    const n = normalizeText(transferName);
    if (!n) return null;
    return warehouseRows.find((r) => normalizeText(r.name) === n) || null;
  }, [warehouseRows, transferName]);

  useEffect(() => {
    if (!selectedWarehouseSource?.category) return;
    const suggested = String(selectedWarehouseSource.category).replace(/^مستودع\s*-?\s*/, '').trim();
    if (!suggested) return;
    const matched = TRANSFER_CATEGORIES.find((c) => normalizeText(c) === normalizeText(suggested));
    if (matched) setTransferCategory(matched);
  }, [selectedWarehouseSource]);

  const activeGroup = useMemo(
    () => PURCHASE_GROUPS.find((g) => g.key === purchaseGroupKey) || PURCHASE_GROUPS[0],
    [purchaseGroupKey]
  );

  const purchaseItemOptions = useMemo(() => {
    const existing = restaurantRows.map((r) => r.name);
    return uniqueStrings([...activeGroup.items, ...existing]);
  }, [activeGroup, restaurantRows]);

  const parsedPurchaseQty = parseArabicNum(purchaseQty);
  const purchaseConversion = computeConversion(
    purchaseGroupKey,
    purchaseUnit,
    Number.isFinite(parsedPurchaseQty) ? parsedPurchaseQty : 0
  );

  if (!open) return null;

  async function handleSaveTransfer() {
    if (!selectedWarehouseSource) {
      onNotify('اختر مادة موجودة في المستودع', 'err');
      return;
    }
    const qty = parseArabicNum(transferQty);
    if (!(qty > 0)) {
      onNotify('أدخل كمية الترحيل', 'err');
      return;
    }
    if (qty > (Number(selectedWarehouseSource.qty) || 0)) {
      onNotify('الكمية أكبر من رصيد المستودع', 'err');
      return;
    }

    setSaving(true);
    setStatusText('جارٍ تنفيذ الترحيل وحفظ البيانات...');
    setStatusKind('');
    try {
      const res = await api.inputTransfer({
        source_id: selectedWarehouseSource.id,
        target_category: transferCategory || 'عام',
        qty,
        note: transferNote.trim(),
      });
      setMaterials(res.materials);
      onInventoryUpdated?.(res.materials, res.logs);
      setTransferQty('');
      setTransferNote('');
      setStatusText(`تم ترحيل ${fmtQty(qty)} ${selectedWarehouseSource.unit || ''} إلى مخزون المطعم`);
      setStatusKind('ok');
      onNotify(`تم ترحيل ${fmtQty(qty)} ${selectedWarehouseSource.unit || ''} إلى مخزون المطعم`, 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذّر تنفيذ الترحيل';
      setStatusText(msg);
      setStatusKind('warn');
      onNotify(msg, 'err');
    } finally {
      setSaving(false);
    }
  }

  async function handleSavePurchase() {
    const itemName = purchaseItem.trim();
    const rawQty = parseArabicNum(purchaseQty);
    const weight = parseArabicNum(purchaseWeight);
    if (!itemName) {
      onNotify('أدخل اسم المادة', 'err');
      return;
    }
    if (!(rawQty > 0) && !(weight > 0 && purchaseUnit === 'كغ')) {
      onNotify('أدخل الكمية/العدد، أو أدخل الوزن عند اختيار كغ', 'err');
      return;
    }
    const inputQty = rawQty > 0 ? rawQty : weight;
    const category = purchaseCustomCat.trim() || activeGroup.label;

    setSaving(true);
    setStatusText('جارٍ إضافة المشتريات إلى المخزون...');
    setStatusKind('');
    try {
      const res = await api.inputPurchase({
        group: purchaseGroupKey,
        category,
        item_name: itemName,
        input_unit: purchaseUnit,
        input_qty: inputQty,
        weight_kg: Number.isFinite(weight) && weight > 0 ? weight : undefined,
        note: purchaseNote.trim(),
      });
      setMaterials(res.materials);
      onInventoryUpdated?.(res.materials, res.logs);
      setPurchaseItem('');
      setPurchaseQty('');
      setPurchaseWeight('');
      setPurchaseNote('');
      setStatusText(`أُضيفت ${fmtQty(res.convertedQty)} ${res.convertedUnit} إلى مخزون المطعم`);
      setStatusKind('ok');
      onNotify(`أُضيفت ${fmtQty(res.convertedQty)} ${res.convertedUnit} إلى المخزون`, 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذّر حفظ المشتريات';
      setStatusText(msg);
      setStatusKind('warn');
      onNotify(msg, 'err');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveExpense() {
    const amount = parseArabicNum(expenseAmount);
    const note = expenseNote.trim();
    const manual = expenseManual.trim();
    const group = EXPENSE_GROUPS.find((g) => g.key === expenseCategoryKey);
    const category = expenseCategoryKey === 'manual' ? manual || 'مصروف يدوي' : group?.label || 'نثريات';

    if (!(amount > 0)) {
      onNotify('أدخل مبلغ المصروف', 'err');
      return;
    }
    if (expenseCategoryKey === 'manual' && !manual) {
      onNotify('اكتب التصنيف اليدوي', 'err');
      return;
    }
    if (!note) {
      onNotify('أدخل بيان المصروف', 'err');
      return;
    }

    setSaving(true);
    setStatusText('جارٍ تسجيل المصروف على الصندوق...');
    setStatusKind('');
    try {
      const res = await api.inputExpense({
        category,
        amount,
        title: expenseTitle.trim(),
        note,
      });
      onExpendituresUpdated?.(res.expenditures);
      setExpenseAmount('');
      setExpenseTitle('');
      setExpenseNote('');
      setExpenseManual('');
      setStatusText(`تم خصم ${fmtQty(amount)} ل.س من الصندوق وتسجيل المصروف`);
      setStatusKind('ok');
      onNotify(`تم خصم ${fmtQty(amount)} ل.س من الصندوق`, 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذّر حفظ المصروف';
      setStatusText(msg);
      setStatusKind('warn');
      onNotify(msg, 'err');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div dir="rtl" className="fixed inset-0 z-[70] flex items-start justify-center pt-[4vh] px-3 pb-4 overflow-y-auto">
      <div className="fixed inset-0 bg-[#080f1c]/60 backdrop-blur-[3px]" onClick={onClose} />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="مدخلات"
        className="relative z-10 w-full max-w-[760px] max-h-[92vh] bg-white rounded-[20px] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 pt-4 pb-3 border-b border-slate-200">
          <div>
            <strong className="block text-lg font-extrabold text-slate-900">📥 مدخلات</strong>
            <small className="block text-xs text-slate-500 mt-0.5">
              {role === 'cashier' ? 'شاشة الكاشير' : 'شاشة الإدارة'}
            </small>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl hover:bg-slate-100 text-slate-500 hover:text-slate-900 flex items-center justify-center transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 3 Tabs */}
        <div className="grid grid-cols-3 gap-2 px-4 pt-3.5">
          {(
            [
              { key: 'transfer', label: '↔️ ترحيل' },
              { key: 'purchase', label: '🛒 مشتريات' },
              { key: 'expense', label: '💸 مصروفات' },
            ] as Array<{ key: InputsTab; label: string }>
          ).map((t) => {
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setTab(t.key);
                  setStatusText('');
                  setStatusKind('');
                }}
                className={`h-11 rounded-xl border text-sm font-extrabold transition-colors ${
                  active
                    ? 'bg-white text-[#0f766e] border-[#0f766e]/40 shadow-[inset_0_-3px_0_#0f766e]'
                    : 'bg-slate-100/80 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1">
          {/* TAB 1: TRANSFER */}
          {tab === 'transfer' && (
            <section className="flex flex-col gap-3.5">
              <div className="border-r-4 border-[#14b8a6] bg-[#14b8a6]/10 text-[#0f766e] px-3.5 py-2.5 rounded-xl text-xs font-bold">
                الترحيل ينقص الكمية من المستودع ويضيفها فوراً إلى مخزون المطعم.
              </div>

              {!loadingMats && warehouseRows.length === 0 && (
                <div className="p-3 border border-dashed border-amber-500 text-amber-800 bg-amber-50 rounded-xl text-xs font-bold">
                  لا توجد مواد مسجلة في المستودع حالياً.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                  <span>اسم المادة في المستودع</span>
                  <input
                    type="text"
                    list="alfaTransferNamesList"
                    value={transferName}
                    onChange={(e) => setTransferName(e.target.value)}
                    placeholder="اكتب أو اختر المادة"
                    autoComplete="off"
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-normal focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                  />
                  <datalist id="alfaTransferNamesList">
                    {transferSourceNames.map((n) => (
                      <option key={n} value={n} />
                    ))}
                  </datalist>
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                  <span>تصنيف مخزون المطعم</span>
                  <select
                    value={transferCategory}
                    onChange={(e) => setTransferCategory(e.target.value)}
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-normal bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                  >
                    {TRANSFER_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                  <span>الكمية</span>
                  <input
                    type="number"
                    min="0.001"
                    step="any"
                    inputMode="decimal"
                    value={transferQty}
                    onChange={(e) => setTransferQty(e.target.value)}
                    placeholder="0"
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                  <span>الوحدة</span>
                  <input
                    type="text"
                    readOnly
                    value={selectedWarehouseSource?.unit || ''}
                    placeholder="تظهر من المستودع"
                    className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-slate-500 text-sm"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                <span>ملاحظة الترحيل (اختياري)</span>
                <input
                  type="text"
                  value={transferNote}
                  onChange={(e) => setTransferNote(e.target.value)}
                  placeholder="مثلاً: تجهيز بداية الوردية"
                  className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-normal focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                />
              </label>

              <div className="border border-blue-200 bg-blue-50 text-blue-800 rounded-xl px-3.5 py-2.5 text-xs font-bold">
                {selectedWarehouseSource
                  ? `الرصيد المتاح: ${fmtQty(selectedWarehouseSource.qty)} ${selectedWarehouseSource.unit || ''} — التصنيف: ${selectedWarehouseSource.category || 'مستودع'}`
                  : 'اختر اسم المادة لتظهر الوحدة والرصيد المتاح.'}
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={handleSaveTransfer}
                className="self-start h-11 px-5 rounded-xl bg-gradient-to-br from-[#2563eb] to-[#1d4ed8] hover:brightness-105 text-white text-sm font-extrabold disabled:opacity-50"
              >
                {saving ? 'جارٍ التنفيذ...' : '↔️ تنفيذ الترحيل'}
              </button>
            </section>
          )}

          {/* TAB 2: PURCHASE */}
          {tab === 'purchase' && (
            <section className="flex flex-col gap-3.5">
              <div className="border-r-4 border-[#14b8a6] bg-[#14b8a6]/10 text-[#0f766e] px-3.5 py-2.5 rounded-xl text-xs font-bold">
                المشتريات تُضاف مباشرة إلى مخزون المطعم. لا توجد خانات أسعار في هذا التبويب.
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                  <span>التصنيف</span>
                  <select
                    value={purchaseGroupKey}
                    onChange={(e) => {
                      const nextKey = e.target.value as PurchaseGroupKey;
                      setPurchaseGroupKey(nextKey);
                      const grp = PURCHASE_GROUPS.find((g) => g.key === nextKey);
                      if (grp) setPurchaseUnit(grp.defaultUnit);
                    }}
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-normal bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                  >
                    {PURCHASE_GROUPS.map((g) => (
                      <option key={g.key} value={g.key}>
                        {g.icon} {g.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                  <span>اسم المادة</span>
                  <input
                    type="text"
                    list="alfaPurchaseItemsList"
                    value={purchaseItem}
                    onChange={(e) => setPurchaseItem(e.target.value)}
                    placeholder="اختر أو اكتب مادة جديدة"
                    autoComplete="off"
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-normal focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                  />
                  <datalist id="alfaPurchaseItemsList">
                    {purchaseItemOptions.map((n) => (
                      <option key={n} value={n} />
                    ))}
                  </datalist>
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                  <span>الوحدة الداخلة</span>
                  <select
                    value={purchaseUnit}
                    onChange={(e) => setPurchaseUnit(e.target.value)}
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-normal bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                  >
                    {activeGroup.units.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                  <span>الكمية / العدد</span>
                  <input
                    type="number"
                    min="0.001"
                    step="any"
                    inputMode="decimal"
                    value={purchaseQty}
                    onChange={(e) => setPurchaseQty(e.target.value)}
                    placeholder="0"
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                  <span>الوزن بالكيلو (اختياري)</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    value={purchaseWeight}
                    onChange={(e) => setPurchaseWeight(e.target.value)}
                    placeholder="للدواجن واللحوم وغيرها"
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-normal tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                  <span>تصنيف مخصص (اختياري)</span>
                  <input
                    type="text"
                    value={purchaseCustomCat}
                    onChange={(e) => setPurchaseCustomCat(e.target.value)}
                    placeholder="لإضافة تصنيف جديد يدوياً"
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-normal focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                  />
                </label>
              </div>

              <div className="border border-blue-200 bg-blue-50 text-blue-800 rounded-xl px-3.5 py-2.5 text-xs font-bold">
                {purchaseConversion.text}. الوزن الاختياري يُحفظ مع حركة الإدخال — اكتب الاسم يدوياً إذا لم يكن ضمن القائمة.
              </div>

              <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                <span>ملاحظة الإدخال (اختياري)</span>
                <input
                  type="text"
                  value={purchaseNote}
                  onChange={(e) => setPurchaseNote(e.target.value)}
                  placeholder="مصدر أو ملاحظة"
                  className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-normal focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                />
              </label>

              <button
                type="button"
                disabled={saving}
                onClick={handleSavePurchase}
                className="self-start h-11 px-5 rounded-xl bg-gradient-to-br from-[#0f766e] to-[#0d9488] hover:brightness-105 text-white text-sm font-extrabold disabled:opacity-50"
              >
                {saving ? 'جارٍ الحفظ...' : '🛒 حفظ وإضافة للمخزون'}
              </button>
            </section>
          )}

          {/* TAB 3: EXPENSE */}
          {tab === 'expense' && (
            <section className="flex flex-col gap-3.5">
              <div className="border-r-4 border-[#14b8a6] bg-[#14b8a6]/10 text-[#0f766e] px-3.5 py-2.5 rounded-xl text-xs font-bold">
                المصروف يُسجّل فوراً على الصندوق ويُخصم من الإيرادات/المتوقع في الدرج.
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                  <span>تصنيف المصروف</span>
                  <select
                    value={expenseCategoryKey}
                    onChange={(e) => setExpenseCategoryKey(e.target.value)}
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-normal bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                  >
                    {EXPENSE_GROUPS.map((g) => (
                      <option key={g.key} value={g.key}>
                        {g.icon} {g.label}
                      </option>
                    ))}
                    <option value="manual">✍️ تصنيف يدوي</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                  <span>المبلغ</span>
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    inputMode="decimal"
                    value={expenseAmount}
                    onChange={(e) => setExpenseAmount(e.target.value)}
                    placeholder="ل.س"
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                  <span>اسم المستفيد/الجهة (اختياري)</span>
                  <input
                    type="text"
                    value={expenseTitle}
                    onChange={(e) => setExpenseTitle(e.target.value)}
                    placeholder="موظف، شركة، فاتورة..."
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-normal focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                  <span>البيان</span>
                  <input
                    type="text"
                    value={expenseNote}
                    onChange={(e) => setExpenseNote(e.target.value)}
                    placeholder="سبب/تفاصيل المصروف — مطلوب"
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-normal focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                  />
                </label>
              </div>

              {expenseCategoryKey === 'manual' && (
                <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-700">
                  <span>اسم التصنيف اليدوي</span>
                  <input
                    type="text"
                    value={expenseManual}
                    onChange={(e) => setExpenseManual(e.target.value)}
                    placeholder="اكتب التصنيف"
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-normal focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                  />
                </label>
              )}

              <button
                type="button"
                disabled={saving}
                onClick={handleSaveExpense}
                className="self-start h-11 px-5 rounded-xl bg-gradient-to-br from-[#c2410c] to-[#b91c1c] hover:brightness-105 text-white text-sm font-extrabold disabled:opacity-50"
              >
                {saving ? 'جارٍ الحفظ...' : '💸 حفظ المصروف من الصندوق'}
              </button>
            </section>
          )}
        </div>

        {/* Footer Status */}
        <div
          className={`border-t border-slate-200 px-5 py-3 text-xs font-bold ${
            statusKind === 'ok'
              ? 'text-emerald-700 bg-emerald-50/60'
              : statusKind === 'warn'
                ? 'text-amber-700 bg-amber-50/60'
                : 'text-slate-500'
          }`}
        >
          <span>{statusText || 'حفظ محلي مباشر في قاعدة البيانات · تحديث فوري للمخزون والصندوق'}</span>
        </div>
      </div>
    </div>
  );
}
