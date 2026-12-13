<?php

namespace Tests\Feature;

use App\Models\Ledger;
use App\Support\Gstin;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class AccountingFlowTest extends TestCase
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

    private function party(string $name, string $state, string $kind = 'customer'): int
    {
        return $this->api('POST', 'ledgers', [
            'name' => $name, 'type' => 'party', 'party_kind' => $kind, 'gstin' => $this->gstin($state, 'ABCDE1234F'),
        ])->assertCreated()->json('id');
    }

    private function item(): int
    {
        return $this->api('POST', 'items', [
            'name' => 'Steel Bottle', 'type' => 'goods', 'hsn_sac' => '7323', 'gst_rate' => 18,
            'sale_price' => 500, 'purchase_price' => 300, 'opening_qty' => 10, 'opening_value' => 3000,
        ])->assertCreated()->json('id');
    }

    public function test_signup_creates_company_with_chart_of_accounts(): void
    {
        $this->api('GET', 'company')->assertOk()
            ->assertJsonPath('company.state_code', '27')->assertJsonPath('role', 'owner');
        $this->assertGreaterThan(10, count($this->api('GET', 'groups')->json()));
        $this->assertNotNull(Ledger::withoutGlobalScopes()->where('system_code', 'output_igst')->first());
    }

    public function test_intra_state_sale_posts_cgst_sgst_and_reduces_stock(): void
    {
        $customer = $this->party('Mumbai Mart', '27');
        $item = $this->item();

        $v = $this->api('POST', 'vouchers', [
            'type' => 'sales', 'date' => now()->toDateString(), 'party_ledger_id' => $customer,
            'items' => [['item_id' => $item, 'qty' => 2, 'rate' => 500]],
        ])->assertCreated();

        $v->assertJsonPath('is_inter_state', false)->assertJsonPath('cgst', '90.00')
            ->assertJsonPath('sgst', '90.00')->assertJsonPath('total', '1180.00');
        $this->assertMatchesRegularExpression('#^INV/\d{2}-\d{2}/0001$#', $v->json('number'));

        $this->api('GET', 'vouchers/'.$v->json('id'))
            ->assertJsonPath('print.amount_in_words', 'Rupees One Thousand One Hundred Eighty Only')
            ->assertJsonPath('print.hsn_summary.0.cgst', 90);

        $stock = collect($this->api('GET', 'reports/stock')->json())->firstWhere('item_id', $item);
        $this->assertEquals(8, $stock['closing_qty']);
        $this->assertEquals(2400, $stock['value']);
    }

    public function test_inter_state_purchase_posts_igst(): void
    {
        $supplier = $this->party('Delhi Supplies', '07', 'supplier');
        $item = $this->item();

        $this->api('POST', 'vouchers', [
            'type' => 'purchase', 'date' => now()->toDateString(), 'party_ledger_id' => $supplier,
            'reference_no' => 'DS/991', 'items' => [['item_id' => $item, 'qty' => 5, 'rate' => 300]],
        ])->assertCreated()->assertJsonPath('is_inter_state', true)->assertJsonPath('igst', '270.00');

        $gst = $this->api('GET', 'reports/gst-summary')->json();
        $this->assertEquals(-270, $gst['net_payable']['igst']);
    }

    public function test_books_stay_balanced_across_all_voucher_types(): void
    {
        $customer = $this->party('Mumbai Mart', '27');
        $supplier = $this->party('Delhi Supplies', '07', 'supplier');
        $item = $this->item();
        $cash = Ledger::withoutGlobalScopes()->where('company_id', $this->companyId)->where('system_code', 'cash')->value('id');
        $bank = $this->api('POST', 'ledgers', ['name' => 'HDFC Bank', 'type' => 'bank', 'opening_balance' => 50000, 'opening_side' => 'dr'])->json('id');
        $capital = Ledger::withoutGlobalScopes()->where('company_id', $this->companyId)->where('system_code', 'capital')->first();
        $capital->update(['opening_balance' => -53000]); // capital = bank 50,000 + opening stock 3,000
        $rent = $this->api('POST', 'ledgers', ['name' => 'Shop Rent', 'type' => 'general'])->json('id');
        $today = now()->toDateString();

        $sale = $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => $today, 'party_ledger_id' => $customer,
            'items' => [['item_id' => $item, 'qty' => 3, 'rate' => 499.5]]])->assertCreated()->json();
        $this->api('POST', 'vouchers', ['type' => 'purchase', 'date' => $today, 'party_ledger_id' => $supplier,
            'items' => [['item_id' => $item, 'qty' => 4, 'rate' => 310]]])->assertCreated();
        $this->api('POST', 'vouchers', ['type' => 'credit_note', 'date' => $today, 'party_ledger_id' => $customer,
            'reference_no' => $sale['number'], 'items' => [['item_id' => $item, 'qty' => 1, 'rate' => 499.5]]])->assertCreated();
        $this->api('POST', 'vouchers', ['type' => 'debit_note', 'date' => $today, 'party_ledger_id' => $supplier,
            'items' => [['item_id' => $item, 'qty' => 1, 'rate' => 310]]])->assertCreated();
        $this->api('POST', 'vouchers', ['type' => 'receipt', 'date' => $today, 'from_ledger_id' => $customer, 'to_ledger_id' => $bank, 'amount' => 500])->assertCreated()
            ->assertJsonPath('party_ledger_id', $customer);
        $this->api('POST', 'vouchers', ['type' => 'payment', 'date' => $today, 'from_ledger_id' => $cash, 'to_ledger_id' => $rent, 'amount' => 1200])->assertCreated();
        $this->api('POST', 'vouchers', ['type' => 'contra', 'date' => $today, 'from_ledger_id' => $bank, 'to_ledger_id' => $cash, 'amount' => 2000])->assertCreated();
        $this->api('POST', 'vouchers', ['type' => 'journal', 'date' => $today, 'entries' => [
            ['ledger_id' => $rent, 'debit' => 100], ['ledger_id' => $supplier, 'credit' => 100],
        ]])->assertCreated();

        $tb = $this->api('GET', 'reports/trial-balance')->assertOk()->json();
        $this->assertEquals(0, $tb['difference'], 'Trial balance must tally');

        $bs = $this->api('GET', 'reports/balance-sheet')->assertOk()->json();
        $this->assertEquals($bs['total_assets'], $bs['total_liabilities'], 'Balance sheet must tally');

        $pl = $this->api('GET', 'reports/profit-loss')->assertOk()->json();
        $this->assertArrayHasKey('net_profit', $pl);

        // Tally style layout: both sides add up to the same total, purchases left and sales right.
        $sum = fn (array $side) => round(collect($side)->sum(fn ($r) => $r['kind'] === 'subtotal' ? 0 : (float) $r['amount']), 2);
        $this->assertEquals(round($bs['layout']['total'], 2), $sum($bs['layout']['left']));
        $this->assertEquals(round($bs['layout']['total'], 2), $sum($bs['layout']['right']));
        $this->assertContains('Sales Accounts', array_column($pl['layout']['right'], 'label'));

        $statement = $this->api('GET', "reports/ledger/{$customer}")->assertOk()->json();
        $this->assertCount(3, $statement['rows']);

        $dash = $this->api('GET', 'reports/dashboard')->assertOk()->json();
        $this->assertCount(6, $dash['trend']);
        $this->api('GET', 'reports/day-book')->assertOk()->assertJsonCount(8);
        $this->api('GET', 'reports/hsn')->assertOk();
        $this->api('GET', 'reports/outstanding/receivable')->assertOk();
    }

    public function test_unbalanced_journal_is_rejected(): void
    {
        $rent = $this->api('POST', 'ledgers', ['name' => 'Shop Rent', 'type' => 'general'])->json('id');
        $cash = Ledger::withoutGlobalScopes()->where('company_id', $this->companyId)->where('system_code', 'cash')->value('id');

        $this->api('POST', 'vouchers', ['type' => 'journal', 'date' => now()->toDateString(), 'entries' => [
            ['ledger_id' => $rent, 'debit' => 100], ['ledger_id' => $cash, 'credit' => 90],
        ]])->assertUnprocessable()->assertJsonValidationErrors('entries');
    }

    public function test_cancel_removes_postings_and_edit_reposts(): void
    {
        $customer = $this->party('Mumbai Mart', '27');
        $v = $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => now()->toDateString(), 'party_ledger_id' => $customer,
            'items' => [['description' => 'Consulting', 'qty' => 1, 'rate' => 1000, 'gst_rate' => 18]]])->json();

        $this->api('PUT', "vouchers/{$v['id']}", ['date' => now()->toDateString(), 'party_ledger_id' => $customer,
            'items' => [['description' => 'Consulting', 'qty' => 2, 'rate' => 1000, 'gst_rate' => 18]]])
            ->assertOk()->assertJsonPath('total', '2360.00')->assertJsonPath('number', $v['number']);

        $this->api('POST', "vouchers/{$v['id']}/cancel", ['reason' => 'Wrong party'])->assertOk()->assertJsonPath('status', 'cancelled');
        $statement = $this->api('GET', "reports/ledger/{$customer}")->json();
        $this->assertSame(0, (int) $statement['closing']);
    }

    public function test_companies_are_isolated(): void
    {
        $customer = $this->party('Mumbai Mart', '27');
        $v = $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => now()->toDateString(), 'party_ledger_id' => $customer,
            'items' => [['description' => 'Service', 'qty' => 1, 'rate' => 100, 'gst_rate' => 18]]])->json();

        $other = $this->postJson('/api/v1/auth/register', [
            'name' => 'Other', 'email' => 'other@example.com', 'password' => 'secret123',
            'business_name' => 'Other Co', 'state_code' => '24',
        ])->assertCreated()->json();

        $headers = ['Authorization' => "Bearer {$other['token']}", 'X-Company-Id' => $other['company_id']];
        $this->app['auth']->forgetGuards();
        $this->withHeaders($headers)->getJson("/api/v1/vouchers/{$v['id']}")->assertNotFound();
        $this->withHeaders($headers)->getJson("/api/v1/ledgers/{$customer}")->assertNotFound();

        $this->app['auth']->forgetGuards();
        $this->withHeaders([...$headers, 'X-Company-Id' => $this->companyId])->getJson('/api/v1/vouchers')->assertForbidden();
    }

    public function test_stock_below_zero_is_valued_below_zero_and_returns_keep_average_cost(): void
    {
        $customer = $this->party('Neg Mart', '27');
        $item = $this->item(); // 10 in opening at 300
        $d = now()->toDateString();
        $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => $d, 'party_ledger_id' => $customer, 'items' => [['item_id' => $item, 'qty' => 15, 'rate' => 500]]])->assertCreated();
        // a sales return at the sale price must not lift the average cost (Tally lowers outwards instead)
        $this->api('POST', 'vouchers', ['type' => 'credit_note', 'date' => $d, 'party_ledger_id' => $customer, 'items' => [['item_id' => $item, 'qty' => 1, 'rate' => 500]]])->assertCreated();
        $row = collect($this->api('GET', 'reports/stock')->json())->firstWhere('item_id', $item);
        $this->assertEquals(-4, $row['closing_qty']);
        $this->assertEquals(300, $row['rate']);
        $this->assertEquals(-1200, $row['value']);
        $this->assertEquals(-1200, $this->api('GET', "reports/profit-loss?from=$d&to=$d")->json('closing_stock'));
    }

    public function test_gst_returns_open_the_bills_behind_an_amount(): void
    {
        $d = now()->toDateString();
        $from = now()->startOfMonth()->toDateString();
        $to = now()->endOfMonth()->toDateString();
        $b2b = $this->party('Delhi Dealer', '07');
        $supplier = $this->party('Pune Supplier', '27', 'supplier');
        $item = $this->item();
        $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => $d, 'party_ledger_id' => $b2b, 'items' => [['item_id' => $item, 'qty' => 2, 'rate' => 500]]])->assertCreated();
        $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => $d, 'party_ledger_id' => $b2b, 'items' => [['item_id' => $item, 'qty' => 1, 'rate' => 500]]])->assertCreated();
        $this->api('POST', 'vouchers', ['type' => 'purchase', 'date' => $d, 'party_ledger_id' => $supplier, 'reference_no' => 'S-1', 'items' => [['item_id' => $item, 'qty' => 1, 'rate' => 300]]])->assertCreated();

        $g1 = $this->api('GET', "reports/gstr1?from=$from&to=$to")->json('summary.0');
        $drill = $this->api('GET', "reports/gst-drill?ret=gstr1&key=b2b&from=$from&to=$to")->assertOk()->json();
        $this->assertCount(2, $drill['bills']);
        $this->assertEquals($g1['txval'], $drill['total']['txval']);
        $this->assertSame('Delhi Dealer', $drill['parties'][0]['party']);
        $this->assertEquals(18, $drill['rates'][0]['rate']);

        $s31a = $this->api('GET', "reports/gstr3b?from=$from&to=$to")->json('s3_1.a');
        $this->assertEquals($s31a['igst'], $this->api('GET', "reports/gst-drill?ret=gstr3b&key=3.1a&from=$from&to=$to")->json('total.igst'));
        $this->assertCount(1, $this->api('GET', "reports/gst-drill?ret=gstr3b&key=4a5&from=$from&to=$to")->json('bills'));

        // GSTR-2A without a portal file: the taxed purchases of the books are listed, for any range
        $a = $this->api('GET', "reports/gstr2a?from=$from&to=$to")->assertOk()->json();
        $this->assertSame('in_books', $a['rows'][0]['status']);
        $this->assertSame(1, $this->api('GET', 'reports/gstr2a?period='.now()->format('Y-m'))->json('counts.in_books'));
    }
}
