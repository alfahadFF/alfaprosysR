import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import {
  type CustomerPaymentEntry,
  type InvoiceLine,
  type InvoiceRecord,
  type PrintSettings,
  type ShiftHistoryEntry,
  type UserRole,
  businessDay,
  invoiceHasDeliveryService,
  newDrawCode,
  timedCashier,
} from './src/shared/domain.ts';
import {
  applyStockDeltaForLines,
  checkpointAndCloseDatabase,
  createDatabaseBackup,
  createSession,
  db,
  deleteSession,
  exportAllDataJson,
  getCashierSession,
  getContractById,
  getCurrentDailyCounter,
  getCustomerById,
  getDeliveryAgentById,
  getEmployeeById,
  getIntegrityBaseline,
  getInvoiceById,
  getLoyaltySettings,
  getOutboxStats,
  getPrintSettings,
  getSessionRole,
  getShiftHistoryById,
  getStorageStats,
  getSyncMeta,
  hasAuthConfigured,
  hasImportedOnlineOrder,
  initDatabase,
  listAuditLogs,
  listCategories,
  listContracts,
  listCustomers,
  listDatabaseBackups,
  listDeliveryAgents,
  listEmployees,
  listInventoryLogs,
  listInvoices,
  listLoyaltyLedger,
  listMaterials,
  listMenuItems,
  listPendingOutbox,
  listPrintJobs,
  listShiftsHistory,
  listSuppliers,
  listTables,
  logWasteForLines,
  markOutboxFailed,
  markOutboxSynced,
  nextDailyInvoiceNumber,
  queueCloudOutbox,
  recordImportedOnlineOrder,
  resolveSafeBackupPath,
  saveCashierSession,
  saveIntegrityBaseline,
  saveLoyaltySettings,
  savePrintSettings,
  saveSyncMeta,
  setAuthPin,
  startAutoBackupTimer,
  verifyRolePin,
  writeAudit,
} from './server/db.ts';
import {
  discoverOsPrinters,
  dispatchCustomerStatementJob,
  dispatchDeliveryStatementJob,
  dispatchGenericDocumentJob,
  dispatchInvoicePrintPair,
  dispatchModificationPrintJob,
  dispatchPrintJob,
  dispatchZReportJob,
  parseNetworkTarget,
  signQzPayload,
} from './server/printerEngine.ts';

initDatabase();
startAutoBackupTimer();

interface AuthedRequest extends Request {
  userRole?: UserRole;
  authToken?: string;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+([a-f0-9]{32,128})$/i);
  return match ? match[1] : null;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const role = getSessionRole(token);
  if (!role) {
    res.status(401).json({ error: 'يجب تسجيل الدخول أولاً' });
    return;
  }
  req.userRole = role;
  req.authToken = token || undefined;
  next();
}

function requireManager(req: AuthedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (req.userRole !== 'manager') {
      res.status(403).json({ error: 'هذه العملية مخصصة للإدارة فقط' });
      return;
    }
    next();
  });
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

// Security headers (iframe compatible — no X-Frame-Options)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

/* ── Auth Routes ── */
app.get('/api/auth/status', (req: AuthedRequest, res: Response) => {
  const configured = hasAuthConfigured();
  const token = extractBearerToken(req);
  const role = getSessionRole(token);
  res.json({
    configured,
    authenticated: Boolean(role),
    role: role || null,
    cashierShift: timedCashier(),
  });
});

app.post('/api/auth/setup', (req: Request, res: Response) => {
  if (hasAuthConfigured()) {
    res.status(409).json({ error: 'تم إعداد رموز الدخول مسبقاً' });
    return;
  }
  const schema = z.object({
    managerPin: z.string().regex(/^\d{4,8}$/, 'رمز الإدارة يجب أن يكون 4 إلى 8 أرقام'),
    cashierPin: z.string().regex(/^\d{4,8}$/, 'رمز الكاشير يجب أن يكون 4 إلى 8 أرقام'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات غير صالحة' });
    return;
  }
  if (parsed.data.managerPin === parsed.data.cashierPin) {
    res.status(400).json({ error: 'يفضّل أن يكون رمز الإدارة مختلفاً عن رمز الكاشير' });
    return;
  }
  setAuthPin('manager', parsed.data.managerPin);
  setAuthPin('cashier', parsed.data.cashierPin);
  writeAudit('system', 'manager', 'AUTH_INITIAL_SETUP', 'auth_users');
  const session = createSession('manager');
  res.status(201).json({ token: session.token, role: 'manager', expiresAt: session.expiresAt });
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const schema = z.object({
    role: z.enum(['cashier', 'manager']),
    pin: z.string().min(4).max(16),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'أدخل رمز الدخول بشكل صحيح' });
    return;
  }
  if (!hasAuthConfigured()) {
    res.status(428).json({ error: 'يرجى إتمام الإعداد الأولي لرموز الدخول' });
    return;
  }
  if (!verifyRolePin(parsed.data.role, parsed.data.pin)) {
    res.status(401).json({ error: 'رمز الدخول غير صحيح' });
    return;
  }
  const session = createSession(parsed.data.role);
  writeAudit(parsed.data.role === 'manager' ? 'الإدارة' : 'الكاشير', parsed.data.role, 'AUTH_LOGIN');
  res.json({
    token: session.token,
    role: parsed.data.role,
    expiresAt: session.expiresAt,
    cashierShift: timedCashier(),
  });
});

app.post('/api/auth/logout', (req: AuthedRequest, res: Response) => {
  const token = extractBearerToken(req);
  deleteSession(token);
  res.json({ ok: true });
});

app.post('/api/auth/change-pin', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    role: z.enum(['cashier', 'manager']),
    newPin: z.string().regex(/^\d{4,8}$/, 'الرمز يجب أن يكون 4 إلى 8 أرقام'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات غير صالحة' });
    return;
  }
  setAuthPin(parsed.data.role, parsed.data.newPin);
  writeAudit('الإدارة', 'manager', 'AUTH_CHANGE_PIN', 'auth_users', parsed.data.role);
  res.json({ ok: true });
});

/* ── Catalog ── */
app.get('/api/catalog', requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({
    categories: listCategories(),
    items: listMenuItems(),
  });
});

app.post('/api/categories', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(1).max(100),
    icon: z.string().max(16).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'اسم التصنيف غير صالح' });
    return;
  }
  const id = `cat_${crypto.randomUUID().slice(0, 8)}`;
  const maxOrder = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories').get() as { m: number }).m;
  db.prepare('INSERT INTO categories (id, name, icon, sort_order, is_active) VALUES (?, ?, ?, ?, 1)').run(
    id,
    parsed.data.name.trim(),
    parsed.data.icon?.trim() || '🍽️',
    maxOrder + 1
  );
  writeAudit('الإدارة', 'manager', 'CATEGORY_CREATE', 'categories', id, parsed.data);
  res.status(201).json({ id, categories: listCategories(), items: listMenuItems() });
});

app.patch('/api/categories/:id', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(1).max(100).optional(),
    icon: z.string().max(16).optional(),
    is_active: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات التصنيف غير صالحة' });
    return;
  }
  const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id) as
    | { id: string; name: string; icon: string; is_active: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'التصنيف غير موجود' });
    return;
  }
  const nextName = parsed.data.name?.trim() || existing.name;
  const nextIcon = parsed.data.icon?.trim() || existing.icon;
  const nextActive = parsed.data.is_active !== undefined ? (parsed.data.is_active ? 1 : 0) : existing.is_active;
  db.prepare('UPDATE categories SET name = ?, icon = ?, is_active = ? WHERE id = ?').run(
    nextName,
    nextIcon,
    nextActive,
    existing.id
  );
  writeAudit('الإدارة', 'manager', 'CATEGORY_UPDATE', 'categories', existing.id, parsed.data);
  res.json({ categories: listCategories(), items: listMenuItems() });
});

app.delete('/api/items/:id', requireManager, (req: AuthedRequest, res: Response) => {
  const existing = db.prepare('SELECT name FROM items WHERE id = ?').get(req.params.id) as { name: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'الصنف غير موجود' });
    return;
  }
  db.prepare('DELETE FROM items WHERE id = ?').run(req.params.id);
  writeAudit('الإدارة', 'manager', 'ITEM_DELETE', 'items', req.params.id, { name: existing.name });
  res.json({ ok: true, categories: listCategories(), items: listMenuItems() });
});

app.post('/api/items', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    category_id: z.string().min(1),
    name: z.string().min(1).max(160),
    price: z.number().min(0).max(100000000),
    unit: z.string().max(40).optional(),
    barcode: z.string().max(80).optional(),
    is_available: z.boolean().optional(),
    track_weight: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات الصنف غير مكتملة' });
    return;
  }
  const cat = db.prepare('SELECT id, name FROM categories WHERE id = ?').get(parsed.data.category_id) as
    | { id: string; name: string }
    | undefined;
  if (!cat) {
    res.status(404).json({ error: 'التصنيف غير موجود' });
    return;
  }
  const id = `item_${crypto.randomUUID()}`;
  const maxOrder = (
    db.prepare('SELECT COALESCE(MAX(item_order), 0) AS m FROM items WHERE category_id = ?').get(cat.id) as { m: number }
  ).m;
  db.prepare(`
    INSERT INTO items (id, category_id, category_name, name, base_name, price, is_available, item_order, sort_order, unit, barcode, track_weight)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    cat.id,
    cat.name,
    parsed.data.name.trim(),
    parsed.data.name.trim(),
    parsed.data.price,
    parsed.data.is_available === false ? 0 : 1,
    maxOrder + 10,
    maxOrder + 10,
    parsed.data.unit || null,
    parsed.data.barcode || null,
    parsed.data.track_weight ? 1 : 0
  );
  queueCloudOutbox('items', 'POST', { id, category_id: cat.id, name: parsed.data.name.trim(), price: parsed.data.price });
  writeAudit('الإدارة', 'manager', 'ITEM_CREATE', 'items', id, { name: parsed.data.name });
  res.status(201).json({ id });
});

app.patch('/api/items/:id', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(1).max(160).optional(),
    price: z.number().min(0).max(100000000).optional(),
    is_available: z.boolean().optional(),
    cost_manual: z.number().min(0).optional(),
    cost_mode: z.enum(['auto', 'manual']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات التعديل غير صالحة' });
    return;
  }
  const existing = db.prepare('SELECT id FROM items WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'الصنف غير موجود' });
    return;
  }
  const updates: string[] = [];
  const params: unknown[] = [];
  if (parsed.data.name !== undefined) {
    updates.push('name = ?');
    params.push(parsed.data.name.trim());
  }
  if (parsed.data.price !== undefined) {
    updates.push('price = ?');
    params.push(parsed.data.price);
  }
  if (parsed.data.is_available !== undefined) {
    updates.push('is_available = ?');
    params.push(parsed.data.is_available ? 1 : 0);
  }
  if (parsed.data.cost_manual !== undefined) {
    updates.push('cost_manual = ?');
    params.push(parsed.data.cost_manual);
  }
  if (parsed.data.cost_mode !== undefined) {
    updates.push('cost_mode = ?');
    params.push(parsed.data.cost_mode);
  }
  if (!updates.length) {
    res.json({ ok: true });
    return;
  }
  params.push(req.params.id);
  db.prepare(`UPDATE items SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  writeAudit('الإدارة', 'manager', 'ITEM_UPDATE', 'items', req.params.id, parsed.data);
  res.json({ ok: true });
});

/* ── Invoices ── */
app.get('/api/invoices', requireAuth, (req: AuthedRequest, res: Response) => {
  const day = typeof req.query.day === 'string' ? req.query.day : undefined;
  res.json({ invoices: listInvoices(day) });
});

const invoiceLineSchema = z.object({
  id: z.string().min(1),
  item_id: z.string().optional(),
  name: z.string().min(1).max(200),
  qty: z.number().positive().max(10000),
  price: z.number().min(0).max(100000000),
  original_price: z.number().min(0).optional(),
  price_override: z.boolean().optional(),
  override_reason: z.string().max(200).optional(),
  note: z.string().max(300).optional(),
  is_service: z.boolean().optional(),
  is_free: z.boolean().optional(),
  is_free_addon: z.boolean().optional(),
  added_now: z.boolean().optional(),
  extra_units: z.number().int().min(0).max(100).optional(),
  extra_unit: z.string().max(30).optional(),
  extra_unit_price: z.number().min(0).optional(),
  weight_grams: z.number().min(0).max(50000).optional(),
  category_name: z.string().max(100).optional(),
  family: z.string().max(100).optional(),
});

app.post('/api/invoices', requireAuth, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    type: z.enum(['takeaway', 'dinein', 'delivery', 'contract', 'online']),
    pay_type: z.enum(['cash', 'card', 'transfer', 'deferred', 'partial']),
    payment_status: z.enum(['paid', 'unpaid', 'free']),
    invoice_tag: z.enum(['', 'مجاني', 'ضيافة']).optional(),
    discount: z.number().min(0).max(100000000).optional(),
    courtesy_discount: z.number().min(0).max(50000).optional(),
    table_no: z.string().max(40).nullable().optional(),
    customer_name: z.string().max(120).optional(),
    customer_phone: z.string().max(40).optional(),
    customer_address: z.string().max(250).optional(),
    notes: z.string().max(500).optional(),
    items: z.array(invoiceLineSchema).min(1, 'لا يمكن إصدار فاتورة فارغة'),
    persistPriceOverrides: z.array(z.object({ item_id: z.string(), new_price: z.number().min(0) })).optional(),
    autoPrint: z.boolean().optional(),
    partial_amount: z.number().min(0).optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات الفاتورة غير صالحة' });
    return;
  }

  const now = new Date();
  const day = businessDay(now);
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const shift = timedCashier(now);
  const role = req.userRole || 'cashier';
  const cashierLabel = role === 'manager' ? 'الإدارة' : shift.label;

  const isFree = parsed.data.invoice_tag === 'مجاني' || parsed.data.invoice_tag === 'ضيافة' || parsed.data.payment_status === 'free';
  const items: InvoiceLine[] = parsed.data.items.map((l) => {
    const unitTotal = l.is_free ? 0 : Math.round(l.price * l.qty);
    return {
      ...l,
      total: unitTotal,
    };
  });

  const subtotal = items.reduce((s, l) => s + l.total, 0);
  const discount = Math.round(parsed.data.discount || 0);
  const courtesy = Math.round(parsed.data.courtesy_discount || 0);
  const computedTotal = isFree ? 0 : Math.max(0, subtotal - discount - courtesy);

  const service_delivery = items.filter((l) => l.id === 'service_delivery').reduce((s, l) => s + l.total, 0);
  const service_table = items.filter((l) => l.id === 'service_table').reduce((s, l) => s + l.total, 0);
  const service_hall = items.filter((l) => l.id === 'service_hall').reduce((s, l) => s + l.total, 0);

  const hasDeliveryLine = items.some(
    (l) => l.id === 'service_delivery' || (Boolean(l.is_service) && /توصيل/.test(String(l.name || '')))
  );
  const finalType = hasDeliveryLine || service_delivery > 0 ? 'delivery' : parsed.data.type;
  const finalPayStatus = isFree ? 'free' : parsed.data.payment_status;
  const paidAmount = isFree
    ? 0
    : parsed.data.pay_type === 'partial'
      ? Math.min(computedTotal, Math.round(parsed.data.partial_amount || 0))
      : finalPayStatus === 'paid'
        ? computedTotal
        : 0;

  const paymentHistory =
    !isFree && paidAmount > 0
      ? [
          {
            id: `pay_${crypto.randomUUID()}`,
            status: 'paid' as const,
            amount: paidAmount,
            method: parsed.data.pay_type,
            cashier: cashierLabel,
            cashier_key: role === 'manager' ? 'manager' : shift.key,
            shift_key: shift.shift_key,
            at: now.toISOString(),
          },
        ]
      : [];

  let createdInvoice!: InvoiceRecord;

  const tx = db.transaction(() => {
    const no = nextDailyInvoiceNumber(day);
    const id = `inv_${day}_${no}_${crypto.randomBytes(3).toString('hex')}`;
    const drawCode = newDrawCode();

    // Optional emergency permanent price updates (manager or allowed override)
    if (parsed.data.persistPriceOverrides?.length && role === 'manager') {
      const upd = db.prepare('UPDATE items SET price = ? WHERE id = ?');
      for (const ov of parsed.data.persistPriceOverrides) {
        upd.run(ov.new_price, ov.item_id);
      }
    }

    db.prepare(`
      INSERT INTO invoices (
        id, no, print_no, date, time, created_at, type, status, payment_status, pay_type,
        invoice_tag, subtotal, discount, courtesy_discount, service_delivery, service_table, service_hall,
        total, paid_amount, table_no, customer_name, customer_phone, customer_address, notes,
        cashier, cashier_key, shift_kind, shift_key, draw_code, kitchen_status, is_online,
        items_json, payment_history_json, printed_at, print_count
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, 'printed', ?, ?,
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, 'pending', ?,
        ?, ?, ?, 1
      )
    `).run(
      id,
      no,
      no,
      day,
      timeStr,
      now.toISOString(),
      finalType,
      finalPayStatus,
      parsed.data.pay_type,
      isFree ? 'مجاني' : '',
      subtotal,
      discount,
      courtesy,
      service_delivery,
      service_table,
      service_hall,
      computedTotal,
      paidAmount,
      parsed.data.table_no || null,
      parsed.data.customer_name || '',
      parsed.data.customer_phone || '',
      parsed.data.customer_address || '',
      parsed.data.notes || '',
      cashierLabel,
      role === 'manager' ? 'manager' : shift.key,
      role === 'manager' ? 'manager' : shift.key,
      shift.shift_key,
      drawCode,
      finalType === 'online' ? 1 : 0,
      JSON.stringify(items),
      JSON.stringify(paymentHistory),
      now.toISOString()
    );

    if (parsed.data.table_no) {
      db.prepare('UPDATE dining_tables SET status = ?, current_invoice_id = ?, updated_at = ? WHERE name = ? OR id = ?').run(
        'occupied',
        id,
        now.toISOString(),
        parsed.data.table_no,
        parsed.data.table_no
      );
    }

    // Deduct restaurant stock strictly once even if invoice is free
    applyStockDeltaForLines(items, -1, day, `مبيعات فاتورة #${no}`);

    queueCloudOutbox('invoices', 'POST', { id, no, date: day, total: computedTotal, payment_status: finalPayStatus });
    writeAudit(cashierLabel, role, 'INVOICE_CREATE', 'invoices', id, { no, total: computedTotal, free: isFree });
    createdInvoice = getInvoiceById(id)!;
  });

  tx();

  const printSettings = getPrintSettings();
  const shouldPrint = parsed.data.autoPrint !== false && printSettings.autoAfterSale;
  const printJobs = shouldPrint
    ? await dispatchInvoicePrintPair(createdInvoice, printSettings.kitchenCopy)
    : [];

  res.status(201).json({ invoice: createdInvoice, printJobs });
});

