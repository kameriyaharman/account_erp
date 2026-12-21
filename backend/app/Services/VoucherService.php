<?php

namespace App\Services;

use App\Models\AccountGroup;
use App\Models\AuditLog;
use App\Models\Company;
use App\Models\FinancialYear;
use App\Models\Item;
use App\Models\Ledger;
use App\Models\LedgerEntry;
use App\Models\StockMovement;
use App\Models\Voucher;
use App\Models\VoucherSeries;
use App\Support\CurrentCompany;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * The posting engine. Every voucher is saved here and turned into ledger entries
 * and stock movements inside one transaction, so books, stock and GST always agree.
 */
class VoucherService
{
    private const PREFIX = [
        'sales' => 'INV', 'purchase' => 'PUR', 'receipt' => 'RCT', 'payment' => 'PAY',
        'contra' => 'CON', 'journal' => 'JV', 'credit_note' => 'CN', 'debit_note' => 'DN', 'sales_debit_note' => 'SDN',
        'quotation' => 'QT', 'proforma' => 'PI', 'sales_order' => 'SO', 'purchase_order' => 'PO', 'delivery_challan' => 'DC',
        'stock_journal' => 'SJ',
    ];

    /** Sales-side types (price from sale price, output GST). */
    private const SALES_SIDE = ['sales', 'credit_note', 'sales_debit_note', 'quotation', 'proforma', 'sales_order', 'delivery_challan'];

    public function __construct(private CurrentCompany $current, private GstCalculator $gst) {}

    public function create(array $data): Voucher
    {
        return DB::transaction(function () use ($data) {
            $this->assertDateOpen($data['date']);
            $number = trim((string) ($data['number'] ?? ''));
            $row = $this->series($data['type'], $data['date'], $data['series'] ?? null);
            if (! $row->manualAllowed()) {
                $number = ''; // Automatic: always the series number
            }
            if ($number !== '') {
                $this->assertNumberFree($data['type'], $number);
            }
            $voucher = new Voucher([
                'type' => $data['type'],
                'number' => $number !== '' ? $number : $this->nextNumber($data['type'], $data['date'], $data['series'] ?? null),
                'series' => $data['series'] ?? null,
                'status' => in_array($data['type'], Voucher::DOC_TYPES, true) ? 'open' : 'posted',
                'created_by' => auth()->id(),
            ]);
            $this->fillAndPost($voucher, $data);
            if ($number !== '') {
                $this->followTypedNumber($data['type'], $data['date'], $data['series'] ?? null, $number);
            }
            AuditLog::record('created', $voucher, null, $this->snapshot($voucher));
            if (! empty($data['source_id'])) {
                $this->markConverted((int) $data['source_id'], $voucher);
            }

            return $voucher->load('items', 'entries.ledger', 'party');
        });
    }

    public function update(Voucher $voucher, array $data): Voucher
    {
        if ($voucher->status === 'cancelled') {
            throw ValidationException::withMessages(['status' => 'A cancelled voucher cannot be edited.']);
        }

        return DB::transaction(function () use ($voucher, $data) {
            $this->assertDateOpen($voucher->date);
            $this->assertDateOpen($data['date']);
            $old = $this->snapshot($voucher);
            $data['type'] = $voucher->type;
            $number = trim((string) ($data['number'] ?? ''));
            if ($number !== '' && $number !== $voucher->number && $this->series($voucher->type, $voucher->date->toDateString(), $voucher->series)->manualAllowed()) {
                $this->assertNumberFree($voucher->type, $number, $voucher->id);
                $voucher->number = $number;
            }
            $this->clearPostings($voucher);
            $voucher->items()->delete();
            $this->fillAndPost($voucher, $data);
            AuditLog::record('updated', $voucher, $old, $this->snapshot($voucher));

            return $voucher->load('items', 'entries.ledger', 'party');
        });
    }

    /** Links a quotation / order / challan to the document made from it, and closes it. */
    private function markConverted(int $sourceId, Voucher $made): void
    {
        $source = Voucher::find($sourceId);
        if (! $source || ! $source->isDocument() || ! in_array($made->type, Voucher::CONVERTS_TO[$source->type] ?? [], true)) {
            return;
        }
        $source->update([
            'status' => 'converted',
            'meta' => [...($source->meta ?? []), 'converted_to' => ['id' => $made->id, 'type' => $made->type, 'number' => $made->number]],
        ]);
        $made->update(['meta' => [...($made->meta ?? []), 'source' => ['id' => $source->id, 'type' => $source->type, 'number' => $source->number]]]);
    }

    /** Removes a voucher for good (books, stock and the number). The audit log keeps a copy. */
    public function delete(Voucher $voucher): void
    {
        DB::transaction(function () use ($voucher) {
            $this->assertDateOpen($voucher->date);
            AuditLog::record('deleted', $voucher, $this->snapshot($voucher), null);
            $this->clearPostings($voucher);
            $voucher->items()->delete();
            DB::table('bank_statement_lines')->where('voucher_id', $voucher->id)->update(['status' => 'pending', 'voucher_id' => null]);
            // a quotation / order that this bill was made from becomes open again
            if ($src = is_array($voucher->meta['source'] ?? null) ? ($voucher->meta['source']['id'] ?? null) : null) {
                $s = Voucher::find($src);
                if ($s && ($s->meta['converted_to']['id'] ?? null) === $voucher->id) {
                    $m = $s->meta;
                    unset($m['converted_to']);
                    $s->update(['status' => 'open', 'meta' => $m]);
                }
            }
            $voucher->delete();
        });
    }

