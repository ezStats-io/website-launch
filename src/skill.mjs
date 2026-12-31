import { lstat, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const bundled = new URL('../skills/website-launch/', import.meta.url);
const files = ['SKILL.md', 'references/astro.md', 'references/migration.md', 'references/measurement.md', 'references/manual.md'];
const locations = { codex: '.agents/skills', claude: '.claude/skills' };

async function optionalStat(file) {
  try { return await lstat(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

export async function skill(action, { client, apply }) {
  if (!Object.hasOwn(locations, client) || !['install', 'remove'].includes(action)) {
    throw new TypeError('Use skill install or skill remove with --client codex or claude.');
  }
  const folder = path.join(locations[client], 'website-launch');
  const changes = [];
  for (const file of files) {
    const destination = path.join(folder, file);
    let ancestor = path.dirname(destination);
    while (ancestor !== '.') {
      const stat = await optionalStat(ancestor);
      if (stat && !stat.isDirectory()) throw new TypeError('Skill path contains a symlink or non-directory.');
      ancestor = path.dirname(ancestor);
    }
    const content = await readFile(new URL(file, bundled), 'utf8');
    const stat = await optionalStat(destination);
    if (stat) {
      if (!stat.isFile() || stat.size !== Buffer.byteLength(content) ||
        (await readFile(destination, 'utf8')) !== content) {
        throw new TypeError('Existing skill files differ from the bundled version. Review them manually.');
      }
      if (action === 'remove') changes.push({ destination, content });
    } else if (action === 'install') changes.push({ destination, content });
  }
  if (apply) {
    for (const { destination, content } of changes) {
      if (action === 'install') {
        await mkdir(path.dirname(destination), { recursive: true });
        await writeFile(destination, content, { flag: 'wx' });
      } else await unlink(destination);
    }
  }
  return { action, applied: Boolean(apply), files: changes.map(item => item.destination) };
}
