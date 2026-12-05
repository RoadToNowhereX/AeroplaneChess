/**
 * SillyTavern 悬浮气泡与自适应缩放模态弹窗外壳
 */
(function (root) {
    var BUBBLE_ID = 'ac-tavern-bubble';
    var MODAL_ID = 'ac-tavern-modal';
    var STYLE_ID = 'ac-tavern-style';
    var IFRAME_ID = 'ac-tavern-iframe';
    var POS_STORAGE_KEY = 'ac_tavern_bubble_pos';

    function mountFloatingChess(options) {
        var bridge = options.bridge;
        var boardHtml = options.boardHtml;
        var hostWin = bridge.hostWindow;
        var hostDoc = bridge.hostDocument;
        var boardSize = 985;

        function removeExistingDom() {
            var ids = [BUBBLE_ID, MODAL_ID, STYLE_ID];
            for (var i = 0; i < ids.length; i++) {
                var el = hostDoc.getElementById(ids[i]);
                if (el && el.parentNode) {
                    el.parentNode.removeChild(el);
                }
            }
        }

        removeExistingDom();

        // 注入仅作用于 #ac-tavern-* 的宿主样式，绝不污染酒馆页面
        var style = hostDoc.createElement('style');
        style.id = STYLE_ID;
        style.textContent = [
            '#' + BUBBLE_ID + ' {',
            '  position: fixed; z-index: 99990; width: 54px; height: 54px;',
            '  border-radius: 50%; border: 2px solid rgba(255,255,255,0.85);',
            '  background: linear-gradient(135deg, #3b82f6, #1d4ed8);',
            '  color: #fff; font-size: 24px; cursor: grab;',
            '  display: flex; align-items: center; justify-content: center;',
            '  box-shadow: 0 6px 20px rgba(29, 78, 216, 0.45);',
            '  user-select: none; touch-action: none; transition: transform 0.15s ease;',
            '}',
            '#' + BUBBLE_ID + ':hover { transform: scale(1.08); }',
            '#' + BUBBLE_ID + ':active { cursor: grabbing; }',
            '#' + BUBBLE_ID + ' .ac-badge {',
            '  position: absolute; top: -2px; right: -2px; width: 14px; height: 14px;',
            '  border-radius: 50%; background: #22c55e; border: 2px solid #fff;',
            '  display: none; box-shadow: 0 0 8px rgba(34, 197, 94, 0.8);',
            '}',
            '#' + BUBBLE_ID + ' .ac-badge.active { display: block; }',
            '#' + MODAL_ID + ' {',
            '  position: fixed; inset: 0; z-index: 99995;',
            '  background: rgba(0, 0, 0, 0.68); backdrop-filter: blur(4px);',
            '  display: none; flex-direction: column; align-items: center; justify-content: center;',
            '  padding: 10px; box-sizing: border-box;',
            '}',
            '#' + MODAL_ID + '.open { display: flex; }',
            '#' + MODAL_ID + ' .ac-modal-bar {',
            '  display: flex; align-items: center; justify-content: space-between;',
            '  width: 100%; margin-bottom: 8px; padding: 6px 14px;',
            '  border-radius: 12px; background: rgba(24, 28, 36, 0.92);',
            '  color: #f3f4f6; font-size: 14px; box-sizing: border-box;',
            '  box-shadow: 0 4px 16px rgba(0,0,0,0.3);',
            '}',
            '#' + MODAL_ID + ' .ac-bar-title { font-weight: 700; display: flex; align-items: center; gap: 8px; }',
            '#' + MODAL_ID + ' .ac-bar-status { font-size: 12px; color: #93c5fd; font-weight: 500; }',
            '#' + MODAL_ID + ' .ac-bar-close {',
            '  border: 1px solid rgba(255,255,255,0.25); background: rgba(255,255,255,0.1);',
            '  color: #fff; border-radius: 8px; padding: 4px 12px; cursor: pointer; font-size: 13px;',
            '}',
            '#' + MODAL_ID + ' .ac-bar-close:hover { background: #ef4444; border-color: #ef4444; }',
            '#' + MODAL_ID + ' .ac-stage {',
            '  position: relative; overflow: hidden; border-radius: 14px;',
            '  box-shadow: 0 12px 40px rgba(0,0,0,0.5);',
            '}',
            '#' + IFRAME_ID + ' {',
            '  border: none; display: block;',
            '  transform-origin: top left; background: transparent;',
            '}'
        ].join('\n');
        (hostDoc.head || hostDoc.body).appendChild(style);

        // 悬浮气泡
        var bubble = hostDoc.createElement('div');
        bubble.id = BUBBLE_ID;
        bubble.title = '打开飞行棋棋盘';
        bubble.innerHTML = '<span>✈️</span><span class="ac-badge" id="ac-tavern-badge"></span>';

        // 恢复气泡坐标
        var savedPos = null;
        try {
            var rawPos = hostWin.localStorage.getItem(POS_STORAGE_KEY);
            if (rawPos) savedPos = JSON.parse(rawPos);
        } catch (_) {}

        function clampBubblePosition(left, top) {
            var maxLeft = Math.max(8, (hostWin.innerWidth || 1024) - 62);
            var maxTop = Math.max(8, (hostWin.innerHeight || 768) - 62);
            return {
                left: Math.min(Math.max(8, left), maxLeft),
                top: Math.min(Math.max(8, top), maxTop)
            };
        }

        if (savedPos && typeof savedPos.left === 'number' && typeof savedPos.top === 'number') {
            var clamped = clampBubblePosition(savedPos.left, savedPos.top);
            bubble.style.left = clamped.left + 'px';
            bubble.style.top = clamped.top + 'px';
        } else {
            bubble.style.right = '22px';
            bubble.style.bottom = '110px';
        }

        // 居中弹窗容器
        var modal = hostDoc.createElement('div');
        modal.id = MODAL_ID;
        modal.innerHTML = [
            '<div class="ac-modal-bar">',
            '  <div class="ac-bar-title"><span>✈️ 飞行棋</span><span class="ac-bar-status" id="ac-bar-status">点击气泡可随时收起/恢复</span></div>',
            '  <button type="button" class="ac-bar-close" id="ac-bar-close">收起为气泡 ✕</button>',
            '</div>',
            '<div class="ac-stage" id="ac-tavern-stage">',
            '  <iframe id="' + IFRAME_ID + '"></iframe>',
            '</div>'
        ].join('');

        hostDoc.body.appendChild(bubble);
        hostDoc.body.appendChild(modal);

        var iframe = hostDoc.getElementById(IFRAME_ID);
        iframe.style.width = boardSize + 'px';
        iframe.style.height = boardSize + 'px';
        var stage = hostDoc.getElementById('ac-tavern-stage');
        var badge = hostDoc.getElementById('ac-tavern-badge');
        var barStatus = hostDoc.getElementById('ac-bar-status');
        var closeBtn = hostDoc.getElementById('ac-bar-close');

        function updateScale() {
            var w = hostWin.innerWidth || 1024;
            var h = hostWin.innerHeight || 768;
            var availW = Math.max(280, w - 28);
            var availH = Math.max(280, h - 76);
            var scale = Math.min(availW / boardSize, availH / boardSize, 1);
            var scaledSize = Math.round(boardSize * scale);
            stage.style.width = scaledSize + 'px';
            stage.style.height = scaledSize + 'px';
            iframe.style.transform = 'scale(' + scale + ')';

            var bar = modal.querySelector('.ac-modal-bar');
            if (bar) {
                bar.style.maxWidth = scaledSize + 'px';
            }
        }

        function openModal() {
            updateScale();
            modal.classList.add('open');
        }

        function closeModal() {
            modal.classList.remove('open');
        }

        function toggleModal() {
            if (modal.classList.contains('open')) {
                closeModal();
            } else {
                openModal();
            }
        }

        function pushSavedStateToBoard() {
            if (!iframe || !iframe.contentWindow) return;
            var initData = bridge.loadAllData();
            iframe.contentWindow.postMessage({
                source: 'aeroplane-chess-host',
                type: 'init_state',
                payload: initData
            }, '*');
        }

        // 拖拽与点击分离逻辑
        var dragState = null;

        function onPointerDown(e) {
            if (e.button !== undefined && e.button !== 0) return;
            var rect = bubble.getBoundingClientRect();
            var clientX = e.touches ? e.touches[0].clientX : e.clientX;
            var clientY = e.touches ? e.touches[0].clientY : e.clientY;
            dragState = {
                startX: clientX,
                startY: clientY,
                origLeft: rect.left,
                origTop: rect.top,
                moved: false
            };
            bubble.style.right = 'auto';
            bubble.style.bottom = 'auto';
            bubble.style.left = rect.left + 'px';
            bubble.style.top = rect.top + 'px';
        }

        function onPointerMove(e) {
            if (!dragState) return;
            var clientX = e.touches ? e.touches[0].clientX : e.clientX;
            var clientY = e.touches ? e.touches[0].clientY : e.clientY;
            var dx = clientX - dragState.startX;
            var dy = clientY - dragState.startY;
            if (!dragState.moved && (Math.abs(dx) > 5 || Math.abs(dy) > 5)) {
                dragState.moved = true;
            }
            if (dragState.moved) {
                var pos = clampBubblePosition(dragState.origLeft + dx, dragState.origTop + dy);
                bubble.style.left = pos.left + 'px';
                bubble.style.top = pos.top + 'px';
                if (e.cancelable) e.preventDefault();
            }
        }

        function onPointerUp() {
            if (!dragState) return;
            var wasMoved = dragState.moved;
            if (wasMoved) {
                var rect = bubble.getBoundingClientRect();
                try {
                    hostWin.localStorage.setItem(POS_STORAGE_KEY, JSON.stringify({
                        left: rect.left,
                        top: rect.top
                    }));
                } catch (_) {}
            } else {
                toggleModal();
            }
            dragState = null;
        }

        bubble.addEventListener('mousedown', onPointerDown);
        bubble.addEventListener('touchstart', onPointerDown, { passive: true });
        hostWin.addEventListener('mousemove', onPointerMove);
        hostWin.addEventListener('touchmove', onPointerMove, { passive: false });
        hostWin.addEventListener('mouseup', onPointerUp);
        hostWin.addEventListener('touchend', onPointerUp);

        closeBtn.addEventListener('click', closeModal);
        modal.addEventListener('click', function (e) {
            if (e.target === modal) {
                closeModal();
            }
        });

        function onResize() {
            if (modal.classList.contains('open')) {
                updateScale();
            }
            if (bubble.style.left && bubble.style.top) {
                var pos = clampBubblePosition(parseFloat(bubble.style.left), parseFloat(bubble.style.top));
                bubble.style.left = pos.left + 'px';
                bubble.style.top = pos.top + 'px';
            }
        }

        hostWin.addEventListener('resize', onResize);

        // 监听来自棋盘 iframe 的消息（注意：iframe 挂载在 hostWin 下，其 parent 即为 hostWin）
        function onBoardMessage(event) {
            var data = event.data;
            if (!data || data.source !== 'aeroplane-chess-board') return;
            if (iframe.contentWindow && event.source && event.source !== iframe.contentWindow) return;

            if (data.type === 'board_ready') {
                var readyPayload = data.payload || {};
                if (typeof readyPayload.boardSize === 'number' && readyPayload.boardSize > 0) {
                    boardSize = readyPayload.boardSize;
                    iframe.style.width = boardSize + 'px';
                    iframe.style.height = boardSize + 'px';
                    if (modal.classList.contains('open')) {
                        updateScale();
                    }
                }
                pushSavedStateToBoard();
            } else if (data.type === 'state_changed') {
                bridge.saveAllData(data.payload);
            } else if (data.type === 'round_report') {
                var reportPayload = data.payload || {};
                if (typeof reportPayload.text !== 'string' || reportPayload.text === '') return;
                var written = bridge.writeToChatInput(reportPayload.text, reportPayload.inputMode);
                if (!written) {
                    bridge.notifyInfo('飞行棋战报写入输入框失败，请检查酒馆输入框状态');
                }
            } else if (data.type === 'turn_status') {
                var st = data.payload || {};
                if (badge) {
                    badge.classList.toggle('active', !!st.isPlayerTurn);
                }
                if (barStatus) {
                    if (st.phase === 'playing') {
                        barStatus.textContent = st.isPlayerTurn ? ('第 ' + st.roundNumber + ' 轮 · 轮到你行动') : ('第 ' + st.roundNumber + ' 轮 · 其他角色行动中');
                    } else if (st.phase === 'ended') {
                        barStatus.textContent = '本局已结束';
                    } else {
                        barStatus.textContent = '配置角色后开始游戏';
                    }
                }
            }
        }

        hostWin.addEventListener('message', onBoardMessage);
        iframe.srcdoc = boardHtml;

        function cleanup() {
            bubble.removeEventListener('mousedown', onPointerDown);
            bubble.removeEventListener('touchstart', onPointerDown);
            hostWin.removeEventListener('mousemove', onPointerMove);
            hostWin.removeEventListener('touchmove', onPointerMove);
            hostWin.removeEventListener('mouseup', onPointerUp);
            hostWin.removeEventListener('touchend', onPointerUp);
            hostWin.removeEventListener('resize', onResize);
            hostWin.removeEventListener('message', onBoardMessage);
            removeExistingDom();
        }

        bridge.subscribeHostEvents(function () {
            // 聊天切换时重新向棋盘注入新聊天的存档
            pushSavedStateToBoard();
        }, cleanup);

        updateScale();

        return {
            openModal: openModal,
            closeModal: closeModal,
            toggleModal: toggleModal,
            cleanup: cleanup,
            pushSavedStateToBoard: pushSavedStateToBoard
        };
    }

    root.AeroplaneFloatingUI = {
        mountFloatingChess: mountFloatingChess
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = root.AeroplaneFloatingUI;
    }
})(typeof window !== 'undefined' ? window : globalThis);
