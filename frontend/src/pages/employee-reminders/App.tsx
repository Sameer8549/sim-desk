import { useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";

type ReminderState = "due" | "overdue" | "not-responding" | "unreturned" | "extension";

const reminderStates: ReminderState[] = ["due", "overdue", "not-responding", "unreturned", "extension"];

function getReminderState(): ReminderState {
  const requested = new URLSearchParams(window.location.search).get("state") as ReminderState | null;
  return requested && reminderStates.includes(requested) ? requested : "due";
}

function displayDate(value: string) {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${value}T00:00:00`));
}

function Header() {
  return (
    <header className="reminder-header">
      <img src={logo} alt="HKBK Group of Institutions" />
      <div><span>SIM Desk</span><strong>E6</strong></div>
    </header>
  );
}

function Help() {
  return <a className="reminder-help" href="tel:+918041234567">Need help? Contact the SIM desk</a>;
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
  return <button className={`reminder-button ${variant}`} disabled={disabled} onClick={onClick}>{children}</button>;
}

function HeldItem({ status }: { status: ReminderState }) {
  const statusLabel: Record<ReminderState, string> = {
    due: "Due today",
    overdue: "3 days overdue",
    "not-responding": "7 days overdue",
    unreturned: "14 days overdue",
    extension: "Extension requested",
  };

  return (
    <div className={`reminder-item item-${status}`}>
      <span className="item-rail" aria-hidden="true" />
      <div>
        <div className="item-top"><span>Campaign SIM</span><strong className="reminder-mono">SIM-0043</strong></div>
        <h2>SIM 98450 ••• 203</h2>
        <dl>
          <div><dt>Operator</dt><dd>Airtel</dd></div>
          <div><dt>Due back</dt><dd>18 March 2026</dd></div>
        </dl>
        <span className="reminder-chip"><i />{statusLabel[status]}</span>
      </div>
    </div>
  );
}

function ExtensionForm({
  onCancel,
  onSubmit,
}: {
  onCancel: () => void;
  onSubmit: (date: string) => void;
}) {
  const [date, setDate] = useState("2026-03-25");
  const [reason, setReason] = useState("");
  const reasons = ["Still needed for work", "Event was extended", "Unable to visit the desk", "Other"];

  return (
    <div className="reminder-page">
      <Header />
      <main>
        <div className="reminder-line"><span>Extension request</span><span className="reminder-mono">E6</span></div>
        <button className="reminder-back" onClick={onCancel}>← Back to reminder</button>
        <div className="extension-heading"><span>SIM 98450 ••• 203</span><h1>When can you return it?</h1></div>
        <label className="date-field">
          <span>New return date</span>
          <input type="date" min="2026-03-19" value={date} onChange={(event) => setDate(event.target.value)} />
        </label>
        <fieldset className="reason-field">
          <legend>Reason</legend>
          <div>{reasons.map((option) => <button type="button" className={reason === option ? "selected" : ""} onClick={() => setReason(option)} key={option}>{option}</button>)}</div>
        </fieldset>
        <div className="extension-action"><Button disabled={!date || !reason} onClick={() => onSubmit(date)}>Request more time</Button></div>
        <Help />
      </main>
    </div>
  );
}

function App() {
  const initialState = useMemo(getReminderState, []);
  const [state, setState] = useState<ReminderState>(initialState);
  const [extensionOpen, setExtensionOpen] = useState(false);
  const [extensionDate, setExtensionDate] = useState(
    new URLSearchParams(window.location.search).get("date") || "2026-03-25",
  );

  function returnNow() {
    window.location.assign("/employee-return-transfer/index.html?flow=return&item=SIM-0043");
  }

  function reportLost() {
    window.location.assign("/employee-items/index.html?action=report-lost&item=SIM-0043");
  }

  if (extensionOpen) {
    return <ExtensionForm onCancel={() => setExtensionOpen(false)} onSubmit={(date) => { setExtensionDate(date); setState("extension"); setExtensionOpen(false); }} />;
  }

  const content: Record<ReminderState, { eyebrow: string; title: string; body?: string }> = {
    due: {
      eyebrow: "Due today",
      title: "SIM 98450 ••• 203 is due back today.",
      body: "Return it to the SIM desk, or ask for more time.",
    },
    overdue: {
      eyebrow: "3 days overdue",
      title: "This is 3 days overdue. Please return it.",
      body: "The item is still recorded under your name.",
    },
    "not-responding": {
      eyebrow: "7 days overdue",
      title: "This item is 7 days overdue and the desk has been told.",
      body: "Please choose what you can do now.",
    },
    unreturned: {
      eyebrow: "14 days overdue",
      title: "This item is 14 days overdue. Your no-dues certificate is on hold until it is returned.",
      body: "Return it now, or tell the desk if the item is lost.",
    },
    extension: {
      eyebrow: "Extension requested",
      title: `New return date: ${displayDate(extensionDate)}.`,
      body: "The desk will review it.",
    },
  };

  return (
    <div className="reminder-page">
      <Header />
      <main>
        <div className="reminder-line"><span>Item reminder</span><span className="reminder-mono">E6</span></div>
        <section className="reminder-copy">
          <span>{content[state].eyebrow}</span>
          <h1>{content[state].title}</h1>
          {content[state].body && <p>{content[state].body}</p>}
        </section>
        <HeldItem status={state} />

        {state !== "extension" && <div className="reminder-actions">
          <Button onClick={returnNow}>Return it now</Button>
          {(state === "due" || state === "overdue" || state === "not-responding") && <Button variant="secondary" onClick={() => setExtensionOpen(true)}>I need more time</Button>}
          {(state === "not-responding" || state === "unreturned") && <Button variant="report" onClick={reportLost}>Report lost</Button>}
          {state === "unreturned" && <a className="contact-button" href="tel:+918041234567">Contact the desk</a>}
        </div>}

        {state === "extension" && <div className="extension-confirm">
          <span>Request sent</span>
          <p>You can close this page. We’ll send you the desk’s decision.</p>
        </div>}
        <Help />
      </main>
    </div>
  );
}

export default App;
