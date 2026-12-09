<?php

namespace Tests\Unit;

use App\Services\GstCalculator;
use App\Support\Gstin;
use PHPUnit\Framework\TestCase;

class GstCalculatorTest extends TestCase
{
    public function test_intra_state_splits_cgst_and_sgst(): void
    {
        $r = (new GstCalculator)->calculate([['qty' => 2, 'rate' => 500, 'gst_rate' => 18]], false);

        $this->assertSame(1000.0, $r['totals']['taxable_amount']);
        $this->assertSame(90.0, $r['totals']['cgst']);
        $this->assertSame(90.0, $r['totals']['sgst']);
        $this->assertSame(0.0, $r['totals']['igst']);
        $this->assertSame(1180.0, $r['totals']['total']);
    }

    public function test_inter_state_uses_igst_and_rounds_total(): void
    {
        $r = (new GstCalculator)->calculate([['qty' => 3, 'rate' => 99.99, 'gst_rate' => 5, 'discount_percent' => 10]], true);

        // 299.97 - 30.00 discount = 269.97; IGST 13.50; exact 283.47 -> 283
        $this->assertSame(269.97, $r['totals']['taxable_amount']);
        $this->assertSame(13.5, $r['totals']['igst']);
        $this->assertSame(-0.47, $r['totals']['round_off']);
        $this->assertSame(283.0, $r['totals']['total']);
    }

    public function test_tax_inclusive_price_and_exempt_lines(): void
    {
        $r = (new GstCalculator)->calculate([
            ['qty' => 1, 'rate' => 118, 'gst_rate' => 18, 'price_includes_tax' => true],
            ['qty' => 1, 'rate' => 50, 'gst_rate' => 18, 'tax_category' => 'exempt'],
        ], false);

        $this->assertSame(100.0, $r['lines'][0]['taxable_value']);
        $this->assertSame(0.0, $r['lines'][1]['cgst']);
        $this->assertSame(168.0, $r['totals']['total']);
    }

    public function test_gstin_check_digit(): void
    {
        $this->assertTrue(Gstin::isValid('27AAPFU0939F1ZV'));
        $this->assertFalse(Gstin::isValid('27AAPFU0939F1ZA'));
        $this->assertFalse(Gstin::isValid('XYZ'));
    }
}
