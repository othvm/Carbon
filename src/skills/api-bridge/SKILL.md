# General API Bridge & Encrypted Vault

## Overview
Allows Carbon to store, document, and interact with ANY external REST or GraphQL API securely using the AES-256-GCM Encrypted Vault (`storage/vault/secrets.enc.json`) and local service guides (`storage/integrations/*.md`) without ever exposing raw API keys to the LLM context.

## Triggers
- api
- webhook
- n8n
- workflow
- supabase
- linear
- nasa
- elevenlabs
- github
- telegram personal
- othvmm
- ShortsFactory
- save key
- api key
- endpoint
- rest
- openapi
- swagger
- graphql
- integration
- ورك فلو
- مفتاح
- خدمة خارجية
- ربط
- تيليجرام الشخصي

## Tools
- `api_list_services`: Lists all services configured in the encrypted Vault and local integration docs (without revealing secret values).
- `api_read_guide`: Reads the documentation guide for a specific service from `storage/integrations/`.
- `api_save_integration`: Encrypts a new service's API key/tokens and base URL into the AES-256 Vault and saves a usage guide markdown file.
- `api_import_openapi`: Imports an OpenAPI / Swagger JSON URL directly into `storage/integrations/<service>.md` (and optional API key into Vault) so Carbon learns every endpoint automatically.
- `api_request`: Sends an HTTP GET/POST/PUT/PATCH/DELETE request to any registered service or full URL, automatically injecting decrypted auth headers from Vault.
