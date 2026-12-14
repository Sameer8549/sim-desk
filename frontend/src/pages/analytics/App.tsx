import { useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";

type IconName = "home" | "inventory" | "handover" | "bill" | "report" | "menu" | "close" | "info" | "download" | "arrow" | "check" | "back";
function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    home: <><path d="m3 11 9-8 9 8" /><path d="M5 10v10h14V10M9 20v-6h6v6" /></>,
    inventory: <><path d="M4 5h16v15H4zM7 2h10v3M8 9h8M8 13h8" /></>,
    handover: <><path d="M4 7h11M12 4l3 3-3 3M20 17H9M12 14l-3 3 3 3" /></>,
    bill: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" /></>,
    report: <><path d="M5 20V10M12 20V4M19 20v-7" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7h.01" /></>,
    download: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 19h16" /></>,
    arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    back: <><path d="M19 12H5M10 7l-5 5 5 5" /></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

const navItems: { label: string; icon: IconName }[] = [
  { label: "Home", icon: "home" }, { label: "Inventory", icon: "inventory" }, { label: "Handovers", icon: "handover" }, { label: "Bills", icon: "bill" }, { label: "Reports", icon: "report" },
];
type Period = "This month" | "Last month" | "Last 3 months" | "This year" | "Custom";
type ViewBy = "Month" | "Department";
type ChartView = "Spend" | "Idle but billed" | "Allocation" | "Returns";
type DrillLevel = "summary" | "employees" | "assets";
type Datum = { label: string; value: number; secondary?: number; noBill?: boolean };

const monthData: Record<ChartView, Datum[]> = {
  Spend: [{ label: "Sep", value: 72 }, { label: "Oct", value: 79 }, { label: "Nov", value: 84 }, { label: "Dec", value: 0, noBill: true }],
  "Idle but billed": [{ label: "Sep", value: 12 }, { label: "Oct", value: 9 }, { label: "Nov", value: 14 }, { label: "Dec", value: 0, noBill: true }],
  Allocation: [{ label: "Sep", value: 68, secondary: 23 }, { label: "Oct", value: 71, secondary: 21 }, { label: "Nov", value: 74, secondary: 20 }, { label: "Dec", value: 0, noBill: true }],
  Returns: [{ label: "Sep", value: 18 }, { label: "Oct", value: 25 }, { label: "Nov", value: 21 }, { label: "Dec", value: 0, noBill: true }],
};
const departmentData: Record<ChartView, Datum[]> = {
  Spend: [{ label: "Engineering", value: 31 }, { label: "Degree", value: 23 }, { label: "MBA", value: 18 }, { label: "BBA", value: 15 }, { label: "PU", value: 13 }],
  "Idle but billed": [{ label: "Engineering", value: 14 }, { label: "Degree", value: 8 }, { label: "MBA", value: 5 }, { label: "BBA", value: 4 }, { label: "PU", value: 3 }],
  Allocation: [{ label: "Engineering", value: 82, secondary: 12 }, { label: "Degree", value: 76, secondary: 18 }, { label: "MBA", value: 71, secondary: 22 }, { label: "BBA", value: 68, secondary: 25 }, { label: "PU", value: 61, secondary: 31 }],
  Returns: [{ label: "Engineering", value: 28 }, { label: "Degree", value: 22 }, { label: "MBA", value: 18 }, { label: "BBA", value: 15 }, { label: "PU", value: 12 }],
};
const summaryRows = [
  { name: "Engineering Department", spend: "₹26,121", issued: "82%", idle: "14", returns: "28", trend: "+8.4%" },
  { name: "Degree", spend: "₹19,380", issued: "76%", idle: "8", returns: "22", trend: "+2.1%" },
  { name: "MBA", spend: "₹15,167", issued: "71%", idle: "5", returns: "18", trend: "−1.4%" },
  { name: "BBA", spend: "₹12,639", issued: "68%", idle: "4", returns: "15", trend: "+0.8%" },
  { name: "PU", spend: "₹10,953", issued: "61%", idle: "3", returns: "12", trend: "−3.0%" },
];
const employeeRows = [
  { name: "Rohit Gopalkrishna", spend: "₹2,394", issued: "3 assets", idle: "1", returns: "0", trend: "+₹399" },
  { name: "Meera Narayan", spend: "₹1,247", issued: "2 assets", idle: "0", returns: "1", trend: "−₹100" },
  { name: "Sanjana Krishnamurthy", spend: "₹998", issued: "2 assets", idle: "1", returns: "1", trend: "+₹249" },
];
const assetRows = [
  { name: "SIM-0038 · 99008 ••• 738", spend: "₹471", issued: "Issued", idle: "Quiet", returns: "—", trend: "+₹72" },
  { name: "MOB-0184 · Motorola Edge 50 Fusion", spend: "₹399", issued: "Issued", idle: "Active", returns: "—", trend: "₹0" },
  { name: "SIM-0041 · 98450 ••• 201", spend: "₹299", issued: "Issued", idle: "Active", returns: "—", trend: "−₹50" },
];

function App() {
  const [mobileNav, setMobileNav] = useState(false);
  const [period, setPeriod] = useState<Period>("Last 3 months");
  const [viewBy, setViewBy] = useState<ViewBy>("Department");
  const [compare, setCompare] = useState(false);
  const [chartView, setChartView] = useState<ChartView>("Spend");
  const [selectedDatum, setSelectedDatum] = useState("");
  const [drill, setDrill] = useState<DrillLevel>("summary");
  const [drillName, setDrillName] = useState("");
  const [infoOpen, setInfoOpen] = useState("");
  const [inventoryOpen, setInventoryOpen] = useState(false);
  const [toast, setToast] = useState("");

  const data = viewBy === "Month" ? monthData[chartView] : departmentData[chartView];
  const maxValue = Math.max(...data.map((item) => item.value), 1);
  const needsMoreBills = period === "This month" || period === "Last month";
  const periodFactor = period === "This year" ? 1.13 : period === "This month" ? 1.04 : period === "Last month" ? .96 : period === "Custom" ? .89 : 1;
  const tableRows = drill === "assets" ? assetRows : drill === "employees" ? employeeRows : summaryRows;
  const filteredRows = selectedDatum && drill === "summary" ? tableRows.filter((row) => row.name.startsWith(selectedDatum) || selectedDatum.length <= 3) : tableRows;
  const headline = chartView === "Spend" ? "Engineering spent 31% of the total in November." : chartView === "Idle but billed" ? "14 billed SIMs had no recorded usage in November. For review only." : chartView === "Allocation" ? "74% of inventory was issued in November." : "Engineering completed 28 returns in the selected period.";

  function selectDatum(item: Datum) {
    if (item.noBill) { setSelectedDatum(item.label); return; }
    setSelectedDatum(item.label);
    if (viewBy === "Department") { setDrill("employees"); setDrillName(item.label === "Engineering" ? "Engineering Department" : item.label); }
  }
  function drillRow(name: string) {
    if (drill === "summary") { setDrill("employees"); setDrillName(name); }
    else if (drill === "employees") { setDrill("assets"); setDrillName(name); }
  }
  function goBack() { if (drill === "assets") setDrill("employees"); else { setDrill("summary"); setDrillName(""); } }
  function notify(message: string) { setToast(message); window.setTimeout(() => setToast(""), 2400); }
  const changeText = (value: string) => needsMoreBills ? "Needs more bills" : compare ? `${value} vs previous period` : `${value} vs previous period`;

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
        <header className="topbar"><button className="menu-button" onClick={() => setMobileNav(true)}><Icon name="menu" /></button><div className="breadcrumb">Reports / Analytics</div><div className="operator"><span>OP</span><div><strong>Operator desk</strong><small>HKBK campus</small></div></div></header>
        <div className="page">
          <section className="page-head"><div><span>08</span><h1>Reports</h1><p>Use billed and inventory data to guide review.</p></div></section>
          <div className="report-tabs">{["Analytics", "Downloads", "Activity"].map((tab) => <button className={tab === "Analytics" ? "active" : ""} key={tab}>{tab}</button>)}</div>

          <section className="control-bar">
            <label>Period<select value={period} onChange={(event) => { setPeriod(event.target.value as Period); setSelectedDatum(""); }}><option>This month</option><option>Last month</option><option>Last 3 months</option><option>This year</option><option>Custom</option></select></label>
            {period === "Custom" && <div className="custom-dates"><label>From<input type="month" defaultValue="2026-09" /></label><label>To<input type="month" defaultValue="2026-11" /></label></div>}
            <div className="control-group"><span>View by</span><div className="segment">{(["Month", "Department"] as ViewBy[]).map((item) => <button className={viewBy === item ? "active" : ""} onClick={() => { setViewBy(item); setDrill("summary"); setSelectedDatum(""); }} key={item}>{item}</button>)}</div></div>
            <div className="control-group compare-control"><span>Compare</span><button className={compare ? "toggle on" : "toggle"} onClick={() => setCompare((current) => !current)} aria-pressed={compare}><i />{compare ? "Previous period" : "Off"}</button></div>
          </section>
          <p className="updated-line">Updated 3 minutes ago. Based on bills for Sep to Nov.</p>

          <section className="headline-grid">
            <article><button onClick={() => setInfoOpen(infoOpen === "spend" ? "" : "spend")}><Icon name="info" size={19} /></button><span>Monthly spend</span><strong>₹{Math.round(84260 * periodFactor).toLocaleString("en-IN")}</strong><small>{changeText("+6.7%")}</small>{infoOpen === "spend" && <p>Total actual charges in uploaded bills for the selected period.</p>}</article>
            <article><button onClick={() => setInfoOpen(infoOpen === "cost" ? "" : "cost")}><Icon name="info" size={19} /></button><span>Cost per issued SIM</span><strong>₹{Math.round(246 * periodFactor)}</strong><small>{changeText("+₹12")}</small>{infoOpen === "cost" && <p>Total SIM charges divided by the average number of issued SIMs.</p>}</article>
            <article><button onClick={() => setInfoOpen(infoOpen === "idle" ? "" : "idle")}><Icon name="info" size={19} /></button><span>Idle but still billed</span><strong>{Math.round(14 * periodFactor)}</strong><small>{needsMoreBills ? "Needs more bills" : "−3 vs previous period · For review only"}</small>{infoOpen === "idle" && <p>Billed SIMs with no recorded usage signal. This never changes status automatically.</p>}</article>
            <article><button onClick={() => setInfoOpen(infoOpen === "allocation" ? "" : "allocation")}><Icon name="info" size={19} /></button><span>Issued / available / overdue</span><strong className="triple">74% <b>20%</b> <em>6%</em></strong><small>{changeText("+2.1% issued")}</small>{infoOpen === "allocation" && <p>Current inventory status as a percent of all active assets.</p>}</article>
          </section>

          <section className="chart-section">
            <div className="chart-tools"><div className="chart-switcher">{(["Spend", "Idle but billed", "Allocation", "Returns"] as ChartView[]).map((item) => <button className={chartView === item ? "active" : ""} onClick={() => { setChartView(item); setSelectedDatum(""); }} key={item}>{item}</button>)}</div><button className="download-button" onClick={() => notify(`${chartView} chart downloaded`)}><Icon name="download" /> Download</button></div>
            <p className="chart-sentence">{headline}</p>

            {chartView !== "Returns" ? <div className="bar-chart">
              {data.map((item) => <button className={`${selectedDatum === item.label ? "selected" : ""} ${item.noBill ? "no-bill" : ""}`} onClick={() => selectDatum(item)} key={item.label}>
                <span className="bar-value">{item.noBill ? "No bill uploaded" : chartView === "Spend" ? `₹${item.value}k` : `${item.value}${chartView === "Allocation" ? "%" : ""}`}</span>
                <span className="bar-space"><i style={{ height: item.noBill ? 0 : `${Math.max(8, item.value / maxValue * 100)}%` }} />{compare && !item.noBill && <b style={{ height: `${Math.max(6, item.value / maxValue * 82)}%` }} />}</span>
                <strong>{item.label}</strong>
              </button>)}
            </div> : <div className="line-chart">
              <svg viewBox="0 0 800 270" role="img" aria-label="Returns over selected period"><path d="M60 220H760M60 160H760M60 100H760M60 40H760" className="grid" /><polyline points={data.map((item, index) => `${90 + index * (650 / Math.max(1, data.length - 1))},${235 - item.value / maxValue * 185}`).join(" ")} /><g>{data.map((item, index) => <g className={selectedDatum === item.label ? "selected" : ""} onClick={() => selectDatum(item)} key={item.label}><circle cx={90 + index * (650 / Math.max(1, data.length - 1))} cy={235 - item.value / maxValue * 185} r="8" /><text x={90 + index * (650 / Math.max(1, data.length - 1))} y={218 - item.value / maxValue * 185}>{item.noBill ? "No bill" : item.value}</text><text className="axis-label" x={90 + index * (650 / Math.max(1, data.length - 1))} y="260">{item.label}</text></g>)}</g></svg>
            </div>}
            {selectedDatum && <div className="active-filter"><span>Table filtered by <strong>{selectedDatum}</strong></span><button onClick={() => { setSelectedDatum(""); if (drill !== "summary") goBack(); }}><Icon name="close" size={16} /> Clear</button></div>}
          </section>

          <section className="data-section">
            <div className="table-head"><div>{drill !== "summary" && <button className="back-button" onClick={goBack}><Icon name="back" size={18} /> Back</button>}<span>{drill === "summary" ? "Same view as chart" : drill === "employees" ? drillName : `${drillName} · Assets`}</span><h2>{drill === "summary" ? `${viewBy} details` : drill === "employees" ? "Employees" : "SIMs and mobiles"}</h2></div><button className="inventory-button" onClick={() => setInventoryOpen(true)}>View in Inventory <Icon name="arrow" /></button></div>
            <div className="data-table"><div className="data-row data-labels"><span>{drill === "summary" ? viewBy : drill === "employees" ? "Employee" : "Asset"}</span><span>Spend</span><span>{drill === "assets" ? "Status" : "Issued"}</span><span>Idle billed</span><span>Returns</span><span>Change</span><span /></div>{filteredRows.map((row) => <button className="data-row" onClick={() => drillRow(row.name)} key={row.name}><strong>{row.name}</strong><span className="mono">{row.spend}</span><span>{row.issued}</span><span>{row.idle}</span><span>{row.returns}</span><span className="mono">{needsMoreBills ? "Needs more bills" : row.trend}</span><Icon name="arrow" size={19} /></button>)}</div>
            <p className="review-note">Any potential savings shown in this report are <strong>For review</strong>. Verify each record before taking action.</p>
          </section>
        </div>
      </main>

      {inventoryOpen && <><button className="drawer-scrim" onClick={() => setInventoryOpen(false)} /><aside className="inventory-drawer"><header><div><span>Inventory</span><h2>Filtered records</h2></div><button onClick={() => setInventoryOpen(false)}><Icon name="close" /></button></header><p>The Analytics filters were carried into Inventory.</p><div className="filter-chips"><span>{period}</span><span>{viewBy}</span>{drillName && <span>{drillName}</span>}{selectedDatum && <span>{selectedDatum}</span>}</div><div className="inventory-preview">{assetRows.map((row) => <div key={row.name}><strong>{row.name}</strong><span>{row.issued}</span></div>)}</div></aside></>}
      {toast && <div className="toast"><span><Icon name="check" size={18} /></span><strong>{toast}</strong></div>}
    </div>
  );
}
export default App;
