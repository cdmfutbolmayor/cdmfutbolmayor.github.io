// Panel admin del torneo.
import { getDb, MODO, esErrorDeRed } from './db.js';
import { ADMIN_VERSION } from './config.js';
import { iniciarDatos } from './datos.js';
import {
  cfg, calcularTabla, calcularGoleadores, fechasOrdenadas, fechaEnCurso, esReprogramado, libresDeFecha, SIN_IDENTIFICAR,
  armarCruces, resolverCruces, hayPlayoff, primeraFaseTerminada, ganadorPartido, NOMBRE_DESEMPATE, NOMBRE_RONDA,
  nombreCruce, tieneResultado, CONFIG_DEFECTO, parsearOrigen,
  calcularSanciones, suspendidoPara, suspendidosProximaFecha, gruposParaSorteo, equiposParaDescalificar,
  resultadoSinJugadores, marcadorOficial, pesos, NOMBRE_TARJETA, claveJugadorDe,
  cuerpoTecnicoDe, MAX_CUERPO_TECNICO, tarjetasParaMostrar, tarjetasDeFecha, rojasDeFecha,
} from './calculos.js';
import {
  armarFixture, armarPlayoff, moverFechaEnCadena, ordenAlCambiar, puedeRegenerarFixture, itemsDeFecha, estadoSorteo, plantillaFixture, diasDeJuego,
} from './fixture.js';
import { esc, plural, fechaLarga, fechaLargaMin, fechaCorta, hora, esFeriadoEspecial, normalizarNombre, ordinal, parseISO } from './util.js';
import { protegerSalida } from './salida.js';
import { elegirJugador } from './elegir-jugador.js';
import {
  ICONO, escudo, mapaEquipos, nombreLado, aviso, dialogo, confirmar, hayPenales, lineaPartido, extrasPartido, filaActividad,
  libresHTML, selectorFecha, icoTarjeta, textoFinAnticipado, insigniasJugador, leyendaInsignias, INSIGNIAS,
} from './ui.js';
import {
  placaPartido, placaFecha, placaTarjetas, placaTabla, placaGoleadores, placaProxima, placaPlayoff, placaFixture, archivoDePlaca, compartirArchivos, TIPOS_PLACA,
} from './placas.js';

const app = document.getElementById('app');

// ¿Se llegó desde el link del mail (invitación o "olvidé mi contraseña")?
const LLEGO_PARA_CREAR_CLAVE = new URLSearchParams(location.search).has('crear-clave')
  || /type=(invite|recovery)/.test(location.hash);
const LINK_VENCIDO = /error_code=otp_expired|error=access_denied/.test(location.hash);

/** Adónde vuelve el link del mail: esta misma página con ?crear-clave=1 */
function urlCrearClave() {
  return `${location.origin}${location.pathname}?crear-clave=1`;
}
let db;
let almacen;

const estado = {
  vista: 'resultados',
  conectado: true,
  yo: null,        // { id, email, nombre, rol }
  nombres: {},     // user_id → nombre, para "Cargó Juan"
  usuarios: null,  // lista de la pantalla Usuarios
  // Resultados
  fechaRes: null,
  partido: null,
  directo: null, // partido en carga directa
  correccion: null, // { id, foto }: partido terminado que el admin está corrigiendo (sigue "finalizado")
  // Fixture
  fechaFix: null,
  abierto: null,
  borrador: null, // { id, tabla, dia, hora }: día y hora escritos en el editor abierto, sin guardar
  // Equipos
  equipo: null,
  nuevoJugador: '',
  nuevoCt: '',
};

const D = () => almacen.D;
const soyAdmin = () => !!estado.yo && estado.yo.rol === 'admin';
/** El cargador usa Resultados, Fixture, Equipos y ve Sanciones (sin editar). Formato y Usuarios, solo admin. */
const puedeVer = (vista) => soyAdmin() || ['resultados', 'fixture', 'equipos', 'sanciones'].includes(vista);
const nombreDe = (userId) => (userId && estado.nombres[userId]) || null;

// ── Guardado ───────────────────────────────────────────────

const pendientes = [];
let reintentando = false;

/** reintentar: false → si no hay conexión no queda en la cola (quien llama deja el dato en pantalla para probar de nuevo). */
async function guardar(fn, { ok, recargar = true, reintentar: encolar = true } = {}) {
  try {
    const r = await fn();
    if (recargar) await almacen.recargar();
    if (ok) aviso(ok, 'ok', 1800);
    return r ?? true;
  } catch (err) {
    if (esErrorDeRed(err) && !encolar) {
      aviso('Sin conexión. No se guardó.', 'error', 4500);
    } else if (esErrorDeRed(err)) {
      aviso('Sin conexión. No se guardó. Lo vamos a reintentar solo.', 'error', 4500);
      pendientes.push(fn);
      estado.conectado = false;
      pintarCabecera();
    } else {
      console.warn('[torneo]', err);
      aviso(err && err.message && !err.detalle ? err.message : 'No se pudo guardar. Probá de nuevo.', 'error', 4500);
    }
    return null;
  }
}

async function reintentar() {
  if (reintentando || !pendientes.length || navigator.onLine === false) return;
  reintentando = true;
  try {
    while (pendientes.length) {
      await pendientes[0]();
      pendientes.shift();
    }
    await almacen.recargar();
    aviso('Listo: se guardó lo que había quedado pendiente.', 'ok');
  } catch (err) {
    if (!esErrorDeRed(err)) { pendientes.shift(); console.warn('[torneo]', err); }
  } finally {
    reintentando = false;
  }
}
setInterval(reintentar, 5000);
addEventListener('online', reintentar);

/** Cambia el dato en pantalla al instante y después lo guarda. */
function optimista(tabla, id, cambios) {
  const fila = (D()[tabla] || []).find((x) => x.id === id);
  if (fila) Object.assign(fila, cambios);
  render();
  return guardar(() => db.actualizar(tabla, id, cambios));
}

// ── Render seguro (no pisar lo que se está escribiendo) ───

let renderPendiente = false;
function renderSiSePuede() {
  const a = document.activeElement;
  if (a && a.closest && a.closest('main') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'checkbox') {
    renderPendiente = true;
    return;
  }
  render();
}
document.addEventListener('focusout', () => {
  if (renderPendiente) setTimeout(() => { if (renderPendiente) { renderPendiente = false; renderSiSePuede(); } }, 150);
});

// ── Estructura ─────────────────────────────────────────────

const MENU = [
  ['resultados', 'Resultados', ICONO.resultados],
  ['fixture', 'Fixture', ICONO.calendario],
  ['equipos', 'Equipos', ICONO.equipos],
  ['sanciones', 'Sanciones', ICONO.tarjeta],
  ['formato', 'Formato', ICONO.formato],
  ['usuarios', 'Usuarios', ICONO.usuarios],
];

function esqueleto() {
  app.innerHTML = `
    <header class="cabecera"><div id="cab"></div>
      <div class="cab-derecha">
        <span class="cab-fila"><span id="conexion" class="conexion"></span><span id="rol" class="etiqueta-rol" hidden></span></span>
        <a class="ver-web" href="../" target="_blank" rel="noopener">${ICONO.enlace}Ver la web pública</a>
      </div>
      <div id="cab-fecha" class="cab-fecha" hidden></div>
      <div id="cab-aviso" class="cab-aviso" role="status" hidden></div>
    </header>
    ${MODO === 'demo' ? '<div class="banda prueba">Modo de prueba: los datos quedan guardados solo en este navegador.</div>' : ''}
    <main class="contenido" id="contenido"></main>
    <p class="pie version">Versión ${ADMIN_VERSION}</p>
    <nav class="menu-inferior" aria-label="Secciones del panel">
      ${MENU.filter(([k]) => puedeVer(k)).map(([k, l, i]) => `<button data-vista="${k}">${i}<span>${l}</span></button>`).join('')}
    </nav>`;
}

