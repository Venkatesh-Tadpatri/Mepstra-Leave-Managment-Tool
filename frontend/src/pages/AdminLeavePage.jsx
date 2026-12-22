import { useEffect, useState } from "react";
import { useSelector } from "react-redux";
import { motion, AnimatePresence } from "framer-motion";
import { format, parseISO } from "date-fns";
import { getLeaveReport } from "../services/api";
import toast from "react-hot-toast";
import UserAvatar from "../components/common/UserAvatar";
import {
  MdEventNote, MdPeople, MdCalendarMonth, MdBarChart, MdClose, MdArrowForward,
  MdAdminPanelSettings, MdGroup, MdPrint, MdCheckCircle, MdCancel
} from "react-icons/md";
import { getYearOptions } from "../utils/yearOptions";

const TEAM_ROLES = ["manager", "team_lead"];

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

const ROLE_LABELS = {
  employee:     "Employee",
  team_lead:    "Team Lead",
  manager:      "Manager",
  hr:           "HR",
  main_manager: "Main Manager",
  admin:        "Admin",
};
const MONTH_FULL = ["January","February","March","April","May","June","July","August","September","October","November","December"];

const LEAVE_TYPE_COLORS = {
  casual:   { bg: "bg-blue-100",   text: "text-blue-700",   label: "Casual" },
  sick:     { bg: "bg-red-100",    text: "text-red-700",    label: "Sick" },
  optional: { bg: "bg-green-100",  text: "text-green-700",  label: "Optional" },
  special:  { bg: "bg-purple-100", text: "text-purple-700", label: "Special" },
};

const fadeUp = { hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0, transition: { duration: 0.35 } } };
const stagger = { show: { transition: { staggerChildren: 0.06 } } };

function fmtDate(d) {
  try { return format(parseISO(d), "dd/MM/yyyy"); }
  catch { return d || "—"; }
}

