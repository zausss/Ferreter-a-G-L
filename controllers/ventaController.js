const { pool } = require('../config/database');
const FacturaController = require('./facturaController');

class VentaController {
    // Estadísticas para el dashboard (ventas del día)
    static async obtenerEstadisticasDashboard(req, res) {
        try {
            // Nota: algunas instalaciones guardan el detalle en `detalle_ventas` y otras sólo en JSON
            // dentro de `ventas.observaciones`. Para no dejar el contador en 0, calculamos:
            //  - vendidos_por_detalle: SUM(dv.cantidad)
            //  - vendidos_por_json:    SUM(cantidades dentro de observaciones.productos)
            // y tomamos la suma.
            const query = `
                WITH ventas_hoy AS (
                    SELECT v.id, v.total, v.fecha_venta, v.observaciones
                    FROM ventas v
                    WHERE v.fecha_venta::date = CURRENT_DATE
                ),
                por_detalle AS (
                    SELECT COALESCE(SUM(dv.cantidad), 0) AS vendidos_por_detalle
                    FROM ventas_hoy v
                    LEFT JOIN detalle_ventas dv ON dv.venta_id = v.id
                ),
                por_json AS (
                    SELECT COALESCE(SUM(
                        COALESCE((p->>'cantidad')::int, 0)
                    ), 0) AS vendidos_por_json
                    FROM ventas_hoy v
                    LEFT JOIN LATERAL (
                        SELECT (v.observaciones::jsonb->'productos') AS productos
                    ) o ON true
                    LEFT JOIN LATERAL jsonb_array_elements(
                        COALESCE(o.productos, '[]'::jsonb)
                    ) p ON true
                )
                SELECT
                    COALESCE((SELECT SUM(total) FROM ventas_hoy), 0) AS ventas_hoy,
                    COALESCE((SELECT COUNT(*) FROM ventas_hoy), 0) AS total_ventas,
                    (SELECT vendidos_por_detalle FROM por_detalle) + (SELECT vendidos_por_json FROM por_json) AS productos_vendidos;
            `;

            const result = await pool.query(query);
            const row = result.rows?.[0] || {};

            res.json({
                exito: true,
                estadisticas: {
                    ventas_hoy: parseFloat(row.ventas_hoy) || 0,
                    total_ventas: parseInt(row.total_ventas) || 0,
                    productos_vendidos: parseInt(row.productos_vendidos) || 0
                }
            });
        } catch (error) {
            console.error('Error obteniendo estadísticas de ventas:', error);
            res.status(500).json({
                exito: false,
                mensaje: 'Error interno del servidor'
            });
        }
    }

    // Buscar productos para la venta
    static async buscarProductos(req, res) {
        try {
            const { q } = req.query;
            
            if (!q || q.length < 2) {
                return res.status(400).json({ 
                    success: false, 
                    message: 'El término de búsqueda debe tener al menos 2 caracteres' 
                });
            }
            
            console.log(`🔍 Buscando productos con término: "${q}"`);
            
            const query = `
                SELECT 
                    id,
                    codigo_producto,
                    nombre,
                    precio_venta,
                    stock_actual
                FROM productos 
                WHERE nombre ILIKE $1
                AND stock_actual > 0 
                AND activo = true
                ORDER BY nombre
                LIMIT 10
            `;
            
            const result = await pool.query(query, [`%${q}%`]);
            
            const productos = result.rows.map(p => ({
                id: p.id,
                codigo: p.codigo_producto,
                nombre: p.nombre,
                precio: parseFloat(p.precio_venta),
                stock: p.stock_actual
            }));
            
            console.log(`✅ Encontrados ${productos.length} productos`);
            res.json(productos);
            
        } catch (error) {
            console.error('Error buscando productos:', error);
            res.status(500).json({ 
                success: false, 
                message: 'Error al buscar productos' 
            });
        }
    }

    // Buscar clientes para autocompletado en ventas
    static async buscarClientes(req, res) {
        try {
            const { q } = req.query;
            
            if (!q || q.length < 2) {
                return res.status(400).json({ 
                    success: false, 
                    message: 'El término de búsqueda debe tener al menos 2 caracteres' 
                });
            }
            
            console.log(`🔍 Buscando clientes con término: "${q}"`);
            
            const query = `
                SELECT 
                    id,
                    codigo_cliente,
                    numero_documento,
                    nombres,
                    apellidos,
                    telefono,
                    email,
                    activo
                FROM clientes 
                WHERE (nombres ILIKE $1 OR apellidos ILIKE $1 OR numero_documento ILIKE $1)
                AND activo = true
                ORDER BY nombres, apellidos
                LIMIT 10
            `;
            
            const result = await pool.query(query, [`%${q}%`]);
            
            const clientes = result.rows.map(c => ({
                id: c.id,
                codigo: c.codigo_cliente,
                documento: c.numero_documento,
                nombre: `${c.nombres} ${c.apellidos || ''}`.trim(),
                nombres: c.nombres,
                apellidos: c.apellidos,
                telefono: c.telefono,
                email: c.email
            }));
            
            console.log(`✅ Encontrados ${clientes.length} clientes`);
            res.json({ success: true, clientes });
            
        } catch (error) {
            console.error('Error buscando clientes:', error);
            res.status(500).json({ 
                success: false, 
                message: 'Error al buscar clientes' 
            });
        }
    }

