const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const yaml = require('js-yaml');
const pc = require('picocolors');
const Table = require('cli-table3');
const console = require('console');

/**
 * Extrahiert das YAML-Frontmatter aus der Markdown-Datei und parst es zu einem Objekt.
 */
function parseMarkdownLog(filePath) {
    const fileContent = fs.readFileSync(filePath, 'utf-8');
    const frontmatterRegex = /^---([\s\S]*?)---/;
    const match = fileContent.match(frontmatterRegex);
    
    if (!match) {
        throw new Error('Kein gültiges Frontmatter in der Datei gefunden.');
    }
    
    const yamlContent = match[1];
    return yaml.load(yamlContent);
}

/**
 * Generiert einen Standard JSON-Base64 Export-Code.
 */
function generateStandardBase64(logData) {
    const jsonString = JSON.stringify(logData);
    const base64Part = Buffer.from(jsonString, 'utf-8').toString('base64');
    return `SSRP-LOG-${base64Part}`;
}

/**
 * Generiert einen mit zlib komprimierten Base64 Export-Code.
 */
function generateCompressedBase64(logData) {
    const jsonString = JSON.stringify(logData);
    const compressedBuffer = zlib.deflateSync(jsonString);
    const base64Part = compressedBuffer.toString('base64');
    return `SSRP-COMP-${base64Part}`;
}

module.exports = {
    parseMarkdownLog,
    generateStandardBase64,
    generateCompressedBase64
};

// ==========================================
// CLI ARGUMENTEN-VERARBEITUNG
// ==========================================
if (require.main === module) {
    const args = process.argv.slice(2);

    if (args.length === 0) {
        console.error(pc.red('\n❌ Fehler: Bitte gib mindestens eine Datei oder ein Suchmuster an.'));
        console.log(pc.cyan('Verwendung: ') + pc.white('node codegen.js <datei1.md> <datei2.md> ... oder node codegen.js "logs/*"'));
        process.exit(1);
    }

    // Wildcards auflösen mit fs.globSync (unterstützt Schrägstriche für Windows/Linux konsistent)
    const files = [];
    args.forEach(arg => {
        // Ersetzt Backslashes für das Glob-Pattern, falls Windows-Pfade übergeben werden
        const normalizedPattern = arg.replace(/\\/g, '/');
        try {
            const matchedFiles = fs.globSync(normalizedPattern);
            if (matchedFiles.length > 0) {
                files.push(...matchedFiles);
            } else if (fs.existsSync(arg) && fs.statSync(arg).isFile()) {
                // Fallback, falls es kein Pattern war, sondern ein direkter Dateipfad
                files.push(arg);
            } else {
                console.warn(pc.yellow(`⚠️  Hinweis: Keine Dateien gefunden für Argument "${arg}"`));
            }
        } catch (e) {
            // Fallback für ältere Node.js Versionen ohne fs.globSync oder bei Fehlern
            if (fs.existsSync(arg) && fs.statSync(arg).isFile()) {
                files.push(arg);
            } else {
                console.error(pc.red(`❌ Fehler beim Verarbeiten des Musters "${arg}": ${e.message}`));
            }
        }
    });

    if (files.length === 0) {
        console.error(pc.red('\n❌ Fehler: Es wurden keine gültigen Dateien gefunden.'));
        process.exit(1);
    }

    files.forEach((fileArg, index) => {
        const resolvedPath = path.resolve(fileArg);
        const fileName = path.basename(resolvedPath);

        console.log('\n' + pc.bold(pc.cyan(`┠─ [${index + 1}/${files.length}] Verarbeite Datei: ${pc.yellow(fileName)}`)));

        try {
            if (!fs.existsSync(resolvedPath)) {
                throw new Error('Datei existiert nicht.');
            }

            const logData = parseMarkdownLog(resolvedPath);
            
            const standardCode = generateStandardBase64(logData);
            const compressedCode = generateCompressedBase64(logData);
            const savings = ((1 - (compressedCode.length / standardCode.length)) * 100).toFixed(1);

            // Detail-Tabelle erstellen
            const table = new Table({
                head: [pc.bold('Typ'), pc.bold('Länge (Zeichen)'), pc.bold('Vorschau (erste 30 Z.)')],
                colWidths: [15, 18, 40]
            });

            table.push(
                [pc.blue('Standard'), standardCode.length, `${standardCode.substring(0, 30)}...`],
                [pc.magenta('Komprimiert'), compressedCode.length, `${compressedCode.substring(0, 30)}...`]
            );

            console.log(table.toString());
            
            // Highlight-Ausgabe für den optimierten Code
            console.log(pc.green(`└─▶ `) + pc.bold(`Effizienz: `) + pc.bgGreen(pc.black(` -${savings}% `)) + pc.green(` Speicherplatz gespart!`));
            console.log(pc.bold(`Generierter Code:`))
            console.log(pc.yellow(standardCode) + '\n');
            console.log(pc.bold('Generierter Code (Komprimiert):'));
            console.log(pc.yellow(compressedCode) + '\n');

        } catch (error) {
            console.error(pc.red(`  ❌ Fehler bei Datei "${fileName}": ${error.message}`));
        }
    });
}