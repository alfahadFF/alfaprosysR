import type {
  AuditLogRecord,
  CashierSession,
  Category,
  ContractInstallment,
  ContractItem,
  ContractRecord,
  CustomerRecord,
  CustomerType,
  DeliveryAgent,
  DeliveryAgentType,
  DeliveryStatus,
  DiningTable,
  EmployeeRecord,
  ExpenditureRecord,
  InventoryLogEntry,
  InventoryMaterial,
  InvoiceLine,
  InvoiceModification,
  InvoiceRecord,
  LoyaltyLedgerEntry,
  LoyaltySettings,
  MenuItem,
  PrintJobRecord,
  PrintSettings,
  PrintableDocumentPayload,
  PurchaseRecord,
  ShiftCloseResult,
  ShiftHistoryEntry,
  SupplierRecord,
  UserRole,
} from '../shared/domain';

let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  const res = await fetch(url, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `حدث خطأ (${res.status})`);
  }
  return data;
}

export interface AuthStatusResponse {
  configured: boolean;
  authenticated: boolean;
  role: UserRole | null;
  cashierShift: { key: string; label: string; from: string; to: string; date: string; shift_key: string };
}

export interface ReportSummaryResponse {
  day: string;
  invoiceCount: number;
  cancelledCount: number;
  freeCount: number;
  totalSales: number;
  totalPaid: number;
  totalUnpaid: number;
  totalExpenses: number;
  pendingSyncOps: number;
  byShift: Record<string, { label: string; count: number; total: number }>;
}

