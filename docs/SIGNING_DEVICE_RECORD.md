# 签名与部署记录

2026-12-26；以下为逐版本开发侧载记录，非Samsung认证/公开发布。应用ID `BiliSofa01.TV`、自有BiliSofa profile及Author保持。

| 工件 | 当前结论 |
| --- | --- |
| 0.69.5 播放器控制栏与界面样式、字幕偏移（测试包） | **已签名并升级安装/启动（平台确认，一次，不卸载、不清数据）**；未签名`12888e66…3daa`，签名`73c7a42d…55f4`（作者与分发证书与0.69.4逐张相同，预检PASS）；比0.69.4改`app.js`、`style.css`、`build.json`、`config.xml`；升级前后17个本机存储项一致；检查用游客身份，未查找在线字幕，产生的记录已移除，NAS记录已原样恢复 |
| 0.69.4 在线字幕、图形字幕宽度、弹幕起点（测试包） | **已签名并升级安装/启动（平台确认，一次，不卸载、不清数据）**；未签名`96af67f0…984b`，签名`990fafa6…0a21`（作者与分发证书与0.69.3逐张相同，预检PASS）；比0.69.3改`app.js`、`style.css`、`index.html`（CSP增加两个字幕主机）、`build.json`、`config.xml`；升级前后17个本机存储项一致；检查用公开片名与游客身份，产生的记录已移除，观看记录已原样恢复 |
| 0.69.3 “推荐”整行、字幕读取修正（测试包） | **已签名并升级安装/启动（平台确认，一次，不卸载、不清数据）**；未签名`afdc72b6…d6fb`，签名`16ac6153…84d9`（作者与分发证书与0.69.2逐张相同，预检PASS）；比0.69.2只改`app.js`、`build.json`、`config.xml`；升级前后17个本机存储项一致；检查后观看记录已原样恢复 |
| 0.69.2 ASS与图形字幕、列表移动不跳、共享记住登录（测试包） | **已签名并升级安装/启动（平台确认，一次，不卸载、不清数据）**；未签名`6c71a5b6…9990`，签名`7b8acdb9…5fde`（证书与0.69.1相同，预检PASS，权限不变）；升级前后17个本机存储项一致；检查后观看记录已原样恢复；设备：首页、全站排行向下与向上均不自己跳，“推荐”14次有2次跳整行（0.69.3修正） |
| 0.69.1 DTS声音、续播设置与共享提速（测试包） | **已签名并升级安装/启动（平台确认，一次，不卸载、不清数据）**；未签名`2d702e56…1fd0`，签名`5636bacb…78c1`（证书与0.69.0相同，预检PASS，权限不变）；升级后17个本机存储项全部保留，仅首页缓存大小改变；比0.69.0多`nas-sound-worker.js`与3个许可文件，原生模块不变；设备：从“继续观看”续播、先问、从头、不记录、清除，播放列表、随机、铺满、字幕大小与排序均通过；共享并发读取约65–84 Mbit/s（0.69.0约45），查找约8 s、错误密码被拒是0.69.0的结果；DTS用时见[ADR-124](adr/124-dts-sound.md) |
| 0.69.0 网络共享SMB（测试包） | **已签名并升级安装/启动（平台确认，一次，不卸载、不清数据）**；未签名`439f0549…7f4b`，签名`7d2e1e37…7749`（证书与0.68.0相同，预检PASS，权限不变）；升级后16个本机存储项全部保留，仅首页缓存刷新；比0.68.0多`nas-share-worker.js`，原生模块不变 |
| 0.68.0 倍速与轨道名称（测试包） | **已签名并升级安装/启动（平台确认，一次，不卸载、不清数据）**；未签名`616a9490…d115`，签名`916f91a3…81c9`（证书与0.67.0相同，预检PASS，权限不变）；升级后16个本机存储项全部保留、大小不变；原生模块与0.66.0逐字节相同 |
| 0.67.0 我的 NAS、随机播放与首页方向键（测试包） | **已签名并升级安装/启动（平台确认，一次，不卸载、不清数据）**；未签名`751837fe…ca51`，签名`03df5315…a2c5`（证书与0.66.3相同，预检PASS）；`access`增加`*`（ADR-121），Tizen权限不变；升级后13个本机存储项全部保留；原生模块与0.66.0逐字节相同 |
| 0.66.3 播放开头返回与热门番剧单集（测试包） | **已签名并升级安装/启动（平台确认，一次，不卸载、不清数据）**；未签名`0dd06ce2…7fd0`，签名`58c88cc9…d003`（证书与0.66.2相同，预检PASS，权限不变）；升级后本机存储项全部保留、大小不变，账号仍登录；原生模块与0.66.0逐字节相同 |
| 0.66.2 单独跳过不支持的轨道（测试包） | **已签名并升级安装/启动（平台确认，一次，不卸载、不清数据）**；未签名`84cf8158…d550`，签名`9c0d3bd8…c179`（证书与0.66.1相同，预检PASS，权限不变）；升级后本机存储项全部保留、大小不变，账号仍登录；原生模块与0.66.0逐字节相同 |
| 0.66.1 列表稳定与播放、扫码登录修正（测试包） | **已签名并安装/启动（平台确认，一次）**；安装前电视为Tizen 10.0且0.65.1已不在，属全新安装，未卸载、未清数据；未签名`5e8c8743…7d89f`，签名`d8e4797e…e537`（证书预检PASS，原BiliSofa作者证书，权限不变）；原生模块与0.66.0逐字节相同 |
| 0.65.1 多余代码清理（ADR-117） | **已签名并升级安装/启动（平台确认，不清数据）**；未签名`dd778893…b783`，签名`16e6a879…f878`（证书预检PASS，权限不变）；行为与0.65.0相同 |
| 0.65.0 全站排行本人会话、风控提示与首页依次读取（ADR-117） | **已签名并升级安装/启动（平台确认，不清数据）**；未签名`9b3f89e5…c82d`，签名`f83e83e5…f84c`（证书预检PASS，权限不变）；账号内核新增一条固定只读路由；设备验证见[证据](design/evidence/2026-10-26-p2b-device/README.md) |
| 0.64.1 加载中的货架行可越过（ADR-116） | **已签名并升级安装/启动（平台确认，不清数据）**；未签名`54b7e4a6…436a`，签名`81f9632d…b6f2`（证书预检PASS，权限不变）；设备验证见[证据](design/evidence/2026-10-26-p2b-device/README.md) |
| 0.64.0 首页快照、分区直达与搜索综合（ADR-116） | **已签名并升级安装/启动（平台确认，不清数据）**；未签名`0dba7d8d…7523`，签名`bbd6f27b…9691`（证书预检PASS，权限不变）；原生与Worker与0.63.0逐字节相同；设备验证见[证据](design/evidence/2026-10-26-p2b-device/README.md) |
| 0.63.0 逐项来源检查与7天媒体上限（ADR-115） | **已签名并升级安装/启动（平台确认，不清数据）**；未签名`7c65c013…63b4`，签名`34a18c82…769f`（证书预检PASS，权限不变）；设备验证见[证据](design/evidence/2026-10-26-p1-1c/README.md)，超长视频未验证 |
| 0.62.0 账号并入设置与按键开销（ADR-113 P1-2b） | **已签名并升级安装/启动（平台确认，不清数据）**；未签名`ca3a311b…fd6a`，签名`6f9f7bbe…3864`（证书预检PASS，权限不变）；设备验证见[证据](design/evidence/2026-10-26-p1-2b/README.md) |
| 0.61.1 关闭模糊背景（ADR-114第3项） | **已签名并升级安装/启动（平台确认，不清数据）**；未签名`2901d15e…ba96`，签名`747fdfbd…768c`（证书预检PASS，权限不变）；首页方向键复测见[证据](design/evidence/2026-10-26-p2a-device/README.md) |
| 0.61.0 界面与布局（ADR-114，含0.60.1的ADR-113实按修正） | **已签名并升级安装/启动（平台确认，不清数据）**；未签名`ff2020fa…74d8`；签名命令误执行两次，同一未签名包得到`84823459…bf8`（未使用）与`d85d92b2…76e`（已安装，证书预检PASS，权限不变）；0.60.1未单独签名安装；设备验证见[证据](design/evidence/2026-10-26-p2a-device/README.md) |
| 0.60.0 卡片直接播放与长按菜单（ADR-113 P1-2a） | **已签名并升级安装/启动（平台确认，不清数据）**；签名`d1b70a6f…8af`（证书预检PASS，权限不变）；设备实按见[证据](design/evidence/2026-10-26-p1-2a/README.md) |
| 0.59.0 来源检查并行与叠加层、评论复用（ADR-112） | **已签名并升级安装/启动（平台确认，不清数据）**；签名`74a3d488…153a`（证书预检PASS，权限不变）；只有`vod-api/`、`pgc-read/`原生资源变化；设备对比见[证据](design/evidence/2026-10-26-p1-1b/README.md) |
| 0.58.0 列表逐卡容错与未知时长（ADR-111） | **已签名并升级安装/启动（平台确认，不清数据）**；签名`96decd07…bd8`（证书预检PASS，权限不变）；设备验证见[证据](design/evidence/2026-10-25-list-tolerance/README.md) |
| 0.57.2 画质说明与互动状态并列（ADR-110） | **已签名并升级安装/启动（平台确认，不清数据）**；签名`ca719d62…797d`（证书预检PASS，权限不变）；设备复核见[证据](design/evidence/2026-10-25-playback-start/README.md) |
| 0.57.1 “缓冲中”提示修正（ADR-110） | **已签名并升级安装/启动（平台确认，不清数据）**；签名`106a419d…f293`（证书预检PASS，权限不变）；设备复核见[证据](design/evidence/2026-10-25-playback-start/README.md) |
| 0.57.0 详情页预读交接与续播从位置起播（ADR-110 P1-1a） | **已签名并升级安装/启动（平台确认，不清数据）**；签名`3635ca96…7866`（证书预检PASS，权限不变）；设备对比见[证据](design/evidence/2026-10-25-playback-start/README.md) |
| 0.56.0 封面跨页保留与身份只核对一次（ADR-109） | **已签名并升级安装/启动（平台确认，不清数据）**；签名`3fceda36…fcb5`（证书预检PASS，权限不变）；0.55.0未签名、未部署；设备对比见[证据](design/evidence/2026-10-25-lifecycle/README.md) |
| 0.54.0 常驻公共与账号只读内核（ADR-108） | **已签名并升级安装/启动（平台确认，不清数据）**；签名`515a6229…29dd`（证书预检PASS，权限不变）；0.52.0、0.53.0未签名、未部署；设备对比与门槛见[证据](design/evidence/2026-10-25-network-kernel/README.md) |
| 0.51.3 游客访客标识、设置中清除与登录提示 | **已签名并升级安装/启动（平台确认，不清数据）**；签名`19ac5ad3…3c5f`（证书预检PASS，权限不变）；本机`/tmp/sdb.log`归root所有、SDB无法写日志，后台服务启动后随即退出（推断与此有关），改为前台运行SDB服务后连接；升级安装/启动platformSuccess（一次，不清数据）；源码归档`aaddfb3d…759a`；ADR-106；原生仅`catalog/`的manifest、probe.js与wasm（`build/catalog-visitor`），其余69个原生资源与0.51.2逐字节一致；游客V1g、清除访客标识、登录状态回归 USER PASS；[hash/源码/验证](design/evidence/2026-10-23-up-fix3/README.md) |
| 0.51.2 登录会话读取公开列表、请求节奏与本机记录/队列详情 | **已签名并升级安装/启动（平台确认，不清数据）**；签名`33eec812…dfba`（证书预检PASS，权限不变）；升级安装/启动platformSuccess（一次，不清数据）；源码归档`edf20427…57d2`；ADR-105；原生新增`public-read/`（`build/public-read`），原有68个原生资源与0.51.1逐字节一致；V1（登录状态）、V2②补、导航与UP主页回归 USER PASS；[hash/源码/验证](design/evidence/2026-10-23-up-fix2/README.md) |
| 0.51.1 运行时User-Agent、所有入口共用详情与失败后焦点 | **已签名并升级安装/启动（平台确认，不清数据）**；签名`854d7904…6209`（证书预检PASS，权限不变）；升级安装/启动platformSuccess（一次，不清数据）；源码归档`20e2cc29…e5ca`；ADR-104；原生仅`catalog/`的manifest与wasm（`build/catalog-ua`），其余66个原生资源与0.51.0逐字节一致；V1 FAIL，导航与关注页直达卡 PASS，V2②部分（见ADR-105）；[hash/源码/验证](design/evidence/2026-10-23-up-fix/README.md) |
| 0.51.0 UP主页投稿、共用详情与关注页直达卡 | **已签名并升级安装/启动（平台确认，不清数据）**；签名`c04139b4…d817`（证书预检PASS，权限不变）；升级安装/启动platformSuccess（一次，不清数据）；源码归档`f42b8e5e…cdb9`；ADR-103；原生仅`catalog/`重链接（`build/catalog-up`），其余65个原生资源与0.50.4逐字节一致；V1 FAIL（分区-352、导航失焦），V2①③ PASS、②部分（见ADR-104）；[hash/源码/验证](design/evidence/2026-10-23-up/README.md) |
| 0.50.4来源检查主备切换与运行内避开 | **已签名并升级安装/启动（平台确认，不清数据）**；签名`36fa9440…7467`（证书预检PASS，权限不变）；升级安装/启动platformSuccess（一次，不清数据）；源码归档`9f5b0437…5873`；ADR-102；原生仅`vod-api/`与`pgc-read/`重链接（`build/vod-api-failover`、`build/pgc-read-failover`），其余62个原生资源与0.50.3逐字节一致；P4⁗ USER PASS（伍六七之玄武国篇前三集）；[hash/源码/验证](design/evidence/2026-10-23-source-failover/README.md) |
| 0.50.3播放源切换到B站备用线路 | **已签名并升级安装/启动（平台确认，不清数据）**；签名`16fe51fe…660c`（证书预检PASS，权限不变）；升级安装/启动platformSuccess（一次，不清数据）；源码归档`9ccf64aa…0646`；ADR-101；原生仅`vod/`桥接重链接（`build/vod-failover`），其余65个原生资源与0.50.2逐字节一致；P4‴第1集PASS、第2/3集读取播放源阶段FAIL（见ADR-102）；[hash/源码/验证](design/evidence/2026-10-23-cdn-failover/README.md) |
| 0.50.2播放网络中断有界重连 | **已签名并升级安装/启动（平台确认，不清数据）**；签名`0bd1c8c3…0ff5`（证书预检PASS，权限不变）；升级安装/启动platformSuccess（一次，不清数据）；源码归档`b2d06956…57ac`；ADR-100；原生与0.50.1逐字节一致，仅6个UI输入变化；真机P4″ FAIL（位置一致，见ADR-101）；[hash/源码/验证](design/evidence/2026-10-23-reconnect/README.md) |
| 0.50.1选择页界面统一与失败摘要 | **已签名并升级安装/启动（平台确认，不清数据）**；签名`743bbc13…7c8d`（证书预检PASS，权限不变）；升级安装/启动platformSuccess（一次，不清数据）；源码归档`85e6d973…d7439`；ADR-099文末；原生与0.50.0逐字节一致；用户P1′ PASS，P4′失败摘要network（见ADR-100）；[hash/源码/验证](design/evidence/2026-10-23-profiles-fix/README.md) |
| 0.50.0启动账号选择与热门番剧筛选 | **已签名并升级安装/启动（平台确认，不清数据）**；签名`22ec2901…b5d2`（证书预检PASS，权限不变）；升级安装/启动platformSuccess（一次，不清数据）；源码归档`87fd5a2c…12fb4f`；ADR-098/099；原生仅`catalog/`重链接（`build/catalog-pgc2`）；用户P1/P3 PASS、P2暂缓、P4部分通过（见ADR-099）；[hash/源码/验证](design/evidence/2026-10-23-profiles/README.md) |
| 0.49.1追番状态与写入结果 | **已签名并升级安装/启动（平台确认，不清数据）**；签名`e76c619c…0e79`（证书预检PASS，权限不变）；升级安装/启动platformSuccess（一次，不清数据）；源码归档`56cc3f29…fbaa4`；ADR-096文末；原生仅`pgc-follow/`重链接（`build/pgc-follow-status`）；Q3复验USER PASS；[hash/源码/验证](design/evidence/2026-10-23-season-fix/README.md) |
| 0.49.0番剧详情、一键追番与热门番剧 | **已签名并升级安装/启动（平台确认，不清数据）**；签名`cd08619b…e6ef`（证书预检PASS，权限不变）；升级安装/启动platformSuccess（一次，不清数据）；源码归档`6438d7db…3e1a`；ADR-096；原生仅`catalog/`重链接（`build/catalog-pgc`）；用户Q1/Q2 PASS、Q3 FAIL（见0.49.1）、Q4倍速结果见ADR-096；[hash/源码/验证](design/evidence/2026-10-23-season/README.md) |
| 0.48.0详情补全与倍速探查 | **已签名并升级安装/启动（平台确认，不清数据）**；签名`223813c4…49efc`（证书预检PASS，权限不变）；升级安装/启动platformSuccess（一次，不清数据）；源码归档`8d1a535a…0193`；ADR-095；原生与0.47.2逐字节一致；用户Z1 PASS、Z2部分通过、Z3 FAIL（见ADR-096）；[hash/源码/验证](design/evidence/2026-10-23-detail/README.md) |
| 0.47.2搜索课程行与AI字幕修正 | **已签名并升级安装/启动（平台确认，不清数据）**；签名`c602062d…1efc`（证书预检PASS，权限不变）；升级安装/启动platformSuccess（一次，不清数据）；源码归档`2199303c…fbae`；用户复验S1/S3 USER PASS；ADR-094；含原生`overlay-read`重链接（`build/overlay-read-subtitle`）；未签名WGT `5487c146dad89d4c60d487e6bc9defd02fb03b87364fbdddffb05cfdf76dd4d6`；[验证](design/evidence/2026-10-23-reading-fix2/README.md) |
| 0.47.1第三批真机反馈修正 | **已签名并升级安装/启动（平台确认，不清数据）**；签名`b9786074…5284`（证书预检PASS，权限与0.47.0相同）；首次SDB能力确认超时、重连未连上；用户确认电视开机并处于开发者模式后，重启本机SDB服务再连接，**第二次升级安装/启动platformSuccess（不清数据）**；源码归档`345e5979…dda1`；用户复验S5 PASS，S1/S3 FAIL（见ADR-094）；仅前端（app.js/style.css/config.xml/build.json变化，原生/许可78个文件与0.47.0一致）；未签名WGT `1fa9162e3c60ae008c55154f7c3c623f8c389212a9b600f9ce8d7dc8e1eaa5d6`；[验证](design/evidence/2026-10-23-reading-fix/README.md) |
| 0.47.0第三批 | **已签名并升级安装/启动（平台确认，一次成功，不清数据）**；ADR-092/093；用户S2/S4/S6 USER PASS；S5连播记忆PASS但设置侧栏“循环”上移FAIL；S1、S3 FAIL；[hash/源码/验证](design/evidence/2026-10-23-reading/README.md) |
| 0.46.0第二批2A | **已签名并升级安装/启动（平台确认，不清数据）**；首次SDB未连上，同目标重连后第二次成功；ADR-090/091；所请求P1–P7 USER PASS；[hash/源码/验证](design/evidence/2026-10-23-polish/README.md) |
| 0.45.0第一批遥控快改 | **已签名并升级安装/启动（平台确认，一次成功，不清数据）**；ADR-088；新增tv.inputdevice权限；本地696单元/13合成UI/8包负例通过；所请求R1–R6 USER PASS（R7按ADR-089移除）；[hash/源码/验证](design/evidence/2026-10-23-remote/README.md) |
| 0.44.0第三方验收修正 | **已签名并升级安装/启动（平台确认，不清数据）**；首次capability超时，SDB同目标重连后第二次成功；M1回复全文/M2默认画质USER PASS；ADR-087修正（F11日志淘汰、回复层级、默认画质），本地692单元/12合成UI/6负例通过；[hash/源码/验证](design/evidence/2026-10-22-acceptance-fix/README.md) |
| 0.43.0当前位置幂等 | Android所请求组、iPhone首投/声画时间/停止及F11关注/收藏所请求组USER PASS，完整矩阵OPEN；[hash/源码/平台回执](design/evidence/2026-10-22-cast-clock/receipt.json) |
| 0.42.0播放态投屏定位 | 用户报告向前跳转，所请求控制组未测；[hash/源码/平台回执](design/evidence/2026-10-22-cast-seek/receipt.json) |
| 0.41.0投屏起播定位 | 已签名升级启动，所请求主动定位/停止通过、进程首次投屏FAIL；[hash/源码/平台回执](design/evidence/2026-10-22-cast-start/receipt.json) |
| 0.40.0单账号恢复 | 所请求A/B/C USER PASS；[hash/源码/平台回执](design/evidence/2026-10-22-recovery/receipt.json) |
| 0.39.0稳定浏览/目标控制 | 所请求三组及随后一次点赞USER PASS；[hash/源码快照/平台回执](design/evidence/2026-10-22-stream/receipt.json) |
| 0.38.0冻结 | 倍速USER PASS；关注invalid/点赞-403/互动慢/跳动缺图未通过；[用户事实](design/evidence/2026-10-22-direct/USER_ACCEPTANCE.md) |
| 0.37.0及以前冻结 | 原最小通过组与失败保持；不覆盖原工件或把旧UI通过扩展为新设备通过 |

当前安装为0.69.5（见表首行）。各版本均未卸载或清数据，未执行代理账号POST。已签名包、源码快照、证书及原始日志均在仓库外保护目录；公共回执仅含hash与平台结果。单一产品构建（ADR-107）输出`dist/bilisofa-app`；原生打包目录：`vod/`←`build/vod-failover`，`vod-api/`、`pgc-read/`←各自的`-failover`目录（0.63.0起与0.58.0逐字节相同，ADR-115），`overlay-read/`←`build/overlay-read-subtitle`，`pgc-follow/`←`build/pgc-follow-status`，公共与账号只读内核←`build/public-kernel`、`build/account-read-kernel`（ADR-108），完整对照见[工具说明](../tools/README.md)。本机只保留当前与上一版未签名包。

[当前验收](CURRENT_DEVICE_TEST.md) · [0.38.0原记录](https://github.com/johnnyzhao5619/BiliSofa/blob/a709767e0fd4b6eef741bd3193bafa6348ca0ff8/docs/archive/2026-10-22-direct-038/SIGNING_DEVICE_RECORD.md)
