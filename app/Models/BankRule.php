<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use Illuminate\Database\Eloquent\Model;

class BankRule extends Model
{
    use BelongsToCompany;

    protected $fillable = ['company_id', 'pattern', 'ledger_id', 'hits'];
}
