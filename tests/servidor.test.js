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
const { completar, estamparFirma } = require("../lib/documentos");
const { ahoraArgentina, sumarDias } = require("../lib/fechas");

const RAIZ = path.join(__dirname, "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "masiv-test-"));
const DATOS = path.join(TMP, "data"), IMG = path.join(TMP, "img"), PRIV = path.join(DATOS, "privado");

// Formato viejo de data/cars.js, con el precio público, para probar la migración.
const auto = (slug, brand, model, ver, year, price) => ({ slug, brand, model, ver, year, km: 100000, price, fuel: "Nafta", box: "Manual", color: "Gris", body: "Hatchback", hl: [], hidden: false, photos: [], cover: "" });
const AUTOS_VIEJOS = [
  auto("volkswagen-gol-power-2008", "Volkswagen", "Gol Power", "1.6", 2008, "$ 5.000.000"),
  auto("dodge-journey-2014", "Dodge", "Journey", "2.4 SXT", 2014, "US$ 12.900"),
  auto("toyota-etios-2020", "Toyota", "Etios", "1.5 XLS", 2020, "$ 22.200.000"),
];
const GOL = "volkswagen-gol-power-2008", JOURNEY = "dodge-journey-2014", ETIOS = "toyota-etios-2020";

// Un recibo de seña generado en la etapa 1 (plantilla y logo viejos), para ver que se reimprime igual.
const VIEJO = "0001-00000050";
const htmlViejo = completar(fs.readFileSync(path.join(RAIZ, "docs", "recibo-sena", "recibo-sena-template.html"), "utf8"),
  { ...JSON.parse(fs.readFileSync(path.join(RAIZ, "docs", "recibo-sena", "datos-ejemplo.json"), "utf8")), numero_recibo: VIEJO, logo_src: "data:image/png;base64,AAAA" });

// BCRA simulado: nunca se consulta el BCRA real ni a personas reales.
// 31222333 → 20312223334: situación 1 y 2 (apto). 25111222 → 27251112229: situación 3 (no apto).
// 40111222: no figura (sin historial). 35666777 → 20356667779: sin deudas hoy, con historial (situación 3 hace meses).
// 99999999: el BCRA falla.
const BCRA = {
  "20312223334": { deudas: { identificacion: 20312223334, denominacion: "PRUEBA JUAN", periodos: [{ periodo: "202611", entidades: [
    { entidad: "BANCO DE PRUEBA", situacion: 1, monto: 350, diasAtrasoPago: 0 }, { entidad: "TARJETA DE PRUEBA", situacion: 2, monto: 90, diasAtrasoPago: 0 }] }] },
    historicas: { periodos: [{ periodo: "202611", entidades: [{ entidad: "BANCO DE PRUEBA", situacion: 1, monto: 350 }] }] } },
  "27251112229": { deudas: { identificacion: 27251112229, denominacion: "PRUEBA MARIA", periodos: [{ periodo: "202611", entidades: [
    { entidad: "FINANCIERA DE PRUEBA", situacion: 3, monto: 1200, diasAtrasoPago: 75 }] }] } },
  "20356667779": { historicas: { identificacion: 20356667779, denominacion: "PRUEBA PEDRO", periodos: [
    { periodo: "202609", entidades: [{ entidad: "TARJETA DE PRUEBA", situacion: 1, monto: 20 }] },
    { periodo: "202605", entidades: [{ entidad: "TARJETA DE PRUEBA", situacion: 3, monto: 40 }] }] } },
};
const pedidosBcra = [];
let bcraBase = "";
function iniciarBcra() {
  return new Promise(resolve => {
    const s = http.createServer((req, res) => {
      pedidosBcra.push(req.url);
      const m = /^\/Deudas\/(?:(Historicas|ChequesRechazados)\/)?(\d+)$/.exec(req.url);
      const cuil = m && m[2], tipo = m && (m[1] === "Historicas" ? "historicas" : m[1] === "ChequesRechazados" ? "cheques" : "deudas");
      if (cuil && cuil.includes("99999999")) { res.writeHead(500); return res.end('{"status":500}'); }
      const datos = cuil && BCRA[cuil] && BCRA[cuil][tipo];
      res.writeHead(datos ? 200 : 404, { "Content-Type": "application/json" });
      res.end(JSON.stringify(datos ? { status: 200, results: datos } : { status: 404, errorMessages: ["No se encontró datos para la identificación ingresada."] }));
    });
    s.listen(0, "127.0.0.1", () => { bcraBase = `http://127.0.0.1:${s.address().port}`; s.unref(); resolve(); });
  });
}

const servidores = [];
function iniciar() {
  return new Promise((resolve, reject) => {
    // --movil-host: el puerto para el celular, solo en esta máquina durante las pruebas.
    const p = spawn(process.execPath, ["server.js", "--puerto=0", `--datos=${DATOS}`, `--img=${IMG}`, `--bcra=${bcraBase}`, "--movil-host=127.0.0.1"], { cwd: RAIZ });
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
    // Un Buffer se manda tal cual (los papeles de la carpeta del auto); lo demás, como JSON.
    const raw = Buffer.isBuffer(body);
    const r = await fetch(base + ruta, { method, headers: { ...(body ? { "Content-Type": raw ? "application/pdf" : "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? (raw ? body : JSON.stringify(body)) : undefined });
    const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0];
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, text, json, headers: r.headers };
  };
}
// Pide una ruta tal cual, sin que el cliente normalice "../".
const crudo = (puerto, ruta) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port: puerto, path: ruta }, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => res({ status: r.statusCode, text: b })); }).on("error", rej));
const leerCars = () => { const t = fs.readFileSync(path.join(DATOS, "cars.js"), "utf8"); return JSON.parse(t.slice(t.indexOf("["), t.lastIndexOf("]") + 1)); };
const priv = nombre => JSON.parse(fs.readFileSync(path.join(PRIV, nombre), "utf8"));
const docJson = (tipo, numero) => JSON.parse(fs.readFileSync(path.join(PRIV, "documentos", tipo, numero + ".json"), "utf8"));

const LUCIA = { dni: "30123456", nombre: "Lucía Fernández", telefono: "11 5555-0000", domicilio: "Av. Siempre Viva 742", localidad: "Tigre", provincia: "" };
const PEDRO = { dni: "28999888", nombre: "Pedro Gómez", telefono: "351 444-1234", domicilio: "Bv. San Juan 100", localidad: "Córdoba", provincia: "" };
const sena = (slug, extra = {}) => ({ auto: slug, comprador: LUCIA, operacion: { moneda: "US$", precio_total: "5000", monto_sena: "200", fecha_transferencia: "2026-12-16", observaciones: "Se entrega con dos juegos de llaves." }, ...extra });
const venta = (slug, comprador, extra = {}) => ({ auto: slug, comprador, operacion: { moneda: "US$", monto: "4800", observaciones: "" }, ...extra });

let srv, api;
let patentes = 0;
const otraPatente = () => `AZ${100 + patentes++}ZZ`; // la patente es obligatoria: cada auto de prueba lleva una distinta
const nuevoAuto = async (n, dominio = otraPatente()) => (await api("POST", "/api/cars", { brand: "Fiat", model: "Uno " + n, ver: "1.4", year: 2010, km: 1, fuel: "Nafta", box: "Manual", color: "", body: "", hl: [], photos: [], cover: null, dominio })).json;

before(async () => {
  fs.mkdirSync(DATOS, { recursive: true }); fs.mkdirSync(IMG, { recursive: true });
  fs.writeFileSync(path.join(DATOS, "cars.js"), "window.MASIV_CARS = [\n" + AUTOS_VIEJOS.map(c => "  " + JSON.stringify(c)).join(",\n") + "\n];\n");
  const dirSena = path.join(PRIV, "documentos", "recibo-sena");
  fs.mkdirSync(dirSena, { recursive: true });
  fs.writeFileSync(path.join(dirSena, VIEJO + ".html"), htmlViejo);
  fs.writeFileSync(path.join(dirSena, VIEJO + ".json"), JSON.stringify({ tipo: "recibo-sena", nombre: "Recibo de seña", numero: VIEJO, estado: "vigente", creado: "2026-12-01T12:00:00.000Z", fecha: "2026-12-01",
    auto: { slug: "auto-de-la-etapa-1", codigo: 99, descripcion: "Auto viejo", dominio: "AB123CD" }, comprador: { dni: "30123456", nombre: "Lucía Fernández" }, operacion: {}, ejemplares: ["Original"], resumen: "Seña vieja", datos: {}, anulacion: null }));
  await iniciarBcra();
  srv = await iniciar();
  api = cliente(srv.base);
  assert.equal((await api("POST", "/api/login", { user: "admin", pass: "masiv-1365" })).status, 200);
});
after(() => { for (const p of servidores) p.kill(); fs.rmSync(TMP, { recursive: true, force: true }); });

// ── Etapa 1 ──────────────────────────────────────────────────────────────────
test("migración: los precios salen de data/cars.js y pasan a data/privado/autos.json", () => {
  const cars = leerCars();
  const texto = fs.readFileSync(path.join(DATOS, "cars.js"), "utf8");
  assert.ok(!/"price"/.test(texto), "quedó el campo viejo price en el archivo público");
  // Los precios pasan a privado; a la web vuelven solo si está tildado "Mostrar el precio en la web" (tildado por defecto).
  assert.deepEqual(cars.find(c => c.slug === GOL).precio, { moneda: "$", monto: 5000000 });
  assert.deepEqual(cars.map(c => c.codigo), [1, 2, 3]);
  assert.ok(cars.every(c => c.estado === "disponible"));
  assert.deepEqual(priv("autos.json")[GOL].precio, { moneda: "$", monto: 5000000 });
  assert.deepEqual(priv("autos.json")[JOURNEY].precio, { moneda: "US$", monto: 12900 });
  assert.equal(fs.readdirSync(path.join(PRIV, "respaldo")).length, 1, "falta la copia de respaldo");
});

test("patente: se normaliza, valida formato y no se repite entre autos activos", async () => {
  const gol = (await api("GET", "/api/cars")).json.find(c => c.slug === GOL);
  const base = { ...gol, precio_moneda: "$", precio_monto: "5.000.000", photos: [], cover: "" };
  let r = await api("PUT", "/api/cars/" + GOL, { ...base, dominio: "ab 123-cd" });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.dominio, "AB123CD");
  r = await api("PUT", "/api/cars/" + GOL, { ...base, dominio: "ABC12" });
  assert.equal(r.status, 400); assert.match(r.json.error, /AAA000 o AA000AA/);
  await api("PUT", "/api/cars/" + GOL, { ...base, dominio: "AB123CD" });
  const dodge = (await api("GET", "/api/cars")).json.find(c => c.slug === JOURNEY);
  r = await api("PUT", "/api/cars/" + JOURNEY, { ...dodge, precio_moneda: "US$", precio_monto: "12900", dominio: "AB-123-CD" });
  assert.equal(r.status, 400); assert.match(r.json.error, /ya está cargada en otro auto/);
  r = await api("PUT", "/api/cars/" + JOURNEY, { ...dodge, precio_moneda: "US$", precio_monto: "12900", dominio: "AC456BD" });
  assert.equal(r.status, 200, r.text);
});

