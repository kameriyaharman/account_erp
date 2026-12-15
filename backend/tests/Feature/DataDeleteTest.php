<?php

namespace Tests\Feature;

use App\Models\Company;
use App\Models\LedgerEntry;
use App\Models\User;
use App\Models\Voucher;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Tests\TestCase;

class DataDeleteTest extends TestCase
{
    use RefreshDatabase;

    private array $h;

    private int $companyId;

    protected function setUp(): void
    {
        parent::setUp();
        $r = $this->postJson('/api/v1/auth/register', ['name' => 'O', 'email' => 'del@example.com', 'password' => 'secret123', 'business_name' => 'Del Co', 'state_code' => '27'])->assertCreated()->json();
        $this->h = ['Authorization' => "Bearer {$r['token']}", 'X-Company-Id' => $r['company_id']];
        $this->companyId = $r['company_id'];
    }

    private function api(string $m, string $uri, array $d = [])
    {
        return $this->withHeaders($this->h)->json($m, "/api/v1/$uri", $d);
    }

    /** ask for the code and let the 20 seconds pass */
    private function code(): string
    {
        $code = $this->api('GET', 'delete-code')->assertOk()->json('code');
        $key = 'delete-code:'.User::where('email', 'del@example.com')->value('id').':'.$this->companyId;
        Cache::put($key, ['code' => $code, 'at' => now()->timestamp - 25], 600);

        return $code;
    }

