import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from './sqliteAdapter.ts';
import {
  type AuditLogRecord,
  type CashierSession,
  type Category,
  type ContractInstallment,
  type ContractItem,
  type ContractRecord,
  type CustomerPaymentEntry,
  type CustomerRecord,
  type CustomerType,
  type DeliveryAgent,
  type DeliveryInfo,
  type DiningTable,
  type EmployeeLogEntry,
  type EmployeeRecord,
  type InventoryLogEntry,
  type InventoryMaterial,
  type InvoiceLine,
  type InvoiceRecord,
  type LoyaltyLedgerEntry,
  type LoyaltySettings,
  type MenuItem,
  type PrintJobRecord,
  type PrintSettings,
  type ShiftHistoryEntry,
  type SupplierRecord,
  type UserRole,
  businessDay,
  isUsableRestaurantMaterial,
  isWarehouseMaterial,
} from '../src/shared/domain.ts';
import { DEFAULT_RECEIPT_COLS, DEFAULT_RECEIPT_FONTS } from '../src/shared/receiptFormat.ts';

const DB_PATH = path.resolve(
  process.env.ALFA_DB_PATH || path.join(process.cwd(), 'data', 'alfaprosys.db')
);

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = openDatabase(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = FULL');
db.pragma('busy_timeout = 5000');
db.pragma('wal_autocheckpoint = 100');
db.pragma('temp_store = MEMORY');
db.pragma('foreign_keys = ON');

export const BACKUP_DIR = path.join(path.dirname(DB_PATH), 'backups');
fs.mkdirSync(BACKUP_DIR, { recursive: true });

export const DEFAULT_PRINTERS: PrintSettings['printers'] = [
  {
    id: 'prt_rongta_cashier',
    name: 'طابعة الكاشير — RONGTA 80mm 2',
    type: 'os',
    target: 'RONGTA 80mm 2',
    paperWidth: '80mm',
    copies: 1,
    autoCut: true,
    openDrawer: true,
    enabled: true,
    notes: 'الاسم الشبكي البديل: \\\\SERVER\\RONGTA 80mm 2 أو RONGTA80mm2 (RP80:Roll)',
  },
  {
    id: 'prt_rongta_kitchen',
    name: 'طابعة المطبخ — RONGTA 80mm Series Printer',
    type: 'os',
    target: 'RONGTA 80mm Series Printer',
    paperWidth: '80mm',
    copies: 1,
    autoCut: true,
    openDrawer: false,
    enabled: true,
    notes: 'الاسم الشبكي البديل: \\\\SERVER\\RONGTA 80mm Series Printer أو RONGTA80mm1 (RP80:Roll)',
  },
];

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  printers: DEFAULT_PRINTERS.map((p) => ({ ...p })),
  roles: {
    cashier: 'prt_rongta_cashier',
    kitchen: 'prt_rongta_kitchen',
    reports: 'prt_rongta_cashier',
  },
  autoAfterSale: true,
  kitchenCopy: true,
  restaurantName: 'عالم الفواكه',
  descriptionLine: '',
  addressLine: 'قسيم الحريري',
  phone: '0983831671',
  footerTitle: '',
  thankYou: 'شكرا لزيارتكم',
  widthMm: 72,
  minHeightMm: 150,
  fonts: { ...DEFAULT_RECEIPT_FONTS },
  cols: { ...DEFAULT_RECEIPT_COLS },
  showOrderNo: true,
  showDate: true,
  showCustomer: true,
  showNotes: true,
  showDrawCode: false,
  feedLines: 3,
  currencyDivide100: false,
};

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT '🍽️',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      category_id TEXT NOT NULL,
      category_name TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      base_name TEXT,
      family TEXT,
      option_name TEXT,
      variant TEXT,
      variant_clean TEXT,
      price REAL NOT NULL DEFAULT 0,
      cost_mode TEXT,
      cost_manual REAL,
      image_url TEXT,
      barcode TEXT,
      is_available INTEGER NOT NULL DEFAULT 1,
      item_order INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      unit TEXT,
      track_weight INTEGER NOT NULL DEFAULT 0,
      raw_json TEXT
    );

    CREATE TABLE IF NOT EXISTS inventory_materials (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      unit TEXT NOT NULL DEFAULT '',
      qty REAL NOT NULL DEFAULT 0,
      min_qty REAL NOT NULL DEFAULT 0,
      cost_per_unit REAL NOT NULL DEFAULT 0,
      loaves_per_bundle REAL,
      trackable INTEGER NOT NULL DEFAULT 1,
      recipe_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS inventory_log (
      id TEXT PRIMARY KEY,
      material_id TEXT NOT NULL,
      date TEXT NOT NULL,
      type TEXT NOT NULL,
      qty REAL NOT NULL DEFAULT 0,
      note TEXT,
      auto INTEGER NOT NULL DEFAULT 0,
      created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS material_purchases (
      id TEXT PRIMARY KEY,
      date TEXT NOT NULL,
      material_id TEXT,
      material_name TEXT NOT NULL,
      qty REAL NOT NULL DEFAULT 0,
      unit TEXT,
      unit_cost REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      supplier_name TEXT,
      note TEXT,
      created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS expenditures (
      id TEXT PRIMARY KEY,
      date TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'عام',
      amount REAL NOT NULL DEFAULT 0,
      note TEXT,
      shift_key TEXT,
      cashier_key TEXT,
      created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS daily_counters (
      day TEXT PRIMARY KEY,
      last_no INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      no INTEGER NOT NULL,
      print_no INTEGER,
      date TEXT NOT NULL,
      time TEXT NOT NULL,
      created_at TEXT NOT NULL,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      payment_status TEXT NOT NULL,
      pay_type TEXT NOT NULL,
      invoice_tag TEXT DEFAULT '',
      subtotal REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      courtesy_discount REAL NOT NULL DEFAULT 0,
      service_delivery REAL NOT NULL DEFAULT 0,
      service_table REAL NOT NULL DEFAULT 0,
      service_hall REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      table_no TEXT,
      customer_id TEXT,
      customer_name TEXT,
      customer_phone TEXT,
      customer_address TEXT,
      notes TEXT,
      cashier TEXT NOT NULL,
      cashier_key TEXT NOT NULL,
      shift_kind TEXT NOT NULL,
      shift_key TEXT NOT NULL,
      draw_code TEXT,
      kitchen_status TEXT NOT NULL DEFAULT 'pending',
      is_online INTEGER NOT NULL DEFAULT 0,
      stock_applied INTEGER NOT NULL DEFAULT 1,
      items_json TEXT NOT NULL DEFAULT '[]',
      payment_history_json TEXT NOT NULL DEFAULT '[]',
      modifications_json TEXT NOT NULL DEFAULT '[]',
      edit_logs_json TEXT NOT NULL DEFAULT '[]',
      pending_reason TEXT,
      cancel_reason TEXT,
      cancel_items_json TEXT,
      delivery_info_json TEXT,
      cancelled_at TEXT,
      modified_at TEXT,
      last_kitchen_print TEXT,
      printed_at TEXT,
      print_count INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS delivery_agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'employee',
      phone TEXT NOT NULL DEFAULT '',
      fee_per_trip REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS dining_tables (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      zone TEXT NOT NULL DEFAULT 'الصالة الرئيسية',
      seats INTEGER NOT NULL DEFAULT 4,
      status TEXT NOT NULL DEFAULT 'available',
      current_invoice_id TEXT,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      address TEXT,
      balance REAL NOT NULL DEFAULT 0,
      loyalty_points INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      category TEXT,
      balance REAL NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS employees (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'موظف',
      phone TEXT,
      salary REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      actor TEXT NOT NULL,
      role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity TEXT,
      entity_id TEXT,
      details_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_users (
      role TEXT PRIMARY KEY,
      salt TEXT NOT NULL,
      hash TEXT NOT NULL,
      iterations INTEGER NOT NULL DEFAULT 210000,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS print_jobs (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      printer_id TEXT,
      printer_name TEXT NOT NULL,
      printer_type TEXT NOT NULL,
      target TEXT NOT NULL,
      paper_width TEXT NOT NULL,
      status TEXT NOT NULL,
      invoice_no INTEGER,
      title TEXT NOT NULL,
      receipt_text TEXT NOT NULL,
      receipt_html TEXT NOT NULL,
      receipt_model_json TEXT,
      error TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cloud_outbox (
      id TEXT PRIMARY KEY,
      table_name TEXT NOT NULL,
      method TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS online_order_imports (
      external_id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL,
      imported_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shifts_history (
      id TEXT PRIMARY KEY,
      date TEXT NOT NULL,
      cashier TEXT NOT NULL,
      cashier_key TEXT NOT NULL DEFAULT '',
      shift_key TEXT NOT NULL DEFAULT '',
      shift_kind TEXT NOT NULL DEFAULT '',
      opened_at TEXT NOT NULL DEFAULT '',
      closed_at TEXT NOT NULL DEFAULT '',
      opening_cash REAL NOT NULL DEFAULT 0,
      sales_total REAL NOT NULL DEFAULT 0,
      invoices_count INTEGER NOT NULL DEFAULT 0,
      cancelled_count INTEGER NOT NULL DEFAULT 0,
      by_payment_json TEXT NOT NULL DEFAULT '{}',
      by_type_json TEXT NOT NULL DEFAULT '{}',
      expenditures REAL NOT NULL DEFAULT 0,
      expected_cash REAL NOT NULL DEFAULT 0,
      closing_cash REAL NOT NULL DEFAULT 0,
      difference REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      closed_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS loyalty_ledger (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      type TEXT NOT NULL,
      pts REAL NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contracts (
      id TEXT PRIMARY KEY,
      client_name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'monthly',
      status TEXT NOT NULL DEFAULT 'active',
      start_date TEXT NOT NULL DEFAULT '',
      end_date TEXT NOT NULL DEFAULT '',
      total_value REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      items_json TEXT NOT NULL DEFAULT '[]',
      installments_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );
  `);

  try {
    const cols = db.prepare('PRAGMA table_info(print_jobs)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'receipt_model_json')) {
      db.exec('ALTER TABLE print_jobs ADD COLUMN receipt_model_json TEXT');
    }
  } catch {
    // ignore if migration already applied
  }

  try {
    const invCols = db.prepare('PRAGMA table_info(invoices)').all() as Array<{ name: string }>;
    const existing = new Set(invCols.map((c) => c.name));
    const migrations: Array<[string, string]> = [
      ['stock_applied', 'ALTER TABLE invoices ADD COLUMN stock_applied INTEGER NOT NULL DEFAULT 1'],
      ['modifications_json', "ALTER TABLE invoices ADD COLUMN modifications_json TEXT NOT NULL DEFAULT '[]'"],
      ['edit_logs_json', "ALTER TABLE invoices ADD COLUMN edit_logs_json TEXT NOT NULL DEFAULT '[]'"],
      ['pending_reason', 'ALTER TABLE invoices ADD COLUMN pending_reason TEXT'],
      ['cancel_items_json', 'ALTER TABLE invoices ADD COLUMN cancel_items_json TEXT'],
      ['delivery_info_json', 'ALTER TABLE invoices ADD COLUMN delivery_info_json TEXT'],
      ['last_kitchen_print', 'ALTER TABLE invoices ADD COLUMN last_kitchen_print TEXT'],
    ];
    for (const [col, sql] of migrations) {
      if (!existing.has(col)) db.exec(sql);
    }
  } catch {
    // ignore if migration already applied
  }

  try {
    const custCols = db.prepare('PRAGMA table_info(customers)').all() as Array<{ name: string }>;
    const existingCust = new Set(custCols.map((c) => c.name));
    const custMigrations: Array<[string, string]> = [
      ['whatsapp', "ALTER TABLE customers ADD COLUMN whatsapp TEXT NOT NULL DEFAULT ''"],
      ['type', "ALTER TABLE customers ADD COLUMN type TEXT NOT NULL DEFAULT 'regular'"],
      ['credit_balance', 'ALTER TABLE customers ADD COLUMN credit_balance REAL NOT NULL DEFAULT 0'],
      ['next_due_date', "ALTER TABLE customers ADD COLUMN next_due_date TEXT NOT NULL DEFAULT ''"],
      ['source', "ALTER TABLE customers ADD COLUMN source TEXT NOT NULL DEFAULT ''"],
      ['payments_json', "ALTER TABLE customers ADD COLUMN payments_json TEXT NOT NULL DEFAULT '[]'"],
    ];
    for (const [col, sql] of custMigrations) {
      if (!existingCust.has(col)) db.exec(sql);
    }
  } catch {
    // ignore if migration already applied
  }

  try {
    const supCols = db.prepare('PRAGMA table_info(suppliers)').all() as Array<{ name: string }>;
    const existingSup = new Set(supCols.map((c) => c.name));
    if (!existingSup.has('materials')) {
      db.exec("ALTER TABLE suppliers ADD COLUMN materials TEXT NOT NULL DEFAULT ''");
    }
    if (!existingSup.has('previous_balance')) {
      db.exec('ALTER TABLE suppliers ADD COLUMN previous_balance REAL NOT NULL DEFAULT 0');
    }
  } catch {
    // ignore
  }

  try {
    const empCols = db.prepare('PRAGMA table_info(employees)').all() as Array<{ name: string }>;
    const existingEmp = new Set(empCols.map((c) => c.name));
    const empMigrations: Array<[string, string]> = [
      ['shift', "ALTER TABLE employees ADD COLUMN shift TEXT NOT NULL DEFAULT 'صباحية'"],
      ['salary_type', "ALTER TABLE employees ADD COLUMN salary_type TEXT NOT NULL DEFAULT 'monthly'"],
      ['notes', "ALTER TABLE employees ADD COLUMN notes TEXT NOT NULL DEFAULT ''"],
      ['logs_json', "ALTER TABLE employees ADD COLUMN logs_json TEXT NOT NULL DEFAULT '[]'"],
    ];
    for (const [col, sql] of empMigrations) {
      if (!existingEmp.has(col)) db.exec(sql);
    }
  } catch {
    // ignore
  }

  seedFromRealSnapshot();
  seedDefaultTablesIfEmpty();
  ensureDefaultPrintSettings();
}

function seedFromRealSnapshot(): void {
  const catCount = (db.prepare('SELECT COUNT(*) AS cnt FROM categories').get() as { cnt: number }).cnt;
  if (catCount > 0) return;

  const seedPath = path.resolve(process.cwd(), 'server', 'seed-data.json');
  if (!fs.existsSync(seedPath)) return;

  const raw = JSON.parse(fs.readFileSync(seedPath, 'utf8')) as {
    catalog?: { categories?: Array<Record<string, unknown>>; items?: Array<Record<string, unknown>> };
    business?: {
      inventory?: Array<Record<string, unknown>>;
      inventory_materials?: Array<Record<string, unknown>>;
      inventory_log?: Array<Record<string, unknown>>;
      material_purchases?: Array<Record<string, unknown>>;
    };
  };

  const insertCat = db.prepare(`
    INSERT OR IGNORE INTO categories (id, name, icon, sort_order, is_active)
    VALUES (?, ?, ?, ?, ?)
  `);

  const insertItem = db.prepare(`
    INSERT OR IGNORE INTO items (
      id, category_id, category_name, name, base_name, family, option_name,
      variant, variant_clean, price, cost_mode, cost_manual, image_url,
      barcode, is_available, item_order, sort_order, unit, track_weight, raw_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertMat = db.prepare(`
    INSERT OR IGNORE INTO inventory_materials (
      id, name, category, unit, qty, min_qty, cost_per_unit,
      loaves_per_bundle, trackable, recipe_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertLog = db.prepare(`
    INSERT OR IGNORE INTO inventory_log (
      id, material_id, date, type, qty, note, auto, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertPurchase = db.prepare(`
    INSERT OR IGNORE INTO material_purchases (
      id, date, material_id, material_name, qty, unit, unit_cost, total, supplier_name, note, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const tx = db.transaction(() => {
    const cats = raw.catalog?.categories || [];
    for (const c of cats) {
      insertCat.run(
        String(c.id),
        String(c.name || ''),
        String(c.icon || '🍽️'),
        Number(c.sort_order) || 0,
        c.is_active === false ? 0 : 1
      );
    }

    const items = raw.catalog?.items || [];
    for (const it of items) {
      insertItem.run(
        String(it.id),
        String(it.category_id || ''),
        String(it.category_name || ''),
        String(it.name || it.base_name || ''),
        it.base_name ? String(it.base_name) : null,
        it.family ? String(it.family) : null,
        it.option_name ? String(it.option_name) : null,
        it.variant ? String(it.variant) : null,
        it.variant_clean ? String(it.variant_clean) : null,
        Number(it.price) || 0,
        it.cost_mode ? String(it.cost_mode) : null,
        it.cost_manual != null ? Number(it.cost_manual) : null,
        it.image_url ? String(it.image_url) : null,
        it.barcode ? String(it.barcode) : null,
        it.is_available === false ? 0 : 1,
        Number(it.item_order ?? it.sort_order ?? 0),
        Number(it.sort_order ?? it.item_order ?? 0),
        it.unit ? String(it.unit) : null,
        it.track_weight ? 1 : 0,
        JSON.stringify(it)
      );
    }

    const mats = raw.business?.inventory || raw.business?.inventory_materials || [];
    for (const m of mats) {
      const cat = String(m.category || '');
      const id = String(m.id);
      const isWh = /^مستودع\s*-/.test(cat) || id.startsWith('wh_');
      const trackable = isWh ? 0 : m.trackable === false ? 0 : 1;
      insertMat.run(
        id,
        String(m.name || ''),
        cat,
        String(m.unit || ''),
        Number(m.qty) || 0,
        Number(m.min_qty) || 0,
        Number(m.cost_per_unit) || 0,
        m.loaves_per_bundle != null ? Number(m.loaves_per_bundle) : null,
        trackable,
        JSON.stringify(Array.isArray(m.recipe) ? m.recipe : []),
        m.updated_at ? String(m.updated_at) : new Date().toISOString()
      );
    }

    const logs = raw.business?.inventory_log || [];
    for (const l of logs) {
      insertLog.run(
        String(l.id || `il_${crypto.randomUUID()}`),
        String(l.material_id || l.item_id || ''),
        String(l.date || businessDay()),
        String(l.type || 'adjust'),
        Number(l.qty) || 0,
        l.note ? String(l.note) : '',
        l.auto ? 1 : 0,
        l.created_at ? String(l.created_at) : new Date().toISOString()
      );
    }

    const purchases = raw.business?.material_purchases || [];
    for (const p of purchases) {
      insertPurchase.run(
        String(p.id || `mp_${crypto.randomUUID()}`),
        String(p.date || businessDay()),
        p.material_id ? String(p.material_id) : null,
        String(p.material_name || p.name || 'مادة'),
        Number(p.qty) || 0,
        p.unit ? String(p.unit) : null,
        Number(p.unit_cost ?? p.price ?? 0),
        Number(p.total ?? (Number(p.qty) || 0) * (Number(p.unit_cost) || 0)),
        p.supplier_name ? String(p.supplier_name) : null,
        p.note ? String(p.note) : '',
        p.created_at ? String(p.created_at) : new Date().toISOString()
      );
    }
  });

  tx();
}

function seedDefaultTablesIfEmpty(): void {
  const cnt = (db.prepare('SELECT COUNT(*) AS cnt FROM dining_tables').get() as { cnt: number }).cnt;
  if (cnt > 0) return;
  const ins = db.prepare(`
    INSERT INTO dining_tables (id, name, zone, seats, status, updated_at)
    VALUES (?, ?, ?, ?, 'available', ?)
  `);
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    for (let i = 1; i <= 12; i++) {
      ins.run(
        `tbl_${i}`,
        `طاولة ${i}`,
        i <= 8 ? 'الصالة الرئيسية' : 'التراس الخارجي',
        i <= 4 ? 4 : i <= 8 ? 6 : 4,
        now
      );
    }
  });
  tx();
}

function ensureDefaultPrintSettings(): void {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('print_settings') as
    | { value_json: string }
    | undefined;
  if (!row) {
    db.prepare('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
      'print_settings',
      JSON.stringify(DEFAULT_PRINT_SETTINGS),
      new Date().toISOString()
    );
    return;
  }
  try {
    const parsed = JSON.parse(row.value_json) as Partial<PrintSettings>;
    let changed = false;
    if (parsed.showDrawCode !== false) {
      parsed.showDrawCode = false;
      changed = true;
    }
    if (!Array.isArray(parsed.printers) || parsed.printers.length === 0) {
      parsed.printers = DEFAULT_PRINTERS.map((p) => ({ ...p }));
      parsed.roles = {
        cashier: 'prt_rongta_cashier',
        kitchen: 'prt_rongta_kitchen',
        reports: 'prt_rongta_cashier',
      };
      changed = true;
    }
    if (changed) {
      db.prepare('UPDATE settings SET value_json = ?, updated_at = ? WHERE key = ?').run(
        JSON.stringify(parsed),
        new Date().toISOString(),
        'print_settings'
      );
    }
  } catch {
    // ignore malformed existing settings
  }
}

/* ── Authentication helpers (PBKDF2-SHA256) ── */
export function hashPin(pin: string): { salt: string; hash: string; iterations: number } {
  const salt = crypto.randomBytes(16).toString('hex');
  const iterations = 210000;
  const hash = crypto.pbkdf2Sync(Buffer.from(pin, 'utf8'), Buffer.from(salt, 'hex'), iterations, 32, 'sha256').toString('hex');
  return { salt, hash, iterations };
}

export function verifyPinHash(pin: string, salt: string, expectedHex: string, iterations: number): boolean {
  const actual = crypto.pbkdf2Sync(
    Buffer.from(pin, 'utf8'),
    Buffer.from(salt, 'hex'),
    iterations || 210000,
    32,
    'sha256'
  );
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function hasAuthConfigured(): boolean {
  if (process.env.ALFA_MANAGER_PIN) return true;
  const row = db.prepare('SELECT role FROM auth_users WHERE role = ?').get('manager');
  return Boolean(row);
}

export function setAuthPin(role: UserRole, pin: string): void {
  const { salt, hash, iterations } = hashPin(pin);
  db.prepare(`
    INSERT INTO auth_users (role, salt, hash, iterations, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(role) DO UPDATE SET salt = excluded.salt, hash = excluded.hash, iterations = excluded.iterations, updated_at = excluded.updated_at
  `).run(role, salt, hash, iterations, new Date().toISOString());
}

export function verifyRolePin(role: UserRole, pin: string): boolean {
  const envPin = role === 'manager' ? process.env.ALFA_MANAGER_PIN : process.env.ALFA_CASHIER_PIN;
  if (envPin) {
    const a = Buffer.from(pin, 'utf8');
    const b = Buffer.from(envPin, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  const row = db.prepare('SELECT salt, hash, iterations FROM auth_users WHERE role = ?').get(role) as
    | { salt: string; hash: string; iterations: number }
    | undefined;
  if (!row) return false;
  return verifyPinHash(pin, row.salt, row.hash, row.iterations);
}

export function createSession(role: UserRole): { token: string; expiresAt: number } {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const expiresAt = now + 8 * 60 * 60 * 1000;
  db.prepare('INSERT INTO sessions (token, role, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    token,
    role,
    now,
    expiresAt
  );
  return { token, expiresAt };
}

export function getSessionRole(token: string | undefined | null): UserRole | null {
  if (!token) return null;
  const row = db.prepare('SELECT role, expires_at FROM sessions WHERE token = ?').get(token) as
    | { role: UserRole; expires_at: number }
    | undefined;
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return row.role;
}

export function deleteSession(token: string | undefined | null): void {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

/* ── Settings ── */
export function getPrintSettings(): PrintSettings {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('print_settings') as
    | { value_json: string }
    | undefined;
  if (!row) return DEFAULT_PRINT_SETTINGS;
  try {
    const parsed = JSON.parse(row.value_json) as Partial<PrintSettings>;
    return {
      ...DEFAULT_PRINT_SETTINGS,
      ...parsed,
      printers: Array.isArray(parsed.printers) ? parsed.printers : [],
      roles: { ...DEFAULT_PRINT_SETTINGS.roles, ...(parsed.roles || {}) },
      fonts: { ...DEFAULT_RECEIPT_FONTS, ...(parsed.fonts || {}) },
      cols: { ...DEFAULT_RECEIPT_COLS, ...(parsed.cols || {}) },
    };
  } catch {
    return DEFAULT_PRINT_SETTINGS;
  }
}

export function savePrintSettings(next: PrintSettings): PrintSettings {
  db.prepare(`
    INSERT INTO settings (key, value_json, updated_at)
    VALUES ('print_settings', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).run(JSON.stringify(next), new Date().toISOString());
  return next;
}

/* ── Audit log ── */
export function writeAudit(actor: string, role: string, action: string, entity?: string, entityId?: string, details?: unknown): void {
  db.prepare(`
    INSERT INTO audit_log (id, actor, role, action, entity, entity_id, details_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `aud_${crypto.randomUUID()}`,
    actor,
    role,
    action,
    entity || null,
    entityId || null,
    details !== undefined ? JSON.stringify(details) : null,
    new Date().toISOString()
  );
}

/* ── Catalog ── */
export function listCategories(): Category[] {
  const rows = db.prepare('SELECT id, name, icon, sort_order, is_active FROM categories ORDER BY sort_order ASC, name ASC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    icon: String(r.icon),
    sort_order: Number(r.sort_order),
    is_active: Boolean(r.is_active),
  }));
}

export function listMenuItems(): MenuItem[] {
  const rows = db.prepare('SELECT * FROM items ORDER BY item_order ASC, sort_order ASC, name ASC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    category_id: String(r.category_id),
    category_name: String(r.category_name || ''),
    name: String(r.name),
    base_name: r.base_name ? String(r.base_name) : undefined,
    family: r.family ? String(r.family) : undefined,
    option_name: r.option_name ? String(r.option_name) : undefined,
    variant: r.variant ? String(r.variant) : undefined,
    variant_clean: r.variant_clean ? String(r.variant_clean) : undefined,
    price: Number(r.price) || 0,
    cost_mode: r.cost_mode === 'manual' ? 'manual' : 'auto',
    cost_manual: r.cost_manual != null ? Number(r.cost_manual) : undefined,
    image_url: r.image_url ? String(r.image_url) : null,
    barcode: r.barcode ? String(r.barcode) : null,
    is_available: Boolean(r.is_available),
    item_order: Number(r.item_order) || 0,
    sort_order: Number(r.sort_order) || 0,
    unit: r.unit ? String(r.unit) : undefined,
    track_weight: Boolean(r.track_weight),
  }));
}

/* ── Inventory & Stock deduction ── */
export function listMaterials(): InventoryMaterial[] {
  const rows = db.prepare('SELECT * FROM inventory_materials ORDER BY category ASC, name ASC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => {
    let recipe = [];
    try {
      recipe = JSON.parse(String(r.recipe_json || '[]'));
    } catch {
      recipe = [];
    }
    return {
      id: String(r.id),
      name: String(r.name),
      category: String(r.category || ''),
      unit: String(r.unit || ''),
      qty: Number(r.qty) || 0,
      min_qty: Number(r.min_qty) || 0,
      cost_per_unit: Number(r.cost_per_unit) || 0,
      loaves_per_bundle: r.loaves_per_bundle != null ? Number(r.loaves_per_bundle) : null,
      trackable: Boolean(r.trackable),
      recipe: Array.isArray(recipe) ? recipe : [],
      updated_at: r.updated_at ? String(r.updated_at) : undefined,
    };
  });
}

export function listInventoryLogs(limit = 200): InventoryLogEntry[] {
  const rows = db
    .prepare('SELECT * FROM inventory_log ORDER BY created_at DESC, date DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    material_id: String(r.material_id),
    date: String(r.date),
    type: String(r.type) as InventoryLogEntry['type'],
    qty: Number(r.qty) || 0,
    note: r.note ? String(r.note) : '',
    auto: Boolean(r.auto),
    created_at: r.created_at ? String(r.created_at) : undefined,
  }));
}

export function applyStockDeltaForLines(lines: InvoiceLine[], direction: -1 | 1, day: string, reason: string): void {
  const mats = listMaterials().filter((m) => isUsableRestaurantMaterial(m) && (m.recipe?.length || 0) > 0);
  if (!mats.length) return;
  const needed = new Map<string, number>();

  for (const line of lines) {
    if (line.offer_disc || line.is_service || !line.qty) continue;
    const itemId = String(line.item_id || line.id || '');
    if (!itemId) continue;
    for (const mat of mats) {
      for (const rec of mat.recipe || []) {
        if (String(rec.item_id) !== itemId) continue;
        let amount = (Number(rec.qty) || 0) * Number(line.qty);
        const extra = Math.max(0, Math.floor(Number(line.extra_units) || 0));
        if (extra && /دبوس\s*دجاج/.test(mat.name) && /دبوس/.test(line.name)) {
          amount += extra * Number(line.qty);
        }
        needed.set(mat.id, (needed.get(mat.id) || 0) + amount);
      }
    }
  }

  const updateMat = db.prepare('UPDATE inventory_materials SET qty = ?, updated_at = ? WHERE id = ?');
  const insertLog = db.prepare(`
    INSERT INTO inventory_log (id, material_id, date, type, qty, note, auto, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?)
  `);
  const now = new Date().toISOString();

  for (const [matId, delta] of needed.entries()) {
    if (!delta) continue;
    const mat = mats.find((m) => m.id === matId);
    if (!mat || isWarehouseMaterial(mat)) continue;
    const nextQty = direction < 0 ? Math.max(0, mat.qty - delta) : mat.qty + delta;
    updateMat.run(Number(nextQty.toFixed(4)), now, matId);
    insertLog.run(
      `il_${crypto.randomUUID()}`,
      matId,
      day,
      direction < 0 ? 'out' : 'in',
      Number(delta.toFixed(4)),
      reason,
      now
    );
  }
}

export function logWasteForLines(lines: InvoiceLine[], day: string, reason: string): void {
  const mats = listMaterials().filter((m) => isUsableRestaurantMaterial(m) && (m.recipe?.length || 0) > 0);
  if (!mats.length || !lines.length) return;
  const insertLog = db.prepare(`
    INSERT INTO inventory_log (id, material_id, date, type, qty, note, auto, created_at)
    VALUES (?, ?, ?, 'waste', ?, ?, 1, ?)
  `);
  const now = new Date().toISOString();
  for (const line of lines) {
    if (line.is_service || !line.qty) continue;
    const itemId = String(line.item_id || line.id || '');
    if (!itemId) continue;
    for (const mat of mats) {
      for (const rec of mat.recipe || []) {
        if (String(rec.item_id) !== itemId) continue;
        const amount = (Number(rec.qty) || 0) * Number(line.qty);
        if (amount <= 0) continue;
        insertLog.run(
          `il_${crypto.randomUUID()}`,
          mat.id,
          day,
          Number(amount.toFixed(4)),
          `${reason} — ${line.name}`,
          now
        );
      }
    }
  }
}

/* ── Atomic Daily Invoice Counter (replaces port 8787 service) ── */
export function nextDailyInvoiceNumber(day: string): number {
  db.prepare(`
    INSERT INTO daily_counters (day, last_no) VALUES (?, 1)
    ON CONFLICT(day) DO UPDATE SET last_no = last_no + 1
  `).run(day);
  const row = db.prepare('SELECT last_no FROM daily_counters WHERE day = ?').get(day) as { last_no: number };
  return row.last_no;
}

/* ── Invoices ── */
function mapInvoiceRow(r: Record<string, unknown>): InvoiceRecord {
  let items: InvoiceLine[] = [];
  let paymentHistory = [];
  let modifications = [];
  let editLogs = [];
  let cancelItems: Record<string, string> | undefined;
  let deliveryInfo: DeliveryInfo | undefined;
  try {
    items = JSON.parse(String(r.items_json || '[]'));
  } catch {
    items = [];
  }
  try {
    paymentHistory = JSON.parse(String(r.payment_history_json || '[]'));
  } catch {
    paymentHistory = [];
  }
  try {
    modifications = JSON.parse(String(r.modifications_json || '[]'));
  } catch {
    modifications = [];
  }
  try {
    editLogs = JSON.parse(String(r.edit_logs_json || '[]'));
  } catch {
    editLogs = [];
  }
  try {
    cancelItems = r.cancel_items_json ? JSON.parse(String(r.cancel_items_json)) : undefined;
  } catch {
    cancelItems = undefined;
  }
  try {
    deliveryInfo = r.delivery_info_json ? (JSON.parse(String(r.delivery_info_json)) as DeliveryInfo) : undefined;
  } catch {
    deliveryInfo = undefined;
  }
  return {
    id: String(r.id),
    no: Number(r.no),
    print_no: r.print_no != null ? Number(r.print_no) : Number(r.no),
    date: String(r.date),
    time: String(r.time),
    created_at: String(r.created_at),
    type: String(r.type) as InvoiceRecord['type'],
    status: String(r.status) as InvoiceRecord['status'],
    payment_status: String(r.payment_status) as InvoiceRecord['payment_status'],
    pay_type: String(r.pay_type) as InvoiceRecord['pay_type'],
    invoice_tag: (String(r.invoice_tag || '') as InvoiceRecord['invoice_tag']) || '',
    subtotal: Number(r.subtotal) || 0,
    discount: Number(r.discount) || 0,
    courtesy_discount: Number(r.courtesy_discount) || 0,
    service_delivery: Number(r.service_delivery) || 0,
    service_table: Number(r.service_table) || 0,
    service_hall: Number(r.service_hall) || 0,
    total: Number(r.total) || 0,
    paid_amount: Number(r.paid_amount) || 0,
    table_no: r.table_no ? String(r.table_no) : null,
    customer_id: r.customer_id ? String(r.customer_id) : null,
    customer_name: r.customer_name ? String(r.customer_name) : '',
    customer_phone: r.customer_phone ? String(r.customer_phone) : '',
    customer_address: r.customer_address ? String(r.customer_address) : '',
    notes: r.notes ? String(r.notes) : '',
    cashier: String(r.cashier),
    cashier_key: String(r.cashier_key) as InvoiceRecord['cashier_key'],
    shift_kind: String(r.shift_kind) as InvoiceRecord['shift_kind'],
    shift_key: String(r.shift_key),
    draw_code: r.draw_code ? String(r.draw_code) : undefined,
    kitchen_status: (String(r.kitchen_status || 'pending') as InvoiceRecord['kitchen_status']),
    is_online: Boolean(r.is_online),
    stock_applied: r.stock_applied == null ? true : Boolean(r.stock_applied),
    items,
    payment_history: paymentHistory,
    modifications: Array.isArray(modifications) ? modifications : [],
    edit_logs: Array.isArray(editLogs) ? editLogs : [],
    pending_reason: r.pending_reason ? String(r.pending_reason) : undefined,
    cancel_reason: r.cancel_reason ? String(r.cancel_reason) : undefined,
    cancel_items: cancelItems,
    cancelled_at: r.cancelled_at ? String(r.cancelled_at) : undefined,
    modified_at: r.modified_at ? String(r.modified_at) : undefined,
    last_kitchen_print: r.last_kitchen_print ? String(r.last_kitchen_print) : undefined,
    printed_at: r.printed_at ? String(r.printed_at) : undefined,
    print_count: Number(r.print_count) || 1,
    delivery_info: deliveryInfo,
  };
}

export function listInvoices(dayFilter?: string): InvoiceRecord[] {
  if (dayFilter && /^\d{4}-\d{2}-\d{2}$/.test(dayFilter)) {
    const rows = db
      .prepare('SELECT * FROM invoices WHERE date = ? ORDER BY no DESC, created_at DESC')
      .all(dayFilter) as Array<Record<string, unknown>>;
    return rows.map(mapInvoiceRow);
  }
  const rows = db
    .prepare('SELECT * FROM invoices ORDER BY date DESC, no DESC, created_at DESC LIMIT 300')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapInvoiceRow);
}

export function getInvoiceById(id: string): InvoiceRecord | null {
  const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapInvoiceRow(row) : null;
}

/* ── Tables ── */
export function listTables(): DiningTable[] {
  const rows = db.prepare('SELECT * FROM dining_tables ORDER BY zone ASC, name ASC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    zone: String(r.zone),
    seats: Number(r.seats) || 4,
    status: String(r.status) as DiningTable['status'],
    current_invoice_id: r.current_invoice_id ? String(r.current_invoice_id) : null,
    updated_at: r.updated_at ? String(r.updated_at) : undefined,
  }));
}

/* ── Delivery Agents ── */
function mapDeliveryAgentRow(r: Record<string, unknown>): DeliveryAgent {
  return {
    id: String(r.id),
    name: String(r.name),
    type: r.type === 'company' ? 'company' : 'employee',
    phone: String(r.phone || ''),
    fee_per_trip: Number(r.fee_per_trip) || 0,
    notes: String(r.notes || ''),
    is_active: Boolean(r.is_active),
    created_at: r.created_at ? String(r.created_at) : undefined,
  };
}

export function listDeliveryAgents(): DeliveryAgent[] {
  const rows = db
    .prepare('SELECT * FROM delivery_agents ORDER BY is_active DESC, type ASC, name ASC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapDeliveryAgentRow);
}

export function getDeliveryAgentById(id: string): DeliveryAgent | null {
  const row = db.prepare('SELECT * FROM delivery_agents WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapDeliveryAgentRow(row) : null;
}

/* ── Print jobs ── */
export function savePrintJob(job: PrintJobRecord): PrintJobRecord {
  db.prepare(`
    INSERT INTO print_jobs (
      id, role, printer_id, printer_name, printer_type, target, paper_width,
      status, invoice_no, title, receipt_text, receipt_html, receipt_model_json, error, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    job.id,
    job.role,
    job.printer_id,
    job.printer_name,
    job.printer_type,
    job.target,
    job.paper_width,
    job.status,
    job.invoice_no ?? null,
    job.title,
    job.receipt_text,
    job.receipt_html,
    job.receipt_model_json || null,
    job.error || null,
    job.created_at
  );
  return job;
}

export function listPrintJobs(limit = 50): PrintJobRecord[] {
  const rows = db
    .prepare('SELECT * FROM print_jobs ORDER BY created_at DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    role: String(r.role) as PrintJobRecord['role'],
    printer_id: r.printer_id ? String(r.printer_id) : null,
    printer_name: String(r.printer_name),
    printer_type: String(r.printer_type) as PrintJobRecord['printer_type'],
    target: String(r.target),
    paper_width: String(r.paper_width) as PrintJobRecord['paper_width'],
    status: String(r.status) as PrintJobRecord['status'],
    invoice_no: r.invoice_no != null ? Number(r.invoice_no) : null,
    title: String(r.title),
    receipt_text: String(r.receipt_text),
    receipt_html: String(r.receipt_html),
    receipt_model_json: r.receipt_model_json ? String(r.receipt_model_json) : undefined,
    error: r.error ? String(r.error) : undefined,
    created_at: String(r.created_at),
  }));
}

export function queueCloudOutbox(tableName: string, method: string, payload: unknown): void {
  db.prepare(`
    INSERT INTO cloud_outbox (id, table_name, method, payload_json, status, attempts, created_at)
    VALUES (?, ?, ?, ?, 'pending', 0, ?)
  `).run(`op_${crypto.randomUUID()}`, tableName, method, JSON.stringify(payload), new Date().toISOString());
}

/* ── Cashier Session & Shifts History ── */
const DEFAULT_CASHIER_SESSION: CashierSession = {
  shift_open: false,
  cashbox_open: false,
  shift_opened_at: '',
  cashbox_opened_at: '',
  cashier_name: 'الكاشير',
  cashier_key: '',
  shift_kind: '',
  shift_key: '',
  opening_cash: 0,
  last_close: null,
};

export function getCashierSession(): CashierSession {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('cashier_session') as
    | { value_json: string }
    | undefined;
  if (!row) return { ...DEFAULT_CASHIER_SESSION };
  try {
    const parsed = JSON.parse(row.value_json) as Partial<CashierSession>;
    return { ...DEFAULT_CASHIER_SESSION, ...parsed };
  } catch {
    return { ...DEFAULT_CASHIER_SESSION };
  }
}

export function saveCashierSession(session: CashierSession): CashierSession {
  db.prepare(
    'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at'
  ).run('cashier_session', JSON.stringify(session), new Date().toISOString());
  return session;
}

function mapShiftRow(r: Record<string, unknown>): ShiftHistoryEntry {
  let byPayment = { cash: 0, deferred: 0, partial: 0, _unpaid_total: 0 };
  let byType = { table: 0, takeaway: 0, delivery: 0, online: 0 };
  try {
    byPayment = { ...byPayment, ...(JSON.parse(String(r.by_payment_json || '{}')) as object) };
  } catch {
    // ignore
  }
  try {
    byType = { ...byType, ...(JSON.parse(String(r.by_type_json || '{}')) as object) };
  } catch {
    // ignore
  }
  return {
    id: String(r.id),
    date: String(r.date),
    cashier: String(r.cashier),
    cashier_key: String(r.cashier_key || ''),
    shift_key: String(r.shift_key || ''),
    shift_kind: String(r.shift_kind || ''),
    opened_at: String(r.opened_at || ''),
    closed_at: String(r.closed_at || ''),
    opening_cash: Number(r.opening_cash) || 0,
    sales_total: Number(r.sales_total) || 0,
    invoices_count: Number(r.invoices_count) || 0,
    cancelled_count: Number(r.cancelled_count) || 0,
    by_payment: byPayment,
    by_type: byType,
    expenditures: Number(r.expenditures) || 0,
    expected_cash: Number(r.expected_cash) || 0,
    closing_cash: Number(r.closing_cash) || 0,
    difference: Number(r.difference) || 0,
    notes: String(r.notes || ''),
    closed_by: String(r.closed_by || ''),
    created_at: r.created_at ? String(r.created_at) : undefined,
  };
}

export function listShiftsHistory(limit = 200): ShiftHistoryEntry[] {
  const rows = db
    .prepare('SELECT * FROM shifts_history ORDER BY created_at DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map(mapShiftRow);
}

export function getShiftHistoryById(id: string): ShiftHistoryEntry | null {
  const row = db.prepare('SELECT * FROM shifts_history WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapShiftRow(row) : null;
}

/* ── Customers & Loyalty ── */
function mapCustomerRow(r: Record<string, unknown>): CustomerRecord {
  let payments: CustomerPaymentEntry[] = [];
  try {
    const parsed = JSON.parse(String(r.payments_json || '[]'));
    if (Array.isArray(parsed)) payments = parsed as CustomerPaymentEntry[];
  } catch {
    payments = [];
  }
  const typeRaw = String(r.type || 'regular');
  const type: CustomerType = typeRaw === 'vip' || typeRaw === 'delivery' ? typeRaw : 'regular';
  const creditBalance = r.credit_balance != null ? Number(r.credit_balance) : Number(r.balance) || 0;
  return {
    id: String(r.id),
    name: String(r.name),
    phone: String(r.phone || ''),
    whatsapp: String(r.whatsapp || ''),
    address: String(r.address || ''),
    type,
    notes: String(r.notes || ''),
    credit_balance: Math.max(0, Number.isFinite(creditBalance) ? creditBalance : 0),
    next_due_date: String(r.next_due_date || ''),
    source: String(r.source || ''),
    loyalty_points: Number(r.loyalty_points) || 0,
    payments,
    created_at: r.created_at ? String(r.created_at) : undefined,
  };
}

export function listCustomers(): CustomerRecord[] {
  const rows = db
    .prepare('SELECT * FROM customers ORDER BY created_at DESC, name ASC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapCustomerRow);
}

export function getCustomerById(id: string): CustomerRecord | null {
  const row = db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapCustomerRow(row) : null;
}

const DEFAULT_LOYALTY_SETTINGS: LoyaltySettings = {
  pointsPer1000: 1,
  rewards: [],
};

export function getLoyaltySettings(): LoyaltySettings {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('loyalty_settings') as
    | { value_json: string }
    | undefined;
  if (!row) return { ...DEFAULT_LOYALTY_SETTINGS, rewards: [] };
  try {
    const parsed = JSON.parse(row.value_json) as Partial<LoyaltySettings>;
    return {
      pointsPer1000: Number(parsed.pointsPer1000) > 0 ? Number(parsed.pointsPer1000) : 1,
      rewards: Array.isArray(parsed.rewards) ? parsed.rewards : [],
    };
  } catch {
    return { ...DEFAULT_LOYALTY_SETTINGS, rewards: [] };
  }
}

export function saveLoyaltySettings(settings: LoyaltySettings): LoyaltySettings {
  db.prepare(
    'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at'
  ).run('loyalty_settings', JSON.stringify(settings), new Date().toISOString());
  return settings;
}

export function listLoyaltyLedger(limit = 50): LoyaltyLedgerEntry[] {
  const rows = db
    .prepare('SELECT * FROM loyalty_ledger ORDER BY at DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    customer_id: String(r.customer_id),
    type: String(r.type) as LoyaltyLedgerEntry['type'],
    pts: Number(r.pts) || 0,
    note: String(r.note || ''),
    at: String(r.at),
  }));
}

export function listSuppliers(): SupplierRecord[] {
  const rows = db
    .prepare('SELECT * FROM suppliers ORDER BY created_at DESC, name ASC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name || ''),
    phone: String(r.phone || ''),
    category: String(r.category || ''),
    materials: String(r.materials || ''),
    previous_balance: Number(r.previous_balance) || 0,
    balance: Number(r.balance) || 0,
    notes: String(r.notes || ''),
    created_at: r.created_at ? String(r.created_at) : undefined,
  }));
}

function mapEmployeeRow(r: Record<string, unknown>): EmployeeRecord {
  let logs: EmployeeLogEntry[] = [];
  try {
    const parsed = JSON.parse(String(r.logs_json || '[]'));
    if (Array.isArray(parsed)) logs = parsed as EmployeeLogEntry[];
  } catch {
    logs = [];
  }
  const sType = String(r.salary_type || 'monthly');
  return {
    id: String(r.id),
    name: String(r.name || ''),
    role: String(r.role || 'موظف'),
    phone: String(r.phone || ''),
    shift: String(r.shift || 'صباحية'),
    salary_type: sType === 'daily' || sType === 'weekly' ? sType : 'monthly',
    salary: Number(r.salary) || 0,
    status: String(r.status || 'active') === 'inactive' ? 'inactive' : 'active',
    notes: String(r.notes || ''),
    logs,
    created_at: r.created_at ? String(r.created_at) : undefined,
  };
}

export function listEmployees(): EmployeeRecord[] {
  const rows = db
    .prepare('SELECT * FROM employees ORDER BY created_at DESC, name ASC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapEmployeeRow);
}

export function getEmployeeById(id: string): EmployeeRecord | null {
  const row = db.prepare('SELECT * FROM employees WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapEmployeeRow(row) : null;
}

function mapContractRow(r: Record<string, unknown>): ContractRecord {
  let items: ContractItem[] = [];
  let installments: ContractInstallment[] = [];
  try {
    const p = JSON.parse(String(r.items_json || '[]'));
    if (Array.isArray(p)) items = p as ContractItem[];
  } catch {
    items = [];
  }
  try {
    const p = JSON.parse(String(r.installments_json || '[]'));
    if (Array.isArray(p)) installments = p as ContractInstallment[];
  } catch {
    installments = [];
  }
  const t = String(r.type || 'monthly');
  const st = String(r.status || 'active');
  return {
    id: String(r.id),
    client_name: String(r.client_name || ''),
    phone: String(r.phone || ''),
    type: t === 'daily' || t === 'weekly' || t === 'custom' ? t : 'monthly',
    status: st === 'paused' || st === 'expired' || st === 'cancelled' ? st : 'active',
    start_date: String(r.start_date || ''),
    end_date: String(r.end_date || ''),
    total_value: Number(r.total_value) || 0,
    notes: String(r.notes || ''),
    items,
    installments,
    created_at: r.created_at ? String(r.created_at) : undefined,
  };
}

export function listContracts(): ContractRecord[] {
  const rows = db
    .prepare('SELECT * FROM contracts ORDER BY created_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapContractRow);
}

export function getContractById(id: string): ContractRecord | null {
  const row = db.prepare('SELECT * FROM contracts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapContractRow(row) : null;
}

export function listAuditLogs(limit = 300): AuditLogRecord[] {
  const rows = db
    .prepare('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    let details: Record<string, unknown> = {};
    try {
      const p = JSON.parse(String(r.details_json || '{}'));
      if (p && typeof p === 'object') details = p as Record<string, unknown>;
    } catch {
      details = {};
    }
    return {
      id: String(r.id),
      actor: String(r.actor || ''),
      role: String(r.role || ''),
      action: String(r.action || ''),
      entity: String(r.entity || ''),
      entity_id: String(r.entity_id || ''),
      details,
      created_at: String(r.created_at || ''),
    };
  });
}

/* ── Local Storage Hardening, Online Backups & JSON Export ── */
export interface BackupFileInfo {
  name: string;
  sizeBytes: number;
  createdAt: string;
  reason: string;
}

const BACKUP_NAME_RE = /^alfaprosys-[a-z0-9_-]+-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.db$/i;
const MAX_BACKUPS_TO_KEEP = 20;

export function resolveSafeBackupPath(filename: string): string | null {
  const clean = String(filename || '').trim();
  if (!BACKUP_NAME_RE.test(clean)) return null;
  const resolvedBase = path.resolve(BACKUP_DIR);
  const resolvedFile = path.resolve(resolvedBase, clean);
  if (!resolvedFile.startsWith(resolvedBase + path.sep)) return null;
  return resolvedFile;
}

export async function createDatabaseBackup(reason = 'manual'): Promise<BackupFileInfo> {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const safeReason = reason.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 16) || 'manual';
  const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
  const name = `alfaprosys-${safeReason}-${stamp}.db`;
  const destPath = path.join(BACKUP_DIR, name);

  await db.backup(destPath);
  const stat = fs.statSync(destPath);

  // Rotate older backups, keep latest MAX_BACKUPS_TO_KEEP
  try {
    const files = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => BACKUP_NAME_RE.test(f))
      .map((f) => {
        const full = path.join(BACKUP_DIR, f);
        return { name: f, full, mtimeMs: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const old of files.slice(MAX_BACKUPS_TO_KEEP)) {
      fs.unlinkSync(old.full);
    }
  } catch {
    // non-fatal cleanup error
  }

  return {
    name,
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
    reason: safeReason,
  };
}

export function listDatabaseBackups(): BackupFileInfo[] {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    return fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => BACKUP_NAME_RE.test(f))
      .map((f) => {
        const full = path.join(BACKUP_DIR, f);
        const st = fs.statSync(full);
        const m = f.match(/^alfaprosys-([a-z0-9_-]+)-\d{4}-\d{2}-\d{2}T/i);
        return {
          name: f,
          sizeBytes: st.size,
          createdAt: st.mtime.toISOString(),
          reason: m ? m[1] : 'auto',
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

export function getStorageStats(): {
  dbSizeBytes: number;
  walSizeBytes: number;
  journalMode: string;
  synchronous: string;
  backupCount: number;
  lastBackupAt: string | null;
  tableCounts: Record<string, number>;
} {
  const safeSize = (p: string) => {
    try {
      return fs.existsSync(p) ? fs.statSync(p).size : 0;
    } catch {
      return 0;
    }
  };
  const count = (table: string) => {
    try {
      const r = db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number };
      return Number(r.c) || 0;
    } catch {
      return 0;
    }
  };
  const backups = listDatabaseBackups();
  return {
    dbSizeBytes: safeSize(DB_PATH),
    walSizeBytes: safeSize(`${DB_PATH}-wal`),
    journalMode: String(db.pragma('journal_mode', { simple: true }) || 'wal'),
    synchronous: String(db.pragma('synchronous', { simple: true }) || 'FULL'),
    backupCount: backups.length,
    lastBackupAt: backups[0]?.createdAt || null,
    tableCounts: {
      invoices: count('invoices'),
      customers: count('customers'),
      items: count('items'),
      inventory_materials: count('inventory_materials'),
      expenditures: count('expenditures'),
      employees: count('employees'),
      suppliers: count('suppliers'),
      contracts: count('contracts'),
      shifts_history: count('shifts_history'),
    },
  };
}

export function exportAllDataJson(): Record<string, unknown> {
  const readTable = (table: string) => {
    try {
      return db.prepare(`SELECT * FROM ${table}`).all();
    } catch {
      return [];
    }
  };
  // Explicitly excludes auth_users & sessions secrets
  return {
    exportedAt: new Date().toISOString(),
    app: 'alfaprosys',
    version: 1,
    data: {
      categories: readTable('categories'),
      items: readTable('items'),
      inventory_materials: readTable('inventory_materials'),
      inventory_log: readTable('inventory_log'),
      material_purchases: readTable('material_purchases'),
      expenditures: readTable('expenditures'),
      invoices: readTable('invoices'),
      delivery_agents: readTable('delivery_agents'),
      dining_tables: readTable('dining_tables'),
      customers: readTable('customers'),
      suppliers: readTable('suppliers'),
      employees: readTable('employees'),
      contracts: readTable('contracts'),
      shifts_history: readTable('shifts_history'),
      loyalty_ledger: readTable('loyalty_ledger'),
      audit_log: readTable('audit_log'),
      settings: readTable('settings'),
      daily_counters: readTable('daily_counters'),
    },
  };
}

let autoBackupTimer: NodeJS.Timeout | null = null;
export function startAutoBackupTimer(intervalMs = 30 * 60 * 1000): void {
  if (autoBackupTimer) return;
  // Initial consistent snapshot on boot (non-blocking)
  void createDatabaseBackup('boot').catch(() => {});
  autoBackupTimer = setInterval(() => {
    void createDatabaseBackup('auto').catch(() => {});
  }, intervalMs);
  autoBackupTimer.unref?.();
}

export function checkpointAndCloseDatabase(): void {
  if (autoBackupTimer) {
    clearInterval(autoBackupTimer);
    autoBackupTimer = null;
  }
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // ignore if already closed
  }
  try {
    db.close();
  } catch {
    // ignore if already closed
  }
}

/* ── Read-only Daily Counter Peek (for LAN numbering monitor, never consumes a number) ── */
export function getCurrentDailyCounter(day: string): number {
  const row = db.prepare('SELECT last_no FROM daily_counters WHERE day = ?').get(day) as { last_no: number } | undefined;
  return row ? Number(row.last_no) || 0 : 0;
}

/* ── Manual Hybrid Cloud Outbox Helpers (auto upload is strictly OFF) ── */
export interface CloudOutboxRow {
  id: string;
  table_name: string;
  method: string;
  payload_json: string;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
}

export function getOutboxStats(): { pending: number; failed: number; synced: number; total: number } {
  const rows = db
    .prepare('SELECT status, COUNT(*) AS cnt FROM cloud_outbox GROUP BY status')
    .all() as Array<{ status: string; cnt: number }>;
  const map = new Map<string, number>(rows.map((r) => [String(r.status), Number(r.cnt) || 0]));
  const pending = map.get('pending') || 0;
  const failed = map.get('failed') || 0;
  const synced = map.get('synced') || 0;
  return { pending, failed, synced, total: pending + failed + synced };
}

export function listPendingOutbox(limit = 50): CloudOutboxRow[] {
  return db
    .prepare(
      "SELECT * FROM cloud_outbox WHERE status IN ('pending', 'failed') ORDER BY created_at ASC LIMIT ?"
    )
    .all(limit) as CloudOutboxRow[];
}

export function markOutboxSynced(ids: string[]): void {
  if (ids.length === 0) return;
  const stmt = db.prepare("UPDATE cloud_outbox SET status = 'synced', last_error = NULL WHERE id = ?");
  const tx = db.transaction(() => {
    for (const id of ids) stmt.run(id);
  });
  tx();
}

export function markOutboxFailed(id: string, error: string): void {
  db.prepare(
    "UPDATE cloud_outbox SET status = 'failed', attempts = attempts + 1, last_error = ? WHERE id = ?"
  ).run(error.slice(0, 400), id);
}

export interface SyncMeta {
  lastPushAt: string | null;
  lastPushCount: number;
  lastPushError: string | null;
  lastOnlineFetchAt: string | null;
  lastOnlineFetchedCount: number;
}

export function getSyncMeta(): SyncMeta {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('hybrid_sync_meta') as
    | { value_json: string }
    | undefined;
  const defaults: SyncMeta = {
    lastPushAt: null,
    lastPushCount: 0,
    lastPushError: null,
    lastOnlineFetchAt: null,
    lastOnlineFetchedCount: 0,
  };
  if (!row) return defaults;
  try {
    return { ...defaults, ...(JSON.parse(row.value_json) as Partial<SyncMeta>) };
  } catch {
    return defaults;
  }
}

export function saveSyncMeta(patch: Partial<SyncMeta>): SyncMeta {
  const next = { ...getSyncMeta(), ...patch };
  db.prepare(
    'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at'
  ).run('hybrid_sync_meta', JSON.stringify(next), new Date().toISOString());
  return next;
}

/* ── Online Order Import Deduplication ── */
export function hasImportedOnlineOrder(externalId: string): boolean {
  const row = db
    .prepare('SELECT external_id FROM online_order_imports WHERE external_id = ?')
    .get(externalId) as { external_id: string } | undefined;
  return Boolean(row);
}

export function recordImportedOnlineOrder(externalId: string, invoiceId: string): void {
  db.prepare(
    'INSERT OR IGNORE INTO online_order_imports (external_id, invoice_id, imported_at) VALUES (?, ?, ?)'
  ).run(externalId, invoiceId, new Date().toISOString());
}

/* ── System File Integrity Baseline (SHA-256) ── */
export interface IntegrityBaseline {
  createdAt: string;
  fileCount: number;
  hashes: Record<string, string>;
}

export function getIntegrityBaseline(): IntegrityBaseline | null {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('integrity_baseline') as
    | { value_json: string }
    | undefined;
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value_json) as IntegrityBaseline;
    if (parsed && typeof parsed.hashes === 'object' && parsed.hashes !== null) return parsed;
    return null;
  } catch {
    return null;
  }
}

export function saveIntegrityBaseline(baseline: IntegrityBaseline): void {
  db.prepare(
    'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at'
  ).run('integrity_baseline', JSON.stringify(baseline), new Date().toISOString());
}



