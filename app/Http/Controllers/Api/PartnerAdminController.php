<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\CommissionEntry;
use App\Models\IncentiveProgram;
use App\Models\IncentiveWinner;
use App\Models\LegalAcceptance;
use App\Models\LegalDocument;
use App\Models\Partner;
use App\Models\PartnerActivity;
use App\Models\PartnerWithdrawal;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\SupportTicket;
use App\Models\Tenant;
use App\Services\PartnerReports;
use App\Services\PartnerService;
use App\Support\IndianStates;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/** Master admin side of the partner portal. Every action is logged in partner_activities. */
class PartnerAdminController extends Controller
{
    public function __construct(private PartnerService $svc) {}

    private function guard(Request $request): void
    {
        abort_unless($request->user()?->is_super_admin, 403, 'Only the master admin can open this.');
        abort_if(str_starts_with((string) $request->user()->currentAccessToken()?->name, 'admin-view:'), 403);
    }

    // ---------- partners ----------

    public function partners(Request $request)
    {
        $this->guard($request);
        $this->svc->settle();
        $clients = Tenant::whereNotNull('partner_id')->selectRaw('partner_id, count(*) as n')->groupBy('partner_id')->pluck('n', 'partner_id');
        [$from, $to] = $this->svc->fyRange();
        $sales = $this->svc->salesByPartner($from, $to);
        $earned = CommissionEntry::selectRaw('partner_id, sum(amount) as s')->groupBy('partner_id')->pluck('s', 'partner_id');
        $pendingW = PartnerWithdrawal::whereIn('status', ['pending', 'approved', 'processing'])->count();

        return [
            'partners' => Partner::orderByDesc('id')->get()->map(fn ($p) => $p->toArray() + [
                'state_name' => IndianStates::name((string) $p->state_code), 'clients' => (int) ($clients[$p->id] ?? 0),
                'fy_sales' => round((float) ($sales[$p->id]->sales ?? 0), 2), 'earned' => round((float) ($earned[$p->id] ?? 0), 2),
            ]),
            'counts' => [
                'total' => Partner::count(), 'active' => Partner::where('status', 'active')->count(),
                'kyc_waiting' => Partner::where('kyc_status', 'submitted')->count(), 'bank_waiting' => Partner::where('bank_status', 'submitted')->count(),
                'withdrawals_open' => $pendingW, 'tickets_open' => SupportTicket::where('status', 'open')->count(),
                'subscriptions_pending' => Subscription::where('status', 'pending')->count(),
            ],
        ];
    }

    public function partner(Request $request, Partner $partner)
    {
        $this->guard($request);
        $tenants = Tenant::where('partner_id', $partner->id)->with(['users', 'companies', 'subscriptions'])->orderByDesc('id')->get();

        return [
            'partner' => $partner->toArray() + ['state_name' => IndianStates::name((string) $partner->state_code), 'bank_account_full' => $partner->bank_account, 'pan_full' => $partner->pan],
            'wallet' => $this->svc->wallet($partner),
            'rates' => ['new' => $this->svc->rate($partner, 'new'), 'renewal' => $this->svc->rate($partner, 'renewal')],
            'clients' => $tenants->map(fn ($t) => $this->svc->customerRow($t)),
            'withdrawals' => PartnerWithdrawal::where('partner_id', $partner->id)->orderByDesc('id')->get(),
            'commissions' => CommissionEntry::where('partner_id', $partner->id)->with('tenant:id,name,customer_code')->orderByDesc('id')->limit(200)->get(),
            'acceptances' => LegalAcceptance::where('partner_id', $partner->id)->orderByDesc('accepted_at')->get(),
            'activity' => PartnerActivity::where('partner_id', $partner->id)->latest('id')->limit(100)->get(),
            'leaderboard' => $this->svc->leaderboard()->firstWhere('partner_id', $partner->id),
        ];
    }

    public function file(Request $request, Partner $partner, string $kind)
    {
        $this->guard($request);

        return PartnerPortalController::streamFile($partner, $kind);
    }

