// Pruebas de la consulta crediticia (reglas y CUIL) y del permiso nuevo para usuarios existentes.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { evaluar, cuilsDesdeDni, cuilValido, cuilsAConsultar } = require("../lib/credito");
const { crearAlmacen } = require("../lib/almacen");
const { crearUsuarios, hashClave } = require("../lib/usuarios");

test("CUIL desde el DNI: prefijos 20 y 27, y 23 cuando el dígito da 10", () => {
  assert.deepEqual(cuilsDesdeDni("12345678"), ["20123456786", "27123456780"]);
  assert.deepEqual(cuilsDesdeDni("30000002"), ["23300000029", "27300000024"]); // masculino pasa a 23 con dígito 9
  assert.deepEqual(cuilsDesdeDni("30000013"), ["20300000135", "23300000134"]); // femenino pasa a 23 con dígito 4
  assert.deepEqual(cuilsDesdeDni("8765432"), ["20087654320", "27087654325"]);  // DNI de 7 números
  for (const d of ["12345678", "30000002", "30000013", "8765432"]) assert.ok(cuilsDesdeDni(d).every(cuilValido));
  assert.ok(cuilValido("33715629459"), "CUIT de una empresa");
  assert.deepEqual(cuilsAConsultar("30.123.456").cuils, cuilsDesdeDni("30123456"));
  assert.deepEqual(cuilsAConsultar("20-12345678-6").cuils, ["20123456786"]);
  assert.throws(() => cuilsAConsultar("20-12345678-5"), /no es válido/);
  assert.throws(() => cuilsAConsultar("123"), /7 u 8 números/);
  assert.throws(() => cuilsAConsultar(""), /7 u 8 números/);
});

const ent = (entidad, situacion, monto = 100, extra = {}) => ({ entidad, situacion, monto, diasAtrasoPago: 0, refinanciaciones: false, recategorizacionOblig: false,
  situacionJuridica: false, irrecDisposicionTecnica: false, enRevision: false, procesoJud: false, ...extra });
const deudas = (...entidades) => ({ identificacion: 20123456786, denominacion: "PEREZ JUAN", periodos: [{ periodo: "202611", entidades }] });

test("reglas: apto solo con situación 1 o 2 en todas las deudas", () => {
  let r = evaluar(deudas(ent("BANCO A", 1), ent("TARJETA B", 2, 50)));
  assert.equal(r.resultado, "apto");
  assert.equal(r.peorSituacion, 2);
  assert.equal(r.deudaTotal, 150000, "los montos vienen en miles de pesos");
  assert.equal(r.periodo, "11/2026");
  assert.equal(r.entidades[0].entidad, "TARJETA B", "la peor situación va primero");

  for (const s of [3, 4, 5]) {
    r = evaluar(deudas(ent("BANCO A", 1), ent("FINANCIERA C", s, 80, { diasAtrasoPago: 120 })));
    assert.equal(r.resultado, "no-apto", `situación ${s}`);
    assert.match(r.motivos[0], new RegExp(`Situación ${s} .*FINANCIERA C, 120 días de atraso`));
  }
});

test("reglas: sin deudas informadas queda como sin historial (no se descarta: el BCRA no informa sueldos)", () => {
  for (const d of [null, { periodos: [] }, { periodos: [{ periodo: "202611", entidades: [] }] }]) {
    const r = evaluar(d);
    assert.equal(r.resultado, "sin-historial");
    assert.match(r.motivos[0], /no tiene deudas/);
  }
});

test("reglas: historial, cheques y marcas son avisos y no cambian el resultado", () => {
  const hist = { periodos: [
    { periodo: "202611", entidades: [ent("BANCO A", 1)] },
    { periodo: "202603", entidades: [ent("BANCO A", 4)] },
    { periodo: "202402", entidades: [ent("BANCO Z", 5)] }, // fuera de los últimos 12 meses informados
  ] };
  const cheques = { causales: [{ causal: "SIN FONDOS", entidades: [{ entidad: 1, detalle: [
    { nroCheque: 1, fechaRechazo: "2026-05-01", monto: 115000, fechaPago: null },
    { nroCheque: 2, fechaRechazo: "2026-04-01", monto: 50000, fechaPago: "2026-04-20" },
  ] }] }] };
  const r = evaluar(deudas(ent("BANCO A", 1, 10, { refinanciaciones: true })), hist, cheques);
  assert.equal(r.resultado, "apto");
  assert.equal(r.avisos.length, 3, r.avisos.join(" | "));
  assert.match(r.avisos.join(" "), /BANCO A: refinanciación/);
  assert.match(r.avisos.join(" "), /situación 4 en BANCO A \(03\/2026\)/);
  assert.match(r.avisos.join(" "), /1 cheque rechazado sin pagar \(\$ 115\.000\)/);
  assert.doesNotMatch(r.avisos.join(" "), /BANCO Z/);
});

test("usuarios existentes: el permiso de crédito se da solo una vez a quien genera documentos", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "masiv-usuarios-"));
  const almacen = crearAlmacen(dir);
  const u = (id, permisos) => ({ id, usuario: id, nombre: id, clave: hashClave("clave-larga-1"), permisos, activo: true, creado: "2026-12-01T00:00:00.000Z" });
  // Como quedaron guardados antes de que existiera el permiso (sin "permisosConocidos").
  almacen.escribir("usuarios.json", [u("aaaaaaaaaaaa", ["publicaciones", "eliminar", "documentos", "anular", "permutas", "configuracion", "usuarios"]), u("bbbbbbbbbbbb", ["permutas"])]);
  let usuarios = crearUsuarios({ almacen, inicial: { usuario: "admin", clave: "x" } });
  assert.ok(usuarios.obtener("aaaaaaaaaaaa").permisos.includes("credito"));
  assert.deepEqual(usuarios.obtener("bbbbbbbbbbbb").permisos, ["permutas"]);
  // Si después se lo sacan, no vuelve a aparecer.
  usuarios.editar("aaaaaaaaaaaa", { permisos: ["documentos", "usuarios"] });
  usuarios = crearUsuarios({ almacen, inicial: { usuario: "admin", clave: "x" } });
  assert.deepEqual(usuarios.obtener("aaaaaaaaaaaa").permisos, ["documentos", "usuarios"]);
  fs.rmSync(dir, { recursive: true, force: true });
});
