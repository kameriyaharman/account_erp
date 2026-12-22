<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use Illuminate\Database\Eloquent\Model;

/** A company's e-way bill API login. Secrets are encrypted at rest and never sent back to the browser. */
class EwayAccount extends Model
{
    use BelongsToCompany;

    protected $fillable = ['company_id', 'provider', 'gstin', 'username', 'password', 'client_id', 'client_secret', 'extra', 'session', 'session_expires_at', 'verified_at'];

    protected $hidden = ['username', 'password', 'client_id', 'client_secret', 'extra', 'session'];

    protected function casts(): array
    {
        return [
            'username' => 'encrypted', 'password' => 'encrypted', 'client_id' => 'encrypted', 'client_secret' => 'encrypted',
            'extra' => 'encrypted:array', 'session' => 'encrypted:array',
            'session_expires_at' => 'datetime', 'verified_at' => 'datetime',
        ];
    }

    /** Always the company's current GSTIN (it may have been added or changed after this login was saved). */
    public function getGstinAttribute(?string $value): ?string
    {
        $company = $this->company_id ? Company::withoutGlobalScopes()->find($this->company_id) : null;

        return $company?->gstin ?: $value;
    }

    /** What the settings screen may show: masked, never the secret itself. */
    public function masked(): array
    {
        $mask = fn (?string $v) => $v ? str_repeat('•', 6).substr($v, -2) : null;

        return [
            'provider' => $this->provider, 'gstin' => $this->gstin,
            'username' => $this->username ? mb_substr($this->username, 0, 2).str_repeat('•', max(0, mb_strlen($this->username) - 2)) : null,
            'password_set' => (bool) $this->password, 'client_id' => $mask($this->client_id), 'client_secret_set' => (bool) $this->client_secret,
            'extra' => collect($this->extra ?? [])->map(fn ($v, $k) => match (true) {
                str_contains($k, 'key') || str_contains($k, 'secret') || str_contains($k, 'password') => $v ? 'saved' : null,
                str_contains($k, 'username') => $v ? mb_substr($v, 0, 2).str_repeat('•', max(0, mb_strlen($v) - 2)) : null,
                default => $v,
            })->all(),
            'verified_at' => $this->verified_at?->toIso8601String(),
        ];
    }
}
