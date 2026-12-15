<?php

namespace Tests\Feature;

use App\Models\AccountGroup;
use App\Models\Company;
use App\Models\Ledger;
use App\Support\Gstin;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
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

    public function test_bill_can_have_own_terms_or_none(): void
    {
        $p = $this->party();
        $def = $this->sale($p)->json('id');
        $this->assertStringContainsString('Goods once sold', $this->api('GET', "vouchers/{$def}")->json('print.terms'));
        $own = $this->sale($p, ['meta' => ['terms' => "50% advance.\nDelivery in 7 days."]])->json('id');
        $this->api('GET', "vouchers/{$own}")->assertJsonPath('print.terms', "50% advance.\nDelivery in 7 days.");
        $none = $this->sale($p, ['meta' => ['terms_hide' => true]])->json('id');
        $this->api('GET', "vouchers/{$none}")->assertJsonPath('print.terms', null);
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
        $this->sale($p)->assertCreated()->assertJsonPath('number', 'A-102'); // follows the typed A-101

        $this->api('PUT', 'series', ['voucher_type' => 'sales', 'name' => 'Main', 'prefix' => 'SB', 'include_fy' => true, 'next_number' => 50, 'pad' => 4])->assertOk();
        $v = $this->sale($p)->assertCreated()->json();
        $this->assertStringStartsWith('SB/', $v['number']);
        $this->assertStringEndsWith('/0050', $v['number']);

        // change the number of a saved bill
        $this->api('PUT', "vouchers/{$v['id']}", ['date' => $v['date'], 'number' => 'SB-SPECIAL', 'party_ledger_id' => $p,
            'items' => [['description' => 'Bottle', 'qty' => 1, 'rate' => 500, 'gst_rate' => 18]]])->assertOk()->assertJsonPath('number', 'SB-SPECIAL');
        $this->assertCount(14, $this->api('GET', 'series')->assertOk()->json()); // Main for 13 types + Retail
    }

    public function test_typed_bill_number_is_followed_and_automatic_mode_locks_it(): void
    {
        $p = $this->party();
        $first = $this->sale($p)->assertCreated()->json('number'); // INV/yy-yy/0001
        $this->assertStringEndsWith('/0001', $first);
        $head = substr($first, 0, -4);

        // Automatic + manual (default): type 547 in the same style, next bill is 548
        $this->sale($p, ['number' => $head.'0547'])->assertCreated();
        $this->assertSame($head.'0548', $this->api('GET', 'vouchers/next-number?type=sales&date='.now()->toDateString())->json('number'));
        $this->sale($p)->assertCreated()->assertJsonPath('number', $head.'0548');
        // a back-dated gap filler does not move the counter back
        $this->sale($p, ['number' => $head.'0100'])->assertCreated();
        $this->sale($p)->assertCreated()->assertJsonPath('number', $head.'0549');
        // a plain 700 becomes the new style: next is 701
        $this->sale($p, ['number' => '700'])->assertCreated();
        $this->sale($p)->assertCreated()->assertJsonPath('number', '701');

        // Automatic: a typed number is ignored, the series number is used, and it cannot be changed later
        $this->api('PUT', 'series', ['voucher_type' => 'sales', 'name' => 'Main', 'prefix' => '', 'include_fy' => false, 'next_number' => 702, 'pad' => 1, 'numbering' => 'auto'])
            ->assertOk()->assertJsonPath('numbering', 'auto');
        $v = $this->sale($p, ['number' => '9999'])->assertCreated()->assertJsonPath('number', '702')->json();
        $this->api('PUT', "vouchers/{$v['id']}", ['date' => $v['date'], 'number' => 'X-1', 'party_ledger_id' => $p,
            'items' => [['description' => 'Bottle', 'qty' => 1, 'rate' => 500, 'gst_rate' => 18]]])->assertOk()->assertJsonPath('number', '702');
    }

    public function test_reference_and_buyer_order_no_are_kept(): void
    {
        $v = $this->sale($this->party(), ['reference_no' => 'REF-9', 'reference_date' => '2026-12-01', 'meta' => ['order_no' => 'PO/77', 'order_date' => '2026-11-30']])
            ->assertCreated()->json();
        $got = $this->api('GET', "vouchers/{$v['id']}")->assertOk();
        $got->assertJsonPath('reference_no', 'REF-9')->assertJsonPath('reference_date', '2026-12-01')
            ->assertJsonPath('meta.order_no', 'PO/77')->assertJsonPath('meta.order_date', '2026-11-30');
        $this->sale($v['party_ledger_id'], ['meta' => ['order_date' => 'not a date']])->assertStatus(422)->assertJsonValidationErrors('meta.order_date');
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

    public function test_sundry_debtors_follow_the_group_like_tally(): void
    {
        $a = $this->party();
        $this->sale($a)->assertCreated();
        $b = $this->api('POST', 'ledgers', ['name' => 'Advance Customer', 'type' => 'party', 'party_kind' => 'customer', 'opening_balance' => 500, 'opening_side' => 'cr'])->assertCreated()->json('id');
        $c = $this->api('POST', 'ledgers', ['name' => 'Paid Supplier', 'type' => 'party', 'party_kind' => 'supplier', 'opening_balance' => 300, 'opening_side' => 'dr'])->assertCreated()->json('id');

        $rec = collect($this->api('GET', 'reports/outstanding/receivable')->assertOk()->json());
        $this->assertEquals([$a => 1180, $b => -500], $rec->pluck('balance', 'ledger_id')->all());
        $pay = collect($this->api('GET', 'reports/outstanding/payable')->assertOk()->json());
        $this->assertEquals([$c => -300], $pay->pluck('balance', 'ledger_id')->all());

        $group = AccountGroup::withoutGlobalScopes()->where('company_id', $this->companyId)->where('system_code', 'sundry_debtors')->value('id');
        $sum = $this->api('GET', "reports/group/{$group}")->assertOk()->json();
        $this->assertSame('Sundry Debtors', $sum['group']['name']);
        $this->assertEquals(1180, $sum['debit']);
        $this->assertEquals(500, $sum['credit']);
        $bs = $this->api('GET', 'reports/balance-sheet')->assertOk()->json('layout.right');
        $ca = collect($bs)->firstWhere('label', 'Current Assets');
        $this->assertEquals(680, collect($ca['children'])->firstWhere('label', 'Sundry Debtors')['amount']);
        $this->assertEquals($group, collect($ca['children'])->firstWhere('label', 'Sundry Debtors')['group_id']);
    }

    public function test_depreciation_wdv_and_ledger_delete_rules(): void
    {
        $fa = AccountGroup::withoutGlobalScopes()->where('company_id', $this->companyId)->where('system_code', 'fixed_assets')->value('id');
        $from = Company::fyStartFor(now())->toDateString();
        $laptop = $this->api('POST', 'ledgers', ['name' => 'Laptop', 'type' => 'general', 'group_id' => $fa, 'opening_balance' => 100000, 'opening_side' => 'dr',
            'dep_method' => 'wdv', 'dep_rate' => 40, 'asset_category' => 'Computers'])->assertCreated()->json('id');
        $to = Carbon::parse($from)->addYear()->subDay()->toDateString();
        $s = $this->api('GET', 'reports/depreciation', ['from' => $from, 'to' => $to])->assertOk()->json();
        $this->assertEquals(40000, $s['rows'][0]['depreciation']);
        $this->api('POST', "reports/depreciation/post?from={$from}&to={$to}")->assertCreated();
        $s = $this->api('GET', 'reports/depreciation', ['from' => $from, 'to' => $to])->json();
        $this->assertEquals(40000, $s['rows'][0]['posted']);
        $this->assertEquals(0, $s['to_post']);
        $this->api('POST', "reports/depreciation/post?from={$from}&to={$to}")->assertStatus(422);
        $this->assertEquals(60000, $this->api('GET', "reports/ledger/{$laptop}", ['from' => $from, 'to' => $to])->json('closing'));

        // used account cannot be deleted; an unused one can
        $this->api('DELETE', "ledgers/{$laptop}")->assertStatus(422)->assertJsonPath('can_deactivate', true);
        $spare = $this->api('POST', 'ledgers', ['name' => 'Spare capital', 'type' => 'general'])->assertCreated()->json('id');
        $this->api('DELETE', "ledgers/{$spare}")->assertNoContent();
        $this->api('PUT', "ledgers/{$laptop}", ['name' => 'Laptop', 'type' => 'general', 'is_active' => false])->assertOk();
        $this->assertNotContains($laptop, collect($this->api('GET', 'ledgers')->json('data'))->pluck('id'));
        $this->assertContains($laptop, collect($this->api('GET', 'ledgers?with_inactive=1')->json('data'))->pluck('id'));
    }

    public function test_gstr1_tables_json_and_excel(): void
    {
        $b2b = $this->party(); // registered, same state (27)
        $this->sale($b2b)->assertCreated();
        $retail = $this->api('POST', 'ledgers', ['name' => 'Walk-in', 'type' => 'party', 'party_kind' => 'customer', 'state_code' => '27'])->assertCreated()->json('id');
        $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => now()->toDateString(), 'party_ledger_id' => $retail,
            'items' => [['description' => 'Cap', 'hsn_sac' => '6505', 'qty' => 1, 'rate' => 100, 'gst_rate' => 12]]])->assertCreated();
        $far = $this->api('POST', 'ledgers', ['name' => 'Delhi Buyer', 'type' => 'party', 'party_kind' => 'customer', 'state_code' => '07'])->assertCreated()->json('id');
        $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => now()->toDateString(), 'party_ledger_id' => $far,
            'items' => [['description' => 'Machine', 'hsn_sac' => '8479', 'qty' => 1, 'rate' => 200000, 'gst_rate' => 18]]])->assertCreated();

        $g = $this->api('GET', 'reports/gstr1')->assertOk()->json();
        $this->assertCount(1, $g['sections']['b2b']);
        $this->assertSame('R', $g['sections']['b2b'][0]['inv'][0]['inv_typ']);
        $this->assertCount(1, $g['sections']['b2cl']);
        $this->assertSame('07', $g['sections']['b2cl'][0]['pos']);
        $this->assertEquals(100, $g['sections']['b2cs'][0]['txval']);
        $this->assertSame('INTRA', $g['sections']['b2cs'][0]['sply_ty']);
        $this->assertNotEmpty($g['sections']['hsn']['hsn_b2c']);
        $this->assertEquals(3, $g['sections']['doc_issue']['doc_det'][0]['docs'][0]['totnum']);
        $this->assertNotEmpty($g['issues']); // the Bottle line has no HSN
        $json = json_decode($this->api('GET', 'reports/gstr1/json')->assertOk()->streamedContent(), true);
        $this->assertSame('hash', $json['hash']);
        $this->assertArrayHasKey('b2cl', $json);
        $this->api('GET', 'reports/gstr1/excel')->assertOk();
        $this->api('POST', 'reports/gstr1/email', ['email' => 'ca@example.com'])->assertStatus(409);
    }

    public function test_export_party_currency_invoice_and_gstr1_exports(): void
    {
        $us = $this->api('POST', 'ledgers', ['name' => 'Acme LLC', 'type' => 'party', 'party_kind' => 'customer', 'country' => 'United States', 'currency' => 'usd'])->assertCreated()->json();
        $this->assertSame('overseas', $us['gst_type']);
        $this->assertSame('96', $us['state_code']);
        $v = $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => now()->toDateString(), 'party_ledger_id' => $us['id'],
            'meta' => ['currency' => ['code' => 'USD', 'rate' => 83.5], 'export' => ['type' => 'WOPAY', 'port_code' => 'INDEL4', 'shipping_bill_no' => '1234567', 'shipping_bill_date' => now()->toDateString()]],
            'items' => [['description' => 'Video editing', 'hsn_sac' => '998386', 'qty' => 1, 'rate' => 1000, 'gst_rate' => 18]]])->assertCreated()->json();
        $this->assertEquals(83500, $v['total']);
        $this->assertEquals(0, $v['igst']);
        $this->assertEquals(1000, $v['meta']['currency']['fc_total']);
        $this->assertSame('96', $v['place_of_supply']);
        // with IGST paid
        $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => now()->toDateString(), 'party_ledger_id' => $us['id'],
            'meta' => ['currency' => ['code' => 'USD', 'rate' => 80], 'export' => ['type' => 'WPAY']],
            'items' => [['description' => 'Video', 'hsn_sac' => '998386', 'qty' => 1, 'rate' => 100, 'gst_rate' => 18]]])->assertCreated()->assertJsonPath('igst', '1440.00');

        $g = $this->api('GET', 'reports/gstr1')->assertOk()->json();
        $exp = collect($g['sections']['exp'])->keyBy('exp_typ');
        $this->assertSame('INDEL4', $exp['WOPAY']['inv'][0]['sbpcode']);
        $this->assertEquals(18, $exp['WOPAY']['inv'][0]['itms'][0]['rt']);
        $this->assertEquals(83500, $exp['WOPAY']['inv'][0]['itms'][0]['txval']);
        $this->assertEquals(1440, $exp['WPAY']['inv'][0]['itms'][0]['iamt']);
        // a party moved abroad later: old tax-free bills follow
        $old = $this->api('POST', 'ledgers', ['name' => 'Old Client', 'type' => 'party', 'party_kind' => 'customer', 'state_code' => '27'])->assertCreated()->json('id');
        $b = $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => now()->toDateString(), 'party_ledger_id' => $old,
            'items' => [['description' => 'Work', 'hsn_sac' => '998386', 'qty' => 1, 'rate' => 500, 'gst_rate' => 0]]])->assertCreated()->json('id');
        $this->api('PUT', "ledgers/{$old}", ['name' => 'Old Client', 'type' => 'party', 'party_kind' => 'customer', 'country' => 'Canada'])->assertOk();
        $this->assertSame('96', $this->api('GET', "vouchers/{$b}")->json('place_of_supply'));
    }

    public function test_quotation_and_orders_do_not_touch_books_and_convert_to_invoice(): void
    {
        $party = $this->party();
        $q = $this->api('POST', 'vouchers', ['type' => 'quotation', 'date' => now()->toDateString(), 'party_ledger_id' => $party,
            'items' => [['description' => 'Bottle', 'qty' => 2, 'rate' => 500, 'gst_rate' => 18]]])->assertCreated()->json();
        $this->assertSame('open', $q['status']);
        $this->assertStringStartsWith('QT/', $q['number']);
        $this->assertEquals(1180, $q['total']);
        $this->assertCount(0, $q['entries']);
        $this->api('POST', 'vouchers', ['type' => 'purchase_order', 'date' => now()->toDateString(), 'party_ledger_id' => $party,
            'items' => [['description' => 'Cap', 'qty' => 1, 'rate' => 100]]])->assertCreated();

        $this->assertEquals(0, $this->api('GET', "reports/ledger/{$party}")->json('closing'));
        $this->assertCount(0, $this->api('GET', 'vouchers')->json('data'), 'Quotations stay out of the normal lists');
        $this->assertCount(0, $this->api('GET', 'reports/day-book')->json());
        $this->assertCount(1, $this->api('GET', 'vouchers?type=quotation')->json('data'));
        $this->assertSame(['proforma', 'sales_order', 'sales'], $this->api('GET', "vouchers/{$q['id']}")->json('print.converts_to'));

        $inv = $this->sale($party, ['source_id' => $q['id']])->assertCreated()->json();
        $this->assertSame($q['number'], $inv['meta']['source']['number']);
        $q2 = $this->api('GET', "vouchers/{$q['id']}")->json();
        $this->assertSame('converted', $q2['status']);
        $this->assertSame($inv['number'], $q2['meta']['converted_to']['number']);
        $this->assertEquals(1180, $this->api('GET', "reports/ledger/{$party}")->json('closing'));
    }

    public function test_einvoice_json_lists_missing_details_then_imports_portal_result(): void
    {
        $party = $this->party(['address' => '12 MG Road', 'city' => 'Pune', 'pincode' => '411001', 'state_code' => '27']);
        $v = $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => '2026-12-08', 'party_ledger_id' => $party,
            'items' => [['description' => 'Quick lime', 'hsn_sac' => '25221000', 'unit' => 'MTS', 'qty' => 2, 'rate' => 500, 'gst_rate' => 5]]])->assertCreated()->json();

        $r = $this->api('GET', "vouchers/{$v['id']}/einvoice-json")->assertOk()->json();
        $this->assertContains('Add your 6-digit PIN code in Settings.', $r['problems']);
        $j = $r['json'];
        $this->assertSame('1.1', $j['Version']);
        $this->assertSame('INV', $j['DocDtls']['Typ']);
        $this->assertSame('08/12/2026', $j['DocDtls']['Dt']);
        $this->assertSame(411001, $j['BuyerDtls']['Pin']);
        $this->assertSame('MTS', $j['ItemList'][0]['Unit']);
        $this->assertEquals(1000, $j['ValDtls']['AssVal']);
        $this->assertEquals(25, $j['ValDtls']['CgstVal']);
        $this->assertEquals(1050, $j['ValDtls']['TotInvVal']);
        $this->assertStringStartsWith('einvoice-', $r['file_name']);

        $irn = str_repeat('ab12', 16);
        $payload = rtrim(strtr(base64_encode(json_encode(['data' => json_encode(['Irn' => $irn, 'AckNo' => 172621869013026, 'AckDt' => '2026-12-08 19:19:00'])])), '+/', '-_'), '=');
        $qr = "eyJhbGciOiJSUzI1NiJ9.{$payload}.c2ln";
        $res = $this->api('POST', "vouchers/{$v['id']}/einvoice-result", ['text' => $qr])->assertOk()->json();
        $this->assertSame(['einvoice'], $res['found']);
        $meta = $this->api('GET', "vouchers/{$v['id']}")->json('meta');
        $this->assertSame($irn, $meta['einvoice']['irn']);
        $this->assertSame('172621869013026', $meta['einvoice']['ack_no']);
        $this->assertSame('2026-12-08', $meta['einvoice']['ack_date']);
        $this->assertSame($qr, $meta['einvoice']['signed_qr']);

        $this->api('POST', "vouchers/{$v['id']}/einvoice-result", ['text' => json_encode(['EwbNo' => 731697186990, 'EwbDt' => '2026-12-08 19:19:00'])])->assertOk();
        $this->assertSame('731697186990', $this->api('GET', "vouchers/{$v['id']}")->json('meta.eway.ewb_no'));
        $this->api('POST', "vouchers/{$v['id']}/einvoice-result", ['text' => 'hello'])->assertUnprocessable();
        $this->assertNotEmpty($this->api('GET', "vouchers/{$v['id']}/einvoice-json?kind=eway")->json('json.billLists'));
    }

    public function test_alt_unit_inclusive_rate_delete_and_many_parties_receipt(): void
    {
        $party = $this->party();
        $pcs = $this->api('GET', 'units')->json();
        $pcsId = collect($pcs)->firstWhere('name', 'PCS')['id'];
        $item = $this->api('POST', 'items', ['name' => 'Glass', 'type' => 'goods', 'unit_id' => $pcsId, 'gst_rate' => 18, 'sale_price' => 118,
            'price_includes_tax' => true, 'alt_unit' => 'BOX', 'alt_factor' => 12])->assertCreated()->json();
        $this->assertSame('BOX', $item['alt_unit']);

        // 2 boxes at 1,180 a box, GST inside the rate: 2,000 taxable + 360 GST; stock goes out 24 pcs
        $v = $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => now()->toDateString(), 'party_ledger_id' => $party, 'items' => [['item_id' => $item['id'], 'qty' => 2, 'unit' => 'BOX', 'rate' => 1180, 'gst_rate' => 18, 'price_includes_tax' => true]]])->assertCreated()->json();
        $this->assertEquals(2000, $v['taxable_amount']);
        $this->assertEquals(2360, $v['total']);
        $this->assertEquals(12, $v['items'][0]['unit_factor']);
        $this->assertTrue((bool) $v['items'][0]['price_includes_tax']);
        $stock = collect($this->api('GET', 'reports/stock')->json('items') ?? $this->api('GET', 'reports/stock')->json())->firstWhere('item_id', $item['id']);
        $this->assertEquals(24, $stock['outward']);

        // delete removes it from the books
        $this->api('DELETE', "vouchers/{$v['id']}")->assertNoContent();
        $this->api('GET', "vouchers/{$v['id']}")->assertNotFound();
        $this->assertEquals(0, $this->api('GET', "reports/ledger/{$party}")->json('closing'));

        // one bank receipt from two customers
        $other = $this->api('POST', 'ledgers', ['name' => 'Ravi GPay', 'type' => 'party', 'party_kind' => 'customer'])->assertCreated()->json('id');
        $bank = $this->api('POST', 'ledgers', ['name' => 'SBI', 'type' => 'bank'])->assertCreated()->json('id');
        $r = $this->api('POST', 'vouchers', ['type' => 'receipt', 'date' => now()->toDateString(), 'entries' => [
            ['ledger_id' => $bank, 'debit' => 1500],
            ['ledger_id' => $party, 'credit' => 1000, 'narration' => 'GPay 123'],
            ['ledger_id' => $other, 'credit' => 500, 'narration' => 'GPay 456'],
        ]])->assertCreated()->json();
        $this->assertEquals(1500, $r['total']);
        $this->assertEquals(-1000, $this->api('GET', "reports/ledger/{$party}")->json('closing'));
    }

    public function test_pin_to_pin_distance_estimate(): void
    {
        $r = $this->getJson('/api/v1/distance?from=342902&to=482002')->assertOk()->json();
        $this->assertGreaterThan(800, $r['km']);
        $this->assertLessThan(1110, $r['km']); // never above the portal's own figure (1,109 km) + 10%
        $this->assertNull($this->getJson('/api/v1/distance?from=999999&to=482002')->json('km'));
    }

    public function test_stock_journal_moves_stock_only_and_registers(): void
    {
        $kg = collect($this->api('GET', 'units')->json())->first()['id'];
        $sugar = $this->api('POST', 'items', ['name' => 'Sugar bulk', 'type' => 'goods', 'unit_id' => $kg, 'gst_rate' => 5, 'opening_qty' => 100, 'opening_value' => 4000])->assertCreated()->json('id');
        $pack = $this->api('POST', 'items', ['name' => 'Sugar 1kg pack', 'type' => 'goods', 'unit_id' => $kg, 'gst_rate' => 5])->assertCreated()->json('id');

        $v = $this->api('POST', 'vouchers', ['type' => 'stock_journal', 'date' => now()->toDateString(), 'narration' => 'Packing', 'stock_lines' => [
            ['item_id' => $sugar, 'direction' => 'out', 'qty' => 50],
            ['item_id' => $pack, 'direction' => 'in', 'qty' => 50],
        ]])->assertCreated()->json();
        $this->assertStringStartsWith('SJ', $v['number']);
        $this->assertEquals(2000, $v['total']); // 50 kg at average cost 40
        $this->assertCount(0, $v['entries']);

        $stock = collect($this->api('GET', 'reports/stock')->json());
        $this->assertEquals(50, $stock->firstWhere('item_id', $sugar)['closing_qty']);
        $this->assertEquals(50, $stock->firstWhere('item_id', $pack)['closing_qty']);
        $this->assertEquals(40, $stock->firstWhere('item_id', $pack)['rate']);

        $this->api('GET', 'reports/register/stock_journal')->assertOk()->assertJsonCount(1);
        $led = $this->api('GET', "reports/stock/{$sugar}")->assertOk()->json();
        $this->assertEquals(100, $led['opening_qty']);
        $this->assertEquals(50, $led['closing_qty']);
        $this->assertSame('stock_journal', $led['rows'][0]['type']);
        $this->api('GET', 'vouchers?type=stock_journal')->assertOk()->assertJsonPath('data.0.account_label', 'Packing');

        // journal register carries the Dr / Cr accounts
        $cash = Ledger::where('company_id', $this->companyId)->where('type', 'cash')->value('id');
        $rent = $this->api('POST', 'ledgers', ['name' => 'Rent', 'type' => 'general', 'group_id' => AccountGroup::where('company_id', $this->companyId)->where('name', 'Indirect Expenses')->value('id')])->assertCreated()->json('id');
        $this->api('POST', 'vouchers', ['type' => 'journal', 'date' => now()->toDateString(), 'entries' => [['ledger_id' => $rent, 'debit' => 500], ['ledger_id' => $cash, 'credit' => 500]]])->assertCreated();
        $this->assertCount(2, $this->api('GET', 'reports/register/journal')->json('0.entries'));

        // Tally export skips stock journals instead of failing
        $this->api('GET', 'tally/export')->assertOk();
    }

    public function test_bill_can_pick_its_own_bank(): void
    {
        $bank = fn ($name, $no) => $this->api('POST', 'ledgers', ['name' => $name, 'type' => 'bank', 'group_id' => AccountGroup::where('company_id', $this->companyId)->where('name', 'Bank Accounts')->value('id'), 'bank_account_no' => $no, 'bank_ifsc' => 'HDFC0000001'])->assertCreated()->json('id');
        $bank('HDFC', '111');
        $sbi = $bank('SBI', '222');
        $this->api('PUT', "ledgers/{$sbi}", ['name' => 'SBI Current', 'type' => 'bank', 'group_id' => Ledger::find($sbi)->group_id, 'bank_account_no' => '333'])->assertOk();
        $party = $this->party();
        $v = $this->sale($party, ['meta' => ['bank_ledger_id' => $sbi]])->assertCreated()->json('id');
        $this->assertSame('333', $this->api('GET', "vouchers/{$v}")->json('print.bank.account_no'));
        $w = $this->sale($party)->assertCreated()->json('id');
        $this->assertSame('111', $this->api('GET', "vouchers/{$w}")->json('print.bank.account_no'));
    }

    public function test_cash_sale_can_carry_an_optional_customer_name(): void
    {
        $cash = collect($this->api('GET', 'ledgers?type=cash')->json('data'))->first()['id'];
        $v = $this->sale($cash, ['party_name' => 'Ramesh Kumar', 'meta' => ['cash_customer' => ['name' => 'Ramesh Kumar', 'phone' => '9876543210']]])->assertCreated()->json();
        $this->assertSame('Ramesh Kumar', $v['party_name']);
        $this->assertSame('Ramesh Kumar', $this->api('GET', "vouchers/{$v['id']}")->json('meta.cash_customer.name'));
        $row = collect($this->api('GET', 'vouchers?type=sales')->json('data'))->firstWhere('id', $v['id']);
        $this->assertSame('Ramesh Kumar (cash)', $row['account_label']);

        // without a name it stays a plain cash bill
        $plain = $this->sale($cash)->assertCreated()->json();
        $this->assertSame('Cash', $plain['party_name']);
    }
}
