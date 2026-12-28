<?php

namespace App\Services;

use App\Models\Gstr2aImport;
use App\Models\Voucher;
use App\Support\CurrentCompany;
use App\Support\IndianStates;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use ZipArchive;

/**
 * GSTR-3B working and RCM summary, calculated from the books; GSTR-2A / 2B from the GST portal file the user uploads,
 * matched with purchase bills. Portal data and software-calculated data are kept apart and labelled.
 */
class GstReturnsService
{
    private const HEADS = ['igst', 'cgst', 'sgst', 'cess'];

    public function __construct(private CurrentCompany $current) {}

    /** Bill lines of the period with the facts 3B needs. */
    private function lines(string $from, string $to): Collection
    {
        return Voucher::with(['items', 'party:id,gst_type,gstin,name'])
            ->whereIn('type', Voucher::INVOICE_TYPES)->where('status', 'posted')
            ->whereBetween('date', [$from, $to])->orderBy('date')->orderBy('id')->get()
            ->flatMap(function (Voucher $v) {
                $sales = in_array($v->type, Voucher::SALES_INVOICE_TYPES, true);
                $sign = in_array($v->type, ['credit_note', 'debit_note'], true) ? -1 : 1;
                $kind = $v->party?->gst_type;
                $pos = $v->place_of_supply;

                return $v->items->map(fn ($i) => (object) [
                    'voucher' => $v, 'sales' => $sales, 'sign' => $sign, 'item' => $i,
                    'export' => $kind === 'overseas' || in_array($pos, ['96', '97'], true), 'sez' => $kind === 'sez',
                    'registered' => (bool) $v->party_gstin, 'inter' => (bool) $v->is_inter_state, 'pos' => $pos,
                    'category' => $i->tax_category ?? 'taxable', 'rate' => (float) $i->gst_rate, 'rcm' => (bool) $i->rcm,
                    'txval' => $sign * (float) $i->taxable_value,
                    'igst' => $sign * (float) $i->igst, 'cgst' => $sign * (float) $i->cgst, 'sgst' => $sign * (float) $i->sgst, 'cess' => $sign * (float) $i->cess,
                ]);
            })->concat($this->rcmEntryLines($from, $to));
    }

    /**
     * Reverse charge on payment / journal entries: an expense account marked RCM with a GST rate.
     * The amount debited is the taxable value; the tax is worked out at the account's rate
     * (IGST if the account says the supplier is in another state, else CGST + SGST).
     */
    public function rcmEntryLines(string $from, string $to): Collection
    {
        $rows = DB::table('ledger_entries as e')->join('vouchers as v', 'v.id', '=', 'e.voucher_id')->join('ledgers as l', 'l.id', '=', 'e.ledger_id')
            ->where('e.company_id', $this->current->require()->id)->where('l.rcm', true)->where('l.rcm_rate', '>', 0)->where('v.status', 'posted')
            ->whereNotIn('v.type', Voucher::INVOICE_TYPES)->whereBetween('v.date', [$from, $to])
            ->groupBy('v.id', 'l.id', 'l.name', 'l.rcm_rate', 'l.rcm_igst')
            ->selectRaw('v.id as voucher_id, l.name, l.rcm_rate, l.rcm_igst, SUM(e.debit) - SUM(e.credit) as amount')->get()
            ->filter(fn ($r) => abs((float) $r->amount) >= 0.01);
        if ($rows->isEmpty()) {
            return collect();
        }
        $vouchers = Voucher::with('party:id,gst_type,gstin,name,state_code')->whereIn('id', $rows->pluck('voucher_id'))->get()->keyBy('id');
        $home = $this->current->require()->state_code;
        // the supplier's state decides the tax: the entry's party, else a party account in the same entry
        $partyState = DB::table('ledger_entries as e')->join('ledgers as l', 'l.id', '=', 'e.ledger_id')
            ->whereIn('e.voucher_id', $rows->pluck('voucher_id'))->where('l.type', 'party')
            ->where(fn ($q) => $q->whereNotNull('l.state_code')->orWhereNotNull('l.gstin'))
            ->get(['e.voucher_id', 'l.state_code', 'l.gstin'])
            ->mapWithKeys(fn ($x) => [$x->voucher_id => $x->state_code ?: substr((string) $x->gstin, 0, 2)]);

        return $rows->map(function ($r) use ($vouchers, $home, $partyState) {
            $v = $vouchers[$r->voucher_id];
            $tx = round((float) $r->amount, 2);
            $rate = (float) $r->rcm_rate;
            $state = $v->party?->state_code ?: ($v->party?->gstin ? substr($v->party->gstin, 0, 2) : null) ?: ($partyState[$r->voucher_id] ?? null);
            $igst = $state ? $state !== $home : (bool) $r->rcm_igst;
            $tax = round($tx * $rate / 100, 2);
            $half = round($tax / 2, 2);

            return (object) [
                'voucher' => $v, 'sales' => false, 'sign' => 1, 'item' => (object) ['description' => $r->name],
                'export' => false, 'sez' => false, 'registered' => false, 'inter' => $igst, 'pos' => null,
                'category' => 'taxable', 'rate' => $rate, 'rcm' => true, 'txval' => $tx,
                'igst' => $igst ? $tax : 0.0, 'cgst' => $igst ? 0.0 : $half, 'sgst' => $igst ? 0.0 : $half, 'cess' => 0.0,
            ];
        })->values();
    }

