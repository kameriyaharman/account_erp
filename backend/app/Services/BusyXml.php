<?php

namespace App\Services;

use SimpleXMLElement;

/**
 * BUSY accounting software data export (.DAT / .XML with a <BusyData> root) read as Tally XML.
 *
 * BUSY's "Export Data in XML" writes one file for masters (groups, accounts, items, units) and one for vouchers
 * (sales, purchases, receipts...). Each record is turned into the TALLYMESSAGE that Tally would write for it, so the
 * whole Tally import (big files in slices, no duplicates on a second upload, GST, stock, auto-made accounts) is reused.
 *
 * BUSY signs: account opening and voucher amounts negative = debit (same as Tally); AmountType 1 = debit, 2 = credit
 * (receipts and payments write every amount positive, so the side comes from AmountType). Item opening stock is
 * positive when in stock.
 */
class BusyXml
{
    /** BUSY's built-in group names that we name differently (lower case). Null: BUSY-only container, not made here. */
    private const GROUPS = [
        'cash-in-hand' => 'Cash-in-Hand',
        'stock-in-hand' => 'Stock-in-Hand',
        'securities & deposits (asset)' => 'Deposits (Asset)',
        'provisions/expenses payable' => 'Provisions',
        'bank o/d account' => 'Bank OD Accounts',
        'sale' => 'Sales Accounts',
        'purchase' => 'Purchase Accounts',
        'expenses (direct/mfg.)' => 'Direct Expenses',
        'expenses (indirect/admn.)' => 'Indirect Expenses',
        'income (direct/opr.)' => 'Direct Incomes',
        'income (indirect)' => 'Indirect Incomes',
        'suspense account' => 'Suspense A/c',
        // BUSY keeps past profit in a "Profit & Loss" account under its own primary group: that is reserves for us
        'profit & loss' => 'Reserves & Surplus',
        'revenue accounts' => null,
    ];

    /** BUSY built-in groups whose name is the same here: never made again. */
    private const SAME = ['capital account', 'reserves & surplus', 'current assets', 'bank accounts', 'loans & advances (asset)', 'sundry debtors',
        'current liabilities', 'sundry creditors', 'duties & taxes', 'fixed assets', 'investments', 'loans (liability)', 'secured loans', 'unsecured loans'];

    /** BUSY voucher record -> Tally voucher type. */
    private const VOUCHERS = [
        'sale' => 'Sales', 'purchase' => 'Purchase', 'salereturn' => 'Credit Note', 'purchasereturn' => 'Debit Note', 'purcreturn' => 'Debit Note',
        'receipt' => 'Receipt', 'payment' => 'Payment', 'contra' => 'Contra', 'journal' => 'Journal',
        'drnote' => 'Debit Note', 'debitnote' => 'Debit Note', 'crnote' => 'Credit Note', 'creditnote' => 'Credit Note',
    ];

    /** Start of a record: a master (Name first) or a voucher (series first). */
    private const START = '/<(AccountGroup|Account|Item|Unit)><Name>|<([A-Za-z]+)><VchSeriesName>/';

    public static function is(string $text): bool
    {
        return str_contains(substr($text, 0, 4096), '<BusyData');
    }

    /**
     * Takes every whole record out of $buf (UTF-8 text).
     *
     * @return array{0: string, 1: string} Tally TALLYMESSAGEs, and what is left (a record cut at the end)
     */
    public function take(string $buf): array
    {
        $out = '';
        $pos = 0;
        while (preg_match(self::START, $buf, $m, PREG_OFFSET_CAPTURE, $pos)) {
            $tag = $m[1][0] !== '' ? $m[1][0] : $m[2][0];
            $start = $m[0][1];
            $end = strpos($buf, "</{$tag}>", $start);
            if ($end === false) {
                return [$out, substr($buf, $start)];
            }
            $end += strlen($tag) + 3;
            $out .= $this->convert($tag, substr($buf, $start, $end - $start));
            $pos = $end;
        }

        return [$out, substr($buf, max($pos, strlen($buf) - 40))];
    }

