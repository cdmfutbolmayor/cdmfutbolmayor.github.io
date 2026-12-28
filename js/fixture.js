// Generación del fixture (todos contra todos, método del círculo) y de los días de juego.
// Puro: devuelve filas listas para guardar, sin tocar la base.

import { cfg, armarCruces, calcularTabla, fechasOrdenadas, NOMBRE_RONDA } from './calculos.js';
import { parseISO, sumarDias, sumarMinutos, hora, esFeriadoEspecial, claveDiaHora } from './util.js';

/**
 * Método del círculo. Con N impar se agrega un "Libre" (null).
 * Devuelve rondas: [[{local, visitante}], …] con N-1 rondas (o N si es impar).
 */
export function roundRobin(ids) {
  return roundRobinConLibre(ids).map((r) => r.partidos);
}

/** Igual que roundRobin, pero también dice quién queda libre en cada ronda (o null). */
export function roundRobinConLibre(ids) {
  const lista = ids.slice();
  if (lista.length < 2) return [];
  if (lista.length % 2 === 1) lista.push(null);
  const n = lista.length;
  const rondas = [];
  let rot = lista.slice();
  for (let r = 0; r < n - 1; r++) {
    const partidos = [];
    let libre = null;
    for (let i = 0; i < n / 2; i++) {
      let a = rot[i];
      let b = rot[n - 1 - i];
      // Alternar local/visitante para que nadie sea siempre local.
      if (i === 0 ? r % 2 === 1 : (r + i) % 2 === 1) [a, b] = [b, a];
      if (a === null) libre = b;
      else if (b === null) libre = a;
      else partidos.push({ local: a, visitante: b });
    }
    rondas.push({ partidos, libre });
    // Rotar todos menos el primero.
    rot = [rot[0], rot[n - 1], ...rot.slice(1, n - 1)];
  }
  return rondas;
}

/**
 * Plantilla del fixture por número de sorteo (1..n): quién juega contra quién en cada fecha.
 * [{ partidos:[{local:1, visitante:8}], libre: 5|null }]
 * Cada par se cruza una sola vez y, con n impar, cada número queda libre una sola vez.
 */
export function plantillaFixture(n) {
  if (n === 7) return PLANTILLA_7.map(([partidos, libre]) => ({
    partidos: partidos.map(([local, visitante]) => ({ local, visitante })),
    libre,
  }));
  return roundRobinConLibre(Array.from({ length: n }, (_, i) => i + 1));
}

/**
 * Fixture fijo para 7 equipos (el que se repartió impreso a los delegados).
 * Por fecha: [[local, visitante] del 1º, 2º y 3º partido], libre.
 * Cada equipo juega 2 veces en cada turno, es 3 veces local, queda libre una vez
 * y nunca juega en el mismo turno dos fechas seguidas.
 */
export const PLANTILLA_7 = [
  [[[7, 6], [2, 1], [3, 4]], 5],
  [[[4, 1], [7, 3], [2, 5]], 6],
  [[[5, 3], [6, 2], [4, 7]], 1],
  [[[2, 4], [5, 7], [1, 6]], 3],
  [[[1, 5], [6, 4], [3, 2]], 7],
  [[[7, 2], [3, 1], [5, 6]], 4],
  [[[6, 3], [4, 5], [1, 7]], 2],
];

/** Estado del sorteo: qué número tiene cada equipo activo y qué falta. */
export function estadoSorteo(D) {
  const activos = (D.equipos || []).filter((e) => e.activo !== false);
  const n = activos.length;
  const porNumero = new Map();
  for (const e of activos) {
    const k = Number(e.numero_sorteo);
    if (k >= 1 && k <= n && !porNumero.has(k)) porNumero.set(k, e);
  }
  const sinNumero = activos.filter((e) => ![...porNumero.values()].includes(e));
  return { n, porNumero, sinNumero, completo: n >= 2 && porNumero.size === n };
}

/** Los próximos `cantidad` días de juego a partir de `desde` (inclusive). */
export function diasDeJuego(desde, diasSemana, cantidad) {
  const dias = (diasSemana && diasSemana.length ? diasSemana : [2, 5]).map(Number);
  const res = [];
  let iso = String(desde).slice(0, 10);
  let guard = 0;
  while (res.length < cantidad && guard < 2000) {
    if (dias.includes(parseISO(iso).getDay())) res.push(iso);
    iso = sumarDias(iso, 1);
    guard++;
  }
  return res;
}

