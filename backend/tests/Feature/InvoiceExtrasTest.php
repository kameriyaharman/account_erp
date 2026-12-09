<?php

namespace Tests\Feature;

use App\Models\Ledger;
use App\Support\Gstin;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class InvoiceExtrasTest extends TestCase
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

    private function party(array $extra = []): int
    {
        return $this->api('POST', 'ledgers', ['name' => 'Asha Stores', 'type' => 'party', 'party_kind' => 'customer', 'gstin' => $this->gstin('27', 'ABCDE1234F')] + $extra)
            ->assertCreated()->json('id');
    }

    private function sale(int $party, array $extra = [])
    {
        return $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => now()->toDateString(), 'party_ledger_id' => $party,
            'items' => [['description' => 'Bottle', 'qty' => 2, 'rate' => 500, 'gst_rate' => 18]]] + $extra);
    }

    public function test_charges_with_and_without_gst_and_bill_discount(): void
    {
        $v = $this->sale($this->party(), ['charges' => [
            ['name' => 'Freight', 'amount' => 100, 'gst_rate' => 18],
            ['name' => 'Packing', 'amount' => 50],
            ['name' => 'Discount', 'amount' => -20],
        ]])->assertCreated()->json();

        // taxable 1000 + 100 freight = 1100, GST 198; + 50 packing - 20 discount after GST
        $this->assertEquals(1100, $v['taxable_amount']);
        $this->assertEquals(99, $v['cgst']);
        $this->assertEquals(1328, $v['total']);
        $this->assertCount(4, $v['items']);
        $this->assertSame('charge', $v['items'][1]['line_kind']);
        $dr = array_sum(array_column($v['entries'], 'debit'));
        $cr = array_sum(array_column($v['entries'], 'credit'));
        $this->assertEquals($dr, $cr);
    }

    public function test_composition_business_makes_bill_of_supply_without_gst(): void
    {
        $this->api('PUT', 'company', ['name' => 'Ravi Traders', 'state_code' => '27', 'gstin' => $this->gstin('27'), 'gst_type' => 'composition'])->assertOk();
        $v = $this->sale($this->party())->assertCreated()->json();
        $this->assertEquals(0, $v['cgst'] + $v['sgst'] + $v['igst']);
        $this->assertEquals(1000, $v['total']);
        $this->api('GET', "vouchers/{$v['id']}")->assertJsonPath('print.title', 'Bill of Supply');
    }

    public function test_purchase_from_unregistered_supplier_has_no_gst(): void
    {
        $s = $this->api('POST', 'ledgers', ['name' => 'Local Kirana', 'type' => 'party', 'party_kind' => 'supplier', 'gst_type' => 'unregistered', 'state_code' => '27'])->assertCreated()->json('id');
        $v = $this->api('POST', 'vouchers', ['type' => 'purchase', 'date' => now()->toDateString(), 'party_ledger_id' => $s,
            'items' => [['description' => 'Tape', 'qty' => 1, 'rate' => 100, 'gst_rate' => 18]]])->assertCreated()->json();
        $this->assertEquals(100, $v['total']);
    }

    public function test_own_bill_number_series_and_duplicate_check(): void
    {
        $p = $this->party();
        $this->sale($p, ['number' => 'A-101'])->assertCreated()->assertJsonPath('number', 'A-101');
        $this->sale($p, ['number' => 'A-101'])->assertStatus(422)->assertJsonValidationErrors('number');

        $this->api('POST', 'series', ['voucher_type' => 'sales', 'name' => 'Retail', 'prefix' => 'R-', 'include_fy' => false, 'next_number' => 7, 'pad' => 3])
            ->assertCreated()->assertJsonPath('example', 'R-007');
        $this->sale($p, ['series' => 'Retail'])->assertCreated()->assertJsonPath('number', 'R-007');
        $this->sale($p, ['series' => 'Retail'])->assertCreated()->assertJsonPath('number', 'R-008');
        $this->sale($p)->assertCreated()->assertJsonPath('number', fn ($n) => str_starts_with($n, 'INV/'));

        $this->api('PUT', 'series', ['voucher_type' => 'sales', 'name' => 'Main', 'prefix' => 'SB', 'include_fy' => true, 'next_number' => 50])->assertOk();
        $v = $this->sale($p)->assertCreated()->json();
        $this->assertStringStartsWith('SB/', $v['number']);
        $this->assertStringEndsWith('/0050', $v['number']);

        // change the number of a saved bill
        $this->api('PUT', "vouchers/{$v['id']}", ['date' => $v['date'], 'number' => 'SB-SPECIAL', 'party_ledger_id' => $p,
            'items' => [['description' => 'Bottle', 'qty' => 1, 'rate' => 500, 'gst_rate' => 18]]])->assertOk()->assertJsonPath('number', 'SB-SPECIAL');
        $this->assertCount(9, $this->api('GET', 'series')->assertOk()->json()); // Main for 8 types + Retail
    }

    public function test_shared_invoice_link_opens_without_login(): void
    {
        $v = $this->sale($this->party())->json();
        $path = $this->api('GET', "vouchers/{$v['id']}")->json('print.share_path');
        [, , $id, $sig] = explode('/', $path);
        $this->getJson("/api/v1/public/invoices/{$id}/{$sig}")->assertOk()->assertJsonPath('number', $v['number'])->assertJsonPath('print.company.name', 'Ravi Traders');
        $this->getJson("/api/v1/public/invoices/{$id}/wrongsignature0000000000")->assertNotFound();
    }

    public function test_tds_on_payment_receipt_and_purchase_bill(): void
    {
        $bank = Ledger::withoutGlobalScopes()->where('company_id', $this->companyId)->where('type', 'cash')->value('id');
        $sup = $this->api('POST', 'ledgers', ['name' => 'CA Firm', 'type' => 'party', 'party_kind' => 'supplier', 'tds_section' => '194J'])->assertCreated()->json('id');
        $pay = $this->api('POST', 'vouchers', ['type' => 'payment', 'date' => now()->toDateString(), 'from_ledger_id' => $bank, 'to_ledger_id' => $sup, 'amount' => 10000, 'tds_amount' => 1000, 'tds_section' => '194J'])->assertCreated()->json();
        $by = collect($pay['entries'])->keyBy(fn ($e) => $e['ledger']['name'] ?? $e['ledger_id']);
        $this->assertEquals(10000, $by['CA Firm']['debit']);
        $this->assertEquals(1000, $by['TDS Payable']['credit']);

        $cust = $this->party();
        $rec = $this->api('POST', 'vouchers', ['type' => 'receipt', 'date' => now()->toDateString(), 'from_ledger_id' => $cust, 'to_ledger_id' => $bank, 'amount' => 5000, 'tds_amount' => 100])->assertCreated()->json();
        $this->assertEquals(100, collect($rec['entries'])->firstWhere('ledger.name', 'TDS Receivable')['debit']);

        $bill = $this->api('POST', 'vouchers', ['type' => 'purchase', 'date' => now()->toDateString(), 'party_ledger_id' => $sup, 'tds_amount' => 500, 'tds_section' => '194J',
            'items' => [['description' => 'Audit fee', 'qty' => 1, 'rate' => 5000, 'gst_rate' => 18]]])->assertCreated()->json();
        $this->assertEquals(5900, $bill['total']);
        $this->assertEquals(5400, collect($bill['entries'])->firstWhere('ledger_id', $sup)['credit']);
        $this->assertEquals(500, $bill['meta']['tds']['amount']);
    }

    public function test_bill_shows_outstanding_and_customer_ledger_link(): void
    {
        $p = $this->party();
        $this->sale($p)->assertCreated();
        $v = $this->sale($p, ['meta' => ['show_balance' => true]])->assertCreated()->json();
        $bal = $this->api('GET', "vouchers/{$v['id']}")->json('print.balance');
        $this->assertEquals(1180, $bal['previous']);
        $this->assertEquals(1180, $bal['this_bill']);
        $this->assertEquals(2360, $bal['total']);

        $path = $this->api('GET', "reports/ledger/{$p}")->assertOk()->json('share_path');
        [, , , $id, $sig] = explode('/', $path);
        $st = $this->getJson("/api/v1/public/ledger/{$id}/{$sig}")->assertOk()->json();
        $this->assertEquals(2360, $st['closing']);
        $this->assertStringStartsWith('/share/', $st['rows'][0]['share_path']);
        $this->getJson("/api/v1/public/ledger/{$id}/bad000000000000000000000")->assertNotFound();
    }
}
