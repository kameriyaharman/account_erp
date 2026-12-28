<?php

namespace App\Services;

use App\Models\Voucher;
use App\Support\CurrentCompany;
use App\Support\Gstin;
use App\Support\Uqc;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;

/**
 * GSTR-1 from the books: sale invoices and credit notes of the period, sorted into the GST portal tables
 * (4 B2B, 5 B2CL, 6A exports, 7 B2CS, 8 nil/exempt, 9B credit/debit notes, 12 HSN split B2B/B2C, 13 documents).
 *
 * Rules followed (GST portal, 2025-26):
 * - B2CL = unregistered + inter-state + invoice value above ₹1,00,000 (limit since 1 Aug 2024).
 * - Table 12 HSN is reported separately for B2B and B2C (from the May 2025 return period), rate-wise.
 * - Credit notes to unregistered buyers go to CDNUR only for B2CL / exports; others reduce B2CS.
 */
class Gstr1Service
{
    public const B2CL_LIMIT = 100000;

    public const JSON_VERSION = 'GST3.2.3';

    public function __construct(private CurrentCompany $current) {}

    /** Lines by table (b2b, b2cl, exp, b2cs, cdnr, cdnur, nil) while build() runs for drill(). */
    private ?array $collected = null;

    /** The bill lines behind one GSTR-1 table, for "tap an amount" (same sorting as the return). */
    public function drill(string $from, string $to, string $key): array
    {
        abort_unless(in_array($key, ['b2b', 'b2cl', 'exp', 'b2cs', 'cdnr', 'cdnur', 'nil'], true), 404);
        $this->collected = [];
        $this->build($from, $to);
        $rows = $this->collected[$key] ?? [];
        $this->collected = null;

        return $rows;
    }

    private function collect(string $key, Voucher $v, $i, int $sign): void
    {
        if ($this->collected === null) {
            return;
        }
        $this->collected[$key][] = (object) ['voucher' => $v, 'rate' => (float) $i->gst_rate, 'txval' => $sign * (float) $i->taxable_value,
            'igst' => $sign * (float) $i->igst, 'cgst' => $sign * (float) $i->cgst, 'sgst' => $sign * (float) $i->sgst, 'cess' => $sign * (float) $i->cess];
    }