function pintarCabecera() {
  if (!almacen) return;
  const titulos = { resultados: soyAdmin() ? 'Panel del torneo' : 'Carga de resultados', fixture: 'Fixture y días', equipos: 'Equipos', sanciones: 'Sanciones', formato: 'Formato del torneo', usuarios: 'Usuarios' };
  const c = cfg(D());
  let sub = c.nombre;
  if (estado.vista === 'resultados') {
    const f = fechaResultados();
    if (f) sub += ` · ${tituloFecha(f)} · ${fechaLarga(f.dia_previsto)}`;
  } else if (estado.vista === 'fixture') {
    const dias = (c.dias_juego || []).map((d) => ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'][d]);
    sub = `Días de juego: ${dias.join(' y ')}`;
  } else if (estado.vista === 'equipos') {
    const eqs = D().equipos.filter((e) => e.activo !== false);
    const con = eqs.filter((e) => D().jugadores.some((j) => j.equipo_id === e.id)).length;
    sub = `${plural(eqs.length, 'equipo', 'equipos')} · ${con} con plantel`;
  } else if (estado.vista === 'formato') {
    sub = hayPlayoff(D()) ? 'El playoff ya está armado' : 'Se puede cambiar hasta que se arme el playoff';
  } else if (estado.vista === 'usuarios') {
    sub = 'Quién puede cargar datos del torneo';
  } else if (estado.vista === 'sanciones') {
    sub = soyAdmin() ? 'Amarillas acumuladas y suspensiones' : 'Amarillas y suspensiones · solo para ver';
  }
  const cab = document.getElementById('cab');
  if (!cab) return;
  const lista = estado.vista === 'resultados' && !estado.partido;
  const fechaLista = lista ? fechaResultados() : null;
  if (lista) {
    const quien = estado.yo?.nombre || estado.yo?.email || '';
    cab.innerHTML = `<div class="marca"><img class="logo" src="../assets/logo-mitre-75.jpg" alt="Escudo C.D. Mitre" width="36" height="44">
      <div><div class="titulo">${esc(c.nombre || 'Nocturno Comercial')}</div><div class="subtitulo">Panel${quien ? ` · ${esc(quien)}` : ''}</div></div></div>`;
  } else {
    cab.innerHTML = `<div class="titulo">${esc(titulos[estado.vista])}</div><div class="subtitulo">${esc(sub)}</div>`;
  }
  const rol = document.getElementById('rol');
  rol.hidden = !lista;
  cab.closest('.cabecera').classList.toggle('lista', lista);
  rol.textContent = soyAdmin() ? 'ADMIN' : 'CARGA';
  const cf = document.getElementById('cab-fecha');
  cf.hidden = !fechaLista;
  cf.innerHTML = fechaLista ? selectorFecha(D(), fechaLista) : '';
  const av = document.getElementById('cab-aviso');
  const corr = estado.vista === 'resultados' && corrigiendo(partidoActual());
  av.hidden = !corr;
  av.textContent = corr ? 'Estás corrigiendo un partido terminado. En la web sigue como Final.' : '';
  const cx = document.getElementById('conexion');
  cx.className = `conexion ${estado.conectado ? 'ok' : 'no'}`;
  cx.textContent = estado.conectado ? 'Conectado' : 'Sin conexión';
  document.querySelectorAll('[data-vista]').forEach((b) => {
    if (b.dataset.vista === estado.vista) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
}

function render() {
  if (!almacen) return;
  renderPendiente = false;
  pintarCabecera();
  if (!puedeVer(estado.vista)) estado.vista = 'resultados';
  const vistas = { resultados: vistaResultados, fixture: vistaFixture, equipos: vistaEquipos, sanciones: vistaSanciones, formato: vistaFormato, usuarios: vistaUsuarios };
  document.getElementById('contenido').innerHTML = vistas[estado.vista]();
}

function tituloFecha(f) {
  return f.fase === 'playoff' ? (f.nombre || `Fecha ${f.numero}`) : `Fecha ${f.numero}`;
}

function chipsFechas(seleccion, accion) {
  return `<div class="chips-fechas" role="group" aria-label="Fechas">${fechasOrdenadas(D()).map((f) => `
    <button class="chip-fecha" data-accion="${accion}" data-id="${f.id}" aria-pressed="${seleccion && seleccion.id === f.id}">
      <small>${f.fase === 'playoff' ? esc(abreviarRonda(f.nombre)) : 'Fecha'}</small><b>${f.numero}</b>
    </button>`).join('')}</div>`;
}

function abreviarRonda(n) {
  return ({ Semifinales: 'Semis', 'Final del playoff': 'Final P.', 'Gran final': 'Gran final', 'Cuartos de final': 'Cuartos', '3er puesto': '3º', Final: 'Final' })[n] || 'Playoff';
}

function chipEstado(p, fecha) {
  if (p.estado === 'finalizado') return '<span class="chip fin">Terminado</span>';
  if (p.estado === 'en_juego') return '<span class="chip vivo">En juego</span>';
  if (p.estado === 'suspendido') return '<span class="chip susp">Suspendido</span>';
  if (esReprogramado(p, fecha)) return `<span class="chip reprog">${esc(fechaCorta(p.dia))} ${esc(hora(p.hora))}</span>`;
  return `<span class="chip">${esc(hora(p.hora))}</span>`;
}

function textoPartido(p, eqs) {
  const res = tieneResultado(p) && p.estado !== 'programado' ? ` ${p.goles_local} – ${p.goles_visitante} ` : ' – ';
  return `${nombreLado(p, 'local', eqs)}${res}${nombreLado(p, 'visitante', eqs)}`;
}

// ═════════════════════════════════════════════════════════════
// RESULTADOS
// ═════════════════════════════════════════════════════════════

function fechaResultados() {
  const fechas = fechasOrdenadas(D());
  return fechas.find((f) => f.id === estado.fechaRes) || fechaEnCurso(D());
}

function vistaResultados() {
  if (estado.partido) {
    const p = D().partidos.find((x) => x.id === estado.partido);
    if (p) return vistaCarga(p);
    estado.partido = null;
  }
  const f = fechaResultados();
  if (!f) {
    return soyAdmin()
      ? `<div class="tarjeta pad"><p style="margin:0">Todavía no hay fixture. Primero cargá los equipos y después armá el fixture.</p>
      <button class="btn primario" data-vista="fixture">Ir a Fixture</button></div>`
      : `<div class="tarjeta pad"><p style="margin:0">Todavía no hay fixture armado.</p></div>${bloqueCuenta()}`;
  }
  const eqs = mapaEquipos(D());
  const items = itemsDeFecha(D(), f);
  const filas = items.map((it) => (it.tipo === 'actividad' ? filaActividad(it) : filaResultado(it, f, eqs))).join('');
  return `
    ${avisosReglamento()}
    ${tarjetaDestacada(items.filter((x) => x.tipo === 'partido'), eqs)}
    <section class="tarjeta" aria-label="Partidos de la fecha">
      <div class="tarjeta-cab seccion">Todos los partidos de la fecha</div>
      ${filas || '<div class="vacio">Esta fecha no tiene partidos.</div>'}
      ${libresHTML(D(), f)}
    </section>
    <section class="tarjeta pad">
      <span style="font-weight:700">Placas para WhatsApp</span>
      <div class="placas">
        ${TIPOS_PLACA.map((t) => `<button class="btn" data-accion="placa" data-tipo="${t.id}">${ICONO.compartir}<span>${esc(t.texto)}</span></button>`).join('')}
      </div>
    </section>
    ${soyAdmin() ? '' : bloqueCuenta()}`;
}

const LAPIZ = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
const PLAY = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';

/** "Cargó Juan · 2 goles · 1 roja" (lo que esté en cero no se muestra). */
function resumenCarga(p) {
  if (p.estado !== 'en_juego' && p.estado !== 'finalizado') return '';
  const nombre = nombreDe(p.actualizado_por);
  const goles = D().goles.filter((g) => g.partido_id === p.id).length;
  const tarj = tarjetasParaMostrar(D(), new Set([p.id])); // la doble amarilla es 1 roja
  const am = tarj.reduce((s, x) => s + x.amarillas, 0);
  const ro = tarj.reduce((s, x) => s + x.rojas, 0);
  const partes = [];
  if (nombre) partes.push(p.estado === 'en_juego' ? `Lo está cargando ${nombre}` : `Cargó ${nombre}`);
  if (goles) partes.push(plural(goles, 'gol', 'goles'));
  if (am) partes.push(plural(am, 'amarilla', 'amarillas'));
  if (ro) partes.push(plural(ro, 'roja', 'rojas'));
  return partes.join(' · ');
}

/** Una fila de la lista: igual que en la web, más qué se cargó y qué se puede hacer. */
function filaResultado(p, f, eqs) {
  const definido = p.local_id && p.visitante_id;
  let accion = '';
  if (p.estado === 'en_juego') accion = '<span class="pastilla vivo">Seguir cargando ›</span>';
  else if (p.estado === 'finalizado') accion = soyAdmin() ? `<span class="accion-txt">${LAPIZ}Corregir</span>` : '<span class="accion-txt">Ver ›</span>';
  else if (p.estado === 'suspendido') accion = '<span class="accion-txt">Ver ›</span>';
  else if (definido) accion = '<span class="pastilla">Cargar resultado ›</span>';
  const resumen = resumenCarga(p);
  return `
    <button class="partido partido-btn" data-accion="abrir-partido" data-id="${p.id}">
      ${lineaPartido(p, f, eqs)}
      ${resumen || accion ? `<span class="p-carga"><span class="resumen">${esc(resumen)}</span>${accion}</span>` : ''}
      ${extrasPartido(p, f, eqs)}
    </button>`;
}

/**
 * Avisos del reglamento arriba de Resultados (solo admin):
 * empatados en todo que necesitan el sorteo, y equipos que no se presentaron 2 veces.
 */
function avisosReglamento() {
  if (!soyAdmin()) return '';
  const res = [];
  if (gruposParaSorteo(calcularTabla(D())).length) {
    res.push(`<div class="alerta" role="status"><b>Hay equipos empatados en todo. Cargá el resultado del sorteo.</b>
      <button class="btn" style="margin-top:8px;width:100%" data-accion="cargar-sorteo">Cargar el sorteo</button></div>`);
  }
  for (const e of equiposParaDescalificar(D())) {
    res.push(`<div class="alerta" role="status">${esc(e.nombre)} no se presentó ${e.veces === 2 ? '2 veces' : `${e.veces} veces`}: según el reglamento queda descalificado.
      <button class="btn" style="margin-top:8px;width:100%" data-accion="ver-equipo" data-id="${e.id}">Ir al equipo</button></div>`);
  }
  return res.join('');
}

/** "Hoy", "Mañana" o el día. */
function cuandoEs(iso) {
  if (!iso) return '';
  const d = parseISO(iso);
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const dias = Math.round((d - hoy) / 86400000);
  if (dias === 0) return 'Hoy';
  if (dias === 1) return 'Mañana';
  return fechaLarga(iso);
}

/** Arriba de todo: el partido en juego, o el próximo a jugar. Si la fecha terminó, nada. */
function tarjetaDestacada(ps, eqs) {
  const vivo = ps.find((p) => p.estado === 'en_juego');
  const proximo = vivo ? null : ps
    .filter((p) => p.estado === 'programado' && p.local_id && p.visitante_id)
    .sort((x, y) => String(x.dia).localeCompare(String(y.dia)) || String(x.hora).localeCompare(String(y.hora)))[0];
  const p = vivo || proximo;
  if (!p) return '';
  const lado = (l) => {
    const eq = eqs.get(p[`${l}_id`]);
    return `<div class="d-lado">${escudo(eq, 40)}<span class="n">${esc(nombreLado(p, l, eqs))}</span></div>`;
  };
  if (vivo) {
    const quien = nombreDe(p.actualizado_por);
    return `
    <section class="tarjeta destacada" aria-label="Partido en juego">
      <div class="d-titulo vivo"><span class="punto" aria-hidden="true"></span>EN JUEGO</div>
      <div class="d-cuerpo">
        ${lado('local')}
        <div class="d-centro"><span class="d-marcador" aria-label="${p.goles_local ?? 0} a ${p.goles_visitante ?? 0}">${p.goles_local ?? 0} – ${p.goles_visitante ?? 0}</span>
          ${quien ? `<span class="d-sub">Lo está cargando ${esc(quien)}</span>` : ''}</div>
        ${lado('visitante')}
      </div>
      <div class="d-pie"><button class="btn grande ancho vivo" data-accion="abrir-partido" data-id="${p.id}">Seguir cargando</button></div>
    </section>`;
  }
  return `
    <section class="tarjeta destacada" aria-label="Próximo partido">
      <div class="d-titulo">PRÓXIMO PARTIDO</div>
      <div class="d-cuerpo">
        ${lado('local')}
        <div class="d-centro"><span class="d-hora">${esc(hora(p.hora))}</span><span class="d-sub">${esc(cuandoEs(p.dia))}</span></div>
        ${lado('visitante')}
      </div>
      <div class="d-pie"><button class="btn grande ancho primario" data-accion="empezar-partido" data-id="${p.id}">${PLAY}Empezar partido</button></div>
    </section>`;
}

/** Para el cargador (que no tiene menú): quién está conectado y cerrar sesión. */
function bloqueCuenta() {
  return `<section class="tarjeta pad">
      <span class="ayuda">Entraste como ${esc(estado.yo?.nombre || estado.yo?.email || '')} · cargás resultados</span>
      <button class="btn" data-accion="salir">${ICONO.salir}Cerrar sesión</button>
    </section>`;
}

function vistaCarga(p) {
  const eqs = mapaEquipos(D());
  const f = D().fechas.find((x) => x.id === p.fecha_id);
  const L = eqs.get(p.local_id);
  const V = eqs.get(p.visitante_id);
  const titulo = p.ronda === 'todos' ? `${tituloFecha(f)} · ${fechaLarga(p.dia)} · ${hora(p.hora)}` : `${nombreCruce(p.ronda, p.llave)} · ${fechaLarga(p.dia)} · ${hora(p.hora)}`;
  const corr = corrigiendo(p);
  const volver = `<button class="volver" data-accion="${corr ? 'listo-correccion' : 'cerrar-partido'}">‹ Partidos de la fecha</button>`;

  if (!L || !V) {
    return `${volver}<div class="tarjeta pad"><span style="font-weight:700">${esc(titulo)}</span>
      <p style="margin:0">Este cruce todavía no está definido: <b>${esc(nombreLado(p, 'local', eqs))}</b> contra <b>${esc(nombreLado(p, 'visitante', eqs))}</b>.</p>
      <p class="ayuda">Se completa solo cuando terminen los partidos anteriores.</p></div>`;
  }

  // Carga directa: el partido sigue "programado" (no se ve en la web) hasta que se guarda el resultado.
  const directo = p.estado === 'programado' && (estado.directo === p.id || tieneCargaDirecta(p));
  if (p.estado === 'suspendido' || (p.estado === 'programado' && !directo)) {
    return `${volver}
      <section class="tarjeta pad">
        <span class="ayuda">${esc(titulo)}</span>
        <div style="display:flex;align-items:center;justify-content:center;gap:14px;padding:8px 0">
          <div style="display:flex;flex-direction:column;align-items:center;gap:6px;flex:1;min-width:0">${escudo(L, 48)}<b style="text-align:center">${esc(L.nombre)}</b></div>
          <span style="font-family:var(--titulos);font-size:22px;color:var(--sec)">vs</span>
          <div style="display:flex;flex-direction:column;align-items:center;gap:6px;flex:1;min-width:0">${escudo(V, 48)}<b style="text-align:center">${esc(V.nombre)}</b></div>
        </div>
        ${p.estado === 'suspendido' ? '<div class="alerta">Este partido está suspendido.</div>' : ''}
        ${p.estado === 'suspendido'
          ? (soyAdmin() ? '<button class="btn grande primario" data-accion="reprogramar-partido">Volver a programarlo</button>' : '<p class="ayuda">Para volver a programarlo, avisale a un admin.</p>')
          : '<button class="btn grande primario" data-accion="empezar">Empezar partido</button>'}
        ${p.estado === 'programado' ? `<button class="btn grande secundario" data-accion="carga-directa">Cargar el resultado directo</button>
          <p class="ayuda">Para un partido ya jugado: ponés los goles, los autores y las tarjetas, y lo guardás de una. No hace falta empezarlo ni terminarlo.</p>` : ''}
        ${p.estado === 'programado' ? '<button class="btn peligro" data-accion="suspender">Suspender partido</button>' : ''}
        ${botonesNoPresento(L, V)}
        <p class="ayuda">Para cambiar el día o la hora, andá a Fixture.</p>
      </section>`;
  }

  // En el modo corrección el partido sigue "finalizado", pero se puede editar todo
  // (menos un partido dado por no presentado: ahí los goles no cuentan; se deshace con "Borrar resultado").
  const fin = (p.estado === 'finalizado' && !corr) || (p.estado === 'finalizado' && !!p.no_presentado);
  const finAnticipado = textoFinAnticipado(p, eqs);
  const goles = D().goles.filter((g) => g.partido_id === p.id).sort((a, b) => (a.minuto ?? 999) - (b.minuto ?? 999) || String(a.created_at).localeCompare(String(b.created_at)));
  // El marcador sale de los goles: "+" agrega un gol de ese equipo y "−" quita el último.
  const golesDe = (eq) => goles.filter((x) => x.equipo_id === eq.id).length;
  const lado = (l, eq) => `
    <div class="lado">
      ${escudo(eq, 40)}
      <span class="n">${esc(eq.nombre)}</span>
      <div class="ctrl">
        <button class="btn-gol" data-accion="restar" data-lado="${l}" aria-label="Quitar el último gol de ${esc(eq.nombre)}" ${fin || !golesDe(eq) ? 'disabled' : ''}>${ICONO.menos}</button>
        <span class="goles" aria-live="polite">${golesDe(eq)}</span>
        <button class="btn-gol mas" data-accion="sumar" data-lado="${l}" aria-label="Agregar gol de ${esc(eq.nombre)}" ${fin ? 'disabled' : ''}>${ICONO.mas}</button>
      </div>
    </div>`;

  const empatado = Number(p.goles_local ?? 0) === Number(p.goles_visitante ?? 0);
  const penales = p.ronda !== 'todos' && empatado;

  return `${volver}
    <section class="tarjeta pad" style="gap:14px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        ${p.estado === 'finalizado' ? `<span class="chip fin">${corr ? 'Terminado · corrigiendo' : 'Terminado'}</span>` : directo ? '<span class="chip">Carga del resultado</span>' : '<span class="estado-vivo">EN JUEGO</span>'}
        <span class="ayuda" style="text-align:right">${esc(titulo)}</span>
      </div>
      <div class="marcador-adm">${lado('local', L)}${lado('visitante', V)}</div>
      ${finAnticipado ? `<div class="alerta" role="status"><b>${esc(finAnticipado)}.</b> ${p.no_presentado
        ? `Se le dio el partido 1 a 0 a ${esc(eqs.get(p.no_presentado === L.id ? V.id : L.id)?.nombre || '')}. Los goles cargados no cuentan.`
        : `Resultado oficial: ${esc(L.nombre)} ${p.goles_local ?? 0} – ${p.goles_visitante ?? 0} ${esc(V.nombre)}.`}
        ${soyAdmin() ? ' Para deshacerlo, usá "Borrar resultado".' : ''}</div>` : ''}
      ${directo ? '<p class="ayuda">Todavía no se ve en la web: aparece cuando tocás "Guardar resultado".</p>' : ''}
      ${penales ? `
        <div style="border-top:1px solid var(--borde);padding-top:12px;display:flex;flex-direction:column;gap:8px">
          <span style="font-weight:700">Penales</span>
          <div class="dos">
            <label class="campo">${esc(L.nombre)}<input type="number" inputmode="numeric" min="0" max="99" data-campo="penales_local" value="${p.penales_local ?? ''}" ${fin ? 'disabled' : ''}></label>
            <label class="campo">${esc(V.nombre)}<input type="number" inputmode="numeric" min="0" max="99" data-campo="penales_visitante" value="${p.penales_visitante ?? ''}" ${fin ? 'disabled' : ''}></label>
          </div>
        </div>` : ''}
    </section>

    <section class="tarjeta pad" style="gap:10px">
      <span style="font-weight:700">Goles</span>
      ${goles.length ? goles.map((x) => {
        const eq = eqs.get(x.equipo_id);
        const quien = nombreDe(x.cargado_por);
        const cuerpo = `${escudo(eq, 22)}<span class="n">${esc(x.jugador_nombre)}${x.en_contra ? ' <small>(en contra)</small>' : ''}${x.minuto !== null && x.minuto !== undefined ? ` <small>${x.minuto}'</small>` : ''}${quien ? `<small style="display:block">Cargó ${esc(quien)}</small>` : ''}</span>`;
        return fin
          ? `<div class="gol-item">${cuerpo}</div>`
          : `<button class="gol-item editable" data-accion="editar-gol" data-id="${x.id}" aria-label="Editar gol de ${esc(x.jugador_nombre)}">${cuerpo}<span class="editar">${LAPIZ}</span></button>`;
      }).join('') : '<span class="ayuda">Todavía no hay goles cargados.</span>'}
      ${fin ? '' : `
      <div style="display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--borde);padding-top:10px">
        <span class="ayuda">¿Para quién es el gol?</span>
        <div class="equipo-btns">
          ${[L, V].map((e) => `<button class="btn" data-accion="gol-equipo" data-id="${e.id}">${escudo(e, 20)}<span>${esc(e.nombre)}</span></button>`).join('')}
        </div>
        <p class="ayuda">Tocá un gol cargado para cambiarle el jugador, el minuto o el equipo.</p>
      </div>`}
    </section>

    ${seccionTarjetas(p, L, V, fin)}

    <div style="display:flex;flex-direction:column;gap:8px">
      ${corr
        ? '<button class="btn grande primario" data-accion="listo-correccion">Listo</button>'
        : fin
        ? (soyAdmin() ? `<button class="btn grande" data-accion="corregir">${LAPIZ}Corregir resultado</button>` : '<p class="ayuda" style="text-align:center">Para corregir un partido terminado, avisale a un admin.</p>')
        : `<button class="btn grande primario" data-accion="terminar">${directo ? 'Guardar resultado' : 'Terminar partido'}</button>`}
      ${directo ? '' : `<button class="btn grande" data-accion="placa-partido">${ICONO.compartir}Compartir placa del resultado</button>`}
      ${p.estado === 'finalizado' ? '' : '<button class="btn" data-accion="sin-jugadores">Terminar por falta de jugadores</button>'}
      ${p.estado === 'finalizado' || directo ? '' : '<button class="btn peligro" data-accion="suspender">Suspender partido</button>'}
      ${p.estado === 'finalizado' ? '' : botonesNoPresento(L, V)}
      ${soyAdmin() && (p.estado === 'finalizado' || p.estado === 'en_juego' || (directo && tieneCargaDirecta(p)))
        ? `<button class="btn peligro" data-accion="borrar-resultado">${ICONO.borrar}Borrar resultado</button>
           <p class="ayuda" style="text-align:center">Borra goles, tarjetas y marcador: el partido queda como si no se hubiera jugado.</p>`
        : ''}
    </div>`;
}

/** "No se presentó [Equipo]": solo admin, antes de que el partido termine. */
function botonesNoPresento(L, V) {
  if (!soyAdmin()) return '';
  return `<div style="display:flex;flex-direction:column;gap:6px;border-top:1px solid var(--borde);padding-top:10px">
      ${[L, V].map((e) => `<button class="btn peligro" data-accion="no-presento" data-equipo="${e.id}">No se presentó ${esc(e.nombre)}</button>`).join('')}
      <p class="ayuda">Si a los 15 minutos de tolerancia no tiene 5 jugadores, pierde 1 a 0.</p>
    </div>`;
}

/** ¿El partido programado ya tiene algo cargado (marcador, goles o tarjetas)? Entonces se sigue en carga directa. */
function tieneCargaDirecta(p) {
  // El marcador sale de los goles: lo que cuenta es si hay goles o tarjetas cargados
  // (un 0-0 guardado de un partido que se volvió a programar no es una carga empezada).
  return D().goles.some((g) => g.partido_id === p.id) || (D().tarjetas || []).some((t) => t.partido_id === p.id);
}

function seccionTarjetas(p, L, V, fin) {
  const eqs = mapaEquipos(D());
  const lista = (D().tarjetas || []).filter((t) => t.partido_id === p.id)
    .sort((a, b) => (a.minuto ?? 999) - (b.minuto ?? 999) || String(a.created_at).localeCompare(String(b.created_at)));
  return `
    <section class="tarjeta pad" style="gap:10px">
      <span style="font-weight:700">Tarjetas</span>
      ${lista.length ? lista.map((x) => {
        const cuerpo = `${icoTarjeta(x.tipo)}
          ${escudo(eqs.get(x.equipo_id), 22)}
          <span class="n">${esc(x.jugador_nombre)}${x.tipo === 'doble_amarilla' ? ' <small>(doble amarilla, expulsado)</small>' : ''}${x.minuto !== null && x.minuto !== undefined ? ` <small>${x.minuto}'</small>` : ''}</span>`;
        return fin
          ? `<div class="gol-item">${cuerpo}</div>`
          : `<button class="gol-item editable" data-accion="editar-tarjeta" data-id="${x.id}" aria-label="Editar ${esc((NOMBRE_TARJETA[x.tipo] || '').toLowerCase())} de ${esc(x.jugador_nombre)}">${cuerpo}<span class="editar">${LAPIZ}</span></button>`;
      }).join('') : '<span class="ayuda">Sin tarjetas.</span>'}
      ${fin ? '' : `
      <div class="tarjetas-equipos">
        ${[L, V].map((e) => `<div class="tarjeta-eq">
          <span class="eq">${escudo(e, 20)}<span>${esc(e.nombre)}</span></span>
          <button class="btn" data-accion="nueva-tarjeta" data-equipo="${e.id}" data-tipo="amarilla" aria-label="Amarilla para ${esc(e.nombre)}"><span class="ico-tarjeta amarilla" aria-hidden="true"></span>Amarilla</button>
          <button class="btn" data-accion="nueva-tarjeta" data-equipo="${e.id}" data-tipo="roja" aria-label="Roja para ${esc(e.nombre)}"><span class="ico-tarjeta roja" aria-hidden="true"></span>Roja</button>
          <button class="btn doble" data-accion="nueva-tarjeta" data-equipo="${e.id}" data-tipo="doble_amarilla" aria-label="Segunda amarilla (expulsión) para ${esc(e.nombre)}"><span class="ico-tarjeta doble" aria-hidden="true"></span>Segunda amarilla (expulsión)</button>
        </div>`).join('')}
      </div>`}
    </section>`;
}

// ── Elegir jugador (ventana) y editar sin borrar ──────────

const mismoNombre = (a, b) => normalizarNombre(a).toLowerCase() === normalizarNombre(b).toLowerCase();

/** Lo que el jugador ya tiene en el torneo: "2 goles", "1 amarilla". */
function datoJugador(tipo, j) {
  const suyo = (x) => (x.jugador_id ? x.jugador_id === j.id : x.equipo_id === j.equipo_id && mismoNombre(x.jugador_nombre, j.nombre));
  if (tipo === 'gol') {
    const n = D().goles.filter((g) => !g.en_contra && suyo(g)).length;
    return n ? plural(n, 'gol', 'goles') : '';
  }
  if (tipo === 'doble_amarilla') {
    // Para la segunda amarilla, lo que importa es si ya tiene una en este partido
    const p = partidoActual();
    return p && (D().tarjetas || []).some((t) => t.partido_id === p.id && t.tipo === 'amarilla' && suyo(t)) ? 'Amarilla en este partido' : '';
  }
  const n = (D().tarjetas || []).filter((t) => t.tipo === tipo && suyo(t)).length;
  return n ? plural(n, tipo, `${tipo}s`) : '';
}

function plantelPara(tipo) {
  return (equipoId) => D().jugadores
    .filter((j) => j.equipo_id === equipoId && j.activo !== false)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    .map((j) => ({ id: j.id, nombre: j.nombre, dato: datoJugador(tipo, j) }));
}

function ventanaJugador(p, opciones) {
  const eqs = mapaEquipos(D());
  return elegirJugador({ equipos: [eqs.get(p.local_id), eqs.get(p.visitante_id)], jugadores: plantelPara(opciones.tipo), ...opciones });
}

/** Aviso suave (no bloquea): el jugador elegido estaba suspendido para este partido. */
function avisarSiSuspendido(p, fila) {
  if (!fila || fila.jugador_nombre === SIN_IDENTIFICAR) return;
  const j = suspendidoPara(D(), p, fila);
  if (j) aviso(`Ojo: ${fila.jugador_nombre} estaba suspendido para este partido. Se guardó igual.`, 'info', 6000);
}

/** Del resultado de la ventana a jugador_id / jugador_nombre (y lo suma al plantel si se pidió). */
async function jugadorElegido(p, r) {
  if (r.sinIdentificar) return { jugador_id: null, jugador_nombre: SIN_IDENTIFICAR };
  const rival = r.equipoId === p.local_id ? p.visitante_id : p.local_id;
  const deQuien = r.enContra ? rival : r.equipoId;
  const buscar = () => (r.jugadorId ? D().jugadores.find((j) => j.id === r.jugadorId) : null)
    || D().jugadores.find((j) => j.equipo_id === deQuien && mismoNombre(j.nombre, r.nombre));
  const nombre = normalizarNombre(r.nombre);
  let j = buscar();
  if (!j && r.agregarAlPlantel) {
    await agregarJugadores(deQuien, [nombre]);
    j = buscar();
  }
  return { jugador_id: j ? j.id : null, jugador_nombre: j ? j.nombre : nombre };
}

/** Un gol o tarjeta recién cargado todavía tiene id provisorio: se trae de la base y se busca el mismo. */
async function idReal(tabla, fila) {
  if (!String(fila.id).startsWith('tmp-')) return fila.id;
  const { partido_id: pid, equipo_id: eq, jugador_nombre: n } = fila;
  await almacen.recargar();
  const x = (D()[tabla] || []).filter((y) => y.partido_id === pid && y.equipo_id === eq && y.jugador_nombre === n)
    .sort((a, c) => String(c.created_at).localeCompare(String(a.created_at)))[0];
  return x ? x.id : null;
}

async function nuevoGol(equipoId) {
  const p = partidoActual();
  const r = await ventanaJugador(p, { tipo: 'gol', equipoId });
  if (!r) return;
  const jug = await jugadorElegido(p, r);
  const fila = { partido_id: p.id, equipo_id: r.equipoId, ...jug, en_contra: !!r.enContra && !r.sinIdentificar, minuto: r.minuto };
  // Gol en contra: el jugador es del rival
  avisarSiSuspendido(p, { ...jug, equipo_id: fila.en_contra ? (r.equipoId === p.local_id ? p.visitante_id : p.local_id) : r.equipoId });
  // En pantalla al instante; el marcador lo recalcula la base a partir de los goles.
  const lado = r.equipoId === p.local_id ? 'local' : 'visitante';
  p[`goles_${lado}`] = (Number(p[`goles_${lado}`]) || 0) + 1;
  D().goles.push({ ...fila, id: `tmp-${Date.now()}`, created_at: new Date().toISOString(), cargado_por: estado.yo?.id });
  render();
  const ok = await guardar(() => db.insertar('goles', [fila]), { ok: 'Gol cargado' });
  if (!ok) { await almacen.recargar(); render(); }
}

async function editarGol(id) {
  const p = partidoActual();
  const g = D().goles.find((x) => x.id === id);
  if (!p || !g) return;
  const r = await ventanaJugador(p, {
    tipo: 'gol', editar: true, equipoId: g.equipo_id, enContra: !!g.en_contra, minuto: g.minuto ?? '',
    actual: { jugadorId: g.jugador_id, nombre: g.jugador_nombre, sinIdentificar: g.jugador_nombre === SIN_IDENTIFICAR },
  });
  if (!r) return;
  if (r.eliminar) { await quitarGol(id); return; }
  const real = await idReal('goles', g);
  if (!real) { render(); return; }
  const jug = await jugadorElegido(p, r);
  const cambios = { equipo_id: r.equipoId, ...jug, en_contra: !!r.enContra && !r.sinIdentificar, minuto: r.minuto };
  const fila = D().goles.find((x) => x.id === real);
  if (fila) Object.assign(fila, cambios);
  render();
  const ok = await guardar(() => db.actualizar('goles', real, cambios), { ok: 'Gol corregido' });
  if (!ok) { await almacen.recargar(); render(); }
}

async function nuevaTarjeta(equipoId, tipoPedido) {
  const p = partidoActual();
  const r = await ventanaJugador(p, { tipo: tipoPedido, equipoId });
  if (!r) return;
  const jug = await jugadorElegido(p, r);
  // Forma única de la doble amarilla: la 1ª amarilla + una fila 'doble_amarilla'.
  // Una 2ª amarilla al mismo jugador en el mismo partido se guarda como doble amarilla.
  let tipo = tipoPedido;
  const clave = claveJugadorDe(D().jugadores);
  const suyas = (D().tarjetas || []).filter((t) => t.partido_id === p.id && clave(t) === clave({ ...jug, equipo_id: r.equipoId }));
  if (tipo === 'amarilla' && suyas.some((t) => t.tipo === 'amarilla') && !suyas.some((t) => t.tipo === 'doble_amarilla')) {
    tipo = 'doble_amarilla';
  }
  const fila = { partido_id: p.id, equipo_id: r.equipoId, ...jug, tipo, minuto: r.minuto };
  avisarSiSuspendido(p, fila);
  if (!D().tarjetas) almacen.D.tarjetas = [];
  D().tarjetas.push({ ...fila, id: `tmp-${Date.now()}`, created_at: new Date().toISOString() });
  render();
  const textos = {
    amarilla: 'Amarilla cargada', roja: 'Roja cargada',
    doble_amarilla: tipoPedido === 'amarilla' ? 'Era su segunda amarilla: quedó como doble amarilla (expulsión)' : 'Doble amarilla cargada (expulsión)',
  };
  const ok = await guardar(() => db.insertar('tarjetas', [fila]), { ok: textos[tipo] });
  if (!ok) { await almacen.recargar(); render(); }
}

async function editarTarjeta(id) {
  const p = partidoActual();
  const t = (D().tarjetas || []).find((x) => x.id === id);
  if (!p || !t) return;
  const r = await ventanaJugador(p, {
    tipo: t.tipo, editar: true, equipoId: t.equipo_id, minuto: t.minuto ?? '',
    actual: { jugadorId: t.jugador_id, nombre: t.jugador_nombre },
  });
  if (!r) return;
  const real = await idReal('tarjetas', t);
  if (!real) { render(); return; }
  if (r.eliminar) {
    almacen.D.tarjetas = D().tarjetas.filter((x) => x.id !== real);
    render();
    await guardar(() => db.borrar('tarjetas', [real]), { ok: 'Tarjeta eliminada' });
    return;
  }
  const jug = await jugadorElegido(p, r);
  const cambios = { ...jug, minuto: r.minuto };
  const fila = D().tarjetas.find((x) => x.id === real);
  if (fila) Object.assign(fila, cambios);
  render();
  const ok = await guardar(() => db.actualizar('tarjetas', real, cambios), { ok: 'Tarjeta corregida' });
  if (!ok) { await almacen.recargar(); render(); }
}

function partidoActual() {
  return D().partidos.find((x) => x.id === estado.partido);
}

async function quitarGol(id) {
  const p = partidoActual();
  let g = D().goles.find((x) => x.id === id);
  if (!g) return;
  // Recién cargado: todavía no tiene su id de la base
  id = await idReal('goles', g);
  g = D().goles.find((x) => x.id === id);
  if (!g) return;
  const lado = g.equipo_id === p.local_id ? 'local' : 'visitante';
  const nuevo = Math.max(0, (Number(p[`goles_${lado}`]) || 0) - 1);
  p[`goles_${lado}`] = nuevo;
  almacen.D.goles = D().goles.filter((x) => x.id !== id);
  render();
  const r = await guardar(() => db.borrar('goles', [id]), { ok: 'Gol quitado' });
  if (!r) { await almacen.recargar(); render(); }
}

async function terminarPartido() {
  const p = partidoActual();
  const gl = D().goles.filter((x) => x.partido_id === p.id && x.equipo_id === p.local_id).length;
  const gv = D().goles.filter((x) => x.partido_id === p.id && x.equipo_id === p.visitante_id).length;
  const empate = gl === gv;
  if (p.ronda !== 'todos' && empate) {
    if (!hayPenales(p) || Number(p.penales_local) === Number(p.penales_visitante)) {
      aviso('Empataron: cargá los penales (con un ganador) antes de terminar.', 'error', 4500);
      return;
    }
  }
  const eqs = mapaEquipos(D());
  const directo = p.estado === 'programado';
  const marcador = `${nombreLado(p, 'local', eqs)} ${gl} – ${gv} ${nombreLado(p, 'visitante', eqs)}`;
  const ok = directo
    ? await confirmar(`¿Guardar el resultado ${marcador}? Va a aparecer en la web como terminado.`, { si: 'Guardar' })
    : await confirmar(`¿Terminar el partido ${marcador}?`, { si: 'Terminar' });
  if (!ok) return;
  estado.directo = null;
  const definidos = () => D().partidos.filter((x) => x.ronda !== 'todos').reduce((n, x) => n + (x.local_id ? 1 : 0) + (x.visitante_id ? 1 : 0), 0);
  const antes = definidos();
  const r = await guardar(() => db.cambiarEstado(p.id, 'finalizado'), { ok: directo ? 'Resultado guardado' : 'Partido terminado' });
  // Los ganadores pasan solos al cruce siguiente (lo hace la base al terminar)
  if (r && p.ronda !== 'todos' && definidos() > antes) aviso('Se actualizaron los cruces siguientes.', 'ok');
}

// ── Modo corrección (solo admin): el partido sigue "finalizado" ──

/** ¿El admin está corrigiendo este partido terminado? */
function corrigiendo(p) {
  return !!p && p.estado === 'finalizado' && soyAdmin() && estado.correccion?.id === p.id;
}

/** Lo cargado en el partido, para saber al final si se cambió algo. */
function fotoPartido(p) {
  const goles = D().goles.filter((x) => x.partido_id === p.id)
    .map((x) => JSON.stringify([x.equipo_id, x.jugador_id || null, x.jugador_nombre, !!x.en_contra, x.minuto ?? null])).sort();
  const tarjetas = (D().tarjetas || []).filter((x) => x.partido_id === p.id)
    .map((x) => JSON.stringify([x.equipo_id, x.tipo, x.jugador_id || null, x.jugador_nombre, x.minuto ?? null])).sort();
  return JSON.stringify([goles, tarjetas, p.penales_local ?? null, p.penales_visitante ?? null]);
}

function empezarCorreccion(p) {
  estado.correccion = { id: p.id, foto: fotoPartido(p) };
}

/** Cruces siguientes donde ya está el equipo que pasó y que con la corrección cambiaría. */
function crucesQueCambian(p, gl, gv) {
  const r = ganadorPartido({ ...p, estado: 'finalizado', goles_local: gl, goles_visitante: gv });
  if (!r) return [];
  const res = [];
  for (const x of D().partidos) {
    if (x.ronda === 'todos') continue;
    for (const lado of ['local', 'visitante']) {
      const o = parsearOrigen(x[`${lado}_origen`]);
      if (!o || o.tipo === 'posicion' || o.ronda !== p.ronda || Number(o.llave) !== Number(p.llave)) continue;
      const ahora = o.tipo === 'ganador' ? r.ganador : r.perdedor;
      const antes = x[`${lado}_id`];
      if (antes && antes !== ahora) res.push({ partido: x, antes, ahora });
    }
  }
  return res;
}

/** "Listo": guarda la corrección (el partido sigue terminado) y vuelve a la lista. */
async function terminarCorreccion() {
  let p = partidoActual();
  const salir = () => { estado.correccion = null; estado.partido = null; render(); scrollTo(0, 0); };
  if (!corrigiendo(p) || fotoPartido(p) === estado.correccion.foto) { salir(); return; }
  // Datos frescos: el cruce siguiente pudo empezar en otro celular hace un momento.
  if (p.ronda !== 'todos') {
    try { await almacen.recargar(); } catch (e) { if (!esErrorDeRed(e)) console.warn('[torneo]', e); }
    p = partidoActual();
    if (!corrigiendo(p)) { salir(); return; }
  }
  const gl =D().goles.filter((x) => x.partido_id === p.id && x.equipo_id === p.local_id).length;
  const gv = D().goles.filter((x) => x.partido_id === p.id && x.equipo_id === p.visitante_id).length;
  if (p.ronda !== 'todos') {
    if (gl === gv && (!hayPenales(p) || Number(p.penales_local) === Number(p.penales_visitante))) {
      aviso('Quedaron empatados: cargá los penales (con un ganador) para terminar la corrección.', 'error', 4500);
      return;
    }
    const cambios = crucesQueCambian(p, gl, gv);
    if (cambios.length) {
      const eqs = mapaEquipos(D());
      const nombre = (id) => eqs.get(id)?.nombre || '';
      const jugados = cambios.filter((c) => c.partido.estado !== 'programado');
      if (jugados.length) {
        aviso(`Con la corrección cambia quién pasó, pero ${nombreCruce(jugados[0].partido.ronda, jugados[0].partido.llave)} ya se empezó a jugar. Dejá el resultado como estaba, o primero borrá el resultado de ese partido.`, 'error', 7000);
        return;
      }
      const lista = cambios.map((c) => `en ${nombreCruce(c.partido.ronda, c.partido.llave)} va ${nombre(c.ahora)} en lugar de ${nombre(c.antes)}`).join(', y ');
      const ok = await confirmar(`Con la corrección cambia quién pasó: ${lista}. ¿Actualizamos el cruce siguiente?`, { si: 'Actualizar el cruce' });
      if (!ok) return;
    }
  }
  // Vuelve a confirmarlo como terminado: recalcula el marcador, registra quién corrigió y,
  // en el playoff, actualiza el cruce siguiente. El estado no cambia.
  const r = await guardar(() => db.cambiarEstado(p.id, 'finalizado'), { ok: 'Corrección guardada' });
  if (r) salir();
}

/** Cambia el estado del partido por la función de la base (respeta los permisos de cada rol). */
async function cambiarEstado(nuevo, opciones) {
  const p = partidoActual();
  p.estado = nuevo;
  render();
  const r = await guardar(() => db.cambiarEstado(p.id, nuevo), opciones);
  if (!r) { await almacen.recargar(); render(); }
  return r;
}


// ═════════════════════════════════════════════════════════════
// FIXTURE
// ═════════════════════════════════════════════════════════════

function fechaFixture() {
  const fechas = fechasOrdenadas(D());
  return fechas.find((f) => f.id === estado.fechaFix) || fechaEnCurso(D());
}

function vistaFixture() {
  const ed = true; // admin y cargador editan el fixture
  const hayTodos = D().fechas.some((f) => f.fase === 'todos');
  const activos = D().equipos.filter((e) => e.activo !== false);
  const c = cfg(D());
  if (!hayTodos) return vistaSorteo(activos, c);
  const f = fechaFixture();
  const eqs = mapaEquipos(D());
  const items = itemsDeFecha(D(), f);
  const feriado = esFeriadoEspecial(f.dia_previsto);
  const filas = items.map((it) => {
    const key = it.id;
    const abierto = estado.abierto === key;
    const escrito = abierto && estado.borrador?.id === key ? estado.borrador : {};
    const act = it.tipo === 'actividad';
    const reprog = !act && esReprogramado(it, f);
    const txt = act ? it.titulo : `${nombreLado(it, 'local', eqs)} vs ${nombreLado(it, 'visitante', eqs)}`;
    const sub = `${fechaLarga(it.dia)} · ${hora(it.hora)}${reprog ? ' · reprogramado' : ''}${!act && it.ronda !== 'todos' ? ` · ${nombreCruce(it.ronda, it.llave)}` : ''}${!act && it.estado === 'finalizado' ? ' · terminado' : ''}${!act && it.estado === 'suspendido' ? ' · suspendido' : ''}`;
    return `
      <div class="${act ? 'actividad-adm' : ''}" style="border-top:1px solid var(--borde)">
        <div class="fila" style="border-top:0">
          <span class="txt">${act ? '<span style="font-size:11px;font-weight:700;letter-spacing:.5px;color:#5b4a00;display:block">FUERA DEL TORNEO</span>' : ''}<span style="font-weight:600">${esc(txt)}</span><span class="sub ${reprog ? 'reprog' : ''}">${esc(sub)}</span></span>
          ${ed ? `<button class="btn-icono borde" data-accion="abrir-item" data-id="${key}" aria-label="Cambiar día y hora de ${esc(txt)}" aria-expanded="${abierto}">${ICONO.calendario}</button>` : ''}
        </div>
        ${abierto && ed ? `
          <div class="editor">
            ${act ? `<label class="campo">Qué se juega<input data-item="${key}" data-tipo="${it.tipo}" data-campo="titulo" value="${esc(it.titulo)}"></label>` : ''}
            <div class="dos">
              <label class="campo">Día<input type="date" data-item="${key}" data-tipo="${it.tipo}" data-campo="dia" value="${esc(escrito.dia ?? it.dia)}"></label>
              <label class="campo">Hora<input type="time" data-item="${key}" data-tipo="${it.tipo}" data-campo="hora" value="${esc(escrito.hora ?? hora(it.hora))}"></label>
            </div>
            <p class="ayuda">${act ? 'No cuenta para la tabla ni para los goleadores.' : 'Si el día no es el de la fecha, en la web aparece como reprogramado.'}</p>
            <div style="display:flex;gap:8px">
              ${act ? `<button class="btn peligro" data-accion="quitar-actividad" data-id="${key}">Quitar</button>` : ''}
              <button class="btn primario" style="flex:1" data-accion="cerrar-item">Listo</button>
            </div>
          </div>` : ''}
      </div>`;
  }).join('');
  const libres = libresDeFecha(D(), f).map((e) => `<div class="libre">Libre: ${esc(e.nombre)}</div>`).join('');
  const puede = puedeRegenerarFixture(D()) && !hayPlayoff(D());
  return `
    ${chipsFechas(f, 'fecha-fix')}
    <section class="tarjeta pad" style="flex-direction:row;align-items:center;justify-content:space-between;gap:10px">
      <div style="display:flex;flex-direction:column;gap:2px;min-width:0">
        <span class="ayuda">Día previsto de ${f.fase === 'playoff' ? esc(f.nombre || 'la fecha') : `la fecha ${f.numero}`}</span>
        <span style="font-weight:700;font-size:16px">${esc(fechaLarga(f.dia_previsto))}</span>
      </div>
      ${ed ? '<button class="btn secundario" data-accion="mover-fecha" style="font-size:13px">Mover toda la fecha</button>' : ''}
    </section>
    ${feriado && ed ? `<div class="alerta">${esc(feriado)} Si hace falta, movela.</div>` : ''}
    <section class="tarjeta" style="overflow:visible">
      ${filas ? filas.replace('border-top:1px solid var(--borde)', 'border-top:0') : '<div class="vacio">Esta fecha no tiene partidos.</div>'}
      ${libres}
    </section>
    ${ed ? `<button class="btn punteado" data-accion="agregar-actividad" style="min-height:48px">+ Agregar partido exhibición u otra actividad</button>
    <p class="ayuda" style="text-align:center">No suma puntos ni goles. Se muestra en la fecha, ordenado por hora.</p>` : ''}
    ${puede && ed ? `<button class="btn peligro" data-accion="borrar-fixture" style="margin-top:12px">Borrar el fixture y volver al sorteo</button>
      <p class="ayuda" style="text-align:center">Se puede mientras no haya ningún resultado cargado. Los números del sorteo quedan guardados.</p>` : ''}`;
}

/** Antes de armar el fixture: cada número del sorteo con su equipo, y cómo queda cada fecha. */
function vistaSorteo(activos, c) {
  const n = activos.length;
  if (n < 2) {
    return `<section class="tarjeta pad"><span style="font-weight:700">Sorteo y fixture</span>
      <div class="alerta">Primero cargá al menos 2 equipos.</div>
      <button class="btn primario" data-vista="equipos">Ir a Equipos</button></section>`;
  }
  const s = estadoSorteo(D());
  const plantilla = plantillaFixture(n);
  const dias = diasDeJuego(c.fecha_inicio, c.dias_juego, plantilla.length);
  const ordenados = activos.slice().sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const etiqueta = (k) => {
    const e = s.porNumero.get(k);
    return e ? `<b>${k}</b> ${esc(e.nombre)}` : `<b>${k}</b>`;
  };
  const faltan = n - s.porNumero.size;

  const numeros = Array.from({ length: n }, (_, i) => i + 1).map((k) => {
    const actual = s.porNumero.get(k);
    return `<label class="fila" style="gap:10px">
      <span class="pos playoff" style="width:34px;height:34px;font-size:15px;flex:0 0 auto">${k}</span>
      <span class="sr">Equipo con el número ${k}</span>
      <select class="entrada" data-sorteo="${k}" style="flex:1;min-width:0">
        <option value="">Elegir equipo…</option>
        ${ordenados.map((e) => {
          const otro = s.porNumero.get(Number(e.numero_sorteo)) === e && Number(e.numero_sorteo) !== k ? ` (tiene el ${e.numero_sorteo})` : '';
          return `<option value="${e.id}" ${actual === e ? 'selected' : ''}>${esc(e.nombre)}${otro}</option>`;
        }).join('')}
      </select>
    </label>`;
  }).join('');

  const fechas = plantilla.map((r, i) => {
    const aviso = esFeriadoEspecial(dias[i]);
    return `<div style="border-top:1px solid var(--borde);padding:10px 12px;display:flex;flex-direction:column;gap:4px">
      <span style="font-weight:700">Fecha ${i + 1} · <span style="font-weight:500;color:var(--sec)">${esc(fechaLarga(dias[i]))}</span></span>
      ${r.partidos.map((p) => `<span style="font-size:13px">${etiqueta(p.local)} <span style="color:var(--sec)">vs</span> ${etiqueta(p.visitante)}</span>`).join('')}
      ${r.libre ? `<span class="ayuda">Libre: ${etiqueta(r.libre)}</span>` : ''}
      ${aviso ? `<span class="ayuda" style="color:var(--reprog)">${esc(aviso)}</span>` : ''}
    </div>`;
  }).join('');

  return `
    <section class="tarjeta pad" style="gap:8px">
      <span style="font-weight:700">Sorteo</span>
      <p class="ayuda" style="font-size:13px">Cada equipo saca un número. El día del sorteo, elegí qué equipo sacó cada número y el fixture se arma según el cuadro de abajo.</p>
    </section>
    <section class="tarjeta">${numeros}</section>
    ${s.porNumero.size ? '<button class="btn" data-accion="limpiar-sorteo">Borrar los números</button>' : ''}

    <section class="tarjeta">
      <div class="tarjeta-cab" style="font-size:13px">Así se arma el fixture</div>
      <p class="ayuda" style="padding:8px 12px 0">Todos contra todos una sola vez${n % 2 ? ', y cada uno queda libre una sola fecha' : ''}. ${plural(plantilla.length, 'fecha', 'fechas')} de ${plural(plantilla[0].partidos.length, 'partido', 'partidos')}.</p>
      ${fechas}
    </section>

    <section class="tarjeta pad">
      ${s.completo
        ? '<p class="ayuda">Están todos los números asignados.</p>'
        : `<div class="alerta">${faltan === 1 ? 'Falta asignar 1 número' : `Faltan asignar ${faltan} números`}.</div>`}
      <button class="btn grande primario" data-accion="armar-fixture" ${s.completo ? '' : 'disabled'}>Armar fixture</button>
      <p class="ayuda">Los partidos caen ${esc(textoDiasJuego(c))} desde el ${esc(fechaLarga(c.fecha_inicio).toLowerCase())}, el primero a las ${esc(hora(c.hora_primer_partido))} y uno cada ${c.minutos_entre_partidos} minutos.${soyAdmin() ? ' Se cambia en Formato.' : ''}</p>
    </section>`;
}

function textoDiasJuego(c) {
  const nombres = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'];
  const d = (c.dias_juego || []).map((x) => nombres[x]);
  return d.length > 1 ? `${d.slice(0, -1).join(', ')} y ${d[d.length - 1]}` : d[0] || '';
}

/** Asigna el número k al equipo (o lo deja vacío). Libera el número primero porque no puede repetirse. */
async function asignarNumero(k, equipoId) {
  const s = estadoSorteo(D());
  const anterior = s.porNumero.get(k);
  if (anterior && anterior.id === equipoId) return;
  const cambios = [];
  if (anterior) cambios.push([anterior.id, null]);
  if (equipoId) cambios.push([equipoId, k]);
  for (const [id, num] of cambios) {
    const e = D().equipos.find((x) => x.id === id);
    if (e) e.numero_sorteo = num;
  }
  render();
  await guardar(async () => {
    for (const [id, num] of cambios) await db.actualizar('equipos', id, { numero_sorteo: num });
  });
}

async function crearFechas(fechas) {
  const filas = await db.insertar('fechas', fechas.map(({ numero, fase, nombre, dia_previsto }) => ({ numero, fase, nombre, dia_previsto })));
  const porNumero = new Map(filas.map((f) => [Number(f.numero), f.id]));
  const partidos = fechas.flatMap((f) => f.partidos.map((p) => ({ ...p, fecha_id: porNumero.get(Number(f.numero)) })));
  if (partidos.length) await db.insertar('partidos', partidos);
}

/** Borra el fixture de la 1ª fase (si no hay resultados) y vuelve a la pantalla del sorteo. */
async function borrarElFixture() {
  if (!puedeRegenerarFixture(D()) || hayPlayoff(D())) {
    aviso('Ya hay resultados cargados: el fixture no se puede borrar.', 'error', 4500);
    return;
  }
  const ok = await confirmar('Se borra el fixture actual (partidos, días y actividades) y volvés a la pantalla del sorteo para armarlo de nuevo. ¿Seguimos?', { si: 'Borrar', peligro: true });
  if (!ok) return;
  const r = await guardar(() => db.borrar('fechas', D().fechas.filter((f) => f.fase === 'todos').map((f) => f.id)), { ok: 'Fixture borrado' });
  if (r) {
    estado.fechaFix = null;
    estado.abierto = null;
    render();
    scrollTo(0, 0);
  }
}

async function armarElFixture() {
  if (D().fechas.some((f) => f.fase === 'todos')) {
    aviso('Ya hay un fixture armado. Para empezar de nuevo, borralo primero.', 'error', 4500);
    return;
  }
  const { fechas, avisos, faltan } = armarFixture(D());
  if (!fechas.length) {
    if (faltan) aviso(faltan === 1 ? 'Falta asignar 1 número del sorteo.' : `Faltan asignar ${faltan} números del sorteo.`, 'error');
    return;
  }
  const r = await guardar(() => crearFechas(fechas), { ok: `Fixture listo: ${plural(fechas.length, 'fecha', 'fechas')}` });
  if (r) {
    estado.fechaFix = null;
    if (avisos.length) await dialogo({ titulo: 'Ojo con estas fechas', contenido: `<p>${avisos.map(esc).join('<br>')}</p><p class="ayuda">No se movieron solas. Si hace falta, movelas con "Mover toda la fecha".</p>` });
    render();
  }
}

async function moverLaFecha() {
  const f = fechaFixture();
  const r = await dialogo({
    titulo: `Mover ${f.fase === 'playoff' ? f.nombre : `la fecha ${f.numero}`}`,
    contenido: `<label class="campo">Nuevo día<input type="date" name="dia" value="${esc(f.dia_previsto)}" required></label>
      <p class="ayuda">Se corren todos los partidos y actividades que estaban el ${esc(fechaLarga(f.dia_previsto).toLowerCase())}. Los que ya estaban en otro día quedan como están.</p>`,
    botones: [{ texto: 'Cancelar', valor: false, clase: 'secundario' }, { texto: 'Mover', valor: true, clase: 'primario' }],
  });
  if (!r.valor || !r.datos.dia || r.datos.dia === f.dia_previsto) return;
  const nuevo = r.datos.dia;
  const nombre = (x) => (x.fase === 'playoff' ? x.nombre || `Fecha ${x.numero}` : `Fecha ${x.numero}`);
  const { anterior, movidas, jugadas } = moverFechaEnCadena(D(), f, nuevo);
  if (anterior) {
    await dialogo({
      titulo: 'No se puede mover a ese día',
      contenido: `<p>${esc(nombre(f))} no puede jugarse el ${esc(fechaLargaMin(nuevo))}: ${esc(nombre(anterior))}, que va antes, está prevista para el ${esc(fechaLargaMin(anterior.dia_previsto))}.</p>
        <p class="ayuda">Elegí un día posterior o mové primero ${esc(nombre(anterior))}.</p>`,
    });
    return;
  }
  const siguientes = movidas.slice(1);
  if (siguientes.length || jugadas.length) {
    const fila = (m) => {
      const feriado = esFeriadoEspecial(m.dia);
      return `<li><b>${esc(nombre(m.fecha))}</b>: ${esc(fechaLarga(m.fecha.dia_previsto))} → ${esc(fechaLarga(m.dia))}${feriado ? `<br><span class="ayuda" style="color:var(--reprog)">${esc(feriado)}</span>` : ''}</li>`;
    };
    const c = await dialogo({
      titulo: siguientes.length ? 'También se mueven las fechas siguientes' : 'Hay fechas siguientes ya jugadas',
      contenido: `${siguientes.length ? `<p>Con este cambio, las fechas siguientes quedarían antes o el mismo día. Para mantener el orden se mueven todas juntas, a los próximos días de juego:</p>
        <ul style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px">${movidas.map(fila).join('')}</ul>
        <p class="ayuda">Los partidos reprogramados a otro día quedan como están.</p>` : ''}
        ${jugadas.length ? `<p class="ayuda">${esc(jugadas.map(nombre).join(', '))}: ya hay partidos jugados o en juego, no se mueve aunque quede antes.</p>` : ''}`,
      botones: [{ texto: 'Cancelar', valor: false, clase: 'secundario' }, { texto: siguientes.length ? 'Mover todas' : 'Mover igual', valor: true, clase: 'primario' }],
    });
    if (c.valor !== true) return;
  }
  await guardar(async () => {
    // De la última a la primera: si se corta a mitad de camino, las fechas siguen en orden.
    for (const m of movidas.slice().reverse()) {
      await db.actualizar('fechas', m.fecha.id, { dia_previsto: m.dia });
      await Promise.all([
        ...m.partidos.map((p) => db.actualizar('partidos', p.id, { dia: p.dia })),
        ...m.actividades.map((x) => db.actualizar('actividades', x.id, { dia: x.dia })),
      ]);
    }
  }, { ok: siguientes.length ? `Se movieron ${movidas.length} fechas` : `Fecha movida al ${fechaLarga(nuevo).toLowerCase()}` });
  const aviso2 = !siguientes.length && esFeriadoEspecial(nuevo); // con varias, ya se avisó en la lista
  if (aviso2) aviso(aviso2, 'info', 4000);
}

// Día y hora de un partido o actividad: se guardan al tocar "Listo" (o al salir del editor), no mientras se
// escriben, para poder avisar una sola vez si cambia el orden de la fecha.

/** Lo escrito en el editor abierto que todavía no se guardó (o null). */
function borradorPendiente() {
  const b = estado.borrador;
  if (!b || b.id !== estado.abierto) return null;
  const x = D()[b.tabla].find((y) => y.id === b.id);
  if (!x) return null;
  const v = { dia: b.dia ?? x.dia, hora: b.hora ?? hora(x.hora) };
  return v.dia === x.dia && v.hora === hora(x.hora) ? null : { ...v, tabla: b.tabla, item: x };
}

/** Guarda el día y la hora escritos. Si cambia el orden, primero pide confirmación. false = no se guardó. */
async function guardarBorrador() {
  const b = borradorPendiente();
  if (!b) { estado.borrador = null; return true; }
  if (!b.dia || !b.hora) { aviso('Completá el día y la hora.', 'error'); return false; }
  const f = D().fechas.find((x) => x.id === b.item.fecha_id);
  const { cambia, juntos, items } = ordenAlCambiar(D(), f, b.item.id, b);
  if (cambia || juntos.length) {
    const eqs = mapaEquipos(D());
    const nombre = (x) => (x.titulo !== undefined ? x.titulo : `${nombreLado(x, 'local', eqs)} vs ${nombreLado(x, 'visitante', eqs)}`);
    const r = await dialogo({
      titulo: cambia ? 'Cambia el orden de los partidos' : 'Dos partidos a la misma hora',
      contenido: `${juntos.length ? `<p>${esc(nombre(b.item))} queda el mismo día y a la misma hora que ${esc(juntos.map(nombre).join(' y '))}.</p>` : ''}
        <p>${cambia ? 'Con este cambio' : 'La fecha'} queda así:</p>
        <ol style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px">${items.map((x) => {
          const t = `${esc(fechaCorta(x.dia))} ${esc(hora(x.hora))} · ${esc(nombre(x))}`;
          return `<li>${x.id === b.item.id ? `<b>${t}</b>` : t}</li>`;
        }).join('')}</ol>`,
      botones: [{ texto: 'Dejar como estaba', valor: false, clase: 'secundario' }, { texto: cambia ? 'Cambiar el orden' : 'Guardar igual', valor: true, clase: 'primario' }],
    });
    if (r.valor !== true) { estado.borrador = null; render(); return false; }
  }
  estado.borrador = null;
  optimista(b.tabla, b.item.id, { dia: b.dia, hora: b.hora });
  const feriado = b.dia !== f.dia_previsto && esFeriadoEspecial(b.dia);
  if (feriado) aviso(feriado, 'info', 4000);
  return true;
}

async function agregarActividad() {
  const f = fechaFixture();
  const c = cfg(D());
  const r = await guardar(() => db.insertar('actividades', [{ fecha_id: f.id, titulo: 'Partido exhibición', dia: f.dia_previsto, hora: hora(c.hora_primer_partido) }]));
  if (r && r[0]) { estado.abierto = r[0].id; render(); }
}

// ═════════════════════════════════════════════════════════════
// EQUIPOS
// ═════════════════════════════════════════════════════════════

function vistaEquipos() {
  const eqs = D().equipos.slice().sort((a, b) => (b.activo !== false) - (a.activo !== false) || a.nombre.localeCompare(b.nombre, 'es'));
  if (estado.equipo) {
    const e = D().equipos.find((x) => x.id === estado.equipo);
    if (e) return detalleEquipo(e);
    estado.equipo = null;
  }
  return `
    <button class="btn primario" data-accion="nuevo-equipo">${ICONO.mas}Nuevo equipo</button>
    <section class="tarjeta">
      ${eqs.length ? eqs.map((e) => {
        const n = D().jugadores.filter((j) => j.equipo_id === e.id).length;
        return `<button class="fila fila-btn" data-accion="abrir-equipo" data-id="${e.id}">
          ${escudo(e, 32)}
          <span class="txt" style="font-weight:600">${esc(e.nombre)}</span>
          ${e.numero_sorteo ? `<span class="chip">Nº ${e.numero_sorteo}</span>` : ''}
          ${e.descalificado ? '<span class="chip suspendido">Descalificado</span>' : ''}
          ${e.activo === false ? '<span class="chip susp">Inactivo</span>' : ''}
          <span class="ayuda">${n ? plural(n, 'jugador', 'jugadores') : 'Sin plantel'}</span>
        </button>`;
      }).join('') : '<div class="vacio">Todavía no hay equipos. Tocá "Nuevo equipo" para empezar.</div>'}
    </section>`;
}

function detalleEquipo(e) {
  const goles = calcularGoleadores(D()).filter((g) => g.equipo_id === e.id);
  const jugadores = D().jugadores.filter((j) => j.equipo_id === e.id).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const golesDe = (j) => (goles.find((g) => g.jugador_id === j.id || (!g.jugador_id && g.nombre.toLowerCase() === j.nombre.toLowerCase())) || {}).goles || 0;
  const jugo = D().partidos.some((p) => p.local_id === e.id || p.visitante_id === e.id);
  return `
    <button class="volver" data-accion="cerrar-equipo">‹ Todos los equipos</button>
    <section class="tarjeta pad">
      <div style="display:flex;align-items:center;gap:14px">
        ${escudo(e, 64)}
        <div style="display:flex;flex-direction:column;gap:6px;flex:1">
          <label class="btn secundario" style="font-size:14px">${ICONO.subir}Subir escudo
            <input type="file" accept="image/*" data-accion-cambio="escudo" class="sr">
          </label>
          ${e.escudo_url ? '<button class="btn" style="font-size:13px;min-height:40px" data-accion="quitar-escudo">Quitar escudo</button>' : '<span class="ayuda">Foto o imagen del celular. Si no hay, se muestra la inicial.</span>'}
        </div>
      </div>
      <label class="campo">Nombre del equipo<input data-equipo-campo="nombre" value="${esc(e.nombre)}" maxlength="40"></label>
      <label class="campo">Color (se usa cuando no hay escudo)<input type="color" data-equipo-campo="color" value="${esc(e.color || '#0b2d5b')}"></label>

    </section>
    ${seccionCuerpoTecnico(e)}
    <section class="tarjeta pad" aria-label="Jugadores">
      <div style="display:flex;justify-content:space-between;align-items:baseline">
        <span style="font-weight:700">Jugadores</span><span class="ayuda">Opcional</span>
      </div>
      ${jugadores.length ? `${leyendaInsignias()}<span class="ayuda">Tocá P o V al lado de cada jugador para marcarlo o desmarcarlo.</span>` : ''}
      ${jugadores.length ? jugadores.map((j) => {
        const g = golesDe(j);
        const marcas = INSIGNIAS.map((x) => `<button class="marca-jugador ${x.campo}" data-accion="marcar-jugador" data-id="${j.id}" data-campo="${x.campo}"
            aria-pressed="${j[x.campo] ? 'true' : 'false'}" aria-label="${x.nombre}: ${esc(j.nombre)}" title="${x.nombre}">${x.letra}</button>`).join('');
        return `<div class="gol-item"><span class="n">${esc(j.nombre)}${insigniasJugador(j)}</span><small>${g ? plural(g, 'gol', 'goles') : ''}</small>
          ${marcas}
          <button class="btn-icono" data-accion="quitar-jugador" data-id="${j.id}" aria-label="Quitar a ${esc(j.nombre)}">${ICONO.cerrar}</button></div>`;
      }).join('') : '<span class="ayuda">Sin jugadores cargados. Los goles se pueden cargar igual escribiendo el nombre.</span>'}
      <div style="display:flex;gap:8px">
        <label for="nuevo-jugador" class="sr">Nuevo jugador</label>
        <input id="nuevo-jugador" class="entrada" style="flex:1;min-width:0" placeholder="Nombre y apellido" value="${esc(estado.nuevoJugador)}" data-nuevo-jugador>
        <button class="btn primario" data-accion="agregar-jugador">Agregar</button>
      </div>
      <button class="btn punteado" data-accion="pegar-lista" style="font-size:13px">Pegar lista de jugadores (uno por renglón)</button>
    </section>
    <section class="tarjeta pad">
      ${e.activo === false
        ? '<button class="btn" data-accion="activar-equipo">Volver a activar el equipo</button>'
        : '<button class="btn" data-accion="desactivar-equipo">Desactivar el equipo</button>'}
      ${jugo
        ? '<p class="ayuda">Este equipo ya está en el fixture: no se puede borrar, solo desactivar. Un equipo inactivo no entra en un fixture nuevo.</p>'
        : '<button class="btn peligro" data-accion="borrar-equipo">Borrar el equipo</button>'}
    </section>
    ${seccionDescalificar(e, jugo)}`;
}

/** Cuerpo técnico: hasta 3 personas, solo el nombre (sql/010). */
function seccionCuerpoTecnico(e) {
  const ct = cuerpoTecnicoDe(e);
  const lleno = ct.length >= MAX_CUERPO_TECNICO;
  return `<section class="tarjeta pad" aria-label="Cuerpo técnico">
      <div style="display:flex;justify-content:space-between;align-items:baseline">
        <span style="font-weight:700">Cuerpo técnico</span><span class="ayuda">Hasta ${MAX_CUERPO_TECNICO} personas · Opcional</span>
      </div>
      ${ct.length ? ct.map((p, i) => `<div class="gol-item"><span class="n">${esc(p.nombre)}</span>
          <button class="btn-icono" data-accion="quitar-ct" data-i="${i}" aria-label="Quitar a ${esc(p.nombre)}">${ICONO.cerrar}</button></div>`).join('')
        : '<span class="ayuda">Sin cuerpo técnico cargado.</span>'}
      ${lleno ? '<span class="ayuda">Ya están las 3 personas. Para cambiar a alguien, primero quitalo.</span>'
        : `<div style="display:flex;gap:8px">
        <label for="nuevo-ct" class="sr">Nueva persona del cuerpo técnico</label>
        <input id="nuevo-ct" class="entrada" style="flex:1;min-width:0" placeholder="Nombre y apellido" maxlength="60" value="${esc(estado.nuevoCt)}" data-nuevo-ct>
        <button class="btn primario" data-accion="agregar-ct">Agregar</button>
      </div>`}
    </section>`;
}

async function agregarCuerpoTecnico() {
  const e = D().equipos.find((x) => x.id === estado.equipo);
  if (!e) return;
  const ct = cuerpoTecnicoDe(e);
  if (ct.length >= MAX_CUERPO_TECNICO) { aviso('El cuerpo técnico es de hasta 3 personas.', 'error'); return; }
  const input = document.querySelector('[data-nuevo-ct]');
  const nombre = normalizarNombre(input ? input.value : estado.nuevoCt).slice(0, 60);
  if (!nombre) { input?.focus(); return; }
  if (ct.some((p) => p.nombre.toLowerCase() === nombre.toLowerCase())) { aviso('Esa persona ya está en el cuerpo técnico.', 'info'); return; }
  estado.nuevoCt = '';
  const r = await guardarCuerpoTecnico(e, [...ct, { nombre }], 'Agregado al cuerpo técnico');
  if (!r) { estado.nuevoCt = nombre; render(); }
  document.querySelector('[data-nuevo-ct]')?.focus();
}

/** Se guarda la lista entera: se cambia ya en memoria para que la próxima carga parta de lo último. */
async function guardarCuerpoTecnico(e, lista, ok) {
  e.cuerpo_tecnico = lista;
  render();
  const r = await guardar(() => db.actualizar('equipos', e.id, { cuerpo_tecnico: lista }), ok ? { ok } : {});
  // Si la base lo rechazó (no por falta de conexión), se vuelve a mostrar lo guardado
  if (!r && estado.conectado !== false) await almacen.recargar().catch(() => {});
  return r;
}

/** Descalificar (solo admin): con 2 partidos no presentados lo pide el reglamento. */
function seccionDescalificar(e, jugo) {
  if (!soyAdmin() || !jugo) return '';
  const veces = D().partidos.filter((p) => p.estado === 'finalizado' && p.no_presentado === e.id).length;
  if (e.descalificado) {
    return `<section class="tarjeta pad" style="border:1px solid #e0b4b4">
      <span style="font-weight:700;color:#b71c1c">Descalificado</span>
      <p class="ayuda">Los partidos que le faltaban se dieron ganados 1 a 0 a sus rivales. En la tabla aparece con la leyenda "Descalificado" y no entra al playoff.</p>
      <button class="btn" data-accion="quitar-descalificacion">Sacar la descalificación</button>
    </section>`;
  }
  return `<section class="tarjeta pad" style="border:1px solid #e0b4b4">
      <span style="font-weight:700;color:#b71c1c">Descalificar</span>
      ${veces >= 2 ? `<div class="alerta">${esc(e.nombre)} no se presentó ${veces} veces: según el reglamento queda descalificado.</div>`
        : veces === 1 ? '<p class="ayuda">No se presentó 1 vez. A la segunda, queda descalificado.</p>' : ''}
      <p class="ayuda">Los partidos que le faltan jugar se dan ganados 1 a 0 a sus rivales. Los ya jugados quedan como están.</p>
      <button class="btn peligro" data-accion="descalificar">Descalificar a ${esc(e.nombre)}</button>
    </section>`;
}

async function nuevoEquipo() {
  const colores = ['#2e7d32', '#c62828', '#1565c0', '#6a1b9a', '#ef6c00', '#00838f', '#4e342e', '#37474f', '#ad1457', '#558b2f'];
  const color = colores[D().equipos.length % colores.length];
  const r = await dialogo({
    titulo: 'Nuevo equipo',
    contenido: `<label class="campo">Nombre del equipo<input name="nombre" required maxlength="40" autocomplete="off"></label>
      <label class="campo">Color<input type="color" name="color" value="${color}"></label>`,
    botones: [{ texto: 'Cancelar', valor: false, clase: 'secundario' }, { texto: 'Crear', valor: true, clase: 'primario' }],
  });
  const nombre = normalizarNombre(r.datos.nombre);
  if (!r.valor || !nombre) return;
  if (D().equipos.some((e) => e.nombre.toLowerCase() === nombre.toLowerCase())) { aviso('Ya hay un equipo con ese nombre.', 'error'); return; }
  const filas = await guardar(() => db.insertar('equipos', [{ nombre, color: r.datos.color || color }]), { ok: 'Equipo creado' });
  if (filas && filas[0]) { estado.equipo = filas[0].id; render(); }
}

async function agregarJugadores(equipoId, nombres) {
  const existentes = new Set(D().jugadores.filter((j) => j.equipo_id === equipoId).map((j) => j.nombre.toLowerCase()));
  const vistos = new Set();
  const nuevos = nombres.map(normalizarNombre).filter((n) => {
    const k = n.toLowerCase();
    if (!n || existentes.has(k) || vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
  if (!nuevos.length) { aviso('Esos jugadores ya están en el plantel.', 'info'); return false; }
  return guardar(() => db.insertar('jugadores', nuevos.map((nombre) => ({ equipo_id: equipoId, nombre }))), { ok: nuevos.length === 1 ? 'Jugador agregado' : `${nuevos.length} jugadores agregados` });
}

/** Recorta cuadrado al centro, reduce a 256×256 y devuelve WebP (o PNG si el navegador no puede). */
async function prepararEscudo(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = mal; i.src = url; });
    const lado = Math.min(img.naturalWidth, img.naturalHeight);
    const sx = (img.naturalWidth - lado) / 2;
    const sy = (img.naturalHeight - lado) / 2;
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 256;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 256, 256);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, lado, lado, 0, 0, 256, 256);
    let blob = await new Promise((ok) => cv.toBlob(ok, 'image/webp', 0.9));
    if (!blob || blob.type !== 'image/webp') blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function subirEscudo(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  const e = D().equipos.find((x) => x.id === estado.equipo);
  let blob;
  try { blob = await prepararEscudo(file); } catch { aviso('No se pudo leer esa imagen. Probá con otra.', 'error'); return; }
  const ext = blob.type === 'image/webp' ? 'webp' : 'png';
  aviso('Subiendo escudo…', 'info', 1500);
  await guardar(async () => {
    const url = await db.subirEscudo(blob, `${e.id}-${Date.now()}.${ext}`);
    await db.actualizar('equipos', e.id, { escudo_url: url });
  }, { ok: 'Escudo actualizado' });
}

// ═════════════════════════════════════════════════════════════
// FORMATO
// ═════════════════════════════════════════════════════════════

function vistaFormato() {
  const c = cfg(D());
  const bloqueado = hayPlayoff(D());
  const dis = bloqueado ? 'disabled' : '';
  const nTodos = D().fechas.filter((f) => f.fase === 'todos').length;
  const n = Number(c.playoff_cantidad);
  const desde = c.primero_modo === 'final' ? 2 : 1;
  const cruces = crucesTexto(c);
  const pendientes = D().partidos.filter((p) => p.ronda === 'todos' && p.estado !== 'finalizado').length;
  const faltaSorteo = gruposParaSorteo(calcularTabla(D())).length > 0;
  const puedeArmar = !bloqueado && c.primero_modo !== 'campeon' && primeraFaseTerminada(D()) && !faltaSorteo;
  const playoffSinJugar = bloqueado && !D().partidos.some((p) => p.ronda !== 'todos' && p.estado !== 'programado');
  const dias = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const hayFixture = nTodos > 0;

  return `
    ${bloqueado ? '<div class="alerta info">El playoff ya está armado, así que el formato quedó fijo.</div>' : ''}
    <section class="tarjeta pad" style="gap:10px">
      <span style="font-weight:700">1ª fase · Todos contra todos</span>
      <div style="display:flex;justify-content:space-between;font-size:13px"><span class="ayuda" style="font-size:13px">Partidos</span><span style="font-weight:600">Solo ida${nTodos ? ` · ${plural(nTodos, 'fecha', 'fechas')}` : ''}</span></div>
      <span class="ayuda" style="font-size:13px">Puntos</span>
      <div class="dos" style="grid-template-columns:repeat(3,minmax(0,1fr))">
        <label class="campo">Ganado<input type="number" inputmode="numeric" min="0" max="10" data-config="puntos_ganado" value="${c.puntos_ganado}" ${dis}></label>
        <label class="campo">Empate<input type="number" inputmode="numeric" min="0" max="10" data-config="puntos_empate" value="${c.puntos_empate}" ${dis}></label>
        <label class="campo">Perdido<input type="number" inputmode="numeric" min="0" max="10" data-config="puntos_perdido" value="${c.puntos_perdido}" ${dis}></label>
      </div>
      <span class="ayuda" style="font-size:13px">Orden de desempate</span>
      ${c.desempate.map((k, i) => `<div class="orden-item"><span>${i + 1}. ${esc(NOMBRE_DESEMPATE[k] || k)}</span>
        <button class="btn-icono" data-accion="desempate-subir" data-i="${i}" aria-label="Subir ${esc(NOMBRE_DESEMPATE[k])}" ${i === 0 || bloqueado ? 'disabled' : ''}>${ICONO.arriba}</button>
        <button class="btn-icono" data-accion="desempate-bajar" data-i="${i}" aria-label="Bajar ${esc(NOMBRE_DESEMPATE[k])}" ${i === c.desempate.length - 1 || bloqueado ? 'disabled' : ''}>${ICONO.abajo}</button></div>`).join('')}
      <p class="ayuda">Fair play: cada amarilla suma 1 y cada roja 3 (la doble amarilla cuenta como una roja); queda mejor el que suma menos. Si sigue el empate, se define por sorteo.</p>
      ${bloqueSorteo()}
    </section>

    <section class="tarjeta pad" style="gap:10px">
      <span style="font-weight:700">¿Qué pasa con el 1º?</span>
      ${[['final', 'Va directo a la final', 'Juega la final contra el ganador del playoff'], ['playoff', 'Juega el playoff', 'Entra al playoff como uno más'], ['campeon', 'Sale campeón', 'No hay playoff']]
        .map(([k, t, d]) => `<button class="opcion" data-accion="primero" data-valor="${k}" aria-pressed="${c.primero_modo === k}" ${dis}><span class="punto"></span><span><b style="font-weight:600">${t}</b><small>${d}</small></span></button>`).join('')}
    </section>

    ${c.primero_modo !== 'campeon' ? `
    <section class="tarjeta pad">
      <span style="font-weight:700">Playoff</span>
      <div style="display:flex;flex-direction:column;gap:6px">
        <span class="ayuda" style="font-size:13px">¿Cuántos equipos lo juegan?</span>
        <div class="segmento">${[2, 4, 8].map((x) => `<button class="btn" data-accion="cantidad" data-valor="${x}" aria-pressed="${n === x}" ${dis}>${x}</button>`).join('')}</div>
        <span class="ayuda">Clasifican del ${ordinal(desde)} al ${ordinal(desde + n - 1)} de la tabla.</span>
      </div>
      ${n >= 4 ? `<label class="check" style="justify-content:space-between"><span><b style="font-weight:600;font-size:13px">Partido por el 3er puesto</b><br><span class="ayuda">${c.tercer_puesto ? 'Lo juegan los perdedores de semis' : c.primero_modo === 'final' ? 'No se juega: queda 3º el que pierde la final del playoff' : 'No se juega'}</span></span>
        <input type="checkbox" data-config-check="tercer_puesto" ${c.tercer_puesto ? 'checked' : ''} ${dis}></label>` : ''}
      <div style="display:flex;justify-content:space-between;font-size:13px"><span class="ayuda" style="font-size:13px">Si empatan</span><span style="font-weight:600;text-align:right">Penales: 5 por equipo y después uno y uno</span></div>
    </section>` : ''}

    <section class="cruces-azul">
      <span class="titulo-seccion">Así quedan los cruces</span>
      ${cruces.map(([a, b]) => `<div class="fx"><span>${esc(a)}</span><span>${esc(b)}</span></div>`).join('')}
    </section>

    ${c.primero_modo !== 'campeon' ? `
    <section class="tarjeta pad">
      <span style="font-weight:700">Armar el playoff</span>
      ${bloqueado
        ? `<p class="ayuda">Ya está armado. Los ganadores pasan solos al cruce siguiente cuando terminás cada partido.</p>
           ${playoffSinJugar ? '<button class="btn peligro" data-accion="deshacer-playoff">Deshacer el playoff</button><p class="ayuda">Se puede mientras no se haya jugado ningún partido del playoff.</p>' : ''}`
        : `<p class="ayuda">${!hayFixture ? 'Primero hay que armar el fixture.' : pendientes ? `Se habilita cuando terminen todos los partidos de la 1ª fase (${pendientes === 1 ? 'falta 1' : `faltan ${pendientes}`}).` : faltaSorteo ? 'Hay equipos empatados en todo: primero cargá el resultado del sorteo.' : 'Ya terminó la 1ª fase: los cruces se arman con la tabla final.'}</p>
           <button class="btn grande primario" data-accion="armar-playoff" ${puedeArmar ? '' : 'disabled'}>Armar playoff</button>`}
    </section>` : ''}

    <section class="tarjeta pad">
      <span style="font-weight:700">Días y horarios del fixture</span>
      <div class="dos">
        <label class="campo">Primera fecha<input type="date" data-config="fecha_inicio" value="${esc(c.fecha_inicio)}" ${hayFixture ? 'disabled' : ''}></label>
        <label class="campo">Primer partido<input type="time" data-config="hora_primer_partido" value="${esc(hora(c.hora_primer_partido))}"></label>
      </div>
      <label class="campo">Minutos entre partidos<input type="number" inputmode="numeric" min="15" max="240" step="5" data-config="minutos_entre_partidos" value="${c.minutos_entre_partidos}"></label>
      <span class="ayuda" style="font-size:13px">Días de juego</span>
      <div class="segmento" style="flex-wrap:wrap">${dias.map((d, i) => `<button class="btn" style="min-width:44px;padding:0 6px" data-accion="dia-juego" data-valor="${i}" aria-pressed="${c.dias_juego.includes(i)}">${d}</button>`).join('')}</div>
      <p class="ayuda">${hayFixture ? 'El fixture ya está armado: estos cambios se usan para el playoff. Para mover partidos ya armados, usá Fixture.' : 'Se usan al armar el fixture.'}</p>
    </section>

    <section class="tarjeta pad">
      <span style="font-weight:700">Torneo</span>
      <label class="campo">Nombre<input data-config="nombre" value="${esc(c.nombre)}" maxlength="60"></label>
      <label class="campo">Subtítulo<input data-config="subtitulo" value="${esc(c.subtitulo || '')}" maxlength="80"></label>
    </section>

    <section class="tarjeta pad">
      <button class="btn" data-accion="salir">${ICONO.salir}Cerrar sesión</button>
    </section>

    <section class="tarjeta pad" style="border:1px solid #e0b4b4">
      <span style="font-weight:700;color:#b71c1c">Reiniciar el torneo</span>
      <p class="ayuda">Borra todos los resultados: goles, tarjetas, partidos jugados y el playoff. Los equipos, sus planteles, escudos y números de sorteo quedan como están.</p>
      <button class="btn peligro" data-accion="reiniciar-torneo">${ICONO.borrar}Reiniciar el torneo</button>
    </section>`;
}

/** Reiniciar con confirmación y cuenta regresiva de 5 segundos. */
async function reiniciarTorneo() {
  const d = document.createElement('dialog');
  d.className = 'dialogo';
  d.innerHTML = `<form method="dialog">
      <h2>¿Seguro que querés borrar todos los resultados?</h2>
      <div class="dialogo-cuerpo">
        <p>Se borran <b>todos los goles, tarjetas y resultados</b>, y el playoff. Todos los partidos vuelven a "sin jugar". No se puede deshacer.</p>
        <p class="ayuda">Los equipos, planteles, escudos y números de sorteo no se tocan.</p>
        <label class="check"><input type="checkbox" name="fixture"> Borrar también el fixture (fechas, partidos y actividades) y volver al sorteo</label>
      </div>
      <div class="dialogo-botones">
        <button class="btn secundario" value="no">Cancelar</button>
        <button class="btn peligro lleno" value="si" data-borrar disabled>Esperá 5</button>
      </div>
    </form>`;
  document.body.appendChild(d);
  const btn = d.querySelector('[data-borrar]');
  let falta = 5;
  const timer = setInterval(() => {
    falta -= 1;
    if (falta > 0) { btn.textContent = `Esperá ${falta}`; return; }
    clearInterval(timer);
    btn.disabled = false;
    btn.textContent = 'Sí, borrar todo';
  }, 1000);
  const elegido = await new Promise((ok) => {
    let valor = 'no';
    d.querySelector('form').addEventListener('submit', (e) => { valor = e.submitter ? e.submitter.value : 'no'; });
    d.addEventListener('close', () => ok({ valor, fixture: d.querySelector('[name=fixture]').checked }));
    d.showModal();
  });
  clearInterval(timer);
  d.remove();
  if (elegido.valor !== 'si') return;
  const r = await guardar(() => db.reiniciar(elegido.fixture), { ok: elegido.fixture ? 'Torneo reiniciado: volvés al sorteo' : 'Torneo reiniciado: todos los partidos sin jugar' });
  if (r) {
    estado.fechaRes = null;
    estado.fechaFix = null;
    estado.partido = null;
    estado.directo = null;
    render();
  }
}

function crucesTexto(c) {
  if (c.primero_modo === 'campeon') return [['Campeón', '1º de todos contra todos']];
  const rondas = armarCruces(c, []);
  const filas = [];
  for (const r of rondas) {
    for (const p of r.partidos) {
      const nombre = r.ronda === 'semi' || r.ronda === 'cuartos' ? nombreCruce(p.ronda, p.llave) : NOMBRE_RONDA[p.ronda];
      filas.push([nombre, `${p.local.origen} vs ${p.visitante.origen}`.replace('Ganador semi 1 vs Ganador semi 2', 'Ganadores de semis')]);
    }
  }
  if (c.primero_modo === 'final' && !c.tercer_puesto) filas.push(['3er puesto', 'El que pierde la final del playoff']);
  return filas;
}

async function guardarConfig(cambios) {
  Object.assign(almacen.D.config, cambios);
  render();
  await guardar(() => db.guardarConfig(cambios));
}

async function armarElPlayoff() {
  if (!primeraFaseTerminada(D())) return;
  const t = calcularTabla(D());
  const c = cfg(D());
  const rondas = armarCruces(c, t);
  const eqs = mapaEquipos(D());
  const lineas = rondas.flatMap((r) => r.partidos.map((p) => {
    const n = (l) => (l.equipo_id ? `${eqs.get(l.equipo_id)?.nombre} (${l.origen})` : l.origen);
    return `<b>${esc(nombreCruce(p.ronda, p.llave))}:</b> ${esc(n(p.local))} vs ${esc(n(p.visitante))}`;
  }));
  const r = await dialogo({
    titulo: 'Armar playoff',
    contenido: `<p class="ayuda">Con la tabla final quedan así:</p><p style="font-size:14px">${lineas.join('<br>')}</p><p class="ayuda">Después ya no se puede cambiar el formato.</p>`,
    botones: [{ texto: 'Cancelar', valor: false, clase: 'secundario' }, { texto: 'Armar', valor: true, clase: 'primario' }],
  });
  if (!r.valor) return;
  const { fechas, avisos } = armarPlayoff(D());
  const ok = await guardar(() => crearFechas(fechas), { ok: 'Playoff armado' });
  if (ok && avisos.length) await dialogo({ titulo: 'Ojo con estas fechas', contenido: `<p>${avisos.map(esc).join('<br>')}</p><p class="ayuda">No se movieron solas. Si hace falta, movelas en Fixture.</p>` });
}

// ═════════════════════════════════════════════════════════════
// SORTEO DE DESEMPATE (solo admin)
// ═════════════════════════════════════════════════════════════

/** Grupos empatados en todo, sin tener en cuenta el sorteo ya cargado (para poder cambiarlo). */
function gruposEmpatados() {
  const sinSorteo = { ...D(), equipos: D().equipos.map((e) => ({ ...e, orden_desempate: null })) };
  return gruposParaSorteo(calcularTabla(sinSorteo));
}

/** En Formato: aviso o lo que ya se cargó del sorteo de desempate. */
function bloqueSorteo() {
  if (!soyAdmin()) return '';
  const pendiente = gruposParaSorteo(calcularTabla(D())).length > 0;
  const cargados = D().equipos.filter((e) => e.orden_desempate !== null && e.orden_desempate !== undefined)
    .sort((a, b) => a.orden_desempate - b.orden_desempate);
  if (pendiente) {
    return `<div class="alerta"><b>Hay equipos empatados en todo. Cargá el resultado del sorteo.</b>
      <button class="btn" style="margin-top:8px;width:100%" data-accion="cargar-sorteo">Cargar el sorteo</button></div>`;
  }
  if (!cargados.length) return '';
  return `<div class="alerta info">Sorteo de desempate cargado: ${cargados.map((e) => `${e.orden_desempate}º ${esc(e.nombre)}`).join(', ')}.
      <div style="display:flex;gap:8px;margin-top:8px">
        ${gruposEmpatados().length ? '<button class="btn" style="flex:1" data-accion="cargar-sorteo">Cambiar</button>' : ''}
        <button class="btn peligro" style="flex:1" data-accion="borrar-sorteo">Borrar</button>
      </div></div>`;
}

async function cargarSorteo() {
  const grupos = gruposEmpatados();
  if (!grupos.length) { aviso('No hay equipos empatados en todo.', 'info'); return; }
  const contenido = grupos.map((g) => `
    <fieldset style="border:1px solid var(--borde);border-radius:8px;padding:8px 10px;margin:0 0 10px;display:flex;flex-direction:column;gap:8px">
      <legend style="font-weight:700;font-size:13px;padding:0 4px">Empatados en el ${g[0].pos}º puesto</legend>
      ${g.map((f) => {
        const actual = D().equipos.find((e) => e.id === f.equipo_id)?.orden_desempate;
        return `<label class="campo">${esc(f.nombre)}<select name="o-${f.equipo_id}" class="entrada">
          <option value="">Elegir…</option>
          ${g.map((_, i) => `<option value="${i + 1}" ${Number(actual) === i + 1 ? 'selected' : ''}>${i + 1}º en el sorteo</option>`).join('')}
        </select></label>`;
      }).join('')}
    </fieldset>`).join('');
  const r = await dialogo({
    titulo: 'Resultado del sorteo',
    contenido: `<p class="ayuda">Estos equipos quedaron iguales en todo: puntos, diferencia de gol, goles a favor, partido entre sí y fair play. Elegí cómo salió el sorteo.</p>${contenido}`,
    botones: [{ texto: 'Cancelar', valor: false, clase: 'secundario' }, { texto: 'Guardar', valor: true, clase: 'primario' }],
  });
  if (!r.valor) return;
  const cambios = [];
  for (const g of grupos) {
    const nums = g.map((f) => Number(r.datos[`o-${f.equipo_id}`]) || null);
    if (nums.some((n) => !n) || new Set(nums).size !== nums.length) {
      aviso('Cada equipo tiene que tener un lugar distinto en el sorteo.', 'error', 4500);
      return;
    }
    g.forEach((f, i) => cambios.push([f.equipo_id, nums[i]]));
  }
  await guardar(async () => {
    for (const [id, n] of cambios) await db.actualizar('equipos', id, { orden_desempate: n });
  }, { ok: 'Sorteo guardado' });
}

// ═════════════════════════════════════════════════════════════
// SANCIONES (el cargador solo mira; edita el admin)
// ═════════════════════════════════════════════════════════════

function etiquetaPartido(id) {
  const p = D().partidos.find((x) => x.id === id);
  if (!p) return '';
  if (p.ronda !== 'todos') return nombreCruce(p.ronda, p.llave);
  const f = D().fechas.find((x) => x.id === p.fecha_id);
  return f ? `Fecha ${f.numero}` : '';
}

function textoFaltan(n) {
  return n === 1 ? 'Le falta 1 fecha' : `Le faltan ${n} fechas`;
}

function estadoDeSancion(s) {
  if (s.multa_pagada) return 'Pagó la multa: puede jugar';
  if (s.restan === Infinity) return 'Suspendido hasta que se carguen las fechas';
  if (s.restan === 0) return s.fechas === 0 ? 'Sin fechas de suspensión' : 'Cumplida';
  return textoFaltan(s.restan);
}

function filaSancion(s, ed) {
  const donde = etiquetaPartido(s.partido_id);
  const titulo = s.tipo === 'amarillas'
    ? `${s.umbral} amarillas (${donde}): ${plural(s.fechas, 'fecha', 'fechas')} o multa de ${pesos(s.multa)}`
    : `${s.tipo === 'roja' ? 'Roja directa' : 'Doble amarilla'} (${donde}): ${s.fechas === null ? 'fechas a definir' : plural(s.fechas, 'fecha', 'fechas')}`;
  const icono = s.tipo === 'amarillas' ? icoTarjeta('amarilla') : icoTarjeta(s.tipo);
  const controles = !ed ? '' : `
      <div class="linea-s">
        <label class="check" style="gap:6px">${s.tipo === 'amarillas' ? 'Fechas' : 'Fechas que dio el árbitro'}
          <input type="number" inputmode="numeric" min="0" max="99" class="entrada" data-sancion="${esc(s.clave)}" data-campo="fechas" value="${s.fechas ?? ''}" placeholder="?" aria-label="Fechas de suspensión"></label>
        ${s.tipo === 'amarillas' ? `<label class="check"><input type="checkbox" data-sancion="${esc(s.clave)}" data-campo="multa_pagada" ${s.multa_pagada ? 'checked' : ''}> Pagó la multa</label>` : '<span class="ayuda">Con roja no se puede pagar multa.</span>'}
      </div>`;
  return `<div class="linea-s">${icono}<span>${esc(titulo)}</span><b style="font-weight:600">${esc(estadoDeSancion(s))}</b></div>${controles}`;
}

function vistaSanciones() {
  const eqs = mapaEquipos(D());
  const c = cfg(D());
  const ed = soyAdmin();
  const lista = calcularSanciones(D());
  const susp = suspendidosProximaFecha(D(), lista);
  const rival = (p, eqId) => eqs.get(p.local_id === eqId ? p.visitante_id : p.local_id)?.nombre || '';
  const quien = (j) => `${escudo(eqs.get(j.equipo_id), 22)}<span class="n">${esc(j.nombre)}<small>${esc(eqs.get(j.equipo_id)?.nombre || '')}</small></span>`;

  const bloqueSusp = susp.length ? susp.map((j) => `
      <div class="sancion">
        <div class="cab">${quien(j)}<span class="chip suspendido">${esc(j.aDefinir ? 'Fechas a definir' : textoFaltan(j.pendientes))}</span></div>
        ${j.proximo ? `<span class="ayuda">No puede jugar: ${esc(etiquetaPartido(j.proximo.id))} contra ${esc(rival(j.proximo, j.equipo_id))} · ${esc(fechaLarga(j.proximo.dia))} ${esc(hora(j.proximo.hora))}</span>` : ''}
      </div>`).join('') : '<div class="vacio">No hay suspendidos.</div>';

  const bloqueJug = lista.length ? lista.map((j) => `
      <div class="sancion">
        <div class="cab">${quien(j)}
          <span class="cuenta-tarjetas" aria-label="${plural(j.amarillas, 'amarilla acumulada', 'amarillas acumuladas')}">${icoTarjeta('amarilla')} ${j.amarillas}</span>
          ${j.suspendido ? '<span class="chip suspendido">Suspendido</span>' : ''}</div>
        ${j.sanciones.map((s) => filaSancion(s, ed)).join('') || `<span class="ayuda">${plural(j.amarillas, 'amarilla acumulada', 'amarillas acumuladas')}, sin sanción.</span>`}
      </div>`).join('') : '<div class="vacio">Todavía no hay tarjetas en partidos terminados.</div>';

  const escala = (c.amarillas_umbrales || []).map((u, i) => `
      <div class="escala">
        <label class="campo">Amarillas<input type="number" inputmode="numeric" min="1" max="30" data-escala="amarillas_umbrales" data-i="${i}" value="${u}" ${ed ? '' : 'disabled'}></label>
        <label class="campo">Fechas<input type="number" inputmode="numeric" min="0" max="20" data-escala="amarillas_fechas" data-i="${i}" value="${(c.amarillas_fechas || [])[i] ?? ''}" ${ed ? '' : 'disabled'}></label>
        <label class="campo">Multa ($)<input type="number" inputmode="numeric" min="0" step="500" data-escala="amarillas_multas" data-i="${i}" value="${(c.amarillas_multas || [])[i] ?? ''}" ${ed ? '' : 'disabled'}></label>
      </div>`).join('');

  return `
    <section class="tarjeta" aria-label="Suspendidos para la próxima fecha">
      <div class="tarjeta-cab seccion">Suspendidos para la próxima fecha</div>
      ${bloqueSusp}
    </section>
    <section class="tarjeta" aria-label="Jugadores con tarjetas">
      <div class="tarjeta-cab seccion">Jugadores con tarjetas</div>
      ${bloqueJug}
    </section>
    <section class="tarjeta pad" style="gap:8px">
      <span style="font-weight:700">Escala de amarillas</span>
      ${escala}
      <p class="ayuda">Al llegar a esa cantidad de amarillas: esas fechas de suspensión, o la multa. Si pagó la multa, puede jugar.</p>
    </section>
    <section class="tarjeta pad" style="gap:6px">
      <span style="font-weight:700">Cómo se cuenta</span>
      <p class="ayuda">Las amarillas se acumulan en todo el torneo, también en el playoff. Las dos amarillas de una doble amarilla no suman.</p>
      <p class="ayuda">Con roja (directa o doble amarilla) las fechas las decide el árbitro${ed ? ': cargalas en cada jugador' : ''}. Con roja no se puede pagar multa.</p>
      <p class="ayuda">Las fechas se cumplen solo en partidos que juega el equipo: la fecha libre no cuenta.</p>
      ${ed ? '' : '<p class="ayuda">Solo un admin puede cambiar las sanciones.</p>'}
    </section>`;
}

/** Guarda lo que no se puede calcular de una sanción (fechas o multa pagada). Solo admin. Devuelve si se guardó. */
async function guardarSancion(clave, cambios, { reintentar: encolar = true } = {}) {
  const j = calcularSanciones(D()).find((x) => x.sanciones.some((s) => s.clave === clave));
  if (!j) return false;
  if (!D().sanciones) almacen.D.sanciones = [];
  let fila = D().sanciones.find((s) => s.clave === clave);
  if (fila && String(fila.id).startsWith('tmp-')) { await almacen.recargar(); fila = D().sanciones.find((s) => s.clave === clave); }
  if (fila) Object.assign(fila, cambios);
  else D().sanciones.push({ id: `tmp-${Date.now()}`, clave, ...cambios });
  render();
  const r = await guardar(() => (fila
    ? db.actualizar('sanciones', fila.id, cambios)
    : db.insertar('sanciones', [{ clave, equipo_id: j.equipo_id, jugador_id: j.jugador_id, jugador_nombre: String(j.nombre).slice(0, 60), ...cambios }])), { ok: 'Guardado', reintentar: encolar });
  if (!r) { await almacen.recargar(); render(); }
  return !!r;
}

// ═════════════════════════════════════════════════════════════
// PLACAS
// ═════════════════════════════════════════════════════════════

/** Arma la placa (o las placas, si `generar` devuelve una lista) y la muestra para compartir. */
async function mostrarPlaca(generar, nombre, nota = '') {
  aviso('Armando la placa…', 'info', 1200);
  let cvs;
  try {
    cvs = [await generar()].flat();
  } catch (err) {
    console.warn('[torneo]', err);
    aviso('No se pudo armar la placa. Probá de nuevo.', 'error');
    return;
  }
  const varias = cvs.length > 1;
  const files = await Promise.all(cvs.map((cv, i) => archivoDePlaca(cv, varias ? `${nombre}-${i + 1}` : nombre)));
  const urls = files.map((f) => URL.createObjectURL(f));
  const d = document.createElement('dialog');
  d.className = 'dialogo';
  d.innerHTML = `<form method="dialog">
      ${nota ? `<p role="status">${esc(nota)}</p>` : ''}
      ${urls.map((u, i) => `<img src="${u}" alt="Vista previa de la placa${varias ? ` ${i + 1} de ${urls.length}` : ''}" style="width:100%;border-radius:8px;display:block">`).join('')}
      <div class="dialogo-botones fijos">
        <button class="btn secundario" value="cerrar">Cerrar</button>
        <button class="btn primario" type="button" data-compartir>${ICONO.compartir}Compartir</button>
      </div></form>`;
  document.body.appendChild(d);
  d.querySelector('[data-compartir]').addEventListener('click', async () => {
    const r = await compartirArchivos(files);
    if (r === 'descargada') aviso(varias ? 'Las placas se descargaron. Ya las podés compartir.' : 'La placa se descargó. Ya la podés mandar por WhatsApp.', 'ok', 4000);
    if (r === 'compartida') d.close();
  });
  d.addEventListener('close', () => { d.remove(); urls.forEach((u) => URL.revokeObjectURL(u)); });
  d.showModal();
}

/** Tarjetas de la fecha: si hubo rojas, el admin carga antes las fechas que dio el árbitro. */
async function placaDeTarjetas(f) {
  if (!tarjetasDeFecha(D(), f.id).length) { aviso('No hubo tarjetas en esta fecha.'); return; }
  if (soyAdmin() && rojasDeFecha(D(), f.id).length && !(await cargarRojas(f))) return;
  const faltan = D().partidos.some((p) => p.fecha_id === f.id && p.estado !== 'finalizado');
  await mostrarPlaca(() => placaTarjetas(D(), f.id), `tarjetas-${tituloFecha(f)}`,
    faltan ? 'Faltan terminar partidos de esta fecha: el listado puede cambiar.' : '');
}

/** Ventana "Rojas de la fecha N". Devuelve true si se guardó todo y hay que mostrar el listado. */
function cargarRojas(f) {
  const eqs = mapaEquipos(D());
  const rojas = rojasDeFecha(D(), f.id);
  const guardadas = new Map(rojas.map((r) => [r.clave, r.fechas])); // lo último que se sabe guardado
  const d = document.createElement('dialog');
  d.className = 'dialogo';
  d.innerHTML = `<form novalidate>
      <h2>Rojas de la fecha ${esc(f.numero)}</h2>
      <div class="dialogo-cuerpo">
        <p>¿Cuántas fechas dio el árbitro?</p>
        <div>${rojas.map((r) => `
          <label class="fila-roja">
            <span class="n">${esc(r.nombre)}<small>${esc(eqs.get(r.equipo_id)?.nombre || '')} · ${r.tipo === 'roja' ? 'Roja directa' : 'Doble amarilla'}</small></span>
            <input type="number" inputmode="numeric" min="0" max="99" step="1" class="entrada" value="${r.fechas ?? ''}" placeholder="?" aria-label="Fechas de suspensión de ${esc(r.nombre)}">
          </label>`).join('')}</div>
        <p class="ayuda">Si todavía no se sabe, dejalo vacío: sale "A definir".</p>
        <p class="error-txt" role="alert" hidden></p>
      </div>
      <div class="dialogo-botones">
        <button class="btn secundario" type="button" data-cancelar>Cancelar</button>
        <button class="btn primario" type="submit">Ver listado</button>
      </div>
    </form>`;
  document.body.appendChild(d);
  const casilleros = [...d.querySelectorAll('input')];
  const cancelar = d.querySelector('[data-cancelar]');
  const ver = d.querySelector('[type=submit]');
  const error = d.querySelector('[role=alert]');
  const mostrarError = (t) => { error.textContent = t; error.hidden = !t; };
  let guardando = false;
  let listo = false;

  d.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (guardando) return;
    mostrarError('');
    const malo = casilleros.find((c) => !c.validity.valid);
    if (malo) { mostrarError('Poné un número entero de 0 a 99, o dejalo vacío.'); malo.focus(); return; }
    guardando = true;
    for (const x of [ver, cancelar, ...casilleros]) x.disabled = true;
    try {
      for (const [i, r] of rojas.entries()) {
        const fechas = casilleros[i].value === '' ? null : Number(casilleros[i].value);
        if (fechas === guardadas.get(r.clave)) continue;
        if (!(await guardarSancion(r.clave, { fechas }, { reintentar: false }))) {
          mostrarError(`No se pudieron guardar las fechas de ${r.nombre}. Probá de nuevo.`);
          return;
        }
        guardadas.set(r.clave, fechas);
      }
      listo = true;
    } catch (err) {
      console.warn('[torneo]', err);
      mostrarError('No se pudo guardar. Probá de nuevo.');
    } finally {
      guardando = false;
      for (const x of [ver, cancelar, ...casilleros]) x.disabled = false;
    }
    if (listo) d.close();
  });
  cancelar.addEventListener('click', () => d.close());
  d.addEventListener('cancel', (e) => { if (guardando) e.preventDefault(); });
  return new Promise((ok) => {
    d.addEventListener('close', () => { d.remove(); ok(listo); });
    d.showModal();
  });
}

function placaPorTipo(tipo) {
  const f = fechaResultados();
  if (tipo === 'tarjetas' && f) { placaDeTarjetas(f); return; }
  const gen = {
    fecha: () => placaFecha(D(), f.id),
    tabla: () => placaTabla(D()),
    goleadores: () => placaGoleadores(D()),
    proxima: () => placaProxima(D()),
    playoff: () => placaPlayoff(D()),
    fixture: () => placaFixture(D()),
  }[tipo];
  const nombres = { fecha: `resultados-${f ? tituloFecha(f) : ''}`, tabla: 'tabla', goleadores: 'goleadores', proxima: 'proxima-fecha', playoff: 'playoff', fixture: 'fixture' };
  if ((tipo === 'fecha' || tipo === 'tarjetas') && !f) { aviso('Todavía no hay fechas.', 'error'); return; }
  mostrarPlaca(gen, nombres[tipo]);
}

// ═════════════════════════════════════════════════════════════
// EVENTOS
// ═════════════════════════════════════════════════════════════

const acciones = {
  // Resultados
  'abrir-partido': (b) => {
    estado.partido = b.dataset.id;
    estado.directo = null;
    estado.correccion = null;
    // El admin entra a un partido terminado directo en modo corrección ("Corregir" en la lista)
    const p = partidoActual();
    if (p && p.estado === 'finalizado' && soyAdmin() && p.local_id && p.visitante_id) empezarCorreccion(p);
    render();
    scrollTo(0, 0);
  },
  // Desde la tarjeta "Próximo partido": lo pasa a en juego y abre su carga
  'empezar-partido': async (b) => {
    acciones['abrir-partido'](b);
    await cambiarEstado('en_juego');
  },
  'cerrar-partido': () => { estado.partido = null; estado.directo = null; estado.correccion = null; render(); },
  'listo-correccion': () => terminarCorreccion(),
  'carga-directa': () => { estado.directo = estado.partido; render(); },
  'gol-equipo': (b) => nuevoGol(b.dataset.id),
  'editar-gol': (b) => editarGol(b.dataset.id),
  'nueva-tarjeta': (b) => nuevaTarjeta(b.dataset.equipo, b.dataset.tipo),
  'editar-tarjeta': (b) => editarTarjeta(b.dataset.id),
  empezar: () => {
    const p = partidoActual();
    cambiarEstado('en_juego');
  },
  // "+": abre la ventana para elegir quién hizo el gol de ese equipo
  sumar: (b) => nuevoGol(partidoActual()[`${b.dataset.lado}_id`]),
  // "−": quita el último gol de ese equipo, pidiendo confirmación
  restar: async (b) => {
    const p = partidoActual();
    const eqId = p[`${b.dataset.lado}_id`];
    const ultimoGol = () => D().goles.filter((g) => g.partido_id === p.id && g.equipo_id === eqId)
      .sort((a, c) => String(c.created_at).localeCompare(String(a.created_at)))[0];
    const ultimo = ultimoGol();
    if (!ultimo) return;
    const eq = mapaEquipos(D()).get(eqId);
    const ok = await confirmar(`¿Quitar el último gol de ${eq ? eq.nombre : ''} (${ultimo.jugador_nombre}${ultimo.minuto != null ? `, ${ultimo.minuto}'` : ''})?`, { si: 'Quitar', peligro: true });
    if (!ok) return;
    // Mientras estaba abierta la confirmación pudieron llegar los datos de la base (el gol recién
    // cargado pasa de su id provisorio al definitivo): se busca de nuevo el último gol.
    const actual = ultimoGol();
    if (actual) await quitarGol(actual.id);
  },
  terminar: () => terminarPartido(),
  // Modo corrección: el partido sigue terminado (en la web, "Final")
  corregir: () => { empezarCorreccion(partidoActual()); render(); },
  suspender: async () => {
    const ok = await confirmar('¿Suspender este partido? En la web va a aparecer como suspendido.', { si: 'Suspender', peligro: true });
    if (ok) await cambiarEstado('suspendido');
  },
  'reprogramar-partido': () => cambiarEstado('programado'),
  'borrar-resultado': async () => {
    const p = partidoActual();
    const eqs = mapaEquipos(D());
    const ok = await confirmar(`Se borran todos los goles, las tarjetas y el marcador de ${nombreLado(p, 'local', eqs)} vs ${nombreLado(p, 'visitante', eqs)}. El partido queda como si no se hubiera jugado${p.ronda !== 'todos' ? ' y, si alguien había pasado al cruce siguiente, se saca' : ''}. ¿Seguro?`, { si: 'Borrar resultado', peligro: true });
    if (!ok) return;
    const r = await guardar(() => db.borrarResultado(p.id), { ok: 'Resultado borrado: el partido queda sin jugar' });
    if (r) {
      estado.directo = null;
      estado.correccion = null;
      render();
    }
  },
  // Reglamento: no se presentó (solo admin) y falta de jugadores
  'no-presento': async (b) => {
    const p = partidoActual();
    const eqs = mapaEquipos(D());
    const falta = eqs.get(b.dataset.equipo);
    const rival = eqs.get(b.dataset.equipo === p.local_id ? p.visitante_id : p.local_id);
    if (!falta || !rival) return;
    const ok = await confirmar(`¿${falta.nombre} no se presentó? El partido queda terminado 1 a 0 para ${rival.nombre} y en la web dice "No se presentó ${falta.nombre}". Los goles que haya cargados no cuentan.`, { si: `No se presentó ${falta.nombre}`, peligro: true });
    if (!ok) return;
    const r = await guardar(() => db.noPresentado(p.id, falta.id), { ok: `Listo: 1 a 0 para ${rival.nombre}` });
    if (r) {
      estado.directo = null;
      estado.correccion = null;
      if (equiposParaDescalificar(D()).some((e) => e.id === falta.id)) {
        aviso(`${falta.nombre} no se presentó 2 veces: según el reglamento queda descalificado.`, 'error', 7000);
      }
      render();
    }
  },
  'sin-jugadores': async () => {
    const p = partidoActual();
    const eqs = mapaEquipos(D());
    const [L, V] = [eqs.get(p.local_id), eqs.get(p.visitante_id)];
    const r = await dialogo({
      titulo: 'Terminar por falta de jugadores',
      contenido: '<p>¿Qué equipo se quedó con menos de 5 jugadores?</p><p class="ayuda">Pierde 1 a 0, o por el resultado del momento si el rival ganaba por más.</p>',
      botones: [{ texto: L.nombre, valor: L.id, clase: 'secundario' }, { texto: V.nombre, valor: V.id, clase: 'secundario' }, { texto: 'Cancelar', valor: false, clase: '' }],
    });
    if (!r.valor) return;
    const goles = D().goles.filter((g) => g.partido_id === p.id);
    const m = marcadorOficial({ ...p, no_presentado: null, sin_jugadores: r.valor }, goles);
    const quien = eqs.get(r.valor).nombre;
    const ok = await confirmar(`${quien} se quedó sin jugadores. El partido termina ${L.nombre} ${m.gl} – ${m.gv} ${V.nombre}. ¿Seguro?`, { si: 'Terminar', peligro: true });
    if (!ok) return;
    const res = await guardar(() => db.sinJugadores(p.id, r.valor), { ok: 'Partido terminado' });
    if (res) { estado.directo = null; render(); }
  },
  'cargar-sorteo': () => cargarSorteo(),
  'borrar-sorteo': async () => {
    const con = D().equipos.filter((e) => e.orden_desempate !== null && e.orden_desempate !== undefined);
    const ok = await confirmar('¿Borrar el resultado del sorteo de desempate?', { si: 'Borrar', peligro: true });
    if (!ok) return;
    await guardar(async () => { for (const e of con) await db.actualizar('equipos', e.id, { orden_desempate: null }); }, { ok: 'Sorteo borrado' });
  },
  'ver-equipo': (b) => { estado.vista = 'equipos'; estado.equipo = b.dataset.id; estado.partido = null; render(); scrollTo(0, 0); },
  descalificar: async () => {
    const e = D().equipos.find((x) => x.id === estado.equipo);
    const pend = D().partidos.filter((p) => p.estado !== 'finalizado' && p.local_id && p.visitante_id && (p.local_id === e.id || p.visitante_id === e.id)).length;
    const ok1 = await confirmar(`¿Descalificar a ${e.nombre}? ${pend === 1 ? 'El partido que le falta jugar se da ganado 1 a 0 a su rival.' : pend ? `Los ${pend} partidos que le faltan jugar se dan ganados 1 a 0 a sus rivales.` : 'No le quedan partidos por jugar.'} Los partidos ya jugados quedan como están y no entra al playoff.`, { si: 'Seguir', peligro: true });
    if (!ok1) return;
    const ok2 = await confirmar(`Última confirmación: ${e.nombre} queda descalificado. ¿Seguro?`, { si: `Descalificar a ${e.nombre}`, peligro: true });
    if (!ok2) return;
    await guardar(() => db.descalificar(e.id, true), { ok: `${e.nombre} quedó descalificado` });
  },
  'quitar-descalificacion': async () => {
    const e = D().equipos.find((x) => x.id === estado.equipo);
    const ok = await confirmar(`¿Sacarle la descalificación a ${e.nombre}? Los partidos que se le dieron por perdidos siguen así: para jugarlos, borrá el resultado de cada uno en Resultados.`, { si: 'Sacar la descalificación' });
    if (ok) await guardar(() => db.descalificar(e.id, false), { ok: 'Listo' });
  },
  'placa-partido': () => {
    const p = partidoActual();
    const eqs = mapaEquipos(D());
    mostrarPlaca(() => placaPartido(D(), p.id), `${nombreLado(p, 'local', eqs)}-${nombreLado(p, 'visitante', eqs)}`);
  },
  placa: (b) => placaPorTipo(b.dataset.tipo),

  // Fixture
  'fecha-fix': (b) => { estado.fechaFix = b.dataset.id; estado.abierto = null; render(); },
  'armar-fixture': () => armarElFixture(),
  'borrar-fixture': () => borrarElFixture(),
  'mover-fecha': () => moverLaFecha(),
  'abrir-item': (b) => { estado.abierto = estado.abierto === b.dataset.id ? null : b.dataset.id; render(); },
  'cerrar-item': async () => { if (await guardarBorrador()) { estado.abierto = null; render(); } },
  'agregar-actividad': () => agregarActividad(),
  'limpiar-sorteo': async () => {
    const ok = await confirmar('¿Borrar los números del sorteo de todos los equipos?', { si: 'Borrar', peligro: true });
    if (!ok) return;
    const con = D().equipos.filter((e) => e.numero_sorteo !== null && e.numero_sorteo !== undefined);
    con.forEach((e) => { e.numero_sorteo = null; });
    render();
    await guardar(async () => { for (const e of con) await db.actualizar('equipos', e.id, { numero_sorteo: null }); });
  },
  'quitar-actividad': async (b) => {
    const ok = await confirmar('¿Quitar esta actividad de la fecha?', { si: 'Quitar', peligro: true });
    if (ok) { estado.abierto = null; await guardar(() => db.borrar('actividades', [b.dataset.id])); }
  },

  // Equipos
  'nuevo-equipo': () => nuevoEquipo(),
  'abrir-equipo': (b) => { estado.equipo = b.dataset.id; estado.nuevoJugador = ''; estado.nuevoCt = ''; render(); scrollTo(0, 0); },
  'cerrar-equipo': () => { estado.equipo = null; render(); },
  'agregar-jugador': async () => {
    const input = document.querySelector('[data-nuevo-jugador]');
    const n = normalizarNombre(input ? input.value : estado.nuevoJugador);
    if (!n) { input && input.focus(); return; }
    estado.nuevoJugador = '';
    const r = await agregarJugadores(estado.equipo, [n]);
    if (!r) estado.nuevoJugador = n;
    render();
    document.querySelector('[data-nuevo-jugador]')?.focus();
  },
  'pegar-lista': async () => {
    const r = await dialogo({
      titulo: 'Pegar lista de jugadores',
      contenido: '<label class="campo">Un jugador por renglón<textarea name="lista" placeholder="Juan Pérez&#10;Martín Gómez&#10;…"></textarea></label>',
      botones: [{ texto: 'Cancelar', valor: false, clase: 'secundario' }, { texto: 'Agregar', valor: true, clase: 'primario' }],
    });
    if (!r.valor) return;
    const nombres = String(r.datos.lista || '').split(/\r?\n/).map((s) => s.replace(/^\s*\d+[.)-]?\s*/, ''));
    await agregarJugadores(estado.equipo, nombres);
  },
  'marcar-jugador': async (b) => {
    const j = D().jugadores.find((x) => x.id === b.dataset.id);
    const campo = b.dataset.campo;
    if (!j || !INSIGNIAS.some((x) => x.campo === campo)) return;
    await guardar(() => db.actualizar('jugadores', j.id, { [campo]: !j[campo] }));
  },
  'quitar-jugador': async (b) => {
    const j = D().jugadores.find((x) => x.id === b.dataset.id);
    const ok = await confirmar(`¿Quitar a ${j.nombre} del plantel? Sus goles quedan cargados igual.`, { si: 'Quitar', peligro: true });
    if (ok) await guardar(() => db.borrar('jugadores', [j.id]));
  },
  'agregar-ct': () => agregarCuerpoTecnico(),
  'quitar-ct': async (b) => {
    const e = D().equipos.find((x) => x.id === estado.equipo);
    const ct = cuerpoTecnicoDe(e);
    const p = ct[Number(b.dataset.i)];
    if (!p) return;
    const ok = await confirmar(`¿Quitar a ${p.nombre} del cuerpo técnico?`, { si: 'Quitar', peligro: true });
    if (ok) await guardarCuerpoTecnico(e, ct.filter((x) => x !== p));
  },
  'quitar-escudo': () => guardar(() => db.actualizar('equipos', estado.equipo, { escudo_url: null })),
  'desactivar-equipo': async () => {
    const ok = await confirmar('Un equipo inactivo no entra en un fixture nuevo. Si ya jugó, sigue en la tabla. ¿Desactivarlo?', { si: 'Desactivar' });
    if (ok) await guardar(() => db.actualizar('equipos', estado.equipo, { activo: false }));
  },
  'activar-equipo': () => guardar(() => db.actualizar('equipos', estado.equipo, { activo: true })),
  'borrar-equipo': async () => {
    const e = D().equipos.find((x) => x.id === estado.equipo);
    if (D().partidos.some((p) => p.local_id === e.id || p.visitante_id === e.id)) { aviso('Este equipo ya está en el fixture: solo se puede desactivar.', 'error'); return; }
    const ok = await confirmar(`¿Borrar ${e.nombre} y su plantel? No se puede deshacer.`, { si: 'Borrar', peligro: true });
    if (ok && await guardar(() => db.borrar('equipos', [e.id]), { ok: 'Equipo borrado' })) { estado.equipo = null; render(); }
  },

  // Formato
  primero: (b) => guardarConfig({ primero_modo: b.dataset.valor }),
  cantidad: (b) => guardarConfig({ playoff_cantidad: Number(b.dataset.valor) }),
  'desempate-subir': (b) => moverDesempate(Number(b.dataset.i), -1),
  'desempate-bajar': (b) => moverDesempate(Number(b.dataset.i), 1),
  'dia-juego': (b) => {
    const v = Number(b.dataset.valor);
    const dias = new Set(cfg(D()).dias_juego);
    if (dias.has(v)) { if (dias.size === 1) { aviso('Tiene que quedar al menos un día de juego.', 'error'); return; } dias.delete(v); } else dias.add(v);
    guardarConfig({ dias_juego: [...dias].sort((a, b2) => a - b2) });
  },
  'armar-playoff': () => armarElPlayoff(),
  'reiniciar-torneo': () => reiniciarTorneo(),
  'deshacer-playoff': async () => {
    const ok = await confirmar('Se borran las fechas y los partidos del playoff. El formato se puede volver a cambiar. ¿Seguimos?', { si: 'Deshacer', peligro: true });
    if (ok) await guardar(() => db.borrar('fechas', D().fechas.filter((f) => f.fase === 'playoff').map((f) => f.id)), { ok: 'Playoff deshecho' });
  },
  salir: async () => {
    await db.salir();
    location.replace(location.pathname);
  },

  // Usuarios
  invitar: () => invitarUsuario(),
  'reenviar-invitacion': async (b) => {
    const u = (estado.usuarios || []).find((x) => x.user_id === b.dataset.id);
    if (!u) return;
    const r = await guardar(() => db.invitar({ email: u.email, nombre: u.nombre, rol: u.rol, redirectTo: urlCrearClave() }), { recargar: false });
    if (r) aviso(`Le volvimos a mandar la invitación a ${u.email}.`, 'ok', 4000);
    await cargarUsuarios();
  },
  'desactivar-usuario': async (b) => {
    const u = (estado.usuarios || []).find((x) => x.user_id === b.dataset.id);
    const ok = await confirmar(`¿Desactivar a ${u.nombre || u.email}? No va a poder cargar nada hasta que lo reactives.`, { si: 'Desactivar', peligro: true });
    if (!ok) return;
    if (await guardar(() => db.actualizarUsuario(u.user_id, { activo: false }), { recargar: false, ok: 'Usuario desactivado' })) await cargarUsuarios();
  },
  'reactivar-usuario': async (b) => {
    if (await guardar(() => db.actualizarUsuario(b.dataset.id, { activo: true }), { recargar: false, ok: 'Usuario reactivado' })) await cargarUsuarios();
  },
  'cambiar-rol': async (b) => {
    const u = (estado.usuarios || []).find((x) => x.user_id === b.dataset.id);
    const nuevo = u.rol === 'admin' ? 'cargador' : 'admin';
    const ok = await confirmar(nuevo === 'admin'
      ? `¿Hacer admin a ${u.nombre || u.email}? Va a poder cambiar todo: fixture, equipos, formato y usuarios.`
      : `¿Pasar a ${u.nombre || u.email} a cargador? Solo va a poder cargar resultados.`, { si: 'Cambiar' });
    if (!ok) return;
    if (await guardar(() => db.actualizarUsuario(u.user_id, { rol: nuevo }), { recargar: false, ok: 'Rol cambiado' })) await cargarUsuarios();
  },
};

function moverDesempate(i, d) {
  const lista = cfg(D()).desempate.slice();
  const j = i + d;
  if (j < 0 || j >= lista.length) return;
  [lista[i], lista[j]] = [lista[j], lista[i]];
  guardarConfig({ desempate: lista });
}

document.addEventListener('click', async (e) => {
  // Si se sale del editor de día y hora sin tocar "Listo", primero se guarda (o se pregunta).
  const control = e.target.closest('[data-vista], [data-fecha], [data-accion]');
  if (control && almacen && borradorPendiente() && !['cerrar-item', 'quitar-actividad'].includes(control.dataset.accion)) {
    e.preventDefault();
    if (!await guardarBorrador()) return;
  }
  const v = e.target.closest('[data-vista]');
  if (v) {
    estado.vista = v.dataset.vista;
    estado.partido = null;
    estado.equipo = null;
    estado.abierto = null;
    render();
    scrollTo(0, 0);
    if (estado.vista === 'usuarios') cargarUsuarios();
    return;
  }
  const fz = e.target.closest('[data-fecha]');
  if (fz && !fz.disabled) {
    const x = fechasOrdenadas(D())[Number(fz.dataset.fecha)];
    if (x) { estado.fechaRes = x.id; estado.partido = null; render(); }
    return;
  }
  const b = e.target.closest('[data-accion]');
  if (b && !b.disabled && acciones[b.dataset.accion]) {
    e.preventDefault();
    acciones[b.dataset.accion](b);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.matches('[data-nuevo-jugador]')) { e.preventDefault(); acciones['agregar-jugador'](); }
  if (e.target.matches('[data-nuevo-ct]')) { e.preventDefault(); acciones['agregar-ct'](); }
});

document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.matches('[data-nuevo-jugador]')) estado.nuevoJugador = t.value;
  if (t.matches('[data-nuevo-ct]')) estado.nuevoCt = t.value;
  if (t.matches('[data-item][data-campo="dia"], [data-item][data-campo="hora"]')) {
    const id = t.dataset.item;
    if (estado.borrador?.id !== id) estado.borrador = { id, tabla: t.dataset.tipo === 'actividad' ? 'actividades' : 'partidos' };
    estado.borrador[t.dataset.campo] = t.value;
  }
});

