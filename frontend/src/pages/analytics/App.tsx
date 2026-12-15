import { useCallback, useEffect, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import OperatorAuthGate, { FetchErrorBanner, OperatorBadge } from "../../components/OperatorAuthGate";
import { apiDownloadBlob, apiFetch } from "../../lib/api";
import { appPath, onHandoverEvent } from "../../lib/store";

type IconName = "home" | "inventory" | "handover" | "bill" | "report" | "menu" | "close" | "info" | "download" | "arrow" | "check" | "back";

function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    home: <><path d="m3 11 9-8 9 8" /><path d="M5 10v10h14V10M9 20v-6h6v6" /></>,
    inventory: <><path d="M4 5h16v15H4zM7 2h10v3M8 9h8M8 13h8" /></>,
    handover: <><path d="M4 7h11M12 4l3 3-3 3M20 17H9M12 14l-3 3 3 3" /></>,
    bill: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" /></>,
    report: <><path d="M5 20V10M12 20V4M19 20v-7" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7h.01" /></>,
    download: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 19h16" /></>,
    arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    back: <><path d="M19 12H5M10 7l-5 5 5 5" /></>,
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

type Period = "This month" | "Last month" | "Last 3 months" | "This year" | "Custom";
type ViewBy = "Month" | "Department";
type ChartView = "Spend" | "Idle but billed" | "Allocation" | "Returns";

interface SummaryResponse {
  months: string[];
  state: "NO_BILL" | "NEEDS_MORE_BILLS" | "READY";
  statusMessage: string | null;
  banner: string;
  metrics: {
    monthlySpend: { value: number | null; statusMessage: string | null; changeLabel: string; howCalculated: string };
    costPerIssuedSim: { value: number | null; statusMessage: string | null; changeLabel: string; howCalculated: string };
    idleButBilledAmount: { value: number | null; idleLineCount: number; statusMessage: string | null; changeLabel: string; howCalculated: string };
    allocation: {
      percentIssued: number;
      percentAvailable: number;
      percentOverdue: number;
      changeLabel: string;
      howCalculated: string;
    };
  };
}

interface SeriesPoint {
  key: string;
  label: string;
  value: number | null;
  secondary?: number | null;
  previousValue?: number | null;
  noBill: boolean;
  statusMessage: string | null;
  filter: Record<string, string>;
}

interface SeriesResponse {
  state: "NO_BILL" | "NEEDS_MORE_BILLS" | "READY";
  statusMessage: string | null;
  takeaway: string;
  banner: string;
  points: SeriesPoint[];
}

const PERIOD_MAP: Record<Period, string> = {
  "This month": "thisMonth",
  "Last month": "lastMonth",
  "Last 3 months": "last3Months",
  "This year": "thisYear",
  Custom: "custom",
};

const CHART_MAP: Record<ChartView, string> = {
  Spend: "spend",
  "Idle but billed": "idleBilled",
  Allocation: "allocation",
  Returns: "returns",
};

function AnalyticsContent() {
  const currentYm = new Date().toISOString().slice(0, 7);
  const [mobileNav, setMobileNav] = useState(false);
  const [period, setPeriod] = useState<Period>("Last 3 months");
  const [customFrom, setCustomFrom] = useState(currentYm);
  const [customTo, setCustomTo] = useState(currentYm);
  const [viewBy, setViewBy] = useState<ViewBy>("Department");
  const [compare, setCompare] = useState(false);
  const [chartView, setChartView] = useState<ChartView>("Spend");

  const [summaryData, setSummaryData] = useState<SummaryResponse | null>(null);
  const [seriesData, setSeriesData] = useState<SeriesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedPoint, setSelectedPoint] = useState<SeriesPoint | null>(null);
  const [infoOpen, setInfoOpen] = useState("");
  const [toast, setToast] = useState("");

  const fetchAnalytics = useCallback(async () => {
    setError(null);
    setLoading(true);
    const params = new URLSearchParams({
      period: PERIOD_MAP[period],
      groupBy: viewBy === "Month" ? "month" : "department",
      compare: compare ? "previous" : "none",
    });
    if (period === "Custom") {
      params.set("from", customFrom);
      params.set("to", customTo);
    }
    const seriesParams = new URLSearchParams(params);
    seriesParams.set("chart", CHART_MAP[chartView]);

    try {
      const [sumRes, serRes] = await Promise.all([
        apiFetch<SummaryResponse>(`/analytics/summary?${params.toString()}`),
        apiFetch<SeriesResponse>(`/analytics/series?${seriesParams.toString()}`),
      ]);
      setSummaryData(sumRes);
      setSeriesData(serRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load analytics.");
    } finally {
      setLoading(false);
    }
  }, [period, customFrom, customTo, viewBy, compare, chartView]);

  useEffect(() => {
    void fetchAnalytics();
  }, [fetchAnalytics]);

  useEffect(() => {
    return onHandoverEvent(() => {
      void fetchAnalytics();
    });
  }, [fetchAnalytics]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(""), 2400);
    return () => window.clearTimeout(t);
  }, [toast]);

  const points = seriesData?.points ?? [];
  const maxValue = Math.max(
    ...points.map((p) => Math.max(p.value ?? 0, p.previousValue ?? 0)),
    1,
  );

  function goToInventory(filterOverride?: Record<string, string>) {
    const filterObj = filterOverride ?? selectedPoint?.filter ?? {};
    const q = new URLSearchParams(filterObj).toString();
    window.location.assign(appPath(`/inventory/index.html${q ? `?${q}` : ""}`));
  }

  async function downloadChartReport() {
    try {
      await apiDownloadBlob("/reports", {
        method: "POST",
        fallbackFilename: `simdesk-analytics-${CHART_MAP[chartView]}.csv`,
        body: JSON.stringify({
          report:
            chartView === "Idle but billed"
              ? "potential_cost_saving"
              : viewBy === "Department"
                ? "department_expense"
                : "monthly_bill_comparison",
          groupBy: viewBy === "Month" ? "month" : "department",
          format: "csv",
          ...(summaryData?.months?.length
            ? {
                range: {
                  from: summaryData.months[0],
                  to: summaryData.months[summaryData.months.length - 1],
                },
              }
            : {}),
        }),
      });
      setToast(`${chartView} report downloaded`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Download failed");
    }
  }

  const m = summaryData?.metrics;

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
          <div className="breadcrumb">Reports / Analytics</div>
          <OperatorBadge />
        </header>
        <div className="page">
          <section className="page-head">
            <div>
              <span>08</span>
              <h1>Reports</h1>
              <p>Use billed and inventory data to guide review.</p>
            </div>
          </section>
          <div className="report-tabs">
            <button className="active">Analytics</button>
            <button onClick={() => window.location.assign(appPath("/reports/downloads/index.html"))}>Downloads</button>
            <button onClick={() => window.location.assign(appPath("/reports/activity/index.html"))}>Activity</button>
          </div>

          {error && <FetchErrorBanner message={error} onRetry={() => void fetchAnalytics()} />}

          <section className="control-bar">
            <label>
              Period
              <select
                value={period}
                onChange={(event) => {
                  setPeriod(event.target.value as Period);
                  setSelectedPoint(null);
                }}
              >
                <option>This month</option>
                <option>Last month</option>
                <option>Last 3 months</option>
                <option>This year</option>
                <option>Custom</option>
              </select>
            </label>
            {period === "Custom" && (
              <div className="custom-dates">
                <label>
                  From
                  <input type="month" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
                </label>
                <label>
                  To
                  <input type="month" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
                </label>
              </div>
            )}
            <div className="control-group">
              <span>View by</span>
              <div className="segment">
                {(["Month", "Department"] as ViewBy[]).map((item) => (
                  <button
                    className={viewBy === item ? "active" : ""}
                    onClick={() => {
                      setViewBy(item);
                      setSelectedPoint(null);
                    }}
                    key={item}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
            <div className="control-group compare-control">
              <span>Compare</span>
              <button
                className={compare ? "toggle on" : "toggle"}
                onClick={() => setCompare((current) => !current)}
                aria-pressed={compare}
              >
                <i />
                {compare ? "Previous period" : "Off"}
              </button>
            </div>
          </section>
          <p className="updated-line">
            {summaryData?.months?.length
              ? `Based on ${summaryData.months[0]} to ${summaryData.months[summaryData.months.length - 1]}.`
              : "Loading period…"}
            {summaryData?.statusMessage ? ` · ${summaryData.statusMessage}` : ""}
          </p>

          <section className="headline-grid">
            <article>
              <button onClick={() => setInfoOpen(infoOpen === "spend" ? "" : "spend")}>
                <Icon name="info" size={19} />
              </button>
              <span>Monthly spend</span>
              <strong>
                {loading
                  ? "—"
                  : m?.monthlySpend.value !== null && m?.monthlySpend.value !== undefined
                    ? `₹${Math.round(m.monthlySpend.value).toLocaleString("en-IN")}`
                    : m?.monthlySpend.statusMessage || "No bill uploaded"}
              </strong>
              <small>{m?.monthlySpend.changeLabel || "Needs more bills"}</small>
              {infoOpen === "spend" && <p>{m?.monthlySpend.howCalculated}</p>}
            </article>
            <article>
              <button onClick={() => setInfoOpen(infoOpen === "cost" ? "" : "cost")}>
                <Icon name="info" size={19} />
              </button>
              <span>Cost per issued SIM</span>
              <strong>
                {loading
                  ? "—"
                  : m?.costPerIssuedSim.value !== null && m?.costPerIssuedSim.value !== undefined
                    ? `₹${Math.round(m.costPerIssuedSim.value).toLocaleString("en-IN")}`
                    : m?.costPerIssuedSim.statusMessage || "No bill uploaded"}
              </strong>
              <small>{m?.costPerIssuedSim.changeLabel || "Needs more bills"}</small>
              {infoOpen === "cost" && <p>{m?.costPerIssuedSim.howCalculated}</p>}
            </article>
            <article>
              <button onClick={() => setInfoOpen(infoOpen === "idle" ? "" : "idle")}>
                <Icon name="info" size={19} />
              </button>
              <span>Idle but still billed</span>
              <strong>
                {loading
                  ? "—"
                  : m?.idleButBilledAmount.value !== null && m?.idleButBilledAmount.value !== undefined
                    ? `₹${Math.round(m.idleButBilledAmount.value).toLocaleString("en-IN")}`
                    : m?.idleButBilledAmount.statusMessage || "No bill uploaded"}
              </strong>
              <small>{m?.idleButBilledAmount.changeLabel || "For review only"}</small>
              {infoOpen === "idle" && <p>{m?.idleButBilledAmount.howCalculated}</p>}
            </article>
            <article>
              <button onClick={() => setInfoOpen(infoOpen === "allocation" ? "" : "allocation")}>
                <Icon name="info" size={19} />
              </button>
              <span>Issued / available / overdue</span>
              <strong className="triple">
                {m ? (
                  <>
                    {m.allocation.percentIssued}% <b>{m.allocation.percentAvailable}%</b>{" "}
                    <em>{m.allocation.percentOverdue}%</em>
                  </>
                ) : (
                  "—"
                )}
              </strong>
              <small>{m?.allocation.changeLabel || "—"}</small>
              {infoOpen === "allocation" && <p>{m?.allocation.howCalculated}</p>}
            </article>
          </section>

          <section className="chart-section">
            <div className="chart-tools">
              <div className="chart-switcher">
                {(["Spend", "Idle but billed", "Allocation", "Returns"] as ChartView[]).map((item) => (
                  <button
                    className={chartView === item ? "active" : ""}
                    onClick={() => {
                      setChartView(item);
                      setSelectedPoint(null);
                    }}
                    key={item}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <button className="download-button" onClick={() => void downloadChartReport()}>
                <Icon name="download" /> Download
              </button>
            </div>
            <p className="chart-sentence">{loading ? "Loading chart…" : seriesData?.takeaway || "—"}</p>

            {points.length === 0 ? (
              <p style={{ padding: 20, color: "#555" }}>No data points for this period.</p>
            ) : chartView !== "Returns" ? (
              <div className="bar-chart">
                {points.map((item) => {
                  const val = item.value ?? 0;
                  const prev = item.previousValue ?? 0;
                  const display = item.noBill
                    ? item.statusMessage || "No bill uploaded"
                    : chartView === "Allocation"
                      ? `${val}%`
                      : `₹${Math.round(val).toLocaleString("en-IN")}`;
                  return (
                    <button
                      className={`${selectedPoint?.key === item.key ? "selected" : ""} ${item.noBill ? "no-bill" : ""}`}
                      onClick={() => setSelectedPoint(item)}
                      key={item.key}
                    >
                      <span className="bar-value">{display}</span>
                      <span className="bar-space">
                        <i style={{ height: item.noBill ? 0 : `${Math.max(8, (val / maxValue) * 100)}%` }} />
                        {compare && !item.noBill && item.previousValue !== null && item.previousValue !== undefined && (
                          <b style={{ height: `${Math.max(6, (prev / maxValue) * 100)}%` }} />
                        )}
                      </span>
                      <strong>{item.label}</strong>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="line-chart">
                <svg viewBox="0 0 800 270" role="img" aria-label="Returns over selected period">
                  <path d="M60 220H760M60 160H760M60 100H760M60 40H760" className="grid" />
                  <polyline
                    points={points
                      .map((item, index) => {
                        const x = 90 + index * (650 / Math.max(1, points.length - 1));
                        const y = 235 - ((item.value ?? 0) / maxValue) * 185;
                        return `${x},${y}`;
                      })
                      .join(" ")}
                  />
                  <g>
                    {points.map((item, index) => {
                      const x = 90 + index * (650 / Math.max(1, points.length - 1));
                      const y = 235 - ((item.value ?? 0) / maxValue) * 185;
                      return (
                        <g
                          className={selectedPoint?.key === item.key ? "selected" : ""}
                          onClick={() => setSelectedPoint(item)}
                          key={item.key}
                        >
                          <circle cx={x} cy={y} r="8" />
                          <text x={x} y={y - 17}>
                            {item.noBill ? "No bill" : item.value ?? 0}
                          </text>
                          <text className="axis-label" x={x} y="260">
                            {item.label}
                          </text>
                        </g>
                      );
                    })}
                  </g>
                </svg>
              </div>
            )}

            {selectedPoint && (
              <div className="active-filter">
                <span>
                  Selected <strong>{selectedPoint.label}</strong>
                </span>
                <button onClick={() => setSelectedPoint(null)}>
                  <Icon name="close" size={16} /> Clear
                </button>
              </div>
            )}
          </section>

          <section className="data-section">
            <div className="table-head">
              <div>
                <span>Breakdown</span>
                <h2>{viewBy} details</h2>
              </div>
              <button className="inventory-button" onClick={() => goToInventory()}>
                View in Inventory <Icon name="arrow" />
              </button>
            </div>
            <div className="data-table">
              <div className="data-row data-labels">
                <span>{viewBy}</span>
                <span>Value</span>
                <span>Status</span>
                <span />
                <span />
                <span />
                <span />
              </div>
              {points.map((row) => (
                <button className="data-row" onClick={() => goToInventory(row.filter)} key={row.key}>
                  <strong>{row.label}</strong>
                  <span className="mono">
                    {row.noBill
                      ? row.statusMessage || "No bill uploaded"
                      : chartView === "Allocation"
                        ? `${row.value ?? 0}%`
                        : chartView === "Returns"
                          ? `${row.value ?? 0} returns`
                          : `₹${Math.round(row.value ?? 0).toLocaleString("en-IN")}`}
                  </span>
                  <span>{row.noBill ? "No bill" : "Ready"}</span>
                  <span />
                  <span />
                  <span className="mono">
                    {compare && row.previousValue !== null && row.previousValue !== undefined
                      ? `Prev: ${row.previousValue}`
                      : ""}
                  </span>
                  <Icon name="arrow" size={19} />
                </button>
              ))}
            </div>
            <p className="review-note">
              {summaryData?.banner || "No usage data does not mean a SIM is inactive."} Any potential savings shown in this report are{" "}
              <strong>For review</strong>. Verify each record before taking action.
            </p>
          </section>
        </div>
      </main>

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
      <AnalyticsContent />
    </OperatorAuthGate>
  );
}
