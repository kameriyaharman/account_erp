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

    /** Fetch a captcha, then send a deliberately wrong one: a "wrong captcha" reply proves the details API is reachable. */
    private function probe(): void
    {
        $jar = new CookieJar;
        try {
            $cap = Http::timeout(15)->withOptions(['cookies' => $jar])->get('https://services.gst.gov.in/services/captcha');
            $this->line("probe captcha: HTTP {$cap->status()} ".$cap->header('Content-Type').' cookies='.count($jar->toArray()));
            $api = Http::timeout(15)->withOptions(['cookies' => $jar])->acceptJson()
                ->post('https://services.gst.gov.in/services/api/search/taxpayerDetails', ['gstin' => '27AAPFU0939F1ZV', 'captcha' => '000000']);
            $this->line("probe api: HTTP {$api->status()} ".mb_substr($api->body(), 0, 160));
        } catch (Throwable $e) {
            $this->line('probe FAIL '.mb_substr($e->getMessage(), 0, 160));
        }
        $this->line('tools: qpdf='.(trim((string) shell_exec('command -v qpdf')) ?: 'missing').' msoffcrypto='.(trim((string) shell_exec('command -v msoffcrypto-tool')) ?: 'missing'));
        try {
            $r = Http::timeout(10)->acceptJson()->get('https://ifsc.razorpay.com/HDFC0000001');
            $this->line("probe ifsc: HTTP {$r->status()} ".($r->json('BANK') ?? ''));
        } catch (Throwable $e) {
            $this->line('probe ifsc FAIL '.mb_substr($e->getMessage(), 0, 160));
        }
        try {
            $r = Http::timeout(15)->get('https://ewaybillgst.gov.in/Others/P2PDistance.aspx');
            $b = $r->body();
            preg_match_all('/<input[^>]+name="([^"]+)"/i', $b, $m);
            preg_match_all('/<img[^>]+src="([^"]+)"/i', $b, $img);
            $this->line("probe p2p: HTTP {$r->status()} len=".strlen($b).' inputs='.implode(',', array_slice($m[1], 0, 20)).' imgs='.implode(',', array_slice($img[1], 0, 6)).' cookies='.count($r->cookies()->toArray()));
        } catch (Throwable $e) {
            $this->line('probe p2p FAIL '.mb_substr($e->getMessage(), 0, 160));
        }
    }
}
