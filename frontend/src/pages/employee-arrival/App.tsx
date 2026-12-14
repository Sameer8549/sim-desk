import { useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import logo from "../../assets/hkbk-logo.png";
import { verifyCode, latestHandover, liveState, appPath, getDB } from "../../lib/store";

type FrameState =
  | "opening"
  | "no-handover"
  | "expired"
  | "used"
  | "verify"
  | "wrong"
  | "locked"
  | "verified";

const frameStates: FrameState[] = [
  "opening",
  "no-handover",
  "expired",
  "used",
  "verify",
  "wrong",
  "locked",
  "verified",
];

function getInitialState(): FrameState {
  const requested = new URLSearchParams(window.location.search).get("state") as FrameState | null;
  return requested && frameStates.includes(requested) ? requested : "verify";
}

function Header() {
  return (
    <header className="arrival-header">
      <img src={logo} alt="HKBK Group of Institutions" />
      <div>
        <span>SIM Desk</span>
        <strong>E1</strong>
      </div>
    </header>
  );
}

function Help() {
  return <a className="arrival-help" href="tel:+918041234567">Need help? Contact the SIM desk</a>;
}

function Step({ value = "Step 1 of 4" }: { value?: string }) {
  return <div className="arrival-step"><span>{value}</span><span className="arrival-mono">E1</span></div>;
}

function MessageScreen({
  eyebrow,
  title,
  action,
  onAction,
}: {
  eyebrow: string;
  title: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="arrival-page">
      <Header />
      <main className="message-main">
        <Step />
        <div className="message-copy">
          <span>{eyebrow}</span>
          <h1>{title}</h1>
        </div>
        {action && <button className="arrival-button" onClick={onAction}>{action}</button>}
        <Help />
      </main>
    </div>
  );
}

function Opening({ onComplete }: { onComplete: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onComplete, 900);
    return () => window.clearTimeout(timer);
  }, [onComplete]);

  return (
    <div className="arrival-page">
      <Header />
      <main className="opening-main">
        <Step />
        <div className="opening-title">
          <span>SIM Desk</span>
          <h1>Checking this handover</h1>
        </div>
        <div className="arrival-skeleton" aria-label="Loading handover">
          <i />
          <i />
          <i />
          <i />
        </div>
        <Help />
      </main>
    </div>
  );
}

function Verified({ onComplete }: { onComplete: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onComplete, 900);
    return () => window.clearTimeout(timer);
  }, [onComplete]);

  return (
    <div className="arrival-page">
      <Header />
      <main className="verified-main">
        <Step value="Step 1 of 4" />
        <div className="verified-copy" role="status">
          <span className="verified-tick">
            <svg viewBox="0 0 48 48" aria-hidden="true"><path d="m12 25 8 8 17-19" /></svg>
          </span>
          <h1>Verified</h1>
          <p>Opening your item details…</p>
        </div>
        <Help />
      </main>
    </div>
  );
}

