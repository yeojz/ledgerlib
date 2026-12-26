/*
 * Journals that reach each rule and each way a quantity stops being a safe integer: more than
 * 15 digits, a product, a scaling and a sum past 2^53, and a scale past what a double scales.
 */
export const largeNumbers: readonly (readonly [string, string])[] = [
  [
    "a quantity of 19 digits",
    "2024-01-15 Example\n    Assets:Bank:Checking    1000000000000000000.00 USD\n    Equity:Opening    -1000000000000000000.00 USD\n",
  ],
  [
    "a quantity of 19 digits that does not balance",
    "2024-01-15 Example\n    Assets:Bank:Checking    1000000000000000000.00 USD\n    Equity:Opening    -999999999999999999.99 USD\n",
  ],
  [
    "a product past 2^53 filling an elided posting",
    "2024-01-15 Example\n    Assets:Brokerage    10000000 ACME @ $1000000000.123\n    Assets:Bank:Checking\n",
  ],
  [
    "a product past 2^53 under a lot price",
    "2024-01-15 Example\n    Assets:Brokerage    10000000 ACME {$1000000000.123} @ $1000000000.123\n    Assets:Bank:Checking    -$10000000001230000000.000\n",
  ],
  [
    "a product past 2^53 that does not balance",
    "2024-01-15 Example\n    Assets:Brokerage    10000000 ACME @ $1000000000.123\n    Assets:Bank:Checking    -$10000000001230000000.001\n",
  ],
  [
    "a scaling past 2^53",
    "2024-01-15 Example\n    Assets:Bank:Checking    1000 USD\n    Assets:Bank:Savings    0.00000000000001 USD\n    Equity:Opening\n",
  ],
  [
    "a sum past 2^53",
    "2024-01-15 Example\n    Assets:Bank:Checking    999999999999999 USD\n    Assets:Bank:Savings    0.1 USD\n    Equity:Opening    -999999999999999.1 USD\n",
  ],
  [
    "a sum past 2^53 that does not balance",
    "2024-01-15 Example\n    Assets:Bank:Checking    900000000000000 USD\n    Assets:Bank:Savings    900000000000000 USD\n    Assets:Bank:Checking    900000000000000 USD\n    Assets:Bank:Savings    900000000000000 USD\n    Assets:Bank:Checking    900000000000000 USD\n    Assets:Bank:Savings    900000000000000 USD\n    Assets:Bank:Checking    900000000000000 USD\n    Assets:Bank:Savings    900000000000000 USD\n    Assets:Bank:Checking    900000000000000 USD\n    Assets:Bank:Savings    900000000000000 USD\n    Assets:Bank:Checking    900000000000000 USD\n    Equity:Opening    -1 USD\n",
  ],
  [
    "a scale of 22",
    "2024-01-15 Example\n    Assets:Bank:Checking    0.0000000000000000000001 USD\n    Equity:Opening\n",
  ],
  [
    "a total cost of 19 digits with a negative quantity",
    "2024-01-15 Example\n    Assets:Brokerage    -5 ACME @@ $1000000000000000000.00\n    Assets:Bank:Checking\n",
  ],
  [
    "a large residual in two commodities beside a safe one",
    "2024-01-15 Example\n    Assets:Bank:Checking    10.00 EUR\n    Assets:Brokerage    10000000 ACME @ $1000000000.123\n    Assets:Bank:Savings    -5.00 EUR\n",
  ],
  [
    "zero sums in two commodities with a zero amount past 2^53 elsewhere",
    "2024-01-15 Example\n    Assets:Bank:Checking    10000000000000000 USD\n    Assets:Bank:Savings    -10000000000000000 USD\n    Assets:Brokerage    0 ACME\n    Equity:Opening\n",
  ],
];
