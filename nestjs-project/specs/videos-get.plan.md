---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.14
target_file: test/videos-get.e2e-spec.ts
---

# GET /videos/:id — Test Plan

## Application Overview

`GET /videos/:id` é público (`@Public()`) e devolve os metadados de um vídeo `ready` pela sua URL única, incluindo `thumbnail_url` presignada com o client público. Pela revisão AMB-2 da TD-06, qualquer vídeo com `status != ready` responde `404 VIDEO_NOT_FOUND` a qualquer chamador, inclusive o dono, e a resposta nunca expõe identificadores internos.

## Test Scenarios

### 1. Ler metadados públicos de um vídeo

**Setup:** módulo `AppModule` com `ValidationPipe` e filtros como em `main.ts`; `beforeEach` com `cleanAllTables(dataSource)`; usuário dono logado com canal; vídeo `ready` semeado diretamente via repositório (`duration_seconds = 2.000`, `width = 320`, `height = 240`, `video_codec = 'h264'`, `size_bytes = declared_size`, `thumbnail_key = videos/{id}/thumbnail.jpg`) com o JPEG enviado ao MinIO real via `StorageService.putObject`.

#### 1.1. video-ready-retorna-metadados-publicos

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. GET /videos/:id sem header `Authorization`
    - expect: status `200` com `id`, `title`, `status: "ready"`, `duration_seconds: 2`, `width: 320`, `height: 240`, `created_at`
    - expect: `thumbnail_url` começa com `S3_PUBLIC_ENDPOINT`
  2. GET na `thumbnail_url`
    - expect: status `200` com `Content-Type: image/jpeg`

#### 1.2. video-nao-ready-retorna-404-inclusive-para-o-dono

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Semear um vídeo `processing` do mesmo dono
  2. GET /videos/:id anônimo
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
  3. GET /videos/:id com o token do dono
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`

#### 1.3. id-malformado-retorna-404

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. GET /videos/abc
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"` (não `400`)

#### 1.4. resposta-nao-expoe-campos-internos

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. GET /videos/:id do vídeo `ready`
    - expect: o body não contém as chaves `channel_id`, `storage_key`, `upload_id` nem o uuid interno do vídeo em nenhum valor
