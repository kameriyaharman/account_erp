<?php

namespace App\Console\Commands;

use App\Models\Partner;
use App\Models\Tenant;
use App\Services\PartnerService;
use Illuminate\Console\Command;

/**
 * Daily partner jobs: release commission after the hold period, and remind partners about
 * customers whose trial or subscription is ending. Run from the scheduler (schedule:run) once a day.
 */
class PartnerDaily extends Command
{
    protected $signature = 'partners:daily';

    protected $description = 'Release held commission and send trial / renewal reminders to partners';

    public function handle(PartnerService $svc): int
    {
        $svc->settle();
        $sent = 0;
        $tenants = Tenant::whereNotNull('partner_id')->with('partner')->get();
        foreach ($tenants as $t) {
            $p = $t->partner;
            if (! $p instanceof Partner || $p->status !== 'active') {
                continue;
            }
            $msg = null;
            if (! $t->subscription_ends_at && $t->trial_ends_at) {
                $days = (int) today()->diffInDays($t->trial_ends_at->copy()->startOfDay(), false);
                if ($days === 2) {
                    $msg = ['trial', "Trial ending in 2 days: {$t->name}", "Free trial of {$t->customer_code} ends on ".$t->trial_ends_at->format('d-m-Y').'. Help the customer subscribe.'];
                } elseif ($days === -1) {
                    $msg = ['trial', "Trial expired: {$t->name}", "Free trial of {$t->customer_code} ended. You can give a one-time 3-day extension from My Clients."];
                }
            } elseif ($t->subscription_ends_at) {
                $days = (int) today()->diffInDays($t->subscription_ends_at, false);
                if (in_array($days, [30, 15, 7], true)) {
                    $msg = ['renewal', "Renewal due in {$days} days: {$t->name}", "Subscription of {$t->customer_code} ends on ".$t->subscription_ends_at->format('d-m-Y').'. Raise the renewal from Renewal Management.'];
                } elseif ($days === -1) {
                    $msg = ['renewal', "Subscription expired: {$t->name}", "Subscription of {$t->customer_code} ended yesterday."];
                }
            }
            if ($msg) {
                $svc->notify($p, ...$msg);
                $sent++;
            }
        }
        $this->info("Reminders sent: {$sent}");

        return self::SUCCESS;
    }
}
