<?php

namespace App\Services;

use Illuminate\Support\Carbon;
use Illuminate\Validation\ValidationException;
use PhpOffice\PhpSpreadsheet\IOFactory;
use Smalot\PdfParser\Parser as PdfParser;
use Throwable;

/**
 * Turns a bank statement (PDF, CSV, XLS, XLSX) into rows of
 * [date, description, reference, withdrawal, deposit, balance].
 * Works without bank-specific templates: it finds the header row in tables,
 * and in PDFs it reads lines that start with a date and uses the running balance
 * to tell deposits from withdrawals.
 */
class BankStatementParser
{
    private const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec';

    public function parse(string $path, string $extension, ?string $password = null): array
    {
        $extension = strtolower($extension);
        $rows = match ($extension) {
            'pdf' => $this->fromPdf($path, $password),
            'csv', 'txt' => $this->fromTable($this->readCsv($path)),
            'xls', 'xlsx', 'ods' => $this->fromTable($this->readSheet($path, $password)),
            default => throw ValidationException::withMessages(['file' => 'Upload a PDF, Excel or CSV bank statement.']),
        };

        if (! $rows) {
            throw ValidationException::withMessages(['file' => $extension === 'pdf'
                ? 'Could not read transactions from this PDF. If it is a scanned image or password protected, download the statement again as a normal PDF or as Excel/CSV.'
                : 'Could not find transactions in this file. Make sure it has Date, Narration and Withdrawal/Deposit (or Debit/Credit) columns.']);
        }

        return $rows;
    }

    // ------------------------------------------------------------ tables

    private function readCsv(string $path): array
    {
        $rows = [];
        $handle = fopen($path, 'r');
        $first = fgets($handle);
        $delimiter = substr_count($first, ';') > substr_count($first, ',') ? ';' : (substr_count($first, "\t") > substr_count($first, ',') ? "\t" : ',');
        rewind($handle);
        while (($row = fgetcsv($handle, 0, $delimiter, '"', '\\')) !== false) {
            $rows[] = $row;
        }
        fclose($handle);

        return $rows;
    }

    private function readSheet(string $path, ?string $password = null): array
    {
        // a password-protected .xlsx is an encrypted "compound file" (same signature as old .xls)
        $head = (string) file_get_contents($path, false, null, 0, 8);
        $locked = $head === "\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1" && $this->isEncryptedOffice($path);
        if ($locked) {
            if ($password === null || $password === '') {
                throw ValidationException::withMessages(['password' => 'This Excel file is password protected. Enter its password and upload again.']);
            }
            $path = $this->decryptOffice($path, $password);
        }
        try {
            $sheet = IOFactory::load($path)->getActiveSheet();
        } catch (Throwable) {
            throw ValidationException::withMessages(['file' => 'Could not open this Excel file.']);
        }
        $rows = [];
        foreach ($sheet->toArray(null, true, true, false) as $row) {
            $rows[] = array_map(fn ($c) => is_string($c) ? $c : (string) $c, $row);
        }

        return $rows;
    }

    public function fromTable(array $rows): array
    {
        [$headerIndex, $cols] = $this->findHeader($rows);
        if ($headerIndex === null) {
            return [];
        }

        $out = [];
        foreach (array_slice($rows, $headerIndex + 1) as $row) {
            $cell = fn (?int $i) => $i === null ? '' : trim((string) ($row[$i] ?? ''));
            $date = $this->date($cell($cols['date']));
            $description = preg_replace('/\s+/', ' ', $cell($cols['description']));

            if (! $date) {
                // continuation of the previous narration
                if ($out && $description !== '' && $cell($cols['withdrawal']) === '' && $cell($cols['deposit']) === '') {
                    $out[count($out) - 1]['description'] .= ' '.$description;
                }

                continue;
            }

            $withdrawal = abs($this->amount($cell($cols['withdrawal'])) ?? 0);
            $deposit = abs($this->amount($cell($cols['deposit'])) ?? 0);
            if ($cols['amount'] !== null) {
                $amount = $this->amount($cell($cols['amount'])) ?? 0;
                $marker = strtolower($cell($cols['type']).' '.$cell($cols['amount']));
                $isCredit = preg_match('/\bcr\b|credit|deposit/', $marker) || ($cols['type'] === null && $amount > 0);
                [$withdrawal, $deposit] = $isCredit ? [0, abs($amount)] : [abs($amount), 0];
            }
            if ($withdrawal == 0 && $deposit == 0) {
                continue;
            }

            $out[] = [
                'date' => $date,
                'description' => $description ?: 'Bank transaction',
                'reference' => $cell($cols['reference']) ?: null,
                'withdrawal' => round($withdrawal, 2),
                'deposit' => round($deposit, 2),
                'balance' => $this->amount($cell($cols['balance'])),
            ];
        }

        return $out;
    }

