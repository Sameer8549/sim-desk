import { useCallback, useEffect, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import OperatorAuthGate, { FetchErrorBanner, OperatorBadge } from "../../components/OperatorAuthGate";
import QrCode from "../../lib/QrCode";
import { apiFetch } from "../../lib/api";
import { appPath, handoverUrl, onHandoverEvent, publicAppUrl, setAssetStatus } from "../../lib/store";

type IconName =
  | "home"
  | "inventory"
  | "handover"
  | "bill"
  | "report"
  | "menu"
  | "close"
  | "search"
  | "sim"
  | "mobile"
  | "arrow"
  | "check"
  | "clock"
  | "alert"
  | "phone"
  | "refresh";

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

type ReturnStatus = "On time" | "Due soon" | "Overdue" | "Not responding" | "Unreturned";
type Holding = {
  id: string;
  type: "SIM" | "Mobile";
  label: string;
  issueDate: string;
  dueDate: string;
  days: string;
  status: ReturnStatus;
  quiet?: boolean;
};

type EmployeeListRow = {
  id: string;
  name: string;
  employeeId: string;
  department: string;
  heldCount: number;
  overdueCount: number;
};

type IssuedAssetSearchRow = {
  id: string;
  type: "SIM" | "Mobile";
  label: string;
  holderDbId: string;
  holderName: string;
};

type DialogState = "waiting" | "scanned" | "filled" | "rejected" | "expired";

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function StatusChip({ status }: { status: ReturnStatus }) {
  const tone = status === "On time" ? "mint" : status === "Unreturned" ? "pink" : "orange";
  return (
    <span className={`status-chip ${tone}`}>
      <i />
      {status}
    </span>
  );
}

function fmtShortDate(iso?: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function returnUrlForToken(token: string, primaryAssetId?: string): string {
  if (primaryAssetId) return handoverUrl(primaryAssetId);
  return `${publicAppUrl()}/employee-return-transfer/index.html?mode=return&t=${encodeURIComponent(token)}`;
}

function ReturnContent() {
  const [mobileNav, setMobileNav] = useState(false);
  const [mode, setMode] = useState<"By employee" | "By asset">("By employee");
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get("q") ?? "");

  const [employees, setEmployees] = useState<EmployeeListRow[]>([]);
  const [assetMatches, setAssetMatches] = useState<IssuedAssetSearchRow[]>([]);
  const [person, setPerson] = useState<EmployeeListRow | null>(null);
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [noDuesStatus, setNoDuesStatus] = useState<"WAITING" | "RELEASED">("WAITING");
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selected, setSelected] = useState<string[]>([]);
  const [condition, setCondition] = useState<"Good" | "Damaged">("Good");
  const [damageReason, setDamageReason] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogState, setDialogState] = useState<DialogState>("waiting");
  const [batchInfo, setBatchInfo] = useState<{
    batchId: string;
    token: string;
    code: string;
    expiresAt: string;
  } | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");

  const [actionItem, setActionItem] = useState<Holding | null>(null);
  const [actionMode, setActionMode] = useState("");
  const [actionReason, setActionReason] = useState("");
  const [headConfirmLink, setHeadConfirmLink] = useState("");
  const [exitOpen, setExitOpen] = useState(false);

  const loadPersonDetail = useCallback(async (employeeId: string, preserveSelection = false) => {
    setDetailLoading(true);
    try {
      const res = await apiFetch<{
        employee: { id: string; name: string; employeeId: string; department: string };
        holdings: Array<{
          id: string;
          type: "SIM" | "MOBILE";
          number: string | null;
          imei: string | null;
          operator: string | null;
          device: string | null;
          issuedAt: string | null;
          dueDate: string | null;
          daysHeld: number;
          ladderStatus: ReturnStatus;
          quiet?: boolean;
        }>;
        heldCount: number;
        overdueCount: number;
        noDuesStatus: "WAITING" | "RELEASED";
      }>(`/employees/${encodeURIComponent(employeeId)}`);
      setPerson({
        id: res.employee.id,
        name: res.employee.name,
        employeeId: res.employee.employeeId,
        department: res.employee.department,
        heldCount: res.heldCount,
        overdueCount: res.overdueCount,
      });
      setHoldings(
        res.holdings.map((h) => ({
          id: h.id,
          type: h.type === "MOBILE" ? "Mobile" : "SIM",
          label:
            h.type === "MOBILE"
              ? h.device || h.imei || h.id
              : `${h.number || h.id}${h.operator ? ` · ${h.operator}` : ""}`,
          issueDate: fmtShortDate(h.issuedAt),
          dueDate: fmtShortDate(h.dueDate),
          days: `${h.daysHeld} ${h.daysHeld === 1 ? "day" : "days"}`,
          status: h.ladderStatus,
          quiet: h.quiet,
        })),
      );
      setNoDuesStatus(res.noDuesStatus);
      if (!preserveSelection) setSelected([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load employee holdings.");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const loadEmployees = useCallback(
    async (search = "") => {
      setError(null);
      try {
        const res = await apiFetch<{ employees: EmployeeListRow[] }>(
          `/employees${search ? `?search=${encodeURIComponent(search)}` : ""}`,
        );
        const list = res.employees || [];
        setEmployees(list);
        if (!person && list.length > 0) {
          const urlEmp = new URLSearchParams(window.location.search).get("employee");
          const preferred =
            (urlEmp && list.find((e) => e.id === urlEmp || e.employeeId === urlEmp)) ||
            list.find((e) => e.heldCount > 0) ||
            list[0];
          if (preferred) {
            await loadPersonDetail(preferred.id);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load employees.");
      } finally {
        setLoading(false);
      }
    },
    [loadPersonDetail, person],
  );

  useEffect(() => {
    void loadEmployees();
  }, [loadEmployees]);

  useEffect(() => {
    if (mode !== "By asset" || !query.trim()) {
      setAssetMatches([]);
      return;
    }
    const handle = window.setTimeout(() => {
      apiFetch<{
        assets: Array<{
          id: string;
          type: "SIM" | "MOBILE";
          number: string | null;
          imei: string | null;
          operator: string | null;
          device: string | null;
          holderId: string | null;
          holder?: { name: string } | null;
        }>;
      }>(`/assets?status=Issued&q=${encodeURIComponent(query.trim())}&limit=25`)
        .then((res) => {
          setAssetMatches(
            (res.assets || [])
              .filter((a) => a.holderId)
              .map((a) => ({
                id: a.id,
                type: a.type === "MOBILE" ? "Mobile" : "SIM",
                label:
                  a.type === "MOBILE"
                    ? a.device || a.imei || a.id
                    : `${a.number || a.id}${a.operator ? ` · ${a.operator}` : ""}`,
                holderDbId: a.holderId!,
                holderName: a.holder?.name ?? "Holder",
              })),
          );
        })
        .catch(() => {
          setAssetMatches([]);
        });
    }, 150);
    return () => window.clearTimeout(handle);
  }, [mode, query]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    return onHandoverEvent((evt) => {
      if (batchInfo && evt.token === batchInfo.token) {
        if (evt.event === "handover.scanned" || evt.state === "SCANNED") {
          setDialogState("scanned");
        } else if (evt.event === "handover.submitted" || evt.state === "FILLED") {
          setDialogState("filled");
        } else if (evt.event === "handover.rejected" || evt.state === "REJECTED") {
          setDialogState("rejected");
        } else if (evt.event === "handover.expired" || evt.state === "EXPIRED") {
          setDialogState("expired");
        } else if (evt.event === "handover.approved" || evt.state === "APPROVED") {
          setDialogOpen(false);
          if (person) void loadPersonDetail(person.id);
        }
      } else if (evt.event === "handover.approved" && person) {
        void loadPersonDetail(person.id, true);
      }
    });
  }, [batchInfo, person, loadPersonDetail]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const seconds = batchInfo ? Math.max(0, Math.round((Date.parse(batchInfo.expiresAt) - now) / 1000)) : 0;
  useEffect(() => {
    if (dialogOpen && dialogState === "waiting" && batchInfo && Date.parse(batchInfo.expiresAt) <= now) {
      setDialogState("expired");
    }
  }, [dialogOpen, dialogState, batchInfo, now]);

  const searchResults = query.trim()
    ? employees.filter((item) =>
        `${item.name} ${item.employeeId} ${item.department}`.toLowerCase().includes(query.toLowerCase()),
      )
    : employees;

  function toggleHolding(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  async function openReturn() {
    if (!person || !selected.length || (condition === "Damaged" && !damageReason.trim())) return;
    setBusy(true);
    try {
      const res = await apiFetch<{
        batchId: string;
        token: string;
        code: string;
        expiresAt: string;
      }>("/returns", {
        method: "POST",
        body: JSON.stringify({
          employeeId: person.id,
          items: selected.map((assetId) => ({
            assetId,
            condition: condition === "Damaged" ? "DAMAGED" : "GOOD",
            damageNote: condition === "Damaged" ? damageReason.trim() : undefined,
          })),
        }),
      });
      setBatchInfo(res);
      setDialogState("waiting");
      setRejecting(false);
      setRejectReason("");
      setDialogOpen(true);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not open return QR");
    } finally {
      setBusy(false);
    }
  }

  async function approveReturn() {
    if (!batchInfo || !person) return;
    setBusy(true);
    try {
      await apiFetch(`/returns/${encodeURIComponent(batchInfo.batchId)}/approve`, {
        method: "POST",
      });
      setSelected([]);
      setDialogOpen(false);
      setBatchInfo(null);
      setToast(
        condition === "Damaged" ? "Return approved. Assets marked Damaged." : "Return approved. Assets are now Available.",
      );
      setCondition("Good");
      setDamageReason("");
      await Promise.all([loadPersonDetail(person.id), loadEmployees()]);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not approve return");
    } finally {
      setBusy(false);
    }
  }

  async function rejectReturn() {
    if (!batchInfo || !rejectReason.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/returns/${encodeURIComponent(batchInfo.batchId)}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      setDialogState("rejected");
      setRejecting(false);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not reject return");
    } finally {
      setBusy(false);
    }
  }

  async function runChase(modeArg: "resend" | "call") {
    if (!actionItem) return;
    setBusy(true);
    try {
      await apiFetch(`/assets/${encodeURIComponent(actionItem.id)}/chase`, {
        method: "POST",
        body: JSON.stringify({
          mode: modeArg,
          note: modeArg === "call" ? "Call attempt logged from Returns desk" : "WhatsApp reminder resent",
        }),
      });
      setToast(modeArg === "call" ? "Call attempt logged" : "Reminder sent and logged");
      setActionItem(null);
      setActionMode("");
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Failed to log chase");
    } finally {
      setBusy(false);
    }
  }

  async function submitOverdueAction() {
    if (!actionItem || !actionReason.trim() || !person) return;
    setBusy(true);
    try {
      if (actionMode === "manual") {
        const res = await apiFetch<{ confirmationUrl: string }>(
          `/assets/${encodeURIComponent(actionItem.id)}/return-without-employee`,
          {
            method: "POST",
            body: JSON.stringify({ reason: actionReason.trim() }),
          },
        );
        setHeadConfirmLink(res.confirmationUrl);
        setToast("Return recorded and department-head link created");
      } else if (actionMode === "lost") {
        await setAssetStatus(actionItem.id, "Lost", actionReason.trim());
        setToast("Asset marked Lost");
      } else if (actionMode === "suspension") {
        await apiFetch(`/assets/${encodeURIComponent(actionItem.id)}/suspension-draft`, {
          method: "POST",
          body: JSON.stringify({ reason: actionReason.trim() }),
        });
        setToast("Suspension request saved as a draft");
      }
      if (actionMode !== "manual") {
        setActionItem(null);
        setActionMode("");
        setActionReason("");
      }
      await loadPersonDetail(person.id);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  const overdueCount = holdings.filter((item) =>
    ["Overdue", "Not responding", "Unreturned"].includes(item.status),
  ).length;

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
        <nav>
          {navItems.map((item) => (
            <button className={item.label === "Handovers" ? "nav-item active" : "nav-item"} key={item.label}>
              <Icon name={item.icon} />
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="live-dot" />
          <div>
            <strong>System online</strong>
            <small>Live SSE connected</small>
          </div>
        </div>
      </aside>
      {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} />}

      <main>
        <header className="topbar">
          <button className="menu-button" onClick={() => setMobileNav(true)} aria-label="Open menu">
            <Icon name="menu" />
          </button>
          <div className="breadcrumb">Handovers / Return</div>
          <OperatorBadge />
        </header>
        <div className="page">
          <section className="page-head">
            <div>
              <span>05</span>
              <h1>Handovers</h1>
              <p>Start with the person and return only what they bring back.</p>
            </div>
          </section>
          <div className="main-tabs">
            <button onClick={() => window.location.assign(appPath("/handovers/issue/index.html"))}>Issue</button>
            <button className="active">Return</button>
            <button onClick={() => window.location.assign(appPath("/handovers/transfer/index.html"))}>Transfer</button>
          </div>

          {error && (
            <FetchErrorBanner
              message={error}
              onRetry={() => {
                void loadEmployees();
                if (person) void loadPersonDetail(person.id);
              }}
            />
          )}

          <div className="mode-tabs">
            <button className={mode === "By employee" ? "active" : ""} onClick={() => setMode("By employee")}>
              By employee
            </button>
            <button className={mode === "By asset" ? "active" : ""} onClick={() => setMode("By asset")}>
              By asset
            </button>
          </div>

          <section className="search-section">
            <label className="search-field">
              <Icon name="search" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={
                  mode === "By employee" ? "Search a name or employee ID" : "Search inventory ID, number or IMEI"
                }
              />
            </label>
            {query && (
              <div className="search-results">
                {mode === "By employee"
                  ? searchResults.map((result) => (
                      <button
                        onClick={() => {
                          setQuery("");
                          void loadPersonDetail(result.id);
                        }}
                        key={result.id}
                      >
                        <span className="avatar">
                          {result.name
                            .split(" ")
                            .map((part) => part[0])
                            .join("")
                            .slice(0, 2)}
                        </span>
                        <div>
                          <strong>{result.name}</strong>
                          <small>
                            {result.employeeId} · {result.department}
                          </small>
                        </div>
                        <b>
                          {result.heldCount} {result.heldCount === 1 ? "item" : "items"}
                        </b>
                        <Icon name="arrow" />
                      </button>
                    ))
                  : assetMatches.map((item) => (
                      <button
                        onClick={() => {
                          setQuery("");
                          setSelected([item.id]);
                          void loadPersonDetail(item.holderDbId, true);
                        }}
                        key={item.id}
                      >
                        <span className="avatar">
                          <Icon name={item.type === "SIM" ? "sim" : "mobile"} />
                        </span>
                        <div>
                          <strong>{item.id}</strong>
                          <small>
                            {item.label} · Held by {item.holderName}
                          </small>
                        </div>
                        <b>Issued</b>
                        <Icon name="arrow" />
                      </button>
                    ))}
              </div>
            )}
          </section>

          {loading ? (
            <div className="empty-state">
              <i className="spinner" />
              <h2>Loading employees…</h2>
            </div>
          ) : !person ? (
            <div className="empty-state">
              <span>
                <Icon name="check" size={30} />
              </span>
              <h2>No employees with issued items</h2>
              <p>Issued SIMs and mobiles will appear here once assigned to an employee.</p>
            </div>
          ) : (
            <section className="employee-panel">
              <header>
                <div className="person">
                  <span className="avatar large">
                    {person.name
                      .split(" ")
                      .map((p) => p[0])
                      .join("")
                      .slice(0, 2)}
                  </span>
                  <div>
                    <span className="eyebrow">Current holder</span>
                    <h2>{person.name}</h2>
                    <p>
                      {person.employeeId} · {person.department}
                    </p>
                  </div>
                </div>
                <button className="exit-button" onClick={() => setExitOpen(true)}>
                  Exit view <Icon name="arrow" />
                </button>
              </header>

              {detailLoading ? (
                <div className="empty-state">
                  <i className="spinner" />
                  <h2>Loading holdings…</h2>
                </div>
              ) : holdings.length ? (
                <>
                  <div className="summary-line">
                    <strong>
                      {person.name} holds {holdings.length} {holdings.length === 1 ? "item" : "items"}, {overdueCount} overdue
                    </strong>
                    <span>No-dues {noDuesStatus === "WAITING" ? "on hold" : "clear"}</span>
                  </div>
                  <div className="holdings-table">
                    <div className="holdings-head">
                      <span />
                      <span>Asset</span>
                      <span>Issue date</span>
                      <span>Due date</span>
                      <span>Days held</span>
                      <span>Status</span>
                      <span />
                    </div>
                    {holdings.map((item) => (
                      <div className={`holding-row ${selected.includes(item.id) ? "selected" : ""}`} key={item.id}>
                        <label>
                          <input
                            type="checkbox"
                            checked={selected.includes(item.id)}
                            onChange={() => toggleHolding(item.id)}
                          />
                          <span />
                        </label>
                        <div className="asset-cell">
                          <i>
                            <Icon name={item.type === "SIM" ? "sim" : "mobile"} size={19} />
                          </i>
                          <p>
                            <strong className="mono">{item.id}</strong>
                            <small>{item.label}</small>
                            {item.quiet && <em>Issued but quiet</em>}
                          </p>
                        </div>
                        <span>{item.issueDate}</span>
                        <span>{item.dueDate}</span>
                        <span>{item.days}</span>
                        <StatusChip status={item.status} />
                        <button
                          onClick={() => {
                            setActionItem(item);
                            setActionMode("");
                            setActionReason("");
                            setHeadConfirmLink("");
                          }}
                        >
                          Actions
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="return-controls">
                    <div>
                      <span className="control-label">Condition on return</span>
                      <div className="condition-switch">
                        <button
                          className={condition === "Good" ? "active" : ""}
                          onClick={() => setCondition("Good")}
                        >
                          Good
                        </button>
                        <button
                          className={condition === "Damaged" ? "active damaged" : ""}
                          onClick={() => setCondition("Damaged")}
                        >
                          Damaged
                        </button>
                      </div>
                    </div>
                    {condition === "Damaged" && (
                      <label className="damage-reason">
                        Damage reason
                        <input
                          value={damageReason}
                          onChange={(event) => setDamageReason(event.target.value)}
                          placeholder="Describe the damage"
                        />
                      </label>
                    )}
                    <button
                      className="primary-button"
                      disabled={busy || !selected.length || (condition === "Damaged" && !damageReason.trim())}
                      onClick={() => void openReturn()}
                    >
                      Open return QR <Icon name="arrow" />
                    </button>
                  </div>

                  <section className="rule-card">
                    <div className="rule-copy">
                      <span>
                        <Icon name="alert" />
                      </span>
                      <div>
                        <h3>Not responding rule</h3>
                        <p>Escalation is automatic. Operators can resend or record a call.</p>
                      </div>
                    </div>
                    <div className="rule-timeline">
                      <div className="done">
                        <i>
                          <Icon name="check" size={14} />
                        </i>
                        <p>
                          <strong>Due date</strong>
                          <span>WhatsApp reminder</span>
                        </p>
                      </div>
                      <div className="done">
                        <i>
                          <Icon name="check" size={14} />
                        </i>
                        <p>
                          <strong>3 days late</strong>
                          <span>Second reminder, department head copied</span>
                        </p>
                      </div>
                      <div className="current">
                        <i>7</i>
                        <p>
                          <strong>7 days late</strong>
                          <span>Not responding · appears in To do</span>
                        </p>
                      </div>
                      <div>
                        <i>14</i>
                        <p>
                          <strong>14 days late</strong>
                          <span>Unreturned · no-dues on hold</span>
                          <button
                            onClick={() => {
                              setActionItem(holdings[0]);
                              setActionMode("suspension");
                            }}
                          >
                            Review for suspension
                          </button>
                        </p>
                      </div>
                    </div>
                  </section>
                </>
              ) : (
                <div className="empty-state">
                  <span>
                    <Icon name="check" size={30} />
                  </span>
                  <h2>{person.heldCount === 0 ? "This employee holds nothing" : "All returned"}</h2>
                  <p>
                    {person.heldCount === 0
                      ? "There are no Issued assets for this employee."
                      : "Everything this employee held has been returned or resolved."}
                  </p>
                </div>
              )}
            </section>
          )}
        </div>
      </main>

      {dialogOpen && batchInfo && person && (
        <div className="dialog-wrap">
          <button className="dialog-scrim" onClick={() => setDialogOpen(false)} />
          <section className="return-dialog">
            <header>
              <div>
                <span className="eyebrow">
                  {selected.length} {selected.length === 1 ? "asset" : "assets"} · {condition}
                </span>
                <h2>
                  {dialogState === "filled"
                    ? "Confirm return"
                    : dialogState === "rejected"
                      ? "Return rejected"
                      : dialogState === "expired"
                        ? "QR expired"
                        : "Open return"}
                </h2>
              </div>
              <button onClick={() => setDialogOpen(false)}>
                <Icon name="close" />
              </button>
            </header>
            {dialogState === "waiting" && (
              <div className="waiting-view">
                <div className="qr-wrap">
                  <QrCode text={returnUrlForToken(batchInfo.token, selected[0])} size={220} label="Return handover QR" />
                  <div className="countdown">
                    <strong>{formatTime(seconds)}</strong>
                    <span>remaining</span>
                  </div>
                </div>
                <div className="waiting-copy">
                  <i />
                  <strong>Waiting for {person.name} to scan and confirm</strong>
                  <p>Share code with the employee to confirm return:</p>
                  <p
                    style={{ fontSize: 30, letterSpacing: 6, fontWeight: 800, margin: "8px 0 0" }}
                    className="mono"
                    aria-label="Return code"
                  >
                    {batchInfo.code}
                  </p>
                </div>
                <button className="text-button" onClick={() => setDialogOpen(false)}>
                  Close return
                </button>
              </div>
            )}
            {dialogState === "scanned" && (
              <div className="verifying">
                <i className="spinner" />
                <h3>Scanned and verifying</h3>
                <p>Matching {person.name} and selected assets…</p>
              </div>
            )}
            {dialogState === "filled" && !rejecting && (
              <div className="confirm-view">
                <div className="verified">
                  <span>
                    <Icon name="check" />
                  </span>
                  <div>
                    <strong>Employee confirmed the return</strong>
                    <small>Ready for operator approval</small>
                  </div>
                </div>
                <dl>
                  <div>
                    <dt>Employee</dt>
                    <dd>{person.name}</dd>
                  </div>
                  <div>
                    <dt>Assets</dt>
                    <dd>{selected.join(", ")}</dd>
                  </div>
                  <div>
                    <dt>Condition</dt>
                    <dd>
                      {condition}
                      {condition === "Damaged" ? ` · ${damageReason}` : ""}
                    </dd>
                  </div>
                </dl>
                <div className="approve-actions">
                  <button className="secondary-button" disabled={busy} onClick={() => setRejecting(true)}>
                    Reject
                  </button>
                  <button className="primary-button" disabled={busy} onClick={() => void approveReturn()}>
                    <Icon name="check" /> {busy ? "Approving…" : "Approve return"}
                  </button>
                </div>
              </div>
            )}
            {dialogState === "filled" && rejecting && (
              <div className="action-form" style={{ paddingTop: 18 }}>
                <label>
                  Rejection reason
                  <textarea
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Explain why the return could not be approved"
                  />
                </label>
                <div className="approve-actions">
                  <button className="secondary-button" onClick={() => setRejecting(false)}>
                    Cancel
                  </button>
                  <button
                    className="danger-button"
                    disabled={!rejectReason.trim() || busy}
                    onClick={() => void rejectReturn()}
                  >
                    Reject return
                  </button>
                </div>
              </div>
            )}
            {dialogState === "rejected" && (
              <div className="result-state rejected">
                <span>!</span>
                <h3>Return rejected</h3>
                <p>The assets remain Issued. Nothing was changed.</p>
                <button className="primary-button" disabled={busy} onClick={() => void openReturn()}>
                  <Icon name="refresh" /> New QR
                </button>
                <button className="text-button" onClick={() => setDialogOpen(false)}>
                  Close
                </button>
              </div>
            )}
            {dialogState === "expired" && (
              <div className="result-state">
                <span>
                  <Icon name="clock" size={30} />
                </span>
                <h3>This QR has expired</h3>
                <p>The assets remain Issued. Create a new QR to continue.</p>
                <button className="primary-button" disabled={busy} onClick={() => void openReturn()}>
                  <Icon name="refresh" /> New QR
                </button>
                <button className="text-button" onClick={() => setDialogOpen(false)}>
                  Close
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {actionItem && (
        <>
          <button className="drawer-scrim" onClick={() => setActionItem(null)} />
          <aside className="action-drawer">
            <header>
              <div>
                <span className="eyebrow">
                  {actionItem.id} · {actionItem.status}
                </span>
                <h2>Overdue actions</h2>
              </div>
              <button onClick={() => setActionItem(null)}>
                <Icon name="close" />
              </button>
            </header>
            {!actionMode ? (
              <div className="action-list">
                <button onClick={() => setActionMode("chase")}>
                  <span>
                    <Icon name="phone" />
                  </span>
                  <div>
                    <strong>Chase</strong>
                    <small>Resend a reminder or log a call</small>
                  </div>
                  <Icon name="arrow" />
                </button>
                <button onClick={() => setActionMode("manual")}>
                  <span>
                    <Icon name="handover" />
                  </span>
                  <div>
                    <strong>Record return without the employee</strong>
                    <small>Needs a reason and department head confirmation</small>
                  </div>
                  <Icon name="arrow" />
                </button>
                <button onClick={() => setActionMode("lost")}>
                  <span>
                    <Icon name="alert" />
                  </span>
                  <div>
                    <strong>Mark lost</strong>
                    <small>Moves the asset out of the return queue</small>
                  </div>
                  <Icon name="arrow" />
                </button>
                <button onClick={() => setActionMode("suspension")}>
                  <span>
                    <Icon name="report" />
                  </span>
                  <div>
                    <strong>Prepare suspension request</strong>
                    <small>Creates a draft only</small>
                  </div>
                  <Icon name="arrow" />
                </button>
              </div>
            ) : (
              <div className="action-form">
                <button className="back-link" onClick={() => setActionMode("")}>
                  ← All actions
                </button>
                <h3>
                  {actionMode === "chase"
                    ? "Chase employee"
                    : actionMode === "manual"
                      ? "Record return without employee"
                      : actionMode === "lost"
                        ? "Mark this asset lost?"
                        : "Prepare suspension request"}
                </h3>
                <p>
                  {actionMode === "chase"
                    ? "Choose how this contact attempt should be logged."
                    : actionMode === "manual"
                      ? "Explain why the employee cannot confirm this return. Generates a department head confirmation link."
                      : actionMode === "lost"
                        ? "The asset will be marked Lost and retained in the audit log."
                        : "This creates a draft for review. It does not suspend anyone."}
                </p>
                {actionMode === "chase" && (
                  <div className="choice-buttons">
                    <button disabled={busy} onClick={() => void runChase("resend")}>
                      Resend reminder
                    </button>
                    <button disabled={busy} onClick={() => void runChase("call")}>
                      Log a call
                    </button>
                  </div>
                )}
                {actionMode !== "chase" && (
                  <label>
                    Reason
                    <textarea
                      value={actionReason}
                      onChange={(event) => setActionReason(event.target.value)}
                      placeholder="Add a clear reason"
                    />
                  </label>
                )}
                {headConfirmLink && (
                  <div className="head-confirm">
                    <span>Department head one-tap link created</span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(headConfirmLink);
                        setToast("Confirmation link copied");
                      }}
                    >
                      Copy link
                    </button>
                  </div>
                )}
                {actionMode !== "chase" && (
                  <button
                    className={actionMode === "lost" ? "danger-button" : "primary-button"}
                    disabled={busy || !actionReason.trim()}
                    onClick={() => void submitOverdueAction()}
                  >
                    {actionMode === "suspension"
                      ? "Save draft request"
                      : actionMode === "lost"
                        ? "Mark lost"
                        : "Record return"}
                  </button>
                )}
              </div>
            )}
          </aside>
        </>
      )}

      {exitOpen && person && (
        <>
          <button className="drawer-scrim" onClick={() => setExitOpen(false)} />
          <aside className="action-drawer exit-drawer">
            <header>
              <div>
                <span className="eyebrow">Employee exit</span>
                <h2>{person.name}</h2>
              </div>
              <button onClick={() => setExitOpen(false)}>
                <Icon name="close" />
              </button>
            </header>
            <div className="no-dues">
              <span>
                <Icon name={noDuesStatus === "WAITING" ? "alert" : "check"} />
              </span>
              <div>
                <strong>{noDuesStatus === "WAITING" ? "No-dues on hold" : "No-dues released"}</strong>
                <p>
                  {noDuesStatus === "WAITING"
                    ? "Clear only when every item is returned or resolved."
                    : "All items are returned or resolved."}
                </p>
              </div>
            </div>
            <div className="exit-list">
              {holdings.map((item) => (
                <div key={item.id}>
                  <Icon name={item.type === "SIM" ? "sim" : "mobile"} />
                  <p>
                    <strong className="mono">{item.id}</strong>
                    <small>{item.label}</small>
                  </p>
                  <StatusChip status={item.status} />
                </div>
              ))}
            </div>
            {!holdings.length && (
              <div className="empty-mini">
                <Icon name="check" />
                <strong>All items resolved</strong>
              </div>
            )}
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
      <ReturnContent />
    </OperatorAuthGate>
  );
}