app.patch('/api/invoices/:id/payment', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    payment_status: z.enum(['paid', 'unpaid']),
    method: z.enum(['cash', 'card', 'transfer']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات الدفع غير صالحة' });
    return;
  }
  const inv = getInvoiceById(req.params.id);
  if (!inv) {
    res.status(404).json({ error: 'الفاتورة غير موجودة' });
    return;
  }
  if (inv.status === 'cancelled' || inv.invoice_tag === 'مجاني') {
    res.status(400).json({ error: 'لا يمكن تعديل حالة تحصيل فاتورة ملغاة أو مجانية' });
    return;
  }
  const shift = timedCashier();
  const now = new Date().toISOString();
  const role = req.userRole || 'cashier';
  const nextPaid = parsed.data.payment_status === 'paid' ? inv.total : 0;
  const history = [...inv.payment_history];
  if (parsed.data.payment_status === 'paid' && inv.paid_amount < inv.total) {
    history.push({
      id: `pay_${crypto.randomUUID()}`,
      status: 'paid',
      amount: inv.total - inv.paid_amount,
      method: parsed.data.method || 'cash',
      cashier: role === 'manager' ? 'الإدارة' : shift.label,
      cashier_key: role === 'manager' ? 'manager' : shift.key,
      shift_key: shift.shift_key,
      at: now,
    });
  }
  db.prepare(`
    UPDATE invoices SET payment_status = ?, paid_amount = ?, payment_history_json = ?, modified_at = ? WHERE id = ?
  `).run(parsed.data.payment_status, nextPaid, JSON.stringify(history), now, inv.id);
  writeAudit(role === 'manager' ? 'الإدارة' : shift.label, role, 'INVOICE_PAYMENT_UPDATE', 'invoices', inv.id, parsed.data);
  res.json({ invoice: getInvoiceById(inv.id) });
});

app.patch('/api/invoices/:id/kitchen', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({ kitchen_status: z.enum(['pending', 'preparing', 'ready', 'served']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'حالة المطبخ غير صالحة' });
    return;
  }
  const inv = getInvoiceById(req.params.id);
  if (!inv) {
    res.status(404).json({ error: 'الفاتورة غير موجودة' });
    return;
  }
  db.prepare('UPDATE invoices SET kitchen_status = ? WHERE id = ?').run(parsed.data.kitchen_status, inv.id);
  if (parsed.data.kitchen_status === 'served' && inv.table_no) {
    // Keep table occupied until payment or explicit release; only update timestamp
    db.prepare('UPDATE dining_tables SET updated_at = ? WHERE current_invoice_id = ?').run(new Date().toISOString(), inv.id);
  }
  res.json({ invoice: getInvoiceById(inv.id) });
});

app.patch('/api/invoices/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const modSchema = z.object({
    type: z.enum(['add', 'decrease', 'remove', 'replace', 'item_note', 'order_note', 'price', 'tag']),
    detail: z.string().min(1).max(400),
    time: z.string().optional(),
    tag: z.string().max(40).optional(),
  });
  const schema = z.object({
    items: z.array(invoiceLineSchema).optional(),
    notes: z.string().max(500).optional(),
    invoice_tag: z.enum(['', 'مجاني', 'ضيافة']).optional(),
    modification: modSchema.optional(),
    log_text: z.string().max(400).optional(),
    mark_modified: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات تعديل الفاتورة غير صالحة' });
    return;
  }
  const inv = getInvoiceById(req.params.id);
  if (!inv) {
    res.status(404).json({ error: 'الفاتورة غير موجودة' });
    return;
  }
  if (inv.is_online) {
    res.status(400).json({ error: 'فواتير الأونلاين للقراءة فقط ولا يمكن تعديلها' });
    return;
  }
  if (inv.status === 'cancelled') {
    res.status(400).json({ error: 'لا يمكن تعديل فاتورة ملغاة' });
    return;
  }

  const nowIso = new Date().toISOString();
  const timeShort = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  const role = req.userRole || 'cashier';
  const shift = timedCashier();
  const actor = role === 'manager' ? 'الإدارة' : shift.label;

  const oldItems = inv.items || [];
  const nextItems: InvoiceLine[] = parsed.data.items
    ? parsed.data.items.map((l) => {
        const isFreeLine = Boolean(l.is_free || l.is_free_addon);
        const unitTotal = isFreeLine ? 0 : Math.round(l.price * l.qty);
        return { ...l, is_free_addon: l.is_free_addon, total: unitTotal };
      })
    : oldItems;

  const nextTag = parsed.data.invoice_tag !== undefined ? parsed.data.invoice_tag : (inv.invoice_tag || '');
  const isFree = nextTag === 'مجاني' || nextTag === 'ضيافة';
  const nextNotes = parsed.data.notes !== undefined ? parsed.data.notes.trim() : (inv.notes || '');

  // Sync service totals from lines if service lines exist; otherwise preserve existing
  const isSvcLine = (l: InvoiceLine) =>
    Boolean(l.is_service || l.id === 'service_table' || l.id === 'service_delivery' || l.id === 'service_hall');
  const svcKey = (l: InvoiceLine): 'table' | 'delivery' | 'hall' | '' => {
    if (l.id === 'service_table') return 'table';
    if (l.id === 'service_delivery') return 'delivery';
    if (l.id === 'service_hall') return 'hall';
    if (l.is_service && /طاولة/.test(l.name)) return 'table';
    if (l.is_service && /توصيل/.test(l.name)) return 'delivery';
    if (l.is_service && /صالة/.test(l.name)) return 'hall';
    return '';
  };

  let service_table = Number(inv.service_table) || 0;
  let service_delivery = Number(inv.service_delivery) || 0;
  let service_hall = Number(inv.service_hall) || 0;
  if (parsed.data.items) {
    const svcLines = nextItems.filter(isSvcLine);
    service_table = svcLines.filter((l) => svcKey(l) === 'table').reduce((s, l) => s + l.total, 0);
    service_delivery = svcLines.filter((l) => svcKey(l) === 'delivery').reduce((s, l) => s + l.total, 0);
    service_hall = svcLines.filter((l) => svcKey(l) === 'hall').reduce((s, l) => s + l.total, 0);
  }

  const itemTotal = nextItems.filter((l) => !isSvcLine(l)).reduce((s, l) => s + l.total, 0);
  const serviceTotal = service_table + service_delivery + service_hall;
  const subtotal = itemTotal + serviceTotal;
  const discount = Number(inv.discount) || 0;
  const courtesy = Number(inv.courtesy_discount) || 0;
  const computedTotal = Math.max(0, subtotal - discount - courtesy);

  const nextPaymentStatus = isFree
    ? 'free'
    : inv.payment_status === 'free'
      ? (inv.paid_amount >= computedTotal && computedTotal > 0 ? 'paid' : 'unpaid')
      : inv.payment_status;
  const nextPaidAmount = isFree ? 0 : nextPaymentStatus === 'paid' ? computedTotal : Math.min(inv.paid_amount, computedTotal);

  const nextMods = [...(inv.modifications || [])];
  const nextLogs = [...(inv.edit_logs || [])];
  let nextStatus = inv.status;
  let nextStockApplied = inv.stock_applied !== false;

  if (parsed.data.mark_modified !== false && inv.status === 'printed' && parsed.data.modification?.type !== 'tag') {
    nextStatus = 'modified';
    nextLogs.push({ text: '✏️ بدء التعديل على الفاتورة المطبوعة', time: timeShort });
  }
  if (parsed.data.modification) {
    nextMods.push({
      type: parsed.data.modification.type,
      detail: parsed.data.modification.detail,
      time: parsed.data.modification.time || nowIso,
      ...(parsed.data.modification.tag !== undefined ? { tag: parsed.data.modification.tag } : {}),
    });
  }
  if (parsed.data.log_text) {
    nextLogs.push({ text: parsed.data.log_text, time: timeShort });
  }

  const tx = db.transaction(() => {
    // Stock delta if items changed and stock was already applied
    if (parsed.data.items && nextStockApplied) {
      const oldQtyById = new Map<string, { line: InvoiceLine; qty: number }>();
      for (const l of oldItems) {
        if (isSvcLine(l)) continue;
        const k = String(l.item_id || l.id);
        const prev = oldQtyById.get(k);
        oldQtyById.set(k, { line: l, qty: (prev?.qty || 0) + Number(l.qty || 0) });
      }
      const newQtyById = new Map<string, { line: InvoiceLine; qty: number }>();
      for (const l of nextItems) {
        if (isSvcLine(l)) continue;
        const k = String(l.item_id || l.id);
        const prev = newQtyById.get(k);
        newQtyById.set(k, { line: l, qty: (prev?.qty || 0) + Number(l.qty || 0) });
      }
      const allKeys = new Set([...oldQtyById.keys(), ...newQtyById.keys()]);
      const toDeduct: InvoiceLine[] = [];
      const toRestore: InvoiceLine[] = [];
      for (const k of allKeys) {
        const o = oldQtyById.get(k);
        const n = newQtyById.get(k);
        const diff = (n?.qty || 0) - (o?.qty || 0);
        if (diff > 0 && n) toDeduct.push({ ...n.line, qty: diff });
        if (diff < 0 && o) toRestore.push({ ...o.line, qty: Math.abs(diff) });
      }
      if (toDeduct.length) applyStockDeltaForLines(toDeduct, -1, inv.date, `تعديل فاتورة #${inv.no} (إضافة)`);
      if (toRestore.length) applyStockDeltaForLines(toRestore, 1, inv.date, `تعديل فاتورة #${inv.no} (إنقاص/حذف)`);
    } else if (isFree && !nextStockApplied) {
      // Tagging free deducts stock strictly once if not yet applied
      applyStockDeltaForLines(nextItems, -1, inv.date, `مبيعات فاتورة مجانية #${inv.no}`);
      nextStockApplied = true;
    }

    const nextKitchenStatus =
      parsed.data.modification?.type === 'add' && inv.kitchen_status === 'served'
        ? 'pending'
        : inv.kitchen_status || 'pending';

    db.prepare(`
      UPDATE invoices SET
        status = ?, payment_status = ?, invoice_tag = ?, subtotal = ?, total = ?, paid_amount = ?,
        service_table = ?, service_delivery = ?, service_hall = ?,
        notes = ?, items_json = ?, modifications_json = ?, edit_logs_json = ?,
        stock_applied = ?, kitchen_status = ?, modified_at = ?
      WHERE id = ?
    `).run(
      nextStatus,
      nextPaymentStatus,
      nextTag,
      subtotal,
      computedTotal,
      nextPaidAmount,
      service_table,
      service_delivery,
      service_hall,
      nextNotes,
      JSON.stringify(nextItems),
      JSON.stringify(nextMods),
      JSON.stringify(nextLogs),
      nextStockApplied ? 1 : 0,
      nextKitchenStatus,
      nowIso,
      inv.id
    );

    queueCloudOutbox('invoices', 'PATCH', { id: inv.id, total: computedTotal, status: nextStatus, invoice_tag: nextTag });
    writeAudit(actor, role, 'INVOICE_UPDATE', 'invoices', inv.id, {
      type: parsed.data.modification?.type,
      detail: parsed.data.modification?.detail,
    });
  });

  tx();
  res.json({ invoice: getInvoiceById(inv.id) });
});

app.post('/api/invoices/:id/pending', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({ reason: z.string().max(300).optional() });
  const parsed = schema.safeParse(req.body);
  const inv = getInvoiceById(req.params.id);
  if (!inv) {
    res.status(404).json({ error: 'الفاتورة غير موجودة' });
    return;
  }
  if (inv.is_online || inv.status === 'cancelled') {
    res.status(400).json({ error: 'لا يمكن تعليق هذه الفاتورة' });
    return;
  }
  const reason = (parsed.success && parsed.data.reason?.trim()) || 'تعليق';
  const timeShort = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  const logs = [...(inv.edit_logs || []), { text: `⏸️ تعليق: ${reason}`, time: timeShort }];
  db.prepare(`UPDATE invoices SET status = 'pending', pending_reason = ?, edit_logs_json = ?, modified_at = ? WHERE id = ?`).run(
    reason,
    JSON.stringify(logs),
    new Date().toISOString(),
    inv.id
  );
  writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'INVOICE_PENDING', 'invoices', inv.id, { reason });
  res.json({ invoice: getInvoiceById(inv.id) });
});

app.post('/api/invoices/:id/reopen', requireAuth, (req: AuthedRequest, res: Response) => {
  const inv = getInvoiceById(req.params.id);
  if (!inv) {
    res.status(404).json({ error: 'الفاتورة غير موجودة' });
    return;
  }
  if (inv.is_online || inv.status === 'cancelled') {
    res.status(400).json({ error: 'لا يمكن إعادة فتح هذه الفاتورة' });
    return;
  }
  const timeShort = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  const logs = [...(inv.edit_logs || []), { text: '🟢 إعادة فتح', time: timeShort }];
  db.prepare(`UPDATE invoices SET status = 'open', pending_reason = '', edit_logs_json = ?, modified_at = ? WHERE id = ?`).run(
    JSON.stringify(logs),
    new Date().toISOString(),
    inv.id
  );
  writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'INVOICE_REOPEN', 'invoices', inv.id);
  res.json({ invoice: getInvoiceById(inv.id) });
});

app.delete('/api/invoices/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const inv = getInvoiceById(req.params.id);
  if (!inv) {
    res.status(404).json({ error: 'الفاتورة غير موجودة' });
    return;
  }
  if (!inv.is_online) {
    res.status(400).json({ error: 'الحذف النهائي متاح فقط لفواتير الأونلاين؛ استخدم الإلغاء للفواتير الأخرى' });
    return;
  }
  const tx = db.transaction(() => {
    if (inv.stock_applied !== false && inv.status !== 'cancelled') {
      applyStockDeltaForLines(inv.items, 1, inv.date, `حذف فاتورة أونلاين #${inv.no}`);
    }
    db.prepare('DELETE FROM invoices WHERE id = ?').run(inv.id);
    writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'INVOICE_ONLINE_DELETE', 'invoices', inv.id, {
      no: inv.no,
      total: inv.total,
    });
  });
  tx();
  res.json({ ok: true });
});

