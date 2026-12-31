// Vista pública del torneo.
import { iniciarDatos } from './datos.js';
import { soltarCuandoNadieMira } from './pausa.js';
import { MODO } from './db.js';
import {
  cfg, calcularTabla, calcularGoleadores, calcularValla, leyendaZonas, textoDesempate, fechasOrdenadas, fechaEnCurso,
  esReprogramado, armarCruces, hayPlayoff, primeraFaseTerminada, podio, ganadorPartido, NOMBRE_RONDA,
  nombreCruce, tieneResultado, cuerpoTecnicoDe, COLUMNAS_TABLA, valorColumna, incidenciasPartido, tarjetasParaMostrar,
} from './calculos.js';
import { itemsDeFecha } from './fixture.js';
import { esc, plural, fechaLarga, hora } from './util.js';
import { protegerSalida } from './salida.js';
import { ofrecerInstalar } from './instalar.js';
import { VERSION } from './config.js';
import {
  escudo, mapaEquipos, nombreLado, hayPenales, partidoVisible, icoTarjeta,
  filaPartido, filaActividad, selectorFecha, libresHTML, insigniasJugador, leyendaInsignias,
  textoFinAnticipado, icoPelota, textoCuenta, etiquetaCruce, claseLargo,
} from './ui.js';

const pieVersion = document.getElementById('version');
if (pieVersion) pieVersion.textContent = `Versión ${VERSION}`; // puede faltar si quedó guardada la página anterior

const PESTANAS = [
  ['partidos', 'Partidos'],
  ['tabla', 'Tabla'],
  ['equipos', 'Equipos'],
  ['goleadores', 'Goleadores'],
  ['valla', 'Valla'],
  ['playoff', 'Playoff'],
];

const estado = {
  pestana: 'partidos',
  fechaId: null,      // null = la fecha en curso
  equipoId: null,
  partidoId: null,   // detalle de un partido (#partidos/<id>)
  D: null,
  desdeCache: false,
};

const $ = (s) => document.querySelector(s);

// ── Navegación ─────────────────────────────────────────────

function leerHash() {
  const [p, extra] = location.hash.replace('#', '').split('/');
  estado.pestana = PESTANAS.some(([k]) => k === p) ? p : 'partidos';
  estado.equipoId = estado.pestana === 'equipos' && extra ? extra : null;
  estado.partidoId = estado.pestana === 'partidos' && extra ? extra : null;
}

function ir(pestana, extra) {
  // replaceState: cambiar de pestaña no suma pasos al "atrás" del celular (ver salida.js)
  const h = `#${pestana}${extra ? `/${extra}` : ''}`;
  if (location.hash !== h) history.replaceState(history.state, '', h);
  leerHash();
  render();
}

function pintarPestanas() {
  $('#pestanas').innerHTML = PESTANAS.map(([k, l]) =>
    `<button class="pestana" role="tab" aria-selected="${estado.pestana === k}" data-tab="${k}">${l}</button>`).join('');
}

// ── Render principal ───────────────────────────────────────

function render() {
  pintarPestanas();
  const D = estado.D;
  if (!D) return;
  const c = cfg(D);
  $('#titulo').textContent = c.nombre || 'Nocturno Comercial';
  $('#subtitulo').textContent = c.subtitulo || '';
  document.title = `${c.nombre || 'Nocturno Comercial'} · C.D. Mitre`;

  // Sin avisos de conexión: si no hay señal, se ven los últimos datos guardados, sin decir nada.
  const bandas = [];
  if (MODO === 'demo') bandas.push('<div class="banda prueba">Modo de prueba: los datos quedan guardados solo en este navegador.</div>');
  $('#bandas').innerHTML = bandas.join('');

  const vistas = { partidos: vistaPartidos, tabla: vistaTabla, equipos: vistaEquipos, goleadores: vistaGoleadores, valla: vistaValla, playoff: vistaPlayoff };
  $('#contenido').innerHTML = vistas[estado.pestana](D);
}

