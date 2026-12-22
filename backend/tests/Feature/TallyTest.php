<?php

namespace Tests\Feature;

use App\Services\TallyChunkedImport;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Tests\TestCase;

class TallyTest extends TestCase
{
    use RefreshDatabase;

    private function company(string $email): array
    {
        $r = $this->postJson('/api/v1/auth/register', [
            'name' => 'Owner', 'email' => $email, 'password' => 'secret123', 'business_name' => 'Demo '.$email, 'state_code' => '27',
        ])->assertCreated()->json();
        $this->app['auth']->forgetGuards();

        return ['Authorization' => "Bearer {$r['token']}", 'X-Company-Id' => $r['company_id']];
    }

    private function upload(array $headers, string $xml)
    {
        $file = UploadedFile::fake()->createWithContent('tally.xml', $xml);

        return $this->withHeaders($headers)->post('/api/v1/tally/import', ['file' => $file], ['Accept' => 'application/json']);
    }

    public function test_import_tally_xml_keeps_books_balanced(): void
    {
        $h = $this->company('a@example.com');
        $res = $this->upload($h, file_get_contents(base_path('tests/fixtures/tally-sample.xml')))->assertOk()->json();

        $this->assertSame([], $res['errors']);
        $this->assertSame(4, $res['vouchers']);
        $this->assertSame(1, $res['cancelled']); // the cancelled payment comes in as a cancelled record
        $this->assertSame(0, $res['skipped']);
        $this->assertSame(1, $res['items']);
        $this->assertSame(1, $res['by_type']['Payment']['cancelled']);

        $tb = $this->withHeaders($h)->getJson('/api/v1/reports/trial-balance?to=2027-03-31')->json();
        $this->assertEquals(0, $tb['difference']);
        $bs = $this->withHeaders($h)->getJson('/api/v1/reports/balance-sheet?to=2027-03-31')->json();
        $this->assertEquals($bs['total_assets'], $bs['total_liabilities']);

        $gst = $this->withHeaders($h)->getJson('/api/v1/reports/gst-summary?from=2026-04-01&to=2027-03-31')->json();
        $this->assertEquals(90, $gst['net_payable']['cgst']);
        $this->assertEquals(-360, $gst['net_payable']['igst']);

        $stock = collect($this->withHeaders($h)->getJson('/api/v1/reports/stock?to=2027-03-31')->json())->firstWhere('name', 'Steel Bottle');
        $this->assertEquals(58, $stock['closing_qty']);

        // importing the same file again does not duplicate anything
        $again = $this->upload($h, file_get_contents(base_path('tests/fixtures/tally-sample.xml')))->json();
        $this->assertSame(0, $again['vouchers']);
    }

    public function test_big_file_in_parts_gives_same_result(): void
    {
        $h = $this->company('parts@example.com');
        $gz = gzencode(mb_convert_encoding(file_get_contents(base_path('tests/fixtures/tally-sample.xml')), 'UTF-16LE', 'UTF-8'));
        $size = (int) ceil(strlen($gz) / 3);
        foreach (str_split($gz, $size) as $i => $part) {
            $this->withHeaders($h)->post('/api/v1/tally/upload-part', ['upload_id' => 'abcdefgh12', 'index' => $i,
                'file' => UploadedFile::fake()->createWithContent('part', $part)], ['Accept' => 'application/json'])->assertOk();
        }
        $plan = $this->withHeaders($h)->postJson('/api/v1/tally/prepare', ['upload_id' => 'abcdefgh12', 'gzip' => true])->assertOk()->json();
        $sum = ['vouchers' => 0, 'cancelled' => 0, 'items' => 0];
        for ($n = 0; $n < $plan['steps']; $n++) {
            $r = $this->withHeaders($h)->postJson('/api/v1/tally/step', ['upload_id' => 'abcdefgh12', 'step' => $n])->assertOk()->json();
            $this->assertSame([], $r['errors']);
            foreach ($sum as $k => $v) {
                $sum[$k] += $r[$k];
            }
        }
        $this->assertSame(['vouchers' => 4, 'cancelled' => 1, 'items' => 1], $sum);
        $this->assertEquals(0, $this->withHeaders($h)->getJson('/api/v1/reports/trial-balance?to=2027-03-31')->json('difference'));
        $stock = collect($this->withHeaders($h)->getJson('/api/v1/reports/stock?to=2027-03-31')->json())->firstWhere('name', 'Steel Bottle');
        $this->assertEquals(58, $stock['closing_qty']);
        // the upload is gone once the last step ran
        $this->withHeaders($h)->postJson('/api/v1/tally/step', ['upload_id' => 'abcdefgh12', 'step' => 0])->assertStatus(422);
    }

