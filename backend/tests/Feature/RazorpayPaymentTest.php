<?php

namespace Tests\Feature;

use App\Models\Plan;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class RazorpayPaymentTest extends TestCase
{
    use RefreshDatabase;

    private string $admin;

    private string $owner;

    protected function setUp(): void
    {
        parent::setUp();
        config(['services.brevo.key' => null, 'services.razorpay' => ['key_id' => null, 'key_secret' => null, 'webhook_secret' => null]]);
        $this->admin = $this->postJson('/api/v1/auth/register', ['name' => 'Boss', 'email' => 'boss@example.com', 'password' => 'secret123', 'business_name' => 'Boss Co', 'state_code' => '27'])->json('token');
        User::where('email', 'boss@example.com')->update(['is_super_admin' => true]);
        $this->owner = $this->postJson('/api/v1/auth/register', ['name' => 'Amit', 'email' => 'amit@example.com', 'password' => 'secret123', 'business_name' => 'Gupta Stores', 'state_code' => '27'])->json('token');
        $n = 0;
        Http::fake(['api.razorpay.com/v1/orders' => function () use (&$n) {
            $n++;

            return Http::response(['id' => 'order_TEST'.$n, 'amount' => 294882, 'currency' => 'INR', 'status' => 'created']);
        }]);
    }

    private function as(string $token)
    {
        $this->app['auth']->forgetGuards();

        return $this->withToken($token);
    }

    private function sig(string $order, string $payment): string
    {
        return hash_hmac('sha256', $order.'|'.$payment, 'sec_123');
    }

    public function test_customer_buys_a_plan_online(): void
    {
        $basic = Plan::where('name', 'ClearTally Basic')->firstOrFail();

        // not set up yet: clear message, nothing charged
        $this->as($this->owner)->postJson('/api/v1/my-plan/checkout', ['plan_id' => $basic->id])->assertStatus(503);
        $this->as($this->owner)->getJson('/api/v1/my-plan')->assertOk()->assertJsonPath('online', false);

        // master admin saves keys (secret is write-only), a normal user cannot
        $this->as($this->owner)->putJson('/api/v1/admin/razorpay', ['key_id' => 'rzp_test_abc'])->assertForbidden();
        $this->as($this->admin)->putJson('/api/v1/admin/razorpay', ['key_id' => 'bad'])->assertStatus(422);
        $s = $this->as($this->admin)->putJson('/api/v1/admin/razorpay', ['key_id' => 'rzp_test_abc', 'key_secret' => 'sec_123', 'webhook_secret' => 'wh_123'])->assertOk()->json();
        $this->assertTrue($s['configured']);
        $this->assertTrue($s['test_mode']);
        $this->assertArrayNotHasKey('key_secret', $s);
        $this->as($this->admin)->putJson('/api/v1/admin/razorpay', ['key_id' => 'rzp_test_abc', 'key_secret' => ''])->assertJsonPath('has_secret', true);

        // checkout: amount is price + 18% GST, in paise
        $o = $this->as($this->owner)->postJson('/api/v1/my-plan/checkout', ['plan_id' => $basic->id])->assertOk()->json();
        $this->assertSame('rzp_test_abc', $o['key']);
        $this->assertSame(294882, $o['amount']);
        $this->assertSame('order_TEST1', $o['order_id']);
        Http::assertSent(fn ($r) => $r->url() === 'https://api.razorpay.com/v1/orders' && $r['amount'] === 294882 && $r['currency'] === 'INR');
        // asking again reuses the same order
        $this->assertSame('order_TEST1', $this->as($this->owner)->postJson('/api/v1/my-plan/checkout', ['plan_id' => $basic->id])->json('order_id'));
        $this->assertSame(1, Subscription::where('status', 'pending')->count());

        // a wrong signature never switches the plan on
        $this->postJson('/api/v1/payments/verify', ['razorpay_order_id' => 'order_TEST1', 'razorpay_payment_id' => 'pay_1', 'razorpay_signature' => 'nope'])->assertStatus(422);
        $this->assertNull(Tenant::where('name', 'Gupta Stores')->first()->subscription_ends_at);

        $r = $this->postJson('/api/v1/payments/verify', ['razorpay_order_id' => 'order_TEST1', 'razorpay_payment_id' => 'pay_1', 'razorpay_signature' => $this->sig('order_TEST1', 'pay_1')])->assertOk()->json();
        $this->assertSame('active', $r['status']);
        $this->assertSame(today()->addMonths(12)->subDay()->toDateString(), $r['ends_on']);
        $sub = Subscription::where('rzp_order_id', 'order_TEST1')->first();
        $this->assertSame('razorpay', $sub->paid_via);
        $this->assertSame('Razorpay pay_1', $sub->payment_ref);
        $this->assertEquals(2948.82, $sub->total);
        $this->as($this->owner)->getJson('/api/v1/my-plan')->assertJsonPath('status', 'active')->assertJsonPath('plan', 'ClearTally Basic')->assertJsonPath('pending', null);

        // the webhook for the same payment does nothing more
        $body = json_encode(['event' => 'payment.captured', 'payload' => ['payment' => ['entity' => ['id' => 'pay_1', 'order_id' => 'order_TEST1']]]]);
        $this->call('POST', '/api/v1/razorpay/webhook', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_X_RAZORPAY_SIGNATURE' => hash_hmac('sha256', $body, 'wh_123')], $body)->assertOk();
        $this->assertSame(1, Subscription::where('status', 'active')->count());
    }

    public function test_payment_link_and_webhook(): void
    {
        $this->as($this->admin)->putJson('/api/v1/admin/razorpay', ['key_id' => 'rzp_live_xyz', 'key_secret' => 'sec_123', 'webhook_secret' => 'wh_123'])->assertOk()->assertJsonPath('test_mode', false);
        $tenant = Tenant::where('name', 'Gupta Stores')->first();
        $pro = Plan::where('name', 'ClearTally Professional')->firstOrFail();
        $sub = Subscription::create(['tenant_id' => $tenant->id, 'plan_id' => $pro->id, 'ref' => 'SUB900001', 'plan_name' => $pro->name, 'months' => 12, 'amount' => 7999, 'status' => 'pending']);
        $this->assertNotEmpty($sub->pay_token);
        $this->assertArrayNotHasKey('pay_token', $sub->toArray());

        // link works without login and shows price + GST
        $link = $this->getJson("/api/v1/pay/{$sub->pay_token}")->assertOk()->json();
        $this->assertEquals(9438.82, $link['total']);
        $this->assertTrue($link['online']);
        $this->getJson('/api/v1/pay/wrong-token')->assertNotFound();
        $o = $this->postJson("/api/v1/pay/{$sub->pay_token}/order")->assertOk()->json();

        // customer sees the pending one and can pay it from the app too
        $this->as($this->owner)->getJson('/api/v1/my-plan')->assertJsonPath('pending.ref', 'SUB900001');

        // bad webhook signature is refused
        $body = json_encode(['event' => 'order.paid', 'payload' => ['payment' => ['entity' => ['id' => 'pay_9', 'order_id' => $o['order_id']]]]]);
        $this->call('POST', '/api/v1/razorpay/webhook', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_X_RAZORPAY_SIGNATURE' => 'bad'], $body)->assertStatus(400);
        $this->assertSame('pending', $sub->fresh()->status);
        // browser closed: the webhook alone switches the plan on
        $this->call('POST', '/api/v1/razorpay/webhook', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_X_RAZORPAY_SIGNATURE' => hash_hmac('sha256', $body, 'wh_123')], $body)->assertOk();
        $this->assertSame('active', $sub->fresh()->status);
        $this->assertSame('pay_9', $sub->fresh()->rzp_payment_id);
        $this->assertNotNull($tenant->fresh()->subscription_ends_at);
        $this->postJson("/api/v1/pay/{$sub->pay_token}/order")->assertStatus(422);
        $this->getJson("/api/v1/pay/{$sub->pay_token}")->assertJsonPath('status', 'active');
    }
}
