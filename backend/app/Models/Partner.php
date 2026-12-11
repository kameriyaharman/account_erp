<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** A ClearTally partner (reseller). Linked to one login (users row) with no company of its own. */
class Partner extends Model
{
    protected $guarded = ['id'];

    protected $hidden = ['pan', 'pan_hash', 'bank_account', 'photo_path', 'pan_doc_path', 'aadhaar_doc_path', 'bank_doc_path'];

    protected $appends = ['pan_masked', 'bank_account_masked', 'has_photo', 'has_pan_doc', 'has_aadhaar_doc', 'has_bank_doc'];

    protected function casts(): array
    {
        return [
            'pan' => 'encrypted',
            'bank_account' => 'encrypted',
            'two_factor' => 'boolean',
            'commission_value' => 'float',
            'renewal_value' => 'float',
            'kyc_submitted_at' => 'datetime',
            'kyc_decided_at' => 'datetime',
            'email_verified_at' => 'datetime',
        ];
    }

    public static function panHash(string $pan): string
    {
        return hash_hmac('sha256', strtoupper(trim($pan)), (string) config('app.key'));
    }

    public function getPanMaskedAttribute(): ?string
    {
        $p = $this->pan;

        return $p ? substr($p, 0, 2).'XXXX'.substr($p, -4) : null;
    }

    public function getBankAccountMaskedAttribute(): ?string
    {
        return $this->bank_account_last4 ? 'XXXXXX'.$this->bank_account_last4 : null;
    }

    public function getHasPhotoAttribute(): bool { return (bool) $this->photo_path; }
    public function getHasPanDocAttribute(): bool { return (bool) $this->pan_doc_path; }
    public function getHasAadhaarDocAttribute(): bool { return (bool) $this->aadhaar_doc_path; }
    public function getHasBankDocAttribute(): bool { return (bool) $this->bank_doc_path; }

    public function user(): BelongsTo { return $this->belongsTo(User::class); }
    public function tenants(): HasMany { return $this->hasMany(Tenant::class); }
    public function commissions(): HasMany { return $this->hasMany(CommissionEntry::class); }
    public function withdrawals(): HasMany { return $this->hasMany(PartnerWithdrawal::class); }
    public function notifications(): HasMany { return $this->hasMany(PartnerNotification::class); }
    public function isActive(): bool { return $this->status === 'active'; }
}
