<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\EwayAccount;
use App\Models\Voucher;
use App\Services\Eway\EInvoiceService;
use App\Services\Eway\EwayException;
use App\Services\Eway\EwayService;
use App\Support\CurrentCompany;
use App\Support\PlanAccess;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Throwable;

class EwayController extends Controller
{
    public function __construct(private EwayService $service) {}

    /** Basic plan has no e-invoice / e-way bill (trial and other plans do). */
    private function planAllows(Request $request, string $feature): void
    {
        $t = $request->user()->tenant;
        abort_if($t && ! PlanAccess::allows($t, $feature), 402, ($feature === 'eway' ? 'E-way bill' : 'E-invoice').' is not in your plan. Upgrade to Professional or Enterprise to use it.');
    }

    /** Transporters used on earlier bills (newest first), so the next bill can suggest them. */
    public function transporters(Request $request)
    {
        $this->ensureCan($request, 'vouchers.view');
        $seen = [];
        Voucher::whereIn('type', ['sales', 'purchase', 'credit_note', 'debit_note', 'delivery_challan'])
            ->where('meta', 'like', '%transporter%')->latest('id')->limit(400)->get(['id', 'meta'])
            ->each(function (Voucher $v) use (&$seen) {
                $e = $v->meta['eway'] ?? [];
                $name = trim((string) ($e['transporter'] ?? ''));
                if ($name !== '' && ! isset($seen[mb_strtolower($name)])) {
                    $seen[mb_strtolower($name)] = ['name' => $name, 'id' => (string) ($e['transporter_id'] ?? ''), 'vehicle_no' => (string) ($e['vehicle_no'] ?? '')];
                }
            });

        return array_values(array_slice($seen, 0, 50));
    }

    public function settings(Request $request)
    {
        $this->ensureCan($request, 'vouchers.view');

        return [
            'account' => $this->service->account()?->masked(),
            'switches' => EInvoiceService::switches($this->service->account()),
            'providers' => collect(EwayService::PROVIDERS)->map(fn ($c, $k) => ['key' => $k, 'label' => $c::label(), 'fields' => $c::fields()])->values(),
        ];
    }

    public function save(Request $request)
    {
        $this->ensureCan($request, 'company.edit');
        $data = $request->validate([
            'provider' => ['required', Rule::in(array_keys(EwayService::PROVIDERS))],
            'username' => 'nullable|string|max:100', 'password' => 'nullable|string|max:200',
            'client_id' => 'nullable|string|max:200', 'client_secret' => 'nullable|string|max:200',
            'extra' => 'nullable|array', 'extra.*' => 'nullable|string|max:5000',
        ]);
        $company = app(CurrentCompany::class)->require();
        $a = $this->service->account() ?? new EwayAccount(['company_id' => $company->id]);
        $a->provider = $data['provider'];
        $a->gstin = $company->gstin;
        // empty secret = keep the saved one
        foreach (['username', 'password', 'client_id', 'client_secret'] as $k) {
            if (isset($data[$k]) && $data[$k] !== '') {
                $a->{$k} = $data[$k];
            }
        }
        $a->extra = [...($a->extra ?? []), ...array_filter($data['extra'] ?? [], fn ($v) => $v !== null && $v !== '')];
        $a->session = null;
        $a->verified_at = null;
        $a->save();
        try {
            $sw = EInvoiceService::switches($a);
            if ($a->provider === 'gstinapi') {
                if ($sw['eway']) {
                    $this->service->provider($a)->authenticate($a);
                }
                if ($sw['einvoice']) {
                    $this->service->provider($a)->authenticate($a, true);
                }
            } else {
                $this->service->provider($a)->authenticate($a);
            }
            $a->forceFill(['verified_at' => now()])->save();

            $msg = $a->provider === 'gstinapi' ? 'Saved. The portal checks this login when you make your first '.($sw['einvoice'] ? 'e-invoice' : 'e-way bill').'.' : 'Connected. Login worked.';

            return ['account' => $a->masked(), 'ok' => true, 'message' => $msg];
        } catch (EwayException $e) {
            return ['account' => $a->masked(), 'ok' => false, 'message' => $e->getMessage()];
        }
    }

    public function remove(Request $request)
    {
        $this->ensureCan($request, 'company.edit');
        $this->service->account()?->delete();

        return response()->noContent();
    }

