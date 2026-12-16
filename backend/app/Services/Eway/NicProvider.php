<?php

namespace App\Services\Eway;

use App\Models\EwayAccount;
use Illuminate\Support\Facades\Http;
use Throwable;

/**
 * NIC e-way bill API (direct, version 1.03 style): RSA-encrypted login with NIC's public key,
 * then AES-256 (session key from NIC) for every request. Needs NIC API access for your GSTIN
 * and a whitelisted server IP. The base URL and public key come from the NIC API portal.
 */
class NicProvider implements EwayProvider
{
    public static function label(): string
    {
        return 'NIC direct API';
    }

    public static function fields(): array
    {
        return [
            'username' => ['API username', false, 'From the e-way bill portal: Registration → For GSP / API'],
            'password' => ['API password', true, ''],
            'client_id' => ['Client ID', false, 'Given by NIC with API access'],
            'client_secret' => ['Client secret', true, ''],
            'base_url' => ['API base URL', false, 'Sandbox or production URL given by NIC'],
            'public_key' => ['NIC public key (PEM)', true, 'Paste the public key text from NIC'],
        ];
    }

    public function authenticate(EwayAccount $account): void
    {
        $extra = $account->extra ?? [];
        foreach (['username' => $account->username, 'password' => $account->password, 'client ID' => $account->client_id,
            'client secret' => $account->client_secret, 'API base URL' => $extra['base_url'] ?? null, 'NIC public key' => $extra['public_key'] ?? null] as $what => $v) {
            if (! $v) {
                throw new EwayException("Enter the {$what}.");
            }
        }
        $appKey = random_bytes(32);
        $res = $this->http($account)->post($this->url($account, '/ewayapi/v1.03/auth'), [
            'action' => 'ACCESSTOKEN',
            'username' => $account->username,
            'password' => $this->rsa($extra['public_key'], $account->password),
            'app_key' => $this->rsa($extra['public_key'], base64_encode($appKey)),
        ]);
        $body = $this->json($res);
        if ((string) ($body['status'] ?? '') !== '1') {
            throw new EwayException('Login failed: '.$this->error($body));
        }
        $sek = openssl_decrypt(base64_decode($body['sek']), 'aes-256-ecb', $appKey, OPENSSL_RAW_DATA);
        if ($sek === false) {
            throw new EwayException('Login answer could not be read. Check the public key.');
        }
        $account->forceFill(['session' => ['token' => $body['authtoken'], 'sek' => base64_encode($sek)], 'session_expires_at' => now()->addMinutes(350)])->save();
    }

    public function generate(EwayAccount $account, array $bill): array
    {
        $d = $this->call($account, 'POST', '/ewayapi/v1.03/ewayapi', ['action' => 'GENEWAYBILL', 'data' => $bill]);

        return ['ewb_no' => (string) $d['ewayBillNo'], 'ewb_date' => $d['ewayBillDate'] ?? '', 'valid_upto' => $d['validUpto'] ?? null, 'raw' => $d];
    }

    public function cancel(EwayAccount $account, string $ewbNo, int $reasonCode, string $remark): array
    {
        $d = $this->call($account, 'POST', '/ewayapi/v1.03/ewayapi', ['action' => 'CANEWB', 'data' => ['ewbNo' => (int) $ewbNo, 'cancelRsnCode' => $reasonCode, 'cancelRmrk' => $remark]]);

        return ['cancel_date' => $d['cancelDate'] ?? now()->format('d/m/Y h:i:s A')];
    }

    public function status(EwayAccount $account, string $ewbNo): array
    {
        $d = $this->call($account, 'GET', '/ewayapi/v1.03/ewayapi/GetEwayBill?ewbNo='.urlencode($ewbNo));

        return ['status' => $d['status'] ?? 'ACT', 'valid_upto' => $d['validUpto'] ?? null, 'distance' => (int) ($d['actualDist'] ?? 0) ?: null, 'raw' => $d];
    }

