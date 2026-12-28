<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AccountGroup;
use App\Models\Company;
use App\Models\Gstr2aImport;
use App\Models\Item;
use App\Models\Ledger;
use App\Services\DepreciationService;
use App\Services\Gstr1Service;
use App\Services\GstReturnsService;
use App\Services\MailService;
use App\Services\ReportService;
use App\Services\StatementLayout;
use App\Support\CurrentCompany;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Validation\ValidationException;

class ReportController extends Controller
{
    public function __construct(private ReportService $reports) {}

    /** Defaults: current financial year up to today. */
    private function period(Request $request): array
    {
        $this->ensureCan($request, 'reports.view');
        $request->validate(['from' => 'nullable|date', 'to' => 'nullable|date|after_or_equal:from']);
        $to = $request->input('to', now()->toDateString());
        $from = $request->input('from', Company::fyStartFor($to)->toDateString());

        return [$from, $to];
    }

    public function dashboard(Request $request)
    {
        $this->ensureCan($request, 'reports.view');

        return $this->reports->dashboard(now()->toDateString());
    }

    public function ledger(Request $request, Ledger $ledger)
    {
        [$from, $to] = $this->period($request);

        $out = $this->reports->ledgerStatement($ledger, $from, $to);
        if ($ledger->type === 'party') {
            $out['share_path'] = PublicInvoiceController::ledgerPath($ledger);
        }

        return $out;
    }

    public function dayBook(Request $request)
    {
        [$from, $to] = $this->period($request);

        return $this->reports->dayBook($request->input('from', $to), $to, $request->type);
    }

    public function trialBalance(Request $request)
    {
        [, $to] = $this->period($request);

        return $this->reports->trialBalance($to);
    }

    public function profitAndLoss(Request $request)
    {
        [$from, $to] = $this->period($request);

        return [...$this->reports->profitAndLoss($from, $to), 'layout' => app(StatementLayout::class)->profitAndLoss($from, $to)];
    }

    public function balanceSheet(Request $request)
    {
        [$from, $to] = $this->period($request);

        // Alt+F2 like Tally: a period (its profit is the "current period" line); without one, the year so far
        return [...$this->reports->balanceSheet($to), 'layout' => app(StatementLayout::class)->balanceSheet($to, $request->filled('from') ? $from : null)];
    }

    public function stockItem(Request $request, Item $item)
    {
        [$from, $to] = $this->period($request);

        return $this->reports->stockItem($item->load('unit'), $from, $to);
    }

    public function group(Request $request, AccountGroup $group)
    {
        [, $to] = $this->period($request);

        return $this->reports->groupSummary($group, $to);
    }

    public function gstr1(Request $request)
    {
        [$from, $to] = $this->period($request);
        $data = app(Gstr1Service::class)->build($from, $to);
        $company = app(CurrentCompany::class)->require();

        return [...$data, 'ca_email' => $company->settings['ca_email'] ?? null, 'mail_ready' => app(MailService::class)->configured(),
            'log' => array_slice($company->settings['gstr1_log'] ?? [], 0, 10)];
    }

    public function gstr1File(Request $request, string $format)
    {
        abort_unless(in_array($format, ['json', 'excel'], true), 404);
        [$from, $to] = $this->period($request);
        $svc = app(Gstr1Service::class);
        $data = $svc->build($from, $to);
        $name = "GSTR1_{$data['gstin']}_{$data['fp']}";
        $this->logGstr1('Downloaded '.strtoupper($format), $data['fp']);
        if ($format === 'json') {
            return response()->streamDownload(fn () => print (json_encode($svc->json($data), JSON_UNESCAPED_SLASHES)), "{$name}.json", ['Content-Type' => 'application/json']);
        }

        return response()->download($svc->excel($data), "{$name}.xlsx")->deleteFileAfterSend();
    }

