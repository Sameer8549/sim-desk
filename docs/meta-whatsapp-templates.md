# Meta WhatsApp Cloud API — Approved Template Setup

SIM Desk sends WhatsApp messages through `NotificationProvider` (`console` in development, `whatsapp` for Meta Cloud API, or `twilio` for Twilio WhatsApp, selected via `NOTIFY_PROVIDER`).

All templates are plain English, under **300 characters**, and include `STOP` opt-out instructions where appropriate.

---

## 1. Prerequisites in Meta App Dashboard

1. Create or open a **Business** app in [Meta for Developers](https://developers.facebook.com/).
2. Add the **WhatsApp** product and connect your **WhatsApp Business Account (WABA)** and verified institutional sender phone number (`WHATSAPP_PHONE_NUMBER_ID`).
3. Create a **System User** in Meta Business Settings with `whatsapp_business_messaging` and `whatsapp_business_management` permissions and generate a permanent token (`WHATSAPP_ACCESS_TOKEN`).
4. Copy the **App Secret** from **App Settings -> Basic** into `WHATSAPP_APP_SECRET` (used to verify `X-Hub-Signature-256` on webhooks).
5. Configure the **Webhook** in **WhatsApp -> Configuration**:
   - **Callback URL:** `https://<api-host>/webhooks/whatsapp`
   - **Verify Token:** value matching `WHATSAPP_VERIFY_TOKEN`
   - **Subscribed Fields:** `messages` (delivers both status updates — `sent`, `delivered`, `failed` — and inbound `STOP` replies).

---

## 2. Templates to Register (`Utility` Category, Language `en`)

Register the following 9 templates verbatim in **WhatsApp Manager -> Message Templates** before setting `NOTIFY_PROVIDER=whatsapp`:

| Internal Template Key | Meta Template Name | Body Text (`en`, <= 300 chars) | Variables (`{{1}}`..`{{4}}`) |
| --- | --- | --- | --- |
| `handover_link_with_code` | `simdesk_handover_link_with_code` | `HKBK SIM Desk: Open {{2}} and enter code {{3}} for {{1}}. Valid {{4}} min. Reply STOP to opt out.` | `1`: assetId, `2`: link, `3`: code, `4`: expiresMinutes |
| `receipt_confirmation` | `simdesk_receipt_confirmation` | `HKBK SIM Desk: We received your submission for {{1}}. Wait for office approval before leaving. Reply STOP to opt out.` | `1`: assetId |
| `due_reminder` | `simdesk_due_reminder` | `HKBK SIM Desk: {{1}} is due back on {{2}}. Return it at the office or at {{3}}. Reply STOP to opt out.` | `1`: assetId, `2`: dueDate, `3`: link |
| `overdue_3d` | `simdesk_overdue_3d` | `HKBK SIM Desk: {{1}} is 3 days late (due {{2}}). Your department head was copied. Please return it today. Reply STOP to opt out.` | `1`: assetId, `2`: dueDate |
| `overdue_7d` | `simdesk_overdue_7d` | `HKBK SIM Desk: {{1}} is 7 days late and marked not responding. Return it now or use {{2}}. Reply STOP to opt out.` | `1`: assetId, `2`: link |
| `overdue_14d` | `simdesk_overdue_14d` | `HKBK SIM Desk: {{1}} is 14 days late. No-dues clearance is on hold and suspension review is pending. Return it to the office immediately.` | `1`: assetId |
| `return_confirmation` | `simdesk_return_confirmation` | `HKBK SIM Desk: Return of {{1}} ({{2}}) is confirmed and cleared. Thank you. Reply STOP to opt out.` | `1`: assetId, `2`: condition |
| `approved` | `simdesk_approved` | `HKBK SIM Desk: Your {{1}} for {{2}} is approved. Due back {{3}}. Reply STOP to opt out.` | `1`: kind, `2`: assetId, `3`: dueDate |
| `one_time_code` | `simdesk_one_time_code` | `HKBK SIM Desk: Your one-time code is {{1}}. Valid for {{2}} minutes. Never share this code.` | `1`: code, `2`: expiresMinutes |

---

## 3. Rules Enforced in Code

- **Holder's own number only:** Recipient numbers are resolved server-side from `Employee.mobile`; if `assetId` is provided and currently held, only the current holder can receive notifications.
- **STOP opt-out (`Employee.optedOut`):** Employees with `optedOut = true` are skipped. Receiving `"STOP"` on `/webhooks/whatsapp` or `/webhooks/twilio` sets `Employee.optedOut = true`, cancels queued sends, and logs `"Employee opted out"`.
- **Quiet hours (`21:00` – `09:00` in `QUIET_HOURS_TZ`, default `Asia/Kolkata`):** Messages triggered during quiet hours stay `QUEUED` with `scheduledFor` set to `09:00` AM and are flushed by `pg-boss` (`flush-notifications`).
- **Retry & logging:** Failed sends retry once (`retryCount = 1`); permanent failures record `FAILED`, `failedAt`, sanitized `error`, and `"Notification failed"` in `ActivityLog`. Successful sends write `"Reminder sent"` in `ActivityLog`.
- **Weekly digest:** Enabled by default (`weeklyDigest: true`), running Mondays at `09:00` via `weekly-digest`.