    public function build(string $from, string $to): array
    {
        $company = $this->current->require();
        $own = $company->state_code;
        $docs = Voucher::with(['items', 'party:id,gst_type,gstin'])
            ->whereIn('type', ['sales', 'credit_note', 'sales_debit_note'])->whereBetween('date', [$from, $to])
            ->orderBy('date')->orderBy('id')->get();
        $posted = $docs->where('status', 'posted');

        $b2b = $b2cl = $b2cs = $exp = $cdnr = $cdnur = $nil = [];
        $hsn = ['b2b' => [], 'b2c' => []];
        $issues = [];
        $zeroRated = 0;

        foreach ($posted as $v) {
            // a debit note to a customer (extra amount billed later) adds to the supply, like a sale; it is reported as a note (type D)
            $isNote = in_array($v->type, ['credit_note', 'sales_debit_note'], true);
            $sign = $v->type === 'credit_note' ? -1 : 1;
            $gstin = $v->party_gstin ? strtoupper($v->party_gstin) : null;
            $kind = $v->party?->gst_type;
            $pos = $v->place_of_supply ?: ($gstin ? substr($gstin, 0, 2) : $own);
            $export = $kind === 'overseas' || $pos === '96' || $pos === '97';
            $sez = $kind === 'sez';
            $registered = $gstin && ! $export;
            $inter = $export || $sez || $pos !== $own;
            $val = round((float) $v->total, 2);

            if ($gstin && ! Gstin::isValid($gstin)) {
                $issues[] = "{$v->number}: party GSTIN {$gstin} is not valid.";
            }
            if ($gstin && $gstin === strtoupper((string) $company->gstin)) {
                $issues[] = "{$v->number}: party GSTIN is your own GSTIN.";
            }

            // nil / exempt / non-GST lines go to table 8, taxable lines by rate
            // a "taxable" line at 0% (common in Tally imports) is nil-rated, unless it is an export / SEZ supply
            $zeroNil = fn ($i) => ! $export && ! $sez && (float) $i->gst_rate == 0 && $i->line_kind !== 'charge';
            $isTaxable = fn ($i) => in_array($i->tax_category ?? 'taxable', ['taxable', 'zero_rated'], true) && ! $zeroNil($i);
            if ($v->items->contains(fn ($i) => ($i->tax_category ?? 'taxable') === 'taxable' && $zeroNil($i))) {
                $zeroRated++;
            }
            $taxLines = $v->items->filter($isTaxable);
            foreach ($v->items->reject($isTaxable) as $i) {
                $type = ($inter ? 'INTRB2' : 'INTRAB2').($registered ? 'B' : 'C');
                $nil[$type] ??= ['sply_ty' => $type, 'nil_amt' => 0, 'expt_amt' => 0, 'ngsup_amt' => 0];
                $key = ['nil' => 'nil_amt', 'exempt' => 'expt_amt'][$i->tax_category] ?? ($zeroNil($i) ? 'nil_amt' : 'ngsup_amt');
                $nil[$type][$key] = round($nil[$type][$key] + $sign * (float) $i->taxable_value, 2);
                $this->collect('nil', $v, $i, $sign);
            }
            $byRate = $this->byRate($taxLines);

            // table 12 HSN, B2B or B2C
            foreach ($taxLines as $i) {
                if ($i->line_kind === 'charge') {
                    continue; // freight etc. have no HSN of their own; their tax is in the rate totals
                }
                $code = preg_replace('/\D/', '', (string) $i->hsn_sac);
                if (strlen($code) < 4) {
                    $issues[] = "{$v->number}: \"{$i->description}\" needs an HSN/SAC code of at least 4 digits.";
                }
                $service = str_starts_with($code, '99');
                $uqc = $service ? 'NA' : $this->uqc($i->unit);
                $k = $code.'|'.$uqc.'|'.(float) $i->gst_rate;
                $side = $registered ? 'b2b' : 'b2c';
                $hsn[$side][$k] ??= ['hsn_sc' => $code, 'desc' => mb_substr($i->description, 0, 30), 'uqc' => $uqc, 'qty' => 0, 'rt' => (float) $i->gst_rate, 'txval' => 0, 'iamt' => 0, 'camt' => 0, 'samt' => 0, 'csamt' => 0];
                $h = &$hsn[$side][$k];
                $h['qty'] = round($h['qty'] + ($service ? 0 : $sign * (float) $i->qty * (float) ($i->unit_factor ?: 1)), 3);
                foreach (['txval' => 'taxable_value', 'iamt' => 'igst', 'camt' => 'cgst', 'samt' => 'sgst', 'csamt' => 'cess'] as $a => $b) {
                    $h[$a] = round($h[$a] + $sign * (float) $i->{$b}, 2);
                }
                unset($h);
            }
            if (! $byRate) {
                continue;
            }

            $table = ! $isNote
                ? ($export ? 'exp' : ($registered ? 'b2b' : ($inter && $val > self::B2CL_LIMIT ? 'b2cl' : 'b2cs')))
                : ($registered ? 'cdnr' : ($export || ($inter && $val > self::B2CL_LIMIT) ? 'cdnur' : 'b2cs'));
            foreach ($taxLines as $i) {
                $this->collect($table, $v, $i, $sign);
            }

            $base = ['val' => $val, 'pos' => $pos, 'rchrg' => $v->reverse_charge ? 'Y' : 'N'];
            $itms = array_values(array_map(fn ($r, $n) => ['num' => $n + 1, 'itm_det' => $r], $byRate, array_keys(array_values($byRate))));
            if (! $isNote) {
                if ($export) {
                    $wp = (float) $v->igst > 0;
                    $sb = $v->meta['export'] ?? [];
                    $exp[$wp ? 'WPAY' : 'WOPAY'][] = ['inum' => $v->number, 'idt' => $this->d($v->date), 'val' => $val,
                        ...array_filter(['sbpcode' => $sb['port_code'] ?? null, 'sbnum' => $sb['shipping_bill_no'] ?? null,
                            'sbdt' => ! empty($sb['shipping_bill_date']) ? $this->d($sb['shipping_bill_date']) : null]),
                        'itms' => array_map(fn ($r) => ['txval' => $r['txval'], 'rt' => $r['rt'], 'iamt' => $r['iamt'], 'csamt' => $r['csamt']], $byRate)];
                } elseif ($registered) {
                    $b2b[$gstin][] = ['inum' => $v->number, 'idt' => $this->d($v->date), ...$base,
                        'inv_typ' => $sez ? ((float) $v->igst > 0 ? 'SEWP' : 'SEWOP') : 'R', 'itms' => $itms];
                } elseif ($inter && $val > self::B2CL_LIMIT) {
                    $b2cl[$pos][] = ['inum' => $v->number, 'idt' => $this->d($v->date), 'val' => $val, 'itms' => $itms];
                } else {
                    $this->addB2cs($b2cs, $pos, $inter, $byRate, 1);
                }
            } else {
                $note = ['ntty' => $v->type === 'credit_note' ? 'C' : 'D', 'nt_num' => $v->number, 'nt_dt' => $this->d($v->date), ...$base];
                if ($registered) {
                    $cdnr[$gstin][] = [...$note, 'inv_typ' => $sez ? ((float) $v->igst > 0 ? 'SEWP' : 'SEWOP') : 'R', 'itms' => $itms];
                } elseif ($export) {
                    unset($note['rchrg']);
                    $cdnur[] = ['typ' => (float) $v->igst > 0 ? 'EXPWP' : 'EXPWOP', ...$note, 'itms' => $itms];
                } elseif ($inter && $val > self::B2CL_LIMIT) {
                    unset($note['rchrg']);
                    $cdnur[] = ['typ' => 'B2CL', ...$note, 'itms' => $itms];
                } else {
                    $this->addB2cs($b2cs, $pos, $inter, $byRate, $sign);
                }
            }
            if (! $pos) {
                $issues[] = "{$v->number}: place of supply is missing.";
            }
        }

        if ($zeroRated) {
            array_unshift($issues, "{$zeroRated} invoice(s) have 0% GST and are shown as nil-rated (Table 8). If they are exports, open the party and set GST type to Overseas.");
        }
        if (! $company->gstin) {
            array_unshift($issues, 'Your company GSTIN is missing. Add it in Settings → Company.');
        }

        $num = fn (array $rows) => array_values(array_map(fn ($r, $n) => ['num' => $n + 1, ...$r], array_values($rows), array_keys(array_values($rows))));

        $sections = [
            'b2b' => array_map(fn ($ctin, $inv) => ['ctin' => $ctin, 'inv' => $inv], array_keys($b2b), $b2b),
            'b2cl' => array_map(fn ($pos, $inv) => ['pos' => $pos, 'inv' => $inv], array_keys($b2cl), $b2cl),
            'exp' => array_map(fn ($t, $inv) => ['exp_typ' => $t, 'inv' => $inv], array_keys($exp), $exp),
            'b2cs' => array_values(array_filter($b2cs, fn ($r) => $r['txval'] != 0)),
            'cdnr' => array_map(fn ($ctin, $nt) => ['ctin' => $ctin, 'nt' => $nt], array_keys($cdnr), $cdnr),
            'cdnur' => $cdnur,
            'nil' => $nil ? ['inv' => array_values($nil)] : null,
            'hsn' => ($hsn['b2b'] || $hsn['b2c']) ? array_filter(['hsn_b2b' => $num($hsn['b2b']), 'hsn_b2c' => $num($hsn['b2c'])]) : null,
            'doc_issue' => $this->docIssue($docs),
        ];

        return [
            'gstin' => $company->gstin, 'fp' => Carbon::parse($to)->format('mY'), 'from' => $from, 'to' => $to,
            'sections' => $sections,
            'summary' => $this->summary($sections),
            'issues' => array_values(array_unique($issues)),
            'books' => [
                'taxable' => round($posted->sum(fn ($v) => ($v->type === 'credit_note' ? -1 : 1) * (float) $v->taxable_amount), 2),
                'tax' => round($posted->sum(fn ($v) => ($v->type === 'credit_note' ? -1 : 1) * ((float) $v->igst + (float) $v->cgst + (float) $v->sgst + (float) $v->cess)), 2),
            ],
        ];
    }

