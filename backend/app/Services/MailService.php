<?php

namespace App\Services;

use Illuminate\Support\Facades\Http;
use RuntimeException;

/**
 * Sends mail through Brevo's HTTPS API (free plan: 300 mails a day). Railway's lower plans block SMTP,
 * so an HTTPS mail service is the free way that works. Set BREVO_API_KEY and MAIL_FROM_ADDRESS
 * (a sender verified in Brevo) on the server.
 */
class MailService
{
    public function configured(): bool
    {
        return (bool) config('services.brevo.key') && (bool) config('mail.from.address');
    }

    /** @param array<int, array{name: string, path: string}> $files */
    public function send(string $to, string $subject, string $html, array $files = [], ?string $replyTo = null): void
    {
        if (! $this->configured()) {
            throw new RuntimeException('Email is not set up on the server yet.');
        }
        $res = Http::withHeaders(['api-key' => config('services.brevo.key'), 'accept' => 'application/json'])
            ->timeout(30)->post('https://api.brevo.com/v3/smtp/email', array_filter([
                'sender' => ['email' => config('mail.from.address'), 'name' => config('mail.from.name', 'ClearTally')],
                'to' => [['email' => $to]],
                'replyTo' => $replyTo ? ['email' => $replyTo] : null,
                'subject' => $subject,
                'htmlContent' => $html,
                'attachment' => $files ? array_map(fn ($f) => ['name' => $f['name'], 'content' => base64_encode(file_get_contents($f['path']))], $files) : null,
            ]));
        if (! $res->successful()) {
            throw new RuntimeException('The mail service said: '.($res->json('message') ?? $res->status()));
        }
    }
}
