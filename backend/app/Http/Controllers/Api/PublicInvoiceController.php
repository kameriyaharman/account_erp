<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Company;
use App\Models\Voucher;
use App\Support\CurrentCompany;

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

    public function show(int $id, string $sig, CurrentCompany $current)
    {
        $voucher = Voucher::withoutGlobalScopes()->find($id);
        abort_unless($voucher && hash_equals(self::signature($voucher->id, $voucher->company_id), $sig), 404, 'This link is not valid.');
        $current->set(Company::findOrFail($voucher->company_id));
        $voucher->load('items', 'entries.ledger:id,name', 'party');

        return [...$voucher->makeHidden(['created_by', 'company_id'])->toArray(), 'print' => app(VoucherController::class)->printData($voucher)];
    }
}
