<?php

namespace App\Services;

use App\Models\Company;
use App\Models\Voucher;
use App\Support\IndianStates;
use App\Support\Uqc;

/**
 * Free e-invoice / e-way bill route: builds the JSON that the government portals accept for upload
 * (NIC e-invoice schema 1.1 and the e-way bill bulk format). The business uploads it on the portal,
 * then brings the IRN / QR / e-way bill no. back with readResult().
 */
class EInvoiceJson
{
    private const DOC = ['sales' => 'INV', 'credit_note' => 'CRN', 'debit_note' => 'DBN', 'sales_debit_note' => 'DBN'];

    /** @return array{json: array, problems: string[]} */
    public function einvoice(Company $company, Voucher $v): array
    {
        $v->loadMissing('items', 'party');
        $problems = [];
        if (! isset(self::DOC[$v->type])) {
            $problems[] = 'Only sales invoices, credit notes and debit notes need an e-invoice.';
        }
        $buyerGstin = $v->party_gstin ?: $v->party?->gstin;
        if (! $buyerGstin) {
            $problems[] = 'The customer has no GSTIN. E-invoice is only for B2B bills (customers with GSTIN).';
        }
        if (! $company->gstin) {
            $problems[] = 'Add your GSTIN in Settings.';
        }
        $sellerPin = $this->pin($company->pincode);
        if (! $sellerPin) {
            $problems[] = 'Add your 6-digit PIN code in Settings.';
        }
        $buyerPin = $this->pin($v->party?->pincode);
        if (! $buyerPin) {
            $problems[] = "Add the PIN code of {$v->party?->name} (Customers & Suppliers).";
        }
        if (strlen(trim((string) $company->address)) < 3) {
            $problems[] = 'Add your business address in Settings.';
        }
        if (strlen(trim((string) $v->party?->address)) < 3) {
            $problems[] = "Add the address of {$v->party?->name}.";
        }

        $items = [];
        $othChrg = 0.0;
        $discount = 0.0;
        $n = 0;
        foreach ($v->items as $it) {
            $taxable = (float) $it->taxable_value;
            if ($it->line_kind === 'charge' && ($it->tax_category !== 'taxable' || (float) $it->gst_rate == 0.0)) {
                $taxable < 0 ? $discount += -$taxable : $othChrg += (float) $it->total;

                continue;
            }
            if ($taxable < 0) {
                $problems[] = "\"{$it->description}\" is a discount with GST. Give it as a % discount on the item lines instead.";

                continue;
            }
            $hsn = preg_replace('/\D/', '', (string) $it->hsn_sac);
            if (strlen($hsn) < 4) {
                $problems[] = "Add the HSN/SAC code for \"{$it->description}\".";
            }
            $qty = (float) $it->qty;
            $unitPrice = $it->price_includes_tax && (float) $it->gst_rate > 0 ? (float) $it->rate / (1 + (float) $it->gst_rate / 100) : (float) $it->rate;
            $gross = round($unitPrice * $qty, 2);
            $items[] = [
                'SlNo' => (string) ++$n,
                'PrdDesc' => mb_substr($it->description, 0, 300),
                'IsServc' => str_starts_with($hsn, '99') ? 'Y' : 'N',
                'HsnCd' => $hsn,
                'Qty' => round($qty, 3),
                'FreeQty' => 0,
                'Unit' => $this->unit($it->unit),
                'UnitPrice' => round($unitPrice, 3),
                'TotAmt' => $gross,
                'Discount' => round(max(0, $gross - $taxable), 2),
                'PreTaxVal' => 0,
                'AssAmt' => round($taxable, 2),
                'GstRt' => (float) $it->gst_rate,
                'IgstAmt' => round((float) $it->igst, 2),
                'CgstAmt' => round((float) $it->cgst, 2),
                'SgstAmt' => round((float) $it->sgst, 2),
                'CesRt' => 0,
                'CesAmt' => round((float) $it->cess, 2),
                'CesNonAdvlAmt' => 0,
                'StateCesRt' => 0,
                'StateCesAmt' => 0,
                'StateCesNonAdvlAmt' => 0,
                'OthChrg' => 0,
                'TotItemVal' => round((float) $it->total, 2),
            ];
        }

        $ship = $v->meta['ship_to'] ?? null;
        $pos = $v->place_of_supply ?: $v->party?->state_code ?: $company->state_code;
        $json = [
            'Version' => '1.1',
            'TranDtls' => ['TaxSch' => 'GST', 'SupTyp' => 'B2B', 'RegRev' => $v->reverse_charge ? 'Y' : 'N', 'EcmGstin' => null, 'IgstOnIntra' => 'N'],
            'DocDtls' => ['Typ' => self::DOC[$v->type] ?? 'INV', 'No' => mb_substr($v->number, 0, 16), 'Dt' => $v->date->format('d/m/Y')],
            'SellerDtls' => array_filter([
                'Gstin' => $company->gstin, 'LglNm' => $company->legal_name ?: $company->name, 'TrdNm' => $company->name,
                'Addr1' => $this->addr($company->address), 'Addr2' => $this->addr2($company->address), 'Loc' => $this->loc($company->city, $company->address, $company->state_code),
                'Pin' => $sellerPin, 'Stcd' => $company->state_code ?: ($company->gstin ? substr($company->gstin, 0, 2) : null), 'Ph' => $this->phone($company->phone), 'Em' => $company->email,
            ], fn ($x) => $x !== null && $x !== ''),
            'BuyerDtls' => array_filter([
                'Gstin' => $buyerGstin, 'LglNm' => $v->party_name ?: $v->party?->name, 'TrdNm' => $v->party?->name, 'Pos' => $pos,
                'Addr1' => $this->addr($v->party?->address), 'Addr2' => $this->addr2($v->party?->address), 'Loc' => $this->loc($v->party?->city, $v->party?->address, $v->party?->state_code ?: ($buyerGstin ? substr($buyerGstin, 0, 2) : $pos)),
                'Pin' => $buyerPin, 'Stcd' => $v->party?->state_code ?: ($buyerGstin ? substr($buyerGstin, 0, 2) : $pos),
                'Ph' => $this->phone($v->party?->phone), 'Em' => $v->party?->email,
            ], fn ($x) => $x !== null && $x !== ''),
            'ItemList' => $items,
            'ValDtls' => [
                'AssVal' => round(array_sum(array_column($items, 'AssAmt')), 2),
                'CgstVal' => round(array_sum(array_column($items, 'CgstAmt')), 2),
                'SgstVal' => round(array_sum(array_column($items, 'SgstAmt')), 2),
                'IgstVal' => round(array_sum(array_column($items, 'IgstAmt')), 2),
                'CesVal' => round(array_sum(array_column($items, 'CesAmt')), 2),
                'StCesVal' => 0,
                'Discount' => round($discount, 2),
                'OthChrg' => round($othChrg, 2),
                'RndOffAmt' => round((float) $v->round_off, 2),
                'TotInvVal' => round((float) $v->total, 2),
            ],
        ];
        if ($ship && ($ship['address'] ?? '')) {
            $json['ShipDtls'] = array_filter([
                'Gstin' => ($ship['gstin'] ?? null) ?: null, 'LglNm' => ($ship['name'] ?? null) ?: ($v->party?->name), 'Addr1' => $this->addr($ship['address']),
                'Loc' => $this->loc($ship['city'] ?? null, $ship['address'] ?? null, ($ship['state_code'] ?? null) ?: $pos), 'Pin' => $this->pin($ship['pincode'] ?? null), 'Stcd' => ($ship['state_code'] ?? null) ?: $pos,
            ], fn ($x) => $x !== null && $x !== '');
        }
        $eway = $v->meta['eway'] ?? null;
        if ($eway && (($eway['vehicle_no'] ?? '') || ($eway['transporter_id'] ?? ''))) {
            $json['EwbDtls'] = array_filter([
                'TransId' => $eway['transporter_id'] ?? null, 'TransName' => $eway['transporter'] ?? null,
                'Distance' => (int) ($eway['distance_km'] ?? 0), 'TransMode' => '1', 'VehNo' => $eway['vehicle_no'] ?? null, 'VehType' => 'R',
            ], fn ($x) => $x !== null && $x !== '');
        }

        return ['json' => $json, 'problems' => array_values(array_unique($problems))];
    }

