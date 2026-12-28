<?php

namespace Tests\Feature;

use App\Models\User;
use App\Support\Gstin;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Client requirement points 8-9: item groups, and no Tally import from another GSTIN. */
class ClientRequirement2Test extends TestCase
{
    use RefreshDatabase;

    private array $h;

    private int $companyId;

    private string $own;

    private string $other;

    private function gstin(string $pan): string
    {
        return '08'.$pan.'1Z'.Gstin::checkDigit('08'.$pan.'1Z');
    }

    protected function setUp(): void
    {
        parent::setUp();
        $this->own = $this->gstin('AAPFU0939F');
        $this->other = $this->gstin('ABCDE1234F');
        [$this->h, $this->companyId] = $this->company('own@example.com', 'Ramdev Bricks', $this->own);
    }

    private function company(string $email, string $name, ?string $gstin): array
    {
        $r = $this->postJson('/api/v1/auth/register', ['name' => 'O', 'email' => $email, 'password' => 'secret123', 'business_name' => $name, 'state_code' => '08'] + ($gstin ? ['gstin' => $gstin] : []))->assertCreated()->json();

        return [['Authorization' => "Bearer {$r['token']}", 'X-Company-Id' => $r['company_id']], $r['company_id']];
    }

    private function api(string $m, string $uri, array $d = [], ?array $h = null)
    {
        $this->app['auth']->forgetGuards();

        return $this->withHeaders($h ?? $this->h)->json($m, "/api/v1/$uri", $d);
    }

    /** A Tally file: $messages inside the envelope, with the company name Tally writes in the header. */
    private function xml(string $company, string ...$messages): string
    {
        return "<ENVELOPE><BODY><IMPORTDATA><REQUESTDESC><STATICVARIABLES><SVCURRENTCOMPANY>$company</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA>"
            .implode('', array_map(fn ($m) => "<TALLYMESSAGE>$m</TALLYMESSAGE>", $messages)).'</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>';
    }

    private function receipt(string $n, ?string $gstin): string
    {
        // the party's own GSTIN is in the voucher too, and must not be taken for the company's
        return "<VOUCHER VCHTYPE=\"Receipt\"><GUID>g-$n</GUID><DATE>20260405</DATE><VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME><VOUCHERNUMBER>$n</VOUCHERNUMBER><PARTYGSTIN>27AAPFU0939F1ZV</PARTYGSTIN>"
            .($gstin ? "<GSTREGISTRATION TAXTYPE=\"GST\" TAXREGISTRATION=\"$gstin\">Rajasthan Registration</GSTREGISTRATION><CMPGSTIN>$gstin</CMPGSTIN>" : '')
            .'<ALLLEDGERENTRIES.LIST><LEDGERNAME>Gupta</LEDGERNAME><AMOUNT>100.00</AMOUNT></ALLLEDGERENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><AMOUNT>-100.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>';
    }

    private function prepare(string $xml, string $id, ?array $h = null)
    {
        $h ??= $this->h;
        $this->app['auth']->forgetGuards();
        $this->withHeaders($h)->post('/api/v1/tally/upload-part', ['upload_id' => $id, 'member' => 0, 'index' => 0, 'file' => UploadedFile::fake()->createWithContent('part', $xml)], ['Accept' => 'application/json'])->assertOk();

        return $this->api('POST', 'tally/prepare', ['upload_id' => $id, 'gzip' => false], $h);
    }

    private function direct(string $xml, ?array $h = null)
    {
        $this->app['auth']->forgetGuards();

        return $this->withHeaders($h ?? $this->h)->post('/api/v1/tally/import', ['file' => UploadedFile::fake()->createWithContent('d.xml', $xml)], ['Accept' => 'application/json']);
    }

    public function test_file_of_another_gstin_is_refused_and_nothing_comes_in(): void
    {
        $xml = $this->xml('Wrong Traders', $this->receipt('1', $this->other));
        $msg = $this->prepare($xml, 'wronggst01')->assertStatus(422)->json('message');
        $this->assertStringContainsString($this->other, $msg);
        $this->assertStringContainsString($this->own, $msg);
        $this->api('POST', 'tally/step', ['upload_id' => 'wronggst01', 'step' => 0])->assertStatus(422);
        $this->direct($xml)->assertStatus(422);

        // masters only: Tally's GST registration master names the GSTIN
        $masters = $this->xml('Wrong Traders', "<TAXUNIT NAME=\"Rajasthan Registration\" TAXTYPE=\"GST\" TAXREGISTRATION=\"{$this->other}\"/>", '<UNIT NAME="Trolley"><NAME>Trolley</NAME><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT></UNIT>');
        $this->prepare($masters, 'wronggst02')->assertStatus(422);

        $this->assertSame(0, DB::table('vouchers')->where('company_id', $this->companyId)->count());
        $this->assertSame(0, DB::table('import_runs')->where('company_id', $this->companyId)->count());
        $this->assertFalse(DB::table('units')->where('company_id', $this->companyId)->where('name', 'Trolley')->exists());

        // a company without a GSTIN is told to save it first
        [$h] = $this->company('nogst@example.com', 'New Co', null);
        $this->assertStringContainsString('has no GSTIN saved', $this->prepare($xml, 'wronggst03', $h)->assertStatus(422)->json('message'));
    }

