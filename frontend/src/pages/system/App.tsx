import { useEffect, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";

type IconName =
  | "home"
  | "inventory"
  | "handover"
  | "bill"
  | "report"
  | "menu"
  | "search"
  | "filter"
  | "plus"
  | "arrow"
  | "close"
  | "eye"
  | "upload"
  | "check";

function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    home: <><path d="m3 11 9-8 9 8" /><path d="M5 10v10h14V10M9 20v-6h6v6" /></>,
    inventory: <><path d="M4 5h16v15H4zM7 2h10v3M8 9h8M8 13h8" /></>,
    handover: <><path d="M4 7h11M12 4l3 3-3 3M20 17H9M12 14l-3 3 3 3" /></>,
    bill: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" /></>,
    report: <><path d="M5 20V10M12 20V4M19 20v-7" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
    filter: <path d="M3 5h18l-7 8v6l-4 2v-8z" />,
    plus: <path d="M12 5v14M5 12h14" />,
    arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    eye: <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
    upload: <><path d="M12 16V4M7 9l5-5 5 5M4 15v5h16v-5" /></>,
    check: <path d="m5 12 4 4L19 6" />,
  };

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

const navItems: { label: string; icon: IconName }[] = [
  { label: "Home", icon: "home" },
  { label: "Inventory", icon: "inventory" },
  { label: "Handovers", icon: "handover" },
  { label: "Bills", icon: "bill" },
  { label: "Reports", icon: "report" },
];

const statuses = [
  ["Available", "mint"],
  ["Issued", "sky"],
  ["Overdue", "orange"],
  ["Not responding", "orange"],
  ["Unreturned", "pink"],
  ["Lost", "pink"],
  ["Damaged", "pink"],
  ["Inactive", "grey"],
];

const rows = [
  { sim: "Jio SIM · 98450 ••• 201", iccid: "89911012000032004567", assigned: "Engineering Department", status: "Available", tone: "mint" },
  { sim: "Airtel SIM · 99008 ••• 738", iccid: "89914500001289100041", assigned: "Dr. Narayanaswamy Krishnamurthy", status: "Issued", tone: "sky" },
  { sim: "Vi SIM · 70192 ••• 084", iccid: "89918604000051000291", assigned: "Computer Science and Engineering", status: "Overdue", tone: "orange" },
];

function Usage({ children }: { children: ReactNode }) {
  return <p className="usage">{children}</p>;
}

function StatusChip({ label, tone }: { label: string; tone: string }) {
  return <span className={`chip ${tone}`}><span className="chip-dot" />{label}</span>;
}

