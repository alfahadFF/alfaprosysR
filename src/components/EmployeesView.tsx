import { Fragment, useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Trash2,
  Edit3,
  X,
  ChevronDown,
  ChevronUp,
  Wallet,
  Users,
  Printer,
} from 'lucide-react';
import {
  type EmployeeLogEntry,
  type EmployeeRecord,
  type PrintJobRecord,
  businessDay,
  formatMoney,
} from '../shared/domain';
import { api } from '../lib/api';

interface EmployeesViewProps {
  employees: EmployeeRecord[];
  divide100: boolean;
  onEmployeesChange: (employees: EmployeeRecord[]) => void;
  onOpenPrintPreview: (job: PrintJobRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const ROLES = ['مدير', 'كاشير', 'طاهي', 'نادل', 'سائق', 'مستودعجي', 'عامل نظافة', 'محاسب'];
const SHIFTS = ['صباحية', 'مسائية', 'ليلية', 'مرنة', 'كاملة'];
const SALARY_TYPE_LABELS: Record<'daily' | 'weekly' | 'monthly', string> = {
  daily: 'يومي',
  weekly: 'أسبوعي',
  monthly: 'شهري',
};
const LOG_TYPE_LABELS: Record<EmployeeLogEntry['type'], string> = {
  salary: 'راتب',
  advance: 'سلفة',
  bonus: 'مكافأة',
  deduction: 'خصم',
};

export function EmployeesView({
  employees,
  divide100,
  onEmployeesChange,
  onOpenPrintPreview,
  onNotify,
}: EmployeesViewProps) {
  const today = businessDay();
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [shiftFilter, setShiftFilter] = useState('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Add/Edit employee modal
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [editingEmp, setEditingEmp] = useState<EmployeeRecord | null>(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState('طاهي');
  const [phone, setPhone] = useState('');
  const [shift, setShift] = useState('صباحية');
  const [salaryType, setSalaryType] = useState<'daily' | 'weekly' | 'monthly'>('monthly');
  const [salary, setSalary] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive'>('active');
  const [notes, setNotes] = useState('');
  const [savingEmp, setSavingEmp] = useState(false);

  // Add financial log modal
  const [logTarget, setLogTarget] = useState<EmployeeRecord | null>(null);
  const [logType, setLogType] = useState<EmployeeLogEntry['type']>('advance');
  const [logAmount, setLogAmount] = useState('');
  const [logDate, setLogDate] = useState(today);
  const [logNote, setLogNote] = useState('');
  const [savingLog, setSavingLog] = useState(false);

  // Delete confirms
  const [confirmDeleteEmp, setConfirmDeleteEmp] = useState<EmployeeRecord | null>(null);
  const [confirmDeleteLog, setConfirmDeleteLog] = useState<{ empId: string; log: EmployeeLogEntry } | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees.filter((e) => {
      if (roleFilter !== 'all' && e.role !== roleFilter) return false;
      if (shiftFilter !== 'all' && e.shift !== shiftFilter) return false;
      if (q) {
        const hay = `${e.name} ${e.role} ${e.phone || ''} ${e.shift || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [employees, search, roleFilter, shiftFilter]);

  const kpis = useMemo(() => {
    const activeCount = employees.filter((e) => e.status !== 'inactive').length;
    const totalSalaries = employees
      .filter((e) => e.status !== 'inactive')
      .reduce((s, e) => s + (Number(e.salary) || 0), 0);
    const totalAdvances = employees.reduce(
      (s, e) =>
        s +
        (e.logs || [])
          .filter((l) => l.type === 'advance' || l.type === 'deduction')
          .reduce((ls, l) => ls + (Number(l.amount) || 0), 0),
      0
    );
    return { total: employees.length, activeCount, totalSalaries, totalAdvances };
  }, [employees]);

  function openAddModal() {
    setEditingEmp(null);
    setName('');
    setRole('طاهي');
    setPhone('');
    setShift('صباحية');
    setSalaryType('monthly');
    setSalary('');
    setStatus('active');
    setNotes('');
    setEmpModalOpen(true);
  }

  function openEditModal(emp: EmployeeRecord) {
    setEditingEmp(emp);
    setName(emp.name);
    setRole(emp.role || 'طاهي');
    setPhone(emp.phone || '');
    setShift(emp.shift || 'صباحية');
    setSalaryType(emp.salary_type || 'monthly');
    setSalary(String(emp.salary ?? 0));
    setStatus(emp.status || 'active');
    setNotes(emp.notes || '');
    setEmpModalOpen(true);
  }

  async function handleSaveEmp() {
    if (!name.trim()) {
      onNotify('أدخل اسم الموظف', 'err');
      return;
    }
    setSavingEmp(true);
    try {
      if (editingEmp) {
        const res = await api.updateEmployee(editingEmp.id, {
          name: name.trim(),
          role,
          phone: phone.trim(),
          shift,
          salary_type: salaryType,
          salary: Number(salary) || 0,
          status,
          notes: notes.trim(),
        });
        onEmployeesChange(res.employees);
        onNotify('تم تحديث بيانات الموظف', 'ok');
      } else {
        const res = await api.createEmployee({
          name: name.trim(),
          role,
          phone: phone.trim(),
          shift,
          salary_type: salaryType,
          salary: Number(salary) || 0,
          status,
          notes: notes.trim(),
        });
        onEmployeesChange(res.employees);
        onNotify('تمت إضافة الموظف بنجاح', 'ok');
      }
      setEmpModalOpen(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حفظ بيانات الموظف', 'err');
    } finally {
      setSavingEmp(false);
    }
  }

  async function handleAddLog() {
    if (!logTarget) return;
    const amt = Number(logAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      onNotify('أدخل مبلغاً صحيحاً', 'err');
      return;
    }
    setSavingLog(true);
    try {
      const res = await api.addEmployeeLog(logTarget.id, {
        type: logType,
        amount: amt,
        date: logDate || today,
        note: logNote.trim(),
      });
      onEmployeesChange(res.employees);
      setExpandedId(logTarget.id);
      setLogTarget(null);
      setLogAmount('');
      setLogNote('');
      onNotify('تم تسجيل الحركة المالية للموظف', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر تسجيل الحركة', 'err');
    } finally {
      setSavingLog(false);
    }
  }

  async function handleDeleteEmp() {
    if (!confirmDeleteEmp) return;
    try {
      const res = await api.deleteEmployee(confirmDeleteEmp.id);
      onEmployeesChange(res.employees);
      setConfirmDeleteEmp(null);
      onNotify('تم حذف الموظف', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حذف الموظف', 'err');
    }
  }

  async function handleDeleteLog() {
    if (!confirmDeleteLog) return;
    try {
      const res = await api.deleteEmployeeLog(confirmDeleteLog.empId, confirmDeleteLog.log.id);
      onEmployeesChange(res.employees);
      setConfirmDeleteLog(null);
      onNotify('تم حذف الحركة المالية', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذّر حذف الحركة', 'err');
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">الموظفون والرواتب</h2>
          <p className="text-xs text-slate-500 mt-0.5">إدارة الكادر والورديات وسجل الرواتب والسلف والمكافآت والخصومات</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await api.printDocument({
                  role: 'reports',
                  title: 'كشف الموظفين والرواتب',
                  subtitle: `بتاريخ ${today}`,
                  sections: [
                    {
                      heading: 'الكادر والرواتب الأساسية',
                      columns: ['الاسم', 'الدور', 'الوردية', 'الراتب'],
                      rows: filtered.map((e) => [
                        e.name,
                        e.role,
                        e.shift || '—',
                        `${formatMoney(e.salary, divide100)} (${SALARY_TYPE_LABELS[e.salary_type]})`,
                      ]),
                    },
                    ...filtered
                      .filter((e) => (e.logs || []).length > 0)
                      .slice(0, 30)
                      .map((e) => ({
                        heading: `حركات ${e.name}`,
                        columns: ['التاريخ', 'النوع', 'المبلغ', 'ملاحظة'],
                        rows: (e.logs || []).slice(0, 15).map((l) => [
                          l.date,
                          LOG_TYPE_LABELS[l.type],
                          formatMoney(l.amount, divide100),
                          l.note || '—',
                        ]),
                      })),
                  ],
                  totals: [
                    { label: 'إجمالي الموظفين النشطين', value: String(kpis.activeCount) },
                    { label: 'مجموع الرواتب الأساسية', value: formatMoney(kpis.totalSalaries, divide100), highlight: true },
                    { label: 'إجمالي السلف والخصومات', value: formatMoney(kpis.totalAdvances, divide100) },
                  ],
                });
                onOpenPrintPreview(res.job);
                onNotify(res.job.status === 'sent' ? 'تم إرسال الكشف للطابعة' : 'تم تجهيز كشف الرواتب', 'ok');
              } catch (err) {
                onNotify(err instanceof Error ? err.message : 'تعذّرت الطباعة', 'err');
              }
            }}
            className="h-10 px-4 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة كشف الرواتب</span>
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="h-10 px-4 bg-[#102A43] hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة موظف</span>
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>إجمالي الموظفين</span>
            <Users className="w-4 h-4 text-[#102A43]" />
          </div>
          <div className="font-display text-2xl font-bold text-[#102A43] tabular-nums mt-1">{kpis.total}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">النشطون حالياً</div>
          <div className="font-display text-2xl font-bold text-emerald-700 tabular-nums mt-1">{kpis.activeCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">مجموع الرواتب الأساسية</div>
          <div className="font-display text-xl font-bold text-slate-900 tabular-nums mt-1">
            {formatMoney(kpis.totalSalaries, divide100)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500">مجموع السلف والخصومات</div>
          <div className="font-display text-xl font-bold text-amber-700 tabular-nums mt-1">
            {formatMoney(kpis.totalAdvances, divide100)}
          </div>
        </div>
      </div>

      {/* Filters + Table */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالاسم أو الهاتف أو الوظيفة..."
              className="w-full h-9 pr-9 pl-3 border border-slate-300 rounded-xl text-xs"
            />
          </div>
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="h-9 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
          >
            <option value="all">كل الوظائف</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <select
            value={shiftFilter}
            onChange={(e) => setShiftFilter(e.target.value)}
            className="h-9 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
          >
            <option value="all">كل الورديات</option>
            {SHIFTS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <th className="py-3 px-3 font-bold">الموظف</th>
                <th className="py-3 px-3 font-bold">الوظيفة</th>
                <th className="py-3 px-3 font-bold">الوردية</th>
                <th className="py-3 px-3 font-bold">الهاتف</th>
                <th className="py-3 px-3 font-bold">الراتب</th>
                <th className="py-3 px-3 font-bold">الحالة</th>
                <th className="py-3 px-3 font-bold text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    لا يوجد موظفون مطابقون للبحث
                  </td>
                </tr>
              ) : (
                filtered.map((emp) => {
                  const isOpen = expandedId === emp.id;
                  const logs = emp.logs || [];
                  const totalPaid = logs
                    .filter((l) => l.type === 'salary' || l.type === 'bonus')
                    .reduce((s, l) => s + l.amount, 0);
                  const totalDeduct = logs
                    .filter((l) => l.type === 'advance' || l.type === 'deduction')
                    .reduce((s, l) => s + l.amount, 0);
                  return (
                    <Fragment key={emp.id}>
                      <tr className="hover:bg-slate-50/80">
                        <td className="py-3 px-3">
                          <button
                            type="button"
                            onClick={() => setExpandedId(isOpen ? null : emp.id)}
                            className="font-bold text-slate-900 flex items-center gap-1.5"
                          >
                            {isOpen ? <ChevronUp className="w-3.5 h-3.5 text-slate-500" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-500" />}
                            <span>{emp.name}</span>
                          </button>
                        </td>
                        <td className="py-3 px-3 text-slate-700 font-bold">{emp.role}</td>
                        <td className="py-3 px-3 text-slate-600">{emp.shift || '—'}</td>
                        <td className="py-3 px-3 font-mono text-slate-600">{emp.phone || '—'}</td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className="font-mono font-bold text-[#102A43] tabular-nums">
                            {formatMoney(emp.salary, divide100)}
                          </span>
                          <span className="text-[11px] text-slate-500 mr-1">
                            ({SALARY_TYPE_LABELS[emp.salary_type] || 'شهري'})
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                              emp.status === 'inactive'
                                ? 'bg-slate-100 text-slate-600'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            }`}
                          >
                            {emp.status === 'inactive' ? 'موقوف' : 'نشط'}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setLogTarget(emp);
                                setLogType('advance');
                                setLogAmount('');
                                setLogDate(today);
                                setLogNote('');
                              }}
                              className="h-7 px-2 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 text-[11px] font-bold flex items-center gap-1"
                              title="تسجيل حركة مالية"
                            >
                              <Wallet className="w-3.5 h-3.5" />
                              <span>حركة</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(emp)}
                              className="w-7 h-7 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center"
                              title="تعديل"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteEmp(emp)}
                              className="w-7 h-7 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 inline-flex items-center justify-center"
                              title="حذف"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isOpen && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={7} className="p-4">
                            <div className="space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div className="flex flex-wrap items-center gap-4">
                                  <span className="text-slate-600">
                                    رواتب ومكافآت: <strong className="font-mono text-emerald-700">{formatMoney(totalPaid, divide100)}</strong>
                                  </span>
                                  <span className="text-slate-600">
                                    سلف وخصومات: <strong className="font-mono text-red-700">{formatMoney(totalDeduct, divide100)}</strong>
                                  </span>
                                  {emp.notes && <span className="text-slate-500">ملاحظة: {emp.notes}</span>}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setLogTarget(emp);
                                    setLogType('salary');
                                    setLogAmount(String(emp.salary || ''));
                                    setLogDate(today);
                                    setLogNote('');
                                  }}
                                  className="h-8 px-3 bg-[#102A43] text-white rounded-lg text-[11px] font-bold"
                                >
                                  + إضافة حركة مالية
                                </button>
                              </div>

