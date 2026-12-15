import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import logo from "../../assets/hkbk-logo.png";
import OperatorAuthGate, { FetchErrorBanner, OperatorBadge } from "../../components/OperatorAuthGate";
import QrCode from "../../lib/QrCode";
import { apiFetch } from "../../lib/api";
import { appPath, handoverUrl, maskedIdentifier, onHandoverEvent, publicAppUrl, setAssetStatus, useDB, type Asset } from "../../lib/store";

type IconName =
  | "home"
  | "inventory"
  | "handover"
  | "bill"
  | "report"
  | "menu"
  | "close"
  | "search"
  | "sim"
  | "mobile"
  | "arrow"
  | "check"
  | "clock"
  | "refresh"
  | "alert"
  | "phone";

function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    home: <><path d="m3 11 9-8 9 8" /><path d="M5 10v10h14V10M9 20v-6h6v6" /></>,
    inventory: <><path d="M4 5h16v15H4zM7 2h10v3M8 9h8M8 13h8" /></>,
    handover: <><path d="M4 7h11M12 4l3 3-3 3M20 17H9M12 14l-3 3 3 3" /></>,
    bill: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" /></>,
    report: <><path d="M5 20V10M12 20V4M19 20v-7" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
    sim: <><rect x="5" y="2" width="14" height="20" rx="1" /><path d="m9 2 6 6v5H9zM9 17h6" /></>,
    mobile: <><rect x="6" y="2" width="12" height="20" rx="2" /><path d="M10 5h4M11 18h2" /></>,
    arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    refresh: <><path d="M20 7h-6V1M4 17h6v6" /><path d="M20 7a9 9 0 0 0-15-3M4 17a9 9 0 0 0 15 3" /></>,
    alert: <><path d="M12 3 2 21h20z" /><path d="M12 9v5M12 18h.01" /></>,
    phone: <path d="M6 3h4l2 5-3 2c1 3 2 4 5 5l2-3 5 2v4c0 2-2 3-4 3C9 20 4 15 3 7c0-2 1-4 3-4Z" />,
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

type TransferStage = "select" | "release" | "receive" | "review" | "complete";
type RowAsset = {
  id: string;
  type: "SIM" | "Mobile";
  label: string;
  detail: string;
  holder: string;
  holderId?: string;
  employeeCode?: string;
  department: string;
  status: Asset["status"];
};

function StatusChip({ status }: { status: Asset["status"] }) {
  const tone = status === "Available" ? "mint" : status === "Issued" ? "sky" : "pink";
  return (
    <span className={`status-chip ${tone}`}>
      <i />
      {status}
    </span>
  );
}

function toRowAsset(a: Asset): RowAsset {
  return {
    id: a.id,
    type: a.type,
    label: maskedIdentifier(a),
    detail: a.type === "SIM" ? `${a.operator ?? ""} · ${a.plan ?? ""}`.trim() : a.device ?? "Mobile device",
    holder: a.holder?.name ?? a.holderName ?? "—",
    holderId: a.holder?.id ?? a.holderId,
    employeeCode: a.holder?.employeeId,
    department: a.holder?.department ?? a.department ?? "—",
    status: a.status,
  };
}

function transferStepUrl(
  mode: "transfer-release" | "transfer-receive",
  token: string,
  assetId?: string,
): string {
  if (assetId) return handoverUrl(assetId);
  return `${publicAppUrl()}/employee-return-transfer/index.html?mode=${mode}&t=${encodeURIComponent(token)}`;
}

