<?php

namespace App\Services;

use App\Models\EmailLog;
use App\Models\EmailTemplate;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Automatic emails (welcome, KYC, payment). The words live here; the master admin can switch any
 * email off or change its subject and text in Admin > Emails. Words in {curly brackets} are filled in.
 * Sending never breaks the action that caused it: a failure is only written to the email log.
 */
class EmailNotifier
{
    /** key => [group, who gets it, label, subject, body, button label, button link variable] */
    public const EVENTS = [
        'customer_welcome' => ['Sign-up', 'customer', 'Welcome mail after sign-up',
            'Welcome to ClearTally, {name}',
            "Your ClearTally account for {business} is ready.\nCustomer ID: {customer_code}\nYour free trial runs till {trial_ends}.\n\nCreate your first bill, add parties and items, and see GST reports in one place. If you need help, just reply to this mail.",
            'Open ClearTally', 'login_url'],
        'customer_invite' => ['Sign-up', 'customer', 'Account made by a partner (set password)',
            'Your ClearTally account is ready',
            "{partner_name} has made a ClearTally account for {business}.\nCustomer ID: {customer_code}\nLogin email: {email}\n\nClick the button to set your password. The link works for 7 days.",
            'Set my password', 'set_password_url'],
        'admin_new_customer' => ['Sign-up', 'admin', 'Alert to admin: new customer signed up',
            'New sign-up: {business}',
            "{name} ({email}, {phone}) signed up.\nBusiness: {business}\nCustomer ID: {customer_code}\nSource: {source}",
            null, null],
        'partner_welcome' => ['Partner & KYC', 'partner', 'Welcome mail to a new partner (asks for KYC)',
            'Welcome to the ClearTally Partner Program',
            "Your partner ID is {partner_code}.\n\nNext step: upload your photo, PAN, Aadhaar and bank proof under KYC & Bank Details. Your account is switched on after we approve the KYC.",
            'Upload KYC', 'kyc_url'],
        'admin_new_partner' => ['Partner & KYC', 'admin', 'Alert to admin: new partner signed up',
            'New partner: {name} ({partner_code})',
            '{name} ({email}, {mobile}) from {city} joined the partner program.',
            'Open partner', 'admin_url'],
        'kyc_reminder' => ['Partner & KYC', 'partner', 'KYC reminder (2 and 7 days after sign-up)',
            'Reminder: upload your KYC to start earning',
            "Your partner account {partner_code} is waiting for KYC.\nUpload your photo, PAN and Aadhaar under KYC & Bank Details. It takes 2 minutes.",
            'Upload KYC', 'kyc_url'],
        'kyc_submitted' => ['Partner & KYC', 'partner', 'KYC received',
            'We got your KYC documents',
            'Thank you. Your KYC documents for partner ID {partner_code} are with our team. We will check them and mail you the result, mostly within 1 working day.',
            null, null],
        'admin_kyc_submitted' => ['Partner & KYC', 'admin', 'Alert to admin: KYC waiting for check',
            'KYC to check: {name} ({partner_code})',
            '{name} uploaded KYC documents. Please check and approve or reject.',
            'Check KYC', 'admin_url'],
        'kyc_approved' => ['Partner & KYC', 'partner', 'KYC approved',
            'KYC approved. Your partner account is active',
            "Good news! Your KYC is approved and partner ID {partner_code} is active.\nYou can now add customers and earn commission.",
            'Open partner portal', 'portal_url'],
        'kyc_rejected' => ['Partner & KYC', 'partner', 'KYC rejected',
            'KYC not approved: please upload again',
            "We could not approve your KYC.\nReason: {reason}\n\nPlease upload the documents again under KYC & Bank Details.",
            'Upload KYC', 'kyc_url'],
        'payment_link' => ['Payment', 'customer', 'Payment link for a plan (raised by partner or admin)',
            'Pay for your ClearTally plan: {plan}',
            "A subscription is waiting for payment.\nPlan: {plan} ({months} months)\nReference: {ref}\nAmount: {amount} + GST {gst} = {total} (rounded off)\n\nPay online with UPI, card or net banking. Your plan starts as soon as the payment is done.",
            'Pay now', 'pay_url'],
        'payment_received' => ['Payment', 'customer', 'Payment receipt to customer',
            'Payment received: {plan}',
            "Thank you! We got your payment.\nPlan: {plan}\nReference: {ref}\nAmount paid: {total} (plan {amount} + GST {gst}, rounded off)\nPayment ID: {payment_ref}\nValid from {starts_on} to {ends_on}.",
            'Open ClearTally', 'login_url'],
        'admin_payment_received' => ['Payment', 'admin', 'Alert to admin: payment received',
            'Payment received: {total} from {business}',
            "{business} ({customer_code}) paid {total} for {plan}.\nReference: {ref}\nPayment ID: {payment_ref}\nPartner: {partner_name}",
            null, null],
        'partner_updates' => ['Partner & KYC', 'partner', 'Other partner updates (commission, reminders, tickets)',
            'ClearTally Partner: {title}',
            "{title}\n\n{message}",
            null, null],
    ];

    public function __construct(private MailService $mail) {}

