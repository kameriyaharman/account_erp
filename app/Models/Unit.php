<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use App\Models\Concerns\CameFromImport;
use App\Support\Uqc;
use Illuminate\Database\Eloquent\Model;

class Unit extends Model
{
    use BelongsToCompany, CameFromImport;

    protected $fillable = ['company_id', 'name', 'uqc', 'decimals'];

    protected $appends = ['label'];

    /** "KGS - Kilograms" for GST codes, otherwise the name as typed. */
    public function getLabelAttribute(): string
    {
        $desc = Uqc::CODES[$this->uqc] ?? null;

        return $desc && $this->name === $this->uqc ? "{$this->name} - {$desc}" : $this->name;
    }
}
