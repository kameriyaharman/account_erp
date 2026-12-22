<?php

namespace App\Support;

/** GST Unit Quantity Codes (UQC) as accepted in GSTR-1 and e-invoice. */
class Uqc
{
    public const CODES = [
        'NOS' => 'Numbers', 'PCS' => 'Pieces', 'KGS' => 'Kilograms', 'GMS' => 'Grammes', 'LTR' => 'Litres', 'MLT' => 'Millilitre',
        'MTR' => 'Meters', 'BOX' => 'Box', 'SET' => 'Sets', 'PAC' => 'Packs', 'BAG' => 'Bags', 'BTL' => 'Bottles', 'CTN' => 'Cartons',
        'DOZ' => 'Dozens', 'PRS' => 'Pairs', 'ROL' => 'Rolls', 'UNT' => 'Units', 'QTL' => 'Quintal', 'TON' => 'Tonnes', 'MTS' => 'Metric ton',
        'SQF' => 'Square feet', 'SQM' => 'Square meters', 'SQY' => 'Square yards', 'CMS' => 'Centimeters', 'KME' => 'Kilometre',
        'YDS' => 'Yards', 'CBM' => 'Cubic meters', 'CCM' => 'Cubic centimeters', 'KLR' => 'Kilolitre', 'BAL' => 'Bale', 'BDL' => 'Bundles',
        'BKL' => 'Buckles', 'BOU' => 'Billion of units', 'BUN' => 'Bunches', 'CAN' => 'Cans', 'DRM' => 'Drums', 'GGK' => 'Great gross',
        'GRS' => 'Gross', 'GYD' => 'Gross yards', 'TBS' => 'Tablets', 'TGM' => 'Ten gross', 'THD' => 'Thousands', 'TUB' => 'Tubes',
        'UGS' => 'US gallons', 'OTH' => 'Others',
    ];

    /** Make sure the current company has every UQC as a unit (name = code). Existing units with a UQC are renamed to it. */
    public static function syncUnits(int $companyId): void
    {
        $existing = \DB::table('units')->where('company_id', $companyId)->get();
        foreach (self::CODES as $code => $label) {
            $u = $existing->firstWhere('uqc', $code);
            if ($u && $u->name !== $code && $code !== 'OTH') {
                \DB::table('units')->where('id', $u->id)->update(['name' => $code]);
            } elseif (! $u) {
                \DB::table('units')->insert(['company_id' => $companyId, 'name' => $code, 'uqc' => $code, 'decimals' => in_array($code, ['KGS', 'LTR', 'MTR', 'QTL', 'TON', 'MTS', 'SQF', 'SQM'], true) ? 3 : 0, 'created_at' => now(), 'updated_at' => now()]);
            }
        }
    }
}
