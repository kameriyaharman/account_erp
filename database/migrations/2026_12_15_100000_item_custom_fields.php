<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // the business's own fields for an item, e.g. ["Chassis no.", "Battery no."]; filled on each bill line
        Schema::table('items', function (Blueprint $table) {
            $table->json('custom_fields')->nullable()->after('batch_fields');
        });
        // the values typed on the bill line: {"Chassis no.": "MBLHA10...", "Battery no.": "EX123"}
        Schema::table('voucher_items', function (Blueprint $table) {
            $table->json('custom_values')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('voucher_items', fn (Blueprint $t) => $t->dropColumn('custom_values'));
        Schema::table('items', fn (Blueprint $t) => $t->dropColumn('custom_fields'));
    }
};
