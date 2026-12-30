// Masiv Motors: servidor del sitio y del panel admin. No usa dependencias, se inicia con `node server.js`.
// La página pública es estática (index.html + data/cars.js + img/); este servidor hace falta para el panel,
// que escribe data/cars.js, guarda las fotos en img/ y genera los documentos (recibos de seña).
//
// Datos públicos y privados:
//   data/cars.js    PÚBLICO. Lo que se ve en la web. Nunca lleva patente ni datos de compradores; el precio, solo si está tildado "Mostrar en la web".
//   data/privado/   PRIVADO. Patentes, precios de referencia, compradores, documentos, datos de la empresa.
//                   Está en .gitignore y este servidor no lo sirve nunca: solo se lee a través del panel, con login.
const http = require("http");
const os = require("os");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { crearAlmacen, escribirAtomico, reintentar } = require("./lib/almacen");
const { crearDocumentos } = require("./lib/documentos");
const { ahoraArgentina, sumarDias } = require("./lib/fechas");
const { miles } = require("./lib/letras");
const { buscar: buscarLocalidades } = require("./lib/localidades");
const { crearPermutas } = require("./lib/permutas");
const { crearUsuarios, PERMISOS, PERFILES } = require("./lib/usuarios");
const { crearCredito } = require("./lib/credito");
const { crearMercadoLibre } = require("./lib/mercadolibre");
const { crearCarpetas, TIPOS_PAPEL, MAX_ARCHIVO } = require("./lib/carpetas");
const { normalizar: normalizarWhatsapp } = require("./lib/whatsapp");
const qr = require("./lib/qr");
const EQUIPAMIENTO = require("./data/equipamiento");
const EQ_IDS = EQUIPAMIENTO.flatMap(g => g.items.map(i => i.id));

// ── Acceso al panel ──────────────────────────────────────────────────────────
// Cada persona entra con su usuario (ver lib/usuarios.js). Estos dos valores solo se usan para crear el
// primer administrador, la primera vez que arranca el servidor. Antes de publicar en internet, definí
// ADMIN_USER y ADMIN_PASS (o cambiá la clave desde el panel).
const ADMIN_USER = process.env.ADMIN_USER || "admin";
const ADMIN_PASS = process.env.ADMIN_PASS || "masiv-1365";

// Opciones por línea de comandos (--puerto=8788 --datos=otra/carpeta), útiles para pruebas.
const arg = nombre => { const a = process.argv.find(x => x.startsWith(`--${nombre}=`)); return a ? a.slice(nombre.length + 3) : undefined; };
const PORT = Number(arg("puerto") ?? process.env.PORT ?? 8787);
// Por defecto solo responde en esta PC. En un hosting, definí HOST=0.0.0.0.
const HOST = process.env.HOST || "127.0.0.1";
// En esta PC (sin HOST), para subir papeles desde el celular se abre aparte un puerto en la red local, solo
// mientras haya un link de QR vigente y solo para esas subidas (ver "Subir papeles desde el celular").
const LOCAL = !process.env.HOST;
const MOVIL_HOST = arg("movil-host") || "0.0.0.0";

const ROOT = __dirname;
const DATA_DIR = path.resolve(ROOT, arg("datos") || process.env.MASIV_DATOS || "data");
const IMG_DIR = path.resolve(ROOT, arg("img") || process.env.MASIV_IMG || "img");
const DATA_FILE = path.join(DATA_DIR, "cars.js");
// Configuración pública de la web (el WhatsApp del salón). La escribe el panel; la lee index.html.
const CONFIG_FILE = path.join(DATA_DIR, "config.js");
const WHATSAPP_DEFECTO = "5491139195883";
function leerConfig() {
  try { const t = fs.readFileSync(CONFIG_FILE, "utf8"); return { whatsapp: WHATSAPP_DEFECTO, ...JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)) }; }
  catch { return { whatsapp: WHATSAPP_DEFECTO }; }
}
function escribirConfig(c) {
  escribirAtomico(CONFIG_FILE, "// Configuración de la web. La escribe el panel admin (pestaña WhatsApp); no hace falta editarla a mano.\n// Es pública: solo lleva lo que se puede ver en la página.\nwindow.MASIV_CONFIG = " + JSON.stringify(c) + ";\n");
}
const DATA_HEADER = "// Publicaciones de Masiv Motors. Este archivo lo escribe el panel admin; no hace falta editarlo a mano.\n// Es público: nunca pongas acá patentes ni datos de compradores (van en data/privado/). El precio lo copia el panel solo si está tildado «Mostrar en la web».\n";
const MAX_BODY = 150 * 1024 * 1024;
const SESSION_MS = 12 * 60 * 60 * 1000;
const PHOTO_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(jpe?g|png|webp)$/i;
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const DOMINIO = /^([A-Z]{3}\d{3}|[A-Z]{2}\d{3}[A-Z]{2})$/;
const ESTADOS = ["disponible", "senado"];

const almacen = crearAlmacen(path.join(DATA_DIR, "privado"));
const usuarios = crearUsuarios({ almacen, inicial: { usuario: ADMIN_USER, clave: ADMIN_PASS } });
// Consulta crediticia en el BCRA (--bcra=URL o MASIV_BCRA_URL solo para pruebas con un BCRA simulado).
const credito = crearCredito(arg("bcra") || process.env.MASIV_BCRA_URL ? { base: arg("bcra") || process.env.MASIV_BCRA_URL } : {});
// Conexión con Mercado Libre (--ml-api= y --ml-auth= solo para pruebas con un Mercado Libre simulado).
const mercadolibre = crearMercadoLibre({ almacen, ...(arg("ml-api") ? { api: arg("ml-api") } : {}), ...(arg("ml-auth") ? { auth: arg("ml-auth") } : {}) });
// Consultas de permuta de la web: datos personales y fotos, también en data/privado/.
const permutas = crearPermutas({ dir: path.join(DATA_DIR, "privado", "permutas") });
// Carpeta de cada auto: papeles escaneados y copias firmadas de los documentos.
const carpetas = crearCarpetas(path.join(DATA_DIR, "privado", "carpetas"));
const MAX_PERMUTA = 60 * 1024 * 1024;
const envios = new Map(); // ip -> horarios de las últimas consultas de permuta
// `autosParaDocumentos` (más abajo) es lo que los documentos pueden hacer con los autos: buscarlos,
// cambiarles el estado (ej. vendido) y guardarles datos privados (ej. la garantía).
const documentos = crearDocumentos({ almacen, dirPlantillas: path.join(ROOT, "plantillas"), autos: { obtener: s => autosParaDocumentos.obtener(s), setEstado: (s, e) => autosParaDocumentos.setEstado(s, e), guardarPrivado: (s, c) => autosParaDocumentos.guardarPrivado(s, c), validarDominio: (s, d) => autosParaDocumentos.validarDominio(s, d) } });

// ── Datos públicos ───────────────────────────────────────────────────────────
function readCars() {
  if (!fs.existsSync(DATA_FILE)) return [];
  const text = fs.readFileSync(DATA_FILE, "utf8");
  const a = text.indexOf("["), b = text.lastIndexOf("]");
  if (a < 0 || b < a) return [];
  return JSON.parse(text.slice(a, b + 1));
}
// Solo estos campos llegan a data/cars.js, en este orden. Cualquier otro (patente...) se descarta; el precio se agrega aparte, en writeCars.
const publico = c => ({
  slug: c.slug, codigo: c.codigo, brand: c.brand, model: c.model, ver: c.ver, year: c.year, km: c.km,
  fuel: c.fuel, box: c.box, color: c.color, body: c.body, hl: c.hl, eq: c.eq || [], estado: c.estado || "disponible",
  hidden: !!c.hidden, photos: c.photos, cover: c.cover,
});
// El precio vive en data/privado/autos.json y solo se copia a la web si está tildado "Mostrar en la web".
const precioPublico = p => p && p.precio && p.publicarPrecio !== false ? p.precio : null;
function writeCars(cars) {
  const priv = leerPrivados();
  const body = DATA_HEADER + "window.MASIV_CARS = [\n" + cars.map(c => {
    const precio = precioPublico(priv[c.slug]);
    return "  " + JSON.stringify(precio ? { ...publico(c), precio } : publico(c));
  }).join(",\n") + "\n];\n";
  escribirAtomico(DATA_FILE, body);
}

