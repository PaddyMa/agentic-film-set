// What a person had before the film began: files copied into the project, and places on this computer that are only read.
import { execFile } from 'node:child_process';
import type http from 'node:http';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Material } from '../core/types.ts';
import { safeJoin } from './paths.ts';
import * as store from './store.ts';

const MAX = 4 * 1024 ** 3;
const root = (id: string) => path.join(store.projectDir(id), 'material');
const exists = (p: string) => stat(p).then(() => true, () => false);

/** A name every system can store. Folders in it stay. */
export function tidyName(name: string): string {
  const parts = name.replaceAll('\\', '/').split('/').filter(Boolean).map(p => {
    if (p === '.' || p === '..') throw new Error('path not allowed');
    const s = p.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').slice(-150) || '_';
    return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s) ? `_${s}` : s;
  });
  if (!parts.length) throw new Error('the file needs a name');
  return parts.join('/');
}

/** Copies a file that was dropped on the page into the project. */
export async function save(id: string, name: string, body: http.IncomingMessage): Promise<{ file: string }> {
  await store.film(id);
  const wanted = tidyName(name), ext = path.posix.extname(wanted), base = wanted.slice(0, wanted.length - ext.length);
  let file = wanted;
  for (let n = 2; await exists(safeJoin(root(id), ...file.split('/'))); n++) file = `${base}-${n}${ext}`;
  const to = safeJoin(root(id), ...file.split('/')), tmp = `${to}.${process.pid}.upload`;
  let size = 0;
  const count = new Transform({ transform(chunk: Buffer, _e, next) { size += chunk.length; next(size > MAX ? new Error('This file is larger than 4 GB. Point to its folder instead, then it is read where it is.') : null, chunk); } });
  await mkdir(path.dirname(to), { recursive: true });
  try { await pipeline(body, count, createWriteStream(tmp)); await rename(tmp, to); } catch (e) { await rm(tmp, { force: true }); throw e; }
  return { file };
}

type Added = Pick<Material, 'name' | 'file' | 'path'> & { folder?: boolean };
/** What is written down has to be there. Whether it is a folder, the disk knows best. */
export async function check(id: string, list: Added[]): Promise<Added[]> {
  if (!Array.isArray(list)) throw new Error('add is a list');
  return Promise.all(list.map(async m => {
    const full = m.file ? safeJoin(root(id), ...String(m.file).split('/')) : String(m.path ?? '').trim().replace(/^"(.*)"$/, '$1');
    if (!m.file && !path.isAbsolute(full)) throw new Error('Give the whole path of the folder, starting with the drive or with /.');
    const s = await stat(full).catch(() => null);
    if (!s) throw new Error(`There is nothing at ${full}.`);
    return { name: m.name || path.basename(full) || full, folder: s.isDirectory(), ...(m.file ? { file: m.file } : { path: path.normalize(full) }) };
  }));
}

/** Only ever removes the copy in the project. */
export async function remove(id: string, file: string) {
  const at = safeJoin(root(id), ...file.split('/'));
  if (at !== path.resolve(root(id))) await rm(at, { recursive: true, force: true });
}

const asking = new Set<string>();
/** Opens the folder window of this computer. null = the person closed it. */
export async function chooseFolder(title: string): Promise<string | null> {
  if (asking.size) throw new Error('A window to choose a folder is open already. It may be behind this one.');
  const said = title.replace(/[^\p{L}\p{N} .,:-]/gu, '').slice(0, 120) || 'Choose a folder';
  const [cmd, args] = process.platform === 'win32'
    ? ['powershell.exe', ['-NoProfile', '-STA', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $o=New-Object System.Windows.Forms.Form -Property @{TopMost=$true;ShowInTaskbar=$false;Opacity=0;StartPosition='CenterScreen'}; $o.Show(); $o.Activate(); $d=New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description='${said}'; $d.ShowNewFolderButton=$false; if($d.ShowDialog($o) -eq 'OK'){[Console]::Write($d.SelectedPath)}; $o.Close()`]] as const
    : process.platform === 'darwin' ? ['osascript', ['-e', `try\nPOSIX path of (choose folder with prompt "${said}")\nend try`]] as const
      : ['zenity', ['--file-selection', '--directory', `--title=${said}`]] as const;
  asking.add('one');
  try {
    return await new Promise((done, fail) => execFile(cmd, [...args], { encoding: 'utf8', timeout: 10 * 60_000, windowsHide: false }, (e, out) => {
      // Closing the window ends some of these programs with an error code. Only a missing program is a problem.
      if (e && (e as NodeJS.ErrnoException).code === 'ENOENT') fail(new Error('This computer has no window to choose a folder. Type the path instead.')); else done(out.trim() || null);
    }));
  } finally { asking.clear(); }
}
