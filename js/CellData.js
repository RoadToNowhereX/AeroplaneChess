/**
 * 棋盘格子点击弹窗文本与事件配置
 *
 * 键为格子ID（对应 Coord.js 中的 id），值为点击该格子及棋子落位时显示的文本。
 * 未配置或值为 "empty" 时表示无自定义内容。
 *
 * 主路径格子 ID: 1-52（顺时针环形路径）
 * 红色跑道 ID: 61-66（66为终点）
 * 蓝色跑道 ID: 71-76（76为终点）
 * 黄色跑道 ID: 81-86（86为终点）
 * 绿色跑道 ID: 91-96（96为终点）
 * 待起飞点 ID: 100=红色, 101=蓝色, 102=黄色, 103=绿色
 *
 * 跑道 ID 区间统一从 RuleEngine.RUNWAY_BASE 派生，避免与规则层各维护一份常量。
 */
var CellDataRuleEngine = typeof module !== 'undefined' && module.exports
    ? require('./Rule.js')
    : (typeof RuleEngine !== 'undefined' ? RuleEngine : null);
if (!CellDataRuleEngine || !CellDataRuleEngine.RUNWAY_BASE) {
    throw new Error('CellData.js 依赖 RuleEngine 的跑道配置，请先加载 Rule.js');
}
var CELL_RUNWAY_BASE = CellDataRuleEngine.RUNWAY_BASE;

function createDefaultCellInfoData() {
    var data = {};
    var i;
    for (i = 1; i <= 52; i++) {
        data[i] = 'empty';
    }
    var bases = [CELL_RUNWAY_BASE.red, CELL_RUNWAY_BASE.blue, CELL_RUNWAY_BASE.yellow, CELL_RUNWAY_BASE.green];
    for (var b = 0; b < bases.length; b++) {
        for (i = 1; i <= 6; i++) {
            data[bases[b] + i] = 'empty';
        }
    }
    data[100] = 'empty';
    data[101] = 'empty';
    data[102] = 'empty';
    data[103] = 'empty';
    return data;
}

var cellInfoData = createDefaultCellInfoData();

/**
 * 获取所有可配置格子的分组元数据
 */
function getCellMetadataList() {
    var list = [];
    var i;
    for (i = 1; i <= 52; i++) {
        list.push({ id: i, group: 'main', label: '主路径 #' + i });
    }
    var runwayDefs = [
        { base: CELL_RUNWAY_BASE.red, group: 'red', name: '红方跑道' },
        { base: CELL_RUNWAY_BASE.blue, group: 'blue', name: '蓝方跑道' },
        { base: CELL_RUNWAY_BASE.yellow, group: 'yellow', name: '黄方跑道' },
        { base: CELL_RUNWAY_BASE.green, group: 'green', name: '绿方跑道' }
    ];
    for (var r = 0; r < runwayDefs.length; r++) {
        for (i = 1; i <= 6; i++) {
            var id = runwayDefs[r].base + i;
            var suffix = i === 6 ? '（终点）' : '第' + i + '格';
            list.push({ id: id, group: runwayDefs[r].group, label: runwayDefs[r].name + suffix + ' #' + id });
        }
    }
    list.push({ id: 100, group: 'takeoff', label: '红方待起飞点 #100' });
    list.push({ id: 101, group: 'takeoff', label: '蓝方待起飞点 #101' });
    list.push({ id: 102, group: 'takeoff', label: '黄方待起飞点 #102' });
    list.push({ id: 103, group: 'takeoff', label: '绿方待起飞点 #103' });
    return list;
}

/**
 * 合并并更新 cellInfoData
 */
function applyCellInfoData(customMap) {
    var base = createDefaultCellInfoData();
    if (customMap && typeof customMap === 'object') {
        for (var key in base) {
            if (Object.prototype.hasOwnProperty.call(base, key) && typeof customMap[key] === 'string') {
                var trimmed = customMap[key].trim();
                base[key] = trimmed === '' ? 'empty' : customMap[key];
            }
        }
    }
    cellInfoData = base;
    return cellInfoData;
}

/**
 * 导出当前自定义过的格子（仅包含非 empty，或全部）
 */
function exportCustomCellInfo(includeEmpty) {
    var out = {};
    for (var key in cellInfoData) {
        if (Object.prototype.hasOwnProperty.call(cellInfoData, key)) {
            if (includeEmpty || (cellInfoData[key] && cellInfoData[key] !== 'empty')) {
                out[key] = cellInfoData[key];
            }
        }
    }
    return out;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        createDefaultCellInfoData: createDefaultCellInfoData,
        getCellMetadataList: getCellMetadataList,
        applyCellInfoData: applyCellInfoData,
        exportCustomCellInfo: exportCustomCellInfo,
        getCellInfoData: function () { return cellInfoData; }
    };
}
