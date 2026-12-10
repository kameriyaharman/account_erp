<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AccountGroup;
use App\Models\Company;
use App\Models\Item;
use App\Models\Ledger;
use App\Services\ReportService;
use App\Services\StatementLayout;
use Illuminate\Http\Request;

class ReportController extends Controller
{
    public function __construct(private ReportService $reports) {}

    /** Defaults: current financial year up to today. */
    private function period(Request $request): array
    {
        $this->ensureCan($request, 'reports.view');
        $request->validate(['from' => 'nullable|date', 'to' => 'nullable|date|after_or_equal:from']);
        $to = $request->input('to', now()->toDateString());
        $from = $request->input('from', Company::fyStartFor($to)->toDateString());

        return [$from, $to];
    }

    public function dashboard(Request $request)
    {
        $this->ensureCan($request, 'reports.view');

        return $this->reports->dashboard(now()->toDateString());
    }

    public function ledger(Request $request, Ledger $ledger)
    {
        [$from, $to] = $this->period($request);

        $out = $this->reports->ledgerStatement($ledger, $from, $to);
        if ($ledger->type === 'party') {
            $out['share_path'] = PublicInvoiceController::ledgerPath($ledger);
        }

        return $out;
    }

    public function dayBook(Request $request)
    {
        [$from, $to] = $this->period($request);

        return $this->reports->dayBook($request->input('from', $to), $to, $request->type);
    }

    public function trialBalance(Request $request)
    {
        [, $to] = $this->period($request);

        return $this->reports->trialBalance($to);
    }

    public function profitAndLoss(Request $request)
    {
        [$from, $to] = $this->period($request);

        return [...$this->reports->profitAndLoss($from, $to), 'layout' => app(StatementLayout::class)->profitAndLoss($from, $to)];
    }

    public function balanceSheet(Request $request)
    {
        [, $to] = $this->period($request);

        return [...$this->reports->balanceSheet($to), 'layout' => app(StatementLayout::class)->balanceSheet($to)];
    }

    public function stockItem(Request $request, Item $item)
    {
        [$from, $to] = $this->period($request);

        return $this->reports->stockItem($item->load('unit'), $from, $to);
    }

    public function group(Request $request, AccountGroup $group)
    {
        [, $to] = $this->period($request);

        return $this->reports->groupSummary($group, $to);
    }

    public function stock(Request $request)
    {
        [, $to] = $this->period($request);

        return $this->reports->stockSummary($to);
    }

    public function gstSummary(Request $request)
    {
        [$from, $to] = $this->period($request);

        return $this->reports->gstSummary($from, $to);
    }

    public function hsn(Request $request)
    {
        [$from, $to] = $this->period($request);

        return $this->reports->hsnSummary($from, $to, $request->input('side', 'sales'));
    }

    public function register(Request $request, string $type)
    {
        abort_unless(in_array($type, ['sales', 'purchase', 'credit_note', 'debit_note', 'receipt', 'payment', 'contra', 'journal', 'stock_journal'], true), 404);
        [$from, $to] = $this->period($request);

        return $this->reports->register($type, $from, $to);
    }

    public function outstanding(Request $request, string $kind)
    {
        abort_unless(in_array($kind, ['receivable', 'payable'], true), 404);
        [, $to] = $this->period($request);

        return $this->reports->outstanding($kind, $to);
    }
}
