<?php

use App\Support\Uqc;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('ledgers', function (Blueprint $table) {
            $table->string('tan', 10)->nullable()->after('pan');
            $table->string('bank_name')->nullable()->after('bank_ifsc');
            $table->string('bank_branch')->nullable()->after('bank_name');
        });
        foreach (DB::table('companies')->pluck('id') as $id) {
            Uqc::syncUnits($id);
        }
        // invoice lines keep the unit as text: use the GST code there too
        foreach (['Nos' => 'NOS', 'Pcs' => 'PCS', 'Kg' => 'KGS', 'Gm' => 'GMS', 'Ltr' => 'LTR', 'Mtr' => 'MTR', 'Box' => 'BOX', 'Set' => 'SET', 'Pkt' => 'PAC'] as $old => $new) {
            DB::table('voucher_items')->where('unit', $old)->update(['unit' => $new]);
        }
    }

    public function down(): void
    {
        Schema::table('ledgers', function (Blueprint $table) {
            $table->dropColumn(['tan', 'bank_name', 'bank_branch']);
        });
    }
};
