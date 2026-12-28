<?php

namespace App\Services;

use App\Models\ImportRun;
use App\Support\CurrentCompany;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\File;
use Illuminate\Validation\ValidationException;

/**
 * Big Tally XML files (up to 5 GB) on a small shared server:
 * 1. the browser cuts the file into slices of a few MB, packs (gzips) each slice on its own, and sends every
 *    slice in small parts -> one m-NNNNN.part file per slice;
 * 2. prepare() reads the slices one by one (never the whole file in memory), converts UTF-16 to UTF-8 and sorts every
 *    TALLYMESSAGE into small packed batch files per kind (groups, units, ledgers, items, vouchers). It stops after
 *    about 20 seconds and saves where it was, so the browser calls it again until it is done: no request times out;
 * 3. the browser calls step() for each batch.
 * Vouchers are matched by Tally GUID, so a step that is sent twice never makes duplicates.
 */
class TallyChunkedImport
{
    /** libxml XML_PARSE_RECOVER (PHP has no constant for it): read past a damaged line. */
    private const XML_RECOVER = 1;

    /** What may sit on the server at once (packed by the browser: Tally XML packs about 10 times smaller). */
    public const MAX_UPLOAD = 1536 * 1024 * 1024;

    private const KINDS = ['GROUP', 'UNIT', 'LEDGER', 'STOCKGROUP', 'STOCKITEM', 'VOUCHER'];

    /** Messages per step: small enough that one step finishes well inside a shared host's time limit. */
    private const PER_STEP = ['GROUP' => 100000, 'UNIT' => 100000, 'LEDGER' => 400, 'STOCKGROUP' => 100000, 'STOCKITEM' => 400, 'VOUCHER' => 120];

    /** Seconds one prepare() call works before it hands back to the browser. */
    public static float $budget = 20;

    public function __construct(private CurrentCompany $current, private TallyService $tally) {}

    public function dir(string $id): string
    {
        return storage_path('app/private/tally-import/'.$this->current->require()->id.'-'.$id);
    }

    /** One part of slice $member. The first part of slice 0 starts a new upload. */
    public function addChunk(string $id, int $index, UploadedFile $file, int $member = 0): int
    {
        $dir = $this->dir($id);
        $path = sprintf('%s/m-%05d.part', $dir, $member);
        if ($member === 0 && $index === 0) {
            $this->cleanOld();
            File::deleteDirectory($dir);
            File::ensureDirectoryExists($dir);
        } elseif (! is_dir($dir) || ($index > 0 && ! is_file($path))) {
            throw ValidationException::withMessages(['file' => 'The upload was interrupted. Please choose the file again.']);
        }
        $size = $file->getSize();
        foreach (glob("$dir/m-*.part") ?: [] as $f) {
            $size += $f === $path && $index === 0 ? 0 : filesize($f);
        }
        if ($size > self::MAX_UPLOAD) {
            File::deleteDirectory($dir);
            throw ValidationException::withMessages(['file' => 'This file is too big (more than 1.5 GB even after packing). Export one year at a time from Tally.']);
        }
        $in = fopen($file->getRealPath(), 'rb');
        $out = fopen($path, $index === 0 ? 'wb' : 'ab');
        stream_copy_to_stream($in, $out);
        fclose($in);
        fclose($out);

        return $size;
    }