// ── Partidos ───────────────────────────────────────────────

function vistaPartidos(D) {
  if (estado.partidoId) {
    const p = (D.partidos || []).find((x) => x.id === estado.partidoId);
    if (p && partidoVisible(p)) return detallePartido(D, p);
  }
  const fechas = fechasOrdenadas(D);
  if (!fechas.length) return '<div class="tarjeta"><div class="vacio">Todavía no se armó el fixture. Muy pronto vas a ver acá los partidos.</div></div>';
  let f = fechas.find((x) => x.id === estado.fechaId);
  if (!f) f = fechaEnCurso(D);
  const eqs = mapaEquipos(D);
  const items = itemsDeFecha(D, f);
  const filas = items.map((it) => (it.tipo === 'actividad' ? filaActividad(it) : filaPartido(D, it, f, eqs))).join('');
  return `
    <section class="tarjeta" aria-label="Partidos">
      ${selectorFecha(D, f)}
      ${filas || '<div class="vacio">Esta fecha todavía no tiene partidos.</div>'}
      ${libresHTML(D, f)}
    </section>
    <p class="pie">Los resultados se actualizan solos.</p>`;
}

// ── Detalle del partido ────────────────────────────────────

function detallePartido(D, p) {
  const eqs = mapaEquipos(D);
  const f = (D.fechas || []).find((x) => x.id === p.fecha_id);
  const delaFecha = f ? itemsDeFecha(D, f).filter((x) => x.tipo === 'partido') : [];
  const nro = delaFecha.findIndex((x) => x.id === p.id) + 1;
  const cruce = etiquetaCruce(p);
  const nombreF = f ? (f.fase === 'playoff' ? (f.nombre || `Fecha ${f.numero}`) : `Fecha ${f.numero}`) : '';
  const titulo = [nombreF, cruce && cruce !== nombreF ? cruce : (nro ? `Partido ${nro}` : '')].filter(Boolean).join(' · ');
  const estadoTxt = p.estado === 'en_juego' ? 'En juego' : 'Final';
  const r = ganadorPartido(p);
  const inc = incidenciasPartido(D, p);
  const fin = textoFinAnticipado(p, eqs);
  const pen = hayPenales(p);

  const equipo = (l) => {
    const eq = eqs.get(p[`${l}_id`]);
    const gana = r && r.ganador === p[`${l}_id`];
    return `<div class="dp-eq">${escudo(eq, 64)}<span class="dp-nombre${gana ? ' gana' : ''}">${esc(nombreLado(p, l, eqs))}</span></div>`;
  };
  const stat = (concepto, [a, b]) => `<div class="dp-stat"><span class="v">${a}</span><span class="c">${concepto}</span><span class="v">${b}</span></div>`;
  const lista = (titulo2, items, ico) => (items.length ? `
      <div class="dp-grupo"><span class="dp-grupo-tit">${titulo2}</span>
        ${items.map((x) => `<span class="dp-item">${ico}<span>${esc(x.nombre)}${esc(textoCuenta(x))}</span></span>`).join('')}
      </div>` : '');
  const porEquipo = (l) => {
    const x = inc[l];
    const sinId = x.sinIdentificar ? [{ nombre: 'Sin identificar', n: x.sinIdentificar }] : [];
    const cont = lista('Goles', [...x.goles, ...sinId], icoPelota())
      + lista('Amarillas', x.amarillas, icoTarjeta('amarilla'))
      + lista('Dobles amarillas', x.dobles, icoTarjeta('doble_amarilla'))
      + lista('Rojas', x.rojas, icoTarjeta('roja'));
    return `<section class="tarjeta pad dp-equipo" aria-label="${esc(nombreLado(p, l, eqs))}">
      <div class="dp-equipo-cab">${escudo(eqs.get(p[`${l}_id`]), 28)}<span>${esc(nombreLado(p, l, eqs))}</span></div>
      ${cont || '<span class="ayuda">Sin goles ni tarjetas.</span>'}
    </section>`;
  };

  return `
    <button class="volver" data-volver-fecha>‹ Volver a la fecha</button>
    <section class="detalle-partido" aria-label="Detalle del partido">
      <div class="dp-cab">
        <span class="dp-titulo">${esc(titulo)}</span>
        <span class="dp-sub">${esc(fechaLarga(p.dia))} · ${esc(hora(p.hora))} · <span class="dp-estado ${p.estado === 'en_juego' ? 'vivo' : ''}">${estadoTxt}</span></span>
      </div>
      <div class="dp-marcador">
        ${equipo('local')}
        <div class="dp-goles">
          <span class="dp-num">${p.goles_local ?? 0}</span><span class="dp-guion">-</span><span class="dp-num">${p.goles_visitante ?? 0}</span>
          ${pen ? `<span class="dp-pen">Penales: ${p.penales_local} a ${p.penales_visitante}</span>` : ''}
        </div>
        ${equipo('visitante')}
      </div>
      ${fin ? `<span class="dp-fin">${esc(fin)}</span>` : ''}
    </section>
    <section class="tarjeta" aria-label="Estadísticas">
      <div class="tarjeta-cab">Estadísticas</div>
      ${stat('Goles', inc.stats.goles)}
      ${stat('Amarillas', inc.stats.amarillas)}
      ${stat('Rojas', inc.stats.rojas)}
    </section>
    ${porEquipo('local')}
    ${porEquipo('visitante')}
    <p class="pie">${p.estado === 'en_juego' ? 'Se actualiza solo mientras se juega.' : 'Los resultados se actualizan solos.'}</p>`;
}

