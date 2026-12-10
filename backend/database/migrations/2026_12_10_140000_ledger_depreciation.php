<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('ledgers', function (Blueprint $table) {
            $table->string('asset_category', 60)->nullable();
            $table->string('dep_method', 3)->nullable(); // wdv | slm
            $table->decimal('dep_rate', 6, 2)->nullable(); // % per year
            $table->date('dep_from')->nullable(); // put to use on
            $table->decimal('residual_value', 15, 2)->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('ledgers', function (Blueprint $table) {
            $table->dropColumn(['asset_category', 'dep_method', 'dep_rate', 'dep_from', 'residual_value']);
        });
    }
};