app.post('/api/invoices/:id/cancel', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    reason: z.string().min(1).max(300),
    preparationState: z.enum(['prepared', 'unprepared']).optional(),
    cancelItemsMap: z.record(z.string(), z.enum(['prepared', 'returnable'])).optional(),
    returnableItemIds: z.array(z.string()).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'يرجى تحديد سبب الإلغاء' });
    return;
  }
  const inv = getInvoiceById(req.params.id);
  if (!inv) {
    res.status(404).json({ error: 'الفاتورة غير موجودة' });
    return;
  }
  if (inv.is_online) {
    res.status(400).json({ error: 'فواتير الأونلاين للقراءة فقط — استخدم الحذف النهائي عند الحاجة' });
    return;
  }
  if (inv.status === 'cancelled') {
    res.status(400).json({ error: 'الفاتورة ملغاة مسبقاً' });
    return;
  }

  const returnSet = new Set(parsed.data.returnableItemIds || []);
  const cancelMap: Record<string, string> = {};
  const returnableLines: InvoiceLine[] = [];
  const preparedLines: InvoiceLine[] = [];

  const nextItems = inv.items.map((l) => {
    const key = l.id || l.name;
    const mapped = parsed.data.cancelItemsMap?.[key];
    const isReturnable = mapped ? mapped === 'returnable' : returnSet.has(l.id);
    cancelMap[key] = isReturnable ? 'returnable' : 'prepared';
    if (isReturnable) returnableLines.push(l);
    else preparedLines.push(l);
    return { ...l, cancel_disposition: isReturnable ? ('returnable' as const) : ('prepared' as const) };
  });

  const preparationState = parsed.data.preparationState || (preparedLines.length > 0 ? 'prepared' : 'unprepared');
  cancelMap.__invoice_preparation = preparationState;
  const preparationLabel = preparationState === 'prepared' ? 'تم التحضير' : 'لم يتم التحضير';
  const lossItems = preparedLines.map((it) => `${it.qty}× ${it.name}`).join(', ');
  const retItems = returnableLines.map((it) => `${it.qty}× ${it.name}`).join(', ');
  const formattedReason =
    parsed.data.reason.trim() +
    ` | حالة التحضير: ${preparationLabel}` +
    (preparedLines.length ? ` | مواد مستهلكة (خسارة): ${lossItems}` : '') +
    (returnableLines.length ? ` | مواد مُرجعة للمخزون: ${retItems}` : '');

  const now = new Date().toISOString();
  const timeShort = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  const logs = [
    ...(inv.edit_logs || []),
    {
      text: `🔴 إلغاء: ${parsed.data.reason.trim()} — حالة التحضير: ${preparationLabel}${preparedLines.length ? ` — خسارة: ${lossItems}` : ''}${returnableLines.length ? ` — استرجاع: ${retItems}` : ''}`,
      time: timeShort,
    },
  ];
  const nextStockApplied = inv.stock_applied !== false && preparedLines.length > 0;

  const tx = db.transaction(() => {
    db.prepare(`
      UPDATE invoices SET
        status = 'cancelled', cancel_reason = ?, cancel_items_json = ?,
        cancelled_at = ?, items_json = ?, edit_logs_json = ?, stock_applied = ?
      WHERE id = ?
    `).run(
      formattedReason,
      JSON.stringify(cancelMap),
      now,
      JSON.stringify(nextItems),
      JSON.stringify(logs),
      nextStockApplied ? 1 : 0,
      inv.id
    );
    if (inv.stock_applied !== false) {
      if (returnableLines.length > 0) {
        applyStockDeltaForLines(returnableLines, 1, inv.date, `إرجاع مواد من فاتورة ملغاة #${inv.no}`);
      }
      if (preparedLines.length > 0) {
        logWasteForLines(preparedLines, inv.date, `خسارة إلغاء فاتورة #${inv.no} (${parsed.data.reason.trim()})`);
      }
    }
    if (inv.table_no) {
      db.prepare("UPDATE dining_tables SET status = 'available', current_invoice_id = NULL, updated_at = ? WHERE current_invoice_id = ?").run(
        now,
        inv.id
      );
    }
    writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'INVOICE_CANCEL', 'invoices', inv.id, {
      reason: parsed.data.reason,
      preparationState,
      returnableCount: returnableLines.length,
      preparedCount: preparedLines.length,
    });
  });
  tx();

  res.json({ invoice: getInvoiceById(inv.id) });
});

/* ── Delivery Agents & Assignment Routes ── */
app.get('/api/delivery/agents', requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({ agents: listDeliveryAgents() });
});

app.post('/api/delivery/agents', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(1, 'اسم العامل أو الشركة مطلوب').max(120),
    type: z.enum(['employee', 'company']),
    phone: z.string().max(40).optional(),
    fee_per_trip: z.number().min(0).max(10000000).optional(),
    notes: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات العامل غير صالحة' });
    return;
  }
  const id = `drv_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const fee = parsed.data.type === 'company' ? Math.round(parsed.data.fee_per_trip || 0) : Math.round(parsed.data.fee_per_trip || 0);
  db.prepare(`
    INSERT INTO delivery_agents (id, name, type, phone, fee_per_trip, notes, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    id,
    parsed.data.name.trim(),
    parsed.data.type,
    (parsed.data.phone || '').trim(),
    fee,
    (parsed.data.notes || '').trim(),
    now
  );
  queueCloudOutbox('delivery_agents', 'POST', { id, name: parsed.data.name.trim(), type: parsed.data.type });
  writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'DELIVERY_AGENT_CREATE', 'delivery_agents', id, {
    name: parsed.data.name.trim(),
    type: parsed.data.type,
  });
  res.status(201).json({ agent: getDeliveryAgentById(id), agents: listDeliveryAgents() });
});

app.patch('/api/delivery/agents/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(1).max(120).optional(),
    type: z.enum(['employee', 'company']).optional(),
    phone: z.string().max(40).optional(),
    fee_per_trip: z.number().min(0).max(10000000).optional(),
    notes: z.string().max(300).optional(),
    is_active: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات التعديل غير صالحة' });
    return;
  }
  const existing = getDeliveryAgentById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'العامل أو الشركة غير موجودة' });
    return;
  }
  const next = {
    name: parsed.data.name !== undefined ? parsed.data.name.trim() : existing.name,
    type: parsed.data.type !== undefined ? parsed.data.type : existing.type,
    phone: parsed.data.phone !== undefined ? parsed.data.phone.trim() : existing.phone,
    fee_per_trip: parsed.data.fee_per_trip !== undefined ? Math.round(parsed.data.fee_per_trip) : existing.fee_per_trip,
    notes: parsed.data.notes !== undefined ? parsed.data.notes.trim() : existing.notes,
    is_active: parsed.data.is_active !== undefined ? (parsed.data.is_active ? 1 : 0) : existing.is_active ? 1 : 0,
  };
  db.prepare(`
    UPDATE delivery_agents SET name = ?, type = ?, phone = ?, fee_per_trip = ?, notes = ?, is_active = ? WHERE id = ?
  `).run(next.name, next.type, next.phone, next.fee_per_trip, next.notes, next.is_active, existing.id);
  writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'DELIVERY_AGENT_UPDATE', 'delivery_agents', existing.id, next);
  res.json({ agent: getDeliveryAgentById(existing.id), agents: listDeliveryAgents() });
});

app.delete('/api/delivery/agents/:id', requireManager, (req: AuthedRequest, res: Response) => {
  const existing = getDeliveryAgentById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'العامل أو الشركة غير موجودة' });
    return;
  }
  db.prepare('DELETE FROM delivery_agents WHERE id = ?').run(existing.id);
  writeAudit('الإدارة', 'manager', 'DELIVERY_AGENT_DELETE', 'delivery_agents', existing.id, { name: existing.name });
  res.json({ ok: true, agents: listDeliveryAgents() });
});

app.post('/api/invoices/:id/delivery/assign', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    agent_id: z.string().min(1),
    fee: z.number().min(0).max(10000000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'اختر عامل أو شركة التوصيل' });
    return;
  }
  const inv = getInvoiceById(req.params.id);
  if (!inv) {
    res.status(404).json({ error: 'الفاتورة غير موجودة' });
    return;
  }
  if (!invoiceHasDeliveryService(inv)) {
    res.status(400).json({ error: 'هذه الفاتورة لا تحتوي على خدمة توصيل' });
    return;
  }
  if (inv.status === 'cancelled') {
    res.status(400).json({ error: 'لا يمكن إسناد فاتورة ملغاة' });
    return;
  }
  const agent = getDeliveryAgentById(parsed.data.agent_id);
  if (!agent) {
    res.status(404).json({ error: 'عامل أو شركة التوصيل غير موجودة' });
    return;
  }
  const assignedTime = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  const nextInfo = {
    ...(inv.delivery_info || {}),
    agent_id: agent.id,
    agent_name: agent.name,
    agent_type: agent.type,
    status: 'assigned' as const,
    fee: parsed.data.fee !== undefined ? Math.round(parsed.data.fee) : Math.round(agent.fee_per_trip || 0),
    assigned_at: assignedTime,
    delivered_at: '',
    customer_feedback: inv.delivery_info?.customer_feedback || '',
  };
  db.prepare('UPDATE invoices SET delivery_info_json = ?, modified_at = ? WHERE id = ?').run(
    JSON.stringify(nextInfo),
    new Date().toISOString(),
    inv.id
  );
  writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'DELIVERY_ASSIGN', 'invoices', inv.id, {
    agent_id: agent.id,
    agent_name: agent.name,
    fee: nextInfo.fee,
  });
  res.json({ invoice: getInvoiceById(inv.id) });
});

app.patch('/api/invoices/:id/delivery/status', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    status: z.enum(['pending', 'assigned', 'on_the_way', 'delivered']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'حالة التوصيل غير صالحة' });
    return;
  }
  const inv = getInvoiceById(req.params.id);
  if (!inv) {
    res.status(404).json({ error: 'الفاتورة غير موجودة' });
    return;
  }
  const prev = inv.delivery_info || { status: 'pending' as const };
  const nowTime = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  const nextInfo =
    parsed.data.status === 'pending'
      ? {
          status: 'pending' as const,
          fee: 0,
          customer_feedback: prev.customer_feedback || '',
        }
      : {
          ...prev,
          status: parsed.data.status,
          ...(parsed.data.status === 'delivered' ? { delivered_at: nowTime } : {}),
        };
  db.prepare('UPDATE invoices SET delivery_info_json = ?, modified_at = ? WHERE id = ?').run(
    JSON.stringify(nextInfo),
    new Date().toISOString(),
    inv.id
  );
  writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'DELIVERY_STATUS_UPDATE', 'invoices', inv.id, {
    status: parsed.data.status,
  });
  res.json({ invoice: getInvoiceById(inv.id) });
});

app.patch('/api/invoices/:id/delivery/feedback', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({ customer_feedback: z.string().max(500) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'الملاحظة غير صالحة' });
    return;
  }
  const inv = getInvoiceById(req.params.id);
  if (!inv) {
    res.status(404).json({ error: 'الفاتورة غير موجودة' });
    return;
  }
  const nextInfo = {
    ...(inv.delivery_info || { status: 'pending' as const }),
    customer_feedback: parsed.data.customer_feedback.trim(),
  };
  db.prepare('UPDATE invoices SET delivery_info_json = ?, modified_at = ? WHERE id = ?').run(
    JSON.stringify(nextInfo),
    new Date().toISOString(),
    inv.id
  );
  res.json({ invoice: getInvoiceById(inv.id) });
});

app.post('/api/print/delivery-statement', requireAuth, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    agentId: z.string().min(1),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات طباعة الكشف غير صالحة' });
    return;
  }
  const agent = getDeliveryAgentById(parsed.data.agentId);
  if (!agent) {
    res.status(404).json({ error: 'العامل أو الشركة غير موجودة' });
    return;
  }
  const allInvs = listInvoices(parsed.data.day);
  const agentInvs = allInvs.filter(
    (inv) => inv.status !== 'cancelled' && invoiceHasDeliveryService(inv) && inv.delivery_info?.agent_id === agent.id
  );
  const job = await dispatchDeliveryStatementJob(agent, agentInvs);
  writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'DELIVERY_STATEMENT_PRINT', 'delivery_agents', agent.id, {
    invoiceCount: agentInvs.length,
  });
  res.json({ job });
});

/* ── Tables ── */
app.get('/api/tables', requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({ tables: listTables() });
});

app.patch('/api/tables/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    status: z.enum(['available', 'occupied', 'reserved']),
    current_invoice_id: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'حالة الطاولة غير صالحة' });
    return;
  }
  const existing = db.prepare('SELECT id FROM dining_tables WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'الطاولة غير موجودة' });
    return;
  }
  db.prepare('UPDATE dining_tables SET status = ?, current_invoice_id = ?, updated_at = ? WHERE id = ?').run(
    parsed.data.status,
    parsed.data.status === 'available' ? null : parsed.data.current_invoice_id ?? null,
    new Date().toISOString(),
    req.params.id
  );
  res.json({ tables: listTables() });
});

/* ── Inventory & Warehouse ── */
app.get('/api/inventory', requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({
    materials: listMaterials(),
    logs: listInventoryLogs(150),
  });
});

app.post('/api/inventory/move', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    material_id: z.string().min(1),
    type: z.enum(['in', 'out', 'stocktake', 'prep']),
    qty: z.number().min(0).max(1000000),
    note: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات حركة المخزون غير صالحة' });
    return;
  }
  const mat = db.prepare('SELECT * FROM inventory_materials WHERE id = ?').get(parsed.data.material_id) as
    | Record<string, unknown>
    | undefined;
  if (!mat) {
    res.status(404).json({ error: 'المادة غير موجودة' });
    return;
  }
  const current = Number(mat.qty) || 0;
  let nextQty = current;
  if (parsed.data.type === 'in') nextQty = current + parsed.data.qty;
  else if (parsed.data.type === 'out') nextQty = Math.max(0, current - parsed.data.qty);
  else nextQty = parsed.data.qty; // stocktake or prep (daily replacement weight entry)

  const now = new Date().toISOString();
  const day = businessDay();
  const tx = db.transaction(() => {
    db.prepare('UPDATE inventory_materials SET qty = ?, updated_at = ? WHERE id = ?').run(
      Number(nextQty.toFixed(4)),
      now,
      parsed.data.material_id
    );
    db.prepare(`
      INSERT INTO inventory_log (id, material_id, date, type, qty, note, auto, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      `il_${crypto.randomUUID()}`,
      parsed.data.material_id,
      day,
      parsed.data.type,
      Number(parsed.data.qty.toFixed(4)),
      parsed.data.note || '',
      now
    );
    writeAudit('الإدارة', 'manager', 'INVENTORY_MOVE', 'inventory_materials', parsed.data.material_id, parsed.data);
  });
  tx();

  res.json({ materials: listMaterials(), logs: listInventoryLogs(150) });
});

/* ── Expenditures & Purchases ── */
app.get('/api/expenditures', requireAuth, (req: AuthedRequest, res: Response) => {
  const day = businessDay();
  if (req.userRole === 'manager') {
    const expenditures = db.prepare('SELECT * FROM expenditures ORDER BY date DESC, created_at DESC LIMIT 200').all();
    const purchases = db.prepare('SELECT * FROM material_purchases ORDER BY date DESC, created_at DESC LIMIT 200').all();
    res.json({ expenditures, purchases });
    return;
  }
  const expenditures = db
    .prepare('SELECT * FROM expenditures WHERE date = ? ORDER BY created_at DESC LIMIT 200')
    .all(day);
  res.json({ expenditures, purchases: [] });
});

app.post('/api/expenditures', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    category: z.string().min(1).max(100),
    amount: z.number().positive().max(100000000),
    note: z.string().max(300).optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات المصروف غير صالحة' });
    return;
  }
  const id = `exp_${crypto.randomUUID()}`;
  const shift = timedCashier();
  const day = parsed.data.date || businessDay();
  db.prepare(`
    INSERT INTO expenditures (id, date, category, amount, note, shift_key, cashier_key, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, day, parsed.data.category.trim(), parsed.data.amount, parsed.data.note || '', shift.shift_key, 'manager', new Date().toISOString());
  writeAudit('الإدارة', 'manager', 'EXPENDITURE_CREATE', 'expenditures', id, parsed.data);
  res.status(201).json({ id });
});

app.delete('/api/expenditures/:id', requireManager, (req: AuthedRequest, res: Response) => {
  const row = db.prepare('SELECT * FROM expenditures WHERE id = ?').get(req.params.id) as
    | { id: string; category: string; amount: number }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'المصروف غير موجود' });
    return;
  }
  db.prepare('DELETE FROM expenditures WHERE id = ?').run(req.params.id);
  writeAudit('الإدارة', 'manager', 'EXPENDITURE_DELETE', 'expenditures', row.id, {
    category: row.category,
    amount: row.amount,
  });
  res.json({ ok: true });
});

