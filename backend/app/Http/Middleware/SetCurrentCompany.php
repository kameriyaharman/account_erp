<?php

namespace App\Http\Middleware;

use App\Support\CurrentCompany;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Reads X-Company-Id, checks the user belongs to that company, and scopes the request to it.
 */
class SetCurrentCompany
{
    public function __construct(private CurrentCompany $current) {}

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

        $this->current->set($company);
        $request->attributes->set('company_role', $company->pivot->role);

        return $next($request);
    }
}
