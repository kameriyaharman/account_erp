<?php

namespace App\Support;

/**
 * Starting text of the 8 partner agreements. The admin edits them in Admin > Partner legal;
 * every edit makes a new version. Have a lawyer review these before going live.
 */
class LegalDefaults
{
    /** @return array<string, array{0: string, 1: string}> */
    public static function documents(): array
    {
        return [
            'partner_agreement' => ['Partner Agreement', <<<'TXT'
1. Parties. This agreement is between ClearTally ("Company") and the person or firm registering as a partner ("Partner").
2. Appointment. The Company appoints the Partner, on a non-exclusive basis, to introduce and onboard customers for ClearTally Accounting & GST Software in India.
3. Partner duties. The Partner will give correct information about the software, its prices and features, will not make promises on behalf of the Company, and will onboard customers only through the Partner Portal.
4. Customer ownership. Customers onboarded by the Partner are customers of the Company. The Partner gets no right over the customer's business data.
5. Commission. The Partner earns commission as per the Commission Policy in force on the date the customer's payment is received.
6. KYC. The Partner account is activated only after KYC and bank verification are approved.
7. Independent business. The Partner is an independent business and not an employee, agent or legal representative of the Company. The Partner is responsible for its own taxes.
8. Confidentiality. The Partner will keep the Company's and customers' information confidential during and after this agreement.
9. Term and termination. This agreement continues until ended as per the Termination and Suspension Policy.
10. Law and courts. This agreement is governed by the laws of India.
TXT],
            'commission_policy' => ['Commission Policy', <<<'TXT'
1. Commission is calculated automatically when the customer's subscription payment is received by the Company.
2. The rate (percentage or fixed amount) for new subscriptions and renewals is set by the Company and shown in the Partner Portal. The Company may set a different rate for a partner.
3. Commission is first shown as Pending. It becomes Available for withdrawal after the hold period shown in the portal.
4. If a subscription is cancelled or refunded, the commission earned on it is reversed (deducted) from the wallet.
5. Subscriptions below the minimum plan amount set by the Company do not earn commission.
6. Only an authorised admin can adjust commission, and every adjustment is recorded with a reason.
7. The Thailand trip and other incentives are separate from commission.
TXT],
            'payment_policy' => ['Payment and Withdrawal Policy', <<<'TXT'
1. The Partner may request a withdrawal of the Available commission once in a calendar month, with one click.
2. A minimum available amount may apply, as shown in the portal.
3. Payment is made only to the bank account verified in the Partner's KYC.
4. Request status moves through Pending, Approved, Processing and Paid, or Rejected with a reason. A rejected amount returns to the wallet.
5. TDS and other taxes are deducted as required by law.
6. Payment is normally made within 15 working days of approval.
TXT],
            'refund_policy' => ['Refund and Cancellation Policy', <<<'TXT'
1. Customer refunds and cancellations are decided by the Company as per its customer terms.
2. When a customer's subscription is refunded or cancelled, the Partner's commission on that subscription is reversed.
3. If the commission was already paid out, the reversed amount is deducted from future commission.
4. The Partner cannot promise refunds to customers on behalf of the Company.
TXT],
            'privacy_policy' => ['Client Data Privacy Policy', <<<'TXT'
1. The Partner can see only a customer's name, company, contact details and subscription, trial and renewal dates.
2. The Partner cannot see and must not try to access the customer's accounting data, transactions, ledgers, GST returns, reports or passwords.
3. The Partner must use customer contact details only to serve that customer for ClearTally, and must not sell or share them.
4. The Partner must tell the Company immediately about any data leak or misuse it learns of.
5. Personal data is handled as per the Digital Personal Data Protection Act, 2023 and other applicable law.
TXT],
            'usage_policy' => ['Software Usage Policy', <<<'TXT'
1. The Partner Portal may be used only for genuine ClearTally sales and support work.
2. One partner, one account. Sharing login details is not allowed.
3. Fake, duplicate or test customer registrations to earn commission are not allowed.
4. Automated scraping, attempts to break security or to access other partners' data are not allowed.
TXT],
            'code_of_conduct' => ['Partner Code of Conduct', <<<'TXT'
1. Be honest about the software's features and prices.
2. Treat customers with respect. No pressure selling or misleading offers.
3. Do not use the ClearTally name or logo in a misleading way.
4. Follow all applicable laws, including tax and consumer protection laws.
5. Report any conflict of interest to the Company.
TXT],
            'termination_policy' => ['Termination and Suspension Policy', <<<'TXT'
1. Either side may end the partnership with 30 days' written notice.
2. The Company may suspend or end a partner account immediately for fraud, misuse of customer data, false KYC, or breach of these policies.
3. During suspension, the Partner cannot add customers or request withdrawals.
4. On termination, Available commission that is not under dispute is paid as per the Payment and Withdrawal Policy. Customers stay with the Company.
TXT],
        ];
    }
}
