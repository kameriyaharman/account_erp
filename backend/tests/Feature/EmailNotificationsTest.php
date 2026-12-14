<?php

namespace Tests\Feature;

use App\Models\EmailLog;
use App\Models\Partner;
use App\Models\Plan;
use App\Models\PlatformSetting;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class EmailNotificationsTest extends TestCase
{
    use RefreshDatabase;

    private string $admin;

    private bool $resendFails = false;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
        config(['services.brevo.key' => null, 'services.resend.key' => null, 'mail.from.address' => null]);
        Http::fake(['api.resend.com/*' => fn () => $this->resendFails
            ? Http::response(['statusCode' => 403, 'message' => 'The cleartally.in domain is not verified.'], 403)
            : Http::response(['id' => 'msg_1'])]);
        $this->admin = $this->postJson('/api/v1/auth/register', ['name' => 'Boss', 'email' => 'boss@example.com', 'password' => 'secret123', 'business_name' => 'Boss Co', 'state_code' => '27'])->json('token');
        User::where('email', 'boss@example.com')->update(['is_super_admin' => true]);
    }

    private function as(string $token)
    {
        $this->app['auth']->forgetGuards();

        return $this->withToken($token);
    }

    private function sentTo(string $email): array
    {
        return collect(Http::recorded())->map(fn ($r) => $r[0])->filter(fn (Request $r) => str_contains($r->url(), 'resend') && in_array($email, $r['to'], true))
            ->map(fn (Request $r) => $r['subject'])->values()->all();
    }

    private function setUpResend(): void
    {
        $this->as($this->admin)->putJson('/api/v1/admin/email', ['api_key' => 'nope'])->assertStatus(422)->assertJsonValidationErrors('api_key');
        $r = $this->as($this->admin)->putJson('/api/v1/admin/email', ['api_key' => 're_test_123456', 'from_email' => 'hello@cleartally.in', 'from_name' => 'ClearTally', 'admin_email' => 'owner@cleartally.in'])
            ->assertOk()->assertJsonPath('provider', 'resend')->assertJsonPath('configured', true)->json();
        $this->assertSame('re_tes…3456', $r['key_hint']);
        $this->assertArrayNotHasKey('api_key', $r);
        $this->assertNotSame('re_test_123456', PlatformSetting::find('resend_api_key')->value); // encrypted
    }

    public function test_no_mail_is_sent_until_resend_is_set_up(): void
    {
        $this->postJson('/api/v1/auth/register', ['name' => 'Amit', 'email' => 'amit@example.com', 'password' => 'secret123', 'business_name' => 'Gupta Stores', 'state_code' => '27'])->assertCreated();
        Http::assertNothingSent();
        $this->assertSame(0, EmailLog::count());
    }

    public function test_only_master_admin_can_change_email_settings(): void
    {
        $tok = $this->postJson('/api/v1/auth/register', ['name' => 'Amit', 'email' => 'amit@example.com', 'password' => 'secret123', 'business_name' => 'Gupta Stores', 'state_code' => '27'])->json('token');
        $this->as($tok)->getJson('/api/v1/admin/email')->assertForbidden();
        $this->as($tok)->putJson('/api/v1/admin/email', ['api_key' => 're_x'])->assertForbidden();
    }

    public function test_welcome_mail_on_sign_up_and_admin_can_switch_it_off(): void
    {
        $this->setUpResend();
        $this->postJson('/api/v1/auth/register', ['name' => 'Amit', 'email' => 'amit@example.com', 'password' => 'secret123', 'business_name' => 'Gupta Stores', 'state_code' => '27'])->assertCreated();
        $this->assertSame(['Welcome to ClearTally, Amit'], $this->sentTo('amit@example.com'));
        $this->assertSame(['New sign-up: Gupta Stores'], $this->sentTo('owner@cleartally.in'));
        Http::assertSent(fn (Request $r) => str_contains($r->url(), 'api.resend.com/emails') && $r->hasHeader('Authorization', 'Bearer re_test_123456')
            && $r['from'] === 'ClearTally <hello@cleartally.in>' && str_contains($r['html'], 'Gupta Stores'));
        $this->assertSame(2, EmailLog::where('status', 'sent')->count());
        $this->assertSame('msg_1', EmailLog::first()->provider_id);

        // switch off + change words
        $this->as($this->admin)->putJson('/api/v1/admin/email/templates/customer_welcome', ['enabled' => false])->assertOk();
        $this->as($this->admin)->putJson('/api/v1/admin/email/templates/admin_new_customer', ['subject' => 'Naya customer: {business} ({customer_code})'])->assertOk();
        $this->postJson('/api/v1/auth/register', ['name' => 'Sita', 'email' => 'sita@example.com', 'password' => 'secret123', 'business_name' => 'Sita Traders', 'state_code' => '27'])->assertCreated();
        $this->assertSame([], $this->sentTo('sita@example.com'));
        $code = Tenant::where('name', 'Sita Traders')->value('customer_code');
        $this->assertContains("Naya customer: Sita Traders ({$code})", $this->sentTo('owner@cleartally.in'));

        $list = collect($this->as($this->admin)->getJson('/api/v1/admin/email')->assertOk()->json('templates'))->keyBy('key');
        $this->assertFalse($list['customer_welcome']['enabled']);
        $this->assertTrue($list['admin_new_customer']['changed']);
        $this->as($this->admin)->putJson('/api/v1/admin/email/templates/admin_new_customer', ['reset' => true])->assertOk()->assertJsonPath('templates.2.changed', false);
    }

    public function test_preview_and_test_mail(): void
    {
        $this->as($this->admin)->postJson('/api/v1/admin/email/test', ['to' => 'me@example.com'])->assertStatus(422);
        $this->setUpResend();
        $p = $this->as($this->admin)->postJson('/api/v1/admin/email/templates/payment_received/preview', ['subject' => 'Paid {total}', 'body' => 'Hi <b>{plan}</b>'])->assertOk()->json();
        $this->assertSame('Paid ₹9,438.82', $p['subject']);
        $this->assertStringContainsString('Hi &lt;b&gt;ClearTally Professional&lt;/b&gt;', $p['html']);
        $this->as($this->admin)->postJson('/api/v1/admin/email/test', ['to' => 'me@example.com', 'key' => 'payment_link'])->assertOk()->assertJsonPath('id', 'msg_1');
        $this->assertSame(['[Test] Pay for your ClearTally plan: ClearTally Professional'], $this->sentTo('me@example.com'));
    }

    public function test_resend_error_is_logged_and_does_not_break_sign_up(): void
    {
        $this->setUpResend();
        $this->resendFails = true;
        $this->postJson('/api/v1/auth/register', ['name' => 'Amit', 'email' => 'amit@example.com', 'password' => 'secret123', 'business_name' => 'Gupta Stores', 'state_code' => '27'])->assertCreated();
        $log = EmailLog::where('to', 'amit@example.com')->first();
        $this->assertSame('failed', $log->status);
        $this->assertStringContainsString('domain is not verified', $log->error);
        $this->as($this->admin)->getJson('/api/v1/admin/email')->assertJsonPath('stats.failed_7d', 2);
    }

    public function test_kyc_and_payment_mails(): void
    {
        // partner signs up before mail is set up (no OTP step)
        $docs = $this->getJson('/api/v1/partner/agreements')->json('documents');
        $tok = $this->postJson('/api/v1/partner/register', ['name' => 'Raj Partner', 'mobile' => '9876543210', 'email' => 'raj@example.com', 'password' => 'secret123', 'address' => '1 MG Road',
            'city' => 'Pune', 'state_code' => '27', 'pincode' => '411001', 'pan' => 'ABCDE1234F', 'accepted' => array_column($docs, 'id')])->assertCreated()->json('token');
        $p = Partner::where('email', 'raj@example.com')->first();
        $this->setUpResend();

        // reminder 2 days after sign-up
        $p->forceFill(['created_at' => now()->subDays(2)])->save();
        $this->artisan('partners:daily')->assertSuccessful();
        $this->assertSame(['Reminder: upload your KYC to start earning'], $this->sentTo('raj@example.com'));

        $this->as($tok)->post('/api/v1/partner/kyc', ['photo' => UploadedFile::fake()->image('me.jpg'), 'pan_doc' => UploadedFile::fake()->image('pan.jpg'),
            'aadhaar_doc' => UploadedFile::fake()->create('a.pdf', 50, 'application/pdf'), 'aadhaar_last4' => '1234', 'consent' => '1'], ['Accept' => 'application/json'])->assertOk();
        $this->assertContains('We got your KYC documents', $this->sentTo('raj@example.com'));
        $this->assertContains('KYC to check: Raj Partner ('.$p->code.')', $this->sentTo('owner@cleartally.in'));

        $this->as($this->admin)->postJson("/api/v1/admin/partners/{$p->id}/kyc", ['decision' => 'rejected', 'note' => 'PAN photo is blurred'])->assertOk();
        $this->assertContains('KYC not approved: please upload again', $this->sentTo('raj@example.com'));
        Http::assertSent(fn (Request $r) => str_contains($r->url(), 'resend') && str_contains($r['html'], 'PAN photo is blurred'));
        $this->as($this->admin)->postJson("/api/v1/admin/partners/{$p->id}/kyc", ['decision' => 'approved'])->assertOk();
        $this->assertContains('KYC approved. Your partner account is active', $this->sentTo('raj@example.com'));

        // partner adds a customer with a plan: set-password mail + payment link
        $this->as($this->admin)->postJson('/api/v1/admin/plans', ['name' => 'Yearly', 'price' => 5000, 'months' => 12, 'is_active' => true])->assertCreated();
        $plan = Plan::where('name', 'Yearly')->first();
        $r = $this->as($tok)->postJson('/api/v1/partner/clients', ['company_name' => 'Gupta Stores', 'owner_name' => 'Amit Gupta', 'mobile' => '9123456780', 'email' => 'amit@example.com',
            'state_code' => '27', 'plan_id' => $plan->id, 'periods' => 1])->assertCreated();
        $r->assertJsonPath('emailed', true);
        $this->assertSame(['Your ClearTally account is ready', 'Pay for your ClearTally plan: Yearly'], $this->sentTo('amit@example.com'));
        $sub = Subscription::where('status', 'pending')->first();
        Http::assertSent(fn (Request $r) => str_contains($r->url(), 'resend') && $r['to'] === ['amit@example.com'] && str_contains($r['html'], '/pay/'.$sub->pay_token) && str_contains($r['html'], '₹5,900.00'));

        // payment received: receipt to customer, alert to admin
        $this->as($this->admin)->postJson("/api/v1/admin/subscriptions/{$sub->id}/paid", ['payment_ref' => 'UTR123'])->assertOk();
        $this->assertContains('Payment received: Yearly', $this->sentTo('amit@example.com'));
        $this->assertContains('Payment received: ₹5,900.00 from Gupta Stores', $this->sentTo('owner@cleartally.in'));
        $this->assertContains('ClearTally Partner: Commission credited: ₹1,000.00', $this->sentTo('raj@example.com'));
    }
}