    public function updatePartner(Request $request, Partner $partner)
    {
        $this->guard($request);
        $data = $request->validate([
            'status' => 'sometimes|in:pending,active,inactive,suspended',
            'commission_type' => 'sometimes|nullable|in:percent,fixed',
            'commission_value' => 'sometimes|nullable|numeric|min:0',
            'renewal_type' => 'sometimes|nullable|in:percent,fixed',
            'renewal_value' => 'sometimes|nullable|numeric|min:0',
            'reason' => 'nullable|string|max:300',
        ]);
        if (($data['status'] ?? null) === 'active') {
            abort_unless($partner->kyc_status === 'approved', 422, 'Approve the KYC first. A partner can be activated only after KYC approval.');
        }
        $reason = $data['reason'] ?? null;
        unset($data['reason']);
        $before = $partner->only(array_keys($data));
        $partner->update($data);
        $changes = collect($data)->map(fn ($v, $k) => "{$k}: ".json_encode($before[$k] ?? null).' → '.json_encode($v))->implode('; ');
        $this->svc->log($partner, 'admin_updated', $changes.($reason ? " ({$reason})" : ''));
        if (isset($data['status']) && $data['status'] !== ($before['status'] ?? null)) {
            $this->svc->notify($partner, 'account', 'Your partner account is now '.$data['status'], $reason);
        }

        return $partner->fresh();
    }

    public function decideKyc(Request $request, Partner $partner)
    {
        $this->guard($request);
        $data = $request->validate(['decision' => 'required|in:approved,rejected', 'note' => 'nullable|required_if:decision,rejected|string|max:500']);
        abort_unless(in_array($partner->kyc_status, ['submitted', 'approved', 'rejected'], true), 422, 'The partner has not uploaded KYC documents yet.');
        $partner->update(['kyc_status' => $data['decision'], 'kyc_note' => $data['note'] ?? null, 'kyc_decided_at' => now(), 'kyc_decided_by' => $request->user()->id,
            'status' => $data['decision'] === 'approved' && $partner->status === 'pending' ? 'active' : $partner->status]);
        $this->svc->log($partner, 'kyc_'.$data['decision'], $data['note'] ?? null);
        $this->svc->notify($partner, 'kyc', $data['decision'] === 'approved' ? 'KYC approved. Your partner account is active.' : 'KYC rejected', $data['decision'] === 'approved'
            ? 'You can now add customers and earn commission. Partner ID: '.$partner->code : 'Reason: '.$data['note'].'. Please upload the documents again under KYC & Bank Details.',
            'kyc_'.$data['decision'], ['reason' => (string) ($data['note'] ?? '')]);

        return $partner->fresh();
    }

    public function decideBank(Request $request, Partner $partner)
    {
        $this->guard($request);
        $data = $request->validate(['decision' => 'required|in:verified,rejected', 'note' => 'nullable|required_if:decision,rejected|string|max:500']);
        abort_unless($partner->bank_account, 422, 'The partner has not given bank details yet.');
        $partner->update(['bank_status' => $data['decision']]);
        $this->svc->log($partner, 'bank_'.$data['decision'], $data['note'] ?? null);
        $this->svc->notify($partner, 'kyc', $data['decision'] === 'verified' ? 'Bank account verified' : 'Bank details rejected', $data['note'] ?? 'Withdrawals will be paid to '.$partner->bank_name.' '.$partner->bank_account_masked.'.');

        return $partner->fresh();
    }

    // ---------- settings + plans ----------

    public function settings(Request $request)
    {
        $this->guard($request);

        return ['settings' => $this->svc->settings(), 'plans' => Plan::orderBy('sort')->orderBy('price')->get()];
    }

    public function saveSettings(Request $request)
    {
        $this->guard($request);
        $data = $request->validate([
            'commission_type' => 'required|in:percent,fixed', 'commission_value' => 'required|numeric|min:0',
            'renewal_type' => 'required|in:percent,fixed', 'renewal_value' => 'required|numeric|min:0',
            'hold_days' => 'required|integer|min:0|max:365', 'min_withdrawal' => 'required|numeric|min:0', 'min_plan_amount' => 'required|numeric|min:0',
            'trial_days' => 'required|integer|min:1|max:90', 'trial_ext_rule' => 'required|in:after_expiry,anytime',
            'support_email' => 'nullable|email', 'support_phone' => 'nullable|string|max:20',
        ]);
        foreach (['commission_type', 'renewal_type'] as $k) {
            if ($data[$k] === 'percent' && $data[str_replace('type', 'value', $k)] > 100) {
                abort(422, 'Percentage cannot be more than 100.');
            }
        }
        $old = $this->svc->settings();
        $s = $this->svc->saveSettings($data);
        $diff = collect($data)->filter(fn ($v, $k) => (string) $v !== (string) ($old[$k] ?? ''))->map(fn ($v, $k) => "{$k}: {$old[$k]} → {$v}")->implode('; ');
        if ($diff) {
            $this->svc->log(null, 'settings_changed', $diff);
        }

        return ['settings' => $s];
    }

