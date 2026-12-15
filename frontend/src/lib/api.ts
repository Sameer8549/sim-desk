import { useEffect, useRef, useState } from "react";

export const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) || "/api").replace(/\/$/, "");

export function apiUrl(path: string): string {
  return `${API_BASE}${path.startsWith("/") ? path : `/${path}`}`;
}

export class ApiError extends Error {
  status: number;
  payload: unknown;

  constructor(status: number, message: string, payload?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

export interface OperatorUser {
  id: string;
  email: string;
  name: string;
}

export interface AuthSessionResponse {
  operator: OperatorUser;
  csrfToken: string;
}

export type HandoverSseEventName =
  | "handover.opened"
  | "handover.scanned"
  | "handover.submitted"
  | "handover.approved"
  | "handover.rejected"
  | "handover.expired"
  | "handover.closed"
  | "handover.locked"
  | "transfer.opened"
  | "transfer.approved";

export interface HandoverSsePayload {
  event: HandoverSseEventName | string;
  token?: string;
  assetId: string;
  kind?: string;
  state: string;
  expiresAt?: string;
  ts: string;
}

let cachedCsrfToken: string | null = null;
const unauthorizedListeners = new Set<() => void>();

export function setCsrfToken(token: string | null): void {
  cachedCsrfToken = token;
}

export function getCsrfToken(): string | null {
  return cachedCsrfToken;
}

export function onUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function notifyUnauthorized(): void {
  cachedCsrfToken = null;
  for (const listener of unauthorizedListeners) {
    listener();
  }
}

async function ensureCsrfToken(): Promise<string | null> {
  if (cachedCsrfToken) return cachedCsrfToken;
  try {
    const res = await fetch(apiUrl("/auth/me"), {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as AuthSessionResponse;
    if (data.csrfToken) {
      cachedCsrfToken = data.csrfToken;
      return data.csrfToken;
    }
  } catch {
    // Ignore transient network errors; main call will surface the error cleanly.
  }
  return null;
}

export interface ApiFetchOptions extends RequestInit {
  public?: boolean;
  skipAuthNotify?: boolean;
  skipCsrfRetry?: boolean;
}

export async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const { public: isPublic, skipAuthNotify, skipCsrfRetry, headers, body, ...rest } = options;
  const method = (rest.method ?? "GET").toUpperCase();
  const isMutation = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";

  const reqHeaders = new Headers(headers);
  if (body !== undefined && body !== null && !(body instanceof FormData) && !reqHeaders.has("Content-Type")) {
    reqHeaders.set("Content-Type", "application/json");
  }

  if (isMutation && !isPublic) {
    const token = await ensureCsrfToken();
    if (token && !reqHeaders.has("x-csrf-token")) {
      reqHeaders.set("x-csrf-token", token);
    }
  }

  const res = await fetch(apiUrl(path), {
    ...rest,
    method,
    body,
    credentials: "include",
    headers: reqHeaders,
  });

  if (res.status === 403 && isMutation && !isPublic && !skipCsrfRetry) {
    const text = await res.clone().text();
    if (text.includes("CSRF")) {
      cachedCsrfToken = null;
      const refreshed = await ensureCsrfToken();
      if (refreshed) {
        return apiFetch<T>(path, { ...options, skipCsrfRetry: true });
      }
    }
  }

  const contentType = res.headers.get("content-type") || "";
  let payload: unknown = null;
  if (contentType.includes("application/json")) {
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }
  } else {
    const txt = await res.text();
    payload = txt.length > 0 ? { message: txt } : null;
  }

  if (!res.ok) {
    if (res.status === 401 && !isPublic && !skipAuthNotify) {
      notifyUnauthorized();
    }
    const errObj = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
    const msg =
      (typeof errObj?.error === "string" && errObj.error) ||
      (typeof errObj?.message === "string" && errObj.message) ||
      `Request failed (${res.status})`;
    throw new ApiError(res.status, msg, payload);
  }

  return payload as T;
}

export async function apiDownloadBlob(
  path: string,
  options: ApiFetchOptions & { fallbackFilename?: string } = {},
): Promise<{ filename: string; rowCount?: number; reportId?: string }> {
  const { public: isPublic, skipCsrfRetry, fallbackFilename = "download", headers, body, ...rest } = options;
  const method = (rest.method ?? "POST").toUpperCase();
  const isMutation = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";

  const reqHeaders = new Headers(headers);
  if (body !== undefined && body !== null && !(body instanceof FormData) && !reqHeaders.has("Content-Type")) {
    reqHeaders.set("Content-Type", "application/json");
  }
  if (isMutation && !isPublic) {
    const token = await ensureCsrfToken();
    if (token && !reqHeaders.has("x-csrf-token")) {
      reqHeaders.set("x-csrf-token", token);
    }
  }

  const res = await fetch(apiUrl(path), {
    ...rest,
    method,
    body,
    credentials: "include",
    headers: reqHeaders,
  });

  if (res.status === 403 && isMutation && !isPublic && !skipCsrfRetry) {
    cachedCsrfToken = null;
    const refreshed = await ensureCsrfToken();
    if (refreshed) {
      return apiDownloadBlob(path, { ...options, skipCsrfRetry: true });
    }
  }

  if (!res.ok) {
    if (res.status === 401 && !isPublic) notifyUnauthorized();
    let msg = `Download failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string; message?: string };
      msg = data.error || data.message || msg;
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(res.status, msg);
  }

  const blob = await res.blob();
  const disposition = res.headers.get("content-disposition") || "";
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackFilename;
  const rowCountHeader = res.headers.get("x-row-count");
  const reportId = res.headers.get("x-report-id") || undefined;

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2500);

  return {
    filename,
    rowCount: rowCountHeader ? Number(rowCountHeader) : undefined,
    reportId,
  };
}

export async function getMe(): Promise<AuthSessionResponse> {
  const res = await apiFetch<AuthSessionResponse>("/auth/me", { skipAuthNotify: true });
  cachedCsrfToken = res.csrfToken;
  return res;
}

export async function loginOperator(email: string, password: string): Promise<AuthSessionResponse> {
  const res = await apiFetch<AuthSessionResponse>("/auth/login", {
    method: "POST",
    public: true,
    skipAuthNotify: true,
    body: JSON.stringify({ email, password }),
  });
  cachedCsrfToken = res.csrfToken;
  return res;
}

export async function logoutOperator(): Promise<void> {
  try {
    await apiFetch<{ ok: boolean }>("/auth/logout", {
      method: "POST",
      skipAuthNotify: true,
    });
  } finally {
    cachedCsrfToken = null;
  }
}

export async function confirmPasswordReset(token: string, newPassword: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/auth/password-reset/confirm", {
    method: "POST",
    public: true,
    body: JSON.stringify({ token, newPassword }),
  });
}

const SSE_EVENTS: HandoverSseEventName[] = [
  "handover.opened",
  "handover.scanned",
  "handover.submitted",
  "handover.approved",
  "handover.rejected",
  "handover.expired",
  "handover.closed",
  "handover.locked",
  "transfer.opened",
  "transfer.approved",
];

export function useEventStream(
  path: string | null,
  onEvent: (payload: HandoverSsePayload) => void,
  options?: { withCredentials?: boolean; enabled?: boolean },
): { connected: boolean } {
  const [connected, setConnected] = useState(false);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const enabled = options?.enabled ?? true;
  const withCredentials = options?.withCredentials ?? true;

  useEffect(() => {
    if (!path || !enabled || typeof EventSource === "undefined") {
      setConnected(false);
      return;
    }

    const source = new EventSource(apiUrl(path), { withCredentials });
    const handleReady = () => setConnected(true);
    const handleOpen = () => setConnected(true);
    const handleError = () => setConnected(false);

    source.addEventListener("open", handleOpen);
    source.addEventListener("ready", handleReady);
    source.addEventListener("error", handleError);

    const listeners: Array<[string, EventListener]> = [];
    for (const evtName of SSE_EVENTS) {
      const fn: EventListener = (evt) => {
        try {
          const parsed = JSON.parse((evt as MessageEvent<string>).data) as HandoverSsePayload;
          onEventRef.current(parsed);
        } catch {
          // ignore malformed keepalive / event frame
        }
      };
      source.addEventListener(evtName, fn);
      listeners.push([evtName, fn]);
    }

    return () => {
      source.removeEventListener("open", handleOpen);
      source.removeEventListener("ready", handleReady);
      source.removeEventListener("error", handleError);
      for (const [evtName, fn] of listeners) {
        source.removeEventListener(evtName, fn);
      }
      source.close();
      setConnected(false);
    };
  }, [path, enabled, withCredentials]);

  return { connected };
}
