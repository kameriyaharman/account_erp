<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Plan prices are before GST ("₹2,499/- + GST"): GST rate and feature list on plans,
 * GST amount and total on subscriptions. Adds the three plans from the user's price list.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('plans', function (Blueprint $t) {
            $t->decimal('gst_rate', 5, 2)->default(18);
            $t->text('features')->nullable(); // one point per line
        });
        Schema::table('subscriptions', function (Blueprint $t) {
            $t->decimal('gst_rate', 5, 2)->default(18);
            $t->decimal('gst_amount', 12, 2)->default(0);
            $t->decimal('total', 12, 2)->nullable(); // amount + GST
        });
        DB::table('subscriptions')->orderBy('id')->each(function ($s) {
            $gst = round((float) $s->amount * 0.18, 2);
            DB::table('subscriptions')->where('id', $s->id)->update(['gst_amount' => $gst, 'total' => round((float) $s->amount + $gst, 2)]);
        });

        $plans = [
            ['ClearTally Basic', 2499, 1, "12 months validity\n1 user\n1 computer at a time\nMaximum 2 companies\nBasic accounting features\nE-Invoice: Not available\nE-Way Bill: Not available"],
            ['ClearTally Professional', 7999, 2, "12 months validity\n3 users\nMaximum 10 companies\nAll professional features\nComplete accounting solution\nAdvanced business reports\nGST features"],
            ['ClearTally Enterprise', 12999, 3, "12 months validity\n10 users\nMaximum 50 companies\nAll professional features\nComplete accounting solution\nAdvanced business reports\nGST features"],
        ];
        foreach ($plans as [$name, $price, $sort, $features]) {
            $q = fn () => DB::table('plans')->whereRaw('lower(name) = ?', [strtolower($name)]);
            if ($q()->exists()) {
                // already added (plan limits migration): fill the feature list if empty
                $q()->where(fn ($w) => $w->whereNull('features')->orWhere('features', ''))->update(['features' => $features]);
            } else {
                DB::table('plans')->insert(['name' => $name, 'price' => $price, 'months' => 12, 'is_active' => true, 'sort' => $sort, 'gst_rate' => 18, 'features' => $features, 'created_at' => now(), 'updated_at' => now()]);
            }
        }
    }

    public function down(): void
    {
        Schema::table('subscriptions', fn (Blueprint $t) => $t->dropColumn(['gst_rate', 'gst_amount', 'total']));
        Schema::table('plans', fn (Blueprint $t) => $t->dropColumn(['gst_rate', 'features']));
    }
};
