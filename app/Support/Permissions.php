<?php

namespace App\Support;

/**
 * Role-based permissions per company. Abilities are "<area>.<action>".
 */
class Permissions
{
    public const ROLES = ['owner', 'admin', 'accountant', 'sales', 'viewer'];

    private const MAP = [
        'owner' => ['*'],
        'admin' => ['*'],
        'accountant' => ['masters.*', 'vouchers.*', 'reports.*', 'gst.*', 'data.*', 'bank.*'],
        'sales' => ['masters.view', 'masters.create', 'vouchers.view', 'vouchers.create:sales', 'vouchers.create:receipt', 'vouchers.create:credit_note', 'reports.view'],
        'viewer' => ['masters.view', 'vouchers.view', 'reports.view', 'gst.view'],
    ];

    public static function allows(?string $role, string $ability): bool
    {
        foreach (self::MAP[$role] ?? [] as $granted) {
            if ($granted === '*' || $granted === $ability) {
                return true;
            }
            if (str_ends_with($granted, '.*') && str_starts_with($ability, substr($granted, 0, -1))) {
                return true;
            }
        }

        return false;
    }

    public static function forRole(?string $role): array
    {
        return self::MAP[$role] ?? [];
    }
}
