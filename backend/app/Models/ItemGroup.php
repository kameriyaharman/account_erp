<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use App\Models\Concerns\CameFromImport;
use Illuminate\Database\Eloquent\Model;

/** A category of items, like Tally's stock groups. A group can sit under another group. */
class ItemGroup extends Model
{
    use BelongsToCompany, CameFromImport;

    protected $fillable = ['company_id', 'name', 'parent_id'];
}
