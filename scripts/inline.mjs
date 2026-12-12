// Insère le JS et le CSS générés par Vite directement dans le HTML (fichier unique).
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'dist-single');
let html = readFileSync(join(dir, 'index.html'), 'utf8');

const read = (ref) => readFileSync(join(dir, ref.replace(/^\.?\//, '')), 'utf8');
// Les fonctions de remplacement évitent que "$&" ou "$1" dans le code soient interprétés.
html = html.replace(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (_, ref) => `<style>${read(ref)}</style>`);
// Le script classique doit s'exécuter une fois la page construite : on le place en fin de <body>.
let scripts = '';
html = html.replace(/<script[^>]*src="([^"]+)"[^>]*><\/script>/g, (_, ref) => {
  const code = read(ref).replace(/<\/script/gi, '<\\/script');
  scripts += `<script>${code}</script>\n`;
  return '';
});
html = html.replace('</body>', () => scripts + '</body>');
// Retire les balises de préchargement restantes.
html = html.replace(/<link[^>]*rel="modulepreload"[^>]*>/g, '');

const out = join(root, 'analyse-echecs.html');
writeFileSync(out, html);
console.log('Fichier unique :', out, (html.length / 1e6).toFixed(2), 'Mo');
