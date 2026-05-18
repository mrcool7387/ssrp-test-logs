const zlib = require('zlib');
const pc = require('picocolors');

/**
 * Decodiert einen SSRP-Export-Code (Standard oder Komprimiert) zurück in ein JavaScript-Objekt.
 */
function parseCode(code) {
    if (code.startsWith('SSRP-LOG-')) {
        const base64Part = code.replace('SSRP-LOG-', '');
        const jsonString = Buffer.from(base64Part, 'base64').toString('utf-8');
        return JSON.parse(jsonString);
    } 
    
    if (code.startsWith('SSRP-COMP-')) {
        const base64Part = code.replace('SSRP-COMP-', '');
        const buffer = Buffer.from(base64Part, 'base64');
        const decompressed = zlib.inflateSync(buffer);
        return JSON.parse(decompressed.toString('utf-8'));
    }

    throw new Error('Unbekanntes Code-Format. Code muss mit "SSRP-LOG-" oder "SSRP-COMP-" beginnen.');
}

module.exports = { parseCode };

// CLI-Modus
if (require.main === module) {
    const codeArg = process.argv[2];
    if (!codeArg) {
        console.error(pc.red('\n❌ Fehler: Bitte gib einen Code zum Decodieren an.'));
        console.log(pc.cyan('Verwendung: ') + pc.white('node codereader.js <DEIN_CODE>\n'));
        process.exit(1);
    }

    try {
        console.log(pc.cyan('\n⏳ Analysiere und decodiere Code...'));
        
        const type = codeArg.startsWith('SSRP-COMP-') ? pc.magenta('Komprimiert (zlib)') : pc.blue('Standard (Base64)');
        console.log(`${pc.bold('Erkanntes Format:')} ${type}`);

        const decodedData = parseCode(codeArg);
        
        console.log('\n' + pc.bold(pc.green('📦 Decodierter Inhalt (JSON):')));
        // Schöne, eingerückte JSON-Ausgabe mit farbigen Keys über Regex
        const jsonString = JSON.stringify(decodedData, null, 2);
        const coloredJson = jsonString.replace(
            /("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
            (match) => {
                if (/^"/.test(match)) {
                    if (/:$/.test(match)) {
                        return pc.cyan(match); // Keys
                    }
                    return pc.green(match); // Strings
                }
                return pc.yellow(match); // Zahlen, Booleans
            }
        );
        
        console.log(coloredJson + '\n');
    } catch (error) {
        console.error(pc.red(`\n❌ Fehler beim Decodieren: ${error.message}\n`));
    }
}