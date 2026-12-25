import { useCallback, useEffect, useState } from 'react';
import {
  Armchair,
  BarChart3,
  Bike,
  Calculator,
  ChefHat,
  FileSignature,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PanelRightClose,
  PanelRightOpen,
  ReceiptText,
  ScrollText,
  Settings,
  Shield,
  ShoppingBag,
  Truck,
  UserCog,
  Users,
  UtensilsCrossed,
  Wallet,
  Warehouse,
  X,
} from 'lucide-react';
import {
  type AuditLogRecord,
  type CashierSession,
  type Category,
  type ContractRecord,
  type CustomerRecord,
  type DeliveryAgent,
  type DiningTable,
  type EmployeeRecord,
  type ExpenditureRecord,
  type InventoryLogEntry,
  type InventoryMaterial,
  type InvoiceRecord,
  type LoyaltyLedgerEntry,
  type LoyaltySettings,
  type MenuItem,
  type PrintJobRecord,
  type PrintSettings,
  type PurchaseRecord,
  type ShiftHistoryEntry,
  type SupplierRecord,
  type UserRole,
  businessDay,
  timedCashier,
} from './shared/domain';
import { api, setAuthToken, type ReportSummaryResponse } from './lib/api';
import { AuthScreen } from './components/AuthScreen';
import { BrandMark } from './components/BrandMark';
import { PosView } from './components/PosView';
import { InvoicesView } from './components/InvoicesView';
import { DeliveryView } from './components/DeliveryView';
import { ShiftCashboxView } from './components/ShiftCashboxView';
import { CustomersView } from './components/CustomersView';
import { KitchenView } from './components/KitchenView';
import { TablesView } from './components/TablesView';
import { InventoryView } from './components/InventoryView';
import { SettingsPrintView } from './components/SettingsPrintView';
import { DashboardView } from './components/DashboardView';
import { ExpendituresView } from './components/ExpendituresView';
import { MenuAdminView } from './components/MenuAdminView';
import { WarehouseView } from './components/WarehouseView';
import { EmployeesView } from './components/EmployeesView';
import { SuppliersView } from './components/SuppliersView';
import { AuditLogView } from './components/AuditLogView';
import { ContractsView } from './components/ContractsView';
import { CostsView } from './components/CostsView';
import { ReportsView } from './components/ReportsView';
import { OwnerShieldView } from './components/OwnerShieldView';
import { PrintPreviewModal } from './components/PrintPreviewModal';
import { InputsModal } from './components/InputsModal';
import { PWAInstallButton } from './components/PWAInstallButton';

type ViewKey =
  | 'dashboard'
  | 'shield'
  | 'expenditures'
  | 'menu'
  | 'employees'
  | 'customers'
  | 'inventory'
  | 'warehouse'
  | 'suppliers'
  | 'audit'
  | 'contracts'
  | 'delivery'
  | 'shift'
  | 'costs'
  | 'settings'
  | 'reports'
  | 'pos'
  | 'invoices'
  | 'kitchen'
  | 'tables';

interface NavDef {
  key: ViewKey;
  label: string;
  icon: typeof ShoppingBag;
  managerOnly?: boolean;
}

// Exact 15-item Manager Sidebar matching attached screenshot (لوحة الإدارة)
const MANAGER_SIDEBAR_ITEMS: NavDef[] = [
  { key: 'dashboard', label: 'لوحة الإدارة', icon: LayoutDashboard, managerOnly: true },
  { key: 'shield', label: 'درع المالك', icon: Shield, managerOnly: true },
  { key: 'expenditures', label: 'الصادرات', icon: Wallet, managerOnly: true },
  { key: 'menu', label: 'المنيو والأسعار', icon: UtensilsCrossed, managerOnly: true },
  { key: 'employees', label: 'الموظفون', icon: UserCog, managerOnly: true },
  { key: 'customers', label: 'العملاء', icon: Users },
  { key: 'inventory', label: 'المخزون', icon: Package, managerOnly: true },
  { key: 'warehouse', label: 'المستودع', icon: Warehouse, managerOnly: true },
  { key: 'suppliers', label: 'الموردون', icon: Truck, managerOnly: true },
  { key: 'audit', label: 'سجل التعديلات', icon: ScrollText, managerOnly: true },
  { key: 'contracts', label: 'العقود', icon: FileSignature, managerOnly: true },
  { key: 'delivery', label: 'التوصيل', icon: Bike },
  { key: 'shift', label: 'الوردية والصندوق', icon: Landmark },
  { key: 'costs', label: 'التكاليف', icon: Calculator, managerOnly: true },
  { key: 'settings', label: 'الإعدادات', icon: Settings, managerOnly: true },
  { key: 'reports', label: 'التقارير', icon: BarChart3, managerOnly: true },
];

