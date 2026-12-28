<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Middleware\SetCurrentCompany;
use App\Models\Plan;
use App\Models\Subscription;
use App\Services\RazorpayService;
use App\Support\CurrentCompany;
use App\Support\PlanAccess;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;

/** The customer's own plan (days left, pricing) and the optional password on a company. */
class AccountPlanController extends Controller
{
    public function show(Request $request)
    {
        $t = $request->user()->tenant;
        $plan = $t ? PlanAccess::plan($t) : null;

        return [
            'customer_code' => $t?->customer_code,
            'plan' => $plan?->name ?? ($t && PlanAccess::status($t) === 'trial' ? 'Free trial' : ($t?->plan ?: 'Free trial')),
            'status' => $t ? PlanAccess::status($t) : 'trial',
            'ends_on' => $t ? PlanAccess::endsOn($t) : null,
            'days_left' => $t ? PlanAccess::daysLeft($t) : null,
            'read_only' => $t ? PlanAccess::readOnly($t) : false,
            'plans' => Plan::where('is_active', true)->orderBy('sort')->orderBy('price')
                ->get(['id', 'name', 'price', 'months', 'gst_rate', 'users_limit', 'companies_limit', 'einvoice', 'eway', 'accounting']),
            'pending' => ($p = $t ? Subscription::where('tenant_id', $t->id)->where('status', 'pending')->latest('id')->first() : null)
                ? ['ref' => $p->ref, 'plan' => $p->plan_name, 'amount' => (float) $p->amount, 'gst_amount' => (float) $p->gst_amount, 'total' => (float) $p->total] : null,
            'online' => app(RazorpayService::class)->configured(),
        ];
    }

    /** Unlock a company that has its own password, for this login (12 hours). */
    public function unlock(Request $request, int $company)
    {
        $data = $request->validate(['password' => 'required|string|max:100']);
        $c = $request->user()->companies()->whereKey($company)->firstOrFail();
        if (! $c->has_password || ! Hash::check($data['password'], $c->getRawOriginal('open_password'))) {
            throw ValidationException::withMessages(['password' => 'Wrong password for this company.']);
        }
        Cache::put(SetCurrentCompany::unlockKey($request, $c->id), true, now()->addHours(12));

        return ['ok' => true];
    }

    /** Switching company closes every password-protected company again, so it asks the next time it is opened. */
    public function relock(Request $request)
    {
        foreach ($request->user()->companies()->pluck('companies.id') as $id) {
            Cache::forget(SetCurrentCompany::unlockKey($request, (int) $id));
        }

        return ['ok' => true];
    }

    /** Owner sets, changes or removes the password that opens the current company. */
    public function setLock(Request $request, CurrentCompany $current)
    {
        abort_unless($request->attributes->get('company_role') === 'owner', 403, 'Only the owner can set the company password.');
        $c = $current->require();
        $data = $request->validate(['enabled' => 'required|boolean', 'password' => [$c->has_password ? 'nullable' : 'required_if:enabled,true', 'nullable', 'string', 'min:4', 'max:100']]);
        if (! $data['enabled']) {
            $c->forceFill(['open_password' => null])->save();
        } elseif (! empty($data['password'])) {
            $c->forceFill(['open_password' => Hash::make($data['password'])])->save();
        }
        if ($data['enabled']) {
            Cache::put(SetCurrentCompany::unlockKey($request, $c->id), true, now()->addHours(12)); // stays open for the one who set it
        }

        return ['has_password' => (bool) $data['enabled']];
    }
}