    public function test_file_in_packed_slices_is_read_over_several_calls(): void
    {
        $h = $this->company('slices@example.com');
        $raw = mb_convert_encoding(file_get_contents(base_path('tests/fixtures/tally-sample.xml')), 'UTF-16LE', 'UTF-8');
        // odd slice size: cuts UTF-16 characters and tags in half, like the browser's fixed-size slices do
        $slices = str_split($raw, 1001);
        foreach ($slices as $m => $slice) {
            foreach (str_split(gzencode($slice), 400) as $i => $part) {
                $this->withHeaders($h)->post('/api/v1/tally/upload-part', ['upload_id' => 'slices1234', 'member' => $m, 'index' => $i,
                    'file' => UploadedFile::fake()->createWithContent('part', $part)], ['Accept' => 'application/json'])->assertOk();
            }
        }
        TallyChunkedImport::$budget = 0; // hand back after every slice
        $calls = 0;
        do {
            $plan = $this->withHeaders($h)->postJson('/api/v1/tally/prepare', ['upload_id' => 'slices1234', 'gzip' => true])->assertOk()->json();
            $calls++;
        } while (! $plan['done']);
        TallyChunkedImport::$budget = 20;
        $this->assertSame(count($slices), $calls);
        $sum = ['vouchers' => 0, 'cancelled' => 0];
        for ($n = 0; $n < $plan['steps']; $n++) {
            $r = $this->withHeaders($h)->postJson('/api/v1/tally/step', ['upload_id' => 'slices1234', 'step' => $n])->assertOk()->json();
            $this->assertSame([], $r['errors']);
            $sum['vouchers'] += $r['vouchers'];
            $sum['cancelled'] += $r['cancelled'];
        }
        $this->assertSame(['vouchers' => 4, 'cancelled' => 1], $sum);
        $this->assertArrayHasKey('warnings', $r); // the last step tells which dates the file covers
        $this->assertNotNull($r['last_date']);
        $this->assertEquals(0, $this->withHeaders($h)->getJson('/api/v1/reports/trial-balance?to=2027-03-31')->json('difference'));
    }

    public function test_bank_od_group_from_tally_is_a_bank_and_earlier_year_widens_books(): void
    {
        $h = $this->company('od@example.com');
        $led = fn ($n, $p, $o = '0') => '<TALLYMESSAGE><LEDGER NAME="'.$n.'"><PARENT>'.$p.'</PARENT><OPENINGBALANCE>'.$o.'</OPENINGBALANCE></LEDGER></TALLYMESSAGE>';
        $pay = fn ($g, $d) => '<TALLYMESSAGE><VOUCHER VCHTYPE="Payment"><GUID>'.$g.'</GUID><DATE>'.$d.'</DATE><VOUCHERTYPENAME>Payment</VOUCHERTYPENAME><VOUCHERNUMBER>'.$g.'</VOUCHERNUMBER>'
            .'<ALLLEDGERENTRIES.LIST><LEDGERNAME>Rent</LEDGERNAME><AMOUNT>-500</AMOUNT></ALLLEDGERENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME>ICICI OD</LEDGERNAME><AMOUNT>500</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER></TALLYMESSAGE>';
        $wrap = fn ($body) => '<ENVELOPE><BODY><DATA>'.$body.'</DATA></BODY></ENVELOPE>';
        $this->upload($h, $wrap('<TALLYMESSAGE><GROUP NAME="Bank OD A/c"><PARENT>Loans (Liability)</PARENT></GROUP></TALLYMESSAGE>'
            .$led('ICICI OD', 'Bank OD A/c', '4396898.21').$led('Rent', 'Indirect Expenses').$pay('p1', '20260410')))->assertOk();
        $banks = collect($this->withHeaders($h)->getJson('/api/v1/ledgers?type=cash,bank')->json('data'))->pluck('name');
        $this->assertContains('ICICI OD', $banks);
        // last year's file after this year's: books now begin a year earlier and last year's entry comes in
        $res = $this->upload($h, $wrap($pay('p0', '20250510')))->assertOk()->json();
        $this->assertSame(1, $res['vouchers']);
        $this->assertSame('2025-04-01', substr((string) $this->withHeaders($h)->getJson('/api/v1/company')->json('company.books_begin'), 0, 10));
    }

