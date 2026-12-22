<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Ledger;
use App\Models\Voucher;
use App\Services\EInvoiceJson;
use App\Services\VoucherService;
use App\Support\AmountInWords;
use App\Support\CurrentCompany;
use App\Support\IndianStates;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class VoucherController extends Controller
{
    public function __construct(private VoucherService $service) {}

    /** The list filters shared by the list, its month-wise view and bulk print. */
    private function filtered(Request $request)
    {
        return Voucher::query()
            ->when($request->type, fn ($q, $t) => $q->whereIn('type', explode(',', $t)), fn ($q) => $q->whereNotIn('type', Voucher::DOC_TYPES))
            ->when($request->status, fn ($q, $s) => $q->where('status', $s))
            ->when($request->from, fn ($q, $d) => $q->where('date', '>=', $d))
            ->when($request->to, fn ($q, $d) => $q->where('date', '<=', $d))
            ->when($request->party_ledger_id, fn ($q, $p) => $q->where('party_ledger_id', $p))
            ->when($request->search, fn ($q, $s) => $q->where(fn ($q) => $q->where('number', 'like', "%{$s}%")
                ->orWhere('party_name', 'like', "%{$s}%")->orWhere('reference_no', 'like', "%{$s}%")->orWhere('narration', 'like', "%{$s}%")
                ->orWhereHas('entries.ledger', fn ($l) => $l->where('name', 'like', "%{$s}%"))
                // a chassis no., battery no. or batch typed on a bill line finds that bill
                ->orWhereHas('items', fn ($i) => $i->where('custom_values', 'like', "%{$s}%")->orWhere('batch_no', $s))));
    }

    public function index(Request $request)
    {
        $this->ensureCan($request, 'vouchers.view');

        $page = $this->filtered($request)->with('party:id,name', 'entries.ledger:id,name')
            ->orderByDesc('date')->orderByDesc('id')
            ->paginate((int) $request->input('per_page', 30));
        Voucher::labelled($page->getCollection());
        // count and total of everything that matches (all pages), cancelled left out
        $sum = $this->filtered($request)->where('status', '<>', 'cancelled')->selectRaw('COUNT(*) as n, COALESCE(SUM(total), 0) as total')->first();

        return [...$page->toArray(), 'sum' => ['count' => (int) $sum->n, 'total' => round((float) $sum->total, 2)]];
    }

    /** Month-wise totals for the list (Tally's monthly summary): count, taxable, tax and total per month. */
    public function monthWise(Request $request)
    {
        $this->ensureCan($request, 'vouchers.view');
        $rows = $this->filtered($request)->where('status', '<>', 'cancelled')
            ->get(['date', 'taxable_amount', 'cgst', 'sgst', 'igst', 'cess', 'total', 'reverse_charge', 'type']);

        return $rows->groupBy(fn ($v) => $v->date->format('Y-m'))->map(fn ($g, $m) => [
            'month' => $m, 'count' => $g->count(),
            'taxable' => round($g->sum(fn ($v) => (float) $v->taxable_amount), 2),
            'tax' => round($g->sum(fn ($v) => (float) $v->cgst + (float) $v->sgst + (float) $v->igst + (float) $v->cess), 2),
            'total' => round($g->sum(fn ($v) => (float) $v->total), 2),
        ])->sortKeys()->values();
    }

    /** Many bills at once with their print details, for bulk printing (by month or date range). */
    public function bulk(Request $request)
    {
        $this->ensureCan($request, 'vouchers.view');
        $request->validate(['type' => 'required|string', 'from' => 'required|date', 'to' => 'required|date|after_or_equal:from']);
        $limit = 300;
        $list = $this->filtered($request)->when(! $request->boolean('with_cancelled'), fn ($q) => $q->where('status', '<>', 'cancelled'))
            ->with('items', 'entries.ledger:id,name', 'party', 'creator:id,name')
            ->orderBy('date')->orderBy('id')->limit($limit + 1)->get();
        abort_if($list->count() > $limit, 422, "More than {$limit} bills in this period. Pick a shorter period (e.g. one month) and print again.");

        return $list->map(fn (Voucher $v) => [...$v->toArray(), 'print' => $this->printData($v)])->values();
    }

    public function show(Request $request, Voucher $voucher)
    {
        $this->ensureCan($request, 'vouchers.view');

        $voucher->load('items', 'entries.ledger:id,name', 'party', 'creator:id,name');

        return [...$voucher->toArray(), 'print' => $this->printData($voucher)];
    }

    /** Extra details for the printed invoice: amount in words, bank details, terms, HSN-wise tax summary. */
    public function printData(Voucher $voucher): array
    {
        $company = app(CurrentCompany::class)->require();
        $settings = $company->settings ?? [];
        $bankId = $voucher->meta['bank_ledger_id'] ?? $settings['invoice_bank_ledger_id'] ?? null;
        $bank = ($bankId ? Ledger::where('type', 'bank')->find($bankId) : null)
            ?? Ledger::where('type', 'bank')->whereNotNull('bank_account_no')->first();

        $hsn = $voucher->items->reject(fn ($i) => $i->line_kind === 'charge' && $i->tax_category === 'non_gst')->groupBy(fn ($i) => ($i->hsn_sac ?: '-').'|'.(float) $i->gst_rate)->map(fn ($rows) => [
            'hsn_sac' => $rows->first()->hsn_sac,
            'gst_rate' => (float) $rows->first()->gst_rate,
            'taxable' => round($rows->sum('taxable_value'), 2),
            'cgst' => round($rows->sum('cgst'), 2),
            'sgst' => round($rows->sum('sgst'), 2),
            'igst' => round($rows->sum('igst'), 2),
        ])->values();

        $fx = $voucher->meta['currency'] ?? null;

        return [
            'amount_in_words' => $fx ? AmountInWords::currency((float) $fx['fc_total'], $fx['code']) : AmountInWords::rupees((float) $voucher->total),
            'amount_in_words_inr' => $fx ? AmountInWords::rupees((float) $voucher->total) : null,
            'place_of_supply' => $voucher->place_of_supply ? $voucher->place_of_supply.'-'.IndianStates::name($voucher->place_of_supply) : null,
            'bank' => $bank ? ['name' => $bank->bank_name ?: $bank->name, 'branch' => $bank->bank_branch, 'account_no' => $bank->bank_account_no, 'ifsc' => $bank->bank_ifsc] : null,
            // a bill can carry its own terms (meta.terms) or print none (meta.terms_hide)
            'terms' => ! empty($voucher->meta['terms_hide']) ? null : (trim((string) ($voucher->meta['terms'] ?? '')) !== '' ? (string) $voucher->meta['terms']
                : ($settings['invoice_terms'] ?? "Goods once sold will not be taken back.\nInterest @18% p.a. will be charged if payment is delayed beyond the due date.\nSubject to local jurisdiction.")),
            'note' => $settings['invoice_note'] ?? 'Thank you for your business!',
            'upi' => $settings['upi_id'] ?? null,
            'hsn_summary' => $hsn,
            'title' => $this->title($voucher, $company),
            'udyam' => ($settings['udyam_no'] ?? null) ? ['no' => $settings['udyam_no'], 'type' => $settings['udyam_type'] ?? null, 'activity' => $settings['udyam_activity'] ?? null] : null,
            'ship_state' => IndianStates::STATES[$voucher->meta['ship_to']['state_code'] ?? ''] ?? null,
            'ship_same' => ! empty($settings['ship_same_print']),
            'balance' => $this->partyBalance($voucher),
            'logo' => $settings['logo'] ?? null,
            'theme' => $settings['invoice_theme'] ?? 'navy',
            'layout' => $settings['invoice_layout'] ?? 'modern',
            'signature' => $settings['signature'] ?? null,
            'converts_to' => Voucher::CONVERTS_TO[$voucher->type] ?? [],
            'share_path' => $voucher->isInvoice() || $voucher->isDocument() || in_array($voucher->type, ['receipt', 'payment'], true) ? PublicInvoiceController::path($voucher) : null,
            'company' => $company->only(['name', 'legal_name', 'gstin', 'gst_type', 'pan', 'state_code', 'address', 'city', 'pincode', 'phone', 'email']) + ['state_name' => IndianStates::name($company->state_code)],
        ];
    }

    /** Previous balance, this bill and total due, for "show outstanding" on the bill. */
    private function partyBalance(Voucher $voucher): ?array
    {
        if (empty($voucher->meta['show_balance']) || ! $voucher->party_ledger_id || ! $voucher->party || $voucher->party->type !== 'party') {
            return null;
        }
        $sum = fn ($q) => (float) $q->selectRaw('COALESCE(SUM(debit),0) - COALESCE(SUM(credit),0) as b')->value('b');
        $base = fn () => DB::table('ledger_entries')->where('ledger_id', $voucher->party_ledger_id);
        $thisBill = $sum($base()->where('voucher_id', $voucher->id));
        $total = (float) $voucher->party->opening_balance + $sum($base()->where('date', '<=', $voucher->date->toDateString()));

        return ['previous' => round($total - $thisBill, 2), 'this_bill' => round($thisBill, 2), 'total' => round($total, 2)];
    }

    private function title(Voucher $voucher, $company): string
    {
        $noGst = ! $company->gstin || in_array($company->gst_type, ['composition', 'unregistered'], true);

        return match ($voucher->type) {
            'sales' => $noGst ? 'Bill of Supply' : 'Tax Invoice',
            'purchase' => 'Purchase Bill',
            'credit_note' => 'Credit Note',
            'debit_note', 'sales_debit_note' => 'Debit Note',
            default => ucfirst($voucher->type),
        };
    }

    public function store(Request $request)
    {
        $data = $this->validated($request);
        $this->ensureCan($request, 'vouchers.create', 'vouchers.create:'.$data['type']);

        return response()->json($this->service->create($data), 201);
    }

    public function update(Request $request, Voucher $voucher)
    {
        $this->ensureCan($request, 'vouchers.edit');
        $request->merge(['type' => $voucher->type]);

        return $this->service->update($voucher, $this->validated($request));
    }

    public function cancel(Request $request, Voucher $voucher)
    {
        $this->ensureCan($request, 'vouchers.cancel');
        $reason = $request->validate(['reason' => 'nullable|string|max:255'])['reason'] ?? null;

        return $this->service->cancel($voucher, $reason);
    }

    /** JSON for the free portal route: e-invoice (NIC schema 1.1) or e-way bill bulk upload. */
    public function einvoiceJson(Request $request, Voucher $voucher, EInvoiceJson $builder)
    {
        $this->ensureCan($request, 'vouchers.view');
        $kind = $request->validate(['kind' => 'nullable|in:einvoice,eway'])['kind'] ?? 'einvoice';
        $company = app(CurrentCompany::class)->require();
        $out = $kind === 'eway' ? $builder->ewayBill($company, $voucher) : $builder->einvoice($company, $voucher);
        $safe = preg_replace('/[^A-Za-z0-9_-]+/', '-', $voucher->number);

        return [...$out, 'file_name' => ($kind === 'eway' ? 'ewaybill-' : 'einvoice-').$safe.'.json'];
    }

    /** Saves the IRN, ack, signed QR and e-way bill no. that the portal gave back. */
    public function einvoiceResult(Request $request, Voucher $voucher, EInvoiceJson $builder)
    {
        $this->ensureCan($request, 'vouchers.edit');
        $text = $request->validate(['text' => 'required|string|max:200000'])['text'];
        $got = $builder->readResult($text);
        if (! $got) {
            throw ValidationException::withMessages(['text' => 'Could not find an IRN or e-way bill no. in this. Paste the portal\'s JSON response or the signed QR code.']);
        }
        $meta = $voucher->meta ?? [];
        foreach ($got as $k => $v) {
            $meta[$k] = [...($meta[$k] ?? []), ...array_filter($v, fn ($x) => $x !== null && $x !== '')];
        }
        $voucher->update(['meta' => $meta]);

        return ['found' => array_keys($got), 'meta' => $meta];
    }

    public function destroy(Request $request, Voucher $voucher)
    {
        $this->ensureCan($request, 'vouchers.cancel');
        $this->service->delete($voucher);

        return response()->noContent();
    }

    public function preview(Request $request)
    {
        $this->ensureCan($request, 'vouchers.view');

        return $this->service->preview($this->validated($request));
    }

    public function nextNumber(Request $request)
    {
        $this->ensureCan($request, 'vouchers.view');
        $data = $request->validate(['type' => ['required', Rule::in(Voucher::TYPES)], 'date' => 'required|date', 'series' => 'nullable|string|max:30']);

        return ['number' => $this->service->peekNumber($data['type'], $data['date'], $data['series'] ?? null)];
    }

    private function validated(Request $request): array
    {
        // checked on their own: nested rules would cut the rest of meta out of the validated data
        $request->validate(['meta.order_no' => 'nullable|string|max:50', 'meta.order_date' => 'nullable|date']);
        $companyId = app(CurrentCompany::class)->id();
        $ledgerExists = Rule::exists('ledgers', 'id')->where('company_id', $companyId);
        $invoice = Voucher::hasLines((string) $request->input('type'));
        $onlyCharges = in_array($request->input('type'), ['purchase', 'debit_note', 'sales', 'credit_note', 'sales_debit_note'], true) && empty($request->input('items')) && collect((array) $request->input('charges'))->contains(fn ($c) => (float) ($c['amount'] ?? 0) != 0);

        return $request->validate([
            'type' => ['required', Rule::in(Voucher::TYPES)],
            'date' => 'required|date',
            'number' => 'nullable|string|max:40',
            'series' => 'nullable|string|max:30',
            'source_id' => ['nullable', 'integer', Rule::exists('vouchers', 'id')->where('company_id', $companyId)],
            'tds_amount' => 'nullable|numeric|min:0',
            'tds_section' => 'nullable|string|max:10',
            'charges' => 'nullable|array|max:10',
            'charges.*.name' => 'nullable|string|max:60',
            'charges.*.amount' => 'required_with:charges|numeric',
            'charges.*.gst_rate' => 'nullable|numeric|min:0|max:40',
            'charges.*.hsn_sac' => 'nullable|string|max:10',
            'charges.*.ledger_id' => ['nullable', 'integer', $ledgerExists],
            'party_ledger_id' => [$invoice ? 'required' : 'nullable', 'integer', $ledgerExists],
            'party_name' => 'nullable|string|max:150',
            'party_gstin' => 'nullable|string|max:15',
            'place_of_supply' => ['nullable', Rule::in(array_keys(IndianStates::STATES))],
            'reverse_charge' => 'nullable|boolean',
            'reference_no' => 'nullable|string|max:50',
            'reference_date' => 'nullable|date',
            'due_date' => 'nullable|date',
            'narration' => 'nullable|string|max:500',
            'round_off' => 'nullable|boolean',
            'meta' => 'nullable|array',

            // an expense bill can have only charges (freight, other charges) and no item line
            'items' => array_merge([$invoice && ! $onlyCharges ? 'required' : 'nullable', 'array'], $onlyCharges ? [] : ['min:1']),
            'items.*.item_id' => ['nullable', 'integer', Rule::exists('items', 'id')->where('company_id', $companyId)],
            'items.*.ledger_id' => ['nullable', 'integer', $ledgerExists],
            'items.*.description' => 'nullable|string|max:255',
            'items.*.hsn_sac' => 'nullable|string|max:10',
            'items.*.unit' => 'nullable|string|max:20',
            'items.*.qty' => 'required_with:items|numeric|gt:0',
            'items.*.rate' => 'required_with:items|numeric|min:0',
            'items.*.discount_percent' => 'nullable|numeric|min:0|max:100',
            'items.*.gst_rate' => 'nullable|numeric|min:0|max:40',
            'items.*.cess_rate' => 'nullable|numeric|min:0',
            'items.*.tax_category' => 'nullable|in:taxable,exempt,nil,non_gst',
            'items.*.price_includes_tax' => 'nullable|boolean',
            'items.*.unit_factor' => 'nullable|numeric|gt:0',
            'items.*.rcm' => 'nullable|boolean',
            'items.*.taxable_value' => 'nullable|numeric|min:0',
            'items.*.note' => 'nullable|string|max:1000',
            'items.*.batch_no' => 'nullable|string|max:40',
            'items.*.lot_no' => 'nullable|string|max:40',
            'items.*.mfg_date' => 'nullable|date',
            'items.*.exp_date' => 'nullable|date',
            'items.*.custom_values' => 'nullable|array',
            'items.*.custom_values.*' => 'nullable|string|max:100',

            'entries' => 'nullable|array|min:2',
            'entries.*.ledger_id' => ['required_with:entries', 'integer', $ledgerExists],
            'entries.*.debit' => 'nullable|numeric|min:0',
            'entries.*.credit' => 'nullable|numeric|min:0',
            'entries.*.narration' => 'nullable|string|max:255',
            'from_ledger_id' => ['nullable', 'integer', $ledgerExists],
            'to_ledger_id' => ['nullable', 'integer', $ledgerExists, 'different:from_ledger_id'],
            'amount' => 'nullable|numeric|gt:0',

            'stock_lines' => [$request->input('type') === 'stock_journal' ? 'required' : 'nullable', 'array', 'min:1', 'max:100'],
            'stock_lines.*.item_id' => ['required_with:stock_lines', 'integer', Rule::exists('items', 'id')->where('company_id', $companyId)],
            'stock_lines.*.direction' => 'required_with:stock_lines|in:in,out',
            'stock_lines.*.qty' => 'required_with:stock_lines|numeric|gt:0',
            'stock_lines.*.rate' => 'nullable|numeric|min:0',
            'stock_lines.*.batch_no' => 'nullable|string|max:40',
            'stock_lines.*.lot_no' => 'nullable|string|max:40',
            'stock_lines.*.mfg_date' => 'nullable|date',
            'stock_lines.*.exp_date' => 'nullable|date',
        ]);
    }
}
