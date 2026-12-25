import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import { promisify } from 'node:util';
import {
  type CustomerRecord,
  type DeliveryAgent,
  type InvoiceRecord,
  type PrintJobRecord,
  type PrintSettings,
  type PrintableDocumentPayload,
  type PrinterConfig,
} from '../src/shared/domain.ts';
import { buildReceiptModel } from '../src/shared/receiptFormat.ts';
import { getPrintSettings, listMenuItems, savePrintJob } from './db.ts';

const execFileAsync = promisify(execFile);

let cachedDiscovery: {
  at: number;
  data: { platform: string; supported: boolean; printers: DiscoveredPrinter[]; note?: string };
} | null = null;
const DISCOVERY_CACHE_MS = 30_000;

let cachedCatalogMap: {
  at: number;
  map: Map<string, { base_name?: string; variant?: string; variant_clean?: string; family?: string; option_name?: string; category_name?: string }>;
} | null = null;
const CATALOG_CACHE_MS = 10_000;

function getFastCatalogLookup() {
  const now = Date.now();
  if (cachedCatalogMap && now - cachedCatalogMap.at < CATALOG_CACHE_MS) {
    return cachedCatalogMap.map;
  }
  const map = new Map<string, { base_name?: string; variant?: string; variant_clean?: string; family?: string; option_name?: string; category_name?: string }>();
  try {
    for (const item of listMenuItems()) {
      map.set(item.id, item);
    }
    cachedCatalogMap = { at: now, map };
  } catch {
    return undefined;
  }
  return map;
}

export interface DiscoveredPrinter {
  name: string;
  systemDefault: boolean;
  status: string;
  driver?: string;
  port?: string;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>'"]/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case "'":
        return '&#39;';
      case '"':
        return '&quot;';
      default:
        return ch;
    }
  });
}

export async function discoverOsPrinters(force = false): Promise<{
  platform: string;
  supported: boolean;
  printers: DiscoveredPrinter[];
  note?: string;
}> {
  if (!force && cachedDiscovery && Date.now() - cachedDiscovery.at < DISCOVERY_CACHE_MS) {
    return cachedDiscovery.data;
  }
  const platform = os.platform();

  try {
    if (platform === 'win32') {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-Printer | Select-Object Name,DriverName,PortName,PrinterStatus,Default | ConvertTo-Json -Compress',
        ],
        { timeout: 5000 }
      );
      const trimmed = stdout.trim();
      if (!trimmed) return { platform, supported: true, printers: [] };
      const parsed = JSON.parse(trimmed) as Array<Record<string, unknown>> | Record<string, unknown>;
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const res = {
        platform,
        supported: true,
        printers: list
          .filter((p) => p && p.Name)
          .map((p) => ({
            name: String(p.Name),
            driver: p.DriverName ? String(p.DriverName) : undefined,
            port: p.PortName ? String(p.PortName) : undefined,
            status: p.PrinterStatus != null ? String(p.PrinterStatus) : 'ready',
            systemDefault: Boolean(p.Default),
          })),
      };
      cachedDiscovery = { at: Date.now(), data: res };
      return res;
    }

    if (platform === 'linux' || platform === 'darwin') {
      let defaultName = '';
      try {
        const defRes = await execFileAsync('lpstat', ['-d'], { timeout: 2000 });
        const m = defRes.stdout.match(/:\s*(.+)$/);
        if (m) defaultName = m[1].trim();
      } catch {
        // CUPS default printer not configured
      }
      const { stdout } = await execFileAsync('lpstat', ['-p'], { timeout: 2500 });
      const printers: DiscoveredPrinter[] = [];
      for (const line of stdout.split(/\r?\n/)) {
        const m = line.match(/^printer\s+(\S+)\s+(.*)$/i);
        if (m) {
          printers.push({
            name: m[1],
            status: m[2].trim(),
            systemDefault: m[1] === defaultName,
          });
        }
      }
      const res = { platform, supported: true, printers };
      cachedDiscovery = { at: Date.now(), data: res };
      return res;
    }

    return { platform, supported: false, printers: [], note: 'نظام التشغيل لا يدعم الاكتشاف التلقائي' };
  } catch {
    const fallback = {
      platform,
      supported: true,
      printers: [],
      note: 'لم يتم العثور على طابعات مثبتة محلياً حالياً — يمكنك إضافة أي طابعة شبكة (IP:9100) أو ربط طابعة نظام عند التشغيل المحلي.',
    };
    cachedDiscovery = { at: Date.now(), data: fallback };
    return fallback;
  }
}

export function parseNetworkTarget(target: string): { host: string; port: number } | null {
  const cleaned = target.trim();
  const match = cleaned.match(/^([a-zA-Z0-9.-]+)(?::(\d{1,5}))?$/);
  if (!match) return null;
  const host = match[1];
  const port = match[2] ? Number(match[2]) : 9100;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  // Block link-local cloud metadata address
  if (host === '169.254.169.254') return null;
  return { host, port };
}

function buildEscPosBuffer(text: string, options: { autoCut: boolean; openDrawer: boolean; feedLines: number }): Buffer {
  const parts: Buffer[] = [Buffer.from([0x1b, 0x40])]; // ESC @ Initialize
  if (options.openDrawer) {
    parts.push(Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa])); // Cash drawer pulse
  }
  parts.push(Buffer.from(`${text}\n`, 'utf8'));
  const feeds = Math.max(1, Math.min(8, options.feedLines || 3));
  parts.push(Buffer.from([0x1b, 0x64, feeds])); // ESC d n feed lines
  if (options.autoCut) {
    parts.push(Buffer.from([0x1d, 0x56, 0x42, 0x00])); // GS V 66 0 partial cut
  }
  return Buffer.concat(parts);
}

async function sendTcpRaw(host: string, port: number, payload: Buffer): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };
    socket.setNoDelay(true);
    socket.setTimeout(1800);
    socket.on('timeout', () => finish(new Error(`انتهت مهلة الاتصال بالطابعة ${host}:${port}`)));
    socket.on('error', (err) => finish(new Error(`تعذّر الاتصال بالطابعة ${host}:${port} (${err.message})`)));
    socket.connect(port, host, () => {
      socket.write(payload, (err) => {
        if (err) return finish(err);
        socket.end(() => finish());
      });
    });
  });
}

