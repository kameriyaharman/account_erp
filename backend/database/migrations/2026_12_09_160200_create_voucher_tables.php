<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('voucher_series', function (Blueprint $table) {
            $table->id();
            $table->foreignId('company_id')->constrained()->cascadeOnDelete();
            $table->string('voucher_type', 20);
            $table->string('prefix', 20);
            $table->date('fy_start');
            $table->unsignedInteger('next_number')->default(1);
            $table->unsignedTinyInteger('pad')->default(4);
            $table->timestamps();
            $table->unique(['company_id', 'voucher_type', 'fy_start']);
        });

        Schema::create('vouchers', function (Blueprint $table) {
            $table->id();
            $table->foreignId('company_id')->constrained()->cascadeOnDelete();
            $table->string('type', 20); // sales, purchase, receipt, payment, contra, journal, credit_note, debit_note
            $table->string('number', 40);
            $table->date('date');
            $table->foreignId('party_ledger_id')->nullable()->constrained('ledgers');
            $table->string('party_name')->nullable();
            $table->string('party_gstin', 15)->nullable();
            $table->char('place_of_supply', 2)->nullable();
            $table->boolean('is_inter_state')->default(false);
            $table->boolean('reverse_charge')->default(false);
            $table->string('reference_no')->nullable(); // supplier invoice no / original invoice no
            $table->date('reference_date')->nullable();
            $table->date('due_date')->nullable();
            $table->text('narration')->nullable();
            $table->decimal('subtotal', 15, 2)->default(0);
            $table->decimal('discount', 15, 2)->default(0);
            $table->decimal('taxable_amount', 15, 2)->default(0);
            $table->decimal('cgst', 15, 2)->default(0);
            $table->decimal('sgst', 15, 2)->default(0);
            $table->decimal('igst', 15, 2)->default(0);
            $table->decimal('cess', 15, 2)->default(0);
            $table->decimal('round_off', 8, 2)->default(0);
            $table->decimal('total', 15, 2)->default(0);
            $table->string('status', 12)->default('posted'); // draft, posted, cancelled
            $table->json('meta')->nullable(); // e-invoice / e-way bill details, terms, etc.
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
            $table->unique(['company_id', 'type', 'number']);
            $table->index(['company_id', 'date']);
            $table->index(['company_id', 'type', 'date']);
        });

        Schema::create('voucher_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('voucher_id')->constrained()->cascadeOnDelete();
            $table->foreignId('item_id')->nullable()->constrained()->nullOnDelete();
            $table->foreignId('ledger_id')->nullable()->constrained('ledgers'); // sales/purchase/expense ledger
            $table->string('description');
            $table->string('hsn_sac', 10)->nullable();
            $table->decimal('qty', 15, 3)->default(1);
            $table->string('unit', 20)->nullable();
            $table->decimal('rate', 15, 2)->default(0);
            $table->decimal('discount_percent', 5, 2)->default(0);
            $table->decimal('discount_amount', 15, 2)->default(0);
            $table->decimal('taxable_value', 15, 2)->default(0);
            $table->string('tax_category', 12)->default('taxable');
            $table->decimal('gst_rate', 5, 2)->default(0);
            $table->decimal('cgst', 15, 2)->default(0);
            $table->decimal('sgst', 15, 2)->default(0);
            $table->decimal('igst', 15, 2)->default(0);
            $table->decimal('cess', 15, 2)->default(0);
            $table->decimal('total', 15, 2)->default(0);
            $table->unsignedSmallInteger('sort')->default(0);
        });

        Schema::create('ledger_entries', function (Blueprint $table) {
            $table->id();
            $table->foreignId('company_id')->constrained()->cascadeOnDelete();
            $table->foreignId('voucher_id')->constrained()->cascadeOnDelete();
            $table->foreignId('ledger_id')->constrained('ledgers');
            $table->date('date');
            $table->decimal('debit', 15, 2)->default(0);
            $table->decimal('credit', 15, 2)->default(0);
            $table->string('narration')->nullable();
            $table->index(['company_id', 'ledger_id', 'date']);
            $table->index(['company_id', 'date']);
        });

        Schema::create('stock_movements', function (Blueprint $table) {
            $table->id();
            $table->foreignId('company_id')->constrained()->cascadeOnDelete();
            $table->foreignId('voucher_id')->constrained()->cascadeOnDelete();
            $table->foreignId('item_id')->constrained();
            $table->date('date');
            $table->decimal('qty_in', 15, 3)->default(0);
            $table->decimal('qty_out', 15, 3)->default(0);
            $table->decimal('rate', 15, 2)->default(0);
            $table->decimal('value', 15, 2)->default(0);
            $table->index(['company_id', 'item_id', 'date']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('stock_movements');
        Schema::dropIfExists('ledger_entries');
        Schema::dropIfExists('voucher_items');
        Schema::dropIfExists('vouchers');
        Schema::dropIfExists('voucher_series');
    }
};
