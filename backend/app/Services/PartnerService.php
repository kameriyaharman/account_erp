<?php

namespace App\Services;

use App\Models\CommissionEntry;
use App\Models\IncentiveProgram;
use App\Models\LegalAcceptance;
use App\Models\LegalDocument;
use App\Models\Partner;
use App\Models\PartnerActivity;
use App\Models\PartnerNotification;
use App\Models\PartnerWithdrawal;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Support\LegalDefaults;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * The partner portal's business rules: settings, commission engine, wallet, withdrawal limit,
 * subscriptions, trial extension, leaderboard, notifications and the activity log.
 */
class PartnerService
{
    public const DEFAULTS = [
        'commission_type' => 'percent',   // percent | fixed, on a new (first) subscription
        'commission_value' => '20',
        'renewal_type' => 'percent',
        'renewal_value' => '10',
        'hold_days' => '7',               // commission becomes available for withdrawal after these days
        'min_withdrawal' => '500',
        'min_plan_amount' => '0',          // eligibility: subscriptions below this earn no commission
        'trial_days' => '14',
        'trial_ext_rule' => 'after_expiry', // after_expiry | anytime
        'support_email' => '',
        'support_phone' => '',
    ];

    public function __construct(private MailService $mail) {}

    // ---------- settings ----------

    public function settings(): array
    {
        $saved = DB::table('partner_settings')->pluck('value', 'key')->all();

        return array_merge(self::DEFAULTS, array_intersect_key($saved, self::DEFAULTS));
    }

    public function setting(string $key): string
    {
        return (string) ($this->settings()[$key] ?? '');
    }

    public function saveSettings(array $values): array
    {
        foreach (array_intersect_key($values, self::DEFAULTS) as $k => $v) {
            DB::table('partner_settings')->updateOrInsert(['key' => $k], ['value' => (string) $v]);
        }

        return $this->settings();
    }

    // ---------- activity log + notifications ----------

    public function log(?Partner $partner, string $action, ?string $details = null, ?int $tenantId = null): void
    {
        $req = request();
        PartnerActivity::create([
            'partner_id' => $partner?->id, 'user_id' => $req?->user()?->id, 'tenant_id' => $tenantId,
            'action' => $action, 'details' => $details,
            'ip' => $req?->ip(), 'user_agent' => substr((string) $req?->userAgent(), 0, 250), 'created_at' => now(),
        ]);
    }

    /**
     * In-portal notification, plus an email when mail is set up. With $mailEvent the email uses that
     * template from Admin > Emails; otherwise the general "partner updates" one.
     */
    public function notify(Partner $partner, string $kind, string $title, ?string $body = null, ?string $mailEvent = null, array $vars = []): void
    {
        $n = PartnerNotification::create(['partner_id' => $partner->id, 'kind' => $kind, 'title' => $title, 'body' => $body]);
        $vars += ['partner_code' => $partner->code, 'title' => $title, 'message' => (string) $body, 'kyc_url' => $this->emails()->url('/partner/kyc'), 'portal_url' => $this->emails()->url('/login')];
        if ($this->emails()->send($mailEvent ?? 'partner_updates', $partner->email, $partner->name, $vars)) {
            $n->update(['emailed' => true]);
        }
    }

    public function emails(): EmailNotifier
    {
        return app(EmailNotifier::class);
    }

    public function mailHtml(string $name, string $title, ?string $body): string
    {
        $b = nl2br(e((string) $body));

        return '<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#0f172a;max-width:560px">'
            .'<p style="font-size:18px;font-weight:700;color:#12245a">ClearTally Partner</p>'
            .'<p>Hello '.e($name).',</p><p style="font-weight:600">'.e($title).'</p><p>'.$b.'</p>'
            .'<p style="color:#64748b;font-size:12px">This is an automatic message from ClearTally.</p></div>';
    }

    // ---------- legal ----------

    /** Current version of each agreement (creates the starting set on first use). */
    public function currentDocuments(): Collection
    {
        if (! LegalDocument::exists()) {
            foreach (LegalDefaults::documents() as $key => [$title, $body]) {
                LegalDocument::create(['key' => $key, 'title' => $title, 'version' => 1, 'body' => $body, 'is_current' => true]);
            }
        }

        return LegalDocument::where('is_current', true)->orderBy('id')->get();
    }

