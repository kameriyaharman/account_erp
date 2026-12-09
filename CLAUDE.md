# ClearTally: notes for contributors

- `backend/` Laravel 13 API, `frontend/` React + Vite. User-facing text is simple English (target: non-accountants), Indian formats (₹, 1,00,000, DD-MM-YYYY).
- Never write ledger_entries or stock_movements directly: go through `App\Services\VoucherService` (create / update / cancel / createRaw). It enforces debit = credit and the period lock.
- Company-owned models use the `BelongsToCompany` trait (global scope on `X-Company-Id`). Date columns use `StoresPlainDates` so range filters behave the same on MySQL and SQLite.
- Signed balances: positive = debit, negative = credit. Tally uses the opposite sign; only `TallyService` converts.
- Run `cd backend && php artisan test` and `cd frontend && npx tsc --noEmit -p .` before pushing.
