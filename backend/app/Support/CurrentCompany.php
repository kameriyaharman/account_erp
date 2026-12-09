<?php

namespace App\Support;

use App\Models\Company;
use RuntimeException;

/**
 * Holds the company selected for the current request (from the X-Company-Id header).
 * All company-owned models are scoped to it automatically.
 */
class CurrentCompany
{
    private ?Company $company = null;

    public function set(?Company $company): void
    {
        $this->company = $company;
    }

    public function get(): ?Company
    {
        return $this->company;
    }

    public function id(): ?int
    {
        return $this->company?->id;
    }

    public function require(): Company
    {
        return $this->company ?? throw new RuntimeException('No company selected.');
    }
}
