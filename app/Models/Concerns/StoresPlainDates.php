<?php

namespace App\Models\Concerns;

use Illuminate\Support\Carbon;

/**
 * Stores the columns listed in $plainDates as Y-m-d (no time part) on every database,
 * so date range filters behave the same on MySQL, PostgreSQL and SQLite.
 */
trait StoresPlainDates
{
    public function setAttribute($key, $value)
    {
        if (in_array($key, $this->plainDates ?? [], true) && $value !== null && $value !== '') {
            $value = Carbon::parse($value)->toDateString();
            $this->attributes[$key] = $value;

            return $this;
        }

        return parent::setAttribute($key, $value);
    }
}
