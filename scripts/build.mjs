/**
 * 零依赖打包脚本：将 AeroplaneChess 编译输出为单个可直接导入酒馆助手脚本库的 JS 文件
 * 用法：node scripts/build.mjs [--check]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const OUTPUT_REL = path.join('dist', 'aeroplane-chess-tavern.js');

const STYLESHEET_PATTERN = /[ \t]*<link\s+rel="stylesheet"\s+href="([^"]+)"\s*\/?>\r?\n?/gi;
const SCRIPT_PATTERN = /[ \t]*<script\s+type="text\/javascript"\s+src="([^"]+)"><\/script>\r?\n?/gi;

function readText(relPath) {
    return fs.readFileSync(path.join(projectRoot, relPath), 'utf8');
}

function escapeInlineScript(jsCode) {
    return jsCode.replace(/<\/script>/gi, '<\\/script>');
}

function collectMatches(html, pattern) {
    const refs = [];
    html.replace(pattern, (match, ref) => {
        refs.push(ref);
        return match;
    });
    return refs;
}

/**
 * 按 index.html 中的引用顺序内联全部样式与脚本，避免构建脚本与页面各维护一份文件清单
 */
function buildBoardHtml() {
    let html = readText('index.html');

    const cssRefs = collectMatches(html, STYLESHEET_PATTERN);
    const jsRefs = collectMatches(html, SCRIPT_PATTERN);
    if (cssRefs.length === 0) {
        throw new Error('index.html 中未找到样式表引用');
    }
    if (jsRefs.length === 0) {
        throw new Error('index.html 中未找到脚本引用');
    }

    const inlineCss = `<style>\n${cssRefs.map(readText).join('\n')}\n</style>`;
    const inlineJs = `<script>\n${jsRefs.map((ref) => escapeInlineScript(readText(ref))).join('\n')}\n</script>`;

    let cssInjected = false;
    html = html.replace(STYLESHEET_PATTERN, () => {
        if (cssInjected) return '';
        cssInjected = true;
        return inlineCss + '\n';
    });

    let jsInjected = false;
    html = html.replace(SCRIPT_PATTERN, () => {
        if (jsInjected) return '';
        jsInjected = true;
        return inlineJs + '\n';
    });

    return html;
}

function getBundleVersion() {
    try {
        return JSON.parse(readText('package.json')).version || '1.0.0';
    } catch (_) {
        return '1.0.0';
    }
}

export function buildBundleContent() {
    const boardHtml = buildBoardHtml();
    const bridgeCode = readText('src/tavern-bridge.js');
    const floatingUiCode = readText('src/floating-ui.js');
    const version = getBundleVersion();
    const serializedHtml = JSON.stringify(boardHtml).replace(/<\/script>/gi, '<\\/script>');

    const output = `// ==UserScript==
// @name         飞行棋（SillyTavern 酒馆助手悬浮弹窗版）
// @description  在酒馆界面生成可拖拽悬浮气泡，点击展开飞行棋弹窗；支持自定义角色名、格子事件文本、自动/手动回合以及一轮后自动汇报位置到输入框。
// @version      ${version}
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
        // 酒馆页面骨架未就绪时稍后重试，避免挂载失败导致悬浮按钮不出现
        if (!bridge.hostDocument || !bridge.hostDocument.body) {
            if (typeof root.setTimeout === 'function') {
                root.setTimeout(bootstrap, 150);
            }
            return;
        }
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

    return { boardHtml, output, version };
}

export function buildSingleFileBundle(options = {}) {
    const { boardHtml, output, version } = buildBundleContent();
    const outPath = path.join(projectRoot, OUTPUT_REL);

    if (options.write !== false) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, output, 'utf8');
    }

    return {
        outPath,
        sizeBytes: Buffer.byteLength(output, 'utf8'),
        boardHtml,
        output,
        version
    };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    const checkMode = process.argv.includes('--check');
    const res = buildSingleFileBundle({ write: !checkMode });
    if (checkMode) {
        const existing = fs.existsSync(res.outPath) ? fs.readFileSync(res.outPath, 'utf8') : '';
        if (existing !== res.output) {
            console.error('dist 产物已过期，请运行 npm run build 重新生成。');
            process.exit(1);
        }
        console.log('dist 产物与源码一致。');
    } else {
        console.log(`Built ${res.outPath} (${(res.sizeBytes / 1024).toFixed(2)} KB)`);
    }
}
