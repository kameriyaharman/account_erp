<?php

namespace App\Console\Commands;

use App\Services\GstinLookupService;
use Illuminate\Console\Command;
use Throwable;

/** Checks that this server can reach the free GST portal search (used for GSTIN auto-fill). */
class GstinPortalCheck extends Command
{
    protected $signature = 'gstin:check';

    protected $description = 'Check that the GST portal captcha can be fetched from this server';

    public function handle(GstinLookupService $lookup): int
    {
        try {
            $cap = $lookup->captcha();
            $this->info('GST portal reachable: captcha received ('.strlen($cap['image']).' bytes).');

            return self::SUCCESS;
        } catch (Throwable $e) {
            $this->warn('GST portal NOT reachable from this server: '.$e->getMessage());

            return self::FAILURE;
        }
    }
}
