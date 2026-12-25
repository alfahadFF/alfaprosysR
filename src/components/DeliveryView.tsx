import { useMemo, useState } from 'react';
import {
  Bike,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  Link2,
  MessageSquare,
  Navigation,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import {
  type DeliveryAgent,
  type DeliveryAgentType,
  type DeliveryStatus,
  type InvoiceRecord,
  type PrintJobRecord,
  type UserRole,
  businessDay,
  formatMoney,
  formatNum,
  invoiceHasDeliveryService,
} from '../shared/domain';
import { api } from '../lib/api';

interface DeliveryViewProps {
  role: UserRole;
  invoices: InvoiceRecord[];
  agents: DeliveryAgent[];
  divide100: boolean;
  onRefresh: () => Promise<void> | void;
  onAgentsChange: (agents: DeliveryAgent[]) => void;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

type DeliveryTab = 'orders' | 'agents' | 'report';
type DayScope = 'today' | 'all';
type AssignedFilter = 'all' | 'assigned' | 'on_the_way' | 'delivered';
type AgentTypeFilter = 'all' | DeliveryAgentType;

const STATUS_META: Record<
  DeliveryStatus,
  { label: string; badge: string; dot: string; step: number }
> = {
  pending: {
    label: 'بانتظار الإسناد',
    badge: 'bg-amber-50 text-amber-800 border-amber-200',
    dot: 'bg-amber-500',
    step: 1,
  },
  assigned: {
    label: 'تم الإسناد',
    badge: 'bg-sky-50 text-sky-800 border-sky-200',
    dot: 'bg-sky-500',
    step: 2,
  },
  on_the_way: {
    label: 'في الطريق',
    badge: 'bg-violet-50 text-violet-800 border-violet-200',
    dot: 'bg-violet-500',
    step: 3,
  },
  delivered: {
    label: 'تم التوصيل',
    badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    dot: 'bg-emerald-500',
    step: 4,
  },
};

function getDeliveryStatus(inv: InvoiceRecord): DeliveryStatus {
  const s = inv.delivery_info?.status;
  if (s === 'assigned' || s === 'on_the_way' || s === 'delivered' || s === 'pending') return s;
  return 'pending';
}

function getServiceLineFee(inv: InvoiceRecord): number {
  if (Number(inv.service_delivery) > 0) return Number(inv.service_delivery);
  return (inv.items || [])
    .filter((l) => l.id === 'service_delivery' || (Boolean(l.is_service) && /توصيل/.test(String(l.name || ''))))
    .reduce((sum, l) => sum + Math.max(0, Number(l.total) || Number(l.price) * Number(l.qty || 1) || 0), 0);
}

function getAssignedFee(inv: InvoiceRecord): number {
  const stored = inv.delivery_info?.fee;
  if (stored !== undefined && stored !== null && Number.isFinite(Number(stored))) {
    return Math.max(0, Number(stored));
  }
  return 0;
}

function formatTimeShort(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleTimeString('ar-SY-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
}

function invoiceLabelNo(inv: InvoiceRecord): number {
  return Number(inv.print_no || inv.no || 0);
}

export function DeliveryView({
  role,
  invoices,
  agents,
  divide100,
  onRefresh,
  onAgentsChange,
  onOpenPrintPreview,
  onNotify,
}: DeliveryViewProps) {
  const today = businessDay();
  const isManager = role === 'manager';

  const [tab, setTab] = useState<DeliveryTab>('orders');
  const [dayScope, setDayScope] = useState<DayScope>('today');
  const [search, setSearch] = useState('');
  const [assignedFilter, setAssignedFilter] = useState<AssignedFilter>('all');
  const [agentTypeFilter, setAgentTypeFilter] = useState<AgentTypeFilter>('all');
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Modals
  const [assignInvoice, setAssignInvoice] = useState<InvoiceRecord | null>(null);
  const [assignSelectedAgentId, setAssignSelectedAgentId] = useState<string>('');
  const [assignFeeInput, setAssignFeeInput] = useState<string>('0');

  const [agentModalOpen, setAgentModalOpen] = useState(false);
  const [editingAgent, setEditingAgent] = useState<DeliveryAgent | null>(null);
  const [agentForm, setAgentForm] = useState<{
    name: string;
    type: DeliveryAgentType;
    phone: string;
    fee_per_trip: string;
    notes: string;
  }>({ name: '', type: 'employee', phone: '', fee_per_trip: '0', notes: '' });

  const [feedbackInvoice, setFeedbackInvoice] = useState<InvoiceRecord | null>(null);
  const [feedbackText, setFeedbackText] = useState('');

  const [trackingInvoice, setTrackingInvoice] = useState<InvoiceRecord | null>(null);
  const [settlementAgent, setSettlementAgent] = useState<DeliveryAgent | null>(null);
  const [deleteAgentTarget, setDeleteAgentTarget] = useState<DeliveryAgent | null>(null);

  // Filtered delivery invoices (non-cancelled, containing delivery service)
  const deliveryInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices
      .filter((inv) => inv.status !== 'cancelled' && invoiceHasDeliveryService(inv))
      .filter((inv) => (dayScope === 'all' ? true : inv.date === today))
      .filter((inv) => {
        if (!q) return true;
        const hay = [
          String(invoiceLabelNo(inv)),
          inv.customer_name || '',
          inv.customer_phone || '',
          inv.customer_address || '',
          inv.delivery_info?.agent_name || '',
          inv.notes || '',
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => {
        const ta = new Date(a.created_at || `${a.date}T${a.time || '00:00'}`).getTime() || 0;
        const tb = new Date(b.created_at || `${b.date}T${b.time || '00:00'}`).getTime() || 0;
        return tb - ta;
      });
  }, [invoices, dayScope, today, search]);

  // Unfiltered by search for global counts & agent ledger
  const scopedAllDeliveryInvoices = useMemo(() => {
    return invoices
      .filter((inv) => inv.status !== 'cancelled' && invoiceHasDeliveryService(inv))
      .filter((inv) => (dayScope === 'all' ? true : inv.date === today))
      .sort((a, b) => {
        const ta = new Date(a.created_at || `${a.date}T${a.time || '00:00'}`).getTime() || 0;
        const tb = new Date(b.created_at || `${b.date}T${b.time || '00:00'}`).getTime() || 0;
        return tb - ta;
      });
  }, [invoices, dayScope, today]);

  const pendingOrders = useMemo(
    () => deliveryInvoices.filter((inv) => getDeliveryStatus(inv) === 'pending'),
    [deliveryInvoices]
  );

  const assignedOrders = useMemo(() => {
    return deliveryInvoices.filter((inv) => {
      const s = getDeliveryStatus(inv);
      if (s === 'pending') return false;
      if (assignedFilter === 'all') return true;
      return s === assignedFilter;
    });
  }, [deliveryInvoices, assignedFilter]);

  const kpis = useMemo(() => {
    let pending = 0;
    let active = 0;
    let delivered = 0;
    let revenue = 0;
    let fees = 0;
    for (const inv of scopedAllDeliveryInvoices) {
      const s = getDeliveryStatus(inv);
      if (s === 'pending') pending += 1;
      else if (s === 'delivered') delivered += 1;
      else active += 1;
      revenue += Number(inv.total) || 0;
      fees += getAssignedFee(inv);
    }
    return {
      total: scopedAllDeliveryInvoices.length,
      pending,
      active,
      delivered,
      revenue,
      fees,
    };
  }, [scopedAllDeliveryInvoices]);

  const activeAgents = useMemo(() => agents.filter((a) => a.is_active), [agents]);

  const filteredAgentsList = useMemo(() => {
    return agents.filter((a) => (agentTypeFilter === 'all' ? true : a.type === agentTypeFilter));
  }, [agents, agentTypeFilter]);

  const effectiveSelectedAgent = useMemo(() => {
    if (selectedAgentId) {
      const found = agents.find((a) => a.id === selectedAgentId);
      if (found) return found;
    }
    return filteredAgentsList[0] || agents[0] || null;
  }, [selectedAgentId, agents, filteredAgentsList]);

  const agentInvoicesMap = useMemo(() => {
    const map = new Map<string, InvoiceRecord[]>();
    for (const inv of scopedAllDeliveryInvoices) {
      const aid = inv.delivery_info?.agent_id;
      if (!aid) continue;
      const list = map.get(aid) || [];
      list.push(inv);
      map.set(aid, list);
    }
    return map;
  }, [scopedAllDeliveryInvoices]);

  const selectedAgentInvoices = useMemo(() => {
    if (!effectiveSelectedAgent) return [];
    return agentInvoicesMap.get(effectiveSelectedAgent.id) || [];
  }, [effectiveSelectedAgent, agentInvoicesMap]);

  const selectedAgentStats = useMemo(() => {
    const list = selectedAgentInvoices;
    const completed = list.filter((i) => getDeliveryStatus(i) === 'delivered').length;
    const totalAmount = list.reduce((sum, i) => sum + (Number(i.total) || 0), 0);
    const totalFees = list.reduce((sum, i) => sum + getAssignedFee(i), 0);
    return {
      count: list.length,
      completed,
      inProgress: list.length - completed,
      totalAmount,
      totalFees,
      netPayable: totalAmount - totalFees,
    };
  }, [selectedAgentInvoices]);

  const reportRows = useMemo(() => {
    return agents.map((agent) => {
      const list = agentInvoicesMap.get(agent.id) || [];
      const delivered = list.filter((i) => getDeliveryStatus(i) === 'delivered').length;
      const totalAmount = list.reduce((sum, i) => sum + (Number(i.total) || 0), 0);
      const totalFees = list.reduce((sum, i) => sum + getAssignedFee(i), 0);
      const feedbackCount = list.filter((i) => String(i.delivery_info?.customer_feedback || '').trim().length > 0).length;
      const pct = list.length > 0 ? Math.round((delivered / list.length) * 100) : 0;
      return {
        agent,
        count: list.length,
        delivered,
        pct,
        totalAmount,
        totalFees,
        netPayable: totalAmount - totalFees,
        feedbackCount,
      };
    });
  }, [agents, agentInvoicesMap]);

  const feedbackFeed = useMemo(() => {
    return scopedAllDeliveryInvoices.filter(
      (inv) =>
        String(inv.delivery_info?.customer_feedback || '').trim().length > 0 ||
        String(inv.notes || '').trim().length > 0
    );
  }, [scopedAllDeliveryInvoices]);

  // Actions
  function openAssignModal(inv: InvoiceRecord) {
    const currentAgentId = inv.delivery_info?.agent_id || '';
    const fallbackAgent = activeAgents[0];
    const nextAgentId =
      currentAgentId && activeAgents.some((a) => a.id === currentAgentId)
        ? currentAgentId
        : fallbackAgent?.id || '';
    const chosen = activeAgents.find((a) => a.id === nextAgentId);
    const defaultFee =
      currentAgentId === nextAgentId && inv.delivery_info?.fee !== undefined
        ? Number(inv.delivery_info.fee)
        : chosen
          ? Number(chosen.fee_per_trip || 0)
          : 0;
    setAssignInvoice(inv);
    setAssignSelectedAgentId(nextAgentId);
    setAssignFeeInput(String(defaultFee));
  }

  function handleSelectAssignAgent(agentId: string) {
    setAssignSelectedAgentId(agentId);
    const found = activeAgents.find((a) => a.id === agentId);
    setAssignFeeInput(String(found ? Number(found.fee_per_trip || 0) : 0));
  }

  async function submitAssign() {
    if (!assignInvoice) return;
    if (!assignSelectedAgentId) {
      onNotify('يرجى اختيار موظف أو شركة توصيل', 'err');
      return;
    }
    const feeVal = Math.max(0, Number(assignFeeInput) || 0);
    setBusyKey(`assign:${assignInvoice.id}`);
    try {
      await api.assignDelivery(assignInvoice.id, assignSelectedAgentId, feeVal);
      await onRefresh();
      const agent = activeAgents.find((a) => a.id === assignSelectedAgentId);
      onNotify(`تم إسناد الفاتورة #${invoiceLabelNo(assignInvoice)} إلى ${agent?.name || 'السائق'}`);
      setAssignInvoice(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر إسناد الفاتورة', 'err');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleStatusChange(inv: InvoiceRecord, status: DeliveryStatus) {
    setBusyKey(`status:${inv.id}`);
    try {
      await api.updateDeliveryStatus(inv.id, status);
      await onRefresh();
      const labels: Record<DeliveryStatus, string> = {
        pending: 'تم إلغاء الإسناد وإرجاع الطلب للانتظار',
        assigned: 'تم تحديث الحالة إلى: تم الإسناد',
        on_the_way: `الفاتورة #${invoiceLabelNo(inv)} الآن في الطريق`,
        delivered: `تم تأكيد توصيل الفاتورة #${invoiceLabelNo(inv)}`,
      };
      onNotify(labels[status]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تحديث حالة التوصيل', 'err');
    } finally {
      setBusyKey(null);
    }
  }

  function openAddAgentModal() {
    setEditingAgent(null);
    setAgentForm({ name: '', type: 'employee', phone: '', fee_per_trip: '0', notes: '' });
    setAgentModalOpen(true);
  }

  function openEditAgentModal(agent: DeliveryAgent) {
    setEditingAgent(agent);
    setAgentForm({
      name: agent.name,
      type: agent.type,
      phone: agent.phone || '',
      fee_per_trip: String(agent.fee_per_trip || 0),
      notes: agent.notes || '',
    });
    setAgentModalOpen(true);
  }

  async function submitAgentForm() {
    const name = agentForm.name.trim();
    if (!name) {
      onNotify('يرجى إدخال اسم العامل أو الشركة', 'err');
      return;
    }
    const feeNum = Math.max(0, Number(agentForm.fee_per_trip) || 0);
    setBusyKey('agent-save');
    try {
      if (editingAgent) {
        const res = await api.updateDeliveryAgent(editingAgent.id, {
          name,
          type: agentForm.type,
          phone: agentForm.phone.trim(),
          fee_per_trip: feeNum,
          notes: agentForm.notes.trim(),
        });
        onAgentsChange(res.agents);
        setSelectedAgentId(res.agent.id);
        onNotify(`تم تحديث بيانات ${name}`);
      } else {
        const res = await api.createDeliveryAgent({
          name,
          type: agentForm.type,
          phone: agentForm.phone.trim(),
          fee_per_trip: feeNum,
          notes: agentForm.notes.trim(),
        });
        onAgentsChange(res.agents);
        setSelectedAgentId(res.agent.id);
        if (assignInvoice) {
          setAssignSelectedAgentId(res.agent.id);
          setAssignFeeInput(String(res.agent.fee_per_trip || 0));
        }
        onNotify(`تمت إضافة ${name}`);
      }
      setAgentModalOpen(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حفظ بيانات السائق/الشركة', 'err');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleToggleAgentActive(agent: DeliveryAgent) {
    setBusyKey(`toggle:${agent.id}`);
    try {
      const res = await api.updateDeliveryAgent(agent.id, { is_active: !agent.is_active });
      onAgentsChange(res.agents);
      onNotify(res.agent.is_active ? `تم تفعيل ${agent.name}` : `تم إيقاف ${agent.name}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تغيير الحالة', 'err');
    } finally {
      setBusyKey(null);
    }
  }

  async function confirmDeleteAgent() {
    if (!deleteAgentTarget) return;
    setBusyKey(`delete:${deleteAgentTarget.id}`);
    try {
      const res = await api.deleteDeliveryAgent(deleteAgentTarget.id);
      onAgentsChange(res.agents);
      if (selectedAgentId === deleteAgentTarget.id) {
        setSelectedAgentId(res.agents[0]?.id || null);
      }
      onNotify(`تم حذف ${deleteAgentTarget.name}`);
      setDeleteAgentTarget(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حذف العامل/الشركة', 'err');
    } finally {
      setBusyKey(null);
    }
  }

  function openFeedbackModal(inv: InvoiceRecord) {
    setFeedbackInvoice(inv);
    setFeedbackText(inv.delivery_info?.customer_feedback || '');
  }

  async function submitFeedback() {
    if (!feedbackInvoice) return;
    setBusyKey(`feedback:${feedbackInvoice.id}`);
    try {
      await api.updateDeliveryFeedback(feedbackInvoice.id, feedbackText.trim());
      await onRefresh();
      onNotify('تم حفظ ملاحظة العميل');
      setFeedbackInvoice(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حفظ ملاحظة العميل', 'err');
    } finally {
      setBusyKey(null);
    }
  }

  async function handlePrintStatement(agent: DeliveryAgent) {
    setBusyKey(`print:${agent.id}`);
    try {
      const res = await api.printDeliveryStatement(agent.id, dayScope === 'today' ? today : undefined);
      onOpenPrintPreview(res.job);
      if (res.job.status === 'failed') {
        onNotify(res.job.error || 'تعذّر إرسال كشف التوصيل للطابعة', 'err');
      } else if (res.job.status === 'preview_only') {
        onNotify('تم تجهيز معاينة كشف التوصيل (لا توجد طابعة مفعلة)');
      } else {
        onNotify(`تم إرسال كشف ${agent.name} إلى الطابعة`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر طباعة الكشف', 'err');
    } finally {
      setBusyKey(null);
    }
  }

  function buildTrackingLink(inv: InvoiceRecord): string {
    const base = typeof window !== 'undefined' ? window.location.origin : '';
    return `${base}/?track=${encodeURIComponent(inv.id)}`;
  }

  async function copyTrackingLink(inv: InvoiceRecord) {
    const url = buildTrackingLink(inv);
    try {
      await navigator.clipboard.writeText(url);
      onNotify('تم نسخ رابط التتبع');
    } catch {
      onNotify('تعذّر النسخ التلقائي — انسخ الرابط يدوياً', 'err');
    }
  }

  const settlementInvoices = useMemo(
    () => (settlementAgent ? agentInvoicesMap.get(settlementAgent.id) || [] : []),
    [settlementAgent, agentInvoicesMap]
  );

  const settlementStats = useMemo(() => {
    const total = settlementInvoices.reduce((s, i) => s + (Number(i.total) || 0), 0);
    const fees = settlementInvoices.reduce((s, i) => s + getAssignedFee(i), 0);
    const delivered = settlementInvoices.filter((i) => getDeliveryStatus(i) === 'delivered').length;
    return {
      count: settlementInvoices.length,
      delivered,
      total,
      fees,
      net: total - fees,
    };
  }, [settlementInvoices]);

  return (
    <div className="space-y-4">
      {/* Header Console Bar */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#102A43] text-white flex items-center justify-center shrink-0">
              <Bike className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-lg font-extrabold text-[#102A43]">إدارة التوصيل والإسناد</h1>
              <p className="text-xs text-slate-500">
                نسب فواتير خدمة التوصيل إلى موظف داخلي أو شركة توصيل خارجية ومتابعة التسليم والتسوية
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Search */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث برقم الفاتورة، العميل، أو السائق..."
                className="h-9 pr-9 pl-3 w-56 sm:w-64 rounded-lg border border-slate-300 bg-slate-50 focus:bg-white focus:border-sky-500 focus:outline-none text-xs"
              />
            </div>

            {/* Day scope toggle */}
            <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setDayScope('today')}
                className={`h-8 px-3 rounded-md text-xs font-bold transition-colors ${
                  dayScope === 'today' ? 'bg-[#102A43] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                اليوم فقط
              </button>
              <button
                type="button"
                onClick={() => setDayScope('all')}
                className={`h-8 px-3 rounded-md text-xs font-bold transition-colors ${
                  dayScope === 'all' ? 'bg-[#102A43] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                كل الأيام
              </button>
            </div>

            <button
              type="button"
              onClick={() => onRefresh()}
              className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>تحديث</span>
            </button>

            <button
              type="button"
              onClick={openAddAgentModal}
              className="h-9 px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>إضافة موظف / عامل / شركة</span>
            </button>
          </div>
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 mt-4">
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[11px] font-bold text-amber-800">
              <span>بانتظار الإسناد</span>
              <Clock className="w-3.5 h-3.5" />
            </div>
            <div className="mt-1 text-xl font-extrabold text-amber-900 tabular-nums">{kpis.pending}</div>
          </div>

          <div className="rounded-xl border border-sky-200 bg-sky-50/60 px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[11px] font-bold text-sky-800">
              <span>مسند / في الطريق</span>
              <Navigation className="w-3.5 h-3.5" />
            </div>
            <div className="mt-1 text-xl font-extrabold text-sky-900 tabular-nums">{kpis.active}</div>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[11px] font-bold text-emerald-800">
              <span>تم التوصيل</span>
              <CheckCircle2 className="w-3.5 h-3.5" />
            </div>
            <div className="mt-1 text-xl font-extrabold text-emerald-900 tabular-nums">{kpis.delivered}</div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <div className="text-[11px] font-bold text-slate-600">إجمالي المبيعات</div>
            <div className="mt-1 text-lg font-extrabold text-[#102A43] tabular-nums">
              {formatNum(kpis.revenue, divide100)}
              <span className="text-[11px] font-bold text-slate-500 mr-1">ل.س</span>
            </div>
          </div>

          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 px-3.5 py-2.5 col-span-2 sm:col-span-1">
            <div className="text-[11px] font-bold text-indigo-800">رسوم الشركات</div>
            <div className="mt-1 text-lg font-extrabold text-indigo-950 tabular-nums">
              {formatNum(kpis.fees, divide100)}
              <span className="text-[11px] font-bold text-indigo-600 mr-1">ل.س</span>
            </div>
          </div>
        </div>

        {/* Segmented Tabs */}
        <div className="flex items-center gap-2 mt-4 pt-3 border-t border-slate-200 overflow-x-auto">
          <button
            type="button"
            onClick={() => setTab('orders')}
            className={`h-9 px-4 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition-colors ${
              tab === 'orders'
                ? 'bg-[#102A43] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Bike className="w-4 h-4" />
            <span>طلبات التوصيل</span>
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-extrabold tabular-nums ${
                tab === 'orders' ? 'bg-amber-400 text-[#102A43]' : 'bg-white text-slate-700'
              }`}
            >
              {kpis.pending}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setTab('agents')}
            className={`h-9 px-4 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition-colors ${
              tab === 'agents'
                ? 'bg-[#102A43] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <UserCheck className="w-4 h-4" />
            <span>سجل العمال والشركات</span>
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-extrabold tabular-nums ${
                tab === 'agents' ? 'bg-white/20 text-white' : 'bg-white text-slate-700'
              }`}
            >
              {activeAgents.length}
            </span>
          </button>

          {isManager && (
            <button
              type="button"
              onClick={() => setTab('report')}
              className={`h-9 px-4 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition-colors ${
                tab === 'report'
                  ? 'bg-[#102A43] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Wallet className="w-4 h-4" />
              <span>تقرير شامل</span>
            </button>
          )}
        </div>
      </section>

      {/* TAB 1: DISPATCH BOARD */}
      {tab === 'orders' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Right Column: Pending Unassigned Orders */}
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <div className="px-4 py-3 bg-amber-50 border-b border-amber-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                <h2 className="text-sm font-extrabold text-amber-950">بانتظار الإسناد</h2>
              </div>
              <span className="text-xs font-extrabold text-amber-800 bg-white border border-amber-200 px-2 py-0.5 rounded-lg tabular-nums">
                {pendingOrders.length} طلب
              </span>
            </div>

            <div className="p-3 space-y-3 max-h-[calc(100vh-300px)] overflow-y-auto">
              {pendingOrders.length === 0 ? (
                <div className="py-12 text-center text-slate-400">
                  <CheckCircle2 className="w-9 h-9 mx-auto mb-2 text-emerald-400" />
                  <p className="text-xs font-bold text-slate-600">لا توجد طلبات بانتظار الإسناد</p>
                  <p className="text-[11px] mt-1">
                    {dayScope === 'today'
                      ? 'كل فواتير التوصيل لليوم تم إسنادها أو لا توجد طلبات بعد'
                      : 'لا توجد فواتير توصيل غير مسندة حالياً'}
                  </p>
                </div>
              ) : (
                pendingOrders.map((inv) => {
                  const serviceFee = getServiceLineFee(inv);
                  return (
                    <article
                      key={inv.id}
                      className="rounded-xl border border-amber-200 bg-white p-3.5 shadow-sm hover:border-amber-400 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-display text-sm font-extrabold text-[#102A43] tabular-nums">
                              #{invoiceLabelNo(inv)}
                            </span>
                            <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                              {inv.date !== today ? `${inv.date} · ` : ''}
                              {inv.time || formatTimeShort(inv.created_at)}
                            </span>
                          </div>
                          <div className="mt-1 text-xs font-bold text-slate-800">
                            {inv.customer_name || 'عميل توصيل'}
                          </div>
                        </div>

                        <div className="text-left">
                          <div className="text-sm font-extrabold text-[#102A43] tabular-nums">
                            {formatMoney(inv.total, divide100)}
                          </div>
                          {serviceFee > 0 && (
                            <div className="text-[10px] font-bold text-amber-700 tabular-nums">
                              خدمة توصيل: {formatMoney(serviceFee, divide100)}
                            </div>
                          )}
                        </div>
                      </div>

                      {(inv.customer_phone || inv.customer_address) && (
                        <div className="mt-2.5 pt-2.5 border-t border-slate-100 space-y-1 text-[11px] text-slate-600">
                          {inv.customer_phone && (
                            <div className="flex items-center gap-1.5 font-mono" dir="ltr">
                              <Phone className="w-3 h-3 text-slate-400" />
                              <span>{inv.customer_phone}</span>
                            </div>
                          )}
                          {inv.customer_address && (
                            <div className="flex items-start gap-1.5">
                              <Navigation className="w-3 h-3 text-slate-400 mt-0.5 shrink-0" />
                              <span className="leading-snug">{inv.customer_address}</span>
                            </div>
                          )}
                        </div>
                      )}

                      {inv.notes && (
                        <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
                          <span className="font-bold text-slate-500 ml-1">ملاحظة:</span>
                          {inv.notes}
                        </div>
                      )}

                      <div className="mt-3 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openAssignModal(inv)}
                          className="flex-1 h-9 px-3 rounded-lg bg-[#102A43] hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>إسناد لعامل / شركة</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setTrackingInvoice(inv)}
                          className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1"
                          title="رابط التتبع"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          <span>تتبع</span>
                        </button>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </section>

          {/* Left Column: Assigned / On The Way / Delivered */}
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-sky-600" />
                <h2 className="text-sm font-extrabold text-[#102A43]">الطلبات المسندة والمنفذة</h2>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { key: 'all', label: 'الكل' },
                    { key: 'assigned', label: 'تم الإسناد' },
                    { key: 'on_the_way', label: 'في الطريق' },
                    { key: 'delivered', label: 'تم التوصيل' },
                  ] as Array<{ key: AssignedFilter; label: string }>
                ).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setAssignedFilter(f.key)}
                    className={`h-7 px-2.5 rounded-lg text-[11px] font-bold border transition-colors ${
                      assignedFilter === f.key
                        ? 'bg-[#102A43] text-white border-[#102A43]'
                        : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-3 space-y-3 max-h-[calc(100vh-300px)] overflow-y-auto">
              {assignedOrders.length === 0 ? (
                <div className="py-12 text-center text-slate-400">
                  <Bike className="w-9 h-9 mx-auto mb-2 text-slate-300" />
                  <p className="text-xs font-bold text-slate-600">لا توجد طلبات ضمن هذا الفلتر</p>
                </div>
              ) : (
                assignedOrders.map((inv) => {
                  const status = getDeliveryStatus(inv);
                  const meta = STATUS_META[status];
                  const info = inv.delivery_info;
                  const agentFee = getAssignedFee(inv);
                  const isBusy = busyKey === `status:${inv.id}`;
                  const isCompany = info?.agent_type === 'company';

                  return (
                    <article
                      key={inv.id}
                      className={`rounded-xl border p-3.5 transition-colors ${
                        status === 'delivered'
                          ? 'border-emerald-200 bg-emerald-50/20'
                          : status === 'on_the_way'
                            ? 'border-violet-200 bg-violet-50/20'
                            : 'border-sky-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-display text-sm font-extrabold text-[#102A43] tabular-nums">
                              #{invoiceLabelNo(inv)}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-[11px] font-bold ${meta.badge}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
                              {meta.label}
                            </span>
                            <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                              {inv.date !== today ? `${inv.date} · ` : ''}
                              {inv.time || formatTimeShort(inv.created_at)}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-bold text-slate-800">{inv.customer_name || 'عميل توصيل'}</span>
                            {inv.customer_phone && (
                              <span className="text-slate-500 font-mono text-[11px]" dir="ltr">
                                {inv.customer_phone}
                              </span>
                            )}
                          </div>
                          {inv.customer_address && (
                            <p className="text-[11px] text-slate-600">{inv.customer_address}</p>
                          )}
                        </div>

                        <div className="text-left">
                          <div className="text-sm font-extrabold text-[#102A43] tabular-nums">
                            {formatMoney(inv.total, divide100)}
                          </div>
                          {agentFee > 0 && (
                            <div className="text-[10px] font-bold text-indigo-700 tabular-nums">
                              رسوم شركة: {formatMoney(agentFee, divide100)}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Assigned Agent Strip */}
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                        <div className="flex items-center gap-2 text-xs">
                          <span
                            className={`w-7 h-7 rounded-lg flex items-center justify-center ${
                              isCompany ? 'bg-indigo-100 text-indigo-700' : 'bg-sky-100 text-sky-700'
                            }`}
                          >
                            {isCompany ? <Building2 className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
                          </span>
                          <div>
                            <div className="font-extrabold text-[#102A43]">
                              {info?.agent_name || 'غير محدد'}
                            </div>
                            <div className="text-[10px] font-bold text-slate-500">
                              {isCompany ? 'شركة توصيل خارجية' : 'موظف داخلي'}
                              {info?.assigned_at ? ` · أُسند ${formatTimeShort(info.assigned_at)}` : ''}
                              {info?.delivered_at ? ` · سُلّم ${formatTimeShort(info.delivered_at)}` : ''}
                            </div>
                          </div>
                        </div>
                      </div>

                      {inv.notes && (
                        <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
                          <span className="font-bold text-slate-500 ml-1">ملاحظة الطلب:</span>
                          {inv.notes}
                        </div>
                      )}

                      {info?.customer_feedback && (
                        <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900">
                          <span className="font-bold ml-1">رأي العميل:</span>
                          {info.customer_feedback}
                        </div>
                      )}

                      {/* Action Bar */}
                      <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
                        {status === 'assigned' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleStatusChange(inv, 'on_the_way')}
                            className="h-8 px-3 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-bold flex items-center gap-1 disabled:opacity-50"
                          >
                            <Navigation className="w-3.5 h-3.5" />
                            <span>في الطريق</span>
                          </button>
                        )}

                        {status !== 'delivered' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleStatusChange(inv, 'delivered')}
                            className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>تم التوصيل</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openAssignModal(inv)}
                          className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold flex items-center gap-1"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>تغيير العامل</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleStatusChange(inv, 'pending')}
                          className="h-8 px-2.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-bold flex items-center gap-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>إلغاء الإسناد</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openFeedbackModal(inv)}
                          className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold flex items-center gap-1"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>ملاحظة العميل</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setTrackingInvoice(inv)}
                          className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold flex items-center gap-1 mr-auto"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          <span>رابط التتبع</span>
                        </button>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: AGENTS & EXTERNAL COMPANIES DIRECTORY */}
      {tab === 'agents' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Directory List */}
          <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <div className="p-3 border-b border-slate-200 bg-slate-50 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-[#102A43]">العمال وشركات التوصيل</h2>
                <button
                  type="button"
                  onClick={openAddAgentModal}
                  className="h-7 px-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  <span>إضافة جديد</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1 bg-white p-1 rounded-lg border border-slate-200">
                {(
                  [
                    { key: 'all', label: 'الكل' },
                    { key: 'employee', label: 'موظفون' },
                    { key: 'company', label: 'شركات' },
                  ] as Array<{ key: AgentTypeFilter; label: string }>
                ).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setAgentTypeFilter(f.key)}
                    className={`h-7 rounded-md text-[11px] font-bold transition-colors ${
                      agentTypeFilter === f.key ? 'bg-[#102A43] text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-2.5 space-y-2 max-h-[calc(100vh-300px)] overflow-y-auto">
              {filteredAgentsList.length === 0 ? (
                <div className="py-10 text-center text-slate-400">
                  <UserCheck className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                  <p className="text-xs font-bold text-slate-600">لا يوجد عمال أو شركات مسجلة</p>
                  <button
                    type="button"
                    onClick={openAddAgentModal}
                    className="mt-3 h-8 px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold"
                  >
                    إضافة أول موظف / عامل / شركة
                  </button>
                </div>
              ) : (
                filteredAgentsList.map((agent) => {
                  const list = agentInvoicesMap.get(agent.id) || [];
                  const activeCount = list.filter((i) => getDeliveryStatus(i) !== 'delivered').length;
                  const isSelected = effectiveSelectedAgent?.id === agent.id;
                  const isCompany = agent.type === 'company';

                  return (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() => setSelectedAgentId(agent.id)}
                      className={`w-full text-right rounded-xl border p-3 transition-all flex items-start justify-between gap-2 ${
                        isSelected
                          ? 'border-[#102A43] bg-[#102A43]/5 shadow-sm'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                      } ${!agent.is_active ? 'opacity-60' : ''}`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                            isCompany ? 'bg-indigo-100 text-indigo-700' : 'bg-sky-100 text-sky-700'
                          }`}
                        >
                          {isCompany ? <Building2 className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-extrabold text-[#102A43] truncate">{agent.name}</span>
                            {!agent.is_active && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">
                                متوقف
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {isCompany ? 'شركة توصيل خارجية' : 'موظف داخلي'}
                            {Number(agent.fee_per_trip) > 0 && (
                              <span className="mr-1.5 text-indigo-700 font-bold">
                                · {formatMoney(agent.fee_per_trip, divide100)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="text-left shrink-0">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-lg text-[10px] font-extrabold tabular-nums ${
                            activeCount > 0
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {activeCount} نشط
                        </span>
                        <div className="text-[10px] font-bold text-slate-400 mt-1 tabular-nums">
                          {list.length} إجمالي
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Selected Agent Details & Ledger */}
          <section className="lg:col-span-8 space-y-4">
            {!effectiveSelectedAgent ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center shadow-sm">
                <UserCheck className="w-10 h-10 mx-auto mb-3 text-slate-300" />
                <p className="text-sm font-bold text-slate-700">اختر عاملاً أو شركة توصيل لعرض السجل والمحاسبة</p>
              </div>
            ) : (
              <>
                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-4">
                  {/* Agent Profile Header */}
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
                    <div className="flex items-start gap-3">
                      <div
                        className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                          effectiveSelectedAgent.type === 'company'
                            ? 'bg-indigo-100 text-indigo-700'
                            : 'bg-sky-100 text-sky-700'
                        }`}
                      >
                        {effectiveSelectedAgent.type === 'company' ? (
                          <Building2 className="w-6 h-6" />
                        ) : (
                          <UserCheck className="w-6 h-6" />
                        )}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="font-display text-lg font-extrabold text-[#102A43]">
                            {effectiveSelectedAgent.name}
                          </h2>
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-lg border ${
                              effectiveSelectedAgent.type === 'company'
                                ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                : 'bg-sky-50 text-sky-800 border-sky-200'
                            }`}
                          >
                            {effectiveSelectedAgent.type === 'company' ? 'شركة توصيل خارجية' : 'موظف داخلي'}
                          </span>
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-lg ${
                              effectiveSelectedAgent.is_active
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {effectiveSelectedAgent.is_active ? 'نشط' : 'متوقف'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 mt-1 text-xs text-slate-600">
                          {effectiveSelectedAgent.phone && (
                            <span className="font-mono" dir="ltr">
                              {effectiveSelectedAgent.phone}
                            </span>
                          )}
                          <span>
                            رسوم الطلب:{' '}
                            <strong className="text-[#102A43]">
                              {Number(effectiveSelectedAgent.fee_per_trip) > 0
                                ? formatMoney(effectiveSelectedAgent.fee_per_trip, divide100)
                                : 'بدون رسوم'}
                            </strong>
                          </span>
                        </div>
                        {effectiveSelectedAgent.notes && (
                          <p className="text-[11px] text-slate-500 mt-1">{effectiveSelectedAgent.notes}</p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditAgentModal(effectiveSelectedAgent)}
                        className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold flex items-center gap-1"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>تعديل</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `toggle:${effectiveSelectedAgent.id}`}
                        onClick={() => handleToggleAgentActive(effectiveSelectedAgent)}
                        className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold"
                      >
                        {effectiveSelectedAgent.is_active ? 'إيقاف' : 'تفعيل'}
                      </button>
                      {isManager && (
                        <button
                          type="button"
                          onClick={() => setDeleteAgentTarget(effectiveSelectedAgent)}
                          className="h-8 px-2.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>حذف</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Stats Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                      <div className="text-[11px] font-bold text-slate-500">فواتير</div>
                      <div className="mt-1 text-lg font-extrabold text-[#102A43] tabular-nums">
                        {selectedAgentStats.count}
                      </div>
                    </div>
                    <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3">
                      <div className="text-[11px] font-bold text-emerald-700">مكتملة</div>
                      <div className="mt-1 text-lg font-extrabold text-emerald-900 tabular-nums">
                        {selectedAgentStats.completed}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                      <div className="text-[11px] font-bold text-slate-500">إجمالي المبالغ</div>
                      <div className="mt-1 text-sm font-extrabold text-[#102A43] tabular-nums">
                        {formatMoney(selectedAgentStats.totalAmount, divide100)}
                      </div>
                    </div>
                    <div className="rounded-xl bg-indigo-50/70 border border-indigo-200 p-3">
                      <div className="text-[11px] font-bold text-indigo-700">رسوم التوصيل</div>
                      <div className="mt-1 text-sm font-extrabold text-indigo-950 tabular-nums">
                        {formatMoney(selectedAgentStats.totalFees, divide100)}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#102A43] text-white p-3 col-span-2 sm:col-span-1">
                      <div className="text-[11px] font-bold text-slate-300">الصافي المطلوب</div>
                      <div className="mt-1 text-sm font-extrabold tabular-nums">
                        {formatMoney(selectedAgentStats.netPayable, divide100)}
                      </div>
                    </div>
                  </div>

                  {/* Settlement Action Bar */}
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      disabled={busyKey === `print:${effectiveSelectedAgent.id}`}
                      onClick={() => handlePrintStatement(effectiveSelectedAgent)}
                      className="h-9 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[#102A43] text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Printer className="w-4 h-4" />
                      <span>طباعة كشف</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSettlementAgent(effectiveSelectedAgent)}
                      className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Wallet className="w-4 h-4" />
                      <span>محاسبة {effectiveSelectedAgent.name}</span>
                    </button>
                  </div>
                </div>

                {/* Assigned Invoices Table */}
                <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                    <h3 className="text-sm font-extrabold text-[#102A43]">
                      فواتير {effectiveSelectedAgent.name}{' '}
                      <span className="text-xs font-bold text-slate-500">
                        ({dayScope === 'today' ? 'اليوم' : 'كل الأيام'})
                      </span>
                    </h3>
                    <span className="text-xs font-bold text-slate-500 tabular-nums">
                      {selectedAgentInvoices.length} فاتورة
                    </span>
                  </div>

                  {selectedAgentInvoices.length === 0 ? (
                    <div className="py-10 text-center text-xs font-bold text-slate-400">
                      لا توجد فواتير مسندة ضمن الفترة المحددة
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-slate-50 text-slate-600 border-b border-slate-200 text-right">
                            <th className="py-2.5 px-3 font-extrabold">الفاتورة</th>
                            <th className="py-2.5 px-3 font-extrabold">العميل</th>
                            <th className="py-2.5 px-3 font-extrabold">الحالة</th>
                            <th className="py-2.5 px-3 font-extrabold">المبلغ</th>
                            <th className="py-2.5 px-3 font-extrabold">الرسوم</th>
                            <th className="py-2.5 px-3 font-extrabold">إجراء</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {selectedAgentInvoices.map((inv) => {
                            const status = getDeliveryStatus(inv);
                            const meta = STATUS_META[status];
                            const fee = getAssignedFee(inv);
                            return (
                              <tr key={inv.id} className="hover:bg-slate-50/70">
                                <td className="py-2.5 px-3 font-bold text-[#102A43] tabular-nums whitespace-nowrap">
                                  #{invoiceLabelNo(inv)}
                                  <div className="text-[10px] font-normal text-slate-400">
                                    {inv.date !== today ? `${inv.date} ` : ''}
                                    {inv.time || formatTimeShort(inv.created_at)}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3">
                                  <div className="font-bold text-slate-800">{inv.customer_name || 'عميل توصيل'}</div>
                                  {inv.customer_address && (
                                    <div className="text-[10px] text-slate-500 max-w-[200px] truncate">
                                      {inv.customer_address}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10px] font-bold ${meta.badge}`}
                                  >
                                    {meta.label}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 font-extrabold text-[#102A43] tabular-nums whitespace-nowrap">
                                  {formatMoney(inv.total, divide100)}
                                </td>
                                <td className="py-2.5 px-3 font-bold text-indigo-700 tabular-nums whitespace-nowrap">
                                  {fee > 0 ? formatMoney(fee, divide100) : '—'}
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <div className="flex items-center gap-1">
                                    {status !== 'delivered' && (
                                      <button
                                        type="button"
                                        onClick={() => handleStatusChange(inv, 'delivered')}
                                        className="h-7 px-2 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold"
                                      >
                                        توصيل
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => setTrackingInvoice(inv)}
                                      className="h-7 px-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[10px] font-bold"
                                    >
                                      تتبع
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="bg-[#102A43]/5 border-t-2 border-slate-200 font-extrabold text-[#102A43]">
                            <td colSpan={3} className="py-2.5 px-3">
                              المجموع ({selectedAgentStats.count} فاتورة)
                            </td>
                            <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                              {formatMoney(selectedAgentStats.totalAmount, divide100)}
                            </td>
                            <td className="py-2.5 px-3 text-indigo-800 tabular-nums whitespace-nowrap">
                              {formatMoney(selectedAgentStats.totalFees, divide100)}
                            </td>
                            <td className="py-2.5 px-3 text-[11px] text-emerald-800 whitespace-nowrap">
                              الصافي: {formatMoney(selectedAgentStats.netPayable, divide100)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: MANAGER COMPREHENSIVE REPORT */}
      {tab === 'report' && isManager && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
              <div className="text-xs font-bold text-slate-500">إجمالي طلبات التوصيل</div>
              <div className="mt-1.5 text-2xl font-extrabold text-[#102A43] tabular-nums">{kpis.total}</div>
            </div>
            <div className="bg-white border border-emerald-200 rounded-2xl p-4 shadow-sm">
              <div className="text-xs font-bold text-emerald-700">طلبات مكتملة</div>
              <div className="mt-1.5 text-2xl font-extrabold text-emerald-800 tabular-nums">
                {kpis.delivered}
                <span className="text-xs font-bold text-emerald-600 mr-1.5">
                  ({kpis.total > 0 ? Math.round((kpis.delivered / kpis.total) * 100) : 0}%)
                </span>
              </div>
            </div>
            <div className="bg-white border border-amber-200 rounded-2xl p-4 shadow-sm">
              <div className="text-xs font-bold text-amber-700">قيد التنفيذ والانتظار</div>
              <div className="mt-1.5 text-2xl font-extrabold text-amber-800 tabular-nums">
                {kpis.pending + kpis.active}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
              <div className="text-xs font-bold text-slate-500">إجمالي الإيرادات</div>
              <div className="mt-1.5 text-xl font-extrabold text-[#102A43] tabular-nums">
                {formatMoney(kpis.revenue, divide100)}
              </div>
            </div>
            <div className="bg-white border border-indigo-200 rounded-2xl p-4 shadow-sm col-span-2 lg:col-span-1">
              <div className="text-xs font-bold text-indigo-700">إجمالي رسوم الشركات</div>
              <div className="mt-1.5 text-xl font-extrabold text-indigo-950 tabular-nums">
                {formatMoney(kpis.fees, divide100)}
              </div>
            </div>
          </div>

          {/* Performance Table */}
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-[#102A43]">أداء العمال وشركات التوصيل</h2>
              <span className="text-xs font-bold text-slate-500">
                {dayScope === 'today' ? `اليوم: ${today}` : 'كامل السجل'}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-b border-slate-200 text-right">
                    <th className="py-2.5 px-3 font-extrabold">الاسم</th>
                    <th className="py-2.5 px-3 font-extrabold">النوع</th>
                    <th className="py-2.5 px-3 font-extrabold">الطلبات</th>
                    <th className="py-2.5 px-3 font-extrabold">الإنجاز</th>
                    <th className="py-2.5 px-3 font-extrabold">الإيرادات</th>
                    <th className="py-2.5 px-3 font-extrabold">الرسوم</th>
                    <th className="py-2.5 px-3 font-extrabold">الصافي</th>
                    <th className="py-2.5 px-3 font-extrabold">الملاحظات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reportRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400 font-bold">
                        لا توجد بيانات عمال أو شركات لعرضها
                      </td>
                    </tr>
                  ) : (
                    reportRows.map((row) => (
                      <tr key={row.agent.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-extrabold text-[#102A43]">{row.agent.name}</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-lg text-[10px] font-bold border ${
                              row.agent.type === 'company'
                                ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                : 'bg-sky-50 text-sky-800 border-sky-200'
                            }`}
                          >
                            {row.agent.type === 'company' ? 'شركة خارجية' : 'موظف داخلي'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-bold tabular-nums">{row.count}</td>
                        <td className="py-2.5 px-3 min-w-[140px]">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-emerald-700 tabular-nums w-16">
                              {row.delivered} ({row.pct}%)
                            </span>
                            <div className="flex-1 h-2 rounded-full bg-slate-200 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-emerald-500"
                                style={{ width: `${row.pct}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-bold tabular-nums whitespace-nowrap">
                          {formatMoney(row.totalAmount, divide100)}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-indigo-700 tabular-nums whitespace-nowrap">
                          {row.totalFees > 0 ? formatMoney(row.totalFees, divide100) : '—'}
                        </td>
                        <td className="py-2.5 px-3 font-extrabold text-emerald-800 tabular-nums whitespace-nowrap">
                          {formatMoney(row.netPayable, divide100)}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-slate-600 tabular-nums">{row.feedbackCount}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                {reportRows.length > 0 && (
                  <tfoot>
                    <tr className="bg-[#102A43]/5 border-t-2 border-slate-200 font-extrabold text-[#102A43]">
                      <td colSpan={2} className="py-2.5 px-3">
                        الإجمالي المسند
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">
                        {reportRows.reduce((s, r) => s + r.count, 0)}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums text-emerald-800">
                        {reportRows.reduce((s, r) => s + r.delivered, 0)} مكتمل
                      </td>
                      <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                        {formatMoney(
                          reportRows.reduce((s, r) => s + r.totalAmount, 0),
                          divide100
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-indigo-800 tabular-nums whitespace-nowrap">
                        {formatMoney(
                          reportRows.reduce((s, r) => s + r.totalFees, 0),
                          divide100
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-emerald-800 tabular-nums whitespace-nowrap">
                        {formatMoney(
                          reportRows.reduce((s, r) => s + r.netPayable, 0),
                          divide100
                        )}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">
                        {reportRows.reduce((s, r) => s + r.feedbackCount, 0)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </section>

          {/* Notes & Feedback Feed */}
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200">
              <h2 className="text-sm font-extrabold text-[#102A43]">ملاحظات الطلبات وآراء العملاء</h2>
            </div>
            <div className="p-4 space-y-2.5">
              {feedbackFeed.length === 0 ? (
                <p className="text-xs font-bold text-slate-400 text-center py-6">
                  لا توجد ملاحظات مسجلة ضمن الفترة المحددة
                </p>
              ) : (
                feedbackFeed.map((inv) => (
                  <div key={inv.id} className="rounded-xl border border-slate-200 p-3 bg-slate-50/50 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-[#102A43] tabular-nums">#{invoiceLabelNo(inv)}</span>
                        <span className="font-bold text-slate-700">{inv.customer_name || 'عميل توصيل'}</span>
                        {inv.delivery_info?.agent_name && (
                          <span className="text-[11px] font-bold text-sky-700">
                            · {inv.delivery_info.agent_name}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {inv.date} · {inv.time}
                      </span>
                    </div>
                    {inv.notes && (
                      <p className="text-xs text-slate-700">
                        <span className="font-bold text-slate-500 ml-1">ملاحظة الطلب:</span>
                        {inv.notes}
                      </p>
                    )}
                    {inv.delivery_info?.customer_feedback && (
                      <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                        <span className="font-bold ml-1">ملاحظة العميل:</span>
                        {inv.delivery_info.customer_feedback}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* MODAL 1: ASSIGN AGENT / COMPANY */}
      {assignInvoice && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-lg shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#102A43] text-white flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold">
                  إسناد الفاتورة #{invoiceLabelNo(assignInvoice)}
                </h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  {assignInvoice.customer_name || 'عميل توصيل'} · {formatMoney(assignInvoice.total, divide100)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignInvoice(null)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {activeAgents.length === 0 ? (
                <div className="py-8 text-center space-y-3">
                  <p className="text-xs font-bold text-slate-600">
                    لا يوجد موظفون أو شركات توصيل نشطة حالياً
                  </p>
                  <button
                    type="button"
                    onClick={openAddAgentModal}
                    className="h-9 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة موظف / عامل / شركة الآن</span>
                  </button>
                </div>
              ) : (
                <>
                  <div className="space-y-3 max-h-72 overflow-y-auto pl-1">
                    {(['employee', 'company'] as DeliveryAgentType[]).map((groupType) => {
                      const group = activeAgents.filter((a) => a.type === groupType);
                      if (group.length === 0) return null;
                      return (
                        <div key={groupType} className="space-y-1.5">
                          <div className="text-[11px] font-extrabold text-slate-500">
                            {groupType === 'employee' ? 'موظفون داخليون' : 'شركات توصيل خارجية'}
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {group.map((agent) => {
                              const selected = assignSelectedAgentId === agent.id;
                              return (
                                <button
                                  key={agent.id}
                                  type="button"
                                  onClick={() => handleSelectAssignAgent(agent.id)}
                                  className={`text-right rounded-xl border p-3 transition-all flex items-center gap-2.5 ${
                                    selected
                                      ? 'border-sky-600 bg-sky-50 ring-1 ring-sky-600'
                                      : 'border-slate-200 hover:border-slate-300 bg-white'
                                  }`}
                                >
                                  <span
                                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                                      groupType === 'company'
                                        ? 'bg-indigo-100 text-indigo-700'
                                        : 'bg-sky-100 text-sky-700'
                                    }`}
                                  >
                                    {groupType === 'company' ? (
                                      <Building2 className="w-4 h-4" />
                                    ) : (
                                      <UserCheck className="w-4 h-4" />
                                    )}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="text-xs font-extrabold text-[#102A43] truncate">
                                      {agent.name}
                                    </div>
                                    <div className="text-[10px] font-bold text-slate-500">
                                      {Number(agent.fee_per_trip) > 0
                                        ? `رسوم: ${formatMoney(agent.fee_per_trip, divide100)}`
                                        : 'بدون رسوم طلب'}
                                    </div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      رسوم التوصيل لهذه الفاتورة (ل.س) — لشركات التوصيل أو الاتفاق الخاص
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="100"
                      value={assignFeeInput}
                      onChange={(e) => setAssignFeeInput(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 focus:border-sky-500 focus:outline-none text-sm font-bold tabular-nums"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={openAddAgentModal}
                className="h-9 px-3 rounded-xl border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-800 text-xs font-bold flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة موظف / شركة</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAssignInvoice(null)}
                  className="h-9 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold"
                >
                  إلغاء
                </button>
                {activeAgents.length > 0 && (
                  <button
                    type="button"
                    disabled={busyKey === `assign:${assignInvoice.id}`}
                    onClick={submitAssign}
                    className="h-9 px-5 rounded-xl bg-[#102A43] hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-50"
                  >
                    تأكيد الإسناد
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: ADD / EDIT AGENT OR COMPANY */}
      {agentModalOpen && (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#102A43] text-white flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                {editingAgent ? 'تعديل بيانات العامل / الشركة' : 'إضافة عامل توصيل أو شركة خارجية'}
              </h3>
              <button
                type="button"
                onClick={() => setAgentModalOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">النوع</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setAgentForm((prev) => ({
                        ...prev,
                        type: 'employee',
                        fee_per_trip: editingAgent ? prev.fee_per_trip : '0',
                      }))
                    }
                    className={`h-10 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                      agentForm.type === 'employee'
                        ? 'border-sky-600 bg-sky-50 text-sky-900'
                        : 'border-slate-300 bg-white text-slate-600'
                    }`}
                  >
                    <UserCheck className="w-4 h-4" />
                    <span>موظف داخلي</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAgentForm((prev) => ({ ...prev, type: 'company' }))}
                    className={`h-10 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                      agentForm.type === 'company'
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-900'
                        : 'border-slate-300 bg-white text-slate-600'
                    }`}
                  >
                    <Building2 className="w-4 h-4" />
                    <span>شركة توصيل خارجية</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">الاسم *</label>
                <input
                  type="text"
                  value={agentForm.name}
                  onChange={(e) => setAgentForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder={agentForm.type === 'company' ? 'مثال: شركة التوصيل السريع' : 'مثال: أحمد علي'}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 focus:border-sky-500 focus:outline-none text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">رقم الهاتف</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={agentForm.phone}
                    onChange={(e) => setAgentForm((prev) => ({ ...prev, phone: e.target.value }))}
                    placeholder="09xxxxxxxx"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 focus:border-sky-500 focus:outline-none text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">رسوم الطلب (ل.س)</label>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={agentForm.fee_per_trip}
                    onChange={(e) => setAgentForm((prev) => ({ ...prev, fee_per_trip: e.target.value }))}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 focus:border-sky-500 focus:outline-none text-xs font-bold tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">ملاحظات</label>
                <textarea
                  rows={2}
                  value={agentForm.notes}
                  onChange={(e) => setAgentForm((prev) => ({ ...prev, notes: e.target.value }))}
                  placeholder="تفاصيل إضافية عن الاتفاق أو الدوام..."
                  className="w-full p-3 rounded-xl border border-slate-300 focus:border-sky-500 focus:outline-none text-xs"
                />
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setAgentModalOpen(false)}
                className="h-9 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busyKey === 'agent-save'}
                onClick={submitAgentForm}
                className="h-9 px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold disabled:opacity-50"
              >
                {editingAgent ? 'حفظ التعديلات' : 'إضافة'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: CUSTOMER FEEDBACK */}
      {feedbackInvoice && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#102A43] text-white flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                ملاحظة العميل — فاتورة #{invoiceLabelNo(feedbackInvoice)}
              </h3>
              <button
                type="button"
                onClick={() => setFeedbackInvoice(null)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <p className="text-xs text-slate-600">
                العميل: <strong className="text-[#102A43]">{feedbackInvoice.customer_name || 'عميل توصيل'}</strong>
              </p>
              <textarea
                rows={4}
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
                placeholder="اكتب ملاحظة العميل أو تقييمه لخدمة التوصيل..."
                className="w-full p-3 rounded-xl border border-slate-300 focus:border-sky-500 focus:outline-none text-xs"
              />
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setFeedbackInvoice(null)}
                className="h-9 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busyKey === `feedback:${feedbackInvoice.id}`}
                onClick={submitFeedback}
                className="h-9 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
              >
                حفظ الملاحظة
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: TRACKING PREVIEW (NO window.open) */}
      {trackingInvoice && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#102A43] text-white flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold">
                  متابعة الطلب #{invoiceLabelNo(trackingInvoice)}
                </h3>
                <p className="text-[11px] text-slate-300">
                  {trackingInvoice.customer_name || 'عميل توصيل'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTrackingInvoice(null)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* 4-Step Progress */}
              {(() => {
                const currentStep = STATUS_META[getDeliveryStatus(trackingInvoice)].step;
                const steps = [
                  { step: 1, label: 'تم استلام الطلب' },
                  { step: 2, label: 'تم الإسناد للسائق' },
                  { step: 3, label: 'الطلب في الطريق' },
                  { step: 4, label: 'تم التوصيل بنجاح' },
                ];
                return (
                  <div className="space-y-2.5">
                    {steps.map((s) => {
                      const done = currentStep >= s.step;
                      return (
                        <div key={s.step} className="flex items-center gap-3">
                          <span
                            className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-extrabold shrink-0 ${
                              done ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-500'
                            }`}
                          >
                            {done ? '✓' : s.step}
                          </span>
                          <span className={`text-xs font-bold ${done ? 'text-[#102A43]' : 'text-slate-400'}`}>
                            {s.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {trackingInvoice.delivery_info?.agent_name && (
                <div className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-xs text-sky-900">
                  السائق / الشركة:{' '}
                  <strong>{trackingInvoice.delivery_info.agent_name}</strong>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 p-3 space-y-1.5 max-h-40 overflow-y-auto">
                <div className="text-[11px] font-extrabold text-slate-500">الأصناف</div>
                {(trackingInvoice.items || []).map((line) => (
                  <div key={line.id} className="flex items-center justify-between text-xs">
                    <span className="text-slate-700">
                      {line.qty}× {line.name}
                    </span>
                    <span className="font-bold text-[#102A43] tabular-nums">
                      {formatMoney(line.total, divide100)}
                    </span>
                  </div>
                ))}
                <div className="pt-1.5 mt-1.5 border-t border-slate-100 flex items-center justify-between text-xs font-extrabold text-[#102A43]">
                  <span>الإجمالي</span>
                  <span className="tabular-nums">{formatMoney(trackingInvoice.total, divide100)}</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-slate-600">رابط المتابعة المرجعي</label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    dir="ltr"
                    value={buildTrackingLink(trackingInvoice)}
                    className="flex-1 h-9 px-2.5 rounded-lg border border-slate-300 bg-slate-50 text-[11px] font-mono text-slate-700"
                  />
                  <button
                    type="button"
                    onClick={() => copyTrackingLink(trackingInvoice)}
                    className="h-9 px-3 rounded-lg bg-[#102A43] hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1 shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>نسخ</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: AGENT SETTLEMENT BREAKDOWN */}
      {settlementAgent && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#102A43] text-white flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold">محاسبة {settlementAgent.name}</h3>
                <p className="text-[11px] text-slate-300">
                  {settlementAgent.type === 'company' ? 'شركة توصيل خارجية' : 'موظف داخلي'} ·{' '}
                  {dayScope === 'today' ? `اليوم (${today})` : 'كامل السجل'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettlementAgent(null)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 font-bold">عدد الفواتير</span>
                  <span className="font-extrabold text-[#102A43] tabular-nums">
                    {settlementStats.count} ({settlementStats.delivered} مكتملة)
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 font-bold">إجمالي المبالغ المحصّلة</span>
                  <span className="font-extrabold text-[#102A43] tabular-nums">
                    {formatMoney(settlementStats.total, divide100)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 font-bold">رسوم التوصيل المخصومة</span>
                  {settlementStats.fees > 0 ? (
                    <span className="font-extrabold text-indigo-700 tabular-nums">
                      - {formatMoney(settlementStats.fees, divide100)}
                    </span>
                  ) : (
                    <span className="text-[11px] font-bold text-slate-500">
                      {settlementAgent.type === 'employee'
                        ? 'موظف داخلي — لا رسوم توصيل'
                        : 'بدون رسوم مخصومة'}
                    </span>
                  )}
                </div>
                <div className="pt-2.5 border-t border-slate-300 flex items-center justify-between text-sm">
                  <span className="font-extrabold text-[#102A43]">الصافي المطلوب تسليمه</span>
                  <span className="font-extrabold text-emerald-700 tabular-nums">
                    {formatMoney(settlementStats.net, divide100)}
                  </span>
                </div>
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSettlementAgent(null)}
                className="h-9 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold"
              >
                إغلاق
              </button>
              <button
                type="button"
                disabled={busyKey === `print:${settlementAgent.id}`}
                onClick={() => handlePrintStatement(settlementAgent)}
                className="h-9 px-4 rounded-xl bg-[#102A43] hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة كشف التسوية</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 6: DELETE AGENT CONFIRM */}
      {deleteAgentTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-sm shadow-2xl overflow-hidden">
            <div className="p-5 space-y-2.5">
              <h3 className="font-display text-base font-extrabold text-[#102A43]">تأكيد الحذف</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                هل أنت متأكد من حذف{' '}
                <strong className="text-[#102A43]">{deleteAgentTarget.name}</strong>؟
                ستبقى الفواتير السابقة محفوظة كما هي.
              </p>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteAgentTarget(null)}
                className="h-9 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold"
              >
                تراجع
              </button>
              <button
                type="button"
                disabled={busyKey === `delete:${deleteAgentTarget.id}`}
                onClick={confirmDeleteAgent}
                className="h-9 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50"
              >
                تأكيد الحذف
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
