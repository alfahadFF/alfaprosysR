import {
  type InvoiceLine,
  type InvoiceRecord,
  type PrintSettings,
  formatNum,
  invoiceIsFree,
} from './domain';

export interface ReceiptFonts {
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
}

export interface ReceiptCols {
  name: number;
  qty: number;
  price: number;
  total: number;
  note: number;
}

export const DEFAULT_RECEIPT_FONTS: ReceiptFonts = {
  title: 20,
  sub: 14,
  address: 14,
  noLabel: 26,
  no: 26,
  date: 14,
  cust: 12.5,
  th: 9.5,
  td: 12,
  name: 11,
  note: 14,
  itemNote: 11,
  sum: 12.5,
  sumVal: 16.5,
  footerTitle: 14,
  thanks: 16,
};

export const DEFAULT_RECEIPT_COLS: ReceiptCols = {
  name: 26.5,
  qty: 13.5,
  price: 19,
  total: 19,
  note: 22,
};

export interface ReceiptModel {
  isKitchen: boolean;
  widthMm: number;
  minHeightMm: number;
  feedMm: number;
  fontFamily: string;
  fonts: ReceiptFonts;
  cols: ReceiptCols;
  restaurantName: string;
  subLine: string;
  addrLine: string;
  orderNo: string;
  modifiedMark: boolean;
  dateStr: string;
  time12h: string;
  isDelivery: boolean;
  custSingle: string;
  custLine1: string;
  custLine2: string;
  typeAr: string;
  tableLine: string;
  orderNotes: string;
  rows: Array<{
    nameLines: string[];
    isFree: boolean;
    hasOffer: boolean;
    qtyText: string;
    priceText: string;
    totalText: string;
    noteText: string;
  }>;
  subTotalText: string;
  discountText: string;
  svcTotal: number;
  svcTotalText: string;
  grandTotalText: string;
  drawCode: string;
  footerTitle: string;
  thankYou: string;
  showOrderNo: boolean;
  showDate: boolean;
  showOrderNotes: boolean;
  showName: boolean;
  showDrawCode: boolean;
}

