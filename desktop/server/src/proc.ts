import { spawn, spawnSync, type SpawnSyncOptions } from "node:child_process";

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Menjalankan program dan menunggu selesai. Melempar error bila gagal (kecuali allowFail). */
export function run(
  cmd: string,
  args: string[],
  opts: SpawnSyncOptions & { allowFail?: boolean; quiet?: boolean } = {},
): RunResult {
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, ...opts });
  if (r.error) throw new Error(`Gagal menjalankan ${cmd}: ${r.error.message}`);
  const res = {
    code: r.status ?? 1,
    stdout: String(r.stdout ?? ""),
    stderr: String(r.stderr ?? ""),
  };
  if (res.code !== 0 && !opts.allowFail) {
    throw new Error(
      `${cmd} ${args.join(" ")} gagal (kode ${res.code}):\n${res.stderr || res.stdout}`,
    );
  }
  return res;
}

export { spawn };
