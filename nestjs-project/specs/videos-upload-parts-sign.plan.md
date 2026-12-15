---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.8
target_file: test/videos-upload-parts-sign.e2e-spec.ts
---

# POST /videos/:id/upload/parts — Test Plan

## Application Overview

`POST /videos/:id/upload/parts` assina, com o client público (`S3_PUBLIC_ENDPOINT`), URLs de `UploadPart` para as partes pedidas de um vídeo em `draft`, permitindo que o dono envie os bytes direto ao storage e retome o upload. Só o dono pode assinar; para qualquer outro usuário o vídeo não existe (404). Cada assinatura atualiza `last_upload_activity_at`.

## Test Scenarios

### 1. Assinar URLs de partes do upload

**Setup:** módulo `AppModule` com `ValidationPipe` e filtros como em `main.ts`; `beforeEach` com `cleanAllTables(dataSource)`; dois usuários logados (dono e outro); vídeo criado pelo dono via `POST /videos` com `{ "filename": "a.mp4", "size": 33554433, "content_type": "video/mp4" }` (`part_count = 3`); MinIO e Redis reais do Compose.

#### 1.1. dono-recebe-urls-publicas-assinadas

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. POST /videos/:id/upload/parts com o token do dono e `{ "part_numbers": [1, 2] }`
    - expect: status `200` com `parts` de 2 itens `{ part_number, url }` e `expires_in: 3600`
    - expect: cada `url` começa com o valor de `S3_PUBLIC_ENDPOINT`
  2. PUT de 5 MiB de bytes na URL da parte 1, sem headers extras (via `fetch` para o host do MinIO)
    - expect: status `200` com header `ETag`

#### 1.2. outro-usuario-recebe-404

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. POST /videos/:id/upload/parts com o token do outro usuário e `{ "part_numbers": [1] }`
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`

#### 1.3. parte-acima-de-part-count-retorna-400

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. POST /videos/:id/upload/parts com o token do dono e `{ "part_numbers": [4] }`
    - expect: status `400` com `error: "INVALID_UPLOAD_PARTS"`

#### 1.4. video-fora-de-draft-retorna-409

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Atualizar o vídeo no banco para `status = 'processing'`, `upload_id = NULL`, `size_bytes = declared_size`
  2. POST /videos/:id/upload/parts com o token do dono e `{ "part_numbers": [1] }`
    - expect: status `409` com `error: "INVALID_VIDEO_STATUS"`

#### 1.5. lista-com-mais-de-100-partes-retorna-400

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. POST /videos/:id/upload/parts com o token do dono e `part_numbers` = `[1..101]`
    - expect: status `400` (validation error do `ValidationPipe`)
