import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";

type IconName = "home" | "inventory" | "handover" | "bill" | "report" | "menu" | "close" | "upload" | "file" | "check" | "alert" | "arrow" | "refresh" | "lock" | "eye";
function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    home: <><path d="m3 11 9-8 9 8" /><path d="M5 10v10h14V10M9 20v-6h6v6" /></>,
    inventory: <><path d="M4 5h16v15H4zM7 2h10v3M8 9h8M8 13h8" /></>,
    handover: <><path d="M4 7h11M12 4l3 3-3 3M20 17H9M12 14l-3 3 3 3" /></>,
    bill: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" /></>,
    report: <><path d="M5 20V10M12 20V4M19 20v-7" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    upload: <><path d="M12 16V4M7 9l5-5 5 5M4 15v5h16v-5" /></>,
    file: <><path d="M6 2h8l4 4v16H6zM14 2v5h5M9 12h6M9 16h6" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    alert: <><path d="M12 3 2 21h20z" /><path d="M12 9v5M12 18h.01" /></>,
    arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>,
    refresh: <><path d="M20 7h-6V1M4 17h6v6" /><path d="M20 7a9 9 0 0 0-15-3M4 17a9 9 0 0 0 15 3" /></>,
    lock: <><rect x="5" y="10" width="14" height="11" rx="1" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
    eye: <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

const navItems: { label: string; icon: IconName }[] = [
  { label: "Home", icon: "home" }, { label: "Inventory", icon: "inventory" }, { label: "Handovers", icon: "handover" }, { label: "Bills", icon: "bill" }, { label: "Reports", icon: "report" },
];

type UploadState = "empty" | "dragging" | "reading" | "ready" | "pdf" | "scanned" | "password" | "emptyFile" | "tooLarge" | "error";
type ResultTab = "Matched" | "Unmatched" | "Exceptions";
type BillRow = {
  id: number; number: string; employee: string; department: string; billed: number; expected: number; reason: "Quiet but billed" | "Unusually high" | "Duplicate charge" | "Unexpected charge" | "Not in inventory"; uncertain?: boolean; tab: ResultTab;
};

const previewLines = [
  ["1", "9845018201", "Jio Campus 399", "399.00", "GST 18%"],
  ["2", "9900814738", "Airtel Education", "471.00", "GST 18%"],
  ["3", "7019254084", "Vi Unlimited 349", "698.00", "GST 18%"],
  ["4", "8073149552", "BSNL Institution", "199.00", "GST 18%"],
  ["5", "6362038917", "Jio Campus 399", "798.00", "GST 18%"],
];

const initialRows: BillRow[] = [
  { id: 1, number: "98450 ••• 201", employee: "Meera Narayan", department: "Computer Science and Engineering", billed: 399, expected: 399, reason: "Quiet but billed", tab: "Matched" },
  { id: 2, number: "99008 ••• 738", employee: "Rohit Gopalkrishna", department: "Engineering Department", billed: 471, expected: 399, reason: "Unusually high", uncertain: true, tab: "Exceptions" },
  { id: 3, number: "70192 ••• 084", employee: "Sanjana Krishnamurthy", department: "MBA", billed: 698, expected: 349, reason: "Duplicate charge", tab: "Exceptions" },
  { id: 4, number: "80731 ••• 552", employee: "Ananya Venkatesh", department: "Degree", billed: 199, expected: 0, reason: "Unexpected charge", uncertain: true, tab: "Unmatched" },
  { id: 5, number: "63620 ••• 917", employee: "—", department: "—", billed: 798, expected: 0, reason: "Not in inventory", uncertain: true, tab: "Unmatched" },
  { id: 6, number: "88847 ••• 160", employee: "Faizan Ahmed", department: "BBA", billed: 249, expected: 249, reason: "Quiet but billed", tab: "Matched" },
];

function formatMoney(value: number) { return `₹${value.toLocaleString("en-IN")}`; }

