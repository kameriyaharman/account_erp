<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Support\CurrentCompany;
use App\Support\Gstin;
use App\Support\IndianStates;
use Illuminate\Http\Request;

class LookupController extends Controller
{
    public function states()
    {
        return collect(IndianStates::STATES)->map(fn ($name, $code) => ['code' => (string) $code, 'name' => $name])->values();
    }

    /** Offline GSTIN check: validity, state and PAN. Name/address lookup needs a GSP provider (phase 4). */
    public function gstin(string $gstin)
    {
        return Gstin::describe($gstin);
    }

    public function audit(Request $request, CurrentCompany $current)
    {
        $this->ensureCan($request, 'audit.view');

        return AuditLog::with('user:id,name')->where('company_id', $current->id())
            ->when($request->type, fn ($q, $t) => $q->where('auditable_type', $t))
            ->latest('id')->paginate(50);
    }
}
