<?php

namespace Tests\Feature;

use App\Models\PlatformSetting;
use App\Models\Tenant;
use App\Support\PlanAccess;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Tests\TestCase;

class CompanySettingsTest extends TestCase
{
    use RefreshDatabase;

    public function test_invoice_terms_are_saved_and_printed(): void
    {
        $r = $this->postJson('/api/v1/auth/register', ['name' => 'O', 'email' => 'terms@example.com', 'password' => 'secret123', 'business_name' => 'Terms Co', 'state_code' => '27'])->assertCreated()->json();
        $h = ['Authorization' => "Bearer {$r['token']}", 'X-Company-Id' => $r['company_id']];
        $this->withHeaders($h)->putJson('/api/v1/company', ['name' => 'Terms Co', 'state_code' => '27', 'settings' => ['upi_id' => 'shop@upi']])->assertOk();
        $this->withHeaders($h)->putJson('/api/v1/company', ['name' => 'Terms Co', 'state_code' => '27', 'settings' => ['invoice_terms' => "No returns.\nPay in 7 days."]])->assertOk();
        $s = $this->withHeaders($h)->getJson('/api/v1/company')->json('company.settings');
        $this->assertSame("No returns.\nPay in 7 days.", $s['invoice_terms']);
        $this->assertSame('shop@upi', $s['upi_id']); // a later save keeps what it did not send
    }

    public function test_company_password_and_read_only_after_plan_ends(): void
    {
        $r = $this->postJson('/api/v1/auth/register', ['name' => 'O', 'email' => 'lock@example.com', 'password' => 'secret123', 'business_name' => 'Lock Co', 'state_code' => '27'])->assertCreated()->json();
        $h = ['Authorization' => "Bearer {$r['token']}", 'X-Company-Id' => $r['company_id']];
        $this->withHeaders($h)->putJson('/api/v1/company/lock', ['enabled' => true, 'password' => '4321'])->assertOk();
        $this->assertTrue($this->withHeaders($h)->getJson('/api/v1/company')->assertOk()->json('company.has_password')); // the one who set it stays in
        $this->assertArrayNotHasKey('open_password', $this->withHeaders($h)->getJson('/api/v1/company')->json('company'));

        Cache::flush(); // a new session
        $this->withHeaders($h)->getJson('/api/v1/reports/dashboard')->assertStatus(423)->assertJson(['company_locked' => true]);
        $this->withHeaders($h)->postJson("/api/v1/companies/{$r['company_id']}/unlock", ['password' => 'nope'])->assertStatus(422);
        $this->withHeaders($h)->postJson("/api/v1/companies/{$r['company_id']}/unlock", ['password' => '4321'])->assertOk();
        $this->withHeaders($h)->getJson('/api/v1/reports/dashboard')->assertOk();
        // switching company closes it again: it asks every time it is opened
        $this->withHeaders($h)->postJson('/api/v1/companies/relock')->assertOk();
        $this->withHeaders($h)->getJson('/api/v1/reports/dashboard')->assertStatus(423);
        $this->withHeaders($h)->postJson("/api/v1/companies/{$r['company_id']}/unlock", ['password' => '4321'])->assertOk();

        // trial over + master admin switched the stop on: reading works, saving does not
        Tenant::query()->update(['trial_ends_at' => now()->subDay()]);
        PlatformSetting::put(PlanAccess::LOCK_SETTING, '1');
        $this->withHeaders($h)->getJson('/api/v1/reports/dashboard')->assertOk();
        $this->withHeaders($h)->postJson('/api/v1/ledgers', ['name' => 'X'])->assertStatus(402)->assertJson(['plan_expired' => true]);
        $plan = $this->withHeaders($h)->getJson('/api/v1/my-plan')->assertOk()->json();
        $this->assertSame('expired', $plan['status']);
        $this->assertTrue($plan['read_only']);
        $this->assertCount(3, $plan['plans']);
    }

    public function test_raw_material_saves_what_it_makes(): void
    {
        $r = $this->postJson('/api/v1/auth/register', ['name' => 'O', 'email' => 'raw@example.com', 'password' => 'secret123', 'business_name' => 'Raw Co', 'state_code' => '27'])->assertCreated()->json();
        $h = ['Authorization' => "Bearer {$r['token']}", 'X-Company-Id' => $r['company_id']];
        $sw = $this->withHeaders($h)->postJson('/api/v1/items', ['name' => 'Sandwich', 'type' => 'goods', 'gst_rate' => 5, 'item_kind' => 'finished'])->assertCreated()->json('id');
        $br = $this->withHeaders($h)->postJson('/api/v1/items', ['name' => 'Bread', 'type' => 'goods', 'gst_rate' => 0, 'item_kind' => 'raw', 'makes_item_id' => $sw, 'makes_qty' => 10])->assertCreated()->json('id');
        $item = $this->withHeaders($h)->getJson("/api/v1/items/$br")->assertOk()->json();
        $this->assertSame('raw', $item['item_kind']);
        $this->assertSame($sw, $item['makes_item_id']);
        $this->assertEquals(10, $item['makes_qty']);
        $this->withHeaders($h)->postJson('/api/v1/items', ['name' => 'Bad', 'type' => 'goods', 'gst_rate' => 0, 'item_kind' => 'raw', 'makes_item_id' => 999999, 'makes_qty' => 2])->assertStatus(422);
    }
}
