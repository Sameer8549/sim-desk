import { useEffect, useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";

type IconName = "home" | "inventory" | "handover" | "bill" | "report" | "menu" | "close" | "check" | "download" | "eye" | "file" | "alert";
function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    home: <><path d="m3 11 9-8 9 8" /><path d="M5 10v10h14V10M9 20v-6h6v6" /></>,
    inventory: <><path d="M4 5h16v15H4zM7 2h10v3M8 9h8M8 13h8" /></>,
    handover: <><path d="M4 7h11M12 4l3 3-3 3M20 17H9M12 14l-3 3 3 3" /></>,
    bill: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" /></>,
    report: <><path d="M5 20V10M12 20V4M19 20v-7" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    check: <path d="m5 12 4 4L19 6" />,
    download: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 19h16" /></>,
    eye: <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
    file: <><path d="M6 2h8l4 4v16H6zM14 2v5h5M9 12h6M9 16h6" /></>,
    alert: <><path d="M12 3 2 21h20z" /><path d="M12 9v5M12 18h.01" /></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

const navItems: { label: string; icon: IconName }[] = [
  { label: "Home", icon: "home" }, { label: "Inventory", icon: "inventory" }, { label: "Handovers", icon: "handover" }, { label: "Bills", icon: "bill" }, { label: "Reports", icon: "report" },
];
const reportChoices = ["Complete SIM inventory", "Mobile device inventory", "Active and inactive SIMs", "Employee allocation", "Department-wise expense", "Monthly bill comparison", "Potential cost-saving", "Activity log"];
const departments = ["PU", "Degree", "B.Tech", "MBA", "BBA", "Others"];
type Grouping = "None" | "Month" | "Department";
type Format = "PDF" | "Excel (.xlsx)" | "CSV";
type Recent = { file: string; report: string; grouping: string; format: string; date: string; person: string };
const initialRecent: Recent[] = [
  { file: "sim_inventory_nov_2026.xlsx", report: "Complete SIM inventory", grouping: "Department", format: "Excel", date: "12 Dec 2026, 4:42 PM", person: "Operator desk" },
  { file: "monthly_bill_comparison_sep_nov.pdf", report: "Monthly bill comparison", grouping: "Month", format: "PDF", date: "11 Dec 2026, 11:08 AM", person: "Priya Nair" },
  { file: "employee_allocation.csv", report: "Employee allocation", grouping: "None", format: "CSV", date: "09 Dec 2026, 2:31 PM", person: "Operator desk" },
];

function App() {
  const [mobileNav, setMobileNav] = useState(false);
  const [report, setReport] = useState(reportChoices[0]);
  const [grouping, setGrouping] = useState<Grouping>("Month");
  const [startMonth, setStartMonth] = useState("2026-06");
  const [endMonth, setEndMonth] = useState("2026-11");
  const [selectedDepartments, setSelectedDepartments] = useState(departments.slice(0, 5));
  const [format, setFormat] = useState<Format>("PDF");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState(0);
  const [toast, setToast] = useState("");
  const [recent, setRecent] = useState(initialRecent);

  const monthCount = useMemo(() => {
    const [startYear, start] = startMonth.split("-").map(Number);
    const [endYear, end] = endMonth.split("-").map(Number);
    return Math.max(1, (endYear - startYear) * 12 + end - start + 1);
  }, [endMonth, startMonth]);
  const noData = grouping === "Month" && startMonth === "2026-10" && endMonth === "2026-10";
  const rowCount = grouping === "Department" ? Math.round(248 * selectedDepartments.length / 5) : grouping === "None" ? 248 : Math.round(248 * monthCount / 6);
  const summary = grouping === "Month" ? `${monthCount} ${monthCount === 1 ? "month" : "months"}, 5 departments, ${rowCount} rows` : grouping === "Department" ? `6 months, ${selectedDepartments.length} ${selectedDepartments.length === 1 ? "department" : "departments"}, ${rowCount} rows` : `All records, 5 departments, ${rowCount} rows`;
  const extension = format === "PDF" ? "pdf" : format === "CSV" ? "csv" : "xlsx";

  useEffect(() => {
    if (!generating) return;
    setProgress(8);
    const timer = window.setInterval(() => setProgress((current) => {
      if (current >= 94) return 94;
      return current + 9;
    }), 150);
    const complete = window.setTimeout(() => {
      window.clearInterval(timer);
      setProgress(100);
      setGenerating(false);
      const file = `${report.toLowerCase().replaceAll(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")}_${grouping.toLowerCase()}.${extension}`;
      setRecent((current) => [{ file, report, grouping, format: format.replace(" (.xlsx)", ""), date: "Today, just now", person: "Operator desk" }, ...current]);
      setToast(`${file} is ready`);
    }, 1800);
    return () => { window.clearInterval(timer); window.clearTimeout(complete); };
  }, [generating]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function toggleDepartment(department: string) {
    setSelectedDepartments((current) => current.includes(department) ? current.filter((item) => item !== department) : [...current, department]);
  }
  function toggleAll() { setSelectedDepartments(selectedDepartments.length === departments.length ? [] : [...departments]); }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
        <div className="brand"><img src={logo} alt="HKBK Group of Institutions" /><span>SIM Desk</span></div>
        <button className="mobile-close" onClick={() => setMobileNav(false)}><Icon name="close" /></button>
        <nav>{navItems.map((item) => <button className={item.label === "Reports" ? "nav-item active" : "nav-item"} key={item.label}><Icon name={item.icon} />{item.label}</button>)}</nav>
        <div className="sidebar-foot"><span className="live-dot" /><div><strong>System online</strong><small>Last sync just now</small></div></div>
      </aside>
      {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} />}

      <main>
        <header className="topbar"><button className="menu-button" onClick={() => setMobileNav(true)}><Icon name="menu" /></button><div className="breadcrumb">Reports / Downloads</div><div className="operator"><span>OP</span><div><strong>Operator desk</strong><small>HKBK campus</small></div></div></header>
        <div className="page">
          <section className="page-head"><div><span>09</span><h1>Reports</h1><p>Build a clean file with only the records you need.</p></div></section>
          <div className="report-tabs">{["Analytics", "Downloads", "Activity"].map((tab) => <button className={tab === "Downloads" ? "active" : ""} key={tab}>{tab}</button>)}</div>

          <section className="builder">
            <div className="builder-head"><div><span>Report builder</span><h2>Download a report</h2></div><strong>3 steps</strong></div>

            <section className="builder-step report-step">
              <div className="step-title"><span>1</span><div><h3>Report</h3><p>Choose what the file should contain.</p></div></div>
              <div className="report-list">{reportChoices.map((choice) => <label className={report === choice ? "selected" : ""} key={choice}><input type="radio" name="report" checked={report === choice} onChange={() => setReport(choice)} /><i />{choice}<span>{report === choice && <Icon name="check" size={18} />}</span></label>)}</div>
            </section>

            <section className="builder-step">
              <div className="step-title"><span>2</span><div><h3>Group and range</h3><p>Set how records should be organised.</p></div></div>
              <div className="step-content">
                <span className="field-label">Group by</span>
                <div className="group-options">{(["None", "Month", "Department"] as Grouping[]).map((item) => <button className={grouping === item ? "active" : ""} onClick={() => setGrouping(item)} key={item}>{item}</button>)}</div>
                {grouping === "Month" && <div className="range-block"><span className="field-label">Month range</span><div className="month-range"><label>From<input type="month" value={startMonth} onChange={(event) => setStartMonth(event.target.value)} /></label><span>to</span><label>To<input type="month" value={endMonth} min={startMonth} onChange={(event) => setEndMonth(event.target.value)} /></label></div>{noData && <div className="no-data"><Icon name="alert" /><div><strong>No bill uploaded for Oct</strong><p>Choose another range or upload the October bill first.</p></div></div>}</div>}
                {grouping === "Department" && <div className="range-block"><div className="department-head"><span className="field-label">Departments</span><button onClick={toggleAll}>{selectedDepartments.length === departments.length ? "Clear all" : "All"}</button></div><div className="department-grid">{departments.map((department) => <label key={department}><input type="checkbox" checked={selectedDepartments.includes(department)} onChange={() => toggleDepartment(department)} /><i />{department}</label>)}</div></div>}
                {grouping === "None" && <p className="all-records">All available records will be placed in one table.</p>}
              </div>
            </section>

            <section className="builder-step">
              <div className="step-title"><span>3</span><div><h3>Format</h3><p>Choose how the report should open.</p></div></div>
              <div className="step-content"><div className="format-options">{(["PDF", "Excel (.xlsx)", "CSV"] as Format[]).map((item) => <button className={format === item ? "active" : ""} onClick={() => setFormat(item)} key={item}><Icon name="file" /><span>{item}</span>{format === item && <Icon name="check" />}</button>)}</div></div>
            </section>

            <section className="file-contents">
              <div><span>What this file contains</span><h3>{format === "CSV" ? "One flat table" : grouping === "Month" ? "One section per month" : grouping === "Department" ? "One section per department" : "One complete table"}</h3><p>{format === "CSV" ? "Every row includes Month and Department columns for sorting." : grouping === "Month" ? "Each month starts with its record count and totals." : grouping === "Department" ? "Each department starts with its record count and totals." : "All matching records appear together with overall totals."}</p></div>
              <button className="preview-link" onClick={() => setPreviewOpen(true)}><Icon name="eye" /> Preview first page</button>
            </section>

            <footer className="builder-footer">
              <div><span>Ready to generate</span><strong>{summary}</strong></div>
              {generating && <div className="progress"><span style={{ width: `${progress}%` }} /><p>Generating… {progress}%</p></div>}
              <button className="primary-button" disabled={generating || noData || (grouping === "Department" && !selectedDepartments.length)} onClick={() => setGenerating(true)}>{generating ? "Generating…" : <><Icon name="download" /> Download</>}</button>
            </footer>
          </section>

          <section className="recent-section">
            <div className="section-heading"><span>Generated files</span><h2>Recent downloads</h2></div>
            <div className="recent-table"><div className="recent-row recent-labels"><span>File name</span><span>Report</span><span>Grouping</span><span>Format</span><span>Date</span><span>Generated by</span><span /></div>{recent.map((item, index) => <div className="recent-row" key={`${item.file}-${index}`}><div><Icon name="file" size={19} /><strong>{item.file}</strong></div><span>{item.report}</span><span>{item.grouping}</span><span className="format-chip">{item.format}</span><span>{item.date}</span><span>{item.person}</span><button onClick={() => setToast(`${item.file} downloaded`)}><Icon name="download" size={19} /></button></div>)}</div>
          </section>
        </div>
      </main>

      {previewOpen && <div className="dialog-wrap"><button className="dialog-scrim" onClick={() => setPreviewOpen(false)} /><section className="preview-dialog"><header><div><span>First page preview</span><h2>{report}</h2></div><button onClick={() => setPreviewOpen(false)}><Icon name="close" /></button></header><div className="paper"><div className="paper-brand"><span>HKBK · SIM Desk</span><b>{format}</b></div><h3>{report}</h3><p>{summary} · Generated for preview</p><div className="paper-total"><span>{grouping === "Month" ? "June 2026" : grouping === "Department" ? selectedDepartments[0] || "Department" : "All records"}</span><strong>₹84,260 total</strong></div><table><thead><tr><th>Inventory ID</th><th>Number</th><th>Department</th><th>Status</th></tr></thead><tbody><tr><td>SIM-0042</td><td>98450 ••• 201</td><td>B.Tech</td><td>Available</td></tr><tr><td>SIM-0038</td><td>99008 ••• 738</td><td>Degree</td><td>Issued</td></tr><tr><td>SIM-0035</td><td>70192 ••• 084</td><td>MBA</td><td>Issued</td></tr></tbody></table><small>Page 1 of 12 · Preview only</small></div></section></div>}
      {toast && <div className="toast"><span><Icon name="check" size={18} /></span><strong>{toast}</strong></div>}
    </div>
  );
}
export default App;
