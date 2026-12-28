<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/** Plan price with GST is now a whole rupee (₹2,948.82 → ₹2,949). Unpaid subscriptions get the new total. */
return new class extends Migration
{
    public function up(): void
    {
        DB::table('subscriptions')->where('status', 'pending')->whereNotNull('total')->orderBy('id')
            ->each(function ($s) {
                $total = round((float) $s->amount + (float) $s->gst_amount, 0, PHP_ROUND_HALF_UP);
                if ((float) $s->total !== $total) {
                    DB::table('subscriptions')->where('id', $s->id)->update(['total' => $total, 'rzp_order_id' => null]); // old Razorpay order had the old amount
                }
            });
    }

    public function down(): void {}
};
