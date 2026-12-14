import { useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";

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

const heldItems: HeldItem[] = [
  {
    id: "SIM-0043",
    name: "Airtel SIM",
    identifierLabel: "Number",
    identifier: "98450 ••• 203",
    type: "Campaign SIM",
    issueDate: "12 Mar 2026",
    dueDate: "30 Dec 2026",
    daysHeld: 6,
    status: "On time",
  },
  {
    id: "MOB-0118",
    name: "Samsung Galaxy M14",
    identifierLabel: "IMEI",
    identifier: "•••• •••• •••• 671",
    type: "Mobile",
    issueDate: "02 Feb 2026",
    dueDate: "20 Mar 2026",
    daysHeld: 44,
    status: "Due soon",
  },
  {
    id: "SIM-0088",
    name: "Jio SIM",
    identifierLabel: "Number",
    identifier: "99004 ••• 118",
    type: "Temporary SIM",
    issueDate: "18 Nov 2025",
    dueDate: "10 Mar 2026",
    daysHeld: 120,
    status: "Overdue",
  },
];

function Header() {
  return (
    <header className="items-header">
      <img src={logo} alt="HKBK Group of Institutions" />
      <div><strong>Rohit Gopalkrishna</strong><span>B.Tech</span></div>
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
  return <button className={`items-button ${variant}`} disabled={disabled} onClick={onClick}>{children}</button>;
}

function StatusChip({ status }: { status: ItemStatus }) {
  return <span className={`item-status status-${status.toLowerCase().replace(" ", "-")}`}><i />{status}</span>;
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
        <div className="masked-id"><span>{item.identifierLabel}</span><strong className="items-mono">{item.identifier}</strong></div>
        <dl>
          <div><dt>Issued</dt><dd>{item.issueDate}</dd></div>
          <div><dt>Due</dt><dd>{item.dueDate}</dd></div>
          <div><dt>Held</dt><dd>{item.daysHeld} days</dd></div>
        </dl>
        <div className="card-footer"><StatusChip status={item.status} /><span>View actions <b aria-hidden="true">›</b></span></div>
      </div>
    </button>
  );
}

function ItemSheet({
  item,
  onClose,
  onReport,
}: {
  item: HeldItem;
  onClose: () => void;
  onReport: (reason: ReportReason) => void;
}) {
  return (
    <div className="sheet-layer" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="item-sheet" role="dialog" aria-modal="true" aria-labelledby="item-sheet-title">
        <div className="sheet-handle" aria-hidden="true" />
        <header>
          <div><span>{item.type}</span><h2 id="item-sheet-title">{item.name}</h2></div>
          <button onClick={onClose} aria-label="Close item actions">×</button>
        </header>
        <div className="sheet-summary"><span className="items-mono">{item.identifier}</span><StatusChip status={item.status} /></div>
        <div className="sheet-actions">
          <Button onClick={() => window.location.assign(`/employee-return-transfer/index.html?flow=return&item=${encodeURIComponent(item.id)}`)}>Return this</Button>
          <Button variant="secondary" onClick={() => onReport("Lost")}>Report lost</Button>
          <Button variant="secondary" onClick={() => onReport("Damaged")}>Report damaged</Button>
        </div>
        <Help />
      </section>
    </div>
  );
}

function ReportScreen({
  item,
  initialReason,
  onBack,
  onSuccess,
}: {
  item: HeldItem;
  initialReason: ReportReason;
  onBack: () => void;
  onSuccess: () => void;
}) {
  const [reason, setReason] = useState<ReportReason>(initialReason);
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);

  return (
    <div className="items-page">
      <Header />
      <main className="report-main">
        <div className="page-line"><span>Report an item</span><span className="items-mono">E5</span></div>
        <button className="back-link" onClick={onBack}>← Back to my items</button>
        <div className="report-heading">
          <span>{item.name}</span>
          <h1>What happened?</h1>
        </div>
        <div className="reason-options" aria-label="Reason">
          {(["Lost", "Stolen", "Damaged", "Not working"] as ReportReason[]).map((option) => <button className={reason === option ? "selected" : ""} onClick={() => setReason(option)} key={option}>{option}</button>)}
        </div>
        <label className="note-field">
          <span>Anything else? <small>Optional</small></span>
          <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} placeholder="One short note for the desk" />
        </label>
        <label className={`confirm-row ${confirmed ? "selected" : ""}`}>
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
          <i>{confirmed ? "✓" : ""}</i>
          <span>This is correct</span>
        </label>
        <div className="report-action"><Button variant="report" disabled={!confirmed} onClick={onSuccess}>Report</Button></div>
        <Help />
      </main>
    </div>
  );
}

function App() {
  const empty = new URLSearchParams(window.location.search).get("state") === "empty";
  const startsWithLostReport = new URLSearchParams(window.location.search).get("action") === "report-lost";
  const requestedItem = new URLSearchParams(window.location.search).get("item");
  const reportItem = heldItems.find((item) => item.id === requestedItem) || heldItems[0];
  const [activeItem, setActiveItem] = useState<HeldItem | null>(null);
  const [report, setReport] = useState<{ item: HeldItem; reason: ReportReason } | null>(
    startsWithLostReport ? { item: reportItem, reason: "Lost" } : null,
  );
  const [reported, setReported] = useState(false);

  if (reported) {
    return (
      <div className="items-page">
        <Header />
        <main className="reported-main">
          <div className="reported-copy" role="status">
            <span className="reported-mark">!</span>
            <span>Report sent</span>
            <h1>Reported. The desk has been told.</h1>
            <p>They may contact you for more information.</p>
          </div>
          <Button onClick={() => { setReported(false); setReport(null); }}>Back to my items</Button>
          <Help />
        </main>
      </div>
    );
  }

  if (report) {
    return <ReportScreen item={report.item} initialReason={report.reason} onBack={() => setReport(null)} onSuccess={() => setReported(true)} />;
  }

  return (
    <div className="items-page">
      <Header />
      <main>
        <div className="page-line"><span>My items</span><span className="items-mono">E5</span></div>
        {empty ? <section className="empty-state">
          <span>No items</span>
          <h1>You don’t hold anything right now.</h1>
          <p>Items issued to your verified number will appear here.</p>
        </section> : <>
          <section className="items-intro">
            <h1>Your items</h1>
            <p>You hold 3 items. 1 is overdue.</p>
          </section>
          <section className="held-list" aria-label="Items you hold">
            {heldItems.map((item) => <ItemCard item={item} onOpen={() => setActiveItem(item)} key={item.id} />)}
          </section>
        </>}
        <Help />
      </main>
      {activeItem && <ItemSheet item={activeItem} onClose={() => setActiveItem(null)} onReport={(reason) => { setReport({ item: activeItem, reason }); setActiveItem(null); }} />}
    </div>
  );
}

export default App;
