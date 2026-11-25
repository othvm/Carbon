# Carbon Self-Control, Cross-Interface Routing & Zero-LLM Cron

## Overview
Gives Carbon's own AI brain native, intelligent control over its execution hub, reply routing across interfaces (`cli`, `telegram`, `floating_bar`, `voice_hud`), Zero-LLM deterministic background Cron watches, and user Custom Rules.

## Triggers
- cron
- watch
- monitor
- track
- download
- chrome download
- shutdown
- turn off
- stop service
- close waves
- close bar
- sleep
- telegram
- reply on
- channel
- rule
- permission
- راقب
- تتبع
- تحميل
- لما يخلص
- تيليجرام
- تليجرام
- رد عليا
- ابعتلي
- اتقفل
- اقفل
- قفل
- اوقف
- اقفلي
- الموجات
- قاعدة
- كرون
- تنبيه

## Tools
- `cron_create_watch`: Create a deterministic Zero-LLM Cron watch (`browser_download`, `email`, `calendar`, `system_security`, `url`, `file`, `process`, `shell`) that notifies the chosen `target_channel`.
- `cron_list_watches`: List all scheduled Zero-LLM watches and their last states.
- `cron_delete_watch`: Delete a watch by ID or name.
- `cron_run_now`: Run a single deterministic check pass immediately.
- `route_reply_channel`: Route future replies (sticky or next-turn) to `telegram`, `cli`, `floating_bar`, `voice_hud`, or `auto`, or push an immediate message (`send_message`).
- `carbon_control`: Intelligently control Carbon itself (`close_waves`, `close_bar`, `show_bar`, `show_voice`, `sleep_model`, `shutdown_service`, `status`).
- `rules_manage`: Read-only view of Custom Rules (`list`, `pending`, `status`). Only Othman can add, remove, disable or approve rules and approvals, from the Hub Security panel or the CLI control centre — never you.