    /**
     * Removes many vouchers at once (undoing a data import: thousands of Tally entries). Same effect as delete() on
     * each, without a per-voucher audit row, so a big import goes in seconds. Refused when any of them is in a locked period.
     */
    public function deleteMany(array $ids): int
    {
        if (! $ids) {
            return 0;
        }
        $first = null;
        foreach (array_chunk($ids, 500) as $chunk) {
            $d = DB::table('vouchers')->whereIn('id', $chunk)->min('date');
            $first = $first === null || ($d !== null && $d < $first) ? ($d ?? $first) : $first;
        }
        if ($first !== null) {
            $lock = FinancialYear::whereNotNull('locked_until')->where('locked_until', '>=', Carbon::parse($first)->toDateString())->max('locked_until');
            if ($lock) {
                throw ValidationException::withMessages(['date' => 'Some of these entries are in a locked period (up to '.Carbon::parse($lock)->format('d-m-Y').'). Unlock it in settings first.']);
            }
        }

        return DB::transaction(function () use ($ids) {
            $n = 0;
            foreach (array_chunk($ids, 500) as $chunk) {
                DB::table('bank_statement_lines')->whereIn('voucher_id', $chunk)->update(['status' => 'pending', 'voucher_id' => null]);
                foreach (['voucher_items', 'ledger_entries', 'stock_movements', 'report_removed_lines'] as $t) {
                    DB::table($t)->whereIn('voucher_id', $chunk)->delete();
                }
                $n += DB::table('vouchers')->whereIn('id', $chunk)->delete();
            }

            return $n;
        });
    }

    public function cancel(Voucher $voucher, ?string $reason = null): Voucher
    {
        return DB::transaction(function () use ($voucher, $reason) {
            $this->assertDateOpen($voucher->date);
            $this->clearPostings($voucher);
            $voucher->update([
                'status' => 'cancelled',
                'meta' => [...($voucher->meta ?? []), 'cancel_reason' => $reason, 'cancelled_at' => now()->toIso8601String()],
            ]);
            AuditLog::record('cancelled', $voucher, null, ['reason' => $reason]);

            return $voucher;
        });
    }

    /**
     * Saves a voucher whose ledger entries are already known (used by imports such as Tally).
     * The entries must balance; GST is not recalculated, so imported books stay exactly as they were.
     */
    public function createRaw(array $header, array $lines, array $entries): Voucher
    {
        return DB::transaction(function () use ($header, $lines, $entries) {
            $voucher = Voucher::create([
                ...$header,
                'number' => $header['number'] ?: $this->nextNumber($header['type'], $header['date']),
                'status' => 'posted',
                'created_by' => auth()->id(),
            ]);
            foreach ($lines as $i => $line) {
                $voucher->items()->create([...array_diff_key($line, ['track_stock' => 1]), 'sort' => $i]);
            }
            $this->postEntries($voucher, $entries, $header['narration'] ?? null);
            $this->postStock($voucher, $lines);

            return $voucher;
        });
    }

    /**
     * Keeps a voucher that is cancelled at its source (e.g. Tally) as a cancelled record: number, date and party only,
     * no ledger or stock postings, so registers and GSTR-1 document counts match the source.
     */
    public function createCancelledRecord(array $header): Voucher
    {
        return DB::transaction(function () use ($header) {
            $voucher = Voucher::create([...$header, 'status' => 'cancelled', 'taxable_amount' => 0, 'subtotal' => 0, 'total' => 0, 'created_by' => auth()->id()]);
            AuditLog::record('created', $voucher, null, $this->snapshot($voucher));

            return $voucher;
        });
    }

    /** Builds the ledger lines without saving, so the UI can preview totals and postings. */
    public function preview(array $data): array
    {
        $company = $this->current->require();
        if (Voucher::hasLines($data['type'])) {
            [$header, $lines] = $this->computeInvoice($company, $data);

            return ['header' => $header, 'lines' => $lines, 'entries' => in_array($data['type'], Voucher::DOC_TYPES, true) ? [] : $this->invoiceEntries($data['type'], $header, $lines)];
        }

        return ['entries' => $this->plainEntries($data)];
    }