    public function test_last_year_tally_file_after_own_entries_and_period_warnings(): void
    {
        $h = $this->company('own@example.com');
        $bank = $this->withHeaders($h)->postJson('/api/v1/ledgers', ['name' => 'SBI Current', 'type' => 'bank'])->json('id');
        $cash = collect($this->withHeaders($h)->getJson('/api/v1/ledgers?type=cash')->json('data'))->first()['id'];
        $this->withHeaders($h)->postJson('/api/v1/vouchers', ['type' => 'contra', 'date' => '2026-05-04', 'from_ledger_id' => $bank,
            'to_ledger_id' => $cash, 'amount' => 100])->assertCreated();

        // Tally opening as on 1-4-25, and a file that stops at 30-06-25 (Tally's F2 period was last year)
        $xml = '<ENVELOPE><BODY><DATA><TALLYMESSAGE><LEDGER NAME="New Shiv Sagar Agro"><PARENT>Sundry Debtors</PARENT><OPENINGBALANCE>-393445</OPENINGBALANCE></LEDGER></TALLYMESSAGE>'
            .'<TALLYMESSAGE><LEDGER NAME="Owner Capital"><PARENT>Capital Account</PARENT><OPENINGBALANCE>393445</OPENINGBALANCE></LEDGER></TALLYMESSAGE>'
            .'<TALLYMESSAGE><VOUCHER VCHTYPE="Receipt"><GUID>r-25</GUID><DATE>20250402</DATE><VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME><VOUCHERNUMBER>25</VOUCHERNUMBER>'
            .'<ALLLEDGERENTRIES.LIST><LEDGERNAME>New Shiv Sagar Agro</LEDGERNAME><AMOUNT>10000</AMOUNT></ALLLEDGERENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><AMOUNT>-10000</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER></TALLYMESSAGE>'
            .'<TALLYMESSAGE><VOUCHER VCHTYPE="Receipt"><GUID>r-26</GUID><DATE>20250630</DATE><VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME><VOUCHERNUMBER>26</VOUCHERNUMBER>'
            .'<ALLLEDGERENTRIES.LIST><LEDGERNAME>New Shiv Sagar Agro</LEDGERNAME><AMOUNT>5000</AMOUNT></ALLLEDGERENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><AMOUNT>-5000</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER></TALLYMESSAGE>'
            .'</DATA></BODY></ENVELOPE>';
        $res = $this->upload($h, $xml)->assertOk()->json();
        $this->assertSame([], $res['errors']);
        $this->assertSame(2, $res['vouchers']); // last year's entries come in even though this year already has own entries
        $this->assertSame(['2025-04-02', '2025-06-30', '2025-04-01'], [$res['first_date'], $res['last_date'], substr($res['books_begin'], 0, 10)]);
        $this->assertCount(1, $res['warnings']);
        $this->assertStringContainsString('only up to 30-06-2025', $res['warnings'][0]);
        $this->assertEquals(0, $this->withHeaders($h)->getJson('/api/v1/reports/trial-balance?to=2027-03-31')->json('difference'));

        // a masters-only file says the entries are missing
        $masters = $this->upload($h, '<ENVELOPE><BODY><DATA><TALLYMESSAGE><LEDGER NAME="Rent"><PARENT>Indirect Expenses</PARENT></LEDGER></TALLYMESSAGE></DATA></BODY></ENVELOPE>')->assertOk()->json();
        $this->assertNull($masters['last_date']);
        $this->assertStringContainsString('no entries', $masters['warnings'][0]);
    }

