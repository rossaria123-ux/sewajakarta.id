// The five mainland administrative cities (kota administrasi) of DKI Jakarta
// and their kecamatan, with approximate centroids. Used to auto-assign a
// submitted pin to a region/kecamatan and to reject pins outside Jakarta.
// Kepulauan Seribu is intentionally excluded.

export const REGIONS = {
  pusat:   { name: 'Jakarta Pusat',   color: '#e4572e' },
  utara:   { name: 'Jakarta Utara',   color: '#2e86ab' },
  barat:   { name: 'Jakarta Barat',   color: '#8e44ad' },
  selatan: { name: 'Jakarta Selatan', color: '#27ae60' },
  timur:   { name: 'Jakarta Timur',   color: '#f39c12' },
};

export const KECAMATAN = [
  // Jakarta Pusat
  ['pusat', 'Gambir', -6.1767, 106.8191],
  ['pusat', 'Sawah Besar', -6.1528, 106.8339],
  ['pusat', 'Kemayoran', -6.1622, 106.8556],
  ['pusat', 'Senen', -6.1797, 106.8456],
  ['pusat', 'Cempaka Putih', -6.1806, 106.8689],
  ['pusat', 'Menteng', -6.1964, 106.8336],
  ['pusat', 'Tanah Abang', -6.2047, 106.8131],
  ['pusat', 'Johar Baru', -6.1853, 106.8569],
  // Jakarta Utara
  ['utara', 'Penjaringan', -6.1153, 106.7811],
  ['utara', 'Pademangan', -6.1336, 106.8406],
  ['utara', 'Tanjung Priok', -6.1292, 106.8775],
  ['utara', 'Koja', -6.1175, 106.9061],
  ['utara', 'Kelapa Gading', -6.1606, 106.9056],
  ['utara', 'Cilincing', -6.1203, 106.9431],
  // Jakarta Barat
  ['barat', 'Cengkareng', -6.1514, 106.7353],
  ['barat', 'Grogol Petamburan', -6.1667, 106.7894],
  ['barat', 'Taman Sari', -6.1453, 106.8136],
  ['barat', 'Tambora', -6.1458, 106.8000],
  ['barat', 'Kebon Jeruk', -6.1931, 106.7700],
  ['barat', 'Kalideres', -6.1386, 106.7036],
  ['barat', 'Palmerah', -6.1950, 106.7936],
  ['barat', 'Kembangan', -6.1889, 106.7389],
  // Jakarta Selatan
  ['selatan', 'Tebet', -6.2264, 106.8556],
  ['selatan', 'Setiabudi', -6.2186, 106.8300],
  ['selatan', 'Mampang Prapatan', -6.2453, 106.8231],
  ['selatan', 'Pasar Minggu', -6.2850, 106.8436],
  ['selatan', 'Kebayoran Lama', -6.2425, 106.7803],
  ['selatan', 'Cilandak', -6.2861, 106.7964],
  ['selatan', 'Kebayoran Baru', -6.2431, 106.7986],
  ['selatan', 'Pancoran', -6.2508, 106.8461],
  ['selatan', 'Jagakarsa', -6.3328, 106.8222],
  ['selatan', 'Pesanggrahan', -6.2553, 106.7600],
  // Jakarta Timur
  ['timur', 'Matraman', -6.2042, 106.8608],
  ['timur', 'Pulo Gadung', -6.1878, 106.8922],
  ['timur', 'Jatinegara', -6.2250, 106.8722],
  ['timur', 'Kramat Jati', -6.2700, 106.8664],
  ['timur', 'Pasar Rebo', -6.3164, 106.8558],
  ['timur', 'Cakung', -6.1875, 106.9442],
  ['timur', 'Duren Sawit', -6.2333, 106.9139],
  ['timur', 'Makasar', -6.2750, 106.8869],
  ['timur', 'Ciracas', -6.3236, 106.8750],
  ['timur', 'Cipayung', -6.3194, 106.9028],
].map(([region, name, lat, lng]) => ({ region, name, lat, lng }));

export function distanceKm(aLat, aLng, bLat, bLng) {
  const R = 6371, toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat), dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Nearest kecamatan centroid; null if the point is clearly outside Jakarta.
export function locate(lat, lng) {
  if (lat < -6.38 || lat > -6.08 || lng < 106.68 || lng > 106.99) return null;
  let best = null;
  for (const k of KECAMATAN) {
    const d = distanceKm(lat, lng, k.lat, k.lng);
    if (!best || d < best.d) best = { ...k, d };
  }
  return best && best.d <= 4.5 ? best : null;
}