document.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.matches('[data-sorteo]')) {
    await asignarNumero(Number(t.dataset.sorteo), t.value || null);
    return;
  }
  if (t.matches('[data-campo^="penales_"]')) {
    const p = partidoActual();
    const v = t.value === '' ? null : Math.max(0, parseInt(t.value, 10) || 0);
    p[t.dataset.campo] = v;
    if (p.penales_local == null || p.penales_visitante == null) return; // se guarda cuando están los dos
    await guardar(() => db.penales(p.id, p.penales_local, p.penales_visitante));
    return;
  }
  if (t.matches('[data-item]')) {
    const tabla = t.dataset.tipo === 'actividad' ? 'actividades' : 'partidos';
    const campo = t.dataset.campo;
    if (campo !== 'titulo') return; // día y hora: guardarBorrador()
    const v = normalizarNombre(t.value);
    if (v) await optimista(tabla, t.dataset.item, { [campo]: v });
    return;
  }
  if (t.matches('[data-equipo-campo]')) {
    const campo = t.dataset.equipoCampo;
    let v = campo === 'nombre' ? normalizarNombre(t.value) : t.value;
    if (!v) { render(); return; }
    if (campo === 'nombre' && D().equipos.some((x) => x.id !== estado.equipo && x.nombre.toLowerCase() === v.toLowerCase())) { aviso('Ya hay un equipo con ese nombre.', 'error'); render(); return; }
    await optimista('equipos', estado.equipo, { [campo]: v });
    return;
  }
  if (t.matches('[data-accion-cambio="escudo"]')) { await subirEscudo(t); return; }
  if (t.matches('[data-config]')) {
    const k = t.dataset.config;
    let v = t.value;
    if (t.type === 'number') {
      v = parseInt(v, 10);
      if (Number.isNaN(v)) { render(); return; }
    }
    if ((k === 'nombre') && !normalizarNombre(v)) { render(); return; }
    if (!v && v !== 0 && k !== 'subtitulo') { render(); return; }
    await guardarConfig({ [k]: typeof v === 'string' ? v.trim() : v });
    return;
  }
  if (t.matches('[data-config-check]')) { await guardarConfig({ [t.dataset.configCheck]: t.checked }); return; }
  if (t.matches('[data-sancion]')) {
    if (!soyAdmin()) { render(); return; }
    const cambios = t.dataset.campo === 'multa_pagada'
      ? { multa_pagada: t.checked }
      : { fechas: t.value === '' ? null : Math.max(0, Math.min(99, parseInt(t.value, 10) || 0)) };
    await guardarSancion(t.dataset.sancion, cambios);
    return;
  }
  if (t.matches('[data-escala]')) {
    if (!soyAdmin()) { render(); return; }
    const k = t.dataset.escala;
    const v = parseInt(t.value, 10);
    if (Number.isNaN(v) || v < 0) { render(); return; }
    const lista = (cfg(D())[k] || []).slice();
    lista[Number(t.dataset.i)] = v;
    await guardarConfig({ [k]: lista });
  }
});

