import { useSyncExternalStore } from "react";

export type AssetType = "SIM" | "Mobile";
export type AssetStatus = "Available" | "Issued" | "Inactive" | "Lost" | "Damaged";
export type Asset = {
  id: string;
  type: AssetType;
  status: AssetStatus;
  registeredAt: string;
  number?: string;
  iccid?: string;
  operator?: string;
  plan?: string;
  charge?: number;
  device?: string;
  imei?: string;
  serial?: string;
  purchaseDate?: string;
  department?: string;
  holderId?: string | null;
  issuedAt?: string;
  dueDate?: string;
};
export type Person = { id: string; name: string; employeeId: string; department: string; designation?: string; mobile: string };
export type LogEntry = { id: string; ts: string; action: string; asset: string; details: string; who: string };
export type HandoverState = "waiting" | "scanned" | "filled" | "approved" | "rejected" | "expired" | "closed";
export type Handover = {
  token: string; assetId: string; kind: "issue" | "return"; code: string; state: HandoverState;
  createdAt: string; expiresAt: string; submittedAt?: string; person?: Omit<Person, "id">; reason?: string;
};
export type DB = { assets: Asset[]; people: Person[]; log: LogEntry[]; handovers: Handover[]; seq: { SIM: number; Mobile: number } };

const KEY = "simdesk.db.v1";
const OPERATOR = "Operator desk";
const DAY = 86400000;

const iso = (ms: number) => new Date(ms).toISOString();
const rid = (n = 8) => Array.from(crypto.getRandomValues(new Uint8Array(n))).map((b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");

function seedDB(): DB {
  const now = Date.now();
  const people: Person[] = [
    { id: "P1", name: "Dr. Narayanaswamy Krishnamurthy", employeeId: "HKBK-EMP-00112", department: "Degree", designation: "Principal", mobile: "9900814738" },
    { id: "P2", name: "Rohit Gopalkrishna", employeeId: "HKBK-EMP-01842", department: "B.Tech", designation: "Assistant Professor", mobile: "7019254084" },
    { id: "P3", name: "Sanjana Krishnamurthy", employeeId: "HKBK-EMP-00977", department: "MBA", designation: "Lecturer", mobile: "8073149552" },
    { id: "P4", name: "Ananya Venkatesh", employeeId: "HKBK-EMP-01310", department: "PU", designation: "Lecturer", mobile: "9448100123" },
  ];
  const a = (o: Partial<Asset> & Pick<Asset, "id" | "type" | "status">, d: number): Asset => ({ registeredAt: iso(now - d * DAY), ...o });
  const assets: Asset[] = [
    a({ id: "SIM-0421", type: "SIM", status: "Available", number: "9845018201", iccid: "89911012000032000421", operator: "Airtel", plan: "Campus 299", charge: 299, department: "B.Tech" }, 160),
    a({ id: "SIM-0419", type: "SIM", status: "Issued", number: "9900814738", iccid: "89911012000032000419", operator: "Airtel", plan: "Education 399", charge: 399, department: "Degree", holderId: "P1", issuedAt: iso(now - 40 * DAY), dueDate: iso(now + 20 * DAY) }, 170),
    a({ id: "SIM-0398", type: "SIM", status: "Issued", number: "7019254084", iccid: "89911012000032000398", operator: "Jio", plan: "Campus 299", charge: 299, department: "B.Tech", holderId: "P2", issuedAt: iso(now - 60 * DAY), dueDate: iso(now - 4 * DAY) }, 200),
    a({ id: "SIM-0381", type: "SIM", status: "Inactive", number: "8073149552", iccid: "89911012000032000381", operator: "Vi", plan: "Paused", charge: 0, department: "MBA", holderId: "P3" }, 260),
    a({ id: "SIM-0362", type: "SIM", status: "Lost", number: "6362038917", iccid: "89911012000032000362", operator: "BSNL", plan: "Institution 349", charge: 349, department: "B.Tech" }, 300),
    a({ id: "SIM-0347", type: "SIM", status: "Available", number: "8884792160", iccid: "89911012000032000347", operator: "Airtel", plan: "Unlimited 249", charge: 249, department: "BBA" }, 320),
    a({ id: "SIM-0042", type: "SIM", status: "Available", number: "9845018142", iccid: "89911012000032000042", operator: "Jio", plan: "Campus 399", charge: 399 }, 30),
    a({ id: "SIM-0038", type: "SIM", status: "Available", number: "9900814901", iccid: "89911012000032000038", operator: "Airtel", plan: "Education 299", charge: 299 }, 28),
    a({ id: "SIM-0035", type: "SIM", status: "Available", number: "7019254211", iccid: "89911012000032000035", operator: "Vi", plan: "Unlimited 349", charge: 349 }, 25),
    a({ id: "SIM-0029", type: "SIM", status: "Available", number: "8073149077", iccid: "89911012000032000029", operator: "BSNL", plan: "Institution 199", charge: 199 }, 20),
    a({ id: "MOB-0192", type: "Mobile", status: "Damaged", device: "Samsung Galaxy A55 5G", imei: "356938035642841", serial: "R58W31ABC2X", purchaseDate: "2025-07-04", charge: 18900, department: "PU", holderId: "P4" }, 160),
    a({ id: "MOB-0184", type: "Mobile", status: "Available", device: "Motorola Edge 50 Fusion", imei: "862349045671078", purchaseDate: "2026-03-12", charge: 22999 }, 60),
    a({ id: "MOB-0177", type: "Mobile", status: "Available", device: "Nothing Phone (2a)", imei: "359201067893462", purchaseDate: "2026-04-02", charge: 23999 }, 50),
  ];
  const log: LogEntry[] = assets.slice().reverse().map((x, i) => ({
    id: "L" + i, ts: x.registeredAt, action: x.type === "SIM" ? "SIM created" : "Mobile registered", asset: x.id,
    details: x.type === "SIM" ? `${x.operator} ${x.plan}` : x.device || "", who: "Admin office",
  }));
  return { assets, people, log, handovers: [], seq: { SIM: 421, Mobile: 192 } };
}

function load(): DB {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as DB;
  } catch { /* fall through */ }
  const db = seedDB();
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* private mode */ }
  return db;
}

