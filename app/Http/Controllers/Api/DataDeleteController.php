<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\DataBackup;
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
