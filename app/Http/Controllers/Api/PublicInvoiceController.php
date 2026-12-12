<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Company;
use App\Models\Ledger;
use App\Models\Voucher;
use App\Services\ReportService;
use App\Support\CurrentCompany;
use Illuminate\Http\Request;

/**
 * Read-only invoice page for the customer (link shared on WhatsApp or email).
 * The link carries a signature, so nobody can guess other invoices.
 */
class PublicInvoiceController extends Controller
{
    public static function signature(int $voucherId, int $companyId): string
    {
        return substr(hash_hmac('sha256', "invoice:{$voucherId}:{$companyId}", (string) config('app.key')), 0, 24);
    }

    /** Front-end path of the shared invoice page. */
    public static function path(Voucher $voucher): string
    {
        return "/share/{$voucher->id}/".self::signature($voucher->id, $voucher->company_id);
    }

    public static function ledgerPath(Ledger $ledger): string
    {
        return "/share/ledger/{$ledger->id}/".substr(hash_hmac('sha256', "ledger:{$ledger->id}:{$ledger->company_id}", (string) config('app.key')), 0, 24);
    }

    /** The customer's own account statement with links to each bill, for this financial year (or ?from&to). */
    public function ledger(Request $request, int $id, string $sig, CurrentCompany $current, ReportService $reports)
    {
        $ledger = Ledger::withoutGlobalScopes()->find($id);
        abort_unless($ledger && $ledger->type === 'party' && hash_equals(self::ledgerPath($ledger), "/share/ledger/{$id}/{$sig}"), 404, 'This link is not valid.');
        $company = Company::findOrFail($ledger->company_id);
        $current->set($company);
        $to = $request->date('to')?->toDateString() ?? now()->toDateString();
        $from = $request->date('from')?->toDateString() ?? Company::fyStartFor($to)->toDateString();
        $st = $reports->ledgerStatement($ledger, $from, $to);
        $vouchers = Voucher::whereIn('id', collect($st['rows'])->pluck('voucher_id'))->get(['id', 'company_id', 'type'])->keyBy('id');
        $st['rows'] = collect($st['rows'])->map(fn ($r) => [...$r, 'share_path' => isset($vouchers[$r['voucher_id']]) ? self::path($vouchers[$r['voucher_id']]) : null])->all();

        return [...$st, 'company' => $company->only(['name', 'gstin', 'address', 'city', 'phone', 'email']), 'logo' => $company->settings['logo'] ?? null];
    }

    public function show(int $id, string $sig, CurrentCompany $current)
    {
        $voucher = Voucher::withoutGlobalScopes()->find($id);
        abort_unless($voucher && hash_equals(self::signature($voucher->id, $voucher->company_id), $sig), 404, 'This link is not valid.');
        $current->set(Company::findOrFail($voucher->company_id));
        $voucher->load('items', 'entries.ledger:id,name', 'party');

        return [...$voucher->makeHidden(['created_by', 'company_id'])->toArray(), 'print' => app(VoucherController::class)->printData($voucher)];
    }
}