    private function findHeader(array $rows): array
    {
        foreach (array_slice($rows, 0, 40, true) as $index => $row) {
            $cols = ['date' => null, 'description' => null, 'reference' => null, 'withdrawal' => null, 'deposit' => null, 'balance' => null, 'amount' => null, 'type' => null];
            foreach ($row as $i => $label) {
                $l = strtolower(trim(preg_replace('/\s+/', ' ', (string) $label)));
                if ($l === '') {
                    continue;
                }
                match (true) {
                    preg_match('/^(txn|tran|transaction|post|posting)?\.? ?date/', $l) === 1 && ($cols['date'] === null || ! str_contains($l, 'value')) => $cols['date'] ??= $i,
                    preg_match('/narration|description|particular|details|remarks/', $l) === 1 => $cols['description'] ??= $i,
                    preg_match('/chq|cheque|ref/', $l) === 1 => $cols['reference'] ??= $i,
                    preg_match('/withdraw|debit|paid out|dr amount|^dr$/', $l) === 1 => $cols['withdrawal'] ??= $i,
                    preg_match('/deposit|credit|paid in|cr amount|^cr$/', $l) === 1 => $cols['deposit'] ??= $i,
                    str_contains($l, 'balance') => $cols['balance'] ??= $i,
                    preg_match('/^(txn |transaction )?amount/', $l) === 1 => $cols['amount'] ??= $i,
                    preg_match('/dr ?\/ ?cr|cr ?\/ ?dr|^type$/', $l) === 1 => $cols['type'] ??= $i,
                    default => null,
                };
            }
            $hasMoney = ($cols['withdrawal'] !== null && $cols['deposit'] !== null) || $cols['amount'] !== null;
            if ($cols['date'] !== null && $cols['description'] !== null && $hasMoney) {
                if ($cols['withdrawal'] !== null && $cols['deposit'] !== null) {
                    $cols['amount'] = null;
                }

                return [$index, $cols];
            }
        }

        return [null, []];
    }

    // ------------------------------------------------------------ PDF

    private function fromPdf(string $path, ?string $password): array
    {
        $file = $path;
        // always pass through qpdf when present: it unlocks with the password (or none, for owner-locked PDFs)
        if (($password !== null && $password !== '') || $this->pdfEncrypted($path)) {
            $file = $this->decrypt($path, (string) $password);
        }
        try {
            $text = (new PdfParser)->parseFile($file)->getText();
        } catch (Throwable $e) {
            $msg = str_contains(strtolower($e->getMessage()), 'secured') || str_contains(strtolower($e->getMessage()), 'encrypt')
                ? 'This PDF is password protected. Enter the PDF password and upload again.'
                : 'Could not read this PDF.';
            throw ValidationException::withMessages(['file' => $msg]);
        }

        return $this->fromText($text);
    }

    private function pdfEncrypted(string $path): bool
    {
        return str_contains((string) file_get_contents($path), '/Encrypt');
    }

    private function isEncryptedOffice(string $path): bool
    {
        $tool = trim((string) @shell_exec('command -v msoffcrypto-tool'));
        if ($tool === '') {
            return false;
        }
        exec(escapeshellarg($tool).' --test '.escapeshellarg($path).' 2>&1', $o, $code);

        return $code === 0; // --test exits 0 when the file is encrypted, 1 when not
    }

    /** Unlocks a password-protected Excel file (xlsx or xls) with msoffcrypto-tool. */
    private function decryptOffice(string $path, string $password): string
    {
        $tool = trim((string) @shell_exec('command -v msoffcrypto-tool'));
        $out = tempnam(sys_get_temp_dir(), 'stmt');
        exec(escapeshellarg($tool).' -p '.escapeshellarg($password).' '.escapeshellarg($path).' '.escapeshellarg($out).' 2>&1', $o, $code);
        if ($code !== 0 || ! filesize($out)) {
            throw ValidationException::withMessages(['password' => 'The Excel password is wrong. Please check it (it is case-sensitive).']);
        }
        $named = $out.(file_get_contents($out, false, null, 0, 2) === 'PK' ? '.xlsx' : '.xls');
        rename($out, $named);

        return $named;
    }

    private function decrypt(string $path, string $password): string
    {
        $qpdf = trim((string) @shell_exec('command -v qpdf'));
        if ($qpdf === '') {
            throw ValidationException::withMessages(['file' => 'Password-protected PDFs need qpdf on the server. Please upload an unlocked PDF or Excel statement.']);
        }
        $out = tempnam(sys_get_temp_dir(), 'stmt').'.pdf';
        // object streams off: the PDF text reader cannot read compressed object streams
        exec(escapeshellarg($qpdf).' --password='.escapeshellarg($password).' --decrypt --object-streams=disable '.escapeshellarg($path).' '.escapeshellarg($out).' 2>&1', $o, $code);
        if ($code !== 0 && $code !== 3) {
            throw ValidationException::withMessages(['password' => $password === '' ? 'This PDF is password protected. Enter the PDF password and upload again.' : 'The PDF password is wrong. Please check it (it is case-sensitive).']);
        }

        return $out;
    }

