// Conexión con Mercado Libre.
//
// Atajo tiene UNA aplicación registrada en Mercado Libre (Client ID y Client Secret). Cada agencia
// conecta su propia cuenta de Mercado Libre a esa aplicación: autoriza en Mercado Libre y el panel
// guarda el permiso (access token, dura unas 6 horas) y el código para renovarlo (refresh token).
// El refresh token es de un solo uso: cada renovación devuelve uno nuevo y el anterior deja de
// servir, así que se guarda siempre el último apenas llega.
//
// Todo queda en data/privado/mercadolibre.json. El Client Secret y los tokens nunca salen del
// servidor: estado() solo dice si están cargados.
//
// En esta PC (sin el sistema publicado en internet) la vuelta de la autorización no puede llegar
// sola al panel: Mercado Libre redirige a la dirección registrada en la aplicación (https) con
// ?code=...&state=..., y quien conecta copia esa dirección de la barra del navegador y la pega en
// el panel. Cuando el sistema esté publicado, la dirección registrada puede ser la del propio panel.
"use strict";
const crypto = require("crypto");

const AUTH_URL = "https://auth.mercadolibre.com.ar/authorization";
const API_URL = "https://api.mercadolibre.com";
const ARCHIVO = "mercadolibre.json";
const PENDIENTE_MS = 20 * 60 * 1000; // el link de autorización vale 20 minutos
const MARGEN_MS = 5 * 60 * 1000;     // se renueva el permiso 5 minutos antes de que venza

function error(status, mensaje) { const e = new Error(mensaje); e.status = status; return e; }

