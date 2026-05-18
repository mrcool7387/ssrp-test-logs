const fs = require('fs');
const path = require('path');
const pc = require('picocolors');

const { parseMarkdownLog, generateStandardBase64, generateCompressedBase64 } = require('./codegen.js');
const { parseCode } = require('./codereader.js');

/**
 * Vergleicht zwei Objekte tiefenunabhängig auf exakte Gleichheit der Werte.
 */
function deepEqual(obj1, obj2) {
    return JSON.stringify(obj1) === JSON.stringify(obj2);
}

// CLI Argumenten-Verarbeitung
const args = process.argv.slice(2);

if (args.length === 0) {
    console.error(pc.red('\n❌ Fehler: Bitte gib mindestens eine Datei oder ein Suchmuster zum Validieren an.'));
    console.log(pc.cyan('Verwendung: ') + pc.white('node codevalidator.js <datei1.md> ... oder node codevalidator.js "logs/*"\n'));
    process.exit(1);
}

// Wildcards auflösen mit fs.globSync
const files = [];
args.forEach(arg => {
    const normalizedPattern = arg.replace(/\\/g, '/');
    try {
        const matchedFiles = fs.globSync(normalizedPattern);
        if (matchedFiles.length > 0) {
            files.push(...matchedFiles);
        } else if (fs.existsSync(arg) && fs.statSync(arg).isFile()) {
            files.push(arg);
        } else {
            console.warn(pc.yellow(`⚠️  Hinweis: Keine Dateien gefunden für Argument "${arg}"`));
        }
    } catch (e) {
        if (fs.existsSync(arg) && fs.statSync(arg).isFile()) {
            files.push(arg);
        } else {
            console.error(pc.red(`❌ Fehler beim Verarbeiten des Musters "${arg}": ${e.message}`));
        }
    }
});

if (files.length === 0) {
    console.error(pc.red('\n❌ Fehler: Es wurden keine zu validierenden Dateien gefunden.'));
    process.exit(1);
}

console.log('\n' + pc.bold(pc.bgMagenta(pc.black(' 🧪 STARTE INTEGRITÄTS-VALIDIERUNG '))));
console.log(`${pc.gray('Verarbeite insgesamt:')} ${files.length} Datei(en)\n`);

let totalPassed = 0;
let totalFailed = 0;
const failureDetails = [];

// Schleife über jede gefundene Datei
files.forEach((fileArg, index) => {
    const resolvedPath = path.resolve(fileArg);
    const fileName = path.basename(resolvedPath);

    console.log(pc.bold(pc.cyan(`┠─ [${index + 1}/${files.length}] Validierung für: ${pc.yellow(fileName)}`)));

    try {
        if (!fs.existsSync(resolvedPath)) {
            throw new Error('Datei existiert nicht.');
        }

        // 1. Originale Daten einlesen
        const originalData = parseMarkdownLog(resolvedPath);
        console.log(`  ${pc.green('✔')} ${pc.gray('Schritt 1:')} Markdown erfolgreich eingelesen und geparst.`);

        // 2. Codes generieren
        const standardCode = generateStandardBase64(originalData);
        const compressedCode = generateCompressedBase64(originalData);
        console.log(`  ${pc.green('✔')} ${pc.gray('Schritt 2:')} Export-Codes erfolgreich generiert.`);

        // 3. Codes wieder degenerieren (einlesen)
        const decodedStandardData = parseCode(standardCode);
        const decodedCompressedData = parseCode(compressedCode);
        console.log(`  ${pc.green('✔')} ${pc.gray('Schritt 3:')} Daten erfolgreich re-importiert.`);

        // 4. Daten-Integrität prüfen
        const standardValid = deepEqual(originalData, decodedStandardData);
        const compressedValid = deepEqual(originalData, decodedCompressedData);

        console.log(`    ${standardValid ? pc.green('● PASSED') : pc.red('● FAILED')} ${pc.white('Standard Base64 Match')}`);
        console.log(`    ${compressedValid ? pc.green('● PASSED') : pc.red('● FAILED')} ${pc.white('Komprimiert zlib Match')}`);

        if (standardValid && compressedValid) {
            console.log(`  ${pc.green('▶')} ${pc.bold(pc.green('Datei erfolgreich validiert.'))}\n`);
            totalPassed++;
        } else {
            console.log(`  ${pc.red('▶')} ${pc.bold(pc.red('Datei enthält Abweichungen!'))}\n`);
            totalFailed++;
            failureDetails.push(`${fileName} (Integritätsprüfung fehlgeschlagen)`);
        }

    } catch (error) {
        console.error(`  ${pc.red('❌ Fehler während der Validierung:')} ${error.message}\n`);
        totalFailed++;
        failureDetails.push(`${fileName} (Fehler: ${error.message})`);
    }
});

// ==========================================
// ZUSAMMENFASSUNG (REPORT)
// ==========================================
console.log(pc.bold('=================================================='));
console.log(pc.bold('📊 ZUSAMMENFASSUNG DER VALIDIERUNG'));
console.log(pc.bold('=================================================='));
console.log(`Erfolgreich:   ${pc.green(totalPassed)}`);
console.log(`Fehlgeschlagen: ${totalFailed > 0 ? pc.red(totalFailed) : pc.green(totalFailed)}`);

if (totalFailed > 0) {
    console.log('\n' + pc.bold(pc.bgRed(pc.black(' FAILURE '))) + pc.red(` Nicht alle Dateien konnten erfolgreich validiert werden!`));
    console.log(pc.red('Details zu den Fehlern:'));
    failureDetails.forEach(detail => console.log(pc.red(`  - ${detail}`)));
    console.log();
    process.exit(1);
} else {
    console.log('\n' + pc.bold(pc.bgGreen(pc.black(' SUCCESS '))) + pc.green(' Alle Dateien sind zu 100% verlustfrei und valide!\n'));
}