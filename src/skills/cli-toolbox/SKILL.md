# CLI Toolbox (Universal Command Discovery & Execution)

## Overview
Allows Carbon to discover any installed developer CLI (`gh`, `git`, `vercel`, `supabase`, `npm`, `docker`, etc.), read its `--help` documentation, and execute CLI operations safely through the permission gatekeeper.

## Triggers
- cli
- gh
- github cli
- supabase
- vercel
- git
- winget
- terminal command
- جيت هاب
- سوبابيس
- تيرمينال

## Tools
- `cli_discover`: Checks whether a CLI tool is installed and reads its `--help` output, optionally saving a guide.
- `cli_execute`: Runs a CLI command safely via PowerShell with permission checks.