function App() {
  const [tab, setTab] = useState("Components");
  const [mobileNav, setMobileNav] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [toast, setToast] = useState(false);
  const [showNumber, setShowNumber] = useState(false);
  const [selectedRow, setSelectedRow] = useState(0);
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState("SIMs");

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(false), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function revealNumber() {
    setShowNumber((value) => !value);
    setToast(true);
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
        <div className="brand">
          <img src={logo} alt="HKBK Group of Institutions" />
          <span>SIM Desk</span>
        </div>
        <button className="mobile-close" onClick={() => setMobileNav(false)} aria-label="Close menu"><Icon name="close" /></button>
        <nav aria-label="Main navigation">
          {navItems.map((item) => (
            <button className={item.label === "Inventory" ? "nav-item active" : "nav-item"} key={item.label}>
              <Icon name={item.icon} />
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="live-dot" />
          <div><strong>System online</strong><small>Last sync just now</small></div>
        </div>
      </aside>

      {mobileNav && <button className="scrim" aria-label="Close menu" onClick={() => setMobileNav(false)} />}

      <main>
        <header className="topbar">
          <button className="menu-button" onClick={() => setMobileNav(true)} aria-label="Open menu"><Icon name="menu" /></button>
          <div className="eyebrow">Inventory / System</div>
          <div className="operator"><span>OP</span><div><strong>Operator desk</strong><small>HKBK campus</small></div></div>
        </header>

        <div className="page">
          <section className="page-head">
            <div>
              <span className="page-index">00</span>
              <h1>System</h1>
              <p>One clear language for every SIM Desk task.</p>
            </div>
            <button className="primary-button" onClick={() => setDrawer(true)}><Icon name="plus" /> Add SIM</button>
          </section>

          <div className="tabs" role="tablist" aria-label="System sections">
            {["Components", "Patterns", "States"].map((item) => (
              <button role="tab" aria-selected={tab === item} className={tab === item ? "selected" : ""} onClick={() => setTab(item)} key={item}>{item}</button>
            ))}
          </div>

          {tab === "Components" && (
            <div className="catalog">
              <section className="system-section actions-section">
                <div className="section-title"><span>01</span><div><h2>Actions</h2><Usage>One primary action per page. Secondary actions stay quiet.</Usage></div></div>
                <div className="button-showcase">
                  <button className="primary-button"><Icon name="plus" /> Add SIM</button>
                  <button className="secondary-button">Export list <Icon name="arrow" /></button>
                </div>
              </section>

              <section className="system-section">
                <div className="section-title"><span>02</span><div><h2>Find and filter</h2><Usage>Search exact records. Filters open in a side panel and always show their count.</Usage></div></div>
                <div className="search-group">
                  <label className="search-field"><Icon name="search" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search mobile, ICCID or person" aria-label="Search inventory" /></label>
                  <button className="filter-button" onClick={() => setDrawer(true)}><Icon name="filter" /> Filters <b>2</b></button>
                </div>
              </section>

              <section className="system-section">
                <div className="section-title"><span>03</span><div><h2>Status</h2><Usage>Pair text with colour. Never communicate status through colour alone.</Usage></div></div>
                <div className="chips">{statuses.map(([label, tone]) => <StatusChip label={label} tone={tone} key={label} />)}</div>
              </section>

              <section className="system-section table-section">
                <div className="section-title"><span>04</span><div><h2>Inventory table</h2><Usage>Selecting a row opens detail beside the table; it never expands inline.</Usage></div></div>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>SIM / mobile</th><th>ICCID</th><th>Assigned to</th><th>Status</th><th aria-label="Actions" /></tr></thead>
                    <tbody>
                      {rows.filter((row) => row.sim.toLowerCase().includes(query.toLowerCase()) || row.assigned.toLowerCase().includes(query.toLowerCase())).map((row, index) => (
                        <tr className={selectedRow === index ? "selected-row" : ""} onClick={() => setSelectedRow(index)} key={row.iccid}>
                          <td><strong>{row.sim}</strong></td><td className="mono">{row.iccid}</td><td>{row.assigned}</td><td><StatusChip label={row.status} tone={row.tone} /></td><td><button aria-label={`Open ${row.sim}`}><Icon name="arrow" /></button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {tab === "Patterns" && (
            <div className="patterns-grid">
              <section className="pattern-block qr-block">
                <div><span className="section-number">01</span><h2>QR handover</h2><Usage>Use for a short, focused scan task. The ring shows time remaining.</Usage></div>
                <div className="qr-card">
                  <div className="qr" aria-label="Sample QR code">
                    {Array.from({ length: 49 }).map((_, i) => <i className={[0,1,2,7,9,13,14,16,18,20,21,22,24,27,28,30,32,34,35,37,40,42,43,46,47,48].includes(i) ? "filled" : ""} key={i} />)}
                  </div>
                  <div><strong>Scan to receive</strong><span className="mono">SIM #HKBK-0182</span></div>
                  <div className="countdown">42<span>s</span></div>
                </div>
              </section>

              <section className="pattern-block">
                <div><span className="section-number">02</span><h2>Progress and upload</h2><Usage>Steppers show completed work. Dropzones are reserved for bill evidence.</Usage></div>
                <div className="stepper"><span className="done"><Icon name="check" size={17} /></span><i /><span className="current">2</span><i /><span>3</span></div>
                <button className="dropzone"><Icon name="upload" size={28} /><strong>Drop bill PDF here</strong><small>PDF or image, up to 10 MB</small></button>
              </section>

              <section className="pattern-block">
                <div><span className="section-number">03</span><h2>Panels and dialogs</h2><Usage>Panels reveal supporting detail. Dialogs interrupt only for confirmation.</Usage></div>
                <div className="pattern-actions"><button className="secondary-button" onClick={() => setDrawer(true)}>Open panel</button><button className="secondary-button" onClick={() => setDialog(true)}>Open dialog</button></div>
              </section>

              <section className="pattern-block">
                <div><span className="section-number">04</span><h2>Timeline</h2><Usage>Use a timeline for auditable handover and reveal events.</Usage></div>
                <div className="timeline">
                  <div><span /><p><strong>SIM issued</strong><small>Today, 10:42 · Operator desk</small></p></div>
                  <div><span /><p><strong>Number viewed</strong><small>Yesterday, 16:08 · Logged automatically</small></p></div>
                </div>
              </section>
            </div>
          )}

          {tab === "States" && (
            <div className="patterns-grid">
              <section className="pattern-block">
                <div><span className="section-number">01</span><h2>Masked values</h2><Usage>Mobile numbers and device IDs stay masked. Every reveal is logged.</Usage></div>
                <div className="masked-value"><div><label>Mobile number</label><strong className="mono">{showNumber ? "98450 18201" : "98450 ••• 201"}</strong></div><button onClick={revealNumber}><Icon name="eye" />{showNumber ? "Hide" : "Show"}</button></div>
              </section>

              <section className="pattern-block">
                <div><span className="section-number">02</span><h2>Segmented switch</h2><Usage>Switch between two parallel views without leaving the task.</Usage></div>
                <div className="segment">{["SIMs", "Phones"].map((item) => <button className={mode === item ? "active" : ""} onClick={() => setMode(item)} key={item}>{item}</button>)}</div>
              </section>

              <section className="pattern-block">
                <div><span className="section-number">03</span><h2>Empty state</h2><Usage>Explain what is absent and offer only the next useful action.</Usage></div>
                <div className="empty-state"><div className="empty-icon"><Icon name="inventory" size={28} /></div><strong>No damaged phones</strong><p>Nothing needs attention right now.</p></div>
              </section>

              <section className="pattern-block">
                <div><span className="section-number">04</span><h2>Loading skeleton</h2><Usage>Match the final layout to prevent content shift while loading.</Usage></div>
                <div className="skeleton"><i /><i /><i /></div>
              </section>
            </div>
          )}
        </div>
      </main>

      {drawer && (
        <>
          <button className="drawer-scrim" onClick={() => setDrawer(false)} aria-label="Close panel" />
          <aside className="drawer" aria-label="Add SIM panel">
            <div className="drawer-head"><div><span className="eyebrow">New inventory</span><h2>Add SIM</h2></div><button onClick={() => setDrawer(false)} aria-label="Close panel"><Icon name="close" /></button></div>
            <p>Add one SIM at a time. More details can be added after the record is saved.</p>
            <label className="field-label">Mobile number<input placeholder="10-digit mobile number" inputMode="numeric" /></label>
            <label className="field-label">20-digit ICCID<input className="mono" placeholder="8991 1012 0000 3200 4567" inputMode="numeric" /></label>
            <div className="drawer-actions"><button className="secondary-button" onClick={() => setDrawer(false)}>Cancel</button><button className="primary-button" onClick={() => { setDrawer(false); setToast(true); }}><Icon name="plus" /> Add SIM</button></div>
          </aside>
        </>
      )}

      {dialog && (
        <div className="dialog-wrap" role="presentation">
          <button className="drawer-scrim" onClick={() => setDialog(false)} aria-label="Close dialog" />
          <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
            <div className="warning-mark">!</div><h2 id="dialog-title">Mark this SIM as lost?</h2><p>This changes its status immediately and records your operator ID.</p>
            <div className="dialog-actions"><button className="secondary-button" onClick={() => setDialog(false)}>Keep active</button><button className="danger-button" onClick={() => setDialog(false)}>Mark as lost</button></div>
          </div>
        </div>
      )}

      {toast && <div className="toast" role="status"><span><Icon name="check" size={18} /></span><div><strong>Action recorded</strong><small>The audit log was updated.</small></div></div>}
    </div>
  );
}

export default App;