    /** A whole file in one go (small uploads): Tally ENVELOPE text. */
    public function toTally(string $text): string
    {
        return "<ENVELOPE><BODY><DATA>\n".$this->take($text)[0].'</DATA></BODY></ENVELOPE>';
    }

    private function convert(string $tag, string $xml): string
    {
        libxml_use_internal_errors(true);
        $r = simplexml_load_string(TallyService::clean($xml), SimpleXMLElement::class, LIBXML_NOCDATA | LIBXML_PARSEHUGE | LIBXML_NONET);
        libxml_clear_errors();
        if ($r === false) {
            return '';
        }

        $body = match ($tag) {
            'AccountGroup' => $this->group($r),
            'Account' => $this->account($r),
            'Unit' => $this->unit($r),
            'Item' => $this->item($r),
            default => $this->voucher($tag, $r),
        };

        return $body === '' ? '' : "<TALLYMESSAGE>{$body}</TALLYMESSAGE>\n";
    }

    private function group(SimpleXMLElement $g): string
    {
        $name = $this->text($g->Name);
        $key = mb_strtolower($name);
        if ($name === '' || array_key_exists($key, self::GROUPS) || in_array($key, self::SAME, true)) {
            return '';
        }
        $parent = $this->groupName($this->text($g->ParentGroupName));
        if ($parent === '') {
            // a primary group of the user's own: BUSY does not say its nature, so it is kept with the assets
            return $this->el('GROUP', '', ['NAME' => $name], $this->el('ISREVENUE', 'No').$this->el('ISDEEMEDPOSITIVE', 'Yes'));
        }

        return $this->el('GROUP', '', ['NAME' => $name], $this->el('PARENT', $parent));
    }

    /** Our name for a BUSY group; a group under BUSY's "Revenue Accounts" goes under Indirect Expenses. */
    private function groupName(string $busy): string
    {
        $key = mb_strtolower($busy);
        if (! array_key_exists($key, self::GROUPS)) {
            return $busy;
        }

        return self::GROUPS[$key] ?? 'Indirect Expenses';
    }

    private function account(SimpleXMLElement $a): string
    {
        $name = $this->text($a->Name);
        if ($name === '') {
            return '';
        }
        $ad = $a->Address;
        $lines = [];
        foreach (['Address1', 'Address2', 'Address3', 'Address4'] as $t) {
            if (($l = $this->text($ad->{$t})) !== '') {
                $lines[] = $this->el('ADDRESS', $l);
            }
        }
        $tax = $this->text($a->TaxType);
        $state = $this->text($ad->StateName);

        return $this->el('LEDGER', '', ['NAME' => $name],
            $this->el('PARENT', $this->groupName($this->text($a->ParentGroup)))
            .$this->el('OPENINGBALANCE', $this->num($a->OPBal))
            .($lines ? $this->el('ADDRESS.LIST', '', [], implode('', $lines)) : '')
            .$this->el('PARTYGSTIN', $this->text($ad->GSTNo))
            .$this->el('INCOMETAXNUMBER', $this->text($ad->ITPAN))
            .$this->el('LEDSTATENAME', str_starts_with($state, '---') ? '' : $state)
            .$this->el('PINCODE', $this->text($ad->PinCode ?? null))
            .$this->el('LEDGERMOBILE', $this->text($ad->Mobile ?? null))
            .$this->el('EMAIL', $this->text($ad->Email ?? null))
            .$this->el('GSTDUTYHEAD', preg_match('/^(CGST|SGST|UTGST|IGST|Cess on GST)/i', $tax) ? $tax : ''));
    }

    private function unit(SimpleXMLElement $u): string
    {
        $name = $this->text($u->Name);
        $uqc = $this->text($u->UQC);
        if ($name === '' || in_array(mb_strtolower($name), ['n.a.', 'na'], true)) {
            return '';
        }

        return $this->el('UNIT', '', ['NAME' => $name], $this->el('ISSIMPLEUNIT', 'Yes').$this->el('GSTREPUOM', strcasecmp($uqc, 'NA') === 0 ? '' : $uqc));
    }