// ═════════════════════════════════════════════════════════════
// USUARIOS (solo admin)
// ═════════════════════════════════════════════════════════════

async function cargarUsuarios() {
  try {
    estado.usuarios = await db.usuarios();
    estado.nombres = Object.fromEntries(estado.usuarios.map((u) => [u.user_id, u.nombre]));
  } catch (err) {
    console.warn('[torneo]', err);
    if (!estado.usuarios) estado.usuarios = [];
    aviso(esErrorDeRed(err) ? 'Sin conexión. No se pudo traer la lista de usuarios.' : 'No se pudo traer la lista de usuarios.', 'error');
  }
  if (estado.vista === 'usuarios') render();
}

function vistaUsuarios() {
  const lista = estado.usuarios;
  const estadoDe = (u) => (!u.activo ? ['Desactivado', 'susp'] : u.invitado ? ['Invitado', 'reprog'] : ['Activo', 'fin']);
  const filas = (lista || []).map((u) => {
    const [txt, clase] = estadoDe(u);
    const soyYo = estado.yo && u.user_id === estado.yo.id;
    return `<div style="border-top:1px solid var(--borde);padding:12px;display:flex;flex-direction:column;gap:8px">
      <div style="display:flex;align-items:center;gap:8px">
        <span class="txt" style="flex:1;min-width:0"><span style="font-weight:600">${esc(u.nombre || u.email)}${soyYo ? ' (vos)' : ''}</span>
          <span class="sub" style="display:block;font-size:12px;color:var(--sec);overflow:hidden;text-overflow:ellipsis">${esc(u.email)}</span></span>
        <span class="chip">${u.rol === 'admin' ? 'Admin' : 'Cargador'}</span>
        <span class="chip ${clase}">${txt}</span>
      </div>
      ${soyYo ? '' : `<div style="display:flex;gap:6px;flex-wrap:wrap">
        ${u.invitado && u.activo ? `<button class="btn" style="font-size:13px;min-height:40px" data-accion="reenviar-invitacion" data-id="${u.user_id}">Reenviar invitación</button>` : ''}
        ${u.activo ? `<button class="btn" style="font-size:13px;min-height:40px" data-accion="cambiar-rol" data-id="${u.user_id}">${u.rol === 'admin' ? 'Pasar a cargador' : 'Hacer admin'}</button>` : ''}
        ${u.activo
          ? `<button class="btn peligro" style="font-size:13px;min-height:40px" data-accion="desactivar-usuario" data-id="${u.user_id}">Desactivar</button>`
          : `<button class="btn" style="font-size:13px;min-height:40px" data-accion="reactivar-usuario" data-id="${u.user_id}">Reactivar</button>`}
      </div>`}
    </div>`;
  }).join('');
  return `
    <button class="btn primario" data-accion="invitar">${ICONO.mas}Invitar</button>
    <section class="tarjeta">
      ${lista === null ? '<div class="cargando">Cargando…</div>' : (filas.replace('border-top:1px solid var(--borde);', '') || '<div class="vacio">Todavía no hay usuarios.</div>')}
    </section>
    <section class="tarjeta pad" style="gap:6px">
      <span style="font-weight:700">Roles</span>
      <p class="ayuda"><b>Admin</b>: todo (resultados, fixture, equipos, formato, usuarios y corregir partidos terminados).</p>
      <p class="ayuda"><b>Cargador</b>: solo resultados: empezar, goles, tarjetas, penales y terminar. Puede agregar jugadores al plantel cuando carga un gol.</p>
      <p class="ayuda">Cada persona entra con su propio mail y contraseña. Al invitar, le llega un mail con un link para elegir su contraseña.</p>
    </section>`;
}

