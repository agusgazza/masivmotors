// Pruebas del servidor contra una copia de datos de prueba (nunca toca data/ ni img/ reales).
// Correr con: node --test
"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const http = require("node:http");
const fs = require("fs");
const os = require("os");
const path = require("path");

const RAIZ = path.join(__dirname, "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "masiv-test-"));
const DATOS = path.join(TMP, "data"), IMG = path.join(TMP, "img");

// Formato viejo de data/cars.js, con el precio público, para probar la migración.
const AUTOS_VIEJOS = [
  { slug: "volkswagen-gol-power-2008", brand: "Volkswagen", model: "Gol Power", ver: "1.6", year: 2008, km: 150000, price: "$ 5.000.000", fuel: "Nafta", box: "Manual", color: "Blanco", body: "Hatchback", hl: ["Único dueño"], hidden: false, photos: [], cover: "" },
  { slug: "dodge-journey-2014", brand: "Dodge", model: "Journey", ver: "2.4 SXT", year: 2014, km: 118000, price: "US$ 12.900", fuel: "Nafta", box: "Automática", color: "Negro", body: "SUV", hl: [], hidden: false, photos: [], cover: "" },
  { slug: "toyota-etios-2020", brand: "Toyota", model: "Etios", ver: "1.5 XLS", year: 2020, km: 77000, price: "$ 22.200.000", fuel: "Nafta", box: "Manual", color: "Rojo", body: "Hatchback", hl: [], hidden: false, photos: [], cover: "" },
];

const servidores = [];
function iniciar() {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ["server.js", "--puerto=0", `--datos=${DATOS}`, `--img=${IMG}`], { cwd: RAIZ });
    servidores.push(p);
    let out = "";
    p.stdout.on("data", d => { out += d; const m = /localhost:(\d+)\//.exec(out); if (m) resolve({ base: `http://127.0.0.1:${m[1]}`, puerto: +m[1], salida: () => out }); });
    p.stderr.on("data", d => { out += d; });
    p.on("exit", () => reject(new Error("El servidor terminó:\n" + out)));
  });
}
function cliente(base) {
  let cookie = "";
  return async (method, ruta, body) => {
    const r = await fetch(base + ruta, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0];
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, text, json, headers: r.headers };
  };
}
// Pide una ruta tal cual, sin que el cliente normalice "../".
const crudo = (puerto, ruta) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port: puerto, path: ruta }, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => res({ status: r.statusCode, text: b })); }).on("error", rej));
const leerCars = () => { const t = fs.readFileSync(path.join(DATOS, "cars.js"), "utf8"); return JSON.parse(t.slice(t.indexOf("["), t.lastIndexOf("]") + 1)); };
const priv = nombre => JSON.parse(fs.readFileSync(path.join(DATOS, "privado", nombre), "utf8"));

const COMPRADOR = { dni: "30123456", nombre: "Lucía Fernández", telefono: "11 5555-0000", domicilio: "Av. Siempre Viva 742", localidad: "Tigre" };
const recibo = (auto, extra = {}) => ({ auto, comprador: COMPRADOR, operacion: { moneda: "US$", precio_total: "5000", monto_sena: "200", fecha_transferencia: "2026-12-16", observaciones: "Se entrega con dos juegos de llaves." }, ...extra });

let srv, api;
before(async () => {
  fs.mkdirSync(DATOS, { recursive: true }); fs.mkdirSync(IMG, { recursive: true });
  fs.writeFileSync(path.join(DATOS, "cars.js"), "window.MASIV_CARS = [\n" + AUTOS_VIEJOS.map(c => "  " + JSON.stringify(c)).join(",\n") + "\n];\n");
  srv = await iniciar();
  api = cliente(srv.base);
  assert.equal((await api("POST", "/api/login", { user: "admin", pass: "masiv-1365" })).status, 200);
});
after(() => { for (const p of servidores) p.kill(); fs.rmSync(TMP, { recursive: true, force: true }); });

test("migración: los precios salen de data/cars.js y pasan a data/privado/autos.json", () => {
  const cars = leerCars();
  const texto = fs.readFileSync(path.join(DATOS, "cars.js"), "utf8");
  const datos = texto.slice(texto.indexOf("[")); // sin el comentario del encabezado
  assert.ok(!/price|precio|5\.000\.000|12\.900|22\.200\.000/.test(datos), "quedó un precio en el archivo público");
  assert.deepEqual(cars.map(c => c.codigo), [1, 2, 3]);
  assert.ok(cars.every(c => c.estado === "disponible"));
  assert.deepEqual(priv("autos.json")["volkswagen-gol-power-2008"].precio, { moneda: "$", monto: 5000000 });
  assert.deepEqual(priv("autos.json")["dodge-journey-2014"].precio, { moneda: "US$", monto: 12900 });
  assert.deepEqual(priv("autos.json")["toyota-etios-2020"].precio, { moneda: "$", monto: 22200000 });
  assert.equal(fs.readdirSync(path.join(DATOS, "privado", "respaldo")).length, 1, "falta la copia de respaldo");
  assert.match(srv.salida(), /3 precios pasaron/);
});

