import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import OperatorAuthGate, { FetchErrorBanner, OperatorBadge } from "../../components/OperatorAuthGate";
import { ApiError, apiFetch } from "../../lib/api";

type IconName =
  | "home"
  | "inventory"
  | "handover"
  | "bill"
  | "report"
  | "menu"
  | "close"
  | "upload"
  | "file"
  | "check"
  | "alert"
  | "arrow"
  | "refresh"
  | "lock"
  | "eye";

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

type UploadState = "empty" | "dragging" | "reading" | "ready" | "scanned" | "tooLarge" | "error";
type ResultTab = "Matched" | "Unmatched" | "Exceptions";

interface BillSummaryDto {
  id: string;
  month: string;
  provider: string | null;
  fileName: string;
  status: string;
  statusMessage: string | null;
  lineCount: number;
  totalBilled: number;
  totalExpected: number;
  preview?: {
    headers: string[];
    rows: string[][];
    suggested: {
      numberColumn: string | null;
      amountColumn: string | null;
    };
  } | null;
}

interface BillLineDto {
  id: string;
  lineNumber: number;
  number: string;
  employee: string;
  department: string;
  billedAmount: number;
  expectedAmount: number;
  difference: number;
  category: "MATCHED" | "UNMATCHED" | "EXCEPTION";
  reason: string | null;
  uncertain: boolean;
  verified: boolean;
  reviewedAt: string | null;
}

function formatMoney(value: number) {
  return `₹${Math.round(value).toLocaleString("en-IN")}`;
}

function categoryToTab(cat: BillLineDto["category"]): ResultTab {
  if (cat === "MATCHED") return "Matched";
  if (cat === "UNMATCHED") return "Unmatched";
  return "Exceptions";
}

