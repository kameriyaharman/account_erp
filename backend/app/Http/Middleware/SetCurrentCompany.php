<?php

namespace App\Http\Middleware;

use App\Support\CurrentCompany;
use App\Support\PlanAccess;
use Illuminate\Support\Facades\Cache;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Reads X-Company-Id, checks the user belongs to that company, and scopes the request to it.
 */
class SetCurrentCompany
{
    public function __construct(private CurrentCompany $current) {}

    public static function unlockKey(Request $request, int $companyId): string
    {
        return 'company-unlock:'.($request->user()->currentAccessToken()->id ?? $request->user()->id).':'.$companyId;
    }

    public function handle(Request $request, Closure $next): Response
    {
        $id = $request->header('X-Company-Id') ?? $request->query('company_id');
        $company = $id ? $request->user()->companies()->whereKey($id)->first() : null;

        if (! $company) {
            return response()->json(['message' => 'Select a company first.'], 403);
        }
        if ($company->tenant && $company->tenant->status !== 'active') {
            return response()->json(['message' => 'This account is suspended. Please contact support.'], 402);
        }

        // a company with its own password opens only after it was unlocked on this login (12 hours)
        if ($company->has_password && ! Cache::has(self::unlockKey($request, $company->id))) {
            return response()->json(['message' => 'This company is locked. Enter its password to open it.', 'company_locked' => true, 'company_id' => $company->id], 423);
        }
        // plan or trial ended: the books can still be seen, but no new entry or change
        if ($company->tenant && ! $request->isMethodSafe() && PlanAccess::readOnly($company->tenant)) {
            return response()->json(['message' => 'Your ClearTally plan has ended, so new entries are stopped. You can still see and print everything. Renew the plan to start again.', 'plan_expired' => true], 402);
        }

        $this->current->set($company);
        $request->attributes->set('company_role', $company->pivot->role);

        return $next($request);
    }
}
