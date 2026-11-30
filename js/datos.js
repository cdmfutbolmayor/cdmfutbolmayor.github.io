// Carga de datos con actualización en vivo y respaldo sin conexión.
//
// const almacen = await iniciarDatos({ alCambiar(D, info), alEstado(estado) })
//   estado: 'conectado' | 'sin_conexion'
//   info: { desdeCache: bool, guardadoEn: iso }
// almacen.recargar() · almacen.D
// almacen.pausar(): suelta el canal en vivo y frena el modo consulta (nadie está mirando).
// almacen.reanudar() / almacen.actualizar(): trae los datos y vuelve a abrir el canal.

import { getDb, esErrorDeRed } from './db.js';
import { CONFIG_DEFECTO } from './calculos.js';
import { debounce } from './util.js';

const CLAVE_CACHE = 'nocturno-datos-v1';
const POLLING_MS = 60_000;

function vacio() {
  return { config: { ...CONFIG_DEFECTO }, equipos: [], jugadores: [], fechas: [], partidos: [], goles: [], actividades: [], tarjetas: [], sanciones: [] };
}

function normalizar(D) {
  const base = vacio();
  const out = { ...base, ...D, config: { ...CONFIG_DEFECTO, ...(D.config || {}) } };
  // Las horas vienen como 'HH:MM:SS' desde Postgres; la app usa 'HH:MM'.
  out.partidos = (out.partidos || []).map((p) => ({ ...p, hora: String(p.hora || '').slice(0, 5), dia: String(p.dia || '').slice(0, 10) }));
  out.actividades = (out.actividades || []).map((a) => ({ ...a, hora: String(a.hora || '').slice(0, 5), dia: String(a.dia || '').slice(0, 10) }));
  out.fechas = (out.fechas || []).map((f) => ({ ...f, dia_previsto: String(f.dia_previsto || '').slice(0, 10) }));
  out.config.hora_primer_partido = String(out.config.hora_primer_partido || CONFIG_DEFECTO.hora_primer_partido).slice(0, 5);
  return out;
}

function leerCache() {
  try {
    const raw = localStorage.getItem(CLAVE_CACHE);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function escribirCache(D) {
  try { localStorage.setItem(CLAVE_CACHE, JSON.stringify({ guardadoEn: new Date().toISOString(), D })); } catch { /* lleno o bloqueado */ }
}

export async function iniciarDatos({ alCambiar, alEstado } = {}) {
  const db = await getDb();
  let estado = null;
  let realtimeOk = false;
  let timerPolling = null;
  let pausado = false;
  let quitarCanal = null;
  let canalN = 0; // cada canal abierto tiene su número: los avisos de un canal ya cerrado se ignoran
  let sincronizando = null;

  const almacen = { D: vacio(), db, recargar: null, get pausado() { return pausado; } };

  const ponerEstado = (e) => {
    if (e !== estado) {
      estado = e;
      alEstado && alEstado(e);
    }
  };

  const recargar = async () => {
    try {
      const D = normalizar(await db.listarTodo());
      almacen.D = D;
      escribirCache(D);
      ponerEstado('conectado');
      alCambiar && alCambiar(D, { desdeCache: false });
      return D;
    } catch (err) {
      if (!esErrorDeRed(err)) console.warn('[torneo]', err);
      const c = leerCache();
      if (c && c.D) {
        almacen.D = normalizar(c.D);
        alCambiar && alCambiar(almacen.D, { desdeCache: true, guardadoEn: c.guardadoEn });
      }
      ponerEstado('sin_conexion');
      return almacen.D;
    }
  };
  almacen.recargar = recargar;

  const recargarPronto = debounce(recargar, 1000);

  const arrancarPolling = () => {
    if (timerPolling) return;
    timerPolling = setInterval(() => { if (!realtimeOk && !pausado) recargar(); }, POLLING_MS);
  };
  const pararPolling = () => {
    clearInterval(timerPolling);
    timerPolling = null;
  };

  // Mostrar lo guardado al instante, mientras llega lo nuevo.
  const c = leerCache();
  if (c && c.D) {
    almacen.D = normalizar(c.D);
    alCambiar && alCambiar(almacen.D, { desdeCache: true, guardadoEn: c.guardadoEn, inicial: true });
  }

  await recargar();

  const abrirCanal = () => {
    if (quitarCanal) return;
    const n = ++canalN;
    quitarCanal = db.suscribir(
      () => { if (n === canalN && !pausado) recargarPronto(); },
      (e) => {
        if (n !== canalN || pausado) return;
        const antes = realtimeOk;
        realtimeOk = e === 'conectado';
        if (realtimeOk) {
          pararPolling();
          if (!antes) recargarPronto(); // al volver, traer lo que cambió
        } else {
          arrancarPolling();
        }
      }
    ) || (() => {});
  };
  abrirCanal();
  arrancarPolling();

  // Nadie mira: se suelta el canal en vivo y se frena el modo consulta.
  almacen.pausar = () => {
    if (pausado) return;
    pausado = true;
    canalN++;
    realtimeOk = false;
    pararPolling();
    if (db.soltarCanales) db.soltarCanales();
    else if (quitarCanal) quitarCanal();
    quitarCanal = null;
  };
  // Trae los datos y vuelve a abrir el canal (al volver de la pausa o con el botón de actualizar).
  almacen.actualizar = () => {
    pausado = false;
    abrirCanal();
    arrancarPolling();
    if (!sincronizando) sincronizando = recargar().finally(() => { sincronizando = null; });
    return sincronizando;
  };
  almacen.reanudar = () => (pausado ? almacen.actualizar() : Promise.resolve(almacen.D));

  addEventListener('online', () => { if (!pausado) recargarPronto(); });
  addEventListener('offline', () => ponerEstado('sin_conexion'));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !pausado) recargarPronto();
  });

  return almacen;
}
