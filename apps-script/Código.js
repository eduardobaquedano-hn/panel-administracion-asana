const PANEL = Object.freeze({
  workspace: panelSetting_('ASANA_WORKSPACE_ID'),
  target: panelSetting_('ASANA_TARGET_EMAIL').toLowerCase(),
  portfolio: panelSetting_('ASANA_PORTFOLIO_ID'),
  portfolioName: 'Control Demo',
  base: ['https:', '', ['app', 'asana', 'com'].join('.'), 'api', '1.0'].join('/'),
  sheets: { equipos: 'Panel_Equipos', proyectos: 'Panel_Proyectos',
    portafolios: 'Panel_Portafolios', usuarios: 'Panel_Usuarios' }
});


function panelSetting_(key) {
  const value = PropertiesService.getScriptProperties().getProperty(key);
  if (!value || !value.trim()) throw new Error('Configura la propiedad ' + key + ' en el proyecto.');
  return value.trim();
}

const COLUMNAS = ['ID', 'Nombre', 'Correo', 'Estado de origen', 'Huella de consulta',
  'Rol directo destinatario', 'Resultado', 'Detalle', 'Revisado', 'Administradores',
  'Correos administradores', 'Integrantes directos', 'Miembros', 'Correos miembros',
  'Roles miembros', 'Datos comparación'];

function instalarPanel() {
  const p = PropertiesService.getScriptProperties();
  const email = Session.getEffectiveUser().getEmail().toLowerCase();
  if (!email) throw new Error('Google no permitió identificar la cuenta instaladora.');
  if (p.getProperty('PANEL_OWNER_EMAIL') && p.getProperty('PANEL_OWNER_EMAIL') !== email) {
    throw new Error('El panel pertenece a otra cuenta.');
  }
  if (!p.getProperty('ASANA_PAT') || !p.getProperty('SHEET_ID')) {
    throw new Error('Agregá ASANA_PAT y SHEET_ID en Propiedades de script.');
  }
  const antiguo = p.getProperty('PANEL_V2_JOB');
  if (antiguo && JSON.parse(antiguo).status !== 'finalizado') {
    throw new Error('Completá el trabajo de la versión anterior antes de actualizar.');
  }
  const actor = api_('/users/me?opt_fields=gid,name').data;
  p.setProperty('PANEL_OWNER_EMAIL', email);
  // Ocultar las pestañas auxiliares y copias reconocibles de versiones anteriores.
  const legacy = /^(_Panel_|_Miembros_|_Cambios_|_Resumen_|Panel_(Equipos|Proyectos|Portafolios|Usuarios)_Miembros(?:_|$)|Panel_(Equipos|Proyectos|Portafolios|Usuarios|Pendientes|Cambios)_[a-f0-9]{8}$)/;
  const hojas = libro_().getSheets();
  for (const hoja of hojas) {
    if (legacy.test(hoja.getName()) && !hoja.isSheetHidden() &&
        hojas.filter(h => !h.isSheetHidden()).length > 1) hoja.hideSheet();
  }
  console.log('Instalación lista. Credencial Asana: ' + (actor.name || actor.gid));
}

function iniciarTrabajo(accion, opciones) {
  autorizar_();
  return exclusivo_(() => {
    const anterior = trabajo_();
    if (anterior && anterior.status !== 'finalizado') throw new Error('Continuá el trabajo pendiente.');
    if (accion === 'pendientes' || accion === 'cambios') {
      consultarResumen_(accion);
      return respuesta_();
    }
    opciones = opciones || {};
    if (accion === 'normalizarAdmins') {
      if (opciones.alcanceRoles === 'equipos') throw new Error('Los roles de equipo requieren gestión manual en Asana.');
      if (!['proyectos', 'portafolios'].includes(opciones.alcanceRoles)) throw new Error('Seleccioná proyectos o portafolios.');
    }
    const acciones = { equipos: ['equipos', false], proyectos: ['proyectos', false],
      portafolios: ['portafolios', false], usuarios: ['usuarios', false],
      adminProyectos: ['proyectos', true], adminPortafolios: ['portafolios', true],
      consolidarControl: ['proyectos', false],
      normalizarAdmins: [opciones.alcanceRoles, false] };
    if (!acciones[accion]) throw new Error('Acción desconocida.');
    const [tipo, asignar] = acciones[accion];
    const consolidar = accion === 'consolidarControl';
    const reducirAdmins = accion === 'normalizarAdmins';
    if (consolidar) validarDestinoCarga_();
    const filtro = consolidar ? 'todos' : tipo === 'proyectos' ? (opciones.proyectos || 'vigentes') :
      (tipo === 'usuarios' ? (opciones.usuarios || 'activos') : 'todos');
    const permitidos = tipo === 'proyectos' ? ['vigentes', 'archivados', 'todos'] :
      (tipo === 'usuarios' ? ['activos', 'inactivos', 'todos'] : ['todos']);
    if (!permitidos.includes(filtro)) throw new Error('Filtro inválido.');
    const usuario = usuarioDestino_();
    const previous = meta_(tipo);
    const hoja = hojaFija_(PANEL.sheets[tipo]);
    const j = { id: Utilities.getUuid(), accion, tipo, filtro, asignar, consolidar, reducirAdmins, changed: 0, usuario: usuario.gid,
      previous, staging: hoja.getSheetId(), phase: 'preparar', status: 'activo',
      offset: '', row: 3, total: 0, done: 0, ok: 0, pending: 0, errors: 0,
      started: new Date().toISOString(), message: 'Preparando ' + tipo, lastError: '', retryAt: 0 };
    guardar_(j);
    registrarHistorial_(j);
    return respuesta_();
  });
}

