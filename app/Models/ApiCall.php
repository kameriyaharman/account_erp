<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** One paid API call (no company scope: the master admin reads across accounts). */
class ApiCall extends Model
{
    public const UPDATED_AT = null;

    protected $fillable = ['company_id', 'tenant_id', 'user_id', 'voucher_id', 'provider', 'action', 'ok', 'test', 'credits', 'credits_remaining', 'ref', 'message'];

    protected function casts(): array
    {
        return ['ok' => 'boolean', 'test' => 'boolean'];
    }
}
