<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\PlatformSetting;
use App\Models\Tenant;
use App\Models\User;
use App\Services\DataTrash;
use App\Services\Eway\GstinApiProvider;
use App\Support\PlanAccess;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Master admin (super admin) view across every account: who signed up, how many companies and
 * users each account has, and how much it is used. Reads plain tables, so no company scope applies.
 */
class AdminController extends Controller
{
    private function guard(Request $request): void
    {
        abort_unless($request->user()?->is_super_admin, 403, 'Only the master admin can open this.');
    }

    public function overview(Request $request)
    {
        $this->guard($request);

        $vch = DB::table('vouchers')->selectRaw('company_id, count(*) as n, max(date) as last_date, max(created_at) as last_at')->groupBy('company_id')->get()->keyBy('company_id');
        $ledgers = DB::table('ledgers')->selectRaw('company_id, count(*) as n')->groupBy('company_id')->pluck('n', 'company_id');
        $items = DB::table('items')->selectRaw('company_id, count(*) as n')->groupBy('company_id')->pluck('n', 'company_id');
        $seen = DB::table('personal_access_tokens')->where('tokenable_type', User::class)
            ->where('name', 'not like', 'admin-view:%')
            ->selectRaw('tokenable_id, max(coalesce(last_used_at, created_at)) as at')->groupBy('tokenable_id')->pluck('at', 'tokenable_id');
        $companies = DB::table('companies')->orderBy('id')->get(['id', 'tenant_id', 'name', 'gstin', 'state_code', 'city', 'created_at'])->groupBy('tenant_id');
        $users = DB::table('users')->orderBy('id')->get(['id', 'tenant_id', 'name', 'email', 'phone', 'created_at'])->groupBy('tenant_id');
        $members = DB::table('company_user')->selectRaw('company_id, count(*) as n')->groupBy('company_id')->pluck('n', 'company_id');

        $ts = fn ($v) => $v ? Carbon::parse($v)->toIso8601String() : null;
        $accounts = Tenant::orderByDesc('id')->get()->map(function (Tenant $t) use ($companies, $users, $vch, $ledgers, $items, $seen, $members, $ts) {
            $cs = ($companies[$t->id] ?? collect())->map(fn ($c) => [
                'id' => $c->id, 'name' => $c->name, 'gstin' => $c->gstin, 'state_code' => $c->state_code, 'city' => $c->city,
                'created_at' => $ts($c->created_at), 'vouchers' => (int) ($vch[$c->id]->n ?? 0), 'last_entry' => $vch[$c->id]->last_date ?? null,
                'ledgers' => (int) ($ledgers[$c->id] ?? 0), 'items' => (int) ($items[$c->id] ?? 0), 'users' => (int) ($members[$c->id] ?? 0),
            ])->values();
            $us = ($users[$t->id] ?? collect())->map(fn ($u) => [
                'id' => $u->id, 'name' => $u->name, 'email' => $u->email, 'phone' => $u->phone, 'created_at' => $ts($u->created_at), 'last_seen' => $ts($seen[$u->id] ?? null),
            ])->values();
            $last = $us->pluck('last_seen')->filter()->max();

            return [
                'id' => $t->id, 'name' => $t->name, 'plan' => $t->plan, 'status' => $t->status,
                'trial_ends_at' => $t->trial_ends_at?->toDateString(), 'created_at' => $t->created_at?->toIso8601String(),
                'owner' => $us->first(), 'users' => $us, 'companies' => $cs,
                'company_count' => $cs->count(), 'voucher_count' => $cs->sum('vouchers'), 'last_seen' => $last,
            ];
        })->values();

        $monthStart = now()->startOfMonth();

        return [
            'totals' => [
                'accounts' => $accounts->count(),
                'active' => $accounts->where('status', 'active')->count(),
                'companies' => $accounts->sum('company_count'),
                'users' => $accounts->sum(fn ($a) => count($a['users'])),
                'vouchers' => $accounts->sum('voucher_count'),
                'new_this_month' => $accounts->filter(fn ($a) => $a['created_at'] && Carbon::parse($a['created_at'])->gte($monthStart))->count(),
                'active_7_days' => $accounts->filter(fn ($a) => $a['last_seen'] && Carbon::parse($a['last_seen'])->gte(now()->subDays(7)))->count(),
            ],
            'accounts' => $accounts,
        ];
    }

