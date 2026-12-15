---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.7
target_file: test/videos-create.e2e-spec.ts
---

# POST /videos — Test Plan

## Application Overview

`POST /videos` inicia o upload de um vídeo de até 10GB: valida a forma do body no DTO, verifica a allowlist de formatos no domínio (415), pré-cadastra o vídeo como `draft` no canal do usuário autenticado e abre o multipart upload no MinIO. A resposta traz o `public_id` (11 caracteres), o título resolvido e o plano de partes (`part_size`, `part_count`) que o cliente usa para enviar os bytes direto ao storage.

## Test Scenarios

### 1. Iniciar upload de vídeo

**Setup:** `Test.createTestingModule({ imports: [AppModule] })` com `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`) e os filtros `DomainExceptionFilter` + `ValidationExceptionFilter` aplicados como em `main.ts`; `beforeEach` chama `cleanAllTables(dataSource)`; usuário registrado, confirmado e logado via helper (padrão de `test/auth.e2e-spec.ts`) para obter `access_token`; MinIO e Redis reais do Compose.

#### 1.1. cria-draft-com-plano-de-partes

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. POST /videos com `Authorization: Bearer <access_token>` e body `{ "filename": "a.mp4", "size": 33554433, "content_type": "video/mp4" }`
    - expect: status `201`
    - expect: body `{ id, title: "a", status: "draft", part_size: 16777216, part_count: 3 }`, com `id` casando `/^[A-Za-z0-9_-]{11}$/`
  2. Consultar a tabela `videos` pelo `public_id` retornado
    - expect: linha com `status = draft`, `channel_id` do canal do usuário, `upload_id` não nulo e `storage_key = videos/{id}/original`

#### 1.2. formato-fora-da-allowlist-retorna-415

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. POST /videos autenticado com `{ "filename": "a.avi", "size": 1024, "content_type": "video/x-msvideo" }`
    - expect: status `415` com body `{ statusCode: 415, error: "UNSUPPORTED_FORMAT", message }`
    - expect: a tabela `videos` continua vazia

#### 1.3. tamanho-acima-de-10gib-retorna-400

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. POST /videos autenticado com `{ "filename": "a.mp4", "size": 10737418241, "content_type": "video/mp4" }`
    - expect: status `400` (validation error do `ValidationPipe`)
    - expect: nenhuma linha criada em `videos`

#### 1.4. sem-token-retorna-401

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. POST /videos sem header `Authorization` e com body válido
    - expect: status `401`

#### 1.5. titulo-informado-e-persistido

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-08T02:46:06Z

**Steps:**
  1. POST /videos autenticado com `{ "filename": "a.mp4", "size": 1024, "content_type": "video/mp4", "title": "Meu vídeo" }`
    - expect: status `201` com `title: "Meu vídeo"`
    - expect: a linha em `videos` tem `title = 'Meu vídeo'`
