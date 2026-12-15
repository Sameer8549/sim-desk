import { createContext, useCallback, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import logo from "../assets/hkbk-logo.png";
import {
  confirmPasswordReset,
  getMe,
  loginOperator,
  logoutOperator,
  onUnauthorized,
  type HandoverSsePayload,
  type OperatorUser,
  useEventStream,
} from "../lib/api";
import { emitHandoverEvent } from "../lib/store";
import "./shared-ui.css";

interface OperatorSessionContextValue {
  operator: OperatorUser;
  initials: string;
  sseConnected: boolean;
  lastEvent: HandoverSsePayload | null;
  signOut: () => Promise<void>;
}

const OperatorSessionContext = createContext<OperatorSessionContextValue | null>(null);

export function useOperatorSession(): OperatorSessionContextValue {
  const ctx = useContext(OperatorSessionContext);
  if (!ctx) {
    throw new Error("useOperatorSession must be used inside OperatorAuthGate");
  }
  return ctx;
}

export function operatorInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "OP";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function OperatorBadge() {
  const { operator, initials, signOut } = useOperatorSession();
  return (
    <div className="operator">
      <span>{initials}</span>
      <div>
        <strong>{operator.name}</strong>
        <small>IT Operations</small>
      </div>
      <button type="button" className="sd-signout-btn" onClick={() => void signOut()}>
        Sign out
      </button>
    </div>
  );
}

export function FetchErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="sd-fetch-banner" role="alert">
      <span>{message}</span>
      <button type="button" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

export function OperatorLoginCard({
  onAuthenticated,
}: {
  onAuthenticated: (operator: OperatorUser) => void;
}) {
  const resetToken =
    typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("reset") || "" : "";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [resetSuccess, setResetSuccess] = useState("");

  async function handleLogin(event: FormEvent) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const session = await loginOperator(email.trim(), password);
      onAuthenticated(session.operator);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePasswordReset(event: FormEvent) {
    event.preventDefault();
    setError("");
    setResetSuccess("");
    setSubmitting(true);
    try {
      await confirmPasswordReset(resetToken, newPassword);
      setResetSuccess("Password updated. You can now sign in with your email and new password.");
      setNewPassword("");
      const url = new URL(window.location.href);
      url.searchParams.delete("reset");
      window.history.replaceState({}, "", url.pathname + url.search);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password reset failed.");
    } finally {
      setSubmitting(false);
    }
  }

  if (resetToken) {
    return (
      <main className="sd-auth-page">
        <section className="sd-auth-card" aria-labelledby="reset-heading">
          <div className="sd-auth-brand">
            <img src={logo} alt="HKBK Group of Institutions" />
            <span>SIM Desk</span>
          </div>
          <h1 id="reset-heading">Set new password</h1>
          <p className="sd-auth-subtitle">Enter a new operator password for SIM Desk.</p>
          <form className="sd-auth-form" onSubmit={handlePasswordReset}>
            {error && <div className="sd-auth-error" role="alert">{error}</div>}
            <label>
              New password
              <input
                type="password"
                name="newPassword"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={8}
                required
                autoComplete="new-password"
              />
            </label>
            <button type="submit" className="sd-auth-submit" disabled={submitting}>
              {submitting ? "Updating…" : "Update password"}
            </button>
          </form>
        </section>
      </main>
    );
  }

  return (
    <main className="sd-auth-page">
      <section className="sd-auth-card" aria-labelledby="login-heading">
        <div className="sd-auth-brand">
          <img src={logo} alt="HKBK Group of Institutions" />
          <span>SIM Desk</span>
        </div>
        <h1 id="login-heading">Operator sign-in</h1>
        <p className="sd-auth-subtitle">
          HKBK SIM &amp; Mobile Inventory. Sign in to manage issues, returns, bills, and reports.
        </p>
        <form className="sd-auth-form" onSubmit={handleLogin}>
          {resetSuccess && <div className="sd-fetch-banner">{resetSuccess}</div>}
          {error && <div className="sd-auth-error" role="alert">{error}</div>}
          <label>
            Email
            <input
              type="email"
              name="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="operator@hkbk.edu.in"
              required
              autoComplete="email"
            />
          </label>
          <label>
            Password
            <input
              type="password"
              name="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              required
              autoComplete="current-password"
            />
          </label>
          <button type="submit" className="sd-auth-submit" disabled={submitting}>
            {submitting ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <p className="sd-auth-note">
          Employees do not sign in. They open their handover link directly with the 6-digit code.
        </p>
      </section>
    </main>
  );
}

export default function OperatorAuthGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<"checking" | "authenticated" | "unauthenticated" | "error">("checking");
  const [operator, setOperator] = useState<OperatorUser | null>(null);
  const [checkError, setCheckError] = useState("");
  const [lastEvent, setLastEvent] = useState<HandoverSsePayload | null>(null);

  const checkSession = useCallback(async () => {
    setStatus("checking");
    setCheckError("");
    try {
      const session = await getMe();
      setOperator(session.operator);
      setStatus("authenticated");
    } catch (err) {
      const apiErr = err as { status?: number; message?: string };
      if (apiErr.status === 401 || apiErr.status === 403) {
        setOperator(null);
        setStatus("unauthenticated");
      } else {
        setCheckError(apiErr.message || "Could not reach SIM Desk API.");
        setStatus("error");
      }
    }
  }, []);

  useEffect(() => {
    void checkSession();
    return onUnauthorized(() => {
      setOperator(null);
      setStatus("unauthenticated");
    });
  }, [checkSession]);

  const { connected: sseConnected } = useEventStream(
    "/events",
    useCallback((payload) => {
      setLastEvent(payload);
      emitHandoverEvent(payload);
    }, []),
    { enabled: status === "authenticated", withCredentials: true },
  );

  const signOut = useCallback(async () => {
    await logoutOperator();
    setOperator(null);
    setStatus("unauthenticated");
  }, []);

  if (status === "checking") {
    return (
      <main className="sd-auth-page">
        <section className="sd-auth-card">
          <div className="sd-auth-brand">
            <img src={logo} alt="HKBK Group of Institutions" />
            <span>SIM Desk</span>
          </div>
          <p className="sd-auth-subtitle">Checking operator session…</p>
        </section>
      </main>
    );
  }

  if (status === "error") {
    return (
      <main className="sd-auth-page">
        <section className="sd-auth-card">
          <div className="sd-auth-brand">
            <img src={logo} alt="HKBK Group of Institutions" />
            <span>SIM Desk</span>
          </div>
          <h1>Connection issue</h1>
          <p className="sd-auth-subtitle">{checkError}</p>
          <button type="button" className="sd-auth-submit" onClick={() => void checkSession()}>
            Retry
          </button>
        </section>
      </main>
    );
  }

  if (status === "unauthenticated" || !operator) {
    return (
      <OperatorLoginCard
        onAuthenticated={(op) => {
          setOperator(op);
          setStatus("authenticated");
        }}
      />
    );
  }

  return (
    <OperatorSessionContext.Provider
      value={{
        operator,
        initials: operatorInitials(operator.name),
        sseConnected,
        lastEvent,
        signOut,
      }}
    >
      {children}
    </OperatorSessionContext.Provider>
  );
}