    public function updateTenant(Request $request, Tenant $tenant)
    {
        $this->guard($request);
        $data = $request->validate([
            'status' => 'sometimes|in:active,suspended',
            'plan' => 'sometimes|string|max:30',
            'trial_ends_at' => 'sometimes|nullable|date',
        ]);
        abort_if(($data['status'] ?? null) === 'suspended' && $tenant->id === $request->user()->tenant_id, 422, 'You cannot suspend your own account.');
        $tenant->update($data);

        return $tenant->fresh();
    }

    /**
     * Open a user's books as that user (for support). Gives a short-lived token marked as an admin view,
     * logged with who opened it. Another master admin cannot be opened this way.
     */
    /**
     * Delete a whole account (meant for old test sign-ups). The master admin types the owner's email to confirm.
     * A copy is kept for 30 days under "Deleted data", so it can be put back.
     */
    public function deleteTenant(Request $request, Tenant $tenant, DataTrash $trash)
    {
        $this->guard($request);
        $confirm = strtolower(trim($request->validate(['confirm' => 'required|string|max:190'])['confirm']));
        $users = $tenant->users()->get();
        $owner = strtolower((string) $users->first()?->email);
        abort_if($tenant->id === $request->user()->tenant_id, 422, 'You cannot delete your own account.');
        abort_if($users->contains(fn ($u) => $u->is_super_admin), 422, 'This account has a master admin login. It cannot be deleted here.');
        abort_if($users->contains(fn ($u) => str_starts_with(strtolower($u->email), 'demo') && str_ends_with(strtolower($u->email), '@cleartally.in')), 422, 'The demo account cannot be deleted.');
        abort_if(DB::table('partners')->whereIn('user_id', $users->pluck('id'))->exists(), 422, 'A login of this account is also a partner. It cannot be deleted here.');
        abort_if($confirm === '' || ($confirm !== $owner && $confirm !== strtolower($tenant->name)), 422, 'Type the owner\'s email exactly to confirm.');

        $b = $trash->deleteAccount($tenant, $request->user());
        Log::info('Admin deleted account', ['tenant' => $tenant->id, 'owner' => $owner, 'by' => $request->user()->id, 'backup' => $b->id]);

        return ['ok' => true, 'message' => "Deleted. A copy is kept for 30 days under Deleted data.", 'backup_id' => $b->id];
    }

    public function impersonate(Request $request, User $user)
    {
        $this->guard($request);
        abort_if($user->is_super_admin, 422, 'Another master admin cannot be opened this way.');
        $admin = $request->user();
        Log::info('Master admin opened a user account', ['admin_id' => $admin->id, 'admin' => $admin->email, 'user_id' => $user->id]);

        return [
            'token' => $user->createToken('admin-view:'.$admin->id, ['*'], now()->addHours(2))->plainTextToken,
            'user' => $user,
            'companies' => $user->companies()->get(),
        ];
    }

