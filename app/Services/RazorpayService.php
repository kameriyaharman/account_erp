<?php

namespace App\Services;

use App\Models\PlatformSetting;
use App\Models\Subscription;
use Illuminate\Support\Facades\Http;
use RuntimeException;

/**
 * Razorpay Standard Checkout: we create an order for the subscription total (price + GST),
 * the browser opens Razorpay's checkout, and we check the signature it sends back
 * (and the webhook as a backup) before the plan is switched on.
 */
class RazorpayService
{
    public const KEYS = ['razorpay_key_id' => 'key_id', 'razorpay_key_secret' => 'key_secret', 'razorpay_webhook_secret' => 'webhook_secret'];

    public function value(string $name): ?string
    {
        $setting = array_search($name, self::KEYS, true);

        return ($setting ? PlatformSetting::get($setting) : null) ?: config("services.razorpay.{$name}");
    }

    public function keyId(): ?string
    {
        return $this->value('key_id');
    }

    public function configured(): bool
    {
        return (bool) ($this->keyId() && $this->value('key_secret'));
    }

    public function testMode(): bool
    {
        return str_starts_with((string) $this->keyId(), 'rzp_test_');
    }

    /** Creates (or reuses) the Razorpay order for a pending subscription. */
    public function orderFor(Subscription $sub): array
    {
        if (! $this->configured()) {
            throw new RuntimeException('Online payment is not set up yet. Please contact ClearTally support.');
        }
        $paise = (int) round(((float) ($sub->total ?? $sub->amount)) * 100);
        if (! $sub->rzp_order_id) {
            $res = Http::withBasicAuth($this->keyId(), $this->value('key_secret'))->acceptJson()->timeout(20)
                ->post(rtrim((string) config('services.razorpay.base', 'https://api.razorpay.com'), '/').'/v1/orders', [
                    'amount' => $paise, 'currency' => 'INR', 'receipt' => $sub->ref,
                    'notes' => ['subscription' => $sub->ref, 'customer' => (string) $sub->tenant?->customer_code, 'plan' => $sub->plan_name],
                ]);
            if (! $res->successful() || ! $res->json('id')) {
                throw new RuntimeException('Razorpay did not accept the payment request: '.($res->json('error.description') ?? 'HTTP '.$res->status()));
            }
            $sub->forceFill(['rzp_order_id' => $res->json('id')])->save();
        }

        return ['key' => $this->keyId(), 'order_id' => $sub->rzp_order_id, 'amount' => $paise, 'currency' => 'INR'];
    }

    public function checkSignature(string $orderId, string $paymentId, string $signature): bool
    {
        $secret = (string) $this->value('key_secret');

        return $secret !== '' && hash_equals(hash_hmac('sha256', $orderId.'|'.$paymentId, $secret), $signature);
    }

    public function checkWebhook(string $body, string $signature): bool
    {
        $secret = (string) $this->value('webhook_secret');

        return $secret !== '' && hash_equals(hash_hmac('sha256', $body, $secret), $signature);
    }
}