function continuarTrabajo(id) {
  autorizar_();
  return exclusivo_(() => {
    const j = trabajo_();
    if (!j || j.id !== id) throw new Error('El trabajo cambió. Recargá el panel.');
    if (j.status === 'finalizado' || Date.now() < j.retryAt) return respuesta_();
    j.status = 'activo';
    j.lastError = '';
    try {
      if (j.phase === 'preparar') preparar_(j);
      else if (j.phase === 'inventario') inventariar_(j);
      else if (j.phase === 'roles' && j.reducirAdmins) normalizarRecurso_(j);
      else if (j.phase === 'roles') revisarRecurso_(j);
      else if (j.phase === 'prepararCarga') prepararCarga_(j);
      else if (j.phase === 'cargar') cargarProyecto_(j);
      else if (j.phase === 'verificarCarga') verificarCarga_(j);
      else publicar_(j);
    } catch (e) {
      j.status = 'pausado';
      j.lastError = String(e.message);
      j.retryAt = e.retryAt || 0;
      j.message = 'Trabajo pausado. Revisá el error y continuá.';
      registrarHistorial_(j);
    }
    SpreadsheetApp.flush();
    guardar_(j);
    return respuesta_();
  });
}

function preparar_(j) {
  const hoja = libro_().getSheetById(j.staging);
  asegurarTamano_(hoja, 3, 32);
  // Las columnas Q:AF conservan una única referencia previa dentro de la misma hoja.
  const previas = j.previous ? tabla_(hoja) : [];
  reemplazarTabla_(hoja, previas, 17, 16);
  escribirRango_(hoja, 2, 1, [COLUMNAS]);
  hoja.setFrozenRows(2);
  hoja.getRange(2, 1, 1, 15).setFontWeight('bold').setBackground('#e8eefb');
  hoja.setColumnWidth(2, 280);
  hoja.setColumnWidth(8, 380);
  hoja.setColumnWidth(13, 260);
  hoja.hideColumns(16, 17);
  huella_(hoja, j.started, j.filtro, 'En curso');
  if (j.reducirAdmins) {
    asegurarTamano_(hoja, 3, 44);
    escribirRango_(hoja, 2, 39, [['ID recurso permisos', 'Cuenta protegida',
      'Resultado normalización', 'Detalle de cambios', 'Huella normalización', 'ID ejecución permisos']]);
  }
  j.phase = 'inventario';
}

function inventariar_(j) {
  const filtro = j.filtro === 'todos' ? '' : '&archived=' + (j.filtro === 'archivados');
  const rutas = {
    equipos: '/workspaces/' + PANEL.workspace + '/teams?opt_fields=gid,name',
    proyectos: '/workspaces/' + PANEL.workspace + '/projects?opt_fields=gid,name,archived' + filtro,
    portafolios: '/portfolios?workspace=' + PANEL.workspace + '&opt_fields=gid,name',
    usuarios: '/workspaces/' + PANEL.workspace +
      '/workspace_memberships?opt_fields=gid,user.gid,user.name,user.email,is_active,is_guest,is_admin'
  };
  const pagina = api_(rutas[j.tipo] + '&limit=100' +
    (j.offset ? '&offset=' + encodeURIComponent(j.offset) : ''));
  if (!Array.isArray(pagina.data)) throw new Error('Listado inválido de Asana.');
  let datos = pagina.data;
  if (j.tipo === 'usuarios' && j.filtro !== 'todos') {
    datos = datos.filter(x => x.is_active === (j.filtro === 'activos'));
  }
  const hoja = libro_().getSheetById(j.staging);
  const actuales = tabla_(hoja);
  const indices = new Map(actuales.map((f, i) => [f[0], i + 3]));
  let siguiente = actuales.length + 3;
  for (const item of datos) {
    const fila = filaInventario_(item, j);
    if (!fila[0]) throw new Error('Recurso sin identificador.');
    let row = indices.get(String(fila[0]));
    if (!row) { row = siguiente++; indices.set(String(fila[0]), row); }
    escribirRango_(hoja, row, 1, [fila]);
  }
  j.total = tabla_(hoja).filter(f => datosFila_(f).run === j.id).length;
  j.offset = pagina.next_page ? pagina.next_page.offset : '';
  j.message = 'Consultando ' + j.tipo + '. ' + j.total + ' recursos. Filtro ' + j.filtro;
  if (!j.offset) {
    const finales = tabla_(hoja).filter(f => datosFila_(f).run === j.id);
    realinearCarga_(hoja, finales);
    realinearRoles_(hoja, finales);
    reemplazarTabla_(hoja, finales, 1, 16);
    j.total = finales.length;
    j.phase = j.tipo === 'usuarios' || !j.total ? 'publicar' : 'roles';
    if (j.tipo === 'usuarios') { j.done = j.total; j.ok = j.total; }
  }
}

function filaInventario_(x, j) {
  const u = j.tipo === 'usuarios' ? (x.user || {}) : x;
  let estado = 'Devuelto por API';
  let detalle = '';
  if (j.tipo === 'proyectos') estado = x.archived ? 'Archivado' : 'Sin archivar';
  if (j.tipo === 'usuarios') {
    estado = x.is_active === true ? 'Activo' : (x.is_active === false ? 'Inactivo' : 'Actividad no informada');
    detalle = x.is_guest ? 'Invitado' : 'Miembro';
    if (x.is_admin === true) detalle += ' · Administrador del dominio';
  }
  return [u.gid || x.gid, u.name || '', u.email || '', estado, j.started,
    u.gid === j.usuario && j.tipo === 'usuarios' ? 'Cuenta destinataria' : '',
    j.tipo === 'usuarios' ? 'Consultado' : 'Pendiente', detalle,
    j.tipo === 'usuarios' ? j.started : '', '', '', '', '', '', '',
    JSON.stringify({ run: j.id, members: [] })];
}

