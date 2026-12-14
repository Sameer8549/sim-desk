import { useEffect, useMemo, useState } from "react";
import { useDB, handoverByToken, liveState, rupees } from "../../lib/store";
import logo from "../../assets/hkbk-logo.png";

type Flow = "receive" | "return" | "transfer";
type Status = "waiting" | "approved" | "rejected" | "timeout";

const flows: Flow[] = ["receive", "return", "transfer"];
const statuses: Status[] = ["waiting", "approved", "rejected", "timeout"];

function queryValue<T extends string>(name: string, allowed: T[], fallback: T): T {
  const value = new URLSearchParams(window.location.search).get(name) as T | null;
  return value && allowed.includes(value) ? value : fallback;
}

const copy: Record<Flow, {
  waiting: string;
  approved: string;
  detail: string;
  rejectedReason: string;
}> = {
  receive: {
    waiting: "Sent. The desk will approve it.",
    approved: "You now hold SIM 98450 ••• 203.",
    detail: "Return it by 30 Dec.",
    rejectedReason: "The employee details do not match the handover record.",
  },
  return: {
    waiting: "Return sent. The desk will approve it.",
    approved: "SIM 98450 ••• 203 was returned.",
    detail: "You no longer hold this item.",
    rejectedReason: "The item condition needs to be checked at the SIM desk.",
  },
  transfer: {
    waiting: "Transfer sent. The desk will approve it.",
    approved: "SIM 98450 ••• 203 was transferred.",
    detail: "Asha Rao will become the new holder.",
    rejectedReason: "The new holder could not be verified.",
  },
};

function Header({ flow }: { flow: Flow }) {
  return (
    <header className="after-header">
      <img src={logo} alt="HKBK Group of Institutions" />
      <div><span>SIM Desk</span><strong>{flow}</strong></div>
    </header>
  );
}

function QuietContact({ label = "Contact the desk" }: { label?: string }) {
  return <a className="quiet-contact" href="tel:+918041234567">{label}</a>;
}

function Tick() {
  return (
    <span className="approved-tick" aria-hidden="true">
      <svg viewBox="0 0 64 64"><path d="m14 33 11 11 25-28" /></svg>
    </span>
  );
}

function App() {
  const flow = useMemo<Flow>(() => queryValue("flow", flows, "receive"), []);
  const initialStatus = useMemo(() => queryValue("state", statuses, "waiting"), []);
  const db = useDB();
  const token = useMemo(() => new URLSearchParams(window.location.search).get("t"), []);
  const live = token ? handoverByToken(token, db) : undefined;
  const asset = live ? db.assets.find((x) => x.id === live.assetId) : undefined;
  const [demoStatus, setStatus] = useState<Status>(initialStatus);
  const liveState_ = live ? liveState(live) : undefined;
  const status: Status = live
    ? liveState_ === "approved" ? "approved" : liveState_ === "rejected" ? "rejected" : liveState_ === "filled" ? "waiting" : "timeout"
    : demoStatus;
  const [seconds, setSeconds] = useState(9 * 60 + 42);
  const [reminded, setReminded] = useState(false);

  useEffect(() => {
    if (status !== "waiting") return;
    const timer = window.setInterval(() => {
      setSeconds((value) => {
        if (value <= 1) {
          window.clearInterval(timer);
          setStatus("timeout");
          return 0;
        }
        return value - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  useEffect(() => {
    const autoApprove = new URLSearchParams(window.location.search).get("auto") === "approve";
    if (live || status !== "waiting" || !autoApprove) return;
    const timer = window.setTimeout(() => setStatus("approved"), 1800);
    return () => window.clearTimeout(timer);
  }, [status]);

  const left = live ? Math.max(0, Math.round((Date.parse(live.expiresAt) - Date.now()) / 1000)) : seconds;
  const dueText = asset?.dueDate ? new Date(asset.dueDate).toLocaleDateString("en-IN", { day: "numeric", month: "long" }) : "30 days from today";
  const label = asset ? (asset.type === "SIM" ? `${asset.id} (${asset.operator})` : `${asset.id} (${asset.device})`) : "";
  const text = live && asset ? { ...copy[flow], approved: `You now hold ${label}.`, detail: `Return it by ${dueText}.`, rejectedReason: live.reason ?? copy[flow].rejectedReason } : copy[flow];
  const countdown = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

  function remindDesk() {
    setReminded(true);
    window.setTimeout(() => setReminded(false), 2400);
  }

  return (
    <div className="after-page">
      <Header flow={flow} />

      {status === "waiting" && <main className="waiting-screen">
        <div className="live-state" aria-live="polite"><i /><span>Form received</span><b>Live</b></div>
        <div className="after-copy">
          <span className="after-kicker">{flow} submitted</span>
          <h1>{text.waiting}</h1>
          <div className="waiting-pill">
            <span>Waiting for approval</span>
            <strong className="after-mono">{countdown}</strong>
          </div>
        </div>
        <QuietContact />
      </main>}

      {status === "approved" && <main className="approved-screen">
        <div className="after-copy approved-copy" role="status">
          <Tick />
          <span className="after-kicker">Approved</span>
          <h1>{text.approved}</h1>
          <p>{text.detail}</p>
        </div>
        <button className="after-button" onClick={() => window.location.assign("/employee-items/index.html")}>See my items</button>
        <QuietContact label="Need help? Contact the SIM desk" />
      </main>}

      {status === "rejected" && <main className="message-screen">
        <div className="after-copy">
          <span className="after-kicker">Not approved</span>
          <h1>The desk could not approve this.</h1>
          <div className="reason-box"><span>Reason</span><p>{text.rejectedReason}</p></div>
        </div>
        <a className="after-button button-link" href="tel:+918041234567">Contact the desk</a>
        <QuietContact label="Need help? Contact the SIM desk" />
      </main>}

      {status === "timeout" && <main className="message-screen">
        <div className="after-copy">
          <span className="after-kicker">Still waiting</span>
          <h1>The desk hasn’t approved yet. We told them again.</h1>
          <p>You can close this page. Your request is still saved.</p>
        </div>
        <button className="after-button" onClick={remindDesk}>Remind the desk</button>
        <QuietContact label="Need help? Contact the SIM desk" />
      </main>}

      {reminded && <div className="after-toast" role="status"><span>✓</span><strong>Reminder sent to the desk.</strong></div>}
    </div>
  );
}

export default App;
