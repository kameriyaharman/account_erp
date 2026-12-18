<?php

namespace Tests\Feature;

use App\Models\Ledger;
use App\Models\Voucher;
use App\Services\TallyChunkedImport;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Tests\TestCase;

/** BUSY data export (.dat files, <BusyData> XML) through the same upload as Tally. */
class BusyImportTest extends TestCase
{
    use RefreshDatabase;

    private function company(string $email): array
    {
        $r = $this->postJson('/api/v1/auth/register', [
            'name' => 'Owner', 'email' => $email, 'password' => 'secret123', 'business_name' => 'Demo '.$email, 'state_code' => '07',
        ])->assertCreated()->json();
        $this->app['auth']->forgetGuards();

        return ['Authorization' => "Bearer {$r['token']}", 'X-Company-Id' => $r['company_id']];
    }

    /** The browser's way: slices, packed, in parts; then prepare and every step. Returns the summed result. */
    private function send(array $h, string $raw, string $id, int $slice = 700): array
    {
        foreach (str_split($raw, $slice) as $m => $part) {
            $this->withHeaders($h)->post('/api/v1/tally/upload-part', ['upload_id' => $id, 'member' => $m, 'index' => 0,
                'file' => UploadedFile::fake()->createWithContent('part', gzencode($part))], ['Accept' => 'application/json'])->assertOk();
        }
        do {
            $plan = $this->withHeaders($h)->postJson('/api/v1/tally/prepare', ['upload_id' => $id, 'gzip' => true])->assertOk()->json();
        } while (! $plan['done']);
        $sum = ['groups' => 0, 'ledgers' => 0, 'items' => 0, 'vouchers' => 0, 'cancelled' => 0, 'errors' => []];
        for ($n = 0; $n < $plan['steps']; $n++) {
            $r = $this->withHeaders($h)->postJson('/api/v1/tally/step', ['upload_id' => $id, 'step' => $n])->assertOk()->json();
            foreach (['groups', 'ledgers', 'items', 'vouchers', 'cancelled'] as $k) {
                $sum[$k] += $r[$k];
            }
            $sum['errors'] = [...$sum['errors'], ...$r['errors']];
            $sum['warnings'] = $r['warnings'] ?? [];
        }

        return $sum;
    }

    public function test_busy_masters_then_vouchers(): void
    {
        $h = $this->company('busy@example.com');
        TallyChunkedImport::$budget = 0;
        $m = $this->send($h, file_get_contents(base_path('tests/fixtures/busy-masters.dat')), 'busymasters1');
        $this->assertSame([], $m['errors']);
        $this->assertSame(1, $m['groups']); // only the user's own "Jaipur Debtors"; BUSY's built-in groups map to ours
        $this->assertSame(2, $m['items']);
        $this->assertStringContainsString('vouchers .dat file', $m['warnings'][0]); // no entries yet: points to BUSY's other file

        $party = Ledger::where('name', 'M/S R.K BOOT HOUSE')->with('group.parent')->first();
        $this->assertSame('party', $party->type);
        $this->assertSame('Jaipur Debtors', $party->group->name);
        $this->assertSame('06DTOPK8222A1ZT', $party->gstin);
        $this->assertSame('06', $party->state_code);
        $this->assertEquals(5000, Ledger::where('name', 'Cash')->value('opening_balance')); // BUSY -5000 = debit
        $pl = Ledger::where('name', 'Profit & Loss')->with('group')->first();
        $this->assertSame('Reserves & Surplus', $pl->group->name);
        $this->assertEquals(-32000, $pl->opening_balance);
        $this->assertSame('igst', Ledger::where('name', 'IGST Output')->value('tax_head'));
        $this->assertSame('sales', Ledger::where('name', 'Sales')->value('type'));

        $v = $this->send($h, file_get_contents(base_path('tests/fixtures/busy-vouchers.dat')), 'busyvouchers1');
        TallyChunkedImport::$budget = 20;
        $this->assertSame([], $v['errors']);
        $this->assertSame(4, $v['vouchers']);
        $this->assertSame(1, $v['cancelled']);

        $sale = Voucher::where('type', 'sales')->where('number', '1/2026-27')->with('items')->first();
        $this->assertEquals(33601, $sale->total);
        $this->assertEquals(32000.64, $sale->taxable_amount);
        $this->assertEquals(1600.03, $sale->igst);
        $this->assertSame('06', $sale->place_of_supply);
        $this->assertSame('Sent by OM SHIV TRANSPORT', $sale->narration);
        $this->assertCount(1, $sale->items);
        $this->assertEquals(336, $sale->items[0]->qty);
        $this->assertEquals(5, $sale->items[0]->gst_rate);

        $purchase = Voucher::where('type', 'purchase')->first();
        $this->assertSame('PS-88', $purchase->reference_no);
        $this->assertEquals(180, $purchase->igst);
        $receipt = Voucher::where('type', 'receipt')->first();
        $this->assertSame('M/S R.K BOOT HOUSE', $receipt->party_name);
        $this->assertSame('Cheque 1234 Müller', $receipt->narration); // BUSY writes ISO-8859-1
        $this->assertSame(1, Voucher::where('type', 'contra')->count());
        $this->assertSame('cancelled', Voucher::where('number', '52/2026-27')->value('status'));

        $this->assertEquals(0, $this->withHeaders($h)->getJson('/api/v1/reports/trial-balance?to=2027-03-31')->json('difference'));
        $stock = collect($this->withHeaders($h)->getJson('/api/v1/reports/stock?to=2027-03-31')->json());
        $this->assertEquals(164, $stock->firstWhere('name', 'LADIES SLIPPER')['closing_qty']);
        $this->assertEquals(10, $stock->firstWhere('name', 'MC SEAT')['closing_qty']);

        // the same file again adds nothing
        $again = $this->send($h, file_get_contents(base_path('tests/fixtures/busy-vouchers.dat')), 'busyvouchers2', 5000);
        $this->assertSame(0, $again['vouchers']);
    }

    public function test_busy_file_in_one_request(): void
    {
        $h = $this->company('busy1@example.com');
        $file = UploadedFile::fake()->createWithContent('20261218_Vh01042026.DAT', file_get_contents(base_path('tests/fixtures/busy-vouchers.dat')));
        $r = $this->withHeaders($h)->post('/api/v1/tally/import', ['file' => $file], ['Accept' => 'application/json'])->assertOk()->json();
        $this->assertSame([], $r['errors']);
        $this->assertSame(4, $r['vouchers']);
        $this->assertSame(1, $r['cancelled']);
    }
}