    public function test_stock_journal_moves_stock_and_skips_explain_why(): void
    {
        $h = $this->company('sj@example.com');
        $item = fn ($n, $open) => '<TALLYMESSAGE><STOCKITEM NAME="'.$n.'"><BASEUNITS>Nos</BASEUNITS><OPENINGBALANCE> '.$open.' Nos</OPENINGBALANCE><OPENINGRATE>100.00/Nos</OPENINGRATE><OPENINGVALUE>-'.($open * 100).'</OPENINGVALUE></STOCKITEM></TALLYMESSAGE>';
        $xml = '<ENVELOPE><BODY><DATA>'.$item('Silver Bar', 50).$item('Silver Ring', 0)
            .'<TALLYMESSAGE><VOUCHER VCHTYPE="Stock Journal"><GUID>sj-1</GUID><DATE>20260410</DATE><VOUCHERTYPENAME>Stock Journal</VOUCHERTYPENAME><VOUCHERNUMBER>1</VOUCHERNUMBER><NARRATION>Rings made</NARRATION>'
            .'<INVENTORYENTRIESOUT.LIST><STOCKITEMNAME>Silver Bar</STOCKITEMNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><RATE>100.00/Nos</RATE><AMOUNT>1000.00</AMOUNT><ACTUALQTY> 10 Nos</ACTUALQTY></INVENTORYENTRIESOUT.LIST>'
            .'<INVENTORYENTRIESIN.LIST><STOCKITEMNAME>Silver Ring</STOCKITEMNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><RATE>200.00/Nos</RATE><AMOUNT>-1000.00</AMOUNT><ACTUALQTY> 5 Nos</ACTUALQTY></INVENTORYENTRIESIN.LIST>'
            .'</VOUCHER></TALLYMESSAGE>'
            .'<TALLYMESSAGE><VOUCHER VCHTYPE="Sales"><GUID>s-53</GUID><DATE>20260411</DATE><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><VOUCHERNUMBER>53</VOUCHERNUMBER><ISCANCELLED>Yes</ISCANCELLED></VOUCHER></TALLYMESSAGE>'
            .'<TALLYMESSAGE><VOUCHER VCHTYPE="Payment"><GUID>p-289</GUID><DATE>20260411</DATE><VOUCHERTYPENAME>Payment</VOUCHERTYPENAME><VOUCHERNUMBER>289</VOUCHERNUMBER><ISOPTIONAL>Yes</ISOPTIONAL>'
            .'<ALLLEDGERENTRIES.LIST><LEDGERNAME>Rent</LEDGERNAME><AMOUNT>-500</AMOUNT></ALLLEDGERENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><AMOUNT>500</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER></TALLYMESSAGE>'
            .'</DATA></BODY></ENVELOPE>';
        $res = $this->upload($h, $xml)->assertOk()->json();
        $this->assertSame([], $res['errors']);
        $this->assertSame(1, $res['vouchers']);
        $this->assertSame(1, $res['cancelled']);
        $this->assertSame(1, $res['skipped']);
        $this->assertSame(['imported' => 0, 'cancelled' => 1, 'skipped' => 0, 'failed' => 0], $res['by_type']['Sales']);
        $this->assertStringContainsString('Optional', implode(' ', $res['notes']));
        // the cancelled sale is listed (as cancelled) but has no amount
        $sale = collect($this->withHeaders($h)->getJson('/api/v1/vouchers?type=sales')->json('data'))->firstWhere('number', '53');
        $this->assertSame('cancelled', $sale['status']);
        $this->assertEquals(0, $sale['total']);

        $stock = collect($this->withHeaders($h)->getJson('/api/v1/reports/stock?to=2027-03-31')->json());
        $this->assertEquals(40, $stock->firstWhere('name', 'Silver Bar')['closing_qty']);
        $this->assertEquals(5, $stock->firstWhere('name', 'Silver Ring')['closing_qty']);
        $this->assertEquals(200, $stock->firstWhere('name', 'Silver Ring')['rate']);
        $again = $this->upload($h, $xml)->json();
        $this->assertSame([0, 0], [$again['vouchers'], $again['cancelled']]); // no duplicates
    }