test("patente: es obligatoria al cargar un auto y al editar uno publicado", async () => {
  const datos = { brand: "Fiat", model: "Siena", ver: "1.4", year: 2011, km: 1, fuel: "Nafta", box: "Manual", color: "", body: "", hl: [], photos: [], cover: null };
  let r = await api("POST", "/api/cars", { ...datos, dominio: "" });
  assert.equal(r.status, 400); assert.match(r.json.error, /patente: es obligatoria/);
  r = await api("POST", "/api/cars", { ...datos, dominio: "ay 300 aa" });
  assert.equal(r.status, 201, r.text); assert.equal(r.json.dominio, "AY300AA");
  r = await api("PUT", "/api/cars/" + r.json.slug, { ...r.json, dominio: " " });
  assert.equal(r.status, 400); assert.match(r.json.error, /patente: es obligatoria/);
});

test("recibo de seña: reglas de la seña, el DNI y los largos", async () => {
  const mal = async (op, comp, re) => {
    const r = await api("POST", "/api/documentos/recibo-sena", sena(ETIOS, { dominio: "AE456FG", operacion: { ...sena().operacion, ...op }, comprador: { ...LUCIA, ...comp } }));
    assert.equal(r.status, 400, r.text); assert.match(r.json.error, re);
  };
  await mal({ monto_sena: "5000" }, {}, /menor que el precio pactado/);
  await mal({ monto_sena: "0" }, {}, /mayor a cero/);
  await mal({ precio_total: "" }, {}, /precio pactado/i);
  await mal({ moneda: "EUR" }, {}, /moneda/);
  await mal({}, { dni: "123456" }, /7 u 8/);
  await mal({}, { nombre: "x".repeat(51) }, /máximo 50/);
  await mal({}, { provincia: "Narnia" }, /provincia/);
  await mal({ observaciones: "a\nb\nc\nd\ne" }, {}, /4 renglones/);
  await mal({ fecha_transferencia: "2026-02-30" }, {}, /fecha no es válida/);
  const r = await api("POST", "/api/documentos/recibo-sena", sena(ETIOS));
  assert.equal(r.status, 400); assert.match(r.json.error, /patente/);
});

let senaGol;
test("recibo de seña: plantilla nueva (dos logos, franja, Instagram), copia fija y auto señado", async () => {
  await api("PUT", "/api/empresa", { datos: (await api("GET", "/api/empresa")).json.datos, numeracion: { "recibo-sena": { puntoVenta: 1, proximo: 124 } } });
  const r = await api("POST", "/api/documentos/recibo-sena", sena(GOL, { duplicado: true }));
  assert.equal(r.status, 201, r.text);
  senaGol = r.json;
  assert.equal(senaGol.numero, "0001-00000124");
  assert.equal(senaGol.datos.monto_sena_letras, "doscientos dólares estadounidenses");
  assert.equal(senaGol.datos.saldo, "4.800");
  assert.equal(senaGol.datos.empresa_instagram, "masivmotors");
  const html = (await api("GET", "/api/documentos/recibo-sena/" + senaGol.numero)).text;
  assert.ok(!html.includes("{{"));
  assert.equal(html.match(/<main class="hoja">/g).length, 2, "falta el duplicado");
  assert.equal(html.match(/class="franja"/g).length, 2);
  assert.equal(html.match(/src="data:image\/png;base64,/g).length, 4, "cada hoja lleva los dos logos adentro");
  assert.ok(html.includes("@masivmotors"));
  assert.equal(leerCars().find(c => c.slug === GOL).estado, "senado");
});

test("recibo de seña: una sola seña vigente por auto (también si se piden dos a la vez)", async () => {
  let r = await api("POST", "/api/documentos/recibo-sena", sena(GOL));
  assert.equal(r.status, 409); assert.match(r.json.error, /ya tiene la seña N.º 0001-00000124 vigente/);
  const acciones = (await api("GET", "/api/documentos?auto=" + GOL)).json.acciones;
  assert.match(acciones.find(a => a.tipo === "recibo-sena").bloqueo, /primero anulá esa/);
  const otro = await nuevoAuto("doble", "AD100AA");
  const dos = await Promise.all([api("POST", "/api/documentos/recibo-sena", sena(otro.slug)), api("POST", "/api/documentos/recibo-sena", sena(otro.slug))]);
  assert.deepEqual(dos.map(x => x.status).sort(), [201, 409]);
});

test("recibo de seña: si el auto no tiene patente la pide y la guarda en el auto", async () => {
  const r = await api("POST", "/api/documentos/recibo-sena", sena(ETIOS, { dominio: "ae 456 fg", comprador: { ...LUCIA, provincia: "Buenos Aires" } }));
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.datos.vehiculo_dominio, "AE456FG");
  assert.equal(priv("autos.json")[ETIOS].dominio, "AE456FG");
  assert.equal(priv("compradores.json")["30123456"].provincia, "Buenos Aires", "la provincia se guarda en el comprador");
});

test("señas: lista de señas vigentes con comprador, montos y saldo, y la seña en la lista de autos", async () => {
  const lista = (await api("GET", "/api/senas")).json;
  const gol = lista.find(s => s.auto.slug === GOL);
  assert.equal(gol.numero, "0001-00000124");
  assert.equal(gol.comprador.nombre, "Lucía Fernández");
  assert.deepEqual([gol.moneda, gol.sena, gol.precio, gol.saldo, gol.transferencia], ["US$", 200, 5000, 4800, "2026-12-16"]);
  assert.ok(lista.every(s => s.auto.estado === "senado"));
  assert.ok(!lista.some(s => s.numero === VIEJO), "la seña de un auto que ya no está no aparece");
  const tr = lista.map(s => s.transferencia || "9999");
  assert.deepEqual(tr, [...tr].sort(), "la transferencia más cercana primero");
  const cars = (await api("GET", "/api/cars")).json;
  assert.equal(cars.find(c => c.slug === GOL).sena.numero, "0001-00000124");
  assert.equal(cars.find(c => c.slug === JOURNEY).sena, null);
});

test("localidades: el panel las busca en el servidor", async () => {
  const r = await api("GET", "/api/localidades?q=" + encodeURIComponent("parque chaca"));
  assert.equal(r.status, 200);
  assert.deepEqual(r.json[0], { nombre: "Parque Chacabuco", provincia: "Ciudad Autónoma de Buenos Aires", departamento: "Comuna 7" });
  assert.deepEqual((await api("GET", "/api/localidades?q=")).json, []);
});

test("estado: con seña vigente no vuelve a disponible a mano; pausar y volver a publicar", async () => {
  const gol = (await api("GET", "/api/cars")).json.find(c => c.slug === GOL);
  let r = await api("PUT", "/api/cars/" + GOL, { ...gol, estado: "disponible", precio_moneda: "$", precio_monto: "5000000", photos: [], cover: "" });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.estado, "senado");
  r = await api("POST", `/api/cars/${GOL}/visible`, { visible: false });
  assert.equal(r.status, 200, r.text);
  const pausado = leerCars().find(c => c.slug === GOL);
  assert.equal(pausado.hidden, true); assert.equal(pausado.estado, "senado", "pausado conserva el reservado");
  assert.equal((await api("POST", `/api/cars/${GOL}/visible`, { visible: true })).status, 200);
  assert.equal(leerCars().find(c => c.slug === GOL).hidden, false);
  assert.equal((await api("POST", "/api/cars/no-existe/visible", { visible: true })).status, 404);
});

test("equipamiento: solo ids conocidos, sin repetir y en orden; se publica y se sirve la lista", async () => {
  const c = await nuevoAuto("equipado");
  const sin = (await api("GET", "/api/inicio")).json.incompletos.find(x => x.slug === c.slug);
  assert.ok(sin && sin.falta.includes("equipamiento"), "sin equipamiento figura en Para completar");
  const r = await api("PUT", "/api/cars/" + c.slug, { ...c, eq: ["bluetooth", "abs", "abs", "inventado", 5], photos: [], cover: "" });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(leerCars().find(x => x.slug === c.slug).eq, ["abs", "bluetooth"]);
  const con = (await api("GET", "/api/inicio")).json.incompletos.find(x => x.slug === c.slug);
  assert.ok(!con || !con.falta.includes("equipamiento"));
  const lista = await crudo(srv.puerto, "/data/equipamiento.js");
  assert.equal(lista.status, 200); assert.match(lista.text, /MASIV_EQUIPAMIENTO/);
});

// ── Recibo de venta ──────────────────────────────────────────────────────────
test("recibo de venta: con seña vigente precompleta comprador y moneda, y muestra el saldo", async () => {
  const p = (await api("GET", "/api/documentos/recibo-venta/prellenado?auto=" + GOL)).json;
  assert.equal(p.comprador.dni, "30123456");
  assert.equal(p.comprador.nombre, "Lucía Fernández");
  assert.equal(p.comprador.provincia, "Buenos Aires", "trae lo último guardado del comprador");
  assert.deepEqual(p.operacion, { moneda: "US$" });
  assert.match(p.ayudas.monto, /Saldo pendiente según la seña N.º 0001-00000124: US\$ 4\.800/);
  assert.equal(p.operacion.monto, undefined, "el monto arranca vacío");
});

test("recibo de venta: sin seña no precompleta, y el comprador se busca por DNI", async () => {
  const p = (await api("GET", "/api/documentos/recibo-venta/prellenado?auto=" + JOURNEY)).json;
  assert.equal(p.comprador, null);
  assert.match(p.avisos[0], /no tiene seña vigente/);
  assert.equal((await api("GET", "/api/compradores/30123456")).json.comprador.nombre, "Lucía Fernández");
  assert.equal((await api("GET", "/api/compradores/28999888")).json.comprador, null);
});

let ventaGol, ventaJourney;
test("recibo de venta: aplica la seña, el auto pasa a vendido y sale de la web", async () => {
  const codigo = leerCars().find(c => c.slug === GOL).codigo;
  const r = await api("POST", "/api/documentos/recibo-venta", venta(GOL, { ...LUCIA, provincia: "Buenos Aires" }, { duplicado: true }));
  assert.equal(r.status, 201, r.text);
  ventaGol = r.json;
  assert.equal(ventaGol.numero, "0001-00000001", "numeración propia, separada de la seña");
  assert.equal(ventaGol.sena, "0001-00000124");
  assert.equal(ventaGol.datos.monto_letras, "cuatro mil ochocientos dólares estadounidenses");
  const s = docJson("recibo-sena", "0001-00000124");
  assert.equal(s.estado, "aplicada"); assert.equal(s.aplicadaEn.numero, "0001-00000001");
  assert.ok(!leerCars().some(c => c.slug === GOL), "un auto vendido no queda en data/cars.js");
  assert.ok(!fs.readFileSync(path.join(DATOS, "cars.js"), "utf8").includes(GOL));
  const v = priv("vendidos.json").find(c => c.slug === GOL);
  assert.equal(v.codigo, codigo); assert.equal(v.estado, "vendido");
  assert.ok(!(await api("GET", "/api/cars")).json.some(c => c.slug === GOL));
  const vend = (await api("GET", "/api/vendidos")).json.find(c => c.slug === GOL);
  assert.equal(vend.venta.numero, "0001-00000001"); assert.equal(vend.venta.comprador, "Lucía Fernández");
  assert.equal((await api("POST", "/api/documentos/recibo-venta", venta(GOL, LUCIA))).status, 409, "no se vende dos veces");
  const html = (await api("GET", "/api/documentos/recibo-venta/" + ventaGol.numero)).text;
  assert.equal(html.match(/<main class="hoja">/g).length, 2);
  assert.ok(html.includes("Recibo de venta") && html.includes("cuatro mil ochocientos dólares estadounidenses"));
});