    /** Admin view of every email: built-in words, saved changes, on/off. */
    public function all(): array
    {
        $saved = EmailTemplate::all()->keyBy('key');

        return collect(self::EVENTS)->map(function ($e, $key) use ($saved) {
            $t = $saved->get($key);

            return [
                'key' => $key, 'group' => $e[0], 'to' => $e[1], 'label' => $e[2],
                'enabled' => $t ? (bool) $t->enabled : true,
                'subject' => $t?->subject ?: $e[3], 'body' => $t?->body ?: $e[4],
                'changed' => (bool) ($t?->subject || $t?->body),
                'default_subject' => $e[3], 'default_body' => $e[4], 'button' => $e[5],
                'fields' => $this->fields($e),
            ];
        })->values()->all();
    }

    /** @return list<string> the {words} this email can use */
    private function fields(array $e): array
    {
        preg_match_all('/\{(\w+)\}/', $e[3].' '.$e[4], $m);

        return array_values(array_unique($m[1]));
    }

    public function enabled(string $key): bool
    {
        $t = EmailTemplate::find($key);

        return $t ? (bool) $t->enabled : true;
    }

    /** Mail to the admin alert address. */
    public function toAdmin(string $key, array $vars): void
    {
        $this->send($key, $this->mail->adminAddress(), 'Admin', $vars);
    }

    /**
     * Sends one of the emails above. Inside a database transaction it waits until the transaction is saved.
     * Returns false when it was not sent (mail not set up, switched off, or failed).
     */
    public function send(string $key, ?string $to, ?string $name, array $vars = []): bool
    {
        if (! $to || ! isset(self::EVENTS[$key]) || ! $this->mail->configured() || ! $this->enabled($key)) {
            return false;
        }
        if (DB::transactionLevel() > 0) {
            DB::afterCommit(fn () => $this->deliver($key, $to, $name, $vars));

            return true;
        }

        return $this->deliver($key, $to, $name, $vars);
    }

    private function deliver(string $key, string $to, ?string $name, array $vars): bool
    {
        [$subject, $html] = $this->render($key, $name, $vars);
        try {
            $this->mail->send($to, $subject, $html);
            $this->log($key, $to, $subject, 'sent', null);

            return true;
        } catch (Throwable $e) {
            Log::warning('Email failed', ['event' => $key, 'error' => $e->getMessage()]);
            $this->log($key, $to, $subject, 'failed', $e->getMessage());

            return false;
        }
    }

    /** @return array{0: string, 1: string} subject and HTML */
    public function render(string $key, ?string $name, array $vars, ?string $subject = null, ?string $body = null): array
    {
        $e = self::EVENTS[$key];
        $t = ($subject === null || $body === null) ? EmailTemplate::find($key) : null;
        $subject ??= $t?->subject ?: $e[3];
        $body ??= $t?->body ?: $e[4];
        $vars += ['name' => $name ?? 'there', 'login_url' => $this->url('/login')];
        $fill = fn (string $s, bool $html) => preg_replace_callback('/\{(\w+)\}/', function ($m) use ($vars, $html) {
            $v = array_key_exists($m[1], $vars) ? (string) ($vars[$m[1]] ?? '') : $m[0];

            return $html ? e($v) : $v;
        }, $s);
        $subject = trim(preg_replace('/\s+/', ' ', $fill($subject, false)));
        $paras = array_map(fn ($p) => '<p style="margin:0 0 14px">'.nl2br($fill(e($p), true)).'</p>', preg_split("/\n\s*\n/", trim($body)));
        $button = '';
        if ($e[5] && ! empty($vars[$e[6]])) {
            $button = '<p style="margin:22px 0"><a href="'.e($vars[$e[6]]).'" style="background:#0D2D57;color:#ffffff;text-decoration:none;font-weight:600;padding:11px 22px;border-radius:10px;display:inline-block">'.e($e[5]).'</a></p>';
        }
        $html = '<div style="background:#f1f5f9;padding:24px 12px;font-family:Segoe UI,Arial,sans-serif">'
            .'<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e2e8f0">'
            .'<div style="padding:18px 24px;border-bottom:3px solid #127A6E;font-size:22px;font-weight:800"><span style="color:#0D2D57">Clear</span><span style="color:#127A6E">Tally</span></div>'
            .'<div style="padding:22px 24px;font-size:14.5px;line-height:1.6;color:#0f172a">'
            .'<p style="margin:0 0 14px">Hello '.e($vars['name']).',</p>'.implode('', $paras).$button
            .'</div><div style="padding:14px 24px;background:#f8fafc;color:#64748b;font-size:12px">This is an automatic mail from ClearTally. For help write to '.e((string) config('services.support_email', 'support@cleartally.in')).'.</div>'
            .'</div></div>';

        return [$subject, $html];
    }

    public function url(string $path): string
    {
        return rtrim((string) config('app.url'), '/').$path;
    }

    public static function money(float|int|string|null $v): string
    {
        $v = (float) $v;
        $neg = $v < 0;
        [$int, $dec] = explode('.', number_format(abs($v), 2, '.', ''));
        $last3 = substr($int, -3);
        $rest = substr($int, 0, -3);
        $rest = $rest !== '' ? preg_replace('/\B(?=(\d{2})+(?!\d))/', ',', $rest).',' : '';

        return ($neg ? '-' : '').'₹'.$rest.$last3.'.'.$dec;
    }

    private function log(string $key, string $to, string $subject, string $status, ?string $error): void
    {
        try {
            EmailLog::create(['event' => $key, 'to' => $to, 'subject' => mb_substr($subject, 0, 200), 'status' => $status, 'provider' => $this->mail->provider(),
                'provider_id' => $this->mail->lastId, 'error' => $error ? mb_substr($error, 0, 300) : null, 'created_at' => now()]);
        } catch (Throwable) {
        }
    }
}
