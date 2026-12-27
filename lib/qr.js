// Código QR, sin dependencias: lo usa la carpeta del auto para abrir en el celular el link de subida de papeles.
// Sigue la norma ISO/IEC 18004 (modo byte, corrección de errores M, versiones 1 a 10, hasta 213 caracteres),
// con el mismo esquema que la biblioteca de dominio público de Project Nayuki.
"use strict";

// Por versión (el índice 0 no se usa), nivel de corrección M.
const ECC_POR_BLOQUE = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOQUES = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const FORMATO_M = 0; // bits del nivel M en la información de formato

function modulosDeDatos(ver) {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) { const n = Math.floor(ver / 7) + 2; r -= (25 * n - 10) * n - 55; if (ver >= 7) r -= 36; }
  return r;
}
const bytesDeDatos = ver => Math.floor(modulosDeDatos(ver) / 8) - ECC_POR_BLOQUE[ver] * BLOQUES[ver];

// Aritmética en GF(256) con el polinomio 0x11D, para Reed-Solomon.
function mul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; }
  return z;
}
function divisor(grado) {
  const r = new Array(grado).fill(0); r[grado - 1] = 1;
  let raiz = 1;
  for (let i = 0; i < grado; i++) {
    for (let j = 0; j < r.length; j++) { r[j] = mul(r[j], raiz); if (j + 1 < r.length) r[j] ^= r[j + 1]; }
    raiz = mul(raiz, 0x02);
  }
  return r;
}
function resto(datos, div) {
  const r = div.map(() => 0);
  for (const b of datos) {
    const f = b ^ r.shift(); r.push(0);
    div.forEach((c, i) => { r[i] ^= mul(c, f); });
  }
  return r;
}

function posicionesAlineacion(ver, tam) {
  if (ver === 1) return [];
  const n = Math.floor(ver / 7) + 2, paso = Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2, r = [6];
  for (let p = tam - 7; r.length < n; p -= paso) r.splice(1, 0, p);
  return r;
}

const MASCARAS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
  (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
];

// Bits de formato (nivel + máscara), con su BCH y la máscara fija 0x5412.
function bitsFormato(mascara) {
  const d = (FORMATO_M << 3) | mascara;
  let r = d;
  for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
  return ((d << 10) | r) ^ 0x5412;
}

