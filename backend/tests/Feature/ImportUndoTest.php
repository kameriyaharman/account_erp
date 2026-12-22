<?php

namespace Tests\Feature;

use App\Models\Company;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class ImportUndoTest extends TestCase
{
    use RefreshDatabase;

    private array $h;

    private int $companyId;

    protected function setUp(): void
    {
        parent::setUp();
        $r = $this->postJson('/api/v1/auth/register', ['name' => 'O', 'email' => 'undo@example.com', 'password' => 'secret123', 'business_name' => 'Undo Co', 'state_code' => '27'])->assertCreated()->json();
        $this->h = ['Authorization' => "Bearer {$r['token']}", 'X-Company-Id' => $r['company_id']];
        $this->companyId = $r['company_id'];
    }

    private function api(string $m, string $uri, array $d = [])
    {
        return $this->withHeaders($this->h)->json($m, "/api/v1/$uri", $d);
    }

    private function code(): string
    {
        $code = $this->api('GET', 'delete-code')->assertOk()->json('code');
        Cache::put('delete-code:'.User::where('email', 'undo@example.com')->value('id').':'.$this->companyId, ['code' => $code, 'at' => now()->timestamp - 25], 600);

        return $code;
    }

    private function import(): array
    {
        $file = UploadedFile::fake()->createWithContent('wrong-company.xml', file_get_contents(base_path('tests/fixtures/tally-sample.xml')));

        return $this->withHeaders($this->h)->post('/api/v1/tally/import', ['file' => $file], ['Accept' => 'application/json'])->assertOk()->json();
    }

    private function rows(string $table): int
    {
        return DB::table($table)->where('company_id', $this->companyId)->count();
    }

    public function test_wrong_import_is_undone_once_and_books_are_as_before(): void
    {
        $before = ['vouchers' => $this->rows('vouchers'), 'ledgers' => $this->rows('ledgers'), 'items' => $this->rows('items'), 'units' => $this->rows('units'), 'account_groups' => $this->rows('account_groups')];
        $beginBefore = Company::find($this->companyId)->books_begin->toDateString();
        $cash = DB::table('ledgers')->where('company_id', $this->companyId)->where('name', 'Cash')->first();

        $res = $this->import();
        $this->assertNotNull($res['import_id']);
        $this->assertSame(5, $this->rows('vouchers') - $before['vouchers']);
        $this->assertEquals(5000, DB::table('ledgers')->where('id', $cash->id)->value('opening_balance'));

        $list = $this->api('GET', 'imports')->assertOk()->json();
        $this->assertCount(1, $list);
        $this->assertSame('wrong-company.xml', $list[0]['file_name']);
        $this->assertSame(5, $list[0]['counts']['vouchers']);
        $this->assertTrue($list[0]['can_undo']);

        $this->api('POST', "imports/{$res['import_id']}/undo", ['code' => 'WRONG'])->assertStatus(422);
        $out = $this->api('POST', "imports/{$res['import_id']}/undo", ['code' => $this->code()])->assertOk()->json('result');
        $this->assertSame(5, $out['entries']);

        // everything the import made is gone, the built-in Cash account has its old opening balance again
        foreach ($before as $table => $n) {
            $this->assertSame($n, $this->rows($table), $table);
        }
        $this->assertEquals($cash->opening_balance, DB::table('ledgers')->where('id', $cash->id)->value('opening_balance'));
        $this->assertSame($beginBefore, Company::find($this->companyId)->books_begin->toDateString());
        $this->assertSame(0, DB::table('ledger_entries')->where('company_id', $this->companyId)->count());

        // only once
        $this->api('POST', "imports/{$res['import_id']}/undo", ['code' => $this->code()])->assertStatus(422);
        $this->assertFalse($this->api('GET', 'imports')->json('0.can_undo'));

        // the master admin keeps a copy for 30 days
        $this->assertDatabaseHas('data_backups', ['company_id' => $this->companyId, 'kind' => 'import']);

        // the right file can come in again afterwards
        $this->assertSame(4, $this->import()['vouchers']);
    }

    public function test_accounts_used_by_own_entries_stay(): void
    {
        $res = $this->import();
        $gupta = DB::table('ledgers')->where('company_id', $this->companyId)->where('name', 'Gupta Stores')->value('id');
        $sales = DB::table('ledgers')->where('company_id', $this->companyId)->where('name', 'Sales GST 18%')->value('id');
        $mine = $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => '2026-12-01', 'party_ledger_id' => $gupta,
            'items' => [['description' => 'Repair work', 'ledger_id' => $sales, 'qty' => 1, 'rate' => 500]]])->assertCreated()->json('id');

        $out = $this->api('POST', "imports/{$res['import_id']}/undo", ['code' => $this->code()])->assertOk()->json('result');
        $this->assertGreaterThan(0, $out['kept']);
        $this->api('GET', "vouchers/$mine")->assertOk();
        $this->assertDatabaseHas('ledgers', ['id' => $gupta]);
        $this->assertDatabaseHas('ledgers', ['id' => $sales]);
        $this->assertDatabaseMissing('ledgers', ['company_id' => $this->companyId, 'name' => 'Delhi Supplies']);
        $this->assertEquals(0, $this->api('GET', 'reports/trial-balance?to=2027-03-31')->json('difference'));
    }

    public function test_big_file_in_steps_is_one_import(): void
    {
        $gz = gzencode(file_get_contents(base_path('tests/fixtures/tally-sample.xml')));
        $this->withHeaders($this->h)->post('/api/v1/tally/upload-part', ['upload_id' => 'undoparts1', 'index' => 0,
            'file' => UploadedFile::fake()->createWithContent('part', $gz)], ['Accept' => 'application/json'])->assertOk();
        $plan = $this->api('POST', 'tally/prepare', ['upload_id' => 'undoparts1', 'gzip' => true])->assertOk()->json();
        $this->assertGreaterThan(1, $plan['steps']);
        for ($n = 0; $n < $plan['steps']; $n++) {
            $r = $this->api('POST', 'tally/step', ['upload_id' => 'undoparts1', 'step' => $n, 'file_name' => 'big.xml'])->assertOk()->json();
        }
        $list = $this->api('GET', 'imports')->json();
        $this->assertCount(1, $list);
        $this->assertSame($list[0]['id'], $r['import_id']);
        $this->assertSame('big.xml', $list[0]['file_name']);

        $this->api('POST', "imports/{$r['import_id']}/undo", ['code' => $this->code()])->assertOk();
        $this->assertSame(0, $this->rows('vouchers'));
    }

    public function test_same_file_again_leaves_no_empty_import(): void
    {
        $this->import();
        $again = $this->import();
        $this->assertNull($again['import_id']);
        $this->assertCount(1, $this->api('GET', 'imports')->json());
    }

    /** An import made before undo existed: its rows have no run, like on the live site before 22-12-2026. */
    public function test_old_import_is_found_from_its_tally_entries_and_can_be_undone(): void
    {
        $before = ['ledgers' => $this->rows('ledgers'), 'items' => $this->rows('items'), 'account_groups' => $this->rows('account_groups'), 'units' => $this->rows('units')];
        $run = $this->import()['import_id'];
        $later = now()->addHour();
        foreach (\App\Models\ImportRun::TAGGED as $t) {
            DB::table($t)->where('import_run_id', $run)->update(['import_run_id' => null, 'created_at' => $later]);
        }
        DB::table('import_runs')->delete();

        // the user's own work two hours later stays
        $this->travel(3)->hours();
        $mine = $this->api('POST', 'ledgers', ['name' => 'My Own Party', 'type' => 'party', 'party_kind' => 'customer'])->assertCreated()->json('id');
        $sale = $this->api('POST', 'vouchers', ['type' => 'sales', 'date' => '2026-12-01', 'party_ledger_id' => $mine,
            'items' => [['description' => 'Service', 'qty' => 1, 'rate' => 1000]]])->assertCreated()->json('id');

        $list = $this->api('GET', 'imports')->assertOk()->json();
        $this->assertCount(1, $list);
        $this->assertTrue($list[0]['legacy']);
        $this->assertSame(5, $list[0]['counts']['vouchers']);
        $this->assertCount(1, $this->api('GET', 'imports')->json()); // found once only

        $p = $this->api('GET', "imports/{$list[0]['id']}/preview")->assertOk()->json();
        $this->assertSame(1, $p['other_entries']);
        $this->assertContains('Gupta Stores', $p['ledgers']);
        $this->assertNotContains('My Own Party', $p['ledgers']);
        $this->assertNotContains('Cash', $p['ledgers']);

        $this->api('POST', "imports/{$list[0]['id']}/undo", ['code' => $this->code()])->assertOk();
        $this->assertSame(1, $this->rows('vouchers'));
        $this->api('GET', "vouchers/$sale")->assertOk();
        $this->assertDatabaseHas('ledgers', ['id' => $mine]);
        foreach ($before as $t => $n) {
            $this->assertSame($n + ($t === 'ledgers' ? 1 : 0), $this->rows($t), $t);
        }
    }
}
