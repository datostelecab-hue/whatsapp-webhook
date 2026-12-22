// ============================================================
// COMPROBAR LAS SEDES — que un módulo «de las dos sedes» lo sea de verdad
// ============================================================
//   node scripts/comprobar-sedes.js
//
// Barcelona va recibiendo los módulos de Madrid (db/331, 16/12/2026): cada uno
// entra en `services/sedes.MODULOS` y, con eso, `/barcelona/<módulo>` lleva sus
// llaves. Este comprobador mira, para cada uno de esa lista, lo que se olvida:
//
//   1. Está MONTADO en Barcelona (modules/Barcelona/barcelona.controller.js).
//   2. Tiene su entrada en el MENÚ de Barcelona (views/layout-gestion.ejs).
//   3. Tiene su PRUEBA (test/barcelona-<nombre>.test.js).
//   4. Sus ficheros no leen A PELO lo que solo es de Madrid: el contrato
//      (`conductor_periodo_empleo`), las horas (`bolt_state_log`, `fv_tramo`),
//      los pedidos (`bolt_order`) o el filtro de la flota de Madrid
//      (`deLaFlotaVigilada`). Para las dos sedes están las vistas de db/331
//      (v_empleo, v_state_log, v_pedido, v_cuenta_persona) y
//      `services/sedes.cocheDeLaSede`. Una línea que de verdad tiene que leer
//      lo de Madrid lleva el comentario `sede-ok: <por qué>`.
//
// Sale con código 1 si algo falla.
'use strict';

const fs = require('fs');
const path = require('path');
const { MODULOS } = require('../services/sedes');

const RAIZ = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(RAIZ, f), 'utf8');

// Los ficheros de cada módulo de las dos sedes, y el nombre de su prueba.
const FICHEROS = {
  '/inspecciones': {
    prueba: 'inspecciones',
    ficheros: ['modules/Vehiculos/inspeccion.controller.js', 'modules/Vehiculos/inspeccion.service.js',
      'modules/Vehiculos/inspeccion.repo.js'],
  },
  // El Control de Barcelona (21/12/2026): sus tres ficheros. La pantalla y las
  // reglas son las de Madrid (modules/Control), que entra por su servicio.
  '/control': {
    prueba: 'control',
    ficheros: ['modules/Barcelona/control.controller.js', 'modules/Barcelona/control.service.js',
      'modules/Barcelona/barcelona.control.js'],
  },
  // El Call Center de Barcelona (21/12/2026): solo ver y analizar las llamadas
  // de su Control. La pantalla y la cuenta son las de Madrid.
  '/callcenter': {
    prueba: 'callcenter',
    ficheros: ['modules/Barcelona/callcenter.controller.js', 'modules/Control/callcenter.service.js'],
  },
};

const SOLO_DE_MADRID = [
  { re: /\bconductor_periodo_empleo\b/, que: 'el contrato de Madrid (usa v_empleo)' },
  { re: /(?<!sede_)\bbolt_state_log\b/, que: 'las horas de Madrid (usa v_state_log)' },
  { re: /\bfv_tramo\b/, que: 'los tramos de Flota viva, que solo son de Madrid' },
  { re: /(?<!sede_)\bbolt_order\b/, que: 'los pedidos de Madrid (usa v_pedido)' },
  { re: /\bdeLaFlotaVigilada\b/, que: 'el filtro de la flota de Madrid (usa sedes.cocheDeLaSede)' },
];

let fallos = 0;
const mal = msg => { fallos++; console.log(`  MAL  ${msg}`); };

const montaje = leer('modules/Barcelona/barcelona.controller.js');
const menu = leer('views/layout-gestion.ejs');

for (const ruta of MODULOS) {
  const cfg = FICHEROS[ruta];
  console.log(`· ${ruta}`);
  if (!cfg) { mal(`${ruta} está en services/sedes.MODULOS pero no en FICHEROS de este comprobador`); continue; }
  if (!montaje.includes(`router.use('${ruta}',`)) mal(`${ruta}: no está montado en modules/Barcelona/barcelona.controller.js`);
  if (!menu.includes(`href: '/barcelona${ruta}'`)) mal(`${ruta}: no tiene entrada en el menú de Barcelona (views/layout-gestion.ejs)`);
  const prueba = `test/barcelona-${cfg.prueba}.test.js`;
  if (!fs.existsSync(path.join(RAIZ, prueba))) mal(`${ruta}: falta su prueba, ${prueba}`);
  for (const f of cfg.ficheros) {
    if (!fs.existsSync(path.join(RAIZ, f))) { mal(`${ruta}: no existe ${f}`); continue; }
    leer(f).split('\n').forEach((linea, i) => {
      if (/sede-ok:/.test(linea) || /^\s*(\/\/|\*)/.test(linea)) return;
      for (const p of SOLO_DE_MADRID) {
        if (p.re.test(linea)) mal(`${f}:${i + 1} lee ${p.que}`);
      }
    });
  }
}

console.log(fallos ? `\n${fallos} problema(s)` : `\n${MODULOS.length} módulo(s) en las dos sedes, sin problemas`);
process.exit(fallos ? 1 : 0);