    /**
     * Reads the uploaded slices into batches, about 20 seconds per call.
     * Returns ['done' => false, 'pct' => ..] while slices are left, then the plan the browser walks through.
     */
    public function prepare(string $id, bool $gzipped): array
    {
        $dir = $this->dir($id);
        $st = is_file("$dir/state.json") ? json_decode((string) file_get_contents("$dir/state.json"), true) : null;
        $slices = glob("$dir/m-*.part") ?: [];
        sort($slices);
        if (! $st && ! $slices) {
            throw ValidationException::withMessages(['file' => 'The upload was interrupted. Please choose the file again.']);
        }
        @set_time_limit(300);
        $started = microtime(true);
        $st ??= ['members' => count($slices), 'done' => 0, 'enc' => null, 'head' => '', 'carry' => '', 'buf' => '', 'total' => 0, 'bad' => 0, 'min_date' => null, 'max_date' => null, 'company' => null, 'gstins' => [],
            'batch' => array_fill_keys(self::KINDS, 0), 'fill' => array_fill_keys(self::KINDS, 0), 'counts' => array_fill_keys(self::KINDS, [])];
        $owner = new TallyFileOwner($st['company'] ?? null, $st['gstins'] ?? []);
        $carry = base64_decode($st['carry']);
        $buf = base64_decode($st['buf']);
        $out = [];

        foreach ($slices as $slice) {
            [$in, $close] = $this->open($slice, $gzipped);
            while (! feof($in)) {
                $block = fread($in, 1 << 20);
                if ($block === false || $block === '') {
                    break;
                }
                if ($st['enc'] === null) {
                    $st['head'] = base64_encode(substr($block, 0, 400));
                    [$st['enc'], $block] = $this->detect($block);
                }
                [$text, $carry, $st['enc']] = $this->decode($carry.$block, $st['enc']);
                $buf .= $text;
                $buf = $this->split($buf, $st, $out, $dir, $owner);
            }
            $close();
            @unlink($slice);
            $st['done']++;
            if (microtime(true) - $started > self::$budget && $st['done'] < $st['members']) {
                break;
            }
        }
        foreach ($out as $h) {
            gzclose($h);
        }
        $st['carry'] = base64_encode($carry);
        $st['buf'] = base64_encode($buf);
        $st['company'] = $owner->name;
        $st['gstins'] = $owner->gstins;

        if ($st['done'] < $st['members']) {
            file_put_contents("$dir/state.json", json_encode($st));

            return ['done' => false, 'pct' => (int) floor($st['done'] * 100 / max(1, $st['members']))];
        }
        @unlink("$dir/state.json");

        if ($st['total'] === 0) {
            File::deleteDirectory($dir);
            $head = base64_decode($st['head']);
            $text = in_array($st['enc'], ['UTF-16LE', 'UTF-16BE'], true) ? (string) @mb_convert_encoding($head, 'UTF-8', $st['enc']) : $head;
            throw ValidationException::withMessages(['file' => str_starts_with(ltrim($text), '<')
                ? 'This XML has no Tally data in it. It looks like a printed report, not a data export. In Tally go to the Day Book (or List of Accounts), press Alt+E (Export), and choose format "XML (Data Interchange)".'
                : $this->tally->notXmlMessage($text)]);
        }

        try {
            $owner->ensureSame($this->current->require());
        } catch (ValidationException $e) {
            File::deleteDirectory($dir);
            throw $e;
        }

        $steps = [];
        foreach (self::KINDS as $k) {
            foreach ($st['counts'][$k] as $b => $n) {
                $steps[] = [$k, $b, $n];
            }
        }
        file_put_contents("$dir/meta.json", json_encode(['steps' => $steps, 'min_date' => $st['min_date'], 'max_date' => $st['max_date'] ?? null]));

        return ['done' => true, 'steps' => count($steps), 'counts' => array_map('array_sum', $st['counts']),
            'labels' => array_map(fn ($s) => [$s[0], $s[2]], $steps),
            'question' => $owner->question($this->current->require())];
    }