    /** E-way bill bulk upload JSON (ewaybillgst.gov.in → Bulk generation) for bills without e-invoice. */
    public function ewayBill(Company $company, Voucher $v): array
    {
        $e = $this->einvoice($company, $v);
        $j = $e['json'];
        $problems = array_values(array_filter($e['problems'], fn ($p) => ! str_contains($p, 'B2B')));
        $eway = $v->meta['eway'] ?? [];
        if (! ($eway['vehicle_no'] ?? '')) {
            $problems[] = 'Add the vehicle no. (E-way bill / e-invoice section of the bill).';
        }
        // distance 0 = the e-way bill portal works out the PIN-to-PIN distance itself
        $s = $j['SellerDtls'];
        $b = $j['BuyerDtls'];
        // goods go to the ship-to address when there is one ("Bill to - Ship to")
        $to = $j['ShipDtls'] ?? null;
        $bill = [
            'userGstin' => $company->gstin,
            'supplyType' => in_array($v->type, ['purchase', 'debit_note'], true) ? 'I' : 'O',
            'subSupplyType' => 1,
            'docType' => match ($v->type) {
                'delivery_challan' => 'CHL', 'credit_note' => 'CRN', default => 'INV'
            },
            'docNo' => $v->number,
            'docDate' => $v->date->format('d/m/Y'),
            'transType' => $to ? 2 : 1,
            'fromGstin' => $s['Gstin'] ?? 'URP', 'fromTrdName' => $s['TrdNm'] ?? '', 'fromAddr1' => $s['Addr1'] ?? '', 'fromAddr2' => $s['Addr2'] ?? '',
            'fromPlace' => $s['Loc'] ?? '', 'fromPincode' => $s['Pin'] ?? 0, 'fromStateCode' => (int) ($s['Stcd'] ?? 0), 'actualFromStateCode' => (int) ($s['Stcd'] ?? 0),
            'toGstin' => $b['Gstin'] ?? 'URP', 'toTrdName' => $b['TrdNm'] ?? '', 'toAddr1' => $b['Addr1'] ?? '', 'toAddr2' => $b['Addr2'] ?? '',
            'toPlace' => $b['Loc'] ?? '', 'toPincode' => $b['Pin'] ?? 0, 'toStateCode' => (int) ($b['Pos'] ?? 0), 'actualToStateCode' => (int) ($b['Pos'] ?? 0),
            ...($to ? ['toAddr1' => $to['Addr1'] ?? '', 'toAddr2' => $to['Addr2'] ?? '', 'toPlace' => $to['Loc'] ?? '', 'toPincode' => $to['Pin'] ?? 0, 'actualToStateCode' => (int) ($to['Stcd'] ?? $b['Pos'] ?? 0)] : []),
            'totalValue' => $j['ValDtls']['AssVal'], 'cgstValue' => $j['ValDtls']['CgstVal'], 'sgstValue' => $j['ValDtls']['SgstVal'],
            'igstValue' => $j['ValDtls']['IgstVal'], 'cessValue' => $j['ValDtls']['CesVal'], 'OthValue' => $j['ValDtls']['OthChrg'],
            'totInvValue' => $j['ValDtls']['TotInvVal'],
            'transMode' => 1, 'transDistance' => (int) ($eway['distance_km'] ?? 0),
            'transporterName' => $eway['transporter'] ?? '', 'transporterId' => $eway['transporter_id'] ?? '',
            'transDocNo' => $eway['lr_no'] ?? '', 'transDocDate' => '', 'vehicleNo' => strtoupper((string) ($eway['vehicle_no'] ?? '')), 'vehicleType' => 'R',
            'itemList' => array_map(fn ($i) => [
                'itemNo' => (int) $i['SlNo'], 'productName' => mb_substr($i['PrdDesc'], 0, 100), 'productDesc' => mb_substr($i['PrdDesc'], 0, 100),
                'hsnCode' => (int) $i['HsnCd'], 'quantity' => $i['Qty'], 'qtyUnit' => $i['Unit'], 'taxableAmount' => $i['AssAmt'],
                'sgstRate' => $i['SgstAmt'] > 0 ? $i['GstRt'] / 2 : 0, 'cgstRate' => $i['CgstAmt'] > 0 ? $i['GstRt'] / 2 : 0,
                'igstRate' => $i['IgstAmt'] > 0 ? $i['GstRt'] : 0, 'cessRate' => 0,
            ], $j['ItemList']),
        ];

        return ['json' => ['version' => '1.0.0621', 'billLists' => [$bill]], 'problems' => $problems];
    }