function Verify({
  initialWrong,
  assetId,
  onVerified,
  onLocked,
}: {
  initialWrong: boolean;
  assetId: string | null;
  onVerified: (token: string) => void;
  onLocked: () => void;
}) {
  const [code, setCode] = useState(["", "", "", "", "", ""]);
  const [tries, setTries] = useState(initialWrong ? 2 : 3);
  const [wrong, setWrong] = useState(initialWrong);
  const [seconds, setSeconds] = useState(30);
  const inputs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (seconds <= 0) return;
    const timer = window.setInterval(() => setSeconds((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [seconds]);

  function updateCode(index: number, event: ChangeEvent<HTMLInputElement>) {
    const value = event.target.value.replace(/\D/g, "").slice(-1);
    setWrong(false);
    setCode((current) => current.map((digit, digitIndex) => digitIndex === index ? value : digit));
    if (value && index < 5) inputs.current[index + 1]?.focus();
  }

  function handleKey(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace" && !code[index] && index > 0) inputs.current[index - 1]?.focus();
  }

  function submit() {
    const entered = code.join("");
    if (assetId) {
      const result = verifyCode(assetId, entered);
      if (result.ok) { onVerified(result.token); return; }
      if (result.error === "none") { onLocked(); return; }
    } else if (entered === "482148") {
      onVerified("");
      return;
    }
    const remaining = tries - 1;
    if (remaining <= 0) {
      onLocked();
      return;
    }
    setTries(remaining);
    setWrong(true);
    setCode(["", "", "", "", "", ""]);
    inputs.current[0]?.focus();
  }

  function resend() {
    if (seconds > 0) return;
    setSeconds(30);
  }

  return (
    <div className="arrival-page">
      <Header />
      <main className="verify-main">
        <Step />
        <div className="verify-copy">
          <span className="screen-kicker">Confirm it’s you</span>
          <h1>Enter the 6-digit code shown at the SIM desk</h1>
        </div>
        <div className={`arrival-code ${wrong ? "is-wrong" : ""}`} aria-label="Six digit verification code">
          {code.map((digit, index) => (
            <input
              ref={(element) => { inputs.current[index] = element; }}
              value={digit}
              onChange={(event) => updateCode(index, event)}
              onKeyDown={(event) => handleKey(index, event)}
              inputMode="numeric"
              autoComplete={index === 0 ? "one-time-code" : "off"}
              maxLength={1}
              aria-label={`Digit ${index + 1}`}
              className={digit ? "filled" : ""}
              key={index}
            />
          ))}
        </div>
        {wrong && <p className="code-error" role="alert">That code isn’t right. {tries} tries left.</p>}
        <p className="privacy-note">We only use your number to confirm it’s you.</p>
        <button className="resend-button" disabled={seconds > 0} onClick={resend}>
          {seconds > 0 ? <>Resend in <span className="arrival-mono">0:{String(seconds).padStart(2, "0")}</span></> : "Resend code"}
        </button>
        <button className="arrival-button" disabled={code.some((digit) => !digit)} onClick={submit}>Verify code</button>
        <Help />
      </main>
    </div>
  );
}

function initialFrame(assetId: string | null): FrameState {
  if (!assetId) return getInitialState();
  const h = latestHandover(assetId, getDB());
  if (!h) return "no-handover";
  const state = liveState(h);
  if (state === "approved") return "used";
  if (state === "expired") return "expired";
  if (state === "closed" || state === "rejected") return "no-handover";
  return "verify";
}

function App() {
  const assetId = useMemo(() => new URLSearchParams(window.location.search).get("a"), []);
  const [frame, setFrame] = useState<FrameState>(() => initialFrame(assetId));
  const [token, setToken] = useState("");

  if (frame === "opening") return <Opening onComplete={() => setFrame(initialFrame(assetId))} />;
  if (frame === "no-handover") {
    return <MessageScreen eyebrow="Handover not open" title="The desk hasn’t opened a handover for this item. Ask the SIM desk to open one." action="Try again" onAction={() => setFrame("opening")} />;
  }
  if (frame === "expired") {
    return <MessageScreen eyebrow="Code expired" title="This handover expired. Ask the desk for a new code." action="Try again" onAction={() => setFrame("opening")} />;
  }
  if (frame === "used") {
    return <MessageScreen eyebrow="Already complete" title="This item was already received." />;
  }
  if (frame === "locked") {
    return <MessageScreen eyebrow="Verification locked" title="Too many tries, or the handover closed. Ask the desk." />;
  }
  if (frame === "verified") {
    return <Verified onComplete={() => window.location.assign(appPath(`/employee-receive/index.html${token ? `?t=${token}` : ""}`))} />;
  }
  return <Verify initialWrong={frame === "wrong"} assetId={assetId} onVerified={(t) => { setToken(t); setFrame("verified"); }} onLocked={() => setFrame("locked")} />;
}

export default App;
