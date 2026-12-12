<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Lines a user hid from a ledger or register view (Tally "Remove line"). Display only: vouchers are never touched. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('report_removed_lines', function (Blueprint $t) {
            $t->id();
            $t->foreignId('company_id')->constrained()->cascadeOnDelete();
            $t->foreignId('user_id')->constrained()->cascadeOnDelete();
            $t->string('report_key', 60);
            $t->unsignedBigInteger('voucher_id');
            $t->timestamps();
            $t->unique(['company_id', 'user_id', 'report_key', 'voucher_id'], 'report_removed_unique');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('report_removed_lines');
    }
};
