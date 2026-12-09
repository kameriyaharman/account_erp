<?php

namespace App\Services;

use App\Support\Gstin;
use App\Support\IndianStates;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Looks up a GSTIN and returns business details to pre-fill forms.
 * Always returns the offline part (valid, state, PAN). Name and address come from a
 * GST verification provider when one is configured (GSTIN_PROVIDER=cashfree).
 */
class GstinLookupService
{
    public function lookup(string $gstin): array
    {
        $base = Gstin::describe($gstin);
        $base += ['source' => 'offline', 'found' => null, 'legal_name' => null, 'trade_name' => null,
            'address' => null, 'city' => null, 'pincode' => null, 'status' => null];

        if (! $base['valid'] || config('services.gstin.provider') !== 'cashfree' || ! config('services.gstin.cashfree.id')) {
            return $base;
        }

        $online = Cache::remember('gstin:'.$base['gstin'], now()->addDays(15), fn () => $this->cashfree($base['gstin']));

        return $online ? array_merge($base, $online) : $base;
    }

    private function cashfree(string $gstin): ?array
    {
        $cfg = config('services.gstin.cashfree');
        $url = ($cfg['env'] === 'production' ? 'https://api.cashfree.com' : 'https://sandbox.cashfree.com').'/verification/gstin';

        try {
            $res = Http::timeout(12)->withHeaders(['x-client-id' => $cfg['id'], 'x-client-secret' => $cfg['secret']])
                ->post($url, ['GSTIN' => $gstin]);
        } catch (Throwable $e) {
            Log::warning('GSTIN lookup failed', ['error' => $e->getMessage()]);

            return null;
        }
        if (! $res->successful()) {
            Log::warning('GSTIN lookup failed', ['status' => $res->status(), 'body' => $res->body()]);

            return null;
        }

        return self::fromCashfree($res->json());
    }

    /** Map Cashfree's verify-GSTIN response to our fields. */
    public static function fromCashfree(array $d): array
    {
        if (! ($d['valid'] ?? false)) {
            return ['source' => 'cashfree', 'found' => false];
        }
        $a = $d['principal_place_split_address'] ?? [];
        $street = collect([$a['flat_number'] ?? null, $a['building_number'] ?? null, $a['building_name'] ?? null, $a['street'] ?? null, $a['location'] ?? null])
            ->map(fn ($p) => trim((string) $p))->filter()->unique()->implode(', ');

        return [
            'source' => 'cashfree',
            'found' => true,
            'legal_name' => self::title($d['legal_name_of_business'] ?? null),
            'trade_name' => self::title($d['trade_name_of_business'] ?? null),
            'address' => $street ?: ($d['principal_place_address'] ?? null),
            'city' => self::title(($a['city'] ?? null) ?: ($a['district'] ?? null)),
            'pincode' => isset($a['pincode']) ? (string) $a['pincode'] : null,
            'status' => $d['gst_in_status'] ?? null,
            'business_type' => $d['constitution_of_business'] ?? null,
            'registered_on' => $d['date_of_registration'] ?? null,
            'gst_type' => str_contains(strtolower($d['taxpayer_type'] ?? ''), 'composition') ? 'composition' : 'regular',
        ];
    }

    /** "SHARMA TRADERS PVT LTD" -> "Sharma Traders Pvt Ltd" */
    private static function title(?string $s): ?string
    {
        return $s ? ucwords(strtolower(trim($s))) : null;
    }
}
