<?php

namespace App\Services;

use App\Models\CommissionEntry;
use App\Models\IncentiveProgram;
use App\Models\Partner;
use App\Models\PartnerWithdrawal;
use App\Models\Subscription;
use App\Models\Tenant;
use Illuminate\Support\Carbon;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;

/**
 * Partner and admin reports. format=xlsx downloads Excel, format=json gives the same table
 * (the web page prints it as PDF).
 */
class PartnerReports
{
    public const PARTNER = ['customers' => 'Customer list', 'renewals' => 'Renewal report', 'commission' => 'Commission statement', 'withdrawals' => 'Withdrawal statement', 'performance' => 'Sales performance'];

    public const ADMIN = ['partner-sales' => 'Partner-wise sales', 'partner-commission' => 'Partner-wise commission', 'acquisition' => 'Customer acquisition', 'renewals' => 'Renewal report', 'withdrawals' => 'Withdrawal report', 'kyc' => 'KYC status report', 'incentives' => 'Incentive performance'];

    public function __construct(private PartnerService $svc) {}

    private static function d($v): string
    {
        return $v ? Carbon::parse($v)->format('d-m-Y') : '';
    }

    public function partner(Partner $p, string $kind, string $format)
    {
        abort_unless(isset(self::PARTNER[$kind]), 404);
        $this->svc->settle($p);
        [$cols, $rows] = match ($kind) {
            'customers' => $this->customers(Tenant::where('partner_id', $p->id), false),
            'renewals' => $this->renewals(Tenant::where('partner_id', $p->id), false),
            'commission' => $this->commission(CommissionEntry::where('partner_id', $p->id), false),
            'withdrawals' => $this->withdrawals(PartnerWithdrawal::where('partner_id', $p->id), false),
            'performance' => $this->performance($p),
        };

        return $this->out(self::PARTNER[$kind].' - '.$p->code, $cols, $rows, $format);
    }

    public function admin(string $kind, string $format, array $q = [])
    {
        abort_unless(isset(self::ADMIN[$kind]), 404);
        $this->svc->settle();
        [$from, $to] = [$q['from'] ?? $this->svc->fyRange()[0], $q['to'] ?? today()->toDateString()];
        [$cols, $rows] = match ($kind) {
            'partner-sales' => $this->partnerSales($from, $to),
            'partner-commission' => $this->partnerCommission(),
            'acquisition' => $this->customers(Tenant::whereBetween('created_at', [Carbon::parse($from)->startOfDay(), Carbon::parse($to)->endOfDay()]), true),
            'renewals' => $this->renewals(Tenant::query(), true),
            'withdrawals' => $this->withdrawals(PartnerWithdrawal::query(), true),
            'kyc' => $this->kyc(),
            'incentives' => $this->incentives(),
        };

        return $this->out(self::ADMIN[$kind], $cols, $rows, $format);
    }

