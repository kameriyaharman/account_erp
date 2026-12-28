<?php

namespace App\Services;

use App\Models\AccountGroup;
use App\Models\Company;
use App\Models\Item;
use App\Models\Ledger;
use App\Models\Voucher;
use App\Support\CurrentCompany;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Every report reads from ledger_entries and stock_movements only, so all reports agree.
 * Balances are signed: positive = debit, negative = credit.
 */
class ReportService
{
    public function __construct(private CurrentCompany $current) {}

    private function companyId(): int
    {
        return $this->current->require()->id;
    }

    /** Net (debit - credit) per ledger for entries in [from, to]. from = null means from the beginning. */
    public function movements(?string $from, string $to): Collection
    {
        return DB::table('ledger_entries')
            ->where('company_id', $this->companyId())
            ->when($from, fn ($q) => $q->where('date', '>=', $from))
            ->where('date', '<=', $to)
            ->groupBy('ledger_id')
            ->selectRaw('ledger_id, SUM(debit) as debit, SUM(credit) as credit')
            ->get()
            ->keyBy('ledger_id');
    }

    public function ledgerBalance(Ledger $ledger, string $asOf): float
    {
        $row = DB::table('ledger_entries')->where('ledger_id', $ledger->id)->where('date', '<=', $asOf)
            ->selectRaw('COALESCE(SUM(debit),0) - COALESCE(SUM(credit),0) as bal')->first();

        return round((float) $ledger->opening_balance + (float) $row->bal, 2);
    }

    public function ledgerStatement(Ledger $ledger, string $from, string $to): array
    {
        $before = DB::table('ledger_entries')->where('ledger_id', $ledger->id)->where('date', '<', $from)
            ->selectRaw('COALESCE(SUM(debit),0) - COALESCE(SUM(credit),0) as bal')->first();
        $opening = round((float) $ledger->opening_balance + (float) $before->bal, 2);

        $rows = DB::table('ledger_entries as e')
            ->join('vouchers as v', 'v.id', '=', 'e.voucher_id')
            ->where('e.ledger_id', $ledger->id)
            ->whereBetween('e.date', [$from, $to])
            ->orderBy('e.date')->orderBy('e.id')
            ->get(['e.date', 'e.debit', 'e.credit', 'e.voucher_id', 'v.type', 'v.number', 'v.narration', 'v.party_name', 'v.reference_no']);

        // name of the other side of each voucher, for a readable "particulars" column
        $others = DB::table('ledger_entries as e')->join('ledgers as l', 'l.id', '=', 'e.ledger_id')
            ->whereIn('e.voucher_id', $rows->pluck('voucher_id'))->where('e.ledger_id', '!=', $ledger->id)
            ->orderByRaw('(e.debit + e.credit) desc')->get(['e.voucher_id', 'l.name'])->groupBy('voucher_id');

        $running = $opening;
        $out = $rows->map(function ($r) use (&$running, $others) {
            $running = round($running + $r->debit - $r->credit, 2);

            return [
                'date' => $r->date, 'voucher_id' => $r->voucher_id, 'type' => $r->type, 'number' => $r->number,
                'particulars' => optional($others->get($r->voucher_id))->first()->name ?? $r->party_name,
                'narration' => $r->narration, 'reference' => $r->reference_no, 'debit' => (float) $r->debit, 'credit' => (float) $r->credit,
                'balance' => $running,
            ];
        });

        return [
            'ledger' => $ledger->only(['id', 'name', 'type', 'gstin', 'phone']),
            'from' => $from, 'to' => $to, 'opening' => $opening,
            'total_debit' => round($rows->sum('debit'), 2), 'total_credit' => round($rows->sum('credit'), 2),
            'closing' => $running, 'rows' => $out->values(),
        ];
    }

