<?php

namespace Tests\Feature;

use App\Models\AccountGroup;
use App\Support\Gstin;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/** Progress report (9) point 111: sub-groups under Sundry Debtors / Creditors (Customers, Dealers, a city...). */
class PartySubGroupTest extends TestCase
{
    use RefreshDatabase;

    private string $token;

    private int $companyId;

    private function api(string $method, string $uri, array $data = [])
    {
        return $this->withHeaders(['Authorization' => "Bearer {$this->token}", 'X-Company-Id' => $this->companyId])
            ->json($method, "/api/v1/{$uri}", $data);
    }

    protected function setUp(): void
    {
        parent::setUp();
        $first = '27AAPFU0939F1Z';
        $res = $this->postJson('/api/v1/auth/register', [
            'name' => 'Ravi', 'email' => 'ravi@example.com', 'password' => 'secret123',
            'business_name' => 'Ravi Traders', 'gstin' => $first.Gstin::checkDigit($first),
        ])->assertCreated();
        $this->token = $res->json('token');
        $this->companyId = $res->json('company_id');
    }

    public function test_party_in_a_sub_group_is_listed_by_group_and_side(): void
    {
        $debtors = AccountGroup::withoutGlobalScopes()->where('company_id', $this->companyId)->where('system_code', 'sundry_debtors')->value('id');
        $dealers = $this->api('POST', 'groups', ['name' => 'Dealers', 'parent_id' => $debtors])->assertCreated()->json('id');
        $merta = $this->api('POST', 'groups', ['name' => 'Merta City', 'parent_id' => $dealers])->assertCreated()->json('id');
        $this->api('POST', 'groups', ['name' => 'Dealers', 'parent_id' => $debtors])->assertStatus(422);

        $a = $this->api('POST', 'ledgers', ['name' => 'Shiv Agro', 'type' => 'party', 'party_kind' => 'customer', 'group_id' => $merta, 'opening_balance' => 1000, 'opening_side' => 'dr'])->assertCreated();
        $this->assertSame($merta, $a->json('group_id'));
        $this->api('POST', 'ledgers', ['name' => 'Walk-in Ram', 'type' => 'party', 'party_kind' => 'customer', 'opening_balance' => 200, 'opening_side' => 'dr'])->assertCreated();

        // a supplier sent with a debtors sub-group goes to Sundry Creditors instead
        $s = $this->api('POST', 'ledgers', ['name' => 'BASF', 'type' => 'party', 'party_kind' => 'supplier', 'group_id' => $dealers])->assertCreated();
        $this->assertSame('Sundry Creditors', $s->json('group.name'));

        $list = collect($this->api('GET', 'ledgers', ['type' => 'party'])->json('data'))->keyBy('name');
        $this->assertSame('customer', $list['Shiv Agro']['side']);
        $this->assertSame('supplier', $list['BASF']['side']);

        // only parties in Dealers (and groups under it)
        $this->assertSame(['Shiv Agro'], collect($this->api('GET', 'ledgers', ['type' => 'party', 'group_id' => $dealers])->json('data'))->pluck('name')->all());

        // sundry debtors report says which sub-group each party is in
        $rows = collect($this->api('GET', 'reports/outstanding/receivable')->json())->keyBy('name');
        $this->assertSame('Dealers', $rows['Shiv Agro']['group']);
        $this->assertNull($rows['Walk-in Ram']['group']);

        // edit without a group keeps the party in its sub-group; moving to supplier changes it
        $this->api('PUT', "ledgers/{$a->json('id')}", ['name' => 'Shiv Agro', 'type' => 'party', 'party_kind' => 'customer'])->assertOk()->assertJsonPath('group_id', $merta);
        $this->api('PUT', "ledgers/{$a->json('id')}", ['name' => 'Shiv Agro', 'type' => 'party', 'party_kind' => 'customer', 'group_id' => $dealers])->assertOk()->assertJsonPath('group_id', $dealers);
        $this->api('PUT', "ledgers/{$a->json('id')}", ['name' => 'Shiv Agro', 'type' => 'party', 'party_kind' => 'supplier'])->assertOk()->assertJsonPath('group.name', 'Sundry Creditors');
    }
}
