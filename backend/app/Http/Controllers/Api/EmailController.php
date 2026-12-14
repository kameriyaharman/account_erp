<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\EmailLog;
use App\Models\EmailTemplate;
use App\Models\PlatformSetting;
use App\Services\EmailNotifier;
use App\Services\MailService;
use App\Services\PartnerService;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Throwable;

/** Master admin: Resend key + sender, which automatic emails go out, their words, and the email log. */
class EmailController extends Controller
{
    public function __construct(private MailService $mail, private EmailNotifier $notifier) {}

    public function show(Request $request)
    {
        $this->guard($request);

        return $this->view();
    }

    public function saveSettings(Request $request)
    {
        $this->guard($request);
        $data = $request->validate([
            'api_key' => ['nullable', 'string', 'max:120', 'regex:/^re_[A-Za-z0-9_]+$/'],
            'remove_key' => 'boolean',
            'from_email' => 'nullable|email|max:150',
            'from_name' => 'nullable|string|max:80',
            'admin_email' => 'nullable|email|max:150',
        ], ['api_key.regex' => 'A Resend API key starts with re_']);
        if (! empty($data['api_key'])) { // write-only: empty keeps the saved key
            PlatformSetting::put('resend_api_key', $data['api_key']);
        } elseif ($data['remove_key'] ?? false) {
            PlatformSetting::put('resend_api_key', null);
        }
        foreach (['from_email' => 'mail_from_email', 'from_name' => 'mail_from_name', 'admin_email' => 'mail_admin_email'] as $in => $key) {
            if (array_key_exists($in, $data)) {
                PlatformSetting::put($key, $data[$in]);
            }
        }
        app(PartnerService::class)->log(null, 'email_settings', 'Email settings updated');

        return $this->view();
    }

    /** Sends a sample mail so the admin can see it works. */
    public function test(Request $request)
    {
        $this->guard($request);
        $data = $request->validate(['to' => 'required|email', 'key' => ['nullable', Rule::in(array_keys(EmailNotifier::EVENTS))]]);
        abort_unless($this->mail->configured(), 422, 'Email is not set up yet. Save the Resend API key and the "From" email first.');
        $key = $data['key'] ?? 'customer_welcome';
        [$subject, $html] = $this->notifier->render($key, $request->user()->name, $this->sample());
        try {
            $this->mail->send($data['to'], '[Test] '.$subject, $html);
        } catch (Throwable $e) {
            abort(422, $e->getMessage());
        }
        EmailLog::create(['event' => 'test', 'to' => $data['to'], 'subject' => mb_substr('[Test] '.$subject, 0, 200), 'status' => 'sent', 'provider' => $this->mail->provider(), 'provider_id' => $this->mail->lastId, 'created_at' => now()]);

        return ['sent' => true, 'id' => $this->mail->lastId];
    }

    public function saveTemplate(Request $request, string $key)
    {
        $this->guard($request);
        abort_unless(isset(EmailNotifier::EVENTS[$key]), 404);
        $data = $request->validate(['enabled' => 'boolean', 'subject' => 'nullable|string|max:200', 'body' => 'nullable|string|max:5000', 'reset' => 'boolean']);
        $e = EmailNotifier::EVENTS[$key];
        $t = EmailTemplate::firstOrNew(['key' => $key]);
        if (array_key_exists('enabled', $data)) {
            $t->enabled = $data['enabled'];
        }
        if ($data['reset'] ?? false) {
            $t->subject = null;
            $t->body = null;
        } else {
            if (array_key_exists('subject', $data)) {
                $t->subject = trim((string) $data['subject']) === '' || trim($data['subject']) === $e[3] ? null : trim($data['subject']);
            }
            if (array_key_exists('body', $data)) {
                $t->body = trim((string) $data['body']) === '' || trim($data['body']) === $e[4] ? null : trim($data['body']);
            }
        }
        $t->enabled ??= true;
        $t->save();

        return $this->view();
    }

    /** Preview of one email with sample values (also for unsaved words). */
    public function preview(Request $request, string $key)
    {
        $this->guard($request);
        abort_unless(isset(EmailNotifier::EVENTS[$key]), 404);
        $data = $request->validate(['subject' => 'nullable|string|max:200', 'body' => 'nullable|string|max:5000']);
        [$subject, $html] = $this->notifier->render($key, 'Amit Gupta', $this->sample(), $data['subject'] ?? null, $data['body'] ?? null);

        return ['subject' => $subject, 'html' => $html];
    }

    private function sample(): array
    {
        return [
            'business' => 'Gupta Stores', 'customer_code' => 'CT000123', 'email' => 'amit@example.com', 'phone' => '98XXXXXX10', 'mobile' => '98XXXXXX10',
            'trial_ends' => now()->addDays(14)->format('d-m-Y'), 'partner_name' => 'Ravi Sharma', 'partner_code' => 'CTP00012', 'city' => 'Indore',
            'source' => 'Website sign-up', 'reason' => 'PAN photo is not clear', 'plan' => 'ClearTally Professional', 'months' => 12, 'ref' => 'SUB000045',
            'amount' => EmailNotifier::money(7999), 'gst' => EmailNotifier::money(1439.82), 'total' => EmailNotifier::money(9438.82), 'payment_ref' => 'pay_XXXXXXXX',
            'starts_on' => now()->format('d-m-Y'), 'ends_on' => now()->addMonths(12)->subDay()->format('d-m-Y'),
            'title' => 'Commission credited: ₹1,599.80', 'message' => 'Customer Gupta Stores paid for ClearTally Professional.',
            'set_password_url' => $this->notifier->url('/set-password'), 'kyc_url' => $this->notifier->url('/partner/kyc'), 'portal_url' => $this->notifier->url('/partner'),
            'admin_url' => $this->notifier->url('/admin/partners'), 'pay_url' => $this->notifier->url('/pay/sample'),
        ];
    }

    private function guard(Request $request): void
    {
        abort_unless($request->user()?->is_super_admin, 403, 'Only the master admin can open this.');
        abort_if(str_starts_with((string) $request->user()->currentAccessToken()?->name, 'admin-view:'), 403);
    }

    private function view(): array
    {
        $key = PlatformSetting::get('resend_api_key');

        return [
            'provider' => $this->mail->provider(), 'configured' => $this->mail->configured(),
            'has_key' => (bool) $key, 'key_hint' => $key ? substr($key, 0, 6).'…'.substr($key, -4) : null, 'env_key' => ! $key && config('services.resend.key'),
            'from_email' => $this->mail->fromAddress(), 'from_name' => $this->mail->fromName(), 'admin_email' => $this->mail->adminAddress(),
            'templates' => $this->notifier->all(),
            'stats' => ['sent_today' => EmailLog::where('status', 'sent')->where('created_at', '>=', today())->count(), 'failed_7d' => EmailLog::where('status', 'failed')->where('created_at', '>=', now()->subDays(7))->count()],
            'log' => EmailLog::latest('id')->limit(50)->get(),
        ];
    }
}
