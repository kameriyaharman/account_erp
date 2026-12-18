<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    // a deleted whole account (master admin) has no single company
    public function up(): void
    {
        Schema::table('data_backups', fn (Blueprint $t) => $t->unsignedBigInteger('company_id')->nullable()->change());
    }

    public function down(): void
    {
        Schema::table('data_backups', fn (Blueprint $t) => $t->unsignedBigInteger('company_id')->nullable(false)->change());
    }
};