    private function out(string $title, array $cols, array $rows, string $format)
    {
        if ($format === 'json') {
            return ['title' => $title, 'columns' => $cols, 'rows' => $rows, 'generated_at' => now()->toIso8601String()];
        }
        $book = new Spreadsheet;
        $sheet = $book->getActiveSheet();
        $sheet->setTitle(substr(preg_replace('/[^A-Za-z0-9 \-]/', '', $title), 0, 30));
        $sheet->fromArray([[$title.' (as on '.now()->format('d-m-Y').')'], [], $cols], null, 'A1');
        $sheet->fromArray($rows ?: [['No rows']], null, 'A4');
        $sheet->getStyle('A1')->getFont()->setBold(true)->setSize(13);
        $sheet->getStyle('A3:'.$sheet->getHighestColumn().'3')->getFont()->setBold(true);
        foreach (range(1, count($cols)) as $i) {
            $sheet->getColumnDimensionByColumn($i)->setAutoSize(true);
        }
        $file = tempnam(sys_get_temp_dir(), 'rep');
        (new Xlsx($book))->save($file);

        return response()->download($file, str_replace(' ', '_', $title).'.xlsx', ['Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])->deleteFileAfterSend();
    }

    private function customers($query, bool $admin): array
    {
        $cols = ['Customer ID', 'Company', 'Owner', 'Email', 'Mobile', 'Registered', 'Plan', 'Start', 'Renewal date', 'Trial ends', 'Status'];
        if ($admin) {
            $cols[] = 'Partner';
        }
        $rows = $query->with(['users', 'companies', 'subscriptions', 'partner:id,name,code'])->orderBy('id')->get()->map(function (Tenant $t) use ($admin) {
            $r = $this->svc->customerRow($t);
            $row = [$r['customer_code'], $r['company_name'], $r['owner_name'], $r['email'], $r['mobile'], self::d($r['registered_on']), $r['plan'], self::d($r['subscription_start']), self::d($r['renewal_date']), self::d($r['trial_ends_on']), str_replace('_', ' ', $r['status'])];
            if ($admin) {
                $row[] = $t->partner ? $t->partner->name.' ('.$t->partner->code.')' : 'Direct';
            }

            return $row;
        })->all();

        return [$cols, $rows];
    }

    private function renewals($query, bool $admin): array
    {
        [$cols, $rows] = $this->customers($query->whereNotNull('subscription_ends_at')->orderBy('subscription_ends_at'), $admin);
        usort($rows, fn ($a, $b) => strcmp(implode('-', array_reverse(explode('-', $a[8]))), implode('-', array_reverse(explode('-', $b[8])))));

        return [$cols, $rows];
    }

    private function commission($query, bool $admin): array
    {
        $cols = ['Date', 'Customer', 'Customer ID', 'Subscription ref', 'Type', 'Sale amount', 'Rate', 'Commission', 'Status', 'Withdrawal ref', 'Withdrawal date', 'Payment ref', 'Payment status'];
        $entries = $query->with(['tenant:id,name,customer_code'])->orderBy('id')->get();
        $subs = Subscription::whereIn('id', $entries->pluck('subscription_id')->filter())->pluck('ref', 'id');
        $wd = PartnerWithdrawal::whereIn('id', $entries->pluck('withdrawal_id')->filter())->get()->keyBy('id');
        $rows = $entries->map(fn ($e) => [self::d($e->created_at), $e->tenant?->name, $e->tenant?->customer_code, $subs->get($e->subscription_id ?? 0) ?? '', $e->type, $e->base_amount, $e->rate_label, $e->amount, $e->status,
            $wd->get($e->withdrawal_id ?? 0)?->ref ?? '', self::d($wd->get($e->withdrawal_id ?? 0)?->requested_at), $wd->get($e->withdrawal_id ?? 0)?->payment_ref ?? '', $wd->get($e->withdrawal_id ?? 0)?->status ?? ''])->all();

        return [$cols, $rows];
    }

    private function withdrawals($query, bool $admin): array
    {
        $cols = ['Reference', 'Requested', 'Amount', 'Status', 'Decided', 'Paid on', 'Payment ref (UTR)', 'Note'];
        if ($admin) {
            array_splice($cols, 1, 0, ['Partner', 'Partner ID', 'Bank holder', 'Account', 'IFSC']);
        }
        $rows = $query->with('partner:id,name,code')->orderByDesc('id')->get()->map(function ($w) use ($admin) {
            $row = [$w->ref, self::d($w->requested_at), $w->amount, $w->status, self::d($w->decided_at), self::d($w->paid_at), $w->payment_ref, $w->note];
            if ($admin) {
                array_splice($row, 1, 0, [$w->partner?->name, $w->partner?->code, $w->bank['holder'] ?? '', $w->bank['account'] ?? '', $w->bank['ifsc'] ?? '']);
            }

            return $row;
        })->all();

        return [$cols, $rows];
    }

    private function performance(Partner $p): array
    {
        $subs = Subscription::where('partner_id', $p->id)->where('status', 'active')->get();
        $rows = collect(range(11, 0))->map(function ($i) use ($subs) {
            $m = today()->startOfMonth()->subMonths($i);
            $x = $subs->filter(fn ($s) => $s->paid_at && $s->paid_at->format('Y-m') === $m->format('Y-m'));

            return [$m->format('M Y'), $x->count(), $x->where('kind', 'new')->count(), $x->where('kind', 'renewal')->count(), round($x->sum('amount'), 2)];
        })->all();

        return [['Month', 'Licences sold', 'New', 'Renewals', 'Sales (₹)'], $rows];
    }

    private function partnerSales(string $from, string $to): array
    {
        $sales = $this->svc->salesByPartner($from, $to);
        $rows = Partner::orderBy('name')->get()->map(fn ($p) => [$p->code, $p->name, $p->city, $p->status, (int) ($sales[$p->id]->licences ?? 0), (int) ($sales[$p->id]->customers ?? 0), round((float) ($sales[$p->id]->sales ?? 0), 2), Tenant::where('partner_id', $p->id)->count()])
            ->sortByDesc(fn ($r) => $r[6])->values()->all();

        return [['Partner ID', 'Partner', 'City', 'Status', 'Licences ('.self::d($from).' to '.self::d($to).')', 'Paying customers', 'Sales (₹)', 'Total customers'], $rows];
    }

    private function partnerCommission(): array
    {
        $rows = Partner::orderBy('name')->get()->map(function ($p) {
            $w = $this->svc->wallet($p);

            return [$p->code, $p->name, $w['total_earned'], $w['pending'], $w['available'], $w['in_withdrawal'], $w['paid']];
        })->all();

        return [['Partner ID', 'Partner', 'Total earned', 'Pending', 'Available', 'In withdrawal', 'Paid'], $rows];
    }

    private function kyc(): array
    {
        $rows = Partner::orderBy('id')->get()->map(fn ($p) => [$p->code, $p->name, $p->mobile, $p->email, $p->city, $p->pan_masked, $p->aadhaar_last4 ? 'XXXX'.$p->aadhaar_last4 : '', $p->kyc_status, self::d($p->kyc_submitted_at), self::d($p->kyc_decided_at), $p->bank_status, $p->status, self::d($p->created_at)])->all();

        return [['Partner ID', 'Name', 'Mobile', 'Email', 'City', 'PAN', 'Aadhaar', 'KYC', 'KYC submitted', 'KYC decided', 'Bank', 'Account status', 'Joined'], $rows];
    }

    private function incentives(): array
    {
        $rows = [];
        foreach (IncentiveProgram::orderByDesc('starts_on')->get() as $prog) {
            foreach ($this->svc->incentiveStandings($prog) as $s) {
                $rows[] = [$prog->title, self::d($prog->starts_on).' to '.self::d($prog->ends_on), $prog->target_amount, $s['code'], $s['name'], $s['city'], $s['sales'], $s['customers'], $s['progress'].'%', $s['eligible'] ? 'Yes' : 'No', $s['winner'] ? 'Winner' : ''];
            }
        }

        return [['Programme', 'Period', 'Target (₹)', 'Partner ID', 'Partner', 'City', 'Sales (₹)', 'Customers', 'Progress', 'Eligible', 'Result'], $rows];
    }
}
