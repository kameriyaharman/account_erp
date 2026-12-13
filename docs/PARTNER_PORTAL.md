# ClearTally Partner Portal

Partners (resellers) sign up, finish KYC, add clients, track subscriptions and earn commission.
The master admin controls everything from the admin panel.

## Pages

- Public: `/partner/signup` (details + all 8 agreements), `/set-password` (one-time link), `/forgot-password`.
- Partner (logs in at `/login`, lands on `/partner`): Dashboard, My Clients, Add New Client, My Commission,
  Commission Wallet, Withdraw Commission, Renewal Management, Sales Performance, Leaderboard,
  Thailand Trip Incentive, KYC & Bank Details, Partner Profile, Terms & Conditions, Support & Helpdesk, Notifications.
- Master admin: Partners (KYC / bank approval, partner-wise rates, adjust commission), Customers & subscriptions
  (mark payment received, refund, change partner mapping, trial date), Plans & commission, Withdrawals,
  Thailand trip & leaderboard, Partner agreements (versions + acceptance records), Partner support, Partner reports.

## Business rules (where they live)

| Rule | Code |
| --- | --- |
| KYC approval activates the partner | `PartnerAdminController::decideKyc` |
| Customer ID `CT000123`, partner ID `CTP00012` | `Tenant::booted`, `PartnerAuthController::register` |
| Duplicate client check (email, mobile, GSTIN) | `PartnerPortalController::addClient` |
| Partner never sees client books or passwords (invite link) | `PartnerService::customerRow`, `PartnerAuthController::linkFor` |
| Commission on payment, % or fixed, partner-wise override, renewal rate, minimum plan amount | `PartnerService::commissionFor`, `activate` |
| Plan prices are before GST, shown as "₹2,499/- + GST"; GST (plan gst_rate, default 18%) and total are stored on each subscription; commission is on the price before GST | `Plan` price_label, `Subscription::booted` |
| Hold period then available; reversal on refund/cancel | `PartnerService::settle`, `cancel` |
| One withdrawal request per calendar month (rejected ones do not count) | `PartnerService::withdrawBlock` |
| One 3-day trial extension per client, after trial ends (or any time, setting) | `PartnerService::trialEligibility` |
| Updated agreement needs fresh acceptance before adding clients / withdrawing | `PartnerService::pendingDocuments` |
| Every action logged (IP, user agent) | `partner_activities` table |

KYC is manual (free): Aadhaar is never stored in full, only the last 4 digits; documents are on the private
`local` disk (`storage/app/private/partners/{id}`) and served only to the partner and the master admin.
PAN and bank account number are encrypted with `APP_KEY`. Cheque OCR runs in the browser (tesseract.js,
files served from `/ocr/`). Paid providers (Aadhaar OTP, penny drop, SMS, WhatsApp API) can be added later.

Email (welcome, OTP, notifications, password links) uses Brevo when `BREVO_API_KEY` and `MAIL_FROM_ADDRESS`
are set. Without them, sign-up OTP and 2-step login are skipped and partners share the client's login link on WhatsApp.

## Server cron

Reminders (trial ending, renewal due in 30/15/7 days, expired) and releasing held commission run daily:

```
* * * * * cd ~/cleartally-app && php artisan schedule:run >> /dev/null 2>&1
```

(or once a day: `php artisan partners:daily`). Commission is also released whenever a partner opens the wallet.

## API (all under `/api/v1`, Bearer token from `/auth/login`)

Public: `GET partner/agreements`, `POST partner/otp`, `POST partner/register`, `POST auth/forgot`, `POST auth/set-password`.

Partner: `GET partner/me`, `PUT partner/profile`, `POST partner/kyc` (multipart), `POST partner/bank` (multipart),
`GET partner/files/{photo|pan|aadhaar|bank}`, `GET partner/dashboard`, `GET partner/plans`, public `GET plans` (home page price cards), `GET|POST partner/clients`,
`GET partner/clients/{id}`, `POST partner/clients/{id}/extend-trial|renew|invite`, `GET partner/commissions`,
`GET|POST partner/withdrawals`, `GET partner/performance|leaderboard|incentives`, `GET partner/legal`,
`POST partner/legal/accept`, `GET partner/notifications`, `POST partner/notifications/read`, `GET partner/activity`,
`GET|POST partner/tickets`, `GET partner/reports/{customers|renewals|commission|withdrawals|performance}?format=xlsx|json`.

Master admin (subscription / licence / trial / renewal management):
`GET admin/partners`, `GET|PUT admin/partners/{id}`, `POST admin/partners/{id}/kyc|bank`, `GET admin/partners/{id}/files/{kind}`,
`GET|PUT admin/partner-settings`, `POST admin/plans`, `PUT admin/plans/{id}`, `GET admin/customers`,
`POST admin/customers/{tenant}/subscriptions`, `PUT admin/customers/{tenant}/partner`, `PUT admin/customers/{tenant}/trial`,
`POST admin/subscriptions/{id}/paid`, `POST admin/subscriptions/{id}/cancel`, `GET admin/commissions`, `POST admin/commissions/adjust`,
`GET admin/withdrawals`, `PUT admin/withdrawals/{id}`, `GET|POST admin/incentives`, `PUT admin/incentives/{id}`,
`POST admin/incentives/{id}/winners`, `GET admin/legal`, `POST admin/legal/{key}`, `GET admin/tickets`, `PUT admin/tickets/{id}`,
`GET admin/partner-activity`, `GET admin/partner-reports/{partner-sales|partner-commission|acquisition|renewals|withdrawals|kyc|incentives}`.

Tests: `backend/tests/Feature/PartnerPortalTest.php`.

## Online payment (Razorpay)

- Master admin: Admin > Online payments. Enter the Razorpay Key ID, Key secret and Webhook secret (stored encrypted in `platform_settings`; `.env` `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` work as a fallback). Add the webhook shown on that page in Razorpay with events `order.paid` and `payment.captured`.
- Customer: "See plans" on the dashboard (or the "plan has ended" bar) shows price + GST, Buy / Renew and a pending subscription to pay. `POST my-plan/checkout`, `POST my-plan/pay/{ref}`.
- Partner: every subscription has a payment link `/pay/{token}` (no login). The partner sends it on WhatsApp from My Clients, Add client or Renew. `GET pay/{token}`, `POST pay/{token}/order`.
- After Razorpay checkout the browser calls `POST payments/verify` (HMAC signature check), and the webhook `POST razorpay/webhook` does the same if the browser was closed. Both call `PartnerService::activate` once (row lock), which starts the plan and credits partner commission. "Mark paid" stays for cash / bank transfer.
