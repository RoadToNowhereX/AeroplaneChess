/**
 * 酒馆助手（JS-Slash-Runner）宿主桥接层
 * 负责与 SillyTavern 主界面、变量持久化、聊天事件及底部输入框交互
 */
(function (root) {
    var CHAT_STATE_KEY = 'aeroplaneChessState';
    var CELL_DATA_KEY = 'aeroplaneChessCellData';
    var CELL_SCOPE_KEY = 'aeroplaneChessCellScope';
    var FALLBACK_CHAT_KEY = 'ac_tavern_fallback_chat_state';
    var FALLBACK_CELL_KEY = 'ac_tavern_fallback_cell_data';
    var FALLBACK_CHAT_CELL_KEY = 'ac_tavern_fallback_chat_cell_data';

    function getHostWindow(customWin) {
        if (customWin) return customWin;
        try {
            if (root.parent && root.parent !== root && root.parent.document) {
                return root.parent;
            }
        } catch (_) {
            // 跨域或沙箱不可达时回退当前窗口
        }
        return root;
    }

    function createTavernBridge(deps) {
        deps = deps || {};
        var hostWin = getHostWindow(deps.hostWindow);
        var hostDoc = hostWin.document;
        var lastSavedScope = null;

        var api = {
            getVariables: deps.getVariables || (typeof getVariables === 'function' ? getVariables : null),
            replaceVariables: deps.replaceVariables || (typeof replaceVariables === 'function' ? replaceVariables : null),
            insertOrAssignVariables: deps.insertOrAssignVariables || (typeof insertOrAssignVariables === 'function' ? insertOrAssignVariables : null),
            triggerSlash: deps.triggerSlash || (typeof triggerSlash === 'function' ? triggerSlash : null),
            eventOn: deps.eventOn || (typeof eventOn === 'function' ? eventOn : null),
            tavernEvents: deps.tavern_events || (typeof tavern_events !== 'undefined' ? tavern_events : null),
            toastr: deps.toastr || (typeof toastr !== 'undefined' ? toastr : null)
        };

        function safeGetVars(scope) {
            if (!api.getVariables) return null;
            try {
                return api.getVariables({ type: scope }) || {};
            } catch (_) {
                return null;
            }
        }

        function safeSetVar(scope, key, value) {
            if (api.insertOrAssignVariables) {
                try {
                    var patch = {};
                    patch[key] = value;
                    api.insertOrAssignVariables(patch, { type: scope });
                    return true;
                } catch (_) {
                    // 回退到 getVariables + replaceVariables
                }
            }
            if (api.getVariables && api.replaceVariables) {
                try {
                    var current = api.getVariables({ type: scope }) || {};
                    var copy = Object.assign({}, current);
                    copy[key] = value;
                    api.replaceVariables(copy, { type: scope });
                    return true;
                } catch (_) {
                    return false;
                }
            }
            return false;
        }

        function readStorage(key) {
            try {
                var raw = hostWin.localStorage.getItem(key);
                return raw ? JSON.parse(raw) : null;
            } catch (_) {
                return null;
            }
        }

        function writeStorage(key, val) {
            try {
                hostWin.localStorage.setItem(key, JSON.stringify(val));
                return true;
            } catch (_) {
                return false;
            }
        }

        function readTavernNames() {
            try {
                if (hostWin.SillyTavern && typeof hostWin.SillyTavern.getContext === 'function') {
                    var ctx = hostWin.SillyTavern.getContext();
                    if (ctx) {
                        return {
                            userName: ctx.name1 || '',
                            charName: ctx.name2 || ''
                        };
                    }
                }
            } catch (_) {
                // 忽略不可访问的上下文
            }
            return null;
        }

        function loadAllData() {
            var chatVars = safeGetVars('chat');
            var globalVars = safeGetVars('global');

            var state = (chatVars && chatVars[CHAT_STATE_KEY]) || readStorage(FALLBACK_CHAT_KEY);
            var scope = (state && state.settings && state.settings.cellScope) ||
                (globalVars && globalVars[CELL_SCOPE_KEY]) ||
                'global';

            var cellData = null;
            if (scope === 'chat') {
                // 聊天独立模式绝不回落到全局数据，新聊天从默认空文本开始
                cellData = (chatVars && chatVars[CELL_DATA_KEY]) || readStorage(FALLBACK_CHAT_CELL_KEY);
            } else if (globalVars && globalVars[CELL_DATA_KEY]) {
                cellData = globalVars[CELL_DATA_KEY];
            } else if (chatVars && chatVars[CELL_DATA_KEY]) {
                // 兼容旧版本将格子文本写在聊天变量中的存档
                cellData = chatVars[CELL_DATA_KEY];
            } else {
                cellData = readStorage(FALLBACK_CELL_KEY);
            }

            return {
                state: state || null,
                cellInfoData: cellData || null,
                tavernNames: readTavernNames()
            };
        }

        function saveAllData(payload) {
            if (!payload) return;
            if (payload.state) {
                if (!safeSetVar('chat', CHAT_STATE_KEY, payload.state)) {
                    writeStorage(FALLBACK_CHAT_KEY, payload.state);
                }
            }
            var scope = payload.cellScope === 'chat' ? 'chat' : 'global';
            // 作用域是全局设置，未变化时无需每次走子都重复写入
            if (lastSavedScope !== scope) {
                if (safeSetVar('global', CELL_SCOPE_KEY, scope)) {
                    lastSavedScope = scope;
                }
            }
            if (payload.cellInfoData) {
                if (!safeSetVar(scope, CELL_DATA_KEY, payload.cellInfoData)) {
                    writeStorage(scope === 'chat' ? FALLBACK_CHAT_CELL_KEY : FALLBACK_CELL_KEY, payload.cellInfoData);
                }
            }
        }

        /**
         * 将汇总消息写入 SillyTavern 底部输入框（不自动发送，等待用户补充后手动发送）
         */
        function writeToChatInput(text, inputMode) {
            if (!text) return false;
            var mode = inputMode === 'replace' ? 'replace' : 'append';
            var textarea = hostDoc && (hostDoc.getElementById('send_textarea') || hostDoc.querySelector('textarea#send_textarea'));

            if (textarea) {
                var existing = textarea.value || '';
                var nextVal = (mode === 'append' && existing.trim() !== '')
                    ? existing.replace(/\s+$/, '') + '\n\n' + text
                    : text;

                textarea.value = nextVal;
                try {
                    var EventCtor = hostWin.Event || Event;
                    textarea.dispatchEvent(new EventCtor('input', { bubbles: true }));
                    textarea.dispatchEvent(new EventCtor('change', { bubbles: true }));
                } catch (_) {
                    // 兼容无 Event 构造器的极端测试环境
                }
                textarea.scrollTop = textarea.scrollHeight;
                notifyInfo('飞行棋战报已填入底部输入框，可补充内容后发送');
                return true;
            }

            if (api.triggerSlash) {
                var slashSafe = String(text).replace(/\|/g, '\\|');
                try {
                    api.triggerSlash('/setinput ' + slashSafe);
                    notifyInfo('飞行棋战报已填入底部输入框');
                    return true;
                } catch (_) {
                    return false;
                }
            }
            return false;
        }

        function notifyInfo(msg) {
            if (api.toastr && typeof api.toastr.info === 'function') {
                api.toastr.info(msg, '飞行棋');
            }
        }

        function subscribeHostEvents(onChatChanged, onCleanup) {
            if (api.eventOn && api.tavernEvents && api.tavernEvents.CHAT_CHANGED && typeof onChatChanged === 'function') {
                try {
                    api.eventOn(api.tavernEvents.CHAT_CHANGED, onChatChanged);
                } catch (_) {
                    // 忽略事件绑定失败
                }
            }
            if (typeof onCleanup === 'function') {
                if (typeof root.addEventListener === 'function') {
                    root.addEventListener('pagehide', onCleanup);
                } else {
                    var jq = typeof $ === 'function' ? $ : root.$;
                    if (typeof jq === 'function') {
                        try {
                            jq(root).on('pagehide', onCleanup);
                        } catch (_) {
                            // 忽略
                        }
                    }
                }
            }
        }

        return {
            hostWindow: hostWin,
            hostDocument: hostDoc,
            loadAllData: loadAllData,
            saveAllData: saveAllData,
            writeToChatInput: writeToChatInput,
            notifyInfo: notifyInfo,
            subscribeHostEvents: subscribeHostEvents
        };
    }

    root.AeroplaneTavernBridge = {
        getHostWindow: getHostWindow,
        createTavernBridge: createTavernBridge
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = root.AeroplaneTavernBridge;
    }
})(typeof window !== 'undefined' ? window : globalThis);
