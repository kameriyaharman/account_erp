<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/** Plan limits (users, companies, e-invoice / e-way bill) and an optional password to open a company. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('plans', function (Blueprint $t) {
            $t->unsignedSmallInteger('users_limit')->nullable();
            $t->unsignedSmallInteger('companies_limit')->nullable();
            $t->boolean('einvoice')->default(true);
            $t->boolean('eway')->default(true);
            $t->string('accounting', 10)->default('all'); // basic | all
        });
        Schema::table('companies', function (Blueprint $t) {
            $t->string('open_password')->nullable();
        });
        // the three plans from the price list, unless plans were set up already
        if (! DB::table('plans')->exists()) {
            $now = now();
            DB::table('plans')->insert([
                ['name' => 'ClearTally Basic', 'price' => 2499, 'months' => 12, 'users_limit' => 1, 'companies_limit' => 2, 'einvoice' => false, 'eway' => false, 'accounting' => 'basic', 'is_active' => true, 'sort' => 1, 'created_at' => $now, 'updated_at' => $now],
                ['name' => 'ClearTally Professional', 'price' => 7999, 'months' => 12, 'users_limit' => 3, 'companies_limit' => 10, 'einvoice' => true, 'eway' => true, 'accounting' => 'all', 'is_active' => true, 'sort' => 2, 'created_at' => $now, 'updated_at' => $now],
                ['name' => 'ClearTally Enterprise', 'price' => 12999, 'months' => 12, 'users_limit' => 10, 'companies_limit' => 50, 'einvoice' => true, 'eway' => true, 'accounting' => 'all', 'is_active' => true, 'sort' => 3, 'created_at' => $now, 'updated_at' => $now],
            ]);
        }
    }

    public function down(): void
    {
        Schema::table('plans', fn (Blueprint $t) => $t->dropColumn(['users_limit', 'companies_limit', 'einvoice', 'eway', 'accounting']));
        Schema::table('companies', fn (Blueprint $t) => $t->dropColumn('open_password'));
    }
};
