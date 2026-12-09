// Montos en letras, fechas, garantía y armado de plantillas. Correr con: node --test
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { montoEnLetras, miles, formatoDni } = require("../lib/letras");
const { completar, unirHojas } = require("../lib/documentos");
const { ahoraArgentina, sumarDias, fechaCorta } = require("../lib/fechas");
const entrega = require("../lib/tipos/entrega");

const RAIZ = path.join(__dirname, "..");
const plantilla = nombre => fs.readFileSync(path.join(RAIZ, "plantillas", nombre), "utf8");
const EJEMPLO = { ...JSON.parse(fs.readFileSync(path.join(RAIZ, "docs", "documentos", "datos-ejemplo.json"), "utf8")), logo_grupo_src: "data:,", logo_marca_src: "data:," };

const CASOS = [
  [1, "un peso", "un dólar estadounidense"],
  [15, "quince pesos", "quince dólares estadounidenses"],
  [100, "cien pesos", "cien dólares estadounidenses"],
  [200, "doscientos pesos", "doscientos dólares estadounidenses"],
  [1000, "mil pesos", "mil dólares estadounidenses"],
  [5000, "cinco mil pesos", "cinco mil dólares estadounidenses"],
  [21500, "veintiún mil quinientos pesos", "veintiún mil quinientos dólares estadounidenses"],
  [1000000, "un millón de pesos", "un millón de dólares estadounidenses"],
  [5000000, "cinco millones de pesos", "cinco millones de dólares estadounidenses"],
  [25300000, "veinticinco millones trescientos mil pesos", "veinticinco millones trescientos mil dólares estadounidenses"],
];

for (const [n, pesos, dolares] of CASOS) {
  test(`montos en letras: ${miles(n)}`, () => {
    assert.equal(montoEnLetras(n, "$"), pesos);
    assert.equal(montoEnLetras(n, "US$"), dolares);
  });
}

test("montos en letras: casos difíciles", () => {
  assert.equal(montoEnLetras(21, "$"), "veintiún pesos");
  assert.equal(montoEnLetras(31, "$"), "treinta y un pesos");
  assert.equal(montoEnLetras(101, "$"), "ciento un pesos");
  assert.equal(montoEnLetras(116, "$"), "ciento dieciséis pesos");
  assert.equal(montoEnLetras(31000, "$"), "treinta y un mil pesos");
  assert.equal(montoEnLetras(201000, "$"), "doscientos un mil pesos");
  assert.equal(montoEnLetras(1200000, "$"), "un millón doscientos mil pesos");
  assert.equal(montoEnLetras(21000000, "$"), "veintiún millones de pesos");
  assert.equal(montoEnLetras(1000000000, "$"), "mil millones de pesos");
  assert.equal(montoEnLetras(4800, "US$"), "cuatro mil ochocientos dólares estadounidenses");
});

test("formatos: miles con punto y DNI con puntos", () => {
  assert.equal(miles(5000), "5.000");
  assert.equal(miles(25300000), "25.300.000");
  assert.equal(miles(200), "200");
  assert.equal(formatoDni("30123456"), "30.123.456");
  assert.equal(formatoDni("1234567"), "1.234.567");
});

test("fecha y hora del momento en Argentina, aunque en UTC ya sea el día siguiente", () => {
  assert.deepEqual(ahoraArgentina(new Date("2026-12-10T02:30:00Z")), { dia: "9", mes: "diciembre", anio: "2026", iso: "2026-12-09", hora: "23:30" });
  assert.equal(ahoraArgentina(new Date("2026-01-01T03:00:00Z")).mes, "enero");
  assert.equal(ahoraArgentina(new Date("2026-06-15T03:05:00Z")).hora, "00:05");
});

// Garantía: entrega + 90 días corridos.
const VENCIMIENTOS = [
  ["2026-12-09", "2027-03-09", "el ejemplo del pedido"],
  ["2027-10-15", "2028-01-13", "cruza fin de año"],
  ["2026-11-30", "2027-02-28", "termina en febrero de un año común"],
  ["2027-12-01", "2028-02-29", "termina el 29 de febrero de un año bisiesto"],
  ["2028-01-01", "2028-03-31", "pasa por febrero bisiesto (29 días)"],
  ["2027-01-01", "2027-04-01", "pasa por febrero común (28 días)"],
  ["2027-12-31", "2028-03-30", "arranca el último día del año y pasa por febrero bisiesto"],
];
for (const [desde, hasta, caso] of VENCIMIENTOS) {
  test(`garantía de 90 días: ${fechaCorta(desde)} → ${fechaCorta(hasta)} (${caso})`, () => {
    assert.equal(entrega.vencimiento(desde), hasta);
    assert.equal(sumarDias(desde, 90), hasta);
    assert.equal(entrega.datos({ fecha_entrega: desde, hora_entrega: "10:00", version: "x" }).fecha_vencimiento, fechaCorta(hasta));
  });
}

