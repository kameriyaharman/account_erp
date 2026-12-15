<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use App\Models\Concerns\StoresPlainDates;
use Illuminate\Database\Eloquent\Model;

class VoucherSeries extends Model
{
    public const NUMBERING = ['auto', 'auto_manual'];

    /** True when the bill no. can be typed on the bill (Automatic, manual override). */
    public function manualAllowed(): bool
    {
        return ($this->numbering ?? 'auto_manual') !== 'auto';
    }

    use StoresPlainDates;

    protected array $plainDates = ['fy_start'];

    use BelongsToCompany;

    protected $table = 'voucher_series';

    protected $fillable = ['company_id', 'voucher_type', 'name', 'prefix', 'include_fy', 'fy_start', 'next_number', 'pad', 'numbering'];

    protected function casts(): array
    {
        return ['fy_start' => 'date', 'include_fy' => 'boolean'];
    }
}