    public function savePlan(Request $request, ?Plan $plan = null)
    {
        $this->guard($request);
        $data = $request->validate(['name' => 'required|string|max:80', 'price' => 'required|numeric|min:0', 'months' => 'required|integer|min:1|max:60', 'is_active' => 'boolean', 'sort' => 'nullable|integer',
            'users_limit' => 'nullable|integer|min:1|max:1000', 'companies_limit' => 'nullable|integer|min:1|max:1000', 'einvoice' => 'boolean', 'eway' => 'boolean', 'accounting' => 'nullable|in:basic,all', 'gst_rate' => 'nullable|numeric|min:0|max:28', 'features' => 'nullable|string|max:2000']);
        $data['gst_rate'] ??= 18;
        $plan = $plan?->exists ? tap($plan)->update($data) : Plan::create($data);
        $this->svc->log(null, 'plan_saved', "{$plan->name} {$plan->price_label} / {$plan->months} months");

        return $plan;
    }

    // ---------- customers + subscriptions ----------

    public function customers(Request $request)
    {
        $this->guard($request);
        $rows = Tenant::with(['users', 'companies', 'subscriptions', 'partner:id,name,code'])->orderByDesc('id')->get()
            ->filter(fn ($t) => ! $t->users->contains(fn ($u) => $u->is_super_admin))
            ->map(fn ($t) => $this->svc->customerRow($t) + ['partner' => $t->partner?->only(['id', 'name', 'code']), 'subscriptions' => $t->subscriptions->sortByDesc('id')->values()]);

        return ['customers' => $rows->values(), 'partners' => Partner::orderBy('name')->get(['id', 'name', 'code', 'status']), 'plans' => Plan::where('is_active', true)->orderBy('sort')->get()];
    }

    public function addSubscription(Request $request, Tenant $tenant)
    {
        $this->guard($request);
        $data = $request->validate(['plan_id' => 'required|exists:plans,id', 'periods' => 'required|integer|min:1|max:5', 'amount' => 'nullable|numeric|min:0', 'paid' => 'boolean', 'payment_ref' => 'nullable|string|max:100']);
        abort_if(Subscription::where('tenant_id', $tenant->id)->where('status', 'pending')->exists(), 422, 'This customer already has a subscription waiting for payment. Mark it paid or cancel it first.');
        $plan = Plan::findOrFail($data['plan_id']);
        $n = (int) $data['periods'];
        $sub = Subscription::create([
            'tenant_id' => $tenant->id, 'plan_id' => $plan->id, 'partner_id' => $tenant->partner_id, 'ref' => 'TMP'.uniqid(), 'kind' => 'new',
            'plan_name' => $plan->name.($n > 1 ? " × {$n}" : ''), 'months' => $plan->months * $n, 'amount' => $data['amount'] ?? round($plan->price * $n, 2), 'status' => 'pending', 'created_by' => $request->user()->id,
        ]);
        $sub->update(['ref' => 'SUB'.str_pad((string) $sub->id, 6, '0', STR_PAD_LEFT)]);
        if ($data['paid'] ?? false) {
            $sub = $this->svc->activate($sub, $data['payment_ref'] ?? null);
        } else {
            $this->svc->mailPaymentLink($sub);
        }

        return response()->json($sub, 201);
    }

    public function markPaid(Request $request, Subscription $subscription)
    {
        $this->guard($request);
        $data = $request->validate(['payment_ref' => 'nullable|string|max:100']);

        return $this->svc->activate($subscription, $data['payment_ref'] ?? null);
    }

    public function cancelSubscription(Request $request, Subscription $subscription)
    {
        $this->guard($request);
        $data = $request->validate(['status' => 'required|in:cancelled,refunded', 'note' => 'nullable|string|max:300']);

        return $this->svc->cancel($subscription, $data['status'], $data['note'] ?? null);
    }

    public function mapPartner(Request $request, Tenant $tenant)
    {
        $this->guard($request);
        $data = $request->validate(['partner_id' => 'nullable|exists:partners,id', 'reason' => 'required|string|max:300']);
        $old = $tenant->partner;
        $new = $data['partner_id'] ? Partner::find($data['partner_id']) : null;
        $tenant->update(['partner_id' => $new?->id, 'partner_mapped_at' => $new ? now() : null]);
        Subscription::where('tenant_id', $tenant->id)->where('status', 'pending')->update(['partner_id' => $new?->id]);
        $msg = "{$tenant->customer_code}: ".($old ? "{$old->name} ({$old->code})" : 'Direct').' → '.($new ? "{$new->name} ({$new->code})" : 'Direct').". Reason: {$data['reason']}";
        $this->svc->log($old, 'mapping_changed', $msg, $tenant->id);
        if ($new) {
            $this->svc->log($new, 'mapping_changed', $msg, $tenant->id);
            $this->svc->notify($new, 'client', 'Customer mapped to you: '.$tenant->name, "Customer ID {$tenant->customer_code}.");
        }

        return ['ok' => true];
    }