// ── Datos privados de cada auto (data/privado/autos.json): patente y precio de referencia ──
const leerPrivados = () => almacen.leer("autos.json", {});
const escribirPrivados = p => almacen.escribir("autos.json", p);
const normalizarDominio = v => String(v == null ? "" : v).toUpperCase().replace(/[\s.\-_]/g, "");

function validarDominio(dominio, slug, cars, priv) {
  if (!dominio) return;
  if (!DOMINIO.test(dominio)) throw httpError(400, `La patente "${dominio}" no es válida: tiene que ser AAA000 o AA000AA.`);
  const otro = cars.find(c => c.slug !== slug && priv[c.slug] && priv[c.slug].dominio === dominio);
  if (otro) throw httpError(400, `La patente ${dominio} ya está cargada en otro auto: ${otro.brand} ${otro.model} ${otro.year} (código ${otro.codigo}).`);
}
function leerPrecio(d) {
  const monto = String(d.precio_monto == null ? "" : d.precio_monto).replace(/[.\s]/g, "");
  if (!monto) return null;
  if (!/^\d{1,11}$/.test(monto) || Number(monto) <= 0) throw httpError(400, "El precio de referencia tiene que ser un número mayor a cero, sin centavos.");
  return { moneda: d.precio_moneda === "US$" ? "US$" : "$", monto: Number(monto) };
}
// El auto con sus datos privados, para el panel. La garantía vale hasta el día del vencimiento inclusive.
function conPrivados(c, priv, vendido = false) {
  const p = priv[c.slug] || {};
  const garantia = p.entrega ? { hasta: p.entrega.garantiaHasta, vigente: ahoraArgentina().iso <= p.entrega.garantiaHasta } : null;
  return { ...c, dominio: p.dominio || "", precio: p.precio || null, publicarPrecio: p.publicarPrecio !== false, entrega: p.entrega || null, garantia, vendido };
}

const SIN_PATENTE = "Cargá la patente: es obligatoria y sirve para encontrar el auto y sus papeles en Documentación.";

// Documentación: cada auto (publicados, pausados y vendidos) con lo que hay en su carpeta, para buscarlo
// por patente, auto, comprador, DNI o número de documento. Primero los publicados (en el orden de la web),
// después los vendidos, el más reciente arriba.
function listarDocumentacion() {
  const priv = leerPrivados(), docs = documentos.listar(""), hoy = ahoraArgentina().iso;
  const vendidos = leerVendidos().sort((a, b) => String(b.vendidoEl || "").localeCompare(String(a.vendidoEl || "")));
  return [...readCars().map(c => [c, false]), ...vendidos.map(c => [c, true])].map(([c, vendido]) => {
    const propios = docs.filter(d => d.slug === c.slug), vigentes = propios.filter(d => d.estado !== "anulado");
    const firmados = carpetas.firmados(c.slug), archivos = carpetas.listar(c.slug);
    const compradores = [];
    for (const d of propios) if (d.comprador && !compradores.some(x => x.dni === d.dni)) compradores.push({ nombre: d.comprador, dni: d.dni });
    const venta = vigentes.find(d => d.tipo === "recibo-venta"), sena = vigentes.find(d => d.tipo === "recibo-sena" && d.estado === "vigente");
    return {
      slug: c.slug, codigo: c.codigo, brand: c.brand, model: c.model, ver: c.ver || "", year: c.year, foto: c.cover || (c.photos || [])[0] || "",
      dominio: (priv[c.slug] || {}).dominio || "", vendido,
      estado: vendido ? "vendido" : c.hidden ? "pausado" : c.estado === "senado" ? "senado" : "disponible",
      venta: venta ? { numero: venta.numero, fecha: venta.fecha, comprador: venta.comprador } : null,
      sena: sena ? { numero: sena.numero, fecha: sena.fecha, comprador: sena.comprador } : null,
      compradores, numeros: propios.filter(d => !d.numeroInterno).map(d => d.numero),
      documentos: vigentes.length, archivos: archivos.length,
      faltanFirmados: vigentes.filter(d => !firmados[`${d.tipo}|${d.numero}`]).length,
      // Papeles del checklist: solo cuentan mientras el auto está en venta.
      papeles: vendido ? null : (({ faltan, vencidos, porVencer }) => ({ faltan: faltan.length, vencidos, porVencer }))(carpetas.checklist(c.slug, hoy)),
    };
  });
}

// Seña vigente de cada auto: {slug: {numero, fecha}}.
// Señas vigentes de autos publicados, con comprador y montos. La transferencia más cercana, primero.
function listarSenas() {
  const priv = leerPrivados(), cars = readCars();
  const lista = documentos.listar("").filter(d => d.tipo === "recibo-sena" && d.estado === "vigente").map(d => {
    const car = cars.find(c => c.slug === d.slug);
    if (!car) return null;
    const { comprador, operacion: op } = documentos.obtener("recibo-sena", d.numero).doc;
    return { numero: d.numero, fecha: d.fecha, auto: conPrivados(car, priv), comprador: { ...comprador, ...telefonoActual(comprador.dni) }, moneda: op.moneda,
      sena: op.monto_sena, precio: op.precio_total, saldo: op.precio_total - op.monto_sena, transferencia: op.fecha_transferencia || "" };
  }).filter(Boolean);
  return lista.sort((a, b) => (a.transferencia || "9999").localeCompare(b.transferencia || "9999") || a.fecha.localeCompare(b.fecha));
}

// Garantías vigentes (hasta el día del vencimiento inclusive), la que vence primero arriba.
function listarGarantias() {
  const priv = leerPrivados(), hoy = ahoraArgentina().iso;
  const autos = [...readCars(), ...leerVendidos()];
  const lista = [];
  for (const [slug, p] of Object.entries(priv)) {
    if (!p.entrega || p.entrega.garantiaHasta < hoy) continue;
    const car = autos.find(c => c.slug === slug);
    let comprador = { nombre: "", telefono: "" };
    try { const c = documentos.obtener("entrega", p.entrega.documento).doc.comprador; comprador = { nombre: c.nombre, telefono: c.telefono || "", ...telefonoActual(c.dni) }; } catch {}
    lista.push({ slug, codigo: car ? car.codigo : null, auto: car ? `${car.brand} ${car.model} ${car.year}` : slug, dominio: p.dominio || "", comprador,
      entrega: p.entrega.fecha, hora: p.entrega.hora, hasta: p.entrega.garantiaHasta });
  }
  return lista.sort((a, b) => a.hasta.localeCompare(b.hasta));
}

// El teléfono más reciente del comprador (si lo corrigieron después de generar el documento).
function telefonoActual(dni) {
  const c = dni ? documentos.comprador(dni) : null;
  return c && c.telefono ? { telefono: c.telefono } : {};
}

