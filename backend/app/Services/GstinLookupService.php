<?php

namespace App\Services;

use App\Support\Gstin;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use GuzzleHttp\Cookie\CookieJar;
use Throwable;

/**
 * Looks up a GSTIN and returns business details to pre-fill forms.
 *
 * Always returns the offline part (valid, state, PAN). Name and address come from:
 *  - the free public GST portal search (services.gst.gov.in): the user types the portal's captcha, or
 *  - a paid provider when configured (GSTIN_PROVIDER=cashfree), with no captcha.
 * Results are cached for 15 days, so each GSTIN needs the captcha only once.
 */
class GstinLookupService
{
    private const PORTAL = 'https://services.gst.gov.in';

    public function lookup(string $gstin, ?string $token = null, ?string $captcha = null): array
    {
        $base = Gstin::describe($gstin);
        $base += ['source' => 'offline', 'found' => null, 'legal_name' => null, 'trade_name' => null,
            'address' => null, 'city' => null, 'pincode' => null, 'status' => null, 'needs_captcha' => false, 'error' => null];

        if (! $base['valid']) {
            return $base;
        }
        $key = 'gstin:'.$base['gstin'];
        if ($cached = Cache::get($key)) {
            return array_merge($base, $cached);
        }

        if (config('services.gstin.provider') === 'cashfree' && config('services.gstin.cashfree.id')) {
            $online = $this->cashfree($base['gstin']);
        } elseif ($token && $captcha) {
            $online = $this->portal($base['gstin'], $token, $captcha);
            if (isset($online['error'])) {
                return array_merge($base, ['needs_captcha' => true, 'error' => $online['error']]);
            }
        } else {
            return array_merge($base, ['needs_captcha' => config('services.gstin.portal', true)]);
        }

        if ($online && $online['found'] !== null) {
            Cache::put($key, $online, now()->addDays(15));
        }

        return $online ? array_merge($base, $online) : $base;
    }

    /** Fetch a fresh captcha from the GST portal. Its session cookies are kept server-side under a token. */
    public function captcha(): array
    {
        $jar = new CookieJar;
        try {
            Http::timeout(15)->withOptions(['cookies' => $jar])->withHeaders($this->portalHeaders())->get(self::PORTAL.'/services/searchtp');
            $res = Http::timeout(15)->withOptions(['cookies' => $jar])->withHeaders($this->portalHeaders())
                ->get(self::PORTAL.'/services/captcha', ['rnd' => mt_rand() / mt_getrandmax()]);
        } catch (Throwable $e) {
            Log::warning('GST portal captcha failed', ['error' => $e->getMessage()]);
            throw ValidationException::withMessages(['gstin' => 'The GST portal is not reachable right now. Please type the details yourself.']);
        }
        if (! $res->successful() || ! str_starts_with((string) $res->header('Content-Type'), 'image')) {
            Log::warning('GST portal captcha failed', ['status' => $res->status()]);
            throw ValidationException::withMessages(['gstin' => 'The GST portal is not reachable right now. Please type the details yourself.']);
        }

        $token = Str::random(32);
        Cache::put('gstin-captcha:'.$token, $jar->toArray(), now()->addMinutes(5));

        return ['token' => $token, 'image' => 'data:'.$res->header('Content-Type').';base64,'.base64_encode($res->body())];
    }

    private function portal(string $gstin, string $token, string $captcha): ?array
    {
        $cookies = Cache::pull('gstin-captcha:'.$token);
        if (! $cookies) {
            return ['error' => 'The captcha expired. Please try the new one.'];
        }
        try {
            $res = Http::timeout(20)->withOptions(['cookies' => new CookieJar(false, $cookies)])->withHeaders($this->portalHeaders())
                ->post(self::PORTAL.'/services/api/search/taxpayerDetails', ['gstin' => $gstin, 'captcha' => $captcha]);
        } catch (Throwable $e) {
            Log::warning('GST portal lookup failed', ['error' => $e->getMessage()]);

            return ['error' => 'The GST portal is not reachable right now. Please type the details yourself.'];
        }
        $d = $res->json() ?? [];
        $code = $d['errorCode'] ?? $d['error']['error_cd'] ?? null;
        if ($code === 'SWEB_9000') {
            return ['error' => 'Wrong captcha. Please type the new one.'];
        }
        if ($code === 'SWEB_9035' || $code === 'FO8000') {
            return ['source' => 'gst_portal', 'found' => false];
        }
        if (! $res->successful() || empty($d['lgnm'])) {
            Log::warning('GST portal lookup failed', ['status' => $res->status(), 'body' => mb_substr($res->body(), 0, 300)]);

            return ['error' => 'Could not read details from the GST portal. Please try again.'];
        }

        return self::fromPortal($d);
    }

    /** Map the GST portal's taxpayerDetails response to our fields. */
    public static function fromPortal(array $d): array
    {
        $a = $d['pradr']['addr'] ?? [];
        $street = collect([$a['flno'] ?? null, $a['bno'] ?? null, $a['bnm'] ?? null, $a['st'] ?? null, $a['loc'] ?? null])
            ->map(fn ($p) => trim((string) $p))->filter()->unique()->implode(', ');

        return [
            'source' => 'gst_portal',
            'found' => true,
            'legal_name' => self::title($d['lgnm'] ?? null),
            'trade_name' => self::title($d['tradeNam'] ?? null),
            'address' => $street ?: ($d['pradr']['adr'] ?? null),
            'city' => self::title(($a['city'] ?? null) ?: ($a['dst'] ?? null)),
            'pincode' => isset($a['pncd']) ? (string) $a['pncd'] : null,
            'status' => $d['sts'] ?? null,
            'business_type' => $d['ctb'] ?? null,
            'registered_on' => $d['rgdt'] ?? null,
            'gst_type' => str_contains(strtolower($d['dty'] ?? ''), 'composition') ? 'composition' : 'regular',
        ];
    }

    private function portalHeaders(): array
    {
        return ['User-Agent' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
            'Accept' => 'application/json, text/plain, */*', 'Referer' => self::PORTAL.'/services/searchtp', 'Origin' => self::PORTAL];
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
