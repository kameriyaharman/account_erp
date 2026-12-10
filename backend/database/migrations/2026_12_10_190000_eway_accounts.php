<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // each company's own e-way bill API login (secrets encrypted with APP_KEY)
        Schema::create('eway_accounts', function (Blueprint $table) {
            $table->id();
            $table->foreignId('company_id')->unique()->constrained()->cascadeOnDelete();
            $table->string('provider', 30);
            $table->string('gstin', 15)->nullable();
            $table->text('username')->nullable();
            $table->text('password')->nullable();
            $table->text('client_id')->nullable();
            $table->text('client_secret')->nullable();
            $table->text('extra')->nullable(); // provider-specific settings (base URL, public key …), encrypted json
            $table->text('session')->nullable(); // token / session key, encrypted json
            $table->timestamp('session_expires_at')->nullable();
            $table->timestamp('verified_at')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('eway_accounts');
    }
};