    /** Agreements the partner still has to accept (new ones, or new versions that need fresh acceptance). */
    public function pendingDocuments(Partner $partner): Collection
    {
        $accepted = LegalAcceptance::where('partner_id', $partner->id)->get()->groupBy('doc_key');

        return $this->currentDocuments()->filter(function (LegalDocument $d) use ($accepted) {
            $mine = $accepted[$d->key] ?? collect();
            if ($mine->isEmpty()) {
                return true;
            }

            return $d->needs_fresh_acceptance && ! $mine->contains('version', $d->version);
        })->values();
    }

    public function accept(Partner $partner, Collection $docs): void
    {
        $req = request();
        foreach ($docs as $d) {
            LegalAcceptance::firstOrCreate(['partner_id' => $partner->id, 'legal_document_id' => $d->id], [
                'doc_key' => $d->key, 'version' => $d->version, 'ip' => $req?->ip(),
                'user_agent' => substr((string) $req?->userAgent(), 0, 250), 'accepted_at' => now(),
            ]);
        }
    }

    // ---------- commission engine ----------

    /** [type, value] for a partner and kind (new / renewal): partner-wise value wins over the default. */
    public function rate(Partner $partner, string $kind): array
    {
        $s = $this->settings();
        if ($kind === 'renewal') {
            return [$partner->renewal_type ?: $s['renewal_type'], $partner->renewal_value ?? (float) $s['renewal_value']];
        }

        return [$partner->commission_type ?: $s['commission_type'], $partner->commission_value ?? (float) $s['commission_value']];
    }

    public function commissionFor(Partner $partner, string $kind, float $amount): array
    {
        [$type, $value] = $this->rate($partner, $kind);
        if ($amount < (float) $this->setting('min_plan_amount')) {
            return [0.0, 'Below minimum plan amount'];
        }
        if ($type === 'fixed') {
            return [round(min((float) $value, $amount), 2), '₹'.number_format((float) $value, 2).' fixed'];
        }

        return [round($amount * (float) $value / 100, 2), rtrim(rtrim(number_format((float) $value, 2), '0'), '.').'%'];
    }

    /** Payment received: switch the subscription on, extend the customer's licence and credit the partner. */
    public function activate(Subscription $sub, ?string $paymentRef = null): Subscription
    {
        abort_if($sub->status !== 'pending', 422, 'Only a subscription waiting for payment can be marked as paid.');

        return DB::transaction(function () use ($sub, $paymentRef) {
            $tenant = Tenant::lockForUpdate()->findOrFail($sub->tenant_id);
            $hadPaid = Subscription::where('tenant_id', $tenant->id)->whereIn('status', ['active', 'refunded', 'cancelled'])->whereNotNull('paid_at')->exists();
            $from = $tenant->subscription_ends_at && $tenant->subscription_ends_at->gte(today()) ? $tenant->subscription_ends_at->copy()->addDay() : today();
            $sub->update([
                'status' => 'active', 'kind' => $hadPaid ? 'renewal' : 'new', 'paid_at' => now(), 'payment_ref' => $paymentRef,
                'starts_on' => $from, 'ends_on' => $from->copy()->addMonths($sub->months)->subDay(),
            ]);
            $tenant->update(['plan' => $sub->plan_name, 'subscription_ends_at' => $sub->ends_on, 'status' => $tenant->status === 'cancelled' ? 'active' : $tenant->status]);

            $partner = $sub->partner_id ? Partner::find($sub->partner_id) : null;
            if ($partner) {
                [$amount, $label] = $this->commissionFor($partner, $sub->kind, (float) $sub->amount);
                if ($amount > 0) {
                    CommissionEntry::create([
                        'partner_id' => $partner->id, 'tenant_id' => $tenant->id, 'subscription_id' => $sub->id,
                        'type' => $sub->kind, 'base_amount' => $sub->amount, 'rate_label' => $label, 'amount' => $amount,
                        'status' => 'pending', 'available_on' => today()->addDays((int) $this->setting('hold_days')),
                    ]);
                    $this->notify($partner, 'commission', 'Commission credited: ₹'.number_format($amount, 2),
                        "Customer {$tenant->name} ({$tenant->customer_code}) paid for {$sub->plan_name}. It becomes available for withdrawal after the hold period.");
                }
                $this->log($partner, 'subscription_paid', "{$sub->ref} {$sub->plan_name} ₹{$sub->amount}", $tenant->id);
            }
            $sub = $sub->fresh();
            $this->paymentMails($sub, $tenant, $partner);

            return $sub;
        });
    }

