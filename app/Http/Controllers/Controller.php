<?php

namespace App\Http\Controllers;

use App\Support\Permissions;
use Illuminate\Http\Request;

abstract class Controller
{
    protected function ensureCan(Request $request, string ...$abilities): void
    {
        $role = $request->attributes->get('company_role');
        foreach ($abilities as $ability) {
            if (Permissions::allows($role, $ability)) {
                return;
            }
        }
        abort(403, 'You do not have permission to do this.');
    }
}
