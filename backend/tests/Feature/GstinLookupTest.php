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
            ->assertJsonPath('pan', 'AAPFU0939F')->assertJsonPath('source', 'offline')->assertJsonPath('legal_name', null)
            ->assertJsonPath('needs_captcha', true);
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

    private function fakePortal(array $details): void
    {
        Http::fake([
            'services.gst.gov.in/services/searchtp' => Http::response('<html></html>', 200, ['Set-Cookie' => 'CaptchaCookie=abc; Path=/']),
            'services.gst.gov.in/services/captcha*' => Http::response('PNGDATA', 200, ['Content-Type' => 'image/png']),
            'services.gst.gov.in/services/api/search/taxpayerDetails' => Http::response($details),
        ]);
    }

    public function test_free_portal_lookup_with_captcha(): void
    {
        $this->fakePortal(['lgnm' => 'SHARMA TRADERS PRIVATE LIMITED', 'tradeNam' => 'SHARMA TRADERS', 'sts' => 'Active', 'dty' => 'Regular',
            'pradr' => ['addr' => ['bno' => '12', 'st' => 'MG Road', 'loc' => 'Camp', 'dst' => 'Pune', 'pncd' => '411001', 'stcd' => 'Maharashtra']]]);

        $cap = $this->getJson('/api/v1/gstin-captcha')->assertOk()->assertJsonPath('image', 'data:image/png;base64,'.base64_encode('PNGDATA'));

        $this->getJson('/api/v1/gstin/'.self::GSTIN.'?token='.$cap->json('token').'&captcha=123456')->assertOk()
            ->assertJsonPath('source', 'gst_portal')->assertJsonPath('legal_name', 'Sharma Traders Private Limited')
            ->assertJsonPath('address', '12, MG Road, Camp')->assertJsonPath('city', 'Pune')->assertJsonPath('pincode', '411001');

        Http::assertSent(fn ($r) => str_contains($r->url(), 'taxpayerDetails') && $r['captcha'] === '123456' && $r['gstin'] === self::GSTIN);

        // cached: no captcha needed the second time
        $this->getJson('/api/v1/gstin/'.self::GSTIN)->assertJsonPath('legal_name', 'Sharma Traders Private Limited')->assertJsonPath('needs_captcha', false);
    }

    public function test_wrong_captcha_asks_again(): void
    {
        $this->fakePortal(['errorCode' => 'SWEB_9000']);
        $token = $this->getJson('/api/v1/gstin-captcha')->json('token');

        $this->getJson('/api/v1/gstin/'.self::GSTIN.'?token='.$token.'&captcha=000000')->assertOk()
            ->assertJsonPath('needs_captcha', true)->assertJsonPath('error', 'Wrong captcha. Please type the new one.')->assertJsonPath('legal_name', null);
    }
}
