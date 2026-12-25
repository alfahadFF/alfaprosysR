export type UserRole = 'cashier' | 'manager';
export type TimedCashierKey = 'cash1' | 'cash2' | 'cash3';
export type OrderType = 'takeaway' | 'dinein' | 'delivery' | 'contract' | 'online';
export type PaymentStatus = 'paid' | 'unpaid' | 'free';
export type InvoiceStatus = 'open' | 'pending' | 'printed' | 'modified' | 'cancelled';
export type PayMethod = 'cash' | 'card' | 'transfer' | 'deferred' | 'partial';

export interface InvoiceModification {
  type: 'add' | 'decrease' | 'remove' | 'replace' | 'item_note' | 'order_note' | 'price' | 'tag';
  detail: string;
  time: string;
  tag?: string;
}

export interface InvoiceEditLog {
  text: string;
  time: string;
}

export type DeliveryStatus = 'pending' | 'assigned' | 'on_the_way' | 'delivered';
export type DeliveryAgentType = 'employee' | 'company';

export interface DeliveryAgent {
  id: string;
  name: string;
  type: DeliveryAgentType;
  phone: string;
  fee_per_trip: number;
  notes: string;
  is_active: boolean;
  created_at?: string;
}

export interface DeliveryInfo {
  agent_id?: string | null;
  agent_name?: string;
  agent_type?: DeliveryAgentType;
  status: DeliveryStatus;
  fee?: number;
  assigned_at?: string;
  delivered_at?: string;
  customer_feedback?: string;
}

export interface ShiftCloseResult {
  at: string;
  counted: number;
  expected: number;
  diff: number;
  cashSales: number;
  partialPaid: number;
  exps: number;
  base: number;
}

export interface CashierSession {
  shift_open: boolean;
  cashbox_open: boolean;
  shift_opened_at: string;
  cashbox_opened_at: string;
  cashier_name: string;
  cashier_key: string;
  shift_kind: string;
  shift_key: string;
  opening_cash: number;
  last_close?: ShiftCloseResult | null;
}

export interface ShiftHistoryEntry {
  id: string;
  date: string;
  cashier: string;
  cashier_key: string;
  shift_key: string;
  shift_kind: string;
  opened_at: string;
  closed_at: string;
  opening_cash: number;
  sales_total: number;
  invoices_count: number;
  cancelled_count: number;
  by_payment: {
    cash: number;
    deferred: number;
    partial: number;
    _unpaid_total?: number;
  };
  by_type: {
    table: number;
    takeaway: number;
    delivery: number;
    online: number;
  };
  expenditures: number;
  expected_cash: number;
  closing_cash: number;
  difference: number;
  notes: string;
  closed_by: string;
  created_at?: string;
}

export interface ExpenditureRecord {
  id: string;
  date: string;
  category: string;
  amount: number;
  note: string;
  shift_key?: string | null;
  cashier_key?: string | null;
  created_at: string;
}

export type CustomerType = 'regular' | 'vip' | 'delivery';

export interface CustomerPaymentEntry {
  id: string;
  date: string;
  amount: number;
  invoice_total?: number;
  invoice_id?: string;
  note?: string;
  type?: 'payment' | 'previous_debt' | 'deferred' | 'partial' | 'cancel_refund';
}

export interface CustomerRecord {
  id: string;
  name: string;
  phone: string;
  whatsapp: string;
  address: string;
  type: CustomerType;
  notes: string;
  credit_balance: number;
  next_due_date: string;
  source: string;
  loyalty_points: number;
  payments: CustomerPaymentEntry[];
  created_at?: string;
}

export interface LoyaltyReward {
  id: string;
  title: string;
  cost: number;
  kind: 'item' | 'coupon';
  value: string | number;
}

export interface LoyaltySettings {
  pointsPer1000: number;
  rewards: LoyaltyReward[];
}

export interface LoyaltyLedgerEntry {
  id: string;
  customer_id: string;
  type: 'manual_add' | 'manual_sub' | 'redeem';
  pts: number;
  note: string;
  at: string;
}

export interface Category {
  id: string;
  name: string;
  icon: string;
  sort_order: number;
  is_active: boolean;
}

