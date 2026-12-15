import { randomUUID } from "node:crypto";
import type { Env } from "../config/env.js";
import { maskNumber } from "../lib/masking.js";
import {
  renderNotificationTemplate,
  type NotificationTemplateName,
  type NotificationTemplateParams,
} from "./templates.js";

export interface NotificationSendResult {
  provider: string;
  providerMessageId: string;
  renderedBody: string;
}

export interface NotificationProvider {
  readonly name: string;
  send(
    to: string,
    template: NotificationTemplateName,
    params: NotificationTemplateParams,
  ): Promise<NotificationSendResult>;
}

/** Normalizes a stored 10-digit Indian mobile or E.164 number into E.164 format (`+91...`). */
export function normalizeWhatsAppNumber(raw: string): string {
  const trimmed = raw.trim().replace(/[\s-]/g, "");
  if (/^\d{10}$/.test(trimmed)) {
    return `+91${trimmed}`;
  }
  if (/^91\d{10}$/.test(trimmed)) {
    return `+${trimmed}`;
  }
  if (/^\+\d{8,15}$/.test(trimmed)) {
    return trimmed;
  }
  throw new Error("Invalid recipient mobile number format");
}

export class ConsoleProvider implements NotificationProvider {
  public readonly name = "console";
  private readonly logFn: (line: string) => void;

  constructor(logFn: (line: string) => void = (line) => console.info(line)) {
    this.logFn = logFn;
  }

  async send(
    to: string,
    template: NotificationTemplateName,
    params: NotificationTemplateParams,
  ): Promise<NotificationSendResult> {
    const normalized = normalizeWhatsAppNumber(to);
    const { body } = renderNotificationTemplate(template, params);
    const providerMessageId = `console_${randomUUID()}`;
    const maskedTo = maskNumber(normalized.replace(/^\+91/, "")) ?? "••••••••";
    this.logFn(
      JSON.stringify({
        event: "notification.console_send",
        provider: this.name,
        providerMessageId,
        to: maskedTo,
        template,
        length: body.length,
      }),
    );
    return {
      provider: this.name,
      providerMessageId,
      renderedBody: body,
    };
  }
}

export interface WhatsAppCloudConfig {
  phoneNumberId: string;
  accessToken: string;
  apiVersion?: string;
  fetchImpl?: typeof fetch;
}

export class WhatsAppCloudProvider implements NotificationProvider {
  public readonly name = "whatsapp";
  private readonly phoneNumberId: string;
  private readonly accessToken: string;
  private readonly apiVersion: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: WhatsAppCloudConfig) {
    if (!config.phoneNumberId || !config.accessToken) {
      throw new Error(
        "WhatsAppCloudProvider requires WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN",
      );
    }
    this.phoneNumberId = config.phoneNumberId;
    this.accessToken = config.accessToken;
    this.apiVersion = config.apiVersion ?? "v21.0";
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async send(
    to: string,
    template: NotificationTemplateName,
    params: NotificationTemplateParams,
  ): Promise<NotificationSendResult> {
    const e164 = normalizeWhatsAppNumber(to);
    const toDigits = e164.replace(/^\+/, "");
    const { metaTemplateName, orderedParams, body } = renderNotificationTemplate(template, params);

    const url = `https://graph.facebook.com/${this.apiVersion}/${this.phoneNumberId}/messages`;
    const response = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: toDigits,
        type: "template",
        template: {
          name: metaTemplateName,
          language: { code: "en" },
          components:
            orderedParams.length > 0
              ? [
                  {
                    type: "body",
                    parameters: orderedParams.map((text) => ({ type: "text", text })),
                  },
                ]
              : [],
        },
      }),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(
        `Meta WhatsApp API error (${response.status}): ${errorText.slice(0, 200) || "request failed"}`,
      );
    }

    const json = (await response.json()) as { messages?: Array<{ id?: string }> };
    const messageId = json.messages?.[0]?.id;
    if (!messageId) {
      throw new Error("Meta WhatsApp API response did not include a message id");
    }

    return {
      provider: this.name,
      providerMessageId: messageId,
      renderedBody: body,
    };
  }
}

export interface TwilioProviderConfig {
  accountSid: string;
  authToken: string;
  fromNumber: string;
  fetchImpl?: typeof fetch;
}

export class TwilioProvider implements NotificationProvider {
  public readonly name = "twilio";
  private readonly accountSid: string;
  private readonly authToken: string;
  private readonly fromNumber: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: TwilioProviderConfig) {
    if (!config.accountSid || !config.authToken || !config.fromNumber) {
      throw new Error(
        "TwilioProvider requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_WHATSAPP_FROM",
      );
    }
    this.accountSid = config.accountSid;
    this.authToken = config.authToken;
    this.fromNumber = config.fromNumber.startsWith("whatsapp:")
      ? config.fromNumber
      : `whatsapp:${normalizeWhatsAppNumber(config.fromNumber)}`;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async send(
    to: string,
    template: NotificationTemplateName,
    params: NotificationTemplateParams,
  ): Promise<NotificationSendResult> {
    const e164 = normalizeWhatsAppNumber(to);
    const { body } = renderNotificationTemplate(template, params);

    const form = new URLSearchParams({
      From: this.fromNumber,
      To: `whatsapp:${e164}`,
      Body: body,
    });

    const url = `https://api.twilio.com/2010-04-01/Accounts/${this.accountSid}/Messages.json`;
    const basic = Buffer.from(`${this.accountSid}:${this.authToken}`).toString("base64");

    const response = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(
        `Twilio API error (${response.status}): ${errorText.slice(0, 200) || "request failed"}`,
      );
    }

    const json = (await response.json()) as { sid?: string };
    if (!json.sid) {
      throw new Error("Twilio API response did not include a message SID");
    }

    return {
      provider: this.name,
      providerMessageId: json.sid,
      renderedBody: body,
    };
  }
}

/** Instantiates the configured NotificationProvider based on `env.NOTIFY_PROVIDER`. */
export function createNotificationProvider(
  env: Env,
  fetchImpl?: typeof fetch,
): NotificationProvider {
  switch (env.NOTIFY_PROVIDER) {
    case "whatsapp":
      return new WhatsAppCloudProvider({
        phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID ?? "",
        accessToken: env.WHATSAPP_ACCESS_TOKEN ?? "",
        fetchImpl,
      });
    case "twilio":
      return new TwilioProvider({
        accountSid: env.TWILIO_ACCOUNT_SID ?? "",
        authToken: env.TWILIO_AUTH_TOKEN ?? "",
        fromNumber: env.TWILIO_WHATSAPP_FROM ?? "",
        fetchImpl,
      });
    case "console":
    default:
      return new ConsoleProvider();
  }
}
