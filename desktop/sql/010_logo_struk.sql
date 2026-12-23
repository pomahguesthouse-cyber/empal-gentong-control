-- Logo hitam putih di bagian atas struk (opsional), diunggah di Data Cabang.
-- Gambar sudah diubah menjadi PNG hitam putih oleh browser sebelum disimpan.
-- Bentuknya dibatasi karena nilai ini dipasang langsung sebagai <img src> di kasir.
ALTER TABLE public.branches ADD COLUMN IF NOT EXISTS receipt_logo text;

ALTER TABLE public.branches DROP CONSTRAINT IF EXISTS branches_receipt_logo_check;
ALTER TABLE public.branches ADD CONSTRAINT branches_receipt_logo_check CHECK (
  receipt_logo IS NULL
  OR (length(receipt_logo) <= 200000 AND receipt_logo ~ '^data:image/png;base64,[A-Za-z0-9+/]+=*$')
);