async function sendToOsSpooler(printerName: string, text: string): Promise<void> {
  const platform = os.platform();
  // Allow Arabic/Latin names, spaces, digits, and UNC backslashes while blocking shell metacharacters
  if (!/^[\u0600-\u06FFa-zA-Z0-9 _().\\/:+-]{1,160}$/.test(printerName)) {
    throw new Error('اسم الطابعة يحتوي على رموز غير مدعومة');
  }
  if (platform === 'linux' || platform === 'darwin') {
    await new Promise<void>((resolve, reject) => {
      const child = execFile('lp', ['-d', printerName], { timeout: 2500 }, (err) => {
        if (err) reject(new Error(`فشل إرسال المهمة للطابعة ${printerName}: ${err.message}`));
        else resolve();
      });
      child.stdin?.write(text, 'utf8');
      child.stdin?.end();
    });
    return;
  }
  if (platform === 'win32') {
    await new Promise<void>((resolve, reject) => {
      const child = execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'param($n) $input | Out-Printer -Name $n',
          printerName,
        ],
        { timeout: 3500 },
        (err) => {
          if (err) reject(new Error(`فشل إرسال المهمة للطابعة ${printerName}: ${err.message}`));
          else resolve();
        }
      );
      child.stdin?.write(text, 'utf8');
      child.stdin?.end();
    });
    return;
  }
  throw new Error('نظام التشغيل لا يدعم الإرسال المباشر عبر الموزع المحلي');
}

export function renderReceiptDocument(
  invoice: InvoiceRecord,
  role: 'cashier' | 'kitchen' | 'reports' | 'test',
  settings: PrintSettings,
  paperWidth: '80mm' | '58mm' | 'A4',
  opts?: { modifiedMark?: boolean }
): { text: string; html: string; title: string; modelJson: string } {
  const catalogLookup = getFastCatalogLookup();

  const m = buildReceiptModel(invoice, role, settings, paperWidth, {
    catalogLookup,
    modifiedMark: opts?.modifiedMark,
  });
  const F = m.fonts;
  const C = m.cols;
  const title = m.isKitchen
    ? `تذكرة مطبخ — طلب ${m.orderNo}`
    : role === 'test'
      ? 'صفحة اختبار طباعة'
      : `فاتورة ${m.orderNo}`;

  // Exact ESC/POS plain text representation matching thermal.js field order & wording
  const divider = paperWidth === '58mm' ? '------------------------' : '--------------------------------';
  const lines: string[] = [];
  if (m.showName && m.restaurantName) lines.push(m.restaurantName);
  if (m.subLine) lines.push(m.subLine);
  if (m.addrLine) lines.push(m.addrLine);
  if (m.showOrderNo) lines.push(`رقم الطلب: ${m.orderNo}${m.modifiedMark ? 'm' : ''}`);
  if (m.showDate) lines.push(`تاريخ الطلب: ${m.dateStr} ${m.time12h}`);
  if (m.isDelivery) {
    if (m.custLine1) lines.push(m.custLine1);
    if (m.custLine2) lines.push(m.custLine2);
  } else if (m.custSingle) {
    lines.push(m.custSingle);
  }
  if (m.typeAr) lines.push(m.typeAr);
  if (m.tableLine) lines.push(m.tableLine);
  if (m.showOrderNotes && m.orderNotes) lines.push(`ملاحظات الطلب: ${m.orderNotes}`);
  lines.push(divider);
  lines.push('اسم المادة | الكمية | السعر | إجمالي | ملاحظات');
  lines.push(divider);
  for (const row of m.rows) {
    const label = `${row.hasOffer ? '🎟 ' : ''}${row.isFree ? '🎁 ' : ''}${row.nameLines.join(' ')}`;
    lines.push(`${label} | ${row.qtyText} | ${row.priceText} | ${row.totalText}${row.noteText ? ` | ${row.noteText}` : ''}`);
  }
  lines.push(divider);
  lines.push(`مجموع الطلب: ${m.subTotalText}`);
  lines.push(`الحسم: ${m.discountText}`);
  if (m.svcTotal > 0) lines.push(`الخدمات: ${m.svcTotalText}`);
  lines.push(`الصافي: ${m.grandTotalText}`);
  if (m.showDrawCode && m.drawCode) lines.push(`رمز السحب: ${m.drawCode}`);
  if (m.footerTitle) lines.push(m.footerTitle);
  if (m.thankYou) lines.push(m.thankYou);

  // Exact thermal.js HTML receipt template (all dynamic text strictly escaped)
  const WRAP = 'white-space:normal;word-wrap:break-word;word-break:break-word;overflow-wrap:break-word;';
  const TD = `border:1px solid #000;padding:1.5px 1px;font-size:${F.td}px;line-height:1.2;font-weight:bold;${WRAP}`;
  const TH = `border:1px solid #000;border-bottom:2px solid #000;padding:1.5px 1px;font-size:${F.th}px;line-height:1.2;font-weight:900;${WRAP}`;
  const SUM = `border:1px solid #000;padding:2px 6px;font-size:${F.sum}px;line-height:1.2;font-weight:bold;`;
  const SUMV = `border:1px solid #000;padding:2px 6px;font-size:${F.sumVal || Number(F.sum) + 4}px;line-height:1.2;font-weight:900;`;

  const modMark = m.modifiedMark && m.showOrderNo
    ? `<span style="font-size:${Math.max(9, Math.round((F.no || 26) * 0.5))}px;font-weight:900;">m</span>`
    : '';

  const rowsHtml = m.rows
    .map((row) => {
      const nameCell = row.nameLines
        .map((ln, ix) => `${ix === 0 && row.hasOffer ? '🎟️ ' : ''}${ix === 0 && row.isFree ? '🎁 ' : ''}${escapeHtml(ln)}`)
        .join('<br>');
      return `<tr>
        <td style="${TD}text-align:center;font-size:${F.name || F.td}px;">${nameCell}</td>
        <td style="${TD}text-align:center;">${escapeHtml(row.qtyText)}</td>
        <td style="${TD}text-align:center;">${escapeHtml(row.priceText)}</td>
        <td style="${TD}text-align:center;">${escapeHtml(row.totalText)}</td>
        <td style="${TD}text-align:center;font-weight:normal;font-size:${F.itemNote || F.note}px;">${escapeHtml(row.noteText)}</td>
      </tr>`;
    })
    .join('');

  const html = `<div style="display:flow-root;${m.minHeightMm ? `min-height:${m.minHeightMm}mm;` : ''}width:${m.widthMm}mm;max-width:${m.widthMm}mm;min-width:${m.widthMm}mm;margin:0 auto;padding:0;font-family:${escapeHtml(m.fontFamily)};color:#000;direction:rtl;text-align:right;box-sizing:border-box;line-height:1.25;background:#fff;">
    <div style="min-height:${m.isDelivery ? 60 : 64}mm;display:flex;flex-direction:column;justify-content:space-evenly;margin:1mm 0 2mm;">
      ${m.showName ? `<div style="font-size:${F.title}px;font-weight:900;text-align:center;">${escapeHtml(m.restaurantName)}</div>` : ''}
      ${m.subLine ? `<div style="font-size:${F.sub}px;font-weight:bold;text-align:center;">${escapeHtml(m.subLine)}</div>` : ''}
      ${m.addrLine ? `<div style="font-size:${F.address || F.sub}px;font-weight:bold;text-align:center;">${escapeHtml(m.addrLine)}</div>` : ''}
      ${m.showOrderNo ? `<div style="font-size:${F.noLabel}px;font-weight:900;text-align:center;">رقم الطلب: <span style="font-size:${F.no}px;line-height:1.1;">${escapeHtml(m.orderNo)}</span>${modMark}</div>` : ''}
      ${m.showDate ? `<div style="font-size:${F.date}px;font-weight:bold;text-align:center;">تاريخ الطلب: ${escapeHtml(m.dateStr)} ${escapeHtml(m.time12h)}</div>` : ''}
      ${m.isDelivery
        ? `${m.custLine1 ? `<div style="font-size:${F.cust}px;font-weight:bold;text-align:center;">${escapeHtml(m.custLine1)}</div>` : ''}${m.custLine2 ? `<div style="font-size:${F.cust}px;font-weight:bold;text-align:center;">${escapeHtml(m.custLine2)}</div>` : ''}`
        : `${m.custSingle ? `<div style="font-size:${F.cust}px;font-weight:bold;text-align:center;">${escapeHtml(m.custSingle)}</div>` : ''}`}
      ${m.typeAr ? `<div style="font-size:${F.date}px;font-weight:900;text-align:center;">${escapeHtml(m.typeAr)}</div>` : ''}
      ${m.tableLine ? `<div style="font-size:14px;font-weight:900;text-align:center;">${escapeHtml(m.tableLine)}</div>` : ''}
    </div>
    ${m.showOrderNotes && m.orderNotes ? `<div style="font-size:${F.note}px;font-weight:900;text-align:right;margin:0 auto 3mm;width:calc(100% - 1mm);line-height:1.3;padding:0;">ملاحظات الطلب: ${escapeHtml(m.orderNotes)}</div>` : ''}
    <table style="width:calc(100% - 1mm);border-collapse:collapse;border:1px solid #000;margin:0 auto 10mm;table-layout:fixed;">
      <thead>
        <tr>
          <th style="${TH}text-align:center;width:${C.name}%;">اسم المادة</th>
          <th style="${TH}text-align:center;width:${C.qty}%;">الكمية</th>
          <th style="${TH}text-align:center;width:${C.price}%;">السعر</th>
          <th style="${TH}text-align:center;width:${C.total}%;">إجمالي</th>
          <th style="${TH}text-align:center;width:${C.note}%;">ملاحظات</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <table style="width:calc(100% - 1mm);border-collapse:collapse;border:1px solid #000;margin:0 auto 1mm;">
      <tr><td style="${SUM}text-align:right;padding-inline-start:12px;">مجموع الطلب</td><td style="${SUMV}text-align:center;">${escapeHtml(m.subTotalText)}</td></tr>
      <tr><td style="${SUM}text-align:right;padding-inline-start:12px;">الحسم</td><td style="${SUMV}text-align:center;">${escapeHtml(m.discountText)}</td></tr>
      ${m.svcTotal > 0 ? `<tr><td style="${SUM}text-align:right;padding-inline-start:12px;">الخدمات</td><td style="${SUMV}text-align:center;">${escapeHtml(m.svcTotalText)}</td></tr>` : ''}
      <tr><td style="${SUM}text-align:right;padding-inline-start:12px;">الصافي</td><td style="${SUMV}text-align:center;">${escapeHtml(m.grandTotalText)}</td></tr>
    </table>
    ${m.showDrawCode && m.drawCode ? `<div style="font-size:${Math.max(10, F.date)}px;font-weight:900;text-align:center;padding:1mm 0;">رمز السحب: ${escapeHtml(m.drawCode)}</div>` : ''}
    ${m.footerTitle || m.thankYou ? `<div style="text-align:center;padding-bottom:${m.feedMm}mm;font-weight:bold;">${m.footerTitle ? `<div style="font-size:${F.footerTitle}px;">${escapeHtml(m.footerTitle)}</div>` : ''}${m.thankYou ? `<div style="font-size:${F.thanks}px;">${escapeHtml(m.thankYou)}</div>` : ''}</div>` : ''}
  </div>`;

  return { text: lines.join('\n'), html, title, modelJson: JSON.stringify(m) };
}

