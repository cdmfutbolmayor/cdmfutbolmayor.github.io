// Cálculos del torneo: tabla, desempates, goleadores, valla, zonas y cruces.
// Módulo PURO: sin dependencias, sin DOM, sin red. Lo usan la vista pública, el admin y las placas.
//
// D = { config, equipos, jugadores, fechas, partidos, goles, actividades }

export const CONFIG_DEFECTO = {
  nombre: 'Nocturno Comercial',
  subtitulo: 'C.D. Mitre · 75 aniversario',
  fecha_inicio: '2026-12-04',
  dias_juego: [2, 5],
  hora_primer_partido: '20:15',
  minutos_entre_partidos: 60,
  // Reglamento 2026-2027: ganado 2, empatado 1, perdido 0
  puntos_ganado: 2,
  puntos_empate: 1,
  puntos_perdido: 0,
  // Si después de todo sigue el empate: sorteo (torneo_equipos.orden_desempate, lo carga el admin)
  desempate: ['puntos', 'diferencia', 'goles_favor', 'entre_ellos', 'fair_play'],
  primero_modo: 'final',
  playoff_cantidad: 4,
  tercer_puesto: false,
  // Acumulación de amarillas: a las 2 → 1 fecha o $15.000; a las 4 → 2 fechas o $30.000; a las 6 → 4 fechas o $45.000
  amarillas_umbrales: [2, 4, 6],
  amarillas_fechas: [1, 2, 4],
  amarillas_multas: [15000, 30000, 45000],
};

/** Gol que suma al marcador pero no se sabe quién lo hizo: no cuenta para goleadores. */
export const SIN_IDENTIFICAR = 'Sin identificar';
export const esSinIdentificar = (g) => !g.jugador_id && String(g.jugador_nombre || '').trim().toLowerCase() === SIN_IDENTIFICAR.toLowerCase();

export const NOMBRE_DESEMPATE = {
  puntos: 'Puntos',
  diferencia: 'Diferencia de gol',
  goles_favor: 'Goles a favor',
  entre_ellos: 'Partido entre sí',
  fair_play: 'Fair play',
};

/**
 * Tipos de tarjeta en torneo_tarjetas.tipo:
 *   'amarilla' · 'roja' (roja directa) · 'doble_amarilla' (segunda amarilla del mismo partido = expulsión).
 * Una doble amarilla se carga como: la 1ª 'amarilla' + una fila 'doble_amarilla'. Esas dos amarillas
 * no suman para la acumulación y en fair play cuentan como una roja (3 puntos).
 */
export const NOMBRE_TARJETA = { amarilla: 'Amarilla', roja: 'Roja', doble_amarilla: 'Doble amarilla' };

