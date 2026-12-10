// Masiv Motors: servidor del sitio y del panel admin. No usa dependencias, se inicia con `node server.js`.
// La página pública es estática (index.html + data/cars.js + img/); este servidor hace falta para el panel,
// que escribe data/cars.js, guarda las fotos en img/ y genera los documentos (recibos de seña).
//
// Datos públicos y privados:
//   data/cars.js    PÚBLICO. Lo que se ve en la web. Nunca lleva patente, precio ni datos de compradores.
//   data/privado/   PRIVADO. Patentes, precios de referencia, compradores, documentos, datos de la empresa.
//                   Está en .gitignore y este servidor no lo sirve nunca: solo se lee a través del panel, con login.
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { crearAlmacen, escribirAtomico } = require("./lib/almacen");
const { crearDocumentos } = require("./lib/documentos");
const { ahoraArgentina } = require("./lib/fechas");
const { buscar: buscarLocalidades } = require("./lib/localidades");
const { crearPermutas } = require("./lib/permutas");
const { normalizar: normalizarWhatsapp } = require("./lib/whatsapp");

// ── Acceso al panel ──────────────────────────────────────────────────────────
// Cambiá estos dos valores antes de publicar el sitio en internet.
const ADMIN_USER = process.env.ADMIN_USER || "admin";
const ADMIN_PASS = process.env.ADMIN_PASS || "masiv-1365";

// Opciones por línea de comandos (--puerto=8788 --datos=otra/carpeta), útiles para pruebas.
const arg = nombre => { const a = process.argv.find(x => x.startsWith(`--${nombre}=`)); return a ? a.slice(nombre.length + 3) : undefined; };
const PORT = Number(arg("puerto") ?? process.env.PORT ?? 8787);
// Por defecto solo responde en esta PC. En un hosting, definí HOST=0.0.0.0.
const HOST = process.env.HOST || "127.0.0.1";

const ROOT = __dirname;
const DATA_DIR = path.resolve(ROOT, arg("datos") || process.env.MASIV_DATOS || "data");
const IMG_DIR = path.resolve(ROOT, arg("img") || process.env.MASIV_IMG || "img");
const DATA_FILE = path.join(DATA_DIR, "cars.js");
const TRASH_DIR = path.join(DATA_DIR, "papelera");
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
const DATA_HEADER = "// Publicaciones de Masiv Motors. Este archivo lo escribe el panel admin; no hace falta editarlo a mano.\n// Es público: nunca pongas acá patentes, precios ni datos de compradores (van en data/privado/).\n";
const MAX_BODY = 150 * 1024 * 1024;
const SESSION_MS = 12 * 60 * 60 * 1000;
const PHOTO_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(jpe?g|png|webp)$/i;
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const DOMINIO = /^([A-Z]{3}\d{3}|[A-Z]{2}\d{3}[A-Z]{2})$/;
const ESTADOS = ["disponible", "senado"];

const almacen = crearAlmacen(path.join(DATA_DIR, "privado"));
// Consultas de permuta de la web: datos personales y fotos, también en data/privado/.
const permutas = crearPermutas({ dir: path.join(DATA_DIR, "privado", "permutas"), papelera: path.join(DATA_DIR, "privado", "papelera", "permutas") });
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
// Solo estos campos llegan a data/cars.js, en este orden. Cualquier otro (precio, patente...) se descarta.
const publico = c => ({
  slug: c.slug, codigo: c.codigo, brand: c.brand, model: c.model, ver: c.ver, year: c.year, km: c.km,
  fuel: c.fuel, box: c.box, color: c.color, body: c.body, hl: c.hl, estado: c.estado || "disponible",
  hidden: !!c.hidden, photos: c.photos, cover: c.cover,
});
function writeCars(cars) {
  const body = DATA_HEADER + "window.MASIV_CARS = [\n" + cars.map(c => "  " + JSON.stringify(publico(c))).join(",\n") + "\n];\n";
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
  return { ...c, dominio: p.dominio || "", precio: p.precio || null, entrega: p.entrega || null, garantia, vendido };
}

// Seña vigente de cada auto: {slug: {numero, fecha}}.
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
    estado: ESTADOS.includes(d.estado) ? d.estado : "disponible",
    hidden: !!d.hidden,
  };
}

