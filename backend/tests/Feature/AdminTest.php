<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class AdminTest extends TestCase
{
    use RefreshDatabase;

    private function signup(string $email, string $business): array
    {
        $r = $this->postJson('/api/v1/auth/register', ['name' => 'Owner', 'email' => $email, 'password' => 'secret123', 'business_name' => $business, 'state_code' => '27'])->assertCreated();

        return [$r->json('token'), $r->json('company_id')];
    }

    public function test_master_admin_sees_all_accounts_and_can_suspend(): void
    {
        [$boss] = $this->signup('boss@example.com', 'Boss Co');
        [$tok, $cid] = $this->signup('ravi@example.com', 'Ravi Traders');
        $this->withToken($tok)->withHeaders(['X-Company-Id' => $cid])->postJson('/api/v1/companies', ['name' => 'Ravi Second', 'state_code' => '27']);

        $this->withToken($tok)->getJson('/api/v1/admin/overview')->assertForbidden();
        $this->artisan('admin:grant', ['email' => 'boss@example.com'])->assertSuccessful();
        $this->assertTrue(User::where('email', 'boss@example.com')->first()->is_super_admin);

        $this->app['auth']->forgetGuards();
        $o = $this->withToken($boss)->getJson('/api/v1/admin/overview')->assertOk()->json();
        $this->assertSame(2, $o['totals']['accounts']);
        $ravi = collect($o['accounts'])->firstWhere('name', 'Ravi Traders');
        $this->assertGreaterThanOrEqual(1, $ravi['company_count']);
        $this->assertSame('ravi@example.com', $ravi['owner']['email']);

        $this->withToken($boss)->putJson("/api/v1/admin/tenants/{$ravi['id']}", ['status' => 'suspended'])->assertOk();
        $this->app['auth']->forgetGuards();
        $this->withToken($tok)->withHeaders(['X-Company-Id' => $cid])->getJson('/api/v1/ledgers')->assertStatus(402);

        $this->app['auth']->forgetGuards();
        $this->withToken($tok)->putJson('/api/v1/auth/password', ['current_password' => 'wrong', 'password' => 'newpass123', 'password_confirmation' => 'newpass123'])->assertStatus(422);
        $this->withToken($tok)->putJson('/api/v1/auth/password', ['current_password' => 'secret123', 'password' => 'newpass123', 'password_confirmation' => 'newpass123'])->assertOk();
        $this->postJson('/api/v1/auth/login', ['email' => 'ravi@example.com', 'password' => 'newpass123'])->assertOk();

        config(['app.super_admins' => ['ravi@example.com']]);
        $this->assertTrue(User::where('email', 'ravi@example.com')->first()->is_super_admin);
    }

    public function test_master_admin_can_open_a_users_books(): void
    {
        [$boss] = $this->signup('boss@example.com', 'Boss Co');
        [$tok, $cid] = $this->signup('ravi@example.com', 'Ravi Traders');
        $ravi = User::where('email', 'ravi@example.com')->first();

        $this->withToken($tok)->postJson("/api/v1/admin/users/{$ravi->id}/impersonate")->assertForbidden();
        $this->artisan('admin:grant', ['email' => 'boss@example.com'])->assertSuccessful();
        $this->app['auth']->forgetGuards();
        $r = $this->withToken($boss)->postJson("/api/v1/admin/users/{$ravi->id}/impersonate")->assertOk()->json();
        $this->assertSame('ravi@example.com', $r['user']['email']);
        $this->assertSame($cid, $r['companies'][0]['id']);
        $boss_id = User::where('email', 'boss@example.com')->first()->id;
        $this->withToken($boss)->postJson("/api/v1/admin/users/{$boss_id}/impersonate")->assertStatus(422);

        $this->app['auth']->forgetGuards();
        $this->withToken($r['token'])->withHeaders(['X-Company-Id' => $cid])->getJson('/api/v1/ledgers')->assertOk();
        $this->withToken($r['token'])->getJson('/api/v1/auth/me')->assertJsonPath('user.email', 'ravi@example.com');
        $this->withToken($r['token'])->putJson('/api/v1/auth/password', ['current_password' => 'secret123', 'password' => 'newpass123', 'password_confirmation' => 'newpass123'])->assertForbidden();
        $this->withToken($r['token'])->getJson('/api/v1/admin/overview')->assertForbidden();
    }
}
