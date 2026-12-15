import { useCallback, useEffect, useState } from "react";
import { apiFetch, type HandoverSsePayload } from "./api";

export type AssetType = "SIM" | "Mobile";
export type AssetStatus = "Available" | "Issued" | "Inactive" | "Lost" | "Damaged";

export type Asset = {
  id: string;
  type: AssetType;
  number?: string;
  iccid?: string;
  operator?: string;
  plan?: string;
  charge?: number;
  device?: string;
  imei?: string;
  serial?: string;
  purchaseDate?: string;
  status: AssetStatus;
  department?: string;
  holderId?: string;
  holderName?: string;
  issuedAt?: string;
  dueDate?: string;
  registeredAt: string;
  holder?: {
    id: string;
    name: string;
    employeeId: string;
    department: string;
    designation?: string;
    mobile: string;
  } | null;
};

export type Person = {
  id: string;
  name: string;
  employeeId: string;
  department: string;
  designation?: string;
  mobile: string;
};

export type LogEntry = {
  id: string;
  ts: string;
  action: string;
  asset: string;
  details: string;
  who: string;
};

export type HandoverState =
  | "waiting"
  | "scanned"
  | "filled"
  | "approved"
  | "rejected"
  | "expired"
  | "closed";

export type Handover = {
  token: string;
  id?: string;
  assetId: string;
  kind: "Issue" | "Return";
  code: string;
  state: HandoverState;
  attempts: number;
  createdAt: string;
  expiresAt: string;
  submittedAt?: string;
  submitted?: Omit<Person, "id">;
  person?: Omit<Person, "id">;
  rejectReason?: string;
  approvedAt?: string;
  closedBy?: "operator" | "expired";
  asset?: Asset;
};

export type DB = {
  assets: Asset[];
  people: Person[];
  handovers: Handover[];
  log: LogEntry[];
};

export const DEV_DATA_TOOLS_ENABLED = Boolean(
  import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEV_DATA_TOOLS === "true",
);

const cacheListeners = new Set<() => void>();
const eventListeners = new Set<(event: HandoverSsePayload) => void>();
const openedCodeCache = new Map<string, string>();
const revealedCache = new Map<
  string,
  { number: string | null; iccid: string | null; imei: string | null; serial: string | null }
>();

let cachedDB: DB = {
  assets: [],
  people: [],
  handovers: [],
  log: [],
};

export function emitStoreRefresh(): void {
  for (const listener of cacheListeners) {
    listener();
  }
}

export function emitHandoverEvent(event: HandoverSsePayload): void {
  for (const listener of eventListeners) {
    listener(event);
  }
  emitStoreRefresh();
}

export function onHandoverEvent(listener: (event: HandoverSsePayload) => void): () => void {
  eventListeners.add(listener);
  return () => {
    eventListeners.delete(listener);
  };
}

export function normalizeBackendAssetType(raw: unknown): AssetType {
  const s = String(raw ?? "").toUpperCase();
  return s === "MOBILE" ? "Mobile" : "SIM";
}

export function normalizeBackendAssetStatus(raw: unknown): AssetStatus {
  const s = String(raw ?? "").toUpperCase();
  if (s === "ISSUED") return "Issued";
  if (s === "INACTIVE") return "Inactive";
  if (s === "LOST") return "Lost";
  if (s === "DAMAGED") return "Damaged";
  return "Available";
}

