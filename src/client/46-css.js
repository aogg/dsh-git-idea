    ctx.effect(function () {
      return styles.insert(`
.dsh-git-chip{display:inline-flex;align-items:center;gap:6px;height:28px;max-width:264px;padding:0 10px;border:none;border-radius:8px;background:0 0;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:13px;font-weight:500;line-height:20px;cursor:pointer;flex:none}
.dsh-git-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-chip-open{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-git-chip-repo{color:var(--dsw-alias-label-primary)}
.dsh-git-chip-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.dsh-git-chip-idle{opacity:.72}
/* 切换分支的时候图标转起来：慢盘上一次切换好几秒，卡片早就收起来了，能看见的
   只剩这个图标。只转，不改尺寸，所以没有任何布局位移。 */
@keyframes dsh-git-spin{to{transform:rotate(360deg)}}
.dsh-git-spin{animation:dsh-git-spin .9s linear infinite;transform-origin:50% 50%}
.dsh-git-badge{display:inline-grid;place-items:center;min-width:16px;height:16px;padding:0 4px;border-radius:999px;background:var(--dsw-alias-brand-primary);color:#fff;font-size:10px;line-height:1;flex:none}
/* 上一个测量值还在，新的还没回来：留个位置，但看得出来还没核对 */
.dsh-git-badge-stale{opacity:.45}
/* chip 上「字符 + 数字」的三小组（● 改动数、↓ 落后上游、↑ 领先上游）：组内贴得比
   chip 本身的 6px 更紧（3px，同顶部同步组 tool 键 4px 一档），字符色跟随 chip 文字色。 */
.dsh-git-chip-grp{display:inline-flex;align-items:center;gap:3px;flex:none}
.dsh-git-chip-n{display:inline-grid;place-items:center;min-width:14px;height:14px;padding:0 3px;border-radius:999px;background:var(--dsw-alias-brand-primary);color:#fff;font-size:9px;line-height:1;flex:none}
/* chip 分支名右边的「分支会话历史」迷你滑块（64-branchhistory.js，纯 span + CSS，
   不是 input）：22×12 的轨道 + 8px 圆点，开 = 品牌色轨道、圆点推到右边（配色同
   改动数药丸的 brand 底白点）；状态没读到时整只压暗 —— 答复到了自动翻正。 */
.dsh-git-chip-switch{position:relative;display:inline-block;box-sizing:border-box;width:22px;height:12px;border-radius:999px;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);cursor:pointer;flex:none;transition:background .15s ease,border-color .15s ease}
.dsh-git-chip-switch::after{content:'';position:absolute;top:1px;left:1px;width:8px;height:8px;border-radius:999px;background:var(--dsw-alias-label-secondary);transition:transform .15s ease,background .15s ease}
.dsh-git-chip-switch:hover{border-color:var(--dsw-alias-brand-primary)}
.dsh-git-chip-switch-on{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.dsh-git-chip-switch-on::after{transform:translateX(10px);background:#fff}
.dsh-git-chip-switch-unknown{opacity:.55}
/* 芯片里的网络键（⇣ ↓ ↷ ⇅，「放入对话框」放进来的那几颗）：16×14 的小方块，颜色
   随芯片文字；运行中整只压亮并转圈（字符由 dsh-git-spin 的派生动效转），右键菜单
   开在它身上的那颗另有底色。 */
.dsh-git-chip-net{display:inline-flex;align-items:center;justify-content:center;flex:none;width:16px;height:14px;border-radius:4px;font-size:11px;line-height:1;opacity:.85;cursor:pointer}
.dsh-git-chip-net:hover{background:var(--dsw-alias-interactive-bg-hover);opacity:1}
.dsh-git-chip-net-run{opacity:1;color:var(--dsw-alias-brand-primary)}
.dsh-git-chip-net-on{background:var(--dsw-alias-interactive-bg-hover);opacity:1}
/* 芯片里那颗键的右键菜单（光标锚的小浮层）：与面板的 dsh-git-menu 同一套外观，
   只是挂点不同 —— 它长在芯片里，位置仍是 fixed。 */
.dsh-git-chip-netmenu{z-index:95}
.dsh-git-pop{position:absolute;left:8px;right:8px;bottom:100%;margin-bottom:8px;z-index:30;pointer-events:auto;box-sizing:border-box;height:74vh;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft);color:var(--dsw-alias-label-primary);font-size:12px}
.dsh-git-top{display:flex;align-items:center;gap:8px;row-gap:6px;flex-wrap:wrap;flex:none;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);position:relative}
.dsh-git-tabs{display:flex;gap:2px;flex:none}
.dsh-git-tab{border:none;background:0 0;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:12px;padding:3px 10px;border-radius:6px;cursor:pointer;white-space:nowrap}
.dsh-git-tab:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-tab-on{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);font-weight:600}
.dsh-git-title{font-weight:600;flex:none}
.dsh-git-dim{color:var(--dsw-alias-label-secondary)}
.dsh-git-body{position:relative;flex:1;display:flex;min-height:0}
.dsh-git-side{width:200px;flex:none;overflow:auto;padding:4px 0;border-right:1px solid var(--dsw-alias-border-l1)}
.dsh-git-main{flex:1;min-width:0;display:flex;flex-direction:column}
.dsh-git-detail{width:var(--dsh-git-detail-w,280px);flex:none;overflow:auto;padding:6px 8px;border-left:1px solid var(--dsw-alias-border-l1)}
.dsh-git-detail-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;position:relative}
.dsh-git-detail-foot{position:absolute;left:0;right:0;bottom:8px;text-align:center;font-size:11px}
/* IDEA's log toolbar: a bordered search box, then the filters as inline
   "name: value" triggers that each clear themselves. Nothing else is a box, and
   there is no second filter row, so the graph keeps that height. */
.dsh-git-logsearch{display:inline-flex;align-items:center;gap:4px;flex:1 1 120px;min-width:80px;max-width:240px;padding:2px 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:5px;background:var(--dsw-alias-bg-base)}
.dsh-git-logsearch:focus-within{border-color:var(--dsw-alias-brand-primary)}
.dsh-git-logsearch-ico{display:inline-flex;flex:none;color:var(--dsw-alias-label-secondary)}
.dsh-git-logsearch-input{flex:1 1 auto;width:auto;min-width:0;border:0;background:transparent;outline:none;font:inherit;font-size:12px;color:var(--dsw-alias-label-primary);padding:2px 0}
.dsh-git-logsearch-input::placeholder{color:var(--dsw-alias-label-secondary)}
.dsh-git-logsearch-x{display:inline-flex;align-items:center;justify-content:center;flex:none;width:16px;height:16px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:13px;line-height:1}
.dsh-git-logsearch-x:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
/* 历史页搜索框右端的「正在按搜索词重新读取」转圈（80-panel.js 的 logBusy 同一份账
   驱动）：复用 dsh-git-spin（.9s 一圈，与顶栏 tool 键、推送确认同一节奏，尺寸就是
   那枚 13px 搜索镜，不改布局）。transform 对行内元素不生效，包图标这支 span 得给
   inline-flex 才转得动（同 .dsh-git-tool-run .dsh-git-spin 那条注释）。颜色取品牌
   色：它是「正在进行」的标志，不该和左端那枚灰色的占位图标一个调子。 */
.dsh-git-logsearch-busy{display:inline-flex;flex:none;align-items:center;color:var(--dsw-alias-brand-primary)}
.dsh-git-tsep{flex:none;width:1px;height:14px;margin:0 3px;background:var(--dsw-alias-border-l1)}
.dsh-git-lf{display:inline-flex;align-items:center;gap:2px;flex:0 1 auto;min-width:0;height:22px;padding:0 4px;border-radius:5px;font-size:11px;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dsh-git-lf:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-lf-on{color:var(--dsw-alias-brand-primary)}
.dsh-git-lf-k{flex:none;color:inherit;opacity:.85}
.dsh-git-lf-select{appearance:none;-webkit-appearance:none;-moz-appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;font-family:inherit;padding:0;flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;cursor:pointer;outline:none}
.dsh-git-lf-select option{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dsh-git-lf-caret{display:inline-flex;flex:none;color:var(--dsw-alias-label-secondary);pointer-events:none}
.dsh-git-lf-input{flex:0 1 auto;min-width:0;border:0;background:transparent;outline:none;font:inherit;font-size:11px;font-family:inherit;color:var(--dsw-alias-label-primary);padding:0}
.dsh-git-lf-input::placeholder{color:var(--dsw-alias-label-secondary)}
.dsh-git-lf-x{display:inline-flex;align-items:center;justify-content:center;flex:none;width:14px;height:14px;padding:0;border:0;border-radius:3px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:12px;line-height:1}
.dsh-git-lf-x:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-git-lf-flag{flex:none;padding:1px 5px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;line-height:18px;cursor:pointer}
.dsh-git-lf-flag:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-lf-flag.dsh-git-lf-on{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);font-weight:600}
/* 分支范围的浮动下拉（80-panel.js 的 BranchScopeSelect）：原生 select 的下拉列表
    宽度跟着触发器走，长分支名在列表里也一样读不全 —— 列表换成 position:fixed 的
    面板，坐标由打开时的 getBoundingClientRect 算（js 管定位，这里只管样子）。
    宽度 max-content 自适应最宽的分支名，92vw/560px 封顶再省略号；高度沿用现有
    列表滚动容器的 330px 档（分支卡 body 同款），内部自己滚。画法照 dsh-git-menu
    （border-l1 + 圆角 8 + layer-1 + elevation-soft，12px 字号），行 hover 与键盘
    高亮同 var(--dsw-alias-interactive-bg-hover)，当前选中项另给 ✓ 记号。 */
.dsh-git-lfsel-btn{appearance:none;-webkit-appearance:none;-moz-appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;font-family:inherit;padding:0;flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;cursor:pointer;outline:none}
.dsh-git-lfsel{position:fixed;z-index:45;width:max-content;max-width:min(92vw,560px);padding:4px;display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft);color:var(--dsw-alias-label-primary);font-size:12px}
.dsh-git-lfsel-list{position:relative;display:flex;flex-direction:column;overflow-y:auto;max-height:330px}
.dsh-git-lfsel-item{display:flex;align-items:center;gap:4px;width:100%;box-sizing:border-box;padding:5px 8px;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:16px;text-align:left;cursor:pointer;white-space:nowrap;overflow:hidden}
.dsh-git-lfsel-item:hover,.dsh-git-lfsel-item-hl{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-lfsel-mark{display:inline-block;flex:none;width:13px;color:var(--dsw-alias-brand-primary);font-size:11px;line-height:16px}
.dsh-git-lfsel-name{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
/* 「仓库 / 工作树」下拉里的一行附带说明（80-panel.js 的 ScopeSelect）：工作树那半用
    它写分支名与「目录已丢失」这类账 —— 行左是名字、行右是压暗的小字，一行读完。
    置灰的项（prunable 行 / 不可选的那一档）照旧列出来，只是点不动：禁用不是藏起来。 */
.dsh-git-lfsel-note{flex:none;margin-left:auto;padding-left:8px;color:var(--dsw-alias-label-secondary);font-size:10px;line-height:16px}
.dsh-git-lfsel-item-off{opacity:.5;cursor:default}
.dsh-git-lfsel-item-off:hover{background:transparent}
/* 「行：」选择器的整体触发器（80-panel.js 的 MsgLinesSelect）：控件本身就是一枚
    button ——「行：」标签、当前值与下箭头 caret 全在按钮里，点任何一处都开合，
    不再有原生 select「只有数字能点」的死角。按钮元素的默认边框/底色要退掉、字体
    要跟上来（dsh-git-lfsel-btn 的那套），padding 还给 dsh-git-lf 的 0 4px（本条
    在 lfsel-btn 之后定义，同特异性后来者胜），外观仍是 lf 那一族（hover 底色、
    22px 高、圆角与 11px 字号都挂在 .dsh-git-lf 上）。 */
.dsh-git-msgsel-btn{appearance:none;-webkit-appearance:none;-moz-appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;font-family:inherit;padding:0 4px;white-space:nowrap;text-align:left;cursor:pointer;outline:none}
.dsh-git-lclear{flex:none;padding:1px 6px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;cursor:pointer}
.dsh-git-lclear:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
/* 右端簇（80-panel.js 工具条最后一个孩子 dsh-git-tail）：「行：」选择器与提交
    计数一起绝对定位钉在右端 —— 计数永远是簇里最右一个孩子、选择器在簇内 flex
    排它紧左边，同一条行、同一档 gap，计数几位数两者都不会重叠（不用给选择器写
    死「计数宽 + 间距」的魔法数 —— 那样五位数一溢出就压上去了）。top:5px 沿用
    旧 .dsh-git-count 的钉法；工具条的 padding-right 给整簇留位置（见
    .dsh-git-tools）。 */
.dsh-git-tail{position:absolute;right:8px;top:5px;display:inline-flex;align-items:center;gap:4px;flex:none}
.dsh-git-count{flex:none;font-size:11px;line-height:26px}
/* 计数左边的「搜索中… / 读取中…」（80-panel.js 的 logBusy 同一份账）：字号与行高
   照抄 .dsh-git-count（11 / 26），两者同一条 flex 行 —— 这行字出现或消失都不推着
   计数上下跳，工具条高度也一寸不动。颜色走 dsh-git-dim（次要色），不抢列表。 */
.dsh-git-busy{flex:none;font-size:11px;line-height:26px;white-space:nowrap;pointer-events:none}
.dsh-git-log{flex:1;overflow:auto}
.dsh-git-trow{display:flex;align-items:center;gap:6px;padding:2px 6px 2px 6px;cursor:pointer;white-space:nowrap;border-radius:4px;-webkit-user-select:none;user-select:none}
.dsh-git-trow:hover{background:var(--dsw-alias-bg-layer-2)}
.dsh-git-trow-sel{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-trow-sel:hover{background:var(--dsw-alias-interactive-bg-hover)}
/* 树的缩进是行内的一个空块，不是行的 padding：勾选框要留在最左边一列才对得齐
   （见 54-changes.js 里的注释）。 */
.dsh-git-tind{flex:none;height:1px}
.dsh-git-tdir{display:inline-flex;flex:none;color:var(--dsw-alias-label-secondary)}
/* The branch the graph is currently scoped to. Distinct from the selection: the
   selection moves on a single click, this only moves on a double click. */
.dsh-git-tdirty{flex:none;margin-left:auto;padding:0 4px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-state-warn-primary);font-size:10px;line-height:15px}
.dsh-git-trow-head .dsh-git-tname{font-weight:600}
.dsh-git-trow-scope{box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}
.dsh-git-trow-scope .dsh-git-tname{color:var(--dsw-alias-brand-primary)}
/* fetch 后新出现的分支行「闪一下」（10-state.js 的 fetch 新分支高亮账，50-log.js 挂
   dsh-git-branch-new）：品牌色底实住约一半时长再淡到无，名字跟着底色从白淡回主题色。
   一次性动画 + forwards 停在结束态 —— 账到 TTL 被清扫摘掉时行已完全透明，摘除本身
   没有任何可察觉的跳变；类名还挂着的窗口里若行因折叠/展开被重建，动画会重播一次，
   这是「非常驻高亮」可接受的边缘。时长与 10-state.js 的 BRANCH_HIGHLIGHT_TTL_MS 是
   同一个数（6s），改一处要记得另一处。 */
@keyframes dsh-git-branch-new-bg{0%,55%{background-color:var(--dsw-alias-brand-primary)}100%{background-color:transparent}}
@keyframes dsh-git-branch-new-fg{0%,55%{color:#fff}100%{color:var(--dsw-alias-label-primary)}}
.dsh-git-trow.dsh-git-branch-new{animation:dsh-git-branch-new-bg 6s ease-out forwards}
.dsh-git-trow.dsh-git-branch-new .dsh-git-tname{animation:dsh-git-branch-new-fg 6s ease-out forwards}
.dsh-git-tw{flex:none;width:10px;color:var(--dsw-alias-label-secondary);font-size:9px;cursor:pointer}
.dsh-git-tname{overflow:hidden;text-overflow:ellipsis;min-width:0}
/* 分支行名字下面的一行小字（50-log.js）：这个分支跟踪的上游名。纵向列包住名字与
    小字，两者同宽、一起省略；行高压到 12px 让行只多出一小截，树不至于胖一圈。 */
.dsh-git-tmain{display:flex;flex-direction:column;justify-content:center;min-width:0}
.dsh-git-tsub{max-width:100%;overflow:hidden;text-overflow:ellipsis;font-size:10px;line-height:12px;color:var(--dsw-alias-label-secondary)}
/* 没有上游的「未跟踪」再淡一档：它是「这里什么都没有」，不该和真有个名字的上游
    抓一样的眼。 */
.dsh-git-tsub-none{opacity:.55}
/* 扁平视图里跟在文件名后面的目录：压暗、小一号。名字必须排在前面，否则一条 120 字
   的路径先把自己铺满，被裁掉的正好是文件名（见 54-changes.js 的注释）。 */
.dsh-git-tpath{color:var(--dsw-alias-label-secondary);font-size:11px;margin-left:8px}
/* The count belongs to the name it counts, not to the right-hand edge of the
   row: "本地 5" reads as one thing, "本地 … 5" makes the eye travel. */
.dsh-git-tdim{flex:none;padding-right:6px;color:var(--dsw-alias-label-secondary);font-size:11px}
.dsh-git-st{flex:none;width:12px;font-family:ui-monospace,monospace;font-weight:700}
.dsh-git-st-M{color:var(--dsw-alias-state-warn-primary)}
.dsh-git-st-A{color:var(--dsw-alias-state-success-primary)}
.dsh-git-st-D{color:var(--dsw-alias-state-error-primary)}
.dsh-git-st-R{color:var(--dsw-alias-brand-primary)}
.dsh-git-st-C{color:var(--dsw-alias-brand-primary)}
.dsh-git-st-U{color:var(--dsw-alias-state-error-primary)}
/* 未解决的合并冲突（UU/AA/DU…）：红色加粗的双码，和修改的黄色单字母一眼分开。
   槽位只有 12px（装一个字母的），双码还回 width:auto 才装得下两个字。 */
.dsh-git-st-CF{color:var(--dsw-alias-state-error-primary);font-weight:700;width:auto}
.dsh-git-cbox{flex:none;width:14px;font-size:11px;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dsh-git-cbox-on{color:var(--dsw-alias-brand-primary)}
.dsh-git-cbox-part{color:var(--dsw-alias-state-warn-primary)}
.dsh-git-changes{flex:1;display:flex;min-height:0}
.dsh-git-changes-tree{flex:1;min-width:0;display:flex;flex-direction:column}
/* ── 树 / 扁平：视图开关 ──
   只在变更页出现，住在面板头部，和 IDEA 把这一组放在工具窗自己的工具条上一样。
   它以前在列表上方单独占一行：两个词花掉列表一整行的高度。现在那点高度还给行。
   两个按钮做成一段凹槽里的选择，和头部那两个页签区分开 —— 页签换的是「看哪一页」，
   这个换的是「这一页怎么读」。 */
.dsh-git-cviews{display:inline-flex;flex:none;gap:2px;padding:2px;border-radius:7px;background:var(--dsw-alias-interactive-bg-hover)}
/* 视图开关 + 「全部差异」：胶囊在左、独立按钮在右（margin-left:auto 把这一组推到
   顶栏最右端）。两者隔 8px —— 「全部差异」不是第三种布局，不该住在胶囊里。 */
.dsh-git-viewbar{display:inline-flex;align-items:center;gap:8px;flex:none;margin-left:auto}
/* 「全部差异」：与胶囊里的按钮同字号/高度，但自己一枚、无胶囊底；一枚看得见的
   描边让它读起来像「会换页的按钮」，而不是一枚档位。 */
.dsh-git-cview-page{flex:none;padding:1px 10px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
.dsh-git-cview-page:hover{border-color:var(--dsw-alias-border-l2)}
.dsh-git-cview{border:none;background:0 0;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:11px;line-height:16px;padding:1px 8px;border-radius:5px;cursor:pointer}
.dsh-git-cview:hover{color:var(--dsw-alias-label-primary)}
/* 置灰的一枚（没有改动时的「全部差异」）：与面板其它置灰控件同一档，悬停话术在
   title 里（「当前没有改动可看」）。 */
.dsh-git-cview:disabled,.dsh-git-cview:disabled:hover{color:var(--dsw-alias-label-secondary);opacity:.5;cursor:default}
.dsh-git-cview-on{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-weight:600}
.dsh-git-clist{flex:1;overflow:auto;padding:4px 0}
/* 分组标题（默认变更列表 / 未跟踪的文件）读起来得像标题，但它仍然是树里的一行：
   同样的手势、同样的悬停与选中。 */
.dsh-git-cgroup{margin-top:4px}
.dsh-git-cgroup .dsh-git-tname{font-weight:600}
/* ── 默认变更列表的工具条（54-changes.js）：添加 / 还原 / 暂存 ──
    类名刻意不用 dsh-git-tool：那个类说的是「作用于选中提交的工具」（拣选/还原/标签/
    分支——现在住在提交行的右键菜单里，同步组 ⟳⇣↓↑ 也还在用），测试也按个数认它
    （78-actions.js 开头说明了原因）——这一排是对一组勾选做事，名字分开对两边都诚实。
    左边 20px 让按钮避开勾选框那一列，和组里的行对得上。 */
.dsh-git-ctools{display:flex;align-items:center;gap:4px;flex:none;padding:1px 6px 3px 20px}
.dsh-git-ctool{display:inline-flex;align-items:center;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-primary);border-radius:4px;padding:1px 8px;font-size:11px;font-family:inherit;line-height:16px;cursor:pointer;flex:none}
.dsh-git-ctool:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-ctool:disabled{opacity:.45;cursor:default}
/* 还原的两段式确认：第一次点之后按钮变红（和删除分支的确认同一个 danger 语义 ——
    下一次点击不可撤销）。 */
.dsh-git-ctool-danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.dsh-git-commitpane{width:304px;flex:none;border-left:1px solid var(--dsw-alias-border-l1);padding:8px;display:flex;flex-direction:column;gap:8px}
/* ── 窄屏的提交栏折叠（54-changes.js useNarrowWidth 判定，阈值 560px）──
    手机窄屏上 304px 的提交栏占掉大半宽度，默认整个收成一条，点了才全宽展开。
    这组选择器全部带 .dsh-git-changes-narrow 前缀、只挂在窄屏：宽屏一条都不命中，
    DOM 与样式和从前一字不差 —— 本功能的不变量（测试按 dsh-git-commitpane 里的
    textarea 找输入框，量不到宽度的环境一律走宽屏分支）。 */
.dsh-git-changes-narrow{flex-direction:column}
/* 纵列之后树靠 min-height:0 才肯把高度让出来：横排时宽度方向的 min-width:0 已
    写在 .dsh-git-changes-tree 上，纵排还差高度这一眼 —— 没有它树不缩、clist 不
    滚，展开的提交栏会把文件树挤出面板。 */
.dsh-git-changes-narrow .dsh-git-changes-tree{min-height:0}
/* 提交栏全宽：宽度交还布局（width:auto），与树的分隔线从左缘改到上缘（它在纵列
    的树下面）。max-height 60%：6 行的 textarea 加警告条和按钮比矮面板还高，不钳
    的话树被挤成一条缝；六成之外整块还给树，树自己滚。 */
.dsh-git-changes-narrow .dsh-git-commitpane{width:auto;max-height:60%;border-left:0;border-top:1px solid var(--dsw-alias-border-l1)}
/* 折叠态那条展开条：与树之间也是上缘分隔线（同在纵列里）；高度对着头部 chip 的
    28px —— 手机上拇指点得中的最小一档。 */
.dsh-git-commitbar{flex:none;display:flex;align-items:center;gap:6px;height:28px;padding:0 8px;border-top:1px solid var(--dsw-alias-border-l1);cursor:pointer;white-space:nowrap;-webkit-user-select:none;user-select:none;font-size:12px;color:var(--dsw-alias-label-primary)}
.dsh-git-commitbar:hover{background:var(--dsw-alias-bg-layer-2)}
.dsh-git-commitbar-label{font-weight:600}
.dsh-git-commitbar-glyph{flex:none;color:var(--dsw-alias-label-secondary);font-size:10px}
/* 草稿非空的 ●：栏收起来了，「有没写完的话」还得看得见 —— 品牌色，和提交按钮
    同一源。 */
.dsh-git-commitbar-dirty{flex:none;color:var(--dsw-alias-brand-primary);font-size:10px}
.dsh-git-commitbar-count{flex:none;margin-left:auto;color:var(--dsw-alias-label-secondary);font-size:11px}
/* 窄屏展开态的栏头收起键：同一只开关的另一副面孔（▾ = 点我收起）。字级字重仍是
    group-title 的，读起来还是那个标题，只是可点 —— cursor 与悬停变亮说明这件事。 */
.dsh-git-commitpane-fold{cursor:pointer}
.dsh-git-commitpane-fold:hover{color:var(--dsw-alias-label-primary)}
/* ── 宽屏的提交栏折叠（第二轮：收起键常驻，不再只窄屏有）──
    宽屏的 .dsh-git-changes 是横排，折叠态的展开条不在树底下，而是右缘一条竖条：
    28px 宽、左缘分隔线，vertical-rl 让「提交信息 ▸」顺着条竖着读，● 与计数跟着
    竖排（base 的 margin-left:auto 是横排把计数推到远端的推法，竖条里归零）；base
    那条 border-top 是窄屏纵列的上缘分隔线，宽屏变体里归零。选择器带
    :not(.dsh-git-changes-narrow)，窄屏一条都不命中 —— 窄屏行为与上一版完全一致。 */
.dsh-git-changes:not(.dsh-git-changes-narrow) .dsh-git-commitbar{width:28px;height:auto;align-self:stretch;padding:8px 0;border-top:0;border-left:1px solid var(--dsw-alias-border-l1);writing-mode:vertical-rl;justify-content:center}
.dsh-git-changes:not(.dsh-git-changes-narrow) .dsh-git-commitbar-count{margin-left:0}
/* ── 历史页右栏的窄屏折叠（80-panel.js 量 .dsh-git-body，阈值同 560px）──
    dsh-git-detailbar：折叠态右缘那条竖向展开条，与宽屏的 commitbar 同一副骨架
    （28px、左缘线、竖排文字）；dsh-git-detailwrap / dsh-git-detailfold：窄屏展开
    态的纵排容器与顶上那条收起键 —— 同一只开关（detailOpen）的两副面孔。这些类
    只在窄屏由 JS 挂上，宽屏 DOM 里根本不出现；CommitDetail 与 .dsh-git-detail
    原样，detail 自己的 border-left 和 280px 都在。 */
.dsh-git-detailbar{width:28px;flex:none;box-sizing:border-box;display:flex;align-items:center;justify-content:center;gap:6px;padding:8px 0;border-left:1px solid var(--dsw-alias-border-l1);cursor:pointer;white-space:nowrap;-webkit-user-select:none;user-select:none;font-size:12px;color:var(--dsw-alias-label-primary);writing-mode:vertical-rl}
.dsh-git-detailbar:hover{background:var(--dsw-alias-bg-layer-2)}
.dsh-git-detailbar-label{font-weight:600}
.dsh-git-detailbar-glyph{flex:none;color:var(--dsw-alias-label-secondary);font-size:10px}
.dsh-git-detailbar-count{flex:none;color:var(--dsw-alias-label-secondary);font-size:11px}
.dsh-git-detailwrap{flex:none;display:flex;flex-direction:column;min-height:0}
/* 详情栏在本就有的 overflow:auto 之外补上「肯缩」的两眼：flex:1 占满包裹层的余高、
    min-height:0 允许被顶上的收起键压矮 —— 没有它们内容比栏高时整块往下溢。 */
.dsh-git-detailwrap .dsh-git-detail{flex:1;min-height:0}
/* 收起键（▾ = 点我收起）：28px 高对齐头部 chip，横排 —— 它站在详情栏顶上。 */
.dsh-git-detailfold{flex:none;display:flex;align-items:center;gap:6px;height:28px;padding:0 8px;border-bottom:1px solid var(--dsw-alias-border-l1);cursor:pointer;white-space:nowrap;-webkit-user-select:none;user-select:none;font-size:12px;color:var(--dsw-alias-label-primary)}
.dsh-git-detailfold:hover{background:var(--dsw-alias-bg-layer-2)}
.dsh-git-detailfold-label{font-weight:600}
.dsh-git-detailfold-glyph{flex:none;color:var(--dsw-alias-label-secondary);font-size:10px}
.dsh-git-crow{display:flex;align-items:center;gap:8px;height:26px;box-sizing:border-box;padding:0 8px;cursor:pointer;white-space:nowrap;-webkit-user-select:none;user-select:none}
.dsh-git-crow:hover{background:var(--dsw-alias-bg-layer-2)}
.dsh-git-crow-sel{background:var(--dsw-alias-interactive-bg-hover)}
/* 选中的那一行悬浮上去仍然是选中色：两条规则权重一样（一个类 + 一个伪类），
   谁写在后面谁赢 —— 少了这一条，鼠标一放上去选中色就被悬停色顶掉，看起来
   就像选中丢了。分支树的行一直是这个规矩。 */
.dsh-git-crow-sel:hover{background:var(--dsw-alias-interactive-bg-hover)}
/* ── 多行提交信息（「行：」选择器 > 1 的固定 N 行与「全部」两档共用，50-log.js
    的 CommitRow）── 外层行从横排换成纵排块（行内 style 定高）：第一行的原班横排
    搬进 .dsh-git-crow-main（高度仍是 26px、仍垂直居中 —— 提交图圆点对齐的就是它），
    body 从第 2 行起逐行省略（.dsh-git-crow-bodyline，暗色小字 15px 一行，与
    40-format.js 的 MSG_LINE_H 是同一个数）。hover/选中/多选三类底色都挂在
    .dsh-git-crow 这一层，纵排下照常整行生效；padding 收到外层为 0，左右 8px 由
    main 与 bodyline 自己扛。这两条必须写在 .dsh-git-crow 之后（同权重后者赢）。 */
.dsh-git-crow-tall{display:block;padding:0}
.dsh-git-crow-main{display:flex;align-items:center;gap:8px;height:26px;box-sizing:border-box;padding:0 8px;white-space:nowrap}
.dsh-git-crow-bodyline{display:block;height:15px;line-height:15px;font-size:11px;color:var(--dsw-alias-label-secondary);padding:0 8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-git-subject{flex:1;overflow:hidden;text-overflow:ellipsis}
.dsh-git-author{flex:none;width:84px;overflow:hidden;text-overflow:ellipsis;color:var(--dsw-alias-label-secondary);font-size:11px}
.dsh-git-date{flex:none;width:112px;text-align:right;color:var(--dsw-alias-label-secondary);font-size:11px}
.dsh-git-refs{display:flex;gap:4px;flex:none;max-width:240px;overflow:hidden}
.dsh-git-ref{border-radius:999px;padding:0 6px;font-size:10px;line-height:16px;font-weight:600;white-space:nowrap}
.dsh-git-ref-head{background:var(--dsw-alias-brand-primary);color:#fff}
.dsh-git-ref-remote{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l1)}
.dsh-git-ref-tag{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-state-warn-primary);border:1px solid var(--dsw-alias-border-l1)}
/* 浅克隆边界（git 的 grafted）：它不是一个引用，所以既不用 HEAD 的实心品牌色，也
   不用远程/标签那种实线药丸 —— 虚线边 + 更淡的字，读起来就是「这里是一条界线」。
   整句解释在 title 里（40-format.js 的 SHALLOW_REF_TIP），不只靠颜色说话。 */
.dsh-git-ref-shallow{background:transparent;color:var(--dsw-alias-label-tertiary);border:1px dashed var(--dsw-alias-border-l2);font-weight:500;cursor:help}
.dsh-git-logwrap{position:relative}
.dsh-git-more{display:flex;align-items:center;justify-content:center;gap:10px;padding:8px;font-size:11px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
.dsh-git-graph{position:absolute;left:0;top:0;pointer-events:none}
.dsh-git-btn{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border-radius:4px;padding:2px 8px;cursor:pointer;font-size:11px;font-family:inherit;flex:none}
.dsh-git-btn:disabled{opacity:.45;cursor:default}
/* 主按钮：底色与文字必须成对取，不能写死白字。--dsw-alias-brand-primary 在浅色
   主题是近黑（#0f1115），在深色主题却是近白（#f9fafb），所以 color:#fff 在深色
   主题下就是白字白底（「选择此目录」曾整块看不见）。DSH 自己的主按钮用的是
   button-primary-fill 作底 + label-primary-foreground 作字，两者正好互为反色；
   brand-primary 与 button-primary-fill 同值，于是文字取同一个配对 token。
   兜底链同样是反色语义：label-primary-inverted（深色主题 #353638）→ bg-base（页面
   底色，与品牌实心色互为明暗）→ #111，任何一级都不落回白字白底。 */
.dsh-git-primary{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground, var(--dsw-alias-label-primary-inverted, var(--dsw-alias-bg-base, #111)))}
.dsh-git-clearable{position:relative;display:inline-flex;align-items:center;min-width:0;flex:1 1 auto}
.dsh-git-clearable-set{flex:1 1 160px;max-width:260px}
.dsh-git-clearable-area{flex:0 0 auto;align-items:flex-start}
.dsh-git-clearable > input,.dsh-git-clearable > textarea{padding-right:22px}
.dsh-git-clear-x{position:absolute;right:4px;top:50%;transform:translateY(-50%);display:inline-flex;align-items:center;justify-content:center;flex:none;width:16px;height:16px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:1;cursor:pointer}
.dsh-git-clear-x:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-git-clearable-area .dsh-git-clear-x{top:5px;transform:none}
.dsh-git-input{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border-radius:4px;padding:4px 6px;font-size:12px;font-family:inherit;width:100%}
textarea.dsh-git-input{resize:vertical}
.dsh-git-info{border-top:1px solid var(--dsw-alias-border-l1);margin-top:8px;padding-top:6px;display:flex;flex-direction:column;gap:3px}
/* 选区视图（多选合并查看）的标题行：「n 条提交合并视图」要一眼认得出这不是单提交
   详情，退出的按钮就住同一行。 */
.dsh-git-rangehead{display:flex;align-items:center;gap:8px;padding:2px 0 4px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-git-rangetitle{font-weight:600;font-size:12px}
/* 选区不连续时详情栏顶部那条置灰入口（多选合并查看的「为什么点不动」）。 */
.dsh-git-rangeblock{flex:none;padding:5px 8px;border-bottom:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font-size:11px;background:var(--dsw-alias-bg-layer-1)}
.dsh-git-hash{font-family:ui-monospace,monospace;font-size:11px;word-break:break-all}
.dsh-git-msg{background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:6px;padding:6px;white-space:pre-wrap;font-size:11px;max-height:120px;overflow:auto}
.dsh-git-error{color:var(--dsw-alias-state-error-primary)}
.dsh-git-ok{color:var(--dsw-alias-state-success-primary)}
.dsh-git-group-title{color:var(--dsw-alias-label-secondary);font-size:10px;text-transform:uppercase;letter-spacing:.04em;padding:2px 0}
/* 「N 个文件」那一行 + 右边那颗复制键（52-detail.js 的 CopyButton）：标题行改成
   flex，标题自己的字号/内边距/大写策略一个字没动，只是多了一格放按钮。 */
.dsh-git-group-head{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}
.dsh-git-group-head .dsh-git-group-title{flex:1 1 auto;min-width:0}
/* 复制小件：按钮 + 右边一句结果（「已复制」1.8 秒后自己收回）。wrap 是 inline-flex，
   按钮 flex:none（反馈出现/消失时按钮不跟着挪），反馈文字自己可缩可折行 —— 失败那
   句话有二十多个字，窄窗里让它折成两行，不许撑宽标题行、更不许溢出到边上。 */
.dsh-git-copywrap{display:inline-flex;align-items:center;gap:6px;flex:0 1 auto;min-width:0}
.dsh-git-copybtn{white-space:nowrap;flex:none}
.dsh-git-copynote{flex:0 1 auto;min-width:0;font-size:10px;line-height:1.3;color:var(--dsw-alias-state-success-primary);white-space:normal;overflow-wrap:anywhere}
.dsh-git-copynote-fail{color:var(--dsw-alias-state-error-primary)}
/* 提交信息块的抬头：「提交信息」+ 复制键。独立一行在正文上方（不压在 .dsh-git-msg
   上），窄窗时整行跟着换行，正文宽度与最大高度都不受影响。 */
.dsh-git-msghead{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-top:2px}
.dsh-git-mono{font-family:ui-monospace,monospace}
.dsh-git-pane{padding:10px}
.dsh-git-setup{flex:1;display:flex;flex-direction:column;gap:10px;padding:16px 20px;overflow:auto}
.dsh-git-setup-h{font-size:14px;font-weight:600}
.dsh-git-setup-path{font-family:ui-monospace,monospace;font-size:12px;word-break:break-all;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:6px;padding:6px 8px}
.dsh-git-setup-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
/* 说明页里的「worktree 主目录」块（56-setup.js WorktreeMainSetup）：说明页本体是
   一个 gap:10 的纵列，这块作为它的最后一格，顶上一道分隔线把自己和上面的
   初始化/打开目录动作隔开；内部自成一个 gap:8 的小纵列，行内布局全部借用
   .dsh-git-set-row / .dsh-git-set-label（配置页同一套），不再另写一套行样式。 */
.dsh-git-setup-sub{display:flex;flex-direction:column;gap:8px;margin-top:6px;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l1)}
.dsh-git-setup-sub .dsh-git-setup-h{font-size:12px}
/* 说明页「worktree 主目录」块尾部的只读目录映射清单（56-setup.js WorktreeMainSetup）：
    说明页那一列已经是 gap:8 的小纵列，这里只是给清单自己的行距（gap:4，比块本体
    紧一点 —— 行与 hint 都是 11px 小字，同一档间距会显得松散），不另立布局体系。 */
.dsh-git-setup-maps{display:flex;flex-direction:column;gap:4px}
.dsh-git-wtmain-path{flex:0 1 auto;min-width:0;max-width:100%;overflow:auto;white-space:nowrap}
.dsh-git-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.dsh-git-danger{color:var(--dsw-alias-state-error-primary)}
/* 右侧 padding 是给右端簇（.dsh-git-tail：「行：」选择器 + 提交计数）预留的位置：
    选择器最宽「行：全部▾」≈68px、计数按六位数预留 ≈38px、簇内 gap 4、钉右 8 ——
    118px 正好罩住整簇，流内内容最多到它为止，永远不会钻到簇底下（52px 那版只为
    计数留位，选择器进簇后不够了）。 */
.dsh-git-tools{position:relative;flex:none;display:flex;align-items:center;gap:3px;flex-wrap:nowrap;padding:5px 118px 5px 7px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
/* 历史页搜索 loading（80-panel.js 的 logBusy）亮着时，右端簇多出「搜索中… / 读取中…」
   这一样（≈48px：11px 的三个字 + 省略号 + 簇内 gap），118px 的预留罩不住它。这一档
   把预留临时放宽到 168px —— 让位交给能收缩的搜索框（本模块的既有规矩，见下一条
   注释：行太长时先收缩搜索框、裁筛选项，而不是让按钮挪到第二行），而不是让这行字压
   到 ⚡ 键上；提示一撤，预留回到 118px，常态布局一个像素不动（宽面板上多出来的那点
   padding 只是从流尾的空隙里拿，肉眼无变化）。 */
.dsh-git-tools-busy{padding-right:168px}
/* Every part of this strip is fixed-width except the search box and the filters,
   and the two menu buttons at the end are the last thing that should ever move:
   when a branch name makes the row too long, the things that can give way do —
   the search shrinks and the filter chips clip — rather than the buttons
   dropping onto a second line under the filters they belong beside. */
.dsh-git-logsearch{flex:0 1 170px}
/* 「作用于选中提交」的拣选/还原/标签/分支四个键已经搬进提交行的右键菜单，这条
   工具条上不再有它们；.dsh-git-tool 现在的面孔是面板头部的同步组（⟳⇣↓↑）、
   序列器横幅上的 继续/跳过/中止，以及差异头部那三个图标键（见 -ico 一行）。

   对话框分支名悬停弹出的那张卡里，右边那排操作 chip（⇣ ↓ ↑ + ☆）是同一种键 ——
   所以「可点按钮的骨相」在这里两类并列写一遍：尺寸、圆角、透明边框、悬停只换底色、
   禁用 .4、0.15s 过渡。以前是两份（顶栏 24px 透明框 / 弹窗 22px 带边框），改一处
   另一处就跟不上，两处看起来才不是同一套。 */
.dsh-git-tool,.dsh-git-bs-chip{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:24px;padding:0 7px;border:1px solid transparent;border-radius:5px;background:0 0;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:11px;line-height:16px;cursor:pointer;flex:none;white-space:nowrap;transition:background-color .15s ease,border-color .15s ease,color .15s ease}
.dsh-git-tool:hover:not(:disabled),.dsh-git-bs-chip:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-tool:disabled,.dsh-git-bs-chip:disabled{opacity:.4;cursor:default}
/* 同步组四键的「运行中」：键自己的圈自己转，其余三个照常可点。:disabled 的 .4 透明
   会把转动淹掉 —— 这条用同级选择器（同为 0,2,0）压在它后面盖过去；描边和字色借
   品牌色，并排四键里「哪一个在跑」一眼可辨。弹窗那排 chip 与顶栏共用这份运行中账
   （78-actions.js 的 SYNC_ACTION_KEYS），所以同一个 -run 面孔两边都要有。 */
.dsh-git-tool.dsh-git-tool-run,.dsh-git-bs-chip.dsh-git-bs-chip-run{opacity:1;border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);cursor:default}
/* transform 对行内文本不生效：转的是包字符的 span，给它 inline-block 才转得动
   （BranchIcon 那个是 svg，天生吃 transform，只有这里要补）。 */
.dsh-git-tool-run .dsh-git-spin,.dsh-git-bs-chip-run .dsh-git-spin{display:inline-block}
.dsh-git-tool-on{background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-border-l1)}
/* 图标键（55-diff.js 的 diffIconButton：返回/⟳/☰）只在这个家族里：26px 的方块
   命中区、图标居中——没有文字，padding 不再撑它。 */
.dsh-git-tool-ico{justify-content:center;width:26px;height:26px;padding:0}
.dsh-git-grow{flex:0 1 auto;min-width:0}
.dsh-git-banner{flex:none;display:flex;align-items:center;gap:6px;padding:5px 10px;background:var(--dsw-alias-bg-layer-2);border-bottom:1px solid var(--dsw-alias-border-l1);font-size:11px}
.dsh-git-banner-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-state-warn-primary)}
.dsh-git-left{width:var(--dsh-git-left-w,208px);flex:none;display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--dsw-alias-border-l1)}
.dsh-git-sidewrap{display:flex;flex-direction:column;flex:1;min-height:0;min-width:0}
.dsh-git-sidehead{display:flex;align-items:center;gap:4px;flex:none;padding:4px 6px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
.dsh-git-sidehead-ico{display:inline-flex;flex:none;color:var(--dsw-alias-label-secondary)}
.dsh-git-sidehead-input{flex:1;min-width:0;border:0;background:0 0;font-family:inherit;font-size:11px;color:var(--dsw-alias-label-primary);outline:none}
.dsh-git-sidehead-x{flex:none;border:0;background:0 0;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:14px;padding:0 2px;border-radius:4px;cursor:pointer}
.dsh-git-sidehead-x:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-git-left .dsh-git-side{width:auto;flex:1;min-height:0;border-right:0}
.dsh-git-prompt{flex:none;display:flex;align-items:center;gap:6px;padding:5px 8px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-git-prompt .dsh-git-input{flex:1 1 auto;width:auto}
.dsh-git-grip{position:absolute;z-index:40;touch-action:none}
.dsh-git-grip-n{top:0;left:10px;right:10px;height:5px;cursor:ns-resize}
.dsh-git-grip-w{left:0;top:10px;bottom:10px;width:5px;cursor:ew-resize}
.dsh-git-grip-e{right:0;top:10px;bottom:10px;width:5px;cursor:ew-resize}
.dsh-git-grip-nw{left:0;top:0;width:12px;height:12px;cursor:nwse-resize}
.dsh-git-grip-ne{right:0;top:0;width:12px;height:12px;cursor:nesw-resize}
.dsh-git-grip:hover{background:var(--dsw-alias-brand-primary);opacity:.3}
/* ── 历史页两道可拖动的竖向分割线（80-panel.js 的 dsh-git-split-*）──
    与边角 grip 同一副骨架：absolute 定位不占布局、平时隐形、hover 亮起品牌色。
    位置由 .dsh-git-body 上的两个 CSS 变量算（JS 只在宽屏挂变量并挂把手 —— 窄屏
    变量不在、DOM 里也没有这两道线，207 行起的折叠行为一字不改）；6px 命中区骑在
    现有 border 上（往里让 3px 居中）。拖动中 body 带上 dsh-git-splitting：整块
    禁选中、光标锁横向 —— 手感对齐面板拖角的「拖动中不许选中文字」。 */
.dsh-git-split{position:absolute;top:0;bottom:0;width:6px;z-index:5;cursor:ew-resize;touch-action:none}
.dsh-git-split-l{left:calc(var(--dsh-git-left-w,208px) - 3px)}
.dsh-git-split-r{right:calc(var(--dsh-git-detail-w,280px) - 3px)}
.dsh-git-split:hover{background:var(--dsw-alias-brand-primary);opacity:.3}
.dsh-git-splitting{-webkit-user-select:none;user-select:none;cursor:ew-resize}
.dsh-git-sync{display:flex;align-items:center;gap:2px;flex:none}
.dsh-git-branch-chip{display:inline-flex;align-items:center;gap:4px;max-width:220px;flex:none;padding:2px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary);font-size:11px;line-height:16px}
.dsh-git-branch-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.dsh-git-ab{flex:none;font-size:10px;font-weight:600}
/* IDEA's key, and now its colours: a branch with commits waiting on the remote
   carries a blue down arrow, one with commits waiting to be pushed carries a
   green up arrow. */
.dsh-git-ab-in{color:var(--dsw-alias-brand-primary)}
.dsh-git-ab-out{color:var(--dsw-alias-state-success)}
.dsh-git-set{display:flex;flex-direction:column;gap:14px;padding:4px 2px;max-width:660px}
.dsh-git-set-h{font-size:14px;font-weight:600}
/* 面板的「配置」页（80-panel.js）住在面板正文里：设置页那套排版照搬，外层改成
   「占满正文、自己滚」—— 面板的高度是钳出来的，内容超出时滚，不把面板撑变形。
   max-width:none：主体改成左右双栏（dsh-git-set-cols）之后要吃满面板正文宽，
   不再沿用 .dsh-git-set 的 660px 单列上限 —— 基础规则本身不动，只在配置页这一档
   放开。 */
.dsh-git-config{flex:1;min-height:0;overflow:auto;padding:10px 12px;max-width:none}
/* 「配置」页顶部的作用域切换（80-panel.js GitConfigPane）：项目配置 / 全局配置。
   记号用头部视图切换同一套 .dsh-git-cview，只是这一排自己占一行、贴左，不再
   margin-left:auto 挤到行尾。 */
.dsh-git-cfg-tabs{display:inline-flex;flex:none;gap:2px;padding:2px;border-radius:7px;background:var(--dsw-alias-interactive-bg-hover);align-self:flex-start}
/* 全局配置那一档的正文（79-globalconfig.js GitGlobalConfigPane）：与 .dsh-git-set
   同一套纵向节奏，但它是嵌在外层滚动容器里的第二层，不再自带 padding 与宽度上限。 */
.dsh-git-global{display:flex;flex-direction:column;gap:14px}
.dsh-git-set-select{box-sizing:border-box;flex:0 1 auto;min-width:0;max-width:260px;border:1px solid var(--dsh-alias-border-l1);border-radius:4px;background:var(--dsh-alias-bg-base);color:var(--dsh-alias-label-primary);font:inherit;font-size:12px;font-family:inherit;padding:4px 6px}
.dsh-git-set-select:disabled{opacity:.45;cursor:default}
.dsh-git-set-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsh-git-set-label{flex:none;min-width:170px;font-size:12px;color:var(--dsw-alias-label-primary)}
.dsh-git-set-input{flex:1 1 160px;width:auto;max-width:260px}
.dsh-git-set-num{flex:none;width:74px}
.dsh-git-set-check{display:inline-flex;align-items:center;gap:6px;font-size:12px;cursor:pointer}
.dsh-git-set-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.dsh-git-set-group{margin-top:6px;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l1);font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}
/* 「远端」组头（80-panel.js GitConfigPane）：组头原本只是一行字，现在行尾要挂一枚
    ⟳ 图标键（同款 .dsh-git-tool-ico 画法，这一页不新造按钮长相）—— 标题吃剩余
    宽度、键贴行尾；26px 的方块比组头字高一点，align-items 居中后仍是同一行。 */
.dsh-git-set-group-row{display:flex;align-items:center;gap:8px}
.dsh-git-set-group-row > span{flex:1 1 auto;min-width:0}
/* 「远端」组的地址文本（80-panel.js GitConfigPane）：URL 常比名字长得多，吃掉行内
    剩余宽度、可断行 —— 断不开的长地址会把行尾那排按钮挤出面板。等宽字体与分支名、
    提交哈希同一习惯。 */
.dsh-git-set-url{flex:1 1 200px;min-width:0;word-break:break-all;font-family:ui-monospace,monospace}
/* ── 项目档的「仓库」外框（80-panel.js GitConfigPane）──
    受切换仓库影响的下级组（提交身份 / 远端 / 换行符，链接工作区再加 worktree
    主目录，末尾还有只读的 git 忽略项）收进「仓库」一组内：外框只是一道描边、
    底色不填 —— 里面的仓库列表（dsh-git-repo-box）自带 layer-2 浅底，外框再填
    一层浅底两块就糊在一起了。切换器在外框里当头一块；下级组再收进 scope-body：
    左缩进一道竖线，树子级的读法 —— 这几块属于上面选中的那个仓库。组头原本有
    margin/padding/border-top 三件套分隔，在外框、scope-body 与两列各自的列顶
    （紧贴自己容器的上缘）会画出双线，:first-child 让掉；其余组头照旧，组与组
    之间的分隔线原样保留。缩进只吃 padding 不吃 min-width，面板拖窄时行照旧
    换行不破。 */
.dsh-git-set-scope{display:flex;flex-direction:column;gap:14px;margin-top:6px;padding:10px 10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px}
/* scope-body 本体是纵排 flex，margin-top/padding-left/border-left 三件是竖线缩进。
   项目档给它再挂一个 dsh-git-set-cols —— 那条规则排在本条之后，display/gap 同
   特异性、后者赢，纵排就换成了 grid；竖线缩进的三件那条规则不设，原样保留。 */
.dsh-git-set-scope-body{display:flex;flex-direction:column;gap:14px;margin-top:2px;padding-left:12px;border-left:2px solid var(--dsw-alias-border-l2)}
/* ── 配置页的双栏容器（两档共用）──
    项目档套在 scope-body 上（80-panel.js），全局档（79-globalconfig.js）直接当
    .dsh-git-global 的一个孩子。grid + repeat(auto-fit, minmax(360px,1fr))：面板
    正文放不下两个 360px 的列时 auto-fit 自动叠回单列，窄面板不用 JS 量宽；行距
    沿用组间 14px 的老节奏，列距放宽到 28px，两列读起来分得开。align-items:start
    —— 左右两列各按内容收高，矮的一列不留一截空白。列内（dsh-git-set-col）恢复
    纵排 flex；min-width:0 必须给 —— 不给的话列里的长输入框/长地址会把 grid
    单元格撑破，双栏就塌回去了。 */
.dsh-git-set-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:14px 28px;align-items:start}
.dsh-git-set-col{display:flex;flex-direction:column;gap:14px;min-width:0}
/* flush 规则跟着双栏长了一截：两列各自的第一个组头同样贴着列顶，不一起让掉的
    话列顶会悬一条孤立的分隔线。全局档右列的组（git 位置 / 换行符 / 提交身份）
    根上还各有组件自己的包装 div，直接子级选择器够不着 —— 「列的首个孩子的第一个
    组头」这条再往里探一层。 */
.dsh-git-set-scope > .dsh-git-set-group:first-child,
.dsh-git-set-scope-body > .dsh-git-set-group:first-child,
.dsh-git-set-scope-body > .dsh-git-set-col > .dsh-git-set-group:first-child,
.dsh-git-set-col > .dsh-git-set-group:first-child,
.dsh-git-set-col > :first-child > .dsh-git-set-group:first-child{margin-top:0;padding-top:0;border-top:0}
/* 配置页「worktree 主目录」下级组（80-panel.js wtGroupNode）：整组条件渲染，画出来
   时在 scope-body 左列里与提交身份/换行符同级 —— 外面再包一层自己的纵列（列的
   gap 对包装层是一个整体），内部节奏与同级组一致（组头 → 说明 → 两行）。首组让
   双线的 :first-child 规则同样适用于这层包装。 */
.dsh-git-wtmain{display:flex;flex-direction:column;gap:8px}
.dsh-git-set-col > .dsh-git-wtmain > .dsh-git-set-group:first-child{margin-top:0;padding-top:0;border-top:0}
/* ── 配置页「仓库」组内「git 忽略项」分组（80-panel.js GitIgnoredScanGroup）──
    工作树 → 条目 两层的只读清单（单仓库结果里没有仓库这层）。类名另起
    dsh-git-ign- 前缀，不混仓库块 / 工作树块的 dsh-git-repo-box/-row、
    dsh-git-wt-box/-row —— 那两批是测试按个数认的
    控件（gp44 数 repo-box / repo-row 的个数，25-worktree.js 的注释说明），混进来会
    把那些账搅乱；折叠三角这类没人按个数认的小记号才借现成的（dsh-git-repo-caret）。
    「主 / 链接」徽标是同一枚小签的两种画法：主工作区浅底实签，链接工作区描边空签
    —— 分支树「本地 / 远程」同一种读法。条目用等宽字体（与远端地址、提交哈希同一
    习惯），目录条目（带尾斜杠，git --directory 折叠的整个目录）压暗一级 —— 尾斜杠
    加颜色，目录与文件扫一眼就分得开。变量统一用全页主流的 dsw-alias 那组（306 行
    set-select 的 --dsh-alias-* 是历史笔误，那几个键在主题里没有定义，不跟）。 */
.dsh-git-ign{display:flex;flex-direction:column;gap:4px}
.dsh-git-ign-wt{display:flex;align-items:center;gap:6px;min-height:20px;padding:1px 5px;border-radius:5px;font-size:11px;color:var(--dsw-alias-label-primary);white-space:nowrap;-webkit-user-select:none;user-select:none}
.dsh-git-ign-wt:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-ign-wt{cursor:pointer}
.dsh-git-ign-tag{flex:none;padding:0 4px;border-radius:4px;background:var(--dsw-alias-interactive-bg-hover);font-size:10px;line-height:15px;color:var(--dsw-alias-label-primary)}
.dsh-git-ign-tag-link{background:transparent;border:1px solid var(--dsw-alias-border-l1);padding:0 3px;color:var(--dsw-alias-label-secondary)}
.dsh-git-ign-branch{flex:none;max-width:45%;overflow:hidden;text-overflow:ellipsis;color:var(--dsw-alias-label-secondary)}
.dsh-git-ign-count{margin-left:auto;flex:none;font-size:10px;color:var(--dsw-alias-label-secondary)}
.dsh-git-ign-note{color:var(--dsw-alias-label-secondary)}
.dsh-git-ign-gone{opacity:.55}
.dsh-git-ign-items{display:flex;flex-direction:column;margin:1px 0 3px 24px;padding-left:8px;border-left:1px solid var(--dsw-alias-border-l2)}
.dsh-git-ign-item{font-size:11px;line-height:16px;font-family:ui-monospace,monospace;word-break:break-all;color:var(--dsw-alias-label-primary)}
.dsh-git-ign-item-dir{color:var(--dsw-alias-label-secondary)}
.dsh-git-hidden{display:none}
/* Only while the header's switcher is open: the card hangs off the header and
   must be allowed past the panel's own clip, or a panel dragged short enough
   would cut the branch list in half. Nothing else overflows, so the rounded
   corners still look the same. */
.dsh-git-pop-overflow{overflow:visible}

/* ── branch switcher ──
   One card in two places: hanging under the panel header's chip, and floating
   above the composer when the chip is hovered. The layer wrapper generates no
   box, so the panel still positions itself against the slot's own container. */
.dsh-git-layer{display:contents}
/* ── body 级浮层（16-portal.js）──
   弹层「跳出主对话的框」的落点：portal 挂到 body 的视口定点层，主对话的宽度与
   overflow 从此与它无关。宽高写死 100vw/100vh 而不是 inset:0 —— 页面级 transform/
   filter（玻璃皮肤）会把 fixed 的 inset 尺寸换成祖先 padding 盒、层塌成 0
   （better-sidebar 在 [data-dsh-panel-host] 上踩过并在注释里记下的同一个坑）。

   ── 层级：顶层（top layer），不是数字 ──
   有东西要显示时，宿主带 popover="manual" 并被 showPopover() 提进 HTML 的顶层
   （16-portal.js 的 gitFloatPromote）：那一层按「进入顺序」叠放，永远在文档里所有
   z-index 之上，所以 DSH 会话顶栏（以及这台机器上别的插件写的 1300 /
   2147483000）都盖不到本插件的面板与卡片；收起时退出顶层，DSH 自己的对话框
   （1000）、toast 与菜单照旧在最上面。z-index 95 只是**没有 Popover API 的内核**
   的兜底（老内核、bridge、单测的迷你 DOM），有顶层时它不参与比较。

   进顶层后浏览器会按 UA 样式给 popover 元素一套默认盒（position:fixed; inset:0;
   margin:auto; border; padding; background; overflow:auto）—— 下面逐条覆盖回本层
   本来要的样子：铺满视口、无边框无底色、不滚、不吃点击。overflow:hidden 只防浮层
   把 document 撑出滚动区；pointer-events:none 让空层不挡点击 —— 面板自带
   pointer-events:auto，悬停卡片在这里补一句。 */
.dsh-git-float{position:fixed;left:0;top:0;right:0;width:100vw;height:100vh;inset:0;margin:0;border:0;padding:0;overflow:hidden;pointer-events:none;z-index:95;background:transparent;color:inherit}
.dsh-git-float[popover]{width:100vw;height:100vh;max-width:none;max-height:none;inset:0;margin:0;border:0;padding:0;overflow:hidden;background:transparent;color:inherit}
.dsh-git-float .dsh-git-switch{pointer-events:auto}
.dsh-git-branch-chip{display:inline-flex;align-items:center;gap:4px;max-width:220px;flex:none;padding:2px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary);font-size:11px;line-height:16px;cursor:pointer;font-family:inherit}
.dsh-git-branch-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-branch-chip-on{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
/* 弹窗宽度跟内容走（width:max-content）：最长的那行分支名完整看得下，
   92vw/880px 是上限，到顶才轮到行内的中间截断兜底。 */
.dsh-git-switch{position:absolute;z-index:40;width:max-content;max-width:min(92vw,880px);display:flex;flex-direction:column;overflow:visible;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft);color:var(--dsw-alias-label-primary);font-size:12px}
/* Hung off the header box, not off the chip: the header spans the whole panel, so
   the card starts at the panel's own left margin however the header wraps. It is
   also capped to that box, or a panel dragged to its 420px minimum would push the
   card past its own right edge. */
.dsh-git-switch-panel{top:calc(100% + 6px);left:8px;min-width:min(456px,calc(100% - 16px));max-width:calc(100% - 16px)}
.dsh-git-switch-hover{left:8px;bottom:100%;margin-bottom:8px;min-width:min(456px,calc(100% - 16px));max-width:calc(100% - 16px)}
/* 悬停卡片被钳住时（.dsh-git-switch-cap，maxHeight 由 94-popover.js 实测写入）：
   卡片是 bottom:100% 从下往上长的，收的是它自己的顶。头部行和建行脚不缩，
   分支列表吃掉余下的高度自己滚 —— 列表本来就是滚动容器（max-height:330 放开，
   由钳出来的空间接管）。flyout 仍挂在卡片外，卡片照旧不裁剪。 */
.dsh-git-switch-cap .dsh-git-bs{flex:0 1 auto;min-height:0}
.dsh-git-switch-cap .dsh-git-bs-list{max-height:none;flex:0 1 auto;min-height:0}
.dsh-git-bs{display:flex;flex-direction:column;min-height:0;position:relative}
.dsh-git-bs-head{display:flex;align-items:center;flex-wrap:wrap;gap:5px;padding:6px 9px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-git-bs-mag{display:inline-flex;flex:none;color:var(--dsw-alias-label-secondary)}
/* A borderless search line, the way a switcher's filter reads: the box itself
   would compete with the list for attention. */
.dsh-git-bs-search{flex:1 1 120px;width:auto;min-width:84px;border:0;background:transparent;outline:none;font:inherit;font-size:12px;color:var(--dsw-alias-label-primary);padding:2px 0}
.dsh-git-bs-search::placeholder{color:var(--dsw-alias-label-secondary)}
.dsh-git-bs-icon{display:inline-flex;align-items:center;justify-content:center;flex:none;width:22px;height:22px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dsh-git-bs-icon:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
/* The repository-wide actions are chips on the search line, not rows inside the
   list: they cost no vertical space that way, and they stay reachable while the
   branch tree is scrolled. */
.dsh-git-bs-head-acts{display:flex;align-items:center;flex-wrap:wrap;gap:4px;flex:none}
/* 图标按钮，不带文字：文字进了 title。骨相（尺寸/圆角/透明边框/悬停只换底色/禁用
   .4/0.15s 过渡）写在上面的 .dsh-git-tool 那一组并列选择器里 —— 弹窗这边只留自己
   独有的那几条，两处的面孔从此是一份。 */
.dsh-git-bs-chip{white-space:nowrap;font:inherit;font-size:11px}
/* 「高亮的那一格」（键盘移上来的 chip）：底色照旧，描边借品牌色。 */
.dsh-git-bs-chip-on{background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-brand-primary)}
.dsh-git-bs-chip .dsh-git-bs-ico{width:12px}
.dsh-git-bs-chip .dsh-git-bs-name{flex:0 1 auto;max-width:120px}
.dsh-git-bs-chip .dsh-git-bs-ab{font-size:10px}
/* ＋ 新建分支：虚线是「新建」这件事的身份记号，留着；其余属性跟上面那组统一。 */
.dsh-git-bs-chip-new{border-style:dashed}
/* 数字角标：顶栏 .dsh-git-tool-badge 与这里画法本来就一样，只是类名两份 —— 合并
   成一条并列规则，以后改一处两边一起变（⇣ 那颗没有角标，↓1 / ↑2 照旧）。 */
.dsh-git-tool-badge,.dsh-git-bs-chip-n{display:inline-grid;place-items:center;flex:none;min-width:14px;height:14px;padding:0 3px;border-radius:999px;background:var(--dsw-alias-brand-primary);color:#fff;font-size:9px;line-height:1;white-space:nowrap}
.dsh-git-bs-sort{margin-left:auto}
.dsh-git-bs-list{position:relative;max-height:330px;overflow:auto;padding:4px 4px 6px}
.dsh-git-bs-row{display:flex;align-items:center;gap:7px;min-height:30px;padding:3px 8px 3px 4px;border-radius:6px;cursor:pointer;border:0;background:transparent;font:inherit;font-size:12px;color:inherit;text-align:left;width:100%;box-sizing:border-box}
.dsh-git-bs-row-on{background:var(--dsw-alias-interactive-bg-hover)}
/* the row the open submenu belongs to */
.dsh-git-bs-row-fly{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-bs-row-cur .dsh-git-bs-name{font-weight:600}
.dsh-git-bs-busy{opacity:.6}
.dsh-git-bs-ico{display:inline-flex;align-items:center;justify-content:center;flex:none;width:16px;color:var(--dsw-alias-brand-primary)}
.dsh-git-bs-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* 名字的中间截断（IDEA 的折法）：head 管前缀、tail 管最后一段，两段各自省略。
   shrink 1000:1 让 head 先折、tail 在 head 压到 0 之后才从左侧截尾 —— 宽度够时
   head+tail 完整显示，紧凑时 feature/…my-branch，极窄时只剩 …my-branch（比只留
   头部强：最后一段通常才是认分支的那一段）。tail 的 rtl + 末尾 LRM（渲染处
   branchNameSpan 里的 \u200E）让省略号长在左边、中性字符不被 rtl 挪位。 */
.dsh-git-bs-name-mid{display:flex;min-width:0}
.dsh-git-bs-name-mid .dsh-git-bs-name-l{flex:0 1000 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
.dsh-git-bs-name-mid .dsh-git-bs-name-r{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;direction:rtl;text-align:left}
.dsh-git-bs-up{flex:none;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsh-git-bs-ab{flex:none;font-size:11px;font-weight:600}
/* 收藏：一个按钮，指的是高亮那一行。选中态用 warn 色，和别处的「已收藏」一致；
   底色边框已统一成透明的，所以这里只留字色（边框色写了也看不见）。 */
.dsh-git-bs-fav-on{color:var(--dsw-alias-state-warn-primary)}
.dsh-git-bs-glyph-star{width:13px;font-size:12px}
/* 「这个分支能做的事」。原来和收藏并排、都是 border 色（几乎是看不见的），现在
   它一个按钮独占行尾，用可读的次级色，hover 再亮一档并有一块底色。 */
.dsh-git-bs-more{display:inline-flex;align-items:center;justify-content:center;flex:none;width:22px;height:22px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dsh-git-bs-more:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-git-bs-group{display:flex;align-items:center;gap:5px;padding:6px 8px 3px 6px;font-size:11px;color:var(--dsw-alias-label-secondary);cursor:pointer;user-select:none}
/* 动作 chip 的记号：和面板头部的同步组一样是字符（⇣ ↓ ↑ +），11px */
.dsh-git-bs-glyph{display:inline-flex;align-items:center;justify-content:center;flex:none;width:13px;font-size:13px;line-height:1}
/* 行首那一列：当前分支的 ★，和面板左栏的 twisty 槽同宽（10px） */
.dsh-git-bs-cur{flex:none;width:10px;font-size:9px;line-height:1;text-align:center;color:var(--dsw-alias-label-secondary)}
.dsh-git-bs-count{flex:none;color:var(--dsw-alias-border-l2)}
/* IDEA's branch submenu: hovering a row opens its actions to the right of the
   tree. The card is only 420px wide, so the flyout hangs past its edge, the way
   the real one hangs over the editor; the card therefore no longer clips. */
.dsh-git-bs-fly{position:absolute;left:calc(100% - 6px);z-index:6;width:198px;padding:4px;display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft)}
.dsh-git-bs-fly-head{display:flex;align-items:center;gap:5px;padding:3px 8px 6px;font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsh-git-bs-fly-sep{height:1px;margin:3px 6px;background:var(--dsw-alias-border-l1)}
.dsh-git-bs-fly-item{display:flex;align-items:center;gap:7px;width:100%;box-sizing:border-box;padding:5px 8px;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:16px;text-align:left;cursor:pointer}
.dsh-git-bs-fly-item:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-bs-fly-item:disabled{opacity:.45;cursor:default}
.dsh-git-bs-fly-danger{color:var(--dsw-alias-state-error-primary)}
.dsh-git-bs-fly-ico{display:inline-flex;flex:none;width:14px;color:var(--dsw-alias-label-secondary)}
.dsh-git-bs-empty{padding:8px 10px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsh-git-bs-foot{display:flex;flex-direction:column;gap:6px;padding:6px 10px;border-top:1px solid var(--dsw-alias-border-l1)}
.dsh-git-bs-create{display:flex;align-items:center;gap:6px;padding:7px 10px;border-top:1px solid var(--dsw-alias-border-l1)}
.dsh-git-bs-new{flex:1 1 auto;width:auto;min-width:0}
.dsh-git-bs-check{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dsh-git-bs-rescue{align-self:flex-start;padding:3px 10px;border-radius:6px;border:1px solid var(--dsw-alias-state-warn-primary);background:transparent;color:var(--dsw-alias-state-warn-primary);font:inherit;font-size:11px;cursor:pointer}
.dsh-git-warn{color:var(--dsw-alias-state-warn-primary)}
/* ── 一个文件的差异 ──
   等宽字体、两列行号、三个记号（+ - 空格），和 IDEA 的 diff 一个读法。加/删的
   底色用固定 rgba 而不是主题令牌：主题里没有「淡绿的一块」这种令牌，而 14% 的
   透明色在浅色和深色底上都读得出来（取自 LANE_COLORS 里的 #22a06b / #d64545）。

   布局是左右对比，两种档：**不折行档（默认）= 两个 pane**（.dsh-git-diff-panes），
   左右各一个独立滚动容器，各 50% 宽，行流按半列铺进各自的 pane（见下面那段注释）；
   **折行档 = 一张表**（.dsh-git-dtable），行高由内容定、整行横跨两列，整块一个滚动
   容器。两种档的两栏都**永远等宽**：宽度只由补丁那笔宽度账（55-diff.js 的
   patchWidths）定，与「哪边有内容」无关 —— 一边没有内容（新增/删除整个文件、hunk
   只落一侧）时空的那栏跟着有内容那栏同宽，不会塌成一条缝。hunk / meta / note /
   折叠条是一整行（pane 档在左 pane 带文字、右 pane 同高留底；表格档是一格
   colspan=2 的 dsh-git-dfull）。词级高亮（dsh-git-dmiss）是行底色同色系更浓的一档
   （.30 上下），底色跟半列走：左列红系、右列绿系。行尾回车符画成暗色 ⏎
   （dsh-git-dcr）：裸 \r 在 white-space:pre 下是换行，永远不能进 DOM 文本。 */
.dsh-git-diffview{flex:1;display:flex;flex-direction:column;min-height:0;min-width:0}
.dsh-git-diffhead{display:flex;align-items:center;gap:6px;row-gap:4px;flex-wrap:wrap;flex:none;padding:5px 8px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
/* 路径是这条头部最重要的一项：flex-basis 120px + min-width 80px，窄宽时它是把
   其余控件挤到第二行，而不是自己被挤没（以前 flex:1 + min-width:0 会一路缩到 0）。
   头部为此改成可换行（flex-wrap），行选择那一簇是一个整体项，换行时一起走。 */
.dsh-git-diffpath{flex:1 1 120px;min-width:80px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}
.dsh-git-diffcount{flex:none;font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-git-diffadd{color:var(--dsw-alias-state-success-primary)}
.dsh-git-diffdel{color:var(--dsw-alias-state-error-primary)}
.dsh-git-diffwarn{flex:none;padding:3px 10px;font-size:11px;color:var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-bg-layer-2);border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-git-diffbody{flex:1;display:flex;flex-direction:column;min-height:0}
.dsh-git-diffsec-wrap{flex:1;display:flex;flex-direction:column;min-height:0}
.dsh-git-diffsec{display:flex;align-items:center;gap:8px;flex:none;padding:3px 8px;font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-git-diff{flex:1;min-height:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:18px}
/* 表格档（折行 / 全部差异页）：整块一个滚动容器（折行档内容 100% 宽、长词在栏内折，
   见 .dsh-git-diffwrap-wrap；全部差异页按两栏那笔宽度账铺开，超宽时组内横向滚动）。 */
.dsh-git-diff-wrap{overflow:auto}
/* ── 单文件差异（不折行）：两栏各自滚动 ──
   用户要求：「左边不能整体横向滚动，可以单边横向滚动，另一边同步跟上，起码两个滚动条」。
   所以不折行档把行流拆成两个 pane：各 50% 宽、各自 overflow:auto —— 每个 pane 各有
   一条横向滚动条和一条纵向滚动条，JS（55-diff.js 的 syncDiffPanes）把 scrollLeft /
   scrollTop 同步到另一栏，滚哪一边两栏一起走。两 pane 都是「撑满 .dsh-git-diff 的
   视口高」的滚动容器，所以两条横向滚动条永远贴在视图底部，不用滚到底才看得见。
   两 pane 等宽靠 flex:1 1 0（基准 0，不按内容分）；内容宽由 dsh-git-dpane-wrap 的
   width 钉死（55-diff.js 的 patchWidths：一栏装得下最宽的那一行，两侧写同一个数）——
   两栏的横向滚动范围因此一致，一边整段空着也一样（空侧不塌）。 */
/* ── 高度链：pane 必须有界，否则滚动条根本不会出现 ──
   这是「起码两个滚动条」成立的前提，两格都写死，不靠隐式行为：
   桩是 .dsh-git-diff-panes 自己 —— 同一个元素上还挂着 .dsh-git-diff（flex:1 +
   min-height:0 那一格），父级 .dsh-git-diffsec-wrap 是 flex 列 + flex:1 +
   min-height:0，再往上 diffbody / diffsplit / diffview / dsh-git-pop 一路定高。
     · 容器：height:100% + min-height:0。只写 flex:1 时高度全靠父级的 flex 撑，
       父级一变（或根被放进别的父级）就退回 auto = 内容高，而 overflow:hidden
       会把超出一屏的补丁直接裁掉 —— 长 diff 完全滚不动。
     · 每个 pane：height:100%（= 那一格，不是内容高）。于是 .dsh-git-dpane-wrap 的
       min-height（行数 × 18px）比 pane 大时纵向溢出去滚动，width 比 pane 宽时横向
       溢出去滚动。以前 pane 只靠 flex 交叉轴的 stretch 撑高，链上任何一环断掉都
       会静默退化成「没有滚动条」。
   结果：两条横向滚动条贴在各自 pane 的底边（= 视图底边），纵向滚动条一左一右。 */
.dsh-git-diff-panes{display:flex;overflow:hidden;height:100%;min-height:0}
.dsh-git-dpane{flex:1 1 0;min-width:0;height:100%;overflow:auto;overscroll-behavior:contain}
.dsh-git-dpane-wrap{min-width:100%}
.dsh-git-dsplit{flex:none;width:1px;background:var(--dsw-alias-border-l1)}
/* pane 档里「行自己就是那一半」：display 必须是 block（基类的 table-row /
   table-cell 是折行档的表格用的），分隔线改为两 pane 之间那条 1px 的 dsplit。
   两条都带 pane 前缀，压过基类，不依赖本文件里的先后。 */
.dsh-git-dpane .dsh-git-drow{display:block;height:18px;line-height:18px;white-space:pre;box-sizing:border-box}
/* 结构行（hunk / meta / note / 折叠条）是 div.dsh-git-drow.dsh-git-dline.dsh-git-dfull：
   基类的 table-row（dsh-git-dline）与 table-cell（dsh-git-dfull）挂在同一个元素上，
   而这里要的是「一整行 18px 的块」。drow 那条已经压过 table-row，这条再把 dsh-git-dfull
   的 table-cell 也显式压掉（同特异性、写在后面，两条都落在 block 上）—— 不依赖
   「drow 的 0,2,0 恰好高于 dfull 的 0,1,0」这个巧合，将来谁改了选择器都不会残留
   表格行为（table-cell 配 table-row 会让行高、背景带的横贯宽度都走表格算法）。 */
.dsh-git-dpane .dsh-git-dfull{display:block;height:18px;line-height:18px;white-space:pre;box-sizing:border-box}
.dsh-git-dpane .dsh-git-dhalf{display:block;border-right:0}
.dsh-git-diffwrap{min-width:100%;width:max-content}
/* 折行档的表。两栏等宽（用户反馈的那条：一边没内容时空白的那栏被压成一条缝）：
   table-layout:fixed + colgroup 两格各 50%，列宽只由补丁那笔宽度账定（55-diff.js 的
   patchWidths；容器更宽时这里的 min-width:100% 把它兜到整宽，两列仍各半）。UA 样式
   要清掉：td 默认 1px 内边距、table 默认 2px border-spacing，不清就会从「各半」里
   吃掉几像素。不折行档不用这张表（那是两个 pane，行是 div，见上面那段注释）。 */
.dsh-git-dtable{display:table;table-layout:fixed;width:100%;border-collapse:separate;border-spacing:0}
.dsh-git-dline{display:table-row;height:18px}
.dsh-git-dhalf{display:table-cell;padding:0;border:0;white-space:pre;vertical-align:top}
.dsh-git-dhalf-old{border-right:1px solid var(--dsw-alias-border-l1)}
.dsh-git-dfull{display:table-cell;padding:0;border:0;white-space:pre;vertical-align:top}
.dsh-git-dno{display:inline-block;width:44px;padding-right:8px;text-align:right;color:var(--dsw-alias-label-secondary);opacity:.6;-webkit-user-select:none;user-select:none}
.dsh-git-dsign{display:inline-block;width:12px;color:var(--dsw-alias-label-secondary);-webkit-user-select:none;user-select:none}
.dsh-git-dtext{padding-right:10px}
.dsh-git-dhalf-add{background:rgba(34,160,107,.14)}
.dsh-git-dhalf-add .dsh-git-dsign{color:var(--dsw-alias-state-success-primary)}
.dsh-git-dhalf-del{background:rgba(214,69,69,.14)}
.dsh-git-dhalf-del .dsh-git-dsign{color:var(--dsw-alias-state-error-primary)}
.dsh-git-dmiss{border-radius:2px}
.dsh-git-dhalf-del .dsh-git-dmiss{background:rgba(214,69,69,.30)}
.dsh-git-dhalf-add .dsh-git-dmiss{background:rgba(34,160,107,.32)}
.dsh-git-dcr{color:var(--dsw-alias-label-secondary);opacity:.7;font-size:10px}
.dsh-git-dl-hunk{color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}
.dsh-git-dl-meta{color:var(--dsw-alias-label-secondary)}
.dsh-git-dl-note{color:var(--dsw-alias-label-secondary)}
/* 行号贴分隔线：左半的行号画在半列末尾（分隔线内侧）、右半的行号画在半列开头
   （也是分隔线一侧）—— 两个行号隔着分隔线并排，一眼对得上看（用户要求的布局）。
   基类 .dsh-git-dno 仍是 44px 右对齐 + padding-right:8px（右半的历史样式），半列
   各自的覆盖改对齐方向与 padding 方向：数字都贴着分隔线，留 2px 呼吸，与记号之间
   仍隔 8px。 */
.dsh-git-dhalf-old .dsh-git-dno{padding-right:2px;padding-left:8px}
.dsh-git-dhalf-new .dsh-git-dno{text-align:left;padding-left:2px;padding-right:8px}
/* blame 注解窄条（行号菜单「使用 Git 退溯注解」）：挂在右半行号旁，宽度钉死 ——
   有注解的行和留空的行文字起点才一致。边界提交（历史截断处）再压暗一档。 */
.dsh-git-dblame{display:inline-block;width:158px;margin-left:8px;white-space:pre;overflow:hidden;text-overflow:ellipsis;vertical-align:top;color:var(--dsw-alias-label-secondary);opacity:.85;-webkit-user-select:none;user-select:none}
.dsh-git-dblame-b{opacity:.5}
/* 空白可视化（行号菜单「显示空格」）：字形用 ::after 覆盖在原字符上 —— span 里
   放的还是原字符（空格/制表符本身），复制到的与补丁一字不差，只是看起来是中点/箭头。 */
.dsh-git-wsp{position:relative}
.dsh-git-wsp::after{position:absolute;left:0;top:0;pointer-events:none;color:var(--dsw-alias-label-secondary);opacity:.45}
.dsh-git-wsp-sp::after{content:'·'}
.dsh-git-wsp-tab::after{content:'→'}
/* 缩进参考线（行号菜单「显示缩进参考线」）：前导空白按缩进单位切段，段左缘画线
   （第 0 列不画）。border-left 会让该段右移 1px —— 显示层的 HairLine 偏移，可接受。 */
.dsh-git-dguide-line{border-left:1px solid rgba(128,128,128,.28)}
/* 未更改片段的折叠条（行号菜单「收起未更改的片段」）：整行一格，按钮占满，
   18px 行高与补丁行同拍 —— 虚拟窗口的整数行高算术不被它破坏。 */
.dsh-git-dl-fold{background:var(--dsw-alias-bg-layer-2)}
.dsh-git-dfold{display:block;width:100%;text-align:left;background:none;border:0;margin:0;padding:0 0 0 8px;font:inherit;line-height:18px;color:var(--dsw-alias-brand-primary);cursor:pointer;white-space:pre;-webkit-user-select:none;user-select:none}
.dsh-git-dfold:hover{background:rgba(128,128,128,.12)}
/* 自动换行（行号菜单「自动换行」）：pre→pre-wrap，长词可断（无空格的长串也要折），
   行高交给内容自适应 —— table-row 的 height:18px 本来就是最小高度，内容长高它跟着长，
   虚拟窗口在换行档整体让位（PatchBody 全量渲染），不再按 18px 整数倍算窗口。 */
.dsh-git-dtable-wrap .dsh-git-dhalf,.dsh-git-dtable-wrap .dsh-git-dfull{white-space:pre-wrap;word-break:break-all}
/* 折行档的 wrap 容器退回 100% 宽（基类的 max-content 是横向滚动档专用）：容器不
   限宽的话 pre-wrap 折不起来 —— 容器永远和最长行一样宽。 */
.dsh-git-diffwrap-wrap{width:100%;min-width:100%}
/* 头部的回车符开关：框是 stageBox 那只，文案跟在后面，点文案也翻。 */
.dsh-git-diffcr{display:inline-flex;align-items:center;gap:1px;flex:none;font-size:11px;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap;-webkit-user-select:none;user-select:none}
/* ── 按行暂存（55-diff.js 的行选择模式）──
   头部的模式开关与计数同回车符那一组同一个手势；行首的框占一个固定 14px 的槽，
   上下文行留空槽 —— 有框和没框的行文字起点因此对齐（与行号沟同一个理由：对齐
   靠的是固定宽度，不是每行各自碰巧一样宽）。 */
.dsh-git-diffpick{display:inline-flex;align-items:center;gap:1px;flex:none;font-size:11px;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap;-webkit-user-select:none;user-select:none}
.dsh-git-diffpickcount{flex:none;font-size:11px;color:var(--dsw-alias-brand-primary);white-space:nowrap}
/* 行选择这一簇：开关 + 已选计数 + 两个方向按钮。簇内 4px、簇外左侧一条 1px 分隔线
   —— 与文件级的「暂存 / 取消暂存」分开，读者一眼知道哪个按钮对哪一层。整簇是一个
   flex 项：头部窄到放不下时它整体换到第二行，路径与增删数留在第一行。 */
.dsh-git-diffpickbar{display:inline-flex;align-items:center;gap:4px;flex:none;padding-left:8px;border-left:1px solid var(--dsw-alias-border-l1)}
/* 「这个文件不能按行」的那句话：长句收成一个省略号，全文在 title 里 —— 头部这一排
   已经够挤，不能让它把路径挤没。 */
.dsh-git-diffwhy{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsh-git-dpick{display:inline-block;width:14px;flex:none;text-align:center;-webkit-user-select:none;user-select:none}
/* ── 一页看全部差异（55b-diffall.js）──
   整页一个滚动条：正文是唯一的滚动容器，每组的补丁自己按内容长高（PatchBody 的
   节点没有高度约束时就是全量，虚拟窗口按「全部」对待）—— 组头 sticky 在滚动时
   还看得见是哪一段，这正是「一次摊平看」要的。组与组之间一条分隔线，取变更树分组
   的同一套观感。 */
.dsh-git-dallview{flex:1;display:flex;flex-direction:column;min-height:0;min-width:0}
.dsh-git-dallbody{flex:1;min-height:0;overflow:auto}
/* 组间那条线用 border-l2（l1 在深色主题里淡到和间距分不出来）：一屏几十组时，
   线是「一组到哪儿结束」的唯一凭据。 */
.dsh-git-dagroup{display:block;border-bottom:1px solid var(--dsw-alias-border-l2)}
.dsh-git-dah{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:6px;padding:3px 8px;background:var(--dsw-alias-bg-layer-2);border-bottom:1px solid var(--dsw-alias-border-l1);font-size:11px;cursor:pointer;-webkit-user-select:none;user-select:none}
.dsh-git-dah:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-dacaret{flex:none;width:10px;color:var(--dsw-alias-label-secondary)}
.dsh-git-dapath{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--dsw-alias-label-primary)}
.dsh-git-dapath:hover{text-decoration:underline}
.dsh-git-dasec{flex:none;font-size:10px;color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l1);border-radius:4px;padding:0 4px;white-space:nowrap}
.dsh-git-danote{padding:4px 10px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsh-git-dafoot{padding:6px 10px;font-size:11px;color:var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-bg-layer-2);border-top:1px solid var(--dsw-alias-border-l1)}

/* ── 仓库切换列表 ──
    一个工作区里嵌着多个仓库时，左栏分支树和变更页各有一列这样的行。它刻意不用
    dsh-git-trow 那套类名：树行带着折叠、树选中和一串跟着类名走的断言，仓库行是
    另一类控件 —— 不折叠、不属于哪棵树，被当成树行数进去只会搅浑两边。

    整块是一个 inset 容器：仓库行和下面分支树的行原来是同一种平铺行（同高、同字
    号、直接铺在侧栏底上），读者分不出「上面在切仓库、下面在看分支」。浅底 + 描边
    + 圆角 + 与树之间的留白把两块隔开；行里再小一号字号、每行一个仓库图标，不读
    字也认得出哪块是哪块。 */
.dsh-git-repo-box{flex:none;margin:6px 6px 10px;padding:2px 3px 5px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}
/* 标题行同时是折叠开关，也是折叠后唯一剩下的一行：加重的字重 + 常规色 —— 原来那
   行是次级色的小号大写，读起来像树的分组标题而不是一块的题目。 */
.dsh-git-repo-head{display:flex;align-items:center;gap:5px;min-height:20px;padding:3px 5px;border-radius:5px;color:var(--dsw-alias-label-primary);font-size:11px;font-weight:600;cursor:pointer;white-space:nowrap;-webkit-user-select:none;user-select:none}
.dsh-git-repo-head:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-repo-head-ico{display:inline-flex;flex:none;color:var(--dsw-alias-label-secondary)}
.dsh-git-repo-head-name{flex:none}
.dsh-git-repo-caret{display:inline-flex;flex:none;color:var(--dsw-alias-label-secondary)}
.dsh-git-repo-caret-off{transform:rotate(-90deg)}
/* 折叠后当前生效仓库要还看得见：● 和仓库行里同一个记号（品牌色圆点 = 生效仓库）。 */
.dsh-git-repo-now{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--dsw-alias-brand-primary);font-weight:600}
.dsh-git-repo-note{margin-left:auto;flex:none;font-size:10px;color:var(--dsw-alias-label-secondary)}
/* 标题行上那枚「隐藏 M」（24-repos.js v0.4.0）：与 .dsh-git-repo-note 同一族（压暗、
   小一号），但**不**抢 auto 外边距 —— 它要贴在「仓库 N」后面说话（N 是可见仓库数，
   这枚说还有几个被藏起来了），不是推到行尾的辅助状态。 */
.dsh-git-repo-hid{flex:none;margin-left:2px;font-size:10px;color:var(--dsw-alias-label-secondary);cursor:inherit}
/* 行比树行更紧凑（min-height 20px、11px 字号）：块本身的密度和树不同，也是区分
   的一部分。 */
.dsh-git-repo-row{display:flex;align-items:center;gap:5px;min-height:20px;padding:1px 5px;border-radius:5px;font-size:11px;cursor:pointer;white-space:nowrap;-webkit-user-select:none;user-select:none}
/* 容器底是 bg-layer-2，悬停/选中就得再亮一档 —— 和头部工具条上的按钮同一个搭配。 */
.dsh-git-repo-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-repo-mark{flex:none;width:9px;font-size:9px;text-align:center;color:var(--dsw-alias-brand-primary)}
/* 每行一个小仓库图标（60-icons.js 的 repo 立方）：分支行的行首是折叠箭头，仓库行
   的行首是这个盒子。固定宽度，「全部」那行空着占位，名字仍对齐成一列。 */
.dsh-git-repo-glyph{display:inline-flex;align-items:center;justify-content:center;flex:none;width:13px;height:13px;color:var(--dsw-alias-label-secondary)}
/* 名字可收缩：同名仓库补了父目录（c/d）之后标签会变长，行不能被它撑爆 —— dim 和
   × 是 flex:none，让出来的只能是名字自己（省略号在名字上）。 */
.dsh-git-repo-name{flex:0 1 auto;overflow:hidden;text-overflow:ellipsis;min-width:0}
.dsh-git-repo-dim{flex:none;margin-left:auto;padding-right:4px;color:var(--dsw-alias-label-secondary);font-size:10px}
/* 生效仓库：名字加粗、左缘一道品牌色竖线 —— 和分支树里「筛选范围」那一格同一个
   读法（dsh-git-trow-scope），见过一次就不用再学。图标跟着上品牌色：● + 竖线 + 图
   标一起说「就是这一行」。 */
.dsh-git-repo-cur{box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}
.dsh-git-repo-cur .dsh-git-repo-name{font-weight:600;color:var(--dsw-alias-brand-primary)}
.dsh-git-repo-cur .dsh-git-repo-glyph{color:var(--dsw-alias-brand-primary)}
/* Ctrl+单击挑中的仓库 */
.dsh-git-repo-sel{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-repo-sel:hover{background:var(--dsw-alias-interactive-bg-hover)}
/* 手动登记过、目录已经不在的那行：留得住也删得掉，但看得出它失效了 */
.dsh-git-repo-gone{opacity:.55}
.dsh-git-repo-x{flex:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;padding:0 2px;border-radius:3px;cursor:pointer}
.dsh-git-repo-x:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
/* 仓库行的「wt」小标（24-repos.js，.git 是文件的仓库根）：描边空签、压暗一档 ——
   与 git 忽略项扫描的「链接」徽标（.dsh-git-ign-tag-link）同一读法，字号再小一号，
   它只是个提醒，不能和行名抢眼。 */
.dsh-git-repo-wt{flex:none;padding:0 3px;border-radius:3px;border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font-size:9px;line-height:13px;cursor:default}
/* 动作行：仓库块的「＋ 添加目录」（24-repos.js）与 worktree 块的「＋ 新建 worktree」
    （25-worktree.js v1.3）同一条声明 —— 两个块的动作行长得分毫不差才读起来是一族；
    worktree 那行另起 dsh-git-wt-add 类名，不混进仓库块测试按个数认的那批账。 */
.dsh-git-repo-add,.dsh-git-wt-add{display:flex;align-items:center;gap:5px;margin-top:2px;min-height:20px;padding:1px 5px;border-radius:5px;font-size:11px;cursor:pointer;white-space:nowrap}
.dsh-git-repo-add:hover,.dsh-git-wt-add:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-repo-addrow{display:flex;gap:4px;padding:2px 5px}
.dsh-git-repo-input{flex:1;min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:4px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;padding:2px 4px;outline:none}
.dsh-git-repo-input:focus{border-color:var(--dsw-alias-brand-primary)}
.dsh-git-repo-ok{flex:none}
.dsh-git-repo-problem{padding:2px 6px 3px;font-size:10px;line-height:14px;color:var(--dsw-alias-state-error-primary)}
/* 组头（24-repos.js 的分组渲染）：压暗小字 + 文件夹图标 + 目录短名 —— 登记了
   「含仓库目录」就出现（没登记目录且只有一组时整个平铺，一行组头都没有）。行首
   空着 mark 列，名字和仓库行对齐成一列；行不是控件，不给 hover 底色也不给手型。
   登记目录的组头带一枚 ×（复用 .dsh-git-repo-x），它是持久登记项，就地可移除；
   目录一个仓库都没扫到时组头照画，登记项才始终可见、可移除。 */
.dsh-git-repo-ghead{display:flex;align-items:center;gap:5px;margin-top:4px;min-height:18px;padding:1px 5px;font-size:10px;font-weight:600;color:var(--dsw-alias-label-secondary);white-space:nowrap;-webkit-user-select:none;user-select:none}
.dsh-git-repo-ghead .dsh-git-repo-glyph{width:12px;height:12px}
.dsh-git-repo-gname{flex:0 1 auto;overflow:hidden;text-overflow:ellipsis;min-width:0}
/* 登记目录组没扫到仓库时的占位行（24-repos.js 的 groupEmptyEl）：组头底下的压暗
   说明行 —— 不是仓库行，不可点也不给手型/hover，没有 ×（移除登记走组头）；行高、
   字号与缩进对齐仓库行，压暗程度与失效行 .dsh-git-repo-gone 同一档。 */
.dsh-git-repo-gempty{display:flex;align-items:center;gap:5px;min-height:20px;padding:1px 5px;border-radius:5px;font-size:11px;color:var(--dsw-alias-label-secondary);opacity:.55;white-space:nowrap}
/* 「未检测到仓库」的说明页下面挂的那份仓库清单：RepoSetup 自己是可滚动的整页，
   清单跟在它下面同页滚动，一条细线隔开。 */
.dsh-git-setupwrap{flex:1;display:flex;flex-direction:column;min-height:0;overflow:auto}
.dsh-git-setupwrap .dsh-git-setup{flex:none;overflow:visible}
.dsh-git-setup-repos{padding:0 20px 16px;border-top:1px solid var(--dsw-alias-border-l1)}
/* 变更页左侧那列仓库侧栏：宽度对着分支树那栏（208px）收窄一点 —— 变更树本身还有
   一列目录缩进要放。容器（.dsh-git-repo-box）自带的外边距在这里同样成立。 */
.dsh-git-reposide{width:168px;flex:none;overflow:auto;padding:2px 0 6px;border-right:1px solid var(--dsw-alias-border-l1)}
/* 按仓库分组的组头：左栏分支树（多选时）和变更树（多选时）共用。点它就是「只看
   这个仓库」，所以它是可点的，但样式是标题 —— 组里那些行才是内容。行首是和切换
   器同一个仓库图标：两处的「同一个仓库」长得也一样。 */
.dsh-git-rgroup{display:flex;align-items:center;gap:5px;margin-top:4px;padding:3px 6px;border-radius:4px;font-weight:600;cursor:pointer;white-space:nowrap}
.dsh-git-rgroup:hover{background:var(--dsw-alias-bg-layer-2)}
.dsh-git-rgroup .dsh-git-repo-dim{margin-left:0;padding-left:4px}

/* ── 工作树块（25-worktree.js，历史页左栏、仓库块正下方）──
    视觉与仓库块同族的实现方式：容器、标题行、行、灰行这四条与 .dsh-git-repo-box
    / -head / -row / -gone **共用同一组声明**（分组选择器），观感逐像素一致；类名
    却另起 dsh-git-wt- 前缀 —— 仓库块的行数是测试按个数认的（gp44 数 repo-box /
    repo-row），工作树块混进同一批类名就会把那些账搅乱。行内的小记号（●、图标、
    三角、↑↓）直接复用没人按个数认的类。 */
.dsh-git-repo-box,.dsh-git-wt-box,.dsh-git-wtree-group{flex:none;margin:6px 6px 10px;padding:2px 3px 5px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}
.dsh-git-repo-head,.dsh-git-wt-head{display:flex;align-items:center;gap:5px;min-height:20px;padding:3px 5px;border-radius:5px;color:var(--dsw-alias-label-primary);font-size:11px;font-weight:600;cursor:pointer;white-space:nowrap;-webkit-user-select:none;user-select:none}
.dsh-git-repo-head:hover,.dsh-git-wt-head:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-repo-row,.dsh-git-wt-row,.dsh-git-wtree-row{display:flex;align-items:center;gap:5px;min-height:20px;padding:1px 5px;border-radius:5px;font-size:11px;cursor:pointer;white-space:nowrap;-webkit-user-select:none;user-select:none}
.dsh-git-repo-row:hover,.dsh-git-wt-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-repo-gone,.dsh-git-wt-gone,.dsh-git-wtree-gone{opacity:.55}
/* 行尾右侧的一簇（↑↓ 徽章、⚠、🔒）：贴右缘、不抢名字的宽度 —— 名字那格是 flex
    收缩的第一顺位，徽章数字再多也只是挤名字的省略号，不把行撑爆。 */
.dsh-git-wt-right{margin-left:auto;display:inline-flex;align-items:center;gap:4px;flex:none}
/* ⚠（目录已丢失）与 🔒（已锁定）这两个行尾小记号：本版没有 prune / 解锁的动作，
    它们只是「这条有状况」的眼标，详情全在行 tooltip 里，所以压一点透明度。 */
.dsh-git-wt-mark{flex:none;font-size:9px;line-height:1;opacity:.85}
/* worktree 块的「主目录」行（25-worktree.js v1.2）：块头正下方的一行身份说明。
   刻意不叫 dsh-git-wt-row —— 那个类名是测试按清单行认的（gp57/gp60 数个数），
   这一行说的是目录身份不是清单行；左缩进对齐行名的 18px，读起来是头行的从属。 */
.dsh-git-wt-mainrow{display:flex;align-items:center;gap:5px;min-height:20px;padding:1px 5px 1px 18px;font-size:11px;white-space:nowrap;-webkit-user-select:none;user-select:none}
.dsh-git-wt-mainrow .dsh-git-tsub{flex:none}
.dsh-git-wt-main-act{flex:none;border:1px solid var(--dsw-alias-border-l1);border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:10px;line-height:14px;padding:0 5px;cursor:pointer}
.dsh-git-wt-main-act:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
/* worktree 块的「快速创建」表单（25-worktree.js v1.3，块底「＋ 新建 worktree」展开的
    内联表单）：一列窄行，缩进对齐「主目录」行的 18px。输入复用仓库块登记行的
    dsh-git-repo-input、按钮复用 dsh-git-btn —— 同一个侧栏同一个观感（56-setup.js 的
    配置行那套 set-row/set-label 是 170px 标签的宽版，塞不进侧栏）；其余全是
    dsh-git-wt-form 前缀的新类，与 dsh-git-wt-row（gp57/gp60 按清单行认个数的那批）
    彻底无关。错误行与仓库块的问题行同一格红字小字。 */
.dsh-git-wt-form{display:flex;flex-direction:column;align-items:stretch;gap:4px;padding:4px 5px 2px 18px}
.dsh-git-wt-form-row{display:flex;align-items:center;gap:4px;min-width:0}
.dsh-git-wt-form-label{flex:none;width:34px;font-size:10px;color:var(--dsw-alias-label-secondary)}
.dsh-git-wt-form-row .dsh-git-repo-input{flex:1;min-width:0}
.dsh-git-wt-form-modes{display:flex;flex-wrap:wrap;gap:2px 8px}
.dsh-git-wt-form-modes label{display:inline-flex;align-items:center;gap:3px;font-size:10px;color:var(--dsw-alias-label-primary);cursor:pointer;white-space:nowrap}
.dsh-git-wt-form-check{display:flex;align-items:center;gap:4px;font-size:10px;color:var(--dsw-alias-label-primary);cursor:pointer}
.dsh-git-wt-form-error{font-size:10px;line-height:14px;color:var(--dsw-alias-state-error-primary)}
.dsh-git-wt-form-btns{display:flex;justify-content:flex-end;gap:4px}
/* worktree 块的「…」触发器（25-worktree.js v1.4，块头行右端）：读法对齐块头一族的
    幽灵小键（.dsh-git-repo-x 同款：无边框透明底、悬停换底色与字色），margin-left:auto
    把它钉在行右端 —— 块头行的其它格子（● 当前、读取状态）都挤在左边，它一个独占
    右缘。类名另起 dsh-git-wt- 前缀，不进 repo-box / repo-row 那两本测试按个数认的
    账（25-worktree.js 顶部注释同一句话）。 */
.dsh-git-wt-more{flex:none;margin-left:auto;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;padding:1px 4px;border-radius:4px;cursor:pointer}
.dsh-git-wt-more:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
/* 清除结果的块内辅助信息格（25-worktree.js v1.4）：清除的成败不上面板顶部横幅
    （worktree 块辅助信息的格调，与「读取失败」灰行同一落点），就写在这格里 ——
    红/绿两色（语义 token），白字可折行（一键清除的失败汇总一行一条），点一下收起。 */
.dsh-git-wt-note,.dsh-git-repo-msg{margin:3px 5px 0;padding:2px 6px;border-radius:4px;font-size:10px;line-height:14px;white-space:pre-line;cursor:pointer}
.dsh-git-wt-note-ok,.dsh-git-repo-msg-ok{color:var(--dsw-alias-state-success-primary)}
.dsh-git-wt-note-bad,.dsh-git-repo-msg-bad{color:var(--dsw-alias-state-error-primary)}
/* worktree 行右键菜单底部那一行「这次执行目录是 <完整路径>」（25-worktree.js v1.5）：
    压暗小字、单行省略号（路径可能很长，全名在 title 里）—— 同一仓库的几个工作区
    长得像，动手前最后看到的是路径而不是分支名。 */
.dsh-git-wt-path,.dsh-git-repo-path{max-width:288px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* ── worktree 行右键「切换分支…」的分支切换器浮层（25-worktree.js v1.5）──
    光标锚定（left/top 由 js 按 ctxMenuPos 同一套换算写进来），里面就是面板那只
    切换器本体：外观整套借 .dsh-git-switch（圆角 10 / layer-1 / elevation-soft），
    只把定位从 absolute 换成 fixed（光标锚的浮层没有定位祖先可依），宽度跟内容走并
    钳在 92vw —— 手边这一档是「右键一开就能搜」，不是面板里那只 456px 起的大卡。 */
.dsh-git-wt-picker,.dsh-git-repo-picker{position:fixed;z-index:46;min-width:min(320px,calc(100vw - 16px));width:max-content;max-width:min(92vw,460px)}
/* 切换器里「已被别的工作区占着」的本地分支行（70-branchpicker.js 的 props.occupied）：
    压暗 + 行尾小字说占用目录；点它不发请求（把原因说在卡上），所以光标也不必是
    手型 —— 压暗而不隐藏：读者要能看见「这条分支在，但现在切不过去」。 */
.dsh-git-bs-row-off{opacity:.5}
.dsh-git-bs-row-off:hover{background:transparent}
.dsh-git-bs-taken{font-size:10px;color:var(--dsw-alias-state-warn-primary)}

/* ── 工作树页签（26-wtreepane.js，每仓库一组的 worktree 全景）──
    观感与仓库块 / worktree 块同族的实现方式与那两块相同：组容器、行、灰行与
    .dsh-git-repo-box / -row / -gone 共用同一组声明（上面那几条分组选择器里已把
    dsh-git-wtree-group / -row / -gone 并进去）；结构类名却全部另起 dsh-git-wtree-
    前缀 —— dsh-git-repo-row / dsh-git-wt-row 的个数是测试按个数认的（gp44 /
    gp57 / gp60），这一页的行一个都不混进那批账。行内小记号（●、图标格、两段式
    名字、↑↓ 徽章）仍复用没人按个数认的小类，25-worktree.js 的同一条先例。 */
.dsh-git-wtree{flex:1;display:flex;flex-direction:column;min-height:0}
.dsh-git-wtree-intro{flex:none;display:flex;align-items:center;gap:8px;padding:5px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);font-size:10px;line-height:14px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-git-wtree-refreshing{flex:none}
.dsh-git-wtree-list{flex:1;min-height:0;overflow:auto;padding:6px 8px 10px}
.dsh-git-wtree-group{margin:0 0 8px}
.dsh-git-wtree-ghead{display:flex;align-items:center;gap:5px;margin-top:4px;min-height:18px;padding:1px 5px;border-radius:5px;font-size:10px;font-weight:600;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap;-webkit-user-select:none;user-select:none}
.dsh-git-wtree-ghead:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-wtree-ghead .dsh-git-repo-glyph{width:12px;height:12px}
.dsh-git-wtree-gname{flex:0 1 auto;overflow:hidden;text-overflow:ellipsis;min-width:0}
.dsh-git-wtree-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-wtree-dead{cursor:default}
/* 生效仓库所在行：高亮底色 + 左缘一道品牌色竖条 —— 与仓库行「当前」的读法同族
    （dsh-git-repo-cur 的 inset 影），● 徽标由行内那只 dsh-git-repo-mark 画。 */
.dsh-git-wtree-hit,.dsh-git-wtree-hit:hover{background:var(--dsw-alias-interactive-bg-hover);box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}
/* 主目录行的「当前」徽标：一枚描边小药丸（dsh-git-repo-wt 同一副长相，字换品牌色
    —— 它说的是「这是主工作区」，与灰色的 wt 小标一望即分）。 */
.dsh-git-wtree-now{flex:none;padding:0 4px;border-radius:3px;border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-brand-primary);font-size:9px;line-height:13px;white-space:nowrap;cursor:default}
/* 路径列：贴名字右侧、右对齐、超长省略 —— 全路径在行 tooltip 里（与仓库块 /
    worktree 块同一惯例：行上短名，悬停给全路径）。flex:1 让它吃掉行尾徽章之前的
    所有空档，短路径时徽章仍然贴右缘。 */
.dsh-git-wtree-path{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;color:var(--dsw-alias-label-secondary);font-size:10px}
.dsh-git-wtree-right{display:inline-flex;align-items:center;gap:4px;flex:none}
/* 失败组的灰说明行（该组退化为带原因的灰组）：缩进对齐行名（18px 是 caret+图标
    两格的宽），压暗程度与失效行同一档 —— 它说「为什么读不出来」，不是清单行。 */
.dsh-git-wtree-gnote{display:flex;align-items:center;min-height:20px;padding:1px 5px 1px 22px;border-radius:5px;font-size:10px;color:var(--dsw-alias-label-secondary);opacity:.55;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

/* ── 差异页右列：这批修改的来源文件列表 ──
   补丁区 flex:1、右列固定 240px。右列的行复用树行那套类名（dsh-git-trow），
   悬停/选中/省略号因此和别处的树一个读法；min-width:0 是给补丁区的 —— 行方向
   的 flex 里默认 min-width:auto，一条 200 字的补丁行会把整块撑到列外而不是在
   自己的滚动容器里横滚。 */
.dsh-git-diffsplit{flex:1;display:flex;min-height:0;min-width:0}
.dsh-git-diffsplit>.dsh-git-diffbody,.dsh-git-diffsplit>.dsh-git-pane{flex:1;min-width:0}
.dsh-git-diffsplit .dsh-git-diffsec-wrap{min-width:0}
.dsh-git-diffrail{width:240px;flex:none;display:flex;flex-direction:column;min-height:0;border-left:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.dsh-git-diffrail-head{flex:none;padding:4px 8px;font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-git-diffrail-list{flex:1;min-height:0;overflow:auto;padding:4px 0}
/* 变更右列行尾的 暂存/未跟踪 标记：右对齐、小一号，不与路径抢地方（名字那格
   才是要读的）。 */
.dsh-git-diffrail-mark{flex:none;margin-left:auto;padding:0 5px;color:var(--dsw-alias-label-secondary);font-size:10px;line-height:15px}

/* ── 命令页（57-cmdlog.js）：这个 git 面板自己执行过的 git 命令 ── */
.dsh-git-cmd{flex:1;display:flex;flex-direction:column;min-height:0}
.dsh-git-cmdbar{flex:none;display:flex;align-items:center;gap:8px;padding:5px 8px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
.dsh-git-cmdfilter{flex:1 1 auto;min-width:80px;border:1px solid var(--dsw-alias-border-l1);border-radius:5px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;padding:2px 6px;outline:none}
.dsh-git-cmdfilter:focus{border-color:var(--dsw-alias-brand-primary)}
.dsh-git-cmdfilter::placeholder{color:var(--dsw-alias-label-secondary)}
/* 类型筛子（全部 / 变更 / 读取）：与过滤框同一排、同一样式家族；宽度跟内容走，
   不给它抢过滤框的地方。 */
.dsh-git-cmdkindsel{flex:none;border:1px solid var(--dsw-alias-border-l1);border-radius:5px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;padding:2px 4px;outline:none;cursor:pointer}
.dsh-git-cmdkindsel:focus{border-color:var(--dsw-alias-brand-primary)}
.dsh-git-cmdlist{flex:1;min-height:0;overflow:auto;padding:4px 0}
.dsh-git-cmdline{display:flex;align-items:center;gap:8px;padding:2px 8px;cursor:pointer;white-space:nowrap;-webkit-user-select:none;user-select:none}
.dsh-git-cmdline:hover{background:var(--dsw-alias-bg-layer-2)}
/* 表头（57-cmdlog.js 只在有数据行时渲染）：吸顶的列名标注。sticky 的 top 用
   -4px 抵消列表容器 4px 的 padding-top —— 不抵的话，滚动时行会从表头上沿那条
   padding 缝里透出来。背景必须不透明（与工具条同用 bg-layer-2），行从底下穿过
   才不会与列名叠印；观感对齐 .dsh-git-diffrail-head：小一号、次级色、字距、
   下边框。时间/耗时两格不在这里重复声明宽度 —— 直接复用数据行的格类，纵向
   对齐由同一个类保证。表头不是行：没有指针、没有悬停、不可选中，点它不发生
   任何事。来源格贴最右，与数据行行尾的来源徽标对齐。 */
.dsh-git-cmdhead{position:sticky;top:-4px;z-index:1;display:flex;align-items:center;gap:8px;padding:4px 8px;font-size:10px;letter-spacing:.04em;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border-bottom:1px solid var(--dsw-alias-border-l1);-webkit-user-select:none;user-select:none}
.dsh-git-cmdheadcmd{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
.dsh-git-cmdheaddesc{flex:0 1 auto}
.dsh-git-cmdheadsrc{flex:none;margin-left:auto}
/* 100px 放得下最长的 YYYY-MM-DD HH:mm（10px 的表格数字），今天的那种短格式
   留白 —— 列对齐了，扫一眼就是时间轴。 */
.dsh-git-cmdtime{flex:none;width:100px;font-size:10px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
/* 类型列：固定 36px（「变更 / 读取」两个汉字放得下），徽标本身带一圈边框，窄面板
   上也不跟命令文本抢地方。变更用品牌色（这一行动过仓库），读取用次级色 —— 一眼
   扫下去，动过仓库的那几行先跳出来。 */
.dsh-git-cmdkindhead{flex:none;width:36px;text-align:center}
.dsh-git-cmdkind{flex:none;width:36px;box-sizing:border-box;text-align:center;font-size:10px;line-height:15px;border:1px solid currentColor;border-radius:3px}
.dsh-git-cmdkind-change{color:var(--dsw-alias-brand-primary)}
.dsh-git-cmdkind-read{color:var(--dsw-alias-label-secondary)}
/* 耗时列紧跟类型列：固定最小宽（「运行中」三个字也放得下）加表格数字，一列耗时
   才对得齐；flex:none，命令文本那格自带 min-width:0 先收缩 —— 窄面板先挤命令
   文本，耗时格不破版。 */
.dsh-git-cmddur{flex:none;min-width:48px;text-align:right;font-size:10px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dsh-git-cmdtext{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}
.dsh-git-cmdesc{flex:0 1 auto;max-width:32%;overflow:hidden;text-overflow:ellipsis;color:var(--dsw-alias-label-secondary);font-size:11px}
.dsh-git-cmdfail{flex:none;color:var(--dsh-alias-state-error-primary);font-size:10px;font-weight:600}
.dsh-git-cmdsrc{flex:none;color:var(--dsw-alias-label-secondary);font-size:10px}
/* 「面板」徽标：来源只有这一种（77-cmdrec.js 记的面板执行），照样画 —— 它和表头
   的「来源」配对。给一点边框，免得和旁边的退出码/运行中标记混成一片。运行中标记
   （…）同色，结束时由推送换成真退出码。 */
.dsh-git-cmdpanel{padding:0 4px;border:1px solid var(--dsw-alias-border-l1);border-radius:3px}
.dsh-git-cmdrun{flex:none;color:var(--dsw-alias-label-secondary);font-size:10px;font-weight:600}
.dsh-git-cmdopen{display:flex;align-items:flex-start;gap:8px;margin:0 8px 4px;padding:6px;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-left:2px solid var(--dsw-alias-border-l2);border-radius:4px}
.dsh-git-cmdpre{flex:1;min-width:0;margin:0;white-space:pre-wrap;word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:16px}
.dsh-git-cmdnote{flex:none;padding-top:5px;font-size:10px;color:var(--dsw-alias-label-secondary)}
.dsh-git-cmdtrunc{flex:none;font-size:10px;color:var(--dsw-alias-state-warn-primary)}

/* ── ⚡：提交历史工具条右端那个下拉按钮与它的浮层（78-actions.js）──
    按钮的样子照 .dsh-git-tool 画（同尺寸、同圆角、同悬停），类名刻意分开：那个类
    说的是「作用于选中提交的工具」，这个是「打开一个菜单」。 */
.dsh-git-acts{position:relative;display:inline-flex;gap:3px;flex:none}
.dsh-git-acts-btn{display:inline-flex;align-items:center;justify-content:center;gap:3px;width:26px;height:26px;padding:0;border:1px solid transparent;border-radius:5px;background:0 0;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:12px;line-height:16px;cursor:pointer;flex:none}
.dsh-git-acts-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-acts-btn:disabled{opacity:.4;cursor:default}
.dsh-git-acts-btn-on{background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-border-l1)}
/* 浮层挂在 .dsh-git-acts 那一格（position:relative），右对齐按钮、向下展开 —— 工具条
    在面板顶部，向下展开落在提交列表上面，z 高于列表。 */
.dsh-git-menu{position:absolute;top:calc(100% + 4px);right:0;z-index:45;min-width:230px;max-width:320px;padding:4px;display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft);color:var(--dsw-alias-label-primary);font-size:12px}
.dsh-git-menu-item{display:flex;align-items:center;gap:6px;width:100%;box-sizing:border-box;padding:5px 8px;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:16px;text-align:left;cursor:pointer}
.dsh-git-menu-item:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-menu-item:disabled{opacity:.45;cursor:default}
.dsh-git-menu-danger{color:var(--dsw-alias-state-error-primary)}
.dsh-git-menu-sep{flex:none;height:1px;margin:3px 6px;background:var(--dsw-alias-border-l1)}
.dsh-git-menu-dim{color:var(--dsw-alias-label-secondary);font-size:11px}
.dsh-git-menu-pad{padding:6px 8px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.dsh-git-menu-name{flex:none;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
/* 快捷命令那行：名字 + 代值预览各占一行 —— 一行塞下两条信息时预览先被挤没。 */
.dsh-git-menu-cmd{flex-direction:column;align-items:flex-start;gap:1px}
.dsh-git-menu-cmd .dsh-git-menu-dim{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* 右键菜单的二级子菜单（80-panel.js 的 MenuSub，分支行右键「推送」在用）：父项与
    子菜单包在同一个 relative 的格里，子菜单 absolute 挂父项右侧 —— 画法抄分支卡
    那批 dsh-git-bs-fly（-6px 的左探让父项与子菜单视觉上连成一片，同款观感）；
    悬停高亮与菜单项 hover 同一枚 interactive-bg-hover，开着的父项用 -on 保持住。
    越界收进视口从简：菜单本体在光标处开，一般离右缘有距离。 */
.dsh-git-menu-sub{position:relative;display:flex;flex-direction:column}
.dsh-git-menu-item-sub{flex:none}
.dsh-git-menu-item-on{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-menu-item-label{flex:none}
.dsh-git-menu-sub-caret{display:inline-flex;flex:none;margin-left:auto;color:var(--dsw-alias-label-secondary)}
.dsh-git-menu-fly{position:absolute;left:calc(100% - 6px);top:-4px;z-index:1;min-width:170px;padding:4px;display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft);color:var(--dsw-alias-label-primary);font-size:12px}

/* ── 文件行的「重命名…」浮层（80-panel.js 的 FileRenameBox）──
   与右键菜单同一族：position:fixed + 光标坐标，只是内容是一张能敲字的小卡片。
   position 写在 CSS 里、left/top 由 JS 递 inline（同 ContextMenu 的做法）；高度不固定，
   名字非法时多一行红字，卡片自己长高。宽度给死 300px：这一格要能放下「src/a/very-long-
   name.ts」这类路径提示，又不想比菜单宽太多。 */
.dsh-git-fbox{position:fixed;z-index:60;width:300px;box-sizing:border-box;display:flex;flex-direction:column;gap:6px;padding:9px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft);color:var(--dsw-alias-label-primary);font-size:12px}
.dsh-git-fbox-head{font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-git-fbox-err{font-size:11px;line-height:15px;color:var(--dsw-alias-state-error-primary);word-break:break-word}
.dsh-git-fbox-actions{display:flex;align-items:center;justify-content:flex-end;gap:6px}
/* ── 「选择目录」弹窗（24b-dirpicker.js 的 DirPicker）──
   与 .dsh-git-fbox（重命名卡片）同一族：position:fixed 的光标锚浮层，尺寸固定一档
   （380 宽、列表自己滚），因为它比一颗输入框大得多 —— 高度封顶 70vh，屏幕再矮也不会
   把底部的确认按钮顶出视口（JS 那边还会按视口钳一次坐标，见 dirPickerPos）。
   列表单独滚动：.dsh-git-side 那一层本来就是 overflow:auto，fixed 浮层不受它裁，
   但一份几百个子目录的列表必须自己滚，否则弹窗会长成一列。 */
.dsh-git-dirpick{position:fixed;z-index:70;width:380px;max-width:92vw;max-height:70vh;box-sizing:border-box;display:flex;flex-direction:column;gap:6px;padding:9px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft);color:var(--dsw-alias-label-primary);font-size:12px}
.dsh-git-dirpick-head{font-size:12px;font-weight:600;line-height:16px}
.dsh-git-dirpick-purpose{font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary)}
.dsh-git-dirpick-bar{display:flex;align-items:center;gap:6px;min-width:0}
.dsh-git-dirpick-path{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:4px;padding:2px 6px;box-sizing:border-box}
/* 顶栏面包屑（.dsh-git-dirpick-crumbs）：横向滚动而不是换行 —— 路径深一层就多一段，
   wrap 会把弹窗顶成两三行、把 380 宽里本就不多的列表高度挤掉；横向滚动始终只占
   一行（与旧的那条整串路径同一档高度）。每段自己限宽、尾部省略（保留可辨认的头），
   当前层加粗不可点 —— 颜色与「不可点」两件事一起说清「你在哪」。 */
.dsh-git-dirpick-crumbs{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:1px;overflow-x:auto;overflow-y:hidden;white-space:nowrap;padding:2px 4px;border:1px solid var(--dsw-alias-border-l1);border-radius:4px;background:var(--dsw-alias-bg-base);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:16px;box-sizing:border-box}
/* 这一格只有一行高（22px），默认横向滚动条会把路径文字挤扁 —— Chromium 下压成
   一条 5px 的细线（+5px，仍不到一行）；其余浏览器走默认滚动条，同样不会多出
   一整行。滚动量本身很小（路径也就多出几段）。 */
.dsh-git-dirpick-crumbs::-webkit-scrollbar{height:5px}
.dsh-git-dirpick-crumbs::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l1);border-radius:3px}
.dsh-git-dirpick-crumbs::-webkit-scrollbar-track{background:transparent}
.dsh-git-dirpick-crumb{flex:0 0 auto;min-width:0;max-width:112px;padding:0 2px;border:0;border-radius:3px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;box-sizing:border-box}
.dsh-git-dirpick-crumb:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-git-dirpick-crumb:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px}
/* 加载中所有段都 disabled（防连点），但「当前层」的外观只由 -on 决定：否则加载那
   几秒里整排都变成主色加粗，看不出自己在哪。 */
.dsh-git-dirpick-crumb:disabled{opacity:.45;cursor:default}
.dsh-git-dirpick-crumb-on,.dsh-git-dirpick-crumb-on:disabled{opacity:1;color:var(--dsw-alias-label-primary);font-weight:600;cursor:default}
.dsh-git-dirpick-sep{flex:none;font-size:10px;line-height:16px;color:var(--dsw-alias-label-secondary);opacity:.7}
.dsh-git-dirpick-list{flex:1 1 auto;min-height:72px;max-height:280px;overflow:auto;display:flex;flex-direction:column;gap:1px;padding:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-base)}
.dsh-git-dirpick-entry{display:flex;align-items:center;gap:6px;width:100%;box-sizing:border-box;padding:3px 6px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:16px;text-align:left;cursor:pointer}
.dsh-git-dirpick-entry:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-dirpick-entry:disabled{opacity:.45;cursor:default}
.dsh-git-dirpick-entry-ico{display:inline-flex;flex:none;color:var(--dsw-alias-label-secondary)}
.dsh-git-dirpick-entry-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-git-dirpick-empty{padding:6px 8px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.dsh-git-dirpick-err{padding:6px 8px;font-size:11px;line-height:15px;color:var(--dsw-alias-state-error-primary);word-break:break-word}
.dsh-git-dirpick-actions{display:flex;align-items:center;justify-content:flex-end;gap:6px}

/* Ctrl+点击挑进多选的提交行：左缘一道强调条 —— 选中行是整行底色，多选得在选中之外
    另有可区分的记号（两者可同时在一行上）。整行底色与 .dsh-git-crow-sel 同一个：
    只有一道左缘线的时候，多选里「除了最后点的那条」都看不出来被挑中了 —— 高密度
    列表里一条 2px 的线读不出选中感。hover 那条不是装饰：本条不带伪类、权重低过
    .dsh-git-crow:hover 的悬停色，不补同色的话鼠标一扫过多选行，底色就在选中色与
    悬停色之间跳一下（.dsh-git-crow-sel:hover 在本文件前部，同一条规矩的先例）。 */
.dsh-git-crow-multi{background:var(--dsw-alias-interactive-bg-hover);box-shadow:inset 2px 0 0 var(--dsw-alias-state-warn-primary)}
.dsh-git-crow-multi:hover{background:var(--dsw-alias-interactive-bg-hover)}

/* 成功条：与 .dsh-git-error 同一个提示位、同一个密度，绿色系、等宽（多半是命令输出）。 */
.dsh-git-oknote{flex:none;box-sizing:border-box;max-height:120px;overflow:auto;color:var(--dsw-alias-state-success-primary);background:var(--dsw-alias-bg-layer-2);border-bottom:1px solid var(--dsw-alias-border-l1);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}

/* ── 快捷命令的确认框与编辑器 ──
    面板里是覆盖层（盖住正文、居中一张卡片）；配置页的全局组里同一张卡片直接排在管理组下面。
    底板是半透明暗遮罩（rgba(0,0,0,.32)），不再是实色背景 —— 整块面板被盖成一张
    白纸（推送确认弹窗打开时连「现在推的是哪个仓库」都看不见，更别提拿身后的分支
    列表核对）就是实色底板干的。遮罩之下隐约看得见面板，弹窗本体 qc-box 保持实色
    —— 卡片与底板的层次由 box-shadow 与这道暗化一起撑。这一层是签出二选一、推送
    确认、reword 等多个框共用的同一块板，一并受益，属预期。 */
.dsh-git-qc-overlay{position:absolute;inset:0;z-index:50;display:flex;padding:14px;background:rgba(0,0,0,.32);overflow:auto}
.dsh-git-qc-box{margin:auto;width:min(620px,100%);max-height:100%;box-sizing:border-box;display:flex;flex-direction:column;gap:8px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft)}
.dsh-git-qc-head{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600}
.dsh-git-qc-x{display:inline-flex;align-items:center;justify-content:center;flex:none;margin-left:auto;width:18px;height:18px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:1;cursor:pointer}
.dsh-git-qc-x:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-git-qc-field{display:flex;flex-direction:column;gap:3px;font-size:11px}
.dsh-git-qc-k{color:var(--dsw-alias-label-secondary)}
.dsh-git-qc-hint{font-size:11px;color:var(--dsw-alias-label-secondary)}
/* 变量 chip：虚线药丸 + 等宽 —— 插进模板里的就是它身上写的这串字。 */
.dsh-git-qc-chips{display:flex;flex-wrap:wrap;gap:4px}
.dsh-git-qc-chip{border:1px dashed var(--dsw-alias-border-l1);border-radius:999px;padding:1px 7px;background:transparent;color:var(--dsw-alias-label-primary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:16px;cursor:pointer}
.dsh-git-qc-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-qc-vars{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-base)}
.dsh-git-qc-varrow{display:flex;gap:8px;font-size:11px;line-height:16px}
.dsh-git-qc-varname{flex:none;width:180px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
/* 行的声明与下面 qc 那三行共用同一组选择器（分组而不是复制，25-worktree.js 的
   wt-row 与 repo-box 同一条先例）—— 类名另起 dsh-git-wdm- 前缀：测试按类名认
   控件，目录映射的行与快捷命令的行各自可数。 */
.dsh-git-wdm-row,.dsh-git-qc-row{display:flex;align-items:center;gap:8px;padding:3px 0}
.dsh-git-qc-name{flex:none;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.dsh-git-qc-cmd{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsh-git-wdm-row .dsh-git-btn,.dsh-git-qc-row .dsh-git-btn{flex:none}
.dsh-git-wdm-from{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsh-git-wdm-to{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}
/* 命中标注（56-setup.js 说明页的目录映射清单）：这是清单里唯一要跳出压暗灰的一格
    —— 「面板这次就是按这条换算的」是读者找的答案，用品牌色小字把它顶出来；不换行
    不抢 from → to 的宽（flex:none），行放不下时从 from 那格借地方（它们 min-width:0）。 */
.dsh-git-wdm-hit{flex:none;font-size:11px;color:var(--dsw-alias-brand-primary)}
.dsh-git-qc-empty{padding:6px 2px;font-size:11px;line-height:18px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--dsw-alias-label-secondary)}
.dsh-git-qc-inrow{display:flex;align-items:center;gap:8px}
.dsh-git-qc-inhint{flex:none;width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsh-git-qc-inrow .dsh-git-input{flex:1 1 auto;width:auto}
/* 解析预览：等宽、pre-wrap、不截断 —— 读者确认的就是这一整条命令。 */
.dsh-git-qc-pre{max-height:180px;overflow:auto;padding:6px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-base);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:16px;white-space:pre-wrap;word-break:break-all}
.dsh-git-qc-actions{display:flex;align-items:center;gap:8px}

/* ── pull 的上游选择层（80-panel.js 覆盖层里挂 RemotePickList）──
    列表复用分支卡那套 dsh-git-bs-*；自身的 330px 上限在盒子里让位给 qc-box 的
    max-height —— 列表在盒内自己收缩。 */
.dsh-git-picklist{display:flex;flex-direction:column;min-height:0}
.dsh-git-qc-box .dsh-git-picklist{flex:0 1 auto}
.dsh-git-qc-box .dsh-git-picklist .dsh-git-bs-list{max-height:none;flex:0 1 auto;min-height:0}

/* ── 推送确认弹窗（80-panel.js 覆盖层里挂 PushConfirmBox）──
    提交行复用分支树那套 dsh-git-trow（行高、悬停反白同一个来处），行内四格的
    宽度口径照抄日志行（dsh-git-subject/-author/-date）：说明占满、作者与时间
    压暗收窄。清单在盒内自己滚，40vh 封顶 —— 提交再多弹窗也不顶出屏幕。「推送
    中…」的转圈复用 dsh-git-spin：tool 键那条 display:inline-block 挂在
    dsh-git-tool-run 底下，按钮这里不能整个 class 搬，给 qc-box 里的 spin 一条
    自己的 display（transform 对 inline 元素不生效，同 80-panel.js tool 里那条
    注释）。 */
.dsh-git-pushlist{flex:0 1 auto;min-height:0;overflow:auto;max-height:40vh;padding:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsh-alias-bg-base)}
.dsh-git-pushlist .dsh-git-trow{cursor:default}
.dsh-git-phash{flex:none;width:64px;overflow:hidden;text-overflow:ellipsis;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsh-git-psub{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
.dsh-git-pwho{flex:none;width:110px;overflow:hidden;text-overflow:ellipsis;color:var(--dsw-alias-label-secondary);font-size:11px}
.dsh-git-pwhen{flex:none;color:var(--dsw-alias-label-secondary);font-size:11px}
.dsh-git-qc-box .dsh-git-spin{display:inline-block}

/* ── 三方合并冲突界面（59-merge.js）：三栏只读 + 可编辑结果区 ──
    色块的口径与 55-diff 的加/删底色同一套做法：主题里没有「淡蓝/淡黄的一块」这
    种令牌，用固定 rgba（14% 上下在浅色和深色底上都读得出来）。四色各有其职：
    左（ours）蓝、右（theirs）黄、基线灰、结果区冲突块红 —— 三栏里哪侧改过、
    结果区里哪块还没解决，扫一眼颜色就能对上。 */
.dsh-git-mrg{flex:1;display:flex;flex-direction:column;min-height:0;min-width:0}
.dsh-git-mrg-head{display:flex;align-items:center;gap:6px;flex:none;padding:5px 8px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
.dsh-git-mrg-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.dsh-git-mrg-grow{flex:1 1 0;min-width:8px}
.dsh-git-mrg-count{flex:none;font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-git-mrg-tools{display:flex;align-items:center;gap:4px;flex-wrap:wrap;flex:none;padding:4px 8px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-git-mrg-panes{flex:1 1 50%;min-height:0;display:flex;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-git-mrg-pane{flex:1 1 0;min-width:0;display:flex;flex-direction:column;border-right:1px solid var(--dsw-alias-border-l1)}
.dsh-git-mrg-pane:last-child{border-right:0}
.dsh-git-mrg-panehead{flex:none;padding:3px 8px;font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border-bottom:1px solid var(--dsw-alias-border-l1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsh-git-mrg-rows{flex:1;min-height:0;overflow:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:18px}
.dsh-git-mrg-wrap{min-width:100%;width:max-content}
.dsh-git-mrg-lrow{display:flex;height:18px;white-space:pre}
.dsh-git-mrg-lno{flex:none;width:40px;padding-right:8px;text-align:right;color:var(--dsw-alias-label-secondary);opacity:.6;-webkit-user-select:none;user-select:none}
.dsh-git-mrg-ltext{flex:1;padding-right:10px}
.dsh-git-mrg-m-ours{background:rgba(74,125,207,.16)}
.dsh-git-mrg-m-theirs{background:rgba(214,160,34,.16)}
.dsh-git-mrg-m-base{background:rgba(128,128,142,.16)}
.dsh-git-mrg-emptyp{padding:10px;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:11px}
/* 结果区：textarea 是本体（中文输入法、选区、原生行为都归它），色块层垫在底下，
    按「行号 × 18px 行高 + 4px 内边距」定位、跟随滚动平移 —— 几何是算术，不逐行
    镜像 DOM。textarea 的 padding 与行高必须和这里完全一致，错 1px 色块就串行。 */
.dsh-git-mrg-editor{position:relative;flex:1 1 50%;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base)}
.dsh-git-mrg-layer{position:absolute;inset:0;overflow:hidden;pointer-events:none}
.dsh-git-mrg-band{position:absolute;left:0;width:100%}
.dsh-git-mrg-band-block{background:rgba(214,69,69,.10)}
.dsh-git-mrg-band-block-on{background:rgba(214,69,69,.24)}
.dsh-git-mrg-band-left{background:rgba(74,125,207,.10)}
.dsh-git-mrg-band-left-on{background:rgba(74,125,207,.26)}
.dsh-git-mrg-band-right{background:rgba(214,160,34,.10)}
.dsh-git-mrg-band-right-on{background:rgba(214,160,34,.26)}
.dsh-git-mrg-input{position:absolute;inset:0;box-sizing:border-box;border:0;outline:none;resize:none;background:transparent;color:var(--dsw-alias-label-primary);padding:4px 8px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:18px;white-space:pre;overflow:auto}
.dsh-git-mrg-input::selection{background:rgba(74,125,207,.35)}
.dsh-git-mrg-foot{flex:none;display:flex;align-items:center;gap:6px;padding:6px 8px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
.dsh-git-mrg-note{flex:none;padding:4px 10px;white-space:pre-wrap;cursor:pointer}
.dsh-git-mrg-confirm{width:min(460px,100%)}
/* 崩溃提示 toast（02-toast.js）：右上角定点层、可堆叠（新的在上）、5 秒自动收。
    压过一切常驻面（浮层 95、应用对话框 100+ 都不够它高——崩溃说明必须看得见）。
    堆栈详情悬停才展开：正文先说一句人话，想看的人自然会把手放上去。 */
.dsh-git-toasts{position:fixed;top:12px;right:12px;z-index:130;display:flex;flex-direction:column;align-items:flex-end;gap:8px;pointer-events:none;font-family:inherit}
.dsh-git-toast{pointer-events:auto;width:min(340px,calc(100vw - 24px));box-sizing:border-box;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-left:3px solid var(--dsw-alias-state-error-primary);border-radius:10px;background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft);color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px}
.dsh-git-toast-head{display:flex;align-items:center;gap:8px;margin-bottom:2px}
.dsh-git-toast-title{flex:1;min-width:0;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-git-toast-x{flex:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:13px;line-height:1}
.dsh-git-toast-x:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-git-toast-msg{color:var(--dsw-alias-label-secondary);word-break:break-word;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.dsh-git-toast:hover .dsh-git-toast-msg{-webkit-line-clamp:unset}
.dsh-git-toast-stack{display:none;margin:6px 0 0;padding:6px;max-height:180px;overflow:auto;border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:16px;white-space:pre-wrap;word-break:break-all}
.dsh-git-toast:hover .dsh-git-toast-stack{display:block}
/* GitHub Actions 页签（71-gh-pane.js）：顶部一行（⟳ + 授权/配额说明）、过滤 chips、
    runs 列表行与状态徽标、设备码授权的展示块。徽标色相沿用 diff 带子那套 RGB 的
    透明底做法（状态语义：绿=成功 红=失败/超时 蓝=运行 黄=排队 灰=取消/跳过）。 */
.dsh-git-gh{display:flex;flex-direction:column;gap:6px;overflow:auto;padding:10px 12px}
.dsh-git-gh-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.dsh-git-gh-auth{font-size:11px;line-height:16px}
.dsh-git-gh-auth-ok{color:var(--dsw-alias-state-success-primary,#3fb950)}
.dsh-git-gh-auth-no{color:var(--dsw-alias-label-secondary)}
.dsh-git-gh-authrow{display:flex;align-items:center;gap:8px}
.dsh-git-gh-problem{padding:6px 8px;border:1px solid var(--dsw-alias-border-l1);border-left:3px solid var(--dsw-alias-state-error-primary);border-radius:6px;color:var(--dsw-alias-label-primary);font-size:11px;line-height:16px;white-space:pre-wrap}
.dsh-git-gh-chips{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.dsh-git-gh-chip{border:none;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:10px;line-height:16px;padding:1px 8px;border-radius:999px;cursor:pointer;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.dsh-git-gh-chip:hover{color:var(--dsw-alias-label-primary)}
.dsh-git-gh-chip-on{background:var(--dsw-alias-brand-primary);color:#fff}
.dsh-git-gh-list{display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;overflow:hidden}
.dsh-git-gh-row{display:flex;align-items:center;gap:8px;padding:5px 10px;border:none;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:11px;line-height:16px;text-align:left;cursor:pointer}
.dsh-git-gh-row:last-child{border-bottom:none}
.dsh-git-gh-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-git-gh-badge{flex:none;display:inline-grid;place-items:center;min-width:38px;height:16px;padding:0 6px;border-radius:999px;font-size:10px;line-height:1}
.dsh-git-gh-badge-ok{background:rgba(63,185,80,.16);color:var(--dsw-alias-state-success-primary,#3fb950)}
.dsh-git-gh-badge-fail{background:rgba(214,69,69,.16);color:var(--dsw-alias-state-error-primary)}
.dsh-git-gh-badge-run{background:rgba(74,125,207,.18);color:var(--dsw-alias-state-info-primary,#58a6ff)}
.dsh-git-gh-badge-queue{background:rgba(214,160,34,.16);color:var(--dsw-alias-state-warning-primary,#d6a022)}
.dsh-git-gh-badge-cancel,.dsh-git-gh-badge-skip{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.dsh-git-gh-row-name{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.dsh-git-gh-row-meta{flex:none;color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px}
.dsh-git-gh-row-sha{opacity:.8}
.dsh-git-gh-row-time{flex:none;margin-left:auto;color:var(--dsw-alias-label-secondary);font-size:10px;white-space:nowrap}
.dsh-git-gh-device{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px}
.dsh-git-gh-device-code{display:flex;align-items:center;gap:8px}
.dsh-git-gh-usercode{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:16px;font-weight:600;letter-spacing:2px;color:var(--dsw-alias-label-primary)}
.dsh-git-gh-device-open,.dsh-git-gh-device-go{display:flex;align-items:center;gap:8px}
`)
    }, 'dsh-git-idea panel styles')

