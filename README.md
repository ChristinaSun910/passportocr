# 雨禾护照扫描系统

面向酒店前台的手机护照 OCR 与文字归档系统。摄像头取景、图片预处理、英文/简体中文 OCR 和 MRZ 解析全部在手机浏览器内完成，护照图片不会上传到服务器。

线上地址：https://passport-ocr-yuhe.netlify.app

首页无需登录，打开后直接进入本机扫描模式，扫描记录保存在当前浏览器。已登录的酒店员工会自动使用共享数据库和酒店权限。

## 已实现功能

- 手机后置摄像头直接取景、拍摄、切换摄像头和补光灯
- 可选自动拍摄、手机系统相机和相册图片入口
- 本机执行 Tesseract OCR，提取资料页全文
- PP-OCRv5 多语言 ONNX 模型提取中文、英文和数字页面文字
- 专用 MRZ 模型、英文模型与校验位联合判定机读码
- 自动扶正并逐行裁切 MRZ，灰度归一化、自适应二值化和多角度回读
- 国家码合法性校验与多模型字符一致性恢复
- 解析 TD3 电子护照两行机读码
- ICAO 校验位检查与常见 `0/O、1/I、7/Z` 光学歧义修复
- 护照号、姓名、国籍、出生日期、有效期等字段复核
- 一键复制全部文字、下载 TXT
- 保存、修改、搜索和删除历史记录
- 复用库房系统的 Supabase 登录、酒店列表和酒店权限
- 所有新增数据库对象使用 `passport_` 前缀，不修改库存或 CRM 表

## 技术结构

| 部分 | 方案 |
|---|---|
| 前端与部署 | Next.js 16、Netlify |
| 登录与权限 | 库房系统同一个 Supabase 项目 |
| OCR | PP-OCRv5/ONNX 负责整页文字，Tesseract.js 负责专用 MRZ 与备用识别 |
| 数据隔离 | `hotels / profiles / user_hotels` + RLS |
| 图片存储 | 不存储；仅在当前浏览器内存中处理 |
| 文字存储 | `public.passport_scans` |
| 操作审计 | `public.passport_scan_audit_logs`，不记录护照内容 |

## 本地运行

```bash
npm install
cp ../warehouse-system-yuheIntel/.env.local .env.local
npm run dev
```

打开 `http://localhost:3000`。

没有配置 Supabase 或未登录时，页面自动进入本机模式，方便直接扫描与导出。`npm run build` 会把 OCR 引擎和语言模型复制到 `public/`，这些生成文件不提交到 Git。

## 共用库房数据库

在库房系统已经在使用的 Supabase 项目中执行：

```text
supabase/passport_schema.sql
```

迁移前需已有以下对象，它们来自库房系统的 `supabase/multi-hotel.sql`：

```text
public.hotels
public.profiles
public.user_hotels
public.is_admin()
public.user_hotel_ids()
```

迁移不会改动 `goods`、`inventory_logs` 或任何 `crm_` 表。员工只能查看和操作自己关联酒店的记录，管理员可查看三家酒店。

## Netlify 上线

1. 在 Netlify 中从 GitHub 仓库 `ChristinaSun910/passportocr` 创建站点。
2. 构建设置使用仓库根目录，命令为 `npm run build`，Next.js 插件由 `netlify.toml` 自动启用。
3. 在 Netlify 环境变量中设置与库房系统相同的：

```text
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
```

4. 不要添加或暴露 `SUPABASE_SERVICE_ROLE_KEY`。本系统只使用登录用户的 Supabase 权限和 RLS。
5. 发布后使用 Netlify 的 HTTPS 域名访问。浏览器只允许 HTTPS 页面在新手机上调用摄像头。

## 权限与隐私

- 图片不会发送到 OCR 云服务，也不会写入 Supabase Storage 或数据库。
- 用户确认后才保存结构化字段与 OCR 文字。
- 数据库行按酒店隔离，删除由 RLS 再次校验酒店权限。
- 审计日志只记录谁在何时新增、修改或删除了哪条记录，不保存姓名、护照号或全文。
- 建议按酒店内部留存制度定期清理不再需要的扫描记录。

## 验证

```bash
npm run lint
npm run test:mrz
npm run build
npm audit --omit=dev
```

`test:mrz` 覆盖标准 TD3 样例、尾部填充缺失、字符误识别、校验位约束纠错，以及多模型结果冲突时优先采用精确长度结果。

专用 MRZ 模型来自 `web-mrz-reader`，按 ISC License 使用；许可证保存在 `assets/models/LICENSE-web-mrz-reader.txt`。

PP-OCRv5 模型按 Apache-2.0 License 使用；许可证保存在 `assets/models/ppocrv5/LICENSE-pp-ocrv5.txt`。模型约 21 MB，首次扫描时按需加载，图片仍只在当前浏览器处理。
