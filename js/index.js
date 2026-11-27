/**
 * 飞行棋前端控制器与状态机（纯原生 JS，无外部框架依赖）
 */
(function (root) {
    var COLORS = ['red', 'blue', 'yellow', 'green'];
    var PIECE_HEART_COLOR = {
        red: '#e53935',
        blue: '#1e88e5',
        yellow: '#f59e0b',
        green: '#16a34a'
    };

    var RUNWAY_MAP = {
        red: { start: 61, end: 66 },
        blue: { start: 71, end: 76 },
        yellow: { start: 81, end: 86 },
        green: { start: 91, end: 96 }
    };

    var TURN_ARROW_MAP = {
        50: 'down',
        11: 'left',
        24: 'up',
        37: 'right'
    };

    var SUPER_JUMP_ARROW_MAP = {
        5: 'down', 17: 'down',
        18: 'left', 30: 'left',
        31: 'up', 43: 'up',
        44: 'right', 4: 'right'
    };

    var gameState = {
        phase: 'setup',      // 'setup' | 'playing' | 'ended'
        winner: null,
        diceNum: 1,
        sixTime: 0,
        roundNumber: 1,
        turnSubState: 'wait_roll', // 'wait_roll' | 'rolling' | 'wait_pick' | 'moving' | 'ended'
        pieces: { red: [], blue: [], yellow: [], green: [] },
        roundTracker: {
            actedColors: [],
            events: []
        }
    };

    var npcTimerId = null;
    var toastTimerId = null;
    var activeEditCellId = null;
    var currentCellFilter = 'all';
    var tavernNamesContext = null;

    function byId(id) {
        return document.getElementById(id);
    }

    function showToast(msg) {
        var el = byId('boardToast');
        if (!el) return;
        el.textContent = msg;
        el.classList.add('show');
        if (toastTimerId) clearTimeout(toastTimerId);
        toastTimerId = setTimeout(function () {
            el.classList.remove('show');
        }, 2600);
    }

    /**
     * 通知外层宿主（酒馆助手桥接层）
     */
    function emitToHost(type, payload) {
        if (root.parent && root.parent !== root && typeof root.parent.postMessage === 'function') {
            root.parent.postMessage({
                source: 'aeroplane-chess-board',
                type: type,
                payload: payload
            }, '*');
        }
        if (typeof root.onAeroplaneHostEvent === 'function') {
            root.onAeroplaneHostEvent(type, payload);
        }
    }

    function buildStateSnapshot() {
        var optData = planeOption.toJSON();
        return {
            version: 1,
            phase: gameState.phase,
            winner: gameState.winner,
            currentUser: planeOption.currentUser,
            diceNum: gameState.diceNum,
            sixTime: gameState.sixTime,
            roundNumber: gameState.roundNumber,
            turnSubState: gameState.turnSubState,
            settings: {
                takeoffNums: optData.takeoffNums,
                pieceCount: optData.pieceCount,
                fastNpc: optData.fastNpc,
                reportFormat: optData.reportFormat,
                inputMode: optData.inputMode,
                cellScope: optData.cellScope
            },
            players: optData.userList,
            pieces: JSON.parse(JSON.stringify(gameState.pieces)),
            roundTracker: {
                actedColors: gameState.roundTracker.actedColors.slice(),
                events: gameState.roundTracker.events.slice()
            }
        };
    }

    function persistStateToHost() {
        emitToHost('state_changed', {
            state: buildStateSnapshot(),
            cellInfoData: exportCustomCellInfo(false),
            cellScope: planeOption.cellScope
        });
    }

    /**
     * 判断当前角色是否为“人类玩家（汇报锚点）”
     */
    function isReportAnchorColor(color) {
        var user = planeOption.getUser(color);
        if (!user) return false;
        if (user.roleType === 'player') return true;
        // 如果全员都未标记为 player，则以首个活跃角色作为每轮汇报点
        var hasAnyPlayer = planeOption.userList.some(function (u) {
            return u.state !== 'close' && u.roleType === 'player';
        });
        if (!hasAnyPlayer) {
            for (var i = 0; i < planeOption.userList.length; i++) {
                if (planeOption.userList[i].state !== 'close') {
                    return planeOption.userList[i].color === color;
                }
            }
        }
        return false;
    }

    /**
     * 查找或创建棋盘上的全部棋子 DOM，并同步位置、徽标和堆叠偏移
     */
    function syncPiecesDOM() {
        var main = byId('boardMain');
        if (!main) return;
        var existing = main.querySelectorAll('.plane');
        for (var i = 0; i < existing.length; i++) {
            existing[i].parentNode.removeChild(existing[i]);
        }

        // 计算位置重叠计数用于微调视觉偏移
        var posGroups = {};
        for (var cIdx = 0; cIdx < COLORS.length; cIdx++) {
            var color = COLORS[cIdx];
            var u = planeOption.getUser(color);
            if (!u || u.state === 'close') continue;
            var list = gameState.pieces[color] || [];
            for (var pIdx = 0; pIdx < list.length; pIdx++) {
                var p = list[pIdx];
                var basePos = RuleEngine.getPiecePixelPosition(p);
                var key = basePos.top + ',' + basePos.left;
                if (!posGroups[key]) posGroups[key] = [];
                posGroups[key].push({ piece: p, basePos: basePos });
            }
        }

        for (var k in posGroups) {
            if (!Object.prototype.hasOwnProperty.call(posGroups, k)) continue;
            var group = posGroups[k];
            for (var g = 0; g < group.length; g++) {
                var item = group[g];
                var piece = item.piece;
                var offset = group.length > 1 ? (g - (group.length - 1) / 2) * 5 : 0;
                var el = document.createElement('div');
                el.className = 'plane' + (piece.state === 'win' ? ' plane-win' : '');
                el.setAttribute('data-color', piece.color);
                el.setAttribute('data-piece-id', String(piece.id));
                el.setAttribute('data-state', piece.state);
                el.style.top = (item.basePos.top + offset) + 'px';
                el.style.left = (item.basePos.left + offset) + 'px';
                el.style.color = PIECE_HEART_COLOR[piece.color] || piece.color;
                el.style.border = '2px solid #ddd';
                el.style.boxShadow = '0 0 4px rgba(0,0,0,0.4)';
                el.title = planeOption.getDisplayName(piece.color) + ' ' + piece.id + '号机';

                var numBadge = document.createElement('span');
                numBadge.className = 'plane-num';
                numBadge.textContent = String(piece.id);
                el.appendChild(numBadge);

                main.appendChild(el);
            }
        }
    }

    function updateDiceFace(num) {
        var diceEl = byId('dice');
        if (!diceEl) return;
        var slots = diceEl.querySelectorAll('.slot');
        for (var i = 0; i < slots.length; i++) {
            var face = parseInt(slots[i].getAttribute('data-face'), 10);
            if (face === num) {
                slots[i].classList.add('active');
            } else {
                slots[i].classList.remove('active');
            }
        }
    }

    function updateCornerHUD() {
        var capMap = { red: 'Red', blue: 'Blue', yellow: 'Yellow', green: 'Green' };
        for (var i = 0; i < COLORS.length; i++) {
            var color = COLORS[i];
            var u = planeOption.getUser(color);
            var panel = byId('corner' + capMap[color]);
            var nameEl = byId('name' + capMap[color]);
            var sdnEl = byId('sdn' + color);
            if (!panel || !nameEl || !sdnEl || !u) continue;

            var roleTag = u.roleType === 'player' ? ' [玩家]' : (u.roleType === 'npc_auto' ? ' [自动]' : (u.roleType === 'npc_manual' ? ' [手动]' : ''));
            nameEl.textContent = u.name + roleTag;

            panel.classList.toggle('is-closed', u.state === 'close');
            panel.classList.toggle('is-active', gameState.phase === 'playing' && planeOption.currentUser === color);

            if (u.state === 'close') {
                sdnEl.textContent = '未参与';
            } else if (u.state === 'win') {
                sdnEl.textContent = '已胜利';
            } else if (gameState.phase !== 'playing') {
                sdnEl.textContent = gameState.phase === 'ended' && gameState.winner === color ? '冠军!' : '待开局';
            } else if (planeOption.currentUser === color) {
                if (gameState.turnSubState === 'wait_roll') {
                    sdnEl.textContent = u.roleType === 'npc_auto' ? '自动投骰...' : '请投骰';
                } else if (gameState.turnSubState === 'rolling') {
                    sdnEl.textContent = '投骰中...';
                } else if (gameState.turnSubState === 'wait_pick') {
                    sdnEl.textContent = '点数 ' + gameState.diceNum + ' · 选棋';
                } else if (gameState.turnSubState === 'moving') {
                    sdnEl.textContent = '移动中 (' + gameState.diceNum + ')';
                }
            } else {
                sdnEl.textContent = '等待';
            }
        }

        var hudRound = byId('hudRound');
        var hudTurn = byId('hudTurn');
        if (hudRound) {
            hudRound.textContent = gameState.phase === 'playing' ? ('第 ' + gameState.roundNumber + ' 轮') : (gameState.phase === 'ended' ? '已结束' : '未开局');
        }
        if (hudTurn) {
            if (gameState.phase === 'playing') {
                hudTurn.textContent = '当前：' + planeOption.getDisplayName(planeOption.currentUser);
            } else if (gameState.phase === 'ended' && gameState.winner) {
                hudTurn.textContent = '胜者：' + planeOption.getDisplayName(gameState.winner);
            } else {
                hudTurn.textContent = '请先配置角色';
            }
        }
    }

    function clearMovableHighlight() {
        var planes = document.querySelectorAll('.plane');
        for (var i = 0; i < planes.length; i++) {
            planes[i].classList.remove('plane-glow');
            planes[i].removeAttribute('data-movable');
        }
    }

    function updateInteractiveState() {
        var diceEl = byId('dice');
        var curUser = planeOption.getUser(planeOption.currentUser);
        var isManualTurn = gameState.phase === 'playing' && curUser && curUser.roleType !== 'npc_auto';

        if (diceEl) {
            if (isManualTurn && gameState.turnSubState === 'wait_roll') {
                diceEl.classList.add('pointer');
            } else {
                diceEl.classList.remove('pointer');
            }
        }

        clearMovableHighlight();
        if (gameState.phase === 'playing' && gameState.turnSubState === 'wait_pick') {
            var movable = RuleEngine.getMovablePieces(
                gameState.pieces[planeOption.currentUser] || [],
                gameState.diceNum,
                planeOption.takeoffNums
            );
            for (var i = 0; i < movable.length; i++) {
                var el = document.querySelector('.plane[data-color="' + planeOption.currentUser + '"][data-piece-id="' + movable[i].id + '"]');
                if (el) {
                    if (isManualTurn) {
                        el.classList.add('plane-glow');
                    }
                    el.setAttribute('data-movable', '1');
                }
            }
        }

        updateCornerHUD();
        emitToHost('turn_status', {
            phase: gameState.phase,
            currentUser: planeOption.currentUser,
            isPlayerTurn: gameState.phase === 'playing' && isReportAnchorColor(planeOption.currentUser),
            roundNumber: gameState.roundNumber
        });
    }

    /**
     * 触发投骰动画
     */
    function triggerDiceRoll() {
        if (gameState.phase !== 'playing' || gameState.turnSubState !== 'wait_roll') return;
        gameState.turnSubState = 'rolling';
        updateInteractiveState();

        var diceEl = byId('dice');
        if (diceEl) {
            diceEl.classList.add('dice-rolling');
        }

        var curUser = planeOption.getUser(planeOption.currentUser);
        var isFast = curUser && curUser.roleType === 'npc_auto' && planeOption.fastNpc;
        var delay = isFast ? 180 : 480;

        setTimeout(function () {
            if (gameState.phase !== 'playing') return;
            if (diceEl) diceEl.classList.remove('dice-rolling');
            var rolled = Math.floor(Math.random() * 6) + 1;
            gameState.diceNum = rolled;
            updateDiceFace(rolled);
            onDiceComplete(rolled);
        }, delay);
    }

    function markColorActed(color) {
        if (gameState.roundTracker.actedColors.indexOf(color) === -1) {
            gameState.roundTracker.actedColors.push(color);
        }
    }

    function hasOtherColorActed(nextColor) {
        for (var i = 0; i < gameState.roundTracker.actedColors.length; i++) {
            if (gameState.roundTracker.actedColors[i] !== nextColor) {
                return true;
            }
        }
        return false;
    }

    function appendRoundEvent(text) {
        gameState.roundTracker.events.push(text);
    }

    /**
     * 骰子落下后的判定
     */
    function onDiceComplete(rolled) {
        var color = planeOption.currentUser;
        var user = planeOption.getUser(color);
        var displayName = planeOption.getDisplayName(color);

        if (rolled === 6) {
            gameState.sixTime += 1;
        } else {
            gameState.sixTime = 0;
        }

        if (gameState.sixTime >= 3) {
            var returned = RuleEngine.applyTripleSixPenalty(gameState.pieces[color]);
            gameState.sixTime = 0;
            appendRoundEvent(displayName + ' 连续三次掷出 6，在场棋子(' + (returned.length > 0 ? returned.join(',') + '号机' : '无') + ')被收回停机坪');
            showToast(displayName + ' 连投3个6，棋子打回停机坪！');
            syncPiecesDOM();
            markColorActed(color);
            persistStateToHost();
            setTimeout(function () { advanceToNextUser(true); }, 550);
            return;
        }

        var movable = RuleEngine.getMovablePieces(gameState.pieces[color], rolled, planeOption.takeoffNums);
        if (movable.length === 0) {
            appendRoundEvent(displayName + ' 掷出 ' + rolled + '，无可移动棋子');
            markColorActed(color);
            if (rolled === 6) {
                // 即使当前无子可动（理论上全在win才可能，否则6可起飞），防死循环直接换下家
                gameState.sixTime = 0;
            }
            persistStateToHost();
            var skipDelay = (user && user.roleType === 'npc_auto' && planeOption.fastNpc) ? 250 : 750;
            setTimeout(function () { advanceToNextUser(true); }, skipDelay);
            return;
        }

        gameState.turnSubState = 'wait_pick';
        updateInteractiveState();

        if (user && user.roleType === 'npc_auto') {
            var pickDelay = planeOption.fastNpc ? 160 : 450;
            npcTimerId = setTimeout(function () {
                if (gameState.phase !== 'playing' || gameState.turnSubState !== 'wait_pick') return;
                var best = RuleEngine.chooseBestNpcPiece(
                    gameState.pieces[color],
                    rolled,
                    planeOption.takeoffNums,
                    gameState.pieces
                );
                if (best) {
                    executePieceMove(best);
                }
            }, pickDelay);
        }
    }

    /**
     * 依次播放棋子每步动画，然后落定状态
     */
    function executePieceMove(piece) {
        if (gameState.phase !== 'playing' || gameState.turnSubState !== 'wait_pick') return;
        gameState.turnSubState = 'moving';
        clearMovableHighlight();
        updateCornerHUD();

        var color = piece.color;
        var user = planeOption.getUser(color);
        var isFast = user && user.roleType === 'npc_auto' && planeOption.fastNpc;
        var sim = RuleEngine.simulatePieceMove(piece, gameState.diceNum, gameState.pieces);
        var pieceEl = document.querySelector('.plane[data-color="' + color + '"][data-piece-id="' + piece.id + '"]');

        function runStep(index) {
            if (index >= sim.steps.length) {
                finalizePieceMove(piece, sim);
                return;
            }
            var stepInfo = sim.steps[index];
            var duration = isFast ? Math.max(45, Math.round(stepInfo.duration * 0.28)) : stepInfo.duration;
            if (pieceEl) {
                pieceEl.style.transition = 'top ' + duration + 'ms linear, left ' + duration + 'ms linear';
                pieceEl.style.top = stepInfo.top + 'px';
                pieceEl.style.left = stepInfo.left + 'px';
            }
            setTimeout(function () {
                runStep(index + 1);
            }, duration + 20);
        }

        runStep(0);
    }

    function finalizePieceMove(piece, sim) {
        piece.state = sim.finalState;
        piece.coordId = sim.finalCoordId;
        piece.step = sim.finalStep;

        // 处理被击落的敌方棋子
        var captureMsgs = [];
        for (var i = 0; i < sim.captures.length; i++) {
            var cap = sim.captures[i];
            var list = gameState.pieces[cap.color] || [];
            for (var j = 0; j < list.length; j++) {
                if (list[j].id === cap.pieceId) {
                    list[j].state = 'unready';
                    list[j].coordId = 0;
                    list[j].step = 0;
                    captureMsgs.push('击落' + planeOption.getDisplayName(cap.color) + cap.pieceId + '号机');
                }
            }
        }

        syncPiecesDOM();

        var actorName = planeOption.getDisplayName(piece.color);
        var actionText = actorName + ' 掷出 ' + gameState.diceNum + '，' + piece.id + '号机';
        if (sim.type === 'takeoff') {
            actionText += '起飞至 ' + RuleEngine.describePieceLocation(piece, cellInfoData);
        } else if (sim.finalState === 'win') {
            actionText += '抵达终点！';
        } else {
            var tags = [];
            if (sim.didSuperJump) tags.push('超级飞跃');
            else if (sim.didJump) tags.push('同色前跳');
            if (sim.bounced) tags.push('终点折返');
            actionText += '移动至 ' + RuleEngine.describePieceLocation(piece, cellInfoData);
            if (tags.length > 0) actionText += '（' + tags.join('+') + '）';
        }
        if (captureMsgs.length > 0) {
            actionText += '，并' + captureMsgs.join('、');
        }
        appendRoundEvent(actionText);
        markColorActed(piece.color);

        // 检查胜利
        if (RuleEngine.isUserVictory(gameState.pieces[piece.color], planeOption.pieceCount)) {
            var winnerUser = planeOption.getUser(piece.color);
            if (winnerUser) winnerUser.state = 'win';
            gameState.phase = 'ended';
            gameState.winner = piece.color;
            gameState.turnSubState = 'ended';
            persistStateToHost();
            updateInteractiveState();
            emitRoundReport(true);
            showVictoryModal(piece.color);
            return;
        }

        // 投出 6 继续连投
        if (gameState.diceNum === 6 && gameState.sixTime < 3) {
            gameState.turnSubState = 'wait_roll';
            persistStateToHost();
            updateInteractiveState();
            scheduleNpcTurnIfNeeded();
            return;
        }

        gameState.sixTime = 0;
        persistStateToHost();
        advanceToNextUser(true);
    }

    function advanceToNextUser(allowRoundReport) {
        if (gameState.phase !== 'playing') return;

        var idx = COLORS.indexOf(planeOption.currentUser);
        var nextColor = null;
        for (var step = 1; step <= 4; step++) {
            var candidate = COLORS[(idx + step) % 4];
            var u = planeOption.getUser(candidate);
            if (u && u.state === 'normal') {
                nextColor = candidate;
                break;
            }
        }
        if (!nextColor) return;

        planeOption.currentUser = nextColor;
        gameState.sixTime = 0;
        gameState.turnSubState = 'wait_roll';

        // 当轮次回到“玩家本人”（且本轮至少有其他角色行动过）时触发位置汇报
        if (allowRoundReport && isReportAnchorColor(nextColor) && hasOtherColorActed(nextColor)) {
            emitRoundReport(false);
            gameState.roundNumber += 1;
            gameState.roundTracker = { actedColors: [], events: [] };
        }

        persistStateToHost();
        updateInteractiveState();
        scheduleNpcTurnIfNeeded();
    }

    function scheduleNpcTurnIfNeeded() {
        if (npcTimerId) {
            clearTimeout(npcTimerId);
            npcTimerId = null;
        }
        if (gameState.phase !== 'playing' || gameState.turnSubState !== 'wait_roll') return;
        var curUser = planeOption.getUser(planeOption.currentUser);
        if (curUser && curUser.roleType === 'npc_auto') {
            var waitMs = planeOption.fastNpc ? 220 : 600;
            npcTimerId = setTimeout(function () {
                triggerDiceRoll();
            }, waitMs);
        }
    }

    /**
     * 生成汇总报告并发送至宿主（填入 SillyTavern 底部输入框）
     */
    function emitRoundReport(isVictory) {
        var snapshot = buildStateSnapshot();
        var text = RuleEngine.buildRoundReportText(snapshot, cellInfoData);
        if (isVictory && gameState.winner) {
            text = '🏆 ' + planeOption.getDisplayName(gameState.winner) + ' 已率先将全部棋子送达终点，获得本局胜利！\n' + text;
        }
        emitToHost('round_report', {
            text: text,
            inputMode: planeOption.inputMode,
            isVictory: !!isVictory
        });
        showToast(isVictory ? '胜利战报已填入酒馆输入框！' : '新一轮战报已填入底部输入框');
    }

    function showVictoryModal(winnerColor) {
        var overlay = byId('victoryOverlay');
        var title = byId('victoryTitle');
        var desc = byId('victoryDesc');
        if (!overlay || !title || !desc) return;
        title.textContent = '🎉 ' + planeOption.getDisplayName(winnerColor) + ' 获胜！';
        desc.textContent = '全部 ' + planeOption.pieceCount + ' 枚棋子已顺利抵达终点。\n胜利战报已自动生成到聊天输入框。';
        overlay.classList.add('active');
    }

    /**
     * 开始新一局
     */
    function startNewGame() {
        if (npcTimerId) {
            clearTimeout(npcTimerId);
            npcTimerId = null;
        }
        if (!planeOption.setTakeoffNums()) {
            showToast('请至少选择一个起飞点数！');
            return;
        }
        planeOption.setPieceCount();
        planeOption.setUserList();
        syncExtraOptionsFromDOM();

        if (!planeOption.hasActivePlayer()) {
            showToast('请至少开启一个角色（不能全部设为“无”）！');
            return;
        }

        planeOption.setFirstUser();
        gameState.phase = 'playing';
        gameState.winner = null;
        gameState.diceNum = 1;
        gameState.sixTime = 0;
        gameState.roundNumber = 1;
        gameState.turnSubState = 'wait_roll';
        gameState.roundTracker = { actedColors: [], events: [] };

        for (var i = 0; i < COLORS.length; i++) {
            var color = COLORS[i];
            var u = planeOption.getUser(color);
            var list = [];
            if (u && u.state !== 'close') {
                for (var p = 1; p <= planeOption.pieceCount; p++) {
                    list.push({ id: p, color: color, state: 'unready', coordId: 0, step: 0 });
                }
            }
            gameState.pieces[color] = list;
        }

        byId('optionPanel').style.display = 'none';
        byId('victoryOverlay').classList.remove('active');
        syncPiecesDOM();
        updateDiceFace(1);
        persistStateToHost();
        updateInteractiveState();
        scheduleNpcTurnIfNeeded();
    }

    function syncExtraOptionsFromDOM() {
        var fastEl = byId('optFastNpc');
        var fmtEl = byId('optReportFormat');
        var inEl = byId('optInputMode');
        var scopeEl = byId('optCellScope');
        if (fastEl) planeOption.fastNpc = !!fastEl.checked;
        if (fmtEl) planeOption.reportFormat = fmtEl.value;
        if (inEl) planeOption.inputMode = inEl.value;
        if (scopeEl) planeOption.cellScope = scopeEl.value;
    }

    function syncDOMFromOptions() {
        for (var i = 0; i < COLORS.length; i++) {
            var color = COLORS[i];
            var u = planeOption.getUser(color);
            if (!u) continue;
            var nameInput = byId(color + 'Name');
            if (nameInput) nameInput.value = u.name;
            var btns = document.querySelectorAll('#' + color + 'User li');
            for (var b = 0; b < btns.length; b++) {
                var r = btns[b].getAttribute('data-role');
                btns[b].classList.toggle('bth', r === u.roleType);
            }
        }
        var takeoffBoxes = document.querySelectorAll('#qifei input[type="checkbox"]');
        for (var t = 0; t < takeoffBoxes.length; t++) {
            takeoffBoxes[t].checked = planeOption.takeoffNums.indexOf(parseInt(takeoffBoxes[t].value, 10)) !== -1;
        }
        var countRadios = document.querySelectorAll('#pieceCount input[type="radio"]');
        for (var c = 0; c < countRadios.length; c++) {
            countRadios[c].checked = parseInt(countRadios[c].value, 10) === planeOption.pieceCount;
        }
        var fastEl = byId('optFastNpc');
        var fmtEl = byId('optReportFormat');
        var inEl = byId('optInputMode');
        var scopeEl = byId('optCellScope');
        if (fastEl) fastEl.checked = !!planeOption.fastNpc;
        if (fmtEl) fmtEl.value = planeOption.reportFormat;
        if (inEl) inEl.value = planeOption.inputMode;
        if (scopeEl) scopeEl.value = planeOption.cellScope;
    }

    /**
     * 从宿主存档恢复对局与格子数据
     */
    function applyHostState(payload) {
        if (!payload) return;
        if (payload.tavernNames) {
            tavernNamesContext = payload.tavernNames;
            var fillBtn = byId('btnFillTavernNames');
            if (fillBtn) fillBtn.style.display = 'inline-block';
        }
        if (payload.cellInfoData) {
            applyCellInfoData(payload.cellInfoData);
            refreshBoardCellIndicators();
            renderCellEditorList();
        }
        if (payload.state && payload.state.version === 1) {
            var s = payload.state;
            planeOption.fromJSON({
                userList: s.players,
                currentUser: s.currentUser,
                takeoffNums: s.settings && s.settings.takeoffNums,
                pieceCount: s.settings && s.settings.pieceCount,
                fastNpc: s.settings && s.settings.fastNpc,
                reportFormat: s.settings && s.settings.reportFormat,
                inputMode: s.settings && s.settings.inputMode,
                cellScope: s.settings && s.settings.cellScope
            });
            gameState.phase = s.phase || 'setup';
            gameState.winner = s.winner || null;
            gameState.diceNum = s.diceNum || 1;
            gameState.sixTime = s.sixTime || 0;
            gameState.roundNumber = s.roundNumber || 1;
            gameState.turnSubState = s.turnSubState === 'moving' || s.turnSubState === 'rolling' ? 'wait_roll' : (s.turnSubState || 'wait_roll');
            gameState.pieces = s.pieces || { red: [], blue: [], yellow: [], green: [] };
            gameState.roundTracker = {
                actedColors: (s.roundTracker && Array.isArray(s.roundTracker.actedColors)) ? s.roundTracker.actedColors : [],
                events: (s.roundTracker && Array.isArray(s.roundTracker.events)) ? s.roundTracker.events : []
            };

            syncDOMFromOptions();
            updateDiceFace(gameState.diceNum);
            syncPiecesDOM();

            if (gameState.phase === 'playing' || gameState.phase === 'ended') {
                byId('optionPanel').style.display = 'none';
                if (gameState.phase === 'ended' && gameState.winner) {
                    showVictoryModal(gameState.winner);
                } else {
                    byId('victoryOverlay').classList.remove('active');
                }
                updateInteractiveState();
                scheduleNpcTurnIfNeeded();
            } else {
                byId('optionPanel').style.display = 'flex';
                updateInteractiveState();
            }
        }
    }

    // ==================== 棋盘绘制与格子编辑 ====================
    function getBoardColor(colorName) {
        switch (colorName) {
            case 'red': return '#FF5252';
            case 'blue': return '#448AFF';
            case 'yellow': return '#FFD740';
            case 'green': return '#69F0AE';
            default: return '#e0e0e0';
        }
    }

    function getRunwayColor(id) {
        for (var color in RUNWAY_MAP) {
            if (id >= RUNWAY_MAP[color].start && id <= RUNWAY_MAP[color].end) {
                return color;
            }
        }
        return null;
    }

    function createBoardCell(top, left, color, id, extraClass) {
        var cell = document.createElement('div');
        cell.className = 'board-cell' + (extraClass ? ' ' + extraClass : '');
        cell.style.top = (parseInt(top, 10) + 5) + 'px';
        cell.style.left = (parseInt(left, 10) + 5) + 'px';
        cell.style.backgroundColor = color;

        if (id !== undefined) {
            cell.classList.add('board-cell-clickable');
            cell.setAttribute('data-cell-id', String(id));
            if (cellInfoData[id] && cellInfoData[id] !== 'empty') {
                cell.classList.add('board-cell-has-text');
            }
            cell.addEventListener('click', function (e) {
                e.stopPropagation();
                openCellModal(id);
            });
        }
        byId('boardMain').insertBefore(cell, byId('boardMain').firstChild);
    }

    function refreshBoardCellIndicators() {
        var cells = document.querySelectorAll('.board-cell[data-cell-id]');
        for (var i = 0; i < cells.length; i++) {
            var id = parseInt(cells[i].getAttribute('data-cell-id'), 10);
            var hasCustom = cellInfoData[id] && cellInfoData[id] !== 'empty';
            cells[i].classList.toggle('board-cell-has-text', !!hasCustom);
        }
    }

    function drawSuperJumpLines() {
        var superJumps = [
            { startId: 5, endId: 17, color: 'green', direction: 'vertical' },
            { startId: 18, endId: 30, color: 'red', direction: 'horizontal' },
            { startId: 31, endId: 43, color: 'blue', direction: 'vertical' },
            { startId: 44, endId: 4, color: 'yellow', direction: 'horizontal' }
        ];
        var lightColors = {
            red: 'rgba(255, 82, 82, 0.45)',
            blue: 'rgba(68, 138, 255, 0.45)',
            yellow: 'rgba(255, 195, 0, 0.45)',
            green: 'rgba(76, 175, 80, 0.45)'
        };
        var main = byId('boardMain');
        for (var i = 0; i < superJumps.length; i++) {
            var sj = superJumps[i];
            var startCoord = RuleEngine.COORD_MAP[sj.startId];
            var endCoord = RuleEngine.COORD_MAP[sj.endId];
            if (!startCoord || !endCoord) continue;
            var startCY = parseInt(startCoord.top, 10) + 25;
            var startCX = parseInt(startCoord.left, 10) + 25;
            var endCY = parseInt(endCoord.top, 10) + 25;
            var endCX = parseInt(endCoord.left, 10) + 25;
            var line = document.createElement('div');
            line.className = 'super-jump-line';
            if (sj.direction === 'vertical') {
                line.style.top = Math.min(startCY, endCY) + 'px';
                line.style.left = Math.round((startCX + endCX) / 2) + 'px';
                line.style.height = Math.abs(endCY - startCY) + 'px';
                line.style.width = '0px';
                line.style.borderLeft = '4px dashed ' + lightColors[sj.color];
            } else {
                line.style.top = Math.round((startCY + endCY) / 2) + 'px';
                line.style.left = Math.min(startCX, endCX) + 'px';
                line.style.width = Math.abs(endCX - startCX) + 'px';
                line.style.height = '0px';
                line.style.borderTop = '4px dashed ' + lightColors[sj.color];
            }
            main.insertBefore(line, main.firstChild);
        }
    }

    function drawBoard() {
        if (typeof COORD !== 'undefined') {
            for (var i = 0; i < COORD.length; i++) {
                var c = COORD[i];
                var runwayColor = getRunwayColor(c.id);
                var cellColor = runwayColor ? getBoardColor(runwayColor) : getBoardColor(c.color);
                var extraClass = '';
                if (c.id === 66 || c.id === 76 || c.id === 86 || c.id === 96) {
                    extraClass = 'board-cell-flag';
                }
                var arrowDir = TURN_ARROW_MAP[c.id] || SUPER_JUMP_ARROW_MAP[c.id];
                if (arrowDir) {
                    extraClass = 'board-cell-arrow board-cell-arrow-' + arrowDir;
                }
                createBoardCell(c.top, c.left, cellColor, c.id, extraClass);
            }
        }
        var hangars = [
            { coords: initRedCoord, color: 'red' },
            { coords: initBlueCoord, color: 'blue' },
            { coords: initYellowCoord, color: 'yellow' },
            { coords: initGreenCoord, color: 'green' }
        ];
        for (var h = 0; h < hangars.length; h++) {
            var group = hangars[h];
            for (var j = 0; j < group.coords.length; j++) {
                createBoardCell(group.coords[j].top, group.coords[j].left, getBoardColor(group.color));
            }
        }
        var takeoffPositions = [
            { top: 45, left: 678, id: 100, arrow: 'down' },
            { top: 678, left: 896, id: 101, arrow: 'left' },
            { top: 892, left: 258, id: 102, arrow: 'up' },
            { top: 259, left: 45, id: 103, arrow: 'right' }
        ];
        for (var t = 0; t < takeoffPositions.length; t++) {
            var tp = takeoffPositions[t];
            createBoardCell(tp.top, tp.left, '#333333', tp.id, 'board-cell-arrow board-cell-arrow-' + tp.arrow);
        }
        drawSuperJumpLines();
    }

    function findCellLabel(cellId) {
        var list = getCellMetadataList();
        for (var i = 0; i < list.length; i++) {
            if (list[i].id === cellId) return list[i].label;
        }
        return '格子 #' + cellId;
    }

    function openCellModal(cellId) {
        activeEditCellId = cellId;
        var text = cellInfoData[cellId] || 'empty';
        byId('cellModalTitle').textContent = findCellLabel(cellId);
        byId('cellModalContent').textContent = text;
        byId('cellModalContent').style.display = 'block';
        byId('cellModalEditBox').style.display = 'none';
        byId('cellModalFooter').style.display = 'block';
        byId('cellModal').classList.add('active');
    }

    function closeCellModal() {
        activeEditCellId = null;
        byId('cellModal').classList.remove('active');
    }

    function renderCellEditorList() {
        var container = byId('cellEditorList');
        if (!container) return;
        var keyword = (byId('cellSearchInput') ? byId('cellSearchInput').value : '').trim().toLowerCase();
        var list = getCellMetadataList();
        container.innerHTML = '';

        for (var i = 0; i < list.length; i++) {
            var item = list[i];
            if (currentCellFilter !== 'all' && item.group !== currentCellFilter) continue;
            var val = cellInfoData[item.id] || 'empty';
            if (keyword && item.label.toLowerCase().indexOf(keyword) === -1 && String(val).toLowerCase().indexOf(keyword) === -1) {
                continue;
            }
            var row = document.createElement('div');
            row.className = 'cell-editor-row';

            var lbl = document.createElement('span');
            lbl.className = 'cell-editor-label';
            lbl.textContent = item.label;

            var input = document.createElement('input');
            input.type = 'text';
            input.className = 'cell-editor-input';
            input.value = val === 'empty' ? '' : val;
            input.placeholder = 'empty';
            input.setAttribute('data-cell-id', String(item.id));
            input.addEventListener('input', (function (cid) {
                return function (e) {
                    var v = e.target.value.trim();
                    cellInfoData[cid] = v === '' ? 'empty' : e.target.value;
                    refreshBoardCellIndicators();
                };
            })(item.id));

            row.appendChild(lbl);
            row.appendChild(input);
            container.appendChild(row);
        }
    }

    function openOptionPanel(tabName) {
        var panel = byId('optionPanel');
        panel.style.display = 'flex';
        var closeBtn = byId('btnCloseOption');
        var applyBtn = byId('btnApplyOnly');
        var inPlay = gameState.phase === 'playing' || gameState.phase === 'ended';
        if (closeBtn) closeBtn.style.display = inPlay ? 'inline-block' : 'none';
        if (applyBtn) applyBtn.style.display = inPlay ? 'inline-block' : 'none';

        var tabs = document.querySelectorAll('.option-tab');
        var bodies = document.querySelectorAll('.option-tab-body');
        for (var i = 0; i < tabs.length; i++) {
            var active = tabs[i].getAttribute('data-tab') === tabName;
            tabs[i].classList.toggle('active', active);
        }
        for (var j = 0; j < bodies.length; j++) {
            var idMatch = (tabName === 'game' && bodies[j].id === 'tabGame') || (tabName === 'cells' && bodies[j].id === 'tabCells');
            bodies[j].classList.toggle('active', idMatch);
        }
        if (tabName === 'cells') {
            renderCellEditorList();
        }
    }

    function bindEvents() {
        // 骰子点击
        byId('dice').addEventListener('click', function () {
            var curUser = planeOption.getUser(planeOption.currentUser);
            if (!curUser || curUser.roleType === 'npc_auto') return;
            triggerDiceRoll();
        });

        // 棋子点击（可走棋子走棋；否则点击查看所在格详情）
        byId('boardMain').addEventListener('click', function (e) {
            var target = e.target;
            while (target && target !== this && !target.classList.contains('plane')) {
                target = target.parentNode;
            }
            if (!target || !target.classList || !target.classList.contains('plane')) return;
            e.stopPropagation();

            var color = target.getAttribute('data-color');
            var pieceId = parseInt(target.getAttribute('data-piece-id'), 10);
            var curUser = planeOption.getUser(planeOption.currentUser);
            var isMovable = target.getAttribute('data-movable') === '1';

            if (isMovable && curUser && curUser.roleType !== 'npc_auto' && color === planeOption.currentUser) {
                var list = gameState.pieces[color] || [];
                for (var i = 0; i < list.length; i++) {
                    if (list[i].id === pieceId) {
                        executePieceMove(list[i]);
                        return;
                    }
                }
            }

            // 非移动态点棋子透传显示格信息
            var pState = target.getAttribute('data-state');
            if (pState === 'ready') {
                openCellModal(RuleEngine.TAKEOFF_COORD[color].cellId);
            } else if (pState === 'running') {
                var list2 = gameState.pieces[color] || [];
                for (var j = 0; j < list2.length; j++) {
                    if (list2[j].id === pieceId && list2[j].coordId) {
                        openCellModal(list2[j].coordId);
                        break;
                    }
                }
            }
        });

        // 角色身份按钮切换
        for (var i = 0; i < COLORS.length; i++) {
            (function (color) {
                var ul = byId(color + 'User');
                if (!ul) return;
                ul.addEventListener('click', function (e) {
                    var li = e.target;
                    if (!li || !li.classList.contains('role-btn')) return;
                    var siblings = ul.querySelectorAll('.role-btn');
                    for (var s = 0; s < siblings.length; s++) {
                        siblings[s].classList.remove('bth');
                    }
                    li.classList.add('bth');
                });
            })(COLORS[i]);
        }

        // 设置 Tab 切换
        var tabBtns = document.querySelectorAll('.option-tab');
        for (var tb = 0; tb < tabBtns.length; tb++) {
            tabBtns[tb].addEventListener('click', function () {
                openOptionPanel(this.getAttribute('data-tab'));
            });
        }

        byId('begin').addEventListener('click', startNewGame);
        byId('btnApplyOnly').addEventListener('click', function () {
            planeOption.setUserList();
            syncExtraOptionsFromDOM();
            // 若对局中途启用了此前关闭的颜色，补齐其棋子；若关闭了当前行动方，则切到下家
            for (var cIdx = 0; cIdx < COLORS.length; cIdx++) {
                var c = COLORS[cIdx];
                var u = planeOption.getUser(c);
                if (u && u.state === 'normal' && (!gameState.pieces[c] || gameState.pieces[c].length === 0)) {
                    gameState.pieces[c] = [];
                    for (var pid = 1; pid <= planeOption.pieceCount; pid++) {
                        gameState.pieces[c].push({ id: pid, color: c, state: 'unready', coordId: 0, step: 0 });
                    }
                }
            }
            syncPiecesDOM();
            var cur = planeOption.getUser(planeOption.currentUser);
            if (gameState.phase === 'playing' && (!cur || cur.state !== 'normal')) {
                advanceToNextUser(false);
            }
            byId('optionPanel').style.display = 'none';
            updateInteractiveState();
            persistStateToHost();
            scheduleNpcTurnIfNeeded();
            showToast('设置已保存');
        });
        byId('btnCloseOption').addEventListener('click', function () {
            byId('optionPanel').style.display = 'none';
        });

        byId('btnOpenSettings').addEventListener('click', function () {
            syncDOMFromOptions();
            openOptionPanel('game');
        });
        byId('btnOpenCellEditor').addEventListener('click', function () {
            openOptionPanel('cells');
        });
        byId('btnManualReport').addEventListener('click', function () {
            if (gameState.phase === 'setup') {
                showToast('请先开始一局游戏');
                return;
            }
            emitRoundReport(gameState.phase === 'ended');
        });

        // 快捷填充酒馆名字
        byId('btnFillTavernNames').addEventListener('click', function () {
            if (!tavernNamesContext) return;
            if (tavernNamesContext.userName) byId('redName').value = tavernNamesContext.userName;
            if (tavernNamesContext.charName) byId('blueName').value = tavernNamesContext.charName;
            showToast('已填充酒馆当前用户与角色名');
        });

        // 格子编辑器过滤与导入导出
        byId('cellFilterPills').addEventListener('click', function (e) {
            if (!e.target.classList.contains('filter-pill')) return;
            var pills = this.querySelectorAll('.filter-pill');
            for (var p = 0; p < pills.length; p++) pills[p].classList.remove('active');
            e.target.classList.add('active');
            currentCellFilter = e.target.getAttribute('data-group');
            renderCellEditorList();
        });
        byId('cellSearchInput').addEventListener('input', renderCellEditorList);
        byId('btnSaveCells').addEventListener('click', function () {
            syncExtraOptionsFromDOM();
            persistStateToHost();
            showToast('格子自定义文本已保存');
            if (gameState.phase === 'playing' || gameState.phase === 'ended') {
                byId('optionPanel').style.display = 'none';
            } else {
                openOptionPanel('game');
            }
        });
        byId('btnResetCells').addEventListener('click', function () {
            cellInfoData = createDefaultCellInfoData();
            refreshBoardCellIndicators();
            renderCellEditorList();
            persistStateToHost();
            showToast('已重置全部格子为 empty');
        });
        byId('btnExportCells').addEventListener('click', function () {
            byId('jsonModalTitle').textContent = '导出自定义格子 JSON';
            byId('jsonModalTextarea').value = JSON.stringify(exportCustomCellInfo(false), null, 2);
            byId('btnJsonApply').style.display = 'none';
            byId('jsonModal').classList.add('active');
        });
        byId('btnImportCells').addEventListener('click', function () {
            byId('jsonModalTitle').textContent = '导入格子 JSON（仅填写需修改的格号）';
            byId('jsonModalTextarea').value = '';
            byId('btnJsonApply').style.display = 'inline-block';
            byId('jsonModal').classList.add('active');
        });
        byId('jsonModalClose').addEventListener('click', function () {
            byId('jsonModal').classList.remove('active');
        });
        byId('btnJsonCopy').addEventListener('click', function () {
            var ta = byId('jsonModalTextarea');
            ta.select();
            try {
                document.execCommand('copy');
                showToast('已复制到剪贴板');
            } catch (_) {
                showToast('请手动复制文本框内容');
            }
        });
        byId('btnJsonApply').addEventListener('click', function () {
            try {
                var parsed = JSON.parse(byId('jsonModalTextarea').value || '{}');
                applyCellInfoData(parsed);
                refreshBoardCellIndicators();
                renderCellEditorList();
                persistStateToHost();
                byId('jsonModal').classList.remove('active');
                showToast('格子配置导入成功');
            } catch (err) {
                showToast('JSON 格式有误：' + err.message);
            }
        });

        // 格子详情与内联编辑
        byId('cellModalClose').addEventListener('click', closeCellModal);
        byId('cellModal').addEventListener('click', function (e) {
            if (e.target === this) closeCellModal();
        });
        byId('btnCellStartEdit').addEventListener('click', function () {
            if (activeEditCellId === null) return;
            var cur = cellInfoData[activeEditCellId];
            byId('cellModalTextarea').value = (!cur || cur === 'empty') ? '' : cur;
            byId('cellModalContent').style.display = 'none';
            byId('cellModalFooter').style.display = 'none';
            byId('cellModalEditBox').style.display = 'block';
        });
        byId('btnCellCancelEdit').addEventListener('click', function () {
            byId('cellModalContent').style.display = 'block';
            byId('cellModalFooter').style.display = 'block';
            byId('cellModalEditBox').style.display = 'none';
        });
        byId('btnCellSaveEdit').addEventListener('click', function () {
            if (activeEditCellId === null) return;
            var v = byId('cellModalTextarea').value.trim();
            cellInfoData[activeEditCellId] = v === '' ? 'empty' : byId('cellModalTextarea').value;
            byId('cellModalContent').textContent = cellInfoData[activeEditCellId];
            byId('cellModalContent').style.display = 'block';
            byId('cellModalFooter').style.display = 'block';
            byId('cellModalEditBox').style.display = 'none';
            refreshBoardCellIndicators();
            renderCellEditorList();
            persistStateToHost();
            showToast('格子 #' + activeEditCellId + ' 文本已更新');
        });

        // 胜利按钮
        byId('btnVictoryRestart').addEventListener('click', function () {
            byId('victoryOverlay').classList.remove('active');
            syncDOMFromOptions();
            openOptionPanel('game');
        });
        byId('btnVictoryClose').addEventListener('click', function () {
            byId('victoryOverlay').classList.remove('active');
        });

        // 接收宿主恢复状态消息
        root.addEventListener('message', function (event) {
            var data = event.data;
            if (!data || data.source !== 'aeroplane-chess-host') return;
            if (data.type === 'init_state') {
                applyHostState(data.payload);
            }
        });
    }

    function initApp() {
        drawBoard();
        syncDOMFromOptions();
        updateInteractiveState();
        bindEvents();
        emitToHost('board_ready', {});
    }

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initApp);
        } else {
            initApp();
        }
    }

    root.AeroplaneGame = {
        startNewGame: startNewGame,
        applyHostState: applyHostState,
        buildStateSnapshot: buildStateSnapshot
    };
})(typeof window !== 'undefined' ? window : globalThis);
