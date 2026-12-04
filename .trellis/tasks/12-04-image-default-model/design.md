# 设计

## 复用调研

| 检索对象                                                     | 结论                                                                                                                 |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `shared/api/image-plaza.ts` `GetImagePlazaConfigDataSchema`  | 扩展：加 `default_model_id`（nullable，default null），与已有 `default_video_model_id` 同形                          |
| `routes/image-plaza-feed.ts` GET config                      | 返回 `runtime.catalog.default_model_id`（catalog 校验已保证默认模型在架）                                            |
| 生成页初始化 effect、`selectModel`、`chooseReference`        | 改：默认取快照模型 → 配置默认 → 列表第一个；参考图在不支持时先校验文件，再 `selectModel(兜底模型)`，之后照原流程上传 |
| `studio-reference-picker.tsx` `UNSUPPORTED_REFERENCE_NOTICE` | 同文件加 `referenceCapableModel(models)`；按钮在有兜底模型时视为可用                                                 |
| `handleImageAsVideoReference` 里 `wan-3-0-pro` 兜底写法      | 复用同一写法（指定 id 优先，否则第一个可用）                                                                         |

## 拒绝的做法

- 不在前端把 `anime-wai` 写死（运营配置已有默认，写死会让配置继续失效）。
- 不新增"参考图专用模型"配置项：用户只指定了 Seedream V5 Pro，写死 id 并带兜底即可。

## 可靠性 / 发布

无新请求；字段可空，前后端任一先部署都可用（空窗期退回列表第一个模型）。回滚：回退前端提交即恢复原行为，后端多返回一个字段无害。