// ── Tabla ──────────────────────────────────────────────────

function vistaTabla(D) {
  const c = cfg(D);
  const t = calcularTabla(D);
  if (!t.length) return '<div class="tarjeta"><div class="vacio">Todavía no hay equipos cargados.</div></div>';
  const marca = (f) => (f.descalificado ? '<span class="marca-tabla desc">Descalificado</span>'
    : f.aDefinirPorSorteo ? '<span class="marca-tabla">A definir por sorteo</span>' : '');
  const filas = t.map((f) => `
    <div class="t-fila${f.descalificado ? ' descalificado' : ''}">
      <span><span class="pos ${f.zona || ''}">${f.pos}</span></span>
      <span class="eq">${escudo(f, 18)}<span class="nombre-tabla"><span class="${claseLargo(f.nombre)}">${esc(f.nombre)}</span>${marca(f)}</span></span>
      ${COLUMNAS_TABLA.map((col) => `<span class="num ${col.k}">${esc(valorColumna(f, col.k))}</span>`).join('')}
    </div>`).join('');
  const leyenda = leyendaZonas(c).map((z) => `<span class="item"><span class="cuadro ${z.zona}"></span>${esc(z.texto)}</span>`).join('');
  return `
    <section class="tarjeta tabla-pos" aria-label="Tabla de posiciones">
      <div class="t-fila cab"><span>#</span><span>Equipo</span>${COLUMNAS_TABLA.map((col) => `<span class="num" title="${esc(col.titulo)}">${esc(col.t)}</span>`).join('')}</div>
      ${filas}
    </section>
    <div class="leyenda">${leyenda}<span style="color:var(--sec)">${esc(textoDesempate(c))}</span></div>`;
}

// ── Equipos ────────────────────────────────────────────────

