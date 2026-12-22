<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BankStatementLine;
use App\Models\Ledger;
use App\Models\LedgerEntry;
use App\Services\BankStatementService;
use App\Support\CurrentCompany;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class BankController extends Controller
{
    public function __construct(private BankStatementService $service) {}

    public function upload(Request $request)
    {
        $this->ensureCan($request, 'bank.import');
        $data = $request->validate([
            'bank_ledger_id' => ['required', 'integer', Rule::exists('ledgers', 'id')->where('company_id', app(CurrentCompany::class)->id())],
            'file' => 'required|file|max:20480|mimes:pdf,csv,txt,xls,xlsx,ods',
            'password' => 'nullable|string|max:100',
        ]);
        $file = $request->file('file');

        return $this->service->import(Ledger::findOrFail($data['bank_ledger_id']), $file->getRealPath(), $file->getClientOriginalExtension(), $data['password'] ?? null);
    }

    public function lines(Request $request)
    {
        $this->ensureCan($request, 'bank.import', 'reports.view');

        return BankStatementLine::with('suggestedLedger:id,name,type', 'voucher:id,type,number')
            ->when($request->bank_ledger_id, fn ($q, $id) => $q->where('bank_ledger_id', $id))
            ->when($request->status, fn ($q, $s) => $q->whereIn('status', explode(',', $s)))
            ->when($request->batch, fn ($q, $b) => $q->where('batch', $b))
            ->orderByDesc('date')->orderByDesc('id')
            ->paginate((int) $request->input('per_page', 100));
    }

    public function post(Request $request)
    {
        $this->ensureCan($request, 'bank.import');
        $companyId = app(CurrentCompany::class)->id();
        $data = $request->validate([
            'lines' => 'required|array|min:1',
            'lines.*.id' => ['required', 'integer', Rule::exists('bank_statement_lines', 'id')->where('company_id', $companyId)],
            'lines.*.ledger_id' => ['required', 'integer', Rule::exists('ledgers', 'id')->where('company_id', $companyId)],
        ]);

        $choices = collect($data['lines'])->pluck('ledger_id', 'id')->all();
        // lines already posted (e.g. a second click or another tab) are skipped, never posted twice
        $pending = BankStatementLine::whereIn('id', array_keys($choices))->where('status', 'pending')->pluck('id')->all();
        $posted = $this->service->post(array_intersect_key($choices, array_flip($pending)));

        return ['posted' => $posted->count(), 'skipped' => count($choices) - $posted->count()];
    }

    /** Correct a line that was read wrongly from the PDF, before posting it. */
    public function update(Request $request, BankStatementLine $line)
    {
        $this->ensureCan($request, 'bank.import');
        abort_if(in_array($line->status, ['posted', 'matched'], true), 422, 'This line is already in your books. Edit the entry instead.');
        $data = $request->validate([
            'date' => 'required|date',
            'description' => 'required|string|max:1000',
            'reference' => 'nullable|string|max:100',
            'withdrawal' => 'nullable|numeric|min:0',
            'deposit' => 'nullable|numeric|min:0',
        ]);
        $w = round((float) ($data['withdrawal'] ?? 0), 2);
        $d = round((float) ($data['deposit'] ?? 0), 2);
        abort_unless(($w > 0) xor ($d > 0), 422, 'Enter either money out or money in, not both.');
        $line->update([...$data, 'withdrawal' => $w, 'deposit' => $d]);

        return $line->fresh(['suggestedLedger:id,name,type']);
    }

    /** Ignore or restore many lines at once. */
    public function ignoreMany(Request $request)
    {
        $this->ensureCan($request, 'bank.import');
        $data = $request->validate(['ids' => 'required|array|min:1', 'ids.*' => 'integer', 'ignore' => 'required|boolean']);
        $n = BankStatementLine::whereIn('id', $data['ids'])->where('status', $data['ignore'] ? 'pending' : 'ignored')
            ->update(['status' => $data['ignore'] ? 'ignored' : 'pending']);

        return ['changed' => $n];
    }

    public function ignore(Request $request, BankStatementLine $line)
    {
        $this->ensureCan($request, 'bank.import');
        abort_if($line->status === 'posted', 422, 'This line is already posted.');
        $line->update(['status' => $line->status === 'ignored' ? 'pending' : 'ignored']);

        return $line;
    }

    public function reconciliation(Request $request, Ledger $ledger)
    {
        $this->ensureCan($request, 'reports.view');

        return $this->service->reconciliation($ledger, $request->input('to', now()->toDateString()));
    }

    public function clear(Request $request, LedgerEntry $entry)
    {
        $this->ensureCan($request, 'bank.import');
        $data = $request->validate(['bank_date' => 'nullable|date']);

        return $this->service->clear($entry, $data['bank_date'] ?? null);
    }
}
