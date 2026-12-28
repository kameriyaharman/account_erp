<?php

namespace App\Services;

use App\Models\AccountGroup;
use App\Models\BankRule;
use App\Models\BankStatementLine;
use App\Models\Ledger;
use App\Models\LedgerEntry;
use App\Support\CurrentCompany;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Bank statement import: stores parsed lines, suggests the account for each one,
 * matches lines with entries already in the books, and posts the rest as vouchers.
 */
class BankStatementService
{
    public function __construct(
        private CurrentCompany $current,
        private BankStatementParser $parser,
        private VoucherService $vouchers,
    ) {}

    public function import(Ledger $bank, string $path, string $extension, ?string $password = null): array
    {
        abort_unless(in_array($bank->type, ['bank', 'cash'], true), 422, 'Choose a bank account.');
        $rows = $this->parser->parse($path, $extension, $password);
        $batch = (string) Str::uuid();
        $created = $duplicates = 0;

        DB::transaction(function () use ($rows, $bank, $batch, &$created, &$duplicates) {
            foreach ($rows as $row) {
                $hash = hash('sha256', implode('|', [$row['date'], Str::lower($row['description']), $row['withdrawal'], $row['deposit'], $row['balance']]));
                if (BankStatementLine::where('bank_ledger_id', $bank->id)->where('hash', $hash)->exists()) {
                    $duplicates++;

                    continue;
                }
                $line = BankStatementLine::create([...$row, 'description' => Str::limit($row['description'], 495), 'reference' => Str::limit((string) $row['reference'], 95) ?: null, 'bank_ledger_id' => $bank->id, 'batch' => $batch, 'hash' => $hash]);
                $this->match($line) || $this->suggest($line);
                $created++;
            }
        });

        $lines = BankStatementLine::where('batch', $batch)->get();

        return [
            'batch' => $batch,
            'imported' => $created,
            'duplicates' => $duplicates,
            'matched' => $lines->where('status', 'matched')->count(),
            'suggested' => $lines->where('status', 'pending')->whereNotNull('suggested_ledger_id')->count(),
            'needs_review' => $lines->where('status', 'pending')->whereNull('suggested_ledger_id')->count(),
        ];
    }

    /** Finds an existing entry in the books for the same amount within a week, and ticks it as cleared. */
    public function match(BankStatementLine $line): bool
    {
        $amount = (float) $line->deposit ?: (float) $line->withdrawal;
        $column = (float) $line->deposit > 0 ? 'debit' : 'credit';
        $date = Carbon::parse($line->date);

        $entry = LedgerEntry::where('ledger_id', $line->bank_ledger_id)
            ->whereNull('bank_date')
            ->where($column, $amount)
            ->whereBetween('date', [$date->copy()->subDays(7)->toDateString(), $date->copy()->addDays(7)->toDateString()])
            ->whereNotIn('voucher_id', BankStatementLine::whereNotNull('voucher_id')->select('voucher_id'))
            ->get()
            ->sortBy(fn ($e) => abs(Carbon::parse($e->date)->diffInDays($date)))
            ->first();

        if (! $entry) {
            return false;
        }
        $entry->update(['bank_date' => $line->date]);
        $line->update(['status' => 'matched', 'voucher_id' => $entry->voucher_id]);

        return true;
    }

    public function suggest(BankStatementLine $line): void
    {
        [$ledgerId, $reason] = $this->guess($line);
        $line->update(['suggested_ledger_id' => $ledgerId, 'suggestion_reason' => $reason]);
    }

    private function guess(BankStatementLine $line): array
    {
        $pattern = $this->pattern($line->description);
        if ($rule = BankRule::where('pattern', $pattern)->first()) {
            return [$rule->ledger_id, 'learned'];
        }

        $text = ' '.$this->normalize($line->description).' ';
        $best = Ledger::whereIn('type', ['party', 'general', 'bank'])->where('id', '!=', $line->bank_ledger_id)->get()
            ->filter(fn ($l) => mb_strlen($l->name) >= 4 && str_contains($text, ' '.$this->normalize($l->name).' '))
            ->sortByDesc(fn ($l) => mb_strlen($l->name))->first();
        if ($best) {
            return [$best->id, 'name in narration'];
        }

        $deposit = (float) $line->deposit > 0;
        $keywords = [
            ['/\b(CHGS?|CHARGES?|SMS|FEE|COMMISSION|GST ON|AMC|DEBIT CARD)\b/', false, 'Bank Charges', 'indirect_expenses'],
            ['/\b(INT|INTEREST)\b.*\b(PD|CR|CREDIT|PAID)\b|\bINTEREST\b/', true, 'Bank Interest', 'indirect_incomes'],
            ['/\b(ATM|CASH WDL|CASH WITHDRAWAL|SELF)\b/', false, 'cash', null],
            ['/\b(CASH DEP|CASH DEPOSIT|BY CASH)\b/', true, 'cash', null],
        ];
        foreach ($keywords as [$regex, $forDeposit, $name, $group]) {
            if ($forDeposit === $deposit && preg_match($regex, $text)) {
                return [$name === 'cash' ? Ledger::where('system_code', 'cash')->value('id') : $this->ledgerNamed($name, $group), 'keyword'];
            }
        }

        return [null, null];
    }