async function invitarUsuario() {
  const r = await dialogo({
    titulo: 'Invitar',
    contenido: `<label class="campo">Mail<input type="email" name="email" required autocomplete="off" inputmode="email"></label>
      <label class="campo">Nombre (se muestra en el panel)<input name="nombre" maxlength="60" autocomplete="off" placeholder="Juan"></label>
      <label class="campo">Rol<select name="rol" class="entrada">
        <option value="cargador">Cargador: solo resultados</option>
        <option value="admin">Admin: todo</option>
      </select></label>
      <p class="ayuda">Le llega un mail con un link para elegir su contraseña.</p>`,
    botones: [{ texto: 'Cancelar', valor: false, clase: 'secundario' }, { texto: 'Mandar invitación', valor: true, clase: 'primario' }],
  });
  if (!r.valor) return;
  const email = String(r.datos.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { aviso('Ese mail no parece válido.', 'error'); return; }
  aviso('Mandando la invitación…', 'info', 1500);
  const res = await guardar(() => db.invitar({ email, nombre: normalizarNombre(r.datos.nombre), rol: r.datos.rol, redirectTo: urlCrearClave() }), { recargar: false });
  if (res) {
    aviso(res === 'actualizado' ? `${email} ya tenía usuario: quedó activo con el rol elegido.`
      : res === 'reenviado' ? `Le volvimos a mandar la invitación a ${email}.`
        : `Listo: le mandamos la invitación a ${email}.`, 'ok', 4500);
  }
  await cargarUsuarios();
}

// ═════════════════════════════════════════════════════════════
// CONTRASEÑA: crear (al llegar desde el mail) y olvidé
// ═════════════════════════════════════════════════════════════

function pantallaCrearClave(error = '') {
  app.innerHTML = `
    <form class="login" id="crear-clave">
      <img class="logo" src="../assets/logo-mitre-75.jpg" alt="Escudo C.D. Mitre 75 aniversario">
      <h1>Elegí tu contraseña</h1>
      <p class="ayuda" style="text-align:center">Con esta contraseña y tu mail vas a entrar al panel del torneo.</p>
      <label class="campo">Contraseña nueva (mínimo 8 caracteres)<input type="password" name="clave" autocomplete="new-password" minlength="8" required></label>
      <label class="campo">Repetila<input type="password" name="repetida" autocomplete="new-password" minlength="8" required></label>
      ${error ? `<p class="error-txt" role="alert">${esc(error)}</p>` : ''}
      <button class="btn grande primario" type="submit">Guardar y entrar</button>
    </form>`;
  document.getElementById('crear-clave').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const clave = String(fd.get('clave'));
    if (clave.length < 8) { pantallaCrearClave('Tiene que tener al menos 8 caracteres.'); return; }
    if (clave !== String(fd.get('repetida'))) { pantallaCrearClave('Las dos contraseñas no coinciden.'); return; }
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    btn.textContent = 'Guardando…';
    try {
      await db.actualizarClave(clave);
    } catch (err) {
      pantallaCrearClave(err.sinConexion ? 'Sin conexión. Probá de nuevo cuando tengas señal.' : (err.message || 'No se pudo guardar la contraseña.'));
      return;
    }
    history.replaceState(null, '', location.pathname);
    aviso('Listo: ya tenés tu contraseña.', 'ok');
    await entrar();
  });
}

