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
}
