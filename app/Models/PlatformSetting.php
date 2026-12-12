<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Crypt;
use Throwable;

/** Service-wide settings kept by the master admin (encrypted at rest). */
class PlatformSetting extends Model
{
    protected $primaryKey = 'key';

    public $incrementing = false;

    protected $keyType = 'string';

    protected $fillable = ['key', 'value'];

    public static function get(string $key, ?string $default = null): ?string
    {
        $raw = static::find($key)?->value;
        if ($raw === null) {
            return $default;
        }
        try {
            return Crypt::decryptString($raw);
        } catch (Throwable) {
            return $default;
        }
    }

    public static function put(string $key, ?string $value): void
    {
        $value === null || $value === ''
            ? static::where('key', $key)->delete()
            : static::updateOrCreate(['key' => $key], ['value' => Crypt::encryptString($value)]);
    }
}