    public function test_same_gstin_comes_in_and_unclear_files_are_asked_about(): void
    {
        $plan = $this->prepare($this->xml('Any Name In Tally', $this->receipt('1', $this->own)), 'samegst001')->assertOk()->json();
        $this->assertNull($plan['question']);
        for ($n = 0; $n < $plan['steps']; $n++) {
            $this->api('POST', 'tally/step', ['upload_id' => 'samegst001', 'step' => $n])->assertOk();
        }
        $this->assertSame(1, DB::table('vouchers')->where('company_id', $this->companyId)->count());

        // no GSTIN in the file: the company name decides if we ask
        $this->assertNull($this->prepare($this->xml('RAMDEV BRICKS - (26-27)', $this->receipt('2', null)), 'samegst002')->assertOk()->json('question'));
        $this->assertStringContainsString('Gupta &amp; Sons', htmlspecialchars($this->prepare($this->xml('Gupta &amp; Sons', $this->receipt('3', null)), 'samegst003')->assertOk()->json('question')));
        // two registrations in one Tally company
        $this->assertStringContainsString($this->other, $this->prepare($this->xml('Ramdev Bricks', $this->receipt('4', $this->own), $this->receipt('5', $this->other)), 'samegst004')->assertOk()->json('question'));
    }

    public function test_item_groups_filter_stock_and_survive_delete(): void
    {
        $building = $this->api('POST', 'item-groups', ['name' => 'Building'])->assertCreated()->json('id');
        $bricks = $this->api('POST', 'item-groups', ['name' => 'Bricks', 'parent_id' => $building])->assertCreated()->json('id');
        $this->api('POST', 'item-groups', ['name' => 'Bricks'])->assertStatus(422);
        $item = $this->api('POST', 'items', ['name' => 'Fire Bricks', 'type' => 'goods', 'gst_rate' => 5, 'opening_qty' => 10, 'opening_value' => 100, 'item_group_id' => $bricks])->assertCreated()->json('id');
        $loose = $this->api('POST', 'items', ['name' => 'Cement', 'type' => 'goods', 'gst_rate' => 18])->assertCreated()->json('id');

        $row = collect($this->api('GET', 'reports/stock')->assertOk()->json())->firstWhere('item_id', $item);
        $this->assertSame([$bricks, 'Bricks'], [$row['group_id'], $row['group']]);

        $this->api('POST', 'item-groups/assign', ['item_ids' => [$item, $loose], 'item_group_id' => $bricks])->assertOk()->assertJson(['moved' => 2]);

        // another company can neither use nor move them
        [$h] = $this->company('x@example.com', 'X', null);
        $this->api('POST', 'items', ['name' => 'Y', 'type' => 'goods', 'gst_rate' => 5, 'item_group_id' => $bricks], $h)->assertStatus(422);
        $this->api('POST', 'item-groups/assign', ['item_ids' => [$item], 'item_group_id' => null], $h)->assertOk()->assertJson(['moved' => 0]);

        // deleting a group keeps the items: they move to the group above
        $this->api('DELETE', "item-groups/$bricks")->assertNoContent();
        $this->assertSame($building, $this->api('GET', "items/$item")->json('item_group_id'));
    }

    public function test_tally_stock_groups_come_in_go_out_and_are_undone(): void
    {
        $own = $this->api('POST', 'items', ['name' => 'Old Tile', 'type' => 'goods', 'gst_rate' => 18])->assertCreated()->json('id');
        $xml = $this->xml('Ramdev Bricks',
            '<STOCKGROUP NAME="Fire Bricks"><PARENT>Bricks</PARENT></STOCKGROUP>',
            '<STOCKGROUP NAME="Bricks"><PARENT>&#4; Primary</PARENT></STOCKGROUP>',
            '<STOCKITEM NAME="FB 9 inch"><PARENT>Fire Bricks</PARENT></STOCKITEM>',
            '<STOCKITEM NAME="Loose Sand"><PARENT>&#4; Primary</PARENT></STOCKITEM>',
            '<STOCKITEM NAME="Old Tile"><PARENT>Tiles</PARENT></STOCKITEM>');
        $res = $this->direct($xml)->assertOk()->json();
        $this->assertSame(3, $res['item_groups']);

        $g = DB::table('item_groups')->where('company_id', $this->companyId)->get()->keyBy('name');
        $this->assertSame($g['Bricks']->id, $g['Fire Bricks']->parent_id);
        $this->assertNull($g['Bricks']->parent_id);
        $groupOf = fn (string $n) => DB::table('items')->where('company_id', $this->companyId)->where('name', $n)->value('item_group_id');
        $this->assertSame($g['Fire Bricks']->id, $groupOf('FB 9 inch'));
        $this->assertNull($groupOf('Loose Sand'));
        $this->assertSame($g['Tiles']->id, $groupOf('Old Tile')); // an item already here gets its Tally group

        // export has the groups, parent first, and another company reads the same tree
        $out = $this->withHeaders($this->h)->get('/api/v1/tally/export?from=2026-04-01&to=2027-03-31')->assertOk()->getContent();
        $this->assertLessThan(strpos($out, 'STOCKGROUP NAME="Fire Bricks"'), strpos($out, 'STOCKGROUP NAME="Bricks"'));
        [$h, $cid] = $this->company('copy@example.com', 'Copy', null);
        $this->direct($out, $h)->assertOk();
        $this->assertSame(3, DB::table('item_groups')->where('company_id', $cid)->count());

        // undo: groups go, and the item that was here before has no group again
        $code = $this->api('GET', 'delete-code')->assertOk()->json('code');
        Cache::put('delete-code:'.User::where('email', 'own@example.com')->value('id').':'.$this->companyId, ['code' => $code, 'at' => now()->timestamp - 25], 600);
        $this->api('POST', "imports/{$res['import_id']}/undo", ['code' => $code])->assertOk();
        $this->assertSame(0, DB::table('item_groups')->where('company_id', $this->companyId)->count());
        $this->assertNull(DB::table('items')->where('id', $own)->value('item_group_id'));
    }
}
