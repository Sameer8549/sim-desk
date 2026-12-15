import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import { ApiError, apiFetch } from "../../lib/api";
import { appPath, normalizeBackendHandover, rupees, type Handover } from "../../lib/store";

type Department = "PU" | "Degree" | "B.Tech" | "MBA" | "BBA" | "Others";
type SubmitState = "form" | "saving" | "offline" | "error";

const departments: Department[] = ["PU", "Degree", "B.Tech", "MBA", "BBA", "Others"];

function readQuery(name: string) {
  return new URLSearchParams(window.location.search).get(name);
}

function Header() {
  return (
    <header className="receive-header">
      <img src={logo} alt="HKBK Group of Institutions" />
      <div>
        <span>SIM Desk</span>
        <strong>E2</strong>
      </div>
    </header>
  );
}

function Help() {
  return <a className="receive-help" href="tel:+918041234567">Need help? Contact the SIM desk</a>;
}

function StepLine({ step }: { step: number }) {
  return (
    <>
      <div className="receive-step">
        <span>Step {step} of 4</span>
        <span className="receive-mono">E2</span>
      </div>
      <div className="step-track" aria-hidden="true">
        {[1, 2, 3, 4].map((number) => (
          <i className={number <= step ? "filled" : ""} key={number} />
        ))}
      </div>
    </>
  );
}