/** El siguiente día de juego estrictamente posterior a `iso`. */
export function siguienteDiaDeJuego(iso, diasSemana) {
  return diasDeJuego(sumarDias(iso, 1), diasSemana, 1)[0];
}

export function horarios(c, cantidad) {
  const h0 = hora(c.hora_primer_partido) || '20:30';
  const paso = Number(c.minutos_entre_partidos) || 60;
  return Array.from({ length: cantidad }, (_, i) => sumarMinutos(h0, i * paso));
}

/**
 * Arma el fixture de la 1ª fase.
 * Devuelve { fechas:[{numero, fase, nombre, dia_previsto, partidos:[{local_id, visitante_id, dia, hora, ronda}] }], avisos:[texto] }
 */
export function armarFixture(D) {
  const c = cfg(D);
  const sorteo = estadoSorteo(D);
  if (!sorteo.completo) return { fechas: [], avisos: [], faltan: sorteo.n - sorteo.porNumero.size };
  // El equipo con el número k ocupa el lugar k de la plantilla.
  const rondas = plantillaFixture(sorteo.n).map((r) => r.partidos.map((p) => ({
    local: sorteo.porNumero.get(p.local).id,
    visitante: sorteo.porNumero.get(p.visitante).id,
  })));
  const dias = diasDeJuego(c.fecha_inicio, c.dias_juego, rondas.length);
  const avisos = [];
  const fechas = rondas.map((partidos, i) => {
    const dia = dias[i];
    const aviso = esFeriadoEspecial(dia);
    if (aviso) avisos.push(`Fecha ${i + 1}: ${aviso}`);
    const hs = horarios(c, partidos.length);
    return {
      numero: i + 1,
      fase: 'todos',
      nombre: null,
      dia_previsto: dia,
      partidos: partidos.map((p, j) => ({
        ronda: 'todos',
        local_id: p.local,
        visitante_id: p.visitante,
        dia,
        hora: hs[j],
      })),
    };
  });
  return { fechas, avisos };
}

/** Puede regenerarse solo si no hay resultados cargados. */
export function puedeRegenerarFixture(D) {
  return !(D.partidos || []).some(
    (p) => p.estado !== 'programado' || p.goles_local !== null && p.goles_local !== undefined
  ) && !(D.goles || []).length;
}

/** Último día con algo programado (partidos o actividades). */
function ultimoDia(D) {
  const dias = [
    ...(D.partidos || []).map((p) => p.dia),
    ...(D.fechas || []).map((f) => f.dia_previsto),
    ...(D.actividades || []).map((a) => a.dia),
  ].filter(Boolean).map((d) => String(d).slice(0, 10)).sort();
  return dias[dias.length - 1] || cfg(D).fecha_inicio;
}

/**
 * Arma las fechas y partidos del playoff según la tabla actual.
 * Devuelve { fechas:[{numero, fase:'playoff', nombre, dia_previsto, partidos:[…]}], avisos }
 */
export function armarPlayoff(D) {
  const c = cfg(D);
  const tabla = calcularTabla(D);
  const rondas = armarCruces(c, tabla);
  const numeroBase = Math.max(0, ...(D.fechas || []).map((f) => Number(f.numero) || 0));
  let dia = ultimoDia(D);
  const avisos = [];
  const fechas = rondas.map((r, i) => {
    dia = siguienteDiaDeJuego(dia, c.dias_juego);
    const aviso = esFeriadoEspecial(dia);
    if (aviso) avisos.push(`${NOMBRE_RONDA[r.ronda]}: ${aviso}`);
    const hs = horarios(c, r.partidos.length);
    return {
      numero: numeroBase + i + 1,
      fase: 'playoff',
      nombre: r.nombre,
      dia_previsto: dia,
      partidos: r.partidos.map((p, j) => ({
        ronda: p.ronda,
        llave: p.llave,
        local_id: p.local.equipo_id,
        visitante_id: p.visitante.equipo_id,
        local_origen: p.local.origen,
        visitante_origen: p.visitante.origen,
        dia,
        hora: hs[j],
      })),
    };
  });
  return { fechas, avisos };
}

/**
 * "Mover toda la fecha": nuevo día previsto y se corren los partidos/actividades que estaban en el día previsto.
 * Devuelve { partidos:[{id, dia}], actividades:[{id, dia}] }
 */
