<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Master admin's changes to an automatic email (see App\Services\EmailNotifier::EVENTS). */
class EmailTemplate extends Model
{
    protected $primaryKey = 'key';

    public $incrementing = false;

    protected $keyType = 'string';

    protected $fillable = ['key', 'enabled', 'subject', 'body'];

    protected $casts = ['enabled' => 'boolean'];
}
