# SIM Desk: what changed (dynamic data pass 1)

New shared data layer: `src/lib/store.ts` (assets, people, handovers, activity log; saved in the browser's localStorage and synced across tabs).
Helpers: `src/lib/QrCode.tsx` (real QR codes), `src/lib/exporter.ts` (real CSV, Excel and PDF downloads).
New packages: qrcode, xlsx, jspdf, jspdf-autotable. Run `pnpm install` (or `npm install`) to refresh the lockfile.

## Now dynamic
- Register new: saves a real record, next inventory ID (SIM-0422...), duplicate check on number, ICCID, IMEI, real QR, download PNG.
- Inventory: reads the store; search, status, department, operator, employee and date filters all work; counts are real; PDF/Excel/CSV export only the filtered rows; drawer shows real history, QR and working actions (Issue, Record return, Mark lost, Reactivate, Mark found).
- Handovers > Issue: lists only Available assets with real counts; opening a handover creates a 10-minute session with a QR and a 6-digit code; the dialog follows the employee's real progress and Approve/Reject write to the store.
- Employee pages: scan opens arrival, the code is verified against the open handover, the form submits the employee's own details, and the waiting page turns Approved or Rejected from the real decision.
- Activity: real log of every action, filters, real exports.
- Home: numbers and the to-do list are computed from the data; Chase opens WhatsApp and logs it. "Start with empty data" and "Load sample data" are in the sidebar.

## Still hardcoded (next pass)
Return, Transfer, Bills, Analytics, Downloads, Prototype, System, employee-items, employee-return-transfer, employee-reminders, employee-messages.

## Important
localStorage lives in one browser, so the employee's own phone cannot see the operator's data yet. For real use, replace the functions in `store.ts` with calls to a small backend (the pages call only those functions).