/* ── Admin Warehouse Item Creation ── */
app.post('/api/warehouse/items', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(1).max(160),
    category: z.enum(['مواد غذائية', 'زيوت', 'بهارات وتوابل', 'تعبئة وتغليف', 'منظفات', 'أخرى']),
    unit: z.string().min(1).max(40),
    qty: z.number().min(0).max(1000000),
    min_qty: z.number().min(0).max(1000000).optional(),
    cost_per_unit: z.number().min(0).max(100000000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات مادة المستودع غير صالحة' });
    return;
  }
  const now = new Date().toISOString();
  const day = businessDay();
  const id = `wh_${crypto.randomUUID().slice(0, 8)}`;
  const fullCategory = `مستودع - ${parsed.data.category}`;
  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO inventory_materials (id, name, category, unit, qty, min_qty, cost_per_unit, loaves_per_bundle, trackable, recipe_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, '[]', ?)
    `).run(
      id,
      parsed.data.name.trim(),
      fullCategory,
      parsed.data.unit.trim(),
      Number(parsed.data.qty.toFixed(4)),
      Number((parsed.data.min_qty || 0).toFixed(4)),
      Number((parsed.data.cost_per_unit || 0).toFixed(4)),
      now
    );
    if (parsed.data.qty > 0) {
      db.prepare(`
        INSERT INTO inventory_log (id, material_id, date, type, qty, note, auto, created_at)
        VALUES (?, ?, ?, 'in', ?, 'رصيد افتتاحي في المستودع', 0, ?)
      `).run(`il_${crypto.randomUUID()}`, id, day, Number(parsed.data.qty.toFixed(4)), now);
    }
    writeAudit('الإدارة', 'manager', 'WAREHOUSE_ITEM_CREATE', 'inventory_materials', id, parsed.data);
  });
  tx();
  res.status(201).json({ id, materials: listMaterials(), logs: listInventoryLogs(150) });
});

/* ── Suppliers (Manager) ── */
app.get('/api/suppliers', requireManager, (_req: AuthedRequest, res: Response) => {
  res.json({ suppliers: listSuppliers() });
});

app.post('/api/suppliers', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(1).max(160),
    phone: z.string().max(40).optional(),
    category: z.string().max(80).optional(),
    materials: z.string().max(300).optional(),
    previous_balance: z.number().min(0).max(1000000000).optional(),
    notes: z.string().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات المورد غير صالحة' });
    return;
  }
  const id = `sup_${crypto.randomUUID().slice(0, 8)}`;
  const prevBal = Number(parsed.data.previous_balance) || 0;
  db.prepare(`
    INSERT INTO suppliers (id, name, phone, category, materials, previous_balance, balance, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    parsed.data.name.trim(),
    parsed.data.phone?.trim() || '',
    parsed.data.category?.trim() || '',
    parsed.data.materials?.trim() || '',
    prevBal,
    prevBal,
    parsed.data.notes?.trim() || '',
    new Date().toISOString()
  );
  writeAudit('الإدارة', 'manager', 'SUPPLIER_CREATE', 'suppliers', id, parsed.data);
  res.status(201).json({ id, suppliers: listSuppliers() });
});

app.patch('/api/suppliers/:id', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(1).max(160).optional(),
    phone: z.string().max(40).optional(),
    category: z.string().max(80).optional(),
    materials: z.string().max(300).optional(),
    previous_balance: z.number().min(0).max(1000000000).optional(),
    notes: z.string().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات تعديل المورد غير صالحة' });
    return;
  }
  const existing = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'المورد غير موجود' });
    return;
  }
  const nextPrev =
    parsed.data.previous_balance !== undefined ? parsed.data.previous_balance : Number(existing.previous_balance) || 0;
  db.prepare(`
    UPDATE suppliers SET name = ?, phone = ?, category = ?, materials = ?, previous_balance = ?, balance = ?, notes = ?
    WHERE id = ?
  `).run(
    parsed.data.name?.trim() ?? String(existing.name || ''),
    parsed.data.phone?.trim() ?? String(existing.phone || ''),
    parsed.data.category?.trim() ?? String(existing.category || ''),
    parsed.data.materials?.trim() ?? String(existing.materials || ''),
    nextPrev,
    nextPrev,
    parsed.data.notes?.trim() ?? String(existing.notes || ''),
    req.params.id
  );
  writeAudit('الإدارة', 'manager', 'SUPPLIER_UPDATE', 'suppliers', req.params.id, parsed.data);
  res.json({ suppliers: listSuppliers() });
});

app.delete('/api/suppliers/:id', requireManager, (req: AuthedRequest, res: Response) => {
  const existing = db.prepare('SELECT name FROM suppliers WHERE id = ?').get(req.params.id) as { name: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'المورد غير موجود' });
    return;
  }
  db.prepare('DELETE FROM suppliers WHERE id = ?').run(req.params.id);
  writeAudit('الإدارة', 'manager', 'SUPPLIER_DELETE', 'suppliers', req.params.id, { name: existing.name });
  res.json({ ok: true, suppliers: listSuppliers() });
});

/* ── Employees (Manager) ── */
app.get('/api/employees', requireManager, (_req: AuthedRequest, res: Response) => {
  res.json({ employees: listEmployees() });
});

app.post('/api/employees', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(1).max(160),
    role: z.string().min(1).max(80),
    phone: z.string().max(40).optional(),
    shift: z.string().max(60).optional(),
    salary_type: z.enum(['daily', 'weekly', 'monthly']).optional(),
    salary: z.number().min(0).max(1000000000).optional(),
    status: z.enum(['active', 'inactive']).optional(),
    notes: z.string().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات الموظف غير صالحة' });
    return;
  }
  const id = `emp_${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(`
    INSERT INTO employees (id, name, role, phone, shift, salary_type, salary, status, notes, logs_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?)
  `).run(
    id,
    parsed.data.name.trim(),
    parsed.data.role.trim(),
    parsed.data.phone?.trim() || '',
    parsed.data.shift?.trim() || 'صباحية',
    parsed.data.salary_type || 'monthly',
    Number(parsed.data.salary) || 0,
    parsed.data.status || 'active',
    parsed.data.notes?.trim() || '',
    new Date().toISOString()
  );
  writeAudit('الإدارة', 'manager', 'EMPLOYEE_CREATE', 'employees', id, parsed.data);
  res.status(201).json({ id, employees: listEmployees() });
});

app.patch('/api/employees/:id', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(1).max(160).optional(),
    role: z.string().min(1).max(80).optional(),
    phone: z.string().max(40).optional(),
    shift: z.string().max(60).optional(),
    salary_type: z.enum(['daily', 'weekly', 'monthly']).optional(),
    salary: z.number().min(0).max(1000000000).optional(),
    status: z.enum(['active', 'inactive']).optional(),
    notes: z.string().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات تعديل الموظف غير صالحة' });
    return;
  }
  const existing = getEmployeeById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'الموظف غير موجود' });
    return;
  }
  db.prepare(`
    UPDATE employees SET name = ?, role = ?, phone = ?, shift = ?, salary_type = ?, salary = ?, status = ?, notes = ?
    WHERE id = ?
  `).run(
    parsed.data.name?.trim() ?? existing.name,
    parsed.data.role?.trim() ?? existing.role,
    parsed.data.phone?.trim() ?? existing.phone,
    parsed.data.shift?.trim() ?? existing.shift,
    parsed.data.salary_type ?? existing.salary_type,
    parsed.data.salary !== undefined ? parsed.data.salary : existing.salary,
    parsed.data.status ?? existing.status,
    parsed.data.notes?.trim() ?? existing.notes,
    existing.id
  );
  writeAudit('الإدارة', 'manager', 'EMPLOYEE_UPDATE', 'employees', existing.id, parsed.data);
  res.json({ employees: listEmployees() });
});

app.delete('/api/employees/:id', requireManager, (req: AuthedRequest, res: Response) => {
  const existing = getEmployeeById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'الموظف غير موجود' });
    return;
  }
  db.prepare('DELETE FROM employees WHERE id = ?').run(existing.id);
  writeAudit('الإدارة', 'manager', 'EMPLOYEE_DELETE', 'employees', existing.id, { name: existing.name });
  res.json({ ok: true, employees: listEmployees() });
});

app.post('/api/employees/:id/logs', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    type: z.enum(['salary', 'advance', 'bonus', 'deduction']),
    amount: z.number().positive().max(1000000000),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    note: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات الحركة المالية غير صالحة' });
    return;
  }
  const existing = getEmployeeById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'الموظف غير موجود' });
    return;
  }
  const entry = {
    id: `el_${crypto.randomUUID().slice(0, 8)}`,
    date: parsed.data.date || businessDay(),
    type: parsed.data.type,
    amount: parsed.data.amount,
    note: parsed.data.note?.trim() || '',
    created_at: new Date().toISOString(),
  };
  const nextLogs = [entry, ...(existing.logs || [])];
  db.prepare('UPDATE employees SET logs_json = ? WHERE id = ?').run(JSON.stringify(nextLogs), existing.id);
  writeAudit('الإدارة', 'manager', 'EMPLOYEE_LOG_ADD', 'employees', existing.id, {
    employee: existing.name,
    ...entry,
  });
  res.status(201).json({ employees: listEmployees() });
});

app.delete('/api/employees/:id/logs/:logId', requireManager, (req: AuthedRequest, res: Response) => {
  const existing = getEmployeeById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'الموظف غير موجود' });
    return;
  }
  const nextLogs = (existing.logs || []).filter((l) => l.id !== req.params.logId);
  db.prepare('UPDATE employees SET logs_json = ? WHERE id = ?').run(JSON.stringify(nextLogs), existing.id);
  writeAudit('الإدارة', 'manager', 'EMPLOYEE_LOG_DELETE', 'employees', existing.id, { logId: req.params.logId });
  res.json({ employees: listEmployees() });
});

/* ── Contracts (Manager) ── */
app.get('/api/contracts', requireManager, (_req: AuthedRequest, res: Response) => {
  res.json({ contracts: listContracts() });
});

app.post('/api/contracts', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    client_name: z.string().min(1).max(160),
    phone: z.string().max(40).optional(),
    type: z.enum(['daily', 'weekly', 'monthly', 'custom']),
    status: z.enum(['active', 'paused', 'expired', 'cancelled']).optional(),
    start_date: z.string().max(20).optional(),
    end_date: z.string().max(20).optional(),
    total_value: z.number().min(0).max(1000000000),
    notes: z.string().max(500).optional(),
    items: z
      .array(
        z.object({
          id: z.string(),
          item_id: z.string().optional(),
          name: z.string(),
          qty: z.number().positive(),
          price: z.number().min(0),
        })
      )
      .optional(),
    installments: z
      .array(
        z.object({
          id: z.string(),
          title: z.string(),
          amount: z.number().min(0),
          due_date: z.string(),
          paid: z.boolean(),
          paid_at: z.string().optional(),
        })
      )
      .optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات العقد غير صالحة' });
    return;
  }
  const id = `con_${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(`
    INSERT INTO contracts (id, client_name, phone, type, status, start_date, end_date, total_value, notes, items_json, installments_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    parsed.data.client_name.trim(),
    parsed.data.phone?.trim() || '',
    parsed.data.type,
    parsed.data.status || 'active',
    parsed.data.start_date || businessDay(),
    parsed.data.end_date || '',
    parsed.data.total_value,
    parsed.data.notes?.trim() || '',
    JSON.stringify(parsed.data.items || []),
    JSON.stringify(parsed.data.installments || []),
    new Date().toISOString()
  );
  writeAudit('الإدارة', 'manager', 'CONTRACT_CREATE', 'contracts', id, {
    client: parsed.data.client_name,
    total_value: parsed.data.total_value,
  });
  res.status(201).json({ id, contracts: listContracts() });
});

app.patch('/api/contracts/:id', requireManager, (req: AuthedRequest, res: Response) => {
  const existing = getContractById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'العقد غير موجود' });
    return;
  }
  const body = req.body as Partial<{
    client_name: string;
    phone: string;
    type: 'daily' | 'weekly' | 'monthly' | 'custom';
    status: 'active' | 'paused' | 'expired' | 'cancelled';
    start_date: string;
    end_date: string;
    total_value: number;
    notes: string;
    items: unknown[];
    installments: unknown[];
  }>;
  db.prepare(`
    UPDATE contracts SET client_name = ?, phone = ?, type = ?, status = ?, start_date = ?, end_date = ?, total_value = ?, notes = ?, items_json = ?, installments_json = ?
    WHERE id = ?
  `).run(
    body.client_name?.trim() || existing.client_name,
    body.phone !== undefined ? body.phone.trim() : existing.phone,
    body.type || existing.type,
    body.status || existing.status,
    body.start_date !== undefined ? body.start_date : existing.start_date,
    body.end_date !== undefined ? body.end_date : existing.end_date,
    body.total_value !== undefined ? Number(body.total_value) || 0 : existing.total_value,
    body.notes !== undefined ? body.notes.trim() : existing.notes,
    JSON.stringify(Array.isArray(body.items) ? body.items : existing.items),
    JSON.stringify(Array.isArray(body.installments) ? body.installments : existing.installments),
    existing.id
  );
  writeAudit('الإدارة', 'manager', 'CONTRACT_UPDATE', 'contracts', existing.id, { client: body.client_name || existing.client_name, status: body.status || existing.status });
  res.json({ contracts: listContracts() });
});

app.post('/api/contracts/:id/installments/:instId/pay', requireManager, (req: AuthedRequest, res: Response) => {
  const existing = getContractById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'العقد غير موجود' });
    return;
  }
  const now = new Date().toISOString();
  const nextInst = existing.installments.map((inst) =>
    inst.id === req.params.instId ? { ...inst, paid: true, paid_at: now } : inst
  );
  db.prepare('UPDATE contracts SET installments_json = ? WHERE id = ?').run(JSON.stringify(nextInst), existing.id);
  writeAudit('الإدارة', 'manager', 'CONTRACT_INSTALLMENT_PAID', 'contracts', existing.id, { instId: req.params.instId });
  res.json({ contracts: listContracts() });
});

app.delete('/api/contracts/:id', requireManager, (req: AuthedRequest, res: Response) => {
  const existing = getContractById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'العقد غير موجود' });
    return;
  }
  db.prepare('DELETE FROM contracts WHERE id = ?').run(existing.id);
  writeAudit('الإدارة', 'manager', 'CONTRACT_DELETE', 'contracts', existing.id, { client: existing.client_name });
  res.json({ ok: true, contracts: listContracts() });
});

/* ── Audit Log (Manager) ── */
app.get('/api/audit-log', requireManager, (_req: AuthedRequest, res: Response) => {
  res.json({ logs: listAuditLogs(300) });
});

/* ── Unified Inputs Modal Routes (Cashier & Manager) ── */
function normalizeMatName(value: string): string {
  return String(value || '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/[ًٌٍَُِّْـ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function isWarehouseRow(row: { id?: unknown; category?: unknown }): boolean {
  const cat = String(row.category || '').trim();
  const idStr = String(row.id || '');
  return /^مستودع(?:\s|-|$)/.test(cat) || idStr.startsWith('wh_');
}

function ensureRestaurantMaterialRow(name: string, category: string, unit: string, now: string): string {
  const targetNorm = normalizeMatName(name);
  const unitClean = String(unit || 'قطعة').trim() || 'قطعة';
  const rows = db.prepare('SELECT id, name, category, unit FROM inventory_materials').all() as Array<{
    id: string;
    name: string;
    category: string;
    unit: string;
  }>;
  const found = rows.find(
    (r) => !isWarehouseRow(r) && normalizeMatName(r.name) === targetNorm && String(r.unit || '').trim() === unitClean
  );
  if (found) return found.id;

  const newId = `inv_${crypto.randomUUID()}`;
  db.prepare(`
    INSERT INTO inventory_materials (id, name, category, unit, qty, min_qty, cost_per_unit, loaves_per_bundle, trackable, recipe_json, updated_at)
    VALUES (?, ?, ?, ?, 0, 0, 0, NULL, 1, '[]', ?)
  `).run(newId, name.trim(), (category || 'عام').trim(), unitClean, now);
  return newId;
}

app.post('/api/inputs/transfer', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    source_id: z.string().min(1),
    target_category: z.enum(['مواد غذائية', 'زيوت', 'بهارات وتوابل', 'تعبئة وتغليف', 'منظفات', 'أخرى']),
    qty: z.number().positive().max(1000000),
    note: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات الترحيل غير صالحة' });
    return;
  }
  const source = db.prepare('SELECT * FROM inventory_materials WHERE id = ?').get(parsed.data.source_id) as
    | { id: string; name: string; category: string; unit: string; qty: number }
    | undefined;
  if (!source || !isWarehouseRow(source)) {
    res.status(404).json({ error: 'المادة غير موجودة في المستودع' });
    return;
  }
  const currentQty = Number(source.qty) || 0;
  if (parsed.data.qty > currentQty + 1e-9) {
    res.status(400).json({ error: 'الكمية أكبر من رصيد المستودع المتاح' });
    return;
  }

  const now = new Date().toISOString();
  const day = businessDay();
  const transferId = `tr_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const isMgr = req.userRole === 'manager';
  const shift = timedCashier();
  const actor = isMgr ? 'الإدارة' : shift.label;
  const ctxLabel = isMgr ? 'شاشة الإدارة' : 'شاشة الكاشير';
  const noteText = parsed.data.note?.trim() ? ` — ${parsed.data.note.trim()}` : '';
  const unit = source.unit || 'قطعة';

  const tx = db.transaction(() => {
    const nextSourceQty = Math.max(0, Number((currentQty - parsed.data.qty).toFixed(4)));
    db.prepare('UPDATE inventory_materials SET qty = ?, updated_at = ? WHERE id = ?').run(nextSourceQty, now, source.id);
    db.prepare(`
      INSERT INTO inventory_log (id, material_id, date, type, qty, note, auto, created_at)
      VALUES (?, ?, ?, 'out', ?, ?, 0, ?)
    `).run(
      `il_${crypto.randomUUID()}`,
      source.id,
      day,
      Number(parsed.data.qty.toFixed(4)),
      `ترحيل إلى مخزون المطعم [رقم الحركة: ${transferId}] [السياق: ${ctxLabel}]${noteText}`,
      now
    );

    const targetId = ensureRestaurantMaterialRow(source.name, parsed.data.target_category, unit, now);
    const targetRow = db.prepare('SELECT qty FROM inventory_materials WHERE id = ?').get(targetId) as { qty: number };
    const nextTargetQty = Number(((Number(targetRow.qty) || 0) + parsed.data.qty).toFixed(4));
    db.prepare('UPDATE inventory_materials SET qty = ?, updated_at = ? WHERE id = ?').run(nextTargetQty, now, targetId);
    db.prepare(`
      INSERT INTO inventory_log (id, material_id, date, type, qty, note, auto, created_at)
      VALUES (?, ?, ?, 'in', ?, ?, 0, ?)
    `).run(
      `il_${crypto.randomUUID()}`,
      targetId,
      day,
      Number(parsed.data.qty.toFixed(4)),
      `ترحيل من المستودع: ${source.name} [رقم الحركة: ${transferId}] [السياق: ${ctxLabel}]${noteText}`,
      now
    );

    writeAudit(actor, isMgr ? 'manager' : shift.key, 'INVENTORY_TRANSFER', 'inventory_materials', targetId, {
      transferId,
      source: source.name,
      qty: parsed.data.qty,
      unit,
      targetCategory: parsed.data.target_category,
    });
  });
  tx();

  res.status(201).json({
    ok: true,
    transferId,
    materials: listMaterials(),
    logs: listInventoryLogs(150),
  });
});

