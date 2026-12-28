<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Item;
use App\Models\Unit;
use App\Models\VoucherItem;
use App\Support\CurrentCompany;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class ItemController extends Controller
{
    public function index(Request $request)
    {
        $this->ensureCan($request, 'masters.view');

        return Item::with('unit:id,name')
            ->when($request->search, fn ($q, $s) => $q->where(fn ($q) => $q->where('name', 'like', "%{$s}%")
                ->orWhere('sku', 'like', "%{$s}%")->orWhere('barcode', $s)->orWhere('hsn_sac', 'like', "{$s}%")))
            ->when($request->type, fn ($q, $t) => $q->where('type', $t))
            ->orderBy('name')
            ->paginate((int) $request->input('per_page', 50));
    }

    public function show(Request $request, Item $item)
    {
        $this->ensureCan($request, 'masters.view');

        return $item->load('unit');
    }

    public function store(Request $request)
    {
        $this->ensureCan($request, 'masters.create');
        $item = Item::create($this->validated($request));
        AuditLog::record('created', $item, null, $item->toArray());

        return response()->json($item->load('unit'), 201);
    }

    public function update(Request $request, Item $item)
    {
        $this->ensureCan($request, 'masters.edit');
        $old = $item->toArray();
        $item->update($this->validated($request, $item));
        AuditLog::record('updated', $item, $old, $item->toArray());

        return $item->load('unit');
    }

    public function destroy(Request $request, Item $item)
    {
        $this->ensureCan($request, 'masters.delete');
        abort_if(VoucherItem::where('item_id', $item->id)->exists(), 422, 'This item is used in invoices. Mark it inactive instead.');
        AuditLog::record('deleted', $item, $item->toArray());
        $item->delete();

        return response()->noContent();
    }

    public function units(Request $request)
    {
        $this->ensureCan($request, 'masters.view');

        return Unit::orderBy('name')->get();
    }

    public function storeUnit(Request $request)
    {
        $this->ensureCan($request, 'masters.create');
        $data = $request->validate([
            'name' => ['required', 'string', 'max:20', Rule::unique('units')->where('company_id', app(CurrentCompany::class)->id())],
            'uqc' => 'nullable|string|max:10',
            'decimals' => 'nullable|integer|min:0|max:3',
        ]);

        return response()->json(Unit::create($data), 201);
    }

    private function validated(Request $request, ?Item $item = null): array
    {
        $companyId = app(CurrentCompany::class)->id();

        $data = $request->validate([
            'name' => ['required', 'string', 'max:150', Rule::unique('items')->where('company_id', $companyId)->ignore($item?->id)],
            'sku' => 'nullable|string|max:50',
            'type' => 'required|in:goods,service',
            'hsn_sac' => 'nullable|string|max:10',
            'unit_id' => ['nullable', 'integer', Rule::exists('units', 'id')->where('company_id', $companyId)],
            'item_group_id' => ['nullable', 'integer', Rule::exists('item_groups', 'id')->where('company_id', $companyId)],
            'gst_rate' => ['required', 'numeric', Rule::in([0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40])],
            'cess_rate' => 'nullable|numeric|min:0|max:300',
            'tax_category' => 'nullable|in:taxable,exempt,nil,non_gst',
            'sale_price' => 'nullable|numeric|min:0',
            'purchase_price' => 'nullable|numeric|min:0',
            'price_includes_tax' => 'nullable|boolean',
            'alt_unit' => 'nullable|string|max:20',
            'alt_factor' => 'nullable|required_with:alt_unit|numeric|gt:0',
            'opening_qty' => 'nullable|numeric',
            'opening_value' => 'nullable|numeric|min:0',
            'reorder_level' => 'nullable|numeric|min:0',
            'barcode' => 'nullable|string|max:50',
            'track_stock' => 'nullable|boolean',
            'batch_fields' => 'nullable|array',
            'batch_fields.*' => 'in:batch,lot,mfg,expiry',
            'custom_fields' => 'nullable|array|max:8',
            'custom_fields.*' => 'nullable|string|max:30',
            'item_kind' => 'nullable|in:raw,finished',
            'makes_item_id' => ['nullable', 'integer', Rule::exists('items', 'id')->where('company_id', app(CurrentCompany::class)->id())],
            'makes_qty' => 'nullable|required_with:makes_item_id|numeric|gt:0',
            'is_active' => 'nullable|boolean',
        ]);
        if (array_key_exists('custom_fields', $data)) {
            // the business's own fields (e.g. Chassis no.): trimmed, no blanks, no repeats
            $names = [];
            foreach ($data['custom_fields'] ?? [] as $n) {
                $n = trim(preg_replace('/\s+/', ' ', (string) $n));
                if ($n !== '' && ! in_array(mb_strtolower($n), array_map('mb_strtolower', $names), true)) {
                    $names[] = $n;
                }
            }
            $data['custom_fields'] = $names ?: null;
        }

        return $data;
    }
}
