-- Kategori biaya operasional bawaan (sama dengan di Lovable Cloud).
INSERT INTO public.expense_categories (name)
SELECT v FROM unnest(ARRAY['Bahan Baku','Gaji','Sewa','Listrik','Gas','Lain-lain']) AS v
WHERE NOT EXISTS (SELECT 1 FROM public.expense_categories);
