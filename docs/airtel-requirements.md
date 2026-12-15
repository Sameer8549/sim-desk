# Airtel Enterprise Integration Requirements

SIM Desk does **not** assume automated Airtel API access by default. Until Airtel confirms account onboarding and API behavior below, `TELECOM_PROVIDER=manual` (`ManualProvider`) is active: operators draft suspension/block requests in SIM Desk, receive a reference ID (`AIRTEL-MAN-...`), send the request through Airtel's corporate portal or account manager, and maintain a complete audit trail (`ActivityLog` + `TelecomRequest`).

## Questions & Deliverables Needed from Airtel

### 1. Platform Verification: Airtel IoT / CMP vs Corporate Postpaid
- Confirm whether HKBK Group of Institutions' SIMs are provisioned on the **Airtel IoT / Connectivity Management Platform (CMP)** or as standard **Airtel Business / Corporate Postpaid (GSM voice + SMS + data)** lines.
- Why this matters:
  - Airtel IoT / CMP accounts expose programmatic SIM lifecycle APIs (`status`, `suspend`, `resume` / `reactivate`, `list`).
  - Standard B2B Corporate Postpaid GSM accounts often restrict programmatic APIs and require portal tickets or account-manager emails.
- If some SIMs are IoT and others are standard Corporate Postpaid, get a clear account-ID breakdown so SIM Desk only enables `AirtelIotProvider` for SIMs on supported CMP accounts.

### 2. API Credentials & Onboarding (Required Only If Enabling `AirtelIotProvider`)
Do **not** set `TELECOM_PROVIDER=airtel` until Airtel provides:
- `AIRTEL_API_BASE_URL` — production and sandbox base URLs + exact REST paths for `getSimStatus`, `suspend`, `reactivate`, and `listSims`
- `AIRTEL_CLIENT_ID` and `AIRTEL_CLIENT_SECRET` (or OAuth2 client credentials / mutual TLS certificates)
- `AIRTEL_ACCOUNT_ID` — institutional customer/account identifier on CMP
- IP allowlisting requirements for the SIM Desk backend host
- Rate limits, async job/callback behavior (whether suspend requests return a ticket/job ID that settles asynchronously via webhook or polling), and sandbox test ICCIDs

### 3. Monthly Bill File Format Specification
- Request sample monthly bills in the exact format HKBK receives from Airtel Enterprise:
  - **Preferred:** Itemized CSV or Excel (`.xlsx` / `.xls`) export from the Airtel corporate billing portal, plus column definitions for:
    - MSISDN (10-digit mobile number) and/or 19–20 digit ICCID
    - Plan / rental name
    - Itemized charge, recurring fee, usage/overage, GST/tax breakdown, and total billed amount
  - **Fallback:** Machine-readable text-layer tax invoice PDF (not a scanned image PDF).
- Confirm whether zero-usage corporate SIMs still appear on the bill with fixed monthly rental charges, and what date window defines a billing cycle.

### 4. Lost SIM Security Behavior: Temporary Disconnection (`suspend`) vs Full Block (`block`)
Before using any API `suspend` endpoint for lost or stolen devices, obtain written confirmation from Airtel on:
- **Temporary disconnection / safe custody (`suspend`):**
  - Does it block **all** outgoing calls, incoming calls, mobile data, international/national roaming, AND **incoming SMS / OTP delivery**?
  - On some B2B postpaid plans, "temporary suspend" only bars outgoing calls/data while still allowing incoming SMS/OTPs or continuing partial monthly rental charges.
- **Lost SIM Block / Hotlisting (`block`):**
  - If temporary disconnection does not block incoming SMS/OTPs or SIM-swap abuse, confirm the exact action/endpoint for **immediate lost/stolen SIM barring** and SIM replacement workflows.
- Until confirmed in writing, SIM Desk enforces an explicit **operator confirmation step** (`confirm: true` + `reason`, never automatic) for every Suspend, Block, and Reactivate action and logs who confirmed it and why.