    /** Parses statement text, one transaction per line starting with a date. */
    public function fromText(string $text): array
    {
        $datePattern = '(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{1,2}[\s\-](?:'.self::MONTHS.')[a-z]*[\s\-,]*\d{2,4}|\d{4}-\d{2}-\d{2})';
        $money = '\(?-?(?:\d{1,3}(?:,\d{2,3})+|\d+)\.\d{2}\)?(?:\s*(?:cr|dr)\b)?';

        $txns = [];
        $openingBalance = null;
        foreach (preg_split('/\R/', $text) as $line) {
            $line = trim(preg_replace('/[ \t\x{00A0}]+/u', ' ', $line));
            if ($line === '') {
                continue;
            }
            if ($openingBalance === null && preg_match('/opening balance[^\d\-]*('.$money.')/i', $line, $m)) {
                $openingBalance = $this->amount($m[1]);
            }

            if (preg_match('/^'.$datePattern.'\s+(.*)$/i', $line, $m) && ($date = $this->date($m[1]))) {
                $rest = $m[2];
                preg_match_all('/'.$money.'/i', $rest, $amounts, PREG_OFFSET_CAPTURE);
                $amounts = $amounts[0];
                if (! $amounts) {
                    continue; // a date line with no amounts (e.g. a header)
                }
                $description = trim(substr($rest, 0, $amounts[0][1]));
                // drop value-dates that banks print next to the narration
                $description = trim(preg_replace('/(^|\s)'.$datePattern.'(?=\s|$)/i', ' ', $description));
                $values = array_map(fn ($a) => $this->amount($a[0]), $amounts);
                $txns[] = ['date' => $date, 'description' => $description, 'values' => $values, 'raw' => array_column($amounts, 0)];
            } elseif ($txns && ! preg_match('/'.$money.'/i', $line) && ! preg_match('/page \d+|statement of|balance|total/i', $line)) {
                $txns[count($txns) - 1]['description'] .= ' '.$line;
            }
        }

        $out = [];
        $previous = $openingBalance;
        foreach ($txns as $t) {
            $values = $t['values'];
            $balance = count($values) >= 2 ? array_pop($values) : null;
            $nonZero = array_values(array_filter($values, fn ($v) => abs($v) > 0.0001));
            $amount = abs($nonZero[count($nonZero) - 1] ?? $values[0] ?? 0);
            if ($amount == 0) {
                continue;
            }

            $deposit = null;
            if ($balance !== null && $previous !== null && abs(abs($balance - $previous) - $amount) < 0.011) {
                $deposit = $balance > $previous;
            } elseif (count($t['values']) >= 3 && count($nonZero) === 1) {
                // separate withdrawal and deposit columns: position tells us which one
                $deposit = abs($values[count($values) - 1]) > 0.0001;
            } else {
                $marker = strtolower(implode(' ', $t['raw']).' '.$t['description']);
                $deposit = (bool) preg_match('/\bcr\b|by transfer|credit|neft cr|imps cr|deposit/', $marker);
            }

            $out[] = [
                'date' => $t['date'],
                'description' => preg_replace('/\s+/', ' ', $t['description']) ?: 'Bank transaction',
                'reference' => preg_match('/\b(\d{6,})\b/', $t['description'], $r) ? $r[1] : null,
                'withdrawal' => $deposit ? 0.0 : round($amount, 2),
                'deposit' => $deposit ? round($amount, 2) : 0.0,
                'balance' => $balance,
            ];
            $previous = $balance ?? ($previous !== null ? $previous + ($deposit ? $amount : -$amount) : null);
        }

        return $out;
    }

    // ------------------------------------------------------------ helpers

    public function amount(string $value): ?float
    {
        $value = trim($value);
        if ($value === '' || ! preg_match('/\d/', $value)) {
            return null;
        }
        $negative = str_starts_with($value, '(') || str_starts_with($value, '-') || preg_match('/\bdr\b/i', $value);
        $number = (float) preg_replace('/[^0-9.]/', '', $value);

        return $negative ? -$number : $number;
    }

    public function date(string $value): ?string
    {
        $value = trim(preg_replace('/\s+/', ' ', $value));
        if ($value === '') {
            return null;
        }
        if (is_numeric($value) && (float) $value > 30000 && (float) $value < 80000) {
            // Excel serial date
            return Carbon::create(1899, 12, 30)->addDays((int) $value)->toDateString();
        }
        $value = str_replace(['.', ','], ['/', ' '], $value);
        foreach (['d/m/Y', 'd/m/y', 'd-m-Y', 'd-m-y', 'Y-m-d', 'd M Y', 'd-M-Y', 'd-M-y', 'd M y', 'j M Y', 'd F Y', 'd/M/Y', 'd/M/y', 'd/m/Y H:i:s', 'd/m/Y H:i', 'Y-m-d H:i:s'] as $format) {
            try {
                $d = Carbon::createFromFormat('!'.$format, ucwords(strtolower($value)));
                if ($d && $d->year > 1990 && $d->year < 2100) {
                    return $d->toDateString();
                }
            } catch (Throwable) {
            }
        }

        return null;
    }
}