    private function ledgerNamed(string $name, string $groupCode): int
    {
        return Ledger::firstOrCreate(['name' => $name], [
            'group_id' => AccountGroup::where('system_code', $groupCode)->value('id'), 'type' => 'general',
        ])->id;
    }

    /** Posts chosen lines as receipts, payments or contra entries. $choices: [line_id => ledger_id]. */
    public function post(array $choices): Collection
    {
        return DB::transaction(function () use ($choices) {
            $posted = collect();
            foreach ($choices as $lineId => $ledgerId) {
                $line = BankStatementLine::where('status', 'pending')->findOrFail($lineId);
                $ledger = Ledger::findOrFail($ledgerId);
                $deposit = (float) $line->deposit > 0;
                $contra = in_array($ledger->type, ['bank', 'cash'], true);

                $voucher = $this->vouchers->create([
                    'type' => $contra ? 'contra' : ($deposit ? 'receipt' : 'payment'),
                    'date' => $line->date->toDateString(),
                    'from_ledger_id' => $deposit ? $ledger->id : $line->bank_ledger_id,
                    'to_ledger_id' => $deposit ? $line->bank_ledger_id : $ledger->id,
                    'amount' => $deposit ? $line->deposit : $line->withdrawal,
                    'reference_no' => $line->reference,
                    'narration' => Str::limit($line->description, 490),
                    'party_ledger_id' => $ledger->type === 'party' ? $ledger->id : null,
                ]);
                LedgerEntry::where('voucher_id', $voucher->id)->where('ledger_id', $line->bank_ledger_id)->update(['bank_date' => $line->date->toDateString()]);
                $line->update(['status' => 'posted', 'voucher_id' => $voucher->id, 'suggested_ledger_id' => $ledger->id]);
                $this->learn($line->description, $ledger->id);
                $posted->push($line->fresh());
            }

            return $posted;
        });
    }

    private function learn(string $description, int $ledgerId): void
    {
        $pattern = $this->pattern($description);
        if ($pattern === '') {
            return;
        }
        $rule = BankRule::firstOrNew(['pattern' => $pattern]);
        $rule->ledger_id = $ledgerId;
        $rule->hits = ($rule->hits ?? 0) + 1;
        $rule->save();
    }

    /**
     * Key for learned rules: the first four words with numbers removed, so
     * "UPI-RAMESH KUMAR-98000@YBL-RENT MAY" and "...RENT JUNE" share the key "UPI RAMESH KUMAR YBL".
     */
    public function pattern(string $description): string
    {
        $words = preg_split('/\s+/', trim(preg_replace('/[^A-Z ]+/', ' ', strtoupper($description))), -1, PREG_SPLIT_NO_EMPTY);
        $words = array_values(array_filter($words, fn ($w) => strlen($w) > 1));

        return Str::limit(implode(' ', array_slice($words, 0, 4)), 190, '');
    }

    private function normalize(string $text): string
    {
        return trim(preg_replace('/\s+/', ' ', preg_replace('/[^A-Z0-9 ]+/', ' ', strtoupper($text))));
    }

    /** Bank reconciliation: book balance, entries the bank has not cleared yet, and the balance the bank should show. */
    public function reconciliation(Ledger $bank, string $asOf): array
    {
        $book = app(ReportService::class)->ledgerBalance($bank, $asOf);
        $uncleared = LedgerEntry::with('voucher:id,type,number,party_name,narration')
            ->where('ledger_id', $bank->id)->where('date', '<=', $asOf)
            ->where(fn ($q) => $q->whereNull('bank_date')->orWhere('bank_date', '>', $asOf))
            ->orderBy('date')->get();

        $notInBankDeposits = round((float) $uncleared->sum('debit'), 2);
        $notInBankPayments = round((float) $uncleared->sum('credit'), 2);
        $statementBalance = BankStatementLine::where('bank_ledger_id', $bank->id)->where('date', '<=', $asOf)->whereNotNull('balance')
            ->orderByDesc('date')->orderByDesc('id')->value('balance');

        $expected = round($book - $notInBankDeposits + $notInBankPayments, 2);

        return [
            'bank' => $bank->only(['id', 'name']),
            'as_of' => $asOf,
            'book_balance' => $book,
            'deposits_not_in_bank' => $notInBankDeposits,
            'payments_not_in_bank' => $notInBankPayments,
            'expected_bank_balance' => $expected,
            'statement_balance' => $statementBalance !== null ? (float) $statementBalance : null,
            'difference' => $statementBalance !== null ? round((float) $statementBalance - $expected, 2) : null,
            'uncleared' => $uncleared,
            'pending_lines' => BankStatementLine::where('bank_ledger_id', $bank->id)->where('status', 'pending')->count(),
        ];
    }

    public function clear(LedgerEntry $entry, ?string $bankDate): LedgerEntry
    {
        $entry->update(['bank_date' => $bankDate]);

        return $entry;
    }
}
