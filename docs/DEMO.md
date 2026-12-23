# Demo ShipFlow

[Halaman utama](../README.md) · [Cara menjalankan](ENGINEERING.md#local-development) · [Spesifikasi API](../openapi.json)

Gunakan data fiktif untuk mencoba alur satu gudang di Depok. Penjual mengirim pesanan, staf gudang menyiapkan barang, kurir memperbarui status, lalu pelanggan melacak paket.

[![Ringkasan pesanan dan pengiriman](dashboard.png)](dashboard.png)

## 1. Coba unggah file yang sama dua kali

Buka **Gudang** dan catat stok `BOX-01`. Pilih **Impor CSV**, unggah [orders.csv](../samples/orders.csv), lalu klik **Mulai impor**. Buka filter hasil dan pilih **Tidak valid** untuk memeriksa lima baris yang perlu diperbaiki.

[![Hasil impor dengan lima kesalahan pada kolom kota dan berat paket](import.png)](import.png)

| Percobaan pada database baru | Berhasil | Duplikat | Tidak valid | Perubahan stok saat itu |
|---|---:|---:|---:|---:|
| Unggahan pertama | 90 | 5 | 5 | −90 |
| File yang sama diunggah ulang | 0 | 95 | 5 | 0 |

Pada percobaan kedua, 90 pesanan yang sudah berhasil dikenali dari pasangan kode toko dan kode pesanan. Lima baris yang gagal validasi tetap perlu diperbaiki.

Untuk uji yang lebih besar, gunakan [orders-1000.csv](../samples/orders-1000.csv) saat stok `BOX-01` minimal 1.000 unit. File itu menggunakan kode toko lain. [Lihat spesifikasi CSV](../samples/README.md).

## 2. Ikuti satu paket sampai kembali ke gudang

1. Pilih **Buat pesanan**. Isi penerima fiktif, kota tujuan, dan alamat. Pilih satu SKU, catat jumlahnya lalu simpan nomor resi.
2. Buka **Lihat label** untuk mencetak label 100 × 150 mm atau menyimpannya sebagai PDF.
3. Pilih **Selesai dikemas**, lalu **Serahkan ke kurir**. Konfirmasi setiap perubahan.
4. Pilih **Gagal antar** dan isi alasan, misalnya *Penerima tidak berada di lokasi*. Stok masih dialokasikan karena paket belum kembali.
5. Pilih **Kirim ulang** bila paket akan diantar lagi. Untuk alur retur, pilih **Terima retur** saat barang kembali, kemudian cek mutasi stok berdasarkan nomor resinya.

[![Tindakan yang tersedia saat pengiriman gagal](delivery.png)](delivery.png)

[![Daftar persediaan, rak, ambang minimum dan mutasi stok](warehouse.png)](warehouse.png)

## 3. Bandingkan bukti pengiriman dan tampilan pelanggan

Buka **Lacak resi**, lalu salin URL ke jendela privat. Pelanggan dapat melihat kota tujuan, layanan, dan urutan status. Nama, alamat lengkap, dan alasan internal tetap berada di tampilan petugas.

<p align="center">
  <a href="label.png"><img src="label.png" width="49%" alt="Label pengiriman dengan QR untuk petugas"></a>
  <a href="tracking.png"><img src="tracking.png" width="30%" alt="Riwayat resi di layar ponsel pelanggan"></a>
</p>

Contoh di atas memakai dua resi berbeda. QR pada label lokal mengarah ke komputer yang mencetak label. Untuk mencoba pelacakan dari komputer yang sama, buka URL resi di jendela privat. [Lihat tampilan ringkasan di ponsel](mobile.png).

## 4. Periksa layanan yang bekerja

Buka **Status sistem** dalam mode lengkap. Saat impor berjalan, amati jumlah baris yang masih menunggu. Buka satu resi dua kali dalam 60 detik dan periksa penghitung Redis. Ubah status paket lalu buka lagi. Riwayat baru memakai nomor versi yang berbeda.

[![Koneksi MySQL, RabbitMQ dan Redis aktif setelah dua impor](services.png)](services.png)

Angka di halaman ini berasal dari proses aplikasi yang sedang berjalan. Pengujian putus koneksi worker berjalan terpisah di database uji. [Cara mengulang pengujian](ENGINEERING.md#verification).
