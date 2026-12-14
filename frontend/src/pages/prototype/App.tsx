import { useEffect, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";

type IconName = "home" | "inventory" | "handover" | "bill" | "report" | "menu" | "close" | "arrow" | "check" | "search" | "filter" | "upload" | "qr" | "alert" | "wifi" | "eye";
function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    home: <><path d="m3 11 9-8 9 8" /><path d="M5 10v10h14V10M9 20v-6h6v6" /></>,
    inventory: <><path d="M4 5h16v15H4zM7 2h10v3M8 9h8M8 13h8" /></>,
    handover: <><path d="M4 7h11M12 4l3 3-3 3M20 17H9M12 14l-3 3 3 3" /></>,
    bill: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" /></>,
    report: <><path d="M5 20V10M12 20V4M19 20v-7" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
    filter: <path d="M3 5h18l-7 8v6l-4 2v-8z" />,
    upload: <><path d="M12 16V4M7 9l5-5 5 5M4 15v5h16v-5" /></>,
    qr: <><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM15 15h2v2h-2zM19 15h2v6h-6v-2" /></>,
    alert: <><path d="M12 3 2 21h20z" /><path d="M12 9v5M12 18h.01" /></>,
    wifi: <><path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 20h.01" /><path d="m3 3 18 18" /></>,
    eye: <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

const navItems: { label: string; icon: IconName }[] = [
  { label: "Home", icon: "home" }, { label: "Inventory", icon: "inventory" }, { label: "Handovers", icon: "handover" }, { label: "Bills", icon: "bill" }, { label: "Reports", icon: "report" },
];
const flows = ["Home → Inventory", "Filters", "Register new", "Issue", "Return", "Transfer and status", "Bills", "Analytics", "Downloads", "Activity"] as const;
type Flow = typeof flows[number];
type DemoState = "Default" | "Empty" | "Loading" | "Error" | "Offline";
type Viewport = "1440" | "1024" | "390";
const routeForFlow: Record<Flow, string> = {
  "Home → Inventory": "/home",
  Filters: "/inventory",
  "Register new": "/inventory/register",
  Issue: "/handovers/issue",
  Return: "/handovers/return",
  "Transfer and status": "/handovers/transfer",
  Bills: "/bills",
  Analytics: "/reports/analytics",
  Downloads: "/reports/downloads",
  Activity: "/reports/activity",
};

function QrCode() {
  const filled = [0,1,2,3,4,6,7,8,10,12,13,14,16,18,20,21,22,23,24,25,27,28,30,32,34,35,36,38,40,41,42,43,44,46,47,48,49,50,52,54,55,56,58,60,62,63,64,65,66,67,68,70,72,74,76,78,80];
  return <div className="demo-qr">{Array.from({ length: 81 }).map((_, index) => <i className={filled.includes(index) ? "filled" : ""} key={index} />)}</div>;
}

function Skeleton() {
  return <div className="state-panel skeleton-state"><div className="skeleton-title" /><div className="skeleton-row"><i /><i /><i /><i /></div>{[1,2,3].map((item) => <div className="skeleton-line" key={item}><i /><i /><i /></div>)}</div>;
}

function App() {
  const [mobileNav, setMobileNav] = useState(false);
  const [flow, setFlow] = useState<Flow>("Home → Inventory");
  const [stage, setStage] = useState(0);
  const [demoState, setDemoState] = useState<DemoState>("Default");
  const [viewport, setViewport] = useState<Viewport>("1440");
  const [reducedMotion, setReducedMotion] = useState(false);
  const [text200, setText200] = useState(false);
  const [toast, setToast] = useState("");
  const [showMasked, setShowMasked] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    function syncRoute() {
      const raw = window.location.hash.replace(/^#/, "") || "/home";
      const [path, queryString = ""] = raw.split("?");
      const params = new URLSearchParams(queryString);
      const routeEntry = (Object.entries(routeForFlow) as [Flow, string][]).find(([, route]) => route === path);
      if (path === "/inventory" && params.has("filter")) {
        setFlow("Home → Inventory");
        setStage(1);
      } else if (routeEntry) {
        setFlow(routeEntry[0]);
        setStage(Number(params.get("step") || 0));
      }
      setDemoState("Default");
      setFiltersOpen(false);
      setMobileNav(false);
    }
    if (!window.location.hash) window.location.hash = "#/home";
    syncRoute();
    window.addEventListener("hashchange", syncRoute);
    return () => window.removeEventListener("hashchange", syncRoute);
  }, []);

  function navigate(nextFlow: Flow, nextStage = 0, path = routeForFlow[nextFlow]) {
    setFlow(nextFlow);
    setStage(nextStage);
    setDemoState("Default");
    setFiltersOpen(false);
    window.location.hash = `#${path}${nextStage ? `?step=${nextStage}` : ""}`;
  }
  function chooseFlow(next: Flow) { navigate(next); }
  function success(message: string) { setToast(message); }
  function next(message?: string) {
    const nextStage = stage + 1;
    setStage(nextStage);
    window.location.hash = `#${routeForFlow[flow]}?step=${nextStage}`;
    if (message) success(message);
  }
  function openFilteredInventory(label: string) {
    setFlow("Home → Inventory");
    setStage(1);
    setToast(`Inventory filtered by ${label}`);
    window.location.hash = `#/inventory?filter=${encodeURIComponent(label.toLowerCase())}`;
  }
  function maskedToggle() { setShowMasked((current) => !current); if (!showMasked) success("Reveal logged in Activity"); }

  function stateContent() {
    if (demoState === "Loading") return <Skeleton />;
    if (demoState === "Empty") return <div className="state-panel centered"><span><Icon name="check" size={30} /></span><h3>Nothing here yet</h3><p>The page explains what will appear and offers one clear next step.</p><button className="secondary-action" onClick={() => setDemoState("Default")}>Return to default</button></div>;
    if (demoState === "Error") return <div className="state-panel centered"><span><Icon name="alert" size={30} /></span><h3>This page couldn’t load</h3><p>Fix: check the connection, then retry without losing entered details.</p><button className="primary-action" onClick={() => { setDemoState("Default"); success("Page restored"); }}>Try again</button></div>;
    if (demoState === "Offline") return <div className="state-panel centered"><span><Icon name="wifi" size={30} /></span><h3>You’re offline</h3><p>Read-only cached information remains visible. Changes resume when the connection returns.</p><button className="secondary-action" onClick={() => setDemoState("Default")}>Check connection</button></div>;
    return null;
  }

  function renderFlow() {
    const forcedState = stateContent();
    if (forcedState) return forcedState;

    if (flow === "Home → Inventory") {
      if (stage === 0) return <><DemoHeader index="01" title="Home" /><div className="demo-copy"><h3>Today at the SIM desk</h3><p>Friday, 13 December. Here’s what needs your attention.</p></div><div className="demo-metrics">{[["128","Available"],["342","Issued"],["9","Needs attention"],["₹84,260","This month’s bill"]].map(([value,label], index) => <button className={index === 0 ? "hot" : ""} onClick={() => openFilteredInventory(label)} key={label}><strong>{value}</strong><span>{label}</span><Icon name="arrow" /></button>)}</div></>;
      return <><DemoHeader index="02" title="Inventory" /><div className="filter-result"><span>Filtered from Home</span><strong>Available</strong><button onClick={() => navigate("Home → Inventory")}><Icon name="close" /> Clear</button></div><DemoTable /><button className="mask-button" onClick={maskedToggle}><Icon name="eye" /> {showMasked ? "Hide" : "Show"} number</button></>;
    }
    if (flow === "Filters") return <><DemoHeader index="02" title="Inventory" /><div className="page-action-row"><div className="demo-search"><Icon name="search" /><span>Search number, ICCID, IMEI, model or employee</span></div><button className="primary-action" onClick={() => navigate("Register new")}>Register new</button></div><div className="filter-row"><span className="chip">B.Tech <Icon name="close" size={16} /></span>{stage > 0 && <span className="chip">Airtel <Icon name="close" size={16} /></span>}<button className="secondary-action" onClick={() => setFiltersOpen(true)}><Icon name="filter" /> Filters <b>{stage > 0 ? 2 : 1}</b></button></div><DemoTable />{filtersOpen && <div className="mini-panel"><header><h3>Filters</h3><button onClick={() => setFiltersOpen(false)}><Icon name="close" /></button></header><label><input type="checkbox" defaultChecked /> B.Tech</label><label><input type="checkbox" defaultChecked /> Airtel</label><label><input type="checkbox" /> Jio</label><button className="primary-action" onClick={() => { setFiltersOpen(false); setStage(1); window.location.hash = "#/inventory?step=1"; success("2 filters applied"); }}>Apply filters</button></div>}</>;
    if (flow === "Register new") {
      if (stage === 0) return <><DemoHeader index="03" title="Register new" /><div className="two-choices"><button onClick={() => next()}><Icon name="inventory" size={34} /><strong>Register new SIM</strong><Icon name="arrow" /></button><button onClick={() => next()}><Icon name="inventory" size={34} /><strong>Register new mobile</strong><Icon name="arrow" /></button></div></>;
      if (stage === 1) return <><DemoHeader index="03" title="SIM details" /><div className="demo-form"><label>SIM or mobile number<input defaultValue="9845018201" /></label><label>ICCID<input defaultValue="89911012000032004567" /></label><label>Operator<input defaultValue="Jio" /></label><button className="primary-action" onClick={() => next("SIM registered")}>Save and create QR <Icon name="arrow" /></button></div></>;
      return <><DemoHeader index="03" title="SIM registered" /><div className="qr-success"><span><Icon name="check" size={28} /></span><strong>SIM-0042</strong><QrCode /><p>Employees scan this QR to fill in their details when they take it</p></div></>;
    }
    if (flow === "Issue") {
      if (stage === 0) return <><DemoHeader index="04" title="Issue" /><p className="demo-note">Available assets only</p><div className="asset-rows">{["SIM-0042","SIM-0038","SIM-0035"].map((id) => <button onClick={() => next()} key={id}><strong>{id}</strong><span>Available</span><Icon name="arrow" /></button>)}</div></>;
      if (stage === 1) return <><DemoHeader index="04" title="Open handover" /><QrWait text="Waiting for the employee to scan" /><button className="secondary-action" onClick={() => next()}>Simulate employee submit</button></>;
      if (stage === 2) return <><DemoHeader index="04" title="Approve issue" /><ReadOnlyEmployee /><button className="primary-action" onClick={() => next("Handover approved. Asset is Issued.")}>Approve</button></>;
      return <SuccessState title="Asset issued" text="SIM-0042 is now Issued to Rohit Gopalkrishna." onReset={() => navigate("Issue")} />;
    }
    if (flow === "Return") {
      if (stage === 0) return <><DemoHeader index="05" title="Return by employee" /><div className="demo-search"><Icon name="search" /><span>Rohit Gopalkrishna · HKBK-EMP-01842</span></div><button className="primary-action" onClick={() => next()}>Open employee</button></>;
      if (stage === 1) return <><DemoHeader index="05" title="Rohit Gopalkrishna" /><p className="demo-note">Issued assets only</p><div className="check-rows">{["SIM-0038 · Overdue","MOB-0184 · Issued","SIM-0041 · Issued"].map((item) => <label key={item}><input type="checkbox" defaultChecked /><i />{item}</label>)}</div><button className="primary-action" onClick={() => next()}>Open return QR</button></>;
      if (stage === 2) return <><DemoHeader index="05" title="Open return" /><QrWait text="Waiting for Rohit to scan and confirm" /><button className="secondary-action" onClick={() => next()}>Simulate confirmation</button></>;
      if (stage === 3) return <><DemoHeader index="05" title="Approve return" /><div className="read-only"><span>Assets</span><strong>SIM-0038, MOB-0184, SIM-0041</strong><span>Condition</span><strong>Good</strong></div><button className="primary-action" onClick={() => next("Return approved. Assets are Available.")}>Approve return</button></>;
      return <SuccessState title="All returned" text="The selected assets are now Available." onReset={() => navigate("Return")} />;
    }
    if (flow === "Bills") {
      if (stage === 0) return <><DemoHeader index="07" title="Bills" /><button className="demo-dropzone" onClick={() => next()}><Icon name="upload" size={34} /><strong>Drop the bill file or choose one</strong><span>PDF, Excel or CSV</span></button></>;
      if (stage === 1) return <><DemoHeader index="07" title="Bill ready" /><div className="file-ready"><Icon name="check" /><div><strong>HKBK_Jio_December_2026.csv</strong><span>42 lines read · columns detected</span></div></div><button className="primary-action" onClick={() => next("42 lines compared")}>Compare with inventory</button></>;
      return <><DemoHeader index="07" title="Comparison results" /><div className="result-tabs"><b>Matched 34</b><b>Unmatched 3</b><b className="active">Exceptions 5</b></div><DemoTable /></>;
    }
    if (flow === "Analytics") return <><DemoHeader index="08" title="Analytics" /><div className="analytics-controls"><button onClick={() => setStage(stage ? 0 : 1)}>{stage ? "This year" : "Last 3 months"}</button><button onClick={() => setStage(stage ? 0 : 1)}>{stage ? "Month" : "Department"}</button></div><div className="mini-metrics"><strong>₹{stage ? "92,340" : "84,260"}</strong><span>Monthly spend</span><strong>{stage ? "11" : "14"}</strong><span>Idle but billed · For review</span></div><div className="mini-chart">{[72,84,59,91,66].map((value,index) => <button style={{ height: `${value * 2}px` }} onClick={() => setStage(2)} key={index}><span>{["PU","Degree","B.Tech","MBA","BBA"][index]}</span></button>)}</div><div className="drill-label">{stage === 2 ? "Drilled to employees in the selected department" : "Select a bar to drill down"}</div></>;
    if (flow === "Downloads") {
      if (stage === 0) return <><DemoHeader index="09" title="Download a report" /><div className="simple-list">{["Complete SIM inventory","Mobile device inventory","Employee allocation","Monthly bill comparison"].map((item) => <button onClick={() => next()} key={item}>{item}<Icon name="arrow" /></button>)}</div></>;
      if (stage === 1) return <><DemoHeader index="09" title="Group and range" /><div className="three-choices">{["None","Month","Department"].map((item) => <button onClick={() => next()} key={item}>{item}</button>)}</div><div className="demo-form"><label>From<input defaultValue="Jun 2026" /></label><label>To<input defaultValue="Nov 2026" /></label></div></>;
      if (stage === 2) return <><DemoHeader index="09" title="Format" /><div className="three-choices">{["PDF","Excel (.xlsx)","CSV"].map((item) => <button onClick={() => next("Report file is ready")} key={item}>{item}</button>)}</div><p className="live-summary">6 months, 5 departments, 248 rows</p></>;
      return <SuccessState title="File ready" text="complete_sim_inventory_month.pdf" onReset={() => navigate("Downloads")} />;
    }
    if (flow === "Transfer and status") {
      if (stage === 0) return <><DemoHeader index="06" title="Transfer and status" /><p className="demo-note">Issued assets only</p><div className="asset-rows">{["SIM-0038 · Rohit Gopalkrishna", "MOB-0184 · Sanjana Krishnamurthy"].map((item) => <button onClick={() => next()} key={item}><strong>{item}</strong><span>Issued</span><Icon name="arrow" /></button>)}</div></>;
      if (stage === 1) return <><DemoHeader index="06" title="Current holder release" /><QrWait text="Waiting for the current holder to confirm release" /><button className="secondary-action" onClick={() => next()}>Confirm QR 1</button></>;
      if (stage === 2) return <><DemoHeader index="06" title="New employee receives" /><QrWait text="Waiting for the new employee to scan QR 2" /><button className="secondary-action" onClick={() => next()}>Submit employee form</button></>;
      if (stage === 3) return <><DemoHeader index="06" title="Approve transfer" /><ReadOnlyEmployee /><button className="primary-action" onClick={() => next("Transfer approved and recorded")}>Approve transfer</button></>;
      return <SuccessState title="Transfer complete" text="The previous holder remains in asset history." onReset={() => navigate("Transfer and status")} />;
    }
    if (flow === "Activity") return <><DemoHeader index="10" title="Activity" /><div className="demo-search"><Icon name="search" /><span>Search asset, detail or person</span></div><div className="activity-demo">{[["Today, 12:20 PM","Transferred","SIM-0038 · 99008 ••• 738"],["Today, 12:06 PM","Returned","MOB-0184 · 356938•••••2841"],["Today, 11:42 AM","Asset issued","SIM-0042 · 98450 ••• 201"]].map((row) => <button onClick={() => success(`${row[1]} entry opened`)} key={row[0]}>{row.map((cell) => <span key={cell}>{cell}</span>)}<Icon name="arrow" /></button>)}</div></>;
  }

  const activeNav = flow === "Home → Inventory" && stage === 0 ? "Home" : ["Filters", "Register new"].includes(flow) || (flow === "Home → Inventory" && stage > 0) ? "Inventory" : ["Issue", "Return", "Transfer and status"].includes(flow) ? "Handovers" : flow === "Bills" ? "Bills" : "Reports";
  const layerName = `Prototype / ${flow} / ${demoState} / ${viewport}${reducedMotion ? " / Reduced motion" : ""}`;
  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
        <div className="brand"><img src={logo} alt="HKBK Group of Institutions" /><span>SIM Desk</span></div>
        <button className="mobile-close" onClick={() => setMobileNav(false)}><Icon name="close" /></button>
        <nav>{navItems.map((item) => {
          const destination: Record<string, Flow> = { Home: "Home → Inventory", Inventory: "Filters", Handovers: "Issue", Bills: "Bills", Reports: "Analytics" };
          return <button className={item.label === activeNav ? "nav-item active" : "nav-item"} onClick={() => navigate(destination[item.label])} key={item.label}><Icon name={item.icon} />{item.label}</button>;
        })}</nav>
        <div className="sidebar-foot"><span className="live-dot" /><div><strong>Prototype ready</strong><small>All flows connected</small></div></div>
      </aside>
      {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} />}

      <main>
        <header className="topbar"><button className="menu-button" onClick={() => setMobileNav(true)}><Icon name="menu" /></button><div className="breadcrumb">{activeNav} / {flow}</div><button className="operator" onClick={() => success("Signed in as Operator desk")}><span>OP</span><div><strong>Operator desk</strong><small>All activity is logged</small></div></button></header>
        <div className="page">
          <section className="page-head"><div><span>11</span><h1>Prototype</h1><p>Connected flows, honest states and responsive handoff.</p></div></section>

          <section className="prototype-toolbar" data-layer="Prototype/Controls">
            <label>Flow<select value={flow} onChange={(event) => chooseFlow(event.target.value as Flow)}>{flows.map((item) => <option key={item}>{item}</option>)}</select></label>
            <label>State<select value={demoState} onChange={(event) => setDemoState(event.target.value as DemoState)}>{["Default","Empty","Loading","Error","Offline"].map((item) => <option key={item}>{item}</option>)}</select></label>
            <div><span>Viewport</span><div className="viewport-switch">{(["1440","1024","390"] as Viewport[]).map((item) => <button className={viewport === item ? "active" : ""} onClick={() => setViewport(item)} key={item}>{item}</button>)}</div></div>
            <label className="toggle-label"><input type="checkbox" checked={reducedMotion} onChange={(event) => setReducedMotion(event.target.checked)} /><i />Reduced motion</label>
            <label className="toggle-label"><input type="checkbox" checked={text200} onChange={(event) => setText200(event.target.checked)} /><i />200% text</label>
          </section>

          <div className="layer-name"><span>Named layer</span><code>{layerName}</code></div>
          <section className={`prototype-stage viewport-${viewport} ${reducedMotion ? "reduce-motion" : ""} ${text200 ? "text-200" : ""}`} data-layer={layerName}>
            <div className="prototype-screen" key={`${flow}-${stage}-${demoState}`} data-layer={`${flow}/Stage-${stage + 1}/${demoState}`}>
              {["Issue", "Return", "Transfer and status"].includes(flow) && <nav className="flow-links" aria-label="Handover pages"><button className={flow === "Issue" ? "active" : ""} onClick={() => navigate("Issue")}>Issue</button><button className={flow === "Return" ? "active" : ""} onClick={() => navigate("Return")}>Return</button><button className={flow === "Transfer and status" ? "active" : ""} onClick={() => navigate("Transfer and status")}>Transfer</button></nav>}
              {["Analytics", "Downloads", "Activity"].includes(flow) && <nav className="flow-links" aria-label="Report pages"><button className={flow === "Analytics" ? "active" : ""} onClick={() => navigate("Analytics")}>Analytics</button><button className={flow === "Downloads" ? "active" : ""} onClick={() => navigate("Downloads")}>Downloads</button><button className={flow === "Activity" ? "active" : ""} onClick={() => navigate("Activity")}>Activity</button></nav>}
              {renderFlow()}
            </div>
          </section>

          <section className="qa-section" data-layer="Prototype/QA checklist">
            <div><span>Handoff checks</span><h2>QA passed</h2></div>
            <div className="qa-grid">
              {["Pure white backgrounds","Nothing under 16px · body 18px","Inputs 60px · buttons 56px","200% text wraps without clipping","Issue shows only Available","Return shows only Issued","One primary action per page","No role selector","Masked values · logged Show","Named layers for handoff"].map((item) => <div key={item}><span><Icon name="check" size={16} /></span>{item}</div>)}
            </div>
          </section>
        </div>
      </main>
      {toast && <div className="toast"><span><Icon name="check" size={18} /></span><strong>{toast}</strong></div>}
    </div>
  );
}