    public function findByDocument(EwayAccount $account, string $docType, string $docNo): ?array
    {
        try {
            $d = $this->call($account, 'GET', '/ewayapi/v1.03/ewayapi/GetEwayBillGeneratedByConsigner?docType='.urlencode($docType).'&docNo='.urlencode($docNo));
        } catch (EwayException) {
            return null; // not found
        }

        return isset($d['ewayBillNo']) ? ['ewb_no' => (string) $d['ewayBillNo'], 'ewb_date' => $d['ewayBillDate'] ?? '', 'valid_upto' => $d['validUpto'] ?? null] : null;
    }

    private function call(EwayAccount $account, string $method, string $path, ?array $payload = null): array
    {
        if (! $account->session || ! $account->session_expires_at || $account->session_expires_at->isPast()) {
            $this->authenticate($account);
        }
        $sek = base64_decode($account->session['sek']);
        $req = $this->http($account)->withHeaders(['authtoken' => $account->session['token']]);
        if ($payload !== null) {
            $payload['data'] = base64_encode(openssl_encrypt(base64_encode(json_encode($payload['data'])), 'aes-256-ecb', $sek, OPENSSL_RAW_DATA));
        }
        $res = $method === 'GET' ? $req->get($this->url($account, $path)) : $req->post($this->url($account, $path), $payload);
        $body = $this->json($res);
        if ((string) ($body['status'] ?? '') !== '1') {
            throw new EwayException($this->error($body), null, $res->serverError());
        }
        $plain = openssl_decrypt(base64_decode($body['data'] ?? ''), 'aes-256-ecb', $sek, OPENSSL_RAW_DATA);
        $data = json_decode(base64_decode((string) $plain) ?: (string) $plain, true);

        return is_array($data) ? $data : [];
    }

    private function http(EwayAccount $a)
    {
        return Http::timeout(30)->acceptJson()->withHeaders(['client-id' => $a->client_id, 'client-secret' => $a->client_secret, 'gstin' => $a->gstin]);
    }

    private function url(EwayAccount $a, string $path): string
    {
        return rtrim((string) ($a->extra['base_url'] ?? ''), '/').$path;
    }

    private function rsa(string $pem, string $text): string
    {
        $key = openssl_pkey_get_public(str_contains($pem, 'BEGIN') ? $pem : "-----BEGIN PUBLIC KEY-----\n".chunk_split(trim($pem), 64).'-----END PUBLIC KEY-----');
        if (! $key || ! openssl_public_encrypt($text, $out, $key, OPENSSL_PKCS1_PADDING)) {
            throw new EwayException('The NIC public key is not valid.');
        }

        return base64_encode($out);
    }

    private function json($res): array
    {
        try {
            return (array) $res->json();
        } catch (Throwable) {
            throw new EwayException('The e-way bill server did not answer properly (HTTP '.$res->status().'). Try again.', null, true);
        }
    }

    /** NIC sends error codes like {"errorCodes":"238,"}; show them with a plain meaning where known. */
    private function error(array $body): string
    {
        $raw = $body['error'] ?? $body['message'] ?? 'Unknown error';
        if (is_string($raw) && ($j = json_decode(base64_decode($raw) ?: $raw, true)) && isset($j['errorCodes'])) {
            $raw = $j['errorCodes'];
        }
        $codes = array_filter(array_map('trim', explode(',', (string) $raw)));
        $known = ['238' => 'Invalid username or password', '106' => 'Invalid token, log in again', '604' => 'E-way bill already generated for this document',
            '311' => 'Invalid PIN code', '4007' => 'Vehicle no. or transporter ID required', '312' => 'Cancel not allowed after 24 hours', '108' => 'Invalid login'];

        return $codes ? implode('; ', array_map(fn ($c) => isset($known[$c]) ? "{$known[$c]} (code {$c})" : "Error code {$c}", $codes)) : (string) $raw;
    }
}
