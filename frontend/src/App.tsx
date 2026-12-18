import { reloadIfStale } from './lib/update'
import { useEffect } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './lib/auth'
import Layout from './components/Layout'
import { PageHeader, Spinner } from './components/ui'
import { ForgotPassword, Login, SetPassword, Signup } from './pages/Auth'
import PartnerLayout from './components/PartnerLayout'
import { PartnerSignup } from './pages/partner/Signup'
import { AddClient, CommissionWallet, Leaderboard, MyClients, MyCommission, Notifications, PartnerDashboard, SalesPerformance, Support, ThailandTrip, WithdrawCommission } from './pages/partner/Portal'
import { KycBank, PartnerProfile, Terms } from './pages/partner/Account'
import { AdminEmails } from './pages/admin/AdminEmails'
import { AdminCommission, AdminCustomers, AdminIncentives, AdminLegal, AdminPartner, AdminPayments, AdminPartnerReports, AdminPartners, AdminTickets, AdminWithdrawals } from './pages/admin/PartnerAdmin'
import Dashboard from './pages/Dashboard'
import InvoiceForm from './pages/InvoiceForm'
import { BulkPrint, JournalForm, MoneyForm, VoucherList, VoucherView } from './pages/Vouchers'
import { StockJournalForm } from './pages/StockJournal'
import { PartyForm, PartyList } from './pages/Parties'
import { ItemForm, ItemList } from './pages/Items'
import Accounts from './pages/Accounts'
import { Gstr1 } from './pages/Gstr1'
import { Gstr2a, Gstr3b, RcmSummary } from './pages/GstReturns'
import { Landing } from './pages/Landing'
import { Admin } from './pages/Admin'
import { AdminApi } from './pages/AdminApi'
import AdminLayout from './components/AdminLayout'
import { BalanceSheet, CashBankBook, DayBook, Gst, LedgerReport, Outstanding, ProfitLoss, Register, ReportsHome, StockReport, StockItemReport, TrialBalance, GroupSummary, Depreciation } from './pages/Reports'
import { NewCompany, PasswordSettings, Settings } from './pages/Settings'
import Bank from './pages/Bank'
import DataTools from './pages/DataTools'
import SharedInvoice, { SharedLedger } from './pages/Shared'
import PayLink from './pages/PayLink'
import Legal from './pages/Legal'

const INVOICE_ROUTES = [
  { path: 'sales', type: 'sales', title: 'Sales', newLabel: 'New invoice' },
  { path: 'purchases', type: 'purchase', title: 'Purchases', newLabel: 'New bill' },
  { path: 'sales-returns', type: 'credit_note', title: 'Sales returns', newLabel: 'New credit note' },
  { path: 'purchase-returns', type: 'debit_note', title: 'Purchase returns', newLabel: 'New debit note' },
  { path: 'sales-debit-notes', type: 'sales_debit_note', title: 'Debit notes to customers', newLabel: 'New debit note' },
  { path: 'quotations', type: 'quotation', title: 'Quotations', newLabel: 'New quotation' },
  { path: 'proforma-invoices', type: 'proforma', title: 'Proforma invoices', newLabel: 'New proforma' },
  { path: 'sales-orders', type: 'sales_order', title: 'Sales orders', newLabel: 'New sales order' },
  { path: 'delivery-challans', type: 'delivery_challan', title: 'Delivery challans', newLabel: 'New challan' },
  { path: 'purchase-orders', type: 'purchase_order', title: 'Purchase orders', newLabel: 'New purchase order' },
] as const