export interface MenuItem {
  id: string;
  category_id: string;
  category_name: string;
  name: string;
  base_name?: string;
  family?: string;
  option_name?: string;
  variant?: string;
  variant_clean?: string;
  price: number;
  cost_mode?: 'auto' | 'manual';
  cost_manual?: number;
  image_url?: string | null;
  barcode?: string | null;
  is_available: boolean;
  item_order?: number;
  sort_order?: number;
  unit?: string;
  track_weight?: boolean;
}

export interface RecipeLine {
  item_id: string;
  qty: number;
}

export interface InventoryLogEntry {
  id: string;
  material_id?: string;
  date: string;
  type: 'in' | 'out' | 'adjust' | 'stocktake' | 'transfer' | 'prep' | 'waste';
  qty: number;
  note?: string;
  auto?: boolean;
  created_at?: string;
}

export interface InventoryMaterial {
  id: string;
  name: string;
  category: string;
  unit: string;
  qty: number;
  min_qty: number;
  cost_per_unit: number;
  loaves_per_bundle?: number | null;
  trackable?: boolean;
  recipe?: RecipeLine[];
  log?: InventoryLogEntry[];
  updated_at?: string;
}

export interface InvoiceLine {
  id: string;
  item_id?: string;
  name: string;
  qty: number;
  price: number;
  original_price?: number;
  price_override?: boolean;
  override_reason?: string;
  total: number;
  note?: string;
  is_service?: boolean;
  is_free?: boolean;
  is_free_addon?: boolean;
  added_now?: boolean;
  offer_disc?: boolean;
  base_price?: number;
  extra_units?: number;
  extra_unit?: string;
  extra_unit_price?: number;
  weight_grams?: number;
  category_name?: string;
  family?: string;
  cancel_disposition?: 'prepared' | 'returnable';
}

export interface PaymentHistoryEntry {
  id: string;
  status: 'paid' | 'refund';
  amount: number;
  method?: PayMethod;
  cashier: string;
  cashier_key: string;
  shift_key: string;
  at: string;
}

export interface InvoiceRecord {
  id: string;
  no: number;
  print_no?: number;
  date: string;
  time: string;
  created_at: string;
  type: OrderType;
  status: InvoiceStatus;
  payment_status: PaymentStatus;
  pay_type: PayMethod;
  invoice_tag?: '' | 'مجاني' | 'ضيافة';
  subtotal: number;
  discount: number;
  courtesy_discount?: number;
  service_delivery?: number;
  service_table?: number;
  service_hall?: number;
  total: number;
  paid_amount: number;
  table_no?: string | null;
  customer_id?: string | null;
  customer_name?: string;
  customer_phone?: string;
  customer_address?: string;
  notes?: string;
  cashier: string;
  cashier_key: TimedCashierKey | 'manager';
  shift_kind: TimedCashierKey | 'manager';
  shift_key: string;
  draw_code?: string;
  kitchen_status?: 'pending' | 'preparing' | 'ready' | 'served';
  is_online?: boolean;
  stock_applied?: boolean;
  items: InvoiceLine[];
  payment_history: PaymentHistoryEntry[];
  modifications?: InvoiceModification[];
  edit_logs?: InvoiceEditLog[];
  pending_reason?: string;
  cancel_reason?: string;
  cancel_items?: Record<string, string>;
  cancelled_at?: string;
  modified_at?: string;
  last_kitchen_print?: string;
  printed_at?: string;
  print_count?: number;
  delivery_info?: DeliveryInfo;
}

export interface DiningTable {
  id: string;
  name: string;
  zone: string;
  seats: number;
  status: 'available' | 'occupied' | 'reserved';
  current_invoice_id?: string | null;
  updated_at?: string;
}

export interface PrinterConfig {
  id: string;
  name: string;
  type: 'os' | 'network' | 'qz';
  target: string; // OS printer name, IP:port (e.g., 192.168.1.50:9100), or QZ printer name
  paperWidth: '80mm' | '58mm' | 'A4';
  copies: number;
  autoCut: boolean;
  openDrawer: boolean;
  enabled: boolean;
  notes?: string;
}

export interface PrinterRoleAssignments {
  cashier: string | null;
  kitchen: string | null;
  reports: string | null;
}

