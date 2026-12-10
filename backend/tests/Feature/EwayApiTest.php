<?php

namespace Tests\Feature;

use App\Models\EwayAccount;
use App\Support\Gstin;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class EwayApiTest extends TestCase
{
    use RefreshDatabase;

    private string $token;

    private int $companyId;

    private function gstin(string $state, string $pan = 'AAPFU0939F'): string
    {
        $first = $state.$pan.'1Z';

        return $first.Gstin::checkDigit($first);
    }

    private function api(string $method, string $uri, array $data = [])
    {
        return $this->withHeaders(['Authorization' => "Bearer {$this->token}", 'X-Company-Id' => $this->companyId])
            ->json($method, "/api/v1/{$uri}", $data);
    }

    protected function setUp(): void
    {
        parent::setUp();
        $res = $this->postJson('/api/v1/auth/register', [
            'name' => 'Ravi', 'email' => 'ravi@example.com', 'password' => 'secret123',
            'business_name' => 'Ravi Traders', 'gstin' => $this->gstin('27'),
        ])->assertCreated();
        $this->token = $res->json('token');
        $this->companyId = $res->json('company_id');
        $this->api('PUT', 'company', ['name' => 'Ravi Traders', 'state_code' => '27', 'gstin' => $this->gstin('27'),
            'address' => '1 Station Road', 'city' => 'Pune', 'pincode' => '411002'])->assertOk();
    }

    private function bill(): array
    {
        $party = $this->api('POST', 'ledgers', ['name' => 'Asha Stores', 'type' => 'party', 'party_kind' => 'customer', 'gstin' => $this->gstin('27', 'ABCDE1234F'),
            'address' => '12 MG Road', 'city' => 'Pune', 'pincode' => '411001', 'state_code' => '27'])->assertCreated()->json('id');

        return $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => now()->toDateString(), 'party_ledger_id' => $party,
            'items' => [['description' => 'Quick lime', 'hsn_sac' => '25221000', 'unit' => 'MTS', 'qty' => 2, 'rate' => 50000, 'gst_rate' => 5]]])->assertCreated()->json();
    }

    public function test_credentials_are_encrypted_and_masked(): void
    {
        $this->api('PUT', 'eway-settings', ['provider' => 'test', 'username' => 'ravi_api', 'password' => 'wrong'])
            ->assertOk()->assertJsonPath('ok', false)->assertJsonPath('message', 'Invalid username or password (test).');
        $r = $this->api('PUT', 'eway-settings', ['provider' => 'test', 'password' => 'S3cret!'])->assertOk();
        $r->assertJsonPath('ok', true)->assertJsonPath('account.username', 'ra••••••')->assertJsonPath('account.password_set', true);
        $this->assertStringNotContainsString('S3cret', $r->getContent());
        $this->assertStringNotContainsString('ravi_api', $this->api('GET', 'eway-settings')->getContent());

        $row = DB::table('eway_accounts')->first();
        $this->assertStringNotContainsString('S3cret', $row->password);
        $this->assertStringNotContainsString('ravi_api', $row->username);
        $this->assertSame('S3cret!', EwayAccount::withoutGlobalScopes()->first()->password);
    }

    public function test_generate_once_cancel_and_status(): void
    {
        $v = $this->bill();
        $this->api('POST', "vouchers/{$v['id']}/eway/generate", ['vehicle_no' => 'MH12AB1234'])
            ->assertUnprocessable()->assertJsonPath('message', 'Set up the e-way bill API in Settings first.');
        $this->api('PUT', 'eway-settings', ['provider' => 'test', 'username' => 'ravi_api', 'password' => 'x'])->assertJsonPath('ok', true);

        // missing vehicle: clear error, nothing saved, logged
        $this->api('POST', "vouchers/{$v['id']}/eway/generate", [])->assertUnprocessable()
            ->assertJsonPath('message', fn ($m) => str_contains($m, 'vehicle no'));

        $meta = $this->api('POST', "vouchers/{$v['id']}/eway/generate", ['vehicle_no' => 'mh 12 ab 1234', 'distance_km' => 150])->assertOk()->json('meta');
        $no = $meta['eway']['ewb_no'];
        $this->assertMatchesRegularExpression('/^\d{12}$/', $no);
        $this->assertSame('ACT', $meta['eway']['status']);
        $this->assertSame('MH12AB1234', $meta['eway']['vehicle_no']);
        $this->assertSame(now()->toDateString(), $meta['eway']['ewb_date']);
        $this->assertTrue($meta['eway_log'][0]['ok']);
        $this->assertFalse($meta['eway_log'][1]['ok']);

        // second click: refused, same number kept
        $this->api('POST', "vouchers/{$v['id']}/eway/generate", ['vehicle_no' => 'MH12AB1234'])->assertUnprocessable()
            ->assertJsonPath('message', "This bill already has e-way bill {$no}.");

        // retry after a lost answer (number not saved here): the existing one is picked up, not a new one
        $m = $this->api('GET', "vouchers/{$v['id']}")->json('meta');
        unset($m['eway']['ewb_no']);
        DB::table('vouchers')->where('id', $v['id'])->update(['meta' => json_encode($m)]);
        $this->assertSame($no, $this->api('POST', "vouchers/{$v['id']}/eway/generate", ['vehicle_no' => 'MH12AB1234'])->assertOk()->json('meta.eway.ewb_no'));

        $this->assertSame('ACT', $this->api('GET', "vouchers/{$v['id']}/eway/status")->assertOk()->json('meta.eway.status'));
        $this->api('POST', "vouchers/{$v['id']}/eway/cancel", ['reason' => 2])->assertUnprocessable();
        $this->assertSame('CNL', $this->api('POST', "vouchers/{$v['id']}/eway/cancel", ['reason' => 2, 'remark' => 'Order cancelled'])->assertOk()->json('meta.eway.status'));

        // after a cancel, a new one can be made (not the cancelled one again)
        $again = $this->api('POST', "vouchers/{$v['id']}/eway/generate", ['vehicle_no' => 'MH12AB9999'])->assertOk()->json('meta.eway');
        $this->assertNotSame($no, $again['ewb_no']);
        $this->assertSame('ACT', $again['status']);
    }
}