function revisarRecurso_(j) {
  if (j.row > j.total + 2) { j.phase = 'publicar'; return; }
  const hoja = libro_().getSheetById(j.staging);
  const fila = hoja.getRange(j.row, 1, 1, 16).getDisplayValues()[0];
  let resumen;
  let miembros = [];
  try {
    miembros = miembrosRecurso_(j.tipo, fila[0]);
    let operacion = '';
    if (j.asignar) {
      operacion = asegurarAdmin_(fila[0], j.usuario)[1];
      miembros = miembrosRecurso_(j.tipo, fila[0]);
      if (!miembros.some(m => m.user === j.usuario && m.rol === 'admin')) {
        throw new Error('Cambio pendiente de verificación. Continuá para comprobarlo.');
      }
    }
    if (JSON.stringify(miembros).length > 45000) {
      const e = new Error('El detalle excede el tamaño de una celda. Requiere revisión del recurso.');
      e.code = 422;
      throw e;
    }
    resumen = resumirMiembros_(miembros, j.usuario, j.tipo, operacion);
  } catch (e) {
    if (!e.code || e.code === 401 || e.code === 429 || e.code >= 500) throw e;
    miembros = [];
    resumen = { rol: '', resultado: 'Error', detalle: e.message, admins: '', emails: '', count: '' };
  }
  escribirRango_(hoja, j.row, 1, [[...fila.slice(0, 5), resumen.rol, resumen.resultado,
    resumen.detalle, new Date().toISOString(), resumen.admins, resumen.emails, resumen.count,
    miembros.map(m => m.name || m.user).join('\n'),
    miembros.map(m => m.email || (m.type === 'team' ? 'Equipo' : 'Sin correo visible')).join('\n'),
    miembros.map(m => m.rol).join('\n'), JSON.stringify({ run: j.id, members: miembros })]]);
  if (resumen.resultado === 'Error') j.errors++;
  else if (resumen.rol !== 'admin') j.pending++;
  else j.ok++;
  j.done++;
  j.row++;
  j.message = j.done + ' de ' + j.total + ' revisados. Último: ' + fila[1];
  if (j.row > j.total + 2) j.phase = 'publicar';
}

function publicar_(j) {
  const hoja = libro_().getSheetById(j.staging);
  const actuales = tabla_(hoja);
  const anteriores = tabla_(hoja, 17);
  // Comparar solo consultas consecutivas con el mismo filtro.
  const comparable = j.previous && j.previous.filtro === j.filtro;
  const copia = Object.assign({}, j, { previous: comparable ? j.previous : null });
  const cambios = compararSnapshots_(copia, anteriores, actuales,
    aMembresias_(anteriores), aMembresias_(actuales));
  const hojaCambios = hojaFija_('Panel_Cambios');
  const viejos = tabla_(hojaCambios, 1, 12).filter(f => !(f[0] === j.tipo && f[1] === j.filtro));
  const headers = [...encabezadoCambios_(), 'ID ejecución'];
  escribirRango_(hojaCambios, 2, 1, [headers]);
  reemplazarTabla_(hojaCambios, [...viejos, ...cambios.map(f => [...f, j.id])], 1, 12);
  huella_(hojaCambios, j.started, 'Última comparación por tipo y filtro', 'Completo');
  const meta = { id: j.staging, filtro: j.filtro, date: j.started,
    total: j.total, errors: j.errors, run: j.id };
  PropertiesService.getScriptProperties().setProperty('PANEL_V3_META_' + j.tipo, JSON.stringify(meta));
  huella_(hoja, j.started, j.filtro, j.errors ? 'Completo con errores' : 'Completo');
  if (j.consolidar) {
    j.inventoryErrors = j.errors;
    j.phase = 'prepararCarga';
    j.message = 'Consulta terminada. Comprobando capacidad de Control Demo.';
    return;
  }
  j.status = 'finalizado';
  j.finished = new Date().toISOString();
  j.message = 'Terminado. ' + j.total + ' recursos, ' + j.ok + ' conformes, ' +
    j.pending + ' pendientes, ' + j.errors + ' errores. Filtro ' + j.filtro + '.';
  if (j.reducirAdmins) j.message += ' Cambios de admin a editor verificados: ' + j.changed + '.';
  registrarHistorial_(j);
}

function consultarResumen_(accion) {
  const inicio = new Date().toISOString();
  let hoja;
  let total = 0;
  const cobertura = [];
  if (accion === 'pendientes') {
    const filas = [];
    for (const tipo of ['equipos', 'proyectos', 'portafolios']) {
      const meta = meta_(tipo);
      if (!meta) { cobertura.push(tipo + ' sin consulta completa'); continue; }
      cobertura.push(tipo + ' ' + meta.filtro + ' · ' + meta.date);
      filas.push(...tabla_(libro_().getSheetById(meta.id))
        .filter(f => f[5] !== 'admin' || f[6] === 'Error')
        .map(f => [tipo, meta.filtro, f[0], f[1], f[5], f[6], f[7], meta.date]));
    }
    hoja = hojaFija_('Panel_Pendientes');
    escribirRango_(hoja, 2, 1, [['Tipo', 'Filtro', 'ID', 'Recurso', 'Rol directo', 'Resultado', 'Detalle', 'Huella origen']]);
    reemplazarTabla_(hoja, filas, 1, 8);
    total = filas.length;
    huella_(hoja, inicio, cobertura.join(' | '), 'Completo');
  } else {
    hoja = hojaFija_('Panel_Cambios');
    escribirRango_(hoja, 2, 1, [[...encabezadoCambios_(), 'ID ejecución']]);
    total = tabla_(hoja, 1, 12).length;
    cobertura.push('Última comparación guardada de cada tipo y filtro');
    huella_(hoja, inicio, cobertura[0], 'Consultado');
  }
  const j = { id: Utilities.getUuid(), accion, tipo: 'resumen', filtro: 'Inventarios guardados',
    status: 'finalizado', phase: 'publicar', total, done: total, ok: total, errors: 0, pending: 0,
    staging: hoja.getSheetId(), started: inicio, finished: inicio, lastError: '',
    message: hoja.getName() + '. ' + total + ' filas. ' + cobertura.join(' | ') };
  guardar_(j);
  registrarHistorial_(j);
}

