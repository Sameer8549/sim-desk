import { useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";

type IconName = "check" | "chevron" | "clock" | "close" | "phone";

function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    check: <path d="m5 12 4 4L19 6" />,
    chevron: <path d="m9 6 6 6-6 6" />,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    phone: <><path d="M6 3h4l2 5-3 2c1 3 2 4 5 5l2-3 5 2v4c0 2-2 3-4 3C9 20 4 15 3 7c0-2 1-4 3-4Z" /></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function Section({ number, title, note, children }: { number: string; title: string; note: string; children: ReactNode }) {
  return <section className="component-section"><div className="section-heading"><span>{number}</span><div><h2>{title}</h2><p>{note}</p></div></div>{children}</section>;
}

function ActionButton({ variant = "primary", children, onClick }: { variant?: "primary" | "secondary"; children: ReactNode; onClick?: () => void }) {
  return <button className={`action-button ${variant}`} onClick={onClick}>{children}</button>;
}

function App() {
  const [code, setCode] = useState(["4", "8", "", "", "", ""]);
  const [selectOpen, setSelectOpen] = useState(false);
  const [department, setDepartment] = useState("Engineering Department");
  const [checked, setChecked] = useState(false);
  const [option, setOption] = useState("SIM");
  const [toast, setToast] = useState(false);
  const inputs = useRef<Array<HTMLInputElement | null>>([]);

  function updateCode(index: number, event: ChangeEvent<HTMLInputElement>) {
    const value = event.target.value.replace(/\D/g, "").slice(-1);
    setCode((current) => current.map((item, itemIndex) => itemIndex === index ? value : item));
    if (value && index < 5) inputs.current[index + 1]?.focus();
  }

  function codeKey(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace" && !code[index] && index > 0) inputs.current[index - 1]?.focus();
  }

  function showToast() {
    setToast(true);
    window.setTimeout(() => setToast(false), 2400);
  }

  return (
    <div className="employee-system">
      <header className="system-header">
        <img src={logo} alt="HKBK Group of Institutions" />
        <div><span>Employee</span><strong>E0 System</strong></div>
      </header>

      <main>
        <div className="step-line"><span>Step 1 of 1</span><span className="mono">E0</span></div>
        <h1>Employee components</h1>
        <p className="intro">Mobile patterns for QR and WhatsApp tasks. Employees see only the question in front of them.</p>

        <Section number="01" title="Code input" note="Use for six-digit verification codes. Each box accepts one number and advances automatically.">
          <div className="code-input" aria-label="Six digit verification code">
            {code.map((value, index) => <input ref={(element) => { inputs.current[index] = element; }} value={value} onChange={(event) => updateCode(index, event)} onKeyDown={(event) => codeKey(index, event)} inputMode="numeric" aria-label={`Digit ${index + 1}`} className={value ? "filled" : ""} key={index} />)}
          </div>
        </Section>

        <Section number="02" title="Read-only item card" note="Show system-known asset details. Employees never retype an inventory ID, number or model.">
          <div className="item-card">
            <div><span>SIM being issued</span><strong className="mono">SIM-0042</strong></div>
            <dl><div><dt>Number</dt><dd className="mono">98450 ••• 201</dd></div><div><dt>Operator</dt><dd>Jio · Campus 399</dd></div></dl>
            <span className="status-chip"><i />Available</span>
          </div>
        </Section>

        <Section number="03" title="Big select" note="Open long option lists full-screen. Keep the chosen value visible after selection.">
          <button className="big-select" onClick={() => setSelectOpen(true)}><span><small>Department</small><strong>{department}</strong></span><Icon name="chevron" /></button>
        </Section>

        <Section number="04" title="Fields" note="Use typing only when the system cannot know the answer. Phone fields use a numeric keyboard.">
          <div className="field-stack">
            <label><span>Full name</span><input defaultValue="Rohit Gopalkrishna" /></label>
            <label><span>Mobile number</span><div className="phone-field"><Icon name="phone" /><input defaultValue="9845018201" inputMode="tel" /></div></label>
          </div>
        </Section>

        <Section number="05" title="Choice controls" note="Use one large checkbox row for consent and option chips for a short, mutually exclusive choice.">
          <label className={`checkbox-row ${checked ? "selected" : ""}`}><input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} /><i>{checked && <Icon name="check" size={18} />}</i><span>I confirm these details are mine</span></label>
          <div className="option-chips" aria-label="Asset type">{["SIM", "Mobile"].map((item) => <button className={option === item ? "selected" : ""} onClick={() => setOption(item)} key={item}>{item}</button>)}</div>
        </Section>

        <Section number="06" title="Buttons" note="The primary action is always full-width and Yellow. Use a secondary action only when it prevents a dead end.">
          <div className="button-stack"><ActionButton onClick={showToast}>Confirm and continue</ActionButton><ActionButton variant="secondary">Go back</ActionButton></div>
        </Section>

        <Section number="07" title="Status and countdown" note="Always pair colour with text. Countdown pills appear only while a QR or secure link is active.">
          <div className="inline-components"><span className="status-chip"><i />Verified</span><span className="countdown-pill"><Icon name="clock" size={19} /><b className="mono">09:42</b> left</span></div>
        </Section>

        <Section number="08" title="Success and messages" note="Draw the tick once after completion. Full-screen messages explain what happened and the next safe step.">
          <div className="success-example"><span className="success-tick"><Icon name="check" size={34} /></span><h2>Details sent</h2><p>The SIM desk can now approve your handover.</p></div>
          <div className="full-message"><span>Link expired</span><strong>Ask the SIM desk for a new QR</strong><p>Your details were not submitted.</p></div>
        </Section>

        <Section number="09" title="Skeleton" note="Match the final layout while known details load. Never replace the fixed action area with a skeleton.">
          <div className="skeleton"><i /><i /><i /></div>
        </Section>

        <a className="help-link" href="tel:+918041234567">Need help? Contact the SIM desk</a>
      </main>

      <div className="fixed-action"><ActionButton onClick={showToast}>Continue</ActionButton></div>

      {selectOpen && <div className="select-screen" role="dialog" aria-modal="true">
        <header><div><span>Step 1 of 1</span><h2>Choose your department</h2></div><button onClick={() => setSelectOpen(false)} aria-label="Close list"><Icon name="close" /></button></header>
        <div className="select-list">{["PU", "Degree", "B.Tech", "Engineering Department", "MBA", "BBA", "Others"].map((item) => <button className={department === item ? "selected" : ""} onClick={() => { setDepartment(item); setSelectOpen(false); }} key={item}>{item}{department === item && <Icon name="check" />}</button>)}</div>
        <a className="help-link" href="tel:+918041234567">Need help? Contact the SIM desk</a>
      </div>}

      {toast && <div className="toast" role="status"><span><Icon name="check" size={18} /></span><strong>Saved. You can continue.</strong></div>}
    </div>
  );
}

export default App;
