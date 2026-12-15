# Data Protection & Privacy Policy (India DPDP Act, 2023)

This document describes how **SIM Desk** safeguards institutional and employee personal data for **HKBK Group of Institutions** in alignment with the **Digital Personal Data Protection (DPDP) Act, 2023 (India)**.

---

## 1. Roles & Scope

- **Data Fiduciary:** HKBK Group of Institutions (SIM & Mobile Asset Administration Desk).
- **Data Principals:** Employees (faculty and staff) receiving, holding, transferring, or returning institutional SIM cards and mobile phones. Employees do not maintain login accounts; every employee interaction occurs via scoped handover links, 6-digit codes, or revocable 128-bit capability tokens.

---

## 2. Data Minimization

Only attributes strictly required to issue, account for, recover, and audit institutional telecom assets are collected:
- **Collected:** Employee Name, Institutional Employee ID (`employeeId`), Department, optional Designation, and 10-digit Mobile Number (strictly used for handover verification and return/reminder WhatsApp delivery).
- **Not Collected:** Personal email addresses of employees, Aadhaar/PAN, residential addresses, device GPS/location history, call/SMS content, or personal browsing history.
- **No PII in QR Codes:** Printable QR labels encode only the asset identifier (`https://<PUBLIC_APP_URL>/s/<assetId>`). Zero employee or asset details appear on screen until a valid 6-digit verification code is entered.
- **Hashed Security Artifacts:** 6-digit verification codes (HMAC-SHA256 with random salt), capability/session tokens (SHA-256), and QR scanner IPs in `ScanEvent` (`sha256Hex`) are stored one-way hashed.

---

## 3. Default Masking, Explicit Reveal Logging, and Zero-PII Logs

1. **Masked by default:** API responses (`GET /assets`, `GET /assets/:id`, `GET /employees`, `GET /public/handovers/*`) and exports (PDF/XLSX/CSV) mask phone numbers (`98450 ••• 201`), IMEIs (`356938•••••2841`), and ICCIDs (`899110••••••••••0421`) by default.
2. **Explicit Reveal Audit:** Unmasking via `POST /assets/:id/reveal` or confirmed `"include full numbers"` report export writes an immutable `"Number revealed"` entry in `ActivityLog` naming who accessed the unmasked value and why.
3. **Structured Logs:** Pino JSON logging redacts cookies, CSRF tokens, credentials, codes, names, employee IDs, mobile numbers, SIM numbers, IMEIs, and ICCIDs (`LOG_REDACT_PATHS` in `backend/src/app.ts`) so personal data never persists in application log streams.

---

## 4. Retention Settings

Retention periods are configurable via `GET /privacy/retention` and `PUT /privacy/retention` (stored in PostgreSQL `Setting` key `privacy_retention` and logged to `ActivityLog`):

| Data Category | Default Retention | Purpose / Legal Basis |
|---|---|---|
| Activity & Asset Assignment Audit (`ActivityLog`, `Assignment`) | `2555 days` (7 years) | Institutional asset accountability & statutory financial audit (DPDP Act Section 17 exemptions) |
| QR Scan Telemetry (`ScanEvent`, IP-hashed) | `365 days` | Fraud / brute-force triage; stores SHA-256 IP hash only |
| Outbound Notification Records (`Notification`) | `180 days` | Delivery audit & WhatsApp template troubleshooting |
| Former Employee PII Grace Window | `90 days` post-clearance | Window before Data Principal erasure after all assets are returned (`No-Dues Released`) |
| Uploaded Telecom Bills (`Bill` files) | `1095 days` (3 years) | Monthly spend verification and pending/realised savings reconciliation |

---

## 5. Data Principal Rights: Export & Erasure Process

### Right to Access / Data Export (DPDP Act Section 11)

An authorized operator retrieves a Data Principal's structured JSON export via:

```http
GET /api/employees/:id/privacy/export
```

- Returns employee profile (masked mobile), complete assignment history, reminder history, and notification metadata.
- Automatically writes `"Employee data exported"` to the append-only `ActivityLog`.

### Right to Correction & Erasure (DPDP Act Section 12)

Once an employee returns all institutional SIMs/devices and receives clearance:

```http
POST /api/employees/:id/privacy/delete
Content-Type: application/json
X-CSRF-Token: <csrf>

{ "confirm": true, "reason": "Employee departed; No-Dues cleared" }
```

- **Custody Guard (`409 Conflict`):** Refuses erasure automatically if the employee currently holds any `ISSUED` asset or has an open transfer/handover awaiting completion (institutional custody exemption under Section 12(3)).
- **Atomic Scoped Anonymization:** Inside a single PostgreSQL transaction:
  1. Revokes active `CapabilityToken` links.
  2. Replaces `Employee.name` with `"Erased Employee"`, resets `mobile` to `"0000000000"`, clears `designation`, assigns a pseudonymous `ERASED-<suffix>` code, and sets `optedOut: true`.
  3. Scrubs personal fields on historical `Handover` / `HandoverBatch` submissions and redacts `Notification.payload`.
  4. Preserves immutable `ActivityLog` / `Asset` / financial `Bill` continuity without deleting trigger-protected audit rows, and logs `"Employee personal data erased"` with the operator's name and reason.
