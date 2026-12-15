import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import OperatorAuthGate, { FetchErrorBanner, OperatorBadge } from "../../components/OperatorAuthGate";
import { apiFetch } from "../../lib/api";
import {
  DEV_DATA_TOOLS_ENABLED,
  appPath,
  loadSample,
  onHandoverEvent,
  rupees,
  startFresh,
  summary,
  useDB,
} from "../../lib/store";

type IconName =
  | "home"
  | "inventory"
  | "handover"
  | "bill"
  | "report"
  | "menu"
  | "search"
  | "arrow"
  | "close"
  | "issue"
  | "return"
  | "register"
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
    arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    issue: <><rect x="3" y="5" width="14" height="14" rx="1" /><path d="M8 9h4M8 13h6M19 9v10M16 16l3 3 3-3" /></>,
    return: <><path d="M4 7h12a4 4 0 0 1 4 4v6M8 3 4 7l4 4" /><path d="M15 17h5" /></>,
    register: <><rect x="4" y="3" width="16" height="18" rx="1" /><path d="M12 8v8M8 12h8" /></>,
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

type Task = {
  id: string;
  type: string;
  text: string;
  action: string;
  tone: string;
  href?: string;
  assetIds?: string[];
};

interface TodoApiResponse {
  approvalsWaiting: Array<{ id: string; token: string; kind: string; assetIds: string[]; employeeName: string }>;
  overdueByEmployee: Array<{
    employeeId: string;
    name: string;
    department: string;
    assetIds: string[];
    maxDaysPastDue: number;
    highestLadderStatus: string;
  }>;
  needsDecision: {
    lostOrDamaged: Array<{ id: string }>;
    unreturnedForSuspensionReview: Array<{ id: string }>;
  };
  billMismatches: Array<{ id: string; month: string; number: string; reason: string | null }>;
  summary: {
    approvalsWaitingCount: number;
    overdueEmployeesCount: number;
    overdueAssetsCount: number;
    needsDecisionCount: number;
    billMismatchesCount: number;
  };
}