function BillsContent() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [mobileNav, setMobileNav] = useState(false);
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState("No usage data does not mean a SIM is inactive.");

  const [uploadState, setUploadState] = useState<UploadState>("empty");
  const [uploadMessage, setUploadMessage] = useState("");
  const [activeBill, setActiveBill] = useState<BillSummaryDto | null>(null);
  const [provider, setProvider] = useState("");
  const [numberColumn, setNumberColumn] = useState("");
  const [amountColumn, setAmountColumn] = useState("");
  const [previewHeaders, setPreviewHeaders] = useState<string[]>([]);
  const [previewRows, setPreviewRows] = useState<string[][]>([]);

  const [monthSummary, setMonthSummary] = useState<{ totalBilled: number; totalExpected: number; lineCount: number } | null>(null);
  const [lines, setLines] = useState<BillLineDto[]>([]);
  const [resultsOpen, setResultsOpen] = useState(false);
  const [resultTab, setResultTab] = useState<ResultTab>("Exceptions");
  const [comparing, setComparing] = useState(false);
  const [reviewRow, setReviewRow] = useState<BillLineDto | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [toast, setToast] = useState("");

  const loadBillDetail = useCallback(async (billId: string) => {
    const res = await apiFetch<{
      bill: BillSummaryDto;
      lines: BillLineDto[];
      banner?: string;
    }>(`/bills/${encodeURIComponent(billId)}`);
    if (res.banner) setBanner(res.banner);
    setActiveBill(res.bill);
    setProvider(res.bill.provider || "");
    if (res.bill.preview) {
      setPreviewHeaders(res.bill.preview.headers || []);
      setPreviewRows(res.bill.preview.rows || []);
      setNumberColumn(res.bill.preview.suggested?.numberColumn || res.bill.preview.headers?.[0] || "");
      setAmountColumn(res.bill.preview.suggested?.amountColumn || res.bill.preview.headers?.[1] || "");
    }
    setLines(res.lines || []);

    if (res.bill.status === "SCANNED") {
      setUploadState("scanned");
      setUploadMessage(res.bill.statusMessage || "Scanned PDF detected.");
      setResultsOpen(false);
    } else if (res.bill.status === "COMPARED") {
      setUploadState("ready");
      setResultsOpen(true);
    } else if (res.bill.status === "PARSED" || res.bill.status === "NEEDS_MAPPING") {
      setUploadState("ready");
      setUploadMessage(res.bill.statusMessage || "");
      setResultsOpen(false);
    } else if (res.bill.status === "FAILED") {
      setUploadState("error");
      setUploadMessage(res.bill.statusMessage || "We couldn’t read this file.");
      setResultsOpen(false);
    }
  }, []);

  const loadMonth = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{
        status: string;
        bills: BillSummaryDto[];
        summary: { totalBilled: number; totalExpected: number; lineCount: number };
        banner?: string;
      }>(`/bills?month=${encodeURIComponent(month)}`);
      if (res.banner) setBanner(res.banner);
      setMonthSummary(res.bills.length > 0 ? res.summary : null);
      if (res.bills.length > 0) {
        await loadBillDetail(res.bills[0].id);
      } else {
        setActiveBill(null);
        setLines([]);
        setPreviewHeaders([]);
        setPreviewRows([]);
        setUploadState("empty");
        setResultsOpen(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load bills.");
    } finally {
      setLoading(false);
    }
  }, [month, loadBillDetail]);

  useEffect(() => {
    void loadMonth();
  }, [loadMonth]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function uploadFile(file?: File) {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setUploadState("tooLarge");
      setUploadMessage("Choose a file smaller than 20 MB.");
      return;
    }
    setUploadState("reading");
    setUploadMessage("");
    setResultsOpen(false);
    try {
      const formData = new FormData();
      formData.append("month", month);
      if (provider.trim()) formData.append("provider", provider.trim());
      formData.append("file", file);

      const res = await apiFetch<{
        bill: BillSummaryDto;
        preview?: BillSummaryDto["preview"];
        banner?: string;
      }>("/bills", {
        method: "POST",
        body: formData,
      });
      if (res.banner) setBanner(res.banner);
      const uploadedBill: BillSummaryDto = { ...res.bill, preview: res.preview ?? null };
      setActiveBill(uploadedBill);
      if (uploadedBill.preview) {
        setPreviewHeaders(uploadedBill.preview.headers || []);
        setPreviewRows(uploadedBill.preview.rows || []);
        setNumberColumn(uploadedBill.preview.suggested?.numberColumn || uploadedBill.preview.headers?.[0] || "");
        setAmountColumn(uploadedBill.preview.suggested?.amountColumn || uploadedBill.preview.headers?.[1] || "");
      } else {
        setPreviewHeaders([]);
        setPreviewRows([]);
      }
      if (uploadedBill.status === "SCANNED") {
        setUploadState("scanned");
        setUploadMessage(uploadedBill.statusMessage || "Upload the Excel or CSV version.");
      } else if (uploadedBill.status === "FAILED") {
        setUploadState("error");
        setUploadMessage(uploadedBill.statusMessage || "We couldn’t read this file.");
      } else {
        setUploadState("ready");
        setUploadMessage(uploadedBill.statusMessage || "");
        setMonthSummary({
          totalBilled: uploadedBill.totalBilled,
          totalExpected: uploadedBill.totalExpected,
          lineCount: uploadedBill.lineCount,
        });
        setToast("Bill file parsed");
      }
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.status === 413) {
        setUploadState("tooLarge");
      } else {
        setUploadState("error");
      }
      setUploadMessage(err instanceof Error ? err.message : "Could not upload bill file.");
    }
  }

  function handleFile(event: ChangeEvent<HTMLInputElement>) {
    void uploadFile(event.target.files?.[0]);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    void uploadFile(event.dataTransfer.files?.[0]);
  }

  async function saveMappingAndCompare() {
    if (!activeBill) return;
    setComparing(true);
    try {
      if (
        (activeBill.status === "NEEDS_MAPPING" || (numberColumn && amountColumn)) &&
        previewHeaders.length > 0 &&
        numberColumn &&
        amountColumn
      ) {
        await apiFetch(`/bills/${encodeURIComponent(activeBill.id)}/mapping`, {
          method: "POST",
          body: JSON.stringify({
            ...(provider.trim() ? { provider: provider.trim() } : {}),
            numberColumn,
            amountColumn,
          }),
        });
      }
      await apiFetch(`/bills/${encodeURIComponent(activeBill.id)}/compare`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      await loadMonth();
      setResultsOpen(true);
      setResultTab("Exceptions");
      setToast("Bill compared with inventory");
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not compare bill.");
    } finally {
      setComparing(false);
    }
  }

  function resetUpload() {
    setUploadState("empty");
    setActiveBill(null);
    setLines([]);
    setPreviewHeaders([]);
    setPreviewRows([]);
    setResultsOpen(false);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function markVerified(lineId: string, note?: string) {
    try {
      const res = await apiFetch<{ ok: boolean; line: BillLineDto }>(
        `/bill-lines/${encodeURIComponent(lineId)}/verify`,
        {
          method: "POST",
          body: JSON.stringify(note ? { note } : {}),
        },
      );
      setLines((cur) => cur.map((l) => (l.id === lineId ? res.line : l)));
      setToast("Line marked as manually verified");
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not verify line");
    }
  }

  const shownRows = lines.filter((row) => categoryToTab(row.category) === resultTab);
  const canCompare = uploadState === "ready" && activeBill !== null && activeBill.status !== "SCANNED";
  const diff = monthSummary ? monthSummary.totalBilled - monthSummary.totalExpected : 0;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
        <div className="brand">
          <img src={logo} alt="HKBK Group of Institutions" />
          <span>SIM Desk</span>
        </div>
        <button className="mobile-close" onClick={() => setMobileNav(false)}>
          <Icon name="close" />
        </button>
        <nav>
          {navItems.map((item) => (
            <button className={item.label === "Bills" ? "nav-item active" : "nav-item"} key={item.label}>
              <Icon name={item.icon} />
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="live-dot" />
          <div>
            <strong>System online</strong>
            <small>Live sync enabled</small>
          </div>
        </div>
      </aside>
      {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} />}

      <main>
        <header className="topbar">
          <button className="menu-button" onClick={() => setMobileNav(true)}>
            <Icon name="menu" />
          </button>
          <div className="breadcrumb">Bills / Compare</div>
          <OperatorBadge />
        </header>
        <div className="page">
          <section className="page-head">
            <div>
              <span>07</span>
              <h1>Bills</h1>
              <p>Compare a provider bill with the live inventory.</p>
            </div>
          </section>

          {error && <FetchErrorBanner message={error} onRetry={() => void loadMonth()} />}

          <section className="bill-summary">
            <label>
              Bill month
              <input type="month" value={month} onChange={(event) => setMonth(event.target.value)} />
            </label>
            <div>
              <span>This month’s total</span>
              <strong>{loading ? "—" : monthSummary ? formatMoney(monthSummary.totalBilled) : "No bill uploaded"}</strong>
              <small>{monthSummary ? `${monthSummary.lineCount} billed lines` : `For ${month}`}</small>
            </div>
            <div>
              <span>Expected vs actual</span>
              <strong className="difference">
                {loading || !monthSummary ? "—" : `${diff > 0 ? "+" : ""}${formatMoney(diff)}`}
              </strong>
              <small>{monthSummary ? `${formatMoney(monthSummary.totalExpected)} expected` : "Upload a bill to compare"}</small>
            </div>
          </section>

          <section className="upload-section">
            <div className="section-title">
              <span>Bill file</span>
              <h2>Upload and check columns</h2>
            </div>
            <input ref={inputRef} type="file" accept=".pdf,.xls,.xlsx,.csv,.ods" onChange={handleFile} hidden />

            {(uploadState === "empty" || uploadState === "dragging") && (
              <div
                className={`dropzone ${uploadState === "dragging" ? "dragging" : ""}`}
                onDragOver={(event) => {
                  event.preventDefault();
                  setUploadState("dragging");
                }}
                onDragLeave={() => setUploadState("empty")}
                onDrop={handleDrop}
              >
                <span>
                  <Icon name="upload" size={32} />
                </span>
                <h3>Drop the bill file or choose one</h3>
                <p>PDF, Excel (.xlsx/.xls/.ods) or CSV · up to 20 MB</p>
                <button onClick={() => inputRef.current?.click()}>Choose file</button>
              </div>
            )}

            {uploadState === "reading" && (
              <div className="state-box reading">
                <i className="spinner" />
                <h3>Reading bill lines</h3>
                <p>Detecting numbers, amounts and provider columns.</p>
              </div>
            )}

            {uploadState === "ready" && activeBill && (
              <div className="ready-state">
                <div className="file-chip">
                  <span>
                    <Icon name="file" />
                  </span>
                  <div>
                    <strong>{activeBill.fileName}</strong>
                    <small>
                      <Icon name="check" size={15} />{" "}
                      {activeBill.status === "NEEDS_MAPPING"
                        ? "Confirm column mapping before compare"
                        : `${activeBill.lineCount} lines read`}
                    </small>
                  </div>
                  <button onClick={resetUpload} aria-label="Upload another file">
                    <Icon name="close" />
                  </button>
                </div>

                {previewHeaders.length > 0 && (
                  <div className="preview-wrap">
                    <div className="preview-label">
                      <span>Preview</span>
                      <small>{uploadMessage || "Detected columns are highlighted"}</small>
                    </div>
                    <table>
                      <thead>
                        <tr>
                          <th>Line</th>
                          {previewHeaders.map((h) => (
                            <th className={h === numberColumn || h === amountColumn ? "detected" : ""} key={h}>
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {previewRows.slice(0, 6).map((row, idx) => (
                          <tr key={idx}>
                            <td>{idx + 1}</td>
                            {previewHeaders.map((h, colIdx) => (
                              <td className={h === numberColumn || h === amountColumn ? "detected" : ""} key={`${idx}-${colIdx}`}>
                                {row[colIdx] ?? ""}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {previewHeaders.length > 0 && (
                  <div className="mapping">
                    <div>
                      <span>Column mapping</span>
                      <h3>Confirm what each column means</h3>
                    </div>
                    <label>
                      Number or ICCID
                      <select value={numberColumn} onChange={(event) => setNumberColumn(event.target.value)}>
                        {previewHeaders.map((h) => (
                          <option value={h} key={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Billed amount
                      <select value={amountColumn} onChange={(event) => setAmountColumn(event.target.value)}>
                        {previewHeaders.map((h) => (
                          <option value={h} key={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
              </div>
            )}

            {["scanned", "tooLarge", "error"].includes(uploadState) && (
              <div className="state-box error-state">
                <span>
                  <Icon name="alert" size={30} />
                </span>
                <h3>
                  {uploadState === "scanned"
                    ? "We can’t read this scan"
                    : uploadState === "tooLarge"
                      ? "This file is too large"
                      : "We couldn’t read this file"}
                </h3>
                <p>
                  {uploadMessage ||
                    (uploadState === "scanned"
                      ? "This PDF appears scanned with no selectable text layer. Upload the Excel or CSV version."
                      : uploadState === "tooLarge"
                        ? "Choose a file smaller than 20 MB."
                        : "Use a PDF, Excel or CSV file and try again.")}
                </p>
                <button onClick={() => inputRef.current?.click()}>
                  <Icon name="refresh" /> Choose another file
                </button>
              </div>
            )}

            <div className="upload-actions">
              <button className="sample-button" onClick={() => inputRef.current?.click()}>
                Upload new file
              </button>
              <button
                className="primary-button"
                disabled={!canCompare || comparing}
                onClick={() => void saveMappingAndCompare()}
              >
                {comparing ? (
                  <>
                    <i className="spinner small" /> Comparing…
                  </>
                ) : (
                  <>
                    Compare with inventory <Icon name="arrow" />
                  </>
                )}
              </button>
            </div>
          </section>

          {resultsOpen && (
            <section className="results-section">
              <div className="results-head">
                <div>
                  <span>Comparison complete</span>
                  <h2>Results</h2>
                </div>
                <button onClick={resetUpload}>Compare another bill</button>
              </div>
              <div className="result-tabs">
                {(["Matched", "Unmatched", "Exceptions"] as ResultTab[]).map((tab) => (
                  <button
                    className={resultTab === tab ? "active" : ""}
                    onClick={() => setResultTab(tab)}
                    key={tab}
                  >
                    {tab}
                    <b>{lines.filter((row) => categoryToTab(row.category) === tab).length}</b>
                  </button>
                ))}
              </div>
              <div className="result-list">
                <div className="result-list-head">
                  <span>Number / employee</span>
                  <span>Billed</span>
                  <span>Expected</span>
                  <span>Difference</span>
                  <span>Reason</span>
                  <span />
                </div>
                {shownRows.length === 0 ? (
                  <p style={{ padding: "18px 14px", color: "#555" }}>No lines in {resultTab}.</p>
                ) : (
                  shownRows.map((row) => (
                    <div className="result-row" key={row.id}>
                      <div>
                        <strong className="mono">{row.number}</strong>
                        <small>
                          {row.employee} · {row.department}
                        </small>
                      </div>
                      <span className="mono">{formatMoney(row.billedAmount)}</span>
                      <span className="mono">{formatMoney(row.expectedAmount)}</span>
                      <strong className={`mono ${row.difference > 0 ? "positive" : ""}`}>
                        {row.difference > 0 ? "+" : ""}
                        {formatMoney(row.difference)}
                      </strong>
                      <div>
                        <span className="reason-chip">{row.reason || "Matched"}</span>
                        {row.uncertain && <small className="manual">Verify manually</small>}
                      </div>
                      {row.verified ? (
                        <button className="verified-button" disabled>
                          <Icon name="check" size={17} /> Verified
                        </button>
                      ) : row.uncertain ? (
                        <button
                          onClick={() => {
                            setReviewRow(row);
                            setReviewNote("");
                          }}
                        >
                          Review
                        </button>
                      ) : (
                        <button className="verified-button" onClick={() => void markVerified(row.id)}>
                          <Icon name="check" size={17} /> Mark verified
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </section>
          )}

          <aside className="caution-banner">
            <span>
              <Icon name="alert" />
            </span>
            <p>
              <strong>{banner}</strong> Verify before any change. Savings here are for review only and never auto-deactivate SIMs.
            </p>
          </aside>
        </div>
      </main>

      {reviewRow && (
        <>
          <button className="drawer-scrim" onClick={() => setReviewRow(null)} />
          <aside className="review-drawer">
            <header>
              <div>
                <span>Bill line review</span>
                <h2>{reviewRow.number}</h2>
              </div>
              <button onClick={() => setReviewRow(null)}>
                <Icon name="close" />
              </button>
            </header>
            <div className="review-alert">
              <Icon name="eye" />
              <div>
                <strong>Verify manually</strong>
                <p>Compare this charge with the provider invoice before making any inventory change.</p>
              </div>
            </div>
            <dl>
              <div>
                <dt>Employee</dt>
                <dd>{reviewRow.employee}</dd>
              </div>
              <div>
                <dt>Department</dt>
                <dd>{reviewRow.department}</dd>
              </div>
              <div>
                <dt>Billed</dt>
                <dd>{formatMoney(reviewRow.billedAmount)}</dd>
              </div>
              <div>
                <dt>Expected</dt>
                <dd>{formatMoney(reviewRow.expectedAmount)}</dd>
              </div>
              <div>
                <dt>Reason</dt>
                <dd>{reviewRow.reason || "Verify manually"}</dd>
              </div>
            </dl>
            <label style={{ display: "grid", gap: 6, marginBottom: 14, fontWeight: 700 }}>
              Verification note
              <input
                style={{ height: 48, border: "2px solid #000", padding: "0 12px" }}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Optional note for the audit log"
              />
            </label>
            <button
              className="primary-button"
              onClick={async () => {
                await markVerified(reviewRow.id, reviewNote.trim() || undefined);
                setReviewRow(null);
              }}
            >
              Mark verified
            </button>
          </aside>
        </>
      )}
      {toast && (
        <div className="toast">
          <span>
            <Icon name="check" size={18} />
          </span>
          <strong>{toast}</strong>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <OperatorAuthGate>
      <BillsContent />
    </OperatorAuthGate>
  );
}
