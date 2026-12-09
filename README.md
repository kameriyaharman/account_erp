# ClearTally

Cloud (SaaS) accounting, GST billing and inventory for Indian businesses. Simple enough for anyone, works on phone and desktop, keyboard-fast for accountants.

| Part | Stack | Folder |
| --- | --- | --- |
| API | Laravel 13, PHP 8.3+, MySQL 8 (SQLite for tests) | `backend/` |
| Web app | React 19 + Vite + TypeScript + Tailwind, installable PWA | `frontend/` |

Plan and module list: see the project plan doc. Deployment: [docs/DEPLOY.md](docs/DEPLOY.md).

## What works today

- Sign-up creates the account, first company, Indian chart of accounts, GST ledgers and units
- Multiple companies per account, roles (owner, admin, accountant, sales, viewer), audit log
- Sales, purchase, sales return, purchase return with automatic CGST+SGST or IGST from place of supply
- Money received, money paid, bank/cash transfer, journal; edit and cancel with audit trail
- Stock in/out from invoices, weighted-average valuation, low-stock alerts
- Reports: dashboard, ledger, day book, trial balance, P&L, balance sheet, stock, receivables/payables with overdue days, sales/purchase registers, GST summary, HSN summary, CSV export, print/PDF
- **Tally import and export** (XML: groups, ledgers, units, stock items, vouchers)
- **Bank statement upload** (PDF, Excel, CSV): reads lines, matches with existing entries, suggests accounts (learns from you), posts in one tap, bank reconciliation
- Mobile: bottom navigation, big + button, WhatsApp share and payment reminders
- Desktop: Ctrl+K command palette, Alt+S sale, Alt+P purchase, Alt+R receipt, Alt+Y payment, Alt+C contra, Alt+J journal, Ctrl+Enter save

## Run locally

```bash
# API
cd backend
composer install
cp .env.example .env && php artisan key:generate
touch database/database.sqlite && php artisan migrate
php artisan serve            # http://127.0.0.1:8000

# Web app (second terminal)
cd frontend
npm install
npm run dev                  # http://localhost:5173 (proxies /api to :8000)
```

Tests: `cd backend && php artisan test`

## How the books stay correct

Every screen saves a voucher through `app/Services/VoucherService.php` (the posting engine). It writes double-entry lines to `ledger_entries` and stock lines to `stock_movements` in one database transaction, and refuses anything where debit ≠ credit. All reports read only those two tables, so ledgers, trial balance, P&L, balance sheet, stock and GST always agree. Each company's rows carry `company_id`, and the `X-Company-Id` header selects the company for every API call.
