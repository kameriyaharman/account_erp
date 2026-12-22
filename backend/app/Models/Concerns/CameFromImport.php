<?php

namespace App\Models\Concerns;

use App\Models\ImportRun;

/** Rows made while a data import runs get its id (import_run_id), so that import can be undone. */
trait CameFromImport
{
    public static function bootCameFromImport(): void
    {
        static::creating(function ($model) {
            if (ImportRun::$active !== null && empty($model->import_run_id)) {
                $model->import_run_id = ImportRun::$active;
            }
        });
    }
}
