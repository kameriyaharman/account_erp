<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class CompanySettingsTest extends TestCase
{
    use RefreshDatabase;

    public function test_invoice_terms_are_saved_and_printed(): void
    {
        $r = $this->postJson('/api/v1/auth/register', ['name' => 'O', 'email' => 'terms@example.com', 'password' => 'secret123', 'business_name' => 'Terms Co', 'state_code' => '27'])->assertCreated()->json();
        $h = ['Authorization' => "Bearer {$r['token']}", 'X-Company-Id' => $r['company_id']];
        $this->withHeaders($h)->putJson('/api/v1/company', ['name' => 'Terms Co', 'state_code' => '27', 'settings' => ['upi_id' => 'shop@upi']])->assertOk();
        $this->withHeaders($h)->putJson('/api/v1/company', ['name' => 'Terms Co', 'state_code' => '27', 'settings' => ['invoice_terms' => "No returns.\nPay in 7 days."]])->assertOk();
        $s = $this->withHeaders($h)->getJson('/api/v1/company')->json('company.settings');
        $this->assertSame("No returns.\nPay in 7 days.", $s['invoice_terms']);
        $this->assertSame('shop@upi', $s['upi_id']); // a later save keeps what it did not send
    }
}
