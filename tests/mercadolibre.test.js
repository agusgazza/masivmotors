// Conexión con Mercado Libre, con un Mercado Libre simulado: nunca se llama a la API real.
"use strict";
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { crearAlmacen } = require("../lib/almacen");
const { crearMercadoLibre } = require("../lib/mercadolibre");

const APP = { clientId: "585640150361432", clientSecret: "SecretoDePrueba1234567890", redirectUri: "https://github.com/agusgazza/atajo" };

// Mercado Libre simulado. Los refresh tokens son de un solo uso, como en el real.
function simulado({ conRefresh = true } = {}) {
  const pedidos = [];
  let n = 0, refreshVigente = null;
  const validos = new Set();
  const nuevoPar = () => { n++; const a = `APP_USR-acceso-${n}`; refreshVigente = `TG-refresh-${n}`; validos.add(a); return { access_token: a, refresh_token: conRefresh ? refreshVigente : undefined, expires_in: 21600, user_id: 7001, token_type: "Bearer" }; };
  const fetchFn = async (url, op = {}) => {
    const u = new URL(url), cuerpo = op.body && op.headers["Content-Type"].includes("urlencoded") ? Object.fromEntries(new URLSearchParams(op.body)) : op.body ? JSON.parse(op.body) : null;
    pedidos.push({ metodo: op.method || "GET", ruta: u.pathname, cuerpo, auth: op.headers && op.headers.Authorization });
    const resp = (status, datos) => ({ status, json: async () => datos });
    if (u.pathname === "/oauth/token") {
      if (cuerpo.client_secret !== APP.clientSecret) return resp(401, { error: "invalid_client" });
      if (cuerpo.grant_type === "authorization_code") return cuerpo.code === "TG-codigo-bueno" ? resp(200, nuevoPar()) : resp(400, { error: "invalid_grant", message: "code expired" });
      if (cuerpo.grant_type === "refresh_token") {
        if (simulado.revocado || cuerpo.refresh_token !== refreshVigente) return resp(400, { error: "invalid_grant" });
        await new Promise(r => setTimeout(r, 20));
        return resp(200, nuevoPar());
      }
    }
    const token = (op.headers.Authorization || "").replace("Bearer ", "");
    if (!validos.has(token)) return resp(401, { message: "invalid access token" });
    if (u.pathname === "/users/me") return resp(200, { id: 7001, nickname: "AGENCIA_PRUEBA", site_id: "MLA" });
    return resp(404, { message: "not_found" });
  };
  return { fetchFn, pedidos, invalidar: () => validos.clear() };
}

const temporales = [];
after(() => { for (const d of temporales) fs.rmSync(d, { recursive: true, force: true }); });
function armar(opciones) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "masiv-ml-"));
  temporales.push(dir);
  const almacen = crearAlmacen(dir);
  const ml = simulado(opciones);
  let reloj = Date.parse("2026-12-29T12:00:00Z");
  const api = crearMercadoLibre({ almacen, api: "https://api.ml.test", auth: "https://auth.ml.test/authorization", fetchFn: ml.fetchFn, ahora: () => reloj });
  return { api, ml, almacen, dir, avanzar: ms => { reloj += ms; }, archivo: () => JSON.parse(fs.readFileSync(path.join(dir, "mercadolibre.json"), "utf8")) };
}
async function conectar(t) {
  t.api.configurarApp(APP);
  const { url } = t.api.linkAutorizacion();
  const state = new URL(url).searchParams.get("state");
  return t.api.conectar(`${APP.redirectUri}?code=TG-codigo-bueno&state=${state}`, "Administrador");
}

test("mercado libre: datos de la aplicación validados; el secret nunca sale en el estado", () => {
  const t = armar();
  assert.equal(t.api.estado().lista, false);
  assert.throws(() => t.api.configurarApp({ ...APP, clientId: "abc" }), /solo números/);
  assert.throws(() => t.api.configurarApp({ ...APP, clientSecret: "" }), /Falta el Client Secret/);
  assert.throws(() => t.api.configurarApp({ ...APP, redirectUri: "http://localhost:8787/x" }), /https/);
  const e = t.api.configurarApp(APP);
  assert.equal(e.lista, true);
  assert.equal(e.app.tieneSecret, true);
  assert.ok(!JSON.stringify(e).includes(APP.clientSecret), "el estado no trae el secret");
  // Sin secret nuevo, se conserva el que estaba.
  t.api.configurarApp({ ...APP, clientSecret: "" });
  assert.equal(t.archivo().app.clientSecret, APP.clientSecret);
});

