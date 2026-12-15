<?php

namespace App\Services\Eway;

use App\Models\Company;
use App\Models\EwayAccount;
use App\Models\Voucher;
use App\Services\EInvoiceJson;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Cache;

/**
 * E-invoice (IRN) through the ClearTally API (gstinapi.in), optionally with the e-way bill in the same call.
 * The result goes to voucher meta.einvoice (and meta.eway), the same keys the free JSON route fills,
 * so the printed bill shows the IRN and QR either way. Attempts are kept in meta.eway_log.
 */
class EInvoiceService
{
    public function __construct(private EInvoiceJson $json, private EwayService $eway) {}

    /** What the business switched on in Settings: e-way bill and/or e-invoice. */
    public static function switches(?EwayAccount $a): array
    {
        return ['eway' => ($a?->extra['use_eway'] ?? '1') !== '0', 'einvoice' => ($a?->extra['use_einvoice'] ?? '0') === '1'];
    }

    public function generate(Company $company, Voucher $v, array $transport, bool $withEway): Voucher
    {
        $account = $this->eway->account() ?? throw new EwayException('Set up the e-invoice API in Settings first.');
        if (! in_array($account->provider, ['gstinapi', 'test'], true)) {
            throw new EwayException('E-invoice works with the ClearTally API provider. Choose it in Settings > E-way bill / e-invoice API.');
        }
        app()->instance('eway.voucher_id', $v->id);
        if (! empty($v->meta['einvoice']['irn']) && ($v->meta['einvoice']['status'] ?? 'ACT') !== 'CNL') {
            throw new EwayException('This bill already has an IRN.');
        }
        if ($withEway && empty($transport['vehicle_no']) && empty($transport['transporter_id'])) {
            throw new EwayException('For the e-way bill, enter the vehicle no. or the transporter ID.');
        }
        $lock = Cache::lock("einvoice:{$v->id}", 180);
        if (! $lock->get()) {
            throw new EwayException('An e-invoice request for this bill is already running. Wait a moment.');
        }
        try {
            $meta = $v->meta ?? [];
            if ($withEway) {
                $meta['eway'] = [...($meta['eway'] ?? []), ...$transport];
                $v->update(['meta' => $meta]);
            }
            try {
                $built = $this->json->einvoice($company, $v->fresh());
                if ($built['problems'] ?? []) {
                    throw new EwayException('Fix these first: '.implode(' ', $built['problems']));
                }
                $payload = isset($built['json'][0]) ? $built['json'][0] : $built['json'];
                if (! $withEway) {
                    unset($payload['EwbDtls']);
                }
                $res = $account->provider === 'test' ? $this->fake($payload, $withEway) : app(GstinApiProvider::class)->einvoice($account, $payload);
                if (! $res['irn']) {
                    logger()->warning('gstinapi e-invoice: no IRN in the answer', ['voucher' => $v->id, 'keys' => $res['keys'] ?? null]);
                    throw new EwayException('The e-invoice server answered without an IRN. Press Retry: if the IRN was made, it is fetched and saved here (no extra credit).');
                }
            } catch (ConnectionException) {
                $e = new EwayException('Could not reach the e-invoice server. Press the button again in a minute: it will not make a second IRN.', null, true);
                $this->log($v, 'einvoice', false, $e->getMessage());
                throw $e;
            } catch (EwayException $e) {
                $this->log($v, 'einvoice', false, $e->getMessage());
                throw $e;
            }

            if (! $res['signed_qr'] && $account->provider === 'gstinapi') {
                try { // the QR is needed for the printed bill: ask for it once
                    $more = app(GstinApiProvider::class)->einvoiceDetails($account, $res['irn']);
                    $res['signed_qr'] = $more['signed_qr'];
                    $res['ack_no'] ??= $more['ack_no'];
                    $res['ack_date'] ??= $more['ack_date'];
                } catch (\Throwable) {
                }
            }
            $meta = $v->fresh()->meta ?? [];
            $meta['einvoice'] = ['irn' => strtolower($res['irn']), 'ack_no' => $res['ack_no'], 'ack_date' => $this->isoDate($res['ack_date']),
                'signed_qr' => $res['signed_qr'], 'status' => 'ACT', 'via' => $account->provider];
            if ($res['ewb_no']) {
                $meta['eway'] = [...($meta['eway'] ?? []), 'ewb_no' => preg_replace('/\D/', '', $res['ewb_no']), 'ewb_date' => $this->isoDate($res['ewb_date']),
                    'valid_upto' => $res['valid_upto'], 'status' => 'ACT', 'via' => $account->provider, ...self::portalKm($res['distance'] ?? null)];
            }
            $v->update(['meta' => $meta]);
            $msg = 'IRN made'.($res['ewb_no'] ? ", e-way bill {$res['ewb_no']}" : '');
            $this->log($v, 'einvoice', true, $msg);
            if ($withEway && ! $res['ewb_no']) {
                $this->log($v, 'generate', false, 'E-way bill refused: '.($res['ewb_error'] ?: 'no reason given').'. Fix it and press Make e-way bill.');
            }

            return $v->fresh();
        } finally {
            $lock->release();
        }
    }

