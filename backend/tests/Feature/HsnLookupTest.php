<?php

namespace Tests\Feature;

use Tests\TestCase;

class HsnLookupTest extends TestCase
{
    public function test_search_by_code_gives_description_and_rate(): void
    {
        $r = $this->getJson('/api/v1/hsn?q=73239310')->assertOk()->json();
        $this->assertSame('73239310', $r[0]['code']);
        $this->assertStringContainsStringIgnoringCase('pressure cooker', $r[0]['description']);
        $this->assertEquals(18, $r[0]['gst_rate']);
    }

    public function test_search_by_words_and_sac_codes(): void
    {
        $this->assertNotEmpty($this->getJson('/api/v1/hsn?q=pressure cooker')->assertOk()->json());
        $sac = $this->getJson('/api/v1/hsn?q=998314')->assertOk()->json();
        $this->assertSame('service', $sac[0]['type']);
        $this->assertSame([], $this->getJson('/api/v1/hsn?q=a')->json());
    }
}