    public function dayBook(string $from, string $to, ?string $type = null): Collection
    {
        $rows = Voucher::with('party:id,name', 'entries.ledger:id,name')
            ->whereBetween('date', [$from, $to])
            ->when($type, fn ($q) => $q->where('type', $type), fn ($q) => $q->whereNotIn('type', Voucher::DOC_TYPES))
            ->orderBy('date')->orderBy('id')
            ->get(['id', 'type', 'number', 'date', 'party_ledger_id', 'party_name', 'narration', 'taxable_amount', 'cgst', 'sgst', 'igst', 'total', 'status']);
        Voucher::labelled($rows);

        return $rows;
    }

    /** Closing balance for every ledger, grouped by primary group. */
    public function trialBalance(string $asOf): array
    {
        $moves = $this->movements(null, $asOf);
        $groups = AccountGroup::all()->keyBy('id');
        $rows = [];
        $totalDr = $totalCr = 0.0;

        foreach (Ledger::orderBy('name')->get() as $ledger) {
            $m = $moves->get($ledger->id);
            $bal = round((float) $ledger->opening_balance + ($m ? $m->debit - $m->credit : 0), 2);
            if ($bal == 0) {
                continue;
            }
            $primary = $this->primaryOf($groups, $ledger->group_id);
            $rows[] = [
                'ledger_id' => $ledger->id, 'ledger' => $ledger->name,
                'group' => $groups[$ledger->group_id]->name, 'primary_group' => $primary->name,
                'debit' => $bal > 0 ? $bal : 0, 'credit' => $bal < 0 ? -$bal : 0,
            ];
            $bal > 0 ? $totalDr += $bal : $totalCr -= $bal;
        }

        $openingStock = $this->stockValue(Carbon::parse($this->current->require()->books_begin)->subDay()->toDateString());

        return [
            'as_of' => $asOf, 'rows' => $rows, 'opening_stock' => $openingStock,
            'total_debit' => round($totalDr + $openingStock, 2), 'total_credit' => round($totalCr, 2),
            'difference' => round($totalDr + $openingStock - $totalCr, 2),
        ];
    }

    public function profitAndLoss(string $from, string $to): array
    {
        $moves = $this->movements($from, $to);
        $groups = AccountGroup::all()->keyBy('id');
        $sections = ['direct_income' => [], 'direct_expense' => [], 'indirect_income' => [], 'indirect_expense' => []];

        foreach (Ledger::all() as $ledger) {
            $primary = $this->primaryOf($groups, $ledger->group_id);
            if (! in_array($primary->nature, ['income', 'expense'], true)) {
                continue;
            }
            $m = $moves->get($ledger->id);
            $bal = $m ? round($m->debit - $m->credit, 2) : 0.0;
            if ($bal == 0) {
                continue;
            }
            $key = ($primary->affects_gross_profit ? 'direct_' : 'indirect_').$primary->nature;
            $amount = $primary->nature === 'income' ? -$bal : $bal;
            $sections[$key][$primary->name][] = ['ledger_id' => $ledger->id, 'ledger' => $ledger->name, 'amount' => $amount];
        }

        $sum = fn (array $section) => round(collect($section)->flatten(1)->sum('amount'), 2);
        $openingStock = $this->stockValue(Carbon::parse($from)->subDay()->toDateString());
        $closingStock = $this->stockValue($to);

        $grossProfit = round($sum($sections['direct_income']) + $closingStock - $openingStock - $sum($sections['direct_expense']), 2);
        $netProfit = round($grossProfit + $sum($sections['indirect_income']) - $sum($sections['indirect_expense']), 2);

        $shape = fn (array $section) => collect($section)->map(fn ($ledgers, $group) => [
            'group' => $group, 'total' => round(collect($ledgers)->sum('amount'), 2), 'ledgers' => $ledgers,
        ])->values();

        return [
            'from' => $from, 'to' => $to,
            'opening_stock' => $openingStock, 'closing_stock' => $closingStock,
            'direct_income' => $shape($sections['direct_income']),
            'direct_expense' => $shape($sections['direct_expense']),
            'indirect_income' => $shape($sections['indirect_income']),
            'indirect_expense' => $shape($sections['indirect_expense']),
            'gross_profit' => $grossProfit, 'net_profit' => $netProfit,
        ];
    }

