<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('ledgers', function (Blueprint $table) {
            // GST rate for reverse charge on this expense account, used for payment / journal entries (no bill lines)
            $table->decimal('rcm_rate', 5, 2)->nullable()->after('rcm');
            $table->boolean('rcm_igst')->default(false)->after('rcm_rate');
        });
    }

    public function down(): void
    {
        Schema::table('ledgers', function (Blueprint $table) {
            $table->dropColumn(['rcm_rate', 'rcm_igst']);
        });
    }
};