    public function test_item_missing_from_masters_is_created_and_batch_kept(): void
    {
        $h = $this->company('autoitem@example.com');
        $xml = '<ENVELOPE><BODY><DATA><TALLYMESSAGE><VOUCHER VCHTYPE="Stock Journal"><GUID>sj-9</GUID><DATE>20260410</DATE><VOUCHERTYPENAME>Stock Journal</VOUCHERTYPENAME><VOUCHERNUMBER>9</VOUCHERNUMBER>'
            .'<INVENTORYENTRIESIN.LIST><STOCKITEMNAME>Gold Coin</STOCKITEMNAME><AMOUNT>-5000.00</AMOUNT><ACTUALQTY> 5 Nos</ACTUALQTY><BATCHALLOCATIONS.LIST><BATCHNAME>B-77</BATCHNAME></BATCHALLOCATIONS.LIST></INVENTORYENTRIESIN.LIST>'
            .'</VOUCHER></TALLYMESSAGE></DATA></BODY></ENVELOPE>';
        $res = $this->upload($h, $xml)->assertOk()->json();
        $this->assertSame([], $res['errors']);
        $this->assertSame(1, $res['vouchers']);
        $this->assertContains('Gold Coin', $res['auto_items']);
        $this->assertDatabaseHas('stock_movements', ['batch_no' => 'B-77']);
    }

    public function test_day_book_without_masters_creates_ledgers_and_keeps_same_numbers(): void
    {
        $h = $this->company('daybook@example.com');
        $v = fn (string $guid, string $type, string $no, array $lines, string $party = '') => '<TALLYMESSAGE><VOUCHER VCHTYPE="'.$type.'" ACTION="Create"><GUID>'.$guid.'</GUID><DATE>20260405</DATE><VOUCHERTYPENAME>'.$type.'</VOUCHERTYPENAME><VOUCHERNUMBER>'.$no.'</VOUCHERNUMBER><PARTYLEDGERNAME>'.$party.'</PARTYLEDGERNAME>'
            .implode('', array_map(fn ($l) => '<ALLLEDGERENTRIES.LIST><LEDGERNAME>'.$l[0].'</LEDGERNAME><AMOUNT>'.$l[1].'</AMOUNT></ALLLEDGERENTRIES.LIST>', $lines)).'</VOUCHER></TALLYMESSAGE>';
        $xml = '<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA>'
            .$v('g1', 'Receipt', '1', [['Asha Traders', '5000.00'], ['Union Bank', '-5000.00']], 'Asha Traders')
            ."<TALLYMESSAGE><COMPANY><NAME>Stray \u{FFFE} mark & co</NAME></COMPANY></TALLYMESSAGE>"
            .$v('g2', 'Payment', '1', [['Bank Charges', '-118.00'], ['Union Bank', '118.00']])
            .$v('g3', 'Journal', '1', [['Office Rent', '-2000.00'], ['Mr Landlord', '2000.00']])
            .$v('g4', 'Journal', '1', [['Office Rent', '-100.00'], ['Mr Landlord', '100.00']])
            .'</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>';
        // Tally writes UTF-16 with a byte-order mark
        $res = $this->upload($h, "\xFF\xFE".mb_convert_encoding($xml, 'UTF-16LE', 'UTF-8'))->assertOk()->json();

        $this->assertSame([], $res['errors']);
        $this->assertSame(4, $res['vouchers']);
        $this->assertContains('Union Bank (Bank Accounts)', $res['auto_ledgers']);
        $this->assertContains('Asha Traders (Sundry Debtors)', $res['auto_ledgers']);
        $this->assertContains('Bank Charges (Indirect Expenses)', $res['auto_ledgers']);
        $journals = collect($this->withHeaders($h)->getJson('/api/v1/vouchers?type=journal')->json('data'))->pluck('number')->sort()->values()->all();
        $this->assertSame(['1', '1-2'], $journals);

        // the same vouchers again: nothing new
        $again = $this->upload($h, $xml)->json();
        $this->assertSame(0, $again['vouchers']);
        $tb = $this->withHeaders($h)->getJson('/api/v1/reports/trial-balance?to=2027-03-31')->json();
        $this->assertEquals(0, $tb['difference']);
    }