    /** The file the GST portal accepts (Returns > GSTR-1 > Prepare offline > Upload). */
    public function json(array $data): array
    {
        $out = ['gstin' => $data['gstin'], 'fp' => $data['fp'], 'version' => self::JSON_VERSION, 'hash' => 'hash'];
        foreach ($data['sections'] as $k => $rows) {
            if (! empty($rows) && ($k !== 'doc_issue' || ! empty($rows['doc_det']))) {
                $out[$k] = $rows;
            }
        }

        return $out;
    }

    /** Excel in the layout of the GST offline tool sheets, for the CA to check. */
    public function excel(array $data): string
    {
        $book = new Spreadsheet;
        $book->removeSheetByIndex(0);
        $sheet = function (string $name, array $head, array $rows) use ($book) {
            $s = $book->createSheet();
            $s->setTitle($name);
            $s->fromArray($head, null, 'A1');
            $s->getStyle('A1:'.$s->getHighestColumn().'1')->getFont()->setBold(true);
            if ($rows) {
                $s->fromArray($rows, null, 'A2', true);
            }
            foreach (range(1, count($head)) as $c) {
                $s->getColumnDimensionByColumn($c)->setAutoSize(true);
            }
        };
        $s = $data['sections'];
        $items = fn ($inv) => $inv['itms'];
        $rows = [];
        foreach ($s['b2b'] as $p) {
            foreach ($p['inv'] as $i) {
                foreach ($items($i) as $it) {
                    $d = $it['itm_det'];
                    $rows[] = [$p['ctin'], $i['inum'], $i['idt'], $i['val'], $i['pos'], $i['rchrg'], $i['inv_typ'], $d['rt'], $d['txval'], $d['iamt'], $d['camt'], $d['samt'], $d['csamt']];
                }
            }
        }
        $sheet('b2b', ['GSTIN of recipient', 'Invoice number', 'Invoice date', 'Invoice value', 'Place of supply', 'Reverse charge', 'Invoice type', 'Rate', 'Taxable value', 'IGST', 'CGST', 'SGST', 'Cess'], $rows);
        $rows = [];
        foreach ($s['b2cl'] as $p) {
            foreach ($p['inv'] as $i) {
                foreach ($items($i) as $it) {
                    $d = $it['itm_det'];
                    $rows[] = [$i['inum'], $i['idt'], $i['val'], $p['pos'], $d['rt'], $d['txval'], $d['iamt'], $d['csamt']];
                }
            }
        }
        $sheet('b2cl', ['Invoice number', 'Invoice date', 'Invoice value', 'Place of supply', 'Rate', 'Taxable value', 'IGST', 'Cess'], $rows);
        $sheet('b2cs', ['Type', 'Place of supply', 'Supply type', 'Rate', 'Taxable value', 'IGST', 'CGST', 'SGST', 'Cess'],
            array_map(fn ($r) => [$r['typ'], $r['pos'], $r['sply_ty'], $r['rt'], $r['txval'], $r['iamt'], $r['camt'], $r['samt'], $r['csamt']], $s['b2cs']));
        $rows = [];
        foreach ($s['exp'] as $p) {
            foreach ($p['inv'] as $i) {
                foreach ($i['itms'] as $d) {
                    $rows[] = [$p['exp_typ'], $i['inum'], $i['idt'], $i['val'], $i['sbpcode'] ?? '', $i['sbnum'] ?? '', $i['sbdt'] ?? '', $d['rt'], $d['txval'], $d['iamt'], $d['csamt']];
                }
            }
        }
        $sheet('exp', ['Export type', 'Invoice number', 'Invoice date', 'Invoice value', 'Port code', 'Shipping bill no.', 'Shipping bill date', 'Rate', 'Taxable value', 'IGST', 'Cess'], $rows);
        $rows = [];
        foreach ($s['cdnr'] as $p) {
            foreach ($p['nt'] as $n) {
                foreach ($items($n) as $it) {
                    $d = $it['itm_det'];
                    $rows[] = [$p['ctin'], $n['nt_num'], $n['nt_dt'], 'C', $n['val'], $n['pos'], $n['rchrg'], $n['inv_typ'], $d['rt'], $d['txval'], $d['iamt'], $d['camt'], $d['samt'], $d['csamt']];
                }
            }
        }
        $sheet('cdnr', ['GSTIN of recipient', 'Note number', 'Note date', 'Note type', 'Note value', 'Place of supply', 'Reverse charge', 'Note supply type', 'Rate', 'Taxable value', 'IGST', 'CGST', 'SGST', 'Cess'], $rows);
        $rows = [];
        foreach ($s['cdnur'] as $n) {
            foreach ($items($n) as $it) {
                $d = $it['itm_det'];
                $rows[] = [$n['typ'], $n['nt_num'], $n['nt_dt'], 'C', $n['val'], $n['pos'], $d['rt'], $d['txval'], $d['iamt'], $d['csamt']];
            }
        }
        $sheet('cdnur', ['UR type', 'Note number', 'Note date', 'Note type', 'Note value', 'Place of supply', 'Rate', 'Taxable value', 'IGST', 'Cess'], $rows);
        $sheet('exemp', ['Description', 'Nil rated', 'Exempted', 'Non-GST'], array_map(fn ($r) => [[
            'INTRB2B' => 'Inter-state supplies to registered persons', 'INTRAB2B' => 'Intra-state supplies to registered persons',
            'INTRB2C' => 'Inter-state supplies to unregistered persons', 'INTRAB2C' => 'Intra-state supplies to unregistered persons'][$r['sply_ty']], $r['nil_amt'], $r['expt_amt'], $r['ngsup_amt']], $s['nil']['inv'] ?? []));
        $hsnHead = ['HSN', 'Description', 'UQC', 'Total quantity', 'Rate', 'Taxable value', 'IGST', 'CGST', 'SGST', 'Cess'];
        $hsnRows = fn ($list) => array_map(fn ($r) => [$r['hsn_sc'], $r['desc'], $r['uqc'], $r['qty'], $r['rt'], $r['txval'], $r['iamt'], $r['camt'], $r['samt'], $r['csamt']], $list ?? []);
        $sheet('hsn(b2b)', $hsnHead, $hsnRows($s['hsn']['hsn_b2b'] ?? []));
        $sheet('hsn(b2c)', $hsnHead, $hsnRows($s['hsn']['hsn_b2c'] ?? []));
        $rows = [];
        foreach ($s['doc_issue']['doc_det'] ?? [] as $d) {
            foreach ($d['docs'] as $x) {
                $rows[] = [$d['doc_typ'], $x['from'], $x['to'], $x['totnum'], $x['cancel']];
            }
        }
        $sheet('docs', ['Nature of document', 'Sr. no. from', 'Sr. no. to', 'Total number', 'Cancelled'], $rows);

        $path = tempnam(sys_get_temp_dir(), 'gstr1').'.xlsx';
        (new Xlsx($book))->save($path);

        return $path;
    }

