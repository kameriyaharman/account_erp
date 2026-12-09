<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Support\CurrentCompany;
use App\Services\GstinLookupService;
use App\Support\IndianStates;
use Illuminate\Http\Request;

class LookupController extends Controller
{
    public function states()
    {
        return collect(IndianStates::STATES)->map(fn ($name, $code) => ['code' => (string) $code, 'name' => $name])->values();
    }

    /** GSTIN check: validity, state and PAN always; legal name and address when a provider is configured. */
    public function gstin(Request $request, string $gstin, GstinLookupService $lookup)
    {
        return $lookup->lookup($gstin, $request->query('token'), $request->query('captcha'));
    }

    /** A captcha image from the free GST portal search, for fetching name and address. */
    public function gstinCaptcha(GstinLookupService $lookup)
    {
        return $lookup->captcha();
    }

    public function audit(Request $request, CurrentCompany $current)
    {
        $this->ensureCan($request, 'audit.view');

        return AuditLog::with('user:id,name')->where('company_id', $current->id())
            ->when($request->type, fn ($q, $t) => $q->where('auditable_type', $t))
            ->latest('id')->paginate(50);
    }
}
