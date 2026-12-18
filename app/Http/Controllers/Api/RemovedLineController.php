<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ReportRemovedLine;
use App\Models\Voucher;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Tally-style "Remove line" in a ledger or register: the lines are hidden from that view (for this user only)
 * and its totals are worked out without them. Vouchers, ledger balances, GST and stock never change.
 */
class RemovedLineController extends Controller
{
    private const KEY = ['required', 'string', 'max:60', 'regex:/^(ledger:\d+|register:[a-z_]+|gst:[a-z0-9]+:[a-z0-9_.:-]+)$/'];

    public function index(Request $request): JsonResponse
    {
        $data = $request->validate(['key' => self::KEY]);

        return response()->json(['voucher_ids' => $this->ids($request, $data['key'])]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate(['key' => self::KEY, 'voucher_ids' => ['required', 'array', 'max:2000'], 'voucher_ids.*' => ['integer']]);
        $own = Voucher::whereIn('id', $data['voucher_ids'])->pluck('id'); // only this company's vouchers
        foreach ($own as $id) {
            ReportRemovedLine::firstOrCreate(['user_id' => $request->user()->id, 'report_key' => $data['key'], 'voucher_id' => $id]);
        }

        return response()->json(['voucher_ids' => $this->ids($request, $data['key'])]);
    }

    /** Restore: the given lines, or every removed line of that view when none are given. */
    public function destroy(Request $request): JsonResponse
    {
        $data = $request->validate(['key' => self::KEY, 'voucher_ids' => ['nullable', 'array'], 'voucher_ids.*' => ['integer']]);
        ReportRemovedLine::where('user_id', $request->user()->id)->where('report_key', $data['key'])
            ->when(! empty($data['voucher_ids']), fn ($q) => $q->whereIn('voucher_id', $data['voucher_ids']))
            ->delete();

        return response()->json(['voucher_ids' => $this->ids($request, $data['key'])]);
    }

    private function ids(Request $request, string $key): array
    {
        return ReportRemovedLine::where('user_id', $request->user()->id)->where('report_key', $key)->orderBy('id')->pluck('voucher_id')->all();
    }
}
