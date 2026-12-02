# 收银账单菜品图片发布

- 日期：2026-12-02（越南时间）。
- 版本：`cashier-dish-thumbnails-20261202-v1`。
- 状态：已提交、推送 GitHub main 并部署。
- 代码提交：`7cd0eb031fdbe601e47d5fbe9756014bbf98d51a`；源码树 `30417bbfc925f20956db4489143324d54e9d9bd7`。

## 变更与验证

收银桌台账单菜品名前显示已有压缩缩略图，图片缺失或加载失败时使用占位图；长菜名继续支持翻译与回退。修正窄屏桌台账单中菜品金额被隐藏的问题。API 桌台账单读取返回已有 `menuThumbnailUrl`，未新增数据库字段。

提交前验证通过：全仓类型检查、全仓构建、收银 lint、收银账单组件 13 项测试，以及 3 个相关 API 测试套件 57 项测试。构建有既有 Browserslist 和 chunk 大小提示，不影响完成。

## 部署结果

收银静态版本：`/var/www/huayue-cashier-releases/cashier-dish-thumbnails-20261202-v1`。部署包 75 个文件逐项 SHA-256 校验通过，完整静态目录 946 个文件，旧版本文件保留。线上登录深链返回 200，HTML 哈希 `e4fcae0f4460c3babbaeb060b45a6fff1a3e358b65556258695d1552a3accda9`，两个入口资源均返回 200。

API 运行版本：`/opt/huayue-api-releases/cashier-dish-thumbnails-20261202-v1/runtime`。相对上一版本仅有桌台账单服务的 JS、source map 和声明文件 3 项差异；Linux 运行包与 Prisma 候选检查通过，API 本地和公网健康检查均为 200。PM2 `huayue-api` 重启一次后 online，PID `3597240`，重启计数 `26`。

KDS 仍使用独立指针 `/var/www/huayue-kds-releases/kds-doorbell-20261027-v1`，本次前后首页 SHA-256 均为 `a55104b664f5df5f91460e5a7a43f3bd69d77a49567cf4ade607749712c4fa96`。无数据库迁移、依赖变更、生产业务订单写入或 KDS 发布。

发布前状态与校验清单保存在 `/opt/backups/yunqiao-cashier-dish-thumbnails-20261202-v1`。收银旧版目录 `/var/www/huayue-cashier-releases/cashier-home-icon-20261108-v1` 和 API 旧运行目录 `/opt/huayue-api-releases/platform-manual-publish-20261110-v1/runtime` 均保留；回退时分别将静态和 API canonical symlink 指回上述旧目录，并重启原 `huayue-api` PM2 进程。
