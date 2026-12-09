const pantalla = document.body.dataset.pantallaGestion;
const estado = document.getElementById('estado-gestion');
const resultado = document.getElementById('resultado-gestion');
const pesos = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP' });
const pago = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', transferencia: 'Transferencia' };

for (const enlace of document.querySelectorAll('.tiene-submenu > a')) {
    const submenu = enlace.parentElement.querySelector('.submenu');
    const abierto = Boolean(submenu.querySelector('[aria-current="page"]'));
    submenu.classList.toggle('mostrar', abierto);
    enlace.setAttribute('aria-expanded', abierto);
    enlace.addEventListener('click', evento => {
        evento.preventDefault();
        enlace.setAttribute('aria-expanded', submenu.classList.toggle('mostrar'));
    });
}

async function consultar(url) {
    const respuesta = await fetch(url, { headers: { Accept: 'application/json' } });
    if (respuesta.status === 401) {
        window.location.assign('/auth/login');
        throw new Error('Inicia sesión para continuar.');
    }
    const datos = await respuesta.json();
    if (!respuesta.ok || datos.success === false || datos.exito === false) {
        throw new Error(respuesta.status === 400 ? datos.message : 'No se pudo cargar la información. Intenta de nuevo.');
    }
    return datos;
}

function indicadores(contenedor, valores) {
    contenedor.replaceChildren(...valores.map(([etiqueta, valor]) => {
        const grupo = document.createElement('div');
        const titulo = document.createElement('dt');
        const cifra = document.createElement('dd');
        titulo.textContent = etiqueta;
        cifra.textContent = valor ?? '—';
        grupo.append(titulo, cifra);
        return grupo;
    }));
}

function filas(datos, columnas, vacio) {
    const cuerpo = document.getElementById('filas-reporte');
    cuerpo.replaceChildren();
    if (!datos.length) {
        const celda = cuerpo.insertRow().insertCell();
        celda.colSpan = columnas;
        celda.textContent = vacio;
        return;
    }
    for (const valores of datos) {
        const fila = cuerpo.insertRow();
        for (const valor of valores) fila.insertCell().textContent = valor;
    }
}

async function cargar(operacion, boton) {
    if (boton) boton.disabled = true;
    resultado.hidden = true;
    estado.textContent = 'Cargando…';
    try {
        await operacion();
        resultado.hidden = false;
        estado.textContent = '';
    } catch (error) {
        estado.textContent = error instanceof SyntaxError ? 'No se pudo cargar la información. Intenta de nuevo.' : error.message;
    } finally {
        if (boton) boton.disabled = false;
    }
}

if (pantalla === 'reporte-ventas') {
    const form = document.getElementById('filtros-reporte');
    const boton = form.querySelector('button');
    const hoy = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    form.elements.desde.value = `${hoy.slice(0, 7)}-01`;
    form.elements.hasta.value = hoy;
    const cargarVentas = () => cargar(async () => {
        const parametros = new URLSearchParams(new FormData(form));
        const { reporte } = await consultar(`/api/ventas/reportes/resumen?${parametros}`);
        const { resumen } = reporte;
        indicadores(document.getElementById('indicadores'), [
            ['Ventas completadas', resumen.total_ventas], ['Importe total', pesos.format(resumen.total_monto)],
            ['Venta promedio', pesos.format(resumen.promedio_venta)],
        ]);
        const hayVentas = reporte.datos.length > 0;
        document.getElementById('reporte-sin-ventas').hidden = hayVentas;
        document.getElementById('detalle-reporte-ventas').hidden = !hayVentas;
        if (!hayVentas) return;
        filas(reporte.datos.map(fila => [fila.fecha, fila.cantidad_ventas, pesos.format(fila.monto_total), pesos.format(fila.promedio)]),
            4, 'No hay ventas completadas en este intervalo.');
        const metodos = Object.entries(resumen.ventas_por_metodo).map(([metodo, cantidad]) => [pago[metodo] || metodo, cantidad]);
        indicadores(document.getElementById('metodos-reporte'), metodos.length ? metodos : [['Ventas por método', 'Sin ventas']]);
    }, boton);
    form.addEventListener('submit', evento => {
        evento.preventDefault();
        cargarVentas();
    });
    cargarVentas();
} else if (pantalla === 'reporte-inventario') {
    const boton = document.getElementById('actualizar-inventario');
    const cargarInventario = () => cargar(async () => {
        const [{ estadisticas }, { data }] = await Promise.all([
            consultar('/api/productos/estadisticas'), consultar('/api/productos/stock-bajo'),
        ]);
        indicadores(document.getElementById('indicadores'), [
            ['Productos', estadisticas.total_productos], ['Con existencias', estadisticas.productos_con_stock],
            ['En nivel de reposición', data.length], ['Valor del inventario', pesos.format(estadisticas.valor_total_inventario)],
        ]);
        filas(data.map(producto => [producto.codigo, producto.nombre, producto.categoria, producto.stock, producto.stockMinimo]),
            5, 'No hay productos en nivel de reposición.');
    }, boton);
    boton.addEventListener('click', cargarInventario);
    cargarInventario();
} else {
    cargar(async () => {
        const { usuario } = await consultar('/auth/usuario-info');
        indicadores(resultado, [
            ['Nombre', usuario.nombre_completo], ['Usuario', usuario.nombre_usuario],
            ['Correo', usuario.email], ['Rol', usuario.cargo],
        ]);
    });
}
