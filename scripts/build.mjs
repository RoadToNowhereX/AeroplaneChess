/**
 * 零依赖打包脚本：将 AeroplaneChess 编译输出为单个可直接导入酒馆助手脚本库的 JS 文件
 * 用法：node scripts/build.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

function readText(relPath) {
    return fs.readFileSync(path.join(projectRoot, relPath), 'utf8');
}

function escapeInlineScript(jsCode) {
    return jsCode.replace(/<\/script>/gi, '<\\/script>');
}

function buildBoardHtml() {
    let html = readText('index.html');
    const cssInit = readText('css/init.css');
    const cssCommon = readText('css/common.css');
    const cssIndex = readText('css/index.css');

    const jsCoord = escapeInlineScript(readText('js/Coord.js'));
    const jsCellData = escapeInlineScript(readText('js/CellData.js'));
    const jsOption = escapeInlineScript(readText('js/Option.js'));
    const jsRule = escapeInlineScript(readText('js/Rule.js'));
    const jsIndex = escapeInlineScript(readText('js/index.js'));

    const inlineCss = `<style>\n${cssInit}\n${cssCommon}\n${cssIndex}\n</style>`;
    const inlineJs = `<script>\n${jsCoord}\n${jsCellData}\n${jsOption}\n${jsRule}\n${jsIndex}\n</script>`;

    // 移除原始外部 stylesheet 与 script 引用并注入内联包
    html = html
        .replace(/<link\s+rel="stylesheet"\s+href="css\/init\.css"\s*\/?>\r?\n?/i, '')
        .replace(/<link\s+rel="stylesheet"\s+href="css\/common\.css"\s*\/?>\r?\n?/i, '')
        .replace(/<link\s+rel="stylesheet"\s+href="css\/index\.css"\s*\/?>\r?\n?/i, `${inlineCss}\n`)
        .replace(/<script\s+type="text\/javascript"\s+src="js\/Coord\.js"><\/script>\r?\n?/i, '')
        .replace(/<script\s+type="text\/javascript"\s+src="js\/CellData\.js"><\/script>\r?\n?/i, '')
        .replace(/<script\s+type="text\/javascript"\s+src="js\/Option\.js"><\/script>\r?\n?/i, '')
        .replace(/<script\s+type="text\/javascript"\s+src="js\/Rule\.js"><\/script>\r?\n?/i, '')
        .replace(/<script\s+type="text\/javascript"\s+src="js\/index\.js"><\/script>\r?\n?/i, `${inlineJs}\n`);

    return html;
}

export function buildSingleFileBundle() {
    const boardHtml = buildBoardHtml();
    const bridgeCode = readText('src/tavern-bridge.js');
    const floatingUiCode = readText('src/floating-ui.js');

    const serializedHtml = JSON.stringify(boardHtml).replace(/<\/script>/gi, '<\\/script>');

    const output = `// ==UserScript==
// @name         飞行棋（SillyTavern 酒馆助手悬浮弹窗版）
// @description  在酒馆界面生成可拖拽悬浮气泡，点击展开飞行棋弹窗；支持自定义角色名、格子事件文本、自动/手动回合以及一轮后自动汇报位置到输入框。
// @version      1.0.0
// ==/UserScript==
/**
 * 导入说明：
 * 1. 打开 SillyTavern -> 扩展 -> 酒馆助手 (JS-Slash-Runner) -> 脚本库
 * 2. 新建一个脚本（全局脚本或角色脚本），将本文件完整内容粘贴/导入并启用即可。
 */
(function () {
    'use strict';

    var BOARD_HTML = ${serializedHtml};

${bridgeCode}

${floatingUiCode}

    function bootstrap() {
        var root = typeof window !== 'undefined' ? window : globalThis;
        var bridge = root.AeroplaneTavernBridge.createTavernBridge();
        root.__AeroplaneTavernInstance = root.AeroplaneFloatingUI.mountFloatingChess({
            bridge: bridge,
            boardHtml: BOARD_HTML
        });
    }

    if (typeof $ === 'function') {
        $(bootstrap);
    } else if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', bootstrap);
        } else {
            bootstrap();
        }
    } else {
        bootstrap();
    }
})();
`;

    const distDir = path.join(projectRoot, 'dist');
    fs.mkdirSync(distDir, { recursive: true });
    const outPath = path.join(distDir, 'aeroplane-chess-tavern.js');
    fs.writeFileSync(outPath, output, 'utf8');
    return { outPath, sizeBytes: Buffer.byteLength(output, 'utf8'), boardHtml };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    const res = buildSingleFileBundle();
    console.log(`Built ${res.outPath} (${(res.sizeBytes / 1024).toFixed(2)} KB)`);
}
