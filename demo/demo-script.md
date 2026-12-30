# 演示脚本

## 演示 1 · 代码开发（会话 A）
1. 新建会话，发送：
   > 用 Python 写一个命令行工具 csvstat.py：读取 CSV，输出每列的类型、缺失率、数值列的 min/max/mean，结果写成 JSON。附 README 和一个示例运行。
2. 观察执行步骤（命令、文件变更），完成后在右栏查看/下载 csvstat.py、README。
3. 追问（同一会话）：
   > 增加 --group-by 列名 和 --top N 参数，按该列分组统计 units 之和并输出 Markdown 表格，更新 README。
4. 请助手运行验证：
   > 用 demo 的 sales 数据运行 csvstat.py 验证功能，把输出贴给我。

## 演示 2 · 日常工作（会话 B）
1. 新建会话，右栏上传 `demo/materials/sales_2025.csv` 与 `meeting_notes.txt`。
2. 发送：
   > 分析 uploads 里的销售数据，结合会议纪要，写一份分析报告 report.md（含分区域/分产品汇总、毛利、结论与建议），并生成数据汇总表 summary.xlsx。
3. 右栏预览 report.md、下载 summary.xlsx。
4. 追问：
   > 把报告浓缩成 5 条要点，并补充下季度建议，追加到 report.md 末尾。

## 多会话与恢复
- 在 A/B 间切换；刷新页面；关闭浏览器重开；`docker compose restart` 后回到会话继续追问，历史与上下文仍在。
- 运行中点“停止”演示取消；临时把 .env 密钥改错演示错误态。