export interface PrintSettings {
  printers: PrinterConfig[];
  roles: PrinterRoleAssignments;
  autoAfterSale: boolean;
  kitchenCopy: boolean;
  restaurantName: string;
  descriptionLine: string;
  addressLine: string;
  phone: string;
  footerTitle?: string;
  thankYou: string;
  widthMm?: number;
  minHeightMm?: number;
  fonts?: Partial<{
    title: number;
    sub: number;
    address: number;
    noLabel: number;
    no: number;
    date: number;
    cust: number;
    th: number;
    td: number;
    name: number;
    note: number;
    itemNote: number;
    sum: number;
    sumVal: number;
    footerTitle: number;
    thanks: number;
  }>;
  cols?: Partial<{
    name: number;
    qty: number;
    price: number;
    total: number;
    note: number;
  }>;
  showOrderNo: boolean;
  showDate: boolean;
  showCustomer: boolean;
  showNotes: boolean;
  showDrawCode: boolean;
  feedLines: number;
  currencyDivide100: boolean;
}

export interface PrintableDocumentSection {
  heading?: string;
  columns?: string[];
  rows?: string[][];
  lines?: string[];
}

export interface PrintableDocumentPayload {
  role?: 'reports' | 'document' | 'zreport';
  title: string;
  subtitle?: string;
  meta?: Array<{ label: string; value: string }>;
  sections: PrintableDocumentSection[];
  totals?: Array<{ label: string; value: string; highlight?: boolean }>;
  footer?: string;
  paperWidth?: '80mm' | '58mm' | 'A4';
  printerId?: string | null;
  copies?: number;
}

export interface PrintJobRecord {
  id: string;
  role: 'cashier' | 'kitchen' | 'kitchen_mod' | 'delivery_statement' | 'zreport' | 'customer_statement' | 'reports' | 'document' | 'test';
  printer_id: string | null;
  printer_name: string;
  printer_type: 'os' | 'network' | 'qz' | 'preview';
  target: string;
  paper_width: '80mm' | '58mm' | 'A4';
  status: 'sent' | 'queued' | 'preview_only' | 'failed';
  invoice_no?: number | null;
  title: string;
  receipt_text: string;
  receipt_html: string;
  receipt_model_json?: string;
  error?: string;
  created_at: string;
}

export const TIMED_CASHIERS: Record<TimedCashierKey, { key: TimedCashierKey; label: string; from: string; to: string }> = {
  cash1: { key: 'cash1', label: 'كاش 1', from: '05:00', to: '11:00' },
  cash2: { key: 'cash2', label: 'كاش 2', from: '11:00', to: '18:00' },
  cash3: { key: 'cash3', label: 'كاش 3', from: '18:00', to: '05:00' },
};

export function businessDay(value?: Date | string | number): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return value.trim();
  }
  const d = value instanceof Date ? new Date(value.getTime()) : value ? new Date(value) : new Date();
  if (Number.isNaN(d.getTime())) return businessDay(new Date());
  // Business day starts at 05:00 AM local time
  d.setHours(d.getHours() - 5);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function timedCashier(value?: Date | string | number): {
  key: TimedCashierKey;
  label: string;
  from: string;
  to: string;
  date: string;
  shift_key: string;
} {
  const d = value instanceof Date ? dOrNow(value) : value ? dOrNow(new Date(value)) : new Date();
  const mins = d.getHours() * 60 + d.getMinutes();
  const key: TimedCashierKey =
    mins >= 5 * 60 && mins < 11 * 60
      ? 'cash1'
      : mins >= 11 * 60 && mins < 18 * 60
        ? 'cash2'
        : 'cash3';
  const date = businessDay(d);
  return { ...TIMED_CASHIERS[key], date, shift_key: `${key}:${date}` };
}

function dOrNow(d: Date): Date {
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

export function formatNum(n: number | string | null | undefined, divide100 = false): string {
  const raw = Number(n ?? 0);
  if (!Number.isFinite(raw)) return '0';
  if (divide100) {
    return (raw / 100).toLocaleString('en-US', {
      minimumFractionDigits: raw % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    });
  }
  return Math.round(raw).toLocaleString('en-US');
}

export function formatMoney(n: number | string | null | undefined, divide100 = false): string {
  return `${formatNum(n, divide100)} ل.س`;
}

export function newDrawCode(): string {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    const arr = new Uint32Array(1);
    globalThis.crypto.getRandomValues(arr);
    return String(arr[0] % 100000000).padStart(8, '0');
  }
  return String(Math.floor(Math.random() * 100000000)).padStart(8, '0');
}

