<?php

namespace App\Services;

use App\Models\AccountGroup;
use App\Models\Company;
use App\Models\FinancialYear;
use App\Models\Ledger;
use App\Models\Unit;
use App\Models\User;
use App\Support\CurrentCompany;
use Illuminate\Support\Facades\DB;

/**
 * Creates a ready-to-use company: financial year, Indian chart of accounts, tax ledgers and units.
 */
class CompanySetupService
{
    /** [code, name, nature, affects_gross_profit, parent code] */
    private const GROUPS = [
        ['capital', 'Capital Account', 'liability', false, null],
        ['reserves', 'Reserves & Surplus', 'liability', false, 'capital'],
        ['loans_liability', 'Loans (Liability)', 'liability', false, null],
        ['secured_loans', 'Secured Loans', 'liability', false, 'loans_liability'],
        ['unsecured_loans', 'Unsecured Loans', 'liability', false, 'loans_liability'],
        ['bank_od', 'Bank OD Accounts', 'liability', false, 'loans_liability'],
        ['current_liabilities', 'Current Liabilities', 'liability', false, null],
        ['duties_taxes', 'Duties & Taxes', 'liability', false, 'current_liabilities'],
        ['provisions', 'Provisions', 'liability', false, 'current_liabilities'],
        ['sundry_creditors', 'Sundry Creditors', 'liability', false, 'current_liabilities'],
        ['suspense', 'Suspense A/c', 'liability', false, null],
        ['fixed_assets', 'Fixed Assets', 'asset', false, null],
        ['investments', 'Investments', 'asset', false, null],
        ['current_assets', 'Current Assets', 'asset', false, null],
        ['bank_accounts', 'Bank Accounts', 'asset', false, 'current_assets'],
        ['cash_in_hand', 'Cash-in-Hand', 'asset', false, 'current_assets'],
        ['deposits', 'Deposits (Asset)', 'asset', false, 'current_assets'],
        ['loans_advances', 'Loans & Advances (Asset)', 'asset', false, 'current_assets'],
        ['stock_in_hand', 'Stock-in-Hand', 'asset', false, 'current_assets'],
        ['sundry_debtors', 'Sundry Debtors', 'asset', false, 'current_assets'],
        ['sales_accounts', 'Sales Accounts', 'income', true, null],
        ['direct_incomes', 'Direct Incomes', 'income', true, null],
        ['indirect_incomes', 'Indirect Incomes', 'income', false, null],
        ['purchase_accounts', 'Purchase Accounts', 'expense', true, null],
        ['direct_expenses', 'Direct Expenses', 'expense', true, null],
        ['indirect_expenses', 'Indirect Expenses', 'expense', false, null],
    ];

    /** [system_code, name, group code, type, tax_head, tax_side] */
    private const LEDGERS = [
        ['cash', 'Cash', 'cash_in_hand', 'cash', null, null],
        ['sales', 'Sales', 'sales_accounts', 'sales', null, null],
        ['purchase', 'Purchase', 'purchase_accounts', 'purchase', null, null],
        ['output_cgst', 'Output CGST', 'duties_taxes', 'tax', 'cgst', 'output'],
        ['output_sgst', 'Output SGST', 'duties_taxes', 'tax', 'sgst', 'output'],
        ['output_igst', 'Output IGST', 'duties_taxes', 'tax', 'igst', 'output'],
        ['output_cess', 'Output Cess', 'duties_taxes', 'tax', 'cess', 'output'],
        ['input_cgst', 'Input CGST', 'duties_taxes', 'tax', 'cgst', 'input'],
        ['input_sgst', 'Input SGST', 'duties_taxes', 'tax', 'sgst', 'input'],
        ['input_igst', 'Input IGST', 'duties_taxes', 'tax', 'igst', 'input'],
        ['input_cess', 'Input Cess', 'duties_taxes', 'tax', 'cess', 'input'],
        ['round_off', 'Round Off', 'indirect_expenses', 'general', null, null],
        ['discount', 'Discount', 'indirect_expenses', 'general', null, null],
        ['capital', "Owner's Capital", 'capital', 'general', null, null],
    ];

    /** [name, GST UQC] */
    private const UNITS = [
        ['Nos', 'NOS'], ['Pcs', 'PCS'], ['Kg', 'KGS'], ['Gm', 'GMS'], ['Ltr', 'LTR'], ['Mtr', 'MTR'],
        ['Box', 'BOX'], ['Set', 'SET'], ['Pkt', 'PAC'], ['Hrs', 'OTH'],
    ];

    public function __construct(private CurrentCompany $current) {}

    public function create(User $owner, array $data): Company
    {
        return DB::transaction(function () use ($owner, $data) {
            $booksBegin = Company::fyStartFor($data['books_begin'] ?? now());

            $company = Company::create([
                ...$data,
                'tenant_id' => $owner->tenant_id,
                'books_begin' => $data['books_begin'] ?? $booksBegin,
            ]);
            $company->users()->attach($owner->id, ['role' => 'owner']);

            $previous = $this->current->get();
            $this->current->set($company);

            FinancialYear::create([
                'start_date' => $booksBegin,
                'end_date' => $booksBegin->copy()->addYear()->subDay(),
            ]);

            $groupIds = [];
            foreach (self::GROUPS as $i => [$code, $name, $nature, $gp, $parent]) {
                $groupIds[$code] = AccountGroup::create([
                    'name' => $name,
                    'nature' => $nature,
                    'affects_gross_profit' => $gp,
                    'system_code' => $code,
                    'parent_id' => $parent ? $groupIds[$parent] : null,
                    'sort' => $i,
                ])->id;
            }

            foreach (self::LEDGERS as [$code, $name, $group, $type, $head, $side]) {
                Ledger::create([
                    'name' => $name,
                    'group_id' => $groupIds[$group],
                    'type' => $type,
                    'tax_head' => $head,
                    'tax_side' => $side,
                    'system_code' => $code,
                ]);
            }

            foreach (self::UNITS as [$name, $uqc]) {
                Unit::create(['name' => $name, 'uqc' => $uqc]);
            }

            $this->current->set($previous);

            return $company;
        });
    }
}