export function moverFecha(D, fecha, nuevoDia) {
  const viejo = String(fecha.dia_previsto).slice(0, 10);
  const mismos = (x) => x.fecha_id === fecha.id && String(x.dia).slice(0, 10) === viejo;
  return {
    partidos: (D.partidos || []).filter(mismos).map((p) => ({ id: p.id, dia: nuevoDia })),
    actividades: (D.actividades || []).filter(mismos).map((a) => ({ id: a.id, dia: nuevoDia })),
  };
}

/** ¿La fecha ya tiene partidos jugados o en juego? */
const yaEmpezo = (D, f) => (D.partidos || []).some((p) => p.fecha_id === f.id && (p.estado === 'finalizado' || p.estado === 'en_juego'));

/**
 * Mover una fecha sin que las fechas queden desordenadas. Las siguientes que quedarían antes (o el mismo día)
 * pasan al próximo día de juego libre, en cadena; las que ya tienen partidos jugados no se tocan.
 * Devuelve { anterior, movidas:[{ fecha, dia, partidos, actividades }], jugadas:[fecha] }
 *   anterior: la fecha previa que impide adelantarla (o null). movidas: la primera es la que se pidió mover.
 */
export function moverFechaEnCadena(D, fecha, nuevoDia) {
  const diaDe = (f) => String(f.dia_previsto).slice(0, 10);
  const fechas = fechasOrdenadas(D);
  const pos = fechas.findIndex((f) => f.id === fecha.id);
  const anterior = nuevoDia < diaDe(fecha)
    ? fechas.slice(0, pos).reverse().find((f) => diaDe(f) >= nuevoDia) || null
    : null;
  const movidas = [{ fecha, dia: nuevoDia, ...moverFecha(D, fecha, nuevoDia) }];
  const jugadas = [];
  let piso = nuevoDia;
  for (const f of fechas.slice(pos + 1)) {
    if (yaEmpezo(D, f)) {
      if (diaDe(f) <= nuevoDia) jugadas.push(f);
      continue;
    }
    if (diaDe(f) > piso) { piso = diaDe(f); continue; }
    piso = siguienteDiaDeJuego(piso, cfg(D).dias_juego);
    movidas.push({ fecha: f, dia: piso, ...moverFecha(D, f, piso) });
  }
  return { anterior, movidas, jugadas };
}

/**
 * Cómo queda la fecha si un partido o actividad pasa a ese día y hora.
 * Devuelve { cambia, juntos, items }: si cambia el orden, con cuáles pasa a coincidir en día y hora, y la lista nueva.
 */
export function ordenAlCambiar(D, fecha, id, { dia, hora: h }) {
  const antes = itemsDeFecha(D, fecha);
  const cambiar = (xs) => (xs || []).map((x) => (x.id === id ? { ...x, dia, hora: h } : x));
  const items = itemsDeFecha({ ...D, partidos: cambiar(D.partidos), actividades: cambiar(D.actividades) }, fecha);
  const clave = (x) => claveDiaHora(x.dia, x.hora);
  const viejo = antes.find((x) => x.id === id);
  const juntos = viejo && clave(viejo) !== claveDiaHora(dia, h)
    ? items.filter((x) => x.id !== id && clave(x) === claveDiaHora(dia, h))
    : [];
  return { cambia: antes.some((x, i) => x.id !== items[i].id), juntos, items };
}

/** Partidos y actividades de una fecha, intercalados por día y hora. */
export function itemsDeFecha(D, fecha) {
  if (!fecha) return [];
  const orden = { cuartos: 1, semi: 2, tercer_puesto: 3, final_playoff: 4, final: 5, gran_final: 6, todos: 0 };
  const ps = (D.partidos || []).filter((p) => p.fecha_id === fecha.id).map((p) => ({ tipo: 'partido', ...p }));
  const as = (D.actividades || []).filter((a) => a.fecha_id === fecha.id).map((a) => ({ tipo: 'actividad', ...a }));
  return [...ps, ...as].sort((a, b) => {
    const k = claveDiaHora(a.dia, a.hora).localeCompare(claveDiaHora(b.dia, b.hora));
    if (k) return k;
    return (orden[a.ronda] || 0) - (orden[b.ronda] || 0) || (a.llave || 0) - (b.llave || 0);
  });
}