function crearMercadoLibre({ almacen, api = API_URL, auth = AUTH_URL, fetchFn = globalThis.fetch, ahora = () => Date.now() } = {}) {
  const leer = () => almacen.leer(ARCHIVO, {});
  const guardar = d => almacen.escribir(ARCHIVO, d);

  // Pedido a la API de Mercado Libre. Devuelve { status, datos }.
  async function pedir(metodo, ruta, { token, form, json } = {}) {
    const headers = { Accept: "application/json" };
    let body;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (form) { headers["Content-Type"] = "application/x-www-form-urlencoded"; body = new URLSearchParams(form).toString(); }
    if (json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(json); }
    let r;
    try { r = await fetchFn(`${api}${ruta}`, { method: metodo, headers, body, signal: AbortSignal.timeout(20000) }); }
    catch { throw error(502, "No se pudo conectar con Mercado Libre. Revisá la conexión a internet y probá de nuevo."); }
    let datos = null;
    try { datos = await r.json(); } catch {}
    return { status: r.status, datos };
  }
  const mensajeML = d => (d && (d.message || d.error_description || d.error)) || "";

  function estado() {
    const d = leer(), app = d.app || {}, c = d.cuenta;
    return {
      app: { clientId: app.clientId || "", tieneSecret: !!app.clientSecret, redirectUri: app.redirectUri || "" },
      lista: !!(app.clientId && app.clientSecret && app.redirectUri),
      conectada: !!(c && c.refreshToken && !c.cortada),
      cuenta: c ? { userId: c.userId, nickname: c.nickname || "", conectadaEl: c.conectadaEl, conectadaPor: c.conectadaPor || "", cortada: c.cortada || "" } : null,
    };
  }

  // Datos de la aplicación de Atajo. El secret vacío deja el que estaba.
  function configurarApp({ clientId, clientSecret, redirectUri } = {}) {
    const d = leer(), app = { ...(d.app || {}) };
    const id = String(clientId || "").trim();
    if (!/^\d{6,20}$/.test(id)) throw error(400, "El Client ID son solo números (lo ves en el portal de desarrolladores de Mercado Libre).");
    const secret = String(clientSecret || "").trim();
    if (secret && !/^[A-Za-z0-9_-]{10,100}$/.test(secret)) throw error(400, "El Client Secret no parece válido: copialo de nuevo del portal de desarrolladores.");
    if (!secret && !app.clientSecret) throw error(400, "Falta el Client Secret.");
    const uri = String(redirectUri || "").trim();
    let u;
    try { u = new URL(uri); } catch {}
    if (!u || u.protocol !== "https:" || uri.length > 300) throw error(400, "La dirección de retorno tiene que empezar con https:// y ser exactamente la registrada en la aplicación.");
    // Si cambia la aplicación, la cuenta conectada (que autorizó a la anterior) deja de servir.
    if (d.cuenta && app.clientId && app.clientId !== id) delete d.cuenta;
    app.clientId = id; app.redirectUri = uri;
    if (secret) app.clientSecret = secret;
    d.app = app; delete d.pendiente;
    guardar(d);
    return estado();
  }

  // Link para autorizar en Mercado Libre. Lleva un "state" al azar que tiene que volver igual.
  function linkAutorizacion() {
    const d = leer(), app = d.app || {};
    if (!(app.clientId && app.clientSecret && app.redirectUri)) throw error(409, "Primero cargá los datos de la aplicación (Client ID, Client Secret y dirección de retorno).");
    const state = crypto.randomBytes(12).toString("hex");
    d.pendiente = { state, venceEl: ahora() + PENDIENTE_MS };
    guardar(d);
    const q = new URLSearchParams({ response_type: "code", client_id: app.clientId, redirect_uri: app.redirectUri, state });
    return { url: `${auth}?${q}` };
  }

  // Recibe la dirección pegada (o solo el código) y la canjea por el permiso.
  async function conectar(pegado, por) {
    const d = leer(), app = d.app || {}, p = d.pendiente;
    if (!(app.clientId && app.clientSecret && app.redirectUri)) throw error(409, "Primero cargá los datos de la aplicación.");
    const texto = String(pegado || "").trim();
    if (!texto) throw error(400, "Pegá la dirección a la que te llevó Mercado Libre después de autorizar.");
    let code = "", state = null;
    if (/^https?:\/\//i.test(texto)) {
      let u; try { u = new URL(texto); } catch { throw error(400, "La dirección pegada no es válida. Copiala completa de la barra del navegador."); }
      if (u.searchParams.get("error")) throw error(400, "Mercado Libre no autorizó la conexión" + (u.searchParams.get("error_description") ? `: ${u.searchParams.get("error_description")}` : ".") + " Probá de nuevo.");
      code = u.searchParams.get("code") || ""; state = u.searchParams.get("state");
    } else code = texto;
    if (!/^[A-Za-z0-9_-]{6,200}$/.test(code)) throw error(400, "No encontré el código de Mercado Libre en lo que pegaste. Copiá la dirección completa de la barra del navegador, la que tiene \"code=\".");
    if (!p || p.venceEl < ahora()) throw error(409, "El link de autorización venció o no se generó desde este panel. Tocá de nuevo \"Abrir Mercado Libre para autorizar\".");
    if (state !== null && state !== p.state) throw error(400, "Esa dirección no corresponde al último link de autorización de este panel. Tocá de nuevo \"Abrir Mercado Libre para autorizar\".");

    const t = await pedir("POST", "/oauth/token", { form: { grant_type: "authorization_code", client_id: app.clientId, client_secret: app.clientSecret, code, redirect_uri: app.redirectUri } });
    if (t.status !== 200 || !t.datos || !t.datos.access_token) {
      const m = mensajeML(t.datos);
      if (/invalid_grant|expired|used/i.test(m)) throw error(400, "Ese código ya se usó o venció (duran unos minutos). Tocá de nuevo \"Abrir Mercado Libre para autorizar\".");
      if (/invalid_client|unauthorized_client/i.test(m)) throw error(400, "Mercado Libre rechazó los datos de la aplicación: revisá el Client ID y el Client Secret. Si la aplicación todavía está en revisión, hay que esperar a que la aprueben.");
      throw error(502, `Mercado Libre no aceptó la conexión${m ? ` (${m})` : ""}.`);
    }
    if (!t.datos.refresh_token) throw error(400, "Mercado Libre no devolvió el código para renovar el permiso. En el portal de desarrolladores, activá el flujo \"Refresh Token\" en la aplicación y volvé a conectar.");
    const yo = await pedir("GET", "/users/me", { token: t.datos.access_token });
    const nuevo = leer();
    nuevo.cuenta = {
      userId: t.datos.user_id || (yo.datos && yo.datos.id) || null,
      nickname: (yo.datos && yo.datos.nickname) || "",
      accessToken: t.datos.access_token,
      refreshToken: t.datos.refresh_token,
      venceEl: ahora() + (Number(t.datos.expires_in) || 21600) * 1000,
      conectadaEl: new Date(ahora()).toISOString(),
      conectadaPor: por || "",
    };
    delete nuevo.pendiente;
    guardar(nuevo);
    return estado();
  }

  // Renueva el permiso. Un solo refresco a la vez: el refresh token es de un solo uso.
  let refrescando = null;
  function refrescar() {
    if (!refrescando) refrescando = (async () => {
      const d = leer(), app = d.app || {}, c = d.cuenta;
      if (!c || !c.refreshToken || c.cortada) throw error(409, "No hay ninguna cuenta de Mercado Libre conectada.");
      const t = await pedir("POST", "/oauth/token", { form: { grant_type: "refresh_token", client_id: app.clientId, client_secret: app.clientSecret, refresh_token: c.refreshToken } });
      if (t.status !== 200 || !t.datos || !t.datos.access_token || !t.datos.refresh_token) {
        if (t.status >= 400 && t.status < 500) {
          const cortada = leer();
          if (cortada.cuenta) { cortada.cuenta.cortada = "Mercado Libre cortó la conexión (se revocó el permiso o cambió la aplicación). Volvé a conectar la cuenta."; guardar(cortada); }
          throw error(409, "Mercado Libre cortó la conexión. Volvé a conectar la cuenta desde Configuración.");
        }
        throw error(502, "No se pudo renovar el permiso de Mercado Libre. Probá de nuevo en unos minutos.");
      }
      const n = leer();
      if (n.cuenta) {
        n.cuenta.accessToken = t.datos.access_token;
        n.cuenta.refreshToken = t.datos.refresh_token;
        n.cuenta.venceEl = ahora() + (Number(t.datos.expires_in) || 21600) * 1000;
        guardar(n);
      }
      return t.datos.access_token;
    })().finally(() => { refrescando = null; });
    return refrescando;
  }
  async function token() {
    const c = leer().cuenta;
    if (!c || !c.refreshToken) throw error(409, "No hay ninguna cuenta de Mercado Libre conectada.");
    if (c.cortada) throw error(409, c.cortada);
    if (c.accessToken && c.venceEl - MARGEN_MS > ahora()) return c.accessToken;
    return refrescar();
  }

  // Llamada a la API con el permiso de la cuenta conectada. Si Mercado Libre dice que el permiso
  // no sirve (401), se renueva una vez y se reintenta.
  async function llamar(metodo, ruta, json) {
    let r = await pedir(metodo, ruta, { token: await token(), json });
    if (r.status === 401) r = await pedir(metodo, ruta, { token: await refrescar(), json });
    if (r.status === 429) throw error(503, "Mercado Libre está limitando los pedidos. Probá de nuevo en unos minutos.");
    if (r.status >= 400) { const m = mensajeML(r.datos); throw error(r.status >= 500 ? 502 : 400, `Mercado Libre respondió con un error${m ? `: ${m}` : ` (${r.status})`}.`); }
    return r.datos;
  }

  // Comprueba la conexión pidiendo los datos de la cuenta.
  async function probar() {
    const yo = await llamar("GET", "/users/me");
    const d = leer();
    if (d.cuenta && yo && yo.nickname && d.cuenta.nickname !== yo.nickname) { d.cuenta.nickname = yo.nickname; guardar(d); }
    return { userId: yo && yo.id, nickname: (yo && yo.nickname) || "", pais: (yo && yo.site_id) || "" };
  }

  // Desconecta en este panel (borra los permisos guardados). La autorización en Mercado Libre se
  // puede revocar además desde la cuenta de la agencia, en las aplicaciones conectadas.
  function desconectar() {
    const d = leer();
    delete d.cuenta; delete d.pendiente;
    guardar(d);
    return estado();
  }

  return { estado, configurarApp, linkAutorizacion, conectar, llamar, probar, desconectar };
}

module.exports = { crearMercadoLibre, AUTH_URL, API_URL };
