<?php

namespace App\Services\Eway;

use App\Models\ApiCall;
use App\Models\Company;
use App\Models\EwayAccount;
use App\Models\PlatformSetting;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use Throwable;

/**
 * gstinapi.in (GSP: Chartered Information Systems). ClearTally holds one API key for the whole service
 * (set by the master admin); each business enters its own e-way bill API user, created on the
 * e-way bill portal for that GSP. Every call is written to api_calls so the master admin sees usage.
 */
class GstinApiProvider implements EwayProvider
{
    public const KEY = 'gstinapi_key';

    public const TEST = 'gstinapi_test_mode';

    /** Credits per call, as listed by gstinapi.in. */
    private const COST = ['generate' => 3, 'cancel' => 2, 'details' => 1];

    public static function label(): string
    {
        return 'ClearTally e-way bill API (gstinapi.in)';
    }

    public static function fields(): array
    {
        return [
            'username' => ['E-way bill API username', false, 'Create it on ewaybillgst.gov.in: Registration > For GSP > select "Chartered Information Systems Private Limited"'],
            'password' => ['E-way bill API password', true, 'Use only letters and numbers'],
        ];
    }

    public static function key(): ?string
    {
        return PlatformSetting::get(self::KEY) ?: config('services.gstinapi.key');
    }

    public static function testMode(): bool
    {
        return PlatformSetting::get(self::TEST) === '1';
    }

    /** No login step at this GSP: check what we can without spending credits. */
    public function authenticate(EwayAccount $account): void
    {
        if (! self::key()) {
            throw new EwayException('The e-way bill service is not switched on yet. Please contact ClearTally support.');
        }
        if (! $account->gstin) {
            throw new EwayException('Add your GSTIN in Settings > Company first.');
        }
        if (! $account->username || ! $account->password) {
            throw new EwayException('Enter the e-way bill API username and password.');
        }
        $account->forceFill(['session' => ['checked' => true], 'session_expires_at' => now()->addYears(5)])->save();
    }

    public function generate(EwayAccount $account, array $bill): array
    {
        $d = $this->call($account, 'generate', '/v1/ewaybill', ['payload' => $bill], $bill['docNo'] ?? null);

        return ['ewb_no' => (string) $d['ewaybill_no'], 'ewb_date' => (string) ($d['ewaybill_date'] ?? now()->format('d/m/Y')), 'valid_upto' => $d['valid_upto'] ?? null, 'raw' => $d];
    }

    public function cancel(EwayAccount $account, string $ewbNo, int $reasonCode, string $remark): array
    {
        $d = $this->call($account, 'cancel', '/v1/ewaybill/cancel', ['ewaybill_no' => $ewbNo, 'cancel_reason_code' => (string) $reasonCode, 'cancel_remark' => $remark], $ewbNo);

        return ['cancel_date' => (string) ($d['cancel_date'] ?? now()->format('d/m/Y'))];
    }

    public function status(EwayAccount $account, string $ewbNo): array
    {
        $d = $this->call($account, 'details', '/v1/ewaybill/details', ['ewaybill_no' => $ewbNo], $ewbNo);
        $x = $d['details'] ?? [];

        return ['status' => $x['status'] ?? 'ACT', 'valid_upto' => $x['validUpto'] ?? null, 'raw' => $x];
    }

    /** Not needed: generate answers with the existing bill (already_existed) when the document was filed before. */
    public function findByDocument(EwayAccount $account, string $docType, string $docNo): ?array
    {
        return null;
    }