function LeaveTypeBadge({ type }) {
  const cfg = LEAVE_TYPE_COLORS[type?.toLowerCase()] || { bg: "bg-gray-100", text: "text-gray-600", label: type || "—" };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold ${cfg.bg} ${cfg.text}`}>
      {cfg.label}
    </span>
  );
}

function DetailModal({ emp, year, month, onClose, initialTab = "approved" }) {
  const [tab, setTab] = useState(initialTab);

  const filterByMonth = (list) =>
    month === 0
      ? list
      : list.filter((l) => {
          try { return parseISO(l.start_date).getMonth() + 1 === month; }
          catch { return false; }
        });

  const approvedLeaves = filterByMonth(emp.leaves || []);
  const rejectedLeaves = filterByMonth(emp.rejected_leaves || []);
  const leaves = tab === "approved" ? approvedLeaves : rejectedLeaves;
  const isApprovedTab = tab === "approved";

  const totalDays = leaves.reduce((s, l) => s + (l.days || 1), 0);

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
        className="bg-white rounded-2xl shadow-2xl w-full max-w-md flex flex-col"
        style={{ maxHeight: "90vh" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <UserAvatar name={emp.employee_name} profileImage={emp.profile_image} size="md" />
            <div>
              <p className="text-white font-bold">{emp.employee_name}</p>
              <p className="text-white/70 text-xs">{emp.department}</p>
            </div>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-white hover:bg-white/20">
            <MdClose />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-2 px-4 pt-3">
          {[
            { key: "approved", label: "Approved", count: approvedLeaves.length, icon: MdCheckCircle },
            { key: "rejected", label: "Rejected", count: rejectedLeaves.length, icon: MdCancel },
          ].map(({ key, label, count, icon: TabIcon }) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-sm font-bold transition-colors ${
                tab === key
                  ? key === "approved"
                    ? "bg-emerald-100 text-emerald-700"
                    : "bg-red-100 text-red-700"
                  : "bg-gray-50 text-gray-400 hover:bg-gray-100"
              }`}
            >
              <TabIcon /> {label} ({count})
            </button>
          ))}
        </div>

        {/* Stats row */}
        <div className="grid grid-cols-3 divide-x divide-gray-100 border-b border-gray-100 mt-3">
          {[
            { label: "Total Days", value: totalDays },
            { label: month === 0 ? "Year" : "Month", value: month === 0 ? year : MONTHS[month - 1] },
            { label: isApprovedTab ? "Approved" : "Rejected", value: leaves.length },
          ].map(({ label, value }) => (
            <div key={label} className="flex flex-col items-center py-3">
              <p className="text-lg font-extrabold text-gray-900">{value}</p>
              <p className="text-xs text-gray-400">{label}</p>
            </div>
          ))}
        </div>

        {/* Leaves list */}
        <div className="p-4 flex-1 overflow-y-auto space-y-2">
          {leaves.length === 0 ? (
            <p className="text-center text-gray-400 py-6 text-sm">No {tab} leaves in this period</p>
          ) : leaves.map((l, i) => (
            <div key={l.start_date + i} className={`px-3 py-2.5 rounded-xl ${isApprovedTab ? "bg-emerald-50" : "bg-red-50"}`}>
              <div className="flex items-center gap-3">
                <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 ${isApprovedTab ? "bg-emerald-100 text-emerald-600" : "bg-red-100 text-red-600"}`}>
                  {i + 1}
                </div>
                <MdCalendarMonth className={`flex-shrink-0 ${isApprovedTab ? "text-emerald-400" : "text-red-400"}`} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-semibold text-gray-800">
                      {fmtDate(l.start_date)}
                      {l.end_date && l.end_date !== l.start_date && (
                        <span className="text-gray-400 font-normal"> → {fmtDate(l.end_date)}</span>
                      )}
                      <span className={`ml-1 text-xs font-bold px-1.5 py-0.5 rounded-full ${isApprovedTab ? "text-emerald-600 bg-emerald-100" : "text-red-600 bg-red-100"}`}>
                        {l.days || 1} day{(l.days || 1) !== 1 ? "s" : ""}
                      </span>
                    </p>
                    <LeaveTypeBadge type={l.leave_type} />
                  </div>
                  {l.reason && (
                    <p className="text-xs text-gray-500 mt-0.5 truncate" title={l.reason}>{l.reason}</p>
                  )}
                  {isApprovedTab ? (
                    <p className="text-xs text-gray-400 mt-0.5">
                      Approved by <span className="font-semibold text-gray-600">{l.approved_by}</span>
                    </p>
                  ) : (
                    <>
                      <p className="text-xs text-gray-400 mt-0.5">
                        Rejected by <span className="font-semibold text-gray-600">{l.rejected_by}</span>
                      </p>
                      {l.comment && (
                        <p className="text-xs text-gray-500 mt-0.5 truncate" title={l.comment}>Reason: {l.comment}</p>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="px-5 pb-5">
          <button onClick={onClose} className="w-full py-2.5 bg-gray-100 text-gray-700 rounded-xl font-semibold text-sm hover:bg-gray-200 transition-colors">
            Close
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

export default function AdminLeavePage() {
  const { user } = useSelector((s) => s.auth);
  const role = user?.role || "";
  const isTeamScope = TEAM_ROLES.includes(role);

  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;
  const [year, setYear] = useState(currentYear);
  const [month, setMonth] = useState(0);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [buFilter, setBuFilter] = useState("");
  const showBUFilter = !isTeamScope;
  const [selected, setSelected] = useState(null);
  const [showRejectedOnly, setShowRejectedOnly] = useState(false);

  const load = (y) => {
    setLoading(true);
    getLeaveReport(y)
      .then((r) => setData(r.data))
      .catch(() => toast.error("Failed to load leave report"))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(year); }, [year]);

  // Unique department and role options from full data
  const allDepts = [...new Set((data?.employees || []).map((e) => e.department).filter(Boolean))].sort();
  const allRoles = [...new Set((data?.employees || []).map((e) => e.role).filter(Boolean))].sort();

  // Step 1: apply dept + role filter to the full employee list (no month filter yet)
  const deptRoleFiltered = (data?.employees || []).filter((e) => {
    const matchDept = deptFilter ? e.department === deptFilter : true;
    const matchRole = roleFilter ? e.role === roleFilter : true;
    const matchBU = buFilter ? e.business_unit === buFilter : true;
    return matchDept && matchRole && matchBU;
  });

  // Step 2: compute monthly breakdown from dept+role filtered employees
  const filteredMonthly = Array.from({ length: 12 }, (_, i) => {
    const m = i + 1;
    const count = deptRoleFiltered.reduce((sum, emp) => {
      const monthLeaves = emp.leaves.filter((l) => {
        try { return parseISO(l.start_date).getMonth() + 1 === m; }
        catch { return false; }
      });
      return sum + monthLeaves.reduce((s, l) => s + (l.days || 1), 0);
    }, 0);
    return { month: m, count };
  });

  // Step 3: cards computed from filteredMonthly
  const filteredYearTotal = deptRoleFiltered.reduce((s, e) => s + e.count, 0);
  const filteredThisMonth = filteredMonthly[currentMonth - 1]?.count ?? 0;
  const filteredRejectedCount = deptRoleFiltered.reduce((sum, emp) => {
    const rejected = emp.rejected_leaves || [];
    const scoped = month === 0
      ? rejected
      : rejected.filter((l) => {
          try { return parseISO(l.start_date).getMonth() + 1 === month; }
          catch { return false; }
        });
    return sum + scoped.length;
  }, 0);
  const maxMonth = Math.max(...filteredMonthly.map((m) => m.count), 1);

  // Step 4: apply month filter, then split into approved-view and rejected-view employee lists
  const matchesMonth = (l) => {
    if (month === 0) return true;
    try { return parseISO(l.start_date).getMonth() + 1 === month; }
    catch { return false; }
  };
  const monthScoped = deptRoleFiltered.map((emp) => {
    const leaves = emp.leaves.filter(matchesMonth);
    const rejectedLeaves = (emp.rejected_leaves || []).filter(matchesMonth);
    const count = leaves.reduce((s, l) => s + (l.days || 1), 0);
    return { ...emp, leaves, rejected_leaves: rejectedLeaves, count, rejectedCount: rejectedLeaves.length };
  });
  const approvedScoped = monthScoped.filter((emp) => emp.leaves.length > 0);
  const rejectedScoped = monthScoped.filter((emp) => emp.rejectedCount > 0);
  const employees = showRejectedOnly ? rejectedScoped : approvedScoped;

  // Step 5: apply search for the table
  const filteredEmployees = employees.filter((e) =>
    e.employee_name.toLowerCase().includes(search.toLowerCase()) ||
    e.department.toLowerCase().includes(search.toLowerCase())
  );

  const displayTotal = month === 0 ? filteredYearTotal : filteredEmployees.reduce((s, e) => s + e.count, 0);

  const yearOptions = getYearOptions({ descending: true });

  const activeFilters = [deptFilter, roleFilter, buFilter].filter(Boolean).length;

  function printReport() {
    const periodLabel = month === 0 ? `Year ${year}` : `${MONTH_FULL[month - 1]} ${year}`;
    const generatedOn = new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
    const logoUrl     = `${window.location.origin}/mepstra-logo.png`;

    const LEAVE_COLORS = {
      casual: "#2563eb", sick: "#dc2626", optional: "#16a34a",
      special: "#7c3aed", lop: "#6b7280",
    };

    // Group employees by department
    const deptMap = {};
    filteredEmployees.forEach((emp) => {
      const dept = emp.department || "No Department";
      if (!deptMap[dept]) deptMap[dept] = [];
      deptMap[dept].push(emp);
    });

    const TH = (txt) =>
      `<th style="padding:7px 10px;border:1px solid #d1fae5;text-align:left;white-space:nowrap">${txt}</th>`;

    const deptSections = Object.entries(deptMap).map(([dept, emps]) => {
      const deptTotal = emps.reduce((s, e) => s + e.count, 0);
      let rowNum = 0;
      const tableRows = emps.flatMap((emp, ei) => {
        const bg = ei % 2 === 0 ? "#fff" : "#f0fdf4";
        return emp.leaves.map((l, li) => {
          rowNum++;
          const color   = LEAVE_COLORS[l.leave_type?.toLowerCase()] || "#6b7280";
          const dateStr = l.end_date && l.end_date !== l.start_date
            ? `${fmtDate(l.start_date)} → ${fmtDate(l.end_date)}`
            : fmtDate(l.start_date);
          const isFirst = li === 0;
          const rs = emp.leaves.length;
          const mergedCells = isFirst ? `
            <td rowspan="${rs}" style="padding:6px 10px;border:1px solid #e5e7eb;font-weight:700;vertical-align:middle;background:${bg}">${emp.employee_name}</td>
            <td rowspan="${rs}" style="padding:6px 10px;border:1px solid #e5e7eb;font-size:11px;color:#6b7280;vertical-align:middle;background:${bg}">${ROLE_LABELS[emp.role] || emp.role}</td>
          ` : "";
          return `<tr style="background:${bg}">
            <td style="padding:6px 10px;border:1px solid #e5e7eb;text-align:center">${rowNum}</td>
            ${mergedCells}
            <td style="padding:6px 10px;border:1px solid #e5e7eb">
              <span style="background:${color}22;color:${color};padding:2px 8px;border-radius:10px;font-weight:700;font-size:11px">
                ${l.leave_type ? l.leave_type.charAt(0).toUpperCase() + l.leave_type.slice(1) : "—"}
              </span>
            </td>
            <td style="padding:6px 10px;border:1px solid #e5e7eb;white-space:nowrap">${dateStr}</td>
            <td style="padding:6px 10px;border:1px solid #e5e7eb;text-align:center;font-weight:700">${l.days}</td>
            <td style="padding:6px 10px;border:1px solid #e5e7eb;color:#6b7280;font-size:11px">${l.reason || "—"}</td>
            <td style="padding:6px 10px;border:1px solid #e5e7eb;font-size:11px;white-space:nowrap">${l.applied_on || "—"}</td>
            <td style="padding:6px 10px;border:1px solid #e5e7eb;font-size:11px;white-space:nowrap">${l.approved_by || "—"}</td>
          </tr>`;
        });
      }).join("");

      return `
        <div style="margin-bottom:20px">
          <div style="background:#059669;color:#fff;padding:9px 14px;display:flex;justify-content:space-between;align-items:center;border-radius:4px 4px 0 0">
            <span style="font-size:14px;font-weight:700;letter-spacing:0.5px">${dept.toUpperCase()}</span>
            <span style="font-size:13px;font-weight:700;opacity:0.9">${emps.length} employee(s) &nbsp;|&nbsp; ${deptTotal} day(s)</span>
          </div>
          <table style="width:100%;border-collapse:collapse;font-size:12px">
            <thead>
              <tr style="background:#d1fae5;color:#065f46">
                ${TH("#")}${TH("Employee")}${TH("Role")}${TH("Leave Type")}${TH("Date(s)")}${TH("Days")}${TH("Reason")}${TH("Applied On")}${TH("Approved By")}
              </tr>
            </thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>`;
    }).join("");

    const totalEmps = filteredEmployees.length;
    const safeTitle = `Leave_Report_${periodLabel.replace(/ /g, "_")}`;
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
      <!-- Company Header -->
      <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:14px;margin-bottom:6px;border-bottom:3px solid #059669">
        <div style="display:flex;align-items:center;gap:12px">
          <img src="${logoUrl}" alt="MEPstra" style="height:48px;object-fit:contain" onerror="this.style.display='none'"/>
          <div>
            <div style="font-size:20px;font-weight:900;color:#059669;letter-spacing:1px">MEPstra</div>
            <div style="font-size:10px;color:#6b7280;letter-spacing:2px;text-transform:uppercase">Leave Management Portal</div>
          </div>
        </div>
        <div style="text-align:right">
          <div style="font-size:18px;font-weight:800;color:#111">Leave Report</div>
          <div style="font-size:12px;color:#6b7280;margin-top:2px">${periodLabel}</div>
          <div style="font-size:11px;color:#9ca3af;margin-top:2px">Generated: ${generatedOn}</div>
        </div>
      </div>

      <!-- Summary bar -->
      <div style="display:flex;gap:24px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:6px;padding:10px 16px;margin-bottom:20px;font-size:12px">
        <span><b>Period:</b> ${periodLabel}</span>
        <span><b>Department:</b> ${deptFilter || "All Departments"}</span>
        <span><b>Employees:</b> ${totalEmps}</span>
      </div>

      ${deptSections || '<p style="color:#6b7280;text-align:center;padding:32px">No leave records for selected period.</p>'}
      <p class="no-print" style="margin-top:16px;padding:10px 14px;background:#fef9c3;border:1px solid #fde68a;border-radius:6px;font-size:11px;color:#92400e">
        💡 <b>To hide date/title/URL from the printout:</b> In the print dialog → click <b>More settings</b> → uncheck <b>Headers and footers</b>
      </p>
      <script>window.addEventListener('load', function(){ setTimeout(function(){ window.print(); }, 600); });</script>
    </body></html>`;

    const w = window.open("", "_blank");
    w.document.write(html);
    w.document.close();
  }

  return (
    <motion.div initial="hidden" animate="show" variants={stagger} className="space-y-5">
      {/* Header */}
      <motion.div variants={fadeUp} className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-extrabold text-gray-900">Leave Report</h1>
            {isTeamScope ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-sky-100 text-sky-700">
                <MdGroup size={13} /> My Team
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-violet-100 text-violet-700">
                <MdAdminPanelSettings size={13} /> All Employees
              </span>
            )}
          </div>
          <p className="text-gray-400 text-sm mt-0.5">
            {isTeamScope
              ? "Approved leave overview for your assigned team"
              : "Approved leave overview across all employees in the organisation"}
          </p>
        </div>
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
          {showBUFilter && (
            <select
              value={buFilter}
              onChange={(e) => setBuFilter(e.target.value)}
              className="px-2 py-2 border border-gray-200 rounded-xl text-xs sm:text-sm font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-300 w-full sm:w-auto"
            >
              <option value="">All Business Units</option>
              <option value="mepstra_power_solutions">MEPstra Power Solutions</option>
              <option value="mepstra_engineering_consultancy">MEPstra Engineering Consultancy</option>
            </select>
          )}
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="px-2 py-2 border border-gray-200 rounded-xl text-xs sm:text-sm font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-300 w-full sm:w-auto"
          >
            <option value="">All Departments</option>
            {allDepts.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="px-2 py-2 border border-gray-200 rounded-xl text-xs sm:text-sm font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-300 w-full sm:w-auto"
          >
            <option value="">All Roles</option>
            {allRoles.map((r) => (
              <option key={r} value={r}>{ROLE_LABELS[r] || r}</option>
            ))}
          </select>
          <select
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            className="px-2 py-2 border border-gray-200 rounded-xl text-xs sm:text-sm font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-300 w-full sm:w-auto"
          >
            <option value={0}>All Months</option>
            {MONTH_FULL.map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
          </select>
          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="px-2 py-2 border border-gray-200 rounded-xl text-xs sm:text-sm font-semibold text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-300 w-full sm:w-auto"
          >
            {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          {activeFilters > 0 && (
            <button
              onClick={() => { setDeptFilter(""); setRoleFilter(""); setBuFilter(""); }}
              className="col-span-2 sm:col-span-1 px-3 py-2 text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-xl hover:bg-red-100 transition-colors"
            >
              Clear Filters ({activeFilters})
            </button>
          )}
          {!isTeamScope && (
            <button
              onClick={printReport}
              disabled={loading || filteredEmployees.length === 0 || showRejectedOnly}
              title={showRejectedOnly ? "Clear the rejected-leaves filter to print the approved leave report" : undefined}
              className="col-span-2 sm:col-span-1 flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <MdPrint className="text-sm" />
              Print Report
            </button>
          )}
        </div>
      </motion.div>

      {/* Summary cards */}
      <motion.div variants={stagger} className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { icon: MdEventNote,      label: month === 0 ? "Total Leave Days (Year)" : `Total Leave Days (${MONTHS[month - 1]})`, value: loading ? "—" : displayTotal,        gradient: "linear-gradient(135deg,#34d399,#059669)" },
          { icon: MdPeople,         label: "Employees Used Leave", value: loading ? "—" : approvedScoped.length, gradient: "linear-gradient(135deg,#667eea,#764ba2)" },
          { icon: MdCalendarMonth,  label: "This Month",         value: loading ? "—" : filteredThisMonth,  gradient: "linear-gradient(135deg,#f093fb,#f5576c)" },
          { icon: MdCancel,         label: "Rejected Leaves",    value: loading ? "—" : filteredRejectedCount, gradient: "linear-gradient(135deg,#fa709a,#fa4b4b)", clickable: true },
        ].map(({ icon: Icon, label, value, gradient, clickable }) => (
          <motion.div key={label} variants={fadeUp}
            onClick={clickable ? () => setShowRejectedOnly((v) => !v) : undefined}
            className={`relative overflow-hidden rounded-2xl p-5 shadow-lg ${clickable ? "cursor-pointer transition-transform hover:-translate-y-0.5" : ""} ${clickable && showRejectedOnly ? "ring-4 ring-red-300" : ""}`}
            style={{ background: gradient }}>
            <div className="absolute -top-4 -right-4 w-24 h-24 rounded-full bg-white/10" />
            <div className="relative z-10">
              <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center mb-3">
                <Icon className="text-white text-xl" />
              </div>
              <p className="text-2xl sm:text-3xl font-extrabold text-white">{value}</p>
              <p className="text-white/80 text-xs sm:text-sm font-medium mt-0.5">{label}</p>
              {clickable && (
                <p className="text-white/70 text-[10px] font-semibold mt-1">
                  {showRejectedOnly ? "Click to clear filter ×" : "Click to filter employees"}
                </p>
              )}
            </div>
          </motion.div>
        ))}
      </motion.div>

      {/* Monthly bar chart */}
      <motion.div variants={fadeUp} className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
        <h2 className="text-base font-bold text-gray-900 mb-4 flex items-center gap-2">
          <MdBarChart className="text-emerald-500" /> Monthly Breakdown — {year}
        </h2>
        {loading ? (
          <div className="h-32 flex items-center justify-center text-gray-400 text-sm">Loading…</div>
        ) : (
          <div className="flex items-end gap-2 h-36">
            {filteredMonthly.map((m) => {
              const pct = maxMonth > 0 ? (m.count / maxMonth) * 100 : 0;
              const isActive = month === 0 || month === m.month;
              return (
                <button
                  key={m.month}
                  onClick={() => setMonth(month === m.month ? 0 : m.month)}
                  className="flex-1 flex flex-col items-center gap-1 group"
                >
                  <span className="text-xs font-bold text-emerald-600">{m.count > 0 ? m.count : ""}</span>
                  <div className="w-full rounded-t-lg bg-gray-100 relative" style={{ height: "96px" }}>
                    <motion.div
                      initial={{ height: 0 }}
                      animate={{ height: `${pct}%` }}
                      transition={{ duration: 0.7, ease: "easeOut" }}
                      className={`absolute bottom-0 w-full rounded-t-lg transition-opacity ${isActive ? "bg-gradient-to-t from-emerald-500 to-emerald-300" : "bg-gray-300 opacity-40"}`}
                    />
                  </div>
                  <span className={`text-[10px] font-medium ${month === m.month ? "text-emerald-600 font-bold" : "text-gray-400"}`}>
                    {MONTHS[m.month - 1]}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {month !== 0 && (
          <p className="text-xs text-emerald-600 font-semibold mt-2 text-center cursor-pointer hover:underline" onClick={() => setMonth(0)}>
            Showing {MONTH_FULL[month - 1]} only — click to show all months
          </p>
        )}
      </motion.div>

      {/* Employee table */}
      <motion.div variants={fadeUp} className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-50 flex-wrap gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-base font-bold text-gray-900 flex items-center gap-2 flex-wrap">
              {showRejectedOnly ? <MdCancel className="text-red-500" /> : <MdPeople className="text-emerald-500" />}
              {showRejectedOnly
                ? "Employees with Rejected Leaves"
                : (isTeamScope ? "Team Leave Summary" : "All Employees Leave Summary")}
              {month !== 0 && (
                <span className="text-xs font-semibold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full">
                  {MONTH_FULL[month - 1]} {year}
                </span>
              )}
            </h2>
            {(deptFilter || roleFilter || showRejectedOnly) && (
              <div className="flex gap-1.5 flex-wrap">
                {showRejectedOnly && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-700">
                    Showing rejected only
                    <button onClick={() => setShowRejectedOnly(false)} className="ml-0.5 hover:text-red-900">×</button>
                  </span>
                )}
                {deptFilter && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-teal-100 text-teal-700">
                    Dept: {deptFilter}
                    <button onClick={() => setDeptFilter("")} className="ml-0.5 hover:text-teal-900">×</button>
                  </span>
                )}
                {roleFilter && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-violet-100 text-violet-700">
                    Role: {ROLE_LABELS[roleFilter] || roleFilter}
                    <button onClick={() => setRoleFilter("")} className="ml-0.5 hover:text-violet-900">×</button>
                  </span>
                )}
              </div>
            )}
          </div>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search employee or department…"
            className="px-3 py-1.5 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-300 w-full sm:w-64"
          />
        </div>

        {loading ? (
          <div className="py-16 flex items-center justify-center text-gray-400 text-sm">Loading…</div>
        ) : filteredEmployees.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center text-gray-400">
            {showRejectedOnly ? <MdCancel className="text-5xl mb-3 text-gray-200" /> : <MdEventNote className="text-5xl mb-3 text-gray-200" />}
            <p className="font-medium">
              {showRejectedOnly
                ? `No rejected leave records for ${month !== 0 ? `${MONTH_FULL[month - 1]} ` : ""}${year}`
                : `No leave records for ${month !== 0 ? `${MONTH_FULL[month - 1]} ` : ""}${year}`}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-100">
                  {["#", "Employee", "Department", "Role", showRejectedOnly ? "Rejected" : "Leave Days", "Leave Types", ""].map((h) => (
                    <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredEmployees.map((emp, i) => {
                  const activeList = showRejectedOnly ? emp.rejected_leaves : emp.leaves;
                  const typeSet = [...new Set(activeList.map((l) => l.leave_type).filter(Boolean))];
                  return (
                    <tr
                      key={i}
                      onClick={() => setSelected(emp)}
                      className={`border-b border-gray-100 cursor-pointer transition-colors ${i % 2 === 0 ? "bg-white hover:bg-emerald-50" : "bg-slate-50/60 hover:bg-emerald-50"} ${showRejectedOnly ? "hover:bg-red-50" : "hover:bg-emerald-50"}`}
                    >
                      <td className="px-4 py-3 text-gray-500 font-medium">{i + 1}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <UserAvatar name={emp.employee_name} profileImage={emp.profile_image} size="sm" rounded="full" />
                          <span className="font-semibold text-gray-800">{emp.employee_name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-gray-600">{emp.department}</td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-violet-100 text-violet-700">
                          {ROLE_LABELS[emp.role] || emp.role || "—"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {showRejectedOnly ? (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-red-100 text-red-700">
                            {emp.rejectedCount} request{emp.rejectedCount !== 1 ? "s" : ""}
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700">
                            {emp.count} day{emp.count !== 1 ? "s" : ""}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex gap-1 flex-wrap">
                          {typeSet.map((t) => <LeaveTypeBadge key={t} type={t} />)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`flex items-center gap-1 text-xs font-semibold hover:underline whitespace-nowrap ${showRejectedOnly ? "text-red-600" : "text-emerald-600"}`}>
                          View Details <MdArrowForward />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </motion.div>

      {/* Detail modal */}
      <AnimatePresence>
        {selected && (
          <DetailModal emp={selected} year={year} month={month} initialTab={showRejectedOnly ? "rejected" : "approved"} onClose={() => setSelected(null)} />
        )}
      </AnimatePresence>
    </motion.div>
  );
}
