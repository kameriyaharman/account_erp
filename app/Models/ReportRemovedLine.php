<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use Illuminate\Database\Eloquent\Model;

/** A voucher a user removed from one ledger / register view. It only hides the line there; the books stay as they are. */
class ReportRemovedLine extends Model
{
    use BelongsToCompany;

    protected $fillable = ['company_id', 'user_id', 'report_key', 'voucher_id'];
}