function HomeContent() {
  const [mobileNav, setMobileNav] = useState(false);
  const db = useDB();
  const sum = useMemo(() => summary(db), [db]);

  const [todo, setTodo] = useState<TodoApiResponse | null>(null);
  const [todoLoading, setTodoLoading] = useState(true);
  const [todoError, setTodoError] = useState<string | null>(null);
  const [panel, setPanel] = useState<string | null>(null);
  const [panelQuery, setPanelQuery] = useState("");
  const [toast, setToast] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState("Home");

  const loadTodo = useCallback(async () => {
    setTodoError(null);
    try {
      const data = await apiFetch<TodoApiResponse>("/todo");
      setTodo(data);
    } catch (err) {
      setTodoError(err instanceof Error ? err.message : "Could not load to-do queue.");
    } finally {
      setTodoLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTodo();
    return onHandoverEvent(() => {
      void loadTodo();
    });
  }, [loadTodo]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const attentionCount = todo
    ? todo.summary.approvalsWaitingCount +
      todo.summary.overdueAssetsCount +
      todo.summary.needsDecisionCount +
      todo.summary.billMismatchesCount
    : sum.overdue.length + sum.lost + sum.damaged + sum.waiting.length;

  const metrics = [
    { label: "Available", value: String(sum.available), tone: "mint", status: "Available" },
    { label: "Issued", value: String(sum.issued), tone: "sky", status: "Issued" },
    { label: "Needs attention", value: String(attentionCount), tone: "orange", status: "Lost or damaged" },
    {
      label: "Monthly SIM cost",
      value: rupees(
        db.assets
          .filter((a) => a.type === "SIM" && a.status !== "Inactive")
          .reduce((t, a) => t + (a.charge ?? 0), 0),
      ),
      tone: "yellow",
      status: "All",
    },
  ];

  const tasks: Task[] = useMemo(() => {
    if (!todo) return [];
    const out: Task[] = [];
    if (todo.summary.approvalsWaitingCount > 0) {
      out.push({
        id: "approve",
        type: "Approval waiting",
        text: `${todo.summary.approvalsWaitingCount} handover${todo.summary.approvalsWaitingCount > 1 ? "s" : ""} need approval`,
        action: "Approve",
        tone: "yellow",
        href: "/handovers/issue/index.html",
      });
    }
    for (const ov of todo.overdueByEmployee) {
      out.push({
        id: `overdue-${ov.employeeId}`,
        type: `Overdue returns (${ov.highestLadderStatus})`,
        text: `${ov.name} (${ov.department}) has ${ov.assetIds.length} item${ov.assetIds.length > 1 ? "s" : ""} overdue`,
        action: "Chase",
        tone: "orange",
        assetIds: ov.assetIds,
      });
    }
    if (todo.needsDecision.lostOrDamaged.length > 0) {
      const count = todo.needsDecision.lostOrDamaged.length;
      out.push({
        id: "bad",
        type: "Needs a decision",
        text: `${count} asset${count > 1 ? "s are" : " is"} Lost or Damaged`,
        action: "Review",
        tone: "pink",
        href: "/inventory/index.html?status=Lost%20or%20damaged",
      });
    }
    if (todo.needsDecision.unreturnedForSuspensionReview.length > 0) {
      const count = todo.needsDecision.unreturnedForSuspensionReview.length;
      out.push({
        id: "unreturned-review",
        type: "14+ days overdue",
        text: `${count} SIM${count > 1 ? "s" : ""} flagged for suspension review`,
        action: "Review",
        tone: "pink",
        href: "/handovers/return/index.html",
      });
    }
    if (todo.summary.billMismatchesCount > 0) {
      const count = todo.summary.billMismatchesCount;
      out.push({
        id: "bills",
        type: "Bill mismatches",
        text: `${count} bill line${count > 1 ? "s" : ""} flagged for verification`,
        action: "Verify",
        tone: "yellow",
        href: "/bills/index.html",
      });
    }
    return out;
  }, [todo]);

  const dateLine = useMemo(() => {
    const today = new Intl.DateTimeFormat("en-IN", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(new Date());
    return `${today}. Here’s what needs your attention.`;
  }, []);

  function openMetric(label: string) {
    const m = metrics.find((x) => x.label === label);
    window.location.assign(
      appPath(`/inventory/index.html${m && m.status !== "All" ? `?status=${encodeURIComponent(m.status)}` : ""}`),
    );
  }

  async function completeTask(task: Task) {
    if (task.href) {
      window.location.assign(appPath(task.href));
      return;
    }
    if (task.assetIds?.length) {
      try {
        await Promise.all(
          task.assetIds.map((id) =>
            apiFetch(`/assets/${encodeURIComponent(id)}/chase`, {
              method: "POST",
              body: JSON.stringify({ mode: "resend", note: "Chased from Home To-do queue" }),
            }),
          ),
        );
        setToast("Reminder sent and logged");
        setPanel(null);
        void loadTodo();
      } catch (err) {
        setToast(err instanceof Error ? err.message : "Could not send reminder");
      }
    }
  }

  function handleSearchSubmit(event: React.FormEvent) {
    event.preventDefault();
    const target = query.trim()
      ? `/inventory/index.html?q=${encodeURIComponent(query.trim())}`
      : "/inventory/index.html";
    window.location.assign(appPath(target));
  }

  function continueQuickAction() {
    const qParam = panelQuery.trim() ? `?q=${encodeURIComponent(panelQuery.trim())}` : "";
    if (panel === "Issue") {
      window.location.assign(appPath(`/handovers/issue/index.html${qParam}`));
    } else if (panel === "Return") {
      window.location.assign(appPath(`/handovers/return/index.html${qParam}`));
    } else {
      const lower = panelQuery.trim().toLowerCase();
      const typeParam = lower.includes("mob") ? "?type=Mobile" : lower.includes("sim") ? "?type=SIM" : "";
      window.location.assign(appPath(`/inventory/register/index.html${typeParam}`));
    }
    setPanel(null);
  }

  const loading = db.loading || todoLoading;
  const combinedError = db.error || todoError;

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
            <button
              className={item.label === page ? "nav-item active" : "nav-item"}
              onClick={() => {
                setPage(item.label);
                setMobileNav(false);
              }}
              key={item.label}
            >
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
        {DEV_DATA_TOOLS_ENABLED && (
          <div style={{ display: "grid", gap: 6, padding: "0 4px 4px" }}>
            <button
              style={{ textAlign: "left", textDecoration: "underline", fontSize: 15 }}
              onClick={() => {
                if (window.confirm("Refresh local view?")) {
                  void startFresh().then(() => setToast("Refreshed"));
                }
              }}
            >
              Start with empty data
            </button>
            <button
              style={{ textAlign: "left", textDecoration: "underline", fontSize: 15 }}
              onClick={() => {
                void loadSample().then(() => setToast("Refreshed"));
              }}
            >
              Load sample data
            </button>
          </div>
        )}
      </aside>

      {mobileNav && <button className="scrim" aria-label="Close menu" onClick={() => setMobileNav(false)} />}

      <main>
        <header className="topbar">
          <div className="topbar-title">
            <button className="menu-button" onClick={() => setMobileNav(true)} aria-label="Open menu">
              <Icon name="menu" />
            </button>
            <div>
              <span>01</span>
              <strong>{page}</strong>
            </div>
          </div>
          <form className="top-search" onSubmit={handleSearchSubmit}>
            <Icon name="search" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search SIMs, phones or people"
              aria-label="Search SIMs, phones or people"
            />
          </form>
          <OperatorBadge />
        </header>

        <div className="page">
          <section className="welcome">
            <h1>Today at the SIM desk</h1>
            <p>{dateLine}</p>
          </section>

          {combinedError && (
            <FetchErrorBanner
              message={combinedError}
              onRetry={() => {
                void db.reload();
                void loadTodo();
              }}
            />
          )}

          <section className="metrics" aria-label="Inventory summary">
            {metrics.map((metric) => (
              <button className="metric" onClick={() => openMetric(metric.label)} key={metric.label}>
                <span className={`metric-mark ${metric.tone}`} />
                <strong>{db.loading ? "—" : metric.value}</strong>
                <span>{metric.label}</span>
                <Icon name="arrow" size={20} />
              </button>
            ))}
          </section>

          <section className="todo-section">
            <div className="section-head">
              <div>
                <span>Priority</span>
                <h2>To do</h2>
              </div>
              <button onClick={() => setPanel("All tasks")}>
                See all <Icon name="arrow" size={19} />
              </button>
            </div>

            <div className="todo-list" aria-live="polite">
              {loading ? (
                Array.from({ length: 3 }).map((_, index) => (
                  <div className="task-skeleton" key={index}>
                    <i />
                    <div>
                      <b />
                      <i />
                    </div>
                    <span />
                  </div>
                ))
              ) : tasks.length ? (
                tasks.slice(0, 5).map((task) => (
                  <div className="task-row" key={task.id}>
                    <span className={`task-mark ${task.tone}`} />
                    <div>
                      <small>{task.type}</small>
                      <strong>{task.text}</strong>
                    </div>
                    <button onClick={() => void completeTask(task)}>{task.action}</button>
                  </div>
                ))
              ) : (
                <div className="empty-state">
                  <span>
                    <Icon name="check" size={27} />
                  </span>
                  <div>
                    <strong>Nothing to do. All clear.</strong>
                    <p>New tasks will appear here when they need your attention.</p>
                  </div>
                </div>
              )}
            </div>
          </section>

          <section className="quick-actions" aria-label="Quick actions">
            <button
              className="action-button primary-action"
              onClick={() => {
                setPanelQuery("");
                setPanel("Issue");
              }}
            >
              <span>
                <Icon name="issue" size={28} />
              </span>
              <strong>Issue</strong>
              <Icon name="arrow" />
            </button>
            <button
              className="action-button"
              onClick={() => {
                setPanelQuery("");
                setPanel("Return");
              }}
            >
              <span>
                <Icon name="return" size={28} />
              </span>
              <strong>Return</strong>
              <Icon name="arrow" />
            </button>
            <button
              className="action-button"
              onClick={() => {
                setPanelQuery("");
                setPanel("Register new");
              }}
            >
              <span>
                <Icon name="register" size={28} />
              </span>
              <strong>Register new</strong>
              <Icon name="arrow" />
            </button>
          </section>
        </div>
      </main>

      {panel && (
        <>
          <button className="drawer-scrim" onClick={() => setPanel(null)} aria-label="Close panel" />
          <aside className="drawer" aria-label={`${panel} panel`}>
            <div className="drawer-head">
              <div>
                <span className="eyebrow">{panel === "All tasks" ? "Queue" : "Quick action"}</span>
                <h2>{panel}</h2>
              </div>
              <button onClick={() => setPanel(null)} aria-label="Close panel">
                <Icon name="close" />
              </button>
            </div>
            {panel === "All tasks" ? (
              <div className="drawer-tasks">
                {tasks.map((task) => (
                  <div className="drawer-task" key={task.id}>
                    <span className={`task-mark ${task.tone}`} />
                    <div>
                      <small>{task.type}</small>
                      <strong>{task.text}</strong>
                    </div>
                    <button onClick={() => void completeTask(task)}>{task.action}</button>
                  </div>
                ))}
                {tasks.length === 0 && (
                  <div className="empty-state compact">
                    <span>
                      <Icon name="check" />
                    </span>
                    <strong>Nothing to do. All clear.</strong>
                  </div>
                )}
              </div>
            ) : (
              <div className="workflow-start">
                <span>
                  <Icon name={panel === "Issue" ? "issue" : panel === "Return" ? "return" : "register"} size={34} />
                </span>
                <h3>
                  {panel === "Issue"
                    ? "Find an available item"
                    : panel === "Return"
                      ? "Scan the item being returned"
                      : "Choose what to register"}
                </h3>
                <p>
                  {panel === "Issue"
                    ? "Search by mobile number, ICCID or scan the SIM pack."
                    : panel === "Return"
                      ? "Use the camera or enter the item ID manually."
                      : "Add one SIM or mobile phone at a time."}
                </p>
                <label className="panel-search">
                  <Icon name="search" />
                  <input
                    autoFocus
                    value={panelQuery}
                    onChange={(e) => setPanelQuery(e.target.value)}
                    placeholder={panel === "Register new" ? "SIM or mobile phone" : "Search or scan"}
                  />
                </label>
                <button className="primary-button" onClick={continueQuickAction}>
                  Continue <Icon name="arrow" />
                </button>
              </div>
            )}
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
      <HomeContent />
    </OperatorAuthGate>
  );
}
