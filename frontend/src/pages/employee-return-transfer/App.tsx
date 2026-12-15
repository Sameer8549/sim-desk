import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import { ApiError, apiFetch, apiUrl, useEventStream } from "../../lib/api";
import { appPath } from "../../lib/store";

type Condition = "Good" | "Damaged";

type ReturnItem = {
  id: string;
  name: string;
  detail: string;
  condition?: Condition;
  damageNote?: string;
};

function Header({ label }: { label: string }) {
  return (
    <header className="rt-header">
      <img src={logo} alt="HKBK Group of Institutions" />
      <div>
        <span>SIM Desk</span>
        <strong>{label}</strong>
      </div>
    </header>
  );
}

function Help() {
  return <a className="rt-help" href="tel:+918041234567">Need help? Contact the SIM desk</a>;
}

function Step({ current, total }: { current: number; total: number }) {
  return (
    <>
      <div className="rt-step">
        <span>
          Step {current} of {total}
        </span>
        <span className="rt-mono">E4</span>
      </div>
      <div className="rt-track">
        {Array.from({ length: total }, (_, index) => (
          <i className={index < current ? "filled" : ""} key={index} />
        ))}
      </div>
    </>
  );
}

function Button({
  children,
  disabled,
  secondary = false,
  onClick,
}: {
  children: ReactNode;
  disabled?: boolean;
  secondary?: boolean;
  onClick?: () => void;
}) {
  return (
    <button className={`rt-button ${secondary ? "secondary" : ""}`} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

function Tick() {
  return (
    <span className="rt-success-tick">
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <path d="m14 33 11 11 25-28" />
      </svg>
    </span>
  );
}

function Message({
  eyebrow,
  title,
  body,
  action,
  onAction,
}: {
  eyebrow: string;
  title: string;
  body?: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="rt-page">
      <Header label="E4" />
      <main className="rt-message">
        <div className="message-copy">
          <span>{eyebrow}</span>
          <h1>{title}</h1>
          {body && <p>{body}</p>}
        </div>
        {action && <Button onClick={onAction}>{action}</Button>}
        <Help />
      </main>
    </div>
  );
}

function CodeVerifyCard({
  heading,
  assetId,
  onVerify,
}: {
  heading: string;
  assetId?: string | null;
  onVerify: (code: string) => Promise<void>;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (code.length !== 6) return;
    setBusy(true);
    setError("");
    try {
      await onVerify(code);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Wrong code.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rt-page">
      <Header label="Verify" />
      <main>
        <section className="transfer-screen">
          <div className="screen-heading">
            <span>{assetId ? `Confirm code · ${assetId}` : "Confirm code"}</span>
            <h1>{heading}</h1>
          </div>
          <div className="transfer-card">
            <label style={{ display: "grid", gap: 8, fontWeight: 700 }}>
              6-digit desk code
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="123456"
                style={{
                  height: 54,
                  border: "2px solid #000",
                  padding: "0 14px",
                  fontSize: 24,
                  fontFamily: "DM Mono, monospace",
                  letterSpacing: 6,
                }}
              />
            </label>
            {error && <p style={{ color: "#b00020", fontWeight: 700, marginTop: 10 }}>{error}</p>}
          </div>
          <div className="bottom-action">
            <Button disabled={busy || code.length !== 6} onClick={() => void submit()}>
              {busy ? "Verifying…" : "Verify code"}
            </Button>
          </div>
        </section>
        <Help />
      </main>
    </div>
  );
}

function TransferStepFlow({
  mode,
  token,
}: {
  mode: "transfer-release" | "transfer-receive";
  token: string;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [handoverState, setHandoverState] = useState("WAITING");
  const [asset, setAsset] = useState<{
    id: string;
    type: "SIM" | "MOBILE";
    number: string | null;
    imei: string | null;
    operator: string | null;
    plan: string | null;
    device: string | null;
    holder?: { name: string } | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadHandover = useCallback(async (silent = false) => {
    setError("");
    if (!silent) setLoading(true);
    try {
      const endpoint = token
        ? `/public/handovers/${encodeURIComponent(token)}`
        : "/public/handovers/session";
      const res = await apiFetch<{ state: string; asset: typeof asset }>(endpoint, {
        public: true,
      });
      setHandoverState(res.state);
      setAsset(res.asset);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load transfer.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadHandover();
  }, [loadHandover]);

  async function verify(code: string) {
    try {
      await apiFetch("/public/handovers/verify", {
        method: "POST",
        public: true,
        body: JSON.stringify({ ...(token ? { token } : {}), code }),
      });
      await loadHandover();
    } catch (err) {
      const apiErr = err as ApiError;
      const payload = (apiErr.payload ?? {}) as { attemptsRemaining?: number; error?: string };
      if (apiErr.status === 400 && payload.error === "wrong") {
        throw new Error(`Wrong code. ${payload.attemptsRemaining ?? 0} tries left.`);
      }
      throw err;
    }
  }

  async function confirmRelease() {
    setBusy(true);
    try {
      const submitEndpoint = token
        ? `/public/handovers/${encodeURIComponent(token)}/submit`
        : "/public/handovers/session/submit";
      await apiFetch(submitEndpoint, {
        method: "POST",
        public: true,
        body: JSON.stringify({ confirmRelease: true }),
      });
      const q = [token ? `t=${encodeURIComponent(token)}` : "", "flow=transfer", "state=waiting"]
        .filter(Boolean)
        .join("&");
      window.location.assign(appPath(`/employee-after-submit/index.html?${q}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit release.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Message eyebrow="Loading" title="Checking transfer…" />;
  if (error) return <Message eyebrow="Transfer unavailable" title={error} action="Retry" onAction={() => void loadHandover()} />;
  if (handoverState === "EXPIRED") {
    return <Message eyebrow="Link expired" title="This handover expired." body="Ask the SIM desk for a new link." />;
  }
  if (handoverState === "LOCKED") {
    return <Message eyebrow="Locked" title="Too many wrong codes." body="Ask the SIM desk to open a new transfer." />;
  }
  if (handoverState === "WAITING") {
    return (
      <CodeVerifyCard
        heading={
          mode === "transfer-release"
            ? "Enter the 6-digit release code from the SIM desk"
            : "Enter the 6-digit receive code from the SIM desk"
        }
        onVerify={verify}
      />
    );
  }

  if (!asset) return <Message eyebrow="Not found" title="Asset details unavailable." />;

  if (mode === "transfer-release") {
    return (
      <div className="rt-page">
        <Header label="Transfer" />
        <main>
          <Step current={1} total={1} />
          <section className="transfer-screen">
            <div className="screen-heading">
              <span>Current holder</span>
              <h1>You are releasing {asset.type === "SIM" ? asset.number || asset.id : asset.device || asset.id}</h1>
            </div>
            <div className="transfer-card">
              <div>
                <span>{asset.type}</span>
                <strong className="rt-mono">{asset.id}</strong>
              </div>
              <dl>
                <div>
                  <dt>{asset.type === "SIM" ? "Number" : "IMEI"}</dt>
                  <dd className="rt-mono">{asset.type === "SIM" ? asset.number : asset.imei}</dd>
                </div>
                <div>
                  <dt>Current holder</dt>
                  <dd>{asset.holder?.name ?? "You"}</dd>
                </div>
              </dl>
            </div>
            <div className="bottom-action">
              <Button disabled={busy} onClick={() => void confirmRelease()}>
                {busy ? "Confirming…" : "Confirm release"}
              </Button>
            </div>
          </section>
          <Help />
        </main>
      </div>
    );
  }

  return (
    <div className="rt-page">
      <Header label="Transfer" />
      <main>
        <Step current={1} total={4} />
        <section className="transfer-screen">
          <div className="screen-heading">
            <span>The item</span>
            <h1>Check what you’re receiving</h1>
          </div>
          <div className="transfer-card">
            <div>
              <span>You are receiving</span>
              <strong className="rt-mono">{asset.id}</strong>
            </div>
            <h2>{asset.type === "SIM" ? `SIM ${asset.number || asset.id}` : asset.device || asset.id}</h2>
            <dl>
              <div>
                <dt>From</dt>
                <dd>{asset.holder?.name ?? "Previous holder"}</dd>
              </div>
              {asset.type === "SIM" && (
                <>
                  <div>
                    <dt>Operator</dt>
                    <dd>{asset.operator ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>Plan</dt>
                    <dd>{asset.plan ?? "—"}</dd>
                  </div>
                </>
              )}
            </dl>
          </div>
          <div className="bottom-action">
            <Button
              onClick={() => {
                const q = [
                  token ? `t=${encodeURIComponent(token)}` : "",
                  "flow=transfer",
                  asset.holder?.name ? `from=${encodeURIComponent(asset.holder.name)}` : "",
                ]
                  .filter(Boolean)
                  .join("&");
                window.location.assign(appPath(`/employee-receive/index.html?${q}`));
              }}
            >
              Continue
            </Button>
          </div>
        </section>
        <Help />
      </main>
    </div>
  );
}

function BatchReturnFlow({ token }: { token: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [batchState, setBatchState] = useState("WAITING");
  const [employeeName, setEmployeeName] = useState("");
  const [items, setItems] = useState<ReturnItem[]>([]);
  const [busy, setBusy] = useState(false);

  const loadBatch = useCallback(async (silent = false) => {
    setError("");
    if (!silent) setLoading(true);
    try {
      const endpoint = token
        ? `/public/returns/${encodeURIComponent(token)}`
        : "/public/returns/session";
      const res = await apiFetch<{
        state: string;
        employee: { name: string };
        items: Array<{
          assetId: string;
          condition: string | null;
          damageNote: string | null;
          asset: {
            id: string;
            type: "SIM" | "MOBILE";
            number: string | null;
            operator: string | null;
            device: string | null;
          };
        }>;
      }>(endpoint, { public: true });
      setBatchState(res.state);
      setEmployeeName(res.employee.name);
      setItems(
        res.items.map((it) => ({
          id: it.assetId,
          name:
            it.asset.type === "MOBILE"
              ? it.asset.device || it.assetId
              : `SIM ${it.asset.number || it.assetId}`,
          detail: it.asset.operator || it.asset.type,
          condition: it.condition === "DAMAGED" ? "Damaged" : "Good",
          damageNote: it.damageNote || undefined,
        })),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load return details.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadBatch();
  }, [loadBatch]);

  useEventStream(
    token
      ? `/public/handovers/${encodeURIComponent(token)}/events`
      : "/public/handovers/session/events",
    useCallback(
      (payload) => {
        if (payload.state) setBatchState(payload.state);
        void loadBatch(true);
      },
      [loadBatch],
    ),
    { withCredentials: !token, enabled: true },
  );

  async function verifyCode(code: string) {
    try {
      await apiFetch("/public/returns/verify", {
        method: "POST",
        public: true,
        body: JSON.stringify({ ...(token ? { token } : {}), code }),
      });
      await loadBatch();
    } catch (err) {
      const apiErr = err as ApiError;
      const payload = (apiErr.payload ?? {}) as { attemptsRemaining?: number; error?: string };
      if (apiErr.status === 400 && payload.error === "wrong") {
        throw new Error(`Wrong code. ${payload.attemptsRemaining ?? 0} tries left.`);
      }
      throw err;
    }
  }

  async function confirmReturn() {
    setBusy(true);
    try {
      const endpoint = token
        ? `/public/returns/${encodeURIComponent(token)}/confirm`
        : "/public/returns/session/confirm";
      await apiFetch(endpoint, {
        method: "POST",
        public: true,
        body: JSON.stringify({}),
      });
      setBatchState("FILLED");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not confirm return.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Message eyebrow="Loading" title="Checking return handover…" />;
  if (error) return <Message eyebrow="Return unavailable" title={error} action="Retry" onAction={() => void loadBatch()} />;
  if (batchState === "EXPIRED") {
    return <Message eyebrow="Link expired" title="This handover expired." body="Ask the SIM desk for a new QR code." />;
  }
  if (batchState === "LOCKED") {
    return <Message eyebrow="Locked" title="Too many wrong codes." body="Ask the SIM desk to open a new return." />;
  }
  if (batchState === "REJECTED") {
    return <Message eyebrow="Not approved" title="The desk rejected this return." body="Check with the SIM desk." />;
  }
  if (batchState === "WAITING") {
    return <CodeVerifyCard heading="Enter the 6-digit return code shown at the SIM desk" onVerify={verifyCode} />;
  }
  if (batchState === "FILLED") {
    return (
      <Message
        eyebrow="Return sent"
        title="Waiting for the desk"
        body="Keep this page open while the SIM desk approves your returned items."
      />
    );
  }
  if (batchState === "APPROVED") {
    return (
      <div className="rt-page">
        <Header label="Return" />
        <main className="returned-screen">
          <div className="returned-copy">
            <Tick />
            <span>Returned</span>
            <h1>
              Thanks{employeeName ? `, ${employeeName}` : ""}. Your {items.length}{" "}
              {items.length === 1 ? "item is" : "items are"} returned.
            </h1>
          </div>
          <Help />
        </main>
      </div>
    );
  }

  return (
    <div className="rt-page">
      <Header label="Return" />
      <main>
        <Step current={3} total={3} />
        <section className="return-screen">
          <div className="screen-heading">
            <span>Confirm</span>
            <h1>
              Return {items.length} {items.length === 1 ? "item" : "items"}?
            </h1>
          </div>
          <div className="confirm-list">
            {items.map((item) => (
              <div key={item.id}>
                <i>✓</i>
                <span>
                  <strong>
                    {item.name} ({item.id})
                  </strong>
                  <small>
                    {item.condition}
                    {item.damageNote ? ` · ${item.damageNote}` : ""}
                  </small>
                </span>
              </div>
            ))}
          </div>
          <div className="bottom-action">
            <Button disabled={busy} onClick={() => void confirmReturn()}>
              {busy ? "Confirming…" : "Confirm return"}
            </Button>
          </div>
        </section>
        <Help />
      </main>
    </div>
  );
}

function CapabilityReturnFlow({ capToken, requestedItem }: { capToken: string; requestedItem: string | null }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [employeeName, setEmployeeName] = useState("");
  const [items, setItems] = useState<ReturnItem[]>([]);
  const [step, setStep] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [conditions, setConditions] = useState<Record<string, Condition>>({});
  const [damageNotes, setDamageNotes] = useState<Record<string, string>>({});
  const [batchToken, setBatchToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadItems = useCallback(async () => {
    setError("");
    setLoading(true);
    try {
      const res = await apiFetch<{
        employee: { name: string };
        items: Array<{ id: string; type: "SIM" | "MOBILE"; number: string | null; operator: string | null; device: string | null }>;
      }>(`/public/employee-items/${encodeURIComponent(capToken)}`, { public: true });
      setEmployeeName(res.employee.name);
      const mapped = res.items.map((it) => ({
        id: it.id,
        name: it.type === "MOBILE" ? it.device || it.id : `SIM ${it.number || it.id}`,
        detail: it.operator || it.type,
      }));
      setItems(mapped);
      setSelected(
        new Set(
          requestedItem && mapped.some((m) => m.id === requestedItem)
            ? [requestedItem]
            : mapped.map((m) => m.id),
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your items.");
    } finally {
      setLoading(false);
    }
  }, [capToken, requestedItem]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  if (batchToken) {
    return <BatchReturnFlow token={batchToken} />;
  }
  if (loading) return <Message eyebrow="Loading" title="Fetching your issued items…" />;
  if (error) return <Message eyebrow="Link invalid" title={error} action="Retry" onAction={() => void loadItems()} />;
  if (items.length === 0) {
    return (
      <Message
        eyebrow="Nothing to return"
        title="You hold nothing."
        body="The SIM desk has no issued items under your verified link."
      />
    );
  }

  const selectedItems = items.filter((item) => selected.has(item.id));
  const conditionsComplete = selectedItems.every(
    (item) => conditions[item.id] && (conditions[item.id] !== "Damaged" || damageNotes[item.id]?.trim()),
  );

  function toggleItem(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function submitSelfServiceReturn() {
    setBusy(true);
    try {
      const res = await apiFetch<{ token: string }>(
        `/public/employee-items/${encodeURIComponent(capToken)}/return`,
        {
          method: "POST",
          public: true,
          body: JSON.stringify({
            items: selectedItems.map((item) => ({
              assetId: item.id,
              condition: conditions[item.id] === "Damaged" ? "DAMAGED" : "GOOD",
              damageNote: conditions[item.id] === "Damaged" ? damageNotes[item.id]?.trim() : undefined,
            })),
          }),
        },
      );
      setBatchToken(res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit return.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rt-page">
      <Header label="Return" />
      <main>
        <Step current={step} total={3} />
        {step === 1 && (
          <section className="return-screen">
            <div className="screen-heading">
              <span>{employeeName}</span>
              <h1>You are returning</h1>
              <p>Untick anything that isn’t with you yet.</p>
            </div>
            <div className="return-items">
              {items.map((item) => {
                const checked = selected.has(item.id);
                return (
                  <label className={checked ? "selected" : ""} key={item.id}>
                    <input type="checkbox" checked={checked} onChange={() => toggleItem(item.id)} />
                    <i>{checked ? "✓" : ""}</i>
                    <span>
                      <strong>{item.name}</strong>
                      <small>{item.detail}</small>
                    </span>
                  </label>
                );
              })}
            </div>
            <div className="bottom-action">
              <Button disabled={!selected.size} onClick={() => setStep(2)}>
                Continue with {selected.size} {selected.size === 1 ? "item" : "items"}
              </Button>
            </div>
          </section>
        )}

        {step === 2 && (
          <section className="return-screen">
            <div className="screen-heading">
              <span>Condition</span>
              <h1>How are the items?</h1>
            </div>
            <div className="condition-list">
              {selectedItems.map((item) => (
                <article key={item.id}>
                  <div>
                    <span>{item.name}</span>
                    <strong className="rt-mono">{item.id}</strong>
                  </div>
                  <div className="condition-options">
                    {(["Good", "Damaged"] as Condition[]).map((condition) => (
                      <button
                        className={conditions[item.id] === condition ? "selected" : ""}
                        onClick={() => setConditions((c) => ({ ...c, [item.id]: condition }))}
                        key={condition}
                      >
                        {condition}
                      </button>
                    ))}
                  </div>
                  {conditions[item.id] === "Damaged" && (
                    <label>
                      <span>What is damaged?</span>
                      <input
                        value={damageNotes[item.id] || ""}
                        onChange={(e) => setDamageNotes((c) => ({ ...c, [item.id]: e.target.value }))}
                        placeholder="One short line"
                      />
                    </label>
                  )}
                </article>
              ))}
            </div>
            <div className="bottom-action">
              <Button disabled={!conditionsComplete} onClick={() => setStep(3)}>
                Review return
              </Button>
            </div>
          </section>
        )}

        {step === 3 && (
          <section className="return-screen">
            <div className="screen-heading">
              <span>Confirm</span>
              <h1>
                Return {selectedItems.length} {selectedItems.length === 1 ? "item" : "items"}?
              </h1>
            </div>
            <div className="confirm-list">
              {selectedItems.map((item) => (
                <div key={item.id}>
                  <i>✓</i>
                  <span>
                    <strong>{item.name}</strong>
                    <small>
                      {conditions[item.id]}
                      {conditions[item.id] === "Damaged" ? ` · ${damageNotes[item.id]}` : ""}
                    </small>
                  </span>
                </div>
              ))}
            </div>
            <div className="bottom-action">
              <Button disabled={busy} onClick={() => void submitSelfServiceReturn()}>
                {busy ? "Sending…" : "Confirm return"}
              </Button>
              <Button secondary onClick={() => setStep(2)}>
                Back
              </Button>
            </div>
          </section>
        )}
        <Help />
      </main>
    </div>
  );
}

function AssetQrArrivalFlow({
  assetId,
  flow,
}: {
  assetId: string;
  flow: "return" | "transfer-release" | "transfer-receive";
}) {
  const [verified, setVerified] = useState<{
    token: string;
    useCookie: boolean;
    transferRole?: string;
    kind?: string;
  } | null>(null);
  const [terminalState, setTerminalState] = useState<"expired" | "locked" | null>(null);

  async function verifyByAsset(code: string) {
    try {
      const res = await apiFetch<{
        ok: boolean;
        token: string;
        kind?: string;
        transferRole?: string;
      }>("/public/handovers/verify", {
        method: "POST",
        public: true,
        body: JSON.stringify({ assetId, code }),
      });
      if (res.ok) {
        let useCookie = false;
        try {
          const probe = await fetch(
            apiUrl(res.kind === "RETURN" ? "/public/returns/session" : "/public/handovers/session"),
            { method: "GET", credentials: "include" },
          );
          useCookie = probe.ok;
        } catch {
          useCookie = false;
        }
        setVerified({
          token: res.token,
          useCookie,
          kind: res.kind,
          transferRole: res.transferRole,
        });
      }
    } catch (err) {
      const apiErr = err as ApiError;
      const payload = (apiErr.payload ?? {}) as { attemptsRemaining?: number; error?: string };
      if (apiErr.status === 423 || payload.error === "locked") {
        setTerminalState("locked");
        return;
      }
      if (apiErr.status === 410 || payload.error === "expired") {
        setTerminalState("expired");
        return;
      }
      if (apiErr.status === 400 && payload.error === "wrong") {
        throw new Error(`Wrong code. ${payload.attemptsRemaining ?? 0} tries left.`);
      }
      throw err;
    }
  }

  if (terminalState === "expired") {
    return (
      <Message
        eyebrow={`Code expired · ${assetId}`}
        title="This handover expired."
        body="Ask the SIM desk to open a new one."
      />
    );
  }
  if (terminalState === "locked") {
    return (
      <Message
        eyebrow={`Locked · ${assetId}`}
        title="Too many wrong codes."
        body="Ask the SIM desk to open a new handover."
      />
    );
  }

  if (!verified) {
    const heading =
      flow === "transfer-release"
        ? "Enter the 6-digit release code from the SIM desk"
        : flow === "transfer-receive"
          ? "Enter the 6-digit receive code from the SIM desk"
          : "Enter the 6-digit return code shown at the SIM desk";
    return <CodeVerifyCard heading={heading} assetId={assetId} onVerify={verifyByAsset} />;
  }

  const effectiveToken = verified.useCookie ? "" : verified.token;
  if (flow === "transfer-release" || flow === "transfer-receive" || verified.kind === "TRANSFER") {
    const mode =
      verified.transferRole === "receive" || flow === "transfer-receive"
        ? "transfer-receive"
        : "transfer-release";
    return <TransferStepFlow mode={mode} token={effectiveToken} />;
  }
  return <BatchReturnFlow token={effectiveToken} />;
}

function App() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const mode = params.get("mode");
  const flow = params.get("flow");
  const assetId = params.get("a");
  const t = params.get("t");
  const capToken = params.get("token");
  const requestedItem = params.get("item");

  if (mode === "return" && !t && !assetId) {
    return <BatchReturnFlow token="" />;
  }
  if (assetId && (flow === "return" || flow === "transfer-release" || flow === "transfer-receive")) {
    return <AssetQrArrivalFlow assetId={assetId} flow={flow} />;
  }
  if ((mode === "transfer-release" || mode === "transfer-receive") && t) {
    return <TransferStepFlow mode={mode} token={t} />;
  }
  if (t) {
    return <BatchReturnFlow token={t} />;
  }
  if (capToken) {
    return <CapabilityReturnFlow capToken={capToken} requestedItem={requestedItem} />;
  }

  return (
    <Message
      eyebrow="Link needed"
      title="Open this page from your SIM Desk WhatsApp link or desk QR code."
      body="No employee sign-in is needed when you open a valid handover or self-service link."
    />
  );
}

export default App;
