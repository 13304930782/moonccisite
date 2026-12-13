# 访问与安全

后台 → 系统 → 访问与安全，路径为 `/admin/access-security`。原访问统计继续负责内容和访客分析，运行状态负责服务健康。本页只统计主站启用专用日志的源站请求。在 ESA 命中缓存或拦截且未到源站的请求不在范围内。

## 候选基线和观察范围

基线为 GitHub main 018508d8469dacbf80759f9aba5a36b37356e64a。历史 PR #132 合并前为 89db27b。166 项中 145 项归一换行后与 main 一致，21 项仍是合并前内容。额外 6 个模块未发现当前 JS 入口挂载，不放进覆盖清单，也不删除。线上 SSR styles.json 的 169 个引用均能在主站静态根找到，入口均为 index-TwPhCr7I.js。旧 deployment.json 标注 manifest-only，不能据此指定源码版本。前端、SSR 和 API 需要同时换版。

只统计 HTTPS moooncci.cn。保留邮件配置、电量 RSS 关闭日志的原有行为。仅当 ESA 校验和访客识别都满足条件才把边缘转发地址作为访客。对端、已知 ESA 节点及旧网关的回退均排除，源站直连按直接对端记录。登录安全使用应用识别 IP，可能回退，和访客识别分别标注。

## 上线顺序（需单独批准）

1. 比较线上源文件与核验清单，复核相关配置和正在运行的版本。停止并发发布。备份数据库、当前静态、SSR、API、依赖、worker 及相关配置。只发布候选中列出的文件，禁止整目录替换。保留上传、数据、环境文件和历史资源。
2. 保持开关关闭。将配套的 server/scripts/migrate-access-security.js 和 server/database/migrations/202612130001_access_security.sql 放入相应路径，使用现有环境和应用身份在 server 目录执行 node scripts/migrate-access-security.js --dry-run，确认只有该文件 pending，再执行同命令的 --apply 模式。复查 already applied。该脚本采用现有迁移锁和记录表。6 个历史校验和对应 CRLF，不执行全量迁移，不改历史校验和。DDL 部分完成或同名表冲突会中止，保留现场并核对表结构。
3. 单建 /var/log/mooncci-access，建议 root:mooncci 0750，预建 requests.jsonl 为 www-data:mooncci 0640。确认 worker 可读、不可写。在 /etc/nginx/mooncci/00-esa-identity.conf 之后通过独立 http 配置加载 http.conf.example 内容。site.inc.example 放入 includes 子目录作为 .inc。仅在 moooncci.cn.conf 的三条 server access_log 旁及现有 access_log /dev/null 的图片 location 内各 include 一次。location 日志替代 server 继承。保留 off 位置，禁止覆盖 B2、请求头、其他虚拟主机及原有日志。按 logrotate.example 配置重命名与 reopen。逐项检查权限、nginx -t 及轮转预检通过后方可平滑加载。
4. 先预置哈希资源。维护窗口内按事务工具切换指定文件、三棵依赖子树及 SSR。保留原 PM2 配置，设置 ACCESS_SECURITY_LOG=/var/log/mooncci-access/requests.jsonl 和 ACCESS_SECURITY_ENABLED=true，更新 mooncci-api 和 mooncci-worker。禁止把 Mac 模块、测试数据或模拟身份上传。
5. 验收普通请求、既有日志连续性、采集时间、样本数与去重，核对回源和访客识别两个维度。复核未登录 401、非管理角色 403、管理员只能看脱敏请求、站长可看登录和按条显示地址。通过自然流量核对 429，不对生产发起压测或故意触发锁定。确认轮转后继续采集、正常登录和接口耗时无异常。
6. 回滚时撤回新前端，关闭 API 和 worker 功能并恢复原版本，撤销新增日志项和轮转项，语法检查后平滑加载。保留原配置及新增表，单独安排禁用期间的数据到期处理，避免关停后无限保留。

## 口径和限制

- 主站按请求结束时间以北京时间展示。Nginx 只写请求 ID、时间、路径类别、状态、耗时、回源分类、可确认的地址及白名单限额。动态路径归类，查询参数、原始头、Cookie、请求体和密钥不入库。可信 ESA 可以没有可识别的访客地址。旧网关与 IPv6 沿用现有回退判断。登录记录单独显示应用识别的 IP，可能为回退地址。
- 429 包含在 4xx 内。只显示剩余额度为 0 且可匹配的上游 RateLimit-Policy，其他标为未标明。P50/P95 取 Nginx 总耗时的最近秩，慢请求阈值 1 秒。密码登录与已识别的第三方登录结果异步写入，排除注册、绑定、无有效状态回调和到达登录处理前的拦截。写入失败或队列满只告警，事件可能缺失。
- 日志缓冲 5 秒，现有 worker 每 10 秒按文件最多读 128 KiB，事务提交检查点，以请求 ID 去重，重算受影响的五分钟汇总。每分钟分批清理，明细 7 天、登录 30 天、汇总 90 天。过期日期只有状态趋势，不还原 IP 和耗时。启用前无历史回填。检查页面积压、跳过计数、两分钟延迟提示及 worker 的 access-security 告警。超过轮转保留期的未读记录无法补采。
- 统计查询池最多 2 个连接，登录采集与 worker 各 1 个，均独立于业务池。登录最多挂起 16 条，超限或失败不阻塞登录。心跳 30 秒写入失效计数，进程突停可能丢失最近还未落盘的数量。两分钟无心跳、五分钟无源站样本、采集失败或覆盖不完整均提示。检查时间与访客请求时间独立。
