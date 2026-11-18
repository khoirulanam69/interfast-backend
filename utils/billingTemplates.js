const { DateTime } = require('luxon');
const WIB = 'Asia/Jakarta';

function getDaysUntilExpired(expiredDate) {
  const now = DateTime.now().setZone(WIB).startOf('day');
  const exp = DateTime.fromJSDate(new Date(expiredDate)).setZone(WIB).startOf('day');
  return Math.round(exp.diff(now, 'days').days);
}
function getExpiryMessage(daysLeft) {
  if (daysLeft > 1) return `masa aktif layanan internet Anda akan berakhir dalam *${daysLeft} hari* ke depan. Untuk menghindari gangguan layanan, segera lakukan pembayaran sebelum masa aktif berakhir.`;
  if (daysLeft === 1) return `masa aktif layanan internet Anda akan berakhir *besok*. Segera lakukan pembayaran hari ini untuk menghindari gangguan layanan.`;
  if (daysLeft === 0) return `*hari ini adalah hari terakhir* masa aktif layanan internet Anda. Segera lakukan pembayaran sekarang agar layanan tidak terputus.`;
  const overdue = Math.abs(daysLeft);
  return `masa aktif layanan internet Anda telah *berakhir ${overdue} hari yang lalu*. Segera lakukan pembayaran untuk mengaktifkan kembali layanan Anda.`;
}
function formatCurrency(amount) {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(amount);
}
function formatDateForMessage(expiredDate) {
  const d = DateTime.fromJSDate(new Date(expiredDate)).setZone(WIB);
  return d.setLocale('id').toFormat('dd MMMM yyyy');
}
function buildExpiredNotificationMessage(user) {
  const daysLeft = getDaysUntilExpired(user.expired_date);
  const expiryLine = getExpiryMessage(daysLeft);
  return `Yth. Bapak/Ibu ${user.name},\n\nKami informasikan bahwa ${expiryLine}\n\nTagihan layanan WiFi Anda untuk bulan berikutnya telah diterbitkan dengan rincian sebagai berikut:\n\n\uD83D\uDCF6 Paket Layanan : ${user.package}\n\uD83D\uDCB0 Jumlah Tagihan : ${formatCurrency(Number(user.price))}\n\uD83D\uDCC5 Jatuh Tempo : ${formatDateForMessage(user.expired_date)}\n\nRekening Tujuan:\n\uD83C\uDFE6 Bank BNI\n\uD83D\uDCB3 No. Rekening: 1274687322\n\uD83D\uDC64 a.n. Muhammad Khoirul Anam\n\nAtau pembayaran dapat dilakukan langsung ke alamat berikut:\n\uD83D\uDCDE WhatsApp: 0896-0262-9248\n\uD83D\uDCCC Alamat: Jl. Blambangan No.35 RT 01 / RW 05, Dampit, Kab. Malang\n\uD83D\uDD17 Lokasi Google Maps: https://maps.app.goo.gl/UYwZdBPS8LKy9Gii6\n\n\uD83D\uDCE2 Setelah melakukan pembayaran, mohon segera konfirmasi ke nomor diatas untuk mempercepat proses verifikasi.\n\nTerima kasih atas kepercayaan Anda menggunakan layanan kami.\n\nHormat kami,\nTim Interfast Media`;
}
function buildWaLink(phone, message) {
  const digits = String(phone||'').replace(/\D/g,'');
  const normalized = digits.startsWith('0') ? '62'+digits.slice(1) : digits;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}
module.exports = { buildExpiredNotificationMessage, buildWaLink, getDaysUntilExpired };