    private function sum(Collection $rows): array
    {
        $out = ['txval' => round($rows->sum('txval'), 2)];
        foreach (self::HEADS as $h) {
            $out[$h] = round($rows->sum($h), 2);
        }

        return $out;
    }

    /**
     * Amounts booked to RCM accounts through payment / journal / receipt entries. Those carry no GST rate,
     * so no RCM tax can be worked out: the screens ask the user to enter them as a purchase bill instead.
     */
    public function rcmOutside(string $from, string $to): array
    {
        return DB::table('ledger_entries as e')
            ->join('vouchers as v', 'v.id', '=', 'e.voucher_id')->join('ledgers as l', 'l.id', '=', 'e.ledger_id')
            ->where('e.company_id', $this->current->require()->id)->where('l.rcm', true)->where('v.status', 'posted')
            ->where(fn ($q) => $q->whereNull('l.rcm_rate')->orWhere('l.rcm_rate', '<=', 0))
            ->whereNotIn('v.type', Voucher::INVOICE_TYPES)->whereBetween('v.date', [$from, $to])
            ->groupBy('l.id', 'l.name')->selectRaw('l.id as ledger_id, l.name, SUM(e.debit) - SUM(e.credit) as amount, COUNT(DISTINCT v.id) as entries')
            ->get()->filter(fn ($r) => abs((float) $r->amount) >= 0.01)
            ->map(fn ($r) => ['ledger_id' => $r->ledger_id, 'name' => $r->name, 'amount' => round((float) $r->amount, 2), 'entries' => (int) $r->entries])->values()->all();
    }

    /** Purchase lines booked to an RCM account but saved without the RCM tick (e.g. the account was marked RCM later). */
    public function rcmUnticked(string $from, string $to): array
    {
        return DB::table('voucher_items as i')->join('vouchers as v', 'v.id', '=', 'i.voucher_id')->join('ledgers as l', 'l.id', '=', 'i.ledger_id')
            ->where('v.company_id', $this->current->require()->id)->where('l.rcm', true)->where('i.rcm', false)->where('v.status', 'posted')
            ->whereIn('v.type', ['purchase', 'debit_note'])->whereBetween('v.date', [$from, $to])
            ->orderBy('v.date')->get(['v.id as voucher_id', 'v.type', 'v.number', 'v.date', 'i.description', 'l.name as account', 'i.taxable_value'])
            ->map(fn ($r) => ['voucher_id' => $r->voucher_id, 'type' => $r->type, 'number' => $r->number, 'date' => substr((string) $r->date, 0, 10),
                'description' => $r->description, 'account' => $r->account, 'txval' => round((float) $r->taxable_value, 2)])->all();
    }