function vistaEquipos(D) {
  const t = calcularTabla(D);
  if (estado.equipoId) {
    const f = t.find((x) => x.equipo_id === estado.equipoId);
    if (f) return detalleEquipo(D, f);
  }
  if (!t.length) return '<div class="tarjeta"><div class="vacio">Todavía no hay equipos cargados.</div></div>';
  const lista = t.slice().sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return `<div class="grilla-equipos">${lista.map((f) => `
    <button class="tarjeta-equipo" data-equipo="${esc(f.equipo_id)}">
      ${escudo(f, 52)}
      <span class="n">${esc(f.nombre)}</span>
      <span class="s">${f.pj ? `${f.pos}º · ${plural(f.pts, 'punto', 'puntos')}` : 'Sin partidos jugados'}</span>
    </button>`).join('')}</div>`;
}

function detalleEquipo(D, f) {
  const eqs = mapaEquipos(D);
  const fechas = new Map((D.fechas || []).map((x) => [x.id, x]));
  const goleadores = calcularGoleadores(D).filter((g) => g.equipo_id === f.equipo_id);
  const plantel = (D.jugadores || []).filter((j) => j.equipo_id === f.equipo_id && j.activo !== false);
  const ct = cuerpoTecnicoDe(eqs.get(f.equipo_id));
  const golesDe = (j) => {
    const g = goleadores.find((x) => x.jugador_id === j.id || (!x.jugador_id && x.nombre.trim().toLowerCase() === j.nombre.trim().toLowerCase()));
    return g ? g.goles : 0;
  };
  const filasJug = plantel.map((j) => ({ nombre: j.nombre, goles: golesDe(j), id: j.id, primera: !!j.primera, veterano: !!j.veterano }));
  // Goleadores que no están en el plantel (se cargaron solo con el nombre)
  for (const g of goleadores) {
    const yaEsta = filasJug.some((x) => x.nombre.trim().toLowerCase() === g.nombre.trim().toLowerCase());
    if (!yaEsta) filasJug.push({ nombre: g.nombre, goles: g.goles });
  }
  // Tarjetas del equipo (solo de partidos en juego o terminados). La doble amarilla es 1 roja y sus amarillas no suman.
  const visibles = new Set((D.partidos || []).filter(partidoVisible).map((p) => p.id));
  for (const t of tarjetasParaMostrar(D, visibles).filter((x) => x.equipo_id === f.equipo_id)) {
    const k = String(t.nombre || '').trim().toLowerCase();
    let fila = filasJug.find((x) => (t.jugador_id && x.id === t.jugador_id) || x.nombre.trim().toLowerCase() === k);
    if (!fila) { fila = { nombre: String(t.nombre).trim(), goles: 0 }; filasJug.push(fila); }
    fila.amarilla = (fila.amarilla || 0) + t.amarillas;
    fila.roja = (fila.roja || 0) + t.rojas;
  }
  const cuentaTarjetas = (j) => ['amarilla', 'roja'].filter((x) => j[x])
    .map((x) => `<span class="cuenta-tarjetas" aria-label="${plural(j[x], x, x + 's')}">${icoTarjeta(x)}${j[x]}</span>`).join('');
  filasJug.sort((a, b) => b.goles - a.goles || a.nombre.localeCompare(b.nombre, 'es'));

  const partidos = (D.partidos || [])
    .filter((p) => p.local_id === f.equipo_id || p.visitante_id === f.equipo_id)
    .sort((a, b) => `${a.dia} ${a.hora}`.localeCompare(`${b.dia} ${b.hora}`));
  const filaP = (p) => {
    const fecha = fechas.get(p.fecha_id);
    const local = p.local_id === f.equipo_id;
    const rival = nombreLado(p, local ? 'visitante' : 'local', eqs);
    const etiqueta = p.ronda === 'todos' ? `Fecha ${fecha ? fecha.numero : ''}` : nombreCruce(p.ronda, p.llave);
    let res;
    if (p.estado === 'finalizado' && tieneResultado(p)) {
      const gf = local ? p.goles_local : p.goles_visitante;
      const gc = local ? p.goles_visitante : p.goles_local;
      const r = ganadorPartido(p);
      const letra = gf > gc ? 'G' : gf < gc ? 'P' : r ? (r.ganador === f.equipo_id ? 'G' : 'P') : 'E';
      const pen = hayPenales(p) ? ` (${local ? p.penales_local : p.penales_visitante}-${local ? p.penales_visitante : p.penales_local} pen.)` : '';
      res = `<span class="res ${letra}">${letra} ${gf}-${gc}${pen}</span>`;
    } else if (p.estado === 'en_juego') {
      res = `<span class="res vivo">En juego ${p.goles_local ?? 0}-${p.goles_visitante ?? 0}</span>`;
    } else if (p.estado === 'suspendido') {
      res = '<span class="res pend">Suspendido</span>';
    } else if (esReprogramado(p, fecha)) {
      res = `<span class="res pend" style="color:var(--reprog)">Reprog. ${esc(fechaLarga(p.dia).split(' ')[1] || '')} ${esc(hora(p.hora))}</span>`;
    } else {
      res = `<span class="res pend">${esc(fechaLarga(p.dia).split(' ')[0].slice(0, 3))} ${esc(fechaLarga(p.dia).split(' ')[1] || '')} ${esc(hora(p.hora))}</span>`;
    }
    return `<div class="fila" style="font-size:13px"><span style="flex:1;min-width:0"><span style="color:var(--sec)">${esc(etiqueta)} - </span>${esc(rival)}</span>${res}</div>`;
  };

  return `
    <button class="volver" data-volver>‹ Todos los equipos</button>
    <section class="ficha">
      <div class="top">
        ${escudo(f, 64)}
        <div>
          <div class="nombre">${esc(f.nombre)}</div>
          <div class="sub">${f.pj ? `${f.pos}º en la tabla · ${plural(f.pts, 'punto', 'puntos')}` : 'Todavía no jugó'}</div>
        </div>
      </div>
      <div class="stats">${[['PJ', f.pj], ['G', f.g], ['E', f.e], ['P', f.p], ['GF', f.gf], ['GC', f.gc]]
        .map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join('')}</div>
    </section>
    ${ct.length ? `<section class="tarjeta" aria-label="Cuerpo técnico">
      <div class="tarjeta-cab">Cuerpo técnico</div>
      ${ct.map((x) => `<div class="fila"><span style="flex:1;font-weight:500">${esc(x.nombre)}</span></div>`).join('')}
    </section>` : ''}
    <section class="tarjeta">
      <div class="tarjeta-cab"><span style="flex:1">Jugadores</span><span>Goles</span></div>
      ${filasJug.length ? filasJug.map((j) => `<div class="fila"><span style="flex:1;font-weight:500">${esc(j.nombre)}${insigniasJugador(j)}</span>${cuentaTarjetas(j)}<span class="num-grande ${j.goles ? '' : 'cero'}">${j.goles || '–'}</span></div>`).join('')
        : '<div class="vacio" style="text-align:left">Todavía no se cargaron los jugadores de este equipo.</div>'}
      ${leyendaInsignias(filasJug)}
    </section>
    <section class="tarjeta">
      <div class="tarjeta-cab">Partidos</div>
      ${partidos.length ? partidos.map(filaP).join('') : '<div class="vacio">Todavía no tiene partidos en el fixture.</div>'}
    </section>`;
}

