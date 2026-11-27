# P0 执行检查

- [ ] E1 两个 TG 账号同端与跨端比对，错环境、缺字段、重复回调及归因检查。
- [ ] E2 信任标记、保留邮箱、已有 Admin 认证流程、SMTP/模板、副本并发和受控恢复。
- [ ] E3 完整 DB/HTTP/外部 consumer 清单，验证旧版本与空 tgid 共存。
- [ ] E4 三种真实宿主和 HTTPS 回跳，签名包 fresh install 与 WebView POST SSE。
- [ ] E5 前后指标定义、样本、构建与环境版本，输出 P1–P4 可执行停止条件。
