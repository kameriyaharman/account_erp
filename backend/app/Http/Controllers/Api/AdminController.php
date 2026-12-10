<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Tenant;
use App\Models\User;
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
}