    private function fillAndPost(Voucher $voucher, array $data): void
    {
        $company = $this->current->require();

        if (($voucher->type ?? $data['type']) === 'stock_journal') {
            $this->postStockJournal($voucher, $data);

            return;
        }

        if (Voucher::hasLines($voucher->type ?? $data['type'])) {
            [$header, $lines] = $this->computeInvoice($company, $data);
            $voucher->fill([...$header, 'date' => $data['date']])->save();

            foreach ($lines as $i => $line) {
                $voucher->items()->create([
                    'line_kind' => $line['line_kind'] ?? 'item',
                    'item_id' => $line['item_id'] ?? null,
                    'ledger_id' => $line['ledger_id'],
                    'description' => $line['description'],
                    'hsn_sac' => $line['hsn_sac'] ?? null,
                    'qty' => $line['qty'],
                    'unit' => $line['unit'] ?? null,
                    'unit_factor' => $line['unit_factor'] ?? 1,
                    'rate' => $line['rate'],
                    'price_includes_tax' => ! empty($line['price_includes_tax']),
                    'discount_percent' => $line['discount_percent'],
                    'discount_amount' => $line['discount_amount'],
                    'taxable_value' => $line['taxable_value'],
                    'tax_category' => $line['tax_category'],
                    'gst_rate' => $line['gst_rate'],
                    'cgst' => $line['cgst'],
                    'sgst' => $line['sgst'],
                    'igst' => $line['igst'],
                    'cess' => $line['cess'],
                    'total' => $line['total'],
                    'sort' => $i,
                    'rcm' => ! empty($line['rcm']),
                    'note' => $line['note'] ?? null,
                    'batch_no' => $line['batch_no'] ?? null, 'lot_no' => $line['lot_no'] ?? null,
                    'mfg_date' => $line['mfg_date'] ?? null, 'exp_date' => $line['exp_date'] ?? null,
                    'custom_values' => $line['custom_values'] ?? null,
                ]);
            }
            if ($voucher->isDocument()) {
                return; // quotations, orders and challans never post to the books or stock
            }
            $entries = $this->invoiceEntries($voucher->type, $header, $lines);
            $this->postStock($voucher, $lines);
        } else {
            $entries = $this->plainEntries($data);
            $total = array_sum(array_column($entries, 'debit'));
            $partyId = Ledger::whereIn('id', array_column($entries, 'ledger_id'))->where('type', 'party')->value('id');
            $voucher->fill([
                'date' => $data['date'],
                'party_ledger_id' => $data['party_ledger_id'] ?? $partyId,
                'reference_no' => $data['reference_no'] ?? null,
                'narration' => $data['narration'] ?? null,
                'total' => round($total, 2),
                'taxable_amount' => 0,
                ...(array_key_exists('meta', $data) ? ['meta' => $data['meta']] : []),
            ])->save();
        }

        $this->postEntries($voucher, $entries, $data['narration'] ?? null);
    }

    /** Keep only the values for the item's own fields (e.g. Chassis no.), trimmed; null when none are filled. */
    private function customValues(?Item $item, mixed $given): ?array
    {
        if (! $item || ! is_array($given)) {
            return null;
        }
        $out = [];
        foreach ($item->custom_fields ?? [] as $name) {
            $v = trim((string) ($given[$name] ?? ''));
            if ($v !== '') {
                $out[$name] = $v;
            }
        }

        return $out ?: null;
    }

