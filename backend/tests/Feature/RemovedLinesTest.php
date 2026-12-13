<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Tests\TestCase;

class RemovedLinesTest extends TestCase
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

    public function test_removed_lines_only_hide_from_the_view(): void
    {
        $h = $this->company('rm@example.com');
        $file = UploadedFile::fake()->createWithContent('t.xml', file_get_contents(base_path('tests/fixtures/tally-sample.xml')));
        $this->withHeaders($h)->post('/api/v1/tally/import', ['file' => $file], ['Accept' => 'application/json'])->assertOk();
        $tb = $this->withHeaders($h)->getJson('/api/v1/reports/trial-balance?to=2027-03-31')->json();
        $sale = collect($this->withHeaders($h)->getJson('/api/v1/vouchers?type=sales')->json('data'))->first();

        $ids = $this->withHeaders($h)->postJson('/api/v1/removed-lines', ['key' => 'register:sales', 'voucher_ids' => [$sale['id'], 999999]])->assertOk()->json('voucher_ids');
        $this->assertSame([$sale['id']], $ids); // unknown / other company's vouchers are ignored
        $this->assertSame([$sale['id']], $this->withHeaders($h)->getJson('/api/v1/removed-lines?key=register:sales')->json('voucher_ids'));
        $this->assertSame([], $this->withHeaders($h)->getJson('/api/v1/removed-lines?key=register:purchase')->json('voucher_ids'));

        // the books do not change
        $this->assertEquals($tb, $this->withHeaders($h)->getJson('/api/v1/reports/trial-balance?to=2027-03-31')->json());
        $this->assertSame('posted', $this->withHeaders($h)->getJson("/api/v1/vouchers/{$sale['id']}")->json('status'));

        $this->withHeaders($h)->postJson('/api/v1/removed-lines', ['key' => 'bad key', 'voucher_ids' => [1]])->assertStatus(422);
        // GST drill lists (reconciliation) use their own keys
        $this->withHeaders($h)->postJson('/api/v1/removed-lines', ['key' => 'gst:gstr2a:4a5', 'voucher_ids' => [$sale['id']]])->assertOk()->assertJson(['voucher_ids' => [$sale['id']]]);
        $this->assertSame([], $this->withHeaders($h)->getJson('/api/v1/removed-lines?key=gst:gstr2a:4a1')->json('voucher_ids'));
        $this->withHeaders($h)->deleteJson('/api/v1/removed-lines', ['key' => 'register:sales'])->assertOk()->assertJson(['voucher_ids' => []]);
    }
}
