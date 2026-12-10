<?php

use App\Http\Controllers\Api\AdminController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\BankController;
use App\Http\Controllers\Api\CompanyController;
use App\Http\Controllers\Api\EwayController;
use App\Http\Controllers\Api\ItemController;
use App\Http\Controllers\Api\LedgerController;
use App\Http\Controllers\Api\LookupController;
use App\Http\Controllers\Api\PublicInvoiceController;
use App\Http\Controllers\Api\ReportController;
use App\Http\Controllers\Api\SeriesController;
use App\Http\Controllers\Api\TallyController;
use App\Http\Controllers\Api\VoucherController;
use Illuminate\Support\Facades\Route;

Route::prefix('v1')->group(function () {
    Route::middleware('throttle:10,1')->group(function () {
        Route::post('auth/register', [AuthController::class, 'register']);
        Route::post('auth/login', [AuthController::class, 'login']);
    });

    Route::get('states', [LookupController::class, 'states']);
    Route::get('public/invoices/{id}/{sig}', [PublicInvoiceController::class, 'show'])->whereNumber('id')->middleware('throttle:60,1');
    Route::get('public/ledger/{id}/{sig}', [PublicInvoiceController::class, 'ledger'])->whereNumber('id')->middleware('throttle:60,1');
    Route::get('hsn', [LookupController::class, 'hsn'])->middleware('throttle:120,1');
    Route::get('ifsc/{code}', [LookupController::class, 'ifsc'])->middleware('throttle:30,1');
    Route::get('distance', [LookupController::class, 'distance'])->middleware('throttle:60,1');
    Route::get('gstin-captcha', [LookupController::class, 'gstinCaptcha'])->middleware('throttle:20,1');
    Route::get('gstin/{gstin}', [LookupController::class, 'gstin'])->middleware('throttle:30,1');

    Route::middleware('auth:sanctum')->group(function () {
        Route::get('auth/me', [AuthController::class, 'me']);
        Route::post('auth/logout', [AuthController::class, 'logout']);
        Route::put('auth/password', [AuthController::class, 'password']);
        Route::get('companies', [CompanyController::class, 'index']);
        Route::post('companies', [CompanyController::class, 'store']);
        Route::get('admin/overview', [AdminController::class, 'overview']);
        Route::put('admin/tenants/{tenant}', [AdminController::class, 'updateTenant']);
        Route::post('admin/users/{user}/impersonate', [AdminController::class, 'impersonate']);

        // everything below works inside the company given in the X-Company-Id header
        Route::middleware('company')->group(function () {
            Route::get('company', [CompanyController::class, 'current']);
            Route::put('company', [CompanyController::class, 'update']);
            Route::get('series', [SeriesController::class, 'index']);
            Route::post('series', [SeriesController::class, 'store']);
            Route::put('series', [SeriesController::class, 'update']);

            Route::get('groups', [LedgerController::class, 'groups']);
            Route::post('groups', [LedgerController::class, 'storeGroup']);
            Route::apiResource('ledgers', LedgerController::class);
            Route::get('units', [ItemController::class, 'units']);
            Route::post('units', [ItemController::class, 'storeUnit']);
            Route::apiResource('items', ItemController::class);

            Route::get('vouchers/next-number', [VoucherController::class, 'nextNumber']);
            Route::post('vouchers/preview', [VoucherController::class, 'preview']);
            Route::post('vouchers/{voucher}/cancel', [VoucherController::class, 'cancel']);
            Route::get('vouchers/{voucher}/einvoice-json', [VoucherController::class, 'einvoiceJson']);
            Route::post('vouchers/{voucher}/einvoice-result', [VoucherController::class, 'einvoiceResult']);
            Route::post('vouchers/{voucher}/eway/generate', [EwayController::class, 'generate']);
            Route::post('vouchers/{voucher}/eway/cancel', [EwayController::class, 'cancel']);
            Route::get('vouchers/{voucher}/eway/status', [EwayController::class, 'status']);
            Route::get('eway-settings', [EwayController::class, 'settings']);
            Route::put('eway-settings', [EwayController::class, 'save']);
            Route::delete('eway-settings', [EwayController::class, 'remove']);
            Route::apiResource('vouchers', VoucherController::class);

            Route::prefix('reports')->group(function () {
                Route::get('dashboard', [ReportController::class, 'dashboard']);
                Route::get('ledger/{ledger}', [ReportController::class, 'ledger']);
                Route::get('day-book', [ReportController::class, 'dayBook']);
                Route::get('trial-balance', [ReportController::class, 'trialBalance']);
                Route::get('profit-loss', [ReportController::class, 'profitAndLoss']);
                Route::get('balance-sheet', [ReportController::class, 'balanceSheet']);
                Route::get('stock', [ReportController::class, 'stock']);
                Route::get('stock/{item}', [ReportController::class, 'stockItem'])->whereNumber('item');
                Route::get('gst-summary', [ReportController::class, 'gstSummary']);
                Route::get('hsn', [ReportController::class, 'hsn']);
                Route::get('register/{type}', [ReportController::class, 'register']);
                Route::get('depreciation', [ReportController::class, 'depreciation']);
                Route::get('gstr1', [ReportController::class, 'gstr1']);
                Route::get('gstr3b', [ReportController::class, 'gstr3b']);
                Route::get('rcm', [ReportController::class, 'rcm']);
                Route::get('gstr2a', [ReportController::class, 'gstr2a']);
                Route::post('gstr2a', [ReportController::class, 'gstr2aUpload']);
                Route::delete('gstr2a', [ReportController::class, 'gstr2aDelete']);
                Route::get('batches/{item}', [ReportController::class, 'batches']);
                Route::get('gstr1/{format}', [ReportController::class, 'gstr1File']);
                Route::post('gstr1/email', [ReportController::class, 'gstr1Email']);
                Route::post('depreciation/post', [ReportController::class, 'postDepreciation']);
                Route::get('group/{group}', [ReportController::class, 'group'])->whereNumber('group');
                Route::get('outstanding/{kind}', [ReportController::class, 'outstanding']);
            });

            Route::post('bank/statements', [BankController::class, 'upload']);
            Route::get('bank/lines', [BankController::class, 'lines']);
            Route::post('bank/lines/post', [BankController::class, 'post']);
            Route::post('bank/lines/{line}/ignore', [BankController::class, 'ignore']);
            Route::put('bank/lines/{line}', [BankController::class, 'update']);
            Route::post('bank/lines/ignore', [BankController::class, 'ignoreMany']);
            Route::get('bank/reconciliation/{ledger}', [BankController::class, 'reconciliation']);
            Route::put('bank/entries/{entry}/clear', [BankController::class, 'clear']);

            Route::post('tally/import', [TallyController::class, 'import']);
            Route::get('tally/export', [TallyController::class, 'export']);

            Route::get('audit-logs', [LookupController::class, 'audit']);
        });
    });
});
