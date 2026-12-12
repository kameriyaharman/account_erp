<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use App\Models\Concerns\StoresPlainDates;
use Illuminate\Database\Eloquent\Model;

class FinancialYear extends Model
{
    use StoresPlainDates;

    protected array $plainDates = ['start_date', 'end_date', 'locked_until'];

    use BelongsToCompany;

    protected $fillable = ['company_id', 'start_date', 'end_date', 'locked_until', 'is_closed'];

    protected function casts(): array
    {
        return ['start_date' => 'date', 'end_date' => 'date', 'locked_until' => 'date', 'is_closed' => 'boolean'];
    }
}
