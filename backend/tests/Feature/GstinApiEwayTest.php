<?php

namespace Tests\Feature;

use App\Models\ApiCall;
use App\Models\User;
use App\Models\Voucher;
use App\Services\EInvoiceJson;
use App\Services\Eway\EwayException;
use App\Services\Eway\EwayService;
use App\Support\Gstin;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class GstinApiEwayTest extends TestCase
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
        Http::preventStrayRequests();
        $res = $this->postJson('/api/v1/auth/register', [
            'name' => 'Ravi', 'email' => 'ravi@example.com', 'password' => 'secret123',
            'business_name' => 'Ravi Traders', 'gstin' => $this->gstin('27'),
        ])->assertCreated();
        $this->token = $res->json('token');
        $this->companyId = $res->json('company_id');
        $this->api('PUT', 'company', ['name' => 'Ravi Traders', 'state_code' => '27', 'gstin' => $this->gstin('27'),
            'address' => '1 Station Road', 'city' => 'Pune', 'pincode' => '411002'])->assertOk();
    }

    private ?int $party = null;

    private function bill(): array
    {
        $party = $this->party ??= $this->api('POST', 'ledgers', ['name' => 'Asha Stores', 'type' => 'party', 'party_kind' => 'customer', 'gstin' => $this->gstin('27', 'ABCDE1234F'),
            'address' => '12 MG Road', 'city' => 'Pune', 'pincode' => '411001', 'state_code' => '27'])->assertCreated()->json('id');

        return $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => now()->toDateString(), 'party_ledger_id' => $party,
            'items' => [['description' => 'Quick lime', 'hsn_sac' => '25221000', 'unit' => 'MTS', 'qty' => 2, 'rate' => 50000, 'gst_rate' => 5]]])->assertCreated()->json();
    }

    private function admin()
    {
        $u = User::create(['name' => 'Boss', 'email' => 'boss@example.com', 'password' => bcrypt('secret123')]);
        $u->forceFill(['is_super_admin' => true])->save();

        return $u->createToken('t')->plainTextToken;
    }

    public function test_einvoice_with_eway_in_one_call_cancel_and_usage(): void
    {
        $admin = $this->admin();
        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => "Bearer {$admin}"])->putJson('/api/v1/admin/api-settings', ['key' => 'gak_test_123456', 'test_mode' => false])->assertOk();
        $this->app['auth']->forgetGuards();

        // only e-invoice switched on: the e-way login is not needed
        $this->api('PUT', 'eway-settings', ['provider' => 'gstinapi', 'extra' => ['use_eway' => '0', 'use_einvoice' => '1']])->assertOk()->assertJsonPath('ok', false);
        $this->api('PUT', 'eway-settings', ['provider' => 'gstinapi', 'extra' => ['einv_username' => 'ravi_einv', 'einv_password' => 'Pass9876']])
            ->assertOk()->assertJsonPath('ok', true)->assertJsonPath('account.extra.einv_password', 'saved');
        $this->assertSame(['eway' => false, 'einvoice' => true], $this->api('GET', 'eway-settings')->json('switches'));
        $v = $this->bill();

        Http::fake([
            'gstinapi.in/v1/einvoice/cancel' => Http::response(['success' => true, 'credits_remaining' => 92]),
            'gstinapi.in/v1/einvoice' => Http::response(['success' => true, 'irn' => str_repeat('ab', 32), 'ack_no' => '112610000012345', 'ack_date' => '2026-12-11 10:15:00',
                'signed_qr_code' => 'x.y.z', 'ewaybill_no' => '351234567890', 'ewaybill_date' => '11/12/2026 10:16:00 AM', 'ewaybill_valid_upto' => '12/12/2026 11:59:00 PM', 'credits_remaining' => 94]),
        ]);
        $this->api('POST', "vouchers/{$v['id']}/einvoice/generate", ['with_eway' => true])->assertStatus(422)->assertJsonPath('message', 'For the e-way bill, enter the vehicle no. or the transporter ID.');
        $meta = $this->api('POST', "vouchers/{$v['id']}/einvoice/generate", ['with_eway' => true, 'vehicle_no' => 'mh12 ab 1234'])->assertOk()->json('meta');
        $this->assertSame(str_repeat('ab', 32), $meta['einvoice']['irn']);
        $this->assertSame('2026-12-11', $meta['einvoice']['ack_date']);
        $this->assertSame('351234567890', $meta['eway']['ewb_no']);
        Http::assertSent(fn ($r) => str_ends_with($r->url(), '/v1/einvoice') && $r['einv_username'] === 'ravi_einv' && $r['payload']['EwbDtls']['VehNo'] === 'MH12AB1234' && $r['payload']['DocDtls']['No'] === $v['number']);
        // a second press never makes a second IRN
        $this->api('POST', "vouchers/{$v['id']}/einvoice/generate", [])->assertStatus(422);

        $meta = $this->api('POST', "vouchers/{$v['id']}/einvoice/cancel", ['reason' => 2, 'remark' => 'Order cancelled'])->assertOk()->json('meta');
        $this->assertSame('CNL', $meta['einvoice']['status']);
        $this->assertSame('CNL', $meta['eway']['status']);

        $this->app['auth']->forgetGuards();
        $u = $this->withHeaders(['Authorization' => "Bearer {$admin}"])->getJson('/api/v1/admin/api-usage')->assertOk()->json();
        $this->assertSame(1, $u['totals']['einvoices']);
        $this->assertSame(1, $u['totals']['cancelled']);
        $this->assertSame(5, $u['totals']['credits']);
        $this->assertSame(92, $u['credits_remaining']);
    }

    public function test_portal_distance_is_saved_and_an_error_object_never_gives_server_error(): void
    {
        $admin = $this->admin();
        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => "Bearer {$admin}"])->putJson('/api/v1/admin/api-settings', ['key' => 'gak_test_123456', 'test_mode' => false])->assertOk();
        $this->app['auth']->forgetGuards();
        $this->api('PUT', 'eway-settings', ['provider' => 'gstinapi', 'extra' => ['use_einvoice' => '1', 'einv_username' => 'u1', 'einv_password' => 'p1']])->assertOk();

        // empty km goes as 0: the portal works out its own PIN-to-PIN figure and the bill keeps that one
        $v = $this->bill();
        Http::fake(['gstinapi.in/v1/einvoice' => Http::sequence()->push(['success' => true, 'irn' => str_repeat('d4', 32), 'ack_no' => '1', 'ack_date' => '2026-12-14 11:50:00',
            'ewaybill_no' => '381234567890', 'ewaybill_date' => '14/12/2026 11:51:00 AM', 'ewaybill_valid_upto' => '24/12/2026 11:59:00 PM',
            'InfoDtls' => [['InfCd' => 'EWBPPD', 'Desc' => 'Pin-Pin calc distance: 1835KM']]])
            ->push(['success' => true, 'irn' => str_repeat('e5', 32), 'ack_no' => '2', 'ack_date' => '2026-12-14 11:52:00',
                'ewaybill_error' => ['code' => '702', 'message' => 'The distance between the pincodes given is too high']])]);
        $meta = $this->api('POST', "vouchers/{$v['id']}/einvoice/generate", ['with_eway' => true, 'vehicle_no' => 'RJ50GB2922', 'distance_km' => null, 'lr_no' => '683'])->assertOk()->json('meta');
        Http::assertSent(fn ($r) => $r['payload']['EwbDtls']['Distance'] === 0);
        $this->assertSame(1835, $meta['eway']['distance_km']);
        $this->assertSame('portal', $meta['eway']['distance_from']);

        // the e-way bill part refused with an error object (not text): IRN saved, reason shown, no "Server Error"
        $v = $this->bill();
        $meta = $this->api('POST', "vouchers/{$v['id']}/einvoice/generate", ['with_eway' => true, 'vehicle_no' => 'RJ50GB2922', 'distance_km' => 3000])->assertOk()->json('meta');
        $this->assertSame(str_repeat('e5', 32), $meta['einvoice']['irn']);
        $this->assertStringContainsString('distance between the pincodes given is too high (code 702)', $meta['eway_log'][0]['message']);
        $this->assertStringContainsString('too high', ApiCall::where('action', 'einvoice')->latest('id')->first()->message);
    }

    public function test_an_unexpected_failure_is_shown_in_words_not_server_error(): void
    {
        $admin = $this->admin();
        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => "Bearer {$admin}"])->putJson('/api/v1/admin/api-settings', ['key' => 'gak_test_123456', 'test_mode' => false])->assertOk();
        $this->app['auth']->forgetGuards();
        $this->api('PUT', 'eway-settings', ['provider' => 'gstinapi', 'extra' => ['use_einvoice' => '1', 'einv_username' => 'u1', 'einv_password' => 'p1']])->assertOk();
        $v = $this->bill();
        $this->mock(EInvoiceJson::class, fn ($m) => $m->shouldReceive('einvoice')->andThrow(new \RuntimeException('boom')));
        $res = $this->api('POST', "vouchers/{$v['id']}/einvoice/generate", ['with_eway' => true, 'vehicle_no' => 'RJ50GB2922'])->assertStatus(422);
        $this->assertStringContainsString('Something went wrong on our side (boom)', $res->json('message'));
        $this->assertStringContainsString('boom', Voucher::find($v['id'])->meta['eway_log'][0]['message']);
    }

    public function test_einvoice_already_made_on_portal_is_fetched_and_saved(): void
    {
        $admin = $this->admin();
        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => "Bearer {$admin}"])->putJson('/api/v1/admin/api-settings', ['key' => 'gak_test_123456', 'test_mode' => false])->assertOk();
        $this->app['auth']->forgetGuards();
        $this->api('PUT', 'eway-settings', ['provider' => 'gstinapi', 'extra' => ['use_eway' => '0', 'use_einvoice' => '1', 'einv_username' => 'u1', 'einv_password' => 'p1']])->assertOk();
        $v = $this->bill();
        $irn = str_repeat('c3', 32);
        // a signed QR (JWT) whose data carries the IRN and ack: nothing else in the answer
        $jwt = 'eyJhbGciOiJSUzI1NiJ9.'.rtrim(strtr(base64_encode(json_encode(['data' => json_encode(['Irn' => $irn, 'AckNo' => 152628225002630, 'AckDt' => '2026-12-11 23:47:00'])])), '+/', '-_'), '=').'.sig';
        Http::fake(['gstinapi.in/v1/einvoice' => Http::response(['success' => false, 'code' => '2150', 'error' => 'Duplicate IRN',
            'result' => ['InfoDtls' => [['InfCd' => 'DUPIRN', 'Desc' => ['Irn' => $irn, 'AckNo' => 152628225002630, 'AckDt' => '2026-12-11 23:47:00']]]], 'SignedQRCode' => $jwt], 400)]);
        $meta = $this->api('POST', "vouchers/{$v['id']}/einvoice/generate", [])->assertOk()->json('meta');
        $this->assertSame($irn, $meta['einvoice']['irn']);
        $this->assertSame('152628225002630', $meta['einvoice']['ack_no']);
        $this->assertSame('2026-12-11', $meta['einvoice']['ack_date']);
        $this->assertSame($jwt, $meta['einvoice']['signed_qr']);
        $this->assertSame(0, (int) ApiCall::sum('credits'));

        // QR missing on a saved IRN: bring it from the portal by IRN
        $meta = $this->api('GET', "vouchers/{$v['id']}")->json('meta');
        $meta['einvoice']['signed_qr'] = null;
        Voucher::find($v['id'])->update(['meta' => $meta]);
        Http::fake(['gstinapi.in/v1/einvoice/details' => Http::response(['success' => true, 'data' => ['Irn' => $irn, 'SignedQRCode' => $jwt]])]);
        $meta = $this->api('POST', "vouchers/{$v['id']}/einvoice/sync")->assertOk()->json('meta');
        $this->assertSame($jwt, $meta['einvoice']['signed_qr']);
        Http::assertSent(fn ($r) => str_ends_with($r->url(), '/v1/einvoice/details') && $r['irn'] === $irn);
    }

    public function test_master_admin_key_generate_cancel_and_usage(): void
    {
        $admin = $this->admin();
        // a normal user cannot see or change the key
        $this->api('GET', 'admin/api-usage')->assertForbidden();
        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => "Bearer {$admin}"])->putJson('/api/v1/admin/api-settings', ['key' => 'gak_test_123456', 'test_mode' => false])
            ->assertOk()->assertJsonPath('key_set', true)->assertJsonPath('key_hint', 'gak_••••3456');
        $this->assertStringNotContainsString('gak_test_123456', (string) DB::table('platform_settings')->value('value'));
        $this->app['auth']->forgetGuards();

        $this->api('PUT', 'eway-settings', ['provider' => 'gstinapi', 'username' => 'ravi_cis', 'password' => 'Pass1234'])->assertOk()->assertJsonPath('ok', true);
        $v = $this->bill();

        Http::fake([
            'gstinapi.in/v1/ewaybill' => Http::sequence()
                ->push(['success' => false, 'error' => 'Invalid login credentials', 'code' => '108'], 400)
                ->push(['success' => true, 'ewaybill_no' => '351000000123', 'ewaybill_date' => '11/12/2026 10:30:00 AM', 'valid_upto' => '12/12/2026 11:59:00 PM', 'already_existed' => false, 'credits_remaining' => 197]),
            'gstinapi.in/v1/ewaybill/cancel' => Http::response(['success' => true, 'ewaybill_no' => '351000000123', 'cancel_date' => '11/12/2026', 'credits_remaining' => 195]),
            'gstinapi.in/v1/ewaybill/details' => Http::response(['success' => true, 'details' => ['status' => 'ACT', 'validUpto' => '12/12/2026 11:59:00 PM', 'actualDist' => 412]]),
        ]);
        $this->api('POST', "vouchers/{$v['id']}/eway/generate", ['vehicle_no' => 'MH12AB1234'])
            ->assertUnprocessable()->assertJsonPath('message', fn ($m) => str_contains($m, 'code 108'));
        $this->api('POST', "vouchers/{$v['id']}/eway/generate", ['vehicle_no' => 'MH12AB1234'])->assertOk()->assertJsonPath('meta.eway.ewb_no', '351000000123');
        Http::assertSent(fn ($r) => $r->url() === 'https://gstinapi.in/v1/ewaybill' && $r->header('x-api-key')[0] === 'gak_test_123456'
            && $r['gstin_username'] === 'ravi_cis' && $r['payload']['docNo'] === $v['number'] && ! isset($r['test_mode'])
            // API field names, not the bulk-upload file's (NIC errors 614, 371, 372)
            && $r['payload']['transactionType'] === 1 && $r['payload']['actFromStateCode'] > 0 && $r['payload']['actToStateCode'] > 0
            && ! isset($r['payload']['transType']) && ! isset($r['payload']['actualFromStateCode']));
        // no km in the answer: one details call fills the portal's km
        $this->assertSame(412, Voucher::find($v['id'])->meta['eway']['distance_km']);
        $this->api('POST', "vouchers/{$v['id']}/eway/cancel", ['reason' => 2, 'remark' => 'Order cancelled'])->assertOk()->assertJsonPath('meta.eway.status', 'CNL');

        $this->assertSame(4, ApiCall::count());
        $this->assertSame(6, (int) ApiCall::sum('credits')); // 3 for the bill, 1 for details, 2 for the cancel, 0 for the failed try
        $this->app['auth']->forgetGuards();
        $u = $this->withHeaders(['Authorization' => "Bearer {$admin}"])->getJson('/api/v1/admin/api-usage')->assertOk();
        $u->assertJsonPath('totals.made', 1)->assertJsonPath('totals.cancelled', 1)->assertJsonPath('totals.failed', 1)->assertJsonPath('totals.credits', 6)
            ->assertJsonPath('credits_remaining', 195)->assertJsonPath('companies.0.company', 'Ravi Traders')->assertJsonPath('recent.0.bill', $v['number']);
    }

    public function test_answer_without_valid_till_is_filled_from_details_and_bad_state_is_stopped(): void
    {
        $admin = $this->admin();
        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => "Bearer {$admin}"])->putJson('/api/v1/admin/api-settings', ['key' => 'gak_test_123456', 'test_mode' => false])->assertOk();
        $this->app['auth']->forgetGuards();
        $this->api('PUT', 'eway-settings', ['provider' => 'gstinapi', 'username' => 'ravi_cis', 'password' => 'Pass1234'])->assertJsonPath('ok', true);
        Http::fake([
            'gstinapi.in/v1/ewaybill' => Http::response(['success' => true, 'data' => ['ewaybill_no' => '721699485227', 'ewaybill_date' => '16/12/2026 03:03:00 PM']]),
            'gstinapi.in/v1/ewaybill/details' => Http::response(['success' => true, 'data' => ['validUpto' => '17/12/2026 11:59:00 PM', 'actualDist' => '24']]),
        ]);
        $v = $this->bill();
        $this->api('POST', "vouchers/{$v['id']}/eway/generate", ['vehicle_no' => 'RJ21GG0453'])->assertOk()
            ->assertJsonPath('meta.eway.ewb_no', '721699485227')->assertJsonPath('meta.eway.valid_upto', '17/12/2026 11:59:00 PM')
            ->assertJsonPath('meta.eway.distance_km', 24)->assertJsonPath('meta.eway.distance_from', 'portal');

        // a bill with no state code never reaches the portal (no credits spent)
        $this->assertSame(['Fix these first: Add the ship-to state.'], [self::catchMessage(fn () => EwayService::checkBill(['fromStateCode' => 8, 'actFromStateCode' => 8, 'toStateCode' => 8, 'actToStateCode' => 0, 'transactionType' => 1]))]);
        $this->assertStringContainsString('Transaction type', self::catchMessage(fn () => EwayService::checkBill(['fromStateCode' => 8, 'actFromStateCode' => 8, 'toStateCode' => 8, 'actToStateCode' => 8])));
        $api = EwayService::apiBill(['transType' => 2, 'actualFromStateCode' => 0, 'fromStateCode' => 8, 'actualToStateCode' => 27, 'toStateCode' => 27, 'OthValue' => 5]);
        $this->assertSame(['transactionType' => 2, 'actFromStateCode' => 8, 'fromStateCode' => 8, 'actToStateCode' => 27, 'toStateCode' => 27, 'otherValue' => 5], $api);
    }

    private static function catchMessage(callable $f): string
    {
        try {
            $f();
        } catch (EwayException $e) {
            return $e->getMessage();
        }

        return '';
    }

    public function test_test_mode_sends_flag_and_costs_nothing(): void
    {
        $admin = $this->admin();
        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => "Bearer {$admin}"])->putJson('/api/v1/admin/api-settings', ['key' => 'gak_x', 'test_mode' => true])->assertOk()->assertJsonPath('test_mode', true);
        $this->app['auth']->forgetGuards();
        $this->api('PUT', 'eway-settings', ['provider' => 'gstinapi', 'username' => 'u', 'password' => 'p'])->assertJsonPath('ok', true);
        Http::fake(['gstinapi.in/*' => Http::response(['success' => true, 'ewaybill_no' => 'TEST123456789', 'ewaybill_date' => '11/12/2026', 'valid_upto' => null, 'credits_remaining' => 200])]);
        $v = $this->bill();
        $this->api('POST', "vouchers/{$v['id']}/eway/generate", ['vehicle_no' => 'MH12AB1234'])->assertOk();
        Http::assertSent(fn ($r) => ($r['test_mode'] ?? false) === true);
        $this->assertSame(0, (int) ApiCall::sum('credits'));
        $this->assertTrue((bool) ApiCall::first()->test);
    }
}
