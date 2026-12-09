<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AccountGroup;
use App\Models\AuditLog;
use App\Models\Ledger;
use App\Models\LedgerEntry;
use App\Support\CurrentCompany;
use App\Support\Gstin;
use App\Support\IndianStates;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class LedgerController extends Controller
{
    public function index(Request $request)
    {
        $this->ensureCan($request, 'masters.view');

        return Ledger::with('group:id,name')
            ->when($request->type, fn ($q, $t) => $q->whereIn('type', explode(',', $t)))
            ->when($request->search, fn ($q, $s) => $q->where(fn ($q) => $q->where('name', 'like', "%{$s}%")
                ->orWhere('gstin', 'like', "%{$s}%")->orWhere('phone', 'like', "%{$s}%")))
            ->orderBy('name')
            ->paginate((int) $request->input('per_page', 50));
    }

    public function show(Request $request, Ledger $ledger)
    {
        $this->ensureCan($request, 'masters.view');

        return $ledger->load('group');
    }

    public function store(Request $request)
    {
        $this->ensureCan($request, 'masters.create');
        $data = $this->validated($request);
        $data['group_id'] ??= $this->defaultGroup($data);
        $ledger = Ledger::create($data);
        AuditLog::record('created', $ledger, null, $ledger->toArray());

        return response()->json($ledger->load('group'), 201);
    }

    public function update(Request $request, Ledger $ledger)
    {
        $this->ensureCan($request, 'masters.edit');
        $data = $this->validated($request, $ledger);
        if ($ledger->system_code) {
            unset($data['type'], $data['group_id'], $data['tax_head'], $data['tax_side']);
        }
        $old = $ledger->toArray();
        $ledger->update($data);
        AuditLog::record('updated', $ledger, $old, $ledger->toArray());

        return $ledger->load('group');
    }

    public function destroy(Request $request, Ledger $ledger)
    {
        $this->ensureCan($request, 'masters.delete');
        abort_if($ledger->system_code !== null, 422, 'Built-in accounts cannot be deleted.');
        abort_if(LedgerEntry::where('ledger_id', $ledger->id)->exists(), 422, 'This account has entries. Mark it inactive instead.');
        AuditLog::record('deleted', $ledger, $ledger->toArray());
        $ledger->delete();

        return response()->noContent();
    }

    public function groups(Request $request)
    {
        $this->ensureCan($request, 'masters.view');

        return AccountGroup::orderBy('sort')->orderBy('name')->get();
    }

    public function storeGroup(Request $request)
    {
        $this->ensureCan($request, 'masters.create');
        $data = $request->validate([
            'name' => ['required', 'string', 'max:100', Rule::unique('account_groups')->where('company_id', app(CurrentCompany::class)->id())],
            'parent_id' => 'required|integer',
        ]);
        $parent = AccountGroup::findOrFail($data['parent_id']);

        return response()->json(AccountGroup::create([
            ...$data, 'nature' => $parent->nature, 'affects_gross_profit' => $parent->affects_gross_profit, 'sort' => 100,
        ]), 201);
    }

    private function validated(Request $request, ?Ledger $ledger = null): array
    {
        $companyId = app(CurrentCompany::class)->id();
        $data = $request->validate([
            'name' => ['required', 'string', 'max:150', Rule::unique('ledgers')->where('company_id', $companyId)->ignore($ledger?->id)],
            'group_id' => ['nullable', 'integer', Rule::exists('account_groups', 'id')->where('company_id', $companyId)],
            'type' => ['required', Rule::in(Ledger::TYPES)],
            'party_kind' => 'nullable|in:customer,supplier',
            'code' => 'nullable|string|max:30',
            'opening_balance' => 'nullable|numeric',
            'opening_side' => 'nullable|in:dr,cr',
            'gstin' => ['nullable', 'string', 'size:15', function ($attr, $value, $fail) {
                if ($value && ! Gstin::isValid($value)) {
                    $fail('This GSTIN does not look valid.');
                }
            }],
            'gst_type' => 'nullable|in:regular,composition,unregistered,consumer,sez,overseas',
            'state_code' => ['nullable', Rule::in(array_keys(IndianStates::STATES))],
            'pan' => 'nullable|string|max:10',
            'tan' => 'nullable|string|max:10',
            'tds_section' => 'nullable|string|max:10',
            'bank_name' => 'nullable|string|max:100',
            'bank_branch' => 'nullable|string|max:150',
            'address' => 'nullable|string|max:255',
            'city' => 'nullable|string|max:100',
            'pincode' => 'nullable|string|max:10',
            'ship_to' => 'nullable|array',
            'ship_to.name' => 'nullable|string|max:150',
            'ship_to.address' => 'nullable|string|max:500',
            'ship_to.city' => 'nullable|string|max:80',
            'ship_to.state_code' => 'nullable|string|max:2',
            'ship_to.pincode' => 'nullable|string|max:10',
            'ship_to.gstin' => 'nullable|string|max:15',
            'phone' => 'nullable|string|max:20',
            'email' => 'nullable|email',
            'credit_days' => 'nullable|integer|min:0|max:365',
            'credit_limit' => 'nullable|numeric|min:0',
            'is_msme' => 'nullable|boolean',
            'bank_account_no' => 'nullable|string|max:30',
            'bank_ifsc' => 'nullable|string|max:11',
            'is_active' => 'nullable|boolean',
        ]);

        if (! empty($data['gstin'])) {
            $data['gstin'] = strtoupper($data['gstin']);
            $data['state_code'] ??= Gstin::stateCode($data['gstin']);
            $data['pan'] ??= Gstin::pan($data['gstin']);
            $data['gst_type'] ??= 'regular';
        }
        // simple UI sends a positive amount + side; store signed (Dr +, Cr -)
        if (isset($data['opening_balance'], $data['opening_side'])) {
            $data['opening_balance'] = abs((float) $data['opening_balance']) * ($data['opening_side'] === 'cr' ? -1 : 1);
        }
        unset($data['opening_side']);

        return $data;
    }

    private function defaultGroup(array $data): int
    {
        $code = match ($data['type']) {
            'party' => ($data['party_kind'] ?? 'customer') === 'supplier' ? 'sundry_creditors' : 'sundry_debtors',
            'bank' => 'bank_accounts',
            'cash' => 'cash_in_hand',
            'tax' => 'duties_taxes',
            'sales' => 'sales_accounts',
            'purchase' => 'purchase_accounts',
            default => 'indirect_expenses',
        };

        return AccountGroup::where('system_code', $code)->value('id');
    }
}