    /**
     * Bill lines of the period sorted into the GSTR-3B boxes. The same sorting feeds the return and
     * the "tap an amount" list of bills behind it, so the two always agree.
     */
    private function buckets(string $from, string $to): array
    {
        $company = $this->current->require();
        $all = $this->lines($from, $to);
        // sales under reverse charge (e.g. GTA): the customer pays that GST, so it is not our 3B liability
        $out = $all->where('sales', true)->where('rcm', false);
        $outRcm = $all->where('sales', true)->where('rcm', true);
        $in = $all->where('sales', false);

        $zero = fn ($l) => $l->export || $l->sez;
        $nilLike = fn ($l) => in_array($l->category, ['nil', 'exempt'], true) || ($l->category === 'taxable' && $l->rate == 0 && ! $zero($l));
        $taxableOut = $out->filter(fn ($l) => in_array($l->category, ['taxable', 'zero_rated'], true) && ! $nilLike($l));
        $noCredit = in_array($company->gst_type, ['composition', 'unregistered'], true);
        $itcLines = $noCredit ? collect() : $in;
        $imports = $itcLines->filter(fn ($l) => $l->export);
        $inNil = $in->filter($nilLike);

        return [
            '3.1a' => $taxableOut->reject($zero), '3.1b' => $taxableOut->filter($zero), '3.1c' => $out->filter($nilLike),
            '3.1d' => $in->where('rcm', true), '3.1e' => $out->where('category', 'non_gst'),
            '3.2' => $taxableOut->reject($zero)->filter(fn ($l) => $l->inter && ! $l->registered),
            '4a1' => $imports->reject(fn ($l) => $l->rcm), '4a2' => $imports->filter(fn ($l) => $l->rcm),
            '4a3' => $itcLines->filter(fn ($l) => $l->rcm && ! $l->export), '4a5' => $itcLines->reject(fn ($l) => $l->rcm || $l->export),
            'out_rcm' => $outRcm,
            '5nil' => $inNil, '5ngst' => $in->where('category', 'non_gst'),
            '_no_credit' => $noCredit,
        ];
    }

    /** The bills behind one GSTR-3B box (e.g. 3.1a), for "tap an amount". */
    public function gstr3bLines(string $from, string $to, string $key): Collection
    {
        $b = $this->buckets($from, $to);
        abort_unless(isset($b[$key]) && $key[0] !== '_', 404);

        return $b[$key];
    }

    public function gstr3b(string $from, string $to): array
    {
        $company = $this->current->require();
        $b = $this->buckets($from, $to);

        $s31 = [
            'a' => $this->sum($b['3.1a']),
            'b' => $this->sum($b['3.1b']),
            'c' => $this->sum($b['3.1c']),
            'd' => $this->sum($b['3.1d']),
            'e' => $this->sum($b['3.1e']),
        ];

        // 3.2: inter-state supplies to unregistered persons, by place of supply
        $s32 = $b['3.2']->groupBy('pos')
            ->map(fn ($g, $pos) => ['pos' => $pos, 'state' => IndianStates::STATES[$pos] ?? $pos, 'txval' => round($g->sum('txval'), 2), 'igst' => round($g->sum('igst'), 2)])
            ->values();

        // 4: input tax credit
        $noCredit = $b['_no_credit'];
        $itc = [
            'import_goods' => $this->sum($b['4a1']),
            'import_services' => $this->sum($b['4a2']),
            'rcm' => $this->sum($b['4a3']),
            'isd' => $this->zeroRow(),
            'other' => $this->sum($b['4a5']),
        ];
        $available = $this->zeroRow();
        foreach ($itc as $row) {
            foreach (self::HEADS as $h) {
                $available[$h] = round($available[$h] + $row[$h], 2);
            }
        }
        $reversed = $this->zeroRow(); // no reversal data in the books: the user adds it on the portal if any
        $net = [];
        foreach (self::HEADS as $h) {
            $net[$h] = round($available[$h] - $reversed[$h], 2);
        }

        // 5: exempt, nil and non-GST inward supplies
        $inNil = $b['5nil'];
        $nonGst = $b['5ngst'];
        $s5 = [
            'nil_exempt' => ['inter' => round($inNil->where('inter', true)->sum('txval'), 2), 'intra' => round($inNil->where('inter', false)->sum('txval'), 2)],
            'non_gst' => ['inter' => round($nonGst->where('inter', true)->sum('txval'), 2), 'intra' => round($nonGst->where('inter', false)->sum('txval'), 2)],
        ];

        // 6.1: payment. Liability on own supplies (3.1 a + b) can use credit; RCM (3.1 d) is paid in cash.
        $liability = [];
        foreach (self::HEADS as $h) {
            $liability[$h] = max(round($s31['a'][$h] + $s31['b'][$h], 2), 0);
        }
        [$used, $cash, $left] = $this->setOff($liability, $net);
        $payment = [];
        foreach (self::HEADS as $h) {
            $payment[$h] = [
                'liability' => $liability[$h], 'paid_by_itc' => $used[$h], 'cash' => $cash[$h],
                'rcm_cash' => max(round($s31['d'][$h], 2), 0), 'total_cash' => round($cash[$h] + max($s31['d'][$h], 0), 2), 'credit_left' => $left[$h],
            ];
        }

        return [
            'source' => 'books', 'from' => $from, 'to' => $to, 'gstin' => $company->gstin, 'no_credit' => $noCredit,
            's3_1' => $s31, 'outward_rcm' => $this->sum($b['out_rcm']), 's3_2' => $s32, 'itc' => $itc, 'itc_available' => $available, 'itc_reversed' => $reversed, 'itc_net' => $net,
            's5' => $s5, 'payment' => $payment, 'rcm_outside' => $this->rcmOutside($from, $to), 'unticked' => $this->rcmUnticked($from, $to),
        ];
    }