export const api = {
  authStatus: () => apiFetch<AuthStatusResponse>('/api/auth/status'),
  setupPins: (managerPin: string, cashierPin: string) =>
    apiFetch<{ token: string; role: UserRole }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ managerPin, cashierPin }),
    }),
  login: (role: UserRole, pin: string) =>
    apiFetch<{ token: string; role: UserRole; cashierShift: AuthStatusResponse['cashierShift'] }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ role, pin }),
    }),
  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  changePin: (role: UserRole, newPin: string) =>
    apiFetch<{ ok: boolean }>('/api/auth/change-pin', {
      method: 'POST',
      body: JSON.stringify({ role, newPin }),
    }),

  getCatalog: () => apiFetch<{ categories: Category[]; items: MenuItem[] }>('/api/catalog'),
  updateItem: (id: string, body: Partial<Pick<MenuItem, 'name' | 'price' | 'is_available' | 'cost_manual' | 'cost_mode'>>) =>
    apiFetch<{ ok: boolean }>(`/api/items/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  createItem: (body: { category_id: string; name: string; price: number; unit?: string; barcode?: string; track_weight?: boolean }) =>
    apiFetch<{ id: string }>('/api/items', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteItem: (id: string) =>
    apiFetch<{ ok: boolean; categories: Category[]; items: MenuItem[] }>(`/api/items/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  createCategory: (body: { name: string; icon?: string }) =>
    apiFetch<{ id: string; categories: Category[]; items: MenuItem[] }>('/api/categories', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateCategory: (id: string, body: Partial<{ name: string; icon: string; is_active: boolean }>) =>
    apiFetch<{ categories: Category[]; items: MenuItem[] }>(`/api/categories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  listInvoices: (day?: string) =>
    apiFetch<{ invoices: InvoiceRecord[] }>(day ? `/api/invoices?day=${encodeURIComponent(day)}` : '/api/invoices'),
  createInvoice: (payload: Record<string, unknown>) =>
    apiFetch<{ invoice: InvoiceRecord; printJobs: PrintJobRecord[] }>('/api/invoices', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateInvoice: (
    id: string,
    body: {
      items?: InvoiceLine[];
      notes?: string;
      invoice_tag?: '' | 'مجاني' | 'ضيافة';
      modification?: Partial<InvoiceModification> & { type: InvoiceModification['type']; detail: string };
      log_text?: string;
      mark_modified?: boolean;
    }
  ) =>
    apiFetch<{ invoice: InvoiceRecord }>(`/api/invoices/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  setInvoicePending: (id: string, reason?: string) =>
    apiFetch<{ invoice: InvoiceRecord }>(`/api/invoices/${encodeURIComponent(id)}/pending`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  reopenInvoice: (id: string) =>
    apiFetch<{ invoice: InvoiceRecord }>(`/api/invoices/${encodeURIComponent(id)}/reopen`, {
      method: 'POST',
    }),
  deleteOnlineInvoice: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/invoices/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  updateInvoicePayment: (id: string, payment_status: 'paid' | 'unpaid', method?: 'cash' | 'card' | 'transfer') =>
    apiFetch<{ invoice: InvoiceRecord }>(`/api/invoices/${encodeURIComponent(id)}/payment`, {
      method: 'PATCH',
      body: JSON.stringify({ payment_status, method }),
    }),
  updateKitchenStatus: (id: string, kitchen_status: 'pending' | 'preparing' | 'ready' | 'served') =>
    apiFetch<{ invoice: InvoiceRecord }>(`/api/invoices/${encodeURIComponent(id)}/kitchen`, {
      method: 'PATCH',
      body: JSON.stringify({ kitchen_status }),
    }),
  cancelInvoice: (
    id: string,
    reason: string,
    returnableItemIds: string[],
    opts?: {
      preparationState?: 'prepared' | 'unprepared';
      cancelItemsMap?: Record<string, 'prepared' | 'returnable'>;
    }
  ) =>
    apiFetch<{ invoice: InvoiceRecord }>(`/api/invoices/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({
        reason,
        returnableItemIds,
        preparationState: opts?.preparationState,
        cancelItemsMap: opts?.cancelItemsMap,
      }),
    }),

  listTables: () => apiFetch<{ tables: DiningTable[] }>('/api/tables'),
  updateTable: (id: string, status: DiningTable['status'], current_invoice_id?: string | null) =>
    apiFetch<{ tables: DiningTable[] }>(`/api/tables/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, current_invoice_id }),
    }),

  listDeliveryAgents: () => apiFetch<{ agents: DeliveryAgent[] }>('/api/delivery/agents'),
  createDeliveryAgent: (body: { name: string; type: DeliveryAgentType; phone?: string; fee_per_trip?: number; notes?: string }) =>
    apiFetch<{ agent: DeliveryAgent; agents: DeliveryAgent[] }>('/api/delivery/agents', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateDeliveryAgent: (
    id: string,
    body: Partial<{ name: string; type: DeliveryAgentType; phone: string; fee_per_trip: number; notes: string; is_active: boolean }>
  ) =>
    apiFetch<{ agent: DeliveryAgent; agents: DeliveryAgent[] }>(`/api/delivery/agents/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteDeliveryAgent: (id: string) =>
    apiFetch<{ ok: boolean; agents: DeliveryAgent[] }>(`/api/delivery/agents/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  assignDelivery: (invoiceId: string, agent_id: string, fee?: number) =>
    apiFetch<{ invoice: InvoiceRecord }>(`/api/invoices/${encodeURIComponent(invoiceId)}/delivery/assign`, {
      method: 'POST',
      body: JSON.stringify({ agent_id, fee }),
    }),
  updateDeliveryStatus: (invoiceId: string, status: DeliveryStatus) =>
    apiFetch<{ invoice: InvoiceRecord }>(`/api/invoices/${encodeURIComponent(invoiceId)}/delivery/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  updateDeliveryFeedback: (invoiceId: string, customer_feedback: string) =>
    apiFetch<{ invoice: InvoiceRecord }>(`/api/invoices/${encodeURIComponent(invoiceId)}/delivery/feedback`, {
      method: 'PATCH',
      body: JSON.stringify({ customer_feedback }),
    }),
  printDeliveryStatement: (agentId: string, day?: string) =>
    apiFetch<{ job: PrintJobRecord }>('/api/print/delivery-statement', {
      method: 'POST',
      body: JSON.stringify({ agentId, day }),
    }),

  getInventory: () => apiFetch<{ materials: InventoryMaterial[]; logs: InventoryLogEntry[] }>('/api/inventory'),
  moveInventory: (body: { material_id: string; type: 'in' | 'out' | 'stocktake' | 'prep'; qty: number; note?: string }) =>
    apiFetch<{ materials: InventoryMaterial[]; logs: InventoryLogEntry[] }>('/api/inventory/move', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getExpenditures: () =>
    apiFetch<{
      expenditures: ExpenditureRecord[];
      purchases: PurchaseRecord[];
    }>('/api/expenditures'),
  createExpenditure: (body: { category: string; amount: number; note?: string; date?: string }) =>
    apiFetch<{ id: string }>('/api/expenditures', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteExpenditure: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/expenditures/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  createWarehouseItem: (body: {
    name: string;
    category: 'مواد غذائية' | 'زيوت' | 'بهارات وتوابل' | 'تعبئة وتغليف' | 'منظفات' | 'أخرى';
    unit: string;
    qty: number;
    min_qty?: number;
    cost_per_unit?: number;
  }) =>
    apiFetch<{ id: string; materials: InventoryMaterial[]; logs: InventoryLogEntry[] }>('/api/warehouse/items', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  listSuppliers: () => apiFetch<{ suppliers: SupplierRecord[] }>('/api/suppliers'),
  createSupplier: (body: {
    name: string;
    phone?: string;
    category?: string;
    materials?: string;
    previous_balance?: number;
    notes?: string;
  }) =>
    apiFetch<{ id: string; suppliers: SupplierRecord[] }>('/api/suppliers', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateSupplier: (
    id: string,
    body: Partial<{ name: string; phone: string; category: string; materials: string; previous_balance: number; notes: string }>
  ) =>
    apiFetch<{ suppliers: SupplierRecord[] }>(`/api/suppliers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteSupplier: (id: string) =>
    apiFetch<{ ok: boolean; suppliers: SupplierRecord[] }>(`/api/suppliers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  listEmployees: () => apiFetch<{ employees: EmployeeRecord[] }>('/api/employees'),
  createEmployee: (body: {
    name: string;
    role: string;
    phone?: string;
    shift?: string;
    salary_type?: 'daily' | 'weekly' | 'monthly';
    salary?: number;
    status?: 'active' | 'inactive';
    notes?: string;
  }) =>
    apiFetch<{ id: string; employees: EmployeeRecord[] }>('/api/employees', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateEmployee: (
    id: string,
    body: Partial<{
      name: string;
      role: string;
      phone: string;
      shift: string;
      salary_type: 'daily' | 'weekly' | 'monthly';
      salary: number;
      status: 'active' | 'inactive';
      notes: string;
    }>
  ) =>
    apiFetch<{ employees: EmployeeRecord[] }>(`/api/employees/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteEmployee: (id: string) =>
    apiFetch<{ ok: boolean; employees: EmployeeRecord[] }>(`/api/employees/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  addEmployeeLog: (id: string, body: { type: 'salary' | 'advance' | 'bonus' | 'deduction'; amount: number; date?: string; note?: string }) =>
    apiFetch<{ employees: EmployeeRecord[] }>(`/api/employees/${encodeURIComponent(id)}/logs`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteEmployeeLog: (id: string, logId: string) =>
    apiFetch<{ employees: EmployeeRecord[] }>(`/api/employees/${encodeURIComponent(id)}/logs/${encodeURIComponent(logId)}`, {
      method: 'DELETE',
    }),
  listContracts: () => apiFetch<{ contracts: ContractRecord[] }>('/api/contracts'),
  createContract: (body: {
    client_name: string;
    phone?: string;
    type: 'daily' | 'weekly' | 'monthly' | 'custom';
    status?: 'active' | 'paused' | 'expired' | 'cancelled';
    start_date?: string;
    end_date?: string;
    total_value: number;
    notes?: string;
    items?: ContractItem[];
    installments?: ContractInstallment[];
  }) =>
    apiFetch<{ id: string; contracts: ContractRecord[] }>('/api/contracts', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateContract: (id: string, body: Partial<ContractRecord>) =>
    apiFetch<{ contracts: ContractRecord[] }>(`/api/contracts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  payContractInstallment: (id: string, instId: string) =>
    apiFetch<{ contracts: ContractRecord[] }>(
      `/api/contracts/${encodeURIComponent(id)}/installments/${encodeURIComponent(instId)}/pay`,
      { method: 'POST' }
    ),
  deleteContract: (id: string) =>
    apiFetch<{ ok: boolean; contracts: ContractRecord[] }>(`/api/contracts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  listAuditLog: () => apiFetch<{ logs: AuditLogRecord[] }>('/api/audit-log'),
  inputTransfer: (body: { source_id: string; target_category: string; qty: number; note?: string }) =>
    apiFetch<{ ok: boolean; transferId: string; materials: InventoryMaterial[]; logs: InventoryLogEntry[] }>(
      '/api/inputs/transfer',
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  inputPurchase: (body: {
    group: 'produce' | 'poultry' | 'oils' | 'bread' | 'eggs' | 'cleaning' | 'other';
    category: string;
    item_name: string;
    input_unit: string;
    input_qty: number;
    weight_kg?: number;
    note?: string;
  }) =>
    apiFetch<{
      ok: boolean;
      purchaseId: string;
      convertedQty: number;
      convertedUnit: string;
      materials: InventoryMaterial[];
      logs: InventoryLogEntry[];
    }>('/api/inputs/purchase', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  inputExpense: (body: { category: string; amount: number; title?: string; note: string; date?: string }) =>
    apiFetch<{ ok: boolean; id: string; expenditures: ExpenditureRecord[] }>('/api/inputs/expense', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getSession: () =>
    apiFetch<{ session: CashierSession; history: ShiftHistoryEntry[]; expenditures: ExpenditureRecord[] }>('/api/session'),
  openShift: () => apiFetch<{ session: CashierSession }>('/api/session/shift/open', { method: 'POST' }),
  openCashbox: (opening_cash: number) =>
    apiFetch<{ session: CashierSession }>('/api/session/cashbox/open', {
      method: 'POST',
      body: JSON.stringify({ opening_cash }),
    }),
  closeCashbox: () => apiFetch<{ session: CashierSession }>('/api/session/cashbox/close', { method: 'POST' }),
  closeShift: (body: { counted_cash?: number; notes?: string; blind?: boolean }) =>
    apiFetch<{ session: CashierSession; entry: ShiftHistoryEntry; closeResult: ShiftCloseResult; history: ShiftHistoryEntry[] }>(
      '/api/session/shift/close',
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  printZReport: (shiftId?: string | null) =>
    apiFetch<{ job: PrintJobRecord }>('/api/print/zreport', {
      method: 'POST',
      body: JSON.stringify({ shiftId: shiftId || null }),
    }),

  listCustomers: () =>
    apiFetch<{ customers: CustomerRecord[]; loyalty: LoyaltySettings; loyaltyLedger: LoyaltyLedgerEntry[] }>('/api/customers'),
  createCustomer: (body: { name: string; phone: string; whatsapp?: string; address?: string; type: CustomerType; notes?: string }) =>
    apiFetch<{ customer: CustomerRecord; customers: CustomerRecord[] }>('/api/customers', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateCustomer: (
    id: string,
    body: Partial<{ name: string; phone: string; whatsapp: string; address: string; type: CustomerType; notes: string }>
  ) =>
    apiFetch<{ customer: CustomerRecord; customers: CustomerRecord[] }>(`/api/customers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteCustomer: (id: string) =>
    apiFetch<{ ok: boolean; customers: CustomerRecord[] }>(`/api/customers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  addPreviousDebt: (body: { name: string; phone?: string; amount: number; date?: string; note?: string }) =>
    apiFetch<{ customer: CustomerRecord; customers: CustomerRecord[] }>('/api/customers/previous-debt', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updatePreviousDebt: (
    customerId: string,
    paymentId: string,
    body: { name: string; phone?: string; amount: number; date: string; note?: string }
  ) =>
    apiFetch<{ customer: CustomerRecord; customers: CustomerRecord[] }>(
      `/api/customers/${encodeURIComponent(customerId)}/previous-debt/${encodeURIComponent(paymentId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      }
    ),
  addCustomerPayment: (customerId: string, body: { amount: number; date: string; note?: string }) =>
    apiFetch<{ customer: CustomerRecord; customers: CustomerRecord[] }>(
      `/api/customers/${encodeURIComponent(customerId)}/payments`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  deleteCustomerPayment: (customerId: string, paymentId: string) =>
    apiFetch<{ customer: CustomerRecord; customers: CustomerRecord[] }>(
      `/api/customers/${encodeURIComponent(customerId)}/payments/${encodeURIComponent(paymentId)}`,
      {
        method: 'DELETE',
      }
    ),
  saveLoyaltySettings: (settings: LoyaltySettings) =>
    apiFetch<{ loyalty: LoyaltySettings }>('/api/loyalty/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  adjustCustomerLoyalty: (customerId: string, body: { type: 'manual_add' | 'manual_sub' | 'redeem'; pts: number; note?: string }) =>
    apiFetch<{ customers: CustomerRecord[]; loyaltyLedger: LoyaltyLedgerEntry[] }>(
      `/api/customers/${encodeURIComponent(customerId)}/loyalty`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  printCustomerStatement: (customerId: string) =>
    apiFetch<{ job: PrintJobRecord }>('/api/print/customer-statement', {
      method: 'POST',
      body: JSON.stringify({ customerId }),
    }),

  discoverPrinters: (force = false) =>
    apiFetch<{
      platform: string;
      supported: boolean;
      printers: Array<{ name: string; systemDefault: boolean; status: string; driver?: string; port?: string }>;
      note?: string;
    }>(force ? '/api/printers/discover?force=1' : '/api/printers/discover'),
  getPrintSettings: () => apiFetch<{ settings: PrintSettings }>('/api/settings/print'),
  savePrintSettings: (settings: PrintSettings) =>
    apiFetch<{ settings: PrintSettings }>('/api/settings/print', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  listPrintJobs: () => apiFetch<{ jobs: PrintJobRecord[] }>('/api/print/jobs'),
  printInvoice: (
    invoiceId: string,
    role: 'cashier' | 'kitchen' | 'reports',
    printerId?: string | null,
    copies?: number,
    modifiedMark?: boolean
  ) =>
    apiFetch<{ job: PrintJobRecord }>('/api/print/invoice', {
      method: 'POST',
      body: JSON.stringify({ invoiceId, role, printerId, copies, modifiedMark }),
    }),
  printInvoiceModification: (invoiceId: string) =>
    apiFetch<{ job: PrintJobRecord; invoice: InvoiceRecord }>('/api/print/invoice-modification', {
      method: 'POST',
      body: JSON.stringify({ invoiceId }),
    }),
  printDocument: (doc: PrintableDocumentPayload) =>
    apiFetch<{ job: PrintJobRecord }>('/api/print/document', {
      method: 'POST',
      body: JSON.stringify(doc),
    }),
  printTest: (printerId?: string | null) =>
    apiFetch<{ job: PrintJobRecord }>('/api/print/test', {
      method: 'POST',
      body: JSON.stringify({ printerId }),
    }),

  listBackups: () =>
    apiFetch<{
      backups: Array<{ name: string; sizeBytes: number; createdAt: string; reason: string }>;
      stats: {
        dbSizeBytes: number;
        walSizeBytes: number;
        journalMode: string;
        synchronous: string;
        backupCount: number;
        lastBackupAt: string | null;
        tableCounts: Record<string, number>;
      };
    }>('/api/backups'),
  createBackup: () =>
    apiFetch<{
      backup: { name: string; sizeBytes: number; createdAt: string; reason: string };
      backups: Array<{ name: string; sizeBytes: number; createdAt: string; reason: string }>;
      stats: {
        dbSizeBytes: number;
        walSizeBytes: number;
        journalMode: string;
        synchronous: string;
        backupCount: number;
        lastBackupAt: string | null;
        tableCounts: Record<string, number>;
      };
    }>('/api/backups', { method: 'POST' }),
  downloadBlob: async (url: string, fallbackFilename: string) => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(url, { headers });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || `تعذّر تحميل الملف (${res.status})`);
    }
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = fallbackFilename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
  },

  getSystemInfo: () =>
    apiFetch<{
      port: number;
      hostname: string;
      lanUrls: string[];
      localUrl: string;
      businessDay: string;
      lastInvoiceNo: number;
      nextInvoiceNo: number;
      numberingMode: string;
      autoCloudUpload: boolean;
      serverTime: string;
    }>('/api/system/info'),
  getSyncStatus: () =>
    apiFetch<{
      autoCloudUpload: boolean;
      cloudConfigured: boolean;
      onlineOrdersConfigured: boolean;
      outbox: { pending: number; failed: number; synced: number; total: number };
      meta: {
        lastPushAt: string | null;
        lastPushCount: number;
        lastPushError: string | null;
        lastOnlineFetchAt: string | null;
        lastOnlineFetchedCount: number;
      };
    }>('/api/sync/status'),
  pushCloudSync: () =>
    apiFetch<{
      pushed: number;
      failed: number;
      outbox: { pending: number; failed: number; synced: number; total: number };
      meta: {
        lastPushAt: string | null;
        lastPushCount: number;
        lastPushError: string | null;
        lastOnlineFetchAt: string | null;
        lastOnlineFetchedCount: number;
      };
    }>('/api/sync/push', { method: 'POST' }),
  fetchOnlineOrders: () =>
    apiFetch<{
      imported: number;
      skipped: number;
      totalReceived: number;
      meta: {
        lastPushAt: string | null;
        lastPushCount: number;
        lastPushError: string | null;
        lastOnlineFetchAt: string | null;
        lastOnlineFetchedCount: number;
      };
    }>('/api/online-orders/fetch', { method: 'POST' }),
  checkIntegrity: () =>
    apiFetch<{
      hasBaseline: boolean;
      baselineCreatedAt: string | null;
      totalFiles: number;
      intact: boolean;
      modified: string[];
      missing: string[];
      added: string[];
    }>('/api/system/integrity'),
  saveIntegrityBaseline: () =>
    apiFetch<{
      ok: boolean;
      hasBaseline: boolean;
      baselineCreatedAt: string | null;
      totalFiles: number;
      intact: boolean;
      modified: string[];
      missing: string[];
      added: string[];
    }>('/api/system/integrity/baseline', { method: 'POST' }),

  getReportSummary: (day?: string) =>
    apiFetch<ReportSummaryResponse>(day ? `/api/reports/summary?day=${encodeURIComponent(day)}` : '/api/reports/summary'),
};