    public function cancel(Voucher $v, int $reason, string $remark): Voucher
    {
        $account = $this->eway->account() ?? throw new EwayException('Set up the e-invoice API in Settings first.');
        $irn = $v->meta['einvoice']['irn'] ?? throw new EwayException('This bill has no IRN.');
        app()->instance('eway.voucher_id', $v->id);
        try {
            if ($account->provider !== 'test') {
                app(GstinApiProvider::class)->einvoiceCancel($account, $irn, $reason, $remark);
            }
        } catch (EwayException $e) {
            $this->log($v, 'einvoice_cancel', false, $e->getMessage());
            throw $e;
        }
        $meta = $v->fresh()->meta;
        $meta['einvoice'] = [...$meta['einvoice'], 'status' => 'CNL', 'cancelled_at' => now()->toDateString()];
        if (! empty($meta['eway']['ewb_no']) && ($meta['eway']['status'] ?? 'ACT') !== 'CNL') {
            $meta['eway']['status'] = 'CNL'; // the portal cancels the e-way bill made with this IRN too
            $meta['eway']['cancelled_at'] = now()->toDateString();
        }
        $v->update(['meta' => $meta]);
        $this->log($v, 'einvoice_cancel', true, 'IRN cancelled');

        return $v->fresh();
    }

    /** Brings the IRN, ack and signed QR from the portal (by IRN, or by bill number when the bill has none yet). */
    public function sync(Voucher $v): Voucher
    {
        $account = $this->eway->account() ?? throw new EwayException('Set up the e-invoice API in Settings first.');
        if ($account->provider !== 'gstinapi') {
            throw new EwayException('Getting details from the portal works with the ClearTally API provider.');
        }
        app()->instance('eway.voucher_id', $v->id);
        $p = app(GstinApiProvider::class);
        $irn = $v->meta['einvoice']['irn'] ?? null;
        try {
            $res = $irn ? $p->einvoiceDetails($account, $irn)
                : $p->einvoiceByDocument($account, ['credit_note' => 'CRN', 'debit_note' => 'DBN'][$v->type] ?? 'INV', mb_substr($v->number, 0, 16), $v->date->format('d/m/Y'));
        } catch (EwayException $e) {
            $this->log($v, 'einvoice', false, $e->getMessage());
            throw $e;
        }
        if (! $res['irn']) {
            throw new EwayException('No e-invoice was found on the portal for this bill.');
        }
        $meta = $v->fresh()->meta ?? [];
        $old = $meta['einvoice'] ?? [];
        $meta['einvoice'] = [...$old, 'irn' => strtolower($res['irn']), 'ack_no' => $res['ack_no'] ?? ($old['ack_no'] ?? null),
            'ack_date' => $this->isoDate($res['ack_date']) ?? ($old['ack_date'] ?? null), 'signed_qr' => $res['signed_qr'] ?? ($old['signed_qr'] ?? null),
            'status' => $old['status'] ?? 'ACT', 'via' => 'gstinapi'];
        $v->update(['meta' => $meta]);
        $this->log($v, 'einvoice', true, $res['signed_qr'] ? 'IRN and QR brought from the portal' : 'IRN brought from the portal (no QR in the answer)');

        return $v->fresh();
    }

