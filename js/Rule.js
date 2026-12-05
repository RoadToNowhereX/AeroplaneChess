/**
 * 飞行棋纯规则引擎与路径/战斗计算（与 DOM 解耦，便于测试与状态同步）
 */
(function (root) {
    var CoordLib = typeof module !== 'undefined' && module.exports ? require('./Coord.js') : root;

    var START_OFFSET = {
        red: 0,
        blue: 13,
        yellow: 26,
        green: 39
    };

    var TAKEOFF_COORD = {
        red: { id: 0, cellId: 100, top: 47, left: 687 },
        blue: { id: 13, cellId: 101, top: 685, left: 902 },
        yellow: { id: 26, cellId: 102, top: 900, left: 250 },
        green: { id: 39, cellId: 103, top: 251, left: 35 }
    };

    var RUNWAY_BASE = {
        red: 60,
        blue: 70,
        yellow: 80,
        green: 90
    };

    var CROSS_RUNWAY_ATTACK_CELL = {
        red: 83,
        blue: 93,
        yellow: 63,
        green: 73
    };

    var HANGAR_COORDS = {
        red: CoordLib.initRedCoord,
        blue: CoordLib.initBlueCoord,
        yellow: CoordLib.initYellowCoord,
        green: CoordLib.initGreenCoord
    };

    function getCoordMap() {
        var map = {};
        var list = CoordLib.COORD || [];
        for (var i = 0; i < list.length; i++) {
            map[list[i].id] = list[i];
        }
        return map;
    }

    var COORD_MAP = getCoordMap();

    /**
     * 根据颜色和相对步数 (1..56) 计算棋盘格子 ID
     */
    function stepToCoordId(color, step) {
        if (step <= 0) {
            return TAKEOFF_COORD[color].id;
        }
        if (step <= 50) {
            return ((START_OFFSET[color] + step - 1) % 52) + 1;
        }
        return RUNWAY_BASE[color] + (step - 50);
    }

    /**
     * 获取机库停放坐标
     */
    function getHangarPosition(color, pieceIndex) {
        var coords = HANGAR_COORDS[color] || [];
        for (var i = 0; i < coords.length; i++) {
            if (coords[i].id === pieceIndex) {
                return {
                    top: parseInt(coords[i].top, 10),
                    left: parseInt(coords[i].left, 10)
                };
            }
        }
        return { top: 0, left: 0 };
    }

    /**
     * 获取棋盘任意位置的像素坐标
     */
    function getPiecePixelPosition(piece) {
        if (piece.state === 'unready' || piece.state === 'win') {
            return getHangarPosition(piece.color, piece.id);
        }
        if (piece.state === 'ready') {
            var tk = TAKEOFF_COORD[piece.color];
            return { top: tk.top, left: tk.left };
        }
        var c = COORD_MAP[piece.coordId];
        if (!c) {
            return getHangarPosition(piece.color, piece.id);
        }
        return { top: parseInt(c.top, 10), left: parseInt(c.left, 10) };
    }

    /**
     * 检查某棋子在当前点数下是否可以行动
     */
    function canPieceMove(piece, diceNum, takeoffNums) {
        if (!piece || piece.state === 'win') return false;
        if (piece.state === 'unready') {
            return takeoffNums.indexOf(diceNum) !== -1;
        }
        return piece.state === 'ready' || piece.state === 'running';
    }

    /**
     * 找出玩家当前所有合法可移动棋子
     */
    function getMovablePieces(pieces, diceNum, takeoffNums) {
        var result = [];
        for (var i = 0; i < pieces.length; i++) {
            if (canPieceMove(pieces[i], diceNum, takeoffNums)) {
                result.push(pieces[i]);
            }
        }
        return result;
    }

    /**
     * 找出在特定格子 ID 上会被攻击打回的敌方棋子
     */
    function findAttackTargets(allPiecesByColor, attackerColor, coordId) {
        var victims = [];
        for (var color in allPiecesByColor) {
            if (!Object.prototype.hasOwnProperty.call(allPiecesByColor, color) || color === attackerColor) {
                continue;
            }
            var list = allPiecesByColor[color] || [];
            for (var i = 0; i < list.length; i++) {
                if (list[i].state === 'running' && list[i].coordId === coordId) {
                    victims.push(list[i]);
                }
            }
        }
        return victims;
    }

    /**
     * 向走棋轨迹追加一个跳跃/飞跃落点
     */
    function appendMoveStep(path, coordId, step, duration, flagName) {
        var cell = COORD_MAP[coordId];
        var stepInfo = {
            coordId: coordId,
            step: step,
            top: parseInt(cell.top, 10),
            left: parseInt(cell.left, 10),
            duration: duration
        };
        if (flagName) {
            stepInfo[flagName] = true;
        }
        path.push(stepInfo);
    }

    /**
     * 收集指定格子上的敌方棋子并写入 captures，返回击落数量
     */
    function captureEnemiesAt(allPiecesByColor, attackerColor, coordId, captures) {
        var hits = findAttackTargets(allPiecesByColor, attackerColor, coordId);
        for (var i = 0; i < hits.length; i++) {
            captures.push({ color: hits[i].color, pieceId: hits[i].id, coordId: coordId });
        }
        return hits.length;
    }

    /**
     * 结算落点效果：击落、同色前跳、超级飞跃与跨跑道击落
     * 直接修改 outcome，调用方读取最终的 step / coordId 与标志位
     */
    function applyLandingEffects(piece, path, outcome, allPiecesByColor) {
        var color = piece.color;
        var finalStep = outcome.finalStep;
        var finalCoordId = outcome.finalCoordId;
        var captures = outcome.captures;
        var landedCell = COORD_MAP[finalCoordId];

        // 先检查普通落点是否击落敌机
        if (captureEnemiesAt(allPiecesByColor, color, finalCoordId, captures) > 0) {
            outcome.stoppedByAttack = true;
        }

        // 仅在主路径（step <= 50）上触发同色跳跃/超级飞跃
        if (finalStep > 50 || !landedCell || landedCell.color !== color || outcome.stoppedByAttack) {
            return;
        }

        if (landedCell.super) {
            // 先超级飞跃 (+12)
            outcome.didSuperJump = true;
            finalStep += 12;
            finalCoordId = parseInt(landedCell.super, 10);
            appendMoveStep(path, finalCoordId, finalStep, 420, 'isSuperJump');

            // 飞跃跨越内圈跑道击落 + 目标格击落
            if (captureEnemiesAt(allPiecesByColor, color, CROSS_RUNWAY_ATTACK_CELL[color], captures) > 0) {
                outcome.stoppedByAttack = true;
            }
            if (captureEnemiesAt(allPiecesByColor, color, finalCoordId, captures) > 0) {
                outcome.stoppedByAttack = true;
            }

            // 飞跃落地同色且非拐点且未被击落阻停时，再跳 +4
            var superCell = COORD_MAP[finalCoordId];
            if (!outcome.stoppedByAttack && superCell && superCell.color === color && !superCell.r) {
                outcome.didJump = true;
                finalStep += 4;
                finalCoordId = stepToCoordId(color, finalStep);
                appendMoveStep(path, finalCoordId, finalStep, 360, 'isJump');
                captureEnemiesAt(allPiecesByColor, color, finalCoordId, captures);
            }
        } else if (!landedCell.r) {
            // 普通同色前跳 (+4)
            outcome.didJump = true;
            finalStep += 4;
            finalCoordId = stepToCoordId(color, finalStep);
            appendMoveStep(path, finalCoordId, finalStep, 360, 'isJump');

            if (captureEnemiesAt(allPiecesByColor, color, finalCoordId, captures) > 0) {
                outcome.stoppedByAttack = true;
            }
            // 跳完刚好落到超级飞跃起点时继续超级飞跃
            var jumpCell = COORD_MAP[finalCoordId];
            if (!outcome.stoppedByAttack && jumpCell && jumpCell.super && jumpCell.color === color) {
                outcome.didSuperJump = true;
                finalStep += 12;
                finalCoordId = parseInt(jumpCell.super, 10);
                appendMoveStep(path, finalCoordId, finalStep, 420, 'isSuperJump');
                captureEnemiesAt(allPiecesByColor, color, CROSS_RUNWAY_ATTACK_CELL[color], captures);
                captureEnemiesAt(allPiecesByColor, color, finalCoordId, captures);
            }
        }

        outcome.finalStep = finalStep;
        outcome.finalCoordId = finalCoordId;
    }

    /**
     * 计算单枚棋子走棋的完整步进轨迹与战斗/跳跃结果（纯函数，不改原状态）
     */
    function simulatePieceMove(piece, diceNum, allPiecesByColor) {
        if (piece.state === 'unready') {
            var tk = TAKEOFF_COORD[piece.color];
            return {
                type: 'takeoff',
                fromCoordId: 0,
                finalState: 'ready',
                finalCoordId: tk.id,
                finalStep: 0,
                steps: [{ coordId: tk.id, step: 0, top: tk.top, left: tk.left, duration: 500 }],
                captures: [],
                didJump: false,
                didSuperJump: false,
                bounced: false
            };
        }

        var path = [];
        var curStep = piece.step || 0;
        var dir = 1;
        var bounced = false;
        for (var i = 1; i <= diceNum; i++) {
            if (curStep === 56) {
                dir = -1;
                bounced = true;
            }
            curStep += dir;
            var cid = stepToCoordId(piece.color, curStep);
            var cell = COORD_MAP[cid];
            path.push({
                coordId: cid,
                step: curStep,
                top: parseInt(cell.top, 10),
                left: parseInt(cell.left, 10),
                duration: 240
            });
        }

        var finalCoordId = path[path.length - 1].coordId;
        var finalStep = curStep;
        var captures = [];

        if (finalStep === 56) {
            var hangar = getHangarPosition(piece.color, piece.id);
            path.push({
                coordId: finalCoordId,
                step: 56,
                top: hangar.top,
                left: hangar.left,
                duration: 450,
                isWinReturn: true
            });
            return {
                type: 'win',
                fromCoordId: piece.coordId,
                finalState: 'win',
                finalCoordId: finalCoordId,
                finalStep: 56,
                steps: path,
                captures: captures,
                didJump: false,
                didSuperJump: false,
                bounced: bounced
            };
        }

        var outcome = {
            finalStep: finalStep,
            finalCoordId: finalCoordId,
            captures: captures,
            didJump: false,
            didSuperJump: false,
            stoppedByAttack: false
        };
        applyLandingEffects(piece, path, outcome, allPiecesByColor);

        return {
            type: 'move',
            fromCoordId: piece.coordId,
            finalState: 'running',
            finalCoordId: outcome.finalCoordId,
            finalStep: outcome.finalStep,
            steps: path,
            captures: outcome.captures,
            didJump: outcome.didJump,
            didSuperJump: outcome.didSuperJump,
            bounced: bounced
        };
    }

    /**
     * 为自动角色选择最优移动棋子
     */
    function chooseBestNpcPiece(pieces, diceNum, takeoffNums, allPiecesByColor) {
        var movable = getMovablePieces(pieces, diceNum, takeoffNums);
        if (movable.length === 0) return null;
        if (movable.length === 1) return movable[0];

        var bestPiece = movable[0];
        var bestScore = -Infinity;

        for (var i = 0; i < movable.length; i++) {
            var p = movable[i];
            var sim = simulatePieceMove(p, diceNum, allPiecesByColor);
            var score = 0;
            if (sim.finalState === 'win') score += 1000;
            if (sim.captures.length > 0) score += 500 * sim.captures.length;
            if (sim.didSuperJump) score += 300;
            if (sim.didJump) score += 150;
            if (sim.type === 'takeoff') score += 140;
            if (sim.bounced) score -= 80;
            score += (sim.finalStep || 0) * 2;
            // 优先避免已进入安全跑道且离终点很近时白跑
            if (p.step > 50 && sim.bounced) score -= 50;

            if (score > bestScore) {
                bestScore = score;
                bestPiece = p;
            }
        }
        return bestPiece;
    }

    /**
     * 检查玩家是否全部棋子胜利
     */
    function isUserVictory(pieces, pieceCount) {
        var target = pieceCount || 4;
        var winCount = 0;
        for (var i = 0; i < pieces.length; i++) {
            if (pieces[i].state === 'win') {
                winCount++;
            }
        }
        return winCount >= target;
    }

    /**
     * 修复后的三连 6 惩罚：仅打回未胜利且在场（ready / running）的棋子
     */
    function applyTripleSixPenalty(pieces) {
        var returnedIds = [];
        for (var i = 0; i < pieces.length; i++) {
            if (pieces[i].state === 'ready' || pieces[i].state === 'running') {
                pieces[i].state = 'unready';
                pieces[i].coordId = 0;
                pieces[i].step = 0;
                returnedIds.push(pieces[i].id);
            }
        }
        return returnedIds;
    }

    /**
     * 格式化单个棋子的位置描述（附带格子自定义文本）
     */
    function describePieceLocation(piece, cellInfoMap) {
        var customText = '';
        if (piece.state === 'unready') {
            return '停机坪(未起飞)';
        }
        if (piece.state === 'win') {
            var winCellId = RUNWAY_BASE[piece.color] + 6;
            customText = cellInfoMap && cellInfoMap[winCellId];
            return '已抵达终点(#' + winCellId + ')' + (customText && customText !== 'empty' ? '【' + customText + '】' : '');
        }
        if (piece.state === 'ready') {
            var tkId = TAKEOFF_COORD[piece.color].cellId;
            customText = cellInfoMap && cellInfoMap[tkId];
            return '待起飞点(#' + tkId + ')' + (customText && customText !== 'empty' ? '【' + customText + '】' : '');
        }
        var cid = piece.coordId;
        customText = cellInfoMap && cellInfoMap[cid];
        var zoneDesc;
        if (cid >= 61) {
            var rStep = cid % 10;
            zoneDesc = '专属跑道第' + rStep + '格(#' + cid + ', 进度' + piece.step + '/56)';
        } else {
            zoneDesc = '主航道第' + cid + '格(#' + cid + ', 进度' + piece.step + '/56)';
        }
        if (customText && customText !== 'empty') {
            zoneDesc += '【' + customText + '】';
        }
        return zoneDesc;
    }

    /**
     * 生成一轮结束后轮到玩家行动的汇总消息文本
     */
    function buildRoundReportText(stateSnapshot, cellInfoMap) {
        var players = stateSnapshot.players || [];
        var piecesByColor = stateSnapshot.pieces || {};
        var roundTracker = stateSnapshot.roundTracker || {};
        var reportFormat = (stateSnapshot.settings && stateSnapshot.settings.reportFormat) || 'compact';
        var currentUser = stateSnapshot.currentUser;
        var currentUserObj = null;
        for (var i = 0; i < players.length; i++) {
            if (players[i].color === currentUser) {
                currentUserObj = players[i];
                break;
            }
        }
        var labelMap = { red: '红方', blue: '蓝方', yellow: '黄方', green: '绿方' };
        var curName = currentUserObj ? (currentUserObj.name + '(' + labelMap[currentUser] + ')') : labelMap[currentUser];
        var roundNum = stateSnapshot.roundNumber || 1;

        var lines = [];
        lines.push('[飞行棋第 ' + roundNum + ' 轮战报 · 轮到 ' + curName + ' 行动]');

        if (roundTracker.events && roundTracker.events.length > 0) {
            lines.push('本轮动态：');
            for (var e = 0; e < roundTracker.events.length; e++) {
                lines.push('- ' + roundTracker.events[e]);
            }
        }

        lines.push('当前各角色位置：');
        for (var p = 0; p < players.length; p++) {
            var pl = players[p];
            if (pl.state === 'close') continue;
            var pLabel = pl.name + '(' + labelMap[pl.color] + ')' + (pl.state === 'win' ? '[已胜利]' : '');
            var list = piecesByColor[pl.color] || [];

            if (reportFormat === 'detailed') {
                var detailParts = [];
                for (var j = 0; j < list.length; j++) {
                    detailParts.push(list[j].id + '号机：' + describePieceLocation(list[j], cellInfoMap));
                }
                lines.push('- ' + pLabel + '：' + detailParts.join('；'));
            } else {
                var activeParts = [];
                var unreadyCount = 0;
                for (var k = 0; k < list.length; k++) {
                    if (list[k].state === 'unready') {
                        unreadyCount++;
                    } else {
                        activeParts.push(list[k].id + '号机：' + describePieceLocation(list[k], cellInfoMap));
                    }
                }
                if (unreadyCount > 0) {
                    activeParts.push('其余' + unreadyCount + '枚在停机坪待命');
                }
                lines.push('- ' + pLabel + '：' + activeParts.join('；'));
            }
        }

        return lines.join('\n');
    }

    var RuleEngine = {
        START_OFFSET: START_OFFSET,
        TAKEOFF_COORD: TAKEOFF_COORD,
        RUNWAY_BASE: RUNWAY_BASE,
        CROSS_RUNWAY_ATTACK_CELL: CROSS_RUNWAY_ATTACK_CELL,
        COORD_MAP: COORD_MAP,
        stepToCoordId: stepToCoordId,
        getHangarPosition: getHangarPosition,
        getPiecePixelPosition: getPiecePixelPosition,
        canPieceMove: canPieceMove,
        getMovablePieces: getMovablePieces,
        findAttackTargets: findAttackTargets,
        simulatePieceMove: simulatePieceMove,
        chooseBestNpcPiece: chooseBestNpcPiece,
        isUserVictory: isUserVictory,
        applyTripleSixPenalty: applyTripleSixPenalty,
        describePieceLocation: describePieceLocation,
        buildRoundReportText: buildRoundReportText
    };

    root.RuleEngine = RuleEngine;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = RuleEngine;
    }
})(typeof window !== 'undefined' ? window : globalThis);
