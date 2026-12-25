import { useMemo, useState } from 'react';
import {
  Menu,
  X,
} from 'lucide-react';
import {
  COURTESY_DISCOUNTS,
  type Category,
  type DiningTable,
  type InvoiceLine,
  type InvoiceRecord,
  type MenuItem,
  type OrderType,
  type PayMethod,
  type PrintJobRecord,
  type UserRole,
  formatMoney,
  formatNum,
  isAdjustableCountMeal,
  isFreeAddonItem,
  isWeightItem,
  orderTypeLabel,
  sortMenuItems,
} from '../shared/domain';
import { api } from '../lib/api';

interface PosViewProps {
  role: UserRole;
  categories: Category[];
  items: MenuItem[];
  invoices: InvoiceRecord[];
  tables: DiningTable[];
  divide100: boolean;
  nextInvoiceNo: number;
  initialTableName?: string | null;
  onClearInitialTable?: () => void;
  onOpenNavDrawer: () => void;
  onOpenInputs?: () => void;
  onInvoiceCreated: (invoice: InvoiceRecord, jobs: PrintJobRecord[]) => void;
  onRefreshInvoices: () => void;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

interface HeldOrder {
  id: string;
  label: string;
  type: OrderType;
  tableNo: string | null;
  lines: InvoiceLine[];
  notes: string;
}

const QUICK_SERVICE_DEFS = [
  { key: 'delivery', id: 'service_delivery', icon: '🛵', name: 'خدمة توصيل', defaultPrice: 0, bg: 'bg-[#F6C453]', border: 'border-[#D99A00]', flipsToDelivery: true },
  { key: 'table', id: 'service_table', icon: '🍽️', name: 'خدمة طاولة', defaultPrice: 0, bg: 'bg-[#8DC9F3]', border: 'border-[#3B82C4]', flipsToDelivery: false },
  { key: 'hall', id: 'service_hall', icon: '🛋️', name: 'خدمة صالة', defaultPrice: 0, bg: 'bg-[#92D7A0]', border: 'border-[#3F9A59]', flipsToDelivery: false },
] as const;

const QUICK_FILTER_BG_CLASSES = [
  'bg-[#FDE68A] border-[#B45309]',
  'bg-[#BFDBFE] border-[#1D4ED8]',
  'bg-[#BBF7D0] border-[#15803D]',
  'bg-[#FBCFE8] border-[#BE185D]',
  'bg-[#DDD6FE] border-[#6D28D9]',
  'bg-[#FED7AA] border-[#C2410C]',
  'bg-[#A7F3D0] border-[#047857]',
  'bg-[#BAE6FD] border-[#0369A1]',
  'bg-[#E9D5FF] border-[#7E22CE]',
  'bg-[#FEF08A] border-[#A16207]',
  'bg-[#FECDD3] border-[#BE123C]',
  'bg-[#99F6E4] border-[#0F766E]',
  'bg-[#C7D2FE] border-[#4338CA]',
  'bg-[#D9F99D] border-[#4D7C0F]',
];

const WEIGHT_OPTIONS = Array.from({ length: 30 }, (_, i) => (i + 1) * 50); // 50..1500 step 50
const QTY_NUMS = Array.from({ length: 25 }, (_, i) => i + 1);
const QUICK_ITALIAN_FILTER = '__ITALIAN__';

function baseFamilyName(raw: string): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s*(وجبنة|مع جبنة|بالجبنة|جبنة)\s*/g, ' ')
    .replace(/\s+وجبة$/, '')
    .replace(/^وجبة\s+/, '')
    .trim();
}

function quickFilterKind(item: MenuItem): 'western' | 'potato' | '' {
  const cat = String(item.category_name || '');
  if (/سندويشات?\s*و?\s*الغربي|غربي/.test(cat)) return 'western';
  if (/بطاطا/.test(cat)) return 'potato';
  return '';
}

function quickFamilyRoot(item: MenuItem): string {
  const kind = quickFilterKind(item);
  const raw = String(item.family || '').trim();
  const searchable = [item.base_name, item.name, item.family, item.option_name].filter(Boolean).join(' ');
  if (kind === 'western' && /كريسبي\s+برغر/.test(searchable)) return 'كريسبي برغر';
  if (kind === 'potato' && /^بطاطا(?:\s|$)/.test(raw)) return 'بطاطا';
  return baseFamilyName(raw) || raw;
}

function isItalianItem(item: MenuItem): boolean {
  return String(item.variant_clean || item.variant || '').trim() === 'إيطالي';
}

function collapseLabel(value: string): string {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  let words = text.split(' ');
  let changed = true;
  while (changed && words.length > 1) {
    changed = false;
    if (words.length % 2 === 0) {
      const half = words.length / 2;
      let rep = true;
      for (let i = 0; i < half; i++) {
        if (words[i].toLowerCase() !== words[i + half].toLowerCase()) {
          rep = false;
          break;
        }
      }
      if (rep) {
        words = words.slice(0, half);
        changed = true;
        continue;
      }
    }
    const out: string[] = [];
    for (const w of words) {
      if (!out.length || out[out.length - 1].toLowerCase() !== w.toLowerCase()) out.push(w);
    }
    if (out.length !== words.length) changed = true;
    words = out;
  }
  return words.join(' ').trim();
}

function itemButtonParts(item: MenuItem): { head: string; sub: string } {
  const ay = [item.name, item.base_name, item.family, item.option_name, item.category_name].filter(Boolean).join(' ');
  if (/(المشروبات الباردة|مشروبات باردة)/.test(ay) && /عيران/.test(ay)) {
    return { head: 'عيران', sub: '' };
  }
  const variant = collapseLabel(item.variant_clean || String(item.variant || '').replace(/ - |-/g, ' '));
  const fullName = collapseLabel(item.name);
  const stripSuffix = (n: string, v: string) => {
    const cn = collapseLabel(n);
    const cv = collapseLabel(v);
    if (!cn || !cv) return cn;
    if (cn.toLowerCase() === cv.toLowerCase()) return '';
    return cn.toLowerCase().endsWith(` ${cv.toLowerCase()}`) ? cn.slice(0, cn.length - cv.length - 1).trim() : cn;
  };
  const nameHead = stripSuffix(fullName, variant);
  const baseRaw = collapseLabel(item.base_name || '');
  const head = stripSuffix(baseRaw, variant) || nameHead || collapseLabel(item.family || '') || fullName;
  const sub =
    variant && variant.toLowerCase() !== head.toLowerCase() && !head.toLowerCase().endsWith(` ${variant.toLowerCase()}`)
      ? variant
      : '';
  return { head, sub };
}

