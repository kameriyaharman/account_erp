<?php

namespace App\Services;

use App\Models\AccountGroup;
use App\Models\Company;
use App\Models\Ledger;
use App\Support\CurrentCompany;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;

/**
 * Profit & loss and balance sheet in the Tally horizontal layout:
 * debit side on the left (purchases, expenses, liabilities), credit side on the right (sales, income, assets).
 * Each primary group shows its total; under it, its sub-groups and own ledgers with their amounts.
 *
 * Row: ['label', 'amount' (outer column, null = none), 'kind' => group|line|subtotal|total, 'children' => [...]]
 * Child: ['label', 'amount' (inner column, may be negative = shown as (-)), 'ledger_id'?, 'ledgers'? (for annexure)]
 */
class StatementLayout
{
    private Collection $groups;

    private Collection $ledgers;

    public function __construct(private ReportService $reports, private CurrentCompany $current) {}

    private function load(): void
    {
        $this->groups ??= AccountGroup::all()->keyBy('id');
        $this->ledgers ??= Ledger::all();
    }

    /** Signed (debit +) balance per ledger id, from the given movements, optionally with opening balances. */
    private function balances(Collection $moves, bool $withOpening): array
    {
        $out = [];
        foreach ($this->ledgers as $l) {
            $m = $moves->get($l->id);
            $out[$l->id] = round(($withOpening ? (float) $l->opening_balance : 0) + ($m ? $m->debit - $m->credit : 0), 2);
        }

        return $out;
    }

    private function primaries(array $natures): Collection
    {
        // Tally's order of primary groups; groups added by the user come after, in the order they were made
        $order = ['capital', 'loans_liability', 'current_liabilities', 'suspense', 'fixed_assets', 'investments', 'current_assets',
            'purchase_accounts', 'direct_expenses', 'sales_accounts', 'direct_incomes', 'indirect_expenses', 'indirect_incomes'];

        return $this->groups->whereNull('parent_id')->filter(fn ($g) => in_array($g->nature, $natures, true))
            ->sortBy(fn ($g) => [($i = array_search($g->system_code, $order, true)) === false ? 99 : $i, $g->id])->values();
    }

    private function descendantIds(int $groupId): array
    {
        $ids = [$groupId];
        foreach ($this->groups->where('parent_id', $groupId) as $child) {
            $ids = [...$ids, ...$this->descendantIds($child->id)];
        }

        return $ids;
    }

    /**
     * A primary group as a row. $sign: +1 when the side shows debit balances as positive (left of P&L, assets),
     * -1 when it shows credit balances as positive.
     */
    private function groupRow(AccountGroup $g, array $bal, int $sign, bool $keepEmpty = false): ?array
    {
        $children = [];
        foreach ($this->groups->where('parent_id', $g->id)->sortBy('id') as $sub) {
            $ids = $this->descendantIds($sub->id);
            $ledgers = $this->ledgers->whereIn('group_id', $ids)->map(fn ($l) => ['label' => $l->name, 'ledger_id' => $l->id, 'amount' => round($sign * $bal[$l->id], 2)])
                ->filter(fn ($r) => $r['amount'] != 0)->values()->all();
            $sum = round(array_sum(array_column($ledgers, 'amount')), 2);
            if ($ledgers) {
                $children[] = ['label' => $sub->name, 'amount' => $sum, 'group_id' => $sub->id, 'ledgers' => $ledgers];
            }
        }
        foreach ($this->ledgers->where('group_id', $g->id) as $l) {
            $amt = round($sign * $bal[$l->id], 2);
            if ($amt != 0) {
                $children[] = ['label' => $l->name, 'amount' => $amt, 'ledger_id' => $l->id];
            }
        }
        $total = round(array_sum(array_column($children, 'amount')), 2);
        if (! $children && ! $keepEmpty) {
            return null;
        }

        return ['label' => $g->name, 'group_id' => $g->id, 'amount' => $children ? $total : null, 'kind' => 'group', 'children' => $children];
    }