export function orderTypeLabel(t: OrderType): string {
  switch (t) {
    case 'dinein':
      return 'طاولة';
    case 'delivery':
      return 'توصيل';
    case 'contract':
      return 'عقود';
    case 'online':
      return 'أونلاين';
    default:
      return 'سفري';
  }
}

export function invoiceIsFree(inv: Pick<InvoiceRecord, 'invoice_tag'>): boolean {
  const tag = String(inv.invoice_tag || '').trim();
  return tag === 'مجاني' || tag === 'ضيافة';
}

export function invoiceAccounting(inv: InvoiceRecord) {
  const free = invoiceIsFree(inv);
  const cancelled = inv.status === 'cancelled';
  const total = free ? 0 : Math.max(0, Number(inv.total) || 0);
  const paidFromHistory = (inv.payment_history || []).reduce(
    (sum, p) => (p.status === 'paid' ? sum + Math.max(0, Number(p.amount) || 0) : sum - Math.max(0, Number(p.amount) || 0)),
    0
  );
  const paidAmount = cancelled || free ? 0 : Math.min(total, Math.max(0, paidFromHistory || Number(inv.paid_amount) || 0));
  return {
    total,
    free,
    cancelled,
    paidAmount,
    unpaidAmount: cancelled || free ? 0 : Math.max(0, total - paidAmount),
    status: free ? ('free' as PaymentStatus) : inv.payment_status,
  };
}

export function isWarehouseMaterial(m: Pick<InventoryMaterial, 'id' | 'category'>): boolean {
  return /^مستودع\s*-/.test(String(m.category || '').trim()) || String(m.id || '').startsWith('wh_');
}

export function isUsableRestaurantMaterial(m: InventoryMaterial): boolean {
  return !isWarehouseMaterial(m) && m.trackable !== false;
}

export function isWeightItem(item: MenuItem): boolean {
  if (item.track_weight) return true;
  const text = [item.name, item.base_name, item.unit, item.variant].filter(Boolean).join(' ');
  return /(كيلو|كغ|kg)/i.test(text) && /(شاورما|سمك|مايونيز|مخلل)/.test(text);
}

export function isAdjustableCountMeal(item: MenuItem): { unit: string; extraPrice: number } | null {
  const text = [item.name, item.base_name, item.variant, item.category_name].filter(Boolean).join(' ');
  if (/طاولة/.test(text)) return null;
  if (!/وجبة/.test(text)) return null;
  if (/شيش/.test(text)) return { unit: 'سيخ', extraPrice: 15000 };
  if (/(كريسبي|زنجر|سكالوب|سوبريم|بروستد|دبوس|جناح)/.test(text)) {
    return { unit: 'قطعة', extraPrice: 15000 };
  }
  return null;
}

export function isFreeAddonItem(item: MenuItem): boolean {
  return String(item.category_name || '').includes('المقبلات والإضافات');
}

const VARIANT_RANK: Record<string, number> = { 'عادي': 0, 'سمون': 1, 'دبل': 2, 'سمون دبل': 3, 'شراك': 4 };
const MEAL_RANK: Record<string, number> = { 'سمون': 0, 'عربي': 1, 'قطع': 10, 'طاولة': 11, 'سياخ': 12 };

function westernFamilyName(item: MenuItem): string {
  return String(item.family || item.option_name || item.base_name || item.name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s+وجبة$/, '')
    .replace(/^وجبة\s+/, '');
}