async function olvideClave() {
  const r = await dialogo({
    titulo: 'Olvidé mi contraseña',
    contenido: '<label class="campo">Tu mail<input type="email" name="email" required autocomplete="username" inputmode="email"></label><p class="ayuda">Te mandamos un link para elegir una contraseña nueva.</p>',
    botones: [{ texto: 'Cancelar', valor: false, clase: 'secundario' }, { texto: 'Mandar link', valor: true, clase: 'primario' }],
  });
  const email = String(r.datos.email || '').trim();
  if (!r.valor || !email) return;
  try {
    await db.recuperarClave(email, urlCrearClave());
    aviso('Si ese mail tiene usuario, te llega un link para elegir una contraseña nueva. Revisá también la carpeta de spam.', 'ok', 6000);
  } catch (err) {
    aviso(err.sinConexion ? 'Sin conexión. Probá de nuevo cuando tengas señal.' : 'No se pudo mandar el link. Probá de nuevo.', 'error');
  }
}

// ═════════════════════════════════════════════════════════════
// INGRESO Y ARRANQUE
// ═════════════════════════════════════════════════════════════

// ── Instalar el panel como app ────────────────────────────
// Android/Chrome avisa con "beforeinstallprompt"; se guarda para mostrar nuestro botón "Instalar".
let pedidoInstalar = null;
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  pedidoInstalar = e;
  refrescarInstalar();
});
addEventListener('appinstalled', () => {
  pedidoInstalar = null;
  refrescarInstalar();
  aviso('Listo: el panel quedó instalado.', 'ok');
});
const esIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const yaInstalada = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function bloqueInstalar() {
  if (yaInstalada()) return '';
  if (pedidoInstalar) {
    return `<div class="instalar"><b>Instalá el panel en tu celular</b>
      <span class="ayuda">Queda como una app aparte ("Admin Torneo"), con su ícono, y abre directo acá.</span>
      <button class="btn primario" type="button" id="btn-instalar">Instalar</button></div>`;
  }
  if (esIOS) {
    return `<div class="instalar"><b>Instalá el panel en tu celular</b>
      <span class="ayuda">Tocá Compartir → Agregar a inicio. Queda como una app aparte ("Admin Torneo").</span></div>`;
  }
  return '';
}

