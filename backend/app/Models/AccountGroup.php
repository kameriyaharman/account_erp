<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class AccountGroup extends Model
{
    use BelongsToCompany;

    protected $fillable = ['company_id', 'parent_id', 'name', 'nature', 'affects_gross_profit', 'system_code', 'sort'];

    protected function casts(): array
    {
        return ['affects_gross_profit' => 'boolean'];
    }

    public function parent(): BelongsTo
    {
        return $this->belongsTo(AccountGroup::class, 'parent_id');
    }

    public function children(): HasMany
    {
        return $this->hasMany(AccountGroup::class, 'parent_id');
    }

    public function ledgers(): HasMany
    {
        return $this->hasMany(Ledger::class, 'group_id');
    }

    /** Top-level (primary) group this group sits under. */
    public function primary(): AccountGroup
    {
        $group = $this;
        while ($group->parent_id) {
            $group = $group->parent;
        }

        return $group;
    }
}