    public function gstr1Email(Request $request)
    {
        [$from, $to] = $this->period($request);
        $email = $request->validate(['email' => 'required|email'])['email'];
        $mail = app(MailService::class);
        abort_unless($mail->configured(), 409, 'Email is not set up on the server yet.');
        $svc = app(Gstr1Service::class);
        $data = $svc->build($from, $to);
        $company = app(CurrentCompany::class)->require();
        $name = "GSTR1_{$data['gstin']}_{$data['fp']}";
        $json = tempnam(sys_get_temp_dir(), 'g1j');
        file_put_contents($json, json_encode($svc->json($data), JSON_UNESCAPED_SLASHES));
        $xlsx = $svc->excel($data);
        try {
            $period = Carbon::parse($from)->format('d-m-Y').' to '.Carbon::parse($to)->format('d-m-Y');
            $mail->send($email, "GSTR-1 {$company->name} ({$company->gstin}) for {$period}",
                '<p>Namaste,</p><p>Please find attached the GSTR-1 files of <b>'.e($company->name).'</b> (GSTIN '.e($company->gstin)."), period {$period}:</p><ul><li>{$name}.json (upload on the GST portal: Returns → GSTR-1 → Prepare offline)</li><li>{$name}.xlsx (for checking)</li></ul><p>Sent from ClearTally.</p>",
                [['name' => "{$name}.json", 'path' => $json], ['name' => "{$name}.xlsx", 'path' => $xlsx]], $request->user()?->email);
        } catch (\RuntimeException $e) {
            abort(502, $e->getMessage());
        } finally {
            @unlink($json);
            @unlink($xlsx);
        }
        $settings = $company->settings ?? [];
        $settings['ca_email'] = $email;
        $company->update(['settings' => $settings]);
        $this->logGstr1("Emailed to {$email}", $data['fp']);

        return ['sent' => true];
    }

    private function logGstr1(string $what, string $fp): void
    {
        $company = app(CurrentCompany::class)->require()->fresh();
        $settings = $company->settings ?? [];
        $settings['gstr1_log'] = array_slice([['at' => now()->toIso8601String(), 'what' => $what, 'fp' => $fp], ...($settings['gstr1_log'] ?? [])], 0, 30);
        $company->update(['settings' => $settings]);
    }

    public function depreciation(Request $request)
    {
        [$from, $to] = $this->period($request);

        return app(DepreciationService::class)->schedule($from, $to);
    }

    public function postDepreciation(Request $request)
    {
        [$from, $to] = $this->period($request);
        $this->ensureCan($request, 'vouchers.create', 'vouchers.create:journal');

        return response()->json(app(DepreciationService::class)->post($from, $to), 201);
    }

    public function stock(Request $request)
    {
        [, $to] = $this->period($request);

        return $this->reports->stockSummary($to);
    }

    public function gstSummary(Request $request)
    {
        [$from, $to] = $this->period($request);

        return $this->reports->gstSummary($from, $to);
    }

    /**
     * "Tap an amount" on GSTR-1 / GSTR-3B / GSTR-2A: the bills behind it, bill-wise, party-wise and rate-wise.
     * ret=gstr1 key=b2b|b2cl|exp|b2cs|cdnr|cdnur|nil; ret=gstr3b key=3.1a..3.1e|3.2|4a1|4a2|4a3|4a5|5nil|5ngst; ret=gstr2a key=books.
     */
    public function gstDrill(Request $request)
    {
        [$from, $to] = $this->period($request);
        $data = $request->validate(['ret' => 'required|in:gstr1,gstr3b,gstr2a', 'key' => 'required|string|max:10']);
        $lines = collect(match ($data['ret']) {
            'gstr1' => app(Gstr1Service::class)->drill($from, $to, $data['key']),
            'gstr3b' => app(GstReturnsService::class)->gstr3bLines($from, $to, $data['key'])->all(),
            'gstr2a' => app(GstReturnsService::class)->purchaseTaxLines($from, $to)->all(),
        });
        $heads = ['txval', 'igst', 'cgst', 'sgst', 'cess'];
        $sum = function ($g) use ($heads) {
            $o = [];
            foreach ($heads as $h) {
                $o[$h] = round($g->sum($h), 2);
            }
            $o['tax'] = round($o['igst'] + $o['cgst'] + $o['sgst'] + $o['cess'], 2);

            return $o;
        };
        $bills = $lines->groupBy(fn ($l) => $l->voucher->id)->map(function ($g) use ($sum) {
            $v = $g->first()->voucher;

            return ['voucher_id' => $v->id, 'type' => $v->type, 'number' => $v->number, 'ref' => $v->reference_no, 'date' => $v->date->toDateString(),
                'party' => $v->party_name ?: $v->party?->name, 'gstin' => $v->party_gstin, ...$sum($g)];
        })->sortBy([['date', 'asc'], ['number', 'asc']])->values();
        $parties = $bills->groupBy(fn ($b) => $b['gstin'] ?: ($b['party'] ?: '—'))->map(fn ($g) => [
            'party' => $g->first()['party'] ?: 'No party', 'gstin' => $g->first()['gstin'], 'bills' => $g->count(),
            ...collect([...['txval', 'igst', 'cgst', 'sgst', 'cess', 'tax']])->mapWithKeys(fn ($h) => [$h => round($g->sum($h), 2)])->all(),
        ])->sortByDesc('txval')->values();
        $rates = $lines->groupBy(fn ($l) => (string) (float) ($l->rate ?? 0))->map(fn ($g, $r) => ['rate' => (float) $r, 'bills' => $g->pluck('voucher.id')->unique()->count(), ...$sum($g)])
            ->sortBy('rate')->values();

        return ['from' => $from, 'to' => $to, 'bills' => $bills, 'parties' => $parties, 'rates' => $rates, 'total' => $sum($lines)];
    }

