<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use Illuminate\Database\Eloquent\Model;

/** A GSTR-2A / 2B file the user downloaded from the GST portal and uploaded for one month. */
class Gstr2aImport extends Model
{
    use BelongsToCompany;

    protected $fillable = ['company_id', 'period', 'kind', 'file_name', 'invoices', 'uploaded_by'];

    protected function casts(): array
    {
        return ['invoices' => 'array'];
    }
}
