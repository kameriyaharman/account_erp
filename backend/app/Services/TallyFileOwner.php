<?php

namespace App\Services;

use App\Models\Company;
use Illuminate\Validation\ValidationException;
use SimpleXMLElement;

/**
 * Whose books a Tally file holds. Tally writes the company's own GSTIN on every voucher (CMPGSTIN and
 * GSTREGISTRATION) and on its GST registration master (TAXUNIT), and the company name in the file header.
 * A file of another GSTIN is refused, so a wrong file cannot spoil the books.
 */
class TallyFileOwner
{
    private const GSTIN = '/^\d{2}[A-Z0-9]{13}$/';

    /** @param array<string, true> $gstins */
    public function __construct(public ?string $name = null, public array $gstins = []) {}

    /** Reads the company name from the text before the first TALLYMESSAGE. */
    public function readHeader(string $text): void
    {
        if ($this->name === null && preg_match('~<SVCURRENTCOMPANY[^>]*>([^<]+)</SVCURRENTCOMPANY>~', $text, $m)) {
            $this->name = trim(html_entity_decode($m[1], ENT_QUOTES | ENT_XML1, 'UTF-8')) ?: null;
        }
    }

    /** One object of the file (VOUCHER, TAXUNIT, COMPANY...). Party GSTINs are never looked at. */
    public function readNode(SimpleXMLElement $node): void
    {
        $kind = $node->getName();
        if ($kind === 'VOUCHER') {
            $this->addGstin((string) $node->CMPGSTIN);
            $this->addGstin((string) ($node->GSTREGISTRATION['TAXREGISTRATION'] ?? ''));
        } elseif ($kind === 'TAXUNIT') {
            $this->addGstin((string) $node['TAXREGISTRATION']);
        } elseif ($kind === 'COMPANY' && $this->name === null) {
            $this->name = trim((string) $node->{'REMOTECMPINFO.LIST'}->REMOTECMPNAME) ?: null;
        }
    }

    private function addGstin(string $gstin): void
    {
        $gstin = strtoupper(trim($gstin));
        if (preg_match(self::GSTIN, $gstin)) {
            $this->gstins[$gstin] = true;
        }
    }

    /** Stops the import when the file has a GSTIN and it is not this company's. */
    public function ensureSame(Company $company): void
    {
        $own = strtoupper(trim((string) $company->gstin));
        if (! $this->gstins || isset($this->gstins[$own])) {
            return;
        }
        $file = implode(', ', array_keys($this->gstins)).($this->name ? " ({$this->name})" : '');
        throw ValidationException::withMessages(['file' => $own !== ''
            ? "Wrong file: nothing was imported. This file is of GSTIN {$file}, but this company ({$company->name}) has GSTIN {$own}. Please pick the right file, or switch to the right company."
            : "Nothing was imported. This file is of GSTIN {$file}, but this company ({$company->name}) has no GSTIN saved. If this is the right company, add its GSTIN in Settings first and upload again."]);
    }

    /**
     * What the user must confirm before the import, or null when the file is clearly this company's.
     * A file with no GSTIN in it (masters only, old Tally, unregistered business) can only be checked by name.
     */
    public function question(Company $company): ?string
    {
        $others = array_diff(array_keys($this->gstins), [strtoupper(trim((string) $company->gstin))]);
        if ($this->gstins) {
            return $others ? 'This file also has entries of another GSTIN: '.implode(', ', $others)
                .". This company is {$company->gstin}. If you continue, the entries of all these GSTINs come into this company." : null;
        }
        if ($this->name !== null && $this->sameName($this->name, $company->name)) {
            return null;
        }

        return ($this->name !== null
            ? "This file is of \"{$this->name}\" in Tally, but you are in \"{$company->name}\"."
            : "This file does not say which company it is from. You are in \"{$company->name}\".")
            .' There is no GSTIN in the file, so we cannot check it for you.';
    }

    /** "Shree Traders - (24-25)" in Tally is "Shree Traders" here. */
    private function sameName(string $a, string $b): bool
    {
        $plain = fn (string $s) => preg_replace('/[^\p{L}\p{N}]+/u', '', mb_strtolower($s));
        [$a, $b] = [$plain($a), $plain($b)];

        return $a !== '' && $b !== '' && (str_starts_with($a, $b) || str_starts_with($b, $a));
    }
}