app.post('/api/inputs/purchase', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    group: z.enum(['produce', 'poultry', 'oils', 'bread', 'eggs', 'cleaning', 'other']),
    category: z.string().min(1).max(120),
    item_name: z.string().min(1).max(160),
    input_unit: z.string().min(1).max(40),
    input_qty: z.number().positive().max(1000000),
    weight_kg: z.number().min(0).max(1000000).optional(),
    note: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات المشتريات غير صالحة' });
    return;
  }

  let convertedQty = parsed.data.input_qty;
  let convertedUnit = parsed.data.input_unit.trim();
  let factor = 1;
  if (parsed.data.group === 'oils' && convertedUnit === 'تنكة') {
    factor = 16;
    convertedQty = parsed.data.input_qty * 16;
    convertedUnit = 'كغ';
  } else if (parsed.data.group === 'eggs' && convertedUnit === 'كرتون') {
    factor = 30;
    convertedQty = parsed.data.input_qty * 30;
    convertedUnit = 'بيضة';
  }

  const now = new Date().toISOString();
  const day = businessDay();
  const purchaseId = `pur_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const isMgr = req.userRole === 'manager';
  const shift = timedCashier();
  const actor = isMgr ? 'الإدارة' : shift.label;
  const ctxLabel = isMgr ? 'شاشة الإدارة' : 'شاشة الكاشير';
  const weightKg = Number(parsed.data.weight_kg) || 0;
  const noteExtra = parsed.data.note?.trim() ? ` — ${parsed.data.note.trim()}` : '';
  const detail = `شراء مباشر [رقم الحركة: ${purchaseId}] [السياق: ${ctxLabel}] — المدخل: ${parsed.data.input_qty} ${parsed.data.input_unit}${factor !== 1 ? ` = ${convertedQty} ${convertedUnit}` : ''}${weightKg > 0 ? ` — الوزن: ${weightKg} كغ` : ''}${noteExtra}`;

  const tx = db.transaction(() => {
    const targetId = ensureRestaurantMaterialRow(parsed.data.item_name, parsed.data.category, convertedUnit, now);
    const targetRow = db.prepare('SELECT qty FROM inventory_materials WHERE id = ?').get(targetId) as { qty: number };
    const nextQty = Number(((Number(targetRow.qty) || 0) + convertedQty).toFixed(4));
    db.prepare('UPDATE inventory_materials SET qty = ?, updated_at = ? WHERE id = ?').run(nextQty, now, targetId);

    db.prepare(`
      INSERT INTO inventory_log (id, material_id, date, type, qty, note, auto, created_at)
      VALUES (?, ?, ?, 'in', ?, ?, 0, ?)
    `).run(`il_${crypto.randomUUID()}`, targetId, day, Number(convertedQty.toFixed(4)), detail, now);

    db.prepare(`
      INSERT INTO material_purchases (id, date, material_id, material_name, qty, unit, unit_cost, total, supplier_name, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)
    `).run(
      purchaseId,
      day,
      targetId,
      parsed.data.item_name.trim(),
      Number(convertedQty.toFixed(4)),
      convertedUnit,
      ctxLabel,
      detail,
      now
    );

    writeAudit(actor, isMgr ? 'manager' : shift.key, 'INPUT_PURCHASE', 'material_purchases', purchaseId, {
      item: parsed.data.item_name,
      category: parsed.data.category,
      convertedQty,
      convertedUnit,
      inputQty: parsed.data.input_qty,
      inputUnit: parsed.data.input_unit,
      weightKg,
    });
  });
  tx();

  res.status(201).json({
    ok: true,
    purchaseId,
    convertedQty,
    convertedUnit,
    materials: listMaterials(),
    logs: listInventoryLogs(150),
  });
});

app.post('/api/inputs/expense', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    category: z.string().min(1).max(120),
    amount: z.number().positive().max(100000000),
    title: z.string().max(160).optional(),
    note: z.string().min(1).max(300),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'يرجى إدخال تصنيف ومبلغ وبيان المصروف' });
    return;
  }

  const id = `exp_${crypto.randomUUID()}`;
  const shift = timedCashier();
  const isMgr = req.userRole === 'manager';
  const actor = isMgr ? 'الإدارة' : shift.label;
  const ctxLabel = isMgr ? 'شاشة الإدارة' : 'شاشة الكاشير';
  const day = parsed.data.date || businessDay();
  const fullNote = ['مدخلات', ctxLabel, `بواسطة: ${actor}`, parsed.data.title?.trim(), parsed.data.note.trim()]
    .filter(Boolean)
    .join(' — ');
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO expenditures (id, date, category, amount, note, shift_key, cashier_key, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, day, parsed.data.category.trim(), parsed.data.amount, fullNote, shift.shift_key, isMgr ? 'manager' : shift.key, now);

  writeAudit(actor, isMgr ? 'manager' : shift.key, 'INPUT_EXPENSE', 'expenditures', id, {
    category: parsed.data.category,
    amount: parsed.data.amount,
    title: parsed.data.title || '',
    note: parsed.data.note,
  });

  const expenditures = isMgr
    ? db.prepare('SELECT * FROM expenditures ORDER BY date DESC, created_at DESC LIMIT 200').all()
    : db.prepare('SELECT * FROM expenditures WHERE date = ? ORDER BY created_at DESC LIMIT 200').all(day);

  res.status(201).json({ ok: true, id, expenditures });
});

/* ── Shift & Cashbox Session Routes ── */
function computeShiftSnapshot(day: string, invoicesList: InvoiceRecord[], expTotal: number, openingCash: number) {
  const issued = invoicesList.filter(
    (i) => i.date === day && ['printed', 'modified', 'cancelled'].includes(i.status)
  );
  let salesTotal = 0;
  let cashCollected = 0;
  let deferredUnpaid = 0;
  let partialPaid = 0;
  let byTable = 0;
  let byTakeaway = 0;
  let byDelivery = 0;
  let cancelledCount = 0;

  for (const inv of issued) {
    if (inv.status === 'cancelled') {
      cancelledCount += 1;
      continue;
    }
    const isFree = inv.invoice_tag === 'مجاني' || inv.invoice_tag === 'ضيافة' || inv.payment_status === 'free';
    const invTotal = isFree ? 0 : Math.max(0, Number(inv.total) || 0);
    const paidHist = (inv.payment_history || []).reduce(
      (s, p) => (p.status === 'paid' ? s + (Number(p.amount) || 0) : s - (Number(p.amount) || 0)),
      0
    );
    const collected = isFree ? 0 : Math.min(invTotal, Math.max(0, paidHist || Number(inv.paid_amount) || 0));
    const unpaid = isFree ? 0 : Math.max(0, invTotal - collected);

    salesTotal += collected;
    cashCollected += collected;
    deferredUnpaid += unpaid;
    if (inv.pay_type === 'partial') partialPaid += collected;

    if (inv.type === 'dinein') byTable += collected;
    else if (invoiceHasDeliveryService(inv)) byDelivery += collected;
    else byTakeaway += collected;
  }

  return {
    invoicesCount: issued.length,
    cancelledCount,
    salesTotal,
    cashCollected,
    deferredUnpaid,
    partialPaid,
    byTable,
    byTakeaway,
    byDelivery,
    expenditures: expTotal,
    expectedCash: Math.max(0, openingCash + cashCollected - expTotal),
  };
}

app.get('/api/session', requireAuth, (_req: AuthedRequest, res: Response) => {
  const day = businessDay();
  const session = getCashierSession();
  const history = listShiftsHistory(200);
  const expenditures = db
    .prepare('SELECT * FROM expenditures WHERE date = ? ORDER BY created_at DESC LIMIT 200')
    .all(day);
  res.json({ session, history, expenditures });
});

app.post('/api/session/shift/open', requireAuth, (req: AuthedRequest, res: Response) => {
  const shift = timedCashier();
  const role = req.userRole || 'cashier';
  const current = getCashierSession();
  const next = saveCashierSession({
    ...current,
    shift_open: true,
    shift_opened_at: new Date().toISOString(),
    cashier_key: role === 'manager' ? 'manager' : shift.key,
    shift_kind: role === 'manager' ? 'manager' : shift.key,
    shift_key: `${role === 'manager' ? 'manager' : shift.key}:${shift.date}:${Date.now()}`,
    cashier_name: role === 'manager' ? 'الإدارة' : shift.label,
  });
  writeAudit(next.cashier_name, role, 'SHIFT_OPEN', 'settings', 'cashier_session', { shift_key: next.shift_key });
  res.json({ session: next });
});

app.post('/api/session/cashbox/open', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({ opening_cash: z.number().min(0).max(1000000000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'مبلغ الافتتاح غير صالح' });
    return;
  }
  const current = getCashierSession();
  const nowTime = new Date().toLocaleTimeString('ar-SY-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
  const next = saveCashierSession({
    ...current,
    opening_cash: Math.round(parsed.data.opening_cash),
    cashbox_open: true,
    cashbox_opened_at: nowTime,
  });
  writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'CASHBOX_OPEN', 'settings', 'cashier_session', {
    opening_cash: next.opening_cash,
  });
  res.json({ session: next });
});

app.post('/api/session/cashbox/close', requireAuth, (req: AuthedRequest, res: Response) => {
  const current = getCashierSession();
  const next = saveCashierSession({ ...current, cashbox_open: false });
  writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'CASHBOX_CLOSE', 'settings', 'cashier_session', {});
  res.json({ session: next });
});

app.post('/api/session/shift/close', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    counted_cash: z.number().min(0).max(1000000000).optional(),
    notes: z.string().max(400).optional(),
    blind: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات إغلاق الوردية غير صالحة' });
    return;
  }
  const current = getCashierSession();
  const role = req.userRole || 'cashier';
  const shift = timedCashier();
  const day = businessDay();
  const now = new Date();
  const nowTime = now.toLocaleTimeString('ar-SY-u-nu-latn', { hour: '2-digit', minute: '2-digit' });

  const allInv = listInvoices();
  const expRow = db.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM expenditures WHERE date = ?').get(day) as {
    total: number;
  };
  const snap = computeShiftSnapshot(day, allInv, Number(expRow.total) || 0, Number(current.opening_cash) || 0);
  const closingCash = parsed.data.counted_cash !== undefined ? Math.round(parsed.data.counted_cash) : snap.expectedCash;
  const diff = closingCash - snap.expectedCash;

  const entry: ShiftHistoryEntry = {
    id: `sh_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    date: day,
    cashier: current.cashier_name || (role === 'manager' ? 'الإدارة' : shift.label),
    cashier_key: current.cashier_key || (role === 'manager' ? 'manager' : shift.key),
    shift_key: current.shift_key || `${shift.key}:${day}`,
    shift_kind: current.shift_kind || shift.key,
    opened_at: current.shift_opened_at || '',
    closed_at: nowTime,
    opening_cash: Number(current.opening_cash) || 0,
    sales_total: snap.salesTotal,
    invoices_count: snap.invoicesCount,
    cancelled_count: snap.cancelledCount,
    by_payment: {
      cash: snap.cashCollected,
      deferred: snap.deferredUnpaid,
      partial: snap.partialPaid,
      _unpaid_total: snap.deferredUnpaid,
    },
    by_type: {
      table: snap.byTable,
      takeaway: snap.byTakeaway,
      delivery: snap.byDelivery,
      online: 0,
    },
    expenditures: snap.expenditures,
    expected_cash: snap.expectedCash,
    closing_cash: closingCash,
    difference: diff,
    notes: (parsed.data.notes || '').trim(),
    closed_by: role === 'manager' ? 'الإدارة' : current.cashier_name || shift.label,
    created_at: now.toISOString(),
  };

  db.prepare(`
    INSERT INTO shifts_history (
      id, date, cashier, cashier_key, shift_key, shift_kind, opened_at, closed_at,
      opening_cash, sales_total, invoices_count, cancelled_count,
      by_payment_json, by_type_json, expenditures, expected_cash, closing_cash,
      difference, notes, closed_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    entry.id,
    entry.date,
    entry.cashier,
    entry.cashier_key,
    entry.shift_key,
    entry.shift_kind,
    entry.opened_at,
    entry.closed_at,
    entry.opening_cash,
    entry.sales_total,
    entry.invoices_count,
    entry.cancelled_count,
    JSON.stringify(entry.by_payment),
    JSON.stringify(entry.by_type),
    entry.expenditures,
    entry.expected_cash,
    entry.closing_cash,
    entry.difference,
    entry.notes,
    entry.closed_by,
    entry.created_at
  );

  const closeResult = {
    at: nowTime,
    counted: closingCash,
    expected: snap.expectedCash,
    diff,
    cashSales: snap.cashCollected,
    partialPaid: snap.partialPaid,
    exps: snap.expenditures,
    base: Number(current.opening_cash) || 0,
  };

  const nextSession = saveCashierSession({
    ...current,
    shift_open: false,
    cashbox_open: false,
    shift_opened_at: '',
    shift_key: '',
    opening_cash: 0,
    last_close: closeResult,
  });

  writeAudit(entry.closed_by, role, 'SHIFT_CLOSE', 'shifts_history', entry.id, {
    expected: snap.expectedCash,
    closing: closingCash,
    diff,
  });
  res.json({ session: nextSession, entry, closeResult, history: listShiftsHistory(200) });
});

app.post('/api/print/zreport', requireAuth, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({ shiftId: z.string().nullable().optional() });
  const parsed = schema.safeParse(req.body || {});
  const shiftId = parsed.success ? parsed.data.shiftId || null : null;
  const archived = shiftId ? getShiftHistoryById(shiftId) : null;
  const day = archived ? archived.date : businessDay();
  const current = getCashierSession();
  const allInv = listInvoices();
  const expRow = db.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM expenditures WHERE date = ?').get(day) as {
    total: number;
  };
  const snap = computeShiftSnapshot(day, allInv, Number(expRow.total) || 0, Number(current.opening_cash) || 0);

  // Category & items breakdown
  const byCat = new Map<
    string,
    { name: string; qty: number; revenue: number; items: Map<string, { name: string; qty: number; revenue: number }> }
  >();
  for (const inv of allInv) {
    if (inv.date !== day) continue;
    if (!['printed', 'modified'].includes(inv.status)) continue;
    for (const line of inv.items || []) {
      if (line.is_service) continue;
      const catName = String(line.category_name || 'أخرى');
      const itemKey = String(line.item_id || line.id || line.name);
      const qty = Number(line.qty) || 1;
      const rev = Number(line.total) || (Number(line.price) || 0) * qty;
      const cat = byCat.get(catName) || { name: catName, qty: 0, revenue: 0, items: new Map() };
      const it = cat.items.get(itemKey) || { name: String(line.name), qty: 0, revenue: 0 };
      cat.qty += qty;
      cat.revenue += rev;
      it.qty += qty;
      it.revenue += rev;
      cat.items.set(itemKey, it);
      byCat.set(catName, cat);
    }
  }
  const categories = Array.from(byCat.values())
    .sort((a, b) => b.revenue - a.revenue)
    .map((c) => ({
      name: c.name,
      qty: c.qty,
      revenue: c.revenue,
      items: Array.from(c.items.values()).sort((a, b) => b.qty - a.qty),
    }));

  const job = await dispatchZReportJob({
    title: archived ? `Z-Report ${archived.date} — ${archived.cashier}` : `Z-Report ${day}`,
    date: day,
    cashier: archived ? archived.cashier : current.cashier_name || '—',
    openedAt: archived ? archived.opened_at : current.shift_opened_at || '—',
    closedAt: archived ? archived.closed_at : '—',
    openingCash: archived ? archived.opening_cash : current.opening_cash || 0,
    salesTotal: archived ? archived.sales_total : snap.salesTotal,
    expenditures: archived ? archived.expenditures : snap.expenditures,
    expectedCash: archived ? archived.expected_cash : snap.expectedCash,
    closingCash: archived ? archived.closing_cash : null,
    difference: archived ? archived.difference : null,
    invoicesCount: archived ? archived.invoices_count : snap.invoicesCount,
    cancelledCount: archived ? archived.cancelled_count : snap.cancelledCount,
    byPayment: archived
      ? {
          cash: archived.by_payment.cash,
          deferred: archived.by_payment.deferred,
          partial: archived.by_payment.partial,
        }
      : { cash: snap.cashCollected, deferred: snap.deferredUnpaid, partial: snap.partialPaid },
    byType: archived
      ? { table: archived.by_type.table, takeaway: archived.by_type.takeaway, delivery: archived.by_type.delivery }
      : { table: snap.byTable, takeaway: snap.byTakeaway, delivery: snap.byDelivery },
    categories,
    notes: archived?.notes || '',
  });
  res.json({ job });
});

/* ── Customers, Debts, Payments & Loyalty Routes ── */
function normalizeCustName(v: string): string {
  return String(v || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase();
}

app.get('/api/customers', requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({
    customers: listCustomers(),
    loyalty: getLoyaltySettings(),
    loyaltyLedger: listLoyaltyLedger(50),
  });
});

app.post('/api/customers', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(1, 'الاسم مطلوب').max(120),
    phone: z.string().min(1, 'رقم الهاتف مطلوب').max(40),
    whatsapp: z.string().max(40).optional(),
    address: z.string().max(250).optional(),
    type: z.enum(['regular', 'vip', 'delivery']).default('regular'),
    notes: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات الزبون غير صالحة' });
    return;
  }
  const id = `cus_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO customers (
      id, name, phone, whatsapp, address, type, notes,
      balance, credit_balance, next_due_date, source, loyalty_points, payments_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, '', 'POS', 0, '[]', ?)
  `).run(
    id,
    parsed.data.name.trim(),
    parsed.data.phone.trim(),
    (parsed.data.whatsapp || '').trim(),
    (parsed.data.address || '').trim(),
    parsed.data.type,
    (parsed.data.notes || '').trim(),
    now
  );
  writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'CUSTOMER_CREATE', 'customers', id, {
    name: parsed.data.name.trim(),
  });
  res.status(201).json({ customer: getCustomerById(id), customers: listCustomers() });
});

app.patch('/api/customers/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(1).max(120).optional(),
    phone: z.string().max(40).optional(),
    whatsapp: z.string().max(40).optional(),
    address: z.string().max(250).optional(),
    type: z.enum(['regular', 'vip', 'delivery']).optional(),
    notes: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات التعديل غير صالحة' });
    return;
  }
  const existing = getCustomerById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'العميل غير موجود' });
    return;
  }
  const next = {
    name: parsed.data.name !== undefined ? parsed.data.name.trim() : existing.name,
    phone: parsed.data.phone !== undefined ? parsed.data.phone.trim() : existing.phone,
    whatsapp: parsed.data.whatsapp !== undefined ? parsed.data.whatsapp.trim() : existing.whatsapp,
    address: parsed.data.address !== undefined ? parsed.data.address.trim() : existing.address,
    type: parsed.data.type !== undefined ? parsed.data.type : existing.type,
    notes: parsed.data.notes !== undefined ? parsed.data.notes.trim() : existing.notes,
  };
  db.prepare(`
    UPDATE customers SET name = ?, phone = ?, whatsapp = ?, address = ?, type = ?, notes = ? WHERE id = ?
  `).run(next.name, next.phone, next.whatsapp, next.address, next.type, next.notes, existing.id);
  writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'CUSTOMER_UPDATE', 'customers', existing.id, next);
  res.json({ customer: getCustomerById(existing.id), customers: listCustomers() });
});

app.delete('/api/customers/:id', requireManager, (req: AuthedRequest, res: Response) => {
  const existing = getCustomerById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'العميل غير موجود' });
    return;
  }
  db.prepare('DELETE FROM customers WHERE id = ?').run(existing.id);
  writeAudit('الإدارة', 'manager', 'CUSTOMER_DELETE', 'customers', existing.id, { name: existing.name });
  res.json({ ok: true, customers: listCustomers() });
});

app.post('/api/customers/previous-debt', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(1, 'اسم العميل مطلوب').max(120),
    phone: z.string().max(40).optional(),
    amount: z.number().positive('أدخل مبلغ الذمة السابقة').max(1000000000),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    note: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات الذمة غير صالحة' });
    return;
  }
  const name = parsed.data.name.trim();
  const phone = (parsed.data.phone || '').trim();
  const amount = Math.round(parsed.data.amount);
  const date = parsed.data.date || businessDay();
  const note = (parsed.data.note || '').trim() || 'ذمة سابقة';

  const wanted = normalizeCustName(name);
  const existing = listCustomers().find((c) => normalizeCustName(c.name) === wanted);
  const entry: CustomerPaymentEntry = {
    id: `debt_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    date,
    amount: -amount,
    invoice_total: amount,
    note,
    type: 'previous_debt',
  };

  let targetId: string;
  if (!existing) {
    targetId = `cus_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    db.prepare(`
      INSERT INTO customers (
        id, name, phone, whatsapp, address, type, notes,
        balance, credit_balance, next_due_date, source, loyalty_points, payments_json, created_at
      ) VALUES (?, ?, ?, '', '', 'regular', '', ?, ?, '', 'ذمة سابقة', 0, ?, ?)
    `).run(targetId, name, phone, amount, amount, JSON.stringify([entry]), new Date().toISOString());
  } else {
    targetId = existing.id;
    const nextPayments = [entry, ...(existing.payments || [])];
    const nextBalance = Math.max(0, existing.credit_balance + amount);
    const nextPhone = phone && !existing.phone ? phone : existing.phone;
    db.prepare(`
      UPDATE customers SET phone = ?, balance = ?, credit_balance = ?, payments_json = ? WHERE id = ?
    `).run(nextPhone, nextBalance, nextBalance, JSON.stringify(nextPayments), targetId);
  }
  writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'CUSTOMER_PREVIOUS_DEBT', 'customers', targetId, {
    name,
    amount,
  });
  res.status(201).json({ customer: getCustomerById(targetId), customers: listCustomers() });
});

app.patch('/api/customers/:id/previous-debt/:paymentId', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(1).max(120),
    phone: z.string().max(40).optional(),
    amount: z.number().positive().max(1000000000),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    note: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات التعديل غير صالحة' });
    return;
  }
  const existing = getCustomerById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'العميل غير موجود' });
    return;
  }
  const payments = [...(existing.payments || [])];
  const idx = payments.findIndex((p) => p.id === req.params.paymentId);
  if (idx < 0 || payments[idx].type !== 'previous_debt') {
    res.status(404).json({ error: 'حركة الذمة غير موجودة' });
    return;
  }
  const oldAmount = Math.abs(Number(payments[idx].amount) || Number(payments[idx].invoice_total) || 0);
  const newAmount = Math.round(parsed.data.amount);
  payments[idx] = {
    ...payments[idx],
    amount: -newAmount,
    invoice_total: newAmount,
    date: parsed.data.date,
    note: (parsed.data.note || '').trim() || 'ذمة سابقة',
  };
  const nextBalance = Math.max(0, existing.credit_balance + newAmount - oldAmount);
  const nextPhone = parsed.data.phone !== undefined ? parsed.data.phone.trim() : existing.phone;
  db.prepare(`
    UPDATE customers SET name = ?, phone = ?, balance = ?, credit_balance = ?, payments_json = ? WHERE id = ?
  `).run(parsed.data.name.trim(), nextPhone, nextBalance, nextBalance, JSON.stringify(payments), existing.id);
  res.json({ customer: getCustomerById(existing.id), customers: listCustomers() });
});

app.post('/api/customers/:id/payments', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    amount: z.number().positive('المبلغ مطلوب').max(1000000000),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    note: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات الدفعة غير صالحة' });
    return;
  }
  const existing = getCustomerById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'العميل غير موجود' });
    return;
  }
  const amount = Math.round(parsed.data.amount);
  const entry: CustomerPaymentEntry = {
    id: `pay_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    date: parsed.data.date,
    amount,
    note: (parsed.data.note || '').trim(),
    type: 'payment',
  };
  const nextPayments = [entry, ...(existing.payments || [])];
  const nextBalance = Math.max(0, existing.credit_balance - amount);
  db.prepare(`
    UPDATE customers SET balance = ?, credit_balance = ?, payments_json = ? WHERE id = ?
  `).run(nextBalance, nextBalance, JSON.stringify(nextPayments), existing.id);
  writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'CUSTOMER_PAYMENT', 'customers', existing.id, {
    amount,
    nextBalance,
  });
  res.json({ customer: getCustomerById(existing.id), customers: listCustomers() });
});

