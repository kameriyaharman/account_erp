<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Support\CurrentCompany;
use App\Services\GstinLookupService;
use App\Support\IndianStates;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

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

    /** Bank name and branch from an IFSC code (free public IFSC directory by Razorpay). */
    public function ifsc(string $code)
    {
        $code = strtoupper(trim($code));
        abort_unless(preg_match('/^[A-Z]{4}0[A-Z0-9]{6}$/', $code), 422, 'IFSC should look like HDFC0001234 (11 characters).');

        $d = Cache::remember('ifsc:'.$code, now()->addDays(30), function () use ($code) {
            try {
                $r = Http::timeout(10)->acceptJson()->get('https://ifsc.razorpay.com/'.$code);
            } catch (\Throwable) {
                return null;
            }

            return $r->successful() ? $r->json() : ($r->status() === 404 ? ['NOTFOUND' => true] : null);
        });
        abort_if($d === null, 503, 'Could not reach the IFSC directory. Please type the bank name yourself.');
        abort_if(isset($d['NOTFOUND']), 404, 'This IFSC code was not found. Please check it.');

        return ['ifsc' => $code, 'bank' => $d['BANK'] ?? null, 'branch' => $d['BRANCH'] ?? null, 'address' => $d['ADDRESS'] ?? null,
            'city' => $d['CITY'] ?? null, 'state' => $d['STATE'] ?? null, 'micr' => $d['MICR'] ?? null, 'upi' => $d['UPI'] ?? null];
    }

    /** HSN / SAC search by code or words, with the usual GST rate (null when it depends on the item). */
    public function hsn(Request $request)
    {
        $q = strtolower(trim((string) $request->query('q')));
        if (mb_strlen($q) < 2) {
            return [];
        }
        $rows = require database_path('data/hsn.php');
        $hits = [];
        if (ctype_digit($q)) {
            foreach ($rows as $r) {
                if (str_starts_with($r[0], $q)) {
                    $hits[] = $r;
                }
            }
            sort($hits);
        } else {
            $words = array_filter(preg_split('/\s+/', $q), fn ($w) => strlen($w) > 1);
            foreach ($rows as $r) {
                $d = strtolower($r[1]);
                foreach ($words as $w) {
                    if (! str_contains($d, $w)) {
                        continue 2;
                    }
                }
                $hits[] = $r;
                if (count($hits) >= 200) {
                    break;
                }
            }
            usort($hits, fn ($a, $b) => [$a[2] === null, strlen($a[1])] <=> [$b[2] === null, strlen($b[1])]);
        }

        return array_map(fn ($r) => ['code' => $r[0], 'description' => $r[1], 'gst_rate' => $r[2],
            'type' => str_starts_with($r[0], '99') && strlen($r[0]) === 6 ? 'service' : 'goods'], array_slice($hits, 0, 20));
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
