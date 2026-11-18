function formatGB(n) {
  return `${Number(n).toFixed(1)} GB`;
}

function buildUpsellMessage({ name, username_dial, package: pkg, monthlyGB, totalGB, periodStart, periodEnd, phone }) {
  const promoPro = 'Pro 15M/15M Rp140.000';
  const promoGamers = 'Gamers 20M/20M Rp180.000';
  const from = periodStart ? periodStart.slice(5) : '-';
  const to = periodEnd ? periodEnd.slice(5) : '-';
  // Pesan singkat, tidak terlalu panjang untuk WA
  return `Yth. Bapak/Ibu ${name} (${username_dial}),\n\nTerima kasih telah menggunakan Interfast Media 🙏\n\nKami cek pemakaian internet Anda periode ${from} → ${to} (siklus 30 hari, reset saat masa aktif habis):\n📊 Pemakaian siklus: *${monthlyGB} GB*\n📦 Total lifetime: ${totalGB} GB\n📶 Paket sekarang: *${pkg}*\n\nPemakaian Anda sudah *di atas 100GB/siklus*, speed 8M sering penuh saat jam sibuk. Agar lebih lancar, kami rekomendasikan naik paket:\n• ${promoPro} (+Rp40rb dari Starter 100rb)\n• ${promoGamers} (+Rp80rb)\n\nMau coba naik ke *Pro 15M* dulu? Balas *YA PRO* ke nomor ini, kami aktifkan langsung tanpa ganti alat. Test speed dijamin naik.\n\nButuh info? Hubungi: 0896-0262-9248\nTim Interfast Media — Jl. Blambangan No.35, Dampit`;
}

module.exports = { buildUpsellMessage, formatGB };
