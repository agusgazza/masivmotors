// Masiv Motors: servidor del sitio y del panel admin. No usa dependencias, se inicia con `node server.js`.
// La página pública es estática (index.html + data/cars.js + img/); este servidor solo hace falta
// para el panel, que es el que escribe data/cars.js y guarda las fotos en img/.
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// ── Acceso al panel ──────────────────────────────────────────────────────────
// Cambiá estos dos valores antes de publicar el sitio en internet.
const ADMIN_USER = process.env.ADMIN_USER || "admin";
const ADMIN_PASS = process.env.ADMIN_PASS || "masiv-1365";

const PORT = Number(process.env.PORT) || 8787;
// Por defecto solo responde en esta PC. En un hosting, definí HOST=0.0.0.0.
const HOST = process.env.HOST || "127.0.0.1";

const ROOT = __dirname;
const DATA_FILE = path.join(ROOT, "data", "cars.js");
const IMG_DIR = path.join(ROOT, "img");
const TRASH_DIR = path.join(ROOT, "data", "papelera");
const DATA_HEADER = "// Publicaciones de Masiv Motors. Este archivo lo escribe el panel admin; no hace falta editarlo a mano.\n";
const MAX_BODY = 150 * 1024 * 1024;
const SESSION_MS = 12 * 60 * 60 * 1000;
const PHOTO_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(jpe?g|png|webp)$/i;
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

// ── Datos ────────────────────────────────────────────────────────────────────
function readCars() {
  if (!fs.existsSync(DATA_FILE)) return [];
  const text = fs.readFileSync(DATA_FILE, "utf8");
  const a = text.indexOf("["), b = text.lastIndexOf("]");
  if (a < 0 || b < a) return [];
  return JSON.parse(text.slice(a, b + 1));
}
function writeCars(cars) {
  const body = DATA_HEADER + "window.MASIV_CARS = [\n" + cars.map(c => "  " + JSON.stringify(c)).join(",\n") + "\n];\n";
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, body, "utf8");
  fs.renameSync(tmp, DATA_FILE);
}

