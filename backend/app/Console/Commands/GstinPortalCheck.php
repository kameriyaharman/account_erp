<?php

namespace App\Console\Commands;

use App\Services\GstinLookupService;
use GuzzleHttp\Cookie\CookieJar;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Http;
use Throwable;

/** Checks that this server can reach the free GST portal search (used for GSTIN auto-fill). */
class GstinPortalCheck extends Command
{
    protected $signature = 'gstin:check {--probe : Try several request styles and report each}';

    protected $description = 'Check that the GST portal captcha can be fetched from this server';

    public function handle(GstinLookupService $lookup): int
    {
        if ($this->option('probe')) {
            $this->probe();
        }
        try {
            $cap = $lookup->captcha();
            $this->info('GST portal reachable: captcha received ('.strlen($cap['image']).' bytes).');

            return self::SUCCESS;
        } catch (Throwable $e) {
            $this->warn('GST portal NOT reachable from this server: '.$e->getMessage());

            return self::FAILURE;
        }
    }

    private function probe(): void
    {
        $ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
        $tries = [
            'page' => ['https://services.gst.gov.in/services/searchtp', ['User-Agent' => $ua]],
            'captcha-plain' => ['https://services.gst.gov.in/services/captcha', []],
            'captcha-ua' => ['https://services.gst.gov.in/services/captcha?rnd=0.5', ['User-Agent' => $ua, 'Accept' => 'image/avif,image/webp,image/*,*/*;q=0.8', 'Referer' => 'https://services.gst.gov.in/services/searchtp']],
            'captcha-http1' => ['https://services.gst.gov.in/services/captcha?rnd=0.7', ['User-Agent' => $ua], ['version' => 1.1]],
            'api-get' => ['https://services.gst.gov.in/services/api/search/taxpayerDetails', ['User-Agent' => $ua]],
        ];
        foreach ($tries as $name => $t) {
            try {
                $r = Http::timeout(15)->withOptions(['cookies' => new CookieJar] + ($t[2] ?? []))->withHeaders($t[1])->get($t[0]);
                $this->line("probe {$name}: HTTP {$r->status()} ".$r->header('Content-Type').' '.strlen($r->body()).'b');
            } catch (Throwable $e) {
                $this->line("probe {$name}: FAIL ".mb_substr($e->getMessage(), 0, 120));
            }
        }
    }
}