app.delete('/api/customers/:id/payments/:paymentId', requireManager, (req: AuthedRequest, res: Response) => {
  const existing = getCustomerById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'العميل غير موجود' });
    return;
  }
  const payments = existing.payments || [];
  const target = payments.find((p) => p.id === req.params.paymentId);
  if (!target) {
    res.status(404).json({ error: 'الحركة غير موجودة' });
    return;
  }
  const nextPayments = payments.filter((p) => p.id !== req.params.paymentId);
  const delta = Number(target.amount) || 0;
  // Removing a payment (+amount) restores debt (+amount); removing a previous_debt (-amount) reduces debt (-amount)
  const nextBalance = Math.max(0, existing.credit_balance + delta);
  db.prepare(`
    UPDATE customers SET balance = ?, credit_balance = ?, payments_json = ? WHERE id = ?
  `).run(nextBalance, nextBalance, JSON.stringify(nextPayments), existing.id);
  writeAudit('الإدارة', 'manager', 'CUSTOMER_PAYMENT_DELETE', 'customers', existing.id, { paymentId: target.id, delta });
  res.json({ customer: getCustomerById(existing.id), customers: listCustomers() });
});

app.put('/api/loyalty/settings', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    pointsPer1000: z.number().positive().max(1000),
    rewards: z.array(
      z.object({
        id: z.string().min(1),
        title: z.string().min(1).max(120),
        cost: z.number().positive(),
        kind: z.enum(['item', 'coupon']),
        value: z.union([z.string(), z.number()]),
      })
    ),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'إعدادات الولاء غير صالحة' });
    return;
  }
  const saved = saveLoyaltySettings(parsed.data);
  writeAudit('الإدارة', 'manager', 'LOYALTY_SETTINGS_UPDATE', 'settings', 'loyalty_settings', {
    pointsPer1000: saved.pointsPer1000,
    rewardsCount: saved.rewards.length,
  });
  res.json({ loyalty: saved });
});

app.post('/api/customers/:id/loyalty', requireManager, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    type: z.enum(['manual_add', 'manual_sub', 'redeem']),
    pts: z.number().positive(),
    note: z.string().max(200).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات النقاط غير صالحة' });
    return;
  }
  const existing = getCustomerById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'العميل غير موجود' });
    return;
  }
  const pts = Math.round(parsed.data.pts);
  const delta = parsed.data.type === 'manual_add' ? pts : -pts;
  const nextPts = existing.loyalty_points + delta;
  const ledgerId = `loy_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const at = new Date().toISOString();
  db.prepare('UPDATE customers SET loyalty_points = ? WHERE id = ?').run(nextPts, existing.id);
  db.prepare('INSERT INTO loyalty_ledger (id, customer_id, type, pts, note, at) VALUES (?, ?, ?, ?, ?, ?)').run(
    ledgerId,
    existing.id,
    parsed.data.type,
    pts,
    (parsed.data.note || '').trim(),
    at
  );
  writeAudit('الإدارة', 'manager', 'LOYALTY_ADJUST', 'customers', existing.id, parsed.data);
  res.json({ customers: listCustomers(), loyaltyLedger: listLoyaltyLedger(50) });
});

app.post('/api/print/customer-statement', requireAuth, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({ customerId: z.string().min(1) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'معرف العميل مطلوب' });
    return;
  }
  const customer = getCustomerById(parsed.data.customerId);
  if (!customer) {
    res.status(404).json({ error: 'العميل غير موجود' });
    return;
  }
  const ph = customer.phone.trim();
  const custInvoices = listInvoices().filter(
    (inv) => (ph && (inv.customer_phone || '').trim() === ph) || (customer.name && inv.customer_name === customer.name)
  );
  const movements: Array<{ date: string; time: string; desc: string; debit: number; credit: number; balance: number }> = [];
  for (const inv of custInvoices) {
    if (inv.invoice_tag === 'مجاني' || inv.invoice_tag === 'ضيافة') continue;
    if (inv.pay_type === 'deferred' || inv.pay_type === 'partial') {
      const cancelled = inv.status === 'cancelled';
      const paidAmt = inv.pay_type === 'partial' ? Number(inv.paid_amount) || 0 : 0;
      const debt = inv.pay_type === 'deferred' ? Number(inv.total) || 0 : Math.max(0, (Number(inv.total) || 0) - paidAmt);
      movements.push({
        date: inv.date || '',
        time: inv.time || '',
        desc: `${inv.pay_type === 'deferred' ? 'فاتورة آجل' : 'فاتورة جزئي'} #${inv.print_no || inv.no}${cancelled ? ' (ملغاة)' : ''}`,
        debit: cancelled ? 0 : debt,
        credit: 0,
        balance: 0,
      });
      if (inv.pay_type === 'partial' && paidAmt > 0 && !cancelled) {
        movements.push({
          date: inv.date || '',
          time: inv.time || '',
          desc: `دفعة عند البيع — فاتورة #${inv.print_no || inv.no}`,
          debit: 0,
          credit: paidAmt,
          balance: 0,
        });
      }
    }
  }
  for (const p of customer.payments || []) {
    if (p.type === 'deferred') continue;
    const isPrev = p.type === 'previous_debt';
    const isCancel = p.type === 'cancel_refund';
    const amt = Math.abs(Number(p.amount) || 0);
    movements.push({
      date: p.date || '',
      time: '',
      desc: p.note || (isPrev ? 'ذمة سابقة' : isCancel ? 'إلغاء ذمة' : 'دفعة'),
      debit: isPrev ? amt : 0,
      credit: isPrev ? 0 : amt,
      balance: 0,
    });
  }
  movements.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  let running = 0;
  for (const m of movements) {
    running += m.debit - m.credit;
    m.balance = running;
  }
  const totalDebit = movements.reduce((s, m) => s + m.debit, 0);
  const totalCredit = movements.reduce((s, m) => s + m.credit, 0);
  const job = await dispatchCustomerStatementJob(customer, movements, {
    totalDebit,
    totalCredit,
    finalBalance: totalDebit - totalCredit,
  });
  res.json({ job });
});

/* ── Universal Printing API ── */
app.get('/api/printers/discover', requireAuth, async (req: AuthedRequest, res: Response) => {
  const force = req.query.force === '1' || req.query.force === 'true';
  const result = await discoverOsPrinters(force);
  res.json(result);
});

app.get('/api/settings/print', requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({ settings: getPrintSettings() });
});