test("patente: se normaliza, valida formato y no se repite entre autos", async () => {
  const gol = (await api("GET", "/api/cars")).json.find(c => c.slug === "volkswagen-gol-power-2008");
  const base = { ...gol, precio_moneda: "$", precio_monto: "5.000.000", photos: [], cover: "" };
  let r = await api("PUT", "/api/cars/volkswagen-gol-power-2008", { ...base, dominio: "ab 123-cd" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.dominio, "AB123CD");
  assert.equal(priv("autos.json")["volkswagen-gol-power-2008"].dominio, "AB123CD");
  r = await api("PUT", "/api/cars/volkswagen-gol-power-2008", { ...base, dominio: "ABC12" });
  assert.equal(r.status, 400); assert.match(r.json.error, /AAA000 o AA000AA/);
  r = await api("PUT", "/api/cars/volkswagen-gol-power-2008", { ...base, dominio: "ABC123" });
  assert.equal(r.status, 200, "el formato viejo AAA000 también vale");
  await api("PUT", "/api/cars/volkswagen-gol-power-2008", { ...base, dominio: "AB123CD" });
  const dodge = (await api("GET", "/api/cars")).json.find(c => c.slug === "dodge-journey-2014");
  r = await api("PUT", "/api/cars/dodge-journey-2014", { ...dodge, precio_moneda: "US$", precio_monto: "12900", dominio: "AB-123-CD" });
  assert.equal(r.status, 400); assert.match(r.json.error, /ya está cargada en otro auto/);
});

let primero;
test("recibo de seña: se genera, guarda la copia y deja el auto señado", async () => {
  await api("PUT", "/api/empresa", { datos: (await api("GET", "/api/empresa")).json.datos, numeracion: { "recibo-sena": { puntoVenta: 1, proximo: 124 } } });
  const r = await api("POST", "/api/documentos/recibo-sena", recibo("volkswagen-gol-power-2008", { duplicado: true }));
  assert.equal(r.status, 201, r.text);
  primero = r.json;
  assert.equal(primero.numero, "0001-00000124");
  assert.equal(primero.datos.monto_sena_letras, "doscientos dólares estadounidenses");
  assert.equal(primero.datos.saldo, "4.800");
  assert.equal(primero.datos.comprador_dni, "30.123.456");
  assert.equal(primero.datos.vehiculo_dominio, "AB123CD");
  assert.equal(primero.datos.vehiculo_modelo, "Gol Power 1.6");
  assert.equal(primero.datos.fecha_transferencia, "16/12/2026");
  const html = (await api("GET", "/api/documentos/recibo-sena/0001-00000124")).text;
  assert.ok(!html.includes("{{"));
  assert.equal(html.match(/<main class="hoja">/g).length, 2, "falta el duplicado");
  assert.ok(html.includes("data:image/png;base64,"), "el logo tiene que ir dentro del HTML");
  assert.equal(leerCars().find(c => c.slug === "volkswagen-gol-power-2008").estado, "senado");
  assert.equal((await api("GET", "/api/compradores/30123456")).json.comprador.nombre, "Lucía Fernández");
});

test("recibo: reglas de la seña, el DNI y los largos", async () => {
  const mal = async (op, comp, re) => {
    const r = await api("POST", "/api/documentos/recibo-sena", recibo("volkswagen-gol-power-2008", { operacion: { ...recibo().operacion, ...op }, comprador: { ...COMPRADOR, ...comp } }));
    assert.equal(r.status, 400, r.text); assert.match(r.json.error, re);
  };
  await mal({ monto_sena: "5000" }, {}, /menor que el precio pactado/);
  await mal({ monto_sena: "6000" }, {}, /menor que el precio pactado/);
  await mal({ monto_sena: "0" }, {}, /mayor a cero/);
  await mal({ precio_total: "" }, {}, /precio pactado/i);
  await mal({ moneda: "EUR" }, {}, /moneda/);
  await mal({}, { dni: "123456" }, /7 u 8/);
  await mal({}, { dni: "123456789" }, /7 u 8/);
  await mal({}, { nombre: "x".repeat(51) }, /máximo 50/);
  await mal({ observaciones: "a\nb\nc\nd\ne" }, {}, /4 renglones/);
  await mal({ fecha_transferencia: "2026-02-30" }, {}, /fecha no es válida/);
});

test("recibo: si el auto no tiene patente la pide, y la guarda en el auto", async () => {
  let r = await api("POST", "/api/documentos/recibo-sena", recibo("toyota-etios-2020"));
  assert.equal(r.status, 400); assert.match(r.json.error, /patente/);
  r = await api("POST", "/api/documentos/recibo-sena/vista-previa", recibo("toyota-etios-2020", { dominio: "XX" }));
  assert.match(r.json.errores[0], /no es válida/);
  r = await api("POST", "/api/documentos/recibo-sena", recibo("toyota-etios-2020", { dominio: "ae 456 fg" }));
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.datos.vehiculo_dominio, "AE456FG");
  assert.equal(priv("autos.json")["toyota-etios-2020"].dominio, "AE456FG");
});