test("recibo de venta: sin seña, con un comprador nuevo", async () => {
  const r = await api("POST", "/api/documentos/recibo-venta", venta(JOURNEY, PEDRO));
  assert.equal(r.status, 201, r.text);
  ventaJourney = r.json;
  assert.equal(ventaJourney.numero, "0001-00000002");
  assert.equal(ventaJourney.sena, undefined);
  assert.equal((await api("GET", "/api/compradores/28999888")).json.comprador.nombre, "Pedro Gómez");
});

test("numeración: venta y seña independientes y sin duplicados con generaciones simultáneas, desde dos servidores", async () => {
  const otro = await iniciar();
  const api2 = cliente(otro.base);
  await api2("POST", "/api/login", { user: "admin", pass: "masiv-1365" });
  const autos = [];
  for (let i = 0; i < 12; i++) autos.push(await nuevoAuto("conc" + i, `AF${String(100 + i)}ZZ`));
  const ventas = await Promise.all(autos.slice(0, 6).map((a, i) => (i % 2 ? api : api2)("POST", "/api/documentos/recibo-venta", venta(a.slug, LUCIA))));
  const senas = await Promise.all(autos.slice(6).map((a, i) => (i % 2 ? api : api2)("POST", "/api/documentos/recibo-sena", sena(a.slug))));
  for (const r of [...ventas, ...senas]) assert.equal(r.status, 201, r.text);
  const nv = ventas.map(r => +r.json.numero.slice(5)).sort((a, b) => a - b);
  const ns = senas.map(r => +r.json.numero.slice(5)).sort((a, b) => a - b);
  assert.deepEqual(nv, [3, 4, 5, 6, 7, 8], "ventas: correlativas a continuación de las anteriores");
  assert.equal(new Set(ns).size, 6, "señas: sin repetir");
  assert.deepEqual(ns, Array.from({ length: 6 }, (_, i) => ns[0] + i), "señas: correlativas");
  assert.ok(ns[0] > 124, "la seña sigue su propia numeración");
});

// ── Documentos de entrega y garantía ─────────────────────────────────────────
test("entrega: solo en autos vendidos, con el comprador del recibo de venta", async () => {
  assert.match((await api("GET", "/api/documentos/entrega/prellenado?auto=" + ETIOS)).json.bloqueo, /autos vendidos/);
  assert.ok(!(await api("GET", "/api/documentos?auto=" + ETIOS)).json.acciones.some(a => a.tipo === "entrega"), "el botón no aparece en autos sin vender");
  const p = (await api("GET", "/api/documentos/entrega/prellenado?auto=" + JOURNEY)).json;
  assert.equal(p.comprador.nombre, "Pedro Gómez");
  assert.equal(p.comprador.provincia, "", "a Pedro le falta la provincia");
  const ahora = ahoraArgentina();
  assert.equal(p.operacion.fecha_entrega, ahora.iso);
  assert.match(p.operacion.hora_entrega, /^\d\d:\d\d$/);
  assert.equal(p.operacion.version, "Journey 2.4 SXT", "por defecto, modelo y versión");
});

let entregaJourney;
test("entrega: tres hojas (dos ejemplares de la declaración y la garantía); la corrección del comprador se guarda", async () => {
  const p = (await api("GET", "/api/documentos/entrega/prellenado?auto=" + JOURNEY)).json;
  let r = await api("POST", "/api/documentos/entrega", { auto: JOURNEY, comprador: p.comprador, operacion: p.operacion });
  assert.equal(r.status, 400); assert.match(r.json.error, /provincia/);
  const corregido = { ...p.comprador, provincia: "Córdoba", domicilio: "Bv. San Juan 150" };
  r = await api("POST", "/api/documentos/entrega", { auto: JOURNEY, comprador: corregido, operacion: { ...p.operacion, fecha_entrega: "2026-12-09", hora_entrega: "16:30", version: "Journey 2.4 SXT 7 asientos" } });
  assert.equal(r.status, 201, r.text);
  entregaJourney = r.json;
  const html = (await api("GET", "/api/documentos/entrega/" + entregaJourney.numero)).text;
  assert.equal(html.match(/<main class="hoja">/g).length, 3, "tres hojas");
  assert.ok(html.indexOf("Ejemplar 1 de 2") < html.indexOf("Ejemplar 2 de 2") && html.indexOf("Ejemplar 2 de 2") < html.indexOf("Garantía del automotor"));
  assert.match(html, /\.hoja\+\.hoja\{break-before:page\}/, "cada hoja en su página");
  assert.ok(html.includes("09/03/2027") && html.includes("Journey 2.4 SXT 7 asientos") && html.includes("Córdoba") && html.includes("16:30"));
  assert.ok(html.includes("Avenida La Plata 1365, Parque Chacabuco (CABA)"), "lugar de firma de la empresa");
  // La corrección queda en el comprador; el recibo de venta ya generado no cambia.
  const c = priv("compradores.json")["28999888"];
  assert.equal(c.provincia, "Córdoba"); assert.equal(c.domicilio, "Bv. San Juan 150");
  assert.equal(docJson("recibo-venta", ventaJourney.numero).comprador.domicilio, "Bv. San Juan 100");
  // En el auto quedan la entrega y el vencimiento de la garantía (entrega + 90 días).
  assert.deepEqual(priv("autos.json")[JOURNEY].entrega, { documento: entregaJourney.numero, fecha: "2026-12-09", hora: "16:30", garantiaHasta: "2027-03-09" });
  assert.equal((await api("POST", "/api/documentos/entrega", { auto: JOURNEY, comprador: corregido, operacion: p.operacion })).status, 409, "una sola entrega vigente");
});

test("garantías: estado en la ficha y lista de vigentes ordenada por vencimiento", async () => {
  // Fechas relativas a hoy: un auto entregado hoy, otro hace 10 días (vence antes) y otro hace 100 días (vencida).
  const hoy = ahoraArgentina().iso;
  const vendidos = (await api("GET", "/api/vendidos")).json;
  const [conc0, conc1] = ["fiat-uno-conc0", "fiat-uno-conc1"].map(p => vendidos.find(c => c.slug.startsWith(p + "-")).slug);
  const entregar = async (slug, fecha) => {
    const p = (await api("GET", "/api/documentos/entrega/prellenado?auto=" + slug)).json;
    const r = await api("POST", "/api/documentos/entrega", { auto: slug, comprador: { ...p.comprador, provincia: p.comprador.provincia || "Salta" }, operacion: { ...p.operacion, fecha_entrega: fecha } });
    assert.equal(r.status, 201, r.text);
  };
  await entregar(GOL, sumarDias(hoy, -10));
  await entregar(conc1, hoy);
  await entregar(conc0, sumarDias(hoy, -100));
  const vend = (await api("GET", "/api/vendidos")).json;
  assert.deepEqual(vend.find(c => c.slug === GOL).garantia, { hasta: sumarDias(hoy, 80), vigente: true });
  assert.deepEqual(vend.find(c => c.slug === conc1).garantia, { hasta: sumarDias(hoy, 90), vigente: true });
  assert.deepEqual(vend.find(c => c.slug === conc0).garantia, { hasta: sumarDias(hoy, -10), vigente: false });
  const lista = (await api("GET", "/api/garantias")).json.filter(g => g.slug !== JOURNEY); // la del Journey (09/12/2026) depende del día en que se corre
  assert.deepEqual(lista.map(g => g.slug), [GOL, conc1], "primero la que vence antes");
  assert.ok(!lista.some(g => g.slug === conc0), "las vencidas no están en la lista");
  assert.equal(lista[0].comprador, "Lucía Fernández");
  const todas = (await api("GET", "/api/garantias")).json.map(g => g.hasta);
  assert.deepEqual(todas, [...todas].sort(), "ordenada por vencimiento");
});

// ── Anulaciones en cadena ────────────────────────────────────────────────────
test("anulaciones: una seña aplicada o una venta con entrega no se pueden anular", async () => {
  let r = await api("POST", "/api/documentos/recibo-sena/0001-00000124/anular", { motivo: "Prueba" });
  assert.equal(r.status, 409); assert.match(r.json.error, /aplicada a la venta N.º 0001-00000001/);
  r = await api("POST", `/api/documentos/recibo-venta/${ventaJourney.numero}/anular`, { motivo: "Prueba" });
  assert.equal(r.status, 409); assert.match(r.json.error, /primero anulá la entrega/);
});

test("anulaciones: entrega, después venta sin seña: el auto vuelve a la web disponible con el mismo código", async () => {
  const codigo = priv("vendidos.json").find(c => c.slug === JOURNEY).codigo;
  let r = await api("POST", `/api/documentos/entrega/${entregaJourney.numero}/anular`, { motivo: "Datos mal cargados" });
  assert.equal(r.status, 200, r.text);
  assert.equal(priv("autos.json")[JOURNEY].entrega, undefined, "se borra la garantía del auto");
  assert.ok(!(await api("GET", "/api/garantias")).json.some(g => g.slug === JOURNEY));
  r = await api("POST", `/api/documentos/recibo-venta/${ventaJourney.numero}/anular`, { motivo: "Se cayó la venta" });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.estadoAuto, "disponible");
  const c = leerCars().find(x => x.slug === JOURNEY);
  assert.equal(c.codigo, codigo); assert.equal(c.estado, "disponible");
  assert.ok(!priv("vendidos.json").some(x => x.slug === JOURNEY));
  assert.match((await api("GET", `/api/documentos/recibo-venta/${ventaJourney.numero}`)).text, /ANULADO/);
});

test("anulaciones: venta con seña: la seña vuelve a vigente y el auto a la web señado, con el mismo código", async () => {
  const codigo = priv("vendidos.json").find(c => c.slug === GOL).codigo;
  const entregaGol = (await api("GET", "/api/documentos?auto=" + GOL)).json.documentos.find(d => d.tipo === "entrega" && d.estado === "vigente");
  assert.equal((await api("POST", `/api/documentos/entrega/${entregaGol.numero}/anular`, { motivo: "Prueba" })).status, 200);
  const r = await api("POST", `/api/documentos/recibo-venta/${ventaGol.numero}/anular`, { motivo: "Prueba" });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.estadoAuto, "senado");
  const s = docJson("recibo-sena", "0001-00000124");
  assert.equal(s.estado, "vigente"); assert.equal(s.aplicadaEn, null);
  const c = leerCars().find(x => x.slug === GOL);
  assert.equal(c.codigo, codigo); assert.equal(c.estado, "senado");
  // Y ahora sí se puede anular la seña, y liberar el auto.
  const a = await api("POST", "/api/documentos/recibo-sena/0001-00000124/anular", { motivo: "Desistió", liberarAuto: true });
  assert.equal(a.status, 200, a.text); assert.equal(a.json.liberado, true);
  assert.equal(leerCars().find(x => x.slug === GOL).estado, "disponible");
});

