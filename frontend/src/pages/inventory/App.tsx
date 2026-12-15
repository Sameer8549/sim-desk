import { useEffect, useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import { useDB, identifier, maskedIdentifier, holderName, effectiveDepartment, rupees, logAction, setAssetStatus, recordReturn, handoverUrl, type Asset } from "../../lib/store";
import { exportTable, type Format } from "../../lib/exporter";
import QrCode, { qrPngDataUrl } from "../../lib/QrCode";

type IconName = "home" | "inventory" | "handover" | "bill" | "report" | "menu" | "search" | "plus" | "filter" | "download" | "chevron" | "close" | "arrow" | "check" | "printer" | "eye";

function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    home: <><path d="m3 11 9-8 9 8" /><path d="M5 10v10h14V10M9 20v-6h6v6" /></>,
    inventory: <><path d="M4 5h16v15H4zM7 2h10v3M8 9h8M8 13h8" /></>,
    handover: <><path d="M4 7h11M12 4l3 3-3 3M20 17H9M12 14l-3 3 3 3" /></>,
    bill: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" /></>,
    report: <><path d="M5 20V10M12 20V4M19 20v-7" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
    plus: <path d="M12 5v14M5 12h14" />,
    filter: <path d="M3 5h18l-7 8v6l-4 2v-8z" />,
    download: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 19h16" /></>,
    chevron: <path d="m7 9 5 5 5-5" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    printer: <><path d="M6 9V3h12v6M6 18H4v-7h16v7h-2M7 15h10v6H7z" /></>,
    eye: <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

const navItems: { label: string; icon: IconName }[] = [
  { label: "Home", icon: "home" }, { label: "Inventory", icon: "inventory" }, { label: "Handovers", icon: "handover" }, { label: "Bills", icon: "bill" }, { label: "Reports", icon: "report" },
];

type RecordItem = {
  id: string; number: string; fullNumber: string; holder: string; department: string;
  status: "Available" | "Issued" | "Inactive" | "Lost" | "Damaged"; charge: string; type: "SIM" | "Mobile";
  operator: string; registeredAt: string; issuedAt: string; hasHolder: boolean; model: string;
};

const statusOptions = ["All", "Available", "Issued", "Inactive", "Lost or damaged"];
const departmentOptions = ["PU", "Degree", "B.Tech", "MBA", "BBA", "Others"];
const operatorOptions = ["Airtel", "Jio", "Vi", "BSNL"];

function StatusChip({ status }: { status: RecordItem["status"] }) {
  const tone = status === "Available" ? "mint" : status === "Issued" ? "sky" : status === "Inactive" ? "grey" : "pink";
  return <span className={`status-chip ${tone}`}><i />{status}</span>;
}

function App() {
  const db = useDB();
  const records: RecordItem[] = useMemo(() => db.assets.map((a: Asset) => ({
    id: a.id, number: maskedIdentifier(a), fullNumber: identifier(a), holder: holderName(db, a), department: effectiveDepartment(db, a),
    status: a.status, charge: rupees(a.charge), type: a.type, operator: a.operator ?? "", registeredAt: a.registeredAt, issuedAt: a.issuedAt ?? "",
    hasHolder: !!a.holderId, model: a.type === "SIM" ? `${a.operator ?? ""} ${a.plan ?? ""}`.trim() : a.device ?? "",
  })), [db]);
  const [mobileNav, setMobileNav] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [kind, setKind] = useState<"SIMs" | "Mobiles">("SIMs");
  const [status, setStatus] = useState(() => { const v = new URLSearchParams(window.location.search).get("status") ?? "All"; return statusOptions.includes(v) ? v : "All"; });
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get("q") ?? "");
  const [loading, setLoading] = useState(true);
  const [filterOpen, setFilterOpen] = useState(false);
  const [detail, setDetail] = useState<RecordItem | null>(null);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [exporting, setExporting] = useState("");
  const [toast, setToast] = useState("");
  const [filters, setFilters] = useState<string[]>([]);
  const [draftFilters, setDraftFilters] = useState<string[]>([]);
  const [employee, setEmployee] = useState("");
  const [dateType, setDateType] = useState("Registration date");
  const [showNumber, setShowNumber] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setLoading(false), 700);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const visibleRecords = useMemo(() => records.filter((record) => {
    const typeMatches = kind === "SIMs" ? record.type === "SIM" : record.type === "Mobile";
    const statusMatches = status === "All" || (status === "Lost or damaged" ? ["Lost", "Damaged"].includes(record.status) : record.status === status);
    const searchText = `${record.id} ${record.number} ${record.fullNumber} ${record.holder} ${record.department} ${record.status} ${record.model}`.toLowerCase();
    const depts = filters.filter((f) => departmentOptions.includes(f));
    const ops = filters.filter((f) => operatorOptions.includes(f));
    const deptMatches = !depts.length || depts.includes(record.department);
    const opMatches = !ops.length || ops.includes(record.operator);
    const empMatches = !employee.trim() || record.holder.toLowerCase().includes(employee.trim().toLowerCase());
    const stamp = dateType === "Issue date" ? record.issuedAt : record.registeredAt;
    const dateMatches = (!dateFrom || (stamp && stamp.slice(0, 10) >= dateFrom)) && (!dateTo || (stamp && stamp.slice(0, 10) <= dateTo));
    return typeMatches && statusMatches && searchText.includes(query.toLowerCase()) && deptMatches && opMatches && empMatches && dateMatches;
  }), [records, kind, query, status, filters, employee, dateType, dateFrom, dateTo]);

  function toggleDraft(value: string) {
    setDraftFilters((current) => current.includes(value) ? current.filter((item) => item !== value) : [...current, value]);
  }

  function applyFilters() {
    setFilters(draftFilters);
    setFilterOpen(false);
  }

  function clearFilters() {
    setFilters([]);
    setDraftFilters([]);
    setEmployee("");
    setDateFrom("");
    setDateTo("");
    setStatus("All");
    setQuery("");
  }

  async function exportRecords(format: string) {
    setExporting(format);
    const sims = kind === "SIMs";
    await exportTable({
      title: `${sims ? "SIM" : "Mobile"} inventory`, filename: `simdesk-${sims ? "sims" : "mobiles"}-${new Date().toISOString().slice(0, 10)}`,
      subtitle: `${visibleRecords.length} filtered records | Generated ${new Date().toLocaleString("en-IN")}`,
      columns: sims ? ["ID", "Number", "Operator", "Plan", "Holder", "Department", "Status", "Charge"] : ["ID", "IMEI", "Model", "Holder", "Department", "Status", "Value"],
      rows: visibleRecords.map((r) => sims ? [r.id, r.fullNumber, r.operator, r.model.replace(r.operator, "").trim(), r.holder, r.department, r.status, r.charge] : [r.id, r.fullNumber, r.model, r.holder, r.department, r.status, r.charge]),
    }, format as Format);
    logAction("Report generated", "—", `${sims ? "SIM" : "Mobile"} inventory, ${format}, ${visibleRecords.length} records`);
    setExporting(""); setDownloadOpen(false); setToast(`${format} downloaded`);
  }

  function openDetails(record: RecordItem) {
    setShowNumber(false);
    setDetail(record);
  }

  const countText = `${visibleRecords.length} ${visibleRecords.length === 1 ? "record" : "records"}`;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
        <div className="brand"><img src={logo} alt="HKBK Group of Institutions" /><span>SIM Desk</span></div>
        <button className="mobile-close" onClick={() => setMobileNav(false)} aria-label="Close menu"><Icon name="close" /></button>
        <nav aria-label="Main navigation">
          {navItems.map((item) => <button className={item.label === "Inventory" ? "nav-item active" : "nav-item"} key={item.label}><Icon name={item.icon} />{item.label}</button>)}
        </nav>
        <div className="sidebar-foot"><span className="live-dot" /><div><strong>System online</strong><small>Last sync just now</small></div></div>
      </aside>
      {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} aria-label="Close menu" />}

      <main>
        <header className="topbar">
          <button className="menu-button" onClick={() => setMobileNav(true)} aria-label="Open menu"><Icon name="menu" /></button>
          <div className="breadcrumb">Inventory / All records</div>
          <div className="operator"><span>OP</span><div><strong>Operator desk</strong><small>HKBK campus</small></div></div>
        </header>

        <div className="page">
          <section className="page-head">
            <div><span>02</span><h1>Inventory</h1><p>Find, filter and manage every SIM and mobile.</p></div>
            <button className="primary-button" onClick={() => setRegisterOpen(true)}><Icon name="plus" /> Register new</button>
          </section>

          <label className="search-field">
            <Icon name="search" size={24} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search number, ICCID, IMEI, model or employee" aria-label="Search inventory" />
            {query && <button onClick={() => setQuery("")} aria-label="Clear search"><Icon name="close" size={20} /></button>}
          </label>

          <section className="controls">
            <div className="control-line">
              <div className="segment" aria-label="Inventory type">
                {(["SIMs", "Mobiles"] as const).map((item) => <button className={kind === item ? "active" : ""} onClick={() => setKind(item)} key={item}>{item}</button>)}
              </div>
              <div className="status-tabs">
                {statusOptions.map((item) => <button className={status === item ? "active" : ""} onClick={() => setStatus(item)} key={item}>{item}</button>)}
              </div>
              <button className="filter-button" onClick={() => { setDraftFilters(filters); setFilterOpen(true); }}><Icon name="filter" /> Filters <b>{filters.length}</b></button>
            </div>
            {filters.length > 0 && <div className="applied-filters">{filters.map((filter) => <button onClick={() => setFilters((current) => current.filter((item) => item !== filter))} key={filter}>{filter}<Icon name="close" size={15} /></button>)}</div>}
          </section>

          <div className="table-meta">
            <span>{countText}</span>
            <div className="download-wrap">
              <button className="download-button" onClick={() => setDownloadOpen((open) => !open)}><Icon name="download" /> Download <Icon name="chevron" size={18} /></button>
              {downloadOpen && <div className="download-menu">
                <p>Exports the 42 filtered records</p>
                {["PDF", "Excel", "CSV"].map((format) => <button disabled={!!exporting} onClick={() => exportRecords(format)} key={format}><span>{format}</span>{exporting === format ? <i className="spinner" /> : <Icon name="download" size={18} />}</button>)}
                {exporting && <small>Preparing {exporting} export…</small>}
              </div>}
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead><tr><th>ID</th><th>{kind === "SIMs" ? "Number" : "IMEI"}</th><th>Holder</th><th>Department</th><th>Status</th><th>Charge</th></tr></thead>
              <tbody>
                {loading ? Array.from({ length: 6 }).map((_, index) => <tr className="loading-row" key={index}>{Array.from({ length: 6 }).map((__, cell) => <td key={cell}><i /></td>)}</tr>) :
                  visibleRecords.map((record) => <tr onClick={() => openDetails(record)} key={record.id}>
                    <td className="mono"><strong>{record.id}</strong></td><td className="mono">{record.number}</td><td title={record.holder}>{record.holder}</td><td>{record.department}</td><td><StatusChip status={record.status} /></td><td className="mono">{record.charge}</td>
                  </tr>)}
              </tbody>
            </table>
            {!loading && visibleRecords.length === 0 && <div className="no-results"><span><Icon name="search" size={28} /></span><h2>No matching records</h2><p>Try another search or remove the applied filters.</p><button onClick={clearFilters}>Clear filters</button></div>}
          </div>
        </div>
      </main>

      {filterOpen && <>
        <button className="drawer-scrim" onClick={() => setFilterOpen(false)} aria-label="Close filters" />
        <aside className="drawer filter-drawer" aria-label="Inventory filters">
          <div className="drawer-head"><div><span className="eyebrow">Narrow the list</span><h2>Filters</h2></div><button onClick={() => setFilterOpen(false)} aria-label="Close filters"><Icon name="close" /></button></div>
          <fieldset><legend>Department</legend><div className="check-grid">{departmentOptions.map((item) => <label key={item}><input type="checkbox" checked={draftFilters.includes(item)} onChange={() => toggleDraft(item)} /><span>{item}</span></label>)}</div></fieldset>
          <fieldset><legend>Operator</legend><div className="check-grid">{operatorOptions.map((item) => <label key={item}><input type="checkbox" checked={draftFilters.includes(item)} onChange={() => toggleDraft(item)} /><span>{item}</span></label>)}</div></fieldset>
          <label className="field-label">Employee<input value={employee} onChange={(event) => setEmployee(event.target.value)} placeholder="Search employee name" /></label>
          <fieldset><legend>Date</legend><div className="date-type">{["Registration date", "Issue date"].map((item) => <button className={dateType === item ? "active" : ""} onClick={() => setDateType(item)} key={item}>{item}</button>)}</div><div className="date-range"><label>From<input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} /></label><label>To<input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></label></div></fieldset>
          <div className="drawer-actions"><button className="clear-button" onClick={clearFilters}>Clear all</button><button className="primary-button" onClick={applyFilters}>Apply filters</button></div>
        </aside>
      </>}

      {detail && <>
        <button className="drawer-scrim" onClick={() => setDetail(null)} aria-label="Close details" />
        <aside className="drawer detail-drawer" aria-label={`${detail.id} details`}>
          <div className="drawer-head"><div><span className="eyebrow">{detail.type} record</span><h2>{detail.id}</h2></div><button onClick={() => setDetail(null)} aria-label="Close details"><Icon name="close" /></button></div>
          <section className="detail-summary">
            <div><label>{detail.type === "SIM" ? "Mobile number" : "IMEI"}</label><strong className="mono">{showNumber ? detail.fullNumber : detail.number}</strong></div>
            <button onClick={() => { setShowNumber((show) => !show); if (!showNumber) { setToast("Number reveal logged"); logAction("Number revealed", detail.id, "Full number shown on screen"); } }}><Icon name="eye" size={19} />{showNumber ? "Hide" : "Show"}</button>
            <StatusChip status={detail.status} />
          </section>
          <section className="qr-section">
            <div className="qr">{Array.from({ length: 49 }).map((_, i) => <i className={[0,1,2,7,9,13,14,16,18,20,21,22,24,27,28,30,32,34,35,37,40,42,43,46,47,48].includes(i) ? "filled" : ""} key={i} />)}</div>
            <div><strong>Asset QR</strong><p className="mono">{detail.id}</p><QrCode text={handoverUrl(detail.id)} size={120} label={`QR for ${detail.id}`} /><small className="mono qr-fallback-url">{handoverUrl(detail.id)}</small><div><button onClick={async () => { const a = document.createElement("a"); a.href = await qrPngDataUrl(handoverUrl(detail.id)); a.download = `${detail.id}-qr.png`; a.click(); }}><Icon name="download" size={18} /> Download</button><button onClick={() => window.print()}><Icon name="printer" size={18} /> Print</button></div></div>
          </section>
          <section className="holder-section"><span className="detail-label">Current holder</span><strong>{detail.holder}</strong><p>{detail.department}</p></section>
          <section className="history"><span className="detail-label">History</span>{db.log.filter((e) => e.asset === detail.id).slice(0, 6).map((e) => <div key={e.id}><i /><p><strong>{e.action}</strong><small>{new Date(e.ts).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}. {e.who}. {e.details}</small></p></div>)}{!db.log.some((e) => e.asset === detail.id) && <div><i /><p><strong>No history yet</strong></p></div>}</section>
          <div className="allowed-actions">
            {detail.status === "Available" && <button className="primary-button" onClick={() => window.location.assign(`${import.meta.env.BASE_URL.replace(/\/$/, "")}/handovers/issue/index.html?asset=${detail.id}`)}>Issue this {detail.type.toLowerCase()}</button>}
            {detail.status === "Issued" && <><button className="primary-button" onClick={() => { recordReturn(detail.id); setDetail(null); setToast("Returned. Asset is Available."); }}>Record return</button><button className="danger-button" onClick={() => { setAssetStatus(detail.id, "Lost", "Marked lost from the inventory panel"); setDetail(null); setToast("Marked as lost"); }}>Mark as lost</button></>}
            {detail.status === "Inactive" && <button className="primary-button" onClick={() => { setAssetStatus(detail.id, detail.hasHolder ? "Issued" : "Available", "Reactivated"); setDetail(null); setToast("Reactivated"); }}>Reactivate</button>}
            {(detail.status === "Lost" || detail.status === "Damaged") && <button className="primary-button" onClick={() => { setAssetStatus(detail.id, "Available", "Marked as found and back in stock"); setDetail(null); setToast("Back in stock"); }}>Mark as found</button>}
          </div>
        </aside>
      </>}

      {registerOpen && <>
        <button className="drawer-scrim" onClick={() => setRegisterOpen(false)} aria-label="Close register panel" />
        <aside className="drawer register-drawer"><div className="drawer-head"><div><span className="eyebrow">New inventory</span><h2>Register new</h2></div><button onClick={() => setRegisterOpen(false)} aria-label="Close panel"><Icon name="close" /></button></div><p>Add one item at a time. Choose an inventory type to continue.</p><div className="register-options"><button onClick={() => setRegisterOpen(false)}><Icon name="inventory" size={28} /><strong>SIM</strong><Icon name="arrow" /></button><button onClick={() => setRegisterOpen(false)}><Icon name="inventory" size={28} /><strong>Mobile</strong><Icon name="arrow" /></button></div></aside>
      </>}

      {toast && <div className="toast" role="status"><span><Icon name="check" size={18} /></span><strong>{toast}</strong></div>}
    </div>
  );
}

export default App;