test("numeración: dos recibos a la vez no repiten número, tampoco desde dos servidores abiertos", async () => {
  const otro = await iniciar();
  const api2 = cliente(otro.base);
  await api2("POST", "/api/login", { user: "admin", pass: "masiv-1365" });
  const pares = await Promise.all([api("POST", "/api/documentos/recibo-sena", recibo("volkswagen-gol-power-2008")), api("POST", "/api/documentos/recibo-sena", recibo("volkswagen-gol-power-2008"))]);
  const tanda = await Promise.all([1, 2, 3, 4].flatMap(() => [api("POST", "/api/documentos/recibo-sena", recibo("volkswagen-gol-power-2008")), api2("POST", "/api/documentos/recibo-sena", recibo("volkswagen-gol-power-2008"))]));
  const todos = [...pares, ...tanda];
  for (const r of todos) assert.equal(r.status, 201, r.text);
  const numeros = todos.map(r => r.json.numero);
  assert.equal(new Set(numeros).size, numeros.length, "se repitió un número: " + numeros.join(", "));
  const n = numeros.map(x => +x.slice(5)).sort((a, b) => a - b);
  assert.deepEqual(n, Array.from({ length: n.length }, (_, i) => n[0] + i), "la numeración no es correlativa");
});

test("un recibo generado no cambia si después se edita el auto o la empresa", async () => {
  const antes = (await api("GET", "/api/documentos/recibo-sena/0001-00000124")).text;
  const jsonAntes = fs.readFileSync(path.join(DATOS, "privado", "documentos", "recibo-sena", "0001-00000124.json"), "utf8");
  const gol = (await api("GET", "/api/cars")).json.find(c => c.slug === "volkswagen-gol-power-2008");
  assert.equal((await api("PUT", "/api/cars/volkswagen-gol-power-2008", { ...gol, model: "Gol Trend", ver: "1.6 Pack", year: 2009, dominio: "AC456BD", precio_moneda: "$", precio_monto: "6000000", photos: [], cover: "" })).status, 200);
  const emp = (await api("GET", "/api/empresa")).json;
  assert.equal((await api("PUT", "/api/empresa", { datos: { ...emp.datos, empresa_razon_social: "OTRA RAZÓN S.A." } })).status, 200);
  assert.equal((await api("GET", "/api/documentos/recibo-sena/0001-00000124")).text, antes);
  assert.equal(fs.readFileSync(path.join(DATOS, "privado", "documentos", "recibo-sena", "0001-00000124.json"), "utf8"), jsonAntes);
  assert.ok(antes.includes("Gol Power 1.6") && antes.includes("AB123CD") && antes.includes("ARMAR GROUP S.R.L."));
});

test("anular: conserva el número, marca el recibo y puede liberar el auto", async () => {
  let r = await api("POST", "/api/documentos/recibo-sena/0001-00000125/anular", { motivo: "" });
  assert.equal(r.status, 400);
  // El Etios tiene un solo recibo vigente: al anularlo con "liberar", vuelve a estar disponible.
  const etios = (await api("GET", "/api/documentos?auto=toyota-etios-2020")).json[0];
  assert.equal(leerCars().find(c => c.slug === "toyota-etios-2020").estado, "senado");
  r = await api("POST", `/api/documentos/recibo-sena/${etios.numero}/anular`, { motivo: "El comprador desistió", liberarAuto: true });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.doc.estado, "anulado"); assert.equal(r.json.doc.numero, etios.numero); assert.equal(r.json.liberado, true);
  assert.equal(leerCars().find(c => c.slug === "toyota-etios-2020").estado, "disponible");
  assert.ok(fs.existsSync(path.join(DATOS, "privado", "documentos", "recibo-sena", etios.numero + ".html")), "un anulado no se borra");
  assert.match((await api("GET", `/api/documentos/recibo-sena/${etios.numero}`)).text, /ANULADO/);
  assert.equal((await api("POST", `/api/documentos/recibo-sena/${etios.numero}/anular`, { motivo: "otra vez" })).status, 400);
  // El Gol tiene otros recibos vigentes: sigue señado.
  r = await api("POST", "/api/documentos/recibo-sena/0001-00000124/anular", { motivo: "Prueba", liberarAuto: true });
  assert.equal(r.json.liberado, false);
  assert.equal(leerCars().find(c => c.slug === "volkswagen-gol-power-2008").estado, "senado");
});

