<?php

namespace App\Services;

use App\Models\Company;
use App\Models\DataBackup;
use App\Models\ImportRun;
use App\Models\Ledger;
use App\Models\Tenant;
use App\Models\User;
use App\Models\Voucher;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

/**
 * Deleting a party with its entries, all entries of a company, or a whole company.
 * Before anything goes, every row is copied to a gzip file (storage/app/backups) so the master admin
 * can put it back for 30 days (`trash:purge` removes older copies).
 */
class DataTrash
{
    /** Tables that belong to a company (company_id column), in the order they can be deleted (children first). */
    private const COMPANY_TABLES = ['ledger_entries', 'stock_movements', 'bank_statement_lines', 'report_removed_lines', 'vouchers',
        'bank_rules', 'items', 'item_groups', 'units', 'ledgers', 'account_groups', 'financial_years', 'voucher_series', 'eway_accounts',
        'gstr2a_imports', 'import_runs', 'company_user', 'audit_logs', 'api_calls'];

    /** Restore order: parents first. */
    private const RESTORE_ORDER = ['tenants', 'users', 'subscriptions', 'companies', 'account_groups', 'units', 'ledgers', 'item_groups', 'items', 'vouchers', 'voucher_items', 'ledger_entries', 'stock_movements'];

    public const KEEP_DAYS = 30;

    public function __construct(private VoucherService $vouchers) {}

    /** A party and every entry it is in (bills, receipts, journals). Entries are removed through VoucherService. */
    public function deleteParty(Company $company, Ledger $party, ?User $user): DataBackup
    {
        $ids = DB::table('vouchers')->where('company_id', $company->id)->where('party_ledger_id', $party->id)->pluck('id')
            ->merge(DB::table('ledger_entries')->where('ledger_id', $party->id)->pluck('voucher_id'))->unique()->values()->all();
        $rows = $this->voucherRows($ids) + [
            'ledgers' => DB::table('ledgers')->where('id', $party->id)->get()->all(),
            'bank_rules' => DB::table('bank_rules')->where('ledger_id', $party->id)->get()->all(),
        ];
        $backup = $this->store($company, $user, 'party', "Party: {$party->name} and ".count($ids).' entries', $rows);

        DB::transaction(function () use ($ids, $party) {
            foreach (Voucher::whereIn('id', $ids)->get() as $v) {
                $this->vouchers->delete($v);
            }
            DB::table('bank_rules')->where('ledger_id', $party->id)->delete();
            $party->delete();
        });

        return $backup;
    }

    /** Every entry of the company; accounts, items and settings stay (a fresh start, e.g. before importing again). */
    public function deleteEntries(Company $company, ?User $user): DataBackup
    {
        $ids = DB::table('vouchers')->where('company_id', $company->id)->pluck('id')->all();
        $rows = $this->voucherRows($ids) + ['report_removed_lines' => DB::table('report_removed_lines')->where('company_id', $company->id)->get()->all()];
        $backup = $this->store($company, $user, 'entries', 'All entries of '.$company->name.' ('.count($ids).')', $rows);

        // a bulk wipe of the whole books, not a posting: VoucherService one by one would take minutes on large Tally data
        DB::transaction(function () use ($company, $ids) {
            foreach (array_chunk($ids, 500) as $chunk) {
                DB::table('voucher_items')->whereIn('voucher_id', $chunk)->delete();
            }
            DB::table('bank_statement_lines')->where('company_id', $company->id)->whereNotNull('voucher_id')->update(['voucher_id' => null, 'status' => 'pending']);
            foreach (['ledger_entries', 'stock_movements', 'report_removed_lines', 'vouchers'] as $t) {
                DB::table($t)->where('company_id', $company->id)->delete();
            }
            DB::table('voucher_series')->where('company_id', $company->id)->update(['next_number' => 1]);
        });

        return $backup;
    }

