import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import logo from "../../assets/hkbk-logo.png";
import { ApiError, apiFetch } from "../../lib/api";
import { appPath } from "../../lib/store";

type FrameState =
  | "opening"
  | "no-handover"
  | "expired"
  | "used"
  | "verify"
  | "wrong"
  | "locked"
  | "verified"
  | "error";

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
  return (
    <div className="arrival-step">
      <span>{value}</span>
      <span className="arrival-mono">E1</span>
    </div>
  );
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
        {action && (
          <button className="arrival-button" onClick={onAction}>
            {action}
          </button>
        )}
        <Help />
      </main>
    </div>
  );
}

function Opening() {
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
    const timer = window.setTimeout(onComplete, 350);
    return () => window.clearTimeout(timer);
  }, [onComplete]);

  return (
    <div className="arrival-page">
      <Header />
      <main className="verified-main">
        <Step value="Step 1 of 4" />
        <div className="verified-copy" role="status">
          <span className="verified-tick">
            <svg viewBox="0 0 48 48" aria-hidden="true">
              <path d="m12 25 8 8 17-19" />
            </svg>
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
  assetId,
  presetToken,
  onVerified,
  onLocked,
  onExpired,
}: {
  assetId: string | null;
  presetToken: string | null;
  onVerified: (token: string) => void;
  onLocked: () => void;
  onExpired: () => void;
}) {
  const [code, setCode] = useState(["", "", "", "", "", ""]);
  const [tries, setTries] = useState(3);
  const [wrong, setWrong] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const inputs = useRef<Array<HTMLInputElement | null>>([]);

  function updateCode(index: number, event: ChangeEvent<HTMLInputElement>) {
    const value = event.target.value.replace(/\D/g, "").slice(-1);
    setWrong(false);
    setErrMsg("");
    setCode((current) => current.map((digit, digitIndex) => (digitIndex === index ? value : digit)));
    if (value && index < 5) inputs.current[index + 1]?.focus();
  }

  function handleKey(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace" && !code[index] && index > 0) inputs.current[index - 1]?.focus();
  }

  async function submit() {
    const entered = code.join("");
    if (entered.length !== 6) return;
    setSubmitting(true);
    setErrMsg("");
    try {
      const res = await apiFetch<{ ok: boolean; token: string }>("/public/handovers/verify", {
        method: "POST",
        public: true,
        body: JSON.stringify({
          ...(presetToken ? { token: presetToken } : {}),
          ...(assetId ? { assetId } : {}),
          code: entered,
        }),
      });
      if (res.ok) {
        onVerified(res.token);
        return;
      }
    } catch (err) {
      const apiErr = err as ApiError;
      const payload = (apiErr.payload ?? {}) as { attemptsRemaining?: number; error?: string };
      if (apiErr.status === 423 || payload.error === "locked") {
        onLocked();
        return;
      }
      if (apiErr.status === 410 || payload.error === "expired") {
        onExpired();
        return;
      }
      if (apiErr.status === 400 && payload.error === "wrong") {
        const remaining = typeof payload.attemptsRemaining === "number" ? payload.attemptsRemaining : tries - 1;
        setTries(Math.max(0, remaining));
        setWrong(true);
        setCode(["", "", "", "", "", ""]);
        inputs.current[0]?.focus();
        setSubmitting(false);
        return;
      }
      setErrMsg(apiErr.message || "Verification failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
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
              ref={(element) => {
                inputs.current[index] = element;
              }}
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
        {wrong && (
          <p className="code-error" role="alert">
            That code isn’t right. {tries} {tries === 1 ? "try" : "tries"} left.
          </p>
        )}
        {errMsg && (
          <p className="code-error" role="alert">
            {errMsg}
          </p>
        )}
        <p className="privacy-note">We only use your number to confirm it’s you.</p>
        <button
          className="arrival-button"
          disabled={submitting || code.some((digit) => !digit)}
          onClick={() => void submit()}
        >
          {submitting ? "Verifying…" : "Verify code"}
        </button>
        <Help />
      </main>
    </div>
  );
}

function App() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const assetId = params.get("a");
  const presetToken = params.get("t");

  const [frame, setFrame] = useState<FrameState>(assetId ? "opening" : presetToken ? "verify" : "no-handover");
  const [token, setToken] = useState(presetToken || "");
  const [kind, setKind] = useState<string>("ISSUE");
  const [loadError, setLoadError] = useState("");

  const checkStatus = useCallback(async () => {
    if (!assetId) {
      setFrame(presetToken ? "verify" : "no-handover");
      return;
    }
    setFrame("opening");
    setLoadError("");
    try {
      const res = await apiFetch<{ status: string; kind?: string }>(
        `/public/handovers/status?a=${encodeURIComponent(assetId)}`,
        { public: true },
      );
      if (res.kind) setKind(res.kind);
      if (res.status === "used") setFrame("used");
      else if (res.status === "expired") setFrame("expired");
      else if (res.status === "locked") setFrame("locked");
      else if (res.status === "no-handover") setFrame("no-handover");
      else setFrame("verify");
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not check handover status.");
      setFrame("error");
    }
  }, [assetId, presetToken]);

  useEffect(() => {
    void checkStatus();
  }, [checkStatus]);

  if (frame === "opening") return <Opening />;
  if (frame === "error") {
    return (
      <MessageScreen
        eyebrow="Connection issue"
        title={loadError || "Could not check handover."}
        action="Retry"
        onAction={() => void checkStatus()}
      />
    );
  }
  if (frame === "no-handover") {
    return (
      <MessageScreen
        eyebrow="Handover not open"
        title="The desk hasn’t opened a handover for this item. Ask the SIM desk to open one."
        action="Try again"
        onAction={() => void checkStatus()}
      />
    );
  }
  if (frame === "expired") {
    return (
      <MessageScreen
        eyebrow="Code expired"
        title="This handover expired. Ask the desk for a new code."
        action="Try again"
        onAction={() => void checkStatus()}
      />
    );
  }
  if (frame === "used") {
    return <MessageScreen eyebrow="Already complete" title="This item was already received." />;
  }
  if (frame === "locked") {
    return (
      <MessageScreen
        eyebrow="Verification locked"
        title="Too many tries, or the handover closed. Ask the desk for a new handover."
      />
    );
  }
  if (frame === "verified") {
    return (
      <Verified
        onComplete={() => {
          const target =
            kind === "RETURN"
              ? `/employee-return-transfer/index.html?mode=return&t=${encodeURIComponent(token)}`
              : `/employee-receive/index.html?t=${encodeURIComponent(token)}`;
          window.location.assign(appPath(target));
        }}
      />
    );
  }
  return (
    <Verify
      assetId={assetId}
      presetToken={presetToken}
      onVerified={(t) => {
        setToken(t);
        setFrame("verified");
      }}
      onLocked={() => setFrame("locked")}
      onExpired={() => setFrame("expired")}
    />
  );
}

export default App;
