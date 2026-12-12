<?php

namespace App\Support;

class Gstin
{
    private const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

    /** Validates format and the check digit (15th character). */
    public static function isValid(?string $gstin): bool
    {
        if ($gstin === null) {
            return false;
        }
        $gstin = strtoupper(trim($gstin));
        if (! preg_match('/^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]Z[0-9A-Z]$/', $gstin)) {
            return false;
        }

        return self::checkDigit(substr($gstin, 0, 14)) === $gstin[14];
    }

    public static function checkDigit(string $first14): string
    {
        $sum = 0;
        foreach (str_split($first14) as $i => $char) {
            $value = strpos(self::CHARS, $char);
            $product = $value * ($i % 2 === 0 ? 1 : 2);
            $sum += intdiv($product, 36) + ($product % 36);
        }

        return self::CHARS[(36 - ($sum % 36)) % 36];
    }

    public static function stateCode(string $gstin): string
    {
        return substr($gstin, 0, 2);
    }

    public static function pan(string $gstin): string
    {
        return substr(strtoupper($gstin), 2, 10);
    }

    /** Info that can be derived offline. Full name/address lookup needs a GSP API. */
    public static function describe(string $gstin): array
    {
        $gstin = strtoupper(trim($gstin));

        return [
            'gstin' => $gstin,
            'valid' => self::isValid($gstin),
            'state_code' => substr($gstin, 0, 2),
            'state' => IndianStates::name(substr($gstin, 0, 2)),
            'pan' => self::pan($gstin),
        ];
    }
}