// Resumen del día para el Inicio del panel: lo que hay que hacer hoy y esta semana.
function resumenDelDia() {
  const hoy = ahoraArgentina().iso, en7 = sumarDias(hoy, 7), en15 = sumarDias(hoy, 15), mes = hoy.slice(0, 7);
  const cars = readCars(), priv = leerPrivados(), vendidos = leerVendidos();
  const senas = listarSenas(), garantias = listarGarantias();
  const nuevas = permutas.listar().filter(p => p.estado === "nueva");
  const descripcion = c => `${c.brand} ${c.model} ${c.year}`;
  // Publicaciones a las que les falta algo (solo las que se ven en la web).
  const incompletos = cars.filter(c => !c.hidden).map(c => {
    const p = priv[c.slug] || {}, falta = [];
    if (!p.dominio) falta.push("patente");
    if (!p.precio) falta.push("precio");
    if ((c.photos || []).length < 4) falta.push(`fotos (tiene ${(c.photos || []).length})`);
    if (!(c.eq || []).length) falta.push("equipamiento");
    return falta.length ? { slug: c.slug, codigo: c.codigo, auto: descripcion(c), falta } : null;
  }).filter(Boolean);
  // Documentos generados (no anulados) que todavía no tienen su copia firmada en la carpeta del auto.
  const autos = new Map([...cars, ...vendidos].map(c => [c.slug, c])), firmadosDe = new Map();
  const firmadosAuto = slug => { if (!firmadosDe.has(slug)) firmadosDe.set(slug, carpetas.firmados(slug)); return firmadosDe.get(slug); };
  const sinFirmar = documentos.listar("").filter(d => d.estado !== "anulado" && autos.has(d.slug) && !firmadosAuto(d.slug)[`${d.tipo}|${d.numero}`])
    .map(d => ({ slug: d.slug, codigo: autos.get(d.slug).codigo, auto: descripcion(autos.get(d.slug)), documento: d.numeroInterno ? d.nombre : `${d.nombre} N.º ${d.numero}` }));
  // Papeles de los autos en venta (publicados y pausados): los vencidos o por vencer, y cuántos autos tienen faltantes.
  const papeles = { vencen: [], conFaltantes: 0 };
  for (const c of cars) {
    const ck = carpetas.checklist(c.slug, hoy);
    if (ck.faltan.length) papeles.conFaltantes++;
    for (const v of ck.vencimientos) papeles.vencen.push({ slug: c.slug, codigo: c.codigo, auto: descripcion(c), papel: v.nombre, vence: v.vence, estado: v.estado });
  }
  papeles.vencen.sort((a, b) => a.vence.localeCompare(b.vence));
  const sinEntrega = vendidos.filter(v => !(priv[v.slug] || {}).entrega)
    .map(v => ({ slug: v.slug, codigo: v.codigo, auto: descripcion(v), vendidoEl: v.vendidoEl, car: conPrivados({ ...v, estado: "vendido" }, priv, true) }));
  return {
    hoy,
    transferencias: senas.filter(s => s.transferencia && s.transferencia <= en7),
    senasSinFecha: senas.filter(s => !s.transferencia).length,
    totalSenas: senas.length,
    garantias, garantiasPorVencer: garantias.filter(g => g.hasta <= en15).length,
    permutasNuevas: { total: nuevas.length, ultimas: nuevas.slice(0, 3).map(p => ({ id: p.id, codigo: p.codigo || p.id.slice(-6).toUpperCase(), auto: `${p.vehiculo.marca} ${p.vehiculo.modelo} ${p.vehiculo.anio}`, creado: p.creado })) },
    incompletos, sinEntrega, sinFirmar, papeles,
    numeros: {
      publicados: cars.filter(c => !c.hidden).length,
      reservados: cars.filter(c => c.estado === "senado").length,
      pausados: cars.filter(c => c.hidden).length,
      vendidosMes: vendidos.filter(v => v.vendidoEl && ahoraArgentina(new Date(v.vendidoEl)).iso.slice(0, 7) === mes).length,
    },
  };
}

function senasVigentes() {
  const out = {};
  for (const d of documentos.listar("")) if (d.tipo === "recibo-sena" && d.estado === "vigente") out[d.slug] = { numero: d.numero, fecha: d.fecha };
  return out;
}

// ── Autos vendidos: salen de data/cars.js (público) y pasan a data/privado/vendidos.json ──
const leerVendidos = () => almacen.leer("vendidos.json", []);
const escribirVendidos = v => almacen.escribir("vendidos.json", v);

const autosParaDocumentos = {
  obtener(slug) {
    const priv = leerPrivados();
    const c = readCars().find(x => x.slug === slug);
    if (c) return conPrivados(c, priv);
    const v = leerVendidos().find(x => x.slug === slug);
    return v ? conPrivados({ ...v, estado: "vendido" }, priv, true) : null;
  },
  // Vendido: sale de la web. Si se anula la venta, vuelve a la web con el mismo código.
  setEstado(slug, estado) {
    const cars = readCars(), vendidos = leerVendidos();
    const i = cars.findIndex(c => c.slug === slug), j = vendidos.findIndex(c => c.slug === slug);
    if (estado === "vendido") {
      if (i < 0) return;
      const [car] = cars.splice(i, 1);
      vendidos.unshift({ ...publico(car), estado: "vendido", vendidoEl: new Date().toISOString() });
      escribirVendidos(vendidos); // primero se guarda en vendidos, así el auto nunca queda en ningún lado
      writeCars(cars);
    } else if (j >= 0) {
      const priv = leerPrivados();
      validarDominio((priv[slug] || {}).dominio, slug, cars, priv); // la patente no puede chocar con otro auto activo
      const [car] = vendidos.splice(j, 1);
      cars.unshift({ ...car, estado });
      writeCars(cars);
      escribirVendidos(vendidos);
    } else if (i >= 0 && cars[i].estado !== estado) {
      cars[i].estado = estado;
      writeCars(cars);
    }
  },
  guardarPrivado(slug, cambios) {
    const priv = leerPrivados(), p = priv[slug] = { ...priv[slug], ...cambios };
    for (const k of Object.keys(cambios)) if (cambios[k] === null) delete p[k];
    escribirPrivados(priv);
  },
  validarDominio(slug, dominio) { validarDominio(dominio, slug, readCars(), leerPrivados()); },
};

// ── Códigos públicos: cada auto nuevo toma el siguiente y nunca se reutiliza el de uno eliminado ──
function siguienteCodigo(cars) {
  return almacen.conCandado("codigos", () => {
    const guardado = almacen.leer("codigos.json", { ultimo: 0 });
    const n = Math.max(guardado.ultimo, ...cars.map(c => c.codigo || 0)) + 1;
    almacen.escribir("codigos.json", { ultimo: n });
    return n;
  });
}

// ── Migración: saca los precios de data/cars.js (público) y los pasa a data/privado/autos.json ──
// Se hace sola al iniciar el servidor, una vez. También asigna códigos y estado a los autos que no los tengan.
function migrar() {
  const cars = readCars();
  const conPrecio = cars.filter(c => "price" in c);
  const faltan = cars.filter(c => !Number.isInteger(c.codigo) || !ESTADOS.includes(c.estado));
  if (!conPrecio.length && !faltan.length) return;
  if (conPrecio.length) {
    const respaldo = almacen.ruta("respaldo", `cars-antes-de-migrar-${stamp()}.js`);
    fs.mkdirSync(path.dirname(respaldo), { recursive: true });
    fs.copyFileSync(DATA_FILE, respaldo);
    const priv = leerPrivados();
    for (const c of conPrecio) {
      const m = /^\s*(US\$|\$)\s*([\d.]+)\s*$/.exec(String(c.price));
      const p = priv[c.slug] = priv[c.slug] || {};
      if (m && Number(m[2].replace(/\./g, "")) > 0) { if (!p.precio) p.precio = { moneda: m[1], monto: Number(m[2].replace(/\./g, "")) }; }
      else if (c.price) console.warn(`Migración: no se pudo leer el precio "${c.price}" de ${c.slug}. Cargalo a mano desde el panel.`);
    }
    escribirPrivados(priv);
  }
  const guardado = almacen.leer("codigos.json", { ultimo: 0 });
  let ultimo = Math.max(guardado.ultimo, ...cars.map(c => Number.isInteger(c.codigo) ? c.codigo : 0));
  for (const c of cars) {
    if (!Number.isInteger(c.codigo)) c.codigo = ++ultimo;
    if (!ESTADOS.includes(c.estado)) c.estado = "disponible";
  }
  almacen.escribir("codigos.json", { ultimo });
  writeCars(cars);
  console.log(`Migración: ${conPrecio.length} precios pasaron a data/privado/autos.json; ${faltan.length} autos recibieron código y estado.`);
}

const text = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const int = (v, min, max) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min; };
function slugify(s) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}
function cleanFields(d) {
  return {
    brand: text(d.brand, 40), model: text(d.model, 60), ver: text(d.ver, 80),
    year: int(d.year, 1900, 2100), km: int(d.km, 0, 9999999),
    fuel: text(d.fuel, 30), box: text(d.box, 40), color: text(d.color, 30), body: text(d.body, 50),
    hl: (Array.isArray(d.hl) ? d.hl : []).map(h => text(h, 140)).filter(Boolean).slice(0, 20),
    // equipamiento: solo ids conocidos, sin repetir, en el orden de data/equipamiento.js
    eq: EQ_IDS.filter(id => Array.isArray(d.eq) && d.eq.includes(id)),
    estado: ESTADOS.includes(d.estado) ? d.estado : "disponible",
    hidden: !!d.hidden,
  };
}

