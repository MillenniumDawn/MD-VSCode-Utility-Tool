import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
function generate(name: string) {
    const en: Record<string, string> = require('../out/i18n/en').default;
    const zhCn: Record<string, string> = require('../out/i18n/' + name).default;

    const result = { ...en, ...zhCn };

    fs.writeFileSync('./i18n/' + name + '.ts',
        `import { __table } from './en';
/*eslint sort-keys: "warn"*/
const table: Partial<typeof __table> = ` +
        JSON.stringify(result, Object.keys(result).sort(), 4) +
        `;

export default table;
`
        );
}

generate('zh-cn');
generate('ko');
generate('ru');
generate('template');
