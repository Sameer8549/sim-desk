import { useEffect, useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import OperatorAuthGate, { OperatorBadge } from "../../components/OperatorAuthGate";
import QrCode, { qrPngDataUrl } from "../../lib/QrCode";
import { appPath, handoverUrl, isDuplicate, maskedIdentifier, registerAsset, type Asset } from "../../lib/store";

type IconName =
  | "home"
  | "inventory"
  | "handover"
  | "bill"
  | "report"
  | "menu"
  | "close"
  | "sim"
  | "mobile"
  | "arrow"
  | "check"
  | "download"
  | "printer"
  | "refresh"
  | "back";

function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    home: <><path d="m3 11 9-8 9 8" /><path d="M5 10v10h14V10M9 20v-6h6v6" /></>,
    inventory: <><path d="M4 5h16v15H4zM7 2h10v3M8 9h8M8 13h8" /></>,
    handover: <><path d="M4 7h11M12 4l3 3-3 3M20 17H9M12 14l-3 3 3 3" /></>,
    bill: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" /></>,
    report: <><path d="M5 20V10M12 20V4M19 20v-7" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    sim: <><rect x="5" y="2" width="14" height="20" rx="1" /><path d="m9 2 6 6v5H9zM9 17h6" /></>,
    mobile: <><rect x="6" y="2" width="12" height="20" rx="2" /><path d="M10 5h4M11 18h2" /></>,
    arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    download: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 19h16" /></>,
    printer: <><path d="M6 9V3h12v6M6 18H4v-7h16v7h-2M7 15h10v6H7z" /></>,
    refresh: <><path d="M20 7h-6V1M4 17h6v6" /><path d="M20 7a9 9 0 0 0-15-3M4 17a9 9 0 0 0 15 3" /></>,
    back: <><path d="M19 12H5M10 7l-5 5 5 5" /></>,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

const navItems: { label: string; icon: IconName }[] = [
  { label: "Home", icon: "home" },
  { label: "Inventory", icon: "inventory" },
  { label: "Handovers", icon: "handover" },
  { label: "Bills", icon: "bill" },
  { label: "Reports", icon: "report" },
];

type AssetType = "SIM" | "Mobile";
type Values = Record<string, string>;
type Touched = Record<string, boolean>;
type DupMap = Partial<Record<"number" | "iccid" | "imei", string>>;

function validImei(value: string) {
  if (!/^\d{15}$/.test(value)) return false;
  const sum = value.split("").reduce((total, digit, index) => {
    let number = Number(digit);
    if (index % 2 === 1) {
      number *= 2;
      if (number > 9) number -= 9;
    }
    return total + number;
  }, 0);
  return sum % 10 === 0;
}

function getError(name: string, value: string, type: AssetType, dupMap: DupMap) {
  const required = name !== "serial" && name !== "mobileCharge";
  if (required && !value.trim()) return "This field is required.";
  if (!value.trim()) return "";
  if (name === "number" && !/^\d{10}$/.test(value)) return "Enter a 10-digit number.";
  if (name === "iccid" && !/^\d{19,20}$/.test(value)) return "ICCID must be 19 or 20 digits.";
  if (name === "iccid" && dupMap.iccid) return "duplicate";
  if (name === "number" && dupMap.number) return "duplicate";
  if (name === "imei" && validImei(value) && dupMap.imei) return "duplicate";
  if ((name === "charge" || name === "mobileCharge") && !/^\d+(\.\d{1,2})?$/.test(value)) {
    return name === "charge" ? "Enter a valid recurring charge." : "Enter a valid purchase value.";
  }
  if (name === "imei" && !validImei(value)) return "Enter a valid 15-digit IMEI with its check digit.";
  if (type === "Mobile" && name === "device" && value.length < 3) return "Enter the device name and model.";
  return "";
}

function Field({
  label,
  name,
  value,
  touched,
  type = "text",
  placeholder,
  optional,
  inputMode,
  onChange,
  onBlur,
  assetType,
  dupMap,
}: {
  label: string;
  name: string;
  value: string;
  touched: boolean;
  type?: string;
  placeholder?: string;
  optional?: boolean;
  inputMode?: "numeric" | "decimal";
  onChange: (value: string) => void;
  onBlur: () => void;
  assetType: AssetType;
  dupMap: DupMap;
}) {
  const error = getError(name, value, assetType, dupMap);
  const state = touched && error ? "error" : touched && value ? "valid" : value ? "typing" : "empty";
  const dupId =
    name === "iccid" ? dupMap.iccid : name === "imei" ? dupMap.imei : name === "number" ? dupMap.number : undefined;
  return (
    <label className={`form-field ${state}`}>
      <span>
        {label}
        {optional && <small>Optional</small>}
      </span>
      <div>
        <input
          type={type}
          value={value}
          placeholder={placeholder}
          inputMode={inputMode}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
        />
        {state === "valid" && (
          <i>
            <Icon name="check" size={18} />
          </i>
        )}
      </div>
      {touched && error === "duplicate" && (
        <p>
          This {name === "iccid" ? "ICCID" : name === "imei" ? "IMEI" : "number"} is already registered.{" "}
          <button
            type="button"
            onClick={() => window.location.assign(appPath(`/inventory/index.html?q=${encodeURIComponent(dupId || "")}`))}
          >
            Open it
          </button>
        </p>
      )}
      {touched && error && error !== "duplicate" && <p>{error}</p>}
    </label>
  );
}

function SelectField({
  label,
  name,
  value,
  options,
  touched,
  onChange,
  onBlur,
  assetType,
  dupMap,
}: {
  label: string;
  name: string;
  value: string;
  options: string[];
  touched: boolean;
  onChange: (value: string) => void;
  onBlur: () => void;
  assetType: AssetType;
  dupMap: DupMap;
}) {
  const error = getError(name, value, assetType, dupMap);
  const state = touched && error ? "error" : value ? "valid" : "empty";
  return (
    <label className={`form-field ${state}`}>
      <span>{label}</span>
      <div>
        <select value={value} onChange={(event) => onChange(event.target.value)} onBlur={onBlur}>
          <option value="">Select {label.toLowerCase()}</option>
          {options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
        {state === "valid" && (
          <i>
            <Icon name="check" size={18} />
          </i>
        )}
      </div>
      {touched && error && <p>{error}</p>}
    </label>
  );
}

function RegisterContent() {
  const [mobileNav, setMobileNav] = useState(false);
  const [step, setStep] = useState(1);
  const [assetType, setAssetType] = useState<AssetType>("SIM");
  const [values, setValues] = useState<Values>({});
  const [touched, setTouched] = useState<Touched>({});
  const [dupMap, setDupMap] = useState<DupMap>({});
  const [saveState, setSaveState] = useState<"idle" | "saving" | "error">("idle");
  const [toast, setToast] = useState("");
  const [saved, setSaved] = useState<Asset | null>(null);
  const [saveError, setSaveError] = useState("");

  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);

  useEffect(() => {
    const typeParam = new URLSearchParams(window.location.search).get("type");
    if (typeParam === "SIM" || typeParam === "Mobile") {
      chooseType(typeParam);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function chooseType(type: AssetType) {
    setAssetType(type);
    setValues(
      type === "SIM"
        ? { number: "", iccid: "", operator: "", plan: "", charge: "", registrationDate: today, initialStatus: "Available" }
        : { device: "", imei: "", serial: "", purchaseDate: today, mobileCharge: "", mobileStatus: "Available" },
    );
    setTouched({});
    setDupMap({});
    setSaveState("idle");
    setSaveError("");
    setStep(2);
  }

  function updateValue(name: string, value: string) {
    const numericFields = ["number", "iccid", "imei"];
    const next = numericFields.includes(name) ? value.replace(/\D/g, "") : value;
    setValues((current) => ({ ...current, [name]: next }));
    if (name === "number" || name === "iccid" || name === "imei") {
      setDupMap((current) => {
        const copy = { ...current };
        delete copy[name];
        return copy;
      });
    }
  }

  async function checkDuplicateField(field: "number" | "iccid" | "imei", value: string) {
    setTouched((current) => ({ ...current, [field]: true }));
    if (field === "number" && !/^\d{10}$/.test(value)) return;
    if (field === "iccid" && !/^\d{19,20}$/.test(value)) return;
    if (field === "imei" && !validImei(value)) return;
    try {
      const existingId = await isDuplicate(field, value);
      setDupMap((current) => ({ ...current, [field]: existingId }));
    } catch {
      // Do not block typing if duplicate-check request fails temporarily
    }
  }

  const requiredNames =
    assetType === "SIM"
      ? ["number", "iccid", "operator", "plan", "charge", "registrationDate", "initialStatus"]
      : ["device", "imei", "purchaseDate", "mobileStatus"];

  async function save() {
    const allTouched = Object.fromEntries(requiredNames.map((name) => [name, true]));
    setTouched((current) => ({ ...current, ...allTouched }));
    if (requiredNames.some((name) => getError(name, values[name] || "", assetType, dupMap))) return;

    setSaveState("saving");
    setSaveError("");
    try {
      const asset =
        assetType === "SIM"
          ? await registerAsset({
              type: "SIM",
              number: values.number,
              iccid: values.iccid,
              operator: values.operator,
              plan: values.plan,
              charge: Number(values.charge),
              registrationDate: values.registrationDate,
              status: values.initialStatus as "Available" | "Inactive",
            })
          : await registerAsset({
              type: "Mobile",
              device: values.device,
              imei: values.imei,
              serial: values.serial || "",
              purchaseDate: values.purchaseDate,
              ...(values.mobileCharge?.trim() ? { charge: Number(values.mobileCharge) } : {}),
              status: values.mobileStatus as "Available" | "Inactive",
            });
      setSaved(asset);
      setSaveState("idle");
      setStep(3);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not save this asset.");
      setSaveState("error");
    }
  }

  function reset() {
    setSaved(null);
    setStep(1);
    setValues({});
    setTouched({});
    setDupMap({});
    setSaveState("idle");
  }

  function notify(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 2200);
  }

  const inventoryId = saved?.id ?? "";
  const qrText = saved ? handoverUrl(saved.id) : "";

  async function downloadQr() {
    const url = await qrPngDataUrl(qrText);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${inventoryId}-qr.png`;
    a.click();
    notify("QR downloaded");
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
        <div className="brand">
          <img src={logo} alt="HKBK Group of Institutions" />
          <span>SIM Desk</span>
        </div>
        <button className="mobile-close" onClick={() => setMobileNav(false)} aria-label="Close menu">
          <Icon name="close" />
        </button>
        <nav aria-label="Main navigation">
          {navItems.map((item) => (
            <button className={item.label === "Inventory" ? "nav-item active" : "nav-item"} key={item.label}>
              <Icon name={item.icon} />
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="live-dot" />
          <div>
            <strong>System online</strong>
            <small>Live sync enabled</small>
          </div>
        </div>
      </aside>
      {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} aria-label="Close menu" />}

      <main>
        <header className="topbar">
          <button className="menu-button" onClick={() => setMobileNav(true)} aria-label="Open menu">
            <Icon name="menu" />
          </button>
          <div className="breadcrumb">Inventory / Register new</div>
          <OperatorBadge />
        </header>

        <div className="page">
          <section className="page-head">
            <button
              className="back-button"
              onClick={() => (step > 1 && step < 3 ? setStep(step - 1) : window.location.assign(appPath("/inventory/index.html")))}
            >
              <Icon name="back" /> Inventory
            </button>
            <div>
              <span>03</span>
              <h1>Register new</h1>
              <p>Add the asset’s own details. Assignment happens later.</p>
            </div>
          </section>

          <div className="stepper" aria-label={`Step ${step} of 3`}>
            {[
              ["1", "Choose type"],
              ["2", "Asset details"],
              ["3", "QR label"],
            ].map(([number, label], index) => (
              <div className={step > index + 1 ? "done" : step === index + 1 ? "current" : ""} key={number}>
                <span>{step > index + 1 ? <Icon name="check" size={17} /> : number}</span>
                <strong>{label}</strong>
              </div>
            ))}
          </div>

          {step === 1 && (
            <section className="type-step">
              <div className="section-copy">
                <span>Step 1 of 3</span>
                <h2>What are you registering?</h2>
                <p>Choose one asset type to continue.</p>
              </div>
              <div className="type-options">
                <button onClick={() => chooseType("SIM")}>
                  <span>
                    <Icon name="sim" size={42} />
                  </span>
                  <div>
                    <strong>Register new SIM</strong>
                    <small>Mobile number, ICCID, operator and plan</small>
                  </div>
                  <Icon name="arrow" size={28} />
                </button>
                <button onClick={() => chooseType("Mobile")}>
                  <span>
                    <Icon name="mobile" size={42} />
                  </span>
                  <div>
                    <strong>Register new mobile</strong>
                    <small>Device model, IMEI and purchase details</small>
                  </div>
                  <Icon name="arrow" size={28} />
                </button>
              </div>
            </section>
          )}

          {step === 2 && (
            <section className="form-step">
              <div className="section-copy">
                <span>Step 2 of 3 · {assetType}</span>
                <h2>{assetType === "SIM" ? "Enter SIM details" : "Enter mobile details"}</h2>
                <p>No employee details are needed here.</p>
              </div>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void save();
                }}
                noValidate
              >
                {assetType === "SIM" ? (
                  <>
                    <Field
                      label="SIM or mobile number"
                      name="number"
                      value={values.number || ""}
                      touched={!!touched.number}
                      placeholder="10-digit number"
                      inputMode="numeric"
                      assetType={assetType}
                      dupMap={dupMap}
                      onChange={(value) => updateValue("number", value.slice(0, 10))}
                      onBlur={() => void checkDuplicateField("number", values.number || "")}
                    />
                    <Field
                      label="ICCID"
                      name="iccid"
                      value={values.iccid || ""}
                      touched={!!touched.iccid}
                      placeholder="19 to 20 digits"
                      inputMode="numeric"
                      assetType={assetType}
                      dupMap={dupMap}
                      onChange={(value) => updateValue("iccid", value.slice(0, 20))}
                      onBlur={() => void checkDuplicateField("iccid", values.iccid || "")}
                    />
                    <SelectField
                      label="Operator"
                      name="operator"
                      value={values.operator || ""}
                      touched={!!touched.operator}
                      options={["Airtel", "Jio", "Vi", "BSNL"]}
                      assetType={assetType}
                      dupMap={dupMap}
                      onChange={(value) => updateValue("operator", value)}
                      onBlur={() => setTouched((current) => ({ ...current, operator: true }))}
                    />
                    <Field
                      label="Plan name"
                      name="plan"
                      value={values.plan || ""}
                      touched={!!touched.plan}
                      placeholder="For example, Campus 399"
                      assetType={assetType}
                      dupMap={dupMap}
                      onChange={(value) => updateValue("plan", value)}
                      onBlur={() => setTouched((current) => ({ ...current, plan: true }))}
                    />
                    <Field
                      label="Recurring charge"
                      name="charge"
                      value={values.charge || ""}
                      touched={!!touched.charge}
                      placeholder="₹ 0.00"
                      inputMode="decimal"
                      assetType={assetType}
                      dupMap={dupMap}
                      onChange={(value) => updateValue("charge", value)}
                      onBlur={() => setTouched((current) => ({ ...current, charge: true }))}
                    />
                    <Field
                      label="Registration date"
                      name="registrationDate"
                      type="date"
                      value={values.registrationDate || ""}
                      touched={!!touched.registrationDate}
                      assetType={assetType}
                      dupMap={dupMap}
                      onChange={(value) => updateValue("registrationDate", value)}
                      onBlur={() => setTouched((current) => ({ ...current, registrationDate: true }))}
                    />
                    <SelectField
                      label="Initial status"
                      name="initialStatus"
                      value={values.initialStatus || ""}
                      touched={!!touched.initialStatus}
                      options={["Available", "Inactive"]}
                      assetType={assetType}
                      dupMap={dupMap}
                      onChange={(value) => updateValue("initialStatus", value)}
                      onBlur={() => setTouched((current) => ({ ...current, initialStatus: true }))}
                    />
                  </>
                ) : (
                  <>
                    <Field
                      label="Device name and model"
                      name="device"
                      value={values.device || ""}
                      touched={!!touched.device}
                      placeholder="For example, Samsung Galaxy A55 5G"
                      assetType={assetType}
                      dupMap={dupMap}
                      onChange={(value) => updateValue("device", value)}
                      onBlur={() => setTouched((current) => ({ ...current, device: true }))}
                    />
                    <Field
                      label="IMEI"
                      name="imei"
                      value={values.imei || ""}
                      touched={!!touched.imei}
                      placeholder="15 digits"
                      inputMode="numeric"
                      assetType={assetType}
                      dupMap={dupMap}
                      onChange={(value) => updateValue("imei", value.slice(0, 15))}
                      onBlur={() => void checkDuplicateField("imei", values.imei || "")}
                    />
                    <Field
                      label="Serial number"
                      name="serial"
                      value={values.serial || ""}
                      touched={!!touched.serial}
                      placeholder="Manufacturer serial number"
                      optional
                      assetType={assetType}
                      dupMap={dupMap}
                      onChange={(value) => updateValue("serial", value)}
                      onBlur={() => setTouched((current) => ({ ...current, serial: true }))}
                    />
                    <Field
                      label="Purchase date"
                      name="purchaseDate"
                      type="date"
                      value={values.purchaseDate || ""}
                      touched={!!touched.purchaseDate}
                      assetType={assetType}
                      dupMap={dupMap}
                      onChange={(value) => updateValue("purchaseDate", value)}
                      onBlur={() => setTouched((current) => ({ ...current, purchaseDate: true }))}
                    />
                    <Field
                      label="Purchase value"
                      name="mobileCharge"
                      value={values.mobileCharge || ""}
                      touched={!!touched.mobileCharge}
                      placeholder="₹ 0.00"
                      inputMode="decimal"
                      optional
                      assetType={assetType}
                      dupMap={dupMap}
                      onChange={(value) => updateValue("mobileCharge", value)}
                      onBlur={() => setTouched((current) => ({ ...current, mobileCharge: true }))}
                    />
                    <SelectField
                      label="Status"
                      name="mobileStatus"
                      value={values.mobileStatus || ""}
                      touched={!!touched.mobileStatus}
                      options={["Available", "Damaged", "Lost"]}
                      assetType={assetType}
                      dupMap={dupMap}
                      onChange={(value) => updateValue("mobileStatus", value)}
                      onBlur={() => setTouched((current) => ({ ...current, mobileStatus: true }))}
                    />
                  </>
                )}

                {saveState === "error" && (
                  <div className="save-error" role="alert">
                    <span>!</span>
                    <div>
                      <strong>Couldn’t save this asset</strong>
                      <p>{saveError || "Your details are safe. Try again."}</p>
                    </div>
                    {!saveError.toLowerCase().includes("already") && (
                      <button type="button" onClick={() => void save()}>
                        <Icon name="refresh" size={18} /> Retry
                      </button>
                    )}
                  </div>
                )}
                <div className="form-actions">
                  <button type="button" className="secondary-button" onClick={() => setStep(1)}>
                    Back
                  </button>
                  <button type="submit" className="primary-button" disabled={saveState === "saving"}>
                    {saveState === "saving" ? (
                      <>
                        <i className="spinner" /> Saving…
                      </>
                    ) : (
                      <>
                        Save and create QR <Icon name="arrow" />
                      </>
                    )}
                  </button>
                </div>
              </form>
            </section>
          )}

          {step === 3 && (
            <section className="success-step">
              <div className="success-copy">
                <span className="success-check">
                  <Icon name="check" size={30} />
                </span>
                <div>
                  <span>Saved</span>
                  <h2>{assetType} registered</h2>
                  <p>The asset is available and ready to issue.</p>
                </div>
              </div>
              <div className="success-layout">
                <div className="sticker">
                  <div className="sticker-head">
                    <img src={logo} alt="" />
                    <span>SIM Desk</span>
                  </div>
                  <span className="asset-type">{assetType} inventory</span>
                  <strong className="inventory-id">{inventoryId}</strong>
                  <QrCode text={qrText} size={200} label={`QR code for ${inventoryId}`} />
                  <small className="mono qr-fallback-url">{qrText}</small>
                  <p>Employees scan this QR to fill in their details when they take it</p>
                </div>
                <div className="label-sheet">
                  <div className="sheet-label">
                    <QrCode text={qrText} size={96} label="" />
                    <div>
                      <span>HKBK · SIM Desk</span>
                      <strong>{inventoryId}</strong>
                      <small className="mono qr-fallback-url">{qrText}</small>
                      <small>{saved ? maskedIdentifier(saved) : ""}</small>
                    </div>
                  </div>
                  <div className="cut-line">
                    <span>Printable label sheet · 100%</span>
                  </div>
                </div>
              </div>
              <div className="success-actions">
                <button className="primary-button" onClick={() => void downloadQr()}>
                  <Icon name="download" /> Download QR
                </button>
                <button className="secondary-button" onClick={() => window.print()}>
                  <Icon name="printer" /> Print label
                </button>
                <button className="secondary-button" onClick={reset}>
                  <Icon name="refresh" /> Register another
                </button>
              </div>
            </section>
          )}
        </div>
      </main>

      {toast && (
        <div className="toast" role="status">
          <span>
            <Icon name="check" size={18} />
          </span>
          <strong>{toast}</strong>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <OperatorAuthGate>
      <RegisterContent />
    </OperatorAuthGate>
  );
}