    private function header(string $title, string $from, string $to): array
    {
        $c = $this->current->require();

        return [
            'title' => $title, 'from' => $from, 'to' => $to,
            'company' => ['name' => $c->name, 'address' => $c->address, 'city' => $c->city, 'pincode' => $c->pincode, 'phone' => $c->phone, 'gstin' => $c->gstin],
        ];
    }

    private function sum(array $rows): float
    {
        return round(array_sum(array_map(fn ($r) => (float) ($r['amount'] ?? 0), $rows)), 2);
    }

    public function profitAndLoss(string $from, string $to): array
    {
        $this->load();
        $bal = $this->balances($this->reports->movements($from, $to), false);
        $opening = $this->reports->stockValue(Carbon::parse($from)->subDay()->toDateString());
        $closing = $this->reports->stockValue($to);

        $direct = fn (string $nature) => $this->primaries([$nature])->where('affects_gross_profit', true);
        $indirect = fn (string $nature) => $this->primaries([$nature])->where('affects_gross_profit', false);

        // trading part
        $left = [['label' => 'Opening Stock', 'amount' => $opening ?: null, 'kind' => 'group', 'children' => []]];
        foreach ($direct('expense') as $g) {
            $left[] = $this->groupRow($g, $bal, 1, true);
        }
        $right = [];
        foreach ($direct('income') as $g) {
            $right[] = $this->groupRow($g, $bal, -1, true);
        }
        // closing stock sits on the credit side; a negative closing stock is shown on the debit side, as Tally does
        if ($closing >= 0) {
            $right[] = ['label' => 'Closing Stock', 'amount' => $closing ?: null, 'kind' => 'group', 'children' => []];
        } else {
            $left[] = ['label' => 'Closing Stock', 'amount' => -$closing, 'kind' => 'group', 'children' => [['label' => 'Closing Stock', 'amount' => $closing]]];
        }
        $gp = round($this->sum($right) - $this->sum($left), 2);
        if ($gp >= 0) {
            $left[] = ['label' => 'Gross Profit c/o', 'amount' => $gp, 'kind' => 'line', 'children' => []];
        } else {
            $right[] = ['label' => 'Gross Loss c/o', 'amount' => -$gp, 'kind' => 'line', 'children' => []];
        }
        $tradingTotal = max($this->sum($left), $this->sum($right));
        $left[] = ['label' => '', 'amount' => $tradingTotal, 'kind' => 'subtotal', 'children' => []];
        $right[] = ['label' => '', 'amount' => $tradingTotal, 'kind' => 'subtotal', 'children' => []];

        // profit & loss part
        $l2 = $gp < 0 ? [['label' => 'Gross Loss b/f', 'amount' => -$gp, 'kind' => 'line', 'children' => []]] : [];
        $r2 = $gp >= 0 ? [['label' => 'Gross Profit b/f', 'amount' => $gp, 'kind' => 'line', 'children' => []]] : [];
        foreach ($indirect('expense') as $g) {
            $l2[] = $this->groupRow($g, $bal, 1, true);
        }
        foreach ($indirect('income') as $g) {
            $r2[] = $this->groupRow($g, $bal, -1, true);
        }
        $np = round($this->sum($r2) - $this->sum($l2), 2);
        if ($np >= 0) {
            $l2[] = ['label' => 'Nett Profit', 'amount' => $np, 'kind' => 'line', 'children' => []];
        } else {
            $r2[] = ['label' => 'Nett Loss', 'amount' => -$np, 'kind' => 'line', 'children' => []];
        }
        $total = max($this->sum($l2), $this->sum($r2));

        return [
            ...$this->header('Profit & Loss A/c', $from, $to),
            'left' => [...array_values(array_filter($left)), ...array_values(array_filter($l2))],
            'right' => [...array_values(array_filter($right)), ...array_values(array_filter($r2))],
            'total' => $total, 'gross_profit' => $gp, 'net_profit' => $np,
            'left_title' => 'Particulars', 'right_title' => 'Particulars',
        ];
    }

