import { useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import { useDB, handoverByToken, isOpen, submitEmployee, appPath, rupees, type Asset } from "../../lib/store";

type Department = "PU" | "Degree" | "B.Tech" | "MBA" | "BBA" | "Others";
type SubmitState = "form" | "saving" | "offline" | "error" | "success";

const departments: Department[] = ["PU", "Degree", "B.Tech", "MBA", "BBA", "Others"];

function readQuery(name: string) {
  return new URLSearchParams(window.location.search).get(name);
}

function displayDate(value: string) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${value}T00:00:00`));
}

function Header() {
  return (
    <header className="receive-header">
      <img src={logo} alt="HKBK Group of Institutions" />
      <div><span>SIM Desk</span><strong>E2</strong></div>
    </header>
  );
}

function Help() {
  return <a className="receive-help" href="tel:+918041234567">Need help? Contact the SIM desk</a>;
}

function StepLine({ step }: { step: number }) {
  return (
    <>
      <div className="receive-step"><span>Step {step} of 4</span><span className="receive-mono">E2</span></div>
      <div className="step-track" aria-hidden="true">{[1, 2, 3, 4].map((number) => <i className={number <= step ? "filled" : ""} key={number} />)}</div>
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
  return <button className={`receive-button ${variant}`} disabled={disabled} onClick={onClick}>{children}</button>;
}

function useHandover() {
  const db = useDB();
  const token = readQuery("t");
  const handover = token ? handoverByToken(token, db) : undefined;
  const asset: Asset | undefined = handover ? db.assets.find((x) => x.id === handover.assetId) : undefined;
  return { token, handover, asset };
}

function ItemCard({ compact = false }: { compact?: boolean }) {
  const { asset } = useHandover();
  const from = readQuery("from");
  const due = new Date(Date.now() + 30 * 86400000);
  const dueText = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric" }).format(due);
  const sim = !asset || asset.type === "SIM";
  return (
    <div className={`receive-item ${compact ? "compact" : ""}`}>
      <div className="item-heading">
        <span>You are receiving</span>
        <strong className="receive-mono">{asset?.id ?? "SIM-0043"}</strong>
      </div>
      <div className="item-name">{asset ? (sim ? `SIM ${asset.number?.slice(0, 5)} ••• ${asset.number?.slice(7)}` : asset.device) : "SIM 98450 ••• 203"}</div>
      <dl>
        {from && <div><dt>From</dt><dd>{from}</dd></div>}
        {sim ? <>
          <div><dt>Operator</dt><dd>{asset?.operator ?? "Airtel"}</dd></div>
          <div><dt>Plan</dt><dd>{asset?.plan ? `${asset.plan}, ${rupees(asset.charge)}` : "₹499"}</dd></div>
        </> : <div><dt>IMEI</dt><dd>Ending {asset?.imei?.slice(-3)}</dd></div>}
        <div><dt>Due back</dt><dd>{dueText}</dd></div>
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
  inputMode?: "text" | "tel";
  onChange: (value: string) => void;
}) {
  const id = label.toLowerCase().replaceAll(" ", "-");
  return (
    <label className={`receive-field ${error ? "has-error" : ""}`} htmlFor={id}>
      <span>{label}{optional && <small>Optional</small>}</span>
      <input id={id} value={value} inputMode={inputMode} onChange={(event) => onChange(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} />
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
  const { token, handover } = useHandover();
  const existingByDefault = false;
  const initialState = readQuery("state");
  const normalItem = true;
  const [step, setStep] = useState(1);
  const [knownEmployee, setKnownEmployee] = useState(existingByDefault);
  const [detailsConfirmed, setDetailsConfirmed] = useState(false);
  const [departmentOpen, setDepartmentOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [submitted, setSubmitted] = useState<SubmitState>(
    initialState === "saving" || initialState === "offline" || initialState === "error"
      ? initialState
      : "form",
  );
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
    campaign: "Admissions 2026",
    endsOn: "2026-06-30",
  });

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
    if (knownEmployee && !detailsConfirmed) return;
    if (!knownEmployee) {
      setAttempted(true);
      if (Object.keys(errors).length) return;
    }
    setStep(normalItem ? 4 : 3);
  }

  function submit() {
    setSubmitted("saving");
    window.setTimeout(() => {
      if (!navigator.onLine) { setSubmitted("offline"); return; }
      if (token) {
        const ok = submitEmployee(token, { name: values.name.trim(), employeeId: values.employeeId.trim(), department: values.department, designation: values.designation.trim() || undefined, mobile: values.mobile });
        if (!ok) { setSubmitted("error"); return; }
        window.location.assign(appPath(`/employee-after-submit/index.html?t=${token}&state=waiting`));
        return;
      }
      const flow = readQuery("flow") === "transfer" || readQuery("from") ? "transfer" : "receive";
      window.location.assign(appPath(`/employee-after-submit/index.html?flow=${flow}&state=waiting&auto=approve`));
    }, 500);
  }

  if (token && (!handover || !isOpen(handover))) {
    return <StatusPage eyebrow="Handover closed" title="This handover is no longer open." body="Ask the SIM desk to open a new one." />;
  }
  if (submitted === "saving") {
    return <StatusPage eyebrow="Saving" title="Sending your receipt…" body="Keep this page open for a moment." />;
  }
  if (submitted === "offline") {
    return <StatusPage eyebrow="You’re offline" title="We’ll send it when you’re back online" body="Your receipt is saved safely on this device." />;
  }
  if (submitted === "error") {
    return <StatusPage eyebrow="Couldn’t submit" title="The desk didn’t receive your form." body="Your answers are still here. Please try again." action="Retry" onAction={submit} />;
  }
  return (
    <div className="receive-page">
      <Header />
      <main>
        <StepLine step={step} />

        {step === 1 && <section className="receive-screen">
          <div className="screen-heading"><span>The item</span><h1>Check what you’re receiving</h1></div>
          <ItemCard />
          <div className="screen-actions"><Button onClick={() => setStep(2)}>Continue</Button></div>
        </section>}

        {step === 2 && <section className="receive-screen">
          <div className="screen-heading"><span>Your details</span><h1>{knownEmployee ? "Is this you?" : "Tell us who you are"}</h1></div>
          {knownEmployee ? <>
            <div className="employee-card">
              <dl>
                <div><dt>Name</dt><dd>Rohit Gopalkrishna</dd></div>
                <div><dt>Employee ID</dt><dd className="receive-mono">HKBK-2841</dd></div>
                <div><dt>Department</dt><dd>B.Tech</dd></div>
              </dl>
            </div>
            <div className="screen-actions two-actions">
              <Button onClick={() => { setDetailsConfirmed(true); setStep(normalItem ? 4 : 3); }}>Yes, that’s me</Button>
              <Button variant="secondary" onClick={() => { setKnownEmployee(false); setDetailsConfirmed(false); }}>No, change</Button>
            </div>
          </> : <>
            <div className="field-list">
              <Field label="Full name" value={values.name} error={attempted ? errors.name : undefined} onChange={(value) => update("name", value)} />
              <Field label="Employee ID" value={values.employeeId} error={attempted ? errors.employeeId : undefined} onChange={(value) => update("employeeId", value)} />
              <div className={`select-field ${attempted && errors.department ? "has-error" : ""}`}>
                <span>Department</span>
                <button onClick={() => setDepartmentOpen(true)}>{values.department || "Choose department"}<b aria-hidden="true">›</b></button>
                {attempted && errors.department && <em>{errors.department}</em>}
              </div>
              <Field label="Designation" optional value={values.designation} onChange={(value) => update("designation", value)} />
              <Field label="Your mobile number" value={values.mobile} inputMode="tel" error={attempted ? errors.mobile : undefined} onChange={(value) => update("mobile", value.replace(/\D/g, "").slice(0, 10))} />
              <div className="read-only-field"><span>Today’s date</span><strong>{today}</strong></div>
            </div>
            <div className="screen-actions"><Button onClick={continueFromDetails}>Continue</Button></div>
          </>}
        </section>}

        {step === 3 && <section className="receive-screen">
          <div className="screen-heading"><span>Purpose</span><h1>What is this SIM for?</h1><p>This is required for campaign and temporary SIMs.</p></div>
          <div className="field-list">
            <label className="receive-field">
              <span>Campaign name</span>
              <select value={values.campaign} onChange={(event) => update("campaign", event.target.value)}>
                <option>Admissions 2026</option>
                <option>Placement drive</option>
                <option>Alumni outreach</option>
                <option>Campus event</option>
              </select>
            </label>
            <label className="receive-field">
              <span>Ends on</span>
              <input type="date" value={values.endsOn} onChange={(event) => update("endsOn", event.target.value)} />
            </label>
          </div>
          <div className="screen-actions"><Button onClick={() => setStep(4)}>Continue</Button></div>
        </section>}

        {step === 4 && <section className="receive-screen">
          <div className="screen-heading"><span>Review</span><h1>Check before you submit</h1></div>
          <div className="review-block">
            <div className="review-heading"><h2>The item</h2><button onClick={() => setStep(1)}>Edit</button></div>
            <ItemCard compact />
          </div>
          <div className="review-block">
            <div className="review-heading"><h2>Your details</h2><button onClick={() => setStep(2)}>Edit</button></div>
            <dl className="review-list">
              <div><dt>Name</dt><dd>{knownEmployee ? "Rohit Gopalkrishna" : values.name}</dd></div>
              <div><dt>Employee ID</dt><dd className="receive-mono">{knownEmployee ? "HKBK-2841" : values.employeeId}</dd></div>
              <div><dt>Department</dt><dd>{knownEmployee ? "B.Tech" : values.department}</dd></div>
              {!normalItem && <div><dt>Purpose</dt><dd>{values.campaign}, until {displayDate(values.endsOn)}</dd></div>}
            </dl>
          </div>
          <label className={`consent-row ${consent ? "selected" : ""}`}>
            <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
            <i>{consent ? "✓" : ""}</i>
            <span>I received this item and I’m responsible for it</span>
          </label>
          <div className="screen-actions"><Button disabled={!consent} onClick={submit}>Submit</Button></div>
        </section>}

        <Help />
      </main>

      {departmentOpen && <div className="department-screen" role="dialog" aria-modal="true" aria-label="Choose your department">
        <header><div><span>Step 2 of 4</span><h2>Choose department</h2></div><button onClick={() => setDepartmentOpen(false)} aria-label="Close department list">×</button></header>
        <div>{departments.map((department) => <button className={values.department === department ? "selected" : ""} onClick={() => { update("department", department); setDepartmentOpen(false); }} key={department}>{department}{values.department === department && <b>✓</b>}</button>)}</div>
        <Help />
      </div>}
    </div>
  );
}

export default App;
