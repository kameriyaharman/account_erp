<?php

namespace Tests\Feature;

use App\Models\Partner;
use App\Models\PartnerActivity;
use App\Models\Plan;
use App\Models\Tenant;
use App\Models\User;
use App\Services\PartnerReports;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class PartnerPortalTest extends TestCase
{
    use RefreshDatabase;

    private string $admin;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
        config(['services.brevo.key' => null]); // no mail: OTP step is skipped
        $r = $this->postJson('/api/v1/auth/register', ['name' => 'Boss', 'email' => 'boss@example.com', 'password' => 'secret123', 'business_name' => 'Boss Co', 'state_code' => '27'])->assertCreated();
        $this->admin = $r->json('token');
        User::where('email', 'boss@example.com')->update(['is_super_admin' => true]);
    }

    private function as(string $token)
    {
        $this->app['auth']->forgetGuards();

        return $this->withToken($token);
    }

    private function registerPartner(string $email, string $mobile, string $pan): array
    {
        $docs = $this->getJson('/api/v1/partner/agreements')->assertOk()->json('documents');
        $this->assertCount(8, $docs);
        $body = ['name' => 'Raj Partner', 'mobile' => $mobile, 'email' => $email, 'password' => 'secret123', 'address' => '1 MG Road', 'city' => 'Pune', 'state_code' => '27', 'pincode' => '411001', 'pan' => $pan];
        $this->postJson('/api/v1/partner/register', $body + ['accepted' => array_slice(array_column($docs, 'id'), 0, 7)])->assertStatus(422)->assertJsonValidationErrors('accepted');
        $r = $this->postJson('/api/v1/partner/register', $body + ['accepted' => array_column($docs, 'id')])->assertCreated();

        return [$r->json('token'), Partner::where('email', $email)->first()];
    }

    private function activate(string $tok, Partner $p): void
    {
        $this->as($tok)->post('/api/v1/partner/kyc', [
            'photo' => UploadedFile::fake()->image('me.jpg'), 'pan_doc' => UploadedFile::fake()->image('pan.jpg'),
            'aadhaar_doc' => UploadedFile::fake()->create('aadhaar.pdf', 50, 'application/pdf'), 'aadhaar_last4' => '1234', 'consent' => '1',
        ], ['Accept' => 'application/json'])->assertOk()->assertJsonPath('partner.kyc_status', 'submitted');
        $this->as($tok)->post('/api/v1/partner/bank', ['bank_holder' => 'Raj Partner', 'bank_account' => '123456789012', 'bank_ifsc' => 'SBIN0001234', 'bank_name' => 'SBI',
            'bank_doc' => UploadedFile::fake()->image('cheque.jpg')], ['Accept' => 'application/json'])->assertOk();
        $this->as($this->admin)->postJson("/api/v1/admin/partners/{$p->id}/kyc", ['decision' => 'approved'])->assertOk()->assertJsonPath('status', 'active');
        $this->as($this->admin)->postJson("/api/v1/admin/partners/{$p->id}/bank", ['decision' => 'verified'])->assertOk();
    }

    public function test_full_partner_flow(): void
    {
        [$tok, $p] = $this->registerPartner('raj@example.com', '9876543210', 'ABCDE1234F');
        $this->assertSame('CTP'.str_pad((string) $p->id, 5, '0', STR_PAD_LEFT), $p->code);
        $this->assertSame('pending', $p->status);
        $this->assertNotSame('ABCDE1234F', \DB::table('partners')->value('pan')); // stored encrypted

        // pending partner cannot add clients
        $this->as($this->admin)->postJson('/api/v1/admin/plans', ['name' => 'Yearly', 'price' => 5000, 'months' => 12, 'is_active' => true])->assertCreated();
        $plan = Plan::where('name', 'Yearly')->first();
        $client = ['company_name' => 'Gupta Stores', 'owner_name' => 'Amit Gupta', 'mobile' => '9123456780', 'email' => 'amit@example.com', 'state_code' => '27', 'plan_id' => $plan->id, 'periods' => 1];
        $this->as($tok)->postJson('/api/v1/partner/clients', $client)->assertForbidden();

        $this->activate($tok, $p);
        $this->as($this->admin)->putJson('/api/v1/admin/partner-settings', ['commission_type' => 'percent', 'commission_value' => 20, 'renewal_type' => 'percent', 'renewal_value' => 10, 'hold_days' => 7, 'min_withdrawal' => 500, 'min_plan_amount' => 0, 'trial_days' => 14, 'trial_ext_rule' => 'after_expiry'])->assertOk();

        $r = $this->as($tok)->postJson('/api/v1/partner/clients', $client)->assertCreated()->json();
        $this->assertStringStartsWith('/set-password?email=', $r['invite_path']);
        $this->assertSame('trial', $r['client']['status']);
        $this->assertNotNull($r['client']['pending_subscription']);
        $tenant = Tenant::where('name', 'Gupta Stores')->first();
        $this->assertSame($p->id, $tenant->partner_id);
        $this->assertSame('CT'.str_pad((string) $tenant->id, 6, '0', STR_PAD_LEFT), $tenant->customer_code);

        // plan is optional: the client just starts on the free trial; the address is kept on the company
        $r2 = $this->as($tok)->postJson('/api/v1/partner/clients', ['company_name' => 'Nil Plan Co', 'owner_name' => 'N', 'mobile' => '9123456781', 'email' => 'nil@example.com', 'state_code' => '27',
            'address' => '12 MG Road', 'city' => 'Pune', 'pincode' => '411001'])->assertCreated()->json();
        $this->assertNull($r2['client']['pending_subscription']);
        $this->assertDatabaseHas('companies', ['name' => 'Nil Plan Co', 'address' => '12 MG Road', 'city' => 'Pune', 'pincode' => '411001']);

        // duplicate customer blocked
        $this->as($tok)->postJson('/api/v1/partner/clients', ['email' => 'other@example.com'] + $client)->assertStatus(422)->assertJsonValidationErrors('mobile');

        // the client sets their own password through the invite link (partner never sees it)
        parse_str(parse_url($r['invite_path'], PHP_URL_QUERY), $q);
        $this->postJson('/api/v1/auth/set-password', ['email' => $q['email'], 'token' => $q['token'], 'password' => 'clientpass1', 'password_confirmation' => 'clientpass1'])->assertOk();
        $this->postJson('/api/v1/auth/login', ['email' => 'amit@example.com', 'password' => 'clientpass1'])->assertOk();

        // partner cannot open the client's books or create a company
        $cid = $tenant->companies()->first()->id;
        $this->as($tok)->withHeaders(['X-Company-Id' => $cid])->getJson('/api/v1/ledgers')->assertForbidden();
        $this->as($tok)->withHeaders(['X-Company-Id' => $cid])->getJson('/api/v1/reports/balance-sheet')->assertForbidden();
        $this->as($tok)->postJson('/api/v1/companies', ['name' => 'X', 'state_code' => '27'])->assertForbidden();
        $this->as($tok)->getJson('/api/v1/admin/partners')->assertForbidden();
        $list = $this->as($tok)->getJson('/api/v1/partner/clients')->assertOk()->json('clients.0');
        $this->assertSame(['id', 'customer_code', 'company_name', 'owner_name', 'email', 'mobile', 'gstin', 'registered_on', 'plan', 'subscription_start', 'renewal_date', 'trial_ends_on', 'trial_extended', 'trial_extension_block', 'status', 'pending_subscription', 'partner_mapped_at'], array_keys($list));

        // trial extension: only after expiry, only once, exactly 3 days
        $this->as($tok)->postJson("/api/v1/partner/clients/{$tenant->id}/extend-trial")->assertStatus(422);
        $tenant->update(['trial_ends_at' => now()->subDay()]);
        $this->as($tok)->postJson("/api/v1/partner/clients/{$tenant->id}/extend-trial")->assertOk()->assertJsonPath('trial_extended', true);
        $this->assertSame(now()->addDays(3)->toDateString(), $tenant->fresh()->trial_ends_at->toDateString());
        $this->as($tok)->postJson("/api/v1/partner/clients/{$tenant->id}/extend-trial")->assertStatus(422);

        // payment received: commission 20% of 5000, held for 7 days
        $sub = $tenant->subscriptions()->first();
        $this->as($this->admin)->postJson("/api/v1/admin/subscriptions/{$sub->id}/paid", ['payment_ref' => 'UPI123'])->assertOk()->assertJsonPath('status', 'active');
        $this->assertSame('active', collect($this->as($tok)->getJson('/api/v1/partner/clients')->json('clients'))->firstWhere('company_name', 'Gupta Stores')['status']);
        $w = $this->as($tok)->getJson('/api/v1/partner/withdrawals')->json('wallet');
        $this->assertEquals(1000, $w['total_earned']);
        $this->assertEquals(1000, $w['pending']);
        $this->assertEquals(0, $w['available']);
        $this->as($tok)->postJson('/api/v1/partner/withdrawals')->assertStatus(422);

        $this->travel(8)->days();
        $w = $this->as($tok)->getJson('/api/v1/partner/withdrawals')->json('wallet');
        $this->assertEquals(1000, $w['available']);
        $wd = $this->as($tok)->postJson('/api/v1/partner/withdrawals')->assertCreated()->json();
        $this->assertEquals(1000, $wd['amount']);
        $w = $this->as($tok)->getJson('/api/v1/partner/withdrawals')->json('wallet');
        $this->assertFalse($w['can_withdraw']);
        $this->assertSame(now()->startOfMonth()->addMonth()->toDateString(), $w['next_eligible_on']);

        // admin pays it: needs a UTR
        $this->as($this->admin)->putJson("/api/v1/admin/withdrawals/{$wd['id']}", ['status' => 'paid'])->assertStatus(422);
        $this->as($this->admin)->putJson("/api/v1/admin/withdrawals/{$wd['id']}", ['status' => 'approved'])->assertOk();
        $this->as($this->admin)->putJson("/api/v1/admin/withdrawals/{$wd['id']}", ['status' => 'paid', 'payment_ref' => 'UTR999'])->assertOk()->assertJsonPath('status', 'paid');
        $this->assertEquals(1000, $this->as($tok)->getJson('/api/v1/partner/withdrawals')->json('wallet.paid'));

        // refund reverses the commission
        $this->as($this->admin)->postJson("/api/v1/admin/subscriptions/{$sub->id}/cancel", ['status' => 'refunded', 'note' => 'Customer asked'])->assertOk();
        $c = $this->as($tok)->getJson('/api/v1/partner/commissions')->assertOk()->json();
        $this->assertEquals(0, $c['wallet']['total_earned']);
        $this->assertSame('reversal', $c['entries'][0]['type']);

        // admin manual adjustment is logged
        $this->as($this->admin)->postJson('/api/v1/admin/commissions/adjust', ['partner_id' => $p->id, 'amount' => 250, 'note' => 'Diwali bonus'])->assertCreated();
        $this->assertTrue(PartnerActivity::where('action', 'commission_adjusted')->exists());

        // reports
        $this->as($tok)->getJson('/api/v1/partner/reports/commission?format=json')->assertOk()->assertJsonPath('title', 'Commission statement - '.$p->code);
        $this->as($tok)->get('/api/v1/partner/reports/customers')->assertOk()->assertHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        foreach (array_keys(PartnerReports::ADMIN) as $k) {
            $this->as($this->admin)->getJson("/api/v1/admin/partner-reports/{$k}?format=json")->assertOk();
        }
        $this->as($tok)->getJson('/api/v1/partner/dashboard')->assertOk();
        $this->as($tok)->getJson('/api/v1/partner/performance')->assertOk();
        $this->as($tok)->getJson('/api/v1/partner/leaderboard')->assertOk()->assertJsonPath('me.partner_id', $p->id);
        $this->as($tok)->get('/api/v1/partner/files/photo')->assertOk();
        $this->artisan('partners:daily')->assertSuccessful();
    }

    public function test_partners_are_isolated_and_agreement_updates_need_fresh_acceptance(): void
    {
        [$a, $pa] = $this->registerPartner('a@example.com', '9876500001', 'AAAAA1111A');
        [$b, $pb] = $this->registerPartner('b@example.com', '9876500002', 'BBBBB2222B');
        $this->postJson('/api/v1/partner/register', ['name' => 'X', 'mobile' => '9876500003', 'email' => 'c@example.com', 'password' => 'secret123', 'address' => 'x', 'city' => 'x', 'state_code' => '27', 'pincode' => '411001', 'pan' => 'AAAAA1111A', 'accepted' => []])->assertStatus(422);
        $this->activate($a, $pa);
        $this->activate($b, $pb);
        $plan = $this->as($this->admin)->postJson('/api/v1/admin/plans', ['name' => 'Yearly', 'price' => 3000, 'months' => 12, 'is_active' => true])->json();
        $this->as($a)->postJson('/api/v1/partner/clients', ['company_name' => 'A Client', 'owner_name' => 'A', 'mobile' => '9000000001', 'email' => 'ac@example.com', 'state_code' => '27', 'plan_id' => $plan['id'], 'periods' => 2])->assertCreated();
        $t = Tenant::where('name', 'A Client')->first();
        $sub = $t->subscriptions()->first();
        $this->assertEquals(6000, $sub->amount);
        $this->assertEquals(1080, $sub->gst_amount); // 18% GST on top
        $this->assertEquals(7080, $sub->total);
        $public = $this->getJson('/api/v1/plans')->assertOk()->json();
        $basic = collect($public)->firstWhere('name', 'ClearTally Basic');
        $this->assertEquals(2499, $basic['price']);
        $this->assertSame('₹2,499/- + GST', \App\Models\Plan::find($basic['id'])->price_label);
        $this->assertSame('₹1,00,000/- + GST', (new \App\Models\Plan(['price' => 100000]))->price_label);
        $this->assertSame(24, $t->subscriptions()->first()->months);

        $this->as($b)->getJson("/api/v1/partner/clients/{$t->id}")->assertNotFound();
        $this->as($b)->postJson("/api/v1/partner/clients/{$t->id}/extend-trial")->assertNotFound();
        $this->assertCount(0, $this->as($b)->getJson('/api/v1/partner/clients')->json('clients'));

        // admin re-maps the customer to B, with a reason
        $this->as($this->admin)->putJson("/api/v1/admin/customers/{$t->id}/partner", ['partner_id' => $pb->id])->assertStatus(422);
        $this->as($this->admin)->putJson("/api/v1/admin/customers/{$t->id}/partner", ['partner_id' => $pb->id, 'reason' => 'Customer request'])->assertOk();
        $this->assertCount(1, $this->as($b)->getJson('/api/v1/partner/clients')->json('clients'));
        $this->assertCount(0, $this->as($a)->getJson('/api/v1/partner/clients')->json('clients'));

        // new agreement version: partner must accept before adding clients
        $this->as($this->admin)->postJson('/api/v1/admin/legal/commission_policy', ['title' => 'Commission Policy', 'body' => 'New text', 'needs_fresh_acceptance' => true])->assertCreated()->assertJsonPath('version', 2);
        $this->as($a)->postJson('/api/v1/partner/clients', ['company_name' => 'A2', 'owner_name' => 'A', 'mobile' => '9000000002', 'email' => 'a2@example.com', 'state_code' => '27', 'plan_id' => $plan['id'], 'periods' => 1])->assertStatus(423);
        $legal = $this->as($a)->getJson('/api/v1/partner/legal')->json();
        $legal = $this->as($a)->getJson('/api/v1/partner/legal')->assertOk()->json();
        $this->as($a)->postJson('/api/v1/partner/legal/accept', ['accepted' => $legal['pending']])->assertOk();
        $this->as($a)->postJson('/api/v1/partner/clients', ['company_name' => 'A2', 'owner_name' => 'A', 'mobile' => '9000000002', 'email' => 'a2@example.com', 'state_code' => '27', 'plan_id' => $plan['id'], 'periods' => 1])->assertCreated();

        // suspended partner is locked out
        $this->as($this->admin)->putJson("/api/v1/admin/partners/{$pa->id}", ['status' => 'suspended', 'reason' => 'Test'])->assertOk();
        $this->as($a)->getJson('/api/v1/partner/clients')->assertForbidden();
        $this->postJson('/api/v1/auth/login', ['email' => 'a@example.com', 'password' => 'secret123'])->assertForbidden();

        // incentives
        $prog = $this->as($this->admin)->postJson('/api/v1/admin/incentives', ['title' => 'Thailand Trip 2027', 'starts_on' => now()->subMonth()->toDateString(), 'ends_on' => now()->addMonths(6)->toDateString(), 'target_amount' => 1000, 'min_customers' => 1, 'max_winners' => 1, 'status' => 'open'])->assertCreated()->json();
        $sub = $t->subscriptions()->first();
        $this->as($this->admin)->postJson("/api/v1/admin/subscriptions/{$sub->id}/paid")->assertOk();
        $st = collect($this->as($this->admin)->getJson('/api/v1/admin/incentives')->json('programs.0.standings'))->firstWhere('partner_id', $pb->id);
        $this->assertTrue($st['eligible']);
        $this->as($this->admin)->postJson("/api/v1/admin/incentives/{$prog['id']}/winners", ['partner_id' => $pb->id])->assertOk();
        $this->as($this->admin)->postJson("/api/v1/admin/incentives/{$prog['id']}/winners", ['partner_id' => $pa->id])->assertStatus(422);
        $this->assertTrue($this->as($b)->getJson('/api/v1/partner/incentives')->json('0.mine.winner'));
    }
}
