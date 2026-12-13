<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Company;
use App\Models\SupportTicket;
use App\Models\Tenant;
use App\Models\User;
use App\Services\MailService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Help from the dashboard: a client writes the issue, it is saved for the master admin (/admin)
 * and mailed to the support address (SUPPORT_EMAIL, default support@cleartally.in) when mail is set up.
 */
class SupportController extends Controller
{
    public function __construct(private MailService $mail) {}

    public static function address(): string
    {
        return (string) config('services.support_email', 'support@cleartally.in');
    }

    public function mine(Request $request)
    {
        return ['email' => self::address(), 'tickets' => SupportTicket::where('user_id', $request->user()->id)->whereNull('partner_id')->latest('id')->limit(30)->get()];
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'subject' => 'required|string|max:150',
            'message' => 'required|string|max:5000',
            'contact' => 'nullable|string|max:120',
        ]);
        $user = $request->user();
        $company = ($id = $request->header('X-Company-Id')) ? $user->companies()->whereKey($id)->first() : null;
        $t = SupportTicket::create($data + ['user_id' => $user->id, 'tenant_id' => $user->tenant_id, 'company_id' => $company?->id, 'status' => 'open']);

        if ($this->mail->configured()) {
            try {
                $this->mail->send(self::address(), "Support #{$t->id}: {$t->subject}", $this->html($t, $user->name, $user->email, $company), [], $user->email);
                $t->update(['emailed' => true]);
            } catch (Throwable $e) {
                Log::warning('Support mail failed', ['ticket' => $t->id, 'error' => $e->getMessage()]);
            }
        }

        return response()->json($t->fresh(), 201);
    }

    public function adminList(Request $request)
    {
        abort_unless($request->user()?->is_super_admin, 403);

        return SupportTicket::whereNull('partner_id')->orderByRaw("case status when 'open' then 0 else 1 end")->latest('id')->limit(300)->get()
            ->map(function (SupportTicket $t) {
                $u = User::find($t->user_id);

                return [...$t->toArray(), 'user' => $u?->only(['name', 'email', 'phone']), 'company' => $t->company_id ? Company::withoutGlobalScopes()->find($t->company_id)?->name : null,
                    'customer_code' => $t->tenant_id ? Tenant::find($t->tenant_id)?->customer_code : null];
            });
    }

    public function adminReply(Request $request, SupportTicket $ticket)
    {
        abort_unless($request->user()?->is_super_admin, 403);
        $data = $request->validate(['reply' => 'nullable|string|max:3000', 'status' => 'required|in:open,answered,closed']);
        $ticket->update(['status' => $data['status']] + (! empty($data['reply']) ? ['reply' => $data['reply'], 'replied_at' => now()] : []));
        $u = User::find($ticket->user_id);
        if (! empty($data['reply']) && $u && $this->mail->configured()) {
            try {
                $this->mail->send($u->email, "Re: {$ticket->subject} (ClearTally support)", '<p>'.nl2br(e($data['reply'])).'</p><p>ClearTally support</p>', [], self::address());
            } catch (Throwable $e) {
                Log::warning('Support reply mail failed', ['ticket' => $ticket->id, 'error' => $e->getMessage()]);
            }
        }

        return $ticket->fresh();
    }

    private function html(SupportTicket $t, string $name, string $email, ?Company $company): string
    {
        $rows = ['From' => "$name ($email)", 'Contact' => $t->contact, 'Company' => $company?->name, 'GSTIN' => $company?->gstin, 'Customer ID' => $t->tenant_id ? Tenant::find($t->tenant_id)?->customer_code : null];
        $list = collect($rows)->filter()->map(fn ($v, $k) => '<b>'.e($k).':</b> '.e($v))->implode('<br>');

        return '<h3>'.e($t->subject)."</h3><p>{$list}</p><hr><p>".nl2br(e($t->message)).'</p>';
    }
}