let db: DB = load();
const listeners = new Set<() => void>();
function commit(next: DB) {
  db = next;
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    db = load();
    listeners.forEach((l) => l());
  });
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useDB = () => useSyncExternalStore(subscribe, () => db);
export const getDB = () => db;

/* ---------- formatting ---------- */
export const fmtNumber = (n = "") => (n.length === 10 ? `${n.slice(0, 5)} ${n.slice(5)}` : n);
export const maskNumber = (n = "") => (n.length === 10 ? `${n.slice(0, 5)} ••• ${n.slice(7)}` : n);
export const maskImei = (n = "") => (n.length === 15 ? `${n.slice(0, 6)}•••••${n.slice(11)}` : n);
export const rupees = (n?: number) => `₹${(n ?? 0).toLocaleString("en-IN")}`;
export const identifier = (a: Asset) => (a.type === "SIM" ? fmtNumber(a.number) : a.imei || "");
export const maskedIdentifier = (a: Asset) => (a.type === "SIM" ? maskNumber(a.number) : maskImei(a.imei));
export const assetLabel = (a: Asset) => (a.type === "SIM" ? `${a.operator ?? ""} ${a.plan ?? ""}`.trim() : a.device || "");
export const personOf = (d: DB, a: Asset) => d.people.find((p) => p.id === a.holderId);
export const holderName = (d: DB, a: Asset) => personOf(d, a)?.name ?? "—";
export const effectiveDepartment = (d: DB, a: Asset) => personOf(d, a)?.department ?? a.department ?? "—";
export const appPath = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;
export const publicAppUrl = () => {
  const configured = (import.meta.env.VITE_PUBLIC_APP_URL ?? "").trim().replace(/\/$/, "");
  if (configured) return configured;
  if (import.meta.env.DEV) return "http://localhost:8443";
  throw new Error("VITE_PUBLIC_APP_URL is required");
};
export const handoverUrl = (assetId: string) =>
  `${publicAppUrl()}/s/${encodeURIComponent(assetId)}`;

/* ---------- log ---------- */
function withLog(d: DB, action: string, asset: string, details: string, who = OPERATOR): DB {
  const entry: LogEntry = { id: "L" + Date.now() + rid(3), ts: iso(Date.now()), action, asset, details, who };
  return { ...d, log: [entry, ...d.log] };
}