function encabezadoCambios_() {
  return ['Tipo recurso', 'Filtro', 'ID recurso', 'Recurso', 'Cambio', 'ID miembro',
    'Miembro', 'Anterior', 'Actual', 'Consulta anterior', 'Consulta actual'];
}

function datosFila_(fila) {
  try { return JSON.parse(fila[15] || '{}'); } catch (_) { return {}; }
}

function aMembresias_(filas) {
  return filas.flatMap(f => (datosFila_(f).members || [])
    .map(m => [f[0], f[1], m.user, m.name, m.email, m.type, m.rol]));
}

function meta_(tipo) {
  const raw = PropertiesService.getScriptProperties().getProperty('PANEL_V3_META_' + tipo);
  return raw ? JSON.parse(raw) : null;
}

function hojaFija_(nombre) {
  return libro_().getSheetByName(nombre) || libro_().insertSheet(nombre);
}

function huella_(hoja, fecha, filtro, estado) {
  escribirRango_(hoja, 1, 1, [['Última consulta', Utilities.formatDate(new Date(fecha), 'America/Tegucigalpa', 'dd/MM/yyyy HH:mm:ss') + ' (Honduras)', 'Filtro / alcance', filtro, 'Estado', estado]]);
  hoja.setFrozenRows(2);
}

function tabla_(hoja, col, width) {
  col = col || 1;
  width = width || 16;
  if (!hoja || hoja.getLastRow() < 3) return [];
  asegurarTamano_(hoja, 3, col + width - 1);
  return hoja.getRange(3, col, hoja.getLastRow() - 2, width).getDisplayValues().filter(f => f[0]);
}

function reemplazarTabla_(hoja, filas, col, width) {
  const anterior = hoja.getLastRow();
  if (filas.length) escribirRango_(hoja, 3, col, filas);
  const desde = filas.length + 3;
  if (anterior >= desde) hoja.getRange(desde, col, anterior - desde + 1, width).clearContent();
}

function asegurarTamano_(hoja, row, col) {
  if (row > hoja.getMaxRows()) hoja.insertRowsAfter(hoja.getMaxRows(), row - hoja.getMaxRows());
  if (col > hoja.getMaxColumns()) hoja.insertColumnsAfter(hoja.getMaxColumns(), col - hoja.getMaxColumns());
}

function escribirRango_(hoja, row, col, filas) {
  if (!filas.length) return;
  const seguro = filas.map(f => f.map(v => {
    const valor = String(v == null ? '' : v);
    return /^[=+@-]/.test(valor) ? "'" + valor : valor;
  }));
  asegurarTamano_(hoja, row + filas.length - 1, col + seguro[0].length - 1);
  hoja.getRange(row, col, seguro.length, seguro[0].length).setNumberFormat('@').setValues(seguro);
}

function filas_(hoja) {
  return hoja && hoja.getLastRow() > 1 ? hoja.getRange(2, 1,
    hoja.getLastRow() - 1, hoja.getLastColumn()).getDisplayValues() : [];
}

function escribir_(hoja, row, filas) { escribirRango_(hoja, row, 1, filas); }

function nuevaHoja_(nombre, encabezado) {
  const hoja = hojaFija_(nombre);
  escribir_(hoja, 1, [encabezado]);
  hoja.setFrozenRows(1);
  return hoja;
}

function trabajo_() {
  const raw = PropertiesService.getScriptProperties().getProperty('PANEL_V3_JOB');
  return raw ? JSON.parse(raw) : null;
}

function guardar_(j) {
  PropertiesService.getScriptProperties().setProperty('PANEL_V3_JOB', JSON.stringify(j));
}

function respuesta_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SHEET_ID');
  const conexion = props.getProperty('PANEL_CONNECTION');
  const historial = libro_().getSheetByName('Panel_Historial');
  return { target: PANEL.target, workspace: PANEL.workspace, version: '3.2', job: trabajo_(),
    consolidationCompleted: cargaCompletada_(),
    connection: conexion ? JSON.parse(conexion) : null,
    history: historial ? filas_(historial).slice(-8).reverse() : [],
    sheetUrl: id ? 'https://docs.google.com/spreadsheets/d/' + id : '' };
}

function doGet() {
  autorizar_();
  return HtmlService.createHtmlOutputFromFile('Panel').setTitle('Administración Asana');
}

function estadoPanel() {
  autorizar_();
  return respuesta_();
}

function membresia_(parent, user) {
  const lista = lista_('/memberships?parent=' + parent + '&member=' + user +
    '&opt_fields=gid,access_level,member.gid');
  return lista.find(m => m.member && m.member.gid === user) || null;
}

function asegurarAdmin_(parent, user) {
  const antes = membresia_(parent, user);
  if (antes && antes.access_level === 'admin') return ['admin', 'Ya era administrador', PANEL.target];
  if (antes) {
    api_('/memberships/' + antes.gid, 'put', { access_level: 'admin' });
  } else {
    api_('/memberships', 'post', { parent, member: user, access_level: 'admin' });
  }
  const despues = membresia_(parent, user);
  if (!despues || despues.access_level !== 'admin') {
    throw new Error('Cambio solicitado. Verificación pendiente. Continuá para comprobar otra vez.');
  }
  return ['admin', antes ? 'Rol actualizado' : 'Administrador agregado', PANEL.target];
}