    /** @return array{0: array, 1: array} header fields and computed lines */
    private function computeInvoice(Company $company, array $data): array
    {
        $type = $data['type'];
        $party = Ledger::findOrFail($data['party_ledger_id']);
        $placeOfSupply = $data['place_of_supply'] ?? $party->state_code ?? $company->state_code;
        $interState = $placeOfSupply !== $company->state_code;
        $isSalesSide = in_array($type, self::SALES_SIDE, true);
        $defaultLedger = Ledger::where('system_code', $isSalesSide ? 'sales' : 'purchase')->value('id');

        // RCM: set per line (purchase side); a ledger marked "RCM applies" turns it on by default, the bill-level switch for all lines
        // sales under reverse charge (e.g. a transporter / GTA): the customer pays the GST, the bill shows it for information only
        $salesRcm = in_array($type, Voucher::SALES_INVOICE_TYPES, true) && ! empty($data['reverse_charge']);
        $rcmLedgers = $isSalesSide ? [] : Ledger::whereIn('id', array_filter(array_column($data['items'], 'ledger_id')))->where('rcm', true)->pluck('id')->all();
        $lines = [];
        foreach ($data['items'] as $n => $row) {
            $item = isset($row['item_id']) ? Item::find($row['item_id']) : null;
            $ledgerId = $row['ledger_id'] ?? $defaultLedger;
            $fields = $item?->batch_fields ?? [];
            $batch = [
                'batch_no' => in_array('batch', $fields, true) ? (trim((string) ($row['batch_no'] ?? '')) ?: null) : null,
                'lot_no' => in_array('lot', $fields, true) ? (trim((string) ($row['lot_no'] ?? '')) ?: null) : null,
                'mfg_date' => in_array('mfg', $fields, true) ? ($row['mfg_date'] ?? null) ?: null : null,
                'exp_date' => in_array('expiry', $fields, true) ? ($row['exp_date'] ?? null) ?: null : null,
            ];
            if ($batch['mfg_date'] && $batch['exp_date'] && $batch['mfg_date'] > $batch['exp_date']) {
                throw ValidationException::withMessages(["items.{$n}.exp_date" => 'Expiry date cannot be before the manufacturing date ('.($item?->name ?? 'item').').']);
            }
            $lines[] = [
                ...$batch,
                'custom_values' => $this->customValues($item, $row['custom_values'] ?? null),
                'note' => trim((string) ($row['note'] ?? '')) ?: null,
                // typed taxable value (rate worked out from it): kept to the paisa if it matches qty x rate
                'taxable_override' => isset($row['taxable_value']) && is_numeric($row['taxable_value']) ? (float) $row['taxable_value'] : null,
                'rcm' => $isSalesSide ? $salesRcm : (! empty($data['reverse_charge']) || (array_key_exists('rcm', $row) && $row['rcm'] !== null ? (bool) $row['rcm'] : in_array($ledgerId, $rcmLedgers))),
                'item_id' => $item?->id,
                'ledger_id' => $ledgerId,
                'description' => $row['description'] ?? $item?->name ?? 'Item',
                'hsn_sac' => $row['hsn_sac'] ?? $item?->hsn_sac,
                'unit' => $row['unit'] ?? $item?->unit?->name,
                // billed in the item's second unit (e.g. BOX of 12 PCS): stock moves in base units
                'unit_factor' => $item && $item->alt_unit && $item->alt_factor > 0 && isset($row['unit']) && strcasecmp($row['unit'], $item->alt_unit) === 0 ? (float) $item->alt_factor : 1,
                'qty' => $row['qty'] ?? 1,
                'rate' => $row['rate'] ?? ($isSalesSide ? $item?->sale_price : $item?->purchase_price) ?? 0,
                'discount_percent' => $row['discount_percent'] ?? 0,
                'gst_rate' => $row['gst_rate'] ?? $item?->gst_rate ?? 0,
                'cess_rate' => $row['cess_rate'] ?? $item?->cess_rate ?? 0,
                'tax_category' => $row['tax_category'] ?? $item?->tax_category ?? 'taxable',
                'price_includes_tax' => $row['price_includes_tax'] ?? $item?->price_includes_tax ?? false,
                'track_stock' => $item && $item->type === 'goods' && $item->track_stock,
            ];
        }

        // freight, packing, other charges or a bill discount (negative). With a GST rate they are taxed
        // like an item line; without one they are added to (or taken off) the total after GST.
        foreach ($data['charges'] ?? [] as $c) {
            $amount = round((float) ($c['amount'] ?? 0), 2);
            if ($amount == 0.0) {
                continue;
            }
            $hasGst = isset($c['gst_rate']) && $c['gst_rate'] !== '' && $c['gst_rate'] !== null;
            $lines[] = [
                'line_kind' => 'charge', 'item_id' => null, 'ledger_id' => ! $isSalesSide && ! empty($c['ledger_id']) ? (int) $c['ledger_id'] : $defaultLedger,
                'description' => trim((string) ($c['name'] ?? '')) ?: ($amount < 0 ? 'Discount' : 'Other charges'),
                'hsn_sac' => $c['hsn_sac'] ?? null, 'unit' => null, 'qty' => 1, 'rate' => $amount, 'discount_percent' => 0,
                'gst_rate' => $hasGst ? (float) $c['gst_rate'] : 0, 'cess_rate' => 0,
                'tax_category' => $hasGst ? 'taxable' : 'non_gst', 'price_includes_tax' => false, 'track_stock' => false,
                'rcm' => $isSalesSide ? $salesRcm : ! empty($data['reverse_charge']), 'note' => null,
            ];
        }

        // a composition or unregistered business cannot charge GST: its sales are a "bill of supply";
        // and a composition or unregistered supplier does not charge GST either
        $noGst = $isSalesSide
            ? in_array($company->gst_type, ['composition', 'unregistered'], true)
            : in_array($party->gst_type, ['composition', 'unregistered', 'consumer'], true);
        if ($noGst) {
            foreach ($lines as &$l) {
                if (! empty($l['rcm'])) {
                    continue; // under reverse charge we pay the GST ourselves, even to an unregistered supplier
                }
                $l['gst_rate'] = 0;
                $l['cess_rate'] = 0;
                if ($l['tax_category'] === 'taxable') {
                    $l['tax_category'] = $isSalesSide && $company->gst_type === 'composition' ? 'exempt' : 'non_gst';
                }
            }
            unset($l);
        }

        // export / foreign party: rates are typed in the party's currency, books stay in rupees
        $fx = (float) ($data['meta']['currency']['rate'] ?? 0);
        $fxCode = strtoupper((string) ($data['meta']['currency']['code'] ?? ''));
        if ($fx > 0 && $fxCode && $fxCode !== 'INR') {
            foreach ($lines as &$l) {
                $l['fc_rate'] = (float) $l['rate'];
                $l['rate'] = round((float) $l['rate'] * $fx, 2);
            }
            unset($l);
            $data['round_off'] = false;
        } else {
            unset($data['meta']['currency']);
        }
        // export under LUT / bond (without paying IGST): zero-rated, rate kept for GSTR-1
        if ($isSalesSide && ($data['meta']['export']['type'] ?? null) === 'WOPAY') {
            foreach ($lines as &$l) {
                if ($l['tax_category'] === 'taxable') {
                    $l['tax_category'] = 'zero_rated';
                }
            }
            unset($l);
        }

        $calc = $this->gst->calculate($lines, $interState, $data['round_off'] ?? true);
        if ($salesRcm) {
            // the customer pays the GST to the government: the bill total (and what the customer owes us) leaves it out
            foreach ($calc['lines'] as &$l) {
                $l['total'] = $l['taxable_value'];
            }
            unset($l);
            $exact = round(array_sum(array_column($calc['lines'], 'total')), 2);
            $total = ($data['round_off'] ?? true) ? round($exact) : $exact;
            $calc['totals']['round_off'] = round($total - $exact, 2);
            $calc['totals']['total'] = round($total, 2);
        }
        // taxable amount on the bill counts only the GST lines; charges without GST are outside it
        $calc['totals']['taxable_amount'] = round(array_sum(array_map(fn ($l) => (($l['line_kind'] ?? 'item') === 'charge' && $l['tax_category'] === 'non_gst') ? 0 : $l['taxable_value'], $calc['lines'])), 2);

        $header = [
            ...$calc['totals'],
            'party_ledger_id' => $party->id,
            'party_name' => $data['party_name'] ?? $party->name,
            'party_gstin' => $data['party_gstin'] ?? $party->gstin,
            'place_of_supply' => $placeOfSupply,
            'is_inter_state' => $interState,
            'reverse_charge' => $isSalesSide ? $salesRcm : collect($calc['lines'])->contains(fn ($l) => ! empty($l['rcm']) && $l['taxable_value'] > 0),
            'reference_no' => $data['reference_no'] ?? null,
            'reference_date' => $data['reference_date'] ?? null,
            'due_date' => $data['due_date'] ?? ($party->credit_days ? Carbon::parse($data['date'])->addDays($party->credit_days)->toDateString() : null),
            'narration' => $data['narration'] ?? null,
            'meta' => $data['meta'] ?? null,
        ];
        if (isset($header['meta']['currency'])) {
            $header['meta']['currency'] = ['code' => $fxCode, 'rate' => $fx,
                'fc_rates' => array_values(array_map(fn ($l) => $l['fc_rate'] ?? null, $lines)),
                'fc_total' => round($header['total'] / $fx, 2)];
        }
        $tds = round((float) ($data['tds_amount'] ?? 0), 2);
        if ($tds > 0) {
            if ($tds >= $calc['totals']['total']) {
                throw ValidationException::withMessages(['tds_amount' => 'TDS must be less than the bill total.']);
            }
            $header['meta'] = [...($header['meta'] ?? []), 'tds' => ['amount' => $tds, 'section' => $data['tds_section'] ?? null]];
        } elseif (isset($header['meta']['tds'])) {
            unset($header['meta']['tds']);
        }

        return [$header, $calc['lines']];
    }

