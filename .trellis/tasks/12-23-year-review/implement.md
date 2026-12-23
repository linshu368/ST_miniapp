# 执行计划

1. 迁移：表、桶、配置 key 登记。验证：TEST 执行后核对列、权限、公开桶可读。
2. shared：契约、配置 schema、书名换算（含单测）。
3. backend：读取、计算任务、事件接口；摘要接口并行带回。验证：typecheck、raw-sql/backend-logging lint、只读 SQL 复算抽查。
4. admin-client：登记配置 key。
5. frontend：播放器移植、宿主、「我的」入口；Next 与 Vite 两套挂载。验证：typecheck、lint:complexity、ui-tests 新增一个 spec（出现一次 / 关掉 / 重看 / 未开放不出现）。
6. 素材上传脚本，产出清单。
7. TEST 真机：iOS、Android 各看一遍全程，核对声音、返回键、切后台。

失败路径：摘要降级、下载中断续下、配置关闭、没有对话的付费用户、只聊过一位、没有记忆。