// Secondary POS & Hall operational links
const OPERATIONAL_LINKS: NavDef[] = [
  { key: 'pos', label: 'نقطة البيع', icon: ShoppingBag },
  { key: 'invoices', label: 'الفواتير', icon: ReceiptText },
  { key: 'kitchen', label: 'المطبخ', icon: ChefHat },
  { key: 'tables', label: 'الطاولات', icon: Armchair },
];

// Cashier header links (unchanged operational set)
const CASHIER_NAV_ITEMS: NavDef[] = [
  { key: 'pos', label: 'نقطة البيع', icon: ShoppingBag },
  { key: 'invoices', label: 'الفواتير', icon: ReceiptText },
  { key: 'delivery', label: 'التوصيل', icon: Bike },
  { key: 'shift', label: 'الوردية والصندوق', icon: Landmark },
  { key: 'customers', label: 'العملاء', icon: Users },
  { key: 'kitchen', label: 'المطبخ', icon: ChefHat },
  { key: 'tables', label: 'الطاولات', icon: Armchair },
];

const DEFAULT_SESSION: CashierSession = {
  shift_open: false,
  cashbox_open: false,
  shift_opened_at: '',
  cashbox_opened_at: '',
  cashier_name: timedCashier().label,
  cashier_key: timedCashier().key,
  shift_kind: timedCashier().label,
  shift_key: timedCashier().shift_key,
  opening_cash: 0,
  last_close: null,
};

const DEFAULT_LOYALTY: LoyaltySettings = {
  pointsPer1000: 1,
  rewards: [],
};

const DEFAULT_SETTINGS: PrintSettings = {
  printers: [],
  roles: { cashier: null, kitchen: null, reports: null },
  autoAfterSale: true,
  kitchenCopy: true,
  restaurantName: 'عالم الفواكه',
  descriptionLine: '',
  addressLine: 'قسيم الحريري',
  phone: '0983831671',
  thankYou: 'شكراً لزيارتكم',
  showOrderNo: true,
  showDate: true,
  showCustomer: true,
  showNotes: true,
  showDrawCode: false,
  feedLines: 3,
  currencyDivide100: false,
};