app.put('/api/settings/print', requireManager, (req: AuthedRequest, res: Response) => {
  const printerSchema = z.object({
    id: z.string().min(1).max(80),
    name: z.string().min(1).max(120),
    type: z.enum(['os', 'network', 'qz']),
    target: z.string().min(1).max(200),
    paperWidth: z.enum(['80mm', '58mm', 'A4']),
    copies: z.number().int().min(1).max(5),
    autoCut: z.boolean(),
    openDrawer: z.boolean(),
    enabled: z.boolean(),
    notes: z.string().max(200).optional(),
  });
  const schema = z.object({
    printers: z.array(printerSchema).max(30),
    roles: z.object({
      cashier: z.string().nullable(),
      kitchen: z.string().nullable(),
      reports: z.string().nullable(),
    }),
    autoAfterSale: z.boolean(),
    kitchenCopy: z.boolean(),
    restaurantName: z.string().min(1).max(120),
    descriptionLine: z.string().max(200),
    addressLine: z.string().max(200),
    phone: z.string().max(60),
    footerTitle: z.string().max(200).optional(),
    thankYou: z.string().max(200),
    widthMm: z.number().min(48).max(210).optional(),
    minHeightMm: z.number().min(0).max(300).optional(),
    fonts: z.record(z.string(), z.number().min(6).max(48)).optional(),
    cols: z
      .object({
        name: z.number().min(10).max(70).optional(),
        qty: z.number().min(5).max(35).optional(),
        price: z.number().min(5).max(35).optional(),
        total: z.number().min(5).max(35).optional(),
        note: z.number().min(5).max(45).optional(),
      })
      .optional(),
    showOrderNo: z.boolean(),
    showDate: z.boolean(),
    showCustomer: z.boolean(),
    showNotes: z.boolean(),
    showDrawCode: z.boolean(),
    feedLines: z.number().int().min(1).max(10),
    currencyDivide100: z.boolean(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'إعدادات الطباعة غير صالحة' });
    return;
  }
  for (const p of parsed.data.printers) {
    if (p.type === 'network' && !parseNetworkTarget(p.target)) {
      res.status(400).json({ error: `عنوان طابعة الشبكة غير صالح: ${p.target}` });
      return;
    }
  }
  const saved = savePrintSettings(parsed.data as PrintSettings);
  writeAudit('الإدارة', 'manager', 'PRINT_SETTINGS_UPDATE', 'settings', 'print_settings');
  res.json({ settings: saved });
});

app.get('/api/print/jobs', requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({ jobs: listPrintJobs(60) });
});

app.post('/api/print/invoice', requireAuth, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    invoiceId: z.string().min(1),
    role: z.enum(['cashier', 'kitchen', 'reports']),
    printerId: z.string().nullable().optional(),
    copies: z.number().int().min(1).max(5).optional(),
    modifiedMark: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات الطباعة غير صالحة' });
    return;
  }
  const inv = getInvoiceById(parsed.data.invoiceId);
  if (!inv) {
    res.status(404).json({ error: 'الفاتورة غير موجودة' });
    return;
  }
  const job = await dispatchPrintJob({
    invoice: inv,
    role: parsed.data.role,
    printerId: parsed.data.printerId,
    copiesOverride: parsed.data.copies,
    modifiedMark: parsed.data.modifiedMark,
  });
  db.prepare('UPDATE invoices SET print_count = print_count + 1, printed_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    inv.id
  );
  res.json({ job });
});

app.post('/api/print/invoice-modification', requireAuth, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({ invoiceId: z.string().min(1) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'معرّف الفاتورة غير صالح' });
    return;
  }
  const inv = getInvoiceById(parsed.data.invoiceId);
  if (!inv) {
    res.status(404).json({ error: 'الفاتورة غير موجودة' });
    return;
  }
  const mods = inv.modifications || [];
  if (!mods.length) {
    res.status(400).json({ error: 'لا توجد تعديلات جديدة لطباعتها للمطبخ' });
    return;
  }
  const job = await dispatchModificationPrintJob(inv, mods);
  const now = new Date().toISOString();
  const timeShort = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  const logs = [...(inv.edit_logs || []), { text: `🍳 طُبِع إشعار تعديل للمطبخ (${mods.length} تعديل)`, time: timeShort }];
  db.prepare(`UPDATE invoices SET modifications_json = '[]', last_kitchen_print = ?, edit_logs_json = ? WHERE id = ?`).run(
    now,
    JSON.stringify(logs),
    inv.id
  );
  writeAudit(req.userRole === 'manager' ? 'الإدارة' : 'الكاشير', req.userRole || 'cashier', 'INVOICE_KITCHEN_MOD_PRINT', 'invoices', inv.id, {
    modCount: mods.length,
  });
  res.json({ job, invoice: getInvoiceById(inv.id) });
});

app.post('/api/print/test', requireManager, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({ printerId: z.string().nullable().optional() });
  const parsed = schema.safeParse(req.body);
  const now = new Date();
  const sample: InvoiceRecord = {
    id: 'test_receipt',
    no: 0,
    date: businessDay(now),
    time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
    created_at: now.toISOString(),
    type: 'takeaway',
    status: 'printed',
    payment_status: 'paid',
    pay_type: 'cash',
    subtotal: 25000,
    discount: 0,
    total: 25000,
    paid_amount: 25000,
    cashier: 'اختبار النظام',
    cashier_key: 'manager',
    shift_kind: 'manager',
    shift_key: timedCashier(now).shift_key,
    notes: 'اختبار توافق اللغة العربية والقطع التلقائي',
    draw_code: '00123456',
    items: [
      { id: 't1', name: 'سندويشة شاورما دجاج وسط', qty: 1, price: 15000, total: 15000 },
      { id: 't2', name: 'عصير فواكه طازج', qty: 1, price: 10000, total: 10000 },
    ],
    payment_history: [],
  };
  const job = await dispatchPrintJob({
    invoice: sample,
    role: 'test',
    printerId: parsed.success ? parsed.data.printerId : null,
  });
  res.json({ job });
});

// Hardened QZ Tray signing endpoint (requires env secret + private key)
app.post('/api/qz/sign', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({ toSign: z.string().min(1).max(4096) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات التوقيع غير صالحة' });
    return;
  }
  const secretHeader = String(req.headers['x-qz-secret'] || '');
  const result = signQzPayload(parsed.data.toSign, secretHeader);
  if (result.status !== 200) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json({ signature: result.signature });
});

app.post('/api/print/document', requireAuth, async (req: AuthedRequest, res: Response) => {
  const sectionSchema = z.object({
    heading: z.string().max(200).optional(),
    columns: z.array(z.string().max(80)).max(12).optional(),
    rows: z.array(z.array(z.string().max(300)).max(12)).max(600).optional(),
    lines: z.array(z.string().max(400)).max(400).optional(),
  });
  const schema = z.object({
    role: z.enum(['reports', 'document', 'zreport']).optional(),
    title: z.string().min(1).max(200),
    subtitle: z.string().max(300).optional(),
    meta: z.array(z.object({ label: z.string().max(80), value: z.string().max(200) })).max(30).optional(),
    sections: z.array(sectionSchema).max(40),
    totals: z
      .array(z.object({ label: z.string().max(120), value: z.string().max(120), highlight: z.boolean().optional() }))
      .max(20)
      .optional(),
    footer: z.string().max(300).optional(),
    paperWidth: z.enum(['80mm', '58mm', 'A4']).optional(),
    printerId: z.string().nullable().optional(),
    copies: z.number().int().min(1).max(3).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات المستند غير صالحة' });
    return;
  }
  const job = await dispatchGenericDocumentJob(parsed.data);
  res.json({ job });
});

/* ── Local Storage & Online Backups (Manager-only) ── */
app.get('/api/backups', requireManager, (_req: AuthedRequest, res: Response) => {
  res.json({
    backups: listDatabaseBackups(),
    stats: getStorageStats(),
  });
});

app.post('/api/backups', requireManager, async (_req: AuthedRequest, res: Response) => {
  try {
    const created = await createDatabaseBackup('manual');
    writeAudit('الإدارة', 'manager', 'DB_BACKUP_CREATE', 'backups', created.name, { sizeBytes: created.sizeBytes });
    res.status(201).json({
      backup: created,
      backups: listDatabaseBackups(),
      stats: getStorageStats(),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'تعذّر إنشاء النسخة الاحتياطية' });
  }
});

app.get('/api/backups/:name/download', requireManager, (req: AuthedRequest, res: Response) => {
  const safePath = resolveSafeBackupPath(req.params.name);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).json({ error: 'ملف النسخة الاحتياطية غير موجود' });
    return;
  }
  res.download(safePath, path.basename(safePath));
});

app.get('/api/storage/export-json', requireManager, (_req: AuthedRequest, res: Response) => {
  const payload = exportAllDataJson();
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="alfaprosys-backup-${stamp}.json"`);
  res.send(JSON.stringify(payload, null, 2));
});

/* ── LAN Info, Atomic Numbering Status, Hybrid Sync, Online Orders & File Protection ── */
function detectLanUrls(port: number): string[] {
  const urls: string[] = [];
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        urls.push(`http://${info.address}:${port}`);
      }
    }
  }
  return Array.from(new Set(urls));
}

function isSafeExternalUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.startsWith('169.254.')
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function getCloudConfig(): { url: string; key: string } | null {
  const url = (process.env.ALFA_SUPABASE_URL || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (
    process.env.ALFA_SUPABASE_SERVICE_ROLE_KEY ||
    process.env.ALFA_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_KEY ||
    ''
  ).trim();
  if (!url || !key) return null;
  if (!isSafeExternalUrl(url)) return null;
  return { url, key };
}

function getOnlineOrdersConfig(): { url: string; pin: string } | null {
  const url = (process.env.ALFA_ONLINE_ORDERS_URL || '').trim();
  const pin = (process.env.ALFA_ONLINE_ORDERS_PIN || '').trim();
  if (!url || !isSafeExternalUrl(url)) return null;
  return { url, pin };
}

const SYNC_ALLOWED_TABLES = new Set([
  'invoices',
  'items',
  'delivery_agents',
  'customers',
  'expenditures',
  'suppliers',
  'employees',
  'contracts',
]);

app.get('/api/system/info', requireAuth, (_req: AuthedRequest, res: Response) => {
  const port = Number(process.env.PORT || 3000);
  const day = businessDay();
  const lastNo = getCurrentDailyCounter(day);
  res.json({
    port,
    hostname: os.hostname(),
    lanUrls: detectLanUrls(port),
    localUrl: `http://localhost:${port}`,
    businessDay: day,
    lastInvoiceNo: lastNo,
    nextInvoiceNo: lastNo + 1,
    numberingMode: 'atomic_sqlite_central',
    autoCloudUpload: false,
    serverTime: new Date().toISOString(),
  });
});

app.get('/api/sync/status', requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({
    autoCloudUpload: false,
    cloudConfigured: Boolean(getCloudConfig()),
    onlineOrdersConfigured: Boolean(getOnlineOrdersConfig()),
    outbox: getOutboxStats(),
    meta: getSyncMeta(),
  });
});

app.post('/api/sync/push', requireManager, async (_req: AuthedRequest, res: Response) => {
  const cfg = getCloudConfig();
  if (!cfg) {
    res.status(503).json({
      error:
        'إعدادات السحابة غير مفعّلة على الخادم بعد. أضف ALFA_SUPABASE_URL ومفتاح ALFA_SUPABASE_SERVICE_ROLE_KEY أو ALFA_SUPABASE_ANON_KEY في ملف البيئة (.env) ثم أعد تشغيل الخادم.',
    });
    return;
  }

  const batch = listPendingOutbox(50);
  if (batch.length === 0) {
    const meta = saveSyncMeta({ lastPushAt: new Date().toISOString(), lastPushCount: 0, lastPushError: null });
    res.json({ pushed: 0, failed: 0, outbox: getOutboxStats(), meta });
    return;
  }

  const syncedIds: string[] = [];
  let failedCount = 0;
  let lastError: string | null = null;

  for (const row of batch) {
    if (!SYNC_ALLOWED_TABLES.has(row.table_name)) {
      markOutboxFailed(row.id, `جدول غير مسموح به: ${row.table_name}`);
      failedCount += 1;
      lastError = `جدول غير مسموح به: ${row.table_name}`;
      continue;
    }
    try {
      const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
      const isPatch = row.method.toUpperCase() === 'PATCH' && typeof payload.id === 'string';
      const targetUrl = isPatch
        ? `${cfg.url}/rest/v1/${encodeURIComponent(row.table_name)}?id=eq.${encodeURIComponent(String(payload.id))}`
        : `${cfg.url}/rest/v1/${encodeURIComponent(row.table_name)}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const response = await fetch(targetUrl, {
        method: isPatch ? 'PATCH' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
          Prefer: isPatch ? 'return=minimal' : 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      }).finally(() => clearTimeout(timeout));

      if (!response.ok) {
        const errText = (await response.text().catch(() => '')).slice(0, 200);
        const msg = `HTTP ${response.status}: ${errText || response.statusText}`;
        markOutboxFailed(row.id, msg);
        failedCount += 1;
        lastError = msg;
      } else {
        syncedIds.push(row.id);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'فشل الاتصال بالسحابة';
      markOutboxFailed(row.id, msg);
      failedCount += 1;
      lastError = msg;
    }
  }

  markOutboxSynced(syncedIds);
  const meta = saveSyncMeta({
    lastPushAt: new Date().toISOString(),
    lastPushCount: syncedIds.length,
    lastPushError: lastError,
  });
  writeAudit('الإدارة', 'manager', 'CLOUD_MANUAL_PUSH', 'cloud_outbox', String(syncedIds.length), {
    pushed: syncedIds.length,
    failed: failedCount,
  });

  res.json({
    pushed: syncedIds.length,
    failed: failedCount,
    outbox: getOutboxStats(),
    meta,
  });
});

app.post('/api/online-orders/fetch', requireAuth, async (req: AuthedRequest, res: Response) => {
  const cfg = getOnlineOrdersConfig();
  if (!cfg) {
    res.status(503).json({
      error:
        'مصدر طلبات الأونلاين غير مُعد على الخادم بعد. أضف ALFA_ONLINE_ORDERS_URL (واختيارياً ALFA_ONLINE_ORDERS_PIN) في ملف البيئة (.env) ثم أعد تشغيل الخادم.',
    });
    return;
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (cfg.pin) headers['X-Orders-Pin'] = cfg.pin;

    const response = await fetch(cfg.url, { method: 'GET', headers, signal: controller.signal }).finally(() =>
      clearTimeout(timeout)
    );
    if (!response.ok) {
      res.status(502).json({ error: `تعذّر جلب طلبات الأونلاين (HTTP ${response.status})` });
      return;
    }

    const raw = (await response.json()) as unknown;
    const rawList: Array<Record<string, unknown>> = Array.isArray(raw)
      ? (raw as Array<Record<string, unknown>>)
      : raw && typeof raw === 'object' && Array.isArray((raw as { orders?: unknown[] }).orders)
        ? ((raw as { orders: Array<Record<string, unknown>> }).orders)
        : raw && typeof raw === 'object' && Array.isArray((raw as { data?: unknown[] }).data)
          ? ((raw as { data: Array<Record<string, unknown>> }).data)
          : [];

    const now = new Date();
    const day = businessDay(now);
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    let imported = 0;
    let skipped = 0;

    const tx = db.transaction(() => {
      for (const order of rawList) {
        const extId = String(order.external_id || order.id || order.order_id || '').trim();
        if (!extId) {
          skipped += 1;
          continue;
        }
        if (hasImportedOnlineOrder(extId)) {
          skipped += 1;
          continue;
        }

        const rawItems = Array.isArray(order.items) ? (order.items as Array<Record<string, unknown>>) : [];
        const items: InvoiceLine[] = rawItems.map((it, idx) => {
          const qty = Math.max(1, Number(it.qty || it.quantity || 1) || 1);
          const price = Math.max(0, Number(it.price || it.unit_price || 0) || 0);
          return {
            id: String(it.id || `online_${idx + 1}`),
            name: String(it.name || it.title || 'صنف أونلاين').slice(0, 120),
            category: String(it.category || 'أونلاين').slice(0, 60),
            qty,
            price,
            total: Number((price * qty).toFixed(2)),
            note: it.note ? String(it.note).slice(0, 200) : '',
          };
        });

        const subtotal = items.reduce((s, it) => s + it.price * it.qty, 0);
        const deliveryFee = Math.max(0, Number(order.service_delivery || order.delivery_fee || 0) || 0);
        const discount = Math.max(0, Number(order.discount || 0) || 0);
        const totalRaw = Number(order.total);
        const total = Number.isFinite(totalRaw) && totalRaw >= 0 ? totalRaw : Math.max(0, subtotal + deliveryFee - discount);
        const payStatus =
          String(order.payment_status || 'paid').toLowerCase() === 'unpaid' ? 'unpaid' : 'paid';
        const payType = String(order.pay_type || 'cash').toLowerCase() === 'card' ? 'card' : 'cash';

        const no = nextDailyInvoiceNumber(day);
        const invId = `inv_on_${day}_${no}_${crypto.randomBytes(3).toString('hex')}`;
        const paidAmount = payStatus === 'paid' ? total : 0;

        db.prepare(`
          INSERT INTO invoices (
            id, no, print_no, date, time, created_at, type, status, payment_status, pay_type,
            invoice_tag, subtotal, discount, courtesy_discount, service_delivery, service_table, service_hall,
            total, paid_amount, table_no, customer_name, customer_phone, customer_address, notes,
            cashier, cashier_key, shift_kind, shift_key, draw_code, kitchen_status, is_online,
            stock_applied, items_json, payment_history_json, printed_at, print_count
          ) VALUES (
            ?, ?, ?, ?, ?, ?, 'online', 'printed', ?, ?,
            '', ?, ?, 0, ?, 0, 0,
            ?, ?, NULL, ?, ?, ?, ?,
            'طلبات أونلاين', 'online', 'manager', 'online', ?, 'pending', 1,
            1, ?, '[]', ?, 1
          )
        `).run(
          invId,
          no,
          no,
          day,
          timeStr,
          now.toISOString(),
          payStatus,
          payType,
          subtotal,
          discount,
          deliveryFee,
          total,
          paidAmount,
          String(order.customer_name || order.customer || '').slice(0, 120),
          String(order.customer_phone || order.phone || '').slice(0, 40),
          String(order.customer_address || order.address || '').slice(0, 240),
          `طلب أونلاين #${extId}${order.notes ? ` — ${String(order.notes).slice(0, 200)}` : ''}`,
          newDrawCode(),
          JSON.stringify(items),
          now.toISOString()
        );

        recordImportedOnlineOrder(extId, invId);
        if (items.length > 0) {
          applyStockDeltaForLines(items, -1, day, `طلب أونلاين #${no}`);
        }
        imported += 1;
      }
    });

    tx();
    const meta = saveSyncMeta({
      lastOnlineFetchAt: now.toISOString(),
      lastOnlineFetchedCount: imported,
    });
    if (imported > 0) {
      writeAudit(
        req.userRole === 'manager' ? 'الإدارة' : 'الكاشير',
        req.userRole || 'cashier',
        'ONLINE_ORDERS_FETCH',
        'invoices',
        String(imported),
        { imported, skipped }
      );
    }
    res.json({ imported, skipped, totalReceived: rawList.length, meta });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'تعذّر الاتصال بمصدر طلبات الأونلاين' });
  }
});

