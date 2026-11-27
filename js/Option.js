/**
 * 飞行棋配置与玩家/角色状态管理
 */
var COLOR_LABELS = {
    red: '红方',
    blue: '蓝方',
    yellow: '黄方',
    green: '绿方'
};

var DEFAULT_NAMES = {
    red: '玩家',
    blue: '蓝方角色',
    yellow: '黄方角色',
    green: '绿方角色'
};

var PlaneOption = function () {
    var PLANEUSER = function (color, state, name, roleType) {
        this.color = color;
        this.state = state;           // 'normal' | 'close' | 'win'
        this.name = name || DEFAULT_NAMES[color] || COLOR_LABELS[color];
        this.roleType = roleType || 'player'; // 'player' | 'npc_auto' | 'npc_manual' | 'close'
    };

    this.userList = [
        new PLANEUSER('red', 'normal', DEFAULT_NAMES.red, 'player'),
        new PLANEUSER('blue', 'close', DEFAULT_NAMES.blue, 'close'),
        new PLANEUSER('yellow', 'close', DEFAULT_NAMES.yellow, 'close'),
        new PLANEUSER('green', 'close', DEFAULT_NAMES.green, 'close')
    ];

    this.currentUser = 'red';
    this.takeoffNums = [6];
    this.pieceCount = 4;
    this.fastNpc = true;
    this.reportFormat = 'compact'; // 'compact' | 'detailed'
    this.inputMode = 'append';     // 'append' | 'replace'
    this.cellScope = 'global';     // 'global' | 'chat'

    /**
     * 获取指定颜色的玩家对象
     */
    this.getUser = function (color) {
        for (var i = 0; i < this.userList.length; i++) {
            if (this.userList[i].color === color) {
                return this.userList[i];
            }
        }
        return null;
    };

    /**
     * 获取显示名
     */
    this.getDisplayName = function (color) {
        var user = this.getUser(color);
        var label = COLOR_LABELS[color] || color;
        if (!user || !user.name || !user.name.trim()) {
            return label;
        }
        var trimmed = user.name.trim();
        return trimmed + '(' + label + ')';
    };

    /**
     * 修复后的 setFirstUser：正确设置第一个 state === 'normal' 的颜色
     */
    this.setFirstUser = function () {
        for (var i = 0; i < this.userList.length; i++) {
            if (this.userList[i].state === 'normal') {
                this.currentUser = this.userList[i].color;
                return this.currentUser;
            }
        }
        return null;
    };

    /**
     * 从 DOM 设置起飞点数（若不在浏览器环境则返回当前值）
     */
    this.setTakeoffNums = function () {
        if (typeof document === 'undefined') {
            return this.takeoffNums.length > 0;
        }
        var nums = [];
        var checked = document.querySelectorAll('#qifei input[type="checkbox"]:checked');
        for (var i = 0; i < checked.length; i++) {
            nums.push(parseInt(checked[i].value, 10));
        }
        if (nums.length === 0) {
            return false;
        }
        this.takeoffNums = nums;
        return true;
    };

    /**
     * 从 DOM 设置棋子数量
     */
    this.setPieceCount = function () {
        if (typeof document === 'undefined') {
            return;
        }
        var selected = document.querySelector('#pieceCount input[type="radio"]:checked');
        this.pieceCount = selected ? (parseInt(selected.value, 10) || 4) : 4;
    };

    /**
     * 从 DOM 同步四个颜色槽位的名称和身份配置
     */
    this.setUserList = function () {
        if (typeof document === 'undefined') {
            return;
        }
        for (var i = 0; i < this.userList.length; i++) {
            var u = this.userList[i];
            var nameInput = document.getElementById(u.color + 'Name');
            if (nameInput) {
                var val = nameInput.value.trim();
                u.name = val || DEFAULT_NAMES[u.color] || COLOR_LABELS[u.color];
            }
            var activeRoleBtn = document.querySelector('#' + u.color + 'User li.bth');
            if (activeRoleBtn) {
                var role = activeRoleBtn.getAttribute('data-role') || 'close';
                u.roleType = role;
                u.state = role === 'close' ? 'close' : 'normal';
            }
        }
    };

    /**
     * 验证是否至少有一个开启的颜色
     */
    this.hasActivePlayer = function () {
        for (var i = 0; i < this.userList.length; i++) {
            if (this.userList[i].state === 'normal') {
                return true;
            }
        }
        return false;
    };

    /**
     * 序列化配置数据
     */
    this.toJSON = function () {
        return {
            userList: this.userList.map(function (u) {
                return {
                    color: u.color,
                    state: u.state,
                    name: u.name,
                    roleType: u.roleType
                };
            }),
            currentUser: this.currentUser,
            takeoffNums: this.takeoffNums.slice(),
            pieceCount: this.pieceCount,
            fastNpc: !!this.fastNpc,
            reportFormat: this.reportFormat,
            inputMode: this.inputMode,
            cellScope: this.cellScope
        };
    };

    /**
     * 从序列化对象恢复配置
     */
    this.fromJSON = function (data) {
        if (!data || typeof data !== 'object') return;
        if (Array.isArray(data.userList) && data.userList.length === 4) {
            for (var i = 0; i < 4; i++) {
                var src = data.userList[i];
                var target = this.getUser(src.color) || this.userList[i];
                if (target) {
                    target.state = src.state || 'close';
                    target.name = src.name || DEFAULT_NAMES[target.color];
                    target.roleType = src.roleType || (target.state === 'close' ? 'close' : 'player');
                }
            }
        }
        if (data.currentUser) this.currentUser = data.currentUser;
        if (Array.isArray(data.takeoffNums) && data.takeoffNums.length > 0) {
            this.takeoffNums = data.takeoffNums.slice();
        }
        if (data.pieceCount) this.pieceCount = parseInt(data.pieceCount, 10) || 4;
        if (typeof data.fastNpc === 'boolean') this.fastNpc = data.fastNpc;
        if (data.reportFormat === 'compact' || data.reportFormat === 'detailed') {
            this.reportFormat = data.reportFormat;
        }
        if (data.inputMode === 'append' || data.inputMode === 'replace') {
            this.inputMode = data.inputMode;
        }
        if (data.cellScope === 'global' || data.cellScope === 'chat') {
            this.cellScope = data.cellScope;
        }
    };
};

var planeOption = new PlaneOption();

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        PlaneOption: PlaneOption,
        COLOR_LABELS: COLOR_LABELS,
        DEFAULT_NAMES: DEFAULT_NAMES
    };
}