function App() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [mobileNav, setMobileNav] = useState(false);
  const [month, setMonth] = useState("2026-12");
  const [uploadState, setUploadState] = useState<UploadState>("empty");
  const [fileName, setFileName] = useState("");
  const [numberColumn, setNumberColumn] = useState("Mobile Number");
  const [amountColumn, setAmountColumn] = useState("Amount incl. tax");
  const [resultsOpen, setResultsOpen] = useState(false);
  const [resultTab, setResultTab] = useState<ResultTab>("Exceptions");
  const [rows, setRows] = useState(initialRows);
  const [comparing, setComparing] = useState(false);
  const [toast, setToast] = useState("");
  const [reviewRow, setReviewRow] = useState<BillRow | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function readFile(file?: File) {
    if (!file) return;
    setFileName(file.name);
    const lower = file.name.toLowerCase();
    if (file.size > 20 * 1024 * 1024 || lower.includes("large")) { setUploadState("tooLarge"); return; }
    if (lower.includes("scan")) { setUploadState("scanned"); return; }
    if (lower.includes("password") || lower.includes("protected")) { setUploadState("password"); return; }
    if (file.size === 0 || lower.includes("empty")) { setUploadState("emptyFile"); return; }
    if (lower.includes("error") || !/\.(pdf|xlsx?|csv)$/i.test(lower)) { setUploadState("error"); return; }
    setUploadState("reading");
    window.setTimeout(() => setUploadState(lower.endsWith(".pdf") ? "pdf" : "ready"), 900);
  }

  function handleFile(event: ChangeEvent<HTMLInputElement>) { readFile(event.target.files?.[0]); }
  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    readFile(event.dataTransfer.files?.[0]);
  }
  function sample() {
    setFileName("HKBK_Jio_December_2026.csv");
    setUploadState("reading");
    window.setTimeout(() => setUploadState("ready"), 800);
  }
  function compare() {
    setComparing(true);
    window.setTimeout(() => { setComparing(false); setResultsOpen(true); setResultTab("Exceptions"); setToast("42 bill lines compared"); }, 1100);
  }
  function resetUpload() { setUploadState("empty"); setFileName(""); setResultsOpen(false); if (inputRef.current) inputRef.current.value = ""; }
  function verify(id: number) {
    setRows((current) => current.map((row) => row.id === id ? { ...row, uncertain: false } : row));
    setToast("Line marked as manually verified");
  }
  const shownRows = rows.filter((row) => row.tab === resultTab);
  const canCompare = uploadState === "ready" || uploadState === "pdf";

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
        <div className="brand"><img src={logo} alt="HKBK Group of Institutions" /><span>SIM Desk</span></div>
        <button className="mobile-close" onClick={() => setMobileNav(false)}><Icon name="close" /></button>
        <nav>{navItems.map((item) => <button className={item.label === "Bills" ? "nav-item active" : "nav-item"} key={item.label}><Icon name={item.icon} />{item.label}</button>)}</nav>
        <div className="sidebar-foot"><span className="live-dot" /><div><strong>System online</strong><small>Last sync just now</small></div></div>
      </aside>
      {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} />}

      <main>
        <header className="topbar"><button className="menu-button" onClick={() => setMobileNav(true)}><Icon name="menu" /></button><div className="breadcrumb">Bills / Compare</div><div className="operator"><span>OP</span><div><strong>Operator desk</strong><small>HKBK campus</small></div></div></header>
        <div className="page">
          <section className="page-head"><div><span>07</span><h1>Bills</h1><p>Compare a provider bill with the live inventory.</p></div></section>

          <section className="bill-summary">
            <label>Bill month<input type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></label>
            <div><span>This month’s total</span><strong>₹84,260</strong><small>42 billed lines</small></div>
            <div><span>Expected vs actual</span><strong className="difference">+₹5,320</strong><small>₹78,940 expected</small></div>
          </section>

          <section className="upload-section">
            <div className="section-title"><span>Bill file</span><h2>Upload and check columns</h2></div>
            <input ref={inputRef} type="file" accept=".pdf,.xls,.xlsx,.csv" onChange={handleFile} hidden />

            {(uploadState === "empty" || uploadState === "dragging") && <div className={`dropzone ${uploadState === "dragging" ? "dragging" : ""}`} onDragOver={(event) => { event.preventDefault(); setUploadState("dragging"); }} onDragLeave={() => setUploadState("empty")} onDrop={handleDrop}>
              <span><Icon name="upload" size={32} /></span><h3>Drop the bill file or choose one</h3><p>PDF, Excel or CSV · up to 20 MB</p><button onClick={() => inputRef.current?.click()}>Choose file</button>
            </div>}

            {uploadState === "reading" && <div className="state-box reading"><i className="spinner" /><h3>Reading bill lines</h3><p>Detecting numbers, amounts and provider columns.</p><span>{fileName}</span></div>}

            {(uploadState === "ready" || uploadState === "pdf") && <div className="ready-state">
              <div className="file-chip"><span><Icon name="file" /></span><div><strong>{fileName}</strong><small><Icon name="check" size={15} /> 42 lines read</small></div><button onClick={resetUpload}><Icon name="close" /></button></div>
              {uploadState === "pdf" ? <div className="pdf-layout">
                <div className="pdf-page"><div className="pdf-brand">MOBILE SERVICES</div><h3>Tax invoice</h3><p>Billing period: December 2026</p>{[1,2,3,4,5,6,7].map((line) => <i style={{ width: `${92 - line * 4}%` }} key={line} />)}<strong>Invoice total ₹84,260.00</strong></div>
                <div className="pdf-detected"><span>Detected from PDF</span><h3>42 bill lines</h3><p>Check the highlighted fields against the invoice.</p><div><b>Mobile number</b><strong className="mono">9845018201</strong></div><div><b>Billed amount</b><strong className="mono">₹399.00</strong></div></div>
              </div> : <div className="preview-wrap"><div className="preview-label"><span>Preview</span><small>Detected columns are highlighted</small></div><table><thead><tr><th>Line</th><th className="detected">Mobile Number</th><th>Plan Description</th><th className="detected">Amount incl. tax</th><th>Tax</th></tr></thead><tbody>{previewLines.map((line) => <tr key={line[0]}>{line.map((cell, index) => <td className={index === 1 || index === 3 ? "detected" : ""} key={cell}>{cell}</td>)}</tr>)}</tbody></table></div>}
              <div className="mapping"><div><span>Column mapping</span><h3>Confirm what each column means</h3></div><label>Number or ICCID<select value={numberColumn} onChange={(event) => setNumberColumn(event.target.value)}><option>Mobile Number</option><option>Service ID</option><option>ICCID</option></select></label><label>Billed amount<select value={amountColumn} onChange={(event) => setAmountColumn(event.target.value)}><option>Amount incl. tax</option><option>Subtotal</option><option>Final amount</option></select></label></div>
            </div>}

            {["scanned", "password", "emptyFile", "tooLarge", "error"].includes(uploadState) && <div className="state-box error-state">
              <span><Icon name={uploadState === "password" ? "lock" : "alert"} size={30} /></span>
              <h3>{uploadState === "scanned" ? "We can’t read this scan" : uploadState === "password" ? "This file is password-protected" : uploadState === "emptyFile" ? "This file is empty" : uploadState === "tooLarge" ? "This file is too large" : "We couldn’t read this file"}</h3>
              <p>{uploadState === "scanned" ? "Upload the Excel or CSV version." : uploadState === "password" ? "Remove the password, then upload the file again." : uploadState === "emptyFile" ? "Choose a bill containing at least one line." : uploadState === "tooLarge" ? "Choose a file smaller than 20 MB." : "Use a PDF, Excel or CSV file and try again."}</p>
              <button onClick={() => inputRef.current?.click()}><Icon name="refresh" /> Choose another file</button>
            </div>}

            <div className="upload-actions"><button className="sample-button" onClick={sample}>Try a sample bill</button><button className="primary-button" disabled={!canCompare || comparing} onClick={compare}>{comparing ? <><i className="spinner small" /> Comparing…</> : <>Compare with inventory <Icon name="arrow" /></>}</button></div>
          </section>

          {resultsOpen && <section className="results-section">
            <div className="results-head"><div><span>Comparison complete</span><h2>Results</h2></div><button onClick={resetUpload}>Compare another bill</button></div>
            <div className="result-tabs">{(["Matched", "Unmatched", "Exceptions"] as ResultTab[]).map((tab) => <button className={resultTab === tab ? "active" : ""} onClick={() => setResultTab(tab)} key={tab}>{tab}<b>{rows.filter((row) => row.tab === tab).length}</b></button>)}</div>
            <div className="result-list">
              <div className="result-list-head"><span>Number / employee</span><span>Billed</span><span>Expected</span><span>Difference</span><span>Reason</span><span /></div>
              {shownRows.map((row) => <div className="result-row" key={row.id}>
                <div><strong className="mono">{row.number}</strong><small>{row.employee} · {row.department}</small></div><span className="mono">{formatMoney(row.billed)}</span><span className="mono">{formatMoney(row.expected)}</span><strong className={`mono ${row.billed - row.expected > 0 ? "positive" : ""}`}>{row.billed - row.expected > 0 ? "+" : ""}{formatMoney(row.billed - row.expected)}</strong><div><span className="reason-chip">{row.reason}</span>{row.uncertain && <small className="manual">Verify manually</small>}</div>
                {row.uncertain ? <button onClick={() => setReviewRow(row)}>Review</button> : <button className="verified-button" onClick={() => verify(row.id)}><Icon name="check" size={17} /> Mark verified</button>}
              </div>)}
            </div>
          </section>}

          <aside className="caution-banner"><span><Icon name="alert" /></span><p><strong>No usage data does not mean a SIM is inactive.</strong> Verify before any change. Savings here are for review only.</p></aside>
        </div>
      </main>

      {reviewRow && <><button className="drawer-scrim" onClick={() => setReviewRow(null)} /><aside className="review-drawer"><header><div><span>Bill line review</span><h2>{reviewRow.number}</h2></div><button onClick={() => setReviewRow(null)}><Icon name="close" /></button></header><div className="review-alert"><Icon name="eye" /><div><strong>Verify manually</strong><p>Compare this charge with the provider invoice before making any inventory change.</p></div></div><dl><div><dt>Employee</dt><dd>{reviewRow.employee}</dd></div><div><dt>Department</dt><dd>{reviewRow.department}</dd></div><div><dt>Billed</dt><dd>{formatMoney(reviewRow.billed)}</dd></div><div><dt>Expected</dt><dd>{formatMoney(reviewRow.expected)}</dd></div><div><dt>Reason</dt><dd>{reviewRow.reason}</dd></div></dl><button className="primary-button" onClick={() => { verify(reviewRow.id); setReviewRow(null); }}>Mark verified</button></aside></>}
      {toast && <div className="toast"><span><Icon name="check" size={18} /></span><strong>{toast}</strong></div>}
    </div>
  );
}
export default App;
