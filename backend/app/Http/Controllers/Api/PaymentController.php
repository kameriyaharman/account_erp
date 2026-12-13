<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Plan;
use App\Models\PlatformSetting;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Services\PartnerService;
use App\Services\RazorpayService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Throwable;

/** Buying and renewing plans online (Razorpay), payment links, and the Razorpay settings for the master admin. */
class PaymentController extends Controller
{
    public function __construct(private RazorpayService $rzp, private PartnerService $svc) {}

    // ---------- customer (logged in) ----------

    /** Customer picks a plan: a subscription waiting for payment is raised and a Razorpay order made for it. */
    public function checkout(Request $request)
    {
        $tenant = $request->user()->tenant;
        abort_unless($tenant, 403, 'Only a business login can buy a plan.');
        $data = $request->validate(['plan_id' => 'required|exists:plans,id', 'periods' => 'nullable|integer|min:1|max:5']);
        $plan = Plan::where('is_active', true)->findOrFail($data['plan_id']);
        $n = (int) ($data['periods'] ?? 1);

        $sub = DB::transaction(function () use ($tenant, $plan, $n, $request) {
            $name = $plan->name.($n > 1 ? " × {$n}" : '');
            $same = Subscription::where('tenant_id', $tenant->id)->where('status', 'pending')->where('plan_id', $plan->id)->where('months', $plan->months * $n)->latest('id')->first();
            // other unpaid requests are replaced by this one
            Subscription::where('tenant_id', $tenant->id)->where('status', 'pending')->when($same, fn ($q) => $q->whereKeyNot($same->id))->update(['status' => 'cancelled']);
            if ($same) {
                return $same;
            }
            $sub = Subscription::create([
                'tenant_id' => $tenant->id, 'plan_id' => $plan->id, 'partner_id' => $tenant->partner_id, 'ref' => 'TMP'.uniqid(), 'kind' => 'new',
                'plan_name' => $name, 'months' => $plan->months * $n, 'amount' => round($plan->price * $n, 2), 'gst_rate' => $plan->gst_rate ?? 18,
                'status' => 'pending', 'created_by' => $request->user()->id,
            ]);
            $sub->update(['ref' => 'SUB'.str_pad((string) $sub->id, 6, '0', STR_PAD_LEFT)]);

            return $sub;
        });

        return $this->order($sub, $request->user()->name, $request->user()->email, $request->user()->phone);
    }

    /** Customer pays a subscription their partner raised. */
    public function payPending(Request $request, string $ref)
    {
        $tenant = $request->user()->tenant;
        abort_unless($tenant, 403);
        $sub = Subscription::where('tenant_id', $tenant->id)->where('ref', $ref)->firstOrFail();
        abort_if($sub->status !== 'pending', 422, 'This subscription is already paid.');

        return $this->order($sub, $request->user()->name, $request->user()->email, $request->user()->phone);
    }

    // ---------- public payment link (no login) ----------

    public function link(string $token)
    {
        $sub = Subscription::where('pay_token', $token)->firstOrFail();
        $t = Tenant::find($sub->tenant_id);

        return [
            'ref' => $sub->ref, 'company' => $t?->companies()->value('name') ?? $t?->name, 'customer_code' => $t?->customer_code,
            'plan' => $sub->plan_name, 'months' => $sub->months, 'amount' => (float) $sub->amount, 'gst_rate' => (float) $sub->gst_rate,
            'gst_amount' => (float) $sub->gst_amount, 'total' => (float) $sub->total, 'status' => $sub->status,
            'ends_on' => $sub->ends_on?->toDateString(), 'online' => $this->rzp->configured(),
        ];
    }

    public function linkOrder(string $token)
    {
        $sub = Subscription::where('pay_token', $token)->firstOrFail();
        abort_if($sub->status !== 'pending', 422, 'This subscription is already paid.');
        $owner = $sub->tenant?->users()->orderBy('id')->first();

        return $this->order($sub, $owner?->name, $owner?->email, $owner?->phone);
    }

    /** The browser sends back Razorpay's answer; the plan is switched on once the signature checks out. */
    public function verify(Request $request)
    {
        $data = $request->validate(['razorpay_order_id' => 'required|string|max:40', 'razorpay_payment_id' => 'required|string|max:40', 'razorpay_signature' => 'required|string|max:200']);
        abort_unless($this->rzp->checkSignature($data['razorpay_order_id'], $data['razorpay_payment_id'], $data['razorpay_signature']), 422, 'We could not confirm this payment. If money was taken, it will be checked and your plan switched on, or refunded.');
        $sub = Subscription::where('rzp_order_id', $data['razorpay_order_id'])->firstOrFail();
        $sub = $this->markPaid($sub, $data['razorpay_payment_id']);

        return ['ref' => $sub->ref, 'status' => $sub->status, 'plan' => $sub->plan_name, 'starts_on' => $sub->starts_on?->toDateString(), 'ends_on' => $sub->ends_on?->toDateString(), 'total' => (float) $sub->total, 'payment_id' => $sub->rzp_payment_id];
    }