    private function zeroRow(): array
    {
        return ['txval' => 0.0, 'igst' => 0.0, 'cgst' => 0.0, 'sgst' => 0.0, 'cess' => 0.0];
    }

    /**
     * Uses input tax credit against output tax in the order the GST law sets: IGST credit first (IGST, then CGST, then SGST),
     * then CGST credit (CGST, then IGST), then SGST credit (SGST, then IGST). Cess credit only against cess.
     */
    private function setOff(array $liability, array $credit): array
    {
        $due = $liability;
        $have = array_map(fn ($v) => max($v, 0), $credit);
        $used = array_fill_keys(self::HEADS, 0.0);
        $use = function (string $from, string $against) use (&$due, &$have, &$used) {
            $x = min($have[$from], $due[$against]);
            $have[$from] = round($have[$from] - $x, 2);
            $due[$against] = round($due[$against] - $x, 2);
            $used[$against] = round($used[$against] + $x, 2);
        };
        foreach ([['igst', 'igst'], ['igst', 'cgst'], ['igst', 'sgst'], ['cgst', 'cgst'], ['cgst', 'igst'], ['sgst', 'sgst'], ['sgst', 'igst'], ['cess', 'cess']] as [$f, $a]) {
            $use($f, $a);
        }

        return [$used, $due, $have];
    }

    /** RCM summary: every purchase line marked reverse charge in the period. */
    public function rcm(string $from, string $to): array
    {
        $rows = $this->lines($from, $to)->where('sales', false)->where('rcm', true)->map(fn ($l) => [
            'voucher_id' => $l->voucher->id, 'type' => $l->voucher->type, 'number' => $l->voucher->number, 'date' => $l->voucher->date->toDateString(),
            'supplier' => $l->voucher->party_name ?? $l->voucher->party?->name, 'gstin' => $l->voucher->party_gstin,
            'ref' => $l->voucher->reference_no, 'description' => $l->item->description, 'pos' => $l->pos,
            'rate' => $l->rate, 'txval' => round($l->txval, 2), 'igst' => round($l->igst, 2), 'cgst' => round($l->cgst, 2), 'sgst' => round($l->sgst, 2), 'cess' => round($l->cess, 2),
        ])->values();
        $total = ['txval' => 0.0, 'igst' => 0.0, 'cgst' => 0.0, 'sgst' => 0.0, 'cess' => 0.0];
        foreach ($rows as $r) {
            foreach ($total as $k => $v) {
                $total[$k] = round($v + $r[$k], 2);
            }
        }

        return ['from' => $from, 'to' => $to, 'rows' => $rows, 'total' => $total, 'rcm_outside' => $this->rcmOutside($from, $to), 'unticked' => $this->rcmUnticked($from, $to)];
    }

    // ---------------- GSTR-2A / 2B ----------------

