<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\CommissionEntry;
use App\Models\Company;
use App\Models\IncentiveProgram;
use App\Models\LegalAcceptance;
use App\Models\Partner;
use App\Models\PartnerActivity;
use App\Models\PartnerNotification;
use App\Models\PartnerWithdrawal;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\SupportTicket;
use App\Models\Tenant;
use App\Models\User;
use App\Services\CompanySetupService;
use App\Services\PartnerReports;
use App\Services\PartnerService;
use App\Support\Gstin;
use App\Support\IndianStates;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Everything a logged-in partner does. Every query is limited to the partner's own rows, and
 * customer data is limited to identity + subscription fields (never the customer's books).
 */
class PartnerPortalController extends Controller
{
    public const FILE_KINDS = ['photo' => 'photo_path', 'pan' => 'pan_doc_path', 'aadhaar' => 'aadhaar_doc_path', 'bank' => 'bank_doc_path'];

    public function __construct(private PartnerService $svc) {}

    private function me(Request $request): Partner
    {
        $p = $request->user()->partner;
        abort_unless($p, 403, 'This is only for ClearTally partners.');
        abort_if($p->status === 'suspended', 403, 'This partner account is suspended. Please contact ClearTally support.');

        return $p;
    }

    /** Active partner who has accepted the latest agreements. */
    private function active(Request $request): Partner
    {
        $p = $this->me($request);
        abort_unless($p->status === 'active', 403, $p->status === 'pending' ? 'Your account will be activated after KYC approval.' : 'Your partner account is not active. Please contact support.');
        abort_if($this->svc->pendingDocuments($p)->isNotEmpty(), 423, 'Some agreements were updated. Please accept them under Terms & Conditions first.');

        return $p;
    }

    public function profile(Request $request)
    {
        $p = $this->me($request);
        $s = $this->svc->settings();

        return [
            'partner' => $p, 'state_name' => IndianStates::name((string) $p->state_code),
            'pending_documents' => $this->svc->pendingDocuments($p)->map->only(['id', 'key', 'title', 'version'])->values(),
            'unread' => PartnerNotification::where('partner_id', $p->id)->whereNull('read_at')->count(),
            'support' => ['email' => $s['support_email'] ?: config('services.support_email', 'support@cleartally.in'), 'phone' => $s['support_phone']],
            'kyc_provider' => 'manual',
        ];
    }

    public function updateProfile(Request $request)
    {
        $p = $this->me($request);
        $data = $request->validate([
            'firm_name' => 'nullable|string|max:150', 'address' => 'sometimes|required|string|max:300', 'city' => 'sometimes|required|string|max:80',
            'state_code' => ['sometimes', 'required', Rule::in(array_keys(IndianStates::STATES))], 'pincode' => ['sometimes', 'required', 'regex:/^[1-9]\d{5}$/'],
            'two_factor' => 'sometimes|boolean',
        ]);
        $p->update($data);
        $this->svc->log($p, 'profile_updated', implode(', ', array_keys($data)));

        return $this->profile($request);
    }

    private function storeFile(Partner $p, Request $request, string $field, string $kind): void
    {
        if ($request->hasFile($field)) {
            $col = self::FILE_KINDS[$kind];
            if ($p->$col) {
                Storage::disk('local')->delete($p->$col);
            }
            $f = $request->file($field);
            $p->$col = $f->storeAs("partners/{$p->id}", $kind.'-'.Str::random(8).'.'.strtolower($f->extension() ?: 'jpg'), 'local');
        }
    }

    /** Photo + PAN + Aadhaar proof. Only the last 4 Aadhaar digits are stored. */
    public function submitKyc(Request $request)
    {
        $p = $this->me($request);
        abort_if($p->kyc_status === 'approved', 422, 'Your KYC is already approved. Contact support to change it.');
        $file = 'file|mimes:jpg,jpeg,png,webp,pdf|max:5120';
        $data = $request->validate([
            'photo' => ($p->photo_path ? 'nullable|' : 'required|').'image|mimes:jpg,jpeg,png,webp|max:3072',
            'pan_doc' => ($p->pan_doc_path ? 'nullable|' : 'required|').$file,
            'aadhaar_doc' => ($p->aadhaar_doc_path ? 'nullable|' : 'required|').$file,
            'aadhaar_last4' => ['required', 'digits:4'],
            'consent' => 'accepted',
        ], ['consent.accepted' => 'Please give consent for KYC verification.', 'aadhaar_doc.required' => 'Upload your Aadhaar (masked Aadhaar is fine).']);
        $this->storeFile($p, $request, 'photo', 'photo');
        $this->storeFile($p, $request, 'pan_doc', 'pan');
        $this->storeFile($p, $request, 'aadhaar_doc', 'aadhaar');
        $p->fill(['aadhaar_last4' => $data['aadhaar_last4'], 'kyc_status' => 'submitted', 'kyc_submitted_at' => now(), 'kyc_note' => null])->save();
        $this->svc->log($p, 'kyc_submitted', 'KYC documents uploaded');
        $this->svc->notify($p, 'kyc', 'KYC documents received', 'Our team will check them and tell you the result, mostly within 1 working day.', 'kyc_submitted');
        $this->svc->emails()->toAdmin('admin_kyc_submitted', ['name' => $p->name, 'partner_code' => $p->code, 'admin_url' => $this->svc->emails()->url('/admin/partners/'.$p->id)]);

        return $this->profile($request);
    }

    public function submitBank(Request $request)
    {
        $p = $this->me($request);
        $data = $request->validate([
            'bank_holder' => 'required|string|max:120',
            'bank_account' => ['required', 'regex:/^\d{9,18}$/'],
            'bank_ifsc' => ['required', 'regex:/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/'],
            'bank_name' => 'required|string|max:120',
            'bank_branch' => 'nullable|string|max:150',
            'bank_doc' => ($p->bank_doc_path ? 'nullable|' : 'required|').'file|mimes:jpg,jpeg,png,webp,pdf|max:5120',
        ], ['bank_account.regex' => 'Account number should be 9 to 18 digits.', 'bank_ifsc.regex' => 'IFSC looks wrong (e.g. SBIN0001234).', 'bank_doc.required' => 'Upload a cancelled cheque or passbook first page.']);
        $this->storeFile($p, $request, 'bank_doc', 'bank');
        $p->fill([
            'bank_holder' => $data['bank_holder'], 'bank_account' => $data['bank_account'], 'bank_account_last4' => substr($data['bank_account'], -4),
            'bank_ifsc' => strtoupper($data['bank_ifsc']), 'bank_name' => $data['bank_name'], 'bank_branch' => $data['bank_branch'] ?? null, 'bank_status' => 'submitted',
        ])->save();
        $this->svc->log($p, 'bank_submitted', $p->bank_name.' '.$p->bank_account_masked);

        return $this->profile($request);
    }

    public function file(Request $request, string $kind)
    {
        $p = $this->me($request);

        return self::streamFile($p, $kind);
    }

    public static function streamFile(Partner $p, string $kind)
    {
        $col = self::FILE_KINDS[$kind] ?? null;
        abort_unless($col && $p->$col && Storage::disk('local')->exists($p->$col), 404, 'File not found.');

        return Storage::disk('local')->response($p->$col, null, ['Cache-Control' => 'private, max-age=300']);
    }

    // ---------- dashboard ----------

    public function dashboard(Request $request)
    {
        $p = $this->me($request);
        $tenants = Tenant::where('partner_id', $p->id)->get();
        $statuses = $tenants->map(fn ($t) => $this->svc->customerStatus($t));
        $soon = today()->addDays(30);
        [$fyFrom, $fyTo, $fyLabel] = $this->svc->fyRange();
        $subs = Subscription::where('partner_id', $p->id)->where('status', 'active')->get();
        $monthly = collect(range(11, 0))->map(function ($i) use ($subs) {
            $m = today()->startOfMonth()->subMonths($i);

            return ['month' => $m->format('M y'), 'sales' => round($subs->filter(fn ($s) => $s->paid_at && $s->paid_at->format('Y-m') === $m->format('Y-m'))->sum('amount'), 2)];
        });

        return [
            'clients' => [
                'total' => $tenants->count(),
                'active' => $statuses->filter(fn ($s) => $s === 'active')->count(),
                'trial' => $statuses->filter(fn ($s) => $s === 'trial')->count(),
                'expired' => $statuses->filter(fn ($s) => in_array($s, ['expired', 'trial_expired'], true))->count(),
                'renewals_due' => $tenants->filter(fn ($t) => $t->subscription_ends_at && $t->subscription_ends_at->between(today(), $soon))->count(),
            ],
            'wallet' => $p->status === 'active' || $p->commissions()->exists() ? $this->svc->wallet($p) : null,
            'sales' => ['fy' => $fyLabel, 'annual' => round($subs->filter(fn ($s) => $s->paid_at && $s->paid_at->between(Carbon::parse($fyFrom), Carbon::parse($fyTo)->endOfDay()))->sum('amount'), 2), 'monthly' => $monthly],
            'recent' => PartnerActivity::where('partner_id', $p->id)->whereNotIn('action', ['login', 'login_failed'])->latest('id')->limit(8)->get(['action', 'details', 'created_at']),
            'notifications' => PartnerNotification::where('partner_id', $p->id)->latest('id')->limit(5)->get(),
            'rank' => $p->status === 'active' ? $this->svc->leaderboard()->firstWhere('partner_id', $p->id)['rank'] ?? null : null,
        ];
    }

    // ---------- clients ----------

    /** Public price list for the home page. */
    public function publicPlans()
    {
        return Plan::where('is_active', true)->orderBy('sort')->orderBy('price')->get(['id', 'name', 'price', 'months', 'gst_rate', 'features']);
    }

    public function plans(Request $request)
    {
        $this->me($request);

        return Plan::where('is_active', true)->orderBy('sort')->orderBy('price')->get(['id', 'name', 'price', 'months', 'gst_rate', 'features']);
    }

    public function clients(Request $request)
    {
        $p = $this->me($request);
        $rows = Tenant::where('partner_id', $p->id)->with(['users:id,tenant_id,name,email,phone', 'companies:id,tenant_id,name,gstin', 'subscriptions'])->orderByDesc('id')->get()
            ->map(fn ($t) => $this->svc->customerRow($t));

        return ['clients' => $rows, 'trial_rule' => $this->svc->setting('trial_ext_rule')];
    }

    public function client(Request $request, int $tenant)
    {
        $p = $this->me($request);
        $t = Tenant::where('partner_id', $p->id)->with(['users:id,tenant_id,name,email,phone', 'companies:id,tenant_id,name,gstin', 'subscriptions'])->findOrFail($tenant);

        return [
            'client' => $this->svc->customerRow($t),
            'subscriptions' => $t->subscriptions->sortByDesc('id')->values()->map->only(['ref', 'kind', 'plan_name', 'months', 'amount', 'gst_amount', 'total', 'status', 'starts_on', 'ends_on', 'paid_at', 'created_at']),
            'commissions' => CommissionEntry::where('partner_id', $p->id)->where('tenant_id', $t->id)->orderByDesc('id')->get(['type', 'base_amount', 'rate_label', 'amount', 'status', 'created_at']),
            'history' => PartnerActivity::where('partner_id', $p->id)->where('tenant_id', $t->id)->latest('id')->get(['action', 'details', 'created_at']),
        ];
    }

    /** Partner adds a new customer: account + first company + login invite + subscription waiting for payment. */
    public function addClient(Request $request, CompanySetupService $setup)
    {
        $p = $this->active($request);
        $data = $request->validate([
            'company_name' => 'required|string|max:150',
            'owner_name' => 'required|string|max:100',
            'mobile' => ['required', 'regex:/^[6-9]\d{9}$/'],
            'email' => 'required|email|max:150',
            'gstin' => ['nullable', 'string', 'size:15', function ($a, $v, $fail) {
                if ($v && ! Gstin::isValid($v)) {
                    $fail('This GSTIN does not look valid. Please check it.');
                }
            }],
            'state_code' => ['required_without:gstin', 'nullable', Rule::in(array_keys(IndianStates::STATES))],
            'address' => 'nullable|string|max:255',
            'city' => 'nullable|string|max:100',
            'pincode' => ['nullable', 'regex:/^\d{6}$/'],
            // optional: without a plan the client simply starts on the free trial; a subscription can be raised later
            'plan_id' => ['nullable', Rule::exists('plans', 'id')->where('is_active', true)],
            'periods' => 'nullable|integer|min:1|max:5',
        ], ['mobile.regex' => 'Enter a 10-digit Indian mobile number.', 'pincode.regex' => 'PIN code has 6 digits.']);
        $gstin = ! empty($data['gstin']) ? strtoupper($data['gstin']) : null;

        // duplicate customer check: email, mobile or GSTIN already with ClearTally
        $dupe = null;
        if ($u = User::where('email', $data['email'])->first()) {
            $dupe = ['email', $u->tenant_id];
        } elseif ($u = User::where('phone', $data['mobile'])->whereNotNull('tenant_id')->first()) {
            $dupe = ['mobile', $u->tenant_id];
        } elseif ($gstin && ($c = Company::withoutGlobalScopes()->where('gstin', $gstin)->first())) {
            $dupe = ['gstin', $c->tenant_id];
        }
        if ($dupe) {
            $t = $dupe[1] ? Tenant::find($dupe[1]) : null;
            $this->svc->log($p, 'duplicate_blocked', "{$dupe[0]} already registered".($t ? " ({$t->customer_code})" : ''));
            $mine = $t && $t->partner_id === $p->id;
            throw ValidationException::withMessages([$dupe[0] === 'gstin' ? 'gstin' : $dupe[0] => $mine
                ? "This customer is already in your list ({$t->customer_code})."
                : 'This customer is already registered with ClearTally. Ask ClearTally admin if it should be mapped to you.']);
        }

        $plan = ! empty($data['plan_id']) ? Plan::findOrFail($data['plan_id']) : null;
        [$tenant, $sub, $link] = DB::transaction(function () use ($data, $p, $plan, $gstin, $setup) {
            $tenant = Tenant::create(['name' => $data['company_name'], 'plan' => 'trial', 'trial_ends_at' => now()->addDays((int) $this->svc->setting('trial_days'))->endOfDay(), 'partner_id' => $p->id, 'partner_mapped_at' => now()]);
            $user = User::create(['tenant_id' => $tenant->id, 'name' => $data['owner_name'], 'email' => $data['email'], 'phone' => $data['mobile'], 'password' => Str::random(40)]);
            $setup->create($user, [
                'name' => $data['company_name'], 'gstin' => $gstin, 'pan' => $gstin ? Gstin::pan($gstin) : null, 'gst_type' => $gstin ? 'regular' : 'unregistered',
                'state_code' => $gstin ? Gstin::stateCode($gstin) : $data['state_code'], 'phone' => $data['mobile'], 'email' => $data['email'],
                'address' => $data['address'] ?? null, 'city' => $data['city'] ?? null, 'pincode' => $data['pincode'] ?? null,
            ]);
            $sub = $plan ? $this->newSubscription($tenant, $p, $plan, (int) ($data['periods'] ?? 1), $p->user_id) : null;

            return [$tenant, $sub, PartnerAuthController::linkFor($user)];
        });

        $this->svc->log($p, 'client_created', "{$tenant->customer_code} {$tenant->name}, ".($sub ? "plan {$sub->plan_name} ₹{$sub->amount}" : 'free trial, no plan yet'), $tenant->id);
        $this->svc->notify($p, 'client', 'New customer created: '.$tenant->name, "Customer ID {$tenant->customer_code}. Free trial till ".$tenant->trial_ends_at->format('d-m-Y').'. '
            .($sub ? "Subscription {$sub->ref} ({$sub->plan_name}, ₹".number_format($sub->amount, 2).') is waiting for payment.' : 'No plan chosen yet: raise a subscription from My Clients when the client is ready.'));
        $emails = $this->svc->emails();
        $vars = ['business' => $data['company_name'], 'customer_code' => $tenant->customer_code, 'email' => $data['email'], 'phone' => $data['mobile'],
            'partner_name' => $p->firm_name ?: $p->name, 'trial_ends' => $tenant->trial_ends_at->format('d-m-Y')];
        $emailed = $emails->send('customer_invite', $data['email'], $data['owner_name'], $vars + ['set_password_url' => $emails->url($link)]);
        $emails->toAdmin('admin_new_customer', $vars + ['name' => $data['owner_name'], 'source' => "Added by partner {$p->name} ({$p->code})"]);
        if ($sub) {
            $this->svc->mailPaymentLink($sub);
        }

        return response()->json([
            'client' => $this->svc->customerRow($tenant->fresh(['users', 'companies', 'subscriptions'])),
            'invite_path' => $link, 'emailed' => $emailed,
        ], 201);
    }

    private function newSubscription(Tenant $tenant, Partner $p, Plan $plan, int $periods, ?int $by): Subscription
    {
        $sub = Subscription::create([
            'tenant_id' => $tenant->id, 'plan_id' => $plan->id, 'partner_id' => $p->id, 'ref' => 'TMP'.uniqid(),
            'kind' => $tenant->subscription_ends_at ? 'renewal' : 'new',
            'plan_name' => $plan->name.($periods > 1 ? " × {$periods}" : ''), 'months' => $plan->months * $periods,
            'amount' => round($plan->price * $periods, 2), 'status' => 'pending', 'created_by' => $by,
        ]);
        $sub->update(['ref' => 'SUB'.str_pad((string) $sub->id, 6, '0', STR_PAD_LEFT)]);

        return $sub;
    }

    /** Partner raises a renewal for a customer; it switches on when ClearTally receives the payment. */
    public function renew(Request $request, int $tenant)
    {
        $p = $this->active($request);
        $t = Tenant::where('partner_id', $p->id)->findOrFail($tenant);
        $data = $request->validate(['plan_id' => ['required', Rule::exists('plans', 'id')->where('is_active', true)], 'periods' => 'required|integer|min:1|max:5']);
        abort_if(Subscription::where('tenant_id', $t->id)->where('status', 'pending')->exists(), 422, 'A subscription for this customer is already waiting for payment.');
        $sub = $this->newSubscription($t, $p, Plan::findOrFail($data['plan_id']), (int) $data['periods'], $request->user()->id);
        $this->svc->log($p, 'renewal_requested', "{$sub->ref} {$sub->plan_name} ₹{$sub->amount}", $t->id);
        $this->svc->mailPaymentLink($sub);

        return $this->svc->customerRow($t->fresh(['users', 'companies', 'subscriptions']));
    }

    /** New set-password link for a customer who has not logged in yet (never shows the password). */
    public function resendInvite(Request $request, int $tenant)
    {
        $p = $this->active($request);
        $t = Tenant::where('partner_id', $p->id)->findOrFail($tenant);
        $owner = $t->users()->orderBy('id')->firstOrFail();
        abort_if($owner->tokens()->exists(), 422, 'This customer has already logged in. They can use "Forgot password" on the login page.');
        $this->svc->log($p, 'invite_resent', $t->customer_code, $t->id);

        return ['invite_path' => PartnerAuthController::linkFor($owner)];
    }

    public function extendTrial(Request $request, int $tenant)
    {
        $p = $this->active($request);
        $t = Tenant::where('partner_id', $p->id)->findOrFail($tenant);

        return $this->svc->customerRow($this->svc->extendTrial($t, $p)->load(['users', 'companies', 'subscriptions']));
    }

    // ---------- commission ----------

    public function commissions(Request $request)
    {
        $p = $this->me($request);
        $this->svc->settle($p);
        $rows = CommissionEntry::where('partner_id', $p->id)->with(['tenant:id,name,customer_code'])->orderByDesc('id')->get();
        $subs = Subscription::whereIn('id', $rows->pluck('subscription_id')->filter())->pluck('ref', 'id');
        $wd = PartnerWithdrawal::whereIn('id', $rows->pluck('withdrawal_id')->filter())->get()->keyBy('id');

        return [
            'wallet' => $this->svc->wallet($p),
            'rates' => ['new' => $this->svc->rate($p, 'new'), 'renewal' => $this->svc->rate($p, 'renewal'), 'hold_days' => (int) $this->svc->setting('hold_days')],
            'entries' => $rows->map(fn ($e) => [
                'id' => $e->id, 'date' => $e->created_at->toDateString(), 'customer' => $e->tenant?->name, 'customer_code' => $e->tenant?->customer_code,
                'reference' => $subs->get($e->subscription_id ?? 0) ?? null, 'type' => $e->type, 'base_amount' => $e->base_amount, 'rate' => $e->rate_label,
                'amount' => $e->amount, 'status' => $e->status, 'available_on' => $e->available_on?->toDateString(), 'note' => $e->note,
                'withdrawal_ref' => $wd->get($e->withdrawal_id ?? 0)?->ref ?? null, 'withdrawal_date' => $wd->get($e->withdrawal_id ?? 0)?->requested_at?->toDateString(),
                'payment_ref' => $wd->get($e->withdrawal_id ?? 0)?->payment_ref ?? null, 'payment_status' => $wd->get($e->withdrawal_id ?? 0)?->status ?? null,
            ]),
        ];
    }

    public function withdrawals(Request $request)
    {
        $p = $this->me($request);

        return ['wallet' => $this->svc->wallet($p), 'withdrawals' => PartnerWithdrawal::where('partner_id', $p->id)->orderByDesc('id')->get()];
    }

    public function withdraw(Request $request)
    {
        $p = $this->active($request);

        return response()->json($this->svc->requestWithdrawal($p), 201);
    }

    // ---------- performance, leaderboard, incentives ----------

    public function performance(Request $request)
    {
        $p = $this->me($request);
        $subs = Subscription::where('partner_id', $p->id)->where('status', 'active')->get();
        [$fyFrom, $fyTo, $fyLabel] = $this->svc->fyRange();
        $prevFrom = Carbon::parse($fyFrom)->subYear();
        $inRange = fn ($from, $to) => $subs->filter(fn ($s) => $s->paid_at && $s->paid_at->between(Carbon::parse($from)->startOfDay(), Carbon::parse($to)->endOfDay()));
        $thisM = $inRange(today()->startOfMonth(), today());
        $lastM = $inRange(today()->startOfMonth()->subMonth(), today()->startOfMonth()->subDay());
        $year = $inRange($fyFrom, $fyTo);
        $prevYear = $inRange($prevFrom, Carbon::parse($fyFrom)->subDay());
        $tenants = Tenant::where('partner_id', $p->id)->get();
        $dueBefore = $tenants->filter(fn ($t) => $t->subscription_ends_at && $t->subscription_ends_at->lt(today()->addDays(30)));
        $renewed = Subscription::where('partner_id', $p->id)->where('status', 'active')->where('kind', 'renewal')->count();
        $lapsed = $tenants->filter(fn ($t) => $t->subscription_ends_at && $t->subscription_ends_at->lt(today()))->count();
        $growth = fn ($now, $before) => $before > 0 ? round(($now - $before) * 100 / $before, 1) : null;

        $months = collect(range(11, 0))->map(function ($i) use ($subs) {
            $m = today()->startOfMonth()->subMonths($i);
            $x = $subs->filter(fn ($s) => $s->paid_at && $s->paid_at->format('Y-m') === $m->format('Y-m'));

            return ['month' => $m->format('M Y'), 'licences' => $x->count(), 'new' => $x->where('kind', 'new')->count(), 'renewals' => $x->where('kind', 'renewal')->count(), 'sales' => round($x->sum('amount'), 2)];
        });

        return [
            'fy' => $fyLabel,
            'total_licences' => $subs->count(),
            'month_sales' => round($thisM->sum('amount'), 2), 'month_licences' => $thisM->count(),
            'annual_sales' => round($year->sum('amount'), 2), 'annual_licences' => $year->count(),
            'active_customers' => $tenants->filter(fn ($t) => $this->svc->customerStatus($t) === 'active')->count(),
            'renewals' => $renewed, 'renewals_due_30' => $dueBefore->filter(fn ($t) => $t->subscription_ends_at->gte(today()))->count(),
            'renewal_rate' => ($renewed + $lapsed) > 0 ? round($renewed * 100 / ($renewed + $lapsed), 1) : null,
            'growth_month' => $growth($thisM->sum('amount'), $lastM->sum('amount')),
            'growth_year' => $growth($year->sum('amount'), $prevYear->sum('amount')),
            'months' => $months,
        ];
    }

    public function leaderboard(Request $request)
    {
        $p = $this->me($request);
        [, , $fy] = $this->svc->fyRange();
        $rows = $this->svc->leaderboard();

        return ['fy' => $fy, 'me' => $rows->firstWhere('partner_id', $p->id), 'rows' => $rows->take(50)->map(fn ($r) => $r + ['is_me' => $r['partner_id'] === $p->id])->values()];
    }

    public function incentives(Request $request)
    {
        $p = $this->me($request);

        return IncentiveProgram::orderByDesc('starts_on')->get()->map(function (IncentiveProgram $x) use ($p) {
            $st = $this->svc->incentiveStandings($x);
            $mine = $st->firstWhere('partner_id', $p->id) ?? ['sales' => 0, 'customers' => 0, 'progress' => 0, 'eligible' => false, 'winner' => false];

            return [
                'id' => $x->id, 'title' => $x->title, 'starts_on' => $x->starts_on->toDateString(), 'ends_on' => $x->ends_on->toDateString(),
                'target_amount' => $x->target_amount, 'min_customers' => $x->min_customers, 'max_winners' => $x->max_winners, 'rules' => $x->rules, 'status' => $x->status,
                'mine' => $mine, 'eligible_count' => $st->where('eligible', true)->count(),
                'winners' => $st->where('winner', true)->map(fn ($w) => ['name' => $w['name'], 'city' => $w['city']])->values(),
            ];
        });
    }

    // ---------- legal ----------

    public function legal(Request $request)
    {
        $p = $this->me($request);
        $acc = LegalAcceptance::where('partner_id', $p->id)->get()->keyBy('legal_document_id');

        return [
            'documents' => $this->svc->currentDocuments()->map(fn ($d) => $d->only(['id', 'key', 'title', 'version', 'body', 'updated_at']) + ['accepted_at' => $acc->get($d->id)?->accepted_at?->toIso8601String()])->values(),
            'pending' => $this->svc->pendingDocuments($p)->pluck('id'),
            'history' => LegalAcceptance::where('partner_id', $p->id)->orderByDesc('accepted_at')->get(['doc_key', 'version', 'ip', 'accepted_at']),
        ];
    }

    public function acceptLegal(Request $request)
    {
        $p = $this->me($request);
        $data = $request->validate(['accepted' => 'required|array']);
        $pending = $this->svc->pendingDocuments($p);
        if ($pending->pluck('id')->diff(array_map('intval', $data['accepted']))->isNotEmpty()) {
            throw ValidationException::withMessages(['accepted' => 'Please accept all the updated agreements.']);
        }
        $this->svc->accept($p, $pending);
        $this->svc->log($p, 'agreements_accepted', $pending->map(fn ($d) => "{$d->title} v{$d->version}")->implode(', '));

        return $this->legal($request);
    }

    // ---------- notifications, activity, support ----------

    public function notifications(Request $request)
    {
        $p = $this->me($request);

        return PartnerNotification::where('partner_id', $p->id)->latest('id')->limit(100)->get();
    }

    public function readNotifications(Request $request)
    {
        $p = $this->me($request);
        PartnerNotification::where('partner_id', $p->id)->whereNull('read_at')->update(['read_at' => now()]);

        return ['ok' => true];
    }

    public function activity(Request $request)
    {
        $p = $this->me($request);

        return PartnerActivity::where('partner_id', $p->id)->latest('id')->limit(200)->get(['action', 'details', 'ip', 'user_agent', 'created_at']);
    }

    public function tickets(Request $request)
    {
        $p = $this->me($request);

        return SupportTicket::where('partner_id', $p->id)->latest('id')->get();
    }

    public function openTicket(Request $request)
    {
        $p = $this->me($request);
        $data = $request->validate(['subject' => 'required|string|max:150', 'message' => 'required|string|max:3000']);
        $t = SupportTicket::create($data + ['partner_id' => $p->id]);
        $this->svc->log($p, 'ticket_opened', "#{$t->id} {$t->subject}");

        return response()->json($t, 201);
    }

    // ---------- reports ----------

    public function report(Request $request, string $kind, PartnerReports $reports)
    {
        $p = $this->me($request);

        return $reports->partner($p, $kind, $request->query('format', 'xlsx'));
    }
}
