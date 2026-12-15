export const MAX_NOTIFICATION_TEMPLATE_LENGTH = 300;

export const NOTIFICATION_TEMPLATES = [
  "handover_link_with_code",
  "receipt_confirmation",
  "due_reminder",
  "overdue_3d",
  "overdue_7d",
  "overdue_14d",
  "return_confirmation",
  "approved",
  "one_time_code",
] as const;

export type NotificationTemplateName = (typeof NOTIFICATION_TEMPLATES)[number];

export interface NotificationTemplateParams {
  assetId?: string;
  itemLabel?: string;
  code?: string;
  link?: string;
  dueDate?: string;
  expiresMinutes?: number;
  condition?: string;
  kind?: string;
  employeeName?: string;
  note?: string;
}

interface TemplateDefinition {
  metaName: string;
  orderedParams: (params: NotificationTemplateParams) => string[];
  render: (params: NotificationTemplateParams) => string;
}

function clampField(value: string | undefined, fallback: string, maxLen: number): string {
  const cleaned = (value ?? fallback).replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 3))}...`;
}

const TEMPLATE_REGISTRY: Record<NotificationTemplateName, TemplateDefinition> = {
  handover_link_with_code: {
    metaName: "simdesk_handover_link_with_code",
    orderedParams: (p) => [
      clampField(p.assetId, "item", 32),
      clampField(p.link, "SIM Desk link", 120),
      clampField(p.code, "000000", 12),
      String(p.expiresMinutes ?? 10),
    ],
    render: (p) => {
      const assetId = clampField(p.assetId, "item", 32);
      const link = clampField(p.link, "your handover link", 120);
      const code = clampField(p.code, "000000", 12);
      const mins = p.expiresMinutes ?? 10;
      return `HKBK SIM Desk: Open ${link} and enter code ${code} for ${assetId}. Valid ${mins} min. Reply STOP to opt out.`;
    },
  },
  receipt_confirmation: {
    metaName: "simdesk_receipt_confirmation",
    orderedParams: (p) => [clampField(p.assetId, "item", 32)],
    render: (p) => {
      const assetId = clampField(p.assetId, "item", 32);
      return `HKBK SIM Desk: We received your submission for ${assetId}. Wait for office approval before leaving. Reply STOP to opt out.`;
    },
  },
  due_reminder: {
    metaName: "simdesk_due_reminder",
    orderedParams: (p) => [
      clampField(p.assetId, "item", 32),
      clampField(p.dueDate, "today", 32),
      clampField(p.link, "the SIM desk", 100),
    ],
    render: (p) => {
      const assetId = clampField(p.assetId, "item", 32);
      const dueDate = clampField(p.dueDate, "today", 32);
      const link = p.link ? ` or at ${clampField(p.link, "", 100)}` : "";
      return `HKBK SIM Desk: ${assetId} is due back on ${dueDate}. Return it at the office${link}. Reply STOP to opt out.`;
    },
  },
  overdue_3d: {
    metaName: "simdesk_overdue_3d",
    orderedParams: (p) => [
      clampField(p.assetId, "item", 32),
      clampField(p.dueDate, "the due date", 32),
    ],
    render: (p) => {
      const assetId = clampField(p.assetId, "item", 32);
      const dueDate = clampField(p.dueDate, "earlier", 32);
      return `HKBK SIM Desk: ${assetId} is 3 days late (due ${dueDate}). Your department head was copied. Please return it today. Reply STOP to opt out.`;
    },
  },
  overdue_7d: {
    metaName: "simdesk_overdue_7d",
    orderedParams: (p) => [
      clampField(p.assetId, "item", 32),
      clampField(p.link, "the office desk", 100),
    ],
    render: (p) => {
      const assetId = clampField(p.assetId, "item", 32);
      const link = p.link ? ` or use ${clampField(p.link, "", 100)}` : "";
      return `HKBK SIM Desk: ${assetId} is 7 days late and marked not responding. Return it now${link}. Reply STOP to opt out.`;
    },
  },
  overdue_14d: {
    metaName: "simdesk_overdue_14d",
    orderedParams: (p) => [clampField(p.assetId, "item", 32)],
    render: (p) => {
      const assetId = clampField(p.assetId, "item", 32);
      return `HKBK SIM Desk: ${assetId} is 14 days late. No-dues clearance is on hold and suspension review is pending. Return it to the office immediately.`;
    },
  },
  return_confirmation: {
    metaName: "simdesk_return_confirmation",
    orderedParams: (p) => [
      clampField(p.assetId, "item", 32),
      clampField(p.condition, "good condition", 32),
    ],
    render: (p) => {
      const assetId = clampField(p.assetId, "item", 32);
      const condition = clampField(p.condition, "good condition", 32).toLowerCase();
      return `HKBK SIM Desk: Return of ${assetId} (${condition}) is confirmed and cleared. Thank you. Reply STOP to opt out.`;
    },
  },
  approved: {
    metaName: "simdesk_approved",
    orderedParams: (p) => [
      clampField(p.kind, "handover", 24),
      clampField(p.assetId, "item", 32),
      clampField(p.dueDate, "30 days", 32),
    ],
    render: (p) => {
      const kind = clampField(p.kind, "handover", 24).toLowerCase();
      const assetId = clampField(p.assetId, "item", 32);
      const duePart = p.dueDate ? ` Due back ${clampField(p.dueDate, "", 32)}.` : "";
      return `HKBK SIM Desk: Your ${kind} for ${assetId} is approved.${duePart} Reply STOP to opt out.`;
    },
  },
  one_time_code: {
    metaName: "simdesk_one_time_code",
    orderedParams: (p) => [clampField(p.code, "000000", 12), String(p.expiresMinutes ?? 10)],
    render: (p) => {
      const code = clampField(p.code, "000000", 12);
      const mins = p.expiresMinutes ?? 10;
      return `HKBK SIM Desk: Your one-time code is ${code}. Valid for ${mins} minutes. Never share this code.`;
    },
  },
};

const TEMPLATE_ALIASES: Record<string, NotificationTemplateName> = {
  ladder_due: "due_reminder",
  ladder_overdue_3d: "overdue_3d",
  ladder_not_responding_7d: "overdue_7d",
  ladder_unreturned_14d: "overdue_14d",
  operator_chase: "due_reminder",
};

/** Maps canonical or legacy template names to one of the 9 supported templates. */
export function resolveNotificationTemplate(template: string): NotificationTemplateName {
  if ((NOTIFICATION_TEMPLATES as readonly string[]).includes(template)) {
    return template as NotificationTemplateName;
  }
  const alias = TEMPLATE_ALIASES[template];
  if (alias) {
    return alias;
  }
  throw new Error(`Unsupported notification template: ${template}`);
}

/** Renders a plain-English notification template and guarantees length <= 300 chars. */
export function renderNotificationTemplate(
  template: string,
  params: NotificationTemplateParams = {},
): {
  template: NotificationTemplateName;
  metaTemplateName: string;
  orderedParams: string[];
  body: string;
} {
  const canonical = resolveNotificationTemplate(template);
  const def = TEMPLATE_REGISTRY[canonical];
  const body = def.render(params).replace(/\s+/g, " ").trim();
  if (body.length > MAX_NOTIFICATION_TEMPLATE_LENGTH) {
    throw new Error(
      `Rendered template "${canonical}" exceeded ${MAX_NOTIFICATION_TEMPLATE_LENGTH} characters (${body.length})`,
    );
  }
  return {
    template: canonical,
    metaTemplateName: def.metaName,
    orderedParams: def.orderedParams(params),
    body,
  };
}