function renderKitchenModificationDocument(
  invoice: InvoiceRecord,
  mods: Array<{ type: string; detail: string; time: string }>,
  settings: PrintSettings,
  paperWidth: '80mm' | '58mm' | 'A4'
): { text: string; html: string; title: string } {
  const typeIcons: Record<string, string> = {
    add: '🟢',
    decrease: '🔶',
    remove: '🔴',
    replace: '🔄',
    item_note: '📝',
    order_note: '📝',
    price: '💰',
    tag: '🏷️',
  };
  const typeLabels: Record<string, string> = {
    add: 'أُضيف',
    decrease: 'نُقِص',
    remove: 'حُذف',
    replace: 'استبدال',
    item_note: 'ملاحظة صنف',
    order_note: 'ملاحظة طلب',
    price: 'تعديل سعر',
    tag: 'وسم',
  };
  const orderNo = String(invoice.print_no != null ? Number(invoice.print_no) : invoice.no);
  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const dateStr = invoice.date || now.toISOString().slice(0, 10);
  const typeText = invoice.type === 'dinein' ? 'طاولة' : invoice.type === 'takeaway' ? 'سفري' : invoice.type === 'delivery' ? 'توصيل' : 'طلب';
  const target = invoice.table_no || invoice.customer_name || '';
  const divider = paperWidth === '58mm' ? '------------------------' : '--------------------------------';
  const title = `إشعار تعديل — طلب ${orderNo}`;

  const lines: string[] = [
    '⚠️ إشعار تعديل',
    `فاتورة #${orderNo} — ${dateStr} ${timeStr}`,
    'انتبه — تعديلات على طلب مطبوع',
    [target, typeText].filter(Boolean).join(' | '),
    divider,
  ];
  for (const m of mods) {
    lines.push(`${typeIcons[m.type] || '•'} ${typeLabels[m.type] || m.type}: ${m.detail}`);
  }
  lines.push(divider);
  lines.push('الأصناف الحالية:');
  for (const it of invoice.items || []) {
    if (it.is_service) continue;
    lines.push(`${it.name} ×${it.qty}${it.note ? ` (${it.note})` : ''}`);
  }
  lines.push(divider);
  lines.push(`الإجمالي: ${Math.round(invoice.total || 0).toLocaleString('en-US')} ل.س`);
  lines.push(`⏰ ${timeStr} — يرجى التعديل فوراً (${mods.length} تعديل)`);
  if (settings.restaurantName) lines.push(settings.restaurantName);

  const html = `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;width:${paperWidth === '58mm' ? '54mm' : '72mm'};margin:0 auto;padding:4mm;font-size:12px;color:#000;background:#fff;">
    <div style="text-align:center;border-bottom:2px dashed #000;padding-bottom:6px;margin-bottom:8px;">
      <div style="font-size:16px;font-weight:900;">⚠️ إشعار تعديل</div>
      <div style="font-size:11px;margin-top:2px;">فاتورة #${escapeHtml(orderNo)} — ${escapeHtml(dateStr)} ${escapeHtml(timeStr)}</div>
    </div>
    <div style="background:#000;color:#fff;text-align:center;padding:4px;font-weight:bold;font-size:13px;margin:6px 0;">انتبه — تعديلات على طلب مطبوع</div>
    <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:8px;">
      <span>${escapeHtml(target)}</span>
      <span>${escapeHtml(typeText)}</span>
    </div>
    <div style="border-top:1px dashed #000;padding-top:6px;">
      ${mods.map((m) => `<div style="padding:4px 0;border-bottom:1px dotted #999;font-size:12px;"><strong>${escapeHtml(typeIcons[m.type] || '•')} ${escapeHtml(typeLabels[m.type] || m.type)}:</strong> ${escapeHtml(m.detail)}</div>`).join('')}
    </div>
    <div style="margin-top:8px;border-top:1px dashed #000;padding-top:6px;">
      <div style="font-size:12px;font-weight:900;margin-bottom:4px;">الأصناف الحالية:</div>
      ${(invoice.items || []).filter((it) => !it.is_service).map((it) => `<div style="display:flex;justify-content:space-between;font-size:11px;padding:2px 0;"><span>${escapeHtml(it.name)}</span><span>×${escapeHtml(it.qty)}</span></div>`).join('')}
    </div>
    <div style="font-weight:bold;font-size:13px;text-align:center;margin:8px 0;padding:4px;border:1px solid #000;">الإجمالي: ${escapeHtml(Math.round(invoice.total || 0).toLocaleString('en-US'))} ل.س</div>
    <div style="margin-top:10px;border-top:2px dashed #000;padding-top:6px;text-align:center;font-size:10px;">⏰ ${escapeHtml(timeStr)} — يرجى التعديل فوراً (${mods.length} تعديل)</div>
  </div>`;

  return { text: lines.join('\n'), html, title };
}