const text = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const int = (v, min, max) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min; };
function slugify(s) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}
function cleanFields(d) {
  return {
    brand: text(d.brand, 40), model: text(d.model, 60), ver: text(d.ver, 80),
    year: int(d.year, 1900, 2100), km: int(d.km, 0, 9999999), price: text(d.price, 30),
    fuel: text(d.fuel, 30), box: text(d.box, 40), color: text(d.color, 30), body: text(d.body, 50),
    hl: (Array.isArray(d.hl) ? d.hl : []).map(h => text(h, 140)).filter(Boolean).slice(0, 20),
    hero: !!d.hero, hidden: !!d.hidden,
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
const stamp = () => new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);

function imageExt(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ".jpg";
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return ".png";
  if (buf.length > 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return ".webp";
  return null;
}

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
      const buf = Buffer.from(p.data.slice(p.data.indexOf(",") + 1), "base64");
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
function readJson(req) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json/i.test(req.headers["content-type"] || "")) return reject(httpError(415, "Se esperaba JSON."));
    const chunks = []; let size = 0;
    req.on("data", c => {
      size += c.length;
      if (size > MAX_BODY) { reject(httpError(413, "Las fotos pesan demasiado. Probá subirlas en tandas más chicas.")); req.destroy(); }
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

async function api(req, res, route) {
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

  const token = sessionToken(req);
  if (route === "/api/logout" && method === "POST") {
    if (token) sessions.delete(token);
    return send(res, 200, { ok: true }, { "Set-Cookie": cookie("", 0) });
  }
  if (!token) throw httpError(401, "Tenés que iniciar sesión.");

  if (route === "/api/cars" && method === "GET") return send(res, 200, readCars());

  if (route === "/api/cars" && method === "POST") {
    const body = await readJson(req);
    const fields = cleanFields(body);
    if (!fields.brand || !fields.model) throw httpError(400, "Completá la marca y el modelo.");
    const cars = readCars();
    const base = slugify(`${fields.brand} ${fields.model} ${fields.year}`) || "auto";
    let slug = base, i = 2;
    while (cars.some(c => c.slug === slug) || fs.existsSync(path.join(IMG_DIR, slug))) slug = base + "-" + i++;
    const car = { slug, ...fields, ...savePhotos(slug, body.photos, body.cover, null) };
    cars.unshift(car);
    writeCars(cars);
    return send(res, 201, car);
  }

  if (route === "/api/order" && method === "POST") {
    const body = await readJson(req);
    const cars = readCars();
    const order = Array.isArray(body.slugs) ? body.slugs : [];
    const sorted = [...order.map(s => cars.find(c => c.slug === s)).filter(Boolean)];
    for (const c of cars) if (!sorted.includes(c)) sorted.push(c);
    writeCars(sorted);
    return send(res, 200, sorted);
  }

  const m = /^\/api\/cars\/([a-z0-9-]+)$/.exec(route);
  if (m) {
    const cars = readCars();
    const idx = cars.findIndex(c => c.slug === m[1]);
    if (idx < 0) throw httpError(404, "Esa publicación ya no existe.");
    if (method === "PUT") {
      const body = await readJson(req);
      const fields = cleanFields(body);
      if (!fields.brand || !fields.model) throw httpError(400, "Completá la marca y el modelo.");
      const car = { slug: m[1], ...fields, ...savePhotos(m[1], body.photos, body.cover, cars[idx]) };
      cars[idx] = car;
      writeCars(cars);
      return send(res, 200, car);
    }
    if (method === "DELETE") {
      const [gone] = cars.splice(idx, 1);
      writeCars(cars);
      const t = stamp();
      moveToTrash(path.join(IMG_DIR, gone.slug), t + "_" + gone.slug);
      fs.mkdirSync(TRASH_DIR, { recursive: true });
      fs.writeFileSync(path.join(TRASH_DIR, t + "_" + gone.slug + ".json"), JSON.stringify(gone, null, 2), "utf8");
      return send(res, 200, { ok: true });
    }
  }
  throw httpError(404, "No encontrado.");
}

const server = http.createServer((req, res) => {
  let route;
  try { route = decodeURIComponent(new URL(req.url, "http://x").pathname); }
  catch { return send(res, 400, { error: "Dirección inválida." }); }

  if (route.startsWith("/api/")) {
    return api(req, res, route).catch(e => {
      if (!e.status) console.error(e);
      if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : "Error interno del servidor." });
    });
  }
  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: "Método no permitido." });

  // Only the public site is served: nothing else in the project folder is reachable.
  if (route === "/" || route === "/index.html") return serveFile(res, path.join(ROOT, "index.html"));
  if (route === "/admin" || route === "/admin.html") return serveFile(res, path.join(ROOT, "admin.html"));
  if (route === "/data/cars.js") return serveFile(res, DATA_FILE);
  if (route.startsWith("/img/")) {
    const file = path.normalize(path.join(ROOT, route));
    const ext = path.extname(file).toLowerCase();
    if (file.startsWith(IMG_DIR + path.sep) && ext !== ".html" && ext !== ".js" && MIME[ext]) return serveFile(res, file);
  }
  send(res, 404, "No encontrado", { "Content-Type": "text/plain; charset=utf-8" });
});

server.on("error", e => {
  if (e.code === "EADDRINUSE") console.error(`El puerto ${PORT} ya está en uso. Puede que el panel ya esté abierto: probá entrar a http://localhost:${PORT}/admin`);
  else console.error(e);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  console.log(`Masiv Motors funcionando.\n  Página:  http://localhost:${PORT}/\n  Admin:   http://localhost:${PORT}/admin\n\nDejá esta ventana abierta mientras uses el panel. Para cerrar: Ctrl+C.`);
});
