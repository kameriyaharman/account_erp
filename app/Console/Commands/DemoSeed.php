<?php

namespace App\Console\Commands;

use App\Models\Item;
use App\Models\Ledger;
use App\Models\Tenant;
use App\Models\User;
use App\Services\CompanySetupService;
use App\Services\VoucherService;
use App\Support\CurrentCompany;
use App\Support\Gstin;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;

/**
 * Creates a demo account with a realistic trading company and three months of entries.
 * Safe to run on every deploy: does nothing if the demo user already exists.
 */
class DemoSeed extends Command
{
    protected $signature = 'demo:seed {--email=demo@cleartally.in} {--password=Demo@12345}';

    protected $description = 'Create the demo account with sample data';

    public function handle(CompanySetupService $setup, VoucherService $vouchers, CurrentCompany $current): int
    {
        if (User::where('email', $this->option('email'))->exists()) {
            $this->info('Demo account already exists.');

            return self::SUCCESS;
        }

        DB::transaction(function () use ($setup, $vouchers, $current) {
            $gstin = fn (string $state, string $pan) => $state.$pan.'1Z'.Gstin::checkDigit($state.$pan.'1Z');
            $tenant = Tenant::create(['name' => 'Sharma Traders', 'plan' => 'trial', 'trial_ends_at' => now()->addYear()]);
            $user = User::create(['tenant_id' => $tenant->id, 'name' => 'Rahul Sharma', 'email' => $this->option('email'), 'phone' => '9800000000', 'password' => $this->option('password')]);
            Auth::setUser($user);

            $company = $setup->create($user, [
                'name' => 'Sharma Traders', 'legal_name' => 'Sharma Traders', 'gstin' => $gstin('27', 'ABCPS1234K'), 'pan' => 'ABCPS1234K',
                'gst_type' => 'regular', 'state_code' => '27', 'address' => '14, Laxmi Road', 'city' => 'Pune', 'pincode' => '411002',
                'phone' => '9800000000', 'email' => $this->option('email'), 'books_begin' => '2026-04-01',
            ]);
            $current->set($company);

            $bank = Ledger::create(['name' => 'HDFC Bank Current A/c', 'type' => 'bank', 'group_id' => $this->group('bank_accounts'), 'opening_balance' => 250000, 'bank_account_no' => '50200012345678', 'bank_ifsc' => 'HDFC0000123']);
            $cash = Ledger::where('system_code', 'cash')->first();
            $cash->update(['opening_balance' => 20000]);

            $customers = collect([
                ['Gupta General Stores', '27', 'AAKPG1111A', 'Pune', 30],
                ['Mehta Kitchenware', '27', 'AAKPM2222B', 'Mumbai', 15],
                ['Delhi Home Needs', '07', 'AAKPD3333C', 'New Delhi', 30],
                ['Shree Ganesh Traders', '24', 'AAKPS4444D', 'Ahmedabad', 45],
            ])->map(fn ($c) => Ledger::create(['name' => $c[0], 'type' => 'party', 'group_id' => $this->group('sundry_debtors'), 'gstin' => $gstin($c[1], $c[2]), 'state_code' => $c[1], 'city' => $c[3], 'credit_days' => $c[4], 'phone' => '98'.random_int(10000000, 99999999)]));
            $suppliers = collect([
                ['Steelcraft Industries', '27', 'AAKCS5555E', 'Nashik'],
                ['Kaveri Plastics', '29', 'AAKCK6666F', 'Bengaluru'],
            ])->map(fn ($s) => Ledger::create(['name' => $s[0], 'type' => 'party', 'group_id' => $this->group('sundry_creditors'), 'gstin' => $gstin($s[1], $s[2]), 'state_code' => $s[1], 'city' => $s[3], 'credit_days' => 30]));
            $rent = Ledger::create(['name' => 'Shop Rent', 'type' => 'general', 'group_id' => $this->group('indirect_expenses')]);
            $salary = Ledger::create(['name' => 'Staff Salary', 'type' => 'general', 'group_id' => $this->group('indirect_expenses')]);
            $power = Ledger::create(['name' => 'Electricity', 'type' => 'general', 'group_id' => $this->group('indirect_expenses')]);

            $nos = DB::table('units')->where('company_id', $company->id)->where('name', 'NOS')->value('id');
            $set = DB::table('units')->where('company_id', $company->id)->where('name', 'SET')->value('id');
            $items = collect([
                ['Steel Water Bottle 1L', '7323', 18, 450, 280, 120, $nos, 20],
                ['Pressure Cooker 5L', '7615', 18, 2200, 1500, 120, $nos, 8],
                ['Dinner Set 24 pcs', '6911', 12, 3200, 2100, 90, $set, 5],
                ['Plastic Storage Box', '3924', 18, 180, 95, 300, $nos, 50],
                ['Non-stick Tawa', '7323', 18, 650, 410, 60, $nos, 10],
            ])->map(fn ($i) => Item::create(['name' => $i[0], 'type' => 'goods', 'hsn_sac' => $i[1], 'gst_rate' => $i[2], 'sale_price' => $i[3], 'purchase_price' => $i[4], 'opening_qty' => $i[5], 'opening_value' => $i[5] * $i[4], 'unit_id' => $i[6], 'reorder_level' => $i[7]])->refresh());
            Item::create(['name' => 'Home Delivery Charges', 'type' => 'service', 'hsn_sac' => '9965', 'gst_rate' => 18, 'sale_price' => 150, 'track_stock' => false]);
            // capital balances bank + cash + opening stock
            Ledger::where('system_code', 'capital')->update(['opening_balance' => -(250000 + 20000 + $items->sum(fn ($i) => (float) $i->opening_value))]);

            mt_srand(42);
            $stock = $items->mapWithKeys(fn ($i) => [$i->id => (float) $i->opening_qty])->all();
            $start = Carbon::today()->startOfMonth()->subMonths(2);
            for ($day = $start->copy(); $day->lte(Carbon::today()); $day->addDays(2)) {
                $d = $day->toDateString();
                $customer = $customers->random();
                $lines = [];
                foreach ($items->random(mt_rand(1, 3)) as $i) {
                    $qty = min(mt_rand(2, 12), (int) $stock[$i->id] - $i->reorder_level + 2);
                    if ($qty > 0) {
                        $stock[$i->id] -= $qty;
                        $lines[] = ['item_id' => $i->id, 'qty' => $qty, 'rate' => (float) $i->sale_price];
                    }
                }
                if (! $lines) {
                    continue;
                }
                $sale = $vouchers->create(['type' => 'sales', 'date' => $d, 'party_ledger_id' => $customer->id, 'items' => $lines]);

                if (mt_rand(1, 3) === 1) {
                    $vouchers->create(['type' => 'receipt', 'date' => $d, 'from_ledger_id' => $customer->id, 'to_ledger_id' => $bank->id, 'amount' => (float) $sale->total, 'reference_no' => 'NEFT'.mt_rand(100000, 999999)]);
                }
                if ($day->day % 10 === 1) {
                    $supplier = $suppliers->random();
                    $buy = $items->random(2)->map(fn ($i) => ['item_id' => $i->id, 'qty' => mt_rand(20, 60), 'rate' => (float) $i->purchase_price])->values()->all();
                    foreach ($buy as $b) {
                        $stock[$b['item_id']] += $b['qty'];
                    }
                    $purchase = $vouchers->create(['type' => 'purchase', 'date' => $d, 'party_ledger_id' => $supplier->id, 'reference_no' => 'SI/'.mt_rand(1000, 9999), 'items' => $buy]);
                    $vouchers->create(['type' => 'payment', 'date' => $d, 'from_ledger_id' => $bank->id, 'to_ledger_id' => $supplier->id, 'amount' => round((float) $purchase->total * 0.6), 'reference_no' => 'CHQ'.mt_rand(100000, 999999)]);
                }
                if ($day->day <= 2) {
                    $vouchers->create(['type' => 'payment', 'date' => $d, 'from_ledger_id' => $bank->id, 'to_ledger_id' => $rent->id, 'amount' => 25000, 'narration' => 'Shop rent '.$day->format('M Y')]);
                    $vouchers->create(['type' => 'payment', 'date' => $d, 'from_ledger_id' => $cash->id, 'to_ledger_id' => $salary->id, 'amount' => 18000, 'narration' => 'Salary '.$day->format('M Y')]);
                    $vouchers->create(['type' => 'payment', 'date' => $d, 'from_ledger_id' => $cash->id, 'to_ledger_id' => $power->id, 'amount' => mt_rand(2500, 4200)]);
                    $vouchers->create(['type' => 'contra', 'date' => $d, 'from_ledger_id' => $bank->id, 'to_ledger_id' => $cash->id, 'amount' => 20000, 'narration' => 'Cash withdrawn for expenses']);
                }
            }
            $vouchers->create(['type' => 'credit_note', 'date' => Carbon::today()->subDays(5)->toDateString(), 'party_ledger_id' => $customers[0]->id, 'reference_no' => 'Damaged goods', 'items' => [['item_id' => $items[0]->id, 'qty' => 2, 'rate' => 450]]]);
        });

        $this->info('Demo account created: '.$this->option('email'));

        return self::SUCCESS;
    }

    private function group(string $code): int
    {
        return DB::table('account_groups')->where('company_id', app(CurrentCompany::class)->id())->where('system_code', $code)->value('id');
    }
}