    private function sale(int $party): int
    {
        $item = $this->api('POST', 'items', ['name' => 'Box '.uniqid(), 'type' => 'goods', 'gst_rate' => 18, 'opening_qty' => 10, 'opening_value' => 100])->json('id');

        return $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => now()->toDateString(), 'party_ledger_id' => $party, 'items' => [['item_id' => $item, 'qty' => 1, 'rate' => 100]]])->assertCreated()->json('id');
    }

    public function test_party_with_entries_is_removed_after_code_and_wait_and_admin_can_restore(): void
    {
        $party = $this->api('POST', 'ledgers', ['name' => 'Gone Mart', 'type' => 'party', 'party_kind' => 'customer'])->json('id');
        $v = $this->sale($party);
        $total = $this->api('GET', "vouchers/$v")->json('total');

        $code = $this->api('GET', 'delete-code')->json('code');
        $this->api('POST', "ledgers/$party/remove-all", ['code' => $code])->assertStatus(422); // countdown not over
        $this->api('POST', "ledgers/$party/remove-all", ['code' => 'WRONG'])->assertStatus(422);
        $this->api('POST', "ledgers/$party/remove-all", ['code' => $this->code()])->assertOk();
        $this->api('GET', "ledgers/$party")->assertNotFound();
        $this->api('GET', "vouchers/$v")->assertNotFound();

        $admin = User::factory()->create(['is_super_admin' => true]);
        $list = $this->actingAs($admin)->getJson('/api/v1/admin/deleted')->assertOk()->json();
        $this->assertSame('party', $list[0]['kind']);
        $this->actingAs($admin)->postJson("/api/v1/admin/deleted/{$list[0]['id']}/restore")->assertOk();
        $this->app['auth']->forgetGuards();
        $this->api('GET', "vouchers/$v")->assertOk()->assertJsonPath('total', $total);
        $this->assertGreaterThan(1, LedgerEntry::where('voucher_id', $v)->count());
    }

    public function test_wipe_entries_needs_company_password_when_set_and_keeps_masters(): void
    {
        $party = $this->api('POST', 'ledgers', ['name' => 'Keep Mart', 'type' => 'party', 'party_kind' => 'customer'])->json('id');
        $this->sale($party);
        $this->api('PUT', 'company/lock', ['enabled' => true, 'password' => '9999'])->assertOk();

        $this->api('POST', 'company/wipe', ['mode' => 'entries', 'code' => $this->code()])->assertStatus(422)->assertJsonValidationErrors('password');
        $this->api('POST', 'company/wipe', ['mode' => 'entries', 'code' => $this->code(), 'password' => '9999'])->assertOk();
        $this->assertSame(0, Voucher::withoutGlobalScopes()->where('company_id', $this->companyId)->count());
        $this->api('GET', "ledgers/$party")->assertOk();
    }

    public function test_whole_company_delete_and_restore(): void
    {
        $party = $this->api('POST', 'ledgers', ['name' => 'Co Mart', 'type' => 'party', 'party_kind' => 'customer'])->json('id');
        $this->sale($party);
        $this->api('POST', 'company/wipe', ['mode' => 'company', 'code' => $this->code()])->assertOk();
        $this->assertNull(Company::withoutGlobalScopes()->find($this->companyId));

        $admin = User::factory()->create(['is_super_admin' => true]);
        $id = $this->actingAs($admin)->getJson('/api/v1/admin/deleted')->json('0.id');
        $this->actingAs($admin)->postJson("/api/v1/admin/deleted/$id/restore")->assertOk();
        $this->app['auth']->forgetGuards();
        $this->api('GET', "ledgers/$party")->assertOk();
        $this->assertSame(1, Voucher::withoutGlobalScopes()->where('company_id', $this->companyId)->count());
    }

    public function test_client_support_ticket_is_saved_for_admin(): void
    {
        $this->api('POST', 'support', ['subject' => 'GST help', 'message' => 'GSTR-1 total looks wrong', 'contact' => '98xxxxxx10'])->assertCreated();
        $this->assertSame('support@cleartally.in', $this->api('GET', 'support')->json('email'));
        $admin = User::factory()->create(['is_super_admin' => true]);
        $t = $this->actingAs($admin)->getJson('/api/v1/admin/support')->assertOk()->json('0');
        $this->assertSame('GST help', $t['subject']);
        $this->assertSame('Del Co', $t['company']);
        $this->actingAs($admin)->putJson("/api/v1/admin/support/{$t['id']}", ['reply' => 'Fixed', 'status' => 'answered'])->assertOk();
    }
    public function test_master_admin_deletes_a_whole_test_account_and_can_put_it_back(): void
    {
        $party = $this->api('POST', 'ledgers', ['name' => 'QA Mart', 'type' => 'party', 'party_kind' => 'customer'])->json('id');
        $this->sale($party);
        $tenantId = User::where('email', 'del@example.com')->value('tenant_id');

        $boss = User::factory()->create(['is_super_admin' => true]);
        $admin = fn (string $uri, array $d = []) => $this->actingAs($boss)->postJson("/api/v1/$uri", $d);
        $other = User::factory()->create(['email' => 'demo@cleartally.in', 'tenant_id' => \App\Models\Tenant::create(['name' => 'Demo'])->id]);

        $admin("admin/tenants/$tenantId/delete", ['confirm' => 'wrong@example.com'])->assertStatus(422);
        $admin("admin/tenants/{$other->tenant_id}/delete", ['confirm' => 'demo@cleartally.in'])->assertStatus(422);
        $admin("admin/tenants/$tenantId/delete", ['confirm' => 'DEL@example.com'])->assertOk();

        $this->assertDatabaseMissing('tenants', ['id' => $tenantId]);
        $this->assertDatabaseMissing('users', ['email' => 'del@example.com']);
        $this->assertSame(0, Company::where('id', $this->companyId)->withoutGlobalScopes()->count());
        $this->assertSame(0, Voucher::withoutGlobalScopes()->where('company_id', $this->companyId)->count());

        $backup = $this->actingAs($boss)->getJson('/api/v1/admin/deleted')->assertOk()->json('0');
        $this->assertStringContainsString('del@example.com', $backup['label']);
        $admin("admin/deleted/{$backup['id']}/restore")->assertOk();
        $this->assertDatabaseHas('users', ['email' => 'del@example.com', 'tenant_id' => $tenantId]);
        $this->assertSame(1, Voucher::withoutGlobalScopes()->where('company_id', $this->companyId)->count());
    }
}
