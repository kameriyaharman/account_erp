<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Automatic emails (welcome, KYC, payment): the master admin can switch each one off or change its words, and every send is logged. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('email_templates', function (Blueprint $t) {
            $t->string('key', 40)->primary();
            $t->boolean('enabled')->default(true);
            $t->string('subject', 200)->nullable(); // null = use the built-in words
            $t->text('body')->nullable();
            $t->timestamps();
        });
        Schema::create('email_logs', function (Blueprint $t) {
            $t->id();
            $t->string('event', 40)->index();
            $t->string('to', 150);
            $t->string('subject', 200);
            $t->string('status', 10); // sent | failed
            $t->string('provider', 10)->nullable(); // resend | brevo | smtp
            $t->string('provider_id', 100)->nullable();
            $t->string('error', 300)->nullable();
            $t->timestamp('created_at')->nullable()->index();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('email_logs');
        Schema::dropIfExists('email_templates');
    }
};