    public function test_export_then_import_round_trip(): void
    {
        $a = $this->company('a@example.com');
        $this->upload($a, file_get_contents(base_path('tests/fixtures/tally-sample.xml')))->assertOk();
        $xml = $this->withHeaders($a)->get('/api/v1/tally/export?from=2026-04-01&to=2027-03-31')->assertOk()->getContent();
        $this->assertStringContainsString('<VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>', $xml);
        $this->assertStringContainsString('&#4; Any', $xml);

        $b = $this->company('b@example.com');
        $res = $this->upload($b, $xml)->assertOk()->json();
        $this->assertSame([], $res['errors']);
        $this->assertSame(4, $res['vouchers']);

        $this->app['auth']->forgetGuards();
        $tbA = $this->withHeaders($a)->getJson('/api/v1/reports/trial-balance?to=2027-03-31')->json();
        $this->app['auth']->forgetGuards();
        $tbB = $this->withHeaders($b)->getJson('/api/v1/reports/trial-balance?to=2027-03-31')->json();
        $this->assertEquals($tbA['total_debit'], $tbB['total_debit']);
        $this->assertEquals(0, $tbB['difference']);
    }

    public function test_export_balances_every_voucher_and_uses_tally_group_names(): void
    {
        $a = $this->company('x@example.com');
        $api = fn (string $m, string $uri, array $d = []) => $this->withHeaders($a)->json($m, "/api/v1/{$uri}", $d);
        $item = $api('POST', 'items', ['name' => 'Silver Ring', 'type' => 'goods', 'gst_rate' => 3, 'opening_qty' => 10, 'opening_value' => 1000])->assertCreated()->json('id');
        $party = $api('POST', 'ledgers', ['name' => 'Asha Stores', 'type' => 'party', 'party_kind' => 'customer'])->assertCreated()->json('id');
        $od = \App\Models\AccountGroup::withoutGlobalScopes()->where('company_id', $a['X-Company-Id'])->where('system_code', 'bank_od')->value('id');
        $api('POST', 'ledgers', ['name' => 'SBI OD', 'type' => 'bank', 'group_id' => $od])->assertCreated();
        // goods + a charge: both go to the Sales ledger
        $api('POST', 'vouchers', ['type' => 'sales', 'date' => '2026-05-10', 'party_ledger_id' => $party,
            'items' => [['item_id' => $item, 'description' => 'Silver Ring', 'qty' => 2, 'rate' => 500, 'gst_rate' => 3]],
            'charges' => [['name' => 'Packing', 'amount' => 100, 'gst_rate' => 3]]])->assertCreated();

        $xml = $this->withHeaders($a)->get('/api/v1/tally/export?from=2026-04-01&to=2027-03-31')->assertOk()->getContent();
        $doc = simplexml_load_string(\App\Services\TallyService::clean($xml));
        $this->assertSame(['Bank OD A/c'], array_map('strval', $doc->xpath('//LEDGER[@NAME="SBI OD"]/PARENT')));
        $this->assertStringNotContainsString('Bank OD Accounts', $xml);
        foreach ($doc->xpath('//VOUCHER') as $v) {
            $sum = 0.0;
            foreach ($v->xpath('ALLLEDGERENTRIES.LIST/AMOUNT | ALLINVENTORYENTRIES.LIST/AMOUNT') as $amt) {
                $sum += (float) $amt;
            }
            $this->assertEqualsWithDelta(0, $sum, 0.01, 'voucher '.$v->VOUCHERNUMBER.' does not balance');
        }
    }

    public function test_rejects_non_xml(): void
    {
        $h = $this->company('a@example.com');
        $this->upload($h, 'not xml at all')->assertUnprocessable();
    }

    public function test_non_tally_files_get_a_clear_message(): void
    {
        $h = $this->company('wrong@example.com');
        $this->assertStringContainsString('PDF', $this->upload($h, '%PDF-1.4 something')->assertUnprocessable()->json('errors.file.0'));
        $this->assertStringContainsString('printed report', $this->upload($h, '<ENVELOPE><DSPVCHDATE>1-Apr</DSPVCHDATE></ENVELOPE>')->assertUnprocessable()->json('errors.file.0'));
    }

