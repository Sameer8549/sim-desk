import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import OperatorAuthGate, { FetchErrorBanner, OperatorBadge } from "../../components/OperatorAuthGate";
import { apiDownloadBlob, apiFetch } from "../../lib/api";
import { appPath } from "../../lib/store";

type IconName = "home" | "inventory" | "handover" | "bill" | "report" | "menu" | "close" | "check" | "download" | "eye" | "file" | "alert";

function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    home: <><path d="m3 11 9-8 9 8" /><path d="M5 10v10h14V10M9 20v-6h6v6" /></>,
    inventory: <><path d="M4 5h16v15H4zM7 2h10v3M8 9h8M8 13h8" /></>,
    handover: <><path d="M4 7h11M12 4l3 3-3 3M20 17H9M12 14l-3 3 3 3" /></>,
    bill: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" /></>,
    report: <><path d="M5 20V10M12 20V4M19 20v-7" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    check: <path d="m5 12 4 4L19 6" />,
    download: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 19h16" /></>,
    eye: <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
    file: <><path d="M6 2h8l4 4v16H6zM14 2v5h5M9 12h6M9 16h6" /></>,
    alert: <><path d="M12 3 2 21h20z" /><path d="M12 9v5M12 18h.01" /></>,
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

const reportChoices = [
  { label: "Complete SIM inventory", key: "sim_inventory" },
  { label: "Mobile device inventory", key: "mobile_inventory" },
  { label: "Active and inactive SIMs", key: "active_inactive_sims" },
  { label: "Employee allocation", key: "employee_allocation" },
  { label: "Department-wise expense", key: "department_expense" },
  { label: "Monthly bill comparison", key: "monthly_bill_comparison" },
  { label: "Potential cost-saving", key: "potential_cost_saving" },
  { label: "Activity log", key: "activity_log" },
] as const;

const departments = ["PU", "Degree", "B.Tech", "MBA", "BBA", "Others"];
type Grouping = "None" | "Month" | "Department";
type Format = "PDF" | "Excel (.xlsx)" | "CSV";

interface RecentItem {
  id: string;
  file: string;
  report: string;
  groupBy: string;
  format: string;
  rangeFrom: string | null;
  rangeTo: string | null;
  departments: string[];
  rowCount: number;
  person: string;
  createdAt: string;
}

