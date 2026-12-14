import { Link, useLocation } from 'react-router-dom'
import { Mail } from 'lucide-react'
import { Wordmark } from '../components/Logo'
import { Pricing } from './Landing'

/** Business details shown on the policy pages (Razorpay website review). */
export const COMPANY = {
  legal: 'Chatturai Productions Private Limited',
  brand: 'ClearTally',
  site: 'cleartally.in',
  email: 'support@cleartally.in',
}

export const LEGAL_LINKS = [
  ['/about', 'About us'], ['/contact', 'Contact us'], ['/pricing', 'Pricing'], ['/terms', 'Terms & conditions'],
  ['/privacy', 'Privacy policy'], ['/refund-policy', 'Refund & cancellation'], ['/delivery-policy', 'Delivery policy'],
] as const

const C = COMPANY
const UPDATED = '14-12-2026'

type Page = { title: string; body: React.ReactNode }

const PAGES: Record<string, Page> = {
  '/about': { title: 'About us', body: <>
    <p><b>{C.brand}</b> ({C.site}) is an online accounting and GST billing software for small and medium businesses in India. It is owned and run by <b>{C.legal}</b>, a company registered in India.</p>
    <p>With {C.brand} a business can make GST invoices, keep stock, record payments and receipts, match bank statements, see reports like profit and loss and balance sheet, and prepare GSTR-1. It works in the web browser on a computer, tablet or phone, and can import data from Tally.</p>
    <p>{C.brand} is sold as a yearly subscription. Every new account gets a free trial first. Plans and prices are on our <Link to="/pricing">pricing page</Link>. We also work with partners (resellers and accountants) who help businesses start with {C.brand}.</p>
  </> },
  '/contact': { title: 'Contact us', body: <>
    <p>We are happy to help with sales, billing, payments or using the software.</p>
    <div className="not-prose my-4 rounded-2xl border border-slate-200 bg-white p-5">
      <p className="font-bold text-slate-900">{C.legal}</p>
      <p className="text-slate-600">Owner and operator of {C.brand}</p>
      <p className="mt-3 flex items-center gap-2"><Mail className="size-4 text-brand-700" /><a href={`mailto:${C.email}`} className="font-semibold text-brand-700">{C.email}</a></p>
      <p className="mt-1 text-sm text-slate-600">Website: https://{C.site}</p>
    </div>
    <p>We reply to emails within 1 working day (Monday to Saturday, 10 am to 6 pm IST). Logged-in customers can also use <b>Help & support</b> inside the app. For a payment question please write your Customer ID (for example CT000123) and the payment reference.</p>
  </> },
  '/terms': { title: 'Terms & conditions', body: <>
    <p>These terms apply to the use of {C.brand} ({C.site}), a service of <b>{C.legal}</b> ("we", "us"). By creating an account or paying for a plan you agree to these terms.</p>
    <h2>1. The service</h2><p>{C.brand} is online accounting and GST billing software, provided as a subscription. We may improve or change features from time to time. We try to keep the service running all the time, but short breaks for maintenance or reasons outside our control can happen.</p>
    <h2>2. Account</h2><p>You must give correct details when you sign up and keep your password safe. You are responsible for everything done with your login, including by users you add. Tell us at once at {C.email} if you think your account has been misused.</p>
    <h2>3. Free trial and plans</h2><p>New accounts get a free trial. After the trial you need a paid plan to keep adding entries. Plans, prices and limits (users, companies, features) are shown on the <Link to="/pricing">pricing page</Link> and inside the app. Prices are in Indian Rupees and GST is charged on top as per law.</p>
    <h2>4. Payment</h2><p>Payments are collected online through Razorpay (UPI, cards, net banking, wallets) or as agreed with us. A plan starts as soon as the payment is confirmed. A renewal starts after the current plan ends. There is no automatic debit: you choose when to renew.</p>
    <h2>5. Your data</h2><p>The accounting data you enter belongs to you. We keep it safe and use it only to give you the service, as explained in our <Link to="/privacy">privacy policy</Link>. You can download your reports and export to Tally at any time. You are responsible for the correctness of your entries and GST returns; {C.brand} is a tool and not tax or legal advice.</p>
    <h2>6. Fair use</h2><p>Do not use {C.brand} for anything illegal, do not try to break or overload the service, and do not access other people's data.</p>
    <h2>7. Ending the service</h2><p>You may stop using {C.brand} at any time. If a plan is not renewed, the account becomes view-only after it ends. We may suspend an account that breaks these terms or does not pay.</p>
    <h2>8. Liability</h2><p>To the extent allowed by law, our total liability for any claim is limited to the amount you paid us in the 12 months before the claim. We are not liable for indirect losses such as loss of profit.</p>
    <h2>9. Law</h2><p>These terms follow the laws of India. Refunds and cancellations follow our <Link to="/refund-policy">refund & cancellation policy</Link>. Questions: {C.email}.</p>
  </> },
  '/privacy': { title: 'Privacy policy', body: <>
    <p>This policy explains how <b>{C.legal}</b> ("we") collects and uses information on {C.brand} ({C.site}).</p>
    <h2>What we collect</h2><ul><li>Account details: name, email, mobile number, business name, GSTIN and address.</li><li>Accounting data you enter: parties, items, invoices, payments, bank statements and reports.</li><li>Payment details: plan, amount and the payment reference from Razorpay. We do not see or store your card number, UPI PIN or bank password; Razorpay handles them.</li><li>Basic technical data: IP address, browser and login times, for security.</li></ul>
    <h2>How we use it</h2><p>Only to run the service: to log you in, save and show your books, make reports and GST files, take payment for plans, give support and send important messages about your account. We do not sell your data and do not use your accounting data for advertising.</p>
    <h2>Who we share it with</h2><p>Only service providers we need to run {C.brand}: our hosting provider, Razorpay for payments, and an email provider for account emails. If you use the GST portal, e-invoice or e-way bill features, the data you choose is sent to those government systems. If a {C.brand} partner set up your account, the partner can see your contact and plan details, but not your books. We share data with authorities only when the law requires it.</p>
    <h2>Security and storage</h2><p>Data is sent over HTTPS and stored on secured servers. Passwords are stored encrypted. We keep your data while your account is active and for a reasonable time after, so you can come back; you can ask us to delete it.</p>
    <h2>Your choices</h2><p>You can see and change your details in the app, download your data, or ask for deletion by writing to {C.email}.</p>
    <h2>Changes</h2><p>We may update this policy; the date below shows the latest version.</p>
  </> },
  '/refund-policy': { title: 'Refund & cancellation policy', body: <>
    <p>This policy applies to {C.brand} subscriptions sold by <b>{C.legal}</b>.</p>
    <h2>Free trial first</h2><p>Every new account gets a free trial with the main features, so you can check {C.brand} before paying.</p>
    <h2>Cancellation</h2><p>There is no automatic renewal or auto-debit. You can stop at any time by simply not renewing. If you want to cancel a plan you just bought, write to {C.email} within <b>7 days of payment</b> with your Customer ID and payment reference.</p>
    <h2>Refunds</h2><ul><li>A cancellation request made within 7 days of payment gets a full refund.</li><li>After 7 days, the plan stays active till its end date and the amount is not refunded.</li><li>If you were charged twice, or paid but the plan did not start, we refund the extra or failed amount in full.</li></ul>
    <h2>How refunds are paid</h2><p>Approved refunds are sent back to the same payment method (UPI, card, bank) through Razorpay within <b>5 to 7 working days</b>. Your bank may take a few more days to show it.</p>
    <h2>Contact</h2><p>Email {C.email} for any refund or cancellation request.</p>
  </> },
  '/delivery-policy': { title: 'Shipping & delivery policy', body: <>
    <p>{C.brand} is online software. Nothing is shipped physically.</p>
    <h2>Delivery</h2><p>After a successful payment, the plan is switched on in your {C.brand} account <b>at once</b> (usually within a minute). You use it by logging in at https://{C.site} with your email and password. A payment confirmation is shown on screen.</p>
    <h2>If the plan does not start</h2><p>If money was taken but the plan has not started within 24 hours, email {C.email} with your Customer ID and payment reference. We will switch it on or refund the amount as per our <Link to="/refund-policy">refund policy</Link>.</p>
  </> },
}

