---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.18
target_file: test/videos-reprocess.e2e-spec.ts
---

# POST /videos/:id/reprocess — Test Plan

## Application Overview

`POST /videos/:id/reprocess` permite ao dono reprocessar um vídeo `failed` por falha transitória (`PROCESSING_FAILED`): o vídeo volta para `processing`, o `failure_reason` é limpo e o job falho é removido e reenfileirado. Também recupera um vídeo preso em `processing` sem job. Falhas permanentes (`UNREADABLE_MEDIA`, `UNSUPPORTED_CODEC`, `NO_VIDEO_STREAM`), `draft` e `ready` são recusados com `409`.

## Test Scenarios

### 1. Reprocessar um vídeo do dono

**Setup:** módulo `AppModule` com `ValidationPipe` e filtros como em `main.ts`; `beforeEach` com `cleanAllTables(dataSource)` e `queue.obliterate({ force: true })` na fila `video-processing` (via `getQueueToken('video-processing')`); dois usuários logados (dono e outro); vídeos do dono semeados via repositório no status de cada cenário (`size_bytes = declared_size`, `upload_id = NULL`). Nenhum worker roda no E2E.

#### 1.1. falha-transitoria-volta-para-processing-com-job

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Semear vídeo `failed` com `failure_reason = 'PROCESSING_FAILED'` e um job `process-video` com `jobId = <uuid>` movido para o conjunto `failed`
  2. POST /videos/:id/reprocess com o token do dono
    - expect: status `202` com `{ id, status: "processing" }`
    - expect: no banco, `status = processing` e `failure_reason IS NULL`
    - expect: `queue.getJob(<uuid>)` retorna um job em espera (`waiting`), não `failed`

#### 1.2. falha-permanente-retorna-409

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Semear vídeo `failed` com `failure_reason = 'UNSUPPORTED_CODEC'`
  2. POST /videos/:id/reprocess com o token do dono
    - expect: status `409` com `error: "INVALID_VIDEO_STATUS"`
    - expect: o vídeo continua `failed` com `failure_reason = 'UNSUPPORTED_CODEC'`

#### 1.3. processing-sem-job-e-reenfileirado

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Semear vídeo `processing` sem nenhum job na fila
  2. POST /videos/:id/reprocess com o token do dono
    - expect: status `202` com `status: "processing"`
    - expect: a fila passa a ter um job com `id` igual ao uuid interno do vídeo

#### 1.4. video-ready-retorna-409

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Semear vídeo `ready` com metadados e `thumbnail_key` preenchidos
  2. POST /videos/:id/reprocess com o token do dono
    - expect: status `409` com `error: "INVALID_VIDEO_STATUS"`

#### 1.5. outro-usuario-recebe-404

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Semear vídeo `failed` com `PROCESSING_FAILED` do dono
  2. POST /videos/:id/reprocess com o token do outro usuário
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
    - expect: o vídeo continua `failed`