    /** UTF-16 / Windows-1252 / UTF-8 bytes -> UTF-8 text, keeping a cut character for the next block. */
    private function decode(string $block, string $enc): array
    {
        $carry = '';
        if ($enc === 'UTF-16LE' || $enc === 'UTF-16BE') {
            if (strlen($block) % 2) {
                $carry = substr($block, -1);
                $block = substr($block, 0, -1);
            }
            // do not cut a surrogate pair in half
            $last = $enc === 'UTF-16LE' ? ord($block[strlen($block) - 1] ?? "\0") : ord($block[strlen($block) - 2] ?? "\0");
            if ($last >= 0xD8 && $last <= 0xDB) {
                $carry = substr($block, -2).$carry;
                $block = substr($block, 0, -2);
            }

            return [mb_convert_encoding($block, 'UTF-8', $enc), $carry, $enc];
        }
        if ($enc === 'Windows-1252') {
            return [mb_convert_encoding($block, 'UTF-8', 'Windows-1252'), '', $enc];
        }
        if (! mb_check_encoding($block, 'UTF-8')) {
            // a multi-byte character may be cut at the block end: keep up to 3 bytes for the next round
            for ($cut = 1; $cut <= 3 && ! mb_check_encoding(substr($block, 0, -$cut), 'UTF-8'); $cut++);
            if ($cut <= 3) {
                return [substr($block, 0, -$cut), substr($block, -$cut), $enc];
            }

            // old Tally ASCII exports with ₹ or accented names
            return [mb_convert_encoding($block, 'UTF-8', 'Windows-1252'), '', 'Windows-1252'];
        }

        return [$block, '', $enc];
    }

    /** Takes every whole TALLYMESSAGE out of $buf into the batch files; returns what is left (a message cut at the end). */
    private function split(string $buf, array &$st, array &$out, string $dir, TallyFileOwner $owner): string
    {
        $owner->readHeader(substr($buf, 0, 20000));
        $pos = 0;
        while (($s = strpos($buf, '<TALLYMESSAGE', $pos)) !== false && ($e = strpos($buf, '</TALLYMESSAGE>', $s)) !== false) {
            $msg = substr($buf, $s, $e + 15 - $s);
            $pos = $e + 15;
            // one TALLYMESSAGE can hold several objects (Tally puts the masters a voucher uses next to it)
            $open = preg_match('/^<TALLYMESSAGE[^>]*>/', $msg, $o) ? $o[0] : '<TALLYMESSAGE>';
            libxml_use_internal_errors(true);
            $node = simplexml_load_string(TallyService::clean($msg), \SimpleXMLElement::class, LIBXML_NOCDATA | LIBXML_PARSEHUGE | LIBXML_NONET | self::XML_RECOVER);
            libxml_clear_errors();
            if ($node === false) {
                $st['bad']++;

                continue;
            }
            foreach ($node->children() as $child) {
                $owner->readNode($child);
                $kind = $child->getName();
                if (! in_array($kind, self::KINDS, true)) {
                    continue; // voucher types, currencies, cost centres...: not needed
                }
                if ($st['fill'][$kind] >= self::PER_STEP[$kind]) {
                    if (isset($out[$kind])) {
                        gzclose($out[$kind]);
                        unset($out[$kind]);
                    }
                    $st['batch'][$kind]++;
                    $st['fill'][$kind] = 0;
                }
                $b = $st['batch'][$kind];
                $out[$kind] ??= gzopen("$dir/$kind-$b.gz", 'ab1');
                gzwrite($out[$kind], $open.$child->asXML()."</TALLYMESSAGE>\n");
                $st['fill'][$kind]++;
                $st['counts'][$kind][$b] = ($st['counts'][$kind][$b] ?? 0) + 1;
                $st['total']++;
                if ($kind === 'VOUCHER' && preg_match('/^\d{8}$/', $d = trim((string) $child->DATE))) {
                    $st['min_date'] = $st['min_date'] === null ? $d : min($st['min_date'], $d);
                    $st['max_date'] = max($st['max_date'] ?? $d, $d);
                }
            }
        }
        $s = strpos($buf, '<TALLYMESSAGE', $pos);

        return $s !== false ? substr($buf, $s) : substr($buf, -20);
    }