    /**
     * Double-entry lines for invoice vouchers.
     * Sales: Dr party / Cr sales + output tax. Purchase: Dr purchase + input tax / Cr party.
     * Credit and debit notes are the mirror image of sales and purchase.
     */
    private function invoiceEntries(string $type, array $header, array $lines): array
    {
        $salesSide = in_array($type, Voucher::SALES_INVOICE_TYPES, true);
        $flip = in_array($type, ['credit_note', 'debit_note'], true);
        // sales under reverse charge: the GST on those lines is the customer's to pay, so it is not posted
        $skipTax = [];
        foreach (['cgst', 'sgst', 'igst', 'cess'] as $head) {
            $skipTax[$head] = $salesSide ? round(array_sum(array_map(fn ($l) => ! empty($l['rcm']) ? (float) $l[$head] : 0, $lines)), 2) : 0;
        }
        $side = $salesSide ? 'output' : 'input';
        // reverse charge, line by line: we owe that tax to government, not to the supplier
        $rcmTax = [];
        foreach (['cgst', 'sgst', 'igst', 'cess'] as $head) {
            $rcmTax[$head] = $salesSide ? 0 : round(array_sum(array_map(fn ($l) => ! empty($l['rcm']) ? (float) $l[$head] : 0, $lines)), 2);
        }

        // "income" side is credited for sales, debited for purchase
        $incomeSide = $salesSide ? 'credit' : 'debit';
        $partySide = $salesSide ? 'debit' : 'credit';

        $entries = [];
        $byLedger = [];
        foreach ($lines as $line) {
            $byLedger[$line['ledger_id']] = ($byLedger[$line['ledger_id']] ?? 0) + $line['taxable_value'];
        }
        foreach ($byLedger as $ledgerId => $amount) {
            $entries[] = [$ledgerId, $incomeSide, $amount];
        }

        $taxTotal = 0;
        $noCredit = ! $salesSide && in_array($this->current->require()->gst_type, ['composition', 'unregistered'], true);
        foreach (['cgst', 'sgst', 'igst', 'cess'] as $head) {
            $normal = round($header[$head] - $rcmTax[$head] - $skipTax[$head], 2);
            if ($normal > 0 && $noCredit) {
                // no input tax credit: the tax is added to the purchase cost
                $entries[] = [$lines[0]['ledger_id'], $incomeSide, $normal];
            } elseif ($normal > 0) {
                $entries[] = [$this->systemLedger("{$side}_{$head}"), $incomeSide, $normal];
            }
            if ($rcmTax[$head] > 0) {
                // reverse charge: tax paid by us; credit allowed unless we cannot take credit
                $entries[] = $noCredit ? [$lines[0]['ledger_id'], $incomeSide, $rcmTax[$head]] : [$this->systemLedger("{$side}_{$head}"), $incomeSide, $rcmTax[$head]];
                $entries[] = [$this->systemLedger("output_{$head}"), 'credit', $rcmTax[$head]];
                $taxTotal += $rcmTax[$head];
            }
        }

        if ($header['round_off'] != 0) {
            $roundSide = ($header['round_off'] > 0) === $salesSide ? 'credit' : 'debit';
            $entries[] = [$this->systemLedger('round_off'), $roundSide, abs($header['round_off'])];
        }

        $partyAmount = $header['total'] - $taxTotal;
        // TDS on a bill: on purchase we deduct it from what we owe; on sales the customer deducts it
        $tds = round((float) ($header['meta']['tds']['amount'] ?? 0), 2);
        if ($tds > 0 && in_array($type, ['sales', 'purchase'], true)) {
            $entries[] = [$this->tdsLedger($salesSide ? 'receivable' : 'payable'), $partySide, $tds];
            $partyAmount -= $tds;
        }
        $entries[] = [$header['party_ledger_id'], $partySide, $partyAmount];

        return array_map(function ($e) use ($flip) {
            [$ledger, $side, $amount] = $e;
            if ($flip) {
                $side = $side === 'debit' ? 'credit' : 'debit';
            }

            return [
                'ledger_id' => $ledger,
                'debit' => $side === 'debit' ? round($amount, 2) : 0.0,
                'credit' => $side === 'credit' ? round($amount, 2) : 0.0,
            ];
        }, $entries);
    }

