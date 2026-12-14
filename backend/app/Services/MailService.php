<?php

namespace App\Services;

use App\Models\PlatformSetting;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Mail;
use RuntimeException;

/**
 * Sends mail. The first one that is set up wins:
 *  1. Resend (resend.com) - key + sender saved by the master admin in Admin > Emails (or RESEND_API_KEY in .env)
 *  2. Brevo (BREVO_API_KEY)
 *  3. The server's own SMTP / sendmail (MAIL_MAILER=smtp or sendmail)
 */
class MailService
{
    /** Provider id of the last mail sent (Resend / Brevo message id), for the email log. */
    public ?string $lastId = null;

    public function configured(): bool
    {
        return (bool) $this->fromAddress() && $this->provider() !== null;
    }

    /** resend | brevo | smtp | null */
    public function provider(): ?string
    {
        return match (true) {
            (bool) $this->resendKey() => 'resend',
            (bool) config('services.brevo.key') => 'brevo',
            in_array(config('mail.default'), ['smtp', 'sendmail'], true) => 'smtp',
            default => null,
        };
    }

    public function resendKey(): ?string
    {
        return PlatformSetting::get('resend_api_key') ?: config('services.resend.key');
    }

    public function fromAddress(): ?string
    {
        return PlatformSetting::get('mail_from_email') ?: config('mail.from.address');
    }

    public function fromName(): string
    {
        $name = PlatformSetting::get('mail_from_name') ?: (string) config('mail.from.name');

        return $name && $name !== 'Laravel' ? $name : 'ClearTally';
    }

    /** Where admin alerts go (new sign-up, KYC waiting, payment received). */
    public function adminAddress(): string
    {
        return PlatformSetting::get('mail_admin_email') ?: (string) config('services.support_email', 'support@cleartally.in');
    }

    /** @param array<int, array{name: string, path: string}> $files */
    public function send(string $to, string $subject, string $html, array $files = [], ?string $replyTo = null): void
    {
        $this->lastId = null;
        $provider = $this->provider();
        if (! $this->configured()) {
            throw new RuntimeException('Email is not set up on the server yet.');
        }
        if ($provider === 'resend') {
            $res = Http::withToken((string) $this->resendKey())->acceptJson()->timeout(20)
                ->post('https://api.resend.com/emails', array_filter([
                    'from' => $this->fromName().' <'.$this->fromAddress().'>',
                    'to' => [$to],
                    'reply_to' => $replyTo,
                    'subject' => $subject,
                    'html' => $html,
                    'attachments' => $files ? array_map(fn ($f) => ['filename' => $f['name'], 'content' => base64_encode(file_get_contents($f['path']))], $files) : null,
                ]));
            if (! $res->successful()) {
                throw new RuntimeException('Resend said: '.($res->json('message') ?? 'HTTP '.$res->status()));
            }
            $this->lastId = $res->json('id');

            return;
        }
        if ($provider === 'brevo') {
            $res = Http::withHeaders(['api-key' => config('services.brevo.key'), 'accept' => 'application/json'])
                ->timeout(30)->post('https://api.brevo.com/v3/smtp/email', array_filter([
                    'sender' => ['email' => $this->fromAddress(), 'name' => $this->fromName()],
                    'to' => [['email' => $to]],
                    'replyTo' => $replyTo ? ['email' => $replyTo] : null,
                    'subject' => $subject,
                    'htmlContent' => $html,
                    'attachment' => $files ? array_map(fn ($f) => ['name' => $f['name'], 'content' => base64_encode(file_get_contents($f['path']))], $files) : null,
                ]));
            if (! $res->successful()) {
                throw new RuntimeException('The mail service said: '.($res->json('message') ?? $res->status()));
            }
            $this->lastId = $res->json('messageId');

            return;
        }
        Mail::html($html, function ($m) use ($to, $subject, $files, $replyTo) {
            $m->from($this->fromAddress(), $this->fromName())->to($to)->subject($subject);
            if ($replyTo) {
                $m->replyTo($replyTo);
            }
            foreach ($files as $f) {
                $m->attach($f['path'], ['as' => $f['name']]);
            }
        });
    }
}
