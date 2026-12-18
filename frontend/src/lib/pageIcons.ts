import {
  CreditCard, ArrowLeftRight, BarChart3, BookOpen, Boxes, Building2, Calendar, ClipboardList, FileSpreadsheet, FileText, Home, Landmark, Layers,
  NotebookPen, Package, Receipt, RotateCcw, Scale, Settings, ShoppingCart, TrendingDown, TrendingUp, Truck, Users, Wallet, FileJson, ShieldCheck, Handshake, UserPlus, BadgeIndianRupee, HandCoins, CalendarClock, Trophy, Plane, UserRound, ScrollText, LifeBuoy, Bell, Ticket, FileBarChart, KeyRound, type LucideIcon } from 'lucide-react'

// Longest prefix wins, so /reports/balance-sheet beats /reports.
const MAP: [string, LucideIcon][] = [
  ['/reports/profit-loss', TrendingUp], ['/reports/balance-sheet', Scale], ['/reports/trial-balance', BookOpen],
  ['/reports/day-book', Calendar], ['/reports/cash-book', Wallet], ['/reports/bank-book', Landmark],
  ['/reports/outstanding', Users], ['/reports/stock', Package], ['/reports/register', FileSpreadsheet],
  ['/reports/ledger', NotebookPen], ['/reports/group', Layers], ['/reports/depreciation', TrendingDown], ['/reports', BarChart3],
  ['/sales-returns', RotateCcw], ['/purchase-returns', RotateCcw], ['/sales-debit-notes', RotateCcw], ['/sales', FileText], ['/purchases', ShoppingCart],
  ['/quotations', ClipboardList], ['/proforma-invoices', ClipboardList], ['/sales-orders', ClipboardList], ['/purchase-orders', ClipboardList],
  ['/delivery-challans', Truck], ['/money', Wallet], ['/journal', NotebookPen], ['/stock-journal', Boxes], ['/bank', Landmark],
  ['/parties', Users], ['/items', Package], ['/accounts', BookOpen], ['/gst/gstr1', FileJson], ['/gst/gstr3b', FileSpreadsheet], ['/gst/gstr2a', ArrowLeftRight], ['/gst/rcm', RotateCcw], ['/gst', Receipt], ['/tally', ArrowLeftRight],
  ['/partner/clients/new', UserPlus], ['/partner/clients', Users], ['/partner/commission', BadgeIndianRupee], ['/partner/wallet', Wallet], ['/partner/withdraw', HandCoins],
  ['/partner/renewals', CalendarClock], ['/partner/performance', TrendingUp], ['/partner/leaderboard', Trophy], ['/partner/thailand', Plane], ['/partner/kyc', ShieldCheck],
  ['/partner/profile', UserRound], ['/partner/terms', ScrollText], ['/partner/support', LifeBuoy], ['/partner/notifications', Bell], ['/partner', Handshake],
  ['/admin/partners', Handshake], ['/admin/customers', Building2], ['/admin/commission', BadgeIndianRupee], ['/admin/payments', CreditCard], ['/admin/withdrawals', HandCoins], ['/admin/incentives', Plane],
  ['/admin/legal', ScrollText], ['/admin/tickets', Ticket], ['/admin/partner-reports', FileBarChart], ['/admin/password', KeyRound],
  ['/admin/api', Truck], ['/admin', ShieldCheck], ['/settings/new-company', Building2], ['/settings', Settings], ['/', Home],
]

export function pageIcon(path: string): LucideIcon {
  return MAP.find(([p]) => (p === '/' ? path === '/' : path === p || path.startsWith(p + '/') || path.startsWith(p + '?')))?.[1] ?? FileText
}