    /** Values for the payment emails of one subscription. */
    public function subscriptionVars(Subscription $sub, Tenant $tenant): array
    {
        return [
            'business' => $tenant->companies()->value('name') ?? $tenant->name, 'customer_code' => $tenant->customer_code,
            'plan' => $sub->plan_name, 'months' => $sub->months, 'ref' => $sub->ref,
            'amount' => EmailNotifier::money($sub->amount), 'gst' => EmailNotifier::money($sub->gst_amount), 'total' => EmailNotifier::money($sub->total ?? $sub->amount),
            'payment_ref' => $sub->rzp_payment_id ?? $sub->payment_ref ?? '-',
            'starts_on' => $sub->starts_on?->format('d-m-Y'), 'ends_on' => $sub->ends_on?->format('d-m-Y'),
            'pay_url' => $sub->pay_token ? $this->emails()->url('/pay/'.$sub->pay_token) : null,
        ];
    }

    /** Receipt to the customer and an alert to the admin once a plan is paid. */
    private function paymentMails(Subscription $sub, Tenant $tenant, ?Partner $partner): void
    {
        $owner = $tenant->users()->orderBy('id')->first();
        $vars = $this->subscriptionVars($sub, $tenant) + ['partner_name' => $partner ? "{$partner->name} ({$partner->code})" : 'None (direct)'];
        $this->emails()->send('payment_received', $owner?->email, $owner?->name, $vars);
        $this->emails()->toAdmin('admin_payment_received', $vars);
    }

    /** Payment link mail to the customer for a subscription waiting for payment. */
    public function mailPaymentLink(Subscription $sub): bool
    {
        $tenant = $sub->tenant;
        $owner = $tenant?->users()->orderBy('id')->first();

        return $owner ? $this->emails()->send('payment_link', $owner->email, $owner->name, $this->subscriptionVars($sub->fresh(), $tenant)) : false;
    }

    /** Cancel or refund a paid subscription: the partner's commission on it is reversed. */
    public function cancel(Subscription $sub, string $status, ?string $note = null): Subscription
    {
        abort_unless(in_array($status, ['cancelled', 'refunded'], true), 422);
        abort_if(in_array($sub->status, ['cancelled', 'refunded'], true), 422, 'This subscription is already closed.');

        return DB::transaction(function () use ($sub, $status, $note) {
            $wasPaid = $sub->status === 'active';
            $sub->update(['status' => $status]);
            if ($wasPaid) {
                $earned = (float) CommissionEntry::where('subscription_id', $sub->id)->sum('amount');
                if ($earned > 0) {
                    CommissionEntry::create([
                        'partner_id' => $sub->partner_id, 'tenant_id' => $sub->tenant_id, 'subscription_id' => $sub->id,
                        'type' => 'reversal', 'amount' => -$earned, 'status' => 'available', 'available_on' => today(),
                        'note' => ucfirst($status).' subscription '.$sub->ref.($note ? ': '.$note : ''), 'created_by' => request()?->user()?->id,
                    ]);
                    if ($p = Partner::find($sub->partner_id)) {
                        $this->notify($p, 'commission', 'Commission reversed: ₹'.number_format($earned, 2), "Subscription {$sub->ref} was {$status}.");
                    }
                }
                $tenant = $sub->tenant;
                $last = Subscription::where('tenant_id', $tenant->id)->where('status', 'active')->max('ends_on');
                $tenant->update(['subscription_ends_at' => $last]);
            }
            $this->log($sub->partner_id ? Partner::find($sub->partner_id) : null, 'subscription_'.$status, $sub->ref.($note ? ': '.$note : ''), $sub->tenant_id);

            return $sub->fresh();
        });
    }

    // ---------- wallet + withdrawals ----------

    /** Pending commission whose hold period is over becomes available. */
    public function settle(?Partner $partner = null): void
    {
        CommissionEntry::where('status', 'pending')->whereDate('available_on', '<=', today())
            ->when($partner, fn ($q) => $q->where('partner_id', $partner->id))
            ->update(['status' => 'available']);
    }

