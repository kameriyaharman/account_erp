<?php

use Illuminate\Support\Facades\Route;

// The React app is built into public/ (see Dockerfile). Any non-API path returns it, so React routes work on refresh.
Route::get('/{any?}', function () {
    $index = public_path('index.html');

    return file_exists($index)
        ? response()->file($index, ['Cache-Control' => 'no-cache'])
        : response('ClearTally API is running. Build the frontend into public/ to serve the app.', 200);
})->where('any', '^(?!api/|up$).*');
