<?php

namespace Tests\Feature;

use App\Support\Gstin;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/** Client requirement points 1-6: period lists, bulk print, typed taxable value, customer debit note, RCM sales, ship-to. */
class ClientRequirementTest extends TestCase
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
            'business_name' => 'Ravi Transport', 'gstin' => $this->gstin('27'),
        ])->assertCreated();
        $this->token = $res->json('token');
        $this->companyId = $res->json('company_id');
    }

    private function party(array $extra = []): int
    {
        return $this->api('POST', 'ledgers', ['name' => 'Asha Cement', 'type' => 'party', 'party_kind' => 'customer', 'gstin' => $this->gstin('27', 'ABCDE1234F')] + $extra)
            ->assertCreated()->json('id');
    }

    private function bill(string $type, int $party, array $extra = [], string $date = '')
    {
        return $this->api('POST', 'vouchers', ['type' => $type, 'date' => $date ?: now()->toDateString(), 'party_ledger_id' => $party,
            'items' => [['description' => 'Freight Mumbai-Pune', 'hsn_sac' => '996511', 'qty' => 2, 'rate' => 500, 'gst_rate' => 5]]] + $extra);
    }

    private function entry(array $v, string $ledgerName): array
    {
        $rows = array_values(array_filter($v['entries'], fn ($e) => $e['ledger']['name'] === $ledgerName));

        return [round(array_sum(array_column($rows, 'debit')), 2), round(array_sum(array_column($rows, 'credit')), 2)];
    }

    public function test_rcm_sale_keeps_gst_out_of_the_total_the_books_and_gst_payable(): void
    {
        $p = $this->party(['rcm_sales' => true]);
        $this->assertTrue($this->api('GET', "ledgers/{$p}")->json('rcm_sales'));

        $v = $this->bill('sales', $p, ['reverse_charge' => true])->assertCreated()->json();
        $this->assertTrue($v['reverse_charge']);
        $this->assertEquals(1000, $v['total']);           // GST not added to what the customer owes
        $this->assertEquals(25, $v['cgst']);              // but kept for the bill and GSTR-1
        $this->assertEquals([1000, 0], $this->entry($v, 'Asha Cement'));
        $this->assertEquals([0, 0], $this->entry($v, 'Output CGST'));

        $sum = $this->api('GET', 'reports/gst-summary')->assertOk()->json();
        $this->assertEquals(0, $sum['net_payable']['cgst']);
        $this->assertEquals(25, $sum['outward_rcm']['cgst']);
        $this->assertEquals(1000, $sum['outward'][0]['taxable']);

        $b3 = $this->api('GET', 'reports/gstr3b')->assertOk()->json();
        $this->assertEquals(0, $b3['s3_1']['a']['cgst']);
        $this->assertEquals(1000, $b3['outward_rcm']['txval']);

        $g1 = $this->api('GET', 'reports/gstr1')->assertOk()->json();
        $this->assertSame('Y', $g1['sections']['b2b'][0]['inv'][0]['rchrg']);
        $this->assertEquals(25, $g1['sections']['b2b'][0]['inv'][0]['itms'][0]['itm_det']['camt']);

        // a normal bill to the same customer, then the RCM sales register
        $this->bill('sales', $p)->assertCreated();
        $this->assertCount(1, $this->api('GET', 'reports/register/sales?rcm=1')->json());
        $this->assertCount(1, $this->api('GET', 'reports/register/sales?rcm=0')->json());
        $this->assertCount(2, $this->api('GET', 'reports/register/sales')->json());
    }

    public function test_debit_note_to_a_customer_works_like_a_sale_and_goes_to_gstr1_as_debit_note(): void
    {
        $p = $this->party();
        $v = $this->bill('sales_debit_note', $p, ['reference_no' => 'INV-1'])->assertCreated()->json();
        $this->assertStringStartsWith('SDN', $v['number']);
        $this->assertEquals(1050, $v['total']);
        $this->assertEquals([1050, 0], $this->entry($v, 'Asha Cement'));
        $this->assertEquals([0, 1000], $this->entry($v, 'Sales'));
        $this->assertEquals([0, 25], $this->entry($v, 'Output CGST'));
        $this->assertSame('Debit Note', $this->api('GET', "vouchers/{$v['id']}")->json('print.title'));

        $sum = $this->api('GET', 'reports/gst-summary')->json();
        $this->assertEquals(25, $sum['net_payable']['cgst']);
        $b3 = $this->api('GET', 'reports/gstr3b')->json();
        $this->assertEquals(1000, $b3['s3_1']['a']['txval']);

        $g1 = $this->api('GET', 'reports/gstr1')->json();
        $this->assertSame('D', $g1['sections']['cdnr'][0]['nt'][0]['ntty']);
        $this->assertEmpty($g1['sections']['b2b']);
        $this->assertSame('Debit Note', collect($g1['sections']['doc_issue']['doc_det'])->firstWhere('doc_num', 4)['doc_typ']);
        $this->assertCount(1, $this->api('GET', 'reports/register/sales_debit_note')->json());
    }

    public function test_typed_taxable_value_is_kept_and_rate_follows(): void
    {
        $p = $this->party();
        // 3 qty for 1000 taxable: rate 333.33 (2 decimals), taxable stays 1000.00
        $v = $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => now()->toDateString(), 'party_ledger_id' => $p,
            'items' => [['description' => 'Cement', 'qty' => 3, 'rate' => 333.33, 'taxable_value' => 1000, 'gst_rate' => 18]]])->assertCreated()->json();
        $this->assertEquals(1000, $v['taxable_amount']);
        $this->assertEquals(333.33, $v['items'][0]['rate']);
        $this->assertEquals(1180, $v['total']);

        // a typed figure far from qty x rate is ignored (qty x rate wins)
        $w = $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => now()->toDateString(), 'party_ledger_id' => $p,
            'items' => [['description' => 'Cement', 'qty' => 3, 'rate' => 100, 'taxable_value' => 1000, 'gst_rate' => 18]]])->assertCreated()->json();
        $this->assertEquals(300, $w['taxable_amount']);
    }

    public function test_period_totals_month_wise_and_bulk_print(): void
    {
        $p = $this->party();
        $this->bill('sales', $p, [], '2026-11-05')->assertCreated();
        $this->bill('sales', $p, [], '2026-11-20')->assertCreated();
        $dec = $this->bill('sales', $p, [], '2026-12-02')->assertCreated()->json();
        $this->api('POST', "vouchers/{$dec['id']}/cancel")->assertOk();
        $this->bill('sales', $p, [], '2026-12-03')->assertCreated();

        $nov = $this->api('GET', 'vouchers?type=sales&from=2026-11-01&to=2026-11-30')->assertOk()->json();
        $this->assertCount(2, $nov['data']);
        $this->assertSame(['count' => 2, 'total' => 2100], $nov['sum']);

        $months = $this->api('GET', 'vouchers/month-wise?type=sales&from=2026-04-01&to=2027-03-31')->assertOk()->json();
        $this->assertSame(['2026-11', '2026-12'], array_column($months, 'month'));
        $this->assertSame([2, 1], array_column($months, 'count')); // the cancelled bill is left out
        $this->assertEquals(100, $months[0]['tax']);

        $bulk = $this->api('GET', 'vouchers/bulk?type=sales&from=2026-11-01&to=2026-12-31')->assertOk()->json();
        $this->assertCount(3, $bulk);
        $this->assertArrayHasKey('amount_in_words', $bulk[0]['print']);
        $this->assertCount(1, $bulk[0]['items']);
        $this->api('GET', 'vouchers/bulk?type=sales&from=2026-12-31&to=2026-11-01')->assertStatus(422);
    }
}