    public function generate(Request $request, Voucher $voucher)
    {
        $this->planAllows($request, 'eway');
        $this->ensureCan($request, 'vouchers.edit');
        abort_unless(in_array($voucher->type, ['sales', 'purchase', 'delivery_challan', 'credit_note', 'debit_note'], true) && $voucher->status !== 'cancelled', 422, 'E-way bill can be made only from a live bill.');
        $t = $request->validate([
            'vehicle_no' => 'nullable|string|max:15', 'transporter' => 'nullable|string|max:100', 'transporter_id' => 'nullable|string|max:15',
            'distance_km' => 'nullable|integer|min:0|max:4000', 'lr_no' => 'nullable|string|max:15',
        ]);
        $t['vehicle_no'] = isset($t['vehicle_no']) ? strtoupper(preg_replace('/\s+/', '', $t['vehicle_no'])) : null;

        return $this->wrap(fn () => $this->service->generate(app(CurrentCompany::class)->require(), $voucher, $t), $voucher);
    }

    public function cancel(Request $request, Voucher $voucher)
    {
        $this->ensureCan($request, 'vouchers.edit');
        $d = $request->validate(['reason' => 'required|integer|in:1,2,3,4', 'remark' => 'required|string|max:50']);

        return $this->wrap(fn () => $this->service->cancel($voucher, (int) $d['reason'], $d['remark']), $voucher);
    }

    public function status(Request $request, Voucher $voucher)
    {
        $this->ensureCan($request, 'vouchers.view');

        return $this->wrap(fn () => $this->service->status($voucher), $voucher);
    }

    /** E-invoice (IRN), with the e-way bill in the same call when with_eway is on. */
    public function einvoiceGenerate(Request $request, Voucher $voucher, EInvoiceService $einv)
    {
        $this->planAllows($request, 'einvoice');
        $this->ensureCan($request, 'vouchers.edit');
        abort_unless(in_array($voucher->type, ['sales', 'credit_note', 'debit_note', 'sales_debit_note'], true) && $voucher->status !== 'cancelled', 422, 'E-invoice is only for live sales bills, credit notes and debit notes.');
        $t = $this->transport($request);
        $with = $request->boolean('with_eway');

        return $this->wrap(fn () => $einv->generate(app(CurrentCompany::class)->require(), $voucher, $t, $with), $voucher);
    }

    public function einvoiceCancel(Request $request, Voucher $voucher, EInvoiceService $einv)
    {
        $this->ensureCan($request, 'vouchers.edit');
        $d = $request->validate(['reason' => 'required|integer|in:1,2,3,4', 'remark' => 'required|string|max:100']);

        return $this->wrap(fn () => $einv->cancel($voucher, (int) $d['reason'], $d['remark']), $voucher);
    }

    public function einvoiceSync(Request $request, Voucher $voucher, EInvoiceService $einv)
    {
        $this->ensureCan($request, 'vouchers.edit');

        return $this->wrap(fn () => $einv->sync($voucher), $voucher);
    }

    public function ewayFromIrn(Request $request, Voucher $voucher, EInvoiceService $einv)
    {
        $this->planAllows($request, 'eway');
        $this->ensureCan($request, 'vouchers.edit');
        $t = $this->transport($request);

        return $this->wrap(fn () => $einv->ewayFromIrn($voucher, $t), $voucher);
    }

    private function transport(Request $request): array
    {
        $t = $request->validate([
            'vehicle_no' => 'nullable|string|max:15', 'transporter' => 'nullable|string|max:100', 'transporter_id' => 'nullable|string|max:15',
            'distance_km' => 'nullable|integer|min:0|max:4000', 'lr_no' => 'nullable|string|max:15',
        ]);
        $t['vehicle_no'] = isset($t['vehicle_no']) ? strtoupper(preg_replace('/\s+/', '', $t['vehicle_no'])) : null;

        return $t;
    }

    private function wrap(callable $fn, ?Voucher $voucher = null)
    {
        // the government portal can take close to a minute; a shared host's 30-second PHP limit would cut the
        // request half way (blank "Server Error") after the IRN / e-way bill was already made
        @set_time_limit(150);
        try {
            return ['meta' => $fn()->meta];
        } catch (EwayException $e) {
            return response()->json(['message' => $e->getMessage(), 'retryable' => $e->retryable], 422);
        } catch (HttpExceptionInterface|ValidationException $e) {
            throw $e;
        } catch (Throwable $e) {
            report($e);
            $msg = 'Something went wrong on our side ('.mb_substr($e->getMessage(), 0, 160).'). The portal may have made it already: '
                .'use "Already made on the portal? Get the IRN" or "Check e-way status" before you try again.';
            if ($voucher) {
                try {
                    $v = $voucher->fresh();
                    $meta = $v->meta ?? [];
                    $meta['eway_log'] = array_slice([['at' => now()->toIso8601String(), 'what' => 'error', 'ok' => false, 'message' => $msg], ...($meta['eway_log'] ?? [])], 0, 20);
                    $v->update(['meta' => $meta]);
                } catch (Throwable) {
                }
            }

            return response()->json(['message' => $msg, 'retryable' => true], 422);
        }
    }
}