function resolvePrinterForRole(
  settings: PrintSettings,
  role: 'cashier' | 'kitchen' | 'kitchen_mod' | 'delivery_statement' | 'zreport' | 'customer_statement' | 'reports' | 'document' | 'test',
  explicitPrinterId?: string | null
): PrinterConfig | null {
  if (explicitPrinterId) {
    return settings.printers.find((p) => p.id === explicitPrinterId && p.enabled) || null;
  }
  const roleKey =
    role === 'test' || role === 'delivery_statement' || role === 'customer_statement'
      ? 'cashier'
      : role === 'zreport' || role === 'document'
        ? 'reports'
        : role === 'kitchen_mod'
          ? 'kitchen'
          : role;
  const assignedId = settings.roles[roleKey];
  if (assignedId) {
    const found = settings.printers.find((p) => p.id === assignedId && p.enabled);
    if (found) return found;
  }
  return settings.printers.find((p) => p.enabled) || null;
}

async function sendBatchedToPrinter(
  printer: PrinterConfig,
  text: string,
  copies: number,
  options: { openDrawer: boolean; feedLines: number }
): Promise<void> {
  const safeCopies = Math.max(1, Math.min(5, copies || 1));
  if (printer.type === 'network') {
    const parsed = parseNetworkTarget(printer.target);
    if (!parsed) throw new Error('عنوان طابعة الشبكة غير صالح (استخدم IP:9100)');
    const first = buildEscPosBuffer(text, {
      autoCut: printer.autoCut,
      openDrawer: options.openDrawer,
      feedLines: options.feedLines,
    });
    const combined =
      safeCopies === 1
        ? first
        : Buffer.concat([
            first,
            ...Array.from({ length: safeCopies - 1 }, () =>
              buildEscPosBuffer(text, {
                autoCut: printer.autoCut,
                openDrawer: false,
                feedLines: options.feedLines,
              })
            ),
          ]);
    await sendTcpRaw(parsed.host, parsed.port, combined);
    return;
  }
  // OS spooler: send all copies concurrently if > 1
  if (safeCopies === 1) {
    await sendToOsSpooler(printer.target, text);
  } else {
    await Promise.all(Array.from({ length: safeCopies }, () => sendToOsSpooler(printer.target, text)));
  }
}

export async function dispatchPrintJob(params: {
  invoice: InvoiceRecord;
  role: 'cashier' | 'kitchen' | 'reports' | 'test';
  printerId?: string | null;
  copiesOverride?: number;
  modifiedMark?: boolean;
}): Promise<PrintJobRecord> {
  const settings = getPrintSettings();
  const printer = resolvePrinterForRole(settings, params.role, params.printerId);
  const paperWidth = printer?.paperWidth || '80mm';
  const rendered = renderReceiptDocument(params.invoice, params.role, settings, paperWidth, {
    modifiedMark: params.modifiedMark,
  });
  const id = `pj_${crypto.randomUUID()}`;
  const created_at = new Date().toISOString();

  if (!printer) {
    return savePrintJob({
      id,
      role: params.role,
      printer_id: null,
      printer_name: 'معاينة داخل النظام (لا توجد طابعة مربوطة)',
      printer_type: 'preview',
      target: 'preview',
      paper_width: paperWidth,
      status: 'preview_only',
      invoice_no: params.invoice.no,
      title: rendered.title,
      receipt_text: rendered.text,
      receipt_html: rendered.html,
      receipt_model_json: rendered.modelJson,
      created_at,
    });
  }

  const copies = Math.max(1, Math.min(5, params.copiesOverride || printer.copies || 1));

  if (printer.type === 'qz') {
    return savePrintJob({
      id,
      role: params.role,
      printer_id: printer.id,
      printer_name: printer.name,
      printer_type: 'qz',
      target: printer.target,
      paper_width: paperWidth,
      status: 'queued',
      invoice_no: params.invoice.no,
      title: rendered.title,
      receipt_text: rendered.text,
      receipt_html: rendered.html,
      receipt_model_json: rendered.modelJson,
      created_at,
    });
  }

  try {
    await sendBatchedToPrinter(printer, rendered.text, copies, {
      openDrawer: printer.openDrawer && params.role === 'cashier',
      feedLines: settings.feedLines,
    });

    return savePrintJob({
      id,
      role: params.role,
      printer_id: printer.id,
      printer_name: printer.name,
      printer_type: printer.type,
      target: printer.target,
      paper_width: paperWidth,
      status: 'sent',
      invoice_no: params.invoice.no,
      title: rendered.title,
      receipt_text: rendered.text,
      receipt_html: rendered.html,
      receipt_model_json: rendered.modelJson,
      created_at,
    });
  } catch (err) {
    return savePrintJob({
      id,
      role: params.role,
      printer_id: printer.id,
      printer_name: printer.name,
      printer_type: printer.type,
      target: printer.target,
      paper_width: paperWidth,
      status: 'failed',
      invoice_no: params.invoice.no,
      title: rendered.title,
      receipt_text: rendered.text,
      receipt_html: rendered.html,
      receipt_model_json: rendered.modelJson,
      error: err instanceof Error ? err.message : 'فشل الإرسال للطابعة',
      created_at,
    });
  }
}