function DemoHeader({ index, title }: { index: string; title: string }) {
  return <header className="demo-header"><span>{index}</span><h2>{title}</h2><button aria-label="Go to Home" onClick={() => { window.location.hash = "#/home"; }}><Icon name="home" /></button></header>;
}
function DemoTable() {
  return <div className="demo-table">{[["SIM-0042","98450 ••• 201","Engineering Department","Available"],["SIM-0038","99008 ••• 738","Dr. Narayanaswamy Krishnamurthy","Available"],["SIM-0035","70192 ••• 084","Computer Science and Engineering","Available"]].map((row) => <div key={row[0]}>{row.map((cell) => <span key={cell}>{cell}</span>)}</div>)}</div>;
}
function QrWait({ text }: { text: string }) {
  return <div className="qr-wait"><QrCode /><div className="demo-ring"><strong>09:42</strong><span>remaining</span></div><p>{text}</p></div>;
}
function ReadOnlyEmployee() {
  return <div className="read-only"><span>Name</span><strong>Rohit Gopalkrishna</strong><span>Employee ID</span><strong>HKBK-EMP-01842</strong><span>Department</span><strong>Engineering Department</strong><span>Designation</span><strong>Assistant Professor</strong></div>;
}
function SuccessState({ title, text, onReset }: { title: string; text: string; onReset: () => void }) {
  return <div className="state-panel centered"><span><Icon name="check" size={30} /></span><h3>{title}</h3><p>{text}</p><button className="secondary-action" onClick={onReset}>Start again</button></div>;
}
export default App;
