<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // a copy of what a user deleted (party, all entries, a whole company): the master admin can put it back for 30 days
        Schema::create('data_backups', function (Blueprint $t) {
            $t->id();
            $t->unsignedBigInteger('tenant_id')->nullable()->index();
            $t->unsignedBigInteger('company_id')->index();
            $t->unsignedBigInteger('user_id')->nullable();
            $t->string('kind', 12); // party | entries | company
            $t->string('label');
            $t->string('path');
            $t->unsignedInteger('rows')->default(0);
            $t->timestamp('restored_at')->nullable();
            $t->timestamps();
        });
        // support tickets from clients too (partners already had them)
        Schema::table('support_tickets', function (Blueprint $t) {
            $t->unsignedBigInteger('partner_id')->nullable()->change();
            $t->unsignedBigInteger('tenant_id')->nullable()->after('partner_id');
            $t->unsignedBigInteger('company_id')->nullable()->after('tenant_id');
            $t->unsignedBigInteger('user_id')->nullable()->after('company_id');
            $t->string('contact', 120)->nullable()->after('message');
            $t->boolean('emailed')->default(false);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('data_backups');
        Schema::table('support_tickets', fn (Blueprint $t) => $t->dropColumn(['tenant_id', 'company_id', 'user_id', 'contact', 'emailed']));
    }
};