    public function wallet(Partner $partner): array
    {
        $this->settle($partner);
        $e = CommissionEntry::where('partner_id', $partner->id)->get();
        $w = PartnerWithdrawal::where('partner_id', $partner->id)->get();
        $earned = $e->sum('amount');
        $available = $e->where('status', 'available')->whereNull('withdrawal_id')->sum('amount');
        $pending = $e->where('status', 'pending')->sum('amount');
        $inRequests = $w->whereIn('status', ['pending', 'approved', 'processing'])->sum('amount');
        $paid = $w->where('status', 'paid')->sum('amount');

        return [
            'total_earned' => round($earned, 2),
            'available' => round(max(0, $available), 2),
            'pending' => round($pending, 2),
            'in_withdrawal' => round($inRequests, 2),
            'withdrawn' => round($paid, 2),
            'paid' => round($paid, 2),
            'can_withdraw' => $this->withdrawBlock($partner, $available) === null,
            'withdraw_block' => $this->withdrawBlock($partner, $available),
            'next_eligible_on' => $this->nextEligibleDate($partner),
            'min_withdrawal' => (float) $this->setting('min_withdrawal'),
        ];
    }

    private function monthTaken(Partner $partner, ?Carbon $at = null): bool
    {
        return PartnerWithdrawal::where('partner_id', $partner->id)->where('month', ($at ?? now())->format('Y-m'))
            ->where('status', '!=', 'rejected')->exists();
    }

    public function nextEligibleDate(Partner $partner): string
    {
        return $this->monthTaken($partner) ? now()->startOfMonth()->addMonth()->toDateString() : today()->toDateString();
    }

    public function withdrawBlock(Partner $partner, ?float $available = null): ?string
    {
        if (! $partner->isActive()) {
            return 'Your partner account is not active yet.';
        }
        if ($partner->bank_status !== 'verified') {
            return 'Your bank account is not verified yet.';
        }
        if ($this->monthTaken($partner)) {
            return 'You have already asked for a withdrawal this month. Next request from '.Carbon::parse($this->nextEligibleDate($partner))->format('d-m-Y').'.';
        }
        $available ??= (float) CommissionEntry::where('partner_id', $partner->id)->where('status', 'available')->whereNull('withdrawal_id')->sum('amount');
        $min = (float) $this->setting('min_withdrawal');
        if ($available <= 0 || $available < $min) {
            return 'Minimum ₹'.number_format($min, 2).' must be available to withdraw.';
        }

        return null;
    }

    public function requestWithdrawal(Partner $partner): PartnerWithdrawal
    {
        return DB::transaction(function () use ($partner) {
            Partner::whereKey($partner->id)->lockForUpdate()->first();
            $this->settle($partner);
            $block = $this->withdrawBlock($partner);
            abort_if($block !== null, 422, (string) $block);
            $entries = CommissionEntry::where('partner_id', $partner->id)->where('status', 'available')->whereNull('withdrawal_id')->lockForUpdate()->get();
            $w = PartnerWithdrawal::create([
                'partner_id' => $partner->id, 'ref' => 'TMP'.uniqid(), 'month' => now()->format('Y-m'),
                'amount' => round($entries->sum('amount'), 2), 'status' => 'pending', 'requested_at' => now(),
                'bank' => ['holder' => $partner->bank_holder, 'account' => $partner->bank_account_masked, 'ifsc' => $partner->bank_ifsc, 'bank' => $partner->bank_name],
            ]);
            $w->update(['ref' => 'WD'.str_pad((string) $w->id, 6, '0', STR_PAD_LEFT)]);
            CommissionEntry::whereIn('id', $entries->pluck('id'))->update(['withdrawal_id' => $w->id]);
            $this->log($partner, 'withdrawal_requested', $w->ref.' ₹'.$w->amount);
            $this->notify($partner, 'withdrawal', 'Withdrawal request submitted: ₹'.number_format($w->amount, 2), "Reference {$w->ref}. We will update you when it is approved and paid.");

            return $w->fresh();
        });
    }

