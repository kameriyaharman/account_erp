<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AccountGroup;
use App\Models\AuditLog;
use App\Models\BankRule;
use App\Models\BankStatementLine;
use App\Models\Ledger;
use App\Models\LedgerEntry;
use App\Models\Voucher;
use App\Models\VoucherItem;
use App\Support\CurrentCompany;
use App\Support\Gstin;
use App\Support\IndianStates;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class LedgerController extends Controller
{
    public function index(Request $request)
    {
        $this->ensureCan($request, 'masters.view');

        $page = Ledger::with('group:id,name,parent_id')
            ->when(! $request->boolean('with_inactive'), fn ($q) => $q->where(fn ($q) => $q->where('is_active', true)->orWhereNull('is_active')))
            ->when($request->type, fn ($q, $t) => $q->whereIn('type', explode(',', $t)))
            ->when($request->search, fn ($q, $s) => $q->where(fn ($q) => $q->where('name', 'like', "%{$s}%")
                ->orWhere('gstin', 'like', "%{$s}%")->orWhere('phone', 'like', "%{$s}%")))
            ->when($request->group_id, fn ($q, $g) => $q->whereIn('group_id', app(\App\Services\ReportService::class)->groupIds((int) $g)))
            ->orderBy('name')
            ->paginate((int) $request->input('per_page', 50));
        // customer or supplier, also for parties in a sub-group (Dealers, Merta City...)
        $sides = AccountGroup::partySides();
        $page->getCollection()->each(fn (Ledger $l) => $l->setAttribute('side', $l->type === 'party' ? ($sides[$l->group_id] ?? null) : null));

        return $page;
    }

    public function show(Request $request, Ledger $ledger)
    {
        $this->ensureCan($request, 'masters.view');
        $ledger->load('group');
        if ($ledger->type === 'party') {
            $ledger->setAttribute('side', AccountGroup::partySides()[$ledger->group_id] ?? null);
        }

        return $ledger;
    }

    public function store(Request $request)
    {
        $this->ensureCan($request, 'masters.create');
        $data = $this->validated($request);
        $data['group_id'] = $this->partyGroup($data) ?? $data['group_id'] ?? $this->defaultGroup($data);
        $data['type'] = $this->bankIfOd($data['type'], $data['group_id']);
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
        } else {
            if ($data['type'] === 'party' && ! empty($data['party_kind'])) {
                $data['group_id'] = $this->partyGroup(['group_id' => ($data['group_id'] ?? null) ?: $ledger->group_id] + $data) ?? (($data['group_id'] ?? null) ?: $ledger->group_id);
            }
            $data['type'] = $this->bankIfOd($data['type'], $data['group_id'] ?? $ledger->group_id);
        }
        unset($data['party_kind']);
        $old = $ledger->toArray();
        $ledger->update($data);
        AuditLog::record('updated', $ledger, $old, $ledger->toArray());
        // party moved abroad: its old bills without GST were saved with the home state as place of supply.
        // Only bills with no tax are touched, so no ledger posting changes.
        if ($ledger->gst_type === 'overseas' && ($old['gst_type'] ?? null) !== 'overseas') {
            Voucher::where('party_ledger_id', $ledger->id)->where('place_of_supply', '!=', '96')
                ->where('cgst', 0)->where('sgst', 0)->where('igst', 0)
                ->update(['place_of_supply' => '96', 'is_inter_state' => true]);
        }

        return $ledger->load('group');
    }

    /**
     * Delete an account only when nothing uses it, so old books never break.
     * If it is used, say where, and offer to mark it inactive (hidden from lists, history kept).
     */
    public function destroy(Request $request, Ledger $ledger)
    {
        $this->ensureCan($request, 'masters.delete');
        abort_if($ledger->system_code !== null, 422, 'This is a built-in account, so it cannot be deleted. You can rename it.');
        $uses = array_filter([
            ($n = LedgerEntry::where('ledger_id', $ledger->id)->count()) ? "{$n} ledger entries" : null,
            ($n = Voucher::where('party_ledger_id', $ledger->id)->count()) ? "{$n} bills or documents" : null,
            ($n = VoucherItem::where('ledger_id', $ledger->id)->count()) ? "{$n} bill lines" : null,
            ($n = BankStatementLine::where('bank_ledger_id', $ledger->id)->count()) ? "{$n} bank statement lines" : null,
        ]);
        if ($uses) {
            return response()->json([
                'message' => 'This account is used in '.implode(', ', $uses).', so deleting it would break your old books. Mark it inactive instead: it will be hidden from lists but its history stays.',
                'can_deactivate' => true,
            ], 422);
        }
        DB::transaction(function () use ($ledger) {
            BankRule::where('ledger_id', $ledger->id)->delete();
            AuditLog::record('deleted', $ledger, $ledger->toArray());
            $ledger->delete();
        });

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
        ], ['name.unique' => 'A group with this name already exists.']);
        $data['name'] = trim($data['name']);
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
            'country' => 'nullable|string|max:60',
            'rcm' => 'nullable|boolean', 'rcm_rate' => 'nullable|numeric|in:0,0.25,1,1.5,3,5,6,7.5,12,18,28,40', 'rcm_igst' => 'nullable|boolean', 'rcm_sales' => 'nullable|boolean',
            'currency' => 'nullable|string|size:3',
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
            'asset_category' => 'nullable|string|max:60',
            'dep_method' => 'nullable|in:wdv,slm',
            'dep_rate' => 'nullable|numeric|min:0|max:100',
            'dep_from' => 'nullable|date',
            'residual_value' => 'nullable|numeric|min:0',
        ]);

        if (! empty($data['gstin'])) {
            $data['gstin'] = strtoupper($data['gstin']);
            $data['state_code'] ??= Gstin::stateCode($data['gstin']);
            $data['pan'] ??= Gstin::pan($data['gstin']);
            $data['gst_type'] ??= 'regular';
        }
        // a party outside India: export customer / import supplier, place of supply "96 Other Country"
        if (array_key_exists('country', $data)) {
            $data['country'] = trim((string) $data['country']) ?: null;
            if ($data['country'] && strcasecmp($data['country'], 'India') !== 0) {
                $data['gst_type'] = 'overseas';
                $data['state_code'] = '96';
                $data['gstin'] = null;
                $data['currency'] = isset($data['currency']) ? strtoupper($data['currency']) : null;
            } else {
                $data['country'] = null;
                $data['currency'] = null;
                if (($data['gst_type'] ?? null) === 'overseas') {
                    $data['gst_type'] = 'unregistered';
                }
                if (($data['state_code'] ?? null) === '96') {
                    $data['state_code'] = null;
                }
            }
        }
        // simple UI sends a positive amount + side; store signed (Dr +, Cr -)
        if (isset($data['opening_balance'], $data['opening_side'])) {
            $data['opening_balance'] = abs((float) $data['opening_balance']) * ($data['opening_side'] === 'cr' ? -1 : 1);
        }
        unset($data['opening_side']);

        return $data;
    }

    /** An account under Bank OD / OCC / CC (or Bank Accounts) is a bank account: it shows in contra, bank book and bank statement. */
    private function bankIfOd(string $type, ?int $groupId): string
    {
        return $type === 'general' && $groupId && AccountGroup::find($groupId)?->isBankGroup() ? 'bank' : $type;
    }

    /**
     * A customer / supplier goes under Sundry Debtors / Creditors or one of their sub-groups.
     * Returns the main group when the given group is not on the chosen side (or none was given), else null (keep it).
     */
    private function partyGroup(array $data): ?int
    {
        if (($data['type'] ?? null) !== 'party') {
            return null;
        }
        $want = ($data['party_kind'] ?? 'customer') === 'supplier' ? 'supplier' : 'customer';
        $gid = $data['group_id'] ?? null;
        if ($gid && (AccountGroup::partySides()[$gid] ?? null) === $want) {
            return null;
        }

        return $this->defaultGroup($data);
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
