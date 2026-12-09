<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Company;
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

        return $tally->import(file_get_contents($request->file('file')->getRealPath()));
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