// ── Goleadores y valla ─────────────────────────────────────

function vistaGoleadores(D) {
  const eqs = mapaEquipos(D);
  const g = calcularGoleadores(D);
  if (!g.length) return '<div class="tarjeta"><div class="vacio">Todavía no hay goles cargados.</div></div>';
  return `
    <section class="tarjeta" aria-label="Goleadores">
      <div class="tarjeta-cab"><span style="width:28px">#</span><span style="flex:1">Jugador</span><span>Goles</span></div>
      ${g.map((x) => {
        const eq = eqs.get(x.equipo_id);
        return `<div class="fila">
          <span style="width:28px;color:var(--sec);font-weight:600">${x.pos}</span>
          <div style="flex:1;min-width:0;display:flex;flex-direction:column">
            <span style="font-weight:600">${esc(x.nombre)}</span>
            <span style="font-size:12px;color:var(--sec);display:flex;align-items:center;gap:5px">${escudo(eq, 14)}${esc(eq ? eq.nombre : '')}</span>
          </div>
          <span class="num-grande" style="font-size:22px">${x.goles}</span>
        </div>`;
      }).join('')}
    </section>`;
}

function vistaValla(D) {
  const v = calcularValla(D);
  if (!v.length) return '<div class="tarjeta"><div class="vacio">Todavía no hay partidos terminados.</div></div>';
  return `
    <section class="tarjeta" aria-label="Valla menos vencida">
      <div class="tarjeta-cab"><span style="width:28px">#</span><span style="flex:1">Equipo</span><span style="width:40px;text-align:center">PJ</span><span style="width:84px;text-align:right">Goles en contra</span></div>
      ${v.map((x) => `<div class="fila">
        <span style="width:28px;color:var(--sec);font-weight:600">${x.pos}</span>
        <span style="flex:1;display:flex;align-items:center;gap:6px;font-weight:600;min-width:0">${escudo(x, 18)}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(x.nombre)}</span></span>
        <span style="width:40px;text-align:center">${x.pj}</span>
        <span class="num-grande" style="width:84px;color:var(--texto)">${x.gc}</span>
      </div>`).join('')}
    </section>
    <p class="pie">Cuenta los goles recibidos en la 1ª fase, por equipo.</p>`;
}

