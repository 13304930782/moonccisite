# 节日管理

入口：后台「站点与系统 → 节日管理」，路径 `/admin/festivals`，仅 owner/admin 可访问。配置沿用 `site_settings` 的 `festivals` JSON，不新增表。

自动排期按上海时间计算。手动指定必须设置结束时间。已实现万圣节、圣诞节，其他节日仅保留排期。

圣诞节默认 12 月 25 日，预热 24 天、延长 1 天。已有排期保持原值。站标圣诞帽与彩灯、雪宝桌宠、首页雪景小屋和其他公开页面装饰可分别设置。关闭其他公开页面装饰后只在首页展示。万圣节和管理员临时预览仍限首页。访客可在首页底部关闭当前主题。

「打开预览」经过管理员接口鉴权，仅写当前标签页的 sessionStorage，30 分钟失效，不改变公开配置。访客关闭偏好仍存于原有 localStorage 键。保存失败保留编辑值。

圣诞节同时涉及前端和服务端节日目录，需要分别审核发布。沿用配置键 hat 控制雪宝，旧配置不需要迁移。两秒内连点三次彩灯可触发雪傀儡，点击角色可摘戴南瓜头。开启减少动态效果后不投球。

回归入口：`node --test test/halloween.test.cjs test/hat-geometry.test.cjs test/fest-v2-model.test.cjs test/fest-v2-scope.test.cjs`、`node --test server/test/festivals.test.js server/test/festivalsRoutes.test.js`、`node scripts/test-festivals-browser.cjs`。浏览器测试使用隔离数据，覆盖权限、保存、失败保留、首页预览及跨路由卸载；不会修改线上节日排期。
