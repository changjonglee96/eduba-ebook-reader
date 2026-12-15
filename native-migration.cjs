// Import a snapshot before the shared host opens the destination. The AppKit
// process holds the destination's parent lock throughout this operation.
const fs = require('node:fs/promises');
const {constants} = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

async function stat(file) {
  try { return await fs.lstat(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function read(file, info) {
  if (!info?.isFile()) throw Error('The source Library contains an unreadable file.');
  return fs.readFile(file);
}

async function migrateLibrary(destination, sources) {
  if (await stat(destination)) return false;
  for (const source of sources) {
    const primary = path.join(source, 'library.json');
    const info = await stat(primary);
    if (!info) {
      if (await stat(path.join(source, 'library.backup.json')))
        throw Error('Restore the source Library from its backup before migrating.');
      continue;
    }
    const original = await read(primary, info);
    const library = JSON.parse(original);
    if (!Array.isArray(library?.books) || !Array.isArray(library.annotations) ||
        !library.preferences || typeof library.preferences !== 'object' || Array.isArray(library.preferences))
      throw Error('The source Library format is invalid.');

    const parent = path.dirname(destination);
    const stage = await fs.mkdtemp(path.join(parent, '.migration-'));
    try {
      const payloads = new Map();
      const add = (dir, name, optional = false) => {
        if (typeof name !== 'string' || !name || name === '.' || name === '..' ||
            name !== path.basename(name)) throw Error('Invalid file name in the source Library.');
        const key = path.join(dir, name);
        payloads.set(key, (payloads.get(key) ?? true) && optional);
      };
      for (const book of library.books) {
        if (book.fileName || !book.syncMissing) add('books', book.fileName, book.syncMissing === true);
        if (book.sourceFileName) add('books', book.sourceFileName, book.syncMissing === true);
        const cover = /^eduba-cover:\/\/cover\/([a-f0-9]{64}\.(?:jpg|png|gif|webp|svg|bmp))$/.exec(book.cover);
        if (cover) add('covers', cover[1], true);
      }
      const checked = [];
      for (const [relative, optional] of payloads) {
        const input = path.join(source, relative);
        const output = path.join(stage, relative);
        const directory = await stat(path.dirname(input));
        if (!directory && optional) continue;
        if (!directory?.isDirectory()) throw Error('A source Library folder is invalid.');
        const before = await stat(input);
        if (!before && optional) continue;
        if (!before?.isFile()) throw Error('A managed book file is missing or invalid.');
        await fs.mkdir(path.dirname(output), {recursive: true});
        await fs.copyFile(input, output, constants.COPYFILE_FICLONE);
        checked.push({input, before});
      }
      for (const {input, before} of checked) {
        const after = await stat(input);
        if (!after || after.ino !== before.ino || after.size !== before.size ||
            after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs)
          throw Error('The source Library changed during migration. Retry after closing it.');
      }
      if (!original.equals(await read(primary, await stat(primary))))
        throw Error('The source Library changed during migration. Retry after closing it.');

      const {preferences} = library;
      if (preferences.sync)
        preferences.sync = {...preferences.sync, enabled: false, deviceId: randomUUID(), lastSyncAt: undefined};
      if (preferences.appleBooks) preferences.appleBooks = {enabled: false};
      const snapshot = JSON.stringify(library);
      for (const name of ['library.json', 'library.backup.json'])
        await fs.writeFile(path.join(stage, name), snapshot, {mode: 0o600, flush: true});
      if (await stat(destination)) return false;
      await fs.rename(stage, destination);
      return true;
    } finally {
      await fs.rm(stage, {recursive: true, force: true});
    }
  }
  return false;
}

module.exports = {migrateLibrary};
