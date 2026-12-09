<?php

namespace App\Services;

use App\Support\Gstin;
use App\Support\IndianStates;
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
 * The portal blocks browser-style headers from servers, so requests are sent plain.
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
        $key = 'gstin:v2:'.$base['gstin'];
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
            $res = Http::timeout(15)->withOptions(['cookies' => $jar])->get(self::PORTAL.'/services/captcha');
        } catch (Throwable $e) {
            Log::warning('GST portal captcha failed', ['error' => $e->getMessage()]);
            throw ValidationException::withMessages(['gstin' => 'The GST portal is not reachable right now. Please type the details yourself.']);
        }
        if (! $res->successful() || ! str_starts_with((string) $res->header('Content-Type'), 'image')) {
            Log::warning('GST portal captcha failed', ['status' => $res->status()]);
            throw ValidationException::withMessages(['gstin' => 'The GST portal is not reachable right now. Please type the details yourself.']);
        }

        $token = Str::random(32);
        Cache::put('gstin-captcha:'.$token, ['cookies' => $jar->toArray()], now()->addMinutes(5));

        return ['token' => $token, 'image' => 'data:'.$res->header('Content-Type').';base64,'.base64_encode($res->body())];
    }

    private function portal(string $gstin, string $token, string $captcha): ?array
    {
        $session = Cache::pull('gstin-captcha:'.$token);
        if (! $session) {
            return ['error' => 'The captcha expired. Please try the new one.'];
        }
        try {
            $res = Http::timeout(20)->withOptions(['cookies' => new CookieJar(false, $session['cookies'])])->acceptJson()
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
        $p = $d['pradr'] ?? [];
        $a = $p['addr'] ?? (isset($p['pncd']) ? $p : []);
        if ($a) {
            $street = collect([$a['flno'] ?? null, $a['bno'] ?? null, $a['bnm'] ?? null, $a['st'] ?? null, $a['loc'] ?? null, $a['locality'] ?? null])
                ->map(fn ($x) => trim((string) $x))->filter(fn ($x) => $x !== '' && $x !== 'NA')->unique()->implode(', ');
            $addr = ['address' => $street ?: null, 'city' => self::title(($a['city'] ?? null) ?: ($a['dst'] ?? null)), 'pincode' => isset($a['pncd']) ? (string) $a['pncd'] : null];
        } else {
            $addr = self::splitAddress((string) ($p['adr'] ?? ''));
        }

        return [
            'source' => 'gst_portal',
            'found' => true,
            'legal_name' => self::title($d['lgnm'] ?? null),
            'trade_name' => self::title($d['tradeNam'] ?? null),
            ...$addr,
            'status' => $d['sts'] ?? null,
            'business_type' => $d['ctb'] ?? null,
            'registered_on' => $d['rgdt'] ?? null,
            'gst_type' => str_contains(strtolower($d['dty'] ?? ''), 'composition') ? 'composition' : 'regular',
        ];
    }

    /**
     * The portal usually sends one line: "37, ITC LIMITED, J L NEHRU ROAD, KOLKATA, Kolkata, West Bengal, 700071".
     * Split it into street address, city and PIN (the state comes from the GSTIN itself).
     */
    public static function splitAddress(string $line): array
    {
        $parts = array_values(array_filter(array_map('trim', explode(',', $line)), fn ($x) => $x !== '' && strtoupper($x) !== 'NA'));
        $pin = null;
        if ($parts && preg_match('/^\d{6}$/', end($parts))) {
            $pin = array_pop($parts);
        }
        $states = array_map('strtolower', IndianStates::STATES);
        if ($parts && in_array(strtolower(end($parts)), $states, true)) {
            array_pop($parts);
        }
        $city = $parts ? array_pop($parts) : null;
        if ($city && $parts && strcasecmp(end($parts), $city) === 0) {
            array_pop($parts); // city and district are often the same
        }
        $street = implode(', ', $parts);
        if ($street === strtoupper($street)) {
            $street = ucwords(strtolower($street));
        }

        return ['address' => $street ?: null, 'city' => self::title($city), 'pincode' => $pin];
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
