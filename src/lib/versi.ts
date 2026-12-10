// Versi aplikasi untuk ditampilkan di bawah logo. Diisi saat build versi
// Windows (server cabang); build web biasa tidak punya nomor versi.
export const VERSI_APP: string = import.meta.env.VITE_APP_VERSION ?? "";