    /** The whole company with all its data. Users keep their login and other companies. */
    public function deleteCompany(Company $company, ?User $user): DataBackup
    {
        $rows = ['companies' => DB::table('companies')->where('id', $company->id)->get()->all()];
        foreach (self::COMPANY_TABLES as $t) {
            if (Schema::hasTable($t)) {
                $rows[$t] = DB::table($t)->where('company_id', $company->id)->get()->all();
            }
        }
        $ids = array_map(fn ($v) => $v->id, $rows['vouchers']);
        $rows['voucher_items'] = $this->chunked('voucher_items', 'voucher_id', $ids);
        $backup = $this->store($company, $user, 'company', 'Company: '.$company->name, $rows);

        DB::transaction(function () use ($company, $ids) {
            foreach (array_chunk($ids, 500) as $chunk) {
                DB::table('voucher_items')->whereIn('voucher_id', $chunk)->delete();
            }
            DB::table('account_groups')->where('company_id', $company->id)->update(['parent_id' => null]);
            foreach (self::COMPANY_TABLES as $t) {
                if (Schema::hasTable($t)) {
                    DB::table($t)->where('company_id', $company->id)->delete();
                }
            }
            DB::table('companies')->where('id', $company->id)->delete();
        });

        return $backup;
    }

    /**
     * Master admin: a whole account (e.g. an old test sign-up) with its logins, companies and all their data.
     * One copy holds everything, so "Put back" restores the account as it was.
     */
    public function deleteAccount(Tenant $tenant, ?User $by): DataBackup
    {
        $companyIds = DB::table('companies')->where('tenant_id', $tenant->id)->pluck('id')->all();
        $userIds = DB::table('users')->where('tenant_id', $tenant->id)->pluck('id')->all();
        $rows = [
            'tenants' => DB::table('tenants')->where('id', $tenant->id)->get()->all(),
            'users' => DB::table('users')->where('tenant_id', $tenant->id)->get()->all(),
            'subscriptions' => Schema::hasTable('subscriptions') ? DB::table('subscriptions')->where('tenant_id', $tenant->id)->get()->all() : [],
            'companies' => DB::table('companies')->where('tenant_id', $tenant->id)->get()->all(),
        ];
        foreach (self::COMPANY_TABLES as $t) {
            if (Schema::hasTable($t)) {
                $rows[$t] = $this->chunked($t, 'company_id', $companyIds);
            }
        }
        $voucherIds = array_map(fn ($v) => $v->id, $rows['vouchers']);
        $rows['voucher_items'] = $this->chunked('voucher_items', 'voucher_id', $voucherIds);

        $owner = $rows['users'][0]->email ?? '';
        $label = 'Account: '.$tenant->name.($owner ? " ({$owner})" : '').', '.count($companyIds).' companies';
        $backup = $this->save($tenant->id, null, $by, 'account', $label, $rows);

        DB::transaction(function () use ($tenant, $companyIds, $voucherIds, $userIds) {
            foreach (array_chunk($voucherIds, 500) as $chunk) {
                DB::table('voucher_items')->whereIn('voucher_id', $chunk)->delete();
            }
            DB::table('account_groups')->whereIn('company_id', $companyIds)->update(['parent_id' => null]);
            foreach (self::COMPANY_TABLES as $t) {
                if (Schema::hasTable($t)) {
                    foreach (array_chunk($companyIds, 200) as $chunk) {
                        DB::table($t)->whereIn('company_id', $chunk)->delete();
                    }
                }
            }
            DB::table('companies')->where('tenant_id', $tenant->id)->delete();
            DB::table('personal_access_tokens')->where('tokenable_type', User::class)->whereIn('tokenable_id', $userIds)->delete();
            DB::table('users')->where('tenant_id', $tenant->id)->delete();
            DB::table('tenants')->where('id', $tenant->id)->delete();
        });

        return $backup;
    }

