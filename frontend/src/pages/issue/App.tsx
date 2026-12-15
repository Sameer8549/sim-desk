import { useEffect, useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import OperatorAuthGate, { FetchErrorBanner, OperatorBadge } from "../../components/OperatorAuthGate";
import QrCode from "../../lib/QrCode";
import {
  appPath,
  approveHandover,
  closeHandover as storeClose,
  handoverUrl,
  isOpen,
  latestHandover,
  liveState,
  maskNumber,
  maskedIdentifier,
  onHandoverEvent,
  openHandover as storeOpen,
  openHandoverFor,
  rejectHandover,
  useDB,
  type Handover,
  type HandoverState,
} from "../../lib/store";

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
  | "search"
  | "arrow"
  | "whatsapp"
  | "refresh"
  | "check"
  | "clock";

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
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
    arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>,
    whatsapp: <><path d="M20 11.5a8 8 0 0 1-11.8 7L4 20l1.5-4A8 8 0 1 1 20 11.5Z" /><path d="M9 8c.4 3 2 4.6 5 5l1-1.2" /></>,
    refresh: <><path d="M20 7h-6V1M4 17h6v6" /><path d="M20 7a9 9 0 0 0-15-3M4 17a9 9 0 0 0 15 3" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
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

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

function IssueContent() {
  const db = useDB();
  const [mobileNav, setMobileNav] = useState(false);
  const [step, setStep] = useState(1);
  const [assetType, setAssetType] = useState<"SIM" | "Mobile">("SIM");
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get("q") ?? "");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeHandover, setActiveHandover] = useState<Handover | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [now, setNow] = useState(Date.now());
  const [preselectedHandled, setPreselectedHandled] = useState(false);

  useEffect(() => {
    const i = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(i);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(""), 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  const available = useMemo(
    () =>
      db.assets
        .filter((a) => a.status === "Available" && a.type === assetType)
        .map((a) => ({
          id: a.id,
          type: a.type,
          identifier: maskedIdentifier(a),
          detail: a.type === "SIM" ? a.operator ?? "" : a.device ?? "",
          plan: a.type === "SIM" ? a.plan ?? "" : a.purchaseDate ? `Bought ${a.purchaseDate}` : "",
        }))
        .filter((r) => `${r.id} ${r.identifier} ${r.detail} ${r.plan}`.toLowerCase().includes(query.toLowerCase())),
    [db.assets, assetType, query],
  );

  const count = (t: "SIM" | "Mobile") => db.assets.filter((a) => a.status === "Available" && a.type === t).length;
  const selectedAsset = selectedId ? db.assets.find((a) => a.id === selectedId) ?? null : null;
  const handover = selectedId
    ? latestHandover(selectedId, db) ?? (activeHandover?.assetId === selectedId ? activeHandover : undefined)
    : undefined;
  const handoverState: HandoverState = handover ? liveState(handover, now) : "waiting";
  const seconds = handover ? Math.max(0, Math.round((Date.parse(handover.expiresAt) - now) / 1000)) : 0;
  const person = handover?.person ?? handover?.submitted;
  const employee = {
    name: person?.name ?? "",
    id: person?.employeeId ?? "",
    department: person?.department ?? "",
    designation: person?.designation || "Not given",
    mobile: person ? maskNumber(person.mobile) : "",
    time: handover?.submittedAt
      ? new Date(handover.submittedAt).toLocaleString("en-IN", {
          day: "numeric",
          month: "short",
          hour: "numeric",
          minute: "2-digit",
        })
      : "",
  };

  useEffect(() => {
    if (!dialogOpen || !handover) return;
    if (handoverState === "approved" || handoverState === "closed") setDialogOpen(false);
  }, [dialogOpen, handoverState, handover]);

  useEffect(() => {
    return onHandoverEvent((evt) => {
      if (!selectedId || evt.assetId !== selectedId) return;
      const next =
        evt.state === "EXPIRED"
          ? "expired"
          : evt.state === "REJECTED"
            ? "rejected"
            : evt.state === "APPROVED"
              ? "approved"
              : evt.state === "FILLED"
                ? "filled"
                : evt.state === "SCANNED"
                  ? "scanned"
                  : null;
      if (next) {
        setActiveHandover((cur) => (cur ? { ...cur, state: next } : cur));
      }
    });
  }, [selectedId]);

  useEffect(() => {
    if (preselectedHandled || db.loading) return;
    const id = new URLSearchParams(window.location.search).get("asset");
    if (!id) {
      setPreselectedHandled(true);
      return;
    }
    const a = db.assets.find((x) => x.id === id && x.status === "Available");
    if (a) {
      setPreselectedHandled(true);
      setAssetType(a.type);
      void startHandover(a.id);
      window.history.replaceState({}, "", window.location.pathname);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db.loading, db.assets, preselectedHandled]);

  function chooseType(type: "SIM" | "Mobile") {
    setAssetType(type);
    setStep(2);
  }

  async function startHandover(id: string) {
    setBusy(true);
    try {
      const existing = openHandoverFor(db, id);
      const h = existing ?? (await storeOpen(id, "Issue"));
      setActiveHandover(h);
      setSelectedId(id);
      setRejecting(false);
      setReason("");
      setStep(3);
      setDialogOpen(true);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not open handover.");
    } finally {
      setBusy(false);
    }
  }

  async function newQr() {
    if (!selectedId) return;
    setBusy(true);
    try {
      const h = await storeOpen(selectedId, "Issue");
      setActiveHandover(h);
      setRejecting(false);
      setToast("A new QR was created");
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not create a new QR.");
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!handover) return;
    setBusy(true);
    try {
      await approveHandover(handover.id ?? handover.token);
      setDialogOpen(false);
      setStep(1);
      setSelectedId(null);
      setActiveHandover(null);
      setToast("Handover approved. Asset is now Issued.");
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not approve handover.");
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    if (!handover || !reason.trim()) return;
    setBusy(true);
    try {
      const updated = await rejectHandover(handover.id ?? handover.token, reason.trim());
      if (updated) setActiveHandover(updated);
      setRejecting(false);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not reject handover.");
    } finally {
      setBusy(false);
    }
  }

  async function closeHandover() {
    if (handover && isOpen(handover, now)) {
      try {
        await storeClose(handover.id ?? handover.token);
      } catch {
        // ignore close failure on dismiss
      }
    }
    setDialogOpen(false);
    setStep(2);
  }

  const waitingRows = db.handovers
    .filter((h) => isOpen(h, now))
    .map((h) => ({
      asset: h.assetId,
      token: h.token,
      person:
        liveState(h, now) === "filled"
          ? `${h.person?.name ?? "Employee"} · needs approval`
          : liveState(h, now) === "scanned"
            ? "Employee scanned · verifying"
            : "Waiting for employee",
      time: formatTime(Math.max(0, Math.round((Date.parse(h.expiresAt) - now) / 1000))),
    }));

  function openRow(assetId: string) {
    const h = db.handovers.find((x) => x.assetId === assetId);
    if (h) setActiveHandover(h);
    setSelectedId(assetId);
    setStep(h && liveState(h, now) === "filled" ? 4 : 3);
    setRejecting(false);
    setDialogOpen(true);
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
            <button className={item.label === "Handovers" ? "nav-item active" : "nav-item"} key={item.label}>
              <Icon name={item.icon} />
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="live-dot" />
          <div>
            <strong>System online</strong>
            <small>Live SSE connected</small>
          </div>
        </div>
      </aside>
      {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} aria-label="Close menu" />}

      <main>
        <header className="topbar">
          <button className="menu-button" onClick={() => setMobileNav(true)} aria-label="Open menu">
            <Icon name="menu" />
          </button>
          <div className="breadcrumb">Handovers / Issue</div>
          <OperatorBadge />
        </header>

        <div className="page">
          <section className="page-head">
            <div>
              <span>04</span>
              <h1>Handovers</h1>
              <p>Issue an available asset without typing employee details.</p>
            </div>
          </section>

          <div className="tabs" role="tablist">
            <button role="tab" aria-selected className="active">
              Issue
            </button>
            <button role="tab" aria-selected={false} onClick={() => window.location.assign(appPath("/handovers/return/index.html"))}>
              Return
            </button>
            <button role="tab" aria-selected={false} onClick={() => window.location.assign(appPath("/handovers/transfer/index.html"))}>
              Transfer
            </button>
          </div>

          {db.error && <FetchErrorBanner message={db.error} onRetry={() => void db.reload()} />}

          <div className="stepper" aria-label={`Step ${handoverState === "filled" && dialogOpen ? 4 : step} of 4`}>
            {[
              ["1", "Type"],
              ["2", "Asset"],
              ["3", "Open handover"],
              ["4", "Approve"],
            ].map(([number, label], index) => {
              const currentStep = handoverState === "filled" && dialogOpen ? 4 : step;
              return (
                <div className={currentStep > index + 1 ? "done" : currentStep === index + 1 ? "current" : ""} key={number}>
                  <span>{currentStep > index + 1 ? <Icon name="check" size={22} /> : number}</span>
                  <strong>{label}</strong>
                </div>
              );
            })}
          </div>

          {step === 1 && (
            <section className="flow-section">
              <div className="section-copy">
                <span>Step 1</span>
                <h2>What are you issuing?</h2>
                <p>Only available assets can start a handover.</p>
              </div>
              <div className="type-options">
                <button onClick={() => chooseType("SIM")} disabled={db.loading}>
                  <span>
                    <Icon name="sim" size={44} />
                  </span>
                  <div>
                    <strong>SIM</strong>
                    <small>{db.loading ? "Loading…" : `${count("SIM")} available`}</small>
                  </div>
                  <Icon name="arrow" size={28} />
                </button>
                <button onClick={() => chooseType("Mobile")} disabled={db.loading}>
                  <span>
                    <Icon name="mobile" size={44} />
                  </span>
                  <div>
                    <strong>Mobile</strong>
                    <small>{db.loading ? "Loading…" : `${count("Mobile")} available`}</small>
                  </div>
                  <Icon name="arrow" size={28} />
                </button>
              </div>
            </section>
          )}

          {step === 2 && (
            <section className="flow-section asset-step">
              <div className="section-copy with-back">
                <div>
                  <span>Step 2 · {assetType}</span>
                  <h2>Choose an available {assetType.toLowerCase()}</h2>
                </div>
                <button onClick={() => setStep(1)}>Change type</button>
              </div>
              <label className="search-field">
                <Icon name="search" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={`Search ${assetType === "SIM" ? "number, ICCID or operator" : "IMEI or model"}`}
                />
              </label>
              {available.length > 0 ? (
                <div className="asset-list">
                  <div className="asset-list-head">
                    <span>Inventory ID</span>
                    <span>{assetType === "SIM" ? "Number" : "IMEI"}</span>
                    <span>{assetType === "SIM" ? "Operator" : "Model"}</span>
                    <span>Plan</span>
                    <span />
                  </div>
                  {available.map((asset) => (
                    <button disabled={busy} onClick={() => void startHandover(asset.id)} key={asset.id}>
                      <strong className="mono">{asset.id}</strong>
                      <span className="mono">{asset.identifier}</span>
                      <span>{asset.detail}</span>
                      <span>{asset.plan}</span>
                      <Icon name="arrow" />
                    </button>
                  ))}
                </div>
              ) : (
                <div className="empty-state">
                  <span>
                    <Icon name={assetType === "SIM" ? "sim" : "mobile"} size={32} />
                  </span>
                  <h2>No available {assetType}s</h2>
                  <p>Register a new {assetType} or check returns.</p>
                  <div>
                    <button onClick={() => window.location.assign(appPath(`/inventory/register/index.html?type=${assetType}`))}>
                      Register new {assetType}
                    </button>
                    <button onClick={() => window.location.assign(appPath("/handovers/return/index.html"))}>
                      Check returns
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {(step === 3 || step === 4) && !dialogOpen && (
            <section className="flow-section closed-state">
              <span>
                <Icon name="handover" size={34} />
              </span>
              <h2>Handover closed</h2>
              <button onClick={() => setStep(2)}>Choose another asset</button>
            </section>
          )}

          <section className="waiting-section">
            <div className="waiting-head">
              <div>
                <span>Open handovers</span>
                <h2>Waiting</h2>
              </div>
              <strong>{waitingRows.length}</strong>
            </div>
            <div className="waiting-list">
              {waitingRows.map((row) => (
                <button onClick={() => openRow(row.asset)} key={row.token}>
                  <span className="pulse" />
                  <strong className="mono">{row.asset}</strong>
                  <span>{row.person}</span>
                  <time>
                    <Icon name="clock" size={18} />
                    {row.time}
                  </time>
                  <Icon name="arrow" size={20} />
                </button>
              ))}
              {!db.loading && waitingRows.length === 0 && (
                <p style={{ padding: "16px 14px", color: "#555" }}>No open handovers right now.</p>
              )}
            </div>
          </section>
        </div>
      </main>

      {dialogOpen && selectedAsset && (
        <div className="dialog-wrap">
          <button className="dialog-scrim" onClick={() => void closeHandover()} aria-label="Close handover" />
          <section className="handover-dialog" role="dialog" aria-modal="true" aria-labelledby="handover-title">
            <header>
              <div>
                <span className="eyebrow">
                  {selectedAsset.id} · {selectedAsset.type}
                </span>
                <h2 id="handover-title">
                  {handoverState === "filled"
                    ? "Review employee details"
                    : handoverState === "scanned"
                      ? "Scan received"
                      : handoverState === "rejected"
                        ? "Handover rejected"
                        : handoverState === "expired"
                          ? "QR expired"
                          : "Open handover"}
                </h2>
              </div>
              <button onClick={() => void closeHandover()} aria-label="Close">
                <Icon name="close" />
              </button>
            </header>

            {handoverState === "waiting" && (
              <div className="waiting-dialog">
                <div className="qr-wrap">
                  <QrCode text={handoverUrl(selectedAsset.id, handover?.token)} size={220} label="Handover QR code" />
                  <div className="countdown" style={{ "--progress": `${seconds / 6}%` } as React.CSSProperties}>
                    <strong>{formatTime(seconds)}</strong>
                    <span>remaining</span>
                  </div>
                </div>
                <div className="waiting-message">
                  <span className="pulse" />
                  <strong>Waiting for the employee to scan</strong>
                  <p>Tell the employee this code. They enter it after scanning.</p>
                  <p
                    style={{ fontSize: 34, letterSpacing: 6, fontWeight: 800, margin: "8px 0 0" }}
                    className="mono"
                    aria-label="Handover code"
                  >
                    {handover?.code}
                  </p>
                </div>
                <div className="dialog-actions">
                  <button
                    className="whatsapp-button"
                    onClick={() => {
                      if (selectedAsset) {
                        const url = handoverUrl(selectedAsset.id, handover?.token);
                        window.open(
                          `https://wa.me/?text=${encodeURIComponent(
                            `Please scan or open this link to receive ${selectedAsset.id}: ${url} . Your code is ${handover?.code}`,
                          )}`,
                          "_blank",
                        );
                      }
                    }}
                  >
                    <Icon name="whatsapp" /> Send link on WhatsApp
                  </button>
                  <button className="secondary-button" disabled={busy} onClick={() => void newQr()}>
                    <Icon name="refresh" /> New QR
                  </button>
                  <button className="text-button" onClick={() => void closeHandover()}>
                    Close handover
                  </button>
                </div>
              </div>
            )}

            {handoverState === "scanned" && (
              <div className="verifying-state">
                <i className="spinner" />
                <h3>Scanned and verifying</h3>
                <p>Employee entered the 6-digit code. Waiting for form submission…</p>
              </div>
            )}

            {handoverState === "filled" && !rejecting && (
              <div className="approval-state">
                <div className="verified-banner">
                  <span>
                    <Icon name="check" />
                  </span>
                  <div>
                    <strong>Form filled and verified</strong>
                    <small>Submitted {employee.time}</small>
                  </div>
                </div>
                <dl>
                  <div>
                    <dt>Name</dt>
                    <dd>{employee.name}</dd>
                  </div>
                  <div>
                    <dt>Employee ID</dt>
                    <dd className="mono">{employee.id}</dd>
                  </div>
                  <div>
                    <dt>Department</dt>
                    <dd>{employee.department}</dd>
                  </div>
                  <div>
                    <dt>Designation</dt>
                    <dd>{employee.designation}</dd>
                  </div>
                  <div>
                    <dt>Mobile</dt>
                    <dd className="mono">{employee.mobile}</dd>
                  </div>
                  <div>
                    <dt>Submitted</dt>
                    <dd>{employee.time}</dd>
                  </div>
                </dl>
                <div className="approve-actions">
                  <button className="secondary-button" disabled={busy} onClick={() => setRejecting(true)}>
                    Reject
                  </button>
                  <button className="primary-button" disabled={busy} onClick={() => void approve()}>
                    <Icon name="check" /> {busy ? "Approving…" : "Approve"}
                  </button>
                </div>
              </div>
            )}

            {handoverState === "filled" && rejecting && (
              <div className="reject-state">
                <button className="back-link" onClick={() => setRejecting(false)}>
                  ← Back to details
                </button>
                <h3>Why are you rejecting this handover?</h3>
                <p>The employee will see this reason and can submit again.</p>
                <label>
                  Reason
                  <textarea
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="Write a clear reason"
                    autoFocus
                  />
                </label>
                <div className="approve-actions">
                  <button className="secondary-button" onClick={() => setRejecting(false)}>
                    Cancel
                  </button>
                  <button
                    className="danger-button"
                    disabled={!reason.trim() || busy}
                    onClick={() => void reject()}
                  >
                    Reject handover
                  </button>
                </div>
              </div>
            )}

            {handoverState === "rejected" && (
              <div className="result-state rejected">
                <span>!</span>
                <h3>Handover rejected</h3>
                <p>The asset remains Available. The employee can correct their details and scan a new QR.</p>
                <button className="primary-button" disabled={busy} onClick={() => void newQr()}>
                  <Icon name="refresh" /> Create new QR
                </button>
                <button className="text-button" onClick={() => void closeHandover()}>
                  Close handover
                </button>
              </div>
            )}

            {handoverState === "expired" && (
              <div className="result-state expired">
                <span>
                  <Icon name="clock" size={30} />
                </span>
                <h3>This QR has expired</h3>
                <p>The asset remains Available. Create a new QR to continue safely.</p>
                <button className="primary-button" disabled={busy} onClick={() => void newQr()}>
                  <Icon name="refresh" /> New QR
                </button>
                <button className="text-button" onClick={() => void closeHandover()}>
                  Close handover
                </button>
              </div>
            )}
          </section>
        </div>
      )}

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
      <IssueContent />
    </OperatorAuthGate>
  );
}