/** Public business pages: about, contact, terms, privacy, refund, delivery (shown logged in or out). */
export default function Legal() {
  const { pathname } = useLocation()
  const page = PAGES[pathname] ?? PAGES['/terms']
  const pricing = pathname === '/pricing'
  return (
    <div className="min-h-dvh bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-5 py-4"><Link to="/" className="flex items-center gap-2"><img src="/icon.svg" className="size-8" alt="" /><Wordmark className="text-xl" /></Link><Link to="/" className="text-sm font-semibold text-brand-700">Home</Link></div>
      </header>
      {pricing ? <main className="bg-white"><Pricing /><p className="pb-10 text-center text-sm text-slate-600">Pay online with Razorpay (UPI, cards, net banking) after you sign up. See our <Link to="/refund-policy" className="font-semibold text-brand-700">refund policy</Link>.</p></main> : <main className="mx-auto max-w-4xl px-5 py-10">
        <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">{page.title}</h1>
        <p className="mt-1 text-sm text-slate-500">{C.brand} by {C.legal} · Last updated {UPDATED}</p>
        <article className="legal mt-6 space-y-3 rounded-3xl border border-slate-200 bg-white p-6 text-[15px] leading-relaxed text-slate-700 md:p-8">{page.body}</article>
      </main>}
      <LegalFooter />
    </div>
  )
}

export function LegalFooter() {
  return (
    <footer className="border-t border-slate-200 bg-white">
      <div className="mx-auto max-w-6xl px-5 py-6 text-sm text-slate-500 md:px-8">
        <nav className="flex flex-wrap gap-x-4 gap-y-2">{LEGAL_LINKS.map(([to, label]) => <Link key={to} to={to} className="hover:text-brand-800">{label}</Link>)}</nav>
        <p className="mt-3">© {new Date().getFullYear()} {C.brand} is a product of {C.legal}. · <a href={`mailto:${C.email}`} className="hover:text-brand-800">{C.email}</a></p>
      </div>
    </footer>
  )
}
