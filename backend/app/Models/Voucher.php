<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use App\Models\Concerns\CameFromImport;
use App\Models\Concerns\StoresPlainDates;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Voucher extends Model
{
    use StoresPlainDates;

    protected array $plainDates = ['date', 'reference_date', 'due_date'];

    use BelongsToCompany, CameFromImport;

    /** Voucher types with item lines and GST. sales_debit_note = a debit note to a customer (extra amount / rate difference). */
    public const INVOICE_TYPES = ['sales', 'purchase', 'credit_note', 'debit_note', 'sales_debit_note'];

    /** Invoice types on the sales side (output GST, customer party). */
    public const SALES_INVOICE_TYPES = ['sales', 'credit_note', 'sales_debit_note'];

    /** Voucher types entered as plain debit/credit lines. */
    public const ENTRY_TYPES = ['receipt', 'payment', 'contra', 'journal'];

    /** Documents with item lines that never touch the books: quotation, proforma, orders and delivery challan. */
    public const DOC_TYPES = ['quotation', 'proforma', 'sales_order', 'purchase_order', 'delivery_challan'];

    /** Which documents can become which (the next step in the deal). */
    public const CONVERTS_TO = [
        'quotation' => ['proforma', 'sales_order', 'sales'],
        'proforma' => ['sales_order', 'sales'],
        'sales_order' => ['delivery_challan', 'sales'],
        'delivery_challan' => ['sales'],
        'purchase_order' => ['purchase'],
    ];

    /** Stock journal: moves stock between items (consumed → produced) with no ledger entries, like Tally. */
    public const STOCK_TYPES = ['stock_journal'];

    public const TYPES = [...self::INVOICE_TYPES, ...self::ENTRY_TYPES, ...self::DOC_TYPES, ...self::STOCK_TYPES];

    protected $fillable = [
        'company_id', 'type', 'number', 'series', 'date', 'party_ledger_id', 'party_name', 'party_gstin', 'place_of_supply',
        'is_inter_state', 'reverse_charge', 'reference_no', 'reference_date', 'due_date', 'narration', 'subtotal',
        'discount', 'taxable_amount', 'cgst', 'sgst', 'igst', 'cess', 'round_off', 'total', 'status', 'meta',
        'created_by',
    ];

    protected function casts(): array
    {
        return [
            'date' => 'date:Y-m-d',
            'reference_date' => 'date:Y-m-d',
            'due_date' => 'date:Y-m-d',
            'is_inter_state' => 'boolean',
            'reverse_charge' => 'boolean',
            'meta' => 'array',
            'subtotal' => 'decimal:2',
            'discount' => 'decimal:2',
            'taxable_amount' => 'decimal:2',
            'cgst' => 'decimal:2',
            'sgst' => 'decimal:2',
            'igst' => 'decimal:2',
            'cess' => 'decimal:2',
            'round_off' => 'decimal:2',
            'total' => 'decimal:2',
        ];
    }

    public function isInvoice(): bool
    {
        return in_array($this->type, self::INVOICE_TYPES, true);
    }

    public function isDocument(): bool
    {
        return in_array($this->type, self::DOC_TYPES, true);
    }

    /** Item-line vouchers: real invoices plus non-posting documents. */
    public static function hasLines(string $type): bool
    {
        return in_array($type, self::INVOICE_TYPES, true) || in_array($type, self::DOC_TYPES, true);
    }

    public function party(): BelongsTo
    {
        return $this->belongsTo(Ledger::class, 'party_ledger_id');
    }

    public function items(): HasMany
    {
        return $this->hasMany(VoucherItem::class)->orderBy('sort');
    }

    public function entries(): HasMany
    {
        return $this->hasMany(LedgerEntry::class);
    }

    public function stockMovements(): HasMany
    {
        return $this->hasMany(StockMovement::class);
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    /**
     * Who the entry is with, for lists: the party, or for money entries without a party
     * the other account ("Electricity", "HDFC Bank → Cash"). Needs entries.ledger loaded.
     */
    public function accountLabel(): ?string
    {
        // cash bill with a customer name typed on it (meta.cash_customer): show that name
        if ($name = trim((string) ($this->meta['cash_customer']['name'] ?? ''))) {
            return $name.' (cash)';
        }
        if ($this->party) {
            return $this->party->name;
        }
        if ($this->party_name) {
            return $this->party_name;
        }
        if (! $this->relationLoaded('entries')) {
            return null;
        }
        $dr = $this->entries->where('debit', '>', 0)->map(fn ($e) => $e->ledger?->name)->filter()->unique();
        $cr = $this->entries->where('credit', '>', 0)->map(fn ($e) => $e->ledger?->name)->filter()->unique();

        return match ($this->type) {
            'payment' => $dr->implode(', '),
            'receipt' => $cr->implode(', '),
            'contra', 'journal' => trim($cr->implode(', ').' → '.$dr->implode(', '), ' →'),
            'stock_journal' => $this->narration,
            default => null,
        };
    }

    /** Add account_label to each voucher of a list and drop the loaded entries. */
    public static function labelled(iterable $vouchers): void
    {
        foreach ($vouchers as $v) {
            $v->setAttribute('account_label', $v->accountLabel());
            $v->unsetRelation('entries');
        }
    }
}
