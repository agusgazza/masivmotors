// Montos en letras, formatos y armado de plantillas. Correr con: node --test
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { montoEnLetras, miles, formatoDni } = require("../lib/letras");
const { completar, unirHojas, fechaArgentina } = require("../lib/documentos");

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

test("fecha del día en hora argentina, aunque en UTC ya sea el día siguiente", () => {
  assert.deepEqual(fechaArgentina(new Date("2026-12-10T02:30:00Z")), { dia: "9", mes: "diciembre", anio: "2026", iso: "2026-12-09" });
  assert.equal(fechaArgentina(new Date("2026-01-01T03:00:00Z")).mes, "enero");
});

test("plantilla: escapa lo ingresado, completa todos los campos y no toca los textos legales", () => {
  const plantilla = fs.readFileSync(path.join(__dirname, "..", "plantillas", "recibo-sena.html"), "utf8");
  const ejemplo = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "docs", "recibo-sena", "datos-ejemplo.json"), "utf8"));
  const html = completar(plantilla, { ...ejemplo, comprador_nombre: 'Ana <b>"Test"</b> & Cía' });
  assert.ok(!html.includes("{{"), "quedó un campo sin completar");
  assert.ok(html.includes("Ana &lt;b&gt;&quot;Test&quot;&lt;/b&gt; &amp; Cía"));
  assert.ok(!html.includes("<b>\"Test\"</b>"));
  for (const legal of plantilla.match(/<p class="legal">[\s\S]*?<\/p>/g)) assert.ok(html.includes(legal), "cambió un texto legal");
  assert.throws(() => completar(plantilla, {}), /no se completaron/);
});

test("original y duplicado: dos hojas en el mismo documento", () => {
  const plantilla = fs.readFileSync(path.join(__dirname, "..", "plantillas", "recibo-sena.html"), "utf8");
  const ejemplo = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "docs", "recibo-sena", "datos-ejemplo.json"), "utf8"));
  const html = unirHojas([completar(plantilla, { ...ejemplo, ejemplar: "Original" }), completar(plantilla, { ...ejemplo, ejemplar: "Duplicado" })]);
  assert.equal(html.match(/<main class="hoja">/g).length, 2);
  assert.equal(html.match(/<\/html>/g).length, 1);
  assert.ok(html.indexOf("Original") < html.indexOf("Duplicado"));
});