// Devuelve la matriz (true = módulo oscuro) para el texto.
function codificar(texto) {
  const datos = [...Buffer.from(String(texto), "utf8")];
  let ver = 1;
  for (; ver <= 10; ver++) if (datos.length + (ver < 10 ? 2 : 3) <= bytesDeDatos(ver)) break;
  if (ver > 10) throw new Error("El texto es demasiado largo para el código QR.");
  const tam = ver * 4 + 17, capacidad = bytesDeDatos(ver) * 8;

  // Bits: modo byte (0100), cantidad de bytes, los datos, terminador y relleno.
  const bits = [];
  const poner = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
  poner(4, 4); poner(datos.length, ver < 10 ? 8 : 16);
  for (const b of datos) poner(b, 8);
  poner(0, Math.min(4, capacidad - bits.length));
  poner(0, (8 - bits.length % 8) % 8);
  for (let p = 0xec; bits.length < capacidad; p ^= 0xec ^ 0x11) poner(p, 8);
  const cw = [];
  for (let i = 0; i < bits.length; i += 8) cw.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

  // Bloques con su corrección de errores, intercalados.
  const nb = BLOQUES[ver], ecc = ECC_POR_BLOQUE[ver], crudos = Math.floor(modulosDeDatos(ver) / 8);
  const cortos = nb - crudos % nb, largoCorto = Math.floor(crudos / nb), div = divisor(ecc), bloques = [];
  for (let i = 0, k = 0; i < nb; i++) {
    const dat = cw.slice(k, k + largoCorto - ecc + (i < cortos ? 0 : 1)); k += dat.length;
    const e = resto(dat, div);
    if (i < cortos) dat.push(0);
    bloques.push(dat.concat(e));
  }
  const final = [];
  for (let i = 0; i < bloques[0].length; i++) bloques.forEach((b, j) => { if (i !== largoCorto - ecc || j >= cortos) final.push(b[i]); });

  // Patrones fijos.
  const m = Array.from({ length: tam }, () => new Array(tam).fill(false));
  const fijo = Array.from({ length: tam }, () => new Array(tam).fill(false));
  const set = (x, y, v) => { m[y][x] = v; fijo[y][x] = true; };
  for (let i = 0; i < tam; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [tam - 4, 3], [3, tam - 4]])
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < tam && y >= 0 && y < tam) set(x, y, d !== 2 && d !== 4);
    }
  const al = posicionesAlineacion(ver, tam), u = al.length - 1;
  al.forEach((ax, i) => al.forEach((ay, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === u) || (i === u && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  const ponerFormato = mascara => {
    const f = bitsFormato(mascara), bit = i => ((f >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(tam - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, tam - 15 + i, bit(i));
    set(8, tam - 8, true);
  };
  ponerFormato(0); // reserva los lugares; el valor real va después de elegir la máscara
  if (ver >= 7) {
    let r = ver;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const v = (ver << 12) | r;
    for (let i = 0; i < 18; i++) { const b = ((v >>> i) & 1) === 1, a = tam - 11 + i % 3, c = Math.floor(i / 3); set(a, c, b); set(c, a, b); }
  }

  // Datos en zigzag, de a dos columnas, de abajo hacia arriba y de derecha a izquierda.
  let i = 0;
  for (let der = tam - 1; der >= 1; der -= 2) {
    if (der === 6) der = 5;
    for (let v = 0; v < tam; v++) for (let j = 0; j < 2; j++) {
      const x = der - j, y = ((der + 1) & 2) === 0 ? tam - 1 - v : v;
      if (!fijo[y][x] && i < final.length * 8) { m[y][x] = ((final[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
    }
  }

  // Se prueba cada máscara y se queda la que deja el código más fácil de leer.
  let mejor = null;
  for (let k = 0; k < 8; k++) {
    const c = m.map((fila, y) => fila.map((v, x) => fijo[y][x] ? v : v !== MASCARAS[k](x, y)));
    aplicarFormato(c, tam, k);
    const p = penalidad(c);
    if (!mejor || p < mejor.p) mejor = { c, p };
  }
  return mejor.c;
}

function aplicarFormato(c, tam, mascara) {
  const f = bitsFormato(mascara), bit = i => ((f >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) c[i][8] = bit(i);
  c[7][8] = bit(6); c[8][8] = bit(7); c[8][7] = bit(8);
  for (let i = 9; i < 15; i++) c[8][14 - i] = bit(i);
  for (let i = 0; i < 8; i++) c[8][tam - 1 - i] = bit(i);
  for (let i = 8; i < 15; i++) c[tam - 15 + i][8] = bit(i);
  c[tam - 8][8] = true;
}

// Penalidad simplificada de la norma: rachas largas, bloques de 2×2 y balance de oscuros.
function penalidad(c) {
  const n = c.length;
  let p = 0, oscuros = 0;
  for (let y = 0; y < n; y++) {
    for (const leer of [x => c[y][x], x => c[x][y]]) {
      let racha = 1;
      for (let x = 1; x < n; x++) {
        if (leer(x) === leer(x - 1)) { racha++; if (racha === 5) p += 3; else if (racha > 5) p++; }
        else racha = 1;
      }
    }
  }
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) {
    const v = c[y][x];
    if (v === c[y][x + 1] && v === c[y + 1][x] && v === c[y + 1][x + 1]) p += 3;
  }
  for (const fila of c) for (const v of fila) if (v) oscuros++;
  p += Math.floor(Math.abs(oscuros * 20 - n * n * 10) / (n * n)) * 10;
  return p;
}

// SVG listo para mostrar, con el margen blanco que piden los lectores (4 módulos).
function svg(texto) {
  const c = codificar(texto), n = c.length, t = n + 8;
  let d = "";
  c.forEach((fila, y) => fila.forEach((v, x) => { if (v) d += `M${x + 4},${y + 4}h1v1h-1z`; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${t} ${t}" shape-rendering="crispEdges" role="img" aria-label="Código QR"><rect width="${t}" height="${t}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

module.exports = { codificar, svg, bitsFormato };