    private function byRate(Collection $lines): array
    {
        $out = [];
        foreach ($lines as $i) {
            $rt = (float) $i->gst_rate;
            $out[(string) $rt] ??= ['txval' => 0, 'rt' => $rt, 'iamt' => 0, 'camt' => 0, 'samt' => 0, 'csamt' => 0];
            foreach (['txval' => 'taxable_value', 'iamt' => 'igst', 'camt' => 'cgst', 'samt' => 'sgst', 'csamt' => 'cess'] as $a => $b) {
                $out[(string) $rt][$a] = round($out[(string) $rt][$a] + (float) $i->{$b}, 2);
            }
        }
        ksort($out, SORT_NUMERIC);

        return array_values($out);
    }

    private function addB2cs(array &$b2cs, ?string $pos, bool $inter, array $byRate, int $sign): void
    {
        foreach ($byRate as $r) {
            $pos = (string) $pos;
            $k = $pos.'|'.$r['rt'].'|'.($inter ? 'INTER' : 'INTRA');
            $b2cs[$k] ??= ['sply_ty' => $inter ? 'INTER' : 'INTRA', 'pos' => $pos, 'typ' => 'OE', 'rt' => $r['rt'], 'txval' => 0, 'iamt' => 0, 'camt' => 0, 'samt' => 0, 'csamt' => 0];
            foreach (['txval', 'iamt', 'camt', 'samt', 'csamt'] as $a) {
                $b2cs[$k][$a] = round($b2cs[$k][$a] + $sign * $r[$a], 2);
            }
        }
    }