function Button({
  children,
  variant = "primary",
  disabled,
  onClick,
}: {
  children: ReactNode;
  variant?: "primary" | "secondary";
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button className={`receive-button ${variant}`} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

function ItemCard({
  handover,
  defaultDueDate,
  compact = false,
}: {
  handover: Handover;
  defaultDueDate?: string;
  compact?: boolean;
}) {
  const asset = handover.asset;
  const from = readQuery("from");
  const due = defaultDueDate ? new Date(defaultDueDate) : new Date(Date.now() + 30 * 86400000);
  const dueText = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric" }).format(due);
  const sim = !asset || asset.type === "SIM";
  return (
    <div className={`receive-item ${compact ? "compact" : ""}`}>
      <div className="item-heading">
        <span>You are receiving</span>
        <strong className="receive-mono">{asset?.id ?? handover.assetId}</strong>
      </div>
      <div className="item-name">
        {asset
          ? sim
            ? `SIM ${asset.number ?? handover.assetId}`
            : asset.device || "Mobile device"
          : handover.assetId}
      </div>
      <dl>
        {from && (
          <div>
            <dt>From</dt>
            <dd>{from}</dd>
          </div>
        )}
        {sim ? (
          <>
            <div>
              <dt>Operator</dt>
              <dd>{asset?.operator ?? "—"}</dd>
            </div>
            <div>
              <dt>Plan</dt>
              <dd>{asset?.plan ? `${asset.plan}, ${rupees(asset.charge)}` : rupees(asset?.charge)}</dd>
            </div>
          </>
        ) : (
          <div>
            <dt>IMEI</dt>
            <dd className="receive-mono">{asset?.imei ?? "—"}</dd>
          </div>
        )}
        <div>
          <dt>Due back</dt>
          <dd>{dueText}</dd>
        </div>
      </dl>
    </div>
  );
}

function Field({
  label,
  value,
  error,
  optional,
  inputMode,
  onChange,
}: {
  label: string;
  value: string;
  error?: string;
  optional?: boolean;
  inputMode?: "text" | "tel" | "numeric";
  onChange: (value: string) => void;
}) {
  const id = label.toLowerCase().replaceAll(" ", "-");
  return (
    <label className={`receive-field ${error ? "has-error" : ""}`} htmlFor={id}>
      <span>
        {label}
        {optional && <small>Optional</small>}
      </span>
      <input
        id={id}
        value={value}
        inputMode={inputMode}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && <em id={`${id}-error`}>{error}</em>}
    </label>
  );
}

function StatusPage({
  eyebrow,
  title,
  body,
  action,
  onAction,
}: {
  eyebrow: string;
  title: string;
  body: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="receive-page">
      <Header />
      <main className="status-main">
        <StepLine step={4} />
        <div className="status-copy">
          <span>{eyebrow}</span>
          <h1>{title}</h1>
          <p>{body}</p>
        </div>
        {action && <Button onClick={onAction}>{action}</Button>}
        <Help />
      </main>
    </div>
  );
}

function App() {
  const token = useMemo(() => readQuery("t") || "", []);
  const flowParam = useMemo(() => (readQuery("flow") === "transfer" ? "transfer" : "receive"), []);

  const [handover, setHandover] = useState<Handover | null>(null);
  const [defaultDueDate, setDefaultDueDate] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [step, setStep] = useState(1);
  const [departmentOpen, setDepartmentOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [submitted, setSubmitted] = useState<SubmitState>("form");
  const [submitError, setSubmitError] = useState("");
  const [attempted, setAttempted] = useState(false);

  const today = useMemo(
    () => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric" }).format(new Date()),
    [],
  );
  const [values, setValues] = useState({
    name: "",
    employeeId: "",
    department: "" as Department | "",
    designation: "",
    mobile: "",
  });

  const loadHandover = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const endpoint = token
        ? `/public/handovers/${encodeURIComponent(token)}`
        : "/public/handovers/session";
      const res = await apiFetch<{ defaultDueDate?: string } & Record<string, unknown>>(endpoint, {
        public: true,
      });
      setHandover(normalizeBackendHandover(res));
      setDefaultDueDate(res.defaultDueDate);
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.status === 401 || apiErr.status === 410 || apiErr.status === 423 || apiErr.status === 404) {
        setHandover(null);
        setLoadError(apiErr.message);
      } else {
        setLoadError(err instanceof Error ? err.message : "Could not load handover.");
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadHandover();
  }, [loadHandover]);

  const errors = useMemo(() => {
    const result: Record<string, string> = {};
    if (!values.name.trim()) result.name = "Enter your full name.";
    if (!values.employeeId.trim()) result.employeeId = "Enter your employee ID.";
    else if (!/^[A-Za-z0-9-]{3,24}$/.test(values.employeeId.trim())) result.employeeId = "Use letters, numbers and dashes only.";
    if (!values.department) result.department = "Choose your department.";
    if (!/^\d{10}$/.test(values.mobile)) result.mobile = "Enter a 10-digit mobile number.";
    return result;
  }, [values]);

  function update(name: keyof typeof values, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
  }

  function continueFromDetails() {
    setAttempted(true);
    if (Object.keys(errors).length) return;
    setStep(4);
  }

  async function submit() {
    if (!handover) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setSubmitted("offline");
      return;
    }
    setSubmitted("saving");
    setSubmitError("");
    try {
      const submitEndpoint = token
        ? `/public/handovers/${encodeURIComponent(token)}/submit`
        : "/public/handovers/session/submit";
      await apiFetch(submitEndpoint, {
        method: "POST",
        public: true,
        body: JSON.stringify({
          name: values.name.trim(),
          employeeId: values.employeeId.trim(),
          department: values.department,
          designation: values.designation.trim() || undefined,
          mobile: values.mobile,
        }),
      });
      const q = [token ? `t=${encodeURIComponent(token)}` : "", `flow=${flowParam}`, "state=waiting"]
        .filter(Boolean)
        .join("&");
      window.location.assign(appPath(`/employee-after-submit/index.html?${q}`));
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "The desk didn’t receive your form.");
      setSubmitted("error");
    }
  }

  if (loading) {
    return <StatusPage eyebrow="Loading" title="Fetching item details…" body="Just a moment." />;
  }
  if (!handover) {
    return (
      <StatusPage
        eyebrow="Handover closed"
        title={loadError || "This handover is no longer open."}
        body="Ask the SIM desk to open a new handover."
        action="Retry"
        onAction={() => void loadHandover()}
      />
    );
  }
  if (handover.state !== "waiting" && handover.state !== "scanned" && handover.state !== "filled") {
    return (
      <StatusPage
        eyebrow="Handover closed"
        title="This handover is no longer open."
        body="Ask the SIM desk to open a new one."
      />
    );
  }
  if (submitted === "saving") {
    return <StatusPage eyebrow="Saving" title="Sending your receipt…" body="Keep this page open for a moment." />;
  }
  if (submitted === "offline") {
    return (
      <StatusPage
        eyebrow="You’re offline"
        title="We couldn’t reach the SIM desk"
        body="Reconnect to Wi‑Fi or campus network and retry."
        action="Retry"
        onAction={() => void submit()}
      />
    );
  }
  if (submitted === "error") {
    return (
      <StatusPage
        eyebrow="Couldn’t submit"
        title={submitError || "The desk didn’t receive your form."}
        body="Your answers are still here. Please try again."
        action="Retry"
        onAction={() => void submit()}
      />
    );
  }

  return (
    <div className="receive-page">
      <Header />
      <main>
        <StepLine step={step} />

        {step === 1 && (
          <section className="receive-screen">
            <div className="screen-heading">
              <span>The item</span>
              <h1>Check what you’re receiving</h1>
            </div>
            <ItemCard handover={handover} defaultDueDate={defaultDueDate} />
            <div className="screen-actions">
              <Button onClick={() => setStep(2)}>Continue</Button>
            </div>
          </section>
        )}

        {step === 2 && (
          <section className="receive-screen">
            <div className="screen-heading">
              <span>Your details</span>
              <h1>Tell us who you are</h1>
            </div>
            <div className="field-list">
              <Field
                label="Full name"
                value={values.name}
                error={attempted ? errors.name : undefined}
                onChange={(value) => update("name", value)}
              />
              <Field
                label="Employee ID"
                value={values.employeeId}
                error={attempted ? errors.employeeId : undefined}
                onChange={(value) => update("employeeId", value)}
              />
              <div className={`select-field ${attempted && errors.department ? "has-error" : ""}`}>
                <span>Department</span>
                <button onClick={() => setDepartmentOpen(true)}>
                  {values.department || "Choose department"}
                  <b aria-hidden="true">›</b>
                </button>
                {attempted && errors.department && <em>{errors.department}</em>}
              </div>
              <Field
                label="Designation"
                optional
                value={values.designation}
                onChange={(value) => update("designation", value)}
              />
              <Field
                label="Your mobile number"
                value={values.mobile}
                inputMode="numeric"
                error={attempted ? errors.mobile : undefined}
                onChange={(value) => update("mobile", value.replace(/\D/g, "").slice(0, 10))}
              />
              <div className="read-only-field">
                <span>Today’s date</span>
                <strong>{today}</strong>
              </div>
            </div>
            <div className="screen-actions">
              <Button onClick={continueFromDetails}>Continue</Button>
            </div>
          </section>
        )}

        {step === 4 && (
          <section className="receive-screen">
            <div className="screen-heading">
              <span>Review</span>
              <h1>Check before you submit</h1>
            </div>
            <div className="review-block">
              <div className="review-heading">
                <h2>The item</h2>
                <button onClick={() => setStep(1)}>Edit</button>
              </div>
              <ItemCard handover={handover} defaultDueDate={defaultDueDate} compact />
            </div>
            <div className="review-block">
              <div className="review-heading">
                <h2>Your details</h2>
                <button onClick={() => setStep(2)}>Edit</button>
              </div>
              <dl className="review-list">
                <div>
                  <dt>Name</dt>
                  <dd>{values.name}</dd>
                </div>
                <div>
                  <dt>Employee ID</dt>
                  <dd className="receive-mono">{values.employeeId}</dd>
                </div>
                <div>
                  <dt>Department</dt>
                  <dd>{values.department}</dd>
                </div>
              </dl>
            </div>
            <label className={`consent-row ${consent ? "selected" : ""}`}>
              <input
                type="checkbox"
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
              />
              <i>{consent ? "✓" : ""}</i>
              <span>I received this item and I’m responsible for it</span>
            </label>
            <div className="screen-actions">
              <Button disabled={!consent} onClick={() => void submit()}>
                Submit
              </Button>
            </div>
          </section>
        )}

        <Help />
      </main>

      {departmentOpen && (
        <div className="department-screen" role="dialog" aria-modal="true" aria-label="Choose your department">
          <header>
            <div>
              <span>Step 2 of 4</span>
              <h2>Choose department</h2>
            </div>
            <button onClick={() => setDepartmentOpen(false)} aria-label="Close department list">
              ×
            </button>
          </header>
          <div>
            {departments.map((department) => (
              <button
                className={values.department === department ? "selected" : ""}
                onClick={() => {
                  update("department", department);
                  setDepartmentOpen(false);
                }}
                key={department}
              >
                {department}
                {values.department === department && <b>✓</b>}
              </button>
            ))}
          </div>
          <Help />
        </div>
      )}
    </div>
  );
}

export default App;
