<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // like Tally's "Method of voucher numbering":
        // auto = the series number always, the bill no. cannot be typed;
        // auto_manual = the series number is filled in, but can be changed, and the next bill follows the typed number
        Schema::table('voucher_series', function (Blueprint $table) {
            $table->string('numbering', 12)->default('auto_manual');
        });
    }

    public function down(): void
    {
        Schema::table('voucher_series', fn (Blueprint $t) => $t->dropColumn('numbering'));
    }
};