test("numeración: no se puede volver a un número ya emitido", async () => {
  const emp = (await api("GET", "/api/empresa")).json;
  const r = await api("PUT", "/api/empresa", { datos: emp.datos, numeracion: { "recibo-sena": { puntoVenta: 1, proximo: 124 } } });
  assert.equal(r.status, 400); assert.match(r.json.error, /ya se emitió/);
});

test("códigos públicos: el siguiente disponible y nunca el de un auto eliminado", async () => {
  const nuevo = { brand: "Fiat", model: "Uno", ver: "", year: 2010, km: 1, fuel: "Nafta", box: "Manual", color: "", body: "", hl: [], photos: [], cover: null };
  let r = await api("POST", "/api/cars", nuevo);
  assert.equal(r.status, 201, r.text); assert.equal(r.json.codigo, 4);
  assert.equal((await api("DELETE", "/api/cars/" + r.json.slug)).status, 200);
  r = await api("POST", "/api/cars", nuevo);
  assert.equal(r.json.codigo, 5);
  assert.equal(priv("codigos.json").ultimo, 5);
});

test("la web pública no expone patentes, precios ni compradores", async () => {
  const secretos = ["AB123CD", "AC456BD", "AE456FG", "5.000.000", "5000000", "6000000", "12.900", "12900", "22.200.000", "22200000", "30123456", "30.123.456", "Lucía", "Siempre Viva"];
  for (const ruta of ["/", "/index.html", "/admin", "/admin.html", "/data/cars.js"]) {
    const r = await fetch(srv.base + ruta);
    assert.equal(r.status, 200, ruta);
    const t = await r.text();
    for (const s of secretos) assert.ok(!t.includes(s), `${ruta} contiene "${s}"`);
  }
  // Los datos públicos no tienen ni siquiera los campos (el panel sí los nombra en su formulario, pero no trae datos).
  const publico = await (await fetch(srv.base + "/data/cars.js")).text();
  for (const campo of ['"price"', '"precio"', '"dominio"', '"comprador"']) assert.ok(!publico.includes(campo), `cars.js tiene el campo ${campo}`);
  // Ningún archivo privado se sirve, ni con rutas armadas para salir de img/.
  for (const ruta of ["/data/privado/autos.json", "/data/privado/compradores.json", "/data/privado/", "/data/privado/documentos/recibo-sena/0001-00000124.html",
    "/data/privado/numeracion.json", "/img/../data/privado/autos.json", "/img/..%2Fdata%2Fprivado%2Fautos.json", "/img/%2e%2e/data/privado/autos.json", "/data/papelera/", "/server.js", "/plantillas/recibo-sena.html", "/lib/documentos.js"]) {
    assert.equal((await crudo(srv.puerto, ruta)).status, 404, ruta);
  }
  // Sin login, la API no devuelve nada.
  const anon = cliente(srv.base);
  for (const [m, ruta] of [["GET", "/api/cars"], ["GET", "/api/empresa"], ["GET", "/api/documentos"], ["GET", "/api/documentos/tipos"], ["GET", "/api/compradores/30123456"],
    ["GET", "/api/documentos/recibo-sena/0001-00000124"], ["POST", "/api/documentos/recibo-sena"], ["POST", "/api/documentos/recibo-sena/vista-previa"], ["POST", "/api/documentos/recibo-sena/0001-00000125/anular"]]) {
    const r = await anon(m, ruta, m === "POST" ? recibo("volkswagen-gol-power-2008") : undefined);
    assert.equal(r.status, 401, `${m} ${ruta}`);
    for (const s of secretos) assert.ok(!r.text.includes(s), `${m} ${ruta} contiene "${s}"`);
  }
});

test("index.html no usa el precio en ningún lado", () => {
  const html = fs.readFileSync(path.join(RAIZ, "index.html"), "utf8");
  assert.ok(!/\.price\b|"price"|price:/.test(html.replace(/\.car \.price\{[^}]*\}/, "")), "index.html todavía lee un precio");
  assert.ok(!/ld\+json|og:price|product:price/.test(html));
});

test("data/privado está en .gitignore y no hay nada privado en git", () => {
  for (const f of ["data/privado/autos.json", "data/privado/compradores.json", "data/privado/documentos/recibo-sena/0001-00000001.html", "data/papelera/x.json"])
    execFileSync("git", ["check-ignore", "-q", f], { cwd: RAIZ }); // falla si no está ignorado
  assert.equal(execFileSync("git", ["ls-files", "data/privado"], { cwd: RAIZ, encoding: "utf8" }).trim(), "");
});
