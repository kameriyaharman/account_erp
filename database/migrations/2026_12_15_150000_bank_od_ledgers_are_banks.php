<?php

use App\Models\AccountGroup;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // Accounts under a bank OD / OCC / cash credit group (e.g. Tally's "Bank OD A/c") were saved as "general",
        // so they did not show in contra entries, bank book or bank statement upload. Make them bank accounts.
        $groups = AccountGroup::withoutGlobalScopes()->get()->keyBy('id');
        $bank = [];
        foreach ($groups as $g) {
            for ($x = $g, $n = 0; $x && $n < 20; $x = $groups[$x->parent_id] ?? null, $n++) {
                if (in_array($x->system_code, ['bank_accounts', 'bank_od'], true) || preg_match(AccountGroup::BANK_NAME, $x->name)) {
                    $bank[] = $g->id;
                    break;
                }
            }
        }
        foreach (array_chunk($bank, 500) as $ids) {
            DB::table('ledgers')->whereIn('group_id', $ids)->where('type', 'general')->whereNull('system_code')->update(['type' => 'bank']);
        }
    }

    public function down(): void
    {
        // nothing to undo: the type can be changed back in Accounts
    }
};