    public function updateWithdrawal(PartnerWithdrawal $w, string $status, ?string $ref = null, ?string $note = null): PartnerWithdrawal
    {
        $flow = ['pending' => ['approved', 'rejected', 'processing', 'paid'], 'approved' => ['processing', 'paid', 'rejected'], 'processing' => ['paid', 'rejected'], 'paid' => [], 'rejected' => []];
        abort_unless(in_array($status, $flow[$w->status] ?? [], true), 422, "A {$w->status} request cannot be marked {$status}.");
        abort_if($status === 'paid' && ! $ref, 422, 'Enter the payment reference number (UTR).');

        return DB::transaction(function () use ($w, $status, $ref, $note) {
            $w->update(array_filter([
                'status' => $status, 'note' => $note ?? $w->note, 'decided_at' => $w->decided_at ?? now(), 'decided_by' => $w->decided_by ?? request()?->user()?->id,
                'paid_at' => $status === 'paid' ? now() : null, 'payment_ref' => $ref ?? $w->payment_ref,
            ], fn ($v) => $v !== null));
            if ($status === 'rejected') {
                CommissionEntry::where('withdrawal_id', $w->id)->update(['withdrawal_id' => null]); // back to available
            }
            $p = $w->partner;
            $msg = ['approved' => 'Withdrawal approved', 'processing' => 'Withdrawal is being processed', 'paid' => 'Payment completed', 'rejected' => 'Withdrawal rejected'][$status];
            $this->notify($p, 'withdrawal', $msg.': ₹'.number_format($w->amount, 2), "Reference {$w->ref}".($status === 'paid' ? ", payment ref {$w->payment_ref}" : '').($note ? ". Note: {$note}" : '.'));
            $this->log($p, 'withdrawal_'.$status, $w->ref.($ref ? ' UTR '.$ref : ''));

            return $w->fresh();
        });
    }

    // ---------- customers ----------

    public function trialEligibility(Tenant $t): ?string
    {
        if ($t->trial_extended_at) {
            return 'The 3-day extension is already used for this customer.';
        }
        if ($t->subscription_ends_at) {
            return 'This customer already has a paid subscription.';
        }
        if ($this->setting('trial_ext_rule') === 'after_expiry' && $t->trial_ends_at && $t->trial_ends_at->isFuture()) {
            return 'The extension opens after the free trial ends on '.$t->trial_ends_at->format('d-m-Y').'.';
        }

        return null;
    }

    public function extendTrial(Tenant $t, Partner $partner): Tenant
    {
        $why = $this->trialEligibility($t);
        abort_if($why !== null, 422, (string) $why);
        $base = $t->trial_ends_at && $t->trial_ends_at->isFuture() ? $t->trial_ends_at : now();
        $t->update(['trial_ends_at' => $base->copy()->addDays(3)->endOfDay(), 'trial_extended_at' => now(), 'trial_extended_by' => $partner->id]);
        $this->log($partner, 'trial_extended', "{$t->customer_code} {$t->name}: new trial end ".$t->trial_ends_at->format('d-m-Y'), $t->id);
        $this->notify($partner, 'trial', 'Trial extended for '.$t->name, 'New trial end date: '.$t->trial_ends_at->format('d-m-Y').'.');

        return $t->fresh();
    }

    public function customerStatus(Tenant $t): string
    {
        if ($t->status === 'suspended') {
            return 'suspended';
        }
        if ($t->subscription_ends_at) {
            return $t->subscription_ends_at->gte(today()) ? 'active' : 'expired';
        }

        return $t->trial_ends_at && $t->trial_ends_at->isPast() ? 'trial_expired' : 'trial';
    }

    /** What a partner may see about a customer: identity, subscription and renewal only. Never books. */
    public function customerRow(Tenant $t): array
    {
        $owner = $t->relationLoaded('users') ? $t->users->sortBy('id')->first() : $t->users()->orderBy('id')->first();
        $company = $t->relationLoaded('companies') ? $t->companies->sortBy('id')->first() : $t->companies()->orderBy('id')->first();
        $last = $t->relationLoaded('subscriptions') ? $t->subscriptions->sortByDesc('id')->first() : $t->subscriptions()->latest('id')->first();
        $active = $t->relationLoaded('subscriptions') ? $t->subscriptions->where('status', 'active')->sortByDesc('ends_on')->first() : null;

        return [
            'id' => $t->id, 'customer_code' => $t->customer_code, 'company_name' => $company?->name ?? $t->name,
            'owner_name' => $owner?->name, 'email' => $owner?->email, 'mobile' => $owner?->phone, 'gstin' => $company?->gstin,
            'registered_on' => $t->created_at?->toDateString(),
            'plan' => $active?->plan_name ?? ($t->plan === 'trial' ? 'Free trial' : $t->plan),
            'subscription_start' => $active?->starts_on?->toDateString(), 'renewal_date' => $t->subscription_ends_at?->toDateString(),
            'trial_ends_on' => $t->trial_ends_at?->toDateString(), 'trial_extended' => (bool) $t->trial_extended_at,
            'trial_extension_block' => $this->trialEligibility($t),
            'status' => $this->customerStatus($t),
            'pending_subscription' => $last && $last->status === 'pending' ? ['ref' => $last->ref, 'plan' => $last->plan_name, 'amount' => (float) $last->amount, 'gst_amount' => (float) $last->gst_amount, 'total' => (float) ($last->total ?? $last->amount), 'months' => $last->months, 'pay_link' => '/pay/'.$last->pay_token] : null,
            'partner_mapped_at' => $t->partner_mapped_at?->toDateString(),
        ];
    }

