<?php

namespace App\Services\Eway;

use App\Models\EwayAccount;
use Illuminate\Support\Facades\Cache;

/**
 * Test mode: checks the bill like the portal does and answers like the API, but makes no real e-way bill.
 * Lets a business try the whole flow before buying a GSP plan.
 */
class TestProvider implements EwayProvider
{
    public static function label(): string
    {
        return 'Test mode (no real e-way bill)';
    }

    public static function fields(): array
    {
        return ['username' => ['API username', false, 'Any name for testing'], 'password' => ['API password', true, 'Any password for testing']];
    }

    public function authenticate(EwayAccount $account): void
    {
        if (! $account->username || ! $account->password) {
            throw new EwayException('Enter the API username and password.');
        }
        if ($account->password === 'wrong') {
            throw new EwayException('Invalid username or password (test).');
        }
        $account->forceFill(['session' => ['token' => bin2hex(random_bytes(8))], 'session_expires_at' => now()->addHours(6)])->save();
    }

    public function generate(EwayAccount $account, array $bill): array
    {
        $errors = [];
        if (! ($bill['vehicleNo'] ?? '') && ! ($bill['transporterId'] ?? '')) {
            $errors[] = 'Vehicle number or transporter ID is required (code 4007).';
        }
        if ((int) ($bill['toPincode'] ?? 0) < 100000) {
            $errors[] = "Buyer's PIN code is not valid (code 311).";
        }
        if (empty($bill['itemList'])) {
            $errors[] = 'The bill has no items (code 402).';
        }
        if ($errors) {
            throw new EwayException(implode(' ', $errors));
        }
        $key = $this->key($account, $bill['docType'] ?? 'INV', $bill['docNo'] ?? '');
        if (($done = $this->findByDocument($account, $bill['docType'] ?? 'INV', $bill['docNo'] ?? ''))) {
            throw new EwayException("An e-way bill already exists for this document: {$done['ewb_no']} (code 604).", '604');
        }
        $km = max(1, (int) ($bill['transDistance'] ?? 0) ?: 100);
        $res = ['ewb_no' => '9'.str_pad((string) random_int(0, 99999999999), 11, '0', STR_PAD_LEFT), 'ewb_date' => now()->format('d/m/Y h:i:s A'),
            'valid_upto' => now()->addDays((int) ceil($km / 200))->endOfDay()->format('d/m/Y h:i:s A')];
        Cache::put($key, $res, now()->addDays(30));

        return $res;
    }

    public function cancel(EwayAccount $account, string $ewbNo, int $reasonCode, string $remark): array
    {
        Cache::put("ewaytest:cnl:{$account->company_id}:{$ewbNo}", true, now()->addDays(30));

        return ['cancel_date' => now()->format('d/m/Y h:i:s A')];
    }

    public function status(EwayAccount $account, string $ewbNo): array
    {
        return ['status' => 'ACT', 'valid_upto' => null];
    }

    public function findByDocument(EwayAccount $account, string $docType, string $docNo): ?array
    {
        $found = Cache::get($this->key($account, $docType, $docNo));

        return $found && ! Cache::get("ewaytest:cnl:{$account->company_id}:{$found['ewb_no']}") ? $found : null;
    }

    private function key(EwayAccount $a, string $type, string $no): string
    {
        return "ewaytest:{$a->company_id}:{$type}:{$no}";
    }
}