function miembrosRecurso_(tipo, gid) {
  if (tipo === 'equipos') {
    return lista_('/team_memberships?team=' + gid +
      '&opt_fields=gid,user.gid,user.name,user.email,is_admin').map(m => ({
        user: m.user.gid, name: m.user.name || '', email: m.user.email || '',
        type: 'user', rol: m.is_admin === true ? 'admin' :
          (m.is_admin === false ? 'miembro' : 'Rol no informado')
      }));
  }
  return lista_('/memberships?parent=' + gid +
    '&opt_fields=gid,access_level,member.gid,member.name,member.email,member.resource_type')
    .map(m => {
      if (!m.member || !m.member.gid || !m.access_level) {
        throw new Error('Respuesta de membresías incompleta para ' + gid);
      }
      return { user: m.member.gid, name: m.member.name || '',
        email: m.member.email || '', type: m.member.resource_type,
        rol: m.access_level };
    });
}

function resumirMiembros_(miembros, user, tipo, operacion) {
  const directo = miembros.find(m => m.user === user && m.type === 'user');
  const rol = directo ? directo.rol : 'Sin membresía directa';
  const admins = miembros.filter(m => m.rol === 'admin')
    .sort((a, b) => a.user.localeCompare(b.user));
  let resultado = operacion || (rol === 'admin' ? 'Administrador verificado' : 'Requiere asignación');
  if (tipo === 'equipos' && rol !== 'admin') resultado = 'Requiere asignación manual';
  return { rol, resultado,
    detalle: rol === 'admin' ? PANEL.target :
      'Revisión de membresía directa. El acceso heredado por equipos puede ser diferente.',
    admins: admins.map(m => (m.type === 'team' ? '[Equipo] ' : '') + (m.name || m.user)).join('\n'),
    emails: admins.map(m => m.email || (m.type === 'team' ? 'Equipo' : 'Sin correo visible')).join('\n'),
    count: miembros.length };
}

function lista_(ruta) {
  const datos = [];
  const visitados = new Set();
  let offset = '';
  do {
    const pagina = api_(ruta + '&limit=100' +
      (offset ? '&offset=' + encodeURIComponent(offset) : ''));
    if (!Array.isArray(pagina.data)) throw new Error('Listado inválido.');
    datos.push(...pagina.data);
    offset = pagina.next_page ? pagina.next_page.offset : '';
    if (offset && visitados.has(offset)) throw new Error('Asana repitió la página de resultados.');
    visitados.add(offset);
  } while (offset);
  return datos;
}

function api_(ruta, method, data) {
  const token = PropertiesService.getScriptProperties().getProperty('ASANA_PAT');
  if (!token) throw new Error('Falta ASANA_PAT.');
  const opciones = { method: method || 'get', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + token.trim() } };
  if (data) {
    opciones.contentType = 'application/json';
    opciones.payload = JSON.stringify({ data });
  }
  const r = UrlFetchApp.fetch(PANEL.base + ruta, opciones);
  const code = r.getResponseCode();
  let body;
  try { body = JSON.parse(r.getContentText()); }
  catch (_) { body = {}; }
  if (code < 200 || code >= 300) {
    const detalle = (body.errors || []).map(e => e.message).join(' / ');
    const error = new Error('Asana HTTP ' + code + '. ' + (detalle || 'Solicitud rechazada.'));
    error.code = code;
    if (code === 429) {
      const headers = r.getAllHeaders();
      const key = Object.keys(headers).find(k => k.toLowerCase() === 'retry-after');
      const segundos = key ? Number(headers[key]) : 60;
      error.retryAt = Date.now() + (Number.isFinite(segundos) ? segundos : 60) * 1000;
    }
    throw error;
  }
  if (!Object.prototype.hasOwnProperty.call(body, 'data')) throw new Error('Respuesta de Asana ilegible.');
  return body;
}

function probarConexion() {
  autorizar_();
  return exclusivo_(() => {
    const actor = api_('/users/me?opt_fields=gid,name,email').data;
    const dominio = api_('/workspaces/' + PANEL.workspace + '?opt_fields=gid,name').data;
    const usuario = usuarioDestino_();
    const conexion = { actor: actor.name || actor.gid, domain: dominio.name || dominio.gid,
      target: usuario.email, checked: new Date().toISOString() };
    PropertiesService.getScriptProperties().setProperty('PANEL_CONNECTION', JSON.stringify(conexion));
    return respuesta_();
  });
}

function usuarioDestino_() {
  const usuario = api_('/users/' + encodeURIComponent(PANEL.target) +
    '?workspace=' + PANEL.workspace + '&opt_fields=gid,email').data;
  if (!usuario || !usuario.gid || String(usuario.email).toLowerCase() !== PANEL.target) {
    throw new Error('No se pudo verificar la cuenta destinataria.');
  }
  return usuario;
}

function autorizar_() {
  const owner = PropertiesService.getScriptProperties().getProperty('PANEL_OWNER_EMAIL');
  const actual = Session.getActiveUser().getEmail().toLowerCase();
  if (!owner || !actual || actual !== owner) {
    throw new Error('Acceso restringido. Abrí con la cuenta instaladora y despliegue Solo yo.');
  }
}

function exclusivo_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function libro_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new Error('Falta SHEET_ID.');
  return SpreadsheetApp.openById(id);
}