export function normalizeBackendHandoverState(raw: unknown): HandoverState {
  const s = String(raw ?? "").toUpperCase();
  if (s === "SCANNED") return "scanned";
  if (s === "FILLED") return "filled";
  if (s === "APPROVED") return "approved";
  if (s === "REJECTED") return "rejected";
  if (s === "EXPIRED") return "expired";
  if (s === "CLOSED" || s === "LOCKED") return "closed";
  return "waiting";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normalizeBackendAsset(raw: any): Asset {
  const holder = raw.holder
    ? {
        id: String(raw.holder.id),
        name: String(raw.holder.name),
        employeeId: String(raw.holder.employeeId),
        department: String(raw.holder.department),
        designation: raw.holder.designation ? String(raw.holder.designation) : undefined,
        mobile: String(raw.holder.mobile ?? ""),
      }
    : null;
  return {
    id: String(raw.id),
    type: normalizeBackendAssetType(raw.type),
    number: raw.number ? String(raw.number) : undefined,
    iccid: raw.iccid ? String(raw.iccid) : undefined,
    operator: raw.operator ? String(raw.operator) : undefined,
    plan: raw.plan ? String(raw.plan) : undefined,
    charge: raw.charge !== null && raw.charge !== undefined ? Number(raw.charge) : undefined,
    device: raw.device ? String(raw.device) : undefined,
    imei: raw.imei ? String(raw.imei) : undefined,
    serial: raw.serial ? String(raw.serial) : undefined,
    purchaseDate: raw.purchaseDate ? String(raw.purchaseDate) : undefined,
    status: normalizeBackendAssetStatus(raw.status),
    department: raw.department ? String(raw.department) : holder?.department,
    holderId: raw.holderId ? String(raw.holderId) : holder?.id,
    holderName: holder?.name,
    issuedAt: raw.issuedAt ? String(raw.issuedAt) : undefined,
    dueDate: raw.dueDate ? String(raw.dueDate) : undefined,
    registeredAt: raw.registeredAt ? String(raw.registeredAt) : new Date().toISOString(),
    holder,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normalizeBackendHandover(raw: any): Handover {
  const token = String(raw.token);
  if (raw.code && typeof raw.code === "string" && !raw.code.includes("•")) {
    openedCodeCache.set(token, raw.code);
  }
  const rawPerson = raw.submitted ?? raw.person;
  const submitted = rawPerson
    ? {
        name: String(rawPerson.name ?? ""),
        employeeId: String(rawPerson.employeeId ?? ""),
        department: String(rawPerson.department ?? ""),
        designation: rawPerson.designation ? String(rawPerson.designation) : undefined,
        mobile: String(rawPerson.mobile ?? ""),
      }
    : undefined;
  return {
    id: raw.id ? String(raw.id) : undefined,
    token,
    assetId: String(raw.assetId),
    kind: String(raw.kind ?? "ISSUE").toUpperCase() === "RETURN" ? "Return" : "Issue",
    code: raw.code ? String(raw.code) : (openedCodeCache.get(token) ?? "••••••"),
    state: normalizeBackendHandoverState(raw.state),
    attempts: Number(raw.attempts ?? 0),
    createdAt: raw.createdAt ? String(raw.createdAt) : new Date().toISOString(),
    expiresAt: raw.expiresAt ? String(raw.expiresAt) : new Date().toISOString(),
    submittedAt: raw.submittedAt ? String(raw.submittedAt) : undefined,
    submitted,
    person: submitted,
    rejectReason: raw.rejectReason ? String(raw.rejectReason) : undefined,
    approvedAt: raw.approvedAt ? String(raw.approvedAt) : undefined,
    closedBy:
      normalizeBackendHandoverState(raw.state) === "expired"
        ? "expired"
        : normalizeBackendHandoverState(raw.state) === "closed"
          ? "operator"
          : undefined,
    asset: raw.asset ? normalizeBackendAsset(raw.asset) : undefined,
  };
}

export async function refreshDB(options?: { includeLog?: boolean }): Promise<DB> {
  const [assetsRes, handoversRes, employeesRes, activityRes] = await Promise.all([
    apiFetch<{ assets: unknown[] }>("/assets?limit=200"),
    apiFetch<{ handovers: unknown[] }>("/handovers?open=true"),
    apiFetch<{ employees: Array<Record<string, unknown>> }>("/employees"),
    options?.includeLog
      ? apiFetch<{ entries: LogEntry[] }>("/activity?limit=200")
      : Promise.resolve<{ entries: LogEntry[] }>({ entries: cachedDB.log }),
  ]);

  const next: DB = {
    assets: (assetsRes.assets || []).map(normalizeBackendAsset),
    people: (employeesRes.employees || []).map((e) => ({
      id: String(e.id),
      name: String(e.name ?? ""),
      employeeId: String(e.employeeId ?? ""),
      department: String(e.department ?? ""),
      designation: e.designation ? String(e.designation) : undefined,
      mobile: String(e.mobile ?? ""),
    })),
    handovers: (handoversRes.handovers || []).map(normalizeBackendHandover),
    log: activityRes.entries ?? cachedDB.log,
  };
  cachedDB = next;
  return next;
}

export function getDB(): DB {
  return cachedDB;
}

export function useDB(options?: { includeLog?: boolean }): DB & {
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
} {
  const [db, setDb] = useState<DB>(cachedDB);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const includeLog = options?.includeLog ?? false;

  const reload = useCallback(async () => {
    setError(null);
    try {
      const next = await refreshDB({ includeLog });
      setDb(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load SIM Desk data.");
    } finally {
      setLoading(false);
    }
  }, [includeLog]);

  useEffect(() => {
    void reload();
    const fn = () => {
      void reload();
    };
    cacheListeners.add(fn);
    return () => {
      cacheListeners.delete(fn);
    };
  }, [reload]);

  return {
    ...db,
    loading,
    error,
    reload,
  };
}

export function fmtNumber(n?: string): string {
  if (!n) return "";
  if (n.includes("•")) return n;
  const d = n.replace(/\D/g, "");
  return d.length === 10 ? `${d.slice(0, 5)} ${d.slice(5)}` : n;
}

export function maskNumber(n?: string): string {
  if (!n) return "";
  if (n.includes("•")) return n;
  const d = n.replace(/\D/g, "");
  return d.length === 10 ? `${d.slice(0, 5)} ••• ${d.slice(7)}` : n;
}

export function maskImei(i?: string): string {
  if (!i) return "";
  if (i.includes("•")) return i;
  return i.length >= 10 ? `${i.slice(0, 6)}•••••${i.slice(-4)}` : i;
}

export function rupees(n?: number): string {
  return n === undefined || n === null ? "—" : `₹${n.toLocaleString("en-IN")}`;
}

export function identifier(a: Asset, reveal = false): string {
  if (reveal) {
    const rev = revealedCache.get(a.id);
    if (rev) {
      return a.type === "SIM" ? fmtNumber(rev.number ?? a.number) : (rev.imei ?? a.imei ?? a.serial ?? a.id);
    }
  }
  return a.type === "SIM" ? maskNumber(a.number) : maskImei(a.imei) || a.serial || a.id;
}

export function maskedIdentifier(a: Asset): string {
  return a.type === "SIM" ? maskNumber(a.number) : maskImei(a.imei);
}

export function assetLabel(a: Asset): string {
  return a.type === "SIM" ? `${a.operator || "SIM"} ${a.plan || ""}`.trim() : a.device || "Mobile device";
}

export function personOf(db: DB, a: Asset): Person | undefined {
  if (a.holder) {
    return {
      id: a.holder.id,
      name: a.holder.name,
      employeeId: a.holder.employeeId,
      department: a.holder.department,
      designation: a.holder.designation,
      mobile: a.holder.mobile,
    };
  }
  return a.holderId ? db.people.find((p) => p.id === a.holderId) : undefined;
}

export function holderName(db: DB, a: Asset): string {
  return a.holder?.name ?? a.holderName ?? personOf(db, a)?.name ?? "—";
}

export function effectiveDepartment(db: DB, a: Asset): string {
  return a.holder?.department ?? personOf(db, a)?.department ?? a.department ?? "—";
}

export function appPath(p: string): string {
  return p.startsWith("/") ? p : `/${p}`;
}

export function publicAppUrl(): string {
  const configured = (import.meta.env.VITE_PUBLIC_APP_URL ?? "").trim().replace(/\/$/, "");
  if (configured) return configured;
  if (import.meta.env.DEV) return "http://localhost:8443";
  throw new Error("VITE_PUBLIC_APP_URL is required");
}

export function handoverUrl(assetId: string, _token?: string): string {
  return `${publicAppUrl()}/s/${encodeURIComponent(assetId)}`;
}

export async function logAction(
  action: string,
  asset: string,
  details: string,
  _who = "Operator",
): Promise<void> {
  await apiFetch("/activity", {
    method: "POST",
    body: JSON.stringify({ action, asset, details }),
  });
  emitStoreRefresh();
}

export async function isDuplicate(
  field: "number" | "iccid" | "imei",
  value: string,
): Promise<string | undefined> {
  const clean = value.replace(/\D/g, "");
  if (!clean) return undefined;
  const res = await apiFetch<{ duplicate: boolean; asset: { id: string } | null }>(
    `/assets/duplicate-check?field=${encodeURIComponent(field)}&value=${encodeURIComponent(clean)}`,
  );
  return res.duplicate && res.asset ? res.asset.id : undefined;
}

export type RegisterInput =
  | {
      type: "SIM";
      number: string;
      iccid: string;
      operator: string;
      plan: string;
      charge: number;
      registrationDate: string;
      status: "Available" | "Inactive";
      department?: string;
    }
  | {
      type: "Mobile";
      device: string;
      imei: string;
      serial: string;
      purchaseDate: string;
      charge?: number;
      status: "Available" | "Inactive";
      department?: string;
    };

export async function registerAsset(input: RegisterInput): Promise<Asset> {
  const res = await apiFetch<{ ok: boolean; asset: unknown }>("/assets", {
    method: "POST",
    body: JSON.stringify({
      ...input,
      status: input.status.toUpperCase(),
    }),
  });
  const asset = normalizeBackendAsset(res.asset);
  emitStoreRefresh();
  return asset;
}

export async function revealAsset(id: string): Promise<{
  assetId: string;
  number: string | null;
  iccid: string | null;
  imei: string | null;
  serial: string | null;
}> {
  const res = await apiFetch<{
    assetId: string;
    number: string | null;
    iccid: string | null;
    imei: string | null;
    serial: string | null;
  }>(`/assets/${encodeURIComponent(id)}/reveal`, {
    method: "POST",
  });
  revealedCache.set(id, {
    number: res.number,
    iccid: res.iccid,
    imei: res.imei,
    serial: res.serial,
  });
  return res;
}

export async function setAssetStatus(id: string, status: AssetStatus, reason?: string): Promise<Asset> {
  const res = await apiFetch<{ ok: boolean; asset: unknown }>(
    `/assets/${encodeURIComponent(id)}/status`,
    {
      method: "PATCH",
      body: JSON.stringify({ status, reason }),
    },
  );
  emitStoreRefresh();
  return normalizeBackendAsset(res.asset);
}

export async function recordReturn(
  id: string,
  condition: "Good" | "Damaged",
  note?: string,
): Promise<Asset> {
  const res = await apiFetch<{ ok: boolean; asset: unknown }>(
    `/assets/${encodeURIComponent(id)}/return`,
    {
      method: "POST",
      body: JSON.stringify({ condition, note }),
    },
  );
  emitStoreRefresh();
  return normalizeBackendAsset(res.asset);
}

export function handoverMinutes(h: Handover): number {
  return Math.max(1, Math.round((Date.parse(h.expiresAt) - Date.parse(h.createdAt)) / 60000));
}

export function liveState(h: Handover, now = Date.now()): HandoverState {
  if (h.state === "waiting" || h.state === "scanned" || h.state === "filled") {
    if (Date.parse(h.expiresAt) <= now) return "expired";
  }
  return h.state;
}

export function isOpen(h: Handover, now = Date.now()): boolean {
  const s = liveState(h, now);
  return s === "waiting" || s === "scanned" || s === "filled";
}

export function openHandoverFor(dbOrAssetId: DB | string, assetIdArg?: string): Handover | undefined {
  const db = typeof dbOrAssetId === "string" ? cachedDB : dbOrAssetId;
  const assetId = typeof dbOrAssetId === "string" ? dbOrAssetId : (assetIdArg ?? "");
  return db.handovers.find((h) => h.assetId === assetId && isOpen(h));
}

export async function openHandover(
  assetId: string,
  kind: "Issue" | "Return" = "Issue",
): Promise<Handover> {
  const res = await apiFetch<{ token: string; code: string; handover: Record<string, unknown> }>(
    "/handovers",
    {
      method: "POST",
      body: JSON.stringify({
        assetId,
        kind: kind.toUpperCase(),
      }),
    },
  );
  const h = normalizeBackendHandover({ ...res.handover, token: res.token, code: res.code });
  emitStoreRefresh();
  return h;
}

export async function closeHandover(token: string, _byOperator = true): Promise<void> {
  await apiFetch(`/handovers/${encodeURIComponent(token)}/close`, {
    method: "POST",
  });
  emitStoreRefresh();
}

export async function verifyCode(assetId: string, code: string): Promise<Handover> {
  const cleanCode = code.replace(/\D/g, "");
  const res = await apiFetch<{ ok: boolean; token: string }>("/public/handovers/verify", {
    method: "POST",
    public: true,
    body: JSON.stringify({ assetId, code: cleanCode }),
  });
  const h = await handoverByToken(res.token);
  if (!h) {
    throw new Error("Handover could not be loaded.");
  }
  return h;
}

export function latestHandover(dbOrAssetId: DB | string, assetIdOrDb?: string | DB): Handover | undefined {
  const db = typeof dbOrAssetId === "string" ? (typeof assetIdOrDb === "object" && assetIdOrDb ? assetIdOrDb : cachedDB) : dbOrAssetId;
  const assetId = typeof dbOrAssetId === "string" ? dbOrAssetId : (typeof assetIdOrDb === "string" ? assetIdOrDb : "");
  return db.handovers.find((h) => h.assetId === assetId);
}

export async function handoverByToken(token: string): Promise<Handover | undefined> {
  if (!token) return undefined;
  const res = await apiFetch<Record<string, unknown>>(
    `/public/handovers/${encodeURIComponent(token)}`,
    { public: true },
  );
  const raw = (res.handover as Record<string, unknown> | undefined) ?? res;
  return normalizeBackendHandover(raw);
}

export async function submitEmployee(token: string, emp: Omit<Person, "id">): Promise<Handover> {
  const res = await apiFetch<Record<string, unknown>>(
    `/public/handovers/${encodeURIComponent(token)}/submit`,
    {
      method: "POST",
      public: true,
      body: JSON.stringify(emp),
    },
  );
  const raw = (res.handover as Record<string, unknown> | undefined) ?? res;
  return normalizeBackendHandover(raw);
}

export async function approveHandover(token: string): Promise<Asset | undefined> {
  const res = await apiFetch<{ ok: boolean; asset: unknown }>(
    `/handovers/${encodeURIComponent(token)}/approve`,
    {
      method: "POST",
    },
  );
  emitStoreRefresh();
  return res.asset ? normalizeBackendAsset(res.asset) : undefined;
}

export async function rejectHandover(token: string, reason: string): Promise<Handover | undefined> {
  const res = await apiFetch<{ ok: boolean; handover: Record<string, unknown> }>(
    `/handovers/${encodeURIComponent(token)}/reject`,
    {
      method: "POST",
      body: JSON.stringify({ reason }),
    },
  );
  emitStoreRefresh();
  return normalizeBackendHandover(res.handover);
}

export async function startFresh(): Promise<void> {
  if (!DEV_DATA_TOOLS_ENABLED) {
    throw new Error("Resetting data is disabled outside local development mode.");
  }
  await refreshDB();
  emitStoreRefresh();
}

export async function loadSample(): Promise<void> {
  if (!DEV_DATA_TOOLS_ENABLED) {
    throw new Error("Loading sample data is disabled outside local development mode.");
  }
  await refreshDB();
  emitStoreRefresh();
}

export function summary(input: DB | Asset[]) {
  const assets = Array.isArray(input) ? input : input.assets;
  const handovers = Array.isArray(input) ? [] : input.handovers;
  const now = Date.now();
  const total = assets.length;
  const available = assets.filter((a) => a.status === "Available").length;
  const issued = assets.filter((a) => a.status === "Issued").length;
  const lost = assets.filter((a) => a.status === "Lost").length;
  const damaged = assets.filter((a) => a.status === "Damaged").length;
  const bad = lost + damaged;
  const inactive = assets.filter((a) => a.status === "Inactive").length;
  const sims = assets.filter((a) => a.type === "SIM").length;
  const mobiles = assets.filter((a) => a.type === "Mobile").length;
  const simPct = total ? Math.round((sims / total) * 100) : 0;
  const overdue = assets.filter(
    (a) => a.status === "Issued" && a.dueDate && Date.parse(a.dueDate) < now,
  );
  const waiting = handovers.filter((h) => liveState(h, now) === "filled");
  return {
    total,
    available,
    issued,
    lost,
    damaged,
    bad,
    inactive,
    sims,
    mobiles,
    simPct,
    mobPct: total ? 100 - simPct : 0,
    overdue,
    waiting,
  };
}