    /**
     * Reads what the portal gave back: its JSON response (Irn, AckNo, AckDt, SignedQRCode, EwbNo…) or just the signed QR text.
     *
     * @return array{einvoice?: array, eway?: array}
     */
    public function readResult(string $text): array
    {
        $text = trim($text);
        $data = json_decode($text, true);
        if (! is_array($data)) {
            $data = [];
            if (preg_match('/^[\w-]+\.([\w-]+)\.[\w-]+$/', $text, $m)) {
                $data = ['SignedQRCode' => $text];
            } elseif (preg_match('/\b[0-9a-f]{64}\b/i', $text, $m)) {
                $data = ['Irn' => $m[0]];
            }
        }
        // Accept a wrapper such as {"data": {...}} or a list with one result.
        foreach (['data', 'Data', 'result'] as $k) {
            if (isset($data[$k]) && is_array($data[$k])) {
                $data = $data[$k];
            }
        }
        if (array_is_list($data) && isset($data[0]) && is_array($data[0])) {
            $data = $data[0];
        }
        $get = function (array $keys) use ($data) {
            foreach ($data as $k => $v) {
                if (in_array(strtolower((string) $k), $keys, true) && is_scalar($v) && $v !== '') {
                    return (string) $v;
                }
            }

            return null;
        };

        $qr = $get(['signedqrcode', 'signed_qr', 'qrcode']);
        $irn = $get(['irn']);
        $ackNo = $get(['ackno', 'ack_no']);
        $ackDt = $get(['ackdt', 'ack_date', 'ackdate']);
        if ($qr && ($payload = $this->jwtPayload($qr))) {
            $irn ??= $payload['Irn'] ?? null;
            $ackNo ??= isset($payload['AckNo']) ? (string) $payload['AckNo'] : null;
            $ackDt ??= $payload['AckDt'] ?? null;
        }
        $out = [];
        if ($irn) {
            $out['einvoice'] = ['irn' => strtolower($irn), 'ack_no' => $ackNo, 'ack_date' => $this->date($ackDt), 'signed_qr' => $qr];
        }
        $ewb = $get(['ewbno', 'ewaybillno', 'ewb_no']);
        if ($ewb) {
            $out['eway'] = ['ewb_no' => preg_replace('/\D/', '', $ewb), 'ewb_date' => $this->date($get(['ewbdt', 'ewaybilldate', 'ewb_date'])), 'valid_upto' => $this->date($get(['ewbvalidtill', 'validupto']))];
        }

        return $out;
    }

