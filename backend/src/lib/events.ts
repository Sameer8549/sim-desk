import { EventEmitter } from "node:events";

export type HandoverEventName =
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

export interface HandoverEventPayload {
  event: HandoverEventName;
  token?: string;
  assetId: string;
  kind?: string;
  state: string;
  expiresAt?: string;
  ts: string;
}

/** Formats an SSE message frame. */
export function formatSseFrame(eventName: string, data: unknown): string {
  return `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** In-process event bus broadcasting handover and transfer state transitions to SSE clients. */
export class HandoverEventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(500);
  }

  emit(payload: Omit<HandoverEventPayload, "ts">): void {
    const full: HandoverEventPayload = {
      ...payload,
      ts: new Date().toISOString(),
    };
    this.emitter.emit("operator", full);
    if (full.token) {
      this.emitter.emit(`token:${full.token}`, full);
    }
  }

  onOperator(listener: (payload: HandoverEventPayload) => void): () => void {
    this.emitter.on("operator", listener);
    return () => {
      this.emitter.off("operator", listener);
    };
  }

  onToken(token: string, listener: (payload: HandoverEventPayload) => void): () => void {
    const key = `token:${token}`;
    this.emitter.on(key, listener);
    return () => {
      this.emitter.off(key, listener);
    };
  }
}
