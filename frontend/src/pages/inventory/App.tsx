import { useCallback, useEffect, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import OperatorAuthGate, { FetchErrorBanner, OperatorBadge } from "../../components/OperatorAuthGate";
import QrCode, { qrPngDataUrl } from "../../lib/QrCode";
import { apiDownloadBlob, apiFetch } from "../../lib/api";
import {
  appPath,
  effectiveDepartment,
  handoverUrl,
  holderName,
  normalizeBackendAsset,
  onHandoverEvent,
  recordReturn,
  revealAsset,
  rupees,
  setAssetStatus,
  type Asset,
  type LogEntry,
} from "../../lib/store";

type IconName =
  | "home"
  | "inventory"
  | "handover"
  | "bill"
  | "report"
  | "menu"
  | "search"
  | "plus"
  | "filter"
  | "download"
  | "chevron"
  | "close"
  | "arrow"
  | "check"
  | "printer"
  | "eye";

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

type RecordItem = {
  id: string;
  number: string;
  holder: string;
  department: string;
  status: "Available" | "Issued" | "Inactive" | "Lost" | "Damaged";
  charge: string;
  type: "SIM" | "Mobile";
  operator: string;
  registeredAt: string;
  issuedAt: string;
  hasHolder: boolean;
  model: string;
};

const statusOptions = ["All", "Available", "Issued", "Inactive", "Lost or damaged"];
const departmentOptions = ["PU", "Degree", "B.Tech", "MBA", "BBA", "Others"];
const operatorOptions = ["Airtel", "Jio", "Vi", "BSNL"];

function StatusChip({ status }: { status: RecordItem["status"] }) {
  const tone = status === "Available" ? "mint" : status === "Issued" ? "sky" : status === "Inactive" ? "grey" : "pink";
  return (
    <span className={`status-chip ${tone}`}>
      <i />
      {status}
    </span>
  );
}

function toRecordItem(a: Asset): RecordItem {
  const emptyDb = { assets: [], people: [], handovers: [], log: [] };
  return {
    id: a.id,
    number: a.type === "SIM" ? a.number ?? "—" : a.imei ?? a.serial ?? "—",
    holder: holderName(emptyDb, a),
    department: effectiveDepartment(emptyDb, a),
    status: a.status,
    charge: rupees(a.charge),
    type: a.type,
    operator: a.operator ?? "",
    registeredAt: a.registeredAt,
    issuedAt: a.issuedAt ?? "",
    hasHolder: !!a.holderId,
    model: a.type === "SIM" ? `${a.operator ?? ""} ${a.plan ?? ""}`.trim() : a.device ?? "",
  };
}

function InventoryContent() {
  const initialParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const initialDepts = (initialParams.get("department") ?? "").split(",").filter((d) => departmentOptions.includes(d));

  const [mobileNav, setMobileNav] = useState(false);
  const [kind, setKind] = useState<"SIMs" | "Mobiles">(initialParams.get("type") === "MOBILE" ? "Mobiles" : "SIMs");
  const [status, setStatus] = useState(() => {
    const v = initialParams.get("status") ?? "All";
    return statusOptions.includes(v) ? v : "All";
  });
  const [query, setQuery] = useState(() => initialParams.get("q") ?? "");
  const [filters, setFilters] = useState<string[]>(initialDepts);
  const [draftFilters, setDraftFilters] = useState<string[]>(initialDepts);
  const [employee, setEmployee] = useState(() => initialParams.get("employee") ?? "");
  const [dateType, setDateType] = useState(() =>
    initialParams.get("dateType") === "issue" ? "Issue date" : "Registration date",
  );
  const [dateFrom, setDateFrom] = useState(() => initialParams.get("dateFrom") ?? "");
  const [dateTo, setDateTo] = useState(() => initialParams.get("dateTo") ?? "");

  const [records, setRecords] = useState<RecordItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [filterOpen, setFilterOpen] = useState(false);
  const [detail, setDetail] = useState<RecordItem | null>(null);
  const [detailHistory, setDetailHistory] = useState<LogEntry[]>([]);
  const [detailQrUrl, setDetailQrUrl] = useState("");
  const [revealedNumber, setRevealedNumber] = useState<string | null>(null);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [includeFullNumbers, setIncludeFullNumbers] = useState(false);
  const [exporting, setExporting] = useState("");
  const [mutating, setMutating] = useState(false);
  const [toast, setToast] = useState("");

  const fetchInventory = useCallback(async () => {
    setError(null);
    const params = new URLSearchParams();
    params.set("type", kind === "SIMs" ? "SIM" : "MOBILE");
    params.set("limit", "200");
    if (status !== "All") params.set("status", status);
    if (query.trim()) params.set("q", query.trim());
    const depts = filters.filter((f) => departmentOptions.includes(f));
    const ops = filters.filter((f) => operatorOptions.includes(f));
    if (depts.length) params.set("department", depts.join(","));
    if (ops.length) params.set("operator", ops.join(","));
    if (employee.trim()) params.set("employee", employee.trim());
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);
    if (dateFrom || dateTo) params.set("dateType", dateType === "Issue date" ? "issue" : "registration");

    try {
      const res = await apiFetch<{ assets: unknown[]; total: number }>(`/assets?${params.toString()}`);
      setRecords((res.assets || []).map((a) => toRecordItem(normalizeBackendAsset(a))));
      setTotalCount(res.total ?? res.assets.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load inventory.");
    } finally {
      setLoading(false);
    }
  }, [kind, status, query, filters, employee, dateType, dateFrom, dateTo]);

  useEffect(() => {
    setLoading(true);
    const handle = window.setTimeout(() => {
      void fetchInventory();
    }, 120);
    return () => window.clearTimeout(handle);
  }, [fetchInventory]);

  useEffect(() => {
    return onHandoverEvent(() => {
      void fetchInventory();
    });
  }, [fetchInventory]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function toggleDraft(value: string) {
    setDraftFilters((current) =>
      current.includes(value) ? current.filter((item) => item !== value) : [...current, value],
    );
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

  async function openDetails(record: RecordItem) {
    setRevealedNumber(null);
    setDetail(record);
    setDetailHistory([]);
    setDetailQrUrl(handoverUrl(record.id));
    try {
      const res = await apiFetch<{
        asset: unknown;
        qrUrl?: string;
        history?: Array<{ id: string; ts: string; action: string; details: string; actor: string }>;
      }>(`/assets/${encodeURIComponent(record.id)}`);
      const normalized = normalizeBackendAsset(res.asset);
      setDetail(toRecordItem(normalized));
      if (res.qrUrl) setDetailQrUrl(res.qrUrl);
      setDetailHistory(
        (res.history || []).map((h) => ({
          id: h.id,
          ts: h.ts,
          action: h.action,
          asset: record.id,
          details: h.details,
          who: h.actor,
        })),
      );
    } catch {
      // keep summary row visible if detail fetch fails
    }
  }

  async function toggleReveal() {
    if (!detail) return;
    if (revealedNumber) {
      setRevealedNumber(null);
      return;
    }
    try {
      const res = await revealAsset(detail.id);
      setRevealedNumber(detail.type === "SIM" ? res.number ?? detail.number : res.imei ?? detail.number);
      setToast("Number reveal logged");
      void openDetails(detail);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not reveal identifier");
    }
  }

  async function exportRecords(format: string) {
    if (includeFullNumbers && !window.confirm("Exporting full unmasked numbers will be written to the audit log. Continue?")) {
      return;
    }
    setExporting(format);
    const sims = kind === "SIMs";
    const formatKey = format === "Excel" ? "xlsx" : format.toLowerCase();
    try {
      await apiDownloadBlob("/reports", {
        method: "POST",
        fallbackFilename: `simdesk-${sims ? "sims" : "mobiles"}-${new Date().toISOString().slice(0, 10)}.${formatKey}`,
        body: JSON.stringify({
          report: sims ? "sim_inventory" : "mobile_inventory",
          groupBy: "none",
          departments: filters.filter((f) => departmentOptions.includes(f)),
          format: formatKey,
          includeFullNumbers,
          confirmFullNumbers: includeFullNumbers,
        }),
      });
      setDownloadOpen(false);
      setToast(`${format} downloaded`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExporting("");
    }
  }

  async function handleAction(fn: () => Promise<unknown>, successToast: string) {
    setMutating(true);
    try {
      await fn();
      setDetail(null);
      setToast(successToast);
      void fetchInventory();
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Action failed");
    } finally {
      setMutating(false);
    }
  }

  const countText = `${totalCount} ${totalCount === 1 ? "record" : "records"}`;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
        <div className="brand">
          <img src={logo} alt="HKBK Group of Institutions" />
          <span>SIM Desk</span>
        </div>
        <button className="mobile-close" onClick={() => setMobileNav(false)} aria-label="Close menu">
          <Icon name="close" />
        </button>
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
          <div>
            <strong>System online</strong>
            <small>Live sync enabled</small>
          </div>
        </div>
      </aside>
      {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} aria-label="Close menu" />}

      <main>
        <header className="topbar">
          <button className="menu-button" onClick={() => setMobileNav(true)} aria-label="Open menu">
            <Icon name="menu" />
          </button>
          <div className="breadcrumb">Inventory / All records</div>
          <OperatorBadge />
        </header>

        <div className="page">
          <section className="page-head">
            <div>
              <span>02</span>
              <h1>Inventory</h1>
              <p>Find, filter and manage every SIM and mobile.</p>
            </div>
            <button className="primary-button" onClick={() => setRegisterOpen(true)}>
              <Icon name="plus" /> Register new
            </button>
          </section>

          {error && <FetchErrorBanner message={error} onRetry={() => void fetchInventory()} />}

          <label className="search-field">
            <Icon name="search" size={24} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search number, ICCID, IMEI, model or employee"
              aria-label="Search inventory"
            />
            {query && (
              <button onClick={() => setQuery("")} aria-label="Clear search">
                <Icon name="close" size={20} />
              </button>
            )}
          </label>

          <section className="controls">
            <div className="control-line">
              <div className="segment" aria-label="Inventory type">
                {(["SIMs", "Mobiles"] as const).map((item) => (
                  <button className={kind === item ? "active" : ""} onClick={() => setKind(item)} key={item}>
                    {item}
                  </button>
                ))}
              </div>
              <div className="status-tabs">
                {statusOptions.map((item) => (
                  <button className={status === item ? "active" : ""} onClick={() => setStatus(item)} key={item}>
                    {item}
                  </button>
                ))}
              </div>
              <button
                className="filter-button"
                onClick={() => {
                  setDraftFilters(filters);
                  setFilterOpen(true);
                }}
              >
                <Icon name="filter" /> Filters <b>{filters.length}</b>
              </button>
            </div>
            {filters.length > 0 && (
              <div className="applied-filters">
                {filters.map((filter) => (
                  <button
                    onClick={() => setFilters((current) => current.filter((item) => item !== filter))}
                    key={filter}
                  >
                    {filter}
                    <Icon name="close" size={15} />
                  </button>
                ))}
              </div>
            )}
          </section>

          <div className="table-meta">
            <span>{countText}</span>
            <div className="download-wrap">
              <button className="download-button" onClick={() => setDownloadOpen((open) => !open)}>
                <Icon name="download" /> Download <Icon name="chevron" size={18} />
              </button>
              {downloadOpen && (
                <div className="download-menu">
                  <p>Exports the {totalCount} filtered records</p>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 4px", fontSize: 14 }}>
                    <input
                      type="checkbox"
                      checked={includeFullNumbers}
                      onChange={(e) => setIncludeFullNumbers(e.target.checked)}
                    />
                    Include full numbers (logged)
                  </label>
                  {["PDF", "Excel", "CSV"].map((format) => (
                    <button disabled={!!exporting} onClick={() => void exportRecords(format)} key={format}>
                      <span>{format}</span>
                      {exporting === format ? <i className="spinner" /> : <Icon name="download" size={18} />}
                    </button>
                  ))}
                  {exporting && <small>Preparing {exporting} export…</small>}
                </div>
              )}
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>{kind === "SIMs" ? "Number" : "IMEI"}</th>
                  <th>Holder</th>
                  <th>Department</th>
                  <th>Status</th>
                  <th>Charge</th>
                </tr>
              </thead>
              <tbody>
                {loading
                  ? Array.from({ length: 6 }).map((_, index) => (
                      <tr className="loading-row" key={index}>
                        {Array.from({ length: 6 }).map((__, cell) => (
                          <td key={cell}>
                            <i />
                          </td>
                        ))}
                      </tr>
                    ))
                  : records.map((record) => (
                      <tr onClick={() => void openDetails(record)} key={record.id}>
                        <td className="mono">
                          <strong>{record.id}</strong>
                        </td>
                        <td className="mono">{record.number}</td>
                        <td title={record.holder}>{record.holder}</td>
                        <td>{record.department}</td>
                        <td>
                          <StatusChip status={record.status} />
                        </td>
                        <td className="mono">{record.charge}</td>
                      </tr>
                    ))}
              </tbody>
            </table>
            {!loading && records.length === 0 && (
              <div className="no-results">
                <span>
                  <Icon name="search" size={28} />
                </span>
                <h2>No matching records</h2>
                <p>Try another search or remove the applied filters.</p>
                <button onClick={clearFilters}>Clear filters</button>
              </div>
            )}
          </div>
        </div>
      </main>

      {filterOpen && (
        <>
          <button className="drawer-scrim" onClick={() => setFilterOpen(false)} aria-label="Close filters" />
          <aside className="drawer filter-drawer" aria-label="Inventory filters">
            <div className="drawer-head">
              <div>
                <span className="eyebrow">Narrow the list</span>
                <h2>Filters</h2>
              </div>
              <button onClick={() => setFilterOpen(false)} aria-label="Close filters">
                <Icon name="close" />
              </button>
            </div>
            <fieldset>
              <legend>Department</legend>
              <div className="check-grid">
                {departmentOptions.map((item) => (
                  <label key={item}>
                    <input
                      type="checkbox"
                      checked={draftFilters.includes(item)}
                      onChange={() => toggleDraft(item)}
                    />
                    <span>{item}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>Operator</legend>
              <div className="check-grid">
                {operatorOptions.map((item) => (
                  <label key={item}>
                    <input
                      type="checkbox"
                      checked={draftFilters.includes(item)}
                      onChange={() => toggleDraft(item)}
                    />
                    <span>{item}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="field-label">
              Employee
              <input
                value={employee}
                onChange={(event) => setEmployee(event.target.value)}
                placeholder="Search employee name"
              />
            </label>
            <fieldset>
              <legend>Date</legend>
              <div className="date-type">
                {["Registration date", "Issue date"].map((item) => (
                  <button
                    className={dateType === item ? "active" : ""}
                    onClick={() => setDateType(item)}
                    key={item}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <div className="date-range">
                <label>
                  From
                  <input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
                </label>
                <label>
                  To
                  <input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
                </label>
              </div>
            </fieldset>
            <div className="drawer-actions">
              <button className="clear-button" onClick={clearFilters}>
                Clear all
              </button>
              <button className="primary-button" onClick={applyFilters}>
                Apply filters
              </button>
            </div>
          </aside>
        </>
      )}

      {detail && (
        <>
          <button className="drawer-scrim" onClick={() => setDetail(null)} aria-label="Close details" />
          <aside className="drawer detail-drawer" aria-label={`${detail.id} details`}>
            <div className="drawer-head">
              <div>
                <span className="eyebrow">{detail.type} record</span>
                <h2>{detail.id}</h2>
              </div>
              <button onClick={() => setDetail(null)} aria-label="Close details">
                <Icon name="close" />
              </button>
            </div>
            <section className="detail-summary">
              <div>
                <label>{detail.type === "SIM" ? "Mobile number" : "IMEI"}</label>
                <strong className="mono">{revealedNumber ?? detail.number}</strong>
              </div>
              <button onClick={() => void toggleReveal()}>
                <Icon name="eye" size={19} />
                {revealedNumber ? "Hide" : "Show"}
              </button>
              <StatusChip status={detail.status} />
            </section>
            <section className="qr-section">
              <QrCode text={detailQrUrl || handoverUrl(detail.id)} size={120} label={`QR for ${detail.id}`} />
              <div>
                <strong>Asset QR</strong>
                <p className="mono">{detail.id}</p>
                <small className="mono qr-fallback-url">{detailQrUrl || handoverUrl(detail.id)}</small>
                <div>
                  <button
                    onClick={async () => {
                      const a = document.createElement("a");
                      a.href = await qrPngDataUrl(detailQrUrl || handoverUrl(detail.id));
                      a.download = `${detail.id}-qr.png`;
                      a.click();
                    }}
                  >
                    <Icon name="download" size={18} /> Download
                  </button>
                  <button onClick={() => window.print()}>
                    <Icon name="printer" size={18} /> Print
                  </button>
                </div>
              </div>
            </section>
            <section className="holder-section">
              <span className="detail-label">Current holder</span>
              <strong>{detail.holder}</strong>
              <p>{detail.department}</p>
            </section>
            <section className="history">
              <span className="detail-label">History</span>
              {detailHistory.slice(0, 6).map((e) => (
                <div key={e.id}>
                  <i />
                  <p>
                    <strong>{e.action}</strong>
                    <small>
                      {new Date(e.ts).toLocaleString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                      . {e.who}. {e.details}
                    </small>
                  </p>
                </div>
              ))}
              {detailHistory.length === 0 && (
                <div>
                  <i />
                  <p>
                    <strong>No history yet</strong>
                  </p>
                </div>
              )}
            </section>
            <div className="allowed-actions">
              {detail.status === "Available" && (
                <button
                  className="primary-button"
                  disabled={mutating}
                  onClick={() =>
                    window.location.assign(appPath(`/handovers/issue/index.html?asset=${detail.id}`))
                  }
                >
                  Issue this {detail.type.toLowerCase()}
                </button>
              )}
              {detail.status === "Issued" && (
                <>
                  <button
                    className="primary-button"
                    disabled={mutating}
                    onClick={() =>
                      void handleAction(
                        () => recordReturn(detail.id, "Good", "Returned from inventory panel"),
                        "Returned. Asset is Available.",
                      )
                    }
                  >
                    Record return
                  </button>
                  <button
                    className="danger-button"
                    disabled={mutating}
                    onClick={() =>
                      void handleAction(
                        () => setAssetStatus(detail.id, "Lost", "Marked lost from the inventory panel"),
                        "Marked as lost",
                      )
                    }
                  >
                    Mark as lost
                  </button>
                </>
              )}
              {detail.status === "Inactive" && (
                <button
                  className="primary-button"
                  disabled={mutating}
                  onClick={() =>
                    void handleAction(
                      () =>
                        setAssetStatus(
                          detail.id,
                          detail.hasHolder ? "Issued" : "Available",
                          "Reactivated",
                        ),
                      "Reactivated",
                    )
                  }
                >
                  Reactivate
                </button>
              )}
              {(detail.status === "Lost" || detail.status === "Damaged") && (
                <button
                  className="primary-button"
                  disabled={mutating}
                  onClick={() =>
                    void handleAction(
                      () => setAssetStatus(detail.id, "Available", "Marked as found and back in stock"),
                      "Back in stock",
                    )
                  }
                >
                  Mark as found
                </button>
              )}
            </div>
          </aside>
        </>
      )}

      {registerOpen && (
        <>
          <button
            className="drawer-scrim"
            onClick={() => setRegisterOpen(false)}
            aria-label="Close register panel"
          />
          <aside className="drawer register-drawer">
            <div className="drawer-head">
              <div>
                <span className="eyebrow">New inventory</span>
                <h2>Register new</h2>
              </div>
              <button onClick={() => setRegisterOpen(false)} aria-label="Close panel">
                <Icon name="close" />
              </button>
            </div>
            <p>Add one item at a time. Choose an inventory type to continue.</p>
            <div className="register-options">
              <button onClick={() => window.location.assign(appPath("/inventory/register/index.html?type=SIM"))}>
                <Icon name="inventory" size={28} />
                <strong>SIM</strong>
                <Icon name="arrow" />
              </button>
              <button onClick={() => window.location.assign(appPath("/inventory/register/index.html?type=Mobile"))}>
                <Icon name="inventory" size={28} />
                <strong>Mobile</strong>
                <Icon name="arrow" />
              </button>
            </div>
          </aside>
        </>
      )}

      {toast && (
        <div className="toast" role="status">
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
      <InventoryContent />
    </OperatorAuthGate>
  );
}
