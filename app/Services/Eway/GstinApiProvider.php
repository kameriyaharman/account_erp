<?php

namespace App\Services\Eway;

use App\Models\ApiCall;
use App\Models\Company;
use App\Models\EwayAccount;
use App\Models\PlatformSetting;
use App\Services\EInvoiceJson;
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
    private const COST = ['generate' => 3, 'cancel' => 2, 'details' => 1, 'einvoice' => 3, 'einvoice_cancel' => 2, 'ewb_irn' => 3, 'einvoice_details' => 1];

    public static function label(): string
    {
        return 'ClearTally e-way bill API (gstinapi.in)';
    }

    public static function fields(): array
    {
        return [
            'username' => ['E-way bill API username', false, 'Create it on ewaybillgst.gov.in: Registration > For GSP > select "Chartered Information Systems Private Limited"'],
            'password' => ['E-way bill API password', true, 'Use only letters and numbers'],
            'einv_username' => ['E-invoice API username', false, 'Only for e-invoice: create it on einvoice1.gst.gov.in > API Registration > Through GSP > "Chartered Information Systems Private Limited"'],
            'einv_password' => ['E-invoice API password', true, 'The password you set there'],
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
    public function authenticate(EwayAccount $account, bool $einv = false): void
    {
        if ($einv) {
            if (! self::key()) {
                throw new EwayException('The e-invoice service is not switched on yet. Please contact ClearTally support.');
            }
            if (! $account->gstin) {
                throw new EwayException('Add your GSTIN in Settings > Company first.');
            }
            if (! self::einvoiceReady($account)) {
                throw new EwayException('Enter the e-invoice API username and password in Settings > E-way bill / e-invoice API.');
            }

            return;
        }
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
        $no = self::pick($d, ['ewaybill_no', 'ewayBillNo', 'EwbNo', 'ewb_no']);
        if ($no === null) {
            throw new EwayException('The e-way bill server answered without an e-way bill no. Press "Check e-way status" or try again in a minute: a retry does not make a second one.', null, true);
        }

        return ['ewb_no' => $no, 'ewb_date' => self::pick($d, ['ewaybill_date', 'ewayBillDate', 'EwbDt']) ?? now()->format('d/m/Y'),
            'valid_upto' => self::pick($d, ['valid_upto', 'validUpto', 'ewaybill_valid_upto', 'EwbValidTill', 'valid_till']), 'distance' => self::portalDistance($d), 'raw' => $d];
    }

    public function cancel(EwayAccount $account, string $ewbNo, int $reasonCode, string $remark): array
    {
        $d = $this->call($account, 'cancel', '/v1/ewaybill/cancel', ['ewaybill_no' => $ewbNo, 'cancel_reason_code' => (string) $reasonCode, 'cancel_remark' => $remark], $ewbNo);

        return ['cancel_date' => (string) ($d['cancel_date'] ?? now()->format('d/m/Y'))];
    }

    public function status(EwayAccount $account, string $ewbNo): array
    {
        $d = $this->call($account, 'details', '/v1/ewaybill/details', ['ewaybill_no' => $ewbNo], $ewbNo);

        return ['status' => self::pick($d, ['status', 'ewaybill_status']) ?? 'ACT', 'valid_upto' => self::pick($d, ['validUpto', 'valid_upto', 'ewaybill_valid_upto', 'EwbValidTill', 'valid_till']),
            'distance' => self::portalDistance($d), 'raw' => $d['details'] ?? $d];
    }

    /** First non-empty value for any of these keys, at any level of the answer (gstinapi nests some fields under data / details). */
    public static function pick(array $d, array $keys): ?string
    {
        $want = array_map('strtolower', $keys);
        $found = [];
        $walk = function (array $a) use (&$walk, &$found, $want) {
            foreach ($a as $k => $v) {
                if (is_array($v)) {
                    $walk($v);
                } elseif (is_scalar($v) && trim((string) $v) !== '' && ($i = array_search(strtolower((string) $k), $want, true)) !== false) {
                    $found[$i] ??= trim((string) $v);
                }
            }
        };
        $walk($d);
        ksort($found);

        return $found ? reset($found) : null;
    }

    /** Not needed: generate answers with the existing bill (already_existed) when the document was filed before. */
    public function findByDocument(EwayAccount $account, string $docType, string $docNo): ?array
    {
        return null;
    }

    /** E-invoice (IRN). With EwbDtls in the payload the same call also makes the e-way bill (billed once). */
    public function einvoice(EwayAccount $account, array $payload): array
    {
        return $this->readEinvoice($this->call($account, 'einvoice', '/v1/einvoice', ['payload' => $payload], $payload['DocDtls']['No'] ?? null, true));
    }

    /** IRN, ack and signed QR of an e-invoice already made (by IRN). */
    public function einvoiceDetails(EwayAccount $account, string $irn): array
    {
        return $this->readEinvoice($this->call($account, 'einvoice_details', '/v1/einvoice/details', ['irn' => $irn], $irn, true));
    }

    /** Same, found by the bill: type INV/CRN/DBN, number and date (dd/mm/yyyy). */
    public function einvoiceByDocument(EwayAccount $account, string $type, string $no, string $date): array
    {
        return $this->readEinvoice($this->call($account, 'einvoice_details', '/v1/einvoice/by-document', ['doc_type' => $type, 'doc_no' => $no, 'doc_date' => $date], $no, true));
    }

    private function readEinvoice(array $d): array
    {
        // field names differ between versions (irn / Irn, data.* / result.*): look at every level
        $flat = [];
        $jwts = [];
        $walk = function (array $a) use (&$walk, &$flat, &$jwts) {
            foreach ($a as $k => $v) {
                if (is_array($v)) {
                    $walk($v);
                } elseif (is_scalar($v) && $v !== '') {
                    $flat[strtolower((string) $k)] ??= (string) $v;
                    if (is_string($v) && preg_match('/^[\w-]{10,}\.[\w-]{20,}\.[\w-]+$/', $v)) {
                        $jwts[] = $v;
                    }
                }
            }
        };
        $walk($d);
        $get = function (array $keys) use ($flat) {
            foreach ($keys as $k) {
                if (isset($flat[strtolower($k)])) {
                    return $flat[strtolower($k)];
                }
            }

            return null;
        };
        // the signed QR is a signed token whose data has the IRN but not the item list (that one is the signed invoice)
        $qr = null;
        foreach ($jwts as $j) {
            $body = json_decode((string) base64_decode(strtr(explode('.', $j)[1], '-_', '+/')), true);
            $data = is_string($body['data'] ?? null) ? json_decode($body['data'], true) : ($body['data'] ?? $body);
            if (is_array($data) && isset($data['Irn']) && ! isset($data['ItemList'])) {
                $qr = $j;
                break;
            }
        }
        $fromQr = $qr ? (app(EInvoiceJson::class)->readResult($qr)['einvoice'] ?? []) : [];

        return [
            'irn' => $get(['irn']) ?? ($fromQr['irn'] ?? null), 'ack_no' => $get(['ack_no', 'AckNo', 'ackno']) ?? ($fromQr['ack_no'] ?? null),
            'ack_date' => $get(['ack_date', 'AckDt', 'ack_dt', 'ackdate']) ?? ($fromQr['ack_date'] ?? null), 'signed_qr' => $qr,
            'keys' => implode(',', array_slice(array_keys($flat), 0, 30)),
            'ewb_no' => $get(['ewaybill_no', 'EwbNo', 'ewb_no']), 'ewb_date' => $get(['ewaybill_date', 'EwbDt']), 'valid_upto' => $get(['ewaybill_valid_upto', 'valid_upto', 'EwbValidTill']),
            'ewb_error' => $get(['ewaybill_error']) ?? (is_array($d['ewaybill_error'] ?? null) ? self::text($d['ewaybill_error']) : null),
            'ewb_status' => $get(['ewaybill_status']), 'already' => in_array(strtolower((string) $get(['already_existed'])), ['1', 'true'], true),
            'distance' => self::portalDistance($d),
        ];
    }

    public function einvoiceCancel(EwayAccount $account, string $irn, int $reason, string $remark): void
    {
        $this->call($account, 'einvoice_cancel', '/v1/einvoice/cancel', ['irn' => $irn, 'cancel_reason' => (string) $reason, 'cancel_reason_code' => (string) $reason, 'cancel_remark' => $remark,
            'payload' => ['Irn' => $irn, 'CnlRsn' => (string) $reason, 'CnlRem' => $remark]], $irn, true);
    }

    /** E-way bill for a bill that already has an IRN: built from the registered e-invoice. */
    public function ewbFromIrn(EwayAccount $account, string $irn, array $t): array
    {
        $d = $this->call($account, 'ewb_irn', '/v1/ewaybill/from-irn', array_filter([
            'irn' => $irn, 'distance' => (int) ($t['distance_km'] ?? 0), 'trans_mode' => '1', 'vehicle_no' => $t['vehicle_no'] ?? null,
            'vehicle_type' => ($t['vehicle_no'] ?? null) ? 'R' : null, 'trans_id' => $t['transporter_id'] ?? null, 'trans_name' => $t['transporter'] ?? null,
            'trans_doc_no' => $t['lr_no'] ?? null,
        ], fn ($v) => $v !== null && $v !== ''), $irn, true);

        $x = is_array($d['data'] ?? null) ? [...$d['data'], ...$d] : $d;

        return ['ewb_no' => self::text($x['ewaybill_no'] ?? $x['EwbNo'] ?? ''), 'ewb_date' => self::text($x['ewaybill_date'] ?? $x['EwbDt'] ?? null) ?: now()->format('d/m/Y'),
            'valid_upto' => self::text($x['valid_upto'] ?? $x['EwbValidTill'] ?? null) ?: null, 'distance' => self::portalDistance($d)];
    }

    /** Any answer field as plain text: an object (e.g. {code, message}) becomes its message, else its JSON. */
    public static function text($x): string
    {
        if (is_array($x)) {
            $m = $x['message'] ?? $x['ErrorMessage'] ?? $x['error'] ?? $x['Desc'] ?? null;
            $c = $x['code'] ?? $x['ErrorCode'] ?? $x['InfCd'] ?? null;

            return is_scalar($m) ? trim($m.(is_scalar($c) && $c !== '' ? " (code {$c})" : '')) : (string) json_encode($x);
        }

        return is_scalar($x) ? trim((string) $x) : '';
    }

    /**
     * The PIN-to-PIN km the government portal worked out, when its answer tells it: e-invoice gives
     * "Pin-Pin calc distance: 1835KM" in InfoDtls, the e-way bill system an alert "distance between these two pincodes is 1835".
     */
    public static function portalDistance(array $d): ?int
    {
        $text = (string) json_encode($d, JSON_UNESCAPED_SLASHES);
        $patterns = [
            '/pin\s*-?\s*(?:to\s*-?\s*)?pin[^0-9"]{0,30}?(\d{1,4})\s*km/i',
            '/distance\s+between[^0-9"]{0,60}?\bis\b[^0-9"]{0,10}(\d{1,4})/i',
            '/calc(?:ulated)?\s+distance[^0-9"]{0,15}(\d{1,4})/i',
            '/"(?:actualDist|actual_distance|pin_distance|calculated_distance|portal_distance|transDistance|distance)"\s*:\s*"?(\d{1,4})/i',
        ];
        foreach ($patterns as $re) {
            if (preg_match($re, $text, $m) && (int) $m[1] > 0) {
                return (int) $m[1];
            }
        }

        return null;
    }

    public static function einvoiceReady(EwayAccount $account): bool
    {
        return ! empty($account->extra['einv_username']) && ! empty($account->extra['einv_password']);
    }

    private function call(EwayAccount $account, string $action, string $path, array $body, ?string $ref, bool $einv = false): array
    {
        $this->authenticate($account, $einv);
        $test = self::testMode();
        $login = $einv ? ['einv_username' => $account->extra['einv_username'], 'password' => $account->extra['einv_password']]
            : ['gstin_username' => $account->username, 'password' => $account->password];
        $payload = ['gstin' => strtoupper($account->gstin), ...$login, ...$body, ...($test ? ['test_mode' => true] : [])];
        $url = rtrim((string) config('services.gstinapi.url', 'https://gstinapi.in'), '/').$path;
        try {
            $res = Http::timeout(45)->acceptJson()->withHeaders(['x-api-key' => self::key()])->post($url, $payload);
        } catch (Throwable $e) {
            $this->log($account, $action, false, $test, 0, null, $ref, 'Could not reach gstinapi.in');
            throw $e instanceof ConnectionException ? $e : new EwayException('Could not reach the e-way bill server. Try again in a minute.', null, true);
        }
        $d = (array) ($res->json() ?? []);
        $ok = $res->successful() && ($d['success'] ?? false) === true;
        if (! $ok && $action === 'einvoice' && preg_match('/"irn"\s*:\s*"[0-9a-f]{64}"/i', (string) json_encode($d))) {
            // duplicate (code 2150): the portal sends back the IRN made earlier for this bill
            $ok = true;
            $d['already_existed'] = true;
        }
        if (! $ok) {
            $msg = $this->error($res->status(), $d);
            // details is charged when it reaches the government network, even with no data
            $charged = $action === 'details' && $res->status() === 400 && ! $test ? 1 : 0;
            $this->log($account, $action, false, $test, $charged, $d['credits_remaining'] ?? null, $ref, $msg);
            throw new EwayException($msg, null, $res->serverError());
        }
        $already = (bool) ($d['already_existed'] ?? $d['data']['already_existed'] ?? false);
        // the answer's fields can be text or objects (an error with code + message): never use them as text directly
        $irn = self::text($d['irn'] ?? $d['Irn'] ?? $d['data']['irn'] ?? $d['data']['Irn'] ?? null) ?: null;
        $ewb = self::text($d['ewaybill_no'] ?? $d['data']['ewaybill_no'] ?? null) ?: null;
        $ewbError = self::text($d['ewaybill_error'] ?? $d['data']['ewaybill_error'] ?? null);
        $note = match ($action) {
            'generate', 'ewb_irn' => ($already ? 'Already made: ' : 'Made ').$ewb,
            'einvoice' => ($already ? 'IRN already made' : 'IRN made').($ewb ? ", e-way bill {$ewb}" : '').($ewbError !== '' ? ', e-way bill refused: '.$ewbError : ''),
            'einvoice_cancel' => 'IRN cancelled',
            'einvoice_details' => 'IRN details fetched',
            default => ucfirst($action).' done',
        };
        $charged = $test || ($already && in_array($action, ['generate', 'einvoice', 'ewb_irn'], true)) ? 0 : self::COST[$action];
        $this->log($account, $action, true, $test, $charged, $d['credits_remaining'] ?? null, $action === 'einvoice' ? ($irn ? substr($irn, 0, 40) : $ref) : ($ewb ?? $ref), $note);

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
            '2150' => 'An e-invoice (IRN) was already made for this bill number.', '2172' => 'Cancel of an IRN is allowed only within 24 hours.',
            '2270' => 'This IRN is already cancelled.', '2283' => 'An IRN was already made for this bill number.',
            '1005' => 'The e-invoice API username or password is wrong. It must be created for "Chartered Information Systems Private Limited" on the e-invoice portal.',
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