export function PosView({
  role,
  categories,
  items,
  invoices,
  tables,
  divide100,
  nextInvoiceNo,
  initialTableName,
  onClearInitialTable,
  onOpenNavDrawer,
  onOpenInputs,
  onInvoiceCreated,
  onRefreshInvoices,
  onOpenPrintPreview,
  onNotify,
}: PosViewProps) {
  const sellableCats = useMemo(
    () =>
      categories
        .filter((c) => c.is_active && items.some((i) => i.is_available && i.category_id === c.id))
        .sort((a, b) => a.sort_order - b.sort_order),
    [categories, items]
  );

  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(sellableCats[0]?.id || null);
  const [quickFamilyFilter, setQuickFamilyFilter] = useState<string | null>(null);
  const [servicesOpen, setServicesOpen] = useState(false);
  const [freeAddonsOpen, setFreeAddonsOpen] = useState(false);
  const [pageSize, setPageSize] = useState<16 | 20>(16);
  const [page, setPage] = useState(0);

  // Order state
  const [orderType, setOrderType] = useState<OrderType>(initialTableName ? 'dinein' : 'takeaway');
  const [tableNo, setTableNo] = useState<string | null>(initialTableName || null);
  const [lines, setLines] = useState<InvoiceLine[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [orderNotes, setOrderNotes] = useState('');
  const [quickNoteText, setQuickNoteText] = useState('');
  const [qtyInputValue, setQtyInputValue] = useState('');
  const [payMethod, setPayMethod] = useState<PayMethod>('cash');
  const [isFreeInvoice, setIsFreeInvoice] = useState(false);
  const [courtesyDiscount, setCourtesyDiscount] = useState(0);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [heldOrders, setHeldOrders] = useState<HeldOrder[]>([]);
  const [lastSale, setLastSale] = useState<InvoiceRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [cashierInvNo, setCashierInvNo] = useState('');

  // Modals
  const [calcOpen, setCalcOpen] = useState(false);
  const [receivedCash, setReceivedCash] = useState('');
  const [discModalOpen, setDiscModalOpen] = useState(false);
  const [deliveryModalOpen, setDeliveryModalOpen] = useState(false);
  const [tableModalOpen, setTableModalOpen] = useState(false);
  const [emergencyOpen, setEmergencyOpen] = useState(false);
  const [emergencyPrice, setEmergencyPrice] = useState('');
  const [emergencyPermanent, setEmergencyPermanent] = useState(false);
  const [persistOverrides, setPersistOverrides] = useState<Array<{ item_id: string; new_price: number }>>([]);
  const [extraModal, setExtraModal] = useState<{ item: MenuItem; unit: string; extraPrice: number } | null>(null);
  const [extraCount, setExtraCount] = useState(0);
  const [servicePrices] = useState<Record<string, number>>({
    service_delivery: 0,
    service_table: 0,
    service_hall: 0,
  });

  // Family filter definitions matching original quickFamilyFilterDefs()
  const familyDefs = useMemo(() => {
    const defs: Array<{ family: string; kind: 'western' | 'potato' | 'italian' }> = [];
    const seen = new Set<string>();
    const sorted = sortMenuItems(items.filter((i) => i.is_available));
    for (const item of sorted) {
      const kind = quickFilterKind(item);
      if (!kind) continue;
      const fam = quickFamilyRoot(item);
      if (!fam || seen.has(fam)) continue;
      seen.add(fam);
      defs.push({ family: fam, kind });
    }
    const ordered = defs.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'western' ? -1 : 1));
    if (sorted.some(isItalianItem)) ordered.push({ family: QUICK_ITALIAN_FILTER, kind: 'italian' });
    return ordered;
  }, [items]);

  // Color map per family
  const familyColorMap = useMemo(() => {
    const map = new Map<string, string>();
    familyDefs.forEach((d, idx) => {
      map.set(d.family, QUICK_FILTER_BG_CLASSES[idx % QUICK_FILTER_BG_CLASSES.length]);
    });
    return map;
  }, [familyDefs]);

  const displayedPool = useMemo(() => {
    const avail = items.filter((i) => i.is_available);
    if (freeAddonsOpen) {
      return sortMenuItems(avail.filter(isFreeAddonItem));
    }
    if (quickFamilyFilter === QUICK_ITALIAN_FILTER) {
      return sortMenuItems(avail.filter(isItalianItem));
    }
    if (quickFamilyFilter) {
      return sortMenuItems(avail.filter((i) => quickFilterKind(i) && quickFamilyRoot(i) === quickFamilyFilter));
    }
    if (activeCategoryId) {
      return sortMenuItems(avail.filter((i) => i.category_id === activeCategoryId));
    }
    return [];
  }, [items, freeAddonsOpen, quickFamilyFilter, activeCategoryId]);

  const pageCount = Math.max(1, Math.ceil(displayedPool.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const pageItems = displayedPool.slice(safePage * pageSize, safePage * pageSize + pageSize);

  const selectedLine = useMemo(
    () => lines.find((l) => l.id === selectedId) || null,
    [lines, selectedId]
  );

  const selectedWeightItem = useMemo(() => {
    if (!selectedLine) return null;
    const item = items.find((i) => i.id === selectedLine.item_id);
    return item && isWeightItem(item) ? item : null;
  }, [selectedLine, items]);

  const totalCount = useMemo(
    () => lines.reduce((sum, l) => sum + (l.is_service ? 0 : l.weight_grams ? 1 : l.qty), 0),
    [lines]
  );
  const subtotal = useMemo(
    () => lines.reduce((sum, l) => sum + (l.is_free ? 0 : Math.round(l.price * l.qty)), 0),
    [lines]
  );
  const hasDeliveryService = lines.some((l) => l.id === 'service_delivery');
  const servicesSum = lines.filter((l) => l.is_service).reduce((s, l) => s + l.total, 0);
  const grandTotal = isFreeInvoice ? 0 : Math.max(0, subtotal - courtesyDiscount);

  function addItem(item: MenuItem, opts?: { qty?: number; weight_grams?: number; extra_units?: number; extra_unit?: string; extra_unit_price?: number; is_free?: boolean }) {
    const isFree = Boolean(opts?.is_free);
    const weightGrams = opts?.weight_grams || 0;
    const qty = weightGrams ? weightGrams / 1000 : opts?.qty ?? 1;
    const price = isFree ? 0 : item.price + (opts?.extra_units || 0) * (opts?.extra_unit_price || 0);
    const parts = itemButtonParts(item);
    const displayName = weightGrams
      ? `${parts.head}${parts.sub ? ` ${parts.sub}` : ''}`
      : (opts?.extra_units || 0) > 0
        ? `${parts.head}${parts.sub ? ` ${parts.sub}` : ''} (+${opts?.extra_units} ${opts?.extra_unit})`
        : `${parts.head}${parts.sub ? ` ${parts.sub}` : ''}`;

    const lineId = `${item.id}${isFree ? '__free' : ''}${(opts?.extra_units || 0) > 0 ? `__ex${opts?.extra_units}` : ''}`;

    setLines((prev) => {
      const idx = prev.findIndex((l) => l.id === lineId && !l.price_override);
      if (idx >= 0 && !weightGrams) {
        const next = [...prev];
        const nextQty = next[idx].qty + qty;
        next[idx] = { ...next[idx], qty: nextQty, total: isFree ? 0 : Math.round(nextQty * next[idx].price) };
        return next;
      }
      if (idx >= 0 && weightGrams) {
        const next = [...prev];
        const nextGrams = weightGrams;
        const nextQty = nextGrams / 1000;
        next[idx] = {
          ...next[idx],
          qty: nextQty,
          weight_grams: nextGrams,
          total: isFree ? 0 : Math.round(nextQty * next[idx].price),
        };
        return next;
      }
      return [
        ...prev,
        {
          id: lineId,
          item_id: item.id,
          name: displayName,
          qty,
          price,
          original_price: item.price,
          total: isFree ? 0 : Math.round(price * qty),
          is_free: isFree,
          weight_grams: weightGrams || undefined,
          extra_units: opts?.extra_units,
          extra_unit: opts?.extra_unit,
          extra_unit_price: opts?.extra_unit_price,
          category_name: item.category_name,
          family: item.family,
        },
      ];
    });
    setSelectedId(lineId);
  }

  function handleQuickItemClick(item: MenuItem) {
    if (freeAddonsOpen) {
      addItem(item, { is_free: true });
      return;
    }
    if (isWeightItem(item)) {
      addItem(item, { weight_grams: 500 });
      setQtyInputValue('500');
      onNotify(`اختر الوزن من لوحة الأوزان على اليسار: ${item.name}`, 'ok');
      return;
    }
    const adj = isAdjustableCountMeal(item);
    if (adj) {
      setExtraCount(0);
      setExtraModal({ item, ...adj });
      return;
    }
    addItem(item);
  }

  function toggleService(svc: (typeof QUICK_SERVICE_DEFS)[number]) {
    const exists = lines.some((l) => l.id === svc.id);
    if (exists) {
      setLines((prev) => prev.filter((l) => l.id !== svc.id));
      if (svc.flipsToDelivery && orderType === 'delivery' && !customerName && !customerPhone) {
        setOrderType('takeaway');
      }
      return;
    }
    if (svc.flipsToDelivery) setOrderType('delivery');
    const p = servicePrices[svc.id] ?? svc.defaultPrice;
    setLines((prev) => [
      ...prev,
      { id: svc.id, item_id: svc.id, name: svc.name, qty: 1, price: p, original_price: 0, total: p, is_service: true },
    ]);
    setSelectedId(svc.id);
  }

  function applyQtyFromPad(val: number) {
    if (!selectedLine) {
      onNotify('حدد سطراً من الفاتورة أولاً', 'err');
      return;
    }
    if (selectedWeightItem) {
      const grams = Math.max(50, Math.min(5000, Math.round(val)));
      const q = grams / 1000;
      setLines((prev) =>
        prev.map((l) =>
          l.id === selectedLine.id
            ? { ...l, qty: q, weight_grams: grams, total: l.is_free ? 0 : Math.round(q * l.price) }
            : l
        )
      );
      setQtyInputValue(String(grams));
    } else {
      const q = Math.max(1, Math.min(999, Math.floor(val)));
      setLines((prev) =>
        prev.map((l) =>
          l.id === selectedLine.id ? { ...l, qty: q, total: l.is_free ? 0 : Math.round(q * l.price) } : l
        )
      );
      setQtyInputValue(String(q));
    }
  }

  function deleteSelectedRow() {
    if (!selectedId) {
      onNotify('حدد سطراً من الفاتورة لحذفه', 'err');
      return;
    }
    setLines((prev) => prev.filter((l) => l.id !== selectedId));
    setSelectedId(null);
  }

  function applyQuickNote(target: 'last' | 'selected' | 'order') {
    const txt = quickNoteText.trim();
    if (!txt) {
      onNotify('اكتب الملاحظة في المربع أولاً', 'err');
      return;
    }
    if (target === 'order') {
      setOrderNotes((prev) => (prev ? `${prev} · ${txt}` : txt));
      setQuickNoteText('');
      onNotify('أُضيفت ملاحظة الطلب', 'ok');
      return;
    }
    if (target === 'last') {
      const last = lines[lines.length - 1];
      if (!last) {
        onNotify('الفاتورة فارغة', 'err');
        return;
      }
      setLines((prev) => prev.map((l, i) => (i === prev.length - 1 ? { ...l, note: txt } : l)));
      setQuickNoteText('');
      return;
    }
    if (!selectedLine) {
      onNotify('حدد سطراً من الفاتورة أولاً', 'err');
      return;
    }
    setLines((prev) => prev.map((l) => (l.id === selectedLine.id ? { ...l, note: txt } : l)));
    setQuickNoteText('');
  }

  function clearAll() {
    setLines([]);
    setSelectedId(null);
    setOrderNotes('');
    setQuickNoteText('');
    setCustomerName('');
    setCustomerPhone('');
    setCustomerAddress('');
    setCourtesyDiscount(0);
    setIsFreeInvoice(false);
    setTableNo(null);
    setOrderType('takeaway');
    setPayMethod('cash');
    setPersistOverrides([]);
    onClearInitialTable?.();
  }

  function holdOrder() {
    if (!lines.length) {
      onNotify('لا يوجد أصناف لتعليقها', 'err');
      return;
    }
    const h: HeldOrder = {
      id: `hold_${Date.now()}`,
      label: tableNo || `معلّق ${heldOrders.length + 1}`,
      type: orderType,
      tableNo,
      lines,
      notes: orderNotes,
    };
    setHeldOrders((prev) => [...prev, h]);
    clearAll();
    onNotify(`تم تعليق الطلب (${h.label})`, 'ok');
  }

  async function markExistingInvoicePaid(status: 'paid' | 'unpaid') {
    const raw = cashierInvNo.trim();
    if (!raw) {
      onNotify('اكتب رقم الفاتورة أولاً', 'err');
      return;
    }
    const found = invoices.find((inv) => String(inv.no) === raw || String(inv.print_no) === raw);
    if (!found) {
      onNotify(`لم يتم العثور على الفاتورة رقم ${raw}`, 'err');
      return;
    }
    try {
      await api.updateInvoicePayment(found.id, status, 'cash');
      setCashierInvNo('');
      onRefreshInvoices();
      onNotify(`الفاتورة #${found.no}: ${status === 'paid' ? 'مدفوعة' : 'غير مدفوعة'}`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تحديث حالة الدفع', 'err');
    }
  }

  async function submitInvoice() {
    if (!lines.length) {
      onNotify('أضف صنفاً واحداً على الأقل', 'err');
      return;
    }
    setSubmitting(true);
    try {
      const apiPayType: PayMethod = payMethod === 'deferred' ? 'deferred' : payMethod === 'card' ? 'card' : payMethod === 'transfer' ? 'transfer' : 'cash';
      const paymentStatus = isFreeInvoice ? 'free' : payMethod === 'deferred' ? 'unpaid' : 'paid';
      const res = await api.createInvoice({
        type: hasDeliveryService ? 'delivery' : orderType,
        pay_type: apiPayType,
        payment_status: paymentStatus,
        invoice_tag: isFreeInvoice ? 'مجاني' : '',
        courtesy_discount: courtesyDiscount,
        table_no: orderType === 'dinein' ? tableNo : null,
        customer_name: customerName.trim(),
        customer_phone: customerPhone.trim(),
        customer_address: customerAddress.trim(),
        notes: orderNotes.trim(),
        items: lines.map((l) => ({
          id: l.item_id || l.id,
          item_id: l.item_id || l.id,
          name: l.name,
          qty: l.qty,
          price: l.price,
          original_price: l.original_price,
          price_override: l.price_override,
          override_reason: l.override_reason,
          note: l.note,
          is_service: l.is_service,
          is_free: l.is_free,
          extra_units: l.extra_units,
          extra_unit: l.extra_unit,
          extra_unit_price: l.extra_unit_price,
          weight_grams: l.weight_grams,
          category_name: l.category_name,
          family: l.family,
        })),
        persistPriceOverrides: persistOverrides,
        autoPrint: true,
      });
      setLastSale(res.invoice);
      onInvoiceCreated(res.invoice, res.printJobs);
      clearAll();
      onNotify(`تم إصدار الفاتورة #${res.invoice.no}`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر إصدار الفاتورة', 'err');
    } finally {
      setSubmitting(false);
    }
  }

  // Always show exactly 7 rows when <= 7 lines
  const invoiceRows: Array<InvoiceLine | null> = [...lines];
  while (invoiceRows.length < 7) invoiceRows.push(null);

  return (
    <div dir="rtl" className="h-screen w-full flex flex-col bg-[#F1F5F9] overflow-hidden select-none">
      {/* ── Top Bar (d-topbar) ── */}
      <header className="h-11 shrink-0 bg-[#102A43] text-white px-2.5 flex items-center gap-2 border-b border-slate-700">
        <button
          type="button"
          onClick={onOpenNavDrawer}
          title="قائمة الكاشير"
          className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="font-display text-base font-bold tracking-tight whitespace-nowrap ml-1">alfaprosys</div>
        {onOpenInputs && (
          <button
            type="button"
            onClick={onOpenInputs}
            title="ترحيل ومشتريات ومصروفات"
            className="h-7 px-2.5 rounded-[7px] bg-gradient-to-br from-[#0f766e] to-[#0b5f59] hover:brightness-110 border border-white/30 text-white text-[11px] font-extrabold whitespace-nowrap flex items-center gap-1 transition-all"
          >
            📥 مدخلات
          </button>
        )}
        <button
          type="button"
          onClick={onRefreshInvoices}
          className="h-7 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold whitespace-nowrap"
        >
          ↻ تحديث القائمة
        </button>
        <div className="h-7 px-2.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-mono font-extrabold flex items-center tabular-nums whitespace-nowrap">
          فاتورة {nextInvoiceNo}
        </div>
        <div className="h-7 px-2.5 rounded-lg bg-sky-500/25 border border-sky-400/50 text-sky-100 text-xs font-bold flex items-center whitespace-nowrap">
          {orderTypeLabel(hasDeliveryService ? 'delivery' : orderType)}
          {tableNo ? ` · ${tableNo}` : ''}
        </div>
        <div className="mr-auto text-[11px] text-slate-300 font-bold hidden sm:block whitespace-nowrap">
          {role === 'manager' ? 'الإدارة' : 'الكاشير'}
        </div>
      </header>

      {/* ── Main 3-Column Body (d-body) ── */}
      <div className="flex-1 min-h-0 grid grid-cols-12 gap-1.5 p-1.5 overflow-hidden">
        {/* Column: d-main — Invoice Table + Items Grid (Left on desktop in RTL) */}
        <section className="col-span-12 lg:col-span-7 lg:order-3 flex flex-col gap-1.5 min-h-0 min-w-0">
          {/* Last Sale Strip */}
          {lastSale && (
            <div className="h-8 shrink-0 bg-[#102A43] text-white px-3 rounded-lg flex items-center justify-between text-[11px]">
              <span className="font-bold tabular-nums">
                آخر فاتورة #{lastSale.no} · {formatMoney(lastSale.total, divide100)}
              </span>
              <button
                type="button"
                onClick={async () => {
                  const res = await api.printInvoice(lastSale.id, 'cashier');
                  onOpenPrintPreview(res.job);
                }}
                className="px-2 py-0.5 bg-sky-500 hover:bg-sky-400 rounded font-bold text-white"
              >
                🖨️ إعادة طباعة / معاينة
              </button>
            </div>
          )}

          {/* Invoice Table Wrap (d-invwrap) */}
          <div className="bg-white border border-slate-300 rounded-xl overflow-hidden flex flex-col shrink-0">
            {/* Total Banner (dinv-banner) */}
            <div className="bg-[#102A43] text-white px-3 py-1.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-300">الإجمالي</span>
                <span className="font-display text-xl font-bold text-amber-300 tabular-nums">
                  {formatMoney(grandTotal, divide100)}
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs font-bold tabular-nums">
                {servicesSum > 0 && (
                  <span className="text-sky-200">خدمات +{formatNum(servicesSum, divide100)}</span>
                )}
                {courtesyDiscount > 0 && (
                  <span className="text-red-300">حسم −{formatNum(courtesyDiscount, divide100)}</span>
                )}
                {isFreeInvoice && <span className="text-emerald-300">مجاني</span>}
                <span className="text-slate-200">{totalCount} صنف</span>
              </div>
            </div>

            {orderNotes && (
              <div className="bg-amber-50 border-b border-amber-200 px-3 py-1 text-[11px] font-bold text-amber-900 flex items-center justify-between">
                <span>📝 {orderNotes}</span>
                <button type="button" onClick={() => setOrderNotes('')} className="text-amber-700">✕</button>
              </div>
            )}

            {heldOrders.length > 0 && (
              <div className="bg-amber-50/70 border-b border-amber-200 px-2 py-1 flex items-center gap-1 overflow-x-auto">
                {heldOrders.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => {
                      setOrderType(h.type);
                      setTableNo(h.tableNo);
                      setLines(h.lines);
                      setOrderNotes(h.notes);
                      setHeldOrders((p) => p.filter((x) => x.id !== h.id));
                    }}
                    className="px-2 py-0.5 bg-amber-200 text-amber-950 rounded text-[11px] font-bold whitespace-nowrap"
                  >
                    📌 {h.label}
                  </button>
                ))}
              </div>
            )}

            {/* Exact 8-column header */}
            <div className="grid grid-cols-[26px_minmax(0,1.9fr)_68px_54px_56px_74px_minmax(0,1fr)_28px] bg-[#1E3A5F] text-white text-[11px] font-bold text-center py-1 px-1">
              <span>#</span>
              <span className="text-right px-1">اسم المادة</span>
              <span>السعر</span>
              <span>الكمية</span>
              <span>الحسم</span>
              <span>الإجمالي</span>
              <span>ملاحظة</span>
              <span />
            </div>

            {/* Always 7 rows alternating cyan (#B2EBF2) / white (#FFFFFF) */}
            <div className="max-h-[205px] overflow-y-auto divide-y divide-slate-300/70">
              {invoiceRows.map((row, idx) => {
                const isSelected = Boolean(row && row.id === selectedId);
                const rowBg = isSelected
                  ? 'bg-amber-200/90 ring-1 ring-inset ring-amber-600'
                  : idx % 2 === 0
                    ? 'bg-[#B2EBF2]'
                    : 'bg-white';
                return (
                  <div
                    key={row ? `${row.id}_${idx}` : `empty_${idx}`}
                    onClick={() => row && setSelectedId(row.id)}
                    className={`grid grid-cols-[26px_minmax(0,1.9fr)_68px_54px_56px_74px_minmax(0,1fr)_28px] items-center min-h-[28px] px-1 text-xs ${rowBg} ${
                      row ? 'cursor-pointer' : ''
                    }`}
                  >
                    <span className="text-center font-mono text-[11px] text-slate-600 tabular-nums">{idx + 1}</span>
                    {row ? (
                      <>
                        <span className="text-right px-1 font-bold text-slate-900 truncate">{row.name}</span>
                        <span className="text-center font-mono text-[11px] tabular-nums">
                          {formatNum(row.price, divide100)}
                        </span>
                        <span className="text-center font-mono text-[11px] font-bold tabular-nums">
                          {row.weight_grams ? `${row.weight_grams}غ` : row.qty}
                        </span>
                        <span className="text-center text-[10px] font-bold text-slate-600 truncate">
                          {row.is_free ? 'مجاني' : '—'}
                        </span>
                        <span className="text-center font-mono text-[11px] font-extrabold text-slate-900 tabular-nums">
                          {row.is_free ? '0' : formatNum(row.total, divide100)}
                        </span>
                        <span className="text-center text-[10px] text-slate-700 truncate px-0.5">
                          {row.note || '—'}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setLines((prev) => prev.filter((l) => l.id !== row.id));
                            if (selectedId === row.id) setSelectedId(null);
                          }}
                          className="w-6 h-6 rounded hover:bg-red-100 text-red-700 font-bold text-xs flex items-center justify-center"
                        >
                          ✕
                        </button>
                      </>
                    ) : (
                      <>
                        <span />
                        <span />
                        <span />
                        <span />
                        <span />
                        <span />
                        <span />
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Items Grid (d-items) */}
          <div className="flex-1 min-h-0 bg-white border border-slate-300 rounded-xl p-2 overflow-y-auto">
            {servicesOpen ? (
              <div className="space-y-2 h-full flex flex-col">
                <div className="text-xs font-bold text-slate-700">🛎️ اختر خدمة لإضافتها إلى الفاتورة (مجانية افتراضياً):</div>
                <div className="grid grid-cols-3 gap-2">
                  {QUICK_SERVICE_DEFS.map((s) => {
                    const active = lines.some((l) => l.id === s.id);
                    const p = servicePrices[s.id] ?? s.defaultPrice;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => toggleService(s)}
                        className={`${s.bg} ${s.border} border-2 rounded-xl p-3 text-slate-900 flex flex-col items-center justify-center gap-1 font-bold min-h-[88px] relative`}
                      >
                        {active && (
                          <span className="absolute top-1.5 left-1.5 w-5 h-5 rounded-full bg-slate-900 text-white text-[11px] flex items-center justify-center">
                            ✓
                          </span>
                        )}
                        <span className="text-sm">{s.icon} {s.name}</span>
                        <span className="font-mono text-xs tabular-nums">
                          {p > 0 ? formatMoney(p, divide100) : 'مجاني'}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="pt-2 border-t border-slate-200 text-[11px] font-bold text-slate-600">
                  💡 جميع الخدمات مجانية وتخضع مثل أي صنف داخل الفاتورة — عند الحاجة حدّد سطر الخدمة واضغط على «سعر طارئ» لإضافة سعر مؤقت.
                </div>
              </div>
            ) : pageItems.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm font-bold text-slate-500">
                👆 اختر تصنيفاً أو فلتراً سريعاً لعرض الأصناف
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 auto-rows-fr h-full">
                {pageItems.map((item) => {
                  const parts = itemButtonParts(item);
                  const inCart = lines.find((l) => l.item_id === item.id);
                  const fam = quickFilterKind(item) ? quickFamilyRoot(item) : '';
                  const colorCls = fam ? familyColorMap.get(fam) || 'bg-sky-50 border-sky-400' : 'bg-[#E0F2FE] border-[#0284C7]';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleQuickItemClick(item)}
                      className={`relative border-2 rounded-xl px-2 py-2 flex flex-col items-center justify-center text-center gap-0.5 hover:brightness-95 active:scale-[0.98] transition-transform min-h-[68px] ${
                        freeAddonsOpen ? 'bg-emerald-50 border-emerald-500' : colorCls
                      }`}
                    >
                      {inCart && (
                        <span className="absolute -top-1 -left-1 min-w-[20px] h-5 px-1 rounded-full bg-[#102A43] text-white text-[10px] font-mono font-bold flex items-center justify-center tabular-nums">
                          {inCart.weight_grams ? `${inCart.weight_grams}غ` : inCart.qty}
                        </span>
                      )}
                      <span className="text-xs font-extrabold text-slate-900 leading-tight line-clamp-2">
                        {parts.head}
                      </span>
                      {parts.sub && (
                        <span className="text-[10px] font-bold text-slate-700 leading-none">{parts.sub}</span>
                      )}
                      <span className="font-mono text-[11px] font-bold text-[#0F172A] tabular-nums mt-0.5">
                        {freeAddonsOpen
                          ? 'مجاني'
                          : `${formatNum(item.price, divide100)}${isWeightItem(item) ? ' / كغ' : ''}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Column (Middle): d-mid — Categories + Quick Family Filter Box + Pager */}
        <aside className="col-span-6 lg:col-span-2 lg:order-2 flex flex-col gap-1.5 min-h-0 overflow-y-auto">
          {orderType === 'dinein' && (
            <button
              type="button"
              onClick={() => setTableModalOpen(true)}
              className="w-full py-1.5 px-2 bg-amber-100 border border-amber-500 text-amber-950 rounded-lg text-xs font-bold shrink-0"
            >
              🏛️ {tableNo || 'اختر طاولة'}
            </button>
          )}
          {hasDeliveryService && (
            <div className="w-full py-1 px-2 bg-amber-400 text-slate-950 rounded-lg text-xs font-extrabold text-center shrink-0">
              🛵 توصيل
            </div>
          )}

          <div className="flex flex-col gap-1 shrink-0">
            {sellableCats.map((cat) => {
              const active = !servicesOpen && !freeAddonsOpen && !quickFamilyFilter && activeCategoryId === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setServicesOpen(false);
                    setFreeAddonsOpen(false);
                    setQuickFamilyFilter(null);
                    setActiveCategoryId(cat.id);
                    setPage(0);
                  }}
                  className={`h-9 px-2 rounded-lg text-xs font-bold flex items-center gap-1.5 border transition-colors ${
                    active
                      ? 'bg-[#102A43] text-white border-[#102A43]'
                      : 'bg-white text-slate-800 border-slate-300 hover:bg-sky-50'
                  }`}
                >
                  <span>{cat.icon}</span>
                  <span className="truncate">{cat.name}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setFreeAddonsOpen(false);
                setServicesOpen((v) => !v);
              }}
              className={`h-9 px-2 rounded-lg text-xs font-bold flex items-center gap-1.5 border ${
                servicesOpen
                  ? 'bg-amber-500 text-slate-950 border-amber-700'
                  : 'bg-amber-50 text-amber-900 border-amber-400 hover:bg-amber-100'
              }`}
            >
              <span>🛎️</span>
              <span>خدمات</span>
            </button>
          </div>

          {/* Quick Family Filter Box (2-col color-coded buttons) */}
          {familyDefs.length > 0 && (
            <div className="bg-white border border-slate-300 rounded-xl p-1.5 grid grid-cols-2 gap-1 shrink-0">
              {familyDefs.map((d, idx) => {
                const on = !servicesOpen && !freeAddonsOpen && quickFamilyFilter === d.family;
                const cls = QUICK_FILTER_BG_CLASSES[idx % QUICK_FILTER_BG_CLASSES.length];
                return (
                  <button
                    key={d.family}
                    type="button"
                    onClick={() => {
                      setServicesOpen(false);
                      setFreeAddonsOpen(false);
                      setQuickFamilyFilter(on ? null : d.family);
                      setPage(0);
                    }}
                    className={`h-8 px-1 rounded-lg border text-[10px] font-extrabold truncate transition-transform ${cls} ${
                      on ? 'ring-2 ring-slate-900 scale-[0.98]' : 'hover:brightness-95'
                    }`}
                    title={d.family === QUICK_ITALIAN_FILTER ? 'إيطالي' : d.family}
                  >
                    {d.family === QUICK_ITALIAN_FILTER ? 'إيطالي' : d.family}
                  </button>
                );
              })}
            </div>
          )}

          {/* Pager right below categories */}
          {!servicesOpen && pageCount > 1 && (
            <div className="bg-white border border-slate-300 rounded-xl p-1.5 flex items-center justify-between gap-1 text-[11px] font-bold shrink-0">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="px-2 py-1 rounded bg-slate-100 disabled:opacity-40"
              >
                ‹ السابق
              </button>
              <span className="tabular-nums text-[10px] text-slate-600">
                {safePage + 1}/{pageCount}
              </span>
              <button
                type="button"
                disabled={safePage >= pageCount - 1}
                onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                className="px-2 py-1 rounded bg-slate-100 disabled:opacity-40"
              >
                التالي ›
              </button>
            </div>
          )}
        </aside>

        {/* Column: d-ops — Operations + Qty/Weight Pad + Quick Note Box (Right on desktop in RTL) */}
        <aside className="col-span-6 lg:col-span-3 lg:order-1 flex flex-col gap-1.5 min-h-0 overflow-y-auto">
          {/* 6 Operation Buttons */}
          <div className="grid grid-cols-3 gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setDeliveryModalOpen(true)}
              className="h-12 bg-amber-100 hover:bg-amber-200 border border-amber-400 rounded-xl flex flex-col items-center justify-center text-[11px] font-bold text-amber-950"
            >
              <span>🛵</span>
              <span>توصيل</span>
            </button>
            <button
              type="button"
              onClick={clearAll}
              className="h-12 bg-white hover:bg-slate-100 border border-slate-300 rounded-xl flex flex-col items-center justify-center text-[11px] font-bold text-slate-800"
            >
              <span>♻️</span>
              <span>تفريغ</span>
            </button>
            <button
              type="button"
              onClick={deleteSelectedRow}
              className="h-12 bg-red-50 hover:bg-red-100 border border-red-300 rounded-xl flex flex-col items-center justify-center text-[11px] font-bold text-red-800"
            >
              <span>🗑️</span>
              <span>حذف</span>
            </button>
            <button
              type="button"
              onClick={holdOrder}
              className="h-12 bg-white hover:bg-amber-50 border border-slate-300 rounded-xl flex flex-col items-center justify-center text-[11px] font-bold text-slate-800"
            >
              <span>📌</span>
              <span>تعليق</span>
            </button>
            <button
              type="button"
              onClick={() => setDiscModalOpen(true)}
              className="h-12 bg-white hover:bg-sky-50 border border-slate-300 rounded-xl flex flex-col items-center justify-center text-[11px] font-bold text-slate-800"
            >
              <span>💸</span>
              <span>الحسم</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setServicesOpen(false);
                setFreeAddonsOpen((v) => !v);
                setPage(0);
              }}
              className={`h-12 border rounded-xl flex flex-col items-center justify-center text-[10px] font-bold ${
                freeAddonsOpen
                  ? 'bg-emerald-600 text-white border-emerald-700'
                  : 'bg-emerald-50 text-emerald-900 border-emerald-300 hover:bg-emerald-100'
              }`}
            >
              <span>🎁</span>
              <span>إضافات مجانية</span>
            </button>
          </div>

          {/* Secondary Row: Table / Page Size */}
          <div className="grid grid-cols-2 gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setOrderType('dinein');
                setTableModalOpen(true);
              }}
              className="h-8 bg-sky-100 hover:bg-sky-200 border border-sky-400 rounded-lg text-[11px] font-bold text-sky-950"
            >
              🏛️ طاولة / صالة
            </button>
            <button
              type="button"
              onClick={() => {
                setPageSize((s) => (s === 16 ? 20 : 16));
                setPage(0);
              }}
              className="h-8 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg text-[11px] font-bold text-slate-700 tabular-nums"
            >
              عرض {pageSize} صنف
            </button>
          </div>

          {/* Qty / Weight Pad */}
          <div className="bg-white border border-slate-300 rounded-xl p-2 flex flex-col gap-1.5 flex-1 min-h-0">
            <div className="text-[11px] font-bold text-slate-700 truncate">
              {selectedWeightItem
                ? `الوزن للصنف: ${selectedLine?.name}`
                : selectedLine
                  ? `الكمية للصنف: ${selectedLine.name}`
                  : 'حدد صنفاً من الفاتورة أولاً'}
            </div>
            <div className="flex gap-1">
              <input
                type="number"
                inputMode="numeric"
                value={qtyInputValue}
                onChange={(e) => setQtyInputValue(e.target.value)}
                placeholder={selectedWeightItem ? 'الوزن بالغرام حتى 5000' : 'الكمية'}
                disabled={!selectedLine}
                className="flex-1 h-8 px-2 border border-slate-300 rounded-lg font-mono text-xs disabled:bg-slate-100"
              />
              <button
                type="button"
                disabled={!selectedLine}
                onClick={() => {
                  const n = Number(qtyInputValue);
                  if (Number.isFinite(n) && n > 0) applyQtyFromPad(n);
                }}
                className="h-8 px-2.5 bg-[#0284C7] disabled:opacity-40 text-white rounded-lg text-[11px] font-bold whitespace-nowrap"
              >
                تعديل الكمية
              </button>
            </div>

            {selectedWeightItem ? (
              <div className="grid grid-cols-5 gap-1 overflow-y-auto">
                {WEIGHT_OPTIONS.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => applyQtyFromPad(g)}
                    className={`h-8 rounded-lg border text-[10px] font-mono font-bold transition-colors ${
                      selectedLine?.weight_grams === g
                        ? 'bg-[#102A43] text-white border-[#102A43]'
                        : 'bg-slate-50 border-slate-300 hover:bg-sky-100'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-5 gap-1 overflow-y-auto">
                {QTY_NUMS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    disabled={!selectedLine}
                    onClick={() => applyQtyFromPad(n)}
                    className={`h-8 rounded-lg border text-xs font-mono font-bold transition-colors disabled:opacity-40 ${
                      selectedLine?.qty === n
                        ? 'bg-[#102A43] text-white border-[#102A43]'
                        : 'bg-slate-50 border-slate-300 hover:bg-sky-100'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Quick Note Input Box */}
          <div className="bg-white border border-slate-300 rounded-xl p-2 shrink-0 space-y-1">
            <div className="text-[10px] font-bold text-slate-600">
              مربع الملاحظات السريعة
            </div>
            <input
              type="text"
              dir="rtl"
              value={quickNoteText}
              onChange={(e) => setQuickNoteText(e.target.value)}
              placeholder="اكتب ملاحظة ثم اختر زر الملاحظات بالأسفل…"
              className="w-full h-9 px-2.5 border border-slate-300 rounded-lg text-xs focus:outline-none focus:border-sky-600"
            />
          </div>
        </aside>
      </div>

      {/* ── Bottom Sticky Paybar (d-paybar — LTR order matching pos_quick.css) ── */}
      <footer
        dir="ltr"
        className="shrink-0 bg-[#f8fafc] border-t border-[#dbe4ee] p-[5px] flex lg:grid lg:grid-cols-[minmax(86px,0.8fr)_minmax(86px,0.8fr)_minmax(100px,0.9fr)_minmax(245px,2.1fr)_minmax(210px,1.8fr)_minmax(285px,2.4fr)] items-stretch gap-1.5 overflow-x-auto"
      >
        {/* 1. Leftmost: Print (.d-print-btn) */}
        <button
          type="button"
          dir="rtl"
          disabled={submitting || !lines.length}
          onClick={submitInvoice}
          className="shrink-0 min-w-[86px] h-12 lg:h-auto min-h-[48px] px-2 rounded-[9px] bg-[#dcfce7] hover:bg-[#bbf7d0] border border-[#bbf7d0] text-[#166534] disabled:opacity-50 disabled:cursor-not-allowed text-xs font-extrabold whitespace-nowrap flex items-center justify-center gap-1 transition-colors"
        >
          {submitting ? 'جارٍ الإصدار...' : '🖨️ طباعة'}
        </button>

        {/* 2. Calculator (.d-calc-btn) */}
        <button
          type="button"
          dir="rtl"
          disabled={!lines.length}
          onClick={() => {
            setReceivedCash('');
            setCalcOpen(true);
          }}
          className="shrink-0 min-w-[86px] h-12 lg:h-auto min-h-[48px] px-2 rounded-[9px] bg-[#eff6ff] hover:bg-[#dbeafe] border border-[#bfdbfe] text-[#334155] disabled:opacity-50 disabled:cursor-not-allowed text-[11.5px] font-extrabold whitespace-nowrap flex items-center justify-center gap-1 transition-colors"
        >
          🧮 الحاسبة
        </button>

        {/* 3. Emergency Price (.quick-emergency-btn) */}
        <button
          type="button"
          dir="rtl"
          disabled={!selectedLine}
          onClick={() => {
            if (!selectedLine) return;
            setEmergencyPrice(String(selectedLine.price));
            setEmergencyPermanent(false);
            setEmergencyOpen(true);
          }}
          className="shrink-0 min-w-[100px] h-12 lg:h-auto min-h-[48px] px-2 rounded-[9px] bg-[#FEFCE8] hover:bg-[#FEF3C7] hover:border-[#FACC15] border border-[#FDE68A] text-[#854D0E] disabled:cursor-not-allowed disabled:text-[#94A3B8] disabled:bg-[#F8FAFC] disabled:border-[#E2E8F0] text-[11px] font-black whitespace-nowrap flex items-center justify-center gap-1 transition-colors"
        >
          💰 سعر طارئ
        </button>

        {/* 4. Payment Methods (.pay-section) */}
        <div
          dir="rtl"
          className="shrink-0 min-w-[245px] bg-white border border-[#cbd5e1] rounded-[9px] p-[5px] flex flex-col justify-center"
        >
          <div className="text-[10px] font-extrabold text-[#475569] leading-none mb-[3px] text-center">
            طريقة الدفع
          </div>
          <div className="grid grid-cols-3 gap-[3px]">
            {(
              [
                ['cash', '💵 كاش'],
                ['transfer', '📲 محفظة'],
                ['deferred', '📒 آجل'],
              ] as Array<[PayMethod, string]>
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setPayMethod(m)}
                className={`h-[34px] min-h-[34px] px-1.5 rounded-[7px] border text-[10.5px] font-extrabold whitespace-nowrap transition-colors ${
                  payMethod === m
                    ? 'bg-[#e0f2fe] border-[#0284c7] text-[#0c4a6e]'
                    : 'bg-[#f8fafc] border-[#dbe4ee] text-[#334155] hover:bg-[#eff6ff]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* 5. Cashier Payment Controls (.cashier-payment-controls) */}
        <div
          dir="rtl"
          className="shrink-0 min-w-[210px] bg-white border border-[#cbd5e1] rounded-[9px] p-1 grid grid-cols-2 grid-rows-[30px_30px] gap-1"
        >
          <input
            type="text"
            inputMode="numeric"
            dir="ltr"
            value={cashierInvNo}
            onChange={(e) => setCashierInvNo(e.target.value.replace(/\D/g, ''))}
            placeholder="رقم الفاتورة"
            className="col-span-2 w-full min-w-0 h-[30px] px-[7px] py-[3px] border border-[#94a3b8] rounded-[6px] bg-[#f8fafc] text-[#0f172a] text-xs font-extrabold text-center focus:outline-none focus:border-[#0284c7]"
          />
          <button
            type="button"
            onClick={() => markExistingInvoicePaid('paid')}
            className="min-w-0 rounded-[6px] border border-[#86efac] bg-[#dcfce7] hover:bg-[#bbf7d0] text-[#166534] text-[11px] font-black whitespace-nowrap transition-colors"
          >
            ✓ مدفوع
          </button>
          <button
            type="button"
            onClick={() => markExistingInvoicePaid('unpaid')}
            className="min-w-0 rounded-[6px] border border-[#fcd34d] bg-[#fef3c7] hover:bg-[#fde68a] text-[#92400e] text-[11px] font-black whitespace-nowrap transition-colors"
          >
            × غير مدفوع
          </button>
        </div>

        {/* 6. Rightmost: 3 Note Action Buttons (.quick-bottom-notes) */}
        <div
          dir="rtl"
          className="shrink-0 min-w-[285px] grid grid-cols-3 items-stretch gap-1"
        >
          <button
            type="button"
            onClick={() => applyQuickNote('last')}
            className="min-h-[36px] px-1 py-[3px] rounded-[7px] border border-[#0F766E] bg-[#0F766E] hover:bg-[#115E59] hover:border-[#115E59] text-white text-[10px] font-extrabold leading-tight transition-colors"
          >
            🍽️ ملاحظة آخر صنف
          </button>
          <button
            type="button"
            onClick={() => applyQuickNote('selected')}
            className="min-h-[36px] px-1 py-[3px] rounded-[7px] border border-[#2563EB] bg-[#2563EB] hover:bg-[#1D4ED8] hover:border-[#1D4ED8] text-white text-[10px] font-extrabold leading-tight transition-colors"
          >
            🎯 ملاحظة الصنف
          </button>
          <button
            type="button"
            onClick={() => applyQuickNote('order')}
            className="min-h-[36px] px-1 py-[3px] rounded-[7px] border border-[#D97706] bg-[#D97706] hover:bg-[#B45309] hover:border-[#B45309] text-white text-[10px] font-extrabold leading-tight transition-colors"
          >
            📝 ملاحظات الطلب
          </button>
        </div>
      </footer>

      {/* ── Modals ── */}
      {discModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">الحسم وفاتورة مجانية</h3>
              <button type="button" onClick={() => setDiscModalOpen(false)}><X className="w-5 h-5" /></button>
            </div>
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-600">حسم مجاملة ثابت (ل.س):</div>
              <div className="grid grid-cols-3 gap-2">
                {COURTESY_DISCOUNTS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setCourtesyDiscount(d);
                      setDiscModalOpen(false);
                    }}
                    className={`h-10 rounded-xl font-mono text-sm font-bold border ${
                      courtesyDiscount === d ? 'bg-amber-600 text-white border-amber-600' : 'bg-slate-50 border-slate-300'
                    }`}
                  >
                    {formatNum(d, divide100)}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setIsFreeInvoice((v) => !v);
                setDiscModalOpen(false);
              }}
              className={`w-full h-11 rounded-xl font-bold text-sm ${
                isFreeInvoice ? 'bg-emerald-700 text-white' : 'bg-emerald-100 text-emerald-900'
              }`}
            >
              {isFreeInvoice ? 'إلغاء وسم المجاني' : 'تحويل الفاتورة إلى مجاني (0 ل.س)'}
            </button>
          </div>
        </div>
      )}

      {deliveryModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">🛵 بيانات التوصيل</h3>
              <button type="button" onClick={() => setDeliveryModalOpen(false)}><X className="w-5 h-5" /></button>
            </div>
            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="اسم الزبون"
              className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
            />
            <input
              type="tel"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="رقم الهاتف"
              className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
            />
            <input
              type="text"
              value={customerAddress}
              onChange={(e) => setCustomerAddress(e.target.value)}
              placeholder="العنوان"
              className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
            />
            <button
              type="button"
              onClick={() => {
                setOrderType('delivery');
                setDeliveryModalOpen(false);
              }}
              className="w-full h-10 bg-amber-500 text-slate-950 rounded-xl font-bold text-sm"
            >
              اعتماد التوصيل
            </button>
          </div>
        </div>
      )}

      {tableModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">اختر الطاولة</h3>
              <button type="button" onClick={() => setTableModalOpen(false)}><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {tables.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setOrderType('dinein');
                    setTableNo(t.name);
                    setTableModalOpen(false);
                  }}
                  className={`p-3 rounded-xl border text-xs font-bold ${
                    tableNo === t.name
                      ? 'bg-[#102A43] text-white border-[#102A43]'
                      : t.status === 'occupied'
                        ? 'bg-red-50 border-red-300 text-red-800'
                        : 'bg-white border-slate-300 hover:bg-sky-50'
                  }`}
                >
                  <div>{t.name}</div>
                  <div className="text-[10px] opacity-75 mt-0.5">{t.zone}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {extraModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">{extraModal.item.name}</h3>
              <button type="button" onClick={() => setExtraModal(null)}><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs text-slate-600">
              كل {extraModal.unit} إضافي: +{formatMoney(extraModal.extraPrice, divide100)}
            </p>
            <div className="flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={() => setExtraCount((c) => Math.max(0, c - 1))}
                className="w-11 h-11 rounded-xl bg-slate-200 font-bold text-xl"
              >
                −
              </button>
              <span className="font-mono text-3xl font-bold w-12 text-center">{extraCount}</span>
              <button
                type="button"
                onClick={() => setExtraCount((c) => Math.min(20, c + 1))}
                className="w-11 h-11 rounded-xl bg-slate-200 font-bold text-xl"
              >
                +
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                addItem(extraModal.item, {
                  extra_units: extraCount,
                  extra_unit: extraModal.unit,
                  extra_unit_price: extraModal.extraPrice,
                });
                setExtraModal(null);
              }}
              className="w-full h-11 bg-[#0284C7] text-white rounded-xl font-bold text-sm"
            >
              إضافة ({formatMoney(extraModal.item.price + extraCount * extraModal.extraPrice, divide100)})
            </button>
          </div>
        </div>
      )}

      {emergencyOpen && selectedLine && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl p-5 space-y-4">
            <h3 className="font-display text-lg font-bold">💰 سعر طارئ</h3>
            <p className="text-xs text-slate-600">{selectedLine.name}</p>
            <input
              type="number"
              min={0}
              value={emergencyPrice}
              onChange={(e) => setEmergencyPrice(e.target.value)}
              className="w-full h-11 px-3 border border-slate-300 rounded-xl font-mono text-lg text-center"
            />
            {role === 'manager' && selectedLine.item_id && !selectedLine.is_service && (
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={emergencyPermanent}
                  onChange={(e) => setEmergencyPermanent(e.target.checked)}
                />
                <span>تحديث السعر بشكل دائم في المنيو</span>
              </label>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const np = Math.max(0, Number(emergencyPrice) || 0);
                  const persist = emergencyPermanent && role === 'manager' && !selectedLine.is_service;
                  setLines((prev) =>
                    prev.map((l) =>
                      l.id === selectedLine.id
                        ? {
                            ...l,
                            price: np,
                            total: Math.round(np * l.qty),
                            is_free: np > 0 ? false : l.is_free,
                            price_override: true,
                            override_reason: persist ? 'دائم' : 'مؤقت',
                          }
                        : l
                    )
                  );
                  if (persist && selectedLine.item_id) {
                    setPersistOverrides((prev) => [
                      ...prev.filter((p) => p.item_id !== selectedLine.item_id),
                      { item_id: selectedLine.item_id!, new_price: np },
                    ]);
                  }
                  setEmergencyOpen(false);
                }}
                className="flex-1 h-10 bg-amber-500 text-slate-950 rounded-xl font-bold text-sm"
              >
                اعتماد
              </button>
              <button type="button" onClick={() => setEmergencyOpen(false)} className="px-4 h-10 bg-slate-100 rounded-xl text-sm font-bold">
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {calcOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">🧮 حاسبة الباقي</h3>
              <button type="button" onClick={() => setCalcOpen(false)}><X className="w-5 h-5" /></button>
            </div>
            <div className="flex justify-between text-sm font-bold">
              <span>المطلوب:</span>
              <span className="font-mono">{formatMoney(grandTotal, divide100)}</span>
            </div>
            <input
              type="number"
              autoFocus
              value={receivedCash}
              onChange={(e) => setReceivedCash(e.target.value)}
              placeholder="المبلغ المستلم"
              className="w-full h-11 px-3 border border-slate-300 rounded-xl font-mono text-lg text-center"
            />
            <div className="bg-slate-100 rounded-xl p-4 text-center">
              <div className="text-xs text-slate-500">الباقي للزبون</div>
              <div className="font-display text-2xl font-bold text-emerald-700 tabular-nums mt-1">
                {formatMoney(Math.max(0, (Number(receivedCash) || 0) - grandTotal), divide100)}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
