<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Third Party Services
    |--------------------------------------------------------------------------
    |
    | This file is for storing the credentials for third party services such
    | as Resend, Postmark, AWS, and more. This file provides the de facto
    | location for this type of information, allowing packages to have
    | a conventional file to locate the various service credentials.
    |
    */

    // e-way bill / e-invoice GSP; the master admin can also set the key from the admin panel
    'gstinapi' => [
        'key' => env('GSTINAPI_KEY'),
        'url' => env('GSTINAPI_URL', 'https://gstinapi.in'),
    ],

    'support_email' => env('SUPPORT_EMAIL', 'support@cleartally.in'),

    'razorpay' => [
        // master admin can also set these in Admin > Online payments (saved encrypted, they win over .env)
        'key_id' => env('RAZORPAY_KEY_ID'),
        'key_secret' => env('RAZORPAY_KEY_SECRET'),
        'webhook_secret' => env('RAZORPAY_WEBHOOK_SECRET'),
        'base' => env('RAZORPAY_BASE', 'https://api.razorpay.com'),
    ],

    'brevo' => [
        'key' => env('BREVO_API_KEY'),
    ],

    // Resend (resend.com): the master admin saves the key in Admin > Emails; this is only the fallback
    'resend' => [
        'key' => env('RESEND_API_KEY'),
    ],

    'postmark' => [
        'key' => env('POSTMARK_API_KEY'),
    ],

    'resend' => [
        'key' => env('RESEND_API_KEY'),
    ],

    'ses' => [
        'key' => env('AWS_ACCESS_KEY_ID'),
        'secret' => env('AWS_SECRET_ACCESS_KEY'),
        'region' => env('AWS_DEFAULT_REGION', 'us-east-1'),
    ],

    'slack' => [
        'notifications' => [
            'bot_user_oauth_token' => env('SLACK_BOT_USER_OAUTH_TOKEN'),
            'channel' => env('SLACK_BOT_USER_DEFAULT_CHANNEL'),
        ],
    ],

    // GSTIN name/address lookup. Without a provider only state + PAN are filled.
    'gstin' => [
        'provider' => env('GSTIN_PROVIDER'), // cashfree (paid, no captcha). Empty = free GST portal search with captcha.
        'portal' => env('GSTIN_PORTAL_LOOKUP', true),
        'cashfree' => [
            'id' => env('CASHFREE_CLIENT_ID'),
            'secret' => env('CASHFREE_CLIENT_SECRET'),
            'env' => env('CASHFREE_ENV', 'sandbox'), // sandbox or production
        ],
    ],

];