function refrescarInstalar() {
  const z = document.getElementById('zona-instalar');
  if (z) z.innerHTML = bloqueInstalar();
}

document.addEventListener('click', async (e) => {
  if (!e.target.closest('#btn-instalar') || !pedidoInstalar) return;
  const pedido = pedidoInstalar;
  pedidoInstalar = null;
  await pedido.prompt();
  try { await pedido.userChoice; } catch { /* */ }
  refrescarInstalar();
});

function pantallaIngreso(error = '') {
  app.innerHTML = `
    <form class="login" id="login">
      <img class="logo" src="../assets/logo-mitre-75.jpg" alt="Escudo C.D. Mitre 75 aniversario">
      <h1>Panel del torneo</h1>
      ${MODO === 'demo' ? '<div class="banda prueba" style="border-radius:8px">Modo de prueba: entrá con cualquier email y contraseña.</div>' : ''}
      <label class="campo">Email<input type="email" name="email" autocomplete="username" required></label>
      <label class="campo">Contraseña<input type="password" name="clave" autocomplete="current-password" required></label>
      ${error ? `<p class="error-txt" role="alert">${esc(error)}</p>` : ''}
      <button class="btn grande primario" type="submit">Entrar</button>
      <button class="btn" type="button" id="olvide" style="border:0;background:transparent;color:var(--azul)">Olvidé mi contraseña</button>
      <div id="zona-instalar">${bloqueInstalar()}</div>
      <a href="../" class="ayuda" style="text-align:center">Ir a la web del torneo</a>
      <p class="pie">Versión ${ADMIN_VERSION}</p>
    </form>`;
  document.getElementById('olvide').addEventListener('click', olvideClave);
  document.getElementById('login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    btn.textContent = 'Entrando…';
    try {
      await db.ingresar(String(fd.get('email')).trim(), String(fd.get('clave')));
    } catch (err) {
      pantallaIngreso(err.sinConexion ? 'Sin conexión. Probá de nuevo cuando tengas señal.' : 'El email o la contraseña no son correctos.');
      return;
    }
    try {
      await entrar();
    } catch (err) {
      console.warn('[torneo]', err);
      pantallaIngreso('No se pudo abrir el panel. Probá de nuevo.');
    }
  });
}

