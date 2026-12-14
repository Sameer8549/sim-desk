import { useEffect, useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";

type IconName = "home" | "inventory" | "handover" | "bill" | "report" | "menu" | "close" | "search" | "sim" | "mobile" | "arrow" | "check" | "clock" | "refresh" | "alert" | "phone";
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
    refresh: <><path d="M20 7h-6V1M4 17h6v6" /><path d="M20 7a9 9 0 0 0-15-3M4 17a9 9 0 0 0 15 3" /></>,
    alert: <><path d="M12 3 2 21h20z" /><path d="M12 9v5M12 18h.01" /></>,
    phone: <path d="M6 3h4l2 5-3 2c1 3 2 4 5 5l2-3 5 2v4c0 2-2 3-4 3C9 20 4 15 3 7c0-2 1-4 3-4Z" />,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

const navItems: { label: string; icon: IconName }[] = [
  { label: "Home", icon: "home" }, { label: "Inventory", icon: "inventory" }, { label: "Handovers", icon: "handover" }, { label: "Bills", icon: "bill" }, { label: "Reports", icon: "report" },
];

type AssetStatus = "Issued" | "Lost" | "Damaged" | "Available";
type Asset = { id: string; type: "SIM" | "Mobile"; label: string; detail: string; holder: string; department: string; status: AssetStatus };
const initialAssets: Asset[] = [
  { id: "SIM-0038", type: "SIM", label: "99008 ••• 738", detail: "Airtel · Education 299", holder: "Rohit Gopalkrishna", department: "Engineering Department", status: "Issued" },
  { id: "MOB-0184", type: "Mobile", label: "356938•••••2841", detail: "Motorola Edge 50 Fusion", holder: "Sanjana Krishnamurthy", department: "MBA", status: "Issued" },
  { id: "SIM-0041", type: "SIM", label: "98450 ••• 201", detail: "Jio · Campus 399", holder: "Ananya Venkatesh", department: "Degree", status: "Issued" },
  { id: "SIM-0029", type: "SIM", label: "80731 ••• 552", detail: "BSNL · Institution 199", holder: "—", department: "B.Tech", status: "Lost" },
  { id: "MOB-0172", type: "Mobile", label: "862349•••••1078", detail: "Samsung Galaxy A55 5G", holder: "Faizan Ahmed", department: "BBA", status: "Damaged" },
];
const newEmployee = { name: "Meera Narayan", id: "HKBK-EMP-02108", department: "Computer Science and Engineering", designation: "Lab Coordinator", mobile: "88847 ••• 160" };
type TransferStage = "select" | "release" | "receive" | "review" | "complete";

function QrCode() {
  const filled = [0,1,2,3,4,6,7,8,10,12,13,14,16,18,20,21,22,23,24,25,27,28,30,32,34,35,36,38,40,41,42,43,44,46,47,48,49,50,52,54,55,56,58,60,62,63,64,65,66,67,68,70,72,74,76,78,80];
  return <div className="qr">{Array.from({ length: 81 }).map((_, index) => <i className={filled.includes(index) ? "filled" : ""} key={index} />)}</div>;
}
function StatusChip({ status }: { status: AssetStatus }) {
  const tone = status === "Available" ? "mint" : status === "Issued" ? "sky" : "pink";
  return <span className={`status-chip ${tone}`}><i />{status}</span>;
}

function App() {
  const [mobileNav, setMobileNav] = useState(false);
  const [mode, setMode] = useState<"Transfer" | "Change status">("Transfer");
  const [assets, setAssets] = useState(initialAssets);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Asset | null>(null);
  const [stage, setStage] = useState<TransferStage>("select");
  const [seconds, setSeconds] = useState(600);
  const [statusChoice, setStatusChoice] = useState<"Lost" | "Damaged">("Lost");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [holderOpen, setHolderOpen] = useState<Asset | null>(null);
  const [toast, setToast] = useState("");

  const issuedAssets = useMemo(() => assets.filter((asset) => asset.status === "Issued" && `${asset.id} ${asset.label} ${asset.detail} ${asset.holder}`.toLowerCase().includes(query.toLowerCase())), [assets, query]);
  const allAssets = useMemo(() => assets.filter((asset) => `${asset.id} ${asset.label} ${asset.detail} ${asset.holder}`.toLowerCase().includes(query.toLowerCase())), [assets, query]);

  useEffect(() => {
    if (stage !== "release" && stage !== "receive") return;
    const tick = window.setInterval(() => setSeconds((current) => current > 0 ? current - 1 : 0), 1000);
    const advance = window.setTimeout(() => {
      if (stage === "release") { setStage("receive"); setSeconds(600); }
      else setStage("review");
    }, 3500);
    return () => { window.clearInterval(tick); window.clearTimeout(advance); };
  }, [stage]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 3000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function chooseTransfer(asset: Asset) {
    setSelected(asset);
    setSeconds(600);
    setStage("release");
  }

  function approveTransfer() {
    if (!selected) return;
    setAssets((current) => current.map((asset) => asset.id === selected.id ? { ...asset, holder: newEmployee.name, department: newEmployee.department } : asset));
    setStage("complete");
    auditToast("Transfer approved");
  }

  function chooseStatusAsset(asset: Asset) {
    setSelected(asset);
    setReason("");
    setConfirmed(false);
    if (asset.status === "Lost") setStatusChoice("Lost");
    if (asset.status === "Damaged") setStatusChoice("Damaged");
  }

  function changeStatus() {
    if (!selected || !reason.trim() || !confirmed) return;
    setAssets((current) => current.map((asset) => asset.id === selected.id ? { ...asset, status: statusChoice } : asset));
    setSelected({ ...selected, status: statusChoice });
    auditToast(`Asset marked ${statusChoice}`);
    setReason("");
    setConfirmed(false);
  }

  function markAvailable() {
    if (!selected) return;
    setAssets((current) => current.map((asset) => asset.id === selected.id ? { ...asset, status: "Available" } : asset));
    setSelected({ ...selected, status: "Available" });
    auditToast("Asset marked Available as a late entry");
  }

  function auditToast(action: string) {
    const time = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" }).format(new Date());
    setToast(`${action}. Recorded by Operator desk at ${time}.`);
  }

  function resetTransfer() { setSelected(null); setStage("select"); setQuery(""); }
  const progress = stage === "select" || stage === "release" ? 1 : 2;
  const timeText = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
        <div className="brand"><img src={logo} alt="HKBK Group of Institutions" /><span>SIM Desk</span></div>
        <button className="mobile-close" onClick={() => setMobileNav(false)}><Icon name="close" /></button>
        <nav>{navItems.map((item) => <button className={item.label === "Handovers" ? "nav-item active" : "nav-item"} key={item.label}><Icon name={item.icon} />{item.label}</button>)}</nav>
        <div className="sidebar-foot"><span className="live-dot" /><div><strong>System online</strong><small>Last sync just now</small></div></div>
      </aside>
      {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} />}

      <main>
        <header className="topbar"><button className="menu-button" onClick={() => setMobileNav(true)}><Icon name="menu" /></button><div className="breadcrumb">Handovers / Transfer and status</div><div className="operator"><span>OP</span><div><strong>Operator desk</strong><small>HKBK campus</small></div></div></header>
        <div className="page">
          <section className="page-head"><div><span>06</span><h1>Transfer and status</h1><p>Move an issued asset or record a status change.</p></div></section>
          <div className="mode-tabs"><button className={mode === "Transfer" ? "active" : ""} onClick={() => { setMode("Transfer"); resetTransfer(); }}>Transfer</button><button className={mode === "Change status" ? "active" : ""} onClick={() => { setMode("Change status"); setSelected(null); setQuery(""); }}>Change status</button></div>

          {mode === "Transfer" && <>
            <div className="transfer-progress">
              <div className={progress >= 1 ? "active" : ""}><span>{stage !== "release" && stage !== "select" ? <Icon name="check" size={18} /> : "1"}</span><div><strong>Current holder releases</strong><small>QR 1</small></div></div>
              <i />
              <div className={progress >= 2 ? "active" : ""}><span>{stage === "complete" ? <Icon name="check" size={18} /> : "2"}</span><div><strong>New employee receives</strong><small>QR 2</small></div></div>
            </div>

            {stage === "select" && <section className="asset-select">
              <div className="section-copy"><span>Issued assets only</span><h2>Choose an asset to transfer</h2><p>The current holder must release it before the new employee can scan.</p></div>
              <label className="search-field"><Icon name="search" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search inventory ID, number, IMEI or holder" /></label>
              <div className="asset-list">{issuedAssets.map((asset) => <div key={asset.id}><i><Icon name={asset.type === "SIM" ? "sim" : "mobile"} /></i><div><strong className="mono">{asset.id}</strong><small>{asset.label} · {asset.detail}</small></div><button className="holder-link" onClick={() => setHolderOpen(asset)}>{asset.holder}</button><StatusChip status={asset.status} /><button className="row-arrow" onClick={() => chooseTransfer(asset)}><Icon name="arrow" /></button></div>)}</div>
            </section>}

            {(stage === "release" || stage === "receive") && selected && <section className="qr-stage">
              <div className="stage-copy"><span>QR {stage === "release" ? "1" : "2"} of 2</span><h2>{stage === "release" ? `${selected.holder} confirms release` : "New employee scans and fills their form"}</h2><p>{stage === "release" ? "The current holder confirms on their own phone. The operator enters nothing." : "The new employee supplies their own identity and department details."}</p></div>
              <div className="qr-card"><QrCode /><div className="countdown"><strong>{timeText}</strong><span>remaining</span></div></div>
              <div className="waiting-line"><i /><strong>{stage === "release" ? "Waiting for current holder" : "Waiting for new employee"}</strong></div>
              <button className="secondary-button" onClick={() => setSeconds(600)}><Icon name="refresh" /> New QR</button>
            </section>}

            {stage === "review" && selected && <section className="review-panel">
              <div className="verified"><span><Icon name="check" /></span><div><strong>Both people have confirmed</strong><small>Review once, then approve the transfer.</small></div></div>
              <div className="transfer-summary"><div><span>Asset</span><strong className="mono">{selected.id}</strong><small>{selected.label} · {selected.detail}</small></div><Icon name="arrow" size={30} /><div><span>New holder</span><button onClick={() => setHolderOpen({ ...selected, holder: newEmployee.name, department: newEmployee.department })}>{newEmployee.name}</button><small>{newEmployee.id} · {newEmployee.department}</small></div></div>
              <dl><div><dt>Designation</dt><dd>{newEmployee.designation}</dd></div><div><dt>Mobile</dt><dd className="mono">{newEmployee.mobile}</dd></div><div><dt>Current holder release</dt><dd>Confirmed today, 12:18 PM</dd></div><div><dt>New employee form</dt><dd>Verified today, 12:19 PM</dd></div></dl>
              <button className="primary-button approve-transfer" onClick={approveTransfer}><Icon name="check" /> Approve transfer</button>
            </section>}

            {stage === "complete" && selected && <section className="complete-panel">
              <span className="big-check"><Icon name="check" size={34} /></span><h2>Transfer complete</h2><p>{selected.id} is now issued to {newEmployee.name}.</p>
              <div className="history"><span>Holder history</span><div className="current"><i /><p><strong><button onClick={() => setHolderOpen({ ...selected, holder: newEmployee.name, department: newEmployee.department })}>{newEmployee.name}</button></strong><small>Current holder · today, 12:20 PM</small></p></div><div><i /><p><strong><button onClick={() => setHolderOpen(selected)}>{selected.holder}</button></strong><small>Previous holder · release confirmed</small></p></div></div>
              <button className="secondary-button" onClick={resetTransfer}>Transfer another</button>
            </section>}
          </>}

          {mode === "Change status" && <section className="status-layout">
            <div className="status-assets">
              <div className="section-copy"><span>Step 1</span><h2>Choose an asset</h2></div>
              <label className="search-field"><Icon name="search" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search ID, number, IMEI or holder" /></label>
              <div className="compact-list">{allAssets.map((asset) => <button className={selected?.id === asset.id ? "selected" : ""} onClick={() => chooseStatusAsset(asset)} key={asset.id}><Icon name={asset.type === "SIM" ? "sim" : "mobile"} /><div><strong className="mono">{asset.id}</strong><small>{asset.label} · {asset.holder}</small></div><StatusChip status={asset.status} /></button>)}</div>
            </div>
            <div className="status-form">
              {!selected ? <div className="form-empty"><Icon name="arrow" size={30} /><strong>Select an asset to continue</strong></div> : <>
                <div className="selected-asset"><span>Selected asset</span><strong className="mono">{selected.id}</strong><small>{selected.label} · {selected.detail}</small></div>
                {(selected.status === "Lost" || selected.status === "Damaged") && <div className="found-card"><div><span><Icon name="refresh" /></span><div><strong>Found this asset?</strong><p>Restore it as a late entry with today’s date.</p></div></div><button className="available-button" onClick={markAvailable}>Mark as Available again</button></div>}
                <span className="control-label">Change status to</span><div className="status-choice"><button className={statusChoice === "Lost" ? "active" : ""} onClick={() => setStatusChoice("Lost")}>Lost</button><button className={statusChoice === "Damaged" ? "active" : ""} onClick={() => setStatusChoice("Damaged")}>Damaged</button></div>
                <label className="reason-field">Reason<textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder={`Explain why this asset is ${statusChoice.toLowerCase()}`} /></label>
                <label className="confirm-check"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span /><p>I confirm this status is correct and should be recorded in the asset history.</p></label>
                <button className="danger-button" disabled={!reason.trim() || !confirmed} onClick={changeStatus}>Mark as {statusChoice}</button>
              </>}
            </div>
          </section>}
        </div>
      </main>

      {holderOpen && <><button className="drawer-scrim" onClick={() => setHolderOpen(null)} /><aside className="employee-drawer">
        <header><div><span className="eyebrow">Employee</span><h2>{holderOpen.holder}</h2><p>{holderOpen.department}</p></div><button onClick={() => setHolderOpen(null)}><Icon name="close" /></button></header>
        <div className="employee-id"><span>{holderOpen.holder.split(" ").map((part) => part[0]).join("").slice(0,2)}</span><div><strong>HKBK-EMP-01842</strong><small>{holderOpen.department}</small></div></div>
        <section><span className="drawer-label">Currently held</span><div className="held-item"><Icon name={holderOpen.type === "SIM" ? "sim" : "mobile"} /><div><strong className="mono">{holderOpen.id}</strong><small>{holderOpen.label} · {holderOpen.detail}</small></div><StatusChip status="Issued" /></div></section>
        <section className="employee-history"><span className="drawer-label">History</span><div><i /><p><strong>Asset issued</strong><small>28 Nov 2026 · Operator desk</small></p></div><div><i /><p><strong>Employee form verified</strong><small>28 Nov 2026 · 10:42 AM</small></p></div></section>
        <div className="drawer-actions"><button onClick={() => { auditToast(`Reminder sent to ${holderOpen.holder}`); setHolderOpen(null); }}><Icon name="phone" /> Chase</button><button className="primary-button" onClick={() => { auditToast(`Return opened for ${holderOpen.holder}`); setHolderOpen(null); }}><Icon name="handover" /> Return</button></div>
      </aside></>}

      {toast && <div className="toast" role="status"><span><Icon name="check" size={18} /></span><strong>{toast}</strong></div>}
    </div>
  );
}
export default App;
