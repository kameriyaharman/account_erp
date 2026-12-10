/** Countries with their currency, for export customers / import suppliers. India first. */
export const COUNTRIES: [string, string][] = [
  ['India', 'INR'], ['United States', 'USD'], ['United Kingdom', 'GBP'], ['United Arab Emirates', 'AED'], ['Canada', 'CAD'], ['Australia', 'AUD'],
  ['Singapore', 'SGD'], ['Germany', 'EUR'], ['France', 'EUR'], ['Netherlands', 'EUR'], ['Italy', 'EUR'], ['Spain', 'EUR'], ['Ireland', 'EUR'],
  ['Belgium', 'EUR'], ['Austria', 'EUR'], ['Portugal', 'EUR'], ['Finland', 'EUR'], ['Greece', 'EUR'], ['Switzerland', 'CHF'], ['Sweden', 'SEK'],
  ['Norway', 'NOK'], ['Denmark', 'DKK'], ['Poland', 'PLN'], ['New Zealand', 'NZD'], ['Saudi Arabia', 'SAR'], ['Qatar', 'QAR'], ['Oman', 'OMR'],
  ['Kuwait', 'KWD'], ['Bahrain', 'BHD'], ['Israel', 'ILS'], ['Turkey', 'TRY'], ['Egypt', 'EGP'], ['South Africa', 'ZAR'], ['Kenya', 'KES'],
  ['Nigeria', 'NGN'], ['Japan', 'JPY'], ['China', 'CNY'], ['Hong Kong', 'HKD'], ['South Korea', 'KRW'], ['Taiwan', 'TWD'], ['Malaysia', 'MYR'],
  ['Thailand', 'THB'], ['Indonesia', 'IDR'], ['Philippines', 'PHP'], ['Vietnam', 'VND'], ['Nepal', 'NPR'], ['Sri Lanka', 'LKR'], ['Bangladesh', 'BDT'],
  ['Bhutan', 'BTN'], ['Maldives', 'MVR'], ['Mauritius', 'MUR'], ['Brazil', 'BRL'], ['Mexico', 'MXN'], ['Argentina', 'ARS'], ['Chile', 'CLP'],
  ['Colombia', 'COP'], ['Dominican Republic', 'DOP'], ['Russia', 'RUB'], ['Ukraine', 'UAH'],
]
export const CURRENCIES = [...new Set(COUNTRIES.map(([, c]) => c))].sort()
export const currencyOf = (country?: string | null) => COUNTRIES.find(([n]) => n === country)?.[1] ?? null