    /** Paid API usage (e-way bill through gstinapi.in): per account and company, and the last calls. */
    public function apiUsage(Request $request)
    {
        $this->guard($request);
        $from = $request->query('from') ?: now()->startOfMonth()->toDateString();
        $to = $request->query('to') ?: now()->toDateString();
        $q = fn () => DB::table('api_calls')->whereBetween('created_at', [$from.' 00:00:00', $to.' 23:59:59']);
        $agg = 'count(*) as calls, sum(case when ok then 1 else 0 end) as ok_calls, sum(case when ok and action in (\'generate\', \'ewb_irn\') then 1 else 0 end) as made,'
            .' sum(case when ok and action = \'einvoice\' then 1 else 0 end) as einvoices,'
            .' sum(case when ok and action in (\'cancel\', \'einvoice_cancel\') then 1 else 0 end) as cancelled, sum(case when ok then 0 else 1 end) as failed, sum(credits) as credits, max(created_at) as last_at';
        $byCompany = $q()->selectRaw("company_id, tenant_id, {$agg}")->groupBy('company_id', 'tenant_id')->orderByDesc('credits')->get();
        $names = DB::table('companies')->whereIn('id', $byCompany->pluck('company_id')->filter())->pluck('name', 'id');
        $tenants = DB::table('tenants')->whereIn('id', $byCompany->pluck('tenant_id')->filter())->pluck('name', 'id');
        $owners = DB::table('users')->whereIn('tenant_id', $byCompany->pluck('tenant_id')->filter())->orderBy('id')->get(['tenant_id', 'email'])->unique('tenant_id')->pluck('email', 'tenant_id');
        $recent = $q()->orderByDesc('id')->limit(200)->get();
        $vnums = DB::table('vouchers')->whereIn('id', $recent->pluck('voucher_id')->filter())->pluck('number', 'id');
        $unames = DB::table('users')->whereIn('id', $recent->pluck('user_id')->filter())->pluck('name', 'id');
        $cnames = DB::table('companies')->whereIn('id', $recent->pluck('company_id')->filter())->pluck('name', 'id');
        $last = DB::table('api_calls')->whereNotNull('credits_remaining')->where('test', false)->orderByDesc('id')->first(['credits_remaining', 'created_at']);
        $key = GstinApiProvider::key();

        return [
            'from' => $from, 'to' => $to,
            'key_set' => (bool) $key, 'key_hint' => $key ? substr($key, 0, 4).'••••'.substr($key, -4) : null,
            'test_mode' => GstinApiProvider::testMode(),
            'credits_remaining' => $last?->credits_remaining, 'credits_seen_at' => $last ? Carbon::parse($last->created_at)->toIso8601String() : null,
            'totals' => ['calls' => (int) $byCompany->sum('calls'), 'made' => (int) $byCompany->sum('made'), 'einvoices' => (int) $byCompany->sum('einvoices'), 'cancelled' => (int) $byCompany->sum('cancelled'), 'failed' => (int) $byCompany->sum('failed'), 'credits' => (int) $byCompany->sum('credits')],
            'companies' => $byCompany->map(fn ($r) => [
                'company_id' => $r->company_id, 'company' => $names[$r->company_id] ?? '(deleted company)', 'tenant_id' => $r->tenant_id,
                'account' => $tenants[$r->tenant_id] ?? null, 'owner_email' => $owners[$r->tenant_id] ?? null,
                'calls' => (int) $r->calls, 'made' => (int) $r->made, 'einvoices' => (int) $r->einvoices, 'cancelled' => (int) $r->cancelled, 'failed' => (int) $r->failed, 'credits' => (int) $r->credits,
                'last_at' => $r->last_at ? Carbon::parse($r->last_at)->toIso8601String() : null,
            ])->values(),
            'recent' => $recent->map(fn ($r) => [
                'at' => Carbon::parse($r->created_at)->toIso8601String(), 'company' => $cnames[$r->company_id] ?? null, 'user' => $unames[$r->user_id] ?? null,
                'bill' => $vnums[$r->voucher_id] ?? null, 'action' => $r->action, 'ok' => (bool) $r->ok, 'test' => (bool) $r->test,
                'credits' => (int) $r->credits, 'ref' => $r->ref, 'message' => $r->message,
            ])->values(),
        ];
    }

    /** Master admin: the gstinapi.in key (kept encrypted) and test mode for the whole service. */
    public function apiSettings(Request $request)
    {
        $this->guard($request);
        $data = $request->validate(['key' => 'nullable|string|max:200', 'test_mode' => 'required|boolean']);
        if (array_key_exists('key', $data) && $data['key'] !== null && $data['key'] !== '') {
            PlatformSetting::put(GstinApiProvider::KEY, trim($data['key']));
        }
        PlatformSetting::put(GstinApiProvider::TEST, $data['test_mode'] ? '1' : null);
        Log::info('master admin changed e-way API settings', ['by' => $request->user()->id, 'test_mode' => $data['test_mode']]);

        return $this->apiUsage($request);
    }

    /** Stop new entries for accounts whose plan or trial has ended (they can still see their books). */
    public function lockSetting(Request $request)
    {
        $this->guard($request);
        if ($request->isMethod('put')) {
            $on = $request->validate(['on' => 'required|boolean'])['on'];
            PlatformSetting::put(PlanAccess::LOCK_SETTING, $on ? '1' : null);
            Log::info('master admin changed lock of expired accounts', ['by' => $request->user()->id, 'on' => $on]);
        }

        return ['on' => PlatformSetting::get(PlanAccess::LOCK_SETTING) === '1'];
    }
}
