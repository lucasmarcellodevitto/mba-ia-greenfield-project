---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.9
target_file: test/videos-upload-parts-list.e2e-spec.ts
---

# GET /videos/:id/upload/parts — Test Plan

## Application Overview

`GET /videos/:id/upload/parts` devolve ao dono as partes já armazenadas de um upload em andamento, paginando `ListParts` internamente, para que o cliente retome um upload interrompido enviando só o que falta. A resposta também repete `part_size` e `part_count`.

## Test Scenarios

### 1. Listar partes enviadas para retomar o upload

**Setup:** módulo `AppModule` com `ValidationPipe` e filtros como em `main.ts`; `beforeEach` com `cleanAllTables(dataSource)`; dois usuários logados (dono e outro); vídeo criado pelo dono via `POST /videos` com `{ "filename": "a.mp4", "size": 33554433, "content_type": "video/mp4" }`; partes enviadas via URLs de `POST /videos/:id/upload/parts` + `fetch` PUT ao MinIO real.

#### 1.1. lista-partes-enviadas-em-ordem

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Enviar as partes 3 e 1 (nessa ordem) via URLs assinadas
  2. GET /videos/:id/upload/parts com o token do dono
    - expect: status `200`
    - expect: `parts` com exatamente `part_number` 1 e 3, nessa ordem, cada um com `etag` não vazio e `size` igual ao enviado
    - expect: `part_size: 16777216` e `part_count: 3`

#### 1.2. upload-sem-partes-retorna-lista-vazia

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. GET /videos/:id/upload/parts com o token do dono, sem ter enviado partes
    - expect: status `200` com `parts: []`

#### 1.3. outro-usuario-recebe-404

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. GET /videos/:id/upload/parts com o token do outro usuário
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`

#### 1.4. video-fora-de-draft-retorna-409

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Atualizar o vídeo no banco para `status = 'processing'`, `upload_id = NULL`, `size_bytes = declared_size`
  2. GET /videos/:id/upload/parts com o token do dono
    - expect: status `409` com `error: "INVALID_VIDEO_STATUS"`