    private function jwtPayload(string $jwt): ?array
    {
        $parts = explode('.', $jwt);
        if (count($parts) !== 3) {
            return null;
        }
        $json = json_decode((string) base64_decode(strtr($parts[1], '-_', '+/')), true);
        if (isset($json['data']) && is_string($json['data'])) {
            $json = json_decode($json['data'], true);
        }

        return is_array($json) ? $json : null;
    }

    private function date(?string $d): ?string
    {
        if (! $d) {
            return null;
        }
        foreach (['Y-m-d H:i:s', 'd/m/Y h:i:s A', 'd/m/Y H:i:s', 'd/m/Y', 'Y-m-d'] as $f) {
            $c = \DateTime::createFromFormat($f, $d);
            if ($c) {
                return $c->format('Y-m-d');
            }
        }

        return null;
    }

    private function pin(?string $p): ?int
    {
        $p = preg_replace('/\D/', '', (string) $p);

        return strlen($p) === 6 ? (int) $p : null;
    }

    private function phone(?string $p): ?string
    {
        $p = preg_replace('/\D/', '', (string) $p);

        return strlen($p) >= 6 && strlen($p) <= 12 ? $p : null;
    }

    private function addr(?string $a): string
    {
        $a = trim(preg_replace('/\s+/', ' ', (string) $a));

        return mb_substr($a, 0, 100) ?: 'NA';
    }

    /**
     * Location (city): the portal wants 3 to 100 letters. Use the city; if it is empty or too short,
     * the last part of the address that is a place name; else the state name.
     */
    private function loc(?string $city, ?string $address, ?string $stateCode): string
    {
        $city = trim(preg_replace('/\s+/', ' ', (string) $city));
        if (mb_strlen($city) >= 3) {
            return mb_substr($city, 0, 100);
        }
        $parts = array_reverse(array_map('trim', preg_split('/[,\n\r]+/', (string) $address) ?: []));
        foreach ($parts as $part) {
            $part = trim(preg_replace('/\b\d{6}\b|\s+/', ' ', $part));
            if (mb_strlen($part) >= 3 && preg_match('/\p{L}{3}/u', $part) && mb_strlen($part) <= 50) {
                return mb_substr($part, 0, 100);
            }
        }

        return IndianStates::STATES[$stateCode] ?? 'India';
    }

    private function addr2(?string $a): ?string
    {
        $a = trim(preg_replace('/\s+/', ' ', (string) $a));

        return mb_strlen($a) > 100 ? mb_substr($a, 100, 100) : null;
    }

    private function unit(?string $u): string
    {
        $u = strtoupper(trim((string) $u));
        if (isset(Uqc::CODES[$u])) {
            return $u;
        }
        $byLabel = array_search(strtolower($u), array_map('strtolower', Uqc::CODES), true);

        return $byLabel ?: 'OTH';
    }
}