    /**
     * Undoes one data import, once: its entries go, and so do the accounts, items, units and groups it made unless
     * something else now uses them (those stay, and are counted in 'kept'). Accounts it changed get their old opening
     * balance and details back, and the books-begin date moves back if the import moved it. A copy is kept for 30 days.
     *
     * @return array{entries: int, ledgers: int, items: int, units: int, groups: int, kept: int, restored: int}
     */
    public function undoImport(Company $company, ImportRun $run, ?User $user): array
    {
        if ($run->undone_at) {
            throw new RuntimeException('This import was undone already.');
        }
        $tagged = fn (string $t) => DB::table($t)->where('company_id', $company->id)->where('import_run_id', $run->id);
        $ids = $tagged('vouchers')->pluck('id')->all();
        $rows = $this->voucherRows($ids) + ['ledgers' => [], 'items' => [], 'item_groups' => [], 'units' => [], 'account_groups' => []];

        return DB::transaction(function () use ($company, $run, $user, $ids, $rows, $tagged) {
            $out = ['entries' => $this->vouchers->deleteMany($ids), 'ledgers' => 0, 'items' => 0, 'units' => 0, 'groups' => 0, 'kept' => 0, 'restored' => 0];
            $cid = $company->id;

            // what still uses a row after the import's entries are gone
            $usedLedgers = fn (array $chunk) => collect()
                ->merge(DB::table('ledger_entries')->where('company_id', $cid)->whereIn('ledger_id', $chunk)->distinct()->pluck('ledger_id'))
                ->merge(DB::table('vouchers')->where('company_id', $cid)->whereIn('party_ledger_id', $chunk)->distinct()->pluck('party_ledger_id'))
                ->merge(DB::table('voucher_items')->whereIn('ledger_id', $chunk)->distinct()->pluck('ledger_id'))
                ->merge(DB::table('bank_statement_lines')->where('company_id', $cid)->whereIn('bank_ledger_id', $chunk)->distinct()->pluck('bank_ledger_id'))
                ->merge(DB::table('bank_rules')->where('company_id', $cid)->whereIn('ledger_id', $chunk)->distinct()->pluck('ledger_id'));
            $usedItems = fn (array $chunk) => collect()
                ->merge(DB::table('voucher_items')->whereIn('item_id', $chunk)->distinct()->pluck('item_id'))
                ->merge(DB::table('stock_movements')->where('company_id', $cid)->whereIn('item_id', $chunk)->distinct()->pluck('item_id'))
                ->merge(DB::table('items')->where('company_id', $cid)->whereIn('makes_item_id', $chunk)->where(fn ($q) => $q->whereNull('import_run_id')->orWhere('import_run_id', '!=', $run->id))->pluck('makes_item_id'));
            $usedUnits = fn (array $chunk) => DB::table('items')->where('company_id', $cid)->whereIn('unit_id', $chunk)->distinct()->pluck('unit_id');
            $usedGroups = fn (array $chunk) => collect()
                ->merge(DB::table('ledgers')->where('company_id', $cid)->whereIn('group_id', $chunk)->distinct()->pluck('group_id'))
                ->merge(DB::table('account_groups')->where('company_id', $cid)->whereIn('parent_id', $chunk)->distinct()->pluck('parent_id'));

            $usedItemGroups = fn (array $chunk) => collect()
                ->merge(DB::table('items')->where('company_id', $cid)->whereIn('item_group_id', $chunk)->distinct()->pluck('item_group_id'))
                ->merge(DB::table('item_groups')->where('company_id', $cid)->whereIn('parent_id', $chunk)->distinct()->pluck('parent_id'));

            foreach ([['ledgers', 'ledgers', $usedLedgers], ['items', 'items', $usedItems], ['units', 'units', $usedUnits]] as [$table, $key, $used]) {
                [$gone, $kept] = $this->removeUnused($tagged($table)->pluck('id')->all(), $table, $used, $rows);
                $out[$key] = $gone;
                $out['kept'] += $kept;
            }
            // groups inside groups: remove the innermost first, round by round
            // (after the old values of changed items are back, so an item is not left in a group that goes)
            foreach (json_decode((string) $run->before, true) ?: [] as $key => $old) {
                [$table, $id] = explode(':', $key, 2);
                if (in_array($table, ['ledgers', 'items'], true) && $old) {
                    $out['restored'] += DB::table($table)->where('company_id', $cid)->where('id', $id)->update($old);
                }
            }
            foreach ([['account_groups', $usedGroups], ['item_groups', $usedItemGroups]] as [$table, $used]) {
                $left = $tagged($table)->pluck('id')->all();
                do {
                    [$gone] = $this->removeUnused($left, $table, $used, $rows);
                    $out['groups'] += $gone;
                    $left = $tagged($table)->pluck('id')->all();
                } while ($gone > 0 && $left);
                $out['kept'] += count($left);
            }

            // books begin back to where it was, if nothing left is older
            if ($run->books_begin_before && $company->books_begin->lt($run->books_begin_before)
                && ! DB::table('vouchers')->where('company_id', $cid)->where('date', '<', $run->books_begin_before->toDateString())->exists()) {
                $company->update(['books_begin' => $run->books_begin_before]);
            }

            $label = 'Undo import: '.($run->file_name ?: 'file').' of '.$run->created_at->format('d-m-Y H:i').', '.$out['entries'].' entries';
            $this->store($company, $user, 'import', $label, $rows);
            $run->update(['undone_at' => now(), 'undone_by' => $user?->id, 'counts' => [...($run->counts ?? []), 'undo' => $out]]);

            return $out;
        });
    }

