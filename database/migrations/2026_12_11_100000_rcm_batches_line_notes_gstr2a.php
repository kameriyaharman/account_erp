<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // RCM: an expense ledger can default its bill lines to reverse charge; each line keeps its own choice
        Schema::table('ledgers', function (Blueprint $table) {
            $table->boolean('rcm')->default(false)->after('gst_type');
        });
        // which tracking fields an item uses: any of batch, lot, mfg, expiry
        Schema::table('items', function (Blueprint $table) {
            $table->json('batch_fields')->nullable()->after('track_stock');
        });
        Schema::table('voucher_items', function (Blueprint $table) {
            $table->boolean('rcm')->default(false)->after('tax_category');
            $table->text('note')->nullable()->after('description');
            $table->string('batch_no', 40)->nullable();
            $table->string('lot_no', 40)->nullable();
            $table->date('mfg_date')->nullable();
            $table->date('exp_date')->nullable();
        });
        Schema::table('stock_movements', function (Blueprint $table) {
            $table->string('batch_no', 40)->nullable();
            $table->string('lot_no', 40)->nullable();
            $table->date('mfg_date')->nullable();
            $table->date('exp_date')->nullable();
        });
        // GSTR-2A / 2B files downloaded from the GST portal and uploaded here, one per month
        Schema::create('gstr2a_imports', function (Blueprint $table) {
            $table->id();
            $table->foreignId('company_id')->constrained()->cascadeOnDelete();
            $table->string('period', 7); // YYYY-MM
            $table->string('kind', 4); // 2A or 2B
            $table->string('file_name')->nullable();
            $table->longText('invoices'); // normalised JSON list
            $table->foreignId('uploaded_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
            $table->unique(['company_id', 'period']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('gstr2a_imports');
        Schema::table('stock_movements', fn (Blueprint $t) => $t->dropColumn(['batch_no', 'lot_no', 'mfg_date', 'exp_date']));
        Schema::table('voucher_items', fn (Blueprint $t) => $t->dropColumn(['rcm', 'note', 'batch_no', 'lot_no', 'mfg_date', 'exp_date']));
        Schema::table('items', fn (Blueprint $t) => $t->dropColumn('batch_fields'));
        Schema::table('ledgers', fn (Blueprint $t) => $t->dropColumn('rcm'));
    }
};
