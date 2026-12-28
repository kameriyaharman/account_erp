<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use App\Models\Concerns\CameFromImport;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class AccountGroup extends Model
{
    use BelongsToCompany, CameFromImport;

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

    /** Tally-style bank OD / OCC / cash credit group names (Tally: "Bank OD A/c", "Bank OCC A/c"). */
    public const BANK_NAME = '/\bbank\s*(od|o\.d\.|occ|cc|c\.c\.)\b|\b(od|occ|cc)\s*(a\/c|account)|overdraft|cash\s*credit/i';

    /** True when ledgers in this group are bank accounts: under Bank Accounts or Bank OD, or a bank OD / CC group by name. */
    public function isBankGroup(): bool
    {
        for ($g = $this, $n = 0; $g && $n < 20; $g = $g->parent, $n++) {
            if (in_array($g->system_code, ['bank_accounts', 'bank_od'], true) || preg_match(self::BANK_NAME, $g->name)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Group id => 'customer' (under Sundry Debtors) or 'supplier' (under Sundry Creditors), sub-groups included.
     * A party in a sub-group like "Dealers" or "Merta City" is still a customer or supplier.
     */
    public static function partySides(): array
    {
        $groups = static::get(['id', 'parent_id', 'system_code'])->keyBy('id');
        $sides = [];
        foreach ($groups as $g) {
            for ($x = $g, $n = 0; $x && $n < 20; $x = $groups->get($x->parent_id), $n++) {
                if ($x->system_code === 'sundry_debtors' || $x->system_code === 'sundry_creditors') {
                    $sides[$g->id] = $x->system_code === 'sundry_creditors' ? 'supplier' : 'customer';
                    break;
                }
            }
        }

        return $sides;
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
