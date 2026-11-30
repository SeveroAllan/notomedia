/**
 * Localiza o binário Chrome/Edge/Chromium disponível no host (Windows ou Linux)
 * para abrir o navegador virtual do WhatsApp Web sem fixar caminho único.
 */

import { existsSync } from 'node:fs';

export function detectarExecutavelNavegador(preferido?: string): string {
  const candidatos = [
    preferido?.trim(),
    process.env['CHROMIUM_EXECUTABLE_PATH']?.trim(),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome'
  ].filter((c): c is string => Boolean(c));

  return candidatos.find(caminho => existsSync(caminho)) ?? '';
}