export default function App() {
  const { user, partner, loading } = useAuth()
  const { pathname } = useLocation()
  useEffect(() => { reloadIfStale() }, [pathname])
  if (pathname === '/set-password') return <SetPassword />
  if (pathname.startsWith('/share/')) return <Routes><Route path="/share/ledger/:id/:sig" element={<SharedLedger />} /><Route path="/share/:id/:sig" element={<SharedInvoice />} /></Routes>
  if (['/about', '/contact', '/pricing', '/terms', '/privacy', '/refund-policy', '/delivery-policy'].includes(pathname)) return <Legal />
  if (pathname.startsWith('/pay/')) return <Routes><Route path="/pay/:token" element={<PayLink />} /></Routes>
  if (loading) return <Spinner />

  if (!user) {
    return (
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/partner/signup" element={<PartnerSignup />} />
        <Route path="/partner" element={<PartnerSignup />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="*" element={<Login />} />
      </Routes>
    )
  }

  if (user.is_super_admin) {
    return (
      <Routes>
        <Route element={<AdminLayout />}>
          <Route path="admin" element={<Admin />} />
          <Route path="admin/partners" element={<AdminPartners />} />
          <Route path="admin/partners/:id" element={<AdminPartner />} />
          <Route path="admin/customers" element={<AdminCustomers />} />
          <Route path="admin/commission" element={<AdminCommission />} />
          <Route path="admin/payments" element={<AdminPayments />} />
          <Route path="admin/emails" element={<AdminEmails />} />
          <Route path="admin/withdrawals" element={<AdminWithdrawals />} />
          <Route path="admin/incentives" element={<AdminIncentives />} />
          <Route path="admin/legal" element={<AdminLegal />} />
          <Route path="admin/tickets" element={<AdminTickets />} />
          <Route path="admin/partner-reports" element={<AdminPartnerReports />} />
          <Route path="admin/api" element={<AdminApi />} />
          <Route path="admin/password" element={<div className="max-w-3xl"><PageHeader title="Login and password" /><PasswordSettings /></div>} />
          <Route path="*" element={<Navigate to="/admin" />} />
        </Route>
      </Routes>
    )
  }

  if (partner) {
    return (
      <Routes>
        <Route element={<PartnerLayout />}>
          <Route path="partner" element={<PartnerDashboard />} />
          <Route path="partner/clients" element={<MyClients />} />
          <Route path="partner/clients/new" element={<AddClient />} />
          <Route path="partner/commission" element={<MyCommission />} />
          <Route path="partner/wallet" element={<CommissionWallet />} />
          <Route path="partner/withdraw" element={<WithdrawCommission />} />
          <Route path="partner/renewals" element={<MyClients renewals key="renewals" />} />
          <Route path="partner/performance" element={<SalesPerformance />} />
          <Route path="partner/leaderboard" element={<Leaderboard />} />
          <Route path="partner/thailand" element={<ThailandTrip />} />
          <Route path="partner/kyc" element={<KycBank />} />
          <Route path="partner/profile" element={<PartnerProfile />} />
          <Route path="partner/terms" element={<Terms />} />
          <Route path="partner/support" element={<Support />} />
          <Route path="partner/notifications" element={<Notifications />} />
          <Route path="partner/signup" element={<Navigate to="/partner/kyc" />} />
          <Route path="*" element={<Navigate to="/partner" />} />
        </Route>
      </Routes>
    )
  }

  return (
    <Routes>
      <Route path="/login" element={<Navigate to="/" />} />
      <Route path="/signup" element={<Navigate to="/" />} />
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        {INVOICE_ROUTES.map((r) => [
          <Route key={r.path} path={r.path} element={<VoucherList types={r.type} title={r.title} base={`/${r.path}`} newLabel={r.newLabel} />} />,
          <Route key={r.path + 'n'} path={`${r.path}/new`} element={<InvoiceForm key="new" type={r.type} />} />,
          <Route key={r.path + 'p'} path={`${r.path}/print`} element={<BulkPrint type={r.type} base={`/${r.path}`} title={r.title} />} />,
          <Route key={r.path + 'e'} path={`${r.path}/:id/edit`} element={<InvoiceForm type={r.type} />} />,
          <Route key={r.path + 'v'} path={`${r.path}/:id`} element={<VoucherView base={`/${r.path}`} />} />,
        ])}
        <Route path="money" element={<VoucherList types="receipt,payment,contra,journal" title="Payment / Receipt" base="/money" newLabel="New entry" />} />
        <Route path="money/new" element={<MoneyForm />} />
        <Route path="money/:id/edit" element={<MoneyForm />} />
        <Route path="money/:id" element={<VoucherView base="/money" />} />
        <Route path="stock-journal" element={<VoucherList types="stock_journal" title="Stock journal" base="/stock-journal" newLabel="New stock journal" />} />
        <Route path="stock-journal/new" element={<StockJournalForm />} />
        <Route path="stock-journal/:id/edit" element={<StockJournalForm />} />
        <Route path="stock-journal/:id" element={<VoucherView base="/stock-journal" />} />
        <Route path="journal/new" element={<JournalForm />} />
        <Route path="journal/:id/edit" element={<JournalForm />} />
        <Route path="parties" element={<PartyList />} />
        <Route path="parties/new" element={<PartyForm />} />
        <Route path="parties/:id/edit" element={<PartyForm />} />
        <Route path="items" element={<ItemList />} />
        <Route path="items/new" element={<ItemForm />} />
        <Route path="items/:id/edit" element={<ItemForm />} />
        <Route path="accounts" element={<Accounts />} />
        <Route path="reports" element={<ReportsHome />} />
        <Route path="reports/profit-loss" element={<ProfitLoss />} />
        <Route path="reports/balance-sheet" element={<BalanceSheet />} />
        <Route path="reports/trial-balance" element={<TrialBalance />} />
        <Route path="reports/day-book" element={<DayBook />} />
        <Route path="reports/ledger/:id" element={<LedgerReport />} />
        <Route path="reports/cash-book" element={<CashBankBook kind="cash" />} />
        <Route path="reports/bank-book" element={<CashBankBook kind="bank" />} />
        <Route path="reports/stock" element={<StockReport />} />
        <Route path="reports/stock/:id" element={<StockItemReport />} />
        <Route path="reports/outstanding" element={<Outstanding />} />
        <Route path="reports/group/:id" element={<GroupSummary />} />
        <Route path="reports/depreciation" element={<Depreciation />} />
        <Route path="reports/register/:type" element={<Register />} />
        <Route path="gst" element={<Gst />} />
        <Route path="gst/gstr1" element={<Gstr1 />} />
        <Route path="gst/gstr3b" element={<Gstr3b />} />
        <Route path="gst/gstr2a" element={<Gstr2a />} />
        <Route path="gst/rcm" element={<RcmSummary />} />
        <Route path="bank" element={<Bank />} />
        <Route path="tally" element={<DataTools />} />
        <Route path="settings" element={<Settings />} />
        <Route path="settings/new-company" element={<NewCompany />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Route>
    </Routes>
  )
}
