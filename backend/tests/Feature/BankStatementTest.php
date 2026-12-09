<?php

namespace Tests\Feature;

use App\Services\BankStatementParser;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Validation\ValidationException;
use Tests\TestCase;

class BankStatementTest extends TestCase
{
    use RefreshDatabase;

    private array $h;

    private int $bank;

    protected function setUp(): void
    {
        parent::setUp();
        $r = $this->postJson('/api/v1/auth/register', ['name' => 'O', 'email' => 'o@example.com', 'password' => 'secret123', 'business_name' => 'Demo', 'state_code' => '27'])->json();
        $this->h = ['Authorization' => "Bearer {$r['token']}", 'X-Company-Id' => $r['company_id']];
        $this->bank = $this->withHeaders($this->h)->postJson('/api/v1/ledgers', ['name' => 'SBI Current', 'type' => 'bank', 'opening_balance' => 50000, 'opening_side' => 'dr'])->json('id');
    }

    private function upload(string $name, string $content)
    {
        return $this->withHeaders($this->h)->post('/api/v1/bank/statements', [
            'bank_ledger_id' => $this->bank, 'file' => UploadedFile::fake()->createWithContent($name, $content),
        ], ['Accept' => 'application/json']);
    }

    public function test_pdf_statement_is_read_with_correct_directions(): void
    {
        $rows = app(BankStatementParser::class)->parse(base_path('tests/fixtures/bank-statement.pdf'), 'pdf');

        $this->assertCount(5, $rows);
        $this->assertSame('2026-05-03', $rows[0]['date']);
        $this->assertEquals(1180, $rows[0]['deposit']);
        $this->assertStringContainsString('GUPTA STORES', $rows[0]['description']);
        $this->assertStringContainsString('INV 1 PAYMENT', $rows[0]['description']);
        $this->assertEquals(2000, $rows[1]['withdrawal']);
        $this->assertEquals(17.70, $rows[2]['withdrawal']);
        $this->assertEquals(125, $rows[4]['deposit']);
        $this->assertEquals(34287.30, $rows[4]['balance']);
    }

    public function test_password_protected_pdf_and_excel_open_with_password(): void
    {
        if (! trim((string) shell_exec('command -v qpdf')) || ! trim((string) shell_exec('command -v msoffcrypto-tool'))) {
            $this->markTestSkipped('qpdf / msoffcrypto-tool not installed');
        }
        $p = app(BankStatementParser::class);
        $this->assertCount(5, $p->parse(base_path('tests/fixtures/bank-statement-locked.pdf'), 'pdf', 'Ab12'));
        $rows = $p->parse(base_path('tests/fixtures/bank-statement-locked.xlsx'), 'xlsx', 'Ab12');
        $this->assertCount(2, $rows);
        $this->assertEquals(5000, $rows[0]['deposit']);

        foreach ([['pdf', 'wrong'], ['xlsx', 'wrong'], ['xlsx', null]] as [$ext, $pw]) {
            try {
                $p->parse(base_path("tests/fixtures/bank-statement-locked.{$ext}"), $ext, $pw);
                $this->fail("{$ext} opened without the right password");
            } catch (ValidationException $e) {
                $this->assertArrayHasKey('password', $e->errors());
            }
        }
    }

    public function test_upload_suggests_matches_posts_and_reconciles(): void
    {
        $customer = $this->withHeaders($this->h)->postJson('/api/v1/ledgers', ['name' => 'Gupta Stores', 'type' => 'party'])->json('id');
        // the ATM withdrawal is already in the books, so it should be matched, not duplicated
        $this->withHeaders($this->h)->postJson('/api/v1/vouchers', ['type' => 'contra', 'date' => '2026-05-04', 'from_ledger_id' => $this->bank,
            'to_ledger_id' => $this->cash(), 'amount' => 2000])->assertCreated();

        $res = $this->upload('stmt.pdf', file_get_contents(base_path('tests/fixtures/bank-statement.pdf')))->assertOk()->json();
        $this->assertSame(5, $res['imported']);
        $this->assertSame(1, $res['matched']);

        $lines = collect($this->withHeaders($this->h)->getJson('/api/v1/bank/lines?status=pending')->json('data'));
        $gupta = $lines->first(fn ($l) => str_contains($l['description'], 'GUPTA'));
        $this->assertSame($customer, $gupta['suggested_ledger_id']);
        $charges = $lines->first(fn ($l) => str_contains($l['description'], 'SMS'));
        $this->assertSame('Bank Charges', $charges['suggested_ledger']['name']);

        $rent = $this->withHeaders($this->h)->postJson('/api/v1/ledgers', ['name' => 'Shop Rent', 'type' => 'general'])->json('id');
        $choices = $lines->map(fn ($l) => ['id' => $l['id'], 'ledger_id' => $l['suggested_ledger_id'] ?? $rent])->values()->all();
        $this->withHeaders($this->h)->postJson('/api/v1/bank/lines/post', ['lines' => $choices])->assertOk()->assertJsonPath('posted', 4);

        $rec = $this->withHeaders($this->h)->getJson("/api/v1/bank/reconciliation/{$this->bank}?to=2026-05-31")->assertOk()->json();
        $this->assertEquals(34287.30, $rec['book_balance']);
        $this->assertEquals(0, $rec['difference']);

        // uploading the same statement again adds nothing
        $this->assertSame(0, $this->upload('stmt.pdf', file_get_contents(base_path('tests/fixtures/bank-statement.pdf')))->json('imported'));

        // learned rule: next month's rent goes to Shop Rent automatically
        $csv = "Txn Date,Description,Ref No,Debit,Credit,Balance\n15/06/2026,UPI-RAMESH KUMAR-9800011111@YBL-RENT JUNE,,15000.00,,19287.30\n";
        $this->upload('june.csv', $csv)->assertOk();
        $june = $this->withHeaders($this->h)->getJson('/api/v1/bank/lines?status=pending')->json('data.0');
        $this->assertSame($rent, $june['suggested_ledger_id']);
    }

    public function test_csv_with_single_amount_and_type_column(): void
    {
        $rows = app(BankStatementParser::class)->fromTable([
            ['Account statement'],
            ['Date', 'Particulars', 'Amount', 'Dr/Cr', 'Balance'],
            ['01-Jun-2026', 'NEFT FROM ABC', '5,000.00', 'CR', '55,000.00'],
            ['02-Jun-2026', 'POS AMAZON', '1,200.50', 'DR', '53,799.50'],
        ]);
        $this->assertCount(2, $rows);
        $this->assertEquals(5000, $rows[0]['deposit']);
        $this->assertEquals(1200.50, $rows[1]['withdrawal']);
        $this->assertSame('2026-06-02', $rows[1]['date']);
    }

    private function cash(): int
    {
        return collect($this->withHeaders($this->h)->getJson('/api/v1/ledgers?type=cash')->json('data'))->first()['id'];
    }
}
