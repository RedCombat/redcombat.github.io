/**
 * Exact 12-row fictional auto-shop vendor invoice dataset carried over from v1.
 * Strictly fictional vendor names and invoice numbers — zero real PII.
 */

export const SAMPLE_INVOICE_META = {
  title: 'Sample Auto-Shop Vendor Invoices (4 messy files combined)',
  subtitle: '12 rows checked • Auto-fixes logged • Nothing changed without your say-so',
  files: [
    'lonestar_dec.csv',
    'alamo_fleet.xlsx',
    'hillcountry_oil.csv',
    'lonestar_email.csv'
  ]
};

export const SAMPLE_RAW_INVOICES = [
  // 7 Green rows (auto-cleaned formatting fixes)
  {
    source: 'lonestar_dec.csv',
    vendor: '  lone star auto parts ',
    invoice: 'LS-1041',
    date: '12/02/2026',
    item: 'oil filter - spin on',
    qty: '6',
    unitPrice: '$ 8.50',
    lineTotal: '$51.00'
  },
  {
    source: 'lonestar_dec.csv',
    vendor: 'LONE STAR AUTO PARTS',
    invoice: 'ls-1042',
    date: 'Dec 3, 2026',
    item: 'Brake Pad Set (Ceramic)',
    qty: '2',
    unitPrice: '68.00',
    lineTotal: '136.00'
  },
  {
    source: 'alamo_fleet.xlsx',
    vendor: 'alamo fleet supply',
    invoice: 'AF-881',
    date: '2026/12/03',
    item: '  Wiper Blade 22 in.  ',
    qty: '4',
    unitPrice: 'USD 14.50',
    lineTotal: '58.00'
  },
  {
    source: 'hillcountry_oil.csv',
    vendor: 'Hill Country Fluids',
    invoice: 'HC-301',
    date: '12-4-26',
    item: 'Synthetic 5W-20 Oil (Case)',
    qty: '3',
    unitPrice: '$32.00',
    lineTotal: '$96.00'
  },
  {
    source: 'hillcountry_oil.csv',
    vendor: 'hill country fluids  ',
    invoice: 'HC-302',
    date: '2026-12-05',
    item: 'Synthetic 5W-20 Oil (Case)',
    qty: '2',
    unitPrice: '32.00',
    lineTotal: '64.00'
  },
  {
    source: 'alamo_fleet.xlsx',
    vendor: 'ALAMO  FLEET SUPPLY',
    invoice: 'AF-884',
    date: '12/06/2026',
    item: 'Air Filter - Cabin',
    qty: '5',
    unitPrice: '$11.20',
    lineTotal: '56.00'
  },
  {
    source: 'lonestar_dec.csv',
    vendor: 'Lone Star Auto Parts',
    invoice: 'LS-1045',
    date: '2026-12-08',
    item: 'Spark Plug Set (4-pk)',
    qty: '3',
    unitPrice: '24.00',
    lineTotal: '72.00'
  },
  // 3 Amber rows (Needs Your Look)
  {
    source: 'lonestar_email.csv',
    vendor: 'Lone Star Auto Parts',
    invoice: 'LS-1042',
    date: '12/03/2026',
    item: 'Brake Pad Set (Ceramic)',
    qty: '2',
    unitPrice: '$68.00',
    lineTotal: '$136.00'
  },
  {
    source: 'hillcountry_oil.csv',
    vendor: 'Hill Country Fluids',
    invoice: 'HC-309',
    date: '12/09/2026',
    item: 'Synthetic 5W-20 Oil (Case)',
    qty: '4',
    unitPrice: '$40.50',
    lineTotal: '$162.00'
  },
  {
    source: 'alamo_fleet.xlsx',
    vendor: 'Alamo Fleet Supply',
    invoice: 'AF-890',
    date: '12/10/2026',
    item: 'Serpentine Belt Kit',
    qty: '3',
    unitPrice: '$45.00',
    lineTotal: '$155.00'
  },
  // 2 Red rows (Held Back Safely)
  {
    source: 'alamo_fleet.xlsx',
    vendor: 'Alamo Fleet Supply',
    invoice: 'AF-893',
    date: '12/11/2026',
    item: 'Coolant Flush Kit',
    qty: '2',
    unitPrice: '$29.00',
    lineTotal: 'TBD'
  },
  {
    source: 'lonestar_email.csv',
    vendor: 'Lone Star Auto Parts',
    invoice: '',
    date: '',
    item: 'Shop Rags (Bulk Box)',
    qty: '1',
    unitPrice: '$22.50',
    lineTotal: '$22.50'
  }
];