    public function balanceSheet(string $to, ?string $periodFrom = null): array
    {
        $this->load();
        $company = $this->current->require();
        $bal = $this->balances($this->reports->movements(null, $to), true);
        $fyStart = Company::fyStartFor($to);
        $booksBegin = Carbon::parse($company->books_begin);
        $from = $fyStart->lt($booksBegin) ? $booksBegin->toDateString() : $fyStart->toDateString();
        if ($periodFrom) {
            $from = max($periodFrom, $booksBegin->toDateString());
        }
        if ($from > $to) { // a date before the books begin: never show "01-04-26 to 31-03-26"
            $from = $fyStart->toDateString();
        }

        $left = $right = [];
        foreach ($this->primaries(['asset', 'liability']) as $g) {
            // Tally puts a group on the side of its net balance: a liability group with a debit balance shows under assets
            $ids = $this->descendantIds($g->id);
            $net = round(array_sum(array_map(fn ($l) => $bal[$l->id], $this->ledgers->whereIn('group_id', $ids)->all())), 2);
            $isAssetSide = $net == 0 ? $g->nature === 'asset' : $net > 0;
            $row = $this->groupRow($g, $bal, $isAssetSide ? 1 : -1);
            if ($g->system_code === 'current_assets') {
                $closing = $this->reports->stockValue($to);
                if ($closing != 0) {
                    $row ??= ['label' => $g->name, 'amount' => 0, 'kind' => 'group', 'children' => []];
                    array_unshift($row['children'], ['label' => 'Closing Stock', 'amount' => round($isAssetSide ? $closing : -$closing, 2)]);
                    $row['amount'] = round(array_sum(array_column($row['children'], 'amount')), 2);
                }
            }
            if ($row) {
                $isAssetSide ? $right[] = $row : $left[] = $row;
            }
        }

        // profit & loss account: earlier years (opening) and this year (current period)
        $begin = $booksBegin->toDateString();
        $before = Carbon::parse($from)->subDay()->toDateString();
        $openingPl = $from > $begin ? $this->reports->profitAndLoss($begin, $before)['net_profit'] : 0.0;
        $current = $this->reports->profitAndLoss($from, $to)['net_profit'];
        $pl = round($openingPl + $current, 2);
        $plRow = ['label' => 'Profit & Loss A/c', 'kind' => 'group', 'children' => array_values(array_filter([
            $openingPl != 0 ? ['label' => 'Opening Balance', 'amount' => round($pl >= 0 ? $openingPl : -$openingPl, 2)] : null,
            ['label' => 'Current Period', 'amount' => round($pl >= 0 ? $current : -$current, 2)],
        ]))];
        $plRow['amount'] = abs($pl);
        $pl >= 0 ? $left[] = $plRow : $right[] = $plRow;

        // opening balances that do not tally (e.g. only part of the books was entered)
        $openingSum = round($this->ledgers->sum(fn ($l) => (float) $l->opening_balance) + $this->reports->stockValue($booksBegin->copy()->subDay()->toDateString()), 2);
        if ($openingSum != 0) {
            $row = ['label' => 'Difference in opening balances', 'amount' => abs($openingSum), 'kind' => 'group', 'children' => []];
            $openingSum > 0 ? $left[] = $row : $right[] = $row;
        }

        return [
            ...$this->header('Balance Sheet', $from, $to),
            'left' => $left, 'right' => $right,
            'total' => max($this->sum($left), $this->sum($right)),
            'total_left' => $this->sum($left), 'total_right' => $this->sum($right),
            'left_title' => 'Liabilities', 'right_title' => 'Assets',
        ];
    }
}
