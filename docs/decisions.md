# SIM Desk — Architecture & Product Decisions

Recorded before backend implementation on branch `chore/backend-scaffold`.

## Core Product Rules (Enforced in Code & Database)

1. **One app for everyone:** No roles, no role switching, and no admin or principal modes. Employees have no accounts; they act via a handover/capability link plus a 6-digit code.
2. **Append-only activity log:** Entries cannot be edited or deleted; mistakes receive a correcting entry. Enforced via PostgreSQL `BEFORE UPDATE OR DELETE` triggers, not just application code.
3. **Strict handover eligibility:** `Issue` lists only `Available` assets. `Return` lists only `Issued` assets.
4. **Masking by default:** Numbers, IMEIs, ICCIDs, and employee mobile numbers are masked in API responses by default. Explicit reveals return the full value and write a `"Number revealed"` activity log entry.
5. **No usage-based deactivation:** Never label a SIM `Inactive` because usage data is missing.
6. **Cost savings are advisory:** Cost savings and idle-but-billed flags are items for review only, never automatic deactivation.

---

## Contract & Architecture Decisions

### 1. `startFresh` / `loadSample` (No Production Reset Endpoints)

- Omit `startFresh` and `loadSample` from the production API.
- Dev-only reset/seed workflow uses `pnpm db:reset` and `pnpm db:seed` scripts that drop and re-migrate the schema (so append-only triggers are recreated cleanly), guarded by both `NODE_ENV !== "production"` and `ALLOW_DB_RESET=true`.
- The frontend will hide the `"Start with empty data"` and `"Load sample data"` sidebar buttons outside a dev flag (to be wired in Prompt 10).

### 2. Masking, Search, Exports, and Notifications

- **API responses:** `GET /assets` and `GET /assets/:id` mask `number` (`98450 ••• 201`), `imei` (`356938•••••2841`), and `iccid` (first 6 and last 4 digits, e.g. `899110••••••••••0421`) by default. Employee `mobile` is masked in API responses as well.
- **Server-side search & duplicates:** Search (`?q=...`) and duplicate checks (`isDuplicate`) query the unmasked columns in PostgreSQL, while returned payloads remain masked.
- **Exports:** CSV, Excel (`.xlsx`), and PDF exports use masked values by default. An explicit `"include full numbers"` export option requires explicit confirmation and writes one `"Number revealed"` activity log entry recording the report name, row count, and actor (`who`).
- **Notifications:** WhatsApp/notification jobs read the employee's full mobile number server-side only; full mobile numbers never leave the API in responses.

### 3. Employee Self-Service (`employee-items`, `employee-reminders`, `employee-return-transfer`)

- Uses random 128-bit opaque capability tokens (stored hashed in PostgreSQL, expiring in 7 days by default, revocable, scoped to one employee or one reminder). Links are sent via WhatsApp to the employee's mobile number on file. No employee logins or accounts exist.
- **Read access:** Viewing held items requires only the capability token.
- **Write actions:** Confirming a return, reporting lost/damaged, or requesting an extension requires the capability token plus a one-time 6-digit verification code sent to the employee's mobile.
- **Audit trail:** Every employee self-service action writes an activity log entry with the employee recorded as `who`.

### 4. Handover, Multi-Item Returns, and Two-Step Transfers

- **Schema:**
  - `HandoverBatch` (`token`, `codeHash`, `kind`: `ISSUE | RETURN | TRANSFER`, `state`, `expiresAt`, `attempts`)
  - `HandoverItem` (`assetId`, `condition`: `GOOD | DAMAGED`, `state`)
  - `TransferSession` links two handovers: release by the current holder and receipt by the new employee; a single operator approval moves the asset atomically once both are filled.
- **Exceptions & drafts:** Recording a return without the employee requires a department-head confirmation capability link. Suspension requests are stored as drafts only (never automatic suspension/deactivation).
- **Compatibility with `store.ts`:** Single-asset endpoints (`openHandover`, `verifyCode`, `submitEmployee`, `approveHandover`, `rejectHandover`) create or act on a `HandoverBatch` containing one `HandoverItem` and return the same response fields (including `assetId`) expected by `frontend/src/lib/store.ts`.

### 5. Minor Data Contract Rules

- **Mobile `charge`:** `POST /assets` accepts an optional `charge` field for `Mobile` assets representing purchase value (not a recurring monthly plan charge).
- **Code verification locking:** `verifyCode` enforces a maximum of 3 attempts server-side, persists `attempts` and transitions the handover to `LOCKED` on exhaustion, and compares the 6-digit code in constant time (`crypto.timingSafeEqual`). Client-side attempt tracking is UI-only. The operator must open a new handover to continue. Until Prompt 10, `LOCKED` is exposed as `"closed"` to remain compatible with the current frontend `HandoverState`.
- **`setAssetStatus` & `Assignment` lifecycle:**
  - Setting status to `"Available"` clears `holderId`, `issuedAt`, and `dueDate` (closing the open `Assignment` with `returnedAt`).
  - Setting status to `"Lost"` or `"Damaged"` preserves the last holder (`holderId`) and marks the open `Assignment` with `lostAt` or `damagedAt` (not `returnedAt`).
  - Reactivating an `"Inactive"` asset sets status to `"Issued"` when `holderId` exists, otherwise `"Available"`.
  - Every status change writes an activity log entry.