/** Convert 24h time string (e.g. "20:32") or 12h string into "8:32 PM" matching thermal.js */
export function to12h(t?: string | null): string {
  const s = String(t || '').trim();
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return s;
  if (/\s*[AP]M\s*$/i.test(s)) {
    return `${(+m[1] % 12) || 12}:${m[2]} ${/PM/i.test(s) ? 'PM' : 'AM'}`;
  }
  let h = +m[1];
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m[2]} ${ap}`;
}

export function cleanReceiptItemName(n: unknown): string {
  return String(n ?? '').replace(/\s+/g, ' ').trim();
}

/** Split long item names across centered lines matching thermal.js nameLines() */
export function splitReceiptNameLines(
  line: InvoiceLine,
  catalogLookup?: Map<string, { base_name?: string; variant?: string; variant_clean?: string; family?: string; option_name?: string; category_name?: string }>
): string[] {
  const full = cleanReceiptItemName(line.name);
  const item = catalogLookup?.get(String(line.item_id || line.id || ''));
  const variant = item ? String(item.variant_clean || item.variant || '').trim() : '';
  const base = item ? String(item.base_name || '').trim() : '';
  const norm = (v: string) => String(v || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase();

  const ayranText = [full, base, variant, item?.family || line.family, item?.option_name, item?.category_name || line.category_name]
    .filter(Boolean)
    .join(' ');
  if (/عيران/.test(ayranText) && (/(المشروبات الباردة|مشروبات باردة)/.test(ayranText) || /عيران\s+عيران/.test(full))) {
    return ['عيران'];
  }
  if (base && variant && norm(base) === norm(variant) && norm(full) === norm(`${base} ${variant}`)) {
    return [base];
  }
  if (!item || !variant || full.length <= 12 || !full.endsWith(variant)) {
    return [full];
  }
  const head = full.slice(0, -variant.length).replace(/[-–—]\s*$/, '').trim();
  const fam = String(item.family || line.family || '').trim();
  if (fam && head !== fam && head.endsWith(fam)) {
    const type = head.slice(0, -fam.length).trim();
    return type ? [type, fam, variant] : [fam, variant];
  }
  return head ? [head, variant] : [variant];
}

export function hasDeliveryService(inv: InvoiceRecord): boolean {
  if (Number(inv.service_delivery) > 0) return true;
  return (inv.items || []).some((x) => x && x.is_service && /توصيل/.test(String(x.name || '')));
}

export function buildReceiptModel(
  inv: InvoiceRecord,
  role: 'cashier' | 'kitchen' | 'reports' | 'test',
  settings: PrintSettings,
  paperWidth: '80mm' | '58mm' | 'A4',
  opts?: {
    modifiedMark?: boolean;
    catalogLookup?: Map<string, { base_name?: string; variant?: string; variant_clean?: string; family?: string; option_name?: string; category_name?: string }>;
  }
): ReceiptModel {
  const isKitchen = role === 'kitchen';
  const div = Boolean(settings.currencyDivide100);
  const widthMm =
    paperWidth === '58mm'
      ? 54
      : paperWidth === 'A4'
        ? 190
        : Number(settings.widthMm) || 72;
  const minHeightMm = !isKitchen && paperWidth !== 'A4' ? (settings.minHeightMm ?? 150) : 0;
  const feedMm = Number(settings.feedLines) > 0 ? Number(settings.feedLines) : 3;

  const fonts: ReceiptFonts = { ...DEFAULT_RECEIPT_FONTS, ...(settings.fonts || {}) };
  const cols: ReceiptCols = { ...DEFAULT_RECEIPT_COLS, ...(settings.cols || {}) };

  const orderNo = String(inv.print_no != null ? Number(inv.print_no) : inv.no != null ? Number(inv.no) : inv.id || '');
  const items = inv.items || [];
  const sub = items.reduce((s, x) => s + (x.is_free ? 0 : (Number(x.price) || 0) * (Number(x.qty) || 0)), 0);
  const disc = (Number(inv.discount) || 0) + (Number(inv.courtesy_discount) || 0);
  const isFree = invoiceIsFree(inv);
  const total = isFree ? 0 : Number(inv.total != null ? inv.total : Math.max(0, sub - disc));

  // Header sub line: address + phone WITHOUT "هاتف:" prefix (exact thermal.js rule)
  const defaultSubLine = [settings.addressLine, settings.phone].filter(Boolean).join(' ').trim();
  const subLine = (settings.descriptionLine || defaultSubLine).trim();
  const addrLine = settings.descriptionLine ? (settings.addressLine || '').trim() : '';

  const isDelivery = inv.type === 'delivery';
  const showCust = Boolean(settings.showCustomer);
  const custSingle = showCust
    ? ([inv.customer_name, inv.customer_phone, inv.customer_address].filter(Boolean).join(' ') + (isDelivery ? ' خارجي' : '')).trim()
    : '';
  const custLine1 = showCust ? [inv.customer_name, inv.customer_phone].filter(Boolean).join(' ').trim() : '';
  const custLine2 = showCust ? ([inv.customer_address].filter(Boolean).join(' ') + (isDelivery ? ' خارجي' : '')).trim() : '';

  const TYPE_AR: Record<string, string> = {
    dinein: 'طاولة',
    table: 'طاولة',
    takeaway: 'خارجي',
    delivery: 'خارجي',
    online: 'أونلاين',
    contract: 'عقد',
  };
  const typeAr = inv.is_online
    ? 'أونلاين'
    : inv.type === 'dinein'
      ? ''
      : hasDeliveryService(inv)
        ? 'توصيل'
        : TYPE_AR[inv.type] || '';

  const tableLine = inv.type === 'dinein' && inv.table_no ? `طاولة — ${inv.table_no}` : '';

  // Service rows (only non-kitchen when not already inside items)
  const svcT = Number(inv.service_table) || 0;
  const svcD = Number(inv.service_delivery) || 0;
  const svcH = Number(inv.service_hall) || 0;
  const svcTotal = svcT + svcD + svcH;

  const rows: ReceiptModel['rows'] = [];
  for (const it of items) {
    if (isKitchen && it.is_service) continue;
    const qtyVal = Number(it.qty) || 0;
    const qtyText = it.weight_grams
      ? `${it.weight_grams}غ`
      : qtyVal % 1 === 0
        ? formatNum(qtyVal, false)
        : qtyVal.toFixed(2);
    const unitPrice = Number(it.price) || 0;
    const lineTotal = it.is_free ? 0 : Math.round(unitPrice * (qtyVal || 1));
    rows.push({
      nameLines: splitReceiptNameLines(it, opts?.catalogLookup),
      isFree: Boolean(it.is_free),
      hasOffer: Boolean(it.offer_disc),
      qtyText,
      priceText: formatNum(unitPrice, div),
      totalText: formatNum(lineTotal, div),
      noteText: String(it.note || '').trim(),
    });
  }

  if (!isKitchen && !items.some((x) => x.is_service)) {
    const pushSvc = (label: string, amt: number) => {
      rows.push({
        nameLines: [label],
        isFree: false,
        hasOffer: false,
        qtyText: '1',
        priceText: formatNum(amt, div),
        totalText: formatNum(amt, div),
        noteText: '',
      });
    };
    if (svcT > 0) pushSvc('خدمة طاولة', svcT);
    if (svcD > 0) pushSvc('خدمة توصيل', svcD);
    if (svcH > 0) pushSvc('خدمة صالة', svcH);
  }

  return {
    isKitchen,
    widthMm,
    minHeightMm,
    feedMm,
    fontFamily: 'Tahoma, Arial, sans-serif',
    fonts,
    cols,
    restaurantName: settings.restaurantName || 'عالم الفواكه',
    subLine,
    addrLine,
    orderNo,
    modifiedMark: Boolean(opts?.modifiedMark || (inv.status === 'modified' && role === 'cashier')),
    dateStr: inv.date || '',
    time12h: to12h(inv.time),
    isDelivery,
    custSingle,
    custLine1,
    custLine2,
    typeAr,
    tableLine,
    orderNotes: String(inv.notes || '').trim(),
    rows,
    subTotalText: formatNum(sub, div),
    discountText: formatNum(disc, div),
    svcTotal,
    svcTotalText: formatNum(svcTotal, div),
    grandTotalText: formatNum(total, div),
    drawCode: String(inv.draw_code || '').trim(),
    footerTitle: String(settings.footerTitle || '').trim(),
    thankYou: String(settings.thankYou || 'شكرا لزيارتكم').trim(),
    showOrderNo: settings.showOrderNo !== false,
    showDate: settings.showDate !== false,
    showOrderNotes: settings.showNotes !== false,
    showName: true,
    showDrawCode: false,
  };
}