export function sortMenuItems(items: MenuItem[]): MenuItem[] {
  const familyFirst: Record<string, number> = {};
  for (const row of items) {
    if (!/غربي/.test(row.category_name || '')) continue;
    const fam = westernFamilyName(row);
    const ord = Number(row.item_order ?? row.sort_order ?? 0);
    if (fam && (familyFirst[fam] == null || ord < familyFirst[fam])) {
      familyFirst[fam] = ord;
    }
  }
  const familyRank: Record<string, number> = {};
  Object.keys(familyFirst)
    .sort((a, b) => familyFirst[a] - familyFirst[b] || a.localeCompare(b, 'ar'))
    .forEach((f, idx) => {
      familyRank[f] = idx;
    });

  const keyFor = (item: MenuItem): number => {
    const fallback = Number(item.item_order ?? item.sort_order ?? 0);
    if (!/غربي/.test(item.category_name || '')) return fallback;
    const fam = westernFamilyName(item);
    const base = String(item.base_name || item.name || '').replace(/\s+/g, ' ').trim();
    const variant = String(item.variant_clean || item.variant || '').replace(/\s+/g, ' ').trim();
    const isMeal = /^وجبة(?:\s|$)/.test(base) || /(?:^|\s)وجبة$/.test(base);
    const isCheese = !isMeal && /وجبنة|مع جبنة|بالجبنة|جبنة/.test(base);
    const block = isMeal ? 2 : isCheese ? 1 : 0;
    const ranks = isMeal ? MEAL_RANK : VARIANT_RANK;
    const vRank = Object.prototype.hasOwnProperty.call(ranks, variant) ? ranks[variant] : 20;
    const fRank = familyRank[fam] ?? 999;
    return fRank * 100000 + block * 10000 + vRank * 100 + fallback;
  };

  return [...items].sort((a, b) => keyFor(a) - keyFor(b));
}

export const SERVICE_LINE_ITEMS: Array<{ id: string; name: string; defaultPrice: number; flipsToDelivery?: boolean }> = [
  { id: 'service_delivery', name: 'خدمة توصيل', defaultPrice: 0, flipsToDelivery: true },
  { id: 'service_table', name: 'خدمة طاولة', defaultPrice: 0 },
  { id: 'service_hall', name: 'خدمة صالة', defaultPrice: 0 },
];

export const COURTESY_DISCOUNTS = [0, 500, 1000, 1500, 2000, 2500];

export function invoiceHasDeliveryService(inv: Pick<InvoiceRecord, 'type' | 'service_delivery' | 'items'>): boolean {
  if (inv.type === 'delivery') return true;
  if (Number(inv.service_delivery) > 0) return true;
  return (inv.items || []).some(
    (l) => l.id === 'service_delivery' || (Boolean(l.is_service) && /توصيل/.test(String(l.name || '')))
  );
}

export const WAREHOUSE_CATEGORIES = [
  'مواد غذائية',
  'زيوت',
  'بهارات وتوابل',
  'تعبئة وتغليف',
  'منظفات',
  'أخرى',
] as const;

export interface PurchaseRecord {
  id: string;
  date: string;
  material_id?: string | null;
  material_name: string;
  qty: number;
  unit: string;
  unit_cost: number;
  total: number;
  supplier_name: string;
  note?: string;
  created_at: string;
}

export interface SupplierRecord {
  id: string;
  name: string;
  phone: string;
  category: string;
  materials: string;
  previous_balance: number;
  balance: number;
  notes: string;
  created_at?: string;
}

export interface EmployeeLogEntry {
  id: string;
  date: string;
  type: 'salary' | 'advance' | 'bonus' | 'deduction';
  amount: number;
  note: string;
  created_at?: string;
}

export interface EmployeeRecord {
  id: string;
  name: string;
  role: string;
  phone: string;
  shift: string;
  salary_type: 'daily' | 'weekly' | 'monthly';
  salary: number;
  status: 'active' | 'inactive';
  notes: string;
  logs: EmployeeLogEntry[];
  created_at?: string;
}

export interface ContractItem {
  id: string;
  item_id?: string;
  name: string;
  qty: number;
  price: number;
}

export interface ContractInstallment {
  id: string;
  title: string;
  amount: number;
  due_date: string;
  paid: boolean;
  paid_at?: string;
}

export interface ContractRecord {
  id: string;
  client_name: string;
  phone: string;
  type: 'daily' | 'weekly' | 'monthly' | 'custom';
  status: 'active' | 'paused' | 'expired' | 'cancelled';
  start_date: string;
  end_date: string;
  total_value: number;
  notes: string;
  items: ContractItem[];
  installments: ContractInstallment[];
  created_at?: string;
}

export interface AuditLogRecord {
  id: string;
  actor: string;
  role: string;
  action: string;
  entity: string;
  entity_id: string;
  details: Record<string, unknown>;
  created_at: string;
}