    public function balanceSheet(string $asOf): array
    {
        $company = $this->current->require();
        $moves = $this->movements(null, $asOf);
        $groups = AccountGroup::all()->keyBy('id');
        $assets = $liabilities = $taxes = [];
        $openingSum = 0.0;

        foreach (Ledger::all() as $ledger) {
            $openingSum += (float) $ledger->opening_balance;
            $primary = $this->primaryOf($groups, $ledger->group_id);
            if (! in_array($primary->nature, ['asset', 'liability'], true)) {
                continue;
            }
            $m = $moves->get($ledger->id);
            $bal = round((float) $ledger->opening_balance + ($m ? $m->debit - $m->credit : 0), 2);
            if ($bal == 0) {
                continue;
            }
            // GST ledgers are shown together and netted (output tax minus input credit), like Tally
            if ($ledger->type === 'tax') {
                $taxes[] = ['ledger_id' => $ledger->id, 'ledger' => $ledger->name, 'bal' => $bal];

                continue;
            }
            // a ledger sits on the side its balance says, e.g. an overdrawn bank shows as a liability
            if ($bal > 0) {
                $assets[$primary->name][] = ['ledger_id' => $ledger->id, 'ledger' => $ledger->name, 'amount' => $bal];
            } else {
                $liabilities[$primary->name][] = ['ledger_id' => $ledger->id, 'ledger' => $ledger->name, 'amount' => -$bal];
            }
        }

        $netTax = array_sum(array_column($taxes, 'bal'));
        foreach ($taxes as $t) {
            if ($netTax <= 0) {
                $liabilities['Duties & Taxes'][] = ['ledger_id' => $t['ledger_id'], 'ledger' => $t['ledger'], 'amount' => -$t['bal']];
            } else {
                $assets['GST input credit'][] = ['ledger_id' => $t['ledger_id'], 'ledger' => $t['ledger'], 'amount' => $t['bal']];
            }
        }

        $openingStock = $this->stockValue(Carbon::parse($company->books_begin)->subDay()->toDateString());
        $closingStock = $this->stockValue($asOf);
        if ($closingStock != 0) {
            $assets['Current Assets'][] = ['ledger_id' => null, 'ledger' => 'Closing Stock', 'amount' => $closingStock];
        }

        $pl = $this->profitAndLoss(Carbon::parse($company->books_begin)->toDateString(), $asOf);
        $liabilities['Profit & Loss A/c'][] = ['ledger_id' => null, 'ledger' => 'Net profit for the period', 'amount' => $pl['net_profit']];

        $openingDiff = round($openingSum + $openingStock, 2);
        if ($openingDiff != 0) {
            $liabilities['Difference in Opening Balances'][] = ['ledger_id' => null, 'ledger' => 'Opening difference', 'amount' => $openingDiff];
        }

        $shape = fn (array $side) => collect($side)->map(fn ($ledgers, $group) => [
            'group' => $group, 'total' => round(collect($ledgers)->sum('amount'), 2), 'ledgers' => $ledgers,
        ])->values();
        $a = $shape($assets);
        $l = $shape($liabilities);

        return [
            'as_of' => $asOf, 'assets' => $a, 'liabilities' => $l,
            'total_assets' => round($a->sum('total'), 2), 'total_liabilities' => round($l->sum('total'), 2),
        ];
    }

    /** Weighted-average stock value on a date. */
    public function stockValue(string $asOf): float
    {
        return round($this->stockSummary($asOf)->sum('value'), 2);
    }

