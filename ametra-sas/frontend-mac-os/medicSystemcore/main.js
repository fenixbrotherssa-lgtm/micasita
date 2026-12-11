const { app, BrowserWindow, session, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');

// Actualizaciones automáticas de la app (Windows): electron-updater lee
// https://www.casrodsoft.com/downloads/ametraos-saas/ametraos-saas.yml, descarga la versión
// nueva en segundo plano y la instala al cerrar el programa. En Mac no hay instalación
// silenciosa (requiere app firmada por Apple): ahí avisa js/uimodules/versionApp.js.
let autoUpdaterRef = null;
function configurarActualizaciones(win) {
    if (!app.isPackaged || process.platform !== 'win32') return;
    let autoUpdater;
    try { ({ autoUpdater } = require('electron-updater')); }
    catch (e) { console.warn('electron-updater no disponible:', e.message); return; }
    autoUpdaterRef = autoUpdater;

    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('error', (err) => console.error('Actualizador:', err && err.message || err));
    autoUpdater.on('update-downloaded', async (info) => {
        const { dialog } = require('electron');
        const r = await dialog.showMessageBox(win, {
            type: 'info',
            title: 'Actualización lista',
            message: `Hay una nueva versión de AMETRA OS (${info.version}) lista para instalar.`,
            detail: 'Se instalará automáticamente al cerrar el programa. ¿Desea reiniciar ahora?',
            buttons: ['Reiniciar ahora', 'Más tarde'],
            defaultId: 0,
            cancelId: 1
        });
        if (r.response === 0) instalarActualizacionAhora();
    });

    const buscar = () => autoUpdater.checkForUpdates().catch(() => {});
    setTimeout(buscar, 10000);
    setInterval(buscar, 4 * 60 * 60 * 1000);
}

function instalarActualizacionAhora() {
    if (!autoUpdaterRef) return;
    app.removeAllListeners('window-all-closed');
    BrowserWindow.getAllWindows().forEach(w => { try { w.removeAllListeners('close'); w.destroy(); } catch (_) {} });
    setImmediate(() => autoUpdaterRef.quitAndInstall());
}

// Configuración: si en esta PC se eligió un servidor con la tuerca del login, se usa
// el config.json de la carpeta del usuario (userData), que sobrevive a actualizaciones
// y reinstalaciones; si no, el de fábrica que trae el instalador.
function rutaConfigFabrica() {
    return app.isPackaged
        ? path.join(process.resourcesPath, 'config.json') 
        : path.join(__dirname, 'config.json');
}
function rutaConfigUsuario() {
    return path.join(app.getPath('userData'), 'config.json');
}
function rutaConfig() {
    const enUsuario = rutaConfigUsuario();
    return (app.isPackaged && fs.existsSync(enUsuario)) ? enUsuario : rutaConfigFabrica();
}

function createWindow() {
    let config;
    const configPath = rutaConfig();
    
    try {
        if (fs.existsSync(configPath)) {
            const rawData = fs.readFileSync(configPath, 'utf8');
            config = JSON.parse(rawData);
            console.log("✅ Configuración cargada con éxito.");
        } else {
            throw new Error(`Archivo no encontrado en: ${configPath}`);
        }
    } catch (err) {
        console.error("❌ ERROR CRÍTICO DE CONFIGURACIÓN:", err.message);
        app.quit();
        return;
    }

    const apiFinal = config.MODO_DEBUG ? config.URL_DESARROLLO : config.URL_PRODUCCION;
    const publicURL = config.PUBLIC_DOMAIN || apiFinal;

    let dominioLimpio;
    try {
        const urlObj = new URL(apiFinal);
        dominioLimpio = urlObj.origin; 
    } catch (e) {
        dominioLimpio = apiFinal.split('/api')[0];
    }

    let dominioPublico;
    try {
        const urlObjPublic = new URL(publicURL);
        dominioPublico = urlObjPublic.origin;
    } catch (e) {
        dominioPublico = publicURL.split('/api')[0];
    }

    const iconPath = path.join(__dirname, 'assets', process.platform === 'darwin' ? 'icon.icns' : 'icon.ico');

    // --- CONTROL DE ESTADO DE RED ---
    const userDataPath = app.getPath('userData');
    const networkStatePath = path.join(userDataPath, 'estado_red.json');
    let requiereLimpieza = false;

    try {
        if (fs.existsSync(networkStatePath)) {
            const estadoGuardado = JSON.parse(fs.readFileSync(networkStatePath, 'utf8'));
            if (estadoGuardado.ultimaIP !== apiFinal) {
                console.log(`🔄 Cambio de servidor detectado (${estadoGuardado.ultimaIP} -> ${apiFinal}). Ejecutando purga...`);
                requiereLimpieza = true;
            }
        } else {
            console.log("⚙️ Primera ejecución detectada. Inicializando estado de red...");
            requiereLimpieza = true;
        }

        if (requiereLimpieza) {
            fs.writeFileSync(networkStatePath, JSON.stringify({ ultimaIP: apiFinal }));
        }
    } catch (error) {
        console.error("❌ Error de I/O en estado_red.json:", error.message);
    }
    // ---------------------------------

    const win = new BrowserWindow({
        width: 1300,
        height: 850,
        title: "ametra os",
        icon: iconPath, 
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            webSecurity: true,
            plugins: true,
            pdfViewerEnabled: true,
            devTools: config.MODO_DEBUG,
            additionalArguments: [
                `--api-url=${apiFinal}`,
                `--public-url=${publicURL}`,
                config.MODO_DEBUG ? '--development' : '--production',
                `--app-version=${app.getVersion()}`,
                `--plataforma=${process.platform}`,
                `--arquitectura=${process.arch}`
            ]
        }
    });
      
    win.webContents.on('before-input-event', (event, input) => {
        const key = input.key.toLowerCase();
        if (
            (input.control && input.shift && key === 'i') || // Ctrl+Shift+I
            (input.control && input.shift && key === 'j') || // Ctrl+Shift+J
            (input.control && key === 'u') ||               // Ctrl+U
            key === 'f12'
        ) {
            event.preventDefault();
        }
    });

    win.webContents.session.webRequest.onHeadersReceived((details, callback) => {
        callback({
            responseHeaders: {
                ...details.responseHeaders,
                'Content-Security-Policy': [
                    `default-src 'self' ${dominioLimpio} ${dominioPublico} 'unsafe-inline' data: blob:; ` +
                    `script-src 'self' 'unsafe-inline' 'unsafe-eval' ${dominioLimpio} ${dominioPublico} http://localhost:8000 http://127.0.0.1:8000; ` +
                    `style-src 'self' 'unsafe-inline'; ` +
                    `font-src 'self' data:; ` +
                    `img-src 'self' data: blob: http: https:; ` +
                    `connect-src 'self' ${dominioLimpio} ${dominioPublico} ws: wss: http: https: http://127.0.0.1:8000 ws://127.0.0.1:8000; ` +
                    `frame-src 'self' ${dominioLimpio} ${dominioPublico} http: https: blob:; ` + 
                    `object-src 'self' ${dominioLimpio} ${dominioPublico} http: https:; ` +
                    `worker-src 'self' blob:;` 
                ]
            }
        });
    });

    win.setMenuBarVisibility(false);

    // --- CARGA CONDICIONAL Y DESTRUCCIÓN DE CACHÉ ---
    if (requiereLimpieza) {
        win.webContents.session.clearStorageData().then(() => {
            console.log("✅ Caché, IndexedDB y LocalStorage purgados exitosamente.");
            win.loadFile(path.join(__dirname, 'index.html'));
        });
    } else {
        win.loadFile(path.join(__dirname, 'index.html'));
    }
    // ------------------------------------------------
    
    if (config.MODO_DEBUG) {
        win.webContents.openDevTools();
    }

    configurarActualizaciones(win);
}