    private function call(EwayAccount $account, string $action, string $path, array $body, ?string $ref): array
    {
        $this->authenticate($account);
        $test = self::testMode();
        $payload = ['gstin' => strtoupper($account->gstin), 'gstin_username' => $account->username, 'password' => $account->password, ...$body, ...($test ? ['test_mode' => true] : [])];
        $url = rtrim((string) config('services.gstinapi.url', 'https://gstinapi.in'), '/').$path;
        try {
            $res = Http::timeout(45)->acceptJson()->withHeaders(['x-api-key' => self::key()])->post($url, $payload);
        } catch (Throwable $e) {
            $this->log($account, $action, false, $test, 0, null, $ref, 'Could not reach gstinapi.in');
            throw $e instanceof ConnectionException ? $e : new EwayException('Could not reach the e-way bill server. Try again in a minute.', null, true);
        }
        $d = (array) ($res->json() ?? []);
        $ok = $res->successful() && ($d['success'] ?? false) === true;
        if (! $ok) {
            $msg = $this->error($res->status(), $d);
            // details is charged when it reaches the government network, even with no data
            $charged = $action === 'details' && $res->status() === 400 && ! $test ? 1 : 0;
            $this->log($account, $action, false, $test, $charged, $d['credits_remaining'] ?? null, $ref, $msg);
            throw new EwayException($msg, null, $res->serverError());
        }
        $note = $action === 'generate' ? (($d['already_existed'] ?? false) ? 'Already made: '.$d['ewaybill_no'] : 'Made '.$d['ewaybill_no']) : ucfirst($action).' done';
        $charged = $test || ($action === 'generate' && ($d['already_existed'] ?? false)) ? 0 : self::COST[$action];
        $this->log($account, $action, true, $test, $charged, $d['credits_remaining'] ?? null, $d['ewaybill_no'] ?? $ref, $note);

        return $d;
    }

    private function log(EwayAccount $account, string $action, bool $ok, bool $test, int $credits, $remaining, ?string $ref, string $message): void
    {
        ApiCall::create([
            'company_id' => $account->company_id, 'tenant_id' => Company::find($account->company_id)?->tenant_id,
            'user_id' => auth()->id(), 'voucher_id' => app()->bound('eway.voucher_id') ? app('eway.voucher_id') : null,
            'provider' => 'gstinapi', 'action' => $action, 'ok' => $ok, 'test' => $test, 'credits' => $credits,
            'credits_remaining' => is_numeric($remaining) ? (int) $remaining : null, 'ref' => $ref ? substr($ref, 0, 40) : null, 'message' => mb_substr($message, 0, 500),
        ]);
    }

    /** Plain words for the common failures; the government's code is kept in the text. */
    private function error(int $http, array $d): string
    {
        $raw = $d['error'] ?? $d['message'] ?? $d['detail'] ?? null;
        if (is_array($raw)) {
            $raw = $raw['message'] ?? json_encode($raw);
        }
        $code = (string) ($d['code'] ?? $d['error_code'] ?? $d['nic_code'] ?? '');
        $text = trim((string) $raw);
        $known = [
            '108' => 'The e-way bill API username or password is wrong. It must be created for "Chartered Information Systems Private Limited" on the e-way bill portal.',
            '604' => 'An e-way bill was already made for this bill.', '728' => 'Cancel is allowed only within 24 hours.',
            '658' => 'Too many requests. Wait 15 minutes and try again.', '301' => 'Invalid e-way bill number.', '325' => 'No e-way bill found with this number.',
        ];
        foreach ($known as $c => $m) {
            if ($code === $c || preg_match('/\b'.$c.'\b/', $text)) {
                return "{$m} (code {$c})";
            }
        }
        if (in_array($http, [401, 403], true) && str_contains(strtolower($text.json_encode($d)), 'paid_account_required')) {
            return 'The ClearTally e-way bill plan has no paid credits. Please contact ClearTally support.';
        }
        if ($http === 401) {
            return 'The e-way bill service key is not valid. Please contact ClearTally support.';
        }
        if ($http === 402 || str_contains(strtolower($text), 'credit')) {
            return 'E-way bill credits are used up. Please contact ClearTally support.';
        }

        return $text !== '' ? $text.($code ? " (code {$code})" : '') : "The e-way bill server refused the request (HTTP {$http}).";
    }
}
