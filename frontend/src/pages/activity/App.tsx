import { useCallback, useEffect, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import OperatorAuthGate, { FetchErrorBanner, OperatorBadge } from "../../components/OperatorAuthGate";
import { apiDownloadBlob, apiFetch } from "../../lib/api";
import { appPath, onHandoverEvent, type LogEntry } from "../../lib/store";

type IconName = "home" | "inventory" | "handover" | "bill" | "report" | "menu" | "close" | "search" | "download" | "chevron" | "arrow" | "check" | "lock";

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
    download: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 19h16" /></>,
    chevron: <path d="m7 9 5 5 5-5" />,
    arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    lock: <><rect x="5" y="10" width="14" height="11" rx="1" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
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

type Activity = {
  id: string;
  iso: string;
  time: string;
  action: string;
  asset: string;
  details: string;
  who: string;
  ts: string;
};

function stamp(ts: string) {
  const d = new Date(ts);
  const t = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString()
    ? `Today, ${t}`
    : `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}, ${t}`;
}

function actionTone(action: string) {
  if (["Status changed", "Chased", "Handover rejected"].includes(action)) return "orange";
  if (["Asset issued", "Transferred", "Handover opened"].includes(action)) return "sky";
  if (["Returned", "SIM created", "Mobile registered", "Asset returned"].includes(action)) return "mint";
  return "grey";
}

function ActivityContent() {
  const [mobileNav, setMobileNav] = useState(false);
  const [entries, setEntries] = useState<Activity[]>([]);
  const [actionOptions, setActionOptions] = useState<string[]>(["All actions"]);
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("All actions");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [toast, setToast] = useState("");
  const [selected, setSelected] = useState<Activity | null>(null);

  const loadActivity = useCallback(async () => {
    setError(null);
    const params = new URLSearchParams({ limit: "200" });
    if (search.trim()) params.set("q", search.trim());
    if (action !== "All actions") params.set("action", action);
    if (fromDate) params.set("dateFrom", fromDate);
    if (toDate) params.set("dateTo", toDate);

    try {
      const res = await apiFetch<{ entries: LogEntry[]; actions: string[] }>(`/activity?${params.toString()}`);
      setEntries(
        (res.entries || []).map((e) => ({
          id: e.id,
          ts: e.ts,
          iso: e.ts.slice(0, 10),
          time: stamp(e.ts),
          action: e.action,
          asset: e.asset,
          details: e.details,
          who: e.who,
        })),
      );
      setActionOptions(["All actions", ...(res.actions || [])]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load activity log.");
    } finally {
      setLoading(false);
    }
  }, [search, action, fromDate, toDate]);

  useEffect(() => {
    setLoading(true);
    const t = window.setTimeout(() => {
      void loadActivity();
    }, 120);
    return () => window.clearTimeout(t);
  }, [loadActivity]);

  useEffect(() => {
    return onHandoverEvent(() => {
      void loadActivity();
    });
  }, [loadActivity]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function download(format: string) {
    setDownloadOpen(false);
    const formatKey = format === "Excel" ? "xlsx" : format.toLowerCase();
    try {
      const res = await apiDownloadBlob("/reports", {
        method: "POST",
        fallbackFilename: `simdesk-activity-${new Date().toISOString().slice(0, 10)}.${formatKey}`,
        body: JSON.stringify({
          report: "activity_log",
          groupBy: "none",
          format: formatKey,
        }),
      });
      setToast(`${res.filename} downloaded`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not download log");
    }
  }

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
            <button className={item.label === "Reports" ? "nav-item active" : "nav-item"} key={item.label}>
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
          <div className="breadcrumb">Reports / Activity</div>
          <OperatorBadge />
        </header>
        <div className="page">
          <section className="page-head">
            <div>
              <span>10</span>
              <h1>Reports</h1>
              <p>Every inventory and billing change, in order.</p>
            </div>
          </section>
          <div className="report-tabs">
            <button onClick={() => window.location.assign(appPath("/reports/analytics/index.html"))}>Analytics</button>
            <button onClick={() => window.location.assign(appPath("/reports/downloads/index.html"))}>Downloads</button>
            <button className="active">Activity</button>
          </div>

          {error && <FetchErrorBanner message={error} onRetry={() => void loadActivity()} />}

          <section className="filters">
            <label className="search-field">
              <Icon name="search" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search asset, detail or person"
              />
            </label>
            <label className="select-field">
              Action
              <select value={action} onChange={(event) => setAction(event.target.value)}>
                {actionOptions.map((option) => (
                  <option key={option}>{option}</option>
                ))}
              </select>
            </label>
            <div className="date-range">
              <label>
                From
                <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} />
              </label>
              <span>to</span>
              <label>
                To
                <input type="date" value={toDate} min={fromDate} onChange={(event) => setToDate(event.target.value)} />
              </label>
            </div>
            <div className="download-wrap">
              <button className="download-button" onClick={() => setDownloadOpen((open) => !open)}>
                <Icon name="download" /> Download <Icon name="chevron" size={17} />
              </button>
              {downloadOpen && (
                <div className="download-menu">
                  <p>Exports the activity log ({entries.length} visible entries)</p>
                  {["PDF", "Excel", "CSV"].map((format) => (
                    <button onClick={() => void download(format)} key={format}>
                      <span>{format}</span>
                      <Icon name="download" size={18} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>

          <div className="immutable-line">
            <Icon name="lock" size={19} />
            <p>Entries can’t be edited or deleted. A mistake gets a correcting entry.</p>
            <span>{entries.length} entries</span>
          </div>

          <section className="activity-table">
            <div className="activity-row activity-labels">
              <span>Time</span>
              <span>Action</span>
              <span>Asset</span>
              <span>Details</span>
              <span>Who</span>
              <span />
            </div>
            {loading ? (
              <p style={{ padding: 16 }}>Loading activity log…</p>
            ) : (
              entries.map((entry) => (
                <button className="activity-row" onClick={() => setSelected(entry)} key={entry.id}>
                  <time>{entry.time}</time>
                  <span className={`action-chip ${actionTone(entry.action)}`}>
                    <i />
                    {entry.action}
                  </span>
                  <strong className="mono">{entry.asset}</strong>
                  <span className="details">{entry.details}</span>
                  <span>{entry.who}</span>
                  <Icon name="arrow" size={19} />
                </button>
              ))
            )}
            {!loading && !entries.length && (
              <div className="empty-state">
                <span>
                  <Icon name="search" size={28} />
                </span>
                <h2>No activity found</h2>
                <p>Try a different search, action or date range.</p>
                <button
                  onClick={() => {
                    setSearch("");
                    setAction("All actions");
                    setFromDate("");
                    setToDate("");
                  }}
                >
                  Clear filters
                </button>
              </div>
            )}
          </section>
        </div>
      </main>

      {selected && (
        <>
          <button className="drawer-scrim" onClick={() => setSelected(null)} />
          <aside className="detail-drawer">
            <header>
              <div>
                <span>Activity entry</span>
                <h2>{selected.action}</h2>
              </div>
              <button onClick={() => setSelected(null)}>
                <Icon name="close" />
              </button>
            </header>
            <div className="entry-status">
              <span className={`action-chip ${actionTone(selected.action)}`}>
                <i />
                {selected.action}
              </span>
              <time>{selected.time}</time>
            </div>
            <section>
              <span className="detail-label">Asset or file</span>
              <strong className="mono asset-name">{selected.asset}</strong>
            </section>
            <section>
              <span className="detail-label">Recorded details</span>
              <p>{selected.details}</p>
            </section>
            <section className="audit-meta">
              <span className="detail-label">Audit record</span>
              <dl>
                <div>
                  <dt>Recorded by</dt>
                  <dd>{selected.who}</dd>
                </div>
                <div>
                  <dt>Date</dt>
                  <dd>{selected.time}</dd>
                </div>
                <div>
                  <dt>Entry ID</dt>
                  <dd className="mono">ACT-{String(selected.id).padStart(6, "0")}</dd>
                </div>
              </dl>
            </section>
            <div className="drawer-note">
              <Icon name="lock" />
              <p>This is a permanent entry. Corrections are added as a new linked entry.</p>
            </div>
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
      <ActivityContent />
    </OperatorAuthGate>
  );
}
