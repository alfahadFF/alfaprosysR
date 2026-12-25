import { useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  FileText,
  Gift,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Printer,
  ReceiptText,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  businessDay,
  formatMoney,
  formatNum,
  invoiceAccounting,
  orderTypeLabel,
  type CustomerPaymentEntry,
  type CustomerRecord,
  type CustomerType,
  type InvoiceRecord,
  type LoyaltyLedgerEntry,
  type LoyaltyReward,
  type LoyaltySettings,
  type PrintJobRecord,
  type UserRole,
} from '../shared/domain';
import { api } from '../lib/api';

interface CustomersViewProps {
  role: UserRole;
  invoices: InvoiceRecord[];
  customers: CustomerRecord[];
  loyalty: LoyaltySettings;
  loyaltyLedger: LoyaltyLedgerEntry[];
  divide100: boolean;
  onCustomersChange: (next: CustomerRecord[]) => void;
  onLoyaltyChange: (nextLoyalty: LoyaltySettings, nextLedger?: LoyaltyLedgerEntry[]) => void;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

function customerTypeLabel(t: CustomerType): string {
  if (t === 'vip') return 'VIP';
  if (t === 'delivery') return 'توصيل';
  return 'مباشر';
}

function customerTypeBadge(t: CustomerType): string {
  if (t === 'vip') return 'bg-amber-50 text-amber-800 border-amber-200';
  if (t === 'delivery') return 'bg-sky-50 text-sky-700 border-sky-200';
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function paymentTypeMeta(t?: CustomerPaymentEntry['type']) {
  switch (t) {
    case 'previous_debt':
      return { label: 'ذمة سابقة', cls: 'bg-amber-50 text-amber-800 border-amber-200', isDebt: true };
    case 'deferred':
      return { label: 'فاتورة آجلة', cls: 'bg-red-50 text-red-700 border-red-200', isDebt: true };
    case 'partial':
      return { label: 'دفعة جزئية', cls: 'bg-sky-50 text-sky-700 border-sky-200', isDebt: false };
    case 'cancel_refund':
      return { label: 'إلغاء فاتورة', cls: 'bg-slate-100 text-slate-600 border-slate-200', isDebt: false };
    default:
      return { label: 'تسديد دفعة', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', isDebt: false };
  }
}

function loyaltyTier(pts: number) {
  if (pts >= 500) return { label: 'ذهبي', cls: 'bg-amber-100 text-amber-800 border-amber-300' };
  if (pts >= 200) return { label: 'فضي', cls: 'bg-slate-200 text-slate-800 border-slate-300' };
  if (pts >= 50) return { label: 'برونزي', cls: 'bg-orange-100 text-orange-800 border-orange-300' };
  return { label: 'جديد', cls: 'bg-slate-50 text-slate-600 border-slate-200' };
}

function normalizePhone(s?: string): string {
  return String(s || '').replace(/\D+/g, '');
}

function matchCustomerInvoices(customer: CustomerRecord, invoices: InvoiceRecord[]): InvoiceRecord[] {
  const cPhone = normalizePhone(customer.phone);
  const cName = customer.name.trim().toLowerCase();
  return invoices
    .filter((inv) => {
      if (inv.customer_id && inv.customer_id === customer.id) return true;
      const iPhone = normalizePhone(inv.customer_phone);
      if (cPhone && iPhone && cPhone === iPhone) return true;
      const iName = String(inv.customer_name || '').trim().toLowerCase();
      if (cName && iName && cName === iName) return true;
      return false;
    })
    .sort((a, b) => (b.created_at || b.date).localeCompare(a.created_at || a.date));
}

export function CustomersView({
  role,
  invoices,
  customers,
  loyalty,
  loyaltyLedger,
  divide100,
  onCustomersChange,
  onLoyaltyChange,
  onOpenPrintPreview,
  onNotify,
}: CustomersViewProps) {
  const isManager = role === 'manager';
  const today = businessDay();

  const [section, setSection] = useState<'customers' | 'loyalty'>('customers');
  const [typeFilter, setTypeFilter] = useState<'all' | CustomerType>('all');
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Modal 1: Add / Edit Customer
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerRecord | null>(null);
  const [cType, setCType] = useState<CustomerType>('regular');
  const [cName, setCName] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cWhatsapp, setCWhatsapp] = useState('');
  const [cAddress, setCAddress] = useState('');
  const [cNotes, setCNotes] = useState('');

  // Modal 2: Add / Edit Previous Debt
  const [prevDebtModalOpen, setPrevDebtModalOpen] = useState(false);
  const [editingPrevDebt, setEditingPrevDebt] = useState<{ customer: CustomerRecord; entry: CustomerPaymentEntry } | null>(
    null
  );
  const [pdName, setPdName] = useState('');
  const [pdPhone, setPdPhone] = useState('');
  const [pdAmount, setPdAmount] = useState('');
  const [pdDate, setPdDate] = useState(today);
  const [pdNote, setPdNote] = useState('');

  // Modal 3: Add Payment / Settlement
  const [payModalCustomer, setPayModalCustomer] = useState<CustomerRecord | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(today);
  const [payNote, setPayNote] = useState('');

  // Modal 4: Account Statement
  const [statementCustomer, setStatementCustomer] = useState<CustomerRecord | null>(null);

  // Modal 5: Delete confirms
  const [deleteCustomerTarget, setDeleteCustomerTarget] = useState<CustomerRecord | null>(null);
  const [deletePaymentTarget, setDeletePaymentTarget] = useState<{
    customer: CustomerRecord;
    entry: CustomerPaymentEntry;
  } | null>(null);

  // Loyalty tab state
  const [pointsPer1000Input, setPointsPer1000Input] = useState(String(loyalty.pointsPer1000 || 1));
  const [newRewardTitle, setNewRewardTitle] = useState('');
  const [newRewardCost, setNewRewardCost] = useState('100');
  const [newRewardKind, setNewRewardKind] = useState<'item' | 'coupon'>('coupon');
  const [newRewardValue, setNewRewardValue] = useState('');
  const [loyaltyActionCustomer, setLoyaltyActionCustomer] = useState<CustomerRecord | null>(null);
  const [loyaltyActionMode, setLoyaltyActionMode] = useState<'add' | 'sub' | 'redeem'>('add');
  const [loyaltyActionPts, setLoyaltyActionPts] = useState('10');
  const [loyaltyActionNote, setLoyaltyActionNote] = useState('');
  const [loyaltyActionRewardId, setLoyaltyActionRewardId] = useState('');

  // Keep modal customer synced with latest list
  const liveStatementCustomer = useMemo(
    () => (statementCustomer ? customers.find((c) => c.id === statementCustomer.id) || statementCustomer : null),
    [customers, statementCustomer]
  );
  const livePayCustomer = useMemo(
    () => (payModalCustomer ? customers.find((c) => c.id === payModalCustomer.id) || payModalCustomer : null),
    [customers, payModalCustomer]
  );

  // Counts & KPIs
  const counts = useMemo(() => {
    let regular = 0;
    let vip = 0;
    let delivery = 0;
    let debtorsCount = 0;
    let totalDebt = 0;
    for (const c of customers) {
      if (c.type === 'vip') vip += 1;
      else if (c.type === 'delivery') delivery += 1;
      else regular += 1;
      const bal = Number(c.credit_balance) || 0;
      if (bal > 0) {
        debtorsCount += 1;
        totalDebt += bal;
      }
    }
    return { all: customers.length, regular, vip, delivery, debtorsCount, totalDebt };
  }, [customers]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers
      .filter((c) => {
        if (typeFilter !== 'all' && c.type !== typeFilter) return false;
        if (!q) return true;
        return [c.name, c.phone, c.whatsapp, c.address, c.notes]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => (Number(b.credit_balance) || 0) - (Number(a.credit_balance) || 0) || a.name.localeCompare(b.name, 'ar'));
  }, [customers, typeFilter, search]);

  // Statement rows with running balance
  const statementRows = useMemo(() => {
    if (!liveStatementCustomer) return { rows: [], totalDebits: 0, totalCredits: 0, balance: 0 };
    const c = liveStatementCustomer;
    const raw: Array<{ date: string; sortKey: string; label: string; note: string; debit: number; credit: number }> = [];

    const linkedInvs = matchCustomerInvoices(c, invoices);
    const coveredInvoiceIds = new Set<string>();
    for (const p of c.payments || []) {
      if (p.invoice_id) coveredInvoiceIds.add(p.invoice_id);
      const amt = Math.max(0, Number(p.amount) || 0);
      if (p.type === 'previous_debt' || p.type === 'deferred') {
        raw.push({
          date: p.date || '',
          sortKey: `${p.date || ''}__1__${p.id}`,
          label: p.type === 'previous_debt' ? 'ذمة سابقة' : `فاتورة آجلة`,
          note: p.note || '',
          debit: amt,
          credit: 0,
        });
      } else if (p.type === 'cancel_refund') {
        raw.push({
          date: p.date || '',
          sortKey: `${p.date || ''}__3__${p.id}`,
          label: 'إلغاء / عكس ذمة',
          note: p.note || '',
          debit: 0,
          credit: amt,
        });
      } else if (p.type === 'partial') {
        raw.push({
          date: p.date || '',
          sortKey: `${p.date || ''}__2__${p.id}`,
          label: 'دفعة جزئية',
          note: p.note || '',
          debit: 0,
          credit: amt,
        });
      } else {
        raw.push({
          date: p.date || '',
          sortKey: `${p.date || ''}__2__${p.id}`,
          label: 'تسديد دفعة',
          note: p.note || '',
          debit: 0,
          credit: amt,
        });
      }
    }

    for (const inv of linkedInvs) {
      if (coveredInvoiceIds.has(inv.id)) continue;
      if (inv.status === 'cancelled') continue;
      const acc = invoiceAccounting(inv);
      if (acc.unpaidAmount > 0) {
        raw.push({
          date: inv.date,
          sortKey: `${inv.date}__1__inv_${inv.id}`,
          label: `فاتورة #${inv.no} (${inv.pay_type === 'partial' ? 'متبقي جزئي' : 'آجل'})`,
          note: inv.notes || '',
          debit: acc.unpaidAmount,
          credit: 0,
        });
      }
    }

    raw.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
    let running = 0;
    let totalDebits = 0;
    let totalCredits = 0;
    const rows = raw.map((r, idx) => {
      running += r.debit - r.credit;
      totalDebits += r.debit;
      totalCredits += r.credit;
      return { ...r, id: `${idx}_${r.sortKey}`, balance: Math.max(0, running) };
    });
    return { rows, totalDebits, totalCredits, balance: Number(c.credit_balance) || Math.max(0, running) };
  }, [liveStatementCustomer, invoices]);

  // Loyalty KPIs
  const loyaltyStats = useMemo(() => {
    const withPts = customers.filter((c) => (Number(c.loyalty_points) || 0) > 0);
    const totalPts = customers.reduce((s, c) => s + (Number(c.loyalty_points) || 0), 0);
    const redemptions = loyaltyLedger.filter((l) => l.type === 'redeem').length;
    const sorted = [...customers].sort((a, b) => (Number(b.loyalty_points) || 0) - (Number(a.loyalty_points) || 0));
    const top = sorted[0] && (Number(sorted[0].loyalty_points) || 0) > 0 ? sorted[0] : null;
    return { withPtsCount: withPts.length, totalPts, redemptions, top, ranked: sorted };
  }, [customers, loyaltyLedger]);

  // Modal Openers
  function openNewCustomerModal() {
    setEditingCustomer(null);
    setCType('regular');
    setCName('');
    setCPhone('');
    setCWhatsapp('');
    setCAddress('');
    setCNotes('');
    setCustomerModalOpen(true);
  }

  function openEditCustomerModal(c: CustomerRecord) {
    setEditingCustomer(c);
    setCType(c.type || 'regular');
    setCName(c.name || '');
    setCPhone(c.phone || '');
    setCWhatsapp(c.whatsapp || '');
    setCAddress(c.address || '');
    setCNotes(c.notes || '');
    setCustomerModalOpen(true);
  }

  function openNewPrevDebtModal(prefillCustomer?: CustomerRecord) {
    setEditingPrevDebt(null);
    setPdName(prefillCustomer?.name || '');
    setPdPhone(prefillCustomer?.phone || '');
    setPdAmount('');
    setPdDate(today);
    setPdNote('');
    setPrevDebtModalOpen(true);
  }

  function openEditPrevDebtModal(customer: CustomerRecord, entry: CustomerPaymentEntry) {
    setEditingPrevDebt({ customer, entry });
    setPdName(customer.name || '');
    setPdPhone(customer.phone || '');
    setPdAmount(String(entry.amount || ''));
    setPdDate(entry.date || today);
    setPdNote(entry.note || '');
    setPrevDebtModalOpen(true);
  }

  function openPayModal(c: CustomerRecord) {
    setPayModalCustomer(c);
    setPayAmount(c.credit_balance > 0 ? String(c.credit_balance) : '');
    setPayDate(today);
    setPayNote('');
  }

  // Handlers
  async function handleSaveCustomer(e: React.FormEvent) {
    e.preventDefault();
    const name = cName.trim();
    const phone = cPhone.trim();
    if (!name) {
      onNotify('يرجى إدخال اسم العميل', 'err');
      return;
    }
    if (!editingCustomer && !phone) {
      onNotify('رقم الهاتف مطلوب عند إضافة زبون جديد', 'err');
      return;
    }
    setBusy(true);
    try {
      if (editingCustomer) {
        const res = await api.updateCustomer(editingCustomer.id, {
          name,
          phone,
          whatsapp: cWhatsapp.trim(),
          address: cAddress.trim(),
          type: cType,
          notes: cNotes.trim(),
        });
        onCustomersChange(res.customers);
        onNotify('تم تحديث بيانات العميل');
      } else {
        const res = await api.createCustomer({
          name,
          phone,
          whatsapp: cWhatsapp.trim(),
          address: cAddress.trim(),
          type: cType,
          notes: cNotes.trim(),
        });
        onCustomersChange(res.customers);
        onNotify('تمت إضافة العميل بنجاح');
      }
      setCustomerModalOpen(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حفظ بيانات العميل', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePrevDebt(e: React.FormEvent) {
    e.preventDefault();
    const name = pdName.trim();
    const amt = Number(pdAmount);
    if (!name) {
      onNotify('يرجى إدخال اسم العميل', 'err');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      onNotify('يرجى إدخال مبلغ صحيح أكبر من صفر', 'err');
      return;
    }
    setBusy(true);
    try {
      if (editingPrevDebt) {
        const res = await api.updatePreviousDebt(editingPrevDebt.customer.id, editingPrevDebt.entry.id, {
          name,
          phone: pdPhone.trim(),
          amount: amt,
          date: pdDate || today,
          note: pdNote.trim(),
        });
        onCustomersChange(res.customers);
        onNotify('تم تعديل الذمة السابقة بنجاح');
      } else {
        const res = await api.addPreviousDebt({
          name,
          phone: pdPhone.trim(),
          amount: amt,
          date: pdDate || today,
          note: pdNote.trim(),
        });
        onCustomersChange(res.customers);
        onNotify('تم تسجيل الذمة السابقة بنجاح');
      }
      setPrevDebtModalOpen(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حفظ الذمة السابقة', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePayment(e: React.FormEvent) {
    e.preventDefault();
    if (!livePayCustomer) return;
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      onNotify('يرجى إدخال مبلغ دفعة صحيح أكبر من صفر', 'err');
      return;
    }
    setBusy(true);
    try {
      const res = await api.addCustomerPayment(livePayCustomer.id, {
        amount: amt,
        date: payDate || today,
        note: payNote.trim(),
      });
      onCustomersChange(res.customers);
      setPayModalCustomer(null);
      onNotify('تم تسجيل الدفعة وتحديث رصيد الذمة');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تسجيل الدفعة', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDeleteCustomer() {
    if (!deleteCustomerTarget) return;
    setBusy(true);
    try {
      const res = await api.deleteCustomer(deleteCustomerTarget.id);
      onCustomersChange(res.customers);
      setDeleteCustomerTarget(null);
      if (expandedId === deleteCustomerTarget.id) setExpandedId(null);
      onNotify('تم حذف العميل');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حذف العميل', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDeletePayment() {
    if (!deletePaymentTarget) return;
    setBusy(true);
    try {
      const res = await api.deleteCustomerPayment(deletePaymentTarget.customer.id, deletePaymentTarget.entry.id);
      onCustomersChange(res.customers);
      setDeletePaymentTarget(null);
      onNotify('تم حذف القيد وإعادة حساب الرصيد');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حذف القيد', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handlePrintStatement(customerId: string) {
    setBusy(true);
    try {
      const res = await api.printCustomerStatement(customerId);
      if (res.job.status === 'failed') {
        onNotify(res.job.error || 'تعذّرت طباعة كشف الحساب', 'err');
      } else if (res.job.status === 'preview_only') {
        onOpenPrintPreview(res.job);
      } else {
        onNotify(`تم إرسال كشف الحساب إلى الطابعة: ${res.job.printer_name}`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّرت طباعة كشف الحساب', 'err');
    } finally {
      setBusy(false);
    }
  }

  // Loyalty handlers
  async function handleSavePointsRate() {
    const rate = Number(pointsPer1000Input);
    if (!Number.isFinite(rate) || rate <= 0) {
      onNotify('أدخل معدل نقاط صحيح أكبر من صفر', 'err');
      return;
    }
    setBusy(true);
    try {
      const res = await api.saveLoyaltySettings({ ...loyalty, pointsPer1000: rate });
      onLoyaltyChange(res.loyalty);
      onNotify('تم حفظ إعدادات النقاط');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حفظ الإعدادات', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddReward(e: React.FormEvent) {
    e.preventDefault();
    const title = newRewardTitle.trim();
    const cost = Number(newRewardCost);
    if (!title || !Number.isFinite(cost) || cost <= 0) {
      onNotify('يرجى إدخال عنوان المكافأة وتكلفتها بالنقاط', 'err');
      return;
    }
    const reward: LoyaltyReward = {
      id: `rw_${Date.now()}`,
      title,
      cost,
      kind: newRewardKind,
      value: newRewardValue.trim() || (newRewardKind === 'coupon' ? 'خصم' : title),
    };
    setBusy(true);
    try {
      const res = await api.saveLoyaltySettings({
        ...loyalty,
        rewards: [...(loyalty.rewards || []), reward],
      });
      onLoyaltyChange(res.loyalty);
      setNewRewardTitle('');
      setNewRewardCost('100');
      setNewRewardValue('');
      onNotify('تمت إضافة المكافأة');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّرت إضافة المكافأة', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteReward(id: string) {
    setBusy(true);
    try {
      const res = await api.saveLoyaltySettings({
        ...loyalty,
        rewards: (loyalty.rewards || []).filter((r) => r.id !== id),
      });
      onLoyaltyChange(res.loyalty);
      onNotify('تم حذف المكافأة');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حذف المكافأة', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitLoyaltyAction(e: React.FormEvent) {
    e.preventDefault();
    if (!loyaltyActionCustomer) return;
    let pts = Number(loyaltyActionPts);
    let note = loyaltyActionNote.trim();
    let type: 'manual_add' | 'manual_sub' | 'redeem' =
      loyaltyActionMode === 'add' ? 'manual_add' : loyaltyActionMode === 'sub' ? 'manual_sub' : 'redeem';

    if (loyaltyActionMode === 'redeem') {
      const rw = (loyalty.rewards || []).find((r) => r.id === loyaltyActionRewardId);
      if (!rw) {
        onNotify('يرجى اختيار مكافأة للاستبدال', 'err');
        return;
      }
      pts = rw.cost;
      note = note || `استبدال مكافأة: ${rw.title}`;
    } else if (!Number.isFinite(pts) || pts <= 0) {
      onNotify('يرجى إدخال عدد نقاط صحيح', 'err');
      return;
    }

    setBusy(true);
    try {
      const res = await api.adjustCustomerLoyalty(loyaltyActionCustomer.id, { type, pts, note });
      onCustomersChange(res.customers);
      onLoyaltyChange(loyalty, res.loyaltyLedger);
      setLoyaltyActionCustomer(null);
      onNotify('تم تحديث رصيد النقاط');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تحديث النقاط', 'err');
    } finally {
      setBusy(false);
    }
  }

  const livePayDebt = livePayCustomer ? Math.max(0, Number(livePayCustomer.credit_balance) || 0) : 0;
  const enteredPayNum = Number(payAmount) || 0;
  const payRemaining = Math.max(0, livePayDebt - enteredPayNum);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 lg:p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-bold text-[#102A43]">
            {section === 'loyalty' ? 'برنامج الولاء والنقاط' : 'العملاء والذمم'}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {section === 'loyalty'
              ? 'إدارة معدل النقاط والمكافآت واستبدال رصيد العملاء'
              : 'إدارة بيانات الزبائن، الذمم السابقة، التسديدات، وكشوف الحساب'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isManager && (
            <button
              type="button"
              onClick={() => {
                setPointsPer1000Input(String(loyalty.pointsPer1000 || 1));
                setSection(section === 'loyalty' ? 'customers' : 'loyalty');
              }}
              className={`h-10 px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-colors ${
                section === 'loyalty'
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
              }`}
            >
              <Award className="w-4 h-4" />
              <span>{section === 'loyalty' ? 'العودة للعملاء' : 'الولاء'}</span>
            </button>
          )}

          {section === 'customers' && (
            <>
              <button
                type="button"
                onClick={() => openNewPrevDebtModal()}
                className="h-10 px-4 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-bold flex items-center gap-1.5"
              >
                <Wallet className="w-4 h-4" />
                <span>+ إدخال ذمة سابقة</span>
              </button>

              <button
                type="button"
                onClick={openNewCustomerModal}
                className="h-10 px-4 rounded-xl bg-[#102A43] hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <UserPlus className="w-4 h-4" />
                <span>+ زبون جديد</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* SECTION: CUSTOMERS */}
      {section === 'customers' && (
        <div className="space-y-4">
          {/* Manager KPI Strip */}
          {isManager && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <div className="text-xs font-bold text-slate-500">إجمالي العملاء</div>
                <div className="text-2xl font-bold text-[#102A43] mt-1 tabular-nums">{counts.all}</div>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <div className="text-xs font-bold text-slate-500">عملاء عليهم ذمم</div>
                <div className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">{counts.debtorsCount}</div>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <div className="text-xs font-bold text-slate-500">إجمالي الذمم</div>
                <div className="text-2xl font-bold text-red-600 mt-1 tabular-nums">
                  {formatMoney(counts.totalDebt, divide100)}
                </div>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <div className="text-xs font-bold text-slate-500">حالة الذمم</div>
                <div
                  className={`text-lg font-bold mt-1.5 ${
                    counts.totalDebt > 0 ? 'text-red-600' : 'text-emerald-700'
                  }`}
                >
                  {counts.totalDebt > 0 ? 'ذمم مستحقة للتحصيل' : 'لا توجد ذمم'}
                </div>
              </div>
            </div>
          )}

          {/* Filter Chips & Search */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { key: 'all', label: 'الكل', count: counts.all },
                  { key: 'regular', label: 'مباشر', count: counts.regular },
                  { key: 'vip', label: 'VIP', count: counts.vip },
                  { key: 'delivery', label: 'توصيل', count: counts.delivery },
                ] as Array<{ key: 'all' | CustomerType; label: string; count: number }>
              ).map((f) => {
                const active = typeFilter === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setTypeFilter(f.key)}
                    className={`h-9 px-3 rounded-xl text-xs font-bold border transition-colors ${
                      active
                        ? 'bg-[#102A43] text-white border-[#102A43]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {f.label} <span className="opacity-75 tabular-nums">({f.count})</span>
                  </button>
                );
              })}
            </div>

            <div className="relative flex-1 min-w-[240px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث بالاسم، الهاتف، الواتساب، العنوان..."
                className="w-full h-10 pr-9 pl-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#102A43]"
              />
            </div>
          </div>

          {/* Customers Accordion List */}
          {filteredCustomers.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-2">
              <Users className="w-10 h-10 text-slate-300 mx-auto" />
              <div className="text-sm font-bold text-slate-600">لا يوجد عملاء مطابقون</div>
              <p className="text-xs text-slate-400">يمكنك إضافة عميل جديد أو إدخال ذمة سابقة من الأعلى</p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredCustomers.map((c) => {
                const expanded = expandedId === c.id;
                const debt = Number(c.credit_balance) || 0;
                const linkedInvs = expanded ? matchCustomerInvoices(c, invoices) : [];
                const initial = (c.name || '؟').trim().charAt(0);

                return (
                  <div key={c.id} className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                    {/* Row Header */}
                    <button
                      type="button"
                      onClick={() => setExpandedId(expanded ? null : c.id)}
                      className="w-full p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50 text-right transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm shrink-0 ${
                            c.type === 'vip'
                              ? 'bg-amber-100 text-amber-800'
                              : c.type === 'delivery'
                                ? 'bg-sky-100 text-sky-700'
                                : 'bg-slate-100 text-[#102A43]'
                          }`}
                        >
                          {initial}
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-[#102A43]">{c.name}</span>
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${customerTypeBadge(c.type)}`}
                            >
                              {customerTypeLabel(c.type)}
                            </span>
                            {debt > 0 && (
                              <span className="px-2 py-0.5 rounded-md border border-red-200 bg-red-50 text-red-700 text-[11px] font-bold tabular-nums">
                                ذمة {formatMoney(debt, divide100)}
                              </span>
                            )}
                            {c.source && (
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 text-[10px] font-bold">
                                {c.source}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-3 tabular-nums">
                            {c.phone && <span>{c.phone}</span>}
                            {c.address && <span className="truncate max-w-[260px]">{c.address}</span>}
                            {(c.loyalty_points || 0) > 0 && (
                              <span className="text-amber-700 font-bold">{c.loyalty_points} نقطة</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {expanded ? (
                          <ChevronUp className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                    </button>

                    {/* Expanded Details */}
                    {expanded && (
                      <div className="border-t border-slate-100 bg-slate-50/70 p-4 space-y-4">
                        {/* Contact Info */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                          <div className="bg-white rounded-xl border border-slate-200 p-3 flex items-center gap-2">
                            <Phone className="w-4 h-4 text-slate-400 shrink-0" />
                            <div>
                              <div className="text-slate-400">الهاتف</div>
                              <div className="font-bold text-slate-800 tabular-nums">{c.phone || '—'}</div>
                            </div>
                          </div>
                          <div className="bg-white rounded-xl border border-slate-200 p-3 flex items-center gap-2">
                            <MessageCircle className="w-4 h-4 text-emerald-500 shrink-0" />
                            <div>
                              <div className="text-slate-400">واتساب</div>
                              <div className="font-bold text-slate-800 tabular-nums">{c.whatsapp || '—'}</div>
                            </div>
                          </div>
                          <div className="bg-white rounded-xl border border-slate-200 p-3 flex items-center gap-2">
                            <MapPin className="w-4 h-4 text-sky-500 shrink-0" />
                            <div>
                              <div className="text-slate-400">العنوان</div>
                              <div className="font-bold text-slate-800">{c.address || '—'}</div>
                            </div>
                          </div>
                          <div className="bg-white rounded-xl border border-slate-200 p-3">
                            <div className="text-slate-400">ملاحظات</div>
                            <div className="font-bold text-slate-800">{c.notes || '—'}</div>
                          </div>
                        </div>

                        {/* Debt & Invoices Block */}
                        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <h3 className="text-sm font-bold text-[#102A43] flex items-center gap-2">
                              <CreditCard className="w-4 h-4 text-slate-500" />
                              <span>الذمم والفواتير</span>
                            </h3>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openNewPrevDebtModal(c)}
                                className="h-9 px-3 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-bold flex items-center gap-1"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>ذمة سابقة</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openPayModal(c)}
                                className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1"
                              >
                                <Wallet className="w-3.5 h-3.5" />
                                <span>تسديد دفعة</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setStatementCustomer(c)}
                                className="h-9 px-3 rounded-lg bg-[#102A43] hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>كشف حساب</span>
                              </button>
                            </div>
                          </div>

                          {/* Debt KPI Strip */}
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                              <div className="text-slate-500">إجمالي الذمة الحالية</div>
                              <div
                                className={`text-lg font-bold mt-0.5 tabular-nums ${
                                  debt > 0 ? 'text-red-600' : 'text-emerald-700'
                                }`}
                              >
                                {formatMoney(debt, divide100)}
                              </div>
                            </div>
                            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                              <div className="text-slate-500">عدد الدفعات والقيود</div>
                              <div className="text-lg font-bold text-[#102A43] mt-0.5 tabular-nums">
                                {(c.payments || []).length}
                              </div>
                            </div>
                            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                              <div className="text-slate-500">عدد الفواتير المرتبطة</div>
                              <div className="text-lg font-bold text-[#102A43] mt-0.5 tabular-nums">
                                {linkedInvs.length}
                              </div>
                            </div>
                          </div>

                          {/* Payments Ledger */}
                          <div className="space-y-2">
                            <div className="text-xs font-bold text-slate-500">سجل الدفعات والذمم السابقة</div>
                            {(c.payments || []).length === 0 ? (
                              <div className="text-xs text-slate-400 py-3 text-center bg-slate-50 rounded-xl">
                                لا توجد دفعات أو ذمم مسجلة يدوياً
                              </div>
                            ) : (
                              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                                {[...(c.payments || [])]
                                  .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
                                  .map((entry) => {
                                    const meta = paymentTypeMeta(entry.type);
                                    return (
                                      <div
                                        key={entry.id}
                                        className="p-3 bg-white flex flex-wrap items-center justify-between gap-3 text-xs"
                                      >
                                        <div className="flex items-center gap-2.5">
                                          <span className={`px-2 py-0.5 rounded-md border font-bold ${meta.cls}`}>
                                            {meta.label}
                                          </span>
                                          <div>
                                            <div className="font-bold text-slate-800">{entry.note || meta.label}</div>
                                            <div className="text-[11px] text-slate-400 tabular-nums">{entry.date}</div>
                                          </div>
                                        </div>

                                        <div className="flex items-center gap-3">
                                          <span
                                            className={`font-bold text-sm tabular-nums ${
                                              meta.isDebt ? 'text-red-600' : 'text-emerald-700'
                                            }`}
                                          >
                                            {meta.isDebt ? '+' : '-'}
                                            {formatMoney(entry.amount, divide100)}
                                          </span>
                                          {entry.type === 'previous_debt' && (
                                            <button
                                              type="button"
                                              onClick={() => openEditPrevDebtModal(c, entry)}
                                              className="w-7 h-7 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 flex items-center justify-center"
                                              title="تعديل الذمة"
                                            >
                                              <Pencil className="w-3.5 h-3.5" />
                                            </button>
                                          )}
                                          {isManager && (
                                            <button
                                              type="button"
                                              onClick={() => setDeletePaymentTarget({ customer: c, entry })}
                                              className="w-7 h-7 rounded-lg border border-red-200 hover:bg-red-50 text-red-600 flex items-center justify-center"
                                              title="حذف القيد"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })}
                              </div>
                            )}
                          </div>

                          {/* Linked Invoices */}
                          <div className="space-y-2">
                            <div className="text-xs font-bold text-slate-500 flex items-center gap-1.5">
                              <ReceiptText className="w-3.5 h-3.5" />
                              <span>الفواتير المرتبطة ({linkedInvs.length})</span>
                            </div>
                            {linkedInvs.length === 0 ? (
                              <div className="text-xs text-slate-400 py-3 text-center bg-slate-50 rounded-xl">
                                لا توجد فواتير مرتبطة بهذا العميل
                              </div>
                            ) : (
                              <div className="space-y-2 max-h-72 overflow-y-auto pl-1">
                                {linkedInvs.map((inv) => {
                                  const acc = invoiceAccounting(inv);
                                  return (
                                    <div
                                      key={inv.id}
                                      className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 text-xs space-y-1.5"
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex items-center gap-2 font-bold text-[#102A43]">
                                          <span className="tabular-nums">#{inv.no}</span>
                                          <span className="text-slate-500 font-normal tabular-nums">{inv.date}</span>
                                          <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px]">
                                            {orderTypeLabel(inv.type)}
                                          </span>
                                          {inv.status === 'cancelled' && (
                                            <span className="px-1.5 py-0.5 rounded bg-red-50 border border-red-200 text-red-700 text-[10px]">
                                              ملغاة
                                            </span>
                                          )}
                                        </div>
                                        <div className="flex items-center gap-2 tabular-nums">
                                          <span className="font-bold text-[#102A43]">
                                            {formatMoney(acc.total, divide100)}
                                          </span>
                                          {acc.unpaidAmount > 0 && (
                                            <span className="text-red-600 font-bold">
                                              (متبقي {formatMoney(acc.unpaidAmount, divide100)})
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                      <div className="text-[11px] text-slate-600">
                                        {(inv.items || []).map((l) => `${l.name} ×${l.qty}`).join(' · ')}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Customer Edit/Delete Footer */}
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEditCustomerModal(c)}
                            className="h-9 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold flex items-center gap-1.5"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>تعديل البيانات</span>
                          </button>
                          {isManager && (
                            <button
                              type="button"
                              onClick={() => setDeleteCustomerTarget(c)}
                              className="h-9 px-4 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold flex items-center gap-1.5"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>حذف العميل</span>
                            </button>
                          )}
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

      {/* SECTION: LOYALTY (MANAGER ONLY) */}
      {section === 'loyalty' && isManager && (
        <div className="space-y-5">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-bold text-slate-500">عملاء بنقاط</div>
              <div className="text-2xl font-bold text-[#102A43] mt-1 tabular-nums">{loyaltyStats.withPtsCount}</div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-bold text-slate-500">إجمالي النقاط</div>
              <div className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">{loyaltyStats.totalPts}</div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-bold text-slate-500">عمليات الاستبدال</div>
              <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">{loyaltyStats.redemptions}</div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-bold text-slate-500">أعلى عميل</div>
              <div className="text-base font-bold text-[#102A43] mt-1 truncate">
                {loyaltyStats.top ? `${loyaltyStats.top.name} (${loyaltyStats.top.loyalty_points})` : '—'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Rate Settings */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#102A43]">
                <Sparkles className="w-4 h-4 text-amber-600" />
                <span>معدل احتساب النقاط</span>
              </div>
              <p className="text-xs text-slate-500">عدد النقاط المكتسبة مقابل كل 1,000 ل.س من قيمة الفاتورة</p>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0.1"
                  step="any"
                  value={pointsPer1000Input}
                  onChange={(e) => setPointsPer1000Input(e.target.value)}
                  className="h-10 w-32 px-3 rounded-xl border border-slate-300 text-sm font-bold tabular-nums focus:outline-none focus:border-[#102A43]"
                />
                <span className="text-xs text-slate-500">نقطة / 1,000 ل.س</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSavePointsRate}
                  className="h-10 px-4 mr-auto rounded-xl bg-[#102A43] hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-50"
                >
                  حفظ
                </button>
              </div>
            </div>

            {/* Rewards Management */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#102A43]">
                <Gift className="w-4 h-4 text-emerald-600" />
                <span>المكافآت المتاحة</span>
              </div>
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {(loyalty.rewards || []).length === 0 ? (
                  <div className="text-xs text-slate-400 py-2">لا توجد مكافآت مضافة بعد</div>
                ) : (
                  (loyalty.rewards || []).map((rw) => (
                    <div
                      key={rw.id}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                    >
                      <div>
                        <span className="font-bold text-[#102A43]">{rw.title}</span>
                        <span className="mr-2 text-amber-700 font-bold tabular-nums">({rw.cost} نقطة)</span>
                        <span className="mr-2 text-slate-400">{rw.kind === 'item' ? 'صنف' : 'كوبون'}</span>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDeleteReward(rw.id)}
                        className="text-red-600 hover:bg-red-50 p-1 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <form onSubmit={handleAddReward} className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100">
                <input
                  type="text"
                  value={newRewardTitle}
                  onChange={(e) => setNewRewardTitle(e.target.value)}
                  placeholder="اسم المكافأة"
                  className="sm:col-span-2 h-9 px-2.5 rounded-lg border border-slate-300 text-xs"
                />
                <input
                  type="number"
                  min="1"
                  value={newRewardCost}
                  onChange={(e) => setNewRewardCost(e.target.value)}
                  placeholder="النقاط"
                  className="h-9 px-2.5 rounded-lg border border-slate-300 text-xs tabular-nums"
                />
                <select
                  value={newRewardKind}
                  onChange={(e) => setNewRewardKind(e.target.value as 'item' | 'coupon')}
                  className="h-9 px-2 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="coupon">كوبون</option>
                  <option value="item">صنف مجاني</option>
                </select>
                <input
                  type="text"
                  value={newRewardValue}
                  onChange={(e) => setNewRewardValue(e.target.value)}
                  placeholder="القيمة أو الملاحظة (اختياري)"
                  className="sm:col-span-3 h-9 px-2.5 rounded-lg border border-slate-300 text-xs"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="h-9 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
                >
                  + إضافة
                </button>
              </form>
            </div>
          </div>

          {/* Ranked Customer Points Table */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-100 font-bold text-sm text-[#102A43]">
              ترتيب العملاء حسب النقاط
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">#</th>
                    <th className="py-3 px-4">العميل</th>
                    <th className="py-3 px-4">الهاتف</th>
                    <th className="py-3 px-4">النقاط</th>
                    <th className="py-3 px-4">المستوى</th>
                    <th className="py-3 px-4 text-left">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loyaltyStats.ranked.map((c, idx) => {
                    const tier = loyaltyTier(c.loyalty_points || 0);
                    return (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-bold text-slate-400 tabular-nums">{idx + 1}</td>
                        <td className="py-3 px-4 font-bold text-[#102A43]">{c.name}</td>
                        <td className="py-3 px-4 text-slate-500 tabular-nums">{c.phone || '—'}</td>
                        <td className="py-3 px-4 font-bold text-amber-700 tabular-nums">{c.loyalty_points || 0}</td>
                        <td className="py-3 px-4">
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${tier.cls}`}>
                            {tier.label}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setLoyaltyActionCustomer(c);
                                setLoyaltyActionMode('add');
                                setLoyaltyActionPts('10');
                                setLoyaltyActionNote('');
                              }}
                              className="h-7 px-2.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-bold"
                            >
                              + نقاط
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setLoyaltyActionCustomer(c);
                                setLoyaltyActionMode('redeem');
                                setLoyaltyActionRewardId(loyalty.rewards?.[0]?.id || '');
                                setLoyaltyActionNote('');
                              }}
                              className="h-7 px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold"
                            >
                              استبدال
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Recent Loyalty Ledger */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
            <div className="text-sm font-bold text-[#102A43]">آخر حركات الولاء</div>
            {loyaltyLedger.length === 0 ? (
              <div className="text-xs text-slate-400 py-4 text-center">لا توجد حركات ولاء مسجلة بعد</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {loyaltyLedger.slice(0, 20).map((entry) => {
                  const cust = customers.find((c) => c.id === entry.customer_id);
                  return (
                    <div key={entry.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <span className="font-bold text-[#102A43]">{cust?.name || 'عميل'}</span>
                        <span className="mr-2 text-slate-500">{entry.note || entry.type}</span>
                      </div>
                      <div className="flex items-center gap-3 tabular-nums">
                        <span className={entry.type === 'manual_add' ? 'font-bold text-emerald-700' : 'font-bold text-red-600'}>
                          {entry.type === 'manual_add' ? '+' : '-'}
                          {entry.pts} نقطة
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {entry.at ? new Date(entry.at).toLocaleDateString('ar-SY') : ''}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL 1: Add / Edit Customer */}
      {customerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <form
            onSubmit={handleSaveCustomer}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#102A43]">
                {editingCustomer ? 'تعديل بيانات العميل' : 'إضافة زبون جديد'}
              </h3>
              <button
                type="button"
                onClick={() => setCustomerModalOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-600 mb-1.5">نوع العميل</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['regular', 'vip', 'delivery'] as CustomerType[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setCType(t)}
                      className={`h-9 rounded-xl border text-xs font-bold ${
                        cType === t
                          ? 'bg-[#102A43] text-white border-[#102A43]'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      {customerTypeLabel(t)}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">اسم العميل *</label>
                <input
                  type="text"
                  required
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                  placeholder="الاسم الكامل"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#102A43]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  رقم الهاتف {!editingCustomer ? '*' : ''}
                </label>
                <input
                  type="tel"
                  required={!editingCustomer}
                  value={cPhone}
                  onChange={(e) => setCPhone(e.target.value)}
                  placeholder="09xxxxxxxx"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm tabular-nums focus:outline-none focus:border-[#102A43]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">واتساب (اختياري)</label>
                <input
                  type="tel"
                  value={cWhatsapp}
                  onChange={(e) => setCWhatsapp(e.target.value)}
                  placeholder="09xxxxxxxx"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm tabular-nums focus:outline-none focus:border-[#102A43]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">العنوان (اختياري)</label>
                <input
                  type="text"
                  value={cAddress}
                  onChange={(e) => setCAddress(e.target.value)}
                  placeholder="الحي / الشارع / علامة مميزة"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#102A43]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-600 mb-1">ملاحظات (اختياري)</label>
                <textarea
                  rows={2}
                  value={cNotes}
                  onChange={(e) => setCNotes(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#102A43]"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCustomerModalOpen(false)}
                className="h-10 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-10 px-5 rounded-xl bg-[#102A43] hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-50"
              >
                {editingCustomer ? 'حفظ التعديلات' : 'إضافة الزبون'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 2: Add / Edit Previous Debt */}
      {prevDebtModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <form
            onSubmit={handleSavePrevDebt}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#102A43]">
                {editingPrevDebt ? 'تعديل ذمة سابقة' : 'إدخال ذمة سابقة'}
              </h3>
              <button
                type="button"
                onClick={() => setPrevDebtModalOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">اسم العميل *</label>
                <input
                  type="text"
                  required
                  list="prev-debt-customers"
                  value={pdName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPdName(val);
                    const matched = customers.find((c) => c.name.trim().toLowerCase() === val.trim().toLowerCase());
                    if (matched && matched.phone && !pdPhone) {
                      setPdPhone(matched.phone);
                    }
                  }}
                  placeholder="اختر عميلاً أو اكتب اسماً جديداً"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#102A43]"
                />
                <datalist id="prev-debt-customers">
                  {customers.map((c) => (
                    <option key={c.id} value={c.name} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">رقم الهاتف (اختياري)</label>
                <input
                  type="tel"
                  value={pdPhone}
                  onChange={(e) => setPdPhone(e.target.value)}
                  placeholder="09xxxxxxxx"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm tabular-nums focus:outline-none focus:border-[#102A43]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">المبلغ *</label>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    required
                    value={pdAmount}
                    onChange={(e) => setPdAmount(e.target.value)}
                    placeholder="0"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-bold tabular-nums focus:outline-none focus:border-[#102A43]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">التاريخ</label>
                  <input
                    type="date"
                    value={pdDate}
                    onChange={(e) => setPdDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm tabular-nums focus:outline-none focus:border-[#102A43]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">بيان / ملاحظة</label>
                <input
                  type="text"
                  value={pdNote}
                  onChange={(e) => setPdNote(e.target.value)}
                  placeholder="مثال: رصيد منقول من الدفتر"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#102A43]"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPrevDebtModalOpen(false)}
                className="h-10 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-10 px-5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold disabled:opacity-50"
              >
                {editingPrevDebt ? 'حفظ التعديل' : 'تسجيل الذمة'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 3: Add Payment / Settlement */}
      {livePayCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <form
            onSubmit={handleSavePayment}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#102A43]">تسديد دفعة · {livePayCustomer.name}</h3>
              <button
                type="button"
                onClick={() => setPayModalCustomer(null)}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 flex items-center justify-between text-xs">
              <div>
                <div className="text-slate-500">الذمة الحالية</div>
                <div className="text-lg font-bold text-red-600 tabular-nums">
                  {formatMoney(livePayDebt, divide100)}
                </div>
              </div>
              <div className="text-left">
                <div className="text-slate-500">المتبقي بعد الدفعة</div>
                {enteredPayNum > 0 && payRemaining === 0 ? (
                  <div className="text-sm font-bold text-emerald-700 flex items-center gap-1 mt-1">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>مسدّد بالكامل</span>
                  </div>
                ) : (
                  <div className="text-lg font-bold text-[#102A43] tabular-nums">
                    {formatMoney(payRemaining, divide100)}
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-slate-600">مبلغ الدفعة *</label>
                  {livePayDebt > 0 && (
                    <button
                      type="button"
                      onClick={() => setPayAmount(String(livePayDebt))}
                      className="text-[11px] font-bold text-emerald-700 hover:underline"
                    >
                      تسديد كامل الذمة
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  min="1"
                  step="any"
                  required
                  autoFocus
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-300 text-base font-bold tabular-nums focus:outline-none focus:border-[#102A43]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">التاريخ</label>
                <input
                  type="date"
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm tabular-nums focus:outline-none focus:border-[#102A43]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">ملاحظة (اختياري)</label>
                <input
                  type="text"
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  placeholder="مثال: دفعة نقدية"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#102A43]"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayModalCustomer(null)}
                className="h-10 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
              >
                تأكيد التسديد
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 4: Account Statement */}
      {liveStatementCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#102A43]">كشف حساب العميل: {liveStatementCustomer.name}</h3>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {liveStatementCustomer.phone || 'بدون هاتف'} · الرصيد الحالي:{' '}
                  <strong className={statementRows.balance > 0 ? 'text-red-600' : 'text-emerald-700'}>
                    {formatMoney(statementRows.balance, divide100)}
                  </strong>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handlePrintStatement(liveStatementCustomer.id)}
                  className="h-9 px-3.5 rounded-xl bg-[#102A43] hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة كشف الحساب</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStatementCustomer(null)}
                  className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              {statementRows.rows.length === 0 ? (
                <div className="text-xs text-slate-400 text-center py-10">لا توجد حركات مسجلة في كشف الحساب</div>
              ) : (
                <table className="w-full text-xs text-right border border-slate-200 rounded-xl overflow-hidden">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3">التاريخ</th>
                      <th className="py-2.5 px-3">البيان</th>
                      <th className="py-2.5 px-3">عليه (مدين)</th>
                      <th className="py-2.5 px-3">له (دائن)</th>
                      <th className="py-2.5 px-3">الرصيد</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {statementRows.rows.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 px-3 text-slate-500 tabular-nums whitespace-nowrap">{r.date || '—'}</td>
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-slate-800">{r.label}</div>
                          {r.note && <div className="text-[11px] text-slate-500">{r.note}</div>}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-red-600 tabular-nums">
                          {r.debit > 0 ? formatNum(r.debit, divide100) : '—'}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-emerald-700 tabular-nums">
                          {r.credit > 0 ? formatNum(r.credit, divide100) : '—'}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-[#102A43] tabular-nums">
                          {formatNum(r.balance, divide100)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="p-4 border-t border-slate-200 bg-slate-50 grid grid-cols-3 gap-3 text-xs">
              <div>
                <div className="text-slate-500">إجمالي الذمم المضافة</div>
                <div className="font-bold text-red-600 text-sm tabular-nums mt-0.5">
                  {formatMoney(statementRows.totalDebits, divide100)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">إجمالي المدفوعات</div>
                <div className="font-bold text-emerald-700 text-sm tabular-nums mt-0.5">
                  {formatMoney(statementRows.totalCredits, divide100)}
                </div>
              </div>
              <div className="text-left">
                <div className="text-slate-500">الرصيد المستحق</div>
                <div className="font-bold text-[#102A43] text-sm tabular-nums mt-0.5">
                  {formatMoney(statementRows.balance, divide100)}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5A: Confirm Delete Customer */}
      {deleteCustomerTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-bold text-[#102A43]">حذف العميل</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              هل أنت متأكد من حذف العميل <strong>{deleteCustomerTarget.name}</strong>؟ لا يمكن التراجع عن هذا الإجراء.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteCustomerTarget(null)}
                className="h-9 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-700"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmDeleteCustomer}
                className="h-9 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50"
              >
                حذف نهائي
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5B: Confirm Delete Payment / Previous Debt */}
      {deletePaymentTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-bold text-[#102A43]">حذف القيد</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              هل تريد حذف قيد بمبلغ{' '}
              <strong className="tabular-nums">{formatMoney(deletePaymentTarget.entry.amount, divide100)}</strong> للعميل{' '}
              <strong>{deletePaymentTarget.customer.name}</strong>؟ سيتم إعادة احتساب رصيد الذمة تلقائياً.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletePaymentTarget(null)}
                className="h-9 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-700"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmDeletePayment}
                className="h-9 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50"
              >
                حذف القيد
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 6: Loyalty Action Modal */}
      {loyaltyActionCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <form
            onSubmit={handleSubmitLoyaltyAction}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#102A43]">
                {loyaltyActionMode === 'redeem' ? 'استبدال مكافأة' : 'تعديل النقاط'} · {loyaltyActionCustomer.name}
              </h3>
              <button
                type="button"
                onClick={() => setLoyaltyActionCustomer(null)}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-slate-500">
              الرصيد الحالي:{' '}
              <strong className="text-amber-700 tabular-nums">{loyaltyActionCustomer.loyalty_points || 0} نقطة</strong>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { key: 'add', label: 'إضافة' },
                  { key: 'sub', label: 'خصم' },
                  { key: 'redeem', label: 'استبدال' },
                ] as const
              ).map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setLoyaltyActionMode(m.key)}
                  className={`h-9 rounded-lg border text-xs font-bold ${
                    loyaltyActionMode === m.key
                      ? 'bg-[#102A43] text-white border-[#102A43]'
                      : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {loyaltyActionMode === 'redeem' ? (
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">اختر المكافأة</label>
                <select
                  required
                  value={loyaltyActionRewardId}
                  onChange={(e) => setLoyaltyActionRewardId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs bg-white"
                >
                  <option value="">-- اختر مكافأة --</option>
                  {(loyalty.rewards || []).map((rw) => (
                    <option key={rw.id} value={rw.id}>
                      {rw.title} ({rw.cost} نقطة)
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">عدد النقاط</label>
                <input
                  type="number"
                  min="1"
                  required
                  value={loyaltyActionPts}
                  onChange={(e) => setLoyaltyActionPts(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-bold tabular-nums"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">ملاحظة (اختياري)</label>
              <input
                type="text"
                value={loyaltyActionNote}
                onChange={(e) => setLoyaltyActionNote(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setLoyaltyActionCustomer(null)}
                className="h-9 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-700"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-9 px-4 rounded-xl bg-[#102A43] hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-50"
              >
                تنفيذ
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
