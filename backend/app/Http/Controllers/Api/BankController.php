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

        $posted = $this->service->post(collect($data['lines'])->pluck('ledger_id', 'id')->all());

        return ['posted' => $posted->count()];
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
