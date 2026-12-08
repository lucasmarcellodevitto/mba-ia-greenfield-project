---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.10
target_file: test/videos-upload-complete.e2e-spec.ts
---

# POST /videos/:id/upload/complete — Test Plan

## Application Overview

`POST /videos/:id/upload/complete` fecha o multipart upload, confere com `HeadObject` que o objeto final tem exatamente `declared_size`, move o vídeo de `draft` para `processing` e enfileira o job `process-video` (`jobId = videoId`). É idempotente: repetir a chamada, ou chamá-la com o vídeo já em `processing`, responde `202` e reenfileira sem duplicar o job. Lista de partes diferente de `1..part_count` responde `400`; tamanho divergente apaga objeto e linha e responde `422`.

## Test Scenarios

### 1. Concluir o upload e enfileirar o processamento

**Setup:** módulo `AppModule` com `ValidationPipe` e filtros como em `main.ts`; `beforeEach` com `cleanAllTables(dataSource)` e `queue.obliterate({ force: true })` na fila `video-processing` (obtida via `getQueueToken('video-processing')`); usuário dono logado; vídeo criado via `POST /videos` com `{ "filename": "a.mp4", "size": 10485761, "content_type": "video/mp4" }` (`part_count` = 1 com `part_size` de 16 MiB) e a parte enviada por PUT na URL assinada, guardando o `ETag`. Nenhum worker roda no E2E: o job permanece na fila.

#### 1.1. conclui-upload-e-enfileira-job

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. POST /videos/:id/upload/complete com o token do dono e `{ "parts": [{ "part_number": 1, "etag": "<etag>" }] }`
    - expect: status `202` com `{ id, status: "processing" }`
    - expect: no banco, `status = processing`, `size_bytes = 10485761`, `upload_id IS NULL`
    - expect: `queue.getJob(<uuid interno>)` retorna um job `process-video` com `data.videoId` igual ao uuid interno

#### 1.2. chamada-repetida-e-idempotente

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Repetir a chamada do cenário 1.1 com o mesmo body
    - expect: status `202` com `status: "processing"`
    - expect: a fila `video-processing` contém exatamente 1 job

#### 1.3. lista-de-partes-incompleta-retorna-400

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Criar um vídeo com `size: 33554433` (`part_count = 3`) e enviar as partes 1, 2 e 3
  2. POST /videos/:id/upload/complete com `parts` só das partes 1 e 3
    - expect: status `400` com `error: "INVALID_UPLOAD_PARTS"`
    - expect: o vídeo continua `draft` com `upload_id` não nulo

#### 1.4. tamanho-divergente-retorna-422-e-apaga-tudo

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Criar um vídeo com `size: 10485761` e enviar a parte 1 com apenas 10485760 bytes
  2. POST /videos/:id/upload/complete com a parte 1 e seu `ETag`
    - expect: status `422` com `error: "UPLOAD_SIZE_MISMATCH"`
    - expect: não existe linha em `videos` para esse `public_id`
    - expect: `HeadObject` em `videos/{id}/original` responde `NotFound`

#### 1.5. video-ready-retorna-409

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Concluir o upload (cenário 1.1) e atualizar no banco o vídeo para `ready` com `duration_seconds`, `width`, `height`, `video_codec`, `thumbnail_key` preenchidos
  2. POST /videos/:id/upload/complete com o mesmo body
    - expect: status `409` com `error: "INVALID_VIDEO_STATUS"`

#### 1.6. processing-sem-job-e-reenfileirado

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Concluir o upload (cenário 1.1) e remover o job `process-video` da fila (`job.remove()`)
  2. POST /videos/:id/upload/complete com o mesmo body
    - expect: status `202` com `status: "processing"`
    - expect: a fila volta a ter um job com `id` igual ao uuid interno do vídeo
