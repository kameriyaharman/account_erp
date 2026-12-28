<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    // an import made before import runs existed, found afterwards from its Tally entries (see ImportRun::findOld)
    public function up(): void
    {
        Schema::table('import_runs', fn (Blueprint $t) => $t->boolean('legacy')->default(false)->after('source'));
    }

    public function down(): void
    {
        Schema::table('import_runs', fn (Blueprint $t) => $t->dropColumn('legacy'));
    }
};
