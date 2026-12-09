<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class GstinLookupTest extends TestCase
{
    private const GSTIN = '27AAPFU0939F1ZV';

    public function test_offline_lookup_gives_state_and_pan(): void
    {
        $this->getJson('/api/v1/gstin/'.self::GSTIN)->assertOk()
            ->assertJsonPath('valid', true)->assertJsonPath('state_code', '27')
            ->assertJsonPath('pan', 'AAPFU0939F')->assertJsonPath('source', 'offline')->assertJsonPath('legal_name', null);
    }

    public function test_cashfree_lookup_fills_name_and_address(): void
    {
        config(['services.gstin.provider' => 'cashfree', 'services.gstin.cashfree.id' => 'x', 'services.gstin.cashfree.secret' => 'y']);
        Http::fake(['sandbox.cashfree.com/*' => Http::response([
            'GSTIN' => self::GSTIN, 'valid' => true, 'message' => 'GSTIN Exists', 'gst_in_status' => 'Active',
            'legal_name_of_business' => 'SHARMA TRADERS PRIVATE LIMITED', 'trade_name_of_business' => 'SHARMA TRADERS',
            'taxpayer_type' => 'Regular', 'constitution_of_business' => 'Private Limited Company',
            'principal_place_split_address' => ['building_number' => '12', 'street' => 'MG Road', 'location' => 'Camp', 'city' => '', 'district' => 'PUNE', 'state' => 'Maharashtra', 'pincode' => '411001'],
        ])]);

        $this->getJson('/api/v1/gstin/'.self::GSTIN)->assertOk()
            ->assertJsonPath('source', 'cashfree')->assertJsonPath('found', true)
            ->assertJsonPath('legal_name', 'Sharma Traders Private Limited')->assertJsonPath('trade_name', 'Sharma Traders')
            ->assertJsonPath('address', '12, MG Road, Camp')->assertJsonPath('city', 'Pune')->assertJsonPath('pincode', '411001');
    }
}