export async function dispatchModificationPrintJob(
  invoice: InvoiceRecord,
  mods: Array<{ type: string; detail: string; time: string }>
): Promise<PrintJobRecord> {
  const settings = getPrintSettings();
  const printer = resolvePrinterForRole(settings, 'kitchen_mod');
  const paperWidth = printer?.paperWidth || '80mm';
  const rendered = renderKitchenModificationDocument(invoice, mods, settings, paperWidth);
  const id = `pj_${crypto.randomUUID()}`;
  const created_at = new Date().toISOString();

  if (!printer) {
    return savePrintJob({
      id,
      role: 'kitchen_mod',
      printer_id: null,
      printer_name: 'معاينة داخل النظام (لا توجد طابعة مطبخ مربوطة)',
      printer_type: 'preview',
      target: 'preview',
      paper_width: paperWidth,
      status: 'preview_only',
      invoice_no: invoice.no,
      title: rendered.title,
      receipt_text: rendered.text,
      receipt_html: rendered.html,
      created_at,
    });
  }

  const copies = Math.max(1, Math.min(5, printer.copies || 1));
  if (printer.type === 'qz') {
    return savePrintJob({
      id,
      role: 'kitchen_mod',
      printer_id: printer.id,
      printer_name: printer.name,
      printer_type: 'qz',
      target: printer.target,
      paper_width: paperWidth,
      status: 'queued',
      invoice_no: invoice.no,
      title: rendered.title,
      receipt_text: rendered.text,
      receipt_html: rendered.html,
      created_at,
    });
  }

  try {
    if (printer.type === 'network') {
      const parsed = parseNetworkTarget(printer.target);
      if (!parsed) throw new Error('عنوان طابعة الشبكة غير صالح (استخدم IP:9100)');
      const buf = buildEscPosBuffer(rendered.text, {
        autoCut: printer.autoCut,
        openDrawer: false,
        feedLines: settings.feedLines,
      });
      for (let i = 0; i < copies; i++) {
        await sendTcpRaw(parsed.host, parsed.port, buf);
      }
    } else {
      for (let i = 0; i < copies; i++) {
        await sendToOsSpooler(printer.target, rendered.text);
      }
    }
    return savePrintJob({
      id,
      role: 'kitchen_mod',
      printer_id: printer.id,
      printer_name: printer.name,
      printer_type: printer.type,
      target: printer.target,
      paper_width: paperWidth,
      status: 'sent',
      invoice_no: invoice.no,
      title: rendered.title,
      receipt_text: rendered.text,
      receipt_html: rendered.html,
      created_at,
    });
  } catch (err) {
    return savePrintJob({
      id,
      role: 'kitchen_mod',
      printer_id: printer.id,
      printer_name: printer.name,
      printer_type: printer.type,
      target: printer.target,
      paper_width: paperWidth,
      status: 'failed',
      invoice_no: invoice.no,
      title: rendered.title,
      receipt_text: rendered.text,
      receipt_html: rendered.html,
      error: err instanceof Error ? err.message : 'فشل الإرسال لطابعة المطبخ',
      created_at,
    });
  }
}

export function renderDeliveryStatementDocument(
  agent: DeliveryAgent,
  invoices: InvoiceRecord[],
  settings: PrintSettings,
  paperWidth: '80mm' | '58mm' | 'A4'
): { text: string; html: string; title: string } {
  const now = new Date();
  const dateStr = now.toLocaleDateString('ar');
  const timeStr = now.toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' });
  const div = Boolean(settings.currencyDivide100);
  const fmtVal = (n: number) =>
    div
      ? (n / 100).toLocaleString('en-US', { minimumFractionDigits: n % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })
      : Math.round(n).toLocaleString('en-US');

  const total = invoices.reduce((s, i) => s + Number(i.total || 0), 0);
  const fees = invoices.reduce((s, i) => s + Number(i.delivery_info?.fee || 0), 0);
  const net = total - fees;
  const restName = settings.restaurantName || 'عالم الفواكه';
  const typeLabel = agent.type === 'company' ? 'شركة توصيل خارجية' : 'موظف / عامل توصيل';
  const statusAr: Record<string, string> = {
    pending: 'بانتظار التسليم',
    assigned: 'أُسند',
    on_the_way: 'في الطريق',
    delivered: 'تم التوصيل',
  };
  const divider = paperWidth === '58mm' ? '------------------------' : '--------------------------------';
  const title = `كشف محاسبة توصيل — ${agent.name}`;

  const lines: string[] = [
    restName,
    'كشف محاسبة توصيل',
    `الجهة: ${agent.name} (${typeLabel})`,
    `التاريخ: ${dateStr} — ${timeStr}`,
    divider,
  ];
  for (const inv of invoices) {
    const no = inv.print_no != null ? inv.print_no : inv.no;
    const fee = Number(inv.delivery_info?.fee || 0);
    const st = statusAr[inv.delivery_info?.status || 'pending'] || '';
    lines.push(
      `#${no} · ${inv.customer_name || '—'} | ${fmtVal(inv.total)} ل.س${fee > 0 ? ` | رسوم: ${fmtVal(fee)}` : ''}${st ? ` | ${st}` : ''}`
    );
  }
  lines.push(divider);
  lines.push(`عدد الطلبات: ${invoices.length}`);
  lines.push(`إجمالي المبالغ: ${fmtVal(total)} ل.س`);
  if (fees > 0) lines.push(`رسوم التوصيل: ${fmtVal(fees)} ل.س`);
  lines.push(`${fees > 0 ? 'الصافي المطلوب' : 'المبلغ المطلوب'}: ${fmtVal(net)} ل.س`);

  const rowsHtml = invoices.length
    ? invoices
        .map((inv) => {
          const no = inv.print_no != null ? inv.print_no : inv.no;
          const fee = Number(inv.delivery_info?.fee || 0);
          const st = statusAr[inv.delivery_info?.status || 'pending'] || '';
          return `<div style="border-bottom:1px dashed #000;padding:3px 0;">
            <div style="font-size:13px;font-weight:900;">#${escapeHtml(no)} · ${escapeHtml(inv.customer_name || '—')}</div>
            <div style="font-size:12px;">المبلغ: ${escapeHtml(fmtVal(inv.total))} ل.س${fee > 0 ? ` · الرسوم: ${escapeHtml(fmtVal(fee))}` : ''}${st ? ` · ${escapeHtml(st)}` : ''}</div>
          </div>`;
        })
        .join('')
    : '<div style="padding:6px 0;font-size:11px;">لا توجد طلبات</div>';

  const html = `<div dir="rtl" style="width:${paperWidth === '58mm' ? '54mm' : '72mm'};margin:0 auto;padding:2mm;font-family:Tahoma,Arial,sans-serif;color:#000;background:#fff;line-height:1.35;">
    <div style="font-size:16px;font-weight:900;text-align:center;">${escapeHtml(restName)}</div>
    <div style="font-size:15px;font-weight:900;text-align:center;margin:2mm 0;">كشف محاسبة توصيل</div>
    <div style="font-size:13px;font-weight:800;">العامل / الشركة: ${escapeHtml(agent.name)}</div>
    <div style="font-size:11px;">النوع: ${escapeHtml(typeLabel)}</div>
    <div style="font-size:12px;">التاريخ: ${escapeHtml(dateStr)} — ${escapeHtml(timeStr)}</div>
    <div style="border-top:1px solid #000;margin:2mm 0 1mm;"></div>
    ${rowsHtml}
    <div style="border-top:1px solid #000;margin:1mm 0;"></div>
    <div style="font-size:12px;font-weight:800;">عدد الطلبات: ${escapeHtml(invoices.length)}</div>
    <div style="font-size:12px;font-weight:800;">إجمالي المبالغ: ${escapeHtml(fmtVal(total))} ل.س</div>
    ${fees > 0 ? `<div style="font-size:12px;font-weight:800;">رسوم التوصيل: ${escapeHtml(fmtVal(fees))} ل.س</div>` : ''}
    <div style="font-size:15px;font-weight:900;margin-top:1mm;">${fees > 0 ? 'الصافي المطلوب' : 'المبلغ المطلوب'}: ${escapeHtml(fmtVal(net))} ل.س</div>
    <div style="height:6mm;"></div>
  </div>`;

  return { text: lines.join('\n'), html, title };
}

