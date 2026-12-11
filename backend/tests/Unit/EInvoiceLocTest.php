<?php

namespace Tests\Unit;

use App\Services\EInvoiceJson;
use Tests\TestCase;

class EInvoiceLocTest extends TestCase
{
    public function test_location_is_always_3_to_100_letters(): void
    {
        $m = new \ReflectionMethod(EInvoiceJson::class, 'loc');
        $j = app(EInvoiceJson::class);
        $this->assertSame('Pune', $m->invoke($j, 'Pune', null, '27'));
        $this->assertSame('Coimbatore', $m->invoke($j, '', "12, Big Bazaar Street,\nCoimbatore 641001", '33'));
        $this->assertSame('Tamil Nadu', $m->invoke($j, 'NA', '', '33'));
        $this->assertSame('Tamil Nadu', $m->invoke($j, null, '12', '33'));
    }
}
