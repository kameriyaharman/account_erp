<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** Each data import (Tally / BUSY file) is one run; what it made carries the run id, so a wrong import can be undone once. */
    private const TAGGED = ['vouchers', 'ledgers', 'items', 'units', 'account_groups'];

    public function up(): void
    {
        Schema::create('import_runs', function (Blueprint $t) {
            $t->id();
            $t->foreignId('company_id')->constrained()->cascadeOnDelete();
            $t->unsignedBigInteger('user_id')->nullable();
            $t->string('source', 20)->default('tally');
            $t->string('file_name', 200)->nullable();
            $t->string('upload_id', 40)->nullable();
            $t->date('books_begin_before')->nullable();
            $t->json('counts')->nullable();
            $t->longText('before')->nullable(); // JSON: old values of accounts the import changed (opening balance, GSTIN...)
            $t->timestamp('finished_at')->nullable();
            $t->timestamp('undone_at')->nullable();
            $t->unsignedBigInteger('undone_by')->nullable();
            $t->timestamps();
            $t->index(['company_id', 'created_at']);
        });
        foreach (self::TAGGED as $table) {
            Schema::table($table, function (Blueprint $t) {
                $t->unsignedBigInteger('import_run_id')->nullable();
                $t->index('import_run_id');
            });
        }
    }

    public function down(): void
    {
        foreach (self::TAGGED as $table) {
            Schema::table($table, function (Blueprint $t) {
                $t->dropIndex(['import_run_id']);
                $t->dropColumn('import_run_id');
            });
        }
        Schema::dropIfExists('import_runs');
    }
};
