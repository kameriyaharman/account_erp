<?php

namespace App\Services;

use App\Models\AccountGroup;
use App\Models\Ledger;
use App\Models\Voucher;
use App\Support\CurrentCompany;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Depreciation on fixed assets, worked out from each asset account's own settings
 * (WDV or SLM, rate % per year, put-to-use date, residual value).
 * Amounts are pro-rata by days used in the period. Posting makes one journal:
 * Dr Depreciation (indirect expense), Cr each asset.
 */
class DepreciationService
{
    public function __construct(private ReportService $reports, private VoucherService $vouchers, private CurrentCompany $current) {}

    public function schedule(string $from, string $to): array
    {
        $root = AccountGroup::where('system_code', 'fixed_assets')->first();
        $ids = $root ? $this->reports->groupIds($root->id) : [];
        $depVoucherIds = $this->depVoucherIds();
        $yearDays = Carbon::parse($from)->diffInDays(Carbon::parse($from)->addYear());
        $rows = [];
        foreach (Ledger::whereIn('group_id', $ids)->orderBy('name')->get() as $l) {
            $entries = DB::table('ledger_entries')->where('ledger_id', $l->id)->where('date', '<=', $to)->get(['voucher_id', 'date', 'debit', 'credit']);
            $isDep = fn ($e) => in_array($e->voucher_id, $depVoucherIds, true);
            $before = $entries->filter(fn ($e) => $e->date < $from);
            $opening = round((float) $l->opening_balance + $before->sum(fn ($e) => $e->debit - $e->credit), 2);
            $cost = round((float) $l->opening_balance + $entries->reject($isDep)->sum(fn ($e) => $e->debit - $e->credit), 2);
            $during = $entries->filter(fn ($e) => $e->date >= $from)->reject($isDep);
            $additions = round($during->sum('debit'), 2);
            $deletions = round($during->sum('credit'), 2);
            $posted = round($entries->filter(fn ($e) => $e->date >= $from)->filter($isDep)->sum(fn ($e) => $e->credit - $e->debit), 2);

            $rate = (float) $l->dep_rate;
            $dep = 0.0;
            if ($rate > 0 && $l->dep_method) {
                $start = max($from, $l->dep_from ? Carbon::parse($l->dep_from)->toDateString() : $from);
                $days = fn (string $d) => $d > $to ? 0 : Carbon::parse(max($d, $start))->diffInDays(Carbon::parse($to)) + 1;
                $base = $l->dep_method === 'slm' ? max($cost - $additions + $deletions, 0) : max($opening, 0);
                $dep = $base * $rate / 100 * $days($from) / $yearDays;
                foreach ($during as $e) {
                    $dep += ($e->debit - $e->credit) * $rate / 100 * $days(substr($e->date, 0, 10)) / $yearDays;
                }
                $room = $opening + $additions - $deletions - (float) $l->residual_value;
                $dep = round(max(min($dep, $room), 0), 2);
            }
            if ($opening == 0 && $additions == 0 && $dep == 0 && $posted == 0) {
                continue;
            }
            $rows[] = [
                'ledger_id' => $l->id, 'name' => $l->name, 'category' => $l->asset_category,
                'method' => $l->dep_method, 'rate' => $rate, 'dep_from' => $l->dep_from,
                'opening' => $opening, 'additions' => $additions, 'deletions' => $deletions,
                'depreciation' => $dep, 'posted' => $posted, 'to_post' => round(max($dep - $posted, 0), 2),
                'closing' => round($opening + $additions - $deletions - max($dep, $posted), 2),
            ];
        }

        return ['from' => $from, 'to' => $to, 'rows' => $rows,
            'total' => round(array_sum(array_column($rows, 'depreciation')), 2),
            'to_post' => round(array_sum(array_column($rows, 'to_post')), 2)];
    }

    /** Post the depreciation still due for the period as one journal dated the period end. */
    public function post(string $from, string $to): Voucher
    {
        $rows = array_filter($this->schedule($from, $to)['rows'], fn ($r) => $r['to_post'] > 0);
        if (! $rows) {
            throw ValidationException::withMessages(['to' => 'Nothing to post: depreciation for this period is already posted, or no asset has a rate.']);
        }
        $total = round(array_sum(array_column($rows, 'to_post')), 2);
        $entries = [['ledger_id' => $this->depLedger()->id, 'debit' => $total, 'credit' => 0]];
        foreach ($rows as $r) {
            $entries[] = ['ledger_id' => $r['ledger_id'], 'debit' => 0, 'credit' => $r['to_post'], 'narration' => "Depreciation {$r['rate']}% ".strtoupper((string) $r['method'])];
        }

        return $this->vouchers->create([
            'type' => 'journal', 'date' => $to, 'entries' => $entries,
            'narration' => 'Depreciation on fixed assets for '.Carbon::parse($from)->format('d-m-Y').' to '.Carbon::parse($to)->format('d-m-Y'),
            'meta' => ['kind' => 'depreciation', 'from' => $from, 'to' => $to],
        ]);
    }

    private function depVoucherIds(): array
    {
        return Voucher::where('type', 'journal')->where('status', 'posted')->get(['id', 'meta'])
            ->filter(fn ($v) => ($v->meta['kind'] ?? null) === 'depreciation')->pluck('id')->all();
    }

    private function depLedger(): Ledger
    {
        $l = Ledger::where('name', 'Depreciation')->first();
        if ($l) {
            return $l;
        }
        $group = AccountGroup::where('system_code', 'indirect_expenses')->firstOrFail();

        return Ledger::create(['name' => 'Depreciation', 'type' => 'general', 'group_id' => $group->id, 'opening_balance' => 0]);
    }
}
