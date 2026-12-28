<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The three plans from the price list, by name (same names as the partner-portal plans):
 * set their limits, add any that are missing. Safe to run on a DB that already has them.
 */
return new class extends Migration
{
    public function up(): void
    {
        $now = now();
        $plans = [
            ['ClearTally Basic', 'Basic', 2499, 1, 2, false, 'basic', 1],
            ['ClearTally Professional', 'Professional', 7999, 3, 10, true, 'all', 2],
            ['ClearTally Enterprise', 'Enterprise', 12999, 10, 50, true, 'all', 3],
        ];
        foreach ($plans as [$name, $short, $price, $users, $companies, $api, $acc, $sort]) {
            $limits = ['users_limit' => $users, 'companies_limit' => $companies, 'einvoice' => $api, 'eway' => $api, 'accounting' => $acc, 'updated_at' => $now];
            $q = fn () => DB::table('plans')->whereRaw('lower(name) = ?', [strtolower($name)]);
            if (! $q()->exists()) {
                // an earlier build seeded the short name
                DB::table('plans')->whereRaw('lower(name) = ?', [strtolower($short)])->where('price', $price)->update(['name' => $name]);
            }
            if ($q()->exists()) {
                $q()->update($limits);
            } else {
                DB::table('plans')->insert($limits + ['name' => $name, 'price' => $price, 'months' => 12, 'is_active' => true, 'sort' => $sort, 'created_at' => $now]);
            }
        }
    }

    public function down(): void {}
};