// ── Copias fijas ─────────────────────────────────────────────────────────────
test("los recibos de seña generados antes de este cambio se reimprimen igual que antes", async () => {
  const r = await api("GET", "/api/documentos/recibo-sena/" + VIEJO);
  assert.equal(r.status, 200);
  assert.equal(r.text, htmlViejo);
  assert.ok(r.text.includes("logo-escudo") || r.text.includes("data:image/png;base64,AAAA"), "conserva el logo viejo");
  assert.ok(!r.text.includes('class="franja"'), "no se le pone la plantilla nueva");
});

test("un documento generado no cambia si después se edita el auto o la empresa", async () => {
  const antes = (await api("GET", "/api/documentos/recibo-sena/0001-00000124")).text;
  const etios = (await api("GET", "/api/cars")).json.find(c => c.slug === ETIOS);
  const senaEtios = (await api("GET", "/api/documentos?auto=" + ETIOS)).json.documentos[0];
  const antesEtios = (await api("GET", "/api/documentos/recibo-sena/" + senaEtios.numero)).text;
  assert.equal((await api("PUT", "/api/cars/" + ETIOS, { ...etios, model: "Etios Cross", dominio: "AA111BB", precio_moneda: "$", precio_monto: "1", photos: [], cover: "" })).status, 200);
  const emp = (await api("GET", "/api/empresa")).json;
  assert.equal((await api("PUT", "/api/empresa", { datos: { ...emp.datos, empresa_razon_social: "OTRA RAZÓN S.A.", empresa_instagram: "@otra" } })).status, 200);
  assert.equal((await api("GET", "/api/empresa")).json.datos.empresa_instagram, "otra", "el @ se saca solo");
  assert.equal((await api("GET", "/api/documentos/recibo-sena/" + senaEtios.numero)).text, antesEtios);
  assert.ok((await api("GET", "/api/documentos/recibo-sena/0001-00000124")).text.startsWith(antes.slice(0, 2000)));
});

test("datos de la empresa: los dos logos se pueden cambiar y volver al original", async () => {
  const emp = (await api("GET", "/api/empresa")).json;
  assert.deepEqual(Object.keys(emp.logos), ["grupo", "marca", "firma"]);
  assert.equal(emp.logos.firma.src, null, "la firma no tiene una por defecto");
  assert.equal(emp.logos.grupo.propio, false);
  assert.ok("recibo-venta" in emp.numeracion && "recibo-sena" in emp.numeracion);
  assert.ok(!("entrega" in emp.numeracion), "la entrega tiene numeración interna, no se configura");
  const png = "data:image/png;base64," + fs.readFileSync(path.join(RAIZ, "img", "logo.png")).toString("base64");
  let r = await api("PUT", "/api/empresa", { datos: emp.datos, logos: { marca: { data: png } } });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.logos.marca.propio, true);
  r = await api("PUT", "/api/empresa", { datos: emp.datos, logos: { marca: "defecto" } });
  assert.equal(r.json.logos.marca.propio, false);
});

test("firma de la agencia: sale estampada con su aclaración en la línea de la agencia; la garantía no cambia", async () => {
  const emp = (await api("GET", "/api/empresa")).json;
  const png = "data:image/png;base64," + fs.readFileSync(path.join(RAIZ, "img", "logo.png")).toString("base64");
  let r = await api("PUT", "/api/empresa", { datos: { ...emp.datos, firma_aclaracion: "Ana Gómez, socia gerente" }, logos: { firma: { data: png } } });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.logos.firma.propio, true); assert.match(r.json.logos.firma.src, /^data:image\/png;base64,/);
  const c = await nuevoAuto("firma", "AF123GH");
  const previa = (await api("POST", "/api/documentos/recibo-sena/vista-previa", sena(c.slug))).json;
  assert.deepEqual(previa.errores, [], JSON.stringify(previa.errores));
  assert.equal((previa.html.match(/class="firma-img"/g) || []).length, 1, "la vista previa (el original) sale firmada");
  assert.equal((previa.html.match(/Aclaración: Ana Gómez, socia gerente/g) || []).length, 1);
  assert.match(previa.html, /Firma del comprador<\/b><br>Aclaración:<br>DNI:/, "la línea del comprador queda en blanco");
  // Sin firma cargada vuelve a salir en blanco; la aclaración se puede dejar vacía.
  r = await api("PUT", "/api/empresa", { datos: { ...emp.datos, firma_aclaracion: "" }, logos: { firma: "defecto" } });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.logos.firma.src, null);
  assert.ok(!(await api("POST", "/api/documentos/recibo-sena/vista-previa", sena(c.slug))).json.html.includes("firma-img"));
  // Una hoja sin línea de la agencia (la garantía) queda igual.
  const garantia = '<div class="firma"><b>Firma y aclaración del comprador</b><br>Aclaración: X</div>';
  assert.equal(estamparFirma(garantia, { src: png, empresa_razon_social: "ARMAR GROUP S.R.L.", firma_aclaracion: "Ana" }), garantia);
});

test("códigos públicos: el siguiente disponible y nunca el de un auto eliminado", async () => {
  const ultimo = priv("codigos.json").ultimo;
  const a = await nuevoAuto("codigo-a");
  assert.equal(a.codigo, ultimo + 1);
  assert.equal((await api("DELETE", "/api/cars/" + a.slug)).status, 200);
  const b = await nuevoAuto("codigo-b");
  assert.equal(b.codigo, ultimo + 2);
  const vendido = priv("vendidos.json")[0];
  assert.equal((await api("DELETE", "/api/cars/" + vendido.slug)).status, 400, "un auto vendido no se elimina");
});

// ── Privacidad ───────────────────────────────────────────────────────────────
// ── Inicio del panel y link propio de cada auto ──────────────────────────────
test("inicio: transferencias de la semana, garantías por vencer y lo que falta completar", async () => {
  const hoy = ahoraArgentina().iso;
  const conTel = { ...LUCIA, telefono: "11 5555-0000" };
  const a = await nuevoAuto("inicio-a", "AG100AA"), b = await nuevoAuto("inicio-b", "AG200AA");
  // a: seña con la transferencia en 2 días. b: vendido y entregado hace 80 días (la garantía vence en 10).
  let r = await api("POST", "/api/documentos/recibo-sena", sena(a.slug, { comprador: conTel, operacion: { ...sena().operacion, fecha_transferencia: sumarDias(hoy, 2) } }));
  assert.equal(r.status, 201, r.text);
  assert.equal((await api("POST", "/api/documentos/recibo-venta", venta(b.slug, conTel))).status, 201);
  const p = (await api("GET", "/api/documentos/entrega/prellenado?auto=" + b.slug)).json;
  r = await api("POST", "/api/documentos/entrega", { auto: b.slug, comprador: { ...p.comprador, provincia: "Buenos Aires" }, operacion: { ...p.operacion, fecha_entrega: sumarDias(hoy, -80) } });
  assert.equal(r.status, 201, r.text);

  const ini = (await api("GET", "/api/inicio")).json;
  assert.equal(ini.hoy, hoy);
  const t = ini.transferencias.find(s => s.auto.slug === a.slug);
  assert.ok(t, "la transferencia en 2 días está en la semana");
  assert.deepEqual([t.transferencia, t.saldo, t.moneda, t.comprador.telefono], [sumarDias(hoy, 2), 4800, "US$", "11 5555-0000"]);
  assert.ok(ini.transferencias.every(s => s.transferencia <= sumarDias(hoy, 7)), "solo las de los próximos 7 días (y atrasadas)");
  const g = ini.garantias.find(x => x.slug === b.slug);
  assert.deepEqual([g.hasta, g.comprador.nombre, g.comprador.telefono], [sumarDias(hoy, 10), "Lucía Fernández", "11 5555-0000"]);
  assert.ok(ini.garantiasPorVencer >= 1);
  assert.deepEqual(ini.garantias.map(x => x.hasta), [...ini.garantias.map(x => x.hasta)].sort(), "la que vence primero, arriba");
  const inc = ini.incompletos.find(c => c.slug === a.slug);
  assert.ok(inc.falta.includes("precio") && inc.falta.some(f => f.startsWith("fotos")));
  assert.ok(!ini.incompletos.some(c => c.slug === b.slug), "un auto vendido ya no está en publicaciones");
  for (const k of ["publicados", "reservados", "pausados", "vendidosMes"]) assert.equal(typeof ini.numeros[k], "number");
  assert.ok(ini.numeros.vendidosMes >= 1);
  assert.equal((await cliente(srv.base)("GET", "/api/inicio")).status, 401, "sin sesión no se ve");
});

