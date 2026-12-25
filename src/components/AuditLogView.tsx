import { useMemo, useState } from 'react';
import { Printer, RefreshCw, Search, ScrollText } from 'lucide-react';
import { type AuditLogRecord, type PrintJobRecord } from '../shared/domain';
import { api } from '../lib/api';

interface AuditLogViewProps {
  logs: AuditLogRecord[];
  onRefresh: () => Promise<void> | void;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const ENTITY_LABELS: Record<string, string> = {
  invoice: 'الفواتير',
  menu: 'المنيو',
  item: 'الأصناف',
  category: 'التصنيفات',
  inventory: 'المخزون',
  warehouse: 'المستودع',
  expenditure: 'الصادرات',
  customer: 'العملاء',
  supplier: 'الموردون',
  employee: 'الموظفون',
  contract: 'العقود',
  delivery: 'التوصيل',
  shift: 'الوردية',
  settings: 'الإعدادات',
  auth: 'الحسابات',
};

function formatDateTime(raw: string): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString('ar-SY', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function summarizeDetails(details: Record<string, unknown> | undefined): string {
  if (!details || typeof details !== 'object') return '—';
  const entries = Object.entries(details).filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (entries.length === 0) return '—';
  return entries
    .slice(0, 4)
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' · ');
}

export function AuditLogView({ logs, onRefresh, onOpenPrintPreview, onNotify }: AuditLogViewProps) {
  const [entityFilter, setEntityFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const entities = useMemo(() => {
    const set = new Set<string>();
    for (const l of logs) {
      if (l.entity) set.add(l.entity);
    }
    return Array.from(set).sort();
  }, [logs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (entityFilter !== 'all' && l.entity !== entityFilter) return false;
      if (q) {
        const hay = `${l.actor} ${l.role} ${l.action} ${l.entity} ${l.entity_id} ${JSON.stringify(l.details || {})}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, entityFilter, search]);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">سجل التعديلات والعمليات</h2>
          <p className="text-xs text-slate-500 mt-0.5">آخر 300 حركة مسجّلة في النظام للمراقبة والتدقيق</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await api.printDocument({
                  role: 'reports',
                  title: 'سجل التعديلات والعمليات',
                  subtitle: `عرض ${Math.min(filtered.length, 100)} من أصل ${filtered.length} حركة`,
                  sections: [
                    {
                      heading: 'الحركات المسجلة',
                      columns: ['الوقت', 'المنفّذ', 'الإجراء', 'القسم'],
                      rows: filtered.slice(0, 100).map((l) => [
                        formatDateTime(l.created_at),
                        l.actor || '—',
                        l.action,
                        ENTITY_LABELS[l.entity] || l.entity || '—',
                      ]),
                    },
                  ],
                });
                onOpenPrintPreview(res.job);
                onNotify(res.job.status === 'sent' ? 'تم إرسال السجل للطابعة' : 'تم تجهيز سجل التعديلات', 'ok');
              } catch (err) {
                onNotify(err instanceof Error ? err.message : 'تعذّرت الطباعة', 'err');
              }
            }}
            className="h-10 px-4 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة السجل</span>
          </button>
          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefresh}
            className="h-10 px-4 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-2 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>تحديث السجل</span>
          </button>
        </div>
      </div>

      {/* Filters + Table */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setEntityFilter('all')}
            className={`h-8 px-3 rounded-lg text-xs font-bold ${
              entityFilter === 'all' ? 'bg-[#102A43] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            الكل ({logs.length})
          </button>
          {entities.map((ent) => {
            const count = logs.filter((l) => l.entity === ent).length;
            return (
              <button
                key={ent}
                type="button"
                onClick={() => setEntityFilter(ent)}
                className={`h-8 px-3 rounded-lg text-xs font-bold ${
                  entityFilter === ent ? 'bg-[#102A43] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {ENTITY_LABELS[ent] || ent} ({count})
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث في الإجراء أو المستخدم أو التفاصيل..."
              className="w-full h-9 pr-9 pl-3 border border-slate-300 rounded-xl text-xs"
            />
          </div>
          <span className="text-xs text-slate-500 font-bold tabular-nums flex items-center gap-1.5">
            <ScrollText className="w-4 h-4" />
            {filtered.length} سجل
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <th className="py-3 px-3 font-bold">الوقت</th>
                <th className="py-3 px-3 font-bold">القسم</th>
                <th className="py-3 px-3 font-bold">الإجراء</th>
                <th className="py-3 px-3 font-bold">التفاصيل</th>
                <th className="py-3 px-3 font-bold">بواسطة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-400">
                    لا توجد سجلات مطابقة
                  </td>
                </tr>
              ) : (
                filtered.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/80">
                    <td className="py-2.5 px-3 font-mono text-slate-500 whitespace-nowrap">
                      {formatDateTime(l.created_at)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-800 font-bold text-[11px]">
                        {ENTITY_LABELS[l.entity] || l.entity || 'عام'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-bold text-[#102A43] whitespace-nowrap">{l.action}</td>
                    <td className="py-2.5 px-3 text-slate-600 max-w-md truncate" title={summarizeDetails(l.details)}>
                      {summarizeDetails(l.details)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                      {l.actor || 'النظام'}
                      {l.role ? (
                        <span className="text-[11px] text-slate-400 mr-1">
                          ({l.role === 'manager' ? 'إدارة' : l.role === 'cashier' ? 'كاشير' : l.role})
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