// ==========================================================
// v4.11.0 EQUIPOS DE IMAGEN (sensores RX, panorámicos, escáneres): "carpeta de intercambio".
// El software del equipo guarda cada imagen en una carpeta de esta PC; aquí se vigila esa carpeta y se avisa
// a la app de cada archivo NUEVO (los que ya estaban al empezar no). La app decide a qué paciente va.
// Solo se leen archivos de imagen (JPG/PNG/WEBP/DICOM) dentro de las carpetas configuradas; nunca se borran ni mueven.
// ==========================================================
function configurarEquiposImagen() {
    const { dialog } = require('electron');
    const EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.dcm', '.dicom']);
    const MAX = 60 * 1024 * 1024;
    let vigilancias = [];           // { id, ruta, watcher }
    const pendientes = new Map();   // ruta → temporizador de "archivo terminado de escribir"
    const entregados = new Set();   // rutas ya avisadas (se pueden leer)

    const esImagen = (nombre) => EXT.has(path.extname(nombre).toLowerCase());
    const dentroDe = (ruta) => {
        const r = path.resolve(ruta);
        return vigilancias.some(v => { const rel = path.relative(v.ruta, r); return rel && !rel.startsWith('..') && !path.isAbsolute(rel); });
    };
    const avisar = (canal, datos) => BrowserWindow.getAllWindows().forEach(w => { try { w.webContents.send(canal, datos); } catch (_) {} });

    // espera a que el equipo termine de escribir (mismo tamaño en dos lecturas seguidas)
    function esperarEstable(v, ruta, nombre, previo, intentos) {
        clearTimeout(pendientes.get(ruta));
        pendientes.set(ruta, setTimeout(() => {
            let st; try { st = fs.statSync(ruta); } catch (_) { pendientes.delete(ruta); return; }
            if (!st.isFile()) { pendientes.delete(ruta); return; }
            if ((st.size === 0 || st.size !== previo) && intentos < 40) return esperarEstable(v, ruta, nombre, st.size, intentos + 1);
            pendientes.delete(ruta);
            if (st.size === 0 || st.size > MAX || entregados.has(ruta)) return;
            entregados.add(ruta);
            avisar('equipos-archivo', { id: v.id, ruta, nombre, bytes: st.size, fecha: st.mtimeMs });
        }, 800));
    }

    function detener() { vigilancias.forEach(v => { try { v.watcher.close(); } catch (_) {} }); vigilancias = []; }

    ipcMain.handle('equipos-elegir-carpeta', async (event) => {
        const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { title: 'Carpeta donde el equipo guarda las imágenes', properties: ['openDirectory'] });
        return r.canceled ? null : r.filePaths[0];
    });

    // lista = [{ id, ruta }] → reemplaza las vigilancias actuales; devuelve el estado de cada carpeta
    ipcMain.handle('equipos-vigilar', (event, lista) => {
        detener();
        return (Array.isArray(lista) ? lista : []).map(c => {
            const ruta = path.resolve(String(c.ruta || ''));
            try {
                if (!c.ruta || !fs.statSync(ruta).isDirectory()) return { id: c.id, ok: false, error: 'La carpeta no existe' };
                const v = { id: c.id, ruta };
                v.watcher = fs.watch(ruta, (tipo, nombre) => {
                    if (!nombre || !esImagen(nombre)) return;
                    const completa = path.join(ruta, nombre);
                    if (entregados.has(completa)) return;
                    esperarEstable(v, completa, nombre, -1, 0);
                });
                v.watcher.on('error', () => {});
                vigilancias.push(v);
                return { id: c.id, ok: true };
            } catch (e) { return { id: c.id, ok: false, error: e.code === 'ENOENT' ? 'La carpeta no existe' : e.message }; }
        });
    });

    // últimas imágenes de una carpeta configurada (para traer a mano lo que llegó antes de abrir la app)
    ipcMain.handle('equipos-recientes', (event, ruta, cuantos) => {
        const dir = path.resolve(String(ruta || ''));
        if (!vigilancias.some(v => v.ruta === dir)) return [];
        try {
            return fs.readdirSync(dir).filter(esImagen).map(n => {
                const completa = path.join(dir, n); const st = fs.statSync(completa);
                return st.isFile() && st.size > 0 && st.size <= MAX ? { ruta: completa, nombre: n, bytes: st.size, fecha: st.mtimeMs } : null;
            }).filter(Boolean).sort((a, b) => b.fecha - a.fecha).slice(0, Math.min(50, cuantos || 20))
              .map(x => { entregados.add(x.ruta); return x; });
        } catch (_) { return []; }
    });

    // contenido de un archivo: solo imágenes dentro de una carpeta vigilada y ya avisadas/listadas
    ipcMain.handle('equipos-leer', (event, ruta) => {
        const r = path.resolve(String(ruta || ''));
        if (!entregados.has(r) || !dentroDe(r) || !esImagen(r)) throw new Error('Archivo no permitido');
        const st = fs.statSync(r);
        if (st.size > MAX) throw new Error('El archivo pasa de 60 MB');
        return fs.readFileSync(r);
    });

    app.on('before-quit', detener);
}

