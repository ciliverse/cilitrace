# <img src="web/src/mark.svg" alt="" width="32" height="32"> CiliTrace

**简体中文** · [English](README.en.md) · [在线演示](https://cilitrace.cillian.website/?lang=zh) · [快速启动](#快速启动) · [数据来源](#地址库与底图) · [HTTP API](#http-api) · [AGPL-3.0](LICENSE)

**CiliTrace 是一款在本地运行的 IPv4 路由追踪与持续监测工具。** 用 ICMP、UDP、TCP 对比同一目标的路径，点击延迟曲线上的跳点，查看对应的 IP、网络归属和估算位置。支持中英文网页和 Go 命令行。

![CiliTrace 中文界面，路径地图与逐跳延迟曲线联动](docs/route-map.png)

图中使用模拟路径和文档专用地址。[查看英文 3D 地球视图](docs/globe.png)

## 在线演示

[打开模拟演示](https://cilitrace.cillian.website/?lang=zh)。选择「跨太平洋」查看跨日期变更线的路径，或者选择「UDP 无回应」后点击「TCP 复测」，比较两种协议的结果。

演示版只在浏览器中生成路径、延迟和回应，使用文档专用地址和自治系统编号。输入的目标仅用作标签，不会发送给服务器，也不会触发 DNS 查询或真实探测。当前页面最多保留 50 条记录，刷新后恢复示例。导出文件带有模拟数据标记。

在 `web/` 中安装依赖后，运行 `pnpm build:demo`，只需发布 `web/dist-demo/` 中的静态文件。演示构建不包含探测客户端，不需要 Go 服务、数据库或 API 代理。常规的 `pnpm build` 仍生成用于本地探测的 `web/dist/`。

## 快速启动

需要 Go 1.26 或更高版本、Node.js 22.18+（建议 24 或 26）和 pnpm 10。

```bash
git clone https://github.com/ciliverse/cilitrace.git
cd cilitrace
go build -o cilitrace ./cmd/cilitrace
cd web
pnpm install --frozen-lockfile
pnpm build
cd ..
./cilitrace serve
```

打开[本地页面](http://127.0.0.1:8787/?lang=zh)。输入 `127.0.0.1` 可先测试本机回环。查看公网跳点的估算位置和网络归属需要另行配置[城市库和 ASN 库](#地址库与底图)，仓库中不包含这些数据库。

开发时保持后端运行，在另一个终端从项目根目录启动 Vite。

```bash
cd web
pnpm dev
```

打开[开发页面](http://127.0.0.1:5176/)。Vite 将 `/api` 转给[本地后端](http://127.0.0.1:8787/api/v1/health)。

服务默认使用 `--addr 127.0.0.1:8787 --db data/cilitrace.db --web web/dist`。探测从运行后端的机器发出，历史保存在本地 SQLite，地图和字体从本机加载。

> [!IMPORTANT]
> 服务没有登录或权限管理，请保持本地监听。提交问题时可用 `example.test`、`192.0.2.1` 等示例值替换真实目标、主机名和地址。请勿上传数据库、凭据或未经脱敏的截图和追踪结果。

## 语言

网页右上角可切换 **English / 简体中文**。网址参数优先于手动保存的选择，首次访问时中文浏览器显示简体中文，其他浏览器显示英文。可直接打开[英文版](http://127.0.0.1:5176/?lang=en)或[中文版](http://127.0.0.1:5176/?lang=zh)。切换时保留当前任务、筛选和地图视角。可以把 `lang` 和 `trace` 一起使用，例如 `?lang=en&trace=<id>`。

命令行使用 `CILITRACE_LANG=en` 或 `CILITRACE_LANG=zh` 指定语言，未指定时按系统语言选择。JSON 保留原始字段和地名，英文名称可用时随记录保存。

## 使用

- **路由追踪**支持 ICMP、UDP（默认端口 33434）和 TCP（默认端口 443）。可以输入域名、IPv4 或 HTTP(S) 网址。网址只提取主机名，端口在探测设置里指定。默认最多 30 跳，每跳 3 次，网页单次追踪限时 90 秒。
- **持续监测**按轮更新，每跳每轮发送 1 次，最长 30 分钟。发送和回应次数按全程累计，平均值和抖动（总体标准差）使用最近 120 个回应。点击停止可保存当前结果。
- **协议对比**同时发起 ICMP、UDP 33434 和 TCP 443。点击协议卡片切换路径。若解析到不同 IP，页面会提示，比较时应考虑 DNS 和负载均衡的影响。
- **历史记录**支持按域名、IP、协议搜索和分页。同一目标可以叠加历史 RTT 曲线，并筛选回应地址或状态有变化的跳。打开首页会恢复最近记录，空历史默认 ICMP。已有记录可用 `?trace=<id>` 直接打开。刷新运行中的页面会重新订阅原任务，不会重新发包创建任务。
- **导出**支持复制文本、当前地图 PNG、逐跳 CSV 和完整 JSON。CSV 把地址库原始城市与可绘制的地图坐标分开。无法确认的坐标留空，JSON 保留原始记录及判定依据。

命令行可在不运行网页时使用。

```bash
CILITRACE_LANG=en ./cilitrace trace -p icmp 127.0.0.1
./cilitrace trace -p udp -port 33434 -m 10 -q 2 127.0.0.1
./cilitrace trace -json -p tcp -port 443 127.0.0.1
```

Linux 优先使用普通套接字和 IP_RECVERR。ICMP 的 ping 套接字依赖系统的 `net.ipv4.ping_group_range`，不可用时再尝试 raw ICMP 和系统 `traceroute`。可设置 `CILITRACE_PROBE=traceroute` 强制使用系统命令。系统命令需要支持所选协议及对应参数。

## 地图和延迟怎么读

- IP 地址库给出的是估算区域，常见误差包括运营商注册地、城市中心和任播地址。仅有一个可用位置时无法沿路径交叉验证。地图不会推测发起机器的位置。
- 后端在实时、历史详情和事件回放中共用 `internal/trace/AssessLocations` 的规则。私网、保留地址、无回应、无有效坐标和同一 TTL 的多地址回应都不画单点。旧记录在读取时计算定位判定，保留数据库里的原始值。
- 地址库位置按最短 RTT 粗略核对。模型使用每毫秒往返约 100 公里的距离估计并预留 400 公里误差，选择满足约束的连续或跨跳子路径。少数已知运营商主机名中的站点代号只用于发现冲突。非对称路由、隧道和地址库误差都可能让判断出错。点击「存疑」可查看原始坐标、主机名和排除原因。
- 相同经纬度共用标记，附近的不同坐标只在屏幕上过近时共用标签。点击地图标题旁的估算数量可查看位置清单。拖动浏览，滚轮或双指缩放，双击复位。虚线跨过缺失位置，连线只说明跳序。蓝色终点要求目标回应且坐标可用。
- UDP 未收到目标回应时，最后有回应的路由器只能提供该跳自己的 RTT。网站仍有可能正常访问。中间跳无回应也可能源于限速或过滤，不能据此判定业务丢包。延迟图保留静默缺口，最大跳变使用后续最低平均延迟来减弱单个路由器慢回应造成的尖峰。

## 地址库与底图

可分别设置 `CILITRACE_CITY_MMDB` 和 `CILITRACE_ASN_MMDB`。默认优先查找 `data/GeoLite2-City.mmdb` 和 `data/GeoLite2-ASN.mmdb`，再查找 `data/dbip-city-lite.mmdb` 和 `data/dbip-asn-lite.mmdb`。缺少城市库时仍能追踪，公网跳可能没有可用坐标。

地图和地球下方均有常驻署名。点击「数据来源」可查看图层版本、许可、城市库及 ASN 库的供应商和构建日期。[离线数据说明](web/public/assets/licenses/data-sources.txt)随前端一起发布。

- **平面图和地球**使用 [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) 公有领域的国界、海岸线，来自 [world-atlas 2.0.2](https://github.com/topojson/world-atlas) 提供的 Natural Earth 4.1.0 TopoJSON。平面地图由 1∶1000 万数据生成本地切片。地球采用 1∶1.1 亿数据，以 1∶5000 万数据补充小国和岛屿。world-atlas 的 [ISC 声明](web/public/assets/licenses/world-atlas.txt)随包提供。
- **城市标签**取自 Natural Earth Populated Places 5.1.2，按比例等级筛选出 2,445 个中英文地名。标签与跳点位置相互独立。
- **IP 定位与网络**使用外部提供的 MMDB。[IP Geolocation by DB-IP](https://db-ip.com) 的 [Lite 数据库](https://db-ip.com/db/lite.php)按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权。显示其结果的网页需要保留可点击的 DB-IP 署名。使用 [MaxMind GeoLite2](https://www.maxmind.com/en/geolite/eula) 或其他库时，适用对应供应商的许可及分发条款。
- **记录与导出**保存实际使用的库信息。旧记录没有来源时会明确标为「来源未记录」。PNG 包含底图和地址库署名，文本、CSV 和 JSON 附带 IP 数据来源。对外分享旧记录前请自行核实原始数据许可。
- **软件和字体**随构建发布。Vite 从已安装的依赖生成 `/assets/licenses/third-party.txt`。Inter、IBM Plex Mono 的 OFL 和 world-atlas 的 ISC 原文见 [licenses](web/public/assets/licenses/)。

`web/src/cities.json` 已包含地名，无需 Python 即可正常构建。更新时下载 [Natural Earth 1:10m Populated Places](https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_populated_places.zip)，运行 `uv run web/scripts/cities.py /path/to/ne_10m_populated_places.zip`。

## HTTP API

事件版本 3 保留原有字段。健康检查、创建任务和历史列表返回当前 `sources`，单条记录的 `summary.sources` 表示当时加载的库。空对象表示未加载，缺失表示来源未知。库类型和构建日期来自 MMDB 元数据，接口不会返回本地库路径。英文显示字段包括 `countryEn`、`cityEn`、`countriesEn` 和 `errorEn`。地名与原字段相同时可省略英文副本。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/v1/health` | 健康状态与事件版本 |
| POST | `/api/v1/traces` | 创建追踪，JSON 支持 target、protocol、port、maxHops（1–64）、queries（1–10）和 continuous |
| GET | `/api/v1/traces?q=&limit=40&offset=0` | 读取历史摘要，返回 traces 和 total，每页最多 100 条 |
| GET | `/api/v1/traces/:id` | 当前快照或完整历史，done 表示是否结束 |
| GET | `/api/v1/traces/:id/events` | SSE 实时订阅或历史回放，按 TTL 覆盖 hop，使用 done 或 error 结束 |
| POST | `/api/v1/traces/:id/cancel` | 停止追踪 |
| DELETE | `/api/v1/traces/:id` | 删除指定追踪 |
| DELETE | `/api/v1/traces` | 取消进行中的追踪并清空历史 |

## 测试

```bash
go test -race ./...
go vet ./...
go test ./internal/trace -run '^$' -bench StableMTRRound -benchmem
cd web
pnpm test
pnpm build
```

后端单元测试使用模拟数据和内存 SQLite。前端测试覆盖投影、缩放、点位分组、未确认终点、历史差异和导出。性能基准只测稳定路径的事件合并与定位处理，不含网络等待。

项目使用 [AGPL-3.0](LICENSE) 许可证。