    /** Reads a GSTR-2A or 2B JSON (or the ZIP the portal gives) into one list of supplier documents. */
    public function parse(string $path, string $name): array
    {
        $text = null;
        if (str_ends_with(strtolower($name), '.zip')) {
            $zip = new ZipArchive;
            if ($zip->open($path) !== true) {
                throw ValidationException::withMessages(['file' => 'This ZIP file could not be opened. Download it again from the GST portal.']);
            }
            for ($i = 0; $i < $zip->numFiles; $i++) {
                if (str_ends_with(strtolower($zip->getNameIndex($i)), '.json')) {
                    $text = $zip->getFromIndex($i);
                    break;
                }
            }
            $zip->close();
            if ($text === null) {
                throw ValidationException::withMessages(['file' => 'No JSON file inside this ZIP. Upload the GSTR-2A / 2B JSON from the GST portal.']);
            }
        } else {
            $text = file_get_contents($path);
        }
        $j = json_decode((string) $text, true);
        if (! is_array($j)) {
            throw ValidationException::withMessages(['file' => 'This is not a GSTR-2A / 2B JSON file. On the GST portal: Returns Dashboard > GSTR-2A or 2B > Download > Generate JSON.']);
        }
        $kind = isset($j['data']['docdata']) ? '2B' : '2A';
        $d = $kind === '2B' ? $j['data']['docdata'] : $j;
        $fileGstin = strtoupper((string) ($kind === '2B' ? ($j['data']['gstin'] ?? '') : ($j['gstin'] ?? '')));
        $fp = (string) ($kind === '2B' ? ($j['data']['rtnprd'] ?? '') : ($j['fp'] ?? ''));
        $docs = [];
        $date = fn ($s) => preg_match('/^(\d{2})-(\d{2})-(\d{4})$/', (string) $s, $m) ? "{$m[3]}-{$m[2]}-{$m[1]}" : null;
        $tax = function (array $items, bool $b2b) {
            $t = ['txval' => 0.0, 'igst' => 0.0, 'cgst' => 0.0, 'sgst' => 0.0, 'cess' => 0.0];
            foreach ($items as $it) {
                $x = $b2b ? ($it['itm_det'] ?? $it) : $it;
                $t['txval'] += (float) ($x['txval'] ?? 0);
                $t['igst'] += (float) ($x['iamt'] ?? $x['igst'] ?? 0);
                $t['cgst'] += (float) ($x['camt'] ?? $x['cgst'] ?? 0);
                $t['sgst'] += (float) ($x['samt'] ?? $x['sgst'] ?? 0);
                $t['cess'] += (float) ($x['csamt'] ?? $x['cess'] ?? 0);
            }

            return array_map(fn ($v) => round($v, 2), $t);
        };
        foreach ($d['b2b'] ?? [] as $sup) {
            foreach ($sup['inv'] ?? [] as $inv) {
                $docs[] = ['gstin' => strtoupper((string) ($sup['ctin'] ?? '')), 'name' => $sup['trdnm'] ?? null, 'type' => 'INV',
                    'number' => (string) ($inv['inum'] ?? ''), 'date' => $date($inv['idt'] ?? $inv['dt'] ?? null), 'value' => round((float) ($inv['val'] ?? 0), 2),
                    'pos' => $inv['pos'] ?? null, 'rcm' => ($inv['rchrg'] ?? $inv['rev'] ?? 'N') === 'Y',
                    'filed' => $kind === '2B' ? true : (($sup['cfs'] ?? 'Y') === 'Y'), ...$tax($inv['itms'] ?? $inv['items'] ?? [], $kind === '2A')];
            }
        }
        foreach (['cdn' => 'nt', 'cdnr' => 'nt'] as $key => $list) {
            foreach ($d[$key] ?? [] as $sup) {
                foreach ($sup[$list] ?? [] as $nt) {
                    $credit = in_array($nt['ntty'] ?? $nt['typ'] ?? 'C', ['C'], true);
                    $t = $tax($nt['itms'] ?? $nt['items'] ?? [], $kind === '2A');
                    $docs[] = ['gstin' => strtoupper((string) ($sup['ctin'] ?? '')), 'name' => $sup['trdnm'] ?? null, 'type' => $credit ? 'CRN' : 'DBN',
                        'number' => (string) ($nt['nt_num'] ?? $nt['ntnum'] ?? ''), 'date' => $date($nt['nt_dt'] ?? $nt['dt'] ?? null), 'value' => round((float) ($nt['val'] ?? 0), 2),
                        'pos' => $nt['pos'] ?? null, 'rcm' => ($nt['rchrg'] ?? $nt['rev'] ?? 'N') === 'Y', 'filed' => true, ...$t];
                }
            }
        }
        if (! $docs && ! array_key_exists('b2b', $d)) {
            throw ValidationException::withMessages(['file' => 'No supplier invoices (B2B) found in this file. Check that it is a GSTR-2A or 2B JSON.']);
        }

        return ['kind' => $kind, 'gstin' => $fileGstin, 'fp' => $fp, 'docs' => $docs];
    }

    public static function key(?string $gstin, ?string $number): string
    {
        // BS/0012, BS-12 and bs 12 are the same bill: drop separators and leading zeros of each number part
        $n = preg_replace('/(?<![0-9])0+(?=[0-9])/', '', preg_replace('/[^A-Z0-9]/', '', strtoupper((string) $number)));

        return strtoupper((string) $gstin).'|'.$n;
    }