test("plantillas: escapan lo ingresado, completan todos los campos y no tocan los textos legales", () => {
  for (const nombre of ["recibo-sena.html", "recibo-venta.html", "indemnidad-entrega.html", "garantia.html"]) {
    const p = plantilla(nombre);
    const html = completar(p, { ...EJEMPLO, comprador_nombre: 'Ana <b>"Test"</b> & Cía' });
    assert.ok(!html.includes("{{"), `${nombre}: quedó un campo sin completar`);
    assert.ok(html.includes("Ana &lt;b&gt;&quot;Test&quot;&lt;/b&gt; &amp; Cía"), nombre);
    assert.ok(!html.includes('<b>"Test"</b>'), nombre);
    // Los textos legales son iguales a los de la plantilla, salvo los campos completados.
    for (const legal of p.match(/<p class="legal"[\s\S]*?<\/p>|<ol class="legal">[\s\S]*?<\/ol>/g) || []) {
      const fijo = legal.split(/\{\{[a-z_]+\}\}/);
      for (const trozo of fijo) assert.ok(html.includes(trozo), `${nombre}: cambió un texto legal`);
    }
  }
  assert.throws(() => completar(plantilla("recibo-sena.html"), {}), /no se completaron/);
});

test("las plantillas son las de docs/documentos sin cambios", () => {
  for (const [p, d] of [["recibo-sena", "recibo-sena-template"], ["recibo-venta", "recibo-venta-template"], ["indemnidad-entrega", "indemnidad-entrega-template"], ["garantia", "garantia-template"]])
    assert.equal(plantilla(p + ".html"), fs.readFileSync(path.join(RAIZ, "docs", "documentos", d + ".html"), "utf8"), p);
});

test("varias hojas en un documento: cada una en su página, sin saltos de más", () => {
  const sena = unirHojas([completar(plantilla("recibo-sena.html"), { ...EJEMPLO, ejemplar: "Original" }), completar(plantilla("recibo-sena.html"), { ...EJEMPLO, ejemplar: "Duplicado" })]);
  assert.equal(sena.match(/<main class="hoja">/g).length, 2);
  assert.equal(sena.match(/<\/html>/g).length, 1);
  assert.ok(sena.indexOf("Original") < sena.indexOf("Duplicado"));
  assert.ok(!sena.includes(".hoja{break-after:page}"), "no tiene que agregar otro salto: la plantilla ya lo trae");
  const docs = unirHojas([completar(plantilla("indemnidad-entrega.html"), { ...EJEMPLO, ejemplar: "Ejemplar 1 de 2" }), completar(plantilla("indemnidad-entrega.html"), { ...EJEMPLO, ejemplar: "Ejemplar 2 de 2" }), completar(plantilla("garantia.html"), EJEMPLO)]);
  assert.equal(docs.match(/<main class="hoja">/g).length, 3);
  assert.match(docs, /\.hoja\+\.hoja\{break-before:page\}/);
});

// ── Localidades (datos oficiales de Georef guardados en lib/localidades.json) ──
const { buscar: buscarLocalidades } = require("../lib/localidades");
const { PROVINCIAS } = require("../lib/documentos");

test("localidades: encuentra sin acentos, por partes y con la provincia del panel", () => {
  const primera = q => buscarLocalidades(q)[0];
  assert.deepEqual(primera("tigre"), { nombre: "Tigre", provincia: "Buenos Aires", departamento: "Tigre" });
  assert.equal(primera("cordoba").nombre, "Córdoba");
  assert.equal(primera("cordoba").provincia, "Córdoba");
  assert.deepEqual(primera("parque chaca"), { nombre: "Parque Chacabuco", provincia: "Ciudad Autónoma de Buenos Aires", departamento: "Comuna 7" });
  assert.equal(primera("caba").nombre, "CABA");
  assert.equal(primera("lomas de zam").nombre, "Lomas de Zamora");
  assert.equal(primera("s fernando").nombre, "San Fernando", "cada palabra puede ir incompleta");
  assert.deepEqual(buscarLocalidades("x"), [], "con una sola letra no busca");
  assert.ok(buscarLocalidades("san").length <= 8);
  const sanMartin = buscarLocalidades("san martin");
  assert.ok(new Set(sanMartin.map(l => l.provincia)).size > 1, "nombres repetidos en varias provincias, con su provincia");
});

test("localidades: todas las provincias del archivo son las del panel y los nombres entran en el campo", () => {
  const datos = require("../lib/localidades.json");
  assert.deepEqual(datos.provincias, PROVINCIAS);
  assert.ok(datos.localidades.length > 3000);
  const campo = require("../lib/documentos").COMPRADOR.find(c => c.id === "localidad");
  for (const [nombre, p] of datos.localidades) {
    assert.ok(PROVINCIAS[p], nombre);
    assert.ok(nombre.length <= campo.max, `${nombre} no entra en el campo Localidad`);
  }
});
