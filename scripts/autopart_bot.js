const { Telegraf } = require('telegraf');
const { sendToSheets } = require('./sheets_updater');

const BOT_TOKEN = '8715486936:AAEySfsebwASpi_uPIroy9oiKUaN1td_xUE';
const bot = new Telegraf(BOT_TOKEN);

// Format: /catat Nama NoWA Motor Jasa Sparepart Total Mekanik
bot.command('catat', async (ctx) => {
    const input = ctx.message.text.replace('/catat ', '').split(' ');
    
    if (input.length < 7) {
        return ctx.reply('Format salah. Gunakan: /catat [Nama] [NoWA] [Motor] [Jasa] [Sparepart] [Total] [Mekanik]');
    }

    const data = {
        nama: input[0],
        no_wa: input[1],
        motor: input[2],
        jasa: input[3],
        sparepart: input[4],
        biaya: input[5],
        mekanik: input[6]
    };

    const waMessage = `Halo ${data.nama}, terima kasih telah servis di Autopart69. Motor ${data.motor} anda telah selesai diservis oleh ${data.mekanik}. Total biaya: Rp${data.biaya}. Terima kasih!`;
    const waLink = `https://wa.me/${data.no_wa}?text=${encodeURIComponent(waMessage)}`;

    try {
        await sendToSheets(data);
        ctx.reply(`✅ Transaksi berhasil dicatat untuk ${data.nama}!`);
        ctx.reply(`🔗 [Klik di sini untuk kirim Nota WA ke Pelanggan](${waLink})`, { parse_mode: 'Markdown' });
    } catch (err) {
        ctx.reply('❌ Gagal mencatat transaksi.');
        console.error(err);
    }
});

bot.launch();
console.log('Autopart69 Bot is running...');
