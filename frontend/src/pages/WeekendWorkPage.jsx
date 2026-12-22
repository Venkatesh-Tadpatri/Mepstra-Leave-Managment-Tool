import { useEffect, useState, useMemo } from "react";
import { useSelector } from "react-redux";
import { motion, AnimatePresence } from "framer-motion";
import { getWeekendWorkReport } from "../services/api";
import toast from "react-hot-toast";
import UserAvatar from "../components/common/UserAvatar";
import { MdClose, MdWeekend, MdPeople, MdWork, MdFilterList, MdCalendarMonth, MdPrint } from "react-icons/md";
import { getYearOptions } from "../utils/yearOptions";

const ROLE_LABELS = {
  employee: "Employee", team_lead: "Team Lead", manager: "Manager",
  hr: "HR", main_manager: "Main Manager", admin: "Admin",
};

const MONTH_NAMES = [
  "All Months","January","February","March","April","May","June",
  "July","August","September","October","November","December",
];

const WEEK_OPTIONS = [
  { value: 0, label: "All Weeks" },
  { value: 1, label: "Week 1  (1–7)" },
  { value: 2, label: "Week 2  (8–14)" },
  { value: 3, label: "Week 3  (15–21)" },
  { value: 4, label: "Week 4  (22+)" },
];

const fadeUp = { hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0, transition: { duration: 0.35 } } };
const stagger = { show: { transition: { staggerChildren: 0.06 } } };

function fmtDate(d) {
  if (!d) return "—";
  const parts = d.split("-");
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return d;
}

function getWeekNum(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  return Math.min(4, Math.ceil(d.getDate() / 7));
}

function getMonth(dateStr) {
  return new Date(dateStr + "T00:00:00").getMonth() + 1;
}