export async function dispatchDeliveryStatementJob(
  agent: DeliveryAgent,
  invoices: InvoiceRecord[]
): Promise<PrintJobRecord> {
  const settings = getPrintSettings();
  const printer = resolvePrinterForRole(settings, 'delivery_statement');
  const paperWidth = printer?.paperWidth || '80mm';
  const rendered = renderDeliveryStatementDocument(agent, invoices, settings, paperWidth);
  const id = `pj_${crypto.randomUUID()}`;
  const created_at = new Date().toISOString();

  if (!printer) {
    return savePrintJob({
      id,
      role: 'delivery_statement',
      printer_id: null,
      printer_name: 'معاينة داخل النظام (لا توجد طابعة مربوطة)',
      printer_type: 'preview',
      target: 'preview',
      paper_width: paperWidth,
      status: 'preview_only',
      invoice_no: null,
      title: rendered.title,
      receipt_text: rendered.text,
      receipt_html: rendered.html,
      created_at,
    });
  }

  const copies = Math.max(1, Math.min(5, printer.copies || 1));
  if (printer.type === 'qz') {
    return savePrintJob({
      id,
      role: 'delivery_statement',
      printer_id: printer.id,
      printer_name: printer.name,
      printer_type: 'qz',
      target: printer.target,
      paper_width: paperWidth,
      status: 'queued',
      invoice_no: null,
      title: rendered.title,
      receipt_text: rendered.text,
      receipt_html: rendered.html,
      created_at,
    });
  }

  try {
    if (printer.type === 'network') {
      const parsed = parseNetworkTarget(printer.target);
      if (!parsed) throw new Error('عنوان طابعة الشبكة غير صالح (استخدم IP:9100)');
      const buf = buildEscPosBuffer(rendered.text, {
        autoCut: printer.autoCut,
        openDrawer: false,
        feedLines: settings.feedLines,
      });
      for (let i = 0; i < copies; i++) {
        await sendTcpRaw(parsed.host, parsed.port, buf);
      }
    } else {
      for (let i = 0; i < copies; i++) {
        await sendToOsSpooler(printer.target, rendered.text);
      }
    }
    return savePrintJob({
      id,
      role: 'delivery_statement',
      printer_id: printer.id,
      printer_name: printer.name,
      printer_type: printer.type,
      target: printer.target,
      paper_width: paperWidth,
      status: 'sent',
      invoice_no: null,
      title: rendered.title,
      receipt_text: rendered.text,
      receipt_html: rendered.html,
      created_at,
    });
  } catch (err) {
    return savePrintJob({
      id,
      role: 'delivery_statement',
      printer_id: printer.id,
      printer_name: printer.name,
      printer_type: printer.type,
      target: printer.target,
      paper_width: paperWidth,
      status: 'failed',
      invoice_no: null,
      title: rendered.title,
      receipt_text: rendered.text,
      receipt_html: rendered.html,
      error: err instanceof Error ? err.message : 'فشل الإرسال للطابعة',
      created_at,
    });
  }
}

async function dispatchTextDocumentJob(params: {
  role: 'zreport' | 'customer_statement';
  title: string;
  text: string;
  html: string;
}): Promise<PrintJobRecord> {
  const settings = getPrintSettings();
  const printer = resolvePrinterForRole(settings, params.role);
  const paperWidth = printer?.paperWidth || '80mm';
  const id = `pj_${crypto.randomUUID()}`;
  const created_at = new Date().toISOString();

  if (!printer) {
    return savePrintJob({
      id,
      role: params.role,
      printer_id: null,
      printer_name: 'معاينة داخل النظام (لا توجد طابعة مربوطة)',
      printer_type: 'preview',
      target: 'preview',
      paper_width: paperWidth,
      status: 'preview_only',
      invoice_no: null,
      title: params.title,
      receipt_text: params.text,
      receipt_html: params.html,
      created_at,
    });
  }

  const copies = Math.max(1, Math.min(3, printer.copies || 1));
  if (printer.type === 'qz') {
    return savePrintJob({
      id,
      role: params.role,
      printer_id: printer.id,
      printer_name: printer.name,
      printer_type: 'qz',
      target: printer.target,
      paper_width: paperWidth,
      status: 'queued',
      invoice_no: null,
      title: params.title,
      receipt_text: params.text,
      receipt_html: params.html,
      created_at,
    });
  }

  try {
    if (printer.type === 'network') {
      const parsed = parseNetworkTarget(printer.target);
      if (!parsed) throw new Error('عنوان طابعة الشبكة غير صالح (استخدم IP:9100)');
      const buf = buildEscPosBuffer(params.text, {
        autoCut: printer.autoCut,
        openDrawer: false,
        feedLines: settings.feedLines,
      });
      for (let i = 0; i < copies; i++) {
        await sendTcpRaw(parsed.host, parsed.port, buf);
      }
    } else {
      for (let i = 0; i < copies; i++) {
        await sendToOsSpooler(printer.target, params.text);
      }
    }
    return savePrintJob({
      id,
      role: params.role,
      printer_id: printer.id,
      printer_name: printer.name,
      printer_type: printer.type,
      target: printer.target,
      paper_width: paperWidth,
      status: 'sent',
      invoice_no: null,
      title: params.title,
      receipt_text: params.text,
      receipt_html: params.html,
      created_at,
    });
  } catch (err) {
    return savePrintJob({
      id,
      role: params.role,
      printer_id: printer.id,
      printer_name: printer.name,
      printer_type: printer.type,
      target: printer.target,
      paper_width: paperWidth,
      status: 'failed',
      invoice_no: null,
      title: params.title,
      receipt_text: params.text,
      receipt_html: params.html,
      error: err instanceof Error ? err.message : 'فشل الإرسال للطابعة',
      created_at,
    });
  }
}

