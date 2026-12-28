<?php

namespace App\Services;

use App\Models\AccountGroup;
use App\Models\Company;
use App\Models\ImportRun;
use App\Models\Item;
use App\Models\ItemGroup;
use App\Models\Ledger;
use App\Models\Unit;
use App\Models\Voucher;
use App\Support\CurrentCompany;
use App\Support\IndianStates;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use SimpleXMLElement;
use Throwable;

/**
 * Import from and export to Tally (Tally.ERP 9 / TallyPrime) XML.
 * Tally signs amounts the opposite way: negative = debit, positive = credit.
 */
class TallyService
{
    /** libxml XML_PARSE_RECOVER (PHP has no constant for it): read past a damaged line. */
    private const XML_RECOVER = 1;

    private const TYPE_FROM_TALLY = [
        'sales' => 'sales', 'purchase' => 'purchase', 'receipt' => 'receipt', 'payment' => 'payment',
        'contra' => 'contra', 'journal' => 'journal', 'credit note' => 'credit_note', 'debit note' => 'debit_note',
    ];

    private const TYPE_TO_TALLY = [
        'sales' => 'Sales', 'purchase' => 'Purchase', 'receipt' => 'Receipt', 'payment' => 'Payment',
        'contra' => 'Contra', 'journal' => 'Journal', 'credit_note' => 'Credit Note', 'debit_note' => 'Debit Note', 'sales_debit_note' => 'Debit Note',
    ];

    /** Tally's 28 built-in groups: Tally refuses to create or move them. */
    private const TALLY_RESERVED_GROUPS = [
        'branch / divisions', 'capital account', 'current assets', 'current liabilities', 'direct expenses', 'direct incomes',
        'fixed assets', 'indirect expenses', 'indirect incomes', 'investments', 'loans (liability)', 'misc. expenses (asset)',
        'purchase accounts', 'sales accounts', 'suspense a/c', 'bank accounts', 'bank od a/c', 'cash-in-hand', 'deposits (asset)',
        'duties & taxes', 'loans & advances (asset)', 'provisions', 'reserves & surplus', 'secured loans', 'stock-in-hand',
        'sundry creditors', 'sundry debtors', 'unsecured loans',
    ];

    /** Tally's built-in ledger that we do not need (profit is calculated by reports). */
    private const SKIP_LEDGERS = ['profit & loss a/c'];

    /** Marks a ledger that was guessed from a voucher; a later masters import puts it in its real group. */
    private const AUTO_CODE = 'TALLY-AUTO';

    /** Ledgers created on the fly while importing vouchers (Day Book exports carry no masters): "name (group)". */
    private array $autoCreated = [];

    private array $skipNotes = [];

    /** Stock items created on the fly because a voucher names an item the file has no master for. */
    private array $autoItems = [];

    /** Masters made while importing the current voucher; forgotten again if that voucher rolls back. */
    private array $madeNow = [];

    /** Voucher being imported: our type and the lower-case party name, used to place auto-created ledgers. */
    private array $ctx = [];

    private array $groups = [];   // lower name => AccountGroup

    private array $ledgers = [];  // lower name => Ledger

    private array $items = [];    // lower name => Item

    private array $units = [];    // lower name => Unit

    private array $itemGroups = []; // lower name => ItemGroup

    public function __construct(private CurrentCompany $current, private VoucherService $vouchers) {}

    // ---------------------------------------------------------------- import

    public function import(string $raw): array
    {
        $xml = $this->parse($raw);
        $owner = new TallyFileOwner;
        foreach ($xml->xpath('//TALLYMESSAGE/*') ?: [] as $node) {
            $owner->readNode($node);
        }
        $owner->ensureSame($this->current->require());

        return $this->importXml($xml);
    }

    /** One part of a big file (see TallyChunkedImport): a small ENVELOPE with some TALLYMESSAGEs. */
    public function importPart(string $xml, array $voucherDates = []): array
    {
        return $this->importXml($this->parse($xml), $voucherDates);
    }

    private function importXml(SimpleXMLElement $xml, ?array $voucherDates = null): array
    {
        $messages = $xml->xpath('//TALLYMESSAGE/*') ?: [];
        $byKind = ['GROUP' => [], 'UNIT' => [], 'LEDGER' => [], 'STOCKGROUP' => [], 'STOCKITEM' => [], 'VOUCHER' => []];
        foreach ($messages as $node) {
            $byKind[$node->getName()][] = $node;
        }

        $summary = ['groups' => 0, 'ledgers' => 0, 'units' => 0, 'items' => 0, 'item_groups' => 0, 'vouchers' => 0, 'cancelled' => 0, 'skipped' => 0, 'failed' => 0,
            'errors' => [], 'problems' => [], 'by_type' => [], 'auto_ledgers' => [], 'auto_items' => [], 'notes' => []];
        $this->autoCreated = [];
        $this->autoItems = [];
        $this->skipNotes = [];
        $this->loadExisting();

        DB::transaction(function () use ($byKind, $voucherDates, &$summary) {
            foreach ($this->sortGroups($byKind['GROUP']) as $g) {
                $summary['groups'] += $this->importGroup($g) ? 1 : 0;
            }
            foreach ($byKind['UNIT'] as $u) {
                $summary['units'] += $this->importUnit($u) ? 1 : 0;
            }
            foreach ($byKind['LEDGER'] as $l) {
                try {
                    $summary['ledgers'] += $this->importLedger($l) ? 1 : 0;
                } catch (Throwable $e) {
                    $summary['errors'][] = 'Ledger '.$this->name($l).': '.$e->getMessage();
                }
            }
            foreach ($this->sortGroups($byKind['STOCKGROUP']) as $g) {
                $made = count($this->itemGroups);
                $this->itemGroup($this->name($g), (string) $g->PARENT);
                $summary['item_groups'] += count($this->itemGroups) - $made;
            }
            $made = count($this->itemGroups);
            foreach ($byKind['STOCKITEM'] as $s) {
                $summary['items'] += $this->importItem($s) ? 1 : 0;
            }
            $summary['item_groups'] += count($this->itemGroups) - $made;

            $this->widenBooks($voucherDates ?? array_map(fn ($v) => (string) $v->DATE, $byKind['VOUCHER']));
            foreach ($byKind['VOUCHER'] as $v) {
                $vt = trim((string) ($v->VOUCHERTYPENAME ?: $v['VCHTYPE'])) ?: 'Voucher';
                $summary['by_type'][$vt] ??= ['imported' => 0, 'cancelled' => 0, 'skipped' => 0, 'failed' => 0];
                $this->madeNow = [];
                try {
                    $result = DB::transaction(fn () => $this->importVoucher($v));
                    $key = $result === true ? 'imported' : ($result === 'cancelled' ? 'cancelled' : 'skipped');
                    $summary[$key === 'imported' ? 'vouchers' : $key]++;
                    $summary['by_type'][$vt][$key]++;
                } catch (Throwable $e) {
                    $msg = $e instanceof ValidationException ? collect($e->errors())->flatten()->first() : $e->getMessage();
                    foreach ($this->madeNow as [$cache, $k]) {
                        $made = $this->{$cache}[$k] ?? null;
                        unset($this->{$cache}[$k]);
                        if ($cache === 'items') {
                            $this->autoItems = array_values(array_diff($this->autoItems, [$made?->name]));
                        } else {
                            $this->autoCreated = array_values(array_filter($this->autoCreated, fn ($t) => ! str_starts_with($t, ($made?->name ?? "\0").' (')));
                        }
                    }
                    $summary['failed']++;
                    $summary['by_type'][$vt]['failed']++;
                    $summary['errors'][] = sprintf('Voucher %s %s: %s', $vt, (string) $v->VOUCHERNUMBER, $msg);
                    $summary['problems'][] = ['voucher' => trim($vt.' '.(string) $v->VOUCHERNUMBER), 'date' => $this->date((string) $v->DATE), 'problem' => $msg, 'fix' => $this->fixFor($msg)];
                }
            }
        });

        $summary['errors'] = array_slice($summary['errors'], 0, 50);
        $summary['auto_ledgers'] = array_slice($this->autoCreated, 0, 200);
        $summary['ledgers'] += count($this->autoCreated);
        $summary['notes'] = array_slice($this->skipNotes, 0, 50);
        $summary['problems'] = array_slice($summary['problems'], 0, 500);
        $summary['auto_items'] = array_slice($this->autoItems, 0, 200);
        $summary['items'] += count($this->autoItems);
        if ($voucherDates === null) { // the whole file came in one go
            $dates = array_filter(array_map(fn ($v) => preg_match('/^\d{8}$/', $d = trim((string) $v->DATE)) ? $d : null, $byKind['VOUCHER']));
            $summary += $this->periodCheck($dates ? min($dates) : null, $dates ? max($dates) : null);
        }

        return $summary;
    }