// ✅ Todos los manejadores IPC agrupados aquí
app.whenReady().then(() => {
    
    // ⚙️ Tuerca del login: leer / guardar a qué servidor se conecta esta PC.
    // Se guarda en userData (en desarrollo, en el config.json del proyecto) y la app se reinicia.
    ipcMain.handle('config-servidor-leer', () => {
        try {
            const cfg = JSON.parse(fs.readFileSync(rutaConfig(), 'utf8'));
            return {
                apiUrl: cfg.MODO_DEBUG ? cfg.URL_DESARROLLO : cfg.URL_PRODUCCION,
                publicDomain: cfg.PUBLIC_DOMAIN || ''
            };
        } catch (e) {
            return { apiUrl: '', publicDomain: '' };
        }
    });

    ipcMain.handle('config-servidor-guardar', (event, datos) => {
        let cfg = {};
        try { cfg = JSON.parse(fs.readFileSync(rutaConfig(), 'utf8')); } catch (_) {}
        if (cfg.MODO_DEBUG) cfg.URL_DESARROLLO = datos.apiUrl;
        else cfg.URL_PRODUCCION = datos.apiUrl;
        cfg.PUBLIC_DOMAIN = datos.publicDomain || '';
        const destino = app.isPackaged ? rutaConfigUsuario() : rutaConfigFabrica();
        fs.mkdirSync(path.dirname(destino), { recursive: true });
        fs.writeFileSync(destino, JSON.stringify(cfg, null, 2), 'utf8');
        console.log(`⚙️ Servidor cambiado a ${datos.apiUrl} (guardado en ${destino})`);
        setTimeout(() => { app.relaunch(); app.exit(0); }, 300);
        return { ok: true };
    });

    // 📍 Sucursales: un enlace corto de Google Maps (maps.app.goo.gl, goo.gl/maps) no trae
    // las coordenadas; hay que seguir la redirección. Solo dominios de Google.
    ipcMain.handle('resolver-enlace-mapa', async (event, url) => {
        const u = new URL(String(url));
        if (!/(^|\.)(goo\.gl|google\.[a-z.]+|app\.goo\.gl)$/i.test(u.hostname)) throw new Error('Solo enlaces de Google Maps');
        const { net } = require('electron');
        return await new Promise((resolve, reject) => {
            let ultima = u.toString();
            const req = net.request({ url: ultima, redirect: 'manual' });
            req.on('redirect', (status, method, nuevaUrl) => { ultima = nuevaUrl; req.followRedirect(); });
            req.on('response', (res) => { res.on('data', () => {}); res.on('end', () => {}); resolve(ultima); req.abort(); });
            req.on('error', (e) => reject(e));
            setTimeout(() => { try { req.abort(); } catch (_) {} resolve(ultima); }, 10000);
            req.end();
        });
    });

    ipcMain.on('abrir-externo', (event, url) => {
        console.log('🌐 Abriendo URL externa:', url);
        shell.openExternal(url);
    });

    // La app quedó por debajo de la versión mínima del servidor: buscar y descargar ya la
    // actualización (Windows). Devuelve si hay un actualizador disponible.
    ipcMain.handle('buscar-actualizacion', async () => {
        if (!autoUpdaterRef) return { disponible: false };
        try { await autoUpdaterRef.checkForUpdates(); } catch (_) {}
        return { disponible: true };
    });
    ipcMain.on('instalar-actualizacion', () => instalarActualizacionAhora());

    configurarEquiposImagen();

    // NUEVO: Escucha el evento emitido desde citas.js (Kanban)
    ipcMain.on('llamar-paciente', (event, data) => {
        console.log('📢 Evento IPC recibido [llamar-paciente]:', data);
        // Cuando construyas la vista de la TV, aquí enviarás el evento hacia ella.
        // Ejemplo futuro: if (ventanaTV) ventanaTV.webContents.send('paciente-llamado', data);
    });

    createWindow();
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
});