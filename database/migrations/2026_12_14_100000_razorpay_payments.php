<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/** Online payment of subscriptions through Razorpay, and a payment link per subscription. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('subscriptions', function (Blueprint $t) {
            $t->string('pay_token', 40)->nullable()->unique(); // public payment link /pay/{token}
            $t->string('rzp_order_id', 40)->nullable()->index();
            $t->string('rzp_payment_id', 40)->nullable();
            $t->string('paid_via', 20)->nullable(); // razorpay | manual
        });
        DB::table('subscriptions')->whereNull('pay_token')->orderBy('id')->each(function ($s) {
            DB::table('subscriptions')->where('id', $s->id)->update(['pay_token' => Str::random(32)]);
        });
    }

    public function down(): void
    {
        Schema::table('subscriptions', fn (Blueprint $t) => $t->dropColumn(['pay_token', 'rzp_order_id', 'rzp_payment_id', 'paid_via']));
    }
};
