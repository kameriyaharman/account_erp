<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('items', function (Blueprint $t) {
            $t->string('alt_unit', 20)->nullable()->after('unit_id');      // e.g. BOX
            $t->decimal('alt_factor', 15, 3)->nullable()->after('alt_unit'); // 1 BOX = alt_factor base units
        });
        Schema::table('voucher_items', function (Blueprint $t) {
            $t->decimal('unit_factor', 15, 3)->default(1)->after('unit'); // base units in one line unit
            $t->boolean('price_includes_tax')->default(false)->after('rate');
        });
        Schema::table('ledgers', function (Blueprint $t) {
            $t->json('ship_to')->nullable()->after('pincode');
        });
    }

    public function down(): void
    {
        Schema::table('items', fn (Blueprint $t) => $t->dropColumn(['alt_unit', 'alt_factor']));
        Schema::table('voucher_items', fn (Blueprint $t) => $t->dropColumn(['unit_factor', 'price_includes_tax']));
        Schema::table('ledgers', fn (Blueprint $t) => $t->dropColumn('ship_to'));
    }
};
