<?php

namespace Tests\Feature;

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
        $this->assertSame(1, $res['skipped']); // the cancelled payment
        $this->assertSame(1, $res['items']);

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
        $sum = ['vouchers' => 0, 'skipped' => 0, 'items' => 0];
        for ($n = 0; $n < $plan['steps']; $n++) {
            $r = $this->withHeaders($h)->postJson('/api/v1/tally/step', ['upload_id' => 'abcdefgh12', 'step' => $n])->assertOk()->json();
            $this->assertSame([], $r['errors']);
            foreach ($sum as $k => $v) {
                $sum[$k] += $r[$k];
            }
        }
        $this->assertSame(['vouchers' => 4, 'skipped' => 1, 'items' => 1], $sum);
        $this->assertEquals(0, $this->withHeaders($h)->getJson('/api/v1/reports/trial-balance?to=2027-03-31')->json('difference'));
        $stock = collect($this->withHeaders($h)->getJson('/api/v1/reports/stock?to=2027-03-31')->json())->firstWhere('name', 'Steel Bottle');
        $this->assertEquals(58, $stock['closing_qty']);
        // the upload is gone once the last step ran
        $this->withHeaders($h)->postJson('/api/v1/tally/step', ['upload_id' => 'abcdefgh12', 'step' => 0])->assertStatus(422);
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
}
