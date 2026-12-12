<?php

namespace App\Support;

/** 125430.50 -> "Rupees One Lakh Twenty Five Thousand Four Hundred Thirty and Fifty Paise Only" (Indian system). */
class AmountInWords
{
    private const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
        'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];

    private const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

    public static function rupees(float $amount): string
    {
        $amount = round(abs($amount), 2);
        $rupees = (int) floor($amount);
        $paise = (int) round(($amount - $rupees) * 100);

        $words = 'Rupees '.($rupees === 0 ? 'Zero' : self::words($rupees));
        if ($paise > 0) {
            $words .= ' and '.self::words($paise).' Paise';
        }

        return $words.' Only';
    }

    public static function words(int $n): string
    {
        $parts = [];
        foreach ([[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand'], [100, 'Hundred']] as [$size, $name]) {
            if ($n >= $size) {
                $count = intdiv($n, $size);
                $parts[] = ($size === 10000000 ? self::words($count) : self::belowHundred($count)).' '.$name;
                $n %= $size;
            }
        }
        if ($n > 0) {
            $parts[] = self::belowHundred($n);
        }

        return implode(' ', $parts);
    }

    private static function belowHundred(int $n): string
    {
        return $n < 20 ? self::ONES[$n] : trim(self::TENS[intdiv($n, 10)].' '.self::ONES[$n % 10]);
    }

    /** Common currencies: name of the unit and of the hundredth part. */
    public const CURRENCIES = [
        'USD' => ['US Dollars', 'Cents'], 'EUR' => ['Euros', 'Cents'], 'GBP' => ['Pounds Sterling', 'Pence'], 'AED' => ['UAE Dirhams', 'Fils'],
        'AUD' => ['Australian Dollars', 'Cents'], 'CAD' => ['Canadian Dollars', 'Cents'], 'SGD' => ['Singapore Dollars', 'Cents'], 'NZD' => ['New Zealand Dollars', 'Cents'],
        'HKD' => ['Hong Kong Dollars', 'Cents'], 'JPY' => ['Japanese Yen', 'Sen'], 'CHF' => ['Swiss Francs', 'Centimes'], 'SAR' => ['Saudi Riyals', 'Halalas'],
        'QAR' => ['Qatari Riyals', 'Dirhams'], 'OMR' => ['Omani Rials', 'Baisa'], 'KWD' => ['Kuwaiti Dinars', 'Fils'], 'BHD' => ['Bahraini Dinars', 'Fils'],
        'ZAR' => ['South African Rand', 'Cents'], 'MYR' => ['Malaysian Ringgit', 'Sen'], 'THB' => ['Thai Baht', 'Satang'], 'CNY' => ['Chinese Yuan', 'Fen'],
        'NPR' => ['Nepalese Rupees', 'Paisa'], 'LKR' => ['Sri Lankan Rupees', 'Cents'], 'BDT' => ['Bangladeshi Taka', 'Poisha'], 'SEK' => ['Swedish Kronor', 'Ore'],
    ];

    /** 1250.5 USD -> "US Dollars One Thousand Two Hundred Fifty and Fifty Cents Only" (international system). */
    public static function currency(float $amount, string $code): string
    {
        [$unit, $sub] = self::CURRENCIES[strtoupper($code)] ?? [strtoupper($code), 'Cents'];
        $amount = round(abs($amount), 2);
        $whole = (int) floor($amount);
        $cents = (int) round(($amount - $whole) * 100);
        $words = $unit.' '.($whole === 0 ? 'Zero' : self::international($whole));
        if ($cents > 0) {
            $words .= ' and '.self::belowHundred($cents).' '.$sub;
        }

        return $words.' Only';
    }

    private static function international(int $n): string
    {
        $parts = [];
        foreach ([[1000000000, 'Billion'], [1000000, 'Million'], [1000, 'Thousand']] as [$size, $name]) {
            if ($n >= $size) {
                $parts[] = self::international(intdiv($n, $size)).' '.$name;
                $n %= $size;
            }
        }
        if ($n >= 100) {
            $parts[] = self::ONES[intdiv($n, 100)].' Hundred';
            $n %= 100;
        }
        if ($n > 0) {
            $parts[] = self::belowHundred($n);
        }

        return implode(' ', $parts);
    }
}