// ── Playoff ────────────────────────────────────────────────

const ORDEN_RONDAS = ['cuartos', 'semi', 'tercer_puesto', 'final_playoff', 'final', 'gran_final'];

function cruceHTML(p, eqs, { proyeccion = false } = {}) {
  const r = ganadorPartido(p);
  const jugado = !proyeccion && tieneResultado(p) && p.estado !== 'programado';
  const pen = hayPenales(p);
  const ln = (lado) => {
    const id = p[`${lado}_id`];
    const eq = eqs.get(id);
    const origen = p[`${lado}_origen`];
    const nombre = eq ? eq.nombre : origen || 'A definir';
    return `<div class="ln">
      ${eq ? escudo(eq, 18) : ''}
      <span class="n ${r && r.ganador === id ? 'gana' : ''}">${eq && origen && /º$/.test(origen) ? `<span class="o">${esc(origen)}</span> ` : ''}${esc(nombre)}</span>
      <span class="g">${jugado ? `${p[`goles_${lado}`]}${pen ? ` (${p[`penales_${lado}`]})` : ''}` : '–'}</span>
    </div>`;
  };
  let meta = '';
  if (!proyeccion) {
    if (p.estado === 'en_juego') meta = '<span style="color:var(--vivo);font-weight:700">En juego</span>';
    else if (p.estado === 'programado' && p.dia) meta = `${esc(fechaLarga(p.dia))} · ${esc(hora(p.hora))}`;
    else if (p.estado === 'suspendido') meta = 'Suspendido';
  }
  return `<div class="cruce">${ln('local')}${ln('visitante')}${meta ? `<div class="meta">${meta}</div>` : ''}</div>`;
}

