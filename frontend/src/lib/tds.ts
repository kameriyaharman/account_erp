/** Common TDS sections with the usual rate (individual/HUF vs others where it differs). Users can change the amount. */
export const TDS_SECTIONS = [
  { code: '194C', label: '194C Contractor / transport', rate: 2, note: '1% for individual / HUF' },
  { code: '194J', label: '194J Professional / technical fees', rate: 10, note: '2% for technical services' },
  { code: '194H', label: '194H Commission / brokerage', rate: 2 },
  { code: '194I', label: '194I Rent (land, building)', rate: 10, note: '2% for plant & machinery' },
  { code: '194Q', label: '194Q Purchase of goods', rate: 0.1 },
  { code: '194A', label: '194A Interest (other than bank)', rate: 10 },
  { code: '192', label: '192 Salary', rate: 0, note: 'As per slab' },
  { code: 'OTH', label: 'Other', rate: 0 },
]
export const tdsRate = (code?: string | null) => TDS_SECTIONS.find((s) => s.code === code)?.rate ?? 0