test("link propio de cada auto: vista previa con foto y nombre, y el precio solo si se publica", async () => {
  const r = await api("POST", "/api/cars", { brand: "Peugeot", model: "208", ver: "1.6 Allure", year: 2019, km: 50000, fuel: "Nafta", box: "Manual", color: "", body: "",
    hl: [], photos: [{ data: JPG }], cover: { index: 0 }, dominio: "AY100AA", precio_moneda: "$", precio_monto: "9876543" });
  assert.equal(r.status, 201, r.text);
  const car = r.json;
  const pagina = async ruta => { const x = await fetch(srv.base + ruta); return { status: x.status, html: await x.text() }; };
  const { status, html } = await pagina("/auto/" + car.slug);
  assert.equal(status, 200);
  const meta = html.slice(0, html.indexOf("<style>"));
  assert.match(meta, /<base href="\/">/, "las fotos y los datos se piden desde la raíz");
  assert.match(meta, /<meta property="og:title" content="Peugeot 208 1\.6 Allure 2019">/);
  assert.match(meta, /<meta property="og:description" content="2019 · 50\.000 km · Manual · \$ 9\.876\.543">/);
  assert.ok(meta.includes(`<meta property="og:image" content="${srv.base.replace("127.0.0.1", "127.0.0.1")}/img/${car.slug}/${car.cover}">`), "la foto con dirección completa");
  assert.ok(meta.includes(`<meta property="og:url" content="${srv.base}/auto/${car.slug}">`));
  // Con "Mostrar el precio en la web" destildado, la vista previa invita a consultarlo y no lo muestra.
  const sinPub = await api("PUT", "/api/cars/" + car.slug, { ...car, precio_moneda: "$", precio_monto: "9876543", publicar_precio: false });
  assert.equal(sinPub.status, 200, sinPub.text); assert.equal(sinPub.json.publicarPrecio, false);
  const oculto = (await pagina("/auto/" + car.slug)).html;
  assert.match(oculto, /og:description" content="2019 · 50\.000 km · Manual · Consultá el precio por WhatsApp"/);
  assert.ok(!/9[.]?876[.]?543/.test(oculto), "no lleva el precio");
  assert.ok(!(await (await fetch(srv.base + "/data/cars.js")).text()).includes("9876543"), "ni en data/cars.js");
  assert.ok(html.includes('<script src="data/cars.js"></script>'), "es la misma página de siempre");
  // Un auto que no existe, o pausado: la página normal, sin vista previa del auto.
  const nada = await pagina("/auto/no-existe-2020");
  assert.equal(nada.status, 200); assert.ok(!nada.html.includes("og:title"));
  assert.equal((await api("POST", `/api/cars/${car.slug}/visible`, { visible: false })).status, 200);
  assert.ok(!(await pagina("/auto/" + car.slug)).html.includes("og:title"), "un auto pausado no se muestra");
  assert.equal((await crudo(srv.puerto, "/auto/../server.js")).status, 404);
  assert.equal((await crudo(srv.puerto, "/auto/<script>")).status, 404);
});

// ── Usuarios y permisos ──────────────────────────────────────────────────────
test("usuarios: el primer administrador se crea solo y la clave se guarda cifrada", async () => {
  const s = (await api("GET", "/api/session")).json;
  assert.equal(s.usuario.usuario, "admin");
  assert.equal(s.usuario.permisos.length, 8, "el primero tiene todos los permisos");
  const archivo = fs.readFileSync(path.join(PRIV, "usuarios.json"), "utf8");
  assert.ok(!archivo.includes("masiv-1365"), "la clave no se guarda");
  assert.match(archivo, /"clave": "scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}"/);
  assert.ok(!(await api("GET", "/api/usuarios")).text.includes("scrypt"), "la API nunca devuelve el hash");
});

test("usuarios: crear con permisos, editarlos, desactivar y cambiar claves; cada acción pide su permiso", async () => {
  // Crear un vendedor (sin anular, eliminar, configuración ni usuarios).
  const nuevo = { nombre: "Juan Pérez", usuario: "Juan.Perez", clave: "clave-segura-1", permisos: ["publicaciones", "documentos", "permutas"] };
  let r = await api("POST", "/api/usuarios", nuevo);
  assert.equal(r.status, 201, r.text);
  const juanId = r.json.id;
  assert.equal(r.json.usuario, "juan.perez");
  assert.equal((await api("POST", "/api/usuarios", nuevo)).status, 400, "no se repite el usuario");
  assert.match((await api("POST", "/api/usuarios", { ...nuevo, usuario: "otro", clave: "corta" })).json.error, /al menos 8/);
  assert.match((await api("POST", "/api/usuarios", { ...nuevo, usuario: "con espacio" })).json.error, /sin espacios/);

  const juan = cliente(srv.base);
  r = await juan("POST", "/api/login", { user: "juan.perez", pass: "clave-segura-1" });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.usuario.permisos, ["publicaciones", "documentos", "permutas"]);

  // Lo que puede: ver, cargar autos y generar documentos (queda quién lo generó).
  assert.equal((await juan("GET", "/api/cars")).status, 200);
  r = await juan("POST", "/api/cars", { brand: "Fiat", model: "Cronos", ver: "1.3", year: 2021, km: 30000, fuel: "Nafta", box: "Manual", color: "", body: "", hl: [], photos: [], cover: null, dominio: "AH100AA" });
  assert.equal(r.status, 201, r.text);
  const cronos = r.json.slug;
  r = await juan("POST", "/api/documentos/recibo-sena", sena(cronos));
  assert.equal(r.status, 201, r.text);
  assert.deepEqual(r.json.creadoPor, { id: juanId, nombre: "Juan Pérez" });
  const numero = r.json.numero;
  assert.equal((await api("GET", "/api/documentos?auto=" + cronos)).json.documentos[0].creadoPor.nombre, "Juan Pérez");

  // Lo que no puede: anular, eliminar, configuración y usuarios.
  const prohibido = async (m, ruta, body, re) => { const x = await juan(m, ruta, body); assert.equal(x.status, 403, `${m} ${ruta}`); assert.match(x.json.error, re); };
  await prohibido("POST", `/api/documentos/recibo-sena/${numero}/anular`, { motivo: "x" }, /permiso para anular/);
  await prohibido("DELETE", "/api/cars/" + cronos, undefined, /permiso para eliminar/);
  await prohibido("PUT", "/api/empresa", { datos: {} }, /configuración/);
  await prohibido("PUT", "/api/config", { whatsapp: "1122223333" }, /configuración/);
  await prohibido("GET", "/api/usuarios", undefined, /usuarios/);
  await prohibido("POST", "/api/usuarios", nuevo, /usuarios/);

  // Los permisos se editan después: con "anular", ya puede (en la misma sesión), y queda quién anuló.
  r = await api("PUT", `/api/usuarios/${juanId}`, { permisos: ["publicaciones", "documentos", "permutas", "anular"] });
  assert.equal(r.status, 200, r.text);
  r = await juan("POST", `/api/documentos/recibo-sena/${numero}/anular`, { motivo: "Prueba", liberarAuto: true });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.doc.anulacion.por, { id: juanId, nombre: "Juan Pérez" });

  // Cambiar su propia clave: pide la actual.
  assert.match((await juan("POST", "/api/mi-clave", { actual: "mal", nueva: "otra-clave-22" })).json.error, /clave actual/);
  assert.equal((await juan("POST", "/api/mi-clave", { actual: "clave-segura-1", nueva: "otra-clave-22" })).status, 200);
  assert.equal((await juan("GET", "/api/cars")).status, 200, "su sesión sigue abierta");

  // Desactivarlo le corta el acceso enseguida, y no puede volver a entrar.
  assert.equal((await api("PUT", `/api/usuarios/${juanId}`, { activo: false })).status, 200);
  assert.equal((await juan("GET", "/api/cars")).status, 401);
  assert.equal((await cliente(srv.base)("POST", "/api/login", { user: "juan.perez", pass: "otra-clave-22" })).status, 401);

  // El administrador lo reactiva y le pone otra clave: la anterior deja de servir.
  await api("PUT", `/api/usuarios/${juanId}`, { activo: true });
  assert.equal((await api("POST", `/api/usuarios/${juanId}/clave`, { clave: "nueva-clave-33" })).status, 200);
  assert.equal((await cliente(srv.base)("POST", "/api/login", { user: "juan.perez", pass: "otra-clave-22" })).status, 401);
  assert.equal((await cliente(srv.base)("POST", "/api/login", { user: "juan.perez", pass: "nueva-clave-33" })).status, 200);
});

test("crédito: apto con situación 1 o 2, no apto con 3 o sin deudas; no se guarda nada y pide permiso", async () => {
  // Apto: el DNI se convierte en los dos CUIL posibles; uno figura.
  let r = await api("POST", "/api/credito", { documento: "31.222.333" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.resultado, "apto");
  assert.deepEqual(r.json.consultados, ["20312223334", "27312223339"]);
  assert.equal(r.json.personas.length, 1);
  const p = r.json.personas[0];
  assert.equal(p.nombre, "PRUEBA JUAN");
  assert.equal(p.peorSituacion, 2);
  assert.equal(p.deudaTotal, 440000);
  assert.ok(pedidosBcra.includes("/Deudas/ChequesRechazados/20312223334"), "también busca cheques rechazados");

  // No apto: situación 3, con el motivo.
  r = await api("POST", "/api/credito", { documento: "25111222" });
  assert.equal(r.json.resultado, "no-apto");
  assert.match(r.json.personas[0].motivos[0], /Situación 3 \(riesgo medio\) en FINANCIERA DE PRUEBA, 75 días de atraso/);

  // Sin historial: no figura en ningún lado. No se descarta: el BCRA no informa sueldos ni cuentas.
  r = await api("POST", "/api/credito", { documento: "40111222" });
  assert.equal(r.json.resultado, "sin-historial");
  assert.equal(r.json.personas.length, 0);
  assert.match(r.json.motivos[0], /ni hoy ni en los últimos 24 meses/);
  assert.match(r.json.guia, /recibo de sueldo/);
  // Sin deudas hoy pero con historial: muestra el nombre y avisa la situación mala de hace meses.
  r = await api("POST", "/api/credito", { documento: "35666777" });
  assert.equal(r.json.resultado, "sin-historial");
  assert.equal(r.json.personas[0].nombre, "PRUEBA PEDRO");
  assert.match(r.json.personas[0].motivos[0], /ya las canceló/);
  assert.ok(r.json.personas[0].avisos.some(a => /situación 3 en TARJETA DE PRUEBA/.test(a)), r.text);
  // Con CUIL busca solo ese.
  r = await api("POST", "/api/credito", { documento: "20-31222333-4" });
  assert.deepEqual(r.json.consultados, ["20312223334"]);

  // Errores: documento mal escrito y BCRA caído (sin veredicto).
  assert.match((await api("POST", "/api/credito", { documento: "123" })).json.error, /7 u 8 números/);
  r = await api("POST", "/api/credito", { documento: "99999999" });
  assert.equal(r.status, 502);
  assert.match(r.json.error, /BCRA no respondió bien/);

  // No queda guardado en ningún lado.
  const todo = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? todo(path.join(d, e.name)) : [path.join(d, e.name)]);
  for (const f of todo(DATOS)) for (const buscado of ["31222333", "PRUEBA JUAN", "FINANCIERA DE PRUEBA"])
    assert.ok(!fs.readFileSync(f, "utf8").includes(buscado), `${f} contiene ${buscado}`);

  // Sin el permiso, no se puede consultar.
  await api("POST", "/api/usuarios", { nombre: "Sin Crédito", usuario: "sincredito", clave: "clave-segura-9", permisos: ["publicaciones"] });
  const otro = cliente(srv.base);
  await otro("POST", "/api/login", { user: "sincredito", pass: "clave-segura-9" });
  r = await otro("POST", "/api/credito", { documento: "31222333" });
  assert.equal(r.status, 403);
  assert.match(r.json.error, /consultar crédito/);
});

test("mercado libre: configurar pide permiso; el estado nunca trae el Client Secret; pide sesión", async () => {
  assert.equal((await cliente(srv.base)("GET", "/api/ml")).status, 401);
  let r = await api("GET", "/api/ml");
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.conectada, false);
  const secreto = "SecretoDePruebaDelServidor123";
  r = await api("PUT", "/api/ml/app", { clientId: "585640150361432", clientSecret: secreto, redirectUri: "https://github.com/agusgazza/atajo" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.lista, true);
  assert.ok(!r.text.includes(secreto));
  assert.ok(!(await api("GET", "/api/ml")).text.includes(secreto));
  assert.equal(priv("mercadolibre.json").app.clientSecret, secreto, "se guarda en data/privado");
  r = await api("POST", "/api/ml/autorizar");
  assert.match(r.json.url, /client_id=585640150361432/);
  assert.equal((await api("POST", "/api/ml/conectar", { link: "https://github.com/agusgazza/atajo?code=TG-1&state=otro" })).status, 400);
  assert.equal((await crudo(srv.puerto, "/data/privado/mercadolibre.json")).status, 404, "no se sirve por URL");
  // Un usuario sin el permiso de Configuración ve el estado pero no puede cambiar nada.
  await api("POST", "/api/usuarios", { nombre: "Sin Config", usuario: "sin.config", clave: "clave-segura-9", permisos: ["publicaciones"] });
  const otro = cliente(srv.base);
  await otro("POST", "/api/login", { user: "sin.config", pass: "clave-segura-9" });
  assert.equal((await otro("GET", "/api/ml")).status, 200);
  for (const [m, ruta] of [["PUT", "/api/ml/app"], ["POST", "/api/ml/autorizar"], ["POST", "/api/ml/conectar"], ["POST", "/api/ml/desconectar"]])
    assert.equal((await otro(m, ruta, {})).status, 403, ruta);
});