                              {logs.length === 0 ? (
                                <div className="text-xs text-slate-400 py-3 text-center bg-white rounded-xl border border-slate-200">
                                  لا توجد حركات مالية مسجّلة لهذا الموظف
                                </div>
                              ) : (
                                <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                                  <table className="w-full text-right text-xs">
                                    <thead className="bg-slate-100 text-slate-600">
                                      <tr>
                                        <th className="py-2 px-3">التاريخ</th>
                                        <th className="py-2 px-3">النوع</th>
                                        <th className="py-2 px-3">المبلغ</th>
                                        <th className="py-2 px-3">ملاحظة</th>
                                        <th className="py-2 px-3 w-12"></th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {logs.map((l) => (
                                        <tr key={l.id}>
                                          <td className="py-2 px-3 font-mono text-slate-600">{l.date}</td>
                                          <td className="py-2 px-3 font-bold">
                                            <span
                                              className={
                                                l.type === 'salary' || l.type === 'bonus'
                                                  ? 'text-emerald-700'
                                                  : 'text-red-700'
                                              }
                                            >
                                              {LOG_TYPE_LABELS[l.type]}
                                            </span>
                                          </td>
                                          <td className="py-2 px-3 font-mono font-bold tabular-nums">
                                            {formatMoney(l.amount, divide100)}
                                          </td>
                                          <td className="py-2 px-3 text-slate-500">{l.note || '—'}</td>
                                          <td className="py-2 px-3 text-center">
                                            <button
                                              type="button"
                                              onClick={() => setConfirmDeleteLog({ empId: emp.id, log: l })}
                                              className="text-red-500 hover:text-red-700"
                                              title="حذف الحركة"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Employee Modal */}
      {empModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#102A43] text-white">
              <h3 className="text-sm font-bold">{editingEmp ? 'تعديل بيانات الموظف' : 'إضافة موظف جديد'}</h3>
              <button
                type="button"
                onClick={() => setEmpModalOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">الاسم الكامل</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الوظيفة</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الوردية</label>
                  <select
                    value={shift}
                    onChange={(e) => setShift(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
                  >
                    {SHIFTS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الهاتف</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الحالة</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as 'active' | 'inactive')}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
                  >
                    <option value="active">نشط</option>
                    <option value="inactive">موقوف</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">نوع الراتب</label>
                  <select
                    value={salaryType}
                    onChange={(e) => setSalaryType(e.target.value as 'daily' | 'weekly' | 'monthly')}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-bold bg-white"
                  >
                    <option value="monthly">شهري</option>
                    <option value="weekly">أسبوعي</option>
                    <option value="daily">يومي</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">قيمة الراتب (ل.س)</label>
                  <input
                    type="number"
                    min={0}
                    value={salary}
                    onChange={(e) => setSalary(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">ملاحظات</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
                />
              </div>
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingEmp}
                  onClick={handleSaveEmp}
                  className="flex-1 h-10 bg-[#102A43] hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold"
                >
                  {savingEmp ? 'جارٍ الحفظ...' : 'حفظ'}
                </button>
                <button
                  type="button"
                  onClick={() => setEmpModalOpen(false)}
                  className="h-10 px-4 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold"
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Financial Log Modal */}
      {logTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#102A43] text-white">
              <h3 className="text-sm font-bold">حركة مالية — {logTarget.name}</h3>
              <button
                type="button"
                onClick={() => setLogTarget(null)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-2">
                {(['salary', 'advance', 'bonus', 'deduction'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setLogType(t)}
                    className={`h-9 rounded-xl text-xs font-bold border ${
                      logType === t
                        ? 'bg-[#102A43] text-white border-[#102A43]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {LOG_TYPE_LABELS[t]}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">المبلغ (ل.س)</label>
                  <input
                    type="number"
                    min={1}
                    value={logAmount}
                    onChange={(e) => setLogAmount(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">التاريخ</label>
                  <input
                    type="date"
                    value={logDate}
                    onChange={(e) => setLogDate(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">ملاحظة</label>
                <input
                  type="text"
                  value={logNote}
                  onChange={(e) => setLogNote(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingLog}
                  onClick={handleAddLog}
                  className="flex-1 h-10 bg-[#102A43] hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold"
                >
                  {savingLog ? 'جارٍ الحفظ...' : 'تسجيل الحركة'}
                </button>
                <button
                  type="button"
                  onClick={() => setLogTarget(null)}
                  className="h-10 px-4 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold"
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Employee Confirm */}
      {confirmDeleteEmp && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">تأكيد حذف الموظف</h3>
            <p className="text-xs text-slate-600">
              هل تريد حذف الموظف <span className="font-bold">{confirmDeleteEmp.name}</span> نهائياً؟
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDeleteEmp}
                className="flex-1 h-10 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold"
              >
                حذف
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteEmp(null)}
                className="h-10 px-4 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold"
              >
                تراجع
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Log Confirm */}
      {confirmDeleteLog && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">تأكيد حذف الحركة المالية</h3>
            <p className="text-xs text-slate-600">
              حذف {LOG_TYPE_LABELS[confirmDeleteLog.log.type]} بقيمة{' '}
              <span className="font-mono font-bold">{formatMoney(confirmDeleteLog.log.amount, divide100)}</span>؟
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDeleteLog}
                className="flex-1 h-10 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold"
              >
                حذف
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteLog(null)}
                className="h-10 px-4 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold"
              >
                تراجع
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
