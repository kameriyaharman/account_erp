<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('items', function (Blueprint $t) {
            $t->string('item_kind', 10)->nullable()->after('type'); // raw | finished
            $t->unsignedBigInteger('makes_item_id')->nullable()->after('item_kind');
            $t->decimal('makes_qty', 15, 4)->nullable()->after('makes_item_id');
        });
    }

    public function down(): void
    {
        Schema::table('items', function (Blueprint $t) {
            $t->dropColumn(['item_kind', 'makes_item_id', 'makes_qty']);
        });
    }
};
