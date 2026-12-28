<?php

namespace App\Support;

use App\Models\Plan;
use App\Models\PlatformSetting;
use App\Models\Subscription;
use App\Models\Tenant;

/**
 * What a customer account's plan allows: the plan in force (last paid subscription), days left,
 * and whether new entries are stopped because the plan or trial has ended.
 */
class PlanAccess
{
    public const LOCK_SETTING = 'lock_expired_accounts';

    public static function plan(Tenant $t): ?Plan
    {
        if (! $t->subscription_ends_at || $t->subscription_ends_at->lt(today())) {
            return null;
        }
        $sub = Subscription::where('tenant_id', $t->id)->where('status', 'active')->latest('id')->first();

        return $sub ? Plan::find($sub->plan_id) : null;
    }

    /** trial | active | expired */
    public static function status(Tenant $t): string
    {
        if ($t->subscription_ends_at) {
            return $t->subscription_ends_at->gte(today()) ? 'active' : 'expired';
        }

        return $t->trial_ends_at && $t->trial_ends_at->lt(now()) ? 'expired' : 'trial';
    }

    public static function endsOn(Tenant $t): ?string
    {
        return $t->subscription_ends_at?->toDateString() ?? $t->trial_ends_at?->toDateString();
    }

    public static function daysLeft(Tenant $t): ?int
    {
        $end = self::endsOn($t);

        return $end ? (int) today()->diffInDays(\Carbon\Carbon::parse($end), false) : null;
    }

    /** New entries stopped: the plan ended and the master admin switched the stop on. */
    public static function readOnly(Tenant $t): bool
    {
        return PlatformSetting::get(self::LOCK_SETTING) === '1' && self::status($t) === 'expired';
    }

    /** A feature the paid plan leaves out (trial and plans without a limit allow everything). */
    public static function allows(Tenant $t, string $feature): bool
    {
        $plan = self::plan($t);

        return ! $plan || (bool) ($plan->{$feature} ?? true);
    }
}
