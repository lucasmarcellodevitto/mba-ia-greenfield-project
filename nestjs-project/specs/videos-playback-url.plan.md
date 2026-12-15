---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.15
target_file: test/videos-playback-url.e2e-spec.ts
---

# GET /videos/:id/playback-url — Test Plan

## Application Overview

`GET /videos/:id/playback-url` é público e emite uma URL presignada de curta duração (`MEDIA_URL_TTL_SECONDS`) do arquivo original, servida direto pelo storage com suporte a HTTP Range para reprodução em streaming. Vídeos com `status != ready` respondem `404 VIDEO_NOT_FOUND` para qualquer chamador, inclusive o dono.

## Test Scenarios

### 1. Obter URL de reprodução em streaming

**Setup:** módulo `AppModule` com `ValidationPipe` e filtros como em `main.ts`; `beforeEach` com `cleanAllTables(dataSource)`; usuário dono logado com canal; vídeo `ready` semeado via repositório com um original de 4096 bytes conhecidos enviado ao MinIO real em `videos/{id}/original` (`size_bytes = declared_size = 4096`).

#### 1.1. video-ready-retorna-url-com-ttl

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. GET /videos/:id/playback-url sem header `Authorization`
    - expect: status `200` com `url` começando com `S3_PUBLIC_ENDPOINT` e `expires_in: 900`

#### 1.2. url-aceita-range-request

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. GET na `url` retornada com header `Range: bytes=0-99`
    - expect: status `206`
    - expect: header `Content-Range: bytes 0-99/4096`
    - expect: body com os 100 primeiros bytes do original

#### 1.3. video-failed-retorna-404-inclusive-para-o-dono

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Semear um vídeo `failed` com `failure_reason = 'PROCESSING_FAILED'` do mesmo dono
  2. GET /videos/:id/playback-url anônimo e com o token do dono
    - expect: ambos retornam `404` com `error: "VIDEO_NOT_FOUND"`