test("usuarios: siempre queda alguien que pueda administrar usuarios", async () => {
  const { usuarios: lista, yo } = (await api("GET", "/api/usuarios")).json;
  const admin = lista.find(u => u.id === yo);
  assert.match((await api("PUT", `/api/usuarios/${admin.id}`, { activo: false })).json.error, /propio usuario/);
  const sinUsuarios = admin.permisos.filter(p => p !== "usuarios");
  assert.match((await api("PUT", `/api/usuarios/${admin.id}`, { permisos: sinUsuarios })).json.error, /al menos un usuario activo con el permiso de Usuarios/);
  assert.equal((await api("GET", "/api/usuarios")).status, 200, "sigue siendo administrador");
});

test("carpeta del auto: papeles y firmados se guardan en privado, se ven con sesión y no se borran del todo", async () => {
  const PDF = Buffer.from("%PDF-1.4\n% papel de prueba\n%%EOF\n");
  const c = await nuevoAuto("carpeta");
  // Un papel: título del automotor, en PDF.
  let r = await api("POST", `/api/carpetas/${c.slug}?tipo=titulo&nombre=titulo%20escaneado&descripcion=Original`, PDF);
  assert.equal(r.status, 201, r.text);
  const papel = r.json;
  assert.equal(papel.tipoNombre, "Título del automotor"); assert.equal(papel.mime, "application/pdf"); assert.equal(papel.subido.por.nombre, "Administrador");
  assert.ok(fs.existsSync(path.join(PRIV, "carpetas", c.slug, papel.archivo)), "queda en data/privado/carpetas/<auto>/");
  // Se ve con sesión, como PDF y con su nombre; sin sesión, no.
  r = await api("GET", `/api/carpetas/${c.slug}/${papel.id}`);
  assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), "application/pdf"); assert.match(r.headers.get("content-disposition"), /inline; filename="titulo escaneado\.pdf"/);
  assert.equal(r.text, PDF.toString());
  assert.equal((await cliente(srv.base)("GET", `/api/carpetas/${c.slug}/${papel.id}`)).status, 401);
  assert.equal((await crudo(srv.puerto, `/data/privado/carpetas/${c.slug}/${papel.archivo}`)).status, 404);
  // Solo PDF o fotos, y el auto tiene que existir.
  assert.match((await api("POST", `/api/carpetas/${c.slug}?tipo=otro`, Buffer.from("<html><script>alert(1)</script>"))).json.error, /Solo se pueden guardar PDF o fotos/);
  assert.equal((await api("POST", "/api/carpetas/no-existe-2020?tipo=otro", PDF)).status, 404);
  // La lista del panel cuenta los papeles, y un auto con papeles no se puede eliminar.
  assert.equal((await api("GET", "/api/cars")).json.find(x => x.slug === c.slug).papeles, 1);
  assert.match((await api("DELETE", "/api/cars/" + c.slug)).json.error, /tiene papeles en su carpeta/);
  // Eliminar: sale de la carpeta pero el archivo queda en eliminados/.
  r = await api("DELETE", `/api/carpetas/${c.slug}/${papel.id}`);
  assert.equal(r.status, 200, r.text); assert.equal(r.json.eliminado.por.nombre, "Administrador");
  assert.equal((await api("GET", "/api/carpetas/" + c.slug)).json.archivos.length, 0);
  assert.ok(fs.existsSync(path.join(PRIV, "carpetas", c.slug, "eliminados", papel.archivo)));
  assert.equal((await api("GET", `/api/carpetas/${c.slug}/${papel.id}`)).status, 404);
  // Firmado de un documento: lo pide Inicio hasta que se sube, y solo vale un documento de ese auto.
  const doc = (await api("GET", "/api/documentos")).json.documentos.find(d => d.estado !== "anulado" && leerCars().concat(priv("vendidos.json")).some(x => x.slug === d.slug));
  assert.ok(doc, "hay un documento vigente");
  const falta = () => (api("GET", "/api/inicio")).then(x => x.json.sinFirmar.some(f => f.slug === doc.slug && f.documento.includes(doc.nombre)));
  assert.ok(await falta(), "Inicio avisa que falta el firmado");
  assert.match((await api("POST", `/api/carpetas/${c.slug}?doc_tipo=${doc.tipo}&doc_numero=${doc.numero}`, PDF)).json.error, /no es de este auto/);
  r = await api("POST", `/api/carpetas/${doc.slug}?doc_tipo=${doc.tipo}&doc_numero=${doc.numero}`, PDF);
  assert.equal(r.status, 201, r.text); assert.equal(r.json.tipo, "firmado"); assert.equal(r.json.documento.numero, doc.numero);
  assert.ok(!(await falta()), "con el firmado ya no lo pide");
  // Ver es para todos; subir y eliminar piden el permiso de Documentos.
  assert.equal((await api("POST", "/api/usuarios", { nombre: "Solo Ver", usuario: "solo.ver", clave: "clave-segura-2", permisos: [] })).status, 201);
  const ver = cliente(srv.base);
  assert.equal((await ver("POST", "/api/login", { user: "solo.ver", pass: "clave-segura-2" })).status, 200);
  assert.equal((await ver("GET", "/api/carpetas/" + doc.slug)).status, 200);
  assert.equal((await ver("POST", `/api/carpetas/${doc.slug}?tipo=otro`, PDF)).status, 403);
  assert.equal((await ver("DELETE", `/api/carpetas/${doc.slug}/${r.json.id}`)).status, 403);
});

test("checklist de papeles: faltantes, vencimientos, corregir un papel y «no corresponde»", async () => {
  const PDF = Buffer.from("%PDF-1.4\n% papel de prueba\n%%EOF\n");
  const c = await nuevoAuto("checklist");
  const hoy = ahoraArgentina().iso;
  let ck = (await api("GET", "/api/carpetas/" + c.slug)).json.checklist;
  assert.deepEqual(ck.items.map(i => i.tipo), ["titulo", "cedula", "08", "verificacion", "informe-dominio", "libre-deuda", "vtv", "dni-titular"]);
  assert.ok(ck.items.every(i => i.estado === "falta")); assert.equal(ck.faltan.length, 8);
  // Título: cargado. Verificación ya vencida; VTV por vencer; libre deuda vigente; informe sin fecha.
  assert.equal((await api("POST", `/api/carpetas/${c.slug}?tipo=titulo`, PDF)).status, 201);
  let r = await api("POST", `/api/carpetas/${c.slug}?tipo=verificacion&vence=${sumarDias(hoy, -2)}`, PDF);
  assert.equal(r.status, 201, r.text); assert.equal(r.json.vence, sumarDias(hoy, -2));
  await api("POST", `/api/carpetas/${c.slug}?tipo=vtv&vence=${sumarDias(hoy, 10)}`, PDF);
  await api("POST", `/api/carpetas/${c.slug}?tipo=libre-deuda&vence=${sumarDias(hoy, 90)}`, PDF);
  const informe = (await api("POST", `/api/carpetas/${c.slug}?tipo=informe-dominio`, PDF)).json;
  // Un papel sin vencimiento no guarda fecha, y la fecha tiene que ser válida.
  assert.equal((await api("POST", `/api/carpetas/${c.slug}?tipo=otro&vence=2027-01-01`, PDF)).json.vence, null);
  assert.match((await api("POST", `/api/carpetas/${c.slug}?tipo=vtv&vence=2027-02-30`, PDF)).json.error, /fecha de vencimiento no es válida/);
  ck = (await api("GET", "/api/carpetas/" + c.slug)).json.checklist;
  const estado = t => ck.items.find(i => i.tipo === t);
  assert.equal(estado("titulo").estado, "ok");
  assert.equal(estado("verificacion").estado, "vencido");
  assert.equal(estado("vtv").estado, "por-vencer");
  assert.equal(estado("libre-deuda").estado, "ok");
  assert.equal(estado("informe-dominio").estado, "ok"); assert.equal(estado("informe-dominio").sinFecha, true);
  assert.deepEqual(ck.faltan, ["Cédula (verde o azul)", "Formulario 08", "DNI del titular"]);
  assert.equal(ck.vencidos, 1); assert.equal(ck.porVencer, 1);
  // Una verificación nueva (renovada) deja de estar vencida: vale la que vence más tarde.
  await api("POST", `/api/carpetas/${c.slug}?tipo=verificacion&vence=${sumarDias(hoy, 120)}`, PDF);
  assert.equal((await api("GET", "/api/carpetas/" + c.slug)).json.checklist.items.find(i => i.tipo === "verificacion").estado, "ok");
  // Corregir un papel: lo que se subió como "otro" pasa a ser la cédula; la fecha del informe se carga después.
  const otro = (await api("POST", `/api/carpetas/${c.slug}?tipo=otro&descripcion=foto`, PDF)).json;
  r = await api("PUT", `/api/carpetas/${c.slug}/${otro.id}`, { tipo: "cedula", descripcion: "Cédula verde" });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.tipoNombre, "Cédula (verde o azul)"); assert.equal(r.json.editado.por.nombre, "Administrador");
  r = await api("PUT", `/api/carpetas/${c.slug}/${informe.id}`, { vence: sumarDias(hoy, 5) });
  assert.equal(r.json.vence, sumarDias(hoy, 5)); assert.equal(r.json.tipo, "informe-dominio");
  assert.match((await api("PUT", `/api/carpetas/${c.slug}/${informe.id}`, { tipo: "firmado" })).json.error, /Elegí qué papel es/);
  // "No corresponde": deja de faltar, y se puede deshacer.
  r = await api("PUT", `/api/carpetas/${c.slug}/checklist/dni-titular`, { noCorresponde: true });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.items.find(i => i.tipo === "dni-titular").estado, "no-corresponde");
  assert.deepEqual(r.json.faltan, ["Formulario 08"]);
  assert.equal((await api("PUT", `/api/carpetas/${c.slug}/checklist/seguro`, { noCorresponde: true })).status, 404, "solo los del checklist");
  // Documentación e Inicio muestran los faltantes y los vencimientos (VTV e informe, por vencer).
  const dc = (await api("GET", "/api/documentacion")).json.find(a => a.slug === c.slug);
  assert.deepEqual(dc.papeles, { faltan: 1, vencidos: 0, porVencer: 2 });
  const ini = (await api("GET", "/api/inicio")).json.papeles;
  assert.deepEqual(ini.vencen.filter(v => v.slug === c.slug).map(v => [v.papel, v.estado]), [["Informe de dominio", "por-vencer"], ["VTV", "por-vencer"]]);
  assert.ok(ini.conFaltantes >= 1);
  r = await api("PUT", `/api/carpetas/${c.slug}/checklist/dni-titular`, { noCorresponde: false });
  assert.equal(r.json.items.find(i => i.tipo === "dni-titular").estado, "falta");
  // Sin el permiso de Documentos no se corrige ni se marca nada.
  const ver = cliente(srv.base);
  assert.equal((await ver("POST", "/api/login", { user: "solo.ver", pass: "clave-segura-2" })).status, 200);
  assert.equal((await ver("PUT", `/api/carpetas/${c.slug}/${informe.id}`, { vence: "" })).status, 403);
  assert.equal((await ver("PUT", `/api/carpetas/${c.slug}/checklist/08`, { noCorresponde: true })).status, 403);
  assert.equal((await ver("POST", `/api/carpetas/${c.slug}/movil`, {})).status, 403);
});

