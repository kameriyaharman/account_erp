<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // usual TDS section when paying this party (e.g. 194C contractor, 194J professional)
        Schema::table('ledgers', function (Blueprint $table) {
            $table->string('tds_section', 10)->nullable()->after('tan');
        });
    }

    public function down(): void
    {
        Schema::table('ledgers', fn (Blueprint $t) => $t->dropColumn('tds_section'));
    }
};
