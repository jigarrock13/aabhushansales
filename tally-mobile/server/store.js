// Files on this PC. Everything is kept in the user's own app-data folder, outside the program
// folder, so business data can never end up in the program's (public) repository.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const dataDir = process.env.TALLY_MOBILE_DATA
  || (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'TallyMobile') : path.join(os.homedir(), '.tally-mobile'));

export class Store {
  constructor(dir = dataDir) { this.dir = dir; fs.mkdirSync(path.join(dir, 'companies'), { recursive: true, mode: 0o700 }); }
  read(name, fallback) {
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8')); } catch (e) {
      if (e.code === 'ENOENT') return fallback;
      // A damaged file is set aside, never overwritten: it may hold bills not yet in Tally.
      if (e instanceof SyntaxError) { fs.renameSync(path.join(this.dir, name), path.join(this.dir, `${name}.damaged-${Date.now()}`)); return fallback; }
      throw e;
    }
  }
  /** Written to a side file, flushed to disk, then swapped in: a power cut leaves the old or the new file, never half of one. */
  write(name, value) {
    const file = path.join(this.dir, name), side = `${file}.new`;
    const fd = fs.openSync(side, 'w', 0o600);
    try { fs.writeSync(fd, JSON.stringify(value)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(side, file);
  }
  list(folder) { return fs.readdirSync(path.join(this.dir, folder)).filter((f) => f.endsWith('.json')).map((f) => `${folder}/${f}`); }
}
