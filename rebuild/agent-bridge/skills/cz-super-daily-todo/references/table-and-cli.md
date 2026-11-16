# 飞书表格与 CLI

Base 只维护 **每日安排**：每天持续追加，用户在此改时间/状态/授权。默认视图按日期和开始时间阅读；需要时再按今天筛选，不另外新建一份清单。规则留在 CLI 内，不再往飞书写规则评审表。验收时交付具体计划，简短解释为什么今天做这件事；不要把算法、状态说明或实现验收清单当成用户要阅读的安排。

推荐字段定义在 [plan-fields.json](plan-fields.json)。开始/结束时间都用北京日期时间，默认状态待确认。执行 Agent 为固定的实际执行宿主标识，用于分配与去重，不凭标签猜 session；提醒任务ID保存宿主真实ID，投送后删除并清空该ID。来源与依据保留简短可核查链接/时间，避免复制整段私人聊天。具体授权写清收件人及操作内容；状态自动进行但授权空缺时不得自动代发。

登记之前，先用现有飞书工具解析链接，确认 base_token、plan_table_id、schema 和访问身份。CLI 只保存坐标，不读取飞书内容、不判断权限、不启动任务。JSON 命令：

```sh
cz-iot-cli daily-plan show
cz-iot-cli daily-plan register
```

register 的 stdin：`{"base_url":"https://<租户>.feishu.cn/base/<真实base_token>","base_token":"<真实base_token>","plan_table_id":"tbl..."}`。旧 review_table_id 仅为兼容字段，不再创建评审表。show 不需要 stdin。使用 URL 解析返回的真实坐标，不能把 `/wiki/` 或 `/app/` 链接当成 base_token；先解析为底层 Base。

保存位置：`~/.turboio/daily-plan.json`（显式设置 IO_AGENT_PAIRING_HOME 时跟随该目录）。同一系统用户的不同项目/会话/CLI安装共享；更新不会覆盖。另一电脑登记同一张云端表一次即可，共用的是飞书表内容，不另建服务器配置同步或定时服务。个人链接不写入 BUNDLE、README、公開 ZIP 或 Git。

用户要求试排时，标明“建议安排，未启用提醒”，只写来源支持的真实事项；来源尚未同步时说明覆盖限制，不拿示例任务填表。不修改用户既有完成状态，不启用调度或代发。