export function logAction(action: string, asset: string, details: string) { commit(withLog(db, action, asset, details)); }

/* ---------- assets ---------- */
export function isDuplicate(field: "number" | "iccid" | "imei", value: string): Asset | undefined {
  if (!value) return undefined;
  return db.assets.find((a) => a[field] === value);
}

export type RegisterInput =
  | { type: "SIM"; number: string; iccid: string; operator: string; plan: string; charge: number; registrationDate: string; status: AssetStatus }
  | { type: "Mobile"; device: string; imei: string; serial?: string; purchaseDate: string; status: AssetStatus };

export function registerAsset(input: RegisterInput): { ok: true; asset: Asset } | { ok: false; error: string } {
  if (input.type === "SIM") {
    if (isDuplicate("iccid", input.iccid)) return { ok: false, error: "This ICCID is already registered." };
    if (isDuplicate("number", input.number)) return { ok: false, error: "This number is already registered." };
  } else if (isDuplicate("imei", input.imei)) return { ok: false, error: "This IMEI is already registered." };
  const seq = { ...db.seq, [input.type]: db.seq[input.type] + 1 };
  const id = `${input.type === "SIM" ? "SIM" : "MOB"}-${String(seq[input.type]).padStart(4, "0")}`;
  const asset: Asset = input.type === "SIM"
    ? { id, type: "SIM", status: input.status, registeredAt: new Date(input.registrationDate + "T09:00:00").toISOString(), number: input.number, iccid: input.iccid, operator: input.operator, plan: input.plan, charge: input.charge }
    : { id, type: "Mobile", status: input.status, registeredAt: new Date().toISOString(), device: input.device, imei: input.imei, serial: input.serial || undefined, purchaseDate: input.purchaseDate };
  commit(withLog({ ...db, seq, assets: [asset, ...db.assets] }, input.type === "SIM" ? "SIM created" : "Mobile registered", id,
    input.type === "SIM" ? `${input.operator} ${input.plan}` : input.device));
  return { ok: true, asset };
}

export function setAssetStatus(id: string, status: AssetStatus, reason: string) {
  const a = db.assets.find((x) => x.id === id);
  if (!a || a.status === status) return;
  const patch: Partial<Asset> = { status };
  if (status === "Available") { patch.holderId = null; patch.issuedAt = undefined; patch.dueDate = undefined; }
  commit(withLog({ ...db, assets: db.assets.map((x) => (x.id === id ? { ...x, ...patch } : x)) }, "Status changed", id, `${a.status} to ${status}. ${reason}`));
}

export function recordReturn(id: string, note = "Recorded by the operator") {
  const a = db.assets.find((x) => x.id === id);
  if (!a || a.status !== "Issued") return;
  const who = personOf(db, a)?.name ?? "employee";
  commit(withLog({ ...db, assets: db.assets.map((x) => (x.id === id ? { ...x, status: "Available", holderId: null, issuedAt: undefined, dueDate: undefined } : x)) }, "Returned", id, `Returned by ${who}. ${note}`));
}

/* ---------- handovers ---------- */
export const handoverMinutes = 10;
export function liveState(h: Handover): HandoverState {
  if (["waiting", "scanned", "filled"].includes(h.state) && Date.now() > Date.parse(h.expiresAt)) return "expired";
  return h.state;
}
export const isOpen = (h: Handover) => ["waiting", "scanned", "filled"].includes(liveState(h));
export const openHandoverFor = (assetId: string, d: DB = db) => d.handovers.find((h) => h.assetId === assetId && isOpen(h));

export function openHandover(assetId: string, kind: "issue" | "return" = "issue"): Handover | undefined {
  const a = db.assets.find((x) => x.id === assetId);
  if (!a || (kind === "issue" && a.status !== "Available") || (kind === "return" && a.status !== "Issued")) return undefined;
  const now = Date.now();
  const h: Handover = {
    token: rid(10), assetId, kind, code: String(Math.floor(100000 + Math.random() * 900000)), state: "waiting",
    createdAt: iso(now), expiresAt: iso(now + handoverMinutes * 60000),
  };
  const closed = db.handovers.map((x) => (x.assetId === assetId && isOpen(x) ? { ...x, state: "closed" as const } : x));
  commit(withLog({ ...db, handovers: [h, ...closed] }, "Handover opened", assetId, `${kind === "issue" ? "Issue" : "Return"} handover opened for ${handoverMinutes} minutes`));
  return h;
}

