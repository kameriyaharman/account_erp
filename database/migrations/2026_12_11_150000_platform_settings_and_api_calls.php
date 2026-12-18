<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // settings for the whole ClearTally service (master admin only), e.g. the GSP API key; values are encrypted
        Schema::create('platform_settings', function (Blueprint $table) {
            $table->string('key')->primary();
            $table->text('value')->nullable();
            $table->timestamps();
        });
        // every paid API call (e-way bill / e-invoice), so the master admin sees who used how much
        Schema::create('api_calls', function (Blueprint $table) {
            $table->id();
            $table->foreignId('company_id')->nullable()->constrained()->nullOnDelete();
            $table->unsignedBigInteger('tenant_id')->nullable()->index();
            $table->unsignedBigInteger('user_id')->nullable();
            $table->unsignedBigInteger('voucher_id')->nullable();
            $table->string('provider', 30);
            $table->string('action', 30);
            $table->boolean('ok')->default(false);
            $table->boolean('test')->default(false);
            $table->unsignedSmallInteger('credits')->default(0);
            $table->integer('credits_remaining')->nullable();
            $table->string('ref', 40)->nullable();
            $table->string('message', 500)->nullable();
            $table->timestamp('created_at')->nullable()->index();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('api_calls');
        Schema::dropIfExists('platform_settings');
    }
};