    /**
     * Receipt, payment, contra and journal. Either explicit entries, or the simple form
     * "amount moves from_ledger -> to_ledger" (Dr to, Cr from).
     */
    private function plainEntries(array $data): array
    {
        if (! empty($data['entries'])) {
            return array_map(fn ($e) => [
                'ledger_id' => (int) $e['ledger_id'],
                'debit' => round((float) ($e['debit'] ?? 0), 2),
                'credit' => round((float) ($e['credit'] ?? 0), 2),
                'narration' => $e['narration'] ?? null,
            ], $data['entries']);
        }

        if (empty($data['from_ledger_id']) || empty($data['to_ledger_id']) || empty($data['amount'])) {
            throw ValidationException::withMessages(['entries' => 'Enter the accounts and the amount.']);
        }
        $amount = round((float) $data['amount'], 2);
        $tds = round((float) ($data['tds_amount'] ?? 0), 2);
        if ($tds > 0 && in_array($data['type'], ['payment', 'receipt'], true)) {
            if ($tds >= $amount) {
                throw ValidationException::withMessages(['tds_amount' => 'TDS must be less than the amount.']);
            }

            // payment: we keep the TDS and owe it to the government; receipt: the customer kept it, we claim it later
            return $data['type'] === 'payment' ? [
                ['ledger_id' => (int) $data['to_ledger_id'], 'debit' => $amount, 'credit' => 0.0],
                ['ledger_id' => (int) $data['from_ledger_id'], 'debit' => 0.0, 'credit' => round($amount - $tds, 2)],
                ['ledger_id' => $this->tdsLedger('payable'), 'debit' => 0.0, 'credit' => $tds],
            ] : [
                ['ledger_id' => (int) $data['to_ledger_id'], 'debit' => round($amount - $tds, 2), 'credit' => 0.0],
                ['ledger_id' => $this->tdsLedger('receivable'), 'debit' => $tds, 'credit' => 0.0],
                ['ledger_id' => (int) $data['from_ledger_id'], 'debit' => 0.0, 'credit' => $amount],
            ];
        }

        return [
            ['ledger_id' => (int) $data['to_ledger_id'], 'debit' => $amount, 'credit' => 0.0],
            ['ledger_id' => (int) $data['from_ledger_id'], 'debit' => 0.0, 'credit' => $amount],
        ];
    }

    private function postEntries(Voucher $voucher, array $entries, ?string $narration): void
    {
        $debit = round(array_sum(array_column($entries, 'debit')), 2);
        $credit = round(array_sum(array_column($entries, 'credit')), 2);
        if (count($entries) < 2 || abs($debit - $credit) > 0.001 || $debit <= 0) {
            throw ValidationException::withMessages([
                'entries' => "Debit ({$debit}) and credit ({$credit}) must be equal and more than zero.",
            ]);
        }

        $ledgerIds = array_unique(array_column($entries, 'ledger_id'));
        if (Ledger::whereIn('id', $ledgerIds)->count() !== count($ledgerIds)) {
            throw ValidationException::withMessages(['entries' => 'One of the accounts does not exist in this company.']);
        }

        foreach ($entries as $e) {
            if ($e['debit'] == 0 && $e['credit'] == 0) {
                continue;
            }
            LedgerEntry::create([
                'voucher_id' => $voucher->id,
                'ledger_id' => $e['ledger_id'],
                'date' => $voucher->date,
                'debit' => $e['debit'],
                'credit' => $e['credit'],
                'narration' => $e['narration'] ?? $narration,
            ]);
        }
    }

    private function postStock(Voucher $voucher, array $lines): void
    {
        if ($voucher->type === 'sales_debit_note' && ($voucher->meta['source'] ?? null) !== 'tally') {
            return; // an extra amount billed to a customer (rate difference): no goods move (a Tally import keeps its own stock lines)
        }
        $inward = in_array($voucher->type, ['purchase', 'credit_note'], true);
        foreach ($lines as $line) {
            if (empty($line['track_stock'])) {
                continue;
            }
            $qty = round((float) $line['qty'] * (float) ($line['unit_factor'] ?? 1), 3);
            StockMovement::create([
                'voucher_id' => $voucher->id,
                'item_id' => $line['item_id'],
                'date' => $voucher->date,
                'qty_in' => $inward ? $qty : 0,
                'qty_out' => $inward ? 0 : $qty,
                'rate' => $qty > 0 ? round($line['taxable_value'] / $qty, 2) : 0,
                'value' => $line['taxable_value'],
                'batch_no' => $line['batch_no'] ?? null, 'lot_no' => $line['lot_no'] ?? null,
                'mfg_date' => $line['mfg_date'] ?? null, 'exp_date' => $line['exp_date'] ?? null,
            ]);
        }
    }