test("subir desde el celular: link de 30 minutos, solo para subir papeles a ese auto", async () => {
  const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("foto de prueba")]);
  const c = await nuevoAuto("celular");
  assert.equal((await cliente(srv.base)("POST", `/api/carpetas/${c.slug}/movil`, {})).status, 401);
  let r = await api("POST", `/api/carpetas/${c.slug}/movil`, {});
  if (r.status === 503) return; // la PC de pruebas no tiene red: no hay dirección para el celular
  assert.equal(r.status, 201, r.text);
  const { token, puerto, url } = r.json;
  assert.match(token, /^[a-f0-9]{32}$/); assert.ok(url.endsWith("/m/" + token)); assert.match(r.json.svg, /^<svg /);
  assert.ok(Date.parse(r.json.vence) - Date.now() > 29 * 60 * 1000);
  const cel = (ruta, opciones) => fetch(`http://127.0.0.1:${puerto}${ruta}`, opciones);
  // La página y la información del auto (sin sesión: el link es la llave).
  let p = await cel("/m/" + token);
  assert.equal(p.status, 200); assert.match(p.headers.get("content-security-policy"), /script-src 'nonce-/);
  assert.match(await p.text(), /Subir papeles/);
  p = await cel("/api/movil/" + token);
  const info = await p.json();
  assert.equal(info.auto, "Fiat Uno celular 1.4 2010"); assert.ok(info.dominio);
  assert.ok(!info.tipos.some(t => t.id === "firmado")); assert.equal(info.checklist.length, 8);
  // Subir: queda en la carpeta del auto, a nombre de quien generó el link.
  p = await cel(`/api/movil/${token}?tipo=vtv&vence=2030-05-01&nombre=foto`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: JPG });
  assert.equal(p.status, 201); const sub = await p.json();
  assert.equal(sub.tipoNombre, "VTV"); assert.equal(sub.checklist.find(i => i.tipo === "vtv").estado, "ok");
  const carpeta = (await api("GET", "/api/carpetas/" + c.slug)).json;
  assert.equal(carpeta.archivos.length, 1); assert.equal(carpeta.archivos[0].subido.por.nombre, "Administrador (desde el celular)");
  assert.equal(carpeta.archivos[0].vence, "2030-05-01");
  // El puerto del celular no sirve nada más: ni el panel, ni la API, ni los papeles.
  for (const ruta of ["/", "/admin", "/api/cars", "/api/session", `/api/carpetas/${c.slug}`, `/api/carpetas/${c.slug}/${carpeta.archivos[0].id}`, "/data/cars.js"])
    assert.equal((await cel(ruta)).status, 404, ruta);
  // Un link inventado o de otro largo no sirve.
  assert.equal((await cel("/api/movil/" + "0".repeat(32))).status, 410);
  assert.equal((await cel("/api/movil/" + token.slice(1))).status, 404);
  // Desde otra página, no.
  p = await cel(`/api/movil/${token}?tipo=otro`, { method: "POST", headers: { "Content-Type": "image/jpeg", Origin: "http://otro-sitio.com" }, body: JPG });
  assert.equal(p.status, 403);
  // Si el auto se elimina o el usuario pierde el permiso, el link deja de servir.
  const ana = (await api("POST", "/api/usuarios", { nombre: "Ana Celular", usuario: "ana.cel", clave: "clave-segura-3", permisos: ["documentos"] })).json;
  const anaApi = cliente(srv.base);
  await anaApi("POST", "/api/login", { user: "ana.cel", pass: "clave-segura-3" });
  const t2 = (await anaApi("POST", `/api/carpetas/${c.slug}/movil`, {})).json.token;
  assert.equal((await cel("/api/movil/" + t2)).status, 200);
  await api("PUT", `/api/usuarios/${ana.id}`, { permisos: [] });
  assert.equal((await cel("/api/movil/" + t2)).status, 410);
  // El servidor principal también atiende el link (así funciona en un hosting).
  assert.equal((await fetch(`${srv.base}/api/movil/${token}`)).status, 200);
});

test("documentación: todos los autos (publicados y vendidos) con el resumen de su carpeta, para buscarlos; pide sesión", async () => {
  assert.equal((await cliente(srv.base)("GET", "/api/documentacion")).status, 401);
  const lista = (await api("GET", "/api/documentacion")).json;
  const publicados = (await api("GET", "/api/cars")).json, vendidos = priv("vendidos.json");
  assert.equal(lista.length, publicados.length + vendidos.length);
  assert.deepEqual(lista.slice(0, publicados.length).map(a => a.slug), publicados.map(c => c.slug), "primero los publicados, en el orden de la web");
  const v = lista.find(a => a.slug === vendidos[0].slug);
  assert.equal(v.estado, "vendido"); assert.equal(v.vendido, true); assert.ok(v.dominio, "con su patente");
  assert.ok(v.venta && v.venta.comprador, "vendido, con el comprador");
  assert.ok(v.numeros.includes(v.venta.numero), "se puede buscar por el número de recibo");
  assert.ok(v.compradores.some(c => /^\d{7,8}$/.test(c.dni)), "y por el DNI del comprador");
  assert.ok(v.documentos >= 1); assert.equal(typeof v.faltanFirmados, "number"); assert.equal(typeof v.archivos, "number");
  assert.equal(lista.find(a => a.slug === GOL).dominio, "AB123CD");
});

test("un auto con documentos no se puede eliminar, aunque estén anulados: se pausa", async () => {
  const c = await nuevoAuto("con-docs");
  let r = await api("POST", "/api/documentos/recibo-sena", sena(c.slug));
  assert.equal(r.status, 201, r.text);
  r = await api("POST", `/api/documentos/recibo-sena/${r.json.numero}/anular`, { motivo: "Prueba de anulación", liberarAuto: true });
  assert.equal(r.status, 200, r.text);
  r = await api("DELETE", "/api/cars/" + c.slug);
  assert.equal(r.status, 400); assert.match(r.json.error, /documentos generados/);
});

test("la web pública no expone patentes, compradores, autos vendidos ni precios que no se publican", async () => {
  const vendidos = priv("vendidos.json").map(v => v.slug);
  assert.ok(vendidos.length > 0);
  // Un auto con "Mostrar el precio en la web" destildado, y los autos vendidos: sus precios no aparecen en la web.
  const activo = (await api("GET", "/api/cars")).json.find(c => c.precio && c.precio.monto > 100000);
  assert.ok(activo, "hay un auto activo con precio");
  const r0 = await api("PUT", "/api/cars/" + activo.slug, { ...activo, precio_moneda: activo.precio.moneda, precio_monto: String(activo.precio.monto), publicar_precio: false });
  assert.equal(r0.status, 200, r0.text);
  const precios = [activo.slug, ...vendidos].map(s => (priv("autos.json")[s] || {}).precio).filter(p => p && p.monto > 100000);
  const ocultos = precios.flatMap(p => [String(p.monto), p.monto.toLocaleString("es-AR")]);
  const secretos = ["AB123CD", "AC456BD", "AE456FG", "AA111BB", ...ocultos, "30123456", "30.123.456",
    "28999888", "Lucía", "Pedro", "Siempre Viva", "San Juan", ...vendidos];
  for (const ruta of ["/", "/index.html", "/admin", "/admin.html", "/data/cars.js"]) {
    const r = await fetch(srv.base + ruta);
    assert.equal(r.status, 200, ruta);
    const t = await r.text();
    for (const s of secretos) assert.ok(!t.includes(s), `${ruta} contiene "${s}"`);
  }
  const publico = await (await fetch(srv.base + "/data/cars.js")).text();
  for (const campo of ['"price"', '"publicarPrecio"', '"dominio"', '"comprador"', '"entrega"', '"vendido"']) assert.ok(!publico.includes(campo), `cars.js tiene ${campo}`);
  for (const ruta of ["/data/privado/usuarios.json", "/data/privado/autos.json", "/data/privado/vendidos.json", "/data/privado/compradores.json", "/data/privado/", "/data/privado/documentos/entrega/0001-00000001.html",
    "/img/../data/privado/vendidos.json", "/img/..%2Fdata%2Fprivado%2Fautos.json", "/img/%2e%2e/data/privado/autos.json", "/data/papelera/", "/server.js", "/plantillas/garantia.html", "/lib/tipos/entrega.js"]) {
    assert.equal((await crudo(srv.puerto, ruta)).status, 404, ruta);
  }
  const anon = cliente(srv.base);
  for (const [m, ruta] of [["GET", "/api/cars"], ["GET", "/api/senas"], ["GET", "/api/localidades?q=tigre"], ["GET", "/api/usuarios"], ["POST", "/api/usuarios"], ["POST", "/api/credito"], ["POST", "/api/mi-clave"], ["GET", "/api/inicio"], ["POST", `/api/cars/${ETIOS}/visible`], ["GET", "/api/vendidos"], ["GET", "/api/garantias"], ["GET", "/api/empresa"], ["GET", "/api/documentos"], ["GET", "/api/documentos/tipos"],
    ["GET", "/api/compradores/30123456"], ["GET", "/api/documentos/recibo-sena/0001-00000124"], ["GET", "/api/documentos/recibo-venta/prellenado?auto=" + GOL],
    ["POST", "/api/documentos/recibo-venta"], ["POST", "/api/documentos/entrega/vista-previa"], ["POST", "/api/documentos/recibo-sena/0001-00000125/anular"]]) {
    const r = await anon(m, ruta, m === "POST" ? sena(GOL) : undefined);
    assert.equal(r.status, 401, `${m} ${ruta}`);
    for (const s of secretos) assert.ok(!r.text.includes(s), `${m} ${ruta} contiene "${s}"`);
  }
});

test("data/privado está en .gitignore y no hay nada privado en git", () => {
  for (const f of ["data/privado/usuarios.json", "data/privado/autos.json", "data/privado/vendidos.json", "data/privado/compradores.json", "data/privado/documentos/entrega/0001-00000001.html", "data/papelera/x.json"])
    execFileSync("git", ["check-ignore", "-q", f], { cwd: RAIZ }); // falla si no está ignorado
  assert.equal(execFileSync("git", ["ls-files", "data/privado"], { cwd: RAIZ, encoding: "utf8" }).trim(), "");
});

