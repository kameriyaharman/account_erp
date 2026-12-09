<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Voucher;
use App\Services\VoucherService;
use App\Support\CurrentCompany;
use App\Support\IndianStates;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class VoucherController extends Controller
{
    public function __construct(private VoucherService $service) {}

    public function index(Request $request)
    {
        $this->ensureCan($request, 'vouchers.view');

        return Voucher::with('party:id,name')
            ->when($request->type, fn ($q, $t) => $q->whereIn('type', explode(',', $t)))
            ->when($request->status, fn ($q, $s) => $q->where('status', $s))
            ->when($request->from, fn ($q, $d) => $q->where('date', '>=', $d))
            ->when($request->to, fn ($q, $d) => $q->where('date', '<=', $d))
            ->when($request->party_ledger_id, fn ($q, $p) => $q->where('party_ledger_id', $p))
            ->when($request->search, fn ($q, $s) => $q->where(fn ($q) => $q->where('number', 'like', "%{$s}%")
                ->orWhere('party_name', 'like', "%{$s}%")->orWhere('reference_no', 'like', "%{$s}%")))
            ->orderByDesc('date')->orderByDesc('id')
            ->paginate((int) $request->input('per_page', 30));
    }

    public function show(Request $request, Voucher $voucher)
    {
        $this->ensureCan($request, 'vouchers.view');

        return $voucher->load('items', 'entries.ledger:id,name', 'party', 'creator:id,name');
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

    public function preview(Request $request)
    {
        $this->ensureCan($request, 'vouchers.view');

        return $this->service->preview($this->validated($request));
    }

    public function nextNumber(Request $request)
    {
        $this->ensureCan($request, 'vouchers.view');
        $data = $request->validate(['type' => ['required', Rule::in(Voucher::TYPES)], 'date' => 'required|date']);

        return ['number' => $this->service->peekNumber($data['type'], $data['date'])];
    }

    private function validated(Request $request): array
    {
        $companyId = app(CurrentCompany::class)->id();
        $ledgerExists = Rule::exists('ledgers', 'id')->where('company_id', $companyId);
        $invoice = in_array($request->input('type'), Voucher::INVOICE_TYPES, true);

        return $request->validate([
            'type' => ['required', Rule::in(Voucher::TYPES)],
            'date' => 'required|date',
            'number' => 'nullable|string|max:40',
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

            'items' => [$invoice ? 'required' : 'nullable', 'array', 'min:1'],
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

            'entries' => 'nullable|array|min:2',
            'entries.*.ledger_id' => ['required_with:entries', 'integer', $ledgerExists],
            'entries.*.debit' => 'nullable|numeric|min:0',
            'entries.*.credit' => 'nullable|numeric|min:0',
            'entries.*.narration' => 'nullable|string|max:255',
            'from_ledger_id' => ['nullable', 'integer', $ledgerExists],
            'to_ledger_id' => ['nullable', 'integer', $ledgerExists, 'different:from_ledger_id'],
            'amount' => 'nullable|numeric|gt:0',
        ]);
    }
}
