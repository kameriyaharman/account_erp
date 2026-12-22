<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Company;
use App\Models\ImportRun;
use App\Services\TallyChunkedImport;
use App\Services\TallyService;
use App\Support\CurrentCompany;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

class TallyController extends Controller
{
    public function import(Request $request, TallyService $tally)
    {
        $this->ensureCan($request, 'data.import');
        $request->validate(['file' => 'required|file|max:51200']); // 50 MB
        @set_time_limit(600);

        $file = $request->file('file');
        $run = ImportRun::start('tally', $file->getClientOriginalName());
        try {
            $result = $run->track(fn () => $tally->import(file_get_contents($file->getRealPath())));
        } finally {
            $run->finish();
        }

        return $result + ['import_id' => $run->exists ? $run->id : null];
    }

    /** Big files: the browser sends small parts (1.5 MB each, gzipped when it can). */
    public function uploadPart(Request $request, TallyChunkedImport $big)
    {
        $this->ensureCan($request, 'data.import');
        $data = $request->validate(['upload_id' => 'required|alpha_num|between:8,40', 'index' => 'required|integer|min:0|max:2000', 'member' => 'nullable|integer|min:0|max:100000', 'file' => 'required|file|max:8192']);

        return ['received' => $big->addChunk($data['upload_id'], (int) $data['index'], $request->file('file'), (int) ($data['member'] ?? 0))];
    }

    public function prepare(Request $request, TallyChunkedImport $big)
    {
        $this->ensureCan($request, 'data.import');
        $data = $request->validate(['upload_id' => 'required|alpha_num|between:8,40', 'gzip' => 'boolean']);

        return $big->prepare($data['upload_id'], $request->boolean('gzip'));
    }

    public function step(Request $request, TallyChunkedImport $big)
    {
        $this->ensureCan($request, 'data.import');
        $data = $request->validate(['upload_id' => 'required|alpha_num|between:8,40', 'step' => 'required|integer|min:0', 'file_name' => 'nullable|string|max:200']);

        return $big->step($data['upload_id'], (int) $data['step'], $data['file_name'] ?? null);
    }

    public function export(Request $request, TallyService $tally, CurrentCompany $current)
    {
        $this->ensureCan($request, 'data.export');
        $data = $request->validate([
            'from' => 'nullable|date', 'to' => 'nullable|date',
            'masters' => 'nullable|boolean', 'vouchers' => 'nullable|boolean',
        ]);
        $to = $data['to'] ?? now()->toDateString();
        $from = $data['from'] ?? Company::fyStartFor($to)->toDateString();
        $xml = $tally->export($from, $to, $request->boolean('masters', true), $request->boolean('vouchers', true));
        $name = Str::slug($current->require()->name).'-tally-'.$from.'-to-'.$to.'.xml';

        return response($xml, 200, [
            'Content-Type' => 'application/xml; charset=UTF-8',
            'Content-Disposition' => "attachment; filename=\"{$name}\"",
        ]);
    }
}
