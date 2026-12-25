import { useEffect, useState } from 'react';
import {
  Check,
  CloudUpload,
  Copy,
  Database,
  Download,
  Edit3,
  Eye,
  FileLock2,
  Flame,
  Globe,
  HardDrive,
  KeyRound,
  Lock,
  MonitorSmartphone,
  Network,
  Package,
  Play,
  Plus,
  Printer,
  RefreshCw,
  Save,
  ShieldCheck,
  Square,
  Trash2,
  Unlock,
  Wifi,
  X,
} from 'lucide-react';
import type { PrintJobRecord, PrintSettings, PrinterConfig } from '../shared/domain';
import { api } from '../lib/api';
import { requestPersistentStorage } from '../lib/safeStorage';
import { PWAInstallButton } from './PWAInstallButton';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 ك.ب';
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} م.ب`;
}

interface SettingsPrintViewProps {
  settings: PrintSettings;
  onSettingsSaved: (next: PrintSettings) => void;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function SettingsPrintView({ settings, onSettingsSaved, onOpenPrintPreview, onNotify }: SettingsPrintViewProps) {
  const [draft, setDraft] = useState<PrintSettings>(settings);
  const [discovered, setDiscovered] = useState<Array<{ name: string; systemDefault: boolean; status: string }>>([]);
  const [discoverNote, setDiscoverNote] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [jobs, setJobs] = useState<PrintJobRecord[]>([]);
  const [saving, setSaving] = useState(false);

  // Add printer form
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<'network' | 'os' | 'qz'>('network');
  const [newTarget, setNewTarget] = useState('');
  const [newPaper, setNewPaper] = useState<'80mm' | '58mm' | 'A4'>('80mm');
  const [newCopies, setNewCopies] = useState(1);
  const [newAutoCut, setNewAutoCut] = useState(true);
  const [newDrawer, setNewDrawer] = useState(false);

  // PIN change form
  const [pinRole, setPinRole] = useState<'cashier' | 'manager'>('cashier');
  const [newPin, setNewPin] = useState('');

  // Inline printer edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<PrinterConfig | null>(null);

  // Backups & local storage state
  const [backups, setBackups] = useState<Array<{ name: string; sizeBytes: number; createdAt: string; reason: string }>>([]);
  const [storageStats, setStorageStats] = useState<{
    dbSizeBytes: number;
    walSizeBytes: number;
    journalMode: string;
    synchronous: string;
    backupCount: number;
    lastBackupAt: string | null;
    tableCounts: Record<string, number>;
  } | null>(null);
  const [backupLoading, setBackupLoading] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [browserPersist, setBrowserPersist] = useState<{ supported: boolean; persisted: boolean } | null>(null);

  // LAN numbering, hybrid manual sync, online orders, & file protection state
  const [sysInfo, setSysInfo] = useState<{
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
  } | null>(null);
  const [syncStatus, setSyncStatus] = useState<{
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
  } | null>(null);
  const [integrity, setIntegrity] = useState<{
    hasBaseline: boolean;
    baselineCreatedAt: string | null;
    totalFiles: number;
    intact: boolean;
    modified: string[];
    missing: string[];
    added: string[];
  } | null>(null);
  const [pushingCloud, setPushingCloud] = useState(false);
  const [fetchingOnline, setFetchingOnline] = useState(false);
  const [checkingIntegrity, setCheckingIntegrity] = useState(false);
  const [lockingBaseline, setLockingBaseline] = useState(false);
  const [downloadingBundle, setDownloadingBundle] = useState<'clean' | 'data' | null>(null);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    loadJobs();
    loadBackups();
    loadSystemPanels();
    void requestPersistentStorage().then((res) => setBrowserPersist({ supported: res.supported, persisted: res.persisted }));
  }, []);

  async function loadSystemPanels() {
    const [infoRes, syncRes, intRes] = await Promise.allSettled([
      api.getSystemInfo(),
      api.getSyncStatus(),
      api.checkIntegrity(),
    ]);
    if (infoRes.status === 'fulfilled') setSysInfo(infoRes.value);
    if (syncRes.status === 'fulfilled') setSyncStatus(syncRes.value);
    if (intRes.status === 'fulfilled') setIntegrity(intRes.value);
  }

  async function handleCopyUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      onNotify(`تم نسخ الرابط: ${url}`, 'ok');
    } catch {
      onNotify('تعذّر النسخ التلقائي — يمكنك تحديد الرابط ونسخه يدوياً', 'err');
    }
  }

  async function handleManualCloudPush() {
    setPushingCloud(true);
    try {
      const res = await api.pushCloudSync();
      setSyncStatus((prev) => (prev ? { ...prev, outbox: res.outbox, meta: res.meta } : prev));
      if (res.pushed === 0 && res.failed === 0) {
        onNotify('لا توجد تغييرات معلّقة للرفع حالياً', 'ok');
      } else {
        onNotify(
          `تم رفع ${res.pushed} عملية يدوياً للسحابة${res.failed > 0 ? ` (${res.failed} فشلت)` : ''}`,
          res.failed > 0 ? 'err' : 'ok'
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر الرفع اليدوي للسحابة', 'err');
    } finally {
      setPushingCloud(false);
    }
  }

  async function handleFetchOnlineOrders() {
    setFetchingOnline(true);
    try {
      const res = await api.fetchOnlineOrders();
      setSyncStatus((prev) => (prev ? { ...prev, meta: res.meta } : prev));
      onNotify(
        res.imported > 0
          ? `تم جلب ${res.imported} طلب أونلاين جديد (تم تخطي ${res.skipped} مكرّر)`
          : `لا توجد طلبات أونلاين جديدة حالياً (إجمالي الوارد: ${res.totalReceived})`,
        'ok'
      );
      await loadSystemPanels();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر جلب طلبات الأونلاين', 'err');
    } finally {
      setFetchingOnline(false);
    }
  }

  async function handleCheckIntegrity() {
    setCheckingIntegrity(true);
    try {
      const res = await api.checkIntegrity();
      setIntegrity(res);
      if (!res.hasBaseline) {
        onNotify('لم يتم اعتماد بصمة الحماية بعد — اضغط "اعتماد بصمة الحماية الآن"', 'ok');
      } else if (res.intact) {
        onNotify(`جميع ملفات النظام الأساسية سليمة (${res.totalFiles} ملفاً)`, 'ok');
      } else {
        onNotify(`تنبيه: تم رصد تعديل (${res.modified.length}) أو حذف (${res.missing.length}) ملفات`, 'err');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر فحص سلامة الملفات', 'err');
    } finally {
      setCheckingIntegrity(false);
    }
  }

  async function handleSaveBaseline() {
    setLockingBaseline(true);
    try {
      const res = await api.saveIntegrityBaseline();
      setIntegrity(res);
      onNotify(`تم حفظ بصمة الحماية لـ ${res.totalFiles} ملفاً أساسياً`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حفظ بصمة الحماية', 'err');
    } finally {
      setLockingBaseline(false);
    }
  }

  async function handleDownloadScript(
    kind:
      | 'desktop-shortcut'
      | 'lock-files'
      | 'unlock-files'
      | 'usb-installer'
      | 'start-launcher'
      | 'stop-launcher'
      | 'update-script'
      | 'firewall-rule',
    filename: string
  ) {
    try {
      const urlParam =
        kind === 'desktop-shortcut' && sysInfo?.lanUrls?.[0]
          ? `?url=${encodeURIComponent(sysInfo.lanUrls[0])}`
          : '';
      await api.downloadBlob(`/api/system/script/${kind}${urlParam}`, filename);
      onNotify(`تم تحميل الأداة: ${filename}`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تحميل الأداة', 'err');
    }
  }

  async function handleDownloadInstallerBundle(includeData: boolean) {
    setDownloadingBundle(includeData ? 'data' : 'clean');
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      const filename = includeData
        ? `alfaprosys-installer-with-data-${stamp}.zip`
        : `alfaprosys-installer-${stamp}.zip`;
      await api.downloadBlob(`/api/system/installer-bundle${includeData ? '?includeData=1' : ''}`, filename);
      onNotify(
        includeData
          ? 'تم تحميل حزمة التثبيت الكاملة شاملة نسخة آمنة من قاعدة البيانات'
          : 'تم تحميل حزمة التثبيت النظيفة (جاهزة للفلاشة أو التثبيت المباشر)',
        'ok'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تجهيز حزمة التثبيت', 'err');
    } finally {
      setDownloadingBundle(null);
    }
  }

  async function loadJobs() {
    try {
      const res = await api.listPrintJobs();
      setJobs(res.jobs);
    } catch {
      // ignore
    }
  }

  async function loadBackups() {
    setBackupLoading(true);
    try {
      const res = await api.listBackups();
      setBackups(res.backups);
      setStorageStats(res.stats);
    } catch {
      // ignore if non-manager
    } finally {
      setBackupLoading(false);
    }
  }

  async function handleCreateBackup() {
    setCreatingBackup(true);
    try {
      const res = await api.createBackup();
      setBackups(res.backups);
      setStorageStats(res.stats);
      onNotify(`تم إنشاء نسخة احتياطية فورية (${res.backup.name})`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر إنشاء النسخة الاحتياطية', 'err');
    } finally {
      setCreatingBackup(false);
    }
  }

  async function handleDownloadBackup(name: string) {
    try {
      await api.downloadBlob(`/api/backups/${encodeURIComponent(name)}/download`, name);
      onNotify('جارٍ تحميل النسخة الاحتياطية...', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تحميل الملف', 'err');
    }
  }

  async function handleExportJson() {
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      await api.downloadBlob('/api/storage/export-json', `alfaprosys-backup-${stamp}.json`);
      onNotify('تم تصدير جميع البيانات بصيغة JSON بنجاح', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تصدير البيانات', 'err');
    }
  }

  function startEditPrinter(p: PrinterConfig) {
    setEditingId(p.id);
    setEditDraft({ ...p });
  }

  function saveEditPrinter() {
    if (!editDraft) return;
    if (!editDraft.name.trim() || !editDraft.target.trim()) {
      onNotify('اسم الطابعة وعنوانها مطلوبان', 'err');
      return;
    }
    setDraft((prev) => ({
      ...prev,
      printers: prev.printers.map((p) => (p.id === editDraft.id ? { ...editDraft, name: editDraft.name.trim(), target: editDraft.target.trim() } : p)),
    }));
    setEditingId(null);
    setEditDraft(null);
    onNotify('تم تحديث بيانات الطابعة — اضغط "حفظ جميع الإعدادات" لتثبيتها', 'ok');
  }

  async function runDiscovery() {
    setDiscovering(true);
    setDiscoverNote('');
    try {
      const res = await api.discoverPrinters(true);
      setDiscovered(res.printers);
      if (res.note) setDiscoverNote(res.note);
      else if (res.printers.length === 0) {
        setDiscoverNote('لم تُكتشف طابعات مثبّتة على نظام التشغيل حالياً. يمكنك تعديل أو إضافة أي طابعة شبكة (IP:9100).');
      }
    } catch (err) {
      setDiscoverNote(err instanceof Error ? err.message : 'تعذّر فحص الطابعات');
    } finally {
      setDiscovering(false);
    }
  }

  function addPrinter(preset?: { name: string; type: 'os' | 'network' | 'qz'; target: string }) {
    const name = (preset?.name || newName).trim();
    const target = (preset?.target || newTarget).trim();
    const type = preset?.type || newType;
    if (!name || !target) {
      onNotify('يرجى إدخال اسم الطابعة وعنوانها (اسم النظام أو IP:9100)', 'err');
      return;
    }
    const printer: PrinterConfig = {
      id: `prt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      type,
      target,
      paperWidth: newPaper,
      copies: Math.max(1, Math.min(5, newCopies)),
      autoCut: newAutoCut,
      openDrawer: newDrawer,
      enabled: true,
    };
    setDraft((prev) => ({
      ...prev,
      printers: [...prev.printers, printer],
      roles: {
        cashier: prev.roles.cashier || printer.id,
        kitchen: prev.roles.kitchen || printer.id,
        reports: prev.roles.reports || printer.id,
      },
    }));
    setNewName('');
    setNewTarget('');
    onNotify(`تمت إضافة الطابعة (${name}) — اضغط حفظ الإعدادات لتثبيتها`, 'ok');
  }

  function removePrinter(id: string) {
    setDraft((prev) => ({
      ...prev,
      printers: prev.printers.filter((p) => p.id !== id),
      roles: {
        cashier: prev.roles.cashier === id ? null : prev.roles.cashier,
        kitchen: prev.roles.kitchen === id ? null : prev.roles.kitchen,
        reports: prev.roles.reports === id ? null : prev.roles.reports,
      },
    }));
  }

  async function saveAll() {
    setSaving(true);
    try {
      const res = await api.savePrintSettings(draft);
      onSettingsSaved(res.settings);
      onNotify('تم حفظ إعدادات الطباعة والنظام بنجاح', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حفظ الإعدادات', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function runTestPrint(printerId: string | null) {
    try {
      const res = await api.printTest(printerId);
      setJobs((prev) => [res.job, ...prev]);
      onOpenPrintPreview(res.job);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل اختبار الطباعة', 'err');
    }
  }

  async function handlePinUpdate() {
    if (!/^\d{4,8}$/.test(newPin)) {
      onNotify('الرمز يجب أن يتكون من 4 إلى 8 أرقام', 'err');
      return;
    }
    try {
      await api.changePin(pinRole, newPin);
      setNewPin('');
      onNotify('تم تحديث رمز الدخول بنجاح', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تحديث الرمز', 'err');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">إعدادات النظام والطباعة الصامتة الشاملة</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            بدون حوار المتصفح وبدون أسماء طابعات ثابتة — يدعم أي طابعة نظام (USB/مشتركة) أو أي طابعة شبكة (TCP 9100)
          </p>
        </div>
        <button
          type="button"
          onClick={saveAll}
          disabled={saving}
          className="h-11 px-6 bg-[#0284C7] hover:bg-[#0369A1] text-white rounded-xl font-bold text-sm flex items-center gap-2 disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          <span>{saving ? 'جارٍ الحفظ...' : 'حفظ جميع الإعدادات'}</span>
        </button>
      </div>

      {/* Auto-discover OS printers */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">1. اكتشاف الطابعات المتاحة تلقائياً</h3>
            <p className="text-xs text-slate-500">يفحص النظام الطابعات المثبّتة على Windows (Get-Printer) أو Linux/macOS (lpstat)</p>
          </div>
          <button
            type="button"
            onClick={runDiscovery}
            disabled={discovering}
            className="h-10 px-4 bg-[#102A43] hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <RefreshCw className={`w-4 h-4 ${discovering ? 'animate-spin' : ''}`} />
            <span>{discovering ? 'جارٍ الفحص...' : 'فحص الطابعات المتصلة'}</span>
          </button>
        </div>

        {discoverNote && (
          <div className="bg-slate-50 border border-slate-200 text-slate-700 text-xs rounded-xl px-4 py-3">
            {discoverNote}
          </div>
        )}

        {discovered.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {discovered.map((p) => (
              <div key={p.name} className="border border-slate-200 rounded-xl p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-xs text-slate-900 truncate">{p.name}</div>
                  <div className="text-[11px] text-slate-500 truncate">{p.status}{p.systemDefault ? ' · افتراضية' : ''}</div>
                </div>
                <button
                  type="button"
                  onClick={() => addPrinter({ name: p.name, type: 'os', target: p.name })}
                  className="px-3 py-1.5 bg-sky-600 text-white rounded-lg text-xs font-bold shrink-0"
                >
                  إضافة
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Manual add (Network IP:9100 / OS / QZ) */}
        <div className="pt-4 border-t border-slate-100 grid grid-cols-1 md:grid-cols-6 gap-2.5 items-end">
          <div className="md:col-span-2">
            <label className="block text-xs font-bold text-slate-600 mb-1">اسم وصفي للطابعة</label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="مثال: طابعة الكاشير / المطبخ"
              className="w-full h-10 px-3 border border-slate-300 rounded-lg text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">نوع الاتصال</label>
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as 'network' | 'os' | 'qz')}
              className="w-full h-10 px-2.5 border border-slate-300 rounded-lg text-xs"
            >
              <option value="network">شبكة (IP:9100)</option>
              <option value="os">طابعة نظام (USB/مشتركة)</option>
              <option value="qz">QZ Tray (ديناميكي)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">العنوان / الاسم</label>
            <input
              type="text"
              value={newTarget}
              onChange={(e) => setNewTarget(e.target.value)}
              placeholder={newType === 'network' ? '192.168.1.50:9100' : 'اسم الطابعة في النظام'}
              className="w-full h-10 px-3 border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">المقاس</label>
            <select
              value={newPaper}
              onChange={(e) => setNewPaper(e.target.value as '80mm' | '58mm' | 'A4')}
              className="w-full h-10 px-2.5 border border-slate-300 rounded-lg text-xs"
            >
              <option value="80mm">80mm حراري</option>
              <option value="58mm">58mm حراري</option>
              <option value="A4">A4 تقارير</option>
            </select>
          </div>
          <button
            type="button"
            onClick={() => addPrinter()}
            className="h-10 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة طابعة</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
          <label className="flex items-center gap-1.5">
            <span>النسخ:</span>
            <input
              type="number"
              min={1}
              max={5}
              value={newCopies}
              onChange={(e) => setNewCopies(Number(e.target.value) || 1)}
              className="w-14 h-8 px-2 border border-slate-300 rounded font-mono text-center"
            />
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={newAutoCut} onChange={(e) => setNewAutoCut(e.target.checked)} />
            <span>قص تلقائي للورق (ESC/POS)</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={newDrawer} onChange={(e) => setNewDrawer(e.target.checked)} />
            <span>فتح درج الكاشير بعد الطباعة</span>
          </label>
        </div>
      </section>

      {/* Registered Printers & Role Assignments */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
          <h3 className="text-base font-bold text-slate-900">2. الطابعات المضافة</h3>
          {draft.printers.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-300">
              لا توجد طابعات مربوطة بعد. يعمل النظام حالياً بوضع المعاينة الفورية داخل السجل بدون حوار المتصفح.
            </div>
          ) : (
            <div className="space-y-2.5">
              {draft.printers.map((p) =>
                editingId === p.id && editDraft ? (
                  <div key={p.id} className="border-2 border-sky-400 bg-sky-50/40 rounded-xl p-3 space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-0.5">الاسم الوصفي</label>
                        <input
                          type="text"
                          value={editDraft.name}
                          onChange={(e) => setEditDraft({ ...editDraft, name: e.target.value })}
                          className="w-full h-9 px-2.5 border border-slate-300 bg-white rounded-lg text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-0.5">نوع الاتصال</label>
                        <select
                          value={editDraft.type}
                          onChange={(e) => setEditDraft({ ...editDraft, type: e.target.value as 'os' | 'network' | 'qz' })}
                          className="w-full h-9 px-2 border border-slate-300 bg-white rounded-lg text-xs"
                        >
                          <option value="os">طابعة نظام (USB / مشتركة)</option>
                          <option value="network">شبكة (IP:9100)</option>
                          <option value="qz">QZ Tray</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-0.5">اسم الطابعة / العنوان (IP:9100)</label>
                        <input
                          type="text"
                          value={editDraft.target}
                          onChange={(e) => setEditDraft({ ...editDraft, target: e.target.value })}
                          className="w-full h-9 px-2.5 border border-slate-300 bg-white rounded-lg text-xs font-mono"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-0.5">المقاس</label>
                          <select
                            value={editDraft.paperWidth}
                            onChange={(e) => setEditDraft({ ...editDraft, paperWidth: e.target.value as '80mm' | '58mm' | 'A4' })}
                            className="w-full h-9 px-2 border border-slate-300 bg-white rounded-lg text-xs"
                          >
                            <option value="80mm">80mm</option>
                            <option value="58mm">58mm</option>
                            <option value="A4">A4</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-0.5">النسخ</label>
                          <input
                            type="number"
                            min={1}
                            max={5}
                            value={editDraft.copies}
                            onChange={(e) => setEditDraft({ ...editDraft, copies: Math.max(1, Math.min(5, Number(e.target.value) || 1)) })}
                            className="w-full h-9 px-2 border border-slate-300 bg-white rounded-lg text-xs text-center font-mono"
                          />
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editDraft.autoCut}
                            onChange={(e) => setEditDraft({ ...editDraft, autoCut: e.target.checked })}
                          />
                          <span>قص تلقائي</span>
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editDraft.openDrawer}
                            onChange={(e) => setEditDraft({ ...editDraft, openDrawer: e.target.checked })}
                          />
                          <span>فتح الدرج</span>
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editDraft.enabled}
                            onChange={(e) => setEditDraft({ ...editDraft, enabled: e.target.checked })}
                          />
                          <span>مفعّلة</span>
                        </label>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={saveEditPrinter}
                          className="h-8 px-3 bg-sky-600 hover:bg-sky-700 text-white rounded-lg font-bold flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>تطبيق</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(null);
                            setEditDraft(null);
                          }}
                          className="h-8 px-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg font-bold flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>إلغاء</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div key={p.id} className="border border-slate-200 rounded-xl p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
                        <Wifi className={`w-4 h-4 shrink-0 ${p.enabled ? 'text-sky-600' : 'text-slate-400'}`} />
                        <span className="truncate">{p.name}</span>
                        {!p.enabled && <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">معطّلة</span>}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 mt-0.5 truncate">
                        {p.type === 'network' ? 'شبكة' : p.type === 'os' ? 'نظام' : 'QZ'} · {p.target} · {p.paperWidth} · {p.copies} نسخة
                      </div>
                      {p.notes && <div className="text-[10px] text-slate-400 mt-0.5 truncate">{p.notes}</div>}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditPrinter(p)}
                        title="تعديل الطابعة"
                        className="p-1.5 bg-slate-100 hover:bg-amber-50 text-amber-700 rounded-lg"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => runTestPrint(p.id)}
                        className="px-2.5 py-1.5 bg-slate-100 hover:bg-sky-50 text-sky-800 rounded-lg text-xs font-bold flex items-center gap-1"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>اختبار</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => removePrinter(p.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => runTestPrint(null)}
            className="w-full h-10 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold flex items-center justify-center gap-2"
          >
            <Printer className="w-4 h-4" />
            <span>إصدار صفحة اختبار ومعاينة</span>
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
          <h3 className="text-base font-bold text-slate-900">3. توزيع الطابعات حسب الدور</h3>
          {(
            [
              ['cashier', 'طابعة الكاشير (فواتير الزبائن)'],
              ['kitchen', 'طابعة المطبخ (تذاكر التحضير)'],
              ['reports', 'طابعة التقارير والـ A4'],
            ] as const
          ).map(([roleKey, label]) => (
            <div key={roleKey}>
              <label className="block text-xs font-bold text-slate-600 mb-1">{label}</label>
              <select
                value={draft.roles[roleKey] || ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    roles: { ...prev.roles, [roleKey]: e.target.value || null },
                  }))
                }
                className="w-full h-10 px-3 border border-slate-300 rounded-lg text-xs"
              >
                <option value="">معاينة داخل النظام فقط</option>
                {draft.printers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.paperWidth})
                  </option>
                ))}
              </select>
            </div>
          ))}

          <div className="space-y-2 pt-2 border-t border-slate-100 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.autoAfterSale}
                onChange={(e) => setDraft((p) => ({ ...p, autoAfterSale: e.target.checked }))}
              />
              <span>طباعة صامتة تلقائية بعد كل عملية بيع</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.kitchenCopy}
                onChange={(e) => setDraft((p) => ({ ...p, kitchenCopy: e.target.checked }))}
              />
              <span>إرسال نسخة تلقائية لطابعة المطبخ</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.currencyDivide100}
                onChange={(e) => setDraft((p) => ({ ...p, currencyDivide100: e.target.checked }))}
              />
              <span>عرض العملة مقسومة على 100 (عملة جديدة — دون تعديل البيانات المحفوظة)</span>
            </label>
          </div>
        </div>
      </section>

      {/* Branding & Security PINs */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
          <h3 className="text-base font-bold text-slate-900">هوية الفاتورة والمطعم</h3>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">اسم المطعم</label>
              <input
                type="text"
                value={draft.restaurantName}
                onChange={(e) => setDraft((p) => ({ ...p, restaurantName: e.target.value }))}
                className="w-full h-10 px-3 border border-slate-300 rounded-lg text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">الهاتف</label>
              <input
                type="text"
                value={draft.phone}
                onChange={(e) => setDraft((p) => ({ ...p, phone: e.target.value }))}
                className="w-full h-10 px-3 border border-slate-300 rounded-lg text-xs font-mono"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-bold text-slate-600 mb-1">العنوان</label>
              <input
                type="text"
                value={draft.addressLine}
                onChange={(e) => setDraft((p) => ({ ...p, addressLine: e.target.value }))}
                className="w-full h-10 px-3 border border-slate-300 rounded-lg text-xs"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-bold text-slate-600 mb-1">رسالة التذييل</label>
              <input
                type="text"
                value={draft.thankYou}
                onChange={(e) => setDraft((p) => ({ ...p, thankYou: e.target.value }))}
                className="w-full h-10 px-3 border border-slate-300 rounded-lg text-xs"
              />
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-slate-700" />
            <span>تغيير رموز الدخول (PIN)</span>
          </h3>
          <div className="grid grid-cols-2 gap-3">
            <select
              value={pinRole}
              onChange={(e) => setPinRole(e.target.value as 'cashier' | 'manager')}
              className="h-10 px-3 border border-slate-300 rounded-lg text-xs font-bold"
            >
              <option value="cashier">الكاشير</option>
              <option value="manager">الإدارة</option>
            </select>
            <input
              type="password"
              inputMode="numeric"
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
              placeholder="الرمز الجديد (4-8 أرقام)"
              className="h-10 px-3 border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>
          <button
            type="button"
            onClick={handlePinUpdate}
            className="h-10 px-5 bg-[#102A43] text-white rounded-xl text-xs font-bold"
          >
            تحديث رمز الدخول
          </button>
        </div>
      </section>

      {/* Local Storage Hardening & Automatic Backups */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-700" />
              <span>حماية التخزين المحلي والنسخ الاحتياطي التلقائي</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              تُحفظ جميع البيانات في قاعدة SQLite بوضع WAL + مزامنة كاملة (synchronous=FULL) مع نسخ احتياطية تلقائية كل 30 دقيقة وعند بدء التشغيل.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCreateBackup}
              disabled={creatingBackup}
              className="h-9 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 disabled:opacity-60"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{creatingBackup ? 'جارٍ الحفظ...' : 'نسخة احتياطية الآن'}</span>
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="h-9 px-4 bg-[#102A43] hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" />
              <span>تصدير JSON كامل</span>
            </button>
            <button
              type="button"
              onClick={loadBackups}
              disabled={backupLoading}
              className="h-9 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold"
            >
              تحديث
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] text-slate-500 flex items-center gap-1">
              <HardDrive className="w-3.5 h-3.5" />
              <span>حجم قاعدة البيانات</span>
            </div>
            <div className="font-mono font-black text-slate-900 text-sm mt-1">
              {storageStats ? formatBytes(storageStats.dbSizeBytes) : '—'}
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] text-slate-500">حماية الكتابة الفورية</div>
            <div className="font-bold text-emerald-700 text-sm mt-1">
              {storageStats ? `${storageStats.journalMode.toUpperCase()} · حماية كاملة` : '—'}
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] text-slate-500">النسخ المحفوظة محلياً</div>
            <div className="font-mono font-black text-slate-900 text-sm mt-1">
              {storageStats ? `${storageStats.backupCount} نسخة` : '—'}
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] text-slate-500">حفظ المتصفح الدائم</div>
            <div className={`font-bold text-sm mt-1 ${browserPersist?.persisted ? 'text-emerald-700' : 'text-amber-700'}`}>
              {browserPersist ? (browserPersist.persisted ? 'مفعّل ومحمي' : 'قياسي (متاح)') : 'جارٍ الفحص...'}
            </div>
          </div>
        </div>

        {storageStats && (
          <div className="flex flex-wrap gap-2 text-[11px] text-slate-600">
            <span className="bg-slate-100 px-2.5 py-1 rounded-lg font-bold">الفواتير: {storageStats.tableCounts.invoices}</span>
            <span className="bg-slate-100 px-2.5 py-1 rounded-lg font-bold">العملاء: {storageStats.tableCounts.customers}</span>
            <span className="bg-slate-100 px-2.5 py-1 rounded-lg font-bold">الأصناف: {storageStats.tableCounts.items}</span>
            <span className="bg-slate-100 px-2.5 py-1 rounded-lg font-bold">المخزون: {storageStats.tableCounts.inventory_materials}</span>
            <span className="bg-slate-100 px-2.5 py-1 rounded-lg font-bold">الصادرات: {storageStats.tableCounts.expenditures}</span>
            <span className="bg-slate-100 px-2.5 py-1 rounded-lg font-bold">الموظفون: {storageStats.tableCounts.employees}</span>
            <span className="bg-slate-100 px-2.5 py-1 rounded-lg font-bold">الورديات: {storageStats.tableCounts.shifts_history}</span>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2 px-3 text-right font-bold">اسم ملف النسخة</th>
                <th className="py-2 px-3 text-right font-bold">النوع</th>
                <th className="py-2 px-3 text-right font-bold">الحجم</th>
                <th className="py-2 px-3 text-right font-bold">التاريخ</th>
                <th className="py-2 px-3 text-center font-bold">تحميل</th>
              </tr>
            </thead>
            <tbody>
              {backups.slice(0, 10).map((b) => (
                <tr key={b.name} className="border-b border-slate-100">
                  <td className="py-2 px-3 font-mono text-[11px] text-slate-800">{b.name}</td>
                  <td className="py-2 px-3 font-bold text-slate-600">
                    {b.reason === 'manual' ? 'يدوية' : b.reason === 'boot' ? 'بدء التشغيل' : 'تلقائية'}
                  </td>
                  <td className="py-2 px-3 font-mono">{formatBytes(b.sizeBytes)}</td>
                  <td className="py-2 px-3 font-mono text-[11px] text-slate-500">
                    {new Date(b.createdAt).toLocaleString('ar-EG-u-nu-latn')}
                  </td>
                  <td className="py-2 px-3 text-center">
                    <button
                      type="button"
                      onClick={() => handleDownloadBackup(b.name)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-emerald-50 text-emerald-800 rounded-lg font-bold"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>تحميل</span>
                    </button>
                  </td>
                </tr>
              ))}
              {backups.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500">
                    لا توجد نسخ احتياطية بعد — اضغط "نسخة احتياطية الآن"
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* LAN Sequential Numbering & Multi-device Setup */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center">
              <Network className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">الترقيم الشبكي وربط الأجهزة المحلية (LAN)</h3>
              <p className="text-xs text-slate-500">
                الترقيم يعمل مباشرة من عدّاد مركزي ذري داخل SQLite — أي جهاز آخر يرتبط بالشبكة المحلية يستكمل نفس التسلسل تلقائياً دون تكرار أو قفز.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadSystemPanels}
            className="h-9 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>تحديث الحالة</span>
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] text-slate-500">يوم العمل النشط</div>
            <div className="font-mono font-black text-slate-900 text-sm mt-1">{sysInfo?.businessDay || '—'}</div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] text-slate-500">آخر فاتورة مُصدّرة</div>
            <div className="font-mono font-black text-slate-900 text-sm mt-1">
              {sysInfo ? `#${sysInfo.lastInvoiceNo}` : '—'}
            </div>
          </div>
          <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3">
            <div className="text-[11px] text-indigo-700 font-bold">رقم الفاتورة القادمة</div>
            <div className="font-mono font-black text-indigo-900 text-sm mt-1">
              {sysInfo ? `#${sysInfo.nextInvoiceNo}` : '—'}
            </div>
          </div>
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
            <div className="text-[11px] text-emerald-700 font-bold">نمط الترقيم</div>
            <div className="font-bold text-emerald-900 text-sm mt-1">مركزي ذري (موحّد)</div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-bold text-slate-700">روابط فتح النظام من جهاز آخر على نفس الشبكة المحلية (Wi-Fi / LAN):</div>
          <div className="flex flex-wrap gap-2">
            {(sysInfo?.lanUrls?.length ? sysInfo.lanUrls : [sysInfo?.localUrl || 'http://localhost:3000']).map((url) => (
              <div
                key={url}
                className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono text-slate-800"
              >
                <span dir="ltr">{url}</span>
                <button
                  type="button"
                  onClick={() => handleCopyUrl(url)}
                  title="نسخ الرابط"
                  className="p-1 hover:bg-slate-200 rounded-md text-slate-600"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-500">
            يبدأ العدّاد الجديد تلقائياً كل يوم عمل الساعة 05:00 صباحاً (1، 2، 3...). لم يُعدَّل منطق خصم المخزون حالياً بانتظار تزويدنا بالكميات والمعادلات.
          </p>
        </div>
      </section>

      {/* Hybrid Mode: Manual-only Cloud Upload & Online Orders Fetch */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center">
              <CloudUpload className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">الوضع الهجين: الرفع السحابي اليدوي وطلبات الأونلاين</h3>
              <p className="text-xs text-slate-500">
                الرفع للسحابة متوقف تلقائياً ويتم يدوياً فقط عند الضغط على الزر. جلب طلبات الأونلاين يبقيها للقراءة فقط (حذف نهائي فقط دون تعديل).
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleManualCloudPush}
              disabled={pushingCloud}
              className="h-9 px-3.5 bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
            >
              <CloudUpload className={`w-3.5 h-3.5 ${pushingCloud ? 'animate-pulse' : ''}`} />
              <span>{pushingCloud ? 'جارٍ الرفع...' : 'رفع للسحابة الآن (يدوي)'}</span>
            </button>
            <button
              type="button"
              onClick={handleFetchOnlineOrders}
              disabled={fetchingOnline}
              className="h-9 px-3.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
            >
              <Globe className={`w-3.5 h-3.5 ${fetchingOnline ? 'animate-spin' : ''}`} />
              <span>{fetchingOnline ? 'جارٍ الجلب...' : 'جلب طلبات الأونلاين'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] text-slate-500">الرفع التلقائي</div>
            <div className="font-bold text-emerald-700 text-sm mt-1">معطّل (يدوي فقط)</div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] text-slate-500">عمليات بانتظار الرفع</div>
            <div className="font-mono font-black text-slate-900 text-sm mt-1">
              {syncStatus ? `${syncStatus.outbox.pending} معلّق · ${syncStatus.outbox.failed} متعثر` : '—'}
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] text-slate-500">اتصال السحابة (الخادم)</div>
            <div className={`font-bold text-sm mt-1 ${syncStatus?.cloudConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>
              {syncStatus ? (syncStatus.cloudConfigured ? 'مضبوط وجاهز' : 'بانتظار ضبط .env') : '—'}
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] text-slate-500">مصدر طلبات الأونلاين</div>
            <div className={`font-bold text-sm mt-1 ${syncStatus?.onlineOrdersConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>
              {syncStatus ? (syncStatus.onlineOrdersConfigured ? 'مضبوط وجاهز' : 'بانتظار ضبط .env') : '—'}
            </div>
          </div>
        </div>

        {(syncStatus?.meta.lastPushAt || syncStatus?.meta.lastOnlineFetchAt || syncStatus?.meta.lastPushError) && (
          <div className="flex flex-wrap gap-3 text-[11px] text-slate-600 pt-1">
            {syncStatus.meta.lastPushAt && (
              <span>
                آخر رفع يدوي: {new Date(syncStatus.meta.lastPushAt).toLocaleString('ar-EG-u-nu-latn')} ({syncStatus.meta.lastPushCount} عملية)
              </span>
            )}
            {syncStatus.meta.lastOnlineFetchAt && (
              <span>
                آخر جلب أونلاين: {new Date(syncStatus.meta.lastOnlineFetchAt).toLocaleString('ar-EG-u-nu-latn')} ({syncStatus.meta.lastOnlineFetchedCount} طلب)
              </span>
            )}
            {syncStatus.meta.lastPushError && (
              <span className="text-red-700 font-bold">آخر تنبيه رفع: {syncStatus.meta.lastPushError}</span>
            )}
          </div>
        )}
      </section>

      {/* Desktop Shortcut & System File Lock */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
              <FileLock2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">اختصار سطح المكتب وقفل ملفات النظام</h3>
              <p className="text-xs text-slate-500">
                ثبّت النظام كاختصار مستقل على سطح المكتب، وراقب سلامة ملفاته الأساسية عبر بصمة SHA-256 مع أدوات قفل Windows.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
              <MonitorSmartphone className="w-4 h-4 text-sky-700" />
              <span>إنشاء اختصار على سطح المكتب</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              يمكنك التثبيت المباشر كتطبيق مستقل من المتصفح، أو تحميل أداة Windows لإنشاء أيقونة اختصار مباشرة على سطح المكتب تشير إلى عنوان الخادم.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <PWAInstallButton />
              <button
                type="button"
                onClick={() => handleDownloadScript('desktop-shortcut', 'create-alfaprosys-shortcut.bat')}
                className="h-10 px-3.5 bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>أداة اختصار Windows (.bat)</span>
              </button>
            </div>
          </div>

          <div className="border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                <Lock className="w-4 h-4 text-amber-700" />
                <span>حماية وقفل ملفات النظام</span>
              </div>
              {integrity?.hasBaseline && (
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-lg ${
                    integrity.intact ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'
                  }`}
                >
                  {integrity.intact ? `سليمة (${integrity.totalFiles} ملف)` : `تحذير: تغيّر ${integrity.modified.length + integrity.missing.length}`}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              لأن المتصفح لا يملك صلاحية تعديل أذونات نظام التشغيل مباشرة، نوفر فحص بصمة الملفات هنا بالإضافة إلى سكربت قفل Windows يحمي ملفات الكود مع إبقاء مجلد <span className="font-mono">data</span> قابلاً للكتابة حتى لا تتوقف قاعدة البيانات.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCheckIntegrity}
                disabled={checkingIntegrity}
                className="h-9 px-3 bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{checkingIntegrity ? 'جارٍ الفحص...' : 'فحص سلامة الملفات'}</span>
              </button>
              <button
                type="button"
                onClick={handleSaveBaseline}
                disabled={lockingBaseline}
                className="h-9 px-3 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{lockingBaseline ? 'جارٍ الاعتماد...' : 'اعتماد بصمة الحماية'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadScript('lock-files', 'lock-alfaprosys-files.bat')}
                className="h-9 px-3 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
              >
                <FileLock2 className="w-3.5 h-3.5" />
                <span>سكربت قفل (.bat)</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadScript('unlock-files', 'unlock-alfaprosys-files.bat')}
                className="h-9 px-3 border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>سكربت فك القفل (.bat)</span>
              </button>
            </div>
            {integrity?.hasBaseline && !integrity.intact && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-2.5 text-[11px] text-red-800 space-y-1">
                {integrity.modified.length > 0 && (
                  <div className="font-mono break-all">ملفات معدّلة: {integrity.modified.slice(0, 6).join(', ')}</div>
                )}
                {integrity.missing.length > 0 && (
                  <div className="font-mono break-all">ملفات مفقودة: {integrity.missing.slice(0, 6).join(', ')}</div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Complete USB / Direct Windows Installer Package */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <Package className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">حزمة التثبيت الكاملة (فلاشة USB أو تثبيت مباشر)</h3>
              <p className="text-xs text-slate-500">
                حمّل ملف ZIP جاهز يحتوي النظام بالكامل ومعالج تثبيت Windows بضغطة واحدة (<span className="font-mono">INSTALL-alfaprosys.bat</span>) يجهّز الحزم، ملف <span className="font-mono">.env</span>، منفذ الشبكة المحلية، اختصار سطح المكتب، والتشغيل التلقائي.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleDownloadInstallerBundle(true)}
              disabled={downloadingBundle !== null}
              className="h-10 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold inline-flex items-center gap-2"
            >
              <Download className={`w-4 h-4 ${downloadingBundle === 'data' ? 'animate-bounce' : ''}`} />
              <span>{downloadingBundle === 'data' ? 'جارٍ تجهيز الحزمة...' : 'تحميل الحزمة + البيانات (ZIP)'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownloadInstallerBundle(false)}
              disabled={downloadingBundle !== null}
              className="h-10 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold inline-flex items-center gap-2"
            >
              <Package className={`w-4 h-4 ${downloadingBundle === 'clean' ? 'animate-pulse' : ''}`} />
              <span>{downloadingBundle === 'clean' ? 'جارٍ التجهيز...' : 'تحميل حزمة نظيفة (بدون بيانات)'}</span>
            </button>
          </div>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-700 space-y-1.5 leading-relaxed">
          <div className="font-bold text-slate-900">طريقة التثبيت على كمبيوتر العميل (يعمل على أي قرص: C أو D أو E أو فلاشة):</div>
          <div>1. فك ضغط ملف الـ ZIP بالكامل أولاً (لا تشغّل الملف من داخل نافذة الضغط مباشرة).</div>
          <div>
            2. شغّل <span className="font-mono font-bold text-slate-900">INSTALL-alfaprosys.bat</span> كمسؤول (Run as administrator).
          </div>
          <div>3. اختر التشغيل المباشر في نفس المجلد (على أي قرص)، أو التثبيت في <span className="font-mono font-bold text-slate-900">C:\alfaprosys</span>، أو كتابة أي مسار آخر مثل <span className="font-mono font-bold text-slate-900">D:\alfaprosys</span> — مع الحفاظ التام على أي قاعدة بيانات أو ملف <span className="font-mono">.env</span> موجود مسبقاً.</div>
        </div>

        <div className="space-y-2">
          <div className="text-[11px] font-bold text-slate-600">أدوات Windows فردية للتحميل المباشر عند الحاجة:</div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleDownloadScript('usb-installer', 'INSTALL-alfaprosys.bat')}
              className="h-9 px-3 bg-slate-100 hover:bg-emerald-50 text-slate-800 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Package className="w-3.5 h-3.5 text-emerald-700" />
              <span>معالج التثبيت</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownloadScript('start-launcher', 'START-alfaprosys.bat')}
              className="h-9 px-3 bg-slate-100 hover:bg-sky-50 text-slate-800 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5 text-sky-700" />
              <span>مشغّل التطبيق</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownloadScript('stop-launcher', 'STOP-alfaprosys.bat')}
              className="h-9 px-3 bg-slate-100 hover:bg-red-50 text-slate-800 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Square className="w-3.5 h-3.5 text-red-600" />
              <span>إيقاف الخادم</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownloadScript('update-script', 'UPDATE-alfaprosys.bat')}
              className="h-9 px-3 bg-slate-100 hover:bg-indigo-50 text-slate-800 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5 text-indigo-700" />
              <span>تحديث آمن</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownloadScript('firewall-rule', 'allow-lan-port-3000.bat')}
              className="h-9 px-3 bg-slate-100 hover:bg-amber-50 text-slate-800 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Flame className="w-3.5 h-3.5 text-amber-600" />
              <span>فتح منفذ الشبكة 3000</span>
            </button>
          </div>
        </div>
      </section>

      {/* Print Queue History */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900">سجل مهام الطباعة الصامتة</h3>
          <button type="button" onClick={loadJobs} className="text-xs font-bold text-sky-700 hover:underline">
            تحديث السجل
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-3 text-right font-bold">المهمة</th>
                <th className="py-2.5 px-3 text-right font-bold">الطابعة</th>
                <th className="py-2.5 px-3 text-right font-bold">المقاس</th>
                <th className="py-2.5 px-3 text-right font-bold">الحالة</th>
                <th className="py-2.5 px-3 text-center font-bold">معاينة</th>
              </tr>
            </thead>
            <tbody>
              {jobs.slice(0, 20).map((job) => (
                <tr key={job.id} className="border-b border-slate-100">
                  <td className="py-2.5 px-3 font-bold text-slate-900">{job.title}</td>
                  <td className="py-2.5 px-3 text-slate-600">{job.printer_name}</td>
                  <td className="py-2.5 px-3 font-mono">{job.paper_width}</td>
                  <td className="py-2.5 px-3">
                    <span
                      className={
                        job.status === 'sent'
                          ? 'text-emerald-700 font-bold'
                          : job.status === 'failed'
                            ? 'text-red-700 font-bold'
                            : 'text-sky-700 font-bold'
                      }
                    >
                      {job.status === 'sent'
                        ? 'أُرسلت بنجاح'
                        : job.status === 'failed'
                          ? `فشلت (${job.error || 'خطأ'})`
                          : job.status === 'queued'
                            ? 'بالانتظار (QZ)'
                            : 'معاينة داخلية'}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <button
                      type="button"
                      onClick={() => onOpenPrintPreview(job)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-sky-50 text-sky-800 rounded-lg font-bold"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>عرض</span>
                    </button>
                  </td>
                </tr>
              ))}
              {jobs.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    لا توجد مهام طباعة مسجّلة بعد
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