    /** E-way bill later, for a bill that already has an IRN. */
    public function ewayFromIrn(Voucher $v, array $transport): Voucher
    {
        $account = $this->eway->account() ?? throw new EwayException('Set up the e-way bill API in Settings first.');
        $irn = $v->meta['einvoice']['irn'] ?? throw new EwayException('This bill has no IRN.');
        app()->instance('eway.voucher_id', $v->id);
        $meta = $v->meta;
        $meta['eway'] = [...($meta['eway'] ?? []), ...$transport];
        $v->update(['meta' => $meta]);
        try {
            $res = $account->provider === 'test' ? ['ewb_no' => (string) random_int(100000000000, 999999999999), 'ewb_date' => now()->format('d/m/Y'), 'valid_upto' => now()->addDay()->format('d/m/Y').' 11:59:00 PM']
                : app(GstinApiProvider::class)->ewbFromIrn($account, $irn, $transport);
        } catch (EwayException $e) {
            $this->log($v, 'generate', false, $e->getMessage());
            throw $e;
        }
        $meta = $v->fresh()->meta;
        $meta['eway'] = [...$meta['eway'], 'ewb_no' => $res['ewb_no'], 'ewb_date' => $this->isoDate($res['ewb_date']), 'valid_upto' => $res['valid_upto'], 'status' => 'ACT', 'via' => $account->provider,
            ...self::portalKm($res['distance'] ?? null)];
        $v->update(['meta' => $meta]);
        $this->log($v, 'generate', true, "Generated {$res['ewb_no']} from the IRN");

        return $v->fresh();
    }

    /** The km the portal used (from its answer) replaces the typed or empty figure, so the bill prints the real one. */
    public static function portalKm(?int $km): array
    {
        return $km ? ['distance_km' => $km, 'distance_from' => 'portal'] : [];
    }

    /** Test provider: checks the bill like the portal, gives a dummy IRN. */
    private function fake(array $payload, bool $withEway): array
    {
        return [
            'irn' => hash('sha256', ($payload['SellerDtls']['Gstin'] ?? '').($payload['DocDtls']['No'] ?? '').microtime()), 'ack_no' => (string) random_int(10 ** 14, 10 ** 15 - 1),
            'ack_date' => now()->format('Y-m-d H:i:s'), 'signed_qr' => null,
            'ewb_no' => $withEway ? (string) random_int(100000000000, 999999999999) : null, 'ewb_date' => now()->format('d/m/Y'),
            'valid_upto' => now()->addDay()->format('d/m/Y').' 11:59:00 PM', 'ewb_error' => null, 'ewb_status' => null, 'already' => false,
        ];
    }

    private function log(Voucher $v, string $what, bool $ok, string $message): void
    {
        $v->refresh();
        $meta = $v->meta ?? [];
        $meta['eway_log'] = array_slice([['at' => now()->toIso8601String(), 'what' => $what, 'ok' => $ok, 'message' => $message], ...($meta['eway_log'] ?? [])], 0, 20);
        $v->update(['meta' => $meta]);
    }

    private function isoDate(?string $d): ?string
    {
        if (! $d) {
            return null;
        }

        return preg_match('#^(\d{2})/(\d{2})/(\d{4})#', $d, $m) ? "{$m[3]}-{$m[2]}-{$m[1]}" : substr($d, 0, 10);
    }
}