test("mercado libre: autorizar con state, pegar la dirección y quedar conectada; los permisos no salen en el estado", async () => {
  const t = armar();
  assert.throws(() => t.api.linkAutorizacion(), /Primero cargá los datos/);
  t.api.configurarApp(APP);
  const { url } = t.api.linkAutorizacion();
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, "https://auth.ml.test/authorization");
  assert.equal(u.searchParams.get("client_id"), APP.clientId);
  assert.equal(u.searchParams.get("redirect_uri"), APP.redirectUri);
  assert.equal(u.searchParams.get("response_type"), "code");
  const state = u.searchParams.get("state");
  assert.match(state, /^[a-f0-9]{24}$/);

  await assert.rejects(t.api.conectar(`${APP.redirectUri}?code=TG-codigo-bueno&state=otro`), /no corresponde/);
  await assert.rejects(t.api.conectar(`${APP.redirectUri}?error=access_denied&error_description=El usuario no autorizo`), /no autorizó/);
  await assert.rejects(t.api.conectar("hola que tal"), /No encontré el código/);
  await assert.rejects(t.api.conectar(`${APP.redirectUri}?code=TG-vencido&state=${state}`), /ya se usó o venció/);

  const e = await t.api.conectar(`${APP.redirectUri}?code=TG-codigo-bueno&state=${state}`, "Administrador");
  assert.equal(e.conectada, true);
  assert.equal(e.cuenta.nickname, "AGENCIA_PRUEBA");
  assert.equal(e.cuenta.userId, 7001);
  assert.equal(e.cuenta.conectadaPor, "Administrador");
  assert.ok(!/APP_USR|TG-refresh|Secreto/.test(JSON.stringify(e)), "ni tokens ni secret en el estado");
  const canje = t.ml.pedidos.find(p => p.ruta === "/oauth/token" && p.cuerpo.code === "TG-codigo-bueno");
  assert.equal(canje.cuerpo.redirect_uri, APP.redirectUri);
  assert.equal(t.archivo().cuenta.refreshToken, "TG-refresh-1");
  // El link de autorización se usa una sola vez.
  await assert.rejects(t.api.conectar(`${APP.redirectUri}?code=TG-codigo-bueno&state=${state}`), /venció o no se generó/);
});

test("mercado libre: el link de autorización vence a los 20 minutos", async () => {
  const t = armar();
  t.api.configurarApp(APP);
  const state = new URL(t.api.linkAutorizacion().url).searchParams.get("state");
  t.avanzar(21 * 60 * 1000);
  await assert.rejects(t.api.conectar(`${APP.redirectUri}?code=TG-codigo-bueno&state=${state}`), /venció/);
});

test("mercado libre: sin refresh token no se conecta y explica qué activar", async () => {
  const t = armar({ conRefresh: false });
  await assert.rejects(conectar(t), /Refresh Token/);
  assert.equal(t.api.estado().conectada, false);
});

test("mercado libre: el permiso se renueva solo, una sola vez aunque haya pedidos a la vez, y se guarda el refresh nuevo", async () => {
  const t = armar();
  await conectar(t);
  assert.equal((await t.api.probar()).nickname, "AGENCIA_PRUEBA");
  t.avanzar(6 * 60 * 60 * 1000); // venció el permiso
  const r = await Promise.all([t.api.llamar("GET", "/users/me"), t.api.llamar("GET", "/users/me"), t.api.llamar("GET", "/users/me")]);
  assert.ok(r.every(x => x.nickname === "AGENCIA_PRUEBA"));
  assert.equal(t.ml.pedidos.filter(p => p.cuerpo && p.cuerpo.grant_type === "refresh_token").length, 1, "un solo refresco");
  assert.equal(t.archivo().cuenta.refreshToken, "TG-refresh-2");
  // Si Mercado Libre invalida el permiso antes de tiempo (401), se renueva y se reintenta.
  t.ml.invalidar();
  assert.equal((await t.api.llamar("GET", "/users/me")).nickname, "AGENCIA_PRUEBA");
  assert.equal(t.archivo().cuenta.refreshToken, "TG-refresh-3");
});

test("mercado libre: si se revoca el permiso, la cuenta queda cortada y pide volver a conectar", async () => {
  const t = armar();
  await conectar(t);
  t.avanzar(7 * 60 * 60 * 1000);
  simuladoRevocado(true);
  try {
    await assert.rejects(t.api.llamar("GET", "/users/me"), /Volvé a conectar/);
    const e = t.api.estado();
    assert.equal(e.conectada, false);
    assert.match(e.cuenta.cortada, /Volvé a conectar/);
    await assert.rejects(t.api.probar(), /Volvé a conectar/);
  } finally { simuladoRevocado(false); }
  // Desconectar borra los permisos guardados.
  const d = t.api.desconectar();
  assert.equal(d.cuenta, null);
  assert.equal(t.archivo().cuenta, undefined);
});
function simuladoRevocado(v) { simulado.revocado = v; }

test("mercado libre: cambiar de aplicación desconecta la cuenta (autorizó a la anterior)", async () => {
  const t = armar();
  await conectar(t);
  t.api.configurarApp({ ...APP, redirectUri: "https://otra.example/ml" });
  assert.equal(t.api.estado().conectada, true, "cambiar solo la dirección no desconecta");
  t.api.configurarApp({ ...APP, clientId: "123456789" });
  assert.equal(t.api.estado().conectada, false);
});
