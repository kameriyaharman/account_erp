<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** One automatic email that was sent (or failed). */
class EmailLog extends Model
{
    public $timestamps = false;

    protected $fillable = ['event', 'to', 'subject', 'status', 'provider', 'provider_id', 'error', 'created_at'];

    protected $casts = ['created_at' => 'datetime'];
}