function DayBadge({ day }) {
  const isHoliday = day?.startsWith("Holiday");
  const isSunday = day === "Sunday";
  const isSaturday = day === "Saturday";
  let cls = "bg-gray-100 text-gray-600";
  if (isHoliday) cls = "bg-orange-100 text-orange-700";
  else if (isSunday) cls = "bg-red-100 text-red-700";
  else if (isSaturday) cls = "bg-yellow-100 text-yellow-700";
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold ${cls}`}>
      {day || "—"}
    </span>
  );
}

function SelectBox({ value, onChange, children, className = "" }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`border border-gray-200 rounded-xl px-3 py-2 text-sm font-medium text-gray-700 bg-white shadow-sm focus:outline-none focus:ring-2 focus:ring-violet-400 ${className}`}
    >
      {children}
    </select>
  );
}

function DetailModal({ emp, onClose }) {
  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.92, y: 24 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.92 }}
        className="bg-white rounded-2xl shadow-2xl w-full max-w-lg flex flex-col"
        style={{ maxHeight: "90vh" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-gradient-to-r from-violet-600 to-purple-600 px-5 py-4 flex items-center justify-between rounded-t-2xl">
          <div className="flex items-center gap-3">
            <UserAvatar name={emp.employee_name} profileImage={emp.profile_image} size="md" />
            <div>
              <p className="text-white font-bold">{emp.employee_name}</p>
              <p className="text-violet-200 text-xs">{emp.department}</p>
            </div>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-center">
              <p className="text-white font-bold text-lg">{emp.count}</p>
              <p className="text-violet-200 text-xs">Total Days</p>
            </div>
            <div className="text-center">
              <p className="text-white font-bold text-lg">{emp.records.length}</p>
              <p className="text-violet-200 text-xs">Records</p>
            </div>
            <button onClick={onClose} className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center text-white hover:bg-white/30">
              <MdClose />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto flex-1 p-4 space-y-3">
          {emp.records.map((r, i) => (
            <div key={i} className="border border-gray-100 rounded-xl p-3 bg-gray-50">
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <span className="text-sm font-semibold text-gray-800">{fmtDate(r.date)}</span>
                <DayBadge day={r.day} />
                <span className="text-xs text-gray-500 bg-white border border-gray-200 rounded-full px-2 py-0.5">
                  Week {getWeekNum(r.date)}
                </span>
                <span className="text-xs text-gray-500 bg-white border border-gray-200 rounded-full px-2 py-0.5">
                  {r.days} day(s)
                </span>
              </div>
              {r.reason && <p className="text-sm text-gray-600 mt-1">{r.reason}</p>}
              <p className="text-xs text-gray-400 mt-1">
                Approved by <span className="font-medium text-gray-600">{r.approved_by}</span>
              </p>
            </div>
          ))}
        </div>

        <div className="p-4 border-t">
          <button onClick={onClose} className="w-full py-2 bg-gray-100 hover:bg-gray-200 rounded-xl text-sm font-semibold text-gray-700 transition-colors">
            Close
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

function EmployeePersonalView({ data, year, setYear, loading }) {
  const years = getYearOptions({ descending: true });
  const emp = data?.employees?.[0];

  return (
    <motion.div variants={stagger} initial="hidden" animate="show" className="space-y-5">
      <motion.div variants={fadeUp} className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-gray-900 flex items-center gap-2">
            <MdWeekend className="text-violet-500" /> My Weekends Worked
          </h1>
          <p className="text-gray-400 text-sm mt-0.5">Your approved weekend / holiday work records</p>
        </div>
        <SelectBox value={year} onChange={(v) => setYear(Number(v))}>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </SelectBox>
      </motion.div>

      {/* Stats */}
      <motion.div variants={fadeUp} className="grid grid-cols-2 gap-4">
        <div className="bg-gradient-to-br from-violet-500 to-purple-600 rounded-2xl p-5 text-white shadow-lg">
          <MdWork className="text-3xl opacity-70 mb-2" />
          <p className="text-3xl font-extrabold">{emp?.count ?? 0}</p>
          <p className="text-violet-200 text-sm">Total Days Worked</p>
        </div>
        <div className="bg-gradient-to-br from-orange-400 to-pink-500 rounded-2xl p-5 text-white shadow-lg">
          <MdCalendarMonth className="text-3xl opacity-70 mb-2" />
          <p className="text-3xl font-extrabold">{emp?.records?.length ?? 0}</p>
          <p className="text-orange-100 text-sm">Total Records</p>
        </div>
      </motion.div>

      {/* Records */}
      <motion.div variants={fadeUp} className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        {loading ? (
          <div className="flex justify-center items-center py-16 text-gray-400">Loading...</div>
        ) : !emp || emp.records.length === 0 ? (
          <div className="flex flex-col items-center py-16 text-gray-400">
            <MdWeekend className="text-5xl mb-3 opacity-40" />
            <p className="font-semibold">No weekend work records for {year}</p>
          </div>
        ) : (
          <div className="divide-y divide-gray-50">
            {emp.records.map((r, i) => (
              <div key={i} className="flex items-start gap-4 px-5 py-4 hover:bg-gray-50 transition-colors">
                <div className="w-8 h-8 rounded-full bg-violet-100 text-violet-700 flex items-center justify-center text-sm font-bold flex-shrink-0">
                  {i + 1}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <span className="text-sm font-bold text-gray-800">{fmtDate(r.date)}</span>
                    <DayBadge day={r.day} />
                    <span className="text-xs text-gray-400 bg-gray-100 rounded-full px-2 py-0.5">Week {getWeekNum(r.date)}</span>
                    <span className="text-xs text-violet-600 font-semibold">{r.days} day(s)</span>
                  </div>
                  {r.reason && <p className="text-sm text-gray-600">{r.reason}</p>}
                  <p className="text-xs text-gray-400 mt-0.5">
                    Approved by <span className="font-medium text-gray-600">{r.approved_by}</span>
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}

export default function WeekendWorkPage() {
  const { user } = useSelector((s) => s.auth);
  const isEmployee = user?.role === "employee";
  const isManager  = user?.role === "manager";

  const [data, setData]         = useState(null);
  const [loading, setLoading]   = useState(true);
  const [year, setYear]         = useState(new Date().getFullYear());
  const [search, setSearch]     = useState("");
  const [filterMonth, setFilterMonth] = useState(0);   // 0 = all
  const [filterWeek, setFilterWeek]   = useState(0);   // 0 = all
  const [filterDept, setFilterDept]   = useState("");  // "" = all
  const [selected, setSelected] = useState(null);

  const currentYear = new Date().getFullYear();
  const years = getYearOptions({ descending: true });

  useEffect(() => {
    setLoading(true);
    setFilterMonth(0);
    setFilterWeek(0);
    setFilterDept("");
    getWeekendWorkReport(year)
      .then((res) => setData(res.data))
      .catch(() => toast.error("Failed to load report"))
      .finally(() => setLoading(false));
  }, [year]);

  // Derive unique departments from data
  const departments = useMemo(() =>
    [...new Set((data?.employees || []).map((e) => e.department))].sort(),
    [data]
  );

  // Apply month + week filters to each employee's records
  const filtered = useMemo(() => {
    return (data?.employees || [])
      .map((emp) => {
        const filteredRecords = emp.records.filter((r) => {
          if (filterMonth !== 0 && getMonth(r.date) !== filterMonth) return false;
          if (filterWeek !== 0 && getWeekNum(r.date) !== filterWeek) return false;
          return true;
        });
        return {
          ...emp,
          filteredRecords,
          filteredCount: filteredRecords.reduce((s, r) => s + r.days, 0),
        };
      })
      .filter((emp) => {
        if (emp.filteredRecords.length === 0) return false;
        if (filterDept && emp.department !== filterDept) return false;
        if (search && !emp.employee_name.toLowerCase().includes(search.toLowerCase())) return false;
        return true;
      });
  }, [data, filterMonth, filterWeek, filterDept, search]);

  const filteredTotal = filtered.reduce((s, e) => s + e.filteredCount, 0);

  // Unique work dates across all filtered employees
  const uniqueDates = useMemo(() => {
    const dates = new Set();
    filtered.forEach((e) => e.filteredRecords.forEach((r) => dates.add(r.date)));
    return dates.size;
  }, [filtered]);

  const hasFilters = filterMonth !== 0 || filterWeek !== 0 || filterDept !== "";

  function printReport() {
    const monthLabel  = filterMonth !== 0 ? MONTH_NAMES[filterMonth] : null;
    const weekLabel   = filterWeek  !== 0 ? `Week ${filterWeek}` : null;
    const periodLabel = [monthLabel, weekLabel, year].filter(Boolean).join(" — ");
    const safeTitle   = `Weekend_Work_Report_${periodLabel.replace(/ /g, "_").replace(/—/g, "-")}`;
    const generatedOn = new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
    const logoUrl     = `${window.location.origin}/mepstra-logo.png`;

    const DAY_COLORS = { Saturday: "#ca8a04", Sunday: "#dc2626" };

    // Group by department
    const deptMap = {};
    filtered.forEach((emp) => {
      const dept = emp.department || "No Department";
      if (!deptMap[dept]) deptMap[dept] = [];
      deptMap[dept].push(emp);
    });

    const TH = (txt) =>
      `<th style="padding:7px 10px;border:1px solid #ede9fe;text-align:left;white-space:nowrap">${txt}</th>`;

    const deptSections = Object.entries(deptMap).map(([dept, emps]) => {
      const deptTotal = emps.reduce((s, e) => s + e.filteredCount, 0);
      let rowNum = 0;
      const tableRows = emps.flatMap((emp, ei) => {
        const bg = ei % 2 === 0 ? "#fff" : "#faf5ff";
        return emp.filteredRecords.map((r, ri) => {
          rowNum++;
          const isFirst = ri === 0;
          const rs = emp.filteredRecords.length;
          const isHoliday = r.day?.startsWith("Holiday");
          const isSat = r.day === "Saturday";
          const isSun = r.day === "Sunday";
          const dayColor = isHoliday ? "#ea580c" : isSun ? "#dc2626" : isSat ? "#ca8a04" : "#6b7280";
          const mergedCells = isFirst ? `
            <td rowspan="${rs}" style="padding:6px 10px;border:1px solid #e5e7eb;font-weight:700;vertical-align:middle;background:${bg}">${emp.employee_name}</td>
            <td rowspan="${rs}" style="padding:6px 10px;border:1px solid #e5e7eb;font-size:11px;color:#6b7280;vertical-align:middle;background:${bg}">${ROLE_LABELS[emp.role] || emp.role}</td>
          ` : "";
          return `<tr style="background:${bg}">
            <td style="padding:6px 10px;border:1px solid #e5e7eb;text-align:center">${rowNum}</td>
            ${mergedCells}
            <td style="padding:6px 10px;border:1px solid #e5e7eb;white-space:nowrap">${fmtDate(r.date)}</td>
            <td style="padding:6px 10px;border:1px solid #e5e7eb">
              <span style="background:${dayColor}22;color:${dayColor};padding:2px 8px;border-radius:10px;font-weight:700;font-size:11px">${r.day || "—"}</span>
            </td>
            <td style="padding:6px 10px;border:1px solid #e5e7eb;text-align:center;font-weight:700">${r.days}</td>
            <td style="padding:6px 10px;border:1px solid #e5e7eb;color:#6b7280;font-size:11px">${r.reason || "—"}</td>
            <td style="padding:6px 10px;border:1px solid #e5e7eb;font-size:11px;white-space:nowrap">${r.approved_by || "—"}</td>
          </tr>`;
        });
      }).join("");

      return `
        <div style="margin-bottom:20px">
          <div style="background:#7c3aed;color:#fff;padding:9px 14px;display:flex;justify-content:space-between;align-items:center;border-radius:4px 4px 0 0">
            <span style="font-size:14px;font-weight:700;letter-spacing:0.5px">${dept.toUpperCase()}</span>
            <span style="font-size:13px;opacity:0.9">${emps.length} employee(s) &nbsp;|&nbsp; ${deptTotal} day(s)</span>
          </div>
          <table style="width:100%;border-collapse:collapse;font-size:12px">
            <thead>
              <tr style="background:#ede9fe;color:#4c1d95">
                ${TH("#")}${TH("Employee")}${TH("Role")}${TH("Date")}${TH("Day")}${TH("Days")}${TH("Reason")}${TH("Approved By")}
              </tr>
            </thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>`;
    }).join("");

    const html = `<!DOCTYPE html><html><head>
      <title>${safeTitle}</title>
      <style>
        * { box-sizing: border-box; }
        body { font-family: Arial, sans-serif; color: #111; margin: 0; padding: 16px; font-size: 12px; }
        @page { margin: 0; size: A4 landscape; }
        @media print {
          body { padding: 12mm 14mm; font-size: 10px; }
          .no-print { display: none !important; }
          tr { page-break-inside: avoid; }
          td, th { white-space: normal !important; word-break: break-word; font-size: 10px; }
          table { table-layout: fixed; width: 100%; }
        }
      </style>
    </head><body>
      <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:14px;margin-bottom:6px;border-bottom:3px solid #7c3aed">
        <div style="display:flex;align-items:center;gap:12px">
          <img src="${logoUrl}" alt="MEPstra" style="height:48px;object-fit:contain" onerror="this.style.display='none'"/>
          <div>
            <div style="font-size:20px;font-weight:900;color:#7c3aed;letter-spacing:1px">MEPstra</div>
            <div style="font-size:10px;color:#6b7280;letter-spacing:2px;text-transform:uppercase">Leave Management Portal</div>
          </div>
        </div>
        <div style="text-align:right">
          <div style="font-size:18px;font-weight:800;color:#111">Weekend / Holiday Work Report</div>
          <div style="font-size:12px;color:#6b7280;margin-top:2px">${periodLabel}</div>
          <div style="font-size:11px;color:#9ca3af;margin-top:2px">Generated: ${generatedOn}</div>
        </div>
      </div>
      <div style="display:flex;gap:24px;background:#faf5ff;border:1px solid #ddd6fe;border-radius:6px;padding:10px 16px;margin-bottom:20px;font-size:12px">
        <span><b>Period:</b> ${periodLabel}</span>
        <span><b>Department:</b> ${filterDept || "All Departments"}</span>
        <span><b>Employees:</b> ${filtered.length}</span>
        <span><b>Total Days:</b> ${filteredTotal}</span>
      </div>
      ${deptSections || '<p style="color:#6b7280;text-align:center;padding:32px">No records for selected period.</p>'}
      <p class="no-print" style="margin-top:16px;padding:10px 14px;background:#fef9c3;border:1px solid #fde68a;border-radius:6px;font-size:11px;color:#92400e">
        💡 <b>To hide date/title/URL from the printout:</b> In the print dialog → click <b>More settings</b> → uncheck <b>Headers and footers</b>
      </p>
      <script>window.addEventListener('load', function(){ setTimeout(function(){ window.print(); }, 600); });</script>
    </body></html>`;

    const w = window.open("", "_blank");
    w.document.write(html);
    w.document.close();
  }

  if (isEmployee) {
    return <EmployeePersonalView data={data} year={year} setYear={setYear} loading={loading} />;
  }

  return (
    <motion.div variants={stagger} initial="hidden" animate="show" className="space-y-5">
      {/* Header */}
      <motion.div variants={fadeUp} className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-gray-900 flex items-center gap-2">
            <MdWeekend className="text-violet-500" /> Weekends Worked Report
          </h1>
          <p className="text-gray-400 text-sm mt-0.5">Employees who worked on weekends or company holidays</p>
        </div>
        <div className="flex items-center gap-2">
          <SelectBox value={year} onChange={(v) => setYear(Number(v))}>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </SelectBox>
          {!["manager", "team_lead"].includes(user?.role) && (
            <button
              onClick={printReport}
              disabled={loading || filtered.length === 0}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-xl transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <MdPrint className="text-sm" /> Print Report
            </button>
          )}
        </div>
      </motion.div>

      {/* Stats */}
      {data && (
        <motion.div variants={fadeUp} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-gradient-to-br from-violet-500 to-purple-600 rounded-2xl p-5 text-white shadow-lg">
            <MdPeople className="text-3xl opacity-70 mb-2" />
            <p className="text-3xl font-extrabold">{filtered.length}</p>
            <p className="text-violet-200 text-sm">
              {hasFilters ? "Filtered Employees" : "Total Employees"}
            </p>
          </div>
          <div className="bg-gradient-to-br from-orange-400 to-pink-500 rounded-2xl p-5 text-white shadow-lg">
            <MdWork className="text-3xl opacity-70 mb-2" />
            <p className="text-3xl font-extrabold">{filteredTotal}</p>
            <p className="text-orange-100 text-sm">
              {hasFilters ? "Filtered Days" : "Total Days Worked"}
            </p>
          </div>
          <div className="bg-gradient-to-br from-teal-500 to-cyan-600 rounded-2xl p-5 text-white shadow-lg">
            <MdCalendarMonth className="text-3xl opacity-70 mb-2" />
            <p className="text-3xl font-extrabold">{uniqueDates}</p>
            <p className="text-teal-100 text-sm">Unique Work Dates</p>
          </div>
        </motion.div>
      )}

      {/* Filters Row */}
      <motion.div variants={fadeUp} className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-gray-500">
            <MdFilterList className="text-base" /> Filters:
          </div>

          {/* Search by name only */}
          <input
            type="text"
            placeholder="Search by name..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400 w-44"
          />

          {/* Department — hidden for managers (they already see only their dept) */}
          {!isManager && (
            <SelectBox value={filterDept} onChange={setFilterDept}>
              <option value="">All Departments</option>
              {departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </SelectBox>
          )}

          {/* Month */}
          <SelectBox value={filterMonth} onChange={(v) => { setFilterMonth(Number(v)); setFilterWeek(0); }}>
            {MONTH_NAMES.map((m, i) => <option key={i} value={i}>{m}</option>)}
          </SelectBox>

          {/* Week — only enabled when a month is selected */}
          <SelectBox
            value={filterWeek}
            onChange={(v) => setFilterWeek(Number(v))}
            className={filterMonth === 0 ? "opacity-40 cursor-not-allowed" : ""}
          >
            {WEEK_OPTIONS.map((w) => (
              <option key={w.value} value={w.value} disabled={filterMonth === 0 && w.value !== 0}>
                {w.label}
              </option>
            ))}
          </SelectBox>

          {/* Clear */}
          {hasFilters && (
            <button
              onClick={() => { setFilterMonth(0); setFilterWeek(0); setFilterDept(""); setSearch(""); }}
              className="text-xs font-semibold text-red-500 hover:text-red-700 underline"
            >
              Clear Filters
            </button>
          )}
        </div>
      </motion.div>

      {/* Table */}
      <motion.div variants={fadeUp} className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        {loading ? (
          <div className="flex justify-center items-center py-16 text-gray-400">Loading...</div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center py-16 text-gray-400">
            <MdWeekend className="text-5xl mb-3 opacity-40" />
            <p className="font-semibold">No records found</p>
            {hasFilters && <p className="text-sm mt-1">Try adjusting the filters</p>}
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-100">
                <th className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase">#</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase">Employee</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase">Department</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase">Role</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase">Days Worked</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase">Days (type)</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {filtered.map((emp, i) => (
                <motion.tr key={i} variants={fadeUp} className="hover:bg-gray-50 transition-colors">
                  <td className="px-4 py-3.5 text-sm text-gray-400 font-medium">{i + 1}</td>
                  <td className="px-4 py-3.5">
                    <div className="flex items-center gap-2">
                      <UserAvatar name={emp.employee_name} profileImage={emp.profile_image} size="sm" />
                      <span className="text-sm font-semibold text-gray-800">{emp.employee_name}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-sm text-gray-500">{emp.department}</td>
                  <td className="px-4 py-3.5">
                    <span className="text-xs font-semibold bg-violet-50 text-violet-700 px-2 py-0.5 rounded-full">
                      {ROLE_LABELS[emp.role] || emp.role}
                    </span>
                  </td>
                  <td className="px-4 py-3.5">
                    <span className="text-sm font-bold text-violet-600">{emp.filteredCount} day(s)</span>
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="flex flex-wrap gap-1">
                      {emp.filteredRecords.slice(0, 2).map((r, j) => (
                        <DayBadge key={j} day={r.day} />
                      ))}
                      {emp.filteredRecords.length > 2 && (
                        <span className="text-xs text-gray-400">+{emp.filteredRecords.length - 2} more</span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3.5">
                    <button
                      onClick={() => setSelected(emp)}
                      className="text-xs font-semibold text-violet-600 hover:text-violet-800 transition-colors"
                    >
                      View Details →
                    </button>
                  </td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        )}
      </motion.div>

      <AnimatePresence>
        {selected && <DetailModal emp={selected} onClose={() => setSelected(null)} />}
      </AnimatePresence>
    </motion.div>
  );
}
