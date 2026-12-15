import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import { apiFetch } from "../../lib/api";
import { appPath } from "../../lib/store";

type ReminderState = "due" | "overdue" | "not-responding" | "unreturned" | "extension";

function displayDate(value: string) {
  if (!value) return "—";
  const normalized = value.includes("T") ? value : `${value}T00:00:00`;
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric" }).format(new Date(normalized));
}

function Header() {
  return (
    <header className="reminder-header">
      <img src={logo} alt="HKBK Group of Institutions" />
      <div>
        <span>SIM Desk</span>
        <strong>E6</strong>
      </div>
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
  return (
    <button className={`reminder-button ${variant}`} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

interface ReminderData {
  reminder: {
    id: string;
    stateKey: ReminderState;
    dueDate: string;
    extensionRequestedDate: string | null;
  };
  asset: {
    id: string;
    type: "SIM" | "MOBILE";
    number: string | null;
    operator: string | null;
    device: string | null;
  };
}

function HeldItem({ data, status }: { data: ReminderData; status: ReminderState }) {
  const statusLabel: Record<ReminderState, string> = {
    due: "Due today",
    overdue: "3 days overdue",
    "not-responding": "7 days overdue",
    unreturned: "14 days overdue",
    extension: "Extension requested",
  };
  const title =
    data.asset.type === "MOBILE"
      ? data.asset.device || data.asset.id
      : `SIM ${data.asset.number || data.asset.id}`;

  return (
    <div className={`reminder-item item-${status}`}>
      <span className="item-rail" aria-hidden="true" />
      <div>
        <div className="item-top">
          <span>{data.asset.type === "MOBILE" ? "Mobile device" : "Assigned SIM"}</span>
          <strong className="reminder-mono">{data.asset.id}</strong>
        </div>
        <h2>{title}</h2>
        <dl>
          <div>
            <dt>{data.asset.type === "MOBILE" ? "Device" : "Operator"}</dt>
            <dd>{data.asset.type === "MOBILE" ? data.asset.device ?? "Mobile" : data.asset.operator ?? "—"}</dd>
          </div>
          <div>
            <dt>Due back</dt>
            <dd>{displayDate(data.reminder.dueDate)}</dd>
          </div>
        </dl>
        <span className="reminder-chip">
          <i />
          {statusLabel[status]}
        </span>
      </div>
    </div>
  );
}

function ExtensionForm({
  assetTitle,
  minDate,
  onCancel,
  onSubmit,
}: {
  assetTitle: string;
  minDate: string;
  onCancel: () => void;
  onSubmit: (date: string, reason: string) => Promise<void>;
}) {
  const [date, setDate] = useState(minDate);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reasons = ["Still needed for work", "Event was extended", "Unable to visit the desk", "Other"];

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await onSubmit(date, reason);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit extension request.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="reminder-page">
      <Header />
      <main>
        <div className="reminder-line">
          <span>Extension request</span>
          <span className="reminder-mono">E6</span>
        </div>
        <button className="reminder-back" onClick={onCancel}>
          ← Back to reminder
        </button>
        <div className="extension-heading">
          <span>{assetTitle}</span>
          <h1>When can you return it?</h1>
        </div>
        <label className="date-field">
          <span>New return date</span>
          <input type="date" min={minDate} value={date} onChange={(event) => setDate(event.target.value)} />
        </label>
        <fieldset className="reason-field">
          <legend>Reason</legend>
          <div>
            {reasons.map((option) => (
              <button
                type="button"
                className={reason === option ? "selected" : ""}
                onClick={() => setReason(option)}
                key={option}
              >
                {option}
              </button>
            ))}
          </div>
        </fieldset>
        {error && <p style={{ color: "#b00020", fontWeight: 700, marginBottom: 12 }}>{error}</p>}
        <div className="extension-action">
          <Button disabled={!date || !reason || busy} onClick={() => void submit()}>
            {busy ? "Sending…" : "Request more time"}
          </Button>
        </div>
        <Help />
      </main>
    </div>
  );
}

function App() {
  const token = useMemo(() => new URLSearchParams(window.location.search).get("token") || "", []);
  const [data, setData] = useState<ReminderData | null>(null);
  const [loading, setLoading] = useState(Boolean(token));
  const [error, setError] = useState("");
  const [extensionOpen, setExtensionOpen] = useState(false);

  const loadReminder = useCallback(async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await apiFetch<ReminderData>(`/public/employee-reminders/${encodeURIComponent(token)}`, {
        public: true,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load reminder.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadReminder();
  }, [loadReminder]);

  if (!token) {
    return (
      <div className="reminder-page">
        <Header />
        <main>
          <section className="reminder-copy">
            <span>Link required</span>
            <h1>Open this page from your SIM Desk reminder message.</h1>
            <p>No employee sign-in is needed when opening a valid reminder link.</p>
          </section>
          <Help />
        </main>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="reminder-page">
        <Header />
        <main>
          <section className="reminder-copy">
            <span>Loading</span>
            <h1>Checking reminder details…</h1>
          </section>
        </main>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="reminder-page">
        <Header />
        <main>
          <section className="reminder-copy">
            <span>Reminder unavailable</span>
            <h1>{error || "This reminder link is no longer active."}</h1>
          </section>
          <div className="reminder-actions">
            <Button onClick={() => void loadReminder()}>Retry</Button>
          </div>
          <Help />
        </main>
      </div>
    );
  }

  const assetTitle =
    data.asset.type === "MOBILE"
      ? data.asset.device || data.asset.id
      : `SIM ${data.asset.number || data.asset.id}`;
  const state = data.reminder.stateKey;
  const extensionDate = data.reminder.extensionRequestedDate || new Date().toISOString().slice(0, 10);

  if (extensionOpen) {
    return (
      <ExtensionForm
        assetTitle={assetTitle}
        minDate={new Date().toISOString().slice(0, 10)}
        onCancel={() => setExtensionOpen(false)}
        onSubmit={async (requestedDate, reason) => {
          await apiFetch(`/public/employee-reminders/${encodeURIComponent(token)}/extension`, {
            method: "POST",
            public: true,
            body: JSON.stringify({ requestedDate, reason }),
          });
          setExtensionOpen(false);
          await loadReminder();
        }}
      />
    );
  }

  const content: Record<ReminderState, { eyebrow: string; title: string; body?: string }> = {
    due: {
      eyebrow: "Due today",
      title: `${assetTitle} is due back today.`,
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
        <div className="reminder-line">
          <span>Item reminder</span>
          <span className="reminder-mono">E6</span>
        </div>
        <section className="reminder-copy">
          <span>{content[state].eyebrow}</span>
          <h1>{content[state].title}</h1>
          {content[state].body && <p>{content[state].body}</p>}
        </section>
        <HeldItem data={data} status={state} />

        {state !== "extension" && (
          <div className="reminder-actions">
            <Button
              onClick={() =>
                window.location.assign(
                  appPath(
                    `/employee-return-transfer/index.html?token=${encodeURIComponent(token)}&flow=return&item=${encodeURIComponent(data.asset.id)}`,
                  ),
                )
              }
            >
              Return it now
            </Button>
            {(state === "due" || state === "overdue" || state === "not-responding") && (
              <Button variant="secondary" onClick={() => setExtensionOpen(true)}>
                I need more time
              </Button>
            )}
            {(state === "not-responding" || state === "unreturned") && (
              <Button
                variant="report"
                onClick={() =>
                  window.location.assign(
                    appPath(
                      `/employee-items/index.html?token=${encodeURIComponent(token)}&action=report-lost&item=${encodeURIComponent(data.asset.id)}`,
                    ),
                  )
                }
              >
                Report lost
              </Button>
            )}
            {state === "unreturned" && (
              <a className="contact-button" href="tel:+918041234567">
                Contact the desk
              </a>
            )}
          </div>
        )}

        {state === "extension" && (
          <div className="extension-confirm">
            <span>Request sent</span>
            <p>You can close this page. We’ll send you the desk’s decision.</p>
          </div>
        )}
        <Help />
      </main>
    </div>
  );
}

export default App;