    public function test_stock_journal_with_empty_ledger_tags_and_orders_left_out(): void
    {
        $h = $this->company('sj2@example.com');
        $item = fn ($n, $open) => '<TALLYMESSAGE><STOCKITEM NAME="'.$n.'"><BASEUNITS>MT</BASEUNITS><OPENINGBALANCE> '.$open.' MT</OPENINGBALANCE><OPENINGRATE>100.00/MT</OPENINGRATE><OPENINGVALUE>-'.($open * 100).'</OPENINGVALUE></STOCKITEM></TALLYMESSAGE>';
        // Tally Prime writes empty ledger lists in a stock journal
        $sj = '<TALLYMESSAGE><VOUCHER VCHTYPE="Stock Journal" ACTION="Create"><GUID>sj-e1</GUID><DATE>20260410</DATE><VOUCHERTYPENAME>Stock Journal</VOUCHERTYPENAME><VOUCHERNUMBER>1</VOUCHERNUMBER>'
            .'<ALLLEDGERENTRIES.LIST>      </ALLLEDGERENTRIES.LIST><LEDGERENTRIES.LIST></LEDGERENTRIES.LIST>'
            .'<INVENTORYENTRIESOUT.LIST><STOCKITEMNAME>Lime Stone</STOCKITEMNAME><AMOUNT>4000.00</AMOUNT><ACTUALQTY> 40 MT</ACTUALQTY><ACCOUNTINGALLOCATIONS.LIST></ACCOUNTINGALLOCATIONS.LIST></INVENTORYENTRIESOUT.LIST>'
            .'<INVENTORYENTRIESIN.LIST><STOCKITEMNAME>Quick Lime</STOCKITEMNAME><AMOUNT>-4000.00</AMOUNT><ACTUALQTY> 20 MT</ACTUALQTY><ACCOUNTINGALLOCATIONS.LIST></ACCOUNTINGALLOCATIONS.LIST></INVENTORYENTRIESIN.LIST>'
            .'</VOUCHER></TALLYMESSAGE>';
        $order = fn ($type) => '<TALLYMESSAGE><VOUCHER VCHTYPE="'.$type.'"><GUID>so-1</GUID><DATE>20260411</DATE><VOUCHERTYPENAME>'.$type.'</VOUCHERTYPENAME><VOUCHERNUMBER>SO1</VOUCHERNUMBER><PARTYLEDGERNAME>Asha</PARTYLEDGERNAME>'
            .'<ALLLEDGERENTRIES.LIST><LEDGERNAME>Asha</LEDGERNAME><AMOUNT>-483000</AMOUNT></ALLLEDGERENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME>Sales</LEDGERNAME><AMOUNT>483000</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER></TALLYMESSAGE>';
        $wrap = fn ($body) => '<ENVELOPE><BODY><DATA>'.$body.'</DATA></BODY></ENVELOPE>';

        // an earlier (older) upload brought the order in as a sale; simulate that by importing it under a sales type name
        $this->upload($h, $wrap($order('Sales')))->assertOk();
        $this->assertCount(1, $this->withHeaders($h)->getJson('/api/v1/vouchers?type=sales')->json('data'));

        $res = $this->upload($h, $wrap($item('Lime Stone', 100).$item('Quick Lime', 0).$sj.$order('Sales Order')))->assertOk()->json();
        $this->assertSame([], $res['errors']);
        $this->assertSame(1, $res['vouchers']);
        $this->assertStringContainsString('an order in Tally', implode(' ', $res['notes']));
        $this->assertCount(0, $this->withHeaders($h)->getJson('/api/v1/vouchers?type=sales')->json('data')); // the wrong sale is taken out
        $stock = collect($this->withHeaders($h)->getJson('/api/v1/reports/stock?to=2027-03-31')->json());
        $this->assertEquals(60, $stock->firstWhere('name', 'Lime Stone')['closing_qty']);
        $this->assertEquals(20, $stock->firstWhere('name', 'Quick Lime')['closing_qty']);
    }
}