export function closeHandover(token: string) {
  commit({ ...db, handovers: db.handovers.map((h) => (h.token === token && isOpen(h) ? { ...h, state: "closed" } : h)) });
}

export function verifyCode(assetId: string, code: string): { ok: true; token: string } | { ok: false; error: "none" | "wrong" } {
  const h = openHandoverFor(assetId);
  if (!h) return { ok: false, error: "none" };
  if (h.code !== code.trim()) return { ok: false, error: "wrong" };
  if (h.state === "waiting") commit({ ...db, handovers: db.handovers.map((x) => (x.token === h.token ? { ...x, state: "scanned" } : x)) });
  return { ok: true, token: h.token };
}

export const latestHandover = (assetId: string, d: DB = db) => d.handovers.find((h) => h.assetId === assetId);
export const handoverByToken = (token: string, d: DB = db) => d.handovers.find((h) => h.token === token);

export function submitEmployee(token: string, person: Omit<Person, "id">): boolean {
  const h = handoverByToken(token);
  if (!h || !isOpen(h)) return false;
  commit({ ...db, handovers: db.handovers.map((x) => (x.token === token ? { ...x, state: "filled", person, submittedAt: iso(Date.now()) } : x)) });
  return true;
}

export function approveHandover(token: string) {
  const h = handoverByToken(token);
  if (!h || h.state !== "filled" || !h.person) return;
  const a = db.assets.find((x) => x.id === h.assetId);
  if (!a) return;
  if (h.kind === "return") { recordReturn(a.id, "Confirmed by the employee"); commit({ ...db, handovers: db.handovers.map((x) => (x.token === token ? { ...x, state: "approved" } : x)) }); return; }
  let people = db.people;
  let p = people.find((x) => x.employeeId.toLowerCase() === h.person!.employeeId.toLowerCase());
  if (!p) { p = { id: "P" + Date.now(), ...h.person }; people = [...people, p]; }
  else { const keep = p; p = { ...keep, ...h.person, id: keep.id }; people = people.map((x) => (x.id === keep.id ? p! : x)); }
  const now = Date.now();
  const next: DB = {
    ...db, people,
    assets: db.assets.map((x) => (x.id === a.id ? { ...x, status: "Issued", holderId: p!.id, department: p!.department, issuedAt: iso(now), dueDate: iso(now + 30 * DAY) } : x)),
    handovers: db.handovers.map((x) => (x.token === token ? { ...x, state: "approved" } : x)),
  };
  commit(withLog(next, "Asset issued", a.id, `Issued to ${p.name}, ${p.department} (${p.employeeId}). Details entered by the employee.`));
}

export function rejectHandover(token: string, reason: string) {
  const h = handoverByToken(token);
  if (!h || !isOpen(h)) return;
  commit(withLog({ ...db, handovers: db.handovers.map((x) => (x.token === token ? { ...x, state: "rejected", reason } : x)) }, "Handover rejected", h.assetId, `${h.person?.name ?? "Employee"}: ${reason}`));
}

/* ---------- housekeeping ---------- */
export function startFresh() { commit({ assets: [], people: [], log: [], handovers: [], seq: { SIM: 0, Mobile: 0 } }); }
export function loadSample() { commit(seedDB()); }

export const summary = (d: DB) => {
  const count = (s: AssetStatus, t?: AssetType) => d.assets.filter((a) => a.status === s && (!t || a.type === t)).length;
  const now = Date.now();
  const overdue = d.assets.filter((a) => a.status === "Issued" && a.dueDate && Date.parse(a.dueDate) < now);
  const waiting = d.handovers.filter((h) => liveState(h) === "filled");
  return { total: d.assets.length, available: count("Available"), issued: count("Issued"), inactive: count("Inactive"), lost: count("Lost"), damaged: count("Damaged"), overdue, waiting, count };
};
