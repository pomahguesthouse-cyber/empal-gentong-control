import * as React from "react";

import { Input } from "@/components/ui/input";

/** Format angka bulat dengan titik pemisah ribuan: 200100 -> "200.100". */
export function formatRibuan(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "";
  const s = Math.abs(Math.round(n)).toLocaleString("id-ID");
  return n < 0 ? `-${s}` : s;
}

/** Baca teks berformat ribuan kembali menjadi angka; kosong -> null. */
export function bacaRibuan(teks: string): number | null {
  const negatif = teks.trim().startsWith("-");
  const digit = teks.replace(/\D/g, "");
  if (!digit) return null;
  const n = Number(digit);
  return negatif ? -n : n;
}

function rapikan(teks: string, bolehNegatif: boolean): string {
  const negatif = bolehNegatif && teks.trim().startsWith("-");
  const digit = teks.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  const isi = digit ? Number(digit).toLocaleString("id-ID") : "";
  return negatif ? `-${isi}` : isi;
}

type Props = Omit<React.ComponentProps<"input">, "value" | "defaultValue" | "onChange" | "type"> & {
  /** Mode terkendali: nilai angka (null = kosong). */
  value?: number | null;
  /** Mode bebas: nilai awal. */
  defaultValue?: number | null;
  onValueChange?: (n: number | null) => void;
  bolehNegatif?: boolean;
};

/**
 * Input nominal rupiah dengan titik pemisah ribuan saat mengetik.
 * Pada onBlur, `e.target.value` tetap berformat; pakai `bacaRibuan()` untuk angkanya.
 */
export const InputRupiah = React.forwardRef<HTMLInputElement, Props>(
  ({ value, defaultValue, onValueChange, bolehNegatif = false, ...props }, ref) => {
    const terkendali = value !== undefined;
    const [teks, setTeks] = React.useState(() => formatRibuan(terkendali ? value : defaultValue));

    // Sinkronkan bila nilai dari luar berubah (mis. form dibuka untuk data lain).
    React.useEffect(() => {
      if (!terkendali) return;
      setTeks((lama) => (bacaRibuan(lama) === (value ?? null) ? lama : formatRibuan(value)));
    }, [terkendali, value]);

    return (
      <Input
        ref={ref}
        type="text"
        inputMode={bolehNegatif ? "text" : "numeric"}
        autoComplete="off"
        {...props}
        value={teks}
        onChange={(e) => {
          const el = e.target;
          const pos = el.selectionStart ?? el.value.length;
          const digitSebelum = el.value.slice(0, pos).replace(/\D/g, "").length;
          const baru = rapikan(el.value, bolehNegatif);
          setTeks(baru);
          onValueChange?.(baru === "-" ? null : bacaRibuan(baru));
          // Kembalikan kursor ke posisi digit yang sama setelah titik ditambah/dihapus.
          requestAnimationFrame(() => {
            let i = 0;
            let d = 0;
            while (i < baru.length && d < digitSebelum) {
              if (/\d/.test(baru.charAt(i))) d++;
              i++;
            }
            if (document.activeElement === el) el.setSelectionRange(i, i);
          });
        }}
      />
    );
  },
);
InputRupiah.displayName = "InputRupiah";
