import { useMemo, useState } from 'react';
import {
  type Category,
  type InvoiceLine,
  type InvoiceRecord,
  type InvoiceStatus,
  type MenuItem,
  type PrintJobRecord,
  TIMED_CASHIERS,
  businessDay,
  formatNum,
  invoiceAccounting,
  invoiceIsFree,
} from '../shared/domain';
import { api } from '../lib/api';

interface InvoicesViewProps {
  invoices: InvoiceRecord[];
  categories: Category[];
  items: MenuItem[];
  divide100: boolean;
  onRefresh: () => void;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onGoPos?: () => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

type StatusFilter = '' | 'active' | InvoiceStatus;

const EDIT_ORPHAN_CATEGORY_ID = '__alfa_items_without_category__';

const STATUS_META: Record<InvoiceStatus, { label: string; icon: string; cls: string }> = {
  open: { label: 'مفتوحة', icon: '🟢', cls: 'bg-[#e6f2ec] text-[#1f5c43]' },
  pending: { label: 'معلقة', icon: '⏸️', cls: 'bg-[#fff8e6] text-[#92400e]' },
  printed: { label: 'منتهية', icon: '✅', cls: 'bg-[#e8f2fc] text-[#1d4ed8]' },
  modified: { label: 'معدّلة', icon: '✏️', cls: 'bg-[#fef3c7] text-[#92400e]' },
  cancelled: { label: 'ملغية', icon: '🔴', cls: 'bg-[#fee2e2] text-[#991b1b]' },
};

const CANCEL_REASONS = [
  'طلب العميل الإلغاء',
  'لم يرد على الهاتف',
  'خطأ في الطلب',
  'انتهى المخزون',
  'تأخر في التحضير',
  'مشكلة في الدفع',
  'زبون لم يحضر',
];

const PENDING_REASONS = [
  'العميل يفكر في الطلب',
  'انتظار موافقة',
  'العميل خرج مؤقتاً',
  'طلب تأجيل التحضير',
];

const RETURNABLE_CATEGORIES = new Set(['cat_drinks']);
const RETURNABLE_KEYWORDS = [
  'كتشب',
  'كاتشب',
  'مايونيز',
  'ثوم',
  'طحينة',
  'حار',
  'مستردة',
  'خردل',
  'بيبسي',
  'كولا',
  'عيران',
  'ماء',
  'ميرندا',
  'سفن',
  'فانتا',
  'ريد بول',
  'شاي معلب',
  'عصير معلب',
  'عصير طازج',
  'لبن',
  'حليب',
  'مناديل',
  'كيس',
  'كأس',
  'صحن',
  'ملعقة',
  'شوكة',
  'خل',
  'زيت',
  'ملح',
  'فلفل',
  'ليمون',
];

function normalizedFamily(value: unknown): string {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

function itemFamily(item: MenuItem): string {
  const raw = item.family || item.base_name || item.option_name || item.name;
  return normalizedFamily(raw) || 'أصناف أخرى';
}

function itemTitle(item: MenuItem): string {
  const v = item.variant_clean || String(item.variant || '').replace(/ - |-/g, ' ').trim();
  if (item.option_name && item.option_name !== item.family) return `${item.option_name} ${v}`.trim();
  return v || item.name || item.base_name || item.option_name || 'صنف';
}

function serviceKeyForInvoiceItem(it?: InvoiceLine | null): 'table' | 'delivery' | 'hall' | '' {
  if (!it) return '';
  if (it.id === 'service_table') return 'table';
  if (it.id === 'service_delivery') return 'delivery';
  if (it.id === 'service_hall') return 'hall';
  const n = String(it.name || '');
  if (it.is_service && /طاولة/.test(n)) return 'table';
  if (it.is_service && /توصيل/.test(n)) return 'delivery';
  if (it.is_service && /صالة/.test(n)) return 'hall';
  return '';
}

function invoiceItemDisplayName(it: InvoiceLine): string {
  const name = String(it.name || '');
  const extra = Math.floor(Number(it.extra_units) || 0);
  if (!extra || /\(\s*\+/.test(name)) return name;
  const unit = String(it.extra_unit || '');
  const label =
    unit === 'سيخ'
      ? extra === 1
        ? 'سيخ'
        : extra === 2
          ? 'سيخين'
          : `${extra} أسياخ`
      : extra === 1
        ? 'قطعة'
        : extra === 2
          ? 'قطعتين'
          : `${extra} قطع`;
  return `${name} (+ ${label})`;
}

function invNoLabel(inv: InvoiceRecord): string {
  const no = inv.print_no != null ? Number(inv.print_no) : Number(inv.no);
  return `#${Number.isFinite(no) && no > 0 ? no : inv.id}`;
}

function invoiceSortNo(inv: InvoiceRecord): number {
  const no = inv.print_no != null ? Number(inv.print_no) : Number(inv.no);
  return Number.isFinite(no) && no > 0 ? no : 0;
}

function invoicesTypeLabel(inv: InvoiceRecord): string {
  if (inv.is_online) return 'أونلاين';
  if ((Number(inv.service_delivery) || 0) > 0 || inv.items.some((x) => serviceKeyForInvoiceItem(x) === 'delivery')) {
    return 'توصيل';
  }
  if ((Number(inv.service_table) || 0) > 0 || inv.items.some((x) => serviceKeyForInvoiceItem(x) === 'table')) {
    return 'طاولة';
  }
  const map: Record<string, string> = {
    dinein: 'طاولة',
    takeaway: 'سفري',
    delivery: 'توصيل',
    contract: 'عقد',
    online: 'أونلاين',
  };
  return map[String(inv.type || '').toLowerCase()] || inv.type || '—';
}

function invoicesPayLabel(pay: string): string {
  const map: Record<string, string> = {
    cash: 'نقدي',
    deferred: 'آجل',
    partial: 'جزئي',
    card: 'بطاقة',
    transfer: 'تحويل',
  };
  return map[String(pay || '').toLowerCase()] || pay || '—';
}

function cashTimingLabel(inv: InvoiceRecord): string {
  if (inv.shift_kind === 'manager') return 'الإدارة';
  const info = TIMED_CASHIERS[inv.shift_kind];
  return info ? info.label : String(inv.shift_kind || inv.cashier_key || 'غير محدد');
}

function paymentCollectorText(inv: InvoiceRecord): string {
  if (invoiceIsFree(inv)) return 'غير مالي — مجاني';
  const entries = inv.payment_history || [];
  const last = entries.length ? entries[entries.length - 1] : null;
  if (!last || last.status !== 'paid') return 'لم يُحصّل بعد';
  const kind = String(last.shift_key || '').split(':')[0] as 'cash1' | 'cash2' | 'cash3';
  const timing = TIMED_CASHIERS[kind]?.label || last.shift_key || '';
  return [last.cashier, timing].filter(Boolean).join(' · ') || 'مسجّل';
}

function isItemReturnableAuto(invItem: InvoiceLine, allMenuItems: MenuItem[]): boolean {
  const menuItem = allMenuItems.find((i) => i.id === (invItem.item_id || invItem.id));
  if (menuItem && RETURNABLE_CATEGORIES.has(menuItem.category_id)) return true;
  const name = (invItem.name || '').toLowerCase();
  return RETURNABLE_KEYWORDS.some((kw) => name.includes(kw));
}

function calcDisplayTotal(inv: InvoiceRecord): number {
  const items = inv.items || [];
  const itemTotal = items
    .filter((it) => !serviceKeyForInvoiceItem(it))
    .reduce((s, x) => s + Number(x.total || 0), 0);
  const serviceLines = items.filter((it) => Boolean(serviceKeyForInvoiceItem(it)));
  const topServiceTotal =
    (Number(inv.service_table) || 0) + (Number(inv.service_delivery) || 0) + (Number(inv.service_hall) || 0);
  const serviceTotal = serviceLines.length
    ? serviceLines.reduce((s, x) => s + Number(x.total || 0), 0)
    : topServiceTotal;
  return Math.max(0, itemTotal + serviceTotal - (Number(inv.discount) || 0) - (Number(inv.courtesy_discount) || 0));
}

interface ConfirmState {
  open: boolean;
  title: string;
  msg: string;
  danger?: boolean;
  onConfirm: (() => void | Promise<void>) | null;
}

export function InvoicesView({
  invoices,
  categories,
  items,
  divide100,
  onRefresh,
  onOpenPrintPreview,
  onGoPos,
  onNotify,
}: InvoicesViewProps) {
  const today = businessDay();
  const [selectedId, setSelectedId] = useState('');
  const [filterStatus, setFilterStatus] = useState<StatusFilter>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [todayOnly, setTodayOnly] = useState(true);
  const [busy, setBusy] = useState(false);

  // Add/Replace 3-step picker modal
  const [addMode, setAddMode] = useState(false);
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);
  const [activeFamily, setActiveFamily] = useState<string | null>(null);
  const [pendingItemId, setPendingItemId] = useState<string | null>(null);
  const [customQty, setCustomQty] = useState('');

  // Item / Invoice edit modals
  const [itemNoteModal, setItemNoteModal] = useState<{ open: boolean; idx: number; value: string }>({
    open: false,
    idx: -1,
    value: '',
  });
  const [invoiceNoteModal, setInvoiceNoteModal] = useState<{ open: boolean; value: string }>({
    open: false,
    value: '',
  });
  const [itemPriceModal, setItemPriceModal] = useState<{ open: boolean; idx: number; value: string }>({
    open: false,
    idx: -1,
    value: '',
  });

  // Cancel modal
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelReasonCustom, setCancelReasonCustom] = useState('');
  const [cancelPrepared, setCancelPrepared] = useState(true);
  const [cancelItemsState, setCancelItemsState] = useState<Record<string, 'prepared' | 'returnable'>>({});

  // Pending modal
  const [pendingModalOpen, setPendingModalOpen] = useState(false);
  const [pendingReason, setPendingReason] = useState('');

  // Custom confirm modal (zero window.confirm)
  const [confirmState, setConfirmState] = useState<ConfirmState>({
    open: false,
    title: '',
    msg: '',
    danger: false,
    onConfirm: null,
  });

  const selectedInvoice = useMemo(
    () => invoices.find((i) => i.id === selectedId) || null,
    [invoices, selectedId]
  );

  const countBase = useMemo(
    () => (todayOnly ? invoices.filter((i) => i.date === today) : invoices),
    [invoices, todayOnly, today]
  );

  const counts = useMemo(
    () => ({
      active: countBase.filter((i) => i.status === 'open' || i.status === 'pending' || i.status === 'modified').length,
      open: countBase.filter((i) => i.status === 'open').length,
      pending: countBase.filter((i) => i.status === 'pending').length,
      printed: countBase.filter((i) => i.status === 'printed').length,
      modified: countBase.filter((i) => i.status === 'modified').length,
      cancelled: countBase.filter((i) => i.status === 'cancelled').length,
      all: countBase.length,
    }),
    [countBase]
  );

  const filteredInvoices = useMemo(() => {
    let list = [...countBase];
    if (filterStatus === 'active') {
      list = list.filter((i) => i.status === 'open' || i.status === 'pending' || i.status === 'modified');
    } else if (filterStatus) {
      list = list.filter((i) => i.status === filterStatus);
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((i) =>
        `${invNoLabel(i)} ${i.no} ${i.customer_name || ''} ${i.customer_phone || ''} ${i.table_no || ''} ${i.type || ''} ${i.status || ''}`
          .toLowerCase()
          .includes(q)
      );
    }
    list.sort((a, b) => {
      const an = invoiceSortNo(a);
      const bn = invoiceSortNo(b);
      if (an !== bn) return sortDir === 'desc' ? bn - an : an - bn;
      const d = (a.created_at || '').localeCompare(b.created_at || '');
      return sortDir === 'desc' ? -d : d;
    });
    return list;
  }, [countBase, filterStatus, searchQuery, sortDir]);

  // All catalog categories including inactive & empty + orphan items
  const editCatalogCategories = useMemo(() => {
    const result = [...categories].sort(
      (a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || a.name.localeCompare(b.name, 'ar')
    );
    const known = new Set(categories.map((c) => String(c.id)));
    const orphanCount = items.filter((it) => !known.has(String(it.category_id))).length;
    if (orphanCount > 0) {
      result.push({
        id: EDIT_ORPHAN_CATEGORY_ID,
        name: 'أصناف بلا تصنيف',
        icon: '📦',
        sort_order: Number.MAX_SAFE_INTEGER,
        is_active: true,
      });
    }
    return result;
  }, [categories, items]);

  function getCategoryItems(categoryId: string): MenuItem[] {
    if (categoryId === EDIT_ORPHAN_CATEGORY_ID) {
      const known = new Set(categories.map((c) => String(c.id)));
      return items
        .filter((it) => !known.has(String(it.category_id)))
        .sort((a, b) => (a.item_order || 0) - (b.item_order || 0));
    }
    return items
      .filter((it) => String(it.category_id) === String(categoryId))
      .sort((a, b) => (a.item_order || 0) - (b.item_order || 0));
  }

  const activeCategoryItems = useMemo(
    () => (activeCategoryId ? getCategoryItems(activeCategoryId) : []),
    [activeCategoryId, categories, items]
  );

  const families = useMemo(
    () => Array.from(new Set(activeCategoryItems.map(itemFamily))),
    [activeCategoryItems]
  );

  const finalPickerItems = useMemo(() => {
    if (!activeCategoryId || !activeFamily) return [];
    const wanted = normalizedFamily(activeFamily);
    return activeCategoryItems.filter((it) => normalizedFamily(itemFamily(it)) === wanted);
  }, [activeCategoryId, activeFamily, activeCategoryItems]);

  const pendingItem = useMemo(
    () => items.find((i) => i.id === pendingItemId) || null,
    [items, pendingItemId]
  );

  function showConfirm(msg: string, onConfirm: () => void | Promise<void>, opts?: { title?: string; danger?: boolean }) {
    setConfirmState({
      open: true,
      title: opts?.title || 'تأكيد',
      msg,
      danger: Boolean(opts?.danger),
      onConfirm,
    });
  }

  function closeConfirm() {
    setConfirmState((prev) => ({ ...prev, open: false, onConfirm: null }));
  }

  async function runConfirm() {
    const fn = confirmState.onConfirm;
    closeConfirm();
    if (fn) await fn();
  }

  function invoiceCanModify(inv: InvoiceRecord | null): inv is InvoiceRecord {
    return Boolean(inv && !inv.is_online && ['open', 'pending', 'printed', 'modified'].includes(inv.status));
  }

  /* ── Actions ── */
  async function handleTogglePaid(inv: InvoiceRecord) {
    if (busy) return;
    setBusy(true);
    try {
      const next = inv.payment_status === 'paid' ? 'unpaid' : 'paid';
      await api.updateInvoicePayment(inv.id, next, 'cash');
      onRefresh();
      onNotify(`تم تحديث حالة التحصيل للفاتورة ${invNoLabel(inv)}`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تحديث حالة التحصيل', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleFreeTag(inv: InvoiceRecord) {
    if (!invoiceCanModify(inv) || busy) return;
    const isFree = invoiceIsFree(inv);
    const nextTag = isFree ? '' : 'مجاني';
    const detail = nextTag ? 'وسم الفاتورة: مجاني' : 'إزالة وسم الفاتورة: مجاني';
    setBusy(true);
    try {
      await api.updateInvoice(inv.id, {
        invoice_tag: nextTag,
        modification: { type: 'tag', detail, tag: nextTag },
        log_text: `🏷️ ${detail}`,
        mark_modified: false,
      });
      onRefresh();
      onNotify(nextTag ? '🆓 تم وسم الفاتورة: مجاني' : 'تمت إزالة وسم مجاني', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تحديث الوسم', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handlePrintBoth(inv: InvoiceRecord) {
    if (busy) return;
    setBusy(true);
    try {
      const isMod = Boolean((inv.modifications && inv.modifications.length > 0) || inv.status === 'modified');
      const cashierRes = await api.printInvoice(inv.id, 'cashier', null, undefined, isMod);
      await api.printInvoice(inv.id, 'kitchen', null, undefined, isMod);
      onOpenPrintPreview(cashierRes.job);
      onRefresh();
      onNotify(`تم إرسال الفاتورة ${invNoLabel(inv)} للطباعة`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّرت الطباعة', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handlePrintKitchenMod(inv: InvoiceRecord) {
    const mods = inv.modifications || [];
    if (!mods.length) {
      showConfirm('لا توجد تعديلات جديدة بعد.\nهل تريد طباعة الفاتورة المحدّثة كاملة؟', () => handlePrintBoth(inv), {
        title: '🖨️ طباعة',
      });
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const res = await api.printInvoiceModification(inv.id);
      onOpenPrintPreview(res.job);
      onRefresh();
      onNotify(`تم إرسال إشعار التعديل للمطبخ (${mods.length} تعديل)`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّرت طباعة إشعار المطبخ', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddItem(qty: number) {
    const inv = selectedInvoice;
    const item = pendingItem;
    if (!invoiceCanModify(inv) || !item || busy) return;
    const price = Number(item.price) || 0;
    if (!(price > 0)) {
      onNotify('لا يمكن إضافة صنف بلا سعر بيع', 'err');
      return;
    }
    const title = itemTitle(item);
    const family = itemFamily(item);
    const name =
      item.option_name && item.option_name !== item.family
        ? title
        : family && family !== title
          ? `${family} ${title}`.trim()
          : title;

    const newLine: InvoiceLine = {
      id: item.id,
      item_id: item.id,
      name,
      qty,
      price,
      total: Math.round(price * qty),
      note: '',
      added_now: true,
      category_name: item.category_name,
      family: item.family,
    };

    setBusy(true);
    try {
      await api.updateInvoice(inv.id, {
        items: [...inv.items, newLine],
        modification: { type: 'add', detail: `${formatNum(qty)}× ${title}` },
        log_text: `➕ إضافة ${formatNum(qty)}× ${title}`,
      });
      setPendingItemId(null);
      setCustomQty('');
      setAddMode(false);
      setActiveCategoryId(null);
      setActiveFamily(null);
      onRefresh();
      onNotify(`تمت إضافة ${formatNum(qty)}× ${title}`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّرت إضافة الصنف', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleDecreaseItem(inv: InvoiceRecord, idx: number) {
    const it = inv.items[idx];
    if (!it || busy) return;
    const oldQty = Number(it.qty || 0);
    if (oldQty <= 1) {
      handleRemoveItem(inv, idx);
      return;
    }
    const unit = Number(it.total || 0) / oldQty;
    const nextQty = oldQty - 1;
    const nextItems = inv.items.map((line, i) =>
      i === idx ? { ...line, qty: nextQty, total: Math.round(unit * nextQty) } : line
    );
    setBusy(true);
    try {
      await api.updateInvoice(inv.id, {
        items: nextItems,
        modification: { type: 'decrease', detail: `−1 من ${it.name} (الكمية الجديدة: ${formatNum(nextQty)})` },
        log_text: `➖ إنقاص 1 من ${it.name}`,
      });
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر إنقاص الكمية', 'err');
    } finally {
      setBusy(false);
    }
  }

  function handleRemoveItem(inv: InvoiceRecord, idx: number) {
    const it = inv.items[idx];
    if (!it) return;
    showConfirm(
      `حذف الصنف من الفاتورة؟\n${it.name || ''}`,
      async () => {
        setBusy(true);
        try {
          const nextItems = inv.items.filter((_, i) => i !== idx);
          await api.updateInvoice(inv.id, {
            items: nextItems,
            modification: { type: 'remove', detail: `${it.qty}× ${it.name}` },
            log_text: `🗑️ حذف ${it.name}`,
          });
          onRefresh();
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'تعذّر حذف الصنف', 'err');
        } finally {
          setBusy(false);
        }
      },
      { title: '🗑️ حذف صنف', danger: true }
    );
  }

  function handleReplaceItem(inv: InvoiceRecord, idx: number) {
    const it = inv.items[idx];
    if (!it) return;
    showConfirm(
      `سيُحذف: ${it.name}\nثم اختر البديل من القائمة.`,
      async () => {
        setBusy(true);
        try {
          const nextItems = inv.items.filter((_, i) => i !== idx);
          await api.updateInvoice(inv.id, {
            items: nextItems,
            modification: { type: 'replace', detail: `حُذف: ${it.name} ← بانتظار البديل` },
            log_text: `↔️ استبدال ${it.name}`,
          });
          onRefresh();
          setAddMode(true);
          setActiveCategoryId(null);
          setActiveFamily(null);
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'تعذّر استبدال الصنف', 'err');
        } finally {
          setBusy(false);
        }
      },
      { title: '🔄 استبدال صنف' }
    );
  }

  async function saveItemNote() {
    const inv = selectedInvoice;
    const idx = itemNoteModal.idx;
    const it = inv?.items[idx];
    if (!invoiceCanModify(inv) || !it) {
      setItemNoteModal({ open: false, idx: -1, value: '' });
      return;
    }
    const next = itemNoteModal.value.trim();
    const prev = String(it.note || '').trim();
    setItemNoteModal({ open: false, idx: -1, value: '' });
    if (next === prev) return;
    setBusy(true);
    try {
      const nextItems = inv.items.map((line, i) => (i === idx ? { ...line, note: next } : line));
      await api.updateInvoice(inv.id, {
        items: nextItems,
        modification: {
          type: 'item_note',
          detail: `${it.name}: ${prev || 'بدون ملاحظة'} → ${next || 'حذف الملاحظة'}`,
        },
        log_text: `📝 ملاحظة الصنف: ${it.name}`,
      });
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حفظ ملاحظة الصنف', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function saveInvoiceNote() {
    const inv = selectedInvoice;
    if (!invoiceCanModify(inv)) {
      setInvoiceNoteModal({ open: false, value: '' });
      return;
    }
    const next = invoiceNoteModal.value.trim();
    const prev = String(inv.notes || '').trim();
    setInvoiceNoteModal({ open: false, value: '' });
    if (next === prev) return;
    setBusy(true);
    try {
      await api.updateInvoice(inv.id, {
        notes: next,
        modification: {
          type: 'order_note',
          detail: `${prev || 'بدون ملاحظة'} → ${next || 'حذف الملاحظة'}`,
        },
        log_text: '📝 تعديل ملاحظة الطلب/الفاتورة',
      });
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حفظ ملاحظة الطلب', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function saveItemPrice() {
    const inv = selectedInvoice;
    const idx = itemPriceModal.idx;
    const it = inv?.items[idx];
    if (!invoiceCanModify(inv) || !it) {
      setItemPriceModal({ open: false, idx: -1, value: '' });
      return;
    }
    if (it.is_free_addon) {
      setItemPriceModal({ open: false, idx: -1, value: '' });
      onNotify('الإضافة المجانية تبقى بقيمة 0 ل.س', 'err');
      return;
    }
    const price = Number(itemPriceModal.value);
    if (!Number.isFinite(price) || price < 0) {
      onNotify('أدخل سعراً صحيحاً', 'err');
      return;
    }
    const oldPrice = Number(it.price) || 0;
    setItemPriceModal({ open: false, idx: -1, value: '' });
    if (price === oldPrice) return;
    setBusy(true);
    try {
      const qty = Number(it.qty) || 0;
      const nextItems = inv.items.map((line, i) =>
        i === idx
          ? {
              ...line,
              original_price: line.original_price != null ? line.original_price : oldPrice,
              price,
              total: Number((price * qty).toFixed(2)),
              price_override: true,
              override_reason: 'تعديل السعر من شاشة الفواتير',
            }
          : line
      );
      await api.updateInvoice(inv.id, {
        items: nextItems,
        modification: { type: 'price', detail: `${it.name}: ${oldPrice} → ${price}` },
        log_text: `💰 تعديل سعر ${it.name}: ${oldPrice} → ${price}`,
      });
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تعديل السعر', 'err');
    } finally {
      setBusy(false);
    }
  }

  /* ── Cancel modal logic ── */
  function openCancelModal(inv: InvoiceRecord) {
    setCancelReason('');
    setCancelReasonCustom('');
    setCancelPrepared(true);
    const map: Record<string, 'prepared' | 'returnable'> = {};
    for (const it of inv.items || []) {
      map[it.id || it.name] = isItemReturnableAuto(it, items) ? 'returnable' : 'prepared';
    }
    setCancelItemsState(map);
    setCancelModalOpen(true);
  }

  function applyPreparationState(inv: InvoiceRecord, state: 'prepared' | 'unprepared') {
    const isPrep = state === 'prepared';
    setCancelPrepared(isPrep);
    const map: Record<string, 'prepared' | 'returnable'> = {};
    for (const it of inv.items || []) {
      map[it.id || it.name] = isPrep ? (isItemReturnableAuto(it, items) ? 'returnable' : 'prepared') : 'returnable';
    }
    setCancelItemsState(map);
  }

  function getCancelStats(inv: InvoiceRecord) {
    const prepared: InvoiceLine[] = [];
    const returnable: InvoiceLine[] = [];
    for (const it of inv.items || []) {
      const st = cancelItemsState[it.id || it.name] || 'prepared';
      if (st === 'returnable') returnable.push(it);
      else prepared.push(it);
    }
    return {
      prepared,
      returnable,
      preparedTotal: prepared.reduce((s, it) => s + (Number(it.total) || 0), 0),
      returnableTotal: returnable.reduce((s, it) => s + (Number(it.total) || 0), 0),
    };
  }

  async function confirmCancel(inv: InvoiceRecord) {
    const reason = cancelReasonCustom.trim() || cancelReason.trim();
    if (!reason || busy) return;
    const stats = getCancelStats(inv);
    setBusy(true);
    try {
      await api.cancelInvoice(
        inv.id,
        reason,
        stats.returnable.map((l) => l.id),
        {
          preparationState: cancelPrepared ? 'prepared' : 'unprepared',
          cancelItemsMap: cancelItemsState,
        }
      );
      setCancelModalOpen(false);
      onRefresh();
      onNotify(`تم إلغاء الفاتورة ${invNoLabel(inv)} ومعالجة المخزون`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر إلغاء الفاتورة', 'err');
    } finally {
      setBusy(false);
    }
  }

  /* ── Pending / Reopen ── */
  async function confirmPending(inv: InvoiceRecord) {
    if (busy) return;
    setBusy(true);
    try {
      await api.setInvoicePending(inv.id, pendingReason.trim() || 'تعليق');
      setPendingModalOpen(false);
      setPendingReason('');
      onRefresh();
      onNotify(`تم تعليق الفاتورة ${invNoLabel(inv)}`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تعليق الفاتورة', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleReopen(inv: InvoiceRecord) {
    if (busy) return;
    setBusy(true);
    try {
      await api.reopenInvoice(inv.id);
      onRefresh();
      onNotify(`تمت إعادة فتح الفاتورة ${invNoLabel(inv)}`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّرت إعادة الفتح', 'err');
    } finally {
      setBusy(false);
    }
  }

  /* ── Online Permanent Delete ── */
  function handleDeleteOnline(inv: InvoiceRecord) {
    if (!inv.is_online) return;
    showConfirm(
      `حذف فاتورة الأونلاين ${invNoLabel(inv)} نهائياً؟\nلا يمكن التراجع عن الحذف.`,
      async () => {
        setBusy(true);
        try {
          await api.deleteOnlineInvoice(inv.id);
          setSelectedId('');
          setAddMode(false);
          onRefresh();
          onNotify('🗑️ حُذفت فاتورة الأونلاين نهائياً', 'ok');
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'تعذّر حذف فاتورة الأونلاين', 'err');
        } finally {
          setBusy(false);
        }
      },
      { title: '🗑️ حذف نهائي', danger: true }
    );
  }

  function renderStatusBadge(status: InvoiceStatus) {
    const st = STATUS_META[status] || { label: status || '—', icon: '⚪', cls: 'bg-slate-100 text-slate-600' };
    return (
      <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${st.cls}`}>
        {st.icon} {st.label}
      </span>
    );
  }

  function renderPaymentBadge(inv: InvoiceRecord) {
    if (invoiceIsFree(inv)) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black whitespace-nowrap text-[#7a4a00] bg-[#fff8e6] border border-[#e5c36b]">
          🆓 مجاني
        </span>
      );
    }
    const paid = inv.payment_status === 'paid';
    return (
      <span
        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black whitespace-nowrap border ${
          paid
            ? 'text-[#166534] bg-[#dcfce7] border-[#86efac]'
            : 'text-[#92400e] bg-[#fef3c7] border-[#fcd34d]'
        }`}
      >
        {paid ? '✓ مدفوع' : '⏳ غير مدفوع'}
      </span>
    );
  }

  return (
    <div className="min-h-[calc(100vh-5rem)] bg-slate-100 rounded-2xl overflow-hidden flex flex-col border border-slate-200">
      {/* Topbar matching invoices.css */}
      <header className="sticky top-0 z-30 bg-[#102A43] text-white h-[54px] px-4 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => {
            if (selectedId) {
              setSelectedId('');
              setAddMode(false);
            } else if (onGoPos) {
              onGoPos();
            }
          }}
          className="bg-white/15 hover:bg-white/25 px-3.5 py-1.5 rounded-lg text-sm font-bold whitespace-nowrap transition-colors"
        >
          {selectedId ? '‹ القائمة' : '‹ البيع'}
        </button>

        <div className="flex items-center justify-center gap-2 font-extrabold text-base flex-1 truncate">
          <span>🧾</span>
          <span>الفواتير</span>
          {selectedInvoice && renderStatusBadge(selectedInvoice.status)}
        </div>

        {selectedId ? (
          <button
            type="button"
            onClick={() => {
              setSelectedId('');
              setAddMode(false);
              setActiveCategoryId(null);
              setActiveFamily(null);
            }}
            className="bg-white/15 hover:bg-white/25 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors"
          >
            📋 القائمة
          </button>
        ) : (
          <button
            type="button"
            onClick={onRefresh}
            className="bg-white/15 hover:bg-white/25 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors"
          >
            🔄 تحديث
          </button>
        )}
      </header>

      {/* Body container matching invoices.css max-width: 680px */}
      <div className="flex-1 w-full max-w-[680px] mx-auto px-3 py-3.5 pb-10 flex flex-col gap-2.5">
        {!selectedId ? (
          <>
            {/* Day scope bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-[9px] bg-[#eff6ff] border border-[#bfdbfe] text-[#1e3a8a] text-xs font-extrabold">
              <span>
                📅 {todayOnly ? `فواتير يوم العمل: ${today}` : 'جميع الأيام المحفوظة'} ·{' '}
                {sortDir === 'desc' ? 'مرتبة من الرقم الأكبر إلى الأصغر' : 'مرتبة من الرقم الأصغر إلى الأكبر'}
              </span>
              <button
                type="button"
                onClick={() => setTodayOnly((v) => !v)}
                className="px-2.5 py-1 rounded-md bg-white border border-[#93c5fd] text-[#1d4ed8] text-[11px] font-bold hover:bg-blue-50"
              >
                {todayOnly ? 'عرض كل الأيام' : 'اليوم فقط'}
              </button>
            </div>

            {/* Status filter pills + Sort button */}
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {(
                [
                  { key: 'active', label: 'نشطة', icon: '⚡', count: counts.active },
                  { key: 'open', label: 'مفتوحة', icon: '🟢', count: counts.open },
                  { key: 'pending', label: 'معلقة', icon: '⏸️', count: counts.pending },
                  { key: 'printed', label: 'منتهية', icon: '✅', count: counts.printed },
                  { key: 'modified', label: 'معدّلة', icon: '✏️', count: counts.modified },
                  { key: 'cancelled', label: 'ملغية', icon: '🔴', count: counts.cancelled },
                  { key: '', label: 'الكل', icon: '🗂️', count: counts.all },
                ] as Array<{ key: StatusFilter; label: string; icon: string; count: number }>
              ).map((f) => {
                const active = filterStatus === f.key;
                return (
                  <button
                    key={f.key || 'all'}
                    type="button"
                    onClick={() => {
                      setFilterStatus(f.key);
                      setSearchQuery('');
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border-[1.5px] text-xs font-bold whitespace-nowrap shrink-0 transition-all ${
                      active
                        ? 'bg-[#102A43] border-[#102A43] text-white'
                        : 'bg-white border-slate-200 text-slate-600 hover:border-sky-500 hover:text-sky-700'
                    }`}
                  >
                    <span>{f.icon}</span>
                    <span>{f.label}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[11px] font-mono ${
                        active ? 'bg-white/20 text-white' : 'bg-black/10 text-slate-700'
                      }`}
                    >
                      {f.count}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border-[1.5px] border-sky-500 bg-sky-50 text-sky-700 hover:bg-sky-600 hover:text-white text-xs font-bold whitespace-nowrap shrink-0 transition-colors"
                title="عكس ترتيب الفواتير"
              >
                {sortDir === 'desc' ? '⬇️ الرقم الأكبر أولاً' : '⬆️ الرقم الأصغر أولاً'}
              </button>
            </div>

            {/* Live Search Bar */}
            <div className="relative">
              <input
                type="search"
                dir="rtl"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="رقم فاتورة / اسم عميل / صالة..."
                className="w-full py-2.5 px-3.5 rounded-xl border-[1.5px] border-slate-200 bg-white text-[#102A43] text-sm outline-none focus:border-sky-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-xl leading-none"
                >
                  ×
                </button>
              )}
            </div>

            {/* Invoice Rows List */}
            <div className="flex flex-col gap-1.5">
              {filteredInvoices.map((inv) => {
                const free = invoiceIsFree(inv);
                const typeLabel = invoicesTypeLabel(inv);
                const courtesy = Number(inv.courtesy_discount) || 0;
                const modCount = inv.modifications?.length || 0;
                return (
                  <button
                    key={inv.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(inv.id);
                      setAddMode(false);
                      setActiveCategoryId(null);
                      setActiveFamily(null);
                    }}
                    className="w-full flex items-center justify-between gap-2.5 px-3.5 py-3 bg-white border-[1.5px] border-slate-200 hover:border-sky-500 hover:bg-slate-50 rounded-xl text-right transition-all"
                  >
                    <div className="flex-1 flex flex-col gap-1 min-w-0">
                      <div className="text-[0.95rem] font-extrabold text-[#102A43] font-mono">
                        {invNoLabel(inv)}
                        {modCount > 0 && (
                          <span className="mr-2 font-sans text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                            {modCount} تعديل بانتظار المطبخ
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 truncate">
                        {inv.table_no || inv.customer_name || typeLabel}
                        {inv.time ? ` · ${inv.time}` : ''}
                        {!todayOnly && inv.date ? ` · ${inv.date}` : ''}
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <div className="flex items-center gap-1 flex-wrap justify-end">
                        {inv.is_online && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-50 text-indigo-700 border border-indigo-200">
                            🛵 أونلاين
                          </span>
                        )}
                        {free && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black text-[#7a4a00] bg-[#fff1c7] border border-[#e5c36b]">
                            🆓 {inv.invoice_tag || 'مجاني'}
                          </span>
                        )}
                        {courtesy > 0 && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black text-[#92400e] bg-[#fef3c7] border border-[#f59e0b]">
                            💸 حسم {formatNum(courtesy, divide100)} ل.س
                          </span>
                        )}
                        {renderPaymentBadge(inv)}
                        {renderStatusBadge(inv.status)}
                      </div>
                      <div className="text-sm font-extrabold text-[#102A43] font-mono tabular-nums">
                        {free ? (
                          'مجاني'
                        ) : (
                          <>
                            {formatNum(calcDisplayTotal(inv), divide100)}{' '}
                            <small className="font-sans text-[11px] font-normal text-slate-500">ل.س</small>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}

              {filteredInvoices.length === 0 && (
                <div className="py-14 flex flex-col items-center gap-2 text-slate-500 bg-white border border-slate-200 rounded-xl">
                  <span className="text-4xl">📭</span>
                  <p className="text-sm font-bold">لا توجد فواتير في هذه الفئة</p>
                </div>
              )}
            </div>
          </>
        ) : !selectedInvoice ? (
          <div className="py-14 flex flex-col items-center gap-2 text-slate-500 bg-white border border-slate-200 rounded-xl">
            <span className="text-4xl">⚠️</span>
            <p className="text-sm font-bold">الفاتورة غير موجودة</p>
          </div>
        ) : (
          <InvoiceDetailView
            inv={selectedInvoice}
            divide100={divide100}
            busy={busy}
            addMode={addMode}
            onToggleAddMode={() => {
              setAddMode((v) => !v);
              setActiveCategoryId(null);
              setActiveFamily(null);
            }}
            onToggleFreeTag={() => handleToggleFreeTag(selectedInvoice)}
            onTogglePaid={() => handleTogglePaid(selectedInvoice)}
            onPrintBoth={() => handlePrintBoth(selectedInvoice)}
            onPrintKitchenMod={() => handlePrintKitchenMod(selectedInvoice)}
            onOpenInvoiceNote={() =>
              setInvoiceNoteModal({ open: true, value: String(selectedInvoice.notes || '') })
            }
            onOpenPending={() => {
              setPendingReason('');
              setPendingModalOpen(true);
            }}
            onReopen={() => handleReopen(selectedInvoice)}
            onOpenCancel={() => openCancelModal(selectedInvoice)}
            onDeleteOnline={() => handleDeleteOnline(selectedInvoice)}
            onDecreaseItem={(idx) => handleDecreaseItem(selectedInvoice, idx)}
            onReplaceItem={(idx) => handleReplaceItem(selectedInvoice, idx)}
            onOpenItemNote={(idx) =>
              setItemNoteModal({
                open: true,
                idx,
                value: String(selectedInvoice.items[idx]?.note || ''),
              })
            }
            onOpenItemPrice={(idx) => {
              const it = selectedInvoice.items[idx];
              if (!it || it.is_free_addon) return;
              setItemPriceModal({ open: true, idx, value: String(Number(it.price) || 0) });
            }}
            onRemoveItem={(idx) => handleRemoveItem(selectedInvoice, idx)}
            renderStatusBadge={renderStatusBadge}
            renderPaymentBadge={renderPaymentBadge}
          />
        )}
      </div>

      {/* 3-Step Add / Replace Picker Modal */}
      {addMode && selectedInvoice && invoiceCanModify(selectedInvoice) && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-3"
          onClick={() => setAddMode(false)}
        >
          <section
            role="dialog"
            aria-label="إضافة أو استبدال صنف"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[600px] max-h-[85vh] bg-white rounded-2xl shadow-2xl overflow-hidden flex flex-col"
          >
            <header className="bg-[#102A43] text-white px-4 py-3 flex items-center justify-between gap-2">
              <div>
                <strong className="text-sm block">
                  {activeFamily
                    ? `🍔 اختر الصنف من «${activeFamily}»`
                    : activeCategoryId
                      ? `🍽️ اختر المجموعة من «${editCatalogCategories.find((c) => c.id === activeCategoryId)?.name || ''}»`
                      : '➕ إضافة أو استبدال صنف'}
                </strong>
                <small className="text-[11px] text-white/75">
                  {activeFamily
                    ? 'اختر المادة المطلوبة لإضافتها إلى الفاتورة.'
                    : activeCategoryId
                      ? 'اختر مجموعة الأصناف لعرض جميع المواد التابعة لها.'
                      : 'اختر التصنيف أولاً لعرض جميع الأصناف.'}
                </small>
              </div>
              <button
                type="button"
                onClick={() => setAddMode(false)}
                className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center text-sm"
              >
                ✕
              </button>
            </header>

            {activeCategoryId && (
              <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    if (activeFamily) setActiveFamily(null);
                    else {
                      setActiveCategoryId(null);
                      setActiveFamily(null);
                    }
                  }}
                  className="text-xs font-bold text-sky-700 hover:underline"
                >
                  {activeFamily ? '‹ المجموعات' : '‹ التصنيفات'}
                </button>
                <span className="text-xs font-bold text-slate-500">
                  {editCatalogCategories.find((c) => c.id === activeCategoryId)?.name || ''}
                </span>
              </div>
            )}

            <div className="p-4 overflow-y-auto">
              {!activeCategoryId ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {editCatalogCategories.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setActiveCategoryId(c.id);
                        const catIts = getCategoryItems(c.id);
                        const fams = Array.from(new Set(catIts.map(itemFamily)));
                        setActiveFamily(fams.length === 1 ? fams[0] : null);
                      }}
                      className="flex flex-col items-center justify-center gap-1 p-3 rounded-xl border-[1.5px] border-slate-200 bg-slate-50 hover:border-sky-500 hover:bg-sky-50 text-center transition-all"
                    >
                      <span className="text-2xl">{c.icon || '📦'}</span>
                      <span className="text-xs font-extrabold text-[#102A43]">{c.name}</span>
                      <span className="text-[11px] text-slate-500">
                        {getCategoryItems(c.id).length} صنف{!c.is_active ? ' · موقوف' : ''}
                      </span>
                    </button>
                  ))}
                </div>
              ) : !activeFamily ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {families.map((f) => {
                    const cnt = activeCategoryItems.filter(
                      (i) => normalizedFamily(itemFamily(i)) === normalizedFamily(f)
                    ).length;
                    return (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setActiveFamily(f)}
                        className="flex flex-col items-center justify-center gap-1 p-3 rounded-xl border-[1.5px] border-slate-200 bg-slate-50 hover:border-sky-500 hover:bg-sky-50 text-center transition-all"
                      >
                        <span className="text-xs font-extrabold text-[#102A43]">{f}</span>
                        <span className="text-[11px] text-slate-500">{cnt} صنف</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {finalPickerItems.map((it) => {
                    const unavailable = it.is_available === false;
                    const price = Number(it.price) || 0;
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => {
                          setPendingItemId(it.id);
                          setCustomQty('');
                        }}
                        className={`flex flex-col items-center justify-center gap-1 p-3 rounded-xl border-[1.5px] text-center transition-all ${
                          unavailable
                            ? 'border-dashed border-amber-300 bg-amber-50/60 opacity-80 hover:border-amber-500'
                            : 'border-slate-200 bg-slate-50 hover:border-sky-500 hover:bg-sky-50'
                        }`}
                      >
                        <strong className="text-xs font-extrabold text-[#102A43] leading-snug">
                          {itemTitle(it)}
                        </strong>
                        <span className="text-[11px] text-slate-500 font-mono">
                          {price > 0 ? `${formatNum(price, divide100)} ل.س` : 'السعر غير محدد'}
                          {unavailable ? ' · غير متوفر' : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Quantity Modal (1–20 + custom) */}
      {pendingItem && (
        <div
          className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4"
          onClick={() => setPendingItemId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[400px] bg-white rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="bg-[#102A43] text-white px-4 py-3 flex items-center justify-between">
              <div>
                <strong className="text-sm block">{itemTitle(pendingItem)}</strong>
                <span className="text-xs text-white/75 font-mono">
                  {pendingItem.price > 0 ? `${formatNum(pendingItem.price, divide100)} ل.س` : 'السعر غير محدد'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPendingItemId(null)}
                className="w-7 h-7 rounded-md bg-white/15 hover:bg-white/25 text-xs"
              >
                ✕
              </button>
            </div>
            <div className="grid grid-cols-5 gap-1.5 p-3.5">
              {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={busy}
                  onClick={() => handleAddItem(n)}
                  className="py-2.5 rounded-lg border-[1.5px] border-slate-200 bg-slate-50 hover:bg-sky-600 hover:border-sky-600 hover:text-white font-mono text-sm font-bold transition-colors"
                >
                  {n}
                </button>
              ))}
            </div>
            <div className="flex gap-2 px-3.5 pb-3.5">
              <input
                type="number"
                inputMode="numeric"
                min={1}
                value={customQty}
                onChange={(e) => setCustomQty(e.target.value)}
                placeholder="كمية أخرى..."
                className="flex-1 px-3 py-2 rounded-lg border-[1.5px] border-slate-200 text-sm outline-none focus:border-sky-500"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const q = Number(customQty);
                  if (q > 0) handleAddItem(q);
                }}
                className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-bold"
              >
                إضافة
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Item Note Modal */}
      {itemNoteModal.open && selectedInvoice && (
        <div
          className="fixed inset-0 z-[60] bg-black/45 flex items-center justify-center p-4"
          onClick={() => setItemNoteModal({ open: false, idx: -1, value: '' })}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[400px] bg-white rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="bg-[#102A43] text-white px-4 py-3 flex items-center justify-between">
              <strong className="text-sm">📝 ملاحظة الصنف</strong>
              <button
                type="button"
                onClick={() => setItemNoteModal({ open: false, idx: -1, value: '' })}
                className="w-7 h-7 rounded-md bg-white/15 text-xs"
              >
                ✕
              </button>
            </div>
            <div className="p-4 flex flex-col gap-2.5">
              <div className="text-xs font-bold text-slate-600">
                {selectedInvoice.items[itemNoteModal.idx]?.name || 'الصنف'}
              </div>
              <textarea
                rows={4}
                value={itemNoteModal.value}
                onChange={(e) => setItemNoteModal((p) => ({ ...p, value: e.target.value }))}
                placeholder="اكتب ملاحظة الصنف..."
                className="w-full p-2.5 rounded-lg border-[1.5px] border-slate-200 text-sm outline-none focus:border-sky-500 resize-y min-h-[92px]"
              />
            </div>
            <div className="flex gap-2 px-4 py-3 border-t border-slate-200 bg-slate-50">
              <button
                type="button"
                onClick={() => setItemNoteModal({ open: false, idx: -1, value: '' })}
                className="flex-1 py-2.5 rounded-lg bg-slate-200 text-slate-700 text-sm font-bold"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={saveItemNote}
                className="flex-[2] py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold"
              >
                💾 حفظ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Invoice Note Modal */}
      {invoiceNoteModal.open && selectedInvoice && (
        <div
          className="fixed inset-0 z-[60] bg-black/45 flex items-center justify-center p-4"
          onClick={() => setInvoiceNoteModal({ open: false, value: '' })}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[400px] bg-white rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="bg-[#102A43] text-white px-4 py-3 flex items-center justify-between">
              <strong className="text-sm">📝 ملاحظة الطلب / الفاتورة</strong>
              <button
                type="button"
                onClick={() => setInvoiceNoteModal({ open: false, value: '' })}
                className="w-7 h-7 rounded-md bg-white/15 text-xs"
              >
                ✕
              </button>
            </div>
            <div className="p-4 flex flex-col gap-2.5">
              <div className="text-xs text-slate-500">
                تُحفظ هذه الملاحظة مع الفاتورة وتظهر في شاشة التوصيل عند وجودها.
              </div>
              <textarea
                rows={5}
                value={invoiceNoteModal.value}
                onChange={(e) => setInvoiceNoteModal((p) => ({ ...p, value: e.target.value }))}
                placeholder="اكتب ملاحظة الطلب..."
                className="w-full p-2.5 rounded-lg border-[1.5px] border-slate-200 text-sm outline-none focus:border-sky-500 resize-y min-h-[110px]"
              />
            </div>
            <div className="flex gap-2 px-4 py-3 border-t border-slate-200 bg-slate-50">
              <button
                type="button"
                onClick={() => setInvoiceNoteModal({ open: false, value: '' })}
                className="flex-1 py-2.5 rounded-lg bg-slate-200 text-slate-700 text-sm font-bold"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={saveInvoiceNote}
                className="flex-[2] py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold"
              >
                💾 حفظ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Item Price Modal */}
      {itemPriceModal.open && selectedInvoice && (
        <div
          className="fixed inset-0 z-[60] bg-black/45 flex items-center justify-center p-4"
          onClick={() => setItemPriceModal({ open: false, idx: -1, value: '' })}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[400px] bg-white rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="bg-[#102A43] text-white px-4 py-3 flex items-center justify-between">
              <strong className="text-sm">💰 تعديل سعر الصنف</strong>
              <button
                type="button"
                onClick={() => setItemPriceModal({ open: false, idx: -1, value: '' })}
                className="w-7 h-7 rounded-md bg-white/15 text-xs"
              >
                ✕
              </button>
            </div>
            <div className="p-4 flex flex-col gap-2.5">
              <div className="text-xs text-slate-600">
                <b>{selectedInvoice.items[itemPriceModal.idx]?.name || 'الصنف'}</b> · الكمية{' '}
                {formatNum(selectedInvoice.items[itemPriceModal.idx]?.qty || 0)}
              </div>
              <input
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={itemPriceModal.value}
                onChange={(e) => setItemPriceModal((p) => ({ ...p, value: e.target.value }))}
                placeholder="السعر"
                className="w-full py-2.5 px-3 rounded-lg border-[1.5px] border-slate-200 text-center font-mono text-lg font-bold outline-none focus:border-sky-500"
              />
            </div>
            <div className="flex gap-2 px-4 py-3 border-t border-slate-200 bg-slate-50">
              <button
                type="button"
                onClick={() => setItemPriceModal({ open: false, idx: -1, value: '' })}
                className="flex-1 py-2.5 rounded-lg bg-slate-200 text-slate-700 text-sm font-bold"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={saveItemPrice}
                className="flex-[2] py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold"
              >
                💾 حفظ السعر
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Enhanced Cancel Modal matching invoices.js */}
      {cancelModalOpen && selectedInvoice && (() => {
        const stats = getCancelStats(selectedInvoice);
        const hasDebt = selectedInvoice.pay_type === 'deferred' || selectedInvoice.pay_type === 'partial';
        const effectiveReason = cancelReasonCustom.trim() || cancelReason.trim();
        return (
          <div
            className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-3"
            onClick={() => setCancelModalOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[440px] max-h-[90vh] bg-white rounded-2xl shadow-2xl overflow-hidden flex flex-col"
            >
              <div className="bg-[#991b1b] text-white px-4 py-3 flex items-center justify-between">
                <strong className="text-sm">🔴 إلغاء الفاتورة {invNoLabel(selectedInvoice)}</strong>
                <button
                  type="button"
                  onClick={() => setCancelModalOpen(false)}
                  className="w-7 h-7 rounded-md bg-white/15 text-xs"
                >
                  ✕
                </button>
              </div>

              <div className="p-4 overflow-y-auto flex flex-col gap-3">
                {/* Preparation Classification Box */}
                <div className="p-3 bg-[#fef2f2] rounded-xl border-[1.5px] border-[#fca5a5]">
                  <div className="font-bold text-xs text-[#7f1d1d] mb-2">📦 هل تم تحضير الفاتورة؟</div>
                  <div className="flex gap-1.5 mb-2">
                    <button
                      type="button"
                      onClick={() => applyPreparationState(selectedInvoice, 'prepared')}
                      className={`flex-1 py-2 px-2 rounded-lg border-[1.5px] text-[11px] font-bold transition-colors ${
                        cancelPrepared
                          ? 'bg-[#102A43] border-[#102A43] text-white'
                          : 'bg-white border-slate-300 text-slate-700'
                      }`}
                    >
                      🍳 تم التحضير
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPreparationState(selectedInvoice, 'unprepared')}
                      className={`flex-1 py-2 px-2 rounded-lg border-[1.5px] text-[11px] font-bold transition-colors ${
                        !cancelPrepared
                          ? 'bg-[#102A43] border-[#102A43] text-white'
                          : 'bg-white border-slate-300 text-slate-700'
                      }`}
                    >
                      ↩️ لم يتم التحضير
                    </button>
                  </div>
                  <div className="text-[11px] text-[#7f1d1d] leading-relaxed mb-2.5">
                    عند اختيار «تم التحضير» تبقى المواد الغذائية المستهلكة خسارة، وتعود المشروبات والمواد القابلة للإرجاع تلقائياً.
                    وعند اختيار «لم يتم التحضير» تُعاد مواد الفاتورة للمخزون.
                  </div>

                  <div className="flex flex-col gap-1.5">
                    {selectedInvoice.items.map((it) => {
                      const key = it.id || it.name;
                      const isRet = (cancelItemsState[key] || 'prepared') === 'returnable';
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() =>
                            setCancelItemsState((prev) => ({
                              ...prev,
                              [key]: isRet ? 'prepared' : 'returnable',
                            }))
                          }
                          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-right transition-all ${
                            isRet
                              ? 'bg-[#ecfdf5] border-[#86efac] text-[#065f46]'
                              : 'bg-[#fef2f2] border-[#fca5a5] text-[#991b1b]'
                          }`}
                        >
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-bold truncate">{it.name}</div>
                            <div className="text-[11px] opacity-80 font-mono">
                              {formatNum(it.qty)}× — {formatNum(it.total, divide100)} ل.س
                            </div>
                          </div>
                          <span
                            className={`px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap ${
                              isRet ? 'bg-[#d1fae5] text-[#065f46]' : 'bg-[#fee2e2] text-[#991b1b]'
                            }`}
                          >
                            {isRet ? '✅ يُرجع' : '🍳 مستهلك'}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-2.5 flex gap-2 text-[11px]">
                    <div className="flex-1 p-1.5 bg-[#fee2e2] rounded-md text-center">
                      <div className="font-bold text-[#991b1b]">{stats.prepared.length} صنف</div>
                      <div className="text-[#7f1d1d]">مستهلك (خسارة {formatNum(stats.preparedTotal, divide100)})</div>
                    </div>
                    <div className="flex-1 p-1.5 bg-[#d1fae5] rounded-md text-center">
                      <div className="font-bold text-[#065f46]">{stats.returnable.length} صنف</div>
                      <div className="text-[#064e3b]">
                        يُرجع للمخزون ({formatNum(stats.returnableTotal, divide100)})
                      </div>
                    </div>
                  </div>
                </div>

                {hasDebt && (
                  <div className="p-2.5 bg-[#eff6ff] rounded-xl border-[1.5px] border-[#93c5fd] text-xs text-[#1e3a8a]">
                    📒 <strong>هذه الفاتورة عليها ذمة</strong> — يرجى مراجعة ذمة العميل بعد الإلغاء.
                  </div>
                )}

                <p className="text-xs text-slate-500">اختر سبب الإلغاء أو أدخله يدوياً</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {CANCEL_REASONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        setCancelReason(r);
                        setCancelReasonCustom('');
                      }}
                      className={`p-2 rounded-lg border-[1.5px] text-xs font-bold text-right transition-colors ${
                        cancelReason === r && !cancelReasonCustom
                          ? 'bg-[#102A43] border-[#102A43] text-white'
                          : 'bg-slate-50 border-slate-200 text-[#102A43] hover:border-sky-500'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={cancelReasonCustom}
                  onChange={(e) => {
                    setCancelReasonCustom(e.target.value);
                    setCancelReason(e.target.value);
                  }}
                  placeholder="أو اكتب سبباً آخر..."
                  className="w-full px-3 py-2 rounded-lg border-[1.5px] border-slate-200 text-sm outline-none focus:border-sky-500"
                />
              </div>

              <div className="flex gap-2 px-4 py-3 border-t border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setCancelModalOpen(false)}
                  className="flex-1 py-2.5 rounded-lg bg-slate-200 text-slate-700 text-sm font-bold"
                >
                  تراجع
                </button>
                <button
                  type="button"
                  disabled={!effectiveReason || busy}
                  onClick={() => confirmCancel(selectedInvoice)}
                  className="flex-[2] py-2.5 rounded-lg bg-[#dc2626] hover:bg-[#b91c1c] disabled:opacity-40 text-white text-sm font-bold"
                >
                  🔴 تأكيد الإلغاء
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Pending Modal */}
      {pendingModalOpen && selectedInvoice && (
        <div
          className="fixed inset-0 z-[60] bg-black/45 flex items-center justify-center p-4"
          onClick={() => setPendingModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[400px] bg-white rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="bg-amber-600 text-white px-4 py-3 flex items-center justify-between">
              <strong className="text-sm">⏸️ تعليق الفاتورة</strong>
              <button
                type="button"
                onClick={() => setPendingModalOpen(false)}
                className="w-7 h-7 rounded-md bg-white/15 text-xs"
              >
                ✕
              </button>
            </div>
            <div className="p-4 flex flex-col gap-2.5">
              <p className="text-xs text-slate-500">ما سبب التعليق؟ (اختياري)</p>
              <div className="grid grid-cols-2 gap-1.5">
                {PENDING_REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setPendingReason(r)}
                    className={`p-2 rounded-lg border-[1.5px] text-xs font-bold text-right ${
                      pendingReason === r
                        ? 'bg-[#102A43] border-[#102A43] text-white'
                        : 'bg-slate-50 border-slate-200 text-[#102A43] hover:border-sky-500'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={pendingReason}
                onChange={(e) => setPendingReason(e.target.value)}
                placeholder="أو اكتب سبباً..."
                className="w-full px-3 py-2 rounded-lg border-[1.5px] border-slate-200 text-sm outline-none focus:border-sky-500"
              />
            </div>
            <div className="flex gap-2 px-4 py-3 border-t border-slate-200 bg-slate-50">
              <button
                type="button"
                onClick={() => setPendingModalOpen(false)}
                className="flex-1 py-2.5 rounded-lg bg-slate-200 text-slate-700 text-sm font-bold"
              >
                تراجع
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => confirmPending(selectedInvoice)}
                className="flex-[2] py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold"
              >
                ⏸️ تعليق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Modal (zero window.confirm) */}
      {confirmState.open && (
        <div
          className="fixed inset-0 z-[70] bg-black/50 flex items-center justify-center p-4"
          onClick={closeConfirm}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[360px] bg-white rounded-2xl shadow-2xl overflow-hidden"
          >
            <div
              className={`px-4 py-3 flex items-center justify-between text-white ${
                confirmState.danger ? 'bg-[#991b1b]' : 'bg-[#102A43]'
              }`}
            >
              <strong className="text-sm">{confirmState.title}</strong>
              <button type="button" onClick={closeConfirm} className="w-7 h-7 rounded-md bg-white/15 text-xs">
                ✕
              </button>
            </div>
            <div className="p-4 text-sm leading-relaxed text-[#102A43] whitespace-pre-line">{confirmState.msg}</div>
            <div className="flex gap-2 px-4 py-3 border-t border-slate-200 bg-slate-50">
              <button
                type="button"
                onClick={closeConfirm}
                className="flex-1 py-2.5 rounded-lg bg-slate-200 text-slate-700 text-sm font-bold"
              >
                تراجع
              </button>
              <button
                type="button"
                onClick={runConfirm}
                className={`flex-[2] py-2.5 rounded-lg text-white text-sm font-bold ${
                  confirmState.danger ? 'bg-[#dc2626] hover:bg-[#b91c1c]' : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                تأكيد
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface InvoiceDetailViewProps {
  inv: InvoiceRecord;
  divide100: boolean;
  busy: boolean;
  addMode: boolean;
  onToggleAddMode: () => void;
  onToggleFreeTag: () => void;
  onTogglePaid: () => void;
  onPrintBoth: () => void;
  onPrintKitchenMod: () => void;
  onOpenInvoiceNote: () => void;
  onOpenPending: () => void;
  onReopen: () => void;
  onOpenCancel: () => void;
  onDeleteOnline: () => void;
  onDecreaseItem: (idx: number) => void;
  onReplaceItem: (idx: number) => void;
  onOpenItemNote: (idx: number) => void;
  onOpenItemPrice: (idx: number) => void;
  onRemoveItem: (idx: number) => void;
  renderStatusBadge: (status: InvoiceStatus) => React.ReactNode;
  renderPaymentBadge: (inv: InvoiceRecord) => React.ReactNode;
}

function InvoiceDetailView({
  inv,
  divide100,
  busy,
  addMode,
  onToggleAddMode,
  onToggleFreeTag,
  onTogglePaid,
  onPrintBoth,
  onPrintKitchenMod,
  onOpenInvoiceNote,
  onOpenPending,
  onReopen,
  onOpenCancel,
  onDeleteOnline,
  onDecreaseItem,
  onReplaceItem,
  onOpenItemNote,
  onOpenItemPrice,
  onRemoveItem,
  renderStatusBadge,
  renderPaymentBadge,
}: InvoiceDetailViewProps) {
  const online = Boolean(inv.is_online);
  const canModify = !online && ['open', 'pending', 'printed', 'modified'].includes(inv.status);
  const isOpen = inv.status === 'open';
  const isPending = inv.status === 'pending';
  const isModified = inv.status === 'modified';
  const free = invoiceIsFree(inv);
  const typeLabel = invoicesTypeLabel(inv);
  const acct = invoiceAccounting(inv);
  const displayTotal = calcDisplayTotal(inv);
  const pendingModsCount = inv.modifications?.length || 0;
  const editLogs = inv.edit_logs || [];
  const svcT = Number(inv.service_table) || 0;
  const svcD = Number(inv.service_delivery) || 0;
  const svcH = Number(inv.service_hall) || 0;

  const infoCells: Array<[string, string]> = [
    ['الاسم', inv.customer_name || ''],
    ['الهاتف', inv.customer_phone || ''],
    ['النوع', typeLabel],
    ['المكان / الطاولة', inv.table_no || ''],
    ['التاريخ', inv.date || ''],
    ['الوقت', inv.time || ''],
    ['الكاشير المُصدر', inv.cashier || ''],
    ['التصنيف الزمني', cashTimingLabel(inv)],
    ['طريقة الدفع', free ? 'مجاني — بلا طريقة دفع' : invoicesPayLabel(inv.pay_type)],
    ['حالة التحصيل', free ? 'مجاني — غير مالي' : acct.status === 'paid' ? 'مدفوع' : 'غير مدفوع'],
    ['الكاشير المُحصّل', free ? 'لا يوجد تحصيل' : paymentCollectorText(inv)],
    ...(free ? ([['وسم الفاتورة', inv.invoice_tag || 'مجاني']] as Array<[string, string]>) : []),
    ['العنوان', inv.customer_address || ''],
  ].filter((c): c is [string, string] => Boolean(c[1] && String(c[1]).trim() !== ''));

  return (
    <div className="flex flex-col gap-2.5">
      {/* Detail Header */}
      <div className="flex items-start justify-between gap-3 bg-white border border-slate-200 rounded-xl p-3.5 flex-wrap">
        <div>
          <div className="text-base font-extrabold text-[#102A43] mb-1 flex items-center gap-1.5 flex-wrap">
            <span>🧾 {invNoLabel(inv)}</span>
            {online && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-50 text-indigo-700 border border-indigo-200">
                🛵 أونلاين
              </span>
            )}
            {free && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-black text-[#7a4a00] bg-[#fff1c7] border border-[#e5c36b]">
                🆓 {inv.invoice_tag || 'مجاني'}
              </span>
            )}
          </div>
          <div className="text-xs text-slate-500">
            {inv.table_no || inv.customer_name || typeLabel}
            {inv.time ? ` · ${inv.time}` : ''}
            {inv.cashier ? ` · ${inv.cashier}` : ''}
          </div>
        </div>
        {renderStatusBadge(inv.status)}
      </div>

      {/* Status Notes */}
      {isPending && inv.pending_reason && (
        <div className="px-3.5 py-2.5 rounded-lg bg-[#fffbeb] text-[#92400e] border border-[#fcd34d] text-xs leading-relaxed">
          ⏸️ <strong>معلقة:</strong> {inv.pending_reason}
        </div>
      )}
      {inv.status === 'cancelled' && inv.cancel_reason && (
        <div className="px-3.5 py-2.5 rounded-lg bg-[#fee2e2] text-[#991b1b] border border-[#fca5a5] text-xs leading-relaxed">
          🔴 <strong>سبب الإلغاء:</strong> {inv.cancel_reason}
        </div>
      )}
      {online && (
        <div className="px-3.5 py-2.5 rounded-lg bg-indigo-50 text-indigo-900 border border-indigo-200 text-xs leading-relaxed">
          🛵 <strong>فاتورة من طلب أونلاين</strong> — قراءة فقط: لا تعديل ولا إلغاء، ويمكن حذفها نهائياً فحسب
        </div>
      )}

      {/* Payment State Bar */}
      <div
        className={`flex items-center justify-between flex-wrap gap-2 px-3 py-2 rounded-lg text-[11px] font-extrabold border ${
          free
            ? 'bg-[#fff8e6] border-[#e5c36b] text-[#7a4a00]'
            : inv.payment_status === 'paid'
              ? 'bg-[#f0fdf4] border-[#bbf7d0] text-[#166534]'
              : 'bg-[#fffbeb] border-[#fde68a] text-[#92400e]'
        }`}
      >
        <div className="flex items-center gap-2 flex-wrap">
          {renderPaymentBadge(inv)}
          <span>
            {free
              ? 'هذه الفاتورة مجانية — لا تحصيل ولا ذمة'
              : `التصنيف عند الإصدار: ${cashTimingLabel(inv)} · التحصيل: ${paymentCollectorText(inv)}`}
          </span>
        </div>
        {!free && inv.status !== 'cancelled' && (
          <button
            type="button"
            disabled={busy}
            onClick={onTogglePaid}
            className="px-2.5 py-1 rounded-md bg-white border border-current text-[11px] font-bold hover:opacity-85"
          >
            {inv.payment_status === 'paid' ? 'تحويل لغير مدفوع' : '✓ تأكيد التحصيل'}
          </button>
        )}
      </div>

      {/* Invoice Metadata Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-3">
        <div className="text-xs font-extrabold text-[#102A43] mb-2">📋 بيانات الفاتورة</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {infoCells.map(([label, value]) => (
            <div key={label} className="bg-slate-50 rounded-lg px-2.5 py-1.5">
              <span className="block text-[10px] text-slate-500 mb-0.5">{label}</span>
              <strong className="block text-xs text-[#102A43] break-words">{value}</strong>
            </div>
          ))}
        </div>

        {(inv.notes || canModify) && (
          <div className="mt-2 p-2.5 rounded-lg bg-[#fff7ed] border border-[#fed7aa] text-[#7c2d12] text-xs leading-relaxed">
            <b className="block mb-0.5">📝 ملاحظات الفاتورة</b>
            <div>{inv.notes || 'لا توجد ملاحظة'}</div>
            {canModify && (
              <button
                type="button"
                onClick={onOpenInvoiceNote}
                className="mt-2 px-2.5 py-1 border border-amber-500 rounded-md bg-white text-amber-800 text-[11px] font-bold hover:bg-amber-50"
              >
                {inv.notes ? '✏️ تعديل الملاحظة' : '➕ إضافة ملاحظة'}
              </button>
            )}
          </div>
        )}

        {(Number(inv.discount) > 0 || Number(inv.courtesy_discount) > 0) && (
          <div className="mt-2 text-xs text-slate-600">
            الحسم:{' '}
            <strong className="text-[#991b1b] font-mono">
              {formatNum((Number(inv.discount) || 0) + (Number(inv.courtesy_discount) || 0), divide100)} ل.س
            </strong>
          </div>
        )}
      </div>

      {/* Action Bar */}
      <div className="flex flex-wrap gap-1.5 bg-white border border-slate-200 rounded-xl p-3">
        {canModify && (
          <button
            type="button"
            disabled={busy}
            onClick={onToggleFreeTag}
            className="px-3 py-2 rounded-lg border-[1.5px] border-[#e5c36b] bg-[#fff8e6] text-[#7a4a00] text-xs font-bold hover:brightness-95 whitespace-nowrap"
          >
            🆓 {free ? 'إزالة وسم مجاني' : 'وسم مجاني'}
          </button>
        )}

        {online ? (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={onPrintBoth}
              className="px-3 py-2 rounded-lg border-[1.5px] border-slate-200 bg-slate-50 text-[#102A43] text-xs font-bold hover:brightness-95 whitespace-nowrap"
            >
              🖨️ طباعة
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onDeleteOnline}
              className="px-3 py-2 rounded-lg border-[1.5px] border-red-300 bg-red-50 text-red-700 text-xs font-bold hover:brightness-95 whitespace-nowrap"
            >
              🗑️ حذف نهائي
            </button>
          </>
        ) : (
          <>
            {canModify && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onToggleAddMode}
                  className={`px-3 py-2 rounded-lg border-[1.5px] text-xs font-bold whitespace-nowrap ${
                    addMode
                      ? 'bg-sky-50 border-sky-500 text-sky-700'
                      : 'bg-slate-50 border-slate-200 text-[#102A43] hover:brightness-95'
                  }`}
                >
                  {addMode ? '✖ إغلاق' : '➕ إضافة'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onPrintBoth}
                  className="px-3 py-2 rounded-lg border-[1.5px] border-slate-200 bg-slate-50 text-[#102A43] text-xs font-bold hover:brightness-95 whitespace-nowrap"
                >
                  🖨️ طباعة
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onOpenInvoiceNote}
                  className="px-3 py-2 rounded-lg border-[1.5px] border-slate-200 bg-slate-50 text-[#102A43] text-xs font-bold hover:brightness-95 whitespace-nowrap"
                >
                  📝 ملاحظة الطلب
                </button>
              </>
            )}

            {(inv.status === 'printed' || isModified) && (
              <button
                type="button"
                disabled={busy}
                onClick={onPrintKitchenMod}
                className="px-3 py-2 rounded-lg border-[1.5px] border-amber-500 bg-amber-100 text-amber-900 text-xs font-bold hover:brightness-95 whitespace-nowrap"
              >
                🍳 إشعار المطبخ{pendingModsCount > 0 ? ` (${pendingModsCount})` : ''}
              </button>
            )}

            {isOpen && (
              <button
                type="button"
                disabled={busy}
                onClick={onOpenPending}
                className="px-3 py-2 rounded-lg border-[1.5px] border-amber-300 bg-amber-50 text-amber-800 text-xs font-bold hover:brightness-95 whitespace-nowrap"
              >
                ⏸️ تعليق
              </button>
            )}

            {isPending && (
              <button
                type="button"
                disabled={busy}
                onClick={onReopen}
                className="px-3 py-2 rounded-lg border-[1.5px] border-emerald-400 bg-emerald-50 text-emerald-800 text-xs font-bold hover:brightness-95 whitespace-nowrap"
              >
                🟢 فتح
              </button>
            )}

            {canModify && (
              <button
                type="button"
                disabled={busy}
                onClick={onOpenCancel}
                className="px-3 py-2 rounded-lg border-[1.5px] border-red-300 bg-red-50 text-red-700 text-xs font-bold hover:brightness-95 whitespace-nowrap"
              >
                🔴 إلغاء
              </button>
            )}
          </>
        )}
      </div>

      {/* Items List */}
      <div className="flex flex-col gap-1.5">
        {inv.items.length > 0 ? (
          inv.items.map((it, idx) => (
            <div
              key={`${it.id}-${idx}`}
              className={`bg-white border border-slate-200 rounded-xl px-3 py-2.5 ${!canModify ? 'opacity-80' : ''}`}
            >
              <div className="flex items-center gap-2">
                <div className="flex-1 text-sm font-bold text-[#102A43]">
                  {invoiceItemDisplayName(it)}
                </div>
                <div className="text-xs text-slate-500 font-mono whitespace-nowrap">× {formatNum(it.qty)}</div>
                <div className="text-sm font-bold text-[#102A43] font-mono tabular-nums min-w-[60px] text-left whitespace-nowrap">
                  {formatNum(it.total, divide100)}
                </div>
              </div>

              {canModify && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onDecreaseItem(idx)}
                    className="px-2.5 py-1 rounded-md border-[1.5px] border-slate-200 bg-slate-50 text-slate-600 hover:border-sky-500 hover:text-sky-700 text-xs font-bold"
                  >
                    − 1
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onReplaceItem(idx)}
                    className="px-2.5 py-1 rounded-md border-[1.5px] border-slate-200 bg-slate-50 text-slate-600 hover:border-sky-500 hover:text-sky-700 text-xs font-bold"
                  >
                    استبدال
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onOpenItemNote(idx)}
                    className="px-2.5 py-1 rounded-md border-[1.5px] border-slate-200 bg-slate-50 text-slate-600 hover:border-sky-500 hover:text-sky-700 text-xs font-bold"
                  >
                    📝 الملاحظة
                  </button>
                  {it.is_free_addon ? (
                    <button
                      type="button"
                      disabled
                      title="الإضافة المجانية تبقى بقيمة صفرية"
                      className="px-2.5 py-1 rounded-md border-[1.5px] border-slate-200 bg-slate-100 text-slate-400 text-xs font-bold"
                    >
                      🎁 مجاني — 0
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onOpenItemPrice(idx)}
                      className="px-2.5 py-1 rounded-md border-[1.5px] border-slate-200 bg-slate-50 text-slate-600 hover:border-sky-500 hover:text-sky-700 text-xs font-bold"
                    >
                      💰 السعر
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onRemoveItem(idx)}
                    className="px-2.5 py-1 rounded-md border-[1.5px] border-red-300 bg-slate-50 text-red-700 hover:bg-red-50 text-xs font-bold"
                  >
                    حذف
                  </button>
                </div>
              )}

              {it.note && (
                <div className="text-[11px] text-slate-600 mt-1.5 pt-1.5 border-t border-slate-100">
                  <b>📝 ملاحظة الصنف:</b> {it.note}
                </div>
              )}
            </div>
          ))
        ) : (
          <div className="text-center text-slate-500 text-sm py-4 bg-white rounded-xl border border-slate-200">
            لا توجد أصناف
          </div>
        )}
      </div>

      {/* Service Lines */}
      {svcT + svcD + svcH > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 flex flex-col gap-1 text-xs">
          {svcT > 0 && (
            <div className="flex items-center justify-between">
              <span>🍽️ خدمة طاولة</span>
              <strong className="font-mono">{formatNum(svcT, divide100)} ل.س</strong>
            </div>
          )}
          {svcD > 0 && (
            <div className="flex items-center justify-between">
              <span>🛵 خدمة توصيل</span>
              <strong className="font-mono">{formatNum(svcD, divide100)} ل.س</strong>
            </div>
          )}
          {svcH > 0 && (
            <div className="flex items-center justify-between">
              <span>🛋️ خدمة صالة</span>
              <strong className="font-mono">{formatNum(svcH, divide100)} ل.س</strong>
            </div>
          )}
        </div>
      )}

      {/* Total Bar */}
      <div className="flex items-center justify-between bg-[#102A43] text-white rounded-xl px-4 py-3.5 text-sm">
        <span>{free ? 'مجاني — بدون تحصيل' : 'إجمالي الفاتورة'}</span>
        <strong className="text-lg font-mono tabular-nums">
          {free ? '0 ل.س' : `${formatNum(displayTotal, divide100)} ل.س`}
        </strong>
      </div>

      {/* Modification Log */}
      {editLogs.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-xs font-bold text-slate-500 mb-2">📋 سجل التعديلات</div>
          <div className="flex flex-col">
            {[...editLogs].reverse().map((l, i) => (
              <div
                key={i}
                className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-100 last:border-b-0 text-xs text-[#102A43]"
              >
                <span>{l.text}</span>
                <small className="text-slate-400 whitespace-nowrap text-[11px]">{l.time}</small>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