    // ---------- sales + leaderboard ----------

    /** Eligible sales (paid subscriptions, less refunds) per partner in a date range. */
    public function salesByPartner(string $from, string $to): Collection
    {
        return Subscription::whereNotNull('partner_id')->where('status', 'active')
            ->whereBetween('paid_at', [Carbon::parse($from)->startOfDay(), Carbon::parse($to)->endOfDay()])
            ->selectRaw('partner_id, sum(amount) as sales, count(*) as licences, count(distinct tenant_id) as customers')
            ->groupBy('partner_id')->get()->keyBy('partner_id');
    }

    public function fyRange(?Carbon $d = null): array
    {
        $d ??= today();
        $y = $d->month >= 4 ? $d->year : $d->year - 1;

        return ["{$y}-04-01", ($y + 1).'-03-31', "FY {$y}-".substr((string) ($y + 1), 2)];
    }

    public function leaderboard(?string $from = null, ?string $to = null): Collection
    {
        [$fyFrom, $fyTo] = $this->fyRange();
        $year = $this->salesByPartner($from ?? $fyFrom, $to ?? $fyTo);
        $month = $this->salesByPartner(today()->startOfMonth()->toDateString(), today()->toDateString());
        $partners = Partner::where('status', 'active')->get(['id', 'name', 'city', 'code', 'photo_path']);

        $rows = $partners->map(fn (Partner $p) => [
            'partner_id' => $p->id, 'name' => $p->name, 'city' => $p->city, 'code' => $p->code, 'has_photo' => (bool) $p->photo_path,
            'annual_sales' => round((float) ($year[$p->id]->sales ?? 0), 2), 'licences' => (int) ($year[$p->id]->licences ?? 0),
            'customers' => (int) ($year[$p->id]->customers ?? 0), 'monthly_sales' => round((float) ($month[$p->id]->sales ?? 0), 2),
        ])->sortByDesc('annual_sales')->values();

        $rank = 0;
        $prev = null;

        return $rows->map(function ($r, $i) use (&$rank, &$prev) {
            if ($r['annual_sales'] !== $prev) {
                $rank = $i + 1;
                $prev = $r['annual_sales'];
            }

            return $r + ['rank' => $rank];
        });
    }

    /** Partner-wise progress against an incentive programme. */
    public function incentiveStandings(IncentiveProgram $p): Collection
    {
        $sales = $this->salesByPartner($p->starts_on->toDateString(), $p->ends_on->toDateString());
        $winners = $p->id ? DB::table('incentive_winners')->where('incentive_program_id', $p->id)->pluck('partner_id')->flip() : collect();

        return Partner::where('status', 'active')->get(['id', 'name', 'city', 'code'])->map(function (Partner $x) use ($sales, $p, $winners) {
            $s = (float) ($sales[$x->id]->sales ?? 0);
            $c = (int) ($sales[$x->id]->customers ?? 0);

            return [
                'partner_id' => $x->id, 'name' => $x->name, 'city' => $x->city, 'code' => $x->code, 'sales' => round($s, 2), 'customers' => $c,
                'progress' => $p->target_amount > 0 ? min(100, round($s * 100 / $p->target_amount, 1)) : 100,
                'eligible' => $s >= $p->target_amount && $c >= $p->min_customers && $s > 0,
                'winner' => isset($winners[$x->id]),
            ];
        })->sortByDesc('sales')->values();
    }
}