    /** Purchase / debit note lines with tax, for "tap an amount" on GSTR-2A. */
    public function purchaseTaxLines(string $from, string $to): Collection
    {
        return $this->lines($from, $to)->filter(fn ($l) => ! $l->sales && abs($l->igst + $l->cgst + $l->sgst + $l->cess) >= 0.01)->values();
    }

    /**
     * Portal documents for the period next to the purchase bills in the books, with the match result.
     * Without an uploaded portal file, the taxed purchases of the books are listed (status in_books).
     */
    public function gstr2a(string $from, string $to): array
    {
        $months = [];
        for ($m = Carbon::parse($from)->startOfMonth(); $m->lte(Carbon::parse($to)); $m->addMonth()) {
            $months[] = $m->format('Y-m');
        }
        $imports = Gstr2aImport::whereIn('period', $months)->get();
        $import = $imports->isEmpty() ? null : (object) [
            'invoices' => $imports->flatMap(fn ($i) => $i->invoices ?? [])->all(),
            'kind' => $imports->first()->kind, 'file_name' => $imports->pluck('file_name')->implode(', '), 'updated_at' => $imports->max('updated_at'),
        ];
        $period = count($months) === 1 ? $months[0] : "{$from} to {$to}";
        $books = Voucher::whereIn('type', ['purchase', 'debit_note'])->where('status', 'posted')->whereBetween('date', [$from, $to])
            ->orderBy('date')->get()->map(fn ($v) => [
                'id' => $v->id, 'type' => $v->type, 'number' => $v->number, 'ref' => $v->reference_no, 'date' => $v->date->toDateString(),
                'supplier' => $v->party_name, 'gstin' => $v->party_gstin ? strtoupper($v->party_gstin) : null,
                'value' => round((float) $v->total, 2), 'txval' => round((float) $v->taxable_amount, 2),
                'tax' => round((float) $v->igst + (float) $v->cgst + (float) $v->sgst + (float) $v->cess, 2),
            ]);
        $rows = [];
        $seen = [];
        $bookIndex = $books->filter(fn ($b) => $b['gstin'])->keyBy(fn ($b) => self::key($b['gstin'], $b['ref'] ?: $b['number']));
        foreach ($import?->invoices ?? [] as $p) {
            $k = self::key($p['gstin'], $p['number']);
            $b = $bookIndex[$k] ?? null;
            if (! $b) {
                // booked in another month?
                $other = Voucher::whereIn('type', ['purchase', 'debit_note'])->where('status', 'posted')->where('party_gstin', $p['gstin'])
                    ->get(['id', 'number', 'reference_no', 'date'])->first(fn ($v) => self::key($p['gstin'], $v->reference_no ?: $v->number) === $k);
            }
            $ptax = round($p['igst'] + $p['cgst'] + $p['sgst'] + $p['cess'], 2);
            $status = $b ? (abs($b['txval'] - $p['txval']) <= 1 && abs($b['tax'] - $ptax) <= 1 ? 'matched' : 'different') : (isset($other) && $other ? 'other_month' : 'not_in_books');
            if ($b) {
                $seen[$b['id']] = true;
            }
            $rows[] = ['status' => $status, 'portal' => [...$p, 'tax' => $ptax], 'books' => $b,
                'other' => ! $b && isset($other) && $other ? ['id' => $other->id, 'number' => $other->number, 'date' => $other->date->toDateString()] : null];
            unset($other);
        }
        foreach ($books as $b) {
            if (! isset($seen[$b['id']]) && $b['tax'] > 0 && ($b['gstin'] || ! $import)) {
                $rows[] = ['status' => $import ? 'not_in_portal' : 'in_books', 'portal' => null, 'books' => $b, 'other' => null];
            }
        }
        $count = collect($rows)->countBy('status');

        return [
            'period' => $period, 'from' => $from, 'to' => $to, 'months' => count($months), 'source' => $import ? ['kind' => $import->kind, 'file' => $import->file_name, 'uploaded_at' => $import->updated_at ? Carbon::parse($import->updated_at)->toIso8601String() : null] : null,
            'rows' => $rows, 'counts' => $count, 'books_count' => $books->count(),
            'portal_tax' => round(collect($import?->invoices ?? [])->sum(fn ($p) => ($p['type'] === 'CRN' ? -1 : 1) * ($p['igst'] + $p['cgst'] + $p['sgst'] + $p['cess'])), 2),
            'books_tax' => round($books->sum(fn ($b) => ($b['type'] === 'debit_note' ? -1 : 1) * $b['tax']), 2),
        ];
    }
}
