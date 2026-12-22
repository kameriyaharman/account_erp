<?php

namespace App\Services;

/**
 * Pure GST maths for invoice lines. Decides CGST+SGST (intra-state) or IGST (inter-state)
 * and applies rounding per line, then rounds the invoice total to the nearest rupee.
 */
class GstCalculator
{
    /**
     * @param  array<int, array{qty: float|string, rate: float|string, discount_percent?: float|string, gst_rate?: float|string, cess_rate?: float|string, tax_category?: string, price_includes_tax?: bool}>  $lines
     * @return array{lines: array<int, array>, totals: array}
     */
    public function calculate(array $lines, bool $interState, bool $roundTotal = true): array
    {
        $out = [];
        $totals = ['subtotal' => 0.0, 'discount' => 0.0, 'taxable_amount' => 0.0, 'cgst' => 0.0, 'sgst' => 0.0, 'igst' => 0.0, 'cess' => 0.0];

        foreach ($lines as $line) {
            $qty = (float) ($line['qty'] ?? 1);
            $rate = (float) ($line['rate'] ?? 0);
            $discountPct = (float) ($line['discount_percent'] ?? 0);
            $category = $line['tax_category'] ?? 'taxable';
            $taxable = $category === 'taxable';
            // zero-rated (export under LUT): the rate is kept for returns, but no tax is charged
            $zero = $category === 'zero_rated';
            $gstRate = $taxable ? (float) ($line['gst_rate'] ?? 0) : 0.0;
            $cessRate = $taxable ? (float) ($line['cess_rate'] ?? 0) : 0.0;
            $keepRate = $zero ? (float) ($line['gst_rate'] ?? 0) : $gstRate;

            $gross = $this->r($qty * $rate);
            $discount = $this->r($gross * $discountPct / 100);
            $value = $gross - $discount;
            if (! empty($line['price_includes_tax']) && ($gstRate + $cessRate) > 0) {
                $value = $value / (1 + ($gstRate + $cessRate) / 100);
            }
            $value = $this->r($value);
            // the user typed the taxable value and the rate was worked out from it: keep the typed figure
            // when it is within rounding of qty x rate (a rate has only 2 decimals)
            $typed = $line['taxable_override'] ?? null;
            if ($typed !== null && abs($typed - $value) <= max(0.01, abs($qty) * 0.01)) {
                $value = $this->r((float) $typed);
            }

            $cgst = $sgst = $igst = 0.0;
            if ($interState) {
                $igst = $this->r($value * $gstRate / 100);
            } else {
                $cgst = $this->r($value * $gstRate / 200);
                $sgst = $cgst;
            }
            $cess = $this->r($value * $cessRate / 100);

            $out[] = [
                ...$line,
                'qty' => $qty,
                'rate' => $rate,
                'discount_percent' => $discountPct,
                'discount_amount' => $discount,
                'taxable_value' => $value,
                'tax_category' => $category,
                'gst_rate' => $keepRate,
                'cgst' => $cgst,
                'sgst' => $sgst,
                'igst' => $igst,
                'cess' => $cess,
                'total' => $this->r($value + $cgst + $sgst + $igst + $cess),
            ];

            $totals['subtotal'] += $gross;
            $totals['discount'] += $discount;
            $totals['taxable_amount'] += $value;
            $totals['cgst'] += $cgst;
            $totals['sgst'] += $sgst;
            $totals['igst'] += $igst;
            $totals['cess'] += $cess;
        }

        $totals = array_map(fn ($v) => $this->r($v), $totals);
        $exact = $this->r($totals['taxable_amount'] + $totals['cgst'] + $totals['sgst'] + $totals['igst'] + $totals['cess']);
        $total = $roundTotal ? round($exact) : $exact;
        $totals['round_off'] = $this->r($total - $exact);
        $totals['total'] = $this->r($total);

        return ['lines' => $out, 'totals' => $totals];
    }

    private function r(float $value): float
    {
        return round($value + 0.0, 2);
    }
}
