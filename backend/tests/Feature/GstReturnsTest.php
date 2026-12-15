<?php

namespace Tests\Feature;

use App\Models\Ledger;
use App\Support\Gstin;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Tests\TestCase;

class GstReturnsTest extends TestCase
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
    }

    private function party(string $name, array $extra = []): int
    {
        return $this->api('POST', 'ledgers', ['name' => $name, 'type' => 'party', 'party_kind' => 'supplier'] + $extra)->assertCreated()->json('id');
    }

    private function expenseLedger(string $name, bool $rcm): int
    {
        $group = collect($this->api('GET', 'groups')->json())->firstWhere('name', 'Indirect Expenses')['id'];

        return $this->api('POST', 'ledgers', ['name' => $name, 'type' => 'general', 'group_id' => $group, 'rcm' => $rcm])->assertCreated()->json('id');
    }

    public function test_rcm_per_line_from_ledger_default_and_override_and_3b(): void
    {
        $transporter = $this->party('Speedy Transport', ['gst_type' => 'unregistered']); // unregistered GTA
        $freight = $this->expenseLedger('Freight inward', true);
        $rent = $this->expenseLedger('Office rent', false);
        $date = now()->startOfMonth()->addDays(2)->toDateString();

        $bill = $this->api('POST', 'vouchers', ['type' => 'purchase', 'date' => $date, 'party_ledger_id' => $transporter, 'reference_no' => 'GR-11', 'items' => [
            ['description' => 'Freight', 'ledger_id' => $freight, 'qty' => 1, 'rate' => 10000, 'gst_rate' => 5, 'rcm' => null],
            ['description' => 'Rent', 'ledger_id' => $rent, 'qty' => 1, 'rate' => 20000, 'gst_rate' => 18],
            ['description' => 'Freight (not RCM, checked by user)', 'ledger_id' => $freight, 'qty' => 1, 'rate' => 1000, 'gst_rate' => 5, 'rcm' => false],
        ]])->assertCreated()->json();

        $this->assertTrue($bill['items'][0]['rcm']);
        $this->assertFalse($bill['items'][1]['rcm']);
        $this->assertFalse($bill['items'][2]['rcm']);
        // unregistered supplier: only the RCM line carries GST (we pay it)
        $this->assertEquals(250, $bill['items'][0]['cgst']);
        $this->assertEquals(0, $bill['items'][1]['cgst']);
        $this->assertTrue($bill['reverse_charge']);
        // supplier is owed only the value without the RCM tax
        $party = collect($bill['entries'])->firstWhere('ledger_id', $transporter);
        $this->assertEquals(31000, $party['credit']);
        $this->assertEquals(array_sum(array_column($bill['entries'], 'debit')), array_sum(array_column($bill['entries'], 'credit')));

        // a normal sale so there is output tax
        $cust = $this->api('POST', 'ledgers', ['name' => 'Asha', 'type' => 'party', 'party_kind' => 'customer', 'gstin' => $this->gstin('27', 'ABCDE1234F')])->json('id');
        $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => $date, 'party_ledger_id' => $cust, 'items' => [['description' => 'Goods', 'qty' => 1, 'rate' => 100000, 'gst_rate' => 18]]])->assertCreated();

        $from = now()->startOfMonth()->toDateString();
        $to = now()->endOfMonth()->toDateString();
        $rcm = $this->api('GET', "reports/rcm?from={$from}&to={$to}")->assertOk()->json();
        $this->assertCount(1, $rcm['rows']);
        $this->assertEquals(10000, $rcm['total']['txval']);
        $this->assertEquals(250, $rcm['total']['cgst']);

        // freight paid straight from cash (no bill): no GST rate, so it is flagged, not counted
        $cash = Ledger::withoutGlobalScopes()->where('company_id', $this->companyId)->where('system_code', 'cash')->value('id');
        $this->api('POST', 'vouchers', ['type' => 'payment', 'date' => $date, 'from_ledger_id' => $cash, 'to_ledger_id' => $freight, 'amount' => 3000])->assertCreated();

        $b = $this->api('GET', "reports/gstr3b?from={$from}&to={$to}")->assertOk()->json();
        $this->assertSame('books', $b['source']);
        $this->assertCount(1, $b['rcm_outside']);
        $this->assertCount(1, $b['unticked']); // the freight line the user un-ticked is listed, not counted
        $this->assertEquals(3000, $b['rcm_outside'][0]['amount']);
        $this->assertEquals(100000, $b['s3_1']['a']['txval']);
        $this->assertEquals(9000, $b['s3_1']['a']['cgst']);
        $this->assertEquals(10000, $b['s3_1']['d']['txval']);
        $this->assertEquals(250, $b['itc']['rcm']['cgst']);
        // output 9000 CGST - ITC 250 = 8750 by credit... ITC used 250, cash 8750, plus RCM 250 in cash
        $this->assertEquals(250, $b['payment']['cgst']['paid_by_itc']);
        $this->assertEquals(8750, $b['payment']['cgst']['cash']);
        $this->assertEquals(9000, $b['payment']['cgst']['total_cash']);

        // GST summary: RCM adds to what we pay
        $g = $this->api('GET', "reports/gst-summary?from={$from}&to={$to}")->json();
        $this->assertEquals(250, $g['rcm']['cgst']);
        $this->assertEquals(9000, $g['net_payable']['cgst']);

        // switching RCM off on the line is saved and logged
        $this->api('PUT', "vouchers/{$bill['id']}", ['type' => 'purchase', 'date' => $date, 'party_ledger_id' => $transporter, 'items' => [
            ['description' => 'Freight', 'ledger_id' => $freight, 'qty' => 1, 'rate' => 10000, 'gst_rate' => 5, 'rcm' => false],
        ]])->assertOk();
        $this->assertCount(0, $this->api('GET', "reports/rcm?from={$from}&to={$to}")->json('rows'));
        $this->assertDatabaseHas('audit_logs', ['action' => 'updated', 'auditable_id' => $bill['id']]);
    }

    public function test_gstr2a_upload_and_match(): void
    {
        $g1 = $this->gstin('27', 'AAACB1234C');
        $g2 = $this->gstin('29', 'AAACD5678D');
        $sup = $this->party('Bharat Steel', ['gstin' => $g1]);
        $sup2 = $this->party('Deccan Paints', ['gstin' => $g2]);
        $this->api('POST', 'vouchers', ['type' => 'purchase', 'date' => '2026-11-05', 'party_ledger_id' => $sup, 'reference_no' => 'BS/0012',
            'items' => [['description' => 'Steel', 'qty' => 1, 'rate' => 50000, 'gst_rate' => 18]]])->assertCreated();
        $this->api('POST', 'vouchers', ['type' => 'purchase', 'date' => '2026-11-07', 'party_ledger_id' => $sup2, 'reference_no' => 'DP-9',
            'items' => [['description' => 'Paint', 'qty' => 1, 'rate' => 1000, 'gst_rate' => 18]]])->assertCreated();

        $this->api('GET', 'reports/gstr2a?period=2026-11')->assertOk()->assertJsonPath('source', null);

        $json = ['gstin' => $this->gstin('27'), 'fp' => '112026', 'b2b' => [
            ['ctin' => $g1, 'cfs' => 'Y', 'inv' => [
                ['inum' => 'BS-12', 'idt' => '05-11-2026', 'val' => 59000, 'pos' => '27', 'rchrg' => 'N', 'itms' => [['num' => 1, 'itm_det' => ['rt' => 18, 'txval' => 50000, 'camt' => 4500, 'samt' => 4500]]]],
                ['inum' => 'BS-13', 'idt' => '20-11-2026', 'val' => 11800, 'pos' => '27', 'rchrg' => 'N', 'itms' => [['num' => 1, 'itm_det' => ['rt' => 18, 'txval' => 10000, 'camt' => 900, 'samt' => 900]]]],
            ]],
        ]];
        $file = UploadedFile::fake()->createWithContent('returns_112026_R2A.json', json_encode($json));
        $r = $this->withHeaders(['Authorization' => "Bearer {$this->token}", 'X-Company-Id' => $this->companyId])
            ->post('/api/v1/reports/gstr2a', ['period' => '2026-11', 'file' => $file], ['Accept' => 'application/json'])->assertOk()->json();
        $this->assertSame('2A', $r['source']['kind']);
        $this->assertEquals(1, $r['counts']['matched']); // BS/0012 = BS-12
        $this->assertEquals(1, $r['counts']['not_in_books']);
        $this->assertEquals(1, $r['counts']['not_in_portal']);

        $bad = UploadedFile::fake()->createWithContent('x.json', 'hello');
        $this->withHeaders(['Authorization' => "Bearer {$this->token}", 'X-Company-Id' => $this->companyId])
            ->post('/api/v1/reports/gstr2a', ['period' => '2026-11', 'file' => $bad], ['Accept' => 'application/json'])->assertUnprocessable()
            ->assertJsonPath('errors.file.0', fn ($m) => str_contains($m, 'not a GSTR-2A'));
        $other = UploadedFile::fake()->createWithContent('y.json', json_encode(['gstin' => $this->gstin('07'), 'b2b' => []]));
        $this->withHeaders(['Authorization' => "Bearer {$this->token}", 'X-Company-Id' => $this->companyId])
            ->post('/api/v1/reports/gstr2a', ['period' => '2026-11', 'file' => $other], ['Accept' => 'application/json'])->assertUnprocessable();
    }

    public function test_line_note_and_batch_fields_and_batch_stock(): void
    {
        $unit = $this->api('GET', 'units')->json('0.id');
        $med = $this->api('POST', 'items', ['name' => 'Paracetamol 500', 'type' => 'goods', 'unit_id' => $unit, 'gst_rate' => 12, 'track_stock' => true, 'batch_fields' => ['batch', 'expiry']])->assertCreated()->json('id');
        $sup = $this->party('Medi Supply');
        $this->api('POST', 'vouchers', ['type' => 'purchase', 'date' => '2026-12-01', 'party_ledger_id' => $sup, 'items' => [
            ['item_id' => $med, 'qty' => 100, 'rate' => 10, 'batch_no' => 'B1', 'lot_no' => 'L9', 'mfg_date' => '2026-01-01', 'exp_date' => '2027-12-31', 'note' => 'Strip of 10'],
        ]])->assertCreated()->assertJsonPath('items.0.batch_no', 'B1')->assertJsonPath('items.0.lot_no', null) // lot not enabled
            ->assertJsonPath('items.0.mfg_date', null)->assertJsonPath('items.0.exp_date', '2027-12-31')->assertJsonPath('items.0.note', 'Strip of 10');
        $this->api('POST', 'vouchers', ['type' => 'purchase', 'date' => '2026-12-02', 'party_ledger_id' => $sup, 'items' => [
            ['item_id' => $med, 'qty' => 50, 'rate' => 10, 'batch_no' => 'B2', 'exp_date' => '2028-06-30'],
        ]])->assertCreated();
        $cust = $this->api('POST', 'ledgers', ['name' => 'Walk-in', 'type' => 'party', 'party_kind' => 'customer'])->json('id');
        $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => '2026-12-03', 'party_ledger_id' => $cust, 'items' => [
            ['item_id' => $med, 'qty' => 30, 'rate' => 15, 'batch_no' => 'B1', 'exp_date' => '2027-12-31'],
        ]])->assertCreated();

        $b = $this->api('GET', "reports/batches/{$med}")->assertOk()->json();
        $rows = collect($b['rows'])->keyBy('batch_no');
        $this->assertEquals(70, $rows['B1']['balance']);
        $this->assertEquals(50, $rows['B2']['balance']);
        $this->assertEquals(120, $b['balance']);

        // stock journal keeps batch too, and mfg after expiry is refused
        $plain = $this->api('POST', 'items', ['name' => 'Syrup', 'type' => 'goods', 'gst_rate' => 12, 'unit_id' => $unit, 'track_stock' => true, 'batch_fields' => ['mfg', 'expiry']])->assertCreated()->json('id');
        $this->api('POST', 'vouchers', ['type' => 'stock_journal', 'date' => '2026-12-04', 'stock_lines' => [
            ['item_id' => $plain, 'direction' => 'in', 'qty' => 5, 'rate' => 1, 'mfg_date' => '2026-12-01', 'exp_date' => '2026-11-01'],
        ]])->assertUnprocessable();
        $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => '2026-12-03', 'party_ledger_id' => $cust, 'items' => [
            ['item_id' => $plain, 'qty' => 1, 'rate' => 15, 'mfg_date' => '2026-12-01', 'exp_date' => '2026-11-01'],
        ]])->assertUnprocessable();
    }

    public function test_item_own_fields_like_chassis_no_are_kept_on_bill_lines(): void
    {
        $unit = $this->api('GET', 'units')->json('0.id');
        $bike = $this->api('POST', 'items', ['name' => 'Splendor Plus', 'type' => 'goods', 'unit_id' => $unit, 'gst_rate' => 28, 'track_stock' => true,
            'custom_fields' => [' Chassis  no. ', 'Battery no.', 'chassis no.', '']])->assertCreated()
            ->assertJsonPath('custom_fields', ['Chassis no.', 'Battery no.'])->json('id');
        $cust = $this->api('POST', 'ledgers', ['name' => 'Ramesh', 'type' => 'party', 'party_kind' => 'customer'])->json('id');
        $v = $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => '2026-12-03', 'party_ledger_id' => $cust, 'items' => [
            ['item_id' => $bike, 'qty' => 1, 'rate' => 70000, 'custom_values' => ['Chassis no.' => ' MBLHA10ABC123 ', 'Battery no.' => '', 'Colour' => 'Red']],
        ]])->assertCreated()->assertJsonPath('items.0.custom_values', ['Chassis no.' => 'MBLHA10ABC123'])->json('id');

        $found = $this->api('GET', 'vouchers?type=sales&search=ABC123')->assertOk()->json('data');
        $this->assertSame([$v], array_column($found, 'id'));

        // an item without own fields keeps nothing
        $plain = $this->api('POST', 'items', ['name' => 'Helmet', 'type' => 'goods', 'unit_id' => $unit, 'gst_rate' => 18])->assertCreated()->json('id');
        $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => '2026-12-03', 'party_ledger_id' => $cust, 'items' => [
            ['item_id' => $plain, 'qty' => 1, 'rate' => 900, 'custom_values' => ['Chassis no.' => 'X']],
        ]])->assertCreated()->assertJsonPath('items.0.custom_values', null);
    }

    public function test_rcm_on_payment_entry_uses_the_account_rate(): void
    {
        $group = collect($this->api('GET', 'groups')->json())->firstWhere('name', 'Indirect Expenses')['id'];
        $rent = $this->api('POST', 'ledgers', ['name' => 'Rent Paid', 'type' => 'general', 'group_id' => $group, 'rcm' => true, 'rcm_rate' => 18, 'rcm_igst' => false])->assertCreated()->json('id');
        $noRate = $this->api('POST', 'ledgers', ['name' => 'Legal fees', 'type' => 'general', 'group_id' => $group, 'rcm' => true])->assertCreated()->json('id');
        $cash = Ledger::withoutGlobalScopes()->where('company_id', $this->companyId)->where('system_code', 'cash')->value('id');
        $date = now()->startOfMonth()->addDays(1)->toDateString();
        $this->api('POST', 'vouchers', ['type' => 'payment', 'date' => $date, 'from_ledger_id' => $cash, 'to_ledger_id' => $rent, 'amount' => 29000])->assertCreated();
        $this->api('POST', 'vouchers', ['type' => 'payment', 'date' => $date, 'from_ledger_id' => $cash, 'to_ledger_id' => $noRate, 'amount' => 5000])->assertCreated();
        $from = now()->startOfMonth()->toDateString();
        $to = now()->endOfMonth()->toDateString();

        $b = $this->api('GET', "reports/gstr3b?from={$from}&to={$to}")->assertOk()->json();
        $this->assertEquals(29000, $b['s3_1']['d']['txval']);
        $this->assertEquals(2610, $b['s3_1']['d']['cgst']);
        $this->assertEquals(2610, $b['s3_1']['d']['sgst']);
        $this->assertEquals(2610, $b['itc']['rcm']['cgst']);
        $this->assertEquals(2610, $b['payment']['cgst']['rcm_cash']);
        $this->assertCount(1, $b['rcm_outside']); // only the account without a rate
        $this->assertSame('Legal fees', $b['rcm_outside'][0]['name']);

        $r = $this->api('GET', "reports/rcm?from={$from}&to={$to}")->assertOk()->json();
        $this->assertCount(1, $r['rows']);
        $this->assertEquals(5220, $r['total']['cgst'] + $r['total']['sgst']);

        $g = $this->api('GET', "reports/gst-summary?from={$from}&to={$to}")->assertOk()->json();
        $this->assertEquals(2610, $g['rcm']['cgst']);

        // IGST when the supplier is in another state
        $this->api('PUT', "ledgers/{$rent}", ['name' => 'Rent Paid', 'type' => 'general', 'group_id' => $group, 'rcm' => true, 'rcm_rate' => 18, 'rcm_igst' => true])->assertOk();
        $b = $this->api('GET', "reports/gstr3b?from={$from}&to={$to}")->assertOk()->json();
        $this->assertEquals(5220, $b['s3_1']['d']['igst']);
    }
}