    /**
     * Stock journal: items consumed (out) and items produced or received (in), e.g. raw material into
     * finished goods, or repacking. Consumed lines are valued at average cost unless a rate is given;
     * produced lines without a rate share the consumed value by quantity. No ledger entries.
     */
    private function postStockJournal(Voucher $voucher, array $data): void
    {
        $lines = collect($data['stock_lines'] ?? []);
        $out = $lines->where('direction', 'out');
        $in = $lines->where('direction', 'in');
        if ($out->isEmpty() && $in->isEmpty()) {
            throw ValidationException::withMessages(['stock_lines' => 'Add at least one item.']);
        }
        $items = Item::with('unit:id,name')->whereIn('id', $lines->pluck('item_id'))->get()->keyBy('id');
        if ($items->count() !== $lines->pluck('item_id')->unique()->count()) {
            throw ValidationException::withMessages(['stock_lines' => 'One of the items does not exist in this company.']);
        }
        $avg = app(ReportService::class)->stockSummary(Carbon::parse($data['date'])->toDateString())->keyBy('item_id');

        $rows = [];
        foreach ($out as $l) {
            $rate = isset($l['rate']) && $l['rate'] !== '' && $l['rate'] !== null ? (float) $l['rate'] : (float) ($avg[$l['item_id']]['rate'] ?? $items[$l['item_id']]->purchase_price ?? 0);
            $rows[] = [...$l, 'rate' => round($rate, 2), 'value' => round($rate * (float) $l['qty'], 2)];
        }
        $outValue = round(array_sum(array_column($rows, 'value')), 2);
        $fixedIn = $in->filter(fn ($l) => isset($l['rate']) && $l['rate'] !== '' && $l['rate'] !== null);
        $share = max($outValue - $fixedIn->sum(fn ($l) => (float) $l['rate'] * (float) $l['qty']), 0);
        $freeQty = $in->reject(fn ($l) => isset($l['rate']) && $l['rate'] !== '' && $l['rate'] !== null)->sum(fn ($l) => (float) $l['qty']);
        foreach ($in as $l) {
            $given = isset($l['rate']) && $l['rate'] !== '' && $l['rate'] !== null;
            $rate = $given ? (float) $l['rate'] : ($freeQty > 0 ? $share / $freeQty : 0);
            $rows[] = [...$l, 'rate' => round($rate, 2), 'value' => round($rate * (float) $l['qty'], 2)];
        }

        $voucher->fill([
            'date' => $data['date'], 'reference_no' => $data['reference_no'] ?? null, 'narration' => $data['narration'] ?? null,
            'party_ledger_id' => null, 'taxable_amount' => $outValue, 'total' => $outValue,
            'meta' => $data['meta'] ?? $voucher->meta,
        ])->save();

        foreach ($rows as $i => $r) {
            $item = $items[$r['item_id']];
            $f = $item->batch_fields ?? [];
            $b = [
                'batch_no' => in_array('batch', $f, true) ? (trim((string) ($r['batch_no'] ?? '')) ?: null) : null,
                'lot_no' => in_array('lot', $f, true) ? (trim((string) ($r['lot_no'] ?? '')) ?: null) : null,
                'mfg_date' => in_array('mfg', $f, true) ? (($r['mfg_date'] ?? null) ?: null) : null,
                'exp_date' => in_array('expiry', $f, true) ? (($r['exp_date'] ?? null) ?: null) : null,
            ];
            if ($b['mfg_date'] && $b['exp_date'] && $b['mfg_date'] > $b['exp_date']) {
                throw ValidationException::withMessages(['stock_lines' => "Expiry date cannot be before the manufacturing date ({$item->name})."]);
            }
            $voucher->items()->create([
                'line_kind' => $r['direction'], 'item_id' => $item->id, 'description' => $item->name, 'hsn_sac' => $item->hsn_sac,
                'qty' => $r['qty'], 'unit' => $item->unit?->name, 'unit_factor' => 1, 'rate' => $r['rate'],
                'discount_percent' => 0, 'discount_amount' => 0, 'taxable_value' => $r['value'], 'tax_category' => 'non_gst',
                'gst_rate' => 0, 'cgst' => 0, 'sgst' => 0, 'igst' => 0, 'cess' => 0, 'total' => $r['value'], 'sort' => $i, ...$b,
            ]);
            if ($item->type === 'goods' && $item->track_stock) {
                StockMovement::create([
                    'voucher_id' => $voucher->id, 'item_id' => $item->id, 'date' => $voucher->date,
                    'qty_in' => $r['direction'] === 'in' ? $r['qty'] : 0, 'qty_out' => $r['direction'] === 'out' ? $r['qty'] : 0,
                    'rate' => $r['rate'], 'value' => $r['value'], ...$b,
                ]);
            }
        }
    }

    private function clearPostings(Voucher $voucher): void
    {
        LedgerEntry::where('voucher_id', $voucher->id)->delete();
        StockMovement::where('voucher_id', $voucher->id)->delete();
    }

    /** "TDS Payable" (we deducted, owe to government) or "TDS Receivable" (deducted by our customer); made on first use. */
    public function tdsLedger(string $side): int
    {
        $code = 'tds_'.$side;
        if ($id = Ledger::where('system_code', $code)->value('id')) {
            return $id;
        }
        $name = $side === 'payable' ? 'TDS Payable' : 'TDS Receivable';
        if ($same = Ledger::where('name', $name)->first()) {
            $same->update(['system_code' => $code]);

            return $same->id;
        }
        $group = AccountGroup::where('system_code', $side === 'payable' ? 'duties_taxes' : 'loans_advances')->firstOrFail();

        return Ledger::create(['name' => $name, 'group_id' => $group->id, 'type' => 'general', 'system_code' => $code, 'opening_balance' => 0])->id;
    }

