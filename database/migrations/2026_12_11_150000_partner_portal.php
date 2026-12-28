<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Partner portal: partners (with KYC and bank), legal agreements, plans and subscriptions,
 * commission ledger, withdrawals, incentives (Thailand trip), notifications, support and activity log.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('partners', function (Blueprint $t) {
            $t->id();
            $t->foreignId('user_id')->unique()->constrained()->cascadeOnDelete();
            $t->string('code', 20)->unique()->nullable();
            $t->string('name');
            $t->string('mobile', 15)->unique();
            $t->string('email')->unique();
            $t->string('firm_name')->nullable();
            $t->text('address')->nullable();
            $t->string('city', 80)->nullable();
            $t->string('state_code', 2)->nullable();
            $t->string('pincode', 6)->nullable();
            $t->text('pan')->nullable();             // encrypted
            $t->string('pan_hash', 64)->nullable()->index(); // duplicate check without decrypting
            $t->string('aadhaar_last4', 4)->nullable();
            $t->string('photo_path')->nullable();
            $t->string('pan_doc_path')->nullable();
            $t->string('aadhaar_doc_path')->nullable();
            $t->string('kyc_status', 20)->default('not_started'); // not_started, submitted, approved, rejected
            $t->string('kyc_provider', 30)->default('manual');
            $t->string('kyc_ref')->nullable();
            $t->text('kyc_note')->nullable();
            $t->timestamp('kyc_submitted_at')->nullable();
            $t->timestamp('kyc_decided_at')->nullable();
            $t->foreignId('kyc_decided_by')->nullable()->constrained('users')->nullOnDelete();
            $t->string('bank_holder')->nullable();
            $t->text('bank_account')->nullable();    // encrypted
            $t->string('bank_account_last4', 4)->nullable();
            $t->string('bank_ifsc', 11)->nullable();
            $t->string('bank_name')->nullable();
            $t->string('bank_branch')->nullable();
            $t->string('bank_doc_path')->nullable();
            $t->string('bank_status', 20)->default('not_started'); // not_started, submitted, verified, rejected
            $t->string('status', 20)->default('pending'); // pending (until KYC), active, inactive, suspended
            $t->string('commission_type', 10)->nullable();   // partner-wise override: percent / fixed
            $t->decimal('commission_value', 12, 2)->nullable();
            $t->string('renewal_type', 10)->nullable();
            $t->decimal('renewal_value', 12, 2)->nullable();
            $t->boolean('two_factor')->default(false);
            $t->timestamp('email_verified_at')->nullable();
            $t->timestamps();
        });

        Schema::create('partner_otps', function (Blueprint $t) {
            $t->id();
            $t->string('email')->index();
            $t->string('purpose', 20); // signup, login, reset
            $t->string('code_hash');
            $t->unsignedTinyInteger('attempts')->default(0);
            $t->timestamp('expires_at');
            $t->timestamps();
        });

        Schema::create('legal_documents', function (Blueprint $t) {
            $t->id();
            $t->string('key', 40);
            $t->string('title');
            $t->unsignedInteger('version')->default(1);
            $t->longText('body');
            $t->boolean('is_current')->default(true);
            $t->boolean('needs_fresh_acceptance')->default(true);
            $t->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamps();
            $t->unique(['key', 'version']);
        });

        Schema::create('legal_acceptances', function (Blueprint $t) {
            $t->id();
            $t->foreignId('partner_id')->constrained()->cascadeOnDelete();
            $t->foreignId('legal_document_id')->constrained()->cascadeOnDelete();
            $t->string('doc_key', 40);
            $t->unsignedInteger('version');
            $t->string('ip', 45)->nullable();
            $t->string('user_agent')->nullable();
            $t->timestamp('accepted_at');
            $t->unique(['partner_id', 'legal_document_id']);
        });

        Schema::create('plans', function (Blueprint $t) {
            $t->id();
            $t->string('name');
            $t->decimal('price', 12, 2); // for the whole duration, before GST
            $t->unsignedSmallInteger('months')->default(12);
            $t->boolean('is_active')->default(true);
            $t->unsignedSmallInteger('sort')->default(0);
            $t->timestamps();
        });

        Schema::table('tenants', function (Blueprint $t) {
            $t->string('customer_code', 20)->nullable()->unique();
            $t->foreignId('partner_id')->nullable()->constrained()->nullOnDelete();
            $t->timestamp('partner_mapped_at')->nullable();
            $t->date('subscription_ends_at')->nullable();
            $t->timestamp('trial_extended_at')->nullable();
            $t->foreignId('trial_extended_by')->nullable()->constrained('partners')->nullOnDelete();
        });
        foreach (DB::table('tenants')->pluck('id') as $id) {
            DB::table('tenants')->where('id', $id)->update(['customer_code' => 'CT'.str_pad((string) $id, 6, '0', STR_PAD_LEFT)]);
        }

        Schema::create('subscriptions', function (Blueprint $t) {
            $t->id();
            $t->foreignId('tenant_id')->constrained()->cascadeOnDelete();
            $t->foreignId('plan_id')->nullable()->constrained()->nullOnDelete();
            $t->foreignId('partner_id')->nullable()->constrained()->nullOnDelete();
            $t->string('ref', 30)->unique();
            $t->string('kind', 10)->default('new'); // new, renewal
            $t->string('plan_name');
            $t->unsignedSmallInteger('months');
            $t->decimal('amount', 12, 2);
            $t->string('status', 20)->default('pending'); // pending (awaiting payment), active, cancelled, refunded
            $t->date('starts_on')->nullable();
            $t->date('ends_on')->nullable();
            $t->timestamp('paid_at')->nullable();
            $t->string('payment_ref')->nullable();
            $t->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamps();
        });

        Schema::create('partner_withdrawals', function (Blueprint $t) {
            $t->id();
            $t->foreignId('partner_id')->constrained()->cascadeOnDelete();
            $t->string('ref', 30)->unique();
            $t->string('month', 7); // YYYY-MM the request was made in
            $t->decimal('amount', 12, 2);
            $t->string('status', 20)->default('pending'); // pending, approved, processing, paid, rejected
            $t->timestamp('requested_at');
            $t->timestamp('decided_at')->nullable();
            $t->foreignId('decided_by')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamp('paid_at')->nullable();
            $t->string('payment_ref')->nullable();
            $t->text('note')->nullable();
            $t->json('bank')->nullable(); // bank details snapshot (masked)
            $t->timestamps();
            $t->index(['partner_id', 'month']);
        });

        Schema::create('commission_entries', function (Blueprint $t) {
            $t->id();
            $t->foreignId('partner_id')->constrained()->cascadeOnDelete();
            $t->foreignId('tenant_id')->nullable()->constrained()->nullOnDelete();
            $t->foreignId('subscription_id')->nullable()->constrained()->nullOnDelete();
            $t->foreignId('withdrawal_id')->nullable()->constrained('partner_withdrawals')->nullOnDelete();
            $t->string('type', 15); // new, renewal, reversal, adjustment
            $t->decimal('base_amount', 12, 2)->default(0);
            $t->string('rate_label', 30)->nullable();
            $t->decimal('amount', 12, 2); // signed: reversal / minus adjustment is negative
            $t->string('status', 15)->default('pending'); // pending (hold period), available
            $t->date('available_on')->nullable();
            $t->text('note')->nullable();
            $t->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamps();
        });

        Schema::create('incentive_programs', function (Blueprint $t) {
            $t->id();
            $t->string('title');
            $t->date('starts_on');
            $t->date('ends_on');
            $t->decimal('target_amount', 14, 2)->default(0);   // eligible sales needed
            $t->unsignedInteger('min_customers')->default(0);   // and at least this many paid customers
            $t->unsignedInteger('max_winners')->nullable();
            $t->text('rules')->nullable();
            $t->string('status', 15)->default('open'); // open, closed
            $t->timestamps();
        });

        Schema::create('incentive_winners', function (Blueprint $t) {
            $t->id();
            $t->foreignId('incentive_program_id')->constrained()->cascadeOnDelete();
            $t->foreignId('partner_id')->constrained()->cascadeOnDelete();
            $t->decimal('sales', 14, 2)->default(0);
            $t->text('note')->nullable();
            $t->foreignId('declared_by')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamps();
            $t->unique(['incentive_program_id', 'partner_id']);
        });

        Schema::create('partner_settings', function (Blueprint $t) {
            $t->string('key', 50)->primary();
            $t->text('value')->nullable();
        });

        Schema::create('partner_notifications', function (Blueprint $t) {
            $t->id();
            $t->foreignId('partner_id')->constrained()->cascadeOnDelete();
            $t->string('kind', 40);
            $t->string('title');
            $t->text('body')->nullable();
            $t->boolean('emailed')->default(false);
            $t->timestamp('read_at')->nullable();
            $t->timestamps();
        });

        Schema::create('partner_activities', function (Blueprint $t) {
            $t->id();
            $t->foreignId('partner_id')->nullable()->constrained()->cascadeOnDelete();
            $t->foreignId('user_id')->nullable()->constrained()->nullOnDelete();
            $t->foreignId('tenant_id')->nullable()->constrained()->nullOnDelete();
            $t->string('action', 50)->index();
            $t->text('details')->nullable();
            $t->string('ip', 45)->nullable();
            $t->string('user_agent')->nullable();
            $t->timestamp('created_at')->useCurrent();
        });

        Schema::create('support_tickets', function (Blueprint $t) {
            $t->id();
            $t->foreignId('partner_id')->constrained()->cascadeOnDelete();
            $t->string('subject');
            $t->text('message');
            $t->text('reply')->nullable();
            $t->string('status', 15)->default('open'); // open, answered, closed
            $t->timestamp('replied_at')->nullable();
            $t->timestamps();
        });
    }

    public function down(): void
    {
        Schema::table('tenants', function (Blueprint $t) {
            $t->dropConstrainedForeignId('trial_extended_by');
            $t->dropConstrainedForeignId('partner_id');
            $t->dropColumn(['customer_code', 'partner_mapped_at', 'subscription_ends_at', 'trial_extended_at']);
        });
        foreach (['support_tickets', 'partner_activities', 'partner_notifications', 'partner_settings', 'incentive_winners', 'incentive_programs', 'commission_entries', 'partner_withdrawals', 'subscriptions', 'plans', 'legal_acceptances', 'legal_documents', 'partner_otps', 'partners'] as $table) {
            Schema::dropIfExists($table);
        }
    }
};