export async function dispatchZReportJob(report: {
  title: string;
  date: string;
  cashier: string;
  openedAt: string;
  closedAt: string;
  openingCash: number;
  salesTotal: number;
  expenditures: number;
  expectedCash: number;
  closingCash?: number | null;
  difference?: number | null;
  invoicesCount: number;
  cancelledCount: number;
  byPayment: { cash: number; deferred: number; partial: number };
  byType: { table: number; takeaway: number; delivery: number };
  categories: Array<{ name: string; qty: number; revenue: number; items: Array<{ name: string; qty: number; revenue: number }> }>;
  notes?: string;
}): Promise<PrintJobRecord> {
  const settings = getPrintSettings();
  const fmt = (n: number) =>
    settings.currencyDivide100
      ? (n / 100).toLocaleString('en-US', { minimumFractionDigits: n % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })
      : Math.round(n).toLocaleString('en-US');

  const lines: string[] = [
    settings.restaurantName || 'عالم الفواكه',
    'تقرير إغلاق الوردية — Z-Report',
    '--------------------------------',
    `التاريخ: ${report.date}`,
    `الكاشير: ${report.cashier}`,
    `فتح: ${report.openedAt || '—'} | إغلاق: ${report.closedAt || '—'}`,
    '--------------------------------',
    'حركة الصندوق:',
    `افتتاح الصندوق: ${fmt(report.openingCash)} ل.س`,
    `+ إجمالي المحصل: ${fmt(report.salesTotal)} ل.س`,
    `- الصادرات: ${fmt(report.expenditures)} ل.س`,
    `المتوقع بالدرج: ${fmt(report.expectedCash)} ل.س`,
  ];
  if (report.closingCash != null) {
    lines.push(`الموجود فعلياً: ${fmt(report.closingCash)} ل.س`);
  }
  if (report.difference != null) {
    const sign = report.difference > 0 ? '+' : '';
    lines.push(`الفرق: ${sign}${fmt(report.difference)} ل.س`);
  }
  lines.push(
    '--------------------------------',
    `عدد الفواتير: ${report.invoicesCount} (ملغاة: ${report.cancelledCount})`,
    `كاش: ${fmt(report.byPayment.cash)} ل.س`,
    `آجل / ذمة: ${fmt(report.byPayment.deferred)} ل.س`,
    `جزئي: ${fmt(report.byPayment.partial)} ل.س`,
    '--------------------------------',
    `طاولة: ${fmt(report.byType.table)} ل.س`,
    `سفري: ${fmt(report.byType.takeaway)} ل.س`,
    `توصيل: ${fmt(report.byType.delivery)} ل.س`
  );
  if (report.categories.length) {
    lines.push('--------------------------------', 'الأصناف المباعة حسب التصنيف:');
    for (const c of report.categories) {
      lines.push(`* ${c.name} (${fmt(c.qty)}): ${fmt(c.revenue)} ل.س`);
      for (const it of c.items.slice(0, 15)) {
        lines.push(`  - ${it.name} × ${it.qty}: ${fmt(it.revenue)}`);
      }
    }
  }
  if (report.notes) {
    lines.push('--------------------------------', `ملاحظات: ${report.notes}`);
  }
  lines.push('--------------------------------', 'توقيع الكاشير: __________', 'توقيع المدير: __________');

  const html = `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;width:72mm;padding:6px;font-size:11px;">
    <div style="text-align:center;font-weight:800;font-size:14px;">${escapeHtml(settings.restaurantName || 'عالم الفواكه')}</div>
    <div style="text-align:center;font-weight:700;margin-bottom:6px;">تقرير إغلاق الوردية — Z-Report</div>
    <div style="border-top:1px dashed #000;border-bottom:1px dashed #000;padding:4px 0;margin-bottom:6px;">
      <div>التاريخ: ${escapeHtml(report.date)}</div>
      <div>الكاشير: ${escapeHtml(report.cashier)}</div>
      <div>فتح: ${escapeHtml(report.openedAt || '—')} · إغلاق: ${escapeHtml(report.closedAt || '—')}</div>
    </div>
    <pre style="font-family:inherit;white-space:pre-wrap;margin:0;">${escapeHtml(lines.slice(6).join('\n'))}</pre>
  </div>`;

  return dispatchTextDocumentJob({ role: 'zreport', title: report.title, text: lines.join('\n'), html });
}

export async function dispatchCustomerStatementJob(
  customer: CustomerRecord,
  movements: Array<{ date: string; desc: string; debit: number; credit: number; balance: number }>,
  totals: { totalDebit: number; totalCredit: number; finalBalance: number }
): Promise<PrintJobRecord> {
  const settings = getPrintSettings();
  const fmt = (n: number) =>
    settings.currencyDivide100
      ? (n / 100).toLocaleString('en-US', { minimumFractionDigits: n % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })
      : Math.round(n).toLocaleString('en-US');

  const lines: string[] = [
    settings.restaurantName || 'عالم الفواكه',
    `كشف حساب عميل — ${customer.name}`,
    customer.phone ? `الهاتف: ${customer.phone}` : 'الهاتف: —',
    '--------------------------------',
  ];
  if (!movements.length) {
    lines.push('لا توجد حركات مسجلة');
  } else {
    for (const m of movements) {
      const val = m.debit > 0 ? `مدين +${fmt(m.debit)}` : `دائن -${fmt(m.credit)}`;
      lines.push(`${m.date} | ${m.desc}`, `  ${val} | الرصيد: ${fmt(m.balance)} ل.س`);
    }
  }
  lines.push(
    '--------------------------------',
    `إجمالي الذمم: ${fmt(totals.totalDebit)} ل.س`,
    `إجمالي الدفعات: ${fmt(totals.totalCredit)} ل.س`,
    `الرصيد الحالي: ${fmt(totals.finalBalance)} ل.س`
  );

  const html = `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;width:72mm;padding:6px;font-size:11px;">
    <div style="text-align:center;font-weight:800;font-size:14px;">${escapeHtml(settings.restaurantName || 'عالم الفواكه')}</div>
    <div style="text-align:center;font-weight:700;margin-bottom:6px;">كشف حساب عميل</div>
    <div style="border-top:1px dashed #000;border-bottom:1px dashed #000;padding:4px 0;margin-bottom:6px;">
      <div>العميل: <strong>${escapeHtml(customer.name)}</strong></div>
      <div>الهاتف: ${escapeHtml(customer.phone || '—')}</div>
    </div>
    <pre style="font-family:inherit;white-space:pre-wrap;margin:0;">${escapeHtml(lines.slice(4).join('\n'))}</pre>
  </div>`;

  return dispatchTextDocumentJob({
    role: 'customer_statement',
    title: `كشف حساب ${customer.name}`,
    text: lines.join('\n'),
    html,
  });
}

