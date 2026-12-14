import { useEffect, useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";

type Flow = "return" | "transfer-current" | "transfer-new";
type SpecialState = "active" | "expired" | "nothing" | "partial";
type Condition = "Good" | "Damaged";

type ReturnItem = {
  id: string;
  name: string;
  detail: string;
};

const items: ReturnItem[] = [
  { id: "SIM-0043", name: "SIM 98450 ••• 203", detail: "Airtel · ₹499" },
  { id: "MOB-0118", name: "Samsung Galaxy M14", detail: "IMEI ending 671" },
  { id: "SIM-0088", name: "SIM 99004 ••• 118", detail: "Jio · Campus 399" },
];

function queryChoice<T extends string>(name: string, choices: T[], fallback: T) {
  const value = new URLSearchParams(window.location.search).get(name) as T | null;
  return value && choices.includes(value) ? value : fallback;
}

function Header({ label }: { label: string }) {
  return (
    <header className="rt-header">
      <img src={logo} alt="HKBK Group of Institutions" />
      <div><span>SIM Desk</span><strong>{label}</strong></div>
    </header>
  );
}

function Help() {
  return <a className="rt-help" href="tel:+918041234567">Need help? Contact the SIM desk</a>;
}

function Step({ current, total }: { current: number; total: number }) {
  return (
    <>
      <div className="rt-step"><span>Step {current} of {total}</span><span className="rt-mono">E4</span></div>
      <div className="rt-track">{Array.from({ length: total }, (_, index) => <i className={index < current ? "filled" : ""} key={index} />)}</div>
    </>
  );
}

function Button({ children, disabled, secondary = false, onClick }: { children: ReactNode; disabled?: boolean; secondary?: boolean; onClick?: () => void }) {
  return <button className={`rt-button ${secondary ? "secondary" : ""}`} disabled={disabled} onClick={onClick}>{children}</button>;
}

function Tick() {
  return <span className="rt-success-tick"><svg viewBox="0 0 64 64" aria-hidden="true"><path d="m14 33 11 11 25-28" /></svg></span>;
}

function Message({ eyebrow, title, body, action, onAction }: { eyebrow: string; title: string; body?: string; action?: string; onAction?: () => void }) {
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

function TransferCurrent() {
  return (
    <div className="rt-page">
      <Header label="Transfer" />
      <main>
        <Step current={1} total={1} />
        <section className="transfer-screen">
          <div className="screen-heading"><span>Current holder</span><h1>You are releasing SIM 98450 ••• 203 to Ravi Kumar</h1></div>
          <div className="transfer-card">
            <div><span>SIM</span><strong className="rt-mono">SIM-0043</strong></div>
            <dl>
              <div><dt>Number</dt><dd className="rt-mono">98450 ••• 203</dd></div>
              <div><dt>New holder</dt><dd>Ravi Kumar</dd></div>
            </dl>
          </div>
          <div className="bottom-action"><Button onClick={() => window.location.assign("/employee-after-submit/index.html?flow=transfer&state=waiting&auto=approve")}>Confirm release</Button></div>
        </section>
        <Help />
      </main>
    </div>
  );
}

function TransferNew() {
  function continueToReceive() {
    window.location.assign("/employee-receive/index.html?flow=transfer&from=Rohit%20Gopalkrishna");
  }
  return (
    <div className="rt-page">
      <Header label="Transfer" />
      <main>
        <Step current={1} total={4} />
        <section className="transfer-screen">
          <div className="screen-heading"><span>The item</span><h1>Check what you’re receiving</h1></div>
          <div className="transfer-card">
            <div><span>You are receiving</span><strong className="rt-mono">SIM-0043</strong></div>
            <h2>SIM 98450 ••• 203</h2>
            <dl>
              <div><dt>From</dt><dd>Rohit Gopalkrishna</dd></div>
              <div><dt>Operator</dt><dd>Airtel</dd></div>
              <div><dt>Plan</dt><dd>₹499</dd></div>
            </dl>
          </div>
          <div className="bottom-action"><Button onClick={continueToReceive}>Continue</Button></div>
        </section>
        <Help />
      </main>
    </div>
  );
}

function ReturnFlow() {
  const requestedItem = new URLSearchParams(window.location.search).get("item");
  const [step, setStep] = useState(1);
  const [selected, setSelected] = useState(() => new Set(
    requestedItem && items.some((item) => item.id === requestedItem)
      ? [requestedItem]
      : items.map((item) => item.id),
  ));
  const [conditions, setConditions] = useState<Record<string, Condition>>({});
  const [damageNotes, setDamageNotes] = useState<Record<string, string>>({});
  const [waiting, setWaiting] = useState(false);
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => {
      setWaiting(false);
      setComplete(true);
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [waiting]);

  const selectedItems = items.filter((item) => selected.has(item.id));
  const conditionsComplete = selectedItems.every((item) => conditions[item.id] && (conditions[item.id] !== "Damaged" || damageNotes[item.id]?.trim()));

  function toggleItem(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function setCondition(id: string, condition: Condition) {
    setConditions((current) => ({ ...current, [id]: condition }));
  }

  if (waiting) {
    return <Message eyebrow="Return sent" title="Waiting for the desk" body="Keep this page open while the SIM desk confirms your items." />;
  }
  if (complete) {
    return (
      <div className="rt-page">
        <Header label="Return" />
        <main className="returned-screen">
          <div className="returned-copy">
            <Tick />
            <span>Returned</span>
            <h1>Thanks, Rohit. Your {selectedItems.length} {selectedItems.length === 1 ? "item is" : "items are"} returned.</h1>
            <p>{selectedItems.length === 3 ? "You hold nothing now." : `${3 - selectedItems.length} ${3 - selectedItems.length === 1 ? "item is" : "items are"} still with you.`}</p>
          </div>
          <Button onClick={() => window.location.assign("/employee-items/index.html")}>See my items</Button>
          <Help />
        </main>
      </div>
    );
  }

  return (
    <div className="rt-page">
      <Header label="Return" />
      <main>
        <Step current={step} total={3} />

        {step === 1 && <section className="return-screen">
          <div className="screen-heading"><span>Your items</span><h1>You are returning</h1><p>Untick anything that isn’t with you yet.</p></div>
          <div className="return-items">
            {items.map((item) => {
              const checked = selected.has(item.id);
              return <label className={checked ? "selected" : ""} key={item.id}>
                <input type="checkbox" checked={checked} onChange={() => toggleItem(item.id)} />
                <i>{checked ? "✓" : ""}</i>
                <span><strong>{item.name}</strong><small>{item.detail}</small></span>
              </label>;
            })}
          </div>
          <div className="bottom-action"><Button disabled={!selected.size} onClick={() => setStep(2)}>Continue with {selected.size} {selected.size === 1 ? "item" : "items"}</Button></div>
        </section>}

        {step === 2 && <section className="return-screen">
          <div className="screen-heading"><span>Condition</span><h1>How are the items?</h1></div>
          <div className="condition-list">
            {selectedItems.map((item) => <article key={item.id}>
              <div><span>{item.name}</span><strong className="rt-mono">{item.id}</strong></div>
              <div className="condition-options">
                {(["Good", "Damaged"] as Condition[]).map((condition) => <button className={conditions[item.id] === condition ? "selected" : ""} onClick={() => setCondition(item.id, condition)} key={condition}>{condition}</button>)}
              </div>
              {conditions[item.id] === "Damaged" && <label><span>What is damaged?</span><input value={damageNotes[item.id] || ""} onChange={(event) => setDamageNotes((current) => ({ ...current, [item.id]: event.target.value }))} placeholder="One short line" /></label>}
            </article>)}
          </div>
          <div className="bottom-action"><Button disabled={!conditionsComplete} onClick={() => setStep(3)}>Review return</Button></div>
        </section>}

        {step === 3 && <section className="return-screen">
          <div className="screen-heading"><span>Confirm</span><h1>Return {selectedItems.length} {selectedItems.length === 1 ? "item" : "items"}?</h1></div>
          <div className="confirm-list">
            {selectedItems.map((item) => <div key={item.id}><i>✓</i><span><strong>{item.name}</strong><small>{conditions[item.id]}{conditions[item.id] === "Damaged" ? ` · ${damageNotes[item.id]}` : ""}</small></span></div>)}
          </div>
          <div className="bottom-action"><Button onClick={() => setWaiting(true)}>Confirm return</Button><Button secondary onClick={() => setStep(2)}>Back</Button></div>
        </section>}
        <Help />
      </main>
    </div>
  );
}

function App() {
  const flow = useMemo(() => queryChoice("flow", ["return", "transfer-current", "transfer-new"] as Flow[], "return"), []);
  const state = useMemo(() => queryChoice("state", ["active", "expired", "nothing", "partial"] as SpecialState[], "active"), []);

  if (state === "expired") return <Message eyebrow="Link expired" title="This handover expired." body="Ask the SIM desk for a new link or QR code." />;
  if (state === "nothing") return <Message eyebrow="Nothing to return" title="You hold nothing." body="The SIM desk has no issued items under your verified number." />;
  if (state === "partial") return <Message eyebrow="Partially returned" title="2 items were returned. 1 item is still with you." body="Samsung Galaxy M14 still needs to be returned." action="See remaining item" onAction={() => window.location.assign("/employee-items/index.html")} />;
  if (flow === "transfer-current") return <TransferCurrent />;
  if (flow === "transfer-new") return <TransferNew />;
  return <ReturnFlow />;
}

export default App;