    public function setTrial(Request $request, Tenant $tenant)
    {
        $this->guard($request);
        $data = $request->validate(['trial_ends_at' => 'required|date', 'reset_extension' => 'boolean']);
        $tenant->update(['trial_ends_at' => \Illuminate\Support\Carbon::parse($data['trial_ends_at'])->endOfDay()] + (($data['reset_extension'] ?? false) ? ['trial_extended_at' => null, 'trial_extended_by' => null] : []));
        $this->svc->log($tenant->partner, 'trial_set_by_admin', "{$tenant->customer_code}: trial till ".$tenant->trial_ends_at->format('d-m-Y').(($data['reset_extension'] ?? false) ? ', extension reset' : ''), $tenant->id);

        return ['ok' => true];
    }

    // ---------- commission + withdrawals ----------

    public function commissions(Request $request)
    {
        $this->guard($request);
        $this->svc->settle();

        return CommissionEntry::with(['tenant:id,name,customer_code', 'partner:id,name,code'])->orderByDesc('id')->limit(1000)->get();
    }

    public function adjust(Request $request)
    {
        $this->guard($request);
        $data = $request->validate(['partner_id' => 'required|exists:partners,id', 'amount' => 'required|numeric|not_in:0', 'note' => 'required|string|max:300', 'tenant_id' => 'nullable|exists:tenants,id']);
        $e = CommissionEntry::create(['partner_id' => $data['partner_id'], 'tenant_id' => $data['tenant_id'] ?? null, 'type' => 'adjustment', 'amount' => round($data['amount'], 2), 'status' => 'available', 'available_on' => today(), 'note' => $data['note'], 'created_by' => $request->user()->id]);
        $p = Partner::find($data['partner_id']);
        $this->svc->log($p, 'commission_adjusted', '₹'.$e->amount.' by '.$request->user()->email.': '.$data['note'], $e->tenant_id);
        $this->svc->notify($p, 'commission', 'Commission adjusted: ₹'.number_format($e->amount, 2), $data['note']);

        return response()->json($e, 201);
    }

    public function withdrawals(Request $request)
    {
        $this->guard($request);

        return PartnerWithdrawal::with('partner:id,name,code,mobile,email,bank_holder,bank_ifsc,bank_name,bank_account_last4,bank_status')->orderByRaw("case status when 'pending' then 0 when 'approved' then 1 when 'processing' then 2 else 3 end")->orderByDesc('id')->get();
    }

    public function updateWithdrawal(Request $request, PartnerWithdrawal $withdrawal)
    {
        $this->guard($request);
        $data = $request->validate(['status' => 'required|in:approved,processing,paid,rejected', 'payment_ref' => 'nullable|string|max:100', 'note' => 'nullable|required_if:status,rejected|string|max:300']);

        return $this->svc->updateWithdrawal($withdrawal, $data['status'], $data['payment_ref'] ?? null, $data['note'] ?? null);
    }

    // ---------- incentives ----------

    public function incentives(Request $request)
    {
        $this->guard($request);

        return [
            'programs' => IncentiveProgram::orderByDesc('starts_on')->get()->map(fn ($p) => $p->toArray() + ['standings' => $this->svc->incentiveStandings($p)->values()]),
            'leaderboard' => $this->svc->leaderboard()->values(), 'fy' => $this->svc->fyRange()[2],
        ];
    }

    public function saveIncentive(Request $request, ?IncentiveProgram $incentive = null)
    {
        $this->guard($request);
        $data = $request->validate(['title' => 'required|string|max:150', 'starts_on' => 'required|date', 'ends_on' => 'required|date|after:starts_on', 'target_amount' => 'required|numeric|min:0', 'min_customers' => 'required|integer|min:0', 'max_winners' => 'nullable|integer|min:1', 'rules' => 'nullable|string|max:5000', 'status' => 'required|in:open,closed']);
        $incentive = $incentive?->exists ? tap($incentive)->update($data) : IncentiveProgram::create($data);
        $this->svc->log(null, 'incentive_saved', $incentive->title);

        return $incentive;
    }