// Nada se borra de verdad: lo que se elimina desde el panel va a data/papelera.
function moveToTrash(src, ...destParts) {
  if (!fs.existsSync(src)) return;
  const dest = path.join(TRASH_DIR, ...destParts);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try { fs.renameSync(src, dest); }
  catch { fs.cpSync(src, dest, { recursive: true }); fs.rmSync(src, { recursive: true, force: true }); }
}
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
    const t = stamp();
    for (const old of before) {
      if (old !== coverName && !kept.includes(old) && PHOTO_NAME.test(old)) moveToTrash(path.join(dir, old), slug, t + "_" + old);
    }
  }
  return { photos: kept, cover: coverName };
}

// ── Sesiones ─────────────────────────────────────────────────────────────────
const sessions = new Map();
const failures = new Map();
const sameText = (a, b) => crypto.timingSafeEqual(crypto.createHash("sha256").update(String(a)).digest(), crypto.createHash("sha256").update(String(b)).digest());
function sessionToken(req) {
  const m = /(?:^|;\s*)masiv_admin=([a-f0-9]{64})/.exec(req.headers.cookie || "");
  if (!m) return null;
  const exp = sessions.get(m[1]);
  if (!exp || exp < Date.now()) { sessions.delete(m[1]); return null; }
  return m[1];
}
const cookie = (value, maxAge) => `masiv_admin=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;

// ── HTTP ─────────────────────────────────────────────────────────────────────
function httpError(status, message) { const e = new Error(message); e.status = status; return e; }
function send(res, status, data, headers = {}) {
  const body = typeof data === "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers });
  res.end(body);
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

  if (route === "/api/session" && method === "GET") return send(res, 200, { ok: !!sessionToken(req) });

  if (route === "/api/login" && method === "POST") {
    const ip = req.socket.remoteAddress || "?";
    const f = failures.get(ip) || { n: 0, until: 0 };
    if (f.until > Date.now()) throw httpError(429, "Demasiados intentos. Esperá unos minutos y probá de nuevo.");
    const body = await readJson(req);
    const ok = sameText(body.user, ADMIN_USER) & sameText(body.pass, ADMIN_PASS);
    if (!ok) {
      f.n++;
      if (f.n >= 5) { f.n = 0; f.until = Date.now() + 5 * 60 * 1000; }
      failures.set(ip, f);
      throw httpError(401, "Usuario o contraseña incorrectos.");
    }
    failures.delete(ip);
    const token = crypto.randomBytes(32).toString("hex");
    sessions.set(token, Date.now() + SESSION_MS);
    return send(res, 200, { ok: true }, { "Set-Cookie": cookie(token, SESSION_MS / 1000) });
  }

  // ── Permutas: el formulario público de la web (no pide sesión) ──
  if (route === "/api/permutas" && method === "POST") {
    const ip = req.socket.remoteAddress || "?";
    const hora = Date.now() - 60 * 60 * 1000;
    const previos = (envios.get(ip) || []).filter(t => t > hora);
    if (previos.length >= 5) throw httpError(429, "Ya recibimos varias consultas desde tu conexión. Probá de nuevo en un rato o escribinos por WhatsApp.");
    const body = await readJson(req, MAX_PERMUTA);
    // Campo trampa: es invisible para las personas; si viene completo es un robot. Se responde ok sin guardar.
    if (body.sitio) return send(res, 200, { ok: true });
    const r = permutas.crear(body, { anioActual: +ahoraArgentina().anio });
    envios.set(ip, [...previos, Date.now()]);
    return send(res, 200, { ok: true, id: r.id });
  }

  const token = sessionToken(req);
  if (route === "/api/logout" && method === "POST") {
    if (token) sessions.delete(token);
    return send(res, 200, { ok: true }, { "Set-Cookie": cookie("", 0) });
  }
  // De acá en adelante todo requiere haber iniciado sesión.
  if (!token) throw httpError(401, "Tenés que iniciar sesión.");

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
    if (accion === "eliminar" && method === "POST") { permutas.eliminar(id); return send(res, 200, { ok: true }); }
    if (!accion && method === "POST") { const body = await readJson(req); return send(res, 200, permutas.actualizar(id, body)); }
  }

  // ── Publicaciones ──
  if (route === "/api/cars" && method === "GET") {
    const priv = leerPrivados(), senas = senasVigentes();
    return send(res, 200, readCars().map(c => ({ ...conPrivados(c, priv), sena: senas[c.slug] || null })));
  }

  // Pausar o volver a publicar un auto (sigue en el panel; solo deja de verse en la web).
  const mv = /^\/api\/cars\/([a-z0-9-]+)\/visible$/.exec(route);
  if (mv && method === "POST") {
    const body = await readJson(req);
    const cars = readCars(), c = cars.find(x => x.slug === mv[1]);
    if (!c) throw httpError(404, "Esa publicación ya no está en la web (puede que esté vendida).");
    c.hidden = !body.visible;
    writeCars(cars);
    return send(res, 200, { ok: true, hidden: c.hidden });
  }

  // Autos señados: la seña vigente de cada uno, con el comprador y los montos. La transferencia más cercana, primero.
  if (route === "/api/senas" && method === "GET") {
    const priv = leerPrivados(), cars = readCars();
    const lista = documentos.listar("").filter(d => d.tipo === "recibo-sena" && d.estado === "vigente").map(d => {
      const car = cars.find(c => c.slug === d.slug);
      if (!car) return null;
      const { comprador, operacion: op } = documentos.obtener("recibo-sena", d.numero).doc;
      return { numero: d.numero, fecha: d.fecha, auto: conPrivados(car, priv), comprador, moneda: op.moneda,
        sena: op.monto_sena, precio: op.precio_total, saldo: op.precio_total - op.monto_sena, transferencia: op.fecha_transferencia || "" };
    }).filter(Boolean);
    lista.sort((a, b) => (a.transferencia || "9999").localeCompare(b.transferencia || "9999") || a.fecha.localeCompare(b.fecha));
    return send(res, 200, lista);
  }

  if (route === "/api/cars" && method === "POST") {
    const body = await readJson(req);
    const fields = cleanFields(body);
    if (!fields.brand || !fields.model) throw httpError(400, "Completá la marca y el modelo.");
    const cars = readCars(), priv = leerPrivados();
    const dominio = normalizarDominio(body.dominio), precio = leerPrecio(body);
    validarDominio(dominio, null, cars, priv);
    const base = slugify(`${fields.brand} ${fields.model} ${fields.year}`) || "auto";
    let slug = base, i = 2;
    while (cars.some(c => c.slug === slug) || fs.existsSync(path.join(IMG_DIR, slug))) slug = base + "-" + i++;
    const car = { slug, codigo: siguienteCodigo(cars), ...fields, ...savePhotos(slug, body.photos, body.cover, null) };
    cars.unshift(car);
    priv[slug] = { dominio, precio };
    escribirPrivados(priv);
    writeCars(cars);
    return send(res, 201, conPrivados(car, priv));
  }

  if (route === "/api/order" && method === "POST") {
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
      const body = await readJson(req);
      const fields = cleanFields(body);
      if (!fields.brand || !fields.model) throw httpError(400, "Completá la marca y el modelo.");
      const priv = leerPrivados();
      const dominio = normalizarDominio(body.dominio), precio = leerPrecio(body);
      if (!vendido) validarDominio(dominio, m[1], cars, priv);
      // Con una seña vigente el auto sigue reservado: para volver a disponible hay que anular la seña.
      if (!vendido && fields.estado === "disponible" && senasVigentes()[m[1]]) fields.estado = "senado";
      else if (dominio && !DOMINIO.test(dominio)) throw httpError(400, `La patente "${dominio}" no es válida: tiene que ser AAA000 o AA000AA.`);
      const anterior = vendido ? vendidos[iv] : cars[idx];
      const car = { slug: m[1], codigo: anterior.codigo, ...fields, ...savePhotos(m[1], body.photos, body.cover, anterior) };
      priv[m[1]] = { ...priv[m[1]], dominio, precio };
      escribirPrivados(priv);
      // Un auto vendido se puede corregir, pero sigue vendido y fuera de la web. Su estado no se cambia a mano.
      if (vendido) { vendidos[iv] = { ...publico(car), estado: "vendido", vendidoEl: anterior.vendidoEl }; escribirVendidos(vendidos); }
      else { cars[idx] = car; writeCars(cars); }
      return send(res, 200, autosParaDocumentos.obtener(m[1]));
    }
    if (method === "DELETE") {
      if (vendido) throw httpError(400, "Un auto vendido no se puede eliminar: tiene sus documentos de venta.");
      const [gone] = cars.splice(idx, 1);
      const priv = leerPrivados(), privGone = priv[gone.slug] || null;
      delete priv[gone.slug];
      writeCars(cars);
      escribirPrivados(priv);
      const t = stamp();
      moveToTrash(path.join(IMG_DIR, gone.slug), t + "_" + gone.slug);
      fs.mkdirSync(TRASH_DIR, { recursive: true });
      fs.writeFileSync(path.join(TRASH_DIR, t + "_" + gone.slug + ".json"), JSON.stringify({ ...gone, privado: privGone }, null, 2), "utf8");
      return send(res, 200, { ok: true });
    }
  }

  // ── Vendidos y garantías ──
  if (route === "/api/vendidos" && method === "GET") {
    const priv = leerPrivados(), docs = documentos.listar("");
    return send(res, 200, leerVendidos().map(v => {
      const venta = docs.find(d => d.slug === v.slug && d.tipo === "recibo-venta" && d.estado === "vigente");
      return { ...conPrivados({ ...v, estado: "vendido" }, priv, true), venta: venta ? { numero: venta.numero, fecha: venta.fecha, comprador: venta.comprador } : null };
    }));
  }
  // Garantías vigentes, la que vence primero arriba.
  if (route === "/api/garantias" && method === "GET") {
    const priv = leerPrivados(), hoy = ahoraArgentina().iso;
    const autos = [...readCars(), ...leerVendidos()];
    const lista = [];
    for (const [slug, p] of Object.entries(priv)) {
      if (!p.entrega || p.entrega.garantiaHasta < hoy) continue;
      const car = autos.find(c => c.slug === slug);
      let comprador = "";
      try { comprador = documentos.obtener("entrega", p.entrega.documento).doc.comprador.nombre; } catch {}
      lista.push({ slug, codigo: car ? car.codigo : null, auto: car ? `${car.brand} ${car.model} ${car.year}` : slug, dominio: p.dominio || "", comprador,
        entrega: p.entrega.fecha, hora: p.entrega.hora, hasta: p.entrega.garantiaHasta });
    }
    return send(res, 200, lista.sort((a, b) => a.hasta.localeCompare(b.hasta)));
  }

  // ── WhatsApp de la web ──
  if (route === "/api/config" && method === "GET") return send(res, 200, leerConfig());
  if (route === "/api/config" && method === "PUT") {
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
    if (numero === "prellenado" && method === "GET") return send(res, 200, documentos.prellenar(tipo.id, url.searchParams.get("auto") || ""));
    if (numero === "vista-previa" && method === "POST") return send(res, 200, documentos.vistaPrevia(tipo.id, await readJson(req)));
    if (!numero && method === "POST") return send(res, 201, documentos.generar(tipo.id, await readJson(req)));
    if (esNumero && !accion && method === "GET") return sendDocumento(res, documentos.obtener(tipo.id, numero), url.searchParams.get("imprimir") === "1");
    if (esNumero && accion === "anular" && method === "POST") {
      const body = await readJson(req);
      const motivo = String(body.motivo || "").trim();
      if (!motivo) throw httpError(400, "Escribí el motivo de la anulación.");
      return send(res, 200, documentos.anular(tipo.id, numero, motivo, { liberarAuto: !!body.liberarAuto }));
    }
  }
  throw httpError(404, "No encontrado.");
}

const server = http.createServer((req, res) => {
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
  if (route === "/" || route === "/index.html") return serveFile(res, path.join(ROOT, "index.html"));
  if (route === "/admin" || route === "/admin.html") return serveFile(res, path.join(ROOT, "admin.html"));
  if (route === "/data/cars.js") return serveFile(res, DATA_FILE);
  if (route === "/data/config.js") { if (!fs.existsSync(CONFIG_FILE)) escribirConfig(leerConfig()); return serveFile(res, CONFIG_FILE); }
  if (route.startsWith("/img/")) {
    const file = path.normalize(path.join(IMG_DIR, route.slice(5)));
    const ext = path.extname(file).toLowerCase();
    if (file.startsWith(IMG_DIR + path.sep) && ext !== ".html" && ext !== ".js" && MIME[ext]) return serveFile(res, file);
  }
  send(res, 404, "No encontrado", { "Content-Type": "text/plain; charset=utf-8" });
});

migrar();

server.on("error", e => {
  if (e.code === "EADDRINUSE") console.error(`El puerto ${PORT} ya está en uso. Puede que el panel ya esté abierto: probá entrar a http://localhost:${PORT}/admin`);
  else console.error(e);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  const port = server.address().port;
  console.log(`Masiv Motors funcionando.\n  Página:  http://localhost:${port}/\n  Admin:   http://localhost:${port}/admin\n\nDejá esta ventana abierta mientras uses el panel. Para cerrar: Ctrl+C.`);
});
