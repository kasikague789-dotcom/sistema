// bcrypt en hilos aparte (worker_threads).
// bcryptjs es JavaScript puro: cada compare/hash ocupa el hilo principal ~80 ms. En la prueba con
// 500 estudiantes entrando a la vez, el servidor se congelaba 11 s para TODOS y rechazaba conexiones.
// Aquí el cálculo se hace en otros hilos y el servidor sigue atendiendo mientras tanto.
// Mismo formato de hash: las contraseñas guardadas siguen sirviendo.
const os = require('os');
const path = require('path');
const { Worker, isMainThread, parentPort } = require('worker_threads');
const bcrypt = require('bcryptjs');

if (!isMainThread) {
    parentPort.on('message', ({ id, op, a, b }) => {
        try {
            const r = op === 'compare' ? bcrypt.compareSync(a, b) : bcrypt.hashSync(a, b);
            parentPort.postMessage({ id, r });
        } catch (e) {
            parentPort.postMessage({ id, error: e.message });
        }
    });
} else {
    const TAM = Math.max(1, Math.min(4, (os.availableParallelism ? os.availableParallelism() : os.cpus().length) - 1 || 1));
    const MAX_COLA = 2000; // si hay más en espera, se responde "ocupado" en vez de acumular sin fin
    const hilos = [];
    const cola = [];
    const pendientes = new Map();
    let sig = 1;

    function crearHilo() {
        const w = new Worker(path.join(__dirname, 'bcrypt_hilos.js'));
        w.unref();
        w.libre = true;
        w.on('message', ({ id, r, error }) => {
            const p = pendientes.get(id);
            pendientes.delete(id);
            w.libre = true;
            if (p) error ? p.reject(new Error(error)) : p.resolve(r);
            despachar();
        });
        w.on('error', (e) => {
            for (const [id, p] of pendientes) if (p.hilo === w) { p.reject(e); pendientes.delete(id); }
            hilos.splice(hilos.indexOf(w), 1);
            hilos.push(crearHilo());
            despachar();
        });
        return w;
    }

    function despachar() {
        for (const w of hilos) {
            if (!cola.length) return;
            if (!w.libre) continue;
            const t = cola.shift();
            w.libre = false;
            pendientes.set(t.id, { ...t, hilo: w });
            w.postMessage({ id: t.id, op: t.op, a: t.a, b: t.b });
        }
    }

    function pedir(op, a, b) {
        if (!hilos.length) for (let i = 0; i < TAM; i++) hilos.push(crearHilo());
        if (cola.length >= MAX_COLA) {
            const e = new Error('Servidor ocupado'); e.code = 'OCUPADO';
            return Promise.reject(e);
        }
        return new Promise((resolve, reject) => {
            cola.push({ id: sig++, op, a: String(a), b, resolve, reject });
            despachar();
        });
    }

    module.exports = {
        compare: (texto, hash) => pedir('compare', texto, String(hash || '')),
        hash: (texto, rondas = 10) => pedir('hash', texto, rondas)
    };
}
