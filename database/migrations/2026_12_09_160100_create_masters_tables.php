<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('account_groups', function (Blueprint $table) {
            $table->id();
            $table->foreignId('company_id')->constrained()->cascadeOnDelete();
            $table->foreignId('parent_id')->nullable()->constrained('account_groups')->nullOnDelete();
            $table->string('name');
            $table->string('nature', 10); // asset, liability, income, expense
            $table->boolean('affects_gross_profit')->default(false);
            $table->string('system_code')->nullable(); // set for built-in groups
            $table->unsignedSmallInteger('sort')->default(0);
            $table->timestamps();
            $table->unique(['company_id', 'name']);
            $table->index(['company_id', 'system_code']);
        });

        Schema::create('ledgers', function (Blueprint $table) {
            $table->id();
            $table->foreignId('company_id')->constrained()->cascadeOnDelete();
            $table->foreignId('group_id')->constrained('account_groups');
            $table->string('name');
            $table->string('code')->nullable();
            $table->string('type', 20)->default('general'); // party, bank, cash, tax, sales, purchase, general
            $table->string('tax_head', 10)->nullable(); // cgst, sgst, igst, cess (for tax ledgers)
            $table->string('tax_side', 10)->nullable(); // output, input
            $table->decimal('opening_balance', 15, 2)->default(0); // +ve = Dr, -ve = Cr
            // party details
            $table->string('gstin', 15)->nullable();
            $table->string('gst_type')->nullable(); // regular, composition, unregistered, consumer, sez, overseas
            $table->char('state_code', 2)->nullable();
            $table->string('pan', 10)->nullable();
            $table->string('address')->nullable();
            $table->string('city')->nullable();
            $table->string('pincode', 10)->nullable();
            $table->string('phone', 20)->nullable();
            $table->string('email')->nullable();
            $table->unsignedSmallInteger('credit_days')->nullable();
            $table->decimal('credit_limit', 15, 2)->nullable();
            $table->boolean('is_msme')->default(false);
            // bank details
            $table->string('bank_account_no')->nullable();
            $table->string('bank_ifsc', 11)->nullable();
            $table->string('system_code')->nullable();
            $table->boolean('is_active')->default(true);
            $table->timestamps();
            $table->unique(['company_id', 'name']);
            $table->index(['company_id', 'type']);
            $table->index(['company_id', 'system_code']);
        });

        Schema::create('units', function (Blueprint $table) {
            $table->id();
            $table->foreignId('company_id')->constrained()->cascadeOnDelete();
            $table->string('name', 20);
            $table->string('uqc', 10)->nullable(); // GST unit quantity code e.g. NOS, KGS
            $table->unsignedTinyInteger('decimals')->default(0);
            $table->timestamps();
            $table->unique(['company_id', 'name']);
        });

        Schema::create('items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('company_id')->constrained()->cascadeOnDelete();
            $table->string('name');
            $table->string('sku')->nullable();
            $table->string('type', 10)->default('goods'); // goods, service
            $table->string('hsn_sac', 10)->nullable();
            $table->foreignId('unit_id')->nullable()->constrained()->nullOnDelete();
            $table->decimal('gst_rate', 5, 2)->default(0);
            $table->decimal('cess_rate', 5, 2)->default(0);
            $table->string('tax_category', 12)->default('taxable'); // taxable, exempt, nil, non_gst
            $table->decimal('sale_price', 15, 2)->default(0);
            $table->decimal('purchase_price', 15, 2)->default(0);
            $table->boolean('price_includes_tax')->default(false);
            $table->decimal('opening_qty', 15, 3)->default(0);
            $table->decimal('opening_value', 15, 2)->default(0);
            $table->decimal('reorder_level', 15, 3)->nullable();
            $table->string('barcode')->nullable();
            $table->boolean('track_stock')->default(true);
            $table->boolean('is_active')->default(true);
            $table->timestamps();
            $table->unique(['company_id', 'name']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('items');
        Schema::dropIfExists('units');
        Schema::dropIfExists('ledgers');
        Schema::dropIfExists('account_groups');
    }
};
