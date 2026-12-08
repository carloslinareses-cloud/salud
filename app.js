/* Farmacia Municipal — Alcaldía de Cristóbal Rojas
   Aplicación de una sola página, sin compilación: se publica tal cual.
   La seguridad real vive en las políticas RLS de la base, no en este archivo. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  /* ---------------------------------------------------------------
     Acceso
  --------------------------------------------------------------- */
  var sb = null;
  var revisionSesion = 0;
  var identidadSesion = null;
  var identidadMostrada = null;
  var almacenamientoSesion = null;
  var controladorLotesFarmacia = null;
  var regresoLotesFarmacia = null;

  function prepararAlmacenamientoSesion() {
    var memoria = {};
    var almacen;
    try {
      almacen = window.sessionStorage;
      almacen.setItem('farmacia_comprobar_almacen', '1');
      almacen.removeItem('farmacia_comprobar_almacen');
    } catch (e) {
      // Si el navegador bloquea el almacenamiento, la sesión dura solo esta página.
      almacen = { getItem: function (k) { return memoria[k] || null; },
        setItem: function (k, v) { memoria[k] = v; }, removeItem: function (k) { delete memoria[k]; } };
    }
    // No reutilizo la antigua credencial compartida entre personas y pestañas.
    try {
      var antigua = 'sb-' + new URL(window.CONFIG.SUPABASE_URL).hostname.split('.')[0] + '-auth-token';
      window.localStorage.removeItem(antigua);
      window.localStorage.removeItem(antigua + '-user');
    } catch (e) { /* El almacenamiento privado no impide entrar. */ }
    // Un canal nuevo por documento evita que BroadcastChannel mezcle cuentas
    // incluso al duplicar pestañas. La credencial se conserva solo en esta pestaña.
    var identificador;
    if (window.crypto && typeof window.crypto.randomUUID === 'function') identificador = window.crypto.randomUUID();
    else {
      // Navegadores que tienen Web Crypto pero todavía no incluyen randomUUID.
      var bytes = window.crypto.getRandomValues(new Uint8Array(16));
      identificador = Array.from(bytes).map(function (v) { return v.toString(16).padStart(2, '0'); }).join('');
    }
    var canal = 'farmacia-panel-' + identificador;
    var llave = 'farmacia_sesion_pestana_v1';
    function local(k) { return llave + k.slice(canal.length); }
    return { storageKey: canal, storage: {
      getItem: function (k) { return almacen.getItem(local(k)); },
      setItem: function (k, v) { almacen.setItem(local(k), v); },
      removeItem: function (k) { almacen.removeItem(local(k)); }
    }, limpiar: function () { almacen.removeItem(llave); almacen.removeItem(llave + '-user'); almacen.removeItem(llave + '-code-verifier'); } };
  }

  function limpiarVistaSesion() {
    revisionSesion++;
    identidadMostrada = null;
    window.FARMACIA_PERFIL = null;
    window.FARMIR = function () { return false; };
    asistenciaMontada = false;
    usuarioSistema = null;
    if (window.LOTES_MEDICAMENTOS) window.LOTES_MEDICAMENTOS.cerrar();
    controladorLotesFarmacia = null;
    regresoLotesFarmacia = null;
    if ($('buscadorLotesFarmacia')) $('buscadorLotesFarmacia').remove();
    if ($('contenidoPanel')) $('contenidoPanel').hidden = false;
    ['vistaPanel', 'vistaAsistencia', 'vistaClave', 'selectorSistema', 'chipUsuario', 'btnSalir'].forEach(function (id) { if ($(id)) $(id).hidden = true; });
    ['contenidoPanel', 'contenidoAsistencia'].forEach(function (id) { if ($(id)) $(id).replaceChildren(); });
    $('chipUsuario').textContent = '';
    $('vistaAcceso').hidden = false;
    $('clave').value = '';
  }

  function observarSesion(evento, sesion) {
    var id = sesion && sesion.user ? sesion.user.id : null;
    if (evento === 'SIGNED_OUT' || (identidadMostrada && id !== identidadMostrada)) {
      identidadSesion = id;
      limpiarVistaSesion();
      // Recargar descarta también formularios y respuestas pendientes del usuario anterior.
      setTimeout(function () { location.reload(); }, 0);
      return;
    }
    if (id && id !== identidadSesion) {
      identidadSesion = id;
      revisionSesion++;
      // No invocar métodos de Auth dentro del callback del SDK.
      setTimeout(function () { cargarSesion().catch(falloDeAcceso); }, 0);
    }
  }

  function iniciarSupabase() {
    if (!window.CONFIG || !window.CONFIG.listo()) return false;
    if (!window.supabase) return false;
    almacenamientoSesion = prepararAlmacenamientoSesion();
    sb = window.supabase.createClient(window.CONFIG.SUPABASE_URL, window.CONFIG.SUPABASE_ANON_KEY,
      { db: { schema: window.CONFIG.ESQUEMA || 'farmacia' }, auth: {
        storage: almacenamientoSesion.storage, storageKey: almacenamientoSesion.storageKey,
        persistSession: true, detectSessionInUrl: false
      } });
    sb.auth.onAuthStateChange(observarSesion);
    return true;
  }

  function mostrarError(msg) {
    var e = $('errorAcceso');
    e.textContent = msg;
    e.hidden = false;
  }

  function falloDeAcceso(err) {
    limpiarVistaSesion();
    mostrarError(traducirError(err));
  }

  function traducirError(err) {
    var m = (err && err.message ? err.message : String(err)).toLowerCase();
    if (m.indexOf('invalid login') >= 0) return 'El correo o la contraseña no son correctos.';
    if (m.indexOf('email not confirmed') >= 0) return 'Falta confirmar el correo. Revisa tu bandeja.';
    if (m.indexOf('failed to fetch') >= 0 || m.indexOf('network') >= 0)
      return 'No hay conexión con el servidor. Revisa tu internet y vuelve a intentar.';
    if (m.indexOf('too many') >= 0) return 'Demasiados intentos. Espera un minuto y vuelve a intentar.';
    return 'No se pudo entrar. ' + (err && err.message ? err.message : '');
  }

  function entrar(ev) {
    ev.preventDefault();
    $('errorAcceso').hidden = true;

    if (!sb) {
      mostrarError('El sistema todavía no tiene base de datos conectada.');
      return;
    }
    var btn = $('btnEntrar');
    btn.disabled = true;
    btn.textContent = 'Entrando…';

    sb.auth.signInWithPassword({ email: $('correo').value.trim(), password: $('clave').value })
      .then(function (r) {
        if (r.error) throw r.error;
        return cargarSesion();
      })
      .catch(falloDeAcceso)
      .then(function () { btn.disabled = false; btn.textContent = 'Entrar'; });
  }

  function salir() {
    if (!sb) return;
    limpiarVistaSesion();
    try {
      sessionStorage.removeItem(RECUERDA_AREA);
      sessionStorage.removeItem(RECUERDA_SISTEMA);
    } catch (e) { /* modo privado */ }
    sb.auth.signOut({ scope: 'local' }).catch(function () { /* Se retira igualmente la credencial de esta pestaña. */ })
      .then(function () { almacenamientoSesion.limpiar(); location.reload(); });
  }

  /* ---------------------------------------------------------------
     Sesión y perfil
  --------------------------------------------------------------- */
  var PERFILES = {
    admin:      { titulo: 'Panel del administrador', sub: 'Usuarios, actividad de todos y bitácora completa' },
    inventario: { titulo: 'Entrada de mercancía',    sub: 'Registrar lo que llega, con su lote y su vencimiento' },
    despacho:   { titulo: 'Entrega de medicamentos', sub: 'Buscar al paciente y registrar lo que se le entrega' }
  };

  function cargarSesion() {
    if (!sb) return Promise.resolve();
    var revision = ++revisionSesion;
    var habiaSesion = Boolean(identidadMostrada || almacenamientoSesion.storage.getItem(almacenamientoSesion.storageKey));
    return sb.auth.getUser().then(function (r) {
      if (revision !== revisionSesion) return;
      var u = r && r.data ? r.data.user : null;
      if (r && r.error && (r.error.name === 'AuthSessionMissingError' ||
          ['session_not_found', 'refresh_token_not_found', 'refresh_token_already_used'].includes(r.error.code))) {
        if (habiaSesion) {
          almacenamientoSesion.limpiar();
          limpiarVistaSesion();
          mostrarError('Tu sesión ya no está activa. Vuelve a entrar.');
        }
        return;
      }
      if (r && r.error) throw r.error;
      if (!u) { limpiarVistaSesion(); return; }
      return sb.from('perfiles').select('nombre, rol, activo, debe_cambiar_clave, opciones_inventario').eq('id', u.id).single()
        .then(function (p) {
          if (revision !== revisionSesion) return;
          if (p && p.error) throw p.error;
          var perfil = p && p.data ? p.data : null;
          if (!perfil || perfil.activo !== true || !PERFILES[perfil.rol]) {
            limpiarVistaSesion();
            mostrarError('Tu usuario está desactivado. Habla con el administrador.');
            return sb.auth.signOut({ scope: 'local' });
          }
          identidadSesion = u.id;
          identidadMostrada = u.id;
          if (perfil.debe_cambiar_clave) { pedirCambioClave(u, perfil); return; }
          abrirPanel(u, perfil);
        });
    });
  }

  /* ---------------------------------------------------------------
     Cambio de contraseña obligatorio la primera vez.
     Mientras no la cambie, no ve ninguna pantalla del sistema.
  --------------------------------------------------------------- */
  function pedirCambioClave(usuario, perfil) {
    $('vistaAcceso').hidden = true;
    $('vistaPanel').hidden = true;
    $('vistaClave').hidden = false;
    $('chipUsuario').textContent = perfil.nombre || usuario.email;
    $('chipUsuario').hidden = false;
    $('btnSalir').hidden = false;

    var btn = $('btnGuardarClave'), err = $('errorClave');
    btn.onclick = function () {
      err.hidden = true;
      var c1 = $('clave1').value, c2 = $('clave2').value;
      var problema = window.FARM ? window.FARM.revisaClave(c1) : (c1.length < 8 ? 'Muy corta.' : null);
      if (problema) { err.textContent = problema; err.hidden = false; return; }
      if (c1 !== c2) { err.textContent = 'Las dos no coinciden. Escríbelas de nuevo.'; err.hidden = false; return; }

      btn.disabled = true; btn.textContent = 'Guardando…';
      sb.auth.updateUser({ password: c1 }).then(function (r) {
        if (r.error) throw r.error;
        return sb.from('perfiles')
          .update({ debe_cambiar_clave: false, clave_cambiada_en: new Date().toISOString() })
          .eq('id', usuario.id).select('id').single().then(window.FARM.confirmarFila);
      }).then(function (r) {
        if (r && r.error) throw r.error;
        $('vistaClave').hidden = true;
        perfil.debe_cambiar_clave = false;
        abrirPanel(usuario, perfil);
      }).catch(function (e) {
        // Nunca decimos que se guardó si el servidor no confirmó.
        err.textContent = window.FARM ? window.FARM.traduceError(e) : (e.message || String(e));
        err.hidden = false;
        btn.disabled = false; btn.textContent = 'Guardar y entrar';
      });
    };
  }

  /* ---------------------------------------------------------------
     Las tres áreas del ciclo. El administrador las tiene todas; cada
     uno de los otros perfiles tiene la suya y no ve un selector.
     La base de datos ya le da permiso completo al administrador: esto
     es solo la puerta para llegar a cada pantalla.
  --------------------------------------------------------------- */
  var AREAS = [
    { id: 'despacho',   boton: 'Entregar',
      titulo: 'Entrega de medicamentos', sub: 'Buscar al paciente o al centro y registrar lo que se entrega',
      hay: function () { return typeof window.PANTALLA_DESPACHO === 'function'; },
      abre: function (z, u) { window.PANTALLA_DESPACHO(sb, z, u); } },
    { id: 'inventario', boton: 'Mercancía',
      titulo: 'Entrada de mercancía', sub: 'Registrar lo que llega, alertas de vencimiento, ajustes y bajas',
      hay: function () { return typeof window.PANTALLA_INVENTARIO === 'function'; },
      abre: function (z) { window.PANTALLA_INVENTARIO(sb, z); } },
    { id: 'admin',      boton: 'Administración',
      titulo: 'Panel del administrador', sub: 'Usuarios, actividad de todos y bitácora completa',
      hay: function () { return typeof window.PANTALLA_ADMIN === 'function'; },
      abre: function (z, u) { window.PANTALLA_ADMIN(sb, z, u); } }
  ];

  var EN_OBRA = '<div class="tarjeta"><h2>En construcción</h2>' +
    '<p class="sub">Esta pantalla se habilita en la siguiente etapa.</p></div>';

  var RECUERDA_AREA = 'farmacia_area';

  function abrirPanel(usuario, perfil) {
    $('vistaAcceso').hidden = true;
    $('vistaPanel').hidden = false;
    /* El rol queda a la vista de las demás pantallas: Administración e
       Inventario pueden mantener el catálogo, y la pantalla necesita
       saberlo para ofrecer solo lo que la base va a aceptar. El candado
       de verdad sigue estando en la base. */
    window.FARMACIA_PERFIL = { rol: perfil.rol, nombre: perfil.nombre || usuario.email,
      opciones_inventario: perfil.opciones_inventario };
    if (window.LOTES_MEDICAMENTOS) window.LOTES_MEDICAMENTOS.iniciar(sb);
    prepararBuscadorLotesFarmacia();
    $('chipUsuario').textContent = (perfil.nombre || usuario.email) + ' · ' + perfil.rol;
    $('chipUsuario').hidden = false;
    $('btnSalir').hidden = false;
    var zona = $('contenidoPanel');
    zona.innerHTML = '';

    if (perfil.rol === 'admin') {
      montarAreas(usuario, zona);
      montarSelectorSistema(usuario);
      return;
    }

    var info = PERFILES[perfil.rol] || { titulo: 'Panel', sub: '' };
    $('tituloPanel').textContent = info.titulo;
    $('subPanel').textContent = info.sub;

    if (perfil.rol === 'despacho') { montarDespachoConCatalogo(usuario, zona); return; }

    /* Inventario es el unico de los dos perfiles sueltos que necesita
       poder saltar a otra area: los botones de «por receta» y «para una
       operación» de Mercancía > Centros llevan hasta Entregar. Despacho
       ya ESTA en Entregar, no necesita saltar a ningun lado. */
    if (perfil.rol === 'inventario') { montarInventarioConSalto(usuario, zona); return; }

    var suya = AREAS.filter(function (a) { return a.id === perfil.rol; })[0];
    if (suya && suya.hay()) { suya.abre(zona, usuario); return; }
    zona.innerHTML = EN_OBRA;
  }

  /* Una sola consulta para todos los perfiles de Farmacia. Se monta fuera
     del área de trabajo para que Inventario, Administración
     y Despacho tengan el mismo acceso sin perder sus formularios. */
  function prepararBuscadorLotesFarmacia() {
    var perfil = window.FARMACIA_PERFIL || {}, contenido = $('contenidoPanel');
    if (['admin','inventario','despacho'].indexOf(perfil.rol) === -1 || !contenido ||
        typeof contenido.insertAdjacentHTML !== 'function' || $('buscadorLotesFarmacia')) return;
    contenido.insertAdjacentHTML('beforebegin',
      '<div id="buscadorLotesFarmacia">' +
        '<div id="accesoLotesFarmacia" class="botonera"><button type="button" id="btnBuscarLoteFarmacia" class="principal" aria-controls="consultaLotesFarmacia" aria-expanded="false">Buscar por lote</button></div>' +
        '<section id="consultaLotesFarmacia" aria-label="Búsqueda por lote" hidden>' +
          '<div class="botonera"><button type="button" id="btnVolverLotesFarmacia" class="secundario">Volver a la pantalla anterior</button></div>' +
          '<div id="zonaLotesFarmacia"></div>' +
        '</section>' +
      '</div>');
    $('btnBuscarLoteFarmacia').addEventListener('click', abrirBuscadorLotesFarmacia);
    $('btnVolverLotesFarmacia').addEventListener('click', function () {
      $('consultaLotesFarmacia').hidden = true;
      $('contenidoPanel').hidden = false;
      $('accesoLotesFarmacia').hidden = false;
      $('btnBuscarLoteFarmacia').setAttribute('aria-expanded', 'false');
      if (regresoLotesFarmacia) {
        $('tituloPanel').textContent = regresoLotesFarmacia.titulo;
        $('subPanel').textContent = regresoLotesFarmacia.sub;
        if (regresoLotesFarmacia.foco && regresoLotesFarmacia.foco.isConnected) regresoLotesFarmacia.foco.focus({ preventScroll: true });
        window.scrollTo({ top: regresoLotesFarmacia.scroll, behavior: 'auto' });
      }
    });
  }

  function abrirBuscadorLotesFarmacia() {
    var perfil = window.FARMACIA_PERFIL || {}, consulta = $('consultaLotesFarmacia');
    if (['admin','inventario','despacho'].indexOf(perfil.rol) === -1 || !consulta) return;
    if (consulta.hidden) regresoLotesFarmacia = {
      titulo: $('tituloPanel').textContent, sub: $('subPanel').textContent,
      foco: document.activeElement, scroll: window.scrollY
    };
    $('contenidoPanel').hidden = true;
    consulta.hidden = false;
    $('accesoLotesFarmacia').hidden = true;
    $('btnBuscarLoteFarmacia').setAttribute('aria-expanded', 'true');
    $('tituloPanel').textContent = 'Búsqueda por lote';
    $('subPanel').textContent = 'Consulta el medicamento, la existencia y el vencimiento de un lote';
    var zona = $('zonaLotesFarmacia');
    if (!controladorLotesFarmacia) {
      if (window.LOTES_MEDICAMENTOS && typeof window.LOTES_MEDICAMENTOS.montarBuscador === 'function') controladorLotesFarmacia = window.LOTES_MEDICAMENTOS.montarBuscador(sb, zona);
      else zona.innerHTML = '<div class="aviso bad">No se pudo cargar la búsqueda por lote. Actualiza la página e intenta de nuevo.</div>';
    } else controladorLotesFarmacia.actualizar();
    var campo = zona.querySelector('input[type="search"]');
    if (campo) campo.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  /* Despacho puede consultar el mismo catálogo sin abrir las acciones de
     inventario. Se mantiene montada la entrega para no perder formularios. */
  function montarDespachoConCatalogo(usuario, zona) {
    zona.innerHTML =
      '<nav class="areas" aria-label="Áreas de Farmacia">' +
        '<button type="button" data-farmacia-vista="despacho">Entregar</button>' +
        '<button type="button" data-farmacia-vista="catalogo">Catálogo</button>' +
        '<button type="button" data-farmacia-vista="lotes">Buscar por lote</button>' +
        '<button type="button" data-farmacia-vista="consulta">Buscar medicamentos</button>' +
      '</nav>' +
      '<div id="zonaDespachoPersonal"></div>' +
      '<div id="zonaCatalogoPersonal" hidden></div>';
    var montado = false;
    var entrega = $('zonaDespachoPersonal'), catalogo = $('zonaCatalogoPersonal');
    if (typeof window.PANTALLA_DESPACHO === 'function') window.PANTALLA_DESPACHO(sb, entrega, usuario);
    else entrega.innerHTML = EN_OBRA;
    function ir(vista) {
      if (vista === 'lotes') { abrirBuscadorLotesFarmacia(); return; }
      var esConsulta = vista === 'consulta', esMedicamentos = vista === 'catalogo' || esConsulta;
      entrega.hidden = vista !== 'despacho'; catalogo.hidden = !esMedicamentos;
      zona.querySelectorAll('[data-farmacia-vista]').forEach(function (b) {
        var activo = b.dataset.farmaciaVista === vista;
        b.classList.toggle('on', activo);
        b.setAttribute('aria-pressed', activo ? 'true' : 'false');
      });
      $('tituloPanel').textContent = esConsulta ? 'Consulta de medicamentos' : esMedicamentos ? 'Catálogo de medicamentos' : AREAS[0].titulo;
      $('subPanel').textContent = esConsulta ? 'Busca opciones documentadas y disponibilidad' : esMedicamentos ? 'Consulta de medicamentos y existencias, sin modificarlas' : AREAS[0].sub;
      if (esMedicamentos && !montado) {
        montado = true;
        if (typeof window.PANTALLA_INVENTARIO === 'function') window.PANTALLA_INVENTARIO(sb, catalogo, vista);
        else catalogo.innerHTML = EN_OBRA;
      } else if (esMedicamentos && typeof window.INVENTARIO_SELECCIONAR === 'function') window.INVENTARIO_SELECCIONAR(vista);
    }
    zona.querySelectorAll('[data-farmacia-vista]').forEach(function (b) {
      b.addEventListener('click', function () { ir(b.dataset.farmaciaVista); });
    });
    ir('despacho');
  }

  /* ELEGIR SISTEMA (solo el administrador)
     Son dos programas distintos que comparten la misma puerta de entrada:
     la Farmacia (entregas, mercancía, administración) y el Control de
     asistencia de la Dirección de Salud. Se cambia de uno a otro desde la
     barra de arriba.

     Igual que las áreas, la asistencia se monta UNA sola vez y después se
     esconde, no se destruye: si se volviera a construir cada vez, se
     perderían los filtros y las búsquedas a medio hacer, y las respuestas
     del servidor que llegan tarde escribirían sobre una pantalla muerta. */
  var RECUERDA_SISTEMA = 'farmacia_sistema';
  var asistenciaMontada = false;
  var usuarioSistema = null;

  function irSistema(cual) {
    if (!window.FARMACIA_PERFIL || window.FARMACIA_PERFIL.rol !== 'admin') return false;
    var caja = $('selectorSistema');
    if (!caja) return false;
    var esAsis = cual === 'asistencia';
    $('vistaPanel').hidden = esAsis;
    $('vistaAsistencia').hidden = !esAsis;
    caja.querySelectorAll('[data-sistema]').forEach(function (b) {
      var suyo = b.dataset.sistema === cual;
      b.classList.toggle('on', suyo);
      b.setAttribute('aria-pressed', suyo ? 'true' : 'false');
    });
    try { sessionStorage.setItem(RECUERDA_SISTEMA, cual); } catch (e) { /* modo privado */ }

    if (esAsis && !asistenciaMontada) {
      asistenciaMontada = true;
      var z = $('contenidoAsistencia');
      if (typeof window.PANTALLA_ASISTENCIA === 'function') window.PANTALLA_ASISTENCIA(sb, z, usuarioSistema);
      else z.innerHTML = EN_OBRA;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return true;
  }

  /* Los clics se enganchan al cargar la página, no al entrar. Así el
     selector responde siempre que esté a la vista, sin depender de en qué
     orden pasaron las cosas. Mientras nadie sea admin queda escondido,
     que es lo que decide quién puede usarlo. */
  function engancharSelectorSistema() {
    var caja = $('selectorSistema');
    if (!caja) return;
    caja.querySelectorAll('[data-sistema]').forEach(function (b) {
      b.addEventListener('click', function () { irSistema(b.dataset.sistema); });
    });
  }

  /* Puerta pública, igual que FARMIR: sirve para saltar de un sistema a
     otro desde cualquier pantalla. */
  window.FARMSISTEMA = irSistema;

  function montarSelectorSistema(usuario) {
    var caja = $('selectorSistema');
    if (!caja) return;
    usuarioSistema = usuario;
    caja.hidden = false;

    /* Vuelve donde estaba, para que recargar la página no lo saque del
       sistema en el que estaba trabajando. */
    var guardado = null;
    try { guardado = sessionStorage.getItem(RECUERDA_SISTEMA); } catch (e) { guardado = null; }
    if (guardado === 'asistencia') irSistema('asistencia');
  }

  /* Mercancía para inventario, con una puerta chica a Entregar.

     No es el selector de tres pestañas del administrador: inventario
     sigue viendo solo Mercancía de entrada. Entregar se monta OCULTO
     la primera vez que hace falta -al tocar «por receta» o «para una
     operación»- y se muestra con un aviso claro de dónde está y un
     botón para volver. No se destruye al volver, se esconde: si se
       recargara, se perdería lo que se estaba anotando. */
  function montarInventarioConSalto(usuario, zona) {
    zona.innerHTML =
      '<div id="avisoVolverDespacho" class="aviso warn" hidden>' +
        '<b>Estás en Entregar</b>' +
        '<span>Aquí puedes anotar a la persona, su récipe o su operación. ' +
        'Entregarle lo que necesita lo completa quien despacha.</span>' +
      '</div>' +
      '<div class="descargas" id="cajaVolverDespacho" hidden>' +
        '<button type="button" id="btnVolverMercancia">← Volver a Mercancía</button>' +
      '</div>' +
      '<div id="zonaInventarioHome"></div>' +
      '<div id="zonaDespachoSalto" hidden></div>';

    window.PANTALLA_INVENTARIO(sb, $('zonaInventarioHome'));

    var infoDespacho = AREAS.filter(function (a) { return a.id === 'despacho'; })[0];
    var montado = false;

    /* La misma puerta que usa el administrador, pero mas chica: no hay
       tres pestañas, solo Mercancía (siempre) y Entregar (bajo pedido). */
    window.FARMIR = function (id) {
      if (id !== 'despacho' || typeof window.PANTALLA_DESPACHO !== 'function') return false;
      if (!montado) { montado = true; window.PANTALLA_DESPACHO(sb, $('zonaDespachoSalto'), usuario); }
      $('zonaInventarioHome').hidden = true;
      $('zonaDespachoSalto').hidden = false;
      $('avisoVolverDespacho').hidden = false;
      $('cajaVolverDespacho').hidden = false;
      $('tituloPanel').textContent = infoDespacho.titulo;
      $('subPanel').textContent = infoDespacho.sub;
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return true;
    };

    $('btnVolverMercancia').addEventListener('click', function () {
      $('zonaDespachoSalto').hidden = true;
      $('zonaInventarioHome').hidden = false;
      $('avisoVolverDespacho').hidden = true;
      $('cajaVolverDespacho').hidden = true;
      $('tituloPanel').textContent = PERFILES.inventario.titulo;
      $('subPanel').textContent = PERFILES.inventario.sub;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  /* El administrador entra por donde estaba la última vez, para no tener
     que volver a buscar su sitio cada vez que recarga.

     Cada área tiene su propio cajón y se monta UNA sola vez, la primera
     vez que se entra. Al cambiar de área no se borra la anterior: se
     esconde. Hay dos razones:

       1. Si se borrara, una respuesta del servidor que llegue tarde
          intentaría escribir en algo que ya no existe y reventaría la
          página. Pasó de verdad al probar esto.
       2. Lo que estabas haciendo se conserva: puedes ir a mirar la
          existencia y volver, y tu entrega a medio armar sigue ahí.
  --------------------------------------------------------------- */
  function montarAreas(usuario, zona) {
    var guardada = null;
    try { guardada = sessionStorage.getItem(RECUERDA_AREA); } catch (e) { guardada = null; }
    var actual = AREAS.filter(function (a) { return a.id === guardada; })[0] || AREAS[2];
    var montada = {};

    zona.innerHTML =
      '<div class="areas" role="tablist">' + AREAS.map(function (a) {
        return '<button type="button" role="tab" data-area="' + a.id + '">' + a.boton + '</button>';
      }).join('') + '</div>' +
      AREAS.map(function (a) {
        return '<div class="zona-area" id="zona-' + a.id + '" hidden></div>';
      }).join('');

    function ir(area) {
      actual = area;
      try { sessionStorage.setItem(RECUERDA_AREA, area.id); } catch (e) { /* modo privado */ }
      $('tituloPanel').textContent = area.titulo;
      $('subPanel').textContent = area.sub;

      zona.querySelectorAll('[data-area]').forEach(function (b) {
        var suyo = b.dataset.area === area.id;
        b.classList.toggle('on', suyo);
        b.setAttribute('aria-selected', suyo ? 'true' : 'false');
      });
      AREAS.forEach(function (a) { $('zona-' + a.id).hidden = a.id !== area.id; });

      if (!montada[area.id]) {
        montada[area.id] = true;
        var z = $('zona-' + area.id);
        if (area.hay()) area.abre(z, usuario);
        else z.innerHTML = EN_OBRA;
      }
    }

    zona.querySelectorAll('[data-area]').forEach(function (b) {
      b.addEventListener('click', function () {
        var a = AREAS.filter(function (x) { return x.id === b.dataset.area; })[0];
        if (a && a.id !== actual.id) ir(a);
      });
    });

    /* Puerta para que una pantalla mande a otra. La usa Mercancía →
       Centros para llevar al mostrador a registrar por récipe o para
       una operación. Devuelve si pudo: el que llama no debe dar por
       hecho que el área existe ni que el usuario tiene permiso. */
    window.FARMIR = function (id) {
      var a = AREAS.filter(function (x) { return x.id === id; })[0];
      if (!a || !a.hay()) return false;
      if (a.id !== actual.id) ir(a);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return true;
    };

    ir(actual);
  }

  /* ---------------------------------------------------------------
     Arranque
  --------------------------------------------------------------- */
  /* ---------------------------------------------------------------
     Modo claro y modo oscuro

     El color ya se decidio en el <head>, antes de pintar nada. Aqui solo
     se engancha el boton. El texto dice A DONDE va, no donde esta: "Modo
     claro" es lo que se consigue al pulsarlo. Es lo que espera la gente
     de un boton.
  --------------------------------------------------------------- */
  function pintarBotonTema() {
    var b = $('btnTema');
    if (!b || !window.FARMTEMA) return;
    var esOscuro = window.FARMTEMA.actual() === 'oscuro';
    var voyA = esOscuro ? 'claro' : 'oscuro';
    b.innerHTML = '<span aria-hidden="true">' + (esOscuro ? '\u2600' : '\u263D') + '</span>' +
                  '<span class="tema-txt">Modo ' + voyA + '</span>';
    b.setAttribute('aria-label', 'Ver la página en modo ' + voyA);
    b.title = 'Ver la página en modo ' + voyA;
  }

  function engancharTema() {
    var b = $('btnTema');
    if (!b || !window.FARMTEMA) return;
    pintarBotonTema();
    b.addEventListener('click', function () {
      window.FARMTEMA.poner(window.FARMTEMA.actual() === 'oscuro' ? 'claro' : 'oscuro');
      pintarBotonTema();
    });
    /* Si nadie eligio a mano y el telefono cambia solo de modo (de dia a
       de noche), el boton tiene que decir la verdad. */
    try {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var alCambiar = function () {
        if (!document.documentElement.getAttribute('data-theme')) pintarBotonTema();
      };
      if (mq.addEventListener) mq.addEventListener('change', alCambiar);
      else if (mq.addListener) mq.addListener(alCambiar);
    } catch (e) { /* navegador viejo: no pasa nada */ }
  }

  function arrancar() {
    $('pie').textContent = 'Publicado el ' +
      new Date().toLocaleDateString('es-VE', { day: 'numeric', month: 'long', year: 'numeric' });

    engancharTema();
    engancharSelectorSistema();
    $('formAcceso').addEventListener('submit', entrar);
    $('recargarAcceso').addEventListener('click', function () {
      if (almacenamientoSesion) almacenamientoSesion.limpiar();
      else { try { sessionStorage.removeItem('farmacia_sesion_pestana_v1'); } catch (e) { /* almacenamiento bloqueado */ } }
      var destino = new URL(location.href);
      destino.searchParams.set('recargar', Date.now().toString());
      location.replace(destino.href);
    });
    $('btnSalir').addEventListener('click', salir);

    if (!window.CONFIG || !window.CONFIG.listo()) {
      $('avisoPreparacion').hidden = false;
      $('btnEntrar').disabled = true;
      return;
    }
    /* La biblioteca de Supabase se carga aparte y tarda. Hasta que llegue,
       el botón queda apagado: si no, quien escribe rápido o tiene mal
       internet pulsa Entrar antes de tiempo y recibe un mensaje que parece
       que el sistema está roto, cuando en realidad solo estaba cargando. */
    var boton = $('btnEntrar');
    var textoBoton = boton.textContent;
    boton.disabled = true;
    boton.textContent = 'Conectando…';

    var s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js';
    s.onload = function () {
      try {
        if (iniciarSupabase()) {
          boton.disabled = false;
          boton.textContent = textoBoton;
          cargarSesion().catch(falloDeAcceso);
        } else {
          boton.textContent = textoBoton;
          mostrarError('No se pudo preparar la conexión. Pulsa Volver a cargar el acceso.');
        }
      } catch (e) {
        boton.textContent = textoBoton;
        falloDeAcceso(e);
      }
    };
    s.onerror = function () {
      boton.textContent = textoBoton;
      mostrarError('No se pudo cargar la conexión. Revisa tu internet y recarga la página.');
    };
    document.head.appendChild(s);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', arrancar);
  } else {
    arrancar();
  }
})();