    public function declareWinner(Request $request, IncentiveProgram $incentive)
    {
        $this->guard($request);
        $data = $request->validate(['partner_id' => 'required|exists:partners,id', 'note' => 'nullable|string|max:300', 'remove' => 'boolean']);
        $p = Partner::find($data['partner_id']);
        if ($data['remove'] ?? false) {
            IncentiveWinner::where('incentive_program_id', $incentive->id)->where('partner_id', $p->id)->delete();
            $this->svc->log($p, 'incentive_winner_removed', $incentive->title);

            return ['ok' => true];
        }
        $st = $this->svc->incentiveStandings($incentive)->firstWhere('partner_id', $p->id);
        if ($incentive->max_winners) {
            abort_if(IncentiveWinner::where('incentive_program_id', $incentive->id)->count() >= $incentive->max_winners, 422, "Only {$incentive->max_winners} winners are allowed in this programme.");
        }
        IncentiveWinner::updateOrCreate(['incentive_program_id' => $incentive->id, 'partner_id' => $p->id], ['sales' => $st['sales'] ?? 0, 'note' => $data['note'] ?? null, 'declared_by' => $request->user()->id]);
        $this->svc->log($p, 'incentive_winner', $incentive->title);
        $this->svc->notify($p, 'incentive', 'Congratulations! You are a winner of '.$incentive->title, $data['note'] ?? 'Our team will contact you with the trip details.');

        return ['ok' => true];
    }

    // ---------- legal ----------

    public function legal(Request $request)
    {
        $this->guard($request);
        $this->svc->currentDocuments();
        $active = Partner::count();
        $counts = LegalAcceptance::selectRaw('legal_document_id, count(*) as n')->groupBy('legal_document_id')->pluck('n', 'legal_document_id');

        return [
            'documents' => LegalDocument::orderBy('key')->orderByDesc('version')->get()->map(fn ($d) => $d->toArray() + ['accepted_by' => (int) ($counts[$d->id] ?? 0), 'partners' => $active]),
            'acceptances' => LegalAcceptance::with('partner:id,name,code')->orderByDesc('accepted_at')->limit(500)->get(),
        ];
    }

    /** Saving an agreement creates a new version; old versions and their acceptances stay on record. */
    public function saveLegal(Request $request, string $key)
    {
        $this->guard($request);
        abort_unless(preg_match('/^[a-z_]{3,40}$/', $key), 422, 'Bad agreement key.');
        $data = $request->validate(['title' => 'required|string|max:150', 'body' => 'required|string|max:100000', 'needs_fresh_acceptance' => 'boolean']);
        $doc = DB::transaction(function () use ($key, $data, $request) {
            $prev = LegalDocument::where('key', $key)->max('version') ?? 0;
            LegalDocument::where('key', $key)->update(['is_current' => false]);

            return LegalDocument::create(['key' => $key, 'title' => $data['title'], 'body' => $data['body'], 'version' => $prev + 1, 'is_current' => true,
                'needs_fresh_acceptance' => $data['needs_fresh_acceptance'] ?? true, 'created_by' => $request->user()->id]);
        });
        $this->svc->log(null, 'legal_updated', "{$doc->title} v{$doc->version}".($doc->needs_fresh_acceptance ? ' (fresh acceptance needed)' : ''));
        if ($doc->needs_fresh_acceptance) {
            Partner::whereIn('status', ['active', 'pending'])->each(fn ($p) => $this->svc->notify($p, 'legal', "{$doc->title} updated", 'Please read and accept the new version under Terms & Conditions.'));
        }

        return $doc;
    }

    // ---------- support + activity + reports ----------

    public function tickets(Request $request)
    {
        $this->guard($request);

        return SupportTicket::with('partner:id,name,code,mobile')->orderByRaw("case status when 'open' then 0 else 1 end")->orderByDesc('id')->get();
    }

    public function replyTicket(Request $request, SupportTicket $ticket)
    {
        $this->guard($request);
        $data = $request->validate(['reply' => 'nullable|string|max:3000', 'status' => 'required|in:open,answered,closed']);
        $ticket->update(['status' => $data['status']] + (! empty($data['reply']) ? ['reply' => $data['reply'], 'replied_at' => now()] : []));
        if (! empty($data['reply'])) {
            $this->svc->notify($ticket->partner, 'support', 'Reply on your ticket: '.$ticket->subject, $data['reply']);
        }

        return $ticket->fresh();
    }

    public function activity(Request $request)
    {
        $this->guard($request);

        return PartnerActivity::with('partner:id,name,code')->latest('id')->limit(500)->get();
    }

    public function report(Request $request, string $kind, PartnerReports $reports)
    {
        $this->guard($request);

        return $reports->admin($kind, $request->query('format', 'xlsx'), $request->only(['from', 'to']));
    }
}
