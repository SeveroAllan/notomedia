/**
 * Recupera diretórios de perfil Chromium/Edge travados após reinício abrupto
 * do servidor no Windows/Linux: remove lockfiles órfãos e encerra apenas o
 * processo de navegador vinculado ao `--user-data-dir` específico da instância.
 */

import { execFile } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ARQUIVOS_LOCK_CHROMIUM = ['SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lockfile'] as const;

export function removerArquivosLockPerfilWweb(perfilDir: string): void {
  for (const nome of ARQUIVOS_LOCK_CHROMIUM) {
    try {
      rmSync(join(perfilDir, nome), { force: true });
    } catch { /* Lock ausente ou protegido até encerrar o processo órfão. */ }
  }
}

export async function encerrarNavegadorOrfaoDoPerfilWweb(perfilDir: string): Promise<number> {
  if (process.platform !== 'win32' || !perfilDir.trim()) return 0;
  const escaped = perfilDir.replace(/'/g, "''");
  const script = [
    `$alvo = '${escaped}'`,
    '$procs = Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq "msedge.exe" -or $_.Name -eq "chrome.exe") -and $_.CommandLine -and $_.CommandLine.Contains($alvo) }',
    '$count = 0',
    'foreach ($p in $procs) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop; $count++ } catch {} }',
    'Write-Output $count'
  ].join('; ');

  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      timeout: 6_000,
      windowsHide: true
    });
    const qtd = Number(stdout.trim());
    return Number.isFinite(qtd) ? qtd : 0;
  } catch {
    return 0;
  }
}

export async function liberarLockPerfilWweb(perfilDir: string): Promise<void> {
  removerArquivosLockPerfilWweb(perfilDir);
  const encerrados = await encerrarNavegadorOrfaoDoPerfilWweb(perfilDir);
  if (encerrados > 0) {
    await new Promise(r => setTimeout(r, 400));
    removerArquivosLockPerfilWweb(perfilDir);
  }
}
