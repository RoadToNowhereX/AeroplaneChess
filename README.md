## Fork from [AeroplaneChess](https://github.com/landandan/AeroplaneChess)

SillyTavern 酒馆助手（JS-Slash-Runner）悬浮弹窗版飞行棋。

### 使用

1. 打开 SillyTavern -> 扩展 -> 酒馆助手 -> 脚本库
2. 导入 `dist/aeroplane-chess-tavern.js` 并启用
3. 点击悬浮气泡打开棋盘（桌面在页面右下角，手机在顶部安全区下方）

### 开发

- 直接打开 `index.html` 可预览棋盘
- `npm run build`：生成 `dist/aeroplane-chess-tavern.js` 单文件产物
- `npm test`：运行规则、桥接与整轮流程回归测试
- `npm run check:dist`：校验分发产物是否与源码同步
