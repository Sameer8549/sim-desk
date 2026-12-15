import { useCallback, useEffect, useMemo, useState } from "react";
import logo from "../../assets/hkbk-logo.png";
import { apiFetch, useEventStream } from "../../lib/api";
import { normalizeBackendHandover, type Handover } from "../../lib/store";

type Flow = "receive" | "return" | "transfer";
type Status = "loading" | "waiting" | "approved" | "rejected" | "timeout" | "error";

const flows: Flow[] = ["receive", "return", "transfer"];

function queryValue<T extends string>(name: string, allowed: T[], fallback: T): T {
  const value = new URLSearchParams(window.location.search).get(name) as T | null;
  return value && allowed.includes(value) ? value : fallback;
}

function Header({ flow }: { flow: Flow }) {
  return (
    <header className="after-header">
      <img src={logo} alt="HKBK Group of Institutions" />
      <div>
        <span>SIM Desk</span>
        <strong>{flow}</strong>
      </div>
    </header>
  );
}

function QuietContact({ label = "Contact the desk" }: { label?: string }) {
  return (
    <a className="quiet-contact" href="tel:+918041234567">
      {label}
    </a>
  );
}

function Tick() {
  return (
    <span className="approved-tick" aria-hidden="true">
      <svg viewBox="0 0 64 64">
        <path d="m14 33 11 11 25-28" />
      </svg>
    </span>
  );
}

function App() {
  const flow = useMemo<Flow>(() => queryValue("flow", flows, "receive"), []);
  const token = useMemo(() => new URLSearchParams(window.location.search).get("t") || "", []);

  const [handover, setHandover] = useState<Handover | null>(null);
  const [status, setStatus] = useState<Status>(token ? "loading" : "error");
  const [errorMsg, setErrorMsg] = useState(token ? "" : "Missing handover link.");
  const [now, setNow] = useState(Date.now());
  const [reminded, setReminded] = useState(false);

  const loadState = useCallback(async () => {
    if (!token) return;
    try {
      const res = await apiFetch<Record<string, unknown>>(
        `/public/handovers/${encodeURIComponent(token)}`,
        { public: true },
      );
      const h = normalizeBackendHandover(res);
      setHandover(h);
      if (h.state === "approved") setStatus("approved");
      else if (h.state === "rejected") setStatus("rejected");
      else if (h.state === "expired" || Date.parse(h.expiresAt) <= Date.now()) setStatus("timeout");
      else setStatus("waiting");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not check approval status.");
      setStatus("error");
    }
  }, [token]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  useEventStream(
    token ? `/public/handovers/${encodeURIComponent(token)}/events` : null,
    useCallback(() => {
      void loadState();
    }, [loadState]),
    { withCredentials: false, enabled: Boolean(token) },
  );

  useEffect(() => {
    if (status !== "waiting") return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [status]);

  const left = handover ? Math.max(0, Math.round((Date.parse(handover.expiresAt) - now) / 1000)) : 0;
  useEffect(() => {
    if (status === "waiting" && handover && left <= 0) {
      setStatus("timeout");
    }
  }, [status, handover, left]);

  const asset = handover?.asset;
  const dueText = asset?.dueDate
    ? new Date(asset.dueDate).toLocaleDateString("en-IN", { day: "numeric", month: "long" })
    : "30 days from today";
  const label = asset
    ? asset.type === "SIM"
      ? `${asset.id} (${asset.number ?? asset.operator ?? "SIM"})`
      : `${asset.id} (${asset.device ?? "Mobile"})`
    : handover?.assetId ?? "";
  const countdown = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

  const approvedTitle =
    flow === "return"
      ? `${label} was returned.`
      : flow === "transfer"
        ? `${label} transfer recorded.`
        : `You now hold ${label}.`;
  const detailText =
    flow === "return"
      ? "You no longer hold this item."
      : flow === "transfer"
        ? "Thank you for confirming."
        : `Return it by ${dueText}.`;

  function remindDesk() {
    setReminded(true);
    void loadState();
    window.setTimeout(() => setReminded(false), 2400);
  }

  return (
    <div className="after-page">
      <Header flow={flow} />

      {status === "loading" && (
        <main className="waiting-screen">
          <div className="after-copy">
            <span className="after-kicker">Checking</span>
            <h1>Loading approval status…</h1>
          </div>
        </main>
      )}

      {status === "error" && (
        <main className="message-screen">
          <div className="after-copy">
            <span className="after-kicker">Connection issue</span>
            <h1>{errorMsg || "Could not load status."}</h1>
          </div>
          {token && (
            <button className="after-button" onClick={() => void loadState()}>
              Retry
            </button>
          )}
          <QuietContact label="Need help? Contact the SIM desk" />
        </main>
      )}

      {status === "waiting" && (
        <main className="waiting-screen">
          <div className="live-state" aria-live="polite">
            <i />
            <span>Form received</span>
            <b>Live</b>
          </div>
          <div className="after-copy">
            <span className="after-kicker">{flow} submitted</span>
            <h1>Sent. The desk will approve it.</h1>
            <div className="waiting-pill">
              <span>Waiting for approval</span>
              <strong className="after-mono">{countdown}</strong>
            </div>
          </div>
          <QuietContact />
        </main>
      )}

      {status === "approved" && (
        <main className="approved-screen">
          <div className="after-copy approved-copy" role="status">
            <Tick />
            <span className="after-kicker">Approved</span>
            <h1>{approvedTitle}</h1>
            <p>{detailText}</p>
          </div>
          <QuietContact label="Need help? Contact the SIM desk" />
        </main>
      )}

      {status === "rejected" && (
        <main className="message-screen">
          <div className="after-copy">
            <span className="after-kicker">Not approved</span>
            <h1>The desk could not approve this.</h1>
            <div className="reason-box">
              <span>Reason</span>
              <p>{handover?.rejectReason || "The desk rejected this handover."}</p>
            </div>
          </div>
          <a className="after-button button-link" href="tel:+918041234567">
            Contact the desk
          </a>
          <QuietContact label="Need help? Contact the SIM desk" />
        </main>
      )}

      {status === "timeout" && (
        <main className="message-screen">
          <div className="after-copy">
            <span className="after-kicker">Still waiting</span>
            <h1>The desk hasn’t approved yet. Check again or tell the desk.</h1>
            <p>You can keep this page open while the desk reviews your submission.</p>
          </div>
          <button className="after-button" onClick={remindDesk}>
            Refresh status
          </button>
          <QuietContact label="Need help? Contact the SIM desk" />
        </main>
      )}

      {reminded && (
        <div className="after-toast" role="status">
          <span>✓</span>
          <strong>Checked latest status from the desk.</strong>
        </div>
      )}
    </div>
  );
}

export default App;