    /** Razorpay webhook (order.paid / payment.captured): switches the plan on even if the browser was closed. */
    public function webhook(Request $request)
    {
        $body = $request->getContent();
        if (! $this->rzp->checkWebhook($body, (string) $request->header('X-Razorpay-Signature'))) {
            return response()->json(['ok' => false], 400);
        }
        $event = $request->input('event');
        $payment = $request->input('payload.payment.entity', []);
        $orderId = $payment['order_id'] ?? $request->input('payload.order.entity.id');
        if (in_array($event, ['order.paid', 'payment.captured'], true) && $orderId) {
            $sub = Subscription::where('rzp_order_id', $orderId)->first();
            if ($sub) {
                try {
                    $this->markPaid($sub, $payment['id'] ?? null);
                } catch (Throwable $e) {
                    Log::warning('razorpay webhook: '.$e->getMessage());
                }
            }
        }

        return ['ok' => true];
    }

    // ---------- master admin ----------

    public function settings(Request $request)
    {
        $this->guard($request);

        return $this->settingsView();
    }

    public function saveSettings(Request $request)
    {
        $this->guard($request);
        $data = $request->validate([
            'key_id' => ['nullable', 'string', 'max:60', 'regex:/^rzp_(test|live)_[A-Za-z0-9]+$/'],
            'key_secret' => 'nullable|string|max:100', 'webhook_secret' => 'nullable|string|max:100',
        ], ['key_id.regex' => 'The Key ID starts with rzp_live_ or rzp_test_.']);
        if (array_key_exists('key_id', $data)) {
            PlatformSetting::put('razorpay_key_id', $data['key_id']);
        }
        foreach (['key_secret', 'webhook_secret'] as $k) {
            if (! empty($data[$k])) { // secrets are write-only: empty keeps the saved one
                PlatformSetting::put('razorpay_'.$k, $data[$k]);
            }
        }
        $this->svc->log(null, 'razorpay_settings', 'Razorpay keys updated'.($this->rzp->testMode() ? ' (test mode)' : ''));

        return $this->settingsView();
    }

    // ---------- helpers ----------

    private function guard(Request $request): void
    {
        abort_unless($request->user()?->is_super_admin, 403, 'Only the master admin can open this.');
        abort_if(str_starts_with((string) $request->user()->currentAccessToken()?->name, 'admin-view:'), 403);
    }

    private function settingsView(): array
    {
        $id = $this->rzp->keyId();

        return [
            'key_id' => $id, 'has_secret' => (bool) $this->rzp->value('key_secret'), 'has_webhook_secret' => (bool) $this->rzp->value('webhook_secret'),
            'configured' => $this->rzp->configured(), 'test_mode' => $this->rzp->testMode(),
            'webhook_url' => url('/api/v1/razorpay/webhook'),
            'recent' => Subscription::with('tenant:id,name,customer_code')->where('paid_via', 'razorpay')->latest('paid_at')->limit(20)->get()
                ->map(fn ($s) => ['ref' => $s->ref, 'customer' => $s->tenant?->name, 'customer_code' => $s->tenant?->customer_code, 'plan' => $s->plan_name,
                    'total' => (float) $s->total, 'payment_id' => $s->rzp_payment_id, 'paid_at' => $s->paid_at?->toIso8601String()]),
        ];
    }

    private function order(Subscription $sub, ?string $name, ?string $email, ?string $phone): array
    {
        try {
            $o = $this->rzp->orderFor($sub);
        } catch (RuntimeException $e) {
            abort(503, $e->getMessage());
        }

        return $o + [
            'name' => 'ClearTally', 'description' => $sub->plan_name.' ('.$sub->ref.')',
            'prefill' => array_filter(['name' => $name, 'email' => $email, 'contact' => $phone]),
            'subscription' => ['ref' => $sub->ref, 'plan' => $sub->plan_name, 'amount' => (float) $sub->amount, 'gst_amount' => (float) $sub->gst_amount, 'total' => (float) $sub->total],
        ];
    }

    private function markPaid(Subscription $sub, ?string $paymentId): Subscription
    {
        return DB::transaction(function () use ($sub, $paymentId) {
            $sub = Subscription::lockForUpdate()->findOrFail($sub->id);
            if ($sub->status !== 'pending') {
                return $sub; // already switched on (browser and webhook both arrive)
            }
            $sub->forceFill(['paid_via' => 'razorpay', 'rzp_payment_id' => $paymentId])->save();

            return $this->svc->activate($sub, $paymentId ? 'Razorpay '.$paymentId : 'Razorpay');
        });
    }
}
