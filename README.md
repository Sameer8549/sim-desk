# SIM Desk

SIM Desk is an institutional SIM card and mobile device inventory and handover management application. It helps an operator desk register SIM cards and mobile devices, manage employee issuance and QR/6-digit-code verified handovers, track returns and transfers, monitor bills and analytics, and export inventory and activity reports (CSV, Excel, and PDF).

## Monorepo Layout

- `frontend/` — React + Vite + TypeScript + Tailwind CSS web application (currently backed by a browser `localStorage` data store in `frontend/src/lib/store.ts`)
- `backend/` — Reserved for the backend service (not implemented yet)
- `docs/` — Project documentation (see [frontend-changes.md](docs/frontend-changes.md))

## Getting Started

Prerequisites: Node.js 22+ and `pnpm` 10+.

```bash
pnpm install
pnpm dev:frontend
```

## Verification

```bash
pnpm typecheck:frontend
pnpm build:frontend
```
