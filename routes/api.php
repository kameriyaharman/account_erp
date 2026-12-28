<?php

use App\Http\Controllers\Api\AccountPlanController;
use App\Http\Controllers\Api\AdminController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\BankController;
use App\Http\Controllers\Api\CompanyController;
use App\Http\Controllers\Api\DataDeleteController;
use App\Http\Controllers\Api\EmailController;
use App\Http\Controllers\Api\EwayController;
use App\Http\Controllers\Api\ItemController;
use App\Http\Controllers\Api\ItemGroupController;
use App\Http\Controllers\Api\LedgerController;
use App\Http\Controllers\Api\LookupController;
use App\Http\Controllers\Api\PartnerAdminController;
use App\Http\Controllers\Api\PartnerAuthController;
use App\Http\Controllers\Api\PartnerPortalController;
use App\Http\Controllers\Api\PaymentController;
use App\Http\Controllers\Api\PublicInvoiceController;
use App\Http\Controllers\Api\RemovedLineController;
use App\Http\Controllers\Api\ReportController;
use App\Http\Controllers\Api\SeriesController;
use App\Http\Controllers\Api\SupportController;
use App\Http\Controllers\Api\TallyController;
use App\Http\Controllers\Api\VoucherController;
use Illuminate\Support\Facades\Route;