    /** Deletes the rows of $ids that nothing uses (copying them into $rows first); returns [removed, kept]. */
    private function removeUnused(array $ids, string $table, callable $used, array &$rows): array
    {
        $gone = 0;
        $kept = 0;
        foreach (array_chunk($ids, 500) as $chunk) {
            $busy = $used($chunk)->filter()->map(fn ($v) => (int) $v)->unique()->all();
            $free = array_values(array_diff($chunk, $busy));
            $kept += count($chunk) - count($free);
            if ($free) {
                array_push($rows[$table], ...DB::table($table)->whereIn('id', $free)->get()->all());
                $gone += DB::table($table)->whereIn('id', $free)->delete();
            }
        }

        return [$gone, $kept];
    }

    /** Master admin: put a deleted party / entries / company back, rows keep their old ids. */
    public function restore(DataBackup $backup): int
    {
        if ($backup->restored_at) {
            throw new RuntimeException('This was put back already.');
        }
        if (! Storage::disk('local')->exists($backup->path)) {
            throw new RuntimeException('The saved copy is no longer there.');
        }
        $data = json_decode(gzdecode(Storage::disk('local')->get($backup->path)), true);
        $n = 0;
        DB::transaction(function () use ($data, &$n) {
            // the company row first, then masters, then entries
            $order = array_unique([...array_values(array_intersect(self::RESTORE_ORDER, array_keys($data))), ...array_keys($data)]);
            foreach ($order as $table) {
                $rows = in_array($table, ['account_groups', 'item_groups'], true) ? $this->parentsFirst($data[$table]) : $data[$table];
                foreach (array_chunk($rows, 300) as $chunk) {
                    $n += DB::table($table)->insertOrIgnore($chunk);
                }
            }
        });
        $backup->update(['restored_at' => now()]);

        return $n;
    }

    public function purgeOld(): int
    {
        $old = DataBackup::where('created_at', '<', now()->subDays(self::KEEP_DAYS))->get();
        foreach ($old as $b) {
            Storage::disk('local')->delete($b->path);
            $b->delete();
        }

        return $old->count();
    }

    /** Groups whose parent is in the list come after that parent. */
    private function parentsFirst(array $rows): array
    {
        $byId = array_column($rows, null, 'id');
        $out = [];
        $visit = function ($r) use (&$visit, &$out, $byId) {
            if (isset($out[$r['id']])) {
                return;
            }
            if (! empty($r['parent_id']) && isset($byId[$r['parent_id']])) {
                $visit($byId[$r['parent_id']]);
            }
            $out[$r['id']] = $r;
        };
        foreach ($rows as $r) {
            $visit($r);
        }

        return array_values($out);
    }

    private function voucherRows(array $ids): array
    {
        return [
            'vouchers' => $this->chunked('vouchers', 'id', $ids),
            'voucher_items' => $this->chunked('voucher_items', 'voucher_id', $ids),
            'ledger_entries' => $this->chunked('ledger_entries', 'voucher_id', $ids),
            'stock_movements' => $this->chunked('stock_movements', 'voucher_id', $ids),
        ];
    }

    private function chunked(string $table, string $col, array $ids): array
    {
        $out = [];
        foreach (array_chunk($ids, 500) as $chunk) {
            array_push($out, ...DB::table($table)->whereIn($col, $chunk)->get()->all());
        }

        return $out;
    }

    private function store(Company $company, ?User $user, string $kind, string $label, array $rows): DataBackup
    {
        return $this->save($company->tenant_id, $company->id, $user, $kind, $label, $rows);
    }

    private function save(?int $tenantId, ?int $companyId, ?User $user, string $kind, string $label, array $rows): DataBackup
    {
        $rows = array_map(fn ($list) => array_map(fn ($r) => (array) $r, $list), $rows);
        $path = 'backups/'.($companyId ?? 't'.$tenantId).'-'.$kind.'-'.now()->format('YmdHis').'-'.bin2hex(random_bytes(4)).'.json.gz';
        Storage::disk('local')->put($path, gzencode(json_encode($rows), 6));

        return DataBackup::create([
            'tenant_id' => $tenantId, 'company_id' => $companyId, 'user_id' => $user?->id,
            'kind' => $kind, 'label' => mb_substr($label, 0, 250), 'path' => $path,
            'rows' => array_sum(array_map('count', $rows)),
        ]);
    }
}
