<?php

namespace Tests\Unit;

use App\Support\AmountInWords;
use PHPUnit\Framework\TestCase;

class AmountInWordsTest extends TestCase
{
    public function test_indian_number_words(): void
    {
        $this->assertSame('Rupees One Lakh Twenty Five Thousand Four Hundred Thirty and Fifty Paise Only', AmountInWords::rupees(125430.50));
        $this->assertSame('Rupees Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine Only', AmountInWords::rupees(123456789));
        $this->assertSame('Rupees Zero Only', AmountInWords::rupees(0));
    }
}