function DownloadsContent() {
  const currentYm = new Date().toISOString().slice(0, 7);
  const [mobileNav, setMobileNav] = useState(false);
  const [report, setReport] = useState<string>(reportChoices[0].label);
  const [grouping, setGrouping] = useState<Grouping>("Month");
  const [startMonth, setStartMonth] = useState(currentYm);
  const [endMonth, setEndMonth] = useState(currentYm);
  const [selectedDepartments, setSelectedDepartments] = useState(departments);
  const [format, setFormat] = useState<Format>("PDF");
  const [includeFullNumbers, setIncludeFullNumbers] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [loadingRecent, setLoadingRecent] = useState(true);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentItem[]>([]);
  const [toast, setToast] = useState("");

  const loadRecent = useCallback(async () => {
    setRecentError(null);
    try {
      const res = await apiFetch<{ downloads: RecentItem[] }>("/reports/recent");
      setRecent(res.downloads || []);
    } catch (err) {
      setRecentError(err instanceof Error ? err.message : "Could not load recent downloads.");
    } finally {
      setLoadingRecent(false);
    }
  }, []);

  useEffect(() => {
    void loadRecent();
  }, [loadRecent]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const monthCount = useMemo(() => {
    const [startYear, start] = startMonth.split("-").map(Number);
    const [endYear, end] = endMonth.split("-").map(Number);
    return Math.max(1, (endYear - startYear) * 12 + end - start + 1);
  }, [endMonth, startMonth]);

  const summaryText =
    grouping === "Month"
      ? `${monthCount} ${monthCount === 1 ? "month" : "months"}, ${format}`
      : grouping === "Department"
        ? `${selectedDepartments.length} ${selectedDepartments.length === 1 ? "department" : "departments"}, ${format}`
        : `All matching records, ${format}`;

  function toggleDepartment(department: string) {
    setSelectedDepartments((current) =>
      current.includes(department) ? current.filter((item) => item !== department) : [...current, department],
    );
  }

  function toggleAll() {
    setSelectedDepartments(selectedDepartments.length === departments.length ? [] : [...departments]);
  }

  async function downloadReport(override?: {
    reportName: string;
    groupBy: string;
    formatStr: string;
    rangeFrom?: string | null;
    rangeTo?: string | null;
    depts?: string[];
  }) {
    if (
      !override &&
      includeFullNumbers &&
      !window.confirm("Including unmasked numbers/IMEIs will write a Number revealed audit entry. Continue?")
    ) {
      return;
    }
    setGenerating(true);
    const fmt = override
      ? override.formatStr.toLowerCase()
      : format === "PDF"
        ? "pdf"
        : format === "CSV"
          ? "csv"
          : "xlsx";
    const grp = override ? override.groupBy.toLowerCase() : grouping.toLowerCase();
    const chosenReport = override ? override.reportName : report;
    try {
      const result = await apiDownloadBlob("/reports", {
        method: "POST",
        fallbackFilename: `simdesk_report.${fmt}`,
        body: JSON.stringify({
          report: chosenReport,
          groupBy: grp,
          ...(grp === "month" || override?.rangeFrom
            ? {
                range: {
                  from: override?.rangeFrom ?? startMonth,
                  to: override?.rangeTo ?? endMonth,
                },
              }
            : {}),
          departments: override?.depts ?? (grouping === "Department" ? selectedDepartments : []),
          format: fmt,
          includeFullNumbers: override ? false : includeFullNumbers,
          confirmFullNumbers: override ? false : includeFullNumbers,
        }),
      });
      setToast(`${result.filename} downloaded`);
      void loadRecent();
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not generate report.");
    } finally {
      setGenerating(false);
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
          <div className="breadcrumb">Reports / Downloads</div>
          <OperatorBadge />
        </header>
        <div className="page">
          <section className="page-head">
            <div>
              <span>09</span>
              <h1>Reports</h1>
              <p>Build a clean file with only the records you need.</p>
            </div>
          </section>
          <div className="report-tabs">
            <button onClick={() => window.location.assign(appPath("/reports/analytics/index.html"))}>Analytics</button>
            <button className="active">Downloads</button>
            <button onClick={() => window.location.assign(appPath("/reports/activity/index.html"))}>Activity</button>
          </div>

          <section className="builder">
            <div className="builder-head">
              <div>
                <span>Report builder</span>
                <h2>Download a report</h2>
              </div>
              <strong>3 steps</strong>
            </div>

            <section className="builder-step report-step">
              <div className="step-title">
                <span>1</span>
                <div>
                  <h3>Report</h3>
                  <p>Choose what the file should contain.</p>
                </div>
              </div>
              <div className="report-list">
                {reportChoices.map((choice) => (
                  <label className={report === choice.label ? "selected" : ""} key={choice.key}>
                    <input
                      type="radio"
                      name="report"
                      checked={report === choice.label}
                      onChange={() => setReport(choice.label)}
                    />
                    <i />
                    {choice.label}
                    <span>{report === choice.label && <Icon name="check" size={18} />}</span>
                  </label>
                ))}
              </div>
            </section>

            <section className="builder-step">
              <div className="step-title">
                <span>2</span>
                <div>
                  <h3>Group and range</h3>
                  <p>Set how records should be organised.</p>
                </div>
              </div>
              <div className="step-content">
                <span className="field-label">Group by</span>
                <div className="group-options">
                  {(["None", "Month", "Department"] as Grouping[]).map((item) => (
                    <button
                      className={grouping === item ? "active" : ""}
                      onClick={() => setGrouping(item)}
                      key={item}
                    >
                      {item}
                    </button>
                  ))}
                </div>
                {grouping === "Month" && (
                  <div className="range-block">
                    <span className="field-label">Month range</span>
                    <div className="month-range">
                      <label>
                        From
                        <input
                          type="month"
                          value={startMonth}
                          onChange={(event) => setStartMonth(event.target.value)}
                        />
                      </label>
                      <span>to</span>
                      <label>
                        To
                        <input
                          type="month"
                          value={endMonth}
                          min={startMonth}
                          onChange={(event) => setEndMonth(event.target.value)}
                        />
                      </label>
                    </div>
                  </div>
                )}
                {grouping === "Department" && (
                  <div className="range-block">
                    <div className="department-head">
                      <span className="field-label">Departments</span>
                      <button onClick={toggleAll}>
                        {selectedDepartments.length === departments.length ? "Clear all" : "All"}
                      </button>
                    </div>
                    <div className="department-grid">
                      {departments.map((department) => (
                        <label key={department}>
                          <input
                            type="checkbox"
                            checked={selectedDepartments.includes(department)}
                            onChange={() => toggleDepartment(department)}
                          />
                          <i />
                          {department}
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                {grouping === "None" && (
                  <p className="all-records">All available records will be placed in one table.</p>
                )}
              </div>
            </section>

            <section className="builder-step">
              <div className="step-title">
                <span>3</span>
                <div>
                  <h3>Format</h3>
                  <p>Choose how the report should open.</p>
                </div>
              </div>
              <div className="step-content">
                <div className="format-options">
                  {(["PDF", "Excel (.xlsx)", "CSV"] as Format[]).map((item) => (
                    <button
                      className={format === item ? "active" : ""}
                      onClick={() => setFormat(item)}
                      key={item}
                    >
                      <Icon name="file" />
                      <span>{item}</span>
                      {format === item && <Icon name="check" />}
                    </button>
                  ))}
                </div>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 8, marginTop: 14, fontWeight: 700 }}>
                  <input
                    type="checkbox"
                    checked={includeFullNumbers}
                    onChange={(e) => setIncludeFullNumbers(e.target.checked)}
                  />
                  Include full unmasked numbers (requires confirmation and writes to audit log)
                </label>
              </div>
            </section>

            <section className="file-contents">
              <div>
                <span>What this file contains</span>
                <h3>
                  {format === "CSV"
                    ? "One flat table"
                    : grouping === "Month"
                      ? "One section per month"
                      : grouping === "Department"
                        ? "One section per department"
                        : "One complete table"}
                </h3>
                <p>
                  {format === "CSV"
                    ? "Every row includes Month and Department columns for sorting."
                    : grouping === "Month"
                      ? "Each month starts with its record count and totals."
                      : grouping === "Department"
                        ? "Each department starts with its record count and totals."
                        : "All matching records appear together with overall totals."}
                </p>
              </div>
              <button className="preview-link" onClick={() => setPreviewOpen(true)}>
                <Icon name="eye" /> Preview structure
              </button>
            </section>

            <footer className="builder-footer">
              <div>
                <span>Ready to generate</span>
                <strong>{summaryText}</strong>
              </div>
              <button
                className="primary-button"
                disabled={generating || (grouping === "Department" && !selectedDepartments.length)}
                onClick={() => void downloadReport()}
              >
                {generating ? (
                  "Generating…"
                ) : (
                  <>
                    <Icon name="download" /> Download
                  </>
                )}
              </button>
            </footer>
          </section>

          <section className="recent-section">
            <div className="section-heading">
              <span>Generated files</span>
              <h2>Recent downloads</h2>
            </div>
            {recentError && <FetchErrorBanner message={recentError} onRetry={() => void loadRecent()} />}
            <div className="recent-table">
              <div className="recent-row recent-labels">
                <span>File name</span>
                <span>Report</span>
                <span>Grouping</span>
                <span>Format</span>
                <span>Date</span>
                <span>Generated by</span>
                <span />
              </div>
              {loadingRecent ? (
                <p style={{ padding: 16 }}>Loading recent downloads…</p>
              ) : recent.length === 0 ? (
                <p style={{ padding: 16, color: "#555" }}>No reports generated yet.</p>
              ) : (
                recent.map((item) => (
                  <div className="recent-row" key={item.id}>
                    <div>
                      <Icon name="file" size={19} />
                      <strong>{item.file}</strong>
                    </div>
                    <span>{item.report}</span>
                    <span>{item.groupBy}</span>
                    <span className="format-chip">{item.format.toUpperCase()}</span>
                    <span>
                      {new Date(item.createdAt).toLocaleString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </span>
                    <span>{item.person}</span>
                    <button
                      disabled={generating}
                      onClick={() =>
                        void downloadReport({
                          reportName: item.report,
                          groupBy: item.groupBy,
                          formatStr: item.format,
                          rangeFrom: item.rangeFrom,
                          rangeTo: item.rangeTo,
                          depts: item.departments,
                        })
                      }
                      aria-label={`Download ${item.file}`}
                    >
                      <Icon name="download" size={19} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </main>

      {previewOpen && (
        <div className="dialog-wrap">
          <button className="dialog-scrim" onClick={() => setPreviewOpen(false)} />
          <section className="preview-dialog">
            <header>
              <div>
                <span>Structure preview</span>
                <h2>{report}</h2>
              </div>
              <button onClick={() => setPreviewOpen(false)}>
                <Icon name="close" />
              </button>
            </header>
            <div className="paper">
              <div className="paper-brand">
                <span>HKBK · SIM Desk</span>
                <b>{format}</b>
              </div>
              <h3>{report}</h3>
              <p>
                {summaryText} · Numbers masked by default
              </p>
              <div className="paper-total">
                <span>Grouping</span>
                <strong>{grouping}</strong>
              </div>
              <p style={{ marginTop: 12, fontSize: 15 }}>
                Click Download in the builder to generate and stream the live file from PostgreSQL.
              </p>
            </div>
          </section>
        </div>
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
      <DownloadsContent />
    </OperatorAuthGate>
  );
}