// ── Cuerpo técnico (sql/010) ──
export const MAX_CUERPO_TECNICO = 3;
/** Cuerpo técnico del equipo, limpio: [{ nombre }], sin vacíos ni repetidos, hasta 3. */
export function cuerpoTecnicoDe(equipo) {
  const lista = Array.isArray(equipo && equipo.cuerpo_tecnico) ? equipo.cuerpo_tecnico : [];
  const vistos = new Set();
  const out = [];
  for (const x of lista) {
    const nombre = String((x && x.nombre) || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const k = nombre.toLowerCase();
    if (!nombre || vistos.has(k)) continue;
    vistos.add(k);
    out.push({ nombre });
    if (out.length === MAX_CUERPO_TECNICO) break;
  }
  return out;
}
export const PUNTOS_FAIR_PLAY = { amarilla: 1, roja: 3 };

export const NOMBRE_RONDA = {
  todos: 'Todos contra todos',
  cuartos: 'Cuartos de final',
  semi: 'Semifinales',
  final_playoff: 'Final del playoff',
  gran_final: 'Gran final',
  tercer_puesto: '3er puesto',
  final: 'Final',
};

/** Nombre corto de un partido de playoff: "Semi 1", "Final del playoff" */
export function nombreCruce(ronda, llave) {
  if (ronda === 'cuartos') return `Cuartos ${llave}`;
  if (ronda === 'semi') return `Semi ${llave}`;
  return NOMBRE_RONDA[ronda] || '';
}

export function cfg(D) {
  return { ...CONFIG_DEFECTO, ...(D && D.config ? D.config : {}) };
}

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

export function tieneResultado(p) {
  return num(p.goles_local) !== null && num(p.goles_visitante) !== null;
}

/** Un partido suma en la tabla si es de la 1ª fase, está finalizado y tiene resultado. */
export function cuentaParaTabla(p) {
  return p.ronda === 'todos' && p.estado === 'finalizado' && p.local_id && p.visitante_id && tieneResultado(p);
}

// ─────────────────────────────────────────────────────────────
// Partidos que no se terminan jugando
// ─────────────────────────────────────────────────────────────
//   partido.no_presentado = equipo_id → ese equipo no se presentó: pierde 1 a 0. Sus goles cargados no cuentan.
//   partido.sin_jugadores = equipo_id → ese equipo se quedó con menos de 5: pierde 1 a 0, o por el resultado
//     del momento si el rival ganaba por 2 o más. Los goles que se hicieron cuentan para goleadores.
// El marcador oficial lo guarda la base (sql/009, torneo_marcador_oficial); acá está la misma regla.

/** Equipo con menos de 5 jugadores: ¿cómo queda el marcador? lado = 'local' | 'visitante' (el que se quedó sin jugadores). */
export function resultadoSinJugadores(gl, gv, lado) {
  const suyos = lado === 'local' ? gl : gv;
  const delRival = lado === 'local' ? gv : gl;
  if (delRival - suyos >= 2) return { gl, gv }; // el rival ganaba por más que 1 a 0: queda el resultado del momento
  return lado === 'local' ? { gl: 0, gv: 1 } : { gl: 1, gv: 0 };
}

/** Marcador oficial de un partido a partir de sus goles y de las marcas no_presentado / sin_jugadores. */
export function marcadorOficial(p, goles) {
  const cuenta = (eq) => (goles || []).filter((g) => g.partido_id === p.id && g.equipo_id === eq).length;
  const gl = cuenta(p.local_id);
  const gv = cuenta(p.visitante_id);
  if (p.no_presentado && p.no_presentado === p.local_id) return { gl: 0, gv: 1 };
  if (p.no_presentado && p.no_presentado === p.visitante_id) return { gl: 1, gv: 0 };
  if (p.sin_jugadores && p.sin_jugadores === p.local_id) return resultadoSinJugadores(gl, gv, 'local');
  if (p.sin_jugadores && p.sin_jugadores === p.visitante_id) return resultadoSinJugadores(gl, gv, 'visitante');
  return { gl, gv };
}

/** Cuántas veces no se presentó cada equipo (partidos terminados). Map equipo_id → n */
export function noPresentaciones(D) {
  const n = new Map();
  for (const p of D.partidos || []) {
    if (p.estado === 'finalizado' && p.no_presentado) n.set(p.no_presentado, (n.get(p.no_presentado) || 0) + 1);
  }
  return n;
}

/**
 * Descalificar: los partidos que le faltaban jugar se dan 1-0 a sus rivales (con la marca de no presentado).
 * Los ya terminados quedan como están. Devuelve [{ id, cambios }] (lo mismo que hace sql/009 torneo_descalificar).
 */
export function cambiosPorDescalificacion(D, equipoId) {
  return (D.partidos || [])
    .filter((p) => p.estado !== 'finalizado' && p.local_id && p.visitante_id && (p.local_id === equipoId || p.visitante_id === equipoId))
    .map((p) => ({
      id: p.id,
      cambios: {
        estado: 'finalizado', no_presentado: equipoId, sin_jugadores: null,
        goles_local: p.local_id === equipoId ? 0 : 1, goles_visitante: p.local_id === equipoId ? 1 : 0,
        penales_local: null, penales_visitante: null,
      },
    }));
}

/** Equipos que no se presentaron 2 veces o más y todavía no están descalificados (aviso del panel). */
export function equiposParaDescalificar(D) {
  const n = noPresentaciones(D);
  return (D.equipos || []).filter((e) => !e.descalificado && (n.get(e.id) || 0) >= 2).map((e) => ({ ...e, veces: n.get(e.id) }));
}

// ─────────────────────────────────────────────────────────────
// Tarjetas: doble amarilla, fair play
// ─────────────────────────────────────────────────────────────

const normNombre = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

/** Identifica al jugador de un gol o tarjeta: por jugador_id, o por el nombre dentro de su equipo. */
export function claveJugadorDe(jugadores) {
  const porNombre = new Map((jugadores || []).map((j) => [`${j.equipo_id}|${normNombre(j.nombre)}`, j.id]));
  return (x) => {
    const id = x.jugador_id || porNombre.get(`${x.equipo_id}|${normNombre(x.jugador_nombre)}`);
    return id ? `id:${id}` : `n:${x.equipo_id}|${normNombre(x.jugador_nombre)}`;
  };
}

/**
 * Lo que vale lo que le sacaron a un jugador en un partido. am / da / ro = cantidad de filas
 * 'amarilla' / 'doble_amarilla' / 'roja'. Dos 'amarilla' en el mismo partido (carga vieja) también es doble amarilla.
 */
export function evaluarTarjetas({ am = 0, da = 0, ro = 0 }) {
  const doble = da > 0 || am >= 2;
  // Carga vieja "dos amarillas + roja": la roja es la de la doble amarilla, no una roja directa aparte.
  const rojaDirecta = ro > 0 && !(da === 0 && am >= 2);
  const amarillas = doble ? Math.max(0, am - (da > 0 ? 1 : 2)) : am; // las de la doble amarilla no suman
  const puntos = amarillas * PUNTOS_FAIR_PLAY.amarilla + (doble ? PUNTOS_FAIR_PLAY.roja : 0) + (rojaDirecta ? PUNTOS_FAIR_PLAY.roja : 0);
  return { amarillas, doble, rojaDirecta, expulsado: doble || rojaDirecta, puntos };
}

/** Tarjetas agrupadas por partido y jugador: [{ partido_id, equipo_id, clave, jugador_id, nombre, am, da, ro, ...evaluarTarjetas }] */
export function tarjetasPorJugadorYPartido(D, partidosIds) {
  const clave = claveJugadorDe(D.jugadores);
  const jugadores = new Map((D.jugadores || []).map((j) => [j.id, j]));
  const grupos = new Map();
  for (const t of D.tarjetas || []) {
    if (partidosIds && !partidosIds.has(t.partido_id)) continue;
    const k = clave(t);
    const gk = `${t.partido_id}|${k}`;
    let x = grupos.get(gk);
    if (!x) {
      const id = k.startsWith('id:') ? k.slice(3) : null;
      const j = id ? jugadores.get(id) : null;
      x = { partido_id: t.partido_id, equipo_id: t.equipo_id, clave: k, jugador_id: id, nombre: (j && j.nombre) || String(t.jugador_nombre || '').trim(), am: 0, da: 0, ro: 0 };
      grupos.set(gk, x);
    }
    if (t.tipo === 'amarilla') x.am++;
    else if (t.tipo === 'doble_amarilla') x.da++;
    else if (t.tipo === 'roja') x.ro++;
  }
  return [...grupos.values()].map((x) => ({ ...x, ...evaluarTarjetas(x) }));
}

/**
 * Conteo de tarjetas PARA MOSTRAR (ficha del jugador, detalle del partido, placas, panel): la doble amarilla
 * es 1 roja y las amarillas que la causaron no se cuentan. Recibe un grupo de tarjetasPorJugadorYPartido.
 * No se usa para las sanciones: esas siguen con evaluarTarjetas (amarillas acumuladas y tipo de roja).
 */
export function conteoTarjetas(x) {
  return { amarillas: x.amarillas, rojas: (x.doble ? 1 : 0) + (x.rojaDirecta ? 1 : 0) };
}

/** Tarjetas para mostrar por jugador, sumando los partidos pedidos: [{ clave, jugador_id, nombre, equipo_id, amarillas, rojas }] */
export function tarjetasParaMostrar(D, partidosIds) {
  const res = new Map();
  for (const x of tarjetasPorJugadorYPartido(D, partidosIds)) {
    const k = `${x.equipo_id}|${x.clave}`;
    const j = res.get(k) || { clave: x.clave, jugador_id: x.jugador_id, nombre: x.nombre, equipo_id: x.equipo_id, amarillas: 0, rojas: 0 };
    const n = conteoTarjetas(x);
    j.amarillas += n.amarillas;
    j.rojas += n.rojas;
    res.set(k, j);
  }
  return [...res.values()];
}

/**
 * Fair play de la 1ª fase por equipo (partidos terminados): amarilla 1, roja 3; la doble amarilla cuenta
 * solo como roja (3). Menos es mejor. Map equipo_id → puntos
 */
export function fairPlayPorEquipo(D, partidos = (D.partidos || []).filter(cuentaParaTabla)) {
  const res = new Map();
  for (const x of tarjetasPorJugadorYPartido(D, new Set(partidos.map((p) => p.id)))) {
    res.set(x.equipo_id, (res.get(x.equipo_id) || 0) + x.puntos);
  }
  return res;
}

const porNombre = (a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es', { sensitivity: 'base' });

function filaVacia(eq) {
  return {
    equipo_id: eq.id,
    nombre: eq.nombre,
    color: eq.color,
    escudo_url: eq.escudo_url || null,
    descalificado: !!eq.descalificado,
    orden_desempate: eq.orden_desempate ?? null,
    pj: 0, g: 0, e: 0, p: 0, gf: 0, gc: 0, dg: 0, pts: 0, fair_play: 0,
  };
}

function acumular(filas, partidos, c) {
  for (const p of partidos) {
    const L = filas.get(p.local_id);
    const V = filas.get(p.visitante_id);
    if (!L || !V) continue;
    const gl = num(p.goles_local);
    const gv = num(p.goles_visitante);
    L.pj++; V.pj++;
    L.gf += gl; L.gc += gv;
    V.gf += gv; V.gc += gl;
    if (gl > gv) { L.g++; V.p++; L.pts += c.puntos_ganado; V.pts += c.puntos_perdido; }
    else if (gl < gv) { V.g++; L.p++; V.pts += c.puntos_ganado; L.pts += c.puntos_perdido; }
    else { L.e++; V.e++; L.pts += c.puntos_empate; V.pts += c.puntos_empate; }
  }
  for (const f of filas.values()) f.dg = f.gf - f.gc;
}

function compararClaves(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return b[i] - a[i]; // mayor primero
  }
  return 0;
}

/** ¿El sorteo cargado alcanza para ordenar este grupo? (todos con número y sin repetir) */
function sorteoCompleto(grupo) {
  const nums = grupo.map((f) => f.orden_desempate);
  return nums.every((n) => Number.isInteger(Number(n)) && n !== null && n !== '') && new Set(nums.map(Number)).size === nums.length;
}

/**
 * Ordena con los criterios de la config y, si sigue el empate, con el sorteo.
 * Devuelve bloques: [[fila], [fila, fila] (empatados en todo y sin sorteo cargado), …]
 */
function ordenarConDesempate(filas, partidosTabla, c) {
  const criterios = (c.desempate && c.desempate.length ? c.desempate : CONFIG_DEFECTO.desempate)
    .filter((k) => k in NOMBRE_DESEMPATE);

  const clave = (crit, grupo) => {
    if (crit === 'puntos') return (f) => [f.pts];
    if (crit === 'diferencia') return (f) => [f.dg];
    if (crit === 'goles_favor') return (f) => [f.gf];
    if (crit === 'fair_play') return (f) => [-f.fair_play]; // menos puntos de fair play, mejor
    if (crit === 'entre_ellos') {
      const ids = new Set(grupo.map((f) => f.equipo_id));
      const mini = new Map(grupo.map((f) => [f.equipo_id, { ...filaVacia({ id: f.equipo_id, nombre: f.nombre }) }]));
      acumular(mini, partidosTabla.filter((p) => ids.has(p.local_id) && ids.has(p.visitante_id)), c);
      return (f) => [mini.get(f.equipo_id).pts, mini.get(f.equipo_id).dg];
    }
    return () => [0];
  };

  const rec = (grupo, i) => {
    if (grupo.length <= 1) return [grupo];
    if (i >= criterios.length) {
      // Último criterio: el sorteo. Si no está cargado, quedan en la misma posición (en pantalla, por nombre).
      if (sorteoCompleto(grupo)) return grupo.slice().sort((a, b) => Number(a.orden_desempate) - Number(b.orden_desempate)).map((f) => [f]);
      return [grupo.slice().sort(porNombre)];
    }
    const k = clave(criterios[i], grupo);
    const conClave = grupo.map((f) => ({ f, k: k(f) }));
    conClave.sort((a, b) => compararClaves(a.k, b.k));
    const salida = [];
    let actual = [conClave[0]];
    for (let j = 1; j < conClave.length; j++) {
      if (compararClaves(conClave[j].k, actual[0].k) === 0) actual.push(conClave[j]);
      else { salida.push(actual); actual = [conClave[j]]; }
    }
    salida.push(actual);
    return salida.flatMap((g) => rec(g.map((x) => x.f), i + 1));
  };

  return filas.length ? rec(filas, 0) : [];
}

/**
 * Tabla de posiciones de la 1ª fase.
 * Incluye a los equipos activos y a los inactivos que ya jugaron.
 * Cada fila: { …, pos, zona, empatado, aDefinirPorSorteo, descalificado, fair_play }
 *   empatado: sigue igualado en todo con otro (comparten la posición).
 *   aDefinirPorSorteo: empatado y ya terminó la 1ª fase → hace falta el sorteo.
 *   Los descalificados van al final, sin zona: no entran al playoff.
 */
export function calcularTabla(D) {
  const c = cfg(D);
  const partidosTabla = (D.partidos || []).filter(cuentaParaTabla);
  const jugaron = new Set(partidosTabla.flatMap((p) => [p.local_id, p.visitante_id]));
  const equipos = (D.equipos || []).filter((e) => e.activo !== false || jugaron.has(e.id));
  const filas = new Map(equipos.map((e) => [e.id, filaVacia(e)]));
  acumular(filas, partidosTabla, c);
  const fp = fairPlayPorEquipo(D, partidosTabla);
  for (const f of filas.values()) f.fair_play = fp.get(f.equipo_id) || 0;
  const todas = [...filas.values()];
  const bloques = [
    ...ordenarConDesempate(todas.filter((f) => !f.descalificado), partidosTabla, c),
    ...ordenarConDesempate(todas.filter((f) => f.descalificado), partidosTabla, c),
  ];
  const terminada = primeraFaseTerminada(D);
  const res = [];
  let i = 0;
  for (const b of bloques) {
    const pos = i + 1;
    // Si los empatados quedan entre dos zonas (ej. 5º y 6º), ninguno lleva color hasta que se defina.
    const zonas = b.map((_, k) => zonaDe(pos + k, c));
    const zona = zonas.every((z) => z === zonas[0]) ? zonas[0] : null;
    for (const f of b) {
      res.push({
        ...f, pos, zona: f.descalificado ? null : zona,
        empatado: b.length > 1, aDefinirPorSorteo: b.length > 1 && terminada && !f.descalificado,
      });
    }
    i += b.length;
  }
  return res;
}

/** Grupos de equipos empatados en todo al terminar la 1ª fase (hace falta el sorteo). [[fila, fila], …] */
export function gruposParaSorteo(tabla) {
  const grupos = new Map();
  for (const f of tabla || []) {
    if (!f.aDefinirPorSorteo) continue;
    if (!grupos.has(f.pos)) grupos.set(f.pos, []);
    grupos.get(f.pos).push(f);
  }
  return [...grupos.values()];
}

/** 'final' | 'playoff' | 'campeon' | null */
export function zonaDe(pos, c) {
  const n = Number(c.playoff_cantidad) || 4;
  if (c.primero_modo === 'final') {
    if (pos === 1) return 'final';
    if (pos >= 2 && pos <= 1 + n) return 'playoff';
    return null;
  }
  if (c.primero_modo === 'playoff') return pos <= n ? 'playoff' : null;
  if (c.primero_modo === 'campeon') return pos === 1 ? 'campeon' : null;
  return null;
}

export function leyendaZonas(c) {
  const n = Number(c.playoff_cantidad) || 4;
  if (c.primero_modo === 'final') {
    return [
      { zona: 'final', texto: 'Pasa directo a la final' },
      { zona: 'playoff', texto: `Juega el playoff (del 2º al ${1 + n}º)` },
    ];
  }
  if (c.primero_modo === 'playoff') return [{ zona: 'playoff', texto: `Juega el playoff (del 1º al ${n}º)` }];
  return [{ zona: 'campeon', texto: 'Campeón' }];
}

/** Leyenda de desempate de la tabla (web pública y Formato). */
export function textoDesempate(c) {
  let lista = (c.desempate && c.desempate.length ? c.desempate : CONFIG_DEFECTO.desempate).filter((k) => k in NOMBRE_DESEMPATE);
  const arrancaPorPuntos = lista[0] === 'puntos';
  if (arrancaPorPuntos) lista = lista.slice(1);
  const nombres = [...lista.map((k) => NOMBRE_DESEMPATE[k].toLowerCase()), 'sorteo'];
  const t = nombres.length > 1 ? `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}` : nombres[0];
  const fp = lista.includes('fair_play') ? ' Fair play: cada amarilla suma 1 y cada roja 3 (la doble amarilla cuenta como una roja); queda mejor el que suma menos.' : '';
  return `${arrancaPorPuntos ? 'Si empatan en puntos' : 'Orden'}: ${t}.${fp}`;
}

/** Goleadores: goles a favor (no en contra) de partidos finalizados o en juego. No cuentan los partidos de un equipo que no se presentó. */
export function calcularGoleadores(D) {
  const estados = new Set(['finalizado', 'en_juego']);
  const partidos = new Map((D.partidos || []).map((p) => [p.id, p]));
  const jugadores = new Map((D.jugadores || []).map((j) => [j.id, j]));
  const grupos = new Map();
  for (const g of D.goles || []) {
    if (g.en_contra || esSinIdentificar(g)) continue;
    const p = partidos.get(g.partido_id);
    if (!p || !estados.has(p.estado) || p.no_presentado) continue;
    const key = g.jugador_id ? `id:${g.jugador_id}` : `n:${String(g.jugador_nombre || '').trim().toLowerCase()}|${g.equipo_id}`;
    let x = grupos.get(key);
    if (!x) {
      const j = g.jugador_id ? jugadores.get(g.jugador_id) : null;
      x = {
        key,
        jugador_id: g.jugador_id || null,
        nombre: (j && j.nombre) || String(g.jugador_nombre || '').trim(),
        equipo_id: (j && j.equipo_id) || g.equipo_id,
        goles: 0,
      };
      grupos.set(key, x);
    }
    x.goles++;
  }
  const lista = [...grupos.values()].sort((a, b) => b.goles - a.goles || porNombre(a, b));
  return conPosicionCompartida(lista, (a, b) => a.goles === b.goles);
}

/** Valla menos vencida, por equipo: menos goles en contra → más PJ → nombre. Solo equipos que jugaron. */
export function calcularValla(D, tabla = calcularTabla(D)) {
  const lista = tabla
    .filter((f) => f.pj > 0)
    .map((f) => ({ ...f }))
    .sort((a, b) => a.gc - b.gc || b.pj - a.pj || porNombre(a, b));
  return conPosicionCompartida(lista, (a, b) => a.gc === b.gc && a.pj === b.pj);
}

function conPosicionCompartida(lista, iguales) {
  let pos = 0;
  return lista.map((x, i) => {
    if (i === 0 || !iguales(lista[i - 1], x)) pos = i + 1;
    return { ...x, pos };
  });
}

// ─────────────────────────────────────────────────────────────
// Playoff
// ─────────────────────────────────────────────────────────────

const ETIQUETA_ORIGEN = { cuartos: 'cuartos', semi: 'semi' };

export function origenGanador(ronda, llave) {
  if (ronda === 'final_playoff') return 'Ganador del playoff';
  return `Ganador ${ETIQUETA_ORIGEN[ronda]} ${llave}`;
}
export function origenPerdedor(ronda, llave) {
  if (ronda === 'final_playoff') return 'Perdedor del playoff';
  return `Perdedor ${ETIQUETA_ORIGEN[ronda]} ${llave}`;
}

/** 'Ganador semi 1' → { tipo:'ganador', ronda:'semi', llave:1 } */
export function parsearOrigen(texto) {
  const t = String(texto || '').trim();
  let m = t.match(/^(Ganador|Perdedor) (cuartos|semi) (\d+)$/);
  if (m) return { tipo: m[1].toLowerCase(), ronda: m[2], llave: Number(m[3]) };
  m = t.match(/^(Ganador|Perdedor) del playoff$/);
  if (m) return { tipo: m[1].toLowerCase(), ronda: 'final_playoff', llave: 1 };
  m = t.match(/^(\d+)º$/);
  if (m) return { tipo: 'posicion', pos: Number(m[1]) };
  return null;
}

/** Ganador y perdedor de un partido finalizado (por goles, o por penales si empataron). */
export function ganadorPartido(p) {
  if (!p || p.estado !== 'finalizado' || !tieneResultado(p) || !p.local_id || !p.visitante_id) return null;
  const gl = num(p.goles_local);
  const gv = num(p.goles_visitante);
  let localGana;
  if (gl !== gv) localGana = gl > gv;
  else {
    const pl = num(p.penales_local);
    const pv = num(p.penales_visitante);
    if (pl === null || pv === null || pl === pv) return null;
    localGana = pl > pv;
  }
  return localGana
    ? { ganador: p.local_id, perdedor: p.visitante_id }
    : { ganador: p.visitante_id, perdedor: p.local_id };
}

/**
 * Cruces del playoff según la config y la tabla.
 * Devuelve [{ ronda, nombre, partidos:[{ ronda, llave, local:{equipo_id, origen}, visitante:{...} }] }]
 */
export function armarCruces(c, tabla) {
  c = { ...CONFIG_DEFECTO, ...c };
  if (c.primero_modo === 'campeon') return [];
  tabla = (tabla || []).filter((f) => !f.descalificado); // un descalificado no entra al playoff
  const n = Number(c.playoff_cantidad) || 4;
  const desde = c.primero_modo === 'final' ? 2 : 1;
  const porPos = (pos) => ({ equipo_id: (tabla && tabla[pos - 1] && tabla[pos - 1].equipo_id) || null, origen: `${pos}º` });
  const seed = (i) => porPos(desde + i - 1); // seed 1..n
  const rondas = [];
  const cruce = (ronda, llave, local, visitante) => ({ ronda, llave, local, visitante });
  const ganador = (ronda, llave) => ({ equipo_id: null, origen: origenGanador(ronda, llave) });
  const perdedor = (ronda, llave) => ({ equipo_id: null, origen: origenPerdedor(ronda, llave) });
  const ultima = c.primero_modo === 'final' ? 'final_playoff' : 'final';

  if (n === 8) {
    const q = [[1, 8], [4, 5], [2, 7], [3, 6]];
    rondas.push({ ronda: 'cuartos', partidos: q.map(([a, b], i) => cruce('cuartos', i + 1, seed(a), seed(b))) });
    rondas.push({
      ronda: 'semi',
      partidos: [
        cruce('semi', 1, ganador('cuartos', 1), ganador('cuartos', 2)),
        cruce('semi', 2, ganador('cuartos', 3), ganador('cuartos', 4)),
      ],
    });
  } else if (n === 4) {
    rondas.push({ ronda: 'semi', partidos: [cruce('semi', 1, seed(1), seed(4)), cruce('semi', 2, seed(2), seed(3))] });
  }

  const finalPartidos = [];
  if (n >= 4 && c.tercer_puesto) finalPartidos.push(cruce('tercer_puesto', 1, perdedor('semi', 1), perdedor('semi', 2)));
  finalPartidos.push(n === 2 ? cruce(ultima, 1, seed(1), seed(2)) : cruce(ultima, 1, ganador('semi', 1), ganador('semi', 2)));
  rondas.push({ ronda: ultima, partidos: finalPartidos });

  if (c.primero_modo === 'final') {
    rondas.push({ ronda: 'gran_final', partidos: [cruce('gran_final', 1, porPos(1), ganador('final_playoff', 1))] });
  }
  return rondas.map((r) => ({ ...r, nombre: NOMBRE_RONDA[r.ronda] }));
}

/**
 * Cambios a aplicar en los partidos del playoff cuyo equipo sale de un cruce anterior.
 * Devuelve [{ id, local_id?, visitante_id? }] solo para lo que cambia.
 */
export function resolverCruces(partidos) {
  const playoff = (partidos || []).filter((p) => p.ronda !== 'todos');
  const buscar = (ronda, llave) => playoff.find((p) => p.ronda === ronda && Number(p.llave) === Number(llave));
  const resolver = (origen) => {
    const o = parsearOrigen(origen);
    if (!o || o.tipo === 'posicion') return undefined;
    const r = ganadorPartido(buscar(o.ronda, o.llave));
    if (!r) return null;
    return o.tipo === 'ganador' ? r.ganador : r.perdedor;
  };
  const cambios = [];
  for (const p of playoff) {
    const cambio = { id: p.id };
    for (const lado of ['local', 'visitante']) {
      const v = resolver(p[`${lado}_origen`]);
      if (v === undefined) continue;
      if ((p[`${lado}_id`] || null) !== v) cambio[`${lado}_id`] = v;
    }
    if (Object.keys(cambio).length > 1) cambios.push(cambio);
  }
  return cambios;
}

/** ¿Ya existe el playoff en la base? */
export function hayPlayoff(D) {
  return (D.fechas || []).some((f) => f.fase === 'playoff');
}

/** ¿Están finalizados todos los partidos de la 1ª fase? */
export function primeraFaseTerminada(D) {
  const todos = (D.partidos || []).filter((p) => p.ronda === 'todos');
  return todos.length > 0 && todos.every((p) => p.estado === 'finalizado');
}

/** Podio final (si ya se sabe). { campeon, segundo, tercero } con ids o null. */
export function podio(D) {
  const c = cfg(D);
  const P = D.partidos || [];
  const de = (ronda) => ganadorPartido(P.find((p) => p.ronda === ronda));
  if (c.primero_modo === 'campeon') {
    if (!primeraFaseTerminada(D)) return null;
    const t = calcularTabla(D);
    return { campeon: t[0]?.equipo_id || null, segundo: t[1]?.equipo_id || null, tercero: t[2]?.equipo_id || null };
  }
  const finalRonda = c.primero_modo === 'final' ? 'gran_final' : 'final';
  const f = de(finalRonda);
  if (!f) return null;
  let tercero = null;
  const tp = de('tercer_puesto');
  if (tp) tercero = tp.ganador;
  else if (c.primero_modo === 'final') tercero = de('final_playoff')?.perdedor || null;
  return { campeon: f.ganador, segundo: f.perdedor, tercero };
}

// ─────────────────────────────────────────────────────────────
// Fechas y partidos
// ─────────────────────────────────────────────────────────────

export function fechasOrdenadas(D) {
  return (D.fechas || []).slice().sort((a, b) => a.numero - b.numero);
}

/** La primera fecha con partidos sin terminar; si no queda ninguna, la última jugada. */
export function fechaEnCurso(D) {
  const fechas = fechasOrdenadas(D);
  if (!fechas.length) return null;
  const pend = new Set(['programado', 'en_juego']);
  const deFecha = (f) => (D.partidos || []).filter((p) => p.fecha_id === f.id);
  const abierta = fechas.find((f) => deFecha(f).some((p) => pend.has(p.estado)));
  if (abierta) return abierta;
  const jugadas = fechas.filter((f) => deFecha(f).some((p) => p.estado === 'finalizado'));
  return jugadas.length ? jugadas[jugadas.length - 1] : fechas[0];
}

/** ¿El partido se juega en otro día que el previsto para su fecha? */
export function esReprogramado(p, fecha) {
  return !!(fecha && p.dia && String(p.dia).slice(0, 10) !== String(fecha.dia_previsto).slice(0, 10));
}

/** Goles cargados que faltan (o sobran) respecto del marcador. [{ equipo_id, faltan }] (faltan<0 = sobran) */
export function diferenciaGoles(p, goles) {
  const res = [];
  for (const lado of ['local', 'visitante']) {
    const eq = p[`${lado}_id`];
    if (!eq) continue;
    const marcador = num(p[`goles_${lado}`]) || 0;
    const cargados = (goles || []).filter((g) => g.partido_id === p.id && g.equipo_id === eq).length;
    if (marcador !== cargados) res.push({ equipo_id: eq, faltan: marcador - cargados });
  }
  return res;
}

/** Equipos que tienen fecha libre en una fecha de 1ª fase (cuando la cantidad es impar). */
export function libresDeFecha(D, fecha) {
  if (!fecha || fecha.fase !== 'todos') return [];
  const ps = (D.partidos || []).filter((p) => p.fecha_id === fecha.id);
  if (!ps.length) return [];
  const juegan = new Set(ps.flatMap((p) => [p.local_id, p.visitante_id]));
  const enFixture = new Set((D.partidos || []).filter((p) => p.ronda === 'todos').flatMap((p) => [p.local_id, p.visitante_id]));
  return (D.equipos || []).filter((e) => enFixture.has(e.id) && !juegan.has(e.id));
}

// ─────────────────────────────────────────────────────────────
// Amarillas y suspensiones
// ─────────────────────────────────────────────────────────────
//
// Todo se calcula con las tarjetas de los partidos terminados (1ª fase y playoff: las amarillas no se borran).
// En la base (torneo_sanciones) solo se guarda lo que no se puede calcular, por "clave" de la sanción:
//   fechas (las de una roja, que decide el árbitro, o un ajuste a mano) y multa_pagada (solo amarillas).
// Claves: 'amarillas:<jugador>:<umbral>' y 'roja:<partido_id>:<jugador>'.
// Las fechas se cumplen solo en partidos que el equipo juega (terminados): la fecha libre no cuenta, y un
// partido que se dio por no presentado tampoco.

const claveOrden = (D) => {
  const fechas = new Map((D.fechas || []).map((f) => [f.id, f]));
  return (p) => `${String(p.dia || '').slice(0, 10)} ${String(p.hora || '').slice(0, 5)} ${String(fechas.get(p.fecha_id)?.numero ?? 0).padStart(3, '0')}`;
};

/** Ordena partidos por cuándo se juegan (día y hora; un reprogramado va donde se jugó). */
const enOrdenDeJuego = (partidos, k) => [...partidos].sort((a, b) => k(a).localeCompare(k(b)) || String(a.id).localeCompare(String(b.id)));

const estaTerminado = (p) => p.estado === 'finalizado' && !!p.local_id && !!p.visitante_id;

/** Texto de un monto: 15000 → "$15.000" */
export function pesos(n) {
  const s = String(Math.round(Number(n) || 0));
  return `$${s.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

/**
 * Sanciones de cada jugador.
 *   antesDe: partido → cómo estaban las cosas antes de ese partido (¿estaba suspendido para jugarlo?). Sin antesDe: hoy.
 * Devuelve [{ clave, jugador_id, nombre, equipo_id, amarillas, sanciones, pendientes, aDefinir, suspendido, vigente }]
 *   pendientes: fechas que le faltan cumplir (sin contar una roja "a definir").
 *   aDefinir: tiene una roja sin fechas cargadas: queda suspendido hasta que se carguen.
 *   sanciones: [{ clave, tipo:'amarillas'|'roja'|'doble_amarilla', umbral, partido_id, fechas, multa, multa_pagada, cumplidas, restan, guardada }]
 */
export function calcularSanciones(D, { antesDe = null } = {}) {
  const c = cfg(D);
  const k = claveOrden(D);
  let partidos = (D.partidos || []).filter(estaTerminado);
  if (antesDe) {
    const lim = k(antesDe);
    partidos = partidos.filter((p) => p.id !== antesDe.id && k(p) < lim);
  }
  partidos = enOrdenDeJuego(partidos, k);
  const orden = new Map(partidos.map((p, i) => [p.id, i]));
  const guardadas = new Map((D.sanciones || []).map((s) => [s.clave, s]));
  const umbrales = (c.amarillas_umbrales || []).map(Number);
  const fechasDe = (g, defecto) => (g && g.fechas !== null && g.fechas !== undefined ? Number(g.fechas) : defecto);

  const jugadores = new Map();
  const tarjetas = tarjetasPorJugadorYPartido(D, new Set(orden.keys()))
    .sort((a, b) => orden.get(a.partido_id) - orden.get(b.partido_id));
  for (const x of tarjetas) {
    let j = jugadores.get(x.clave);
    if (!j) {
      j = { clave: x.clave, jugador_id: x.jugador_id, nombre: x.nombre, equipo_id: x.equipo_id, amarillas: 0, sanciones: [] };
      jugadores.set(x.clave, j);
    }
    const i = orden.get(x.partido_id);
    const antes = j.amarillas;
    j.amarillas += x.amarillas;
    umbrales.forEach((u, idx) => {
      if (antes < u && j.amarillas >= u) {
        const clave = `amarillas:${x.clave}:${u}`;
        const g = guardadas.get(clave);
        const defecto = Number((c.amarillas_fechas || [])[idx] ?? 1);
        j.sanciones.push({
          clave, tipo: 'amarillas', umbral: u, partido_id: x.partido_id, orden: i,
          fechas: fechasDe(g, defecto), fechasDefecto: defecto,
          multa: Number((c.amarillas_multas || [])[idx] ?? 0), multa_pagada: !!(g && g.multa_pagada), guardada: g || null,
        });
      }
    });
    if (x.expulsado) {
      const clave = `roja:${x.partido_id}:${x.clave}`;
      const g = guardadas.get(clave);
      j.sanciones.push({
        clave, tipo: x.rojaDirecta ? 'roja' : 'doble_amarilla', umbral: null, partido_id: x.partido_id, orden: i,
        fechas: fechasDe(g, null), fechasDefecto: null, // las decide el árbitro
        multa: null, multa_pagada: false, guardada: g || null, // con roja no se puede pagar multa
      });
    }
  }

  // Cumplir: una fecha por partido que el equipo juega después de la sanción, de a una sanción por vez.
  const deEquipo = new Map();
  for (const p of partidos) {
    if (p.no_presentado) continue;
    for (const eq of [p.local_id, p.visitante_id]) {
      if (!deEquipo.has(eq)) deEquipo.set(eq, []);
      deEquipo.get(eq).push(orden.get(p.id));
    }
  }
  for (const j of jugadores.values()) {
    for (const s of j.sanciones) {
      s.cumplidas = 0;
      s.restan = s.multa_pagada ? 0 : s.fechas === null ? Infinity : Math.max(0, s.fechas);
    }
    for (const i of deEquipo.get(j.equipo_id) || []) {
      const activa = j.sanciones.find((s) => s.orden < i && s.restan > 0);
      if (activa) { activa.restan--; activa.cumplidas++; }
    }
    const abiertas = j.sanciones.filter((s) => s.restan > 0);
    j.aDefinir = abiertas.some((s) => s.restan === Infinity);
    j.pendientes = abiertas.filter((s) => s.restan !== Infinity).reduce((n, s) => n + s.restan, 0);
    j.suspendido = abiertas.length > 0;
    j.vigente = abiertas[0] || null;
  }
  return [...jugadores.values()].sort((a, b) => (b.suspendido - a.suspendido) || b.amarillas - a.amarillas || porNombre(a, b));
}

/** ¿Este jugador (fila de gol o tarjeta) estaba suspendido para jugar este partido? Devuelve su sanción o null. */
export function suspendidoPara(D, partido, fila) {
  if (!partido || !fila) return null;
  const clave = claveJugadorDe(D.jugadores)(fila);
  const j = calcularSanciones(D, { antesDe: partido }).find((x) => x.clave === clave);
  return j && j.suspendido ? j : null;
}

/** Suspendidos hoy, con el próximo partido de su equipo. [{ …jugador, proximo: partido | null }] */
export function suspendidosProximaFecha(D, sanciones = calcularSanciones(D)) {
  const k = claveOrden(D);
  const pendientes = (D.partidos || []).filter((p) => p.estado !== 'finalizado' && p.local_id && p.visitante_id)
    .sort((a, b) => k(a).localeCompare(k(b)));
  return sanciones.filter((j) => j.suspendido).map((j) => ({
    ...j, proximo: pendientes.find((p) => p.local_id === j.equipo_id || p.visitante_id === j.equipo_id) || null,
  }));
}

/**
 * Tarjetas de una fecha (solo partidos terminados), por equipo, con la suspensión que le tocó a cada jugador.
 * [{ equipo_id, jugadores: [{ clave, jugador_id, nombre, amarillas, rojas, acumuladas, suspension }] }]
 *   amarillas / rojas: las de esa fecha (la doble amarilla es 1 roja).
 *   acumuladas: amarillas en el torneo hasta ese partido inclusive (no cambia cuando se juegan las fechas siguientes).
 *   suspension: null | { fechas: n } (las que le dieron, no las que le restan) | { aDefinir: true }
 */
export function tarjetasDeFecha(D, fechaId) {
  const orden = new Map(enOrdenDeJuego((D.partidos || []).filter(estaTerminado), claveOrden(D)).map((p, i) => [p.id, i]));
  const deLaFecha = new Set((D.partidos || []).filter((p) => p.fecha_id === fechaId && orden.has(p.id)).map((p) => p.id));
  const sanciones = new Map(calcularSanciones(D).map((j) => [j.clave, j.sanciones]));
  const todas = tarjetasPorJugadorYPartido(D, new Set(orden.keys()));

  const equipos = new Map();
  for (const x of todas) {
    if (!deLaFecha.has(x.partido_id)) continue;
    const n = conteoTarjetas(x);
    if (!n.amarillas && !n.rojas) continue;
    if (!equipos.has(x.equipo_id)) equipos.set(x.equipo_id, new Map());
    const js = equipos.get(x.equipo_id);
    const j = js.get(x.clave) || { clave: x.clave, jugador_id: x.jugador_id, nombre: x.nombre, amarillas: 0, rojas: 0, hasta: -1 };
    j.amarillas += n.amarillas;
    j.rojas += n.rojas;
    j.hasta = Math.max(j.hasta, orden.get(x.partido_id));
    js.set(x.clave, j);
  }

  const suspensionDe = (clave) => {
    const ss = (sanciones.get(clave) || []).filter((s) => deLaFecha.has(s.partido_id) && !s.multa_pagada);
    if (ss.some((s) => s.fechas === null)) return { aDefinir: true };
    const fechas = ss.reduce((t, s) => t + s.fechas, 0);
    return fechas > 0 ? { fechas } : null;
  };
  const nombres = new Map((D.equipos || []).map((e) => [e.id, e.nombre]));
  return [...equipos].map(([equipo_id, js]) => ({
    equipo_id,
    jugadores: [...js.values()].map(({ hasta, ...j }) => ({
      ...j,
      acumuladas: todas.filter((x) => x.clave === j.clave && orden.get(x.partido_id) <= hasta).reduce((t, x) => t + x.amarillas, 0),
      suspension: suspensionDe(j.clave),
    })).sort((a, b) => (b.rojas > 0) - (a.rojas > 0) || porNombre(a, b)),
  })).sort((a, b) => porNombre({ nombre: nombres.get(a.equipo_id) || '' }, { nombre: nombres.get(b.equipo_id) || '' }));
}

/** Expulsados de una fecha (partidos terminados), por equipo y nombre: [{ clave, nombre, equipo_id, tipo, fechas }]. clave: la de la sanción. */
export function rojasDeFecha(D, fechaId) {
  const deLaFecha = new Set((D.partidos || []).filter((p) => p.fecha_id === fechaId).map((p) => p.id));
  const nombres = new Map((D.equipos || []).map((e) => [e.id, e.nombre]));
  return calcularSanciones(D)
    .flatMap((j) => j.sanciones.filter((s) => s.tipo !== 'amarillas' && deLaFecha.has(s.partido_id))
      .map((s) => ({ clave: s.clave, nombre: j.nombre, equipo_id: j.equipo_id, tipo: s.tipo, fechas: s.fechas })))
    .sort((a, b) => porNombre({ nombre: nombres.get(a.equipo_id) || '' }, { nombre: nombres.get(b.equipo_id) || '' }) || porNombre(a, b));
}

// ── Tabla: columnas (la misma fuente para la web pública y la placa) ──
/** Columnas numéricas de la tabla de posiciones, en orden. */
export const COLUMNAS_TABLA = [
  { k: 'pj', t: 'PJ', titulo: 'Partidos jugados' },
  { k: 'g', t: 'G', titulo: 'Ganados' },
  { k: 'e', t: 'E', titulo: 'Empatados' },
  { k: 'p', t: 'P', titulo: 'Perdidos' },
  { k: 'gf', t: 'GF', titulo: 'Goles a favor' },
  { k: 'gc', t: 'GC', titulo: 'Goles en contra' },
  { k: 'dg', t: 'DG', titulo: 'Diferencia de gol' },
  { k: 'pts', t: 'Pts', titulo: 'Puntos' },
];

/** Valor a mostrar de una columna (la diferencia de gol lleva "+"). */
export function valorColumna(fila, k) {
  const v = fila[k] ?? 0;
  return k === 'dg' && v > 0 ? `+${v}` : String(v);
}

// ── Lo que pasó en un partido (lista, detalle y placa) ──
/**
 * Goles y tarjetas de un partido por lado, con la regla del reglamento: la doble amarilla cuenta como roja
 * (y sus amarillas no se cuentan). Si el equipo no se presentó, no hay goles ni tarjetas.
 * { local: { goles:[{nombre, n, enContra}], sinIdentificar, amarillas:[{nombre, n}], dobles:[…], rojas:[…], expulsados:[…] },
 *   visitante: {…}, stats: { goles:[l, v], amarillas:[l, v], rojas:[l, v] } }
 */
export function incidenciasPartido(D, p) {
  const vacio = () => ({ goles: [], sinIdentificar: 0, amarillas: [], dobles: [], rojas: [], expulsados: [] });
  const res = { local: vacio(), visitante: vacio(), stats: { goles: [0, 0], amarillas: [0, 0], rojas: [0, 0] } };
  res.stats.goles = [num(p.goles_local) ?? 0, num(p.goles_visitante) ?? 0];
  if (p.no_presentado && p.estado === 'finalizado') return res;
  const ladoDe = (eqId) => (eqId === p.local_id ? 'local' : eqId === p.visitante_id ? 'visitante' : null);
  const goles = (D.goles || []).filter((g) => g.partido_id === p.id)
    .sort((a, b) => (a.minuto ?? 999) - (b.minuto ?? 999) || String(a.created_at).localeCompare(String(b.created_at)));
  const tarjetas = tarjetasPorJugadorYPartido(D, new Set([p.id]));

  for (const g of goles) {
    const l = ladoDe(g.equipo_id);
    if (!l) continue;
    if (esSinIdentificar(g)) { res[l].sinIdentificar++; continue; }
    const nombre = String(g.jugador_nombre || '').trim() || 'Sin nombre';
    let x = res[l].goles.find((y) => y.nombre.toLowerCase() === nombre.toLowerCase() && y.enContra === !!g.en_contra);
    if (!x) { x = { nombre, n: 0, enContra: !!g.en_contra }; res[l].goles.push(x); }
    x.n++;
  }
  for (const t of tarjetas) {
    const l = ladoDe(t.equipo_id);
    if (!l) continue;
    const base = { nombre: t.nombre };
    const i = l === 'local' ? 0 : 1;
    const n = conteoTarjetas(t);
    res.stats.amarillas[i] += n.amarillas;
    res.stats.rojas[i] += n.rojas;
    if (t.amarillas > 0) res[l].amarillas.push({ ...base, n: t.amarillas });
    if (t.doble) res[l].dobles.push({ ...base, n: 1 });
    if (t.rojaDirecta) res[l].rojas.push({ ...base, n: 1 });
    if (t.expulsado) res[l].expulsados.push({ ...base, doble: t.doble && !t.rojaDirecta });
  }
  return res;
}
