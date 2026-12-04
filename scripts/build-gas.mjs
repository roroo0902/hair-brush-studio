import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

// Produce one standalone .gs file for a private, spreadsheet-bound project.
// Keep installation-specific IDs in the local output, outside the public repo.
const [sheetId, folderId, owner, destination] = process.argv.slice(2);
if (![sheetId, folderId].every(value => value && /^[\w-]+$/.test(value)) ||
    !owner || !/^[\w.+-]+@[\w.-]+$/.test(owner) || !destination) {
  throw new Error('Usage: node scripts/build-gas.mjs <sheet-id> <folder-id> <owner-email> <output.gs>');
}
const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => readFile(resolve(root, file), 'utf8');
let html = await read('index.html');
const style = await read('styles.css');
html = html.replace(/<link\b[^>]*href="styles\.css(?:\?[^"]*)?"[^>]*>/, () => '<style>\n' + style + '\n</style>');
const files = [...html.matchAll(/<script\b[^>]*\bsrc="([\w.-]+\.js)(?:\?[^"]*)?"[^>]*><\/script>/g)];
const scripts = [];
for (const match of files) {
  html = html.replace(match[0], '');
  scripts.push((await read(match[1])).replace(/<\/script/gi, '<\\/script'));
}
if (!scripts.length || !html.includes('</body>')) throw new Error('Editor assets missing');
html = html.replace('</body>', () => '<script>\n' + scripts.join('\n;\n') + '\n</script>\n</body>');
const config = { __STUDIO_SHEET_ID__: sheetId, __STUDIO_FOLDER_ID__: folderId, __STUDIO_OWNER_EMAIL__: owner };
let server = await read('gas/Code.gs');
for (const [token, value] of Object.entries(config)) {
  if (!server.includes(token)) throw new Error('Missing configuration placeholder ' + token);
  server = server.replaceAll(token, value);
}
const payload = server + '\nfunction getStudioPage_() {\n  return ' + JSON.stringify(html) + ';\n}\n';
await writeFile(resolve(destination), payload, 'utf8');
console.log('Standalone GAS source written (' + Buffer.byteLength(payload) + ' bytes)');