    public function stockSummary(string $asOf): Collection
    {
        // Like Tally: a credit note (sales return) lowers outwards and a debit note (purchase return) lowers
        // inwards, so returns do not change the average cost. Stock below zero is valued below zero too.
        $moves = DB::table('stock_movements as m')->join('vouchers as v', 'v.id', '=', 'm.voucher_id')
            ->where('m.company_id', $this->companyId())->where('m.date', '<=', $asOf)->where('v.status', 'posted')
            ->groupBy('m.item_id')
            ->selectRaw("m.item_id,
                SUM(CASE WHEN v.type = 'credit_note' THEN 0 ELSE m.qty_in END) - SUM(CASE WHEN v.type = 'debit_note' THEN m.qty_out ELSE 0 END) as qin,
                SUM(CASE WHEN v.type = 'debit_note' THEN 0 ELSE m.qty_out END) - SUM(CASE WHEN v.type = 'credit_note' THEN m.qty_in ELSE 0 END) as qout,
                SUM(CASE WHEN m.qty_in > 0 AND v.type <> 'credit_note' THEN m.value ELSE 0 END) - SUM(CASE WHEN m.qty_out > 0 AND v.type = 'debit_note' THEN m.value ELSE 0 END) as vin")
            ->get()->keyBy('item_id');

        return Item::with('unit:id,name', 'group:id,name')->where('type', 'goods')->where('track_stock', true)->orderBy('name')->get()
            ->map(function (Item $item) use ($moves) {
                $m = $moves->get($item->id);
                $inQty = (float) $item->opening_qty + ($m->qin ?? 0);
                $inValue = (float) $item->opening_value + ($m->vin ?? 0);
                $qty = round($inQty - ($m->qout ?? 0), 3);
                $avg = $inQty > 0 && $inValue > 0 ? $inValue / $inQty : (float) $item->purchase_price;

                return [
                    'item_id' => $item->id, 'name' => $item->name, 'group_id' => $item->item_group_id, 'group' => $item->group?->name, 'unit' => $item->unit?->name,
                    'opening_qty' => (float) $item->opening_qty, 'inward' => (float) ($m->qin ?? 0),
                    'outward' => (float) ($m->qout ?? 0), 'closing_qty' => $qty,
                    'rate' => round($avg, 2), 'value' => round($qty * $avg, 2),
                    'low' => $item->reorder_level !== null && $qty <= (float) $item->reorder_level,
                ];
            });
    }

    /** Stock ledger of one item, like Tally's stock item vouchers: every movement with running quantity. */
    public function stockItem(Item $item, string $from, string $to): array
    {
        $base = DB::table('stock_movements as m')->join('vouchers as v', 'v.id', '=', 'm.voucher_id')
            ->where('m.company_id', $this->companyId())->where('m.item_id', $item->id)->where('v.status', 'posted');
        $before = (clone $base)->where('m.date', '<', $from)->selectRaw('COALESCE(SUM(m.qty_in),0) as qin, COALESCE(SUM(m.qty_out),0) as qout, COALESCE(SUM(CASE WHEN m.qty_in > 0 THEN m.value ELSE 0 END),0) as vin')->first();
        $openQty = round((float) $item->opening_qty + $before->qin - $before->qout, 3);
        $rows = (clone $base)->whereBetween('m.date', [$from, $to])->orderBy('m.date')->orderBy('m.id')
            ->get(['m.date', 'm.qty_in', 'm.qty_out', 'm.rate', 'm.value', 'v.id as voucher_id', 'v.type', 'v.number', 'v.party_name', 'v.narration', 'v.party_ledger_id']);
        $parties = Ledger::whereIn('id', $rows->pluck('party_ledger_id')->filter())->pluck('name', 'id');
        $running = $openQty;
        $out = $rows->map(function ($r) use (&$running, $parties) {
            $running = round($running + $r->qty_in - $r->qty_out, 3);

            return ['date' => $r->date, 'voucher_id' => $r->voucher_id, 'type' => $r->type, 'number' => $r->number,
                'particulars' => $parties[$r->party_ledger_id] ?? $r->party_name ?? $r->narration,
                'in' => (float) $r->qty_in, 'out' => (float) $r->qty_out, 'rate' => (float) $r->rate, 'value' => (float) $r->value, 'balance' => $running];
        });
        $summary = $this->stockSummary($to)->firstWhere('item_id', $item->id);

        return [
            'item' => ['id' => $item->id, 'name' => $item->name, 'unit' => $item->unit?->name, 'hsn_sac' => $item->hsn_sac],
            'from' => $from, 'to' => $to, 'opening_qty' => $openQty, 'rows' => $out->values(),
            'total_in' => round($rows->sum('qty_in'), 3), 'total_out' => round($rows->sum('qty_out'), 3),
            'closing_qty' => $running, 'rate' => $summary['rate'] ?? 0, 'closing_value' => $summary['value'] ?? 0,
        ];
    }

    /** Outward and inward supplies by GST rate, and net tax payable. Credit/debit notes reduce their side. */
    public function gstSummary(string $from, string $to): array
    {
        $rows = DB::table('voucher_items as i')->join('vouchers as v', 'v.id', '=', 'i.voucher_id')
            ->where('v.company_id', $this->companyId())->where('v.status', 'posted')
            ->whereIn('v.type', Voucher::INVOICE_TYPES)->whereBetween('v.date', [$from, $to])
            ->groupBy('v.type', 'i.gst_rate', 'i.tax_category', 'i.rcm')
            ->selectRaw('v.type, i.gst_rate, i.tax_category, i.rcm, SUM(i.taxable_value) as taxable, SUM(i.cgst) as cgst, SUM(i.sgst) as sgst, SUM(i.igst) as igst, SUM(i.cess) as cess')
            ->get();
        // sales under reverse charge: the customer pays that GST, so it is not ours to pay (value stays in outward supplies)
        $outRcm = ['taxable' => 0.0, 'cgst' => 0.0, 'sgst' => 0.0, 'igst' => 0.0, 'cess' => 0.0];
        $rows = $rows->map(function ($r) use (&$outRcm) {
            if ((bool) $r->rcm && in_array($r->type, Voucher::SALES_INVOICE_TYPES, true)) {
                $sign = $r->type === 'credit_note' ? -1 : 1;
                foreach ($outRcm as $k => $v) {
                    $outRcm[$k] = round($v + $sign * (float) $r->{$k}, 2);
                }
                $r->cgst = $r->sgst = $r->igst = $r->cess = 0;
            }

            return $r;
        });

        $side = function (array $mains, string $note) use ($rows) {
            return $rows->whereIn('type', [...$mains, $note])->groupBy(fn ($r) => $r->tax_category.'|'.(float) $r->gst_rate)
                ->map(function ($group) use ($note) {
                    $sign = fn ($r) => $r->type === $note ? -1 : 1;
                    $first = $group->first();

                    return [
                        'tax_category' => $first->tax_category, 'gst_rate' => (float) $first->gst_rate,
                        'taxable' => round($group->sum(fn ($r) => $sign($r) * $r->taxable), 2),
                        'cgst' => round($group->sum(fn ($r) => $sign($r) * $r->cgst), 2),
                        'sgst' => round($group->sum(fn ($r) => $sign($r) * $r->sgst), 2),
                        'igst' => round($group->sum(fn ($r) => $sign($r) * $r->igst), 2),
                        'cess' => round($group->sum(fn ($r) => $sign($r) * $r->cess), 2),
                    ];
                })->sortBy('gst_rate')->values();
        };

        $outward = $side(['sales', 'sales_debit_note'], 'credit_note');
        $inward = $side(['purchase'], 'debit_note');
        // reverse charge: tax we pay ourselves on those purchases (it is also in the input credit above)
        $rcm = DB::table('voucher_items as i')->join('vouchers as v', 'v.id', '=', 'i.voucher_id')
            ->where('v.company_id', $this->companyId())->where('v.status', 'posted')->where('i.rcm', true)
            ->whereIn('v.type', ['purchase', 'debit_note'])->whereBetween('v.date', [$from, $to])
            ->selectRaw("SUM(CASE WHEN v.type = 'debit_note' THEN -i.taxable_value ELSE i.taxable_value END) as taxable, SUM(CASE WHEN v.type = 'debit_note' THEN -i.cgst ELSE i.cgst END) as cgst, SUM(CASE WHEN v.type = 'debit_note' THEN -i.sgst ELSE i.sgst END) as sgst, SUM(CASE WHEN v.type = 'debit_note' THEN -i.igst ELSE i.igst END) as igst, SUM(CASE WHEN v.type = 'debit_note' THEN -i.cess ELSE i.cess END) as cess")
            ->first();
        // plus RCM on payment / journal entries (accounts with an RCM rate)
        $extra = app(GstReturnsService::class)->rcmEntryLines($from, $to);
        $rcmRow = ['taxable' => round((float) ($rcm->taxable ?? 0) + $extra->sum('txval'), 2)];
        $net = [];
        foreach (['cgst', 'sgst', 'igst', 'cess'] as $h) {
            $rcmRow[$h] = round((float) ($rcm->{$h} ?? 0) + $extra->sum($h), 2);
            $net[$h] = round($outward->sum($h) + $rcmRow[$h] - $inward->sum($h), 2);
        }

        return ['from' => $from, 'to' => $to, 'outward' => $outward, 'inward' => $inward, 'rcm' => $rcmRow, 'outward_rcm' => $outRcm, 'net_payable' => $net];
    }

    /** Batch / lot-wise stock of one item: in, out and balance, with mfg and expiry dates. */
    public function batches(Item $item): array
    {
        $rows = DB::table('stock_movements')->where('company_id', $this->companyId())->where('item_id', $item->id)
            ->groupBy('batch_no', 'lot_no')
            ->selectRaw('batch_no, lot_no, MAX(mfg_date) as mfg_date, MAX(exp_date) as exp_date, SUM(qty_in) as qty_in, SUM(qty_out) as qty_out, MIN(date) as first_date')
            ->get()->map(fn ($r) => [
                'batch_no' => $r->batch_no, 'lot_no' => $r->lot_no, 'mfg_date' => $r->mfg_date ? substr($r->mfg_date, 0, 10) : null, 'exp_date' => $r->exp_date ? substr($r->exp_date, 0, 10) : null,
                'qty_in' => round((float) $r->qty_in, 3), 'qty_out' => round((float) $r->qty_out, 3), 'balance' => round((float) $r->qty_in - (float) $r->qty_out, 3),
                'expired' => $r->exp_date && substr($r->exp_date, 0, 10) < now()->toDateString(),
            ]);
        $opening = (float) $item->opening_qty;
        if ($opening != 0.0) {
            $none = $rows->search(fn ($r) => ! $r['batch_no'] && ! $r['lot_no']);
            if ($none === false) {
                $rows->push(['batch_no' => null, 'lot_no' => null, 'mfg_date' => null, 'exp_date' => null, 'qty_in' => $opening, 'qty_out' => 0.0, 'balance' => $opening, 'expired' => false]);
            } else {
                $r = $rows[$none];
                $r['qty_in'] += $opening;
                $r['balance'] += $opening;
                $rows[$none] = $r;
            }
        }

        return ['item' => ['id' => $item->id, 'name' => $item->name, 'unit' => $item->unit?->name, 'batch_fields' => $item->batch_fields ?? []],
            'rows' => $rows->sortBy([['exp_date', 'asc'], ['batch_no', 'asc']])->values(), 'balance' => round($rows->sum('balance'), 3)];
    }

    public function hsnSummary(string $from, string $to, string $side = 'sales'): Collection
    {
        [$main, $note] = $side === 'sales' ? [['sales', 'sales_debit_note'], 'credit_note'] : [['purchase'], 'debit_note'];

        return DB::table('voucher_items as i')->join('vouchers as v', 'v.id', '=', 'i.voucher_id')
            ->where('v.company_id', $this->companyId())->where('v.status', 'posted')
            ->whereIn('v.type', [...$main, $note])->whereBetween('v.date', [$from, $to])
            ->groupBy('i.hsn_sac', 'i.unit', 'i.gst_rate')
            ->selectRaw('i.hsn_sac, i.unit, i.gst_rate,
                SUM(CASE WHEN v.type = ? THEN -i.qty ELSE i.qty END) as qty,
                SUM(CASE WHEN v.type = ? THEN -i.taxable_value ELSE i.taxable_value END) as taxable,
                SUM(CASE WHEN v.type = ? THEN -(i.cgst+i.sgst+i.igst+i.cess) ELSE (i.cgst+i.sgst+i.igst+i.cess) END) as tax', [$note, $note, $note])
            ->orderBy('i.hsn_sac')->get();
    }

    public function register(string $type, string $from, string $to, ?bool $rcm = null): Collection
    {
        return Voucher::with('party:id,name,gstin', 'items:id,voucher_id,line_kind,description,hsn_sac,qty,unit,rate,discount_percent,taxable_value,gst_rate,cgst,sgst,igst,cess,total')
            ->when(in_array($type, Voucher::ENTRY_TYPES, true), fn ($q) => $q->with('entries:id,voucher_id,ledger_id,debit,credit', 'entries.ledger:id,name'))
            ->where('type', $type)->whereBetween('date', [$from, $to])
            ->when($rcm !== null, fn ($q) => $q->where('reverse_charge', $rcm))
            ->orderBy('date')->orderBy('id')->get();
    }

    /** Party balances: receivables (Dr balances) and payables (Cr balances), with overdue days. */
    /**
     * Sundry debtors / creditors exactly as Tally: every ledger under that group (and its sub-groups),
     * with its signed balance. For debtors a credit balance (advance received) shows as negative;
     * for creditors a debit balance (advance paid) shows as negative. The total equals the balance sheet figure.
     */
    public function outstanding(string $kind, string $asOf): Collection
    {
        $code = $kind === 'receivable' ? 'sundry_debtors' : 'sundry_creditors';
        $root = AccountGroup::where('system_code', $code)->first();
        if (! $root) {
            return collect();
        }
        $sign = $kind === 'receivable' ? 1 : -1;
        $moves = $this->movements(null, $asOf);
        // the sub-group right under Sundry Debtors / Creditors that each ledger sits in (Customers, Dealers, a city...)
        $groups = AccountGroup::get(['id', 'parent_id', 'name'])->keyBy('id');
        $top = function (int $gid) use ($groups, $root) {
            for ($g = $groups->get($gid), $n = 0; $g && $n < 20; $g = $groups->get($g->parent_id), $n++) {
                if ((int) $g->parent_id === (int) $root->id) {
                    return $g;
                }
            }

            return null;
        };

        return Ledger::whereIn('group_id', $this->groupIds($root->id))->orderBy('name')->get()->map(function (Ledger $l) use ($moves, $asOf, $sign, $top) {
            $m = $moves->get($l->id);
            $bal = round($sign * ((float) $l->opening_balance + ($m ? $m->debit - $m->credit : 0)), 2);
            $oldestDue = $bal > 0 ? Voucher::where('party_ledger_id', $l->id)->where('status', 'posted')->whereNotNull('due_date')
                ->where('due_date', '<', $asOf)->min('due_date') : null;

            $sub = $top($l->group_id);

            return ['ledger_id' => $l->id, 'name' => $l->name, 'phone' => $l->phone, 'city' => $l->city, 'balance' => $bal,
                'group_id' => $sub?->id, 'group' => $sub?->name,
                'overdue_days' => $oldestDue ? Carbon::parse($oldestDue)->diffInDays(Carbon::parse($asOf)) : 0];
        })->filter(fn ($r) => $r['balance'] != 0)->sortByDesc('balance')->values();
    }

    /** A group and all groups under it. */
    public function groupIds(int $groupId): array
    {
        $all = AccountGroup::get(['id', 'parent_id'])->groupBy('parent_id');
        $ids = [$groupId];
        for ($i = 0; $i < count($ids); $i++) {
            foreach ($all->get($ids[$i], collect()) as $child) {
                $ids[] = $child->id;
            }
        }

        return $ids;
    }

    /**
     * Tally "Group Summary": the sub-groups and ledgers directly under a group, each with its
     * closing balance as on a date in Debit / Credit columns.
     */
    public function groupSummary(AccountGroup $group, string $asOf): array
    {
        $moves = $this->movements(null, $asOf);
        $ledgers = Ledger::orderBy('name')->get();
        $bal = fn (Ledger $l) => round((float) $l->opening_balance + (($m = $moves->get($l->id)) ? $m->debit - $m->credit : 0), 2);
        $rows = [];
        foreach (AccountGroup::where('parent_id', $group->id)->orderBy('name')->get() as $sub) {
            $ids = $this->groupIds($sub->id);
            $b = round($ledgers->whereIn('group_id', $ids)->sum(fn ($l) => $bal($l)), 2);
            if ($b != 0) {
                $rows[] = ['kind' => 'group', 'id' => $sub->id, 'name' => $sub->name, 'balance' => $b];
            }
        }
        foreach ($ledgers->where('group_id', $group->id) as $l) {
            if (($b = $bal($l)) != 0) {
                $rows[] = ['kind' => 'ledger', 'id' => $l->id, 'name' => $l->name, 'balance' => $b];
            }
        }
        $c = $this->current->require();

        return [
            'group' => ['id' => $group->id, 'name' => $group->name, 'parent_id' => $group->parent_id],
            'company' => ['name' => $c->name, 'address' => $c->address, 'city' => $c->city, 'pincode' => $c->pincode, 'phone' => $c->phone, 'gstin' => $c->gstin],
            'from' => Company::fyStartFor($asOf)->toDateString(), 'to' => $asOf,
            'rows' => $rows,
            'debit' => round(array_sum(array_map(fn ($r) => max($r['balance'], 0), $rows)), 2),
            'credit' => round(array_sum(array_map(fn ($r) => max(-$r['balance'], 0), $rows)), 2),
        ];
    }

    public function dashboard(string $today): array
    {
        $company = $this->current->require();
        $monthStart = Carbon::parse($today)->startOfMonth()->toDateString();
        $sum = fn (string $type, string $from) => (float) Voucher::where('type', $type)->where('status', 'posted')
            ->whereBetween('date', [$from, $today])->sum('total');

        $cashBank = Ledger::whereIn('type', ['cash', 'bank'])->get()
            ->map(fn ($l) => ['ledger_id' => $l->id, 'name' => $l->name, 'type' => $l->type, 'balance' => $this->ledgerBalance($l, $today)]);

        $trend = collect(range(5, 0))->map(function ($back) use ($today) {
            $month = Carbon::parse($today)->startOfMonth()->subMonths($back);
            $range = [$month->toDateString(), $month->copy()->endOfMonth()->toDateString()];
            $taxable = fn (string $type) => round((float) Voucher::where('type', $type)->where('status', 'posted')
                ->whereBetween('date', $range)->sum('taxable_amount'), 2);

            return ['month' => $month->format('M y'), 'sales' => $taxable('sales'), 'purchase' => $taxable('purchase')];
        });

        $gst = $this->gstSummary($monthStart, $today)['net_payable'];

        return [
            'company' => $company->only(['id', 'name', 'gstin']),
            'sales_this_month' => $sum('sales', $monthStart),
            'purchase_this_month' => $sum('purchase', $monthStart),
            'receivable' => round($this->outstanding('receivable', $today)->where('balance', '>', 0)->sum('balance'), 2),
            'payable' => round($this->outstanding('payable', $today)->where('balance', '>', 0)->sum('balance'), 2),
            'cash_bank' => $cashBank,
            'gst_payable_this_month' => round(max(array_sum($gst), 0), 2),
            'trend' => $trend,
            'recent' => tap(Voucher::with('party:id,name', 'entries.ledger:id,name')->whereNotIn('type', Voucher::DOC_TYPES)->latest('id')->limit(8)->get(['id', 'type', 'number', 'date', 'party_ledger_id', 'party_name', 'total', 'status']), fn ($r) => Voucher::labelled($r)),
            'low_stock' => $this->stockSummary($today)->where('low', true)->values()->take(5),
        ];
    }

    private function primaryOf(Collection $groups, int $groupId): AccountGroup
    {
        $g = $groups[$groupId];
        while ($g->parent_id) {
            $g = $groups[$g->parent_id];
        }

        return $g;
    }
}
