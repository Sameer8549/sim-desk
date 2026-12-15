import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import { apiFetch } from "../../lib/api";
import { appPath } from "../../lib/store";

type ItemStatus = "On time" | "Due soon" | "Overdue" | "Not responding" | "Unreturned";
type ReportReason = "Lost" | "Stolen" | "Damaged" | "Not working";

type HeldItem = {
  id: string;
  name: string;
  identifierLabel: "Number" | "IMEI";
  identifier: string;
  type: string;
  issueDate: string;
  dueDate: string;
  daysHeld: number;
  status: ItemStatus;
};

function Header({ name, department }: { name?: string; department?: string }) {
  return (
    <header className="items-header">
      <img src={logo} alt="HKBK Group of Institutions" />
      <div>
        <strong>{name || "SIM Desk"}</strong>
        <span>{department || "HKBK"}</span>
      </div>
    </header>
  );
}

function Help() {
  return <a className="items-help" href="tel:+918041234567">Need help? Contact the SIM desk</a>;
}

function Button({
  children,
  variant = "primary",
  disabled,
  onClick,
}: {
  children: ReactNode;
  variant?: "primary" | "secondary" | "report";
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button className={`items-button ${variant}`} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

function StatusChip({ status }: { status: ItemStatus }) {
  return (
    <span className={`item-status status-${status.toLowerCase().replace(" ", "-")}`}>
      <i />
      {status}
    </span>
  );
}

function ItemCard({ item, onOpen }: { item: HeldItem; onOpen: () => void }) {
  return (
    <button className={`held-card card-${item.status.toLowerCase().replace(" ", "-")}`} onClick={onOpen}>
      <span className="status-bar" aria-hidden="true" />
      <div className="held-card-body">
        <div className="held-card-heading">
          <span>{item.type}</span>
          <strong className="items-mono">{item.id}</strong>
        </div>
        <h2>{item.name}</h2>
        <div className="masked-id">
          <span>{item.identifierLabel}</span>
          <strong className="items-mono">{item.identifier}</strong>
        </div>
        <dl>
          <div>
            <dt>Issued</dt>
            <dd>{item.issueDate}</dd>
          </div>
          <div>
            <dt>Due</dt>
            <dd>{item.dueDate}</dd>
          </div>
          <div>
            <dt>Held</dt>
            <dd>{item.daysHeld} days</dd>
          </div>
        </dl>
        <div className="card-footer">
          <StatusChip status={item.status} />
          <span>
            View actions <b aria-hidden="true">›</b>
          </span>
        </div>
      </div>
    </button>
  );
}

function ItemSheet({
  item,
  token,
  onClose,
  onReport,
}: {
  item: HeldItem;
  token: string;
  onClose: () => void;
  onReport: (reason: ReportReason) => void;
}) {
  return (
    <div
      className="sheet-layer"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section className="item-sheet" role="dialog" aria-modal="true" aria-labelledby="item-sheet-title">
        <div className="sheet-handle" aria-hidden="true" />
        <header>
          <div>
            <span>{item.type}</span>
            <h2 id="item-sheet-title">{item.name}</h2>
          </div>
          <button onClick={onClose} aria-label="Close item actions">
            ×
          </button>
        </header>
        <div className="sheet-summary">
          <span className="items-mono">{item.identifier}</span>
          <StatusChip status={item.status} />
        </div>
        <div className="sheet-actions">
          <Button
            onClick={() =>
              window.location.assign(
                appPath(
                  `/employee-return-transfer/index.html?token=${encodeURIComponent(token)}&flow=return&item=${encodeURIComponent(item.id)}`,
                ),
              )
            }
          >
            Return this
          </Button>
          <Button variant="secondary" onClick={() => onReport("Lost")}>
            Report lost
          </Button>
          <Button variant="secondary" onClick={() => onReport("Damaged")}>
            Report damaged
          </Button>
        </div>
        <Help />
      </section>
    </div>
  );
}

function ReportScreen({
  item,
  employeeName,
  employeeDepartment,
  token,
  initialReason,
  onBack,
  onSuccess,
}: {
  item: HeldItem;
  employeeName: string;
  employeeDepartment: string;
  token: string;
  initialReason: ReportReason;
  onBack: () => void;
  onSuccess: () => void;
}) {
  const [reason, setReason] = useState<ReportReason>(initialReason);
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submitReport() {
    setBusy(true);
    setError("");
    try {
      await apiFetch(`/public/employee-items/${encodeURIComponent(token)}/report`, {
        method: "POST",
        public: true,
        body: JSON.stringify({
          assetId: item.id,
          reason,
          note: note.trim() || undefined,
        }),
      });
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit report.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="items-page">
      <Header name={employeeName} department={employeeDepartment} />
      <main className="report-main">
        <div className="page-line">
          <span>Report an item</span>
          <span className="items-mono">E5</span>
        </div>
        <button className="back-link" onClick={onBack}>
          ← Back to my items
        </button>
        <div className="report-heading">
          <span>{item.name}</span>
          <h1>What happened?</h1>
        </div>
        <div className="reason-options" aria-label="Reason">
          {(["Lost", "Stolen", "Damaged", "Not working"] as ReportReason[]).map((option) => (
            <button className={reason === option ? "selected" : ""} onClick={() => setReason(option)} key={option}>
              {option}
            </button>
          ))}
        </div>
        <label className="note-field">
          <span>
            Anything else? <small>Optional</small>
          </span>
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
            placeholder="One short note for the desk"
          />
        </label>
        <label className={`confirm-row ${confirmed ? "selected" : ""}`}>
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <i>{confirmed ? "✓" : ""}</i>
          <span>This is correct</span>
        </label>
        {error && <p style={{ color: "#b00020", fontWeight: 700, marginBottom: 12 }}>{error}</p>}
        <div className="report-action">
          <Button variant="report" disabled={!confirmed || busy} onClick={() => void submitReport()}>
            {busy ? "Sending…" : "Report"}
          </Button>
        </div>
        <Help />
      </main>
    </div>
  );
}

function fmtDate(iso?: string | null): string {
  if (!iso) return "Not set";
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function App() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const token = params.get("token") || "";
  const startsWithLostReport = params.get("action") === "report-lost";
  const requestedItem = params.get("item");

  const [employee, setEmployee] = useState<{ name: string; department: string } | null>(null);
  const [items, setItems] = useState<HeldItem[]>([]);
  const [overdueCount, setOverdueCount] = useState(0);
  const [loading, setLoading] = useState(Boolean(token));
  const [error, setError] = useState("");
  const [activeItem, setActiveItem] = useState<HeldItem | null>(null);
  const [report, setReport] = useState<{ item: HeldItem; reason: ReportReason } | null>(null);
  const [reported, setReported] = useState(false);

  const loadItems = useCallback(async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await apiFetch<{
        employee: { name: string; department: string };
        overdueCount: number;
        items: Array<{
          id: string;
          type: "SIM" | "MOBILE";
          number: string | null;
          imei: string | null;
          operator: string | null;
          device: string | null;
          issuedAt: string | null;
          dueDate: string | null;
          daysHeld: number;
          ladderStatus: ItemStatus;
        }>;
      }>(`/public/employee-items/${encodeURIComponent(token)}`, { public: true });

      setEmployee(res.employee);
      setOverdueCount(res.overdueCount);
      const mapped: HeldItem[] = res.items.map((i) => ({
        id: i.id,
        name: i.type === "MOBILE" ? i.device || "Mobile device" : `${i.operator || ""} SIM`.trim(),
        identifierLabel: i.type === "MOBILE" ? "IMEI" : "Number",
        identifier: (i.type === "MOBILE" ? i.imei : i.number) || i.id,
        type: i.type === "MOBILE" ? "Mobile" : "SIM",
        issueDate: fmtDate(i.issuedAt),
        dueDate: fmtDate(i.dueDate),
        daysHeld: i.daysHeld,
        status: i.ladderStatus,
      }));
      setItems(mapped);
      if (startsWithLostReport && mapped.length > 0 && !report) {
        const target = (requestedItem && mapped.find((m) => m.id === requestedItem)) || mapped[0];
        setReport({ item: target, reason: "Lost" });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your items.");
    } finally {
      setLoading(false);
    }
  }, [token, startsWithLostReport, requestedItem, report]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  if (reported) {
    return (
      <div className="items-page">
        <Header name={employee?.name} department={employee?.department} />
        <main className="reported-main">
          <div className="reported-copy" role="status">
            <span className="reported-mark">!</span>
            <span>Report sent</span>
            <h1>Reported. The desk has been told.</h1>
            <p>They may contact you for more information.</p>
          </div>
          <Button
            onClick={() => {
              setReported(false);
              setReport(null);
              void loadItems();
            }}
          >
            Back to my items
          </Button>
          <Help />
        </main>
      </div>
    );
  }

  if (report && employee) {
    return (
      <ReportScreen
        item={report.item}
        employeeName={employee.name}
        employeeDepartment={employee.department}
        token={token}
        initialReason={report.reason}
        onBack={() => setReport(null)}
        onSuccess={() => setReported(true)}
      />
    );
  }

  return (
    <div className="items-page">
      <Header name={employee?.name} department={employee?.department} />
      <main>
        <div className="page-line">
          <span>My items</span>
          <span className="items-mono">E5</span>
        </div>
        {!token ? (
          <section className="empty-state">
            <span>Link required</span>
            <h1>Open this page from your SIM Desk WhatsApp link.</h1>
            <p>Each link securely shows items assigned to your verified number without needing a login.</p>
          </section>
        ) : loading ? (
          <section className="empty-state">
            <span>Loading</span>
            <h1>Checking your items…</h1>
          </section>
        ) : error ? (
          <section className="empty-state">
            <span>Unable to load</span>
            <h1>{error}</h1>
            <div style={{ marginTop: 18 }}>
              <Button onClick={() => void loadItems()}>Retry</Button>
            </div>
          </section>
        ) : items.length === 0 ? (
          <section className="empty-state">
            <span>No items</span>
            <h1>You don’t hold anything right now.</h1>
            <p>Items issued to your verified number will appear here.</p>
          </section>
        ) : (
          <>
            <section className="items-intro">
              <h1>Your items</h1>
              <p>
                You hold {items.length} {items.length === 1 ? "item" : "items"}. {overdueCount}{" "}
                {overdueCount === 1 ? "is" : "are"} overdue.
              </p>
            </section>
            <section className="held-list" aria-label="Items you hold">
              {items.map((item) => (
                <ItemCard item={item} onOpen={() => setActiveItem(item)} key={item.id} />
              ))}
            </section>
          </>
        )}
        <Help />
      </main>
      {activeItem && (
        <ItemSheet
          item={activeItem}
          token={token}
          onClose={() => setActiveItem(null)}
          onReport={(reason) => {
            setReport({ item: activeItem, reason });
            setActiveItem(null);
          }}
        />
      )}
    </div>
  );
}

export default App;
