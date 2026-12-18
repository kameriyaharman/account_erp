<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Company;
use App\Models\VoucherSeries;
use App\Services\VoucherService;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/** Bill number series: prefix, starting number and extra series (e.g. "Retail", "Export"). */
class SeriesController extends Controller
{
    private const TYPES = ['sales', 'purchase', 'credit_note', 'debit_note', 'sales_debit_note', 'receipt', 'payment', 'contra', 'journal', 'quotation', 'proforma', 'sales_order', 'delivery_challan', 'purchase_order'];

    public function __construct(private VoucherService $vouchers) {}

    public function index(Request $request)
    {
        $date = $request->query('date', now()->toDateString());
        $fy = Company::fyStartFor($date)->toDateString();
        $out = [];
        foreach (self::TYPES as $type) {
            $names = VoucherSeries::where('voucher_type', $type)->distinct()->pluck('name')->push('Main')->unique()->sort()->values();
            foreach ($names as $name) {
                $row = $this->vouchers->series($type, $date, $name);
                $out[] = $this->present($row, $fy);
            }
        }

        return $out;
    }

    public function store(Request $request)
    {
        $this->ensureCan($request, 'company.edit');
        $data = $this->validated($request, true);
        $row = $this->vouchers->series($data['voucher_type'], $data['date'] ?? now()->toDateString(), 'Main');
        abort_if(VoucherSeries::where('voucher_type', $data['voucher_type'])->where('name', $data['name'])->exists(), 422, 'A series with this name already exists.');
        $new = VoucherSeries::create(['voucher_type' => $data['voucher_type'], 'name' => $data['name'], 'fy_start' => $row->fy_start,
            'prefix' => $data['prefix'], 'include_fy' => $data['include_fy'] ?? true, 'next_number' => $data['next_number'] ?? 1, 'pad' => $data['pad'] ?? 4, 'numbering' => $data['numbering'] ?? 'auto_manual']);

        return response()->json($this->present($new, $new->fy_start->toDateString()), 201);
    }

    public function update(Request $request)
    {
        $this->ensureCan($request, 'company.edit');
        $data = $this->validated($request, false);
        $row = $this->vouchers->series($data['voucher_type'], $data['date'] ?? now()->toDateString(), $data['name']);
        $row->fill(collect($data)->only(['prefix', 'include_fy', 'next_number', 'pad', 'numbering'])->all())->save();

        return $this->present($row, $row->fy_start->toDateString());
    }

    private function validated(Request $request, bool $new): array
    {
        $data = $request->validate([
            'voucher_type' => ['required', Rule::in(self::TYPES)],
            'name' => ['required', 'string', 'max:30', $new ? 'not_in:Main' : 'string'],
            'date' => 'nullable|date',
            'prefix' => 'nullable|string|max:16|regex:/^[A-Za-z0-9\/\-_.]*$/',
            'include_fy' => 'nullable|boolean',
            'next_number' => 'nullable|integer|min:1|max:99999999',
            'pad' => 'nullable|integer|min:1|max:8',
            'numbering' => ['nullable', Rule::in(VoucherSeries::NUMBERING)],
        ], ['prefix.regex' => 'Use only letters, numbers and / - _ . in the prefix.']);
        $data['prefix'] = trim((string) ($data['prefix'] ?? ''));
        if (empty($data['numbering'])) {
            unset($data['numbering']);
        }

        return $data;
    }

    private function present(VoucherSeries $row, string $fy): array
    {
        return ['voucher_type' => $row->voucher_type, 'name' => $row->name, 'prefix' => $row->prefix, 'include_fy' => (bool) $row->include_fy,
            'next_number' => (int) $row->next_number, 'pad' => (int) $row->pad, 'numbering' => $row->numbering ?? 'auto_manual', 'fy_start' => $fy, 'example' => $this->vouchers->format($row, (int) $row->next_number)];
    }
}
