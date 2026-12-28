<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // more than one numbering series per voucher type (e.g. "Retail" and "Export" invoices)
        Schema::table('voucher_series', function (Blueprint $table) {
            $table->string('name', 30)->default('Main')->after('voucher_type');
            $table->boolean('include_fy')->default(true)->after('prefix');
        });
        Schema::table('voucher_series', function (Blueprint $table) {
            // add the new index first: MySQL needs an index on company_id for the foreign key
            $table->unique(['company_id', 'voucher_type', 'fy_start', 'name']);
            $table->dropUnique(['company_id', 'voucher_type', 'fy_start']);
        });
        Schema::table('vouchers', function (Blueprint $table) {
            $table->string('series', 30)->nullable()->after('number');
        });
        // "item" lines, or "charge" lines such as freight, packing or a bill discount
        Schema::table('voucher_items', function (Blueprint $table) {
            $table->string('line_kind', 10)->default('item')->after('voucher_id');
        });
    }

    public function down(): void
    {
        Schema::table('voucher_items', fn (Blueprint $t) => $t->dropColumn('line_kind'));
        Schema::table('vouchers', fn (Blueprint $t) => $t->dropColumn('series'));
        Schema::table('voucher_series', function (Blueprint $table) {
            $table->unique(['company_id', 'voucher_type', 'fy_start']);
            $table->dropUnique(['company_id', 'voucher_type', 'fy_start', 'name']);
        });
        Schema::table('voucher_series', fn (Blueprint $t) => $t->dropColumn(['name', 'include_fy']));
    }
};