// Eliminar desde el panel borra de verdad: no queda copia en el disco.
function borrar(ruta) { reintentar(() => fs.rmSync(ruta, { recursive: true, force: true })); }
function stamp() { return new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19); }

function imageExt(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ".jpg";
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return ".png";
  if (buf.length > 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return ".webp";
  return null;
}
const dataUriABuffer = s => Buffer.from(String(s).slice(String(s).indexOf(",") + 1), "base64");

// Guarda las fotos de una publicación. `photos` mezcla nombres de archivos que ya están en la
// carpeta con fotos nuevas ({data: "data:image/...;base64,..."}), en el orden en que se muestran.
function savePhotos(slug, photos, cover, previous) {
  const dir = path.join(IMG_DIR, slug);
  fs.mkdirSync(dir, { recursive: true });
  const names = [];
  for (const p of Array.isArray(photos) ? photos.slice(0, 60) : []) {
    if (typeof p === "string") {
      if (PHOTO_NAME.test(p) && fs.existsSync(path.join(dir, p)) && !names.includes(p)) names.push(p);
    } else if (p && typeof p.data === "string") {
      const buf = dataUriABuffer(p.data);
      const ext = imageExt(buf);
      if (!ext) throw httpError(400, "Una de las fotos no es una imagen JPG, PNG o WebP.");
      const name = "f-" + Date.now().toString(36) + "-" + crypto.randomBytes(3).toString("hex") + ext;
      fs.writeFileSync(path.join(dir, name), buf);
      names.push(name);
    } else names.push(null); // keeps indexes aligned for the cover lookup below
  }
  let coverName = "";
  if (cover && typeof cover === "object" && Number.isInteger(cover.index)) coverName = names[cover.index] || "";
  else if (typeof cover === "string" && PHOTO_NAME.test(cover) && fs.existsSync(path.join(dir, cover))) coverName = cover;
  const kept = names.filter(Boolean);
  if (!coverName) coverName = kept[0] || "";

  if (previous) {
    const before = new Set([...(previous.photos || []), previous.cover].filter(Boolean));
    for (const old of before) {
      if (old !== coverName && !kept.includes(old) && PHOTO_NAME.test(old)) borrar(path.join(dir, old));
    }
  }
  return { photos: kept, cover: coverName };
}

// ── Sesiones ─────────────────────────────────────────────────────────────────
const sessions = new Map(); // token -> {exp, usuarioId}
const failures = new Map();
function sessionToken(req) {
  const m = /(?:^|;\s*)masiv_admin=([a-f0-9]{64})/.exec(req.headers.cookie || "");
  if (!m) return null;
  const s = sessions.get(m[1]);
  if (!s || s.exp < Date.now()) { sessions.delete(m[1]); return null; }
  return m[1];
}
// Cierra las sesiones abiertas de un usuario (al desactivarlo o cambiarle la clave), menos la indicada.
function cerrarSesionesDe(usuarioId, excepto) {
  for (const [t, s] of sessions) if (s.usuarioId === usuarioId && t !== excepto) sessions.delete(t);
}
const cookie = (value, maxAge) => `masiv_admin=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;

// ── HTTP ─────────────────────────────────────────────────────────────────────
function httpError(status, message) { const e = new Error(message); e.status = status; return e; }
function send(res, status, data, headers = {}) {
  const body = typeof data === "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers });
  res.end(body);
}
// Un archivo tal cual (sin JSON): los papeles de la carpeta del auto.
function readRaw(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", c => {
      size += c.length;
      if (size > max) { reject(httpError(413, `El archivo pesa más de ${Math.round(max / 1024 / 1024)} MB. Escanealo con menos resolución o en blanco y negro.`)); req.destroy(); }
      else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
// Muestra un papel de la carpeta en el navegador (o lo descarga), con su nombre.
function sendPapel(res, papel, ruta, descargar) {
  const nombre = (papel.nombre || "papel").replace(/[\\/:*?"<>|]+/g, " ").trim() + path.extname(papel.archivo);
  const ascii = nombre.normalize("NFD").replace(/[^\x20-\x7e]/g, "").replace(/"/g, "") || "papel" + path.extname(papel.archivo);
  send(res, 200, fs.readFileSync(ruta), {
    "Content-Type": papel.mime,
    "Content-Disposition": `${descargar ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nombre)}`,
    "Cache-Control": "private, no-store",
  });
}
function readJson(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json/i.test(req.headers["content-type"] || "")) return reject(httpError(415, "Se esperaba JSON."));
    const chunks = []; let size = 0;
    req.on("data", c => {
      size += c.length;
      if (size > max) { reject(httpError(413, "Las fotos pesan demasiado. Probá subirlas en tandas más chicas.")); req.destroy(); }
      else chunks.push(c);
    });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch { reject(httpError(400, "JSON inválido.")); } });
    req.on("error", reject);
  });
}
// La página pública con los datos del auto para la vista previa al compartir (Open Graph). Lleva el precio solo si se publica en la web.
// Con slug null es la portada: lleva la imagen de la agencia.
function sendPaginaAuto(req, res, slug) {
  let html;
  try { html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8"); }
  catch { return send(res, 404, "No encontrado", { "Content-Type": "text/plain; charset=utf-8" }); }
  const at = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // <base href="/">: la página vive en /auto/<slug>, pero sus fotos, datos y estilos se piden desde la raíz.
  let meta = `<base href="/">`;
  const car = readCars().find(c => c.slug === slug && !c.hidden);
  const host = String(req.headers.host || "");
  if (car && /^[A-Za-z0-9.-]+(:\d+)?$/.test(host)) {
    const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https" ? "https" : "http";
    const origen = `${proto}://${host}`;
    const nombre = [car.brand, car.model, car.ver, car.year].filter(Boolean).join(" ").replace(/\s+/g, " ");
    const detalle = [car.estado === "senado" ? "Reservado" : "", String(car.year), `${miles(car.km)} km`, String(car.box || "").split(" ")[0], car.precio ? `${car.precio.moneda} ${miles(car.precio.monto)}` : "Consultá el precio por WhatsApp"].filter(Boolean).join(" · ");
    const foto = car.cover || (car.photos || [])[0];
    const props = [["og:type", "website"], ["og:site_name", "Masiv Motors"], ["og:title", nombre], ["og:description", detalle], ["og:url", `${origen}/auto/${car.slug}`]];
    if (foto) props.push(["og:image", `${origen}/img/${car.slug}/${foto}`]);
    meta += props.map(([p, v]) => `<meta property="${p}" content="${at(v)}">`).join("")
      + `<meta name="twitter:card" content="summary_large_image"><meta name="description" content="${at(detalle)}">`;
  } else if (slug === null && /^[A-Za-z0-9.-]+(:\d+)?$/.test(host)) {
    // La portada: logo y "Usados seleccionados" (img/og.jpg) al pasar el link de la web.
    const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https" ? "https" : "http";
    const origen = `${proto}://${host}`;
    const detalle = "Usados seleccionados en Parque Chacabuco, CABA. Compra, venta, permuta y financiación. Av. La Plata 1365.";
    const props = [["og:type", "website"], ["og:site_name", "Masiv Motors"], ["og:title", "Masiv Motors · Usados seleccionados"], ["og:description", detalle], ["og:url", `${origen}/`], ["og:image", `${origen}/img/og.jpg`], ["og:image:width", "1200"], ["og:image:height", "630"]];
    meta += props.map(([p, v]) => `<meta property="${p}" content="${at(v)}">`).join("")
      + `<meta name="twitter:card" content="summary_large_image"><meta name="description" content="${at(detalle)}">`;
  }
  const ancla = html.indexOf("<meta charset");
  const fin = ancla >= 0 ? html.indexOf(">", ancla) + 1 : html.indexOf("<head>") + 6;
  send(res, 200, html.slice(0, fin) + meta + html.slice(fin), { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
}

function serveFile(res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, "No encontrado", { "Content-Type": "text/plain; charset=utf-8" });
    const type = MIME[path.extname(file).toLowerCase()];
    res.writeHead(200, { "Content-Type": type, "Content-Length": st.size, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" });
    fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
  });
}