    /** Table 13: number range per series, with cancelled count. */
    private function docIssue(Collection $docs): array
    {
        $det = [];
        foreach ([['sales', 1, 'Invoices for outward supply'], ['sales_debit_note', 4, 'Debit Note'], ['credit_note', 5, 'Credit Note']] as [$type, $no, $label]) {
            $series = $docs->where('type', $type)->groupBy(fn ($v) => $v->series ?: preg_replace('/\d+$/', '', $v->number));
            $rows = [];
            foreach ($series->values() as $n => $list) {
                $sorted = $list->sortBy(fn ($v) => [$v->date, $v->id])->values();
                $cancel = $list->where('status', 'cancelled')->count();
                $rows[] = ['num' => $n + 1, 'from' => $sorted->first()->number, 'to' => $sorted->last()->number,
                    'totnum' => $list->count(), 'cancel' => $cancel, 'net_issue' => $list->count() - $cancel];
            }
            if ($rows) {
                $det[] = ['doc_num' => $no, 'doc_typ' => $label, 'docs' => $rows];
            }
        }

        return ['doc_det' => $det];
    }

    private function summary(array $s): array
    {
        $sum = function (iterable $lines) {
            $t = ['count' => 0, 'txval' => 0.0, 'iamt' => 0.0, 'camt' => 0.0, 'samt' => 0.0, 'csamt' => 0.0];
            foreach ($lines as [$count, $rows]) {
                $t['count'] += $count;
                foreach ($rows as $r) {
                    foreach (['txval', 'iamt', 'camt', 'samt', 'csamt'] as $k) {
                        $t[$k] = round($t[$k] + (float) ($r[$k] ?? 0), 2);
                    }
                }
            }

            return $t;
        };
        $inv = fn (array $groups, string $key) => collect($groups)->flatMap(fn ($g) => $g[$key])->map(fn ($i) => [1, array_map(fn ($x) => $x['itm_det'] ?? $x, $i['itms'])]);

        return [
            ['key' => 'b2b', 'table' => '4A', 'name' => 'B2B invoices (to registered buyers)', ...$sum($inv($s['b2b'], 'inv'))],
            ['key' => 'b2cl', 'table' => '5', 'name' => 'B2C large (inter-state above ₹1 lakh)', ...$sum($inv($s['b2cl'], 'inv'))],
            ['key' => 'exp', 'table' => '6A', 'name' => 'Exports', ...$sum($inv($s['exp'], 'inv'))],
            ['key' => 'b2cs', 'table' => '7', 'name' => 'B2C others (rate and state-wise)', ...$sum([[count($s['b2cs']), $s['b2cs']]])],
            ['key' => 'cdnr', 'table' => '9B', 'name' => 'Credit notes to registered buyers', ...$sum($inv($s['cdnr'], 'nt'))],
            ['key' => 'cdnur', 'table' => '9B', 'name' => 'Credit notes to unregistered buyers', ...$sum(collect($s['cdnur'])->map(fn ($n) => [1, array_map(fn ($x) => $x['itm_det'], $n['itms'])]))],
            ['key' => 'nil', 'table' => '8', 'name' => 'Nil-rated, exempt and non-GST sales', 'count' => count($s['nil']['inv'] ?? []), 'txval' => round(collect($s['nil']['inv'] ?? [])->sum(fn ($r) => $r['nil_amt'] + $r['expt_amt'] + $r['ngsup_amt']), 2), 'iamt' => 0.0, 'camt' => 0.0, 'samt' => 0.0, 'csamt' => 0.0],
        ];
    }

    private function uqc(?string $u): string
    {
        $u = strtoupper(trim((string) $u));
        if (isset(Uqc::CODES[$u])) {
            return $u;
        }
        $hit = array_search(strtolower($u), array_map('strtolower', Uqc::CODES), true);

        return $hit ?: 'OTH';
    }

    private function d($date): string
    {
        return Carbon::parse($date)->format('d-m-Y');
    }
}