async function entrar() {
  try {
    estado.yo = await db.miUsuario();
  } catch (err) {
    if (esErrorDeRed(err)) {
      app.innerHTML = '<div class="login"><p>Sin conexión. Probá de nuevo cuando tengas señal.</p><button class="btn primario" onclick="location.reload()">Reintentar</button></div>';
      return;
    }
  }
  if (!estado.yo) {
    app.innerHTML = `<div class="login"><h1>Panel del torneo</h1><p>Tu usuario no tiene permiso para cargar datos del torneo, o fue desactivado. Si creés que es un error, hablá con un admin.</p><button class="btn" id="salir">Cerrar sesión</button></div>`;
    document.getElementById('salir').onclick = async () => { await db.salir(); location.replace(location.pathname); };
    return;
  }
  // Entró por el link de la invitación y todavía no eligió contraseña: primero eso.
  if (estado.yo.sinClave) { pantallaCrearClave(); return; }
  try { estado.nombres = await db.nombresUsuarios(); } catch { estado.nombres = {}; }
  esqueleto();
  document.getElementById('contenido').innerHTML = '<div class="cargando">Cargando…</div>';
  protegerSalida(() => {
    if (estado.partido) { estado.partido = null; estado.directo = null; render(); return true; }
    if (estado.equipo) { estado.equipo = null; render(); return true; }
    if (estado.abierto) { acciones['cerrar-item'](); return true; }
    if (estado.vista !== 'resultados') { estado.vista = 'resultados'; render(); scrollTo(0, 0); return true; }
    return false;
  });
  almacen = await iniciarDatos({
    alCambiar() { if (almacen) renderSiSePuede(); },
    alEstado(e) {
      estado.conectado = e === 'conectado';
      pintarCabecera();
      if (estado.conectado) reintentar();
    },
  });
  render();
}

(async () => {
  db = await getDb();
  const u = await db.sesion();
  if (LLEGO_PARA_CREAR_CLAVE && u) pantallaCrearClave();
  else if (LLEGO_PARA_CREAR_CLAVE || LINK_VENCIDO) {
    history.replaceState(null, '', location.pathname);
    pantallaIngreso('El link del mail venció o ya se usó. Pedí que te reenvíen la invitación, o tocá "Olvidé mi contraseña".');
  } else if (u) await entrar();
  else pantallaIngreso();
})();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // Service worker propio del panel (scope /admin/), separado del de la web pública.
  navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});
}