    private function systemLedger(string $code): int
    {
        return Ledger::where('system_code', $code)->value('id')
            ?? throw ValidationException::withMessages(['ledger' => "System ledger {$code} is missing."]);
    }

    public function nextNumber(string $type, string $date, ?string $series = null): string
    {
        $row = $this->series($type, $date, $series, true);
        do {
            $number = $this->format($row, $row->next_number);
            $row->next_number++;
            $row->save();
        } while (Voucher::where('type', $type)->where('number', $number)->exists());

        return $number;
    }

    /**
     * Automatic (manual override): after a typed bill no. such as 547 (or INV/547), the next bill gets 548 (INV/548).
     * A number in the series' own style moves the counter forward; a number in another style becomes the new style.
     */
    public function followTypedNumber(string $type, string $date, ?string $series, string $number): void
    {
        if (! preg_match('/^(.*?)(\d+)$/', $number, $m) || strlen($m[2]) > 9) {
            return; // no number at the end, nothing to follow
        }
        $n = (int) $m[2];
        $row = $this->series($type, $date, $series, true);
        if ($m[1] === preg_replace('/\d+$/', '', $this->format($row, 1))) {
            // same style (prefix and year); only the zeros may differ, e.g. 547 typed where 0547 was set
            if (strlen($m[2]) < $row->pad || $this->format($row, $n) === $number) {
                $row->next_number = max($row->next_number, $n + 1);
            } else {
                $row->fill(['pad' => min(8, strlen($m[2])), 'next_number' => max($row->next_number, $n + 1)]);
            }
            $row->save();

            return;
        }
        $row->fill(['prefix' => mb_substr($m[1], 0, 16), 'include_fy' => false, 'pad' => min(8, max(1, strlen($m[2]))), 'next_number' => $n + 1])->save();
    }

    /** The number the next voucher of this type will get, without reserving it. */
    public function peekNumber(string $type, string $date, ?string $series = null): string
    {
        $row = $this->series($type, $date, $series, false);
        $n = $row->next_number;
        while (Voucher::where('type', $type)->where('number', $this->format($row, $n))->exists()) {
            $n++;
        }

        return $this->format($row, $n);
    }

    /** The numbering series for a type and financial year; a new year starts at 1 with last year's settings. */
    public function series(string $type, string $date, ?string $name = null, bool $lock = false): VoucherSeries
    {
        $fyStart = Company::fyStartFor($date)->toDateString();
        $name = $name ?: 'Main';
        $q = VoucherSeries::where('voucher_type', $type)->where('fy_start', $fyStart)->where('name', $name);
        $row = $lock ? $q->lockForUpdate()->first() : $q->first();
        if ($row) {
            return $row;
        }
        $last = VoucherSeries::where('voucher_type', $type)->where('name', $name)->orderByDesc('fy_start')->first();
        if (! $last && $name !== 'Main') {
            throw ValidationException::withMessages(['series' => "Bill series \"{$name}\" was not found."]);
        }
        $row = new VoucherSeries(['voucher_type' => $type, 'name' => $name, 'prefix' => $last->prefix ?? self::PREFIX[$type],
            'include_fy' => $last->include_fy ?? true, 'fy_start' => $fyStart, 'next_number' => 1, 'pad' => $last->pad ?? 4,
            'numbering' => $last->numbering ?? 'auto_manual']);

        return $lock ? tap($row)->save() : $row;
    }

    public function format(VoucherSeries $s, int $n): string
    {
        $fy = Carbon::parse($s->fy_start);
        $num = str_pad((string) $n, $s->pad, '0', STR_PAD_LEFT);
        if (! $s->include_fy) {
            return $s->prefix.$num;
        }

        return ltrim(sprintf('%s/%s-%s/%s', $s->prefix, $fy->format('y'), $fy->copy()->addYear()->format('y'), $num), '/');
    }

    private function assertNumberFree(string $type, string $number, ?int $except = null): void
    {
        $taken = Voucher::where('type', $type)->where('number', $number)->when($except, fn ($q) => $q->where('id', '!=', $except))->exists();
        if ($taken) {
            throw ValidationException::withMessages(['number' => "Bill number {$number} is already used. Please use another number."]);
        }
    }

    private function assertDateOpen(Carbon|string $date): void
    {
        $date = Carbon::parse($date);
        $company = $this->current->require();
        if ($date->lt($company->books_begin)) {
            throw ValidationException::withMessages(['date' => 'Date is before the books begin date ('.$company->books_begin->format('d-m-Y').').']);
        }
        $locked = FinancialYear::whereNotNull('locked_until')->where('locked_until', '>=', $date->toDateString())->exists();
        if ($locked) {
            throw ValidationException::withMessages(['date' => 'This period is locked. Unlock it in settings to make changes.']);
        }
    }

    private function snapshot(Voucher $voucher): array
    {
        return [...$voucher->only(['number', 'date', 'party_ledger_id', 'taxable_amount', 'cgst', 'sgst', 'igst', 'total', 'status', 'reverse_charge']),
            'rcm_lines' => $voucher->items()->where('rcm', true)->get(['description', 'taxable_value', 'cgst', 'sgst', 'igst'])->toArray()];
    }
}