function granFinalHTML(p, eqs, c, proyeccion) {
  const r = ganadorPartido(p);
  const lado = (l, der) => {
    const eq = eqs.get(p[`${l}_id`]);
    const origen = p[`${l}_origen`];
    const sub = origen === '1º' ? '1º todos contra todos' : origen === 'Ganador del playoff' ? 'Ganador del playoff' : origen || '';
    return `<div class="lado ${der ? 'der' : ''}"><b>${esc(eq ? eq.nombre : 'A definir')}</b><small>${esc(sub)}</small></div>`;
  };
  const jugado = !proyeccion && tieneResultado(p) && p.estado !== 'programado';
  const centro = jugado
    ? `<span class="marcador">${p.goles_local}${hayPenales(p) ? ` (${p.penales_local})` : ''} – ${p.goles_visitante}${hayPenales(p) ? ` (${p.penales_visitante})` : ''}</span>`
    : '<span style="font-family:var(--titulos);font-size:18px;color:var(--sobre-azul)">vs</span>';
  const cuando = !proyeccion && p.estado === 'programado' && p.dia ? `<small>${esc(fechaLarga(p.dia))} · ${esc(hora(p.hora))}</small>` : '';
  const campeon = r ? `<b style="font-size:16px">Campeón: ${esc(eqs.get(r.ganador)?.nombre || '')}</b>` : '';
  return `
    <section class="gran-final">
      <span class="tit">${p.ronda === 'final' ? 'FINAL' : 'GRAN FINAL'}</span>
      <div class="vs">${lado('local')}${centro}${lado('visitante', true)}</div>
      ${cuando}${campeon}
      <small>Si empatan, se define por penales: 5 por equipo y después uno y uno.</small>
    </section>`;
}

function vistaPlayoff(D) {
  const c = cfg(D);
  const eqs = mapaEquipos(D);
  if (c.primero_modo === 'campeon') {
    const t = calcularTabla(D);
    const lider = t[0];
    return `<div class="tarjeta pad"><p style="margin:0">En este torneo no hay playoff: el 1º de la tabla sale campeón.</p>
      ${lider && lider.pj ? `<p class="ayuda">${primeraFaseTerminada(D) ? 'Campeón' : 'Hoy va 1º'}: <b>${esc(lider.nombre)}</b></p>` : ''}</div>`;
  }
  const real = hayPlayoff(D);
  let partidos;
  if (real) {
    partidos = (D.partidos || []).filter((p) => p.ronda !== 'todos');
  } else {
    partidos = armarCruces(c, calcularTabla(D)).flatMap((r) => r.partidos.map((p) => ({
      ronda: p.ronda, llave: p.llave,
      local_id: p.local.equipo_id, visitante_id: p.visitante.equipo_id,
      local_origen: p.local.origen, visitante_origen: p.visitante.origen,
    })));
    // En la proyección, los cruces que dependen de otros partidos no llevan equipo
    partidos.forEach((p) => {
      if (!/º$/.test(p.local_origen || '')) p.local_id = null;
      if (!/º$/.test(p.visitante_origen || '')) p.visitante_id = null;
    });
  }
  const proyeccion = !real;
  const hayTabla = calcularTabla(D).some((f) => f.pj > 0);
  if (proyeccion && !hayTabla) {
    partidos.forEach((p) => { p.local_id = null; p.visitante_id = null; });
  }

  const bloques = [];
  for (const ronda of ORDEN_RONDAS) {
    const ps = partidos.filter((p) => p.ronda === ronda).sort((a, b) => (a.llave || 0) - (b.llave || 0));
    if (!ps.length) continue;
    if (ronda === 'gran_final' || (ronda === 'final' && c.primero_modo !== 'final')) {
      bloques.push({ gran: true, html: granFinalHTML(ps[0], eqs, c, proyeccion) });
      continue;
    }
    let nota = '';
    if (ronda === 'final_playoff' && !c.tercer_puesto) nota = '<span class="ayuda">El que pierde queda 3º en el torneo.</span>';
    bloques.push({ html: `<span class="ronda-tit">${esc(ronda === 'semi' && c.primero_modo === 'final' ? 'Semifinales del playoff' : NOMBRE_RONDA[ronda])}</span>${ps.map((p) => cruceHTML(p, eqs, { proyeccion })).join('')}${nota}` });
  }
  const normales = bloques.filter((b) => !b.gran).map((b) => b.html).join('');
  const gran = bloques.filter((b) => b.gran).map((b) => b.html).join('');
  const pod = real ? podio(D) : null;
  const podioHTML = pod ? `
    <section class="tarjeta pad"><span class="titulo-seccion">Podio</span>
      <div class="podio">
        ${[['1º', pod.campeon], ['2º', pod.segundo], ['3º', pod.tercero]].filter(([, id]) => id).map(([k, id]) =>
          `<div style="display:flex;align-items:center;gap:8px"><b style="width:26px">${k}</b>${escudo(eqs.get(id), 22)}<span style="font-weight:600">${esc(eqs.get(id)?.nombre || '')}</span></div>`).join('')}
      </div></section>` : '';

  return `
    ${proyeccion ? `<p class="ayuda" style="margin:0 4px">${hayTabla ? 'Así quedarían los cruces con la tabla de hoy.' : 'Así se van a armar los cruces cuando termine la 1ª fase.'}</p>` : ''}
    ${podioHTML}
    ${normales ? `<section class="tarjeta pad" style="gap:10px">${normales}</section>` : ''}
    ${gran}
    ${!gran ? '<p class="pie">Si empatan, se define por penales: 5 por equipo y después uno y uno.</p>' : ''}`;
}