// ── PDF real (con el motor de impresión de Edge o Chrome, si está instalado) ──
const NAVEGADOR = [process.env["ProgramFiles(x86)"] + "\\Microsoft\\Edge\\Application\\msedge.exe", process.env.ProgramFiles + "\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(f => f && fs.existsSync(f));
test("PDF: los documentos de entrega salen en 3 páginas y el recibo con duplicado en 2", { skip: !NAVEGADOR && "no hay Edge ni Chrome instalado" }, async () => {
  const paginas = async (tipo, numero) => {
    const html = path.join(TMP, `${tipo}-${numero}.html`), pdf = html.replace(".html", ".pdf");
    fs.writeFileSync(html, (await api("GET", `/api/documentos/${tipo}/${numero}`)).text);
    execFileSync(NAVEGADOR, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${path.join(TMP, "perfil")}`, "--no-pdf-header-footer", `--print-to-pdf=${pdf}`, "file:///" + html.replace(/\\/g, "/")], { stdio: "ignore", timeout: 60000 });
    return (fs.readFileSync(pdf, "latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;
  };
  assert.equal(await paginas("entrega", entregaJourney.numero), 3);
  assert.equal(await paginas("recibo-sena", "0001-00000124"), 2);
  assert.equal(await paginas("recibo-venta", ventaJourney.numero), 1);
});

// ── Permutas ─────────────────────────────────────────────────────────────────
const JPG = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString("base64");
const PNG = "data:image/png;base64," + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]).toString("base64");
const permuta = (extra = {}) => ({
  vehiculo: { marca: "Peugeot", modelo: "208", version: "1.6 Allure", anio: 2018, km: "85.000", combustible: "Nafta", caja: "Manual", estado: "Muy bueno", duenos: "1", titular: "Sí", vtv: "Sí", detalles: "Service al día.\nCubiertas nuevas." },
  busca: { objetivo: "Permutarlo por otro", interes: "" },
  fotos: [JPG, PNG], ...extra,
});
// Un cliente sin sesión y con una IP de origen propia no existe en Node: cada prueba usa el mismo cliente anónimo.
let anon;
const enviarPermuta = async body => { anon ||= cliente(srv.base); return anon("POST", "/api/permutas", body); };

test("permutas: la web envía una consulta sin sesión y queda guardada en privado con sus fotos", async () => {
  const r = await enviarPermuta(permuta());
  assert.equal(r.status, 200, r.text);
  const dir = path.join(PRIV, "permutas", r.json.id);
  const c = JSON.parse(fs.readFileSync(path.join(dir, "consulta.json"), "utf8"));
  assert.equal(c.estado, "nueva");
  assert.equal(c.vehiculo.km, 85000);
  assert.equal(c.busca.objetivo, "Permutarlo por otro");
  assert.equal(c.vehiculo.detalles, "Service al día.\nCubiertas nuevas.");
  for (const campo of ["color", "estado", "duenos", "titular", "vtv"]) assert.equal(c.vehiculo[campo], undefined, `ya no se pide ni se guarda: ${campo}`);
  assert.deepEqual(c.fotos, ["foto-01.jpg", "foto-02.png"]);
  assert.ok(fs.existsSync(path.join(dir, "foto-02.png")));
  // No se puede ver por URL pública, ni las fotos ni la consulta.
  assert.equal((await crudo(srv.puerto, `/data/privado/permutas/${r.json.id}/consulta.json`)).status, 404);
  assert.equal((await anon("GET", "/api/permutas")).status, 401);
  assert.equal((await anon("GET", `/api/permutas/${r.json.id}/fotos/foto-01.jpg`)).status, 401);
});

test("permutas: sin datos personales; devuelve un código para encontrarla desde WhatsApp", async () => {
  const r = await enviarPermuta(permuta({ contacto: { nombre: "No se pide", telefono: "11 6000-1234", email: "x@example.com" } }));
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.codigo, /^[0-9A-F]{6}$/);
  assert.equal(r.json.codigo, r.json.id.slice(-6).toUpperCase());
  const c = JSON.parse(fs.readFileSync(path.join(PRIV, "permutas", r.json.id, "consulta.json"), "utf8"));
  assert.equal(c.codigo, r.json.codigo);
  assert.equal(c.contacto, undefined, "aunque la manden, no se guardan nombre, teléfono ni email");
  assert.ok(!JSON.stringify(c).includes("6000-1234"));
});

test("permutas: el auto del stock que le interesa se guarda por su código, solo si quiere permutar", async () => {
  const etios = leerCars().find(c => c.slug === ETIOS);
  const guardada = async busca => { const r = await api("POST", "/api/permutas", permuta({ busca })); assert.equal(r.status, 200, r.text);
    return JSON.parse(fs.readFileSync(path.join(PRIV, "permutas", r.json.id, "consulta.json"), "utf8")).busca; };
  assert.match((await guardada({ objetivo: "Permutarlo por otro", interes: String(etios.codigo) })).interes, new RegExp(`^Toyota Etios .*\\(código ${etios.codigo}\\)$`));
  assert.equal((await guardada({ objetivo: "Vendérselo a la agencia", interes: String(etios.codigo) })).interes, "", "si lo vende, no importa qué auto le interesa");
  assert.equal((await guardada({ objetivo: "Permutarlo por otro", interes: "99999" })).interes, "", "un código que no existe no se guarda");
  assert.equal((await guardada({ objetivo: "Permutarlo por otro", interes: "<script>" })).interes, "");
});

test("permutas: obligatorios (fotos, marca, modelo, año y km) y opciones cerradas", async () => {
  const casos = [
    [{ fotos: [] }, /al menos una foto/],
    [{ fotos: [JPG, "data:image/jpeg;base64,PGh0bWw+"] }, /no es una imagen/],
    [{ vehiculo: { ...permuta().vehiculo, marca: "" } }, /marca/],
    [{ vehiculo: { ...permuta().vehiculo, modelo: " " } }, /modelo/],
    [{ vehiculo: { ...permuta().vehiculo, anio: 1800 } }, /año/],
    [{ vehiculo: { ...permuta().vehiculo, km: "" } }, /kilometraje/],
  ];
  for (const [extra, msj] of casos) {
    const r = await api("POST", "/api/permutas", permuta(extra));
    assert.equal(r.status, 400, JSON.stringify(extra));
    assert.match(r.json.error, msj);
  }
  const r = await api("POST", "/api/permutas", permuta({ vehiculo: { ...permuta().vehiculo, combustible: "<script>", caja: "Robot" } }));
  const c = JSON.parse(fs.readFileSync(path.join(PRIV, "permutas", r.json.id, "consulta.json"), "utf8"));
  assert.equal(c.vehiculo.combustible, "");
  assert.equal(c.vehiculo.caja, "");
  const v = await api("POST", "/api/permutas", permuta({ busca: { objetivo: "Regalarlo" } }));
  assert.equal(JSON.parse(fs.readFileSync(path.join(PRIV, "permutas", v.json.id, "consulta.json"), "utf8")).busca.objetivo, "");
});

test("permutas: un robot que completa el campo trampa recibe ok pero no se guarda nada", async () => {
  const antes = (await api("GET", "/api/permutas")).json.length;
  const r = await api("POST", "/api/permutas", permuta({ sitio: "http://spam.example" }));
  assert.equal(r.status, 200);
  assert.equal((await api("GET", "/api/permutas")).json.length, antes);
});

test("permutas: el panel las lista (la más nueva primero), ve las fotos, cambia el estado y las elimina del todo", async () => {
  const lista = (await api("GET", "/api/permutas")).json;
  assert.ok(lista.length >= 2);
  assert.ok(lista[0].creado >= lista[1].creado);
  const { id } = lista[0];
  const f = await api("GET", `/api/permutas/${id}/fotos/foto-01.jpg`);
  assert.equal(f.status, 200);
  assert.equal(f.headers.get("content-type"), "image/jpeg");
  assert.equal((await api("GET", `/api/permutas/${id}/fotos/..%2Fconsulta.json`)).status, 404);
  assert.equal((await api("GET", `/api/permutas/../fotos/foto-01.jpg`)).status, 404);
  const u = await api("POST", `/api/permutas/${id}`, { estado: "contactado", nota: "Le ofrecimos la Duster." });
  assert.equal(u.json.estado, "contactado");
  assert.equal((await api("POST", `/api/permutas/${id}`, { estado: "inventado" })).status, 400);
  assert.equal((await api("POST", `/api/permutas/${id}/eliminar`)).status, 200);
  assert.ok(!(await api("GET", "/api/permutas")).json.some(c => c.id === id));
  assert.ok(!fs.existsSync(path.join(PRIV, "permutas", id)));
  assert.ok(!fs.existsSync(path.join(PRIV, "papelera")));
});

test("permutas: más de 5 consultas por hora desde la misma conexión se frenan", async () => {
  let ultimo;
  for (let i = 0; i < 6; i++) ultimo = await enviarPermuta(permuta());
  assert.equal(ultimo.status, 429);
});

// ── WhatsApp de la web ───────────────────────────────────────────────────────
test("WhatsApp: el panel lo configura (se acomoda el formato) y la web lo lee de data/config.js", async () => {
  assert.equal((await cliente(srv.base)("PUT", "/api/config", { whatsapp: "11 2222-3333" })).status, 401);
  const def = await crudo(srv.puerto, "/data/config.js");
  assert.equal(def.status, 200);
  assert.match(def.text, /"whatsapp":"5491139195883"/);
  for (const [entrada, esperado] of [["011 15 2222-3333", "5491122223333"], ["+54 9 351 444-1234", "5493514441234"], ["2944 15 12-3456", "5492944123456"]]) {
    const r = await api("PUT", "/api/config", { whatsapp: entrada });
    assert.equal(r.json.whatsapp, esperado, entrada);
  }
  assert.equal((await api("PUT", "/api/config", { whatsapp: "1234" })).status, 400);
  assert.equal((await api("GET", "/api/config")).json.whatsapp, "5492944123456");
  assert.match((await crudo(srv.puerto, "/data/config.js")).text, /window\.MASIV_CONFIG = \{"whatsapp":"5492944123456"\};/);
});

test("eliminar una publicación borra del todo sus fotos y sus datos privados (sin papelera); quitar una foto la borra", async () => {
  const c = (await api("POST", "/api/cars", { brand: "Fiat", model: "Palio", ver: "1.4", year: 2012, km: 1, fuel: "Nafta", box: "Manual", color: "", body: "", hl: [], photos: [{ data: JPG }, { data: PNG }], cover: null, dominio: "AY200AA" })).json;
  const dir = path.join(IMG, c.slug);
  assert.equal(fs.readdirSync(dir).length, 2);
  const quitada = c.photos[1];
  const r = await api("PUT", "/api/cars/" + c.slug, { ...c, photos: [c.photos[0]], cover: c.photos[0] });
  assert.equal(r.status, 200, r.text);
  assert.ok(!fs.existsSync(path.join(dir, quitada)));
  assert.equal((await api("DELETE", "/api/cars/" + c.slug)).status, 200);
  assert.ok(!fs.existsSync(dir));
  assert.ok(!leerCars().some(x => x.slug === c.slug));
  assert.ok(!(c.slug in priv("autos.json")));
  assert.ok(!fs.existsSync(path.join(DATOS, "papelera")));
});
