/* Exportar sin librerías: ZIP, Excel (.xlsx) y PDF sencillo con tablas.
 * Funciona en el navegador (window.Exportar) y en el servidor (require('../js/exportar')),
 * así el acta del paso de año se arma con el mismo código.
 */
(function (raiz, fabrica) {
    if (typeof module === 'object' && module.exports) module.exports = fabrica();
    else raiz.Exportar = fabrica();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const utf8 = (t) => new TextEncoder().encode(String(t));

    // ---------------- ZIP (sin compresión: Excel y Windows lo abren igual) ----------------
    const TABLA_CRC = (() => {
        const t = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
            t[n] = c >>> 0;
        }
        return t;
    })();
    function crc32(bytes) {
        let c = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) c = TABLA_CRC[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
    }
    function zip(archivos) { // [{nombre, datos: Uint8Array|string}]
        const partes = [], central = [];
        let offset = 0;
        const d = new Date();
        const hora = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
        const fecha = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
        for (const a of archivos) {
            const nombre = utf8(a.nombre);
            const datos = typeof a.datos === 'string' ? utf8(a.datos) : a.datos;
            const crc = crc32(datos);
            const loc = new DataView(new ArrayBuffer(30));
            loc.setUint32(0, 0x04034b50, true); loc.setUint16(4, 20, true); loc.setUint16(6, 0x0800, true);
            loc.setUint16(8, 0, true); loc.setUint16(10, hora, true); loc.setUint16(12, fecha, true);
            loc.setUint32(14, crc, true); loc.setUint32(18, datos.length, true); loc.setUint32(22, datos.length, true);
            loc.setUint16(26, nombre.length, true); loc.setUint16(28, 0, true);
            partes.push(new Uint8Array(loc.buffer), nombre, datos);
            const cen = new DataView(new ArrayBuffer(46));
            cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true);
            cen.setUint16(8, 0x0800, true); cen.setUint16(10, 0, true); cen.setUint16(12, hora, true);
            cen.setUint16(14, fecha, true); cen.setUint32(16, crc, true); cen.setUint32(20, datos.length, true);
            cen.setUint32(24, datos.length, true); cen.setUint16(28, nombre.length, true);
            cen.setUint32(42, offset, true);
            central.push(new Uint8Array(cen.buffer), nombre);
            offset += 30 + nombre.length + datos.length;
        }
        const tamCentral = central.reduce((s, p) => s + p.length, 0);
        const fin = new DataView(new ArrayBuffer(22));
        fin.setUint32(0, 0x06054b50, true); fin.setUint16(8, archivos.length, true); fin.setUint16(10, archivos.length, true);
        fin.setUint32(12, tamCentral, true); fin.setUint32(16, offset, true);
        return unir([...partes, ...central, new Uint8Array(fin.buffer)]);
    }
    function unir(partes) {
        const total = partes.reduce((s, p) => s + p.length, 0);
        const out = new Uint8Array(total);
        let i = 0;
        for (const p of partes) { out.set(p, i); i += p.length; }
        return out;
    }

    // ---------------- EXCEL (.xlsx) ----------------
    const xml = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
        // caracteres de control que Excel no acepta
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
    function columna(n) { let s = ''; n++; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }

    // Plantilla Excel institucional. El escudo va integrado en cada hoja.
    const LOGO_INSTITUCIONAL_JPEG = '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';
    function bytesBase64(valor) {
        if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(valor, 'base64'));
        const binario = atob(valor);
        const bytes = new Uint8Array(binario.length);
        for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
        return bytes;
    }

    // hojas: [{nombre, titulo?: [líneas], columnas: [{titulo, ancho}], filas: [[...]], estiloCelda?: ({valor, columna, fila, indiceFila}) => idEstilo}]
    // Estilos 6..10: P/A/T/J/ND. Estilos 11..12: celdas centradas sin/con banda alterna.
    // opciones.branding=false permite desactivar la plantilla solo en usos muy específicos.
    function excel(hojas, opciones = {}) {
        if (!Array.isArray(hojas) || !hojas.length) throw new Error('Debe indicar al menos una hoja para exportar.');
        const archivos = [];
        // Excel no admite nombres de hoja repetidos (tampoco si solo cambia mayúsculas/minúsculas).
        const nombresUsados = new Set();
        const nombres = hojas.map((h, i) => {
            const base = (String(h.nombre || `Hoja ${i + 1}`)
                .replace(/[\\/?*\[\]:]/g, ' ')
                .replace(/\s+/g, ' ').trim().slice(0, 31)) || `Hoja ${i + 1}`;
            let nombre = base;
            let consecutivo = 2;
            while (nombresUsados.has(nombre.toLowerCase())) {
                const sufijo = ` (${consecutivo++})`;
                nombre = `${base.slice(0, 31 - sufijo.length)}${sufijo}`;
            }
            nombresUsados.add(nombre.toLowerCase());
            return nombre;
        });
        const conMarca = opciones.branding !== false;
        const logoBytes = conMarca ? bytesBase64(LOGO_INSTITUCIONAL_JPEG) : null;
        const usarLogo = Boolean(logoBytes);

        archivos.push({ nombre: '[Content_Types].xml', datos:
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
            (usarLogo ? '<Default Extension="jpg" ContentType="image/jpeg"/>' : '') +
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
            '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
            hojas.map((h, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
            (usarLogo ? hojas.map((h, i) => (Array.isArray(h.columnas) && h.columnas.length >= 4) ? `<Override PartName="/xl/drawings/drawing${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>` : '').join('') : '') +
            '</Types>' });
        archivos.push({ nombre: '_rels/.rels', datos:
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' });
        archivos.push({ nombre: 'xl/workbook.xml', datos:
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
            nombres.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>' });
        archivos.push({ nombre: 'xl/_rels/workbook.xml.rels', datos:
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
            hojas.map((h, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
            `<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` });

        // Azul institucional, encabezados blancos, filas alternadas y tipografía consistente.
        archivos.push({ nombre: 'xl/styles.xml', datos:
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
            '<fonts count="5">' +
            '<font><sz val="10.5"/><color rgb="FF273449"/><name val="Aptos"/></font>' +
            '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Aptos"/></font>' +
            '<font><b/><sz val="16"/><color rgb="FF14286B"/><name val="Aptos Display"/></font>' +
            '<font><sz val="10"/><color rgb="FF58677D"/><name val="Aptos"/></font>' +
            '<font><i/><sz val="9"/><color rgb="FF7A8494"/><name val="Aptos"/></font>' +
            '<font><b/><sz val="10"/><color rgb="FF22543D"/><name val="Aptos"/></font>' +
            '<font><b/><sz val="10"/><color rgb="FF742A2A"/><name val="Aptos"/></font>' +
            '<font><b/><sz val="10"/><color rgb="FF7B341E"/><name val="Aptos"/></font>' +
            '<font><b/><sz val="10"/><color rgb="FF2A4365"/><name val="Aptos"/></font>' +
            '<font><b/><sz val="10"/><color rgb="FF48484A"/><name val="Aptos"/></font>' +
            '</fonts>' +
            '<fills count="10">' +
            '<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
            '<fill><patternFill patternType="solid"><fgColor rgb="FF14286B"/><bgColor indexed="64"/></patternFill></fill>' +
            '<fill><patternFill patternType="solid"><fgColor rgb="FFEAF0FA"/><bgColor indexed="64"/></patternFill></fill>' +
            '<fill><patternFill patternType="solid"><fgColor rgb="FFF5F8FC"/><bgColor indexed="64"/></patternFill></fill>' +
            '<fill><patternFill patternType="solid"><fgColor rgb="FFC6F6D5"/><bgColor indexed="64"/></patternFill></fill>' +
            '<fill><patternFill patternType="solid"><fgColor rgb="FFFED7D7"/><bgColor indexed="64"/></patternFill></fill>' +
            '<fill><patternFill patternType="solid"><fgColor rgb="FFFEEBC8"/><bgColor indexed="64"/></patternFill></fill>' +
            '<fill><patternFill patternType="solid"><fgColor rgb="FFBEE3F8"/><bgColor indexed="64"/></patternFill></fill>' +
            '<fill><patternFill patternType="solid"><fgColor rgb="FFE5E5EA"/><bgColor indexed="64"/></patternFill></fill>' +
            '</fills>' +
            '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' +
            '<border><left/><right/><top/><bottom style="thin"><color rgb="FFDCE3EF"/></bottom><diagonal/></border></borders>' +
            '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
            '<cellXfs count="13">' +
            '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
            '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center" horizontal="center" wrapText="1"/></xf>' +
            '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"><alignment vertical="center" wrapText="1"/></xf>' +
            '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"><alignment vertical="center"/></xf>' +
            '<xf numFmtId="0" fontId="3" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment vertical="center" wrapText="1"/></xf>' +
            '<xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center" wrapText="1"/></xf>' +
            '<xf numFmtId="0" fontId="5" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center" horizontal="center" wrapText="1"/></xf>' +
            '<xf numFmtId="0" fontId="6" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center" horizontal="center" wrapText="1"/></xf>' +
            '<xf numFmtId="0" fontId="7" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center" horizontal="center" wrapText="1"/></xf>' +
            '<xf numFmtId="0" fontId="8" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center" horizontal="center" wrapText="1"/></xf>' +
            '<xf numFmtId="0" fontId="9" fillId="9" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center" horizontal="center" wrapText="1"/></xf>' +
            '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"><alignment vertical="center" horizontal="center" wrapText="1"/></xf>' +
            '<xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1"><alignment vertical="center" horizontal="center" wrapText="1"/></xf>' +
            '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' });

        if (usarLogo && hojas.some(h => Array.isArray(h.columnas) && h.columnas.length >= 4)) archivos.push({ nombre: 'xl/media/escudo-instituto.jpg', datos: logoBytes });

        hojas.forEach((h, i) => {
            const columnas = Array.isArray(h.columnas) ? h.columnas : [];
            const filas = Array.isArray(h.filas) ? h.filas : [];
            if (!columnas.length) throw new Error(`La hoja ${nombres[i]} no tiene columnas.`);
            const filasXml = [];
            const titulo = (Array.isArray(h.titulo) && h.titulo.length
                ? h.titulo : [`U.E. Instituto Elena de Bueno · ${nombres[i]}`, 'Documento institucional']).slice(0, 3);
            const logoSeparado = usarLogo && columnas.length >= 4;
            const colTitulo = logoSeparado ? 2 : 0;
            const ultimaCol = columna(columnas.length - 1);
            const filaEnc = Math.max(5, titulo.length + 3);
            const celda = (col, fila, valor, estilo) => {
                const ref = `${columna(col)}${fila}`;
                if (typeof valor === 'number' && Number.isFinite(valor)) return `<c r="${ref}" s="${estilo}"><v>${valor}</v></c>`;
                return `<c r="${ref}" s="${estilo}" t="inlineStr"><is><t xml:space="preserve">${xml(valor)}</t></is></c>`;
            };

            // Bloque institucional superior: escudo, título y descripción de la exportación.
            // El título ocupa todo el ancho para que el encabezado quede alineado en cualquier hoja.
            titulo.forEach((linea, k) => {
                const fila = k + 1;
                const estilo = k === 0 ? 3 : 4;
                const alto = k === 0 ? 29 : k === 1 ? 23 : 19;
                const celdasTitulo = [];
                for (let col = colTitulo; col < columnas.length; col++) {
                    celdasTitulo.push(celda(col, fila, col === colTitulo ? linea : '', estilo));
                }
                filasXml.push(`<row r="${fila}" ht="${alto}" customHeight="1">${celdasTitulo.join('')}</row>`);
            });

            const encabezados = columnas.map((c, k) => celda(k, filaEnc, c.titulo, 1)).join('');
            filasXml.push(`<row r="${filaEnc}" ht="28" customHeight="1">${encabezados}</row>`);
            let r = filaEnc + 1;
            filas.forEach((f, index) => {
                const estiloBase = index % 2 ? 5 : 2;
                const celdas = columnas.map((c, k) => {
                    const valor = f[k] == null ? '' : f[k];
                    const personalizado = typeof h.estiloCelda === 'function'
                        ? h.estiloCelda({ fila: f, indiceFila: index, columna: k, valor }) : null;
                    const estilo = Number.isInteger(personalizado) && personalizado >= 0 && personalizado <= 12
                        ? personalizado : estiloBase;
                    return celda(k, r, valor, estilo);
                }).join('');
                filasXml.push(`<row r="${r}" ht="23" customHeight="1">${celdas}</row>`);
                r++;
            });

            const filaPie = r + 1;
            filasXml.push(`<row r="${filaPie}" ht="20" customHeight="1">${celda(0, filaPie, `Documento institucional · Generado el ${new Date().toLocaleString('es-VE')}`, 4)}</row>`);
            const merges = [];
            if (columnas.length > 1) merges.push(`A${filaPie}:${ultimaCol}${filaPie}`);
            if (columnas.length - 1 > colTitulo) {
                titulo.forEach((linea, k) => merges.push(`${columna(colTitulo)}${k + 1}:${ultimaCol}${k + 1}`));
            }

            const cols = columnas.map((c, k) => `<col min="${k + 1}" max="${k + 1}" width="${c.ancho || 14}" customWidth="1"/>`).join('');
            const mergesXml = merges.length ? `<mergeCells count="${merges.length}">${merges.map(ref => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : '';
            const dibujoXml = logoSeparado ? '<drawing r:id="rId1"/>' : ''; 
            archivos.push({ nombre: `xl/worksheets/sheet${i + 1}.xml`, datos:
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
                '<sheetFormatPr defaultRowHeight="21"/>' +
                `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${filaEnc}" topLeftCell="A${filaEnc + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${filaEnc + 1}" sqref="A${filaEnc + 1}"/></sheetView></sheetViews>` +
                `<cols>${cols}</cols><sheetData>${filasXml.join('')}</sheetData>` +
                `<autoFilter ref="A${filaEnc}:${ultimaCol}${Math.max(filaEnc, r - 1)}"/>${mergesXml}` +
                '<pageMargins left="0.3" right="0.3" top="0.55" bottom="0.55" header="0.2" footer="0.2"/>' +
                '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0" paperSize="9"/>' + dibujoXml + '</worksheet>' });

            if (logoSeparado) {
                archivos.push({ nombre: `xl/worksheets/_rels/sheet${i + 1}.xml.rels`, datos:
                    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing' + (i + 1) + '.xml"/></Relationships>' });
                archivos.push({ nombre: `xl/drawings/drawing${i + 1}.xml`, datos:
                    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
                    '<xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>50000</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>30000</xdr:rowOff></xdr:from><xdr:ext cx="650000" cy="830000"/>' +
                    '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="Escudo institucional" descr="Escudo de la U.E. Instituto Elena de Bueno"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>' +
                    '<xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>' });
                archivos.push({ nombre: `xl/drawings/_rels/drawing${i + 1}.xml.rels`, datos:
                    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/escudo-instituto.jpg"/></Relationships>' });
            }
        });
        return zip(archivos);
    }

    // ---------------- PDF ----------------
    // Anchos de Helvetica / Helvetica-Bold (1/1000 de punto), caracteres 32..126
    const ANCHO_N = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
    const ANCHO_B = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
    // Letras con acento: mismo ancho que la letra base
    const BASE = { 'á': 'a', 'é': 'e', 'í': 'i', 'ó': 'o', 'ú': 'u', 'ü': 'u', 'ñ': 'n', 'Á': 'A', 'É': 'E', 'Í': 'I', 'Ó': 'O', 'Ú': 'U', 'Ü': 'U', 'Ñ': 'N', 'à': 'a', 'è': 'e', 'ì': 'i', 'ò': 'o', 'ù': 'u', 'ç': 'c', 'Ç': 'C' };
    const WIN = { '–': 0x96, '—': 0x97, '•': 0x95, '…': 0x85, '“': 0x93, '”': 0x94, '‘': 0x91, '’': 0x92, '€': 0x80 };
    // Signos que Helvetica no trae: se cambian por uno parecido
    const SUST = { '→': '»', '←': '«', '✓': 'v', '✔': 'v', '✗': 'x', '✘': 'x' };
    function anchoCar(ch, negrita) {
        const tabla = negrita ? ANCHO_B : ANCHO_N;
        ch = SUST[ch] || ch;
        const b = BASE[ch] || ch;
        const c = b.charCodeAt(0);
        if (c >= 32 && c <= 126) return tabla[c - 32];
        if (ch === '·') return 278; if (ch === '•') return 350; if (ch === '–') return 556; if (ch === '—') return 1000;
        if (ch === '»' || ch === '«') return 556;
        if (ch === '¿') return 611; if (ch === '¡') return 333; if (ch === '°' || ch === 'º' || ch === 'ª') return 400;
        return 556;
    }
    const medir = (t, tam, negrita) => [...String(t)].reduce((s, ch) => s + anchoCar(ch, negrita), 0) * tam / 1000;
    // Texto a bytes WinAnsi escritos con escapes octales (el PDF queda en ASCII)
    function pdfTexto(t) {
        let s = '';
        for (let ch of String(t)) {
            ch = SUST[ch] || ch;
            let c = WIN[ch] || ch.charCodeAt(0);
            if (c > 255) c = 63; // '?'
            if (c === 40 || c === 41 || c === 92) s += '\\' + ch;
            else if (c < 32 || c > 126) s += '\\' + c.toString(8).padStart(3, '0');
            else s += String.fromCharCode(c);
        }
        return s;
    }
    function recortar(t, ancho, tam, negrita) {
        t = String(t == null ? '' : t);
        if (medir(t, tam, negrita) <= ancho) return t;
        while (t.length > 1 && medir(t + '…', tam, negrita) > ancho) t = t.slice(0, -1);
        return t + '…';
    }
    function partirLineas(t, ancho, tam, negrita) {
        const palabras = String(t == null ? '' : t).split(/\s+/).filter(Boolean);
        const lineas = [];
        let actual = '';
        for (const p of palabras) {
            const prueba = actual ? actual + ' ' + p : p;
            if (medir(prueba, tam, negrita) <= ancho || !actual) actual = prueba;
            else { lineas.push(actual); actual = p; }
        }
        if (actual) lineas.push(actual);
        return lineas.length ? lineas.map(l => recortar(l, ancho, tam, negrita)) : [''];
    }
    const num = (n) => (Math.round(n * 100) / 100).toString();
    const color = (c) => c.map(v => num(v / 255)).join(' ');

    function tamanoJPEG(b) { // ancho, alto y canales leyendo el marcador SOF
        let i = 2;
        while (i < b.length) {
            if (b[i] !== 0xFF) { i++; continue; }
            const m = b[i + 1];
            const largo = (b[i + 2] << 8) | b[i + 3];
            if ((m >= 0xC0 && m <= 0xC3) || (m >= 0xC5 && m <= 0xC7) || (m >= 0xC9 && m <= 0xCB) || (m >= 0xCD && m <= 0xCF)) {
                return { alto: (b[i + 5] << 8) | b[i + 6], ancho: (b[i + 7] << 8) | b[i + 8], canales: b[i + 9] };
            }
            i += 2 + largo;
        }
        return null;
    }

    class Pdf {
        constructor({ horizontal = false, margen = 40 } = {}) {
            this.ancho = horizontal ? 792 : 612; // carta
            this.alto = horizontal ? 612 : 792;
            this.margen = margen;
            this.paginas = [];
            this.imagenes = [];
            this.pie = null;
            this.nuevaPagina();
        }
        nuevaPagina() { this.ops = []; this.paginas.push(this.ops); this.y = this.margen; if (this.alNuevaPagina) this.alNuevaPagina(this); return this; }
        espacio(alto) { if (this.y + alto > this.alto - this.margen - 18) this.nuevaPagina(); }
        medir(t, tam = 10, negrita = false) { return medir(t, tam, negrita); }
        texto(t, x, y, { tam = 10, negrita = false, color: c = [20, 24, 32], alinear = 'izq', anchoMax = 0 } = {}) {
            let s = String(t == null ? '' : t);
            if (anchoMax) s = recortar(s, anchoMax, tam, negrita);
            let px = x;
            const w = medir(s, tam, negrita);
            if (alinear === 'centro') px = x - w / 2;
            if (alinear === 'der') px = x - w;
            this.ops.push(`BT /${negrita ? 'F2' : 'F1'} ${num(tam)} Tf ${color(c)} rg ${num(px)} ${num(this.alto - y - tam * 0.8)} Td (${pdfTexto(s)}) Tj ET`);
            return w;
        }
        // Párrafo con saltos de línea automáticos; avanza this.y
        parrafo(t, { tam = 10, negrita = false, color: c, interlineado = 1.35, x = this.margen, ancho = this.ancho - this.margen * 2 } = {}) {
            for (const l of partirLineas(t, ancho, tam, negrita)) {
                this.espacio(tam * interlineado);
                this.texto(l, x, this.y, { tam, negrita, color: c });
                this.y += tam * interlineado;
            }
        }
        linea(x1, y1, x2, y2, { grosor = 0.6, color: c = [176, 184, 200] } = {}) {
            this.ops.push(`${num(grosor)} w ${color(c)} RG ${num(x1)} ${num(this.alto - y1)} m ${num(x2)} ${num(this.alto - y2)} l S`);
        }
        rect(x, y, w, h, { relleno = null, borde = null, grosor = 0.6 } = {}) {
            const r = `${num(x)} ${num(this.alto - y - h)} ${num(w)} ${num(h)} re`;
            if (relleno && borde) this.ops.push(`${color(relleno)} rg ${color(borde)} RG ${num(grosor)} w ${r} B`);
            else if (relleno) this.ops.push(`${color(relleno)} rg ${r} f`);
            else if (borde) this.ops.push(`${color(borde)} RG ${num(grosor)} w ${r} S`);
        }
        imagenJPEG(bytes, x, y, w, h) {
            const info = tamanoJPEG(bytes);
            if (!info) return;
            let idx = this.imagenes.findIndex(im => im.bytes === bytes);
            if (idx < 0) { this.imagenes.push({ bytes, ...info }); idx = this.imagenes.length - 1; }
            this.ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(this.alto - y - h)} cm /Im${idx} Do Q`);
        }
        // columnas: [{titulo, ancho, alinear}]; filas: [[...]]; colores por fila opcionales: filaColor(i, fila)
        tabla({ columnas, filas, tam = 9, alto = 16, x = this.margen, filaColor = null }) {
            const total = columnas.reduce((s, c) => s + c.ancho, 0);
            const encabezado = () => {
                this.rect(x, this.y, total, alto, { relleno: [229, 234, 243], borde: [176, 184, 200] });
                let cx = x;
                columnas.forEach(c => {
                    const tx = c.alinear === 'der' ? cx + c.ancho - 4 : c.alinear === 'centro' ? cx + c.ancho / 2 : cx + 4;
                    this.texto(c.titulo, tx, this.y + (alto - tam) / 2, { tam, negrita: true, alinear: c.alinear || 'izq', anchoMax: c.ancho - 8 });
                    cx += c.ancho;
                });
                this.y += alto;
            };
            this.espacio(alto * 2);
            encabezado();
            filas.forEach((f, i) => {
                if (this.y + alto > this.alto - this.margen - 18) { this.nuevaPagina(); encabezado(); }
                const fondo = filaColor ? filaColor(i, f) : (i % 2 ? [247, 249, 252] : null);
                this.rect(x, this.y, total, alto, { relleno: fondo, borde: [210, 216, 228] });
                let cx = x;
                columnas.forEach((c, k) => {
                    const tx = c.alinear === 'der' ? cx + c.ancho - 4 : c.alinear === 'centro' ? cx + c.ancho / 2 : cx + 4;
                    this.texto(f[k], tx, this.y + (alto - tam) / 2, { tam, alinear: c.alinear || 'izq', anchoMax: c.ancho - 8 });
                    cx += c.ancho;
                });
                this.y += alto;
            });
        }
        terminar() {
            const objs = [];
            const add = (s) => { objs.push(s); return objs.length; };
            const catalogo = add(null), paginasObj = add(null);
            const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
            const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
            const imgs = this.imagenes.map(im => add({ im }));
            const total = this.paginas.length;
            const kids = [];
            this.paginas.forEach((ops, i) => {
                const lista = [...ops];
                if (this.pie !== false) {
                    const t = typeof this.pie === 'string' ? this.pie : '';
                    const yPie = this.alto - 22;
                    if (t) lista.push(`BT /F1 8 Tf ${color([90, 98, 112])} rg ${num(this.margen)} ${num(22)} Td (${pdfTexto(recortar(t, this.ancho - this.margen * 2 - 80, 8, false))}) Tj ET`);
                    const pag = `Página ${i + 1} de ${total}`;
                    lista.push(`BT /F1 8 Tf ${color([90, 98, 112])} rg ${num(this.ancho - this.margen - medir(pag, 8, false))} ${num(22)} Td (${pdfTexto(pag)}) Tj ET`);
                    void yPie;
                }
                const contenido = lista.join('\n');
                const cont = add({ stream: contenido });
                const recursosImg = imgs.length ? `/XObject << ${imgs.map((n, k) => `/Im${k} ${n} 0 R`).join(' ')} >>` : '';
                kids.push(add(`<< /Type /Page /Parent ${paginasObj} 0 R /MediaBox [0 0 ${this.ancho} ${this.alto}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> ${recursosImg} >> /Contents ${cont} 0 R >>`));
            });
            objs[catalogo - 1] = `<< /Type /Catalog /Pages ${paginasObj} 0 R >>`;
            objs[paginasObj - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

            const partes = [];
            let largo = 0;
            const offsets = [];
            const push = (u8) => { partes.push(u8); largo += u8.length; };
            push(utf8('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'));
            objs.forEach((o, i) => {
                offsets.push(largo);
                if (o && o.stream !== undefined) {
                    const datos = utf8(o.stream);
                    push(utf8(`${i + 1} 0 obj\n<< /Length ${datos.length} >>\nstream\n`)); push(datos); push(utf8('\nendstream\nendobj\n'));
                } else if (o && o.im) {
                    const im = o.im;
                    const cs = im.canales === 1 ? '/DeviceGray' : im.canales === 4 ? '/DeviceCMYK' : '/DeviceRGB';
                    push(utf8(`${i + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${im.ancho} /Height ${im.alto} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`));
                    push(im.bytes); push(utf8('\nendstream\nendobj\n'));
                } else {
                    push(utf8(`${i + 1} 0 obj\n${o}\nendobj\n`));
                }
            });
            const xref = largo;
            push(utf8(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`));
            push(utf8(`trailer\n<< /Size ${objs.length + 1} /Root ${catalogo} 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
            return unir(partes);
        }
    }

    // ---------------- Descargar en el navegador ----------------
    function descargar(bytes, nombre, tipo) {
        const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: tipo || 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = nombre;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
    const nombreArchivo = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');

    // Encabezado institucional común (escudo + nombre + título + subtítulos)
    function encabezado(doc, { escudo, titulo, lineas = [] }) {
        const m = doc.margen;
        if (escudo) doc.imagenJPEG(escudo, m, doc.y, 46, 46);
        const x = escudo ? m + 56 : m;
        doc.texto('U.E. INSTITUTO ELENA DE BUENO', x, doc.y + 2, { tam: 9, negrita: true, color: [20, 48, 107] });
        doc.texto(titulo, x, doc.y + 15, { tam: 15, negrita: true, color: [20, 24, 32], anchoMax: doc.ancho - x - m });
        lineas.forEach((l, i) => doc.texto(l, x, doc.y + 34 + i * 12, { tam: 9, color: [74, 82, 99], anchoMax: doc.ancho - x - m }));
        doc.y += Math.max(54, 38 + lineas.length * 12) + 6;
        doc.linea(m, doc.y, doc.ancho - m, doc.y, { grosor: 1.2, color: [20, 48, 107] });
        doc.y += 12;
    }

    return { zip, excel, Pdf, descargar, nombreArchivo, encabezado, crc32 };
});