    public function step(string $id, int $n, ?string $fileName = null): array
    {
        $dir = $this->dir($id);
        $meta = is_file("$dir/meta.json") ? json_decode(file_get_contents("$dir/meta.json"), true) : null;
        if (! $meta || ! isset($meta['steps'][$n])) {
            throw ValidationException::withMessages(['file' => 'This upload has ended or expired. Please choose the file again.']);
        }
        @set_time_limit(300);
        // every step of one upload belongs to one import run (a retried step finds it again), so it can be undone as one
        $run = ImportRun::where('upload_id', $id)->whereNull('finished_at')->latest('id')->first() ?? ImportRun::start('tally', $fileName, $id);
        if ($n === 0 && $meta['min_date']) {
            $this->tally->widenBooks([$meta['min_date']]);
        }
        [$kind, $batch] = $meta['steps'][$n];
        $body = '';
        $fh = gzopen("$dir/$kind-$batch.gz", 'rb');
        while (! gzeof($fh)) {
            $body .= gzread($fh, 1 << 20);
        }
        gzclose($fh);

        $last = $n === count($meta['steps']) - 1;
        $result = $run->track(fn () => $this->tally->importPart("<ENVELOPE><BODY><DATA>\n{$body}</DATA></BODY></ENVELOPE>"));
        if ($last) {
            $run->finish();
            File::deleteDirectory($dir);
            $result += $this->tally->periodCheck($meta['min_date'] ?? null, $meta['max_date'] ?? null);
            $result['import_id'] = $run->exists ? $run->id : null;
        }

        return $result + ['step' => $n, 'done' => $n === count($meta['steps']) - 1];
    }

    /** @return array{0: resource, 1: callable} the readable stream (inside a .zip or gzip if needed) */
    private function open(string $path, bool $gzipped): array
    {
        $fh = $gzipped ? gzopen($path, 'rb') : fopen($path, 'rb');
        $magic = (string) fread($fh, 4);
        $gzipped ? gzclose($fh) : fclose($fh);

        if ($magic === "PK\x03\x04") {
            if ($gzipped) { // a .zip the browser packed again: unpack the outer layer first
                $plain = "$path.zip";
                $g = gzopen($path, 'rb');
                $o = fopen($plain, 'wb');
                while (! gzeof($g)) {
                    fwrite($o, gzread($g, 1 << 20));
                }
                gzclose($g);
                fclose($o);
                rename($plain, $path);
            }
            $zip = new \ZipArchive;
            if ($zip->open($path) === true) {
                for ($i = 0; $i < $zip->numFiles; $i++) {
                    if (preg_match('/\.(xml|txt)$/i', (string) $zip->getNameIndex($i))) {
                        $s = $zip->getStream((string) $zip->getNameIndex($i));

                        return [$s, function () use ($s, $zip) {
                            fclose($s);
                            $zip->close();
                        }];
                    }
                }
                $zip->close();
            }
            throw ValidationException::withMessages(['file' => 'No .xml file was found inside this zip.']);
        }
        $fh = $gzipped ? gzopen($path, 'rb') : fopen($path, 'rb');

        return [$fh, fn () => $gzipped ? gzclose($fh) : fclose($fh)];
    }

    /** @return array{0: string, 1: string} encoding, and the first block without its byte-order mark */
    private function detect(string $block): array
    {
        return match (true) {
            str_starts_with($block, "\xFF\xFE") => ['UTF-16LE', substr($block, 2)],
            str_starts_with($block, "\xFE\xFF") => ['UTF-16BE', substr($block, 2)],
            str_starts_with($block, "\xEF\xBB\xBF") => ['UTF-8', substr($block, 3)],
            strlen($block) > 1 && $block[0] !== "\0" && $block[1] === "\0" => ['UTF-16LE', $block],
            strlen($block) > 1 && $block[0] === "\0" => ['UTF-16BE', $block],
            default => ['UTF-8', $block],
        };
    }

    /** Uploads left behind (closed tab) are removed after a day. */
    private function cleanOld(): void
    {
        foreach (glob(storage_path('app/private/tally-import/*'), GLOB_ONLYDIR) ?: [] as $d) {
            if (filemtime($d) < time() - 86400) {
                File::deleteDirectory($d);
            }
        }
    }
}