    private function item(SimpleXMLElement $i): string
    {
        $name = $this->text($i->Name);
        if ($name === '') {
            return '';
        }
        $unit = $this->text($i->MainUnit);
        $qty = (float) $this->text($i->OPStockInMainUnit);
        $value = abs((float) $this->text($i->OPAmount));
        $rate = $this->text($i->TaxRateCentral);
        if ($rate === '' && preg_match('/(\d+(?:\.\d+)?)\s*%/', $this->text($i->TaxCategory), $m)) {
            $rate = $m[1];
        }
        $gst = $rate === '' ? '' : $this->el('GSTDETAILS.LIST', '', [], $this->el('STATEWISEDETAILS.LIST', '', [],
            $this->el('RATEDETAILS.LIST', '', [], $this->el('GSTRATEDUTYHEAD', 'IGST').$this->el('GSTRATE', $rate))));

        return $this->el('STOCKITEM', '', ['NAME' => $name],
            $this->el('PARENT', $this->text($i->ParentGroup))
            .$this->el('BASEUNITS', $unit)
            .($qty != 0 ? $this->el('OPENINGBALANCE', $this->fmt($qty).' '.$unit) : '')
            .($value > 0 ? $this->el('OPENINGVALUE', $this->fmt(-$value)) : '')
            .($value > 0 && $qty != 0 ? $this->el('OPENINGRATE', $this->fmt(round($value / abs($qty), 4)).'/'.$unit) : '')
            .$this->el('HSNCODE', $this->text($i->HSNCodeGST) ?: $this->text($i->HSNCode))
            .$gst);
    }

