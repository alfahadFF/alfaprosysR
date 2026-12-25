import { useMemo, useState } from 'react';
import { ArrowDownUp, Boxes, Package, Printer, Search, X } from 'lucide-react';
import {
  type InventoryLogEntry,
  type InventoryMaterial,
  type PrintJobRecord,
  formatNum,
  isWarehouseMaterial,
} from '../shared/domain';
import { api } from '../lib/api';

interface InventoryViewProps {
  materials: InventoryMaterial[];
  logs: InventoryLogEntry[];
  onUpdated: (materials: InventoryMaterial[], logs: InventoryLogEntry[]) => void;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function InventoryView({ materials, logs, onUpdated, onOpenPrintPreview, onNotify }: InventoryViewProps) {
  const [scope, setScope] = useState<'restaurant' | 'warehouse' | 'logs'>('restaurant');
  const [query, setQuery] = useState('');
  const [moveTarget, setMoveTarget] = useState<InventoryMaterial | null>(null);
  const [moveType, setMoveType] = useState<'in' | 'out' | 'stocktake' | 'prep'>('in');
  const [moveQty, setMoveQty] = useState('');
  const [moveNote, setMoveNote] = useState('');

  const restaurantMats = useMemo(() => materials.filter((m) => !isWarehouseMaterial(m)), [materials]);
  const warehouseMats = useMemo(() => materials.filter((m) => isWarehouseMaterial(m)), [materials]);

  const activeList = useMemo(() => {
    const base = scope === 'warehouse' ? warehouseMats : restaurantMats;
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter((m) => `${m.name} ${m.category} ${m.unit}`.toLowerCase().includes(q));
  }, [scope, restaurantMats, warehouseMats, query]);

  const matNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of materials) map.set(m.id, m.name);
    return map;
  }, [materials]);

  async function submitMove() {
    if (!moveTarget) return;
    const q = Number(moveQty);
    if (!Number.isFinite(q) || q < 0) {
      onNotify('يرجى إدخال كمية صحيحة', 'err');
      return;
    }
    try {
      const res = await api.moveInventory({
        material_id: moveTarget.id,
        type: moveType,
        qty: q,
        note: moveNote.trim(),
      });
      onUpdated(res.materials, res.logs);
      setMoveTarget(null);
      setMoveQty('');
      setMoveNote('');
      onNotify('تم تحديث رصيد المادة بنجاح', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تحديث المخزون', 'err');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">المخزون والمستودع</h2>
          <p className="text-xs text-slate-500 mt-0.5">مخزون المطعم التشغيلي منفصل تماماً عن المستودع الرئيسي</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="بحث عن مادة..."
              className="h-10 pr-9 pl-3 bg-white border border-slate-200 rounded-xl text-xs w-60"
            />
          </div>
          <button
            type="button"
            onClick={async () => {
              try {
                const lowItems = activeList.filter((m) => m.min_qty > 0 && m.qty <= m.min_qty);
                const res = await api.printDocument({
                  role: 'reports',
                  title:
                    scope === 'logs'
                      ? 'سجل حركات المخزون'
                      : scope === 'warehouse'
                        ? 'جرد المستودع'
                        : 'جرد مخزون المطعم',
                  sections: [
                    scope === 'logs'
                      ? {
                          heading: 'الحركات المسجلة',
                          columns: ['التاريخ', 'المادة', 'النوع', 'الكمية'],
                          rows: logs.slice(0, 120).map((l) => [
                            l.date,
                            (l.material_id && matNameMap.get(l.material_id)) || '—',
                            l.type,
                            String(l.qty),
                          ]),
                        }
                      : {
                          heading: 'الأرصدة الحالية',
                          columns: ['المادة', 'التصنيف', 'الرصيد', 'الحد الأدنى'],
                          rows: activeList.map((m) => [
                            m.name,
                            m.category || '—',
                            `${formatNum(m.qty)} ${m.unit}`,
                            formatNum(m.min_qty),
                          ]),
                        },
                    ...(scope !== 'logs' && lowItems.length
                      ? [
                          {
                            heading: 'قائمة مواد بحاجة للطلب (تحت الحد الأدنى)',
                            lines: lowItems.map((m) => `• ${m.name}: متبقي ${m.qty} ${m.unit} (الحد ${m.min_qty})`),
                          },
                        ]
                      : []),
                  ],
                  totals: [
                    { label: 'عدد المواد', value: String(activeList.length) },
                    ...(scope !== 'logs' ? [{ label: 'تحت الحد الأدنى', value: String(lowItems.length), highlight: lowItems.length > 0 }] : []),
                  ],
                });
                onOpenPrintPreview(res.job);
                onNotify(res.job.status === 'sent' ? 'تم إرسال الجرد للطابعة' : 'تم تجهيز جرد المخزون', 'ok');
              } catch (err) {
                onNotify(err instanceof Error ? err.message : 'تعذّرت الطباعة', 'err');
              }
            }}
            className="h-10 px-4 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة الجرد</span>
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl w-fit">
        <button
          type="button"
          onClick={() => setScope('restaurant')}
          className={`px-4 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 ${
            scope === 'restaurant' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          <Package className="w-3.5 h-3.5" />
          <span>مخزون المطعم ({restaurantMats.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setScope('warehouse')}
          className={`px-4 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 ${
            scope === 'warehouse' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          <Boxes className="w-3.5 h-3.5" />
          <span>المستودع ({warehouseMats.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setScope('logs')}
          className={`px-4 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 ${
            scope === 'logs' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          <ArrowDownUp className="w-3.5 h-3.5" />
          <span>سجل الحركات</span>
        </button>
      </div>

      {scope === 'logs' ? (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-3 px-4 text-right font-bold">التاريخ</th>
                <th className="py-3 px-4 text-right font-bold">المادة</th>
                <th className="py-3 px-4 text-right font-bold">النوع</th>
                <th className="py-3 px-4 text-left font-bold">الكمية</th>
                <th className="py-3 px-4 text-right font-bold">ملاحظة</th>
              </tr>
            </thead>
            <tbody>
              {logs.slice(0, 80).map((log) => (
                <tr key={log.id} className="border-b border-slate-100">
                  <td className="py-2.5 px-4 font-mono text-slate-600">{log.date}</td>
                  <td className="py-2.5 px-4 font-bold text-slate-900">{matNameMap.get(log.material_id || '') || log.material_id}</td>
                  <td className="py-2.5 px-4">
                    {log.type === 'in' ? 'إدخال' : log.type === 'out' ? 'خصم/إخراج' : log.type === 'stocktake' ? 'جرد' : log.type === 'prep' ? 'تجهيز سيخ' : log.type}
                  </td>
                  <td className="py-2.5 px-4 text-left font-mono font-bold tabular-nums">{log.qty}</td>
                  <td className="py-2.5 px-4 text-slate-600">{log.note || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-3 px-4 text-right font-bold">المادة</th>
                <th className="py-3 px-4 text-right font-bold">التصنيف</th>
                <th className="py-3 px-4 text-right font-bold">الوحدة</th>
                <th className="py-3 px-4 text-left font-bold">الرصيد الحالي</th>
                <th className="py-3 px-4 text-right font-bold">الحالة</th>
                <th className="py-3 px-4 text-center font-bold">حركة</th>
              </tr>
            </thead>
            <tbody>
              {activeList.map((mat) => {
                const low = mat.min_qty > 0 && mat.qty <= mat.min_qty;
                return (
                  <tr key={mat.id} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className="py-3 px-4 font-bold text-slate-900">{mat.name}</td>
                    <td className="py-3 px-4 text-slate-600">{mat.category || '—'}</td>
                    <td className="py-3 px-4 text-slate-600">{mat.unit || '—'}</td>
                    <td className="py-3 px-4 text-left font-mono font-bold tabular-nums text-slate-900">
                      {Number.isInteger(mat.qty) ? formatNum(mat.qty) : mat.qty.toFixed(2)}
                    </td>
                    <td className="py-3 px-4">
                      {low ? (
                        <span className="text-red-700 font-bold">منخفض (الحد {mat.min_qty})</span>
                      ) : (
                        <span className="text-emerald-700 font-bold">متوفر</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <button
                        type="button"
                        onClick={() => {
                          setMoveTarget(mat);
                          setMoveType('in');
                          setMoveQty('');
                          setMoveNote('');
                        }}
                        className="px-3 py-1.5 bg-slate-100 hover:bg-sky-600 hover:text-white rounded-lg text-xs font-bold transition-colors"
                      >
                        تعديل / جرد
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {moveTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">{moveTarget.name}</h3>
              <button type="button" onClick={() => setMoveTarget(null)} className="p-1 text-slate-500">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              الرصيد الحالي: <span className="font-mono font-bold">{moveTarget.qty}</span> {moveTarget.unit}
            </p>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
              {(
                [
                  ['in', 'إدخال (+)'],
                  ['out', 'إخراج (-)'],
                  ['stocktake', 'جرد متبقي'],
                  ['prep', 'تجهيز سيخ'],
                ] as const
              ).map(([t, label]) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setMoveType(t)}
                  className={`h-9 rounded-lg text-xs font-bold ${
                    moveType === t ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <input
              type="number"
              min={0}
              step="0.01"
              value={moveQty}
              onChange={(e) => setMoveQty(e.target.value)}
              placeholder="الكمية"
              className="w-full h-11 px-3 border border-slate-300 rounded-xl font-mono text-base"
            />
            <input
              type="text"
              value={moveNote}
              onChange={(e) => setMoveNote(e.target.value)}
              placeholder="ملاحظة الحركة..."
              className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
            />
            <button
              type="button"
              onClick={submitMove}
              className="w-full h-11 bg-[#0284C7] hover:bg-[#0369A1] text-white rounded-xl font-bold text-sm"
            >
              حفظ الحركة
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
