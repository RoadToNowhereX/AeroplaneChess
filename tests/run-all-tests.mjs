/**
 * 自动化验证套件：校验单文件构建、飞行棋核心规则、Bug 回归、战报生成与酒馆宿主桥接生命周期
 * 用法：node tests/run-all-tests.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const Coord = require('../js/Coord.js');
const CellData = require('../js/CellData.js');
const { PlaneOption } = require('../js/Option.js');
const RuleEngine = require('../js/Rule.js');
const TavernBridge = require('../src/tavern-bridge.js');
const { buildSingleFileBundle } = await import('../scripts/build.mjs');

let passed = 0;
async function test(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`✓ ${name}`);
    } catch (err) {
        console.error(`✗ ${name}`);
        throw err;
    }
}

// 1. 构建产物校验
await test('Build produces self-contained single JS file without external refs or syntax errors', () => {
    const { outPath, sizeBytes, boardHtml } = buildSingleFileBundle();
    assert.ok(fs.existsSync(outPath), 'dist bundle file should exist');
    assert.ok(sizeBytes > 10000, 'bundle size should be non-trivial');
    assert.ok(!/href="css\//i.test(boardHtml), 'boardHtml must inline all CSS');
    assert.ok(!/src="js\//i.test(boardHtml), 'boardHtml must inline all JS');
    assert.equal((boardHtml.match(/<style>/gi) || []).length, 1, 'boardHtml should inline exactly one style block');
    assert.equal((boardHtml.match(/<script>/gi) || []).length, 1, 'boardHtml should inline exactly one script block');
    assert.ok(!/<\/script>/i.test(fs.readFileSync(outPath, 'utf8')), 'outer bundle JS must not contain literal </script>');

    // 校验生成的 JS 文件语法合法
    execFileSync(process.execPath, ['--check', outPath]);
});

// 2. Option 与 setFirstUser 修复验证
await test('PlaneOption.setFirstUser skips closed colors and preserves custom names & roleType', () => {
    const opt = new PlaneOption();
    opt.userList[0].state = 'close';
    opt.userList[0].roleType = 'close';
    opt.userList[1].state = 'normal';
    opt.userList[1].name = '芙宁娜';
    opt.userList[1].roleType = 'npc_auto';

    const first = opt.setFirstUser();
    assert.equal(first, 'blue');
    assert.equal(opt.currentUser, 'blue');
    assert.equal(opt.getDisplayName('blue'), '芙宁娜(蓝方)');

    const roundTrip = new PlaneOption();
    roundTrip.fromJSON(opt.toJSON());
    assert.equal(roundTrip.getUser('blue').name, '芙宁娜');
    assert.equal(roundTrip.getUser('blue').roleType, 'npc_auto');
});

// 3. 路径映射与回弹规则验证
await test('RuleEngine computes wrap-around, runway entry, and overshoot bounce accurately', () => {
    assert.equal(RuleEngine.stepToCoordId('red', 1), 1);
    assert.equal(RuleEngine.stepToCoordId('red', 50), 50);
    assert.equal(RuleEngine.stepToCoordId('red', 51), 61);
    assert.equal(RuleEngine.stepToCoordId('red', 56), 66);

    assert.equal(RuleEngine.stepToCoordId('blue', 1), 14);
    assert.equal(RuleEngine.stepToCoordId('blue', 39), 52);
    assert.equal(RuleEngine.stepToCoordId('blue', 40), 1);
    assert.equal(RuleEngine.stepToCoordId('blue', 50), 11);
    assert.equal(RuleEngine.stepToCoordId('blue', 51), 71);

    // 终点前超步折返：step=54 掷出 5 -> 55 -> 56 -> 55 -> 54 -> 53 (coordId 63)
    const piece = { id: 1, color: 'red', state: 'running', coordId: 64, step: 54 };
    const sim = RuleEngine.simulatePieceMove(piece, 5, { red: [piece], blue: [], yellow: [], green: [] });
    assert.equal(sim.bounced, true);
    assert.equal(sim.finalStep, 53);
    assert.equal(sim.finalCoordId, 63);
    assert.equal(sim.finalState, 'running');
});

// 4. 超级飞跃、同色连跳与跨跑道击落验证
await test('RuleEngine handles super-jump, chained jump, and cross-runway capture', () => {
    // 绿方在 step=14 (coord 1) 掷 4 -> 落 coord 5 (绿方超级飞跃起点 -> 17 -> 同色再跳 +4 -> 21)
    const greenPiece = { id: 1, color: 'green', state: 'running', coordId: 1, step: 14 };
    // 蓝方在跑道 #73，会被绿方 5->17 超级飞跃跨线击落
    const blueRunwayVictim = { id: 2, color: 'blue', state: 'running', coordId: 73, step: 53 };
    const sim = RuleEngine.simulatePieceMove(greenPiece, 4, {
        red: [],
        blue: [blueRunwayVictim],
        yellow: [],
        green: [greenPiece]
    });
    assert.equal(sim.didSuperJump, true);
    assert.equal(sim.captures.length, 1);
    assert.equal(sim.captures[0].color, 'blue');
    assert.equal(sim.captures[0].coordId, 73);
    assert.equal(sim.finalCoordId, 17);
});

// 4b. 同色跳跃与超级飞跃的链式结算验证
await test('RuleEngine chains same-color jump and super-jump in both directions', () => {
    // 绿色：落点 5 触发超级飞跃到 17，17 非拐点再前跳 +4 到 21（step 34）
    const greenPiece = { id: 1, color: 'green', state: 'running', coordId: 1, step: 14 };
    const greenSim = RuleEngine.simulatePieceMove(greenPiece, 4, {
        red: [],
        blue: [],
        yellow: [],
        green: [greenPiece]
    });
    assert.equal(greenSim.didSuperJump, true);
    assert.equal(greenSim.didJump, true);
    assert.equal(greenSim.finalStep, 34);
    assert.equal(greenSim.finalCoordId, 21);

    // 红色：落点 14 同色前跳到 18，18 为超级飞跃起点再 +12 到 30
    const redPiece = { id: 1, color: 'red', state: 'running', coordId: 10, step: 10 };
    const redSim = RuleEngine.simulatePieceMove(redPiece, 4, {
        red: [redPiece],
        blue: [],
        yellow: [],
        green: []
    });
    assert.equal(redSim.didJump, true);
    assert.equal(redSim.didSuperJump, true);
    assert.equal(redSim.finalStep, 30);
    assert.equal(redSim.finalCoordId, 30);
    const lastTwoSteps = redSim.steps.slice(-2);
    assert.equal(lastTwoSteps[0].isJump, true);
    assert.equal(lastTwoSteps[1].isSuperJump, true);
});

// 5. 三连 6 惩罚修复验证（不回收已胜利棋子）
await test('RuleEngine.applyTripleSixPenalty returns only ready/running pieces and keeps win pieces', () => {
    const pieces = [
        { id: 1, color: 'red', state: 'win', coordId: 66, step: 56 },
        { id: 2, color: 'red', state: 'running', coordId: 12, step: 12 },
        { id: 3, color: 'red', state: 'ready', coordId: 0, step: 0 },
        { id: 4, color: 'red', state: 'unready', coordId: 0, step: 0 }
    ];
    const returned = RuleEngine.applyTripleSixPenalty(pieces);
    assert.deepEqual(returned, [2, 3]);
    assert.equal(pieces[0].state, 'win');
    assert.equal(pieces[1].state, 'unready');
    assert.equal(pieces[2].state, 'unready');
});

// 6. 自动角色选子策略验证
await test('RuleEngine.chooseBestNpcPiece prioritizes winning or capturing moves', () => {
    const pieces = [
        { id: 1, color: 'blue', state: 'running', coordId: 72, step: 52 },
        { id: 2, color: 'blue', state: 'running', coordId: 74, step: 54 }
    ];
    const best = RuleEngine.chooseBestNpcPiece(pieces, 2, [6], { red: [], blue: pieces, yellow: [], green: [] });
    assert.equal(best.id, 2); // step 54 + 2 = 56 直接胜利
});

// 7. 格子自定义文本与位置汇总战报验证
await test('CellData & buildRoundReportText include custom cell labels in round summary', () => {
    // 跑道 ID 应统一从 RuleEngine.RUNWAY_BASE 派生
    const redRunwayIds = CellData.getCellMetadataList()
        .filter((item) => item.group === 'red')
        .map((item) => item.id);
    assert.deepEqual(redRunwayIds, [61, 62, 63, 64, 65, 66]);

    const custom = CellData.applyCellInfoData({
        18: '惩罚区：真心话',
        100: '红方起飞坪'
    });
    assert.equal(custom[18], '惩罚区：真心话');
    assert.equal(custom[1], 'empty');

    const snapshot = {
        roundNumber: 2,
        currentUser: 'red',
        settings: { reportFormat: 'compact' },
        players: [
            { color: 'red', name: '旅行者', roleType: 'player', state: 'normal' },
            { color: 'blue', name: '派蒙', roleType: 'npc_auto', state: 'normal' },
            { color: 'yellow', name: '黄方', roleType: 'close', state: 'close' }
        ],
        pieces: {
            red: [
                { id: 1, color: 'red', state: 'ready', coordId: 0, step: 0 },
                { id: 2, color: 'red', state: 'unready', coordId: 0, step: 0 }
            ],
            blue: [
                { id: 1, color: 'blue', state: 'running', coordId: 18, step: 5 },
                { id: 2, color: 'blue', state: 'unready', coordId: 0, step: 0 }
            ]
        },
        roundTracker: {
            events: ['派蒙(蓝方) 掷出 5，1号机移动至 主路径第18格(#18, 进度5/56)【惩罚区：真心话】']
        }
    };

    const report = RuleEngine.buildRoundReportText(snapshot, custom);
    assert.match(report, /第 2 轮战报 · 轮到 旅行者\(红方\) 行动/);
    assert.match(report, /待起飞点\(#100\)【红方起飞坪】/);
    assert.match(report, /派蒙\(蓝方\)：1号机：主航道第18格\(#18, 进度5\/56\)【惩罚区：真心话】；其余1枚在停机坪待命/);
    assert.ok(!report.includes('黄方'), 'closed player should not appear in report');
});

// 8. TavernBridge 变量持久化与底部输入框写入验证
await test('TavernBridge persists chat/global vars and writes/appends to #send_textarea or /setinput', () => {
    const varStore = { chat: { unrelated: 123 }, global: {} };
    const slashCalls = [];
    const toastrCalls = [];
    const dispatched = [];

    const fakeTextarea = {
        value: '先补充一句台词：',
        scrollHeight: 200,
        scrollTop: 0,
        dispatchEvent(ev) {
            dispatched.push(ev.type);
        }
    };

    const fakeHostWin = {
        document: {
            getElementById(id) {
                return id === 'send_textarea' ? fakeTextarea : null;
            },
            querySelector(sel) {
                return sel === 'textarea#send_textarea' ? fakeTextarea : null;
            }
        },
        Event: class FakeEvent {
            constructor(type) { this.type = type; }
        },
        SillyTavern: {
            getContext() {
                return { name1: '阿星', name2: '三月七' };
            }
        }
    };

    const bridge = TavernBridge.createTavernBridge({
        hostWindow: fakeHostWin,
        getVariables({ type }) { return varStore[type]; },
        replaceVariables(obj, { type }) { varStore[type] = obj; },
        triggerSlash(cmd) { slashCalls.push(cmd); },
        toastr: { info(msg) { toastrCalls.push(msg); } }
    });

    bridge.saveAllData({
        state: { version: 1, roundNumber: 4 },
        cellInfoData: { 5: '顺风加速' },
        cellScope: 'global'
    });
    assert.equal(varStore.chat.unrelated, 123, 'must preserve unrelated chat variables');
    const loaded = bridge.loadAllData();
    assert.equal(loaded.state.roundNumber, 4);
    assert.equal(loaded.cellInfoData[5], '顺风加速');
    assert.deepEqual(loaded.tavernNames, { userName: '阿星', charName: '三月七' });

    // append 模式测试
    assert.equal(bridge.writeToChatInput('[飞行棋第 1 轮战报]', 'append'), true);
    assert.equal(fakeTextarea.value, '先补充一句台词：\n\n[飞行棋第 1 轮战报]');
    assert.deepEqual(dispatched, ['input', 'change']);
    assert.equal(toastrCalls.length, 1);

    // replace 模式测试
    assert.equal(bridge.writeToChatInput('覆盖内容', 'replace'), true);
    assert.equal(fakeTextarea.value, '覆盖内容');

    // 无 #send_textarea 时回退 /setinput 并转义 |
    const bridgeNoTextarea = TavernBridge.createTavernBridge({
        hostWindow: { document: { getElementById: () => null, querySelector: () => null } },
        triggerSlash(cmd) { slashCalls.push(cmd); }
    });
    assert.equal(bridgeNoTextarea.writeToChatInput('A | B', 'replace'), true);
    assert.equal(slashCalls[0], '/setinput A \\| B');
});

// 9. 格子文本按聊天独立：chat 作用域不得回落到全局格子数据
await test('TavernBridge isolates chat-scoped cell data from global cell data', () => {
    const store = {
        chat: {},
        global: {
            aeroplaneChessCellScope: 'chat',
            aeroplaneChessCellData: { 5: '全局顺风区' }
        }
    };
    const bridge = TavernBridge.createTavernBridge({
        hostWindow: {
            localStorage: { getItem: () => null, setItem: () => {} },
            document: { getElementById: () => null, querySelector: () => null }
        },
        getVariables({ type }) { return store[type]; },
        insertOrAssignVariables(patch, { type }) { Object.assign(store[type], patch); },
        replaceVariables(obj, { type }) { store[type] = obj; }
    });

    assert.equal(bridge.loadAllData().cellInfoData, null, 'chat scope must not inherit global cell data');

    bridge.saveAllData({ cellInfoData: { 7: '本聊天专属事件' }, cellScope: 'chat' });
    assert.deepEqual(store.chat.aeroplaneChessCellData, { 7: '本聊天专属事件' });
    assert.deepEqual(store.global.aeroplaneChessCellData, { 5: '全局顺风区' }, 'chat scope must not overwrite global cells');
    assert.deepEqual(bridge.loadAllData().cellInfoData, { 7: '本聊天专属事件' });

    store.global.aeroplaneChessCellScope = 'global';
    assert.deepEqual(bridge.loadAllData().cellInfoData, { 5: '全局顺风区' }, 'global scope should still read global cells');
});

// 10. 打包后单文件脚本在模拟 SillyTavern 宿主中的完整挂载与清理生命周期测试
await test('Bundled single JS file mounts bubble/modal onto window.parent, scales, relays messages, and cleans up on pagehide', () => {
    const bundleCode = fs.readFileSync(path.join(projectRoot, 'dist/aeroplane-chess-tavern.js'), 'utf8');

    function makeEl(tag) {
        const listeners = {};
        const el = {
            tagName: tag.toUpperCase(),
            id: '',
            title: '',
            innerHTML: '',
            textContent: '',
            srcdoc: '',
            children: [],
            parentNode: null,
            style: {},
            classList: {
                _set: new Set(),
                add(c) { this._set.add(c); },
                remove(c) { this._set.delete(c); },
                contains(c) { return this._set.has(c); },
                toggle(c, force) {
                    if (force === undefined) force = !this._set.has(c);
                    if (force) this._set.add(c); else this._set.delete(c);
                }
            },
            appendChild(child) {
                child.parentNode = this;
                this.children.push(child);
                registerIds(child);
                return child;
            },
            removeChild(child) {
                const idx = this.children.indexOf(child);
                if (idx >= 0) this.children.splice(idx, 1);
                child.parentNode = null;
                unregisterIds(child);
            },
            addEventListener(type, fn) {
                if (!listeners[type]) listeners[type] = [];
                listeners[type].push(fn);
            },
            removeEventListener(type, fn) {
                if (!listeners[type]) return;
                listeners[type] = listeners[type].filter(f => f !== fn);
            },
            dispatch(type, ev = {}) {
                (listeners[type] || []).forEach(fn => fn(ev));
            },
            getBoundingClientRect() {
                return { left: 900, top: 600, width: 54, height: 54 };
            },
            querySelector(sel) {
                if (sel === '.ac-modal-bar') return makeEl('div');
                return null;
            }
        };
        return el;
    }

    const idRegistry = new Map();
    function registerIds(node) {
        if (node.id) idRegistry.set(node.id, node);
        const matchAll = (node.innerHTML || '').matchAll(/id="([^"]+)"/g);
        for (const m of matchAll) {
            if (!idRegistry.has(m[1])) {
                const sub = makeEl('div');
                sub.id = m[1];
                idRegistry.set(m[1], sub);
            }
        }
    }
    function unregisterIds(node) {
        if (node.id) idRegistry.delete(node.id);
        const matchAll = (node.innerHTML || '').matchAll(/id="([^"]+)"/g);
        for (const m of matchAll) {
            idRegistry.delete(m[1]);
        }
    }

    const fakeTextarea = {
        value: '',
        scrollHeight: 100,
        scrollTop: 0,
        dispatchEvent() {}
    };
    idRegistry.set('send_textarea', fakeTextarea);

    const head = makeEl('head');
    const body = makeEl('body');
    const hostListeners = {};
    const postedToIframe = [];
    const storageMap = new Map();

    const hostWindow = {
        innerWidth: 420,
        innerHeight: 740,
        Event: class { constructor(t) { this.type = t; } },
        localStorage: {
            getItem(k) { return storageMap.has(k) ? storageMap.get(k) : null; },
            setItem(k, v) { storageMap.set(k, String(v)); }
        },
        document: {
            head,
            body,
            createElement: makeEl,
            getElementById(id) { return idRegistry.get(id) || null; },
            querySelector(sel) { return sel === 'textarea#send_textarea' ? fakeTextarea : null; }
        },
        addEventListener(type, fn) {
            if (!hostListeners[type]) hostListeners[type] = [];
            hostListeners[type].push(fn);
        },
        removeEventListener(type, fn) {
            if (!hostListeners[type]) return;
            hostListeners[type] = hostListeners[type].filter(f => f !== fn);
        },
        dispatchHost(type, ev) {
            (hostListeners[type] || []).forEach(fn => fn(ev));
        }
    };

    const scriptListeners = {};
    const eventCallbacks = {};
    const chatVars = {};
    const globalVars = {};

    const sandbox = {
        parent: hostWindow,
        console,
        setTimeout,
        clearTimeout,
        Event: hostWindow.Event,
        addEventListener(type, fn) {
            if (!scriptListeners[type]) scriptListeners[type] = [];
            scriptListeners[type].push(fn);
        },
        $(target) {
            if (typeof target === 'function') {
                target();
                return;
            }
            return {
                on(ev, fn) {
                    if (!scriptListeners[ev]) scriptListeners[ev] = [];
                    scriptListeners[ev].push(fn);
                }
            };
        },
        getVariables({ type }) { return type === 'chat' ? chatVars : globalVars; },
        replaceVariables(obj, { type }) {
            if (type === 'chat') Object.assign(chatVars, obj);
            else Object.assign(globalVars, obj);
        },
        eventOn(ev, fn) { eventCallbacks[ev] = fn; },
        tavern_events: { CHAT_CHANGED: 'chat_changed' },
        toastr: { info() {} }
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;

    vm.runInNewContext(bundleCode, sandbox);

    const bubble = idRegistry.get('ac-tavern-bubble');
    const modal = idRegistry.get('ac-tavern-modal');
    const iframe = idRegistry.get('ac-tavern-iframe');
    const stage = idRegistry.get('ac-tavern-stage');
    assert.ok(bubble, 'floating bubble must be mounted');
    assert.ok(modal, 'modal must be mounted');
    assert.ok(iframe, 'board iframe must be mounted');

    // 模拟 iframe contentWindow
    iframe.contentWindow = {
        postMessage(msg) { postedToIframe.push(msg); }
    };

    // 测试点击气泡打开并按窄屏 (420px) 计算等比缩放
    bubble.dispatch('mousedown', { button: 0, clientX: 910, clientY: 610 });
    hostWindow.dispatchHost('mouseup', {});
    assert.ok(modal.classList.contains('open'), 'clicking bubble should open modal');
    assert.equal(stage.style.width, '392px', 'stage should scale to 420-28=392px');
    assert.ok(iframe.srcdoc.includes('drawBoard'), 'board content should load when modal opens');

    // 模拟棋盘通知 board_ready 与 round_report
    hostWindow.dispatchHost('message', {
        source: iframe.contentWindow,
        data: { source: 'aeroplane-chess-board', type: 'board_ready', payload: {} }
    });
    assert.equal(postedToIframe[0].type, 'init_state');

    hostWindow.dispatchHost('message', {
        source: iframe.contentWindow,
        data: {
            source: 'aeroplane-chess-board',
            type: 'round_report',
            payload: { text: '[飞行棋第 1 轮战报]', inputMode: 'append' }
        }
    });
    assert.equal(fakeTextarea.value, '[飞行棋第 1 轮战报]');

    // 模拟 CHAT_CHANGED 触发重新推送存档
    eventCallbacks.chat_changed();
    assert.equal(postedToIframe.length, 2);

    // 模拟 pagehide 彻底清理 DOM
    (scriptListeners.pagehide || []).forEach(fn => fn());
    assert.equal(idRegistry.get('ac-tavern-bubble'), undefined, 'bubble must be removed on pagehide');
    assert.equal(idRegistry.get('ac-tavern-modal'), undefined, 'modal must be removed on pagehide');
});

// 11. 真实执行打包内联的棋盘前端代码，验证开局 -> 玩家操作 -> 自动角色走完一轮 -> 触发 round_report
await test('Inline board script runs full round (player + npc_auto) and emits round_report upon returning to player', async () => {
    const { boardHtml } = buildSingleFileBundle();
    const scriptMatch = boardHtml.match(/<script>([\s\S]*?)<\/script>/i);
    assert.ok(scriptMatch, 'boardHtml should contain inline script');
    const inlineJs = scriptMatch[1].replace(/<\\\/script>/gi, '</script>');

    // 提取 index.html 中所有带 id 的元素供 index.js 查找
    const allIds = [...boardHtml.matchAll(/id="([^"]+)"/g)].map(m => m[1]);
    const elMap = new Map();

    function createMockNode(tag, id = '') {
        const listeners = {};
        const attrs = {};
        const classes = new Set();
        const node = {
            tagName: tag.toUpperCase(),
            id,
            value: '',
            checked: false,
            textContent: '',
            innerHTML: '',
            title: '',
            style: {},
            children: [],
            parentNode: null,
            firstChild: null,
            classList: {
                add(...cs) { cs.forEach(c => classes.add(c)); },
                remove(...cs) { cs.forEach(c => classes.delete(c)); },
                contains(c) { return classes.has(c); },
                toggle(c, force) {
                    if (force === undefined) force = !classes.has(c);
                    if (force) classes.add(c); else classes.delete(c);
                }
            },
        };
        // className 直接赋值（如 el.className = 'plane'）需同步到 classList 集合
        Object.defineProperty(node, 'className', {
            get() { return [...classes].join(' '); },
            set(v) {
                classes.clear();
                String(v).split(/\s+/).forEach(c => { if (c) classes.add(c); });
            }
        });
        Object.assign(node, {
            setAttribute(k, v) { attrs[k] = String(v); },
            getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
            removeAttribute(k) { delete attrs[k]; },
            appendChild(child) {
                child.parentNode = this;
                this.children.push(child);
                this.firstChild = this.children[0] || null;
                return child;
            },
            insertBefore(child, ref) {
                child.parentNode = this;
                const idx = ref ? this.children.indexOf(ref) : -1;
                if (idx >= 0) this.children.splice(idx, 0, child);
                else this.children.unshift(child);
                this.firstChild = this.children[0] || null;
                return child;
            },
            removeChild(child) {
                const idx = this.children.indexOf(child);
                if (idx >= 0) this.children.splice(idx, 1);
                child.parentNode = null;
                this.firstChild = this.children[0] || null;
            },
            addEventListener(type, fn) {
                if (!listeners[type]) listeners[type] = [];
                listeners[type].push(fn);
            },
            trigger(type, ev = {}) {
                (listeners[type] || []).forEach(fn => fn.call(node, ev));
            },
            click() {
                (listeners.click || []).forEach(fn => fn.call(node, {
                    target: node,
                    stopPropagation() {}
                }));
            },
            querySelectorAll(sel) {
                if (sel === '.slot') return slots;
                if (sel === 'li') {
                    return ulRoleMap.get(node.id) || [];
                }
                if (sel === '.plane') {
                    return elMap.get('boardMain').children.filter(c => c.classList.contains('plane'));
                }
                return [];
            },
            querySelector(sel) {
                if (sel === 'li.bth') {
                    const list = ulRoleMap.get(node.id) || [];
                    return list.find(li => li.classList.contains('bth')) || null;
                }
                return null;
            }
        });
        return node;
    }

    for (const id of allIds) {
        elMap.set(id, createMockNode('div', id));
    }

    const slots = [1, 2, 3, 4, 5, 6].map(f => {
        const s = createMockNode('div');
        s.setAttribute('data-face', String(f));
        return s;
    });

    // 构建角色按钮组：红方=玩家("勇者")，蓝方=自动("史莱姆")，黄/绿=关闭
    const ulRoleMap = new Map();
    function setupRoleGroup(ulId, selectedRole) {
        const roles = ['player', 'npc_auto', 'npc_manual', 'close'];
        const items = roles.map(r => {
            const li = createMockNode('li');
            li.classList.add('role-btn');
            if (r === selectedRole) li.classList.add('bth');
            li.setAttribute('data-role', r);
            return li;
        });
        ulRoleMap.set(ulId, items);
    }
    setupRoleGroup('redUser', 'player');
    setupRoleGroup('blueUser', 'npc_auto');
    setupRoleGroup('yellowUser', 'close');
    setupRoleGroup('greenUser', 'close');

    elMap.get('redName').value = '勇者';
    elMap.get('blueName').value = '史莱姆';
    elMap.get('optFastNpc').checked = true;
    elMap.get('optReportFormat').value = 'compact';
    elMap.get('optInputMode').value = 'append';
    elMap.get('optCellScope').value = 'global';

    const takeoffCheckboxes = [1, 2, 3, 4, 5, 6].map(n => {
        const cb = createMockNode('input');
        cb.value = String(n);
        cb.checked = true; // 设为任意点数皆可起飞，便于一次跑完起飞回合
        return cb;
    });
    const pieceCountRadios = [1, 2, 3, 4].map(n => {
        const rb = createMockNode('input');
        rb.value = String(n);
        rb.checked = n === 2;
        return rb;
    });

    const emittedEvents = [];
    let randSeq = [0.1, 0.4]; // 掷出 1 和 3（均非6，无连投）
    let randIdx = 0;

    const fakeMath = Object.create(Math);
    fakeMath.random = () => randSeq[(randIdx++) % randSeq.length];

    const doc = {
        readyState: 'complete',
        createElement: (tag) => createMockNode(tag),
        getElementById: (id) => elMap.get(id) || null,
        querySelector(sel) {
            if (sel === '#pieceCount input[type="radio"]:checked') {
                return pieceCountRadios.find(r => r.checked) || null;
            }
            const m = sel.match(/^#(\w+)\s+li\.bth$/);
            if (m) return (ulRoleMap.get(m[1]) || []).find(li => li.classList.contains('bth')) || null;
            const planeMatch = sel.match(/^\.plane\[data-color="(\w+)"\]\[data-piece-id="(\d+)"\]$/);
            if (planeMatch) {
                return elMap.get('boardMain').children.find(c =>
                    c.classList.contains('plane') &&
                    c.getAttribute('data-color') === planeMatch[1] &&
                    c.getAttribute('data-piece-id') === planeMatch[2]
                ) || null;
            }
            return null;
        },
        querySelectorAll(sel) {
            if (sel === '#qifei input[type="checkbox"]:checked') return takeoffCheckboxes.filter(c => c.checked);
            if (sel === '#qifei input[type="checkbox"]') return takeoffCheckboxes;
            if (sel === '#pieceCount input[type="radio"]') return pieceCountRadios;
            const roleLiMatch = sel.match(/^#(\w+)\s+li$/);
            if (roleLiMatch) return ulRoleMap.get(roleLiMatch[1]) || [];
            if (sel === '.plane') return elMap.get('boardMain').children.filter(c => c.classList.contains('plane'));
            if (sel === '.board-cell[data-cell-id]') return elMap.get('boardMain').children.filter(c => c.getAttribute('data-cell-id'));
            if (sel === '.option-tab' || sel === '.option-tab-body') return [];
            return [];
        }
    };

    const postedMessages = [];
    const boardSandbox = {
        document: doc,
        console,
        Math: fakeMath,
        setTimeout,
        clearTimeout,
        addEventListener() {},
        parent: {
            postMessage(msg) {
                postedMessages.push(msg);
                emittedEvents.push(msg);
            }
        }
    };
    boardSandbox.window = boardSandbox;
    boardSandbox.globalThis = boardSandbox;

    vm.runInNewContext(inlineJs, boardSandbox);
    assert.ok(postedMessages.some(m => m.type === 'board_ready'), 'inline script must emit board_ready');

    // 模拟用户在页面加载后的设置面板中填写角色名、切换身份、勾选起飞点数和棋子数量
    setupRoleGroup('redUser', 'player');
    setupRoleGroup('blueUser', 'npc_auto');
    setupRoleGroup('yellowUser', 'close');
    setupRoleGroup('greenUser', 'close');
    takeoffCheckboxes.forEach(cb => { cb.checked = true; });
    pieceCountRadios.forEach(rb => { rb.checked = rb.value === '2'; });
    elMap.get('redName').value = '勇者';
    elMap.get('blueName').value = '史莱姆';
    elMap.get('optFastNpc').checked = true;
    elMap.get('optReportFormat').value = 'compact';
    elMap.get('optInputMode').value = 'append';
    elMap.get('optCellScope').value = 'global';
    boardSandbox.AeroplaneGame.applyHostState({
        cellInfoData: { 101: '蓝方起飞台' }
    });

    // 点击开始游戏
    elMap.get('begin').click();
    assert.equal(elMap.get('hudTurn').textContent, '当前：勇者(红方)');

    // 玩家（勇者）点击骰子
    elMap.get('dice').click();
    await new Promise(r => setTimeout(r, 600));

    // 选择红方 1 号棋子起飞
    const redPlane1 = doc.querySelector('.plane[data-color="red"][data-piece-id="1"]');
    assert.ok(redPlane1 && redPlane1.getAttribute('data-movable') === '1', 'red piece 1 should be movable');
    elMap.get('boardMain').trigger('click', {
        target: redPlane1,
        stopPropagation() {}
    });

    // 等待红方动画(500ms) + 蓝方自动投骰(220+180ms) + 选子(160ms) + 动画(~180ms) 全部完成并返回红方回合
    await new Promise(r => setTimeout(r, 1800));

    const snapAfterRound = boardSandbox.AeroplaneGame.buildStateSnapshot();
    assert.equal(snapAfterRound.currentUser, 'red', 'turn should return to player red');
    assert.equal(snapAfterRound.roundNumber, 2, 'roundNumber should increment to 2');

    const reportMsg = emittedEvents.find(m => m.type === 'round_report');
    assert.ok(reportMsg, 'round_report must be emitted when round returns to player');
    assert.match(reportMsg.payload.text, /第 1 轮战报 · 轮到 勇者\(红方\) 行动/);
    assert.match(reportMsg.payload.text, /史莱姆\(蓝方\)：1号机：待起飞点\(#101\)【蓝方起飞台】/);

    // 性能回归：棋子节点应复用而非整体重建，状态持久化不应反复携带整份格子数据
    assert.ok(elMap.get('boardMain').children.includes(redPlane1), 'piece DOM node should be reused across moves');
    const stateChangeMsgs = postedMessages.filter(m => m.type === 'state_changed');
    assert.ok(stateChangeMsgs.length <= 3, 'each action should persist at most once');
    assert.ok('cellInfoData' in stateChangeMsgs[0].payload, 'first persist should carry cell data');
    assert.ok(stateChangeMsgs.slice(1).every(m => !('cellInfoData' in m.payload)), 'unchanged cell text must not be rewritten on every action');

    // 回归：对局中途把蓝方改为“无”，不得残留不可见棋子（否则仍会被击落并写入战报）
    setupRoleGroup('blueUser', 'close');
    elMap.get('btnApplyOnly').click();
    const snapAfterClose = boardSandbox.AeroplaneGame.buildStateSnapshot();
    assert.equal(snapAfterClose.pieces.blue.length, 0, 'closed player pieces must be cleared');
});

console.log(`\nAll ${passed} tests passed!`);
