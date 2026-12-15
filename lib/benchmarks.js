// Published reference rent figures for DKI Jakarta, shown as a clearly-labelled
// "Referensi publik" layer and used by the fair-rent checker only when there are not yet
// enough verified renter entries. Every row MUST carry its source URL and period.
// Never add a figure that wasn't actually published; leave gaps empty instead.
//
// Fields:
//   region   'pusat' | 'utara' | 'barat' | 'selatan' | 'timur' | 'jakarta'
//   type     'kos' | 'kontrakan' | 'apartemen' | 'rumah'
//   unit     'month' (IDR per month, default) | 'm2' (IDR per m² per month; sidebar only)
//   low/high range in `unit` (low === high means a single published average)
//   published the figure exactly as the source states it
//   basis    'asking' (listing/asking prices) | 'index' (portal price index) | 'survey'
//   source, url, period, note
//
// Last checked 2026-12-15. Figures for rumah and kos were re-read on the source pages.

const PINHOME = {
  source: 'Pinhome Indeks Harga Sewa Properti (via detikProperti)',
  url: 'https://www.detik.com/properti/berita/d-8396206/sewa-hunian-di-jakpus-tembus-rp-750-juta-tahun-setara-5-rumah-subsidi',
  period: 'Kuartal 4 2025',
  basis: 'index',
  note: 'Rentang = "Tipe <=54" s.d. "Tipe 121-200" per tahun ÷ 12. Tipe ≥201 tidak dipakai. Sumber tidak menjelaskan arti "Tipe" atau apakah rata-rata/median.',
};
// [region, Tipe<=54, 55-120, 121-200, >=201] in Rp juta per tahun, exactly as published.
const RUMAH = [
  ['utara', 32, 65, 100, 180],
  ['barat', 32, 55, 75, 135],
  ['pusat', 31, 48, 90, 750],
  ['timur', 19, 56, 75, 150],
  ['selatan', 30, 77, 130, 400],
];
const perMonth = (jutaPerYear) => Math.round((jutaPerYear * 1e6) / 12 / 1000) * 1000;

const KUMPARAN = {
  source: 'kumparanBISNIS, analisis 32.001 kos di Mamikos',
  url: 'https://kumparan.com/kumparanbisnis/kami-berburu-kos-di-jaksel-dengan-budget-di-bawah-rp-500-ribu-ternyata-ada-25WoJsb14xP',
  period: 'Juli 2025',
  basis: 'asking',
  note: 'Rata-rata tertimbang harga penawaran di Mamikos.',
};

const CW = {
  source: 'Cushman & Wakefield MarketBeat Jakarta Rental Apartment',
  url: 'https://assets.cushmanwakefield.com/-/media/cw/marketbeat-pdfs/2026/q3/apac-and-gc/indonesiajakartarentalapartment3q26amended.pdf',
  period: 'Kuartal 3 2026',
  basis: 'survey',
  unit: 'm2',
};

export const BENCHMARKS = [
  ...RUMAH.map(([region, t1, t2, t3, t4]) => ({
    ...PINHOME, region, type: 'rumah', low: perMonth(t1), high: perMonth(t3),
    published: `Rp ${t1} jt / ${t2} jt / ${t3} jt / ${t4} jt per tahun (Tipe <=54 / 55-120 / 121-200 / >=201)`,
  })),
  { ...KUMPARAN, region: 'selatan', type: 'kos', low: 1740000, high: 1740000, published: 'rata-rata Rp 1,74 juta' },
  { ...KUMPARAN, region: 'pusat', type: 'kos', low: 1630000, high: 1630000, published: 'rata-rata Rp 1,63 juta' },
  { ...KUMPARAN, region: 'timur', type: 'kos', low: 1200000, high: 1200000, published: 'rata-rata Rp 1,2 juta' },
  { ...CW, region: 'jakarta', type: 'apartemen', area: 'Jakarta (seluruh pasar sewa)', low: 265007, high: 265007,
    published: 'approximately Rp265,007 psm pm', note: 'Semua apartemen sewa, termasuk serviced; segmen menengah-atas.' },
  { ...CW, region: 'jakarta', type: 'apartemen', area: 'Greater Jakarta (kondominium disewakan)', low: 174864, high: 174864,
    published: 'Rp174,864 per sqm per month', note: 'Unit kondominium milik perorangan yang disewakan.' },
];
