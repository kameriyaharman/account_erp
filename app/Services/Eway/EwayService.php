<?php

namespace App\Services\Eway;

use App\Models\Company;
use App\Models\EwayAccount;
use App\Models\Voucher;
use App\Services\EInvoiceJson;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Cache;
use Throwable;

/**
 * E-way bill through the company's own API login: generate from a bill (once only), cancel, status.
 * Results and every attempt are kept on the bill (meta.eway / meta.eway_log).
 */
class EwayService
{
    public const PROVIDERS = ['gstinapi' => GstinApiProvider::class, 'test' => TestProvider::class, 'nic' => NicProvider::class];

    public function __construct(private EInvoiceJson $json) {}

    public function provider(EwayAccount $a): EwayProvider
    {
        $class = self::PROVIDERS[$a->provider] ?? throw new EwayException('Choose an e-way bill provider in Settings.');

        return app($class);
    }

    public function account(): ?EwayAccount
    {
        return EwayAccount::first();
    }

    public function generate(Company $company, Voucher $v, array $transport): Voucher
    {
        $account = $this->account() ?? throw new EwayException('Set up the e-way bill API in Settings first.');
        app()->instance('eway.voucher_id', $v->id);
        if (! empty($v->meta['eway']['ewb_no']) && ($v->meta['eway']['status'] ?? 'ACT') !== 'CNL') {
            throw new EwayException("This bill already has e-way bill {$v->meta['eway']['ewb_no']}.");
        }
        // one request per bill at a time: a double click or retry can never make two e-way bills
        $lock = Cache::lock("eway:{$v->id}", 180);
        if (! $lock->get()) {
            throw new EwayException('An e-way bill request for this bill is already running. Wait a moment.');
        }
        try {
            $meta = $v->meta ?? [];
            $meta['eway'] = [...($meta['eway'] ?? []), ...$transport];
            $v->update(['meta' => $meta]);
            try {
                $built = $this->json->ewayBill($company, $v->fresh());
                if ($built['problems'] ?? []) {
                    throw new EwayException('Fix these first: '.implode(' ', $built['problems']));
                }
                $bill = self::apiBill($built['json']['billLists'][0]);
                self::checkBill($bill);
                $p = $this->provider($account);
                // a retry after a timeout: the first try may have worked at the portal
                $found = $p->findByDocument($account, $bill['docType'], $bill['docNo']);
                $old = $v->meta['eway'] ?? [];
                if ($found && ($old['status'] ?? null) === 'CNL' && $found['ewb_no'] === ($old['ewb_no'] ?? null)) {
                    $found = null; // that one was cancelled: make a fresh one
                }
                $res = $found ?? $p->generate($account, $bill);
            } catch (ConnectionException) {
                $e = new EwayException('Could not reach the e-way bill server. Check again in a minute and press Retry: it will not make a second e-way bill.', null, true);
                $this->log($v, 'generate', false, $e->getMessage());
                throw $e;
            } catch (EwayException $e) {
                $this->log($v, 'generate', false, $e->getMessage());
                throw $e;
            }
            $meta = $v->fresh()->meta ?? [];
            $meta['eway'] = [...($meta['eway'] ?? []), 'ewb_no' => $res['ewb_no'], 'ewb_date' => $this->isoDate($res['ewb_date']),
                'valid_upto' => $res['valid_upto'] ?? null, 'status' => 'ACT', 'via' => $account->provider, ...EInvoiceService::portalKm($res['distance'] ?? null)];
            $v->update(['meta' => $meta]);
            // the generate answer does not always carry "valid till" and the km: one details call (1 credit) fills them
            if (empty($res['valid_upto']) || (empty($res['distance']) && empty($transport['distance_km']))) {
                try {
                    $this->fillDetails($v->fresh(), $p, $account, $res['ewb_no']);
                } catch (Throwable) {
                    // the e-way bill is made; "Check e-way status" can fill these later
                }
            }
            $this->log($v, 'generate', true, $found ? "Found existing e-way bill {$res['ewb_no']}" : "Generated {$res['ewb_no']}");

            return $v->fresh();
        } finally {
            $lock->release();
        }
    }

