<?php

namespace App\Services;

use App\Support\CurrentCompany;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\File;
use Illuminate\Validation\ValidationException;

/**
 * Big Tally XML files (hundreds of MB) on a small shared server:
 * 1. the browser sends the file in small parts (optionally gzipped) -> one .part file;
 * 2. prepare() reads it piece by piece (never the whole file in memory), converts UTF-16 to UTF-8
 *    and sorts every TALLYMESSAGE into one file per kind (groups, units, ledgers, items, vouchers);
 * 3. the browser calls step() for each small batch, so no request runs long enough to time out.
 * Vouchers are matched by Tally GUID, so a step that is sent twice never makes duplicates.
 */
class TallyChunkedImport
{
    /** libxml XML_PARSE_RECOVER (PHP has no constant for it): read past a damaged line. */
    private const XML_RECOVER = 1;

    public const MAX_UPLOAD = 400 * 1024 * 1024; // what reaches the server (gzipped by the browser when it can)

    private const KINDS = ['GROUP', 'UNIT', 'LEDGER', 'STOCKITEM', 'VOUCHER'];

    /** Messages per step: small enough that one step finishes well inside a shared host's time limit. */
    private const PER_STEP = ['GROUP' => 100000, 'UNIT' => 100000, 'LEDGER' => 400, 'STOCKITEM' => 400, 'VOUCHER' => 120];

    public function __construct(private CurrentCompany $current, private TallyService $tally) {}

    public function dir(string $id): string
    {
        return storage_path('app/private/tally-import/'.$this->current->require()->id.'-'.$id);
    }

    public function addChunk(string $id, int $index, UploadedFile $file): int
    {
        $dir = $this->dir($id);
        if ($index === 0) {
            $this->cleanOld();
            File::deleteDirectory($dir);
            File::ensureDirectoryExists($dir);
        } elseif (! is_file("$dir/upload.part")) {
            throw ValidationException::withMessages(['file' => 'The upload was interrupted. Please choose the file again.']);
        }
        $size = (is_file("$dir/upload.part") ? filesize("$dir/upload.part") : 0) + $file->getSize();
        if ($size > self::MAX_UPLOAD) {
            File::deleteDirectory($dir);
            throw ValidationException::withMessages(['file' => 'This file is too big (more than 400 MB even after packing). Export one year at a time from Tally.']);
        }
        $in = fopen($file->getRealPath(), 'rb');
        $out = fopen("$dir/upload.part", $index === 0 ? 'wb' : 'ab');
        stream_copy_to_stream($in, $out);
        fclose($in);
        fclose($out);

        return $size;
    }

