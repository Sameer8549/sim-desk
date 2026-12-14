import { useEffect, useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";

type IconName = "home" | "inventory" | "handover" | "bill" | "report" | "menu" | "close" | "search" | "sim" | "mobile" | "arrow" | "check" | "clock" | "alert" | "phone" | "refresh";
function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    home: <><path d="m3 11 9-8 9 8" /><path d="M5 10v10h14V10M9 20v-6h6v6" /></>,
    inventory: <><path d="M4 5h16v15H4zM7 2h10v3M8 9h8M8 13h8" /></>,
    handover: <><path d="M4 7h11M12 4l3 3-3 3M20 17H9M12 14l-3 3 3 3" /></>,
    bill: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" /></>,
    report: <><path d="M5 20V10M12 20V4M19 20v-7" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
    sim: <><rect x="5" y="2" width="14" height="20" rx="1" /><path d="m9 2 6 6v5H9zM9 17h6" /></>,
    mobile: <><rect x="6" y="2" width="12" height="20" rx="2" /><path d="M10 5h4M11 18h2" /></>,
    arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    alert: <><path d="M12 3 2 21h20z" /><path d="M12 9v5M12 18h.01" /></>,
    phone: <path d="M6 3h4l2 5-3 2c1 3 2 4 5 5l2-3 5 2v4c0 2-2 3-4 3C9 20 4 15 3 7c0-2 1-4 3-4Z" />,
    refresh: <><path d="M20 7h-6V1M4 17h6v6" /><path d="M20 7a9 9 0 0 0-15-3M4 17a9 9 0 0 0 15 3" /></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

const navItems: { label: string; icon: IconName }[] = [
  { label: "Home", icon: "home" }, { label: "Inventory", icon: "inventory" }, { label: "Handovers", icon: "handover" }, { label: "Bills", icon: "bill" }, { label: "Reports", icon: "report" },
];

type ReturnStatus = "On time" | "Due soon" | "Overdue" | "Not responding" | "Unreturned";
type Holding = { id: string; type: "SIM" | "Mobile"; label: string; issueDate: string; dueDate: string; days: string; status: ReturnStatus; quiet?: boolean };
const initialHoldings: Holding[] = [
  { id: "SIM-0038", type: "SIM", label: "99008 ••• 738 · Airtel", issueDate: "04 Oct 2026", dueDate: "04 Dec 2026", days: "70 days", status: "Not responding", quiet: true },
  { id: "MOB-0184", type: "Mobile", label: "Motorola Edge 50 Fusion", issueDate: "16 Oct 2026", dueDate: "09 Dec 2026", days: "58 days", status: "Overdue" },
  { id: "SIM-0041", type: "SIM", label: "98450 ••• 201 · Jio", issueDate: "28 Nov 2026", dueDate: "20 Dec 2026", days: "15 days", status: "On time" },
];

const people = [
  { name: "Rohit G", fullName: "Rohit Gopalkrishna", id: "HKBK-EMP-01842", department: "Engineering Department", count: 3 },
  { name: "Ananya V", fullName: "Ananya Venkatesh", id: "HKBK-EMP-01207", department: "Degree", count: 0 },
  { name: "Sanjana K", fullName: "Sanjana Krishnamurthy", id: "HKBK-EMP-00991", department: "MBA", count: 2 },
];

type DialogState = "waiting" | "scanned" | "filled" | "rejected" | "expired";
function QrCode() {
  const filled = [0,1,2,3,4,6,7,8,10,12,13,14,16,18,20,21,22,23,24,25,27,28,30,32,34,35,36,38,40,41,42,43,44,46,47,48,49,50,52,54,55,56,58,60,62,63,64,65,66,67,68,70,72,74,76,78,80];
  return <div className="qr">{Array.from({ length: 81 }).map((_, index) => <i className={filled.includes(index) ? "filled" : ""} key={index} />)}</div>;
}
function formatTime(seconds: number) { return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`; }
function StatusChip({ status }: { status: ReturnStatus }) {
  const tone = status === "On time" ? "mint" : status === "Unreturned" ? "pink" : "orange";
  return <span className={`status-chip ${tone}`}><i />{status}</span>;
}

function App() {
  const [mobileNav, setMobileNav] = useState(false);
  const [mode, setMode] = useState<"By employee" | "By asset">("By employee");
  const [query, setQuery] = useState("");
  const [person, setPerson] = useState(people[0]);
  const [holdings, setHoldings] = useState(initialHoldings);
  const [selected, setSelected] = useState<string[]>([]);
  const [condition, setCondition] = useState<"Good" | "Damaged">("Good");
  const [damageReason, setDamageReason] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogState, setDialogState] = useState<DialogState>("waiting");
  const [seconds, setSeconds] = useState(600);
  const [toast, setToast] = useState("");
  const [actionItem, setActionItem] = useState<Holding | null>(null);
  const [actionMode, setActionMode] = useState("");
  const [actionReason, setActionReason] = useState("");
  const [exitOpen, setExitOpen] = useState(false);

  const searchResults = useMemo(() => {
    if (!query.trim()) return people;
    const text = query.toLowerCase();
    return people.filter((item) => `${item.name} ${item.fullName} ${item.id} ${item.department}`.toLowerCase().includes(text));
  }, [query]);

  useEffect(() => {
    if (!dialogOpen || dialogState !== "waiting") return;
    const tick = window.setInterval(() => setSeconds((current) => {
      if (current <= 1) { window.clearInterval(tick); setDialogState("expired"); return 0; }
      return current - 1;
    }), 1000);
    const scan = window.setTimeout(() => setDialogState("scanned"), 3500);
    return () => { window.clearInterval(tick); window.clearTimeout(scan); };
  }, [dialogOpen, dialogState]);

  useEffect(() => {
    if (dialogState !== "scanned") return;
    const timer = window.setTimeout(() => setDialogState("filled"), 1600);
    return () => window.clearTimeout(timer);
  }, [dialogState]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function selectPerson(next: typeof people[number]) {
    setPerson(next);
    setQuery("");
    setSelected([]);
    setHoldings(next.count === 0 ? [] : next.name === "Rohit G" ? initialHoldings : initialHoldings.slice(1));
  }

  function toggleHolding(id: string) {
    setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  function openReturn() {
    if (!selected.length || (condition === "Damaged" && !damageReason.trim())) return;
    setDialogState("waiting");
    setSeconds(600);
    setDialogOpen(true);
  }

  function approveReturn() {
    setHoldings((current) => current.filter((item) => !selected.includes(item.id)));
    setSelected([]);
    setDialogOpen(false);
    setToast(condition === "Damaged" ? "Return approved. Assets marked Damaged." : "Return approved. Assets are now Available.");
    setCondition("Good");
    setDamageReason("");
  }

  function resetQr() { setSeconds(600); setDialogState("waiting"); }

  function completeAction(message: string) {
    setToast(message);
    setActionItem(null);
    setActionMode("");
    setActionReason("");
  }

  const overdueCount = holdings.filter((item) => ["Overdue", "Not responding", "Unreturned"].includes(item.status)).length;
  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
        <div className="brand"><img src={logo} alt="HKBK Group of Institutions" /><span>SIM Desk</span></div>
        <button className="mobile-close" onClick={() => setMobileNav(false)} aria-label="Close menu"><Icon name="close" /></button>
        <nav>{navItems.map((item) => <button className={item.label === "Handovers" ? "nav-item active" : "nav-item"} key={item.label}><Icon name={item.icon} />{item.label}</button>)}</nav>
        <div className="sidebar-foot"><span className="live-dot" /><div><strong>System online</strong><small>Last sync just now</small></div></div>
      </aside>
      {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} aria-label="Close menu" />}

      <main>
        <header className="topbar"><button className="menu-button" onClick={() => setMobileNav(true)}><Icon name="menu" /></button><div className="breadcrumb">Handovers / Return</div><div className="operator"><span>OP</span><div><strong>Operator desk</strong><small>HKBK campus</small></div></div></header>
        <div className="page">
          <section className="page-head"><div><span>05</span><h1>Handovers</h1><p>Start with the person and return only what they bring back.</p></div></section>
          <div className="main-tabs">{["Issue", "Return", "Transfer"].map((tab) => <button className={tab === "Return" ? "active" : ""} key={tab}>{tab}</button>)}</div>

          <div className="mode-tabs"><button className={mode === "By employee" ? "active" : ""} onClick={() => setMode("By employee")}>By employee</button><button className={mode === "By asset" ? "active" : ""} onClick={() => setMode("By asset")}>By asset</button></div>

          <section className="search-section">
            <label className="search-field"><Icon name="search" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={mode === "By employee" ? "Search a name or employee ID" : "Search inventory ID, number or IMEI"} /></label>
            {query && <div className="search-results">
              {mode === "By employee" ? searchResults.map((result) => <button onClick={() => selectPerson(result)} key={result.id}><span className="avatar">{result.name.split(" ").map((part) => part[0]).join("")}</span><div><strong>{result.fullName}</strong><small>{result.id} · {result.department}</small></div><b>{result.count} {result.count === 1 ? "item" : "items"}</b><Icon name="arrow" /></button>) :
                holdings.filter((item) => `${item.id} ${item.label}`.toLowerCase().includes(query.toLowerCase())).map((item) => <button onClick={() => { setQuery(""); setSelected([item.id]); }} key={item.id}><span className="avatar"><Icon name={item.type === "SIM" ? "sim" : "mobile"} /></span><div><strong>{item.id}</strong><small>{item.label} · Held by {person.name}</small></div><b>Issued</b><Icon name="arrow" /></button>)}
            </div>}
          </section>

          <section className="employee-panel">
            <header>
              <div className="person"><span className="avatar large">RG</span><div><span className="eyebrow">Current holder</span><h2>{person.fullName}</h2><p>{person.id} · {person.department}</p></div></div>
              <button className="exit-button" onClick={() => setExitOpen(true)}>Exit view <Icon name="arrow" /></button>
            </header>

            {holdings.length ? <>
              <div className="summary-line"><strong>{person.name} holds {holdings.length} {holdings.length === 1 ? "item" : "items"}, {overdueCount} overdue</strong><span>No-dues {overdueCount ? "on hold" : "clear"}</span></div>
              <div className="holdings-table">
                <div className="holdings-head"><span /><span>Asset</span><span>Issue date</span><span>Due date</span><span>Days held</span><span>Status</span><span /></div>
                {holdings.map((item) => <div className={`holding-row ${selected.includes(item.id) ? "selected" : ""}`} key={item.id}>
                  <label><input type="checkbox" checked={selected.includes(item.id)} onChange={() => toggleHolding(item.id)} /><span /></label>
                  <div className="asset-cell"><i><Icon name={item.type === "SIM" ? "sim" : "mobile"} size={19} /></i><p><strong className="mono">{item.id}</strong><small>{item.label}</small>{item.quiet && <em>Issued but quiet</em>}</p></div>
                  <span>{item.issueDate}</span><span>{item.dueDate}</span><span>{item.days}</span><StatusChip status={item.status} />
                  {item.status !== "On time" ? <button onClick={() => setActionItem(item)}>Actions</button> : <span />}
                </div>)}
              </div>

              <div className="return-controls">
                <div><span className="control-label">Condition on return</span><div className="condition-switch"><button className={condition === "Good" ? "active" : ""} onClick={() => setCondition("Good")}>Good</button><button className={condition === "Damaged" ? "active damaged" : ""} onClick={() => setCondition("Damaged")}>Damaged</button></div></div>
                {condition === "Damaged" && <label className="damage-reason">Damage reason<input value={damageReason} onChange={(event) => setDamageReason(event.target.value)} placeholder="Describe the damage" /></label>}
                <button className="primary-button" disabled={!selected.length || (condition === "Damaged" && !damageReason.trim())} onClick={openReturn}>Open return QR <Icon name="arrow" /></button>
              </div>

              <section className="rule-card">
                <div className="rule-copy"><span><Icon name="alert" /></span><div><h3>Not responding rule</h3><p>Escalation is automatic. Operators can resend or record a call.</p></div></div>
                <div className="rule-timeline">
                  <div className="done"><i><Icon name="check" size={14} /></i><p><strong>Due date</strong><span>WhatsApp reminder</span></p></div>
                  <div className="done"><i><Icon name="check" size={14} /></i><p><strong>3 days late</strong><span>Second reminder, department head copied</span></p></div>
                  <div className="current"><i>7</i><p><strong>7 days late</strong><span>Not responding · appears in To do</span></p></div>
                  <div><i>14</i><p><strong>14 days late</strong><span>Unreturned · no-dues on hold</span><button onClick={() => { setActionItem(holdings[0]); setActionMode("suspension"); }}>Review for suspension</button></p></div>
                </div>
              </section>
            </> : <div className="empty-state"><span><Icon name="check" size={30} /></span><h2>{person.count === 0 ? "This employee holds nothing" : "All returned"}</h2><p>{person.count === 0 ? "There are no Issued assets for this employee." : "Everything this employee held has been returned or resolved."}</p></div>}
          </section>
        </div>
      </main>

      {dialogOpen && <div className="dialog-wrap"><button className="dialog-scrim" onClick={() => setDialogOpen(false)} />
        <section className="return-dialog">
          <header><div><span className="eyebrow">{selected.length} {selected.length === 1 ? "asset" : "assets"} · {condition}</span><h2>{dialogState === "filled" ? "Confirm return" : dialogState === "rejected" ? "Return rejected" : dialogState === "expired" ? "QR expired" : "Open return"}</h2></div><button onClick={() => setDialogOpen(false)}><Icon name="close" /></button></header>
          {dialogState === "waiting" && <div className="waiting-view"><div className="qr-wrap"><QrCode /><div className="countdown"><strong>{formatTime(seconds)}</strong><span>remaining</span></div></div><div className="waiting-copy"><i /><strong>Waiting for {person.name} to scan and confirm</strong><p>No employee details are entered by the operator.</p></div><button className="text-button" onClick={() => setDialogOpen(false)}>Close return</button></div>}
          {dialogState === "scanned" && <div className="verifying"><i className="spinner" /><h3>Scanned and verifying</h3><p>Matching the employee and selected assets.</p></div>}
          {dialogState === "filled" && <div className="confirm-view"><div className="verified"><span><Icon name="check" /></span><div><strong>Employee confirmed the return</strong><small>Today, 12:06 PM</small></div></div><dl><div><dt>Employee</dt><dd>{person.fullName}</dd></div><div><dt>Assets</dt><dd>{selected.join(", ")}</dd></div><div><dt>Condition</dt><dd>{condition}{condition === "Damaged" ? ` · ${damageReason}` : ""}</dd></div></dl><div className="approve-actions"><button className="secondary-button" onClick={() => setDialogState("rejected")}>Reject</button><button className="primary-button" onClick={approveReturn}><Icon name="check" /> Approve return</button></div></div>}
          {dialogState === "rejected" && <div className="result-state rejected"><span>!</span><h3>Return rejected</h3><p>The assets remain Issued. Nothing was changed.</p><button className="primary-button" onClick={resetQr}><Icon name="refresh" /> New QR</button><button className="text-button" onClick={() => setDialogOpen(false)}>Close</button></div>}
          {dialogState === "expired" && <div className="result-state"><span><Icon name="clock" size={30} /></span><h3>This QR has expired</h3><p>The assets remain Issued. Create a new QR to continue.</p><button className="primary-button" onClick={resetQr}><Icon name="refresh" /> New QR</button><button className="text-button" onClick={() => setDialogOpen(false)}>Close</button></div>}
        </section>
      </div>}

      {actionItem && <><button className="drawer-scrim" onClick={() => setActionItem(null)} /><aside className="action-drawer">
        <header><div><span className="eyebrow">{actionItem.id} · {actionItem.status}</span><h2>Overdue actions</h2></div><button onClick={() => setActionItem(null)}><Icon name="close" /></button></header>
        {!actionMode ? <div className="action-list">
          <button onClick={() => setActionMode("chase")}><span><Icon name="phone" /></span><div><strong>Chase</strong><small>Resend a reminder or log a call</small></div><Icon name="arrow" /></button>
          <button onClick={() => setActionMode("manual")}><span><Icon name="handover" /></span><div><strong>Record return without the employee</strong><small>Needs a reason and department head confirmation</small></div><Icon name="arrow" /></button>
          <button onClick={() => setActionMode("lost")}><span><Icon name="alert" /></span><div><strong>Mark lost</strong><small>Moves the asset out of the return queue</small></div><Icon name="arrow" /></button>
          <button onClick={() => setActionMode("suspension")}><span><Icon name="report" /></span><div><strong>Prepare suspension request</strong><small>Creates a draft only</small></div><Icon name="arrow" /></button>
        </div> : <div className="action-form">
          <button className="back-link" onClick={() => setActionMode("")}>← All actions</button>
          <h3>{actionMode === "chase" ? "Chase employee" : actionMode === "manual" ? "Record return without employee" : actionMode === "lost" ? "Mark this asset lost?" : "Prepare suspension request"}</h3>
          <p>{actionMode === "chase" ? "Choose how this contact attempt should be logged." : actionMode === "manual" ? "Explain why the employee cannot confirm this return." : actionMode === "lost" ? "The asset will be marked Lost and retained in the audit log." : "This creates a draft for review. It does not suspend anyone."}</p>
          {actionMode === "chase" && <div className="choice-buttons"><button onClick={() => completeAction("WhatsApp reminder resent and logged")}>Resend reminder</button><button onClick={() => completeAction("Call attempt logged")}>Log a call</button></div>}
          {actionMode !== "chase" && <label>Reason<textarea value={actionReason} onChange={(event) => setActionReason(event.target.value)} placeholder="Add a clear reason" /></label>}
          {actionMode === "manual" && <div className="head-confirm"><span>Department head confirmation</span><button onClick={() => setToast("Confirmation request sent")}>Send one-tap request</button></div>}
          {actionMode !== "chase" && <button className={actionMode === "lost" ? "danger-button" : "primary-button"} disabled={!actionReason.trim()} onClick={() => completeAction(actionMode === "suspension" ? "Suspension request saved as a draft" : actionMode === "lost" ? "Asset marked Lost" : "Return recorded after confirmation")}>{actionMode === "suspension" ? "Save draft request" : actionMode === "lost" ? "Mark lost" : "Record return"}</button>}
        </div>}
      </aside></>}

      {exitOpen && <><button className="drawer-scrim" onClick={() => setExitOpen(false)} /><aside className="action-drawer exit-drawer"><header><div><span className="eyebrow">Employee exit</span><h2>{person.name}</h2></div><button onClick={() => setExitOpen(false)}><Icon name="close" /></button></header><div className="no-dues"><span><Icon name="alert" /></span><div><strong>No-dues on hold</strong><p>Clear only when every item is returned or resolved.</p></div></div><div className="exit-list">{holdings.map((item) => <div key={item.id}><Icon name={item.type === "SIM" ? "sim" : "mobile"} /><p><strong className="mono">{item.id}</strong><small>{item.label}</small></p><StatusChip status={item.status} /></div>)}</div>{!holdings.length && <div className="empty-mini"><Icon name="check" /><strong>All items resolved</strong></div>}</aside></>}
      {toast && <div className="toast"><span><Icon name="check" size={18} /></span><strong>{toast}</strong></div>}
    </div>
  );
}
export default App;