/* ── System File Integrity Verification (SHA-256) ── */
const INTEGRITY_ROOT_FILES = ['server.ts', 'package.json', 'vite.config.ts', 'tsconfig.json', 'index.html'];
const INTEGRITY_DIRS = ['server', 'src'];
const INTEGRITY_EXTS = new Set(['.ts', '.tsx', '.js', '.mjs', '.css', '.json', '.html']);

function collectCoreFileHashes(): Record<string, string> {
  const root = process.cwd();
  const hashes: Record<string, string> = {};

  const hashFile = (absPath: string) => {
    const rel = path.relative(root, absPath).split(path.sep).join('/');
    if (rel.startsWith('..') || path.isAbsolute(rel)) return;
    try {
      const data = fs.readFileSync(absPath);
      hashes[rel] = crypto.createHash('sha256').update(data).digest('hex');
    } catch {
      // ignore unreadable
    }
  };

  for (const rel of INTEGRITY_ROOT_FILES) {
    const abs = path.resolve(root, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) hashFile(abs);
  }

  const walk = (dirAbs: string) => {
    if (!fs.existsSync(dirAbs)) return;
    for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'data') {
        continue;
      }
      const next = path.join(dirAbs, entry.name);
      if (entry.isDirectory()) walk(next);
      else if (entry.isFile() && INTEGRITY_EXTS.has(path.extname(entry.name).toLowerCase())) {
        hashFile(next);
      }
    }
  };

  for (const d of INTEGRITY_DIRS) {
    walk(path.resolve(root, d));
  }
  return hashes;
}

app.get('/api/system/integrity', requireManager, (_req: AuthedRequest, res: Response) => {
  const baseline = getIntegrityBaseline();
  const current = collectCoreFileHashes();
  if (!baseline) {
    res.json({
      hasBaseline: false,
      baselineCreatedAt: null,
      totalFiles: Object.keys(current).length,
      intact: true,
      modified: [],
      missing: [],
      added: [],
    });
    return;
  }

  const modified: string[] = [];
  const missing: string[] = [];
  const added: string[] = [];

  for (const [file, hash] of Object.entries(baseline.hashes)) {
    if (!(file in current)) missing.push(file);
    else if (current[file] !== hash) modified.push(file);
  }
  for (const file of Object.keys(current)) {
    if (!(file in baseline.hashes)) added.push(file);
  }

  res.json({
    hasBaseline: true,
    baselineCreatedAt: baseline.createdAt,
    totalFiles: Object.keys(current).length,
    intact: modified.length === 0 && missing.length === 0,
    modified,
    missing,
    added,
  });
});

app.post('/api/system/integrity/baseline', requireManager, (_req: AuthedRequest, res: Response) => {
  const hashes = collectCoreFileHashes();
  const baseline = {
    createdAt: new Date().toISOString(),
    fileCount: Object.keys(hashes).length,
    hashes,
  };
  saveIntegrityBaseline(baseline);
  writeAudit('الإدارة', 'manager', 'SYSTEM_INTEGRITY_LOCK', 'settings', 'integrity_baseline', {
    fileCount: baseline.fileCount,
  });
  res.json({
    ok: true,
    hasBaseline: true,
    baselineCreatedAt: baseline.createdAt,
    totalFiles: baseline.fileCount,
    intact: true,
    modified: [],
    missing: [],
    added: [],
  });
});

/* ── Downloadable Windows Desktop Shortcut & File Lock Scripts (Manager-only) ── */
app.get('/api/system/script/:name', requireManager, (req: AuthedRequest, res: Response) => {
  const name = req.params.name;
  const port = Number(process.env.PORT || 3000);
  const lanUrls = detectLanUrls(port);

  if (name === 'desktop-shortcut') {
    const rawTarget = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    let targetUrl = lanUrls[0] || `http://localhost:${port}`;
    if (rawTarget) {
      try {
        const u = new URL(rawTarget);
        if ((u.protocol === 'http:' || u.protocol === 'https:') && /^[a-zA-Z0-9.:-]+$/.test(u.host)) {
          targetUrl = u.origin;
        }
      } catch {
        // keep default safe targetUrl
      }
    }
    const script = [
      '@echo off',
      'chcp 65001 >nul',
      'echo Creating alfaprosys Desktop Shortcut...',
      `set "APP_URL=${targetUrl}"`,
      'powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $desk = [Environment]::GetFolderPath(\'Desktop\'); $s = $ws.CreateShortcut((Join-Path $desk \'alfaprosys - عالم الفواكه.lnk\')); $s.TargetPath = $env:APP_URL; $s.Description = \'alfaprosys POS\'; $s.Save()"',
      'if %errorlevel%==0 (',
      '  echo DONE: Shortcut created on Desktop.',
      ') else (',
      '  echo ERROR: Failed to create shortcut.',
      ')',
      'pause',
    ].join('\r\n');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="create-alfaprosys-shortcut.bat"');
    res.send(script);
    return;
  }

  const fileMap: Record<string, { relPath: string; filename: string }> = {
    'lock-files': { relPath: 'installer/lock-alfaprosys-files.bat', filename: 'lock-alfaprosys-files.bat' },
    'unlock-files': { relPath: 'installer/unlock-alfaprosys-files.bat', filename: 'unlock-alfaprosys-files.bat' },
    'usb-installer': { relPath: 'INSTALL-alfaprosys.bat', filename: 'INSTALL-alfaprosys.bat' },
    'start-launcher': { relPath: 'installer/START-alfaprosys.bat', filename: 'START-alfaprosys.bat' },
    'stop-launcher': { relPath: 'installer/STOP-alfaprosys.bat', filename: 'STOP-alfaprosys.bat' },
    'update-script': { relPath: 'installer/UPDATE-alfaprosys.bat', filename: 'UPDATE-alfaprosys.bat' },
    'firewall-rule': { relPath: 'installer/allow-lan-port-3000.bat', filename: 'allow-lan-port-3000.bat' },
  };
  if (name in fileMap) {
    const entry = fileMap[name];
    const absPath = path.resolve(process.cwd(), entry.relPath);
    if (!absPath.startsWith(process.cwd() + path.sep) || !fs.existsSync(absPath)) {
      res.status(404).json({ error: 'ملف الأداة غير موجود على الخادم' });
      return;
    }
    const content = fs.readFileSync(absPath, 'utf8').replace(/\r?\n/g, '\r\n');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${entry.filename}"`);
    res.send(content);
    return;
  }

  res.status(404).json({ error: 'الأداة المطلوبة غير موجودة' });
});

/* ── Complete USB / Direct Windows Installer ZIP Bundle (Manager-only) ── */
app.get('/api/system/installer-bundle', requireManager, async (req: AuthedRequest, res: Response) => {
  const includeData = req.query.includeData === '1' || req.query.includeData === 'true';
  const rootDir = process.cwd();
  const stamp = new Date().toISOString().slice(0, 10);
  const zipPath = path.join(os.tmpdir(), `alfaprosys-installer-${crypto.randomUUID()}.zip`);
  let snapshotPath = '';

  const cleanup = () => {
    try {
      if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
    } catch {
      // ignore cleanup errors
    }
  };

  try {
    if (includeData) {
      const snap = await createDatabaseBackup('manual');
      const resolved = resolveSafeBackupPath(snap.name);
      if (resolved && fs.existsSync(resolved)) {
        snapshotPath = resolved;
      }
    }

    const pyScript = [
      'import os, sys, zipfile',
      'root, out_zip, snap_path = sys.argv[1], sys.argv[2], sys.argv[3]',
      'skip_dirs = {"node_modules", ".git", ".aistudio", "dev-dist", "data"}',
      'skip_files = {".env", ".env.local"}',
      'with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:',
      '    for cur, dirs, files in os.walk(root):',
      '        dirs[:] = [d for d in dirs if d not in skip_dirs]',
      '        for fn in files:',
      '            if fn in skip_files or fn.endswith(".log") or fn.startswith(".env.") and fn != ".env.example":',
      '                continue',
      '            abs_p = os.path.join(cur, fn)',
      '            rel_p = os.path.relpath(abs_p, root).replace("\\\\", "/")',
      '            arc = f"alfaprosys/{rel_p}"',
      '            if fn.lower().endswith(".bat"):',
      '                with open(abs_p, "r", encoding="utf-8", errors="ignore") as f:',
      '                    data = f.read().replace("\\r\\n", "\\n").replace("\\n", "\\r\\n").encode("utf-8")',
      '                zf.writestr(arc, data)',
      '            else:',
      '                zf.write(abs_p, arc)',
      '    if snap_path and os.path.isfile(snap_path):',
      '        zf.write(snap_path, "alfaprosys/data/alfaprosys.db")',
    ].join('\n');

    await new Promise<void>((resolve, reject) => {
      const child = spawn('python3', ['-c', pyScript, rootDir, zipPath, snapshotPath], {
        shell: false,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk);
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0 && fs.existsSync(zipPath)) resolve();
        else reject(new Error(stderr.trim() || `فشل تجهيز حزمة التثبيت (code ${code})`));
      });
    });

    writeAudit('الإدارة', 'manager', 'INSTALLER_BUNDLE_EXPORT', 'system', includeData ? 'with_data' : 'clean', {
      includeData,
    });

    const filename = includeData
      ? `alfaprosys-installer-with-data-${stamp}.zip`
      : `alfaprosys-installer-${stamp}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.on('close', cleanup);
    const stream = fs.createReadStream(zipPath);
    stream.on('error', () => {
      cleanup();
      if (!res.headersSent) res.status(500).json({ error: 'تعذّر إرسال ملف الحزمة' });
    });
    stream.pipe(res);
  } catch (err) {
    cleanup();
    res.status(500).json({ error: err instanceof Error ? err.message : 'تعذّر إنشاء حزمة التثبيت' });
  }
});

/* ── Reports Summary ── */
app.get('/api/reports/summary', requireAuth, (req: AuthedRequest, res: Response) => {
  const day = typeof req.query.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.day) ? req.query.day : businessDay();
  const invoices = listInvoices(day);
  const active = invoices.filter((i) => i.status !== 'cancelled');
  const cancelled = invoices.filter((i) => i.status === 'cancelled');

  const totalSales = active.reduce((s, i) => s + (i.invoice_tag === 'مجاني' ? 0 : i.total), 0);
  const totalPaid = active.reduce((s, i) => s + (i.invoice_tag === 'مجاني' ? 0 : i.paid_amount), 0);
  const totalUnpaid = Math.max(0, totalSales - totalPaid);
  const freeCount = active.filter((i) => i.invoice_tag === 'مجاني').length;

  const byShift: Record<string, { label: string; count: number; total: number }> = {
    cash1: { label: 'كاش 1 (05:00 - 11:00)', count: 0, total: 0 },
    cash2: { label: 'كاش 2 (11:00 - 18:00)', count: 0, total: 0 },
    cash3: { label: 'كاش 3 (18:00 - 05:00)', count: 0, total: 0 },
    manager: { label: 'الإدارة', count: 0, total: 0 },
  };
  for (const inv of active) {
    const k = byShift[inv.shift_kind] ? inv.shift_kind : 'cash1';
    byShift[k].count += 1;
    byShift[k].total += inv.invoice_tag === 'مجاني' ? 0 : inv.total;
  }

  const expRow = db.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM expenditures WHERE date = ?').get(day) as {
    total: number;
  };
  const outboxRow = db.prepare("SELECT COUNT(*) AS cnt FROM cloud_outbox WHERE status = 'pending'").get() as {
    cnt: number;
  };

  res.json({
    day,
    invoiceCount: active.length,
    cancelledCount: cancelled.length,
    freeCount,
    totalSales,
    totalPaid,
    totalUnpaid,
    totalExpenses: Number(expRow.total) || 0,
    pendingSyncOps: outboxRow.cnt,
    byShift,
  });
});

/* ── Frontend Mounting (Vite dev middleware or static dist) ── */
async function startServer(): Promise<void> {
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT || 3000);

  if (!isProd) {
    if (process.env.DISABLE_HMR === 'true') {
      const noWsViteClient = [
        'const sheetsMap = new Map();',
        'function updateStyle(id, content) {',
        '  let style = sheetsMap.get(id);',
        '  if (!style) {',
        '    style = document.createElement("style");',
        '    style.setAttribute("type", "text/css");',
        '    style.setAttribute("data-vite-dev-id", id);',
        '    document.head.appendChild(style);',
        '    sheetsMap.set(id, style);',
        '  }',
        '  style.textContent = content;',
        '}',
        'function removeStyle(id) {',
        '  const style = sheetsMap.get(id);',
        '  if (style) { style.remove(); sheetsMap.delete(id); }',
        '}',
        'function injectQuery(url, queryToInject) {',
        '  if (!url.startsWith("/") && !url.startsWith("./") && !url.startsWith("../")) return url;',
        '  const sep = url.includes("?") ? "&" : "?";',
        '  return `${url}${sep}${queryToInject}`;',
        '}',
        'function createHotContext() {',
        '  const hot = {',
        '    data: {},',
        '    accept() {},',
        '    acceptExports() {},',
        '    dispose() {},',
        '    prune() {},',
        '    invalidate() {},',
        '    on() {},',
        '    off() {},',
        '    send() {},',
        '  };',
        '  return hot;',
        '}',
        'class ErrorOverlay extends HTMLElement {}',
        'export { ErrorOverlay, createHotContext, injectQuery, removeStyle, updateStyle };',
      ].join('\n');
      app.get('/@vite/client', (_req: Request, res: Response) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(noWsViteClient);
      });
    }
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`[alfaprosys] server listening on http://localhost:${port}`);
  });

  let closing = false;
  const gracefulShutdown = (signal: string) => {
    if (closing) return;
    closing = true;
    console.log(`[alfaprosys] received ${signal}, checkpointing database...`);
    server.close(() => {
      checkpointAndCloseDatabase();
      process.exit(0);
    });
    setTimeout(() => {
      checkpointAndCloseDatabase();
      process.exit(0);
    }, 3000).unref?.();
  };
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('[alfaprosys] failed to start:', err);
  process.exit(1);
});