    // Obtener estadísticas de un cliente
    static async obtenerEstadisticasCliente(req, res) {
        try {
            const { id } = req.params;
            
            console.log(`📊 Obteniendo estadísticas del cliente ID: ${id}`);
            
            // Obtener información básica del cliente
            const clienteQuery = `
                SELECT nombres, apellidos, numero_documento, telefono, email
                FROM clientes 
                WHERE id = $1 AND activo = true
            `;
            
            const clienteResult = await pool.query(clienteQuery, [id]);
            
            if (clienteResult.rows.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: 'Cliente no encontrado'
                });
            }
            
            const cliente = clienteResult.rows[0];
            
            // Obtener estadísticas de ventas
            const statsQuery = `
                SELECT 
                    COUNT(*) as total_compras,
                    COALESCE(SUM(total), 0) as monto_total,
                    MAX(fecha_venta) as ultima_compra
                FROM ventas 
                WHERE cliente_id = $1
            `;
            
            const statsResult = await pool.query(statsQuery, [id]);
            const stats = statsResult.rows[0];
            
            res.json({
                success: true,
                cliente: {
                    ...cliente,
                    nombre_completo: `${cliente.nombres} ${cliente.apellidos || ''}`.trim()
                },
                estadisticas: {
                    total_compras: parseInt(stats.total_compras) || 0,
                    monto_total: parseFloat(stats.monto_total) || 0,
                    ultima_compra: stats.ultima_compra || null
                }
            });
            
        } catch (error) {
            console.error('Error obteniendo estadísticas del cliente:', error);
            res.status(500).json({
                success: false,
                message: 'Error al obtener estadísticas del cliente'
            });
        }
    }
    
    // Procesar una nueva venta (versión robusta)
    static async crearVenta(req, res) {
        console.log('🛒 Iniciando proceso de venta...');
        let client = null;
        
        try {
            const { cliente, productos, tipo_pago, montoRecibido, subtotal, iva, total } = req.body;
            const metodoPago = tipo_pago; // Mantener compatibilidad con el resto del código
            const usuarioId = req.usuario?.id || 1; // Fallback si no hay usuario
            
            console.log('📋 Datos recibidos:', {
                cliente: cliente?.nombre,
                productos: productos?.length,
                metodoPago,
                total
            });
            
            // Validaciones básicas
            if (!productos || productos.length === 0) {
                console.log('❌ No hay productos');
                return res.status(400).json({ 
                    success: false, 
                    message: 'Debe agregar al menos un producto a la venta' 
                });
            }
            
            if (!cliente || !cliente.nombre) {
                console.log('❌ Falta información del cliente');
                return res.status(400).json({ 
                    success: false, 
                    message: 'Información del cliente requerida' 
                });
            }
            
            if (!total || total <= 0) {
                console.log('❌ Total inválido');
                return res.status(400).json({ 
                    success: false, 
                    message: 'Total de venta inválido' 
                });
            }
            
            // Obtener conexión del pool
            client = await pool.connect();
            console.log('✅ Conexión a base de datos obtenida');
            
            // Iniciar transacción
            await client.query('BEGIN');
            console.log('🔄 Transacción iniciada');
            
            // Verificar stock de productos de forma optimizada (una sola consulta)
            console.log('📦 Verificando stock...');
            const productIds = productos.map(p => p.id);
            const stockQuery = `
                SELECT id, nombre, stock_actual 
                FROM productos 
                WHERE id = ANY($1)
            `;
            const stockResult = await client.query(stockQuery, [productIds]);
            
            // Verificar que todos los productos existen y tienen stock suficiente
            const stockMap = {};
            stockResult.rows.forEach(row => {
                stockMap[row.id] = {
                    nombre: row.nombre,
                    stock: parseInt(row.stock_actual)
                };
            });
            
            for (const item of productos) {
                const stockInfo = stockMap[item.id];
                
                if (!stockInfo) {
                    throw new Error(`Producto con ID ${item.id} no encontrado`);
                }
                
                const cantidadSolicitada = parseInt(item.cantidad);
                if (stockInfo.stock < cantidadSolicitada) {
                    throw new Error(`Stock insuficiente para ${stockInfo.nombre}. Disponible: ${stockInfo.stock}, solicitado: ${cantidadSolicitada}`);
                }
            }
            
            console.log('✅ Stock verificado para todos los productos');
            
            // Generar número de factura simple y seguro
            const numeroFactura = await VentaController.generarNumeroFacturaSeguro();
            console.log(`📄 Número de factura generado: ${numeroFactura}`);
            
            // Preparar observaciones con todos los datos del cliente y productos
            const observaciones = JSON.stringify({
                cliente: {
                    documento: cliente.documento || null,
                    nombre: cliente.nombre,
                    telefono: cliente.telefono || null,
                    tipo: cliente.tipo || 'consumidor_final'
                },
                pago: {
                    metodo: metodoPago,
                    monto_recibido: montoRecibido || total,
                    cambio: metodoPago === 'efectivo' ? ((montoRecibido || total) - total) : 0
                },
                productos: productos.map(p => ({
                    id: p.id,
                    nombre: p.nombre,
                    cantidad: p.cantidad,
                    precio: p.precio,
                    subtotal: p.cantidad * p.precio
                }))
            });
            
            // Insertar venta principal - solo campos que sabemos que existen
            console.log('💾 Creando registro de venta...');
            const ventaQuery = `
                INSERT INTO ventas (
                    numero_factura, 
                    usuario_id, 
                    subtotal, 
                    iva, 
                    total, 
                    metodo_pago, 
                    estado, 
                    observaciones, 
                    fecha_venta
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
                RETURNING *
            `;
            
            const ventaResult = await client.query(ventaQuery, [
                numeroFactura,
                usuarioId,
                subtotal || (total - (iva || 0)),
                iva || 0,
                total,
                metodoPago || 'efectivo',
                'completada',
                observaciones
            ]);
            
            const venta = ventaResult.rows[0];
            console.log(`✅ Venta creada con ID: ${venta.id}`);
            
            // Actualizar stock de productos de forma optimizada
            console.log('📦 Actualizando stock...');
            
            // Crear consulta para actualizar múltiples productos de una vez
            const updateCases = productos.map((item, index) => 
                `WHEN id = $${index * 2 + 1} THEN stock_actual - $${index * 2 + 2}`
            ).join(' ');
            
            const updateValues = productos.flatMap(item => [item.id, item.cantidad]);
            const productIdsForUpdate = productos.map(p => p.id);
            
            const updateStockQuery = `
                UPDATE productos 
                SET stock_actual = CASE 
                    ${updateCases}
                    ELSE stock_actual 
                END
                WHERE id = ANY($${updateValues.length + 1})
                RETURNING id, stock_actual, nombre
            `;
            
            const updateParams = [...updateValues, productIdsForUpdate];
            const updateResult = await client.query(updateStockQuery, updateParams);
            
            // Verificar que se actualizaron todos los productos
            if (updateResult.rows.length !== productos.length) {
                throw new Error('Error: No se pudieron actualizar todos los productos');
            }
            
            console.log(`✅ Stock actualizado para ${updateResult.rows.length} productos`);
            
            // Confirmar transacción
            await client.query('COMMIT');
            console.log('✅ Transacción confirmada');
            
            // Respuesta exitosa inmediata (sin esperar factura)
            const respuesta = {
                success: true,
                message: 'Venta procesada exitosamente',
                venta: {
                    id: venta.id,
                    numero_factura: venta.numero_factura,
                    fecha_venta: venta.fecha_venta,
                    total: venta.total,
                    metodo_pago: venta.metodo_pago,
                    estado: venta.estado
                },
                numeroVenta: numeroFactura,
                numeroFactura: numeroFactura
            };
            
            console.log('🎉 Venta procesada exitosamente');
            res.status(201).json(respuesta);
            
            // Crear factura en background (no bloquear respuesta)
            setImmediate(async () => {
                try {
                    console.log('📄 Creando factura en background...');
                    await FacturaController.crearFacturaDesdeVenta({
                        cliente: cliente,
                        productos: productos,
                        metodoPago: metodoPago,
                        montoRecibido: montoRecibido,
                        subtotal: subtotal || (total - (iva || 0)),
                        iva: iva || 0,
                        total: total
                    }, venta.id);
                    console.log('📄 Factura creada en background exitosamente');
                } catch (facturaError) {
                    console.error('⚠️ Error creando factura en background:', facturaError.message);
                }
            });
            
        } catch (error) {
            // Manejar cualquier error
            if (client) {
                try {
                    await client.query('ROLLBACK');
                    console.log('🔄 Transacción revertida');
                } catch (rollbackError) {
                    console.error('❌ Error en rollback:', rollbackError.message);
                }
            }
            
            console.error('❌ Error en crearVenta:', error.message);
            console.error('Stack:', error.stack);
            
            res.status(500).json({ 
                success: false, 
                message: 'Error procesando la venta. Intente nuevamente.' 
            });
            
        } finally {
            // Liberar conexión
            if (client) {
                try {
                    client.release();
                    console.log('🔌 Conexión liberada');
                } catch (releaseError) {
                    console.error('❌ Error liberando conexión:', releaseError.message);
                }
            }
        }
    }
    
    // Método auxiliar para generar números de factura seguros
    static async generarNumeroFacturaSeguro() {
        try {
            const fecha = new Date();
            const año = fecha.getFullYear();
            const mes = String(fecha.getMonth() + 1).padStart(2, '0');
            const dia = String(fecha.getDate()).padStart(2, '0');
            
            // Buscar el último número del día
            const query = `
                SELECT numero_factura 
                FROM ventas 
                WHERE numero_factura LIKE $1
                ORDER BY id DESC 
                LIMIT 1
            `;
            
            const prefijo = `${año}${mes}${dia}`;
            const result = await pool.query(query, [`${prefijo}%`]);
            
            let siguienteNumero = 1;
            
            if (result.rows.length > 0) {
                const ultimoNumero = result.rows[0].numero_factura;
                const match = ultimoNumero.match(/\d{8}-(\d+)$/);
                if (match) {
                    siguienteNumero = parseInt(match[1]) + 1;
                }
            }
            
            return `${prefijo}-${String(siguienteNumero).padStart(6, '0')}`;
            
        } catch (error) {
            console.error('Error generando número de factura:', error.message);
            // Fallback: usar timestamp
            return `F-${Date.now()}`;
        }
    }

    // Método original (respaldo)
    static async crearVentaOriginal(req, res) {
        const client = await pool.connect();
        
        try {
            const { cliente, productos, metodoPago, montoRecibido, subtotal, iva, total } = req.body;
            const usuarioId = req.usuario.id;
            
            // Validaciones
            if (!productos || productos.length === 0) {
                return res.status(400).json({ 
                    success: false, 
                    message: 'Debe agregar al menos un producto a la venta' 
                });
            }
            
            if (!cliente || !cliente.nombre) {
                return res.status(400).json({ 
                    success: false, 
                    message: 'Información del cliente requerida' 
                });
            }
            
            // Iniciar transacción
            await client.query('BEGIN');
            
            // Verificar stock de productos
            for (const item of productos) {
                const stockQuery = 'SELECT stock_actual as stock FROM productos WHERE id = $1';
                const stockResult = await client.query(stockQuery, [item.id]);
                
                if (stockResult.rows.length === 0) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ 
                        success: false, 
                        message: `Producto con ID ${item.id} no encontrado` 
                    });
                }
                
                if (stockResult.rows[0].stock < item.cantidad) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ 
                        success: false, 
                        message: `Stock insuficiente para el producto con ID ${item.id}` 
                    });
                }
            }
            
            // Generar número de venta
            const numeroVenta = await this.generarNumeroVenta();
            
            // Buscar o crear cliente si se proporciona documento
            let clienteId = null;
            
            if (cliente.documento && cliente.tipo === 'registrado') {
                try {
                    // Buscar cliente existente
                    const buscarClienteQuery = 'SELECT id FROM clientes WHERE documento = $1';
                    const clienteExistente = await client.query(buscarClienteQuery, [cliente.documento]);
                    
                    if (clienteExistente.rows.length > 0) {
                        clienteId = clienteExistente.rows[0].id;
                    } else {
                        // Crear nuevo cliente
                        const crearClienteQuery = `
                            INSERT INTO clientes (documento, nombre, telefono, tipo_cliente)
                            VALUES ($1, $2, $3, $4)
                        RETURNING id
                    `;
                    const nuevoCliente = await client.query(crearClienteQuery, [
                        cliente.documento,
                        cliente.nombre,
                        cliente.telefono || null,
                        'registrado'
                    ]);
                    clienteId = nuevoCliente.rows[0].id;
                }
                } catch (clienteError) {
                    // La tabla clientes no existe, continuar sin cliente_id
                    console.log('Tabla clientes no existe, continuando sin registro de cliente');
                    clienteId = null;
                }
            }
            
            // Crear la venta usando tu estructura existente
            const ventaQuery = `
                INSERT INTO ventas (
                    numero_factura, usuario_id, cliente_id, subtotal, iva, total, 
                    metodo_pago, estado, observaciones, fecha_venta
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
                RETURNING *
            `;
            
            const observaciones = JSON.stringify({
                cliente_documento: cliente.documento || null,
                cliente_nombre: cliente.nombre,
                cliente_telefono: cliente.telefono || null,
                cliente_tipo: cliente.tipo || 'consumidor_final',
                monto_recibido: montoRecibido,
                cambio: metodoPago === 'efectivo' ? (montoRecibido - total) : null
            });
            
            const ventaValues = [
                numeroVenta, // Usar numero_factura
                usuarioId,
                clienteId, // null para consumidor final
                subtotal,
                iva,
                total,
                metodoPago,
                'Completada', // Tu tabla usa 'Completada'
                observaciones // Guardar info del cliente en observaciones
            ];
            
            const ventaResult = await client.query(ventaQuery, ventaValues);
            const venta = ventaResult.rows[0];
            
            // Crear los detalles de venta y actualizar stock
            const detallesVenta = [];
            
            for (const item of productos) {
                // Insertar detalle de venta (si la tabla existe)
                try {
                    const detalleQuery = `
                        INSERT INTO detalle_ventas (
                            venta_id, producto_id, cantidad, precio_unitario, subtotal
                        ) VALUES ($1, $2, $3, $4, $5)
                        RETURNING *, (SELECT codigo_producto FROM productos WHERE id = $2) as codigo,
                                     (SELECT nombre FROM productos WHERE id = $2) as nombre
                    `;
                    
                    const detalleResult = await client.query(detalleQuery, [
                        venta.id,
                        item.id,
                        item.cantidad,
                        item.precio,
                        item.cantidad * item.precio
                    ]);
                    
                    detallesVenta.push(detalleResult.rows[0]);
                } catch (detalleError) {
                    console.log('Tabla detalle_ventas no existe, guardando en JSON de venta');
                }
                
                // Actualizar stock del producto
                const stockUpdateQuery = 'UPDATE productos SET stock_actual = stock_actual - $1 WHERE id = $2';
                await client.query(stockUpdateQuery, [item.cantidad, item.id]);
                
                // Registrar movimiento de inventario
                try {
                    const movimientoQuery = `
                        INSERT INTO movimientos (
                            producto_id, tipo_movimiento, cantidad, motivo, usuario_id, fecha_movimiento
                        ) VALUES ($1, $2, $3, $4, $5, NOW())
                    `;
                    
                    await client.query(movimientoQuery, [
                        item.id,
                        'salida',
                        item.cantidad,
                        `Venta ${numeroVenta}`,
                        usuarioId
                    ]);
                } catch (movError) {
                    console.error('Error al registrar movimiento:', movError);
                }
            }
            
            // Confirmar transacción
            await client.query('COMMIT');
            
            res.status(201).json({
                success: true,
                message: 'Venta procesada exitosamente',
                venta: {
                    ...venta,
                    detalles: detallesVenta
                },
                numeroVenta: numeroVenta
            });
            
        } catch (error) {
            // Revertir transacción en caso de error
            await client.query('ROLLBACK');
            console.error('Error en crearVenta:', error);
            res.status(500).json({ 
                success: false, 
                message: 'Error interno del servidor' 
            });
        } finally {
            client.release();
        }
    }
    
    // Obtener historial de ventas
    static async obtenerVentas(req, res) {
        try {
            console.log('🔍 Iniciando obtenerVentas...');
            
            const { page = 1, limit = 20, desde, hasta } = req.query;
            const offset = (page - 1) * limit;
            
            // Consulta con las columnas REALES de la tabla ventas
            const ventasQuery = `
                SELECT id, numero_factura, cliente_id, usuario_id, fecha_venta, 
                       subtotal, descuento, iva, total, metodo_pago, estado, 
                       observaciones, fecha_creacion
                FROM ventas
                ORDER BY fecha_venta DESC
                LIMIT $1 OFFSET $2
            `;
            
            const countQuery = `SELECT COUNT(*) as total FROM ventas`;
            
            console.log('📝 Ejecutando consultas...');
            const [ventasResult, countResult] = await Promise.all([
                pool.query(ventasQuery, [limit, offset]),
                pool.query(countQuery)
            ]);
            
            const ventas = ventasResult.rows;
            const total = parseInt(countResult.rows[0].total);
            
            console.log(`✅ Obtenidas ${ventas.length} ventas de ${total} total`);
            
            // Procesar datos de cada venta
            for (const venta of ventas) {
                // Inicializar valores por defecto para el display
                venta.cliente_documento = 'N/A';
                venta.cliente_nombre = 'Cliente General';
                venta.cliente_telefono = 'N/A';
                venta.monto_recibido = null;
                venta.cambio = null;

                // Extraer información del cliente desde observaciones (JSON)
                if (venta.observaciones) {
                    try {
                        const observaciones = JSON.parse(venta.observaciones);
                        
                        // Información del cliente
                        if (observaciones.cliente) {
                            venta.cliente_documento = observaciones.cliente.documento || 'N/A';
                            venta.cliente_nombre = observaciones.cliente.nombre || 'Cliente General';
                            venta.cliente_telefono = observaciones.cliente.telefono || 'N/A';
                        }
                        
                        // Información del pago
                        if (observaciones.pago) {
                            venta.monto_recibido = observaciones.pago.monto_recibido;
                            venta.cambio = observaciones.pago.cambio;
                        }
                        
                    } catch (e) {
                        console.log('⚠️ Error parseando observaciones para venta ID:', venta.id, e.message);
                    }
                }

                // Para compatibilidad, asignar numero_venta = numero_factura
                venta.numero_venta = venta.numero_factura;
                
                // Obtener detalles de la venta
                try {
                    const detalleQuery = `
                        SELECT dv.*, p.codigo_producto as codigo, p.nombre
                        FROM detalle_ventas dv
                        JOIN productos p ON dv.producto_id = p.id
                        WHERE dv.venta_id = $1
                    `;
                    const detalleResult = await pool.query(detalleQuery, [venta.id]);
                    venta.detalle_ventas = detalleResult.rows;
                } catch (error) {
                    venta.detalle_ventas = [];
                }
            }
            
            res.json({
                success: true,
                ventas: ventas,
                pagination: {
                    page: parseInt(page),
                    limit: parseInt(limit),
                    total: total,
                    totalPages: Math.ceil(total / limit)
                }
            });
            
        } catch (error) {
            console.error('Error en obtenerVentas:', error);
            res.status(500).json({ 
                success: false, 
                message: 'Error interno del servidor' 
            });
        }
    }
    
    // Obtener detalles de una venta específica
    static async obtenerVentaPorId(req, res) {
        try {
            const { id } = req.params;
            console.log(`🔍 Buscando venta con ID: ${id}`);
            
            // Obtener información de la venta (usando estructura real)
            const ventaQuery = `
                SELECT id, numero_factura, cliente_id, usuario_id, fecha_venta, 
                       subtotal, descuento, iva, total, metodo_pago, estado, 
                       observaciones, fecha_creacion
                FROM ventas 
                WHERE id = $1
            `;
            
            const ventaResult = await pool.query(ventaQuery, [id]);
            
            if (ventaResult.rows.length === 0) {
                return res.status(404).json({ 
                    success: false, 
                    message: 'Venta no encontrada' 
                });
            }
            
            const venta = ventaResult.rows[0];
            
            // Inicializar valores por defecto
            venta.cliente_documento = 'N/A';
            venta.cliente_nombre = 'Cliente General';
            venta.cliente_telefono = 'N/A';
            venta.monto_recibido = null;
            venta.cambio = null;
            venta.usuario_nombre = 'Usuario';
            
            // Extraer datos del cliente y pago desde observaciones (JSON)
            if (venta.observaciones) {
                try {
                    const observaciones = JSON.parse(venta.observaciones);
                    console.log('📋 Observaciones parseadas:', observaciones);
                    
                    // Información del cliente
                    if (observaciones.cliente) {
                        venta.cliente_documento = observaciones.cliente.documento || 'N/A';
                        venta.cliente_nombre = observaciones.cliente.nombre || 'Cliente General';
                        venta.cliente_telefono = observaciones.cliente.telefono || 'N/A';
                    }
                    
                    // Información del pago
                    if (observaciones.pago) {
                        venta.monto_recibido = observaciones.pago.monto_recibido;
                        venta.cambio = observaciones.pago.cambio;
                    }
                    
                } catch (e) {
                    console.log('⚠️ Error parseando observaciones:', e.message);
                }
            }
            
            // Para compatibilidad con el frontend
            venta.numero_venta = venta.numero_factura;
            
            // Obtener detalles de la venta (productos)
            try {
                const detalleQuery = `
                    SELECT dv.*, p.codigo_producto as codigo, p.nombre, 'unidad' as unidad_medida
                    FROM detalle_ventas dv
                    JOIN productos p ON dv.producto_id = p.id
                    WHERE dv.venta_id = $1
                `;
                const detalleResult = await pool.query(detalleQuery, [id]);
                venta.detalle_ventas = detalleResult.rows;
                
                console.log(`📦 Productos desde detalle_ventas: ${detalleResult.rows.length}`);
                
                // Si no hay productos en detalle_ventas, buscar en observaciones
                if (detalleResult.rows.length === 0 && venta.observaciones) {
                    try {
                        const observaciones = JSON.parse(venta.observaciones);
                        if (observaciones.productos && Array.isArray(observaciones.productos)) {
                            venta.detalle_ventas = observaciones.productos.map((producto, index) => ({
                                id: index + 1,
                                producto_id: producto.id || index + 1,
                                cantidad: producto.cantidad,
                                precio_unitario: producto.precio,
                                subtotal: producto.subtotal || (producto.cantidad * producto.precio),
                                codigo: producto.codigo || producto.id,
                                nombre: producto.nombre,
                                unidad_medida: 'unidad'
                            }));
                            console.log(`📦 Productos desde observaciones: ${venta.detalle_ventas.length}`);
                        }
                    } catch (e) {
                        console.log('⚠️ Error extrayendo productos de observaciones:', e.message);
                    }
                }
                
            } catch (error) {
                console.log('⚠️ Error obteniendo detalles:', error.message);
                venta.detalle_ventas = [];
            }
            
            res.json({
                success: true,
                venta
            });
            
        } catch (error) {
            console.error('Error en obtenerVentaPorId:', error);
            res.status(500).json({ 
                success: false, 
                message: 'Error interno del servidor' 
            });
        }
    }
    
    // Buscar cliente por documento
    static async buscarCliente(req, res) {
        try {
            const { documento } = req.params;
            
            // Intentar buscar en tabla clientes si existe
            try {
                const clienteQuery = 'SELECT * FROM clientes WHERE documento = $1';
                const clienteResult = await pool.query(clienteQuery, [documento]);
                
                if (clienteResult.rows.length > 0) {
                    return res.json(clienteResult.rows[0]);
                }
            } catch (error) {
                // La tabla clientes no existe, buscar en ventas previas
                console.log('Tabla clientes no existe, buscando en historial de ventas');
            }
            
            // Como la tabla clientes no existe, buscar solo en el historial de ventas (observaciones)
            const ventaQuery = `
                SELECT observaciones
                FROM ventas
                WHERE observaciones LIKE $1
                ORDER BY fecha_venta DESC 
                LIMIT 1
            `;
            
            const ventaResult = await pool.query(ventaQuery, [`%"cliente_documento":"${documento}"%`]);
                
            if (ventaResult.rows.length > 0) {
                const venta = ventaResult.rows[0];
                
                if (venta.observaciones) {
                    // Cliente guardado en observaciones de ventas anteriores
                    try {
                        const observaciones = JSON.parse(venta.observaciones);
                        if (observaciones.cliente_documento === documento) {
                            return res.json({
                                documento: observaciones.cliente_documento,
                                nombre: observaciones.cliente_nombre || 'Cliente',
                                telefono: observaciones.cliente_telefono || ''
                            });
                        }
                    } catch (e) {
                        // Error parseando observaciones, continuar
                        console.log('Error parseando observaciones:', e.message);
                    }
                }
            }
            
            // Cliente no encontrado
            return res.status(404).json({ 
                success: false, 
                message: 'Cliente no encontrado' 
            });
            
        } catch (error) {
            console.error('Error en buscarCliente:', error);
            res.status(500).json({ 
                success: false, 
                message: 'Error interno del servidor' 
            });
        }
    }
    
    // Reportes de ventas
    static async reporteVentas(req, res) {
        try {
            const { desde, hasta, agrupado_por = 'dia' } = req.query;
            const fechaValida = fecha => typeof fecha === 'string' &&
                /^\d{4}-\d{2}-\d{2}$/.test(fecha) &&
                !fecha.startsWith('0000') &&
                !Number.isNaN(Date.parse(fecha)) &&
                new Date(fecha).toISOString().slice(0, 10) === fecha;
            if ((desde !== undefined && !fechaValida(desde)) ||
                (hasta !== undefined && !fechaValida(hasta)) ||
                (desde && hasta && desde > hasta) ||
                !['dia', 'semana', 'mes'].includes(agrupado_por)) {
                return res.status(400).json({ success: false, message: 'Revisa el intervalo y la agrupación.' });
            }
            
            let whereConditions = ["estado = 'completada'"];
            let queryParams = [];
            let paramCount = 0;
            
            if (desde) {
                paramCount++;
                whereConditions.push(`fecha_venta >= $${paramCount}`);
                queryParams.push(desde);
            }
            if (hasta) {
                paramCount++;
                whereConditions.push(`fecha_venta < $${paramCount}::date + INTERVAL '1 day'`);
                queryParams.push(hasta);
            }
            
            const whereClause = `WHERE ${whereConditions.join(' AND ')}`;
            
            const query = `
                SELECT fecha_venta::date::text AS fecha_reporte, total, metodo_pago, estado
                FROM ventas 
                ${whereClause}
                ORDER BY fecha_venta
            `;
            
            const result = await pool.query(query, queryParams);
            
            // Procesar datos para el reporte
            const reporte = VentaController.procesarReporteVentas(result.rows, agrupado_por);
            
            res.json({
                success: true,
                reporte
            });
            
        } catch (error) {
            console.error('Error en reporteVentas:', error);
            res.status(500).json({ 
                success: false, 
                message: 'Error interno del servidor' 
            });
        }
    }
    
    // Generar número de venta único
    static async generarNumeroVenta() {
        const fecha = new Date();
        const año = fecha.getFullYear();
        const mes = String(fecha.getMonth() + 1).padStart(2, '0');
        const dia = String(fecha.getDate()).padStart(2, '0');
        
        // Buscar el último número del día en numero_factura
        const query = `
            SELECT numero_factura 
            FROM ventas 
            WHERE numero_factura LIKE $1
            ORDER BY numero_factura DESC 
            LIMIT 1
        `;
        
        const result = await pool.query(query, [`${año}${mes}${dia}-%`]);
        
        let siguienteNumero = 1;
        
        if (result.rows.length > 0) {
            const ultimoNumero = result.rows[0].numero_factura;
            const partes = ultimoNumero.split('-');
            if (partes.length === 2) {
                siguienteNumero = parseInt(partes[1]) + 1;
            }
        }
        
        return `${año}${mes}${dia}-${String(siguienteNumero).padStart(6, '0')}`;
    }
    
    // Procesar datos para reportes
    static procesarReporteVentas(ventas, agrupado_por) {
        const agrupado = {};
        const resumen = {
            total_ventas: 0,
            total_monto: 0,
            promedio_venta: 0,
            ventas_por_metodo: {}
        };
        
        ventas.forEach(venta => {
            const fecha = new Date(`${venta.fecha_reporte}T00:00:00Z`);
            let clave;
            
            switch (agrupado_por) {
                case 'dia':
                    clave = fecha.toISOString().split('T')[0];
                    break;
                case 'semana':
                    const inicioSemana = new Date(fecha);
                    inicioSemana.setUTCDate(fecha.getUTCDate() - fecha.getUTCDay());
                    clave = inicioSemana.toISOString().split('T')[0];
                    break;
                case 'mes':
                    clave = `${fecha.getUTCFullYear()}-${String(fecha.getUTCMonth() + 1).padStart(2, '0')}`;
                    break;
                default:
                    clave = fecha.toISOString().split('T')[0];
            }
            
            if (!agrupado[clave]) {
                agrupado[clave] = {
                    fecha: clave,
                    cantidad_ventas: 0,
                    monto_total: 0,
                    promedio: 0
                };
            }
            
            agrupado[clave].cantidad_ventas++;
            agrupado[clave].monto_total += parseFloat(venta.total);
            agrupado[clave].promedio = agrupado[clave].monto_total / agrupado[clave].cantidad_ventas;
            
            // Resumen general
            resumen.total_ventas++;
            resumen.total_monto += parseFloat(venta.total);
            
            if (!resumen.ventas_por_metodo[venta.metodo_pago]) {
                resumen.ventas_por_metodo[venta.metodo_pago] = 0;
            }
            resumen.ventas_por_metodo[venta.metodo_pago]++;
        });
        
        resumen.promedio_venta = resumen.total_ventas > 0 ? resumen.total_monto / resumen.total_ventas : 0;
        
        return {
            datos: Object.values(agrupado),
            resumen
        };
    }

    // Método auxiliar para generar números de factura seguros
    static async generarNumeroFacturaSeguro() {
        try {
            const fecha = new Date();
            const año = fecha.getFullYear();
            const mes = String(fecha.getMonth() + 1).padStart(2, '0');
            const dia = String(fecha.getDate()).padStart(2, '0');
            
            // Buscar el último número del día
            const query = `
                SELECT numero_factura 
                FROM ventas 
                WHERE numero_factura LIKE $1
                ORDER BY id DESC 
                LIMIT 1
            `;
            
            const prefijo = `${año}${mes}${dia}`;
            const result = await pool.query(query, [`${prefijo}%`]);
            
            let siguienteNumero = 1;
            
            if (result.rows.length > 0) {
                const ultimoNumero = result.rows[0].numero_factura;
                const match = ultimoNumero.match(/\d{8}-(\d+)$/);
                if (match) {
                    siguienteNumero = parseInt(match[1]) + 1;
                }
            }
            
            return `${prefijo}-${String(siguienteNumero).padStart(6, '0')}`;
            
        } catch (error) {
            console.error('Error generando número de factura:', error.message);
            // Fallback: usar timestamp
            return `F-${Date.now()}`;
        }
    }
}

module.exports = VentaController;