    public function gstr3b(Request $request)
    {
        [$from, $to] = $this->period($request);

        return app(GstReturnsService::class)->gstr3b($from, $to);
    }

    public function rcm(Request $request)
    {
        [$from, $to] = $this->period($request);

        return app(GstReturnsService::class)->rcm($from, $to);
    }

    public function gstr2a(Request $request)
    {
        $this->ensureCan($request, 'reports.view');
        $data = $request->validate(['period' => ['required_without:from', 'nullable', 'regex:/^\d{4}-\d{2}$/'], 'from' => 'nullable|date', 'to' => 'nullable|date|after_or_equal:from']);
        // Alt+F2: any range of dates; otherwise one month
        $from = $data['from'] ?? "{$data['period']}-01";
        $to = $data['to'] ?? Carbon::parse("{$data['period']}-01")->endOfMonth()->toDateString();

        return app(GstReturnsService::class)->gstr2a($from, $to);
    }

    /** Upload the GSTR-2A / 2B JSON (or ZIP) downloaded from the GST portal for one month. */
    public function gstr2aUpload(Request $request)
    {
        $this->ensureCan($request, 'reports.view');
        $data = $request->validate(['period' => ['required', 'regex:/^\d{4}-\d{2}$/'], 'file' => 'required|file|max:20480']);
        $file = $request->file('file');
        $svc = app(GstReturnsService::class);
        $parsed = $svc->parse($file->getRealPath(), $file->getClientOriginalName());
        $company = app(CurrentCompany::class)->require();
        $warning = null;
        if ($parsed['gstin'] && $company->gstin && $parsed['gstin'] !== strtoupper($company->gstin)) {
            throw ValidationException::withMessages(['file' => "This file is for GSTIN {$parsed['gstin']}, not your GSTIN {$company->gstin}."]);
        }
        if (preg_match('/^(\d{2})(\d{4})$/', $parsed['fp'], $m) && "{$m[2]}-{$m[1]}" !== $data['period']) {
            $warning = "This file is for {$m[1]}-{$m[2]}; it was saved under {$data['period']} as you chose.";
        }
        Gstr2aImport::updateOrCreate(['company_id' => $company->id, 'period' => $data['period']],
            ['kind' => $parsed['kind'], 'file_name' => $file->getClientOriginalName(), 'invoices' => $parsed['docs'], 'uploaded_by' => $request->user()->id]);

        return [...$svc->gstr2a("{$data['period']}-01", Carbon::parse("{$data['period']}-01")->endOfMonth()->toDateString()), 'warning' => $warning];
    }

    public function gstr2aDelete(Request $request)
    {
        $this->ensureCan($request, 'reports.view');
        $period = $request->validate(['period' => ['required', 'regex:/^\d{4}-\d{2}$/']])['period'];
        Gstr2aImport::where('period', $period)->delete();

        return response()->noContent();
    }

    public function batches(Request $request, Item $item)
    {
        $this->ensureCan($request, 'reports.view');

        return $this->reports->batches($item);
    }

    public function hsn(Request $request)
    {
        [$from, $to] = $this->period($request);

        return $this->reports->hsnSummary($from, $to, $request->input('side', 'sales'));
    }

    public function register(Request $request, string $type)
    {
        abort_unless(in_array($type, ['sales', 'purchase', 'credit_note', 'debit_note', 'sales_debit_note', 'receipt', 'payment', 'contra', 'journal', 'stock_journal'], true), 404);
        [$from, $to] = $this->period($request);

        // ?rcm=1: only bills under reverse charge (the RCM sales register); ?rcm=0: only normal bills
        return $this->reports->register($type, $from, $to, $request->has('rcm') ? $request->boolean('rcm') : null);
    }

    public function outstanding(Request $request, string $kind)
    {
        abort_unless(in_array($kind, ['receivable', 'payable'], true), 404);
        [, $to] = $this->period($request);

        return $this->reports->outstanding($kind, $to);
    }
}