function compararSnapshots_(j, antes, ahora, miembrosAntes, miembrosAhora) {
  const cambios = [];
  function agregar(id, nombre, cambio, miembro, nombreMiembro, anterior, actual) {
    cambios.push([j.tipo, j.filtro, id, nombre, cambio, miembro, nombreMiembro, anterior,
      actual, j.previous ? j.previous.date : '', j.started]);
  }
  if (!j.previous) {
    agregar('', '', 'Primera consulta · línea base', '', '', '', ahora.length + ' recursos');
    return cambios;
  }
  const a = new Map(antes.map(f => [f[0], f]));
  const b = new Map(ahora.map(f => [f[0], f]));
  for (const [id, fila] of b) {
    if (!a.has(id)) { agregar(id, fila[1], 'Recurso incorporado a la consulta', '', '', '', fila[3]); continue; }
    const anterior = a.get(id);
    for (const [indice, etiqueta] of [[1, 'Nombre'], [2, 'Correo'], [3, 'Estado']]) {
      if (anterior[indice] !== fila[indice]) agregar(id, fila[1], etiqueta + ' modificado', '', '', anterior[indice], fila[indice]);
    }
  }
  for (const [id, fila] of a) {
    if (!b.has(id)) agregar(id, fila[1], 'Ausente en la nueva consulta', '', '', fila[3], 'Revisar filtro, acceso o disponibilidad');
  }
  const ma = new Map(miembrosAntes.map(f => [f[0] + '/' + f[2], f]));
  const mb = new Map(miembrosAhora.map(f => [f[0] + '/' + f[2], f]));
  const claves = new Set([...ma.keys(), ...mb.keys()]);
  for (const clave of claves) {
    const old = ma.get(clave);
    const cur = mb.get(clave);
    const f = cur || old;
    if (!a.has(f[0]) || !b.has(f[0])) continue;
    if (a.get(f[0])[6] === 'Error' || b.get(f[0])[6] === 'Error') continue;
    if (!old) agregar(f[0], f[1], 'Membresía incorporada', f[2], f[3], '', f[6]);
    else if (!cur) agregar(f[0], f[1], 'Membresía ausente', f[2], f[3], f[6], 'Sin membresía en la respuesta');
    else if (old[6] !== cur[6]) agregar(f[0], f[1], 'Rol modificado', f[2], f[3], old[6], cur[6]);
  }
  if (!cambios.length) agregar('', '', 'Sin diferencias detectadas', '', '', '', '');
  return cambios;
}

function registrarHistorial_(j) {
  let hoja = libro_().getSheetByName('Panel_Historial');
  if (!hoja) hoja = nuevaHoja_('Panel_Historial',
    ['ID ejecución', 'Inicio', 'Fin', 'Acción', 'Filtro', 'Estado', 'Total', 'Conformes', 'Pendientes', 'Errores', 'Detalle', 'Hoja ID']);
  const ids = filas_(hoja).map(f => f[0]);
  const index = ids.indexOf(j.id);
  escribir_(hoja, index < 0 ? hoja.getLastRow() + 1 : index + 2, [[j.id, j.started,
    j.finished || '', j.accion, j.filtro, j.status, j.total, j.ok, j.pending,
    j.errors, j.lastError || j.message, j.staging]]);
}


function cargaCompletada_() {
  const raw = PropertiesService.getScriptProperties().getProperty('PANEL_CARGA_' + PANEL.portfolio);
  return raw ? JSON.parse(raw) : null;
}

function validarDestinoCarga_() {
  if (cargaCompletada_()) throw new Error('La consolidación en Control Demo ya fue completada.');
  const destino = api_('/portfolios/' + PANEL.portfolio + '?opt_fields=gid,name,workspace.gid').data;
  if (!destino || destino.gid !== PANEL.portfolio || !destino.workspace ||
      destino.workspace.gid !== PANEL.workspace) {
    throw new Error('El portafolio destino no coincide con el dominio configurado.');
  }
}

function itemsControl_() {
  return lista_('/portfolios/' + PANEL.portfolio + '/items?opt_fields=gid,resource_type');
}

function prepararCarga_(j) {
  validarDestinoCarga_();
  const hoja = libro_().getSheetById(j.staging);
  const proyectos = tabla_(hoja);
  const items = itemsControl_();
  const presentes = new Set(items.map(x => x.gid));
  const union = new Set(items.filter(x => x.resource_type !== 'portfolio').map(x => x.gid));
  proyectos.forEach(f => union.add(f[0]));
  asegurarTamano_(hoja, 3, 38);
  escribirRango_(hoja, 2, 33, [['Portafolio destino', 'Estado carga', 'Detalle carga',
    'Huella carga', 'ID ejecución carga', 'ID proyecto carga']]);
  j.done = 0;
  j.ok = 0;
  j.pending = 0;
  j.errors = 0;
  j.row = 3;
  if (union.size > 1500) {
    const mensaje = 'La carga requiere ' + union.size +
      ' proyectos en el destino y Asana permite 1500 por portafolio, incluidos archivados.';
    reemplazarTabla_(hoja, proyectos.map(f => [PANEL.portfolioName, 'Capacidad insuficiente',
      mensaje, new Date().toISOString(), j.id, f[0]]), 33, 6);
    j.errors = proyectos.length;
    finalizarCarga_(j, mensaje);
    return;
  }
  reemplazarTabla_(hoja, proyectos.map(f => [PANEL.portfolioName,
    presentes.has(f[0]) ? 'Ya incluido' : 'Pendiente', PANEL.portfolio,
    new Date().toISOString(), j.id, f[0]]), 33, 6);
  j.phase = j.total ? 'cargar' : 'verificarCarga';
  j.message = 'Capacidad comprobada. Iniciando carga de ' + j.total + ' proyectos.';
  huella_(hoja, j.started, 'Todos los proyectos · Control Demo', 'Carga en curso');
}