    public function cancel(Voucher $v, int $reason, string $remark): Voucher
    {
        $account = $this->account() ?? throw new EwayException('Set up the e-way bill API in Settings first.');
        $no = $v->meta['eway']['ewb_no'] ?? throw new EwayException('This bill has no e-way bill.');
        app()->instance('eway.voucher_id', $v->id);
        try {
            $res = $this->provider($account)->cancel($account, $no, $reason, $remark);
        } catch (EwayException $e) {
            $this->log($v, 'cancel', false, $e->getMessage());
            throw $e;
        }
        $meta = $v->meta;
        $meta['eway'] = [...$meta['eway'], 'status' => 'CNL', 'cancelled_at' => $res['cancel_date']];
        $v->update(['meta' => $meta]);
        $this->log($v, 'cancel', true, "Cancelled {$no}");

        return $v->fresh();
    }

    public function status(Voucher $v): Voucher
    {
        $account = $this->account() ?? throw new EwayException('Set up the e-way bill API in Settings first.');
        $no = $v->meta['eway']['ewb_no'] ?? throw new EwayException('This bill has no e-way bill.');
        app()->instance('eway.voucher_id', $v->id);
        $this->fillDetails($v, $this->provider($account), $account, $no);

        return $v->fresh();
    }

    /** Status, valid till and the portal's km from the e-way bill details. */
    private function fillDetails(Voucher $v, EwayProvider $p, EwayAccount $account, string $no): void
    {
        $res = $p->status($account, $no);
        $meta = $v->fresh()->meta ?? [];
        $meta['eway'] = [...$meta['eway'], 'status' => $res['status'] ?? 'ACT', ...(! empty($res['valid_upto']) ? ['valid_upto' => $res['valid_upto']] : []),
            ...(empty($meta['eway']['distance_km']) || ($meta['eway']['distance_from'] ?? null) === 'portal' ? EInvoiceService::portalKm($res['distance'] ?? null) : [])];
        $v->update(['meta' => $meta]);
    }

    /**
     * The bulk-upload JSON (portal file) and the e-way bill API use different names for a few fields:
     * the API wants transactionType, actFromStateCode, actToStateCode and otherValue
     * (else NIC errors 614, 371 and 372).
     */
    /** Stops a bill the portal would refuse for a missing state code or transaction type, before any credit is spent. */
    public static function checkBill(array $bill): void
    {
        $bad = [];
        foreach (['fromStateCode' => 'your company\'s state (Settings > Company)', 'actFromStateCode' => 'the dispatch-from state',
            'toStateCode' => 'the party\'s state or place of supply', 'actToStateCode' => 'the ship-to state'] as $k => $what) {
            $c = (int) ($bill[$k] ?? 0);
            if ($c < 1 || $c > 99) {
                $bad[] = "Add {$what}.";
            }
        }
        if (! in_array((int) ($bill['transactionType'] ?? 0), [1, 2, 3, 4], true)) {
            $bad[] = 'Transaction type is missing.';
        }
        if ($bad) {
            throw new EwayException('Fix these first: '.implode(' ', array_unique($bad)));
        }
    }

    public static function apiBill(array $bill): array
    {
        $rename = ['transType' => 'transactionType', 'actualFromStateCode' => 'actFromStateCode', 'actualToStateCode' => 'actToStateCode', 'OthValue' => 'otherValue'];
        $out = [];
        foreach ($bill as $k => $val) {
            $out[$rename[$k] ?? $k] = $val;
        }
        $out['actFromStateCode'] = (int) (($out['actFromStateCode'] ?? 0) ?: ($out['fromStateCode'] ?? 0));
        $out['actToStateCode'] = (int) (($out['actToStateCode'] ?? 0) ?: ($out['toStateCode'] ?? 0));

        return $out;
    }

    private function log(Voucher $v, string $what, bool $ok, string $message): void
    {
        $v->refresh();
        $meta = $v->meta ?? [];
        $meta['eway_log'] = array_slice([['at' => now()->toIso8601String(), 'what' => $what, 'ok' => $ok, 'message' => $message], ...($meta['eway_log'] ?? [])], 0, 20);
        $v->update(['meta' => $meta]);
    }

    private function isoDate(string $d): string
    {
        return preg_match('#^(\d{2})/(\d{2})/(\d{4})#', $d, $m) ? "{$m[3]}-{$m[2]}-{$m[1]}" : substr($d, 0, 10);
    }
}