export default function App() {
  const [booting, setBooting] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [role, setRole] = useState<UserRole | null>(null);
  const [cashierShiftLabel, setCashierShiftLabel] = useState(timedCashier().label);
  const [activeView, setActiveView] = useState<ViewKey>('pos');

  // Sidebar UI state (desktop collapse + mobile drawer)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Shared app state
  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [deliveryAgents, setDeliveryAgents] = useState<DeliveryAgent[]>([]);
  const [session, setSession] = useState<CashierSession>(DEFAULT_SESSION);
  const [shiftsHistory, setShiftsHistory] = useState<ShiftHistoryEntry[]>([]);
  const [expenditures, setExpenditures] = useState<ExpenditureRecord[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [loyalty, setLoyalty] = useState<LoyaltySettings>(DEFAULT_LOYALTY);
  const [loyaltyLedger, setLoyaltyLedger] = useState<LoyaltyLedgerEntry[]>([]);
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [materials, setMaterials] = useState<InventoryMaterial[]>([]);
  const [logs, setLogs] = useState<InventoryLogEntry[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [contracts, setContracts] = useState<ContractRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [printSettings, setPrintSettings] = useState<PrintSettings>(DEFAULT_SETTINGS);
  const [summary, setSummary] = useState<ReportSummaryResponse | null>(null);
  const [pendingTableName, setPendingTableName] = useState<string | null>(null);
  const [previewJob, setPreviewJob] = useState<PrintJobRecord | null>(null);
  const [inputsModalOpen, setInputsModalOpen] = useState(false);
  const [navDrawerOpen, setNavDrawerOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'err' } | null>(null);

  const notify = useCallback((msg: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({ msg, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 3200);
  }, []);

  const loadManagerAdminData = useCallback(async () => {
    const [invtRes, expRes, supRes, empRes, conRes, audRes] = await Promise.all([
      api.getInventory(),
      api.getExpenditures(),
      api.listSuppliers(),
      api.listEmployees(),
      api.listContracts(),
      api.listAuditLog(),
    ]);
    setMaterials(invtRes.materials);
    setLogs(invtRes.logs);
    setExpenditures(expRes.expenditures);
    setPurchases(expRes.purchases);
    setSuppliers(supRes.suppliers);
    setEmployees(empRes.employees);
    setContracts(conRes.contracts);
    setAuditLogs(audRes.logs);
  }, []);

  const loadAllData = useCallback(
    async (userRole: UserRole) => {
      const today = businessDay();
      const [catRes, invRes, tblRes, prtRes, sumRes, agRes, sesRes, custRes] = await Promise.all([
        api.getCatalog(),
        api.listInvoices(),
        api.listTables(),
        api.getPrintSettings(),
        api.getReportSummary(today),
        api.listDeliveryAgents(),
        api.getSession(),
        api.listCustomers(),
      ]);
      setCategories(catRes.categories);
      setItems(catRes.items);
      setInvoices(invRes.invoices);
      setTables(tblRes.tables);
      setPrintSettings(prtRes.settings);
      setSummary(sumRes);
      setDeliveryAgents(agRes.agents);
      setSession(sesRes.session);
      setShiftsHistory(sesRes.history);
      setExpenditures(sesRes.expenditures);
      setCustomers(custRes.customers);
      setLoyalty(custRes.loyalty);
      setLoyaltyLedger(custRes.loyaltyLedger);

      if (userRole === 'manager') {
        await loadManagerAdminData();
      }
    },
    [loadManagerAdminData]
  );

  useEffect(() => {
    api
      .authStatus()
      .then((res) => {
        setConfigured(res.configured);
        setCashierShiftLabel(res.cashierShift.label);
        if (res.authenticated && res.role) {
          setRole(res.role);
          setActiveView(res.role === 'manager' ? 'dashboard' : 'pos');
          return loadAllData(res.role);
        }
        return undefined;
      })
      .catch(() => {
        notify('تعذّر الاتصال بالخادم المحلي', 'err');
      })
      .finally(() => setBooting(false));
  }, [loadAllData, notify]);

  async function handleAuthenticated(nextRole: UserRole) {
    setConfigured(true);
    setRole(nextRole);
    setActiveView(nextRole === 'manager' ? 'dashboard' : 'pos');
    try {
      await loadAllData(nextRole);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذّر تحميل بيانات النظام', 'err');
    }
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // ignore network error on logout
    }
    setAuthToken(null);
    setRole(null);
    setActiveView('pos');
    setMobileSidebarOpen(false);
    setNavDrawerOpen(false);
  }

  const reloadCatalog = useCallback(async () => {
    try {
      const catRes = await api.getCatalog();
      setCategories(catRes.categories);
      setItems(catRes.items);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذّر تحديث المنيو', 'err');
    }
  }, [notify]);

  const reloadAuditLogs = useCallback(async () => {
    try {
      const audRes = await api.listAuditLog();
      setAuditLogs(audRes.logs);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذّر تحديث سجل التعديلات', 'err');
    }
  }, [notify]);

  async function refreshOperational() {
    if (!role) return;
    const today = businessDay();
    try {
      const [invRes, tblRes, sumRes, agRes, sesRes, custRes] = await Promise.all([
        api.listInvoices(),
        api.listTables(),
        api.getReportSummary(today),
        api.listDeliveryAgents(),
        api.getSession(),
        api.listCustomers(),
      ]);
      setInvoices(invRes.invoices);
      setTables(tblRes.tables);
      setSummary(sumRes);
      setDeliveryAgents(agRes.agents);
      setSession(sesRes.session);
      setShiftsHistory(sesRes.history);
      setExpenditures(sesRes.expenditures);
      setCustomers(custRes.customers);
      setLoyalty(custRes.loyalty);
      setLoyaltyLedger(custRes.loyaltyLedger);
      if (role === 'manager') {
        await loadManagerAdminData();
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذّر تحديث البيانات', 'err');
    }
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <BrandMark className="w-12 h-12" />
          <p className="text-sm font-bold text-slate-600">جارٍ تشغيل النظام المحلي...</p>
        </div>
      </div>
    );
  }

  if (!role) {
    return (
      <AuthScreen
        configured={configured}
        cashierShiftLabel={cashierShiftLabel}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const today = businessDay();
  const nextInvoiceNo =
    invoices
      .filter((i) => i.date === today)
      .reduce((max, i) => Math.max(max, Number(i.no) || 0), 0) + 1;

  const currentViewTitle =
    [...MANAGER_SIDEBAR_ITEMS, ...OPERATIONAL_LINKS].find((n) => n.key === activeView)?.label || 'لوحة الإدارة';

  const navigateTo = (key: string) => {
    setActiveView(key as ViewKey);
    setMobileSidebarOpen(false);
    setNavDrawerOpen(false);
  };

  // Shared content renderer for both Manager & Cashier
  const renderActiveContent = () => (
    <>
      {activeView === 'dashboard' && role === 'manager' && (
        <DashboardView
          summary={summary}
          invoices={invoices}
          session={session}
          expenditures={expenditures}
          purchases={purchases}
          employees={employees}
          categories={categories}
          items={items}
          materials={materials}
          contracts={contracts}
          divide100={printSettings.currencyDivide100}
          onRefresh={refreshOperational}
          onNavigate={navigateTo}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onNotify={notify}
        />
      )}

      {activeView === 'shield' && role === 'manager' && (
        <OwnerShieldView
          invoices={invoices}
          session={session}
          shiftsHistory={shiftsHistory}
          contracts={contracts}
          divide100={printSettings.currencyDivide100}
          onRefresh={refreshOperational}
          onBackDashboard={() => navigateTo('dashboard')}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onNotify={notify}
        />
      )}

      {activeView === 'expenditures' && role === 'manager' && (
        <ExpendituresView
          expenditures={expenditures}
          purchases={purchases}
          divide100={printSettings.currencyDivide100}
          onRefresh={refreshOperational}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onNotify={notify}
        />
      )}

      {activeView === 'menu' && role === 'manager' && (
        <MenuAdminView
          categories={categories}
          items={items}
          divide100={printSettings.currencyDivide100}
          onCatalogChanged={(nextCats, nextItems) => {
            setCategories(nextCats);
            setItems(nextItems);
          }}
          onReloadCatalog={reloadCatalog}
          onNotify={notify}
        />
      )}

      {activeView === 'employees' && role === 'manager' && (
        <EmployeesView
          employees={employees}
          divide100={printSettings.currencyDivide100}
          onEmployeesChange={setEmployees}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onNotify={notify}
        />
      )}

      {activeView === 'customers' && (
        <CustomersView
          role={role}
          invoices={invoices}
          customers={customers}
          loyalty={loyalty}
          loyaltyLedger={loyaltyLedger}
          divide100={printSettings.currencyDivide100}
          onCustomersChange={setCustomers}
          onLoyaltyChange={(nextLoyalty, nextLedger) => {
            setLoyalty(nextLoyalty);
            if (nextLedger) setLoyaltyLedger(nextLedger);
          }}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onNotify={notify}
        />
      )}

      {activeView === 'inventory' && role === 'manager' && (
        <InventoryView
          materials={materials}
          logs={logs}
          onUpdated={(nextMats, nextLogs) => {
            setMaterials(nextMats);
            setLogs(nextLogs);
          }}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onNotify={notify}
        />
      )}

      {activeView === 'warehouse' && role === 'manager' && (
        <WarehouseView
          materials={materials}
          logs={logs}
          divide100={printSettings.currencyDivide100}
          onUpdated={(nextMats, nextLogs) => {
            setMaterials(nextMats);
            setLogs(nextLogs);
          }}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onNotify={notify}
        />
      )}

      {activeView === 'suppliers' && role === 'manager' && (
        <SuppliersView
          suppliers={suppliers}
          purchases={purchases}
          divide100={printSettings.currencyDivide100}
          onSuppliersChange={setSuppliers}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onNotify={notify}
        />
      )}

      {activeView === 'audit' && role === 'manager' && (
        <AuditLogView
          logs={auditLogs}
          onRefresh={reloadAuditLogs}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onNotify={notify}
        />
      )}

      {activeView === 'contracts' && role === 'manager' && (
        <ContractsView
          contracts={contracts}
          divide100={printSettings.currencyDivide100}
          onContractsChange={setContracts}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onNotify={notify}
        />
      )}

      {activeView === 'delivery' && (
        <DeliveryView
          role={role}
          invoices={invoices}
          agents={deliveryAgents}
          divide100={printSettings.currencyDivide100}
          onRefresh={refreshOperational}
          onAgentsChange={setDeliveryAgents}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onNotify={notify}
        />
      )}

      {activeView === 'shift' && (
        <ShiftCashboxView
          role={role}
          invoices={invoices}
          session={session}
          history={shiftsHistory}
          expenditures={expenditures}
          divide100={printSettings.currencyDivide100}
          onSessionUpdated={(nextSession, nextHistory) => {
            setSession(nextSession);
            if (nextHistory) setShiftsHistory(nextHistory);
          }}
          onRefresh={refreshOperational}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onNotify={notify}
        />
      )}

      {activeView === 'costs' && role === 'manager' && (
        <CostsView
          categories={categories}
          items={items}
          materials={materials}
          invoices={invoices}
          divide100={printSettings.currencyDivide100}
          onReloadCatalog={reloadCatalog}
          onNotify={notify}
        />
      )}

      {activeView === 'settings' && role === 'manager' && (
        <SettingsPrintView
          settings={printSettings}
          onSettingsSaved={setPrintSettings}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onNotify={notify}
        />
      )}

      {activeView === 'reports' && role === 'manager' && (
        <ReportsView
          invoices={invoices}
          expenditures={expenditures}
          purchases={purchases}
          shiftsHistory={shiftsHistory}
          employees={employees}
          customers={customers}
          menuItems={items}
          materials={materials}
          inventoryLogs={logs}
          divide100={printSettings.currencyDivide100}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onNotify={notify}
        />
      )}

      {activeView === 'invoices' && (
        <InvoicesView
          invoices={invoices}
          categories={categories}
          items={items}
          divide100={printSettings.currencyDivide100}
          onRefresh={refreshOperational}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onGoPos={() => setActiveView('pos')}
          onNotify={notify}
        />
      )}

      {activeView === 'kitchen' && (
        <KitchenView
          invoices={invoices}
          onRefresh={refreshOperational}
          onNotify={notify}
        />
      )}

      {activeView === 'tables' && (
        <TablesView
          tables={tables}
          onRefresh={refreshOperational}
          onOpenOrderForTable={(tableName) => {
            setPendingTableName(tableName);
            setActiveView('pos');
          }}
          onNotify={notify}
        />
      )}
    </>
  );

  const sharedOverlays = (
    <>
      <PrintPreviewModal job={previewJob} onClose={() => setPreviewJob(null)} />
      <InputsModal
        open={inputsModalOpen}
        role={role}
        materials={materials}
        onClose={() => setInputsModalOpen(false)}
        onInventoryUpdated={(nextMats, nextLogs) => {
          setMaterials(nextMats);
          setLogs(nextLogs);
        }}
        onExpendituresUpdated={(nextExps) => {
          setExpenditures(nextExps);
          refreshOperational();
        }}
        onNotify={notify}
      />
      {toast && (
        <div
          className={`fixed bottom-5 left-5 z-50 px-4 py-3 rounded-xl shadow-lg text-xs font-bold text-white ${
            toast.tone === 'err' ? 'bg-red-700' : 'bg-[#102A43]'
          }`}
        >
          {toast.msg}
        </div>
      )}
    </>
  );

  // Full-screen POS View (approved layout untouched!)
  if (activeView === 'pos') {
    const drawerItems =
      role === 'manager' ? [...MANAGER_SIDEBAR_ITEMS, ...OPERATIONAL_LINKS] : CASHIER_NAV_ITEMS;
    return (
      <div className="h-screen w-full overflow-hidden">
        <PosView
          role={role}
          categories={categories}
          items={items}
          invoices={invoices}
          tables={tables}
          divide100={printSettings.currencyDivide100}
          nextInvoiceNo={nextInvoiceNo}
          initialTableName={pendingTableName}
          onClearInitialTable={() => setPendingTableName(null)}
          onOpenNavDrawer={() => setNavDrawerOpen(true)}
          onOpenInputs={() => setInputsModalOpen(true)}
          onInvoiceCreated={(_inv, jobs) => {
            refreshOperational();
            if (jobs[0] && jobs[0].status === 'preview_only') {
              setPreviewJob(jobs[0]);
            }
          }}
          onRefreshInvoices={refreshOperational}
          onOpenPrintPreview={(job) => setPreviewJob(job)}
          onNotify={notify}
        />

        {navDrawerOpen && (
          <div className="fixed inset-0 z-50 flex">
            <div className="fixed inset-0 bg-slate-900/50" onClick={() => setNavDrawerOpen(false)} />
            <nav className="relative z-10 w-64 bg-[#102A43] text-white h-full p-4 flex flex-col gap-1 shadow-2xl overflow-y-auto">
              <div className="flex items-center justify-between pb-3 mb-2 border-b border-slate-700 shrink-0">
                <div className="flex items-center gap-2.5">
                  <BrandMark className="w-8 h-8" />
                  <span className="font-display text-base font-bold">
                    {role === 'manager' ? 'لوحة الإدارة' : printSettings.restaurantName || 'عالم الفواكه'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setNavDrawerOpen(false)}
                  className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
                >
                  ✕
                </button>
              </div>

              {drawerItems.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => navigateTo(item.key)}
                    className={`h-10 px-3 rounded-xl text-xs font-bold flex items-center gap-2.5 shrink-0 transition-colors ${
                      active ? 'bg-sky-600 text-white' : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={handleLogout}
                className="mt-4 h-10 px-3 rounded-xl bg-red-600/80 hover:bg-red-600 text-white text-xs font-bold flex items-center justify-center gap-2 shrink-0"
              >
                <LogOut className="w-4 h-4" />
                <span>تسجيل الخروج</span>
              </button>
            </nav>
          </div>
        )}

        {sharedOverlays}
      </div>
    );
  }

  // Manager Shell: exact 15-item collapsible RTL sidebar (لوحة الإدارة) matching screenshot
  if (role === 'manager') {
    const renderSidebarNav = (collapsed: boolean) => (
      <div className="flex flex-col h-full">
        {/* Sidebar Header */}
        <div className="h-16 px-3 bg-[#0B2034] border-b border-slate-700/60 flex items-center justify-between gap-2 shrink-0">
          {!collapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-sky-500/20 flex items-center justify-center shrink-0">
                <BarChart3 className="w-5 h-5 text-emerald-400" />
              </div>
              <span className="font-display text-base font-bold text-white truncate">لوحة الإدارة</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="hidden lg:flex w-8 h-8 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 items-center justify-center shrink-0"
            title={collapsed ? 'توسيع القائمة' : 'طي القائمة'}
          >
            {collapsed ? <PanelRightOpen className="w-4 h-4" /> : <PanelRightClose className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(false)}
            className="lg:hidden w-8 h-8 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Exact 15 Manager Items */}
        <nav className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {MANAGER_SIDEBAR_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => navigateTo(item.key)}
                title={collapsed ? item.label : undefined}
                className={`w-full h-10 px-3 rounded-xl text-xs font-bold flex items-center ${
                  collapsed ? 'justify-center' : 'justify-start gap-3'
                } transition-colors ${
                  active
                    ? 'bg-[#102A43] text-white shadow-sm'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-[#102A43]'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-sky-300' : 'text-slate-500'}`} />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}

          {/* Secondary Operational Links */}
          <div className="my-3 border-t border-slate-200 pt-2 space-y-0.5">
            {!collapsed && (
              <div className="px-3 pb-1 text-[10px] font-bold text-slate-400">شاشات التشغيل</div>
            )}
            {OPERATIONAL_LINKS.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => navigateTo(item.key)}
                  title={collapsed ? item.label : undefined}
                  className={`w-full h-9 px-3 rounded-xl text-xs font-bold flex items-center ${
                    collapsed ? 'justify-center' : 'justify-start gap-3'
                  } transition-colors ${
                    active
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:bg-teal-50 hover:text-teal-900'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-teal-700'}`} />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </button>
              );
            })}
          </div>
        </nav>

        {/* Footer Logout */}
        <div className="p-2 border-t border-slate-200 shrink-0">
          <button
            type="button"
            onClick={handleLogout}
            title={collapsed ? 'خروج' : undefined}
            className={`w-full h-10 px-3 rounded-xl text-xs font-bold text-red-700 hover:bg-red-50 flex items-center ${
              collapsed ? 'justify-center' : 'justify-start gap-3'
            }`}
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!collapsed && <span>تسجيل الخروج</span>}
          </button>
        </div>
      </div>
    );

    return (
      <div className="min-h-screen bg-slate-50 flex">
        {/* Desktop RTL Right Sidebar */}
        <aside
          className={`hidden lg:flex flex-col bg-white border-l border-slate-200 sticky top-0 h-screen shrink-0 transition-all duration-200 ${
            sidebarCollapsed ? 'w-[72px]' : 'w-60'
          }`}
        >
          {renderSidebarNav(sidebarCollapsed)}
        </aside>

        {/* Mobile Drawer */}
        {mobileSidebarOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileSidebarOpen(false)} />
            <aside className="relative z-10 w-64 bg-white h-full shadow-2xl">
              {renderSidebarNav(false)}
            </aside>
          </div>
        )}

        {/* Content Column */}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-3 sticky top-0 z-30">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(true)}
                className="lg:hidden w-9 h-9 rounded-lg border border-slate-300 flex items-center justify-center text-slate-700"
              >
                <Menu className="w-5 h-5" />
              </button>
              <BrandMark className="w-7 h-7 shrink-0" />
              <div className="min-w-0">
                <div className="font-display text-base font-bold text-[#102A43] truncate leading-tight">
                  {currentViewTitle}
                </div>
                <div className="text-[11px] text-slate-500 truncate">
                  {printSettings.restaurantName || 'عالم الفواكه'} · الإدارة
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="hidden md:block">
                <PWAInstallButton compact />
              </div>
              <button
                type="button"
                onClick={() => setInputsModalOpen(true)}
                title="ترحيل ومشتريات ومصروفات"
                className="h-9 px-3 rounded-lg bg-gradient-to-br from-[#0f766e] to-[#0b5f59] hover:brightness-110 border border-teal-700/40 text-white text-xs font-extrabold whitespace-nowrap flex items-center gap-1 transition-all"
              >
                📥 مدخلات
              </button>
              <button
                type="button"
                onClick={() => setActiveView('pos')}
                className="hidden sm:flex h-9 px-3 border border-slate-300 hover:bg-slate-100 text-slate-800 rounded-lg text-xs font-bold items-center gap-1.5 whitespace-nowrap"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>نقطة البيع</span>
              </button>
            </div>
          </header>

          <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
            {renderActiveContent()}
          </main>
        </div>

        {sharedOverlays}
      </div>
    );
  }

  // Cashier Shell (clean horizontal header preserved)
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
        <div className="flex items-center gap-3 shrink-0">
          <BrandMark className="w-8 h-8" />
          <span className="font-display text-lg font-bold text-[#102A43] whitespace-nowrap">
            {printSettings.restaurantName || 'عالم الفواكه'}
          </span>
        </div>

        <nav className="flex items-center gap-1 overflow-x-auto">
          {CASHIER_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveView(item.key)}
                className={`h-10 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  active ? 'bg-[#102A43] text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden lg:block">
            <PWAInstallButton compact />
          </div>
          <button
            type="button"
            onClick={() => setInputsModalOpen(true)}
            title="ترحيل ومشتريات ومصروفات"
            className="h-9 px-3 rounded-lg bg-gradient-to-br from-[#0f766e] to-[#0b5f59] hover:brightness-110 border border-teal-700/40 text-white text-xs font-extrabold whitespace-nowrap flex items-center gap-1 transition-all"
          >
            📥 مدخلات
          </button>
          <span className="hidden md:inline text-xs font-bold text-slate-600 whitespace-nowrap">
            الكاشير · {cashierShiftLabel}
          </span>
          <button
            type="button"
            onClick={handleLogout}
            className="h-9 px-3 border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>خروج</span>
          </button>
        </div>
      </header>

      <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
        {renderActiveContent()}
      </main>

      {sharedOverlays}
    </div>
  );
}