function cargarProyecto_(j) {
  if (j.row > j.total + 2) { j.phase = 'verificarCarga'; return; }
  const hoja = libro_().getSheetById(j.staging);
  const gid = hoja.getRange(j.row, 1).getDisplayValues()[0][0];
  const reporte = hoja.getRange(j.row, 33, 1, 6).getDisplayValues()[0];
  if (!gid || reporte[5] !== gid || reporte[4] !== j.id) {
    throw new Error('La fila de carga cambió. Revisá el proyecto de la fila ' + j.row);
  }
  let estado = reporte[1];
  let detalle = PANEL.portfolio;
  try {
    if (estado === 'Por verificar') {
      // Una solicitud anterior pudo completarse antes de una interrupción.
      if (itemsControl_().some(item => item.gid === gid)) estado = 'Incluido tras verificación';
      else estado = 'Pendiente';
    }
    if (estado === 'Pendiente') {
      escribirRango_(hoja, j.row, 34, [['Por verificar']]);
      SpreadsheetApp.flush();
      try {
        api_('/portfolios/' + PANEL.portfolio + '/addItem', 'post', { item: gid });
      } catch (e) {
        // Resolver la carrera donde otro proceso acaba de añadir el mismo proyecto.
        if (e.code !== 400 || !itemsControl_().some(item => item.gid === gid)) throw e;
      }
      estado = 'Agregado';
    }
  } catch (e) {
    if (!e.code || e.code === 401 || e.code === 429 || e.code >= 500) throw e;
    estado = 'Error';
    detalle = e.message;
  }
  escribirRango_(hoja, j.row, 33, [[PANEL.portfolioName, estado, detalle,
    new Date().toISOString(), j.id, gid]]);
  if (estado === 'Error') j.errors++;
  else j.ok++;
  j.done++;
  j.row++;
  j.message = 'Control Demo. ' + j.done + ' de ' + j.total + ' proyectos procesados.';
  if (j.row > j.total + 2) j.phase = 'verificarCarga';
}

function verificarCarga_(j) {
  const hoja = libro_().getSheetById(j.staging);
  const presentes = new Set(itemsControl_().map(x => x.gid));
  const proyectos = tabla_(hoja);
  const anteriores = tabla_(hoja, 33, 6);
  const reportes = new Map(anteriores.map(f => [f[5], f]));
  j.ok = 0;
  j.errors = 0;
  const filas = proyectos.map(f => {
    const anterior = reportes.get(f[0]);
    const incluido = presentes.has(f[0]);
    if (incluido) j.ok++;
    else j.errors++;
    return [PANEL.portfolioName, incluido ? 'Inclusión verificada' : 'Error · inclusión pendiente',
      incluido ? PANEL.portfolio : (anterior && anterior[2] || 'El proyecto falta en la comprobación final.'),
      new Date().toISOString(), j.id, f[0]];
  });
  reemplazarTabla_(hoja, filas, 33, 6);
  j.done = proyectos.length;
  if (!j.errors) {
    PropertiesService.getScriptProperties().setProperty('PANEL_CARGA_' + PANEL.portfolio,
      JSON.stringify({ portfolio: PANEL.portfolio, date: new Date().toISOString(),
        total: proyectos.length, run: j.id }));
  }
  finalizarCarga_(j, j.errors ? 'Carga recorrida. ' + j.ok + ' incluidos y ' + j.errors +
    ' pendientes. Podés volver a ejecutar para reintentar.' :
    'Consolidación completada en Control Demo. ' + j.ok + ' proyectos verificados.');
}

function finalizarCarga_(j, mensaje) {
  j.status = 'finalizado';
  j.finished = new Date().toISOString();
  j.message = mensaje;
  if (j.inventoryErrors) j.message += ' La consulta de administradores registró ' + j.inventoryErrors + ' errores individuales.';
  huella_(libro_().getSheetById(j.staging), j.started,
    'Todos los proyectos · Control Demo', j.errors ? 'Carga con pendientes' : 'Carga completa');
  registrarHistorial_(j);
}

function realinearCarga_(hoja, proyectos) {
  if (hoja.getMaxColumns() < 38) return;
  const anterior = tabla_(hoja, 33, 6);
  if (!anterior.length) return;
  const porProyecto = new Map(anterior.map(f => [f[5], f]));
  reemplazarTabla_(hoja, proyectos.map(f => porProyecto.get(f[0]) || ['', '', '', '', '', f[0]]), 33, 6);
}


function normalizarRecurso_(j) {
  if (j.row > j.total + 2) { j.phase = 'publicar'; return; }
  if (j.roleError) { cerrarNormalizacion_(j); return; }
  const hoja = libro_().getSheetById(j.staging);
  const gid = hoja.getRange(j.row, 1).getDisplayValues()[0][0];
  try {
    // La promoción del destinatario se completa y verifica primero.
    asegurarAdmin_(gid, j.usuario);
    let pendiente = j.rolePending;
    if (!pendiente) {
      const miembros = lista_('/memberships?parent=' + gid +
        '&opt_fields=gid,access_level,member.gid,member.name,member.resource_type');
      const candidato = miembros.find(m => m.access_level === 'admin' &&
        m.member && m.member.gid !== j.usuario);
      if (!candidato) { cerrarNormalizacion_(j); return; }
      if (!['user', 'team'].includes(candidato.member.resource_type)) {
        const e = new Error('Tipo de administrador desconocido. Revisar membresía ' + candidato.gid);
        e.code = 422;
        throw e;
      }
      pendiente = { gid: candidato.gid, user: candidato.member.gid,
        name: candidato.member.name || candidato.member.gid, parent: gid };
      j.rolePending = pendiente;
      // Persistir la intención antes de la solicitud para recuperar una respuesta perdida.
      guardar_(j);
    }
    if (pendiente.parent !== gid || pendiente.user === j.usuario) {
      throw new Error('La membresía pendiente no coincide con el recurso o con la cuenta protegida.');
    }
    let actual = leerMembresiaRoles_(pendiente);
    if (actual.access_level === 'admin') {
      verificarProtegido_(gid, j.usuario);
      api_('/memberships/' + pendiente.gid, 'put', { access_level: 'editor' });
      actual = leerMembresiaRoles_(pendiente);
      if (actual.access_level !== 'editor') {
        throw new Error('El cambio de rol requiere verificación. Continuá para comprobarlo.');
      }
    }
    // Si otra persona cambió el rol durante una pausa, conservar el valor observado.
    verificarProtegido_(gid, j.usuario);
    const convertido = actual.access_level === 'editor';
    anotarRol_(j, gid, pendiente, convertido ? 'admin → editor verificado' :
      'Rol observado ' + actual.access_level + ' · revisión');
    if (convertido) j.changed++;
    j.rolePending = null;
    j.message = 'Revisando ' + j.tipo + '. ' + j.done + ' recursos terminados. ' +
      j.changed + ' cambios a editor verificados.';
  } catch (e) {
    if (!e.code || e.code === 401 || e.code === 429 || e.code >= 500) throw e;
    j.roleError = e.message;
    cerrarNormalizacion_(j);
  }
}

