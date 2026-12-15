# SIM Desk QR Code Physical & Cross-Scanner Test Sheet

Use this sheet before shipping QR stickers or deploying a release to confirm that printed labels and operator screen QRs work reliably across every common phone camera, scanner app, and network condition.

---

## 1. Local Development Setup for Real Phones

Mobile phones **cannot** reach `http://localhost:8443` (on a phone, `localhost` resolves to the phone itself, not your workstation). Choose one of the two supported methods below so the phone scans a real reachable URL.

### Option A — Same Campus Wi-Fi / LAN

1. Find your computer's LAN IPv4 address:
   - Windows (`pwsh`): `(Get-NetIPAddress -AddressFamily IPv4 | Where-Object InterfaceAlias -Match 'Wi-Fi|Ethernet').IPAddress`
   - macOS / Linux: `hostname -I` (or `ipconfig getifaddr en0`)
2. Export the LAN URL for both backend and frontend so QR PNGs, labels, and resolver redirects point to the reachable host:
   ```bash
   export PUBLIC_APP_URL="http://192.168.1.42:8443"
   export VITE_PUBLIC_APP_URL="http://192.168.1.42:8443"
   export CORS_ORIGIN="http://192.168.1.42:8443"
   export COOKIE_SECURE="false"
   ```
3. Start the backend (`3001`) and frontend dev/preview server bound to `0.0.0.0:8443`:
   ```bash
   pnpm --filter @sim-desk/backend dev
   pnpm --filter ./frontend dev -- --host 0.0.0.0 --port 8443
   ```
4. Ensure local firewall allows inbound TCP port `8443` on Private/Campus Wi-Fi.

### Option B — HTTPS Tunnel (Mobile Data & Strict In-App Browsers)

Recommended when testing **4G/5G mobile data**, **iPhone Safari**, or scanners that insist on `https://`:

- **Cloudflare Tunnel (no account required for quick tunnels):**
  ```bash
  cloudflared tunnel --url http://localhost:8443
  ```
- **ngrok:**
  ```bash
  ngrok http 8443
  ```
Copy the generated `https://...` URL and restart the servers with:
```bash
export PUBLIC_APP_URL="https://<your-tunnel-domain>"
export VITE_PUBLIC_APP_URL="https://<your-tunnel-domain>"
export CORS_ORIGIN="https://<your-tunnel-domain>"
export COOKIE_SECURE="true"
```

---

## 2. Pre-Flight Sticker & Label Checks

- **Encoded payload:** Verify QR text is strictly `https://<PUBLIC_APP_URL>/s/<assetId>` (example: `https://simdesk.hkbk.edu/s/SIM-0422`). No query parameters, no tokens, no PII.
- **Error correction & quiet zone:** Margin `4` modules, Error Correction Level `M`.
- **Minimum physical size:** Measure printed sticker QR with a ruler -> **at least 25 mm × 25 mm**.
- **Manual fallback:** Confirm both the Asset ID (`SIM-0422`) and the full short URL (`https://<PUBLIC_APP_URL>/s/SIM-0422`) are legible beneath the QR.

---

## 3. Scanner & Network Compatibility Matrix

Test with a freshly printed **25 mm** paper label AND an operator monitor screen QR (`100%` zoom). Check each box after observing: (1) instant URL recognition without sign-in, (2) landing on the **6-digit code screen first**, (3) zero hidden device details or employee PII before entering the code, and (4) live `"Scanned and verifying"` status on the operator dialog.

| Scanner / Browser | Network | Label (25 mm print) | Operator Screen QR | Redirects via `/s/<assetId>` (no secrets in URL) | 6-digit code first | Live SSE `"Scanned"` on Desk | Complete Receive / Return Flow |
|---|---|---|---|---|---|---|---|
| **Google Lens (Chrome Camera / Omnibox)** | Campus Wi-Fi | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| **Google Lens (Standalone Android App / In-App WebView)** | Mobile Data (4G/5G) | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| **iPhone Native Camera -> Safari** | Campus Wi-Fi | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| **iPhone Native Camera -> Safari** | Mobile Data (4G/5G) | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| **WhatsApp Camera / In-App Browser (Android & iOS)** | Mobile Data (4G/5G) | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| **Samsung Camera / Samsung Internet** | Campus Wi-Fi | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |

---

## 4. Resolver State Verification Checklist

Scan the **same permanent sticker** or open `/s/<assetId>` directly while an operator steps through each server state:

| Scenario | Route / Trigger | Expected Screen on Phone | Verified? |
|---|---|---|---|
| **Open Issue handover** | Operator opens Issue on Available SIM -> Scan | 6-digit verify screen -> Enter code -> Receive form (`cookie` or `?t=` fallback) | [ ] |
| **Open Return handover** | Operator opens Return on Issued SIM -> Scan | 6-digit return verify screen -> Confirm return condition/receipt | [ ] |
| **Open Transfer (Step 1 — Release)** | Operator opens Transfer -> Scan | 6-digit release verify screen -> `"You are releasing"` -> Confirm release | [ ] |
| **Open Transfer (Step 2 — Receive)** | Current holder released -> Scan | 6-digit receive verify screen -> New employee enters details | [ ] |
| **No open handover** | Asset exists, nothing open -> Scan | Friendly screen: `"No handover is open for this item. Ask the SIM desk to open one."` with Asset ID shown | [ ] |
| **Expired handover** | Past 10-minute TTL -> Scan | `"This handover expired. Ask the desk for a new code."` | [ ] |
| **Locked handover** | 3 wrong code tries -> Scan | `"This handover is locked after too many wrong tries..."` | [ ] |
| **Already completed** | Submitted / approved handover -> Scan | `"This item was already received."` | [ ] |
| **Unknown asset ID** | Scan `/s/SIM-99999` (non-existent ID) | Neutral `"We couldn’t find an active handover link here..."` (does not confirm or deny IDs) | [ ] |

---

## 5. Browser Independence & Cookie-Blocked Check

1. Open Chrome Incognito / WhatsApp In-App Browser / iOS Custom Tab with cookies restricted.
2. Scan `/s/<assetId>`, enter the 6-digit code:
   - When cookies are allowed: verify browser navigates cleanly with **no `?t=` secret** in URL (`simdesk_handover` `HttpOnly; SameSite=Lax` cookie active for 15 minutes).
   - When cookies are blocked: verify fallback `?t=` parameter engages automatically and completes receipt/return without relying on `localStorage` or `sessionStorage`.
3. Verify readability at **360 px viewport width** (zero horizontal scroll, numeric keypad pops up for 6-digit code and 10-digit mobile number, inputs do not trigger zoom).
