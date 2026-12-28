<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    // a customer whose bills are under reverse charge (e.g. a transporter's / GTA's customer pays the GST)
    public function up(): void
    {
        Schema::table('ledgers', fn (Blueprint $t) => $t->boolean('rcm_sales')->default(false)->after('rcm_igst'));
    }

    public function down(): void
    {
        Schema::table('ledgers', fn (Blueprint $t) => $t->dropColumn('rcm_sales'));
    }
};
