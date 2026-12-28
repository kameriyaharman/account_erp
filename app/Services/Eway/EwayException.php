<?php

namespace App\Services\Eway;

use RuntimeException;

/** A failed e-way bill call, with a message the user can act on. */
class EwayException extends RuntimeException
{
    public function __construct(string $message, public readonly ?string $code_ = null, public readonly bool $retryable = false)
    {
        parent::__construct($message);
    }
}