export async function dispatchGenericDocumentJob(doc: PrintableDocumentPayload): Promise<PrintJobRecord> {
  const settings = getPrintSettings();
  const role: PrintJobRecord['role'] = doc.role || 'document';
  const printer = resolvePrinterForRole(settings, role, doc.printerId);
  const paperWidth: '80mm' | '58mm' | 'A4' = doc.paperWidth || printer?.paperWidth || '80mm';
  const isWide = paperWidth === 'A4';
  const divider = paperWidth === '58mm' ? '------------------------' : isWide ? '======================================================' : '--------------------------------';
  const restName = settings.restaurantName || 'عالم الفواكه';
  const now = new Date();
  const stamp = `${now.toLocaleDateString('ar-EG-u-nu-latn')} ${now.toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' })}`;

  const lines: string[] = [restName, doc.title];
  if (doc.subtitle) lines.push(doc.subtitle);
  lines.push(`تاريخ الطباعة: ${stamp}`);
  if (doc.meta?.length) {
    lines.push(divider);
    for (const m of doc.meta) {
      lines.push(`${m.label}: ${m.value}`);
    }
  }

  for (const sec of doc.sections || []) {
    lines.push(divider);
    if (sec.heading) lines.push(`■ ${sec.heading}`);
    if (sec.columns?.length && sec.rows?.length) {
      lines.push(sec.columns.join(' | '));
      lines.push(divider);
      for (const r of sec.rows) {
        lines.push(r.join(' | '));
      }
    }
    if (sec.lines?.length) {
      for (const ln of sec.lines) lines.push(ln);
    }
  }

  if (doc.totals?.length) {
    lines.push(divider);
    for (const t of doc.totals) {
      lines.push(`${t.highlight ? '★ ' : ''}${t.label}: ${t.value}`);
    }
  }
  if (doc.footer) {
    lines.push(divider, doc.footer);
  }

  const html = `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;width:${paperWidth === '58mm' ? '54mm' : isWide ? '190mm' : '72mm'};margin:0 auto;padding:4px;font-size:${isWide ? '12px' : '11px'};color:#000;background:#fff;">
    <div style="text-align:center;font-weight:900;font-size:${isWide ? '18px' : '14px'};">${escapeHtml(restName)}</div>
    <div style="text-align:center;font-weight:800;font-size:${isWide ? '15px' : '13px'};margin-top:2px;">${escapeHtml(doc.title)}</div>
    ${doc.subtitle ? `<div style="text-align:center;font-size:11px;color:#333;">${escapeHtml(doc.subtitle)}</div>` : ''}
    <div style="text-align:center;font-size:10px;border-bottom:1px dashed #000;padding-bottom:4px;margin:4px 0;">${escapeHtml(stamp)}</div>
    <pre style="font-family:inherit;white-space:pre-wrap;margin:0;line-height:1.45;">${escapeHtml(lines.slice(doc.subtitle ? 4 : 3).join('\n'))}</pre>
  </div>`;

  const id = `pj_${crypto.randomUUID()}`;
  const created_at = now.toISOString();
  const fullText = lines.join('\n');

  if (!printer) {
    return savePrintJob({
      id,
      role,
      printer_id: null,
      printer_name: 'معاينة داخل النظام (لا توجد طابعة مربوطة)',
      printer_type: 'preview',
      target: 'preview',
      paper_width: paperWidth,
      status: 'preview_only',
      invoice_no: null,
      title: doc.title,
      receipt_text: fullText,
      receipt_html: html,
      created_at,
    });
  }

  const copies = Math.max(1, Math.min(3, doc.copies || printer.copies || 1));
  if (printer.type === 'qz') {
    return savePrintJob({
      id,
      role,
      printer_id: printer.id,
      printer_name: printer.name,
      printer_type: 'qz',
      target: printer.target,
      paper_width: paperWidth,
      status: 'queued',
      invoice_no: null,
      title: doc.title,
      receipt_text: fullText,
      receipt_html: html,
      created_at,
    });
  }

  try {
    await sendBatchedToPrinter(printer, fullText, copies, {
      openDrawer: false,
      feedLines: settings.feedLines,
    });
    return savePrintJob({
      id,
      role,
      printer_id: printer.id,
      printer_name: printer.name,
      printer_type: printer.type,
      target: printer.target,
      paper_width: paperWidth,
      status: 'sent',
      invoice_no: null,
      title: doc.title,
      receipt_text: fullText,
      receipt_html: html,
      created_at,
    });
  } catch (err) {
    return savePrintJob({
      id,
      role,
      printer_id: printer.id,
      printer_name: printer.name,
      printer_type: printer.type,
      target: printer.target,
      paper_width: paperWidth,
      status: 'failed',
      invoice_no: null,
      title: doc.title,
      receipt_text: fullText,
      receipt_html: html,
      error: err instanceof Error ? err.message : 'فشل الإرسال للطابعة',
      created_at,
    });
  }
}

export async function dispatchInvoicePrintPair(
  invoice: InvoiceRecord,
  includeKitchen: boolean
): Promise<PrintJobRecord[]> {
  const tasks: Array<Promise<PrintJobRecord>> = [dispatchPrintJob({ invoice, role: 'cashier' })];
  if (includeKitchen) {
    tasks.push(dispatchPrintJob({ invoice, role: 'kitchen' }));
  }
  const settled = await Promise.allSettled(tasks);
  return settled
    .filter((r): r is PromiseFulfilledResult<PrintJobRecord> => r.status === 'fulfilled')
    .map((r) => r.value);
}

export function signQzPayload(toSign: string, providedSecret: string): { signature?: string; error?: string; status: number } {
  const secret = process.env.QZ_SIGN_SECRET || '';
  const privateKey = process.env.QZ_PRIVATE_KEY || '';
  if (!secret || !privateKey) {
    return { status: 503, error: 'توقيع QZ Tray غير مفعّل على الخادم (يرجى ضبط QZ_SIGN_SECRET و QZ_PRIVATE_KEY)' };
  }
  const a = Buffer.from(providedSecret || '', 'utf8');
  const b = Buffer.from(secret, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { status: 401, error: 'رمز التحقق لتوقيع QZ غير صحيح' };
  }
  const signer = crypto.createSign('SHA512');
  signer.update(toSign);
  signer.end();
  return { status: 200, signature: signer.sign(privateKey, 'base64') };
}