// ── Eventos ────────────────────────────────────────────────

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-tab]');
  if (t) {
    if (t.dataset.tab === estado.pestana && !estado.equipoId && !estado.partidoId) return;
    ir(t.dataset.tab);
    return;
  }
  const f = e.target.closest('[data-fecha]');
  if (f && !f.disabled) {
    const fechas = fechasOrdenadas(estado.D);
    const x = fechas[Number(f.dataset.fecha)];
    if (x) { estado.fechaId = x.id; render(); }
    return;
  }
  const pa = e.target.closest('[data-partido]');
  if (pa) {
    e.preventDefault();
    const partido = (estado.D?.partidos || []).find((x) => x.id === pa.dataset.partido);
    if (partido) estado.fechaId = partido.fecha_id; // al volver, la misma fecha
    ir('partidos', pa.dataset.partido);
    scrollTo(0, 0);
    return;
  }
  if (e.target.closest('[data-volver-fecha]')) { ir('partidos'); scrollTo(0, 0); return; }
  const eq = e.target.closest('[data-equipo]');
  if (eq) { ir('equipos', eq.dataset.equipo); scrollTo(0, 0); return; }
  if (e.target.closest('[data-volver]')) { ir('equipos'); }
});

addEventListener('hashchange', () => { leerHash(); render(); });

// ── Arranque ───────────────────────────────────────────────

ofrecerInstalar();
leerHash();
pintarPestanas();
protegerSalida(() => {
  if (estado.equipoId) { ir('equipos'); return true; }
  if (estado.partidoId) { ir('partidos'); scrollTo(0, 0); return true; }
  if (estado.pestana !== 'partidos') { ir('partidos'); scrollTo(0, 0); return true; }
  return false;
});
iniciarDatos({
  alCambiar(D, info) {
    estado.D = D;
    estado.desdeCache = !!info.desdeCache;
    render();
  },
}).then((almacen) => {
  const pausa = soltarCuandoNadieMira(almacen);
  // Botón de actualizar: trae los datos, reabre el canal y reinicia el contador de inactividad.
  const btn = $('#actualizar');
  btn.addEventListener('click', async () => {
    if (btn.classList.contains('girando')) return;
    btn.classList.add('girando');
    pausa.reiniciar();
    // Gira al menos una vuelta, para que se note aunque los datos lleguen al instante.
    await Promise.all([almacen.actualizar(), new Promise((r) => setTimeout(r, 700))]);
    btn.classList.remove('girando');
  });
}).catch((err) => {
  console.warn('[torneo]', err);
  $('#contenido').innerHTML = '<div class="tarjeta"><div class="vacio">No pudimos cargar el torneo. Probá de nuevo en un rato.</div></div>';
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
