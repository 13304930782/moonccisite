# 全站功能与安全审计

审计日期为 2026-12-09 至 2026-12-10（香港时间）。正式站点是 `moooncci.cn`，静态文件仍由 `/www/wwwroot/mooncci.site` 提供。初始审计基线是 `e939119`，期间上游合并了 PR #131，最终分支已移到 `89db27b`。原工作区的 131 项已修改跟踪文件和未跟踪资料均保留，工作在独立分支 `codex/full-site-audit-20261209` 上。

**生产已验证**｜Nginx 的 `www` 跳转、ACME 回退和 HSTS 修复已上线，非回环的 MySQL 3306 入站已受限。**仓库已修复，应用尚未部署**｜账号恢复、权限复查、媒体上传、业务一致性、双语页面、依赖和离线发布工具。

## 架构与范围

- React 18、Vite、TypeScript 和客户端路由。初始基线包含 72 个页面源文件及 77 个路由声明，含分组、重定向及 404。Nginx 提供静态资源，Express 为公开内容生成 SSR 文档，并通过 `/api` 提供读写接口。
- Express 路由目录含 41 个文件，涵盖账号、内容、发布、媒体、评论、订阅、邮件、电量、天气及管理。数据由 MySQL 持久化。JWT 随 HttpOnly Cookie 发送，服务端检查撤销、账号状态与角色。后台任务和 API 由 PM2 管理。
- 审查覆盖 `src/app`、`server/src`、schema 与迁移、前后端锁文件、GitHub Actions、Cloudflare/读节点边界和离线部署工具。生产对照使用源站 SSH、回环、指定 IPv4 及公网。安全检查按 [OWASP Top 10:2025](https://top10.owasp.org/) 和 [OWASP ASVS 5.0](https://asvs.owasp.org/) 组织，属于项目审计。
- 实际源站运行 Alibaba Cloud Linux 3、Nginx 1.30.7、站点专用 Node.js 24.20.0、MySQL 5.7.40-log。SSH 默认 `node` 为 22.22.3，PM2 管理的站点进程使用专用 Node 24 路径。站点进程使用 `mooncci` 账号。应用数据库账号有一个数据库范围的授权，未见全局数据权限。其他 PM2 进程、第三方平台内部状态与全量生产数据逐行核对不在证据范围内。

## 功能检查清单

| 功能 | 验证方式 | 结论 |
| --- | --- | --- |
| 首页、文章、近况、作品、归档、分类和标签、站点地图 | 公网 GET、SSR/构建检查、隔离 MySQL 列表与关联测试，局部浏览器交互 | 公网首页、中英文文章列表、robots、站点地图、入口 JS 及 404 正常。标签精确筛选、英文分类及标签显示已修 |
| RSS、订阅、取消订阅、周报 | 前端单测与浏览器，后端数据库集成、邮件替身 | 英文预览和复制链接统一，状态、权限和邮件内容通过本机测试。真实订阅邮件投递待验 |
| 注册、登录、退出、会话、找回密码、改邮箱 | 本地 HTTP、Chrome 浏览器、隔离 MySQL，生产匿名 GET | 生产匿名会话 401。注册邮箱长度、并发登录锁定、重置链接互斥和会话撤销已回归。生产账号登录及真实邮件待验 |
| 普通用户、作者、管理员、站长与受保护路由 | 服务端角色、所有权与 Cookie 检查，隔离 DB 与浏览器 | 核对现有中间件及各业务写入检查。事务复查复用连接，并覆盖单连接池。受保护深链接经过归一化白名单 |
| 评论、回复、点赞、审核、草稿、发布、版本 | 集成测试与现有浏览器/组件用例，生产浏览仅查公开页 | 实测文章和近况隔离、审核、发布可见性和草稿动作。管理员系列选文发送分页契约 |
| 阅读记录、通知偏好、收藏、统计 | 真实事务与提交失败替身，MySQL 去重 | 写入在提交后响应，同系列 URL 归入既有统计键。历史有效性覆盖了草稿和未发表译文 |
| 图片上传、压缩、媒体库、回收站 | 真实 MySQL、生成图片、静态 HTTP 响应 | 暂存路径不可公开读取，已知写库失败清理文件，重复压缩及原图读取串行通过 |
| 电量、多宿舍、RSS，天气与位置 | MySQL、固定 DB-IP、外部服务替身 | 本地验证数据范围、配额、RSS 权限和任务条件。生产供应商实时请求、学校账号及通知投递待验 |
| Google 等 OAuth、GitHub 同步、SMTP/IMAP、AI | 配置及适配层静态审查，替身与现有测试 | 覆盖 OAuth 回调契约、邮箱变更、同步可见性、邮件渲染与错误。真实授权、正式邮箱投递与 AI 供应商操作待验 |
| 手机、桌面、键盘、深浅主题、直接访问 | Chrome 审阅 77 个路由，7 页各核对 375px/桌面及深浅主题，另有交互和主题测试 | 77 个路由在测试数据下未出现未捕获错误或桌面横向溢出，28 组主题/尺寸检查未出现横向溢出。英文天气挂件状态及无障碍标签补上翻译。Safari、真机、真实账号互动及页面级无障碍逐项验收仍有缺口 |

## 安全审计与修复记录

风险以项目的暴露面、前置条件、影响及证据为准。仓库状态表示修复已进入审计分支。

| 等级 | 问题、根因与影响 | 修复与证据 |
| --- | --- | --- |
| Critical | 本次验证未确认 Critical 项 | 浏览器与集成测试用于验证业务和权限边界 |
| High | MySQL 5.7.40 监听全部接口，主机 INPUT 链原无 3306 规则，从外部可发起连接。应用只使用回环连接 | **生产**｜在确认 25 条活动连接均为回环后，使用独立持久化管理单元限制非回环 IPv4/IPv6 3306。外部复测无 MySQL 握手，源站 DROP 计数随请求增加，本机 API 与 MySQL 正常 |
| Medium | `server/src/routes/auth-cookie.js` 登录计数曾从旧快照计算再覆盖，可能丢掉并发失败及锁定；密码恢复可能并存多个有效凭证，错误日志可包含 SQL 和个人数据 | **仓库**｜原子条件更新并重查凭据与状态，过期后重新计数。发放和消费按同一账号行串行，重置后废弃旧链接和会话。公开找回响应统一，只记有限错误代码。真实 MySQL 并发和回归通过 |
| Medium | `server/src/middleware/auth.js` 与 `account.js`、`articleDrafts.js`、`socialLogin.js` 在事务中重新取池连接，饱和时会形成自等待 | **仓库**｜用当前事务连接复查身份与权限，避免重复写活动轨迹。单连接池的账号、草稿和 Google 绑定回归通过 |
| Medium | `server/src/routes/upload.js` 过去在公开目录接收图片，内容验证、压缩或写库失败时可能留下公开文件；默认静态服务可读取普通文件所在的隐藏目录 | **仓库**｜每次上传使用独立暂存目录，校验、压缩完成后才发布；媒体事务处理 SQL 与文件回滚。静态路由明确忽略隐藏路径。测试用同一服务的 HTTP 验证暂存隔离和写库失败清理 |
| Medium | `server/src/routes/engagement.js` 先响应再等待提交；`applications.js` 先检查再插入，可能产生重复编辑申请 | **仓库**｜提交成功后才写响应，按用户行串行检查申请，限制理由长度并检查权限。真实 MySQL 与提交失败替身覆盖 |
| Low | `server/src/routes/comments.js` 的回复对象校验与读出时的审核可见性不一致 | **仓库**｜回复对象也遵守公开、本人或已允许审核角色的边界，对未公开评论的权限回归通过 |
| Medium | 前后端依赖存在官方公告，部分需要使用特定功能或暴露开发服务器 | **仓库**｜两份锁文件定向升级，移除已撤回的 picomatch 例外，并在 PR 运行锁文件审计。两份锁复扫均为 0，主分支 Dependabot 显示 23 条开放，见依赖章节 |
| Medium | 生产 MySQL 5.7 已超过常规扩展支持期限，Node 24.20.0 落后于同系列 12 月安全版本 | **待变更**｜先按下文分开升级 Node 与数据库。 MySQL 公网范围已缩小，升级演练需用与生产结构相同的脱敏副本 |
| Medium | 离线前端回滚过去只恢复页面入口，固定名 manifest 等可能残留新版本。在线校验把 SSR 首页与静态 HTML 逐字节比较，易误判 | **仓库**｜`scripts/deploy-offline-frontend.sh` 记录覆盖/新增文件，失败后恢复原资源并清理该次新增文件。`scripts/verify-live.mjs` 单独核对静态入口、SSR 入口引用、资源字节和 API；本机验证模拟 HTTP。Linux rsync 实机故障演练留给 CI |
| Low | 主、www HTTPS 响应曾混用默认虚拟主机；站点存在重复 HSTS；主域缺失 ACME 文件走了通用错误页的跳转 | **生产**｜为 www 增加明确的 443 虚拟主机并跳主域，保留 SAN 证书和既有 HTTP 验证目录。清理 HSTS，并让缺失 ACME 文件返回 404 |
| Low | 新环境示例仍用旧域名作为 Cookie、CORS、CSRF 与 canonical 默认值，照抄会影响认证及发现 | **仓库**｜更新 `server/.env.example`、`server/src/lib/siteIdentity.js`、静态 sitemap 与 README。正式域默认 host-only Cookie，实际环境仍由服务端配置优先 |
| Low | 站点主虚拟主机仍声明 TLS 1.1，Nginx 有重复 MIME 类型警告；Report-Only CSP 尚未执行阻断 | **待核对**｜TLS 1.3 实测通过。由于主站承担默认监听，协议收紧和 CSP 执行需先验证共享主机、OAuth、编辑器及邮件配置路径 |
| Informational | `AdminSeriesPage.tsx` 缺分页格式；`loginDestinationRules.json` 漏了一批有效目标；英文 RSS 和分类/标签显示与请求参数不一致；`posts.js` 用 LIKE 匹配 JSON 标签 | **仓库**｜补齐格式及严格的站内跳转规则，统一语言和分类/标签标识，按 JSON 数组成员精确查询。Chrome、组件和 MySQL 测试覆盖 |
| Informational | Analytics 接口只接受旧式文章路径。现有浏览器已转换部分路径 | **仓库**｜`analytics.js` 补上正式别名和语言前缀解析，沿用原数字聚合键及公开内容边界 |

### 认证、输入和数据边界

- 权限检查覆盖登录态、角色与行归属、禁用账号、草稿/其他用户私有记录、匿名管理 API。密码写入使用 bcrypt。JWT 搭配 HttpOnly、Secure、SameSite Cookie 及服务端撤销。公开修改 API 的来源校验和速率限制、URL 白名单与会话重查按代码与回归用例核对。
- 生产仍配置了 Cookie 域。切换到 host-only 前，应先盘点共享登录的子域并验证新旧会话清理。此次生产调整只涉及 Nginx 和 3306 入站。
- SQL 使用绑定参数，涉及动态排序、类型、路径和分页的分支按白名单及边界核对。媒体校验、Markdown/DOMPurify、文章导入 DNS/地址过滤和服务端代理固定目标都纳入静态检查和适用回归。暂未对每个第三方调用、缓存节点和所有角色/资源组合做完整动态覆盖。
- 跟踪文件和历史文件名按常见凭据路径和高信号格式做抽样筛查，检查结果以范围内证据为限。生产配置项只输出类别和计数。宝塔主站 vhost 对常见敏感文件和备份后缀有拒绝规则。启用后的静态发布目录、备份输出与日志权限应在后续部署继续比对。
- Nginx 主站配置限制请求体为 10 MB，应用 JSON 为 1 MB。Node 监听回环，Nginx 为 API 传递受控来源地址。管理员、会话与个性化响应保留 no-store。PM2 容量与进程级限流是否需要共享计数器，仍需生产负载数据。

## Nginx、HTTPS 与证书续期

DNS 公网递归查询中，主域与 www 的 A 都指向同一源站，未返回 AAAA 或 CNAME。旧 `mooncci.site` 从该公共解析器返回 NXDOMAIN，源站仍有旧域重定向配置。旧域解析恢复需要域名持有侧明确计划，当前正式域可用。公网站点请求命中源站，未观察到中间 CDN 缓存头。

`nginx -T` 展开 40 个实际加载的配置文件。修复前主站持有默认 80/443 监听及正式证书，www 只有自己的 80 监听，HTTPS 因默认匹配返回主站内容。宝塔 Lua 用主站文档根读取挑战文件，www 的独立 location 读取另一历史根目录。两边已有文件仅在正确域名返回 200，路径错配会 404 或转入主站通用错误页。这复现了目录不一致导致的历史症状。检查时可信证书已由宝塔安装，观察到自签名证书的具体历史时间和当时配置留待旧日志或备份确认。

修复只改对应 vhost，保留宝塔 Lua、两个已验证的 HTTP-01 目录与续期任务，明确缺文件响应和 www HTTPS 301。上线前后均执行 `nginx -t`。公网复验主站 HTTP 301、页面和 API 200、匿名会话 401、未知页面及缺失 ACME 404、同路径 www 跳转和单一 HSTS。源站已存在的三个 ACME 文件在公网均返回 HTTP 200 且响应哈希与原文件相同。系统未触发新一期签发。 [Let’s Encrypt HTTP-01 说明](https://letsencrypt.org/docs/challenge-types/)

公网域名和指定源站 IP 均按各自 SNI 完成 TLS 1.3 握手，信任链验证通过。Let’s Encrypt YR2 证书 SAN 覆盖两个域名，有效期为香港时间 **2026-12-09 07:53:22 至 2027-03-08 07:53:21**。握手发送 3 张证书，系统信任链为 4 张。宝塔 `acme_v2` 续期任务已在 cron 生效（服务器本地每天 06:06）。下次实际续期与外部 CA 签发结果须在到期前跟踪。

## 测试命令与覆盖

- **前端**｜`node --test --test-concurrency=4 test/*.test.cjs` 475 项通过，`npm run typecheck` 与 `npm run check:i18n` 通过。Chrome 回归通过登录与退出、首页近况及草稿编辑。生产构建预览的 5 个交互回归和 77 路由巡检使用本机测试数据。
- **构建与包体**｜Node 24.24.0 执行 `npm run build`。Vite 压缩器并行设为 4，调整 Terser 安全压缩选项后，入口 gzip 为 103,970 字节，低于原 105,000 字节上限。全部 JS 为 2,360,126 字节，原阈值差 126 字节，只有未压缩 JS 总量上限增加 500 字节，gzip 上限保持。SSR 和双语初始 HTML 用例均通过。最终构建的英文首页、文章列表、登录与 404 通过挂件标签复验。
- **应用与事务**｜使用固定 DB-IP 数据和 Node 24.24.0 运行 `node --test --test-concurrency=4 server/test/*.test.js`，445 项通过，46 项受集成开关控制而跳过。本地隔离 MySQL 8.0.26 单独运行 `node server/scripts/test-integration.js`，20 项通过。账号、草稿、读取记录、统计、邮件恢复流程和媒体六组定向集成通过，评论与会话另外两组通过。另有 23 项媒体和文件安全定向测试通过。生产同版本 MySQL 5.7 的全量集成与备份恢复演练仍待完成。
- **依赖扫描**｜`npm audit --package-lock-only --audit-level=moderate` 及 `npm audit --prefix server --package-lock-only --audit-level=moderate` 扫描完整锁文件。GitHub Dependabot 经 API 查询，主分支为 DOMPurify 4、React Router 8、tar 9、Terser 2 条开放记录。重复路径与公告不等同于独立生产漏洞。
- **静态与离线**｜`git diff --check`、`python scripts/test-offline-release.py` 和 Git Bash 的 `bash -n scripts/deploy-offline-frontend.sh`。Windows 下 POSIX rsync 故障用例按既有平台条件跳过。没有项目 ESLint 配置或脚本，静态门槛采用项目 TypeScript、i18n 和构建。
- **生产**｜`nginx -T`、`nginx -t`、带正确 SNI 的系统信任 TLS 握手、HTTP/HTTPS 状态与实际 ACME 文件散列复验。3306 从外部核对协议握手，并对照源站防火墙计数和内部健康。
- **实机缺口**｜真实邮件、OAuth 授权、学校电量与 AI 服务需要测试账号或独立验收。未重启生产主机验证防火墙上电，已检查单元为 active/enabled。海外节点的独立 SSH 核验被自动审批拒绝，因为本次授权仅覆盖主源站。采用本机公网请求与已授权源站的规则计数作为对应证据。

### 改动文件分组

四组提交涵盖后端权限与事务、前端导航和显示、依赖及 CI、发布工具与文档。实际清单可用 `git diff --name-status 89db27b...HEAD` 查看。后端改动集中在 `server/src/routes`、`middleware/auth.js`、`lib/accountSettings.js` 与 `server/test`。前端改动集中在 `src/app/RoutePages.tsx`、几个读者及管理页面、语言目录、净化函数及回归。部署改动集中在 `scripts/deploy-offline-frontend.sh`、`scripts/verify-live.mjs`、上传指令和域名默认配置。Nginx、iptables 和 systemd 的现场变更及备份保存在源站。

## 依赖更新与平滑切换

| 组件 | 版本与适用性 |
| --- | --- |
| Vite、React Router、Terser | Vite 6.4.5 → 6.4.6，React Router/DOM 7.18.2 → 7.18.7，Terser 5.51.2 → 5.51.4。Vite 公告针对开发服务，本站生产由 Nginx 提供静态资源，开发默认回环。React 18.3.1 版本未变，改成私有应用直接依赖以使锁文件安装可复现 |
| DOMPurify | 3.4.17 → 3.5.1。公告触及特定模板模式，项目未启用。升级增加了净化返回空值时的保护和回归，编辑器按原格式输出 |
| Tailwind、tar、ws | Tailwind 4.1.12 → 4.1.18，移除受影响的间接 tar。两份锁中的相关 ws 更新至 8.23.1 |
| Nodemailer | 10.1.4 → 10.6.5，包含 SMTP 和地址解析修复。生产已有真实邮件配置，切换后需用测试邮箱核对发信、退信及队列 |
| Node.js | 生产 24.20.0，建议独立升级到同线 24.24.0 或该线更新的安全补丁。按官方校验和值验包，新旧二进制并存，先在隔离实例检查 Sharp 等 native 依赖和 PM2 解释器。 [Node.js 12 月安全发布](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases) |
| MySQL | 生产 5.7.40。目标 8.4 LTS。先用隔离副本跑升级检查和完整集成，再按官方 5.7 → 8.0 → 8.4 路线切换。验证字符集、插件、JSON 索引、时区、备份恢复、所有站点消费者及数据写入回退方案。 [Oracle 支持周期](https://www.oracle.com/assets/lsp-tech-chart-069290.pdf#page=16) [MySQL 官方升级路径](https://dev.mysql.com/doc/refman/8.4/en/upgrade-paths.html) |

1. 合并批准后的提交，使用 Node 24 安装锁定依赖，前端运行 `npm ci`、`npm run check`、`python scripts/build-offline-release.py`。在 Windows 运行 `powershell -ExecutionPolicy Bypass -File scripts/Upload-OfflineRelease.ps1` 时会复核包哈希并打印离线部署指令。构建和上传需要对应的干净提交。
2. 后端以相同节点 ABI、架构和 Linux 发行版准备独立离线包，把审核后的源文件和依赖一起打包。发布窗口备份代码、依赖目录、PM2 配置和静态入口。先在临时本机端口跑健康、权限、OAuth 回调和测试邮箱，再按站点进程逐步 reload。对需要单实例的 worker 继续使用既有租约并保持单一活跃任务。部署使用独立 `bash` 与 `nohup`，保留 `.env`、上传和历史 SQL。此次源码变更不包含 schema migration。
3. 前后端合并验收后再分别安排 Node 与 MySQL 升级窗口。Node 切换回退到旧解释器和离线依赖。MySQL 回退依赖可恢复的旧实例、审定的写入切换和备份，不能依赖跨版本原地降级。Nginx、PM2 和系统包建议独立按供应商公告核查，与本次应用发布分别审批。
4. 验收使用生产匿名 API、登录/退出、带角色的最小权限账号、页面刷新、上传、发布、邮件和可选功能。跑 `node verify-live.mjs https://moooncci.cn` 核对 SSR 首页、静态入口、资源及缓存控制。前端包只更新前端；需要应用版本协同时，单独走后端包。

### 生产回滚

- **Nginx**｜从本次受保护的备份目录恢复原 vhost，先 `nginx -t`，通过后 `nginx -s reload`。随后从公网检查两个域名、证书与 ACME，核对 API 及 SPA 路由。备份保留在服务器，真实配置不进入仓库。
- **3306**｜如确认有必须使用的合法远程消费者，先评估限定来源的替代规则。精确回滚使用 `systemctl disable --now mooncci-mysql-loopback.service`，该单元只移除本次附加的 IPv4/IPv6 规则。校验数据库及 API，由操作人决定是否移除该单元文件。
- **未来应用更新**｜回滚对应发布包中的前后端版本，对静态入口和资源核对哈希。本次压缩、邮件与重置凭证行为要在灰度期观察。服务器没有安装此次仓库应用版本。