function leerMembresiaRoles_(pendiente) {
  const actual = api_('/memberships/' + pendiente.gid +
    '?opt_fields=gid,parent.gid,member.gid,access_level').data;
  if (!actual || !actual.parent || actual.parent.gid !== pendiente.parent ||
      !actual.member || actual.member.gid !== pendiente.user) {
    const e = new Error('La membresía cambió de identidad. Revisar antes de continuar.');
    e.code = 409;
    throw e;
  }
  return actual;
}

function verificarProtegido_(gid, usuario) {
  const propia = membresia_(gid, usuario);
  if (!propia || propia.access_level !== 'admin') {
    const e = new Error('No se confirmó el rol admin de ' + PANEL.target + ' en este recurso.');
    e.code = 409;
    throw e;
  }
}

function anotarRol_(j, gid, pendiente, mensaje) {
  const hoja = libro_().getSheetById(j.staging);
  const anterior = hoja.getRange(j.row, 39, 1, 6).getDisplayValues()[0];
  const lineas = anterior[5] === j.id && anterior[0] === gid ? anterior[3].split('\n').filter(Boolean) : [];
  const clave = '[' + pendiente.user + ']';
  const nueva = pendiente.name + ' ' + clave + ' · ' + mensaje;
  const index = lineas.findIndex(l => l.includes(clave));
  if (index < 0) lineas.push(nueva);
  else lineas[index] = nueva;
  const detalle = lineas.join('\n');
  if (detalle.length > 45000) {
    const e = new Error('El registro de cambios de este recurso requiere revisión por tamaño.');
    e.code = 422;
    throw e;
  }
  escribirRango_(hoja, j.row, 39, [[gid, PANEL.target, 'En curso', detalle,
    new Date().toISOString(), j.id]]);
}

function cerrarNormalizacion_(j) {
  const hoja = libro_().getSheetById(j.staging);
  const fila = hoja.getRange(j.row, 1, 1, 16).getDisplayValues()[0];
  const gid = fila[0];
  let miembros = [];
  let error = j.roleError || '';
  try {
    miembros = miembrosRecurso_(j.tipo, gid);
    verificarProtegido_(gid, j.usuario);
    if (miembros.some(m => m.user !== j.usuario && m.rol === 'admin')) {
      error = error || 'Quedan otras membresías admin que requieren revisión.';
    }
    if (JSON.stringify(miembros).length > 45000) {
      error = error || 'El detalle de miembros excede el tamaño admitido.';
      miembros = [];
    }
  } catch (e) {
    if (!e.code || e.code === 401 || e.code === 429 || e.code >= 500) throw e;
    error = error || e.message;
  }
  const resumen = resumirMiembros_(miembros, j.usuario, j.tipo,
    error ? 'Error' : 'Administración normalizada');
  escribirRango_(hoja, j.row, 1, [[...fila.slice(0, 5), resumen.rol, resumen.resultado,
    error || 'Cuenta protegida verificada. Otros administradores directos revisados.',
    new Date().toISOString(), resumen.admins, resumen.emails, resumen.count,
    miembros.map(m => m.name || m.user).join('\n'),
    miembros.map(m => m.email || (m.type === 'team' ? 'Equipo' : 'Sin correo visible')).join('\n'),
    miembros.map(m => m.rol).join('\n'), JSON.stringify({ run: j.id, members: miembros })]]);
  const log = hoja.getRange(j.row, 39, 1, 6).getDisplayValues()[0];
  const detalle = log[5] === j.id && log[0] === gid ? log[3] : '';
  escribirRango_(hoja, j.row, 39, [[gid, PANEL.target, error ? 'Requiere revisión' : 'Verificado',
    detalle + (error ? '\n' + error : ''), new Date().toISOString(), j.id]]);
  if (error) j.errors++;
  else j.ok++;
  j.done++;
  j.row++;
  j.rolePending = null;
  j.roleError = '';
  j.message = j.done + ' de ' + j.total + ' recursos revisados. Cambios a editor: ' + j.changed;
  if (j.row > j.total + 2) j.phase = 'publicar';
}

function realinearRoles_(hoja, recursos) {
  if (hoja.getMaxColumns() < 44) return;
  const anteriores = tabla_(hoja, 39, 6);
  if (!anteriores.length) return;
  const porRecurso = new Map(anteriores.map(f => [f[0], f]));
  reemplazarTabla_(hoja, recursos.map(f => porRecurso.get(f[0]) || [f[0], '', '', '', '', '']), 39, 6);
}
