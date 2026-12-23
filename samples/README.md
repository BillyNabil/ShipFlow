# Data simulasi

- **orders.csv** berisi 100 baris. Pada database demo baru, 90 baris membuat pesanan, 5 duplikat dan 5 tidak valid. Impor kedua menghasilkan 95 duplikat dan 5 tidak valid.
- **orders-1000.csv** berisi 1.000 pesanan unik dengan toko LOAD01, referensi berbeda, SKU BOX-01, jumlah 1 dan alamat fiktif. Impor pertama membutuhkan setidaknya 1.000 unit BOX-01. Ketika diulang, total stok tidak berubah.

Kode toko, kode pesanan dan SKU dinormalisasi ke huruf kapital. Gunakan file CSV UTF-8 dengan koma sebagai pemisah. Baris data dihitung dari 1 setelah header. Batas unggahan 2 MB termasuk pembungkus formulir dan maksimum 5.000 baris.

Jika kolom opsional dihilangkan, sistem memakai satu BOX-01, nama dari kode pesanan, alamat kosong, dan layanan Reguler. Gunakan contoh kedua untuk menguji label dengan nama serta alamat. Status dalam data ini merupakan simulasi lokal.
