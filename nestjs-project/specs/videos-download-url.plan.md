---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.16
target_file: test/videos-download-url.e2e-spec.ts
---

# GET /videos/:id/download-url — Test Plan

## Application Overview

`GET /videos/:id/download-url` é público e emite uma URL presignada do original com `response-content-disposition`, para que o navegador baixe o arquivo com o nome original sanitizado: `attachment; filename="<fallback ASCII>"; filename*=UTF-8''<nome codificado>`. Vídeos com `status != ready` respondem `404 VIDEO_NOT_FOUND` para qualquer chamador, inclusive o dono.

## Test Scenarios

### 1. Obter URL de download com nome de arquivo seguro

**Setup:** módulo `AppModule` com `ValidationPipe` e filtros como em `main.ts`; `beforeEach` com `cleanAllTables(dataSource)`; usuário dono logado com canal; vídeos `ready` semeados via repositório com original enviado ao MinIO real e `original_filename` controlado por cenário.

#### 1.1. video-ready-retorna-url-com-ttl

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. GET /videos/:id/download-url sem header `Authorization` para vídeo `ready` com `original_filename = 'vídeo final.mp4'`
    - expect: status `200` com `url` começando com `S3_PUBLIC_ENDPOINT` e `expires_in: 900`

#### 1.2. url-entrega-content-disposition-utf8

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. GET na `url` do cenário 1.1
    - expect: status `200`
    - expect: header `Content-Disposition` igual a `attachment; filename="v_deo final.mp4"; filename*=UTF-8''v%C3%ADdeo%20final.mp4`

#### 1.3. nome-malicioso-e-sanitizado

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Semear vídeo `ready` com `original_filename = '../x"y.mp4'` e pedir GET /videos/:id/download-url
  2. GET na `url` retornada
    - expect: o nome em `filename="..."` e em `filename*=` não contém `/`, `\` nem `"`
    - expect: o nome termina em `.mp4`

#### 1.4. video-draft-retorna-404-inclusive-para-o-dono

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Criar um vídeo `draft` via `POST /videos` com o token do dono
  2. GET /videos/:id/download-url anônimo e com o token do dono
    - expect: ambos retornam `404` com `error: "VIDEO_NOT_FOUND"`
