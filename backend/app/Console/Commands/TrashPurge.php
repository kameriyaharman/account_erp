<?php

namespace App\Console\Commands;

use App\Services\DataTrash;
use Illuminate\Console\Command;

class TrashPurge extends Command
{
    protected $signature = 'trash:purge';

    protected $description = 'Remove saved copies of deleted data older than 30 days';

    public function handle(DataTrash $trash): int
    {
        $this->info('Removed '.$trash->purgeOld().' old copies.');

        return self::SUCCESS;
    }
}
