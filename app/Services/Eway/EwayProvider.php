<?php

namespace App\Services\Eway;

use App\Models\EwayAccount;

/**
 * One e-way bill API (NIC direct, or a GSP). Adding a GSP later = one more class that implements this.
 * Every method throws EwayException with a readable message on failure.
 */
interface EwayProvider
{
    /** Shown in Settings. */
    public static function label(): string;

    /** Which login fields this provider needs: key => [label, secret?, hint]. */
    public static function fields(): array;

    /** Log in and keep the session on the account. */
    public function authenticate(EwayAccount $account): void;

    /** @return array{ewb_no: string, ewb_date: string, valid_upto: ?string, raw?: array} */
    public function generate(EwayAccount $account, array $bill): array;

    /** @return array{cancel_date: string} */
    public function cancel(EwayAccount $account, string $ewbNo, int $reasonCode, string $remark): array;

    /** @return array{status: string, valid_upto: ?string, raw?: array} */
    public function status(EwayAccount $account, string $ewbNo): array;

    /** An e-way bill already made for this document (so a retry never makes a second one), or null. */
    public function findByDocument(EwayAccount $account, string $docType, string $docNo): ?array;
}