    private function voucher(string $tag, SimpleXMLElement $v): string
    {
        $key = mb_strtolower($tag);
        $type = self::VOUCHERS[$key] ?? null;
        $cancelled = strcasecmp($this->text($v->Cancelled), 'True') === 0;
        $entries = $v->xpath('AccEntries/AccDetail') ?: [];
        if ($type === null) {
            // orders, quotations, challans and stock-only vouchers do not change the accounts
            if (! $entries || preg_match('/order|quot|chal|indent/i', $tag)) {
                return '';
            }
            $type = $tag;
        }
        if (! $entries && ! $cancelled) {
            return '';
        }
        $date = preg_match('/^(\d{2})-(\d{2})-(\d{4})$/', $this->text($v->Date), $d) ? $d[3].$d[2].$d[1] : '';
        $party = $this->text($v->MasterName1);
        if ($party === '' && in_array($type, ['Receipt', 'Payment'], true)) {
            // money vouchers name no party: it is the first account on the other side of the cash / bank
            foreach ($entries as $e) {
                if (($this->text($e->AmountType) === '1') === ($type === 'Payment')) {
                    $party = $this->text($e->AccountName);
                    break;
                }
            }
        }
        $isInvoice = in_array($type, ['Sales', 'Purchase', 'Credit Note', 'Debit Note'], true) && $v->ItemEntries->count();
        $info = $v->VchOtherInfoDetails;
        $narration = implode(' ', array_filter(array_map(fn ($n) => $this->text($n), $info ? ($info->xpath('*[starts-with(name(), "Narration")]') ?: []) : [])));

        // the sales / purchase account of an invoice is shared out over its item lines, as Tally writes it
        $lines = [];
        foreach ($v->xpath('ItemEntries/ItemDetail') ?: [] as $it) {
            $lines[] = ['name' => $this->text($it->ItemName), 'unit' => $this->text($it->UnitName), 'qty' => (float) $this->text($it->Qty),
                'value' => (float) ($this->text($it->NettAmount) !== '' ? $this->text($it->NettAmount) : $this->text($it->Amt))];
        }
        $linesTotal = round(array_sum(array_column($lines, 'value')), 2);
        $acc = [];
        foreach ($entries as $e) {
            $amt = abs((float) $this->text($e->AmtMainCur));
            $acc[] = ['name' => $this->text($e->AccountName), 'debit' => $this->text($e->AmountType) === '1', 'amount' => $amt];
        }
        $side = null; // index of the account that the item lines make up
        if ($isInvoice && $lines) {
            $best = INF;
            foreach ($acc as $i => $a) {
                $diff = abs($a['amount'] - $linesTotal);
                if (strcasecmp($a['name'], $party) !== 0 && $diff < $best) {
                    [$best, $side] = [$diff, $i];
                }
            }
            if ($best > 0.05) {
                $side = null;
            }
        }

        $body = $this->el('DATE', $date)
            .$this->el('VOUCHERTYPENAME', $type)
            .$this->el('VOUCHERNUMBER', $this->text($v->VchNo))
            .$this->el('GUID', 'busy-'.$key.'-'.($this->text($v->tmpVchCode) ?: $this->text($v->OriginalID)))
            .$this->el('PARTYLEDGERNAME', $party)
            .$this->el('PLACEOFSUPPLY', $this->text($v->BillingDetails->tmpStateName ?? null))
            .$this->el('REFERENCE', in_array($type, ['Purchase', 'Debit Note'], true) && $info ? $this->text($info->PurchaseBillNo) : '')
            .$this->el('NARRATION', $narration)
            .($cancelled ? $this->el('ISCANCELLED', 'Yes') : '');
        foreach ($acc as $i => $a) {
            $amount = $a['amount'];
            if ($i === $side) {
                $amount = round($amount - $linesTotal, 2);
                if (abs($amount) < 0.005) {
                    continue;
                }
            }
            $body .= $this->el('ALLLEDGERENTRIES.LIST', '', [], $this->el('LEDGERNAME', $a['name']).$this->el('AMOUNT', $this->fmt($a['debit'] ? -$amount : $amount)));
        }
        foreach ($isInvoice ? $lines : [] as $l) {
            $sign = $side !== null && $acc[$side]['debit'] ? -1 : 1;
            $alloc = $side !== null ? $this->el('ACCOUNTINGALLOCATIONS.LIST', '', [], $this->el('LEDGERNAME', $acc[$side]['name']).$this->el('AMOUNT', $this->fmt($sign * $l['value']))) : '';
            $body .= $this->el('ALLINVENTORYENTRIES.LIST', '', [],
                $this->el('STOCKITEMNAME', $l['name'])
                .$this->el('RATE', $l['qty'] != 0 ? $this->fmt(round($l['value'] / $l['qty'], 4)).'/'.$l['unit'] : '')
                .$this->el('AMOUNT', $this->fmt($sign * $l['value']))
                .$this->el('BILLEDQTY', $this->fmt($l['qty']).' '.$l['unit'])
                .$alloc);
        }

        return $this->el('VOUCHER', '', [], $body);
    }

    private function text(?SimpleXMLElement $node): string
    {
        return $node === null ? '' : trim((string) $node);
    }

    private function num(?SimpleXMLElement $node): string
    {
        $v = $this->text($node);

        return $v === '' ? '' : $this->fmt((float) $v);
    }

    private function fmt(float $n): string
    {
        return rtrim(rtrim(number_format($n, 4, '.', ''), '0'), '.') ?: '0';
    }

    /** One element; an empty plain value writes nothing. */
    private function el(string $tag, string $value, array $attrs = [], string $inner = ''): string
    {
        if ($value === '' && $inner === '' && ! $attrs) {
            return '';
        }
        $a = '';
        foreach ($attrs as $k => $v) {
            $a .= " {$k}=\"".htmlspecialchars($v, ENT_XML1 | ENT_QUOTES, 'UTF-8').'"';
        }

        return "<{$tag}{$a}>".htmlspecialchars($value, ENT_XML1, 'UTF-8').$inner."</{$tag}>";
    }
}
