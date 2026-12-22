<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\DataBackup;
use App\Models\ImportRun;
use App\Models\Ledger;
use App\Models\User;
use App\Services\DataTrash;
use App\Support\CurrentCompany;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use RuntimeException;

/**
 * Removing a party with its entries, all entries, or the whole company. Each one needs:
 * a code shown on screen (asked 20 seconds before), the company password when it has one,
 * and leaves a copy the master admin can put back for 30 days.
 */
class DataDeleteController extends Controller
{
    public const WAIT_SECONDS = 20;

    public function __construct(private CurrentCompany $current, private DataTrash $trash) {}

    private function key(Request $request): string
    {
        return 'delete-code:'.$request->user()->id.':'.$this->current->id();
    }

    /** Step 1: a code to type back. The delete is accepted only 20 seconds later. */
    public function code(Request $request)
    {
        $code = Str::upper(Str::random(5));
        $code = strtr($code, ['0' => '7', 'O' => 'K', '1' => '4', 'I' => 'M', 'L' => 'P']);
        Cache::put($this->key($request), ['code' => $code, 'at' => now()->timestamp], now()->addMinutes(10));

        return ['code' => $code, 'wait' => self::WAIT_SECONDS, 'needs_password' => (bool) $this->current->require()->has_password];
    }

    private function check(Request $request): void
    {
        $data = $request->validate(['code' => 'required|string|max:10', 'password' => 'nullable|string|max:100']);
        $saved = Cache::get($this->key($request));
        if (! $saved || strtoupper(trim($data['code'])) !== $saved['code']) {
            throw ValidationException::withMessages(['code' => 'The code does not match. Ask for a new code and try again.']);
        }
        if (now()->timestamp - $saved['at'] < self::WAIT_SECONDS) {
            throw ValidationException::withMessages(['code' => 'Please wait for the 20 second countdown to finish.']);
        }
        $company = $this->current->require();
        if ($company->has_password && ! Hash::check((string) ($data['password'] ?? ''), $company->getRawOriginal('open_password'))) {
            throw ValidationException::withMessages(['password' => 'Enter the company password to delete.']);
        }
        Cache::forget($this->key($request));
    }

    public function party(Request $request, Ledger $ledger)
    {
        $this->ensureCan($request, 'masters.delete');
        abort_unless($ledger->type === 'party', 422, 'Only a customer or supplier can be removed this way.');
        $this->check($request);
        $b = $this->trash->deleteParty($this->current->require(), $ledger, $request->user());

        return ['ok' => true, 'message' => 'Removed. If this was a mistake, mail support from your login email within 30 days to get it back.', 'backup_id' => $b->id];
    }

    /** mode entries: all entries go, accounts and items stay. mode company: the whole company goes. Owner only. */
    public function wipe(Request $request)
    {
        abort_unless($request->attributes->get('company_role') === 'owner', 403, 'Only the owner can delete the data.');
        $mode = $request->validate(['mode' => 'required|in:entries,company'])['mode'];
        $this->check($request);
        $company = $this->current->require();
        $b = $mode === 'company' ? $this->trash->deleteCompany($company, $request->user()) : $this->trash->deleteEntries($company, $request->user());

        return ['ok' => true, 'mode' => $mode, 'message' => 'Deleted. If this was a mistake, mail support from your login email within 30 days to get it back.', 'backup_id' => $b->id];
    }

    /** Data imports of the last 30 days, newest first, with what each brought in and whether it can still be undone. */
    public function imports(Request $request)
    {
        $this->ensureCan($request, 'data.import');
        $company = $this->current->require();
        // imports made before runs existed are found once from their Tally entries
        Cache::rememberForever('old-imports-found:'.$company->id, fn () => ImportRun::findOld($company) + 1);

        return ImportRun::where(fn ($q) => $q->where('created_at', '>=', now()->subDays(DataTrash::KEEP_DAYS))->orWhere('legacy', true))
            ->latest('created_at')->limit(30)->get()
            ->map(fn (ImportRun $r) => [
                ...$r->only(['id', 'source', 'legacy', 'file_name', 'created_at', 'finished_at', 'undone_at']),
                'user' => User::find($r->user_id)?->name,
                'undone_by' => $r->undone_by ? User::find($r->undone_by)?->name : null,
                'counts' => $r->undone_at ? ($r->counts ?? []) : $r->liveCounts(),
                'changed' => count(json_decode((string) $r->before, true) ?: []),
                'can_undo' => ! $r->undone_at,
            ]);
    }

    /** What undo would remove, shown before the user confirms. */
    public function importPreview(Request $request, ImportRun $run)
    {
        $this->ensureCan($request, 'data.import');

        return $run->preview() + ['legacy' => $run->legacy];
    }

    /** One time undo of a wrong import: its entries and the masters it made go (a copy is kept for 30 days). */
    public function undoImport(Request $request, ImportRun $run)
    {
        $this->ensureCan($request, 'data.import');
        abort_if($run->undone_at !== null, 422, 'This import was undone already. It can be undone only once.');
        abort_if(! $run->legacy && $run->created_at->lt(now()->subDays(DataTrash::KEEP_DAYS)), 422, 'An import can be undone only within '.DataTrash::KEEP_DAYS.' days.');
        $this->check($request);
        @set_time_limit(600);
        $out = $this->trash->undoImport($this->current->require(), $run, $request->user());

        $parts = array_filter([
            $out['entries'] ? $out['entries'].' entries' : null,
            $out['ledgers'] ? $out['ledgers'].' accounts' : null,
            $out['items'] ? $out['items'].' items' : null,
            $out['groups'] ? $out['groups'].' groups' : null,
            $out['units'] ? $out['units'].' units' : null,
        ]);
        $msg = 'Import undone. Removed '.($parts ? implode(', ', $parts) : 'nothing new').'.';
        if ($out['restored']) {
            $msg .= " {$out['restored']} existing accounts got their old opening balance and details back.";
        }
        if ($out['kept']) {
            $msg .= " {$out['kept']} accounts / items made by the import were kept because your other entries use them.";
        }

        return ['ok' => true, 'message' => $msg, 'result' => $out];
    }

    // ---------- master admin ----------

    public function list(Request $request)
    {
        abort_unless($request->user()?->is_super_admin, 403);

        return DataBackup::where('created_at', '>=', now()->subDays(DataTrash::KEEP_DAYS))->latest('id')->get()->map(fn ($b) => [
            ...$b->only(['id', 'tenant_id', 'company_id', 'kind', 'label', 'rows', 'restored_at', 'created_at']),
            'user' => User::find($b->user_id)?->only(['name', 'email']),
            'keep_until' => $b->created_at->copy()->addDays(DataTrash::KEEP_DAYS)->toDateString(),
        ]);
    }

    public function restore(Request $request, DataBackup $backup)
    {
        abort_unless($request->user()?->is_super_admin, 403);
        try {
            $n = $this->trash->restore($backup);
        } catch (RuntimeException $e) {
            abort(422, $e->getMessage());
        }

        return ['ok' => true, 'rows' => $n];
    }
}
