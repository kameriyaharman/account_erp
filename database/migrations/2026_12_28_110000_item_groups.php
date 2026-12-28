<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** Item groups (Tally: stock groups), so products can be seen category wise. */
    public function up(): void
    {
        Schema::create('item_groups', function (Blueprint $t) {
            $t->id();
            $t->foreignId('company_id')->constrained()->cascadeOnDelete();
            $t->string('name', 100);
            $t->unsignedBigInteger('parent_id')->nullable()->index();
            $t->unsignedBigInteger('import_run_id')->nullable()->index();
            $t->timestamps();
            $t->unique(['company_id', 'name']);
        });
        Schema::table('items', function (Blueprint $t) {
            $t->unsignedBigInteger('item_group_id')->nullable();
            $t->index('item_group_id');
        });
    }

    public function down(): void
    {
        Schema::table('items', function (Blueprint $t) {
            $t->dropIndex(['item_group_id']);
            $t->dropColumn('item_group_id');
        });
        Schema::dropIfExists('item_groups');
    }
};