    /** Reads the uploaded file once and splits it into steps. Returns the plan the browser walks through. */
    public function prepare(string $id, bool $gzipped): array
    {
        $dir = $this->dir($id);
        if (! is_file("$dir/upload.part")) {
            throw ValidationException::withMessages(['file' => 'The upload was interrupted. Please choose the file again.']);
        }
        @set_time_limit(300);
        [$in, $close] = $this->open("$dir/upload.part", $gzipped);

        $out = [];
        $offsets = [];
        foreach (self::KINDS as $k) {
            $out[$k] = fopen("$dir/$k.xml", 'wb');
            $offsets[$k] = [];
        }
        $minDate = null;
        $head = '';
        $enc = null;
        $carry = '';
        $buf = '';
        $total = 0;
        $bad = 0;
        while (! feof($in)) {
            $block = fread($in, 1 << 20);
            if ($block === false || $block === '') {
                break;
            }
            if ($enc === null) {
                $head = substr($block, 0, 400);
                [$enc, $block] = $this->detect($block);
            }
            $block = $carry.$block;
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
                $block = mb_convert_encoding($block, 'UTF-8', $enc);
            } elseif ($enc === 'Windows-1252') {
                $block = mb_convert_encoding($block, 'UTF-8', 'Windows-1252');
            } elseif (! mb_check_encoding($block, 'UTF-8')) {
                // a multi-byte character may be cut at the block end: keep up to 3 bytes for the next round
                for ($cut = 1; $cut <= 3 && ! mb_check_encoding(substr($block, 0, -$cut), 'UTF-8'); $cut++);
                if ($cut <= 3) {
                    $carry = substr($block, -$cut);
                    $block = substr($block, 0, -$cut);
                } else {
                    $enc = 'Windows-1252'; // old Tally ASCII exports with ₹ or accented names
                    $block = mb_convert_encoding($block, 'UTF-8', 'Windows-1252');
                }
            }
            $buf .= $block;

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
                    $bad++;

                    continue;
                }
                foreach ($node->children() as $child) {
                    $kind = $child->getName();
                    if (! isset($out[$kind])) {
                        continue; // voucher types, currencies, cost centres...: not needed
                    }
                    $offsets[$kind][] = ftell($out[$kind]);
                    fwrite($out[$kind], $open.$child->asXML()."</TALLYMESSAGE>\n");
                    $total++;
                    if ($kind === 'VOUCHER' && preg_match('/^(\d{8})$/', trim((string) $child->DATE), $d) && ($minDate === null || $d[1] < $minDate)) {
                        $minDate = $d[1];
                    }
                }
            }
            $s = strpos($buf, '<TALLYMESSAGE', $pos);
            $buf = $s !== false ? substr($buf, $s) : substr($buf, -20);
        }
        $close();
        $sizes = [];
        foreach (self::KINDS as $k) {
            $sizes[$k] = ftell($out[$k]);
            fclose($out[$k]);
        }
        @unlink("$dir/upload.part");

        if ($total === 0) {
            File::deleteDirectory($dir);
            $text = in_array($enc, ['UTF-16LE', 'UTF-16BE'], true) ? (string) @mb_convert_encoding($head, 'UTF-8', $enc) : $head;
            throw ValidationException::withMessages(['file' => str_starts_with(ltrim($text), '<')
                ? 'This XML has no Tally data in it. It looks like a printed report, not a data export. In Tally go to the Day Book (or List of Accounts), press Alt+E (Export), and choose format "XML (Data Interchange)".'
                : $this->tally->notXmlMessage($text)]);
        }

        $steps = [];
        foreach (self::KINDS as $k) {
            $list = $offsets[$k];
            if (in_array($k, ['GROUP', 'UNIT'], true) && $list) {
                $steps[] = [$k, 0, count($list)];

                continue;
            }
            for ($i = 0; $i < count($list); $i += self::PER_STEP[$k]) {
                $steps[] = [$k, $i, min(count($list), $i + self::PER_STEP[$k])];
            }
        }
        $meta = ['offsets' => $offsets, 'sizes' => $sizes, 'steps' => $steps, 'min_date' => $minDate];
        file_put_contents("$dir/meta.json", json_encode($meta));

        return ['steps' => count($steps), 'counts' => array_map('count', $offsets),
            'labels' => array_map(fn ($s) => [$s[0], $s[2] - $s[1]], $steps)];
    }

    public function step(string $id, int $n): array
    {
        $dir = $this->dir($id);
        $meta = is_file("$dir/meta.json") ? json_decode(file_get_contents("$dir/meta.json"), true) : null;
        if (! $meta || ! isset($meta['steps'][$n])) {
            throw ValidationException::withMessages(['file' => 'This upload has ended or expired. Please choose the file again.']);
        }
        @set_time_limit(300);
        if ($n === 0 && $meta['min_date']) {
            $this->tally->widenBooks([$meta['min_date']]);
        }
        [$kind, $from, $to] = $meta['steps'][$n];
        $start = $meta['offsets'][$kind][$from];
        $end = $meta['offsets'][$kind][$to] ?? $meta['sizes'][$kind];
        $fh = fopen("$dir/$kind.xml", 'rb');
        fseek($fh, $start);
        $body = fread($fh, $end - $start);
        fclose($fh);

        $result = $this->tally->importPart("<ENVELOPE><BODY><DATA>\n{$body}</DATA></BODY></ENVELOPE>");
        if ($n === count($meta['steps']) - 1) {
            File::deleteDirectory($dir);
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