function TransferContent() {
  const db = useDB();
  const [mobileNav, setMobileNav] = useState(false);
  const [mode, setMode] = useState<"Transfer" | "Change status">("Transfer");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<RowAsset | null>(null);
  const [stage, setStage] = useState<TransferStage>("select");
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [releaseInfo, setReleaseInfo] = useState<{ token: string; code: string; expiresAt: string } | null>(null);
  const [receiveInfo, setReceiveInfo] = useState<{
    token: string;
    code: string;
    expiresAt: string;
    submitted?: { name: string; employeeId: string; department: string; designation?: string; mobile: string };
    submittedAt?: string;
  } | null>(null);
  const [releaseTime, setReleaseTime] = useState("");

  const [statusChoice, setStatusChoice] = useState<"Lost" | "Damaged">("Lost");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [holderOpen, setHolderOpen] = useState<RowAsset | null>(null);
  const [holderHistory, setHolderHistory] = useState<Array<{ id: string; action: string; ts: string; details: string; actor: string }>>([]);
  const [toast, setToast] = useState("");

  const allAssets = useMemo(
    () =>
      db.assets
        .map(toRowAsset)
        .filter((asset) =>
          `${asset.id} ${asset.label} ${asset.detail} ${asset.holder}`.toLowerCase().includes(query.toLowerCase()),
        ),
    [db.assets, query],
  );
  const issuedAssets = useMemo(() => allAssets.filter((asset) => asset.status === "Issued"), [allAssets]);

  const pollTransferSession = useCallback(async (id: string) => {
    try {
      const res = await apiFetch<{
        transferSession: { state: string };
        release: { state: string; submittedAt: string | null };
        receive: {
          state: string;
          submitted?: { name: string; employeeId: string; department: string; designation?: string; mobile: string };
          submittedAt: string | null;
        };
      }>(`/transfers/${encodeURIComponent(id)}`);

      if (res.release.submittedAt) {
        setReleaseTime(
          new Date(res.release.submittedAt).toLocaleString("en-IN", { hour: "numeric", minute: "2-digit" }),
        );
      }

      if (res.transferSession.state === "APPROVED") {
        setStage("complete");
        return;
      }
      if (res.receive.state === "FILLED" && res.receive.submitted) {
        setReceiveInfo((cur) =>
          cur
            ? {
                ...cur,
                submitted: res.receive.submitted,
                submittedAt: res.receive.submittedAt ?? undefined,
              }
            : cur,
        );
        setStage("review");
      } else if (res.release.state === "FILLED") {
        setStage("receive");
      }
    } catch {
      // ignore transient poll failures
    }
  }, []);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    return onHandoverEvent(() => {
      if (sessionId && (stage === "release" || stage === "receive")) {
        void pollTransferSession(sessionId);
      }
    });
  }, [sessionId, stage, pollTransferSession]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 3000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function chooseTransfer(asset: RowAsset) {
    setBusy(true);
    try {
      const res = await apiFetch<{
        transferSession: { id: string };
        release: { token: string; code: string; expiresAt: string };
        receive: { token: string; code: string; expiresAt: string };
      }>("/transfers", {
        method: "POST",
        body: JSON.stringify({ assetId: asset.id }),
      });
      setSelected(asset);
      setSessionId(res.transferSession.id);
      setReleaseInfo(res.release);
      setReceiveInfo(res.receive);
      setReleaseTime("");
      setStage("release");
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not open transfer");
    } finally {
      setBusy(false);
    }
  }

  async function approveTransfer() {
    if (!selected || !sessionId) return;
    setBusy(true);
    try {
      await apiFetch(`/transfers/${encodeURIComponent(sessionId)}/approve`, {
        method: "POST",
      });
      setStage("complete");
      auditToast("Transfer approved");
      void db.reload();
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not approve transfer");
    } finally {
      setBusy(false);
    }
  }

  function chooseStatusAsset(asset: RowAsset) {
    setSelected(asset);
    setReason("");
    setConfirmed(false);
    if (asset.status === "Lost") setStatusChoice("Lost");
    if (asset.status === "Damaged") setStatusChoice("Damaged");
  }

  async function changeStatus() {
    if (!selected || !reason.trim() || !confirmed) return;
    setBusy(true);
    try {
      await setAssetStatus(selected.id, statusChoice, reason.trim());
      setSelected({ ...selected, status: statusChoice });
      auditToast(`Asset marked ${statusChoice}`);
      setReason("");
      setConfirmed(false);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not update status");
    } finally {
      setBusy(false);
    }
  }

  async function markAvailable() {
    if (!selected) return;
    setBusy(true);
    try {
      await setAssetStatus(selected.id, "Available", "Marked as Available again");
      setSelected({ ...selected, status: "Available", holder: "—" });
      auditToast("Asset marked Available as a late entry");
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not restore asset");
    } finally {
      setBusy(false);
    }
  }

  async function openHolderDrawer(asset: RowAsset) {
    setHolderOpen(asset);
    setHolderHistory([]);
    try {
      const res = await apiFetch<{
        history: Array<{ id: string; action: string; ts: string; details: string; actor: string }>;
      }>(`/assets/${encodeURIComponent(asset.id)}`);
      setHolderHistory(res.history || []);
    } catch {
      // ignore detail error
    }
  }

  function auditToast(action: string) {
    const time = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" }).format(new Date());
    setToast(`${action}. Recorded at ${time}.`);
  }

  function resetTransfer() {
    setSelected(null);
    setSessionId(null);
    setReleaseInfo(null);
    setReceiveInfo(null);
    setStage("select");
    setQuery("");
  }

  const activeExpires = stage === "release" ? releaseInfo?.expiresAt : receiveInfo?.expiresAt;
  const seconds = activeExpires ? Math.max(0, Math.round((Date.parse(activeExpires) - now) / 1000)) : 0;
  const progress = stage === "select" || stage === "release" ? 1 : 2;
  const timeText = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const newEmp = receiveInfo?.submitted;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
        <div className="brand">
          <img src={logo} alt="HKBK Group of Institutions" />
          <span>SIM Desk</span>
        </div>
        <button className="mobile-close" onClick={() => setMobileNav(false)}>
          <Icon name="close" />
        </button>
        <nav>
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
      {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} />}

      <main>
        <header className="topbar">
          <button className="menu-button" onClick={() => setMobileNav(true)}>
            <Icon name="menu" />
          </button>
          <div className="breadcrumb">Handovers / Transfer and status</div>
          <OperatorBadge />
        </header>
        <div className="page">
          <section className="page-head">
            <div>
              <span>06</span>
              <h1>Transfer and status</h1>
              <p>Move an issued asset or record a status change.</p>
            </div>
          </section>
          <div className="mode-tabs">
            <button
              className={mode === "Transfer" ? "active" : ""}
              onClick={() => {
                setMode("Transfer");
                resetTransfer();
              }}
            >
              Transfer
            </button>
            <button
              className={mode === "Change status" ? "active" : ""}
              onClick={() => {
                setMode("Change status");
                setSelected(null);
                setQuery("");
              }}
            >
              Change status
            </button>
          </div>

          {db.error && <FetchErrorBanner message={db.error} onRetry={() => void db.reload()} />}

          {mode === "Transfer" && (
            <>
              <div className="transfer-progress">
                <div className={progress >= 1 ? "active" : ""}>
                  <span>{stage !== "release" && stage !== "select" ? <Icon name="check" size={18} /> : "1"}</span>
                  <div>
                    <strong>Current holder releases</strong>
                    <small>QR 1</small>
                  </div>
                </div>
                <i />
                <div className={progress >= 2 ? "active" : ""}>
                  <span>{stage === "complete" ? <Icon name="check" size={18} /> : "2"}</span>
                  <div>
                    <strong>New employee receives</strong>
                    <small>QR 2</small>
                  </div>
                </div>
              </div>

              {stage === "select" && (
                <section className="asset-select">
                  <div className="section-copy">
                    <span>Issued assets only</span>
                    <h2>Choose an asset to transfer</h2>
                    <p>The current holder must release it before the new employee can scan.</p>
                  </div>
                  <label className="search-field">
                    <Icon name="search" />
                    <input
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Search inventory ID, number, IMEI or holder"
                    />
                  </label>
                  <div className="asset-list">
                    {db.loading ? (
                      <p style={{ padding: 16 }}>Loading issued assets…</p>
                    ) : issuedAssets.length === 0 ? (
                      <p style={{ padding: 16, color: "#555" }}>No Issued assets available to transfer.</p>
                    ) : (
                      issuedAssets.map((asset) => (
                        <div key={asset.id}>
                          <i>
                            <Icon name={asset.type === "SIM" ? "sim" : "mobile"} />
                          </i>
                          <div>
                            <strong className="mono">{asset.id}</strong>
                            <small>
                              {asset.label} · {asset.detail}
                            </small>
                          </div>
                          <button className="holder-link" onClick={() => void openHolderDrawer(asset)}>
                            {asset.holder}
                          </button>
                          <StatusChip status={asset.status} />
                          <button disabled={busy} className="row-arrow" onClick={() => void chooseTransfer(asset)}>
                            <Icon name="arrow" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </section>
              )}

              {(stage === "release" || stage === "receive") && selected && (
                <section className="qr-stage">
                  <div className="stage-copy">
                    <span>QR {stage === "release" ? "1" : "2"} of 2</span>
                    <h2>
                      {stage === "release"
                        ? `${selected.holder} confirms release`
                        : "New employee scans and fills their form"}
                    </h2>
                    <p>
                      {stage === "release"
                        ? "The current holder confirms on their own phone. The operator enters nothing."
                        : "The new employee supplies their own identity and department details."}
                    </p>
                  </div>
                  <div className="qr-card">
                    <QrCode
                      text={
                        stage === "release" && releaseInfo
                          ? transferStepUrl("transfer-release", releaseInfo.token, selected?.id)
                          : receiveInfo
                            ? transferStepUrl("transfer-receive", receiveInfo.token, selected?.id)
                            : ""
                      }
                      size={220}
                      label={stage === "release" ? "Release QR code" : "Receive QR code"}
                    />
                    <div className="countdown">
                      <strong>{timeText}</strong>
                      <span>remaining</span>
                    </div>
                  </div>
                  <div className="waiting-line">
                    <i />
                    <strong>
                      {stage === "release"
                        ? `Waiting for current holder · Code: ${releaseInfo?.code ?? "—"}`
                        : `Waiting for new employee · Code: ${receiveInfo?.code ?? "—"}`}
                    </strong>
                  </div>
                  <button className="secondary-button" disabled={busy} onClick={() => void chooseTransfer(selected)}>
                    <Icon name="refresh" /> New QR
                  </button>
                </section>
              )}

              {stage === "review" && selected && newEmp && (
                <section className="review-panel">
                  <div className="verified">
                    <span>
                      <Icon name="check" />
                    </span>
                    <div>
                      <strong>Both people have confirmed</strong>
                      <small>Review once, then approve the transfer.</small>
                    </div>
                  </div>
                  <div className="transfer-summary">
                    <div>
                      <span>Asset</span>
                      <strong className="mono">{selected.id}</strong>
                      <small>
                        {selected.label} · {selected.detail}
                      </small>
                    </div>
                    <Icon name="arrow" size={30} />
                    <div>
                      <span>New holder</span>
                      <button onClick={() => void openHolderDrawer({ ...selected, holder: newEmp.name, department: newEmp.department })}>
                        {newEmp.name}
                      </button>
                      <small>
                        {newEmp.employeeId} · {newEmp.department}
                      </small>
                    </div>
                  </div>
                  <dl>
                    <div>
                      <dt>Designation</dt>
                      <dd>{newEmp.designation || "Not given"}</dd>
                    </div>
                    <div>
                      <dt>Mobile</dt>
                      <dd className="mono">{newEmp.mobile}</dd>
                    </div>
                    <div>
                      <dt>Current holder release</dt>
                      <dd>{releaseTime ? `Confirmed at ${releaseTime}` : "Confirmed"}</dd>
                    </div>
                    <div>
                      <dt>New employee form</dt>
                      <dd>
                        {receiveInfo?.submittedAt
                          ? `Verified at ${new Date(receiveInfo.submittedAt).toLocaleTimeString("en-IN", {
                              hour: "numeric",
                              minute: "2-digit",
                            })}`
                          : "Verified"}
                      </dd>
                    </div>
                  </dl>
                  <button className="primary-button approve-transfer" disabled={busy} onClick={() => void approveTransfer()}>
                    <Icon name="check" /> {busy ? "Approving…" : "Approve transfer"}
                  </button>
                </section>
              )}

              {stage === "complete" && selected && (
                <section className="complete-panel">
                  <span className="big-check">
                    <Icon name="check" size={34} />
                  </span>
                  <h2>Transfer complete</h2>
                  <p>
                    {selected.id} is now issued to {newEmp?.name ?? "the new holder"}.
                  </p>
                  <div className="history">
                    <span>Holder history</span>
                    <div className="current">
                      <i />
                      <p>
                        <strong>
                          <button
                            onClick={() =>
                              void openHolderDrawer({
                                ...selected,
                                holder: newEmp?.name ?? "New holder",
                                department: newEmp?.department ?? selected.department,
                              })
                            }
                          >
                            {newEmp?.name ?? "New holder"}
                          </button>
                        </strong>
                        <small>Current holder · active assignment</small>
                      </p>
                    </div>
                    <div>
                      <i />
                      <p>
                        <strong>
                          <button onClick={() => void openHolderDrawer(selected)}>{selected.holder}</button>
                        </strong>
                        <small>Previous holder · release confirmed</small>
                      </p>
                    </div>
                  </div>
                  <button className="secondary-button" onClick={resetTransfer}>
                    Transfer another
                  </button>
                </section>
              )}
            </>
          )}

          {mode === "Change status" && (
            <section className="status-layout">
              <div className="status-assets">
                <div className="section-copy">
                  <span>Step 1</span>
                  <h2>Choose an asset</h2>
                </div>
                <label className="search-field">
                  <Icon name="search" />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search ID, number, IMEI or holder"
                  />
                </label>
                <div className="compact-list">
                  {allAssets.map((asset) => (
                    <button
                      className={selected?.id === asset.id ? "selected" : ""}
                      onClick={() => chooseStatusAsset(asset)}
                      key={asset.id}
                    >
                      <Icon name={asset.type === "SIM" ? "sim" : "mobile"} />
                      <div>
                        <strong className="mono">{asset.id}</strong>
                        <small>
                          {asset.label} · {asset.holder}
                        </small>
                      </div>
                      <StatusChip status={asset.status} />
                    </button>
                  ))}
                </div>
              </div>
              <div className="status-form">
                {!selected ? (
                  <div className="form-empty">
                    <Icon name="arrow" size={30} />
                    <strong>Select an asset to continue</strong>
                  </div>
                ) : (
                  <>
                    <div className="selected-asset">
                      <span>Selected asset</span>
                      <strong className="mono">{selected.id}</strong>
                      <small>
                        {selected.label} · {selected.detail}
                      </small>
                    </div>
                    {(selected.status === "Lost" || selected.status === "Damaged") && (
                      <div className="found-card">
                        <div>
                          <span>
                            <Icon name="refresh" />
                          </span>
                          <div>
                            <strong>Found this asset?</strong>
                            <p>Restore it as a late entry with today’s date.</p>
                          </div>
                        </div>
                        <button className="available-button" disabled={busy} onClick={() => void markAvailable()}>
                          Mark as Available again
                        </button>
                      </div>
                    )}
                    <span className="control-label">Change status to</span>
                    <div className="status-choice">
                      <button
                        className={statusChoice === "Lost" ? "active" : ""}
                        onClick={() => setStatusChoice("Lost")}
                      >
                        Lost
                      </button>
                      <button
                        className={statusChoice === "Damaged" ? "active" : ""}
                        onClick={() => setStatusChoice("Damaged")}
                      >
                        Damaged
                      </button>
                    </div>
                    <label className="reason-field">
                      Reason
                      <textarea
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        placeholder={`Explain why this asset is ${statusChoice.toLowerCase()}`}
                      />
                    </label>
                    <label className="confirm-check">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        onChange={(event) => setConfirmed(event.target.checked)}
                      />
                      <span />
                      <p>I confirm this status is correct and should be recorded in the asset history.</p>
                    </label>
                    <button
                      className="danger-button"
                      disabled={busy || !reason.trim() || !confirmed}
                      onClick={() => void changeStatus()}
                    >
                      Mark as {statusChoice}
                    </button>
                  </>
                )}
              </div>
            </section>
          )}
        </div>
      </main>

      {holderOpen && (
        <>
          <button className="drawer-scrim" onClick={() => setHolderOpen(null)} />
          <aside className="employee-drawer">
            <header>
              <div>
                <span className="eyebrow">Employee</span>
                <h2>{holderOpen.holder}</h2>
                <p>{holderOpen.department}</p>
              </div>
              <button onClick={() => setHolderOpen(null)}>
                <Icon name="close" />
              </button>
            </header>
            <div className="employee-id">
              <span>
                {holderOpen.holder
                  .split(" ")
                  .map((part) => part[0])
                  .join("")
                  .slice(0, 2)}
              </span>
              <div>
                <strong>{holderOpen.employeeCode || "—"}</strong>
                <small>{holderOpen.department}</small>
              </div>
            </div>
            <section>
              <span className="drawer-label">Currently held</span>
              <div className="held-item">
                <Icon name={holderOpen.type === "SIM" ? "sim" : "mobile"} />
                <div>
                  <strong className="mono">{holderOpen.id}</strong>
                  <small>
                    {holderOpen.label} · {holderOpen.detail}
                  </small>
                </div>
                <StatusChip status="Issued" />
              </div>
            </section>
            <section className="employee-history">
              <span className="drawer-label">History</span>
              {holderHistory.slice(0, 4).map((h) => (
                <div key={h.id}>
                  <i />
                  <p>
                    <strong>{h.action}</strong>
                    <small>
                      {new Date(h.ts).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })} ·{" "}
                      {h.actor}
                    </small>
                  </p>
                </div>
              ))}
              {holderHistory.length === 0 && (
                <div>
                  <i />
                  <p>
                    <strong>No recent events</strong>
                  </p>
                </div>
              )}
            </section>
            <div className="drawer-actions">
              <button
                onClick={async () => {
                  try {
                    await apiFetch(`/assets/${encodeURIComponent(holderOpen.id)}/chase`, {
                      method: "POST",
                      body: JSON.stringify({ mode: "resend", note: "Chased from transfer drawer" }),
                    });
                    auditToast(`Reminder sent to ${holderOpen.holder}`);
                    setHolderOpen(null);
                  } catch (err) {
                    setToast(err instanceof Error ? err.message : "Could not send reminder");
                  }
                }}
              >
                <Icon name="phone" /> Chase
              </button>
              <button
                className="primary-button"
                onClick={() =>
                  window.location.assign(
                    appPath(
                      `/handovers/return/index.html${
                        holderOpen.holderId ? `?employee=${encodeURIComponent(holderOpen.holderId)}` : ""
                      }`,
                    ),
                  )
                }
              >
                <Icon name="handover" /> Return
              </button>
            </div>
          </aside>
        </>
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
      <TransferContent />
    </OperatorAuthGate>
  );
}