// El documento guardado se sirve tal cual. Si está anulado se le superpone la marca "ANULADO", y con
// ?imprimir=1 se abre el cuadro de impresión. Ninguna de las dos cosas cambia la copia guardada.
function sendDocumento(res, { doc, html }, imprimir) {
  const nonce = crypto.randomBytes(12).toString("base64");
  let out = html;
  if (doc.estado === "anulado") out = out.replace("</head>", `<style>.hoja{position:relative}.hoja::after{content:"ANULADO";position:absolute;left:0;right:0;top:42%;text-align:center;font:700 92pt/1 Arial,sans-serif;letter-spacing:.08em;color:rgba(190,20,20,.28);transform:rotate(-32deg);pointer-events:none}</style>\n</head>`);
  if (imprimir) out = out.replace("</body>", `<script nonce="${nonce}">addEventListener("load",()=>document.fonts.ready.then(()=>setTimeout(()=>print(),150)))</script>\n</body>`);
  send(res, 200, out, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'`,
    "X-Robots-Tag": "noindex",
    "Referrer-Policy": "no-referrer",
  });
}

async function api(req, res, route, url) {
  const method = req.method;
  // A cross-site page can't make these requests: the cookie is SameSite=Strict and bodies must be JSON.
  if (method !== "GET" && req.headers.origin && req.headers.origin.replace(/^https?:\/\//, "") !== req.headers.host) throw httpError(403, "Origen no permitido.");

  if (route === "/api/session" && method === "GET") {
    const t = sessionToken(req), u = t ? usuarios.obtener(sessions.get(t).usuarioId) : null;
    return send(res, 200, u && u.activo ? { ok: true, usuario: u } : { ok: false });
  }

  if (route === "/api/login" && method === "POST") {
    const ip = req.socket.remoteAddress || "?";
    const f = failures.get(ip) || { n: 0, until: 0 };
    if (f.until > Date.now()) throw httpError(429, "Demasiados intentos. Esperá unos minutos y probá de nuevo.");
    const body = await readJson(req);
    const ok = usuarios.login(body.user, body.pass);
    if (!ok) {
      f.n++;
      if (f.n >= 5) { f.n = 0; f.until = Date.now() + 5 * 60 * 1000; }
      failures.set(ip, f);
      throw httpError(401, "Usuario o contraseña incorrectos.");
    }
    failures.delete(ip);
    const token = crypto.randomBytes(32).toString("hex");
    sessions.set(token, { exp: Date.now() + SESSION_MS, usuarioId: ok.id });
    usuarios.registrarAcceso(ok.id);
    return send(res, 200, { ok: true, usuario: ok }, { "Set-Cookie": cookie(token, SESSION_MS / 1000) });
  }

  // ── Permutas: el formulario público de la web (no pide sesión) ──
  if (route === "/api/permutas" && method === "POST") {
    const ip = req.socket.remoteAddress || "?";
    const hora = Date.now() - 60 * 60 * 1000;
    const previos = (envios.get(ip) || []).filter(t => t > hora);
    // El límite es para el público: con la sesión del panel iniciada (la agencia probando) no cuenta.
    if (previos.length >= 5 && !sessionToken(req)) throw httpError(429, "Ya recibimos varias consultas desde tu conexión. Probá de nuevo en un rato o escribinos por WhatsApp.");
    const body = await readJson(req, MAX_PERMUTA);
    // Campo trampa: es invisible para las personas; si viene completo es un robot. Se responde ok sin guardar.
    if (body.sitio) return send(res, 200, { ok: true });
    // El auto del stock que le interesa, por su código público (solo autos que se ven en la web).
    const autoPorCodigo = cod => {
      const c = readCars().find(x => x.codigo === cod && !x.hidden);
      return c ? [c.brand, c.model, c.ver, c.year].filter(Boolean).join(" ").replace(/\s+/g, " ") + ` (código ${c.codigo})` : null;
    };
    const r = permutas.crear(body, { anioActual: +ahoraArgentina().anio, autoPorCodigo });
    if (!sessionToken(req)) envios.set(ip, [...previos, Date.now()]);
    return send(res, 200, { ok: true, id: r.id, codigo: r.codigo });
  }

  const token = sessionToken(req);
  if (route === "/api/logout" && method === "POST") {
    if (token) sessions.delete(token);
    return send(res, 200, { ok: true }, { "Set-Cookie": cookie("", 0) });
  }
  // De acá en adelante todo requiere haber iniciado sesión, con un usuario activo.
  if (!token) throw httpError(401, "Tenés que iniciar sesión.");
  const yo = usuarios.obtener(sessions.get(token).usuarioId);
  if (!yo || !yo.activo) { sessions.delete(token); throw httpError(401, "Tu usuario no está activo. Hablá con el administrador."); }
  // Ver es para todos; cada cambio pide su permiso.
  const exigir = (permiso, que) => { if (!yo.permisos.includes(permiso)) throw httpError(403, `Tu usuario no tiene permiso para ${que}.`); };

  // ── Usuarios ──
  if (route === "/api/mi-clave" && method === "POST") {
    const body = await readJson(req);
    usuarios.cambiarMiClave(yo.id, body.actual, body.nueva);
    cerrarSesionesDe(yo.id, token);
    return send(res, 200, { ok: true });
  }
  // Consulta crediticia: el documento va en el cuerpo (no en la URL) y no se guarda nada.
  if (route === "/api/credito" && method === "POST") {
    exigir("credito", "consultar crédito");
    return send(res, 200, await credito.consultar((await readJson(req)).documento));
  }
  // ── Mercado Libre: conexión de la cuenta de la agencia. Nunca devuelve el Client Secret ni los permisos. ──
  if (route === "/api/ml" && method === "GET") return send(res, 200, mercadolibre.estado());
  if (route.startsWith("/api/ml/") && method === "POST" || route === "/api/ml/app" && method === "PUT") {
    exigir("configuracion", "configurar Mercado Libre");
    if (route === "/api/ml/app" && method === "PUT") return send(res, 200, mercadolibre.configurarApp(await readJson(req)));
    if (route === "/api/ml/autorizar") return send(res, 200, mercadolibre.linkAutorizacion());
    if (route === "/api/ml/conectar") return send(res, 200, await mercadolibre.conectar((await readJson(req)).link, yo.nombre || yo.usuario));
    if (route === "/api/ml/probar") return send(res, 200, await mercadolibre.probar());
    if (route === "/api/ml/desconectar") return send(res, 200, mercadolibre.desconectar());
  }
  if (route === "/api/usuarios" && method === "GET") { exigir("usuarios", "ver los usuarios"); return send(res, 200, { usuarios: usuarios.listar(), permisos: PERMISOS, perfiles: PERFILES, yo: yo.id }); }
  if (route === "/api/usuarios" && method === "POST") { exigir("usuarios", "crear usuarios"); return send(res, 201, usuarios.crear(await readJson(req), yo)); }
  const mu = /^\/api\/usuarios\/([a-f0-9]{12})(?:\/(clave))?$/.exec(route);
  if (mu && (method === "PUT" || method === "POST")) {
    exigir("usuarios", "cambiar usuarios");
    const body = await readJson(req);
    if (mu[2] === "clave" && method === "POST") { const u = usuarios.cambiarClave(mu[1], body.clave); cerrarSesionesDe(mu[1], token); return send(res, 200, u); }
    if (!mu[2] && method === "PUT") { const u = usuarios.editar(mu[1], body, yo); if (!u.activo) cerrarSesionesDe(u.id); return send(res, 200, u); }
  }

  // ── Permutas: lo que ve el panel ──
  if (route === "/api/permutas" && method === "GET") return send(res, 200, permutas.listar());
  const mp = /^\/api\/permutas\/([^/]+)(?:\/(eliminar|fotos\/([^/]+)))?$/.exec(route);
  if (mp) {
    const [, id, accion, foto] = mp;
    if (foto && method === "GET") {
      const f = permutas.foto(id, foto);
      if (!f) throw httpError(404, "No encontrada.");
      const buf = fs.readFileSync(f);
      return send(res, 200, buf, { "Content-Type": MIME[path.extname(f)], "Cache-Control": "private, max-age=3600" });
    }
    if (accion === "eliminar" && method === "POST") { exigir("permutas", "eliminar consultas de permuta"); permutas.eliminar(id); return send(res, 200, { ok: true }); }
    if (!accion && method === "POST") { exigir("permutas", "modificar consultas de permuta"); const body = await readJson(req); return send(res, 200, permutas.actualizar(id, body)); }
  }

  // ── Publicaciones ──
  if (route === "/api/cars" && method === "GET") {
    const priv = leerPrivados(), senas = senasVigentes();
    return send(res, 200, readCars().map(c => ({ ...conPrivados(c, priv), sena: senas[c.slug] || null, papeles: carpetas.listar(c.slug).length })));
  }

  // Pausar o volver a publicar un auto (sigue en el panel; solo deja de verse en la web).
  const mv = /^\/api\/cars\/([a-z0-9-]+)\/visible$/.exec(route);
  if (mv && method === "POST") {
    exigir("publicaciones", "pausar o publicar autos");
    const body = await readJson(req);
    const cars = readCars(), c = cars.find(x => x.slug === mv[1]);
    if (!c) throw httpError(404, "Esa publicación ya no está en la web (puede que esté vendida).");
    c.hidden = !body.visible;
    writeCars(cars);
    return send(res, 200, { ok: true, hidden: c.hidden });
  }

  // Autos señados: la seña vigente de cada uno, con el comprador y los montos. La transferencia más cercana, primero.
  if (route === "/api/senas" && method === "GET") return send(res, 200, listarSenas());

  // Resumen del día para la pantalla de Inicio del panel.
  if (route === "/api/inicio" && method === "GET") return send(res, 200, resumenDelDia());

  if (route === "/api/cars" && method === "POST") {
    exigir("publicaciones", "cargar autos");
    const body = await readJson(req);
    const fields = cleanFields(body);
    if (!fields.brand || !fields.model) throw httpError(400, "Completá la marca y el modelo.");
    const cars = readCars(), priv = leerPrivados();
    const dominio = normalizarDominio(body.dominio), precio = leerPrecio(body);
    if (!dominio) throw httpError(400, SIN_PATENTE);
    validarDominio(dominio, null, cars, priv);
    const base = slugify(`${fields.brand} ${fields.model} ${fields.year}`) || "auto";
    let slug = base, i = 2;
    while (cars.some(c => c.slug === slug) || fs.existsSync(path.join(IMG_DIR, slug))) slug = base + "-" + i++;
    const car = { slug, codigo: siguienteCodigo(cars), ...fields, ...savePhotos(slug, body.photos, body.cover, null) };
    cars.unshift(car);
    priv[slug] = { dominio, precio, publicarPrecio: body.publicar_precio !== false };
    escribirPrivados(priv);
    writeCars(cars);
    return send(res, 201, conPrivados(car, priv));
  }

  if (route === "/api/order" && method === "POST") {
    exigir("publicaciones", "ordenar autos");
    const body = await readJson(req);
    const cars = readCars();
    const order = Array.isArray(body.slugs) ? body.slugs : [];
    const sorted = [...order.map(s => cars.find(c => c.slug === s)).filter(Boolean)];
    for (const c of cars) if (!sorted.includes(c)) sorted.push(c);
    writeCars(sorted);
    return send(res, 200, { ok: true });
  }

  const m = /^\/api\/cars\/([a-z0-9-]+)$/.exec(route);
  if (m) {
    const cars = readCars(), vendidos = leerVendidos();
    const idx = cars.findIndex(c => c.slug === m[1]), iv = vendidos.findIndex(c => c.slug === m[1]);
    if (idx < 0 && iv < 0) throw httpError(404, "Esa publicación ya no existe.");
    const vendido = idx < 0;
    if (method === "PUT") {
      exigir("publicaciones", "editar autos");
      const body = await readJson(req);
      const fields = cleanFields(body);
      if (!fields.brand || !fields.model) throw httpError(400, "Completá la marca y el modelo.");
      const priv = leerPrivados();
      const dominio = normalizarDominio(body.dominio), precio = leerPrecio(body);
      if (!vendido && !dominio) throw httpError(400, SIN_PATENTE);
      if (!vendido) validarDominio(dominio, m[1], cars, priv);
      // Con una seña vigente el auto sigue reservado: para volver a disponible hay que anular la seña.
      if (!vendido && fields.estado === "disponible" && senasVigentes()[m[1]]) fields.estado = "senado";
      else if (dominio && !DOMINIO.test(dominio)) throw httpError(400, `La patente "${dominio}" no es válida: tiene que ser AAA000 o AA000AA.`);
      const anterior = vendido ? vendidos[iv] : cars[idx];
      const car = { slug: m[1], codigo: anterior.codigo, ...fields, ...savePhotos(m[1], body.photos, body.cover, anterior) };
      priv[m[1]] = { ...priv[m[1]], dominio, precio, publicarPrecio: body.publicar_precio !== false };
      escribirPrivados(priv);
      // Un auto vendido se puede corregir, pero sigue vendido y fuera de la web. Su estado no se cambia a mano.
      if (vendido) { vendidos[iv] = { ...publico(car), estado: "vendido", vendidoEl: anterior.vendidoEl }; escribirVendidos(vendidos); }
      else { cars[idx] = car; writeCars(cars); }
      return send(res, 200, autosParaDocumentos.obtener(m[1]));
    }
    if (method === "DELETE") {
      exigir("eliminar", "eliminar autos");
      if (vendido) throw httpError(400, "Un auto vendido no se puede eliminar: tiene sus documentos de venta.");
      if (documentos.listar(m[1]).length) throw httpError(400, "Este auto tiene documentos generados (aunque estén anulados) y quedan en su carpeta. Si ya no se vende, pausalo.");
      if (carpetas.listar(m[1]).length) throw httpError(400, "Este auto tiene papeles en su carpeta. Si ya no se vende, pausalo; para eliminarlo, primero eliminá sus papeles.");
      const [gone] = cars.splice(idx, 1);
      const priv = leerPrivados();
      delete priv[gone.slug];
      writeCars(cars);
      escribirPrivados(priv);
      borrar(path.join(IMG_DIR, gone.slug));
      return send(res, 200, { ok: true });
    }
  }

  // ── Vendidos y garantías ──
  if (route === "/api/vendidos" && method === "GET") {
    const priv = leerPrivados(), docs = documentos.listar("");
    return send(res, 200, leerVendidos().map(v => {
      const venta = docs.find(d => d.slug === v.slug && d.tipo === "recibo-venta" && d.estado === "vigente");
      return { ...conPrivados({ ...v, estado: "vendido" }, priv, true), venta: venta ? { numero: venta.numero, fecha: venta.fecha, comprador: venta.comprador } : null, papeles: carpetas.listar(v.slug).length };
    }));
  }
  // Documentación: todos los autos (publicados, pausados y vendidos) con el resumen de su carpeta.
  if (route === "/api/documentacion" && method === "GET") return send(res, 200, listarDocumentacion());
  // Garantías vigentes, la que vence primero arriba.
  if (route === "/api/garantias" && method === "GET") return send(res, 200, listarGarantias().map(g => ({ ...g, comprador: g.comprador.nombre })));

  // ── WhatsApp de la web ──
  if (route === "/api/config" && method === "GET") return send(res, 200, leerConfig());
  if (route === "/api/config" && method === "PUT") {
    exigir("configuracion", "cambiar la configuración");
    const body = await readJson(req);
    const whatsapp = normalizarWhatsapp(body.whatsapp);
    if (!whatsapp) throw httpError(400, "Revisá el número: tiene que ser un celular argentino con código de área, por ejemplo 11 3919-5883.");
    const c = { ...leerConfig(), whatsapp };
    escribirConfig(c);
    return send(res, 200, c);
  }

  // ── Empresa (datos que van en los documentos, logos y numeración) ──
  if (route === "/api/empresa" && method === "GET") return send(res, 200, documentos.empresa());
  if (route === "/api/empresa" && method === "PUT") {
    exigir("configuracion", "cambiar la configuración");
    const body = await readJson(req);
    const imagenes = {};
    for (const [clave, v] of Object.entries(body.logos || {})) {
      if (v === "defecto") { imagenes[clave] = "defecto"; continue; }
      if (!v || typeof v.data !== "string") continue;
      const buf = dataUriABuffer(v.data), ext = imageExt(buf);
      if (!ext) throw httpError(400, "El logo tiene que ser una imagen PNG, JPG o WebP.");
      if (buf.length > 3 * 1024 * 1024) throw httpError(400, "El logo pesa más de 3 MB. Usá una imagen más chica.");
      imagenes[clave] = { buf, ext };
    }
    return send(res, 200, documentos.guardarEmpresa(body, imagenes));
  }

  // ── Localidades oficiales, para autocompletar (datos guardados en el proyecto, no hace falta internet) ──
  if (route === "/api/localidades" && method === "GET") return send(res, 200, buscarLocalidades(String(url.searchParams.get("q") || "").slice(0, 60)));

  // ── Compradores ──
  const mc = /^\/api\/compradores\/(\d{7,8})$/.exec(route);
  if (mc && method === "GET") return send(res, 200, { comprador: documentos.comprador(mc[1]) });

  // ── Carpeta del auto: papeles escaneados y copias firmadas (data/privado/carpetas/) ──
  // Link (y QR) para subir papeles de este auto desde el celular.
  const mmv = /^\/api\/carpetas\/([a-z0-9-]+)\/movil$/.exec(route);
  if (mmv && method === "POST") {
    exigir("documentos", "subir papeles a la carpeta del auto");
    return send(res, 201, await crearLinkMovil(req, mmv[1], yo));
  }
  // Un papel del checklist que no corresponde a este auto (o que vuelve a corresponder).
  const mck = /^\/api\/carpetas\/([a-z0-9-]+)\/checklist\/([a-z0-9-]+)$/.exec(route);
  if (mck && method === "PUT") {
    if (!autoDe(mck[1])) throw httpError(404, "Ese auto no existe.");
    exigir("documentos", "cambiar los papeles de la carpeta del auto");
    carpetas.marcarNoCorresponde(mck[1], mck[2], !!(await readJson(req)).noCorresponde, { id: yo.id, nombre: yo.nombre });
    return send(res, 200, carpetas.checklist(mck[1], ahoraArgentina().iso));
  }
  const mcp = /^\/api\/carpetas\/([a-z0-9-]+)(?:\/([a-z0-9]+))?$/.exec(route);
  if (mcp) {
    const [, slug, id] = mcp;
    if (!autoDe(slug)) throw httpError(404, "Ese auto no existe.");
    const quien = { id: yo.id, nombre: yo.nombre };
    if (!id && method === "GET") return send(res, 200, { archivos: carpetas.listar(slug), tipos: TIPOS_PAPEL, maximoMB: MAX_ARCHIVO / 1024 / 1024, checklist: carpetas.checklist(slug, ahoraArgentina().iso) });
    if (!id && method === "POST") {
      exigir("documentos", "subir papeles a la carpeta del auto");
      const q = url.searchParams;
      let documento = null;
      if (q.get("doc_tipo") || q.get("doc_numero")) {
        const d = documentos.listar(slug).find(x => x.tipo === q.get("doc_tipo") && x.numero === q.get("doc_numero"));
        if (!d) throw httpError(400, "Ese documento no es de este auto.");
        documento = { tipo: d.tipo, numero: d.numero, nombre: d.nombre };
      }
      const buf = await readRaw(req, MAX_ARCHIVO);
      return send(res, 201, carpetas.agregar(slug, buf, { tipo: q.get("tipo"), nombre: q.get("nombre"), descripcion: q.get("descripcion"), vence: q.get("vence"), documento, por: quien }));
    }
    if (id && method === "PUT") {
      exigir("documentos", "cambiar los papeles de la carpeta del auto");
      const b = await readJson(req);
      return send(res, 200, carpetas.actualizar(slug, id, { tipo: b.tipo, descripcion: b.descripcion, vence: b.vence }, quien));
    }
    if (id && method === "GET") { const { papel, ruta } = carpetas.obtener(slug, id); return sendPapel(res, papel, ruta, url.searchParams.get("descargar") === "1"); }
    if (id && method === "DELETE") { exigir("documentos", "eliminar papeles de la carpeta del auto"); return send(res, 200, carpetas.eliminar(slug, id, quien)); }
    throw httpError(405, "Método no permitido.");
  }

  // ── Documentos (las reglas de cada uno están en lib/tipos/) ──
  if (route === "/api/documentos/tipos" && method === "GET") return send(res, 200, documentos.describir());
  if (route === "/api/documentos" && method === "GET") {
    const slug = url.searchParams.get("auto") || "";
    return send(res, 200, { documentos: documentos.listar(slug), acciones: slug ? documentos.acciones(slug) : [] });
  }

  const md = /^\/api\/documentos\/([a-z0-9-]+)(?:\/(vista-previa|prellenado|\d{4}-\d{8})(?:\/(anular))?)?$/.exec(route);
  if (md) {
    const tipo = documentos.tipo(md[1]);
    const [, , numero, accion] = md;
    const esNumero = /^\d/.test(numero || "");
    // Preparar, previsualizar y generar documentos pide el permiso de Documentos; verlos e imprimirlos, no.
    if (numero === "prellenado" || numero === "vista-previa" || (!numero && method === "POST")) exigir("documentos", "generar documentos");
    if (numero === "prellenado" && method === "GET") return send(res, 200, documentos.prellenar(tipo.id, url.searchParams.get("auto") || ""));
    if (numero === "vista-previa" && method === "POST") return send(res, 200, documentos.vistaPrevia(tipo.id, await readJson(req)));
    if (!numero && method === "POST") return send(res, 201, documentos.generar(tipo.id, await readJson(req), { usuario: yo }));
    if (esNumero && !accion && method === "GET") return sendDocumento(res, documentos.obtener(tipo.id, numero), url.searchParams.get("imprimir") === "1");
    if (esNumero && accion === "anular" && method === "POST") {
      exigir("anular", "anular documentos");
      const body = await readJson(req);
      const motivo = String(body.motivo || "").trim();
      if (!motivo) throw httpError(400, "Escribí el motivo de la anulación.");
      return send(res, 200, documentos.anular(tipo.id, numero, motivo, { liberarAuto: !!body.liberarAuto, usuario: yo }));
    }
  }
  throw httpError(404, "No encontrado.");
}

// ── Subir papeles desde el celular ───────────────────────────────────────────
// La carpeta del auto genera un link (y su QR) que vale 30 minutos y solo sirve para subir papeles a ese
// auto: no deja ver ni borrar nada. En esta PC el servidor solo responde en la misma máquina, así que,
// mientras haya algún link vigente, se abre un segundo puerto en la red local (el Wi-Fi de la agencia)
// que atiende únicamente esas subidas. Cuando vencen todos los links, ese puerto se cierra.
const MOVIL_MS = 30 * 60 * 1000;
const movilLinks = new Map(); // token -> {slug, exp, por: {id, nombre}}
let movilServer = null, movilPuerto = null;
const autoDe = slug => readCars().find(c => c.slug === slug) || leerVendidos().find(v => v.slug === slug) || null;

// Direcciones de esta PC en la red local, la más probable primero (Wi-Fi o cable; las virtuales, al final).
function ipsDeLaRed() {
  const out = [];
  for (const [nombre, lista] of Object.entries(os.networkInterfaces())) for (const a of lista || []) {
    if ((a.family !== "IPv4" && a.family !== 4) || a.internal || /^169\.254\./.test(a.address)) continue;
    const privada = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address);
    const virtual = /vethernet|virtual|vmware|wsl|hyper-v|docker|bluetooth|tailscale|zerotier|hamachi|vpn/i.test(nombre);
    out.push({ ip: a.address, puntaje: (privada ? 4 : 0) - (virtual ? 8 : 0) + (/^192\.168\./.test(a.address) ? 1 : 0) + (/wi-?fi|wlan|inal[aá]mbrica|ethernet/i.test(nombre) ? 2 : 0) });
  }
  // Las virtuales (Hamachi, VPN, máquinas virtuales) solo si no hay otra: el celular no llega por ahí.
  const reales = out.filter(x => x.puntaje >= 0);
  return (reales.length ? reales : out).sort((a, b) => b.puntaje - a.puntaje).map(x => x.ip);
}

function purgarLinks() {
  const ahora = Date.now();
  for (const [t, l] of movilLinks) if (l.exp < ahora) movilLinks.delete(t);
  if (movilServer && !movilLinks.size) { movilServer.close(); movilServer = null; movilPuerto = null; }
}
setInterval(purgarLinks, 60 * 1000).unref();

// Un link sirve mientras no venza, el auto exista y quien lo generó siga activo y con permiso de Documentos.
function linkMovil(token) {
  const l = movilLinks.get(token);
  if (!l || l.exp < Date.now() || !autoDe(l.slug)) return null;
  const u = usuarios.obtener(l.por.id);
  return u && u.activo && u.permisos.includes("documentos") ? l : null;
}

function abrirPuertoMovil() {
  if (movilServer) return Promise.resolve(movilPuerto);
  return new Promise((resolve, reject) => {
    const s = http.createServer((req, res) => { if (!atenderMovil(req, res)) send(res, 404, "No encontrado", { "Content-Type": "text/plain; charset=utf-8" }); });
    const intentar = puerto => {
      const alFallar = e => { if (e.code === "EADDRINUSE" && puerto) intentar(0); else reject(httpError(500, "No se pudo abrir la conexión para el celular.")); };
      s.once("error", alFallar);
      s.listen(puerto, MOVIL_HOST, () => {
        s.off("error", alFallar); s.on("error", e => console.error(e));
        movilServer = s; movilPuerto = s.address().port; resolve(movilPuerto);
      });
    };
    intentar(PORT ? PORT + 1 : 0);
  });
}

async function crearLinkMovil(req, slug, yo) {
  if (!autoDe(slug)) throw httpError(404, "Ese auto no existe.");
  purgarLinks();
  const token = crypto.randomBytes(16).toString("hex"), exp = Date.now() + MOVIL_MS;
  let urls;
  if (LOCAL) {
    const ips = ipsDeLaRed();
    if (!ips.length) throw httpError(503, "Esta PC no está conectada a ninguna red. Conectala al Wi-Fi de la agencia, el mismo que va a usar el celular.");
    movilLinks.set(token, { slug, exp, por: { id: yo.id, nombre: yo.nombre } });
    const puerto = await abrirPuertoMovil();
    urls = ips.map(ip => `http://${ip}:${puerto}/m/${token}`);
  } else {
    // En un hosting, el celular entra por la misma dirección de la web.
    movilLinks.set(token, { slug, exp, por: { id: yo.id, nombre: yo.nombre } });
    const host = String(req.headers.host || "");
    if (!/^[A-Za-z0-9.-]+(:\d+)?$/.test(host)) throw httpError(400, "Dirección inválida.");
    const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https" ? "https" : "http";
    urls = [`${proto}://${host}/m/${token}`];
  }
  return { url: urls[0], otras: urls.slice(1), svg: qr.svg(urls[0]), vence: new Date(exp).toISOString(), puerto: LOCAL ? movilPuerto : null, token };
}

// La página del celular (movil.html) y su API. Devuelve false si el pedido no es para el celular.
function atenderMovil(req, res) {
  let url, route;
  try { url = new URL(req.url, "http://x"); route = decodeURIComponent(url.pathname); } catch { return false; }
  const m = /^\/(m|api\/movil)\/([a-f0-9]{32})$/.exec(route);
  if (!m) return false;
  const [, que, token] = m;
  (async () => {
    if (que === "m") {
      if (req.method !== "GET" && req.method !== "HEAD") throw httpError(405, "Método no permitido.");
      return sendMovil(res);
    }
    const link = linkMovil(token);
    if (!link) throw httpError(410, "Este link venció o ya no sirve. Generá un QR nuevo desde la carpeta del auto, en el panel.");
    const car = autoDe(link.slug), hoy = ahoraArgentina().iso;
    if (req.method === "GET") {
      return send(res, 200, {
        auto: `${car.brand} ${car.model}${car.ver ? " " + car.ver : ""} ${car.year}`.replace(/\s+/g, " "), dominio: (leerPrivados()[link.slug] || {}).dominio || "",
        tipos: TIPOS_PAPEL.filter(t => t.id !== "firmado"), checklist: carpetas.checklist(link.slug, hoy).items,
        vence: new Date(link.exp).toISOString(), maximoMB: MAX_ARCHIVO / 1024 / 1024,
      });
    }
    if (req.method === "POST") {
      if (req.headers.origin && req.headers.origin.replace(/^https?:\/\//, "") !== req.headers.host) throw httpError(403, "Origen no permitido.");
      const q = url.searchParams, buf = await readRaw(req, MAX_ARCHIVO);
      const papel = carpetas.agregar(link.slug, buf, { tipo: q.get("tipo"), nombre: q.get("nombre"), descripcion: q.get("descripcion"), vence: q.get("vence"),
        por: { id: link.por.id, nombre: `${link.por.nombre} (desde el celular)` } });
      return send(res, 201, { ok: true, tipoNombre: papel.tipoNombre, vence: papel.vence, checklist: carpetas.checklist(link.slug, hoy).items });
    }
    throw httpError(405, "Método no permitido.");
  })().catch(e => {
    if (!e.status) console.error(e);
    if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : "Error interno del servidor." });
  });
  return true;
}

function sendMovil(res) {
  const nonce = crypto.randomBytes(12).toString("base64");
  const html = fs.readFileSync(path.join(ROOT, "movil.html"), "utf8").replace("<script>", `<script nonce="${nonce}">`);
  send(res, 200, html, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src blob: data:; connect-src 'self'; base-uri 'none'; form-action 'none'`,
    "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer",
  });
}

const server = http.createServer((req, res) => {
  if (atenderMovil(req, res)) return;
  let url, route;
  try { url = new URL(req.url, "http://x"); route = decodeURIComponent(url.pathname); }
  catch { return send(res, 400, { error: "Dirección inválida." }); }

  if (route.startsWith("/api/")) {
    return api(req, res, route, url).catch(e => {
      if (!e.status) console.error(e);
      if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : "Error interno del servidor." });
    });
  }
  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: "Método no permitido." });

  // Only the public site is served: nothing else in the project folder is reachable (data/privado/ included).
  if (route === "/" || route === "/index.html") return sendPaginaAuto(req, res, null); // la portada, con su vista previa para compartir
  // Link propio de cada auto (/auto/<slug>), para compartirlo: es la misma página, con la foto y el nombre
  // del auto para la vista previa de WhatsApp y las redes. Adentro, la página sigue navegando con #.
  const ma = /^\/auto\/([a-z0-9-]+)\/?$/.exec(route);
  if (ma) return sendPaginaAuto(req, res, ma[1]);
  if (route === "/admin" || route === "/admin.html") return serveFile(res, path.join(ROOT, "admin.html"));
  if (route === "/data/cars.js") return serveFile(res, DATA_FILE);
  if (route === "/data/equipamiento.js") return serveFile(res, path.join(ROOT, "data", "equipamiento.js"));
  if (route === "/data/config.js") { if (!fs.existsSync(CONFIG_FILE)) escribirConfig(leerConfig()); return serveFile(res, CONFIG_FILE); }
  if (route.startsWith("/img/")) {
    const file = path.normalize(path.join(IMG_DIR, route.slice(5)));
    const ext = path.extname(file).toLowerCase();
    if (file.startsWith(IMG_DIR + path.sep) && ext !== ".html" && ext !== ".js" && MIME[ext]) return serveFile(res, file);
  }
  send(res, 404, "No encontrado", { "Content-Type": "text/plain; charset=utf-8" });
});

migrar();
// Al arrancar, data/cars.js se vuelve a escribir desde los datos guardados: así la web refleja los precios
// tildados "Mostrar en la web" (y cualquier cambio de formato) sin tener que editar cada publicación.
{ const cars = readCars(); if (cars.length) writeCars(cars); } // si el archivo no se pudo leer, no se pisa

server.on("error", e => {
  if (e.code === "EADDRINUSE") console.error(`El puerto ${PORT} ya está en uso. Puede que el panel ya esté abierto: probá entrar a http://localhost:${PORT}/admin`);
  else console.error(e);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  const port = server.address().port;
  console.log(`Masiv Motors funcionando.\n  Página:  http://localhost:${port}/\n  Admin:   http://localhost:${port}/admin\n\nDejá esta ventana abierta mientras uses el panel. Para cerrar: Ctrl+C.`);
});