    /** Removes what Tally writes that is not valid XML (control characters, bare &). Input must be UTF-8. */
    public static function clean(string $raw): string
    {
        // Tally writes control characters such as &#4; that are not valid XML
        $raw = preg_replace('/&#(?:x0*[0-8bcef]|x0*1[0-9a-f]|0*(?:[0-8]|1[124-9]|2[0-9]|3[01]));/i', '', $raw);
        $raw = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F]/', '', $raw);
        // stray byte-order marks / non-characters inside names (U+FFFE, U+FFFF, U+FEFF) are not allowed in XML
        $raw = preg_replace('/[\x{FFFE}\x{FFFF}\x{FEFF}]/u', '', $raw) ?? $raw;
        // a bare "&" in a name (e.g. "Sharma & Sons") breaks XML
        $raw = preg_replace('/&(?!(?:[a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);)/', '&amp;', $raw);

        return $raw;
    }

    private function parse(string $raw): SimpleXMLElement
    {
        $raw = $this->unwrap($raw);
        // Tally exports UTF-16 (LE or BE, with or without BOM), UTF-8 or plain ASCII
        if (str_starts_with($raw, "\xFF\xFE") || (strlen($raw) > 1 && $raw[0] !== "\0" && $raw[1] === "\0")) {
            $raw = mb_convert_encoding(preg_replace('/^\xFF\xFE/', '', $raw), 'UTF-8', 'UTF-16LE');
        } elseif (str_starts_with($raw, "\xFE\xFF") || (strlen($raw) > 1 && $raw[0] === "\0")) {
            $raw = mb_convert_encoding(preg_replace('/^\xFE\xFF/', '', $raw), 'UTF-8', 'UTF-16BE');
        } elseif (! mb_check_encoding($raw, 'UTF-8')) {
            $raw = mb_convert_encoding($raw, 'UTF-8', 'Windows-1252'); // older Tally ASCII exports with ₹ or accented names
        }
        $raw = preg_replace('/^\xEF\xBB\xBF/', '', $raw);
        $raw = ltrim($raw);
        // the declaration may still say UTF-16 after we converted the text
        $raw = preg_replace('/^<\?xml[^>]*\?>/i', '', $raw);
        $raw = self::clean($raw);

        if (! str_starts_with(ltrim($raw), '<')) {
            throw ValidationException::withMessages(['file' => $this->notXmlMessage($raw)]);
        }

        libxml_use_internal_errors(true);
        $xml = simplexml_load_string($raw, SimpleXMLElement::class, LIBXML_NOCDATA | LIBXML_PARSEHUGE | LIBXML_NONET);
        if ($xml === false) {
            $first = libxml_get_errors()[0] ?? null;
            libxml_clear_errors();
            // try again leniently: a damaged line should not stop the whole import
            $xml = simplexml_load_string($raw, SimpleXMLElement::class, LIBXML_NOCDATA | LIBXML_PARSEHUGE | LIBXML_NONET | self::XML_RECOVER);
            if ($xml === false) {
                logger()->warning('Tally import: XML parse failed', ['error' => $first?->message, 'line' => $first?->line, 'head' => mb_substr($raw, 0, 200)]);
                throw ValidationException::withMessages(['file' => 'The file could not be read as Tally XML'.($first ? " (problem near line {$first->line})" : '').'. Please export again from Tally with format XML (Data Interchange).']);
            }
        }
        libxml_clear_errors();
        if (! $xml->xpath('//TALLYMESSAGE')) {
            logger()->warning('Tally import: no TALLYMESSAGE', ['root' => $xml->getName(), 'head' => mb_substr($raw, 0, 200)]);
            throw ValidationException::withMessages(['file' => 'This XML has no Tally data in it. It looks like a printed report, not a data export. In Tally go to the Day Book (or List of Accounts), press Alt+E (Export), and choose format "XML (Data Interchange)".']);
        }

        return $xml;
    }

    /** A .zip with the XML inside is opened; other file kinds get a clear message. */
    private function unwrap(string $raw): string
    {
        if (str_starts_with($raw, "PK\x03\x04") && class_exists(\ZipArchive::class)) {
            $tmp = tempnam(sys_get_temp_dir(), 'tz');
            file_put_contents($tmp, $raw);
            $zip = new \ZipArchive;
            if ($zip->open($tmp) === true) {
                for ($i = 0; $i < $zip->numFiles; $i++) {
                    $name = $zip->getNameIndex($i);
                    if (preg_match('/\.xml$/i', $name)) {
                        $out = $zip->getFromIndex($i);
                        $zip->close();
                        @unlink($tmp);

                        return (string) $out;
                    }
                }
                $zip->close();
            }
            @unlink($tmp);
        }

        return $raw;
    }

    public function notXmlMessage(string $raw): string
    {
        $kind = match (true) {
            str_starts_with($raw, '%PDF') => 'a PDF',
            str_starts_with($raw, 'PK') => 'an Excel or zip file',
            str_starts_with($raw, "\xD0\xCF\x11\xE0") => 'an old Excel (.xls) file',
            str_starts_with(ltrim($raw), '{') || str_starts_with(ltrim($raw), '[') => 'a JSON file',
            default => 'not an XML file',
        };

        return "This file is {$kind}. In Tally press Alt+E (Export) and choose format \"XML (Data Interchange)\", then upload that .xml file.";
    }

    private function loadExisting(): void
    {
        $this->groups = AccountGroup::all()->keyBy(fn ($g) => mb_strtolower($g->name))->all();
        // Tally's reserved group names that we name a little differently
        $bySystem = collect($this->groups)->filter(fn ($g) => $g->system_code)->keyBy('system_code');
        foreach (['bank od a/c' => 'bank_od', 'bank occ a/c' => 'bank_od', 'bank od accounts' => 'bank_od'] as $alias => $code) {
            if (! isset($this->groups[$alias]) && $bySystem->has($code)) {
                $this->groups[$alias] = $bySystem[$code];
            }
        }
        $this->ledgers = Ledger::all()->keyBy(fn ($l) => mb_strtolower($l->name))->all();
        $this->items = Item::all()->keyBy(fn ($i) => mb_strtolower($i->name))->all();
        $this->itemGroups = ItemGroup::all()->keyBy(fn ($g) => mb_strtolower($g->name))->all();
        $this->units = Unit::all()->keyBy(fn ($u) => mb_strtolower($u->name))->all();
        // common Tally unit names -> GST UQC units
        foreach (['nos' => 'nos', 'no' => 'nos', 'no.' => 'nos', 'pcs' => 'pcs', 'pc' => 'pcs', 'kg' => 'kgs', 'kgs' => 'kgs', 'gm' => 'gms', 'gms' => 'gms', 'gram' => 'gms',
            'ltr' => 'ltr', 'ltrs' => 'ltr', 'litre' => 'ltr', 'mtr' => 'mtr', 'mtrs' => 'mtr', 'box' => 'box', 'set' => 'set', 'sets' => 'set', 'pkt' => 'pac',
            'pack' => 'pac', 'dozen' => 'doz', 'dzn' => 'doz', 'bag' => 'bag', 'bags' => 'bag', 'btl' => 'btl', 'ctn' => 'ctn', 'pair' => 'prs', 'roll' => 'rol', 'qtl' => 'qtl'] as $alias => $code) {
            if (! isset($this->units[$alias]) && isset($this->units[$code])) {
                $this->units[$alias] = $this->units[$code];
            }
        }
    }

    private function name(SimpleXMLElement $node): string
    {
        $name = trim((string) ($node['NAME'] ?? ''));

        return $name !== '' ? $name : trim((string) ($node->{'NAME.LIST'}->NAME ?? $node->NAME ?? ''));
    }

    private function yes(SimpleXMLElement $node, string $tag): bool
    {
        return strcasecmp(trim((string) $node->{$tag}), 'Yes') === 0;
    }

    private function amount(string $value): float
    {
        // "1,180.00" or "-1180.00" or "500.00/Nos" or "₹ 1,180.00 Dr"
        $value = explode('/', $value)[0];

        return (float) preg_replace('/[^0-9.\-]/', '', $value);
    }

    private function qty(string $value): array
    {
        // " 2 Nos" -> [2.0, "Nos"]
        preg_match('/(-?[\d,.]+)\s*(.*)/', trim($value), $m);

        return [isset($m[1]) ? (float) str_replace(',', '', $m[1]) : 0.0, trim($m[2] ?? '')];
    }

    /** Parents before children, so every parent exists when its child is created. */
    private function sortGroups(array $nodes): array
    {
        $byName = [];
        foreach ($nodes as $n) {
            $byName[mb_strtolower($this->name($n))] = $n;
        }
        $sorted = [];
        $visit = function ($key) use (&$visit, &$sorted, $byName) {
            if (! isset($byName[$key]) || isset($sorted[$key])) {
                return;
            }
            $sorted[$key] = false;
            $visit(mb_strtolower(trim((string) $byName[$key]->PARENT)));
            $sorted[$key] = $byName[$key];
        };
        foreach (array_keys($byName) as $key) {
            $visit($key);
        }

        return array_filter($sorted);
    }

    private function importGroup(SimpleXMLElement $g): bool
    {
        $name = $this->name($g);
        $key = mb_strtolower($name);
        if ($name === '' || isset($this->groups[$key])) {
            return false;
        }
        $parent = $this->groups[mb_strtolower(trim((string) $g->PARENT))] ?? null;
        if ($parent) {
            $nature = $parent->nature;
            $gp = $parent->affects_gross_profit;
        } else {
            $revenue = $this->yes($g, 'ISREVENUE');
            $debit = $this->yes($g, 'ISDEEMEDPOSITIVE');
            $nature = $revenue ? ($debit ? 'expense' : 'income') : ($debit ? 'asset' : 'liability');
            $gp = $this->yes($g, 'AFFECTSGROSSPROFIT');
        }
        $this->groups[$key] = AccountGroup::create([
            'name' => $name, 'parent_id' => $parent?->id, 'nature' => $nature, 'affects_gross_profit' => $gp, 'sort' => 200,
        ]);

        return true;
    }

    private function importUnit(SimpleXMLElement $u): bool
    {
        $name = $this->name($u);
        if ($name === '' || isset($this->units[mb_strtolower($name)]) || $this->yes($u, 'ISSIMPLEUNIT') === false && (string) $u->ISSIMPLEUNIT !== '') {
            return false;
        }
        $this->units[mb_strtolower($name)] = Unit::create(['name' => mb_substr($name, 0, 20), 'uqc' => mb_substr(explode('-', (string) $u->GSTREPUOM)[0] ?: '', 0, 10) ?: null]);

        return true;
    }

    private function importLedger(SimpleXMLElement $l): bool
    {
        $name = $this->name($l);
        $key = mb_strtolower($name);
        if ($name === '' || in_array($key, self::SKIP_LEDGERS, true)) {
            return false;
        }
        $group = $this->groups[mb_strtolower(trim((string) $l->PARENT))] ?? $this->groups['suspense a/c'];
        $type = $this->typeForGroup($group);
        $head = $type === 'tax' ? $this->taxHead(trim((string) $l->GSTDUTYHEAD).' '.$name) : null;
        $gstin = strtoupper(trim((string) ($l->PARTYGSTIN ?: $l->{'LEDGSTREGDETAILS.LIST'}->GSTIN ?? '')));
        $stateName = trim((string) ($l->LEDSTATENAME ?: $l->{'LEDMAILINGDETAILS.LIST'}->STATE ?? ''));
        $stateCode = $gstin ? substr($gstin, 0, 2) : array_search(mb_strtolower($stateName), array_map('mb_strtolower', IndianStates::STATES), true);
        $address = collect($l->xpath('.//ADDRESS') ?: [])->map(fn ($a) => trim((string) $a))->filter()->implode(', ');

        $data = [
            'group_id' => $group->id,
            'type' => $type,
            'tax_head' => $head,
            // Tally: negative opening = debit; ours: positive = debit
            'opening_balance' => -$this->amount((string) $l->OPENINGBALANCE),
            'gstin' => strlen($gstin) === 15 ? $gstin : null,
            'state_code' => IndianStates::isValid($stateCode ?: null) ? $stateCode : null,
            'pan' => trim((string) $l->INCOMETAXNUMBER) ?: null,
            'address' => mb_substr($address, 0, 255) ?: null,
            'pincode' => trim((string) ($l->PINCODE ?: $l->{'LEDMAILINGDETAILS.LIST'}->PINCODE ?? '')) ?: null,
            'phone' => trim((string) ($l->LEDGERPHONE ?: $l->LEDGERMOBILE)) ?: null,
            'email' => filter_var(trim((string) $l->EMAIL), FILTER_VALIDATE_EMAIL) ?: null,
            'credit_days' => (int) $this->amount((string) $l->BILLCREDITPERIOD) ?: null,
        ];

        if (isset($this->ledgers[$key])) {
            // existing ledger (e.g. built-in Cash): only bring over the opening balance and contact details
            $existing = $this->ledgers[$key];
            ImportRun::noteChange($existing, ImportRun::LEDGER_FIELDS);
            if ($existing->code === self::AUTO_CODE) {
                $existing->update([...array_filter($data, fn ($v) => $v !== null), 'code' => null]);

                return true;
            }
            $existing->update(array_filter(array_intersect_key($data, array_flip(['opening_balance', 'gstin', 'state_code', 'address', 'phone', 'email'])), fn ($v) => $v !== null && $v !== 0.0));

            return false;
        }
        $this->ledgers[$key] = Ledger::create(['name' => mb_substr($name, 0, 150), ...$data]);

        return true;
    }

    private function taxHead(string $text): ?string
    {
        $t = mb_strtolower($text);

        return match (true) {
            str_contains($t, 'central') || str_contains($t, 'cgst') => 'cgst',
            str_contains($t, 'state') || str_contains($t, 'sgst') || str_contains($t, 'utgst') => 'sgst',
            str_contains($t, 'integrated') || str_contains($t, 'igst') => 'igst',
            str_contains($t, 'cess') => 'cess',
            default => null,
        };
    }

    /** Ledger type from the nearest built-in group above it. */
    private function typeForGroup(AccountGroup $group): string
    {
        $map = [
            'sundry_debtors' => 'party', 'sundry_creditors' => 'party', 'bank_accounts' => 'bank', 'bank_od' => 'bank',
            'cash_in_hand' => 'cash', 'duties_taxes' => 'tax', 'sales_accounts' => 'sales', 'purchase_accounts' => 'purchase',
        ];
        for ($g = $group; $g; $g = $g->parent) {
            if ($g->system_code && isset($map[$g->system_code])) {
                return $map[$g->system_code];
            }
        }

        // Tally's own "Bank OD A/c" / "Bank OCC A/c" groups (or any OD / CC group): bank accounts, used in contra
        return $group->isBankGroup() ? 'bank' : 'general';
    }

    /** Tally stock group by name, made here when it is new. "Primary" is Tally's word for no group. */
    private function itemGroup(string $name, string $parent = ''): ?ItemGroup
    {
        $name = mb_substr(trim(str_replace("\u{4}", '', $name)), 0, 100);
        $key = mb_strtolower($name);
        if ($name === '' || $key === 'primary') {
            return null;
        }

        return $this->itemGroups[$key] ??= ItemGroup::create(['name' => $name, 'parent_id' => $this->itemGroup($parent)?->id]);
    }

    private function importItem(SimpleXMLElement $s): bool
    {
        $name = $this->name($s);
        if ($name === '') {
            return false;
        }
        $group = $this->itemGroup((string) $s->PARENT);
        if ($item = $this->items[mb_strtolower($name)] ?? null) {
            // already here: only fill its group if it has none (items brought in before groups were read)
            if ($group && ! $item->item_group_id) {
                ImportRun::noteChange($item, ['item_group_id']);
                $item->update(['item_group_id' => $group->id]);
            }

            return false;
        }
        [$qty] = $this->qty((string) $s->OPENINGBALANCE);
        $rate = 0.0;
        foreach ($s->xpath('.//RATEDETAILS.LIST') ?: [] as $r) {
            if (in_array(strtolower((string) $r->GSTRATEDUTYHEAD), ['igst', 'integrated tax'], true)) {
                $rate = (float) $r->GSTRATE;
            }
        }
        $hsn = trim((string) ($s->xpath('.//HSNCODE')[0] ?? ''));
        $unit = $this->units[mb_strtolower(trim((string) $s->BASEUNITS))] ?? null;

        $this->items[mb_strtolower($name)] = Item::create([
            'name' => mb_substr($name, 0, 150),
            'type' => 'goods',
            'item_group_id' => $group?->id,
            'hsn_sac' => $hsn ? mb_substr($hsn, 0, 10) : null,
            'unit_id' => $unit?->id,
            'gst_rate' => $rate,
            'opening_qty' => $qty,
            'opening_value' => abs($this->amount((string) $s->OPENINGVALUE)),
            'purchase_price' => abs($this->amount((string) $s->OPENINGRATE)),
        ])->refresh();

        return true;
    }

    /**
     * If Tally data starts before our books, move the books-begin date back (e.g. this year was imported first, or the
     * company was made here for this year and last year's Tally file comes next).
     * Tally's opening balances are as on its own books-begin date, so the earlier year must come in for them to match.
     */
    public function widenBooks(array $tallyDates): void
    {
        $company = $this->current->require();
        $dates = array_filter(array_map(fn ($d) => $this->date((string) $d), $tallyDates));
        if (! $dates) {
            return;
        }
        // Entries typed here are all on or after books-begin, so an earlier start keeps their balances the same; Tally's
        // openings replace the ones typed for the same accounts. Without this, the older year's entries would fail.
        $earliest = Company::fyStartFor(min($dates));
        if ($earliest->lt($company->books_begin)) {
            $company->update(['books_begin' => $earliest]);
        }
    }

    /**
     * Which dates the file's entries cover, and a warning when it cannot match Tally: no entries at all, or entries that
     * stop well before today (Tally exports only the period set with F2, often last year's).
     *
     * @return array{first_date: ?string, last_date: ?string, books_begin: string, warnings: list<string>}
     */
    public function periodCheck(?string $firstYmd, ?string $lastYmd): array
    {
        $first = $firstYmd ? $this->date($firstYmd) : null;
        $last = $lastYmd ? $this->date($lastYmd) : null;
        $begin = Carbon::parse($this->current->require()->books_begin);
        $dmy = fn (string|Carbon $d) => Carbon::parse($d)->format('d-m-Y');
        $warnings = [];
        if (! $last) {
            $warnings[] = 'This file has accounts and items but no entries (vouchers), so balances show only the opening balance. To bring the entries: in Tally open the Day Book, press F2, set the period from '
                .$dmy($begin).' to '.$dmy(now()).', press Alt+E and export as XML (Data Interchange). Then upload that file here.';
        } elseif (Carbon::parse($last)->lt(now()->subDays(31)->startOfDay())) {
            $warnings[] = 'This file has entries only up to '.$dmy($last).'. Entries after that date are not in the file, so they are not in ClearTally yet. In Tally open the Day Book, press F2, set the period from '
                .$dmy($begin).' to '.$dmy(now()).', export again and upload it here. Entries already in are not added twice.';
        }

        return ['first_date' => $first, 'last_date' => $last, 'books_begin' => $begin->toDateString(), 'warnings' => $warnings];
    }

    private function date(string $value): ?string
    {
        $value = trim($value);

        return preg_match('/^\d{8}$/', $value) ? Carbon::createFromFormat('Ymd', $value)->toDateString() : null;
    }

    /** Stock Journal (and other stock-only vouchers such as Material In/Out): moves item stock, no accounts. */
    private function importStockOnly(SimpleXMLElement $v, string $tallyType, string $number, string $date, string $guid): bool
    {
        if (str_contains(mb_strtolower($tallyType), 'physical')) {
            $this->skipNotes[] = "{$tallyType} {$number}: a physical stock count, not imported. Check the stock in Items.";

            return false;
        }
        $lines = [];
        $read = function (array $nodes, ?string $direction) use (&$lines) {
            foreach ($nodes as $inv) {
                $name = trim((string) $inv->STOCKITEMNAME);
                if ($name === '') {
                    continue; // Tally writes an empty list when one side of the journal is not used
                }
                [$qty, $unitName] = $this->qty((string) ($inv->ACTUALQTY ?: $inv->BILLEDQTY));
                $item = $this->items[mb_strtolower($name)] ?? $this->autoItem($name, $unitName);
                if (abs($qty) < 0.0001) {
                    continue;
                }
                $value = abs($this->amount((string) $inv->AMOUNT));
                // Tally: positive (deemed positive) = stock coming in
                $dir = $direction ?? ($this->yes($inv, 'ISDEEMEDPOSITIVE') ? 'in' : 'out');
                $lines[] = ['item_id' => $item->id, 'direction' => $dir, 'qty' => abs($qty), 'rate' => $value > 0 ? round($value / abs($qty), 4) : null, 'batch_no' => $this->batchOf($inv, $item)];
            }
        };
        $read($v->xpath('INVENTORYENTRIESIN.LIST') ?: [], 'in');
        $read($v->xpath('INVENTORYENTRIESOUT.LIST') ?: [], 'out');
        $read(array_merge($v->xpath('ALLINVENTORYENTRIES.LIST') ?: [], $v->xpath('INVENTORYENTRIES.LIST') ?: []), null);
        if (! $lines) {
            $this->skipNotes[] = "{$tallyType} {$number}: no items or amounts in it, nothing to bring.";

            return false;
        }
        if ($number !== '' && Voucher::where('type', 'stock_journal')->where('number', $number)->exists()) {
            $base = $number;
            for ($i = 2; Voucher::where('type', 'stock_journal')->where('number', $number)->exists(); $i++) {
                $number = mb_substr($base, 0, 34).'-'.$i;
            }
        }
        $narration = trim((string) $v->NARRATION);
        $this->vouchers->create([
            'type' => 'stock_journal', 'number' => $number, 'date' => $date,
            'reference_no' => mb_substr(trim((string) $v->REFERENCE), 0, 50) ?: null,
            'narration' => mb_substr(strcasecmp($tallyType, 'Stock Journal') === 0 ? $narration : trim($tallyType.'. '.$narration, '. '), 0, 500) ?: null,
            'stock_lines' => $lines,
            'meta' => ['source' => 'tally', 'tally_type' => $tallyType, 'guid' => $guid ?: null],
        ]);

        return true;
    }

    /** A voucher cancelled in Tally comes in as a cancelled record (same type, number, date, party), with no amounts. */
    private function importCancelled(SimpleXMLElement $v, string $tallyType, string $number): string|false
    {
        $guid = trim((string) ($v->GUID ?: $v['REMOTEID']));
        $type = mb_strtolower($tallyType) === 'stock journal' ? 'stock_journal' : (self::TYPE_FROM_TALLY[mb_strtolower($tallyType)] ?? $this->guessType($tallyType));
        $date = $this->date((string) $v->DATE) ?? throw new \RuntimeException('Missing date');
        if ($guid !== '' && Voucher::where('meta->guid', $guid)->exists()) {
            return false;
        }
        if ($guid === '' && $number !== '' && Voucher::where('type', $type)->where('number', $number)->where('date', $date)->exists()) {
            return false;
        }
        if ($number !== '' && Voucher::where('type', $type)->where('number', $number)->exists()) {
            $base = $number;
            for ($i = 2; Voucher::where('type', $type)->where('number', $number)->exists(); $i++) {
                $number = mb_substr($base, 0, 34).'-'.$i;
            }
        }
        $partyName = trim((string) $v->PARTYLEDGERNAME);
        $party = $this->ledgers[mb_strtolower($partyName)] ?? null;
        $this->vouchers->createCancelledRecord([
            'type' => $type, 'number' => $number, 'date' => $date,
            'party_ledger_id' => $party?->id, 'party_name' => $party?->name ?? ($partyName ?: null), 'party_gstin' => $party?->gstin,
            'reference_no' => mb_substr(trim((string) $v->REFERENCE), 0, 50) ?: null,
            'narration' => mb_substr(trim((string) $v->NARRATION), 0, 500) ?: null,
            'meta' => ['source' => 'tally', 'tally_type' => $tallyType, 'guid' => $guid ?: null, 'cancel_reason' => 'Cancelled in Tally'],
        ]);

        return 'cancelled';
    }

    /** An item named in a voucher but missing from the file's masters: made here so no line is dropped. */
    private function autoItem(string $name, string $unitName): Item
    {
        $key = mb_strtolower($name);
        if (isset($this->items[$key])) {
            return $this->items[$key];
        }
        $unit = $this->units[mb_strtolower($unitName)] ?? null;
        $this->autoItems[] = $name;
        $this->madeNow[] = ['items', $key];

        return $this->items[$key] = Item::create(['name' => mb_substr($name, 0, 150), 'type' => 'goods', 'unit_id' => $unit?->id, 'gst_rate' => 0])->refresh();
    }

    /** Batch name of an inventory line (Tally's default "Primary Batch" is no batch). */
    private function batchOf(SimpleXMLElement $inv, Item $item): ?string
    {
        $b = trim((string) ($inv->xpath('BATCHALLOCATIONS.LIST/BATCHNAME')[0] ?? ''));
        if ($b === '' || strcasecmp($b, 'Primary Batch') === 0 || str_starts_with($b, "\u{4}")) {
            return null;
        }
        if (! in_array('batch', $item->batch_fields ?? [], true)) {
            ImportRun::noteChange($item, ['batch_fields']);
            $item->update(['batch_fields' => [...($item->batch_fields ?? []), 'batch']]);
        }

        return mb_substr($b, 0, 50);
    }

    /** A plain next step for the import error report. */
    private function fixFor(string $msg): string
    {
        $m = mb_strtolower($msg);

        return match (true) {
            str_contains($m, 'locked') || str_contains($m, 'period') => 'Unlock this period in Settings, then upload the file again.',
            str_contains($m, 'date') => 'Check the voucher date in Tally and export again.',
            str_contains($m, 'balance') || str_contains($m, 'debit') => 'Debit and credit of this voucher do not match in the file. Open it in Tally, save it again and export again.',
            str_contains($m, 'ledger') => 'Export Masters + Transactions together from Tally, so every account is in the file.',
            str_contains($m, 'item') => 'Export Masters + Transactions together from Tally, so every stock item is in the file.',
            default => 'Fix this voucher in Tally (or enter it here by hand), then upload the same file again. Nothing is duplicated.',
        };
    }

    private function importVoucher(SimpleXMLElement $v): bool|string
    {
        $tallyType = trim((string) ($v->VOUCHERTYPENAME ?: $v['VCHTYPE']));
        $number = mb_substr(trim((string) $v->VOUCHERNUMBER), 0, 40);
        $guid = trim((string) ($v->GUID ?: $v['REMOTEID']));
        $old = $guid !== '' ? Voucher::where('meta->guid', $guid)->first() : null;
        $why = match (true) {
            strcasecmp((string) $v['ACTION'], 'Delete') === 0 || $this->yes($v, 'ISDELETED') => 'deleted in Tally',
            $this->yes($v, 'ISOPTIONAL') => 'marked Optional in Tally (it does not change Tally\'s balances either). Make it regular in Tally (Ctrl+L) and export again if it is real',
            $this->yes($v, 'ISPOSTDATED') => 'post-dated in Tally, so Tally leaves it out of its reports too',
            ($nonAcc = $this->nonAccounting($tallyType)) !== null => $nonAcc,
            default => null,
        };
        if ($why !== null) {
            // a re-upload also takes out what an earlier upload brought in by mistake
            if ($old && ($old->meta['source'] ?? null) === 'tally') {
                $this->vouchers->delete($old);
                $why .= '. It was in ClearTally from an earlier upload and is now taken out';
            }
            $this->skipNotes[] = "{$tallyType} {$number}: {$why}.";

            return false;
        }
        if ($this->yes($v, 'ISCANCELLED')) {
            if ($old && $old->status !== 'cancelled') {
                $this->vouchers->cancel($old, 'Cancelled in Tally');

                return 'cancelled';
            }

            return $this->importCancelled($v, $tallyType, $number);
        }
        $type = self::TYPE_FROM_TALLY[mb_strtolower($tallyType)] ?? $this->guessType($tallyType);
        if ($old) {
            return false; // same Tally voucher imported before (e.g. from another export)
        }
        $date = $this->date((string) $v->DATE) ?? throw new \RuntimeException('Missing date');
        if ($guid === '' && $number !== '' && Voucher::where('type', $type)->where('number', $number)->where('date', $date)->exists()) {
            return false; // no Tally id in the file: same type, number and date means imported before
        }
        $partyNameRaw = trim((string) $v->PARTYLEDGERNAME);
        $this->ctx = ['type' => $type, 'party' => mb_strtolower($partyNameRaw)];
        // Tally writes empty <ALLLEDGERENTRIES.LIST> / <ACCOUNTINGALLOCATIONS.LIST> tags in stock journals: only lists that name a ledger count
        $named = fn (string $path) => (bool) array_filter($v->xpath($path) ?: [], fn ($e) => trim((string) $e->LEDGERNAME) !== '' && abs($this->amount((string) $e->AMOUNT)) > 0.0001);
        if (! $named('ALLLEDGERENTRIES.LIST') && ! $named('LEDGERENTRIES.LIST') && ! $named('.//ACCOUNTINGALLOCATIONS.LIST')) {
            return $this->importStockOnly($v, $tallyType, $number, $date, $guid);
        }
        if ($number !== '' && Voucher::where('type', $type)->where('number', $number)->exists()) {
            // Tally allows the same number twice (e.g. a Stock Journal 1 and a Journal 1): keep both, mark the second
            $base = $number;
            for ($i = 2; Voucher::where('type', $type)->where('number', $number)->exists(); $i++) {
                $number = mb_substr($base, 0, 34).'-'.$i;
            }
        }

        // ledger entries (both list names are used by Tally depending on voucher mode)
        $entries = [];
        $tax = ['cgst' => 0.0, 'sgst' => 0.0, 'igst' => 0.0, 'cess' => 0.0];
        $lineLedgers = [];
        foreach (array_merge($v->xpath('ALLLEDGERENTRIES.LIST') ?: [], $v->xpath('LEDGERENTRIES.LIST') ?: []) as $e) {
            if (trim((string) $e->LEDGERNAME) === '' && abs($this->amount((string) $e->AMOUNT)) < 0.0001) {
                continue; // empty list Tally writes as a placeholder
            }
            $this->addEntry($entries, $tax, $lineLedgers, (string) $e->LEDGERNAME, $this->amount((string) $e->AMOUNT));
        }

        // inventory lines carry their own sales/purchase ledger in ACCOUNTINGALLOCATIONS
        $lines = [];
        foreach (array_merge($v->xpath('ALLINVENTORYENTRIES.LIST') ?: [], $v->xpath('INVENTORYENTRIES.LIST') ?: []) as $inv) {
            $itemName = trim((string) $inv->STOCKITEMNAME);
            [$qty, $unit] = $this->qty((string) ($inv->BILLEDQTY ?: $inv->ACTUALQTY));
            $item = $itemName === '' ? null : ($this->items[mb_strtolower($itemName)] ?? $this->autoItem($itemName, $unit));
            $value = abs($this->amount((string) $inv->AMOUNT));
            $ledgerId = null;
            foreach ($inv->xpath('ACCOUNTINGALLOCATIONS.LIST') ?: [] as $alloc) {
                if (trim((string) $alloc->LEDGERNAME) === '' && abs($this->amount((string) $alloc->AMOUNT)) < 0.0001) {
                    continue;
                }
                $ledgerId = $this->addEntry($entries, $tax, $lineLedgers, (string) $alloc->LEDGERNAME, $this->amount((string) $alloc->AMOUNT), false);
            }
            $lines[] = [
                'item_id' => $item?->id, 'ledger_id' => $ledgerId, 'description' => $itemName, 'hsn_sac' => $item?->hsn_sac,
                'qty' => abs($qty) ?: 1, 'unit' => $unit ?: null, 'rate' => abs($this->amount((string) $inv->RATE)),
                'taxable_value' => $value, 'gst_rate' => (float) ($item?->gst_rate ?? 0),
                'track_stock' => $item && $item->track_stock,
                'batch_no' => $item ? $this->batchOf($inv, $item) : null,
            ];
        }

        // accounting-only invoices: build lines from the sales/purchase ledgers
        if (! $lines && in_array($type, Voucher::INVOICE_TYPES, true)) {
            foreach ($lineLedgers as $ledgerId => $amount) {
                $lines[] = ['item_id' => null, 'ledger_id' => $ledgerId, 'description' => Ledger::find($ledgerId)->name, 'qty' => 1, 'rate' => $amount, 'taxable_value' => $amount, 'gst_rate' => 0, 'track_stock' => false];
            }
        }

        $taxable = round(array_sum(array_column($lines, 'taxable_value')), 2);
        $totalTax = array_sum($tax);
        foreach ($lines as &$line) {
            // spread the voucher's tax over its lines in proportion to value, for GST reports
            $share = $taxable > 0 ? $line['taxable_value'] / $taxable : 0;
            foreach ($tax as $head => $amt) {
                $line[$head] = round($amt * $share, 2);
            }
            if ($line['gst_rate'] == 0 && $line['taxable_value'] > 0 && $totalTax > 0) {
                $line['gst_rate'] = round(($tax['cgst'] + $tax['sgst'] + $tax['igst']) / $taxable * 100, 2);
            }
            $line['total'] = round($line['taxable_value'] + $line['cgst'] + $line['sgst'] + $line['igst'] + $line['cess'], 2);
        }
        unset($line);

        // a Tally debit note that credits a sales account is a debit note to a customer (extra amount), not a purchase return
        $lineIds = array_filter([...array_keys($lineLedgers), ...array_column($lines, 'ledger_id')]);
        if ($type === 'debit_note' && $lineIds && Ledger::whereIn('id', $lineIds)->where('type', 'sales')->exists()) {
            $type = 'sales_debit_note';
        }
        $partyName = trim((string) $v->PARTYLEDGERNAME);
        $party = $this->ledgers[mb_strtolower($partyName)] ?? null;
        $company = $this->current->require();
        $pos = trim((string) $v->PLACEOFSUPPLY);
        $posCode = array_search(mb_strtolower($pos), array_map('mb_strtolower', IndianStates::STATES), true) ?: ($party?->state_code ?? $company->state_code);
        $partyAmount = $party ? abs(collect($entries)->where('ledger_id', $party->id)->sum(fn ($e) => $e['debit'] - $e['credit'])) : 0;

        $this->vouchers->createRaw([
            'type' => $type,
            'number' => $number,
            'date' => $date,
            'party_ledger_id' => $party?->id,
            'party_name' => $party?->name ?? ($partyName ?: null),
            'party_gstin' => $party?->gstin,
            'place_of_supply' => $posCode,
            'is_inter_state' => $posCode !== $company->state_code,
            'reference_no' => mb_substr(trim((string) $v->REFERENCE), 0, 50) ?: null,
            'narration' => mb_substr(trim((string) $v->NARRATION), 0, 500) ?: null,
            'taxable_amount' => $taxable,
            'subtotal' => $taxable,
            ...array_map(fn ($a) => round($a, 2), $tax),
            'total' => round($partyAmount ?: array_sum(array_column($entries, 'debit')), 2),
            'meta' => ['source' => 'tally', 'tally_type' => $tallyType, 'guid' => $guid ?: null],
        ], $lines, array_values($entries));

        return true;
    }

    /** Adds one Tally ledger line; returns our ledger id. */
    private function addEntry(array &$entries, array &$tax, array &$lineLedgers, string $ledgerName, float $amount, bool $trackLineLedgers = true): int
    {
        $ledger = $this->ledgers[mb_strtolower(trim($ledgerName))] ?? $this->autoLedger(trim($ledgerName), $amount < 0, ! $trackLineLedgers);
        $key = $ledger->id;
        $entries[$key] ??= ['ledger_id' => $ledger->id, 'debit' => 0.0, 'credit' => 0.0];
        $amount < 0 ? $entries[$key]['debit'] += -$amount : $entries[$key]['credit'] += $amount;
        $entries[$key]['debit'] = round($entries[$key]['debit'], 2);
        $entries[$key]['credit'] = round($entries[$key]['credit'], 2);

        if ($ledger->type === 'tax' && $ledger->tax_head) {
            $tax[$ledger->tax_head] += abs($amount);
        } elseif ($trackLineLedgers && in_array($ledger->type, ['sales', 'purchase'], true)) {
            $lineLedgers[$ledger->id] = round(($lineLedgers[$ledger->id] ?? 0) + abs($amount), 2);
        }

        return $ledger->id;
    }

    /**
     * A voucher names a ledger we do not have (Day Book exports carry no masters). Create it in the most
     * likely group from its name and how it is used, and list it so the user can check the group later.
     */
    private function autoLedger(string $name, bool $debit, bool $inItemLine): Ledger
    {
        if ($name === '') {
            throw new \RuntimeException('A ledger line has no ledger name.');
        }
        $n = mb_strtolower($name);
        $type = $this->ctx['type'] ?? 'journal';
        $salesSide = in_array($type, ['sales', 'credit_note'], true);
        $isParty = $n === ($this->ctx['party'] ?? null);
        $has = fn (string $re) => (bool) preg_match($re, $n);

        $code = match (true) {
            $has('/\b([csiu]gst|igst|cgst|sgst|utgst|gst|cess|tds|tcs)\b/') => 'duties_taxes',
            $has('/^cash\b|cash[- ]in[- ]hand|petty cash/') => 'cash_in_hand',
            $has('/credit card|\bod\b|overdraft|\bcc a\/?c/') => 'bank_od',
            $has('/interest/') => $debit ? 'indirect_expenses' : 'indirect_incomes',
            $has('/debit card/') => 'bank_accounts',
            $has('/bank|\b(hdfc|icici|sbi|axis|kotak|canara|pnb|idfc|indusind|federal|rbl|bob)\b/') && ! $has('/charge|interest|commission|fee|loan/') => 'bank_accounts',
            $inItemLine || ($salesSide && ! $isParty && ! $debit && in_array($type, ['sales'], true)) => $salesSide ? 'sales_accounts' : 'purchase_accounts',
            $has('/^sales?\b|sales a\/?c|sales account/') => 'sales_accounts',
            $has('/^purchases?\b|purchase a\/?c|purchase account/') => 'purchase_accounts',
            $has('/round/') => 'indirect_expenses',
            $has('/capital|drawing/') => 'capital',
            $has('/loan/') => 'unsecured_loans',
            $isParty => in_array($type, ['sales', 'receipt', 'credit_note'], true) ? 'sundry_debtors' : 'sundry_creditors',
            $has('/income|received|interest on|discount recei|commission recei/') => 'indirect_incomes',
            $has('/expense|\bexp\b|charges?\b|salary|salaries|wages|rent|fees|hotel|travel|conveyance|misc|software|subscri|internet|telephone|mobile bill|electric|fuel|petrol|repair|advert|marketing|printing|stationery|courier|postage|food|staff|office|insurance|audit|legal|professional|commission|donation|youtube|google|facebook|domain|hosting/') => 'indirect_expenses',
            $type === 'payment' && $debit => 'sundry_creditors',
            $type === 'receipt' && ! $debit => 'sundry_debtors',
            default => 'suspense',
        };
        $group = AccountGroup::where('system_code', $code)->first() ?? $this->groups['suspense a/c'];
        $ledgerType = $this->typeForGroup($group);
        $ledger = Ledger::create([
            'name' => mb_substr($name, 0, 150), 'group_id' => $group->id, 'type' => $ledgerType, 'opening_balance' => 0,
            'tax_head' => $ledgerType === 'tax' ? $this->taxHead($name) : null,
            'tax_side' => $ledgerType === 'tax' ? ($salesSide ? 'output' : 'input') : null,
            'code' => self::AUTO_CODE,
        ]);
        $this->ledgers[$n] = $ledger;
        $this->autoCreated[] = "{$ledger->name} ({$group->name})";
        $this->madeNow[] = ['ledgers', $n];

        return $ledger;
    }

    /** Tally voucher types that never touch the accounts (orders, notes, memorandum…): why we leave them out, or null. */
    private function nonAccounting(string $tallyType): ?string
    {
        $n = mb_strtolower($tallyType);

        return match (true) {
            str_contains($n, 'order') => 'an order in Tally (it does not change any account balance), so not imported as a bill',
            str_contains($n, 'quotation') => 'a quotation in Tally (no effect on accounts), so not imported',
            str_contains($n, 'memorandum') || str_contains($n, 'memo ') => 'a memorandum voucher in Tally (kept out of Tally\'s books), so not imported',
            str_contains($n, 'reversing') => 'a reversing journal in Tally (kept out of Tally\'s books), so not imported',
            str_contains($n, 'delivery note') || str_contains($n, 'receipt note') || str_contains($n, 'rejection') => 'a goods note in Tally (no effect on accounts), so not imported',
            default => null,
        };
    }

    private function guessType(string $name): string
    {
        $n = mb_strtolower($name);
        foreach (self::TYPE_FROM_TALLY as $needle => $type) {
            if (str_contains($n, $needle)) {
                return $type;
            }
        }

        return 'journal';
    }

    // ---------------------------------------------------------------- export

    public function export(string $from, string $to, bool $masters = true, bool $vouchers = true): string
    {
        $company = $this->current->require();
        $w = new \XMLWriter;
        $w->openMemory();
        $w->setIndent(true);
        $w->startDocument('1.0', 'UTF-8');
        $w->startElement('ENVELOPE');
        $w->startElement('HEADER');
        $w->writeElement('TALLYREQUEST', 'Import Data');
        $w->endElement();
        $w->startElement('BODY');
        $w->startElement('IMPORTDATA');
        $w->startElement('REQUESTDESC');
        $w->writeElement('REPORTNAME', 'All Masters');
        $w->startElement('STATICVARIABLES');
        $w->writeElement('SVCURRENTCOMPANY', $company->name);
        $w->endElement();
        $w->endElement();
        $w->startElement('REQUESTDATA');

        if ($masters) {
            $this->exportMasters($w);
        }
        if ($vouchers) {
            $this->exportVouchers($w, $from, $to);
        }

        $w->endElement(); // REQUESTDATA
        $w->endElement(); // IMPORTDATA
        $w->endElement(); // BODY
        $w->endElement(); // ENVELOPE

        return $w->outputMemory();
    }

    private function message(\XMLWriter $w, callable $body): void
    {
        $w->startElement('TALLYMESSAGE');
        $w->writeAttribute('xmlns:UDF', 'TallyUDF');
        $body();
        $w->endElement();
    }

    private function exportMasters(\XMLWriter $w): void
    {
        $groups = AccountGroup::all()->keyBy('id');
        // Tally already has the standard groups; send only the ones the user created
        // (a group brought in from Tally with a reserved name, e.g. "Branch / Divisions", is Tally's own too)
        $own = $groups->whereNull('system_code')->sortBy('id')
            ->reject(fn ($g) => in_array(mb_strtolower($g->name), self::TALLY_RESERVED_GROUPS, true));
        foreach ($own as $g) {
            $this->message($w, function () use ($w, $g, $groups) {
                $w->startElement('GROUP');
                $w->writeAttribute('NAME', $g->name);
                $w->writeAttribute('ACTION', 'Create');
                $w->startElement('NAME.LIST');
                $w->writeElement('NAME', $g->name);
                $w->endElement();
                $w->writeElement('PARENT', isset($groups[$g->parent_id]) ? $this->tallyGroupName($groups[$g->parent_id]) : '');
                $w->endElement();
            });
        }

        foreach (Unit::all() as $u) {
            $this->message($w, function () use ($w, $u) {
                $w->startElement('UNIT');
                $w->writeAttribute('NAME', $u->name);
                $w->writeAttribute('ACTION', 'Create');
                $w->writeElement('NAME', $u->name);
                $w->writeElement('ISSIMPLEUNIT', 'Yes');
                $w->endElement();
            });
        }

        foreach (Ledger::with('group')->get()->reject(fn ($l) => in_array(mb_strtolower($l->name), self::SKIP_LEDGERS, true)) as $l) {
            $this->message($w, function () use ($w, $l) {
                $w->startElement('LEDGER');
                $w->writeAttribute('NAME', $this->tallyLedgerName($l));
                $w->writeAttribute('ACTION', 'Create');
                $w->startElement('NAME.LIST');
                $w->writeElement('NAME', $this->tallyLedgerName($l));
                $w->endElement();
                $w->writeElement('PARENT', $this->tallyGroupName($l->group));
                $w->writeElement('OPENINGBALANCE', $this->tallyAmount((float) $l->opening_balance));
                $w->writeElement('ISBILLWISEON', $l->type === 'party' ? 'Yes' : 'No');
                if ($l->type === 'tax' && $l->tax_head) {
                    $w->writeElement('TAXTYPE', 'GST');
                    $w->writeElement('GSTDUTYHEAD', strtoupper($l->tax_head) === 'CGST' ? 'Central Tax' : (strtoupper($l->tax_head) === 'SGST' ? 'State Tax' : (strtoupper($l->tax_head) === 'IGST' ? 'Integrated Tax' : 'Cess')));
                }
                if ($l->gstin) {
                    $w->writeElement('PARTYGSTIN', $l->gstin);
                    $w->writeElement('GSTREGISTRATIONTYPE', 'Regular');
                }
                if ($l->state_code) {
                    $w->writeElement('LEDSTATENAME', IndianStates::name($l->state_code));
                }
                if ($l->address) {
                    $w->startElement('ADDRESS.LIST');
                    $w->writeElement('ADDRESS', $l->address);
                    $w->endElement();
                }
                foreach (['pincode' => 'PINCODE', 'phone' => 'LEDGERMOBILE', 'email' => 'EMAIL', 'pan' => 'INCOMETAXNUMBER'] as $field => $tag) {
                    if ($l->{$field}) {
                        $w->writeElement($tag, $l->{$field});
                    }
                }
                if ($l->credit_days) {
                    $w->writeElement('BILLCREDITPERIOD', $l->credit_days.' Days');
                }
                $w->endElement();
            });
        }

        $itemGroups = ItemGroup::all()->keyBy('id');
        $sent = [];
        $send = function (ItemGroup $g) use (&$send, &$sent, $w, $itemGroups) {
            if (isset($sent[$g->id])) {
                return;
            }
            $sent[$g->id] = true;
            $parent = $itemGroups[$g->parent_id] ?? null;
            if ($parent) {
                $send($parent); // the group above must be in Tally first
            }
            $this->message($w, function () use ($w, $g, $parent) {
                $w->startElement('STOCKGROUP');
                $w->writeAttribute('NAME', $g->name);
                $w->writeAttribute('ACTION', 'Create');
                $w->startElement('NAME.LIST');
                $w->writeElement('NAME', $g->name);
                $w->endElement();
                $w->writeElement('PARENT', $parent?->name ?? '');
                $w->endElement();
            });
        };
        $itemGroups->each($send);

        foreach (Item::with('unit', 'group')->get() as $i) {
            $this->message($w, function () use ($w, $i) {
                $unit = $i->unit?->name ?? 'Nos';
                $w->startElement('STOCKITEM');
                $w->writeAttribute('NAME', $i->name);
                $w->writeAttribute('ACTION', 'Create');
                $w->startElement('NAME.LIST');
                $w->writeElement('NAME', $i->name);
                $w->endElement();
                $w->writeElement('PARENT', $i->group?->name ?? '');
                $w->writeElement('BASEUNITS', $unit);
                $this->rawElement($w, 'GSTAPPLICABLE', '&#4; Applicable');
                $w->writeElement('OPENINGBALANCE', ((float) $i->opening_qty).' '.$unit);
                $w->writeElement('OPENINGVALUE', $this->tallyAmount((float) $i->opening_value));
                $w->startElement('GSTDETAILS.LIST');
                $w->writeElement('APPLICABLEFROM', Carbon::parse($this->current->require()->books_begin)->format('Ymd'));
                $w->writeElement('HSNCODE', (string) $i->hsn_sac);
                $w->writeElement('TAXABILITY', $i->tax_category === 'taxable' ? 'Taxable' : 'Exempt');
                $w->startElement('STATEWISEDETAILS.LIST');
                $this->rawElement($w, 'STATENAME', '&#4; Any');
                foreach (['Integrated Tax' => 1, 'Central Tax' => 0.5, 'State Tax' => 0.5] as $head => $factor) {
                    $w->startElement('RATEDETAILS.LIST');
                    $w->writeElement('GSTRATEDUTYHEAD', $head);
                    $w->writeElement('GSTRATE', (string) ((float) $i->gst_rate * $factor));
                    $w->endElement();
                }
                $w->endElement();
                $w->endElement();
                $w->endElement();
            });
        }
    }

    private function exportVouchers(\XMLWriter $w, string $from, string $to): void
    {
        $vouchers = Voucher::with('items.item.unit', 'entries.ledger', 'party')->where('status', 'posted')
            ->whereIn('type', array_keys(self::TYPE_TO_TALLY))->whereBetween('date', [$from, $to])->orderBy('date')->orderBy('id')->get();

        foreach ($vouchers as $v) {
            $this->message($w, function () use ($w, $v) {
                $tallyType = self::TYPE_TO_TALLY[$v->type];
                $stockLines = $v->items->filter(fn ($i) => $i->item_id && $i->item?->type === 'goods');
                $fallback = in_array($v->type, ['purchase', 'debit_note'], true) ? 'purchase' : 'sales';
                $lineLedger = fn ($line) => (int) ($line->ledger_id ?: Ledger::where('system_code', $fallback)->value('id'));
                $lineLedgers = $stockLines->map($lineLedger)->filter()->unique()->all();

                $w->startElement('VOUCHER');
                $w->writeAttribute('VCHTYPE', $tallyType);
                $w->writeAttribute('ACTION', 'Create');
                $w->writeAttribute('OBJVIEW', $stockLines->isNotEmpty() ? 'Invoice Voucher View' : 'Accounting Voucher View');
                $w->writeElement('DATE', $v->date->format('Ymd'));
                $w->writeElement('VOUCHERTYPENAME', $tallyType);
                $w->writeElement('VOUCHERNUMBER', $v->number);
                if ($v->party) {
                    $w->writeElement('PARTYLEDGERNAME', $this->tallyLedgerName($v->party));
                }
                if ($v->reference_no) {
                    $w->writeElement('REFERENCE', $v->reference_no);
                }
                if ($v->place_of_supply) {
                    $w->writeElement('PLACEOFSUPPLY', IndianStates::name($v->place_of_supply));
                }
                $w->writeElement('NARRATION', (string) $v->narration);
                $w->writeElement('ISINVOICE', $stockLines->isNotEmpty() ? 'Yes' : 'No');
                $w->writeElement('PERSISTEDVIEW', $stockLines->isNotEmpty() ? 'Invoice Voucher View' : 'Accounting Voucher View');

                foreach ($v->entries as $e) {
                    $signed = (float) $e->debit - (float) $e->credit;
                    // amounts already carried by the stock lines' allocations are not repeated;
                    // only what is left (services, charges on the same ledger) goes in as a ledger line
                    if (in_array((int) $e->ledger_id, $lineLedgers, true)) {
                        $allocated = $stockLines->filter(fn ($line) => $lineLedger($line) === (int) $e->ledger_id)->sum(fn ($line) => (float) $line->taxable_value);
                        $remaining = round(abs($signed) - $allocated, 2);
                        if (abs($remaining) < 0.01) {
                            continue;
                        }
                        $signed = $signed >= 0 ? $remaining : -$remaining;
                    }
                    $w->startElement('ALLLEDGERENTRIES.LIST');
                    $w->writeElement('LEDGERNAME', $this->tallyLedgerName($e->ledger));
                    $w->writeElement('ISDEEMEDPOSITIVE', $signed > 0 ? 'Yes' : 'No');
                    $w->writeElement('ISPARTYLEDGER', $e->ledger_id === $v->party_ledger_id ? 'Yes' : 'No');
                    $w->writeElement('AMOUNT', $this->tallyAmount($signed));
                    $w->endElement();
                }

                $outward = in_array($v->type, ['sales', 'debit_note', 'sales_debit_note'], true);
                foreach ($stockLines as $line) {
                    $unit = $line->unit ?: ($line->item->unit?->name ?? 'Nos');
                    $w->startElement('ALLINVENTORYENTRIES.LIST');
                    $w->writeElement('STOCKITEMNAME', $line->item->name);
                    $w->writeElement('ISDEEMEDPOSITIVE', $outward ? 'No' : 'Yes');
                    $w->writeElement('RATE', number_format((float) $line->rate, 2, '.', '').'/'.$unit);
                    $w->writeElement('AMOUNT', $this->tallyAmount($outward ? -(float) $line->taxable_value : (float) $line->taxable_value));
                    $w->writeElement('ACTUALQTY', ' '.((float) $line->qty).' '.$unit);
                    $w->writeElement('BILLEDQTY', ' '.((float) $line->qty).' '.$unit);
                    $w->startElement('ACCOUNTINGALLOCATIONS.LIST');
                    $w->writeElement('LEDGERNAME', $this->tallyLedgerName(Ledger::find($lineLedger($line))));
                    $w->writeElement('ISDEEMEDPOSITIVE', $outward ? 'No' : 'Yes');
                    $w->writeElement('AMOUNT', $this->tallyAmount($outward ? -(float) $line->taxable_value : (float) $line->taxable_value));
                    $w->endElement();
                    $w->endElement();
                }
                $w->endElement();
            });
        }
    }

    /** Our built-in groups that Tally names differently. */
    private function tallyGroupName(?AccountGroup $g): string
    {
        return $g?->system_code === 'bank_od' ? 'Bank OD A/c' : (string) $g?->name;
    }

    private function tallyLedgerName(?Ledger $l): string
    {
        return $l?->system_code === 'cash' ? 'Cash' : (string) $l?->name;
    }

    /** Tally marks some fixed values with a &#4; prefix that must not be escaped. */
    private function rawElement(\XMLWriter $w, string $tag, string $raw): void
    {
        $w->startElement($tag);
        $w->writeRaw($raw);
        $w->endElement();
    }

    /** Ours: +debit / -credit. Tally: -debit / +credit. */
    private function tallyAmount(float $signedDebit): string
    {
        return number_format(-$signedDebit, 2, '.', '');
    }
}