Route::prefix('v1')->group(function () {
    Route::middleware('throttle:10,1')->group(function () {
        Route::post('auth/register', [AuthController::class, 'register']);
        Route::post('auth/login', [AuthController::class, 'login']);
    });

    // partner portal: public sign-up + password links
    Route::get('partner/agreements', [PartnerAuthController::class, 'legal']);
    Route::get('plans', [PartnerPortalController::class, 'publicPlans']);

    // online payment (Razorpay): payment link without login, signature check, webhook
    Route::middleware('throttle:30,1')->group(function () {
        Route::get('pay/{token}', [PaymentController::class, 'link']);
        Route::post('pay/{token}/order', [PaymentController::class, 'linkOrder']);
        Route::post('payments/verify', [PaymentController::class, 'verify']);
    });
    Route::post('razorpay/webhook', [PaymentController::class, 'webhook']);
    Route::middleware('throttle:5,1')->group(function () {
        Route::post('partner/otp', [PartnerAuthController::class, 'sendOtp']);
        Route::post('auth/forgot', [PartnerAuthController::class, 'forgot']);
    });
    Route::middleware('throttle:10,1')->group(function () {
        Route::post('partner/register', [PartnerAuthController::class, 'register']);
        Route::post('auth/set-password', [PartnerAuthController::class, 'setPassword']);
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
        Route::get('my-plan', [AccountPlanController::class, 'show']);
        Route::post('my-plan/checkout', [PaymentController::class, 'checkout'])->middleware('throttle:20,1');
        Route::post('my-plan/pay/{ref}', [PaymentController::class, 'payPending'])->middleware('throttle:20,1');
        Route::get('admin/razorpay', [PaymentController::class, 'settings']);
        Route::put('admin/razorpay', [PaymentController::class, 'saveSettings']);
        Route::get('admin/email', [EmailController::class, 'show']);
        Route::put('admin/email', [EmailController::class, 'saveSettings']);
        Route::post('admin/email/test', [EmailController::class, 'test'])->middleware('throttle:10,1');
        Route::put('admin/email/templates/{key}', [EmailController::class, 'saveTemplate']);
        Route::post('admin/email/templates/{key}/preview', [EmailController::class, 'preview']);
        Route::post('companies/relock', [AccountPlanController::class, 'relock']);
        Route::post('companies/{company}/unlock', [AccountPlanController::class, 'unlock'])->whereNumber('company')->middleware('throttle:10,1');
        Route::post('companies', [CompanyController::class, 'store']);
        Route::get('admin/overview', [AdminController::class, 'overview']);
        Route::put('admin/tenants/{tenant}', [AdminController::class, 'updateTenant']);
        Route::post('admin/tenants/{tenant}/delete', [AdminController::class, 'deleteTenant']);
        Route::post('admin/users/{user}/impersonate', [AdminController::class, 'impersonate']);
        Route::get('admin/api-usage', [AdminController::class, 'apiUsage']);
        Route::put('admin/api-settings', [AdminController::class, 'apiSettings']);
        Route::match(['get', 'put'], 'admin/lock-expired', [AdminController::class, 'lockSetting']);
        Route::get('admin/deleted', [DataDeleteController::class, 'list']);
        Route::post('admin/deleted/{backup}/restore', [DataDeleteController::class, 'restore']);
        Route::get('support', [SupportController::class, 'mine']);
        Route::post('support', [SupportController::class, 'store'])->middleware('throttle:10,1');
        Route::get('admin/support', [SupportController::class, 'adminList']);
        Route::put('admin/support/{ticket}', [SupportController::class, 'adminReply']);

        // partner portal (logged-in partner)
        Route::prefix('partner')->controller(PartnerPortalController::class)->group(function () {
            Route::get('me', 'profile');
            Route::put('profile', 'updateProfile');
            Route::post('kyc', 'submitKyc');
            Route::post('bank', 'submitBank');
            Route::get('files/{kind}', 'file');
            Route::get('dashboard', 'dashboard');
            Route::get('plans', 'plans');
            Route::get('clients', 'clients');
            Route::post('clients', 'addClient')->middleware('throttle:20,1');
            Route::get('clients/{tenant}', 'client')->whereNumber('tenant');
            Route::post('clients/{tenant}/extend-trial', 'extendTrial')->whereNumber('tenant');
            Route::post('clients/{tenant}/renew', 'renew')->whereNumber('tenant');
            Route::post('clients/{tenant}/invite', 'resendInvite')->whereNumber('tenant');
            Route::get('commissions', 'commissions');
            Route::get('withdrawals', 'withdrawals');
            Route::post('withdrawals', 'withdraw');
            Route::get('performance', 'performance');
            Route::get('leaderboard', 'leaderboard');
            Route::get('incentives', 'incentives');
            Route::get('legal', 'legal');
            Route::post('legal/accept', 'acceptLegal');
            Route::get('notifications', 'notifications');
            Route::post('notifications/read', 'readNotifications');
            Route::get('activity', 'activity');
            Route::get('tickets', 'tickets');
            Route::post('tickets', 'openTicket');
            Route::get('reports/{kind}', 'report');
        });

        // partner portal (master admin)
        Route::prefix('admin')->controller(PartnerAdminController::class)->group(function () {
            Route::get('partners', 'partners');
            Route::get('partners/{partner}', 'partner');
            Route::put('partners/{partner}', 'updatePartner');
            Route::get('partners/{partner}/files/{kind}', 'file');
            Route::post('partners/{partner}/kyc', 'decideKyc');
            Route::post('partners/{partner}/bank', 'decideBank');
            Route::get('partner-settings', 'settings');
            Route::put('partner-settings', 'saveSettings');
            Route::post('plans', 'savePlan');
            Route::put('plans/{plan}', 'savePlan');
            Route::get('customers', 'customers');
            Route::post('customers/{tenant}/subscriptions', 'addSubscription');
            Route::put('customers/{tenant}/partner', 'mapPartner');
            Route::put('customers/{tenant}/trial', 'setTrial');
            Route::post('subscriptions/{subscription}/paid', 'markPaid');
            Route::post('subscriptions/{subscription}/cancel', 'cancelSubscription');
            Route::get('commissions', 'commissions');
            Route::post('commissions/adjust', 'adjust');
            Route::get('withdrawals', 'withdrawals');
            Route::put('withdrawals/{withdrawal}', 'updateWithdrawal');
            Route::get('incentives', 'incentives');
            Route::post('incentives', 'saveIncentive');
            Route::put('incentives/{incentive}', 'saveIncentive');
            Route::post('incentives/{incentive}/winners', 'declareWinner');
            Route::get('legal', 'legal');
            Route::post('legal/{key}', 'saveLegal');
            Route::get('tickets', 'tickets');
            Route::put('tickets/{ticket}', 'replyTicket');
            Route::get('partner-activity', 'activity');
            Route::get('partner-reports/{kind}', 'report');
        });

        // everything below works inside the company given in the X-Company-Id header
        Route::middleware('company')->group(function () {
            Route::get('delete-code', [DataDeleteController::class, 'code']);
            Route::post('ledgers/{ledger}/remove-all', [DataDeleteController::class, 'party']);
            Route::post('company/wipe', [DataDeleteController::class, 'wipe']);
            Route::get('imports', [DataDeleteController::class, 'imports']);
            Route::get('imports/{run}/preview', [DataDeleteController::class, 'importPreview']);
            Route::post('imports/{run}/undo', [DataDeleteController::class, 'undoImport']);
            Route::get('company', [CompanyController::class, 'current']);
            Route::put('company', [CompanyController::class, 'update']);
            Route::put('company/lock', [AccountPlanController::class, 'setLock']);
            Route::get('series', [SeriesController::class, 'index']);
            Route::post('series', [SeriesController::class, 'store']);
            Route::put('series', [SeriesController::class, 'update']);

            Route::get('groups', [LedgerController::class, 'groups']);
            Route::post('groups', [LedgerController::class, 'storeGroup']);
            Route::apiResource('ledgers', LedgerController::class);
            Route::get('units', [ItemController::class, 'units']);
            Route::post('units', [ItemController::class, 'storeUnit']);
            Route::post('item-groups/assign', [ItemGroupController::class, 'assign']);
            Route::apiResource('item-groups', ItemGroupController::class)->except('show');
            Route::apiResource('items', ItemController::class);

            Route::get('vouchers/next-number', [VoucherController::class, 'nextNumber']);
            Route::get('vouchers/month-wise', [VoucherController::class, 'monthWise']);
            Route::get('vouchers/bulk', [VoucherController::class, 'bulk']);
            Route::post('vouchers/preview', [VoucherController::class, 'preview']);
            Route::post('vouchers/{voucher}/cancel', [VoucherController::class, 'cancel']);
            Route::get('vouchers/{voucher}/einvoice-json', [VoucherController::class, 'einvoiceJson']);
            Route::post('vouchers/{voucher}/einvoice-result', [VoucherController::class, 'einvoiceResult']);
            Route::post('vouchers/{voucher}/eway/generate', [EwayController::class, 'generate']);
            Route::post('vouchers/{voucher}/eway/cancel', [EwayController::class, 'cancel']);
            Route::get('vouchers/{voucher}/eway/status', [EwayController::class, 'status']);
            Route::post('vouchers/{voucher}/einvoice/generate', [EwayController::class, 'einvoiceGenerate']);
            Route::post('vouchers/{voucher}/einvoice/cancel', [EwayController::class, 'einvoiceCancel']);
            Route::post('vouchers/{voucher}/einvoice/sync', [EwayController::class, 'einvoiceSync']);
            Route::post('vouchers/{voucher}/eway/from-irn', [EwayController::class, 'ewayFromIrn']);
            Route::get('eway-settings', [EwayController::class, 'settings']);
            Route::get('eway-transporters', [EwayController::class, 'transporters']);
            Route::put('eway-settings', [EwayController::class, 'save']);
            Route::delete('eway-settings', [EwayController::class, 'remove']);
            Route::apiResource('vouchers', VoucherController::class);

            Route::get('removed-lines', [RemovedLineController::class, 'index']);
            Route::post('removed-lines', [RemovedLineController::class, 'store']);
            Route::delete('removed-lines', [RemovedLineController::class, 'destroy']);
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
                Route::get('gst-drill', [ReportController::class, 'gstDrill']);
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
            Route::post('tally/upload-part', [TallyController::class, 'uploadPart']);
            Route::post('tally/prepare', [TallyController::class, 'prepare']);
            Route::post('tally/step', [TallyController::class, 'step']);
            Route::get('tally/export', [TallyController::class, 'export']);

            Route::get('audit-logs', [LookupController::class, 'audit']);
        });
    });
});
