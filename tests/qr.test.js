// El código QR se lee con un lector escrito aparte, con las tablas de la norma (ISO/IEC 18004):
// si el generador se equivoca en el orden de los bits, la máscara o la corrección de errores, no se lee.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const qr = require("../lib/qr");

// Bloques por versión con corrección M: [cantidad de bloques, bytes de datos por bloque] y bytes de corrección por bloque.
const BLOQUES_M = { 1: [[1, 16]], 2: [[1, 28]], 3: [[1, 44]], 4: [[2, 32]], 5: [[2, 43]], 6: [[4, 27]], 7: [[4, 31]], 8: [[2, 38], [2, 39]], 9: [[3, 36], [2, 37]], 10: [[4, 43], [1, 44]] };
const ECC_M = { 1: 10, 2: 16, 3: 26, 4: 18, 5: 24, 6: 16, 7: 18, 8: 22, 9: 22, 10: 26 };
const ALINEACION = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };

// GF(256) con tablas de logaritmos (otra forma de hacer la cuenta que la del generador).
const EXP = [], LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
const mul = (a, b) => a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0;

// Las 32 palabras de formato válidas: BCH(15,5) con el generador 10100110111 y la máscara 101010000010010.
function palabraFormato(d) {
  let r = d << 10;
  for (let i = 14; i >= 10; i--) if (r & (1 << i)) r ^= 0b10100110111 << (i - 10);
  return ((d << 10) | r) ^ 0b101010000010010;
}

function leer(m) {
  const n = m.length, ver = (n - 17) / 4;
  assert.ok(Number.isInteger(ver) && ver >= 1 && ver <= 10, "tamaño de QR inválido");
  const at = (x, y) => m[y][x];
  // Información de formato: las dos copias tienen que coincidir y ser una palabra válida.
  const fila = [0, 1, 2, 3, 4, 5, 7, 8].map(x => at(x, 8)), col = [8, 7, 5, 4, 3, 2, 1, 0].map(y => at(8, y));
  const copia1 = [...fila, ...col.slice(1)].reduce((a, b) => (a << 1) | b, 0);
  const copia2 = [...Array.from({ length: 7 }, (_, i) => at(8, n - 1 - i)), ...Array.from({ length: 8 }, (_, i) => at(n - 8 + i, 8))].reduce((a, b) => (a << 1) | b, 0);
  assert.equal(copia1, copia2, "las dos copias del formato no coinciden");
  const d = [...Array(32).keys()].find(k => palabraFormato(k) === copia1);
  assert.ok(d !== undefined, "formato inválido");
  assert.equal(d >> 3, 0, "el nivel de corrección tiene que ser M");
  const mascara = d & 7;
  assert.equal(at(8, n - 8), 1, "falta el módulo oscuro fijo");

  // Módulos que no son datos.
  const reservado = Array.from({ length: n }, () => new Array(n).fill(false));
  const marcar = (x0, y0, w, h) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (x >= 0 && y >= 0 && x < n && y < n) reservado[y][x] = true; };
  marcar(0, 0, 9, 9); marcar(n - 8, 0, 8, 9); marcar(0, n - 8, 9, 8);
  marcar(6, 0, 1, n); marcar(0, 6, n, 1);
  const al = ALINEACION[ver];
  // Todas las combinaciones, menos las tres que caen sobre los patrones de búsqueda (en las esquinas).
  const ult = al[al.length - 1];
  for (const ax of al) for (const ay of al) if (!((ax === 6 && ay === 6) || (ax === 6 && ay === ult) || (ax === ult && ay === 6))) marcar(ax - 2, ay - 2, 5, 5);
  if (ver >= 7) { marcar(n - 11, 0, 3, 6); marcar(0, n - 11, 6, 3); }
  // Los patrones de búsqueda tienen que estar bien dibujados.
  for (const [x0, y0] of [[0, 0], [n - 7, 0], [0, n - 7]]) for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
    const borde = x === 0 || y === 0 || x === 6 || y === 6, centro = x >= 2 && x <= 4 && y >= 2 && y <= 4;
    assert.equal(at(x0 + x, y0 + y), borde || centro ? 1 : 0, "patrón de búsqueda mal dibujado");
  }

  // Datos: de a dos columnas desde la derecha, subiendo y bajando, sin la columna 6; se les quita la máscara.
  const MASC = [(i, j) => (i + j) % 2 === 0, i => i % 2 === 0, (i, j) => j % 3 === 0, (i, j) => (i + j) % 3 === 0,
    (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0, (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
    (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0, (i, j) => (((i * j) % 3) + ((i + j) % 2)) % 2 === 0][mascara]; // i = fila, j = columna
  const bits = [];
  let subiendo = true;
  for (let x = n - 1; x > 0; x -= 2) {
    if (x === 6) x--;
    for (let k = 0; k < n; k++) {
      const y = subiendo ? n - 1 - k : k;
      for (const xx of [x, x - 1]) if (!reservado[y][xx]) bits.push(at(xx, y) ^ (MASC(y, xx) ? 1 : 0));
    }
    subiendo = !subiendo;
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

  // Separar los bloques intercalados y verificar la corrección de errores de cada uno (síndromes en cero).
  const largos = BLOQUES_M[ver].flatMap(([c, l]) => Array(c).fill(l)), ecc = ECC_M[ver];
  const bloques = largos.map(() => []);
  let p = 0;
  for (let i = 0; i < Math.max(...largos); i++) largos.forEach((l, b) => { if (i < l) bloques[b].push(bytes[p++]); });
  for (let i = 0; i < ecc; i++) bloques.forEach(b => b.push(bytes[p++]));
  for (const b of bloques) for (let s = 0; s < ecc; s++) {
    let v = 0;
    for (const c of b) v = mul(v, EXP[s]) ^ c;
    assert.equal(v, 0, "la corrección de errores no cuadra");
  }

  // Modo byte (0100) y la cantidad de bytes.
  const datos = bloques.flatMap((b, i) => b.slice(0, largos[i]));
  const db = datos.flatMap(x => [...Array(8)].map((_, i) => (x >> (7 - i)) & 1));
  const num = (desde, cuantos) => db.slice(desde, desde + cuantos).reduce((a, b) => (a << 1) | b, 0);
  assert.equal(num(0, 4), 4, "tiene que estar en modo byte");
  const lc = ver < 10 ? 8 : 16, largo = num(4, lc);
  return { ver, texto: Buffer.from([...Array(largo)].map((_, i) => num(4 + lc + i * 8, 8))).toString("utf8") };
}

test("QR: se lee igual que el texto, en todas las versiones que puede generar", () => {
  const vistas = new Set();
  for (const largo of [1, 14, 20, 26, 40, 60, 62, 84, 100, 106, 122, 140, 152, 170, 180, 200, 213]) {
    const texto = "http://192.168.0.15:8788/m/" + "abcdef0123456789".repeat(14).slice(0, Math.max(0, largo - 27));
    const t = texto.slice(0, largo);
    const r = leer(qr.codificar(t).map(f => f.map(v => (v ? 1 : 0))));
    assert.equal(r.texto, t);
    vistas.add(r.ver);
  }
  assert.deepEqual([...vistas].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(qr.codificar("ñandú").length, 21, "texto con tildes en UTF-8");
  assert.equal(leer(qr.codificar("ñandú").map(f => f.map(Number))).texto, "ñandú");
  assert.throws(() => qr.codificar("x".repeat(214)), /demasiado largo/);
  assert.match(qr.svg("hola"), /^<svg [^>]*viewBox="0 0 29 29"/);
});
