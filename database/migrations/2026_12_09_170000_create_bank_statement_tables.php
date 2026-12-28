<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('bank_statement_lines', function (Blueprint $table) {
            $table->id();
            $table->foreignId('company_id')->constrained()->cascadeOnDelete();
            $table->foreignId('bank_ledger_id')->constrained('ledgers')->cascadeOnDelete();
            $table->string('batch', 36)->index(); // one upload
            $table->date('date');
            $table->string('description', 500);
            $table->string('reference', 100)->nullable();
            $table->decimal('withdrawal', 15, 2)->default(0);
            $table->decimal('deposit', 15, 2)->default(0);
            $table->decimal('balance', 15, 2)->nullable();
            $table->string('status', 10)->default('pending'); // pending, matched, posted, ignored
            $table->foreignId('suggested_ledger_id')->nullable()->constrained('ledgers')->nullOnDelete();
            $table->string('suggestion_reason', 50)->nullable();
            $table->foreignId('voucher_id')->nullable()->constrained()->nullOnDelete();
            $table->string('hash', 64); // stops the same line being imported twice
            $table->timestamps();
            $table->unique(['company_id', 'bank_ledger_id', 'hash']);
            $table->index(['company_id', 'bank_ledger_id', 'status']);
        });

        // learned "this kind of narration goes to that account" rules
        Schema::create('bank_rules', function (Blueprint $table) {
            $table->id();
            $table->foreignId('company_id')->constrained()->cascadeOnDelete();
            $table->string('pattern', 200);
            $table->foreignId('ledger_id')->constrained('ledgers')->cascadeOnDelete();
            $table->unsignedInteger('hits')->default(1);
            $table->timestamps();
            $table->unique(['company_id', 'pattern']);
        });

        Schema::table('ledger_entries', function (Blueprint $table) {
            $table->date('bank_date')->nullable(); // date the bank cleared it (reconciliation)
        });
    }

    public function down(): void
    {
        Schema::table('ledger_entries', fn (Blueprint $table) => $table->dropColumn('bank_date'));
        Schema::dropIfExists('bank_rules');
        Schema::dropIfExists('bank_statement_lines');
    }
};
