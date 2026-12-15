---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.17
target_file: test/videos-status.e2e-spec.ts
---

# GET /videos/:id/status — Test Plan

## Application Overview

`GET /videos/:id/status` permite ao dono acompanhar o ciclo de processamento de qualquer vídeo seu (`draft`, `processing`, `ready`, `failed`) e ver o `failure_reason` quando houver falha. É o único caminho do dono para vídeos não `ready`, já que os endpoints públicos os escondem. Para outros usuários o vídeo não existe (404).

## Test Scenarios

### 1. Acompanhar o status de processamento

**Setup:** módulo `AppModule` com `ValidationPipe` e filtros como em `main.ts`; `beforeEach` com `cleanAllTables(dataSource)`; dois usuários logados (dono e outro); vídeos do dono criados via `POST /videos` ou semeados via repositório no status de cada cenário.

#### 1.1. draft-retorna-status-sem-falha

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Criar vídeo via `POST /videos` com o token do dono
  2. GET /videos/:id/status com o token do dono
    - expect: status `200` com `{ id, title, status: "draft", failure_reason: null, updated_at }`

#### 1.2. failed-retorna-motivo-gravado

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. Semear vídeo do dono em `failed` com `failure_reason = 'UNSUPPORTED_CODEC'`
  2. GET /videos/:id/status com o token do dono
    - expect: status `200` com `status: "failed"` e `failure_reason: "UNSUPPORTED_CODEC"`

#### 1.3. outro-usuario-recebe-404

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. GET /videos/:id/status com o token do outro usuário
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`

#### 1.4. sem-token-retorna-401

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. GET /videos/:id/status sem header `Authorization`
    - expect: status `401`
